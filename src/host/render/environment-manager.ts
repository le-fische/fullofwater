import { WetParticles } from './wet-particles';
import { roadLighting } from './road-lighting';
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
    fogDensity: WEATHER_PROFILES.fog.fogDensity,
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

  uniform float uGlassFlow;
  vec3 dropletLayer(vec2 uv, float rate, float scale) {
    // Keep beads attached to glass. Integrate airflow so accelerating never
    // multiplies the entire elapsed time by the new speed.
    vec2 grid = uv * vec2(1.8,1.0) * scale;
    grid.y += hash21(vec2(floor(grid.x),scale));
    vec2 id = floor(grid);
    float n = hash21(id);
    float phase = fract(n + uGlassFlow * rate * (.38 + .7*n));
    float life = smoothstep(0.,.13,phase)*(1.-smoothstep(.82,1.,phase));
    float fast = smoothstep(40.,200.,uSpeedKmh);
    float radius = mix(.035,.124,pow(hash21(id+13.2),1.6));
    float slide = smoothstep(.1,.9,phase)-.5;
    vec2 center = vec2((hash21(id+8.7)-.5)*.62 + slide*(uv.x-.5)*.17,slide*.54);
    vec2 q = (fract(grid)-.5-center)/radius;
    q.y /= 1.+.65*fast;
    float d = length(q);
    float bead = 1.-smoothstep(.68,1.,d);
    float tail = (1.-smoothstep(.0,.29,abs(q.x)))*(1.-smoothstep(.6,2.4,abs(q.y)));
    return vec3(q*bead, life*max(bead,.25*fast*tail));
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
      vec3 layer1 = dropletLayer(vUv, 1.15, 16.0);
      vec3 layer2 = dropletLayer(vUv + vec2(0.37, 0.61), 1.55, 28.0);
      vec2 normal = layer1.xy + layer2.xy * 0.7;

      float rawDrop = clamp(layer1.z + layer2.z * 0.75, 0.0, 1.0);
      float maskedDrop = rawDrop * precip * peripheralMask;

      float glint = smoothstep(.08,.66,dot(normal, vec2(-.55,.84)));
      vec3 rainCol = mix(vec3(.075,.11,.15), vec3(.89,.95,1.), glint);
      rainCol *= mix(.35,1.,smoothstep(-.18,.15,uSunElevation));
      vec3 snowCol = vec3(0.88, 0.93, 1.0);
      vec3 dropColor = mix(rainCol, snowCol, clamp(uSnowIntensity * 1.1, 0.0, 1.0));
      float rainAlpha = maskedDrop * (.16 + .34*glint);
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

  public automaticHeadlights = false;
  private manualHeadlightOverride: boolean | null = null;
  private elapsedShaderTime = 0;
  private activeScenePresetIndex = 0;
  private activeSceneOverride: EifelScenePreset | null = null;
  private fogTintScratch = new THREE.Color();
  private softTex: THREE.CanvasTexture | null = null;

  readonly wetParticles: WetParticles;

  // Procedural 3D Snowfall Particle Emitter
  private snowCount = 1800;
  private snowPoints!: THREE.Points;
  private snowPositions!: Float32Array;
  private snowBasePositions!: Float32Array;
  private snowSeeds!: Float32Array;
  private snowMaterial!: THREE.PointsMaterial;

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
    this.wetParticles = new WetParticles(scene);
    this.initSnowEmitter();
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
        uGlassFlow: { value: 0.0 },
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
    snowCover = 0.0,
    tyreWetness = ambientTrackWetness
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

    if (carWorldPos) {
      this.wetParticles.source(-1,carWorldPos,carVelocityWorld,speedKmh,tyreWetness,cameraPos);
    }
    this.wetParticles.update(dt,cameraPos,carVelocityWorld,snap,this.graphicsPreset);

    // 3. Step swirling 3D snowflakes when snowing
    if (snap.snowIntensity > 0.01) {
      this.snowPoints.visible = true;
      this.snowMaterial.opacity = 0.35 + 0.50 * snap.snowIntensity;
      this.stepSnowParticles(dt, cameraPos, carVelocityWorld, snap);
    } else {
      this.snowPoints.visible = false;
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
    sunFacing *= 1 - roadLighting.mist;
    const showDryGlare =
      this.graphicsPreset !== 'performance' && sunElev > -0.15 && sunFacing > 0.35;
    const showWindshield = isCockpitOrHoodView && (hasPrecip || showDryGlare);

    this.windshieldQuad.visible = showWindshield;
    this.windshieldMaterial.uniforms.uTime.value = this.elapsedShaderTime;
    this.windshieldMaterial.uniforms.uGlassFlow.value += dt *
      THREE.MathUtils.lerp(-.46, 2.25, THREE.MathUtils.smoothstep(speedKmh,20,240));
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
    }

    const baseFogDens =
      this.activeSceneOverride?.fogDensity ?? activeSnap?.effectiveFogDensity ?? WEATHER_PROFILES.clear.fogDensity;
    this.fog.density = Math.min(0.014, baseFogDens + 0.00014 * Math.max(0,sunElev) * (1-rain));

    this.state.fogDensity = this.fog.density;
    roadLighting.update(sunElev, this.fog.density, rain, snow,
      this.activeSceneOverride?.cloudCoverage ?? activeSnap?.cloudCoverage ?? 0);
    this.dirLight.intensity *= 1 - .8 * roadLighting.mist;
    if (!this.skyIbl) this.scene.background = this.skyColor.clone().lerp(this.fog.color, roadLighting.mist);

    updateEifelFogUniforms(this.sunDirection, this.sunColor, this.fog.color, sunElev, Math.max(rain, snow * 0.6));

    // Auto-headlight control in dusk, rain, snow, storm, or thick fog
    this.automaticHeadlights = sunElev < .16 || rain >= .32 || snow >= .25 || this.fog.density >= .0014;
    this.state.headlightsOn = this.manualHeadlightOverride ?? this.automaticHeadlights;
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

  public formatTimeOfDay(): string {
    const totalMinutes = Math.floor(this.state.timeOfDayHours * 60) % (24 * 60);
    const hh = Math.floor(totalMinutes / 60);
    const mm = totalMinutes % 60;
    return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
  }
}
