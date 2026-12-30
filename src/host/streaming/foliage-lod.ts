import * as THREE from 'three';
import type { GraphicsQualityPreset } from '../render/graphics-settings';

const ULTRA = [1, 0.8, 0.48];
const HIGH = [1, .85, .68];
const PERFORMANCE = [.78, .55, .40];

export function applyTreeAtlas(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <uv_pars_vertex>', `#include <uv_pars_vertex>
#ifdef USE_INSTANCING
attribute float aTreeVariant;
#endif`)
    .replace('#include <uv_vertex>', `#include <uv_vertex>
#if defined(USE_MAP) && defined(USE_INSTANCING)
  vMapUv.x = (clamp(vMapUv.x, .015, .985) + aTreeVariant) * .25;
#endif`);
}

export function shadeTree(shader: THREE.WebGLProgramParametersWithUniforms): void {
  applyTreeAtlas(shader);
  // Card normals describe the canopy, so back faces should still face the sky.
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      normal *= faceDirection;`)
    .replace('#include <opaque_fragment>', `
      float leaves = smoothstep(.14,.50,vMapUv.y);
      float backlit = max(0.,dot(normalize(vEifelWorldPos-cameraPosition),uSunDir));
      float transmission = (.22 + .95*pow(backlit,4.)) * uSunScatterStrength;
      outgoingLight += sqrt(max(vec3(0.),diffuseColor.rgb)) * vec3(.58,.86,.31)
                       * leaves * transmission * uSunScatterColor;
      #include <opaque_fragment>`);
}

// Shared lazily-created depth material across all foliage cells so dense sectors
// never trigger mid-lap depth-shader recompilation stalls.
let sharedTreeDepthMaterial: THREE.MeshDepthMaterial | null = null;
function getSharedTreeDepthMaterial(): THREE.MeshDepthMaterial {
  if (!sharedTreeDepthMaterial) {
    sharedTreeDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    sharedTreeDepthMaterial.onBeforeCompile = applyTreeAtlas;
  }
  return sharedTreeDepthMaterial;
}

// A small spatial batch can be culled independently in the driver, mirror and sun views.
// Its instance buffers never change while driving. Only the index range and count do.
export class FoliageCells extends THREE.Group {
  readonly count: number;
  readonly cells: THREE.InstancedMesh[] = [];
  private readonly depth: THREE.MeshDepthMaterial;
  private preset: GraphicsQualityPreset = 'high';

  constructor(source: THREE.InstancedMesh) {
    super();
    this.name = source.name;
    this.count = source.count;
    this.depth = getSharedTreeDepthMaterial();
    const bins = new Map<string, number[]>();
    const matrix = new THREE.Matrix4();
    const tint = new THREE.Color();
    const variants = source.geometry.getAttribute('aTreeVariant');
    for (let i = 0; i < source.count; i++) {
      source.getMatrixAt(i, matrix);
      const key = Math.floor(matrix.elements[12] / 180) + ',' + Math.floor(matrix.elements[14] / 180);
      const bin = bins.get(key);
      if (bin) bin.push(i);
      else bins.set(key, [i]);
    }
    for (const [key, ids] of bins) {
      // Deterministic shuffle keeps reduced counts spread along both sides of the road.
      let seed = ids[0] + 437;
      for (let i = ids.length - 1; i > 0; --i) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const j = Math.floor((seed / 4294967296) * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      const geo = source.geometry.clone();
      const species = new Uint8Array(ids.length);
      geo.setAttribute('aTreeVariant', new THREE.InstancedBufferAttribute(species, 1));
      const cell = new THREE.InstancedMesh(geo, source.material, ids.length);
      cell.name = source.name + '_' + key;
      cell.frustumCulled = true;
      cell.receiveShadow = true;
      cell.customDepthMaterial = this.depth;
      ids.forEach((id, i) => {
        source.getMatrixAt(id, matrix);
        cell.setMatrixAt(i, matrix);
        if (source.instanceColor) {
          source.getColorAt(id, tint);
          cell.setColorAt(i, tint);
        }
        species[i] = variants.getX(id);
      });
      cell.computeBoundingSphere();
      this.add(cell);
      this.cells.push(cell);
    }
    source.geometry.dispose();
    source.dispose();
  }

  setPreset(preset: GraphicsQualityPreset): void {
    this.preset = preset;
    for (const cell of this.cells) cell.userData.lod = undefined;
  }

  private savedVisibility = true;
  private readonly mirrorCounts:number[]=[];
  private readonly mirrorRanges:number[]=[];

  // Reuse the shuffled cells. One card per tree and a subset of the
  // trunks keep the forest silhouette in the mirror without another upload.
  setMirrorDensity(active:boolean):void {
    for(let i=0;i<this.cells.length;i++) {
      const cell=this.cells[i];
      if(active) {
        this.mirrorCounts[i]=cell.count;
        this.mirrorRanges[i]=cell.geometry.drawRange.count;
        cell.count=Math.ceil(cell.count*.24);
        cell.geometry.setDrawRange(0,6);
      } else if(this.mirrorCounts[i]!==undefined) {
        cell.count=this.mirrorCounts[i];
        cell.geometry.setDrawRange(0,this.mirrorRanges[i]);
      }
    }
    if(!active) this.mirrorCounts.length=this.mirrorRanges.length=0;
  }

  setHiddenForMirror(hidden: boolean): void {
    // Hide the group in one operation, preserving each cell's LOD visibility.
    if (hidden) this.savedVisibility = this.visible;
    this.visible = hidden ? false : this.savedVisibility;
  }

  updateLod(camera: THREE.Vector3, underLoad = false): void {
    const perf = this.preset === 'performance';
    const ultra = this.preset === 'ultra';
    const density = ultra ? ULTRA : perf ? PERFORMANCE : HIGH;
    const maxVis = ultra ? 820 : perf ? 380 : 640;
    for (const cell of this.cells) {
      const bounds = cell.boundingSphere!;
      const distance = bounds.center.distanceTo(camera) - bounds.radius;
      const inRange = distance < maxVis;
      cell.visible = inRange;
      // Avoid alpha-tested tree shadow-map depth stalls on Performance/High or under sustained load.
      cell.castShadow = ultra && !underLoad && distance < 26;
      const prev = cell.userData.lod;
      const near = (ultra ? 120 : perf ? 55 : 100) + (prev === 0 ? 24 : 0);
      const far = (ultra ? 400 : perf ? 240 : 340) + (prev === 1 ? 48 : 0);
      const tier = !inRange ? 2 : distance < near ? 0 : distance < far ? 1 : 2;
      if (tier === prev) continue;
      cell.userData.lod = tier;
      cell.geometry.setDrawRange(0, (3 - tier) * 6);
      cell.count = Math.ceil(cell.instanceMatrix.count * density[tier]);
    }
  }

  dispose(): void {
    for (const cell of this.cells) {
      cell.geometry.dispose();
      cell.dispose();
    }
  }
}
