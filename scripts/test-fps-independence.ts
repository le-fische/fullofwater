/**
 * Headless FPS-Independence Physics Verification.
 * Runs Porsche 963 LMDh and Red Bull RB22 through the exact host accumulator
 * parameters (fixedDt = 1/240, clampedDelta = 0.067, maxSubSteps = 16) at
 * 120 FPS, 60 FPS, 30 FPS, and 20 FPS for 6.0 wall-clock seconds at WOT,
 * asserting 0->200 km/h time and final speed stay within 1.5% of 120 FPS.
 */
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { PORSCHE_963_LMDH } from '../src/vehicles/porsche-963/p963-profile';
import { REDBULL_RB22_2026 } from '../src/vehicles/redbull-rb22/rb22-profile';
import type { CarProfile } from '../src/common/types';

const FIXED_DT = 1 / 240;
const CLAMP_MAX = 0.067;
const MAX_SUBSTEPS = 16;
const SIM_DURATION_S = 6.0;
const TARGET_FPS_LIST = [120, 60, 30, 20];

interface RunResult {
  fps: number;
  timeTo200S: number | null;
  finalSpeedKmh: number;
  totalSubSteps: number;
}

async function runWotTrial(profile: CarProfile, fps: number): Promise<RunResult> {
  const pw = new PhysicsWorld();
  await pw.init();

  const groundBody = pw.world.createRigidBody(pw.rapier.RigidBodyDesc.fixed());
  pw.world.createCollider(
    pw.rapier.ColliderDesc.cuboid(500, 0.5, 2500).setTranslation(0, -0.5, 2000).setFriction(1.0),
    groundBody
  );

  const vehicle = new RaycastVehicle(pw.world, pw.rapier, profile, { x: 0, y: 0.55, z: 0 });

  // Settle car on flat surface for 0.25s before launching
  for (let i = 0; i < 60; i++) {
    vehicle.step(FIXED_DT, 0, 0, 1, false, 'keyboard');
    pw.step();
  }

  const frameDt = 1 / fps;
  let accumulator = 0;
  let wallTime = 0;
  let totalSubSteps = 0;
  let timeTo200S: number | null = null;

  while (wallTime < SIM_DURATION_S) {
    const clampedDelta = Math.min(frameDt, CLAMP_MAX);
    accumulator += clampedDelta;
    let subSteps = 0;
    while (accumulator >= FIXED_DT && subSteps < MAX_SUBSTEPS) {
      vehicle.step(FIXED_DT, 0, 1, 0, false, 'keyboard');
      pw.step();
      accumulator -= FIXED_DT;
      subSteps++;
      totalSubSteps++;
    }
    if (accumulator > FIXED_DT * 2) {
      accumulator = FIXED_DT;
    }
    wallTime += frameDt;
    const speed = Math.abs(vehicle.getTelemetry().speedKmh);
    if (timeTo200S === null && speed >= 200) {
      timeTo200S = wallTime;
    }
  }

  const finalSpeedKmh = Math.abs(vehicle.getTelemetry().speedKmh);
  pw.world.free();
  return { fps, timeTo200S, finalSpeedKmh, totalSubSteps };
}

async function main() {
  const cars: Array<{ label: string; profile: CarProfile }> = [
    { label: 'Porsche 963 LMDh', profile: PORSCHE_963_LMDH },
    { label: 'Red Bull RB22', profile: REDBULL_RB22_2026 },
  ];

  let allPassed = true;
  for (const car of cars) {
    console.log(`\n=== FPS Independence: ${car.label} ===`);
    const results: RunResult[] = [];
    for (const fps of TARGET_FPS_LIST) {
      results.push(await runWotTrial(car.profile, fps));
    }
    const base = results[0]; // 120 FPS baseline
    for (const r of results) {
      const speedErrPct =
        ((r.finalSpeedKmh - base.finalSpeedKmh) / Math.max(1, base.finalSpeedKmh)) * 100;
      const t200ErrPct =
        base.timeTo200S !== null && r.timeTo200S !== null
          ? ((r.timeTo200S - base.timeTo200S) / base.timeTo200S) * 100
          : 0;
      const ok = Math.abs(speedErrPct) <= 1.5 && Math.abs(t200ErrPct) <= 1.5;
      if (!ok) allPassed = false;
      console.log(
        `  ${String(r.fps).padStart(3)} FPS | steps=${r.totalSubSteps} | 0->200=${r.timeTo200S?.toFixed(3) ?? 'N/A'}s (${t200ErrPct >= 0 ? '+' : ''}${t200ErrPct.toFixed(2)}%) | v6s=${r.finalSpeedKmh.toFixed(2)} km/h (${speedErrPct >= 0 ? '+' : ''}${speedErrPct.toFixed(2)}%) | ${ok ? 'PASS' : 'FAIL'}`
      );
    }
  }

  if (!allPassed) {
    console.error('\nFAIL: FPS-independence check exceeded 1.5% tolerance.');
    process.exit(1);
  }
  console.log('\nPASS: 20/30/60 FPS match 120 FPS acceleration & top speed within 1.5%.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
