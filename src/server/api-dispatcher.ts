import { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import { globalDriverDatabase, DriverDatabase } from './db/driver-database';
import {
  RegisterPayload,
  LoginPayload,
  ClaimGuestPayload,
  LapSubmissionPayload,
  LeaderboardFilter,
  AuthResponse,
  CIRCUIT_HOMOLOGATION,
} from '../common/auth/driver-types';
import {
  AdminChatResponse,
  AdminLapDetailResponse,
  AdminOverviewResponse,
  AdminRoomsResponse,
  AdminShortTagsResponse,
  AdminTimesResponse,
  AdminUsersResponse,
  ApiResult,
  ChatHistoryResponse,
  CheckoutRequest,
  CurrencyCode,
  PurchaseResponse,
  SocialStateResponse,
} from '../common/auth/social-types';
import {
  isSharedSignalStoreEnabled,
  joinSharedSignalRoom,
  leaveSharedSignalRoom,
  sendSharedSignalMessage,
  pollSharedSignalMessages,
  listSharedPublicSignalRooms,
} from './signal-room-store';
import {
  loadSharedLeaderboardEntries,
  loadAllSharedLeaderboardEntries,
  saveSharedLeaderboardEntryWithStatus,
  loadSharedWorldRecordGhost,
  removeSharedLeaderboardEntry,
  updateSharedLeaderboardEntry,
  removeSharedWorldRecordGhost,
  removeSharedLeaderboardEntriesByDriver,
  isSharedLeaderboardEnabled,
  getActiveLeaderboardBackend,
} from './leaderboard-store';
import {
  isSharedAccountStoreEnabled,
  getActiveAccountStoreBackend,
  loadSharedAccountSnapshot,
  saveSharedAccountSnapshot,
} from './account-store';
import { resolveServerIceServers } from './ice-servers';
import {
  isSharedSetupStoreEnabled,
  loadSharedUserSetups,
  saveSharedUserSetups,
} from './setup-store';
import type { SavedCarSetupPreset } from '../common/car-setup';
import type { CarSetup } from '../common/types';

const ADMIN_LOGIN_ATTEMPTS = new Map<string, { count: number; resetAt: number }>();

function checkAdminLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = ADMIN_LOGIN_ATTEMPTS.get(ip);
  if (!entry || now > entry.resetAt) {
    ADMIN_LOGIN_ATTEMPTS.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 10) return false;
  entry.count += 1;
  return true;
}

function getAllCircuitIds(): string[] {
  return Object.keys(CIRCUIT_HOMOLOGATION);
}

async function hydrateSharedAccounts(db: DriverDatabase): Promise<void> {
  if (!isSharedAccountStoreEnabled()) return;
  const snapshot = await loadSharedAccountSnapshot();
  if (snapshot) db.hydrateSharedAccountSnapshot(snapshot);
}

async function persistSharedAccounts(db: DriverDatabase): Promise<void> {
  if (!isSharedAccountStoreEnabled()) return;
  await saveSharedAccountSnapshot(db.exportSharedAccountSnapshot());
}

async function hydrateSharedLeaderboardsForAdmin(db: DriverDatabase, circuitId?: string): Promise<void> {
  if (!isSharedLeaderboardEnabled()) return;
  if (circuitId) {
    const entries = await loadSharedLeaderboardEntries(circuitId);
    if (entries && entries.length > 0) db.mergeSharedLeaderboardEntries(circuitId, entries);
    return;
  }
  const all = await loadAllSharedLeaderboardEntries(getAllCircuitIds());
  if (!all) return;
  for (const [cid, entries] of Object.entries(all)) {
    db.mergeSharedLeaderboardEntries(cid, entries);
  }
}

function getRequestClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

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

function getRequestSessionToken(req: IncomingMessage, url: URL, cookies: Record<string, string>): string {
  return (
    (req.headers.authorization || '').replace(/^Bearer\s+/, '') ||
    cookies['fullofwater_session'] ||
    cookies['session_token'] ||
    url.searchParams.get('token') ||
    ''
  );
}

function resolveRequestAccount(
  req: IncomingMessage,
  url: URL,
  cookies: Record<string, string>,
  db: DriverDatabase
): { token: string; auth: AuthResponse } | null {
  const token = getRequestSessionToken(req, url, cookies);
  if (!token) return null;
  const auth = db.getAccountBySession(token);
  return auth.success && auth.account ? { token, auth } : null;
}

function sendUnauthorized(res: ServerResponse, message = 'Sign in to continue.'): void {
  sendJson(res, 401, { success: false, message } satisfies ApiResult);
}

function sendForbidden(res: ServerResponse, message = 'Admin authorization required.'): void {
  sendJson(res, 403, { success: false, message } satisfies ApiResult);
}

function parseBoundedInteger(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value || '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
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
      hasRuntimeCache: isSharedSignalStoreEnabled(),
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
    await hydrateSharedAccounts(db);
    const result = db.register(body, !!body.isGuest);
    if (result.success) await persistSharedAccounts(db);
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
    await hydrateSharedAccounts(db);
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
    await hydrateSharedAccounts(db);
    const result = db.claimGuestAccount(body);
    if (result.success) await persistSharedAccounts(db);
    const headers: Record<string, string> = {};
    if (result.success && result.sessionToken) {
      headers['Set-Cookie'] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 400, result, headers);
    return true;
  }

  // 4a. POST /api/admin/login (optional ADMIN_SECRET env-gated owner session login)
  if (pathname === '/api/admin/login' && req.method === 'POST') {
    const configuredSecret = process.env.ADMIN_SECRET?.trim();
    if (!configuredSecret) {
      sendJson(res, 404, { success: false, message: 'Admin key login is not enabled.' } satisfies ApiResult);
      return true;
    }
    const clientIp = getRequestClientIp(req);
    if (!checkAdminLoginRateLimit(clientIp)) {
      sendJson(res, 429, { success: false, message: 'Too many admin login attempts. Try again later.' } satisfies ApiResult);
      return true;
    }
    const body = await readJsonBody<{ secret?: string }>(req);
    const supplied = typeof body?.secret === 'string' ? body.secret : '';
    const expectedBuf = Buffer.from(configuredSecret, 'utf-8');
    const suppliedBuf = Buffer.from(supplied, 'utf-8');
    const valid =
      expectedBuf.length === suppliedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, suppliedBuf);
    if (!valid) {
      sendJson(res, 401, { success: false, message: 'Invalid admin key.' } satisfies ApiResult);
      return true;
    }
    await hydrateSharedAccounts(db);
    const auth = db.ensureDeveloperOwnerSession();
    await persistSharedAccounts(db);
    const headers: Record<string, string> = {};
    if (auth.sessionToken) {
      headers['Set-Cookie'] = buildSessionCookieHeader(auth.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, 200, auth, headers);
    return true;
  }

  if (pathname.startsWith('/api/admin/')) {
    await hydrateSharedAccounts(db);
  }

  const authenticatedSession = resolveRequestAccount(req, url, cookies, db);

  // 4b. GET /api/social/state
  if (pathname === '/api/social/state' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const social = db.getSocialAccountState(authenticatedSession.auth.account!.id);
    sendJson(res, 200, { success: Boolean(social), social: social || undefined } satisfies SocialStateResponse);
    return true;
  }

  // 4c. POST /api/social/customization
  if (pathname === '/api/social/customization' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ bannerId?: string | null; iconId?: string | null; badgeIds?: string[] }>(req);
    if (!body || typeof body !== 'object') {
      sendJson(res, 400, { success: false, message: 'Invalid customization payload.' } satisfies ApiResult);
      return true;
    }
    const social = db.updateCustomization(authenticatedSession.auth.account!.id, body);
    sendJson(res, social ? 200 : 404, { success: Boolean(social), social: social || undefined } satisfies SocialStateResponse);
    return true;
  }

  // 4d. POST /api/shop/purchase
  if (pathname === '/api/shop/purchase' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ cosmeticId?: string }>(req);
    if (!body?.cosmeticId) {
      sendJson(res, 400, { success: false, message: 'Missing cosmeticId.' } satisfies ApiResult);
      return true;
    }
    const result = db.purchaseCosmetic(authenticatedSession.auth.account!.id, body.cosmeticId);
    sendJson(res, result.success ? 200 : 400, result satisfies PurchaseResponse);
    return true;
  }

  // 4e. POST /api/shop/checkout
  if (pathname === '/api/shop/checkout' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<CheckoutRequest>(req);
    if (!body?.productId || body.paymentMethod !== 'test') {
      sendJson(res, 400, { success: false, message: 'A product and local test payment method are required.' } satisfies ApiResult);
      return true;
    }
    const result = db.checkoutProduct(authenticatedSession.auth.account!.id, body);
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  // 4f. GET /api/chat/history
  if (pathname === '/api/chat/history' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const scope = url.searchParams.get('scope') === 'room' ? 'room' : 'global';
    const roomCode = url.searchParams.get('room') || undefined;
    const limit = parseBoundedInteger(url.searchParams.get('limit'), 50, 1, 100);
    const messages = db.getChatHistory(scope, roomCode, limit);
    sendJson(res, 200, { success: true, messages } satisfies ChatHistoryResponse);
    return true;
  }

  // 4g. POST /api/chat/send
  if (pathname === '/api/chat/send' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ scope?: 'global' | 'room'; roomCode?: string; body?: string }>(req);
    if (!body || (body.scope !== 'global' && body.scope !== 'room')) {
      sendJson(res, 400, { success: false, message: 'Chat scope must be global or room.' } satisfies ApiResult);
      return true;
    }
    const result = db.sendChatMessage(authenticatedSession.auth.account!.id, body.scope, body.roomCode, body.body || '');
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  // 4h. GET /api/admin/overview
  if (pathname === '/api/admin/overview' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendJson(res, 401, {
        success: false,
        message: 'Sign in to continue.',
        adminSecretEnabled: Boolean(process.env.ADMIN_SECRET?.trim()),
      });
      return true;
    }
    const userId = authenticatedSession.auth.account!.id;
    await hydrateSharedLeaderboardsForAdmin(db);
    const overview = db.getAdminOverview(userId, {
      leaderboardBackend: getActiveLeaderboardBackend(),
      accountBackend: getActiveAccountStoreBackend(),
      signalBackend: isSharedSignalStoreEnabled() ? 'vercel-cache' : 'memory',
      setupBackend: isSharedSetupStoreEnabled() ? 'shared' : 'memory',
      runtime: process.env.VERCEL === '1' ? 'vercel' : 'local',
      adminSecretEnabled: Boolean(process.env.ADMIN_SECRET?.trim()),
    });
    if (!overview) {
      sendForbidden(res);
      return true;
    }
    const audit = db.listAuditLog(userId, 30) || [];
    sendJson(res, 200, { success: true, overview, audit } satisfies AdminOverviewResponse);
    return true;
  }

  // 4i. GET /api/admin/users
  if (pathname === '/api/admin/users' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const users = db.listAdminUsers(authenticatedSession.auth.account!.id);
    if (!users) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, users } satisfies AdminUsersResponse);
    return true;
  }

  // 4j. GET /api/admin/times
  if (pathname === '/api/admin/times' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const circuitId = url.searchParams.get('circuit') || undefined;
    const vehicleClass = url.searchParams.get('class') || undefined;
    const status = url.searchParams.get('status') || 'all';
    const rawSort = url.searchParams.get('sort') || 'newest';
    const sort = rawSort === 'fastest' || rawSort === 'suspicious' ? rawSort : 'newest';
    const search = url.searchParams.get('search') || '';
    const limit = parseBoundedInteger(url.searchParams.get('limit'), 200, 1, 500);
    await hydrateSharedLeaderboardsForAdmin(db, circuitId);
    const result = db.listAdminTimes(authenticatedSession.auth.account!.id, circuitId, search, limit, {
      vehicleClass,
      status,
      sort,
    });
    if (!result) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, ...result } satisfies AdminTimesResponse);
    return true;
  }

  // 4j2. GET /api/admin/times/detail
  if (pathname === '/api/admin/times/detail' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const circuitId = url.searchParams.get('circuit') || '';
    const entryId = url.searchParams.get('entryId') || '';
    if (!circuitId || !entryId) {
      sendJson(res, 400, { success: false, message: 'circuit and entryId are required.' } satisfies ApiResult);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db, circuitId);
    const initial = db.getAdminLapDetail(authenticatedSession.auth.account!.id, circuitId, entryId);
    if (!initial) {
      sendJson(res, 404, { success: false, message: 'Timed entry not found or unauthorized.' } satisfies ApiResult);
      return true;
    }
    let detail = initial;
    if (!detail.ghostSummary && detail.entry.hasGhostTrajectory) {
      const sharedFrames = await loadSharedWorldRecordGhost(
        circuitId,
        detail.entry.vehicleClass || 'GTE',
        detail.entry.weather || 'clear'
      );
      if (sharedFrames && sharedFrames.length > 0) {
        const enriched = db.getAdminLapDetail(authenticatedSession.auth.account!.id, circuitId, entryId, sharedFrames);
        if (enriched) detail = enriched;
      }
    }
    sendJson(res, 200, { success: true, ...detail } satisfies AdminLapDetailResponse);
    return true;
  }

  // 4j3. POST /api/admin/times/update
  if (pathname === '/api/admin/times/update' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{
      circuitId?: string;
      entryId?: string;
      lapTimeMs?: number;
      topSpeedKmh?: number;
      vehicleClass?: string;
      weather?: string;
      verificationStatus?: 'unreviewed' | 'verified' | 'flagged';
      reviewNote?: string;
      clearGhost?: boolean;
      reason?: string;
    }>(req);
    if (!body?.circuitId || !body.entryId || !body.reason) {
      sendJson(res, 400, { success: false, message: 'circuitId, entryId, and reason are required.' } satisfies ApiResult);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db, body.circuitId);
    const result = db.updateLeaderboardTime(authenticatedSession.auth.account!.id, {
      circuitId: body.circuitId,
      entryId: body.entryId,
      lapTimeMs: body.lapTimeMs,
      topSpeedKmh: body.topSpeedKmh,
      vehicleClass: body.vehicleClass,
      weather: body.weather,
      verificationStatus: body.verificationStatus,
      reviewNote: body.reviewNote,
      clearGhost: body.clearGhost,
      reason: body.reason,
    });
    if (result.success && result.entry) {
      await updateSharedLeaderboardEntry(body.circuitId, body.entryId, result.entry);
      if (result.clearedGhostKey) {
        await removeSharedWorldRecordGhost(
          result.clearedGhostKey.circuitId,
          result.clearedGhostKey.vehicleClass,
          result.clearedGhostKey.weather
        );
      }
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4k. POST /api/admin/times/delete
  if (pathname === '/api/admin/times/delete' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ circuitId?: string; entryId?: string; reason?: string }>(req);
    if (!body?.circuitId || !body.entryId || !body.reason) {
      sendJson(res, 400, { success: false, message: 'Circuit, timed entry, and moderation reason are required.' } satisfies ApiResult);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db, body.circuitId);
    const result = db.deleteLeaderboardTime(authenticatedSession.auth.account!.id, body.circuitId, body.entryId, body.reason);
    if (result.success) {
      await removeSharedLeaderboardEntry(body.circuitId, body.entryId);
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4k2. POST /api/admin/times/bulk-delete
  if (pathname === '/api/admin/times/bulk-delete' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ targets?: Array<{ circuitId: string; entryId: string }>; reason?: string }>(req);
    if (!Array.isArray(body?.targets) || body.targets.length === 0 || !body.reason) {
      sendJson(res, 400, { success: false, message: 'targets[] and reason are required.' } satisfies ApiResult);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const result = db.bulkDeleteLeaderboardTimes(authenticatedSession.auth.account!.id, body.targets, body.reason);
    if (result.deleted > 0) {
      for (const target of body.targets) {
        if (target?.circuitId && target?.entryId) {
          await removeSharedLeaderboardEntry(target.circuitId, target.entryId);
        }
      }
      for (const ghost of result.clearedGhostKeys) {
        await removeSharedWorldRecordGhost(ghost.circuitId, ghost.vehicleClass, ghost.weather);
      }
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4l. GET /api/admin/chat
  if (pathname === '/api/admin/chat' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const limit = parseBoundedInteger(url.searchParams.get('limit'), 100, 1, 200);
    const messages = db.listAdminChat(authenticatedSession.auth.account!.id, limit);
    if (!messages) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, messages } satisfies AdminChatResponse);
    return true;
  }

  // 4m. POST /api/admin/chat/moderate
  if (pathname === '/api/admin/chat/moderate' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ messageId?: string; action?: 'delete' | 'restore'; reason?: string }>(req);
    if (!body?.messageId || (body.action !== 'delete' && body.action !== 'restore') || !body.reason) {
      sendJson(res, 400, { success: false, message: 'Message, action, and moderation reason are required.' } satisfies ApiResult);
      return true;
    }
    const result = db.moderateChatMessage(authenticatedSession.auth.account!.id, body.messageId, body.action, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4n. POST /api/admin/users/mute
  if (pathname === '/api/admin/users/mute' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ userId?: string; minutes?: number; reason?: string }>(req);
    if (!body?.userId || !body.reason || typeof body.minutes !== 'number' || !Number.isFinite(body.minutes)) {
      sendJson(res, 400, { success: false, message: 'Driver, duration, and moderation reason are required.' } satisfies ApiResult);
      return true;
    }
    const result = db.setChatMute(authenticatedSession.auth.account!.id, body.userId, body.minutes, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4n2. POST /api/admin/users/update
  if (pathname === '/api/admin/users/update' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{
      userId?: string;
      driverTag?: string;
      displayName?: string;
      countryCode?: string;
      email?: string;
      isDeveloper?: boolean;
      isGuest?: boolean;
      reason?: string;
    }>(req);
    if (!body?.userId || !body.reason) {
      sendJson(res, 400, { success: false, message: 'userId and reason are required.' } satisfies ApiResult);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const result = db.updateUserAccount(authenticatedSession.auth.account!.id, {
      userId: body.userId,
      driverTag: body.driverTag,
      displayName: body.displayName,
      countryCode: body.countryCode,
      email: body.email,
      isDeveloper: body.isDeveloper,
      isGuest: body.isGuest,
      reason: body.reason,
    });
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4n3. POST /api/admin/users/ban
  if (pathname === '/api/admin/users/ban' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ userId?: string; banned?: boolean; reason?: string; purgeLaps?: boolean }>(req);
    if (!body?.userId || typeof body.banned !== 'boolean' || !body.reason) {
      sendJson(res, 400, { success: false, message: 'userId, banned, and reason are required.' } satisfies ApiResult);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const result = db.setUserBan(
      authenticatedSession.auth.account!.id,
      body.userId,
      body.banned,
      body.reason,
      Boolean(body.purgeLaps)
    );
    if (result.success) {
      if (body.banned && body.purgeLaps && result.driverTag) {
        await removeSharedLeaderboardEntriesByDriver(getAllCircuitIds(), result.driverTag, body.userId);
      }
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4n4. POST /api/admin/users/delete
  if (pathname === '/api/admin/users/delete' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{
      userId?: string;
      driverTag?: string;
      purgeLaps?: boolean;
      reason?: string;
    }>(req);
    if (!body?.userId || !body.reason) {
      sendJson(res, 400, { success: false, message: 'userId and reason are required.' } satisfies ApiResult);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const result = db.deleteUserAccount(
      authenticatedSession.auth.account!.id,
      body.userId,
      body.reason,
      body.purgeLaps !== false,
      body.driverTag
    );
    if (result.success) {
      if (body.purgeLaps !== false && result.driverTag) {
        await removeSharedLeaderboardEntriesByDriver(getAllCircuitIds(), result.driverTag, body.userId);
      }
      await persistSharedAccounts(db);
    }
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4o. POST /api/admin/economy/adjust
  if (pathname === '/api/admin/economy/adjust' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ userId?: string; currency?: CurrencyCode; amount?: number; reason?: string }>(req);
    if (!body?.userId || (body.currency !== 'credits' && body.currency !== 'tokens') || typeof body.amount !== 'number' || !Number.isFinite(body.amount) || !body.reason) {
      sendJson(res, 400, { success: false, message: 'Driver, currency, amount, and adjustment reason are required.' } satisfies ApiResult);
      return true;
    }
    const result = db.adjustCurrency(authenticatedSession.auth.account!.id, body.userId, body.currency, body.amount, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4p. POST /api/admin/membership/grant
  if (pathname === '/api/admin/membership/grant' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ userId?: string; days?: number; reason?: string }>(req);
    if (!body?.userId || typeof body.days !== 'number' || !Number.isFinite(body.days) || !body.reason) {
      sendJson(res, 400, { success: false, message: 'Driver, duration, and grant reason are required.' } satisfies ApiResult);
      return true;
    }
    const result = db.grantMembership(authenticatedSession.auth.account!.id, body.userId, body.days, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4q. POST /api/admin/cosmetics/grant
  if (pathname === '/api/admin/cosmetics/grant' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ userId?: string; cosmeticId?: string; reason?: string }>(req);
    if (!body?.userId || !body.cosmeticId || !body.reason) {
      sendJson(res, 400, { success: false, message: 'Driver, cosmetic, and grant reason are required.' } satisfies ApiResult);
      return true;
    }
    const result = db.grantCosmeticToUser(authenticatedSession.auth.account!.id, body.userId, body.cosmeticId, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4q2. GET /api/admin/rooms
  if (pathname === '/api/admin/rooms' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const localRooms = db.listAdminRooms(authenticatedSession.auth.account!.id);
    if (!localRooms) {
      sendForbidden(res);
      return true;
    }
    const sharedRooms = await listSharedPublicSignalRooms();
    const byCode = new Map(localRooms.map((r) => [r.roomCode, r]));
    if (sharedRooms) {
      for (const r of sharedRooms) {
        if (!byCode.has(r.roomCode)) {
          byCode.set(r.roomCode, {
            roomCode: r.roomCode,
            hostTag: r.hostTag,
            circuit: r.circuit,
            sessionStage: 'lobby',
            lapCount: r.lapCount,
            driverCount: r.driverCount,
            maxDrivers: r.maxDrivers,
            collisionEnabled: false,
            isPublic: true,
            lastActivity: Date.now(),
          });
        }
      }
    }
    sendJson(res, 200, { success: true, rooms: Array.from(byCode.values()) } satisfies AdminRoomsResponse);
    return true;
  }

  // 4q3. GET / POST /api/admin/short-tags
  if (pathname === '/api/admin/short-tags' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const tags = db.listAuthorizedShortTags(authenticatedSession.auth.account!.id);
    if (!tags) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, tags } satisfies AdminShortTagsResponse);
    return true;
  }
  if (pathname === '/api/admin/short-tags' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const body = await readJsonBody<{ tag?: string; enabled?: boolean; reason?: string }>(req);
    if (!body?.tag || typeof body.enabled !== 'boolean' || !body.reason) {
      sendJson(res, 400, { success: false, message: 'tag, enabled, and reason are required.' } satisfies ApiResult);
      return true;
    }
    const result = db.setAuthorizedShortTag(authenticatedSession.auth.account!.id, body.tag, body.enabled, body.reason);
    if (result.success) await persistSharedAccounts(db);
    sendJson(res, result.success ? 200 : result.message === 'Admin authorization required.' ? 403 : 400, result);
    return true;
  }

  // 4q4. GET /api/admin/export (sanitized JSON backup — excludes password hashes & session tokens)
  if (pathname === '/api/admin/export' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    await hydrateSharedLeaderboardsForAdmin(db);
    const snapshot = db.exportAdminSanitizedSnapshot(authenticatedSession.auth.account!.id);
    if (!snapshot) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, snapshot, {
      'Content-Disposition': `attachment; filename="fullofwater-admin-export-${new Date().toISOString().slice(0, 10)}.json"`,
    });
    return true;
  }

  // 4r. GET /api/admin/audit
  if (pathname === '/api/admin/audit' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const limit = parseBoundedInteger(url.searchParams.get('limit'), 100, 1, 200);
    const audit = db.listAuditLog(authenticatedSession.auth.account!.id, limit);
    if (!audit) {
      sendForbidden(res);
      return true;
    }
    sendJson(res, 200, { success: true, audit });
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

    const telemetryNumbers = [body.deltaKm, body.flightTimeDeltaSeconds, body.currentSpeedKmh];
    if (telemetryNumbers.some((value) => value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0))) {
      sendJson(res, 400, { success: false, message: 'Telemetry values must be finite, non-negative numbers.' } satisfies ApiResult);
      return true;
    }
    if ((body.deltaKm || 0) > 100 || (body.flightTimeDeltaSeconds || 0) > 3600 || (body.currentSpeedKmh || 0) > 500) {
      sendJson(res, 400, { success: false, message: 'Telemetry values exceed the accepted session bounds.' } satisfies ApiResult);
      return true;
    }

    const telemetryTagKey = body.driverTag.trim().toLowerCase();
    const telemetryTargetRegistered = db.isRegisteredNonGuestAccount(body.driverTag);
    if (authenticatedSession?.auth.account && authenticatedSession.auth.account.driverTag.toLowerCase() !== telemetryTagKey) {
      if (!authenticatedSession.auth.account.isGuest || telemetryTargetRegistered) {
        sendJson(res, 403, { success: false, message: 'Telemetry driverTag does not match the signed-in account.' } satisfies ApiResult);
        return true;
      }
    }

    const rewardUserId =
      authenticatedSession?.auth.account?.driverTag.toLowerCase() === telemetryTagKey
        ? authenticatedSession.auth.account!.id
        : undefined;
    const updated = db.updateDriverActivity(
      body.driverTag,
      body.deltaKm || 0,
      !!body.lapCompleted,
      !!body.isCleanLap,
      body.vehicleId || '',
      body.liveryName || '',
      body.flightTimeDeltaSeconds || 0,
      body.currentSpeedKmh || 0,
      rewardUserId
    );

    const social = rewardUserId ? db.getSocialAccountState(rewardUserId) : null;
    sendJson(res, updated ? 200 : 404, { success: Boolean(updated), stats: updated, social: social || undefined });
    return true;
  }

  // 6. GET /api/leaderboard
  if (pathname === '/api/leaderboard' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const circuitId = url.searchParams.get('circuit') || 'nordschleife';
    const filter: LeaderboardFilter = {
      circuitId,
      vehicleClass: url.searchParams.get('class') || undefined,
      weather: url.searchParams.get('weather') || undefined,
      inputCategory: (url.searchParams.get('input') as any) || undefined,
      classLeadersOnly: url.searchParams.get('mode') === 'class_leaders',
      limit: parseInt(url.searchParams.get('limit') || '50', 10),
      offset: parseInt(url.searchParams.get('offset') || '0', 10),
    };

    const sharedEntries = await loadSharedLeaderboardEntries(circuitId);
    if (sharedEntries && sharedEntries.length > 0) {
      db.mergeSharedLeaderboardEntries(circuitId, sharedEntries);
    }

    const results = db.queryLeaderboard(filter);
    sendJson(res, 200, {
      success: true,
      ...results,
      storageBackend: getActiveLeaderboardBackend(),
    });
    return true;
  }

  // 7. POST /api/laps/submit
  if (pathname === '/api/laps/submit' && req.method === 'POST') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const body = await readJsonBody<LapSubmissionPayload>(req);
    if (!body || !body.driverTag || !body.totalLapTimeMs) {
      sendJson(res, 400, { success: false, message: 'Invalid lap submission payload.' });
      return true;
    }

    const targetTagKey = body.driverTag.trim().toLowerCase();
    const targetIsRegistered = db.isRegisteredNonGuestAccount(body.driverTag);
    let resolvedToken: string | undefined = body.sessionToken || authenticatedSession?.token;
    let shouldRefreshGuestCookie = false;
    const bodySession = body.sessionToken ? db.getAccountBySession(body.sessionToken) : null;
    if (body.sessionToken && (!bodySession?.success || !bodySession.account)) {
      if (targetIsRegistered) {
        sendJson(res, 401, { success: false, message: 'Invalid lap submission session.' } satisfies ApiResult);
        return true;
      }
      // Guest / cold-lambda ephemeral token: strip token (no credits minted) so clean lap still ranks.
      resolvedToken = undefined;
    }
    if (bodySession?.account && bodySession.account.driverTag.toLowerCase() !== targetTagKey) {
      if (!bodySession.account.isGuest || targetIsRegistered) {
        sendJson(res, 403, { success: false, message: 'Lap driverTag does not match the signed-in account.' } satisfies ApiResult);
        return true;
      }
      // Renamed guest holding a stale local token: save under the new guest tag and refresh cookie.
      resolvedToken = undefined;
      shouldRefreshGuestCookie = true;
    }
    if (authenticatedSession?.auth.account && authenticatedSession.auth.account.driverTag.toLowerCase() !== targetTagKey) {
      if (!authenticatedSession.auth.account.isGuest || targetIsRegistered) {
        sendJson(res, 403, { success: false, message: 'Lap driverTag does not match the active session.' } satisfies ApiResult);
        return true;
      }
      // Renamed guest holding a stale HttpOnly guest cookie: save under the new guest tag and refresh cookie.
      resolvedToken = undefined;
      shouldRefreshGuestCookie = true;
    }
    if (
      targetIsRegistered &&
      bodySession?.account?.driverTag.toLowerCase() !== targetTagKey &&
      authenticatedSession?.auth.account?.driverTag.toLowerCase() !== targetTagKey
    ) {
      sendJson(res, 401, { success: false, message: 'Please sign in to submit laps for this registered driver tag.' } satisfies ApiResult);
      return true;
    }

    const submission: LapSubmissionPayload = {
      ...body,
      sessionToken: resolvedToken,
    };
    const circuitKey = (submission.circuitId || 'nordschleife').toLowerCase();
    const classKey = (submission.vehicleClass || 'GTE').trim().toLowerCase() || 'gte';
    const existingShared = await loadSharedLeaderboardEntries(circuitKey);
    const sharedOverallLeaderBeforeMs =
      existingShared && existingShared.length > 0 ? existingShared[0].lapTimeMs : Infinity;
    const sharedClassLeaderBeforeMs = existingShared
      ? existingShared
          .filter((item) => ((item.vehicleClass || 'GTE').trim().toLowerCase() || 'gte') === classKey)
          .reduce((min, item) => Math.min(min, item.lapTimeMs), Infinity)
      : Infinity;
    if (existingShared && existingShared.length > 0) {
      db.mergeSharedLeaderboardEntries(circuitKey, existingShared);
    }

    const result = db.submitLap(submission);
    if (result.accepted && result.entry) {
      const saveStatus = await saveSharedLeaderboardEntryWithStatus(
        result.entry.circuitId,
        result.entry,
        submission.ghostTrajectory,
        result.newWorldRecord
      );
      result.storageBackend = saveStatus.backend;
      result.persistedShared = isSharedLeaderboardEnabled() ? saveStatus.persisted : true;

      if (saveStatus.persisted && saveStatus.entries.length > 0) {
        const mergedShared = saveStatus.entries;
        db.mergeSharedLeaderboardEntries(result.entry.circuitId, mergedShared);
        const entryTagKey = result.entry.driverTag.trim().toLowerCase();
        const updated = mergedShared.find(
          (item) =>
            item.id === result.entry!.id ||
            (item.driverTag.trim().toLowerCase() === entryTagKey &&
              ((item.vehicleClass || 'GTE').trim().toLowerCase() || 'gte') === classKey)
        );
        const classEntries = mergedShared.filter(
          (item) => ((item.vehicleClass || 'GTE').trim().toLowerCase() || 'gte') === classKey
        );
        const classRank = classEntries.findIndex(
          (item) =>
            item.id === result.entry!.id ||
            (item.driverTag.trim().toLowerCase() === entryTagKey &&
              ((item.vehicleClass || 'GTE').trim().toLowerCase() || 'gte') === classKey)
        ) + 1;

        if (updated) {
          result.leaderboardRank = updated.rank;
          result.deltaToLeaderMs = updated.deltaToLeaderMs;
          result.classWorldRecord =
            Boolean(result.newWorldRecord) &&
            classRank === 1 &&
            submission.totalLapTimeMs < sharedClassLeaderBeforeMs;
          result.overallWorldRecord =
            Boolean(result.newWorldRecord) &&
            updated.rank === 1 &&
            submission.totalLapTimeMs < sharedOverallLeaderBeforeMs;
          result.newWorldRecord = result.classWorldRecord;
        } else {
          result.classWorldRecord = false;
          result.overallWorldRecord = false;
          result.newWorldRecord = false;
        }
      } else if (isSharedLeaderboardEnabled() && !saveStatus.persisted) {
        // Shared persistence failed (e.g., Runtime Cache quota exhausted): do NOT falsely confirm global WR.
        result.classWorldRecord = false;
        result.overallWorldRecord = false;
        result.newWorldRecord = false;
      }
    }
    const socialAccount =
      (resolvedToken && bodySession?.account?.driverTag.toLowerCase() === targetTagKey ? bodySession.account : undefined) ||
      (authenticatedSession?.auth.account?.driverTag.toLowerCase() === targetTagKey ? authenticatedSession.auth.account : undefined);
    const social = socialAccount ? db.getSocialAccountState(socialAccount.id) : null;
    const extraHeaders: Record<string, string> = {};
    if (result.accepted && result.entry && shouldRefreshGuestCookie && !targetIsRegistered) {
      const refreshedToken = db.issueGuestSessionToken(body.driverTag);
      if (refreshedToken) {
        extraHeaders['Set-Cookie'] = buildSessionCookieHeader(refreshedToken, 30 * 24 * 60 * 60, isSecure);
      }
    }
    sendJson(res, result.accepted ? 200 : 422, { ...result, social: social || undefined }, extraHeaders);
    return true;
  }

  // 8. GET /api/ghost/wr
  if (pathname === '/api/ghost/wr' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const circuitId = url.searchParams.get('circuit') || 'nordschleife';
    const vehicleClass = url.searchParams.get('class') || 'GTE';
    const weather = url.searchParams.get('weather') || 'clear';

    let ghost = db.getWorldRecordGhost(circuitId, vehicleClass, weather);
    if (!ghost) {
      const sharedFrames = await loadSharedWorldRecordGhost(circuitId, vehicleClass, weather);
      if (sharedFrames && sharedFrames.length > 0) {
        const sharedEntries = await loadSharedLeaderboardEntries(circuitId);
        if (sharedEntries && sharedEntries.length > 0) {
          db.mergeSharedLeaderboardEntries(circuitId, sharedEntries);
        }
        const leader = db.queryLeaderboard({ circuitId, vehicleClass, weather, limit: 1 }).entries[0];
        ghost = {
          hasGhost: true,
          circuitId: circuitId.toLowerCase(),
          vehicleClass,
          weather,
          lapTimeMs: leader ? leader.lapTimeMs : sharedFrames[sharedFrames.length - 1]?.timeMs || 0,
          driverTag: leader ? leader.driverTag : '',
          keyframes: sharedFrames,
        };
      }
    }
    if (!ghost) {
      sendJson(res, 404, { success: false, message: 'No world record ghost available.' });
      return true;
    }

    sendJson(res, 200, { success: true, ghost });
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
      circuit?: string;
      lapCount?: number;
      collisionEnabled?: boolean;
      maxDrivers?: number;
      isPublic?: boolean;
      sessionStage?: string;
      roomConfig?: {
        circuit?: string;
        lapCount?: number;
        collisionEnabled?: boolean;
        maxDrivers?: number;
        isPublic?: boolean;
        sessionStage?: string;
      };
    }>(req);

    if (!body || !body.roomCode || !body.peerId) {
      sendJson(res, 400, { success: false, message: 'Missing roomCode or peerId.' });
      return true;
    }

    const src = body.roomConfig ?? body;
    const roomConfig =
      src &&
      (src.circuit ||
        typeof src.lapCount === 'number' ||
        typeof src.collisionEnabled === 'boolean' ||
        typeof src.maxDrivers === 'number' ||
        typeof src.isPublic === 'boolean' ||
        src.sessionStage)
        ? {
            circuit: src.circuit,
            lapCount: src.lapCount,
            collisionEnabled: src.collisionEnabled,
            maxDrivers: src.maxDrivers,
            isPublic: src.isPublic,
            sessionStage: src.sessionStage,
          }
        : undefined;

    const result =
      (await joinSharedSignalRoom(body.roomCode, body.peerId, body.driverTag, !!body.isHost, roomConfig)) ??
      db.joinSignalRoom(body.roomCode, body.peerId, body.driverTag, !!body.isHost, roomConfig);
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

  // 17. GET /api/ice-servers (Phase II-B: STUN + Optional TURN Relay Credentials)
  if (pathname === '/api/ice-servers' && req.method === 'GET') {
    const resolved = await resolveServerIceServers();
    res.setHeader('Cache-Control', 'private, max-age=300');
    sendJson(res, 200, {
      success: true,
      ...resolved,
    });
    return true;
  }

  // 18. GET /api/setups (Account-bound cross-track car setups)
  if (pathname === '/api/setups' && req.method === 'GET') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const userId = authenticatedSession.auth.account!.id;
    const vehicleId = url.searchParams.get('vehicleId') || undefined;
    const shared = await loadSharedUserSetups(userId);
    if (shared && shared.length > 0 && db.getUserCarSetups(userId).length === 0) {
      db.replaceUserCarSetups(userId, shared);
    }
    const presets = db.getUserCarSetups(userId, vehicleId);
    sendJson(res, 200, { success: true, presets });
    return true;
  }

  // 19. POST /api/setups (Save or overwrite account-bound censored preset)
  if (pathname === '/api/setups' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const userId = authenticatedSession.auth.account!.id;
    const body = await readJsonBody<{
      vehicleId?: string;
      name?: string;
      setup?: Partial<CarSetup>;
      presetId?: string;
    }>(req);
    if (!body?.vehicleId || !body?.name || !body?.setup) {
      sendJson(res, 400, { success: false, message: 'Missing vehicleId, name, or setup payload.' } satisfies ApiResult);
      return true;
    }
    const shared = await loadSharedUserSetups(userId);
    if (shared && shared.length > 0 && db.getUserCarSetups(userId).length === 0) {
      db.replaceUserCarSetups(userId, shared);
    }
    const result = db.saveUserCarSetup(userId, body.vehicleId, body.name, body.setup, body.presetId);
    if (result.success && result.presets) {
      await saveSharedUserSetups(userId, result.presets);
    }
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }

  // 20. POST /api/setups/delete (Delete owned saved preset)
  if (pathname === '/api/setups/delete' && req.method === 'POST') {
    if (!authenticatedSession) {
      sendUnauthorized(res);
      return true;
    }
    const userId = authenticatedSession.auth.account!.id;
    const body = await readJsonBody<{ presetId?: string; vehicleId?: string }>(req);
    if (!body?.presetId) {
      sendJson(res, 400, { success: false, message: 'Missing presetId.' } satisfies ApiResult);
      return true;
    }
    const shared = await loadSharedUserSetups(userId);
    if (shared && shared.length > 0 && db.getUserCarSetups(userId).length === 0) {
      db.replaceUserCarSetups(userId, shared);
    }
    const result = db.deleteUserCarSetup(userId, body.presetId);
    if (result.success && result.presets) {
      await saveSharedUserSetups(userId, result.presets);
    }
    const filtered =
      result.success && result.presets && body.vehicleId
        ? result.presets.filter((p: SavedCarSetupPreset) => p.vehicleId === body.vehicleId)
        : result.presets;
    sendJson(res, result.success ? 200 : 400, { ...result, presets: filtered });
    return true;
  }

  // Not an API request handled by this dispatcher
  return false;
}
