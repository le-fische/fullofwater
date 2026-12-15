import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  BarrierAssetStyle,
  CircuitBarrierZone,
  CircuitFeatures,
  CircuitPitLaneConfig,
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
}

export interface ModularBuildContext {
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

    // 4 vertices per cross section: 0=BL, 1=BR, 2=TR, 3=TL
    positions.push(pBL.x, pBL.y - 0.12, pBL.z);
    positions.push(pBR.x, pBR.y - 0.12, pBR.z);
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

function lookupBarrierOffsetAtDist(
  distM: number,
  side: 'left' | 'right',
  features: CircuitFeatures,
  totalLengthM: number,
  fallbackTrackWidth: number
): number {
  const arr = side === 'right' ? features.leftBarrierM : features.rightBarrierM;
  if (!arr || arr.length === 0 || totalLengthM <= 0) {
    return fallbackTrackWidth * 0.5 + 3.0;
  }
  const frac = (((distM % totalLengthM) + totalLengthM) % totalLengthM) / totalLengthM;
  const idx = Math.max(0, Math.min(arr.length - 1, Math.round(frac * (arr.length - 1))));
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
  for (let i = 0; i < pts.length - 1; i += stridePoints) {
    const p0 = pts[i];
    const p1 = pts[Math.min(pts.length - 1, i + stridePoints)];
    const seg = new THREE.Vector3().subVectors(p1, p0);
    const len = seg.length();
    if (len < 0.25) continue;
    seg.normalize();
    const mid = new THREE.Vector3().lerpVectors(p0, p1, 0.5);
    const yaw = Math.atan2(seg.x, seg.z);
    const rb = rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(mid.x, mid.y + heightM * 0.5, mid.z)
        .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
    );
    const col = RAPIER.ColliderDesc.cuboid(halfWidthM, heightM * 0.55, len * 0.56).setFriction(0.6);
    colliders.push(rapierWorld.createCollider(col, rb));
  }
}

/**
 * Builds modular FIA barrier zones (concrete walls, wire catch fences, tyre stacks,
 * and FIA pitwall openings + timing stands) from circuit features.
 */
export function buildModularBarrierZones(
  ctx: ModularBuildContext,
  features: CircuitFeatures
): void {
  const zones: CircuitBarrierZone[] | undefined = features.barrierZones;
  if (!zones || zones.length === 0) return;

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

  for (let zi = 0; zi < zones.length; zi++) {
    const zone = zones[zi];
    const sides: Array<'left' | 'right'> =
      zone.driverSide === 'both' ? ['left', 'right'] : [zone.driverSide];

    for (const side of sides) {
      const style: BarrierAssetStyle = zone.style;
      const stepM = style === 'tyre_wall' ? 2.4 : 4.0;
      const dists = buildWrappedDistanceSequence(zone.startM, zone.endM, ctx.totalLengthM, stepM);
      const pts: THREE.Vector3[] = [];
      const tangents: THREE.Vector3[] = [];
      const sidesVec: THREE.Vector3[] = [];

      for (const d of dists) {
        const pose = ctx.samplePoseAtWrappedDistance(ctx.samples, d, ctx.totalLengthM);
        const fwd = pose.tangent.clone().normalize();
        const driverRight = new THREE.Vector3().crossVectors(fwd, up).normalize();
        const latVec = side === 'right' ? driverRight : driverRight.clone().negate();

        let offsetM = zone.offsetM;
        if (offsetM === undefined) {
          offsetM = lookupBarrierOffsetAtDist(
            d,
            side,
            features,
            ctx.totalLengthM,
            pose.trackWidth
          );
        }
        pts.push(pose.position.clone().addScaledVector(latVec, offsetM));
        tangents.push(fwd);
        sidesVec.push(latVec);
      }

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
      } else if (style === 'concrete_catch_fence') {
        const baseH = 1.12;
        const fenceTopH = zone.heightM ?? 3.65;
        const baseMesh = new THREE.Mesh(
          buildExtrudedBarrierStripGeometry(pts, 0.36, 0.24, baseH),
          concreteWallMat
        );
        baseMesh.name = `Modular_CatchFenceBase_${zi}_${side}`;
        baseMesh.castShadow = true;
        baseMesh.receiveShadow = true;
        ctx.group.add(baseMesh);

        const fencePanel = new THREE.Mesh(
          buildCatchFenceMeshPanelGeometry(pts, baseH, fenceTopH),
          wireMeshMat
        );
        fencePanel.name = `Modular_CatchFenceMesh_${zi}_${side}`;
        ctx.group.add(fencePanel);

        // Galvanized steel upright stanchions + top rail
        for (let k = 0; k < pts.length; k++) {
          const post = new THREE.Mesh(postGeo, stanchionMat);
          post.scale.set(0.09, fenceTopH - baseH + 0.15, 0.09);
          post.position.set(pts[k].x, pts[k].y + baseH + (fenceTopH - baseH) * 0.5, pts[k].z);
          post.quaternion.setFromRotationMatrix(buildBasis(tangents[k]));
          ctx.group.add(post);
        }
        const topRail = new THREE.Mesh(
          buildExtrudedBarrierStripGeometry(
            pts.map((p) => new THREE.Vector3(p.x, p.y + fenceTopH - 0.06, p.z)),
            0.05,
            0.05,
            0.09
          ),
          stanchionMat
        );
        topRail.name = `Modular_CatchFenceRail_${zi}_${side}`;
        ctx.group.add(topRail);

        createBarrierCollidersAlongPath(ctx.rapierWorld, ctx.colliders, pts, 0.38, baseH, 1);
      } else if (style === 'tyre_wall') {
        const stackHeightM = zone.heightM ?? 0.96;
        const tiers = Math.max(1, Math.round(stackHeightM / 0.48));
        // Outer high-density conveyor belt absorber + stepped red/white tyre stacks
        const belt = new THREE.Mesh(
          buildExtrudedBarrierStripGeometry(pts, 0.44, 0.42, tiers * 0.48),
          tyreRedMat
        );
        belt.name = `Modular_TyreWallBelt_${zi}_${side}`;
        belt.castShadow = true;
        belt.receiveShadow = true;
        ctx.group.add(belt);

        for (let k = 0; k < pts.length - 1; k++) {
          const mid = new THREE.Vector3().lerpVectors(pts[k], pts[k + 1], 0.5);
          const colorRed = Math.floor(k / 2) % 2 === 0;
          const tyreMat = colorRed ? tyreRedMat : tyreWhiteMat;
          for (let t = 0; t < tiers; t++) {
            const stack = new THREE.Mesh(tyreGeo, tyreMat);
            stack.position.set(
              mid.x + sidesVec[k].x * 0.12,
              mid.y + 0.24 + t * 0.46,
              mid.z + sidesVec[k].z * 0.12
            );
            ctx.group.add(stack);
          }
        }
        createBarrierCollidersAlongPath(ctx.rapierWorld, ctx.colliders, pts, 0.48, tiers * 0.48, 2);
      } else if (style === 'pit_wall_fia') {
        // FIA Pitwall: debris catch-fence mesh on top of pitwall + signalling openings + team stands
        const wallH = 1.05;
        const fenceTopH = zone.heightM ?? 3.35;
        const fencePanel = new THREE.Mesh(
          buildCatchFenceMeshPanelGeometry(pts, wallH, fenceTopH),
          wireMeshMat
        );
        fencePanel.name = `Modular_PitWallCatchFence_${zi}_${side}`;
        ctx.group.add(fencePanel);

        // Overhead pitwall top rail & stanchions leaving clean 4m signalling cutout gaps every 20m
        for (let k = 0; k < pts.length; k++) {
          const post = new THREE.Mesh(postGeo, stanchionMat);
          post.scale.set(0.08, fenceTopH - wallH + 0.12, 0.08);
          post.position.set(pts[k].x, pts[k].y + wallH + (fenceTopH - wallH) * 0.5, pts[k].z);
          post.quaternion.setFromRotationMatrix(buildBasis(tangents[k]));
          ctx.group.add(post);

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
      } else if (style === 'armco') {
        const armcoMesh = new THREE.Mesh(
          buildExtrudedBarrierStripGeometry(pts, 0.14, 0.14, 0.85),
          stanchionMat
        );
        armcoMesh.name = `Modular_Armco_${zi}_${side}`;
        ctx.group.add(armcoMesh);
        createBarrierCollidersAlongPath(ctx.rapierWorld, ctx.colliders, pts, 0.2, 0.85, 2);
      }

      // Skip barriers right inside any configured open pit zone cutout if needed
      void isDistanceInWrappedRange;
    }
  }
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
  const bayLen = Math.min(27.6, pit.stallSpacingM * 0.985);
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
  const pitShutterMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.80,
    metalness: 0.15,
    envMapIntensity: 0.06,
    name: 'Modular_PitBuilding_Shutters',
  });
  const pitGlassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.38,
    metalness: 0.35,
    envMapIntensity: 0.15,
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

    // Outward spawn direction pointing out of garage toward pit fast lane and angled toward pit exit
    const outwardDir = pitDir.clone().negate();
    const spawnForward = outwardDir
      .clone()
      .multiplyScalar(0.92)
      .addScaledVector(tangent, 0.39)
      .normalize();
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

  return bays;
}
