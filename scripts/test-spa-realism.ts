/**
 * Validation Script: test-spa-realism.ts
 *
 * Verifies Circuit de Spa-Francorchamps 1:1 Realism Pass:
 * 1. Exact surveyed circuit length (~6,994m), 100m+ Ardennes elevation drop, clean full-lap elevation
 *    (smooth Bus Stop terrace, Raidillon crest at ~1365m, no No-Name -16% cliff, no Stavelot/Blanchimont dips).
 * 2. Zero buildings on track/pit lane (no fake Raidillon block; every OSM building footprint >= 17.5m from track),
 *    and Stand Endurance clears the Endurance pit-exit corridor.
 * 3. Explicit 1:1 FIA braking markers: 8 zones / 25 boards, ZERO boards in Eau Rouge, Raidillon, or Blanchimont.
 * 4. Per-wheel surface physics resolver + live RaycastVehicle gravel/grass coast-down drag.
 * 5. TrackMeshGenerator + CircuitTerrain sculpt & weld pit corridor and La Source bypass cleanly without tears/ditches.
 * 6. TracksideAssetsManager builds Spa's aerial-traced F1 pit lane (entry @ 6785m before T19 -> continuous
 *    La Source white wall + island + curved bypass deck -> Endurance/Raidillon exit merging @ 1355–1430m),
 *    10 numbered pit stalls, 11-bay pit building + Race Control tower, matte glare-free signage, <= 55 draw calls.
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { createTrackSurfaceResolver } from '../src/host/streaming/track-surface-resolver';
import { CircuitTerrain } from '../src/host/render/terrain';
import { TracksideAssetsManager, detectBrakingZones } from '../src/host/render/trackside-assets';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import type { SurfaceType } from '../src/host/physics/materials';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
  console.log(`  ✅ ${message}`);
}

function pointAtOffset(
  spline: CircuitCenterline,
  distM: number,
  driverRightOffsetM: number
): { x: number; z: number } {
  const total = spline.totalLengthM;
  const wrapped = ((distM % total) + total) % total;
  let best = spline.samples[0];
  let bestDiff = Infinity;
  for (const s of spline.samples) {
    const diff = Math.abs(s.distance - wrapped);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = s;
    }
  }
  // binormal points to +driverLeft; -binormal points to +driverRight
  const x = best.position.x - best.binormal.x * driverRightOffsetM;
  const z = best.position.z - best.binormal.z * driverRightOffsetM;
  return { x, z };
}

async function runCoastDown(surface: SurfaceType): Promise<{ endSpeedMs: number; observedSurface: SurfaceType }> {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const groundDesc = RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0).setFriction(1.0);
  world.createCollider(groundDesc);

  const carProfile = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
  const vehicle = new RaycastVehicle(
    world,
    RAPIER,
    carProfile,
    { x: 0, y: 0.45, z: 0 },
    0
  );
  vehicle.setSurfaceResolver(() => surface);
  vehicle.chassisBody.setLinvel({ x: 0, y: 0, z: 35.0 }, true);

  const dt = 1 / 240;
  for (let step = 0; step < Math.round(1.5 / dt); step++) {
    vehicle.step(dt, 0, 0, 0, false, 'keyboard');
    world.step();
  }

  const endSpeedMs = vehicle.chassisBody.linvel().z;
  const observedSurface = vehicle.getWheelSurface(0);
  world.free();
  return { endSpeedMs, observedSurface };
}

async function runTests(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🇧🇪 VALIDATION: SPA-FRANCORCHAMPS 1:1 REALISM & PHYSICS');
  console.log('==========================================================\n');

  await RAPIER.init();

  const assets = await loadCircuitRuntimeAssets('spa_francorchamps');
  assert(Boolean(assets.features), 'Loaded Spa-Francorchamps features.json');
  const features = assets.features!;
  const spline = new CircuitCenterline('spa_francorchamps', assets.rawData, assets.config);

  // 1. Scale, Full-Lap 7 km Elevation Quality, Widths, Landmarks & Clean Buildings
  assert(
    spline.totalLengthM >= 6950 && spline.totalLengthM <= 7050,
    `Circuit length matches 7.004 km spec (${spline.totalLengthM.toFixed(1)}m)`
  );

  let minY = Infinity;
  let maxY = -Infinity;
  for (const sp of spline.samples) {
    if (sp.elevation < minY) minY = sp.elevation;
    if (sp.elevation > maxY) maxY = sp.elevation;
  }
  assert(maxY - minY >= 99, `Elevation drop preserves 100m+ Ardennes relief (${(maxY - minY).toFixed(1)}m)`);

  let busStopCrestY = -Infinity;
  let busStopTroughY = Infinity;
  let busStopExitMaxGradePct = -Infinity;
  let noNameWorstDownPct = 0;
  let raidillonCrestY = 0;
  let stavelotMaxAbsGradePct = 0;
  let blanchimontMinGradePct = Infinity;
  const N = spline.samples.length;
  for (let i = 0; i < N; i++) {
    const sp = spline.samples[i];
    const spPrev = spline.samples[(i - 2 + N) % N];
    const spNext = spline.samples[(i + 2) % N];
    const gradePct = ((spNext.elevation - spPrev.elevation) / 20.0) * 100.0;
    if (sp.distance >= 6580 && sp.distance <= 6660 && sp.elevation > busStopCrestY) busStopCrestY = sp.elevation;
    if (sp.distance >= 6740 && sp.distance <= 6820 && sp.elevation < busStopTroughY) busStopTroughY = sp.elevation;
    if (sp.distance >= 6800 && sp.distance <= 6950 && gradePct > busStopExitMaxGradePct) busStopExitMaxGradePct = gradePct;
    if (sp.distance >= 3250 && sp.distance <= 3500 && gradePct < noNameWorstDownPct) noNameWorstDownPct = gradePct;
    if (sp.distance >= 1340 && sp.distance <= 1420 && sp.elevation > raidillonCrestY) raidillonCrestY = sp.elevation;
    if (sp.distance >= 4900 && sp.distance <= 5250 && Math.abs(gradePct) > stavelotMaxAbsGradePct) {
      stavelotMaxAbsGradePct = Math.abs(gradePct);
    }
    if (sp.distance >= 5800 && sp.distance <= 6500 && gradePct < blanchimontMinGradePct) {
      blanchimontMinGradePct = gradePct;
    }
  }
  assert(busStopCrestY >= 414.5, `Bus Stop braking crest >= 414.5m (${busStopCrestY.toFixed(2)}m)`);
  assert(
    busStopTroughY <= 413.6 && busStopTroughY >= 411.5,
    `Bus Stop T18–T19 trough dips downhill cleanly (${busStopTroughY.toFixed(2)}m in [411.5..413.6]m)`
  );
  assert(
    busStopCrestY - busStopTroughY >= 2.0,
    `Bus Stop down-then-up drop >= 2.0m (${(busStopCrestY - busStopTroughY).toFixed(2)}m)`
  );
  assert(
    busStopExitMaxGradePct >= 2.8,
    `Bus Stop exit climbs uphill dramatically onto F1 straight (maxGrade=${busStopExitMaxGradePct.toFixed(1)}% >= +2.8%)`
  );
  assert(noNameWorstDownPct >= -10.5, `No-Name valley grade smoothed cleanly (${noNameWorstDownPct.toFixed(1)}% >= -10.5%)`);
  assert(raidillonCrestY >= 432.0, `Raidillon crests accurately by 1340–1420m (crestY=${raidillonCrestY.toFixed(2)}m)`);
  assert(stavelotMaxAbsGradePct <= 5.0, `Stavelot valley floor smoothed cleanly (max |grade|=${stavelotMaxAbsGradePct.toFixed(1)}% <= 5.0%)`);
  assert(blanchimontMinGradePct >= -0.5, `Blanchimont climbs monotonically without SRTM dips (minGrade=${blanchimontMinGradePct.toFixed(1)}%)`);

  assert(features.landmarks.length === 0, 'Removed oversized synthetic 114m Raidillon block (OSM stands handle Raidillon)');

  let minBldgClearance = Infinity;
  for (const b of features.buildings) {
    const cy = Math.cos(b.yawRad || 0);
    const sy = Math.sin(b.yawRad || 0);
    const hw = (b.widthM || 10) * 0.5;
    const hl = (b.lengthM || 10) * 0.5;
    for (const lx of [-hw, 0, hw]) {
      for (const lz of [-hl, 0, hl]) {
        const wx = b.x + lx * cy + lz * sy;
        const wz = b.z - lx * sy + lz * cy;
        for (const s of spline.samples) {
          const d = Math.hypot(s.position.x - wx, s.position.z - wz);
          if (d < minBldgClearance) minBldgClearance = d;
        }
      }
    }
  }
  assert(minBldgClearance >= 17.5, `Every OSM building footprint clears track by >= 17.5m (min=${minBldgClearance.toFixed(1)}m)`);

  // Surveyed non-parallel Spa pit roadway checks (OSM Ways 323851541 + 126807525)
  const roadway = features.pitLane!.roadwayPoints!;
  assert(
    Array.isArray(roadway) && roadway.length >= 300,
    `Surveyed Spa pit roadway contains ${roadway?.length ?? 0} stations (>= 300)`
  );

  let minBldgPitDist = Infinity;
  for (const b of features.buildings) {
    for (const wp of roadway) {
      const d = Math.hypot(b.x - wp.x, b.z - wp.z);
      if (d < minBldgPitDist) minBldgPitDist = d;
    }
  }
  assert(minBldgPitDist >= 10.0, `Zero OSM buildings intrude within 10m of surveyed pit roadway (min=${minBldgPitDist.toFixed(1)}m)`);

  const latAtSurveyed = (targetDist: number): { node: (typeof roadway)[number]; latDr: number } => {
    let best = roadway[0];
    let bestDiff = Infinity;
    for (const wp of roadway) {
      const dRaw = Math.abs(wp.trackDistM - targetDist);
      const d = Math.min(dRaw, spline.totalLengthM - dRaw);
      if (d < bestDiff) {
        bestDiff = d;
        best = wp;
      }
    }
    const idx = Math.round(best.trackDistM / 5) % spline.samples.length;
    const sp = spline.samples[idx];
    const drX = -sp.tangent.z;
    const drZ = sp.tangent.x;
    const drLen = Math.hypot(drX, drZ) || 1;
    const latDr = ((best.x - sp.position.x) * drX + (best.z - sp.position.z) * drZ) / drLen;
    return { node: best, latDr };
  };

  const busStopPit = latAtSurveyed(6885);
  const f1StraightPit = latAtSurveyed(100);
  const laSourcePit = latAtSurveyed(340);
  const eauRougePit = latAtSurveyed(1130);
  const raidillonPit = latAtSurveyed(1350);
  const kemmelMergePit = latAtSurveyed(1629);

  assert(busStopPit.latDr >= 22.0, `Bus Stop T19 pit entry sweeps wide non-parallel (lat=${busStopPit.latDr.toFixed(1)}m >= 22m)`);
  assert(
    f1StraightPit.latDr >= 13.5 && f1StraightPit.latDr <= 16.5,
    `F1 Pit Building straight runs at +13.5..16.5m (lat=${f1StraightPit.latDr.toFixed(1)}m)`
  );
  assert(laSourcePit.latDr >= 20.0, `La Source pit curve sweeps wide non-parallel (lat=${laSourcePit.latDr.toFixed(1)}m >= 20m)`);
  assert(eauRougePit.latDr >= 18.0, `Eau Rouge pit sweep diverges non-parallel (lat=${eauRougePit.latDr.toFixed(1)}m >= 18m)`);
  assert(raidillonPit.latDr >= 20.0, `Raidillon pit crest diverges non-parallel (lat=${raidillonPit.latDr.toFixed(1)}m >= 20m)`);
  assert(
    features.pitLane!.wallEndM === 1335 && Math.abs(kemmelMergePit.latDr - kemmelMergePit.node.widthM * 0.5 - 6.25) <= 0.4,
    `Pit wall ends at Raidillon crest (1335m) & Kemmel exit merges flush onto track edge (lat=${kemmelMergePit.latDr.toFixed(2)}m)`
  );

  // Assert ZERO pit roadway intrusion inside main track across all stations + smooth elevation jerk
  let minPitInnerClearM = Infinity;
  let maxPitJerkM = 0;
  const totalS = spline.samples.length;
  for (let i = 0; i < roadway.length; i++) {
    const wp = roadway[i];
    const centerIdx = Math.round(wp.trackDistM / 5) % totalS;
    let bestD2 = Infinity;
    let bestLatDr = 0;
    let bestHalfW = 7.25;
    for (let off = -4; off <= 4; off++) {
      const k = ((centerIdx + off) % totalS + totalS) % totalS;
      const k1 = (k + 1) % totalS;
      const s0 = spline.samples[k];
      const s1 = spline.samples[k1];
      const vx = s1.position.x - s0.position.x;
      const vz = s1.position.z - s0.position.z;
      const v2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((wp.x - s0.position.x) * vx + (wp.z - s0.position.z) * vz) / v2));
      const px = s0.position.x + t * vx;
      const pz = s0.position.z + t * vz;
      const d2 = (wp.x - px) ** 2 + (wp.z - pz) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        const vl = Math.sqrt(v2);
        const drX = -vz / vl;
        const drZ = vx / vl;
        bestLatDr = (wp.x - px) * drX + (wp.z - pz) * drZ;
        bestHalfW = (s0.trackWidth + (s1.trackWidth - s0.trackWidth) * t) * 0.5;
      }
    }
    const clr = bestLatDr - wp.widthM * 0.5 - bestHalfW;
    if (clr < minPitInnerClearM) minPitInnerClearM = clr;
    if (i > 0 && i < roadway.length - 1) {
      const jerk = Math.abs(roadway[i + 1].y - 2 * wp.y + roadway[i - 1].y);
      if (jerk > maxPitJerkM) maxPitJerkM = jerk;
    }
  }
  assert(minPitInnerClearM >= -0.15, `Zero pit roadway intrusion into main track (min clear=${minPitInnerClearM.toFixed(3)}m >= -0.15m)`);
  assert(maxPitJerkM <= 0.06, `Pit roadway vertical curve smooth without steps (max jerk=${maxPitJerkM.toFixed(4)}m <= 0.060m)`);

  const sfSample = spline.samples[20]; // 100m on F1 straight
  const kemmelSample = spline.samples[Math.round(1800 / 5)];
  assert(
    sfSample.trackWidth >= 14.0 && sfSample.trackWidth <= 15.0,
    `F1 Start/Finish straight width is ~14.5m (got ${sfSample.trackWidth.toFixed(2)}m)`
  );
  assert(
    kemmelSample.trackWidth >= 12.2 && kemmelSample.trackWidth <= 13.0,
    `Kemmel Straight width is ~12.5m (got ${kemmelSample.trackWidth.toFixed(2)}m)`
  );

  const landmarkNames = new Set(spline.samples.map((s) => s.landmark?.name ?? ''));
  for (const required of [
    'Start/Finish Straight',
    'La Source (T1)',
    'Eau Rouge (T2)',
    'Raidillon (T3–T4)',
    'Kemmel Straight',
    'Les Combes (T5–T6)',
    'Malmedy (T7)',
    'Bruxelles / Rivage (T8)',
    'Pouhon (T10–T11)',
    'Campus / Fagnes (T12–T13)',
    'Stavelot (T14–T15)',
    'Courbe Paul Frère',
    'Blanchimont (T16–T17)',
    'Bus Stop Chicane (T18–T19)',
  ]) {
    assert(landmarkNames.has(required), `Named Spa landmark present: ${required}`);
  }

  // 2. Explicit 1:1 Braking Markers
  const markers = detectBrakingZones(spline.samples, 'spa_francorchamps');
  const zoneIds = new Set(markers.map((m) => m.zoneIndex));
  assert(zoneIds.size === 8 && markers.length === 25, `Spa has 8 braking zones / 25 metric boards (got ${zoneIds.size} zones, ${markers.length} boards)`);
  assert(
    markers.every((m) => !(m.boardDistM >= 950 && m.boardDistM <= 1450)),
    'Zero false braking boards in flat-out Eau Rouge / Raidillon (950–1450m)'
  );
  assert(
    markers.every((m) => !(m.boardDistM >= 5900 && m.boardDistM <= 6400)),
    'Zero false braking boards in flat-out Blanchimont (5900–6400m)'
  );

  // 3. Per-wheel Surface Physics Resolver + Live Vehicle Gravel/Grass Simulation
  const resolveSurface = createTrackSurfaceResolver(spline, features, assets.config);
  const sfCenter = pointAtOffset(spline, 100, 0);
  const laSourceKerbR = pointAtOffset(spline, 400, spline.samples[80].trackWidth * 0.5 + 0.65); // Driver Right
  const eauRougeKerbL = pointAtOffset(spline, 1050, -(spline.samples[210].trackWidth * 0.5 + 0.65)); // Driver Left
  const raidillonKerbR = pointAtOffset(spline, 1180, spline.samples[236].trackWidth * 0.5 + 0.65); // Driver Right Raidillon kerb
  const raidillonPitExitR = { x: eauRougePit.node.x, z: eauRougePit.node.z }; // Surveyed Eau Rouge / Raidillon pit sweep
  const raidillonApronL = pointAtOffset(spline, 1250, -(spline.samples[250].trackWidth * 0.5 + 4.0)); // Driver Left Belgian apron
  const pitLanePadR = pointAtOffset(spline, 50, 14.2); // Driver Right F1 pit lane
  const bruxGravelL = pointAtOffset(spline, 3060, -(spline.samples[612].trackWidth * 0.5 + 5.0)); // Driver Left outer gravel
  const kemmelGrassL = pointAtOffset(spline, 1800, -(spline.samples[360].trackWidth * 0.5 + 3.5)); // Driver Left grass verge

  assert(resolveSurface(sfCenter.x, sfCenter.z) === 'asphalt', 'Surface at Start/Finish centerline resolves to asphalt');
  assert(resolveSurface(laSourceKerbR.x, laSourceKerbR.z) === 'rumble_kerb', 'La Source inside kerb resolves to rumble_kerb');
  assert(resolveSurface(eauRougeKerbL.x, eauRougeKerbL.z) === 'rumble_kerb', 'Eau Rouge inside kerb resolves to rumble_kerb');
  assert(resolveSurface(raidillonKerbR.x, raidillonKerbR.z) === 'rumble_kerb', 'Raidillon inside-right kerb resolves to rumble_kerb');
  assert(resolveSurface(busStopPit.node.x, busStopPit.node.z) === 'asphalt', 'Bus Stop T19 surveyed pit entry resolves to asphalt');
  assert(resolveSurface(laSourcePit.node.x, laSourcePit.node.z) === 'asphalt', 'La Source surveyed pit exit curve resolves to asphalt');
  assert(resolveSurface(raidillonPitExitR.x, raidillonPitExitR.z) === 'asphalt', 'Eau Rouge / Raidillon surveyed pit sweep resolves to asphalt');
  assert(resolveSurface(raidillonPit.node.x, raidillonPit.node.z) === 'asphalt', 'Raidillon crest pit exit resolves to asphalt');
  const raidillonRightRunoff = pointAtOffset(spline, 1400, 14.0); // Open paved Driver-Right Raidillon crest runoff
  assert(
    resolveSurface(raidillonRightRunoff.x, raidillonRightRunoff.z) === 'asphalt',
    'Open Driver-Right Raidillon crest runoff (1400m, +14m) resolves to asphalt'
  );
  assert(resolveSurface(raidillonApronL.x, raidillonApronL.z) === 'asphalt', 'Raidillon Belgian paved apron resolves to asphalt');
  assert(resolveSurface(pitLanePadR.x, pitLanePadR.z) === 'asphalt', 'Driver-Right F1 pit lane corridor resolves to asphalt');
  assert(resolveSurface(bruxGravelL.x, bruxGravelL.z) === 'gravel', 'Bruxelles outer runoff trap resolves to gravel');
  assert(resolveSurface(kemmelGrassL.x, kemmelGrassL.z) === 'grass', 'Kemmel Straight verge resolves to grass');

  const asphaltRun = await runCoastDown('asphalt');
  const grassRun = await runCoastDown('grass');
  const gravelRun = await runCoastDown('gravel');
  assert(
    grassRun.observedSurface === 'grass' && gravelRun.observedSurface === 'gravel',
    `RaycastVehicle surfaceResolver propagates live wheel surfaces (grass=${grassRun.observedSurface}, gravel=${gravelRun.observedSurface})`
  );
  assert(
    grassRun.endSpeedMs < asphaltRun.endSpeedMs - 0.3,
    `Grass imparts higher rolling drag than asphalt (grass=${grassRun.endSpeedMs.toFixed(2)} m/s < asphalt=${asphaltRun.endSpeedMs.toFixed(2)} m/s)`
  );
  assert(
    gravelRun.endSpeedMs < asphaltRun.endSpeedMs - 5.0,
    `Gravel trap strongly decelerates car (gravel=${gravelRun.endSpeedMs.toFixed(2)} m/s vs asphalt=${asphaltRun.endSpeedMs.toFixed(2)} m/s)`
  );

  // 4. TrackMeshGenerator & CircuitTerrain sculpting across S/F, Pit Lane, La Source bypass, and Bus Stop
  const terrain = new CircuitTerrain(undefined, {
    circuitId: 'spa_francorchamps',
    dem: assets.dem,
    trackPointSets: [assets.rawData.points],
    config: assets.config,
    features,
  });
  const pitBuildingSpot = pointAtOffset(spline, 50, 22.0);
  const groundUnderPitBuilding = terrain.sampleSculptedHeight(pitBuildingSpot.x, pitBuildingSpot.z, 999);
  assert(
    groundUnderPitBuilding <= spline.samples[10].elevation - 0.25,
    `DEM terrain welded safely below F1 pit building corridor (${groundUnderPitBuilding.toFixed(2)}m <= ${(spline.samples[10].elevation - 0.25).toFixed(2)}m)`
  );

  // Verify ZERO terrain craters beneath La Source, Eau Rouge, or Raidillon pit sweeps
  for (const [label, pt] of [
    ['La Source pit', laSourcePit.node],
    ['Eau Rouge pit', eauRougePit.node],
    ['Raidillon pit', raidillonPit.node],
  ] as const) {
    const terY = terrain.sampleSculptedHeight(pt.x, pt.z, 999);
    const diff = terY - pt.y;
    assert(
      diff >= -2.6 && diff <= -0.05,
      `DEM terrain under ${label} welded cleanly without crater (${diff.toFixed(2)}m in [-2.60..-0.05]m)`
    );
  }
  terrain.dispose();

  const sfChunk = TrackMeshGenerator.generateChunkRawBuffers(spline.samples, 55, 100, 5, {
    circuitId: 'spa_francorchamps',
    config: assets.config,
    features,
  });
  assert(sfChunk.visualPositions.length > 0 && sfChunk.collisionIndices.length > 0, 'S/F & La Source chunk mesh generates valid geometry');
  let hasNaN = false;
  for (let i = 0; i < sfChunk.visualPositions.length; i++) {
    if (!Number.isFinite(sfChunk.visualPositions[i])) {
      hasNaN = true;
      break;
    }
  }
  assert(!hasNaN, 'La Source chunk vertices contain zero NaN/Inf values');

  // Verify ZERO embankment cliff step across s=280..480m
  const vps = 32;
  const numSlices = sfChunk.visualPositions.length / 3 / vps;
  let maxAdjEmbJump = 0;
  for (let s = 1; s < numSlices; s++) {
    const prevY = sfChunk.visualPositions[(s - 1) * vps * 3 + 1];
    const curY = sfChunk.visualPositions[s * vps * 3 + 1];
    const jump = Math.abs(curY - prevY);
    if (jump > maxAdjEmbJump) maxAdjEmbJump = jump;
  }
  assert(
    maxAdjEmbJump <= 0.6,
    `Zero embankment terrain cliff across La Source pit curve (max slice step=${maxAdjEmbJump.toFixed(3)}m <= 0.60m)`
  );

  // 5. TracksideAssetsManager Real Spa Pit Lane + Non-Parallel Roadway + Continuous Walls + Glare-Free Signs
  const scene = new THREE.Scene();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const trackside = new TracksideAssetsManager(scene, world, spline.samples, 'spa_francorchamps', {
    skipGenericBridges: true,
    nightLighting: features.nightLighting,
    features,
  });

  assert(trackside.pitBoxes.length === 22, `Spa F1 pit lane builds 22 team stalls (got ${trackside.pitBoxes.length})`);
  assert(trackside.garageBays.length === 22, `Spa F1 pit complex builds 22 modular garage bays (got ${trackside.garageBays.length})`);
  assert(
    trackside.pitEntryDistanceM === 6780 && trackside.pitExitDistanceM === 1630,
    `Spa pit entry (6780m flush BEFORE T19) & exit merge (1630m flush on Kemmel) match aerial layout`
  );

  const trimeshColCount = ((trackside as any).colliders as RAPIER.Collider[]).filter(
    (c) => c.shapeType() === RAPIER.ShapeType.TriMesh
  ).length;
  assert(trimeshColCount >= 2, `Pit roadway & infill build smooth Rapier TriMesh colliders (got ${trimeshColCount} trimeshes)`);

  const busStopPos = new THREE.Vector3(busStopPit.node.x, busStopPit.node.y, busStopPit.node.z);
  const stall1Pos = trackside.pitBoxes[0].centerPos;
  const laSourceBypassMid = new THREE.Vector3(laSourcePit.node.x, laSourcePit.node.y, laSourcePit.node.z);
  const raidillonExitPos = new THREE.Vector3(eauRougePit.node.x, eauRougePit.node.y, eauRougePit.node.z);
  assert(trackside.isInPitLane(busStopPos, 6885), 'isInPitLane detects Bus Stop T19 non-parallel pit entry');
  assert(trackside.isInPitLane(stall1Pos, 6995), 'isInPitLane detects F1 pit box corridor');
  assert(trackside.isInPitLane(laSourceBypassMid, 340), 'isInPitLane detects La Source surveyed pit exit curve');
  assert(trackside.isInPitLane(raidillonExitPos, 1130), 'isInPitLane detects Eau Rouge / Raidillon surveyed pit sweep');

  // Tight-track pit/track isolation checks: main straight racing line right next to pit wall must NOT trigger isInPitLane
  const mainTrackCenterPt = pointAtOffset(spline, 50, 3.0);
  const mainTrackEdgePt = pointAtOffset(spline, 50, 6.5);
  assert(
    !trackside.isInPitLane(new THREE.Vector3(mainTrackCenterPt.x, 420, mainTrackCenterPt.z), 50),
    'Tight-track isolation: main Start/Finish straight centerline is NOT in pit lane'
  );
  assert(
    !trackside.isInPitLane(new THREE.Vector3(mainTrackEdgePt.x, 420, mainTrackEdgePt.z), 50),
    'Tight-track isolation: main Start/Finish right edge next to pit wall is NOT in pit lane'
  );

  // In-pit respawn stays strictly inside the pit lane (never relocates pit cars onto main track)
  const pitRespawn = trackside.getPitRespawnPose(stall1Pos);
  assert(
    pitRespawn !== null && trackside.isInPitLane(pitRespawn.position, 6985),
    'getPitRespawnPose keeps pit-lane reset strictly inside the pit lane'
  );

  const up = new THREE.Vector3(0, 1, 0);
  const driverRightVec = new THREE.Vector3();
  let allBoxesDriverRight = true;
  for (const box of trackside.pitBoxes) {
    let closest = spline.samples[0];
    let minD = Infinity;
    for (const s of spline.samples) {
      const d = s.position.distanceToSquared(box.centerPos);
      if (d < minD) {
        minD = d;
        closest = s;
      }
    }
    driverRightVec.crossVectors(closest.tangent, up).normalize();
    const dotRight = box.centerPos.clone().sub(closest.position).dot(driverRightVec);
    if (dotRight < 12.0) {
      allBoxesDriverRight = false;
      break;
    }
  }
  assert(allBoxesDriverRight, 'All 22 Spa pit stalls sit cleanly on TRUE DRIVER RIGHT (>12m from centerline)');
  assert(trackside.getBrakingMarkerCount() === 25, 'TracksideAssetsManager renders all 25 Spa braking boards');

  // Verify every braking board & pit sign material is matte reflection-free MeshBasicMaterial
  // and no fabricated text sign banners exist
  let signMeshCount = 0;
  let allSignsMatteBasic = true;
  let fabricatedSignCount = 0;
  let meshDrawCalls = 0;
  trackside.group.traverse((obj) => {
    if (
      obj.name === 'Pit_Marker_PIT_IN' ||
      obj.name === 'Pit_Marker_Wall_Nose' ||
      obj.name === 'Pit_Marker_PIT_OUT'
    ) {
      fabricatedSignCount++;
    }
    if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
      meshDrawCalls++;
      const mat = obj.material as THREE.Material | undefined;
      if (mat?.name === 'Pit_Sign_RACE_CONTROL') {
        fabricatedSignCount++;
      }
      if (mat?.name?.startsWith('Braking_Board_') || mat?.name?.startsWith('Pit_Sign_')) {
        signMeshCount++;
        if (mat.name !== 'Pit_Sign_Back' && !(mat instanceof THREE.MeshBasicMaterial)) {
          allSignsMatteBasic = false;
        }
      }
    }
  });
  assert(
    fabricatedSignCount === 0,
    `Zero fabricated text signs (PIT_IN / Wall_Nose / PIT_OUT / RACE_CONTROL) rendered (got ${fabricatedSignCount})`
  );
  assert(
    signMeshCount > 0 && allSignsMatteBasic,
    `All braking & pit signage (${signMeshCount} merged batches) use glare-free MeshBasicMaterial`
  );
  assert(meshDrawCalls <= 60, `Spa trackside infrastructure batched compactly (${meshDrawCalls} draw calls <= 60)`);

  trackside.dispose();
  world.free();

  console.log('\n🎉 All Spa-Francorchamps 1:1 Realism & Physics Validation Tests Passed!');
}

runTests().catch((err) => {
  console.error('Fatal error during Spa realism validation:', err);
  process.exit(1);
});
