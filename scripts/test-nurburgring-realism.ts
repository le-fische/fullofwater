/**
 * Validation Script: test-nurburgring-realism.ts
 *
 * Comprehensive Spa-spec validation for all 3 unified Nürburgring layouts:
 *   - gp_strecke   (5,148 m official, 3 sectors, 30-garage GP pit lane)
 *   - nordschleife (20,832 m official, 9 sectors, T13 pit lane, Karussell -33°, Kleines Karussell -22°)
 *   - 24h          (25,378 m official, 9 sectors, 30-garage GP pit lane, 24h Variante Cut)
 */

import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { TrackMode } from '../src/common/types';
import { getTrackSectorDefinitions } from '../src/common/track-sectors';
import { TrackLapTimer } from '../src/host/streaming/lap-timer';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { createTrackSurfaceResolver } from '../src/host/streaming/track-surface-resolver';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { bakeSpaSurface } from '../src/host/streaming/spa-surface';
import { detectBrakingZones } from '../src/host/render/trackside-assets';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { VehicleRegistry } from '../src/common/vehicle-registry';

let passed = 0;
function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
  passed++;
  console.log(`  ✅ ${message}`);
}

function readCsvElevs(relPath: string): number[] {
  const lines = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8').trim().split('\n').slice(1);
  return lines.map((l) => Number(l.split(',')[3]));
}

async function runTests(): Promise<void> {
  console.log('\n==============================================================');
  console.log('🇩🇪 VALIDATION: NÜRBURGRING COMPLEX (GP / NORDSCHLEIFE / 24H)');
  console.log('==============================================================\n');

  const specs: Array<{
    id: string;
    mode: TrackMode;
    officialLen: number;
    sectorCount: number;
    minDeltaY: number;
    minPitNodes: number;
    minBrakingBoards: number;
    expectedLapRangeS: [number, number];
  }> = [
    {
      id: 'gp_strecke',
      mode: TrackMode.GP_STRECKE,
      officialLen: 5148,
      sectorCount: 3,
      minDeltaY: 54.0,
      minPitNodes: 60,
      minBrakingBoards: 16,
      expectedLapRangeS: [105, 140],
    },
    {
      id: 'nordschleife',
      mode: TrackMode.NORDSCHLEIFE,
      officialLen: 20832,
      sectorCount: 9,
      minDeltaY: 290.0,
      minPitNodes: 15,
      minBrakingBoards: 0,
      expectedLapRangeS: [355, 480],
    },
    {
      id: '24h',
      mode: TrackMode.NURBURGRING_24H,
      officialLen: 25378,
      sectorCount: 9,
      minDeltaY: 290.0,
      minPitNodes: 55,
      minBrakingBoards: 15,
      expectedLapRangeS: [430, 580],
    },
  ];

  const splines: Record<string, CircuitCenterline> = {};
  const gt3Car = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');

  for (const spec of specs) {
    console.log(`\n--- ${spec.id.toUpperCase()} ---`);
    const assets = await loadCircuitRuntimeAssets(spec.id);
    assert(Boolean(assets.features), `[${spec.id}] Loaded features.json`);
    const features = assets.features!;
    const spline = new CircuitCenterline(spec.id, assets.rawData, assets.config);
    splines[spec.id] = spline;

    // 1. Official Timing & Sector Gates
    const timer = new TrackLapTimer(spline.totalLengthM, spec.mode);
    const sectors = getTrackSectorDefinitions(spec.mode);
    assert(timer.timingLengthM === spec.officialLen, `[${spec.id}] Official timing length = ${spec.officialLen}m`);
    assert(sectors.length === spec.sectorCount, `[${spec.id}] Sector count = ${spec.sectorCount}`);
    const tick = (d: number, t: number) => timer.update(d * spline.totalLengthM / spec.officialLen, false, t);
    tick(spec.officialLen - 2, 0);
    tick(2, 100);
    tick(spec.officialLen * 0.5, 60000);
    tick(spec.officialLen - 2, 120000);
    const finish = tick(2, 120100);
    assert(
      Math.abs(finish.lastLapTimeMs! - 120000) < 0.05 && Math.abs(finish.trackDistanceM - 2) < 0.05,
      `[${spec.id}] Sub-frame lap rollover preserves time and calibrated distance`
    );

    // 2. True 1m DGM1 Elevation Relief
    let minY = Infinity;
    let maxY = -Infinity;
    let minBankDeg = Infinity;
    let maxBankDeg = -Infinity;
    for (const sp of spline.samples) {
      if (sp.elevation < minY) minY = sp.elevation;
      if (sp.elevation > maxY) maxY = sp.elevation;
      const bDeg = THREE.MathUtils.radToDeg(sp.bankingRad);
      if (bDeg < minBankDeg) minBankDeg = bDeg;
      if (bDeg > maxBankDeg) maxBankDeg = bDeg;
    }
    assert(Boolean(assets.rawData.lidarSource), `[${spec.id}] Uses real LVermGeo RLP DGM1 1m LiDAR`);
    assert(
      maxY - minY >= spec.minDeltaY,
      `[${spec.id}] Elevation relief ΔY=${(maxY - minY).toFixed(2)}m >= ${spec.minDeltaY}m`
    );
    if (spec.id !== 'gp_strecke') {
      assert(minBankDeg <= -30.0, `[${spec.id}] Karussell steep banking preserved (minBank=${minBankDeg.toFixed(1)}°)`);
    }

    // 3. Explicit Braking Marker Boards
    const boards = detectBrakingZones(spline.samples, spec.id);
    assert(
      boards.length >= spec.minBrakingBoards,
      `[${spec.id}] Explicit braking boards count = ${boards.length} >= ${spec.minBrakingBoards}`
    );

    // 4. Stride-1 Active Corridor Encroachment Audit (buildings, grandstands, blockoffs)
    let buildingHits = 0;
    let grandstandHits = 0;
    let blockoffHits = 0;
    const sampleStep = 1;
    for (const b of features.buildings ?? []) {
      const r = Math.min(b.lengthM, b.widthM) * 0.5;
      for (let i = 0; i < spline.samples.length; i += sampleStep) {
        const sp = spline.samples[i];
        const d = Math.hypot(b.x - sp.position.x, b.z - sp.position.z);
        if (d < sp.trackWidth * 0.5 + r * 0.65) {
          buildingHits++;
          break;
        }
      }
    }
    for (const gs of features.grandstands ?? []) {
      const r = Math.min(gs.lengthM, gs.widthM) * 0.5;
      for (let i = 0; i < spline.samples.length; i += sampleStep) {
        const sp = spline.samples[i];
        const d = Math.hypot(gs.x - sp.position.x, gs.z - sp.position.z);
        if (d < sp.trackWidth * 0.5 + r * 0.7) {
          grandstandHits++;
          break;
        }
      }
    }
    for (const bo of features.blockoffBarriers ?? []) {
      const ca = Math.cos(bo.yawRad);
      const sa = Math.sin(bo.yawRad);
      const rx = ca;
      const rz = -sa;
      let hit = false;
      for (const f of [-0.5, -0.25, 0, 0.25, 0.5]) {
        const px = bo.x + rx * bo.widthM * f;
        const pz = bo.z + rz * bo.widthM * f;
        for (let i = 0; i < spline.samples.length; i += sampleStep) {
          const sp = spline.samples[i];
          if (Math.hypot(px - sp.position.x, pz - sp.position.z) < sp.trackWidth * 0.5 + 0.5) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
      if (hit) blockoffHits++;
    }
    assert(buildingHits === 0, `[${spec.id}] Zero building intrusions on active track (got ${buildingHits})`);
    assert(grandstandHits === 0, `[${spec.id}] Zero grandstand intrusions on active track (got ${grandstandHits})`);
    assert(blockoffHits === 0, `[${spec.id}] Zero block-off barrier intrusions on active track (got ${blockoffHits})`);

    // 5. Pit Lane Continuous Asphalt Surface Probe
    const pitNodes = features.pitLane?.roadwayPoints ?? [];
    assert(pitNodes.length >= spec.minPitNodes, `[${spec.id}] Pit roadway nodes = ${pitNodes.length} >= ${spec.minPitNodes}`);
    const resolver = createTrackSurfaceResolver(spline, features, assets.config);
    let pitNonAsphalt = 0;
    for (let i = 0; i < pitNodes.length; i++) {
      const pn = pitNodes[i];
      const surf = resolver(pn.x, pn.z);
      if (surf !== 'asphalt') pitNonAsphalt++;
    }
    assert(pitNonAsphalt === 0, `[${spec.id}] Pit lane surface 100% asphalt (non-asphalt=${pitNonAsphalt}/${pitNodes.length})`);

    // 6. AI Racing Line Bounds & Realistic GT3 Lap Projection
    const aiTrack = new AiTrack(spline, gt3Car);
    let outOfBounds = 0;
    let estLapS = 0;
    for (const nd of aiTrack.nodes) {
      if (Math.abs(nd.offset) > nd.width * 0.5 - 0.75 || !Number.isFinite(nd.speed) || nd.speed <= 5) {
        outOfBounds++;
      }
    }
    // A backward braking envelope alone assumes instant acceleration on exit.
    // Warm up one lap before measuring a rolling, power-limited projection.
    let speed = 0;
    for (let lap=0; lap<2; lap++) {
      for (const nd of aiTrack.nodes) {
        const ds=aiTrack.step*nd.pathScale;
        const load=aiTrack.lateralLoad(speed,nd.bend,1,nd.compression);
        const drive=aiTrack.acceleration(speed,nd.grade,Math.sqrt(1-load*load),1,1);
        speed=Math.min(nd.speed, Math.sqrt(Math.max(1,speed*speed+2*drive*ds)));
        if (lap) estLapS+=ds/speed;
      }
    }
    assert(outOfBounds === 0, `[${spec.id}] AI racing line strictly inside road corridor (violations=${outOfBounds})`);
    assert(
      estLapS >= spec.expectedLapRangeS[0] && estLapS <= spec.expectedLapRangeS[1],
      `[${spec.id}] Projected GT3 dry lap = ${estLapS.toFixed(1)}s within [${spec.expectedLapRangeS[0]}, ${spec.expectedLapRangeS[1]}]s`
    );

    // 7. Spa-Spec Surface Baking Smoke Check (chunk 0)
    const endIdx = Math.min(spline.samples.length - 1, 180);
    const chunk = TrackMeshGenerator.generateChunkMesh(spline.samples, 0, endIdx, 0, {
      circuitId: spec.id,
      config: assets.config,
      features,
    });
    bakeSpaSurface(chunk.visualGeometry, spline.totalLengthM, undefined, features.bridges, spec.id);
    const wp = chunk.visualGeometry.attributes.aWheelPath;
    assert(Boolean(wp && wp.count > 0), `[${spec.id}] bakeSpaSurface produced aWheelPath (${wp?.count ?? 0} verts)`);
    let badWp = 0;
    for (let i = 0; i < wp.count; i++) {
      if (!Number.isFinite(wp.getX(i))) badWp++;
    }
    assert(badWp === 0, `[${spec.id}] Zero NaN wheel-path wear values`);
    chunk.visualGeometry.dispose();
  }

  // 8. Raw 1m DGM1 Compression Fidelity Check (prove valleys are NOT filled in)
  console.log('\n--- RAW DGM1 COMPRESSION FIDELITY ---');
  const rawNord = readCsvElevs('tracks/nordschleife/nordschleife_lidar_1m.csv');
  const nordOsm = JSON.parse(fs.readFileSync('tracks/nordschleife/osm_nordschleife.json', 'utf8'));
  const checkSpots: Array<[string, number]> = [
    ['Quiddelbacher Höhe', 2095],
    ['Flugplatz', 2520],
    ['Fuchsröhre', 4825],
    ['Wippermann', 13740],
    ['Brünnchen', 14360],
    ['Pflanzgarten', 15280],
    ['Sprunghügel', 15835],
    ['Mini-Karussell', 17215],
  ];
  for (const [label, d] of checkSpots) {
    const idx = Math.min(rawNord.length - 1, Math.round(d / 5.0));
    const diff = Math.abs(nordOsm.points[idx][1] - rawNord[idx]);
    assert(diff < 0.8, `[DGM1 fidelity] ${label} (${d}m): |new - raw| = ${diff.toFixed(3)}m < 0.80m`);
  }

  // 9. Cross-Layout Junction Elevation Parity (GP ↔ 24h & Nordschleife ↔ 24h)
  console.log('\n--- 3-LAYOUT JUNCTION PARITY ---');
  const checkParity = (a: CircuitCenterline, b: CircuitCenterline, label: string) => {
    let worst = 0;
    let matched = 0;
    for (let i = 0; i < a.samples.length; i += 5) {
      const pa = a.samples[i].position;
      let bd2 = Infinity;
      let by = pa.y;
      for (let j = 0; j < b.samples.length; j += 2) {
        const pb = b.samples[j].position;
        const d2 = (pa.x - pb.x) ** 2 + (pa.z - pb.z) ** 2;
        if (d2 < bd2) {
          bd2 = d2;
          by = pb.y;
        }
      }
      if (bd2 < 1.5 * 1.5) {
        worst = Math.max(worst, Math.abs(pa.y - by));
        matched++;
      }
    }
    assert(matched >= 10 && worst < 0.25, `[Parity] ${label}: matched=${matched}, max|ΔY|=${worst.toFixed(3)}m < 0.25m`);
  };
  checkParity(splines.gp_strecke, splines['24h'], 'GP vs 24h');
  checkParity(splines.nordschleife, splines['24h'], 'Nordschleife vs 24h');

  console.log(`\n==============================================================`);
  console.log(`✅ ALL ${passed} NÜRBURGRING COMPLEX REALISM CHECKS PASSED`);
  console.log(`==============================================================\n`);
}

runTests().catch((err) => {
  console.error('❌ Nürburgring realism test failed:', err);
  process.exit(1);
});
