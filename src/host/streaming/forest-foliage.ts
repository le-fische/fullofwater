import * as THREE from 'three';
import { SplinePoint } from './centerline';
import demData from '../../../tracks/nordschleife/dem.json';
import { applyEifelAtmosphericFog } from '../render/atmospheric-fog';
import {
  CircuitRuntimeConfig,
  DemGrid,
  getCircuitRuntimeConfig,
  isInsidePolygon,
  sampleDem,
} from '../../common/circuit-registry';
import {
  CircuitFeatures,
  buildPolygonBounds,
  isPointInPolygons,
} from '../../common/circuit-features';

export interface ForestFoliageOptions {
  circuitId?: string;
  config?: CircuitRuntimeConfig;
  dem?: DemGrid;
  features?: CircuitFeatures;
  sampleGroundY?: (x: number, z: number, fallback: number) => number;
}

/**
 * Samples the 3D SRTM DEM terrain elevation at any (x, z) world coordinate.
 * Plants tree roots securely on the terrain surface with zero floating.
 */
function getTerrainElevation(dem: DemGrid, x: number, z: number, fallback = 600.0): number {
  return sampleDem(dem, x, z, fallback);
}

function hash2f(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Generates a deterministic 1024x512 4-variant RGBA DataTexture atlas (DOM-free) of slender,
 * lightweight Eifel conifer silhouettes (4 columns of 256x512):
 *   0: Classic Norway spruce
 *   1: Tall narrow alpine spire
 *   2: Broad mature Eifel fir
 *   3: Windswept asymmetric pine
 * Lower 20% of every card carries baked canopy-base AO darkening for natural ground contact.
 */
export function createSpruceAtlasTexture(): THREE.DataTexture {
  const width = 1024;
  const height = 512;
  const colWidth = 256;
  const data = new Uint8Array(width * height * 4);

  for (let variant = 0; variant < 4; variant++) {
    for (let py = 0; py < height; py++) {
      const v = py / (height - 1); // 0 = root base, 1 = spire apex
      // Baked canopy base AO (lower 20% darkened smoothly so trees anchor to turf)
      const baseAoT = Math.min(1.0, Math.max(0.0, v / 0.20));
      const baseAo = 0.52 + 0.48 * (baseAoT * baseAoT * (3.0 - 2.0 * baseAoT));

      for (let localX = 0; localX < colWidth; localX++) {
        const px = variant * colWidth + localX;
        const uRaw = (localX / (colWidth - 1)) * 2.0 - 1.0; // -1 .. +1
        // Asymmetric wind sway on variant 3
        const swayOffset = variant === 3 ? 0.08 * Math.sin(v * 4.5 + 0.4) : 0.0;
        const u = uRaw - swayOffset;
        const distX = Math.abs(u);
        const idx = (py * width + px) * 4;

        let r = 0;
        let g = 0;
        let b = 0;
        let alpha = 0;

        // 1. Slender dark timber trunk up to 36% height
        const trunkWidthScale = variant === 2 ? 1.18 : variant === 1 ? 0.85 : 1.0;
        const trunkHalfW = 0.046 * trunkWidthScale * (1.0 - v * 0.72);
        if (v < 0.36 && distX <= trunkHalfW) {
          const barkGrain = (0.72 + 0.28 * hash2f(localX * 0.7 + variant * 13.0, py * 0.18)) * baseAo;
          r = Math.round(58 * barkGrain);
          g = Math.round(40 * barkGrain);
          b = Math.round(26 * barkGrain);
          alpha = 255;
        }

        // 2. Variant-specific conifer silhouette & downward-sweeping bough tiers
        const canopyStart = variant === 3 ? 0.18 : 0.13;
        if (v >= canopyStart && v <= 0.992) {
          const canopyT = (v - canopyStart) / (0.992 - canopyStart);
          const tiers = variant === 1 ? 11.5 : variant === 2 ? 7.5 : variant === 3 ? 8.2 : 9.5;
          const widthEnv = variant === 1 ? 0.66 : variant === 2 ? 0.96 : variant === 3 ? 0.78 : 0.86;
          const taperExp = variant === 1 ? 0.95 : variant === 2 ? 0.72 : 0.85;
          const baseEnvelope = Math.pow(1.0 - canopyT, taperExp) * widthEnv;

          const tierPhase = (canopyT * tiers) % 1.0;
          const boughFlare = (variant === 2 ? 0.50 : 0.56) + (variant === 2 ? 0.50 : 0.44) * (1.0 - tierPhase);
          const twigWave =
            0.10 * Math.sin(u * 28.0 + Math.floor(canopyT * tiers) * 2.1 + variant * 1.7) +
            0.06 * Math.cos(u * 54.0 - py * 0.18 + variant * 3.1);
          const edgeJitter = (hash2f(Math.floor(localX / 2) + variant * 97, Math.floor(py / 2)) - 0.5) * 0.14;
          const gapWindow = variant === 3 ? (hash2f(Math.floor(canopyT * tiers), variant * 31) > 0.78 ? 0.76 : 1.0) : 1.0;

          const droopY = distX * 0.045;
          const effectiveEnv = (baseEnvelope * boughFlare * gapWindow + twigWave + edgeJitter) * (1.0 - droopY);

          if (distX <= effectiveEnv && effectiveEnv > 0.015) {
            const innerCore = 1.0 - Math.min(1.0, distX / Math.max(0.02, effectiveEnv));
            const needleNoise = hash2f(localX * 1.13 + variant * 41.0, py * 0.91);
            const edgeTrim = distX / Math.max(0.02, effectiveEnv);
            const solidThreshold = edgeTrim > 0.72 ? 0.40 * ((edgeTrim - 0.72) / 0.28) : 0.0;

            if (needleNoise > solidThreshold) {
              const tierShade = 0.54 + 0.46 * tierPhase;
              const heightSun = 0.72 + 0.34 * canopyT;
              const shade = (0.45 + 0.55 * (1.0 - innerCore * 0.65)) * tierShade * heightSun * baseAo;

              const needleVar = 0.84 + 0.32 * needleNoise;
              const rTone = variant === 3 ? 38 : variant === 2 ? 29 : 33;
              const gTone = variant === 2 ? 56 : variant === 1 ? 64 : 61;
              const bTone = variant === 1 ? 34 : 30;
              r = Math.min(255, Math.round(rTone * shade * needleVar));
              g = Math.min(255, Math.round(gTone * shade * needleVar));
              b = Math.min(255, Math.round(bTone * shade * needleVar));
              alpha = 255;
            }
          }
        }

        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = alpha;
      }
    }
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

export const createSpruceNeedleTexture = createSpruceAtlasTexture;

/**
 * Light Driftmas-style 3-plane crossed conifer card geometry (6 triangles total per tree).
 * Uses slender realistic Eifel spruce proportions (radius 3.5m, height 17.8m, -2.2m subterranean root).
 */
export function buildSpruceCardGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const halfW = 3.5;
  const bottomY = -2.2;
  const topY = 17.8;
  const planeAngles = [0, Math.PI / 3, (2 * Math.PI) / 3];

  let vOff = 0;
  for (const angle of planeAngles) {
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const dx = cosA * halfW;
    const dz = sinA * halfW;

    const nSideX = sinA * 0.45;
    const nSideZ = -cosA * 0.45;

    positions.push(
      -dx, bottomY, -dz,
      dx, bottomY, dz,
      dx, topY, dz,
      -dx, topY, -dz
    );
    normals.push(
      nSideX, 0.85, nSideZ,
      -nSideX, 0.85, -nSideZ,
      -nSideX * 0.4, 0.94, -nSideZ * 0.4,
      nSideX * 0.4, 0.94, nSideZ * 0.4
    );
    uvs.push(
      0, 0,
      1, 0,
      1, 1,
      0, 1
    );
    indices.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
    vOff += 4;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

let sharedTreeGeometry: THREE.BufferGeometry | null = null;
let sharedTreeMaterial: THREE.MeshStandardMaterial | null = null;
let sharedTreeTexture: THREE.DataTexture | null = null;

export function getSharedSpruceResources(): {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  texture: THREE.DataTexture;
} {
  if (!sharedTreeGeometry) {
    sharedTreeGeometry = buildSpruceCardGeometry();
    sharedTreeGeometry.setAttribute(
      'aTreeVariant',
      new THREE.InstancedBufferAttribute(new Float32Array([0]), 1)
    );
  }
  if (!sharedTreeTexture) {
    sharedTreeTexture = createSpruceAtlasTexture();
  }
  if (!sharedTreeMaterial) {
    sharedTreeMaterial = new THREE.MeshStandardMaterial({
      map: sharedTreeTexture,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.92,
      metalness: 0.0,
    });
    applyEifelAtmosphericFog(
      sharedTreeMaterial,
      (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <uv_pars_vertex>',
            `#include <uv_pars_vertex>
#ifdef USE_INSTANCING
attribute float aTreeVariant;
#endif`
          )
          .replace(
            '#include <uv_vertex>',
            `#include <uv_vertex>
#if defined( USE_MAP ) && defined( USE_INSTANCING )
  vMapUv.x = ( clamp( vMapUv.x, 0.015, 0.985 ) + clamp( floor( aTreeVariant + 0.5 ), 0.0, 3.0 ) ) * 0.25;
#endif`
          );
      },
      'eifel_spruce_atlas_v1'
    );
  }
  return {
    geometry: sharedTreeGeometry,
    material: sharedTreeMaterial,
    texture: sharedTreeTexture,
  };
}

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const SPRUCE_INSTANCE_TINTS: readonly THREE.Color[] = [
  new THREE.Color(0.84, 0.90, 0.84),
  new THREE.Color(0.72, 0.80, 0.72),
  new THREE.Color(0.92, 0.96, 0.88),
  new THREE.Color(0.66, 0.74, 0.68),
  new THREE.Color(0.96, 0.95, 0.86),
];

/**
 * 2D Spatial Clearance Grid enforcing track and canopy-radius clearance across all track legs.
 */
class TrackSpatialGrid {
  private cellSize = 35;
  private grid = new Map<string, number[]>();

  constructor(private samples: SplinePoint[]) {
    for (let i = 0; i < samples.length; i++) {
      const sp = samples[i];
      const cx = Math.floor(sp.position.x / this.cellSize);
      const cz = Math.floor(sp.position.z / this.cellSize);
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          const key = `${cx + dx},${cz + dz}`;
          let list = this.grid.get(key);
          if (!list) {
            list = [];
            this.grid.set(key, list);
          }
          list.push(i);
        }
      }
    }
  }

  public isNearAnyTrackSegment(x: number, z: number, margin = 7.5, ownerIdx = -1): boolean {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const indices = this.grid.get(`${cx},${cz}`);
    if (!indices) return false;

    const total = this.samples.length;
    let ownerDistSq = Infinity;
    if (ownerIdx >= 0) {
      const osp = this.samples[ownerIdx];
      const odx = x - osp.position.x;
      const odz = z - osp.position.z;
      ownerDistSq = odx * odx + odz * odz;
    }

    for (const idx of indices) {
      const sp = this.samples[idx];
      const dx = x - sp.position.x;
      const dz = z - sp.position.z;
      const dSq = dx * dx + dz * dz;
      const threshold = sp.trackWidth * 0.5 + margin;
      if (dSq < threshold * threshold) {
        return true;
      }

      if (ownerIdx >= 0) {
        const idxDiff = Math.min(Math.abs(idx - ownerIdx), total - Math.abs(idx - ownerIdx));
        if (idxDiff >= 32 && dSq < ownerDistSq * 0.75) {
          return true;
        }
      }
    }
    return false;
  }
}

/**
 * Generates lightweight crossed-card Eifel conifer foliage for a chunk with zero track/pit overhang
 * and uniform chunk-end coverage across Nordschleife, 24h, and GP-Strecke.
 */
export class ForestFoliage {
  private static cachedGrid: TrackSpatialGrid | null = null;
  private static cachedSamples: SplinePoint[] | null = null;

  public static getSpatialGrid(samples: SplinePoint[]): TrackSpatialGrid {
    if (this.cachedSamples !== samples || !this.cachedGrid) {
      this.cachedGrid = new TrackSpatialGrid(samples);
      this.cachedSamples = samples;
    }
    return this.cachedGrid;
  }

  public static createChunkFoliage(
    samples: SplinePoint[],
    startIndex: number,
    endIndex: number,
    chunkIndex: number,
    options: ForestFoliageOptions = {}
  ): THREE.InstancedMesh {
    const { geometry, material } = getSharedSpruceResources();
    const config = options.config ?? getCircuitRuntimeConfig(options.circuitId ?? 'nordschleife');
    const dem = options.dem ?? demData;
    const features = options.features;
    const forestPolyBounds = features?.hasRealForestMap
      ? buildPolygonBounds(features.forestPolygons)
      : null;
    const grid = this.getSpatialGrid(samples);

    const sampleCount = endIndex - startIndex;
    const totalSamples = samples.length;
    const totalLengthM = samples[totalSamples - 1]?.distance || 20832.0;

    if (
      config.biome === 'desert_middle_east' ||
      config.biome === 'urban_street' ||
      config.biome === 'harbor_street' ||
      (forestPolyBounds !== null && forestPolyBounds.length === 0)
    ) {
      const emptyGeo = geometry.clone();
      emptyGeo.setAttribute('aTreeVariant', new THREE.InstancedBufferAttribute(new Float32Array(1), 1));
      const emptyMesh = new THREE.InstancedMesh(emptyGeo, material, 1);
      emptyMesh.name = `foliage_chunk_${chunkIndex}`;
      emptyMesh.count = 0;
      return emptyMesh;
    }

    // Scale buffer capacity proportionally to chunk length so 24h/Nordschleife chunks never truncate early
    const maxTrees = Math.max(920, Math.ceil(sampleCount * 2.6));
    const chunkGeometry = geometry.clone();
    const variantArray = new Float32Array(maxTrees);
    const variantAttr = new THREE.InstancedBufferAttribute(variantArray, 1);
    chunkGeometry.setAttribute('aTreeVariant', variantAttr);

    const instancedMesh = new THREE.InstancedMesh(chunkGeometry, material, maxTrees);
    instancedMesh.name = `foliage_chunk_${chunkIndex}`;
    instancedMesh.receiveShadow = true;
    instancedMesh.castShadow = false;
    instancedMesh.frustumCulled = true;

    const rng = seededRandom(chunkIndex * 7919 + 43 + config.seed);
    const step = sampleCount < 180 ? 1 : 2;

    const dummy = new THREE.Object3D();
    const hRight = new THREE.Vector3();
    const treePos = new THREE.Vector3();
    let instanceIdx = 0;

    for (let i = 0; i < sampleCount; i += step) {
      if (instanceIdx >= maxTrees) break;

      const idx = ((startIndex + i) % totalSamples + totalSamples) % totalSamples;
      const sp = samples[idx];
      const pos = sp.position;
      hRight.set(sp.tangent.z, 0, -sp.tangent.x).normalize();

      const onGpPaddockRight =
        (pos.x > -1310 && pos.x < -1130 && pos.z > 3200 && pos.z < 3440) ||
        config.pitExclusionPolygons.some((poly) => isInsidePolygon(pos.x, pos.z, poly));
      const inPitZoneRight = sp.distance >= totalLengthM - 300.0 || sp.distance <= 320.0;
      const baseBarrierOffset = sp.trackWidth * 0.5 + 5.0;

      const getGroundY = (tx: number, tz: number, _latDist: number) => {
        const groundY = options.sampleGroundY
          ? options.sampleGroundY(tx, tz, pos.y)
          : getTerrainElevation(dem, tx, tz, pos.y);
        return groundY - 1.5;
      };

      const placeTree = (lateralDist: number, longJitter: number, scaleH: number, widthScale: number) => {
        if (instanceIdx >= maxTrees) return;
        const canopyRadius = 3.5 * widthScale;
        const minClearance = 6.5 + canopyRadius;

        treePos
          .copy(pos)
          .addScaledVector(hRight, lateralDist)
          .addScaledVector(sp.tangent, longJitter);
        treePos.y = getGroundY(treePos.x, treePos.z, lateralDist);

        if (!grid.isNearAnyTrackSegment(treePos.x, treePos.z, minClearance, idx)) {
          if (forestPolyBounds && !isPointInPolygons(treePos.x, treePos.z, forestPolyBounds)) {
            return;
          }
          dummy.position.copy(treePos);
          dummy.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
          dummy.scale.set(widthScale, scaleH, widthScale);
          dummy.updateMatrix();
          instancedMesh.setMatrixAt(instanceIdx, dummy.matrix);
          const tint = SPRUCE_INSTANCE_TINTS[Math.floor(rng() * SPRUCE_INSTANCE_TINTS.length)];
          instancedMesh.setColorAt(instanceIdx, tint);
          variantArray[instanceIdx] = Math.floor(rng() * 4);
          instanceIdx++;
        }
      };

      const isAirfield = config.biome === 'airfield_flat';
      const isOpenGpHills = config.biome === 'california_hills' || config.biome === 'tarmac_runoff_modern';
      const lateralPad = isOpenGpHills || isAirfield ? 8.0 : 0.0;

      for (const side of [-1, 1] as const) {
        if (instanceIdx >= maxTrees) break;
        if (side === 1 && onGpPaddockRight) continue;

        const scannedVerge =
          side === -1
            ? (features?.leftBarrierM?.[idx] ?? 5.0)
            : (features?.rightBarrierM?.[idx] ?? 5.0);
        const sideBarrierOffset = Math.max(baseBarrierOffset, sp.trackWidth * 0.5 + 1.25 + scannedVerge + 2.5);

        // Keep right-flank foliage well outside the drivable Start-Ziel pit apron (11.5m + 7.5m = 19m)
        const barrierOffset =
          (side === 1 && inPitZoneRight ? Math.max(sideBarrierOffset, 22.5) : sideBarrierOffset) + lateralPad;

        // Tier 1: Roadside spruce safely behind Armco outer branch margin (suppressed on airfields, sparser on open GP/hills)
        const tier1Chance = isAirfield ? 0.0 : isOpenGpHills ? 0.25 : 0.78;
        if (rng() < tier1Chance) {
          const scaleH = 0.85 + rng() * 0.35;
          const widthScale = scaleH * (0.88 + rng() * 0.22);
          const canopyR = 3.5 * widthScale;
          placeTree(
            side * (barrierOffset + canopyR + 2.0 + rng() * 4.5),
            (rng() - 0.5) * 8.0,
            scaleH,
            widthScale
          );
        }

        // Tier 2: Mid canopy spruce
        const tier2Chance = isAirfield ? 0.08 : isOpenGpHills ? 0.35 : 0.82;
        if (rng() < tier2Chance) {
          const scaleH = 1.00 + rng() * 0.45;
          const widthScale = scaleH * (0.88 + rng() * 0.22);
          placeTree(
            side * (barrierOffset + 10.5 + rng() * 14.5),
            (rng() - 0.5) * 9.0,
            scaleH,
            widthScale
          );
        }

        // Tier 3: Outer ridge spruce
        const tier3Chance = isAirfield ? 0.22 : isOpenGpHills ? 0.35 : 0.56;
        if (rng() < tier3Chance) {
          const scaleH = 1.15 + rng() * 0.52;
          const widthScale = scaleH * (0.88 + rng() * 0.22);
          placeTree(
            side * (barrierOffset + 25.5 + rng() * 26.5),
            (rng() - 0.5) * 10.0,
            scaleH,
            widthScale
          );
        }
      }
    }

    instancedMesh.count = instanceIdx;
    instancedMesh.instanceMatrix.needsUpdate = true;
    variantAttr.needsUpdate = true;
    if (instancedMesh.instanceColor) {
      instancedMesh.instanceColor.needsUpdate = true;
    }
    instancedMesh.computeBoundingSphere();

    return instancedMesh;
  }
}
