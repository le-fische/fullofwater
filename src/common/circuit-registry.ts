import circuitDefinitions from '../../scripts/track-pipeline/circuits.json';

export type CircuitBiome =
  | 'forest_europe'
  | 'pine_us'
  | 'california_hills'
  | 'airfield_flat'
  | 'tarmac_runoff_modern'
  | 'eucalyptus_au'
  | 'desert_middle_east'
  | 'harbor_street'
  | 'urban_street';

export interface TrackInterval {
  start: number;
  end: number;
  side?: 'left' | 'right' | 'both';
}

export interface PitExclusionPolygon {
  name: string;
  points: [number, number][];
}

export interface BankedSegment {
  name: string;
  center: number;
  length: number;
  angleDeg: number;
}

export interface CircuitDefinition {
  id: string;
  name: string;
  shortName: string;
  country: string;
  location: string;
  aliases: string[];
  osmQueryName: string;
  source: 'existing' | 'osm' | 'procedural';
  artifactDirectory: string;
  osmFileId: string;
  origin: { lat: number; lon: number };
  startFinish: { lat: number; lon: number };
  bbox: [number, number, number, number];
  expectedLengthM: number;
  trackWidthM: number;
  sampleStepM: number;
  elevationSmoothingSigmaM: number;
  chunkTargetLengthM: number;
  minChunkCount: number;
  maxChunkCount: number;
  biome: CircuitBiome;
  racingDirection: 1 | -1;
  startFinishHeadingDeg?: number;
  seed: number;
  verticalSeparationM: number;
  urbanBarrierOffsetM: number;
  pitExclusionPolygons: PitExclusionPolygon[];
  gravelIntervals: TrackInterval[];
  concreteIntervals: TrackInterval[];
  graffitiIntervals: TrackInterval[];
  bankedSegments: BankedSegment[];
  sectors: string[];
  sectorFractions?: number[];
}

export interface DemGrid {
  x0: number;
  z0: number;
  step: number;
  nx: number;
  nz: number;
  h: number[];
}

export interface RawCenterlineData {
  name: string;
  step: number;
  total: number;
  points: number[][];
  segments: { name: string; s: number }[];
  origin?: { lat: number; lon: number };
  signedBankingRad?: number[];
  crownHeightM?: number[];
  lidarSource?: string;
}

export interface CircuitRuntimeConfig {
  id?: string;
  biome: CircuitBiome;
  pitExclusionPolygons: PitExclusionPolygon[];
  gravelIntervals: TrackInterval[];
  concreteIntervals: TrackInterval[];
  graffitiIntervals: TrackInterval[];
  bankedSegments: BankedSegment[];
  sectorFractions?: number[];
  verticalSeparationM: number;
  urbanBarrierOffsetM: number;
  trackWidthM: number;
  seed: number;
}

export const CIRCUITS: readonly CircuitDefinition[] = circuitDefinitions.circuits as CircuitDefinition[];
export const DEFAULT_CIRCUIT_ID = circuitDefinitions.defaultCircuit;

const circuitsById = new Map(CIRCUITS.map((circuit) => [circuit.id, circuit]));

export function normalizeCircuitId(circuitId: string): string {
  const normalized = circuitId.trim().toLowerCase();
  const direct = circuitsById.get(normalized);
  if (direct) return direct.id;
  const alias = CIRCUITS.find((circuit) => circuit.aliases.includes(normalized));
  return alias?.id ?? DEFAULT_CIRCUIT_ID;
}

export function getCircuitDefinition(circuitId: string): CircuitDefinition {
  return circuitsById.get(normalizeCircuitId(circuitId)) ?? CIRCUITS[0];
}

export function getCircuitRuntimeConfig(circuitId: string): CircuitRuntimeConfig {
  const circuit = getCircuitDefinition(circuitId);
  return {
    id: circuit.id,
    biome: circuit.biome,
    pitExclusionPolygons: circuit.pitExclusionPolygons,
    gravelIntervals: circuit.gravelIntervals,
    concreteIntervals: circuit.concreteIntervals,
    graffitiIntervals: circuit.graffitiIntervals,
    bankedSegments: circuit.bankedSegments,
    sectorFractions: circuit.sectorFractions,
    verticalSeparationM: circuit.verticalSeparationM,
    urbanBarrierOffsetM: circuit.urbanBarrierOffsetM,
    trackWidthM: circuit.trackWidthM,
    seed: circuit.seed,
  };
}

export function getCircuitArtifactDirectory(circuitId: string): string {
  return getCircuitDefinition(circuitId).artifactDirectory;
}

export interface CircuitArtifactPaths {
  id: string;
  definition: CircuitDefinition;
  directory: string;
  osm: string;
  dem: string;
  manifest: string;
  centerline: string;
  config: string;
  features: string;
  minimap: string;
}

export function getArtifactPaths(circuitId: string, root = process.cwd()): CircuitArtifactPaths {
  const definition = getCircuitDefinition(circuitId);
  const directory = pathJoin(root, 'tracks', definition.artifactDirectory);
  return {
    id: definition.id,
    definition,
    directory,
    osm: pathJoin(directory, `osm_${definition.osmFileId}.json`),
    dem: pathJoin(directory, 'dem.json'),
    manifest: pathJoin(directory, 'manifest.json'),
    centerline: pathJoin(directory, 'centerline.bin'),
    config: pathJoin(directory, 'circuit-config.json'),
    features: pathJoin(directory, 'features.json'),
    minimap: pathJoin(root, 'public/assets/track', `${definition.id}.svg`),
  };
}

function pathJoin(...parts: string[]): string {
  return parts.join('/').replace(/\/+/g, '/');
}

export function projectWgs84(
  lat: number,
  lon: number,
  origin: { lat: number; lon: number }
): [number, number] {
  const lat0 = (origin.lat * Math.PI) / 180;
  const x = (lon - origin.lon) * 111320 * Math.cos(lat0);
  // +X = East, +Z = South (matches Eifel/Nordschleife left-handed 3D map convention)
  const z = -(lat - origin.lat) * 111320;
  return [x, z];
}

export function sampleDem(dem: DemGrid, x: number, z: number, fallback = 0): number {
  const gx = (x - dem.x0) / dem.step;
  const gz = (z - dem.z0) / dem.step;
  if (gx < 0 || gx >= dem.nx - 1 || gz < 0 || gz >= dem.nz - 1) return fallback;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const i00 = iz * dem.nx + ix;
  const h00 = dem.h[i00];
  const h10 = dem.h[i00 + 1];
  const h01 = dem.h[i00 + dem.nx];
  const h11 = dem.h[i00 + dem.nx + 1];
  return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
}

export function isInsidePolygon(x: number, z: number, polygon: PitExclusionPolygon): boolean {
  let inside = false;
  for (let i = 0, j = polygon.points.length - 1; i < polygon.points.length; j = i++) {
    const [xi, zi] = polygon.points[i];
    const [xj, zj] = polygon.points[j];
    if (((zi > z) !== (zj > z)) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}
