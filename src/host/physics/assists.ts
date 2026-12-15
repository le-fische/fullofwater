import { CarProfile } from '../../common/types';
import { clamp, lerp, degToRad, radToDeg } from '../../common/math';

export class DrivingAssists {
  private profile: CarProfile;
  private currentRampedThrottle = 0;
  private currentRampedBrake = 0;
  private currentSteerAngleDeg = 0;

  private isTcActive = false;
  private isAbsActive = false;
  private isEspActive = false;

  // Dynamic setup overrides
  private tcLevel = 6; // 0 (off) to 10 (max)
  private tcCutLevel = 5; // TC2 torque cut severity 0..10
  private absLevel = 8; // 0 (off) to 10 (max)
  private absEnabled = true;
  private steeringRatio = 13.5; // Baseline 13.5
  private espGainOverride: number | null = null;
  private counterSteerOverride: number | null = null;
  private highSpeedLockOverride: number | null = null;

  constructor(profile: CarProfile) {
    this.profile = profile;
    this.absEnabled = profile.assists.abs ?? true;
    this.tcLevel = Math.round((profile.assists.tractionControl ?? 0.65) * 10);
  }

  public setTcLevel(level: number): void {
    this.tcLevel = clamp(Math.round(level), 0, 10);
  }

  public getTcLevel(): number {
    return this.tcLevel;
  }

  public setTcCutLevel(level: number): void {
    this.tcCutLevel = clamp(Math.round(level), 0, 10);
  }

  public setAbsLevel(level: number): void {
    this.absLevel = clamp(Math.round(level), 0, 10);
    this.absEnabled = this.absLevel > 0;
  }

  public setSteeringRatio(ratio: number): void {
    this.steeringRatio = clamp(ratio, 10.0, 18.0);
  }

  public setAbsEnabled(enabled: boolean): void {
    this.absEnabled = enabled;
    if (!enabled) this.absLevel = 0;
    else if (this.absLevel <= 0) this.absLevel = 8;
  }

  public getAbsEnabled(): boolean {
    return this.absEnabled;
  }

  public setEspGain(gain: number): void {
    this.espGainOverride = clamp(gain, 0.0, 1.0);
  }

  public setCounterSteerGain(gain: number): void {
    this.counterSteerOverride = clamp(gain, 0.0, 1.0);
  }

  public setHighSpeedLockFraction(frac: number): void {
    this.highSpeedLockOverride = clamp(frac, 0.20, 0.60);
  }

  /**
   * Process and ramp digital throttle and brake inputs.
   */
  processPedalRamps(dt: number, rawThrottle: number, rawBrake: number): {
    throttle: number;
    brake: number;
  } {
    const { throttleRampS, brakeRampS } = this.profile.assists;

    // Throttle rise (0.18s) vs release (0.06s)
    const throttleRiseRate = 1.0 / Math.max(0.01, throttleRampS);
    const throttleDecayRate = 1.0 / 0.06;

    if (rawThrottle > this.currentRampedThrottle) {
      this.currentRampedThrottle = Math.min(
        rawThrottle,
        this.currentRampedThrottle + throttleRiseRate * dt
      );
    } else {
      this.currentRampedThrottle = Math.max(
        rawThrottle,
        this.currentRampedThrottle - throttleDecayRate * dt
      );
    }

    // Brake rise (0.12s) vs release (0.05s)
    const brakeRiseRate = 1.0 / Math.max(0.01, brakeRampS);
    const brakeDecayRate = 1.0 / 0.05;

    if (rawBrake > this.currentRampedBrake) {
      this.currentRampedBrake = Math.min(
        rawBrake,
        this.currentRampedBrake + brakeRiseRate * dt
      );
    } else {
      this.currentRampedBrake = Math.max(
        rawBrake,
        this.currentRampedBrake - brakeDecayRate * dt
      );
    }

    return {
      throttle: clamp(this.currentRampedThrottle, 0, 1),
      brake: clamp(this.currentRampedBrake, 0, 1),
    };
  }

  /**
   * Front slip angle (deg) where the front tire reaches ~98.5% of its peak lateral force.
   * Steering past this point only scrubs the front tires, so the velocity-referenced
   * steering assist caps the front slip angle here.
   */
  private computeFrontSlipLimitDeg(): number {
    const { B, C, E } = this.profile.tires.front.pacejkaLat;
    const curve = (deg: number) => {
      const x = B * degToRad(deg);
      return Math.sin(C * Math.atan(x - E * (x - Math.atan(x))));
    };
    let peak = 0;
    for (let d = 0.1; d <= 25; d += 0.1) peak = Math.max(peak, curve(d));
    for (let d = 0.1; d <= 25; d += 0.1) {
      if (curve(d) >= 0.985 * peak) return clamp(d, 3.0, 10.0);
    }
    return 7.0;
  }

  private frontSlipLimitDeg: number | null = null;

  public processWheelSteering(normalizedInputSteer: number, speedKmh = 0): number {
    const ratioScale = clamp(13.5 / this.steeringRatio, 0.72, 1.32);
    const maxWheelAngleDeg = this.profile.steering.maxWheelAngleDeg * ratioScale;
    const speedSensitivityStartKmh = this.profile.steering.speedSensitivityStartKmh;
    const highSpeedLockFraction = this.highSpeedLockOverride ?? this.profile.steering.highSpeedLockFraction;

    let speedFactor = 1.0;
    const absSpeed = Math.abs(speedKmh);
    if (absSpeed > speedSensitivityStartKmh) {
      const denom = Math.max(20.0, 250.0 - speedSensitivityStartKmh);
      const t = clamp((absSpeed - speedSensitivityStartKmh) / denom, 0, 1);
      speedFactor = lerp(1.0, highSpeedLockFraction * 0.48, t);
    }

    this.currentSteerAngleDeg = -clamp(normalizedInputSteer, -1.0, 1.0) * maxWheelAngleDeg * speedFactor;
    return degToRad(this.currentSteerAngleDeg);
  }

  /**
   * Calculate speed-sensitive maximum steering lock and slew rate.
   *
   * Above ~35 km/h the steering is referenced to the direction the front axle is actually
   * travelling (velocity-referenced steering, as used by Forza "Normal" steering, Gran Turismo
   * countersteer assistance and Vehicle Physics Pro steering aids):
   * - Released keys align the front wheels with the direction of travel, so a sliding car
   *   automatically gets the right amount of opposite lock instead of staying pointed into the slide.
   * - Driver input becomes a front slip-angle request, capped at the tire's peak slip angle,
   *   so extra lock never just scrubs the fronts while the car crabs sideways.
   *
   * @param chassisSideslipRad Body sideslip angle (kept for API compatibility / telemetry).
   * @param frontAxleVelAngleRad Angle of the front axle velocity in the chassis frame, in the
   *   same sign convention as the returned steer angle. Null disables the velocity reference.
   */
  processSteering(
    dt: number,
    normalizedInputSteer: number,
    speedKmh: number,
    chassisSideslipRad = 0,
    frontAxleVelAngleRad: number | null = null
  ): number {
    void chassisSideslipRad;
    const { maxRateDegPerS, speedSensitivityStartKmh } = this.profile.steering;
    const maxWheelAngleDeg = this.profile.steering.maxWheelAngleDeg * clamp(13.5 / this.steeringRatio, 0.72, 1.32);
    const highSpeedLockFraction = this.highSpeedLockOverride ?? this.profile.steering.highSpeedLockFraction;
    const counterSteerCoeff = this.counterSteerOverride ?? (this.profile.assists.counterSteer ?? 0.30);
    if (this.frontSlipLimitDeg === null) this.frontSlipLimitDeg = this.computeFrontSlipLimitDeg();

    const absSpeed = Math.abs(speedKmh);

    // Compute max allowable steer angle at current speed
    let speedFactor = 1.0;
    if (absSpeed > speedSensitivityStartKmh) {
      const t = clamp((absSpeed - speedSensitivityStartKmh) / (250 - speedSensitivityStartKmh), 0, 1);
      speedFactor = lerp(1.0, highSpeedLockFraction, t);
    }

    // Standardized intuitive steering mapping:
    // normalizedInputSteer > 0 (Key D / Right Arrow / Tilt Right) steers vehicle RIGHT (towards -X in world space)
    // normalizedInputSteer < 0 (Key A / Left Arrow / Tilt Left) steers vehicle LEFT (towards +X in world space)
    const baseTargetAngleDeg = -normalizedInputSteer * maxWheelAngleDeg * speedFactor;

    // Velocity-referenced steering (replaces the old sideslip counter-steer term, which had the
    // wrong sign and steered INTO slides once the keys were released).
    // Strength follows the counter-steer assist setting (default 0.30 => full strength; 0 => off).
    let targetAngleDeg = baseTargetAngleDeg;
    const assistStrength = clamp(counterSteerCoeff / 0.30, 0, 1);
    if (frontAxleVelAngleRad !== null && speedKmh > 0 && assistStrength > 0.01) {
      // Fade in between 35 and 75 km/h so hairpins and pit maneuvers keep plain geometric steering
      const w = clamp((absSpeed - 35.0) / 40.0, 0, 1) * assistStrength;
      if (w > 0) {
        const thetaDeg = clamp(radToDeg(frontAxleVelAngleRad), -maxWheelAngleDeg, maxWheelAngleDeg);
        // At high speeds (>= 140 km/h) taper peak slip request to avoid scrub drag while
        // preserving ~90% front bite on F1 cars for flat-out high-speed sweepers.
        const isF1 =
          (this.profile.class || '').toUpperCase().includes('F1') ||
          (this.profile.class || '').toUpperCase().includes('FORMULA') ||
          Boolean(this.profile.activeAero);
        const highSpeedScrubTaper = lerp(1.0, isF1 ? 0.90 : 0.68, clamp((absSpeed - 140.0) / 100.0, 0, 1));
        const effectiveFrontSlipLimitDeg = this.frontSlipLimitDeg * highSpeedScrubTaper;
        const slipLimitDeg = lerp(maxWheelAngleDeg * 2.0, effectiveFrontSlipLimitDeg, w);
        const desiredDeg = w * thetaDeg + baseTargetAngleDeg;
        const slipReqDeg = clamp(desiredDeg - thetaDeg, -slipLimitDeg, slipLimitDeg);
        targetAngleDeg = thetaDeg + slipReqDeg;
      }
    }

    targetAngleDeg = clamp(targetAngleDeg, -maxWheelAngleDeg, maxWheelAngleDeg);

    // Slew rate limiting (effective rack rate >= 480 deg/s for instant slide corrections & unwinding)
    const effectiveMaxRateDegPerS = Math.max(480.0, maxRateDegPerS);
    const maxDelta = effectiveMaxRateDegPerS * dt;
    const delta = targetAngleDeg - this.currentSteerAngleDeg;
    this.currentSteerAngleDeg += clamp(delta, -maxDelta, maxDelta);

    return degToRad(this.currentSteerAngleDeg);
  }

  /**
   * Electronic Stability Control (ESP):
   * Calculates stabilizing yaw torque opposing excessive oversteer yaw rate.
   */
  processStabilityControl(
    forwardSpeedMs: number,
    steerAngleRad: number,
    actualYawRateRadPerS: number
  ): number {
    const stabilityGain = this.espGainOverride ?? (this.profile.assists.stability ?? 0.45);
    // Low-speed steering freedom: allow natural pivot and rotation in low-speed hairpins/corners (< 65 km/h)
    const lowSpeedEspScale = clamp((Math.abs(forwardSpeedMs) - 5.0) / 12.0, 0.0, 1.0);
    const activeStabilityGain = stabilityGain * lowSpeedEspScale;

    if (activeStabilityGain <= 0.01 || Math.abs(forwardSpeedMs) < 3.0) {
      this.isEspActive = false;
      return 0;
    }

    const wheelbase = this.profile.chassis.wheelbaseM;
    // Expected yaw rate based on neutral bicycle model without artificial understeer
    const targetYawRate =
      (forwardSpeedMs * Math.tan(steerAngleRad)) /
      (wheelbase * (1.0 + 0.00015 * forwardSpeedMs * forwardSpeedMs));

    // Clamp kinematic target yaw rate to what the tires and aerodynamic downforce can physically generate
    // Uses actual vehicle Pacejka peak grip (so high-grip F1 cars are never clamped to GT limits) + aero downforce
    const aeroGripMs2 = (this.profile.aero?.downforceClA ?? 3.42) * 0.5 * 1.225 * forwardSpeedMs * forwardSpeedMs / (this.profile.chassis.massKg || 1245);
    const avgTireD =
      ((this.profile.tires?.front?.pacejkaLat?.D ?? 1.8) +
        (this.profile.tires?.rear?.pacejkaLat?.D ?? 1.8)) *
      0.5;
    const mechMu = Math.max(1.85, avgTireD * 1.05);
    const maxPhysicalAy = 9.81 * mechMu + aeroGripMs2;
    const maxPhysicalYawRate = maxPhysicalAy / Math.max(4.0, Math.abs(forwardSpeedMs));
    const clampedTargetYawRate = clamp(targetYawRate, -maxPhysicalYawRate, maxPhysicalYawRate);

    const yawError = actualYawRateRadPerS - clampedTargetYawRate;
    const deadband = 0.08; // rad/s allowance for natural slip

    // Oversteer only: the car rotates faster than (or against) what the steering asks for, so the
    // error points the same way as the actual rotation. In understeer the error points the other
    // way; injecting yaw torque there only spins the body while the car keeps travelling straight
    // (pointing into the corner but sliding sideways), so ESP stays out of it.
    const isOversteer = Math.sign(yawError) === Math.sign(actualYawRateRadPerS);

    if (isOversteer && Math.abs(yawError) > deadband) {
      this.isEspActive = true;
      const activeError = yawError > 0 ? (yawError - deadband) : (yawError + deadband);
      // Stabilizing torque scaled with yaw inertia (1850 kg*m^2)
      // Multiplier 14.0 delivers 2,000–6,000 Nm counter-torque to immediately arrest high-speed drifts/spins
      const yawInertia = this.profile.chassis.inertiaTensor[2] || 1850;
      const stabilizingTorque = -activeStabilityGain * activeError * yawInertia * 14.0;
      return clamp(stabilizingTorque, -6000, 6000);
    }

    this.isEspActive = false;
    return 0;
  }

  /**
   * Traction Control: limits rear wheel drive torque when longitudinal slip ratio > 0.15.
   * Disables at low speeds (< 20 km/h) to allow standing start launches.
   */
  processTractionControl(rearSlipRatios: [number, number], speedKmh = 50): number {
    if (this.tcLevel <= 0 || Math.abs(speedKmh) < 20) {
      this.isTcActive = false;
      return 1.0;
    }

    const tcStrength = (this.tcCutLevel / 6.0); // TC2 cut severity (1.0 at baseline 6)
    const maxRearSlip = Math.max(rearSlipRatios[0], rearSlipRatios[1]);
    const slipThreshold = clamp(0.24 - this.tcLevel * 0.01, 0.12, 0.24);

    if (maxRearSlip > slipThreshold) {
      this.isTcActive = true;
      // Progressive reduction of drive torque
      const excess = maxRearSlip - slipThreshold;
      const reduction = clamp(excess * 2.5 * tcStrength, 0.0, clamp(0.45 * tcStrength, 0.15, 0.75));
      return 1.0 - reduction;
    }

    this.isTcActive = false;
    return 1.0;
  }

  /**
   * Anti-lock Braking System: modulates brake torque when wheel slip ratio drops below threshold.
   * Includes motorsport trail-braking steer-assist (Bosch Motorsport ABS M5 profile):
   * When steering into a turn under braking, ABS relieves front pressure deeper to preserve
   * lateral cornering grip and eliminate corner-entry understeer.
   */
  processAbs(
    slipRatio: number,
    rawBrakeTorque: number,
    isSteeredWheel = false,
    steerAngleAbsRad = 0
  ): number {
    if (!this.absEnabled || this.absLevel <= 0) {
      this.isAbsActive = false;
      return rawBrakeTorque;
    }
    const levelFactor = (this.absLevel - 8) * 0.005;
    // Steered front wheels under corner entry steer target a tighter slip window (-0.12)
    // to preserve lateral cornering force fy on the friction circle
    const isTrailBraking = isSteeredWheel && steerAngleAbsRad > 0.04;
    const absThreshold = (isTrailBraking ? -0.12 : -0.16) + levelFactor;

    if (slipRatio < absThreshold) {
      this.isAbsActive = true;
      // Motorsport ABS pressure modulation: relieves pressure smoothly to maintain peak tire grip
      // In straight line: floor at 0.45. In trail-braking: floor at 0.35 to allow front tires to steer
      const minFactor = isTrailBraking ? 0.35 : 0.45;
      const factor = clamp(1.0 - (absThreshold - slipRatio) * 1.8, minFactor, 1.0);
      return rawBrakeTorque * factor;
    }

    return rawBrakeTorque;
  }

  getTcActive(): boolean {
    return this.isTcActive;
  }

  getAbsActive(): boolean {
    return this.isAbsActive;
  }

  getEspActive(): boolean {
    return this.isEspActive;
  }

  getSteerAngleDeg(): number {
    return this.currentSteerAngleDeg;
  }

  reset(): void {
    this.currentRampedThrottle = 0;
    this.currentRampedBrake = 0;
    this.currentSteerAngleDeg = 0;
    this.isTcActive = false;
    this.isAbsActive = false;
    this.isEspActive = false;
  }
}
