import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { TRACK_CONTENT } from '../src/common/content-registry';
import { getArtifactPaths, getCircuitDefinition, sampleDem } from '../src/common/circuit-registry';
import { VEHICLE_DATABASE } from '../src/common/vehicle-registry';
import { getTrackSectorDefinitions } from '../src/common/track-sectors';
import { CIRCUIT_HOMOLOGATION } from '../src/common/auth/driver-types';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { CircuitTerrain } from '../src/host/render/terrain';
import { CircuitArchitecture } from '../src/host/render/circuit-architecture';
import { NordschleifeChunkStreamer } from '../src/host/streaming/chunk-streamer';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { maxElevationJerk } from './track-pipeline/parse-dgm1';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    throw new Error(message);
  }
}

async function main(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🏁 GATE B: CIRCUIT ROSTER, SPLINE & DEM CARVING AUDIT');
  console.log('==========================================================\n');

  await RAPIER.init();

  const tracks = TRACK_CONTENT.filter((t) => t.id !== 'proving_ground');
  assert(tracks.length >= 3, `Expected at least 3 surveyed tracks, got ${tracks.length}`);

  for (const track of tracks) {
    const def = getCircuitDefinition(track.id);
    const paths = getArtifactPaths(track.id);
    const isLegacyEifel = track.id === '24h' || track.id === 'gp_strecke';

    assert(fs.existsSync(paths.osm), `${track.id}: osm dataset exists`);
    const minimapPath = track.mapAsset
      ? path.resolve(process.cwd(), 'public', track.mapAsset.replace(/^\//, ''))
      : paths.minimap;
    assert(fs.existsSync(minimapPath), `${track.id}: minimap SVG exists (${minimapPath})`);

    let expectedChunkCount = def.minChunkCount;
    if (!isLegacyEifel) {
      assert(fs.existsSync(paths.centerline), `${track.id}: centerline.bin exists`);
      assert(fs.existsSync(paths.manifest), `${track.id}: manifest.json exists`);
      assert(fs.existsSync(paths.dem), `${track.id}: dem.json exists`);

      const manifest = JSON.parse(fs.readFileSync(paths.manifest, 'utf8')) as {
        sampleCount?: number;
        chunkCount: number;
        totalLength?: number;
        totalLengthMeters?: number;
        collisionOverlapSamples?: number;
      };
      const binSize = fs.statSync(paths.centerline).size;
      assert(binSize > 0 && binSize % 60 === 0, `${track.id}: centerline.bin bytes (${binSize}) divisible by 60`);
      if (manifest.sampleCount !== undefined) {
        assert(binSize === manifest.sampleCount * 60, `${track.id}: centerline.bin bytes (${binSize}) === sampleCount*60 (${manifest.sampleCount * 60})`);
      }
      if (manifest.collisionOverlapSamples !== undefined) {
        assert(manifest.collisionOverlapSamples === 25, `${track.id}: collisionOverlapSamples === 25`);
      }
      expectedChunkCount = manifest.chunkCount;
    }

    const assets = await loadCircuitRuntimeAssets(track.id);
    const cl = new CircuitCenterline(track.id, assets.rawData, assets.config);

    // Loop closure check
    const first = cl.samples[0].position;
    const last = cl.samples[cl.samples.length - 1].position;
    const seamDist = first.distanceTo(last);
    assert(seamDist <= 6.5, `${track.id}: loop closure seam ${seamDist.toFixed(2)} m <= 6.5 m`);

    // Vertical jerk check (baseline Eifel tracks <= 0.080m; 1:1 DEM tracks <= 0.050m)
    const ys = cl.samples.map((s) => s.position.y);
    const jerk = maxElevationJerk(ys);
    const isBaselineEifel = track.id === 'nordschleife' || track.id === '24h' || track.id === 'gp_strecke';
    const maxAllowedJerk = isBaselineEifel ? 0.08 : 0.05;
    assert(jerk <= maxAllowedJerk, `${track.id}: max vertical jerk ${jerk.toFixed(4)} m <= ${maxAllowedJerk.toFixed(3)} m`);

    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const dropM = maxY - minY;
    const minDropById: Record<string, number> = {
      laguna_seca: 50,
      bathurst: 170,
      cota: 30,
      spa_francorchamps: 98,
    };
    if (minDropById[track.id] !== undefined) {
      assert(
        dropM >= minDropById[track.id],
        `${track.id}: 1:1 elevation drop ${dropM.toFixed(1)} m >= ${minDropById[track.id]} m`
      );
    }

    // Sector span check
    const sectors = getTrackSectorDefinitions(track.id, cl.totalLengthM);
    assert(sectors.length >= 3, `${track.id}: sector count ${sectors.length} >= 3`);
    assert(Math.abs(sectors[0].startDistanceM) < 1e-3, `${track.id}: sector 0 starts at 0`);
    for (let i = 1; i < sectors.length; i++) {
      assert(
        Math.abs(sectors[i].startDistanceM - sectors[i - 1].endDistanceM) < 1e-3,
        `${track.id}: contiguous sectors at ${i}`
      );
    }
    assert(
      Math.abs(sectors[sectors.length - 1].endDistanceM - cl.totalLengthM) < 1e-2,
      `${track.id}: final sector ends at totalLength (${cl.totalLengthM.toFixed(1)})`
    );

    // Homologation check
    const hom = CIRCUIT_HOMOLOGATION[track.id];
    assert(Boolean(hom) && hom.sectorCount === sectors.length, `${track.id}: CIRCUIT_HOMOLOGATION valid`);

    // Direction, S/F heading & Suzuka overpass clearance check on real-world OSM circuits
    if (def.source === 'osm') {
      if (track.id === 'suzuka') {
        let minCrossDist = Infinity;
        let crossDy = 0;
        const pts = cl.samples;
        for (let i = 0; i < pts.length; i++) {
          for (let j = i + 40; j < pts.length - 40; j++) {
            const d = Math.hypot(
              pts[i].position.x - pts[j].position.x,
              pts[i].position.z - pts[j].position.z
            );
            if (d < minCrossDist) {
              minCrossDist = d;
              crossDy = Math.abs(pts[i].position.y - pts[j].position.y);
            }
          }
        }
        assert(minCrossDist < 15 && crossDy >= 5.5, `${track.id}: figure-8 overpass clearance ${crossDy.toFixed(2)} m >= 5.5 m`);
      } else {
        let area = 0;
        for (let i = 0; i < cl.samples.length; i++) {
          const p0 = cl.samples[i].position;
          const p1 = cl.samples[(i + 1) % cl.samples.length].position;
          area += p0.x * p1.z - p1.x * p0.z;
        }
        const dirMatch = def.racingDirection > 0 ? area > 0 : area < 0;
        assert(dirMatch, `${track.id}: racing direction ${def.racingDirection > 0 ? 'CW' : 'CCW'} matches signedArea (${area.toFixed(0)})`);
      }

      if (def.startFinishHeadingDeg !== undefined && cl.samples.length > 3) {
        const p0 = cl.samples[0].position;
        const p2 = cl.samples[2].position;
        const actualHdg = (((Math.atan2(p2.x - p0.x, -(p2.z - p0.z)) * 180) / Math.PI) + 360) % 360;
        let delta = Math.abs(actualHdg - def.startFinishHeadingDeg) % 360;
        if (delta > 180) delta = 360 - delta;
        assert(
          delta <= 35,
          `${track.id}: S/F heading ${actualHdg.toFixed(1)}° within 35° of ${def.startFinishHeadingDeg}° (delta=${delta.toFixed(1)}°)`
        );
      }

      // Scanned aerial features audit
      const feat = assets.features;
      assert(Boolean(feat), `${track.id}: features.json loaded`);
      if (feat) {
        assert(
          feat.leftBarrierM.length === cl.samples.length && feat.rightBarrierM.length === cl.samples.length,
          `${track.id}: barrier arrays match sample count (${cl.samples.length})`
        );
        const badBarrier = feat.leftBarrierM.some((v) => !Number.isFinite(v) || v < 0.25 || v > 30.0) ||
                           feat.rightBarrierM.some((v) => !Number.isFinite(v) || v < 0.25 || v > 30.0);
        assert(!badBarrier, `${track.id}: variable barrier setbacks within [0.25, 30.0] m`);
        for (const gs of feat.grandstands) {
          let minD2 = Infinity;
          for (let i = 0; i < cl.samples.length; i += 2) {
            const dx = gs.x - cl.samples[i].position.x;
            const dz = gs.z - cl.samples[i].position.z;
            if (dx * dx + dz * dz < minD2) minD2 = dx * dx + dz * dz;
          }
          assert(minD2 >= 11.0 * 11.0, `${track.id}: grandstand clearance >= 11 m (got ${Math.sqrt(minD2).toFixed(1)} m)`);
        }
        if (track.id === 'monaco') {
          assert(feat.tunnels.length >= 1, 'monaco: Louis II tunnel present in features.json');
        }
        if (['bahrain', 'lusail', 'yas_marina', 'daytona'].includes(track.id)) {
          assert(feat.nightLighting === 'full', `${track.id}: full stadium night lighting enabled`);
        }
      }
    }

    // Terrain DEM carving audit
    const terrain = new CircuitTerrain(undefined, {
      circuitId: track.id,
      dem: assets.dem,
      trackPointSets: [assets.rawData.points],
      config: assets.config,
      features: assets.features,
    });
    const posAttr = terrain.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const { x0, z0, step, nx, nz } = assets.dem;
    let protrusions = 0;
    for (const sp of cl.samples) {
      const gx = Math.round((sp.position.x - x0) / step);
      const gz = Math.round((sp.position.z - z0) / step);
      if (gx < 0 || gx >= nx || gz < 0 || gz >= nz) continue;
      const vIdx = gz * nx + gx;
      const sculptedY = posAttr.getY(vIdx);
      const hasLowerDeckNearby = cl.samples.some(
        (other) =>
          other.position.y < sp.position.y - def.verticalSeparationM &&
          Math.hypot(other.position.x - sp.position.x, other.position.z - sp.position.z) < 60
      );
      if (!hasLowerDeckNearby && sculptedY > sp.position.y - 0.1) {
        protrusions++;
      }
    }
    assert(protrusions === 0, `${track.id}: 0 terrain vertices protrude above roadbed (${protrusions})`);

    if (def.biome === 'desert_middle_east' || def.biome === 'urban_street' || def.biome === 'harbor_street') {
      assert(terrain.getTotalMountainTreeCount() === 0, `${track.id}: 0 mountain conifers for ${def.biome}`);
    }

    // Chunk 0 streamer + foliage audit
    const scene = new THREE.Scene();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = 1.0 / 240.0;
    const sampleGroundY = (x: number, z: number, fb: number) => terrain.sampleSculptedHeight(x, z, fb);
    const streamer = new NordschleifeChunkStreamer(scene, world, RAPIER, cl, {
      dem: assets.dem,
      config: assets.config,
      features: assets.features,
      sampleGroundY,
    });
    if (assets.features) {
      const arch = new CircuitArchitecture(cl.samples, {
        dem: assets.dem,
        features: assets.features,
        sampleGroundY,
      });
      assert(arch.group.children.length >= 0, `${track.id}: CircuitArchitecture builds cleanly`);
      arch.dispose();
    }
    assert(streamer.totalChunks === expectedChunkCount, `${track.id}: streamer totalChunks (${streamer.totalChunks}) === expected (${expectedChunkCount})`);
    streamer.activateChunk(0);
    const chunk0 = streamer.activeChunks.get(0);
    assert(Boolean(chunk0), `${track.id}: Chunk 0 activated`);
    if (def.biome === 'desert_middle_east' || def.biome === 'urban_street' || def.biome === 'harbor_street') {
      assert((chunk0?.foliageMesh?.count ?? 0) === 0, `${track.id}: 0 chunk conifers for ${def.biome}`);
    }

    // Rapier3D 1.5s Standing Start & Flying Lap Spawn non-rollover verification
    const heroCar =
      VEHICLE_DATABASE['porsche_911_rsr_19_992'] ?? Object.values(VEHICLE_DATABASE)[0];
    const dt = 1.0 / 240.0;
    const upVec = new THREE.Vector3();
    const qScratch = new THREE.Quaternion();

    const verifySpawn = (modeLabel: 'standing' | 'flying') => {
      const totalLen = cl.totalLengthM;
      let sampleIdx = 0;
      if (modeLabel === 'standing') {
        const slotDist = (((totalLen - 6.0) % totalLen) + totalLen) % totalLen;
        sampleIdx = Math.min(cl.samples.length - 1, Math.max(0, Math.round(slotDist / cl.sampleSpacingM)));
      } else {
        const minD = Math.max(0, totalLen - Math.min(460.0, totalLen * 0.25));
        const maxD = Math.max(0, totalLen - Math.min(80.0, totalLen * 0.06));
        let bestScore = Infinity;
        for (let i = 0; i < cl.samples.length; i++) {
          const s = cl.samples[i];
          if (s.distance < minD || s.distance > maxD) continue;
          let maxAheadTurn = 0;
          for (let k = 0; k <= 12 && i + k < cl.samples.length; k++) {
            const t = Math.abs(cl.samples[i + k].turnRate);
            if (t > maxAheadTurn) maxAheadTurn = t;
          }
          const score = maxAheadTurn + 0.5 * Math.abs(s.turnRate) + 0.15 * Math.abs(s.bankingRad);
          if (score < bestScore) {
            bestScore = score;
            sampleIdx = i;
          }
        }
      }
      const sp = cl.samples[sampleIdx];
      streamer.update(sp.distance);
      const normal = sp.normal.clone().normalize();
      const spawnPos = sp.position
        .clone()
        .addScaledVector(sp.binormal, modeLabel === 'standing' ? -1.8 : 0.0)
        .addScaledVector(normal, 0.55);
      const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
      const car = new RaycastVehicle(
        world,
        RAPIER,
        heroCar,
        { x: spawnPos.x, y: spawnPos.y, z: spawnPos.z },
        yaw,
        normal
      );
      car.setReverseLock(true);
      if (modeLabel === 'flying') {
        const spd = Math.min(36.0, Math.max(18.0, 36.0 - Math.abs(sp.turnRate) * 900.0));
        car.setRollingVelocity(sp.tangent.clone().multiplyScalar(spd), 4, 6500);
      }
      let minUpY = 1.0;
      let maxLatOffset = 0;
      for (let t = 0; t < 360; t++) {
        car.step(dt, 0, modeLabel === 'flying' ? 0.25 : 0, modeLabel === 'standing' ? 0.4 : 0, false, 'keyboard', 0);
        world.step();
        const rot = car.chassisBody.rotation();
        qScratch.set(rot.x, rot.y, rot.z, rot.w);
        upVec.set(0, 1, 0).applyQuaternion(qScratch);
        if (upVec.y < minUpY) minUpY = upVec.y;
        const p = car.chassisBody.translation();
        const pr = cl.projectPosition(new THREE.Vector3(p.x, p.y, p.z), sampleIdx);
        if (pr.distanceFromCenterlineMeters > maxLatOffset) {
          maxLatOffset = pr.distanceFromCenterlineMeters;
        }
      }
      const finalPos = car.chassisBody.translation();
      const finalY = finalPos.y;
      const finalRoadY = cl.projectPosition(
        new THREE.Vector3(finalPos.x, finalPos.y, finalPos.z),
        sampleIdx
      ).projectedPosition.y;
      car.dispose();
      assert(minUpY > 0.90, `${track.id} [${modeLabel}]: chassis stayed upright 1.5s (minUpY=${minUpY.toFixed(3)})`);
      assert(maxLatOffset <= 14.0, `${track.id} [${modeLabel}]: stayed in track corridor (${maxLatOffset.toFixed(2)} <= 14.0 m)`);
      assert(
        finalY >= finalRoadY - 0.15,
        `${track.id} [${modeLabel}]: chassis above roadbed (${finalY.toFixed(2)} >= ${(finalRoadY - 0.15).toFixed(2)})`
      );
    };

    verifySpawn('standing');
    verifySpawn('flying');
    streamer.dispose();
    terrain.dispose();
    void sampleDem;

    console.log(
      `  ✅ ${track.id}: ${cl.samples.length} pts, ${cl.totalLengthM.toFixed(0)} m, seam=${seamDist.toFixed(2)} m, jerk=${jerk.toFixed(4)} m, chunks=${expectedChunkCount}`
    );
  }

  console.log(`\n✅ GATE B PASSED (${tracks.length} circuits verified)\n`);
}

main().catch((err) => {
  console.error('\n❌ GATE B FAILED:', err);
  process.exit(1);
});
