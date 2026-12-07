import * as THREE from 'three';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { Drivetrain } from '../src/host/physics/drivetrain';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import {
  CameraViewMode,
  DynamicCameraController,
} from '../src/host/render/cockpit-cam';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
  console.log(`  ✅ ${message}`);
}

function stepFor(drivetrain: Drivetrain, seconds: number, throttle: number, brake: number, speedKmh: number, wheelSpeed: number, clutch = 0) {
  const dt = 1 / 240;
  let info = drivetrain.update(dt, throttle, brake, wheelSpeed, speedKmh, 1, clutch);
  for (let t = dt; t < seconds; t += dt) {
    info = drivetrain.update(dt, throttle, brake, wheelSpeed, speedKmh, 1, clutch);
  }
  return info;
}

function testManualGearbox(): void {
  console.log('\n--- Manual Gearbox & Clutch ---');
  const profile = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
  const drivetrain = new Drivetrain(profile);

  let info = drivetrain.update(1 / 240, 1, 0, 0, 0);
  assert(info.gear === 1 && !info.isManual, 'Automatic mode remains the default and launches in first');

  drivetrain.setManualMode(true);
  info = stepFor(drivetrain, 0.1, 0, 1, 0, 0);
  assert(info.gear === 1 && info.isManual, 'Manual mode does not auto-select Neutral or Reverse from the brake pedal');

  drivetrain.requestShift(1);
  info = stepFor(drivetrain, 0.2, 0, 0, 0, 0, 0);
  assert(info.gear === 1, 'Manual upshift is blocked without depressing the clutch');

  drivetrain.requestReverse();
  info = drivetrain.update(1 / 240, 0, 0, 0, 0, 1, 0);
  assert(info.gear === 1, 'Manual reverse is blocked without depressing the clutch');

  drivetrain.requestReverse();
  info = drivetrain.update(1 / 240, 0, 0, 0, 0, 1, 1);
  assert(info.gear === -1, 'Manual reverse engages with clutch depressed via explicit command at standstill');

  drivetrain.requestShift(1);
  info = stepFor(drivetrain, 0.2, 0, 0, 0, 0, 1);
  assert(info.gear === 1 && !info.isShifting, 'Manual upshift from Reverse passes through first and completes its shift delay');

  drivetrain.requestShift(1);
  info = stepFor(drivetrain, 0.2, 0, 0, 0, 0, 1);
  assert(info.gear === 2, 'Manual upshift with clutch selects second gear');

  drivetrain.requestShift(-1);
  info = stepFor(drivetrain, 0.2, 0, 0, 0, 0, 0);
  assert(info.gear === 2, 'Manual downshift is blocked without depressing the clutch');

  drivetrain.requestShift(-1);
  info = stepFor(drivetrain, 0.2, 0, 0, 0, 0, 1);
  assert(info.gear === 1, 'Manual downshift with clutch selects first gear');

  for (let i = 0; i < 10; i++) {
    drivetrain.requestShift(1);
    stepFor(drivetrain, 0.2, 0, 0, 0, 0, 1);
  }
  assert(drivetrain.update(1 / 240, 0, 0, 0, 0, 1, 0).gear === profile.transmission.ratios.length, 'Manual upshifts stop at the profile gear-count limit');

  drivetrain.setReverseLock(true);
  drivetrain.requestReverse();
  info = drivetrain.update(1 / 240, 0, 0, 0, 0, 1, 1);
  assert(info.gear !== -1, 'Race-start reverse lock overrides manual reverse requests');

  drivetrain.setReverseLock(false);
  drivetrain.setGearAndRpm(1, 3000);
  const wheelSpeed = 45 / 3.6 / profile.tires.rear.radiusM;
  const engaged = stepFor(drivetrain, 0.25, 1, 0, 45, wheelSpeed, 0);
  const declutched = stepFor(drivetrain, 0.25, 1, 0, 45, wheelSpeed, 1);
  assert(Math.abs(engaged.wheelTorqueNm) > 0, 'Engaged manual clutch transmits engine torque to the wheels');
  assert(declutched.wheelTorqueNm === 0, 'Fully pressed clutch removes all drive torque');
  assert(declutched.rpm > engaged.rpm + 500, 'Clutch-open throttle allows the engine to rev independently of road speed');

  const coasting = stepFor(drivetrain, 0.1, 0, 0, 45, wheelSpeed, 1);
  assert(coasting.wheelTorqueNm === 0, 'Clutch-open coasting removes engine braking from the wheels');

  drivetrain.setGearAndRpm(1, 3000);
  drivetrain.requestNeutral();
  info = stepFor(drivetrain, 0.25, 1, 0, 0, 0, 0);
  assert(info.gear === 1 && Math.abs(info.wheelTorqueNm) > 0, 'Neutral shift is blocked without clutch');
  drivetrain.requestNeutral();
  info = stepFor(drivetrain, 0.25, 1, 0, 0, 0, 1);
  info = stepFor(drivetrain, 0.25, 1, 0, 0, 0, 0);
  assert(info.gear === 0 && info.wheelTorqueNm === 0 && info.rpm > 4000, 'Neutral with clutch permits free revving without transmitting torque');

  const sevenSpeedProfile = {
    ...profile,
    transmission: {
      ...profile.transmission,
      ratios: [...profile.transmission.ratios, 0.82],
    },
  };
  const sevenSpeed = new Drivetrain(sevenSpeedProfile);
  sevenSpeed.setManualMode(true);
  sevenSpeed.setGearAndRpm(6, 4000);
  sevenSpeed.requestShift(1);
  info = stepFor(sevenSpeed, 0.2, 0, 0, 0, 0, 1);
  assert(info.gear === 7, 'Gear limits are derived from the active profile rather than a hardcoded six-speed box');
}

function makeCameraVehicle(): RaycastVehicle {
  return {
    chassisBody: {
      translation: () => ({ x: 0, y: 0, z: 0 }),
      rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }),
    },
    getTelemetry: () => ({ speedKmh: 0, longitudinalG: 0 }),
  } as unknown as RaycastVehicle;
}

function testFreeLookCamera(): void {
  console.log('\n--- Free-Look Camera ---');
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
  const controller = new DynamicCameraController(camera, makeCameraVehicle());
  const pose = new THREE.Vector3(10, 2, -20);
  const rotation = new THREE.Quaternion();

  controller.mode = CameraViewMode.COCKPIT;
  controller.update(1 / 60, pose, rotation);
  const baseQuaternion = camera.quaternion.clone();
  const basePosition = camera.position.clone();

  controller.rotateFreeLook(120, 0);
  controller.update(1 / 60, pose, rotation);
  assert(camera.quaternion.angleTo(baseQuaternion) > 0.2, 'Right-drag yaw rotates the cockpit view independently');
  assert(camera.position.distanceTo(basePosition) < 1e-9, 'Free-look never moves the cockpit eye position');

  controller.recenterFreeLook();
  controller.update(1 / 60, pose, rotation);
  assert(camera.quaternion.angleTo(baseQuaternion) < 1e-6, 'Recenter restores the exact base camera orientation');

  controller.rotateFreeLook(0, -100000);
  controller.update(1 / 60, pose, rotation);
  const lookDirection = camera.getWorldDirection(new THREE.Vector3());
  assert(lookDirection.y > 0.9 && lookDirection.y < 0.999, 'Free-look pitch is clamped before the camera flips over');

  controller.rotateFreeLook(0, 200000);
  controller.update(1 / 60, pose, rotation);
  const downDirection = camera.getWorldDirection(new THREE.Vector3());
  assert(downDirection.y < -0.9 && downDirection.y > -0.999, 'Free-look pitch clamps in the downward direction');

  controller.cycleView();
  controller.update(1 / 60, pose, rotation);
  const chaseBaseQuaternion = camera.quaternion.clone();
  const chaseBasePosition = camera.position.clone();
  controller.rotateFreeLook(-80, 20);
  controller.update(1 / 60, pose, rotation);
  assert(camera.quaternion.angleTo(chaseBaseQuaternion) > 0.1, 'Free-look also works in chase view');
  assert(camera.position.distanceTo(chaseBasePosition) < 1e-9, 'Free-look preserves the rigid chase-camera position');
  assert(camera.up.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-9, 'Free-look preserves the chase camera world-up horizon lock');

  controller.reset();
  controller.update(1 / 60, pose, rotation);
  assert(camera.quaternion.angleTo(chaseBaseQuaternion) < 1e-6, 'Camera reset clears free-look yaw and pitch');
}

async function testAutomaticGearboxAntiHunt(): Promise<void> {
  console.log('\n--- Automatic Sequential Gearbox Anti-Hunt ---');
  const vehicles = VehicleRegistry.getAllVehicles();
  const dt = 1 / 240;

  // 1. All-23-vehicle Drivetrain hysteresis & wheelspin sweep + setup clamp check
  for (const profile of vehicles) {
    const dtInstance = new Drivetrain(profile);
    dtInstance.setFinalDriveRatio(profile.transmission.finalDrive);
    dtInstance.setUpshiftRpm(profile.transmission.upshiftRpm);

    // Confirm profile-relative setup overrides did not clamp valid values out of range
    if (profile.id === 'formula_apex_2026') {
      dtInstance.setGearAndRpm(1, profile.transmission.upshiftRpm - 200);
      const wheelOmega = (120 / 3.6) / profile.tires.rear.radiusM;
      const checkHighRev = dtInstance.update(dt, 1, 0, wheelOmega, 120, 1, 0);
      assert(checkHighRev.gear === 1, 'formula_apex_2026 preserves high-RPM upshift threshold instead of premature clamp');
    } else if (profile.id === 'bmw_m4_gt3') {
      dtInstance.setGearAndRpm(1, profile.transmission.upshiftRpm - 50);
      const wheelOmega = (75 / 3.6) / profile.tires.rear.radiusM;
      const checkLowRev = dtInstance.update(dt, 1, 0, wheelOmega, 75, 1, 0);
      assert(checkLowRev.gear === 1, 'bmw_m4_gt3 preserves lower upshift RPM without upward RSR clamping');
    }

    dtInstance.reset();
    let speedKmh = 0;
    let maxGearSeen = 1;
    let featherTimer = 0;

    // Simulate accelerating 0 -> 220 km/h with realistic 9% rear wheel slip in 1st gear
    // plus a 100 ms partial throttle feather immediately after shifting into 2nd gear.
    const totalAccelTicks = Math.round(9.0 / dt);
    for (let tick = 0; tick < totalAccelTicks; tick++) {
      speedKmh = Math.min(220, speedKmh + (220 / totalAccelTicks));
      const slipFactor = maxGearSeen === 1 ? 1.09 : 1.02;
      const wheelSpeedRadS = ((speedKmh / 3.6) * slipFactor) / profile.tires.rear.radiusM;

      let throttle = 1.0;
      if (featherTimer > 0) {
        throttle = 0.2;
        featherTimer = Math.max(0, featherTimer - dt);
      }

      const info = dtInstance.update(dt, throttle, 0, wheelSpeedRadS, speedKmh, 1, 0);
      if (info.gear > maxGearSeen) {
        if (maxGearSeen === 1 && info.gear === 2) {
          featherTimer = 0.1;
        }
        maxGearSeen = info.gear;
      } else if (info.gear > 0 && info.gear < maxGearSeen) {
        throw new Error(
          `${profile.id}: Gear hunted downward (${maxGearSeen} -> ${info.gear}) during acceleration at ${speedKmh.toFixed(1)} km/h (RPM ${Math.round(info.rpm)})`
        );
      }
    }

    if (maxGearSeen < 2) {
      throw new Error(`${profile.id}: Failed to upshift out of 1st gear by 220 km/h (maxGear=${maxGearSeen})`);
    }

    // Simulate heavy braking 220 -> 15 km/h: verify sequential downshift back to 1st gear
    let minGearOnBrake = maxGearSeen;
    const totalBrakeTicks = Math.round(4.0 / dt);
    for (let tick = 0; tick < totalBrakeTicks; tick++) {
      speedKmh = Math.max(15, speedKmh - ((220 - 15) / totalBrakeTicks));
      const wheelSpeedRadS = (speedKmh / 3.6) / profile.tires.rear.radiusM;
      const info = dtInstance.update(dt, 0, 1.0, wheelSpeedRadS, speedKmh, 1, 0);
      if (info.gear > 0 && info.gear > minGearOnBrake) {
        throw new Error(
          `${profile.id}: Gear bounced upward (${minGearOnBrake} -> ${info.gear}) during braking at ${speedKmh.toFixed(1)} km/h`
        );
      }
      if (info.gear > 0) {
        minGearOnBrake = info.gear;
      }
    }

    if (minGearOnBrake !== 1) {
      throw new Error(`${profile.id}: Expected sequential downshift back to 1st gear under braking, ended in gear ${minGearOnBrake}`);
    }
  }
  assert(true, `All ${vehicles.length} vehicles upshifted 1 -> 2+ with zero downward hunting and downshifted cleanly to 1 under braking`);

  // 2. Full 240 Hz Rapier 3D RaycastVehicle launch, corner-exit & braking tests
  const physicsWorld = new PhysicsWorld();
  await physicsWorld.init();
  const groundCol = physicsWorld.rapier.ColliderDesc.cuboid(1500, 0.5, 1500)
    .setTranslation(0, -0.5, 0)
    .setFriction(1.0);
  physicsWorld.world.createCollider(groundCol);

  const rapierCars = [
    'porsche_911_rsr_19_992',
    'porsche_963_lmdh',
    'toyota_gr_supra_gt4_evo',
    'formula_apex_2026',
  ];

  for (const carId of rapierCars) {
    const profile = VehicleRegistry.getVehicle(carId);
    const vehicle = new RaycastVehicle(physicsWorld.world, physicsWorld.rapier, profile, { x: 0, y: 0.5, z: 0 });

    // Settle suspension 0.5 s
    for (let i = 0; i < 120; i++) {
      vehicle.step(dt, 0, 0, 0);
      physicsWorld.step();
    }

    // 2a. Straight-line full-throttle pull (6 s)
    let peakGearStraight = 0;
    const transitionsStraight: number[] = [];
    for (let i = 0; i < Math.round(6.0 / dt); i++) {
      vehicle.step(dt, 0, 1.0, 0);
      physicsWorld.step();
      const tel = vehicle.getTelemetry();
      if (tel.gear > 0) {
        if (transitionsStraight.length === 0 || transitionsStraight[transitionsStraight.length - 1] !== tel.gear) {
          transitionsStraight.push(tel.gear);
        }
        if (tel.gear < peakGearStraight) {
          throw new Error(
            `${carId} straight-line pull hunted downward (${peakGearStraight} -> ${tel.gear}) at ${tel.speedKmh.toFixed(1)} km/h [history: ${transitionsStraight.join('->')}]`
          );
        }
        peakGearStraight = tel.gear;
      }
    }
    const endStraightTel = vehicle.getTelemetry();
    assert(
      peakGearStraight >= 3,
      `${carId} straight-line launch reached Gear ${peakGearStraight} (${Math.round(endStraightTel.speedKmh)} km/h) monotonically [${transitionsStraight.join(' -> ')}]`
    );

    // 2b. Full braking from high speed (4.0 s — covers GT4 through LMDh stopping distances)
    let minBrakeGear = peakGearStraight;
    const brakeTransitions: number[] = [peakGearStraight];
    for (let i = 0; i < Math.round(4.0 / dt); i++) {
      vehicle.step(dt, 0, 0, 1.0);
      physicsWorld.step();
      const tel = vehicle.getTelemetry();
      if (tel.gear > 0) {
        if (brakeTransitions[brakeTransitions.length - 1] !== tel.gear) {
          brakeTransitions.push(tel.gear);
        }
        if (tel.gear > minBrakeGear) {
          throw new Error(
            `${carId} braking downshift bounced upward (${minBrakeGear} -> ${tel.gear}) at ${tel.speedKmh.toFixed(1)} km/h`
          );
        }
        minBrakeGear = tel.gear;
      }
    }
    assert(
      minBrakeGear === 1,
      `${carId} heavy braking downshifted cleanly to Gear 1 [${brakeTransitions.join(' -> ')}]`
    );

    // 2c. Corner-exit partial/modulated throttle acceleration (7 s while unwinding steering)
    vehicle.respawn(0, 0.5, 0, 0);
    for (let i = 0; i < 120; i++) {
      vehicle.step(dt, 0, 0, 0);
      physicsWorld.step();
    }
    let reachedSecond = false;
    const cornerTransitions: number[] = [];
    for (let i = 0; i < Math.round(7.0 / dt); i++) {
      const tSec = i * dt;
      const steer = Math.max(0.08, 0.32 - tSec * 0.035);
      const throttle = 0.8 + 0.2 * Math.sin(tSec * 7.5); // Modulated corner-exit throttle in [0.6, 1.0]
      vehicle.step(dt, steer, throttle, 0);
      physicsWorld.step();
      const tel = vehicle.getTelemetry();
      if (tel.gear > 0) {
        if (cornerTransitions.length === 0 || cornerTransitions[cornerTransitions.length - 1] !== tel.gear) {
          cornerTransitions.push(tel.gear);
        }
        if (tel.gear >= 2) reachedSecond = true;
        if (reachedSecond && tel.gear === 1) {
          throw new Error(
            `${carId} corner-exit acceleration hunted back 2 -> 1 at ${tel.speedKmh.toFixed(1)} km/h [${cornerTransitions.join('->')}]`
          );
        }
      }
    }
    assert(
      reachedSecond,
      `${carId} corner-exit pull held 2nd+ gear with zero 2 -> 1 hunting [${cornerTransitions.join(' -> ')}]`
    );

    physicsWorld.world.removeRigidBody(vehicle.chassisBody);
  }

  // 3. Reverse gear actuation & forward recovery test (Rapier 3D RaycastVehicle)
  {
    const profile = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
    const reverseCar = new RaycastVehicle(physicsWorld.world, physicsWorld.rapier, profile, { x: 0, y: 0.5, z: 0 });
    reverseCar.setReverseLock(false);

    for (let i = 0; i < 120; i++) {
      reverseCar.step(dt, 0, 0, 0);
      physicsWorld.step();
    }

    // Hold brake/reverse past 0.30s hold threshold -> must engage Reverse (-1) and accelerate backward
    for (let i = 0; i < Math.round(1.8 / dt); i++) {
      reverseCar.step(dt, 0, 0, 1.0);
      physicsWorld.step();
    }
    const revTel = reverseCar.getTelemetry();
    assert(
      revTel.gear === -1 && revTel.speedKmh < -5,
      `Automatic Reverse engages after holding brake and accelerates backward (gear=${revTel.gear}, speed=${revTel.speedKmh.toFixed(1)} km/h)`
    );

    // Stop reverse motion with throttle, then press throttle from standstill -> must launch forward in Gear 1
    for (let i = 0; i < Math.round(2.5 / dt); i++) {
      reverseCar.step(dt, 0, 1.0, 0);
      physicsWorld.step();
    }
    const fwdTel = reverseCar.getTelemetry();
    assert(
      fwdTel.gear >= 1 && fwdTel.speedKmh > 10,
      `Throttle after reversing brakes to a stop and launches forward (gear=${fwdTel.gear}, speed=${fwdTel.speedKmh.toFixed(1)} km/h)`
    );

    physicsWorld.world.removeRigidBody(reverseCar.chassisBody);
  }
}

async function main(): Promise<void> {
  testManualGearbox();
  testFreeLookCamera();
  await testAutomaticGearboxAntiHunt();
  console.log('\nAll free-look, manual gearbox, and automatic anti-hunt regression tests passed.');
}

main().catch((err) => {
  console.error('❌ Test failure:', err);
  process.exit(1);
});
