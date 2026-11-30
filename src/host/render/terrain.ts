import * as THREE from 'three';
import demData from '../../../tracks/nordschleife/dem.json';
import nordData from '../../../tracks/nordschleife/osm_nordschleife.json';
import gpData from '../../../tracks/gp/osm_gp.json';
import h24Data from '../../../tracks/24h/osm_24h.json';
import { getSharedSpruceResources } from '../streaming/forest-foliage';
import { applyEifelAtmosphericFog } from './atmospheric-fog';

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
 * Generates the Eifel Mountain Landscape across the 6 km x 8 km Nürburgring basin
 * using real SRTM DEM heightmap data and 3x3 frustum-culled spruce sprite sectors.
 */
export class EifelTerrain {
  public mesh: THREE.Mesh;
  private geometry: THREE.BufferGeometry;
  private material: THREE.MeshStandardMaterial;
  private mountainSectors: THREE.InstancedMesh[] = [];
  private totalMountainTrees = 0;

  constructor(scene?: THREE.Scene) {
    const result = this.buildTerrainMesh();
    this.mesh = result.mesh;
    this.geometry = result.geometry;
    this.material = result.material;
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

  private buildTerrainMesh(): {
    mesh: THREE.Mesh;
    geometry: THREE.BufferGeometry;
    material: THREE.MeshStandardMaterial;
  } {
    const { nx, nz, x0, z0, step, h } = demData;
    const totalVerts = nx * nz;

    const positions = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);

    // Build spatial track centerline proximity map to carve terrain outside track seams
    const trackGrid = new Map<string, { x: number; y: number; z: number }[]>();
    const CELL = 45.0;
    const addTrackData = (pts: number[][]) => {
      for (const p of pts) {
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
            list.push({ x: p[0], y: p[1], z: p[2] });
          }
        }
      }
    };
    addTrackData(nordData.points);
    addTrackData(gpData.points);
    addTrackData(h24Data.points);

    // 1. Populate raw vertex heights & sculpt clean track corridor basin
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
          let minNearbyTrackY = Infinity;
          for (const tp of candidates) {
            const dSq = (wx - tp.x) * (wx - tp.x) + (wz - tp.z) * (wz - tp.z);
            if (dSq < minHorizSq) {
              minHorizSq = dSq;
            }
            if (dSq < 85.0 * 85.0 && tp.y < minNearbyTrackY) {
              minNearbyTrackY = tp.y;
            }
          }
          const minHorizDist = Math.sqrt(minHorizSq);

          if (minHorizDist < 90.0 && minNearbyTrackY < Infinity) {
            const safeMaxY = minNearbyTrackY - 3.5;
            if (minHorizDist < 52.0) {
              wy = Math.min(wy, safeMaxY);
            } else {
              const blend = (minHorizDist - 52.0) / (90.0 - 52.0);
              const sBlend = blend * blend * (3 - 2 * blend);
              const clampedY = Math.min(wy, safeMaxY);
              wy = THREE.MathUtils.lerp(clampedY, wy, sBlend);
            }
          }
        }

        const vIdx3 = idx * 3;
        positions[vIdx3] = wx;
        positions[vIdx3 + 1] = wy;
        positions[vIdx3 + 2] = wz;

        const vIdx2 = idx * 2;
        uvs[vIdx2] = ix / (nx - 1);
        uvs[vIdx2 + 1] = iz / (nz - 1);
      }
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

    // 3. Muted Eifel forest floor & meadow vertex colors (matching dark spruce aesthetic)
    const normalAttr = geometry.getAttribute('normal');

    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const idx = iz * nx + ix;
        const y = h[idx];
        const ny = normalAttr.getY(idx);

        let r = 0.08;
        let g = 0.16;
        let b = 0.07;

        if (y < 410) {
          r = 0.10;
          g = 0.19;
          b = 0.08;
        } else if (y < 560) {
          const t = (y - 410) / (560 - 410);
          r = THREE.MathUtils.lerp(0.08, 0.06, t);
          g = THREE.MathUtils.lerp(0.16, 0.12, t);
          b = THREE.MathUtils.lerp(0.07, 0.05, t);
        } else {
          const t = Math.min(1.0, (y - 560) / (720 - 560));
          r = THREE.MathUtils.lerp(0.07, 0.12, t);
          g = THREE.MathUtils.lerp(0.13, 0.16, t);
          b = THREE.MathUtils.lerp(0.06, 0.08, t);
        }

        if (ny < 0.90) {
          const steepness = (0.90 - ny) / 0.40;
          const rockBlend = Math.min(1.0, steepness);
          r = THREE.MathUtils.lerp(r, 0.09, rockBlend);
          g = THREE.MathUtils.lerp(g, 0.10, rockBlend);
          b = THREE.MathUtils.lerp(b, 0.08, rockBlend);
        }

        const noise = Math.sin(ix * 0.45) * Math.cos(iz * 0.45) * 0.02;
        r = Math.max(0.03, Math.min(0.45, r + noise));
        g = Math.max(0.05, Math.min(0.45, g + noise * 1.2));
        b = Math.max(0.03, Math.min(0.45, b + noise * 0.8));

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
float slateFactor = smoothstep( 0.86, 0.62, clamp( vTerrainWorldNormal.y, 0.0, 1.0 ) );
float strata = 0.78 + 0.34 * sin( vTerrainWorldPos.y * 0.48 + tNoiseCoarse * 4.2 );
vec3 slateTint = vec3( 0.14, 0.14, 0.13 ) * strata * ( 0.85 + 0.3 * tNoiseFine );
diffuseColor.rgb = mix( diffuseColor.rgb, slateTint, slateFactor * 0.78 );`
          );
      },
      'eifel_terrain_detail_v1'
    );

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'EifelMountainLandscape';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.frustumCulled = false;

    this.buildMountainForestSectors(mesh, geometry, positions, nx, nz);

    return { mesh, geometry, material };
  }

  private buildMountainForestSectors(
    parentMesh: THREE.Mesh,
    terrainGeometry: THREE.BufferGeometry,
    positions: Float32Array,
    nx: number,
    nz: number
  ): void {
    const { geometry: spruceGeo, material: spruceMat } = getSharedSpruceResources();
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
    addPoints(nordData.points);
    addPoints(gpData.points);
    addPoints(h24Data.points);

    const isNearTrack = (tx: number, tz: number, minDist = 46.0): boolean => {
      const cx = Math.floor(tx / CELL);
      const cz = Math.floor(tz / CELL);
      const candidates = trackGrid.get(`${cx},${cz}`);
      if (!candidates) return false;
      const minDistSq = minDist * minDist;
      for (const [px, pz] of candidates) {
        const dx = tx - px;
        const dz = tz - pz;
        if (dx * dx + dz * dz < minDistSq) return true;
      }
      return false;
    };

    const { x0, z0, step } = demData;
    const worldSpanX = Math.max(1, (nx - 1) * step);
    const worldSpanZ = Math.max(1, (nz - 1) * step);

    // 3x3 frustum-culled spatial sectors, capped cleanly at <= 3,600 distant spruce trees
    const SECTORS_AXIS = 3;
    const sectorBuckets: PlacedMountainTree[][] = Array.from(
      { length: SECTORS_AXIS * SECTORS_AXIS },
      () => []
    );

    const MAX_MOUNTAIN_TREES = 3600;
    const dummy = new THREE.Object3D();
    let count = 0;

    for (let iz = 1; iz < nz - 1; iz += 2) {
      for (let ix = 1; ix < nx - 1; ix += 2) {
        if (count >= MAX_MOUNTAIN_TREES) break;

        const idx = iz * nx + ix;
        const x = positions[idx * 3];
        const y = positions[idx * 3 + 1];
        const z = positions[idx * 3 + 2];

        if (y < 240.0 || y > 720.0) continue;
        if (x > -1360 && x < -1100 && z > 3160 && z < 3480) continue;

        const treesPerCell = y > 430.0 && y < 650.0 ? 2 : 1;
        for (let t = 0; t < treesPerCell; t++) {
          if (count >= MAX_MOUNTAIN_TREES) break;

          const angle = (t / treesPerCell) * Math.PI * 2 + (ix * 7.3 + iz * 11.9);
          const rad = 8.0 + Math.abs(Math.sin(ix * 3.1 + iz * 5.7 + t)) * 32.0;
          const tx = x + Math.cos(angle) * rad;
          const tz = z + Math.sin(angle) * rad;

          if (isNearTrack(tx, tz, 46.0)) continue;

          const ty = y + (Math.sin(tx * 0.05) + Math.cos(tz * 0.05)) * 1.2;
          const scaleH = 0.95 + Math.abs(Math.sin(count * 7.3)) * 0.65; // ~21m to 35m ridges
          const scaleW = scaleH * (0.95 + Math.abs(Math.cos(count * 3.1)) * 0.25);

          dummy.position.set(tx, ty - 0.8, tz);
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

    for (let sz = 0; sz < SECTORS_AXIS; sz++) {
      for (let sx = 0; sx < SECTORS_AXIS; sx++) {
        const bucket = sectorBuckets[sz * SECTORS_AXIS + sx];
        if (bucket.length === 0) continue;

        const sectorGeo = spruceGeo.clone();
        const variantArray = new Float32Array(bucket.length);
        const variantAttr = new THREE.InstancedBufferAttribute(variantArray, 1);
        sectorGeo.setAttribute('aTreeVariant', variantAttr);

        const sectorMesh = new THREE.InstancedMesh(sectorGeo, spruceMat, bucket.length);
        sectorMesh.name = `Eifel_Mountain_Forest_Sector_${sx}_${sz}`;
        sectorMesh.frustumCulled = true;
        sectorMesh.receiveShadow = true;
        sectorMesh.castShadow = false;

        for (let i = 0; i < bucket.length; i++) {
          sectorMesh.setMatrixAt(i, bucket[i].matrix);
          sectorMesh.setColorAt(i, bucket[i].tint);
          variantArray[i] = bucket[i].variant;
        }
        sectorMesh.count = bucket.length;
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
  }

  public setEnabled(enabled: boolean): void {
    this.mesh.visible = enabled;
  }

  public dispose(): void {
    for (const sector of this.mountainSectors) {
      sector.dispose();
    }
    this.mountainSectors = [];
    this.geometry.dispose();
    this.material.dispose();
  }
}
