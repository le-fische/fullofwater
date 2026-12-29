import type { WeatherCondition } from './types';

export interface WeatherProfileTarget {
  cloudCoverage: number;       // 0..1
  rainIntensity: number;       // 0..1
  snowIntensity: number;       // 0..1
  fogDensity: number;          // Exp2 density
  windSpeedMs: number;         // m/s
  ambientTempSeaLevelC: number;
  humidity: number;            // 0..1
  lightningRate: number;       // avg strikes per minute
  overcastDim: number;         // 0..1 sunlight attenuation
  fogTintHex?: number;
}

export type ActiveWeatherKind =
  | 'clear'
  | 'partly_cloudy'
  | 'overcast'
  | 'drizzle'
  | 'light_rain'
  | 'heavy_rain'
  | 'storm'
  | 'fog'
  | 'snow';

export const WEATHER_PROFILES: Record<ActiveWeatherKind, WeatherProfileTarget> = {
  clear: {
    cloudCoverage: 0.18,
    rainIntensity: 0.0,
    snowIntensity: 0.0,
    fogDensity: 0.00028,
    windSpeedMs: 2.2,
    ambientTempSeaLevelC: 23.0,
    humidity: 0.42,
    lightningRate: 0.0,
    overcastDim: 0.0,
  },
  partly_cloudy: {
    cloudCoverage: 0.48,
    rainIntensity: 0.0,
    snowIntensity: 0.0,
    fogDensity: 0.00038,
    windSpeedMs: 3.8,
    ambientTempSeaLevelC: 19.5,
    humidity: 0.56,
    lightningRate: 0.0,
    overcastDim: 0.16,
  },
  overcast: {
    cloudCoverage: 0.84,
    rainIntensity: 0.0,
    snowIntensity: 0.0,
    fogDensity: 0.00062,
    windSpeedMs: 5.2,
    ambientTempSeaLevelC: 15.5,
    humidity: 0.72,
    lightningRate: 0.0,
    overcastDim: 0.42,
    fogTintHex: 0x7b8998,
  },
  drizzle: {
    cloudCoverage: 0.86,
    rainIntensity: 0.36,
    snowIntensity: 0.0,
    fogDensity: 0.00086,
    windSpeedMs: 5.5,
    ambientTempSeaLevelC: 13.5,
    humidity: 0.86,
    lightningRate: 0.0,
    overcastDim: 0.52,
    fogTintHex: 0x64748b,
  },
  light_rain: {
    cloudCoverage: 0.88,
    rainIntensity: 0.48,
    snowIntensity: 0.0,
    fogDensity: 0.00095,
    windSpeedMs: 6.4,
    ambientTempSeaLevelC: 13.0,
    humidity: 0.88,
    lightningRate: 0.0,
    overcastDim: 0.56,
    fogTintHex: 0x5c6d80,
  },
  heavy_rain: {
    cloudCoverage: 0.94,
    rainIntensity: 0.88,
    snowIntensity: 0.0,
    fogDensity: 0.00128,
    windSpeedMs: 9.8,
    ambientTempSeaLevelC: 11.5,
    humidity: 0.95,
    lightningRate: 0.4,
    overcastDim: 0.72,
    fogTintHex: 0x455568,
  },
  storm: {
    cloudCoverage: 0.99,
    rainIntensity: 1.0,
    snowIntensity: 0.0,
    fogDensity: 0.00158,
    windSpeedMs: 14.5,
    ambientTempSeaLevelC: 10.5,
    humidity: 0.98,
    lightningRate: 5.5,
    overcastDim: 0.84,
    fogTintHex: 0x2c3a4c,
  },
  fog: {
    cloudCoverage: 0.82,
    rainIntensity: 0.0,
    snowIntensity: 0.0,
    fogDensity: 0.0029,
    windSpeedMs: 1.4,
    ambientTempSeaLevelC: 9.5,
    humidity: 0.97,
    lightningRate: 0.0,
    overcastDim: 0.54,
    fogTintHex: 0x7d92a2,
  },
  snow: {
    cloudCoverage: 0.92,
    rainIntensity: 0.0,
    snowIntensity: 0.82,
    fogDensity: 0.00145,
    windSpeedMs: 6.8,
    ambientTempSeaLevelC: 0.8,
    humidity: 0.88,
    lightningRate: 0.0,
    overcastDim: 0.48,
    fogTintHex: 0xbac7d6,
  },
};

export function normalizeWeatherKind(weather: WeatherCondition): ActiveWeatherKind {
  if (weather === 'dry') return 'clear';
  if (weather === 'dynamic') return 'partly_cloudy';
  return weather;
}

export function formatWeatherLabel(weather: WeatherCondition): string {
  switch (weather) {
    case 'clear':
    case 'dry':
      return 'CLEAR';
    case 'partly_cloudy':
      return 'PARTLY CLOUDY';
    case 'overcast':
      return 'OVERCAST';
    case 'drizzle':
      return 'DRIZZLE';
    case 'light_rain':
      return 'LIGHT RAIN';
    case 'heavy_rain':
      return 'HEAVY RAIN';
    case 'storm':
      return 'STORM';
    case 'fog':
      return 'FOG';
    case 'snow':
      return 'SNOW';
    case 'dynamic':
      return 'DYNAMIC';
  }
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface SolarEphemeris {
  sunDir: Vec3Like;
  moonDir: Vec3Like;
  sunElevationSin: number;
  sunAltitudeDeg: number;
  azimuthRad: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Computes physically grounded 24h latitude-aware astronomical sun & moon vectors.
 * In Northern Hemisphere latitudes (e.g. Nürburgring 50.33°N), the midday sun sits South (+Z);
 * in Southern Hemisphere latitudes (e.g. Bathurst -33.45°S), it arcs through the North (-Z).
 */
export function computeSolarPosition(
  timeOfDayHours: number,
  latitudeDeg = 50.33,
  dayOfYear = 172
): SolarEphemeris {
  const hour = ((timeOfDayHours % 24) + 24) % 24;
  const latRad = clamp(latitudeDeg, -70, 70) * DEG_TO_RAD;
  const declRad = 23.44 * Math.sin((2 * Math.PI * (dayOfYear - 81)) / 365) * DEG_TO_RAD;
  const hourAngleRad = (hour - 12.8) * 15.0 * DEG_TO_RAD;

  const sinAlt = clamp(
    Math.sin(latRad) * Math.sin(declRad) +
      Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad),
    -1,
    1
  );
  const cosAlt = Math.sqrt(Math.max(1e-6, 1 - sinAlt * sinAlt));

  // East (+X), North (-Z), South (+Z)
  const east = -Math.cos(declRad) * Math.sin(hourAngleRad);
  const north =
    Math.sin(declRad) * Math.cos(latRad) -
    Math.cos(declRad) * Math.sin(latRad) * Math.cos(hourAngleRad);

  const sunX = east;
  const sunY = sinAlt;
  const sunZ = -north;
  const sunLen = Math.hypot(sunX, sunY, sunZ) || 1;
  const sunDir: Vec3Like = { x: sunX / sunLen, y: sunY / sunLen, z: sunZ / sunLen };

  // Offset moon opposite solar arc with gentle orbital tilt so clear nights have a crisp moon
  const moonX = -sunDir.x * 0.92 + 0.18 * cosAlt;
  const moonY = Math.max(-1, Math.min(1, -sunDir.y * 0.88 + 0.16));
  const moonZ = -sunDir.z * 0.92 - 0.12 * cosAlt;
  const moonLen = Math.hypot(moonX, moonY, moonZ) || 1;
  const moonDir: Vec3Like = { x: moonX / moonLen, y: moonY / moonLen, z: moonZ / moonLen };

  return {
    sunDir,
    moonDir,
    sunElevationSin: sunDir.y,
    sunAltitudeDeg: Math.asin(sunDir.y) * RAD_TO_DEG,
    azimuthRad: Math.atan2(sunDir.x, -sunDir.z),
  };
}

export interface ElevationClimateResult {
  ambientTempC: number;
  trackTempC: number;
  effectiveFogDensity: number;
  valleyFogFactor: number;    // 0 at ridge .. 1 at valley floor
  ridgeMistStrength: number;  // 0..1 when high elevation enters low cloud deck
  effectiveRainIntensity: number;
  effectiveSnowIntensity: number;
}

/**
 * Evaluates elevation-aware microclimate:
 * - Lapse rate: -6.5 °C / 1000m relative to circuit baseline
 * - Track solar heating / clear-night radiative cooling
 * - Valley fog pooling near `circuitMinElevM` (e.g. Breidscheid 337m, Eau Rouge 370m)
 * - Orographic highland ridge cloud mist near `circuitMaxElevM` (e.g. Hohe Acht 627m)
 * - Freezing-level precipitation phase shift (rain -> snow <= 1.5°C)
 */
export function evaluateElevationClimate(
  elevationM: number,
  circuitMinElevM: number,
  circuitMaxElevM: number,
  params: {
    ambientTempSeaLevelC: number;
    cloudCoverage: number;
    fogDensity: number;
    rainIntensity: number;
    snowIntensity: number;
    wetness: number;
  },
  sunElevationSin: number
): ElevationClimateResult {
  const safeMin = Math.min(circuitMinElevM, circuitMaxElevM);
  const safeMax = Math.max(safeMin, circuitMaxElevM);
  const elevSpan = Math.max(10, safeMax - safeMin);
  const normElev = clamp((elevationM - safeMin) / elevSpan, 0, 1);

  // Environmental lapse rate (-6.5°C per 1000m elevation)
  const diurnalTempShift =
    sunElevationSin > 0 ? sunElevationSin * 4.5 * (1 - params.cloudCoverage * 0.55) : -2.6;
  const ambientTempC =
    params.ambientTempSeaLevelC + diurnalTempShift - (elevationM * 6.5) / 1000.0;

  // Track surface heating from sun minus cloud/wetness damping
  const solarWarming =
    Math.max(0, sunElevationSin) *
    16.5 *
    (1 - params.cloudCoverage * 0.72) *
    (1 - clamp(params.wetness, 0, 1) * 0.65);
  const nightCooling = sunElevationSin < -0.05 ? -1.5 * (1 - params.cloudCoverage * 0.6) : 0;
  const trackTempC = ambientTempC + solarWarming + nightCooling;

  // Valley fog pooling boosts local fog density up to 1.85x at the valley floor
  const valleyFogFactor = 1.0 - normElev;
  const effectiveFogDensity = params.fogDensity * (1.0 + valleyFogFactor * 0.85);

  // Highland ridge enters low cloud deck when cloud cover is high or fog is dense
  const cloudMistTrigger = clamp((params.cloudCoverage - 0.70) / 0.30, 0, 1);
  const fogMistTrigger = clamp((params.fogDensity - 0.0008) / 0.0018, 0, 1);
  const ridgeMistStrength = normElev * Math.max(cloudMistTrigger, fogMistTrigger) * 0.75;

  // Freezing-level rain-to-snow transition at high elevation or cold ambient air
  let effectiveRainIntensity = params.rainIntensity;
  let effectiveSnowIntensity = params.snowIntensity;
  if (ambientTempC <= 1.5 && effectiveRainIntensity > 0.001) {
    const snowFraction = clamp((1.5 - ambientTempC) / 2.5, 0, 1);
    effectiveSnowIntensity = Math.min(1, effectiveSnowIntensity + effectiveRainIntensity * snowFraction);
    effectiveRainIntensity = effectiveRainIntensity * (1 - snowFraction);
  }

  return {
    ambientTempC,
    trackTempC,
    effectiveFogDensity,
    valleyFogFactor,
    ridgeMistStrength,
    effectiveRainIntensity,
    effectiveSnowIntensity,
  };
}

export interface DynamicForecastPhase {
  kind: ActiveWeatherKind;
  durationSec: number;
}

export const DEFAULT_ENDURANCE_FORECAST: readonly DynamicForecastPhase[] = [
  { kind: 'partly_cloudy', durationSec: 45 },
  { kind: 'overcast', durationSec: 30 },
  { kind: 'light_rain', durationSec: 55 },
  { kind: 'heavy_rain', durationSec: 55 },
  { kind: 'light_rain', durationSec: 45 },
  { kind: 'overcast', durationSec: 35 },
  { kind: 'clear', durationSec: 60 },
];

export interface WeatherSnapshot {
  mode: WeatherCondition;
  activeCondition: ActiveWeatherKind;
  nextCondition: ActiveWeatherKind | null;
  forecastEtaSec: number;
  cloudCoverage: number;
  rainIntensity: number;
  snowIntensity: number;
  fogDensity: number;
  windSpeedMs: number;
  windHeadingRad: number;
  humidity: number;
  overcastDim: number;
  ambientTempSeaLevelC: number;
  ambientTempC: number;
  trackTempC: number;
  effectiveFogDensity: number;
  valleyFogFactor: number;
  ridgeMistStrength: number;
  lightningFlash: number;
  evaporationRate: number;
  solar: SolarEphemeris;
  fogTintHex?: number;
}

/**
 * Modular dynamic weather & 24h endurance cycle controller.
 * Smoothly cross-transitions weather parameters, drives deterministic forecast phases,
 * and computes elevation-aware climate & solar ephemeris every frame.
 */
export class DynamicWeatherController {
  private mode: WeatherCondition = 'clear';
  private activeKind: ActiveWeatherKind = 'clear';
  private current: WeatherProfileTarget = { ...WEATHER_PROFILES.clear };
  private target: WeatherProfileTarget = { ...WEATHER_PROFILES.clear };
  private forecast: readonly DynamicForecastPhase[] = DEFAULT_ENDURANCE_FORECAST;
  private forecastPhaseIdx = 0;
  private forecastPhaseElapsed = 0;

  private latitudeDeg = 50.33;
  private dayOfYear = 172;
  private circuitMinElevM = 330;
  private circuitMaxElevM = 627;

  private timeOfDayHours = 14.0;
  private timeScale = 60.0;
  private autoCycleTime = false;

  private windHeadingRad = 0.65;
  private lightningFlash = 0.0;
  private lightningCooldown = 4.0;

  public setCircuitGeo(latitudeDeg: number, minElevM: number, maxElevM: number, dayOfYear = 172): void {
    if (Number.isFinite(latitudeDeg)) this.latitudeDeg = latitudeDeg;
    if (Number.isFinite(minElevM)) this.circuitMinElevM = minElevM;
    if (Number.isFinite(maxElevM)) this.circuitMaxElevM = Math.max(minElevM + 10, maxElevM);
    this.dayOfYear = dayOfYear;
  }

  public getCircuitElevationBounds(): { minElevM: number; maxElevM: number; latitudeDeg: number } {
    return {
      minElevM: this.circuitMinElevM,
      maxElevM: this.circuitMaxElevM,
      latitudeDeg: this.latitudeDeg,
    };
  }

  public setWeather(mode: WeatherCondition, instant = false): void {
    this.mode = mode;
    if (mode === 'dynamic') {
      this.forecastPhaseIdx = 0;
      this.forecastPhaseElapsed = 0;
      this.activeKind = this.forecast[0].kind;
      this.target = { ...WEATHER_PROFILES[this.activeKind] };
      if (instant) {
        this.current = { ...this.target };
      }
      return;
    }

    this.activeKind = normalizeWeatherKind(mode);
    this.target = { ...WEATHER_PROFILES[this.activeKind] };
    if (instant) {
      this.current = { ...this.target };
      this.lightningFlash = 0;
    }
  }

  public getMode(): WeatherCondition {
    return this.mode;
  }

  public setTimeOfDay(hours: number): void {
    this.timeOfDayHours = ((hours % 24) + 24) % 24;
  }

  public getTimeOfDay(): number {
    return this.timeOfDayHours;
  }

  public setTimeScale(scale: number): void {
    this.timeScale = Math.max(0, scale);
    this.autoCycleTime = this.timeScale > 0;
  }

  public getTimeScale(): number {
    return this.timeScale;
  }

  public setAutoCycleTime(enabled: boolean): void {
    this.autoCycleTime = enabled;
  }

  public setForecast(phases: readonly DynamicForecastPhase[]): void {
    if (phases.length > 0) {
      this.forecast = phases;
      this.forecastPhaseIdx = 0;
      this.forecastPhaseElapsed = 0;
    }
  }

  public step(dt: number, currentElevationM = this.circuitMinElevM, wetness = 0): WeatherSnapshot {
    const safeDt = Math.max(0, Math.min(dt, 10));

    if (this.autoCycleTime && safeDt > 0) {
      this.timeOfDayHours = ((this.timeOfDayHours + (safeDt * this.timeScale) / 3600.0) % 24 + 24) % 24;
    }

    let nextKind: ActiveWeatherKind | null = null;
    let forecastEtaSec = 0;

    if (this.mode === 'dynamic' && this.forecast.length > 0) {
      const phase = this.forecast[this.forecastPhaseIdx];
      this.forecastPhaseElapsed += safeDt;
      if (this.forecastPhaseElapsed >= phase.durationSec) {
        this.forecastPhaseElapsed -= phase.durationSec;
        this.forecastPhaseIdx = (this.forecastPhaseIdx + 1) % this.forecast.length;
      }
      const curPhase = this.forecast[this.forecastPhaseIdx];
      const nextPhase = this.forecast[(this.forecastPhaseIdx + 1) % this.forecast.length];
      this.activeKind = curPhase.kind;
      nextKind = nextPhase.kind;
      forecastEtaSec = Math.max(0, curPhase.durationSec - this.forecastPhaseElapsed);

      // Cross-transition smoothly into next forecast phase over the final 20s
      const curProf = WEATHER_PROFILES[curPhase.kind];
      const nxtProf = WEATHER_PROFILES[nextPhase.kind];
      const xfadeWindow = Math.min(20, curPhase.durationSec * 0.45);
      const blendT =
        forecastEtaSec < xfadeWindow ? clamp(1.0 - forecastEtaSec / Math.max(0.01, xfadeWindow), 0, 1) : 0;

      this.target = {
        cloudCoverage: lerp(curProf.cloudCoverage, nxtProf.cloudCoverage, blendT),
        rainIntensity: lerp(curProf.rainIntensity, nxtProf.rainIntensity, blendT),
        snowIntensity: lerp(curProf.snowIntensity, nxtProf.snowIntensity, blendT),
        fogDensity: lerp(curProf.fogDensity, nxtProf.fogDensity, blendT),
        windSpeedMs: lerp(curProf.windSpeedMs, nxtProf.windSpeedMs, blendT),
        ambientTempSeaLevelC: lerp(curProf.ambientTempSeaLevelC, nxtProf.ambientTempSeaLevelC, blendT),
        humidity: lerp(curProf.humidity, nxtProf.humidity, blendT),
        lightningRate: lerp(curProf.lightningRate, nxtProf.lightningRate, blendT),
        overcastDim: lerp(curProf.overcastDim, nxtProf.overcastDim, blendT),
        fogTintHex: blendT > 0.5 ? nxtProf.fogTintHex : curProf.fogTintHex,
      };
    }

    // Smooth exponential approach (~3.5s for manual switch, smooth for forecast)
    const rate = this.mode === 'dynamic' ? 1 - Math.exp(-safeDt * 0.45) : 1 - Math.exp(-safeDt * 0.95);
    this.current.cloudCoverage = lerp(this.current.cloudCoverage, this.target.cloudCoverage, rate);
    this.current.rainIntensity = lerp(this.current.rainIntensity, this.target.rainIntensity, rate);
    this.current.snowIntensity = lerp(this.current.snowIntensity, this.target.snowIntensity, rate);
    this.current.fogDensity = lerp(this.current.fogDensity, this.target.fogDensity, rate);
    this.current.windSpeedMs = lerp(this.current.windSpeedMs, this.target.windSpeedMs, rate);
    this.current.ambientTempSeaLevelC = lerp(
      this.current.ambientTempSeaLevelC,
      this.target.ambientTempSeaLevelC,
      rate
    );
    this.current.humidity = lerp(this.current.humidity, this.target.humidity, rate);
    this.current.lightningRate = lerp(this.current.lightningRate, this.target.lightningRate, rate);
    this.current.overcastDim = lerp(this.current.overcastDim, this.target.overcastDim, rate);
    this.current.fogTintHex = this.target.fogTintHex;

    // Gentle slow wind direction meander
    this.windHeadingRad += safeDt * 0.015;

    // Lightning strike scheduler & flash decay
    this.lightningFlash = Math.max(0, this.lightningFlash - safeDt * 4.2);
    if (this.current.lightningRate > 0.1 && safeDt > 0) {
      this.lightningCooldown -= safeDt;
      if (this.lightningCooldown <= 0) {
        this.lightningFlash = 0.8 + Math.random() * 0.2;
        const avgSec = 60.0 / Math.max(0.1, this.current.lightningRate);
        this.lightningCooldown = avgSec * (0.45 + Math.random() * 1.1);
      }
    }

    const solar = computeSolarPosition(this.timeOfDayHours, this.latitudeDeg, this.dayOfYear);
    const elevClimate = evaluateElevationClimate(
      currentElevationM,
      this.circuitMinElevM,
      this.circuitMaxElevM,
      {
        ambientTempSeaLevelC: this.current.ambientTempSeaLevelC,
        cloudCoverage: this.current.cloudCoverage,
        fogDensity: this.current.fogDensity,
        rainIntensity: this.current.rainIntensity,
        snowIntensity: this.current.snowIntensity,
        wetness,
      },
      solar.sunElevationSin
    );

    // Physical evaporation rate driven by track heat, solar exposure, wind, and dry air
    const tempFactor = clamp((elevClimate.trackTempC + 2) / 36, 0.05, 1.8);
    const sunBoost = 1.0 + Math.max(0, solar.sunElevationSin) * (1 - this.current.cloudCoverage * 0.7) * 1.8;
    const windBoost = 1.0 + this.current.windSpeedMs * 0.09;
    const dryAirBoost = 1.0 + (1.0 - this.current.humidity) * 1.6;
    const evaporationRate = 0.0028 * tempFactor * sunBoost * windBoost * dryAirBoost;

    return {
      mode: this.mode,
      activeCondition: this.activeKind,
      nextCondition: nextKind,
      forecastEtaSec,
      cloudCoverage: this.current.cloudCoverage,
      rainIntensity: elevClimate.effectiveRainIntensity,
      snowIntensity: elevClimate.effectiveSnowIntensity,
      fogDensity: elevClimate.effectiveFogDensity,
      windSpeedMs: this.current.windSpeedMs,
      windHeadingRad: this.windHeadingRad,
      humidity: this.current.humidity,
      overcastDim: this.current.overcastDim,
      ambientTempSeaLevelC: this.current.ambientTempSeaLevelC,
      ambientTempC: elevClimate.ambientTempC,
      trackTempC: elevClimate.trackTempC,
      effectiveFogDensity: elevClimate.effectiveFogDensity,
      valleyFogFactor: elevClimate.valleyFogFactor,
      ridgeMistStrength: elevClimate.ridgeMistStrength,
      lightningFlash: this.lightningFlash,
      evaporationRate,
      solar,
      fogTintHex: this.current.fogTintHex,
    };
  }
}
