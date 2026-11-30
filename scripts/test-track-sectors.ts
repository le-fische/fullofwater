import { strict as assert } from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { TrackMode } from '../src/common/types';
import {
  SECTOR_LAYOUT_VERSION,
  getTrackSectorDefinitions,
  getTrackSectorLayout,
} from '../src/common/track-sectors';
import { CIRCUIT_HOMOLOGATION } from '../src/common/auth/driver-types';
import { TrackLapTimer } from '../src/host/streaming/lap-timer';
import { DriverDatabase } from '../src/server/db/driver-database';

function proportionalSplits(trackMode: TrackMode, totalMs: number): number[] {
  const definitions = getTrackSectorDefinitions(trackMode);
  const totalDistance = definitions.reduce(
    (sum, sector) => sum + sector.endDistanceM - sector.startDistanceM,
    0
  );
  return definitions.map(
    (sector) => (totalMs * (sector.endDistanceM - sector.startDistanceM)) / totalDistance
  );
}

function runValidation(): void {
  console.log('\n==========================================================');
  console.log('VALIDATION: CIRCUIT-SPECIFIC SECTOR TIMING');
  console.log('==========================================================\n');

  const expectedCounts: Array<[TrackMode, number]> = [
    [TrackMode.NORDSCHLEIFE, 9],
    [TrackMode.NURBURGRING_24H, 9],
    [TrackMode.GP_STRECKE, 3],
    [TrackMode.PROVING_GROUND, 0],
  ];

  for (const [trackMode, expectedCount] of expectedCounts) {
    const layout = getTrackSectorLayout(trackMode);
    const definitions = getTrackSectorDefinitions(trackMode);
    assert.equal(definitions.length, expectedCount, `${trackMode} sector count`);
    assert.equal(CIRCUIT_HOMOLOGATION[trackMode].sectorCount, expectedCount, `${trackMode} homologation count`);

    if (definitions.length > 0) {
      assert.equal(definitions[0].startDistanceM, 0, `${trackMode} starts at the start line`);
      assert.equal(definitions[definitions.length - 1].endDistanceM, layout.totalLengthM, `${trackMode} ends at the finish line`);
      for (let i = 0; i < definitions.length; i++) {
        const sector = definitions[i];
        assert.equal(sector.index, i, `${trackMode} sector indices are ordered`);
        assert.ok(sector.name.length > 0, `${trackMode} sector ${i + 1} has a name`);
        assert.ok(sector.endDistanceM > sector.startDistanceM, `${trackMode} sector ${i + 1} has positive length`);
        if (i > 0) {
          assert.equal(sector.startDistanceM, definitions[i - 1].endDistanceM, `${trackMode} sectors are contiguous`);
        }
      }
    }
  }
  console.log('  ✅ Shared sector layouts define 9 / 9 / 3 / 0 sectors with contiguous measured checkpoints.');

  const timerCases: Array<[TrackMode, number]> = [
    [TrackMode.NORDSCHLEIFE, 400000],
    [TrackMode.NURBURGRING_24H, 480000],
    [TrackMode.GP_STRECKE, 120000],
  ];

  for (const [trackMode, lapTimeMs] of timerCases) {
    const definitions = getTrackSectorDefinitions(trackMode);
    const totalLengthM = getTrackSectorLayout(trackMode).totalLengthM;
    const timer = new TrackLapTimer(totalLengthM, trackMode);
    timer.seedReferenceBestLap(lapTimeMs);

    const firstSectorReferenceMs = proportionalSplits(trackMode, lapTimeMs)[0];
    timer.update(20, false, 1000);
    const firstSector = timer.update(
      definitions[0].endDistanceM + 1,
      false,
      1000 + firstSectorReferenceMs * 0.9
    );

    assert.equal(firstSector.sectorSplits.length, definitions.length, `${trackMode} telemetry sector count`);
    assert.equal(firstSector.currentSectorIndex, 1, `${trackMode} advances at its first measured checkpoint`);
    assert.ok(firstSector.sectorSplits[0].currentMs! > 0, `${trackMode} records the first split`);
    assert.equal(firstSector.sectorSplits[0].status, 'purple', `${trackMode} colors a faster reference split purple`);
    assert.ok(firstSector.sectorSplits[0].sectorName.startsWith('S1 · '), `${trackMode} exposes a named sector`);

    timer.update(totalLengthM * 0.6, false, 1000 + lapTimeMs * 0.5);
    timer.update(totalLengthM - 10, false, 1000 + lapTimeMs * 0.95);
    const completed = timer.update(20, false, 1000 + lapTimeMs);

    assert.equal(completed.completedLapCount, 1, `${trackMode} completes a lap`);
    assert.equal(completed.lastCompletedLap?.sectorTimesMs.length, definitions.length, `${trackMode} completes every sector`);
    assert.ok(
      completed.lastCompletedLap!.sectorTimesMs.every((value) => value !== null && value > 0),
      `${trackMode} has no missing sector times`
    );
    const sectorSum = completed.lastCompletedLap!.sectorTimesMs.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    assert.ok(Math.abs(sectorSum - completed.lastCompletedLap!.timeMs) < 5, `${trackMode} sector times sum to the lap time`);
  }
  console.log('  ✅ Nordschleife, 24h, and GP timers advance and complete using their own checkpoints.');

  const provingGroundTimer = new TrackLapTimer(6000, TrackMode.PROVING_GROUND);
  const provingGroundTelemetry = provingGroundTimer.update(100, false, 1000);
  assert.equal(provingGroundTelemetry.sectorSplits.length, 0, 'Proving Ground exposes no lap sectors');
  assert.equal(provingGroundTelemetry.lapCount, 0, 'Proving Ground does not start lap timing');
  console.log('  ✅ Proving Ground explicitly disables lap sectors instead of showing Nordschleife cells.');

  const database = new DriverDatabase();
  const registration = database.register(
    { driverTag: 'SECTOR_TEST', email: '', displayName: 'Sector Test', countryCode: 'DE' },
    true
  );
  assert.ok(registration.account, 'guest driver registered for anti-cheat validation');

  const baseSubmission = {
    driverTag: 'SECTOR_TEST',
    vehicleId: 'porsche_911_rsr_19',
    vehicleClass: 'GTE',
    weather: 'clear',
    inputCategory: 'keyboard' as const,
    topSpeedKmh: 240,
    isLapValid: true,
  };

  for (const [trackMode, lapTimeMs] of timerCases) {
    const result = database.submitLap({
      ...baseSubmission,
      circuitId: trackMode,
      totalLapTimeMs: lapTimeMs,
      sectorSplitsMs: proportionalSplits(trackMode, lapTimeMs),
    });
    assert.equal(result.accepted, true, `${trackMode} accepts its exact sector count`);
    assert.equal(result.entry?.sectorLayoutVersion, SECTOR_LAYOUT_VERSION, `${trackMode} stores the current sector layout version`);
  }

  const wrongCount = database.submitLap({
    ...baseSubmission,
    circuitId: TrackMode.GP_STRECKE,
    totalLapTimeMs: 120000,
    sectorSplitsMs: new Array(9).fill(120000 / 9),
  });
  assert.equal(wrongCount.accepted, false, 'GP-Strecke rejects nine Nordschleife sectors');

  const nonPositiveSector = database.submitLap({
    ...baseSubmission,
    circuitId: TrackMode.GP_STRECKE,
    totalLapTimeMs: 120000,
    sectorSplitsMs: [0, 60000, 60000],
  });
  assert.equal(nonPositiveSector.accepted, false, 'Server rejects non-positive sector times');

  const provingGroundSubmission = database.submitLap({
    ...baseSubmission,
    circuitId: TrackMode.PROVING_GROUND,
    totalLapTimeMs: 60000,
    sectorSplitsMs: [20000, 20000, 20000],
  });
  assert.equal(provingGroundSubmission.accepted, false, 'Proving Ground rejects timed lap submissions');
  console.log('  ✅ Server anti-cheat enforces each circuit’s exact positive sector count.');

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullofwater-sector-migration-'));
  const persistPath = path.join(tempDir, 'driver-database.json');
  try {
    fs.writeFileSync(
      persistPath,
      JSON.stringify({
        version: 1,
        users: [],
        passwords: [],
        sessions: [],
        profiles: [],
        stats: [],
        personalRecords: [
          [
            'legacy-user',
            [
              {
                circuitId: 'gp_strecke',
                vehicleId: 'porsche_911_rsr_19',
                weather: 'clear',
                bestLapTimeMs: 120000,
                sectorSplitsMs: new Array(9).fill(120000 / 9),
                topSpeedKmh: 240,
                achievedAt: Date.now(),
              },
            ],
          ],
        ],
        leaderboards: [],
        authorizedShortTags: [],
      })
    );

    const migratedDatabase = new DriverDatabase({ enablePersistence: true, persistPath });
    const migrated = migratedDatabase.getAccountBySession('invalid');
    assert.equal(migrated.success, false, 'migration database loads without requiring a session');
    const persisted = JSON.parse(fs.readFileSync(persistPath, 'utf-8'));
    const legacyRecord = persisted.personalRecords[0][1][0];
    assert.equal(persisted.version, 2, 'database schema migrates to version 2');
    assert.deepEqual(legacyRecord.sectorSplitsMs, [], 'legacy wrong-count splits are cleared');
    assert.equal(legacyRecord.sectorLayoutVersion, SECTOR_LAYOUT_VERSION, 'legacy record receives the current layout version');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
  console.log('  ✅ Persisted v1 leaderboard data migrates without presenting invalid sector splits.');

  console.log('\n==========================================================');
  console.log('✅ ALL CIRCUIT-SPECIFIC SECTOR TESTS PASSED');
  console.log('==========================================================\n');
}

try {
  runValidation();
} catch (error) {
  console.error('❌ Sector validation failed:', error);
  process.exit(1);
}
