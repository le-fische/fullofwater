import { addWaterDetail, HarborReflection } from './water';
import { compactStaticGeometry } from './compact-geometry';
import { usesDetailedSurface } from '../gameplay/nurburgring-ai';
import * as THREE from 'three';
import { getSharedArdennesResources, getSharedSpruceResources } from '../streaming/forest-foliage';
import { applyEifelAtmosphericFog } from './atmospheric-fog';
import {
  CircuitRuntimeConfig,
  DemGrid,
  getCircuitRuntimeConfig,
  isInsidePolygon,
} from '../../common/circuit-registry';
import {
  CircuitFeatures,
  buildPolygonBounds,
  isDistanceInWrappedRange,
  isPointInPolygons,
} from '../../common/circuit-features';

export interface CircuitTerrainOptions {
  circuitId?: string;
  dem?: DemGrid;
  trackPointSets?: number[][][];
  config?: CircuitRuntimeConfig;
  features?: CircuitFeatures;
}

interface PlacedMountainTree {
  matrix: THREE.Matrix4;
  tint: THREE.Color;
  variant: number;
}

const MOUNTAIN_SPRUCE_TINTS: readonly THREE.Color[] = [
  new THREE.Color(0.72, 0.80, 0.72),
  new THREE.Color(0.60, 0.68, 0.62),
  new THREE.Color(0.80, 0.86, 0.78),
  new THREE.Color(0.55, 0.64, 0.58),
];

/**
 * Generates the parameterized circuit DEM landscape with track corridor sculpting
 * and 3x3 frustum-culled sprite tree sectors.
 */
export class CircuitTerrain {
  public mesh: THREE.Mesh;
  private geometry: THREE.BufferGeometry;
  private material: THREE.MeshStandardMaterial;
  private mountainSectors: THREE.InstancedMesh[] = [];
  private horizonMeshes: THREE.Mesh[] = [];
  private waterMeshes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>[] = [];
  private reflection?: HarborReflection;
  private terrainTiles: THREE.BufferGeometry[] = [];
  private sculptedHeights = new Float32Array(0);
  private demMeta = { x0: 0, z0: 0, step: 25, nx: 0, nz: 0 };
  private totalMountainTrees = 0;
  private readonly horizonSegments = 96;
  private horizonRadiusM = 0;
  private useTriangleHeights = false;
  private forestLodSummary = { lod0: 0, lod1: 0, lod2: 0, speciesCount: 1 };

  constructor(scene?: THREE.Scene, options: CircuitTerrainOptions = {}) {
    const circuitId = options.circuitId ?? 'nordschleife';
    const dem = options.dem;
    if (!dem) {
      throw new Error(
        `CircuitTerrain(${circuitId}) requires options.dem (use loadCircuitRuntimeAssets / loadEifelTerrainAssets).`
      );
    }
    const config = options.config ?? getCircuitRuntimeConfig(circuitId);
    const trackPointSets = options.trackPointSets ?? [];

    this.useTriangleHeights = circuitId === 'monza';
    const result = this.buildTerrainMesh(circuitId, dem, trackPointSets, config, options.features);
    this.mesh = result.mesh;
    this.geometry = result.geometry;
    this.material = result.material;
    this.buildHarborOrMarinaWater(circuitId, dem, trackPointSets);
    if (scene) {
      scene.add(this.mesh);
    }
  }

  public getMountainForestSectors(): THREE.InstancedMesh[] {
    return this.mountainSectors;
  }

  public getTotalMountainTreeCount(): number {
    return this.totalMountainTrees;
  }

  public getTerrainHorizonRadiusM(): number {
    return this.horizonRadiusM;
  }

  public getForestLodSummary(): { lod0: number; lod1: number; lod2: number; speciesCount: number } {
    return { ...this.forestLodSummary };
  }

  public getSculptedHeightField(): {
    x0: number;
    z0: number;
    step: number;
    nx: number;
    nz: number;
    heights: Float32Array;
  } | undefined {
    const { x0, z0, step, nx, nz } = this.demMeta;
    if (nx < 2 || nz < 2 || this.sculptedHeights.length !== nx * nz) return undefined;
    return { x0, z0, step, nx, nz, heights: this.sculptedHeights };
  }

  public sampleSculptedHeight(x: number, z: number, fallback = 0): number {
    const { x0, z0, step, nx, nz } = this.demMeta;
    if (nx < 2 || nz < 2 || this.sculptedHeights.length !== nx * nz) return fallback;
    const gx = (x - x0) / step;
    const gz = (z - z0) / step;
    if (gx < 0 || gx >= nx - 1 || gz < 0 || gz >= nz - 1) return fallback;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const i00 = iz * nx + ix;
    const h00 = this.sculptedHeights[i00];
    const h10 = this.sculptedHeights[i00 + 1];
    const h01 = this.sculptedHeights[i00 + nx];
    const h11 = this.sculptedHeights[i00 + nx + 1];
    // Use the same b-c diagonal as the terrain index buffer. Bilinear
    // interpolation can put the root above a sloping triangular face.
    if (this.useTriangleHeights) return fx+fz<=1
      ? h00+(h10-h00)*fx+(h01-h00)*fz
      : h11+(h01-h11)*(1-fx)+(h10-h11)*(1-fz);
    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
  }

  private buildTerrainMesh(
    circuitId: string,
    dem: DemGrid,
    trackPointSets: number[][][],
    config: CircuitRuntimeConfig,
    features?: CircuitFeatures
  ): {
    mesh: THREE.Mesh;
    geometry: THREE.BufferGeometry;
    material: THREE.MeshStandardMaterial;
  } {
    const { nx, nz, x0, z0, step, h } = dem;
    const totalVerts = nx * nz;
    this.demMeta = { x0, z0, step, nx, nz };
    this.sculptedHeights = new Float32Array(totalVerts);

    const positions = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);

    // Build spatial track centerline proximity map to weld terrain flush under the roadbed
    const trackGrid = new Map<string, { x: number; y: number; z: number; idx: number }[]>();
    const CELL = 45.0;
    const addTrackData = (pts: number[][], isPrimary: boolean) => {
      for (let pi = 0; pi < pts.length; pi++) {
        const p = pts[pi];
        const cx = Math.floor(p[0] / CELL);
        const cz = Math.floor(p[2] / CELL);
        for (let dx = -2; dx <= 2; dx++) {
          for (let dz = -2; dz <= 2; dz++) {
            const key = `${cx + dx},${cz + dz}`;
            let list = trackGrid.get(key);
            if (!list) {
              list = [];
              trackGrid.set(key, list);
            }
            list.push({ x: p[0], y: p[1], z: p[2], idx: isPrimary ? pi : -1 });
          }
        }
      }
    };
    trackPointSets.forEach((pts, sIdx) => addTrackData(pts, sIdx === 0));
    if (features?.pitLane?.roadwayPoints?.length) {
      for (const wp of features.pitLane.roadwayPoints) {
        const cx = Math.floor(wp.x / CELL);
        const cz = Math.floor(wp.z / CELL);
        for (let dx = -2; dx <= 2; dx++) {
          for (let dz = -2; dz <= 2; dz++) {
            const key = `${cx + dx},${cz + dz}`;
            let list = trackGrid.get(key);
            if (!list) {
              list = [];
              trackGrid.set(key, list);
            }
            list.push({ x: wp.x, y: wp.y, z: wp.z, idx: -2 });
          }
        }
      }
    }
    if (features?.inactiveBranches?.length) {
      for (const br of features.inactiveBranches) {
        for (const bp of br.points) {
          const cx = Math.floor(bp.x / CELL);
          const cz = Math.floor(bp.z / CELL);
          for (let dx = -2; dx <= 2; dx++) {
            for (let dz = -2; dz <= 2; dz++) {
              const key = `${cx + dx},${cz + dz}`;
              let list = trackGrid.get(key);
              if (!list) {
                list = [];
                trackGrid.set(key, list);
              }
              list.push({ x: bp.x, y: bp.y, z: bp.z, idx: -2 });
            }
          }
        }
      }
    }

    // 1. Populate heights & weld road corridor flush into 1:1 hillsides (no artificial valleys/moats)
    const isEifelTerrain =
      circuitId === 'nordschleife' || circuitId === '24h' || circuitId === 'gp_strecke';
    const minGridSafeR = Math.max(16.0, step * 0.78);
    const cellBoxHalf = isEifelTerrain ? step * 0.62 + 6.0 : features ? step * 0.72 + 8.0 : step * 0.52 + 4.0;
    const roadDepressionM = isEifelTerrain ? 1.40 : features ? 0.90 : 0.45;
    const pitDepressionM = 0.85;
    const lockedMask = new Uint8Array(totalVerts);
    const ceilingY = new Float32Array(totalVerts).fill(Infinity);
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const idx = iz * nx + ix;
        const wx = x0 + ix * step;
        const wz = z0 + iz * step;
        let wy = h[idx];

        const cx = Math.floor(wx / CELL);
        const cz = Math.floor(wz / CELL);
        const candidates = trackGrid.get(`${cx},${cz}`);
        if (candidates) {
          let minHorizSq = Infinity;
          let nearestY = 0;
          let nearestIdx = -1;
          let minStackY = Infinity;
          let minCellY = Infinity;
          for (const tp of candidates) {
            const dSq = (wx - tp.x) * (wx - tp.x) + (wz - tp.z) * (wz - tp.z);
            if (dSq < minHorizSq) {
              minHorizSq = dSq;
              nearestY = tp.y;
              nearestIdx = tp.idx;
            }
            if (dSq < 24.0 * 24.0 && tp.y < minStackY) {
              minStackY = tp.y;
            }
            if (Math.abs(wx - tp.x) <= cellBoxHalf && Math.abs(wz - tp.z) <= cellBoxHalf && tp.y < minCellY) {
              minCellY = tp.y;
            }
          }
          const minHorizDist = Math.sqrt(minHorizSq);
          const primaryPtsLen = Math.max(1, (trackPointSets[0]?.length ?? 1) * 5);
          const inPitCorridor = Boolean(
            features?.pitLane &&
              nearestIdx >= 0 &&
              isDistanceInWrappedRange(
                nearestIdx * 5,
                features.pitLane.entryStartM - 30,
                features.pitLane.exitEndM + 30,
                primaryPtsLen
              )
          );
          const maxBar =
            features && nearestIdx >= 0
              ? Math.max(features.leftBarrierM[nearestIdx] ?? 5.0, features.rightBarrierM[nearestIdx] ?? 5.0)
              : 5.0;
          const trueBarrierReach = 8.8 + maxBar + step * 1.15;
          const featureSpan =
            nearestIdx === -2
              ? 24.0
              : features && nearestIdx >= 0
                ? Math.min(64.0, Math.max(inPitCorridor ? 28.0 + step : 0, trueBarrierReach))
                : minGridSafeR;
          const corridorR = Math.max(minGridSafeR, featureSpan);
          const outerBlendR = corridorR + 55.0;

          if (minHorizDist < outerBlendR) {
            const hasMultiLevelBelow = minStackY < nearestY - 3.5;
            const localDep = nearestIdx === -2 ? pitDepressionM : roadDepressionM;
            const targetY = (hasMultiLevelBelow ? minStackY : nearestY) - localDep;
            if (minHorizDist <= corridorR) {
              wy = hasMultiLevelBelow ? Math.min(wy, targetY) : targetY;
            } else {
              const blend = (minHorizDist - corridorR) / (outerBlendR - corridorR);
              const sBlend = blend * blend * (3 - 2 * blend);
              const welded = hasMultiLevelBelow ? Math.min(wy, targetY) : targetY;
              wy = THREE.MathUtils.lerp(welded, wy, sBlend);
            }
          }
          const ceilDep = nearestIdx === -2 ? pitDepressionM : roadDepressionM;
          if (minHorizDist <= corridorR + step * 0.5) {
            const baseCeil = (minStackY < nearestY - 3.5 ? minStackY : nearestY) - ceilDep;
            const taper =
              minHorizDist <= corridorR
                ? 0
                : ((minHorizDist - corridorR) / Math.max(0.01, step * 0.5)) * 0.45;
            ceilingY[idx] = Math.min(ceilingY[idx], baseCeil + taper);
          }
          if (minCellY < Infinity) {
            // At Spa the 25 m DEM cell can contain both the bottom and the
            // climb out of Eau Rouge. Avoid flattening the uphill vertices
            // to the downhill elevation while retaining the local road cap.
            const allowance = usesDetailedSurface(circuitId) && (nearestIdx === -2 || inPitCorridor)
              ? Math.min(0.9, Math.max(0, nearestY - minCellY) * 0.45) : 0;
            ceilingY[idx] = Math.min(ceilingY[idx], minCellY - ceilDep + allowance);
            wy = Math.min(wy, ceilingY[idx]);
          }
          const tightLockR =
            nearestIdx === -2
              ? Math.max(18.0, step * 0.85)
              : features && nearestIdx >= 0
                ? Math.min(54.0, 8.8 + maxBar + step * 0.85)
                : 15.0;
          if (minHorizDist <= tightLockR || minCellY < Infinity) {
            lockedMask[idx] = 1;
          }
        }

        this.sculptedHeights[idx] = wy;
        const vIdx2 = idx * 2;
        uvs[vIdx2] = ix / (nx - 1);
        uvs[vIdx2 + 1] = iz / (nz - 1);
      }
    }

    // 1b. Relax unlocked hillside vertices (5 passes) so carved road corridors never leave sheer vertical cliffs
    const relaxBuf = new Float32Array(totalVerts);
    for (let pass = 0; pass < 5; pass++) {
      relaxBuf.set(this.sculptedHeights);
      for (let iz = 1; iz < nz - 1; iz++) {
        const row = iz * nx;
        for (let ix = 1; ix < nx - 1; ix++) {
          const idx = row + ix;
          if (lockedMask[idx]) continue;
          const avg =
            0.25 *
            (this.sculptedHeights[idx - 1] +
              this.sculptedHeights[idx + 1] +
              this.sculptedHeights[idx - nx] +
              this.sculptedHeights[idx + nx]);
          const blended = this.sculptedHeights[idx] * 0.45 + avg * 0.55;
          relaxBuf[idx] = Math.min(blended, ceilingY[idx]);
        }
      }
      this.sculptedHeights.set(relaxBuf);
    }

    // Limit the slope at the edge of the Spa cut. Two directional sweeps
    // only lower high neighbours, so the road clearance ceiling still holds.
    if (usesDetailedSurface(circuitId)) {
      const h = this.sculptedHeights;
      const rise = step * 0.7;
      for (let i = 0; i < totalVerts; i++) {
        if (i % nx) h[i] = Math.min(h[i], h[i - 1] + rise);
        if (i >= nx) h[i] = Math.min(h[i], h[i - nx] + rise);
      }
      for (let i = totalVerts - 1; i >= 0; i--) {
        if ((i + 1) % nx) h[i] = Math.min(h[i], h[i + 1] + rise);
        if (i + nx < totalVerts) h[i] = Math.min(h[i], h[i + nx] + rise);
      }
    }

    for (let idx = 0; idx < totalVerts; idx++) {
      const wx = x0 + (idx % nx) * step;
      const wz = z0 + Math.floor(idx / nx) * step;
      const vIdx3 = idx * 3;
      positions[vIdx3] = wx;
      positions[vIdx3 + 1] = this.sculptedHeights[idx];
      positions[vIdx3 + 2] = wz;
    }

    // 2. Build triangle indices
    const numQuads = (nx - 1) * (nz - 1);
    const indices = new Uint32Array(numQuads * 6);
    let iIdx = 0;

    for (let iz = 0; iz < nz - 1; iz++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const row1 = iz * nx + ix;
        const row2 = (iz + 1) * nx + ix;

        const a = row1;
        const b = row1 + 1;
        const c = row2;
        const d = row2 + 1;

        indices[iIdx++] = a;
        indices[iIdx++] = c;
        indices[iIdx++] = b;

        indices[iIdx++] = b;
        indices[iIdx++] = c;
        indices[iIdx++] = d;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeVertexNormals();

    // 3. Biome-aware terrain vertex colors
    const normalAttr = geometry.getAttribute('normal');
    let minH = Infinity;
    let maxH = -Infinity;
    for (let i = 0; i < h.length; i++) {
      if (h[i] < minH) minH = h[i];
      if (h[i] > maxH) maxH = h[i];
    }
    const hSpan = Math.max(10.0, maxH - minH);

    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const idx = iz * nx + ix;
        const y = h[idx];
        const ny = normalAttr.getY(idx);
        const hNorm = Math.max(0, Math.min(1, (y - minH) / hSpan));

        let r = 0.08;
        let g = 0.16;
        let b = 0.07;

        if (config.biome === 'desert_middle_east') {
          r = THREE.MathUtils.lerp(0.56, 0.44, hNorm);
          g = THREE.MathUtils.lerp(0.47, 0.37, hNorm);
          b = THREE.MathUtils.lerp(0.34, 0.27, hNorm);
        } else if (config.biome === 'california_hills') {
          r = THREE.MathUtils.lerp(0.42, 0.32, hNorm);
          g = THREE.MathUtils.lerp(0.36, 0.28, hNorm);
          b = THREE.MathUtils.lerp(0.18, 0.14, hNorm);
        } else if (config.biome === 'airfield_flat') {
          r = THREE.MathUtils.lerp(0.14, 0.18, hNorm);
          g = THREE.MathUtils.lerp(0.22, 0.24, hNorm);
          b = THREE.MathUtils.lerp(0.10, 0.12, hNorm);
        } else if (config.biome === 'tarmac_runoff_modern') {
          r = THREE.MathUtils.lerp(0.19, 0.15, hNorm);
          g = THREE.MathUtils.lerp(0.24, 0.19, hNorm);
          b = THREE.MathUtils.lerp(0.12, 0.10, hNorm);
        } else if (config.biome === 'harbor_street') {
          r = THREE.MathUtils.lerp(0.30, 0.36, hNorm);
          g = THREE.MathUtils.lerp(0.28, 0.33, hNorm);
          b = THREE.MathUtils.lerp(0.24, 0.28, hNorm);
        } else if (config.biome === 'urban_street') {
          r = THREE.MathUtils.lerp(0.16, 0.22, hNorm);
          g = THREE.MathUtils.lerp(0.17, 0.23, hNorm);
          b = THREE.MathUtils.lerp(0.19, 0.25, hNorm);
        } else if (config.biome === 'eucalyptus_au') {
          r = THREE.MathUtils.lerp(0.22, 0.26, hNorm);
          g = THREE.MathUtils.lerp(0.23, 0.24, hNorm);
          b = THREE.MathUtils.lerp(0.11, 0.13, hNorm);
        } else if (y < 410 && (circuitId === 'nordschleife' || circuitId === '24h' || circuitId === 'gp_strecke')) {
          r = 0.10;
          g = 0.19;
          b = 0.08;
        } else if (y < 560 && (circuitId === 'nordschleife' || circuitId === '24h' || circuitId === 'gp_strecke')) {
          const t = (y - 410) / (560 - 410);
          r = THREE.MathUtils.lerp(0.08, 0.06, t);
          g = THREE.MathUtils.lerp(0.16, 0.12, t);
          b = THREE.MathUtils.lerp(0.07, 0.05, t);
        } else if (circuitId === 'nordschleife' || circuitId === '24h' || circuitId === 'gp_strecke') {
          const t = Math.min(1.0, (y - 560) / (720 - 560));
          r = THREE.MathUtils.lerp(0.07, 0.12, t);
          g = THREE.MathUtils.lerp(0.13, 0.16, t);
          b = THREE.MathUtils.lerp(0.06, 0.08, t);
        } else {
          r = THREE.MathUtils.lerp(0.10, 0.07, hNorm);
          g = THREE.MathUtils.lerp(0.19, 0.14, hNorm);
          b = THREE.MathUtils.lerp(0.08, 0.06, hNorm);
        }

        if (ny < 0.90) {
          const steepness = (0.90 - ny) / 0.40;
          const rockBlend = Math.min(1.0, steepness);
          const rock =
            config.biome === 'desert_middle_east'
              ? [0.36, 0.30, 0.22]
              : config.biome === 'california_hills'
                ? [0.32, 0.26, 0.19]
                : config.biome === 'eucalyptus_au'
                  ? [0.24, 0.16, 0.11]
                  : config.biome === 'harbor_street'
                    ? [0.42, 0.39, 0.34]
                    : [0.09, 0.10, 0.08];
          r = THREE.MathUtils.lerp(r, rock[0], rockBlend);
          g = THREE.MathUtils.lerp(g, rock[1], rockBlend);
          b = THREE.MathUtils.lerp(b, rock[2], rockBlend);
        }

        if (usesDetailedSurface(circuitId)) {
          // Broad patches of cooler woods and sunlit straw in open meadows.
          const meadow=.5+.25*Math.sin(ix*.31+iz*.18)+.25*Math.cos(iz*.27-ix*.13);
          r*=.85+.46*meadow;
          g*=.78+.26*meadow;
          b*=.96-.24*meadow;
        }
        const noise = Math.sin(ix * 0.45) * Math.cos(iz * 0.45) * 0.02;
        const maxCh =
          config.biome === 'desert_middle_east'
            ? 0.65
            : config.biome === 'california_hills' || config.biome === 'harbor_street'
              ? 0.55
              : 0.45;
        r = Math.max(0.03, Math.min(maxCh, r + noise));
        g = Math.max(0.05, Math.min(maxCh, g + noise * 1.2));
        b = Math.max(0.03, Math.min(maxCh, b + noise * 0.8));

        const vIdx3 = idx * 3;
        colors[vIdx3] = r;
        colors[vIdx3 + 1] = g;
        colors[vIdx3 + 2] = b;
      }
    }

    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: false,
      polygonOffset: true,
      polygonOffsetFactor: 6,
      polygonOffsetUnits: 6,
    });
    applyEifelAtmosphericFog(
      material,
      (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`
          )
          .replace(
            '#include <defaultnormal_vertex>',
            `#include <defaultnormal_vertex>
vTerrainWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
          )
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
vTerrainWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;
float eifelHash2(vec2 p) {
  vec2 k = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(k.x + k.y) * 43758.5453123);
}
float eifelValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(eifelHash2(i + vec2(0.0, 0.0)), eifelHash2(i + vec2(1.0, 0.0)), u.x),
    mix(eifelHash2(i + vec2(0.0, 1.0)), eifelHash2(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`
          )
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
float tNoiseCoarse = eifelValueNoise( vTerrainWorldPos.xz * 0.045 );
float tNoiseFine = eifelValueNoise( vTerrainWorldPos.xz * 0.22 );
float organicGrain = 0.84 + 0.30 * ( tNoiseCoarse * 0.65 + tNoiseFine * 0.35 );
diffuseColor.rgb *= organicGrain;
${usesDetailedSurface(circuitId) ? `
float swath = sin(dot(vTerrainWorldPos.xz,vec2(.49,.34)) + 2.2*tNoiseCoarse);
float grassLight = .91+.18*tNoiseFine+.048*swath;
diffuseColor.rgb *= mix(vec3(.76,.84,.94),vec3(1.29,1.12,.86),tNoiseCoarse)*grassLight;` : ''}
float slateFactor = 1.0 - smoothstep( 0.62, 0.86, clamp( vTerrainWorldNormal.y, 0.0, 1.0 ) );
float strata = 0.78 + 0.34 * sin( vTerrainWorldPos.y * 0.48 + tNoiseCoarse * 4.2 );
vec3 slateTint = vec3( 0.14, 0.14, 0.13 ) * strata * ( 0.85 + 0.3 * tNoiseFine );
diffuseColor.rgb = mix( diffuseColor.rgb, slateTint, slateFactor * 0.78 );`
          );
      },
      'eifel_terrain_detail_v1'
    );

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${circuitId}_TerrainLandscape`;
    if (circuitId === 'spa_francorchamps') {
      mesh.userData.acCollisionName = '1GRASS_SPA_TERRAIN';
    } else if (circuitId === 'monza') {
      mesh.userData.acCollisionName = '1GRASS_MONZA_TERRAIN';
    } else if (circuitId === 'red_bull_ring') {
      mesh.userData.acCollisionName = '1GRASS_RBR_TERRAIN';
    }
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.frustumCulled = false;

    this.buildArdennesHorizonRing(mesh, material, nx, nz, circuitId, dem);
    this.buildMountainForestSectors(mesh, geometry, positions, nx, nz, circuitId, dem, trackPointSets, config, features);

    compactStaticGeometry(geometry);
    this.tileGround(mesh, nx, nz);
    return { mesh, geometry, material };
  }

  /** Share vertex buffers across tiles and give each tile a tight culling sphere.
   * The original grid stays addressable for height queries, without drawing it twice.
   */
  private tileGround(mesh: THREE.Mesh, nx: number, nz: number): void {
    const grid = mesh.geometry;
    if (nx * nz < 65536 || !grid.index) return;
    const side = Math.max(96, Math.ceil(Math.max(nx, nz) / 7));
    const indices = grid.index.array;
    const point = new THREE.Vector3();
    const positions = grid.getAttribute('position');
    const bounds = new THREE.Box3();
    for (let z = 0; z < nz - 1; z += side) {
      for (let x = 0; x < nx - 1; x += side) {
        const w = Math.min(side, nx - 1 - x);
        const h = Math.min(side, nz - 1 - z);
        const tile = new THREE.BufferGeometry();
        const local = new Uint32Array(w * h * 6);
        bounds.makeEmpty();
        for (let j = 0; j <= h; ++j) {
          const offset = ((z + j) * (nx - 1) + x) * 6;
          if (j < h) local.set(indices.subarray(offset, offset + w * 6), j * w * 6);
          for (let i = 0; i <= w; ++i) {
            point.fromBufferAttribute(positions, (z + j) * nx + x + i);
            bounds.expandByPoint(point);
          }
        }
        for (const [name, attribute] of Object.entries(grid.attributes)) tile.setAttribute(name, attribute);
        tile.setIndex(new THREE.BufferAttribute(local, 1));
        tile.boundingBox = bounds.clone();
        tile.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
        const child = new THREE.Mesh(tile, mesh.material);
        child.name = mesh.name + '_' + x + '_' + z;
        child.receiveShadow = true;
        mesh.add(child);
        this.terrainTiles.push(tile);
      }
    }
    grid.setIndex(null);
    grid.setDrawRange(0, 0);
  }

  /**
   * Extends Spa-Francorchamps rolling Ardennes hills seamlessly outward from the sculpted DEM
   * perimeter to a 5.5 km radius so no world edges appear from cockpit or helicopter cameras.
   */
  private buildArdennesHorizonRing(
    parentMesh: THREE.Mesh,
    material: THREE.MeshStandardMaterial,
    nx: number,
    nz: number,
    circuitId: string,
    dem: DemGrid
  ): void {
    const { x0, z0, step } = dem;
    const spanX = (nx - 1) * step;
    const spanZ = (nz - 1) * step;
    const cx = x0 + spanX * 0.5;
    const cz = z0 + spanZ * 0.5;
    const halfX = spanX * 0.5;
    const halfZ = spanZ * 0.5;

    const isExtendedHorizon =
      circuitId === 'spa_francorchamps' ||
      circuitId === 'monza' ||
      circuitId === 'red_bull_ring';
    if (!isExtendedHorizon) {
      this.horizonRadiusM = Math.hypot(halfX, halfZ);
      return;
    }

    const isMonza = circuitId === 'monza';
    const isRbr = circuitId === 'red_bull_ring';
    const fallbackBaseY = isMonza ? 182.0 : isRbr ? 682.0 : 415.0;

    const TARGET_RADIUS_M = 5500;
    const ANGULAR_SEGS = this.horizonSegments;
    const RADIAL_RINGS = 14;
    const vertsPerRing = ANGULAR_SEGS;
    const positions = new Float32Array((RADIAL_RINGS + 1) * vertsPerRing * 3);
    const colors = new Float32Array((RADIAL_RINGS + 1) * vertsPerRing * 3);
    const indices: number[] = [];

    for (let r = 0; r <= RADIAL_RINGS; r++) {
      const t = r / RADIAL_RINGS;
      const smoothT = t * t * (3 - 2 * t);
      const radialCurve = Math.pow(t, 1.35);

      for (let a = 0; a < ANGULAR_SEGS; a++) {
        const theta = (a / ANGULAR_SEGS) * Math.PI * 2;
        const dx = Math.cos(theta);
        const dz = Math.sin(theta);

        // Project ray onto outer DEM rectangle boundary so ring 0 welds seamlessly
        const txRect = Math.abs(dx) > 1e-6 ? halfX / Math.abs(dx) : Infinity;
        const tzRect = Math.abs(dz) > 1e-6 ? halfZ / Math.abs(dz) : Infinity;
        const rimDist = Math.min(txRect, tzRect);
        const rimX = cx + dx * rimDist;
        const rimZ = cz + dz * rimDist;
        const rimY = this.sampleSculptedHeight(rimX, rimZ, fallbackBaseY);

        const dist = rimDist + (TARGET_RADIUS_M - rimDist) * radialCurve;
        const wx = cx + dx * dist;
        const wz = cz + dz * dist;

        let targetY: number;
        if (isMonza) {
          // Flat-to-gentle Lombard Plain rising toward distant northern Pre-Alps (-Z)
          const northWeight = Math.max(0, Math.min(1, (-dz + 0.15) / 1.15));
          const preAlps =
            northWeight *
            northWeight *
            (40.0 + Math.sin(wx * 0.0014 + 0.7) * 20.0 + Math.cos(wx * 0.0029) * 10.0);
          const plain = Math.sin(wx * 0.0009) * Math.cos(wz * 0.0008) * 6.0 + 3.0;
          targetY = Math.max(170.0, Math.min(265.0, 182.0 + plain + preAlps * t));
        } else if (isRbr) {
          // Rolling Styrian Alps valley ridges surrounding Spielberg (~650..920m)
          const ridge =
            Math.sin(wx * 0.00095 + 0.3) * Math.cos(wz * 0.00085 - 0.5) * 95.0 +
            Math.sin(wx * 0.0021 - wz * 0.0017 + 1.1) * 42.0 +
            Math.cos(wx * 0.0005 + wz * 0.00045) * 58.0 +
            70.0 * Math.pow(t, 1.1);
          targetY = Math.max(645.0, Math.min(935.0, 690.0 + ridge));
        } else {
          // Multi-octave rolling Ardennes valley ridges (~365..520m matching Wallonia relief)
          const hill =
            Math.sin(wx * 0.0011 + 0.4) * Math.cos(wz * 0.0009 - 0.3) * 48.0 +
            Math.sin(wx * 0.0023 - wz * 0.0019 + 1.2) * 24.0 +
            Math.cos(wx * 0.00045 + wz * 0.00052) * 32.0 +
            18.0;
          targetY = Math.max(365.0, Math.min(525.0, 422.0 + hill));
        }
        const wy = THREE.MathUtils.lerp(rimY, targetY, smoothT);

        const vi = (r * vertsPerRing + a) * 3;
        positions[vi] = wx;
        positions[vi + 1] = wy;
        positions[vi + 2] = wz;

        const fNoise = 0.5 + 0.5 * Math.sin(wx * 0.0035 + wz * 0.0027);
        const shade = 0.80 + 0.24 * Math.sin(wx * 0.0061 - wz * 0.0049);
        if (isMonza) {
          colors[vi] = THREE.MathUtils.lerp(0.11, 0.17, fNoise) * shade;
          colors[vi + 1] = THREE.MathUtils.lerp(0.19, 0.26, fNoise) * shade;
          colors[vi + 2] = THREE.MathUtils.lerp(0.08, 0.13, fNoise) * shade;
        } else if (isRbr) {
          colors[vi] = THREE.MathUtils.lerp(0.09, 0.15, fNoise) * shade;
          colors[vi + 1] = THREE.MathUtils.lerp(0.18, 0.27, fNoise) * shade;
          colors[vi + 2] = THREE.MathUtils.lerp(0.07, 0.11, fNoise) * shade;
        } else {
          colors[vi] = THREE.MathUtils.lerp(0.08, 0.14, fNoise) * shade;
          colors[vi + 1] = THREE.MathUtils.lerp(0.16, 0.24, fNoise) * shade;
          colors[vi + 2] = THREE.MathUtils.lerp(0.07, 0.12, fNoise) * shade;
        }
      }
    }

    for (let r = 0; r < RADIAL_RINGS; r++) {
      for (let a = 0; a < ANGULAR_SEGS; a++) {
        const aNext = (a + 1) % ANGULAR_SEGS;
        const i00 = r * vertsPerRing + a;
        const i10 = r * vertsPerRing + aNext;
        const i01 = (r + 1) * vertsPerRing + a;
        const i11 = (r + 1) * vertsPerRing + aNext;
        if (isMonza) indices.push(i00, i10, i01, i10, i11, i01);
        else indices.push(i00, i01, i10, i10, i01, i11);
      }
    }

    const hGeo = new THREE.BufferGeometry();
    hGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    hGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    hGeo.setIndex(indices);
    hGeo.computeVertexNormals();

    const hMesh = new THREE.Mesh(hGeo, material);
    if (isMonza) {
      hMesh.name = 'monza_Parco_Horizon_5km';
      hMesh.userData.acCollisionName = '1GRASS_MONZA_HORIZON_5KM';
    } else if (isRbr) {
      hMesh.name = 'red_bull_ring_Styrian_Horizon_5km';
      hMesh.userData.acCollisionName = '1GRASS_RBR_HORIZON_5KM';
    } else {
      hMesh.name = 'spa_francorchamps_Ardennes_Horizon_5km';
      hMesh.userData.acCollisionName = '1GRASS_SPA_HORIZON_5KM';
    }
    hMesh.receiveShadow = true;
    hMesh.castShadow = false;
    hMesh.frustumCulled = false;

    parentMesh.add(hMesh);
    this.horizonMeshes.push(hMesh);
    this.horizonRadiusM = TARGET_RADIUS_M;
  }

  private buildMountainForestSectors(
    parentMesh: THREE.Mesh,
    terrainGeometry: THREE.BufferGeometry,
    positions: Float32Array,
    nx: number,
    nz: number,
    circuitId: string,
    dem: DemGrid,
    trackPointSets: number[][][],
    config: CircuitRuntimeConfig,
    features?: CircuitFeatures
  ): void {
    const forestPolyBounds = features?.hasRealForestMap
      ? buildPolygonBounds(features.forestPolygons)
      : null;
    if (
      config.biome === 'desert_middle_east' ||
      config.biome === 'urban_street' ||
      config.biome === 'harbor_street' ||
      config.biome === 'airfield_flat' ||
      (forestPolyBounds !== null && forestPolyBounds.length === 0)
    ) {
      this.totalMountainTrees = 0;
      this.mountainSectors = [];
      return;
    }

    const isSpaArdennes =
      circuitId === 'spa_francorchamps' ||
      circuitId === 'monza' ||
      circuitId === 'red_bull_ring' ||
      circuitId === 'gp_strecke' ||
      circuitId === 'nordschleife' ||
      circuitId === '24h';
    const ardennesRes = isSpaArdennes ? getSharedArdennesResources() : null;
    const { geometry: spruceGeo, material: spruceMat } = ardennesRes
      ? { geometry: ardennesRes.lodGeometries[0], material: ardennesRes.material }
      : getSharedSpruceResources();
    const canopyAo = new Float32Array(nx * nz).fill(1.0);

    const trackGrid = new Map<string, [number, number][]>();
    const CELL = 50.0;
    const addPoints = (pts: number[][]) => {
      for (const p of pts) {
        const cx = Math.floor(p[0] / CELL);
        const cz = Math.floor(p[2] / CELL);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            const key = `${cx + dx},${cz + dz}`;
            let list = trackGrid.get(key);
            if (!list) {
              list = [];
              trackGrid.set(key, list);
            }
            list.push([p[0], p[2]]);
          }
        }
      }
    };
    for (const pts of trackPointSets) {
      addPoints(pts);
    }
    const pitNodesForTrees = features?.pitLane?.roadwayPoints ?? [];
    const branchPtsForTrees: Array<{ x: number; z: number; halfW: number }> = [];
    if (features?.inactiveBranches?.length) {
      for (const br of features.inactiveBranches) {
        for (const bp of br.points) {
          branchPtsForTrees.push({ x: bp.x, z: bp.z, halfW: (bp.widthM || 11.0) * 0.5 });
        }
      }
    }
    const structZones: Array<{ x: number; z: number; rSq: number }> = [];
    if (features?.grandstands?.length) {
      for (const gs of features.grandstands) {
        const r = Math.hypot(gs.lengthM * 0.5, gs.widthM * 0.5) + 12.0;
        structZones.push({ x: gs.x, z: gs.z, rSq: r * r });
      }
    }
    if (features?.buildings?.length) {
      for (const b of features.buildings) {
        const r = Math.hypot(b.lengthM * 0.5, b.widthM * 0.5) + 10.0;
        structZones.push({ x: b.x, z: b.z, rSq: r * r });
      }
    }
    const isNearExcludedFeature = (tx: number, tz: number): boolean => {
      for (let p = 0; p < pitNodesForTrees.length; p++) {
        const wp = pitNodesForTrees[p];
        const minR = wp.widthM * 0.5 + 8.0;
        const dx = tx - wp.x;
        const dz = tz - wp.z;
        if (dx * dx + dz * dz < minR * minR) return true;
      }
      for (let p = 0; p < branchPtsForTrees.length; p++) {
        const bp = branchPtsForTrees[p];
        const minR = bp.halfW + 8.0;
        const dx = tx - bp.x;
        const dz = tz - bp.z;
        if (dx * dx + dz * dz < minR * minR) return true;
      }
      for (let p = 0; p < structZones.length; p++) {
        const sz = structZones[p];
        const dx = tx - sz.x;
        const dz = tz - sz.z;
        if (dx * dx + dz * dz < sz.rSq) return true;
      }
      return false;
    };

    const isNearTrackDist = (tx: number, tz: number): number => {
      const cx = Math.floor(tx / CELL);
      const cz = Math.floor(tz / CELL);
      const candidates = trackGrid.get(`${cx},${cz}`);
      if (!candidates) return Infinity;
      let minSq = Infinity;
      for (const [px, pz] of candidates) {
        const dx = tx - px;
        const dz = tz - pz;
        const dSq = dx * dx + dz * dz;
        if (dSq < minSq) minSq = dSq;
      }
      return Math.sqrt(minSq);
    };

    const isNearTrack = (tx: number, tz: number, minDist = 46.0): boolean =>
      isNearTrackDist(tx, tz) < minDist;

    const { x0, z0, step, h } = dem;
    const worldSpanX = Math.max(1, (nx - 1) * step);
    const worldSpanZ = Math.max(1, (nz - 1) * step);
    const isEifel = circuitId === 'nordschleife' || circuitId === '24h' || circuitId === 'gp_strecke';
    let minTreeY = 240.0;
    let maxTreeY = 720.0;
    if (!isEifel) {
      minTreeY = Math.min(...h) - 5.0;
      maxTreeY = Math.max(...h) + 5.0;
    }

    // 3x3 frustum-culled spatial sectors, capped cleanly at <= 3,600 distant spruce trees
    const SECTORS_AXIS = 3;
    const sectorBuckets: PlacedMountainTree[][] = Array.from(
      { length: SECTORS_AXIS * SECTORS_AXIS },
      () => []
    );

    const MAX_MOUNTAIN_TREES = 3600;
    const dummy = new THREE.Object3D();
    let count = 0;

    const isSparseHills = config.biome === 'california_hills' || config.biome === 'tarmac_runoff_modern';
    const isMediumEuc = config.biome === 'eucalyptus_au';

    for (let iz = 1; iz < nz - 1; iz += 2) {
      for (let ix = 1; ix < nx - 1; ix += 2) {
        if (count >= MAX_MOUNTAIN_TREES) break;
        if (isSparseHills && (ix * 7 + iz * 13) % 4 !== 0) continue;
        if (isMediumEuc && (ix * 5 + iz * 11) % 2 !== 0) continue;

        const idx = iz * nx + ix;
        const x = positions[idx * 3];
        const y = positions[idx * 3 + 1];
        const z = positions[idx * 3 + 2];

        if (y < minTreeY || y > maxTreeY) continue;
        if (isEifel && x > -1360 && x < -1100 && z > 3160 && z < 3480) continue;
        if (config.pitExclusionPolygons.some((poly) => isInsidePolygon(x, z, poly))) continue;

        const treesPerCell = !isEifel || (y > 430.0 && y < 650.0) ? 2 : 1;
        for (let t = 0; t < treesPerCell; t++) {
          if (count >= MAX_MOUNTAIN_TREES) break;

          const angle = (t / treesPerCell) * Math.PI * 2 + (ix * 7.3 + iz * 11.9);
          const rad = 8.0 + Math.abs(Math.sin(ix * 3.1 + iz * 5.7 + t)) * 32.0;
          const tx = x + Math.cos(angle) * rad;
          const tz = z + Math.sin(angle) * rad;

          if (isNearTrack(tx, tz, 46.0)) continue;
          if (isNearExcludedFeature(tx, tz)) continue;
          if (forestPolyBounds && !isPointInPolygons(tx, tz, forestPolyBounds)) continue;

          const ty = this.sampleSculptedHeight(tx, tz, y);
          const scaleH = 0.95 + Math.abs(Math.sin(count * 7.3)) * 0.65; // ~21m to 35m ridges
          const scaleW = scaleH * (0.95 + Math.abs(Math.cos(count * 3.1)) * 0.25);

          dummy.position.set(tx, ty - 1.5, tz);
          dummy.rotation.set(0, Math.sin(count * 1.7) * Math.PI, 0);
          dummy.scale.set(scaleW, scaleH, scaleW);
          dummy.updateMatrix();

          const sx = Math.min(SECTORS_AXIS - 1, Math.max(0, Math.floor(((tx - x0) / worldSpanX) * SECTORS_AXIS)));
          const sz = Math.min(SECTORS_AXIS - 1, Math.max(0, Math.floor(((tz - z0) / worldSpanZ) * SECTORS_AXIS)));
          const tint = MOUNTAIN_SPRUCE_TINTS[count % MOUNTAIN_SPRUCE_TINTS.length];
          const variant = (count * 7 + ix * 3 + iz) & 3;

          // Bake zero-cost forest canopy AO darkening onto surrounding DEM vertices (~24m radius)
          const gx = Math.round((tx - x0) / step);
          const gz = Math.round((tz - z0) / step);
          for (let dz = -1; dz <= 1; dz++) {
            const vZ = gz + dz;
            if (vZ < 0 || vZ >= nz) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const vX = gx + dx;
              if (vX < 0 || vX >= nx) continue;
              const vIdx = vZ * nx + vX;
              const targetAo = dz === 0 && dx === 0 ? 0.62 : 0.78;
              if (targetAo < canopyAo[vIdx]) {
                canopyAo[vIdx] = targetAo;
              }
            }
          }

          sectorBuckets[sz * SECTORS_AXIS + sx].push({
            matrix: dummy.matrix.clone(),
            tint,
            variant,
          });
          count++;
        }
      }
      if (count >= MAX_MOUNTAIN_TREES) break;
    }

    // Apply baked canopy AO to terrain vertex colors at 0ms runtime GPU cost
    const terrainColorAttr = terrainGeometry.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (terrainColorAttr) {
      const colArr = terrainColorAttr.array as Float32Array;
      for (let i = 0; i < nx * nz; i++) {
        const ao = canopyAo[i];
        if (ao < 0.999) {
          colArr[i * 3] *= ao;
          colArr[i * 3 + 1] *= ao;
          colArr[i * 3 + 2] *= ao;
        }
      }
      terrainColorAttr.needsUpdate = true;
    }

    this.totalMountainTrees = count;
    this.mountainSectors = [];

    const lodCounts = { lod0: 0, lod1: 0, lod2: 0 };
    const trackCenterX = x0 + worldSpanX * 0.5;
    const trackCenterZ = z0 + worldSpanZ * 0.5;

    for (let sz = 0; sz < SECTORS_AXIS; sz++) {
      for (let sx = 0; sx < SECTORS_AXIS; sx++) {
        const bucket = sectorBuckets[sz * SECTORS_AXIS + sx];
        if (bucket.length === 0) continue;

        let lodTier: 0 | 1 | 2 = 0;
        let baseGeo = spruceGeo;
        if (isSpaArdennes && ardennesRes) {
          const secCx = x0 + ((sx + 0.5) / SECTORS_AXIS) * worldSpanX;
          const secCz = z0 + ((sz + 0.5) / SECTORS_AXIS) * worldSpanZ;
          const secDist = Math.hypot(secCx - trackCenterX, secCz - trackCenterZ);
          lodTier = secDist < 650 ? 0 : secDist < 1250 ? 1 : 2;
          baseGeo = ardennesRes.lodGeometries[lodTier];
        }
        if (lodTier === 0) lodCounts.lod0 += bucket.length;
        else if (lodTier === 1) lodCounts.lod1 += bucket.length;
        else lodCounts.lod2 += bucket.length;

        const sectorGeo = baseGeo.clone();
        const variantArray = new Float32Array(bucket.length);
        const variantAttr = new THREE.InstancedBufferAttribute(variantArray, 1);
        sectorGeo.setAttribute('aTreeVariant', variantAttr);

        const sectorMesh = new THREE.InstancedMesh(sectorGeo, spruceMat, bucket.length);
        const sectorPrefix =
          circuitId === 'monza'
            ? 'Monza_Parco_Forest'
            : circuitId === 'red_bull_ring'
              ? 'RBR_Styrian_Forest'
              : 'Spa_Ardennes_Forest';
        sectorMesh.name = isSpaArdennes
          ? `${sectorPrefix}_LOD${lodTier}_${sx}_${sz}`
          : `Eifel_Mountain_Forest_Sector_${sx}_${sz}`;
        sectorMesh.userData.lodTier = lodTier;
        sectorMesh.frustumCulled = true;
        sectorMesh.receiveShadow = true;
        sectorMesh.castShadow = false;

        for (let i = 0; i < bucket.length; i++) {
          sectorMesh.setMatrixAt(i, bucket[i].matrix);
          sectorMesh.setColorAt(i, bucket[i].tint);
          variantArray[i] = bucket[i].variant;
        }
        sectorMesh.count = bucket.length;
        sectorMesh.userData.fullCount = bucket.length;
        sectorMesh.instanceMatrix.needsUpdate = true;
        variantAttr.needsUpdate = true;
        if (sectorMesh.instanceColor) {
          sectorMesh.instanceColor.needsUpdate = true;
        }
        sectorMesh.computeBoundingSphere();

        parentMesh.add(sectorMesh);
        this.mountainSectors.push(sectorMesh);
      }
    }

    // Ensure all 3 Ardennes LOD tiers are represented on Spa outer horizon ridges
    if (isSpaArdennes && ardennesRes) {
      const distGeo = ardennesRes.lodGeometries[2].clone();
      const DIST_COUNT = 220;
      const distVariants = new Float32Array(DIST_COUNT);
      const distAttr = new THREE.InstancedBufferAttribute(distVariants, 1);
      distGeo.setAttribute('aTreeVariant', distAttr);
      const distMesh = new THREE.InstancedMesh(distGeo, spruceMat, DIST_COUNT);
      distMesh.name =
        circuitId === 'monza'
          ? 'Monza_Parco_Forest_LOD2_Horizon'
          : circuitId === 'red_bull_ring'
            ? 'RBR_Styrian_Forest_LOD2_Horizon'
            : 'Spa_Ardennes_Forest_LOD2_Horizon';
      distMesh.userData.lodTier = 2;
      distMesh.frustumCulled = true;
      // Plant directly on the Monza horizon triangles. The Ardennes
      // elevation formula can place a whole forest 200 m above the park.
      const horizon = circuitId === 'monza' ? this.horizonMeshes[0]?.geometry : undefined;
      const rimR = Math.max(worldSpanX, worldSpanZ) * 0.52;
      for (let i = 0; i < DIST_COUNT; i++) {
        const a = (i / DIST_COUNT) * Math.PI * 2 + Math.sin(i * 3.7) * 0.08;
        const r = rimR + 120 + (i % 5) * 260;
        const tx = trackCenterX + Math.cos(a) * r;
        const tz = trackCenterZ + Math.sin(a) * r;
        const hill =
          Math.sin(tx * 0.0011 + 0.4) * Math.cos(tz * 0.0009 - 0.3) * 48.0 +
          Math.sin(tx * 0.0023 - tz * 0.0019 + 1.2) * 24.0 +
          Math.cos(tx * 0.00045 + tz * 0.00052) * 32.0 +
          18.0;
        const ty = Math.max(365.0, Math.min(525.0, 422.0 + hill));
        const sc = 1.45 + (i % 4) * 0.25;
        if (horizon?.index) {
          const vertices = horizon.getAttribute('position');
          // Sample the inner four ring bands in a repeatable scattered pattern.
          const face = ((i * 317) % (this.horizonSegments * 2 * 4)) * 3;
          const ia=horizon.index.getX(face), ib=horizon.index.getX(face+1), ic=horizon.index.getX(face+2);
          const u=.12+.55*((i*.618)%1), v=(1-u)*(.15+.7*((i*.414)%1));
          dummy.position.fromBufferAttribute(vertices,ia).multiplyScalar(1-u-v)
            .addScaledVector(new THREE.Vector3().fromBufferAttribute(vertices,ib),u)
            .addScaledVector(new THREE.Vector3().fromBufferAttribute(vertices,ic),v);
          dummy.position.y-=1.5;
        } else dummy.position.set(tx, ty - 2.0, tz);
        dummy.rotation.set(0, a, 0);
        dummy.scale.set(sc * 1.1, sc, sc * 1.1);
        dummy.updateMatrix();
        distMesh.setMatrixAt(i, dummy.matrix);
        distMesh.setColorAt(i, MOUNTAIN_SPRUCE_TINTS[i % MOUNTAIN_SPRUCE_TINTS.length]);
        distVariants[i] = i % 4;
      }
      distMesh.instanceMatrix.needsUpdate = true;
      distAttr.needsUpdate = true;
      if (distMesh.instanceColor) distMesh.instanceColor.needsUpdate = true;
      distMesh.computeBoundingSphere();
      parentMesh.add(distMesh);
      this.mountainSectors.push(distMesh);
      lodCounts.lod2 += DIST_COUNT;
    }

    this.forestLodSummary = {
      ...lodCounts,
      speciesCount: isSpaArdennes ? 3 : 1,
    };
  }

  private buildHarborOrMarinaWater(
    circuitId: string,
    dem: DemGrid,
    trackPointSets: number[][][]
  ): void {
    if (circuitId !== 'monaco' && circuitId !== 'yas_marina') return;

    let minTrackY = Infinity;
    for (const pts of trackPointSets) {
      for (const p of pts) {
        if (p[1] < minTrackY) minTrackY = p[1];
      }
    }
    if (!Number.isFinite(minTrackY)) return;

    const spanX = Math.max(2400, (dem.nx - 1) * dem.step);
    const spanZ = Math.max(2400, (dem.nz - 1) * dem.step);
    const centerX = dem.x0 + ((dem.nx - 1) * dem.step) * 0.5;
    const centerZ = dem.z0 + ((dem.nz - 1) * dem.step) * 0.5;

    const waterGeo = new THREE.PlaneGeometry(spanX, spanZ);
    waterGeo.rotateX(-Math.PI / 2);

    const isMonaco = circuitId === 'monaco';
    const waterY = isMonaco ? Math.min(1.5, minTrackY - 1.5) : minTrackY - 0.8;
    const waterMat = new THREE.MeshStandardMaterial({
      color: isMonaco ? 0x0e4d7a : 0x0c6b7a,
      roughness: 0.16,
      metalness: 0.25,
      transparent: true,
      opacity: 0.90,
    });
    addWaterDetail(waterMat);
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.name = `${circuitId}_WaterPlane`;
    waterMesh.position.set(centerX, waterY, centerZ);
    waterMesh.receiveShadow = true;
    waterMesh.castShadow = false;
    this.mesh.add(waterMesh);
    this.waterMeshes.push(waterMesh);
  }

  public setGraphicsPreset(preset: 'ultra' | 'high' | 'performance'): void {
    const water = this.waterMeshes[0];
    if (water) {
      if (preset === 'ultra' && !this.reflection) {
        const { width, height } = water.geometry.parameters;
        this.reflection = new HarborReflection(width, height, water.material.color);
        this.reflection.position.copy(water.position);
        this.mesh.add(this.reflection);
      } else if (preset !== 'ultra' && this.reflection) {
        this.mesh.remove(this.reflection);
        this.reflection.dispose();
        this.reflection = undefined;
      }
      water.visible = !this.reflection;
    }
    const scale = preset === 'performance' ? 0.45 : preset === 'high' ? 0.78 : 1.0;
    for (const sector of this.mountainSectors) {
      const fullCount =
        typeof sector.userData.fullCount === 'number'
          ? sector.userData.fullCount
          : sector.count;
      sector.userData.fullCount = fullCount;
      sector.count = Math.max(0, Math.round(fullCount * scale));
    }
  }

  public setEnabled(enabled: boolean): void {
    this.mesh.visible = enabled;
  }

  public dispose(): void {
    this.reflection?.dispose();
    for (const tile of this.terrainTiles) tile.dispose();
    this.terrainTiles = [];
    for (const h of this.horizonMeshes) {
      h.geometry.dispose();
    }
    this.horizonMeshes = [];
    for (const water of this.waterMeshes) {
      water.geometry.dispose();
      (water.material as THREE.Material).dispose();
    }
    this.waterMeshes = [];
    for (const sector of this.mountainSectors) {
      sector.geometry.dispose();
      sector.dispose();
    }
    this.mountainSectors = [];
    this.geometry.dispose();
    this.material.dispose();
  }
}

export { CircuitTerrain as EifelTerrain };
