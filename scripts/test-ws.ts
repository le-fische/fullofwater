import { WebSocket } from 'ws';
import { ControllerPacketEncoder, ControllerPacketDecoder } from '../src/common/protocol';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const baseUrl = process.env.WS_TEST_URL || 'https://localhost:5173';
const wsBaseUrl = baseUrl.replace(/^http/, 'ws');
const encoder = new ControllerPacketEncoder();
const decoder = new ControllerPacketDecoder();

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
  console.log(`  ✅ ${message}`);
}

async function postJson(path: string, body: unknown): Promise<{ status: number; data: any }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, data: await response.json() };
}

async function createVerifiedPair(driverTag: string): Promise<string> {
  const created = await postJson('/api/pair/create', { driverTag });
  assert(created.status === 200 && /^\d{6}$/.test(created.data?.pairing?.pairToken || ''),
    `${driverTag} created a 6-digit pairing code`);
  const pairToken = created.data.pairing.pairToken as string;
  const verified = await postJson('/api/pair/verify', { pairToken, driverTag });
  assert(verified.status === 200 && verified.data.success,
    `${driverTag} verified its pairing code before connecting`);
  return pairToken;
}

function pairUrl(role: 'host' | 'controller', pairToken: string, driverTag: string): string {
  const url = new URL(`${wsBaseUrl}/ws`);
  url.searchParams.set('role', role);
  if (pairToken) url.searchParams.set('pairToken', pairToken);
  if (driverTag) url.searchParams.set('driverTag', driverTag);
  return url.toString();
}

async function openSocket(url: string): Promise<{ ws: WebSocket; binary: Buffer[]; opened: Promise<void> }> {
  const ws = new WebSocket(url, { rejectUnauthorized: false });
  const binary: Buffer[] = [];
  ws.on('message', (data, isBinary) => {
    if (isBinary) binary.push(Buffer.from(data as Buffer));
  });
  const opened = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return { ws, binary, opened };
}

async function expectPairingRejection(
  role: 'host' | 'controller',
  pairToken: string,
  driverTag: string,
  reason: string
): Promise<void> {
  const ws = new WebSocket(pairUrl(role, pairToken, driverTag), { rejectUnauthorized: false });
  const rejection = await new Promise<any>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for pairing rejection "${reason}"`)), 3000);
    ws.once('message', (data) => {
      try {
        const message = JSON.parse(data.toString());
        if (message.type === 'pair_rejected') {
          clearTimeout(timeout);
          resolve(message);
        }
      } catch {
        // Ignore non-JSON messages while waiting for the rejection frame.
      }
    });
    ws.once('close', () => {
      clearTimeout(timeout);
      reject(new Error(`Socket closed before pairing rejection "${reason}"`));
    });
    ws.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
  assert(rejection.reason === reason, `${role} connection rejected with "${reason}"`);
}

async function waitForBinary(socket: { binary: Buffer[] }, count: number): Promise<void> {
  const deadline = Date.now() + 3000;
  while (socket.binary.length < count) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${count} binary packet(s); received ${socket.binary.length}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function closeSocket(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.CLOSED) return;
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      ws.terminate();
      resolve();
    }, 1000);
    ws.once('close', () => {
      clearTimeout(timeout);
      resolve();
    });
    ws.close();
  });
}

async function testWebSocketBridge(): Promise<void> {
  console.log('Testing strict 1:1 WebSocket pairing over the local bridge...');

  const tokenA = await createVerifiedPair('HOST_ALPHA');
  const tokenB = await createVerifiedPair('HOST_BRAVO');

  const hostA = await openSocket(pairUrl('host', tokenA, 'HOST_ALPHA'));
  const controllerA = await openSocket(pairUrl('controller', tokenA, 'HOST_ALPHA'));
  const hostB = await openSocket(pairUrl('host', tokenB, 'HOST_BRAVO'));
  const controllerB = await openSocket(pairUrl('controller', tokenB, 'HOST_BRAVO'));
  await Promise.all([hostA.opened, controllerA.opened, hostB.opened, controllerB.opened]);

  try {
    const inputA = encoder.encode(1001, -0.4, 0.7, 0, 0).slice(0);
    const inputB = encoder.encode(2002, 0.35, 0.9, 0, 0).slice(0);
    controllerA.ws.send(inputA);
    controllerB.ws.send(inputB);
    await Promise.all([waitForBinary(hostA, 1), waitForBinary(hostB, 1)]);

    const decodedA = decoder.decode(hostA.binary[0]);
    const decodedB = decoder.decode(hostB.binary[0]);
    assert(decodedA.seq === 1001 && Math.abs(decodedA.steer + 0.4) < 0.01,
      `Host Alpha receives only its own controller wheel input (seq=${decodedA.seq}, steer=${decodedA.steer.toFixed(3)})`);
    assert(decodedB.seq === 2002 && Math.abs(decodedB.steer - 0.35) < 0.01,
      `Host Bravo receives only its own controller wheel input (seq=${decodedB.seq}, steer=${decodedB.steer.toFixed(3)})`);

    const hostTelemetryA = encoder.encode(3003, 0, 0, 0, 0).slice(0);
    const hostTelemetryB = encoder.encode(4004, 0, 0, 0, 0).slice(0);
    hostA.ws.send(hostTelemetryA);
    hostB.ws.send(hostTelemetryB);
    await Promise.all([waitForBinary(controllerA, 1), waitForBinary(controllerB, 1)]);
    assert(decoder.decode(controllerA.binary[0]).seq === 3003,
      'Controller Alpha receives only its own host telemetry');
    assert(decoder.decode(controllerB.binary[0]).seq === 4004,
      'Controller Bravo receives only its own host telemetry');

    await new Promise((resolve) => setTimeout(resolve, 100));
    assert(hostA.binary.length === 1 && hostB.binary.length === 1 &&
      controllerA.binary.length === 1 && controllerB.binary.length === 1,
      'No packets cross between different pairing codes');

    await expectPairingRejection('host', tokenA, 'HOST_ALPHA', 'host_in_use');
    await expectPairingRejection('controller', tokenA, 'HOST_ALPHA', 'controller_in_use');
    await expectPairingRejection('host', '', 'HOST_ALPHA', 'missing_token');
    await expectPairingRejection('controller', 'default', 'HOST_ALPHA', 'missing_token');
    await expectPairingRejection('controller', '000000', 'HOST_ALPHA', 'invalid_pairing');
    await expectPairingRejection('controller', tokenA, 'WRONG_DRIVER', 'invalid_pairing');

    console.log('Strict per-player pairing and wheel-input isolation verified end-to-end.');
  } finally {
    await Promise.all([hostA, controllerA, hostB, controllerB].map((socket) => closeSocket(socket.ws)));
  }
}

testWebSocketBridge().catch((error) => {
  console.error('WebSocket pairing test failed:', error);
  process.exit(1);
});
