import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { IncomingMessage, ServerResponse } from 'http';
import { Socket } from 'net';
import { DriverDatabase } from '../src/server/db/driver-database';
import { handleApiRequest } from '../src/server/api-dispatcher';
import { CIRCUIT_HOMOLOGATION } from '../src/common/auth/driver-types';
import { COSMETIC_CATALOG } from '../src/common/auth/social-types';

class MockResponse extends ServerResponse {
  public statusCode = 200;
  public headers: Record<string, string | string[]> = {};
  public body = '';

  constructor(req: IncomingMessage) {
    super(req);
  }

  public setHeader(name: string, value: string | string[]): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }

  public getHeader(name: string): string | string[] | undefined {
    return this.headers[name.toLowerCase()];
  }

  public end(chunk?: any): this {
    if (chunk) this.body += typeof chunk === 'string' ? chunk : chunk.toString();
    return this;
  }
}

function createMockRequest(
  method: string,
  urlPath: string,
  body?: unknown,
  headers: Record<string, string> = {}
): IncomingMessage {
  const req = new IncomingMessage(new Socket());
  req.method = method;
  req.url = urlPath;
  req.headers = { host: 'localhost:5173', ...headers };
  if (body !== undefined) {
    req.push(JSON.stringify(body));
  }
  req.push(null);
  return req;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function request(
  db: DriverDatabase,
  method: string,
  urlPath: string,
  body?: unknown,
  token?: string,
  extraHeaders: Record<string, string> = {}
) {
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  const req = createMockRequest(method, urlPath, body, { ...headers, ...extraHeaders });
  const res = new MockResponse(req);
  const handled = await handleApiRequest(req, res, db);
  assert(handled, `Dispatcher did not handle ${method} ${urlPath}`);
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') };
}

async function runSocialTests(): Promise<void> {
  console.log('\nVALIDATION: LOCAL COMMUNITY, CUSTOMIZATION, ECONOMY & ADMIN\n');
  const dbPath = path.resolve(process.cwd(), 'data/test-social-db.json');
  if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

  const db = new DriverDatabase({ persistPath: dbPath, enablePersistence: true });
  const admin = db.register({
    driverTag: 'ADMIN',
    email: 'admin@local.test',
    password: randomUUID(),
    displayName: 'Local Admin',
    countryCode: 'DE',
  });
  const racer = db.register({
    driverTag: 'TEST_RACER',
    email: 'racer@local.test',
    password: randomUUID(),
    displayName: 'Test Racer',
    countryCode: 'DE',
  });
  assert(admin.success && admin.account?.isDeveloper, 'Admin account was not created as a developer.');
  assert(racer.success && racer.account && racer.sessionToken, 'Racer account was not created.');
  const racerId = racer.account.id;
  const adminId = admin.account!.id;

  const initialSocial = db.getSocialAccountState(racerId);
  assert(initialSocial, 'Social state was not initialized.');
  assert(initialSocial.inventory.length === 3, 'Starter cosmetics were not granted.');
  assert(initialSocial.loadout.bannerId === 'banner_obsidian', 'Default banner was not equipped.');
  assert(initialSocial.loadout.iconId === 'icon_helmet', 'Default icon was not equipped.');

  db.updateDriverActivity('TEST_RACER', 2, true, true, 'porsche_911_rsr_19_992', 'Rexy Green #80', 0.4, 220, racerId);
  let social = db.getSocialAccountState(racerId)!;
  assert(social.wallet.credits === 240, `Expected 240 driving/lap credits, received ${social.wallet.credits}.`);
  assert(social.inventory.some((item) => item.cosmeticId === 'badge_first_lap'), 'First-lap achievement badge was not granted.');

  const sectorCount = CIRCUIT_HOMOLOGATION.gp_strecke.sectorCount;
  const lap = db.submitLap({
    driverTag: 'TEST_RACER',
    sessionToken: racer.sessionToken,
    circuitId: 'gp_strecke',
    vehicleId: 'porsche_911_rsr_19_992',
    vehicleClass: 'GTE',
    weather: 'clear',
    inputCategory: 'keyboard',
    totalLapTimeMs: 100000,
    sectorSplitsMs: Array.from({ length: sectorCount }, (_, index) => (index === sectorCount - 1 ? 100000 - (sectorCount - 1) * 30000 : 30000)),
    topSpeedKmh: 220,
    isLapValid: true,
  });
  assert(lap.accepted && lap.newPersonalBest && lap.newWorldRecord, `Verified lap was not accepted: ${lap.reason}`);
  social = db.getSocialAccountState(racerId)!;
  assert(social.wallet.credits === 990, `Expected PB/WR credits, received ${social.wallet.credits}.`);
  assert(social.ledger.some((entry) => entry.reason === 'world_record'), 'WR reward was missing from the ledger.');

  const spoof = db.submitLap({
    driverTag: 'ADMIN',
    sessionToken: racer.sessionToken,
    circuitId: 'gp_strecke',
    vehicleId: 'porsche_911_rsr_19_992',
    vehicleClass: 'GTE',
    weather: 'clear',
    inputCategory: 'keyboard',
    totalLapTimeMs: 100000,
    sectorSplitsMs: Array.from({ length: sectorCount }, (_, index) => (index === sectorCount - 1 ? 100000 - (sectorCount - 1) * 30000 : 30000)),
    topSpeedKmh: 220,
    isLapValid: true,
  });
  assert(!spoof.accepted, 'A session was able to submit a lap for another driver.');

  const board = db.queryLeaderboard({ circuitId: 'gp_strecke' });
  assert(board.total === 1 && board.entries[0].iconGlyph === 'H', 'Leaderboard cosmetic enrichment failed.');

  const purchase = db.purchaseCosmetic(racerId, 'banner_carbon');
  assert(purchase.success, `Cosmetic purchase failed: ${purchase.message}`);
  social = db.getSocialAccountState(racerId)!;
  assert(social.wallet.credits === 190, 'Cosmetic purchase did not deduct credits.');
  const equipped = db.updateCustomization(racerId, { bannerId: 'banner_carbon', badgeIds: ['badge_first_lap', 'badge_rookie'] });
  assert(equipped?.loadout.bannerId === 'banner_carbon', 'Owned banner could not be equipped.');
  assert(equipped.loadout.badgeIds.length === 2, 'Badge loadout was not saved.');

  const checkout = db.checkoutProduct(racerId, { productId: 'tokens_500', paymentMethod: 'test' });
  assert(checkout.success && checkout.receipt?.tokensAdded === 500, 'Test token checkout failed.');
  assert(db.getSocialAccountState(racerId)?.wallet.tokens === 500, 'Checkout tokens were not credited.');
  assert(db.checkoutProduct(racerId, { productId: 'tokens_500', paymentMethod: 'test' }).success, 'Second local test checkout failed.');
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  assert(!db.checkoutProduct(racerId, { productId: 'tokens_500', paymentMethod: 'test' }).success, 'Test checkout was not disabled in production.');
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousNodeEnv;

  const sent = db.sendChatMessage(racerId, 'global', undefined, 'Ready for the next session.');
  assert(sent.success && sent.chatMessage, 'Global chat message failed.');
  assert(db.getChatHistory('global').length === 1, 'Global chat history did not contain the message.');
  assert(!db.sendChatMessage(racerId, 'global', undefined, 'Spam').success, 'Chat rate limit was not enforced.');
  const moderated = db.moderateChatMessage(adminId, sent.chatMessage!.id, 'delete', 'Local moderation test');
  assert(moderated.success, 'Admin chat moderation failed.');
  assert(db.getChatHistory('global').length === 0, 'Hidden chat message remained visible.');
  assert(db.listAdminChat(adminId)?.some((message) => message.hidden), 'Admin chat moderation view lost the hidden message.');

  assert(db.listAdminTimes(racerId) === null, 'Non-admin user accessed timing moderation.');
  const adminTimes = db.listAdminTimes(adminId, 'gp_strecke');
  assert(adminTimes?.total === 1, 'Admin timing view did not include the verified lap.');
  const deleted = db.deleteLeaderboardTime(adminId, 'gp_strecke', adminTimes!.entries[0].id, 'Illegal test time');
  assert(deleted.success, 'Admin could not delete the illegal time.');
  assert(db.queryLeaderboard({ circuitId: 'gp_strecke' }).total === 0, 'Deleted time remained on the leaderboard.');
  assert(db.getDriverProfile('TEST_RACER')?.personalRecords?.length === 0, 'Personal record unexpectedly remained after deletion.');
  assert(db.listAuditLog(adminId)?.some((entry) => entry.action === 'delete_time'), 'Timing deletion was not audited.');

  const adjusted = db.adjustCurrency(adminId, racerId, 'credits', 100, 'Local test adjustment');
  assert(adjusted.success && db.getSocialAccountState(racerId)?.wallet.credits === 290, 'Admin currency adjustment failed.');
  assert(db.grantMembership(adminId, racerId, 365, 'Local membership test').success, 'Admin membership grant failed.');
  assert(db.getSocialAccountState(racerId)?.membership, 'Membership state was not activated.');
  const memberBadge = COSMETIC_CATALOG.find((item) => item.kind === 'badge' && item.source === 'membership')!;
  assert(db.getSocialAccountState(racerId)?.inventory.some((item) => item.cosmeticId === memberBadge.id), 'Membership badge was not granted.');
  assert(db.grantCosmeticToUser(adminId, racerId, 'icon_crown', 'Local cosmetic test').success, 'Admin cosmetic grant failed.');

  const noAuth = await request(db, 'GET', '/api/social/state');
  assert(noAuth.status === 401, 'Social state endpoint did not reject anonymous requests.');
  const racerState = await request(db, 'GET', '/api/social/state', undefined, racer.sessionToken);
  assert(racerState.status === 200 && racerState.data.social.wallet.credits === 290, 'Authenticated social API failed.');
  const forbidden = await request(db, 'GET', '/api/admin/overview', undefined, racer.sessionToken);
  assert(forbidden.status === 403, 'Admin API did not reject non-admin requests.');
  const adminOverview = await request(db, 'GET', '/api/admin/overview', undefined, admin.sessionToken);
  assert(adminOverview.status === 200 && adminOverview.data.overview.drivers === 2, 'Admin overview API failed.');

  const reloaded = new DriverDatabase({ persistPath: dbPath, enablePersistence: true });
  const persisted = reloaded.getSocialAccountState(racerId);
  assert(persisted?.wallet.credits === 290 && persisted.wallet.tokens === 1000, 'Wallet state did not survive persistence.');
  assert(persisted.loadout.bannerId === 'banner_carbon', 'Customization did not survive persistence.');
  assert(persisted.membership, 'Membership did not survive persistence.');
  assert(reloaded.listAdminChat(adminId)?.some((message) => message.hidden), 'Moderated chat did not survive persistence.');

  if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
  console.log('PASS: social state, rewards, anti-spoofing, shop, chat, moderation, admin, API authorization, persistence');
}

async function runHardeningTests(): Promise<void> {
  console.log('\nVALIDATION: PHASE I-C HARDENING EDGE CASES\n');
  const db = new DriverDatabase({ enablePersistence: false });
  const admin = db.register({
    driverTag: 'ADMIN',
    email: 'admin@hardening.test',
    password: randomUUID(),
    displayName: 'Hardening Admin',
  });
  const racer = db.register({
    driverTag: 'HARDEN_RACER',
    email: 'racer@hardening.test',
    password: randomUUID(),
    displayName: 'Hardening Racer',
  });
  const other = db.register({
    driverTag: 'OTHER_RACER',
    email: 'other@hardening.test',
    password: randomUUID(),
    displayName: 'Other Racer',
  });
  assert(admin.success && admin.account && admin.sessionToken, 'Hardening admin registration failed.');
  assert(racer.success && racer.account && racer.sessionToken, 'Hardening racer registration failed.');
  assert(other.success && other.account, 'Hardening second racer registration failed.');

  assert(db.sendChatMessage(racer.account.id, 'room', 'ROOM_ONE', 'Room one transmission.').success, 'Room one chat failed.');
  assert(db.sendChatMessage(other.account.id, 'room', 'ROOM_TWO', 'Room two transmission.').success, 'Room two chat failed.');
  assert(db.getChatHistory('room').length === 0, 'Room history without a room code leaked messages.');
  const crossRoomHistory = await request(db, 'GET', '/api/chat/history?scope=room', undefined, racer.sessionToken);
  assert(
    crossRoomHistory.status === 200 && Array.isArray(crossRoomHistory.data.messages) && crossRoomHistory.data.messages.length === 0,
    'Chat history API returned cross-room messages without a room code.'
  );

  db.updateDriverActivity(
    'HARDEN_RACER',
    500,
    false,
    false,
    'porsche_911_rsr_19_992',
    'Rexy Green #80',
    0,
    220,
    racer.account.id
  );
  assert(db.getDriverProfile('HARDEN_RACER')?.stats?.totalDistanceKm === 500, 'Telemetry stats did not retain the full distance.');
  assert(db.getSocialAccountState(racer.account.id)?.wallet.credits === 100, 'Telemetry credits were not capped at 5 km per request.');

  const sectorCount = CIRCUIT_HOMOLOGATION.gp_strecke.sectorCount;
  const cookieLap = await request(
    db,
    'POST',
    '/api/laps/submit',
    {
      driverTag: 'HARDEN_RACER',
      circuitId: 'gp_strecke',
      vehicleId: 'porsche_911_rsr_19_992',
      vehicleClass: 'GTE',
      weather: 'clear',
      inputCategory: 'keyboard',
      totalLapTimeMs: 100000,
      sectorSplitsMs: Array.from({ length: sectorCount }, (_, index) => (index === sectorCount - 1 ? 100000 - (sectorCount - 1) * 30000 : 30000)),
      topSpeedKmh: 220,
      isLapValid: true,
    },
    undefined,
    { cookie: `fullofwater_session=${racer.sessionToken}` }
  );
  assert(cookieLap.status === 200 && cookieLap.data.accepted && cookieLap.data.newPersonalBest && cookieLap.data.newWorldRecord, 'Cookie-only lap submission failed.');
  assert(cookieLap.data.social?.wallet?.credits === 850, 'Cookie-only lap submission missed PB/WR credits.');
  const cookieLedger = db.getSocialAccountState(racer.account.id)?.ledger || [];
  assert(cookieLedger.some((entry) => entry.reason === 'personal_best'), 'Cookie-only PB reward was missing from the ledger.');
  assert(cookieLedger.some((entry) => entry.reason === 'world_record'), 'Cookie-only WR reward was missing from the ledger.');

  assert(db.setChatMute(admin.account.id, racer.account.id, 1, 'Short mute test').success, 'Chat mute setup failed.');
  const muted = db.sendChatMessage(racer.account.id, 'global', undefined, 'Should remain unsent.');
  assert(!muted.success && typeof muted.mutedUntil === 'number' && muted.mutedUntil > Date.now(), 'Muted chat response did not include its expiry.');

  assert(db.grantMembership(admin.account.id, racer.account.id, 365, 'Membership year test').success, 'Membership grant failed.');
  const membership = db.getSocialAccountState(racer.account.id)?.membership;
  const expectedBadge = membership
    ? COSMETIC_CATALOG.find((item) => item.kind === 'badge' && item.membershipYear === new Date(membership.startedAt).getFullYear())
    : undefined;
  assert(membership && expectedBadge && membership.badgeId === expectedBadge.id, 'Membership badge did not use the membership start year.');

  const ghostA = db.register({
    driverTag: 'GHOST_A',
    email: 'ghost-a@hardening.test',
    password: randomUUID(),
    displayName: 'Ghost A',
  });
  const ghostB = db.register({
    driverTag: 'GHOST_B',
    email: 'ghost-b@hardening.test',
    password: randomUUID(),
    displayName: 'Ghost B',
  });
  assert(ghostA.success && ghostA.account && ghostB.success && ghostB.account, 'Ghost racer registration failed.');
  const ghostTrajectory = Array.from({ length: 5 }, (_, index) => ({
    timeMs: index * 1000,
    distanceM: index * 10,
    x: index,
    y: 0,
    z: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
    steerRad: 0,
  }));
  const ghostSectorCount = CIRCUIT_HOMOLOGATION['24h'].sectorCount;
  const lapFor = (driverTag: string, totalLapTimeMs: number, vehicleClass: string, weather: string) => db.submitLap({
    driverTag,
    circuitId: '24h',
    vehicleId: 'porsche_911_rsr_19_992',
    vehicleClass,
    weather,
    inputCategory: 'keyboard',
    totalLapTimeMs,
    sectorSplitsMs: Array.from({ length: ghostSectorCount }, (_, index) => (index === ghostSectorCount - 1 ? totalLapTimeMs - (ghostSectorCount - 1) * 30000 : 30000)),
    topSpeedKmh: 220,
    isLapValid: true,
    ghostTrajectory,
  });
  assert(lapFor('GHOST_B', 500000, 'GT3', 'rain').accepted, 'GT3 rain ghost lap was rejected.');
  assert(lapFor('GHOST_A', 450000, 'GTE', 'clear').accepted, 'GTE clear ghost lap was rejected.');
  const ghosts = (db as unknown as { wrGhosts: Map<string, unknown> }).wrGhosts;
  assert(ghosts.has('24h_GT3_rain') && ghosts.has('24h_GTE_clear'), 'Both WR ghosts were not persisted.');
  const ghostLeader = db.queryLeaderboard({ circuitId: '24h' }).entries.find((entry) => entry.driverTag === 'GHOST_A');
  assert(ghostLeader && db.deleteLeaderboardTime(admin.account.id, '24h', ghostLeader.id, 'Scoped ghost deletion test').success, 'Ghost leader deletion failed.');
  assert(!ghosts.has('24h_GTE_clear'), 'Deleted WR ghost remained in its class/weather scope.');
  assert(ghosts.has('24h_GT3_rain'), 'Deleting one WR ghost removed another class/weather ghost.');

  console.log('PASS: room scoping, cookie lap rewards, telemetry cap, mute expiry, membership year, scoped WR ghost deletion');
}

runSocialTests().then(runHardeningTests).catch((err) => {
  console.error('\nFAIL:', err);
  process.exit(1);
});
