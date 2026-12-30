import * as THREE from 'three';
import { EnvironmentState, WeatherCondition } from '../../common/types';
import {
  DynamicWeatherController,
  WEATHER_PROFILES,
  WeatherSnapshot,
  formatWeatherLabel,
} from '../../common/weather-system';
import { SkyIblManager, evaluateSkyAmbientLuminance } from './sky-ibl';
import { updateEifelFogUniforms, updateGlobalWeatherUniforms } from './atmospheric-fog';
import type { GraphicsQualityPreset } from './graphics-settings';

export interface EifelScenePreset {
  id: string;
  name: string;
  timeOfDayHours: number;
  weather: WeatherCondition;
  fogDensity: number;
  cloudCoverage: number;
  overcastDim?: number;
  fogTintHex?: number;
}

export const EIFEL_SCENE_PRESETS: readonly EifelScenePreset[] = [
  {
    id: 'golden_sunset',
    name: 'Golden Hour Sunset',
    timeOfDayHours: 19.25,
    weather: 'clear',
    fogDensity: 0.00038,
    cloudCoverage: 0.42,
  },
  {
    id: 'pink_dusk',
    name: 'Pink / Violet Dusk',
    timeOfDayHours: 19.75,
    weather: 'partly_cloudy',
    fogDensity: 0.00050,
    cloudCoverage: 0.52,
    fogTintHex: 0x8b4c6f,
  },
  {
    id: 'storm_dusk',
    name: 'Stormy Rain Dusk',
    timeOfDayHours: 18.8,
    weather: 'light_rain',
    fogDensity: 0.00095,
    cloudCoverage: 0.88,
  },
  {
    id: 'heavy_thunderstorm',
    name: 'Heavy Thunderstorm',
    timeOfDayHours: 17.5,
    weather: 'storm',
    fogDensity: 0.0016,
    cloudCoverage: 0.99,
    overcastDim: 0.82,
    fogTintHex: 0x2c3a4c,
  },
  {
    id: 'clear_night',
    name: 'Clear Starry Night',
    timeOfDayHours: 23.5,
    weather: 'clear',
    fogDensity: 0.00034,
    cloudCoverage: 0.16,
  },
  {
    id: 'heavy_rain_night',
    name: 'Heavy Rain Night',
    timeOfDayHours: 23.5,
    weather: 'heavy_rain',
    fogDensity: 0.00128,
    cloudCoverage: 0.94,
  },
  {
    id: 'clear_day',
    name: 'Clear Alpine Day',
    timeOfDayHours: 12.0,
    weather: 'clear',
    fogDensity: 0.00028,
    cloudCoverage: 0.25,
  },
  {
    id: 'crisp_overcast',
    name: 'Crisp Overcast',
    timeOfDayHours: 13.5,
    weather: 'overcast',
    fogDensity: 0.00068,
    cloudCoverage: 0.84,
    overcastDim: 0.42,
  },
  {
    id: 'highland_fog',
    name: 'Dense Highland Fog',
    timeOfDayHours: 8.25,
    weather: 'fog',
    fogDensity: 0.0029,
    cloudCoverage: 0.82,
    overcastDim: 0.54,
    fogTintHex: 0x7d92a2,
  },
  {
    id: 'alpine_snow',
    name: 'Alpine Snow',
    timeOfDayHours: 10.5,
    weather: 'snow',
    fogDensity: 0.00145,
    cloudCoverage: 0.92,
    overcastDim: 0.48,
    fogTintHex: 0xbac7d6,
  },
  {
    id: 'dynamic_endurance',
    name: 'Dynamic 24h Endurance',
    timeOfDayHours: 16.5,
    weather: 'dynamic',
    fogDensity: 0.00045,
    cloudCoverage: 0.48,
  },
];

/**
 * Custom GLSL vertex & fragment shaders for peripheral windshield rain/snow beading
 * and dry-weather upper sky sheen (keeping center forward sightline clear).
 */
const WINDSHIELD_DROPLET_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    // Occlude beads behind the roof, pillars and cabin instead of painting the interior.
    vec4 glass = projectionMatrix * vec4(0.,0.,-1.65,1.);
    gl_Position = vec4(position.xy, glass.z / glass.w, 1.0);
  }
`;

const WINDSHIELD_DROPLET_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uRainIntensity;
  uniform float uSnowIntensity;
  uniform float uSpeedKmh;
  uniform float uCockpitFactor;
  uniform float uSunFacing;
  uniform float uSunElevation;
  uniform vec3 uSunColor;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  vec3 dropletLayer(vec2 uv, float t, float scale) {
    vec2 aspect = vec2(2.0, 1.0);
    vec2 gridUv = uv * scale * aspect;
    float verticalFlow = mix(1.2, -1.9, clamp(uSpeedKmh / 210.0, 0.0, 1.0));
    gridUv.y += t * verticalFlow;

    vec2 id = floor(gridUv);
    vec2 localUv = fract(gridUv) - 0.5;

    float n = hash21(id);
    t += n * 6.283185;

    float dropX = (n - 0.5) * 0.65;
    float wiggle = sin(t + sin(t + sin(t) * 0.5)) * 0.15;
    dropX += wiggle * (0.5 - abs(dropX));

    float dropY = -sin(t * 0.85) * 0.35;
    vec2 delta = (localUv - vec2(dropX, dropY)) / aspect;
    float d = length(delta);

    float mainDrop = 1.0 - smoothstep(0.02, 0.18, d);

    vec2 trailDelta = (localUv - vec2(dropX, t * 0.15)) / aspect;
    trailDelta.y = (fract(trailDelta.y * 4.0) - 0.5) / 4.0;
    float trailDrop = (1.0 - smoothstep(0.01, 0.09, length(trailDelta))) *
                      smoothstep(-0.05, 0.35, localUv.y - dropY) *
                      (1.0 - smoothstep(dropY, 0.45, localUv.y));

    float combined = max(mainDrop, trailDrop * 0.72);
    vec2 normalOffset = delta * combined * 6.0;
    return vec3(normalOffset, combined);
  }


  void main() {
    if (uCockpitFactor <= 0.5) {
      discard;
    }

    // Keep steering wheel, dashboard & center console (vUv.y < 0.48) completely unobstructed
    if (vUv.y < 0.48) {
      discard;
    }

    vec2 sightCenter = vec2(0.5, 0.66);
    float distFromSight = length((vUv - sightCenter) * vec2(1.1, 1.55));
    float peripheralMask = smoothstep(0.16, 0.54, distFromSight);

    float precip = clamp(uRainIntensity + uSnowIntensity * 0.85, 0.0, 1.0);
    vec3 outColor = vec3(0.0);
    float outAlpha = 0.0;

    if (precip > 0.01) {
      vec3 layer1 = dropletLayer(vUv, uTime * 1.15, 14.0);
      vec3 layer2 = dropletLayer(vUv + vec2(0.37, 0.61), uTime * 1.55, 22.0);
      vec2 normal = layer1.xy + layer2.xy * 0.7;

      float rawDrop = clamp(layer1.z + layer2.z * 0.75, 0.0, 1.0);
      float maskedDrop = rawDrop * precip * peripheralMask;

      float fresnel = clamp(length(normal) * 1.6, 0.0, 1.0);
      vec3 rainCol = mix(vec3(0.76, 0.86, 0.96), vec3(0.95, 0.98, 1.0), fresnel);
      vec3 snowCol = vec3(0.88, 0.93, 1.0);
      vec3 dropColor = mix(rainCol, snowCol, clamp(uSnowIntensity * 1.1, 0.0, 1.0));
      float rainAlpha = clamp(maskedDrop * 0.13, 0.0, 0.15);
      outColor += dropColor * rainAlpha;
      outAlpha += rainAlpha;
    }

    // Dry-weather windshield upper-edge sky sheen & backlit micro-dust speckles
    if (uSunElevation > -0.15) {
      float dryFactor = 1.0 - clamp(precip, 0.0, 1.0) * 0.55;
      float facing = clamp(uSunFacing, 0.0, 1.0);
      float dayGate = smoothstep(-0.15, 0.10, uSunElevation);

      float upperBand = smoothstep(0.76, 0.99, vUv.y);
      float horizCurve = 1.0 - 0.35 * abs(vUv.x - 0.5) * 2.0;
      float sheenAlpha = upperBand * horizCurve * mix(0.35, 1.0, facing * facing) * dayGate * dryFactor * 0.10;
      vec3 sheenTint = mix(vec3(0.75, 0.85, 0.98), uSunColor, facing * 0.65);

      float lowSunGlare = pow(facing, 3.0) * smoothstep(-0.12, 0.08, uSunElevation) * (1.0 - smoothstep(0.28, 0.68, uSunElevation));
      float dustA = step(0.986, hash21(floor(vUv * vec2(190.0, 110.0))));
      float dustB = step(0.990, hash21(floor(vUv * vec2(320.0, 185.0)) + 17.3));
      float dustMask = (dustA * 0.65 + dustB * 0.9) * peripheralMask * smoothstep(0.54, 0.88, vUv.y);
      float dustAlpha = dustMask * lowSunGlare * dryFactor * 0.13;

      float glareAlpha = clamp(sheenAlpha + dustAlpha, 0.0, 0.16);
      vec3 glareColor = sheenTint * sheenAlpha + (uSunColor * 1.15) * dustAlpha;
      outColor += glareColor;
      outAlpha += glareAlpha;
    }

    if (outAlpha <= 0.002) {
      discard;
    }

    gl_FragColor = vec4(outColor / max(outAlpha, 0.0001), clamp(outAlpha, 0.0, 0.24));
  }
`;

function createSoftParticleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.45, 'rgba(226, 238, 255, 0.52)');
  grad.addColorStop(1.0, 'rgba(200, 220, 245, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Modular 24h Dynamic Environment & Weather Manager:
 * - Astronomical latitude-aware solar & lunar ephemeris
 * - Elevation-aware lapse rate, valley fog pooling, ridge mist & freezing-level snow
 * - Smooth weather transitions & multi-phase 'dynamic' endurance forecast
 * - Wind-coupled 3D rain streaks, swirling 3D snowflakes, rear tire spray plumes
 * - Subtle peripheral windshield rain/snow beading shader overlay
 */
export class EnvironmentManager {
  private scene: THREE.Scene;
  private dirLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private fog: THREE.FogExp2;
  private circuitNightLighting: 'full' | 'partial' | 'none' = 'none';
  private controller = new DynamicWeatherController();
  private lastSnapshot: WeatherSnapshot | null = null;

  private state: EnvironmentState = {
    timeOfDayHours: 14.0,
    timeScale: 60.0,
    weather: 'clear',
    activeCondition: 'clear',
    nextCondition: null,
    forecastEtaSec: 0,
    rainIntensity: 0.0,
    snowIntensity: 0.0,
    snowCover: 0.0,
    cloudCoverage: 0.18,
    fogDensity: 0.00028,
    windSpeedMs: 2.2,
    windHeadingRad: 0.65,
    lightningFlash: 0.0,
    ambientTrackWetness: 0.0,
    headlightsOn: false,
    elevationM: 330,
    ambientTempC: 21,
    trackTempC: 29,
  };

  private manualHeadlightOverride: boolean | null = null;
  private elapsedShaderTime = 0;
  private activeScenePresetIndex = 0;
  private activeSceneOverride: EifelScenePreset | null = null;
  private fogTintScratch = new THREE.Color();
  private softTex: THREE.CanvasTexture | null = null;

  // Procedural 3D Rain Particle Emitter (LineSegments outside cabin)
  private rainCount = 2200;
  private rainSegments!: THREE.LineSegments;
  private rainPositions!: Float32Array;
  private rainBasePositions!: Float32Array;
  private rainMaterial!: THREE.LineBasicMaterial;

  // Procedural 3D Snowfall Particle Emitter
  private snowCount = 1800;
  private snowPoints!: THREE.Points;
  private snowPositions!: Float32Array;
  private snowBasePositions!: Float32Array;
  private snowSeeds!: Float32Array;
  private snowMaterial!: THREE.PointsMaterial;

  // Rear Tire Wet-Weather Spray Plume Emitter
  private sprayCount = 160;
  private sprayPoints!: THREE.Points;
  private sprayPositions!: Float32Array;
  private sprayVelocities!: Float32Array;
  private sprayAges!: Float32Array;
  private sprayMaterial!: THREE.PointsMaterial;
  private sprayCursor = 0;

  // Windshield Droplet / Snow Overlay
  private windshieldQuad!: THREE.Mesh;
  private windshieldMaterial!: THREE.ShaderMaterial;
  private graphicsPreset: GraphicsQualityPreset = 'high';

  // Reusable scratch vectors & colors
  private skyColor = new THREE.Color();
  private sunColor = new THREE.Color();
  private groundColor = new THREE.Color();
  private sunDirection = new THREE.Vector3(0.5, 0.8, 0.3).normalize();
  private moonDirection = new THREE.Vector3(-0.5, 0.5, -0.5).normalize();
  private shadowLightDirection = new THREE.Vector3(-0.5, -0.8, -0.3).normalize();
  private camFwdScratch = new THREE.Vector3();
  private skyDirectionFocus = new THREE.Vector3();
  private skyIbl: SkyIblManager | null = null;

  constructor(
    scene: THREE.Scene,
    dirLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    skyIbl?: SkyIblManager
  ) {
    this.scene = scene;
    this.dirLight = dirLight;
    this.hemiLight = hemiLight;
    this.skyIbl = skyIbl ?? null;

    if (scene.fog instanceof THREE.FogExp2) {
      this.fog = scene.fog;
    } else {
      this.fog = new THREE.FogExp2(0x94a3b8, 0.00038);
      this.scene.fog = this.fog;
    }

    this.softTex = createSoftParticleTexture();
    this.initRainEmitter();
    this.initSnowEmitter();
    this.initSprayEmitter();
    this.initWindshieldShader();

    this.controller.setWeather('clear', true);
    this.controller.setTimeOfDay(14.0);
    this.controller.setAutoCycleTime(false);
    this.lastSnapshot = this.controller.step(0, 330, 0);
    this.syncStateFromSnapshot(this.lastSnapshot);
    this.applyLightingForState(new THREE.Vector3(0, 0, 0), this.lastSnapshot);
    this.skyIbl?.update(
      0,
      new THREE.Vector3(0, 0, 0),
      this.sunDirection,
      this.getSolarElevationFactor(),
      this.state.weather,
      this.state.rainIntensity,
      this.lastSnapshot.cloudCoverage,
      this.lastSnapshot.snowIntensity,
      this.lastSnapshot.lightningFlash,
      this.moonDirection
    );
  }

  public setSkyIbl(skyIbl: SkyIblManager | null): void {
    this.skyIbl = skyIbl;
    this.applyLightingForState(this.skyDirectionFocus, this.lastSnapshot ?? undefined);
  }

  public setCircuitGeo(latitudeDeg: number, minElevM: number, maxElevM: number, dayOfYear = 172): void {
    this.controller.setCircuitGeo(latitudeDeg, minElevM, maxElevM, dayOfYear);
  }

  private sampleExteriorRainXZ(): [number, number] {
    const angle = Math.random() * Math.PI * 2.0;
    const radius = 4.8 + Math.random() * 31.2;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  }

  private initRainEmitter(): void {
    this.rainPositions = new Float32Array(this.rainCount * 6);
    this.rainBasePositions = new Float32Array(this.rainCount * 3);

    for (let i = 0; i < this.rainCount; i++) {
      const [x, z] = this.sampleExteriorRainXZ();
      const y = Math.random() * 19.0;
      this.rainBasePositions[i * 3 + 0] = x;
      this.rainBasePositions[i * 3 + 1] = y;
      this.rainBasePositions[i * 3 + 2] = z;

      const idx = i * 6;
      this.rainPositions[idx + 0] = x;
      this.rainPositions[idx + 1] = y;
      this.rainPositions[idx + 2] = z;
      this.rainPositions[idx + 3] = x;
      this.rainPositions[idx + 4] = y - 0.65;
      this.rainPositions[idx + 5] = z;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3).setUsage(THREE.DynamicDrawUsage));

    this.rainMaterial = new THREE.LineBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.0,
      depthTest: true,
      depthWrite: false,
    });

    this.rainSegments = new THREE.LineSegments(geo, this.rainMaterial);
    this.rainSegments.frustumCulled = false;
    this.rainSegments.visible = false;
    this.rainSegments.name = 'Procedural_Rain_Emitter';
    this.scene.add(this.rainSegments);
  }

  private initSnowEmitter(): void {
    this.snowPositions = new Float32Array(this.snowCount * 3);
    this.snowBasePositions = new Float32Array(this.snowCount * 3);
    this.snowSeeds = new Float32Array(this.snowCount);

    for (let i = 0; i < this.snowCount; i++) {
      const [x, z] = this.sampleExteriorRainXZ();
      const y = Math.random() * 20.0;
      this.snowBasePositions[i * 3 + 0] = x;
      this.snowBasePositions[i * 3 + 1] = y;
      this.snowBasePositions[i * 3 + 2] = z;
      this.snowPositions[i * 3 + 0] = x;
      this.snowPositions[i * 3 + 1] = y;
      this.snowPositions[i * 3 + 2] = z;
      this.snowSeeds[i] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3).setUsage(THREE.DynamicDrawUsage));

    this.snowMaterial = new THREE.PointsMaterial({
      color: 0xeef6ff,
      size: 0.24,
      map: this.softTex ?? undefined,
      transparent: true,
      opacity: 0.0,
      depthTest: true,
      depthWrite: false,
      sizeAttenuation: true,
    });

    this.snowPoints = new THREE.Points(geo, this.snowMaterial);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;
    this.snowPoints.name = 'Procedural_Snow_Emitter';
    this.scene.add(this.snowPoints);
  }

  private initSprayEmitter(): void {
    this.sprayPositions = new Float32Array(this.sprayCount * 3);
    this.sprayVelocities = new Float32Array(this.sprayCount * 3);
    this.sprayAges = new Float32Array(this.sprayCount);
    this.sprayAges.fill(99);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.sprayPositions, 3).setUsage(THREE.DynamicDrawUsage));

    this.sprayMaterial = new THREE.PointsMaterial({
      color: 0xdbeafe,
      size: 1.85,
      map: this.softTex ?? undefined,
      transparent: true,
      opacity: 0.0,
      depthTest: true,
      depthWrite: false,
      sizeAttenuation: true,
    });

    this.sprayPoints = new THREE.Points(geo, this.sprayMaterial);
    this.sprayPoints.frustumCulled = false;
    this.sprayPoints.visible = false;
    this.sprayPoints.name = 'Tire_Wet_Spray_Emitter';
    this.scene.add(this.sprayPoints);
  }

  // Only the forward camera sees the windscreen. Draw once during loading
  // so the first sun-facing corner never has to link this program.
  static readonly windshieldLayer = 1;

  warmWindshield(render: () => void): void {
    const visible = this.windshieldQuad.visible;
    this.windshieldQuad.visible = true;
    try {
      render();
    } finally {
      this.windshieldQuad.visible = visible;
    }
  }

  private initWindshieldShader(): void {
    this.windshieldMaterial = new THREE.ShaderMaterial({
      vertexShader: WINDSHIELD_DROPLET_VERTEX_SHADER,
      fragmentShader: WINDSHIELD_DROPLET_FRAGMENT_SHADER,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0.0 },
        uRainIntensity: { value: 0.0 },
        uSnowIntensity: { value: 0.0 },
        uSpeedKmh: { value: 0.0 },
        uCockpitFactor: { value: 1.0 },
        uSunFacing: { value: 0.0 },
        uSunElevation: { value: 0.5 },
        uSunColor: { value: new THREE.Color(0xfffbeb) },
      },
    });

    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.windshieldQuad = new THREE.Mesh(quadGeo, this.windshieldMaterial);
    this.windshieldQuad.layers.set(EnvironmentManager.windshieldLayer);
    this.windshieldQuad.frustumCulled = false;
    this.windshieldQuad.renderOrder = 999;
    this.windshieldQuad.visible = false;
    this.windshieldQuad.name = 'Windshield_Droplet_Shader_Overlay';
    this.scene.add(this.windshieldQuad);
  }

  private syncStateFromSnapshot(snap: WeatherSnapshot): void {
    this.state.weather = snap.mode;
    this.state.activeCondition = snap.activeCondition;
    this.state.nextCondition = snap.nextCondition;
    this.state.forecastEtaSec = snap.forecastEtaSec;
    this.state.rainIntensity = snap.rainIntensity;
    this.state.snowIntensity = snap.snowIntensity;
    this.state.cloudCoverage = snap.cloudCoverage;
    this.state.fogDensity = snap.effectiveFogDensity;
    this.state.windSpeedMs = snap.windSpeedMs;
    this.state.windHeadingRad = snap.windHeadingRad;
    this.state.lightningFlash = snap.lightningFlash;
    this.state.ambientTempC = snap.ambientTempC;
    this.state.trackTempC = snap.trackTempC;
    this.state.timeOfDayHours = this.controller.getTimeOfDay();
    this.state.timeScale = this.controller.getTimeScale();
  }

  public getState(): EnvironmentState {
    return { ...this.state };
  }

  public getLastSnapshot(): WeatherSnapshot | null {
    return this.lastSnapshot;
  }

  public setWeather(weather: WeatherCondition, instant = true): EnvironmentState {
    this.activeSceneOverride = null;
    this.controller.setWeather(weather, instant);
    this.lastSnapshot = this.controller.step(0, this.state.elevationM ?? 330, this.state.ambientTrackWetness ?? 0);
    this.syncStateFromSnapshot(this.lastSnapshot);
    this.applyLightingForState(this.skyDirectionFocus, this.lastSnapshot);
    return this.getState();
  }

  public setWeatherTransition(weather: WeatherCondition): EnvironmentState {
    return this.setWeather(weather, false);
  }

  public cycleWeather(): EnvironmentState {
    const order: WeatherCondition[] = [
      'clear',
      'overcast',
      'light_rain',
      'heavy_rain',
      'storm',
      'fog',
      'snow',
      'dynamic',
    ];
    const idx = order.indexOf(this.state.weather);
    return this.setWeather(order[(idx + 1) % order.length], false);
  }

  public setTimeOfDay(hours: number): EnvironmentState {
    this.activeSceneOverride = null;
    this.controller.setTimeOfDay(hours);
    this.state.timeOfDayHours = this.controller.getTimeOfDay();
    this.lastSnapshot = this.controller.step(0, this.state.elevationM ?? 330, this.state.ambientTrackWetness ?? 0);
    this.syncStateFromSnapshot(this.lastSnapshot);
    this.applyLightingForState(this.skyDirectionFocus, this.lastSnapshot);
    return this.getState();
  }

  public setTimeScale(scale: number): void {
    this.controller.setTimeScale(scale);
    this.state.timeScale = this.controller.getTimeScale();
  }

  public getTimeScale(): number {
    return this.controller.getTimeScale();
  }

  public cycleScenePreset(delta: 1 | -1): { presetName: string; state: EnvironmentState } {
    this.activeScenePresetIndex =
      (this.activeScenePresetIndex + delta + EIFEL_SCENE_PRESETS.length) %
      EIFEL_SCENE_PRESETS.length;
    const preset = EIFEL_SCENE_PRESETS[this.activeScenePresetIndex];
    this.activeSceneOverride = preset;
    this.controller.setTimeOfDay(preset.timeOfDayHours);
    this.controller.setWeather(preset.weather, true);
    this.lastSnapshot = this.controller.step(0, this.state.elevationM ?? 330, this.state.ambientTrackWetness ?? 0);
    this.syncStateFromSnapshot(this.lastSnapshot);
    this.applyLightingForState(this.skyDirectionFocus, this.lastSnapshot);
    this.skyIbl?.update(
      0,
      this.skyDirectionFocus,
      this.sunDirection,
      this.getSolarElevationFactor(),
      this.state.weather,
      this.state.rainIntensity,
      preset.cloudCoverage,
      this.lastSnapshot.snowIntensity,
      this.lastSnapshot.lightningFlash,
      this.moonDirection
    );
    return { presetName: preset.name, state: this.getState() };
  }

  public getActiveScenePresetName(): string {
    return this.activeSceneOverride?.name ?? EIFEL_SCENE_PRESETS[this.activeScenePresetIndex].name;
  }

  public cycleTimePreset(): EnvironmentState {
    const presets = [6.5, 12.0, 19.25, 23.5];
    let closestIdx = 0;
    let bestDiff = 999;
    for (let i = 0; i < presets.length; i++) {
      const diff = Math.abs(this.state.timeOfDayHours - presets[i]);
      if (diff < bestDiff) {
        bestDiff = diff;
        closestIdx = i;
      }
    }
    return this.setTimeOfDay(presets[(closestIdx + 1) % presets.length]);
  }

  public setAutoCycleTime(enabled: boolean): void {
    this.controller.setAutoCycleTime(enabled);
  }

  public setCircuitNightLighting(mode: 'full' | 'partial' | 'none'): void {
    this.circuitNightLighting = mode;
  }

  public setManualHeadlights(enabled: boolean | null): void {
    this.manualHeadlightOverride = enabled;
    if (enabled !== null) {
      this.state.headlightsOn = enabled;
    }
  }

  public getSolarElevationFactor(): number {
    return this.lastSnapshot?.solar.sunElevationSin ?? 0.5;
  }

  public getSunDirection(target = new THREE.Vector3()): THREE.Vector3 {
    return target.copy(this.sunDirection);
  }

  public getShadowLightDirection(target = new THREE.Vector3()): THREE.Vector3 {
    return target.copy(this.shadowLightDirection);
  }

  public getSunColor(target = new THREE.Color()): THREE.Color {
    return target.copy(this.sunColor);
  }

  public getWindshieldUniforms(): Record<string, THREE.IUniform> {
    return this.windshieldMaterial.uniforms;
  }

  public formatWeatherBadge(): string {
    const cur = formatWeatherLabel(this.state.activeCondition ?? this.state.weather);
    if (this.state.weather === 'dynamic' && this.state.nextCondition) {
      return `${cur} → ${formatWeatherLabel(this.state.nextCondition)}`;
    }
    return cur;
  }

  public update(
    dt: number,
    cameraPos: THREE.Vector3,
    carVelocityWorld: THREE.Vector3,
    speedKmh: number,
    isCockpitOrHoodView: boolean,
    ambientTrackWetness: number,
    cameraForward?: THREE.Vector3,
    elevationM?: number,
    carWorldPos?: THREE.Vector3,
    snowCover = 0.0
  ): EnvironmentState {
    const effElev = typeof elevationM === 'number' && Number.isFinite(elevationM) ? elevationM : cameraPos.y;
    this.state.elevationM = effElev;
    this.state.ambientTrackWetness = ambientTrackWetness;
    this.state.snowCover = snowCover;

    this.elapsedShaderTime += dt;
    const snap = this.controller.step(dt, effElev, ambientTrackWetness);
    this.lastSnapshot = snap;
    this.syncStateFromSnapshot(snap);

    const bounds = this.controller.getCircuitElevationBounds();
    updateGlobalWeatherUniforms(
      ambientTrackWetness,
      this.state.grooveWetness ?? ambientTrackWetness,
      snowCover,
      snap.rainIntensity,
      this.elapsedShaderTime,
      bounds.maxElevM,
      snap.ridgeMistStrength
    );

    // 1. Update directional sun/moon progression, elevation fog, lightning & PMREM IBL
    this.applyLightingForState(cameraPos, snap);
    // Subtle hemisphere fill lift in cockpit view keeps dark carbon dashes readable without a global PointLight
    if (isCockpitOrHoodView && snap.solar.sunElevationSin > -0.18) {
      this.hemiLight.intensity = Math.max(this.hemiLight.intensity, 0.24) + 0.08;
    }
    this.skyIbl?.update(
      dt,
      cameraPos,
      this.sunDirection,
      snap.solar.sunElevationSin,
      snap.activeCondition,
      snap.rainIntensity,
      this.activeSceneOverride?.cloudCoverage ?? snap.cloudCoverage,
      snap.snowIntensity,
      snap.lightningFlash,
      this.moonDirection
    );

    // 2. Step wind-coupled 3D rain streaks strictly outside cabin
    if (snap.rainIntensity > 0.01) {
      this.rainSegments.visible = true;
      this.rainMaterial.opacity = 0.14 + 0.22 * snap.rainIntensity;
      this.stepRainParticles(dt, cameraPos, carVelocityWorld, snap);
    } else {
      this.rainSegments.visible = false;
    }

    // 3. Step swirling 3D snowflakes when snowing
    if (snap.snowIntensity > 0.01) {
      this.snowPoints.visible = true;
      this.snowMaterial.opacity = 0.35 + 0.50 * snap.snowIntensity;
      this.stepSnowParticles(dt, cameraPos, carVelocityWorld, snap);
    } else {
      this.snowPoints.visible = false;
    }

    // 4. Rear tire wet-weather spray plumes (chase/exterior views & rear mirror)
    if (carWorldPos && ambientTrackWetness > 0.18 && speedKmh > 45 && !isCockpitOrHoodView) {
      this.sprayPoints.visible = true;
      this.sprayMaterial.opacity = Math.min(0.42, (speedKmh / 240) * ambientTrackWetness * 0.44);
      this.stepSprayPlumes(dt, carWorldPos, carVelocityWorld, ambientTrackWetness, speedKmh);
    } else if (this.sprayPoints.visible) {
      this.sprayPoints.visible = false;
    }

    // 5. Step peripheral windshield droplet / snow shader overlay
    const sunElev = snap.solar.sunElevationSin;
    let sunFacing = 0.0;
    if (cameraForward && cameraForward.lengthSq() > 0.0001) {
      this.camFwdScratch.copy(cameraForward).normalize();
      sunFacing = Math.max(0, this.camFwdScratch.dot(this.sunDirection));
    } else if (carVelocityWorld.lengthSq() > 0.01) {
      this.camFwdScratch.copy(carVelocityWorld).normalize();
      sunFacing = Math.max(0, this.camFwdScratch.dot(this.sunDirection));
    }

    const hasPrecip = snap.rainIntensity > 0.01 || snap.snowIntensity > 0.01;
    const showDryGlare =
      this.graphicsPreset !== 'performance' && sunElev > -0.15 && sunFacing > 0.35;
    const showWindshield = isCockpitOrHoodView && (hasPrecip || showDryGlare);

    this.windshieldQuad.visible = showWindshield;
    this.windshieldMaterial.uniforms.uTime.value = this.elapsedShaderTime;
    this.windshieldMaterial.uniforms.uRainIntensity.value = snap.rainIntensity;
    this.windshieldMaterial.uniforms.uSnowIntensity.value = snap.snowIntensity;
    this.windshieldMaterial.uniforms.uSpeedKmh.value = speedKmh;
    this.windshieldMaterial.uniforms.uCockpitFactor.value = isCockpitOrHoodView ? 1.0 : 0.0;
    this.windshieldMaterial.uniforms.uSunFacing.value = sunFacing;
    this.windshieldMaterial.uniforms.uSunElevation.value = sunElev;
    (this.windshieldMaterial.uniforms.uSunColor.value as THREE.Color).copy(this.sunColor);

    return this.state;
  }

  public setGraphicsPreset(preset: GraphicsQualityPreset): void {
    this.graphicsPreset = preset;
  }

  private applyLightingForState(focusPos: THREE.Vector3, snap?: WeatherSnapshot): void {
    this.skyDirectionFocus.copy(focusPos);
    const activeSnap = snap ?? this.lastSnapshot;
    const solar = activeSnap?.solar;
    const sunElev = solar ? solar.sunElevationSin : 0.5;
    if (solar) {
      this.sunDirection.set(solar.sunDir.x, solar.sunDir.y, solar.sunDir.z).normalize();
      this.moonDirection.set(solar.moonDir.x, solar.moonDir.y, solar.moonDir.z).normalize();
    }

    if (sunElev > -0.18) {
      const shadowSunY = Math.max(0.16, sunElev);
      const horiz = Math.sqrt(Math.max(0.0001, 1 - shadowSunY * shadowSunY));
      const baseH = Math.hypot(this.sunDirection.x, this.sunDirection.z) || 1;
      this.shadowLightDirection
        .set(-(this.sunDirection.x / baseH) * horiz, -shadowSunY, -(this.sunDirection.z / baseH) * horiz)
        .normalize();
    } else {
      const moonY = Math.max(0.38, Math.abs(sunElev) * 0.65);
      const moonHoriz = Math.sqrt(Math.max(0.0001, 1 - moonY * moonY));
      const mH = Math.hypot(this.moonDirection.x, this.moonDirection.z) || 1;
      this.shadowLightDirection
        .set(-(this.moonDirection.x / mH) * moonHoriz, -moonY, -(this.moonDirection.z / mH) * moonHoriz)
        .normalize();
    }

    // Texel-snapped DirectionalLight shadow frustum (zero edge shimmer)
    const cam = this.dirLight.shadow.camera;
    const shadowSpan = Math.abs(cam.right - cam.left) || 110.0;
    const mapSize = this.dirLight.shadow.mapSize.width || 1024;
    const texelSize = shadowSpan / Math.max(1, mapSize);

    const lz = this.shadowLightDirection;
    const worldUpX = Math.abs(lz.y) > 0.95 ? 1 : 0;
    const worldUpY = Math.abs(lz.y) > 0.95 ? 0 : 1;
    let rx = worldUpY * lz.z;
    let ry = -worldUpX * lz.z;
    let rz = worldUpX * lz.y - worldUpY * lz.x;
    const rLen = Math.hypot(rx, ry, rz) || 1.0;
    rx /= rLen; ry /= rLen; rz /= rLen;
    const ux = lz.y * rz - lz.z * ry;
    const uy = lz.z * rx - lz.x * rz;
    const uz = lz.x * ry - lz.y * rx;

    const projR = Math.round((focusPos.x * rx + focusPos.y * ry + focusPos.z * rz) / texelSize) * texelSize;
    const projU = Math.round((focusPos.x * ux + focusPos.y * uy + focusPos.z * uz) / texelSize) * texelSize;
    const projL = focusPos.x * lz.x + focusPos.y * lz.y + focusPos.z * lz.z;
    const snappedX = rx * projR + ux * projU + lz.x * projL;
    const snappedY = ry * projR + uy * projU + lz.y * projL;
    const snappedZ = rz * projR + uz * projU + lz.z * projL;

    const radius = 120.0;
    this.dirLight.position.set(snappedX - lz.x * radius, snappedY - lz.y * radius, snappedZ - lz.z * radius);
    this.dirLight.target.position.set(snappedX, snappedY, snappedZ);
    this.dirLight.target.updateMatrixWorld();

    const overcastDim = this.activeSceneOverride?.overcastDim ?? activeSnap?.overcastDim ?? 0.0;
    const rain = activeSnap?.rainIntensity ?? 0.0;
    const snow = activeSnap?.snowIntensity ?? 0.0;
    const lightning = activeSnap?.lightningFlash ?? 0.0;
    const cloudDimming = 1.0 - Math.max(rain * 0.72, overcastDim * 0.65) * 0.55;

    if (sunElev > 0.22) {
      const dayT = Math.min(1.0, (sunElev - 0.22) / 0.78);
      this.skyColor.setHex(0x88b4dc).lerp(new THREE.Color(0x64748b), Math.max(rain, overcastDim) * 0.65);
      if (snow > 0.05) this.skyColor.lerp(new THREE.Color(0xc2d0df), snow * 0.55);
      this.sunColor.setHex(0xfff2dd).lerp(new THREE.Color(0xcbd5e1), Math.max(rain, overcastDim) * 0.48);
      this.groundColor.setHex(snow > 0.1 ? 0x3a4654 : 0x31312c);

      this.dirLight.intensity = (1.82 + 0.68 * dayT) * cloudDimming + lightning * 2.2;
      this.hemiLight.intensity = (0.17 + 0.10 * dayT + snow * 0.10) * cloudDimming + lightning * 0.9;
    } else if (sunElev > -0.18) {
      const twilightT = (sunElev + 0.18) / 0.4;
      this.skyColor
        .setHex(0x12192b)
        .lerp(new THREE.Color(0xea7a3a), Math.sin(twilightT * Math.PI) * 0.72)
        .lerp(new THREE.Color(0x64748b), twilightT * 0.35);
      this.sunColor.setHex(0xff8c42).lerp(new THREE.Color(0xffe29a), twilightT);
      this.groundColor.setHex(0x06090f);

      this.dirLight.intensity = (1.25 + 0.65 * twilightT) * cloudDimming + lightning * 2.2;
      this.hemiLight.intensity = (0.10 + 0.06 * twilightT) * cloudDimming + lightning * 0.8;
    } else {
      if (this.circuitNightLighting === 'full') {
        this.skyColor.setHex(0x162238);
        this.sunColor.setHex(0xfff1d6);
        this.groundColor.setHex(0x12161e);
        this.dirLight.intensity = 0.62 * (1.0 - rain * 0.14) + lightning * 2.0;
        this.hemiLight.intensity = 0.34 + lightning * 0.6;
      } else if (this.circuitNightLighting === 'partial') {
        this.skyColor.setHex(0x0a1020);
        this.sunColor.setHex(0xa8c5ef);
        this.groundColor.setHex(0x070a10);
        this.dirLight.intensity = 0.24 * (1.0 - rain * 0.16) + lightning * 2.2;
        this.hemiLight.intensity = 0.12 + lightning * 0.7;
      } else {
        this.skyColor.setHex(0x040712);
        this.sunColor.setHex(0x7aa7e8);
        this.groundColor.setHex(0x020308);
        this.dirLight.intensity = 0.14 * (1.0 - rain * 0.18) + lightning * 2.5;
        this.hemiLight.intensity = 0.06 + lightning * 0.8;
      }
    }

    const skyLumReport = evaluateSkyAmbientLuminance(sunElev, activeSnap?.activeCondition ?? 'clear');
    this.fog.color.setHex(skyLumReport.horizonColorHex);
    const fogTintHex = this.activeSceneOverride?.fogTintHex ?? activeSnap?.fogTintHex;
    if (fogTintHex !== undefined) {
      this.fogTintScratch.setHex(fogTintHex);
      const tintAmt = activeSnap?.activeCondition === 'snow' || activeSnap?.activeCondition === 'fog' ? 0.72 : 0.55;
      this.fog.color.lerp(this.fogTintScratch, tintAmt * (sunElev < -0.1 ? 0.35 : 1.0));
    }
    if (lightning > 0.02) {
      this.fog.color.lerp(new THREE.Color(0xcbdfff), lightning * 0.65);
    }

    this.dirLight.color.copy(this.sunColor);
    this.hemiLight.color.copy(this.skyColor);
    this.hemiLight.groundColor.copy(this.groundColor);
    if (this.skyIbl) {
      this.scene.background = null;
    } else {
      this.scene.background = this.skyColor.clone();
    }

    const baseFogDens =
      this.activeSceneOverride?.fogDensity ?? activeSnap?.effectiveFogDensity ?? WEATHER_PROFILES.clear.fogDensity;
    this.fog.density = Math.min(0.0042, baseFogDens + 0.00014 * Math.max(0,sunElev) * (1-rain));

    updateEifelFogUniforms(this.sunDirection, this.sunColor, this.fog.color, sunElev, Math.max(rain, snow * 0.6));

    // Auto-headlight control in dusk, rain, snow, storm, or thick fog
    if (this.manualHeadlightOverride === null) {
      this.state.headlightsOn =
        sunElev < 0.16 || rain >= 0.32 || snow >= 0.25 || this.fog.density >= 0.0014;
    } else {
      this.state.headlightsOn = this.manualHeadlightOverride;
    }
  }

  private stepRainParticles(
    dt: number,
    cameraPos: THREE.Vector3,
    carVelocityWorld: THREE.Vector3,
    snap: WeatherSnapshot
  ): void {
    const fallSpeed = 22.0 + 11.0 * snap.rainIntensity;
    const windX = Math.cos(snap.windHeadingRad) * snap.windSpeedMs;
    const windZ = Math.sin(snap.windHeadingRad) * snap.windSpeedMs;
    const streakScale = 0.034;
    const vx = windX - carVelocityWorld.x * 0.28;
    const vy = -fallSpeed;
    const vz = windZ - carVelocityWorld.z * 0.28;

    const budget = this.graphicsPreset === 'ultra' ? 1 : this.graphicsPreset === 'high' ? .8 : .45;
    const count = Math.ceil(this.rainCount * budget * (.25 + .75 * snap.rainIntensity));
    this.rainSegments.geometry.setDrawRange(0, count * 2);
    for (let i = 0; i < count; i++) {
      const bIdx = i * 3;
      let rx = this.rainBasePositions[bIdx + 0] + windX * dt * 0.45;
      let ry = this.rainBasePositions[bIdx + 1] - fallSpeed * dt;
      let rz = this.rainBasePositions[bIdx + 2] + windZ * dt * 0.45;

      if (ry < -3.0 || rx * rx + rz * rz < 4.6 * 4.6 || rx * rx + rz * rz > 38 * 38) {
        ry = 14.0 + Math.random() * 6.5;
        const [nx, nz] = this.sampleExteriorRainXZ();
        rx = nx;
        rz = nz;
      }

      this.rainBasePositions[bIdx + 0] = rx;
      this.rainBasePositions[bIdx + 1] = ry;
      this.rainBasePositions[bIdx + 2] = rz;

      const wx = cameraPos.x + rx;
      const wy = cameraPos.y + ry;
      const wz = cameraPos.z + rz;

      const pIdx = i * 6;
      this.rainPositions[pIdx + 0] = wx;
      this.rainPositions[pIdx + 1] = wy;
      this.rainPositions[pIdx + 2] = wz;
      this.rainPositions[pIdx + 3] = wx + vx * streakScale;
      this.rainPositions[pIdx + 4] = wy + vy * streakScale;
      this.rainPositions[pIdx + 5] = wz + vz * streakScale;
    }

    const positions = this.rainSegments.geometry.getAttribute('position') as THREE.BufferAttribute;
    positions.clearUpdateRanges();
    positions.addUpdateRange(0, count * 6);
    positions.needsUpdate = true;
  }

  private stepSnowParticles(
    dt: number,
    cameraPos: THREE.Vector3,
    carVelocityWorld: THREE.Vector3,
    snap: WeatherSnapshot
  ): void {
    const fallSpeed = 2.4 + 1.8 * snap.snowIntensity;
    const windX = Math.cos(snap.windHeadingRad) * snap.windSpeedMs * 0.55;
    const windZ = Math.sin(snap.windHeadingRad) * snap.windSpeedMs * 0.55;
    const t = this.elapsedShaderTime;

    const budget = this.graphicsPreset === 'ultra' ? 1 : this.graphicsPreset === 'high' ? .8 : .45;
    const count = Math.ceil(this.snowCount * budget * (.25 + .75 * snap.snowIntensity));
    this.snowPoints.geometry.setDrawRange(0, count * 1);
    for (let i = 0; i < count; i++) {
      const bIdx = i * 3;
      const seed = this.snowSeeds[i];
      const swirlX = Math.sin(t * 1.4 + seed) * 1.25;
      const swirlZ = Math.cos(t * 1.1 + seed * 1.3) * 1.25;

      let rx = this.snowBasePositions[bIdx + 0] + (windX + swirlX - carVelocityWorld.x * 0.22) * dt;
      let ry = this.snowBasePositions[bIdx + 1] - fallSpeed * dt;
      let rz = this.snowBasePositions[bIdx + 2] + (windZ + swirlZ - carVelocityWorld.z * 0.22) * dt;

      if (ry < -3.0 || rx * rx + rz * rz < 4.4 * 4.4 || rx * rx + rz * rz > 40 * 40) {
        ry = 14.0 + Math.random() * 6.5;
        const [nx, nz] = this.sampleExteriorRainXZ();
        rx = nx;
        rz = nz;
      }

      this.snowBasePositions[bIdx + 0] = rx;
      this.snowBasePositions[bIdx + 1] = ry;
      this.snowBasePositions[bIdx + 2] = rz;

      this.snowPositions[bIdx + 0] = cameraPos.x + rx;
      this.snowPositions[bIdx + 1] = cameraPos.y + ry;
      this.snowPositions[bIdx + 2] = cameraPos.z + rz;
    }

    const positions = this.snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    positions.clearUpdateRanges();
    positions.addUpdateRange(0, count * 3);
    positions.needsUpdate = true;
  }

  private stepSprayPlumes(
    dt: number,
    carWorldPos: THREE.Vector3,
    carVelocityWorld: THREE.Vector3,
    wetness: number,
    speedKmh: number
  ): void {
    const speedMag = Math.hypot(carVelocityWorld.x, carVelocityWorld.z);
    const fx = speedMag > 0.5 ? carVelocityWorld.x / speedMag : 0;
    const fz = speedMag > 0.5 ? carVelocityWorld.z / speedMag : -1;
    const rx = -fz;
    const rz = fx;

    const spawnPerFrame = Math.min(6, Math.max(1, Math.floor((speedKmh / 65) * wetness * 2.5)));
    for (let s = 0; s < spawnPerFrame; s++) {
      const idx = this.sprayCursor;
      this.sprayCursor = (this.sprayCursor + 1) % this.sprayCount;
      const side = (idx % 2 === 0 ? -1 : 1) * 0.85;
      const p = idx * 3;
      this.sprayPositions[p + 0] = carWorldPos.x - fx * 2.1 + rx * side + (Math.random() - 0.5) * 0.35;
      this.sprayPositions[p + 1] = carWorldPos.y + 0.25 + Math.random() * 0.2;
      this.sprayPositions[p + 2] = carWorldPos.z - fz * 2.1 + rz * side + (Math.random() - 0.5) * 0.35;
      this.sprayVelocities[p + 0] = (Math.random() - 0.5) * 1.4 - fx * 2.5;
      this.sprayVelocities[p + 1] = 1.6 + Math.random() * 1.4 * wetness;
      this.sprayVelocities[p + 2] = (Math.random() - 0.5) * 1.4 - fz * 2.5;
      this.sprayAges[idx] = 0;
    }

    for (let i = 0; i < this.sprayCount; i++) {
      if (this.sprayAges[i] > 1.2) continue;
      this.sprayAges[i] += dt;
      const p = i * 3;
      this.sprayPositions[p + 0] += this.sprayVelocities[p + 0] * dt;
      this.sprayPositions[p + 1] += this.sprayVelocities[p + 1] * dt;
      this.sprayPositions[p + 2] += this.sprayVelocities[p + 2] * dt;
      this.sprayVelocities[p + 1] *= 0.94;
    }

    (this.sprayPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  public formatTimeOfDay(): string {
    const totalMinutes = Math.floor(this.state.timeOfDayHours * 60) % (24 * 60);
    const hh = Math.floor(totalMinutes / 60);
    const mm = totalMinutes % 60;
    return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
  }
}
