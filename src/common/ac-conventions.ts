import * as THREE from 'three';
import type { CircuitFeatures } from './circuit-features';
import type { SplinePoint } from '../host/streaming/centerline';

export const AC_COLLISION_PREFIXES = {
  road: '1ROAD_',
  kerb: '1KERB_',
  grass: '1GRASS_',
  sand: '1SAND_',
  wall: '1WALL_',
} as const;

export interface AcCollisionEntry {
  name: string;
  surface: keyof typeof AC_COLLISION_PREFIXES;
  category: string;
}

export interface AcHelperTransform {
  name: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  forward: [number, number, number];
  determinant: number;
}

export interface TopologyCheckResult {
  vertexCount: number;
  triangleCount: number;
  drivableTriangleCount: number;
  invertedDrivableCount: number;
  nanInfCount: number;
  degenerateTriCount: number;
  upwardNormalRatio: number;
  ok: boolean;
}

/**
 * Generates the strict Assetto Corsa collision object naming manifest for Spa-Francorchamps.
 * Every collider name strictly starts with one of: 1ROAD_, 1KERB_, 1GRASS_, 1SAND_, 1WALL_.
 */
export function buildCircuitAcCollisionManifest(
  tagPrefix: string,
  features: CircuitFeatures,
  chunkCount: number,
  gravelTrapNames: readonly string[],
  terrainCategory: string,
  horizonCategory: string
): AcCollisionEntry[] {
  const entries: AcCollisionEntry[] = [];

  for (let i = 0; i < chunkCount; i++) {
    entries.push({
      name: `${AC_COLLISION_PREFIXES.road}${tagPrefix}_CHUNK_${i}`,
      surface: 'road',
      category: 'physical_road_mesh',
    });
  }
  entries.push({
    name: `${AC_COLLISION_PREFIXES.road}${tagPrefix}_PITLANE`,
    surface: 'road',
    category: 'surveyed_pit_roadway',
  });

  const kerbCount = features.kerbZones?.length ?? 0;
  for (let i = 0; i < kerbCount; i++) {
    entries.push({
      name: `${AC_COLLISION_PREFIXES.kerb}${tagPrefix}_${i}`,
      surface: 'kerb',
      category: 'fia_kerb',
    });
  }

  entries.push(
    { name: `${AC_COLLISION_PREFIXES.grass}${tagPrefix}_TERRAIN`, surface: 'grass', category: terrainCategory },
    { name: `${AC_COLLISION_PREFIXES.grass}${tagPrefix}_HORIZON_5KM`, surface: 'grass', category: horizonCategory }
  );

  for (const trap of gravelTrapNames) {
    entries.push({
      name: `${AC_COLLISION_PREFIXES.sand}${tagPrefix}_${trap}`,
      surface: 'sand',
      category: 'gravel_trap_2022_plus',
    });
  }

  entries.push(
    { name: `${AC_COLLISION_PREFIXES.wall}${tagPrefix}_PITWALL`, surface: 'wall', category: 'concrete_pitwall' },
    { name: `${AC_COLLISION_PREFIXES.wall}${tagPrefix}_TECPRO`, surface: 'wall', category: 'tecpro_barrier' },
    { name: `${AC_COLLISION_PREFIXES.wall}${tagPrefix}_TYRE`, surface: 'wall', category: 'tyre_wall' },
    { name: `${AC_COLLISION_PREFIXES.wall}${tagPrefix}_ARMCO`, surface: 'wall', category: 'triple_beam_armco' },
    { name: `${AC_COLLISION_PREFIXES.wall}${tagPrefix}_CATCHFENCE`, surface: 'wall', category: 'fia_catch_fence' }
  );

  return entries;
}

export function buildSpaAcCollisionManifest(
  features: CircuitFeatures,
  chunkCount = 4
): AcCollisionEntry[] {
  return buildCircuitAcCollisionManifest(
    'SPA',
    features,
    chunkCount,
    ['LA_SOURCE', 'RAIDILLON', 'LES_COMBES', 'BRUXELLES', 'POUHON', 'STAVELOT', 'BLANCHIMONT'],
    'ardennes_dem',
    'ardennes_horizon_ring'
  );
}

export function buildMonzaAcCollisionManifest(
  features: CircuitFeatures,
  chunkCount = 3
): AcCollisionEntry[] {
  return buildCircuitAcCollisionManifest(
    'MONZA',
    features,
    chunkCount,
    ['RETTIFILO', 'CURVA_GRANDE', 'ROGGIA', 'LESMO_1', 'LESMO_2', 'ASCARI', 'PARABOLICA'],
    'parco_di_monza_dem',
    'lombard_plain_horizon_ring'
  );
}

export function buildRbrAcCollisionManifest(
  features: CircuitFeatures,
  chunkCount = 3
): AcCollisionEntry[] {
  return buildCircuitAcCollisionManifest(
    'RBR',
    features,
    chunkCount,
    ['SCHLOSSGOLD_T4', 'T5_SWEEP', 'RAUCH_T6', 'WUERTH_T7', 'T8_EXIT', 'RINDT_T9', 'RED_BULL_MOBILE_T10'],
    'styrian_alps_dem',
    'styrian_alps_horizon_ring'
  );
}

function sampleRoadSurfacePose(
  samples: SplinePoint[],
  distM: number,
  latDriverRightM: number,
  totalLengthM: number
): { position: THREE.Vector3; forward: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 } {
  const wrapped = ((distM % totalLengthM) + totalLengthM) % totalLengthM;
  const stepM = totalLengthM / Math.max(1, samples.length);
  const fIdx = wrapped / Math.max(1e-3, stepM);
  const i0 = Math.floor(fIdx) % samples.length;
  const i1 = (i0 + 1) % samples.length;
  const frac = fIdx - Math.floor(fIdx);

  const p0 = samples[i0];
  const p1 = samples[i1];
  const center = new THREE.Vector3().lerpVectors(p0.position, p1.position, frac);
  const fwd = new THREE.Vector3().lerpVectors(p0.tangent, p1.tangent, frac).normalize();
  const hFwd = new THREE.Vector3(fwd.x, 0, fwd.z);
  if (hFwd.lengthSq() < 1e-6) hFwd.set(0, 0, 1);
  else hFwd.normalize();
  const dr = new THREE.Vector3(-hFwd.z, 0, hFwd.x).normalize();

  const halfW = THREE.MathUtils.lerp(p0.trackWidth || 13, p1.trackWidth || 13, frac) * 0.5;
  const bank = THREE.MathUtils.lerp(p0.bankingRad || 0, p1.bankingRad || 0, frac);
  const crown = THREE.MathUtils.lerp(p0.crownHeightM || 0, p1.crownHeightM || 0, frac);
  const useSigned = p0.hasSignedBanking || p1.hasSignedBanking;

  const pos = center.clone().addScaledVector(dr, latDriverRightM);
  const clampedLat = Math.sign(latDriverRightM) * Math.min(Math.abs(latDriverRightM), halfW + 1.45);
  if (useSigned) {
    pos.y += -Math.sin(bank) * clampedLat;
  }
  const uNorm = Math.min(1, Math.abs(latDriverRightM) / Math.max(1, halfW));
  if (Math.abs(latDriverRightM) <= halfW) {
    pos.y += crown * Math.max(0, 1 - uNorm * uNorm);
  }

  const worldUp = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(worldUp, fwd).normalize();
  const up = new THREE.Vector3().crossVectors(fwd, right).normalize();
  return { position: pos, forward: fwd, right, up };
}

function makeHelper(
  name: string,
  pos: THREE.Vector3,
  fwd: THREE.Vector3
): THREE.Object3D {
  const obj = new THREE.Object3D();
  obj.name = name;
  obj.position.copy(pos);
  const f = fwd.clone().normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(worldUp, f).normalize();
  const up = new THREE.Vector3().crossVectors(f, right).normalize();
  const m = new THREE.Matrix4().makeBasis(right, up, f);
  obj.quaternion.setFromRotationMatrix(m);
  obj.updateMatrix();
  return obj;
}

/**
 * Constructs all 47 Assetto Corsa empty helper objects for Circuit de Spa-Francorchamps:
 * - AC_START_0 .. AC_START_19 (20 staggered F1 grid boxes behind S/F)
 * - AC_PIT_0 .. AC_PIT_19 (20 pit-box positions along surveyed F1 pit lane)
 * - AC_TIME_0_L/R, AC_TIME_1_L/R, AC_TIME_2_L/R (3 sector timing gates)
 * - AC_HOTLAP_START_0 (rolling hotlap start on Blanchimont exit)
 */
export function buildCircuitAcHelpers(
  groupName: string,
  samples: SplinePoint[],
  features: CircuitFeatures,
  options: {
    sectorDistancesM: [number, number, number];
    hotlapStartM: number;
    defaultFirstStallM: number;
    defaultStallSpacingM: number;
  }
): THREE.Group {
  const group = new THREE.Group();
  group.name = groupName;

  const totalM =
    samples[samples.length - 1].distance +
    samples[samples.length - 1].position.distanceTo(samples[0].position);

  // 1. AC_START_0 .. AC_START_19 (8.0m longitudinal spacing, ±2.6m staggered)
  for (let i = 0; i < 20; i++) {
    const distM = totalM - 10.0 - i * 8.0;
    const latDr = i % 2 === 0 ? -2.6 : 2.6;
    const pose = sampleRoadSurfacePose(samples, distM, latDr, totalM);
    group.add(makeHelper(`AC_START_${i}`, pose.position, pose.forward));
  }

  // 2. AC_PIT_0 .. AC_PIT_19 (aligned to F1 pit boxes along surveyed roadwayPoints)
  const pit = features.pitLane;
  const firstStallM = pit?.firstStallM ?? options.defaultFirstStallM;
  const stallSpacingM = pit?.stallSpacingM ?? options.defaultStallSpacingM;
  const pitNodes = pit?.roadwayPoints ?? [];

  for (let i = 0; i < 20; i++) {
    const distM = ((firstStallM + i * stallSpacingM) % totalM + totalM) % totalM;
    let placed = false;
    if (pitNodes.length >= 2) {
      let bestIdx = 0;
      let bestDiff = Infinity;
      for (let k = 0; k < pitNodes.length; k++) {
        const raw = Math.abs(pitNodes[k].trackDistM - distM);
        const diff = Math.min(raw, totalM - raw);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = k;
        }
      }
      const prev = pitNodes[Math.max(0, bestIdx - 1)];
      const curr = pitNodes[bestIdx];
      const next = pitNodes[Math.min(pitNodes.length - 1, bestIdx + 1)];
      const fwd = new THREE.Vector3(next.x - prev.x, next.y - prev.y, next.z - prev.z).normalize();
      const dr = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();
      const pos = new THREE.Vector3(curr.x, curr.y, curr.z).addScaledVector(dr, curr.widthM * 0.18);
      group.add(makeHelper(`AC_PIT_${i}`, pos, fwd));
      placed = true;
    }
    if (!placed) {
      const fallback = sampleRoadSurfacePose(samples, distM, 14.4, totalM);
      group.add(makeHelper(`AC_PIT_${i}`, fallback.position, fallback.forward));
    }
  }

  // 3. Sector timing gates: AC_TIME_0_L/R, AC_TIME_1_L/R, AC_TIME_2_L/R
  const gates: Array<[number, number]> = [
    [0, options.sectorDistancesM[0]],
    [1, options.sectorDistancesM[1]],
    [2, options.sectorDistancesM[2]],
  ];
  for (const [gateId, gateDistM] of gates) {
    const cPose = sampleRoadSurfacePose(samples, gateDistM, 0, totalM);
    const stepIdx = Math.floor((((gateDistM % totalM) + totalM) % totalM) / (totalM / samples.length)) % samples.length;
    const hw = (samples[stepIdx].trackWidth || 13) * 0.5;
    const leftPose = sampleRoadSurfacePose(samples, gateDistM, -hw, totalM);
    const rightPose = sampleRoadSurfacePose(samples, gateDistM, hw, totalM);
    group.add(makeHelper(`AC_TIME_${gateId}_L`, leftPose.position, cPose.forward));
    group.add(makeHelper(`AC_TIME_${gateId}_R`, rightPose.position, cPose.forward));
  }

  // 4. Rolling hotlap start
  const hotlapPose = sampleRoadSurfacePose(samples, options.hotlapStartM, 0, totalM);
  group.add(makeHelper('AC_HOTLAP_START_0', hotlapPose.position, hotlapPose.forward));

  return group;
}

export function buildSpaAcHelpers(
  samples: SplinePoint[],
  features: CircuitFeatures
): THREE.Group {
  return buildCircuitAcHelpers('Spa_AC_Helpers', samples, features, {
    sectorDistancesM: [0, 2360, 4920],
    hotlapStartM: 6450,
    defaultFirstStallM: 6982,
    defaultStallSpacingM: 12.0,
  });
}

export function buildMonzaAcHelpers(
  samples: SplinePoint[],
  features: CircuitFeatures
): THREE.Group {
  return buildCircuitAcHelpers('Monza_AC_Helpers', samples, features, {
    sectorDistancesM: [0, 2000, 3950],
    hotlapStartM: 5250,
    defaultFirstStallM: 5485,
    defaultStallSpacingM: 11.8,
  });
}

export function buildRbrAcHelpers(
  samples: SplinePoint[],
  features: CircuitFeatures
): THREE.Group {
  return buildCircuitAcHelpers('RBR_AC_Helpers', samples, features, {
    sectorDistancesM: [0, 1450, 2950],
    hotlapStartM: 3820,
    defaultFirstStallM: 4015,
    defaultStallSpacingM: 11.5,
  });
}

export function serializeAcHelpers(group: THREE.Group): AcHelperTransform[] {
  const out: AcHelperTransform[] = [];
  const mat = new THREE.Matrix4();
  const fwd = new THREE.Vector3();
  for (const child of group.children) {
    child.updateMatrix();
    mat.copy(child.matrix);
    fwd.set(0, 0, 1).applyQuaternion(child.quaternion).normalize();
    out.push({
      name: child.name,
      position: [
        Number(child.position.x.toFixed(3)),
        Number(child.position.y.toFixed(3)),
        Number(child.position.z.toFixed(3)),
      ],
      quaternion: [
        Number(child.quaternion.x.toFixed(6)),
        Number(child.quaternion.y.toFixed(6)),
        Number(child.quaternion.z.toFixed(6)),
        Number(child.quaternion.w.toFixed(6)),
      ],
      forward: [Number(fwd.x.toFixed(4)), Number(fwd.y.toFixed(4)), Number(fwd.z.toFixed(4))],
      determinant: Number(mat.determinant().toFixed(4)),
    });
  }
  return out;
}

/**
 * Verifies clean triangle topology, zero NaN/Inf coordinates, and outward/upward normals
 * across drivable (non-vertical) faces. Vertical barrier/skirt walls and intentionally collapsed
 * pit-bypass strips are excluded from the upward-normal denominator.
 */
export function verifyMeshTopologyAndOutwardNormals(
  positions: Float32Array,
  indices: Uint32Array | Uint16Array,
  normals?: Float32Array,
  roadStripOptions?: { stride: number; minCol: number; maxCol: number }
): TopologyCheckResult {
  let nanInfCount = 0;
  const vertexCount = Math.floor(positions.length / 3);
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) nanInfCount++;
  }
  if (normals) {
    for (let i = 0; i < normals.length; i++) {
      if (!Number.isFinite(normals[i])) nanInfCount++;
    }
  }

  let degenerateTriCount = 0;
  let drivableTriangleCount = 0;
  let upwardDrivableCount = 0;
  let invertedDrivableCount = 0;
  const triangleCount = Math.floor(indices.length / 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  for (let t = 0; t < triangleCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    if (i0 === i1 || i1 === i2 || i0 === i2) {
      degenerateTriCount++;
      continue;
    }
    if (roadStripOptions) {
      const col = Math.min(
        i0 % roadStripOptions.stride,
        i1 % roadStripOptions.stride,
        i2 % roadStripOptions.stride
      );
      if (col < roadStripOptions.minCol || col > roadStripOptions.maxCol) continue;
    }
    a.set(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
    b.set(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
    c.set(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    const lenSq = cross.lengthSq();
    if (lenSq < 1e-10) {
      degenerateTriCount++;
      continue;
    }
    const unitCrossY = cross.y / Math.sqrt(lenSq);
    if (Math.abs(unitCrossY) > 0.35) {
      drivableTriangleCount++;
      const ny = normals
        ? (normals[i0 * 3 + 1] + normals[i1 * 3 + 1] + normals[i2 * 3 + 1]) / 3
        : unitCrossY;
      if (ny > 0) upwardDrivableCount++;
      else if (ny < -0.05) invertedDrivableCount++;
    }
  }

  const upwardNormalRatio = upwardDrivableCount / Math.max(1, drivableTriangleCount);
  const minRatio = roadStripOptions ? 1.0 : 0.995;
  return {
    vertexCount,
    triangleCount,
    drivableTriangleCount,
    invertedDrivableCount,
    nanInfCount,
    degenerateTriCount,
    upwardNormalRatio,
    ok: nanInfCount === 0 && drivableTriangleCount > 0 && upwardNormalRatio >= minRatio,
  };
}
