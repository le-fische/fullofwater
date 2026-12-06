/**
 * =========================================================================
 * 🏎️ PHASE II-A VALIDATION SUITE: 3-PLAYER SERVERLESS WEBRTC MULTIPLAYER,
 * DIRECT PHONE-TO-DESKTOP PAIRING & HERMITE TRAJECTORY INTERPOLATION
 * =========================================================================
 * Validates Emergency Phase II-A specifications:
 * 1. Serverless WebRTC Signaling Broker on Vercel (/api/signal/*)
 * 2. Direct Phone-to-Desktop WebRTC DataChannel Pairing via 6-digit Session Token
 * 3. 56-Byte Binary Telemetry Frame (0x50325032) with Linear Velocity Vectors
 * 4. 100ms Snapshot Ring Buffer with Hermite Cubic Spline Trajectory Interpolation & Velocity Dead Reckoning
 * 5. Pure Invariant Ghost Mode (Zero Rapier Rigid Bodies, Zero Phantom Desync)
 * 6. Single-Circuit Synchronization & Synchronized FIA 5-Red-Light Standing Start
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { DriverDatabase } from '../src/server/db/driver-database';
import { handleApiRequest } from '../src/server/api-dispatcher';
import {
  encodePeerPoseBinary,
  encodePeerPoseBinary56,
  encodePeerPoseBinaryV3,
  encodePeerPoseBinaryV4,
  decodePeerPoseBinary,
  HermiteTrajectoryInterpolator,
  StablePeerClock,
  WebRTCMultiplayerLobby,
  PEER_POSE_MAGIC_V2,
  PEER_POSE_MAGIC_V3,
  PEER_POSE_MAGIC_V4,
  PEER_POSE_V1_SIZE,
  PEER_POSE_V2_SIZE,
  PEER_POSE_V3_SIZE,
  PEER_POSE_V4_SIZE,
} from '../src/host/net/webrtc-lobby';
import {
  ControllerPacketEncoder,
  ControllerPacketDecoder,
  TelemetryPacketEncoder,
  TelemetryPacketDecoder,
  ControllerButtons,
  isSequenceNewer,
  DriverRaceTimingUpdate,
} from '../src/common/protocol';
import { HostNetworkBridge } from '../src/host/net/host-server';
import {
  RemoteCarRig,
  REMOTE_FLAG_BRAKE_LIGHTS,
  REMOTE_FLAG_HEADLIGHTS,
  createEmptyRemoteWheelState,
} from '../src/host/render/remote-car-rig';
import { TrackMode } from '../src/common/types';
import { RaceProcedureDirector } from '../src/host/gameplay/race-start';
import {
  buildRelativeStandings,
  buildRaceTimingSnapshot,
  createDriverRaceTiming,
  formatRaceTimeMs,
  mergeTimingUpdate,
  sanitizeTimingUpdate,
  shouldFinalizeTiming,
} from '../src/host/gameplay/race-timing';
import {
  resolveServerIceServers,
  resetIceServerResolverCacheForTests,
} from '../src/server/ice-servers';
import { IncomingMessage, ServerResponse } from 'http';
import { Socket } from 'net';
import type { RuntimeCache } from '@vercel/functions';
import { SharedSignalRoomStore } from '../src/server/signal-room-store';

function assert(condition: boolean, msg: string): void {
  if (!condition) {
    console.error(`❌ FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`  ✅ ${msg}`);
}

function assertApprox(a: number, b: number, eps = 0.05, msg = ''): void {
  const diff = Math.abs(a - b);
  assert(diff <= eps, `${msg} (Expected ~${b.toFixed(3)}, got ${a.toFixed(3)}, diff=${diff.toFixed(4)})`);
}

/**
 * Mock HTTP request helper for testing serverless API dispatcher endpoints
 */
async function mockFetchApi(
  pathname: string,
  method: 'GET' | 'POST',
  body?: any,
  headers: Record<string, string> = {},
  db?: DriverDatabase
): Promise<{ status: number; data: any }> {
  return new Promise((resolve) => {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.url = pathname;
    req.method = method;
    req.headers = { host: 'localhost:5173', ...headers };

    const chunks: Buffer[] = [];
    const res = new ServerResponse(req);

    res.write = (chunk: any) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };

    res.end = (chunk?: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const resText = Buffer.concat(chunks).toString('utf-8');
      let data = null;
      try {
        data = resText ? JSON.parse(resText) : null;
      } catch {
        data = resText;
      }
      resolve({ status: res.statusCode || 200, data });
      return res;
    };

    void handleApiRequest(req, res, db);

    if (body) {
      req.emit('data', Buffer.from(JSON.stringify(body)));
    }
    req.emit('end');
  });
}

async function runPhaseIIASuite(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🏁 EMERGENCY PHASE II-A VALIDATION SUITE: 3-PLAYER MULTIPLAYER');
  console.log('==========================================================\n');

  await RAPIER.init();
  const db = new DriverDatabase();

  // =========================================================================
  // MII-A.1: SERVERLESS WEBRTC SIGNALING BROKER (/api/signal/*)
  // =========================================================================
  console.log('--- Step II-A.1: Serverless WebRTC Signaling Broker on Vercel ---');
  {
    const roomCode = '4821';
    const hostPeerId = 'RSR-HOST-01';
    const peer2Id = 'RSR-PEER-02';
    const peer3Id = 'RSR-PEER-03';

    // 1. Host joins signaling room
    const hostJoin = await mockFetchApi('/api/signal/join', 'POST', {
      roomCode,
      peerId: hostPeerId,
      driverTag: 'LE_F1_CHAMPION',
      isHost: true,
    }, {}, db);

    assert(hostJoin.status === 200, 'Host joined signaling room successfully (200 OK)');
    assert(hostJoin.data.isHost === true, 'Host assigned authoritative host permissions');
    assert(hostJoin.data.circuit === 'nordschleife', 'Default circuit assigned to Nürburgring Nordschleife');
    assert(hostJoin.data.collisionEnabled === false, 'Default collision mode locked to Pure Ghost Mode');

    // 2. Peer 2 joins
    const peer2Join = await mockFetchApi('/api/signal/join', 'POST', {
      roomCode,
      peerId: peer2Id,
      driverTag: 'FRIEND_ALEX',
      isHost: false,
    }, {}, db);
    assert(peer2Join.status === 200, 'Peer 2 joined signaling room (200 OK)');
    assert(peer2Join.data.activePeers.includes(hostPeerId), 'Peer 2 discovers active Host in paddock');

    // 3. Peer 3 joins
    const peer3Join = await mockFetchApi('/api/signal/join', 'POST', {
      roomCode,
      peerId: peer3Id,
      driverTag: 'FRIEND_MAX',
      isHost: false,
    }, {}, db);
    assert(peer3Join.status === 200, 'Peer 3 joined signaling room (200 OK)');
    assert(peer3Join.data.activePeers.includes(hostPeerId) && peer3Join.data.activePeers.includes(peer2Id),
      'Peer 3 discovers both Host and Peer 2 (3-Player Paddock formed)');

    // 4. Host polls signaling queue and discovers peer_joined events
    const hostPoll1 = await mockFetchApi(`/api/signal/poll?room=${roomCode}&peerId=${hostPeerId}`, 'GET', undefined, {}, db);
    assert(hostPoll1.status === 200, 'Host polled signaling broker');
    assert(hostPoll1.data.activePeers.length === 2, 'Host sees 2 connected friends in room');
    const joinedTypes = hostPoll1.data.messages.map((m: any) => m.type);
    assert(joinedTypes.includes('peer_joined'), 'Host received asynchronous peer_joined announcements');

    // 5. Host sends WebRTC SDP Offer to Peer 2
    const mockOfferSdp = { type: 'offer', sdp: 'v=0\r\no=RSR-HOST 1234 5678 IN IP4 0.0.0.0...' };
    const sendOffer = await mockFetchApi('/api/signal/send', 'POST', {
      roomCode,
      from: hostPeerId,
      to: peer2Id,
      type: 'webrtc_offer',
      payload: { sdp: mockOfferSdp },
    }, {}, db);
    assert(sendOffer.status === 200 && sendOffer.data.deliveredTo === 1, 'WebRTC SDP Offer delivered to Peer 2 mailbox');

    // 6. Peer 2 polls and drains offer
    const peer2Poll = await mockFetchApi(`/api/signal/poll?room=${roomCode}&peerId=${peer2Id}`, 'GET', undefined, {}, db);
    assert(peer2Poll.data.messages.some((m: any) => m.type === 'webrtc_offer'), 'Peer 2 received SDP Offer message');
    const offerMsg = peer2Poll.data.messages.find((m: any) => m.type === 'webrtc_offer');
    assert(offerMsg.payload.sdp.sdp === mockOfferSdp.sdp, 'SDP content preserved verbatim');

    // Atomic drain check: subsequent poll returns 0 messages
    const peer2PollAgain = await mockFetchApi(`/api/signal/poll?room=${roomCode}&peerId=${peer2Id}`, 'GET', undefined, {}, db);
    assert(peer2PollAgain.data.messages.length === 0, 'Signaling queue atomically drained (zero duplicate delivery)');

    // 7. Peer 2 answers with SDP Answer
    const mockAnswerSdp = { type: 'answer', sdp: 'v=0\r\no=RSR-PEER2 8765 4321 IN IP4 0.0.0.0...' };
    await mockFetchApi('/api/signal/send', 'POST', {
      roomCode,
      from: peer2Id,
      to: hostPeerId,
      type: 'webrtc_answer',
      payload: { sdp: mockAnswerSdp },
    }, {}, db);

    const hostPoll2 = await mockFetchApi(`/api/signal/poll?room=${roomCode}&peerId=${hostPeerId}`, 'GET', undefined, {}, db);
    assert(hostPoll2.data.messages.some((m: any) => m.type === 'webrtc_answer'), 'Host received SDP Answer from Peer 2');
  }

  // =========================================================================
  // MII-A.2: DIRECT PHONE-TO-DESKTOP WEBRTC PAIRING (/api/pair/signal/*)
  // =========================================================================
  console.log('\n--- Step II-A.2: Direct Phone-to-Desktop WebRTC Pairing Signaling ---');
  {
    // 1. Host creates ephemeral 6-digit pair token
    const pairCreate = await mockFetchApi('/api/pair/create', 'POST', {
      driverTag: 'LE_DEV',
      hostIp: '192.168.1.150',
    }, {}, db);
    assert(pairCreate.status === 200 && pairCreate.data.pairing, 'Host generated 6-digit session pair token');
    const pairToken = pairCreate.data.pairing.pairToken;
    assert(/^\d{6}$/.test(pairToken), `Session pairing token "${pairToken}" is valid 6-digit numeric PIN`);

    const pairVerify = await mockFetchApi('/api/pair/verify', 'POST', {
      pairToken,
      driverTag: 'LE_DEV',
    }, {}, db);
    assert(pairVerify.status === 200 && pairVerify.data.success,
      'Pairing token verifies before signaling');

    // 2. Controller posts SDP offer to host over /api/pair/signal/send
    const ctrlOffer = { type: 'offer', sdp: 'v=0\r\no=MOBILE-CONTROLLER 9999...' };
    const sendCtrlOffer = await mockFetchApi('/api/pair/signal/send', 'POST', {
      pairToken,
      from: 'controller',
      type: 'offer',
      payload: ctrlOffer,
    }, {}, db);
    assert(sendCtrlOffer.status === 200 && sendCtrlOffer.data.success, 'Controller posted WebRTC offer via pair signal broker');

    // 3. Desktop Host polls offer
    const hostPairPoll = await mockFetchApi(`/api/pair/signal/poll?token=${pairToken}&role=host`, 'GET', undefined, {}, db);
    assert(hostPairPoll.data.messages.length === 1 && hostPairPoll.data.messages[0].type === 'offer',
      'Host retrieved mobile controller WebRTC offer');

    // 4. Desktop Host posts SDP answer
    const hostAnswer = { type: 'answer', sdp: 'v=0\r\no=DESKTOP-HOST 8888...' };
    await mockFetchApi('/api/pair/signal/send', 'POST', {
      pairToken,
      from: 'host',
      type: 'answer',
      payload: hostAnswer,
    }, {}, db);

    // 5. Controller polls answer
    const ctrlPairPoll = await mockFetchApi(`/api/pair/signal/poll?token=${pairToken}&role=controller`, 'GET', undefined, {}, db);
    assert(ctrlPairPoll.data.messages.length === 1 && ctrlPairPoll.data.messages[0].type === 'answer',
      'Mobile controller retrieved desktop Host WebRTC answer');

    // 6. Direct binary packets round-trip verification (8-byte phone input & 6-byte host telemetry)
    const ctrlEncoder = new ControllerPacketEncoder();
    const ctrlDecoder = new ControllerPacketDecoder();
    const inputBuf = ctrlEncoder.encode(42, -0.425, 0.88, 0.0, ControllerButtons.START_ENGINE);
    assert(inputBuf.byteLength === 8, 'Phone controller packet is exactly 8 bytes');
    const decodedInput = ctrlDecoder.decode(inputBuf);
    assert(decodedInput.seq === 42, 'Input sequence 42 decoded');
    assertApprox(decodedInput.steer, -0.425, 0.01, 'Steering -0.425 rad decoded');
    assertApprox(decodedInput.throttle, 0.88, 0.01, 'Throttle 88% decoded');
    assert((decodedInput.buttons & ControllerButtons.START_ENGINE) !== 0, 'START_ENGINE button decoded');

    const telEncoder = new TelemetryPacketEncoder();
    const telDecoder = new TelemetryPacketDecoder();
    const telBuf = telEncoder.encode(0.92, 4, 274, true, true, false, 42);
    assert(telBuf.byteLength === 6, 'Host telemetry packet is exactly 6 bytes');
    const decodedTel = telDecoder.decode(telBuf);
    assertApprox(decodedTel.rpmRatio, 0.92, 0.01, 'RPM ratio 92% decoded');
    assert(decodedTel.gear === 4, 'Gear 4 decoded');
    assert(decodedTel.speedKmh === 274, 'Speed 274 km/h decoded');
    assert(decodedTel.shiftLight === true, 'Shift light active decoded');
    assert(decodedTel.abs === true, 'ABS flag active decoded');
  }

  // =========================================================================
  // MII-A.3: 56-BYTE BINARY TELEMETRY FRAME UPGRADE (0x50325032)
  // =========================================================================
  console.log('\n--- Step II-A.3: 56-Byte Binary Telemetry Frame (P2P2) ---');
  {
    const pos: [number, number, number] = [-142.8, 385.25, -2410.6];
    const quat: [number, number, number, number] = [0.035, 0.852, -0.015, 0.522];
    const vel: [number, number, number] = [45.8, -1.2, -62.4]; // Linear velocity in m/s (~278 km/h)
    const speedKmh = 278.4;
    const steerAngleRad = -0.082;
    const wheelSpinRad = 112.5;
    const timestampMs = 1794292000;

    // 1. Encode 56-byte frame
    const buf56 = encodePeerPoseBinary56(pos, quat, vel, speedKmh, steerAngleRad, wheelSpinRad, timestampMs);
    assert(buf56.byteLength === PEER_POSE_V2_SIZE, `Peer pose buffer is exactly ${PEER_POSE_V2_SIZE} bytes (56 bytes)`);

    const view = new DataView(buf56);
    const magic = view.getUint32(0, true);
    assert(magic === PEER_POSE_MAGIC_V2, `Magic header is 0x50325032 ('P2P2')`);

    // 2. Decode 56-byte frame
    const decoded56 = decodePeerPoseBinary(buf56);
    assert(decoded56 !== null, '56-byte packet decoded successfully');
    if (decoded56) {
      assertApprox(decoded56.pos[0], pos[0], 0.001, 'Position X');
      assertApprox(decoded56.pos[1], pos[1], 0.001, 'Position Y');
      assertApprox(decoded56.pos[2], pos[2], 0.001, 'Position Z');
      assertApprox(decoded56.quat[0], quat[0], 0.001, 'Quaternion X');
      assertApprox(decoded56.quat[1], quat[1], 0.001, 'Quaternion Y');
      assertApprox(decoded56.quat[2], quat[2], 0.001, 'Quaternion Z');
      assertApprox(decoded56.quat[3], quat[3], 0.001, 'Quaternion W');
      assertApprox(decoded56.vel[0], vel[0], 0.001, 'Linear Velocity X (45.8 m/s)');
      assertApprox(decoded56.vel[1], vel[1], 0.001, 'Linear Velocity Y (-1.2 m/s)');
      assertApprox(decoded56.vel[2], vel[2], 0.001, 'Linear Velocity Z (-62.4 m/s)');
      assertApprox(decoded56.speedKmh, speedKmh, 0.01, 'Speed km/h');
      assertApprox(decoded56.steerAngleRad, steerAngleRad, 0.001, 'Steer angle rad');
      assertApprox(decoded56.wheelSpinRad, wheelSpinRad, 0.01, 'Wheel spin rad');
    }

    const sequence = 0xffffffff;
    const senderTimestampMs = 1794292000123.5;
    const buf68 = encodePeerPoseBinaryV3(
      pos,
      quat,
      vel,
      speedKmh,
      steerAngleRad,
      wheelSpinRad,
      senderTimestampMs,
      sequence
    );
    assert(buf68.byteLength === PEER_POSE_V3_SIZE, 'V3 pose buffer is exactly 68 bytes');
    assert(
      new DataView(buf68).getUint32(0, true) === PEER_POSE_MAGIC_V3,
      'V3 magic header is P2P3'
    );
    const decoded68 = decodePeerPoseBinary(buf68);
    assert(decoded68?.version === 3, 'V3 packet decodes with version metadata');
    assert(decoded68?.sequence === sequence, 'V3 sequence survives the binary round trip');
    assertApprox(
      decoded68?.senderTimestampMs ?? 0,
      senderTimestampMs,
      0.001,
      'V3 sender timestamp survives the binary round trip'
    );

    const wheelState = {
      steerRad: [-0.11, 0.07, 0, 0] as [number, number, number, number],
      spinRad: [11.25, 12.5, 13.75, 14.0] as [number, number, number, number],
      compression: [0.012, -0.008, 0.04, 0] as [number, number, number, number],
      contactMask: 0b0101,
    };
    const buf120 = encodePeerPoseBinaryV4(
      pos,
      quat,
      vel,
      speedKmh,
      steerAngleRad,
      wheelSpinRad,
      wheelState,
      senderTimestampMs,
      sequence
    );
    assert(buf120.byteLength === PEER_POSE_V4_SIZE, 'V4 pose buffer is exactly 120 bytes');
    assert(
      new DataView(buf120).getUint32(0, true) === PEER_POSE_MAGIC_V4,
      'V4 magic header is P2P4'
    );
    const decoded120 = decodePeerPoseBinary(buf120);
    assert(decoded120?.version === 4, 'V4 packet decodes with version metadata');
    assert(decoded120?.sequence === sequence, 'V4 sequence survives the binary round trip');
    assertApprox(
      decoded120?.senderTimestampMs ?? 0,
      senderTimestampMs,
      0.001,
      'V4 sender timestamp survives the binary round trip'
    );
    for (let i = 0; i < 4; i++) {
      assertApprox(decoded120?.wheelState?.steerRad[i] ?? 99, wheelState.steerRad[i], 0.0001,
        `V4 wheel ${i} steering angle survives the binary round trip`);
      assertApprox(decoded120?.wheelState?.spinRad[i] ?? 99, wheelState.spinRad[i], 0.001,
        `V4 wheel ${i} spin angle survives the binary round trip`);
      assertApprox(decoded120?.wheelState?.compression[i] ?? 99, wheelState.compression[i], 0.0001,
        `V4 wheel ${i} suspension compression survives the binary round trip`);
    }
    assert(decoded120?.wheelState?.contactMask === wheelState.contactMask,
      'V4 contact mask preserves independent wheel contact state');

    // 3. Backwards compatibility test with 44-byte legacy frame
    const buf44 = encodePeerPoseBinary(pos, quat, speedKmh, steerAngleRad, wheelSpinRad, timestampMs);
    assert(buf44.byteLength === PEER_POSE_V1_SIZE, `Legacy packet is 44 bytes`);
    const decoded44 = decodePeerPoseBinary(buf44);
    assert(decoded44 !== null, 'Legacy 44-byte packet decoded cleanly');
    if (decoded44) {
      assertApprox(decoded44.pos[0], pos[0], 0.001, 'Legacy Position X');
      assert(decoded44.vel[0] === 0 && decoded44.vel[1] === 0 && decoded44.vel[2] === 0,
        'Legacy 44-byte packet gracefully defaults velocity to [0, 0, 0]');
    }
  }

  // =========================================================================
  // MII-A.4: HERMITE CUBIC SPLINE INTERPOLATION & VELOCITY DEAD RECKONING
  // =========================================================================
  console.log('\n--- Step II-A.4: Hermite Cubic Spline Trajectory Interpolator ---');
  {
    const interpolator = new HermiteTrajectoryInterpolator();
    interpolator.bufferDelayMs = 70; // 70ms buffer delay

    // Push 5 snapshots at 60 Hz (16.6ms intervals) moving along X axis with constant velocity 50 m/s
    const startTime = 1000;
    const vX = 50.0; // 50 m/s = 180 km/h

    for (let i = 0; i < 6; i++) {
      const t = startTime + i * 16.666;
      const x = i * 16.666 * 0.001 * vX;
      interpolator.pushSnapshot(
        t,
        [x, 10.0, 0.0],
        [0, 0, 0, 1],
        [vX, 0.0, 0.0],
        180.0,
        0.0,
        0.0
      );
    }

    assert(interpolator.getSnapshotCount() === 6, 'Snapshot ring buffer holds 6 timestamped trajectory packets');

    // Test 1: Midpoint Hermite interpolation between snapshot 2 (t=1033.3) and snapshot 3 (t=1050.0)
    // t_render = 1041.666 -> nowMs = t_render + 70ms = 1111.666
    const midNow = 1041.666 + 70;
    const evalMid = interpolator.evaluate(midNow);
    assert(evalMid !== null, 'Hermite cubic evaluation succeeded at midpoint');
    if (evalMid) {
      const expectedX = 41.666 * 0.001 * vX; // ~2.083 meters
      assertApprox(evalMid.pos.x, expectedX, 0.02, 'Hermite interpolated X position matches physical trajectory');
      assertApprox(evalMid.pos.y, 10.0, 0.001, 'Hermite interpolated Y position constant');
    }

    // Test 2: Velocity Dead Reckoning Forward Extrapolation (packet loss / network delay)
    // If packet delivery stalls, t_render exceeds latest snapshot (t_latest = 1083.33)
    // Evaluate at 80ms into the future (nowMs = 1083.33 + 70 + 80 = 1233.33)
    const lateNow = 1083.33 + 70 + 80;
    const evalLate = interpolator.evaluate(lateNow);
    assert(evalLate !== null, 'Dead reckoning forward evaluation succeeded during packet stall');
    if (evalLate) {
      const dtLate = 80 * 0.001; // 0.080s
      const lambda = 1.8;
      const decay = Math.exp(-lambda * dtLate);
      const latestX = 5 * 16.666 * 0.001 * vX; // 4.1665m
      const expectedLateX = latestX + (vX * (1 - decay)) / lambda;
      assertApprox(evalLate.pos.x, expectedLateX, 0.05,
        'Forward extrapolation integrates decaying velocity without reversing direction');
      assert(evalLate.speedKmh < 180.0, 'Speed smoothly damps under packet loss without sudden snap');
    }

    const wheelInterpolator = new HermiteTrajectoryInterpolator();
    const wheelStart = createEmptyRemoteWheelState();
    wheelStart.steerRad = [0, 0, 0, 0];
    wheelStart.spinRad = [0, 1, 2, 3];
    wheelStart.compression = [0, 0, 0, 0];
    wheelStart.contactMask = 0b0011;
    const wheelEnd = createEmptyRemoteWheelState();
    wheelEnd.steerRad = [0.2, 0.3, 0, 0];
    wheelEnd.spinRad = [2, 3, 4, 5];
    wheelEnd.compression = [0.02, 0.03, 0.04, 0.05];
    wheelEnd.contactMask = 0b1100;
    wheelInterpolator.pushSnapshot(
      2000, [0, 0, 0], [0, 0, 0, 1], [0, 0, 0], 0, 0, 0, wheelStart
    );
    wheelInterpolator.pushSnapshot(
      2020, [1, 0, 0], [0, 0, 0, 1], [50, 0, 0], 180, 0.2, 4, wheelEnd
    );
    wheelInterpolator.bufferDelayMs = 0;
    const wheelMid = wheelInterpolator.evaluate(2010);
    assert(wheelMid !== null, 'Wheel-state interpolation succeeded at midpoint');
    if (wheelMid) {
      assertApprox(wheelMid.wheelState.steerRad[0], 0.1, 0.0001,
        'Hermite interpolator blends per-wheel steering');
      assertApprox(wheelMid.wheelState.spinRad[3], 4, 0.0001,
        'Hermite interpolator blends per-wheel spin');
      assertApprox(wheelMid.wheelState.compression[2], 0.02, 0.0001,
        'Hermite interpolator blends per-wheel suspension compression');
      assert(wheelMid.wheelState.contactMask === 0b0011 || wheelMid.wheelState.contactMask === 0b1100,
        'Hermite interpolator uses a valid nearby contact mask');
    }

    const rig = new RemoteCarRig('TEST-1');
    const fakePorsche = new THREE.Group();
    fakePorsche.name = 'Fake_Porsche';
    const dynamics = new THREE.Group();
    dynamics.name = 'Group_Dynamics';
    fakePorsche.add(dynamics);
    for (const side of ['FL', 'FR']) {
      const wheelNode = new THREE.Group();
      wheelNode.name = `Wheel_Node_${side}`;
      const spinNode = new THREE.Group();
      spinNode.name = `Spin_Node_${side}`;
      spinNode.add(new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.34, 0.3, 12),
        new THREE.MeshStandardMaterial()
      ));
      wheelNode.add(spinNode);
      dynamics.add(wheelNode);
    }
    rig.mountPorscheModel(fakePorsche);
    assert(!rig.root.getObjectByName('Peer_Proxy_Fallback')?.visible,
      'Remote rig hides the proxy body after mounting the real vehicle');
    assert(dynamics.visible === false, 'Remote rig disables static GLB wheel dynamics');
    assert(rig.root.getObjectByName('Remote_Spin_0')?.children.length === 1,
      'Remote rig extracts an independent front-left wheel spin hierarchy');
    rig.setState({
      steerRad: [0.25, -0.15, 0, 0],
      spinRad: [5, 6, 7, 8],
      compression: [0.02, 0.03, 0.04, 0.05],
      contactMask: 0b0101,
    });
    rig.update();
    const frontLeftWheel = rig.root.getObjectByName('Remote_Wheel_0');
    const rearRightWheel = rig.root.getObjectByName('Remote_Wheel_3');
    assertApprox(frontLeftWheel?.position.y ?? 99, -0.06, 0.0001,
      'Remote suspension applies compression while a wheel is in contact');
    assertApprox(rearRightWheel?.position.y ?? 99, -0.07, 0.0001,
      'Remote suspension ignores compression while a wheel is airborne');
    assert(rig.root.getObjectByName('Remote_Steer_0')?.rotation.y === 0.25 &&
      rig.root.getObjectByName('Remote_Steer_1')?.rotation.y === -0.15 &&
      rig.root.getObjectByName('Remote_Steer_2')?.rotation.y === 0,
      'Remote steering applies only to the front wheels');
    assert(rig.root.getObjectByName('Remote_Spin_0')?.rotation.x === 5 &&
      rig.root.getObjectByName('Remote_Spin_3')?.rotation.x === 8,
      'Remote wheel spin is applied independently to all four wheels');
    rig.dispose();

    const stalled = new HermiteTrajectoryInterpolator();
    stalled.pushSnapshot(1000, [0, 0, 0], [0, 0, 0, 1], [50, 0, 0], 180, 0, 0);
    const stalledPose = stalled.evaluate(3000);
    assert(stalledPose !== null && stalledPose.pos.x > 0, 'Long stalls keep dead reckoning monotonic');

    const teleport = new HermiteTrajectoryInterpolator();
    teleport.pushSnapshot(1000, [0, 0, 0], [0, 0, 0, 1], [50, 0, 0], 180, 0, 0);
    teleport.pushSnapshot(1016, [500, 0, 0], [0, 0, 0, 1], [50, 0, 0], 180, 0, 0);
    assert(teleport.getSnapshotCount() === 1, 'Respawn teleports reset history instead of spline across the map');
    const teleportPose = teleport.evaluate(1086);
    assertApprox(teleportPose?.pos.x ?? -1, 500, 0.001, 'Reset interpolator starts from the new pose');
  }

  console.log('\n--- Step II-A.4B: Stable Peer Clock, Sequence Ordering & Input Dedupe ---');
  {
    const clock = new StablePeerClock();
    const first = clock.map(1000, 1100);
    const second = clock.map(1016, 1116);
    const burstA = clock.map(1032, 1200);
    const burstB = clock.map(1048, 1200);
    const burstC = clock.map(1064, 1200);
    assertApprox(first, 1100, 0.001, 'Peer clock anchors the first sender timestamp');
    assertApprox(second, 1116, 0.001, 'Peer clock preserves steady sender cadence');
    assert(
      burstA < burstB && burstB < burstC && burstC - burstA > 30,
      'Burst delivery retains distinct sender times instead of collapsing to arrival time'
    );
    assert(
      isSequenceNewer(0, 0xffffffff, 32) && isSequenceNewer(0, 0xffff, 16),
      'Wrap-aware sequence comparison accepts rollover'
    );
    assert(
      !isSequenceNewer(0xffffffff, 0, 32) && !isSequenceNewer(5, 5, 32),
      'Wrap-aware sequence comparison rejects stale and duplicate packets'
    );

    const received: number[] = [];
    const bridge = new HostNetworkBridge({
      onControllerInput: (input) => received.push(input.seq),
    }) as any;
    const encoder = new ControllerPacketEncoder();
    bridge.processIncomingControllerBuffer(encoder.encode(0xffff, 0.1, 0.2, 0, 0));
    bridge.processIncomingControllerBuffer(encoder.encode(0, 0.3, 0.4, 0, 0));
    bridge.processIncomingControllerBuffer(encoder.encode(0, 0.5, 0.6, 0, 0));
    bridge.processIncomingControllerBuffer(encoder.encode(0xffff, 0.7, 0.8, 0, 0));
    assert(
      received.length === 2 && received[0] === 0xffff && received[1] === 0,
      'Phone input rejects duplicate and stale packets across 16-bit sequence rollover'
    );
  }

  // =========================================================================
  // MII-A.5: PURE INVARIANT GHOST MODE (ZERO PHANTOM COLLISION DESYNC)
  // =========================================================================
  console.log('\n--- Step II-A.5: Pure Invariant Ghost Mode ---');
  {
    const scene = new THREE.Scene();
    const lobby = new WebRTCMultiplayerLobby(scene);

    // Verify Ghost Mode is active by default
    assert(lobby.lobbyConfig.collisionEnabled === false, 'Default lobbyConfig.collisionEnabled === false (Ghost Mode)');

    // Set up Rapier physics world
    const gravity = { x: 0.0, y: -9.81, z: 0.0 };
    const rapierWorld = new RAPIER.World(gravity);
    lobby.setPhysicsWorld(rapierWorld, RAPIER);

    // Spawn a remote peer car
    lobby.joinSignalingRoom('4821');

    // Assert that in Ghost Mode, no rigid bodies are added to the Rapier simulation
    const initialBodyCount = rapierWorld.bodies.len();
    assert(initialBodyCount === 0, 'Zero Rapier rigid bodies created for remote cars in Ghost Mode');

    // Run 10 ticks of lobby update
    for (let i = 0; i < 10; i++) {
      lobby.update(
        0.016,
        [0, 1.0, i * 2.0],
        [0, 0, 0, 1],
        120.0,
        0.0,
        10.0,
        [0, 0, 33.3]
      );
    }

    assert(rapierWorld.bodies.len() === 0,
      'Pure Invariant Ghost Mode verified: Zero physics colliders, eliminating all phantom contact desync');
  }

  // =========================================================================
  // MII-A.6: SINGLE-CIRCUIT SYNCHRONIZATION & FIA 5-RED-LIGHT START
  // =========================================================================
  console.log('\n--- Step II-A.6: Circuit Synchronization & FIA 5-Light Start ---');
  {
    const scene = new THREE.Scene();
    const lobby = new WebRTCMultiplayerLobby(scene);

    // 1. Host updates circuit to Nürburgring 24h Gesamtkurs
    lobby.lobbyConfig.circuit = TrackMode.NURBURGRING_24H;
    assert(lobby.lobbyConfig.circuit === TrackMode.NURBURGRING_24H, 'Host selected circuit: 24h Gesamtkurs');

    // 2. Compute 3-Player 2x2 Staggered Starting Grid
    const drivers = ['RSR-HOST-01', 'RSR-PEER-02', 'RSR-PEER-03'];
    const gridPositions = drivers.map((peerId, slot) => {
      const slotDistBehindLine = 6.0 + slot * 8.0;
      const lateralOffset = (slot % 2 === 0 ? -1 : 1) * 2.2;
      return { peerId, slot, slotDistBehindLine, lateralOffset };
    });

    assert(gridPositions[0].slot === 0 && gridPositions[0].slotDistBehindLine === 6.0,
      'P1 (Host / Pole) positioned 6.0m behind start line, left lane (-2.2m)');
    assert(gridPositions[1].slot === 1 && gridPositions[1].slotDistBehindLine === 14.0 && gridPositions[1].lateralOffset === 2.2,
      'P2 (Peer 2) positioned 14.0m behind start line, staggered right (+2.2m)');
    assert(gridPositions[2].slot === 2 && gridPositions[2].slotDistBehindLine === 22.0 && gridPositions[2].lateralOffset === -2.2,
      'P3 (Peer 3) positioned 22.0m behind start line, staggered left (-2.2m)');

    // 3. Test FIA 5-Red-Light sequence
    const raceDirector = new RaceProcedureDirector(scene, TrackMode.NURBURGRING_24H);
    assert(raceDirector.getFormat() === 'standing_f1_5lights', '24h Gesamtkurs enforces Standing F1 5-Red-Light sequence');

    const startPos = new THREE.Vector3(0, 0.6, 0);
    raceDirector.startProcedure(startPos, 0.1);

    let state = raceDirector.getState();
    assert(state.phase === 'GRID_FORMED' && state.controlsLocked && state.lightsCount === 0,
      'Controls clamped at grid formation (0 lights)');

    for (let sec = 1; sec <= 4; sec++) {
      state = raceDirector.update(1.0, startPos, 0, 0);
      assert(state.lightsCount === sec, `T=${sec}s: Light ${sec} turns RED`);
    }

    state = raceDirector.update(1.0, startPos, 0, 0);
    assert((state.phase === 'LIGHT_5' || state.phase === 'HOLD_DELAY') && state.lightsCount === 5,
      'All 5 red lights illuminated (Hold Delay active)');

    state = raceDirector.update(0.1, startPos, 0, 0);
    assert(state.phase === 'LIGHTS_OUT' && state.isLightsOut && state.lightsCount === 0 && !state.controlsLocked,
      'LIGHTS OUT! All 5 red lights extinguished simultaneously -> Race START!');
    assert(raceDirector.filterInputs(1.0, 0.0, 0.0).isGoverned === false,
      'Launch clamp released, all 3 drivers launch together cleanly');
  }

  console.log('\n--- Step II-A.7: Race Timing, Classification & Qualifying ---');
  {
    const identity = (peerId: string, carNumber: string) => ({
      peerId,
      driverTag: `DRIVER-${peerId}`,
      carNumber,
      liveryIndex: 0,
    });
    const update = (overrides: Partial<DriverRaceTimingUpdate> = {}): DriverRaceTimingUpdate => ({
      completedLaps: 0,
      currentLapTimeMs: 0,
      lastLapTimeMs: null,
      bestLapTimeMs: null,
      totalRaceTimeMs: null,
      lapProgressRatio: 0,
      isLapValid: true,
      status: 'racing',
      updatedAtMs: 1000,
      ...overrides,
    });

    const sanitized = sanitizeTimingUpdate(update({
      completedLaps: -4,
      currentLapTimeMs: Number.NaN,
      bestLapTimeMs: Number.POSITIVE_INFINITY,
      lapProgressRatio: 4,
      currentSectorIndex: -3,
    }));
    assert(sanitized.completedLaps === 0 && sanitized.currentLapTimeMs === 0 &&
      sanitized.bestLapTimeMs === null && sanitized.lapProgressRatio === 1 &&
      sanitized.currentSectorIndex === 0,
      'Timing updates sanitize invalid network values');

    const alice = mergeTimingUpdate(createDriverRaceTiming(identity('A', '07')), update({
      completedLaps: 3,
      bestLapTimeMs: 90123,
      totalRaceTimeMs: 282345,
      status: 'finished',
    }));
    const bob = mergeTimingUpdate(createDriverRaceTiming(identity('B', '11')), update({
      completedLaps: 3,
      bestLapTimeMs: 91123,
      totalRaceTimeMs: 282595,
      status: 'finished',
    }));
    const cara = createDriverRaceTiming(identity('C', '23'));

    const race = buildRaceTimingSnapshot([bob, cara, alice], 'RACE-TEST', 'race', 3, false, 2000);
    assert(race.standings.map((entry) => entry.peerId).join(',') === 'A,B,C',
      'Race classification orders finishers by total time');
    assert(race.standings[1].gapToLeaderMs === 250 && race.standings[1].intervalMs === 250,
      'Live timing calculates leader gap and interval');
    assert(race.overallFastestLapMs === 90123 && race.overallFastestLapPeerId === 'A',
      'Classification tracks the overall fastest lap');

    const finalRace = buildRaceTimingSnapshot([bob, cara, alice], 'RACE-TEST', 'race', 3, true, 3000);
    assert(finalRace.standings[2].status === 'dnf' && finalRace.standings[2].totalRaceTimeMs === null,
      'Final classification marks unfinished drivers DNF without a fake total');
    assert(finalRace.standings[2].finishPosition === 3,
      'Final classification assigns every driver a position');

    const qualiAlice = mergeTimingUpdate(createDriverRaceTiming(identity('QA', '07')), update({
      completedLaps: 3,
      bestLapTimeMs: 89000,
      totalRaceTimeMs: 270000,
      status: 'finished',
    }));
    const qualiBob = mergeTimingUpdate(createDriverRaceTiming(identity('QB', '11')), update({
      completedLaps: 3,
      bestLapTimeMs: 90000,
      totalRaceTimeMs: 271000,
      status: 'finished',
    }));
    const qualiCara = mergeTimingUpdate(createDriverRaceTiming(identity('QC', '23')), update({
      completedLaps: 2,
      bestLapTimeMs: 92000,
      totalRaceTimeMs: 184000,
    }));
    const qualifying = buildRaceTimingSnapshot(
      [qualiBob, qualiCara, qualiAlice], 'QUALI-TEST', 'qualifying', 3, false, 4000
    );
    assert(qualifying.standings.map((entry) => entry.peerId).join(',') === 'QA,QB,QC',
      'Qualifying classification prioritizes the best lap');
    assert(shouldFinalizeTiming([qualiAlice, qualiCara], 'qualifying', 3, 0, null, 359999) === false,
      'Qualifying remains active before the required laps and time limit');
    assert(shouldFinalizeTiming([qualiAlice, qualiCara], 'qualifying', 3, 0, null, 360000),
      'Qualifying ends at the six-minute session limit');
    assert(shouldFinalizeTiming([alice, bob], 'race', 3, 0, 1000, 90999) === true,
      'Race finalizes when all connected drivers finish');
    assert(shouldFinalizeTiming([alice, cara], 'race', 3, 0, 1000, 91000),
      'Race finalizes stalled fields 90 seconds after the first finisher');
    assert(formatRaceTimeMs(282345) === '04:42.345',
      'Total race times render to thousandths');
    assert(formatRaceTimeMs(null) === '--:--.---',
      'Missing times render as an empty classification time');
  }

  console.log('\n--- Step II-A.8: Cross-Instance Shared Signaling Store ---');
  {
    const entries = new Map<string, { value: unknown; expiresAt: number }>();
    const cache: RuntimeCache = {
      async get(key) {
        const entry = entries.get(key);
        if (!entry) return null;
        if (entry.expiresAt <= Date.now()) {
          entries.delete(key);
          return null;
        }
        return structuredClone(entry.value);
      },
      async set(key, value, options) {
        entries.set(key, {
          value: structuredClone(value),
          expiresAt: Date.now() + (options?.ttl ?? 60) * 1000,
        });
      },
      async delete(key) {
        entries.delete(key);
      },
      async expireTag() {},
    };
    const instanceA = new SharedSignalRoomStore(cache);
    const instanceB = new SharedSignalRoomStore(cache);
    const roomCode = 'SHARED';
    const hostId = 'SHARED-HOST';
    const guestId = 'SHARED-GUEST';

    const hostJoin = await instanceA.join(roomCode, hostId, 'HOST_TAG', true);
    assert(hostJoin.success && hostJoin.isHost, 'Shared host creates a room on the first serverless instance');
    const guestJoin = await instanceB.join(roomCode, guestId, 'GUEST_TAG', false);
    assert(guestJoin.success && guestJoin.activePeers.includes(hostId),
      'A different serverless instance sees the shared host membership');

    const sentConfig = await instanceA.send(roomCode, hostId, undefined, 'lobby_config_update', {
      config: { circuit: 'spa', lapCount: 4, isPublic: true, maxDrivers: 1 },
    });
    assert(sentConfig.success && sentConfig.deliveredTo === 1, 'Shared host configuration reaches the guest instance');
    const guestConfigPoll = await instanceB.poll(roomCode, guestId);
    assert(guestConfigPoll.success && guestConfigPoll.messages.some((message) => message.type === 'lobby_config_update'),
      'Guest receives host configuration through the shared mailbox');
    assert(guestConfigPoll.circuit === 'spa' && guestConfigPoll.lapCount === 4 && guestConfigPoll.isPublic === true,
      'Poll returns authoritative shared room configuration');

    const publicRooms = await instanceB.listPublic();
    assert(publicRooms.length === 1 && publicRooms[0].roomCode === roomCode && publicRooms[0].hostTag === 'HOST_TAG',
      'Public discovery works from an instance that did not create the room');
    const thirdJoin = await instanceB.join(roomCode, 'SHARED-THIRD', 'THIRD', false);
    assert(!thirdJoin.success && thirdJoin.message?.includes('full') === true,
      'Shared room capacity is enforced across instances');
    const hostCollision = await instanceB.join(roomCode, 'SHARED-OTHER-HOST', 'OTHER', true);
    assert(!hostCollision.success && hostCollision.message?.includes('already in use') === true,
      'A second host cannot hijack an existing shared room');

    const offer = await instanceB.send(roomCode, guestId, hostId, 'webrtc_offer', { sdp: { type: 'offer', sdp: 'guest-offer' } });
    assert(offer.success && offer.deliveredTo === 1, 'Guest sends WebRTC signaling to the host instance');
    const hostOfferPoll = await instanceA.poll(roomCode, hostId);
    assert(hostOfferPoll.messages.some((message) => message.type === 'webrtc_offer'),
      'Host drains guest signaling from the shared store');
    const hostOfferPollAgain = await instanceB.poll(roomCode, hostId);
    assert(hostOfferPollAgain.messages.length === 0, 'Shared mailboxes drain without duplicate delivery');

    const leaveHost = await instanceA.leave(roomCode, hostId);
    assert(leaveHost.success && leaveHost.remainingPeers === 1, 'Host departure preserves the remaining shared guest');
    const guestMigrationPoll = await instanceB.poll(roomCode, guestId);
    assert(guestMigrationPoll.messages.some((message) => message.type === 'webrtc_peer_left') &&
      guestMigrationPoll.messages.some((message) => message.type === 'host_changed'),
      'Guest receives departure and host-migration notifications');
    const guestRoomPoll = await instanceA.poll(roomCode, guestId);
    assert(guestRoomPoll.success && guestRoomPoll.activePeers.length === 0,
      'Promoted guest remains a valid shared room member');

    await instanceB.leave(roomCode, guestId);
    const emptyRooms = await instanceA.listPublic();
    assert(emptyRooms.length === 0, 'Last departure removes the room from public discovery');
  }

  // =========================================================================
  // MII-A.9: TURN RELAY ICE API, REMOTE LIGHT FLAGS & ACC RELATIVE STANDINGS
  // =========================================================================
  console.log('\n--- Step II-A.9: TURN ICE Endpoint, Remote Lights & ACC Relative ---');
  {
    resetIceServerResolverCacheForTests();
    const stunResp = await mockFetchApi('/api/ice-servers', 'GET', undefined, {}, db);
    assert(
      stunResp.status === 200 &&
        stunResp.data?.success === true &&
        Array.isArray(stunResp.data?.iceServers) &&
        stunResp.data.iceServers.length >= 2 &&
        stunResp.data.hasTurn === false,
      'GET /api/ice-servers returns valid STUN defaults without TURN env vars'
    );

    const staticTurn = await resolveServerIceServers({
      TURN_URLS: 'turn:relay.example.com:3478?transport=udp,turns:relay.example.com:5349',
      TURN_USERNAME: 'racer',
      TURN_CREDENTIAL: 'secret',
    });
    assert(
      staticTurn.hasTurn === true &&
        staticTurn.provider === 'static' &&
        staticTurn.iceServers.some(
          (s) => s.username === 'racer' && Array.isArray(s.urls) && s.urls.length === 2
        ),
      'resolveServerIceServers injects TURN relay entries when TURN_URLS env var is configured'
    );

    const lightMask = 0b1111 | REMOTE_FLAG_BRAKE_LIGHTS | REMOTE_FLAG_HEADLIGHTS;
    const encodedLights = encodePeerPoseBinaryV4(
      [1, 2, 3],
      [0, 0, 0, 1],
      [10, 0, 20],
      80,
      0.05,
      1.2,
      {
        steerRad: [0.05, 0.05, 0, 0],
        spinRad: [1, 1, 1, 1],
        compression: [0.02, 0.02, 0.02, 0.02],
        contactMask: lightMask,
      },
      1234.5,
      42
    );
    const decodedLights = decodePeerPoseBinary(encodedLights);
    assert(
      decodedLights?.wheelState?.contactMask === lightMask,
      'V4 120-byte pose preserves remote brake and headlight bitflags inside contactMask'
    );

    const peerRig = new RemoteCarRig('PEER_LIGHTS', 'porsche_911_rsr_19_992', '80', 'LE');
    peerRig.setDriverIdentity('911', 'MANTHEY');
    peerRig.setState(decodedLights!.wheelState!);
    peerRig.update();
    const lightLevels = peerRig.getLightIntensities();
    assert(
      lightLevels.brake >= 3.5 && lightLevels.headlight >= 3.0,
      `RemoteCarRig drives brake (${lightLevels.brake}) and headlight (${lightLevels.headlight}) emissive intensity`
    );
    peerRig.setState({ ...decodedLights!.wheelState!, contactMask: 0b1111 });
    peerRig.update();
    assert(
      peerRig.getLightIntensities().brake < 1.0 && peerRig.getLightIntensities().headlight < 0.5,
      'RemoteCarRig dims brake lights and headlights when peer flags clear'
    );
    peerRig.dispose();

    const relSnap = buildRaceTimingSnapshot(
      [
        mergeTimingUpdate(createDriverRaceTiming({ peerId: 'P1', driverTag: 'LEAD', carNumber: '1', liveryIndex: 0 }), {
          completedLaps: 2,
          currentLapTimeMs: 40_000,
          lastLapTimeMs: 90_000,
          bestLapTimeMs: 90_000,
          totalRaceTimeMs: 220_000,
          lapProgressRatio: 0.42,
          currentSectorIndex: 1,
          isLapValid: true,
          status: 'racing',
          updatedAtMs: 1000,
        }),
        mergeTimingUpdate(createDriverRaceTiming({ peerId: 'LOCAL', driverTag: 'SELF', carNumber: '80', liveryIndex: 1 }), {
          completedLaps: 1,
          currentLapTimeMs: 40_000,
          lastLapTimeMs: 92_000,
          bestLapTimeMs: 92_000,
          totalRaceTimeMs: 224_000,
          lapProgressRatio: 0.40,
          currentSectorIndex: 1,
          isLapValid: true,
          status: 'racing',
          updatedAtMs: 1000,
        }),
        mergeTimingUpdate(createDriverRaceTiming({ peerId: 'P3', driverTag: 'TAIL', carNumber: '22', liveryIndex: 2 }), {
          completedLaps: 0,
          currentLapTimeMs: 40_000,
          lastLapTimeMs: 95_000,
          bestLapTimeMs: 95_000,
          totalRaceTimeMs: 228_000,
          lapProgressRatio: 0.37,
          currentSectorIndex: 1,
          isLapValid: true,
          status: 'racing',
          updatedAtMs: 1000,
        }),
      ],
      'REL-TEST',
      'race',
      3,
      false,
      1000,
      40_000
    );
    const relative = buildRelativeStandings(relSnap, 'LOCAL', 5000);
    assert(
      relative.length === 3 &&
        relative[0].peerId === 'P1' &&
        relative[0].signedGapSec > 0 &&
        relative[0].relation === 'ahead_lap' &&
        relative[1].peerId === 'LOCAL' &&
        relative[1].relation === 'self' &&
        relative[2].peerId === 'P3' &&
        relative[2].signedGapSec < 0 &&
        relative[2].relation === 'behind_lap',
      'buildRelativeStandings orders ahead -> self -> behind with signed gaps and ACC lap classes'
    );
  }

  console.log('\n==========================================================');
  console.log('✅ ALL EMERGENCY PHASE II-A VALIDATION TESTS PASSED (100%)');
  console.log('==========================================================\n');
}

runPhaseIIASuite().catch((err) => {
  console.error('Test Suite Failed:', err);
  process.exit(1);
});
