import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { WeatherCondition } from '../../common/types';

export interface PmremRenderTargetLike {
  texture: THREE.Texture;
  dispose(): void;
}

export interface PmremProvider {
  fromScene(scene: THREE.Scene, sigma?: number): PmremRenderTargetLike;
  dispose(): void;
}

export interface SkyLuminanceReport {
  maxAmbientSkyLum: number;
  sunDiscLum: number;
  horizonColorHex: number;
}

function cloudNoise(): THREE.Data3DTexture {
  const size = 48;
  const values = new Uint8Array(size ** 3);
  let seed = 977;
  for (let i = 0; i < values.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    values[i] = seed >>> 24;
  }
  const texture = new THREE.Data3DTexture(values, size, size, size);
  texture.format = THREE.RedFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const SKY_DOME_VERTEX_SHADER = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = clipPos.xyww;
  }
`;

const SKY_DOME_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec3 vDir;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uDayFactor;
  uniform float uSunsetFactor;
  uniform float uNightFactor;
  uniform float uCloudCoverage;
  uniform float uRainIntensity;
  uniform float uSnowIntensity;
  uniform float uLightningFlash;
  uniform float uIncludeSun;
  #ifdef FOG_EXP2
    uniform float fogDensity;
    uniform vec3 fogColor;
  #endif
  uniform sampler2D uPanorama;
  uniform float uPanoramaWeight;
  uniform highp sampler3D uNoise;
  uniform float uVolume;

  float cloudField(vec3 p) {
    return texture(uNoise,p).r*.59 + texture(uNoise,p*2.21).r*.28 + texture(uNoise,p*5.13).r*.13;
  }

  // March a shallow cloud layer, accumulating extinction front-to-back.
  vec2 cloudVolume(vec3 dir, vec3 sun) {
    vec3 ray = dir / max(dir.y + .09,.12);
    vec3 drift = vec3(uTime*.00065,0.,uTime*.00029);
    float transmission = 1.;
    float lit = 0.;
    for (int i=0; i<6; ++i) {
      float h = (float(i)+.5)/6.;
      vec3 p = ray * (.102 + h*.032) + drift;
      p.y = .31 + h*.052;
      float profile = 4.*h*(1.-h);
      float field = cloudField(p);
      float density = smoothstep(.63-.34*uCloudCoverage,.79-.28*uCloudCoverage,
                                 field - .24*(1.-profile));
      if (density < .001) continue;
      float opacity = 1.-exp(-density*.91);
      float sunlight = clamp(.52 + (h-.5)*.58 + (field-cloudField(p+sun*.012))*1.8,0.,1.);
      lit += transmission*opacity*sunlight;
      transmission *= 1.-opacity;
      if (transmission < .025) break;
    }
    return vec2(1.-transmission,lit/max(.001,1.-transmission));
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm4(vec2 p) {
    float val = 0.0;
    float amp = 0.50;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      val += amp * noise2D(p);
      p = rot * p * 2.06 + vec2(13.7, 7.3);
      amp *= 0.5;
    }
    return val;
  }

  void main() {
    vec3 dir = normalize(vDir);
    vec3 sunDir = normalize(uSunDir);
    float y = clamp(dir.y, -0.25, 1.0);
    float yPos = max(y, 0.0);

    // 1. Calibrated Rayleigh zenith-to-horizon gradients (strictly non-whiteout linear RGB)
    vec3 dayZenith = vec3(0.015, 0.085, 0.34);
    vec3 dayMid = vec3(0.055, 0.220, 0.56);
    vec3 dayHorizon = mix(vec3(0.26, 0.43, 0.62), vec3(0.16, 0.20, 0.25), uRainIntensity * 0.78);

    vec3 sunsetZenith = vec3(0.012, 0.022, 0.068);
    vec3 sunsetMid = vec3(0.110, 0.048, 0.095);
    vec3 sunsetHorizon = mix(vec3(0.76, 0.22, 0.045), vec3(0.24, 0.14, 0.12), uRainIntensity * 0.70);

    vec3 nightZenith = vec3(0.002, 0.005, 0.015);
    vec3 nightMid = vec3(0.004, 0.010, 0.026);
    vec3 nightHorizon = vec3(0.009, 0.019, 0.044);

    vec3 zenithCol = dayZenith * uDayFactor + sunsetZenith * uSunsetFactor + nightZenith * uNightFactor;
    vec3 midCol = dayMid * uDayFactor + sunsetMid * uSunsetFactor + nightMid * uNightFactor;
    vec3 horizonCol = dayHorizon * uDayFactor + sunsetHorizon * uSunsetFactor + nightHorizon * uNightFactor;

    // Lower hemisphere mirrors darkened ground/haze so below-horizon PMREM reflections stay natural
    float tHorizonToMid = smoothstep(0.0, 0.26, yPos);
    float tMidToZenith = smoothstep(0.18, 0.85, yPos);
    vec3 skyColor = mix(horizonCol, midCol, tHorizonToMid);
    skyColor = mix(skyColor, zenithCol, tMidToZenith);
    if (y < 0.0) {
      skyColor = mix(horizonCol * 0.65, vec3(0.012, 0.016, 0.020), smoothstep(0.0, 0.25, -y));
    }

    // Broad azimuthal sunset glow near the solar horizon (clamped strictly below white)
    float sunCos = max(dot(dir, sunDir), 0.0);
    float horizBand = exp(-abs(y) * 7.2);
    float azimAlign = pow(sunCos, 3.0);
    vec3 sunHorizGlow = mix(vec3(0.08, 0.12, 0.16), vec3(0.42, 0.14, 0.03), uSunsetFactor);
    skyColor += sunHorizGlow * horizBand * azimAlign * (1.0 - uNightFactor * 0.95) * (1.0 - uRainIntensity * 0.75);

    // Subtle crisp starfield in clear nighttime upper hemisphere
    if (uNightFactor > 0.25 && y > 0.04) {
      vec2 starGrid = floor(vec2(atan(dir.z, dir.x) * 48.0, asin(clamp(dir.y, -1.0, 1.0)) * 96.0));
      vec2 starFrac = fract(vec2(atan(dir.z, dir.x) * 48.0, asin(clamp(dir.y, -1.0, 1.0)) * 96.0)) - 0.5;
      float seed = hash21(starGrid);
      if (seed > 0.985) {
        float starDist = length(starFrac);
        float twinkle = 0.75 + 0.25 * sin(uTime * 1.4 + seed * 80.0);
        float starMask = (1.0 - smoothstep(0.02, 0.18, starDist)) * uNightFactor * (1.0 - uRainIntensity) * smoothstep(0.04, 0.22, y);
        skyColor += vec3(0.32, 0.38, 0.52) * starMask * twinkle;
      }
    }

    // Rotate the photographed sky with solar azimuth. Mask the original terrain
    // and clip the photographed sun so only the game sun emits a bright disc.
    if (uPanoramaWeight > 0. && y > .015) {
      float azimuth = atan(dir.z,dir.x) - atan(sunDir.z,sunDir.x);
      vec2 uv = vec2(fract(azimuth*.15915494 + .600), .5 + asin(min(1.,y))*.31830989);
      vec3 photo = min(texture2D(uPanorama,uv).rgb,vec3(.94));
      float blend = uPanoramaWeight*uDayFactor*(1.-uRainIntensity)*smoothstep(.015,.095,y);
      skyColor = mix(skyColor,photo,blend);
    }

    // 2. Sculpted 4-octave FBM cloud deck with sunlit tops and dark backlit undersides
    float horizonFade = smoothstep(0.015, 0.20, dir.y);
    float zenithFade = 1.0 - smoothstep(0.68, 0.99, dir.y) * 0.35;
    float cloudAlpha = 0.;
    float thickness = 0.;
    if (horizonFade > 0. && uVolume>=0.) {
      if (uVolume > .5) {
        vec2 volume = cloudVolume(dir,sunDir);
        cloudAlpha = volume.x * horizonFade * mix(.72,1.,uRainIntensity);
        thickness = 1. - volume.y;
      } else {
        vec2 cloudUv = dir.xz * 1.35 / (max(dir.y, .03) + .20) + vec2(.010,.005)*uTime;
        float density = fbm4(cloudUv)*.7 + fbm4(cloudUv*2.4-vec2(uTime*.007,0.))*.3;
        float threshold = mix(.60,.34,clamp(uCloudCoverage,0.,1.));
        cloudAlpha = smoothstep(threshold,threshold+.24,density)*horizonFade*zenithFade;
        cloudAlpha *= mix(.76,.92,uRainIntensity);
        thickness = smoothstep(threshold,threshold+.34,density);
      }
    }

    vec3 dayCloudTop = mix(vec3(0.68, 0.73, 0.80), vec3(0.22, 0.25, 0.31), uRainIntensity * 0.82);
    vec3 dayCloudBelly = mix(vec3(0.20, 0.25, 0.33), vec3(0.08, 0.10, 0.13), uRainIntensity * 0.85);
    vec3 sunsetCloudRim = vec3(0.84, 0.34, 0.09);
    vec3 sunsetCloudBelly = vec3(0.035, 0.028, 0.055);
    vec3 nightCloudTop = vec3(0.032, 0.046, 0.075);
    vec3 nightCloudBelly = vec3(0.008, 0.012, 0.022);

    vec3 cloudTop = dayCloudTop * uDayFactor + sunsetCloudRim * uSunsetFactor + nightCloudTop * uNightFactor;
    vec3 cloudBelly = dayCloudBelly * uDayFactor + sunsetCloudBelly * uSunsetFactor + nightCloudBelly * uNightFactor;


    vec3 cloudColor = mix(cloudTop, cloudBelly, thickness * (0.58 + 0.32 * uSunsetFactor));

    float mieHalo = pow(sunCos, 10.0);
    float rimGlowMask = (1.0 - thickness * 0.78) * (0.25 + 0.75 * mieHalo);
    vec3 cloudForwardGlow = (vec3(0.18, 0.17, 0.15) * uDayFactor + vec3(0.45, 0.16, 0.04) * uSunsetFactor) * (1.0 - uNightFactor);
    cloudColor += cloudForwardGlow * rimGlowMask * (1.0 - uRainIntensity * 0.85);

    vec3 ambientSky = mix(skyColor, cloudColor, cloudAlpha);

    // Strictly cap all ambient sky + cloud luminance <= 0.90 linear before the solar disc
    float ambientLum = dot(ambientSky, vec3(0.2126, 0.7152, 0.0722));
    if (ambientLum > 0.88) {
      ambientSky *= 0.88 / max(ambientLum, 1e-4);
    }

    vec3 finalColor = ambientSky;

    // 3. Compact HDR Solar Disc & Tight Corona ONLY (only local sun disc triggers >1.45 bloom)
    if (uIncludeSun > 0.5 && sunDir.y > -0.10 && uRainIntensity < 0.85 && uSnowIntensity < 0.7) {
      float cloudOcclusion = 1.0 - cloudAlpha * 0.72;
      float disc = smoothstep(0.99935, 0.99985, sunCos);
      float corona = pow(sunCos, 96.0);
      vec3 sunDiscCol = mix(vec3(1.0, 0.95, 0.84), vec3(1.0, 0.48, 0.14), uSunsetFactor);
      float sunStrength = (1.0 - max(uRainIntensity, uSnowIntensity) * 0.85) * (1.0 - uNightFactor) * cloudOcclusion;
      finalColor += sunDiscCol * (disc * 4.5 + corona * 1.45) * sunStrength;
    }

    // 4. Crisp Moon Disc & Subtle Halo on clear nights
    if (uIncludeSun > 0.5 && uNightFactor > 0.25 && uMoonDir.y > 0.02 && uRainIntensity < 0.6) {
      float moonCos = max(dot(dir, normalize(uMoonDir)), 0.0);
      float moonDisc = smoothstep(0.99955, 0.99990, moonCos);
      float moonHalo = pow(moonCos, 48.0);
      float moonVis = uNightFactor * (1.0 - cloudAlpha * 0.8) * (1.0 - uRainIntensity);
      finalColor += vec3(0.76, 0.84, 0.96) * (moonDisc * 1.35 + moonHalo * 0.16) * moonVis;
    }

    // 5. Cool winter snow diffuse overcast sky shift
    if (uSnowIntensity > 0.02) {
      vec3 snowSky = mix(vec3(0.46, 0.52, 0.60), vec3(0.05, 0.07, 0.11), uNightFactor);
      finalColor = mix(finalColor, snowSky, uSnowIntensity * 0.62);
    }

    // 6. Thunderstorm lightning sheet flash
    if (uLightningFlash > 0.01) {
      finalColor += vec3(0.78, 0.86, 1.0) * uLightningFlash * (0.45 + 0.55 * cloudAlpha);
    }

    gl_FragColor = vec4(finalColor, 1.0);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #ifdef FOG_EXP2
      float mist = smoothstep(0.0028, 0.0105, fogDensity);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, mist * (1.0 - 0.18 * smoothstep(0.16, 0.85, yPos)));
    #endif
  }
`;

export function computeAtmosphereBands(sunElev: number): {
  dayBand: number;
  sunsetBand: number;
  nightBand: number;
} {
  const sunsetBand =
    THREE.MathUtils.smoothstep(sunElev, -0.22, -0.02) *
    (1.0 - THREE.MathUtils.smoothstep(sunElev, 0.14, 0.34));
  const nightBand = 1.0 - THREE.MathUtils.smoothstep(sunElev, -0.22, -0.10);
  const dayBand = THREE.MathUtils.smoothstep(sunElev, 0.14, 0.34);
  const sum = dayBand + sunsetBand + nightBand;
  if (sum <= 1e-5) {
    return { dayBand: 0, sunsetBand: 1, nightBand: 0 };
  }
  return {
    dayBand: dayBand / sum,
    sunsetBand: sunsetBand / sum,
    nightBand: nightBand / sum,
  };
}

/**
 * Deterministic CPU evaluator matching SKY_DOME_FRAGMENT_SHADER bounds for automated tests.
 */
export function evaluateSkyAmbientLuminance(
  sunElev: number,
  weather: WeatherCondition = 'clear'
): SkyLuminanceReport {
  const { dayBand, sunsetBand, nightBand } = computeAtmosphereBands(sunElev);
  const rainIntensity =
    weather === 'storm'
      ? 1.0
      : weather === 'heavy_rain'
        ? 0.9
        : weather === 'drizzle' || weather === 'light_rain'
          ? 0.45
          : weather === 'overcast' || weather === 'fog' || weather === 'snow'
            ? 0.25
            : 0.0;

  // Compute maximum non-solar linear luminance across horizon, zenith, and cloud deck
  const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  const dayHorizR = THREE.MathUtils.lerp(0.26, 0.16, rainIntensity * 0.78);
  const dayHorizG = THREE.MathUtils.lerp(0.43, 0.20, rainIntensity * 0.78);
  const dayHorizB = THREE.MathUtils.lerp(0.62, 0.25, rainIntensity * 0.78);

  const sunsetHorizR = THREE.MathUtils.lerp(0.76, 0.24, rainIntensity * 0.70);
  const sunsetHorizG = THREE.MathUtils.lerp(0.22, 0.14, rainIntensity * 0.70);
  const sunsetHorizB = THREE.MathUtils.lerp(0.045, 0.12, rainIntensity * 0.70);

  const horizR = dayHorizR * dayBand + sunsetHorizR * sunsetBand + 0.009 * nightBand;
  const horizG = dayHorizG * dayBand + sunsetHorizG * sunsetBand + 0.019 * nightBand;
  const horizB = dayHorizB * dayBand + sunsetHorizB * sunsetBand + 0.044 * nightBand;

  const dayCloudR = THREE.MathUtils.lerp(0.68, 0.22, rainIntensity * 0.82);
  const dayCloudG = THREE.MathUtils.lerp(0.73, 0.25, rainIntensity * 0.82);
  const dayCloudB = THREE.MathUtils.lerp(0.80, 0.31, rainIntensity * 0.82);

  const maxCloudLum = lum(
    dayCloudR * dayBand + 0.84 * sunsetBand + 0.032 * nightBand,
    dayCloudG * dayBand + 0.34 * sunsetBand + 0.046 * nightBand,
    dayCloudB * dayBand + 0.09 * sunsetBand + 0.075 * nightBand
  );
  const horizonLum = lum(horizR, horizG, horizB);
  // Matches the shader's hard 0.88 ambient luminance ceiling
  const maxAmbientSkyLum = Math.min(0.88, Math.max(horizonLum, maxCloudLum));

  const sunDiscLum =
    sunElev > -0.10 && rainIntensity < 0.85
      ? (1.0 - rainIntensity * 0.85) * (1.0 - nightBand) * lum(4.5, 4.2, 3.4)
      : 0.0;

  const c = new THREE.Color().setRGB(horizR, horizG, horizB, THREE.LinearSRGBColorSpace);
  return {
    maxAmbientSkyLum,
    sunDiscLum,
    horizonColorHex: c.getHex(),
  };
}

export class SkyIblManager {
  private scene: THREE.Scene;
  private skyDome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private skyMaterial: THREE.ShaderMaterial;

  private bakeScene: THREE.Scene;
  private bakeSkyDome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private bakeSkyMaterial: THREE.ShaderMaterial;

  private pmremGenerator: PmremProvider | null = null;
  private currentEnvRT: PmremRenderTargetLike | null = null;
  private pmremEnabled = true;
  private lowCostSky = false;
  private environmentIntensity = 0.26;

  private lastBakedElevRad: number | null = null;
  private lastBakedWeather: WeatherCondition | null = null;
  public readonly elevThresholdRad = 0.015;
  public bakeCount = 0;
  public disposeCount = 0;

  private elapsedTime = 0;
  private noise: THREE.Data3DTexture | null = null;
  private panorama: THREE.DataTexture | null = null;
  private loading = false;
  private disposed = false;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer | null = null,
    pmremProvider?: PmremProvider
  ) {
    this.scene = scene;

    if (pmremProvider) {
      this.pmremGenerator = pmremProvider;
    } else if (renderer) {
      this.pmremGenerator = new THREE.PMREMGenerator(renderer);
    }

    const domeGeo = new THREE.SphereGeometry(1, 48, 28);
    this.skyMaterial = this.createSkyMaterial(true);
    this.skyDome = new THREE.Mesh(domeGeo, this.skyMaterial);
    this.skyDome.scale.setScalar(22000);
    this.skyDome.name = 'Physical_Atmospheric_Sky_Dome';
    this.skyDome.frustumCulled = false;
    // Draw after opaque geometry to reject hidden cloud fragments in early depth testing.
    this.skyDome.renderOrder = 900;
    this.scene.add(this.skyDome);

    // Isolated lightweight scene for throttled PMREMGenerator environment bakes
    this.bakeScene = new THREE.Scene();
    this.bakeSkyMaterial = this.createSkyMaterial(false);
    this.bakeSkyDome = new THREE.Mesh(domeGeo, this.bakeSkyMaterial);
    this.bakeSkyDome.scale.setScalar(50);
    this.bakeSkyDome.frustumCulled = false;
    this.bakeScene.add(this.bakeSkyDome);
  }

  private createSkyMaterial(includeSun: boolean): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      vertexShader: SKY_DOME_VERTEX_SHADER,
      fragmentShader: SKY_DOME_FRAGMENT_SHADER,
      side: THREE.BackSide,
      transparent: false,
      depthTest: true,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
      fog: includeSun,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uTime: { value: 0.0 },
        uNoise: { value: null },
        uVolume: { value: 0 },
        uPanorama: { value: null },
        uPanoramaWeight: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.5, 0.7).normalize() },
        uMoonDir: { value: new THREE.Vector3(-0.4, 0.5, -0.7).normalize() },
        uDayFactor: { value: 1.0 },
        uSunsetFactor: { value: 0.0 },
        uNightFactor: { value: 0.0 },
        uCloudCoverage: { value: 0.42 },
        uRainIntensity: { value: 0.0 },
        uSnowIntensity: { value: 0.0 },
        uLightningFlash: { value: 0.0 },
        uIncludeSun: { value: includeSun ? 1.0 : 0.0 },
      },
    });
  }

  public setSkyQuality(preset: 'high' | 'ultra' | 'performance'): void {
    this.lowCostSky = preset === 'performance';
    const volume = preset === 'ultra';
    if (volume && !this.noise) this.noise = cloudNoise();
    if (!volume && this.noise) {
      this.noise.dispose();
      this.noise = null;
    }
    for (const mat of [this.skyMaterial, this.bakeSkyMaterial]) {
      if (mat.uniforms.uVolume.value !== Number(volume)) this.lastBakedElevRad = null;
      mat.uniforms.uVolume.value = Number(volume);
      mat.uniforms.uNoise.value = volume ? this.noise : null;
      mat.uniforms.uPanorama.value = this.panorama;
      mat.uniforms.uPanoramaWeight.value = this.panorama ? .69 : 0;
    }
    if (this.loading || this.panorama || typeof window === 'undefined') return;
    this.loading = true;
    new HDRLoader().load('/assets/kloofendal_48d_partly_cloudy_1k.hdr', texture => {
      this.loading = false;
      if (this.disposed) { texture.dispose(); return; }
      this.panorama = texture;
      texture.wrapS = THREE.RepeatWrapping;
      for (const mat of [this.skyMaterial, this.bakeSkyMaterial]) {
        mat.uniforms.uPanorama.value = texture;
        mat.uniforms.uPanoramaWeight.value = .69;
      }
      this.lastBakedElevRad = null;
    }, undefined, () => {
      this.loading = false; // Offline/missing asset: the procedural dome remains usable.
    });
  }

  public getSkyMesh(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
    return this.skyDome;
  }

  public getCloudDome(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
    return this.skyDome;
  }

  public getMaxAmbientSkyLuminance(sunElev: number, weather: WeatherCondition): number {
    return evaluateSkyAmbientLuminance(sunElev, weather).maxAmbientSkyLum;
  }

  public isPmremEnabled(): boolean {
    return this.pmremEnabled;
  }

  public getEnvironmentIntensity(): number {
    return this.environmentIntensity;
  }

  public setMirrorView(active:boolean) {
    // The mirror is only a few hundred pixels across. Sample the panorama
    // instead of raymarching the cloud volume a second time.
    this.skyMaterial.uniforms.uVolume.value=active && this.panorama ? -1 : Number(!!this.noise);
  }

  public setPmremEnabled(enabled: boolean): void {
    if (this.pmremEnabled === enabled) return;
    this.pmremEnabled = enabled;
    if (!enabled) {
      this.scene.environment = null;
      this.scene.environmentIntensity = 0.0;
      if (this.currentEnvRT) {
        this.currentEnvRT.dispose();
        this.currentEnvRT = null;
        this.disposeCount++;
      }
      this.lastBakedElevRad = null;
      this.lastBakedWeather = null;
    } else {
      this.scene.environmentIntensity = this.environmentIntensity;
    }
  }

  public shouldRebake(elevRad: number, weather: WeatherCondition): boolean {
    if (this.lastBakedElevRad === null || this.lastBakedWeather === null) {
      return true;
    }
    return (
      Math.abs(elevRad - this.lastBakedElevRad) > (this.lowCostSky ? .075 : this.elevThresholdRad) ||
      weather !== this.lastBakedWeather
    );
  }

  /**
   * Updates calibrated procedural atmospheric scattering, clouds, stars, and throttled PMREM IBL.
   * Returns true if a PMREM bake occurred on this call.
   */
  public update(
    dt: number,
    cameraPos: THREE.Vector3,
    sunDir: THREE.Vector3,
    sunElev: number,
    weather: WeatherCondition,
    rainIntensity: number,
    cloudCoverageOverride?: number,
    snowIntensity = 0.0,
    lightningFlash = 0.0,
    moonDir?: THREE.Vector3
  ): boolean {
    this.elapsedTime += Math.max(0, dt) * 0.6;

    // Keep sky dome centered on camera so horizon scattering stays invariant across 20.8 km track
    this.skyDome.position.copy(cameraPos);
    this.skyDome.visible = true;

    const { dayBand, sunsetBand, nightBand } = computeAtmosphereBands(sunElev);

    // Calibrated PMREM IBL intensity (dark crushed shadows at night, clean clearcoat reflections by day/sunset)
    const dayEnv = 0.30 * (1.0 - rainIntensity * 0.25);
    const sunsetEnv = 0.20 * (1.0 - rainIntensity * 0.22);
    const nightEnv = 0.06;
    this.environmentIntensity =
      dayEnv * dayBand + sunsetEnv * sunsetBand + nightEnv * nightBand + lightningFlash * 0.35;
    if (this.pmremEnabled) {
      this.scene.environmentIntensity = this.environmentIntensity;
    }

    const defaultCoverage =
      weather === 'storm' || weather === 'heavy_rain' || weather === 'snow'
        ? 0.90
        : weather === 'overcast' || weather === 'fog' || weather === 'drizzle' || weather === 'light_rain'
          ? 0.78
          : 0.42;
    const cloudCoverage =
      cloudCoverageOverride !== undefined
        ? THREE.MathUtils.clamp(cloudCoverageOverride, 0.0, 0.98)
        : defaultCoverage;

    this.applyUniformsToDome(
      this.skyMaterial,
      this.elapsedTime,
      sunDir,
      dayBand,
      sunsetBand,
      nightBand,
      cloudCoverage,
      rainIntensity,
      snowIntensity,
      lightningFlash,
      moonDir
    );

    const elevRad = Math.asin(THREE.MathUtils.clamp(sunElev, -1, 1));
    if (this.pmremEnabled && this.pmremGenerator && this.shouldRebake(elevRad, weather)) {
      this.applyUniformsToDome(
        this.bakeSkyMaterial,
        this.elapsedTime,
        sunDir,
        dayBand,
        sunsetBand,
        nightBand,
        cloudCoverage,
        rainIntensity,
        snowIntensity,
        0.0,
        moonDir
      );

      const nextRT = this.pmremGenerator.fromScene(this.bakeScene, 0.04);
      this.scene.environment = nextRT.texture;
      if (this.currentEnvRT) {
        this.currentEnvRT.dispose();
        this.disposeCount++;
      }
      this.currentEnvRT = nextRT;
      this.lastBakedElevRad = elevRad;
      this.lastBakedWeather = weather;
      this.bakeCount++;
      return true;
    }

    return false;
  }

  private applyUniformsToDome(
    mat: THREE.ShaderMaterial,
    time: number,
    sunDir: THREE.Vector3,
    dayFactor: number,
    sunsetFactor: number,
    nightFactor: number,
    cloudCoverage: number,
    rainIntensity: number,
    snowIntensity = 0.0,
    lightningFlash = 0.0,
    moonDir?: THREE.Vector3
  ): void {
    mat.uniforms.uTime.value = time;
    (mat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir).normalize();
    if (moonDir) {
      (mat.uniforms.uMoonDir.value as THREE.Vector3).copy(moonDir).normalize();
    }
    mat.uniforms.uDayFactor.value = dayFactor;
    mat.uniforms.uSunsetFactor.value = sunsetFactor;
    mat.uniforms.uNightFactor.value = nightFactor;
    mat.uniforms.uCloudCoverage.value = cloudCoverage;
    mat.uniforms.uRainIntensity.value = rainIntensity;
    mat.uniforms.uSnowIntensity.value = snowIntensity;
    mat.uniforms.uLightningFlash.value = lightningFlash;
  }

  public dispose(): void {
    this.disposed = true;
    this.panorama?.dispose();
    this.noise?.dispose();
    this.scene.remove(this.skyDome);
    this.scene.environment = null;

    this.skyDome.geometry.dispose();
    this.skyMaterial.dispose();
    this.bakeSkyMaterial.dispose();

    if (this.currentEnvRT) {
      this.currentEnvRT.dispose();
      this.currentEnvRT = null;
      this.disposeCount++;
    }
    this.pmremGenerator?.dispose();
    this.pmremGenerator = null;
  }
}
