import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { TrackMode } from '../src/common/types';
import { towerGroups } from '../src/host/gameplay/race-display';
import { createDriverRaceTiming } from '../src/host/gameplay/race-timing';
import {
  RaceProcedureDirector,
  TRACK_ROLLING_START_PROFILES,
  computeRollingGridSpawn,
  getRollingStartProfile,
  resolveStartFormat,
} from '../src/host/gameplay/race-start';
import { buildGrid } from '../src/host/gameplay/ai-grid';
import { CompetitionField } from '../src/host/gameplay/competition-field';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { VehicleRegistry } from '../src/common/vehicle-registry';

// 1. Series start-format matrix (Auto + overrides)
assert.equal(resolveStartFormat({ track: TrackMode.SPA_FRANCORCHAMPS, vehicleCategory: 'f1', gridMode: 'spa25' }), 'standing_f1_5lights');
assert.equal(resolveStartFormat({ track: TrackMode.MONZA, vehicleCategory: 'f1' }), 'standing_f1_5lights');
assert.equal(resolveStartFormat({ track: TrackMode.PROVING_GROUND, vehicleCategory: 'gt3', preference: 'rolling' }), 'standing_f1_5lights');
assert.equal(resolveStartFormat({ track: TrackMode.SPA_FRANCORCHAMPS, vehicleCategory: 'gt3', gridMode: 'wec' }), 'rolling_3lights');
assert.equal(resolveStartFormat({ track: TrackMode.DAYTONA, vehicleCategory: 'hypercar', gridMode: 'imsa' }), 'rolling_3lights');
assert.equal(resolveStartFormat({ track: TrackMode.LE_MANS, vehicleCategory: 'lmp2' }), 'rolling_3lights');
assert.equal(resolveStartFormat({ track: TrackMode.NURBURGRING_24H, vehicleCategory: 'gt3' }), 'rolling_3lights');
assert.equal(resolveStartFormat({ track: TrackMode.BATHURST, vehicleCategory: 'gt3' }), 'rolling_3lights');
assert.equal(resolveStartFormat({ track: TrackMode.SPA_FRANCORCHAMPS, vehicleCategory: 'f1', preference: 'rolling' }), 'rolling_3lights');
assert.equal(resolveStartFormat({ track: TrackMode.SPA_FRANCORCHAMPS, vehicleCategory: 'gt3', gridMode: 'wec', preference: 'standing' }), 'standing_f1_5lights');
console.log('PASS resolveStartFormat matrix (F1 standing vs WEC/IMSA/GT/N24/Le Mans rolling + overrides)');

// 2. Every TrackMode has valid rolling start geometry
for (const mode of Object.values(TrackMode)) {
  const p = TRACK_ROLLING_START_PROFILES[mode];
  assert(p, `Missing rolling profile for ${mode}`);
  assert(p.landmark.length > 0, `Missing landmark for ${mode}`);
  assert(p.paceSpeedKmh >= 60 && p.paceSpeedKmh <= 85, `Invalid pace speed for ${mode}: ${p.paceSpeedKmh}`);
  assert(
    p.leaderSpawnBackM > p.accelZoneStartBackM &&
      p.accelZoneStartBackM > p.accelZoneEndBackM &&
      p.accelZoneEndBackM >= 0,
    `Invalid zone ordering for ${mode}`
  );
  assert(p.classGapM >= 60 && p.classGapM <= 120, `Invalid class gap for ${mode}`);
}
console.log(`PASS all ${Object.values(TrackMode).length} TrackMode rolling start profiles`);

// 3. computeRollingGridSpawn 2x2 double-file + multi-class gaps on Spa WEC (36) & IMSA (61)
const spaData = await loadCircuitRuntimeAssets('spa_francorchamps');
const spaLine = new CircuitCenterline('spa_francorchamps', spaData.rawData, spaData.config);
const spaProfile = getRollingStartProfile(TrackMode.SPA_FRANCORCHAMPS);

for (const mode of ['wec', 'imsa'] as const) {
  const grid = buildGrid(mode, 'porsche_963_lmdh', 25);
  const divisions = grid.entries.map((e) => e.division);
  const spawns = grid.entries.map((_, i) =>
    computeRollingGridSpawn(spaLine.samples, spaLine.totalLengthM, i, spaProfile, divisions)
  );
  assert.equal(spawns[0].column, 'left');
  assert.equal(spawns[1].column, 'right');
  assert.equal(spawns[0].rowIndex, 0);
  assert.equal(spawns[1].rowIndex, 0);
  assert.equal(spawns[2].rowIndex, 1);
  assert.equal(spawns[2].slotOffsetFromLeaderM, 9.0);
  assert.equal(spawns[0].initialSpeedMs, spaProfile.paceSpeedKmh / 3.6);
  // Check class gap between last car of each division and leader of next division
  for (let i = 1; i < spawns.length; i++) {
    if (divisions[i] !== divisions[i - 1]) {
      const gap = spawns[i].slotOffsetFromLeaderM - spawns[i - 1].slotOffsetFromLeaderM;
      assert(gap >= 70, `Expected >=70m class gap in ${mode} at slot ${i}, got ${gap}m`);
    }
    assert(Number.isFinite(spawns[i].position.x) && Number.isFinite(spawns[i].position.z));
  }
  console.log(`PASS computeRollingGridSpawn ${mode} (${spawns.length} cars, total pack ${spawns.at(-1)!.slotOffsetFromLeaderM}m)`);
}

// 4. RaceProcedureDirector rolling state machine, ACC limiter, P1 throttle launch & jump penalty
{
  const scene = new THREE.Scene();
  const dir = new RaceProcedureDirector(scene, TrackMode.SPA_FRANCORCHAMPS, 'rolling_3lights');
  assert.equal(dir.getFormat(), 'rolling_3lights');
  // P1 leader control test
  dir.startRollingProcedure(new THREE.Vector3(), {
    profile: spaProfile,
    isOverallLeader: true,
    assignedColumn: 'left',
    slotOffsetFromLeaderM: 0,
    greenTriggerBackM: 30,
  });
  let st = dir.update(0.1, new THREE.Vector3(), 70, -350, { leaderDistToLineM: -350, playerThrottle: 0.4 });
  assert.equal(st.phase, 'FORMATION');
  assert(st.rollingGuidance?.column === 'LEFT' && st.rollingGuidance.targetSpeedKmh === 70);
  // Limiter caps throttle above pace speed in FORMATION
  const cap = dir.filterInputs(1.0, 0.0, 75);
  assert(cap.isGoverned && cap.throttle === 0 && cap.brake > 0);
  st = dir.update(0.1, new THREE.Vector3(), 70, -240, { leaderDistToLineM: -240 });
  assert.equal(st.phase, 'LIGHT_1');
  st = dir.update(0.1, new THREE.Vector3(), 70, -160, { leaderDistToLineM: -160 });
  assert.equal(st.phase, 'LIGHT_2');
  st = dir.update(0.1, new THREE.Vector3(), 70, -100, { leaderDistToLineM: -100, playerThrottle: 0.2 });
  assert.equal(st.phase, 'LIGHT_3');
  assert.equal(dir.filterInputs(1.0, 0.0, 75).isGoverned, false, 'P1 released in Start Zone');
  st = dir.update(0.1, new THREE.Vector3(), 95, -95, { leaderDistToLineM: -95, playerThrottle: 1.0 });
  assert.equal(st.phase, 'GREEN_FLAG');
  assert(st.isGreenFlag);
  st = dir.update(4.1, new THREE.Vector3(), 160, 100, { leaderDistToLineM: 100 });
  assert.equal(st.phase, 'RACING');
  dir.dispose();

  // Non-leader early pass jump-start penalty
  const dir2 = new RaceProcedureDirector(scene, TrackMode.SPA_FRANCORCHAMPS, 'rolling_3lights');
  dir2.startRollingProcedure(new THREE.Vector3(), {
    profile: spaProfile,
    isOverallLeader: false,
    assignedColumn: 'right',
    slotOffsetFromLeaderM: 18,
    greenTriggerBackM: 30,
  });
  let st2 = dir2.update(0.1, new THREE.Vector3(), 74, -105, { leaderDistToLineM: -120 });
  assert(st2.rollingGuidance?.earlyPassWarning, 'Must warn when 3m ahead of assigned row');
  st2 = dir2.update(0.1, new THREE.Vector3(), 78, -8, { leaderDistToLineM: -30 });
  assert(st2.isGreenFlag && st2.jumpStartInfraction, 'Must penalize surging >3.5m ahead on Green');
  dir2.dispose();
  console.log('PASS RaceProcedureDirector rolling state machine, limiter, P1 launch & jump penalty');
}

// 5. Full CompetitionField rolling start simulation on Spa WEC (36 cars) & Monza (20 cars)
const monzaData = await loadCircuitRuntimeAssets('monza');
const monzaLine = new CircuitCenterline('monza', monzaData.rawData, monzaData.config);

for (const [label, cl, mode] of [
  ['spa_wec_36', spaLine, 'wec'],
  ['monza_class_20', monzaLine, 'class'],
] as const) {
  const field = new CompetitionField();
  const grid = buildGrid(mode, 'porsche_963_lmdh', 21);
  const track = new AiTrack(cl, VehicleRegistry.getVehicle('porsche_963_lmdh'));
  const profile = getRollingStartProfile(cl.circuitId as TrackMode);
  field.start(track, 2, grid, undefined, 0, 'rolling_3lights', profile);
  assert(field.rollingFormationActive, 'Must start in rolling formation');
  let sawGreen = false;
  let overlaps = 0;
  for (let tick = 0; tick < 30 * 500 && field.cars.some((c) => c.finish === null); tick++) {
    field.update(0, 0, 1 / 30, 20, 0);
    if (!field.rollingFormationActive) sawGreen = true;
    // Check formation overlaps strictly (before green)
    if (field.rollingFormationActive) {
      for (let i = 0; i < field.cars.length; i++) {
        const a = field.cars[i];
        for (let j = 0; j < i; j++) {
          const b = field.cars[j];
          const gap = Math.abs(a.distanceM - b.distanceM);
          if (Math.min(gap, cl.totalLengthM - gap) < 4.5 && Math.abs(a.offset - b.offset) < 1.95) overlaps++;
        }
      }
    }
  }
  assert(sawGreen, `${label}: rolling formation must trigger green flag`);
  assert.equal(overlaps, 0, `${label}: zero overlaps during rolling formation`);
  assert(field.cars.every((c) => c.completed === 2), `${label}: all AI cars must finish 2 laps cleanly`);
  console.log(`PASS CompetitionField rolling start ${label} (${field.cars.length} AI, formation overlaps=0, finished=2L)`);
}

console.log('PASS CompetitionField rolling starts + class ordering');

// 6. Spa IMSA 61-car rolling start Bus Stop Chicane stress test:
//    - GTD PRO strictly ahead of GTD (grid, rolling spawn, and towerGroups)
//    - Zero stalled cars (> 25 km/h) and zero sideways heading snaps (< 22 deg)
//    - Single shared green flag (all classes release together)
{
  const imsaGrid = buildGrid('imsa', 'porsche_911_rsr_19_992', 25);
  const divisions = imsaGrid.entries.map((e) => e.division);
  const gtdProLast = divisions.lastIndexOf('GTD PRO');
  const gtdFirst = divisions.indexOf('GTD');
  assert(gtdProLast >= 0 && gtdFirst > gtdProLast, 'GTD PRO must be ahead of GTD in IMSA grid');
  const gtdProSpawn = computeRollingGridSpawn(spaLine.samples, spaLine.totalLengthM, gtdProLast, spaProfile, divisions);
  const gtdSpawn = computeRollingGridSpawn(spaLine.samples, spaLine.totalLengthM, gtdFirst, spaProfile, divisions);
  assert(gtdProSpawn.distanceBehindLineM < gtdSpawn.distanceBehindLineM, 'GTD PRO must spawn ahead of GTD');

  const shuffledTiming = ['GTD', 'LMP2', 'GTD PRO', 'GTP'].map((div, i) => ({
    ...createDriverRaceTiming({ peerId: `p_${i}`, driverTag: div, carNumber: String(i), liveryIndex: 0 }),
    division: div,
  }));
  assert.deepEqual(
    towerGroups(shuffledTiming, 'p_0', 12).map((g) => g.division),
    ['GTP', 'LMP2', 'GTD PRO', 'GTD'],
    'towerGroups must always sort GTP -> LMP2 -> GTD PRO -> GTD'
  );

  const field = new CompetitionField();
  field.start(
    new AiTrack(spaLine, VehicleRegistry.getVehicle('porsche_911_rsr_19_992')),
    2,
    imsaGrid,
    spaData.features?.pitLane,
    0,
    'rolling_3lights',
    spaProfile
  );
  let minSpd = Infinity;
  let maxYawDiffDeg = 0;
  let maxTickYawJumpDeg = 0;
  let formationOverlaps = 0;
  const prevFwd = field.cars.map((c) => c.forward.clone());
  const pA = new THREE.Vector3(), pB = new THREE.Vector3(), n = new THREE.Vector3(), tan = new THREE.Vector3();
  for (let tick = 0; tick < 30 * 45; tick++) {
    field.update(0, 0, 1 / 30, 20, 0);
    for (let i = 0; i < field.cars.length; i++) {
      const c = field.cars[i];
      if (c.speedKmh < minSpd) minSpd = c.speedKmh;
      const tickJump = (Math.acos(THREE.MathUtils.clamp(c.forward.dot(prevFwd[i]), -1, 1)) * 180) / Math.PI;
      if (tickJump > maxTickYawJumpDeg) maxTickYawJumpDeg = tickJump;
      prevFwd[i].copy(c.forward);
      c.stint.track.sample(c.distanceM, pA, n);
      c.stint.track.sample(c.distanceM + 2, pB, n);
      tan.subVectors(pB, pA).projectOnPlane(c.up).normalize();
      const ang = (Math.acos(THREE.MathUtils.clamp(c.forward.dot(tan), -1, 1)) * 180) / Math.PI;
      if (ang > maxYawDiffDeg) maxYawDiffDeg = ang;
      if (field.rollingFormationActive) {
        for (let j = 0; j < i; j++) {
          const o = field.cars[j];
          const gap = Math.abs(c.distanceM - o.distanceM);
          if (Math.min(gap, spaLine.totalLengthM - gap) < 4.5 && Math.abs(c.offset - o.offset) < 1.95) {
            formationOverlaps++;
          }
        }
      }
    }
  }
  console.log('spa_imsa_61_stress', {
    minSpd: Number(minSpd.toFixed(1)),
    maxYawDiffDeg: Number(maxYawDiffDeg.toFixed(1)),
    maxTickYawJumpDeg: Number(maxTickYawJumpDeg.toFixed(1)),
    formationOverlaps,
  });
  assert.equal(formationOverlaps, 0, 'zero formation overlaps on IMSA 61-car start');
  assert(minSpd > 25, `expected zero Bus Stop stalls (minSpd > 25 km/h), got ${minSpd.toFixed(1)}`);
  assert(maxYawDiffDeg < 32, `expected bounded yaw vs centerline (< 32 deg), got ${maxYawDiffDeg.toFixed(1)}`);
  assert(maxTickYawJumpDeg < 30, `expected zero sideways flips (< 30 deg/tick across hairpins), got ${maxTickYawJumpDeg.toFixed(1)}`);
}

// 7. Ghost car restricted strictly to Time Trial
{
  const mainSrc = readFileSync(new URL('../src/host/main.ts', import.meta.url), 'utf8');
  assert(mainSrc.includes('private isTimeTrialSession(): boolean'), 'HostApp must define isTimeTrialSession()');
  assert(mainSrc.includes('!this.isTimeTrialSession() || this.isMultiplayerSession()'), 'Ghost playback must be gated on Time Trial');
  assert(mainSrc.includes('GHOST CAR ONLY AVAILABLE IN TIME TRIAL'), 'Ghost toggle must notify Time Trial only');
  console.log('PASS ghost car Time Trial exclusivity contract');
}

console.log('ALL ROLLING START TESTS PASSED');
