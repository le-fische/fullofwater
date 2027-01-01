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

export type GrandstandStyle =
  | 'cantilever_modern'
  | 'historic_covered'
  | 'tiered_terrace'
  | 'standard';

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
  style?: GrandstandStyle;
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
  | 'monza_banking'
  | 'rbr_bull_monument'
  | 'nurburg_castle'
  | 'nurburgring_tuv_tower';

export interface CircuitLandmark {
  type: CircuitLandmarkType;
  distanceM?: number;
  side?: -1 | 1;
  offsetM?: number;
  x?: number;
  z?: number;
  yawRad?: number;
}

export type KerbProfileStyle =
  | 'sawtooth_fia'
  | 'flat_modern'
  | 'high_sausage'
  | 'low_profile'
  | 'wide_exit'
  | 'nordschleife_high_step'
  | 'brick_drain';

export interface CircuitSausageKerb {
  startM: number;
  endM: number;
  driverSide: 'left' | 'right';
  offsetFromEdgeM: number;
  widthM?: number;
  heightM?: number;
  colorHex?: number;
}

export interface CircuitAstroStrip {
  startM: number;
  endM: number;
  driverSide: 'left' | 'right';
  innerOffsetM: number;
  widthM: number;
}

export interface CircuitDrsZone {
  id: number;
  detectionM: number;
  activationM: number;
  endM: number;
  boardDriverSide?: 'left' | 'right';
}

export interface CircuitSecondaryGrid {
  label: string;
  startLineM: number;
  slotCount: number;
  spacingM: number;
  staggerM?: number;
}

export interface CircuitDistanceBand {
  startM: number;
  endM: number;
  intensity?: number;
}

export type BarrierAssetStyle =
  | 'armco'
  | 'concrete_wall'
  | 'concrete_catch_fence'
  | 'tyre_wall'
  | 'tecpro'
  | 'pit_wall_fia';

export interface CircuitBarrierZone {
  startM: number;
  endM: number;
  driverSide: 'left' | 'right' | 'both';
  style: BarrierAssetStyle;
  /** Offset from centerline in meters; if omitted, uses circuit leftBarrierM/rightBarrierM */
  offsetM?: number;
  /** Optional catch-fence or tyre-wall height override in meters */
  heightM?: number;
  /** Whether concrete_catch_fence / pit_wall_fia includes 45-degree inward debris overhang (default true) */
  hasOverhang?: boolean;
}

export interface CircuitKerbZone {
  startM: number;
  endM: number;
  /** Driver-perspective side: 'left' = driver left (+b / rightSurface), 'right' = driver right (-b / leftSurface), 'both' = both sides */
  driverSide: 'left' | 'right' | 'both';
  widthM?: number;
  heightM?: number;
  style?: KerbProfileStyle;
}

export interface CircuitPitRoadwayNode {
  x: number;
  y: number;
  z: number;
  widthM: number;
  trackDistM: number;
  hasInnerWall: boolean;
  hasOuterWall: boolean;
  hasWhiteEdges: boolean;
  hasBlendLine?: boolean;
  /** Optional extra outward offset from pit outer edge to Pit_Outer_Wall (e.g. Raidillon colorful right runoff patch) */
  outerApronOffsetM?: number;
}

export interface CircuitPitLaneConfig {
  /** Driver-perspective side of main straight where pit lane sits ('right' for Spa F1 pits) */
  side: 'left' | 'right';
  /** Track distance where pit entry taper/chevrons begin (may wrap across S/F) */
  entryStartM: number;
  /** Track distance where dividing concrete pit wall starts */
  wallStartM: number;
  /** Track distance where dividing concrete pit wall ends */
  wallEndM: number;
  /** Track distance where pit exit blend line ends */
  exitEndM: number;
  /** Lateral offset from track centerline to the concrete pit wall centerline (m) */
  wallOffsetM: number;
  /** Optional wall offset along an extended post-hairpin exit corridor (e.g. Spa Endurance -> Raidillon) */
  exitWallOffsetM?: number;
  /** Total drivable pit lane width (fast lane + working stalls) beyond pit wall (m) */
  laneWidthM: number;
  /** Pit speed limit displayed on entry/exit marker boards (km/h) */
  speedLimitKmh: number;
  /** Number of team pit boxes (stalls) painted along working lane */
  stallCount: number;
  /** Number of numbered garage bays in the pit building behind the stalls */
  garageCount: number;
  /** Track distance where stall #1 begins */
  firstStallM: number;
  /** Longitudinal spacing between pit boxes (m) */
  stallSpacingM: number;
  /** Build stylized pit building + race control tower behind stalls */
  buildPitBuilding?: boolean;
  /** Optional track name / pit building signage text */
  buildingLabel?: string;
  /** Sections where the main track's outer Armco wall is suppressed on the pit side so a curved pit deck can bypass a hairpin */
  barrierBypassRanges?: Array<{ startM: number; endM: number }>;
  /** Optional dedicated curved pit-exit connector deck bypassing a tight hairpin between two spline distances */
  hairpinBypass?: {
    fromDistM: number;
    fromLatM: number;
    toDistM: number;
    toLatM: number;
    laneWidthM: number;
  };
  /** Optional surveyed non-parallel pit roadway spline points */
  roadwayPoints?: CircuitPitRoadwayNode[];
  /** Main-track distances where the pit-side white boundary line is omitted (entry/exit openings) */
  openEdgeRanges?: Array<{ startM: number; endM: number }>;
  /** Exact wrapped track distances for speed-limit start and end markers/bars */
  speedLimitStartM?: number;
  speedLimitEndM?: number;
  /** Painted FIA teal/cyan runoff accent zones inside pit-to-track wedge islands */
  tealRunoffZones?: Array<{ startM: number; endM: number }>;
  /** Painted Belgian red/yellow/white/dark-grey striped runoff patches along pit islands or Raidillon exit apron */
  belgianRunoffZones?: Array<{ startM: number; endM: number; placement: 'inner_island' | 'outer_apron' }>;
  /** Open green grass wedge zones between main track kerb and pit roadway where no dividing wall exists */
  grassIslandZones?: Array<{ startM: number; endM: number }>;
  /** Modular pit garage bay interior depth and width (meters) */
  garageBayDepthM?: number;
  garageBayWidthM?: number;
  /** Whether to place modular FIA team timing stands along pitwall openings */
  pitWallStands?: boolean;
}

export interface CircuitStartGantryConfig {
  distanceM: number;
  heightClearanceM?: number;
  lightPods?: number;
}

export interface CircuitMarshalLightPanel {
  distanceM: number;
  driverSide: 'left' | 'right';
}

export interface CircuitEndurancePitComplex {
  startM: number;
  endM: number;
  driverSide: 'left' | 'right';
  frontOffsetFromTrackM: number;
  bayCount: number;
  depthM: number;
  heightM: number;
}

export interface CircuitStreamCulvert {
  distanceM: number;
  leftBankOffsetM: number;
  rightBankOffsetM: number;
  widthM?: number;
  streamExtendM?: number;
}

export interface CircuitInactiveBranchPoint {
  x: number;
  y: number;
  z: number;
  widthM: number;
}

export interface CircuitInactiveBranch {
  id: string;
  label: string;
  points: CircuitInactiveBranchPoint[];
  hasKerbs?: boolean;
  hasArmco?: boolean;
}

export interface CircuitBlockoffBarrier {
  id: string;
  x: number;
  y: number;
  z: number;
  yawRad: number;
  widthM: number;
  style: 'tecpro_chevron' | 'armco_gate' | 'bollard_chicane';
}

export interface CircuitFeatures {
  circuitId: string;
  nightLighting: NightLightingMode;
  nightLitRanges?: Array<[number, number]>;
  kerbPalette: KerbPalette;
  kerbZones?: CircuitKerbZone[];
  /** Station and paved distance from the white line to the gravel, in metres. */
  runoffAprons?: { driverSide: 'left' | 'right'; widths: [number, number][] }[];
  /** Narrow gravel beds within asphalt escape roads, measured from the road edge. */
  gravelStrips?: { driverSide: 'left' | 'right'; startM: number; endM: number; innerM: number; widthM: number }[];
  /** Outer boundaries of escape roads, [lap metres, local x, local z]. */
  barrierPaths?: { driverSide: 'left' | 'right'; points: [number, number, number][]; recoveryRadiusM: number }[];
  sausageKerbs?: CircuitSausageKerb[];
  astroStrips?: CircuitAstroStrip[];
  drsZones?: CircuitDrsZone[];
  secondaryGrid?: CircuitSecondaryGrid;
  resurfacedZones?: CircuitDistanceBand[];
  brakingRubberZones?: CircuitDistanceBand[];
  barrierZones?: CircuitBarrierZone[];
  pitLane?: CircuitPitLaneConfig;
  inactiveBranches?: CircuitInactiveBranch[];
  blockoffBarriers?: CircuitBlockoffBarrier[];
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
  startGantry?: CircuitStartGantryConfig;
  marshalLightPanels?: CircuitMarshalLightPanel[];
  kmMarkers?: Array<{ distanceM: number; kmLabel: string; driverSide: 'left' | 'right' }>;
  endurancePitComplex?: CircuitEndurancePitComplex;
  streamCulvert?: CircuitStreamCulvert;
}

export function isDistanceInWrappedRange(
  distM: number,
  startM: number,
  endM: number,
  totalLengthM: number
): boolean {
  if (totalLengthM <= 0) return distM >= startM && distM <= endM;
  const d = ((distM % totalLengthM) + totalLengthM) % totalLengthM;
  const s = ((startM % totalLengthM) + totalLengthM) % totalLengthM;
  const e = ((endM % totalLengthM) + totalLengthM) % totalLengthM;
  if (s <= e) {
    return d >= s && d <= e;
  }
  return d >= s || d <= e;
}

/**
 * Resolves explicit kerb zone spec for a mesh-space side ('left' = -b = driver right,
 * 'right' = +b = driver left). Returns null when features.kerbZones is not defined or
 * no zone matches.
 */
export function getExplicitKerbZoneAt(
  features: CircuitFeatures | undefined,
  distM: number,
  meshSide: 'left' | 'right',
  totalLengthM: number
): CircuitKerbZone | null {
  const zones = features?.kerbZones;
  if (!zones || zones.length === 0) return null;
  const targetDriverSide = meshSide === 'left' ? 'right' : 'left';
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (z.driverSide !== targetDriverSide && z.driverSide !== 'both') continue;
    if (isDistanceInWrappedRange(distM, z.startM, z.endM, totalLengthM)) {
      return z;
    }
  }
  return null;
}

/**
 * Resolves explicit kerb placement for a mesh-space side ('left' = -b = driver right,
 * 'right' = +b = driver left). Returns null when features.kerbZones is not defined so
 * callers can fall back to curvature heuristics.
 */
export function hasExplicitKerbAt(
  features: CircuitFeatures | undefined,
  distM: number,
  meshSide: 'left' | 'right',
  totalLengthM: number
): boolean | null {
  const zones = features?.kerbZones;
  if (!zones || zones.length === 0) return null;
  return getExplicitKerbZoneAt(features, distM, meshSide, totalLengthM) !== null;
}

export function mapRunoffCodeToSurface(
  code: RunoffSurfaceCode
): 'grass' | 'gravel' | 'asphalt' | 'concrete_kerb' {
  switch (code) {
    case 1:
      return 'gravel';
    case 2:
    case 5:
    case 6:
    case 7:
      return 'asphalt';
    case 4:
      return 'concrete_kerb';
    case 0:
    case 3:
    default:
      return 'grass';
  }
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

// Escape roads continue straight while the circuit changes direction.
// A setback along the local normal would turn the wall back across the escape.
export function applyBarrierPath(features: CircuitFeatures | undefined, d: number,
  side: 'left' | 'right', point: { x: number; z: number }): void {
  if (!features?.barrierPaths) return;
  for (const { driverSide, points } of features.barrierPaths) {
    if (side !== driverSide || points.length < 2) continue;
    const start = points[0][0], end = points[points.length - 1][0];
    if (d <= start || d >= end) continue;
    const blend = Math.min(1, (d - start) / 15, (end - d) / 15);
    for (let i = 1; i < points.length; i++) {
      const [b, bx, bz] = points[i];
      if (d > b) continue;
      const [a, ax, az] = points[i - 1];
      const t = (d - a) / (b - a);
      point.x += (ax + (bx - ax) * t - point.x) * blend;
      point.z += (az + (bz - az) * t - point.z) * blend;
      return;
    }
  }
}

export function pavedRunoffWidth(features: CircuitFeatures | undefined, d: number, side: 'left' | 'right'): number {
  if (!features?.runoffAprons) return 0;
  for (const { driverSide, widths } of features.runoffAprons) {
    if (side !== driverSide || !widths.length || d < widths[0][0] || d > widths[widths.length - 1][0]) continue;
    for (let i = 1; i < widths.length; i++) {
      const [end, b] = widths[i];
      if (d > end) continue;
      const [start, a] = widths[i - 1];
      return a + (b - a) * (d - start) / (end - start);
    }
  }
  return 0;
}
