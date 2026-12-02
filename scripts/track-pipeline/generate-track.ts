import fs from 'fs';
import path from 'path';
import { getArtifactPaths, getCircuitRuntimeConfig, normalizeCircuitId } from '../../src/common/circuit-registry';
import { CircuitCenterline } from '../../src/host/streaming/centerline';
import { getArgument, getCircuitArgument, hasFlag } from './cli';
import { fetchCircuitOsm } from './fetch-osm';
import { ensureCircuitDem } from './parse-dgm1';
import { TrackSweeper } from './sweep-track';

function writeMinimap(centerline: CircuitCenterline): string {
  const xs = centerline.samples.map((sample) => sample.position.x);
  const zs = centerline.samples.map((sample) => sample.position.z);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const width = 1000;
  const height = 620;
  const padding = 36;
  const scale = Math.min((width - padding * 2) / Math.max(1, maxX - minX), (height - padding * 2) / Math.max(1, maxZ - minZ));
  const offsetX = (width - (maxX - minX) * scale) / 2;
  const offsetY = (height - (maxZ - minZ) * scale) / 2;
  const points = centerline.samples.map((sample) => {
    const x = offsetX + (sample.position.x - minX) * scale;
    const y = height - (offsetY + (sample.position.z - minZ) * scale);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  const start = centerline.samples[0].position;
  const startX = offsetX + (start.x - minX) * scale;
  const startY = height - (offsetY + (start.z - minZ) * scale);
  const escapedName = centerline.trackName.replace(/[<>&"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapedName}">
  <rect width="100%" height="100%" rx="24" fill="#090d14"/>
  <polyline points="${points} ${points.split(' ')[0]}" fill="none" stroke="#334155" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>
  <polyline points="${points} ${points.split(' ')[0]}" fill="none" stroke="#e2e8f0" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="${startX.toFixed(2)}" cy="${startY.toFixed(2)}" r="9" fill="#ef4444" stroke="#fff" stroke-width="3"/>
  <text x="${padding}" y="${height - padding}" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="20">${escapedName}</text>
</svg>
`;
}

export async function generateCircuitData(circuitId: string): Promise<void> {
  const id = normalizeCircuitId(circuitId);
  const paths = getArtifactPaths(id);
  const definition = paths.definition;
  if (definition.source === 'procedural') throw new Error('Proving Ground is rendered by SkidpadArena; external track generation is not applicable.');
  await fetchCircuitOsm(id, hasFlag('force'));
  await ensureCircuitDem(id, getArgument('input'), hasFlag('force'));
  const conditioned = JSON.parse(fs.readFileSync(paths.osm, 'utf8'));
  const centerline = new CircuitCenterline(id, conditioned, getCircuitRuntimeConfig(id));
  const manifest = TrackSweeper.generateChunkManifest(centerline.totalLengthM, centerline.samples.length, id);
  TrackSweeper.populateChunkBounds(manifest, centerline.samples.map((sample) => [sample.position.x, sample.position.y, sample.position.z] as [number, number, number]).map((position) => ({ position })));

  const binary = new Float32Array(centerline.samples.length * 15);
  let offset = 0;
  for (const sample of centerline.samples) {
    binary[offset++] = sample.distance;
    binary[offset++] = sample.position.x;
    binary[offset++] = sample.position.y;
    binary[offset++] = sample.position.z;
    binary[offset++] = sample.tangent.x;
    binary[offset++] = sample.tangent.y;
    binary[offset++] = sample.tangent.z;
    binary[offset++] = sample.normal.x;
    binary[offset++] = sample.normal.y;
    binary[offset++] = sample.normal.z;
    binary[offset++] = sample.binormal.x;
    binary[offset++] = sample.binormal.y;
    binary[offset++] = sample.binormal.z;
    binary[offset++] = sample.bankingRad;
    binary[offset++] = sample.trackWidth;
  }

  fs.mkdirSync(paths.directory, { recursive: true });
  fs.mkdirSync(path.dirname(paths.minimap), { recursive: true });
  fs.writeFileSync(paths.manifest, JSON.stringify({
    trackName: centerline.trackName,
    circuitId: id,
    totalLength: centerline.totalLengthM,
    totalLengthMeters: centerline.totalLengthM,
    sampleCount: centerline.samples.length,
    sampleSpacingM: centerline.sampleSpacingM,
    chunkCount: manifest.chunkCount,
    collisionOverlapSamples: TrackSweeper.COLLISION_OVERLAP_SAMPLES,
    startFinishDistanceM: 0,
    chunks: manifest.chunks,
  }, null, 2));
  fs.writeFileSync(paths.centerline, Buffer.from(binary.buffer));
  fs.writeFileSync(paths.config, JSON.stringify({
    ...getCircuitRuntimeConfig(id),
    sectors: definition.sectors,
    elevationSmoothingSigmaM: definition.elevationSmoothingSigmaM,
  }, null, 2));
  fs.writeFileSync(paths.minimap, writeMinimap(centerline));
  console.log(`Generated ${id}: ${centerline.samples.length} samples, ${manifest.chunkCount} chunks, ${paths.manifest}`);
}

export async function generateNordschleifeData(): Promise<void> {
  await generateCircuitData('nordschleife');
}

if (process.argv[1]?.endsWith('generate-track.ts')) {
  generateCircuitData(getCircuitArgument('nordschleife')).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
