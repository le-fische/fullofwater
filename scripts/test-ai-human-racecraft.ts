import RAPIER from '@dimforge/rapier3d-compat';
import { buildModularPitComplex } from '../src/host/render/modular-trackside-assets';
import * as THREE from 'three';
import assert from 'node:assert/strict';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CompetitionField, RaceFlagStatus } from '../src/host/gameplay/competition-field';
import { buildGrid } from '../src/host/gameplay/ai-grid';
import { VehicleRegistry } from '../src/common/vehicle-registry';

const assets = await loadCircuitRuntimeAssets('spa_francorchamps');
const circuit = new CircuitCenterline('spa_francorchamps', assets.rawData, assets.config);
const length = circuit.totalLengthM;

// 1. Eau Rouge / Raidillon realistic pace across classes
const benchmarks = [
  { model: 'porsche_911_rsr_19_992', minKmh: 224, maxKmh: 240 },
  { model: 'oreca_07_gibson', minKmh: 245, maxKmh: 300 },
  { model: 'porsche_963_lmdh', minKmh: 270, maxKmh: 330 },
] as const;

for (const { model, minKmh, maxKmh } of benchmarks) {
  const line = new AiTrack(circuit, VehicleRegistry.getVehicle(model));
  const field = new CompetitionField();
  field.start(line, 3);
  const car = field.cars[0];
  let raidillonMin = Infinity;
  for (let tick = 0; tick < 60 * 320; tick++) {
    field.update(0, 0, 1 / 60, 20);
    if (car.travel < length + 8) continue;
    if (car.distanceM > 1060 && car.distanceM < 1350) {
      raidillonMin = Math.min(raidillonMin, car.speedKmh);
    }
    if (car.travel > length + 1500) break;
  }
  console.log('Eau Rouge min km/h:', model, raidillonMin.toFixed(1));
  assert(
    raidillonMin >= minKmh && raidillonMin < maxKmh,
    `${model} Raidillon min ${raidillonMin.toFixed(1)} km/h outside [${minKmh}, ${maxKmh})`
  );
}

// 2. Human racing-line diversity & zero AI-AI overlaps on a 20-car Spa GT3 grid
{
  const gt3 = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
  const line = new AiTrack(circuit, gt3);
  const grid = buildGrid('class', 'porsche_911_rsr_19_992', 42);
  const field = new CompetitionField();
  field.start(line, 3, grid);
  field.flagStatus = RaceFlagStatus.GREEN;
  let overlaps = 0;
  for (let tick = 0; tick < 30 * 45; tick++) {
    field.update(0, 0, 1 / 30, 20);
    for (let i = 0; i < field.cars.length; i++) {
      const a = field.cars[i];
      for (let j = 0; j < i; j++) {
        const b = field.cars[j];
        const gap = Math.abs(a.distanceM - b.distanceM);
        if (Math.min(gap, length - gap) < 4.5 && Math.abs(a.offset - b.offset) < 1.95) {
          overlaps++;
        }
      }
    }
  }
  const shifts = field.cars.map(c => c.shift);
  const mean = shifts.reduce((s, v) => s + v, 0) / shifts.length;
  const stdDev = Math.sqrt(shifts.reduce((s, v) => s + (v - mean) ** 2, 0) / shifts.length);
  console.log('Line diversity stdDev(shift):', stdDev.toFixed(3), 'm; overlaps:', overlaps);
  assert(stdDev >= 0.18, `Expected line diversity stdDev >= 0.18 m, got ${stdDev.toFixed(3)}`);
  assert.equal(overlaps, 0, `Expected 0 AI-AI overlaps, got ${overlaps}`);
}

// 3. Active corner hazard avoidance around a slow/stalled player in Pouhon
{
  const gt3 = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
  const line = new AiTrack(circuit, gt3);
  const grid = buildGrid('duel', 'porsche_911_rsr_19_992', 9);
  const field = new CompetitionField();
  field.start(line, 3, grid);
  field.flagStatus = RaceFlagStatus.GREEN;
  const car = field.cars[0];
  const playerDistStart = 3850;
  const playerNode = line.nodes[Math.round(playerDistStart / line.step) % line.nodes.length];
  car.distanceM = playerDistStart - 85;
  car.travel = car.distanceM;
  car.speedKmh = 185;
  car.gridOffset = 0;
  car.offset = line.nodes[Math.round(car.distanceM / line.step) % line.nodes.length].offset;
  car.shift = 0;
  car.latVel = 0;
  car.move = 'line';
  car.hold = 0;

  let enteredAvoid = false;
  let passedPlayer = false;
  let minLatWhileClose = Infinity;
  let pDist = playerDistStart;
  for (let tick = 0; tick < 30 * 12; tick++) {
    pDist = (pDist + (25 / 3.6) * (1 / 30)) % length;
    const pNode = line.nodes[Math.round(pDist / line.step) % line.nodes.length];
    field.update(pDist, 25, 1 / 30, pNode.offset);
    if ((car.move as string) === 'avoid') enteredAvoid = true;
    const gap = Math.abs((pDist - car.distanceM + 1.5 * length) % length - 0.5 * length);
    if (gap < 4.5) {
      minLatWhileClose = Math.min(minLatWhileClose, Math.abs(car.offset - pNode.offset));
    }
    if (car.distanceM > pDist + 8 && car.distanceM < pDist + 60) {
      passedPlayer = true;
      break;
    }
  }
  console.log('Corner hazard avoid:', {
    playerCornerOffset: playerNode.offset.toFixed(2),
    enteredAvoid,
    passedPlayer,
    minLatWhileClose: Number.isFinite(minLatWhileClose) ? minLatWhileClose.toFixed(2) : 'clear',
  });
  assert(enteredAvoid, 'Expected AI to enter avoid mode for slow player in Pouhon');
  assert(passedPlayer, 'Expected AI to cleanly pass slow player in Pouhon');
  assert(minLatWhileClose >= 1.9, `Expected >= 1.9 m lateral clearance while passing, got ${minLatWhileClose.toFixed(2)}`);
}

// 4. Side-by-side corner room for the human player (Les Combes entry/apex)
{
  const gt3 = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
  const line = new AiTrack(circuit, gt3);
  const grid = buildGrid('duel', 'porsche_911_rsr_19_992', 21);
  const field = new CompetitionField();
  field.start(line, 3, grid);
  field.flagStatus = RaceFlagStatus.GREEN;
  const car = field.cars[0];
  let pDist = 2370;
  const baseStart = line.nodes[Math.round(pDist / line.step) % line.nodes.length].offset;
  // Place player alongside AI on the inside/left side heading into Les Combes
  const pOffset = Math.max(-4.0, Math.min(2.0, baseStart - 2.6));
  car.distanceM = pDist;
  car.travel = pDist;
  car.speedKmh = 135;
  car.gridOffset = 0;
  car.offset = pOffset + 2.6;
  car.shift = car.offset - baseStart;
  car.latVel = 0;
  car.move = 'line';
  car.hold = 0;

  let minLat = Infinity;
  let checkedFrames = 0;
  for (let tick = 0; tick < 30 * 5; tick++) {
    pDist = (pDist + (130 / 3.6) * (1 / 30)) % length;
    field.update(pDist, 130, 1 / 30, pOffset);
    const gap = Math.abs((pDist - car.distanceM + 1.5 * length) % length - 0.5 * length);
    if (gap < 4.5) {
      checkedFrames++;
      minLat = Math.min(minLat, Math.abs(car.offset - pOffset));
    }
    if (pDist > 2520) break;
  }
  console.log('Side-by-side corner room:', { checkedFrames, minLat: minLat.toFixed(2) });
  assert(checkedFrames > 10, `Expected sustained side-by-side frames, got ${checkedFrames}`);
  assert(minLat >= 2.15, `Expected >= 2.15 m side-by-side clearance for player, got ${minLat.toFixed(2)}`);
}

// 5. Pit-lane AI contacts enabled (while hidden garage cars remain excluded)
{
  const gt3 = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
  const line = new AiTrack(circuit, gt3);
  const grid = buildGrid('wec', 'porsche_963_lmdh', 33);
  const field = new CompetitionField();
  field.startQualifying(line, grid, assets.features!.pitLane!, [0], 360, 0);
  const pitCar = field.cars.find(c => !c.inGarage && c.pit)!;
  const garageCar = field.cars.find(c => c.inGarage)!;
  assert(pitCar && garageCar, 'Expected both an active pit-lane car and a hidden garage car');
  const nearPit = field.nearbyPhysics({ x: pitCar.worldPos.x, y: pitCar.worldPos.y, z: pitCar.worldPos.z });
  assert(nearPit.some(p => p.peerId === pitCar.id), 'Active pit-lane AI car must be collidable in nearbyPhysics()');
  assert(!nearPit.some(p => p.peerId === garageCar.id), 'Hidden garage AI car must stay excluded from nearbyPhysics()');
  console.log('Pit-lane collision check passed:', { pitCar: pitCar.id, nearbyCount: nearPit.length });
}

// 6. Garage bay spawn orientation strictly perpendicular to pit lane
{
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const group = new THREE.Group();
  const colliders: RAPIER.Collider[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const bays = buildModularPitComplex(
    {
      circuitId: 'spa_francorchamps',
      group,
      rapierWorld: world,
      colliders,
      materials,
      textures,
      samples: circuit.samples,
      totalLengthM: circuit.totalLengthM,
      samplePoseAtWrappedDistance: (s, d, total) => {
        const w = ((d % total) + total) % total;
        let idx = 0;
        for (let i = 0; i < s.length - 1; i++) {
          if (s[i + 1].distance >= w) { idx = i; break; }
        }
        return s[idx];
      },
      makeSignMaterial: () => new THREE.MeshBasicMaterial(),
    },
    assets.features!.pitLane!,
    { hasSurveyedRoadway: false, assignedBayIndex: 0 }
  );
  world.free();
  assert(bays.length > 0, 'Expected Spa garage bays');
  for (const bay of bays) {
    const dotExit = Math.abs(bay.forwardDir.dot(bay.pitExitDir));
    assert(bay.inwardDir, `Garage bay ${bay.bayNumber} missing inwardDir`);
    const dotIn = bay.forwardDir.dot(bay.inwardDir);
    assert(dotExit < 0.01, `Garage bay ${bay.bayNumber} spawn not perpendicular to pit lane (dot=${dotExit.toFixed(4)})`);
    assert(dotIn < -0.99, `Garage bay ${bay.bayNumber} spawn not pointing straight out (dot=${dotIn.toFixed(4)})`);
  }
  console.log('Garage spawn perpendicular orientation passed for', bays.length, 'bays');
}

console.log('All human-like AI racecraft & Eau Rouge assertions passed.');
