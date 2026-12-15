import * as THREE from 'three';
import { SplinePoint } from './centerline';
import {
  CircuitRuntimeConfig,
  DemGrid,
  getCircuitRuntimeConfig,
  sampleDem,
} from '../../common/circuit-registry';
import {
  CircuitFeatures,
  hasExplicitKerbAt,
  isDistanceInWrappedRange,
  RunoffSurfaceCode,
} from '../../common/circuit-features';

interface VoronoiSpatialGrid {
  cellSize: number;
  cells: Map<number, number[]>;
}

const voronoiSpatialGridCache = new WeakMap<SplinePoint[], VoronoiSpatialGrid>();

function packVoronoiCellKey(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768);
}

function getVoronoiSpatialGrid(samples: SplinePoint[]): VoronoiSpatialGrid {
  const cached = voronoiSpatialGridCache.get(samples);
  if (cached) return cached;

  const cellSize = 110.0;
  const cells = new Map<number, number[]>();
  for (let i = 0; i < samples.length; i++) {
    const pos = samples[i].position;
    const cx = Math.floor(pos.x / cellSize);
    const cz = Math.floor(pos.z / cellSize);
    const key = packVoronoiCellKey(cx, cz);
    let bucket = cells.get(key);
    if (!bucket) {
      bucket = [];
      cells.set(key, bucket);
    }
    bucket.push(i);
  }
  const grid = { cellSize, cells };
  voronoiSpatialGridCache.set(samples, grid);
  return grid;
}

function getAdaptiveSubSteps(
  samples: SplinePoint[],
  idxPrev: number,
  idx0: number,
  idx1: number,
  totalCircuitLen: number,
  hasKerb: boolean
): number {
  const spPrev = samples[idxPrev];
  const sp0 = samples[idx0];
  const sp1 = samples[idx1];
  const maxTurn = Math.max(Math.abs(sp0.turnRate), Math.abs(sp1.turnRate));
  const vertCurv = Math.abs(spPrev.position.y - 2 * sp0.position.y + sp1.position.y);
  const nearStartFinish = sp0.distance <= 150.0 || sp0.distance >= totalCircuitLen - 150.0;
  const isBanked = Math.abs(sp0.bankingRad) > 0.03 || Math.abs(sp1.bankingRad) > 0.03;

  if (nearStartFinish || isBanked || maxTurn >= 0.015 || vertCurv >= 0.06) {
    return 6;
  }
  if (maxTurn >= 0.004 || vertCurv >= 0.02 || hasKerb) {
    return 3;
  }
  return 2;
}

export interface SculptedHeightField {
  x0: number;
  z0: number;
  step: number;
  nx: number;
  nz: number;
  heights: Float32Array;
}

export function sampleSculptedHeightField(
  field: SculptedHeightField,
  x: number,
  z: number,
  fallback = 0
): number {
  const { x0, z0, step, nx, nz, heights } = field;
  if (nx < 2 || nz < 2 || heights.length !== nx * nz) return fallback;
  const gx = (x - x0) / step;
  const gz = (z - z0) / step;
  if (gx < 0 || gx >= nx - 1 || gz < 0 || gz >= nz - 1) return fallback;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const i00 = iz * nx + ix;
  const h00 = heights[i00];
  const h10 = heights[i00 + 1];
  const h01 = heights[i00 + nx];
  const h11 = heights[i00 + nx + 1];
  return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
}

export interface TrackMeshOptions {
  circuitId?: string;
  config?: CircuitRuntimeConfig;
  dem?: DemGrid;
  features?: CircuitFeatures;
  sculptedHeightField?: SculptedHeightField;
  sampleGroundY?: (x: number, z: number, fallback: number) => number;
}

export interface ChunkRawBuffers {
  visualPositions: Float32Array;
  visualNormals: Float32Array;
  visualColors: Float32Array;
  visualUvs: Float32Array;
  visualIndices: Uint32Array;
  collisionVertices: Float32Array;
  collisionIndices: Uint32Array;
  startDistanceM: number;
  endDistanceM: number;
}

export interface ChunkGeometryData {
  visualGeometry: THREE.BufferGeometry;
  collisionVertices: Float32Array;
  collisionIndices: Uint32Array;
  startDistanceM: number;
  endDistanceM: number;
}

/**
 * Checks whether a given track sample is in a corner zone where kerbs exist.
 * Active on all turns (turn rate >= 0.0035 rad/sample) and banked sections; suppressed on straights (e.g. Döttinger Höhe).
 */
function hasCornerKerb(sp: SplinePoint): boolean {
  // Long high-speed Döttinger Höhe straight has no kerbs
  if (sp.landmark && sp.landmark.name.toLowerCase().includes('döttinger') && Math.abs(sp.turnRate) < 0.004) {
    return false;
  }

  // Banked concrete bowls (Karussell / Mini-Karussell)
  if (Math.abs(sp.bankingRad) >= 0.035) return true;

  // Any corner with turn rate >= 0.0035 rad/sample
  if (Math.abs(sp.turnRate) >= 0.0035) return true;

  // Landmark named corners
  if (sp.landmark && sp.landmark.name) {
    const n = sp.landmark.name.toLowerCase();
    if (
      n.includes('kurve') || n.includes('forst') || n.includes('kehre') ||
      n.includes('karussell') || n.includes('seifen') || n.includes('schikane') ||
      n.includes('bogen') || n.includes('brünnchen') || n.includes('flugplatz') ||
      n.includes('aremberg') || n.includes('hatzenbach') || n.includes('wehrseifen') ||
      n.includes('schwalbenschwanz') || n.includes('galgenkopf') || n.includes('hohe acht') ||
      n.includes('fuchsröhre') || n.includes('metzgesfeld') || n.includes('kallenhard') ||
      n.includes('wippermann') || n.includes('eschbach') || n.includes('pflanzgarten') ||
      n.includes('bellof') || n.includes('schumacher') || n.includes('turn')
    ) {
      return Math.abs(sp.turnRate) >= 0.0018;
    }
  }

  return false;
}

/**
 * Checks whether a given track distance and side falls in an authentic gravel runoff trap zone.
 */
function isGravelRunoff(config: CircuitRuntimeConfig, dist: number, isLeft: boolean): boolean {
  return config.gravelIntervals.some((zone) => dist >= zone.start && dist <= zone.end &&
    (!zone.side || zone.side === 'both' || zone.side === (isLeft ? 'left' : 'right')));
}

/**
 * Checks whether a track distance falls in an authentic weathered concrete patch zone.
 */
function isConcretePatchZone(config: CircuitRuntimeConfig, dist: number): boolean {
  return config.concreteIntervals.some((zone) => dist >= zone.start && dist <= zone.end);
}

/**
 * Procedural fan graffiti markings on asphalt in world-famous spectator zones.
 */
function getGraffitiColor(config: CircuitRuntimeConfig, dist: number, lateralRatio: number): number[] | null {
  const inZone = config.graffitiIntervals.some((zone) => dist >= zone.start && dist <= zone.end);

  if (!inZone) return null;

  // Stenciled procedural fan graffiti patches along road
  const cycle = (dist % 14.0 + 14.0) % 14.0;
  if (cycle < 2.4 && Math.abs(lateralRatio) < 0.75) {
    const hash = Math.floor(dist / 14.0) % 5;
    if (hash === 0) return [0.86, 0.86, 0.88]; // Chalk White (names & numbers)
    if (hash === 1) return [0.92, 0.82, 0.16]; // Racing Yellow ("MANTHY #911")
    if (hash === 2) return [0.20, 0.76, 0.84]; // Spray Cyan
    if (hash === 3) return [0.86, 0.22, 0.22]; // Red Flag / Heart
    if (hash === 4) return [0.84, 0.84, 0.84]; // Chalk White
  }

  return null;
}

/**
 * Procedural Track Mesh & Collision Extruder.
 * High-definition 32-node visual cross-section with razor-sharp 20cm white boundary lines,
 * sub-sampled 1.25m alternating FIA red/white kerbs, textured continuous asphalt lanes
 * with fan graffiti markings and weathered concrete patches, 3-tier galvanized Armco barriers,
 * gravel decelerator runoffs, and outward-sloping Eifel forest embankments.
 */
export class TrackMeshGenerator {
  public static buildChunkGeometryFromRawBuffers(raw: ChunkRawBuffers): ChunkGeometryData {
    const visualGeometry = new THREE.BufferGeometry();
    visualGeometry.setAttribute('position', new THREE.BufferAttribute(raw.visualPositions, 3));
    visualGeometry.setAttribute('normal', new THREE.BufferAttribute(raw.visualNormals, 3));
    visualGeometry.setAttribute('color', new THREE.BufferAttribute(raw.visualColors, 3));
    visualGeometry.setAttribute('uv', new THREE.BufferAttribute(raw.visualUvs, 2));
    visualGeometry.setIndex(new THREE.Uint32BufferAttribute(raw.visualIndices, 1));
    visualGeometry.computeBoundingSphere();
    return {
      visualGeometry,
      collisionVertices: raw.collisionVertices,
      collisionIndices: raw.collisionIndices,
      startDistanceM: raw.startDistanceM,
      endDistanceM: raw.endDistanceM,
    };
  }

  public static generateChunkMesh(
    samples: SplinePoint[],
    startIndex: number,
    endIndex: number,
    collisionOverlapSamples = 25,
    options: TrackMeshOptions = {}
  ): ChunkGeometryData {
    const raw = TrackMeshGenerator.generateChunkRawBuffers(
      samples,
      startIndex,
      endIndex,
      collisionOverlapSamples,
      options
    );
    return TrackMeshGenerator.buildChunkGeometryFromRawBuffers(raw);
  }

  public static generateChunkRawBuffers(
    samples: SplinePoint[],
    startIndex: number,
    endIndex: number,
    collisionOverlapSamples = 25,
    options: TrackMeshOptions = {}
  ): ChunkRawBuffers {
    const config = options.config ?? getCircuitRuntimeConfig(options.circuitId ?? 'nordschleife');
    const sampleGround =
      options.sampleGroundY ??
      (options.sculptedHeightField
        ? (x: number, z: number, fb: number) =>
            sampleSculptedHeightField(options.sculptedHeightField!, x, z, fb)
        : options.dem
        ? (x: number, z: number, fb: number) => sampleDem(options.dem!, x, z, fb)
        : (_x: number, _z: number, fb: number) => fb);
    const features = options.features;
    const urban = config.biome === 'urban_street' || config.biome === 'harbor_street';
    const vergeWidth = urban ? Math.max(0.05, config.urbanBarrierOffsetM - 1.25) : 3.80;
    const totalSamples = samples.length;
    const totalCircuitLen = samples[totalSamples - 1]?.distance || 0;
    const hasExplicitKerbs = Boolean(features?.kerbZones && features.kerbZones.length > 0);
    const isSurveyedTrack =
      Boolean(features) &&
      config.id !== 'nordschleife' &&
      config.id !== '24h' &&
      config.id !== 'gp_strecke';

    const isDaytonaOvalDist = (d: number): boolean =>
      config.id === 'daytona' && (d <= 650 || (d >= 2500 && d <= 3650) || d >= 4450);

    // Helper: independent left/right continuous kerb window for surveyed real-world tracks
    const hasSideKerbAt = (centerIdx: number, side: 'left' | 'right'): boolean => {
      const explicit = hasExplicitKerbAt(features, samples[centerIdx].distance, side, totalCircuitLen);
      if (explicit !== null) return explicit;
      if (!isSurveyedTrack) return hasCornerKerb(samples[centerIdx]);
      // Banked bowls always get kerbs on the apron
      if (Math.abs(samples[centerIdx].bankingRad) >= 0.035) return true;
      let minTr = Infinity;
      let maxTr = -Infinity;
      for (let w = -4; w <= 5; w++) {
        const s = samples[((centerIdx + w) % totalSamples + totalSamples) % totalSamples];
        if (s.turnRate < minTr) minTr = s.turnRate;
        if (s.turnRate > maxTr) maxTr = s.turnRate;
      }
      // Positive turnRate bends right (inside = -b = left array, outside = +b = right array)
      // Negative turnRate bends left (inside = +b = right array, outside = -b = left array)
      if (side === 'right') {
        return maxTr >= 0.0024 || minTr <= -0.0046;
      }
      return minTr <= -0.0024 || maxTr >= 0.0046;
    };

    const getSampleVerge = (sampleIdx: number, side: 'left' | 'right', fallbackSameLevel: number): number => {
      const sp = samples[sampleIdx];
      if (isDaytonaOvalDist(sp.distance)) {
        if (side === 'left') return 0.35; // High outside asphalt right up to white concrete SAFER wall (0 outer grass)
        return Math.min(4.5, Math.max(0.8, fallbackSameLevel));
      }
      const base =
        side === 'left'
          ? (features?.leftBarrierM?.[sampleIdx] ?? vergeWidth)
          : (features?.rightBarrierM?.[sampleIdx] ?? vergeWidth);
      const isGrv = isGravelRunoff(config, sp.distance, side === 'left');
      let target = isGrv ? Math.max(base, 5.50) : base;

      // Curvature-radius inside cap: mathematically prevents folded/overlapping triangles inside tight hairpins
      const isInsideTurn =
        (sp.turnRate < -0.001 && side === 'right') || (sp.turnRate > 0.001 && side === 'left');
      if (isInsideTurn) {
        const radiusM = 5.0 / Math.max(1e-4, Math.abs(sp.turnRate));
        const maxInsideVerge = Math.max(0.9, radiusM * 0.56 - sp.trackWidth * 0.5 - 1.25);
        target = Math.min(target, maxInsideVerge);
      }

      // Guarantee barrier setback + 1.2 m never crosses the Voronoi bisector toward a same-level hairpin leg
      return Math.max(0.25, Math.min(target, fallbackSameLevel + vergeWidth - 1.2));
    };

    // Visual geometry buffers
    const visualVerts: number[] = [];
    const visualColors: number[] = [];
    const visualUvs: number[] = [];
    const visualIndices: number[] = [];

    // Collision geometry buffers
    const colVerts: number[] = [];
    const colIndices: number[] = [];

    const chunkSampleCount = endIndex - startIndex + 1;

    // --- 1. Visual Geometry Generation (Adaptive Catmull-Rom Spline Sub-Sampling) ---
    let visualSliceCount = 0;

    // Precompute Voronoi-clamped maximum embankment widths (Left/Right) and nearby track floor Y
    // Prevents embankments on closely spaced hairpin legs (e.g., Steilstrecke / Karussell / Hohe Acht)
    // from crossing the midpoint between legs or covering an adjacent lower road surface.
    const rawMaxSameLevelL = new Float32Array(totalSamples).fill(35.0);
    const rawMaxSameLevelR = new Float32Array(totalSamples).fill(35.0);
    const rawMaxEmbankL = new Float32Array(totalSamples).fill(35.0);
    const rawMaxEmbankR = new Float32Array(totalSamples).fill(35.0);
    const minNearbyYL = new Float32Array(totalSamples).fill(Infinity);
    const minNearbyYR = new Float32Array(totalSamples).fill(Infinity);

    const voronoiGrid = getVoronoiSpatialGrid(samples);

    const calcSampleBounds = (idx: number) => {
      const sp = samples[idx];
      const hLen = Math.hypot(sp.tangent.x, sp.tangent.z) || 1e-5;
      const hrX = sp.tangent.z / hLen;
      const hrZ = -sp.tangent.x / hLen;
      const barrierOffset = sp.trackWidth / 2 + 1.25 + vergeWidth;
      const cellX = Math.floor(sp.position.x / voronoiGrid.cellSize);
      const cellZ = Math.floor(sp.position.z / voronoiGrid.cellSize);

      for (const side of [-1, 1] as const) {
        const dirX = hrX * side;
        const dirZ = hrZ * side;
        let sMaxSame = barrierOffset + 35.0;
        let sMaxAny = barrierOffset + 35.0;
        let minOtherY = Infinity;

        for (let dxCell = -1; dxCell <= 1; dxCell++) {
          for (let dzCell = -1; dzCell <= 1; dzCell++) {
            const bucket = voronoiGrid.cells.get(packVoronoiCellKey(cellX + dxCell, cellZ + dzCell));
            if (!bucket) continue;
            for (let k = 0; k < bucket.length; k++) {
              const j = bucket[k];
              const idxDiff = Math.min(Math.abs(idx - j), totalSamples - Math.abs(idx - j));
              // Check down to 25m (5 samples) so tight hairpin legs (COTA/Monaco/Suzuka/Laguna) never overlap
              if (idxDiff < 5) continue;
              const other = samples[j];
              const dx = other.position.x - sp.position.x;
              const dz = other.position.z - sp.position.z;
              const dSq = dx * dx + dz * dz;
              if (dSq > 105 * 105) continue;

              const u = dx * dirX + dz * dirZ;
              if (u <= 0.5) continue;

              const sameLevel = Math.abs(other.position.y - sp.position.y) <= config.verticalSeparationM;
              if (dSq < 48 * 48 && other.position.y < minOtherY) {
                minOtherY = other.position.y;
              }

              // Exact 2D Voronoi perpendicular bisector along ray dir: s = D^2 / (2 * u)
              const bisector = dSq / (2 * u) - 1.2;
              if (bisector < sMaxAny) sMaxAny = bisector;
              if (sameLevel && bisector < sMaxSame) sMaxSame = bisector;

              // Additional hard clearance around other track's road corridor (12.0m from its centerline)
              const vSq = Math.max(0, dSq - u * u);
              const rClear = 12.0;
              if (vSq < rClear * rClear) {
                const clearDist = u - Math.sqrt(rClear * rClear - vSq);
                if (clearDist < sMaxAny) sMaxAny = clearDist;
                if (sameLevel && clearDist < sMaxSame) sMaxSame = clearDist;
              }
            }
          }
        }

        const dMaxSame = Math.max(0.25, Math.min(35.0, sMaxSame - barrierOffset));
        const dMaxEmbank = Math.max(0.25, Math.min(35.0, sMaxAny - barrierOffset));
        if (side === -1) {
          rawMaxSameLevelL[idx] = dMaxSame;
          rawMaxEmbankL[idx] = dMaxEmbank;
          minNearbyYL[idx] = minOtherY;
        } else {
          rawMaxSameLevelR[idx] = dMaxSame;
          rawMaxEmbankR[idx] = dMaxEmbank;
          minNearbyYR[idx] = minOtherY;
        }
      }
    };

    const marginSamples = collisionOverlapSamples + 8;
    for (let i = -marginSamples; i < chunkSampleCount + marginSamples; i++) {
      const idx = ((startIndex + i) % totalSamples + totalSamples) % totalSamples;
      calcSampleBounds(idx);
    }

    const smoothMaxSameL = new Float32Array(totalSamples).fill(35.0);
    const smoothMaxSameR = new Float32Array(totalSamples).fill(35.0);
    const smoothMaxEmbankL = new Float32Array(totalSamples).fill(35.0);
    const smoothMaxEmbankR = new Float32Array(totalSamples).fill(35.0);
    const smoothMargin = collisionOverlapSamples + 4;
    for (let i = -smoothMargin; i < chunkSampleCount + smoothMargin; i++) {
      const idx = ((startIndex + i) % totalSamples + totalSamples) % totalSamples;
      let sumSL = 0;
      let sumSR = 0;
      let sumL = 0;
      let sumR = 0;
      for (let w = -2; w <= 2; w++) {
        const wIdx = ((idx + w) % totalSamples + totalSamples) % totalSamples;
        sumSL += rawMaxSameLevelL[wIdx];
        sumSR += rawMaxSameLevelR[wIdx];
        sumL += rawMaxEmbankL[wIdx];
        sumR += rawMaxEmbankR[wIdx];
      }
      smoothMaxSameL[idx] = sumSL / 5;
      smoothMaxSameR[idx] = sumSR / 5;
      smoothMaxEmbankL[idx] = sumL / 5;
      smoothMaxEmbankR[idx] = sumR / 5;
    }

    const m0 = new THREE.Vector3();
    const m1 = new THREE.Vector3();
    const pCenter = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const hRight = new THREE.Vector3();
    const n = new THREE.Vector3();
    const b = new THREE.Vector3();
    const vUp = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < chunkSampleCount; i++) {
      const idxPrev = ((startIndex + i - 1) % totalSamples + totalSamples) % totalSamples;
      const idx0 = ((startIndex + i) % totalSamples + totalSamples) % totalSamples;
      const idx1 = ((startIndex + i + 1) % totalSamples + totalSamples) % totalSamples;
      const idxNext = ((startIndex + i + 2) % totalSamples + totalSamples) % totalSamples;

      const spPrev = samples[idxPrev];
      const sp0 = samples[idx0];
      const sp1 = samples[idx1];
      const spNext = samples[idxNext];

      const p0 = spPrev.position;
      const p1 = sp0.position;
      const p2 = sp1.position;
      const p3 = spNext.position;

      // Hermite tangents between p1 and p2 (Catmull-Rom form)
      m0.subVectors(p2, p0).multiplyScalar(0.5);
      m1.subVectors(p3, p1).multiplyScalar(0.5);

      const mBank0 = 0.5 * (sp1.bankingRad - spPrev.bankingRad);
      const mBank1 = 0.5 * (spNext.bankingRad - sp0.bankingRad);
      const mWidth0 = 0.5 * (sp1.trackWidth - spPrev.trackWidth);
      const mWidth1 = 0.5 * (spNext.trackWidth - sp0.trackWidth);

      const embL0 = smoothMaxEmbankL[idx0];
      const embL1 = smoothMaxEmbankL[idx1];
      const mEmbL0 = 0.5 * (embL1 - smoothMaxEmbankL[idxPrev]);
      const mEmbL1 = 0.5 * (smoothMaxEmbankL[idxNext] - embL0);

      const embR0 = smoothMaxEmbankR[idx0];
      const embR1 = smoothMaxEmbankR[idx1];
      const mEmbR0 = 0.5 * (embR1 - smoothMaxEmbankR[idxPrev]);
      const mEmbR1 = 0.5 * (smoothMaxEmbankR[idxNext] - embR0);

      const floorYL = Math.min(minNearbyYL[idx0], minNearbyYL[idx1]);
      const floorYR = Math.min(minNearbyYR[idx0], minNearbyYR[idx1]);

      const hasKerbL = hasSideKerbAt(idx0, 'left') || hasSideKerbAt(idx1, 'left');
      const hasKerbR = hasSideKerbAt(idx0, 'right') || hasSideKerbAt(idx1, 'right');
      const subSteps = getAdaptiveSubSteps(samples, idxPrev, idx0, idx1, totalCircuitLen, hasKerbL || hasKerbR);

      // Interpolate sub-steps (only 1 step on last sample to close the chunk)
      const stepsForSample = (i === chunkSampleCount - 1) ? 1 : subSteps;

      for (let s = 0; s < stepsForSample; s++) {
        const t = s / subSteps;
        const t2 = t * t;
        const t3 = t2 * t;

        // Hermite basis functions
        const h00 = 2 * t3 - 3 * t2 + 1;
        const h10 = t3 - 2 * t2 + t;
        const h01 = -2 * t3 + 3 * t2;
        const h11 = t3 - t2;

        pCenter
          .set(0, 0, 0)
          .addScaledVector(p1, h00)
          .addScaledVector(m0, h10)
          .addScaledVector(p2, h01)
          .addScaledVector(m1, h11);

        // Exact analytical 1st derivative of cubic spline (C1 continuous tangent)
        const dh00 = 6 * t2 - 6 * t;
        const dh10 = 3 * t2 - 4 * t + 1;
        const dh01 = -6 * t2 + 6 * t;
        const dh11 = 3 * t2 - 2 * t;

        tangent
          .set(0, 0, 0)
          .addScaledVector(p1, dh00)
          .addScaledVector(m0, dh10)
          .addScaledVector(p2, dh01)
          .addScaledVector(m1, dh11)
          .normalize();

        const nextDist =
          idx1 === 0 ? totalCircuitLen + sp0.position.distanceTo(sp1.position) : sp1.distance;
        const dist = THREE.MathUtils.lerp(sp0.distance, nextDist, t);
        const rawBankingRad = Math.max(
          0,
          sp0.bankingRad * h00 + mBank0 * h10 + sp1.bankingRad * h01 + mBank1 * h11
        );
        const bankingRad =
          config.id === 'nordschleife' || config.id === '24h'
            ? Math.min(rawBankingRad, 0.38)
            : rawBankingRad;
        const trackWidth = sp0.trackWidth * h00 + mWidth0 * h10 + sp1.trackWidth * h01 + mWidth1 * h11;

        // Analytical horizontal right & surface frame directly from spline derivative
        hRight.set(tangent.z, 0, -tangent.x).normalize();
        n.crossVectors(tangent, hRight).normalize();
        if (bankingRad > 1e-5) {
          const avgTurn = THREE.MathUtils.lerp(sp0.turnRate, sp1.turnRate, t);
          const bankSign = avgTurn > 0.001 ? 1 : -1;
          n.applyAxisAngle(tangent, bankSign * bankingRad);
        }
        b.crossVectors(n, tangent).normalize();
        const isKarussell =
          Math.abs(bankingRad) > 0.35 &&
          (!config.id || config.id === 'nordschleife' || config.id === '24h'); // Concrete Karussell bowl (Eifel only)

        const halfW = trackWidth / 2;
        const lineW = hasExplicitKerbs ? 0.22 : 0.20; // Crisp painted white boundary line
        const baseKerbW = 1.25; // 1.25m FIA kerb
        const barrierH = 1.15; // 1.15m Armco steel barrier

        const hasSurveyedPit = Boolean(features?.pitLane?.roadwayPoints?.length);
        const pitMeshSideEarly: 'left' | 'right' = features?.pitLane
          ? features.pitLane.side === 'right'
            ? 'left'
            : 'right'
          : 'right';
        const inPitOpenEdgeEarly = Boolean(
          features?.pitLane?.openEdgeRanges?.some((r) =>
            isDistanceInWrappedRange(dist, r.startM, r.endM, totalCircuitLen)
          )
        );
        const kerbWL = hasSurveyedPit && inPitOpenEdgeEarly && pitMeshSideEarly === 'left' && !hasKerbL ? 0.12 : baseKerbW;
        const kerbWR = hasSurveyedPit && inPitOpenEdgeEarly && pitMeshSideEarly === 'right' && !hasKerbR ? 0.12 : baseKerbW;

        // Subtle chamfered 3D kerb relief (3.6 cm on explicit FIA kerbs, 1.8 cm on heuristic kerbs; flush on straights)
        const kerbHL = hasKerbL ? (hasExplicitKerbs ? 0.036 : 0.018) : 0.0;
        const kerbHR = hasKerbR ? (hasExplicitKerbs ? 0.036 : 0.018) : 0.0;

        // Visual Cross-Section Positions
        const pRoadLeft = pCenter.clone().addScaledVector(b, -halfW);
        const pRoadRight = pCenter.clone().addScaledVector(b, halfW);

        // White boundary lines (20cm width at edges of tarmac)
        const pWhiteLineInnerLeft = pCenter.clone().addScaledVector(b, -(halfW - lineW));
        const pRoadEdgeLeft = pCenter.clone().addScaledVector(b, -(halfW - lineW - 0.02));
        const pRoadEdgeRight = pCenter.clone().addScaledVector(b, halfW - lineW - 0.02);
        const pWhiteLineInnerRight = pCenter.clone().addScaledVector(b, halfW - lineW);

        // Continuous road lanes with subtle rubbered racing groove (no dashed lines!)
        const pRoadGrooveLeft = pCenter.clone().addScaledVector(b, -halfW * 0.46);
        const pRoadCenterLeft = pCenter.clone().addScaledVector(b, -halfW * 0.12);
        const pRoadCenterRight = pCenter.clone().addScaledVector(b, halfW * 0.12);
        const pRoadGrooveRight = pCenter.clone().addScaledVector(b, halfW * 0.46);

        // Kerbs (independent left/right vertical relief)
        const pKerbInnerLeft = pRoadLeft.clone().addScaledVector(n, kerbHL * 0.2);
        const pKerbOuterLeft = pRoadLeft.clone().addScaledVector(b, -kerbWL).addScaledVector(n, kerbHL);
        const pKerbInnerRight = pRoadRight.clone().addScaledVector(n, kerbHR * 0.2);
        const pKerbOuterRight = pRoadRight.clone().addScaledVector(b, kerbWR).addScaledVector(n, kerbHR);

        // Variable Per-Side Runoff Width (interpolated cleanly between idx0 and idx1, bounded by same-level Voronoi)
        const bypassBlendFor = (dCheck: number, side: 'left' | 'right'): number => {
          const ranges = features?.pitLane?.barrierBypassRanges;
          if (!ranges || pitMeshSideEarly !== side) return 0;
          let best = 0;
          for (const r of ranges) {
            if (isDistanceInWrappedRange(dCheck, r.startM, r.endM, totalCircuitLen)) return 1;
            const dStart = ((r.startM - dCheck) % totalCircuitLen + totalCircuitLen) % totalCircuitLen;
            const dEnd = ((dCheck - r.endM) % totalCircuitLen + totalCircuitLen) % totalCircuitLen;
            const dEdge = Math.min(dStart, dEnd);
            if (dEdge < 12) {
              best = Math.max(best, 0.5 * (1 + Math.cos((Math.PI * dEdge) / 12)));
            }
          }
          return best;
        };
        const bypassBlendL = bypassBlendFor(dist, 'left');
        const bypassBlendR = bypassBlendFor(dist, 'right');

        // Collapse pit-side verge strictly INSIDE barrierBypassRanges (never pull active Armco inward!)
        const vergeShrinkFor = (dCheck: number, side: 'left' | 'right'): number => {
          const ranges = features?.pitLane?.barrierBypassRanges;
          if (!ranges || pitMeshSideEarly !== side) return 0;
          let best = 0;
          for (const r of ranges) {
            if (!isDistanceInWrappedRange(dCheck, r.startM, r.endM, totalCircuitLen)) continue;
            const dIntoStart = ((dCheck - r.startM) % totalCircuitLen + totalCircuitLen) % totalCircuitLen;
            const dBeforeEnd = ((r.endM - dCheck) % totalCircuitLen + totalCircuitLen) % totalCircuitLen;
            const edgeDist = Math.min(dIntoStart, dBeforeEnd);
            const shrink = edgeDist >= 20 ? 1 : 0.5 * (1 - Math.cos((Math.PI * edgeDist) / 20));
            if (shrink > best) best = shrink;
          }
          return best;
        };
        const vergeShrinkL = vergeShrinkFor(dist, 'left');
        const vergeShrinkR = vergeShrinkFor(dist, 'right');

        const rawVergeL = THREE.MathUtils.lerp(
          getSampleVerge(idx0, 'left', smoothMaxSameL[idx0]),
          getSampleVerge(idx1, 'left', smoothMaxSameL[idx1]),
          t
        );
        const rawVergeR = THREE.MathUtils.lerp(
          getSampleVerge(idx0, 'right', smoothMaxSameR[idx0]),
          getSampleVerge(idx1, 'right', smoothMaxSameR[idx1]),
          t
        );
        const vergeWidthL =
          hasSurveyedPit && vergeShrinkL > 0
            ? THREE.MathUtils.lerp(
                rawVergeL,
                inPitOpenEdgeEarly && pitMeshSideEarly === 'left' ? 0.05 : 0.25,
                vergeShrinkL
              )
            : rawVergeL;
        const vergeWidthR =
          hasSurveyedPit && vergeShrinkR > 0
            ? THREE.MathUtils.lerp(
                rawVergeR,
                inPitOpenEdgeEarly && pitMeshSideEarly === 'right' ? 0.05 : 0.25,
                vergeShrinkR
              )
            : rawVergeR;
        const isDaytonaOval = isDaytonaOvalDist(dist);
        const surfCodeL: RunoffSurfaceCode = isDaytonaOval
          ? 4
          : hasSurveyedPit && inPitOpenEdgeEarly && pitMeshSideEarly === 'left'
            ? 2
            : isGravelRunoff(config, dist, true)
              ? 1
              : (features?.leftSurface?.[idx0] ?? (features?.defaultRunoffSurface ?? 0));
        const surfCodeR: RunoffSurfaceCode = isDaytonaOval
          ? 2
          : hasSurveyedPit && inPitOpenEdgeEarly && pitMeshSideEarly === 'right'
            ? 2
            : isGravelRunoff(config, dist, false)
              ? 1
              : (features?.rightSurface?.[idx0] ?? (features?.defaultRunoffSurface ?? 0));

        // Extend verges horizontally along hRight from kerb edge so banked turns never shoot verges into the sky
        const pGrassNearLeft = pKerbOuterLeft.clone().addScaledVector(hRight, -0.05);
        const pGrassFarLeft = pKerbOuterLeft.clone().addScaledVector(hRight, -vergeWidthL);
        const pGrassNearRight = pKerbOuterRight.clone().addScaledVector(hRight, 0.05);
        const pGrassFarRight = pKerbOuterRight.clone().addScaledVector(hRight, vergeWidthR);

        // Continuous safety barriers (suppressed inside pit hairpin bypass ranges so pit-exit decks connect smoothly)
        const inPitBarrierBypass = Boolean(
          features?.pitLane?.barrierBypassRanges?.some((r) =>
            isDistanceInWrappedRange(dist, r.startM, r.endM, totalCircuitLen)
          )
        );
        const hasBarrierL = !(inPitBarrierBypass && pitMeshSideEarly === 'left');
        const hasBarrierR = !(inPitBarrierBypass && pitMeshSideEarly === 'right');

        const barrierHL = isDaytonaOval ? 1.55 : hasBarrierL ? barrierH : 0.0;
        const pBarrierLowerLeft = pGrassFarLeft.clone().addScaledVector(vUp, hasBarrierL ? 0.25 : 0.0);
        const pBarrierMidLeft = pGrassFarLeft.clone().addScaledVector(vUp, hasBarrierL ? 0.65 : 0.0).addScaledVector(hRight, hasBarrierL ? -0.06 : 0.0);
        const pBarrierTopLeft = pGrassFarLeft.clone().addScaledVector(vUp, barrierHL);
        const pBarrierOuterBaseLeft = pGrassFarLeft.clone().addScaledVector(hRight, hasBarrierL ? -0.22 : 0.0);

        const barrierHR = hasBarrierR ? barrierH : 0.0;
        const pBarrierLowerRight = pGrassFarRight.clone().addScaledVector(vUp, hasBarrierR ? 0.25 : 0.0);
        const pBarrierMidRight = pGrassFarRight.clone().addScaledVector(vUp, hasBarrierR ? 0.65 : 0.0).addScaledVector(hRight, hasBarrierR ? 0.06 : 0.0);
        const pBarrierTopRight = pGrassFarRight.clone().addScaledVector(vUp, barrierHR);
        const pBarrierOuterBaseRight = pGrassFarRight.clone().addScaledVector(hRight, hasBarrierR ? 0.22 : 0.0);

        // Outward-sloping embankments welded directly into the sculpted terrain height.
        // When a surveyed pit roadway runs beside the track, collapse the pit-side embankment
        // reach to zero inside barrierBypassRanges so Main_Track_Mesh never bridges over lower pit curves.
        const dMaxL = Math.max(
          0.25,
          Math.min(28.0, embL0 * h00 + mEmbL0 * h10 + embL1 * h01 + mEmbL1 * h11)
        );
        const dMaxR = Math.max(
          0.25,
          Math.min(28.0, embR0 * h00 + mEmbR0 * h10 + embR1 * h01 + mEmbR1 * h11)
        );
        const scaleL = (dMaxL / 35.0) * (hasSurveyedPit ? 1.0 - bypassBlendL : 1.0);
        const scaleR = (dMaxR / 35.0) * (hasSurveyedPit ? 1.0 - bypassBlendR : 1.0);

        const pEmbankOuterLeft = pGrassFarLeft.clone().addScaledVector(hRight, -35.0 * scaleL);
        const terrainOuterY_L = sampleGround(pEmbankOuterLeft.x, pEmbankOuterLeft.z, pGrassFarLeft.y - 0.35);
        const slopedOuterY_L = Math.min(terrainOuterY_L, floorYL - 0.80);
        pEmbankOuterLeft.y = hasSurveyedPit
          ? THREE.MathUtils.lerp(slopedOuterY_L, pGrassFarLeft.y - 0.35, bypassBlendL)
          : THREE.MathUtils.lerp(slopedOuterY_L, pGrassFarLeft.y - 0.06, bypassBlendL);

        const pEmbankMidLeft = pGrassFarLeft.clone().addScaledVector(hRight, -14.0 * scaleL);
        pEmbankMidLeft.y = hasSurveyedPit
          ? THREE.MathUtils.lerp(THREE.MathUtils.lerp(pGrassFarLeft.y, pEmbankOuterLeft.y, 0.65), pGrassFarLeft.y - 0.24, bypassBlendL)
          : THREE.MathUtils.lerp(THREE.MathUtils.lerp(pGrassFarLeft.y, pEmbankOuterLeft.y, 0.65), pGrassFarLeft.y - 0.04, bypassBlendL);
        const pEmbankNearLeft = pGrassFarLeft.clone().addScaledVector(hRight, -4.0 * scaleL);
        pEmbankNearLeft.y = hasSurveyedPit
          ? THREE.MathUtils.lerp(THREE.MathUtils.lerp(pGrassFarLeft.y, pEmbankOuterLeft.y, 0.30), pGrassFarLeft.y - 0.12, bypassBlendL)
          : THREE.MathUtils.lerp(THREE.MathUtils.lerp(pGrassFarLeft.y, pEmbankOuterLeft.y, 0.30), pGrassFarLeft.y - 0.02, bypassBlendL);

        const pEmbankOuterRight = pGrassFarRight.clone().addScaledVector(hRight, 35.0 * scaleR);
        const terrainOuterY_R = sampleGround(pEmbankOuterRight.x, pEmbankOuterRight.z, pGrassFarRight.y - 0.35);
        const slopedOuterY_R = Math.min(terrainOuterY_R, floorYR - 0.80);
        pEmbankOuterRight.y = hasSurveyedPit
          ? THREE.MathUtils.lerp(slopedOuterY_R, pGrassFarRight.y - 0.35, bypassBlendR)
          : THREE.MathUtils.lerp(slopedOuterY_R, pGrassFarRight.y - 0.06, bypassBlendR);

        const pEmbankMidRight = pGrassFarRight.clone().addScaledVector(hRight, 14.0 * scaleR);
        pEmbankMidRight.y = hasSurveyedPit
          ? THREE.MathUtils.lerp(THREE.MathUtils.lerp(pGrassFarRight.y, pEmbankOuterRight.y, 0.65), pGrassFarRight.y - 0.24, bypassBlendR)
          : THREE.MathUtils.lerp(THREE.MathUtils.lerp(pGrassFarRight.y, pEmbankOuterRight.y, 0.65), pGrassFarRight.y - 0.04, bypassBlendR);
        const pEmbankNearRight = pGrassFarRight.clone().addScaledVector(hRight, 4.0 * scaleR);
        pEmbankNearRight.y = hasSurveyedPit
          ? THREE.MathUtils.lerp(THREE.MathUtils.lerp(pGrassFarRight.y, pEmbankOuterRight.y, 0.30), pGrassFarRight.y - 0.12, bypassBlendR)
          : THREE.MathUtils.lerp(THREE.MathUtils.lerp(pGrassFarRight.y, pEmbankOuterRight.y, 0.30), pGrassFarRight.y - 0.02, bypassBlendR);

        // Authentic FIA Start/Finish line transverse stripe at grid origin
        const isStartFinishLine = dist < 0.80 || dist > (samples[totalSamples - 1].distance - 0.80);

        // Staggered 2x2 FIA Starting Grid Boxes (P1 to P24 behind Start/Finish line)
        let isGridLineLeft = false;
        let isGridLineRight = false;
        let isPoleMarker = false;

        const distBehindSF = totalCircuitLen - dist;
        if (distBehindSF >= 5.5 && distBehindSF <= 200.0) {
          const gridSlotIdx = Math.floor((distBehindSF - 5.5) / 8.0);
          const slotDist = (distBehindSF - 5.5) % 8.0;
          if (gridSlotIdx < 24 && slotDist < 0.90) {
            if (gridSlotIdx % 2 === 0) {
              isGridLineLeft = true;
              if (gridSlotIdx === 0) isPoleMarker = true;
            } else {
              isGridLineRight = true;
            }
          }
        }

        // Sector Split Timing Lines (honor real FIA/WEC/IMSA sectorFractions when available)
        const sectorSplits =
          config.sectorFractions && config.sectorFractions.length >= 3
            ? config.sectorFractions.slice(1, -1)
            : [1 / 3, 2 / 3];
        const isSectorLine = sectorSplits.some(
          (frac) => Math.abs(dist - totalCircuitLen * frac) < 0.50
        );

        // Pit Exit Blend Line & Pit Entry Chevrons honor explicit pitLane side when configured
        const hasSurveyedPitRoadway = Boolean(features?.pitLane?.roadwayPoints?.length);
        const pitMeshSide = pitMeshSideEarly;
        const isPitExitBlend = hasSurveyedPitRoadway
          ? false
          : features?.pitLane
            ? isDistanceInWrappedRange(
                dist,
                features.pitLane.wallEndM,
                features.pitLane.exitEndM,
                totalCircuitLen
              )
            : dist >= 0.0 && dist <= 160.0;

        const isPitEntry = hasSurveyedPitRoadway
          ? false
          : features?.pitLane
            ? isDistanceInWrappedRange(
                dist,
                features.pitLane.entryStartM,
                features.pitLane.wallStartM,
                totalCircuitLen
              )
            : dist > totalCircuitLen - 180.0;
        const isChevronBar = isPitEntry && (((dist % 3.0) + 3.0) % 3.0) < 0.50;

        // Concrete patches and Karussell concrete slab seams
        const isConcretePatch = isConcretePatchZone(config, dist);
        const isKarussellSeam = isKarussell && ((dist % 4.0 + 4.0) % 4.0) < 0.20;
        const isConcreteSeam = isConcretePatch && ((dist % 4.0 + 4.0) % 4.0) < 0.18;

        // Grounded matte paint & asphalt albedos (zero bloom bleed on dry road)
        const cPaintMatte = [0.62, 0.64, 0.66];

        // Base Road Color
        let cRoad = (isStartFinishLine || isSectorLine)
          ? cPaintMatte
          : isKarussell
          ? (isKarussellSeam ? [0.18, 0.18, 0.17] : [0.42, 0.42, 0.40])
          : isConcretePatch
          ? (isConcreteSeam ? [0.17, 0.17, 0.17] : [0.38, 0.38, 0.36])
          : [0.10, 0.10, 0.11]; // Grounded dark weathered asphalt

        let cGroove = (isStartFinishLine || isSectorLine)
          ? cPaintMatte
          : isKarussell
          ? [0.39, 0.39, 0.37]
          : isConcretePatch
          ? [0.34, 0.34, 0.32]
          : [0.075, 0.075, 0.085]; // Dark rubbered racing line

        // Procedural Fan Graffiti Markings on Asphalt
        const cGraffitiCenter = getGraffitiColor(config, dist, 0.0);
        const cGraffitiLeft = getGraffitiColor(config, dist, -0.5);
        const cGraffitiRight = getGraffitiColor(config, dist, 0.5);

        let cRoadCenter = isSectorLine ? cPaintMatte : (cGraffitiCenter ?? cRoad);
        let cGrooveLeft = isSectorLine ? cPaintMatte : (cGraffitiLeft ?? cGroove);
        let cGrooveRight = isSectorLine ? cPaintMatte : (cGraffitiRight ?? cGroove);
        let cRoadLeft = isSectorLine ? cPaintMatte : (cGraffitiLeft ? [0.24, 0.24, 0.26] : cRoad);
        let cRoadRight = isSectorLine ? cPaintMatte : (cGraffitiRight ? [0.24, 0.24, 0.26] : cRoad);

        // Apply crisp starting grid slot markers strictly within the groove band (prevents horizontal lane smears)
        if (isGridLineLeft) {
          cGrooveLeft = isPoleMarker ? [0.72, 0.58, 0.10] : cPaintMatte;
        }
        if (isGridLineRight) {
          cGrooveRight = cPaintMatte;
        }

        // Apply Pit Exit Blend Line (solid matte white line along pit-side asphalt edge)
        const cRoadEdgeL = isPitExitBlend && pitMeshSide === 'left' ? cPaintMatte : cRoadLeft;
        const cRoadEdgeR = isPitExitBlend && pitMeshSide === 'right' ? cPaintMatte : cRoadRight;

        const inPitOpenEdge = Boolean(
          features?.pitLane?.openEdgeRanges?.some((r) =>
            isDistanceInWrappedRange(dist, r.startM, r.endM, totalCircuitLen)
          )
        );
        const cWhiteLine = hasExplicitKerbs ? [0.76, 0.78, 0.80] : cPaintMatte; // Matte weathered white track boundary line
        const cWhiteLineL = inPitOpenEdge && pitMeshSide === 'left' ? cRoadLeft : cWhiteLine;
        const cWhiteLineR = inPitOpenEdge && pitMeshSide === 'right' ? cRoadRight : cWhiteLine;

        // Verges & Embankments: Biome-aware turf / sand / urban runoff palettes
        const cGravelNear = [0.44, 0.40, 0.32]; // Coarse quarry gravel
        const cGravelFar = [0.36, 0.32, 0.26];  // Deep gravel trap
        let cGrassNear = [0.11, 0.19, 0.09];
        let cGrassFar = [0.08, 0.15, 0.07];
        let embBase = [0.09, 0.16, 0.07];
        let embMidBase = [0.08, 0.14, 0.06];
        let embOuterBase = [0.07, 0.13, 0.06];

        if (config.biome === 'pine_us') {
          cGrassNear = [0.13, 0.20, 0.09];
          cGrassFar = [0.10, 0.16, 0.07];
          embBase = [0.11, 0.17, 0.08];
          embMidBase = [0.09, 0.15, 0.07];
          embOuterBase = [0.08, 0.14, 0.06];
        } else if (config.biome === 'california_hills') {
          cGrassNear = [0.38, 0.33, 0.17];
          cGrassFar = [0.34, 0.29, 0.15];
          embBase = [0.36, 0.31, 0.16];
          embMidBase = [0.32, 0.27, 0.14];
          embOuterBase = [0.28, 0.24, 0.13];
        } else if (config.biome === 'airfield_flat') {
          cGrassNear = [0.15, 0.24, 0.10];
          cGrassFar = [0.13, 0.21, 0.09];
          embBase = [0.14, 0.22, 0.09];
          embMidBase = [0.12, 0.19, 0.08];
          embOuterBase = [0.11, 0.17, 0.08];
        } else if (config.biome === 'tarmac_runoff_modern') {
          if (config.id === 'paul_ricard') {
            // Paul Ricard signature blue/red high-friction asphalt runoff stripes
            const stripeBand = Math.floor(dist / 8.0) % 2 === 0;
            cGrassNear = stripeBand ? [0.14, 0.27, 0.54] : [0.54, 0.15, 0.15];
            cGrassFar = stripeBand ? [0.10, 0.20, 0.44] : [0.44, 0.12, 0.12];
          } else {
            cGrassNear = [0.16, 0.17, 0.19];
            cGrassFar = [0.14, 0.15, 0.17];
          }
          embBase = [0.17, 0.22, 0.11];
          embMidBase = [0.15, 0.19, 0.10];
          embOuterBase = [0.14, 0.17, 0.09];
        } else if (config.biome === 'eucalyptus_au') {
          cGrassNear = [0.24, 0.26, 0.14];
          cGrassFar = [0.21, 0.22, 0.12];
          embBase = [0.22, 0.23, 0.13];
          embMidBase = [0.20, 0.20, 0.12];
          embOuterBase = [0.18, 0.18, 0.11];
        } else if (config.biome === 'desert_middle_east') {
          cGrassNear = [0.52, 0.44, 0.32];
          cGrassFar = [0.48, 0.40, 0.29];
          embBase = [0.54, 0.46, 0.34];
          embMidBase = [0.49, 0.41, 0.30];
          embOuterBase = [0.46, 0.39, 0.29];
        } else if (config.biome === 'harbor_street') {
          cGrassNear = [0.28, 0.28, 0.30];
          cGrassFar = [0.24, 0.24, 0.26];
          embBase = [0.25, 0.25, 0.27];
          embMidBase = [0.22, 0.22, 0.24];
          embOuterBase = [0.20, 0.20, 0.22];
        } else if (config.biome === 'urban_street') {
          cGrassNear = [0.22, 0.22, 0.24];
          cGrassFar = [0.18, 0.18, 0.20];
          embBase = [0.19, 0.19, 0.21];
          embMidBase = [0.17, 0.17, 0.19];
          embOuterBase = [0.15, 0.15, 0.17];
        }

        const getRunoffColors = (code: RunoffSurfaceCode): { near: number[]; far: number[] } => {
          switch (code) {
            case 1:
              return { near: cGravelNear, far: cGravelFar };
            case 2:
              return { near: [0.15, 0.16, 0.18], far: [0.13, 0.14, 0.16] }; // Tarmac runoff
            case 3:
              return { near: [0.52, 0.44, 0.32], far: [0.48, 0.40, 0.29] }; // Desert sand / dry chaparral
            case 4:
              return { near: [0.29, 0.29, 0.31], far: [0.25, 0.25, 0.27] }; // Concrete apron
            case 5: {
              const band = Math.floor(dist / 8.0) % 2 === 0;
              return {
                near: band ? [0.14, 0.27, 0.54] : [0.54, 0.15, 0.15],
                far: band ? [0.10, 0.20, 0.44] : [0.44, 0.12, 0.12],
              };
            }
            case 6:
              return { near: [0.06, 0.45, 0.52], far: [0.04, 0.36, 0.44] }; // Yas Marina turquoise
            case 7: {
              const band3 = Math.floor(dist / 7.0) % 3;
              const col =
                band3 === 0 ? [0.12, 0.12, 0.13] : band3 === 1 ? [0.68, 0.54, 0.12] : [0.58, 0.14, 0.14];
              return { near: col, far: col };
            }
            default:
              return { near: cGrassNear, far: cGrassFar };
          }
        };

        const roL = getRunoffColors(surfCodeL);
        const roR = getRunoffColors(surfCodeR);
        const cVergeNearL = isChevronBar && pitMeshSide === 'left' ? cPaintMatte : roL.near;
        const cVergeFarL = isChevronBar && pitMeshSide === 'left' ? cPaintMatte : roL.far;
        const cVergeNearR = isChevronBar && pitMeshSide === 'right' ? cPaintMatte : roR.near;
        const cVergeFarR = isChevronBar && pitMeshSide === 'right' ? cPaintMatte : roR.far;

        const cKerbNeutral = [0.72, 0.72, 0.72]; // Neutral matte tint; detailMap carries exact circuit kerb palette
        const cKerbL = hasKerbL ? cKerbNeutral : cVergeNearL;
        const cKerbR = hasKerbR ? cKerbNeutral : cVergeNearR;

        const inSpecialKerb =
          Boolean(features?.kerbPalette.specialZones?.some((z) => dist >= z.startM && dist <= z.endM));

        const uKerbLeft = hasKerbL ? (inSpecialKerb ? 0.238 : 0.26) : 0.22;
        const uKerbInnerLeft = hasKerbL ? (inSpecialKerb ? 0.251 : 0.29) : 0.23;
        const uKerbInnerRight = hasKerbR ? (inSpecialKerb ? 0.749 : 0.71) : 0.77;
        const uKerbRight = hasKerbR ? (inSpecialKerb ? 0.762 : 0.74) : 0.78;

        // 3-Tier Barriers: Weathered Galvanized Armco, Monaco red/white street rails, or Bathurst concrete mountain walls
        const isMonacoWall = config.biome === 'harbor_street';
        const isMonacoRed = isMonacoWall && Math.floor(dist / 6.0) % 2 === 0;
        const isBathurstWall = config.id === 'bathurst' && pCenter.y > 760;
        const cBarrierTop = isDaytonaOval
          ? [0.76, 0.76, 0.78]
          : isMonacoWall
            ? (isMonacoRed ? [0.64, 0.14, 0.14] : [0.68, 0.68, 0.68])
            : isBathurstWall
              ? [0.52, 0.50, 0.46]
              : [0.34, 0.37, 0.40];
        const cBarrierMid = isDaytonaOval
          ? [0.66, 0.66, 0.68]
          : isMonacoWall
            ? [0.50, 0.50, 0.52]
            : isBathurstWall
              ? [0.42, 0.40, 0.37]
              : [0.20, 0.22, 0.25];
        const cBarrierLower = isDaytonaOval
          ? [0.62, 0.62, 0.64]
          : isMonacoWall
            ? (isMonacoRed ? [0.54, 0.12, 0.12] : [0.58, 0.58, 0.58])
            : isBathurstWall
              ? [0.46, 0.44, 0.41]
              : [0.28, 0.30, 0.34];
        const cBarrierBaseColor = [0.16, 0.18, 0.20]; // Post mount base

        const cBarrierTopL = hasBarrierL ? cBarrierTop : cVergeFarL;
        const cBarrierMidL = hasBarrierL ? cBarrierMid : cVergeFarL;
        const cBarrierLowerL = hasBarrierL ? cBarrierLower : cVergeFarL;
        const cBarrierBaseColorL = hasBarrierL ? cBarrierBaseColor : cVergeFarL;

        const cBarrierTopR = isDaytonaOval
          ? [0.34, 0.37, 0.40]
          : hasBarrierR
            ? cBarrierTop
            : cVergeFarR;
        const cBarrierMidR = isDaytonaOval
          ? [0.20, 0.22, 0.25]
          : hasBarrierR
            ? cBarrierMid
            : cVergeFarR;
        const cBarrierLowerR = isDaytonaOval
          ? [0.28, 0.30, 0.34]
          : hasBarrierR
            ? cBarrierLower
            : cVergeFarR;
        const cBarrierBaseColorR = hasBarrierR ? cBarrierBaseColor : cVergeFarR;

        // Embankments matching biome colors with baked canopy-edge AO behind Armco (or flat tarmac when pit bypass suppresses barrier)
        const embAo = 0.72 + 0.14 * (0.5 + 0.5 * Math.sin(dist * 0.14));
        const embMidAo = 0.64 + 0.14 * (0.5 + 0.5 * Math.cos(dist * 0.11));
        const cEmbankNear = [embBase[0] * embAo, embBase[1] * embAo, embBase[2] * embAo];
        const cEmbankMid = [embMidBase[0] * embMidAo, embMidBase[1] * embMidAo, embMidBase[2] * embMidAo];
        const cEmbankOuter = [embOuterBase[0] * embMidAo, embOuterBase[1] * embMidAo, embOuterBase[2] * embMidAo];
        const cBypassTarmac = [0.14, 0.15, 0.17];
        const cEmbankNearL = hasBarrierL ? cEmbankNear : cBypassTarmac;
        const cEmbankMidL = hasBarrierL ? cEmbankMid : cBypassTarmac;
        const cEmbankOuterL = hasBarrierL ? cEmbankOuter : cBypassTarmac;
        const cEmbankNearR = hasBarrierR ? cEmbankNear : cBypassTarmac;
        const cEmbankMidR = hasBarrierR ? cEmbankMid : cBypassTarmac;
        const cEmbankOuterR = hasBarrierR ? cEmbankOuter : cBypassTarmac;

        // 32 Cross-Section Nodes strictly ordered Left-to-Right (-b to +b):
        const section = [
          { p: pEmbankOuterLeft, u: 0.00, c: cEmbankOuterL },
          { p: pEmbankMidLeft, u: 0.04, c: cEmbankMidL },
          { p: pEmbankNearLeft, u: 0.08, c: cEmbankNearL },
          { p: pBarrierOuterBaseLeft, u: 0.10, c: cBarrierBaseColorL },
          { p: pBarrierTopLeft, u: 0.12, c: cBarrierTopL },
          { p: pBarrierMidLeft, u: 0.14, c: cBarrierMidL },
          { p: pBarrierLowerLeft, u: 0.16, c: cBarrierLowerL },
          { p: pGrassFarLeft, u: 0.19, c: cVergeFarL },
          { p: pGrassNearLeft, u: 0.23, c: cVergeNearL },
          { p: pKerbOuterLeft, u: uKerbLeft, c: cKerbL },
          { p: pKerbInnerLeft, u: uKerbInnerLeft, c: cKerbL },
          { p: pRoadLeft, u: 0.308, c: cWhiteLineL }, // Left white line outer
          { p: pWhiteLineInnerLeft, u: 0.332, c: cWhiteLineL }, // Left white line inner
          { p: pRoadEdgeLeft, u: 0.36, c: cRoadEdgeL }, // Left asphalt edge (with pit blend line when left pit)
          { p: pRoadGrooveLeft, u: 0.42, c: cGrooveLeft }, // Left rubber racing groove / graffiti
          { p: pRoadCenterLeft, u: 0.48, c: cRoadCenter }, // Center left asphalt / graffiti
          { p: pRoadCenterRight, u: 0.52, c: cRoadCenter }, // Center right asphalt / graffiti
          { p: pRoadGrooveRight, u: 0.58, c: cGrooveRight }, // Right rubber racing groove / graffiti
          { p: pRoadEdgeRight, u: 0.64, c: cRoadEdgeR }, // Right asphalt edge (with pit blend line)
          { p: pWhiteLineInnerRight, u: 0.668, c: cWhiteLineR }, // Right white line inner
          { p: pRoadRight, u: 0.692, c: cWhiteLineR }, // Right white line outer
          { p: pKerbInnerRight, u: uKerbInnerRight, c: cKerbR },
          { p: pKerbOuterRight, u: uKerbRight, c: cKerbR },
          { p: pGrassNearRight, u: 0.77, c: cVergeNearR },
          { p: pGrassFarRight, u: 0.81, c: cVergeFarR },
          { p: pBarrierLowerRight, u: 0.84, c: cBarrierLowerR },
          { p: pBarrierMidRight, u: 0.86, c: cBarrierMidR },
          { p: pBarrierTopRight, u: 0.88, c: cBarrierTopR },
          { p: pBarrierOuterBaseRight, u: 0.90, c: cBarrierBaseColorR },
          { p: pEmbankNearRight, u: 0.92, c: cEmbankNearR },
          { p: pEmbankMidRight, u: 0.96, c: cEmbankMidR },
          { p: pEmbankOuterRight, u: 1.00, c: cEmbankOuterR },
        ];

        for (const node of section) {
          visualVerts.push(node.p.x, node.p.y, node.p.z);
          visualUvs.push(node.u, dist * 0.2);
          visualColors.push(node.c[0], node.c[1], node.c[2]);
        }

        visualSliceCount++;
      }
    }

    const vertsPerSection = 32;
    for (let i = 0; i < visualSliceCount - 1; i++) {
      const row1 = i * vertsPerSection;
      const row2 = (i + 1) * vertsPerSection;
      for (let j = 0; j < vertsPerSection - 1; j++) {
        const a = row1 + j;
        const b = row1 + j + 1;
        const c = row2 + j;
        const d = row2 + j + 1;

        visualIndices.push(a, c, b);
        visualIndices.push(b, c, d);
      }
    }

    const visualPositions = new Float32Array(visualVerts);
    const visualColorArr = new Float32Array(visualColors);
    const visualUvArr = new Float32Array(visualUvs);
    const visualIndexArr = new Uint32Array(visualIndices);

    const visualGeometry = new THREE.BufferGeometry();
    visualGeometry.setAttribute('position', new THREE.BufferAttribute(visualPositions, 3));
    visualGeometry.setAttribute('color', new THREE.BufferAttribute(visualColorArr, 3));
    visualGeometry.setAttribute('uv', new THREE.BufferAttribute(visualUvArr, 2));
    visualGeometry.setIndex(new THREE.Uint32BufferAttribute(visualIndexArr, 1));
    visualGeometry.computeVertexNormals();
    const visualNormals = visualGeometry.getAttribute('normal').array as Float32Array;
    visualGeometry.dispose();

    // --- 2. Collision Geometry Generation (Catmull-Rom Cubic Spline 1:1 Matching Visual Mesh) ---
    // Adaptive sub-steps match visual road sub-sampling float-for-float,
    // ensuring 0.000 mm vertical sagitta discrepancy between visual and physical asphalt.
    const colStartIdx = startIndex - collisionOverlapSamples;
    const colEndIdx = endIndex + collisionOverlapSamples;
    const colCount = colEndIdx - colStartIdx + 1;
    let colSliceCount = 0;

    for (let i = 0; i < colCount; i++) {
      const idxPrev = ((colStartIdx + i - 1) % totalSamples + totalSamples) % totalSamples;
      const idx0 = ((colStartIdx + i) % totalSamples + totalSamples) % totalSamples;
      const idx1 = ((colStartIdx + i + 1) % totalSamples + totalSamples) % totalSamples;
      const idxNext = ((colStartIdx + i + 2) % totalSamples + totalSamples) % totalSamples;

      const spPrev = samples[idxPrev];
      const sp0 = samples[idx0];
      const sp1 = samples[idx1];
      const spNext = samples[idxNext];

      const p0 = spPrev.position;
      const p1 = sp0.position;
      const p2 = sp1.position;
      const p3 = spNext.position;

      // Hermite tangents between p1 and p2 (Catmull-Rom form)
      m0.subVectors(p2, p0).multiplyScalar(0.5);
      m1.subVectors(p3, p1).multiplyScalar(0.5);

      const mBank0 = 0.5 * (sp1.bankingRad - spPrev.bankingRad);
      const mBank1 = 0.5 * (spNext.bankingRad - sp0.bankingRad);
      const mWidth0 = 0.5 * (sp1.trackWidth - spPrev.trackWidth);
      const mWidth1 = 0.5 * (spNext.trackWidth - sp0.trackWidth);

      const hasKerbColL = hasSideKerbAt(idx0, 'left') || hasSideKerbAt(idx1, 'left');
      const hasKerbColR = hasSideKerbAt(idx0, 'right') || hasSideKerbAt(idx1, 'right');
      const hasKerbCol = hasKerbColL || hasKerbColR;
      const colSubSteps = getAdaptiveSubSteps(samples, idxPrev, idx0, idx1, totalCircuitLen, hasKerbCol);
      const stepsForSample = (i === colCount - 1) ? 1 : colSubSteps;

      for (let s = 0; s < stepsForSample; s++) {
        const t = s / colSubSteps;
        const t2 = t * t;
        const t3 = t2 * t;

        // Hermite basis functions
        const h00 = 2 * t3 - 3 * t2 + 1;
        const h10 = t3 - 2 * t2 + t;
        const h01 = -2 * t3 + 3 * t2;
        const h11 = t3 - t2;

        pCenter
          .set(0, 0, 0)
          .addScaledVector(p1, h00)
          .addScaledVector(m0, h10)
          .addScaledVector(p2, h01)
          .addScaledVector(m1, h11);

        // Exact analytical 1st derivative of cubic spline (C1 continuous tangent)
        const dh00 = 6 * t2 - 6 * t;
        const dh10 = 3 * t2 - 4 * t + 1;
        const dh01 = -6 * t2 + 6 * t;
        const dh11 = 3 * t2 - 2 * t;

        tangent
          .set(0, 0, 0)
          .addScaledVector(p1, dh00)
          .addScaledVector(m0, dh10)
          .addScaledVector(p2, dh01)
          .addScaledVector(m1, dh11)
          .normalize();

        const rawColBank = Math.max(
          0,
          sp0.bankingRad * h00 + mBank0 * h10 + sp1.bankingRad * h01 + mBank1 * h11
        );
        const bankingRad =
          config.id === 'nordschleife' || config.id === '24h'
            ? Math.min(rawColBank, 0.38)
            : rawColBank;
        const trackWidth = sp0.trackWidth * h00 + mWidth0 * h10 + sp1.trackWidth * h01 + mWidth1 * h11;

        hRight.set(tangent.z, 0, -tangent.x).normalize();
        n.crossVectors(tangent, hRight).normalize();
        if (bankingRad > 1e-5) {
          const avgTurn = THREE.MathUtils.lerp(sp0.turnRate, sp1.turnRate, t);
          const bankSign = avgTurn > 0.001 ? 1 : -1;
          n.applyAxisAngle(tangent, bankSign * bankingRad);
        }
        b.crossVectors(n, tangent).normalize();

        const halfW = trackWidth / 2;
        const kerbW = 1.25; // 1:1 match with visual 1.25m FIA kerb

        // Dynamic variable barrier setbacks bounded by same-level Voronoi
        const hasSurveyedPitCol = Boolean(features?.pitLane?.roadwayPoints?.length);
        const colPitMeshSide: 'left' | 'right' = features?.pitLane
          ? features.pitLane.side === 'right'
            ? 'left'
            : 'right'
          : 'right';
        const nextColDist =
          idx1 === 0 ? totalCircuitLen + sp0.position.distanceTo(sp1.position) : sp1.distance;
        const colDist = THREE.MathUtils.lerp(sp0.distance, nextColDist, t);
        const inPitOpenEdgeCol = Boolean(
          features?.pitLane?.openEdgeRanges?.some((r) =>
            isDistanceInWrappedRange(colDist, r.startM, r.endM, totalCircuitLen)
          )
        );
        const bypassBlendCol = (side: 'left' | 'right'): number => {
          const ranges = features?.pitLane?.barrierBypassRanges;
          if (!ranges || colPitMeshSide !== side) return 0;
          let best = 0;
          for (const r of ranges) {
            if (isDistanceInWrappedRange(colDist, r.startM, r.endM, totalCircuitLen)) return 1;
            const dStart = ((r.startM - colDist) % totalCircuitLen + totalCircuitLen) % totalCircuitLen;
            const dEnd = ((colDist - r.endM) % totalCircuitLen + totalCircuitLen) % totalCircuitLen;
            const dEdge = Math.min(dStart, dEnd);
            if (dEdge < 12) {
              best = Math.max(best, 0.5 * (1 + Math.cos((Math.PI * dEdge) / 12)));
            }
          }
          return best;
        };
        const colBypassL = bypassBlendCol('left');
        const colBypassR = bypassBlendCol('right');

        const rawColVergeL = THREE.MathUtils.lerp(
          getSampleVerge(idx0, 'left', smoothMaxSameL[idx0]),
          getSampleVerge(idx1, 'left', smoothMaxSameL[idx1]),
          t
        );
        const rawColVergeR = THREE.MathUtils.lerp(
          getSampleVerge(idx0, 'right', smoothMaxSameR[idx0]),
          getSampleVerge(idx1, 'right', smoothMaxSameR[idx1]),
          t
        );
        const vergeWidthL =
          hasSurveyedPitCol && colBypassL > 0
            ? THREE.MathUtils.lerp(
                rawColVergeL,
                inPitOpenEdgeCol && colPitMeshSide === 'left' ? 0.05 : 0.25,
                colBypassL
              )
            : rawColVergeL;
        const vergeWidthR =
          hasSurveyedPitCol && colBypassR > 0
            ? THREE.MathUtils.lerp(
                rawColVergeR,
                inPitOpenEdgeCol && colPitMeshSide === 'right' ? 0.05 : 0.25,
                colBypassR
              )
            : rawColVergeR;

        const pRoadLeft = pCenter.clone().addScaledVector(b, -halfW);
        const pRoadGrooveLeft = pCenter.clone().addScaledVector(b, -halfW * 0.46);
        const pRoadGrooveRight = pCenter.clone().addScaledVector(b, halfW * 0.46);
        const pRoadRight = pCenter.clone().addScaledVector(b, halfW);

        // Subtle 1.8 cm ramped collision bevel on explicit FIA kerbs (flush 0.0 m on legacy tracks)
        const kerbColHL = hasExplicitKerbs && hasKerbColL ? 0.018 : 0.0;
        const kerbColHR = hasExplicitKerbs && hasKerbColR ? 0.018 : 0.0;
        const colKerbWL = hasSurveyedPitCol && inPitOpenEdgeCol && colPitMeshSide === 'left' && !hasKerbColL ? 0.12 : kerbW;
        const colKerbWR = hasSurveyedPitCol && inPitOpenEdgeCol && colPitMeshSide === 'right' && !hasKerbColR ? 0.12 : kerbW;
        const pKerbLeft = pRoadLeft.clone().addScaledVector(b, -colKerbWL).addScaledVector(n, kerbColHL);
        const pKerbRight = pRoadRight.clone().addScaledVector(b, colKerbWR).addScaledVector(n, kerbColHR);

        // Horizontal verges match visual mesh & never fold upward/downward on banked turns
        const pGrassLeft = pKerbLeft.clone().addScaledVector(hRight, -vergeWidthL);
        const pGrassRight = pKerbRight.clone().addScaledVector(hRight, vergeWidthR);

        const inPitBarrierBypassCol = Boolean(
          features?.pitLane?.barrierBypassRanges?.some((r) =>
            isDistanceInWrappedRange(colDist, r.startM, r.endM, totalCircuitLen)
          )
        );
        const hasBarrierL = !(inPitBarrierBypassCol && colPitMeshSide === 'left');
        const hasBarrierR = !(inPitBarrierBypassCol && colPitMeshSide === 'right');

        const colBarrierHL = hasBarrierL ? 4.00 : 0.0;
        const colBarrierHR = hasBarrierR ? 4.00 : 0.0;

        const barrierDepth = 0.60;
        const pBarrierTopLeft = pGrassLeft.clone().addScaledVector(vUp, colBarrierHL);
        const pBarrierBackTopLeft = pBarrierTopLeft.clone().addScaledVector(hRight, -barrierDepth);
        const pGrassBackLeft = pGrassLeft.clone().addScaledVector(hRight, -barrierDepth).addScaledVector(vUp, hasBarrierL ? -1.0 : 0.0);

        const pBarrierTopRight = pGrassRight.clone().addScaledVector(vUp, colBarrierHR);
        const pBarrierBackTopRight = pBarrierTopRight.clone().addScaledVector(hRight, barrierDepth);
        const pGrassBackRight = pGrassRight.clone().addScaledVector(hRight, barrierDepth).addScaledVector(vUp, hasBarrierR ? -1.0 : 0.0);

        // Clamp collision embankment horizontally by multi-level Voronoi and collapse beside surveyed pit lanes
        const colMaxEmbL = Math.min(25.0, smoothMaxEmbankL[idx0]) * (hasSurveyedPitCol ? 1.0 - colBypassL : 1.0);
        const colMaxEmbR = Math.min(25.0, smoothMaxEmbankR[idx0]) * (hasSurveyedPitCol ? 1.0 - colBypassR : 1.0);
        const colFloorL = Math.min(pGrassLeft.y, minNearbyYL[idx0]);
        const colFloorR = Math.min(pGrassRight.y, minNearbyYR[idx0]);

        const pEmbankOuterLeft = pGrassLeft.clone().addScaledVector(hRight, -colMaxEmbL);
        const colSlopedL = Math.min(sampleGround(pEmbankOuterLeft.x, pEmbankOuterLeft.z, pGrassLeft.y - 0.35), colFloorL - 0.80);
        pEmbankOuterLeft.y = hasSurveyedPitCol
          ? THREE.MathUtils.lerp(colSlopedL, pGrassLeft.y - 0.35, colBypassL)
          : THREE.MathUtils.lerp(colSlopedL, pGrassLeft.y - 0.06, colBypassL);
        const pEmbankOuterRight = pGrassRight.clone().addScaledVector(hRight, colMaxEmbR);
        const colSlopedR = Math.min(sampleGround(pEmbankOuterRight.x, pEmbankOuterRight.z, pGrassRight.y - 0.35), colFloorR - 0.80);
        pEmbankOuterRight.y = hasSurveyedPitCol
          ? THREE.MathUtils.lerp(colSlopedR, pGrassRight.y - 0.35, colBypassR)
          : THREE.MathUtils.lerp(colSlopedR, pGrassRight.y - 0.06, colBypassR);

        const colSection = [
          pEmbankOuterLeft,
          pGrassBackLeft,
          pBarrierBackTopLeft,
          pBarrierTopLeft,
          pGrassLeft,
          pKerbLeft,
          pRoadLeft,
          pRoadGrooveLeft,
          pCenter,
          pRoadGrooveRight,
          pRoadRight,
          pKerbRight,
          pGrassRight,
          pBarrierTopRight,
          pBarrierBackTopRight,
          pGrassBackRight,
          pEmbankOuterRight,
        ];

        for (const p of colSection) {
          colVerts.push(p.x, p.y, p.z);
        }
        colSliceCount++;
      }
    }

    const colVertsPerSection = 17;
    for (let i = 0; i < colSliceCount - 1; i++) {
      const row1 = i * colVertsPerSection;
      const row2 = (i + 1) * colVertsPerSection;
      for (let j = 0; j < colVertsPerSection - 1; j++) {
        const a = row1 + j;
        const b = row1 + j + 1;
        const c = row2 + j;
        const d = row2 + j + 1;

        colIndices.push(a, c, b);
        colIndices.push(b, c, d);
      }
    }

    return {
      visualPositions,
      visualNormals,
      visualColors: visualColorArr,
      visualUvs: visualUvArr,
      visualIndices: visualIndexArr,
      collisionVertices: new Float32Array(colVerts),
      collisionIndices: new Uint32Array(colIndices),
      startDistanceM: samples[startIndex % totalSamples].distance,
      endDistanceM: samples[endIndex % totalSamples].distance,
    };
  }
}
