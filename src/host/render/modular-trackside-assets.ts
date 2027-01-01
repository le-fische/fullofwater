import { buildBarrierStrips } from '../physics/barrier-strips';
import * as THREE from 'three';
import { usesDetailedSurface } from '../gameplay/nurburgring-ai';
import { spaPanel } from './spa-architecture';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  applyBarrierPath,
  BarrierAssetStyle,
  CircuitBarrierZone,
  CircuitFeatures,
  CircuitPitLaneConfig,
  getExplicitKerbZoneAt,
  isDistanceInWrappedRange,
} from '../../common/circuit-features';
import type { SplinePoint } from '../streaming/centerline';

export interface GarageBaySpec {
  bayNumber: number; // 1..N
  isOpen: boolean;
  spawnPos: THREE.Vector3;
  spawnYaw: number;
  bayCenterPos: THREE.Vector3;
  pitStopPos: THREE.Vector3;
  forwardDir: THREE.Vector3;
  pitExitDir: THREE.Vector3;
  frontFacePos?: THREE.Vector3;
  inwardDir?: THREE.Vector3;
  bayWidthM?: number;
  bayDepthM?: number;
}

export interface ModularOrientationAudit {
  negativeDetCount: number;
  garageBaysChecked: number;
  garageMinDot: number;
  pitWallStandsChecked: number;
  pitWallMinDot: number;
}

export interface ModularTrackPose {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  trackWidth: number;
  bankingRad?: number;
  hasSignedBanking?: boolean;
  crownHeightM?: number;
}

export interface Phase3BarrierStats {
  tecproZones: number;
  tyreWallZones: number;
  armcoZones: number;
  catchFenceZones: number;
  pitWallZones: number;
  concreteWallZones: number;
  totalZones: number;
}

export interface Phase2TrackDetailStats {
  sausageKerbCount: number;
  astroStripCount: number;
  f1GridBoxCount: number;
  secondaryGridBoxCount: number;
  drsZoneCount: number;
  drsBoardCount: number;
}

export interface ModularBuildContext {
  circuitId?: string;
  group: THREE.Group;
  rapierWorld: RAPIER.World;
  colliders: RAPIER.Collider[];
  materials: THREE.Material[];
  textures: THREE.Texture[];
  samples: SplinePoint[];
  totalLengthM: number;
  orientationAudit?: ModularOrientationAudit;
  samplePoseAtWrappedDistance: (
    samples: SplinePoint[],
    distM: number,
    totalLengthM: number
  ) => ModularTrackPose;
  makeSignMaterial: (
    key: string,
    draw: (ctx: CanvasRenderingContext2D) => void,
    fallbackHex: number
  ) => THREE.MeshBasicMaterial;
}

export interface ModularPitComplexOptions {
  hasSurveyedRoadway: boolean;
  assignedBayIndex: number;
  additionalOpenIndices?: number[];
  pitCorridorHalfWidthFallbackM?: number;
  samplePitRoadwayAtDist?: (wrappedDistM: number) => {
    position: THREE.Vector3;
    tangent: THREE.Vector3;
    rDir: THREE.Vector3;
    widthM: number;
  } | null;
}

/**
 * Deterministic garage bay assignment so a player or multiplayer peer keeps
 * a stable numbered garage bay across session restarts without collisions on solo runs.
 */
export function assignPlayerGarageIndex(
  peerId: string | undefined,
  totalBays: number,
  occupiedIndices?: Set<number>
): number {
  const count = Math.max(1, totalBays);
  if (!peerId || peerId.trim().length === 0 || peerId === 'solo' || peerId === 'host') {
    if (!occupiedIndices || !occupiedIndices.has(0)) return 0;
  }
  let hash = 2166136261;
  const src = peerId || 'solo';
  for (let i = 0; i < src.length; i++) {
    hash ^= src.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const baseIdx = Math.abs(hash) % count;
  if (!occupiedIndices) return baseIdx;
  for (let offset = 0; offset < count; offset++) {
    const candidate = (baseIdx + offset) % count;
    if (!occupiedIndices.has(candidate)) return candidate;
  }
  return baseIdx;
}

/**
 * Generates a shared 8x4 texture atlas containing numbers 01..32 on a single
 * matte MeshBasicMaterial so all 22+ pit stall decals & garage bay plaques
 * batch into 1-2 draw calls via mergeStaticGroupByMaterial.
 */
export function createNumberPlateAtlasMaterial(
  materials: THREE.Material[],
  textures: THREE.Texture[],
  highlight: boolean,
  namePrefix = 'Pit_Sign_Atlas'
): THREE.MeshBasicMaterial {
  if (typeof document === 'undefined') {
    const mat = new THREE.MeshBasicMaterial({
      color: highlight ? 0x22c55e : 0xfacc15,
      toneMapped: true,
      name: `${namePrefix}_${highlight ? 'Assigned' : 'Standard'}`,
    });
    materials.push(mat);
    return mat;
  }

  const cols = 8;
  const rows = 4;
  const cellW = 128;
  const cellH = 128;
  const canvas = document.createElement('canvas');
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = highlight ? '#14532d' : '#111827';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let idx = 0; idx < cols * rows; idx++) {
    const num = idx + 1;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x0 = col * cellW;
    const y0 = row * cellH;

    ctx.strokeStyle = highlight ? '#22c55e' : '#eab308';
    ctx.lineWidth = 6;
    ctx.strokeRect(x0 + 6, y0 + 6, cellW - 12, cellH - 12);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 70px "Arial Narrow", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num).padStart(2, '0'), x0 + cellW * 0.5, y0 + cellH * 0.54);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  textures.push(tex);

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    color: 0xdce2e8,
    toneMapped: true,
    name: `${namePrefix}_${highlight ? 'Assigned' : 'Standard'}`,
  });
  materials.push(mat);
  return mat;
}

/**
 * Returns an indexed PlaneGeometry with UVs mapped to the (num) cell in an 8x4 atlas.
 */
export function createAtlasNumberPlaneGeometry(
  num: number,
  cols = 8,
  rows = 4
): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(1, 1);
  const idx = Math.max(0, Math.min(cols * rows - 1, Math.round(num) - 1));
  const col = idx % cols;
  const row = Math.floor(idx / cols);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u0 = uv.getX(i);
    const v0 = uv.getY(i);
    uv.setXY(i, (col + u0) / cols, (rows - 1 - row + v0) / rows);
  }
  uv.needsUpdate = true;
  return geo;
}

function buildExtrudedBarrierStripGeometry(
  pts: THREE.Vector3[],
  bottomHalfWidthM: number,
  topHalfWidthM: number,
  heightM: number
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const n = pts.length;
  if (n < 2) {
    geo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    geo.setIndex([]);
    return geo;
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let accumU = 0;

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    if (i > 0) accumU += p.distanceTo(prev) * 0.25;

    fwd.subVectors(next, prev);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
    else fwd.normalize();
    right.crossVectors(fwd, up).normalize();

    const pBL = p.clone().addScaledVector(right, -bottomHalfWidthM);
    const pBR = p.clone().addScaledVector(right, bottomHalfWidthM);
    const pTR = p.clone().addScaledVector(right, topHalfWidthM);
    const pTL = p.clone().addScaledVector(right, -topHalfWidthM);

    // 4 vertices per cross section: 0=BL, 1=BR, 2=TR, 3=TL (deep -0.48m skirt eliminates sloped verge daylight gaps)
    positions.push(pBL.x, pBL.y - 0.48, pBL.z);
    positions.push(pBR.x, pBR.y - 0.48, pBR.z);
    positions.push(pTR.x, pTR.y + heightM, pTR.z);
    positions.push(pTL.x, pTL.y + heightM, pTL.z);

    uvs.push(accumU, 0, accumU, 0.25, accumU, 0.75, accumU, 1.0);
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    // Left face (0, 3)
    indices.push(a + 0, a + 3, b + 0, b + 0, a + 3, b + 3);
    // Right face (1, 2)
    indices.push(a + 1, b + 1, a + 2, b + 1, b + 2, a + 2);
    // Top face (3, 2)
    indices.push(a + 3, a + 2, b + 3, b + 3, a + 2, b + 2);
  }

  // Start cap
  indices.push(0, 1, 2, 0, 2, 3);
  // End cap
  const last = (n - 1) * 4;
  indices.push(last + 0, last + 2, last + 1, last + 0, last + 3, last + 2);

  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildCatchFenceMeshPanelGeometry(
  pts: THREE.Vector3[],
  baseHeightM: number,
  topHeightM: number
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const n = pts.length;
  if (n < 2) {
    geo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    geo.setIndex([]);
    return geo;
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let accumU = 0;

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    if (i > 0) accumU += p.distanceTo(pts[i - 1]) * 0.5;
    positions.push(p.x, p.y + baseHeightM, p.z);
    positions.push(p.x, p.y + topHeightM, p.z);
    uvs.push(accumU, 0, accumU, (topHeightM - baseHeightM) * 0.65);
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    const b = (i + 1) * 2;
    indices.push(a, a + 1, b, b, a + 1, b + 1);
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function makeWireMeshMaterial(
  materials: THREE.Material[],
  textures: THREE.Texture[]
): THREE.MeshStandardMaterial {
  if (typeof document === 'undefined') {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.72,
      metalness: 0.25,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
      envMapIntensity: 0.05,
      name: 'Modular_CatchFence_WireMesh',
    });
    materials.push(mat);
    return mat;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.92)';
  ctx.lineWidth = 2.5;
  for (let i = -64; i <= 128; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 64, 64);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + 64, 0);
    ctx.lineTo(i, 64);
    ctx.stroke();
  }
  // Continuous tension cables remain legible after mip filtering.
  ctx.fillStyle='#65717a';
  ctx.fillRect(0,0,64,3);
  ctx.fillRect(0,32,64,2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  textures.push(tex);

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    color: 0xcbd5e1,
    roughness: 0.72,
    metalness: 0.28,
    alphaTest: 0.25,
    transparent: true,
    side: THREE.DoubleSide,
    envMapIntensity: 0.05,
    name: 'Modular_CatchFence_WireMesh',
  });
  materials.push(mat);
  return mat;
}

function buildWrappedDistanceSequence(
  startM: number,
  endM: number,
  totalLengthM: number,
  stepM: number
): number[] {
  const s = ((startM % totalLengthM) + totalLengthM) % totalLengthM;
  const e = ((endM % totalLengthM) + totalLengthM) % totalLengthM;
  const span = e >= s ? e - s : totalLengthM - s + e;
  const count = Math.max(2, Math.ceil(span / Math.max(0.5, stepM)));
  const out: number[] = [];
  for (let i = 0; i <= count; i++) {
    out.push((s + (i / count) * span) % totalLengthM);
  }
  return out;
}

function buildRailStripGeometry(
  pts: THREE.Vector3[],
  centerYM: number,
  halfWidthM: number,
  heightM: number
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const n = pts.length;
  if (n < 2) {
    geo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    geo.setIndex([]);
    return geo;
  }
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const y0 = centerYM - heightM * 0.5;
  const y1 = centerYM + heightM * 0.5;
  let accumU = 0;

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    if (i > 0) accumU += p.distanceTo(prev) * 0.25;
    fwd.subVectors(next, prev);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
    else fwd.normalize();
    right.crossVectors(fwd, up).normalize();

    positions.push(
      p.x - right.x * halfWidthM, p.y + y0, p.z - right.z * halfWidthM,
      p.x + right.x * halfWidthM, p.y + y0, p.z + right.z * halfWidthM,
      p.x + right.x * halfWidthM, p.y + y1, p.z + right.z * halfWidthM,
      p.x - right.x * halfWidthM, p.y + y1, p.z - right.z * halfWidthM
    );
    uvs.push(accumU, 0, accumU, 0.25, accumU, 0.75, accumU, 1.0);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    indices.push(a + 0, a + 3, b + 0, b + 0, a + 3, b + 3);
    indices.push(a + 1, b + 1, a + 2, b + 1, b + 2, a + 2);
    indices.push(a + 3, a + 2, b + 3, b + 3, a + 2, b + 2);
    indices.push(a + 0, b + 0, a + 1, b + 0, b + 1, a + 1);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildAngledCatchFencePanelGeometry(
  pts: THREE.Vector3[],
  sidesVec: THREE.Vector3[],
  bendHeightM: number,
  topHeightM: number,
  inwardReachM: number
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const n = pts.length;
  if (n < 2) {
    geo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    geo.setIndex([]);
    return geo;
  }
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let accumU = 0;

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const s = sidesVec[i];
    if (i > 0) accumU += p.distanceTo(pts[i - 1]) * 0.5;
    positions.push(p.x, p.y + bendHeightM, p.z);
    positions.push(p.x - s.x * inwardReachM, p.y + topHeightM, p.z - s.z * inwardReachM);
    uvs.push(accumU, 0, accumU, Math.hypot(inwardReachM, topHeightM - bendHeightM) * 0.65);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    const b = (i + 1) * 2;
    indices.push(a, a + 1, b, b, a + 1, b + 1);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function lookupBarrierOffsetAtDist(
  distM: number,
  side: 'left' | 'right',
  features: CircuitFeatures,
  totalLengthM: number,
  fallbackTrackWidth: number,
  samplePos?: THREE.Vector3,
  latVec?: THREE.Vector3
): number {
  const pit = features.pitLane;
  if (
    pit?.roadwayPoints?.length &&
    side === pit.side &&
    samplePos &&
    latVec &&
    pit.barrierBypassRanges?.some((r) => isDistanceInWrappedRange(distM, r.startM, r.endM, totalLengthM))
  ) {
    let bestWp = pit.roadwayPoints[0];
    let bestDiff = Infinity;
    for (const wp of pit.roadwayPoints) {
      const dRaw = Math.abs(wp.trackDistM - distM);
      const dWrap = Math.min(dRaw, totalLengthM - dRaw);
      if (dWrap < bestDiff) {
        bestDiff = dWrap;
        bestWp = wp;
      }
    }
    const pitCenterLat =
      (bestWp.x - samplePos.x) * latVec.x + (bestWp.z - samplePos.z) * latVec.z;
    return Math.max(
      fallbackTrackWidth * 0.5 + 1.5,
      pitCenterLat + bestWp.widthM * 0.5 + (bestWp.outerApronOffsetM ?? 0.48)
    );
  }
  const arr = side === 'right' ? features.leftBarrierM : features.rightBarrierM;
  if (!arr || arr.length === 0 || totalLengthM <= 0) {
    return fallbackTrackWidth * 0.5 + 3.0;
  }
  const frac = (((distM % totalLengthM) + totalLengthM) % totalLengthM) / totalLengthM;
  const idx = Math.max(0, Math.min(arr.length - 1, Math.round(frac * (features.circuitId === 'monza' ? arr.length : arr.length - 1))));
  // features.leftBarrierM / rightBarrierM store clearance outward from kerb edge (halfW + 1.25m)
  return Math.max(fallbackTrackWidth * 0.5 + 1.5, fallbackTrackWidth * 0.5 + 1.25 + arr[idx]);
}

function createBarrierCollidersAlongPath(
  rapierWorld: RAPIER.World,
  colliders: RAPIER.Collider[],
  pts: THREE.Vector3[],
  halfWidthM: number,
  heightM: number,
  stridePoints = 1
): void {
  buildBarrierStrips(rapierWorld, colliders, pts, halfWidthM, heightM*.55, heightM*.5,
    .56, .6, 0, stridePoints, 0);
}

/**
 * Builds modular FIA barrier zones (concrete walls, wire catch fences with angled overhangs,
 * conveyor-belt-fronted tyre walls, interlocking TecPro blocks, triple-beam Armco guardrails,
 * and FIA pitwall openings + timing stands) from circuit features.
 */
export function buildModularBarrierZones(
  ctx: ModularBuildContext,
  features: CircuitFeatures
): Phase3BarrierStats {
  const stats: Phase3BarrierStats = {
    tecproZones: 0,
    tyreWallZones: 0,
    armcoZones: 0,
    catchFenceZones: 0,
    pitWallZones: 0,
    concreteWallZones: 0,
    totalZones: 0,
  };
  const zones: CircuitBarrierZone[] | undefined = features.barrierZones;
  if (!zones || zones.length === 0) return stats;

  const concreteWallMat = new THREE.MeshStandardMaterial({
    color: 0xb6bec8,
    roughness: 0.90,
    metalness: 0.02,
    envMapIntensity: 0.04,
    name: 'Modular_Concrete_Barrier',
  });
  const stanchionMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.70,
    metalness: 0.35,
    envMapIntensity: 0.06,
    name: 'Modular_CatchFence_Stanchion',
  });
  const tyreRedMat = new THREE.MeshStandardMaterial({
    color: 0xc92a2a,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.04,
    name: 'Modular_TyreWall_Red',
  });
  const tyreWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xdce2e8,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.04,
    name: 'Modular_TyreWall_White',
  });
  const tyreBeltMat = new THREE.MeshStandardMaterial({
    color: 0x1e2024,
    roughness: 0.90,
    metalness: 0.02,
    envMapIntensity: 0.04,
    name: 'Modular_TyreWall_Belt',
  });
  const pitStandFrameMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.72,
    metalness: 0.25,
    envMapIntensity: 0.06,
    name: 'Modular_PitWall_StandFrame',
  });
  const pitStandScreenMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    name: 'Modular_PitWall_StandScreen',
  });
  const wireMeshMat = makeWireMeshMaterial(ctx.materials, ctx.textures);

  ctx.materials.push(
    concreteWallMat,
    stanchionMat,
    tyreRedMat,
    tyreWhiteMat,
    tyreBeltMat,
    pitStandFrameMat,
    pitStandScreenMat
  );

  const postGeo = new THREE.BoxGeometry(1, 1, 1);
  const tyreGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.48, 10);
  const up = new THREE.Vector3(0, 1, 0);
  const rotMat = new THREE.Matrix4();
  const buildBasis = (tan: THREE.Vector3): THREE.Matrix4 => {
    const fwd = new THREE.Vector3(tan.x, 0, tan.z);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
    else fwd.normalize();
    // Right-handed SO(3) basis (det = +1): X = driverLeft, Y = up, Z = forward
    const left = new THREE.Vector3().crossVectors(up, fwd).normalize();
    const trueUp = new THREE.Vector3().crossVectors(fwd, left).normalize();
    rotMat.makeBasis(left, trueUp, fwd);
    return rotMat;
  };

  // Spatial 2D grid over active track segments for Voronoi/corridor clamping & run-splitting
  const gridCellSize = 40;
  const roadGrid = new Map<string, number[]>();
  const sampleCount = ctx.samples.length;
  for (let i = 0; i < sampleCount; i++) {
    const sp = ctx.samples[i];
    const key = `${Math.floor(sp.position.x / gridCellSize)},${Math.floor(sp.position.z / gridCellSize)}`;
    let bucket = roadGrid.get(key);
    if (!bucket) {
      bucket = [];
      roadGrid.set(key, bucket);
    }
    bucket.push(i);
  }

  const distPointToSeg2D = (
    px: number,
    pz: number,
    ax: number,
    az: number,
    bx: number,
    bz: number
  ): { dist: number; t: number } => {
    const vx = bx - ax;
    const vz = bz - az;
    const wx = px - ax;
    const wz = pz - az;
    const lenSq = vx * vx + vz * vz;
    const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
    return { dist: Math.hypot(px - (ax + vx * t), pz - (az + vz * t)), t };
  };

  const exactActiveRoadClearance = (
    px: number,
    pz: number,
    excludeDistM: number | null,
    minArcSepM: number
  ): number => {
    const cx = Math.floor(px / gridCellSize);
    const cz = Math.floor(pz / gridCellSize);
    let bestClr = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = roadGrid.get(`${cx + dx},${cz + dz}`);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const i = bucket[k];
          const sp = ctx.samples[i];
          if (excludeDistM !== null) {
            const rawD = Math.abs(sp.distance - excludeDistM);
            const arcSep = Math.min(rawD, ctx.totalLengthM - rawD);
            if (arcSep < minArcSepM) continue;
          }
          const sp2 = ctx.samples[(i + 1) % sampleCount];
          const { dist, t } = distPointToSeg2D(
            px,
            pz,
            sp.position.x,
            sp.position.z,
            sp2.position.x,
            sp2.position.z
          );
          const hw = ((sp.trackWidth || 12) + ((sp2.trackWidth || 12) - (sp.trackWidth || 12)) * t) * 0.5;
          const clr = dist - hw;
          if (clr < bestClr) bestClr = clr;
        }
      }
    }
    return bestClr;
  };

  const pitNodes = features.pitLane?.roadwayPoints;
  const exactPitLaneClearance = (px: number, pz: number): number => {
    if (!pitNodes || pitNodes.length < 2) return Infinity;
    let best = Infinity;
    for (let i = 0; i < pitNodes.length - 1; i++) {
      const a = pitNodes[i];
      const b = pitNodes[i + 1];
      const { dist, t } = distPointToSeg2D(px, pz, a.x, a.z, b.x, b.z);
      const hw = (a.widthM + (b.widthM - a.widthM) * t) * 0.5;
      const clr = dist - hw;
      if (clr < best) best = clr;
    }
    return best;
  };

  const clampBarrierOffsetToOtherTrack = (
    origin: THREE.Vector3,
    latVec: THREE.Vector3,
    ownDistM: number,
    ownHalfW: number,
    desiredOffsetM: number
  ): number | null => {
    const cx = Math.floor(origin.x / gridCellSize);
    const cz = Math.floor(origin.z / gridCellSize);
    let maxOffset = desiredOffsetM;
    const searchCells = Math.max(1, Math.ceil((desiredOffsetM + 18) / gridCellSize));
    for (let dxC = -searchCells; dxC <= searchCells; dxC++) {
      for (let dzC = -searchCells; dzC <= searchCells; dzC++) {
        const bucket = roadGrid.get(`${cx + dxC},${cz + dzC}`);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const sp = ctx.samples[bucket[k]];
          const rawD = Math.abs(sp.distance - ownDistM);
          const arcSep = Math.min(rawD, ctx.totalLengthM - rawD);
          if (arcSep < 20) continue;
          const dx = sp.position.x - origin.x;
          const dz = sp.position.z - origin.z;
          const u = dx * latVec.x + dz * latVec.z;
          if (u <= 0.5) continue;
          const dSq = dx * dx + dz * dz;
          if (dSq > (maxOffset + 25) * (maxOffset + 25)) continue;
          // Exact 2D Voronoi bisector limit
          const bisector = dSq / (2 * u) - 1.2;
          if (bisector < maxOffset) maxOffset = bisector;
          // Hard corridor clearance around nearby track leg
          const vSq = Math.max(0, dSq - u * u);
          const rClear = (sp.trackWidth || 12) * 0.5 + 1.5;
          if (vSq < rClear * rClear) {
            const clearDist = u - Math.sqrt(rClear * rClear - vSq);
            if (clearDist < maxOffset) maxOffset = clearDist;
          }
        }
      }
    }
    if (maxOffset < ownHalfW + 0.85) return null;
    return Math.min(desiredOffsetM, Math.max(ownHalfW + 1.25, maxOffset));
  };

  for (let zi = 0; zi < zones.length; zi++) {
    const zone = zones[zi];
    const sides: Array<'left' | 'right'> =
      zone.driverSide === 'both' ? ['left', 'right'] : [zone.driverSide];

    for (const side of sides) {
      const style: BarrierAssetStyle = zone.style;
      const stepM = style === 'tecpro' ? 1.5 : style === 'tyre_wall' ? 2.4 : 4.0;
      const dists = buildWrappedDistanceSequence(zone.startM, zone.endM, ctx.totalLengthM, stepM);
      const minRoadClr = style === 'pit_wall_fia' ? 0.1 : 0.45;
      const checkPit = style !== 'pit_wall_fia';

      const isPtValid = (px: number, pz: number): boolean =>
        exactActiveRoadClearance(px, pz, null, 0) >= minRoadClr &&
        (!checkPit || exactPitLaneClearance(px, pz) >= -0.05);

      const subRuns: Array<{ pts: THREE.Vector3[]; tangents: THREE.Vector3[]; sidesVec: THREE.Vector3[] }> = [];
      let currRun: { pts: THREE.Vector3[]; tangents: THREE.Vector3[]; sidesVec: THREE.Vector3[] } = {
        pts: [],
        tangents: [],
        sidesVec: [],
      };
      const flushRun = () => {
        if (currRun.pts.length >= 2) subRuns.push(currRun);
        currRun = { pts: [], tangents: [], sidesVec: [] };
      };

      for (const d of dists) {
        const pose = ctx.samplePoseAtWrappedDistance(ctx.samples, d, ctx.totalLengthM);
        const fwd = pose.tangent.clone().normalize();
        const driverRight = new THREE.Vector3().crossVectors(fwd, up).normalize();
        const latVec = side === 'right' ? driverRight : driverRight.clone().negate();

        let offsetM: number | null = zone.offsetM ?? null;
        if (offsetM === null) {
          const desired = lookupBarrierOffsetAtDist(
            d,
            side,
            features,
            ctx.totalLengthM,
            pose.trackWidth,
            pose.position,
            latVec
          );
          offsetM = clampBarrierOffsetToOtherTrack(
            pose.position,
            latVec,
            d,
            pose.trackWidth * 0.5,
            desired
          );
        }
        if (offsetM === null) {
          flushRun();
          continue;
        }
        const sign = side === 'right' ? 1 : -1;
        const surf = sampleBankedTrackSurface(ctx, d, sign * offsetM);
        applyBarrierPath(features, d, side, surf.pos);
        if (!isPtValid(surf.pos.x, surf.pos.z)) {
          flushRun();
          continue;
        }
        if (currRun.pts.length > 0) {
          const prev = currRun.pts[currRun.pts.length - 1];
          const mx = 0.5 * (prev.x + surf.pos.x);
          const mz = 0.5 * (prev.z + surf.pos.z);
          if (!isPtValid(mx, mz)) {
            flushRun();
          }
        }
        currRun.pts.push(surf.pos);
        currRun.tangents.push(fwd);
        currRun.sidesVec.push(latVec);
      }
      flushRun();

      for (const run of subRuns) {
        const { pts, tangents, sidesVec } = run;

      if (style === 'concrete_wall') {
        const wallH = zone.heightM ?? 1.15;
        const wallMesh = new THREE.Mesh(
          buildExtrudedBarrierStripGeometry(pts, 0.36, 0.24, wallH),
          concreteWallMat
        );
        wallMesh.name = `Modular_ConcreteWall_${zi}_${side}`;
        wallMesh.castShadow = true;
        wallMesh.receiveShadow = true;
        ctx.group.add(wallMesh);
        createBarrierCollidersAlongPath(ctx.rapierWorld, ctx.colliders, pts, 0.38, wallH, 1);
        stats.concreteWallZones++;
      } else if (style === 'concrete_catch_fence') {
        const baseH = 1.12;
        const fenceTopH = zone.heightM ?? 3.65;
        const useOverhang = zone.hasOverhang !== false;
        const bendH = useOverhang ? fenceTopH - 0.55 : fenceTopH;
        const inwardReachM = 0.85;

        const baseMesh = new THREE.Mesh(
          buildExtrudedBarrierStripGeometry(pts, 0.36, 0.24, baseH),
          concreteWallMat
        );
        baseMesh.name = `Modular_CatchFenceBase_${zi}_${side}`;
        baseMesh.castShadow = true;
        baseMesh.receiveShadow = true;
        ctx.group.add(baseMesh);

        const fencePanel = new THREE.Mesh(
          buildCatchFenceMeshPanelGeometry(pts, baseH, bendH),
          wireMeshMat
        );
        fencePanel.name = `Modular_CatchFenceMesh_${zi}_${side}`;
        ctx.group.add(fencePanel);

        // Galvanized steel upright stanchions + optional 45° inward-angled overhang arms
        for (let k = 0; k < pts.length; k++) {
          const post = new THREE.Mesh(postGeo, stanchionMat);
          post.scale.set(0.09, bendH - baseH + 0.15, 0.09);
          post.position.set(pts[k].x, pts[k].y + baseH + (bendH - baseH) * 0.5, pts[k].z);
          post.quaternion.setFromRotationMatrix(buildBasis(tangents[k]));
          ctx.group.add(post);

          if (useOverhang) {
            const pBend = new THREE.Vector3(pts[k].x, pts[k].y + bendH, pts[k].z);
            const pTip = new THREE.Vector3(
              pts[k].x - sidesVec[k].x * inwardReachM,
              pts[k].y + fenceTopH,
              pts[k].z - sidesVec[k].z * inwardReachM
            );
            const armDir = new THREE.Vector3().subVectors(pTip, pBend);
            const armLen = armDir.length();
            const arm = new THREE.Mesh(postGeo, stanchionMat);
            arm.scale.set(0.08, armLen, 0.08);
            arm.position.lerpVectors(pBend, pTip, 0.5);
            arm.quaternion.setFromUnitVectors(up, armDir.normalize());
            ctx.group.add(arm);
          }
        }

        if (useOverhang) {
          const overhangPanel = new THREE.Mesh(
            buildAngledCatchFencePanelGeometry(pts, sidesVec, bendH, fenceTopH, inwardReachM),
            wireMeshMat
          );
          overhangPanel.name = `Modular_CatchFenceOverhang_${zi}_${side}`;
          ctx.group.add(overhangPanel);
        }

        const topRailPts = pts.map((p, k) =>
          useOverhang
            ? new THREE.Vector3(
                p.x - sidesVec[k].x * inwardReachM,
                p.y + fenceTopH - 0.04,
                p.z - sidesVec[k].z * inwardReachM
              )
            : new THREE.Vector3(p.x, p.y + fenceTopH - 0.06, p.z)
        );
        const topRail = new THREE.Mesh(
          buildRailStripGeometry(topRailPts, 0.0, 0.05, 0.09),
          stanchionMat
        );
        topRail.name = `Modular_CatchFenceRail_${zi}_${side}`;
        ctx.group.add(topRail);

        createBarrierCollidersAlongPath(ctx.rapierWorld, ctx.colliders, pts, 0.38, baseH, 1);
        stats.catchFenceZones++;
      } else if (style === 'tecpro') {
        const blockH = zone.heightM ?? 1.05;
        const backingPts = pts.map((p, k) => p.clone().addScaledVector(sidesVec[k], 0.42));
        const strap = new THREE.Mesh(
          buildRailStripGeometry(backingPts, 0.65, 0.08, 0.18),
          stanchionMat
        );
        strap.name = `Modular_TecProStrap_${zi}_${side}`;
        ctx.group.add(strap);

        for (let k = 0; k < pts.length - 1; k++) {
          const mid = new THREE.Vector3().lerpVectors(pts[k], pts[k + 1], 0.5);
          const segFwd = new THREE.Vector3().subVectors(pts[k + 1], pts[k]);
          const mat = k % 2 === 0 ? tyreRedMat : tyreWhiteMat;
          const block = new THREE.Mesh(postGeo, mat);
          block.name = `Modular_TecPro_${zi}_${side}_${k}`;
          block.scale.set(0.85, blockH + 0.18, 1.42);
          block.position.set(mid.x, mid.y + (blockH - 0.18) * 0.5, mid.z);
          block.quaternion.setFromRotationMatrix(buildBasis(segFwd));
          block.castShadow = false;
          block.receiveShadow = true;
          ctx.group.add(block);
        }
        createBarrierCollidersAlongPath(ctx.rapierWorld, ctx.colliders, pts, 0.44, blockH, 2);
        stats.tecproZones++;
      } else if (style === 'tyre_wall') {
        const stackHeightM = zone.heightM ?? 0.96;
        const tiers = Math.max(2, Math.round(stackHeightM / 0.48));
        // Continuous matte dark-rubber conveyor-belt front face + stepped red/white tyre stacks behind
        const beltPts = pts.map((p, k) => p.clone().addScaledVector(sidesVec[k], -0.14));
        const belt = new THREE.Mesh(
          buildExtrudedBarrierStripGeometry(beltPts, 0.12, 0.10, tiers * 0.48),
          tyreBeltMat
        );
        belt.name = `Modular_TyreWall_Belt_${zi}_${side}`;
        belt.castShadow = false;
        belt.receiveShadow = true;
        ctx.group.add(belt);

        for (let k = 0; k < pts.length - 1; k++) {
          const mid = new THREE.Vector3().lerpVectors(pts[k], pts[k + 1], 0.5);
          const colorRed = Math.floor(k / 2) % 2 === 0;
          const tyreMat = colorRed ? tyreRedMat : tyreWhiteMat;
          for (let t = 0; t < tiers; t++) {
            const stack = new THREE.Mesh(tyreGeo, tyreMat);
            stack.position.set(
              mid.x + sidesVec[k].x * 0.28,
              mid.y + 0.24 + t * 0.46,
              mid.z + sidesVec[k].z * 0.28
            );
            ctx.group.add(stack);
          }
        }
        createBarrierCollidersAlongPath(ctx.rapierWorld, ctx.colliders, pts, 0.48, tiers * 0.48, 2);
        stats.tyreWallZones++;
      } else if (style === 'pit_wall_fia') {
        // FIA Pitwall: debris catch-fence mesh + angled overhang strictly toward MAIN TRACK (-sidesVec), NEVER over pit lane
        const wallH = 1.05;
        const fenceTopH = zone.heightM ?? 3.35;
        const useOverhang = zone.hasOverhang !== false;
        const bendH = useOverhang ? fenceTopH - 0.50 : fenceTopH;
        const inwardReachM = 0.42;

        const fencePanel = new THREE.Mesh(
          buildCatchFenceMeshPanelGeometry(pts, wallH, bendH),
          wireMeshMat
        );
        fencePanel.name = `Modular_PitWallCatchFence_${zi}_${side}`;
        ctx.group.add(fencePanel);

        // Overhead pitwall top rail & stanchions leaving clean 4m signalling cutout gaps every 20m
        for (let k = 0; k < pts.length; k++) {
          const post = new THREE.Mesh(postGeo, stanchionMat);
          post.scale.set(0.08, bendH - wallH + 0.12, 0.08);
          post.position.set(pts[k].x, pts[k].y + wallH + (bendH - wallH) * 0.5, pts[k].z);
          post.quaternion.setFromRotationMatrix(buildBasis(tangents[k]));
          ctx.group.add(post);

          if (useOverhang) {
            const pBend = new THREE.Vector3(pts[k].x, pts[k].y + bendH, pts[k].z);
            const pTip = new THREE.Vector3(
              pts[k].x - sidesVec[k].x * inwardReachM,
              pts[k].y + fenceTopH,
              pts[k].z - sidesVec[k].z * inwardReachM
            );
            const armDir = new THREE.Vector3().subVectors(pTip, pBend);
            const arm = new THREE.Mesh(postGeo, stanchionMat);
            arm.scale.set(0.07, armDir.length(), 0.07);
            arm.position.lerpVectors(pBend, pTip, 0.5);
            arm.quaternion.setFromUnitVectors(up, armDir.normalize());
            ctx.group.add(arm);
          }

          // Slim modular FIA pitwall timing stands mounted squarely atop the concrete pitwall spine (zero pit-lane overhang)
          if (features.pitLane?.pitWallStands !== false && k > 1 && k < pts.length - 2 && k % 7 === 0) {
            const standPos = pts[k].clone();
            const standRot = buildBasis(tangents[k]);
            const standQuat = new THREE.Quaternion().setFromRotationMatrix(standRot);
            if (ctx.orientationAudit) {
              const det = standRot.determinant();
              if (det <= 0) ctx.orientationAudit.negativeDetCount++;
              const localFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(standQuat);
              const targetFwd = new THREE.Vector3(tangents[k].x, 0, tangents[k].z).normalize();
              const dotZ = localFwd.dot(targetFwd);
              ctx.orientationAudit.pitWallStandsChecked++;
              ctx.orientationAudit.pitWallMinDot = Math.min(ctx.orientationAudit.pitWallMinDot, dotZ);
            }

            const desk = new THREE.Mesh(postGeo, pitStandFrameMat);
            desk.scale.set(0.42, 1.30, 2.8);
            desk.position.set(standPos.x, standPos.y + 0.95, standPos.z);
            desk.quaternion.copy(standQuat);
            desk.name = `Modular_PitWallStand_${zi}_${k}`;
            ctx.group.add(desk);

            const canopy = new THREE.Mesh(postGeo, pitStandFrameMat);
            canopy.scale.set(0.54, 0.10, 3.0);
            canopy.position.set(standPos.x, standPos.y + 2.38, standPos.z);
            canopy.quaternion.copy(standQuat);
            ctx.group.add(canopy);

            const screenPos = standPos.clone().addScaledVector(sidesVec[k], 0.10);
            const screens = new THREE.Mesh(postGeo, pitStandScreenMat);
            screens.scale.set(0.08, 0.38, 2.2);
            screens.position.set(screenPos.x, screenPos.y + 1.82, screenPos.z);
            screens.quaternion.copy(standQuat);
            ctx.group.add(screens);
          }
        }

        if (useOverhang) {
          const pitOverhang = new THREE.Mesh(
            buildAngledCatchFencePanelGeometry(pts, sidesVec, bendH, fenceTopH, inwardReachM),
            wireMeshMat
          );
          pitOverhang.name = `Modular_PitWallOverhang_${zi}_${side}`;
          ctx.group.add(pitOverhang);
        }
        stats.pitWallZones++;
      } else if (style === 'armco') {
        // Triple-beam corrugated galvanized steel Armco guardrail seated flush in front of track embankment
        const railPts = pts.map((p, k) => p.clone().addScaledVector(sidesVec[k], -0.14));
        for (const railY of [0.28, 0.56, 0.86]) {
          const beam = new THREE.Mesh(
            buildRailStripGeometry(railPts, railY, 0.08, 0.16),
            stanchionMat
          );
          beam.name = `Modular_ArmcoBeam_${zi}_${side}_${railY}`;
          ctx.group.add(beam);
        }
        for (let k = 0; k < railPts.length; k++) {
          const post = new THREE.Mesh(postGeo, stanchionMat);
          post.scale.set(0.09, 1.18, 0.12);
          post.position.set(
            railPts[k].x + sidesVec[k].x * 0.08,
            railPts[k].y + 0.34,
            railPts[k].z + sidesVec[k].z * 0.08
          );
          post.quaternion.setFromRotationMatrix(buildBasis(tangents[k]));
          ctx.group.add(post);
        }
        stats.armcoZones++;
      }
      stats.totalZones++;

      // Skip barriers right inside any configured open pit zone cutout if needed
      void isDistanceInWrappedRange;
      }
    }
  }
  return stats;
}

/**
 * Builds modular pit complex (multi-bay numbered garage buildings with open drive-in/drive-out
 * assigned player bays, cantilevered apron canopy, hospitality ribbon glass, and clean
 * minimalist Race Control tower without unnecessary fictional signage).
 */
export function buildModularPitComplex(
  ctx: ModularBuildContext,
  pit: CircuitPitLaneConfig,
  options: ModularPitComplexOptions
): GarageBaySpec[] {
  const garageCount = Math.max(1, pit.garageCount || pit.stallCount);
  const bayLen = Math.min(27.6, pit.stallSpacingM * 1.004);
  const bayWidthM = Math.max(3.6, Math.min(bayLen - 0.8, pit.garageBayWidthM ?? 6.2));
  const buildingDepth = Math.max(5.8, pit.garageBayDepthM ?? 7.5);
  const buildingHeight = 8.4;
  const plinthExtra = 4.0;
  const frontLatM = pit.wallOffsetM + (options.hasSurveyedRoadway ? 11.4 : 10.6);
  const stallLatM = pit.wallOffsetM + 7.1;

  const openBays = new Set<number>([
    Math.max(0, Math.min(garageCount - 1, options.assignedBayIndex)),
    ...(options.additionalOpenIndices ?? []),
  ]);
  for (let g = 0; g < garageCount; g++) {
    if (g % 2 === 0) openBays.add(g);
  }

  const pitConcreteMat = new THREE.MeshStandardMaterial({
    color: 0xd4d4d8,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.04,
    name: 'Modular_PitBuilding_Concrete',
  });
  const pitRoofMat = new THREE.MeshStandardMaterial({
    color: 0x27272a,
    roughness: 0.78,
    metalness: 0.12,
    envMapIntensity: 0.06,
    name: 'Modular_PitBuilding_Roof',
  });
  const spa=usesDetailedSurface(ctx.circuitId ?? '');
  const pitShutterMat = new THREE.MeshStandardMaterial({
    map: spa ? spaPanel('shutter',ctx.textures,ctx.circuitId) : null,
    color: spa ? 0xffffff : 0x334155,
    roughness: 0.80,
    metalness: 0.15,
    envMapIntensity: 0.06,
    name: 'Modular_PitBuilding_Shutters',
  });
  const pitGlassMat = new THREE.MeshStandardMaterial({
    map: spa ? spaPanel('glazing',ctx.textures,ctx.circuitId) : null,
    color: spa ? 0xffffff : 0x0f172a,
    roughness: spa ? .2 : .38,
    metalness: .35,
    envMapIntensity: spa ? 1.35 : .15,
    name: 'Modular_PitBuilding_Glass',
  });
  const pitTrimMat = new THREE.MeshStandardMaterial({
    color: 0xd92626,
    roughness: 0.82,
    metalness: 0.02,
    envMapIntensity: 0.04,
    name: 'Modular_PitBuilding_Trim',
  });
  const garageFloorMat = new THREE.MeshStandardMaterial({
    color: 0x4b5563,
    roughness: 0.78,
    metalness: 0.08,
    envMapIntensity: 0.05,
    name: 'Modular_Garage_Floor',
  });
  const garageWallInteriorMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.04,
    name: 'Modular_Garage_Interior',
  });
  const cabinetMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.68,
    metalness: 0.22,
    envMapIntensity: 0.06,
    name: 'Modular_Garage_Cabinet',
  });
  const assignedFrameMat = new THREE.MeshBasicMaterial({
    color: 0x22c55e,
    name: 'Modular_Garage_AssignedFrame',
  });
  const ceilingLightMat = new THREE.MeshBasicMaterial({
    color: 0xf1f5f9,
    name: 'Modular_Garage_CeilingLight',
  });

  ctx.materials.push(
    pitConcreteMat,
    pitRoofMat,
    pitShutterMat,
    pitGlassMat,
    pitTrimMat,
    garageFloorMat,
    garageWallInteriorMat,
    cabinetMat,
    assignedFrameMat,
    ceilingLightMat
  );

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const bayNumAtlasStandardMat = createNumberPlateAtlasMaterial(
    ctx.materials,
    ctx.textures,
    false,
    'Pit_Sign_BayAtlas'
  );
  const bayNumAtlasAssignedMat = createNumberPlateAtlasMaterial(
    ctx.materials,
    ctx.textures,
    true,
    'Pit_Sign_BayAtlas'
  );
  const up = new THREE.Vector3(0, 1, 0);
  const rotMat = new THREE.Matrix4();
  const getPitDir = (tan: THREE.Vector3): THREE.Vector3 => {
    const driverRight = new THREE.Vector3().crossVectors(tan, up).normalize();
    return pit.side === 'right' ? driverRight : driverRight.negate();
  };
  const buildBasis = (tan: THREE.Vector3): void => {
    const fwd = new THREE.Vector3(tan.x, 0, tan.z);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
    else fwd.normalize();
    // Right-handed SO(3) basis (det = +1): X = driverLeft, Y = up, Z = forward
    const left = new THREE.Vector3().crossVectors(up, fwd).normalize();
    const trueUp = new THREE.Vector3().crossVectors(fwd, left).normalize();
    rotMat.makeBasis(left, trueUp, fwd);
  };

  const bays: GarageBaySpec[] = [];

  for (let g = 0; g < garageCount; g++) {
    const bayNumber = g + 1;
    const isOpen = openBays.has(g);
    const isPlayerAssigned = g === options.assignedBayIndex;
    const bayDist = pit.firstStallM + g * pit.stallSpacingM;
    const pitPose = options.samplePitRoadwayAtDist?.(bayDist) ?? null;
    const trkPose = ctx.samplePoseAtWrappedDistance(ctx.samples, bayDist, ctx.totalLengthM);

    const apronGapM = 2.0; // Clear concrete apron outside pit outer line so zero fascia/canopy hangs over pit lane
    let basePos: THREE.Vector3;
    let tangent: THREE.Vector3;
    let pitDir: THREE.Vector3;
    let bayFrontDistFromBase: number;
    let stopBoxPos: THREE.Vector3;

    if (pitPose) {
      basePos = pitPose.position;
      tangent = pitPose.tangent.clone().normalize();
      pitDir = pitPose.rDir.clone().normalize();
      bayFrontDistFromBase = pitPose.widthM * 0.5 + apronGapM;
      stopBoxPos = basePos.clone().addScaledVector(pitDir, pitPose.widthM * 0.5 - 1.9);
    } else {
      basePos = trkPose.position;
      tangent = trkPose.tangent.clone().normalize();
      pitDir = getPitDir(tangent);
      bayFrontDistFromBase = frontLatM;
      stopBoxPos = basePos.clone().addScaledVector(pitDir, stallLatM);
    }
    buildBasis(tangent);
    const bayQuat = new THREE.Quaternion().setFromRotationMatrix(rotMat);
    if (ctx.orientationAudit) {
      const det = rotMat.determinant();
      if (det <= 0) ctx.orientationAudit.negativeDetCount++;
      const localFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(bayQuat);
      const targetFwd = new THREE.Vector3(tangent.x, 0, tangent.z).normalize();
      const dotZ = localFwd.dot(targetFwd);
      ctx.orientationAudit.garageBaysChecked++;
      ctx.orientationAudit.garageMinDot = Math.min(ctx.orientationAudit.garageMinDot, dotZ);
    }

    const bayCenter = basePos.clone().addScaledVector(pitDir, bayFrontDistFromBase + buildingDepth * 0.5);
    const frontFacePos = basePos.clone().addScaledVector(pitDir, bayFrontDistFromBase);
    // Flush architectural eaves strictly behind the outer edge of the pit lane (zero pit-lane overhang)
    const canopyCenter = frontFacePos.clone().addScaledVector(pitDir, -0.22);
    const canopyDepthM = 0.65;

    // Spawn straight out of the garage bay, strictly perpendicular to the pit lane
    const outwardDir = new THREE.Vector3(-pitDir.x, 0, -pitDir.z).normalize();
    const spawnForward = outwardDir.clone();
    const spawnPos = frontFacePos.clone().addScaledVector(pitDir, buildingDepth * 0.44);
    spawnPos.y += 0.42;

    bays.push({
      bayNumber,
      isOpen,
      spawnPos: spawnPos.clone(),
      spawnYaw: Math.atan2(spawnForward.x, spawnForward.z),
      bayCenterPos: bayCenter.clone(),
      pitStopPos: stopBoxPos.clone(),
      forwardDir: spawnForward.clone(),
      pitExitDir: tangent.clone(),
      frontFacePos: frontFacePos.clone(),
      inwardDir: pitDir.clone(),
      bayWidthM,
      bayDepthM: buildingDepth,
    });

    const hTan = new THREE.Vector3(tangent.x, 0, tangent.z).normalize();
    const yaw = Math.atan2(hTan.x, hTan.z);

    // Every bay shares the colonnade portal structure (real 3D side piers, epoxy apron/interior floor,
    // second-floor hospitality mass) so NO garage is ever a flat solid block.
    const openingHeight = 3.75;
    const sidePierLen = Math.max(0.45, (bayLen - bayWidthM) * 0.5);
    const wallThick = 0.36;
    const apronReachM = apronGapM + 0.3;
    const upperHeight = buildingHeight - openingHeight;

    // 1. Left & Right side party piers flanking every garage portal
    for (const sideSign of [-1, 1]) {
      const pierOffsetZ = sideSign * (bayWidthM * 0.5 + sidePierLen * 0.5);
      const pierPos = bayCenter.clone().addScaledVector(hTan, pierOffsetZ);
      const pier = new THREE.Mesh(boxGeo, pitConcreteMat);
      pier.scale.set(buildingDepth, openingHeight + plinthExtra, sidePierLen);
      pier.position.set(pierPos.x, pierPos.y + (openingHeight - plinthExtra) * 0.5, pierPos.z);
      pier.quaternion.copy(bayQuat);
      pier.castShadow = true;
      pier.receiveShadow = true;
      ctx.group.add(pier);

      const pierRb = ctx.rapierWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed()
          .setTranslation(pierPos.x, pierPos.y + openingHeight * 0.5, pierPos.z)
          .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
      );
      ctx.colliders.push(
        ctx.rapierWorld.createCollider(
          RAPIER.ColliderDesc.cuboid(
            buildingDepth * 0.5,
            openingHeight * 0.5,
            sidePierLen * 0.5
          ).setFriction(0.5),
          pierRb
        )
      );
    }

    // 2. Upper second-floor hospitality volume above y = openingHeight
    const upperBlock = new THREE.Mesh(boxGeo, pitConcreteMat);
    upperBlock.name = `Modular_Garage_Upper_${bayNumber}`;
    upperBlock.scale.set(buildingDepth, upperHeight, bayLen);
    upperBlock.position.set(
      bayCenter.x,
      bayCenter.y + openingHeight + upperHeight * 0.5,
      bayCenter.z
    );
    upperBlock.quaternion.copy(bayQuat);
    upperBlock.castShadow = true;
    upperBlock.receiveShadow = true;
    ctx.group.add(upperBlock);

    if (isOpen) {
      // Full-depth open drive-in epoxy garage floor slab flush with Pit_Roadway_Deck (0.00m drop)
      const floorSlab = new THREE.Mesh(boxGeo, garageFloorMat);
      floorSlab.name = `Modular_Garage_Floor_${bayNumber}`;
      const slabLenX = buildingDepth + apronReachM;
      floorSlab.scale.set(slabLenX, 0.24, bayWidthM + 0.5);
      const floorPos = frontFacePos
        .clone()
        .addScaledVector(pitDir, (buildingDepth - apronReachM) * 0.5);
      floorSlab.position.set(floorPos.x, floorPos.y - 0.115, floorPos.z);
      floorSlab.quaternion.copy(bayQuat);
      floorSlab.receiveShadow = true;
      ctx.group.add(floorSlab);

      const floorRb = ctx.rapierWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed()
          .setTranslation(floorPos.x, floorPos.y - 0.12, floorPos.z)
          .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
      );
      const floorCol = RAPIER.ColliderDesc.cuboid(
        (slabLenX + 0.2) * 0.5,
        0.12,
        (bayWidthM + 0.6) * 0.5
      ).setFriction(0.95);
      ctx.colliders.push(ctx.rapierWorld.createCollider(floorCol, floorRb));

      // Painted bright interior lining on inner side reveals + back wall + hillside plinth
      for (const sideSign of [-1, 1]) {
        const liningPos = bayCenter.clone().addScaledVector(hTan, sideSign * (bayWidthM * 0.5 - 0.04));
        const lining = new THREE.Mesh(boxGeo, garageWallInteriorMat);
        lining.scale.set(buildingDepth - 0.4, openingHeight - 0.05, 0.08);
        lining.position.set(liningPos.x, liningPos.y + openingHeight * 0.5, liningPos.z);
        lining.quaternion.copy(bayQuat);
        ctx.group.add(lining);
      }

      const backWallPos = frontFacePos
        .clone()
        .addScaledVector(pitDir, buildingDepth - wallThick * 0.5);
      const backWall = new THREE.Mesh(boxGeo, garageWallInteriorMat);
      backWall.name = `Modular_Garage_BackWall_${bayNumber}`;
      backWall.scale.set(wallThick, openingHeight + plinthExtra, bayLen);
      backWall.position.set(
        backWallPos.x,
        backWallPos.y + (openingHeight - plinthExtra) * 0.5,
        backWallPos.z
      );
      backWall.quaternion.copy(bayQuat);
      backWall.castShadow = true;
      backWall.receiveShadow = true;
      ctx.group.add(backWall);

      const backRb = ctx.rapierWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed()
          .setTranslation(backWallPos.x, backWallPos.y + openingHeight * 0.5, backWallPos.z)
          .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
      );
      ctx.colliders.push(
        ctx.rapierWorld.createCollider(
          RAPIER.ColliderDesc.cuboid(wallThick * 0.5, openingHeight * 0.5, bayLen * 0.5).setFriction(
            0.5
          ),
          backRb
        )
      );

      // Rolled-up garage shutter header inside doorway lintel + bright interior ceiling LED strip
      const rollerHeader = new THREE.Mesh(boxGeo, pitShutterMat);
      rollerHeader.scale.set(0.42, 0.38, bayWidthM);
      rollerHeader.position.set(frontFacePos.x, frontFacePos.y + openingHeight - 0.19, frontFacePos.z);
      rollerHeader.quaternion.copy(bayQuat);
      ctx.group.add(rollerHeader);

      const ceilingStripPos = frontFacePos.clone().addScaledVector(pitDir, buildingDepth * 0.5);
      const ceilingStrip = new THREE.Mesh(boxGeo, ceilingLightMat);
      ceilingStrip.scale.set(buildingDepth * 0.65, 0.06, 0.42);
      ceilingStrip.position.set(ceilingStripPos.x, ceilingStripPos.y + openingHeight - 0.04, ceilingStripPos.z);
      ceilingStrip.quaternion.copy(bayQuat);
      ctx.group.add(ceilingStrip);

      // Clean interior workbench tucked safely inside back-side wall corner
      const benchPos = frontFacePos
        .clone()
        .addScaledVector(pitDir, buildingDepth - 0.85)
        .addScaledVector(hTan, -(bayWidthM * 0.34));
      const bench = new THREE.Mesh(boxGeo, cabinetMat);
      bench.scale.set(0.65, 0.95, bayWidthM * 0.28);
      bench.position.set(benchPos.x, benchPos.y + 0.48, benchPos.z);
      bench.quaternion.copy(bayQuat);
      ctx.group.add(bench);

      // Green LED portal header marking player-assigned bay
      if (isPlayerAssigned) {
        const portalBar = new THREE.Mesh(boxGeo, assignedFrameMat);
        portalBar.scale.set(0.14, 0.12, bayWidthM + 0.2);
        portalBar.position.set(
          frontFacePos.x,
          frontFacePos.y + openingHeight + 0.08,
          frontFacePos.z
        );
        portalBar.quaternion.copy(bayQuat);
        ctx.group.add(portalBar);
      }
    } else {
      // Closed bay WITH real 2.0m deep recessed portal cavity (floor apron + side piers + recessed shutter + rear structural block)
      const recessDepthM = 2.0;
      const apronDepthX = apronReachM + recessDepthM + 0.2;
      const floorSlab = new THREE.Mesh(boxGeo, garageFloorMat);
      floorSlab.name = `Modular_Garage_RecessFloor_${bayNumber}`;
      floorSlab.scale.set(apronDepthX, 0.24, bayWidthM + 0.4);
      const floorPos = frontFacePos
        .clone()
        .addScaledVector(pitDir, (recessDepthM - apronReachM) * 0.5);
      floorSlab.position.set(floorPos.x, floorPos.y - 0.115, floorPos.z);
      floorSlab.quaternion.copy(bayQuat);
      floorSlab.receiveShadow = true;
      ctx.group.add(floorSlab);

      const floorRb = ctx.rapierWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed()
          .setTranslation(floorPos.x, floorPos.y - 0.12, floorPos.z)
          .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
      );
      ctx.colliders.push(
        ctx.rapierWorld.createCollider(
          RAPIER.ColliderDesc.cuboid(apronDepthX * 0.5, 0.12, (bayWidthM + 0.4) * 0.5).setFriction(0.95),
          floorRb
        )
      );

      // Recessed roller shutter set 2.0m back inside the architectural cavity
      const shutterPos = frontFacePos.clone().addScaledVector(pitDir, recessDepthM);
      const shutter = new THREE.Mesh(boxGeo, pitShutterMat);
      shutter.name = `Modular_Garage_RecessedShutter_${bayNumber}`;
      shutter.scale.set(0.24, openingHeight, bayWidthM + 0.06);
      shutter.position.set(shutterPos.x, shutterPos.y + openingHeight * 0.5, shutterPos.z);
      shutter.quaternion.copy(bayQuat);
      shutter.castShadow = true;
      shutter.receiveShadow = true;
      ctx.group.add(shutter);

      // Rear solid masonry behind the 2.0m recessed shutter so rear/paddock view stays enclosed
      const rearDepth = Math.max(1.0, buildingDepth - recessDepthM - 0.12);
      const rearCenter = frontFacePos
        .clone()
        .addScaledVector(pitDir, recessDepthM + 0.12 + rearDepth * 0.5);
      const rearBlock = new THREE.Mesh(boxGeo, pitConcreteMat);
      rearBlock.name = `Modular_Garage_RearMass_${bayNumber}`;
      rearBlock.scale.set(rearDepth, openingHeight + plinthExtra, bayWidthM + 0.1);
      rearBlock.position.set(
        rearCenter.x,
        rearCenter.y + (openingHeight - plinthExtra) * 0.5,
        rearCenter.z
      );
      rearBlock.quaternion.copy(bayQuat);
      rearBlock.castShadow = true;
      rearBlock.receiveShadow = true;
      ctx.group.add(rearBlock);

      const rb = ctx.rapierWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed()
          .setTranslation(rearCenter.x, rearCenter.y + openingHeight * 0.5, rearCenter.z)
          .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
      );
      ctx.colliders.push(
        ctx.rapierWorld.createCollider(
          RAPIER.ColliderDesc.cuboid(
            (rearDepth + 0.24) * 0.5,
            openingHeight * 0.5,
            (bayWidthM + 0.1) * 0.5
          ).setFriction(0.6),
          rb
        )
      );
    }

    // Upper paddock hospitality glass ribbon + flush shallow brow fascia (zero overhang into pit lane)
    const glassBand = new THREE.Mesh(boxGeo, pitGlassMat);
    glassBand.scale.set(0.22, 2.1, bayLen * 0.94);
    glassBand.position.set(frontFacePos.x, frontFacePos.y + 6.0, frontFacePos.z);
    glassBand.quaternion.setFromRotationMatrix(rotMat);
    ctx.group.add(glassBand);
    if (spa) {
      // Thin sill, roof shadow gap, zinc parapet and paired terrace rails.
      // Reuse the existing material buckets and leave the garage aperture clear.
      for (const [height,depth,thickness,offset] of [
        [4.88,.46,.14,-.15],[7.13,.68,.22,-.21],[7.37,.52,.13,-.14],
        [7.72,.07,.07,.15],[8.09,.07,.08,.15]
      ]) {
        const beam=new THREE.Mesh(boxGeo,height===7.37 ? pitTrimMat : pitRoofMat);
        beam.scale.set(depth,thickness,bayLen*1.003);
        beam.position.copy(frontFacePos).addScaledVector(pitDir,offset);
        beam.position.y+=height;
        beam.quaternion.copy(bayQuat);
        ctx.group.add(beam);
      }
      for (const z of [-.48,0,.48]) {
        const post=new THREE.Mesh(boxGeo,pitRoofMat);
        post.scale.set(.09,.86,.09);
        post.position.copy(frontFacePos).addScaledVector(pitDir,.15).addScaledVector(hTan,z*bayLen);
        post.position.y+=7.7;
        post.quaternion.copy(bayQuat);
        ctx.group.add(post);
      }
    }

    // Circuit-specific architectural facade mullions along upper F1 pit building glass band
    if (ctx.circuitId === 'spa_francorchamps' || ctx.circuitId === 'monza') {
      const isSpa = ctx.circuitId === 'spa_francorchamps';
      for (const mSide of [-0.34, 0, 0.34]) {
        const mullionPos = frontFacePos.clone().addScaledVector(hTan, bayLen * mSide);
        const mullion = new THREE.Mesh(boxGeo, pitConcreteMat);
        mullion.scale.set(0.32, 2.65, 0.22);
        mullion.position.set(mullionPos.x, mullionPos.y + 6.05, mullionPos.z);
        mullion.quaternion.setFromRotationMatrix(rotMat);
        if (isSpa) mullion.rotateZ(0.22);
        ctx.group.add(mullion);
      }
    } else if (ctx.circuitId === 'red_bull_ring') {
      // Swept cantilevered Red Bull Wing upper fascia fin
      const wingPos = frontFacePos.clone().addScaledVector(pitDir, -0.78);
      const wingFin = new THREE.Mesh(boxGeo, pitRoofMat);
      wingFin.scale.set(1.65, 0.22, bayLen * 1.005);
      wingFin.position.set(wingPos.x, wingPos.y + 7.25, wingPos.z);
      wingFin.quaternion.setFromRotationMatrix(rotMat);
      wingFin.rotateZ(-0.14);
      ctx.group.add(wingFin);
    }

    const canopy = new THREE.Mesh(boxGeo, pitRoofMat);
    canopy.scale.set(canopyDepthM, 0.28, bayLen * 1.005);
    canopy.position.set(canopyCenter.x, canopyCenter.y + 4.18, canopyCenter.z);
    canopy.quaternion.setFromRotationMatrix(rotMat);
    ctx.group.add(canopy);

    const trimPos = frontFacePos.clone().addScaledVector(pitDir, -0.56);
    const canopyTrim = new THREE.Mesh(boxGeo, pitTrimMat);
    canopyTrim.scale.set(0.14, 0.30, bayLen * 1.005);
    canopyTrim.position.set(trimPos.x, trimPos.y + 4.18, trimPos.z);
    canopyTrim.quaternion.setFromRotationMatrix(rotMat);
    ctx.group.add(canopyTrim);

    // Crisp authentic numbered garage bay plaque (01..22) mounted flush on facade fascia
    const bayNumMat = isPlayerAssigned ? bayNumAtlasAssignedMat : bayNumAtlasStandardMat;
    const plaque = new THREE.Mesh(createAtlasNumberPlaneGeometry(bayNumber), bayNumMat);
    const plaquePos = frontFacePos.clone().addScaledVector(pitDir, -0.66);
    plaque.scale.set(1.15, 0.78, 1);
    plaque.position.set(plaquePos.x, plaquePos.y + 4.2, plaquePos.z);
    const plaqueFwd = pitDir.clone().negate().normalize();
    const plaqueRight = new THREE.Vector3().crossVectors(up, plaqueFwd).normalize();
    plaque.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(plaqueRight, up, plaqueFwd)
    );
    ctx.group.add(plaque);
  }

  // Clean architectural Race Control tower seated flush behind the pit garage back wall (never inside any garage cavity)
  const towerPitPose = options.samplePitRoadwayAtDist?.(10.0) ?? null;
  const towerBasePose = towerPitPose ?? ctx.samplePoseAtWrappedDistance(ctx.samples, 10.0, ctx.totalLengthM);
  const towerTan = towerBasePose.tangent.clone().normalize();
  const towerPitDir = towerPitPose ? towerPitPose.rDir.clone().normalize() : getPitDir(towerTan);
  buildBasis(towerTan);
  const towerDepthM = buildingDepth * 0.85;
  const towerFrontOff = towerPitPose
    ? towerPitPose.widthM * 0.5 + 2.0 + buildingDepth
    : frontLatM + buildingDepth;
  const towerCenter = towerBasePose.position
    .clone()
    .addScaledVector(towerPitDir, towerFrontOff + towerDepthM * 0.5);

  const towerShaft = new THREE.Mesh(boxGeo, pitConcreteMat);
  towerShaft.name = 'Modular_Race_Control_Tower';
  towerShaft.scale.set(towerDepthM, 14.8, 11.0);
  towerShaft.position.set(towerCenter.x, towerCenter.y + 7.4, towerCenter.z);
  towerShaft.quaternion.setFromRotationMatrix(rotMat);
  towerShaft.castShadow = true;
  towerShaft.receiveShadow = true;
  ctx.group.add(towerShaft);

  const towerBooth = new THREE.Mesh(boxGeo, pitGlassMat);
  towerBooth.scale.set(towerDepthM * 1.15, 3.0, 11.6);
  towerBooth.position.set(towerCenter.x, towerCenter.y + 12.6, towerCenter.z);
  towerBooth.quaternion.setFromRotationMatrix(rotMat);
  ctx.group.add(towerBooth);

  const towerRoof = new THREE.Mesh(boxGeo, pitRoofMat);
  towerRoof.scale.set(towerDepthM * 1.30, 0.55, 12.4);
  towerRoof.position.set(towerCenter.x, towerCenter.y + 14.4, towerCenter.z);
  towerRoof.quaternion.setFromRotationMatrix(rotMat);
  ctx.group.add(towerRoof);

  // Elevated FIA Podium balcony on upper terrace strictly behind pit-lane front edge (reuses existing materials = 0 extra draw calls)
  if (
    ctx.circuitId === 'spa_francorchamps' ||
    ctx.circuitId === 'monza' ||
    ctx.circuitId === 'red_bull_ring' ||
    ctx.circuitId === 'gp_strecke' ||
    ctx.circuitId === '24h'
  ) {
    const podiumName =
      ctx.circuitId === 'spa_francorchamps'
        ? 'Spa_F1_Podium'
        : ctx.circuitId === 'monza'
          ? 'Monza_F1_Podium'
          : ctx.circuitId === 'red_bull_ring'
            ? 'RBR_F1_Podium'
            : 'Nurb_F1_Podium';
    const podiumFrontOff = towerPitPose ? towerPitPose.widthM * 0.5 + 2.0 : frontLatM;
    const isMonza = ctx.circuitId === 'monza';
    const podiumCenter = towerBasePose.position
      .clone()
      .addScaledVector(towerPitDir, podiumFrontOff + (isMonza ? 0.65 : 1.35));
    const podiumY = podiumCenter.y + 8.55;

    const podiumDeck = new THREE.Mesh(boxGeo, pitConcreteMat);
    podiumDeck.name = podiumName;
    podiumDeck.scale.set(isMonza ? 3.2 : 2.4, 0.34, isMonza ? 12.2 : 10.5);
    podiumDeck.position.set(podiumCenter.x, podiumY, podiumCenter.z);
    podiumDeck.quaternion.setFromRotationMatrix(rotMat);
    ctx.group.add(podiumDeck);

    const railPos = podiumCenter.clone().addScaledVector(towerPitDir, isMonza ? -1.48 : -1.08);
    const podiumRail = new THREE.Mesh(boxGeo, pitGlassMat);
    podiumRail.scale.set(0.10, 1.05, isMonza ? 12.0 : 10.3);
    podiumRail.position.set(railPos.x, podiumY + 0.68, railPos.z);
    podiumRail.quaternion.setFromRotationMatrix(rotMat);
    ctx.group.add(podiumRail);

    const backdropPos = podiumCenter.clone().addScaledVector(towerPitDir, isMonza ? 1.35 : 1.05);
    const podiumBackdrop = new THREE.Mesh(boxGeo, pitRoofMat);
    podiumBackdrop.scale.set(0.24, 2.55, 8.2);
    podiumBackdrop.position.set(backdropPos.x, podiumY + 1.44, backdropPos.z);
    podiumBackdrop.quaternion.setFromRotationMatrix(rotMat);
    ctx.group.add(podiumBackdrop);

    // 3-step P1 / P2 / P3 podium rostrum blocks (P1 central tallest, P2 left, P3 right)
    const rostrumSpecs: Array<[number, number]> = [
      [0, 0.78],
      [-1.55, 0.56],
      [1.55, 0.44],
    ];
    for (const [zOff, rH] of rostrumSpecs) {
      const rPos = podiumCenter
        .clone()
        .addScaledVector(towerPitDir, -0.15)
        .addScaledVector(towerTan, zOff);
      const step = new THREE.Mesh(boxGeo, zOff === 0 ? pitTrimMat : pitConcreteMat);
      step.scale.set(0.95, rH, 1.25);
      step.position.set(rPos.x, podiumY + 0.17 + rH * 0.5, rPos.z);
      step.quaternion.setFromRotationMatrix(rotMat);
      ctx.group.add(step);
    }
  }

  return bays;
}

function getWrappedSpanM(startM: number, endM: number, totalLengthM: number): number {
  const s = ((startM % totalLengthM) + totalLengthM) % totalLengthM;
  const e = ((endM % totalLengthM) + totalLengthM) % totalLengthM;
  return s <= e ? e - s : totalLengthM - s + e;
}

/**
 * Evaluates a point on the banked & crowned physical track surface at `distM`
 * and driver-right lateral offset (`+` = driver right, `-` = driver left).
 * Beyond the road edge (`|driverRightOffsetM| > halfW`), continues banking across
 * the kerb width and flattens horizontally on the verge to match TrackMeshGenerator.
 */
function sampleBankedTrackSurface(
  ctx: ModularBuildContext,
  distM: number,
  driverRightOffsetM: number
): {
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  driverRight: THREE.Vector3;
  halfW: number;
} {
  const pose = ctx.samplePoseAtWrappedDistance(ctx.samples, distM, ctx.totalLengthM);
  const tangent = pose.tangent.clone();
  const hTan = new THREE.Vector3(tangent.x, 0, tangent.z);
  if (hTan.lengthSq() < 1e-6) hTan.set(0, 0, 1);
  else hTan.normalize();
  const driverRight = new THREE.Vector3(-hTan.z, 0, hTan.x).normalize();

  const halfW = (pose.trackWidth || 12) * 0.5;
  const absLat = Math.abs(driverRightOffsetM);
  const clampedBankLat =
    Math.sign(driverRightOffsetM) * Math.min(absLat, halfW + 1.45);
  const bankY = pose.hasSignedBanking
    ? -Math.sin(pose.bankingRad ?? 0) * clampedBankLat
    : 0;
  const uNorm = Math.min(1, absLat / Math.max(1, halfW));
  const crownY =
    absLat <= halfW
      ? (pose.crownHeightM ?? 0) * Math.max(0, 1 - uNorm * uNorm)
      : 0;

  const pos = pose.position.clone().addScaledVector(driverRight, driverRightOffsetM);
  pos.y += bankY + crownY;
  return { pos, tangent: hTan, driverRight, halfW };
}

function buildSurfaceRibbonGeometry(
  ctx: ModularBuildContext,
  startM: number,
  endM: number,
  innerLatDrFn: (distM: number, halfW: number) => number,
  outerLatDrFn: (distM: number, halfW: number) => number,
  innerYOffsetM: number,
  outerYOffsetM: number,
  stepM = 3.0
): THREE.BufferGeometry {
  const span = Math.max(0.5, getWrappedSpanM(startM, endM, ctx.totalLengthM));
  const segs = Math.max(2, Math.ceil(span / stepM));
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const aPt = new THREE.Vector3();
  const bPt = new THREE.Vector3();

  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const d = startM + span * f;
    const center = ctx.samplePoseAtWrappedDistance(ctx.samples, d, ctx.totalLengthM);
    const hw = (center.trackWidth || 12) * 0.5;
    const sA = sampleBankedTrackSurface(ctx, d, innerLatDrFn(d, hw));
    const sB = sampleBankedTrackSurface(ctx, d, outerLatDrFn(d, hw));
    aPt.copy(sA.pos);
    bPt.copy(sB.pos);
    aPt.y += innerYOffsetM;
    bPt.y += outerYOffsetM;

    positions.push(aPt.x, aPt.y, aPt.z, bPt.x, bPt.y, bPt.z);
    uvs.push(0, f * span * 0.25, 1, f * span * 0.25);
  }

  for (let i = 0; i < segs; i++) {
    const r0 = i * 2;
    const r1 = r0 + 2;
    const sCheck = sampleBankedTrackSurface(ctx, startM, 0);
    const p0 = new THREE.Vector3(positions[r0 * 3], positions[r0 * 3 + 1], positions[r0 * 3 + 2]);
    const p1 = new THREE.Vector3(positions[(r0 + 1) * 3], positions[(r0 + 1) * 3 + 1], positions[(r0 + 1) * 3 + 2]);
    const p2 = new THREE.Vector3(positions[r1 * 3], positions[r1 * 3 + 1], positions[r1 * 3 + 2]);
    const e1 = new THREE.Vector3().subVectors(p1, p0);
    const e2 = new THREE.Vector3().subVectors(p2, p0);
    const crossY = new THREE.Vector3().crossVectors(e1, e2).y;
    if (crossY >= 0 || Math.abs(sCheck.tangent.lengthSq()) < 0) {
      indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    } else {
      indices.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildTransverseLineGeometry(
  ctx: ModularBuildContext,
  distM: number,
  lineDepthM: number,
  yOffsetM: number,
  edgeInsetM = 0.22,
  lateralSegs = 8
): THREE.BufferGeometry {
  const center = ctx.samplePoseAtWrappedDistance(ctx.samples, distM, ctx.totalLengthM);
  const halfW = Math.max(1.5, (center.trackWidth || 12) * 0.5 - edgeInsetM);
  const halfDepth = lineDepthM * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= lateralSegs; i++) {
    const u = i / lateralSegs;
    const latDr = THREE.MathUtils.lerp(-halfW, halfW, u);
    const back = sampleBankedTrackSurface(ctx, distM - halfDepth, latDr).pos;
    const front = sampleBankedTrackSurface(ctx, distM + halfDepth, latDr).pos;
    positions.push(
      back.x, back.y + yOffsetM, back.z,
      front.x, front.y + yOffsetM, front.z
    );
    uvs.push(u, 0, u, 1);
  }

  for (let i = 0; i < lateralSegs; i++) {
    const a = i * 2;
    const b = a + 2;
    const p0 = new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]);
    const p1 = new THREE.Vector3(positions[(a + 1) * 3], positions[(a + 1) * 3 + 1], positions[(a + 1) * 3 + 2]);
    const p2 = new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]);
    const crossY = new THREE.Vector3()
      .crossVectors(new THREE.Vector3().subVectors(p1, p0), new THREE.Vector3().subVectors(p2, p0))
      .y;
    if (crossY >= 0) {
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    } else {
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildGridBoxQuad(
  ctx: ModularBuildContext,
  distStartM: number,
  distEndM: number,
  latLeftDr: number,
  latRightDr: number,
  yOffsetM: number
): THREE.BufferGeometry {
  const p0 = sampleBankedTrackSurface(ctx, distStartM, latLeftDr).pos;
  const p1 = sampleBankedTrackSurface(ctx, distStartM, latRightDr).pos;
  const p2 = sampleBankedTrackSurface(ctx, distEndM, latRightDr).pos;
  const p3 = sampleBankedTrackSurface(ctx, distEndM, latLeftDr).pos;
  p0.y += yOffsetM;
  p1.y += yOffsetM;
  p2.y += yOffsetM;
  p3.y += yOffsetM;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        p0.x, p0.y, p0.z,
        p1.x, p1.y, p1.z,
        p2.x, p2.y, p2.z,
        p3.x, p3.y, p3.z,
      ],
      3
    )
  );
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  const crossY = new THREE.Vector3()
    .crossVectors(new THREE.Vector3().subVectors(p1, p0), new THREE.Vector3().subVectors(p3, p0))
    .y;
  if (crossY >= 0) {
    geo.setIndex([0, 1, 2, 0, 2, 3]);
  } else {
    geo.setIndex([0, 2, 1, 0, 3, 2]);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildSausageKerbGeometry(
  ctx: ModularBuildContext,
  startM: number,
  endM: number,
  driverSide: 'left' | 'right',
  offsetFromEdgeM: number,
  widthM: number,
  heightM: number
): { geometry: THREE.BufferGeometry; colliderCenter: THREE.Vector3; colliderLen: number; colliderYaw: number } {
  const span = Math.max(2.0, getWrappedSpanM(startM, endM, ctx.totalLengthM));
  const segs = Math.max(4, Math.ceil(span / 1.5));
  const sign = driverSide === 'right' ? 1 : -1;
  const hw = widthM * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // 4-point chamfered trapezoidal arch across width: innerBase, innerTop, outerTop, outerBase
  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const d = startM + span * f;
    const ramp =
      Math.min(1, (f * span) / Math.min(2.0, span * 0.35)) *
      Math.min(1, ((1 - f) * span) / Math.min(2.0, span * 0.35));
    const h = heightM * Math.max(0.08, Math.sin(ramp * Math.PI * 0.5));
    const centerPose = ctx.samplePoseAtWrappedDistance(ctx.samples, d, ctx.totalLengthM);
    const roadHalfW = (centerPose.trackWidth || 12) * 0.5;
    const centerLatDr = sign * (roadHalfW + offsetFromEdgeM);

    const pIB = sampleBankedTrackSurface(ctx, d, centerLatDr - sign * hw).pos;
    const pIT = sampleBankedTrackSurface(ctx, d, centerLatDr - sign * hw * 0.45).pos;
    const pOT = sampleBankedTrackSurface(ctx, d, centerLatDr + sign * hw * 0.45).pos;
    const pOB = sampleBankedTrackSurface(ctx, d, centerLatDr + sign * hw).pos;
    pIT.y += h;
    pOT.y += h;

    positions.push(
      pIB.x, pIB.y + 0.005, pIB.z,
      pIT.x, pIT.y + 0.005, pIT.z,
      pOT.x, pOT.y + 0.005, pOT.z,
      pOB.x, pOB.y + 0.005, pOB.z
    );
    uvs.push(0, f * span * 0.5, 0.33, f * span * 0.5, 0.67, f * span * 0.5, 1, f * span * 0.5);
  }

  for (let i = 0; i < segs; i++) {
    const a = i * 4;
    const b = a + 4;
    for (let k = 0; k < 3; k++) {
      const p0 = new THREE.Vector3(positions[(a + k) * 3], positions[(a + k) * 3 + 1], positions[(a + k) * 3 + 2]);
      const p1 = new THREE.Vector3(positions[(a + k + 1) * 3], positions[(a + k + 1) * 3 + 1], positions[(a + k + 1) * 3 + 2]);
      const p2 = new THREE.Vector3(positions[(b + k) * 3], positions[(b + k) * 3 + 1], positions[(b + k) * 3 + 2]);
      const crossY = new THREE.Vector3()
        .crossVectors(new THREE.Vector3().subVectors(p1, p0), new THREE.Vector3().subVectors(p2, p0))
        .y;
      if (crossY >= 0) {
        indices.push(a + k, a + k + 1, b + k, a + k + 1, b + k + 1, b + k);
      } else {
        indices.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const midDist = startM + span * 0.5;
  const midCenter = ctx.samplePoseAtWrappedDistance(ctx.samples, midDist, ctx.totalLengthM);
  const midRoadHW = (midCenter.trackWidth || 12) * 0.5;
  const midSample = sampleBankedTrackSurface(ctx, midDist, sign * (midRoadHW + offsetFromEdgeM));
  const colliderYaw = Math.atan2(midSample.tangent.x, midSample.tangent.z);
  return {
    geometry: geo,
    colliderCenter: midSample.pos,
    colliderLen: span,
    colliderYaw,
  };
}

/**
 * Builds Phase 2 modular track details using shared materials so mergeStaticGroupByMaterial
 * keeps total draw calls low (<= 60):
 * - 3D yellow/orange FIA sausage kerbs with Rapier cuboid colliders
 * - Matte green Astroturf / greencrete strips behind exit kerbs
 * - Banked FIA F1 starting grid + optional historic Endurance starting grid
 * - DRS detection/activation lines and matte glare-free DRS sideboards
 */
export function buildPhase2TrackMarkingsAndSpecialKerbs(
  ctx: ModularBuildContext,
  features: CircuitFeatures
): Phase2TrackDetailStats {
  const stats: Phase2TrackDetailStats = {
    sausageKerbCount: 0,
    astroStripCount: 0,
    f1GridBoxCount: 0,
    secondaryGridBoxCount: 0,
    drsZoneCount: 0,
    drsBoardCount: 0,
  };

  const highDetailGrid =
    features.circuitId === 'spa_francorchamps' ||
    features.circuitId === 'monza' ||
    features.circuitId === 'red_bull_ring';
  const hasAny =
    Boolean(features.sausageKerbs?.length) ||
    Boolean(features.astroStrips?.length) ||
    Boolean(features.drsZones?.length) ||
    Boolean(features.secondaryGrid) ||
    highDetailGrid;
  if (!hasAny) return stats;

  const sausageMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.55,
    metalness: 0.05,
    name: 'Sausage_Kerb_Yellow',
  });
  const astroMat = new THREE.MeshStandardMaterial({
    color: 0x1e6b35,
    roughness: 0.95,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    name: 'AstroTurf_Green_Strip',
  });
  const whitePaintMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.85,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    name: 'Track_Marking_White_Paint',
  });
  const yellowPaintMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.85,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    name: 'Track_Marking_Yellow_Paint',
  });
  const greenPaintMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    roughness: 0.85,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    name: 'Track_Marking_Green_Paint',
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.72,
    metalness: 0.55,
    name: 'DRS_Board_Post',
  });
  ctx.materials.push(sausageMat, astroMat, whitePaintMat, yellowPaintMat, greenPaintMat, postMat);

  // 1. 3D Yellow/Orange FIA Sausage Kerbs (+ Rapier cuboid colliders)
  if (features.sausageKerbs && features.sausageKerbs.length > 0) {
    for (let i = 0; i < features.sausageKerbs.length; i++) {
      const sk = features.sausageKerbs[i];
      const widthM = sk.widthM ?? 0.44;
      const heightM = sk.heightM ?? 0.075;
      const offsetFromEdgeM = Math.max(1.45, sk.offsetFromEdgeM);
      const { geometry, colliderCenter, colliderLen, colliderYaw } = buildSausageKerbGeometry(
        ctx,
        sk.startM,
        sk.endM,
        sk.driverSide,
        offsetFromEdgeM,
        widthM,
        heightM
      );
      const mesh = new THREE.Mesh(geometry, sausageMat);
      mesh.name = `Modular_Sausage_Kerb_${i + 1}`;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData = { surface: 'rumble_kerb', phase2: 'sausage_kerb' };
      ctx.group.add(mesh);

      // Exact curved trimesh collider matching the visual sausage kerb geometry (never cuts a straight chord across curved apexes!)
      const posAttr = geometry.getAttribute('position');
      const idxAttr = geometry.getIndex();
      if (posAttr && idxAttr && idxAttr.count >= 3) {
        const verts = new Float32Array(posAttr.array);
        // Slightly recess skirt bottom and keep smooth apex relief (capped +0.06m max)
        const inds = new Uint32Array(idxAttr.array);
        const col = ctx.rapierWorld.createCollider(
          RAPIER.ColliderDesc.trimesh(verts, inds).setFriction(0.78)
        );
        (col as any).userData = { surface: 'rumble_kerb', phase2: 'sausage_kerb' };
        ctx.colliders.push(col);
      } else {
        const halfH = Math.min(0.036, heightM * 0.48);
        const rb = ctx.rapierWorld.createRigidBody(
          RAPIER.RigidBodyDesc.fixed()
            .setTranslation(colliderCenter.x, colliderCenter.y + halfH, colliderCenter.z)
            .setRotation({
              x: 0,
              y: Math.sin(colliderYaw * 0.5),
              z: 0,
              w: Math.cos(colliderYaw * 0.5),
            })
        );
        const col = ctx.rapierWorld.createCollider(
          RAPIER.ColliderDesc.cuboid(widthM * 0.48, halfH, Math.max(0.8, colliderLen * 0.46)).setFriction(0.78),
          rb
        );
        (col as any).userData = { surface: 'rumble_kerb', phase2: 'sausage_kerb' };
        ctx.colliders.push(col);
      }
      stats.sausageKerbCount++;
    }
  }

  // 2. Matte Green Astroturf / Greencrete Exit Strips
  if (features.astroStrips && features.astroStrips.length > 0) {
    for (let i = 0; i < features.astroStrips.length; i++) {
      const strip = features.astroStrips[i];
      const sign = strip.driverSide === 'right' ? 1 : -1;
      const midDist = 0.5 * (strip.startM + strip.endM);
      const kerbZone = getExplicitKerbZoneAt(features, midDist, strip.driverSide, ctx.totalLengthM);
      const kerbClear = kerbZone ? (kerbZone.widthM ?? 1.35) + 0.04 : 1.25;
      const innerOff = Math.max(1.25, kerbClear, strip.innerOffsetM);
      const geo = buildSurfaceRibbonGeometry(
        ctx,
        strip.startM,
        strip.endM,
        (_d, hw) => sign * (hw + innerOff),
        (_d, hw) => sign * (hw + innerOff + strip.widthM),
        0.022,
        0.012,
        3.0
      );
      const mesh = new THREE.Mesh(geo, astroMat);
      mesh.name = `Modular_Astro_Strip_${i + 1}`;
      mesh.receiveShadow = true;
      mesh.userData = { phase2: 'astro_strip' };
      ctx.group.add(mesh);
      stats.astroStripCount++;
    }
  }

  // Helper: build a crisp banked U-shaped starting grid box facing forward (+distance)
  const addStartingGrid = (
    labelPrefix: string,
    startLineM: number,
    slotCount: number,
    spacingM: number,
    staggerM: number,
    markPoleYellow: boolean
  ): number => {
    const boxHalfW = 1.05;
    const lineW = 0.16;
    const sideLenM = 2.4;
    const yOff = 0.014;
    let built = 0;
    for (let slot = 0; slot < slotCount; slot++) {
      const frontM = startLineM - 6.0 - slot * spacingM;
      const latCenter = slot % 2 === 0 ? staggerM : -staggerM;
      const mat = markPoleYellow && slot === 0 ? yellowPaintMat : whitePaintMat;

      // Front transverse bar
      const frontGeo = buildGridBoxQuad(
        ctx,
        frontM - lineW,
        frontM,
        latCenter - boxHalfW,
        latCenter + boxHalfW,
        yOff
      );
      const frontMesh = new THREE.Mesh(frontGeo, mat);
      frontMesh.name = `${labelPrefix}_Box_${slot + 1}`;
      frontMesh.receiveShadow = true;
      ctx.group.add(frontMesh);

      // Left & right longitudinal side bars extending backward behind front bar
      const leftGeo = buildGridBoxQuad(
        ctx,
        frontM - sideLenM,
        frontM - lineW,
        latCenter - boxHalfW,
        latCenter - boxHalfW + lineW,
        yOff
      );
      const rightGeo = buildGridBoxQuad(
        ctx,
        frontM - sideLenM,
        frontM - lineW,
        latCenter + boxHalfW - lineW,
        latCenter + boxHalfW,
        yOff
      );
      const lMesh = new THREE.Mesh(leftGeo, mat);
      const rMesh = new THREE.Mesh(rightGeo, mat);
      lMesh.receiveShadow = true;
      rMesh.receiveShadow = true;
      ctx.group.add(lMesh, rMesh);
      built++;
    }
    return built;
  };

  // 3. Staggered Banked FIA F1 Starting Grid (for circuits using 3D grid decals)
  if (
    features.circuitId === 'spa_francorchamps' ||
    features.circuitId === 'monza' ||
    features.circuitId === 'red_bull_ring'
  ) {
    stats.f1GridBoxCount = addStartingGrid('Modular_F1_Grid', 0, 20, 8.0, 2.8, true);
  }

  // 4. Historic Secondary Endurance Starting Grid (e.g. Spa downhill between La Source & Eau Rouge)
  if (features.secondaryGrid) {
    const sg = features.secondaryGrid;
    stats.secondaryGridBoxCount = addStartingGrid(
      'Modular_Endurance_Grid',
      sg.startLineM,
      sg.slotCount,
      sg.spacingM,
      sg.staggerM ?? 2.6,
      false
    );
  }

  // 5. DRS Detection & Activation Lines + Glare-Free DRS Sideboards
  if (features.drsZones && features.drsZones.length > 0) {
    const drsBoardMat = ctx.makeSignMaterial(
      'DRS_Board',
      (c) => {
        c.fillStyle = '#0f172a';
        c.fillRect(0, 0, c.canvas.width, c.canvas.height);
        c.strokeStyle = '#22c55e';
        c.lineWidth = Math.max(6, Math.round(c.canvas.height * 0.08));
        c.strokeRect(
          c.lineWidth * 0.5,
          c.lineWidth * 0.5,
          c.canvas.width - c.lineWidth,
          c.canvas.height - c.lineWidth
        );
        c.fillStyle = '#f8fafc';
        c.font = `900 ${Math.round(c.canvas.height * 0.56)}px "Arial Narrow", system-ui, sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('DRS', c.canvas.width * 0.5, c.canvas.height * 0.54);
      },
      0x22c55e
    );
    const boardGeo = new THREE.PlaneGeometry(1.8, 0.9);
    const backGeo = new THREE.PlaneGeometry(1.8, 0.9);
    backGeo.rotateY(Math.PI);
    const postGeo = new THREE.BoxGeometry(0.1, 1.85, 0.1);
    const up = new THREE.Vector3(0, 1, 0);

    for (const zone of features.drsZones) {
      // Yellow transverse DRS Detection line (+14 mm)
      const detGeo = buildTransverseLineGeometry(ctx, zone.detectionM, 0.34, 0.014, 0.24, 8);
      const detMesh = new THREE.Mesh(detGeo, yellowPaintMat);
      detMesh.name = `Modular_DRS_Detection_Line_${zone.id}`;
      detMesh.receiveShadow = true;
      ctx.group.add(detMesh);

      // Green transverse DRS Activation line (+14 mm)
      const actGeo = buildTransverseLineGeometry(ctx, zone.activationM, 0.36, 0.014, 0.24, 8);
      const actMesh = new THREE.Mesh(actGeo, greenPaintMat);
      actMesh.name = `Modular_DRS_Activation_Line_${zone.id}`;
      actMesh.receiveShadow = true;
      ctx.group.add(actMesh);

      // Matte glare-free DRS sideboard outside track edge at Activation line
      const boardSide = zone.boardDriverSide ?? 'left';
      const sign = boardSide === 'right' ? 1 : -1;
      const actCenter = ctx.samplePoseAtWrappedDistance(ctx.samples, zone.activationM, ctx.totalLengthM);
      const boardLatDr = sign * ((actCenter.trackWidth || 12) * 0.5 + 2.65);
      const bSample = sampleBankedTrackSurface(ctx, zone.activationM, boardLatDr);
      const faceFwd = bSample.tangent.clone().negate().normalize();
      const faceRight = new THREE.Vector3().crossVectors(up, faceFwd).normalize();
      const rotMat = new THREE.Matrix4().makeBasis(faceRight, up, faceFwd);

      const boardFront = new THREE.Mesh(boardGeo, drsBoardMat);
      boardFront.name = `Modular_DRS_Board_${zone.id}`;
      boardFront.position.set(bSample.pos.x, bSample.pos.y + 1.45, bSample.pos.z);
      boardFront.quaternion.setFromRotationMatrix(rotMat);
      ctx.group.add(boardFront);

      const boardBack = new THREE.Mesh(backGeo, postMat);
      boardBack.position.copy(boardFront.position);
      boardBack.quaternion.copy(boardFront.quaternion);
      ctx.group.add(boardBack);

      for (const sideOff of [-0.62, 0.62]) {
        const pPos = bSample.pos.clone().addScaledVector(faceRight, sideOff);
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(pPos.x, pPos.y + 0.9, pPos.z);
        post.quaternion.setFromRotationMatrix(rotMat);
        ctx.group.add(post);
      }

      stats.drsZoneCount++;
      stats.drsBoardCount++;
    }
  }

  return stats;
}
