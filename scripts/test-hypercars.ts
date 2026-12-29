import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { getCarContent } from '../src/common/content-registry';
import {
  PRESET_LIVERIES,
  getCompatibleLiveryIndices,
  vehiclePreservesOriginalTextures,
} from '../src/host/render/livery-system';

const HYPERCAR_IDS = [
  'porsche_963_lmdh',
  'ferrari_499p',
  'toyota_gr010',
  'cadillac_v_series_r',
  'bmw_m_hybrid_v8',
  'acura_arx_06',
  'alpine_a424',
  'peugeot_9x8_2024',
  'lamborghini_sc63',
] as const;

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    throw new Error(msg);
  }
}

function checkGlbAndRegistry(): void {
  for (const id of HYPERCAR_IDS) {
    const content = getCarContent(id);
    assert(content.status === 'available', `${id} must be available in CAR_CONTENT`);
    const entry = VehicleRegistry.getVehicle(id);
    assert(Boolean(entry.ers), `${id} must include ERS/MGU-K hybrid config`);
    assert(
      vehiclePreservesOriginalTextures(id, entry.class),
      `${id} must preserve original Sketchfab factory textures`
    );
    const compatible = getCompatibleLiveryIndices(id, entry.class);
    assert(
      compatible.length >= 1 && Boolean(PRESET_LIVERIES[compatible[0]]?.preserveOriginalTextures),
      `${id} default livery must preserve original factory textures (got ${compatible.length})`
    );

    const glbPath = path.resolve('public', entry.modelPath.replace(/^\//, ''));
    assert(fs.existsSync(glbPath), `${id} GLB missing at ${glbPath}`);
    const buf = fs.readFileSync(glbPath);
    assert(buf.readUInt32LE(0) === 0x46546c67, `${id} invalid GLB magic`);
    const sizeMb = buf.byteLength / 1048576;
    assert(sizeMb <= 12, `${id} GLB exceeds 12 MB (${sizeMb.toFixed(2)} MB)`);

    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as {
      extensionsRequired?: string[];
      nodes?: { name?: string; children?: number[]; mesh?: number }[];
      meshes?: { primitives?: { attributes?: { POSITION?: number } }[] }[];
      accessors?: { min?: [number, number, number]; max?: [number, number, number] }[];
      images?: unknown[];
    };
    assert(
      Boolean(gltf.extensionsRequired?.includes('KHR_draco_mesh_compression')),
      `${id} GLB should be Draco-compressed`
    );
    const nodes = gltf.nodes ?? [];
    const meshes = gltf.meshes ?? [];
    const accessors = gltf.accessors ?? [];
    const names = new Set(nodes.map((n) => (n.name ?? '').toLowerCase()));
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
      assert(names.has(req), `${id} GLB missing required node '${req}'`);
    }

    for (const corner of ['FL', 'FR', 'RL', 'RR'] as const) {
      const spinNode = nodes.find((n) => n.name === `Spin_Node_${corner}`);
      assert(Boolean(spinNode), `${id} missing Spin_Node_${corner}`);
      let minY = Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const chIdx of spinNode!.children ?? []) {
        const ch = nodes[chIdx];
        if (ch?.mesh === undefined) continue;
        const posIdx = meshes[ch.mesh]?.primitives?.[0]?.attributes?.POSITION;
        const acc = posIdx !== undefined ? accessors[posIdx] : undefined;
        if (!acc?.min || !acc?.max) continue;
        minY = Math.min(minY, acc.min[1]);
        maxY = Math.max(maxY, acc.max[1]);
        minZ = Math.min(minZ, acc.min[2]);
        maxZ = Math.max(maxZ, acc.max[2]);
      }
      assert(Number.isFinite(minY) && Number.isFinite(minZ), `${id} Spin_Node_${corner} has no mesh bounds`);
      const cy = 0.5 * (minY + maxY);
      const cz = 0.5 * (minZ + maxZ);
      assert(
        Math.abs(cy) <= 0.08 && Math.abs(cz) <= 0.08,
        `${id} Spin_Node_${corner} center off by (${cy.toFixed(3)}, ${cz.toFixed(3)}) m (> 0.08 m)`
      );
    }

    const manifestPath = path.resolve(path.dirname(glbPath), 'import-manifest.json');
    assert(fs.existsSync(manifestPath), `${id} missing import-manifest.json`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      tris: number;
      wheelParts: Record<string, number>;
      bounds: { size: [number, number, number] };
    };
    const [w, h, l] = manifest.bounds.size;
    assert(w >= 1.85 && w <= 2.25 && h >= 0.9 && h <= 1.45 && l >= 4.7 && l <= 5.2,
      `${id} bounds out of 1:1 range: ${w}x${h}x${l}m`);
    assert(Object.values(manifest.wheelParts).every((c) => c > 0),
      `${id} missing wheel meshes on a corner: ${JSON.stringify(manifest.wheelParts)}`);
    console.log(
      `  ✅ ${id.padEnd(20)} ${sizeMb.toFixed(2)}MB  ${String(manifest.tris).padStart(6)} tris  ${w.toFixed(2)}×${h.toFixed(2)}×${l.toFixed(2)}m`
    );
  }
}

async function sweepPhysics(): Promise<void> {
  const pw = new PhysicsWorld();
  await pw.init();
  const gb = pw.world.createRigidBody(pw.rapier.RigidBodyDesc.fixed());
  pw.world.createCollider(
    pw.rapier.ColliderDesc.cuboid(10000, 0.5, 10000).setTranslation(0, -0.5, 0).setFriction(1.0),
    gb
  );

  const dt = 1 / 240;
  for (const id of HYPERCAR_IDS) {
    const profile = VehicleRegistry.getVehicle(id);
    const car = new RaycastVehicle(pw.world, pw.rapier, profile, { x: 0, y: 0.65, z: 0 }, 0);
    assert(car.hasErs(), `${id} hasErs() should be true`);
    assert(!car.hasActiveAero(), `${id} hasActiveAero() should be false`);

    for (let i = 0; i < 120; i++) {
      car.step(dt, 0, 0, 0, false, 'keyboard', 0);
      pw.step();
    }
    car.setErsMode('attack');
    let vmax = 0;
    let maxDeploy = 0;
    for (let i = 0; i < 240 * 24; i++) {
      car.step(dt, 0, 1, 0, false, 'keyboard', 0);
      pw.step();
      const tel = car.getTelemetry();
      if (tel.speedKmh > vmax) vmax = tel.speedKmh;
      if ((tel.ersDeployKw ?? 0) > maxDeploy) maxDeploy = tel.ersDeployKw ?? 0;
    }
    let maxHarvest = 0;
    for (let i = 0; i < 240 * 2; i++) {
      car.step(dt, 0, 0, 1, false, 'keyboard', 0);
      pw.step();
      const tel = car.getTelemetry();
      if ((tel.ersHarvestKw ?? 0) > maxHarvest) maxHarvest = tel.ersHarvestKw ?? 0;
    }

    const hyb = car.getLmdhHybrid()!;
    hyb.setBatteryEnergyMj(2.0);
    const savedSoc = hyb.getBatterySoc();
    car.respawn(0, 0.65, 0, 0, undefined, { resetConsumables: false });
    assert(Math.abs(hyb.getBatterySoc() - savedSoc) < 1e-6, `${id} respawn(false) must preserve hybrid SoC`);
    car.respawn(0, 0.65, 0, 0, undefined, { resetConsumables: true });
    assert(Math.abs(hyb.getBatterySoc() - 1.0) < 1e-6, `${id} respawn(true) must restore 100% SoC`);

    pw.world.removeRigidBody(car.chassisBody);
    console.log(
      `  ✅ ${id.padEnd(20)} Vmax=${vmax.toFixed(1)} km/h  deploy=${maxDeploy}kW  harvest=${maxHarvest}kW`
    );
    assert(vmax >= 310 && vmax <= 336, `${id} Vmax out of Hypercar window: ${vmax.toFixed(1)} km/h`);
    assert(maxDeploy >= 40 && maxDeploy <= 70, `${id} deploy kW unexpected: ${maxDeploy}`);
    assert(maxHarvest >= 100 && maxHarvest <= 205, `${id} harvest kW unexpected: ${maxHarvest}`);
  }
  void THREE;
}

async function main(): Promise<void> {
  console.log('=== 9-HYPERCAR FACTORY GLB & PHYSICS AUDIT ===');
  checkGlbAndRegistry();
  await sweepPhysics();
  console.log('✅ ALL 9 HYPERCARS VERIFIED (DRACO GLB, FACTORY TEXTURES, HYBRID PHYSICS)');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
