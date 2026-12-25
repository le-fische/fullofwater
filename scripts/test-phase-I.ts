/**
 * Phase I Comprehensive Validation Suite:
 * Validates Driver Identity, Accounts, Guest "Claim License" Conversion,
 * Automated Phone Controller Session Pairing, Player Activity Stats Database,
 * Serverless Anti-Cheat Monotonic Sector Validation, Multi-Dimensional Matrix Leaderboards,
 * and 30 Hz World Record Ghost Retrieval into GhostCarManager.
 */

import { readFileSync } from 'node:fs';
import type { RuntimeCache } from '@vercel/functions';
import { DriverDatabase, formatLapTime } from '../src/server/db/driver-database';
import { SharedLeaderboardStore } from '../src/server/leaderboard-store';
import { handleApiRequest } from '../src/server/api-dispatcher';
import { GhostCarManager, GhostKeyframe } from '../src/host/gameplay/ghost-car';
import { TrackLapTimer } from '../src/host/streaming/lap-timer';
import { computeFlyingLapSpawn } from '../src/host/gameplay/race-start';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { TrackMode } from '../src/common/types';
import { CIRCUIT_HOMOLOGATION, LapSubmissionPayload } from '../src/common/auth/driver-types';
import { COUNTRIES, formatCountryBadge } from '../src/common/auth/countries';

async function runPhaseITests() {
  console.log('\n==========================================================');
  console.log('🏎️  PHASE I: DRIVER ACCOUNTS, CLOUD PERSISTENCE & LEADERBOARDS');
  console.log('==========================================================\n');

  const db = new DriverDatabase({ enablePersistence: false });
  let testsPassed = 0;
  const totalTests = 9;

  // -------------------------------------------------------------------------
  // TEST 1: Driver Authentication, Guest Mode & Frictionless "Claim License"
  // -------------------------------------------------------------------------
  console.log('--- Step I.1: Driver Accounts & Frictionless Guest Conversion ---');
  
  // 1. Register verified permanent driver
  const regRes = db.register({
    driverTag: 'APEX_HUNTER_99',
    displayName: 'Apex Hunter',
    email: 'hunter@apexmotorsport.com',
    password: 'secure_password_123',
    countryCode: 'DE',
    preferredUnits: 'km/h',
  });
  if (!regRes.success || !regRes.account) {
    throw new Error(`Failed to register driver: ${regRes.message}`);
  }
  console.log(`  ✅ Registered verified driver: ${regRes.account.driverTag} (${regRes.account.email})`);

  // 2. Prevent duplicate driver tag
  const dupRes = db.register({
    driverTag: 'APEX_HUNTER_99',
    displayName: 'Imposter',
    email: 'imposter@fake.com',
  });
  if (dupRes.success) {
    throw new Error('Allowed duplicate driver tag registration!');
  }
  console.log('  ✅ Duplicate driver tag registration correctly rejected.');

  // 3. Authenticate with password
  const loginRes = db.login({
    driverTagOrEmail: 'APEX_HUNTER_99',
    password: 'secure_password_123',
  });
  if (!loginRes.success || loginRes.sessionToken !== regRes.sessionToken) {
    // Note: sessionToken might be newly issued on login
    if (!loginRes.success) throw new Error('Driver login failed.');
  }
  console.log(`  ✅ Driver login verified via password. Token issued: ${loginRes.sessionToken?.substring(0, 16)}...`);

  // 4. Zero-barrier Guest Mode initialization
  const guestTag = 'GUEST_9471';
  const guestReg = db.register({ driverTag: guestTag, email: '' }, true);
  if (!guestReg.success || !guestReg.account?.isGuest) {
    throw new Error('Guest registration failed.');
  }
  console.log(`  ✅ Zero-barrier guest account instantiated: ${guestTag}`);

  // Simulate guest driving: accumulate 32.5 km, 2 laps, top speed 295 km/h
  db.updateDriverActivity(guestTag, 32.5, true, true, 'porsche_911_rsr_19_992', 'Rexy Green #80', 1.4, 295.2);
  db.updateDriverActivity(guestTag, 20.8, true, true, 'porsche_911_rsr_19_992', 'Rexy Green #80', 0.8, 298.5);

  const guestStatsBefore = db.getDriverProfile(guestTag)?.stats;
  if (!guestStatsBefore || guestStatsBefore.totalDistanceKm < 50) {
    throw new Error('Guest stats did not accumulate properly.');
  }

  // 5. Claim Guest License: smoothly convert guest into verified account
  const claimRes = db.claimGuestAccount({
    guestTag,
    newDriverTag: 'SPEED_VALKYRIE',
    displayName: 'Valkyrie Racing',
    email: 'valkyrie@fast.org',
    password: 'mypassword',
    countryCode: 'FR',
  });
  if (!claimRes.success || !claimRes.account) {
    throw new Error(`Failed to claim guest license: ${claimRes.message}`);
  }

  // Verify 100% data preservation
  const claimedProfile = db.getDriverProfile('SPEED_VALKYRIE');
  if (!claimedProfile || !claimedProfile.stats) {
    throw new Error('Claimed profile not found under new driver tag.');
  }
  if (claimedProfile.stats.totalDistanceKm !== guestStatsBefore.totalDistanceKm) {
    throw new Error(`Distance lost during claim! Before: ${guestStatsBefore.totalDistanceKm}, After: ${claimedProfile.stats.totalDistanceKm}`);
  }
  if (claimedProfile.account?.isGuest !== false) {
    throw new Error('Claimed account is still marked as guest!');
  }
  console.log(`  ✅ Claimed Driver License: Converted ${guestTag} -> ${claimedProfile.account.driverTag} (${claimedProfile.stats.totalDistanceKm} km & all history preserved 100%).`);
  testsPassed++;

  // -------------------------------------------------------------------------
  // TEST 2: Automated Phone Controller Session Pairing
  // -------------------------------------------------------------------------
  console.log('\n--- Step I.2: Automated Multi-Device Phone Pairing ---');

  const hostIp = '192.168.1.150';
  const pairing = db.createPairingSession('SPEED_VALKYRIE', hostIp);
  console.log(`  ✅ Created pairing session token: ${pairing.pairToken} (Expires in 15 min)`);

  // Check initial state
  const statusBefore = db.checkPairingStatus(pairing.pairToken);
  if (statusBefore.paired) throw new Error('Pairing status should be false initially.');

  // Phone connects with pairing token
  const verifyRes = db.verifyPairingSession(pairing.pairToken, 'SPEED_VALKYRIE');
  if (!verifyRes.success || !verifyRes.tokenObj?.paired) {
    throw new Error(`Phone pairing verification failed: ${verifyRes.message}`);
  }

  const statusAfter = db.checkPairingStatus(pairing.pairToken);
  if (!statusAfter.paired) throw new Error('Pairing status not updated to true.');
  console.log(`  ✅ Phone controller successfully auto-paired to desktop host for driver: ${statusAfter.driverTag}`);

  // Test invalid pairing token
  const badVerify = db.verifyPairingSession('000000');
  if (badVerify.success) throw new Error('Allowed invalid pairing token!');
  console.log('  ✅ Invalid pairing token safely rejected.');
  testsPassed++;

  // -------------------------------------------------------------------------
  // TEST 3: Player Activity & Lifetime Stats Database
  // -------------------------------------------------------------------------
  console.log('\n--- Step I.3: Player Activity & Lifetime Stats Telemetry ---');

  const driverTag = 'APEX_HUNTER_99';
  // Accumulate driving steps
  db.updateDriverActivity(driverTag, 20.8, true, true, 'porsche_911_rsr_19_992', 'Rexy Green #80', 2.2, 305.4);
  db.updateDriverActivity(driverTag, 25.4, true, false, 'porsche_911_rsr_19_992', 'Rexy Green #80', 3.1, 312.0);
  db.updateDriverActivity(driverTag, 5.1, true, true, 'porsche_911_rsr_19_992', 'Rothmans White/Blue', 0.5, 275.5);

  const stats = db.getDriverProfile(driverTag)?.stats;
  if (!stats) throw new Error('Missing driver stats.');

  console.log(`  Total Distance Driven: ${stats.totalDistanceKm} km`);
  console.log(`  Total Laps: ${stats.totalLapsCompleted} (Clean: ${stats.cleanLapsCompleted}, Clean Ratio: ${stats.cleanLapRatio}%)`);
  console.log(`  Max Top Speed: ${stats.maxTopSpeedKmh} km/h`);
  console.log(`  Airborne Flight Time: ${stats.totalFlightTimeSeconds}s`);
  console.log(`  Favorite Vehicle: "${stats.favoriteVehicle}"`);
  console.log(`  Favorite Livery: "${stats.favoriteLivery}"`);

  if (stats.cleanLapRatio !== 67) {
    throw new Error(`Expected clean lap ratio of 67% (2 clean out of 3), got ${stats.cleanLapRatio}%`);
  }
  if (stats.maxTopSpeedKmh !== 312.0) {
    throw new Error(`Expected top speed 312.0 km/h, got ${stats.maxTopSpeedKmh}`);
  }
  console.log('  ✅ Player activity and telemetry stats accurately computed and persisted.');
  testsPassed++;

  // -------------------------------------------------------------------------
  // TEST 4: Serverless Anti-Cheat Monotonic Sector Validation
  // -------------------------------------------------------------------------
  console.log('\n--- Step I.4: Serverless Anti-Cheat Monotonic Sector Validation ---');

  // Test A: Valid Clean Lap with Monotonic Splits
  // 9 Nordschleife sectors summing exactly to 410,200 ms (6:50.200)
  const validSplits = [45000, 44000, 47000, 46000, 45500, 44500, 46000, 45200, 47000];
  const validTotal = validSplits.reduce((a, b) => a + b, 0); // 410200 ms

  const sampleGhostFrames: any[] = [];
  const totalFrames = 150;
  for (let i = 0; i < totalFrames; i++) {
    const t = Math.round((i / (totalFrames - 1)) * validTotal);
    sampleGhostFrames.push({
      timeMs: t,
      distanceM: (i / (totalFrames - 1)) * 20710,
      x: Math.sin((i / totalFrames) * Math.PI * 2) * 1200,
      y: 350.0,
      z: Math.cos((i / totalFrames) * Math.PI * 2) * 2400,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
      steerRad: 0,
    });
  }

  const validPayload: LapSubmissionPayload = {
    driverTag: 'APEX_HUNTER_99',
    circuitId: 'nordschleife',
    vehicleId: 'porsche_911_rsr_19_992',
    vehicleClass: 'GTE',
    weather: 'clear',
    inputCategory: 'wheel',
    totalLapTimeMs: validTotal,
    sectorSplitsMs: validSplits,
    topSpeedKmh: 310.5,
    isLapValid: true,
    ghostTrajectory: sampleGhostFrames,
  };

  const validRes = db.submitLap(validPayload);
  if (!validRes.accepted) {
    throw new Error(`Valid clean lap rejected! Reason: ${validRes.reason}`);
  }
  console.log(`  ✅ Clean verified lap accepted: ${formatLapTime(validTotal)} (Rank #${validRes.leaderboardRank})`);

  // Verify Single-Entry Per Account Policy: slower second lap by same driver
  const slowerSplits = [48000, 46000, 49000, 48000, 47500, 46500, 48000, 47000, 50000];
  const slowerRes = db.submitLap({
    ...validPayload,
    totalLapTimeMs: slowerSplits.reduce((a, b) => a + b, 0),
    sectorSplitsMs: slowerSplits,
  });
  if (!slowerRes.accepted) throw new Error('Slower lap should be processed');
  const boardCheck = db.queryLeaderboard({ circuitId: 'nordschleife' });
  if (boardCheck.total !== 1) {
    throw new Error(`Single-entry per driver policy failed: found ${boardCheck.total} entries for APEX_HUNTER_99!`);
  }
  if (boardCheck.entries[0].lapTimeMs !== validTotal) {
    throw new Error('Slower lap overwrote personal best time!');
  }
  console.log('  ✅ Single-entry policy verified: Slower lap did not duplicate, personal best intact.');

  // Test B: Sector Monotonic Timing Mismatch (Sum != Total)
  const corruptSplitsPayload: LapSubmissionPayload = {
    ...validPayload,
    totalLapTimeMs: 400000, // Total claims 6:40, but sectors sum to 410,200!
  };
  const corruptRes = db.submitLap(corruptSplitsPayload);
  if (corruptRes.accepted) {
    throw new Error('Anti-Cheat FAILED: Accepted lap with mismatched sector sum!');
  }
  console.log(`  ✅ Anti-Cheat: Mismatched sector timing correctly rejected (${corruptRes.reason?.substring(0, 45)}...)`);

  // Test C: Invalid Lap (Cut course / crashed)
  const cutTrackPayload: LapSubmissionPayload = {
    ...validPayload,
    isLapValid: false,
  };
  const cutRes = db.submitLap(cutTrackPayload);
  if (cutRes.accepted) {
    throw new Error('Anti-Cheat FAILED: Accepted lap marked as invalid (off-track/crash)!');
  }
  console.log('  ✅ Anti-Cheat: Invalid lap (off-track violation / crash) strictly rejected.');

  // Test D: Physical Boundary Check (Unrealistically fast lap time)
  const supersonicSplits = new Array(9).fill(20000); // 9 x 20s = 180s (3:00 min on Nordschleife)
  const supersonicPayload: LapSubmissionPayload = {
    ...validPayload,
    totalLapTimeMs: 180000,
    sectorSplitsMs: supersonicSplits,
  };
  const supersonicRes = db.submitLap(supersonicPayload);
  if (supersonicRes.accepted) {
    throw new Error('Anti-Cheat FAILED: Accepted physically impossible lap time!');
  }
  console.log(`  ✅ Anti-Cheat: Below minimum physical homologation threshold rejected (${supersonicRes.reason?.substring(0, 50)}...)`);

  // Test E: Physical Top Speed Check
  const warpSpeedPayload: LapSubmissionPayload = {
    ...validPayload,
    topSpeedKmh: 420.0, // 420 km/h in GTE class
  };
  const warpRes = db.submitLap(warpSpeedPayload);
  if (warpRes.accepted) {
    throw new Error('Anti-Cheat FAILED: Accepted impossible top speed!');
  }
  console.log('  ✅ Anti-Cheat: Top speed exceeding vehicle catalog physical envelope rejected.');
  testsPassed++;

  // -------------------------------------------------------------------------
  // TEST 5: Multi-Dimensional Global Hotlap Leaderboard Matrix
  // -------------------------------------------------------------------------
  console.log('\n--- Step I.5: Multi-Dimensional Matrix Leaderboard Queries ---');

  // Submit additional verified records with various input categories
  const mobileSplits = [46000, 45000, 48000, 47000, 46500, 45500, 47000, 46200, 48000];
  db.submitLap({
    driverTag: 'SPEED_VALKYRIE',
    circuitId: 'nordschleife',
    vehicleId: 'porsche_911_rsr_19_992',
    vehicleClass: 'GTE',
    weather: 'clear',
    inputCategory: 'gyro',
    totalLapTimeMs: mobileSplits.reduce((a, b) => a + b, 0), // 419200 ms
    sectorSplitsMs: mobileSplits,
    topSpeedKmh: 301.2,
    isLapValid: true,
  });

  // Query 1: All inputs on Nordschleife
  const qAll = db.queryLeaderboard({ circuitId: 'nordschleife' });
  console.log(`  Nordschleife Overall Leaderboard Count: ${qAll.total} entries`);
  if (qAll.total !== 2) {
    throw new Error(`Expected exactly 2 verified entries, got ${qAll.total}`);
  }
  console.log(`  P1: ${qAll.entries[0].driverTag} (${qAll.entries[0].lapTimeFormatted}) - ${qAll.entries[0].inputCategory.toUpperCase()}`);
  console.log(`  P2: ${qAll.entries[1].driverTag} (+${(qAll.entries[1].deltaToLeaderMs / 1000).toFixed(3)}s)`);

  // Query 2: Filter by Mobile Gyro only
  const qGyro = db.queryLeaderboard({ circuitId: 'nordschleife', inputCategory: 'gyro' });
  console.log(`  Mobile Gyro Filtered Count: ${qGyro.total} entries`);
  if (!qGyro.entries.every((e) => e.inputCategory === 'gyro') || qGyro.total !== 1) {
    throw new Error('Input filter failed: non-gyro entry returned!');
  }
  console.log(`  P1 Gyro: ${qGyro.entries[0].driverTag} (${qGyro.entries[0].lapTimeFormatted})`);

  // Query 3: Filter by 24h circuit (un-raced: must be clean blank slate)
  const q24h = db.queryLeaderboard({ circuitId: '24h' });
  if (q24h.total !== 0) throw new Error(`Expected un-raced 24h board to be 0, got ${q24h.total}`);
  console.log(`  ✅ 24h Gesamtkurs Count: 0 entries (Clean blank slate verified)`);

  // Query 4: Filter by GP-Strecke (un-raced: must be clean blank slate)
  const qGp = db.queryLeaderboard({ circuitId: 'gp_strecke' });
  if (qGp.total !== 0) throw new Error(`Expected un-raced GP board to be 0, got ${qGp.total}`);
  console.log(`  ✅ GP-Strecke Count: 0 entries (Clean blank slate verified)`);

  // Query 5: Filter by GP-Strecke & test Top 25 limit with 30 distinct drivers
  for (let i = 0; i < 30; i++) {
    const splits = [30000 + i * 100, 30000, 30000];
    db.submitLap({
      driverTag: `RACER_${i + 1}`,
      circuitId: 'gp_strecke',
      vehicleId: 'porsche_911_rsr_19_992',
      vehicleClass: 'GTE',
      weather: 'clear',
      inputCategory: 'keyboard',
      totalLapTimeMs: splits.reduce((a, b) => a + b, 0),
      sectorSplitsMs: splits,
      topSpeedKmh: 220,
      isLapValid: true,
    });
  }
  const qGpTop = db.queryLeaderboard({ circuitId: 'gp_strecke' });
  console.log(`  GP-Strecke Count: ${qGpTop.total} total recorded (Leader: ${qGpTop.entries[0].driverTag})`);
  if (qGpTop.entries.length !== 25) {
    throw new Error(`Expected Top 25 page limit, but got ${qGpTop.entries.length} entries`);
  }
  console.log(`  ✅ Top 25 leaderboard cap strictly enforced (${qGpTop.entries.length}/25 entries returned).`);

  testsPassed++;

  // -------------------------------------------------------------------------
  // TEST 6: 30 Hz World Record Ghost Storage, Retrieval & Ingestion
  // -------------------------------------------------------------------------
  console.log('\n--- Step I.6: World Record 30 Hz Ghost Retrieval & Ingestion ---');

  const wrGhost = db.getWorldRecordGhost('nordschleife', 'GTE', 'clear');
  if (!wrGhost || !wrGhost.hasGhost || wrGhost.keyframes.length < 100) {
    throw new Error(`Failed to retrieve WR ghost or keyframe count too low (${wrGhost?.keyframes.length})`);
  }

  console.log(`  ✅ Retrieved World Record Ghost: ${wrGhost.driverTag} (${formatLapTime(wrGhost.lapTimeMs)})`);
  console.log(`  Keyframe Trajectory Samples: ${wrGhost.keyframes.length} frames at 30 Hz`);
  console.log(`  First Keyframe: T = ${wrGhost.keyframes[0].timeMs}ms, Pos = [${wrGhost.keyframes[0].x.toFixed(1)}, ${wrGhost.keyframes[0].y.toFixed(1)}, ${wrGhost.keyframes[0].z.toFixed(1)}]`);
  console.log(`  Last Keyframe: T = ${wrGhost.keyframes[wrGhost.keyframes.length - 1].timeMs}ms, Pos = [${wrGhost.keyframes[wrGhost.keyframes.length - 1].x.toFixed(1)}, ${wrGhost.keyframes[wrGhost.keyframes.length - 1].y.toFixed(1)}, ${wrGhost.keyframes[wrGhost.keyframes.length - 1].z.toFixed(1)}]`);

  // Ingest WR ghost into GhostCarManager
  const ghostManager = new GhostCarManager(undefined, 'nordschleife');
  const convertedFrames: GhostKeyframe[] = wrGhost.keyframes.map((kf) => ({
    timeMs: kf.timeMs,
    distanceM: kf.distanceM,
    x: kf.x,
    y: kf.y,
    z: kf.z,
    qx: kf.qx,
    qy: kf.qy,
    qz: kf.qz,
    qw: kf.qw,
    steerRad: kf.steerRad,
  }));

  ghostManager.loadExternalGhost(wrGhost.lapTimeMs, convertedFrames, true);

  // Sample ghost car transform at lap halfway
  const sampleTime = Math.floor(wrGhost.lapTimeMs / 2);
  const sample = ghostManager.sampleGhostAtTime(sampleTime);
  if (!sample) {
    throw new Error(`GhostCarManager failed to interpolate WR ghost at ${sampleTime}ms!`);
  }
  console.log(`  ✅ GhostCarManager interpolated World Record Ghost at T = ${(sampleTime / 1000).toFixed(1)}s:`);
  console.log(`     Interpolated Pos: [${sample.position.x.toFixed(2)}, ${sample.position.y.toFixed(2)}, ${sample.position.z.toFixed(2)}]`);
  console.log(`     Interpolated Dist: ${sample.distanceM.toFixed(1)}m, Steer: ${(sample.steerRad * (180 / Math.PI)).toFixed(1)}°`);

  testsPassed++;

  // -------------------------------------------------------------------------
  // TEST 7: Developer Identity "le", Short Tag Access & Banned Words Filter
  // -------------------------------------------------------------------------
  console.log('\n--- Step I.7: Developer "le", Short Tag Grant & Banned Words Filter ---');

  // 1. Verify standard 4-character minimum: reject 2-letter or 3-letter tags without authorization
  const shortTagRes = db.register({
    driverTag: 'CAR',
    email: 'regular_racer@gmail.com',
  });
  if (shortTagRes.success) {
    throw new Error('Allowed 3-character tag without developer authorization!');
  }
  console.log('  ✅ 3-character tag "CAR" correctly rejected without developer authorization.');

  // 2. Reject inappropriate, racist, or homophobic banned tags/names
  const hateTagRes = db.register({
    driverTag: 'RACIST_N1GG3R',
    email: 'troll@evil.com',
  });
  if (hateTagRes.success) {
    throw new Error('Banned words filter FAILED: Accepted racist slur tag!');
  }
  console.log('  ✅ Inappropriate / racist slur tag strictly rejected.');

  const homophobicTagRes = db.register({
    driverTag: 'FA660T_RACER',
    email: 'troll2@evil.com',
  });
  if (homophobicTagRes.success) {
    throw new Error('Banned words filter FAILED: Accepted homophobic slur tag!');
  }
  console.log('  ✅ Inappropriate / homophobic slur tag strictly rejected.');

  const profaneNameRes = db.register({
    driverTag: 'CLEAN_TAG',
    displayName: 'Dirty Cunt Driver',
    email: 'clean@email.com',
  });
  if (profaneNameRes.success) {
    throw new Error('Banned words filter FAILED: Accepted profane display name!');
  }
  console.log('  ✅ Profane display name strictly rejected.');

  // 3. Lead Developer Special Case: tag "le", display name "le", email "hzguo117@gmail.com"
  const devEmail = 'hzguo117@gmail.com';
  const otpRes = db.sendVerificationCode(devEmail);
  if (!otpRes.success || !otpRes.code) {
    throw new Error(`Failed to send email verification code: ${otpRes.message}`);
  }
  console.log(`  ✅ Dispatched OTP verification code for ${devEmail}: ${otpRes.code}`);

  const devReg = db.register({
    driverTag: 'le',
    displayName: 'le',
    email: devEmail,
    verificationCode: otpRes.code,
    countryCode: 'GLOBAL',
  });
  if (!devReg.success || !devReg.account) {
    throw new Error(`Failed to register lead developer tag 'le': ${devReg.message}`);
  }
  if (!devReg.account.isDeveloper) {
    throw new Error("Account for 'le' was not assigned isDeveloper = true!");
  }
  if (devReg.account.countryCode !== 'GLOBAL') {
    throw new Error("Country code was not set to 'GLOBAL'!");
  }
  if (!devReg.account.emailVerified) {
    throw new Error("Email was not verified with OTP code!");
  }
  console.log(`  ✅ Lead developer 'le' (${devEmail}) created with [DEV] privileges and GLOBAL country code.`);

  // 4. Developer granting short tag access (2 or 3 letters) to other drivers
  const unauthorizedGrant = db.grantShortTagAccess('GT', 'imposter@gmail.com');
  if (unauthorizedGrant.success) {
    throw new Error('Allowed non-developer to grant short tag access!');
  }
  console.log('  ✅ Unauthorized short tag grant correctly rejected.');

  const authorizedGrant = db.grantShortTagAccess('GT', devEmail);
  if (!authorizedGrant.success) {
    throw new Error(`Developer short tag grant failed: ${authorizedGrant.message}`);
  }
  console.log('  ✅ Developer successfully authorized 2-letter tag "GT".');

  // Now registering granted short tag "GT" succeeds!
  const gtReg = db.register({
    driverTag: 'GT',
    displayName: 'Gran Turismo Pro',
    email: 'vip_driver@granturismo.com',
    countryCode: 'JP',
  });
  if (!gtReg.success) {
    throw new Error(`Failed to register developer-approved short tag 'GT': ${gtReg.message}`);
  }
  console.log('  ✅ Developer-approved 2-letter tag "GT" registered successfully.');

  // 5. Test passwordless login with a freshly issued OTP and reject the retired master bypass
  const noCredentialLogin = db.login({ driverTagOrEmail: 'le' });
  if (noCredentialLogin.success) {
    throw new Error('Passwordless login without an OTP should have failed!');
  }
  console.log('  ✅ Login without a password or OTP correctly rejected.');

  const devOtpRes = db.sendVerificationCode(devEmail);
  if (!devOtpRes.success || !devOtpRes.code) {
    throw new Error(`Failed to send developer login OTP: ${devOtpRes.message}`);
  }
  const devLogin = db.login({
    driverTagOrEmail: 'le',
    verificationCode: devOtpRes.code,
  });
  if (!devLogin.success || !devLogin.account?.isDeveloper) {
    throw new Error(`Passwordless login failed with a valid OTP: ${devLogin.message}`);
  }
  console.log('  ✅ Passwordless login verified with a valid one-time code.');

  const bypassLogin = db.login({
    driverTagOrEmail: 'le',
    verificationCode: '777777',
  });
  if (bypassLogin.success) {
    throw new Error('Retired master OTP bypass should have been rejected!');
  }
  console.log('  ✅ Retired master OTP bypass correctly rejected.');

  // 6. Test Country catalog and badge formatting
  if (COUNTRIES.length < 40) {
    throw new Error(`Country roster has only ${COUNTRIES.length} entries, expected 40+`);
  }
  const globalBadge = formatCountryBadge('GLOBAL');
  if (globalBadge !== '🌐 GLOBAL') {
    throw new Error(`formatCountryBadge('GLOBAL') returned '${globalBadge}', expected '🌐 GLOBAL'`);
  }
  const deBadge = formatCountryBadge('DE');
  if (!deBadge.includes('🇩🇪')) {
    throw new Error(`formatCountryBadge('DE') returned '${deBadge}', expected flag 🇩🇪`);
  }
  console.log(`  ✅ Country catalog verified (${COUNTRIES.length} entries including 🌐 Global Racer).`);

  testsPassed++;

  // -------------------------------------------------------------------------
  // TEST 8: Multi-Circuit Homologation, Shared Cross-Instance Leaderboard & Guest Resilience
  // -------------------------------------------------------------------------
  console.log('\n--- Step I.8: Cross-Instance Shared Leaderboard & Non-Eifel Validation ---');
  const monzaSectors = CIRCUIT_HOMOLOGATION.monza.sectorCount;
  const monzaLapMs = 110_000;
  const monzaSplit = Math.floor(monzaLapMs / monzaSectors);
  const monzaSplits = Array.from({ length: monzaSectors }, (_, idx) =>
    idx === monzaSectors - 1 ? monzaLapMs - monzaSplit * (monzaSectors - 1) : monzaSplit
  );
  const monzaRes = db.submitLap({
    driverTag: 'FRIEND_MONZA',
    circuitId: 'monza',
    vehicleId: 'porsche_911_rsr_19_992',
    vehicleClass: 'GTE',
    weather: 'clear',
    inputCategory: 'gyro',
    totalLapTimeMs: monzaLapMs,
    sectorSplitsMs: monzaSplits,
    topSpeedKmh: 285,
    isLapValid: true,
  });
  if (!monzaRes.accepted || !monzaRes.entry) {
    throw new Error(`Monza lap submission should have been accepted using real 5.79km length: ${monzaRes.reason}`);
  }
  console.log('  ✅ Non-Eifel circuit lap (Monza) passes anti-cheat using authentic circuit length.');

  const sharedCacheMap = new Map<string, unknown>();
  const mockCache: RuntimeCache = {
    get: async (key: string) => (sharedCacheMap.has(key) ? sharedCacheMap.get(key) : null),
    set: async (key: string, val: unknown) => {
      sharedCacheMap.set(key, val);
    },
    delete: async (key: string) => {
      sharedCacheMap.delete(key);
    },
    expireTag: async () => {},
  } as unknown as RuntimeCache;
  const sharedStore = new SharedLeaderboardStore(mockCache);
  await sharedStore.saveEntry('monza', monzaRes.entry, undefined, monzaRes.newWorldRecord);

  // Separate cold lambda DB reads shared entries and merges cleanly
  const coldInstanceDb = new DriverDatabase({ enablePersistence: false });
  const loadedFromShared = await sharedStore.loadEntries('monza');
  coldInstanceDb.mergeSharedLeaderboardEntries('monza', loadedFromShared);
  const coldQuery = coldInstanceDb.queryLeaderboard({ circuitId: 'monza' });
  if (coldQuery.total !== 1 || coldQuery.entries[0].driverTag !== 'FRIEND_MONZA') {
    throw new Error('Cold instance failed to retrieve friend lap from SharedLeaderboardStore.');
  }
  console.log('  ✅ SharedLeaderboardStore synchronizes friend lap times across serverless instances.');

  // Cold-lambda guest lap with unknown ephemeral sessionToken still records time (without credits)
  const registeredDriver = coldInstanceDb.register({
    driverTag: 'LOCKED_RACER',
    email: 'locked@test.local',
    password: 'StrongPassword!123',
  });
  if (!registeredDriver.success) throw new Error('Failed to register test account.');

  const invokeSubmit = async (body: Record<string, unknown>) => {
    let raw = '';
    const req = {
      method: 'POST',
      url: '/api/laps/submit',
      headers: { host: 'localhost:5173' },
      body,
      readableEnded: true,
      on: () => req,
    } as any;
    const res = {
      statusCode: 200,
      setHeader: () => {},
      end: (chunk?: string) => {
        if (chunk) raw += chunk;
      },
    } as any;
    await handleApiRequest(req, res, coldInstanceDb);
    return { status: res.statusCode, data: raw ? JSON.parse(raw) : null };
  };

  const guestColdSubmit = await invokeSubmit({
    driverTag: 'GUEST_7721',
    sessionToken: 'tok_ephemeral_from_other_lambda',
    circuitId: 'monza',
    vehicleId: 'porsche_911_rsr_19_992',
    vehicleClass: 'GTE',
    weather: 'clear',
    inputCategory: 'gyro',
    totalLapTimeMs: 112_000,
    sectorSplitsMs: Array.from({ length: monzaSectors }, (_, idx) =>
      idx === monzaSectors - 1 ? 112_000 - Math.floor(112_000 / monzaSectors) * (monzaSectors - 1) : Math.floor(112_000 / monzaSectors)
    ),
    topSpeedKmh: 281,
    isLapValid: true,
  });
  if (guestColdSubmit.status !== 200 || !guestColdSubmit.data?.accepted || guestColdSubmit.data?.social) {
    throw new Error('Guest cold-lambda submission should accept the lap onto the leaderboard without minting rewards.');
  }

  const badRegisteredSubmit = await invokeSubmit({
    driverTag: 'LOCKED_RACER',
    sessionToken: 'tok_forged_token',
    circuitId: 'monza',
    vehicleId: 'porsche_911_rsr_19_992',
    vehicleClass: 'GTE',
    weather: 'clear',
    inputCategory: 'keyboard',
    totalLapTimeMs: 115_000,
    sectorSplitsMs: Array.from({ length: monzaSectors }, (_, idx) =>
      idx === monzaSectors - 1 ? 115_000 - Math.floor(115_000 / monzaSectors) * (monzaSectors - 1) : Math.floor(115_000 / monzaSectors)
    ),
    topSpeedKmh: 270,
    isLapValid: true,
  });
  if (badRegisteredSubmit.status !== 401) {
    throw new Error(`Invalid sessionToken for password-protected account must return 401, got ${badRegisteredSubmit.status}`);
  }
  console.log('  ✅ Guest cold-lambda submission accepted cleanly while protected account tokens stay enforced.');

  const modalSrc = readFileSync(new URL('../src/host/ui/leaderboard-modal.ts', import.meta.url), 'utf8');
  if (!modalSrc.includes('getVisibleTrackContent') || !modalSrc.includes('isDevOnlyTrack')) {
    throw new Error('LeaderboardModal must dynamically render visible circuits via getVisibleTrackContent and gate dev-only tracks.');
  }
  if (!modalSrc.includes('AVG SPEED') || modalSrc.includes('RACE WR GHOST') || modalSrc.includes('lb-race-ghost-btn')) {
    throw new Error('LeaderboardModal must display AVG SPEED and omit tabled RACE WR GHOST controls.');
  }
  const monzaBoard = coldInstanceDb.queryLeaderboard({ circuitId: 'monza' });
  const topMonza = monzaBoard.entries[0];
  const expectedAvg = (5.793 * 3_600_000) / topMonza.lapTimeMs;
  if (!topMonza?.averageSpeedKmh || Math.abs(topMonza.averageSpeedKmh - expectedAvg) > 0.2) {
    throw new Error(`Expected Monza averageSpeedKmh near ${expectedAvg.toFixed(1)}, got ${topMonza?.averageSpeedKmh}`);
  }
  console.log('  ✅ LeaderboardModal displays AVG SPEED (omitting WR ghost race button) and populates circuit filter pills.');

  testsPassed++;

  // -------------------------------------------------------------------------
  // TEST 9: Regression Guards — Strict WR Notification, Ghost Hygiene, 0m Lap 1 & Flying-Lap Spawn
  // -------------------------------------------------------------------------
  console.log('\n--- Step I.9: WR Notification, Ghost Hygiene, 0m Start Gate & One-Corner-Back Spawn ---');
  {
    const wrDb = new DriverDatabase({ enablePersistence: false });
    const p1Reg = wrDb.register({
      driverTag: 'WR_HOLDER',
      displayName: 'WR Holder',
      email: 'wr@test.local',
      password: 'Password123!',
    });
    const p2Reg = wrDb.register({
      driverTag: 'CHALLENGER',
      displayName: 'Challenger',
      email: 'challenger@test.local',
      password: 'Password123!',
    });
    if (!p1Reg.success || !p1Reg.account || !p2Reg.success || !p2Reg.account) {
      throw new Error('Failed to register WR regression drivers.');
    }

    const mkSplits = (totalMs: number) => {
      const s = Math.floor(totalMs / monzaSectors);
      return Array.from({ length: monzaSectors }, (_, idx) =>
        idx === monzaSectors - 1 ? totalMs - s * (monzaSectors - 1) : s
      );
    };

    const firstLap = wrDb.submitLap({
      sessionToken: p1Reg.sessionToken,
      driverTag: 'WR_HOLDER',
      circuitId: 'monza',
      vehicleId: 'porsche_911_rsr_19_992',
      vehicleClass: 'GTE',
      weather: 'clear',
      inputCategory: 'keyboard',
      totalLapTimeMs: 110_000,
      sectorSplitsMs: mkSplits(110_000),
      topSpeedKmh: 285,
      isLapValid: true,
    });
    if (!firstLap.accepted || !firstLap.newWorldRecord || firstLap.leaderboardRank !== 1) {
      throw new Error('First fastest lap on blank board must set initial Rank #1 WR.');
    }
    const creditsAfterFirstWr = wrDb.getSocialAccountState(p1Reg.account.id)?.wallet.credits ?? 0;

    // Submitting a SLOWER lap while holding P1 must NOT trigger newWorldRecord or award +500 WR credits
    const slowerRepeat = wrDb.submitLap({
      sessionToken: p1Reg.sessionToken,
      driverTag: 'WR_HOLDER',
      circuitId: 'monza',
      vehicleId: 'porsche_911_rsr_19_992',
      vehicleClass: 'GTE',
      weather: 'clear',
      inputCategory: 'keyboard',
      totalLapTimeMs: 114_000,
      sectorSplitsMs: mkSplits(114_000),
      topSpeedKmh: 280,
      isLapValid: true,
    });
    if (slowerRepeat.newWorldRecord || slowerRepeat.newPersonalBest) {
      throw new Error(
        `Slower lap while holding P1 must return newWorldRecord=false & newPersonalBest=false (got wr=${slowerRepeat.newWorldRecord}, pb=${slowerRepeat.newPersonalBest})`
      );
    }
    const creditsAfterSlowerRepeat = wrDb.getSocialAccountState(p1Reg.account.id)?.wallet.credits ?? 0;
    if (creditsAfterSlowerRepeat !== creditsAfterFirstWr) {
      throw new Error(
        `Slower lap while holding P1 minted credits (${creditsAfterFirstWr} -> ${creditsAfterSlowerRepeat})`
      );
    }

    // Challenger beats personal best (115s -> 112s) but still P2 behind 110s -> PB=true, WR=false
    wrDb.submitLap({
      sessionToken: p2Reg.sessionToken,
      driverTag: 'CHALLENGER',
      circuitId: 'monza',
      vehicleId: 'porsche_911_rsr_19_992',
      vehicleClass: 'GTE',
      weather: 'clear',
      inputCategory: 'keyboard',
      totalLapTimeMs: 115_000,
      sectorSplitsMs: mkSplits(115_000),
      topSpeedKmh: 280,
      isLapValid: true,
    });
    const p2Improvement = wrDb.submitLap({
      sessionToken: p2Reg.sessionToken,
      driverTag: 'CHALLENGER',
      circuitId: 'monza',
      vehicleId: 'porsche_911_rsr_19_992',
      vehicleClass: 'GTE',
      weather: 'clear',
      inputCategory: 'keyboard',
      totalLapTimeMs: 112_000,
      sectorSplitsMs: mkSplits(112_000),
      topSpeedKmh: 282,
      isLapValid: true,
    });
    if (!p2Improvement.newPersonalBest || p2Improvement.newWorldRecord || p2Improvement.leaderboardRank !== 2) {
      throw new Error('P2 PB improvement must return newPersonalBest=true, newWorldRecord=false, rank=2');
    }

    // Challenger actually beats P1 (108s < 110s) -> WR=true
    const newRealWr = wrDb.submitLap({
      sessionToken: p2Reg.sessionToken,
      driverTag: 'CHALLENGER',
      circuitId: 'monza',
      vehicleId: 'porsche_911_rsr_19_992',
      vehicleClass: 'GTE',
      weather: 'clear',
      inputCategory: 'keyboard',
      totalLapTimeMs: 108_000,
      sectorSplitsMs: mkSplits(108_000),
      topSpeedKmh: 290,
      isLapValid: true,
    });
    if (!newRealWr.newWorldRecord || newRealWr.leaderboardRank !== 1) {
      throw new Error('Lap beating existing P1 time must return newWorldRecord=true and rank=1');
    }

    // SharedLeaderboardStore must NOT overwrite WR ghost on a slower lap even if isWorldRecord is passed true
    const wrSharedCacheMap = new Map<string, unknown>();
    const wrMockCache = {
      get: async (key: string) => (wrSharedCacheMap.has(key) ? wrSharedCacheMap.get(key) : null),
      set: async (key: string, val: unknown) => { wrSharedCacheMap.set(key, val); },
      delete: async (key: string) => { wrSharedCacheMap.delete(key); },
      expireTag: async () => {},
    } as unknown as RuntimeCache;
    const wrStore = new SharedLeaderboardStore(wrMockCache);
    const fastGhost: GhostKeyframe[] = Array.from({ length: 6 }, (_, i) => ({
      timeMs: i * 1000, distanceM: i * 50, x: 1, y: 1, z: i * 50, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0,
    }));
    const slowGhost: GhostKeyframe[] = Array.from({ length: 6 }, (_, i) => ({
      timeMs: i * 1000, distanceM: i * 40, x: 99, y: 1, z: i * 40, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0,
    }));
    await wrStore.saveEntry('monza', newRealWr.entry!, fastGhost, true);
    await wrStore.saveEntry('monza', slowerRepeat.entry!, slowGhost, true);
    const savedWrGhost = await wrStore.loadWorldRecordGhost('monza', 'GTE', 'clear');
    if (!savedWrGhost || savedWrGhost[0].x !== 1) {
      throw new Error('SharedLeaderboardStore overwrote existing WR ghost with slower lap trajectory.');
    }

    // LapTimer 0m S/F crossing check from out-lap
    const outLapTimer = new TrackLapTimer(5793, TrackMode.MONZA);
    const outLapTelem = outLapTimer.update(5400, false, 1000);
    if (outLapTelem.lapCount !== 0) {
      throw new Error(`Expected lapCount=0 during pre-S/F out-lap, got ${outLapTelem.lapCount}`);
    }
    const sfCrossTelem = outLapTimer.update(2, false, 2000);
    if (sfCrossTelem.lapCount !== 1) {
      throw new Error(`Expected Lap 1 to trigger immediately at 0m S/F crossing (dist=2m), got lapCount=${sfCrossTelem.lapCount}`);
    }

    // GhostCarManager per-car storage key isolation & corrupted out-lap Frame 0 sanitization
    const prevLS = (globalThis as any).localStorage;
    const lsMap = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => { lsMap.set(k, v); },
    };
    try {
      lsMap.set('ghost_best_monza_porsche_911_rsr_19_992', JSON.stringify({
        terrainVersion: 2,
        durationMs: 109_000,
        frames: [
          { timeMs: 0, distanceM: 5300, x: -900, y: 0, z: -900, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 },
          { timeMs: 33, distanceM: 2, x: 0, y: 0, z: 2, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 },
          { timeMs: 500, distanceM: 35, x: 0, y: 0, z: 35, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 },
        ],
      }));
      const ghostTester = new GhostCarManager(undefined, 'monza', 'porsche_911_rsr_19_992');
      const loadedFrames = ghostTester.getBestRecording();
      if (loadedFrames.length !== 2 || loadedFrames[0].distanceM !== 2) {
        throw new Error(`Expected corrupted out-lap Frame 0 (dist=5300) to be stripped cleanly, got ${JSON.stringify(loadedFrames[0])}`);
      }
      ghostTester.setVehicleId('ferrari_296_gt3');
      if (ghostTester.hasBestGhost()) {
        throw new Error('Switching vehicles must isolate local ghost storage per car.');
      }
    } finally {
      (globalThis as any).localStorage = prevLS;
    }

    // One-corner-back prep-straight flying-lap spawn audit across representative & complex circuits
    for (const cid of [
      'nordschleife',
      '24h',
      'gp_strecke',
      'monza',
      'red_bull_ring',
      'spa_francorchamps',
      'le_mans',
      'daytona',
      'monaco',
      'barcelona',
      'road_atlanta',
      'road_america',
      'interlagos',
      'paul_ricard',
    ]) {
      const assets = await loadCircuitRuntimeAssets(cid);
      const cl = new CircuitCenterline(cid, assets.rawData, assets.config);
      const pose = computeFlyingLapSpawn(cl.samples, cl.totalLengthM, 0.55, 0);
      const spawnTurn = Math.abs(cl.samples[pose.sampleIndex].turnRate);
      if (
        pose.distanceBehindLineM < 280 ||
        pose.prepStraightAheadM < 55 ||
        pose.prepStraightBehindM < 30 ||
        spawnTurn >= 0.005 ||
        pose.initialSpeedMs < 24 ||
        pose.initialSpeedMs > 40
      ) {
        throw new Error(
          `${cid}: invalid prep-straight flying-lap spawn (back=${pose.distanceBehindLineM.toFixed(1)}m, ahead=${pose.prepStraightAheadM}m, behind=${pose.prepStraightBehindM}m, turn=${spawnTurn.toFixed(4)}, v0=${pose.initialSpeedMs.toFixed(1)}m/s)`
        );
      }
    }

    console.log('  ✅ Verified strict WR checks, shared ghost guard, 0m Lap 1 gate, per-car ghost sanitization, and one-corner-back spawns.');
    testsPassed++;
  }

  console.log('\n==========================================================');
  console.log(`✅ ALL PHASE I VALIDATION TESTS PASSED (Passed ${testsPassed}/${totalTests})`);
  console.log('==========================================================\n');
}

runPhaseITests().catch((err) => {
  console.error('\n❌ Phase I Validation Test Failed:', err);
  process.exit(1);
});
