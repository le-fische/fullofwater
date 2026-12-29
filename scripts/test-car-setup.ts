import * as THREE from 'three';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import {
  computeEffectiveGearRatios,
  computeGearTopSpeedsKmh,
  computeSetupPerformanceMetrics,
  createDefaultCarSetup,
  getBuiltInSetupPresets,
  sanitizeCarSetup,
  validateSetupPresetName,
} from '../src/common/car-setup';
import { PacejkaTireModel } from '../src/host/physics/tire-model';
import { Aerodynamics } from '../src/host/physics/aero';
import { BrakeSystem } from '../src/host/physics/brakes';
import { Drivetrain } from '../src/host/physics/drivetrain';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { DriverDatabase } from '../src/server/db/driver-database';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`  ✅ ${message}`);
}

async function runSetupTests(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🛠️  ACC-GRADE DYNAMIC CAR SETUP VERIFICATION SUITE');
  console.log('==========================================================\n');

  const rsrProfile = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');

  // 1. Non-linear tire load sensitivity proof
  const refFz = 3500;
  const delta = 1600;
  const coefLong = rsrProfile.tires.rear.pacejkaLong;
  const coefLat = rsrProfile.tires.rear.pacejkaLat;
  const nominal = PacejkaTireModel.computeForces(30, -2.5, 30 / 0.35, 0.35, refFz, coefLong, coefLat, 1.0, true, refFz, 1.0);
  const loaded = PacejkaTireModel.computeForces(30, -2.5, 30 / 0.35, 0.35, refFz + delta, coefLong, coefLat, 1.0, true, refFz, 1.0);
  const unloaded = PacejkaTireModel.computeForces(30, -2.5, 30 / 0.35, 0.35, refFz - delta, coefLong, coefLat, 1.0, true, refFz, 1.0);
  assert(
    Math.abs(loaded.fy) + Math.abs(unloaded.fy) < 2 * Math.abs(nominal.fy),
    `Non-linear tire load sensitivity reduces combined axle grip under weight transfer (${Math.round(Math.abs(loaded.fy) + Math.abs(unloaded.fy))} N < ${Math.round(2 * Math.abs(nominal.fy))} N)`
  );

  // 2. Aero rake & splitter front balance shift + low-drag check
  const aero = new Aerodynamics(rsrProfile);
  aero.setRearWingAngleDeg(10);
  aero.setFrontSplitterClicks(3);
  const baseAero = aero.computeForces(70, false, undefined, { frontHeightMm: 60, rearHeightMm: 72 });
  aero.setFrontSplitterClicks(7);
  const highRakeAero = aero.computeForces(70, false, undefined, { frontHeightMm: 54, rearHeightMm: 80 });
  assert(
    highRakeAero.aeroBalanceFront > baseAero.aeroBalanceFront + 0.02,
    `Increasing splitter clicks + rake shifts aero balance forward (${(baseAero.aeroBalanceFront * 100).toFixed(1)}% -> ${(highRakeAero.aeroBalanceFront * 100).toFixed(1)}%)`
  );

  // 3. Brake ducts & ECU map fuel burn differentiation
  const brakesLowDuct = new BrakeSystem(rsrProfile.brakes);
  const brakesHighDuct = new BrakeSystem(rsrProfile.brakes);
  brakesLowDuct.setBrakeDucts(0, 0);
  brakesHighDuct.setBrakeDucts(6, 6);
  brakesLowDuct.reset(650);
  brakesHighDuct.reset(650);
  for (let i = 0; i < 1200; i++) {
    brakesLowDuct.updateThermal(1 / 240, 220, [0, 0, 0, 0], [180, 180, 180, 180]);
    brakesHighDuct.updateThermal(1 / 240, 220, [0, 0, 0, 0], [180, 180, 180, 180]);
  }
  assert(
    brakesHighDuct.tempsC[0] < brakesLowDuct.tempsC[0] - 40,
    `Open brake ducts cool front rotors significantly faster (${brakesHighDuct.tempsC[0].toFixed(0)}°C vs ${brakesLowDuct.tempsC[0].toFixed(0)}°C)`
  );

  const dtQuali = new Drivetrain(rsrProfile);
  dtQuali.setEcuMap('quali');
  const dtEco = new Drivetrain(rsrProfile);
  dtEco.setEcuMap('fuel_save');
  dtQuali.setGearAndRpm(3, 7000);
  dtEco.setGearAndRpm(3, 7000);
  const omega = (150 / 3.6) / rsrProfile.tires.rear.radiusM;
  const infoQuali = dtQuali.update(1 / 240, 1.0, 0, omega, 150);
  const infoEco = dtEco.update(1 / 240, 1.0, 0, omega, 150);
  assert(
    infoQuali.wheelTorqueNm > infoEco.wheelTorqueNm && dtQuali.getFuelBurnMultiplier() > dtEco.getFuelBurnMultiplier(),
    `ECU Quali map delivers higher torque (${Math.round(infoQuali.wheelTorqueNm)} Nm) & fuel burn than Fuel Save (${Math.round(infoEco.wheelTorqueNm)} Nm)`
  );

  // 4. Full 240 Hz Rapier physics tests: 4-way extreme damper wobble-safety, ARB transfer, & Monza vs High-Downforce Vmax
  const physicsWorld = new PhysicsWorld();
  await physicsWorld.init();
  physicsWorld.world.createCollider(
    physicsWorld.rapier.ColliderDesc.cuboid(8000, 0.5, 8000)
      .setTranslation(0, -0.5, 0)
      .setFriction(1.0)
  );

  const dt = 1 / 240;

  // 4a. Extreme minimum & maximum 4-way damper drop test (must settle cleanly with zero oscillation/wobble)
  for (const damperPreset of [0.55, 1.60]) {
    const damVehicle = new RaycastVehicle(physicsWorld.world, physicsWorld.rapier, rsrProfile, { x: 0, y: 0.75, z: 0 });
    damVehicle.applySetup({
      frontBumpSlow: damperPreset,
      frontBumpFast: damperPreset,
      frontReboundSlow: damperPreset,
      frontReboundFast: damperPreset,
      rearBumpSlow: damperPreset,
      rearBumpFast: damperPreset,
      rearReboundSlow: damperPreset,
      rearReboundFast: damperPreset,
    });
    for (let i = 0; i < 480; i++) {
      damVehicle.step(dt, 0, 0, 0);
      physicsWorld.step();
    }
    const vy = Math.abs(damVehicle.chassisBody.linvel().y);
    const y = damVehicle.chassisBody.translation().y;
    assert(
      Number.isFinite(vy) && Number.isFinite(y) && vy < 0.04 && y > 0.2 && y < 0.8,
      `4-way damper extreme multiplier (${damperPreset}x) settles cleanly without wobble (y=${y.toFixed(3)} m, |vy|=${vy.toFixed(4)} m/s)`
    );
    physicsWorld.world.removeRigidBody(damVehicle.chassisBody);
  }

  // 4b. Monza High Speed vs Default vs High Downforce Top Speed in 240 Hz Rapier
  const presets = getBuiltInSetupPresets(rsrProfile);
  const presetById = new Map(presets.map((p) => [p.id, p]));
  const measureVmax = (presetId: 'high_speed' | 'default' | 'high_downforce'): number => {
    const v = new RaycastVehicle(physicsWorld.world, physicsWorld.rapier, rsrProfile, { x: 0, y: 0.5, z: 0 });
    v.applySetup(presetById.get(presetId)!.setup);
    for (let i = 0; i < 60; i++) {
      v.step(dt, 0, 0, 0);
      physicsWorld.step();
    }
    v.setRollingVelocity(new THREE.Vector3(0, 0, 220 / 3.6), 5, 7200);
    let peakSpeed = 0;
    for (let i = 0; i < Math.round(18.0 / dt); i++) {
      v.step(dt, 0, 1.0, 0);
      physicsWorld.step();
      peakSpeed = Math.max(peakSpeed, v.getTelemetry().speedKmh);
    }
    physicsWorld.world.removeRigidBody(v.chassisBody);
    return peakSpeed;
  };

  const vmaxHighSpeed = measureVmax('high_speed');
  const vmaxDefault = measureVmax('default');
  const vmaxHighDf = measureVmax('high_downforce');
  assert(
    vmaxHighSpeed > vmaxDefault + 8 && vmaxDefault > vmaxHighDf + 8,
    `Monza High Speed Vmax (${vmaxHighSpeed.toFixed(1)} km/h) > Default (${vmaxDefault.toFixed(1)} km/h) > High Downforce (${vmaxHighDf.toFixed(1)} km/h)`
  );

  // 4b-2. Real 1,100 m Monza Straight Pull from Standstill (must be faster on BOTH elapsed time AND trap speed)
  const run1100mMonzaPull = (carId: string, presetId: 'default' | 'high_speed') => {
    const prof = VehicleRegistry.getVehicle(carId);
    const carPresets = getBuiltInSetupPresets(prof);
    const v = new RaycastVehicle(physicsWorld.world, physicsWorld.rapier, prof, { x: 0, y: 0.5, z: 0 });
    v.applySetup(carPresets.find((p) => p.id === presetId)!.setup);
    for (let i = 0; i < 60; i++) {
      v.step(dt, 0, 0, 0);
      physicsWorld.step();
    }
    let distM = 0;
    let timeAt1100S = 0;
    let speedAt1100Kmh = 0;
    let speedAt5s = 0;
    for (let i = 1; i <= Math.round(25.0 / dt); i++) {
      v.step(dt, 0, 1.0, 0);
      physicsWorld.step();
      const tel = v.getTelemetry();
      distM += (tel.speedKmh / 3.6) * dt;
      if (Math.abs(i * dt - 5.0) < dt * 0.6) speedAt5s = tel.speedKmh;
      if (timeAt1100S === 0 && distM >= 1100) {
        timeAt1100S = i * dt;
        speedAt1100Kmh = tel.speedKmh;
        break;
      }
    }
    physicsWorld.world.removeRigidBody(v.chassisBody);
    return { timeAt1100S, speedAt1100Kmh, speedAt5s };
  };

  for (const carId of ['porsche_911_rsr_19_992', 'ferrari_296_gt3']) {
    const hsPull = run1100mMonzaPull(carId, 'high_speed');
    const defPull = run1100mMonzaPull(carId, 'default');
    assert(
      hsPull.timeAt1100S < defPull.timeAt1100S &&
        hsPull.speedAt1100Kmh > defPull.speedAt1100Kmh + 8 &&
        hsPull.speedAt5s >= defPull.speedAt5s - 0.5,
      `${carId} 1100m Monza pull: High Speed (${hsPull.speedAt1100Kmh.toFixed(1)} km/h in ${hsPull.timeAt1100S.toFixed(2)}s) beats Default (${defPull.speedAt1100Kmh.toFixed(1)} km/h in ${defPull.timeAt1100S.toFixed(2)}s)`
    );
  }

  // 4b-3. Progressive gear spread & direct customGearRatios ordering
  const stdRatios = computeEffectiveGearRatios(rsrProfile, { gearRatioSet: 'standard' });
  const longRatios = computeEffectiveGearRatios(rsrProfile, { gearRatioSet: 'long' });
  const customRatios = computeEffectiveGearRatios(rsrProfile, {
    gearRatioSet: 'standard',
    customGearRatios: [3.18, 2.25, 1.78, 1.48, 1.24, 1.00],
  });
  const topSpeeds = computeGearTopSpeedsKmh(rsrProfile, {
    ...createDefaultCarSetup(rsrProfile),
    customGearRatios: customRatios,
  });
  assert(
    Math.abs(longRatios[0] - stdRatios[0]) < 1e-6 &&
      longRatios[5] < stdRatios[5] - 0.05 &&
      customRatios[5] < stdRatios[5] &&
      topSpeeds[5] > topSpeeds[4],
    `Progressive spread preserves G1 (${longRatios[0]}) while stretching top gear (${longRatios[5]} vs ${stdRatios[5]}); custom top gear reaches ${topSpeeds[5]} km/h`
  );

  // 4c. ARB asymmetry & Hot Tire Pressure increase under load
  const testVeh = new RaycastVehicle(physicsWorld.world, physicsWorld.rapier, rsrProfile, { x: 0, y: 0.5, z: 0 });
  testVeh.setConsumablesEnabled(true);
  testVeh.applySetup({
    tirePressureBarFront: 1.70,
    frontAntiRollNmPerRad: 150000,
    rearAntiRollNmPerRad: 45000,
  });
  for (let i = 0; i < 120; i++) {
    testVeh.step(dt, 0, 0, 0);
    physicsWorld.step();
  }
  const initialHotPsi = testVeh.getWheelHotPressurePsi(0);
  testVeh.wheels[0].tireTempC = 92;
  const warmHotPsi = testVeh.getWheelHotPressurePsi(0);
  assert(
    warmHotPsi > initialHotPsi + 1.0,
    `Tire hot PSI rises realistically with temperature (${initialHotPsi.toFixed(1)} PSI @ 75C -> ${warmHotPsi.toFixed(1)} PSI @ 92C)`
  );
  // Cornering load transfer delta check
  for (let i = 0; i < 240; i++) {
    testVeh.step(dt, 0, 1.0, 0);
    physicsWorld.step();
  }
  for (let i = 0; i < 120; i++) {
    testVeh.step(dt, 0.35, 0.7, 0);
    physicsWorld.step();
  }
  const frontLoadTransfer = Math.abs(testVeh.wheels[0].normalForce - testVeh.wheels[1].normalForce);
  assert(frontLoadTransfer > 200, `Stiff front ARB transfers vertical load across axle during turn-in (deltaFz=${Math.round(frontLoadTransfer)} N)`);
  physicsWorld.world.removeRigidBody(testVeh.chassisBody);

  // 5. Setup Metrics & Bounds Sanitization
  const defaultSetup = createDefaultCarSetup(rsrProfile);
  const clamped = sanitizeCarSetup(
    {
      rearWingAngleDeg: 999,
      frontRideHeightMm: -10,
      diffPreloadNm: 5000,
      tirePressureBarFront: 99,
      tcLevel: 99,
      brakePadCompound: 9 as any,
      ecuMap: 'invalid' as any,
    },
    rsrProfile
  );
  assert(
    clamped.rearWingAngleDeg === 20 &&
      clamped.frontRideHeightMm === 42 &&
      clamped.diffPreloadNm === 300 &&
      clamped.tirePressureBarFront === 2.2 &&
      clamped.tcLevel === 10 &&
      clamped.brakePadCompound === 4 &&
      clamped.ecuMap === 'race',
    'sanitizeCarSetup strictly clamps out-of-range setup fields & enums'
  );
  const metrics = computeSetupPerformanceMetrics(defaultSetup, rsrProfile);
  assert(
    metrics.estimatedTopSpeedKmh > 270 && metrics.aeroBalanceFrontPct > 35 && metrics.aeroBalanceFrontPct < 55,
    `computeSetupPerformanceMetrics outputs realistic telemetry preview (Vmax ${metrics.estimatedTopSpeedKmh} km/h, Bal ${metrics.aeroBalanceFrontPct}% F)`
  );

  // 6. Account-bound setup preset storage + censorship + strict ownership
  assert(validateSetupPresetName('Monza Low Drag v2').valid === true, 'Clean preset name passes validation');
  assert(validateSetupPresetName('f u c k Monza').valid === false, 'Profane preset name is rejected by censorship');
  assert(validateSetupPresetName('n1gg3r spec').valid === false, 'Leetspeak slur preset name is rejected by censorship');

  const db = new DriverDatabase({ enablePersistence: false });
  const regA = db.register({ driverTag: 'driverAlpha', displayName: 'Alpha', email: 'alpha@test.local', password: 'Password123!' });
  const regB = db.register({ driverTag: 'driverBravo', displayName: 'Bravo', email: 'bravo@test.local', password: 'Password123!' });
  if (!regA.account || !regB.account) throw new Error('Failed to create test accounts');

  const censoredSave = db.saveUserCarSetup(regA.account.id, rsrProfile.id, 'b1tch setup', { rearWingAngleDeg: 2.0 });
  assert(censoredSave.success === false, 'Server DriverDatabase rejects censored setup names');

  const saveRes = db.saveUserCarSetup(regA.account.id, rsrProfile.id, 'Monza Endurance', {
    ...defaultSetup,
    rearWingAngleDeg: 2.0,
    gearRatioSet: 'long',
  });
  assert(saveRes.success && saveRes.preset !== undefined, 'Server DriverDatabase saves clean cross-track preset bound to user account');

  // Verify preset carries across any circuit (vehicle-bound, zero track field locking)
  const fetchedForAnyTrack = db.getUserCarSetups(regA.account.id, rsrProfile.id);
  assert(
    fetchedForAnyTrack.length === 1 &&
      fetchedForAnyTrack[0].name === 'Monza Endurance' &&
      fetchedForAnyTrack[0].setup.gearRatioSet === 'long',
    'Saved account setup persists and retrieves by vehicleId for use on any circuit'
  );

  // Strict account ownership isolation
  const crossDelete = db.deleteUserCarSetup(regB.account.id, saveRes.preset!.id);
  assert(crossDelete.success === false && db.getUserCarSetups(regA.account.id).length === 1, 'User B cannot delete User A saved preset');

  const ownDelete = db.deleteUserCarSetup(regA.account.id, saveRes.preset!.id);
  assert(ownDelete.success === true && db.getUserCarSetups(regA.account.id).length === 0, 'Owner can delete their own saved preset');

  // 7. Garage setup prompt & HUD minimap label hygiene checks (static contract)
  const fs = await import('node:fs');
  const modalSrc = fs.readFileSync('src/host/ui/car-setup-modal.ts', 'utf8');
  const hudSrc = fs.readFileSync('src/host/render/hud.ts', 'utf8');
  assert(modalSrc.includes('garageContext') && modalSrc.includes('DRIVE OUT') && modalSrc.includes('GARAGE BAY'), 'CarSetupModal supports garage context badge and DRIVE OUT CTA');
  assert(!/NORTH LOCKED/i.test(hudSrc) && !hudSrc.includes('minimap-track-tag'), 'HostHud completely omits NORTH LOCKED minimap label and tag');

  console.log('\n==========================================================');
  console.log('✅ ALL CAR SETUP PHYSICS, UI/PRESET & SECURITY TESTS PASSED');
  console.log('==========================================================\n');
}

runSetupTests().catch((err) => {
  console.error('❌ Test failure:', err);
  process.exit(1);
});
