import * as THREE from 'three';
import { EnvironmentState, WeatherCondition } from '../../common/types';
import { SkyIblManager, evaluateSkyAmbientLuminance } from './sky-ibl';
import { updateEifelFogUniforms } from './atmospheric-fog';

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
    weather: 'clear',
    fogDensity: 0.00050,
    cloudCoverage: 0.52,
    fogTintHex: 0x8b4c6f,
  },
  {
    id: 'storm_dusk',
    name: 'Stormy Rain Dusk',
    timeOfDayHours: 18.8,
    weather: 'drizzle',
    fogDensity: 0.00095,
    cloudCoverage: 0.85,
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
    fogDensity: 0.0011,
    cloudCoverage: 0.90,
  },
  {
    id: 'clear_day',
    name: 'Clear Alpine Day',
    timeOfDayHours: 12.0,
    weather: 'clear',
    fogDensity: 0.00028,
    cloudCoverage: 0.35,
  },
  {
    id: 'crisp_overcast',
    name: 'Crisp Overcast',
    timeOfDayHours: 13.5,
    weather: 'clear',
    fogDensity: 0.00068,
    cloudCoverage: 0.82,
    overcastDim: 0.35,
  },
  {
    id: 'highland_fog',
    name: 'Eifel Highland Fog',
    timeOfDayHours: 8.25,
    weather: 'clear',
    fogDensity: 0.0019,
    cloudCoverage: 0.78,
    overcastDim: 0.28,
    fogTintHex: 0x6f8fa0,
  },
];

/**
 * Custom GLSL vertex & fragment shaders for the Windshield Droplet Distortion & Wiper Sweep effect.
 */
const WINDSHIELD_DROPLET_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const WINDSHIELD_DROPLET_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uRainIntensity;
  uniform float uSpeedKmh;
  uniform float uWiperAngle;
  uniform float uCockpitFactor;
  uniform float uSunFacing;
  uniform float uSunElevation;
  uniform vec3 uSunColor;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  // Procedural raindrop layer with sliding trails
  vec3 dropletLayer(vec2 uv, float t, float scale) {
    vec2 aspect = vec2(2.0, 1.0);
    vec2 gridUv = uv * scale * aspect;
    // Airflow pushes droplets upward at high speed, gravity pulls downward at low speed
    float verticalFlow = mix(1.2, -1.8, clamp(uSpeedKmh / 220.0, 0.0, 1.0));
    gridUv.y += t * verticalFlow;

    vec2 id = floor(gridUv);
    vec2 localUv = fract(gridUv) - 0.5;

    float n = hash21(id);
    t += n * 6.283185;

    float dropX = (n - 0.5) * 0.65;
    float wiggle = sin(t + sin(t + sin(t) * 0.5)) * 0.15;
    dropX += wiggle * (0.5 - abs(dropX));

    float dropY = -sin(t * 0.85) * 0.35;
    vec2 dropPos = vec2(dropX, dropY);
    vec2 delta = (localUv - dropPos) / aspect;
    float d = length(delta);

    float mainDrop = smoothstep(0.18, 0.02, d);

    // Micro bead trail
    vec2 trailDelta = (localUv - vec2(dropX, t * 0.15)) / aspect;
    trailDelta.y = (fract(trailDelta.y * 4.0) - 0.5) / 4.0;
    float trailDrop = smoothstep(0.09, 0.01, length(trailDelta)) *
                      smoothstep(-0.05, 0.35, localUv.y - dropPos.y) *
                      smoothstep(0.45, dropPos.y, localUv.y);

    float combined = max(mainDrop, trailDrop * 0.75);
    vec2 normalOffset = delta * combined * 6.0;
    return vec3(normalOffset, combined);
  }

  void main() {
    if (uCockpitFactor <= 0.5) {
      discard;
    }

    // Keep the lower cockpit (steering wheel, dashboard, center console: vUv.y < 0.50)
    // and the central road sightline 100% clear so rain & glare never obscure driving visibility
    if (vUv.y < 0.50) {
      discard;
    }
    vec2 sightCenter = vec2(0.5, 0.66);
    float distFromSight = length((vUv - sightCenter) * vec2(1.1, 1.6));
    float peripheralMask = smoothstep(0.32, 0.68, distFromSight);

    vec3 outColor = vec3(0.0);
    float outAlpha = 0.0;

    // Wet-weather droplet streaks (peripheral only)
    if (uRainIntensity > 0.01 && peripheralMask > 0.01) {
      vec3 layer1 = dropletLayer(vUv, uTime * 1.15, 14.0);
      vec3 layer2 = dropletLayer(vUv + vec2(0.37, 0.61), uTime * 1.55, 22.0);
      vec2 normal = layer1.xy + layer2.xy * 0.7;
      float mask = clamp(layer1.z + layer2.z * 0.75, 0.0, 1.0) * uRainIntensity * peripheralMask;

      float fresnel = clamp(length(normal) * 1.6, 0.0, 1.0);
      vec3 dropColor = mix(vec3(0.76, 0.86, 0.96), vec3(0.95, 0.98, 1.0), fresnel);
      float rainAlpha = clamp(mask * 0.12, 0.0, 0.14);
      outColor += dropColor * rainAlpha;
      outAlpha += rainAlpha;
    }

    // Dry-weather windshield upper-edge sky sheen & sunlit micro-dust speckles
    if (uSunElevation > -0.15) {
      float dryFactor = 1.0 - clamp(uRainIntensity, 0.0, 1.0) * 0.55;
      float facing = clamp(uSunFacing, 0.0, 1.0);
      float dayGate = smoothstep(-0.15, 0.10, uSunElevation);

      // Subtle upper-edge sky specular sheen strictly above vUv.y = 0.76
      float upperBand = smoothstep(0.76, 0.99, vUv.y);
      float horizCurve = 1.0 - 0.35 * abs(vUv.x - 0.5) * 2.0;
      float sheenAlpha = upperBand * horizCurve * mix(0.35, 1.0, facing * facing) * dayGate * dryFactor * 0.11;
      vec3 sheenTint = mix(vec3(0.75, 0.85, 0.98), uSunColor, facing * 0.65);

      // Faint backlit micro-dust pinpricks in peripheral glass when facing low sun
      float lowSunGlare = pow(facing, 3.0) * smoothstep(-0.12, 0.08, uSunElevation) * (1.0 - smoothstep(0.28, 0.68, uSunElevation));
      float dustA = step(0.986, hash21(floor(vUv * vec2(190.0, 110.0))));
      float dustB = step(0.990, hash21(floor(vUv * vec2(320.0, 185.0)) + 17.3));
      float dustMask = (dustA * 0.65 + dustB * 0.9) * peripheralMask * smoothstep(0.54, 0.88, vUv.y);
      float dustAlpha = dustMask * lowSunGlare * dryFactor * 0.14;

      float glareAlpha = clamp(sheenAlpha + dustAlpha, 0.0, 0.16);
      vec3 glareColor = sheenTint * sheenAlpha + (uSunColor * 1.15) * dustAlpha;
      outColor += glareColor;
      outAlpha += glareAlpha;
    }

    if (outAlpha <= 0.002) {
      discard;
    }

    gl_FragColor = vec4(outColor / max(outAlpha, 0.0001), clamp(outAlpha, 0.0, 0.22));
  }
`;

/**
 * Phase 3.3 Dynamic Environment & Weather Manager:
 * - Modular day/night lighting cycle via directional sun progression
 * - Working vehicle headlight integration & automatic dusk/rain trigger
 * - Procedural 3D rain particle emitter around the active camera
 * - Windshield droplet distortion & animated wiper shader overlay
 */
export class EnvironmentManager {
  private scene: THREE.Scene;
  private dirLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private fog: THREE.FogExp2;
  private circuitNightLighting: 'full' | 'partial' | 'none' = 'none';

  private state: EnvironmentState = {
    timeOfDayHours: 14.0,     // 14:00 afternoon start
    timeScale: 60.0,          // 1 real second = 1 game minute when cycling
    weather: 'clear',
    rainIntensity: 0.0,
    ambientTrackWetness: 0.0,
    headlightsOn: false,
  };

  private autoCycleTime = false;
  private manualHeadlightOverride: boolean | null = null;
  private elapsedShaderTime = 0;
  private activeScenePresetIndex = 0;
  private activeSceneOverride: EifelScenePreset | null = null;
  private fogTintScratch = new THREE.Color();

  // Procedural 3D Rain Particle Emitter (LineSegments around camera)
  private rainCount = 1600;
  private rainSegments!: THREE.LineSegments;
  private rainPositions!: Float32Array;
  private rainBasePositions!: Float32Array;
  private rainMaterial!: THREE.LineBasicMaterial;

  // Windshield Droplet Shader Overlay
  private windshieldQuad!: THREE.Mesh;
  private windshieldMaterial!: THREE.ShaderMaterial;

  // Color reusable scratchpad
  private skyColor = new THREE.Color();
  private sunColor = new THREE.Color();
  private groundColor = new THREE.Color();
  private sunDirection = new THREE.Vector3(0.5, 0.8, 0.3).normalize();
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

    this.initRainEmitter();
    this.initWindshieldShader();
    this.applyLightingForState(new THREE.Vector3(0, 0, 0));
    this.skyIbl?.update(
      0,
      new THREE.Vector3(0, 0, 0),
      this.sunDirection,
      this.getSolarElevationFactor(),
      this.state.weather,
      this.state.rainIntensity
    );
  }

  public setSkyIbl(skyIbl: SkyIblManager | null): void {
    this.skyIbl = skyIbl;
    this.applyLightingForState(new THREE.Vector3(0, 0, 0));
  }

  private sampleExteriorRainXZ(): [number, number] {
    // Spawn strictly OUTSIDE the vehicle cabin (annulus radius 4.8m to 34.0m)
    // so rain streaks NEVER appear inside the cockpit or in front of the steering wheel.
    const angle = Math.random() * Math.PI * 2.0;
    const radius = 4.8 + Math.random() * 29.2;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  }

  private initRainEmitter(): void {
    // Each raindrop is a 2-vertex line streak (rainCount * 2 * 3 floats)
    this.rainPositions = new Float32Array(this.rainCount * 6);
    this.rainBasePositions = new Float32Array(this.rainCount * 3);

    for (let i = 0; i < this.rainCount; i++) {
      const [x, z] = this.sampleExteriorRainXZ();
      const y = Math.random() * 18.0;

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
    geo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));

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

  private initWindshieldShader(): void {
    this.windshieldMaterial = new THREE.ShaderMaterial({
      vertexShader: WINDSHIELD_DROPLET_VERTEX_SHADER,
      fragmentShader: WINDSHIELD_DROPLET_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0.0 },
        uRainIntensity: { value: 0.0 },
        uSpeedKmh: { value: 0.0 },
        uWiperAngle: { value: 0.0 },
        uCockpitFactor: { value: 1.0 },
        uSunFacing: { value: 0.0 },
        uSunElevation: { value: 0.5 },
        uSunColor: { value: new THREE.Color(0xfffbeb) },
      },
    });

    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.windshieldQuad = new THREE.Mesh(quadGeo, this.windshieldMaterial);
    this.windshieldQuad.frustumCulled = false;
    this.windshieldQuad.renderOrder = 999;
    this.windshieldQuad.visible = false;
    this.windshieldQuad.name = 'Windshield_Droplet_Shader_Overlay';
    this.scene.add(this.windshieldQuad);
  }

  public getState(): EnvironmentState {
    return { ...this.state };
  }

  /**
   * Sets the weather condition ('clear' | 'drizzle' | 'heavy_rain') and updates rain intensity.
   */
  public setWeather(weather: WeatherCondition): EnvironmentState {
    this.activeSceneOverride = null;
    return this.applyWeatherInternal(weather);
  }

  private applyWeatherInternal(weather: WeatherCondition): EnvironmentState {
    this.state.weather = weather;
    if (weather === 'clear') {
      this.state.rainIntensity = 0.0;
    } else if (weather === 'drizzle') {
      this.state.rainIntensity = 0.45;
    } else {
      this.state.rainIntensity = 1.0;
    }
    this.applyLightingForState(this.skyDirectionFocus);
    return this.getState();
  }

  /**
   * Cycles between Clear -> Drizzle -> Heavy Rain.
   */
  public cycleWeather(): EnvironmentState {
    const order: WeatherCondition[] = ['clear', 'drizzle', 'heavy_rain'];
    const idx = order.indexOf(this.state.weather);
    return this.setWeather(order[(idx + 1) % order.length]);
  }

  /**
   * Sets the time of day in hours [0, 24).
   */
  public setTimeOfDay(hours: number): EnvironmentState {
    this.activeSceneOverride = null;
    this.state.timeOfDayHours = ((hours % 24) + 24) % 24;
    this.applyLightingForState(this.skyDirectionFocus);
    return this.getState();
  }

  /**
   * Instantly switches across all 8 Eifel atmospheric presets (Q = -1 prev, E = +1 next) in one frame.
   */
  public cycleScenePreset(delta: 1 | -1): { presetName: string; state: EnvironmentState } {
    this.activeScenePresetIndex =
      (this.activeScenePresetIndex + delta + EIFEL_SCENE_PRESETS.length) %
      EIFEL_SCENE_PRESETS.length;
    const preset = EIFEL_SCENE_PRESETS[this.activeScenePresetIndex];
    this.activeSceneOverride = preset;
    this.state.timeOfDayHours = preset.timeOfDayHours;
    this.applyWeatherInternal(preset.weather);
    this.skyIbl?.update(
      0,
      this.skyDirectionFocus,
      this.sunDirection,
      this.getSolarElevationFactor(),
      this.state.weather,
      this.state.rainIntensity,
      preset.cloudCoverage
    );
    return { presetName: preset.name, state: this.getState() };
  }

  public getActiveScenePresetName(): string {
    return this.activeSceneOverride?.name ?? EIFEL_SCENE_PRESETS[this.activeScenePresetIndex].name;
  }

  /**
   * Cycles through signature endurance time-of-day presets:
   * Afternoon (14:00) -> Golden Sunset (19:15) -> Midnight (23:30) -> Eifel Dawn (06:30)
   */
  public cycleTimePreset(): EnvironmentState {
    const presets = [14.0, 19.25, 23.5, 6.5];
    let closestIdx = 0;
    let bestDiff = 999;
    for (let i = 0; i < presets.length; i++) {
      const diff = Math.abs(this.state.timeOfDayHours - presets[i]);
      if (diff < bestDiff) {
        bestDiff = diff;
        closestIdx = i;
      }
    }
    const nextHours = presets[(closestIdx + 1) % presets.length];
    return this.setTimeOfDay(nextHours);
  }

  public setAutoCycleTime(enabled: boolean): void {
    this.autoCycleTime = enabled;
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

  /**
   * Computes solar elevation sine [-1, 1] for a given hour of day [0, 24)
   * calibrated to an Eifel summer arc (dawn ~06:30, solar noon ~13:00, sunset ~19:15–19:30).
   */
  public getSolarElevationFactor(): number {
    const angle = ((this.state.timeOfDayHours - 6.85) / 12.0) * Math.PI;
    const s = Math.sin(angle);
    return THREE.MathUtils.clamp(s >= 0 ? s * 0.88 + 0.12 : s * 0.96 + 0.12, -1, 1);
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

  /**
   * Steps time of day, directional sun progression, physical sky/IBL, rain emitter, and windshield droplet/glare shader.
   */
  public update(
    dt: number,
    cameraPos: THREE.Vector3,
    carVelocityWorld: THREE.Vector3,
    speedKmh: number,
    isCockpitOrHoodView: boolean,
    ambientTrackWetness: number,
    cameraForward?: THREE.Vector3
  ): EnvironmentState {
    this.state.ambientTrackWetness = ambientTrackWetness;

    if (this.autoCycleTime && dt > 0) {
      this.state.timeOfDayHours =
        (this.state.timeOfDayHours + (dt * this.state.timeScale) / 3600.0) % 24.0;
    }

    this.elapsedShaderTime += dt;

    // 1. Update directional sun progression, sky/fog lighting & cached PMREM IBL
    this.applyLightingForState(cameraPos);
    this.skyIbl?.update(
      dt,
      cameraPos,
      this.sunDirection,
      this.getSolarElevationFactor(),
      this.state.weather,
      this.state.rainIntensity,
      this.activeSceneOverride?.cloudCoverage
    );

    // 2. Step procedural rain particle emitter strictly outside the cabin
    if (this.state.rainIntensity > 0.01) {
      this.rainSegments.visible = true;
      this.rainMaterial.opacity = 0.14 + 0.16 * this.state.rainIntensity;
      this.stepRainParticles(dt, cameraPos, carVelocityWorld);
    } else {
      this.rainSegments.visible = false;
    }

    // 3. Step windshield droplet distortion, wiper sweep & dry sunset specular glare
    const sunElev = this.getSolarElevationFactor();
    let sunFacing = 0.0;
    if (cameraForward && cameraForward.lengthSq() > 0.0001) {
      this.camFwdScratch.copy(cameraForward).normalize();
      sunFacing = Math.max(0, this.camFwdScratch.dot(this.sunDirection));
    } else if (carVelocityWorld.lengthSq() > 0.01) {
      this.camFwdScratch.copy(carVelocityWorld).normalize();
      sunFacing = Math.max(0, this.camFwdScratch.dot(this.sunDirection));
    }

    const showWindshield =
      this.state.rainIntensity > 0.01 || (isCockpitOrHoodView && sunElev > -0.15);

    this.windshieldQuad.visible = showWindshield;
    this.windshieldMaterial.uniforms.uTime.value = this.elapsedShaderTime;
    this.windshieldMaterial.uniforms.uRainIntensity.value = this.state.rainIntensity;
    this.windshieldMaterial.uniforms.uSpeedKmh.value = speedKmh;
    this.windshieldMaterial.uniforms.uCockpitFactor.value = isCockpitOrHoodView ? 1.0 : 0.0;
    this.windshieldMaterial.uniforms.uSunFacing.value = sunFacing;
    this.windshieldMaterial.uniforms.uSunElevation.value = sunElev;
    (this.windshieldMaterial.uniforms.uSunColor.value as THREE.Color).copy(this.sunColor);

    if (this.state.rainIntensity > 0.01) {
      // Wiper sweeps back and forth between -0.72 rad and +0.72 rad
      const wiperFreq = 1.6 + 1.4 * this.state.rainIntensity;
      this.windshieldMaterial.uniforms.uWiperAngle.value =
        Math.sin(this.elapsedShaderTime * wiperFreq) * 0.72;
    } else {
      this.windshieldMaterial.uniforms.uWiperAngle.value = 0.0;
    }

    return this.state;
  }

  private applyLightingForState(focusPos: THREE.Vector3): void {
    this.skyDirectionFocus.copy(focusPos);
    const sunElev = this.getSolarElevationFactor(); // [-1, 1]
    const azimuth = ((this.state.timeOfDayHours - 6.85) / 12.0) * Math.PI;
    const horiz = Math.sqrt(Math.max(0.0001, 1.0 - sunElev * sunElev));

    // True solar direction vector (toward sun) used by Preetham Sky, backlit clouds & windshield glare
    this.sunDirection
      .set(Math.cos(azimuth) * horiz, sunElev, Math.sin(azimuth) * horiz * 0.78)
      .normalize();

    // Shadow-casting light direction (from light toward ground, y < 0)
    if (sunElev > -0.18) {
      const shadowSunY = Math.max(0.16, sunElev);
      const shadowHoriz = Math.sqrt(Math.max(0.0001, 1.0 - shadowSunY * shadowSunY));
      this.shadowLightDirection
        .set(
          -Math.cos(azimuth) * shadowHoriz,
          -shadowSunY,
          -Math.sin(azimuth) * shadowHoriz * 0.78
        )
        .normalize();
    } else {
      // Cool high moonlight arc at night so silhouettes stay crisp without horizontal acne
      const moonY = Math.max(0.38, Math.abs(sunElev) * 0.65);
      const moonHoriz = Math.sqrt(Math.max(0.0001, 1.0 - moonY * moonY));
      this.shadowLightDirection
        .set(
          Math.cos(azimuth) * moonHoriz,
          -moonY,
          Math.sin(azimuth) * moonHoriz * 0.78
        )
        .normalize();
    }

    // Snap DirectionalLight shadow target in the light's orthonormal basis to exact shadow texel increments
    // to eliminate shadow-edge shimmer on roll cage, bodywork, and apex kerbs at high speed.
    const cam = this.dirLight.shadow.camera;
    const shadowSpan = Math.abs(cam.right - cam.left) || 110.0;
    const mapSize = this.dirLight.shadow.mapSize.width || 1024;
    const texelSize = shadowSpan / Math.max(1, mapSize);

    const lz = this.shadowLightDirection;
    const worldUpX = Math.abs(lz.y) > 0.95 ? 1 : 0;
    const worldUpY = Math.abs(lz.y) > 0.95 ? 0 : 1;
    // right = normalize(cross(worldUp, lz))
    let rx = worldUpY * lz.z;
    let ry = -worldUpX * lz.z;
    let rz = worldUpX * lz.y - worldUpY * lz.x;
    const rLen = Math.hypot(rx, ry, rz) || 1.0;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;
    // up = cross(lz, right)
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
    this.dirLight.position.set(
      snappedX - lz.x * radius,
      snappedY - lz.y * radius,
      snappedZ - lz.z * radius
    );
    this.dirLight.target.position.set(snappedX, snappedY, snappedZ);
    this.dirLight.target.updateMatrixWorld();

    const overcastDim = this.activeSceneOverride?.overcastDim ?? 0.0;
    const cloudDimming = 1.0 - Math.max(this.state.rainIntensity, overcastDim) * 0.22;

    if (sunElev > 0.22) {
      // Daylight: crisp sunlight vs tightly controlled ambient fill for deep cockpit & pine contrast
      const dayT = Math.min(1.0, (sunElev - 0.22) / 0.78);
      this.skyColor.setHex(0x88b4dc).lerp(new THREE.Color(0x475569), Math.max(this.state.rainIntensity, overcastDim) * 0.7);
      this.sunColor.setHex(0xfff6e5).lerp(new THREE.Color(0xcbd5e1), Math.max(this.state.rainIntensity, overcastDim) * 0.45);
      this.groundColor.setHex(0x0c1117);

      this.dirLight.intensity = (1.75 + 0.55 * dayT) * cloudDimming;
      this.hemiLight.intensity = (0.14 + 0.08 * dayT) * cloudDimming;
    } else if (sunElev > -0.18) {
      // Golden Hour Dawn / Sunset transition [-0.18, 0.22]
      const twilightT = (sunElev + 0.18) / 0.4; // 0 at night edge, 1 at day edge
      this.skyColor
        .setHex(0x12192b)
        .lerp(new THREE.Color(0xea7a3a), Math.sin(twilightT * Math.PI) * 0.72)
        .lerp(new THREE.Color(0x64748b), twilightT * 0.35);
      this.sunColor.setHex(0xff8c42).lerp(new THREE.Color(0xffe29a), twilightT);
      this.groundColor.setHex(0x06090f);

      this.dirLight.intensity = (1.25 + 0.65 * twilightT) * cloudDimming;
      this.hemiLight.intensity = (0.10 + 0.06 * twilightT) * cloudDimming;
    } else {
      if (this.circuitNightLighting === 'full') {
        // Floodlit FIA Grade 1 night circuit (Bahrain, Lusail, Yas Marina, Daytona)
        this.skyColor.setHex(0x162238);
        this.sunColor.setHex(0xfff1d6);
        this.groundColor.setHex(0x12161e);

        this.dirLight.intensity = 0.62 * (1.0 - this.state.rainIntensity * 0.14);
        this.hemiLight.intensity = 0.34;
      } else if (this.circuitNightLighting === 'partial') {
        this.skyColor.setHex(0x0a1020);
        this.sunColor.setHex(0xa8c5ef);
        this.groundColor.setHex(0x070a10);

        this.dirLight.intensity = 0.24 * (1.0 - this.state.rainIntensity * 0.16);
        this.hemiLight.intensity = 0.12;
      } else {
        // Nighttime endurance conditions: crushed ambient outside headlights and floodlights
        this.skyColor.setHex(0x040712);
        this.sunColor.setHex(0x7aa7e8);
        this.groundColor.setHex(0x020308);

        this.dirLight.intensity = 0.14 * (1.0 - this.state.rainIntensity * 0.18);
        this.hemiLight.intensity = 0.06;
      }
    }

    // Horizon-synced atmospheric fog (eliminates distant treeline pop-in like Driftmas)
    const skyLumReport = evaluateSkyAmbientLuminance(sunElev, this.state.weather);
    this.fog.color.setHex(skyLumReport.horizonColorHex);
    if (this.activeSceneOverride?.fogTintHex !== undefined) {
      this.fogTintScratch.setHex(this.activeSceneOverride.fogTintHex);
      this.fog.color.lerp(this.fogTintScratch, 0.65);
    }

    this.dirLight.color.copy(this.sunColor);
    this.hemiLight.color.copy(this.skyColor);
    this.hemiLight.groundColor.copy(this.groundColor);
    if (this.skyIbl) {
      this.scene.background = null;
    } else {
      this.scene.background = this.skyColor.clone();
    }
    this.fog.density =
      this.activeSceneOverride?.fogDensity ?? (0.00032 + this.state.rainIntensity * 0.00045);

    updateEifelFogUniforms(
      this.sunDirection,
      this.sunColor,
      this.fog.color,
      sunElev,
      this.state.rainIntensity
    );

    // Auto-headlight control unless manually overridden
    if (this.manualHeadlightOverride === null) {
      this.state.headlightsOn = sunElev < 0.16 || this.state.rainIntensity >= 0.4;
    } else {
      this.state.headlightsOn = this.manualHeadlightOverride;
    }
  }

  private stepRainParticles(
    dt: number,
    cameraPos: THREE.Vector3,
    carVelocityWorld: THREE.Vector3
  ): void {
    const fallSpeed = 22.0 + 10.0 * this.state.rainIntensity;
    const streakScale = 0.032;
    const vx = -carVelocityWorld.x * 0.28;
    const vy = -fallSpeed;
    const vz = -carVelocityWorld.z * 0.28;

    for (let i = 0; i < this.rainCount; i++) {
      const bIdx = i * 3;
      let rx = this.rainBasePositions[bIdx + 0];
      let ry = this.rainBasePositions[bIdx + 1] - fallSpeed * dt;
      let rz = this.rainBasePositions[bIdx + 2];

      if (ry < -3.0 || rx * rx + rz * rz < 4.6 * 4.6) {
        ry = 14.0 + Math.random() * 6.0;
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

    const posAttr = this.rainSegments.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
  }

  public formatTimeOfDay(): string {
    const totalMinutes = Math.floor(this.state.timeOfDayHours * 60) % (24 * 60);
    const hh = Math.floor(totalMinutes / 60);
    const mm = totalMinutes % 60;
    return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
  }
}
