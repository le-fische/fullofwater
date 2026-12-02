import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {
  CircuitDefinition,
  DemGrid,
  RawCenterlineData,
  getArtifactPaths,
  getCircuitDefinition,
  normalizeCircuitId,
  sampleDem,
} from '../../src/common/circuit-registry';
import { getArgument, getCircuitArgument, hasFlag } from './cli';

export interface ElevationPoint {
  x: number;
  y: number;
  z: number;
}

export class Dgm1Parser {
  private grid = new Map<string, number>();
  private minX = Infinity;
  private maxX = -Infinity;
  private minY = Infinity;
  private maxY = -Infinity;

  loadFromAscii(data: string): void {
    this.grid.clear();
    this.minX = Infinity;
    this.maxX = -Infinity;
    this.minY = Infinity;
    this.maxY = -Infinity;
    for (const line of data.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split(/[\s,]+/);
      if (parts.length < 3) continue;
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      const z = Number(parts[2]);
      if (![x, y, z].every(Number.isFinite)) continue;
      const gx = Math.round(x);
      const gy = Math.round(y);
      this.grid.set(`${gx},${gy}`, z);
      this.minX = Math.min(this.minX, gx);
      this.maxX = Math.max(this.maxX, gx);
      this.minY = Math.min(this.minY, gy);
      this.maxY = Math.max(this.maxY, gy);
    }
    if (this.grid.size === 0) throw new Error('Elevation input contained no finite XYZ samples.');
  }

  sampleElevation(x: number, y: number, fallbackZ = 500): number {
    const x0 = Math.floor(x);
    const x1 = x0 + 1;
    const y0 = Math.floor(y);
    const y1 = y0 + 1;
    const z00 = this.grid.get(`${x0},${y0}`) ?? fallbackZ;
    const z10 = this.grid.get(`${x1},${y0}`) ?? fallbackZ;
    const z01 = this.grid.get(`${x0},${y1}`) ?? fallbackZ;
    const z11 = this.grid.get(`${x1},${y1}`) ?? fallbackZ;
    const fx = x - x0;
    const fy = y - y0;
    return (z00 * (1 - fx) + z10 * fx) * (1 - fy) + (z01 * (1 - fx) + z11 * fx) * fy;
  }

  toDem(step = 1): DemGrid {
    if (this.grid.size === 0) throw new Error('No elevation grid loaded.');
    const x0 = Math.floor(this.minX / step) * step;
    const z0 = Math.floor(this.minY / step) * step;
    const nx = Math.round((this.maxX - x0) / step) + 1;
    const nz = Math.round((this.maxY - z0) / step) + 1;
    const fallback = this.grid.values().next().value ?? 0;
    const h = new Array<number>(nx * nz);
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        h[iz * nx + ix] = this.sampleElevation(x0 + ix * step, z0 + iz * step, fallback);
      }
    }
    return { x0, z0, step, nx, nz, h };
  }
}

function trackExtent(points: number[][]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const xs = points.map((point) => point[0]);
  const zs = points.map((point) => point[2]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

function gaussianLoop(values: number[], sigmaSamples: number): number[] {
  if (values.length < 3 || sigmaSamples <= 0) return [...values];
  const radius = Math.max(1, Math.ceil(sigmaSamples * 3));
  const weights = Array.from({ length: radius * 2 + 1 }, (_, index) => {
    const offset = index - radius;
    return Math.exp(-(offset * offset) / (2 * sigmaSamples * sigmaSamples));
  });
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  return values.map((_, index) => {
    let sum = 0;
    for (let w = -radius; w <= radius; w++) {
      sum += values[(index + w + values.length) % values.length] * weights[w + radius];
    }
    return sum / weightSum;
  });
}

export function conditionTrackElevations(circuit: CircuitDefinition, data: RawCenterlineData, dem: DemGrid): void {
  const raw = data.points.map((point) => sampleDem(dem, point[0], point[2], point[1]));
  const sigmaMeters = Math.min(circuit.elevationSmoothingSigmaM, 14);
  const sigmaSamples = Math.max(1, sigmaMeters / Math.max(1, data.step));
  let elevations = gaussianLoop(raw, sigmaSamples);
  let maxJerk = maxElevationJerk(elevations);
  for (let attempt = 0; attempt < 160 && maxJerk > 0.030; attempt++) {
    elevations = gaussianLoop(elevations, Math.max(1.2, sigmaSamples * 0.6));
    maxJerk = maxElevationJerk(elevations);
  }
  if (circuit.id === 'suzuka') {
    // Smooth figure-8 split (overpass after Degner + underpass on backstraight) so clearance >= 6.0 m with low jerk
    let bestA = -1;
    let bestB = -1;
    let minCrossDist = Infinity;
    const n = data.points.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 40; j < n - 40; j++) {
        const d = Math.hypot(data.points[i][0] - data.points[j][0], data.points[i][2] - data.points[j][2]);
        if (d < minCrossDist) {
          minCrossDist = d;
          bestA = i;
          bestB = j;
        }
      }
    }
    if (bestA >= 0 && bestB >= 0 && minCrossDist < 15) {
      const targetClearanceM = 6.6;
      const neededDelta = Math.max(0, targetClearanceM - (elevations[bestA] - elevations[bestB]));
      const overAmp = neededDelta * 0.58;
      const underAmp = -neededDelta * 0.42;
      const halfSpanSamples = Math.round(220 / Math.max(1, data.step));
      for (let w = -halfSpanSamples; w <= halfSpanSamples; w++) {
        const t = 1 - Math.abs(w) / halfSpanSamples;
        const arch = t * t * t * (t * (t * 6 - 15) + 10);
        elevations[(bestA + w + n) % n] += overAmp * arch;
        elevations[(bestB + w + n) % n] += underAmp * arch;
      }
      maxJerk = maxElevationJerk(elevations);
      for (let attempt = 0; attempt < 12 && maxJerk > 0.042; attempt++) {
        elevations = gaussianLoop(elevations, 1.3);
        maxJerk = maxElevationJerk(elevations);
      }
    }
  }
  if (maxJerk > 0.05) {
    throw new Error(`Elevation jerk ${maxJerk.toFixed(4)} m exceeds 0.050 m for ${circuit.id}.`);
  }
  data.points.forEach((point, index) => {
    point[1] = Number(elevations[index].toFixed(3));
  });
}

export function maxElevationJerk(elevations: number[]): number {
  let max = 0;
  for (let i = 0; i < elevations.length; i++) {
    const jerk = Math.abs(
      elevations[(i + 1) % elevations.length] -
        2 * elevations[i] +
        elevations[(i - 1 + elevations.length) % elevations.length]
    );
    max = Math.max(max, jerk);
  }
  return max;
}

interface DecodedPng {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buffer: Buffer): DecodedPng {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('Invalid PNG signature');
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 2;
  const idatChunks: Buffer[] = [];

  while (pos < buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    const payload = buffer.subarray(pos + 8, pos + 8 + length);
    pos += 12 + length;
    if (type === 'IHDR') {
      width = payload.readUInt32BE(0);
      height = payload.readUInt32BE(4);
      bitDepth = payload[8];
      colorType = payload[9];
    } else if (type === 'IDAT') {
      idatChunks.push(payload);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported Terrarium PNG format: depth=${bitDepth}, colorType=${colorType}`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const out = new Uint8Array(width * height * channels);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + 1 + x];
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = y > 0 && x >= channels ? out[(y - 1) * stride + x - channels] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;
      out[y * stride + x] = recon;
    }
  }
  return { width, height, channels, data: out };
}

function latLonToTileFloat(lat: number, lon: number, z: number): { tx: number; ty: number } {
  const n = 2 ** z;
  const tx = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const ty = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { tx, ty };
}

async function fetchTerrariumGrid(circuit: CircuitDefinition, points: number[][]): Promise<DemGrid> {
  const extent = trackExtent(points);
  const step = 25;
  const margin = 900;
  const x0 = Math.floor((extent.minX - margin) / step) * step;
  const z0 = Math.floor((extent.minZ - margin) / step) * step;
  const nx = Math.ceil((extent.maxX + margin - x0) / step) + 1;
  const nz = Math.ceil((extent.maxZ + margin - z0) / step) + 1;
  const lat0 = (circuit.origin.lat * Math.PI) / 180;
  const zoom = 13;
  const tileCache = new Map<string, DecodedPng>();
  const tileDir = path.resolve('scratch/dem-tiles');
  fs.mkdirSync(tileDir, { recursive: true });

  const getTile = async (tx: number, ty: number): Promise<DecodedPng> => {
    const key = `${zoom}_${tx}_${ty}`;
    const cached = tileCache.get(key);
    if (cached) return cached;
    const diskPath = path.join(tileDir, `${key}.png`);
    let buf: Buffer;
    if (fs.existsSync(diskPath)) {
      buf = fs.readFileSync(diskPath);
    } else {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tx}/${ty}.png`;
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`Terrarium HTTP ${response.status} for ${url}`);
      buf = Buffer.from(await response.arrayBuffer());
      fs.writeFileSync(diskPath, buf);
    }
    const decoded = decodePng(buf);
    tileCache.set(key, decoded);
    return decoded;
  };

  const h = new Array<number>(nx * nz);
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = x0 + ix * step;
      const z = z0 + iz * step;
      const lat = circuit.origin.lat - z / 111320;
      const lon = circuit.origin.lon + x / (111320 * Math.cos(lat0));
      const { tx, ty } = latLonToTileFloat(lat, lon, zoom);
      const tileX = Math.floor(tx);
      const tileY = Math.floor(ty);
      const tile = await getTile(tileX, tileY);
      const px = Math.min(tile.width - 1, Math.max(0, Math.floor((tx - tileX) * tile.width)));
      const py = Math.min(tile.height - 1, Math.max(0, Math.floor((ty - tileY) * tile.height)));
      const idx = (py * tile.width + px) * tile.channels;
      const elev = tile.data[idx] * 256 + tile.data[idx + 1] + tile.data[idx + 2] / 256 - 32768;
      h[iz * nx + ix] = Number(elev.toFixed(2));
    }
  }
  return { x0, z0, step, nx, nz, h };
}

async function fetchOpenMeteoGrid(circuit: CircuitDefinition, points: number[][]): Promise<DemGrid> {
  const extent = trackExtent(points);
  const step = 25;
  const margin = 900;
  const x0 = Math.floor((extent.minX - margin) / step) * step;
  const z0 = Math.floor((extent.minZ - margin) / step) * step;
  const nx = Math.ceil((extent.maxX + margin - x0) / step) + 1;
  const nz = Math.ceil((extent.maxZ + margin - z0) / step) + 1;
  const lat0 = (circuit.origin.lat * Math.PI) / 180;
  const coordinates: { lat: number; lon: number }[] = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = x0 + ix * step;
      const z = z0 + iz * step;
      coordinates.push({
        lat: circuit.origin.lat - z / 111320,
        lon: circuit.origin.lon + x / (111320 * Math.cos(lat0)),
      });
    }
  }

  const elevations = new Array<number>(coordinates.length);
  for (let offset = 0; offset < coordinates.length; offset += 100) {
    const batch = coordinates.slice(offset, offset + 100);
    const lats = batch.map((p) => p.lat.toFixed(5)).join(',');
    const lons = batch.map((p) => p.lon.toFixed(5)).join(',');
    const response = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`, {
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok) throw new Error(`Open-Meteo elevation HTTP ${response.status}; supply --input <xyz>`);
    const payload = (await response.json()) as { elevation?: number[] };
    if (payload.elevation?.length !== batch.length) throw new Error('Open-Meteo returned an incomplete elevation grid.');
    payload.elevation.forEach((height, index) => {
      elevations[offset + index] = Number(height.toFixed(2));
    });
  }
  return { x0, z0, step, nx, nz, h: elevations };
}

export async function ensureCircuitDem(circuitId: string, inputPath?: string, force = false): Promise<DemGrid> {
  const normalizedId = normalizeCircuitId(circuitId);
  const circuit = getCircuitDefinition(normalizedId);
  const paths = getArtifactPaths(normalizedId);
  if (!fs.existsSync(paths.osm)) throw new Error(`Missing ${paths.osm}; run fetch-osm first.`);
  const data = JSON.parse(fs.readFileSync(paths.osm, 'utf8')) as RawCenterlineData;
  if (!force && fs.existsSync(paths.dem)) {
    const existingDem = JSON.parse(fs.readFileSync(paths.dem, 'utf8')) as DemGrid;
    if (data.points.every((point) => point[1] === 0)) {
      conditionTrackElevations(circuit, data, existingDem);
      fs.writeFileSync(paths.osm, JSON.stringify(data, null, 2));
    }
    return existingDem;
  }

  let dem: DemGrid;
  if (inputPath) {
    const parser = new Dgm1Parser();
    parser.loadFromAscii(fs.readFileSync(path.resolve(inputPath), 'utf8'));
    dem = parser.toDem(30);
  } else {
    try {
      dem = await fetchTerrariumGrid(circuit, data.points);
    } catch (err) {
      console.warn(`Terrarium elevation fallback to Open-Meteo for ${circuit.id}:`, err);
      dem = await fetchOpenMeteoGrid(circuit, data.points);
    }
  }
  fs.mkdirSync(path.dirname(paths.dem), { recursive: true });
  fs.writeFileSync(paths.dem, JSON.stringify(dem));
  conditionTrackElevations(circuit, data, dem);
  fs.writeFileSync(paths.osm, JSON.stringify(data, null, 2));
  return dem;
}

export async function parseCircuitDem(): Promise<void> {
  const circuitId = getCircuitArgument();
  await ensureCircuitDem(circuitId, getArgument('input'), hasFlag('force'));
  console.log(`DEM generated for ${circuitId}.`);
}

if (process.argv[1]?.endsWith('parse-dgm1.ts')) {
  parseCircuitDem().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
