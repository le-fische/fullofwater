import { IncomingMessage, ServerResponse } from 'http';
import { globalDriverDatabase, DriverDatabase } from './db/driver-database';
import {
  RegisterPayload,
  LoginPayload,
  ClaimGuestPayload,
  LapSubmissionPayload,
  LeaderboardFilter,
} from '../common/auth/driver-types';
import {
  isRuntimeCacheEnabled,
  savePairingSession,
  markPairVerified,
  checkPairVerified,
  pushPairSignal,
  readPairSignals,
} from './pair-signal-store';
import {
  joinSharedSignalRoom,
  leaveSharedSignalRoom,
  sendSharedSignalMessage,
  pollSharedSignalMessages,
  listSharedPublicSignalRooms,
} from './signal-room-store';

async function readJsonBody<T>(req: IncomingMessage): Promise<T | null> {
  // Vercel Node.js serverless runtime pre-parses req.body and drains the stream
  // before invoking the default handler, so reading via stream events would hang until 504.
  const preParsed = (req as any).body;
  if (preParsed !== undefined) {
    if (typeof preParsed === 'string') {
      try {
        return preParsed ? (JSON.parse(preParsed) as T) : ({} as T);
      } catch {
        return null;
      }
    }
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(preParsed)) {
      try {
        const text = preParsed.toString('utf-8');
        return text ? (JSON.parse(text) as T) : ({} as T);
      } catch {
        return null;
      }
    }
    if (typeof preParsed === 'object' && preParsed !== null) {
      return preParsed as T;
    }
  }

  if ((req as any).readableEnded) {
    return {} as T;
  }

  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 50 * 1024 * 1024) {
        // Guard against massive payloads
        req.destroy();
        resolve(null);
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

function resolveApiPathname(req: IncomingMessage, url: URL): string {
  const rawPath = url.pathname || '';
  const isRewriteTarget =
    rawPath === '/api/[...route]' ||
    rawPath === '/api/[...route].js' ||
    rawPath === '/api/%5B...route%5D' ||
    rawPath === '/api/%5B...route%5D.js' ||
    rawPath === '/api/handler' ||
    rawPath === '/api/index';

  if (isRewriteTarget) {
    const qPath = url.searchParams.get('__apiPath');
    if (qPath) {
      return `/api/${qPath.replace(/^\/+/, '')}`;
    }
    const reqQuery = (req as any).query;
    const paramPath = reqQuery?.__apiPath ?? reqQuery?.['...route'] ?? reqQuery?.route;
    if (Array.isArray(paramPath) && paramPath.length > 0) {
      return `/api/${paramPath.join('/').replace(/^\/+/, '')}`;
    }
    if (typeof paramPath === 'string' && paramPath.length > 0) {
      return `/api/${paramPath.replace(/^\/+/, '')}`;
    }
    const origHeader = req.headers['x-vercel-original-url'];
    if (typeof origHeader === 'string' && origHeader.startsWith('/api/')) {
      try {
        return new URL(origHeader, 'http://localhost').pathname;
      } catch {
        // ignore
      }
    }
  }
  return rawPath;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const list: Record<string, string> = {};
  if (!cookieHeader) return list;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx < 0) continue;
    const key = pair.substring(0, idx).trim();
    const val = pair.substring(idx + 1).trim();
    try {
      list[key] = decodeURIComponent(val);
    } catch {
      list[key] = val;
    }
  }
  return list;
}

function buildSessionCookieHeader(token: string, maxAgeSeconds: number = 30 * 24 * 60 * 60, isSecure: boolean = false): string {
  const parts = [
    `fullofwater_session=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'SameSite=Lax',
  ];
  if (isSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  data: unknown,
  extraHeaders?: Record<string, string | string[]>,
  originHeader?: string
): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
  if (originHeader) {
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Cookie');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(data));
}

export async function handleApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  db: DriverDatabase = globalDriverDatabase
): Promise<boolean> {
  const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
  const pathname = resolveApiPathname(req, url);
  const isSecure =
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean((req.socket as any)?.encrypted);
  const cookies = parseCookies(req.headers.cookie);

  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    sendJson(res, 204, null, undefined, originHeader);
    return true;
  }

  // 0. GET /api/health
  if (pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, {
      success: true,
      ok: true,
      vercel: process.env.VERCEL === '1',
      hasRuntimeCache: isRuntimeCacheEnabled(),
      timestamp: Date.now(),
    });
    return true;
  }

  // 1. POST /api/auth/register
  if (pathname === '/api/auth/register' && req.method === 'POST') {
    const body = await readJsonBody<RegisterPayload & { isGuest?: boolean }>(req);
    if (!body || !body.driverTag) {
      sendJson(res, 400, { success: false, message: 'Missing driverTag in request body.' });
      return true;
    }
    const result = db.register(body, !!body.isGuest);
    const headers: Record<string, string> = {};
    if (result.success && result.sessionToken) {
      headers['Set-Cookie'] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 400, result, headers);
    return true;
  }

  // 2. POST /api/auth/login
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const body = await readJsonBody<LoginPayload>(req);
    if (!body || !body.driverTagOrEmail) {
      sendJson(res, 400, { success: false, message: 'Missing driverTagOrEmail.' });
      return true;
    }
    const result = db.login(body);
    const headers: Record<string, string> = {};
    if (result.success && result.sessionToken) {
      headers['Set-Cookie'] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 401, result, headers);
    return true;
  }

  // 2b. POST /api/auth/logout
  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const token =
      (req.headers.authorization || '').replace(/^Bearer\s+/, '') ||
      cookies['fullofwater_session'] ||
      cookies['session_token'] ||
      url.searchParams.get('token') ||
      '';
    if (token) {
      db.deleteSession(token);
    }
    const clearCookie = `fullofwater_session=; Path=/; Max-Age=0; SameSite=Lax${isSecure ? '; Secure' : ''}`;
    sendJson(res, 200, { success: true, message: 'Logged out successfully.' }, { 'Set-Cookie': clearCookie });
    return true;
  }

  // 2c. POST /api/auth/send-code
  if (pathname === '/api/auth/send-code' && req.method === 'POST') {
    const body = await readJsonBody<{ email: string }>(req);
    if (!body || !body.email) {
      sendJson(res, 400, { success: false, message: 'Missing email.' });
      return true;
    }
    const result = db.sendVerificationCode(body.email);
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  // 2d. POST /api/auth/verify-code
  if (pathname === '/api/auth/verify-code' && req.method === 'POST') {
    const body = await readJsonBody<{ email: string; code: string }>(req);
    if (!body || !body.email || !body.code) {
      sendJson(res, 400, { success: false, message: 'Missing email or code.' });
      return true;
    }
    const ok = db.verifyEmail(body.email, body.code);
    sendJson(res, ok ? 200 : 400, {
      success: ok,
      message: ok ? 'Email successfully verified!' : 'Invalid or expired verification code.',
    });
    return true;
  }

  // 3. GET /api/auth/profile
  if (pathname === '/api/auth/profile' && req.method === 'GET') {
    const token =
      (req.headers.authorization || '').replace(/^Bearer\s+/, '') ||
      url.searchParams.get('token') ||
      cookies['fullofwater_session'] ||
      cookies['session_token'] ||
      '';
    const driverTag = url.searchParams.get('tag') || '';

    if (token) {
      const result = db.getAccountBySession(token);
      if (result.success) {
        const headers: Record<string, string> = {
          'Set-Cookie': buildSessionCookieHeader(token, 30 * 24 * 60 * 60, isSecure),
        };
        sendJson(res, 200, result, headers);
        return true;
      }
      if (!driverTag) {
        sendJson(res, 404, result);
        return true;
      }
    }

    if (driverTag) {
      const data = db.getDriverProfile(driverTag);
      if (!data) {
        sendJson(res, 404, { success: false, message: 'Driver tag not found.' });
      } else {
        sendJson(res, 200, { success: true, ...data });
      }
      return true;
    }

    sendJson(res, 400, { success: false, message: 'Missing token, session cookie, or tag query parameter.' });
    return true;
  }

  // 4. POST /api/auth/claim-guest
  if (pathname === '/api/auth/claim-guest' && req.method === 'POST') {
    const body = await readJsonBody<ClaimGuestPayload>(req);
    if (!body || !body.guestTag || !body.newDriverTag || !body.email) {
      sendJson(res, 400, { success: false, message: 'Missing guestTag, newDriverTag, or email.' });
      return true;
    }
    const result = db.claimGuestAccount(body);
    const headers: Record<string, string> = {};
    if (result.success && result.sessionToken) {
      headers['Set-Cookie'] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 400, result, headers);
    return true;
  }

  // 5. POST /api/stats/telemetry
  if (pathname === '/api/stats/telemetry' && req.method === 'POST') {
    const body = await readJsonBody<{
      driverTag: string;
      deltaKm?: number;
      lapCompleted?: boolean;
      isCleanLap?: boolean;
      vehicleId?: string;
      liveryName?: string;
      flightTimeDeltaSeconds?: number;
      currentSpeedKmh?: number;
    }>(req);

    if (!body || !body.driverTag) {
      sendJson(res, 400, { success: false, message: 'Missing driverTag.' });
      return true;
    }

    const updated = db.updateDriverActivity(
      body.driverTag,
      body.deltaKm || 0,
      !!body.lapCompleted,
      !!body.isCleanLap,
      body.vehicleId || '',
      body.liveryName || '',
      body.flightTimeDeltaSeconds || 0,
      body.currentSpeedKmh || 0
    );

    sendJson(res, 200, { success: true, stats: updated });
    return true;
  }

  // 6. GET /api/leaderboard
  if (pathname === '/api/leaderboard' && req.method === 'GET') {
    const filter: LeaderboardFilter = {
      circuitId: url.searchParams.get('circuit') || 'nordschleife',
      vehicleClass: url.searchParams.get('class') || undefined,
      weather: url.searchParams.get('weather') || undefined,
      inputCategory: (url.searchParams.get('input') as any) || undefined,
      limit: parseInt(url.searchParams.get('limit') || '50', 10),
      offset: parseInt(url.searchParams.get('offset') || '0', 10),
    };

    const results = db.queryLeaderboard(filter);
    sendJson(res, 200, { success: true, ...results });
    return true;
  }

  // 7. POST /api/laps/submit
  if (pathname === '/api/laps/submit' && req.method === 'POST') {
    const body = await readJsonBody<LapSubmissionPayload>(req);
    if (!body || !body.driverTag || !body.totalLapTimeMs) {
      sendJson(res, 400, { success: false, message: 'Invalid lap submission payload.' });
      return true;
    }

    const result = db.submitLap(body);
    sendJson(res, result.accepted ? 200 : 422, result);
    return true;
  }

  // 8. GET /api/ghost/wr
  if (pathname === '/api/ghost/wr' && req.method === 'GET') {
    const circuitId = url.searchParams.get('circuit') || 'nordschleife';
    const vehicleClass = url.searchParams.get('class') || 'GTE';
    const weather = url.searchParams.get('weather') || 'clear';

    const ghost = db.getWorldRecordGhost(circuitId, vehicleClass, weather);
    if (!ghost) {
      sendJson(res, 404, { success: false, message: 'No world record ghost available.' });
      return true;
    }

    sendJson(res, 200, { success: true, ghost });
    return true;
  }

  // 9. POST /api/pair/create
  if (pathname === '/api/pair/create' && req.method === 'POST') {
    const body = await readJsonBody<{ driverTag: string; hostIp?: string }>(req);
    if (!body || !body.driverTag) {
      sendJson(res, 400, { success: false, message: 'Missing driverTag.' });
      return true;
    }
    const tokenObj = db.createPairingSession(body.driverTag, body.hostIp);
    await savePairingSession(tokenObj);
    sendJson(res, 200, { success: true, pairing: tokenObj });
    return true;
  }

  // 10. POST /api/pair/verify
  if (pathname === '/api/pair/verify' && req.method === 'POST') {
    const body = await readJsonBody<{ pairToken: string; driverTag?: string }>(req);
    if (!body || !body.pairToken) {
      sendJson(res, 400, { success: false, message: 'Missing pairToken.' });
      return true;
    }
    const resVerify = await markPairVerified(body.pairToken, body.driverTag, db);
    sendJson(res, resVerify.success ? 200 : 400, resVerify);
    return true;
  }

  // 11. GET /api/pair/status
  if (pathname === '/api/pair/status' && req.method === 'GET') {
    const pairToken = url.searchParams.get('token') || '';
    if (!pairToken) {
      sendJson(res, 400, { success: false, message: 'Missing token parameter.' });
      return true;
    }
    const status = await checkPairVerified(pairToken, db);
    sendJson(res, 200, { success: true, ...status });
    return true;
  }

  // 11b. GET /api/signal/rooms (Public paddock discovery)
  if (pathname === '/api/signal/rooms' && req.method === 'GET') {
    const sharedRooms = await listSharedPublicSignalRooms();
    sendJson(res, 200, { success: true, rooms: sharedRooms ?? db.listPublicSignalRooms() });
    return true;
  }

  // 12. POST /api/signal/join (Emergency Phase II-A: Serverless WebRTC Signaling)
  if (pathname === '/api/signal/join' && req.method === 'POST') {
    const body = await readJsonBody<{
      roomCode: string;
      peerId: string;
      driverTag?: string;
      isHost?: boolean;
    }>(req);

    if (!body || !body.roomCode || !body.peerId) {
      sendJson(res, 400, { success: false, message: 'Missing roomCode or peerId.' });
      return true;
    }

    const result = await joinSharedSignalRoom(body.roomCode, body.peerId, body.driverTag, !!body.isHost) ??
      db.joinSignalRoom(body.roomCode, body.peerId, body.driverTag, !!body.isHost);
    sendJson(res, 200, result);
    return true;
  }

  // 12b. POST /api/signal/leave (Emergency Phase II-A: Leave Signaling Room)
  if (pathname === '/api/signal/leave' && req.method === 'POST') {
    const body = await readJsonBody<{
      roomCode: string;
      peerId: string;
    }>(req);

    if (!body || !body.roomCode || !body.peerId) {
      sendJson(res, 400, { success: false, message: 'Missing roomCode or peerId.' });
      return true;
    }

    const result = await leaveSharedSignalRoom(body.roomCode, body.peerId) ??
      db.leaveSignalRoom(body.roomCode, body.peerId);
    sendJson(res, 200, result);
    return true;
  }

  // 13. POST /api/signal/send (Emergency Phase II-A: Send SDP/ICE/Config)
  if (pathname === '/api/signal/send' && req.method === 'POST') {
    const body = await readJsonBody<{
      roomCode: string;
      from: string;
      to?: string;
      type: string;
      payload: any;
    }>(req);

    if (!body || !body.roomCode || !body.from || !body.type) {
      sendJson(res, 400, { success: false, message: 'Missing roomCode, from, or type in payload.' });
      return true;
    }

    const result = await sendSharedSignalMessage(body.roomCode, body.from, body.to, body.type, body.payload) ??
      db.sendSignalMessage(body.roomCode, body.from, body.to, body.type, body.payload);
    sendJson(res, result.success ? 200 : 404, result);
    return true;
  }

  // 14. GET /api/signal/poll (Emergency Phase II-A: Poll Pending WebRTC Signals)
  if (pathname === '/api/signal/poll' && req.method === 'GET') {
    const room = url.searchParams.get('room') || '';
    const peerId = url.searchParams.get('peerId') || '';

    if (!room || !peerId) {
      sendJson(res, 400, { success: false, message: 'Missing room or peerId query parameters.' });
      return true;
    }

    const result = await pollSharedSignalMessages(room, peerId) ?? db.pollSignalMessages(room, peerId);
    sendJson(res, 200, result);
    return true;
  }

  // 15. POST /api/pair/signal/send (Direct Phone-to-Desktop WebRTC Handshake)
  if (pathname === '/api/pair/signal/send' && req.method === 'POST') {
    const body = await readJsonBody<{
      pairToken: string;
      from: 'host' | 'controller';
      type: string;
      payload: any;
    }>(req);

    if (!body || !body.pairToken || !body.from || !body.type) {
      sendJson(res, 400, { success: false, message: 'Missing pairToken, from, or type.' });
      return true;
    }

    const result = await pushPairSignal(body.pairToken, body.from, body.type, body.payload, db);
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  // 16. GET /api/pair/signal/poll (Poll Phone-to-Desktop WebRTC Signals)
  if (pathname === '/api/pair/signal/poll' && req.method === 'GET') {
    const token = url.searchParams.get('token') || '';
    const role = (url.searchParams.get('role') || 'controller') as 'host' | 'controller';

    if (!token) {
      sendJson(res, 400, { success: false, message: 'Missing token parameter.' });
      return true;
    }

    const result = await readPairSignals(token, role, db);
    sendJson(res, 200, result);
    return true;
  }

  // Not an API request handled by this dispatcher
  return false;
}
