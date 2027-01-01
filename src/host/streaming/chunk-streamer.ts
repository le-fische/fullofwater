import { monzaMarkings } from '../render/monza-markings';
import { usesDetailedSurface } from '../gameplay/nurburgring-ai';
import { bakeSpaSurface } from './spa-surface';
import { FoliageCells } from './foliage-lod';
import { compactStaticGeometry, splitRoadStrips, prepareRoadLod, updateRoadLod } from '../render/compact-geometry';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { NordschleifeCenterline } from './centerline';
import {
  TrackMeshGenerator,
  ChunkGeometryData,
  SculptedHeightField,
} from './track-mesh-generator';
import type {
  SerializedSplinePoint,
  TrackMeshWorkerRequest,
  TrackMeshWorkerResponse,
} from './track-mesh.worker';
import { TrackSweeper, ChunkManifest } from '../../../scripts/track-pipeline/sweep-track';
import { ForestFoliage } from './forest-foliage';
import { applyEifelAtmosphericFog, updateGlobalWeatherUniforms } from '../render/atmospheric-fog';
import { CircuitRuntimeConfig, DemGrid, getCircuitRuntimeConfig } from '../../common/circuit-registry';
import type { CircuitFeatures, KerbPalette } from '../../common/circuit-features';

export interface ChunkStreamerOptions {
  dem?: DemGrid;
  config?: CircuitRuntimeConfig;
  features?: CircuitFeatures;
  sculptedHeightField?: SculptedHeightField;
  sampleGroundY?: (x: number, z: number, fallback: number) => number;
  disableWorker?: boolean;
}

export interface ActiveChunk {
  index: number;
  visualMesh: THREE.Mesh;
  foliageMesh?: FoliageCells;
  collisionCollider: RAPIER.Collider;
  startDistanceM: number;
  endDistanceM: number;
}

/**
 * 3-Chunk Window Streamer for 20.8 km Nürburgring Nordschleife.
 * Maintains [K-1, K, K+1] chunks in Three.js and Rapier 3D.
 * Unloads distant chunks to prevent frame drops and keep browser memory constrained.
 */
/**
 * Creates high-resolution 512x512 procedural detail DataTexture (100% DOM-free) covering:
 * - Anti-aliased 1.0m FIA red / 1.0m white kerbs (u in [0.255, 0.298] and [0.702, 0.745]) with mipmapping
 * - Anti-aliased white boundary edge lines (u in [0.305, 0.335] and [0.665, 0.695])
 * - Micro-aggregate asphalt grain (u in [0.335, 0.665]) and turf/barrier stippling (edges)
 */
function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  if (!Number.isFinite(num)) return [188, 28, 28];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function createTrackDetailTexture(kerbPalette?: KerbPalette): THREE.Texture {
  const width = 512;
  const height = 512;
  const data = new Uint8Array(width * height * 4);

  const smoothstep = (edge0: number, edge1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  const c1 = kerbPalette ? parseHexRgb(kerbPalette.primaryHex) : [188, 28, 28];
  const c2 = kerbPalette ? parseHexRgb(kerbPalette.secondaryHex) : [218, 222, 228];
  const c3 = kerbPalette?.tertiaryHex ? parseHexRgb(kerbPalette.tertiaryHex) : null;
  const spec = kerbPalette?.specialZones?.[0];
  const sc1 = spec ? parseHexRgb(spec.primaryHex) : [234, 179, 8];
  const sc2 = spec ? parseHexRgb(spec.secondaryHex) : [24, 24, 27];

  for (let y = 0; y < height; y++) {
    const v = y / height; // 0..1 across one repeat cycle
    let mainR: number, mainG: number, mainB: number, seamDarken: number;
    if (c3) {
      // 3-color tricolore kerbs (Monza, Imola, Interlagos)
      const band = v < 0.333 ? c1 : v < 0.666 ? c2 : c3;
      const bandEdge = Math.min(Math.abs(v - 0.333), Math.abs(v - 0.666), v, 1.0 - v);
      seamDarken = bandEdge < 0.02 ? 0.55 + 0.45 * (bandEdge / 0.02) : 1.0;
      mainR = band[0];
      mainG = band[1];
      mainB = band[2];
    } else {
      const stepA = smoothstep(0.02, 0.04, v);
      const stepB = smoothstep(0.48, 0.50, v);
      const stepC = smoothstep(0.50, 0.52, v);
      const stepD = smoothstep(0.96, 0.98, v);
      const isSecond = stepC * (1.0 - stepD);
      const isFirst = stepA * (1.0 - stepB);
      const wMix = Math.max(0, 1.0 - isSecond - isFirst);
      seamDarken = 1.0 - 0.55 * (Math.max(stepD, 1.0 - stepA) + smoothstep(0.48, 0.50, v) * (1.0 - stepC));
      mainR = isSecond * c2[0] + isFirst * c1[0] + wMix * (c1[0] + c2[0]) * 0.5;
      mainG = isSecond * c2[1] + isFirst * c1[1] + wMix * (c1[1] + c2[1]) * 0.5;
      mainB = isSecond * c2[2] + isFirst * c1[2] + wMix * (c1[2] + c2[2]) * 0.5;
    }
    const specCol = v < 0.5 ? sc1 : sc2;

    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const rand = s - Math.floor(s);
      const n1 = (rand - 0.5) * 26;
      // Avoid a visible checkerboard when the two-metre kerb atlas repeats.
      const n2 = (u>.33 && u<.67) ? 0 : Math.sin(x * .22)*Math.cos(y * .16)*10;
      const groove = Math.sin(x * 0.55) * 1.5;
      const lumMod = Math.min(250, Math.max(195, Math.round(228 + n1 + n2 + groove)));

      let r = lumMod;
      let g = lumMod;
      let b = lumMod;

      // Special Kerb Override Zone UV bands: Left [0.236, 0.253], Right [0.747, 0.764]
      const inSpecLeft = Boolean(spec) && u >= 0.236 && u <= 0.253;
      const inSpecRight = Boolean(spec) && u >= 0.747 && u <= 0.764;
      // Primary FIA Kerb zones: Left [0.255, 0.298], Right [0.702, 0.745]
      const inLeftKerb = u >= 0.255 && u <= 0.298;
      const inRightKerb = u >= 0.702 && u <= 0.745;

      if (inSpecLeft || inSpecRight) {
        const scuffed = 0.88 + (rand - 0.5) * 0.10;
        r = Math.round(specCol[0] * scuffed * seamDarken);
        g = Math.round(specCol[1] * scuffed * seamDarken);
        b = Math.round(specCol[2] * scuffed * seamDarken);
      } else if (inLeftKerb || inRightKerb) {
        const edgeAA = inLeftKerb
          ? smoothstep(0.255, 0.260, u) * (1.0 - smoothstep(0.293, 0.298, u))
          : smoothstep(0.702, 0.707, u) * (1.0 - smoothstep(0.740, 0.745, u));
        const scuffed = 0.88 + (rand - 0.5) * 0.10;
        const kr = mainR * scuffed * seamDarken;
        const kg = mainG * scuffed * seamDarken;
        const kb = mainB * scuffed * seamDarken;
        r = Math.round(lumMod * (1.0 - edgeAA) + kr * edgeAA);
        g = Math.round(lumMod * (1.0 - edgeAA) + kg * edgeAA);
        b = Math.round(lumMod * (1.0 - edgeAA) + kb * edgeAA);
      } else if ((u >= 0.305 && u <= 0.335) || (u >= 0.665 && u <= 0.695)) {
        // Painted white track boundary line with anti-aliased inner/outer borders
        const lineMask = u < 0.5
          ? smoothstep(0.305, 0.310, u) * (1.0 - smoothstep(0.330, 0.335, u))
          : smoothstep(0.665, 0.670, u) * (1.0 - smoothstep(0.690, 0.695, u));
        r = Math.round(lumMod * (1.0 - lineMask) + 236 * lineMask);
        g = Math.round(lumMod * (1.0 - lineMask) + 240 * lineMask);
        b = Math.round(lumMod * (1.0 - lineMask) + 244 * lineMask);
      }

      const idx = (y * width + x) * 4;
      data[idx] = Math.min(255, Math.max(0, r));
      data[idx + 1] = Math.min(255, Math.max(0, g));
      data[idx + 2] = Math.min(255, Math.max(0, b));
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  // dist * 0.2 * 2.5 = dist * 0.5 -> exact 2.0m period per 1.0m red + 1.0m white block
  texture.repeat.set(1, 2.5);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates procedural tangent-space normal map with longitudinal aggregate stone grain
 * and subtle transverse tar-seam joints across the asphalt strip.
 */
function createTrackNormalTexture(circuitId?: string): THREE.DataTexture {
  const isSpa =
    circuitId === 'spa_francorchamps' ||
    circuitId === 'monza' ||
    circuitId === 'red_bull_ring';
  const width = 256;
  const height = 256;
  const heights = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    // Transverse tar-seam groove every 64 texels along V
    const seamDist = Math.min(y % 64, 64 - (y % 64));
    const seamDip = seamDist < 2 ? -0.045 * (1.0 - seamDist / 2.0) : 0.0;

    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const rand = s - Math.floor(s);
      if (isSpa && (u < 0.25 || u > 0.75)) {
        // Raked parallel gravel-trap ridges blended with coarse pebble scatter
        const raked = Math.sin(u * 145.0) * 0.28 + Math.cos(u * 290.0) * 0.08;
        heights[y * width + x] = raked + (rand - 0.5) * 0.42;
      } else if (isSpa && ((u >= 0.25 && u < 0.30) || (u > 0.70 && u <= 0.75))) {
        // Stepped sawtooth kerb ribs catching low grazing sunlight
        const rib = Math.sin((y / height) * Math.PI * 32.0) * 0.32;
        heights[y * width + x] = rib + (rand - 0.5) * 0.14;
      } else {
        const grain = (rand - 0.5) * (isSpa ? 0.42 : 0.35) + Math.sin(x * 0.55) * 0.01 + Math.cos(y * 0.18) * 0.01;
        heights[y * width + x] = grain + seamDip;
      }
    }
  }

  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const ym = (y - 1 + height) % height;
    const yp = (y + 1) % height;
    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;
      const dhdx = (heights[y * width + xp] - heights[y * width + xm]) * 1.4;
      const dhdy = (heights[yp * width + x] - heights[ym * width + x]) * 1.4;

      const nx = -dhdx;
      const ny = -dhdy;
      const nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);

      const idx = (y * width + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, 0.95);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates procedural roughness map calibrated to TrackMeshGenerator's cross-section UVs:
 * - Rubbered racing grooves (u ≈ 0.42 & 0.58) are smoother (~0.48–0.55)
 * - Offline asphalt edges are rougher (~0.84–0.89)
 * - Outer grass/embankments (u < 0.25 or u > 0.75) remain matte (~0.98)
 */
function createTrackRoughnessTexture(circuitId?: string): THREE.DataTexture {
  const isSpa =
    circuitId === 'spa_francorchamps' ||
    circuitId === 'monza' ||
    circuitId === 'red_bull_ring';
  const width = 256;
  const height = 256;
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const longitudinalVar = Math.sin(y * 0.12) * 0.025 + Math.cos(y * 0.37) * 0.015;
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const s = Math.sin(x * 19.31 + y * 91.73) * 24634.6345;
      const micro = ((s - Math.floor(s)) - 0.5) * 0.04;

      let rough = 0.96;
      if (u >= 0.30 && u <= 0.70) {
        // Asphalt ribbon: base offline roughness ~0.86-0.87, rubbered grooves at u=0.42 and u=0.58 drop to ~0.46-0.49
        const dLeft = (u - 0.42) / 0.048;
        const dRight = (u - 0.58) / 0.048;
        const grooveMask = Math.max(Math.exp(-dLeft * dLeft), Math.exp(-dRight * dRight));
        rough = (isSpa ? 0.86 : 0.87) - grooveMask * (isSpa ? 0.40 : 0.38) + longitudinalVar + micro;
      } else if (u >= 0.25 && u <= 0.75) {
        // Kerbs and immediate verge
        rough = (isSpa ? 0.84 : 0.88) + micro * 0.5;
      } else if (isSpa && ((u >= 0.23 && u < 0.25) || (u > 0.75 && u <= 0.77))) {
        // Kerb-edge dirt wear strips transitioning into gravel/grass
        rough = 0.95 + micro * 0.4;
      } else {
        // Grass & embankments stay matte
        rough = 0.98;
      }

      const byteVal = Math.min(255, Math.max(40, Math.round(rough * 255)));
      const idx = (y * width + x) * 4;
      data[idx] = byteVal;
      data[idx + 1] = byteVal;
      data[idx + 2] = byteVal;
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, 0.34);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

export class NordschleifeChunkStreamer {
  private scene: THREE.Scene;
  private world: RAPIER.World;
  private rapier: typeof RAPIER;
  private centerline: NordschleifeCenterline;
  public manifest: ChunkManifest;

  public activeChunks = new Map<number, ActiveChunk>();
  public currentChunkIndex = -1;
  public chunkWorkMs = 0;
  public totalChunks = TrackSweeper.CHUNK_COUNT; // 11 chunks

  private chunkCache = new Map<number, ActiveChunk>();
  private trackMaterial: THREE.MeshStandardMaterial;
  private trackTextures: THREE.Texture[] = [];
  private dem?: DemGrid;
  private config: CircuitRuntimeConfig;
  private features?: CircuitFeatures;
  private sculptedHeightField?: SculptedHeightField;
  private sampleGroundY?: (x: number, z: number, fallback: number) => number;
  private meshWorker: Worker | null = null;
  private pendingWorkerChunks = new Set<number>();
  private nextWorkerRequestId = 1;
  private disposed = false;
  private graphicsPreset: 'ultra' | 'high' | 'performance' = 'high';

  constructor(
    scene: THREE.Scene,
    world: RAPIER.World,
    rapier: typeof RAPIER,
    centerline: NordschleifeCenterline,
    options: ChunkStreamerOptions = {}
  ) {
    this.scene = scene;
    this.world = world;
    this.rapier = rapier;
    this.centerline = centerline;
    this.dem = options.dem;
    this.config = options.config ?? getCircuitRuntimeConfig(this.centerline.circuitId);
    this.features = options.features;
    this.sculptedHeightField = options.sculptedHeightField;
    this.sampleGroundY = options.sampleGroundY;
    this.manifest = TrackSweeper.generateChunkManifest(
      this.centerline.totalLengthM,
      this.centerline.samples.length,
      this.centerline.circuitId
    );
    this.totalChunks = this.manifest.chunkCount;

    const detailMap = createTrackDetailTexture(this.features?.kerbPalette);
    const normalMap = createTrackNormalTexture(this.centerline.circuitId);
    const roughnessMap = createTrackRoughnessTexture(this.centerline.circuitId);
    if(usesDetailedSurface(this.centerline.circuitId)) {
      // Keep painted edges crisp. Micrograin and roughness need fewer taps.
      normalMap.anisotropy=4;
      roughnessMap.anisotropy=2;
    }
    this.trackTextures.push(detailMap, normalMap, roughnessMap);

    this.trackMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: detailMap,
      normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap,
      roughness: 0.92,
      metalness: 0.08,
      envMapIntensity: 0.38,
      side: THREE.DoubleSide,
    });
    const spa=usesDetailedSurface(this.centerline.circuitId);
    if (spa) this.trackMaterial.defines={...this.trackMaterial.defines, SPA_SURFACE:1};
    const paint = this.centerline.circuitId === 'monza' ? monzaMarkings() : undefined;
    if (paint) {
      this.trackTextures.push(paint.texture);
      this.trackMaterial.defines = { ...this.trackMaterial.defines, MONZA_MARKINGS: 1 };
    }
    applyEifelAtmosphericFog(
      this.trackMaterial,
      (shader) => {
        if (paint) {
          shader.uniforms.uRunoffMap = { value: paint.texture };
          shader.uniforms.uRunoffBounds = { value: paint.bounds };
        }
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>
varying vec2 vTrackWeatherUv;
#ifdef MONZA_MARKINGS
varying vec2 vCircuitXZ;
#endif
#ifdef SPA_SURFACE
attribute float aWheelPath;
varying float vWheelPath;
#endif`)
          .replace(
            '#include <uv_vertex>',
            `#include <uv_vertex>
vTrackWeatherUv = uv;
#ifdef MONZA_MARKINGS
vCircuitXZ = position.xz;
#endif
#ifdef SPA_SURFACE
vWheelPath = aWheelPath / 2048.;
#endif`
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
#ifdef SPA_SURFACE
varying float vWheelPath;
#endif
#ifdef MONZA_MARKINGS
varying vec2 vCircuitXZ;
uniform sampler2D uRunoffMap;
uniform vec4 uRunoffBounds[4];
#endif
uniform float uTrackAmbientWetness;
uniform float uTrackGrooveWetness;
uniform float uRainIntensityGlobal;
uniform float uWeatherTime;
varying vec2 vTrackWeatherUv;

float trackHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float trackPuddleNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(trackHash21(i), trackHash21(i + vec2(1.0, 0.0)), u.x),
    mix(trackHash21(i + vec2(0.0, 1.0)), trackHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`
          )
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
float twU = fract(vTrackWeatherUv.x);
float twAsphaltMask = smoothstep(0.30, 0.34, twU) * (1.0 - smoothstep(0.66, 0.70, twU));
float twGrooveMask = smoothstep(0.36, 0.43, twU) * (1.0 - smoothstep(0.57, 0.64, twU));
#ifdef SPA_SURFACE
float wheel = abs(vWheelPath);
twGrooveMask = 1. - smoothstep(1.25,2.65,wheel);
float wheelWear = 1. - smoothstep(.08,.56,abs(wheel-.86));
float edgeDist = abs(twU-.5);
if (edgeDist>.20 && edgeDist<.264) {
  float scuff = texture2D(normalMap,vEifelWorldPos.xz*.19).g;
  diffuseColor.rgb *= .76+.31*scuff+.11*smoothstep(.205,.24,edgeDist);
}
#endif
float twLocalWet = mix(uTrackAmbientWetness, uTrackGrooveWetness, twGrooveMask);
if (twAsphaltMask > 0.01) {
  // World coordinates keep patches continuous at chunk and UV boundaries.
  vec2 road = vEifelWorldPos.xz;
  float stone = trackPuddleNoise(road * 7.5);
  float grit = texture2D(normalMap,road*.56).r - .5;
  float tarPatch = trackPuddleNoise(road * .48);
#ifdef SPA_SURFACE
  float grain = .31*(tarPatch-.5)+.32*(stone-.5)+.33*grit;
  float stain = smoothstep(.58,.78,tarPatch);
  float rubber = (.13*wheelWear+.12*twGrooveMask)*(.74+stone*.48);
  diffuseColor.rgb *= mix(1.,1.24+grain-.10*stain-rubber,smoothstep(.332,.36,min(twU,1.-twU)));
#else
  float groove = abs(twU-.5)*13. - .94;
  float wear = exp(-groove*groove);
  diffuseColor.rgb *= mix(1., .97 + .22*(tarPatch-.5) + .29*(stone-.5) + .88*grit - .11*wear, twAsphaltMask);
#endif
}
if ((twU > .18 && twU < .23) || (twU > .77 && twU < .82)) {
  vec2 verge = vEifelWorldPos.xz;
  float clumps = trackPuddleNoise(verge*1.7);
  float blades = texture2D(normalMap,verge*.48).g;
  diffuseColor.rgb *= vec3(1.08,.98,.79) * (.51 + clumps*.56 + blades*.52);
}
#ifdef MONZA_MARKINGS
float station = vTrackWeatherUv.y * 5.;
float shoulder = min(twU, 1.-twU);
bool gravelStrip = ((station >= 630. && station <= 647. && twU > .5) ||
  (station >= 1842. && station <= 1864. && twU < .5)) && shoulder >= .20 && shoulder <= .21;
if (shoulder > .18 && shoulder < .245 && !gravelStrip) {
  for (int i=0; i<4; i++) {
    vec4 rect = uRunoffBounds[i];
    vec2 st = (vCircuitXZ - rect.xy) * rect.zw;
    if (all(greaterThan(st,vec2(.002))) && all(lessThan(st,vec2(.998)))) {
      vec2 cell = vec2(mod(float(i),2.),floor(float(i)*.5));
      vec4 paint = texture2D(uRunoffMap, (cell+st)*.5);
      float grain = texture2D(normalMap,vCircuitXZ*.61).r;
      float grit = trackPuddleNoise(vCircuitXZ * 3.1);
      diffuseColor.rgb = mix(diffuseColor.rgb, paint.rgb*(.63+.28*grain+.46*grit), paint.a);
      if (paint.r < .38 && paint.b > .055) twAsphaltMask = max(twAsphaltMask, paint.a);
    }
  }
}
#endif
if (twAsphaltMask > 0.01 && twLocalWet > 0.01) {
  // Darken wet asphalt visibly more off-line while the drying racing groove lightens back toward dry!
  float wetDarken = mix(1.0, 0.56, clamp(twLocalWet, 0.0, 1.0));
  diffuseColor.rgb *= mix(1.0, wetDarken, twAsphaltMask);
}`
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
#ifdef SPA_SURFACE
roughnessFactor = mix(roughnessFactor,.76-.16*twGrooveMask-.07*wheelWear,twAsphaltMask*.76);
#endif
float puddleMask = 0.;
if (twAsphaltMask > 0.01 && twLocalWet > 0.02) {
  float pn = trackPuddleNoise(vEifelWorldPos.xz * 0.085) * 0.65 + trackPuddleNoise(vEifelWorldPos.xz * 0.24) * 0.35;
  puddleMask = smoothstep(0.58 - twLocalWet * 0.28, 0.76 - twLocalWet * 0.18, pn) * smoothstep(0.18, 0.55, twLocalWet) * (1.0 - twGrooveMask * 0.45);
  float baseWetRough = mix(roughnessFactor, 0.26, twLocalWet);
  roughnessFactor = mix(roughnessFactor, mix(baseWetRough, 0.07, puddleMask), twAsphaltMask);
}`
          )
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#ifdef USE_NORMALMAP_TANGENTSPACE
  // Use isotropic aggregate on the road and keep the aligned kerb ribs.
  vec3 grain = texture2D(normalMap,vEifelWorldPos.xz*.42).xyz * 2. - 1.;
  grain.xy *= normalScale * (.56 - .45*puddleMask);
  float vergeMask = (twU > .17 && twU < .245) || (twU > .755 && twU < .83) ? 1. : 0.;
  normal = normalize(mix(normal, tbn*grain, max(twAsphaltMask*.89,vergeMask)));
#endif`)
          .replace('#include <opaque_fragment>', `#include <opaque_fragment>
gl_FragColor.a = 1. + twAsphaltMask * twLocalWet * (.23 + .77 * puddleMask) * (1. - uSnowCover);`);
      },
      'eifel_track_weather_v1'
    );

    if (typeof Worker !== 'undefined' && !options.disableWorker && this.totalChunks > 4) {
      this.initMeshWorker();
    }
  }

  public getTrackMaterial(): THREE.MeshStandardMaterial {
    return this.trackMaterial;
  }

  /**
   * Scales track surface specular reflectivity, drying-line contrast, puddles, and snow dusting.
   */
  public setTrackWetness(ambientTrackWetness: number): void {
    this.setTrackSurfaceWeather(ambientTrackWetness, ambientTrackWetness, 0.0, 0.0, 0.0);
  }

  public setTrackSurfaceWeather(
    ambientWetness: number,
    grooveWetness: number,
    snowCover: number,
    rainIntensity: number,
    timeSec: number
  ): void {
    const w = Math.max(0.0, Math.min(1.0, ambientWetness));
    const g = Math.max(0.0, Math.min(1.0, grooveWetness));
    const s = Math.max(0.0, Math.min(1.0, snowCover));
    updateGlobalWeatherUniforms(w, g, s, rainIntensity, timeSec);
    this.trackMaterial.roughness = 0.92 + (0.34 - 0.92) * w;
    this.trackMaterial.envMapIntensity = 0.38 + (1.85 - 0.38) * w;
    const normScale = 0.55 + (0.28 - 0.55) * w;
    this.trackMaterial.normalScale.set(normScale, normScale);
  }

  /**
   * Updates streaming window based on current vehicle track distance.
   */
  public update(currentDistanceM: number): void {
    const chunkLength = this.centerline.totalLengthM / this.totalChunks;
    const clampedDist = ((currentDistanceM % this.centerline.totalLengthM) + this.centerline.totalLengthM) % this.centerline.totalLengthM;
    const centerChunk = Math.floor(clampedDist / chunkLength) % this.totalChunks;

    if (centerChunk !== this.currentChunkIndex) {
      this.currentChunkIndex = centerChunk;
      const start=performance.now();
      this.reconcileChunks(centerChunk);
      this.chunkWorkMs+=performance.now()-start;
    }
  }

  /**
   * Reconciles active chunks so only [K-1, K, K+1] are kept active in the scene.
   * Chunks are cached so crossing chunk boundaries is instant (zero GC, zero BVH rebuild).
   */
  private reconcileChunks(center: number): void {
    // Keep compact circuits (<= 4 chunks: Spa, Monza, Red Bull Ring) fully resident
    // to eliminate mid-lap chunk swaps, BVH toggles, and foliage hitches.
    // splitRoadStrips and FoliageCells frustum-cull individual strips and 180m tree cells.
    if (this.totalChunks <= 4) {
      for (let idx = 0; idx < this.totalChunks; idx++) {
        if (!this.activeChunks.has(idx)) {
          this.activateChunk(idx);
        }
      }
      return;
    }

    const prev = (center - 1 + this.totalChunks) % this.totalChunks;
    const next = (center + 1) % this.totalChunks;
    const targetChunks = new Set<number>([prev, center, next]);

    // 1. Deactivate chunks that moved outside the 3-chunk window
    for (const [idx, chunk] of this.activeChunks.entries()) {
      if (!targetChunks.has(idx)) {
        this.deactivateChunk(idx, chunk);
      }
    }

    // 2. Activate target chunks (retrieved from cache or generated synchronously)
    for (const idx of targetChunks) {
      if (!this.activeChunks.has(idx)) {
        this.activateChunk(idx);
      }
    }

    // 3. Offload upcoming lookahead chunks onto the background Web Worker
    this.prewarmLookaheadChunks(center);
  }

  private getChunkSampleRange(index: number): { startIdx: number; endIdx: number } {
    const totalSamples = this.centerline.samples.length;
    const chunkDef = this.manifest.chunks[index];
    const samplesPerChunk = Math.floor(totalSamples / this.totalChunks);
    const startIdx = chunkDef ? chunkDef.startSample : index * samplesPerChunk;
    const endIdx = chunkDef
      ? chunkDef.endSample
      : index === this.totalChunks - 1
      ? totalSamples
      : (index + 1) * samplesPerChunk;
    return { startIdx, endIdx };
  }

  private initMeshWorker(): void {
    try {
      const worker = new Worker(new URL('./track-mesh.worker.ts', import.meta.url), {
        type: 'module',
      });
      const serializedSamples: SerializedSplinePoint[] = this.centerline.samples.map((s) => ({
        distance: s.distance,
        position: [s.position.x, s.position.y, s.position.z],
        tangent: [s.tangent.x, s.tangent.y, s.tangent.z],
        normal: [s.normal.x, s.normal.y, s.normal.z],
        binormal: [s.binormal.x, s.binormal.y, s.binormal.z],
        bankingRad: s.bankingRad,
        hasSignedBanking: s.hasSignedBanking,
        crownHeightM: s.crownHeightM,
        turnRate: s.turnRate,
        trackWidth: s.trackWidth,
        elevation: s.elevation,
        landmark: s.landmark,
      }));
      const initMsg: TrackMeshWorkerRequest = {
        type: 'init',
        circuitId: this.centerline.circuitId,
        samples: serializedSamples,
        config: this.config,
        dem: this.dem,
        features: this.features,
        sculptedHeightField: this.sculptedHeightField,
      };
      worker.onmessage = (event: MessageEvent<TrackMeshWorkerResponse>) => {
        this.handleWorkerResponse(event.data);
      };
      worker.onerror = (err) => {
        console.warn('[ChunkStreamer] Track mesh worker error; falling back to sync:', err);
        this.terminateMeshWorker();
      };
      worker.postMessage(initMsg);
      this.meshWorker = worker;
    } catch {
      this.meshWorker = null;
    }
  }

  private terminateMeshWorker(): void {
    if (this.meshWorker) {
      try {
        this.meshWorker.terminate();
      } catch {
        // Ignore worker shutdown error
      }
      this.meshWorker = null;
    }
    this.pendingWorkerChunks.clear();
  }

  private isChunkInActiveWindow(index: number): boolean {
    if (this.currentChunkIndex < 0) return false;
    const prev = (this.currentChunkIndex - 1 + this.totalChunks) % this.totalChunks;
    const next = (this.currentChunkIndex + 1) % this.totalChunks;
    return index === prev || index === this.currentChunkIndex || index === next;
  }

  private handleWorkerResponse(msg: TrackMeshWorkerResponse): void {
    if (!msg || this.disposed) return;
    this.pendingWorkerChunks.delete(msg.chunkIndex);

    if (msg.type === 'error') {
      console.warn(`[ChunkStreamer] Worker build failed for chunk ${msg.chunkIndex}:`, msg.message);
      return;
    }
    if (this.chunkCache.has(msg.chunkIndex)) return;

    const { startIdx, endIdx } = this.getChunkSampleRange(msg.chunkIndex);
    const started=performance.now();
    const data = TrackMeshGenerator.buildChunkGeometryFromRawBuffers(msg.raw);
    const chunk = this.assembleChunkFromGeometryData(msg.chunkIndex, startIdx, endIdx, data, false);
    this.chunkCache.set(msg.chunkIndex, chunk);
    this.chunkWorkMs+=performance.now()-started;

    if (this.isChunkInActiveWindow(msg.chunkIndex) && !this.activeChunks.has(msg.chunkIndex)) {
      this.activateChunk(msg.chunkIndex);
    }
  }

  private prewarmLookaheadChunks(center: number): void {
    if (!this.meshWorker || this.disposed || this.totalChunks <= 3) return;
    const lookaheadIndices = [
      (center + 2) % this.totalChunks,
      (center + 3) % this.totalChunks,
      (center - 2 + this.totalChunks) % this.totalChunks,
    ];
    for (const idx of lookaheadIndices) {
      if (this.chunkCache.has(idx) || this.activeChunks.has(idx) || this.pendingWorkerChunks.has(idx)) {
        continue;
      }
      const { startIdx, endIdx } = this.getChunkSampleRange(idx);
      this.pendingWorkerChunks.add(idx);
      const req: TrackMeshWorkerRequest = {
        type: 'build',
        requestId: this.nextWorkerRequestId++,
        chunkIndex: idx,
        startIdx,
        endIdx,
        collisionOverlapSamples: 25,
      };
      try {
        this.meshWorker.postMessage(req);
      } catch {
        this.pendingWorkerChunks.delete(idx);
        this.terminateMeshWorker();
        break;
      }
    }
  }

  /**
   * Activates a chunk in the 3D scene and Rapier physics world.
   * If already generated, pulls from chunkCache instantly (< 0.05ms).
   */
  public activateChunk(index: number): void {
    let chunk = this.chunkCache.get(index);
    if (!chunk) {
      chunk = this.buildChunk(index);
      this.chunkCache.set(index, chunk);
    }

    this.scene.add(chunk.visualMesh);
    if (chunk.foliageMesh) {
      this.scene.add(chunk.foliageMesh);
    }
    chunk.collisionCollider.setEnabled(true);
    this.activeChunks.set(index, chunk);
  }

  /**
   * Deactivates a chunk from the 3D scene and disables its Rapier collider,
   * retaining geometry and BVH structures in chunkCache to prevent runtime hitches.
   */
  private deactivateChunk(index: number, chunk: ActiveChunk): void {
    this.scene.remove(chunk.visualMesh);
    if (chunk.foliageMesh) {
      this.scene.remove(chunk.foliageMesh);
    }
    chunk.collisionCollider.setEnabled(false);
    this.activeChunks.delete(index);
  }

  /**
   * Builds visual Three.js mesh, dense Eifel foliage, and Rapier trimesh collider once.
   */
  private buildChunk(index: number): ActiveChunk {
    const { startIdx, endIdx } = this.getChunkSampleRange(index);
    const data: ChunkGeometryData = TrackMeshGenerator.generateChunkMesh(
      this.centerline.samples,
      startIdx,
      endIdx,
      // Spa keeps all four chunks loaded. Their inclusive end rows already
      // meet; extra padding duplicated 250 m of CCD triangles at each join.
      this.centerline.circuitId === 'spa_francorchamps' && this.totalChunks <= 4
        ? 0 : this.manifest.collisionOverlapSamples,
      {
        circuitId: this.centerline.circuitId,
        config: this.config,
        dem: this.dem,
        features: this.features,
        sculptedHeightField: this.sculptedHeightField,
        sampleGroundY: this.sampleGroundY,
      }
    );
    return this.assembleChunkFromGeometryData(index, startIdx, endIdx, data, true);
  }

  private assembleChunkFromGeometryData(
    index: number,
    startIdx: number,
    endIdx: number,
    data: ChunkGeometryData,
    enabledInitially: boolean
  ): ActiveChunk {
    // Dense 3D circuit foliage (InstancedMesh)
    let surfaceBaked=false;
    let foliageMesh: FoliageCells | undefined;
    try {
      const source = ForestFoliage.createChunkFoliage(
        this.centerline.samples,
        startIdx,
        endIdx,
        index,
        {
          circuitId: this.centerline.circuitId,
          config: this.config,
          dem: this.dem,
          features: this.features,
          sampleGroundY: this.sampleGroundY,
        }
      );
      if(usesDetailedSurface(this.centerline.circuitId)) {
        bakeSpaSurface(data.visualGeometry,this.centerline.totalLengthM,source,this.features?.bridges,this.centerline.circuitId);
        surfaceBaked=true;
      }
      foliageMesh = new FoliageCells(source);
      foliageMesh.setPreset(this.graphicsPreset);
    } catch (err) {
      console.warn(`[ChunkStreamer] Foliage creation skipped for chunk ${index}:`, err);
    }

    if (!surfaceBaked && usesDetailedSurface(this.centerline.circuitId))
      bakeSpaSurface(data.visualGeometry,this.centerline.totalLengthM,undefined,this.features?.bridges,this.centerline.circuitId);
    // Visual mesh
    compactStaticGeometry(data.visualGeometry);
    const strips = splitRoadStrips(data.visualGeometry);
    if (usesDetailedSurface(this.centerline.circuitId)) strips.forEach(prepareRoadLod);
    const visualMesh = new THREE.Mesh(strips[0], this.trackMaterial);
    for (let i = 1; i < strips.length; ++i) {
      const strip = new THREE.Mesh(strips[i], this.trackMaterial);
      strip.receiveShadow = true;
      visualMesh.add(strip);
    }
    visualMesh.name = `${this.centerline.circuitId}_chunk_${index}`;
    visualMesh.renderOrder = 0;
    if (this.centerline.circuitId === 'spa_francorchamps') {
      visualMesh.userData.acCollisionName = `1ROAD_SPA_CHUNK_${index}`;
    } else if (
      this.centerline.circuitId === 'gp_strecke' ||
      this.centerline.circuitId === 'nordschleife' ||
      this.centerline.circuitId === '24h'
    ) {
      visualMesh.userData.acCollisionName = `1ROAD_NURB_CHUNK_${index}`;
    } else if (this.centerline.circuitId === 'monza') {
      visualMesh.userData.acCollisionName = `1ROAD_MONZA_CHUNK_${index}`;
    } else if (this.centerline.circuitId === 'red_bull_ring') {
      visualMesh.userData.acCollisionName = `1ROAD_RBR_CHUNK_${index}`;
    }
    visualMesh.receiveShadow = true;
    visualMesh.castShadow = false; // Optimize shadow map draw calls

    // Rapier Collision trimesh
    const colliderDesc = this.rapier.ColliderDesc.trimesh(
      data.collisionVertices,
      data.collisionIndices
    );
    colliderDesc.setFriction(1.0);
    colliderDesc.setRestitution(0.0);
    const collider = this.world.createCollider(colliderDesc);
    collider.setEnabled(enabledInitially);

    return {
      index,
      visualMesh,
      foliageMesh,
      collisionCollider: collider,
      startDistanceM: data.startDistanceM,
      endDistanceM: data.endDistanceM,
    };
  }

  public updateFoliageLod(cameraPosition: THREE.Vector3, underLoad = false): void {
    for (const chunk of this.activeChunks.values()) {
      chunk.foliageMesh?.updateLod(cameraPosition, underLoad);
      if (!usesDetailedSurface(this.centerline.circuitId)) continue;
      updateRoadLod(chunk.visualMesh.geometry, cameraPosition);
      for (const strip of chunk.visualMesh.children) {
        if (strip instanceof THREE.Mesh) updateRoadLod(strip.geometry, cameraPosition);
      }
    }
  }

  private mirrorRoads: THREE.BufferGeometry[] = [];

  private reduceMirrorRoad(geometry: THREE.BufferGeometry): void {
    const full = geometry.userData.fullCount;
    if (!full || !geometry.index || geometry.drawRange.start !== 0) return;
    this.mirrorRoads.push(geometry);
    geometry.setDrawRange(full, geometry.index.count - full);
  }

  public setMirrorPass(active: boolean): void {
    for (const chunk of this.activeChunks.values()) {
      if(usesDetailedSurface(this.centerline.circuitId)) chunk.foliageMesh?.setMirrorDensity(active);
      else chunk.foliageMesh?.setHiddenForMirror(active);
      if (!active || !usesDetailedSurface(this.centerline.circuitId)) continue;
      // Reuse the prebuilt far indices for the small mirror only.
      this.reduceMirrorRoad(chunk.visualMesh.geometry);
      for (const strip of chunk.visualMesh.children) {
        if (strip instanceof THREE.Mesh) this.reduceMirrorRoad(strip.geometry);
      }
    }
    if (!active) {
      for (const geometry of this.mirrorRoads) geometry.setDrawRange(0, geometry.userData.fullCount);
      this.mirrorRoads.length = 0;
    }
  }

  public setGraphicsPreset(preset: 'ultra' | 'high' | 'performance'): void {
    this.graphicsPreset = preset;
    for (const chunk of this.chunkCache.values()) chunk.foliageMesh?.setPreset(preset);
  }

  /**
   * Backward compatibility alias for loadChunk.
   */
  public loadChunk(index: number): void {
    this.activateChunk(index);
  }

  /**
   * Force unloads all chunks and completely disposes GPU geometries and Rapier colliders.
   */
  public dispose(): void {
    this.disposed = true;
    this.terminateMeshWorker();
    for (const [idx, chunk] of this.activeChunks.entries()) {
      this.deactivateChunk(idx, chunk);
    }
    for (const chunk of this.chunkCache.values()) {
      chunk.visualMesh.traverse(object => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      if (chunk.foliageMesh) {
        chunk.foliageMesh.dispose();
      }
      this.world.removeCollider(chunk.collisionCollider, false);
    }
    this.chunkCache.clear();
    this.trackMaterial.dispose();
    for (const tex of this.trackTextures) {
      tex.dispose();
    }
    this.trackTextures = [];
  }
}
