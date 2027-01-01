#!/usr/bin/env npx tsx
/**
 * Generates Assetto Corsa export metadata & topology verification for Monza Phase 5:
 *   tracks/monza/ac-export-manifest.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { TrackSweeper } from './track-pipeline/sweep-track';
import {
  AC_COLLISION_PREFIXES,
  buildMonzaAcCollisionManifest,
  buildMonzaAcHelpers,
  serializeAcHelpers,
  verifyMeshTopologyAndOutwardNormals,
} from '../src/common/ac-conventions';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function main(): Promise<void> {
  const assets = await loadCircuitRuntimeAssets('monza');
  const features = assets.features;
  if (!features) throw new Error('Missing tracks/monza/features.json');

  const spline = new CircuitCenterline('monza', assets.rawData, assets.config);
  const manifest = TrackSweeper.generateChunkManifest(spline.totalLengthM, spline.samples.length, 'monza');

  const chunkChecks = [];
  let allChunksOk = true;
  for (let c = 0; c < manifest.chunkCount; c++) {
    const ch = manifest.chunks[c];
    const buf = TrackMeshGenerator.generateChunkRawBuffers(spline.samples, ch.startSample, ch.endSample, c, {
      circuitId: 'monza',
      config: assets.config,
      features,
    });
    const visCheck = verifyMeshTopologyAndOutwardNormals(buf.visualPositions, buf.visualIndices, buf.visualNormals);
    const colCheck = verifyMeshTopologyAndOutwardNormals(buf.collisionVertices, buf.collisionIndices, undefined, {
      stride: 25,
      minCol: 6,
      maxCol: 17,
    });
    const ok = visCheck.ok && colCheck.ok;
    if (!ok) allChunksOk = false;
    chunkChecks.push({
      chunkIndex: c,
      acCollisionName: `${AC_COLLISION_PREFIXES.road}MONZA_CHUNK_${c}`,
      visual: visCheck,
      collision: colCheck,
    });
  }

  const helpers = serializeAcHelpers(buildMonzaAcHelpers(spline.samples, features));
  const collisions = buildMonzaAcCollisionManifest(features, manifest.chunkCount);

  const exportDoc = {
    circuitId: 'monza',
    spec: '2024 FIA Grade 1 (5.793 km, 11 turns, 1:1 Lombardia MATTM 5m LiDAR)',
    generatedAt: new Date().toISOString(),
    prefixes: AC_COLLISION_PREFIXES,
    totalLengthM: Number(spline.totalLengthM.toFixed(2)),
    chunkCount: manifest.chunkCount,
    topologyVerified: allChunksOk,
    chunkTopology: chunkChecks,
    collisionCount: collisions.length,
    collisions,
    helperCount: helpers.length,
    helpers,
    lodTiers: {
      grandstands: [
        { tier: 0, rangeM: [0, 220], detail: 'Full risers, stair aisles, balustrades, canopy' },
        { tier: 1, rangeM: [220, 600], detail: 'Simplified seating deck and canopy shell' },
        { tier: 2, rangeM: [600, 5500], detail: 'Low-poly parkland mass silhouette' },
      ],
      trees: [
        { tier: 0, rangeM: [0, 550], trisPerTree: 6, detail: '3 crossed-plane atlas cards' },
        { tier: 1, rangeM: [550, 1200], trisPerTree: 4, detail: '2 crossed-plane atlas cards' },
        { tier: 2, rangeM: [1200, 5500], trisPerTree: 2, detail: '1 crossed silhouette card' },
      ],
      species: ['european_beech', 'scots_pine', 'norway_spruce'],
    },
    pbrAtlases: {
      trackNormalMap: 'procedural tangent-space 2024 aggregate asphalt + kerb ribs + raked gravel ridges',
      trackRoughnessMap: 'rubbered racing grooves + offline aggregate + kerb dirt wear + matte gravel/grass',
      horizonRadiusM: 5500,
    },
  };

  const outPath = path.join(rootDir, 'tracks', 'monza', 'ac-export-manifest.json');
  fs.writeFileSync(outPath, JSON.stringify(exportDoc, null, 2));
  console.log(
    `Exported ${path.relative(rootDir, outPath)}: topologyVerified=${allChunksOk}, collisions=${collisions.length}, helpers=${helpers.length}, chunks=${manifest.chunkCount}`
  );
  if (!allChunksOk) {
    console.error('Chunk topology details:', JSON.stringify(chunkChecks, null, 2));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Failed to export Monza AC manifest:', err);
  process.exit(1);
});
