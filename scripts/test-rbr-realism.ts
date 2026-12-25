/**
 * Validation Script: test-rbr-realism.ts
 * Verifies Red Bull Ring (Spielberg, Austria) 1:1 Styria 1m ALS LiDAR + 2024 Spec.
 */
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { rehydrateSplineSamples, type SerializedSplinePoint } from '../src/host/streaming/track-mesh.worker';
import { createTrackSurfaceResolver } from '../src/host/streaming/track-surface-resolver';
import { CircuitTerrain } from '../src/host/render/terrain';
import { TracksideAssetsManager, detectBrakingZones } from '../src/host/render/trackside-assets';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  console.log(`  ✅ ${msg}`);
}

function pointAtOffset(spline: CircuitCenterline, distM: number, driverRightM: number): { x: number; z: number } {
  const w = ((distM % spline.totalLengthM) + spline.totalLengthM) % spline.totalLengthM;
  let best = spline.samples[0], bd = Infinity;
  for (const s of spline.samples) {
    const d = Math.abs(s.distance - w);
    if (d < bd) { bd = d; best = s; }
  }
  return { x: best.position.x - best.binormal.x * driverRightM, z: best.position.z - best.binormal.z * driverRightM };
}

async function main(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🇦🇹 VALIDATION: RED BULL RING 1:1 ALS LiDAR & 2024 REALISM');
  console.log('==========================================================\n');

  await RAPIER.init();
  const assets = await loadCircuitRuntimeAssets('red_bull_ring');
  assert(Boolean(assets.features), 'Loaded Red Bull Ring features.json');
  const features = assets.features!;
  const spline = new CircuitCenterline('red_bull_ring', assets.rawData, assets.config);

  assert(spline.totalLengthM >= 4280 && spline.totalLengthM <= 4340, `Red Bull Ring length ~4.318 km (${spline.totalLengthM.toFixed(1)}m)`);
  assert(Boolean(assets.rawData.lidarSource), `Red Bull Ring uses real Styria 1m ALS LiDAR (${assets.rawData.lidarSource})`);

  let minY = Infinity, maxY = -Infinity, minBank = Infinity, maxBank = -Infinity, maxCrownM = 0;
  for (const s of spline.samples) {
    minY = Math.min(minY, s.elevation);
    maxY = Math.max(maxY, s.elevation);
    const bd = THREE.MathUtils.radToDeg(s.bankingRad);
    minBank = Math.min(minBank, bd);
    maxBank = Math.max(maxBank, bd);
    maxCrownM = Math.max(maxCrownM, s.crownHeightM ?? 0);
  }
  assert(maxY - minY >= 60.0 && maxY - minY <= 68.0, `Red Bull Ring Styrian Alps elevation delta ~63.7m (${(maxY - minY).toFixed(2)}m)`);
  assert(minBank < -1.0 && maxBank > 2.0, `Signed cross-slope banking authentic (${minBank.toFixed(2)}°..+${maxBank.toFixed(2)}°)`);
  assert(maxCrownM >= 0.04, `Drainage crown present (${(maxCrownM * 100).toFixed(1)} cm)`);

  const allJerks: number[] = [];
  const N = spline.samples.length;
  for (let i = 0; i < N; i++) {
    const a = spline.samples[(i - 1 + N) % N];
    const b = spline.samples[i];
    const c = spline.samples[(i + 1) % N];
    allJerks.push(Math.abs(c.position.y - 2 * b.position.y + a.position.y));
  }
  allJerks.sort((a, b) => a - b);
  assert(allJerks[allJerks.length - 1] <= 0.05, `RBR vertical profile smooth (maxJerk=${(allJerks[allJerks.length - 1] * 100).toFixed(2)}cm <= 5cm)`);

  const markers = detectBrakingZones(spline.samples, 'red_bull_ring');
  assert(new Set(markers.map((m) => m.zoneIndex)).size === 6 && markers.length === 20, `RBR has 6 braking zones / 20 boards (got ${markers.length})`);

  const resolve = createTrackSurfaceResolver(spline, features, assets.config);
  const sf = pointAtOffset(spline, 100, 0);
  const t4GravelL = pointAtOffset(spline, 2100, -(7.0 + 6.0));
  const t6GravelR = pointAtOffset(spline, 2600, 6.1 + 6.0);
  const t9GravelL = pointAtOffset(spline, 3660, -(6.75 + 5.0)); // 2024 T9 Rindt gravel strip!
  assert(resolve(sf.x, sf.z) === 'asphalt', 'S/F centerline resolves to asphalt');
  assert(resolve(t4GravelL.x, t4GravelL.z) === 'gravel', 'T4 Schlossgold outer gravel resolves to gravel');
  assert(resolve(t6GravelR.x, t6GravelR.z) === 'gravel', 'T6 Rauch outer gravel resolves to gravel');
  assert(resolve(t9GravelL.x, t9GravelL.z) === 'gravel', '2024 T9 Rindt perimeter gravel resolves to gravel');

  const scene = new THREE.Scene();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const trackside = new TracksideAssetsManager(scene, world, spline.samples, 'red_bull_ring', { skipGenericBridges: true, features });
  assert(trackside.pitBoxes.length === 22 && trackside.garageBays.length === 22, 'RBR builds 22 pit stalls & garages');
  assert(trackside.phase2Stats.f1GridBoxCount === 20 && trackside.phase2Stats.drsZoneCount === 3, 'RBR builds 20 F1 grid boxes & 3 DRS zones');
  assert(trackside.phase3BarrierStats.tecproZones >= 6 && trackside.phase3BarrierStats.tyreWallZones >= 3, 'RBR Phase 3 barriers built');
  assert(trackside.isInPitLane(trackside.pitBoxes[0].centerPos, 4050), 'isInPitLane detects RBR pit box corridor');
  assert(!trackside.isInPitLane(new THREE.Vector3(sf.x, 682, sf.z), 100), 'Main straight centerline NOT in pit lane');

  let draws = 0;
  trackside.group.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) draws++; });
  assert(draws <= 60, `RBR trackside draw calls compact (${draws} <= 60)`);

  // Web Worker parity
  const terrain = new CircuitTerrain(undefined, { circuitId: 'red_bull_ring', dem: assets.dem, trackPointSets: [assets.rawData.points], config: assets.config, features });
  const ser: SerializedSplinePoint[] = spline.samples.map((s) => ({
    distance: s.distance, position: [s.position.x, s.position.y, s.position.z],
    tangent: [s.tangent.x, s.tangent.y, s.tangent.z], normal: [s.normal.x, s.normal.y, s.normal.z],
    binormal: [s.binormal.x, s.binormal.y, s.binormal.z], bankingRad: s.bankingRad,
    hasSignedBanking: s.hasSignedBanking, crownHeightM: s.crownHeightM,
    turnRate: s.turnRate, trackWidth: s.trackWidth, elevation: s.elevation, landmark: s.landmark,
  }));
  const wOpts = { circuitId: 'red_bull_ring', config: assets.config, features, sampleGroundY: (x: number, z: number, fb: number) => terrain.sampleSculptedHeight(x, z, fb) };
  const cA = TrackMeshGenerator.generateChunkRawBuffers(spline.samples, 280, 580, 5, wOpts);
  const cB = TrackMeshGenerator.generateChunkRawBuffers(rehydrateSplineSamples(ser), 280, 580, 5, wOpts);
  let maxDiff = 0;
  for (let i = 0; i < cA.visualPositions.length; i++) maxDiff = Math.max(maxDiff, Math.abs(cA.visualPositions[i] - cB.visualPositions[i]));
  assert(maxDiff === 0, `Web Worker parity exact (${maxDiff.toFixed(5)}m)`);

  terrain.dispose();
  trackside.dispose();
  world.free();
  console.log('\n🎉 All Red Bull Ring 1:1 ALS LiDAR & 2024 Realism Tests Passed!');
}

main().catch((err) => { console.error(err); process.exit(1); });
