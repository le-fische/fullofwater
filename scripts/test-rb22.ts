import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as THREE from 'three';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { TrackDryingLine } from '../src/host/physics/drying-line';
import { KeyboardSteeringFilter } from '../src/host/physics/keyboard-steering';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { getCarContent } from '../src/common/content-registry';
import { VehicleModelAdapter, buildCustomLiveryTheme } from '../src/host/render/livery-system';
import { cloneVehicleModel } from '../src/host/render/vehicle-model-cache';
import { applyCompoundToWheelRig } from '../src/host/render/tyre-visuals';
import type { CarSetup } from '../src/common/types';
import {
  RB22_VEHICLE_ID,
  RB22_LIVERIES,
  RB22_WRAP_BOUNDS,
  Rb22Cockpit,
  Rb22VisualController,
  backupOriginalModelState,
} from '../src/vehicles/redbull-rb22';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    throw new Error(msg);
  }
}

interface GltfJson {
  scenes?: { nodes?: number[] }[];
  scene?: number;
  nodes?: { name?: string; mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] }[];
  meshes?: {
    name?: string;
    primitives?: {
      material?: number;
      attributes?: { POSITION?: number };
      extensions?: { KHR_draco_mesh_compression?: { bufferView: number } };
    }[];
  }[];
  accessors?: { min?: number[]; max?: number[] }[];
  materials?: { name?: string }[];
  bufferViews?: { byteOffset?: number; byteLength: number }[];
}

async function testGlbAndDraco(): Promise<void> {
  const glbPath = path.resolve('public/assets/cars', RB22_VEHICLE_ID, 'model.glb');
  assert(fs.existsSync(glbPath), `RB22 GLB exists at ${glbPath}`);
  const buf = fs.readFileSync(glbPath);
  const sizeMb = buf.byteLength / 1048576;
  assert(buf.byteLength <= 12 * 1024 * 1024, `RB22 GLB <= 12 MB (got ${sizeMb.toFixed(2)} MB)`);
  assert(buf.readUInt32LE(0) === 0x46546c67, 'Valid GLB magic');

  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as GltfJson;
  const binChunkStart = 20 + jsonLen + 8;
  const binBuf = buf.subarray(binChunkStart);

  const nodeNames = new Set((gltf.nodes ?? []).map((n) => (n.name ?? '').toLowerCase()));
  for (const req of [
    'group_dynamics',
    'wheel_node_fl',
    'wheel_node_fr',
    'wheel_node_rl',
    'wheel_node_rr',
    'spin_node_fl',
    'spin_node_fr',
    'spin_node_rl',
    'spin_node_rr',
    'wing_flap_front',
    'wing_flap_rear',
    'rb22_chassis_paint',
    'taillight_strip_emissive',
    'taillight_brake_emissive',
    'headlight_emissive_nose',
  ]) {
    assert(nodeNames.has(req), `GLB contains node '${req}'`);
  }
  assert(
    [...nodeNames].some((n) => n.includes('caliper_fl')) &&
      [...nodeNames].some((n) => n.includes('rim_fl')),
    'GLB contains caliper and rim wheel parts'
  );

  // Decode every Draco primitive via public/draco/draco_decoder.js
  const decoderPath = path.resolve('public/draco/draco_decoder.js');
  const code = fs.readFileSync(decoderPath, 'utf8');
  const mod = { exports: {} };
  const fn = new Function(
    'module',
    'exports',
    'require',
    '__dirname',
    '__filename',
    `${code}\nreturn DracoDecoderModule;`
  );
  const cjsRequire = createRequire(import.meta.url);
  const DracoDecoderModule = fn(mod, mod.exports, cjsRequire, path.dirname(decoderPath), decoderPath);
  const draco = await new Promise<any>((resolve) => {
    DracoDecoderModule().then((modInstance: any) => {
      delete modInstance.then;
      resolve(modInstance);
    });
  });

  let decodedPrimitives = 0;
  let totalDecodedTris = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const dracoExt = prim.extensions?.KHR_draco_mesh_compression;
      if (!dracoExt) continue;
      const bv = gltf.bufferViews?.[dracoExt.bufferView];
      assert(Boolean(bv), `Draco bufferView ${dracoExt.bufferView} exists`);
      const off = bv!.byteOffset ?? 0;
      const slice = binBuf.subarray(off, off + bv!.byteLength);

      const dec = new draco.Decoder();
      const decBuf = new draco.DecoderBuffer();
      decBuf.Init(new Int8Array(slice), slice.length);
      const outMesh = new draco.Mesh();
      const status = dec.DecodeBufferToMesh(decBuf, outMesh);
      assert(status.ok(), `Draco decode OK for mesh ${mesh.name}: ${status.error_msg()}`);
      assert(outMesh.num_points() > 0 && outMesh.num_faces() > 0, `Non-empty Draco mesh ${mesh.name}`);
      totalDecodedTris += outMesh.num_faces();
      decodedPrimitives++;
      draco.destroy(outMesh);
      draco.destroy(decBuf);
      draco.destroy(dec);
    }
  }

  assert(decodedPrimitives >= 40, `Decoded ${decodedPrimitives} Draco primitives (>= 40)`);

  // 1:1 FIA 2026 Multiclass Scale & Hardpoint Alignment verification
  const gltfNodes = gltf.nodes ?? [];
  const gltfMeshes = gltf.meshes ?? [];
  const gltfAccessors = gltf.accessors ?? [];
  const posMin = [Infinity, Infinity, Infinity];
  const posMax = [-Infinity, -Infinity, -Infinity];
  const wheelPosMap = new Map<string, [number, number, number]>();
  const mul4 = (a: number[], b: number[]) => {
    const out = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return out;
  };
  const trs4 = (n: NonNullable<GltfJson['nodes']>[number]) => {
    if (n.matrix) return n.matrix;
    const t = n.translation ?? [0, 0, 0];
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
    const s = n.scale ?? [1, 1, 1];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    return [
      (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
      (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
      (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
      t[0], t[1], t[2], 1,
    ];
  };
  const visitNode = (idx: number, pMat: number[]) => {
    const n = gltfNodes[idx];
    if (!n) return;
    const m = mul4(pMat, trs4(n));
    if (n.name?.startsWith('Wheel_Node_')) {
      wheelPosMap.set(n.name, [m[12], m[13], m[14]]);
    }
    if (n.mesh !== undefined) {
      for (const prim of gltfMeshes[n.mesh]?.primitives ?? []) {
        const acc = prim.attributes?.POSITION !== undefined ? gltfAccessors[prim.attributes.POSITION] : undefined;
        if (acc?.min && acc?.max) {
          for (const bx of [acc.min[0], acc.max[0]]) {
            for (const by of [acc.min[1], acc.max[1]]) {
              for (const bz of [acc.min[2], acc.max[2]]) {
                const wx = m[0] * bx + m[4] * by + m[8] * bz + m[12];
                const wy = m[1] * bx + m[5] * by + m[9] * bz + m[13];
                const wz = m[2] * bx + m[6] * by + m[10] * bz + m[14];
                posMin[0] = Math.min(posMin[0], wx); posMax[0] = Math.max(posMax[0], wx);
                posMin[1] = Math.min(posMin[1], wy); posMax[1] = Math.max(posMax[1], wy);
                posMin[2] = Math.min(posMin[2], wz); posMax[2] = Math.max(posMax[2], wz);
              }
            }
          }
        }
      }
    }
    for (const c of n.children ?? []) visitNode(c, m);
  };
  const rootScene = gltf.scenes?.[gltf.scene ?? 0];
  for (const r of rootScene?.nodes ?? []) visitNode(r, [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  const widthM = posMax[0] - posMin[0];
  const heightM = posMax[1] - posMin[1];
  const lengthM = posMax[2] - posMin[2];
  const wheelFL = wheelPosMap.get('Wheel_Node_FL')!;
  const wheelRL = wheelPosMap.get('Wheel_Node_RL')!;
  const wheelbaseGlb = Math.abs(wheelFL[2] - wheelRL[2]);
  const entry = VehicleRegistry.getVehicle(RB22_VEHICLE_ID);
  const frontZPhys = (1.0 - entry.chassis.frontWeightFraction) * entry.chassis.wheelbaseM;
  const frontZModelAligned = wheelFL[2] + entry.modelOffset[2];
  assert(widthM >= 1.85 && widthM <= 1.95, `RB22 1:1 FIA width ${widthM.toFixed(3)} m in [1.85, 1.95]`);
  assert(lengthM >= 5.30 && lengthM <= 5.50, `RB22 1:1 FIA length ${lengthM.toFixed(3)} m in [5.30, 5.50]`);
  assert(heightM >= 1.10 && heightM <= 1.25, `RB22 1:1 FIA height ${heightM.toFixed(3)} m in [1.10, 1.25]`);
  assert(Math.abs(wheelbaseGlb - entry.chassis.wheelbaseM) < 0.015, `GLB wheelbase ${wheelbaseGlb.toFixed(3)} m matches physics ${entry.chassis.wheelbaseM} m`);
  assert(Math.abs(frontZModelAligned - frontZPhys) < 0.005, `Front axle modelOffset alignment delta ${(Math.abs(frontZModelAligned - frontZPhys) * 1000).toFixed(1)} mm < 5 mm`);

  console.log(
    `  ✅ GLB, Draco & 1:1 FIA Scale passed (${sizeMb.toFixed(2)} MB, ${widthM.toFixed(3)}x${lengthM.toFixed(3)}x${heightM.toFixed(3)} m, WB ${wheelbaseGlb.toFixed(3)} m, ${decodedPrimitives} primitives, ${totalDecodedTris} tris)`
  );
}

async function createFlatWorld(): Promise<PhysicsWorld> {
  const pw = new PhysicsWorld();
  await pw.init();
  const gb = pw.world.createRigidBody(pw.rapier.RigidBodyDesc.fixed());
  pw.world.createCollider(
    pw.rapier.ColliderDesc.cuboid(10000, 0.5, 10000).setTranslation(0, -0.5, 0).setFriction(1.0),
    gb
  );
  return pw;
}

async function testPhysicsActiveAeroAndErs(): Promise<void> {
  const entry = VehicleRegistry.getVehicle(RB22_VEHICLE_ID);
  assert(entry.id === RB22_VEHICLE_ID, 'RB22 registered in VehicleRegistry');
  assert(getCarContent(RB22_VEHICLE_ID).status === 'available', 'RB22 available in CAR_CONTENT');

  const dt = 1 / 240;

  // 1. Rest stability + steering yaw symmetry + straight braking
  {
    const pw = await createFlatWorld();
    const v = new RaycastVehicle(pw.world, pw.rapier, entry, { x: 0, y: 0.65, z: 0 }, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 480; i++) {
      v.step(dt, 0, 0, 0, false, 'keyboard', 0);
      pw.step();
    }
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < 240; i++) {
      v.step(dt, 0, 0, 0, false, 'keyboard', 0);
      pw.step();
      const y = v.chassisBody.translation().y;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const q = v.chassisBody.rotation();
    const eul = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w), 'YXZ');
    assert(maxY - minY < 0.005, `Rest jitter ${((maxY - minY) * 1000).toFixed(2)} mm < 5 mm`);
    assert(Math.abs(THREE.MathUtils.radToDeg(eul.z)) < 1.0, 'Rest roll < 1 deg');
    assert(Math.abs(THREE.MathUtils.radToDeg(eul.x)) < 2.0, 'Rest pitch < 2 deg');
    v.dispose();
  }

  // 2. Corner Mode (Z-Mode) vs Straightline Mode (X-Mode) + Aero Balance + Auto-cancel
  const runPull = async (straightline: boolean, boost: boolean, ersMode: 'harvest' | 'balanced' | 'attack') => {
    const pw = await createFlatWorld();
    const v = new RaycastVehicle(pw.world, pw.rapier, entry, { x: 0, y: 0.65, z: 0 }, 0);
    v.setReverseLock(true);
    v.setErsMode(ersMode);
    for (let i = 0; i < 120; i++) {
      v.step(dt, 0, 0, 0, false, 'keyboard', 0);
      pw.step();
    }
    v.setBoostOverride(boost);
    let maxSpeed = 0;
    let aeroBalCorner = 0;
    let aeroBalStraight = 0;
    let sawDeploy = false;
    let sawHighSpeedBoost = false;
    for (let i = 0; i < 7200; i++) {
      const tel = v.getTelemetry();
      if (straightline && tel.speedKmh > 90 && tel.activeAeroMode !== 'straightline') {
        v.setStraightlineMode(true);
      }
      v.step(dt, 0, 1, 0, false, 'keyboard', 0);
      pw.step();
      const after = v.getTelemetry();
      if (after.speedKmh > maxSpeed) maxSpeed = after.speedKmh;
      if (after.speedKmh > 180 && after.activeAeroMode === 'corner' && aeroBalCorner === 0) {
        aeroBalCorner = after.aeroBalanceFrontPct ?? 0;
      }
      if (after.speedKmh > 220 && (after.activeAeroFlapOpen ?? 0) > 0.98 && aeroBalStraight === 0) {
        aeroBalStraight = after.aeroBalanceFrontPct ?? 0;
      }
      if ((after.ersDeployKw ?? 0) > 100) sawDeploy = true;
      if (boost && after.speedKmh > 305 && (after.ersDeployKw ?? 0) >= 320) sawHighSpeedBoost = true;
    }
    const endTel = v.getTelemetry();
    v.dispose();
    return { maxSpeed, endTel, aeroBalCorner, aeroBalStraight, sawDeploy, sawHighSpeedBoost };
  };

  const zPull = await runPull(false, false, 'balanced');
  const xPull = await runPull(true, true, 'attack');
  assert(xPull.sawDeploy, 'ERS deploys electrical power during acceleration');
  assert(xPull.sawHighSpeedBoost, 'Boost/Overtake holds >= 320 kW past 305 km/h');
  assert(
    xPull.maxSpeed - zPull.maxSpeed >= 15,
    `X-Mode + Boost Vmax (${xPull.maxSpeed.toFixed(1)} km/h) >= Z-Mode (${zPull.maxSpeed.toFixed(1)} km/h) + 15 km/h`
  );
  assert(
    zPull.endTel.ersBatterySoc !== undefined && zPull.endTel.ersBatterySoc < 0.95,
    `Battery SoC drained during deploy (${((zPull.endTel.ersBatterySoc ?? 1) * 100).toFixed(1)}%)`
  );
  assert(
    Math.abs(xPull.aeroBalStraight - zPull.aeroBalCorner) < 2.0,
    `Aero balance preserved in X-Mode (${xPull.aeroBalStraight}% vs ${zPull.aeroBalCorner}%)`
  );

  // 3. Auto-cancel X-mode on brake & high steer + ERS harvest + 0% SoC fallback
  {
    const pw = await createFlatWorld();
    const v = new RaycastVehicle(pw.world, pw.rapier, entry, { x: 0, y: 0.65, z: 0 }, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 60; i++) {
      v.step(dt, 0, 0, 0, false, 'keyboard', 0);
      pw.step();
    }
    v.setRollingVelocity({ x: 0, y: 0, z: 65 }, 6, 12500); // ~234 km/h
    v.setStraightlineMode(true);
    for (let i = 0; i < 90; i++) {
      v.step(dt, 0, 1, 0, false, 'keyboard', 0);
      pw.step();
    }
    assert(v.getTelemetry().activeAeroMode === 'straightline', 'X-Mode open at 234 km/h');

    // High steer cancel
    for (let i = 0; i < 96; i++) {
      v.step(dt, 0.85, 1, 0, false, 'keyboard', 0);
      pw.step();
    }
    assert(v.getTelemetry().activeAeroMode === 'corner', 'X-Mode auto-cancels on high steering');

    // Re-open on clean straightaway, then drain battery to 50% and verify braking harvests energy
    v.respawn(0, 0.65, 0, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 60; i++) {
      v.step(dt, 0, 0, 0, false, 'keyboard', 0);
      pw.step();
    }
    v.setRollingVelocity({ x: 0, y: 0, z: 75 }, 7, 13000);
    v.setStraightlineMode(true);
    for (let i = 0; i < 60; i++) {
      v.step(dt, 0, 1, 0, false, 'keyboard', 0);
      pw.step();
    }
    assert(v.getTelemetry().activeAeroMode === 'straightline', 'X-Mode re-opened');
    v.getF1Systems()!.setBatteryEnergyMj(2.0);
    const socBeforeBrake = v.getTelemetry().ersBatterySoc!;
    let sawHarvestLed = false;
    for (let i = 0; i < 240; i++) {
      v.step(dt, 0, 0, 1, false, 'keyboard', 0);
      pw.step();
      if (v.getTelemetry().ersHarvesting) sawHarvestLed = true;
    }
    const afterBrake = v.getTelemetry();
    assert(afterBrake.activeAeroMode === 'corner', 'X-Mode auto-cancels under braking');
    assert(sawHarvestLed, 'Braking triggers ersHarvesting (FIA rear LED flash)');
    assert((afterBrake.ersBatterySoc ?? 0) > socBeforeBrake, 'Braking harvests energy back into 4 MJ battery');

    // 0% SoC fallback -> pure ICE still accelerates cleanly with finite telemetry
    v.getF1Systems()!.setBatteryEnergyMj(0);
    v.setRollingVelocity({ x: 0, y: 0, z: 30 }, 3, 11000);
    for (let i = 0; i < 2400; i++) {
      v.step(dt, 0, 1, 0, false, 'keyboard', 0);
      pw.step();
    }
    const iceTel = v.getTelemetry();
    assert(Number.isFinite(iceTel.speedKmh) && iceTel.speedKmh > 250, `0% SoC pure ICE accelerates cleanly (${iceTel.speedKmh.toFixed(1)} km/h)`);
    assert((iceTel.ersDeployKw ?? 0) === 0, '0% SoC has 0 kW electrical deploy');
    v.dispose();
  }

  // 4. Low/Medium-Speed Lift-Off & Trail-Braking Stability + Straight-Line Braking Power
  {
    const pw = await createFlatWorld();
    const v = new RaycastVehicle(pw.world, pw.rapier, entry, { x: 0, y: 0.65, z: 0 }, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 120; i++) {
      v.step(dt, 0, 0, 0, false, 'keyboard', 0);
      pw.step();
    }

    const measureBetaDeg = () => {
      const lv = v.chassisBody.linvel();
      const rot = v.chassisBody.rotation();
      const fwdX = 2 * (rot.x * rot.z + rot.w * rot.y);
      const fwdZ = 1 - 2 * (rot.x * rot.x + rot.y * rot.y);
      const rightX = 1 - 2 * (rot.y * rot.y + rot.z * rot.z);
      const rightZ = 2 * (rot.x * rot.z - rot.w * rot.y);
      const vf = lv.x * fwdX + lv.z * fwdZ;
      const vl = lv.x * rightX + lv.z * rightZ;
      return Math.abs(Math.atan2(vl, Math.max(1.0, vf)) * (180 / Math.PI));
    };

    // 4a. Lift-off in medium-speed corner at 120 km/h (steer = 0.5, throttle = 0)
    v.setRollingVelocity({ x: 0, y: 0, z: 33.33 }, 3, 11500);
    let maxSideslipLift = 0;
    let maxRearSlipLift = 0;
    for (let i = 0; i < 360; i++) {
      v.step(dt, 0.5, 0, 0, false, 'keyboard', 0);
      pw.step();
      maxSideslipLift = Math.max(maxSideslipLift, measureBetaDeg());
      maxRearSlipLift = Math.max(maxRearSlipLift, Math.abs(v.wheels[2].slipRatio), Math.abs(v.wheels[3].slipRatio));
    }
    assert(maxSideslipLift < 18, `120 km/h lift-off turn sideslip ${maxSideslipLift.toFixed(1)} deg < 18 deg`);
    assert(maxRearSlipLift < 0.25, `120 km/h lift-off rear slip ratio ${maxRearSlipLift.toFixed(2)} < 0.25`);

    // 4b. Trail-braking at 150 km/h (steer = 0.35, brake = 0.9)
    v.respawn(0, 0.55, 0, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 60; i++) { v.step(dt, 0, 0, 0, false, 'keyboard', 0); pw.step(); }
    v.setRollingVelocity({ x: 0, y: 0, z: 41.67 }, 4, 11800);
    let maxSideslipBrake = 0;
    let maxRearSlipBrake = 0;
    for (let i = 0; i < 360; i++) {
      v.step(dt, 0.35, 0, 0.9, false, 'keyboard', 0);
      pw.step();
      maxSideslipBrake = Math.max(maxSideslipBrake, measureBetaDeg());
      maxRearSlipBrake = Math.max(maxRearSlipBrake, Math.abs(v.wheels[2].slipRatio), Math.abs(v.wheels[3].slipRatio));
    }
    assert(maxSideslipBrake < 15, `150 km/h trail-brake sideslip ${maxSideslipBrake.toFixed(1)} deg < 15 deg`);
    assert(maxRearSlipBrake < 0.25, `150 km/h trail-brake rear slip ratio ${maxRearSlipBrake.toFixed(2)} < 0.25`);
    assert(v.getTelemetry().speedKmh < 85, `150 km/h trail-brake slows car decisively (${v.getTelemetry().speedKmh.toFixed(1)} km/h)`);

    // 4c. Straight-line heavy braking from 260 km/h (>= 2.6 G average decel over 1.2s)
    v.respawn(0, 0.55, 0, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 60; i++) { v.step(dt, 0, 0, 0, false, 'keyboard', 0); pw.step(); }
    v.setRollingVelocity({ x: 0, y: 0, z: 72.22 }, 7, 13200);
    const vStart = v.getTelemetry().speedKmh / 3.6;
    for (let i = 0; i < 288; i++) { // 1.2s
      v.step(dt, 0, 0, 1.0, false, 'keyboard', 0);
      pw.step();
    }
    const vEnd = v.getTelemetry().speedKmh / 3.6;
    const avgDecelG = (vStart - vEnd) / (1.2 * 9.81);
    assert(avgDecelG >= 2.6, `260 km/h straight braking decel ${avgDecelG.toFixed(2)} G >= 2.6 G`);
    v.dispose();
  }

  // 5. F1 Low/Medium-Speed Cornering Grip & Repurposed Spacebar Donuts Mode
  {
    const pw = await createFlatWorld();
    const v = new RaycastVehicle(pw.world, pw.rapier, entry, { x: 0, y: 0.65, z: 0 }, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 120; i++) {
      v.step(dt, 0, 0, 0, false, 'keyboard', 0);
      pw.step();
    }

    const runCornerCheck = (targetKmh: number) => {
      v.respawn(0, 0.55, 0, 0);
      v.setReverseLock(true);
      for (let i = 0; i < 60; i++) { v.step(dt, 0, 0, 0, false, 'keyboard', 0); pw.step(); }
      v.setRollingVelocity({ x: 0, y: 0, z: targetKmh / 3.6 }, Math.min(6, Math.max(1, Math.round(targetKmh / 40))), 10000);
      let maxLatG = 0;
      let minAxleFz = Infinity;
      for (let i = 0; i < 360; i++) {
        const curKmh = v.getTelemetry().speedKmh;
        const thr = curKmh < targetKmh ? 0.85 : 0.25;
        v.step(dt, 1.0, thr, 0, false, 'keyboard', 0);
        pw.step();
        if (i > 90) {
          const lv = v.chassisBody.linvel();
          const av = v.chassisBody.angvel();
          const rot = v.chassisBody.rotation();
          const fwdX = 2 * (rot.x * rot.z + rot.w * rot.y);
          const fwdZ = 1 - 2 * (rot.x * rot.x + rot.y * rot.y);
          const vf = lv.x * fwdX + lv.z * fwdZ;
          maxLatG = Math.max(maxLatG, Math.abs(vf * av.y) / 9.81);
          minAxleFz = Math.min(
            minAxleFz,
            v.wheels[0].normalForce + v.wheels[1].normalForce,
            v.wheels[2].normalForce + v.wheels[3].normalForce
          );
        }
      }
      return { maxLatG, minAxleFz };
    };

    const c90 = runCornerCheck(90);
    const c120 = runCornerCheck(120);
    assert(
      c90.maxLatG >= 2.4 && c90.maxLatG <= 3.8 && c90.minAxleFz > 1000,
      `90 km/h F1 cornering ${c90.maxLatG.toFixed(2)} G in [2.4, 3.8] G, planted (${Math.round(c90.minAxleFz)} N)`
    );
    assert(
      c120.maxLatG >= 2.8 && c120.maxLatG <= 4.3 && c120.minAxleFz > 1000,
      `120 km/h F1 cornering ${c120.maxLatG.toFixed(2)} G in [2.8, 4.3] G, planted (${Math.round(c120.minAxleFz)} N)`
    );

    // 5a-2. Monotonic Calibrated 2026 F1 Downforce Curve (with upper caps) + Straight Mode Cut + Keyboard 260 km/h Sweeper
    const df60Z = v.aero.computeForces(60 / 3.6, false, undefined, { frontHeightMm: 46, rearHeightMm: 56 }, { dragReduction: 0, downforceReduction: 0, aeroBalanceDelta: 0 });
    const df100Z = v.aero.computeForces(100 / 3.6, false, undefined, { frontHeightMm: 46, rearHeightMm: 56 }, { dragReduction: 0, downforceReduction: 0, aeroBalanceDelta: 0 });
    const df140Z = v.aero.computeForces(140 / 3.6, false, undefined, { frontHeightMm: 46, rearHeightMm: 56 }, { dragReduction: 0, downforceReduction: 0, aeroBalanceDelta: 0 });
    const df200Z = v.aero.computeForces(200 / 3.6, false, undefined, { frontHeightMm: 46, rearHeightMm: 56 }, { dragReduction: 0, downforceReduction: 0, aeroBalanceDelta: 0 });
    const df300Z = v.aero.computeForces(300 / 3.6, false, undefined, { frontHeightMm: 46, rearHeightMm: 56 }, { dragReduction: 0, downforceReduction: 0, aeroBalanceDelta: 0 });
    const df300X = v.aero.computeForces(300 / 3.6, false, undefined, { frontHeightMm: 46, rearHeightMm: 56 }, { dragReduction: 0.44, downforceReduction: 0.44, aeroBalanceDelta: -0.005 });

    const df60Kg = df60Z.totalDownforceN / 9.81;
    const df100Kg = df100Z.totalDownforceN / 9.81;
    const df140Kg = df140Z.totalDownforceN / 9.81;
    const df200Kg = df200Z.totalDownforceN / 9.81;
    const df300Kg = df300Z.totalDownforceN / 9.81;
    const xCutRatio = df300X.totalDownforceN / df300Z.totalDownforceN;
    assert(df60Kg >= 240 && df60Kg <= 420, `60 km/h F1 downforce ${df60Kg.toFixed(0)} kg in [240, 420] kg`);
    assert(df100Kg >= 420 && df100Kg <= 650, `100 km/h F1 downforce ${df100Kg.toFixed(0)} kg in [420, 650] kg`);
    assert(df200Kg >= 1050 && df200Kg <= 1550, `200 km/h F1 downforce ${df200Kg.toFixed(0)} kg in [1050, 1550] kg`);
    assert(df300Kg >= 2000 && df300Kg <= 2650, `300 km/h F1 downforce ${df300Kg.toFixed(0)} kg in [2000, 2650] kg`);
    assert(
      df60Kg < df100Kg && df100Kg < df140Kg && df140Kg < df200Kg && df200Kg < df300Kg,
      `Monotonic F1 downforce growth (${df60Kg.toFixed(0)} < ${df100Kg.toFixed(0)} < ${df140Kg.toFixed(0)} < ${df200Kg.toFixed(0)} < ${df300Kg.toFixed(0)} kg)`
    );
    assert(xCutRatio >= 0.48 && xCutRatio <= 0.58, `Straight Mode DF cut ratio ${xCutRatio.toFixed(3)} in [0.48, 0.58]`);

    v.respawn(0, 0.55, 0, 0);
    v.setReverseLock(true);
    const ksf = new KeyboardSteeringFilter();
    for (let i = 0; i < 60; i++) { v.step(dt, 0, 0, 0, false, 'keyboard', 0); pw.step(); }
    v.setRollingVelocity({ x: 0, y: 0, z: 260 / 3.6 }, 7, 11500);
    let maxKbLatG = 0;
    let minKbFz = Infinity;
    for (let i = 0; i < 420; i++) {
      const curKmh = v.getTelemetry().speedKmh;
      const steerCmd = ksf.step(dt, false, true, curKmh);
      v.step(dt, steerCmd, 1.0, 0, false, 'keyboard', 0);
      pw.step();
      if (i > 120) {
        const lv = v.chassisBody.linvel();
        const av = v.chassisBody.angvel();
        const rot = v.chassisBody.rotation();
        const fwdX = 2 * (rot.x * rot.z + rot.w * rot.y);
        const fwdZ = 1 - 2 * (rot.x * rot.x + rot.y * rot.y);
        const vf = lv.x * fwdX + lv.z * fwdZ;
        maxKbLatG = Math.max(maxKbLatG, Math.abs(vf * av.y) / 9.81);
        minKbFz = Math.min(minKbFz, v.wheels[0].normalForce + v.wheels[1].normalForce, v.wheels[2].normalForce + v.wheels[3].normalForce);
      }
    }
    assert(
      maxKbLatG >= 4.3 && maxKbLatG <= 6.4 && minKbFz > 1000,
      `260 km/h keyboard flat-out sweeper ${maxKbLatG.toFixed(2)} G in [4.3, 6.4] G (${Math.round(minKbFz)} N)`
    );

    // 5a-2b. F1 class parity check (Ferrari SF-26 & Cadillac MAC-26 match RB22 aero/power/handling)
    for (const peerId of ['ferrari_sf26_2026', 'cadillac_mac26_2026'] as const) {
      const peer = VehicleRegistry.getVehicle(peerId);
      assert(peer.aero.downforceClA === entry.aero.downforceClA, `${peerId} downforceClA matches RB22`);
      assert(peer.aero.dragCdA === entry.aero.dragCdA, `${peerId} dragCdA matches RB22`);
      assert(peer.aero.aeroBalanceFront === entry.aero.aeroBalanceFront, `${peerId} aeroBalanceFront matches RB22`);
      assert(peer.specs.powerPS === entry.specs.powerPS, `${peerId} powerPS matches RB22`);
      const pv = new RaycastVehicle(pw.world, pw.rapier, peer, { x: 0, y: 0.55, z: 0 }, 0);
      pv.setReverseLock(true);
      for (let i = 0; i < 60; i++) { pv.step(dt, 0, 0, 0, false, 'keyboard', 0); pw.step(); }
      pv.setRollingVelocity({ x: 0, y: 0, z: 120 / 3.6 }, 3, 10000);
      let pLat = 0;
      for (let i = 0; i < 360; i++) {
        const thr = pv.getTelemetry().speedKmh < 120 ? 0.85 : 0.25;
        pv.step(dt, 1.0, thr, 0, false, 'keyboard', 0);
        pw.step();
        if (i > 90) {
          const lv = pv.chassisBody.linvel();
          const av = pv.chassisBody.angvel();
          const rot = pv.chassisBody.rotation();
          const vf = lv.x * (2 * (rot.x * rot.z + rot.w * rot.y)) + lv.z * (1 - 2 * (rot.x * rot.x + rot.y * rot.y));
          pLat = Math.max(pLat, Math.abs(vf * av.y) / 9.81);
        }
      }
      assert(
        Math.abs(pLat - c120.maxLatG) < 0.05,
        `${peerId} 120 km/h cornering (${pLat.toFixed(2)} G) matches RB22 (${c120.maxLatG.toFixed(2)} G)`
      );
      pv.dispose();
    }

    // 5a-3. Keyboard 100% Brake + Turn Trail-Braking Front-Lock Relief
    v.respawn(0, 0.55, 0, 0);
    v.setReverseLock(true);
    const ksfTrail = new KeyboardSteeringFilter();
    for (let i = 0; i < 60; i++) { v.step(dt, 0, 0, 0, false, 'keyboard', 0); pw.step(); }
    v.setRollingVelocity({ x: 0, y: 0, z: 200 / 3.6 }, 5, 11500);
    let maxTrailFrontSlip = 0;
    let trailLatGSum = 0;
    let trailLatGCount = 0;
    let maxTrailYawRate = 0;
    let minTrailAxleFz = Infinity;
    for (let i = 0; i < 360; i++) {
      const curKmh = v.getTelemetry().speedKmh;
      const steerCmd = ksfTrail.step(dt, false, true, curKmh);
      v.step(dt, steerCmd, 0.0, 1.0, false, 'keyboard', 0);
      pw.step();
      if (i > 30 && curKmh > 70) {
        maxTrailFrontSlip = Math.max(
          maxTrailFrontSlip,
          Math.abs(v.wheels[0].slipRatio),
          Math.abs(v.wheels[1].slipRatio)
        );
        const lv = v.chassisBody.linvel();
        const av = v.chassisBody.angvel();
        const rot = v.chassisBody.rotation();
        const fwdX = 2 * (rot.x * rot.z + rot.w * rot.y);
        const fwdZ = 1 - 2 * (rot.x * rot.x + rot.y * rot.y);
        const vf = lv.x * fwdX + lv.z * fwdZ;
        trailLatGSum += Math.abs(vf * av.y) / 9.81;
        trailLatGCount += 1;
        maxTrailYawRate = Math.max(maxTrailYawRate, Math.abs(av.y));
        minTrailAxleFz = Math.min(
          minTrailAxleFz,
          v.wheels[0].normalForce + v.wheels[1].normalForce,
          v.wheels[2].normalForce + v.wheels[3].normalForce
        );
      }
    }
    const avgTrailLatG = trailLatGCount > 0 ? trailLatGSum / trailLatGCount : 0;
    assert(
      maxTrailFrontSlip < 0.25 && avgTrailLatG >= 3.2 && maxTrailYawRate < 2.2 && minTrailAxleFz > 1000,
      `Keyboard 100% brake + turn trail-braking (maxFrontSlip=${maxTrailFrontSlip.toFixed(3)} < 0.25, avgLatG=${avgTrailLatG.toFixed(2)} >= 3.2, maxYaw=${maxTrailYawRate.toFixed(2)} < 2.2, minFz=${Math.round(minTrailAxleFz)} N)`
    );

    // 5b. Handbrake disabled on F1 at speed (throttle = 0)
    v.respawn(0, 0.55, 0, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 60; i++) { v.step(dt, 0, 0, 0, false, 'keyboard', 0); pw.step(); }
    v.setRollingVelocity({ x: 0, y: 0, z: 33.33 }, 3, 11000);
    let maxSlipHb = 0;
    for (let i = 0; i < 120; i++) {
      v.step(dt, 0.5, 0, 0, true, 'keyboard', 0);
      pw.step();
      maxSlipHb = Math.max(maxSlipHb, Math.abs(v.wheels[2].slipRatio), Math.abs(v.wheels[3].slipRatio));
    }
    assert(maxSlipHb < 0.15, `F1 ignores handbrake caliper lockup (maxRearSlip=${maxSlipHb.toFixed(3)} < 0.15)`);

    // 5c. Donuts Mode (Spacebar + Throttle + Steer Right & Left)
    v.respawn(0, 0.55, 0, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 60; i++) { v.step(dt, 0, 0, 0, false, 'keyboard', 0); pw.step(); }
    const startP = v.chassisBody.translation();
    let cumYawDeg = 0;
    let maxYawRate = 0;
    let maxRpm = 0;
    let maxRearOmega = 0;
    let maxDispM = 0;
    let signedYawRight = 0;
    for (let i = 0; i < 480; i++) {
      v.step(dt, 1.0, 1.0, 0, true, 'keyboard', 0);
      pw.step();
      const av = v.chassisBody.angvel();
      const p = v.chassisBody.translation();
      cumYawDeg += Math.abs(av.y) * dt * (180 / Math.PI);
      maxYawRate = Math.max(maxYawRate, Math.abs(av.y));
      signedYawRight = av.y;
      maxRpm = Math.max(maxRpm, v.getTelemetry().rpm);
      maxRearOmega = Math.max(maxRearOmega, Math.abs(v.wheels[2].angularVelocity));
      maxDispM = Math.max(maxDispM, Math.hypot(p.x - startP.x, p.z - startP.z));
    }
    assert(maxYawRate >= 2.2 && cumYawDeg >= 180, `F1 Donuts rotate cleanly (${cumYawDeg.toFixed(0)} deg in 2s, ${maxYawRate.toFixed(2)} rad/s)`);
    assert(maxDispM < 8.0, `F1 Donuts stay tight on spot (disp=${maxDispM.toFixed(2)} m < 8 m)`);
    assert(v.getTelemetry().gear === 1 && maxRpm >= 12000 && maxRearOmega >= 100, `F1 Donuts rev in 1st (${Math.round(maxRpm)} RPM, omega=${maxRearOmega.toFixed(0)} rad/s)`);

    // Opposite direction (Steer Left)
    v.respawn(0, 0.55, 0, 0);
    v.setReverseLock(true);
    for (let i = 0; i < 60; i++) { v.step(dt, 0, 0, 0, false, 'keyboard', 0); pw.step(); }
    let signedYawLeft = 0;
    for (let i = 0; i < 240; i++) {
      v.step(dt, -1.0, 1.0, 0, true, 'keyboard', 0);
      pw.step();
      signedYawLeft = v.chassisBody.angvel().y;
    }
    assert(signedYawRight * signedYawLeft < 0, `F1 Donuts reverse rotation direction on opposite steer (${signedYawRight.toFixed(2)} vs ${signedYawLeft.toFixed(2)})`);
    v.dispose();
  }

  console.log(
    `  ✅ Physics, Active Aero (Z=${zPull.maxSpeed.toFixed(1)} km/h -> X+Boost=${xPull.maxSpeed.toFixed(1)} km/h), BBW Handling, Low-Speed Downforce, Donuts & ERS passed`
  );
}

function testLiveryCockpitAndVisuals(): void {
  // 1. Dual-mode Livery Preservation
  const root = new THREE.Group();
  const origTex = new THREE.DataTexture(new Uint8Array([19, 32, 61, 255]), 1, 1);
  origTex.needsUpdate = true;
  const origBodyMat = new THREE.MeshStandardMaterial({ name: 'redbull_paint.007', map: origTex });
  const bodyGeo = new THREE.BoxGeometry(1.0, 0.5, 2.0);
  const origUvSnap = (bodyGeo.getAttribute('uv') as THREE.BufferAttribute).clone();
  const bodyMesh = new THREE.Mesh(bodyGeo, origBodyMat);
  bodyMesh.name = 'rb22_chassis_paint';

  const decalMain = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 0.2, 0.2),
    new THREE.MeshStandardMaterial({ name: 'redbull_decals.005' })
  );
  decalMain.name = 'rb22_factory_decal_main';
  const decalNum3 = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 0.2, 0.2),
    new THREE.MeshStandardMaterial({ name: 'redbull_number_3.005' })
  );
  decalNum3.name = 'rb22_factory_decal_num3';

  const fwFlapGroup = new THREE.Group();
  fwFlapGroup.name = 'wing_flap_front';
  const rwFlapGroup = new THREE.Group();
  rwFlapGroup.name = 'wing_flap_rear';
  root.add(bodyMesh, decalMain, decalNum3, fwFlapGroup, rwFlapGroup);

  backupOriginalModelState(root);

  const paintMat = new THREE.MeshPhysicalMaterial();
  const calMat = new THREE.MeshStandardMaterial();
  const rimMat = new THREE.MeshStandardMaterial();
  const endMat = new THREE.MeshStandardMaterial();
  const tailMat = new THREE.MeshStandardMaterial({ emissive: 0xff0000, emissiveIntensity: 1.6 });

  // Factory #3 keeps original material & UVs & decals
  VehicleModelAdapter.applyLivery(root, RB22_LIVERIES[0], paintMat, calMat, rimMat, endMat, '3', RB22_WRAP_BOUNDS);
  assert(bodyMesh.material === origBodyMat, 'Factory livery preserves original Sketchfab material');
  assert(decalMain.visible && decalNum3.visible, 'Factory decals remain visible on #3');

  // Factory-only rule: RB22 ships exclusively authentic Oracle Red Bull Racing liveries (#3 and #6)
  assert(RB22_LIVERIES.length === 2, 'RB22 ships exactly 2 authentic factory liveries (#3 and #6)');
  assert(RB22_LIVERIES.every((l) => l.preserveOriginalTextures), 'All RB22 liveries preserve original factory textures');

  // Custom wrap test (synthesized theme) hides factory decals & applies RB22_WRAP_BOUNDS
  const testWrap = { ...RB22_LIVERIES[0], id: 'rb22_test_wrap', preserveOriginalTextures: false };
  VehicleModelAdapter.applyLivery(root, testWrap, paintMat, calMat, rimMat, endMat, '3', RB22_WRAP_BOUNDS);
  assert(bodyMesh.material === paintMat, 'Custom wrap binds StandardWrapMapper paintMaterial');
  assert(!decalMain.visible && !decalNum3.visible, 'Custom wrap hides factory decals');

  // Switching back to Factory restores original material, UVs & decals
  VehicleModelAdapter.applyLivery(root, RB22_LIVERIES[0], paintMat, calMat, rimMat, endMat, '3', RB22_WRAP_BOUNDS);
  assert(bodyMesh.material === origBodyMat, 'Switching back restores original Sketchfab material');
  const restoredUv = bodyMesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
  assert(
    Math.abs(restoredUv.getX(0) - origUvSnap.getX(0)) < 1e-6 &&
      Math.abs(restoredUv.getY(0) - origUvSnap.getY(0)) < 1e-6,
    'Switching back restores exact original UVs'
  );
  assert(decalMain.visible && decalNum3.visible, 'Switching back restores factory decals');

  // Clone-cycle regression check: template.clone(true) must never break Factory livery restoration
  const clonedInstance = cloneVehicleModel(RB22_VEHICLE_ID, root as THREE.Group)!;
  assert(Boolean(clonedInstance), 'cloneVehicleModel returns cloned RB22 instance');
  VehicleModelAdapter.applyLivery(clonedInstance, RB22_LIVERIES[0], paintMat, calMat, rimMat, endMat, '3', RB22_WRAP_BOUNDS);
  VehicleModelAdapter.applyLivery(clonedInstance, testWrap, paintMat, calMat, rimMat, endMat, '3', RB22_WRAP_BOUNDS);
  VehicleModelAdapter.applyLivery(clonedInstance, RB22_LIVERIES[0], paintMat, calMat, rimMat, endMat, '3', RB22_WRAP_BOUNDS);
  const clonedBody = clonedInstance.getObjectByName('rb22_chassis_paint') as THREE.Mesh;
  assert(
    clonedBody.material !== origBodyMat &&
      (clonedBody.material as THREE.MeshStandardMaterial).name === 'redbull_paint.007' &&
      clonedBody.geometry.getAttribute('uv') instanceof THREE.BufferAttribute,
    'Cloned RB22 survives Factory -> Custom Wrap -> Factory without userData clone crash'
  );

  // 2. Cockpit Shift LEDs + Headless OLED Guard
  const cockpit = new Rb22Cockpit();
  const baseTel = {
    speedKmh: 280,
    rpm: 9000,
    rpmRatio: 0.45,
    gear: 7,
    isShiftLightActive: false,
    isAbsActive: false,
    isTcActive: false,
    steerAngleDeg: 0,
    engineTorqueNm: 350,
    wheelSlipAngle: [0, 0, 0, 0] as [number, number, number, number],
    wheelSlipRatio: [0, 0, 0, 0] as [number, number, number, number],
    suspensionCompression: [0, 0, 0, 0] as [number, number, number, number],
    lateralG: 0,
    longitudinalG: 0,
    lapTimeSeconds: 0,
    bestLapSeconds: null,
    sprint0to100Time: null,
    rttMs: 0,
    activeAeroMode: 'straightline' as const,
    activeAeroFlapOpen: 1.0,
    ersBatterySoc: 0.72,
    ersDeployKw: 350,
    ersHarvestKw: 0,
    ersHarvesting: false,
    ersMode: 'attack' as const,
    ersBoostActive: true,
  };
  cockpit.update(baseTel, 0, 0.016);
  assert(cockpit.getLitShiftLedCount() === 0, '0 shift LEDs lit below 10,500 RPM');
  cockpit.update({ ...baseTel, rpm: 14900 }, 0, 0.016);
  assert(cockpit.getLitShiftLedCount() === 15, 'All 15 shift LEDs lit at 14,900 RPM');
  cockpit.dispose();

  // 3. Visual wing flap articulation & 4 Hz FIA rear harvest LED
  const visuals = new Rb22VisualController();
  visuals.attachModel(root, tailMat);
  visuals.update(baseTel, 0.016);
  assert(fwFlapGroup.rotation.x > 0.2 && rwFlapGroup.rotation.x > 0.35, 'Active Aero articulates front & rear flaps');
  visuals.update({ ...baseTel, ersHarvesting: true }, 0.05);
  const pulseA = tailMat.emissiveIntensity;
  visuals.update({ ...baseTel, ersHarvesting: true }, 0.15);
  const pulseB = tailMat.emissiveIntensity;
  assert(pulseA > 3.0 && pulseB < 1.0, `4 Hz FIA rear harvest LED flashes (${pulseA} -> ${pulseB})`);

  // 4. Factory-only RB22 Presets & Custom Wrapper Restoration Safety Check
  assert(RB22_LIVERIES.length === 2, `Factory-only RB22 livery presets (${RB22_LIVERIES.length} === 2)`);
  const customWrap = buildCustomLiveryTheme(
    {
      primaryColor: '#0f172a',
      secondaryColor: '#ec4899',
      accentColor: '#22d3ee',
      rimColor: '#facc15',
      caliperColor: '#22d3ee',
      carbonFinish: 'gloss',
      decalType: 'stealth',
    },
    RB22_VEHICLE_ID,
    '33'
  );
  VehicleModelAdapter.applyLivery(clonedInstance, customWrap, paintMat, calMat, rimMat, endMat, '33', RB22_WRAP_BOUNDS);
  const clonedDecalMain = clonedInstance.getObjectByName('rb22_factory_decal_main') as THREE.Mesh;
  assert(clonedBody.material === paintMat && !clonedDecalMain.visible, 'Custom 4-color wrap applies onto RB22');
  assert(rimMat.color.getHexString() === 'facc15', 'Custom rim color applied');
  VehicleModelAdapter.applyLivery(clonedInstance, RB22_LIVERIES[0], paintMat, calMat, rimMat, endMat, '3', RB22_WRAP_BOUNDS);
  assert(
    (clonedBody.material as THREE.MeshStandardMaterial).name === 'redbull_paint.007',
    'Switching from Custom 4-color back to Factory restores original Sketchfab material'
  );

  // 5. Compound Tyre Viewmodels (Soft / Med / Hard / Inter / Wet) + Intermediate Wet Physics
  const spinStub = new THREE.Group();
  const baseTire = new THREE.Mesh(
    new THREE.CylinderGeometry(0.354, 0.354, 0.28, 16),
    new THREE.MeshStandardMaterial({ name: 'sidewall.007' })
  );
  baseTire.geometry.rotateZ(Math.PI / 2);
  baseTire.name = 'tire_fl_10';
  spinStub.add(baseTire);
  const allCompounds: CarSetup['tireCompound'][] = ['slick_soft', 'slick_medium', 'slick_hard', 'intermediate', 'wet'];
  for (const comp of allCompounds) {
    applyCompoundToWheelRig(spinStub, comp, true, 0.354, 0.28);
    const outerRing = spinStub.getObjectByName('Tyre_Sidewall_Ring_Outer');
    const treadSleeve = spinStub.getObjectByName('Tyre_Grooved_Tread_Sleeve');
    assert(Boolean(outerRing?.visible), `${comp} mounts visible Pirelli sidewall ring`);
    const expectGrooved = comp === 'intermediate' || comp === 'wet';
    assert(Boolean(treadSleeve?.visible) === expectGrooved, `${comp} grooved tread visibility = ${expectGrooved}`);
  }

  const dl = new TrackDryingLine(1000, 32, 5);
  dl.fillUniformWetness(0.35); // Damp rain
  const slickDamp = dl.evaluateWetGrip(1.0, 200, 0, 190, 'slick_medium').effectiveFrictionMultiplier;
  const interDamp = dl.evaluateWetGrip(1.0, 200, 0, 190, 'intermediate').effectiveFrictionMultiplier;
  assert(interDamp > slickDamp, `Intermediate (${interDamp.toFixed(2)}) outperforms slick (${slickDamp.toFixed(2)}) in damp rain`);
  dl.fillUniformWetness(0.95); // Heavy monsoon standing water
  const interHeavy = dl.evaluateWetGrip(1.0, 200, 0, 190, 'intermediate').effectiveFrictionMultiplier;
  const wetHeavy = dl.evaluateWetGrip(1.0, 200, 0, 190, 'wet').effectiveFrictionMultiplier;
  assert(wetHeavy > interHeavy, `Full Wet (${wetHeavy.toFixed(2)}) outperforms Intermediate (${interHeavy.toFixed(2)}) in deep standing water`);

  console.log('  ✅ Dual/Custom 4-color livery, 5-compound tyre viewmodels, Rb22Cockpit LEDs, and Active Aero visuals passed');
}

async function main(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🏎️  2026 RED BULL RB22 INTEGRATION TEST SUITE');
  console.log('==========================================================\n');
  await testGlbAndDraco();
  await testPhysicsActiveAeroAndErs();
  testLiveryCockpitAndVisuals();
  console.log('\n✅ ALL RB22 INTEGRATION CHECKS PASSED\n');
}

main().catch((err) => {
  console.error('\n❌ RB22 TEST FAILED:', err);
  process.exit(1);
});
