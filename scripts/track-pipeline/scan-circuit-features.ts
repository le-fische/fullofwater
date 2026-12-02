import fs from 'node:fs';
import path from 'node:path';
import {
  CIRCUITS,
  CircuitDefinition,
  getArtifactPaths,
  projectWgs84,
} from '../../src/common/circuit-registry';
import type {
  CircuitBridge,
  CircuitBuilding,
  CircuitEscapeRoad,
  CircuitFeatures,
  CircuitGrandstand,
  CircuitLandmark,
  CircuitTunnel,
  KerbPalette,
  NightLightingMode,
  RunoffSurfaceCode,
} from '../../src/common/circuit-features';

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: Array<{ type: string; ref: number; role: string }>;
  tags?: Record<string, string>;
}

interface OsmMapResponse {
  elements: OsmElement[];
}

interface ProjectedBox {
  x: number;
  z: number;
  lengthM: number;
  widthM: number;
  yawRad: number;
  areaM2: number;
  tags: Record<string, string>;
}

interface CircuitProfileSpec {
  kerbPalette: KerbPalette;
  nightLighting: NightLightingMode;
  nightLitRanges?: Array<[number, number]>;
  defaultRunoffSurface: RunoffSurfaceCode;
  baseStraightBarrierM: number;
  maxCornerRunoffM: number;
  streetTight?: boolean;
  landmarks: CircuitLandmark[];
  curatedBridges?: CircuitBridge[];
  curatedTunnels?: CircuitTunnel[];
}

const CIRCUIT_PROFILES: Record<string, CircuitProfileSpec> = {
  spa_francorchamps: {
    kerbPalette: { primaryHex: '#d92626', secondaryHex: '#facc15', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 5.2,
    maxCornerRunoffM: 18.0,
    landmarks: [{ type: 'spa_raidillon', distanceM: 640, side: 1, offsetM: 26 }],
    curatedBridges: [
      { distanceM: 6970, widthM: 24, spanM: 24, heightClearanceM: 6.8, style: 'truss', label: 'SPA-FRANCORCHAMPS  •  START / FINISH', colorHex: 0xb91c1c, textColor: '#facc15' },
    ],
  },
  monza: {
    kerbPalette: { primaryHex: '#16a34a', secondaryHex: '#f4f4f5', tertiaryHex: '#dc2626', periodM: 3.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 6.0,
    maxCornerRunoffM: 20.0,
    landmarks: [{ type: 'monza_banking', distanceM: 5350, side: 1, offsetM: 42 }],
    curatedBridges: [
      { distanceM: 5770, widthM: 24, spanM: 24, heightClearanceM: 6.8, style: 'truss', label: 'AUTODROMO NAZIONALE MONZA', colorHex: 0x15803d, textColor: '#ffffff' },
    ],
  },
  le_mans: {
    kerbPalette: { primaryHex: '#1d4ed8', secondaryHex: '#facc15', periodM: 2.2 },
    nightLighting: 'partial',
    nightLitRanges: [
      [0, 1250],
      [12900, 13650],
    ],
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 4.0,
    maxCornerRunoffM: 16.0,
    landmarks: [{ type: 'dunlop_arch', distanceM: 940 }],
    curatedBridges: [
      { distanceM: 940, widthM: 24, spanM: 24, heightClearanceM: 7.4, style: 'dunlop', label: 'DUNLOP', colorHex: 0xfacc15, textColor: '#111827' },
      { distanceM: 13590, widthM: 24, spanM: 24, heightClearanceM: 6.8, style: 'truss', label: '24 HEURES DU MANS  •  ACO', colorHex: 0x1e3a8a, textColor: '#facc15' },
    ],
  },
  imola: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', tertiaryHex: '#16a34a', periodM: 3.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 5.5,
    maxCornerRunoffM: 18.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 4880, widthM: 23, spanM: 23, heightClearanceM: 6.6, style: 'truss', label: 'AUTODROMO ENZO E DINO FERRARI  •  IMOLA', colorHex: 0xb91c1c, textColor: '#ffffff' },
    ],
  },
  bathurst: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 2.6,
    maxCornerRunoffM: 9.0,
    landmarks: [{ type: 'bathurst_sign', distanceM: 1150, side: 1, offsetM: 48 }],
    curatedBridges: [
      { distanceM: 6170, widthM: 22, spanM: 22, heightClearanceM: 6.6, style: 'truss', label: 'MOUNT PANORAMA  •  BATHURST', colorHex: 0x18181b, textColor: '#facc15' },
    ],
  },
  laguna_seca: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 3,
    baseStraightBarrierM: 7.0,
    maxCornerRunoffM: 18.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 180, widthM: 22, spanM: 22, heightClearanceM: 6.8, style: 'tire', label: 'LAGUNA SECA  •  MONTEREY', colorHex: 0x18181b, textColor: '#facc15' },
      { distanceM: 2150, widthM: 22, spanM: 22, heightClearanceM: 6.6, style: 'pedestrian', label: 'RAHAL STRAIGHT BRIDGE', colorHex: 0x3f3f46, textColor: '#ffffff' },
    ],
  },
  silverstone: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 2,
    baseStraightBarrierM: 9.0,
    maxCornerRunoffM: 22.0,
    landmarks: [{ type: 'silverstone_wing', distanceM: 5820, side: 1, offsetM: 28 }],
    curatedBridges: [
      { distanceM: 5855, widthM: 26, spanM: 26, heightClearanceM: 6.8, style: 'truss', label: 'SILVERSTONE  •  HAMILTON STRAIGHT', colorHex: 0x0f172a, textColor: '#e2e8f0' },
    ],
  },
  barcelona: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 2,
    baseStraightBarrierM: 8.0,
    maxCornerRunoffM: 22.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 4650, widthM: 24, spanM: 24, heightClearanceM: 6.8, style: 'truss', label: 'BARCELONA-CATALUNYA  •  MONTMELÓ', colorHex: 0xb91c1c, textColor: '#facc15' },
    ],
  },
  paul_ricard: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 5,
    baseStraightBarrierM: 11.0,
    maxCornerRunoffM: 24.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 5740, widthM: 25, spanM: 25, heightClearanceM: 6.8, style: 'truss', label: 'CIRCUIT PAUL RICARD  •  LE CASTELLET', colorHex: 0x1d4ed8, textColor: '#ffffff' },
    ],
  },
  brands_hatch: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 5.5,
    maxCornerRunoffM: 15.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 3875, widthM: 22, spanM: 22, heightClearanceM: 6.5, style: 'truss', label: 'BRANDS HATCH  •  BRABHAM STRAIGHT', colorHex: 0x15803d, textColor: '#ffffff' },
    ],
  },
  watkins_glen: {
    kerbPalette: { primaryHex: '#ea580c', secondaryHex: '#facc15', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 2,
    baseStraightBarrierM: 5.2,
    maxCornerRunoffM: 13.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 5445, widthM: 23, spanM: 23, heightClearanceM: 6.6, style: 'truss', label: 'WATKINS GLEN INTERNATIONAL', colorHex: 0x1d4ed8, textColor: '#facc15' },
    ],
  },
  road_america: {
    kerbPalette: { primaryHex: '#ea580c', secondaryHex: '#facc15', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 6.0,
    maxCornerRunoffM: 16.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 6415, widthM: 23, spanM: 23, heightClearanceM: 6.6, style: 'truss', label: 'ROAD AMERICA  •  ELKHART LAKE', colorHex: 0xb91c1c, textColor: '#ffffff' },
    ],
  },
  road_atlanta: {
    kerbPalette: { primaryHex: '#1d4ed8', secondaryHex: '#facc15', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 5.5,
    maxCornerRunoffM: 14.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 4065, widthM: 23, spanM: 23, heightClearanceM: 6.6, style: 'truss', label: 'ROAD ATLANTA  •  IMSA', colorHex: 0x1e3a8a, textColor: '#facc15' },
    ],
  },
  sebring: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 4,
    baseStraightBarrierM: 8.5,
    maxCornerRunoffM: 18.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 5840, widthM: 24, spanM: 24, heightClearanceM: 6.8, style: 'truss', label: 'SEBRING INTERNATIONAL RACEWAY', colorHex: 0x0f172a, textColor: '#38bdf8' },
    ],
  },
  cota: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 2,
    baseStraightBarrierM: 9.0,
    maxCornerRunoffM: 23.0,
    landmarks: [{ type: 'cota_tower', distanceM: 3650, side: -1, offsetM: 85 }],
    curatedBridges: [
      { distanceM: 5470, widthM: 26, spanM: 26, heightClearanceM: 6.8, style: 'truss', label: 'CIRCUIT OF THE AMERICAS  •  AUSTIN', colorHex: 0xb91c1c, textColor: '#ffffff' },
    ],
  },
  interlagos: {
    kerbPalette: { primaryHex: '#16a34a', secondaryHex: '#facc15', tertiaryHex: '#f4f4f5', periodM: 3.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 2,
    baseStraightBarrierM: 7.0,
    maxCornerRunoffM: 18.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 4280, widthM: 24, spanM: 24, heightClearanceM: 6.8, style: 'truss', label: 'INTERLAGOS  •  SÃO PAULO', colorHex: 0x15803d, textColor: '#facc15' },
    ],
  },
  fuji: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'none',
    defaultRunoffSurface: 2,
    baseStraightBarrierM: 8.5,
    maxCornerRunoffM: 22.0,
    landmarks: [{ type: 'fuji_peak', x: -5500, z: -3200 }],
    curatedBridges: [
      { distanceM: 4525, widthM: 25, spanM: 25, heightClearanceM: 6.8, style: 'truss', label: 'FUJI SPEEDWAY  •  OYAMA', colorHex: 0x18181b, textColor: '#ef4444' },
    ],
  },
  bahrain: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'full',
    defaultRunoffSurface: 2,
    baseStraightBarrierM: 10.0,
    maxCornerRunoffM: 24.0,
    landmarks: [{ type: 'bahrain_tower', distanceM: 5300, side: 1, offsetM: 46 }],
    curatedBridges: [
      { distanceM: 5390, widthM: 26, spanM: 26, heightClearanceM: 6.8, style: 'truss', label: 'BAHRAIN INTERNATIONAL CIRCUIT  •  SAKHIR', colorHex: 0x991b1b, textColor: '#ffffff' },
    ],
  },
  lusail: {
    kerbPalette: { primaryHex: '#7f1d3a', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'full',
    defaultRunoffSurface: 2,
    baseStraightBarrierM: 10.0,
    maxCornerRunoffM: 24.0,
    landmarks: [],
    curatedBridges: [
      { distanceM: 5400, widthM: 26, spanM: 26, heightClearanceM: 6.8, style: 'truss', label: 'LUSAIL INTERNATIONAL CIRCUIT  •  QATAR', colorHex: 0x7f1d3a, textColor: '#ffffff' },
    ],
  },
  yas_marina: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 2.0 },
    nightLighting: 'full',
    defaultRunoffSurface: 6,
    baseStraightBarrierM: 9.0,
    maxCornerRunoffM: 22.0,
    landmarks: [{ type: 'yas_hotel', distanceM: 4620 }],
    curatedBridges: [
      { distanceM: 4620, widthM: 26, spanM: 56, heightClearanceM: 8.5, style: 'hotel_shell', label: 'W ABU DHABI • YAS MARINA', colorHex: 0x0ea5e9, textColor: '#ffffff' },
      { distanceM: 5265, widthM: 26, spanM: 26, heightClearanceM: 6.8, style: 'truss', label: 'YAS MARINA CIRCUIT  •  ABU DHABI', colorHex: 0x0284c7, textColor: '#ffffff' },
    ],
  },
  daytona: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#facc15', periodM: 2.0 },
    nightLighting: 'full',
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 5.0,
    maxCornerRunoffM: 16.0,
    landmarks: [{ type: 'daytona_stadium', distanceM: 5500, side: 1, offsetM: 42 }],
    curatedBridges: [
      { distanceM: 5735, widthM: 24, spanM: 24, heightClearanceM: 6.8, style: 'truss', label: 'DAYTONA INTERNATIONAL SPEEDWAY', colorHex: 0x1e3a8a, textColor: '#facc15' },
    ],
  },
  suzuka: {
    kerbPalette: {
      primaryHex: '#dc2626',
      secondaryHex: '#f4f4f5',
      periodM: 2.0,
      specialZones: [{ startM: 420, endM: 760, primaryHex: '#eab308', secondaryHex: '#18181b' }],
    },
    nightLighting: 'none',
    defaultRunoffSurface: 0,
    baseStraightBarrierM: 6.5,
    maxCornerRunoffM: 20.0,
    landmarks: [{ type: 'suzuka_wheel', distanceM: 5150, side: 1, offsetM: 95 }],
    curatedBridges: [
      { distanceM: 5780, widthM: 24, spanM: 24, heightClearanceM: 6.8, style: 'truss', label: 'SUZUKA INTERNATIONAL RACING COURSE', colorHex: 0x18181b, textColor: '#ef4444' },
    ],
  },
  monaco: {
    kerbPalette: { primaryHex: '#dc2626', secondaryHex: '#f4f4f5', periodM: 1.8 },
    nightLighting: 'partial',
    nightLitRanges: [[0, 3337]],
    defaultRunoffSurface: 4,
    baseStraightBarrierM: 1.5,
    maxCornerRunoffM: 3.2,
    streetTight: true,
    landmarks: [{ type: 'monaco_harbor', distanceM: 2350, side: 1, offsetM: 85 }],
    curatedTunnels: [{ startM: 1505, endM: 1865, heightM: 6.0, style: 'monaco', lit: true }],
    curatedBridges: [
      { distanceM: 3280, widthM: 18, spanM: 18, heightClearanceM: 6.2, style: 'truss', label: 'GRAND PRIX DE MONACO', colorHex: 0xb91c1c, textColor: '#ffffff' },
    ],
  },
};

const CACHE_DIR = path.resolve(process.cwd(), 'scratch/osm-map-scans');

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchOsmTile(minLon: number, minLat: number, maxLon: number, maxLat: number, depth = 0): Promise<OsmElement[]> {
  const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${minLon.toFixed(5)},${minLat.toFixed(5)},${maxLon.toFixed(5)},${maxLat.toFixed(5)}`;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(25000),
      headers: { 'User-Agent': 'FullOfWaterSim/1.0' },
    });
    if (res.status === 400 && depth < 2) {
      // Tile exceeded 50k nodes; split 2x2 recursively
      const midLon = (minLon + maxLon) * 0.5;
      const midLat = (minLat + maxLat) * 0.5;
      const quads = [
        [minLon, minLat, midLon, midLat],
        [midLon, minLat, maxLon, midLat],
        [minLon, midLat, midLon, maxLat],
        [midLon, midLat, maxLon, maxLat],
      ];
      const merged: OsmElement[] = [];
      for (const [a, b, c, d] of quads) {
        await sleep(350);
        merged.push(...(await fetchOsmTile(a, b, c, d, depth + 1)));
      }
      return merged;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for bbox ${minLon},${minLat},${maxLon},${maxLat}`);
    }
    const json = (await res.json()) as OsmMapResponse;
    return json.elements ?? [];
  } catch (err) {
    if (depth < 2) {
      await sleep(1200);
      const midLon = (minLon + maxLon) * 0.5;
      const midLat = (minLat + maxLat) * 0.5;
      return [
        ...(await fetchOsmTile(minLon, minLat, midLon, midLat, depth + 1)),
        ...(await fetchOsmTile(midLon, minLat, maxLon, maxLat, depth + 1)),
      ];
    }
    throw err;
  }
}

async function loadOrFetchOsmMap(circuit: CircuitDefinition, pts: number[][]): Promise<OsmElement[]> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cachePath = path.join(CACHE_DIR, `${circuit.id}.json`);
  if (fs.existsSync(cachePath)) {
    return JSON.parse(fs.readFileSync(cachePath, 'utf8')) as OsmElement[];
  }

  // Tight bbox around centerline points + ~400m margin
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, , z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const marginM = 400;
  const lat0 = circuit.origin.lat;
  const lon0 = circuit.origin.lon;
  const mPerDegLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const minLon = lon0 + (minX - marginM) / mPerDegLon;
  const maxLon = lon0 + (maxX + marginM) / mPerDegLon;
  // +Z = South => higher Z = lower lat
  const minLat = lat0 - (maxZ + marginM) / 111320;
  const maxLat = lat0 - (minZ - marginM) / 111320;

  console.log(`  Fetching OSM aerial map for ${circuit.id} (${minLon.toFixed(4)},${minLat.toFixed(4)} -> ${maxLon.toFixed(4)},${maxLat.toFixed(4)})...`);
  const rawElements = await fetchOsmTile(minLon, minLat, maxLon, maxLat, 0);
  // Deduplicate by type:id
  const dedup = new Map<string, OsmElement>();
  for (const el of rawElements) {
    dedup.set(`${el.type}:${el.id}`, el);
  }
  const unique = [...dedup.values()];
  fs.writeFileSync(cachePath, JSON.stringify(unique));
  await sleep(600);
  return unique;
}

function fitOrientedBox(poly: [number, number][], tags: Record<string, string>): ProjectedBox | null {
  if (poly.length < 3) return null;
  let cx = 0, cz = 0;
  const n = poly[0][0] === poly[poly.length - 1][0] && poly[0][1] === poly[poly.length - 1][1]
    ? poly.length - 1
    : poly.length;
  if (n < 3) return null;
  for (let i = 0; i < n; i++) {
    cx += poly[i][0];
    cz += poly[i][1];
  }
  cx /= n;
  cz /= n;

  // Principal axis from longest edge
  let bestLenSq = 0;
  let yawRad = 0;
  for (let i = 0; i < n; i++) {
    const p0 = poly[i];
    const p1 = poly[(i + 1) % n];
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const d2 = dx * dx + dz * dz;
    if (d2 > bestLenSq) {
      bestLenSq = d2;
      yawRad = Math.atan2(dx, dz);
    }
  }
  const cosY = Math.cos(-yawRad);
  const sinY = Math.sin(-yawRad);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < n; i++) {
    const dx = poly[i][0] - cx;
    const dz = poly[i][1] - cz;
    const u = dx * cosY + dz * sinY;
    const v = -dx * sinY + dz * cosY;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const widthM = Math.max(2, maxU - minU);
  const lengthM = Math.max(2, maxV - minV);
  return {
    x: Number(cx.toFixed(1)),
    z: Number(cz.toFixed(1)),
    lengthM: Number(lengthM.toFixed(1)),
    widthM: Number(widthM.toFixed(1)),
    yawRad: Number(yawRad.toFixed(3)),
    areaM2: widthM * lengthM,
    tags,
  };
}

function simplifyPolygon(pts: [number, number][], epsM = 12): [number, number][] {
  if (pts.length <= 5) return pts.map(([x, z]) => [Number(x.toFixed(1)), Number(z.toFixed(1))]);
  const out: [number, number][] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = out[out.length - 1];
    if (Math.hypot(pts[i][0] - prev[0], pts[i][1] - prev[1]) >= epsM) {
      out.push(pts[i]);
    }
  }
  if (out.length < 3) return [];
  return out.map(([x, z]) => [Number(x.toFixed(1)), Number(z.toFixed(1))]);
}

function minDistToTrack(x: number, z: number, pts: number[][], stepStride = 2): { dist: number; idx: number } {
  let bestD2 = Infinity;
  let bestIdx = 0;
  for (let i = 0; i < pts.length; i += stepStride) {
    const dx = x - pts[i][0];
    const dz = z - pts[i][2];
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
    }
  }
  return { dist: Math.sqrt(bestD2), idx: bestIdx };
}

function boxClearanceFromTrack(box: ProjectedBox, pts: number[][]): number {
  const { dist } = minDistToTrack(box.x, box.z, pts, 2);
  const radiusApprox = Math.min(box.widthM, box.lengthM) * 0.5;
  return dist - radiusApprox;
}

function pointToSegDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c1 = vx * wx + vz * wz;
  if (c1 <= 0) return wx * wx + wz * wz;
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) return (px - bx) ** 2 + (pz - bz) ** 2;
  const b = c1 / c2;
  return (px - (ax + b * vx)) ** 2 + (pz - (az + b * vz)) ** 2;
}

async function scanCircuit(circuit: CircuitDefinition): Promise<void> {
  const profile = CIRCUIT_PROFILES[circuit.id];
  if (!profile) {
    console.log(`Skipping ${circuit.id} (no profile configured).`);
    return;
  }
  const paths = getArtifactPaths(circuit.id);
  const rawOsm = JSON.parse(fs.readFileSync(paths.osm, 'utf8')) as { points: number[][]; step: number; total: number };
  const pts = rawOsm.points;
  const n = pts.length;
  const elements = await loadOrFetchOsmMap(circuit, pts);

  // Build node lookup
  const nodes = new Map<number, [number, number]>();
  for (const el of elements) {
    if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined) {
      nodes.set(el.id, projectWgs84(el.lat, el.lon, circuit.origin));
    }
  }

  const grandstands: CircuitGrandstand[] = [];
  const buildings: CircuitBuilding[] = [];
  const forestPolygons: [number, number][][] = [];
  const escapeRoads: CircuitEscapeRoad[] = [];
  const barrierSegs: Array<[number, number, number, number]> = [];
  const gravelPoints: Array<[number, number]> = [];
  const asphaltRunoffPoints: Array<[number, number]> = [];
  const tunnelTrackIndices = new Set<number>();
  const detectedBridges: CircuitBridge[] = [];

  for (const el of elements) {
    if (el.type !== 'way' || !el.nodes || el.nodes.length < 2) continue;
    const t = el.tags ?? {};
    const poly: [number, number][] = [];
    for (const nid of el.nodes) {
      const p = nodes.get(nid);
      if (p) poly.push(p);
    }
    if (poly.length < 2) continue;

    // 1. Grandstands & Buildings
    if (t.building) {
      const box = fitOrientedBox(poly, t);
      if (!box || box.areaM2 < 40) continue;
      const clearance = boxClearanceFromTrack(box, pts);
      const centerTrack = minDistToTrack(box.x, box.z, pts, 3);
      if (centerTrack.dist > 220 || clearance < 11.5) continue;

      const isGrandstand =
        t.building === 'grandstand' ||
        t.building === 'stadium' ||
        t.leisure === 'bleachers' ||
        (t.name && /grandstand|tribune|bleacher|stand|stadium/i.test(t.name));

      if (isGrandstand) {
        const hM = Math.max(8, Math.min(22, Number(t.height || (t['building:levels'] ? Number(t['building:levels']) * 3.5 : 11))));
        grandstands.push({
          x: box.x,
          z: box.z,
          lengthM: Math.min(260, Math.max(12, box.lengthM)),
          widthM: Math.min(48, Math.max(8, box.widthM)),
          yawRad: box.yawRad,
          heightM: Number(hM.toFixed(1)),
          tiers: Math.max(4, Math.min(10, Math.round(box.widthM / 2.2))),
          label: t.name,
        });
      } else {
        const hM = Math.max(4.5, Math.min(34, Number(t.height || (t['building:levels'] ? Number(t['building:levels']) * 3.8 : circuit.biome === 'harbor_street' ? 16 : 8))));
        buildings.push({
          x: box.x,
          z: box.z,
          lengthM: Math.min(180, Math.max(6, box.lengthM)),
          widthM: Math.min(80, Math.max(6, box.widthM)),
          yawRad: box.yawRad,
          heightM: Number(hM.toFixed(1)),
          style: circuit.biome === 'harbor_street' ? 'urban' : t.name && /pit|paddock|garage|race control/i.test(t.name) ? 'pit' : 'paddock',
        });
      }
      continue;
    }

    // 2. Forests / Wood polygons (skip desert / street urban scrub noise)
    if (
      (t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub') &&
      circuit.biome !== 'desert_middle_east' &&
      circuit.biome !== 'harbor_street' &&
      circuit.biome !== 'urban_street'
    ) {
      const simp = simplifyPolygon(poly, 14);
      if (simp.length >= 3) {
        const near = simp.some(([px, pz]) => minDistToTrack(px, pz, pts, 6).dist < 850);
        if (near) forestPolygons.push(simp);
      }
      continue;
    }

    // 3. Gravel / Sand / Asphalt runoff tags
    if (t.surface === 'gravel' || t.landuse === 'gravel') {
      for (let i = 0; i < poly.length; i += 2) gravelPoints.push(poly[i]);
    } else if ((t.area === 'yes' || t.highway === 'raceway' || t.amenity === 'parking') && t.surface === 'asphalt') {
      for (let i = 0; i < poly.length; i += 3) asphaltRunoffPoints.push(poly[i]);
    }

    // 4. Service / Escape roads near track
    if (t.highway === 'service' && t.service !== 'parking_aisle') {
      const mid = poly[Math.floor(poly.length / 2)];
      const near = minDistToTrack(mid[0], mid[1], pts, 3);
      if (near.dist > 9 && near.dist < 42 && poly.length >= 2) {
        const len = Math.hypot(poly[poly.length - 1][0] - poly[0][0], poly[poly.length - 1][1] - poly[0][1]);
        if (len >= 12 && len <= 120) {
          escapeRoads.push({
            x: Number(mid[0].toFixed(1)),
            z: Number(mid[1].toFixed(1)),
            lengthM: Number(len.toFixed(1)),
            widthM: 5.0,
            yawRad: Number(Math.atan2(poly[poly.length - 1][0] - poly[0][0], poly[poly.length - 1][1] - poly[0][1]).toFixed(3)),
          });
        }
      }
    }

    // 5. Barriers
    if (t.barrier) {
      for (let i = 0; i < poly.length - 1; i++) {
        barrierSegs.push([poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]]);
      }
    }

    // 6. Tunnels along raceway
    if ((t.tunnel === 'yes' || t.covered === 'yes') && t.highway === 'raceway') {
      for (const [px, pz] of poly) {
        const near = minDistToTrack(px, pz, pts, 1);
        if (near.dist < 10) tunnelTrackIndices.add(near.idx);
      }
    }

    // 7. Overhead Pedestrian / Service Bridges crossing the centerline
    if (t.bridge === 'yes' && t.highway !== 'raceway') {
      // Find if any segment crosses within 8 m of a centerline sample
      for (let i = 0; i < poly.length - 1; i++) {
        const mx = (poly[i][0] + poly[i + 1][0]) * 0.5;
        const mz = (poly[i][1] + poly[i + 1][1]) * 0.5;
        const near = minDistToTrack(mx, mz, pts, 2);
        if (near.dist < 7.5) {
          const distM = Number((near.idx * rawOsm.step).toFixed(0));
          if (!detectedBridges.some((b) => Math.abs(b.distanceM - distM) < 120)) {
            detectedBridges.push({
              distanceM: distM,
              widthM: 22,
              spanM: 22,
              heightClearanceM: 6.4,
              style: 'pedestrian',
              label: t.name || circuit.shortName.toUpperCase(),
              colorHex: 0x3f3f46,
              textColor: '#f8fafc',
            });
          }
          break;
        }
      }
    }
  }

  // Build variable per-sample barrier setbacks (leftBarrierM, rightBarrierM) & surface codes
  const rawLeftB = new Float32Array(n);
  const rawRightB = new Float32Array(n);
  const leftSurface: RunoffSurfaceCode[] = new Array(n).fill(profile.defaultRunoffSurface);
  const rightSurface: RunoffSurfaceCode[] = new Array(n).fill(profile.defaultRunoffSurface);

  // Build spatial hash for barrier segments & gravel points for O(1) lookup
  const SEG_CELL = 40;
  const segGrid = new Map<string, Array<[number, number, number, number]>>();
  for (const seg of barrierSegs) {
    const cx = Math.floor(((seg[0] + seg[2]) * 0.5) / SEG_CELL);
    const cz = Math.floor(((seg[1] + seg[3]) * 0.5) / SEG_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const k = `${cx + dx},${cz + dz}`;
        const list = segGrid.get(k) ?? [];
        list.push(seg);
        segGrid.set(k, list);
      }
    }
  }

  const gravelGrid = new Set<string>();
  for (const [gx, gz] of gravelPoints) {
    gravelGrid.add(`${Math.floor(gx / 24)},${Math.floor(gz / 24)}`);
  }

  const halfRoadPlusKerb = circuit.trackWidthM * 0.5 + 1.25;
  for (let i = 0; i < n; i++) {
    const pPrev = pts[(i - 2 + n) % n];
    const pCurr = pts[i];
    const pNext = pts[(i + 2) % n];
    const tx = pNext[0] - pPrev[0];
    const tz = pNext[2] - pPrev[2];
    const tLen = Math.hypot(tx, tz) || 1;
    const fx = tx / tLen;
    const fz = tz / tLen;
    // Right vector in (+X=East, +Z=South): (fz, -fx) matches centerline hRight
    const rx = fz;
    const rz = -fx;

    // Turning curvature sign: cross product of forward & next delta
    const d1x = pCurr[0] - pPrev[0];
    const d1z = pCurr[2] - pPrev[2];
    const d2x = pNext[0] - pCurr[0];
    const d2z = pNext[2] - pCurr[2];
    const cross = d1x * d2z - d1z * d2x;
    const stepD = Math.hypot(d1x, d1z) * Math.hypot(d2x, d2z) || 1;
    const turnMetric = cross / stepD; // > 0 means right/left curve magnitude

    // Default archetype barrier envelopes: tight on street/mountain, wide on outside of corners on permanent GP tracks
    let defL = profile.baseStraightBarrierM;
    let defR = profile.baseStraightBarrierM;
    if (!profile.streetTight) {
      const turnMag = Math.min(1.0, Math.abs(turnMetric) * 28.0);
      if (turnMag > 0.18) {
        // Both sides open slightly at chicanes; outside of turn gets deep runoff
        if (cross > 0) {
          defR = profile.baseStraightBarrierM + (profile.maxCornerRunoffM - profile.baseStraightBarrierM) * turnMag;
          defL = Math.max(3.5, profile.baseStraightBarrierM * 0.85);
        } else {
          defL = profile.baseStraightBarrierM + (profile.maxCornerRunoffM - profile.baseStraightBarrierM) * turnMag;
          defR = Math.max(3.5, profile.baseStraightBarrierM * 0.85);
        }
      }
    }

    // Refine with scanned OSM barrier distances where valid
    const cx = Math.floor(pCurr[0] / SEG_CELL);
    const cz = Math.floor(pCurr[2] / SEG_CELL);
    const nearSegs = segGrid.get(`${cx},${cz}`) ?? [];
    let measL = Infinity;
    let measR = Infinity;
    for (const [ax, az, bx, bz] of nearSegs) {
      const mx = (ax + bx) * 0.5 - pCurr[0];
      const mz = (az + bz) * 0.5 - pCurr[2];
      const latProj = mx * rx + mz * rz;
      const longProj = Math.abs(mx * fx + mz * fz);
      if (longProj > 18) continue;
      const dEdge = Math.sqrt(pointToSegDistSq(pCurr[0], pCurr[2], ax, az, bx, bz)) - halfRoadPlusKerb;
      if (dEdge < 1.0 || dEdge > 28.0) continue;
      if (latProj < 0 && dEdge < measL) measL = dEdge;
      if (latProj > 0 && dEdge < measR) measR = dEdge;
    }

    rawLeftB[i] = Number.isFinite(measL) ? Math.min(profile.maxCornerRunoffM + 2, Math.max(1.2, measL * 0.6 + defL * 0.4)) : defL;
    rawRightB[i] = Number.isFinite(measR) ? Math.min(profile.maxCornerRunoffM + 2, Math.max(1.2, measR * 0.6 + defR * 0.4)) : defR;

    // Gravel trap detection from scanned OSM polygons
    const checkGravelSide = (sideSign: number): boolean => {
      const txp = pCurr[0] + rx * sideSign * (halfRoadPlusKerb + 6);
      const tzp = pCurr[2] + rz * sideSign * (halfRoadPlusKerb + 6);
      return gravelGrid.has(`${Math.floor(txp / 24)},${Math.floor(tzp / 24)}`);
    };
    if (checkGravelSide(-1) && rawLeftB[i] >= 5.0) leftSurface[i] = 1;
    if (checkGravelSide(1) && rawRightB[i] >= 5.0) rightSurface[i] = 1;

    // Special circuit surface zones (Spa Eau Rouge Belgian runoff stripes)
    const distM = i * rawOsm.step;
    if (circuit.id === 'spa_francorchamps' && distM >= 550 && distM <= 1100) {
      leftSurface[i] = 7;
      rightSurface[i] = 7;
    }
    if (circuit.id === 'bahrain' || circuit.id === 'lusail') {
      if (rawLeftB[i] > 12) leftSurface[i] = 3;
      if (rawRightB[i] > 12) rightSurface[i] = 3;
    }

    // Daytona Oval sections: high outside (-b / left) asphalt runs straight to SAFER concrete wall with ZERO outer grass;
    // low inside (+b / right) has paved flat oval apron
    if (circuit.id === 'daytona' && (distM <= 650 || (distM >= 2500 && distM <= 3650) || distM >= 4450)) {
      rawLeftB[i] = 0.35;
      leftSurface[i] = 4;
      rawRightB[i] = 4.5;
      rightSurface[i] = 2;
    }
  }

  // Smooth barrier setbacks over 5-sample circular window so barriers flow continuously
  const leftBarrierM: number[] = new Array(n);
  const rightBarrierM: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const distM = i * rawOsm.step;
    if (circuit.id === 'daytona' && (distM <= 650 || (distM >= 2500 && distM <= 3650) || distM >= 4450)) {
      leftBarrierM[i] = 0.35;
      rightBarrierM[i] = 4.5;
      continue;
    }
    let sumL = 0, sumR = 0;
    for (let k = -3; k <= 3; k++) {
      sumL += rawLeftB[(i + k + n) % n];
      sumR += rawRightB[(i + k + n) % n];
    }
    leftBarrierM[i] = Number((sumL / 7).toFixed(1));
    rightBarrierM[i] = Number((sumR / 7).toFixed(1));
  }

  // Merge detected tunnels + curated tunnels
  const tunnels: CircuitTunnel[] = [...(profile.curatedTunnels ?? [])];
  if (tunnels.length === 0 && tunnelTrackIndices.size > 4) {
    const sorted = [...tunnelTrackIndices].sort((a, b) => a - b);
    let segStart = sorted[0];
    let prev = sorted[0];
    for (let k = 1; k <= sorted.length; k++) {
      const curr = sorted[k] ?? -999;
      if (curr - prev > 6) {
        if (prev - segStart >= 4) {
          tunnels.push({
            startM: segStart * rawOsm.step,
            endM: prev * rawOsm.step,
            heightM: 6.0,
            style: circuit.id === 'monaco' ? 'monaco' : 'modern',
            lit: true,
          });
        }
        segStart = curr;
      }
      prev = curr;
    }
  }

  // Merge curated + detected pedestrian bridges
  const bridges: CircuitBridge[] = [...(profile.curatedBridges ?? [])];
  for (const db of detectedBridges) {
    if (!bridges.some((b) => Math.abs(b.distanceM - db.distanceM) < 120) && bridges.length < 6) {
      bridges.push(db);
    }
  }

  // Prioritize largest grandstands & closest buildings
  grandstands.sort((a, b) => b.lengthM * b.widthM - a.lengthM * a.widthM);
  const maxBuildings = circuit.biome === 'harbor_street' || circuit.id === 'yas_marina' ? 120 : 45;
  buildings.sort((a, b) => a.x * a.x + a.z * a.z - (b.x * b.x + b.z * b.z));

  const features: CircuitFeatures = {
    circuitId: circuit.id,
    nightLighting: profile.nightLighting,
    nightLitRanges: profile.nightLitRanges,
    kerbPalette: profile.kerbPalette,
    defaultRunoffSurface: profile.defaultRunoffSurface,
    leftBarrierM,
    rightBarrierM,
    leftSurface,
    rightSurface,
    grandstands: grandstands.slice(0, 32),
    buildings: buildings.slice(0, maxBuildings),
    forestPolygons: forestPolygons.slice(0, 90),
    hasRealForestMap:
      forestPolygons.length > 0 ||
      circuit.biome === 'desert_middle_east' ||
      circuit.biome === 'harbor_street' ||
      circuit.biome === 'urban_street' ||
      circuit.biome === 'airfield_flat',
    escapeRoads: escapeRoads.slice(0, 24),
    tunnels,
    bridges,
    landmarks: profile.landmarks,
  };

  fs.writeFileSync(paths.features, JSON.stringify(features));
  console.log(
    `  ✅ ${circuit.id.padEnd(18)} | stands=${features.grandstands.length.toString().padStart(2)} bldgs=${features.buildings.length.toString().padStart(3)} forests=${features.forestPolygons.length.toString().padStart(2)} bridges=${features.bridges.length} tunnels=${features.tunnels.length} lit=${features.nightLighting}`
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const targetAll = args.includes('--all') || args.length === 0;
  const singleIdx = args.indexOf('--circuit');
  const singleId = singleIdx >= 0 ? args[singleIdx + 1] : undefined;

  const targets = CIRCUITS.filter(
    (c) => c.source === 'osm' && (targetAll || c.id === singleId)
  );
  console.log(`\nScanning aerial OSM features for ${targets.length} circuits...\n`);
  for (const circuit of targets) {
    await scanCircuit(circuit);
  }
  console.log('\nDone scanning all circuit features.\n');
}

main().catch((err) => {
  console.error('❌ Feature scan failed:', err);
  process.exit(1);
});
