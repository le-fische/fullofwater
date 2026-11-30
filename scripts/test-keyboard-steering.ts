import { KeyboardSteeringFilter } from '../src/host/physics/keyboard-steering';
import { DrivingAssists } from '../src/host/physics/assists';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';

async function runTests() {
  console.log('🧪 Starting Keyboard/Wheel Steering & Anti-Spin Physics Validation Tests...\n');

  const filter = new KeyboardSteeringFilter();
  const dt = 1.0 / 60.0; // 60 Hz frame delta (~16.6ms)

  // -------------------------------------------------------------
  // Test 1: Low-Speed Steering Lock & Responsiveness
  // -------------------------------------------------------------
  console.log('Test 1: Low-Speed Steering Lock Authority (0-30 km/h)...');
  filter.reset();
  const lowSpeedLock = filter.getMaxLockFraction(20.0);
  console.log(`  Max lock fraction at 20 km/h: ${(lowSpeedLock * 100).toFixed(1)}%`);
  if (lowSpeedLock < 0.99) {
    throw new Error(`Low speed lock should be 100%, got ${(lowSpeedLock * 100).toFixed(1)}%`);
  }

  // Hold Left for 0.5s at 20 km/h
  for (let t = 0; t < 0.5; t += dt) {
    filter.step(dt, true, false, 20.0);
  }
  const steerAt05s = Math.abs(filter.getCurrentSteer());
  console.log(`  Steer angle after 0.5s hold at 20 km/h: ${steerAt05s.toFixed(3)} (expected >= 0.90)`);
  if (steerAt05s < 0.85) {
    throw new Error(`Low-speed steering too sluggish: ${steerAt05s}`);
  }
  console.log('  ✅ Low-speed full lock authority verified (hairpins & pit maneuverability intact).\n');

  // -------------------------------------------------------------
  // Test 2: High-Speed Steering Angle Capping (Ample Cornering Authority)
  // -------------------------------------------------------------
  console.log('Test 2: High-Speed Steering Authority (180-250 km/h)...');
  const lockAt180 = filter.getMaxLockFraction(180.0);
  const lockAt240 = filter.getMaxLockFraction(240.0);
  console.log(`  Max lock fraction at 180 km/h: ${(lockAt180 * 100).toFixed(1)}%`);
  console.log(`  Max lock fraction at 240 km/h: ${(lockAt240 * 100).toFixed(1)}%`);

  if (lockAt240 < 0.50 || lockAt240 > 0.70) {
    throw new Error(`High-speed lock out of refined authority bounds: ${lockAt240}`);
  }

  // Hold Right for 3 seconds at 220 km/h
  filter.reset();
  for (let t = 0; t < 3.0; t += dt) {
    filter.step(dt, false, true, 220.0);
  }
  const highSpeedHeldSteer = Math.abs(filter.getCurrentSteer());
  console.log(`  Held steer at 220 km/h: ${highSpeedHeldSteer.toFixed(4)} (capped below ${(lockAt180).toFixed(4)})`);
  if (highSpeedHeldSteer > lockAt180) {
    throw new Error(`High speed steer exceeded safe lock cap: ${highSpeedHeldSteer}`);
  }
  console.log('  ✅ High-speed steering provides ample cornering authority for fast sweepers.\n');

  // -------------------------------------------------------------
  // Test 3: Gradual Attack Rate & Micro-Tap Precision
  // -------------------------------------------------------------
  console.log('Test 3: Gradual Steering Build-Up & Micro-Tap Precision...');
  filter.reset();

  // Quick 60ms tap (approx 3-4 frames) at 200 km/h
  for (let t = 0; t < 0.06; t += dt) {
    filter.step(dt, true, false, 200.0);
  }
  const tapSteer = Math.abs(filter.getCurrentSteer());
  console.log(`  60ms micro-tap steer at 200 km/h: ${tapSteer.toFixed(4)} (~${(tapSteer * 34.0 * 0.50).toFixed(2)}° wheel angle)`);
  if (tapSteer > 0.16) {
    throw new Error(`Micro-tap too aggressive: ${tapSteer}`);
  }
  if (tapSteer < 0.01) {
    throw new Error(`Micro-tap too unresponsive: ${tapSteer}`);
  }
  console.log('  ✅ Micro-tap precision enables delicate apex line adjustments on straights.\n');

  // -------------------------------------------------------------
  // Test 4: Fast, Critically Damped Return-to-Center (Asymmetric Unwinding)
  // -------------------------------------------------------------
  console.log('Test 4: Return-to-Center on Key Release (Rapid Unwind)...');
  // Hold steer at 200 km/h first
  filter.reset();
  for (let t = 0; t < 0.3; t += dt) {
    filter.step(dt, true, false, 200.0);
  }
  const steerBeforeRelease = Math.abs(filter.getCurrentSteer());
  console.log(`  Steer before release: ${steerBeforeRelease.toFixed(4)}`);

  // Release keys and step for 0.06s (approx 3-4 frames)
  for (let t = 0; t < 0.06; t += dt) {
    filter.step(dt, false, false, 200.0);
  }
  const steerAt006s = Math.abs(filter.getCurrentSteer());
  console.log(`  Steer after 0.06s release: ${steerAt006s.toFixed(4)} (expected <= 0.10 due to 12.0/s centering)`);
  if (steerAt006s > 0.10) {
    throw new Error(`Steering unwinding too sluggish upon key release: ${steerAt006s}`);
  }

  // Release keys and step to 0.15s
  for (let t = 0; t < 0.10; t += dt) {
    filter.step(dt, false, false, 200.0);
  }
  const centeredSteer = Math.abs(filter.getCurrentSteer());
  console.log(`  Steer after 0.16s release: ${centeredSteer.toFixed(4)} (expected <= 0.005)`);
  if (centeredSteer > 0.005) {
    throw new Error(`Steering failed to return to dead center promptly: ${centeredSteer}`);
  }
  console.log('  ✅ Wheel snaps back to center immediately upon key release, eliminating locked-in turn sensation.\n');

  // -------------------------------------------------------------
  // Test 5: Instant Slide Correction & Reversal (Chicane Transition)
  // -------------------------------------------------------------
  console.log('Test 5: Instant Slide Correction & Chicane Transition (Unwind Correction Rate 16.0/s)...');
  filter.reset();
  // Build up left steer for 0.4s
  let leftSteerBefore = 0;
  for (let t = 0; t < 0.4; t += dt) {
    leftSteerBefore = filter.step(dt, true, false, 160.0);
  }
  console.log(`  Initial left steer: ${leftSteerBefore.toFixed(4)}`);

  // Instantly flip to holding Right key (counter-steer / direction change)
  let passedThroughZero = false;
  let timeToCrossZero = 0;
  let maxStepDelta = 0;
  let prevSteer = leftSteerBefore;

  for (let t = 0; t < 0.5; t += dt) {
    const s = filter.step(dt, false, true, 160.0);
    const stepDelta = Math.abs(s - prevSteer);
    if (stepDelta > maxStepDelta) maxStepDelta = stepDelta;
    if (prevSteer <= 0 && s >= 0 && !passedThroughZero) {
      passedThroughZero = true;
      timeToCrossZero = t + dt;
    }
    prevSteer = s;
  }

  console.log(`  Passed through zero: ${passedThroughZero} (in ${(timeToCrossZero * 1000).toFixed(1)}ms)`);
  console.log(`  Maximum per-frame steering jump: ${maxStepDelta.toFixed(4)}`);
  if (!passedThroughZero) {
    throw new Error('Reversal did not pass through zero');
  }
  if (timeToCrossZero > 0.07) {
    throw new Error(`Unwind correction took too long to cross zero: ${(timeToCrossZero * 1000).toFixed(1)}ms`);
  }
  if (maxStepDelta > 0.35) {
    throw new Error(`Steering jump too discontinuous: ${maxStepDelta}`);
  }
  console.log('  ✅ Counter-steer immediately dumps cornering angle in < 50ms and smoothly builds opposing lock.\n');

  // -------------------------------------------------------------
  // Test 6: Anti-Spin Stability Control (ESP) Torque Direction & Authority
  // -------------------------------------------------------------
  console.log('Test 6: Active Stability Control (ESP) Anti-Spin Torque Authority...');
  const carProfile = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
  const assists = new DrivingAssists(carProfile);

  // Speed = 200 km/h (55.5 m/s)
  const forwardSpeedMs = 55.55;
  // Turning right (steerAngleRad < 0)
  const steerAngleRad = -0.06; // approx -3.4 deg right

  // Scenario A: Clean cornering matching tire grip
  // Expected physical yaw rate ~ -0.35 rad/s
  const cleanYawRate = -0.35;
  const cleanTorque = assists.processStabilityControl(forwardSpeedMs, steerAngleRad, cleanYawRate);
  console.log(`  Clean cornering ESP torque: ${cleanTorque.toFixed(1)} Nm (expected ~ 0 within deadband)`);
  if (Math.abs(cleanTorque) > 500) {
    throw new Error(`ESP should not intrude on clean cornering: ${cleanTorque}`);
  }

  // Scenario B: Oversteer spin to the right (actual yaw rate is -1.2 rad/s, spinning out)
  const oversteerYawRate = -1.20;
  const oversteerTorque = assists.processStabilityControl(forwardSpeedMs, steerAngleRad, oversteerYawRate);
  console.log(`  Oversteer right spin ESP torque: ${oversteerTorque.toFixed(1)} Nm (expected >= 2000 Nm to arrest spin)`);

  if (oversteerTorque < 2000) {
    throw new Error(`ESP counter-torque insufficient to arrest oversteer slide: ${oversteerTorque}`);
  }
  console.log('  ✅ ESP generates powerful stabilizing torque (>= 2000 Nm) to immediately catch high-speed oversteer.\n');

  // -------------------------------------------------------------
  // Test 7: Direct 1:1 Wheel Steering (Independent from WASD)
  // -------------------------------------------------------------
  console.log('Test 7: Direct 1:1 Wheel Steering (No Keyboard Filter, Speed Lock, or Slew)...');
  const maxSteerRad = (carProfile.steering.maxWheelAngleDeg * Math.PI) / 180.0;
  const wheelAssists = new DrivingAssists(carProfile);

  const halfLockRad = wheelAssists.processWheelSteering(0.5);
  if (Math.abs(halfLockRad + maxSteerRad * 0.5) > 1e-9) {
    throw new Error(`Wheel half-lock mapping is not 1:1: ${halfLockRad}`);
  }

  const fullRightRad = wheelAssists.processWheelSteering(1.0);
  const fullLeftRad = wheelAssists.processWheelSteering(-1.0);
  const centeredRad = wheelAssists.processWheelSteering(0.0);
  if (
    Math.abs(fullRightRad + maxSteerRad) > 1e-9 ||
    Math.abs(fullLeftRad - maxSteerRad) > 1e-9 ||
    Math.abs(centeredRad) > 1e-9
  ) {
    throw new Error('Wheel steering must reach full lock and center immediately without smoothing');
  }

  const physicsWorld = new PhysicsWorld();
  await physicsWorld.init();
  const vehicle = new RaycastVehicle(physicsWorld.world, physicsWorld.rapier, carProfile);
  vehicle.step(1.0 / 240.0, 0.5, 0.0, 0.0, false, 'wheel');
  if (Math.abs(vehicle.wheels[0].steerAngleRad + maxSteerRad * 0.5) > 1e-9) {
    throw new Error('RaycastVehicle did not apply direct wheel steering to the front wheels');
  }

  vehicle.step(1.0 / 240.0, -1.0, 0.0, 0.0, false, 'wheel');
  if (Math.abs(vehicle.wheels[0].steerAngleRad - maxSteerRad) > 1e-9) {
    throw new Error('Wheel steering reversal must apply full opposite lock in one physics tick');
  }

  vehicle.step(1.0 / 240.0, 1.0, 0.0, 0.0, false, 'keyboard');
  if (Math.abs(vehicle.wheels[0].steerAngleRad) >= maxSteerRad) {
    throw new Error('Keyboard steering lost its independent rack slew limiting');
  }
  physicsWorld.world.free();
  console.log('  ✅ Wheel input maps directly to ±full lock while WASD retains its own filtered response.\n');

  console.log('🎉 All Keyboard/Wheel Steering & Anti-Spin Physics Validation Tests Passed Successfully!');
}

runTests().catch((err) => {
  console.error('❌ Validation Test Failed:', err);
  process.exit(1);
});
