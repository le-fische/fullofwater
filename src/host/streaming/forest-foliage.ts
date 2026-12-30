import { shadeTree } from './foliage-lod';
import * as THREE from 'three';
import { SplinePoint } from './centerline';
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

function clusterNoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  return THREE.MathUtils.lerp(
    THREE.MathUtils.lerp(hash2f(ix, iy), hash2f(ix + 1, iy), fx),
    THREE.MathUtils.lerp(hash2f(ix, iy + 1), hash2f(ix + 1, iy + 1), fx), fy);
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
 * Builds a conifer/deciduous crossed-card geometry for the requested LOD tier:
 *   LOD 0: 3 crossed planes (6 tris, near/trackside)
 *   LOD 1: 2 crossed planes (4 tris, mid-range slopes)
 *   LOD 2: 1 card (2 tris, outer ridges & 5km horizon)
 */
export function buildTreeLodGeometry(lod: 0 | 1 | 2): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const halfW = 3.5;
  const bottomY = -2.2;
  const topY = 17.8;
  const planeAngles =
    lod === 0
      ? [0, Math.PI / 3, (2 * Math.PI) / 3]
      : lod === 1
        ? [0, Math.PI / 2]
        : [0];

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

/**
 * Generates a deterministic 1024x512 4-column RGBA DataTexture atlas (DOM-free) representing the
 * three Ardennes forest species for Spa-Francorchamps Phase 5:
 *   0: Norway Spruce (Picea abies) — slender tiered dark-green spire
 *   1: Scots Pine (Pinus sylvestris) — reddish-brown trunk + umbrella blue-green upper crown
 *   2: European Beech (Fagus sylvatica) — rounded deciduous broadleaf canopy + forked dark trunk
 *   3: Mature Ardennes Spruce/Fir — dense deep-shadowed forest conifer
 * Lower 20% carries baked canopy-base AO darkening for natural ground contact.
 */
export function createArdennesSpeciesAtlasTexture(): THREE.DataTexture {
  const width = 1024;
  const height = 512;
  const colWidth = 256;
  const data = new Uint8Array(width * height * 4);

  for (let variant = 0; variant < 4; variant++) {
    for (let py = 0; py < height; py++) {
      const v = py / (height - 1);
      const baseAoT = Math.min(1.0, Math.max(0.0, v / 0.22));
      const baseAo = 0.48 + 0.52 * (baseAoT * baseAoT * (3.0 - 2.0 * baseAoT));

      for (let localX = 0; localX < colWidth; localX++) {
        const px = variant * colWidth + localX;
        const u = (localX / (colWidth - 1)) * 2.0 - 1.0;
        const distX = Math.abs(u);
        const idx = (py * width + px) * 4;

        let r = 0;
        let g = 0;
        let b = 0;
        let alpha = 0;

        if (variant === 1) {
          // Scots Pine: tall reddish-brown bare timber trunk + umbrella blue-green crown
          const sway = 0.06 * Math.sin(v * 3.8);
          const dX = Math.abs(u - sway);
          const trunkW = 0.048 * (1.0 - v * 0.55);
          if (v < 0.62 && dX <= trunkW) {
            const bark = (0.72 + 0.28 * hash2f(localX * 0.6 + 11.0, py * 0.16)) * baseAo;
            const redShift = v > 0.28 ? 1.25 : 0.92;
            r = Math.min(255, Math.round(92 * bark * redShift));
            g = Math.round(52 * bark);
            b = Math.round(32 * bark);
            alpha = 255;
          }
          if (v >= 0.48 && v <= 0.985) {
            const ct = (v - 0.48) / 0.505;
            const arch = Math.sin(Math.pow(ct, 0.72) * Math.PI);
            const lobe = 0.12 * Math.sin(u * 14.0 + ct * 8.0) + (hash2f(Math.floor(localX / 2), Math.floor(py / 2)) - 0.5) * 0.14;
            const env = arch * 0.88 + lobe;
            if (dX <= env && env > 0.04) {
              const noise = hash2f(localX * 1.19 + 7.0, py * 0.87);
              const edge = dX / Math.max(0.03, env);
              if (noise > (edge > 0.7 ? 0.36 * ((edge - 0.7) / 0.3) : 0.0)) {
                const shade = (0.52 + 0.48 * ct) * (0.85 + 0.30 * noise) * baseAo;
                r = Math.min(255, Math.round(36 * shade));
                g = Math.min(255, Math.round(68 * shade));
                b = Math.min(255, Math.round(48 * shade));
                alpha = 255;
              }
            }
          }
        } else if (variant === 2) {
          // European Beech: rounded broadleaf emerald/olive crown + smooth grey-brown trunk
          const trunkW = 0.062 * (1.0 - v * 0.5);
          if (v < 0.44 && distX <= trunkW) {
            const bark = (0.74 + 0.26 * hash2f(localX * 0.5 + 23.0, py * 0.22)) * baseAo;
            r = Math.round(68 * bark);
            g = Math.round(60 * bark);
            b = Math.round(50 * bark);
            alpha = 255;
          }
          if (v >= 0.24 && v <= 0.99) {
            const ct = (v - 0.24) / 0.75;
            const dy = (ct - 0.48) / 0.52;
            const circle = Math.sqrt(Math.max(0.0, 1.0 - dy * dy));
            const crownNoise =
              0.14 * Math.sin(u * 11.0 + ct * 9.0) +
              0.08 * Math.cos(u * 23.0 - ct * 17.0) +
              (hash2f(Math.floor(localX / 2) + 55, Math.floor(py / 2)) - 0.5) * 0.12;
            const env = circle * 0.92 + crownNoise;
            if (distX <= env && env > 0.05) {
              const leaf = hash2f(localX * 1.37 + 19.0, py * 1.03);
              const edge = distX / Math.max(0.04, env);
              if (leaf > (edge > 0.74 ? 0.38 * ((edge - 0.74) / 0.26) : 0.0)) {
                const sun = 0.55 + 0.50 * Math.max(0, ct - distX * 0.18);
                const shade = sun * (0.82 + 0.34 * leaf) * baseAo;
                r = Math.min(255, Math.round(48 * shade));
                g = Math.min(255, Math.round(86 * shade));
                b = Math.min(255, Math.round(34 * shade));
                alpha = 255;
              }
            }
          }
        } else {
          // Col 0 & 3: Norway Spruce / Mature Ardennes Fir
          const isDense = variant === 3;
          const trunkW = (isDense ? 0.052 : 0.044) * (1.0 - v * 0.72);
          if (v < 0.34 && distX <= trunkW) {
            const bark = (0.72 + 0.28 * hash2f(localX * 0.7 + variant * 13.0, py * 0.18)) * baseAo;
            r = Math.round(54 * bark);
            g = Math.round(38 * bark);
            b = Math.round(25 * bark);
            alpha = 255;
          }
          if (v >= 0.11 && v <= 0.994) {
            const ct = (v - 0.11) / 0.884;
            const tiers = isDense ? 10.5 : 12.0;
            const widthEnv = isDense ? 0.95 : 0.80;
            const baseEnv = Math.pow(1.0 - ct, isDense ? 0.74 : 0.92) * widthEnv;
            const phase = (ct * tiers) % 1.0;
            const flare = 0.52 + 0.48 * (1.0 - phase);
            const twig =
              0.09 * Math.sin(u * 29.0 + Math.floor(ct * tiers) * 2.3 + variant) +
              (hash2f(Math.floor(localX / 2) + variant * 91, Math.floor(py / 2)) - 0.5) * 0.13;
            const env = (baseEnv * flare + twig) * (1.0 - distX * 0.04);
            if (distX <= env && env > 0.02) {
              const needle = hash2f(localX * 1.11 + variant * 43.0, py * 0.93);
              const edge = distX / Math.max(0.02, env);
              if (needle > (edge > 0.72 ? 0.38 * ((edge - 0.72) / 0.28) : 0.0)) {
                const shade = (0.42 + 0.58 * phase) * (0.68 + 0.36 * ct) * (0.84 + 0.30 * needle) * baseAo;
                r = Math.min(255, Math.round((isDense ? 24 : 31) * shade));
                g = Math.min(255, Math.round((isDense ? 52 : 62) * shade));
                b = Math.min(255, Math.round((isDense ? 26 : 30) * shade));
                alpha = 255;
              }
            }
          }
        }

        // Bake clusters of sunlit leaves, canopy gaps and shadowed branch
        // undersides into the atlas. No extra texture reads while racing.
        if (alpha && g > r) {
          const ox = localX + variant * 81;
          const crown = clusterNoise(ox / 29, py / 24);
          const branch = clusterNoise(ox / 11, py / 7);
          const leaf = clusterNoise(ox / 3, py / 2);
          const light = .51 * crown + .32 * branch + .17 * leaf;
          const tint = .56 + 1.58 * light * light + .47 * leaf;
          r = Math.min(255, Math.round(r * tint * (1.32 + .34 * crown)));
          g = Math.min(255, Math.round(g * tint * 1.27));
          b = Math.min(255, Math.round(b * tint * 1.05));
          if (light < .22 && distX > .10) alpha = 0;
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

let sharedArdennesLodGeometries: [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry] | null = null;
let sharedArdennesMaterial: THREE.MeshStandardMaterial | null = null;
let sharedArdennesTexture: THREE.DataTexture | null = null;

export function getSharedArdennesResources(): {
  lodGeometries: [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry];
  material: THREE.MeshStandardMaterial;
  texture: THREE.DataTexture;
} {
  if (!sharedArdennesLodGeometries) {
    sharedArdennesLodGeometries = [
      buildTreeLodGeometry(0),
      buildTreeLodGeometry(1),
      buildTreeLodGeometry(2),
    ];
    for (const g of sharedArdennesLodGeometries) {
      g.setAttribute('aTreeVariant', new THREE.InstancedBufferAttribute(new Float32Array([0]), 1));
    }
  }
  if (!sharedArdennesTexture) {
    sharedArdennesTexture = createArdennesSpeciesAtlasTexture();
  }
  if (!sharedArdennesMaterial) {
    sharedArdennesMaterial = new THREE.MeshStandardMaterial({
      map: sharedArdennesTexture,
      alphaTest: 0.44,
      side: THREE.DoubleSide,
      roughness: 0.90,
      metalness: 0.0,
    });
    applyEifelAtmosphericFog(
      sharedArdennesMaterial,
      shadeTree,
      'spa_ardennes_species_atlas_v1'
    );
  }
  return {
    lodGeometries: sharedArdennesLodGeometries,
    material: sharedArdennesMaterial,
    texture: sharedArdennesTexture,
  };
}

/**
 * Light Driftmas-style 3-plane crossed conifer card geometry (6 triangles total per tree).
 * Uses slender realistic Eifel spruce proportions (radius 3.5m, height 17.8m, -2.2m subterranean root).
 */
export function buildSpruceCardGeometry(): THREE.BufferGeometry {
  return buildTreeLodGeometry(0);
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
      shadeTree,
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

const ARDENNES_SPRUCE_TINTS: readonly THREE.Color[] = [
  new THREE.Color(0.74, 0.84, 0.74),
  new THREE.Color(0.60, 0.70, 0.60),
  new THREE.Color(0.82, 0.90, 0.78),
];
const ARDENNES_PINE_TINTS: readonly THREE.Color[] = [
  new THREE.Color(0.76, 0.88, 0.80),
  new THREE.Color(0.66, 0.80, 0.72),
];
const ARDENNES_BEECH_TINTS: readonly THREE.Color[] = [
  new THREE.Color(0.88, 0.96, 0.72),
  new THREE.Color(0.96, 0.90, 0.64),
  new THREE.Color(0.72, 0.86, 0.62),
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
    const isEifelCircuit =
      options.circuitId === 'nordschleife' ||
      options.circuitId === 'gp_strecke' ||
      options.circuitId === '24h';
    const isSpaArdennes =
      options.circuitId === 'spa_francorchamps' ||
      options.circuitId === 'monza' ||
      options.circuitId === 'red_bull_ring' ||
      isEifelCircuit;
    const ardennesRes = isSpaArdennes ? getSharedArdennesResources() : null;
    const baseRes = isSpaArdennes ? null : getSharedSpruceResources();
    const geometry = ardennesRes ? ardennesRes.lodGeometries[0] : baseRes!.geometry;
    const material = ardennesRes ? ardennesRes.material : baseRes!.material;
    const config = options.config ?? getCircuitRuntimeConfig(options.circuitId ?? 'nordschleife');
    const dem = options.dem;
    const features = options.features;
    const pitNodes = isSpaArdennes ? features?.pitLane?.roadwayPoints : undefined;
    const inactiveBranches = features?.inactiveBranches;
    const forestGrandstands = features?.grandstands;
    const forestBuildings = features?.buildings;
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

    // Scale buffer capacity proportionally to chunk length so dense Ardennes corridors never truncate early
    const spaForest=options.circuitId==='spa_francorchamps' && !!forestPolyBounds;
    const nurbForest=isEifelCircuit && !!forestPolyBounds;
    const treeDensity = spaForest ? 10 : nurbForest ? (options.circuitId==='gp_strecke' ? 7.5 : 5.2) : isSpaArdennes ? 3.8 : 2.6;
    const maxTrees = Math.max(920, Math.ceil(sampleCount * treeDensity));
    const chunkGeometry = geometry.clone();
    const variantArray = new Float32Array(maxTrees);
    const variantAttr = new THREE.InstancedBufferAttribute(variantArray, 1);
    chunkGeometry.setAttribute('aTreeVariant', variantAttr);

    const instancedMesh = new THREE.InstancedMesh(chunkGeometry, material, maxTrees);
    instancedMesh.name = `foliage_chunk_${chunkIndex}`;
    instancedMesh.receiveShadow = true;
    instancedMesh.castShadow = false;
    instancedMesh.frustumCulled = true;
    if (isSpaArdennes) {
      instancedMesh.userData.ardennesSpecies = ['norway_spruce', 'scots_pine', 'european_beech'];
      instancedMesh.userData.lodTier = 0;
    }

    const rng = seededRandom(chunkIndex * 7919 + 43 + config.seed);
    const step = isSpaArdennes ? 1 : sampleCount < 180 ? 1 : 2;

    const dummy = new THREE.Object3D();
    const hRight = new THREE.Vector3();
    const treePos = new THREE.Vector3();
    let instanceIdx = 0;

    const isNearPitRoadway = (tx: number, tz: number, margin: number): boolean => {
      if (!pitNodes || pitNodes.length === 0) return false;
      for (let p = 0; p < pitNodes.length; p++) {
        const wp = pitNodes[p];
        const minR = wp.widthM * 0.5 + margin;
        const dx = tx - wp.x;
        const dz = tz - wp.z;
        if (dx * dx + dz * dz < minR * minR) return true;
      }
      return false;
    };

    const isNearInactiveBranch = (tx: number, tz: number, margin: number): boolean => {
      if (!inactiveBranches || inactiveBranches.length === 0) return false;
      for (let b = 0; b < inactiveBranches.length; b++) {
        const pts = inactiveBranches[b].points;
        for (let p = 0; p < pts.length; p++) {
          const bp = pts[p];
          const minR = (bp.widthM || 11.0) * 0.5 + margin;
          const dx = tx - bp.x;
          const dz = tz - bp.z;
          if (dx * dx + dz * dz < minR * minR) return true;
        }
      }
      return false;
    };

    const isNearBuildingOrGrandstand = (tx: number, tz: number, canopyR: number): boolean => {
      if (forestGrandstands) {
        for (let k = 0; k < forestGrandstands.length; k++) {
          const gs = forestGrandstands[k];
          const r = Math.hypot(gs.lengthM * 0.5, gs.widthM * 0.5) + 4.0 + canopyR;
          const dx = tx - gs.x;
          const dz = tz - gs.z;
          if (dx * dx + dz * dz < r * r) return true;
        }
      }
      if (forestBuildings) {
        for (let k = 0; k < forestBuildings.length; k++) {
          const b = forestBuildings[k];
          const r = Math.hypot(b.lengthM * 0.5, b.widthM * 0.5) + 3.0 + canopyR;
          const dx = tx - b.x;
          const dz = tz - b.z;
          if (dx * dx + dz * dz < r * r) return true;
        }
      }
      return false;
    };

    const pickSpaSpecies = (): { variant: number; tint: THREE.Color } => {
      const r = rng();
      if (r < 0.45) {
        return {
          variant: rng() < 0.55 ? 0 : 3,
          tint: ARDENNES_SPRUCE_TINTS[Math.floor(rng() * ARDENNES_SPRUCE_TINTS.length)],
        };
      }
      if (r < 0.70) {
        return {
          variant: 1,
          tint: ARDENNES_PINE_TINTS[Math.floor(rng() * ARDENNES_PINE_TINTS.length)],
        };
      }
      return {
        variant: 2,
        tint: ARDENNES_BEECH_TINTS[Math.floor(rng() * ARDENNES_BEECH_TINTS.length)],
      };
    };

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
      const inSpaIconicForest =
        isSpaArdennes &&
        (isEifelCircuit
          ? options.circuitId === 'nordschleife'
            ? sp.distance >= 420 && sp.distance <= 18500
            : options.circuitId === '24h'
              ? sp.distance >= 4450 && sp.distance <= 23200
              : false
          : (sp.distance >= 1450 && sp.distance <= 2380) || // Kemmel Straight
            (sp.distance >= 3500 && sp.distance <= 4350) || // Pouhon
            (sp.distance >= 5300 && sp.distance <= 6550)); // Blanchimont
      const baseBarrierOffset = sp.trackWidth * 0.5 + 5.0;

      const getGroundY = (tx: number, tz: number, _latDist: number) => {
        const groundY = options.sampleGroundY
          ? options.sampleGroundY(tx, tz, pos.y)
          : dem
            ? getTerrainElevation(dem, tx, tz, pos.y)
            : pos.y;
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
          if (isNearPitRoadway(treePos.x, treePos.z, 8.0 + canopyRadius)) {
            return;
          }
          if (isNearInactiveBranch(treePos.x, treePos.z, 6.5 + canopyRadius)) {
            return;
          }
          if (isNearBuildingOrGrandstand(treePos.x, treePos.z, canopyRadius)) {
            return;
          }
          if (forestPolyBounds && !isPointInPolygons(treePos.x, treePos.z, forestPolyBounds)) {
            return;
          }
          dummy.position.copy(treePos);
          dummy.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
          dummy.scale.set(widthScale, scaleH, widthScale);
          dummy.updateMatrix();
          instancedMesh.setMatrixAt(instanceIdx, dummy.matrix);
          if (isSpaArdennes) {
            const spPick = pickSpaSpecies();
            instancedMesh.setColorAt(instanceIdx, spPick.tint);
            variantArray[instanceIdx] = spPick.variant;
          } else {
            const tint = SPRUCE_INSTANCE_TINTS[Math.floor(rng() * SPRUCE_INSTANCE_TINTS.length)];
            instancedMesh.setColorAt(instanceIdx, tint);
            variantArray[instanceIdx] = Math.floor(rng() * 4);
          }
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

        // Tier 1: Roadside trees safely behind Armco outer branch margin (dense along Kemmel, Pouhon, Blanchimont)
        const tier1Chance = isAirfield ? 0.0 : inSpaIconicForest ? 0.94 : isOpenGpHills ? 0.25 : 0.78;
        if (rng() < tier1Chance) {
          const scaleH = 0.85 + rng() * 0.38;
          const widthScale = scaleH * (0.88 + rng() * 0.22);
          const canopyR = 3.5 * widthScale;
          placeTree(
            side * (barrierOffset + canopyR + 2.0 + rng() * 4.5),
            (rng() - 0.5) * 8.0,
            scaleH,
            widthScale
          );
        }

        // Tier 1b: Ardennes forest undergrowth / sapling shrub layer along iconic Spa forest corridors
        if (inSpaIconicForest && rng() < 0.72) {
          const shrubH = 0.22 + rng() * 0.20;
          const shrubW = shrubH * (1.25 + rng() * 0.35);
          placeTree(
            side * (barrierOffset + 4.5 + rng() * 14.0),
            (rng() - 0.5) * 6.0,
            shrubH,
            shrubW
          );
        }

        // Tier 2: Mid canopy
        const tier2Chance = isAirfield ? 0.08 : inSpaIconicForest ? 0.95 : isOpenGpHills ? 0.35 : 0.82;
        if (rng() < tier2Chance) {
          const scaleH = 1.00 + rng() * 0.46;
          const widthScale = scaleH * (0.88 + rng() * 0.22);
          placeTree(
            side * (barrierOffset + 10.5 + rng() * 14.5),
            (rng() - 0.5) * 9.0,
            scaleH,
            widthScale
          );
        }

        // Break up the regular roadside rows with lower crowns and a second
        // backing row. All candidates still pass the mapped woodland mask.
        if (spaForest && rng() < (inSpaIconicForest ? .92 : .64)) {
          placeTree(side*(barrierOffset+7+rng()*17),rng()*10-5,.48+rng()*.37,1.06+rng()*.4);
          placeTree(side*(barrierOffset+32+rng()*31),rng()*13-6,1.15+rng()*.58,1.25+rng()*.48);
        }

        // Tier 3: Outer ridge
        const tier3Chance = isAirfield ? 0.22 : inSpaIconicForest ? 0.80 : isOpenGpHills ? 0.35 : 0.56;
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
