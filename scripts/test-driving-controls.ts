import * as THREE from 'three';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { Drivetrain } from '../src/host/physics/drivetrain';
import type { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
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

testManualGearbox();
testFreeLookCamera();
console.log('\nAll free-look and manual gearbox regression tests passed.');
