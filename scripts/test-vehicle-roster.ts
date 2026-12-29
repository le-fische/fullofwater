import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { CAR_CONTENT } from '../src/common/content-registry';
import { vehiclePreservesOriginalTextures } from '../src/host/render/livery-system';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { getVehicleBoPOverlays, resolveVehicleProfile } from '../src/common/vehicle-bop';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    throw new Error(message);
  }
}

interface GltfJson {
  nodes?: { name?: string; mesh?: number; children?: number[] }[];
  meshes?: { name?: string; primitives?: { material?: number }[] }[];
  materials?: { name?: string }[];
}

function parseGlbJson(glbPath: string): GltfJson {
  const buf = fs.readFileSync(glbPath);
  assert(buf.byteLength >= 20, `${glbPath} is too small to be a valid GLB`);
  assert(buf.byteLength <= 12 * 1024 * 1024, `${glbPath} exceeds 12 MB (${buf.byteLength} bytes)`);
  const magic = buf.readUInt32LE(0);
  assert(magic === 0x46546c67, `${glbPath} invalid GLB magic`);
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  assert(chunkType === 0x4e4f534a, `${glbPath} missing JSON chunk`);
  return JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8')) as GltfJson;
}

const STRIP_SUBSTRINGS = [
  'licence', 'license', 'plate', 'tag', 'badge', 'lettering', 'emblem', 'logo',
  'steeringwheel', 'steeringcolumn', 'node_steering',
];

function isSanitizedOut(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === 'plane') return true;
  if (lower.startsWith('hemi') || lower.startsWith('light') || lower.startsWith('camera')) return true;
  return STRIP_SUBSTRINGS.some((kw) => lower.includes(kw));
}

function collectSurvivingNames(gltf: GltfJson): { nodeNames: string[]; matNames: string[] } {
  const nodeNames = (gltf.nodes ?? [])
    .map((n) => (n.name ?? '').toLowerCase())
    .filter((n) => n && !isSanitizedOut(n));
  const matNames = (gltf.materials ?? [])
    .map((m) => (m.name ?? '').toLowerCase())
    .filter((n) => n && !isSanitizedOut(n));
  return { nodeNames, matNames };
}

async function runRapierSweep(label: string, vehicleId: string, overlayIds: string[] = []): Promise<void> {
  const profile = resolveVehicleProfile(vehicleId, overlayIds);
  const physicsWorld = new PhysicsWorld();
  await physicsWorld.init();
  const gb = physicsWorld.world.createRigidBody(physicsWorld.rapier.RigidBodyDesc.fixed());
  physicsWorld.world.createCollider(
    physicsWorld.rapier.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0).setFriction(1.0),
    gb
  );

  const vehicle = new RaycastVehicle(physicsWorld.world, physicsWorld.rapier, profile, { x: 0, y: 0.65, z: 0 }, 0);
  vehicle.setReverseLock(true);
  const dt = 1 / 240;

  // 1. 2.0 s rest settle + 1.0 s anti-oscillation stability audit
  for (let i = 0; i < 480; i++) {
    vehicle.step(dt, 0, 0, 0, false, 'keyboard', 0);
    physicsWorld.step();
  }
  let minRestY = Infinity;
  let maxRestY = -Infinity;
  let maxRestPitchRollRate = 0;
  for (let i = 0; i < 240; i++) {
    vehicle.step(dt, 0, 0, 0, false, 'keyboard', 0);
    physicsWorld.step();
    const p = vehicle.chassisBody.translation();
    const w = vehicle.chassisBody.angvel();
    if (p.y < minRestY) minRestY = p.y;
    if (p.y > maxRestY) maxRestY = p.y;
    maxRestPitchRollRate = Math.max(maxRestPitchRollRate, Math.abs(w.x), Math.abs(w.z));
  }
  const restJitterM = maxRestY - minRestY;
  const restRot = vehicle.chassisBody.rotation();
  const restEuler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(restRot.x, restRot.y, restRot.z, restRot.w), 'YXZ');
  const rollDeg = Math.abs(THREE.MathUtils.radToDeg(restEuler.z));
  const pitchDeg = Math.abs(THREE.MathUtils.radToDeg(restEuler.x));
  const restPos = vehicle.chassisBody.translation();
  assert(Number.isFinite(restPos.y) && restPos.y > 0.05 && restPos.y < 2.0, `${label}: rest height finite (${restPos.y.toFixed(3)} m)`);
  assert(rollDeg < 1.0, `${label}: rest roll ${rollDeg.toFixed(3)} deg < 1 deg`);
  assert(pitchDeg < 2.0, `${label}: rest pitch ${pitchDeg.toFixed(3)} deg < 2 deg`);
  assert(restJitterM < 0.005, `${label}: rest vertical jitter ${(restJitterM * 1000).toFixed(2)} mm < 5 mm`);
  assert(maxRestPitchRollRate < 0.05, `${label}: rest pitch/roll rate ${maxRestPitchRollRate.toFixed(4)} rad/s < 0.05`);

  // 2. Full-throttle pull up to 35s (8400 ticks) with pull stability check
  const targetTopSpeed = profile.specs.topSpeedKmh ?? 250;
  let maxSpeed = 0;
  let minPullUpY = 1;
  let maxPullPitchRollRate = 0;
  for (let i = 0; i < 8400; i++) {
    vehicle.step(dt, 0, 1, 0, false, 'keyboard', 0);
    physicsWorld.step();
    const tel = vehicle.getTelemetry();
    assert(Number.isFinite(tel.speedKmh) && Number.isFinite(tel.rpm), `${label}: finite telemetry during accel`);
    if (tel.speedKmh > maxSpeed) maxSpeed = tel.speedKmh;
    if (i > 480) {
      const qp = vehicle.chassisBody.rotation();
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(qp.x, qp.y, qp.z, qp.w));
      if (up.y < minPullUpY) minPullUpY = up.y;
      const wp = vehicle.chassisBody.angvel();
      maxPullPitchRollRate = Math.max(maxPullPitchRollRate, Math.abs(wp.x), Math.abs(wp.z));
    }
    if (maxSpeed >= targetTopSpeed * 0.97 && i > 1800) break;
  }
  assert(minPullUpY > 0.97, `${label}: chassis flat & stable during pull (min up.y=${minPullUpY.toFixed(3)} > 0.97)`);
  assert(maxPullPitchRollRate < 0.18, `${label}: pull pitch/roll oscillation ${maxPullPitchRollRate.toFixed(3)} rad/s < 0.18`);
  const minExpected = targetTopSpeed * 0.85;
  const maxExpected = (profile.specs.topSpeedDrsKmh ?? targetTopSpeed) * 1.15;
  assert(
    maxSpeed >= minExpected && maxSpeed <= maxExpected,
    `${label}: pull speed ${maxSpeed.toFixed(1)} km/h within [${minExpected.toFixed(1)}, ${maxExpected.toFixed(1)}]`
  );

  // 3. Straight braking test (up to 6.5 s)
  for (let i = 0; i < 1560; i++) {
    vehicle.step(dt, 0, 0, 1, false, 'keyboard', 0);
    physicsWorld.step();
    const angVel = vehicle.chassisBody.angvel();
    assert(Math.abs(angVel.y) < 1.2, `${label}: straight braking yaw rate bounded (${angVel.y.toFixed(3)} rad/s)`);
    if (Math.abs(vehicle.getTelemetry().speedKmh) < 5) break;
  }
  const postBrakeSpeed = Math.abs(vehicle.getTelemetry().speedKmh);
  assert(postBrakeSpeed < maxSpeed * 0.4, `${label}: braking reduces speed (${maxSpeed.toFixed(1)} -> ${postBrakeSpeed.toFixed(1)} km/h)`);

  // 4. Left vs right steering sign test at rolling cruise speed
  const testSteerSign = async (steerCmd: number): Promise<number> => {
    const pw = new PhysicsWorld();
    await pw.init();
    const g = pw.world.createRigidBody(pw.rapier.RigidBodyDesc.fixed());
    pw.world.createCollider(pw.rapier.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0).setFriction(1.0), g);
    const v = new RaycastVehicle(pw.world, pw.rapier, profile, { x: 0, y: 0.65, z: 0 }, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 240; i++) {
      v.step(dt, 0, 0, 0, false, 'keyboard', 0);
      pw.step();
    }
    v.setRollingVelocity({ x: 0, y: 0, z: 18 }, 2, profile.engine.idleRpm + (profile.engine.redlineRpm - profile.engine.idleRpm) * 0.45);
    for (let i = 0; i < 80; i++) {
      v.step(dt, steerCmd, 0.12, 0, false, 'keyboard', 0);
      pw.step();
    }
    const yawRate = v.chassisBody.angvel().y;
    v.dispose();
    return yawRate;
  };
  const yawLeft = await testSteerSign(-0.35);
  const yawRight = await testSteerSign(0.35);
  assert(
    yawLeft * yawRight < 0 && Math.abs(yawLeft) > 0.03 && Math.abs(yawRight) > 0.03,
    `${label}: steering produces opposing yaw rates (left=${yawLeft.toFixed(3)}, right=${yawRight.toFixed(3)})`
  );

  vehicle.dispose();
  console.log(`  ✅ Physics sweep passed: ${label} (Vmax=${maxSpeed.toFixed(1)}/${profile.specs.topSpeedKmh} km/h)`);
}

async function main(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🏎️  GATE A: VEHICLE ROSTER & PHYSICS STABILITY AUDIT');
  console.log('==========================================================\n');

  const attributionPath = path.resolve(process.cwd(), 'public/assets/cars/ATTRIBUTION.md');
  assert(fs.existsSync(attributionPath), 'public/assets/cars/ATTRIBUTION.md exists');
  const attributionText = fs.readFileSync(attributionPath, 'utf8');

  const availableCars = CAR_CONTENT.filter((c) => c.status === 'available');
  assert(availableCars.length >= 1, `At least 1 available car (${availableCars.length})`);

  const auditedGlbs = new Set<string>();
  for (const car of CAR_CONTENT) {
    const entry = VehicleRegistry.getVehicle(car.id);
    const glbPath = path.resolve(process.cwd(), 'public', entry.modelPath.replace(/^\//, ''));
    if (car.status === 'available') {
      assert(fs.existsSync(glbPath), `${car.id}: model GLB exists at ${entry.modelPath}`);
      assert(attributionText.includes(entry.modelPath.replace(/^\//, '')), `${car.id}: attribution logged for ${entry.modelPath}`);
    }

    if (fs.existsSync(glbPath) && !auditedGlbs.has(glbPath)) {
      auditedGlbs.add(glbPath);
      const gltf = parseGlbJson(glbPath);
      const { nodeNames, matNames } = collectSurvivingNames(gltf);
      const allNames = [...nodeNames, ...matNames];
      const preservesFactory = vehiclePreservesOriginalTextures(car.id, car.class);
      assert(nodeNames.includes('wheel_node_fl') && nodeNames.includes('wheel_node_fr'), `${entry.modelPath}: contains Wheel_Node_FL/FR`);
      assert(nodeNames.includes('spin_node_fl') && nodeNames.includes('spin_node_fr'), `${entry.modelPath}: contains Spin_Node_FL/FR`);
      if (preservesFactory) {
        assert(nodeNames.includes('chassis_body'), `${entry.modelPath}: contains Chassis_Body`);
        assert(nodeNames.includes('group_dynamics'), `${entry.modelPath}: contains Group_Dynamics`);
      } else {
        assert(
          allNames.some((n) => n.includes('paint') || n.includes('aero_parts')),
          `${entry.modelPath}: contains surviving paintable body surface`
        );
        assert(allNames.some((n) => n.includes('caliper')), `${entry.modelPath}: contains caliper`);
        assert(allNames.some((n) => n.includes('rim')), `${entry.modelPath}: contains rim`);
        assert(allNames.some((n) => n.includes('headlight_emissive')), `${entry.modelPath}: contains headlight_emissive`);
        assert(allNames.some((n) => n.includes('taillight_strip_emissive')), `${entry.modelPath}: contains taillight_strip_emissive`);
        assert(allNames.some((n) => n.includes('taillight_brake_emissive')), `${entry.modelPath}: contains taillight_brake_emissive`);
      }
      console.log(`  ✅ GLB hierarchy verified: ${entry.modelPath}`);
    }

    await runRapierSweep(car.id, car.id);
    const bops = getVehicleBoPOverlays(car.id);
    for (const bop of bops) {
      await runRapierSweep(`${car.id} [${bop.id}]`, car.id, [bop.id]);
    }
  }

  console.log(`\n✅ GATE A PASSED (${CAR_CONTENT.length} chassis physics + ${availableCars.length} driveable verified)\n`);
}

main().catch((err) => {
  console.error('\n❌ GATE A FAILED:', err);
  process.exit(1);
});
