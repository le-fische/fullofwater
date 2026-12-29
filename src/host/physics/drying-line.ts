import { clamp, lerp } from '../../common/math';

export interface WetGripEvaluation {
  effectiveFrictionMultiplier: number;
  localWaterDepth: number; // 0.0 (bone dry) to 1.0 (standing water)
  localSnowCover?: number; // 0.0 (clear) to 1.0 (snow-covered)
  isHydroplaning: boolean;
  hydroplaningFactor: number; // 0.0 (full contact) to 0.70 (severe aquaplaning)
}

/**
 * 2D Dynamic Drying Line & Wet Surface Physics Engine.
 * Maintains a 2D occupancy/moisture grid (longitudinal track distance x lateral offset)
 * where rainfall accumulates water across the track and passing vehicles displace
 * standing water along the racing groove. Also tracks snow cover & melt conversion.
 */
export class TrackDryingLine {
  public readonly numLongBins: number;
  public readonly numLatBins: number;
  public readonly maxLateralM: number = 6.0; // -6.0m to +6.0m across road ribbon
  private totalLengthM: number;
  private grid: Float32Array;
  private snowGrid: Float32Array;
  private baseWetness = 0.0;
  private baseSnowCover = 0.0;
  private rainIntensity = 0.0;
  private snowIntensity = 0.0;

  constructor(totalLengthM = 20710, numLongBins = 512, numLatBins = 15) {
    this.totalLengthM = Math.max(100, totalLengthM);
    this.numLongBins = numLongBins;
    this.numLatBins = numLatBins;
    this.grid = new Float32Array(numLongBins * numLatBins);
    this.snowGrid = new Float32Array(numLongBins * numLatBins);
  }

  public setRainIntensity(rainIntensity: number): void {
    this.rainIntensity = clamp(rainIntensity, 0.0, 1.0);
    if (this.rainIntensity > 0.01 && this.baseWetness < 0.25) {
      // Seed initial moisture film when rain starts
      this.fillUniformWetness(0.35 * this.rainIntensity);
    }
  }

  public setSnowIntensity(snowIntensity: number): void {
    this.snowIntensity = clamp(snowIntensity, 0.0, 1.0);
  }

  public getAmbientWetness(): number {
    return this.baseWetness;
  }

  public getBaseSnowCover(): number {
    return this.baseSnowCover;
  }

  public fillUniformSnow(snowCover: number): void {
    const s = clamp(snowCover, 0.0, 1.0);
    this.baseSnowCover = s;
    this.snowGrid.fill(s);
  }

  public step(dt: number): void {
    this.stepEnvironment(dt, this.rainIntensity);
  }

  /**
   * Full physical weather evolution: rainfall accumulation, snowfall accumulation,
   * snow-to-water melt when trackTempC > 1.5°C, and solar/wind evaporation.
   */
  public stepWeather(
    dt: number,
    rainIntensity: number,
    snowIntensity: number,
    _ambientTempC: number,
    trackTempC: number,
    windSpeedMs: number,
    sunElevationSin: number
  ): void {
    if (dt <= 0) return;
    this.rainIntensity = clamp(rainIntensity, 0.0, 1.0);
    this.snowIntensity = clamp(snowIntensity, 0.0, 1.0);

    // Physical evaporation boosted by solar heat, wind, and warm asphalt
    const tempScale = clamp((trackTempC + 2) / 36, 0.05, 1.8);
    const sunBoost = 1.0 + Math.max(0, sunElevationSin) * 1.4;
    const windBoost = 1.0 + Math.max(0, windSpeedMs) * 0.08;
    const evapRate = 0.0028 * tempScale * sunBoost * windBoost * (1.0 - this.rainIntensity * 0.68);

    const meltRate = trackTempC > 1.5 ? clamp((trackTempC - 1.5) * 0.0022, 0, 0.025) : 0;
    const snowAccum = this.snowIntensity * 0.016;
    const rainAccum = this.rainIntensity * 0.032;

    const snowDelta = (snowAccum - meltRate) * dt;
    const waterDelta = (rainAccum - evapRate + (this.baseSnowCover > 0.001 ? meltRate * 0.85 : 0)) * dt;

    if (Math.abs(snowDelta) > 1e-6) {
      for (let i = 0; i < this.snowGrid.length; i++) {
        this.snowGrid[i] = clamp(this.snowGrid[i] + snowDelta, 0.0, 1.0);
      }
      this.baseSnowCover = clamp(this.baseSnowCover + snowDelta, 0.0, 1.0);
    }

    if (Math.abs(waterDelta) > 1e-6) {
      for (let i = 0; i < this.grid.length; i++) {
        this.grid[i] = clamp(this.grid[i] + waterDelta, 0.0, 1.0);
      }
      this.baseWetness = clamp(this.baseWetness + waterDelta, 0.0, 1.0);
    }
  }

  public setTotalLength(totalLengthM: number): void {
    this.totalLengthM = Math.max(100, totalLengthM);
    this.fillUniformWetness(this.baseWetness);
  }

  /**
   * Initializes or resets the entire 2D track surface to a uniform wetness level [0..1].
   */
  public fillUniformWetness(wetness: number): void {
    const w = clamp(wetness, 0.0, 1.0);
    this.baseWetness = w;
    this.grid.fill(w);
  }

  public getBaseWetness(): number {
    return this.baseWetness;
  }

  /**
   * Steps ambient rainfall accumulation and natural evaporation across all 2D grid cells.
   */
  public stepEnvironment(dt: number, rainIntensity: number, evaporationRate = 0.004): void {
    const netRate = rainIntensity * 0.035 - evaporationRate * (1.0 - rainIntensity * 0.7);
    if (Math.abs(netRate) < 1e-6) return;

    const delta = netRate * dt;
    for (let i = 0; i < this.grid.length; i++) {
      this.grid[i] = clamp(this.grid[i] + delta, 0.0, 1.0);
    }
    this.baseWetness = clamp(this.baseWetness + delta, 0.0, 1.0);
  }

  private getLongBin(distanceM: number): number {
    const wrapped = ((distanceM % this.totalLengthM) + this.totalLengthM) % this.totalLengthM;
    const idx = Math.floor((wrapped / this.totalLengthM) * this.numLongBins);
    return clamp(idx, 0, this.numLongBins - 1);
  }

  private getLatBin(lateralOffsetM: number): number {
    const norm = (lateralOffsetM + this.maxLateralM) / (2 * this.maxLateralM);
    const idx = Math.floor(norm * this.numLatBins);
    return clamp(idx, 0, this.numLatBins - 1);
  }

  /**
   * Displaces standing water at a vehicle's wheel or axle track position,
   * carving a drying racing groove along the active trajectory.
   */
  public clearWaterAlongGroove(
    distanceM: number,
    lateralOffsetM: number,
    speedKmh: number,
    dryingStrength = 0.08
  ): void {
    if (Math.abs(speedKmh) < 5.0) return;

    const longIdx = this.getLongBin(distanceM);
    const leftWheelLat = lateralOffsetM - 0.85;
    const rightWheelLat = lateralOffsetM + 0.85;

    const speedFactor = clamp(Math.abs(speedKmh) / 140.0, 0.15, 1.5);
    const removal = dryingStrength * speedFactor;

    for (const wheelLat of [leftWheelLat, rightWheelLat, lateralOffsetM]) {
      const latIdx = this.getLatBin(wheelLat);
      const centerWeight = wheelLat === lateralOffsetM ? 0.55 : 1.0;

      // Clear primary cell and partial adjacent lateral cells
      for (let dLat = -1; dLat <= 1; dLat++) {
        const lBin = clamp(latIdx + dLat, 0, this.numLatBins - 1);
        const falloff = dLat === 0 ? 1.0 : 0.45;
        const cellIdx = longIdx * this.numLatBins + lBin;
        this.grid[cellIdx] = Math.max(0.0, this.grid[cellIdx] - removal * centerWeight * falloff);
        this.snowGrid[cellIdx] = Math.max(0.0, this.snowGrid[cellIdx] - removal * 0.55 * centerWeight * falloff);
      }
    }
  }

  /**
   * Queries standing water depth [0..1] at a specific (distanceM, lateralOffsetM) coordinate.
   */
  public getWaterDepthAt(distanceM: number, lateralOffsetM: number): number {
    // Off-track beyond road ribbon retains full ambient wetness
    if (Math.abs(lateralOffsetM) > this.maxLateralM) {
      return this.baseWetness;
    }

    const wrapped = ((distanceM % this.totalLengthM) + this.totalLengthM) % this.totalLengthM;
    const fLong = (wrapped / this.totalLengthM) * this.numLongBins;
    const i0 = Math.floor(fLong) % this.numLongBins;
    const i1 = (i0 + 1) % this.numLongBins;
    const tLong = fLong - Math.floor(fLong);

    const normLat = clamp((lateralOffsetM + this.maxLateralM) / (2 * this.maxLateralM), 0, 0.9999);
    const fLat = normLat * (this.numLatBins - 1);
    const j0 = Math.floor(fLat);
    const j1 = Math.min(this.numLatBins - 1, j0 + 1);
    const tLat = fLat - j0;

    const w00 = this.grid[i0 * this.numLatBins + j0];
    const w10 = this.grid[i1 * this.numLatBins + j0];
    const w01 = this.grid[i0 * this.numLatBins + j1];
    const w11 = this.grid[i1 * this.numLatBins + j1];

    const w0 = lerp(w00, w10, tLong);
    const w1 = lerp(w01, w11, tLong);
    return clamp(lerp(w0, w1, tLat), 0.0, 1.0);
  }

  public getSnowCoverAt(distanceM: number, lateralOffsetM: number): number {
    if (Math.abs(lateralOffsetM) > this.maxLateralM) {
      return this.baseSnowCover;
    }
    const longIdx = this.getLongBin(distanceM);
    const latIdx = this.getLatBin(lateralOffsetM);
    return this.snowGrid[longIdx * this.numLatBins + latIdx];
  }

  public getVisualSurfaceSummary(): {
    ambientWetness: number;
    grooveWetness: number;
    offlineWetness: number;
    snowCover: number;
  } {
    const g = this.getGrooveVsOfflineSummary();
    return {
      ambientWetness: this.baseWetness,
      grooveWetness: g.grooveWetness,
      offlineWetness: g.offlineWetness,
      snowCover: this.baseSnowCover,
    };
  }

  /**
   * Computes the average wetness along the center racing groove vs off-line edges.
   */
  public getGrooveVsOfflineSummary(): { grooveWetness: number; offlineWetness: number } {
    const centerBin = Math.floor(this.numLatBins / 2);
    const edgeBin = 1;
    let grooveSum = 0;
    let edgeSum = 0;

    for (let i = 0; i < this.numLongBins; i++) {
      grooveSum += this.grid[i * this.numLatBins + centerBin];
      edgeSum += this.grid[i * this.numLatBins + edgeBin];
    }

    return {
      grooveWetness: grooveSum / this.numLongBins,
      offlineWetness: edgeSum / this.numLongBins,
    };
  }

  /**
   * Evaluates effective surface friction multiplier including:
   * - 40% wet surface friction reduction (mu_wet = mu_dry * (1 - 0.40 * waterDepth))
   * - Slick-tire hydroplaning above 145 km/h in standing water (waterDepth > 0.25)
   * - Wet treaded tire water evacuation advantage
   */
  public evaluateWetGrip(
    baseDryFriction: number,
    distanceM: number,
    lateralOffsetM: number,
    speedKmh: number,
    tireCompound: 'slick_soft' | 'slick_medium' | 'slick_hard' | 'intermediate' | 'wet' = 'slick_medium'
  ): WetGripEvaluation {
    const waterDepth = this.getWaterDepthAt(distanceM, lateralOffsetM);
    const snowCover = this.getSnowCoverAt(distanceM, lateralOffsetM);

    if (waterDepth <= 0.001 && snowCover <= 0.001) {
      // Bone-dry surface: grooved rain/inter tires have slightly softer/squirmier blocks on dry tarmac
      const dryCompoundScale = tireCompound === 'wet' ? 0.88 : tireCompound === 'intermediate' ? 0.94 : 1.0;
      return {
        effectiveFrictionMultiplier: baseDryFriction * dryCompoundScale,
        localWaterDepth: 0.0,
        localSnowCover: 0.0,
        isHydroplaning: false,
        hydroplaningFactor: 0.0,
      };
    }

    // Authoritative wet/snow surface grip model (no double compound penalty when dryingLine is active)
    const snowPenalty = 1.0 - 0.52 * snowCover;
    const absSpeed = Math.abs(speedKmh);
    let hydroplaningFactor = 0.0;
    let isHydroplaning = false;
    let effectiveWetFactor = 1.0;

    if (tireCompound === 'wet') {
      // Deep monsoon grooved rain tires evacuate heavy standing water with ZERO aquaplaning
      // and deliver 0.84-0.88 grip even on drenched tracks (>2.1x slick grip in heavy rain!)
      effectiveWetFactor = lerp(0.88, 0.84, waterDepth);
      if (snowCover > 0.01) {
        effectiveWetFactor *= 1.0 + 0.45 * Math.min(1, snowCover * 2.5);
      }
    } else if (tireCompound === 'intermediate') {
      // Intermediates peak in damp/light rain (0.85-0.90), tapering to 0.68 in deep standing water
      if (waterDepth <= 0.58) {
        effectiveWetFactor = lerp(0.92, 0.85, clamp(waterDepth / 0.58, 0, 1));
      } else {
        effectiveWetFactor = lerp(0.85, 0.68, clamp((waterDepth - 0.58) / 0.42, 0, 1));
      }
      if (waterDepth > 0.62 && absSpeed > 170.0) {
        const waterExcess = (waterDepth - 0.62) / 0.38;
        const speedExcess = clamp((absSpeed - 170.0) / 85.0, 0.0, 1.0);
        hydroplaningFactor = clamp(waterExcess * speedExcess * 0.28, 0.0, 0.28);
        isHydroplaning = hydroplaningFactor > 0.08;
      }
      if (snowCover > 0.01) {
        effectiveWetFactor *= 1.0 + 0.32 * Math.min(1, snowCover * 2.5);
      }
    } else {
      // Slicks lose severe mechanical grip in rain (1.0 -> 0.38 drenched) AND hydroplane above 105 km/h
      effectiveWetFactor = 1.0 - 0.62 * waterDepth;
      if (snowCover > 0.01) {
        // Immediate slick loss on cold snow/slush film
        effectiveWetFactor *= lerp(1.0, 0.72, clamp(snowCover / 0.12, 0, 1));
      }
      if (waterDepth > 0.22 && absSpeed > 105.0) {
        const waterExcess = (waterDepth - 0.22) / 0.78;
        const speedExcess = clamp((absSpeed - 105.0) / 95.0, 0.0, 1.0);
        hydroplaningFactor = clamp(waterExcess * speedExcess * 0.72, 0.0, 0.72);
        isHydroplaning = hydroplaningFactor > 0.08;
      }
    }

    const effectiveFrictionMultiplier =
      baseDryFriction * effectiveWetFactor * snowPenalty * (1.0 - hydroplaningFactor);

    return {
      effectiveFrictionMultiplier: Math.max(0.12, effectiveFrictionMultiplier),
      localWaterDepth: waterDepth,
      localSnowCover: snowCover,
      isHydroplaning,
      hydroplaningFactor,
    };
  }
}
