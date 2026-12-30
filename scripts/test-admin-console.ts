import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { handleApiRequest } from '../src/server/api-dispatcher';
import { DriverDatabase } from '../src/server/db/driver-database';
import {
  SharedLeaderboardStore,
  updateSharedLeaderboardEntry,
  removeSharedLeaderboardEntriesByDriver,
} from '../src/server/leaderboard-store';
import {
  loadSharedAccountSnapshot,
  saveSharedAccountSnapshot,
} from '../src/server/account-store';
import { CIRCUIT_HOMOLOGATION } from '../src/common/auth/driver-types';

function makeMemoryCache() {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (k: string) => map.get(k) ?? null,
    set: async (k: string, v: unknown) => { map.set(k, structuredClone(v)); },
    delete: async (k: string) => { map.delete(k); },
    expireTag: async () => {},
  } as any;
}

async function req(
  db: DriverDatabase,
  method: string,
  url: string,
  body?: unknown,
  token?: string
): Promise<{ status: number; data: any }> {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const stream = Readable.from(payload ? [Buffer.from(payload)] : []) as any;
  stream.method = method;
  stream.url = url;
  stream.headers = {
    host: 'localhost:5173',
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };

  let status = 200;
  let raw = '';
  const headers: Record<string, any> = {};
  const res: any = {
    get statusCode() { return status; },
    set statusCode(v: number) { status = v; },
    setHeader(k: string, v: any) { headers[k.toLowerCase()] = v; },
    getHeader(k: string) { return headers[k.toLowerCase()]; },
    writeHead(code: number, h?: Record<string, any>) {
      status = code;
      if (h) for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    },
    end(chunk?: any) { if (chunk) raw += String(chunk); },
  };
  await handleApiRequest(stream, res, db);
  return { status, data: raw ? JSON.parse(raw) : null };
}

async function run(): Promise<void> {
  console.log('\nVALIDATION: /ADMIN CONSOLE, ANTI-CHEAT, SECURITY & SHARED STORES\n');

  const db = new DriverDatabase({ enablePersistence: false });

  // 1. Guest can NEVER gain developer privileges even using 'ADMIN' / 'DEV' tag
  const guestAdmin = db.register({ driverTag: 'ADMIN', email: '' }, true);
  assert.equal(guestAdmin.success, true);
  assert.equal(Boolean(guestAdmin.account?.isDeveloper), false, 'Guest must never receive isDeveloper');

  // 2. Production guard blocks non-owner ADMIN self-registration
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const prodFakeAdmin = db.register({
    driverTag: 'DEV_SPOOF',
    email: 'attacker@evil.test',
    password: randomUUID(),
  });
  assert.equal(Boolean(prodFakeAdmin.account?.isDeveloper), false, 'Production must block non-owner dev grants');
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;

  // 3. Create legitimate developer owner & two normal drivers
  const admin = db.register({
    driverTag: 'LE',
    email: 'hzguo117@gmail.com',
    password: randomUUID(),
    displayName: 'le',
  });
  assert.equal(admin.success, true);
  assert.equal(admin.account?.isDeveloper, true);

  const cheater = db.register({
    driverTag: 'CHEATER_1',
    email: 'cheater@test.local',
    password: randomUUID(),
    displayName: 'Suspect Driver',
  });
  const clean = db.register({
    driverTag: 'CLEAN_1',
    email: 'clean@test.local',
    password: randomUUID(),
    displayName: 'Clean Driver',
  });
  assert.ok(admin.sessionToken && cheater.sessionToken && clean.sessionToken);

  // 4. Non-admin rejected with 403 on all new endpoints
  for (const [m, p, b] of [
    ['GET', '/api/admin/overview'],
    ['GET', '/api/admin/users'],
    ['GET', '/api/admin/times'],
    ['GET', '/api/admin/rooms'],
    ['GET', '/api/admin/short-tags'],
    ['GET', '/api/admin/export'],
    ['POST', '/api/admin/times/update', { circuitId: 'spa_francorchamps', entryId: 'x', reason: 'test' }],
    ['POST', '/api/admin/times/bulk-delete', { targets: [{ circuitId: 'spa_francorchamps', entryId: 'x' }], reason: 'test' }],
    ['POST', '/api/admin/users/update', { userId: clean.account!.id, displayName: 'Hack', reason: 'test' }],
    ['POST', '/api/admin/users/ban', { userId: clean.account!.id, banned: true, reason: 'test' }],
    ['POST', '/api/admin/users/delete', { userId: clean.account!.id, reason: 'test' }],
    ['POST', '/api/admin/short-tags', { tag: 'XYZ', enabled: true, reason: 'test' }],
  ] as Array<[string, string, unknown?]>) {
    const r = await req(db, m, p, b, clean.sessionToken);
    assert.equal(r.status, 403, `Expected 403 for non-admin ${m} ${p}, got ${r.status}`);
  }

  // 5. Submit clean & suspicious laps
  const spaSectors = CIRCUIT_HOMOLOGATION.spa_francorchamps.sectorCount;
  const makeSplits = (total: number) =>
    Array.from({ length: spaSectors }, (_, i) => (i === spaSectors - 1 ? total - (spaSectors - 1) * 40000 : 40000));

  const cleanLap = db.submitLap({
    driverTag: 'CLEAN_1',
    sessionToken: clean.sessionToken,
    circuitId: 'spa_francorchamps',
    vehicleId: 'porsche_911_gt3_r',
    vehicleClass: 'GT3',
    weather: 'clear',
    inputCategory: 'wheel',
    totalLapTimeMs: 138000,
    sectorSplitsMs: makeSplits(138000),
    topSpeedKmh: 268,
    isLapValid: true,
    ghostTrajectory: [
      { timeMs: 0, distanceM: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 },
      { timeMs: 1000, distanceM: 70, x: 0, y: 0, z: 70, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 },
      { timeMs: 2000, distanceM: 140, x: 0, y: 0, z: 140, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 },
      { timeMs: 3000, distanceM: 210, x: 0, y: 0, z: 210, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 },
      { timeMs: 4000, distanceM: 280, x: 0, y: 0, z: 280, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 },
    ],
  });
  assert.equal(cleanLap.accepted, true);

  const cheaterLap = db.submitLap({
    driverTag: 'CHEATER_1',
    sessionToken: cheater.sessionToken,
    circuitId: 'spa_francorchamps',
    vehicleId: 'porsche_911_gt3_r',
    vehicleClass: 'GT3',
    weather: 'clear',
    inputCategory: 'keyboard',
    totalLapTimeMs: 131000,
    sectorSplitsMs: makeSplits(131000),
    topSpeedKmh: 360, // extreme for GT3
    isLapValid: true,
  });
  assert.equal(cheaterLap.accepted, true);

  // 6. Verify anomaly detection + Lap Detail + Ghost Telemetry
  const timesRes = await req(db, 'GET', '/api/admin/times?circuit=spa_francorchamps&sort=suspicious', undefined, admin.sessionToken);
  assert.equal(timesRes.status, 200);
  const cheaterRow = timesRes.data.entries.find((e: any) => e.driverTag === 'CHEATER_1');
  const cleanRow = timesRes.data.entries.find((e: any) => e.driverTag === 'CLEAN_1');
  assert.ok(cheaterRow.anomalyFlags.includes('EXTREME_TOP_SPEED'), 'GT3 360 km/h must trigger EXTREME_TOP_SPEED');
  assert.ok(cheaterRow.anomalyFlags.includes('NO_GHOST_WR'), 'P1 without ghost must trigger NO_GHOST_WR');

  const detailRes = await req(db, 'GET', `/api/admin/times/detail?circuit=spa_francorchamps&entryId=${encodeURIComponent(cleanRow.id)}`, undefined, admin.sessionToken);
  assert.equal(detailRes.status, 200);
  assert.equal(detailRes.data.ghostSummary?.frameCount, 5);
  assert.equal(detailRes.data.ghostSummary?.maxFrameJumpM, 70);

  // 7. Update lap time + status and verify rank recompute
  const updateRes = await req(db, 'POST', '/api/admin/times/update', {
    circuitId: 'spa_francorchamps',
    entryId: cheaterRow.id,
    lapTimeMs: 145000,
    verificationStatus: 'flagged',
    reviewNote: 'Suspected speed hack',
    reason: 'Speed exceeded GT3 limit',
  }, admin.sessionToken);
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.data.entry.rank, 2);
  assert.equal(updateRes.data.entry.verificationStatus, 'flagged');

  // 8. Self-protection guards
  const selfBan = await req(db, 'POST', '/api/admin/users/ban', { userId: admin.account!.id, banned: true, reason: 'oops' }, admin.sessionToken);
  assert.equal(selfBan.status, 400);
  const selfDel = await req(db, 'POST', '/api/admin/users/delete', { userId: admin.account!.id, reason: 'oops' }, admin.sessionToken);
  assert.equal(selfDel.status, 400);

  // 9. Update user tag & verify leaderboard synced
  const renameRes = await req(db, 'POST', '/api/admin/users/update', {
    userId: clean.account!.id,
    driverTag: 'CLEAN_PRO',
    displayName: 'Clean Pro',
    reason: 'Approved tag rename',
  }, admin.sessionToken);
  assert.equal(renameRes.status, 200);
  assert.equal(db.queryLeaderboard({ circuitId: 'spa_francorchamps' }).entries.some((e) => e.driverTag === 'CLEAN_PRO'), true);

  // 10. Ban cheater -> immediate session revocation + tombstone blocks HMAC rehydration
  const banRes = await req(db, 'POST', '/api/admin/users/ban', {
    userId: cheater.account!.id,
    banned: true,
    purgeLaps: true,
    reason: 'Confirmed speed hack',
  }, admin.sessionToken);
  assert.equal(banRes.status, 200);
  assert.equal(banRes.data.removedLaps, 1);
  assert.equal(db.getAccountBySession(cheater.sessionToken!).success, false);
  const coldDb = new DriverDatabase({ enablePersistence: false });
  coldDb.hydrateSharedAccountSnapshot(db.exportSharedAccountSnapshot());
  assert.equal(coldDb.getAccountBySession(cheater.sessionToken!).success, false, 'Cold lambda must honor ban tombstone');

  // 11. Delete account + tombstone blocks HMAC rehydration
  const delRes = await req(db, 'POST', '/api/admin/users/delete', {
    userId: clean.account!.id,
    purgeLaps: true,
    reason: 'Account deletion request',
  }, admin.sessionToken);
  assert.equal(delRes.status, 200);
  assert.equal(delRes.data.removedLaps, 1);
  const coldDb2 = new DriverDatabase({ enablePersistence: false });
  coldDb2.hydrateSharedAccountSnapshot(db.exportSharedAccountSnapshot());
  assert.equal(coldDb2.getAccountBySession(clean.sessionToken!).success, false, 'Cold lambda must honor delete tombstone');

  // 12. Short tags + sanitized export omits passwords & sessions
  const grantTag = await req(db, 'POST', '/api/admin/short-tags', { tag: 'MAX', enabled: true, reason: 'VIP driver' }, admin.sessionToken);
  assert.equal(grantTag.status, 200);
  assert.ok(grantTag.data.tags.includes('max'));
  const revokeLe = await req(db, 'POST', '/api/admin/short-tags', { tag: 'le', enabled: false, reason: 'Test protect' }, admin.sessionToken);
  assert.equal(revokeLe.status, 400);

  const exportRes = await req(db, 'GET', '/api/admin/export', undefined, admin.sessionToken);
  assert.equal(exportRes.status, 200);
  assert.equal('passwords' in exportRes.data, false, 'Export must never contain password hashes');
  assert.equal('sessions' in exportRes.data, false, 'Export must never contain session tokens');

  // 13. Shared store round-trips (mock Upstash)
  const memAcct = makeMemoryCache();
  await saveSharedAccountSnapshot(db.exportSharedAccountSnapshot(), { cache: memAcct, backend: 'upstash' });
  const loadedSnap = await loadSharedAccountSnapshot(memAcct);
  assert.ok(loadedSnap && loadedSnap.deletedUserIds.includes(clean.account!.id));

  const memLb = makeMemoryCache();
  const lbStore = new SharedLeaderboardStore(memLb, 'upstash');
  await lbStore.saveEntry('spa_francorchamps', cleanLap.entry!, [], false);
  const edited = { ...cleanLap.entry!, verificationStatus: 'verified' as const };
  const updatedList = await updateSharedLeaderboardEntry('spa_francorchamps', cleanLap.entry!.id, edited, lbStore);
  assert.equal(updatedList?.[0]?.verificationStatus, 'verified');
  const purged = await removeSharedLeaderboardEntriesByDriver(['spa_francorchamps'], 'CLEAN_1', clean.account!.id, lbStore);
  assert.equal(purged?.removedCount, 1);

  // 14. Optional ADMIN_SECRET login
  process.env.ADMIN_SECRET = 'super-secret-test-key-1234';
  const badKey = await req(db, 'POST', '/api/admin/login', { secret: 'wrong' });
  assert.equal(badKey.status, 401);
  const goodKey = await req(db, 'POST', '/api/admin/login', { secret: 'super-secret-test-key-1234' });
  assert.equal(goodKey.status, 200);
  assert.equal(goodKey.data.account?.isDeveloper, true);
  delete process.env.ADMIN_SECRET;

  // 15. Auto-generated guest tags cannot save laps; custom username without email can
  const guestApiReject = await req(db, 'POST', '/api/laps/submit', {
    driverTag: 'GUEST_3338',
    circuitId: 'spa_francorchamps',
    vehicleId: 'porsche_911_gt3_r',
    vehicleClass: 'GT3',
    weather: 'clear',
    inputCategory: 'keyboard',
    totalLapTimeMs: 138000,
    sectorSplitsMs: makeSplits(138000),
    topSpeedKmh: 268,
    isLapValid: true,
  });
  assert.equal(guestApiReject.status, 403, 'GUEST_3338 must be rejected with 403');
  assert.equal(guestApiReject.data?.accepted, false);

  const guestDbReject = db.submitLap({
    driverTag: 'GUEST',
    circuitId: 'spa_francorchamps',
    vehicleId: 'porsche_911_gt3_r',
    vehicleClass: 'GT3',
    weather: 'clear',
    inputCategory: 'keyboard',
    totalLapTimeMs: 138000,
    sectorSplitsMs: makeSplits(138000),
    topSpeedKmh: 268,
    isLapValid: true,
  });
  assert.equal(guestDbReject.accepted, false, 'Bare GUEST tag must be rejected');

  const namedUserAccept = await req(db, 'POST', '/api/laps/submit', {
    driverTag: 'MONOHEHE',
    circuitId: 'spa_francorchamps',
    vehicleId: 'porsche_911_gt3_r',
    vehicleClass: 'GT3',
    weather: 'clear',
    inputCategory: 'keyboard',
    totalLapTimeMs: 138000,
    sectorSplitsMs: makeSplits(138000),
    topSpeedKmh: 268,
    isLapValid: true,
  });
  assert.equal(namedUserAccept.status, 200, 'Custom username without email must be allowed');
  assert.equal(namedUserAccept.data?.accepted, true);

  console.log('✅ ALL /ADMIN CONSOLE, SECURITY, ANTI-CHEAT & SHARED STORE TESTS PASSED');
}

run().catch((err) => {
  console.error('❌ ADMIN CONSOLE TEST FAILED:', err);
  process.exit(1);
});
