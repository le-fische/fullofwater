import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { getCarContent } from '../src/common/content-registry';
import { getVehicleBoPOverlays } from '../src/common/vehicle-bop';
import {
  PRESET_LIVERIES,
  buildCustomLiveryTheme,
  getDefaultLiveryIndexForVehicle,
  VehicleModelAdapter,
} from '../src/host/render/livery-system';
import { applyCompoundToWheelRig } from '../src/host/render/tyre-visuals';
import type { CarSetup, VehicleTelemetry } from '../src/common/types';
import {
  P963_VEHICLE_ID,
  P963_LIVERIES,
  P963_WRAP_BOUNDS,
  P963Cockpit,
  P963VisualController,
} from '../src/vehicles/porsche-963';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    throw new Error(msg);
  }
}

interface GltfJson {
  nodes?: { name?: string; mesh?: number; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes?: { primitives?: { attributes?: { POSITION?: number } }[] }[];
  accessors?: { min?: number[]; max?: number[] }[];
}

function testGlbScaleAndNodes(): void {
  const glbPath = path.resolve('public/assets/cars', P963_VEHICLE_ID, 'model.glb');
  assert(fs.existsSync(glbPath), `Porsche 963 GLB exists at ${glbPath}`);
  const buf = fs.readFileSync(glbPath);
  assert(buf.readUInt32LE(0) === 0x46546c67, 'Valid GLB binary magic');

  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as GltfJson;

  const names = new Set((gltf.nodes ?? []).map((n) => (n.name ?? '').toLowerCase()));
  for (const req of [
    'chassis_body',
    'group_dynamics',
    'wheel_node_fl',
    'wheel_node_fr',
    'wheel_node_rl',
    'wheel_node_rr',
    'spin_node_fl',
    'spin_node_fr',
    'spin_node_rl',
    'spin_node_rr',
  ]) {
    assert(names.has(req), `GLB contains required node '${req}'`);
  }

  // Validate exact bounds from import-manifest.json (Draco-compressed GLB keeps raw bytes encoded)
  const manifestPath = path.resolve('public/assets/cars', P963_VEHICLE_ID, 'import-manifest.json');
  assert(fs.existsSync(manifestPath), `import-manifest.json exists at ${manifestPath}`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    mb: number;
    tris: number;
    bounds: { min: [number, number, number]; max: [number, number, number]; size: [number, number, number] };
  };
  const [w, h, l] = manifest.bounds.size;
  console.log(
    `[test-p963] GLB 1:1 dimensions (Draco): L=${l.toFixed(3)}m, W=${w.toFixed(3)}m, H=${h.toFixed(3)}m (${(buf.byteLength / 1048576).toFixed(2)} MB, ${manifest.tris} tris)`
  );
  assert(l >= 4.95 && l <= 5.2, `Length in [4.95, 5.20]m (got ${l.toFixed(3)}m)`);
  assert(w >= 1.9 && w <= 2.2, `Width in [1.90, 2.20]m (got ${w.toFixed(3)}m)`);
  assert(h >= 0.95 && h <= 1.45, `Height in [0.95, 1.45]m (got ${h.toFixed(3)}m)`);
  assert(Math.abs(manifest.bounds.min[1]) < 0.02, `Tire bottoms rest on y=0 (got min.y=${manifest.bounds.min[1].toFixed(4)})`);
}

function testRegistryLiveriesAndVisuals(): void {
  const entry = VehicleRegistry.getVehicle(P963_VEHICLE_ID);
  assert(entry.id === P963_VEHICLE_ID, 'Porsche 963 registered in VehicleRegistry');
  assert(entry.class === 'Hypercar' && entry.category === 'prototype', 'Hypercar/prototype classification');
  assert(getCarContent(P963_VEHICLE_ID).status === 'available', 'Porsche 963 status is available');

  const bops = getVehicleBoPOverlays(P963_VEHICLE_ID);
  assert(bops.length === 2, `Expected 2 BoP overlays (WEC + IMSA), got ${bops.length}`);
  assert(!entry.activeAero, 'No activeAero on LMDh Hypercar');
  assert(Boolean(entry.ers), 'Bosch MGU-K ERS config present');

  const defaultIdx = getDefaultLiveryIndexForVehicle(P963_VEHICLE_ID, entry.class);
  assert(
    PRESET_LIVERIES[defaultIdx]?.id === 'porsche_penske_6',
    `Default livery must be porsche_penske_6 (got ${PRESET_LIVERIES[defaultIdx]?.id})`
  );
  assert(
    P963_LIVERIES.length >= 1 && P963_LIVERIES[0].preserveOriginalTextures === true,
    'Porsche 963 factory livery must preserve original Sketchfab textures'
  );

  // Exercise livery adapter + custom Penske pattern
  const dummyModel = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.8, 5.0), new THREE.MeshStandardMaterial({ name: 'chassis_paint' }));
  body.name = 'hood_paint_center';
  const rainLight = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.02), new THREE.MeshStandardMaterial({ name: 'p963_rain_light_mat' }));
  rainLight.name = 'p963_rain_light_emissive';
  dummyModel.add(body, rainLight);

  const paintMat = new THREE.MeshPhysicalMaterial();
  const calMat = new THREE.MeshStandardMaterial();
  const rimMat = new THREE.MeshStandardMaterial();
  const epMat = new THREE.MeshStandardMaterial();

  for (const liv of P963_LIVERIES) {
    VehicleModelAdapter.applyLivery(dummyModel, liv, paintMat, calMat, rimMat, epMat, liv.carNumber, P963_WRAP_BOUNDS);
  }
  const customTheme = buildCustomLiveryTheme(
    {
      primaryColor: '#0f172a',
      secondaryColor: '#dc2626',
      accentColor: '#facc15',
      rimColor: '#e2e8f0',
      caliperColor: '#22c55e',
      carbonFinish: 'gloss',
      decalType: 'penske',
    },
    P963_VEHICLE_ID,
    '96'
  );
  VehicleModelAdapter.applyLivery(dummyModel, customTheme, paintMat, calMat, rimMat, epMat, '96', P963_WRAP_BOUNDS);

  // Cockpit + Visual controller (real GLB supplies mirrors/canopy; procedural rig supplies wheel/LCD)
  const cockpit = new P963Cockpit();
  assert(Boolean(cockpit.steeringWheelGroup), 'P963Cockpit has animated steering wheel group');
  const visuals = new P963VisualController();
  visuals.attachModel(dummyModel);

  const mockTelemetry = {
    speedKmh: 280,
    rpm: 8100,
    rpmRatio: 0.92,
    gear: 6,
    isShiftLightActive: true,
    isAbsActive: false,
    isTcActive: false,
    steerAngleDeg: 0,
    engineTorqueNm: 560,
    wheelSlipAngle: [0, 0, 0, 0],
    wheelSlipRatio: [0, 0, 0, 0],
    suspensionCompression: [0, 0, 0, 0],
    lateralG: 0,
    longitudinalG: 0,
    lapTimeSeconds: 0,
    bestLapSeconds: null,
    sprint0to100Time: null,
    ersBatterySoc: 0.72,
    ersDeployKw: 0,
    ersHarvestKw: 185,
    ersHarvesting: true,
    ersMode: 'balanced',
    rttMs: 0,
  } as VehicleTelemetry;
  cockpit.update(mockTelemetry, 12, 0.016);
  visuals.update(mockTelemetry, 0.02);
  const rainMat = rainLight.material as THREE.MeshStandardMaterial;
  assert(rainMat.emissiveIntensity > 3.0, `Rain/harvest LED pulses bright on harvest (got ${rainMat.emissiveIntensity})`);
  cockpit.dispose();

  // Michelin compound tyre viewmodels
  const wheelSpin = new THREE.Group();
  const tireMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.355, 0.355, 0.31, 24).rotateZ(Math.PI / 2),
    new THREE.MeshStandardMaterial({ name: 'tire_rubber' })
  );
  tireMesh.name = 'tire_fl';
  wheelSpin.add(tireMesh);
  for (const c of ['slick_soft', 'slick_medium', 'slick_hard', 'intermediate', 'wet'] as CarSetup['tireCompound'][]) {
    applyCompoundToWheelRig(wheelSpin, c, true, 0.355, 0.31, 'michelin');
    const overlay = wheelSpin.getObjectByName('Tyre_Compound_Overlay');
    const outer = overlay?.getObjectByName('Tyre_Sidewall_Ring_Outer') as THREE.Mesh;
    const matName = (outer?.material as THREE.MeshStandardMaterial)?.name ?? '';
    assert(matName === `Tyre_Sidewall_michelin_${c}`, `Expected Michelin sidewall mat for ${c}, got ${matName}`);
    const sleeve = overlay?.getObjectByName('Tyre_Grooved_Tread_Sleeve');
    const expectGrooved = c === 'intermediate' || c === 'wet';
    assert(Boolean(sleeve?.visible) === expectGrooved, `Grooved tread sleeve matches ${c}`);
  }
  console.log('[test-p963] Registry, BoP, 8 liveries, Penske custom wrap, cockpit, LED beacon & Michelin tyres PASS');
}

async function testHeadlessPhysics(): Promise<void> {
  const pw = new PhysicsWorld();
  await pw.init();
  const { world, rapier: RAPIER } = pw;
  // Wide flat proving-ground tarmac slab
  const gb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const groundDesc = RAPIER.ColliderDesc.cuboid(10000, 0.5, 10000).setTranslation(0, -0.5, 0).setFriction(1.0);
  world.createCollider(groundDesc, gb);

  const profile = VehicleRegistry.getVehicle(P963_VEHICLE_ID);
  const car = new RaycastVehicle(world, RAPIER, profile, { x: 0, y: 0.65, z: 0 }, 0);
  assert(!car.hasActiveAero(), 'car.hasActiveAero() is false');
  assert(car.hasErs(), 'car.hasErs() is true');
  assert(Boolean(car.getLmdhHybrid()), 'LMDh Bosch hybrid controller attached');
  assert(!car.getF1Systems(), 'F1 systems controller not attached to 963');

  const dt = 1 / 240;
  const stepCar = (throttle: number, brake: number, steer: number, handbrake = false, mode: 'keyboard' | 'wheel' = 'keyboard') => {
    car.step(dt, steer, throttle, brake, handbrake, mode, 0);
    pw.step();
    return car.getTelemetry();
  };

  // Settle suspension
  for (let i = 0; i < 180; i++) stepCar(0, 0, 0);

  // 1. Straight-line acceleration & top speed test (attack mode)
  car.setErsMode('attack');
  let t0to100: number | null = null;
  let t0to200: number | null = null;
  let topSpeedKmh = 0;
  let maxDeployKw = 0;
  for (let i = 0; i < 240 * 32; i++) {
    const tel = stepCar(1, 0, 0);
    const t = i * dt;
    if (t0to100 === null && tel.speedKmh >= 100) t0to100 = t;
    if (t0to200 === null && tel.speedKmh >= 200) t0to200 = t;
    if (tel.speedKmh > topSpeedKmh) topSpeedKmh = tel.speedKmh;
    if ((tel.ersDeployKw ?? 0) > maxDeployKw) maxDeployKw = tel.ersDeployKw ?? 0;
    assert(tel.activeAeroMode === undefined, 'No activeAeroMode emitted in telemetry');
  }
  const drainedSoc = car.getLmdhHybrid()!.getBatterySoc();
  console.log(
    `[test-p963] Accel: 0-100=${t0to100?.toFixed(2)}s, 0-200=${t0to200?.toFixed(2)}s, top=${topSpeedKmh.toFixed(1)} km/h, maxDeploy=${maxDeployKw}kW, postPullSoC=${(drainedSoc * 100).toFixed(1)}%`
  );
  assert(t0to100 !== null && t0to100 >= 2.1 && t0to100 <= 3.8, `0-100 in [2.1, 3.8]s (got ${t0to100?.toFixed(2)}s)`);
  assert(t0to200 !== null && t0to200 >= 5.5 && t0to200 <= 9.2, `0-200 in [5.5, 9.2]s (got ${t0to200?.toFixed(2)}s)`);
  assert(topSpeedKmh >= 318 && topSpeedKmh <= 332, `Top speed in [318, 332] km/h (got ${topSpeedKmh.toFixed(1)} km/h)`);
  assert(maxDeployKw <= 70 && maxDeployKw >= 40, `Deploy kW capped <= 70 kW (got ${maxDeployKw} kW)`);
  assert(drainedSoc < 0.98, `Battery drained during full-throttle attack pull (${(drainedSoc * 100).toFixed(1)}%)`);

  // 2. Heavy braking regen harvest + trail-braking stability check
  let maxHarvestKw = 0;
  let maxAbsYawRate = 0;
  for (let i = 0; i < 240 * 3.0; i++) {
    const tel = stepCar(0, 1, 0.45);
    if ((tel.ersHarvestKw ?? 0) > maxHarvestKw) maxHarvestKw = tel.ersHarvestKw ?? 0;
    const ang = car.chassisBody.angvel();
    maxAbsYawRate = Math.max(maxAbsYawRate, Math.abs(ang.y));
    if (tel.speedKmh < 75) break;
  }
  const postBrakeSoc = car.getLmdhHybrid()!.getBatterySoc();
  console.log(
    `[test-p963] Trail-brake: maxHarvest=${maxHarvestKw}kW, postBrakeSoC=${(postBrakeSoc * 100).toFixed(1)}%, maxYawRate=${maxAbsYawRate.toFixed(2)} rad/s`
  );
  assert(maxHarvestKw > 100 && maxHarvestKw <= 205, `Braking harvest in (100, 205] kW (got ${maxHarvestKw} kW)`);
  assert(postBrakeSoc > drainedSoc, 'Battery regenerated under braking');
  assert(maxAbsYawRate < 2.1, `Stable trail-braking yaw rate < 2.1 rad/s (got ${maxAbsYawRate.toFixed(2)})`);

  // 3. Recovery respawn preserves SoC + fuel + tyres; full reset restores 100% SoC
  car.getLmdhHybrid()!.setBatteryEnergyMj(2.1);
  const savedSoc = car.getLmdhHybrid()!.getBatterySoc();
  car.fuelLiters = 42;
  car.wheels[0].tireWear = 0.25;
  car.respawn(0, 0.65, 0, 0, undefined, { resetConsumables: false });
  assert(Math.abs(car.getLmdhHybrid()!.getBatterySoc() - savedSoc) < 1e-6, 'respawn(false) preserves hybrid SoC');
  assert(Math.abs(car.fuelLiters - 42) < 1e-6, 'respawn(false) preserves fuel');
  assert(Math.abs(car.wheels[0].tireWear - 0.25) < 1e-6, 'respawn(false) preserves tire wear');

  car.respawn(0, 0.65, 0, 0, undefined, { resetConsumables: true });
  assert(Math.abs(car.getLmdhHybrid()!.getBatterySoc() - 1.0) < 1e-6, 'respawn(true) restores 100% SoC');

  // 4. High-speed steady cornering grip (cleanly between GT3 and F1)
  for (let i = 0; i < 120; i++) stepCar(0, 0, 0);
  car.setErsMode('balanced');
  for (let i = 0; i < 240 * 8.0; i++) {
    const tel = stepCar(1, 0, 0);
    if (tel.speedKmh >= 225) break;
  }
  let peakLatG = 0;
  let peakTelemetryLatG = 0;
  let lastTelLatG = 0;
  let lastKinematicLatG = 0;
  for (let i = 0; i < 240 * 2.5; i++) {
    const tel = stepCar(0.85, 0, 0.72);
    // True centripetal lateral G (right-turn-positive): -(v_forward * yawRate) / g
    const trueLatG = -((tel.speedKmh / 3.6) * car.chassisBody.angvel().y) / 9.81;
    peakLatG = Math.max(peakLatG, Math.abs(trueLatG));
    peakTelemetryLatG = Math.max(peakTelemetryLatG, Math.abs(tel.lateralG));
    lastTelLatG = tel.lateralG;
    lastKinematicLatG = trueLatG;
  }
  console.log(
    `[test-p963] High-speed cornering peakLatG=${peakLatG.toFixed(2)} G, peakTelemetryLatG=${peakTelemetryLatG.toFixed(2)} G, steadyTel=${lastTelLatG.toFixed(2)} G vs kinematic=${lastKinematicLatG.toFixed(2)} G`
  );
  assert(peakLatG >= 2.0 && peakLatG < 5.0, `Peak cornering G in [2.0, 5.0) (got ${peakLatG.toFixed(2)} G)`);
  assert(
    peakTelemetryLatG >= 2.0 && peakTelemetryLatG < 4.4,
    `Peak telemetry.lateralG in [2.0, 4.4) (got ${peakTelemetryLatG.toFixed(2)} G)`
  );
  assert(lastTelLatG > 1.5, `Steady-state right-turn telemetry.lateralG > 1.5 G (got ${lastTelLatG.toFixed(2)} G)`);
  assert(
    Math.abs(lastTelLatG - lastKinematicLatG) < 0.4,
    `Steady-state telemetry.lateralG (${lastTelLatG.toFixed(2)} G) matches kinematic (${lastKinematicLatG.toFixed(2)} G) within 0.4 G`
  );

  // 5. Spacebar must NOT trigger F1 donut spin mode
  car.respawn(0, 0.65, 0, 0, undefined, { resetConsumables: true });
  for (let i = 0; i < 120; i++) stepCar(0, 0, 0);
  let maxDonutYaw = 0;
  for (let i = 0; i < 240 * 1.5; i++) {
    stepCar(1, 0, 1, true);
    maxDonutYaw = Math.max(maxDonutYaw, Math.abs(car.chassisBody.angvel().y));
  }
  console.log(`[test-p963] Spacebar non-donut check: maxYaw=${maxDonutYaw.toFixed(2)} rad/s`);
  assert(maxDonutYaw < 1.2, `Spacebar does not trigger F1 donut spin mode (got ${maxDonutYaw.toFixed(2)} rad/s)`);

  console.log('[test-p963] Headless physics suite PASS');
}

async function main(): Promise<void> {
  testGlbScaleAndNodes();
  testRegistryLiveriesAndVisuals();
  await testHeadlessPhysics();
  console.log('✅ ALL PORSCHE 963 LMDh CHECKS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
