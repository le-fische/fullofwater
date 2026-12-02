export type NightLightingMode = 'full' | 'partial' | 'none';

/**
 * Per-sample roadside runoff surface types mapped directly into TrackMeshGenerator.
 * 0 = biome grass/earth, 1 = gravel trap, 2 = tarmac runoff, 3 = desert sand,
 * 4 = concrete apron, 5 = Paul Ricard blue/red stripes, 6 = Yas Marina turquoise apron,
 * 7 = Spa Belgian black/yellow/red apron
 */
export type RunoffSurfaceCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface KerbPalette {
  primaryHex: string;
  secondaryHex: string;
  tertiaryHex?: string;
  periodM?: number;
  specialZones?: Array<{
    startM: number;
    endM: number;
    primaryHex: string;
    secondaryHex: string;
    tertiaryHex?: string;
  }>;
}

export interface CircuitGrandstand {
  x: number;
  z: number;
  lengthM: number;
  widthM: number;
  yawRad: number;
  heightM: number;
  tiers: number;
  roofColorHex?: number;
  seatColorHex?: number;
  label?: string;
}

export interface CircuitBuilding {
  x: number;
  z: number;
  lengthM: number;
  widthM: number;
  yawRad: number;
  heightM: number;
  colorHex?: number;
  style?: 'pit' | 'urban' | 'paddock' | 'terrace';
}

export interface CircuitEscapeRoad {
  x: number;
  z: number;
  lengthM: number;
  widthM: number;
  yawRad: number;
}

export interface CircuitTunnel {
  startM: number;
  endM: number;
  heightM: number;
  style: 'monaco' | 'modern' | 'underpass';
  lit: boolean;
}

export interface CircuitBridge {
  distanceM: number;
  widthM: number;
  spanM: number;
  heightClearanceM: number;
  style: 'dunlop' | 'tire' | 'hotel_shell' | 'truss' | 'pedestrian';
  label?: string;
  colorHex?: number;
  textColor?: string;
}

export type CircuitLandmarkType =
  | 'cota_tower'
  | 'suzuka_wheel'
  | 'yas_hotel'
  | 'dunlop_arch'
  | 'bahrain_tower'
  | 'bathurst_sign'
  | 'silverstone_wing'
  | 'monaco_harbor'
  | 'daytona_stadium'
  | 'fuji_peak'
  | 'spa_raidillon'
  | 'monza_banking';

export interface CircuitLandmark {
  type: CircuitLandmarkType;
  distanceM?: number;
  side?: -1 | 1;
  offsetM?: number;
  x?: number;
  z?: number;
  yawRad?: number;
}

export interface CircuitFeatures {
  circuitId: string;
  nightLighting: NightLightingMode;
  nightLitRanges?: Array<[number, number]>;
  kerbPalette: KerbPalette;
  defaultRunoffSurface: RunoffSurfaceCode;
  leftBarrierM: number[];
  rightBarrierM: number[];
  leftSurface: RunoffSurfaceCode[];
  rightSurface: RunoffSurfaceCode[];
  grandstands: CircuitGrandstand[];
  buildings: CircuitBuilding[];
  forestPolygons: Array<[number, number][]>;
  hasRealForestMap: boolean;
  escapeRoads: CircuitEscapeRoad[];
  tunnels: CircuitTunnel[];
  bridges: CircuitBridge[];
  landmarks: CircuitLandmark[];
}

export interface PolygonWithBounds {
  points: [number, number][];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function buildPolygonBounds(polygons: Array<[number, number][]>): PolygonWithBounds[] {
  const result: PolygonWithBounds[] = [];
  for (const pts of polygons) {
    if (pts.length < 3) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    result.push({ points: pts, minX, maxX, minZ, maxZ });
  }
  return result;
}

export function isPointInPolygons(x: number, z: number, polygons: PolygonWithBounds[]): boolean {
  for (const poly of polygons) {
    if (x < poly.minX || x > poly.maxX || z < poly.minZ || z > poly.maxZ) continue;
    const pts = poly.points;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, zi] = pts[i];
      const [xj, zj] = pts[j];
      if (((zi > z) !== (zj > z)) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
        inside = !inside;
      }
    }
    if (inside) return true;
  }
  return false;
}
