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
import fs from 'node:fs';
import { CircuitTerrain } from '../src/host/render/terrain';
import { CircuitArchitecture } from '../src/host/render/circuit-architecture';
import { ForestFoliage } from '../src/host/streaming/forest-foliage';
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
  const roggiaEscapeR = pointAtOffset(spline, 1890, 6.0 + 6.0);
  const lesmo1GravelL = pointAtOffset(spline, 2260, -(5.75 + 6.0));
  const ascariGravelR = pointAtOffset(spline, 3690, 6.0 + 6.0);
  const ascariExitGravelR = pointAtOffset(spline, 3900, 6.0 + 5.0);
  const ascariExitGrassL = pointAtOffset(spline, 3900, -(6.0 + 5.0));
  const parabolicaTarmacL = pointAtOffset(spline, 4930, -(6.75 + 5.0));
  assert(resolve(sf.x, sf.z) === 'asphalt', 'S/F centerline resolves to asphalt');
  assert(resolve(t1GravelR.x, t1GravelR.z) === 'gravel', '2024 Rettifilo T2 gravel trap resolves to gravel');
  assert(resolve(roggiaEscapeR.x, roggiaEscapeR.z) === 'asphalt', 'Roggia right tarmac escape resolves to asphalt');
  assert(resolve(lesmo1GravelL.x, lesmo1GravelL.z) === 'gravel', 'Lesmo 1 outer gravel resolves to gravel');
  assert(resolve(ascariGravelR.x, ascariGravelR.z) === 'gravel', 'Ascari entry outer gravel resolves to gravel');
  assert(resolve(ascariExitGravelR.x, ascariExitGravelR.z) === 'gravel', 'Ascari T10 exit west gravel resolves to gravel');
  assert(resolve(ascariExitGrassL.x, ascariExitGrassL.z) === 'grass', 'Ascari T10 east infield resolves to grass');
  assert(resolve(parabolicaTarmacL.x, parabolicaTarmacL.z) === 'asphalt', 'Parabolica mid-exit tarmac resolves to asphalt');

  const exitBed = pointAtOffset(spline, 5020, -(6.75 + 5));
  assert(resolve(exitBed.x,exitBed.z) === 'gravel', 'Alboreto gravel beyond the narrowed exit apron');
  assert(resolve(72,-1140) === 'asphalt' && resolve(87,-1122) === 'grass', 'Rettifilo bypass and island');
  assert(resolve(866,-1705) === 'asphalt', 'Roggia escape road');
  assert(resolve(322,-790) === 'asphalt', 'Ascari access road');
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

  // Phase 4: Architecture, gantry, marshal panels, truss bridges & podium
  const arch = new CircuitArchitecture(spline.samples, {
    dem: assets.dem,
    features,
    trackside,
    sampleGroundY: (x, z, fb) => terrain.sampleSculptedHeight(x, z, fb),
  });
  assert(arch.phase4Stats.hasStartGantry && arch.phase4Stats.startLightPods === 5, 'Monza builds 5-pod FIA start-light gantry');
  assert(arch.phase4Stats.marshalPanelCount >= 16, `Monza builds >=16 digital marshal panels (${arch.phase4Stats.marshalPanelCount})`);
  assert(arch.phase4Stats.trussBridgeCount >= 2, `Monza builds >=2 steel-truss parkland footbridges (${arch.phase4Stats.trussBridgeCount})`);
  assert(arch.phase5LodStats.grandstandLodTiers === 3, 'Monza configures 3-tier grandstand LOD specs');
  const modSrc = fs.readFileSync('src/host/render/modular-trackside-assets.ts', 'utf8');
  assert(modSrc.includes('Monza_F1_Podium'), 'Monza F1 pit building includes overhanging Monza_F1_Podium');

  // Phase 5: 5.5 km horizon ring, 3-tier forest LODs, multi-species foliage & AC manifest
  let architectureMeshes = 0;
  arch.group.traverse(o => { if (o instanceof THREE.Mesh) architectureMeshes++; });
  assert(architectureMeshes <= 30, 'Monza architecture batched into ' + architectureMeshes + ' meshes');

  // Check both triangles of each physical runoff quad. Inverted triangles
  // can hide a wedge of Armco in an apparently open gravel bed.
  for (const path of features.barrierPaths ?? []) {
    const first = path.points[0][0], last = path.points[path.points.length - 1][0];
    const raw = TrackMeshGenerator.generateChunkRawBuffers(spline.samples, first / 5, last / 5, 1, wOpts);
    const xyz = raw.collisionVertices;
    const wall = path.driverSide === 'right' ? 4 : 20;
    const kerb = wall === 4 ? 5 : 19;
    const stride = 25;
    for (let row = 0; row + stride * 3 < xyz.length; row += stride * 3) {
      const at = (i: number) => new THREE.Vector3().fromArray(xyz, row + i * 3);
      const a = at(wall), b = at(kerb), c = at(wall + stride), d = at(kerb + stride);
      const area = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3) =>
        (q.z - p.z) * (r.x - p.x) - (q.x - p.x) * (r.z - p.z);
      if (area(a, c, b) * (kerb - wall) < -0.001 || area(b, c, d) * (kerb - wall) < -0.001)
        throw Error('Folded runoff at ' + first + '–' + last + ' m');
    }
  }
  const horizonR = terrain.getTerrainHorizonRadiusM();
  const forestLods = terrain.getForestLodSummary();
  assert(horizonR >= 5500, `Monza horizon extends >=5.5 km (${horizonR}m)`);
  assert(forestLods.lod0 > 0 && forestLods.lod2 > 0 && forestLods.speciesCount >= 3, `Monza builds 3-species forest LODs (${JSON.stringify(forestLods)})`);
  const chunkTrees = ForestFoliage.createChunkFoliage(spline.samples, 0, 200, 0, {
    circuitId: 'monza',
    config: assets.config,
    dem: assets.dem,
    features,
    sampleGroundY: (x, z, fb) => terrain.sampleSculptedHeight(x, z, fb),
  });
  assert(chunkTrees.userData.lodTier === 0 && chunkTrees.count > 0, `Monza chunk foliage builds multi-species LOD0 trees (${chunkTrees.count})`);
  const distant = terrain.getMountainForestSectors().find(m=>m.name==='Monza_Parco_Forest_LOD2_Horizon')!;
  const ring = terrain.mesh.getObjectByName('monza_Parco_Horizon_5km')!;
  const treeMatrix = new THREE.Matrix4();
  const root = new THREE.Vector3();
  const down = new THREE.Vector3(0,-1,0);
  const ray = new THREE.Raycaster();
  for (let i=0; i<distant.count; i++) {
    distant.getMatrixAt(i,treeMatrix);
    root.setFromMatrixPosition(treeMatrix);
    ray.set(root.clone().addScaledVector(down,-4),down);
    const hit = ray.intersectObject(ring,false)[0];
    if (!hit || Math.abs(hit.point.y-root.y-1.5)>.02) throw Error('Monza floating horizon tree '+i);
  }
  assert(distant.count===220, 'All 220 distant tree roots are seated on the rendered Monza horizon');
  for (const [metres,sign] of [[690,1],[2320,-1],[2600,-1],[3660,1],[3890,1],[4850,-1]]) {
    const edge=spline.samples[Math.round(metres/5)].trackWidth/2;
    const apron=pointAtOffset(spline,metres,sign*(edge+2.6));
    const bed=pointAtOffset(spline,metres,sign*(edge+(metres===4850 ? 20 : 9)));
    assert(resolve(apron.x,apron.z)==='asphalt' && resolve(bed.x,bed.z)==='gravel',
      'Paved margin transitions to gravel at '+metres+' m');
  }
  for (const [metres, sign] of [[640, -1], [1855, 1]]) {
    const edge = spline.samples[Math.round(metres / 5)].trackWidth / 2;
    const index = Math.round(metres / 5);
    const raw = TrackMeshGenerator.generateChunkRawBuffers(spline.samples, index - 4, index + 4, 1, wOpts);
    let measured = 0;
    for (let row = 0; row < raw.visualPositions.length / 3; row += 32) {
      const d = raw.visualUvs[2 * row + 1] * 5;
      if (Math.abs(d - metres) > 4) continue;
      const inner = row + (sign > 0 ? 8 : 23);
      const outer = inner - sign;
      const a = new THREE.Vector3().fromArray(raw.visualPositions, 3 * inner);
      const b = new THREE.Vector3().fromArray(raw.visualPositions, 3 * outer);
      if (Math.abs(a.distanceTo(b) - 2.5) > 0.002 || Math.abs(raw.visualColors[3 * inner] - 0.44) > 0.001)
        throw Error('Missing 2.5 m gravel bed at ' + d);
      measured++;
    }
    assert(measured > 0, 'Rendered gravel bed measures 2.5 m near ' + metres + ' m');
    const strip = pointAtOffset(spline, metres, sign * (edge + 2.25));
    const escape = pointAtOffset(spline, metres, sign * (edge + 5));
    assert(resolve(strip.x, strip.z) === 'gravel' && resolve(escape.x, escape.z) === 'asphalt',
      'Narrow gravel strip inside paved escape at ' + metres + ' m');
  }
  const acManifest = JSON.parse(fs.readFileSync('tracks/monza/ac-export-manifest.json', 'utf8'));
  assert(
    acManifest.topologyVerified === true && acManifest.helperCount === 47 && acManifest.collisions.length >= 30,
    `Monza AC manifest verified (topology=${acManifest.topologyVerified}, helpers=${acManifest.helperCount}, collisions=${acManifest.collisions.length})`
  );

  arch.dispose();
  gm.dispose();
  terrain.dispose();
  trackside.dispose();
  world.free();
  console.log('\n🎉 All Monza 1:1 Realism & Physics Validation Tests Passed!');
}

main().catch((err) => { console.error(err); process.exit(1); });
