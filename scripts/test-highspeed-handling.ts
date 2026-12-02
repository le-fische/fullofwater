/**
 * High-speed handling validation.
 *
 * Drives the Porsche RSR profile on a flat plane, reaches ~200 km/h, then holds a
 * keyboard-style turn at full throttle and measures body sideslip (angle between
 * where the car points and where it travels). A planted GT car should corner at
 * high speed with only a few degrees of sideslip, not crab sideways.
 */
import fs from 'node:fs';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { KeyboardSteeringFilter } from '../src/host/physics/keyboard-steering';

type Sample = { betaDeg: number; speedKmh: number; yawRate: number };

const DT = 1 / 240;

async function makeSim() {
  const profile = JSON.parse(fs.readFileSync('public/assets/cars/porsche_992_rsr/profile.json', 'utf8'));
  const pw = new PhysicsWorld();
  await pw.init();
  const ground = pw.rapier.ColliderDesc.cuboid(4000, 0.5, 4000).setTranslation(0, -0.5, 0).setFriction(0.9);
  pw.world.createCollider(ground);
  const vehicle = new RaycastVehicle(pw.world, pw.rapier, profile, { x: 0, y: 0.5, z: -3500 });
  const tick = (steer: number, throttle: number, brake: number, mode: 'keyboard' | 'wheel' = 'keyboard') => {
    vehicle.step(DT, steer, throttle, brake, false, mode);
    pw.step();
  };
  return { vehicle, tick };
}

function measure(vehicle: RaycastVehicle): Sample {
  const rot = vehicle.chassisBody.rotation();
  const v = vehicle.chassisBody.linvel();
  const w = vehicle.chassisBody.angvel();
  const { x: qx, y: qy, z: qz, w: qw } = rot;
  const fwd = { x: 2 * (qx * qz + qw * qy), z: 1 - 2 * (qx * qx + qy * qy) };
  const right = { x: 1 - 2 * (qy * qy + qz * qz), z: 2 * (qx * qz - qw * qy) };
  const vf = v.x * fwd.x + v.z * fwd.z;
  const vr = v.x * right.x + v.z * right.z;
  return {
    betaDeg: (Math.atan2(vr, Math.max(1, Math.abs(vf))) * 180) / Math.PI,
    speedKmh: vehicle.getTelemetry().speedKmh,
    yawRate: w.y,
  };
}

async function accelerateTo(targetKmh: number) {
  const sim = await makeSim();
  for (let i = 0; i < 240; i++) sim.tick(0, 0, 0);
  let guard = 0;
  while (sim.vehicle.getTelemetry().speedKmh < targetKmh && guard++ < 240 * 40) sim.tick(0, 1, 0);
  return sim;
}

async function heldTurn(label: string, keyRight: boolean, seconds: number) {
  const sim = await accelerateTo(200);
  const kb = new KeyboardSteeringFilter();
  let maxBeta = 0;
  let minSpeed = Infinity;
  let latSum = 0;
  let n = 0;
  for (let t = 0; t < seconds; t += DT) {
    const steer = kb.step(DT, !keyRight, keyRight, sim.vehicle.getTelemetry().speedKmh);
    sim.tick(steer, 1, 0, 'keyboard');
    const s = measure(sim.vehicle);
    maxBeta = Math.max(maxBeta, Math.abs(s.betaDeg));
    minSpeed = Math.min(minSpeed, s.speedKmh);
    if (t > 1.0) {
      latSum += Math.abs(s.yawRate * (s.speedKmh / 3.6)) / 9.81;
      n++;
    }
  }
  const avgLatG = n ? latSum / n : 0;
  console.log(`  ${label}: max sideslip ${maxBeta.toFixed(1)}°, min speed ${minSpeed.toFixed(0)} km/h, avg lateral ${avgLatG.toFixed(2)} g`);
  return { maxBeta, minSpeed, avgLatG };
}

async function flickRecovery() {
  // Hold right for 1.2s, then flick left for 0.35s, then release: car must settle, not spin.
  const sim = await accelerateTo(200);
  const kb = new KeyboardSteeringFilter();
  const phases: Array<[number, boolean, boolean]> = [
    [1.2, false, true],
    [0.35, true, false],
    [2.0, false, false],
  ];
  let maxBeta = 0;
  for (const [dur, l, r] of phases) {
    for (let t = 0; t < dur; t += DT) {
      sim.tick(kb.step(DT, l, r, sim.vehicle.getTelemetry().speedKmh), 1, 0);
      maxBeta = Math.max(maxBeta, Math.abs(measure(sim.vehicle).betaDeg));
    }
  }
  const end = measure(sim.vehicle);
  console.log(`  Flick + release: max sideslip ${maxBeta.toFixed(1)}°, final sideslip ${end.betaDeg.toFixed(1)}°, final yaw rate ${end.yawRate.toFixed(2)} rad/s, speed ${end.speedKmh.toFixed(0)} km/h`);
  return { maxBeta, end };
}

async function heldTurnThrottleGain(
  label: string,
  mode: 'keyboard' | 'wheel',
  startKmh: number,
  steerOrRight: number,
  minEndKmh: number,
  minAvgLatG: number
) {
  const sim = await accelerateTo(startKmh);
  const kb = new KeyboardSteeringFilter();
  let latSum = 0;
  let n = 0;
  for (let t = 0; t < 3.0; t += DT) {
    const steer =
      mode === 'keyboard'
        ? kb.step(DT, steerOrRight < 0, steerOrRight > 0, sim.vehicle.getTelemetry().speedKmh)
        : steerOrRight;
    sim.tick(steer, 1, 0, mode);
    if (t > 1.0) {
      const s = measure(sim.vehicle);
      latSum += Math.abs(s.yawRate * (s.speedKmh / 3.6)) / 9.81;
      n++;
    }
  }
  const end = measure(sim.vehicle);
  const avgLatG = n ? latSum / n : 0;
  console.log(
    `  ${label}: ${startKmh} -> ${end.speedKmh.toFixed(1)} km/h (+${(end.speedKmh - startKmh).toFixed(1)}), avg lateral ${avgLatG.toFixed(2)} g`
  );
  if (end.speedKmh <= minEndKmh) {
    return `${label} speed ${end.speedKmh.toFixed(1)} km/h <= ${minEndKmh} km/h`;
  }
  if (avgLatG < minAvgLatG) {
    return `${label} lateral grip ${avgLatG.toFixed(2)} g < ${minAvgLatG} g`;
  }
  return null;
}

async function run() {
  console.log('🧪 High-Speed Handling Validation (200 & 240 km/h, full throttle, keyboard & wheel)\n');
  const right = await heldTurn('Held right turn 3s', true, 3);
  const left = await heldTurn('Held left turn 3s', false, 3);
  const flick = await flickRecovery();

  const failures: string[] = [];
  for (const [name, r] of [['right', right], ['left', left]] as const) {
    if (r.maxBeta > 6.0) failures.push(`${name} turn sideslip ${r.maxBeta.toFixed(1)}° > 6°`);
    if (r.avgLatG < 1.2) failures.push(`${name} turn lateral grip ${r.avgLatG.toFixed(2)} g < 1.2 g`);
  }
  if (flick.maxBeta > 9.0) failures.push(`flick sideslip ${flick.maxBeta.toFixed(1)}° > 9°`);
  if (Math.abs(flick.end.betaDeg) > 2.0 || Math.abs(flick.end.yawRate) > 0.15) failures.push('car did not settle after flick');

  const accelChecks = await Promise.all([
    heldTurnThrottleGain('Keyboard full-throttle turn @ 200 km/h', 'keyboard', 200, 1, 210, 1.2),
    heldTurnThrottleGain('Keyboard full-throttle turn @ 240 km/h', 'keyboard', 240, 1, 241.5, 1.2),
    heldTurnThrottleGain('Wheel/phone 0.25 turn @ 200 km/h', 'wheel', 200, 0.25, 210, 1.2),
    heldTurnThrottleGain('Wheel/phone 0.25 turn @ 240 km/h', 'wheel', 240, 0.25, 241.5, 1.2),
  ]);
  for (const err of accelChecks) {
    if (err) failures.push(err);
  }

  if (failures.length) {
    console.error('\n❌ High-speed handling failures:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
  console.log('\n🎉 High-speed handling planted: low sideslip, strong lateral grip, clean acceleration & recovery.');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
