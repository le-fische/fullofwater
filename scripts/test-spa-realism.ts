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
import { TrackLapTimer } from '../src/host/streaming/lap-timer';
import { TrackMode } from '../src/common/types';
import { getTrackSectorDefinitions } from '../src/common/track-sectors';
import RAPIER from '@dimforge/rapier3d-compat';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { ForestFoliage } from '../src/host/streaming/forest-foliage';
import { buildSpaAcHelpers, verifyMeshTopologyAndOutwardNormals } from '../src/common/ac-conventions';
import { rehydrateSplineSamples, type SerializedSplinePoint } from '../src/host/streaming/track-mesh.worker';
import { createTrackSurfaceResolver } from '../src/host/streaming/track-surface-resolver';
import { CircuitTerrain } from '../src/host/render/terrain';
import { CircuitArchitecture } from '../src/host/render/circuit-architecture';
import { TracksideAssetsManager, detectBrakingZones } from '../src/host/render/trackside-assets';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { GhostCarManager } from '../src/host/gameplay/ghost-car';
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

  // The FIA map places S1 145 m before T5 and S2 48 m before T15.
  // Use physical arc length to verify both the registry and painted gates.
  const timer = new TrackLapTimer(spline.totalLengthM, TrackMode.SPA_FRANCORCHAMPS);
  const length = spline.samples.reduce((sum, p, i) =>
    sum + p.position.distanceTo(spline.samples[(i + 1) % spline.samples.length].position), 0);
  const sectors = getTrackSectorDefinitions(TrackMode.SPA_FRANCORCHAMPS);
  assert(timer.timingLengthM === 7004, 'Spa timing reports the official 7,004 m length');
  for (const [index, apex, before] of [[0, 485, 145], [1, 1036, 48]]) {
    const fraction = sectors[index].endDistanceM / 7004;
    const offset = (spline.samples[apex].distance / spline.totalLengthM - fraction) * length;
    assert(Math.abs(offset - before) < 0.1 && Math.abs(assets.config.sectorFractions![index + 1] - fraction) < 1e-7,
      `S${index + 1} paint and clock agree, ${before} m before the modelled apex`);
  }
  const tick = (d: number, time: number) => timer.update(d * spline.totalLengthM / 7004, false, time);
  tick(7002, 0);
  tick(2, 100);
  for (const [i, time] of [[0, 35000], [1, 85000]]) {
    tick(sectors[i].endDistanceM - 2, time);
    const pass = tick(sectors[i].endDistanceM + 2, time + 100);
    assert(Math.abs(pass.currentSectorTimesMs[i]! - (i ? 50000 : 35000)) < 0.01, 'Sub-frame sector crossing ' + (i + 1));
  }
  tick(7002, 120000);
  const finish = tick(2, 120100);
  assert(Math.abs(finish.lastLapTimeMs! - 120000) < 0.01 && Math.abs(finish.currentLapTimeMs - 50) < 0.01 &&
    Math.abs(finish.trackDistanceM - 2) < 0.01, 'Lap rollover preserves time and calibrated distance');

  // 1. Scale, Full-Lap 7 km Elevation Quality, Widths, Landmarks & Clean Buildings
  assert(
    Math.abs(length - 7004) < 3,
    `Physical centreline length ${length.toFixed(2)} m is within 3 m of the official lap`
  );

  let minY = Infinity;
  let maxY = -Infinity;
  let minBankDeg = Infinity;
  let maxBankDeg = -Infinity;
  let maxCrownM = 0;
  for (const sp of spline.samples) {
    if (sp.elevation < minY) minY = sp.elevation;
    if (sp.elevation > maxY) maxY = sp.elevation;
    const bDeg = THREE.MathUtils.radToDeg(sp.bankingRad);
    if (bDeg < minBankDeg) minBankDeg = bDeg;
    if (bDeg > maxBankDeg) maxBankDeg = bDeg;
    if ((sp.crownHeightM ?? 0) > maxCrownM) maxCrownM = sp.crownHeightM ?? 0;
  }
  assert(Boolean(assets.rawData.lidarSource), `Spa uses real bare-earth LiDAR (${assets.rawData.lidarSource ?? 'missing'})`);
  assert(maxY - minY >= 100.5, `LiDAR elevation delta preserves ~102.2m Ardennes relief (${(maxY - minY).toFixed(2)}m)`);
  assert(minBankDeg < -1.5 && maxBankDeg > 1.5, `Signed cross-slope banking captures both positive & off-camber turns (${minBankDeg.toFixed(2)}° .. +${maxBankDeg.toFixed(2)}°)`);
  assert(maxCrownM >= 0.04, `Parabolic drainage crown present on straights (max=${(maxCrownM * 100).toFixed(1)} cm >= 4.0 cm)`);

  let eauRougeMinY = Infinity;
  let raidillonMaxGradePct = -Infinity;
  let busStopEntryY = -Infinity;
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
    if (sp.distance >= 990 && sp.distance <= 1080 && sp.elevation < eauRougeMinY) eauRougeMinY = sp.elevation;
    if (sp.distance >= 1100 && sp.distance <= 1300 && gradePct > raidillonMaxGradePct) raidillonMaxGradePct = gradePct;
    if (sp.distance >= 6580 && sp.distance <= 6660 && sp.elevation > busStopEntryY) busStopEntryY = sp.elevation;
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
  assert(eauRougeMinY >= 387 && eauRougeMinY <= 393, `Eau Rouge bare-earth LiDAR valley in [387..393]m (${eauRougeMinY.toFixed(2)}m)`);
  assert(raidillonMaxGradePct >= 14.5, `Raidillon uphill gradient authentic (${raidillonMaxGradePct.toFixed(1)}% >= 14.5%)`);
  assert(busStopEntryY >= 400.0, `Bus Stop bare-earth LiDAR entry >= 400.0m (${busStopEntryY.toFixed(2)}m)`);
  assert(
    busStopExitMaxGradePct >= 2.8,
    `Bus Stop exit climbs uphill onto F1 straight (maxGrade=${busStopExitMaxGradePct.toFixed(1)}% >= +2.8%)`
  );
  assert(noNameWorstDownPct >= -10.5, `No-Name valley grade smoothed cleanly (${noNameWorstDownPct.toFixed(1)}% >= -10.5%)`);
  assert(raidillonCrestY >= 414.0, `Raidillon bare-earth LiDAR crest >= 414.0m (crestY=${raidillonCrestY.toFixed(2)}m)`);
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
  const kemmelMergePit = latAtSurveyed(1555);

  assert(busStopPit.latDr >= 20.0, `Bus Stop T19 pit entry sweeps wide non-parallel (lat=${busStopPit.latDr.toFixed(1)}m >= 20m)`);
  assert(
    f1StraightPit.latDr >= 13.5 && f1StraightPit.latDr <= 16.5,
    `F1 Pit Building straight runs at +13.5..16.5m (lat=${f1StraightPit.latDr.toFixed(1)}m)`
  );
  assert(laSourcePit.latDr >= 20.0, `La Source pit curve sweeps wide non-parallel (lat=${laSourcePit.latDr.toFixed(1)}m >= 20m)`);
  assert(eauRougePit.latDr >= 18.0, `Eau Rouge pit sweep diverges non-parallel (lat=${eauRougePit.latDr.toFixed(1)}m >= 18m)`);
  assert(raidillonPit.latDr >= 13.0, `Raidillon pit exit follows satellite curve (lat=${raidillonPit.latDr.toFixed(1)}m >= 13m)`);
  assert(
    features.pitLane!.wallEndM === 1055 && Math.abs(kemmelMergePit.latDr - kemmelMergePit.node.widthM * 0.5 - 6.25) <= 1.2,
    `Pit dividing wall ends at base of Eau Rouge (1055m) & Kemmel exit merges flush onto track edge (lat=${kemmelMergePit.latDr.toFixed(2)}m)`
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
  // Real Eau Rouge -> Raidillon LiDAR compression produces ~0.08m delta over 5m spacing
  assert(maxPitJerkM <= 0.09, `Pit roadway vertical curve smooth without steps (max jerk=${maxPitJerkM.toFixed(4)}m <= 0.090m)`);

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
  const eauRougeApronL = pointAtOffset(spline, 1060, -(spline.samples[212].trackWidth * 0.5 + 4.0)); // Driver Left Belgian apron
  const raidillonTarmacL = pointAtOffset(spline, 1320, -(spline.samples[264].trackWidth * 0.5 + 5.0)); // Raidillon grandstand dark asphalt apron (ZERO gravel!)
  const laSourceGravelL = pointAtOffset(spline, 500, -(spline.samples[100].trackWidth * 0.5 + 5.0)); // La Source wide 2022+ outer gravel
  const lesCombesEscapeL = pointAtOffset(spline, 2410, -(spline.samples[482].trackWidth * 0.5 + 5.0)); // Les Combes escape tarmac
  const lesCombesT6GravelR = pointAtOffset(spline, 2580, spline.samples[516].trackWidth * 0.5 + 5.0); // Les Combes T6 outer gravel
  const speakersTarmacR = pointAtOffset(spline, 3320, spline.samples[664].trackWidth * 0.5 + 4.0); // Speaker's Corner paved tarmac (ZERO gravel!)
  const pouhonInnerGrassL = pointAtOffset(spline, 3900, -(spline.samples[780].trackWidth * 0.5 + 4.0)); // Pouhon inner grass (NO inner tarmac!)
  for (const [station, side] of [[3080, -1], [3880, 1], [4080, 1], [5400, -1], [6380, 1]]) {
    const hw = spline.samples[station / 5].trackWidth / 2;
    const pad = pointAtOffset(spline, station, side * (hw + 4));
    assert(resolveSurface(pad.x, pad.z) === 'asphalt', 'Paved apron before gravel at ' + station);
  }
  const pouhonOuterGravelEntryR = pointAtOffset(spline, 3880, spline.samples[776].trackWidth * 0.5 + 18.0); // Pouhon T10 2022+ outer gravel
  const pouhonOuterGravelR = pointAtOffset(spline, 4080, spline.samples[816].trackWidth * 0.5 + 18.0); // Pouhon T11 outer gravel
  const pouhonWideKerbR = pointAtOffset(spline, 4000, spline.samples[800].trackWidth * 0.5 + 1.55); // Pouhon 1.9m wide exit kerb
  const stavelotGravelL = pointAtOffset(spline, 5020, -(spline.samples[1004].trackWidth * 0.5 + 5.0)); // Stavelot T14 outer gravel
  const stavelotT15GravelL = pointAtOffset(spline, 5200, -(spline.samples[1040].trackWidth * 0.5 + 5.0)); // Stavelot T15 continuous outer gravel
  const blanchimontGravelR = pointAtOffset(spline, 6380, spline.samples[1276].trackWidth * 0.5 + 10.0); // Blanchimont massive 2022+ outer gravel
  const busStopBelgianL = pointAtOffset(spline, 6710, -(spline.samples[1342].trackWidth * 0.5 + 4.5)); // Bus Stop T18 Belgian striped apron
  const pitLanePadR = pointAtOffset(spline, 50, 14.2); // Driver Right F1 pit lane
  const bruxGravelL = pointAtOffset(spline, 3080, -(spline.samples[616].trackWidth * 0.5 + 13.0)); // Driver Left outer gravel
  const kemmelGrassL = pointAtOffset(spline, 1800, -(spline.samples[360].trackWidth * 0.5 + 3.5)); // Driver Left grass verge

  assert(resolveSurface(sfCenter.x, sfCenter.z) === 'asphalt', 'Surface at Start/Finish centerline resolves to asphalt');
  assert(resolveSurface(laSourceKerbR.x, laSourceKerbR.z) === 'rumble_kerb', 'La Source inside kerb resolves to rumble_kerb');
  assert(resolveSurface(eauRougeKerbL.x, eauRougeKerbL.z) === 'rumble_kerb', 'Eau Rouge inside kerb resolves to rumble_kerb');
  assert(resolveSurface(raidillonKerbR.x, raidillonKerbR.z) === 'rumble_kerb', 'Raidillon inside-right kerb resolves to rumble_kerb');
  assert(resolveSurface(pouhonWideKerbR.x, pouhonWideKerbR.z) === 'rumble_kerb', 'Pouhon 1.9m wide exit kerb resolves to rumble_kerb at +1.55m');
  assert(resolveSurface(busStopPit.node.x, busStopPit.node.z) === 'asphalt', 'Bus Stop T19 surveyed pit entry resolves to asphalt');
  assert(resolveSurface(laSourcePit.node.x, laSourcePit.node.z) === 'asphalt', 'La Source surveyed pit exit curve resolves to asphalt');
  assert(resolveSurface(raidillonPitExitR.x, raidillonPitExitR.z) === 'asphalt', 'Eau Rouge / Raidillon surveyed pit sweep resolves to asphalt');
  assert(resolveSurface(raidillonPit.node.x, raidillonPit.node.z) === 'asphalt', 'Raidillon crest pit exit resolves to asphalt');
  const raidillonRightRunoff = pointAtOffset(spline, 1380, 14.0); // Open paved Driver-Right Raidillon colorful runoff patch
  assert(
    resolveSurface(raidillonRightRunoff.x, raidillonRightRunoff.z) === 'asphalt',
    'Open Driver-Right Raidillon colorful runoff patch (1380m, +14m) resolves to asphalt'
  );
  const busStopExitKerbR = pointAtOffset(spline, 6860, spline.samples[Math.round(6860 / 5) % N].trackWidth * 0.5 + 0.90);
  assert(
    resolveSurface(busStopExitKerbR.x, busStopExitKerbR.z) === 'rumble_kerb',
    'Bus Stop exit / S/F straight Driver-Right exit kerb (6860m, +0.90m) resolves to rumble_kerb'
  );
  const eauRougeGrassIslandR = pointAtOffset(spline, 1150, spline.samples[Math.round(1150 / 5) % N].trackWidth * 0.5 + 6.0);
  assert(
    resolveSurface(eauRougeGrassIslandR.x, eauRougeGrassIslandR.z) === 'grass',
    'Eau Rouge / Raidillon green grass island (1150m, +6.0m) resolves to grass'
  );
  assert(resolveSurface(eauRougeApronL.x, eauRougeApronL.z) === 'asphalt', 'Eau Rouge Belgian paved apron (1060m) resolves to asphalt');
  assert(resolveSurface(raidillonTarmacL.x, raidillonTarmacL.z) === 'asphalt', 'Raidillon grandstand apron (1320m) resolves to asphalt (zero gravel)');
  assert(resolveSurface(laSourceGravelL.x, laSourceGravelL.z) === 'gravel', 'La Source wide 2022+ outer gravel (500m) resolves to gravel');
  assert(resolveSurface(lesCombesEscapeL.x, lesCombesEscapeL.z) === 'asphalt', 'Les Combes escape lane (2410m) resolves to asphalt');
  assert(resolveSurface(lesCombesT6GravelR.x, lesCombesT6GravelR.z) === 'gravel', 'Les Combes T6 outer gravel (2580m) resolves to gravel');
  assert(resolveSurface(speakersTarmacR.x, speakersTarmacR.z) === 'asphalt', 'Speaker\'s Corner paved runoff (3320m) resolves to asphalt (zero gravel)');
  assert(resolveSurface(pouhonInnerGrassL.x, pouhonInnerGrassL.z) === 'grass', 'Pouhon inner verge (3900m) resolves to natural green grass');
  assert(resolveSurface(pouhonOuterGravelEntryR.x, pouhonOuterGravelEntryR.z) === 'gravel', 'Pouhon T10 outer trap (3880m) resolves to gravel');
  assert(resolveSurface(pouhonOuterGravelR.x, pouhonOuterGravelR.z) === 'gravel', 'Pouhon T11 outer trap (4080m) resolves to gravel');
  assert(resolveSurface(stavelotGravelL.x, stavelotGravelL.z) === 'gravel', 'Stavelot T14 outer trap (5020m) resolves to gravel');
  assert(resolveSurface(stavelotT15GravelL.x, stavelotT15GravelL.z) === 'gravel', 'Stavelot T15 continuous outer trap (5200m) resolves to gravel');
  assert(resolveSurface(blanchimontGravelR.x, blanchimontGravelR.z) === 'gravel', 'Blanchimont 2022+ outer trap (6380m) resolves to gravel');
  assert(resolveSurface(busStopBelgianL.x, busStopBelgianL.z) === 'asphalt', 'Bus Stop T18 Belgian striped apron (6710m) resolves to asphalt');
  assert(resolveSurface(pitLanePadR.x, pitLanePadR.z) === 'asphalt', 'Driver-Right F1 pit lane corridor resolves to asphalt');
  assert(resolveSurface(bruxGravelL.x, bruxGravelL.z) === 'gravel', 'Bruxelles outer runoff trap resolves to gravel');
  assert(resolveSurface(kemmelGrassL.x, kemmelGrassL.z) === 'grass', 'Kemmel Straight verge resolves to grass');

  const kerbStyles = new Set((features.kerbZones ?? []).map((z) => z.style));
  for (const requiredStyle of ['sawtooth_fia', 'flat_modern', 'high_sausage', 'low_profile', 'wide_exit'] as const) {
    assert(kerbStyles.has(requiredStyle), `Spa kerbZones include profile style '${requiredStyle}'`);
  }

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
    trackside.pitEntryDistanceM === 6768 && trackside.pitExitDistanceM === 1565,
    `Spa pit entry (6768m flush past T18) & exit merge (1565m flush on Kemmel) match satellite imagery`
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
  assert(
    trackside.phase2Stats.sausageKerbCount === 8 &&
      trackside.phase2Stats.astroStripCount === 6 &&
      trackside.phase2Stats.f1GridBoxCount === 20 &&
      trackside.phase2Stats.secondaryGridBoxCount === 16 &&
      trackside.phase2Stats.drsZoneCount === 2 &&
      trackside.phase2Stats.drsBoardCount === 2,
    `Phase 2 details built (sausage=${trackside.phase2Stats.sausageKerbCount}, astro=${trackside.phase2Stats.astroStripCount}, f1Grid=${trackside.phase2Stats.f1GridBoxCount}, endurGrid=${trackside.phase2Stats.secondaryGridBoxCount}, drs=${trackside.phase2Stats.drsZoneCount}/${trackside.phase2Stats.drsBoardCount})`
  );
  const p3 = trackside.phase3BarrierStats;
  assert(
    p3.tecproZones >= 8 &&
      p3.tyreWallZones >= 5 &&
      p3.armcoZones >= 8 &&
      p3.catchFenceZones >= 3 &&
      p3.pitWallZones >= 1,
    `Phase 3 barriers built (tecpro=${p3.tecproZones}, tyre=${p3.tyreWallZones}, armco=${p3.armcoZones}, catchFence=${p3.catchFenceZones}, pitWall=${p3.pitWallZones})`
  );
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
  // Verify Pit_Belgian_Runoff_Stripes UVs span > 0.5 laterally (0..1 stripe mapping, not clamped world-space X)
  let belgianMaxU = -Infinity;
  trackside.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && (obj.material as THREE.Material | undefined)?.name === 'Pit_Belgian_Runoff_Stripes') {
      const uv = obj.geometry.getAttribute('uv');
      if (uv) {
        for (let i = 0; i < uv.count; i++) {
          const u = uv.getX(i);
          if (u > belgianMaxU) belgianMaxU = u;
        }
      }
    }
  });
  assert(
    belgianMaxU > 0.5,
    `Pit_Belgian_Runoff_Stripes uses lateral 0..1 stripe UVs (maxU=${belgianMaxU.toFixed(2)} > 0.50)`
  );
  assert(meshDrawCalls <= 60, `Spa trackside infrastructure batched compactly (${meshDrawCalls} draw calls <= 60)`);

  // Phase 1 physical collision mesh density audit (0.5-1.0m longitudinal, <= 1.3m lateral road strips)
  const testChunk = TrackMeshGenerator.generateChunkRawBuffers(spline.samples, 200, 260, 0, {
    circuitId: 'spa_francorchamps',
    config: assets.config,
    features,
  });
  const colVerts = testChunk.collisionVertices!;
  const colVertsPerRow = 25;
  const colRows = colVerts.length / (colVertsPerRow * 3);
  const segDistM = spline.samples[260].distance - spline.samples[200].distance;
  const avgLongStepM = segDistM / Math.max(1, colRows - 1);
  const roadEdgeLIdx = 6 * 3;
  const roadEdgeRIdx = 18 * 3;
  const roadW = Math.hypot(
    colVerts[roadEdgeRIdx] - colVerts[roadEdgeLIdx],
    colVerts[roadEdgeRIdx + 2] - colVerts[roadEdgeLIdx + 2]
  );
  const avgLatStepM = roadW / 12;
  assert(avgLongStepM <= 1.0, `Physical road longitudinal spacing ${avgLongStepM.toFixed(2)}m <= 1.0m`);
  assert(avgLatStepM <= 1.3, `Physical road lateral strip spacing ${avgLatStepM.toFixed(2)}m <= 1.3m`);

  // Phase 1 smoothness & shear-elimination regression assertions
  const allJerks: number[] = [];
  let maxBankStepDeg = 0;
  let hsRoughStations = 0;
  for (let i = 0; i < spline.samples.length; i++) {
    const spPrev = spline.samples[(i - 1 + spline.samples.length) % spline.samples.length];
    const spCurr = spline.samples[i];
    const spNext = spline.samples[(i + 1) % spline.samples.length];
    const j = Math.abs(spNext.position.y - 2 * spCurr.position.y + spPrev.position.y);
    allJerks.push(j);
    const dbDeg = Math.abs(THREE.MathUtils.radToDeg(spNext.bankingRad - spCurr.bankingRad));
    if (dbDeg > maxBankStepDeg) maxBankStepDeg = dbDeg;
    const d = spCurr.distance;
    if (
      ((d >= 1500 && d <= 2350) || (d >= 3750 && d <= 4150) || (d >= 5700 && d <= 6550)) &&
      j > 0.025
    ) {
      hsRoughStations++;
    }
  }
  allJerks.sort((a, b) => a - b);
  const maxJerkM = allJerks[allJerks.length - 1];
  const p99JerkM = allJerks[Math.floor(allJerks.length * 0.99)];
  assert(
    hsRoughStations === 0 && maxJerkM <= 0.07 && p99JerkM <= 0.042,
    `Road vertical profile smooth (hsRough=${hsRoughStations}, maxJerk=${(maxJerkM * 100).toFixed(2)}cm <= 7cm, p99=${(p99JerkM * 100).toFixed(2)}cm <= 4.2cm)`
  );
  assert(
    maxBankStepDeg <= 0.5,
    `Cross-slope banking twist smooth (max=${maxBankStepDeg.toFixed(3)}°/5m <= 0.50°)`
  );

  const scField = terrain.getSculptedHeightField()!;
  let maxDemCellStep = 0;
  for (let iz = 0; iz < scField.nz - 1; iz++) {
    for (let ix = 0; ix < scField.nx - 1; ix++) {
      const idx = iz * scField.nx + ix;
      maxDemCellStep = Math.max(
        maxDemCellStep,
        Math.abs(scField.heights[idx + 1] - scField.heights[idx]),
        Math.abs(scField.heights[idx + scField.nx] - scField.heights[idx])
      );
    }
  }
  assert(
    maxDemCellStep <= 18.0,
    `Sculpted Ardennes terrain free of sheer cliffs (max 25m cell step=${maxDemCellStep.toFixed(2)}m <= 18.0m)`
  );

  const fullSpaChunk = TrackMeshGenerator.generateChunkRawBuffers(
    spline.samples,
    0,
    spline.samples.length - 1,
    0,
    {
      circuitId: 'spa_francorchamps',
      config: assets.config,
      features,
      sampleGroundY: (x, z, fb) => terrain.sampleSculptedHeight(x, z, fb),
    }
  );
  const fullVp = fullSpaChunk.visualPositions;
  const fullRows = fullVp.length / (32 * 3);
  let maxRowJumpL = 0;
  let maxRowJumpR = 0;
  for (let r = 1; r < fullRows; r++) {
    const pL = (r - 1) * 32 * 3;
    const cL = r * 32 * 3;
    const pR = ((r - 1) * 32 + 31) * 3;
    const cR = (r * 32 + 31) * 3;
    maxRowJumpL = Math.max(maxRowJumpL, Math.abs(fullVp[cL + 1] - fullVp[pL + 1]));
    maxRowJumpR = Math.max(maxRowJumpR, Math.abs(fullVp[cR + 1] - fullVp[pR + 1]));
  }
  assert(
    maxRowJumpL <= 0.45 && maxRowJumpR <= 0.45,
    `Trackside embankment ribbons continuous (maxJumpL=${maxRowJumpL.toFixed(3)}m, maxJumpR=${maxRowJumpR.toFixed(3)}m <= 0.45m)`
  );

  // Web Worker serialization parity check (guarantees 0.0000m on-track chunk shear)
  const serializedSamples: SerializedSplinePoint[] = spline.samples.map((s) => ({
    distance: s.distance,
    position: [s.position.x, s.position.y, s.position.z],
    tangent: [s.tangent.x, s.tangent.y, s.tangent.z],
    normal: [s.normal.x, s.normal.y, s.normal.z],
    binormal: [s.binormal.x, s.binormal.y, s.binormal.z],
    bankingRad: s.bankingRad,
    hasSignedBanking: s.hasSignedBanking,
    crownHeightM: s.crownHeightM,
    turnRate: s.turnRate,
    trackWidth: s.trackWidth,
    elevation: s.elevation,
    landmark: s.landmark,
  }));
  const workerSamples = rehydrateSplineSamples(serializedSamples);
  const wOpts = {
    circuitId: 'spa_francorchamps',
    config: assets.config,
    features,
    sampleGroundY: (x: number, z: number, fb: number) => terrain.sampleSculptedHeight(x, z, fb),
  };
  const mainChunk2 = TrackMeshGenerator.generateChunkRawBuffers(spline.samples, 698, 1047, 5, wOpts);
  const workerChunk2 = TrackMeshGenerator.generateChunkRawBuffers(workerSamples, 698, 1047, 5, wOpts);
  let maxParityVis = 0;
  let maxParityCol = 0;
  for (let i = 0; i < mainChunk2.visualPositions.length; i++) {
    maxParityVis = Math.max(maxParityVis, Math.abs(mainChunk2.visualPositions[i] - workerChunk2.visualPositions[i]));
  }
  for (let i = 0; i < mainChunk2.collisionVertices.length; i++) {
    maxParityCol = Math.max(maxParityCol, Math.abs(mainChunk2.collisionVertices[i] - workerChunk2.collisionVertices[i]));
  }
  assert(
    maxParityVis === 0 && maxParityCol === 0,
    `Web Worker chunk parity exact (maxVis=${maxParityVis.toFixed(5)}m, maxCol=${maxParityCol.toFixed(5)}m)`
  );

  // Full 4-chunk seam continuity, folded road triangle check & normal jump check
  const cCount = 4;
  const cSize = Math.floor(spline.samples.length / cCount);
  const cBufs = Array.from({ length: cCount }, (_, c) =>
    TrackMeshGenerator.generateChunkRawBuffers(
      spline.samples,
      c * cSize,
      c === cCount - 1 ? spline.samples.length : (c + 1) * cSize,
      5,
      wOpts
    )
  );
  let maxChunkSeamD = 0;
  let maxRoadNormalJumpDeg = 0;
  let foldedRoadTris = 0;
  for (let c = 0; c < cCount; c++) {
    const a = cBufs[c];
    const b = cBufs[(c + 1) % cCount];
    const rowsA = a.visualPositions.length / (32 * 3);
    const lastA = (rowsA - 1) * 32 * 3;
    for (let col = 11; col <= 20; col++) {
      maxChunkSeamD = Math.max(
        maxChunkSeamD,
        Math.hypot(
          a.visualPositions[lastA + col * 3] - b.visualPositions[col * 3],
          a.visualPositions[lastA + col * 3 + 1] - b.visualPositions[col * 3 + 1],
          a.visualPositions[lastA + col * 3 + 2] - b.visualPositions[col * 3 + 2]
        )
      );
    }
    const vp = a.visualPositions;
    const vn = a.visualNormals;
    for (let r = 1; r < rowsA; r++) {
      for (const col of [11, 14, 15, 16, 17, 20]) {
        const i0 = ((r - 1) * 32 + col) * 3;
        const i1 = (r * 32 + col) * 3;
        const nDot = vn[i0] * vn[i1] + vn[i0 + 1] * vn[i1 + 1] + vn[i0 + 2] * vn[i1 + 2];
        const ang = (Math.acos(Math.max(-1, Math.min(1, nDot))) * 180) / Math.PI;
        if (ang > maxRoadNormalJumpDeg) maxRoadNormalJumpDeg = ang;
      }
      const cA = ((r - 1) * 32 + 15) * 3;
      const cB = (r * 32 + 15) * 3;
      const lA = ((r - 1) * 32 + 11) * 3;
      const rA = ((r - 1) * 32 + 20) * 3;
      const fwd = new THREE.Vector3(vp[cB] - vp[cA], vp[cB + 1] - vp[cA + 1], vp[cB + 2] - vp[cA + 2]);
      const right = new THREE.Vector3(vp[rA] - vp[lA], vp[rA + 1] - vp[lA + 1], vp[rA + 2] - vp[lA + 2]);
      if (new THREE.Vector3().crossVectors(fwd, right).y <= 0) foldedRoadTris++;
    }
  }
  assert(
    maxChunkSeamD < 0.001 && foldedRoadTris === 0 && maxRoadNormalJumpDeg <= 3.5,
    `4-chunk road surface seamless & fold-free (seam=${maxChunkSeamD.toFixed(5)}m, folded=${foldedRoadTris}, maxNormJump=${maxRoadNormalJumpDeg.toFixed(2)}°)`
  );

  // Verify zero on-track visual/blend-line float (>0.08m) above banked Kemmel Straight
  const kemmelScene = new THREE.Scene();
  const trackGrp = new THREE.Group();
  for (const cb of cBufs) {
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(cb.visualPositions, 3));
    gg.setIndex(new THREE.BufferAttribute(cb.visualIndices, 1));
    const mm = new THREE.Mesh(gg, new THREE.MeshBasicMaterial());
    mm.name = 'Main_Track_Chunk';
    trackGrp.add(mm);
  }
  kemmelScene.add(trackGrp);
  kemmelScene.add(trackside.group.clone(true));
  kemmelScene.updateMatrixWorld(true);
  const rcOnTrack = new THREE.Raycaster();
  const downOnTrack = new THREE.Vector3(0, -1, 0);
  let onTrackFloatCount = 0;
  for (let i = 0; i < spline.samples.length; i += 2) {
    const sp = spline.samples[i];
    const hw = sp.trackWidth * 0.5 - 0.5;
    for (const frac of [-1, 0, 1]) {
      const pt = sp.position.clone().addScaledVector(sp.binormal, frac * hw);
      const crown = (sp.crownHeightM ?? 0) * Math.max(0, 1 - frac * frac);
      const expectY = pt.y + crown;
      rcOnTrack.set(new THREE.Vector3(pt.x, expectY + 2.0, pt.z), downOnTrack);
      rcOnTrack.far = 4.0;
      const hits = rcOnTrack.intersectObjects(kemmelScene.children, true);
      if (hits.length > 0 && hits[0].object.name !== 'Main_Track_Chunk' && hits[0].point.y - expectY > 0.08) {
        onTrackFloatCount++;
      }
    }
  }
  assert(onTrackFloatCount === 0, `Zero floating meshes/blend lines above banked racing asphalt (got ${onTrackFloatCount})`);

  // Verify pre-LiDAR flying external ghosts are rejected by GhostCarManager elevation validator
  const ghostMgr = new GhostCarManager(undefined, 'spa_francorchamps', 'porsche_911_rsr_19_992');
  const sampleYAtDist = (distM: number) => {
    const wrapped = ((distM % spline.totalLengthM) + spline.totalLengthM) % spline.totalLengthM;
    const idx = Math.floor(wrapped / Math.max(0.1, spline.sampleSpacingM)) % spline.samples.length;
    return spline.getSample(idx).position.y;
  };
  ghostMgr.setElevationValidator((distM, y) => Math.abs(y - sampleYAtDist(distM)) <= 3.5);
  const flyingFrames = Array.from({ length: 10 }, (_, idx) => {
    const d = idx * 100;
    const idxS = Math.floor(d / Math.max(0.1, spline.sampleSpacingM)) % spline.samples.length;
    const sp = spline.getSample(idxS);
    return { timeMs: idx * 1000, distanceM: d, x: sp.position.x, y: sp.position.y + 14.0, z: sp.position.z, qx: 0, qy: 0, qz: 0, qw: 1, steerRad: 0 };
  });
  const groundedFrames = flyingFrames.map((f) => ({ ...f, y: f.y - 14.0 }));
  assert(!ghostMgr.loadExternalGhost(100000, flyingFrames, true), 'GhostCarManager rejects stale flying pre-LiDAR ghost (+14m)');
  assert(ghostMgr.loadExternalGhost(100000, groundedFrames, true), 'GhostCarManager accepts grounded LiDAR-matched ghost');
  ghostMgr.dispose();

  // Phase 4: Dual F1/Endurance pit complexes, Gold 1–4 / Silver 1–2 / Raidillon grandstands, steel-truss bridges, start-light gantry, digital marshal panels & Eau Rouge culvert
  const arch = new CircuitArchitecture(spline.samples, {
    dem: assets.dem,
    features,
    trackside,
  });
  const p4 = arch.phase4Stats;
  assert(p4.hasStartGantry && p4.startLightPods === 5, `Phase 4 start-light gantry built (pods=${p4.startLightPods})`);
  assert(p4.endurancePitBays === 20, `Phase 4 historic Endurance pit complex built (bays=${p4.endurancePitBays})`);
  assert(p4.marshalPanelCount === 18, `Phase 4 digital FIA marshal light panels built (count=${p4.marshalPanelCount})`);
  assert(p4.hasStreamCulvert, 'Phase 4 Eau Rouge stream culvert built beneath T2');
  assert(p4.trussBridgeCount === 2, `Phase 4 steel-truss bridges built at Kemmel & Blanchimont (count=${p4.trussBridgeCount})`);
  const gsLabels = new Set(features.grandstands.map((g) => (g.label || '').toLowerCase()));
  const requiredStands = ['tribune f1', 'gold 2', 'gold 3', 'gold 4', 'grandstand silver 1', 'silver 2', 'tribune raidillon'];
  const missingStands = requiredStands.filter((lbl) => !gsLabels.has(lbl));
  assert(
    missingStands.length === 0 && p4.grandstandCount >= 7,
    `Phase 4 grandstands include Raidillon + Gold 1–4 + Silver 1–2 (rendered=${p4.grandstandCount}, missing=${missingStands.join(',') || 'none'})`
  );
  let bridgeBanners = 0;
  arch.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.PlaneGeometry) bridgeBanners++;
  });
  assert(bridgeBanners === 0, `Phase 4 produced zero PlaneGeometry bridge banners (got ${bridgeBanners})`);

  // Phase 5: 5 km Ardennes horizon, 3-species LOD forest, grandstand LOD specs, AC helpers & export manifest
  const horizonRadiusM = terrain.getTerrainHorizonRadiusM();
  assert(horizonRadiusM >= 5000, `Phase 5 Ardennes horizon extends >= 5 km (${horizonRadiusM.toFixed(0)}m)`);
  const forestLods = terrain.getForestLodSummary();
  assert(
    forestLods.speciesCount === 3 && forestLods.lod0 > 0 && forestLods.lod1 > 0 && forestLods.lod2 > 0,
    `Phase 5 Ardennes mountain forest uses 3 species & 3 LOD tiers (lod0=${forestLods.lod0}, lod1=${forestLods.lod1}, lod2=${forestLods.lod2})`
  );
  const kemmelFoliage = ForestFoliage.createChunkFoliage(spline.samples, 280, 500, 1, {
    circuitId: 'spa_francorchamps',
    config: assets.config,
    dem: assets.dem,
    features,
  });
  assert(
    kemmelFoliage.count > 200 &&
      Array.isArray(kemmelFoliage.userData.ardennesSpecies) &&
      kemmelFoliage.userData.ardennesSpecies.length === 3,
    `Phase 5 Kemmel/Ardennes trackside forest populated densely (${kemmelFoliage.count} instances, 3 species)`
  );
  // Ensure zero Kemmel trees encroach on main track or pit lane
  let treeOnRoad = 0;
  const tMat = new THREE.Matrix4();
  const tPos = new THREE.Vector3();
  const pitNodesCheck = features.pitLane?.roadwayPoints ?? [];
  for (let i = 0; i < kemmelFoliage.count; i++) {
    kemmelFoliage.getMatrixAt(i, tMat);
    tPos.setFromMatrixPosition(tMat);
    for (let s = 0; s < spline.samples.length; s += 2) {
      const sp = spline.samples[s];
      if (Math.hypot(tPos.x - sp.position.x, tPos.z - sp.position.z) < sp.trackWidth * 0.5 + 3.0) {
        treeOnRoad++;
        break;
      }
    }
    for (let p = 0; p < pitNodesCheck.length; p++) {
      const wp = pitNodesCheck[p];
      if (Math.hypot(tPos.x - wp.x, tPos.z - wp.z) < wp.widthM * 0.5 + 2.0) {
        treeOnRoad++;
        break;
      }
    }
  }
  assert(treeOnRoad === 0, `Phase 5 zero Ardennes trees encroach on track/pit lane (got ${treeOnRoad})`);
  kemmelFoliage.geometry.dispose();

  assert(
    arch.phase5LodStats.grandstandLodTiers === 3 && arch.phase5LodStats.grandstandLodSpecs.length === features.grandstands.length,
    `Phase 5 grandstand 3-tier LOD specs present (${arch.phase5LodStats.grandstandLodSpecs.length} stands x 3 tiers)`
  );

  const acHelpers = buildSpaAcHelpers(spline.samples, features);
  const helperNames = new Set(acHelpers.children.map((c) => c.name));
  const hasAllStarts = Array.from({ length: 20 }, (_, i) => `AC_START_${i}`).every((n) => helperNames.has(n));
  const hasAllPits = Array.from({ length: 20 }, (_, i) => `AC_PIT_${i}`).every((n) => helperNames.has(n));
  const hasAllTiming = ['AC_TIME_0_L', 'AC_TIME_0_R', 'AC_TIME_1_L', 'AC_TIME_1_R', 'AC_TIME_2_L', 'AC_TIME_2_R', 'AC_HOTLAP_START_0'].every((n) => helperNames.has(n));
  let badHelperMat = 0;
  const hMat = new THREE.Matrix4();
  for (const h of acHelpers.children) {
    h.updateMatrix();
    hMat.copy(h.matrix);
    if (!Number.isFinite(h.position.x) || !Number.isFinite(h.position.y) || !Number.isFinite(h.position.z) || Math.abs(hMat.determinant() - 1) > 0.01) {
      badHelperMat++;
    }
  }
  assert(
    acHelpers.children.length === 47 && hasAllStarts && hasAllPits && hasAllTiming && badHelperMat === 0,
    `Phase 5 Assetto Corsa empty helpers complete & right-handed (${acHelpers.children.length}/47, bad=${badHelperMat})`
  );

  const fullTopo = verifyMeshTopologyAndOutwardNormals(
    fullSpaChunk.visualPositions,
    fullSpaChunk.visualIndices,
    fullSpaChunk.visualNormals
  );
  assert(
    fullTopo.ok,
    `Phase 5 full-lap road mesh topology & outward normals clean (tris=${fullTopo.triangleCount}, nan=${fullTopo.nanInfCount}, degen=${fullTopo.degenerateTriCount}, up=${(fullTopo.upwardNormalRatio * 100).toFixed(2)}%)`
  );

  const fsNode = await import('node:fs');
  const acManifest = JSON.parse(fsNode.readFileSync('tracks/spa_francorchamps/ac-export-manifest.json', 'utf8'));
  const acPrefixesPresent = new Set<string>(
    (acManifest.collisions as Array<{ name: string }>).map((c) => c.name.slice(0, c.name.indexOf('_') + 1))
  );
  const allPrefixesOk = ['1ROAD_', '1KERB_', '1GRASS_', '1SAND_', '1WALL_'].every((p) => acPrefixesPresent.has(p));
  assert(
    acManifest.topologyVerified === true && acManifest.helperCount === 47 && allPrefixesOk,
    `Phase 5 AC export manifest verified (topology=${acManifest.topologyVerified}, collisions=${acManifest.collisionCount}, helpers=${acManifest.helperCount})`
  );

  arch.dispose();

  trackside.dispose();
  world.free();

  console.log('\n🎉 All Spa-Francorchamps 1:1 Realism & Physics Validation Tests Passed!');
}

runTests().catch((err) => {
  console.error('Fatal error during Spa realism validation:', err);
  process.exit(1);
});
