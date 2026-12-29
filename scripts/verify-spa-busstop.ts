import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { TracksideAssetsManager } from '../src/host/render/trackside-assets';

async function main(): Promise<void> {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const assets = await loadCircuitRuntimeAssets('spa_francorchamps');
  const spline = new CircuitCenterline('spa_francorchamps', assets.rawData, assets.config);
  const features = assets.features!;

  const total = spline.totalLengthM;
  const nSamples = spline.samples.length;
  const chunks = 4;
  const perChunk = Math.ceil(nSamples / chunks);
  for (let c = 0; c < chunks; c++) {
    const startIdx = Math.max(0, c * perChunk - 20);
    const endIdx = Math.min(nSamples - 1, (c + 1) * perChunk + 20);
    const chunkData = TrackMeshGenerator.generateChunkMesh(
      spline.samples,
      startIdx,
      endIdx,
      25,
      { config: assets.config, features, circuitId: 'spa_francorchamps' }
    );
    const colDesc = RAPIER.ColliderDesc.trimesh(
      chunkData.collisionVertices,
      chunkData.collisionIndices
    ).setFriction(1.0);
    const col = world.createCollider(colDesc);
    (col as any).userData = { tag: `road_chunk_${c}` };
  }

  const dummyScene = new THREE.Scene();
  new TracksideAssetsManager(dummyScene, world, spline.samples, 'spa_francorchamps', {
    features,
    skipGenericBridges: true,
  });

  world.step();

  const distances: number[] = [];
  for (let s = 6700; s < total; s += 1.0) distances.push(s);
  for (let s = 0; s <= 100; s += 1.0) distances.push(s);

  const offsets = [-6.5, -5.5, -4.5, -3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5];
  const prevY = new Map<number, number>();
  let maxStep = 0;
  let maxStepInfo = '';

  const nearestSample = (distM: number) => {
    const w = ((distM % total) + total) % total;
    let best = spline.samples[0];
    let bd = Infinity;
    for (const sp of spline.samples) {
      const d = Math.abs(sp.distance - w);
      if (d < bd) {
        bd = d;
        best = sp;
      }
    }
    return best;
  };

  const nonRoadHits: string[] = [];
  for (const s of distances) {
    const sp = nearestSample(s);
    for (const driverRight of offsets) {
      const qx = sp.position.x - sp.binormal.x * driverRight;
      const qz = sp.position.z - sp.binormal.z * driverRight;
      const qy = sp.position.y + 8.0;
      const ray = new RAPIER.Ray({ x: qx, y: qy, z: qz }, { x: 0, y: -1, z: 0 });
      const hit = world.castRay(ray, 16.0, true);
      if (!hit) continue;
      const hitY = qy - hit.timeOfImpact;
      const deltaY = hitY - sp.position.y;
      const tag = (hit.collider as any).userData?.tag || (hit.collider as any).userData?.surface || 'other';
      if (!String(tag).startsWith('road_chunk_')) {
        nonRoadHits.push(`NONROAD s=${s.toFixed(1)} r=${driverRight.toFixed(1)} hitY=${hitY.toFixed(3)} trackY=${sp.position.y.toFixed(3)} diff=${deltaY.toFixed(3)} tag=${tag} pos=(${qx.toFixed(1)},${qz.toFixed(1)})`);
      }
      const last = prevY.get(driverRight);
      if (last !== undefined) {
        const dy = Math.abs(hitY - last);
        if (dy > maxStep) {
          maxStep = dy;
          maxStepInfo = `s=${s.toFixed(1)} right=${driverRight.toFixed(1)} dy=${dy.toFixed(3)}m (${last.toFixed(3)}->${hitY.toFixed(3)}) tag=${tag}`;
        }
      }
      prevY.set(driverRight, hitY);
    }
  }

  console.log(`Scanned ${distances.length} stations x ${offsets.length} offsets (Spa total=${total.toFixed(1)}m).`);
  console.log(`Max 1m step: ${maxStepInfo}`);
  console.log(`Non-road hits on track surface (${nonRoadHits.length}):`);
  for (const l of nonRoadHits.slice(0, 60)) console.log('  ' + l);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
