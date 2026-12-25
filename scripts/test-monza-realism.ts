/**
 * Validation Script: test-monza-realism.ts
 * Verifies Autodromo Nazionale Monza 1:1 LiDAR + 2024 Spec Revamp.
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
import { GhostCarManager } from '../src/host/gameplay/ghost-car';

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
  console.log('🇮🇹 VALIDATION: MONZA 1:1 LiDAR & 2024 REALISM');
  console.log('==========================================================\n');

  await RAPIER.init();
  const assets = await loadCircuitRuntimeAssets('monza');
  assert(Boolean(assets.features), 'Loaded Monza features.json');
  const features = assets.features!;
  const spline = new CircuitCenterline('monza', assets.rawData, assets.config);

  assert(spline.totalLengthM >= 5760 && spline.totalLengthM <= 5820, `Monza length ~5.793 km (${spline.totalLengthM.toFixed(1)}m)`);
  assert(Boolean(assets.rawData.lidarSource), `Monza uses real bare-earth LiDAR (${assets.rawData.lidarSource})`);

  let minY = Infinity, maxY = -Infinity, maxAbsBankDeg = 0, maxCrownM = 0;
  for (const s of spline.samples) {
    minY = Math.min(minY, s.elevation);
    maxY = Math.max(maxY, s.elevation);
    maxAbsBankDeg = Math.max(maxAbsBankDeg, Math.abs(THREE.MathUtils.radToDeg(s.bankingRad)));
    maxCrownM = Math.max(maxCrownM, s.crownHeightM ?? 0);
  }
  assert(maxY - minY >= 10.0 && maxY - minY <= 20.0, `Monza Parco elevation delta realistic (${(maxY - minY).toFixed(2)}m)`);
  assert(maxAbsBankDeg <= 3.6, `Monza cross-slope banking free of Sopraelevata wall spill (max=${maxAbsBankDeg.toFixed(2)}° <= 3.6°)`);
  assert(maxCrownM >= 0.04, `Monza drainage crown present (${(maxCrownM * 100).toFixed(1)} cm)`);

  const allJerks: number[] = [];
  const N = spline.samples.length;
  for (let i = 0; i < N; i++) {
    const a = spline.samples[(i - 1 + N) % N];
    const b = spline.samples[i];
    const c = spline.samples[(i + 1) % N];
    allJerks.push(Math.abs(c.position.y - 2 * b.position.y + a.position.y));
  }
  allJerks.sort((a, b) => a - b);
  assert(allJerks[allJerks.length - 1] <= 0.05, `Monza vertical profile smooth (maxJerk=${(allJerks[allJerks.length - 1] * 100).toFixed(2)}cm <= 5cm)`);

  const markers = detectBrakingZones(spline.samples, 'monza');
  assert(new Set(markers.map((m) => m.zoneIndex)).size === 6 && markers.length === 22, `Monza has 6 braking zones / 22 boards (got ${markers.length})`);

  const resolve = createTrackSurfaceResolver(spline, features, assets.config);
  const sf = pointAtOffset(spline, 100, 0);
  const t1GravelR = pointAtOffset(spline, 690, 6.0 + 4.5);
  const lesmo1GravelL = pointAtOffset(spline, 2260, -(5.75 + 6.0));
  const ascariGravelR = pointAtOffset(spline, 3690, 6.0 + 6.0);
  const parabolicaTarmacL = pointAtOffset(spline, 5020, -(6.75 + 5.0));
  assert(resolve(sf.x, sf.z) === 'asphalt', 'S/F centerline resolves to asphalt');
  assert(resolve(t1GravelR.x, t1GravelR.z) === 'gravel', '2024 Rettifilo T2 gravel trap resolves to gravel');
  assert(resolve(lesmo1GravelL.x, lesmo1GravelL.z) === 'gravel', 'Lesmo 1 outer gravel resolves to gravel');
  assert(resolve(ascariGravelR.x, ascariGravelR.z) === 'gravel', 'Ascari entry outer gravel resolves to gravel');
  assert(resolve(parabolicaTarmacL.x, parabolicaTarmacL.z) === 'asphalt', 'Parabolica mid-exit tarmac resolves to asphalt');

  const scene = new THREE.Scene();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const trackside = new TracksideAssetsManager(scene, world, spline.samples, 'monza', { skipGenericBridges: true, features });
  assert(trackside.pitBoxes.length === 22 && trackside.garageBays.length === 22, 'Monza builds 22 pit stalls & garages');
  assert(trackside.phase2Stats.f1GridBoxCount === 20 && trackside.phase2Stats.drsZoneCount === 2, 'Monza builds 20 F1 grid boxes & 2 DRS zones');
  assert(trackside.phase3BarrierStats.tecproZones >= 7 && trackside.phase3BarrierStats.tyreWallZones >= 3, 'Monza Phase 3 barriers built');
  assert(trackside.isInPitLane(trackside.pitBoxes[0].centerPos, 5500), 'isInPitLane detects Monza pit box corridor');
  assert(!trackside.isInPitLane(new THREE.Vector3(sf.x, 185, sf.z), 100), 'Main straight centerline NOT in pit lane');

  let draws = 0;
  trackside.group.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) draws++; });
  assert(draws <= 60, `Monza trackside draw calls compact (${draws} <= 60)`);

  // Web Worker parity
  const terrain = new CircuitTerrain(undefined, { circuitId: 'monza', dem: assets.dem, trackPointSets: [assets.rawData.points], config: assets.config, features });
  const ser: SerializedSplinePoint[] = spline.samples.map((s) => ({
    distance: s.distance, position: [s.position.x, s.position.y, s.position.z],
    tangent: [s.tangent.x, s.tangent.y, s.tangent.z], normal: [s.normal.x, s.normal.y, s.normal.z],
    binormal: [s.binormal.x, s.binormal.y, s.binormal.z], bankingRad: s.bankingRad,
    hasSignedBanking: s.hasSignedBanking, crownHeightM: s.crownHeightM,
    turnRate: s.turnRate, trackWidth: s.trackWidth, elevation: s.elevation, landmark: s.landmark,
  }));
  const wOpts = { circuitId: 'monza', config: assets.config, features, sampleGroundY: (x: number, z: number, fb: number) => terrain.sampleSculptedHeight(x, z, fb) };
  const cA = TrackMeshGenerator.generateChunkRawBuffers(spline.samples, 380, 770, 5, wOpts);
  const cB = TrackMeshGenerator.generateChunkRawBuffers(rehydrateSplineSamples(ser), 380, 770, 5, wOpts);
  let maxDiff = 0;
  for (let i = 0; i < cA.visualPositions.length; i++) maxDiff = Math.max(maxDiff, Math.abs(cA.visualPositions[i] - cB.visualPositions[i]));
  assert(maxDiff === 0, `Web Worker parity exact (${maxDiff.toFixed(5)}m)`);

  const gm = new GhostCarManager(undefined, 'monza', 'porsche_911_rsr_19_992');
  gm.setElevationValidator((d, y) => Math.abs(y - spline.getSample(Math.floor(d / 5) % N).position.y) <= 3.5);
  const bad = Array.from({ length: 6 }, (_, i) => {
    const sp = spline.getSample(i * 20);
    return { timeMs: i * 1000, distanceM: i * 100, x: sp.position.x, y: sp.position.y + 12, z: sp.position.z, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 };
  });
  assert(!gm.loadExternalGhost(90000, bad, true), 'Rejects stale flying Monza ghost (+12m)');
  gm.dispose();
  terrain.dispose();
  trackside.dispose();
  world.free();
  console.log('\n🎉 All Monza 1:1 Realism & Physics Validation Tests Passed!');
}

main().catch((err) => { console.error(err); process.exit(1); });
