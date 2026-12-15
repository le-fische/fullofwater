import { CarProfile, CarSetup } from '../../common/types';
import { computeEffectiveGearRatios } from '../../common/car-setup';
import { clamp, lerp } from '../../common/math';

export class Drivetrain {
  private static readonly CLUTCH_SHIFT_THRESHOLD = 0.5;
  private profile: CarProfile;
  private currentGear = 1; // 1 to 6, 0 = N, -1 = R
  private currentRpm = 2000;
  private shiftTimer = 0;
  private isShifting = false;
  private isDownshiftBlip = false;
  private targetBlipRpm = 2000;
  private reverseHoldTimer = 0;
  private postUpshiftInhibitTimer = 0;
  private postDownshiftInhibitTimer = 0;
  private reverseLock = false;
  private finalDriveOverride: number | null = null;
  private gearRatioSet: CarSetup['gearRatioSet'] = 'standard';
  private customGearRatiosOverride: number[] | null = null;
  private ecuMap: CarSetup['ecuMap'] = 'race';
  private upshiftRpmOverride: number | null = null;
  private manualMode = false;
  private clutchInput = 0;
  private pendingGearCommand: 'up' | 'down' | 'neutral' | 'reverse' | null = null;
  private donutLimiterPhase = 0;

  constructor(profile: CarProfile) {
    this.profile = profile;
    this.currentRpm = profile.engine.idleRpm;
  }

  public setReverseLock(locked: boolean): void {
    this.reverseLock = locked;
    if (locked && this.currentGear === -1) {
      this.currentGear = 1;
      this.reverseHoldTimer = 0;
    }
  }

  public isReverseLocked(): boolean {
    return this.reverseLock;
  }

  public setManualMode(enabled: boolean): void {
    this.manualMode = enabled;
    this.clutchInput = 0;
    this.pendingGearCommand = null;
    if (enabled) {
      this.isShifting = false;
      this.isDownshiftBlip = false;
      this.shiftTimer = 0;
      this.postUpshiftInhibitTimer = 0;
      this.postDownshiftInhibitTimer = 0;
      if (this.currentGear <= 0 || this.currentGear > this.profile.transmission.ratios.length) {
        this.currentGear = 1;
      }
    }
  }

  public isManualMode(): boolean {
    return this.manualMode;
  }

  public setClutchInput(value: number): void {
    this.clutchInput = this.manualMode ? clamp(value, 0, 1) : 0;
  }

  public requestShift(direction: -1 | 1): void {
    if (!this.manualMode) return;
    this.pendingGearCommand = direction > 0 ? 'up' : 'down';
  }

  public requestNeutral(): void {
    if (this.manualMode) this.pendingGearCommand = 'neutral';
  }

  public requestReverse(): void {
    if (this.manualMode) this.pendingGearCommand = 'reverse';
  }

  public setFinalDriveRatio(ratio: number): void {
    const base = this.profile.transmission.finalDrive;
    this.finalDriveOverride = clamp(ratio, Math.min(2.50, base * 0.75), Math.max(5.50, base * 1.25));
  }

  public setUpshiftRpm(rpm: number): void {
    const minUpshift = Math.max(this.profile.engine.idleRpm + 500, Math.round(this.profile.engine.redlineRpm * 0.80));
    this.upshiftRpmOverride = clamp(rpm, minUpshift, this.profile.engine.limiterRpm);
  }

  public setGearRatioSet(set: CarSetup['gearRatioSet']): void {
    this.gearRatioSet = set;
  }

  public setCustomGearRatios(ratios?: number[]): void {
    this.customGearRatiosOverride =
      Array.isArray(ratios) && ratios.length === this.profile.transmission.ratios.length
        ? [...ratios]
        : null;
  }

  public setEcuMap(map: CarSetup['ecuMap']): void {
    this.ecuMap = map;
  }

  public getFuelBurnMultiplier(): number {
    if (this.ecuMap === 'quali') return 1.12;
    if (this.ecuMap === 'fuel_save') return 0.84;
    if (this.ecuMap === 'wet') return 0.96;
    return 1.0;
  }

  /**
   * Linear interpolation of engine torque from RPM curve.
   */
  getEngineTorque(rpm: number): number {
    const curve = this.profile.engine.torqueCurve;
    if (rpm <= curve[0][0]) return curve[0][1];
    if (rpm >= curve[curve.length - 1][0]) return curve[curve.length - 1][1];

    for (let i = 0; i < curve.length - 1; i++) {
      const [rpm1, t1] = curve[i];
      const [rpm2, t2] = curve[i + 1];
      if (rpm >= rpm1 && rpm <= rpm2) {
        const factor = (rpm - rpm1) / (rpm2 - rpm1);
        return lerp(t1, t2, factor);
      }
    }
    return curve[0][1];
  }

  /**
   * Update drivetrain state for timestep dt (seconds).
   *
   * @param dt Timestep (s)
   * @param throttle Input throttle [0, 1]
   * @param brake Input brake [0, 1]
   * @param rearWheelAvgSpeed Average angular speed of driven rear wheels (rad/s)
   * @param carSpeedKmh Forward velocity of the vehicle (km/h)
   * @param tcTorqueFactor Torque reduction factor from Traction Control (0 to 1)
   */
  update(
    dt: number,
    throttle: number,
    brake: number,
    rearWheelAvgSpeed: number,
    carSpeedKmh: number,
    tcTorqueFactor = 1.0,
    clutchInput = 0,
    donutMode = false
  ): {
    wheelTorqueNm: number;
    rpm: number;
    rpmRatio: number;
    gear: number;
    isShifting: boolean;
    isDownshiftBlip: boolean;
    shiftLight: boolean;
    isManual: boolean;
    clutchInput: number;
  } {
    const { idleRpm, redlineRpm, limiterRpm, engineBrakeNm } = this.profile.engine;
    const { reverse, shiftTimeS, downshiftRpm } = this.profile.transmission;
    const ratios = computeEffectiveGearRatios(this.profile, {
      gearRatioSet: this.gearRatioSet,
      customGearRatios: this.customGearRatiosOverride ?? undefined,
    });
    const finalDrive = this.finalDriveOverride ?? this.profile.transmission.finalDrive;
    const upshiftRpm = this.upshiftRpmOverride ?? this.profile.transmission.upshiftRpm;

    // Handle shift timeout and anti-hunt inhibit timers
    if (this.isShifting) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) {
        this.isShifting = false;
        this.isDownshiftBlip = false;
      }
    }
    if (this.postUpshiftInhibitTimer > 0) {
      this.postUpshiftInhibitTimer = Math.max(0, this.postUpshiftInhibitTimer - dt);
    }
    if (this.postDownshiftInhibitTimer > 0) {
      this.postDownshiftInhibitTimer = Math.max(0, this.postDownshiftInhibitTimer - dt);
    }

    this.setClutchInput(clutchInput);
    if (this.manualMode) {
      if (this.reverseLock && this.currentGear <= 0) {
        this.currentGear = 1;
      }
      if (!this.isShifting && this.pendingGearCommand) {
        const command = this.pendingGearCommand;
        this.pendingGearCommand = null;
        if (this.clutchInput < Drivetrain.CLUTCH_SHIFT_THRESHOLD) {
          // Manual sequential/H-pattern shifts require depressing the clutch pedal.
        } else {
          const gearCount = ratios.length;
          if (command === 'up') {
            const nextGear = this.currentGear < 0 ? 1 : this.currentGear + 1;
            if (nextGear >= 1 && nextGear <= gearCount) {
              this.currentGear = nextGear;
              this.isShifting = true;
              this.shiftTimer = shiftTimeS;
            }
          } else if (command === 'down') {
            if (this.currentGear > 1) {
              this.currentGear--;
              this.isShifting = true;
              this.shiftTimer = shiftTimeS;
              this.isDownshiftBlip = true;
              this.targetBlipRpm = clamp(this.currentRpm + 1200, idleRpm, redlineRpm * 0.98);
            } else if (this.currentGear === 1 && Math.abs(carSpeedKmh) < 2.0) {
              this.currentGear = 0;
            } else if (this.currentGear === 0 && Math.abs(carSpeedKmh) < 0.6 && !this.reverseLock) {
              this.currentGear = -1;
            }
          } else if (command === 'neutral' && Math.abs(carSpeedKmh) < 3.0) {
            this.currentGear = 0;
          } else if (command === 'reverse' && Math.abs(carSpeedKmh) < 0.6 && !this.reverseLock) {
            this.currentGear = -1;
          }
          if (this.reverseLock && this.currentGear <= 0) {
            this.currentGear = 1;
          }
        }
      }
    }

    // Direction & Neutral/Reverse transition logic (bypassed cleanly when holding F1 Donuts mode):
    // Standstill threshold: < 0.6 km/h (~0.16 m/s) is true standstill.
    // While rolling forward (>= 0.6 km/h), vehicle stays in 1st gear (1), never prematurely dropping to Neutral.
    // At true standstill (< 0.6 km/h), vehicle sits in Neutral (N = 0) with clutch open.
    // Pressing throttle drops into 1st gear (1) to launch; holding brake engages Reverse (-1).
    if (donutMode) {
      this.currentGear = 1;
      this.isShifting = false;
      this.isDownshiftBlip = false;
      this.reverseHoldTimer = 0;
    } else if (!this.manualMode) {
      if (Math.abs(carSpeedKmh) < 0.6) {
        if (this.currentGear === -1) {
          // Was reversing and now stopped at standstill (< 0.6 km/h):
          if (throttle > 0.05) {
            // Driver tapped/pressed throttle: immediately engage 1st gear forward
            this.currentGear = 1;
            this.reverseHoldTimer = 0;
          } else if (brake <= 0.05) {
            // Driver released pedals: car is at rest, return to Neutral (N = 0)
            this.currentGear = 0;
            this.reverseHoldTimer = 0;
          } else {
            // Driver is actively holding brake to continue reverse drive
            // Keep currentGear = -1
          }
        } else {
          // Forward or neutral at standstill:
          if (throttle > 0.05) {
            this.currentGear = 1; // Engage 1st gear on throttle to launch
            this.reverseHoldTimer = 0;
          } else if (brake > 0.25 && !this.reverseLock) {
            // Holding brake while stopped: count hold timer to shift into reverse
            this.reverseHoldTimer += dt;
            if (this.reverseHoldTimer > 0.30) {
              this.currentGear = -1; // Switch to reverse after holding brake
              this.reverseHoldTimer = 0;
            } else {
              this.currentGear = 0; // Neutral while waiting for reverse hold threshold
            }
          } else {
            this.currentGear = this.reverseLock ? 1 : 0; // Lock to 1st gear if reverse locked (race starts)
            this.reverseHoldTimer = 0;
          }
        }
      } else {
        this.reverseHoldTimer = 0;
        // While moving forward (>= 0.6 km/h), transmission is in 1st gear minimum
        if (this.currentGear === 0 && carSpeedKmh >= 0.6) {
          this.currentGear = 1;
        } else if (this.currentGear === 0 && carSpeedKmh <= -0.6 && brake > 0.25 && !this.reverseLock) {
          this.currentGear = -1;
        }
      }
    }

    // In reverse, the brake pedal acts as reverse throttle, and throttle pedal acts as brake.
    // Evaluated after gear transitions so shifting into or out of Reverse applies on the same tick.
    const inReverse = this.currentGear === -1;
    const rawEffectiveThrottle = inReverse ? brake : throttle;
    const effectiveThrottle = this.ecuMap === 'wet' ? Math.pow(clamp(rawEffectiveThrottle, 0, 1), 1.35) : rawEffectiveThrottle;

    // Calculate gear ratio (profiles store reverse as negative, so negate |reverse| cleanly)
    let currentRatio = 0;
    if (this.currentGear === -1) {
      currentRatio = -Math.abs(reverse);
    } else if (this.currentGear >= 1 && this.currentGear <= ratios.length) {
      currentRatio = ratios[this.currentGear - 1];
    }

    const totalRatio = currentRatio * finalDrive;

    // Calculate drivetrain-coupled RPM from driven wheel speed
    const wheelRpm = (Math.abs(rearWheelAvgSpeed) * 60) / (2 * Math.PI);
    const coupledRpm = Math.abs(wheelRpm * totalRatio);

    // Target RPM with idle floor
    let targetRpm = Math.max(idleRpm, coupledRpm);

    // Dynamic launch clutch slip in 1st gear / reverse (slips up to ~22 km/h)
    if ((this.currentGear === 1 || this.currentGear === -1) && Math.abs(carSpeedKmh) < 22) {
      const lockupFraction = Math.min(1.0, Math.abs(carSpeedKmh) / 22.0);
      const launchSlipRpm = idleRpm + effectiveThrottle * 4000;
      targetRpm = Math.max(targetRpm, lerp(launchSlipRpm, coupledRpm, lockupFraction));
    } else if (this.currentGear === 0) {
      targetRpm = Math.max(targetRpm, idleRpm + effectiveThrottle * (redlineRpm - idleRpm));
    }

    if (this.manualMode) {
      const freeRevRpm = idleRpm + effectiveThrottle * (redlineRpm - idleRpm);
      targetRpm = lerp(targetRpm, freeRevRpm, this.clutchInput);
      if (this.currentGear === 0) targetRpm = freeRevRpm;
    }

    // Limiter bounce
    if (targetRpm > limiterRpm) {
      targetRpm = limiterRpm;
    }

    // Smooth engine RPM response (burnout limiter bounce in donutMode, or rev-matching blip on downshifts)
    if (donutMode) {
      let burnoutTargetRpm =
        idleRpm + Math.max(0.25, effectiveThrottle) * (redlineRpm * 0.96 - idleRpm);
      if (effectiveThrottle > 0.85 && this.currentRpm > redlineRpm * 0.91) {
        this.donutLimiterPhase = (this.donutLimiterPhase + dt * 14.0) % 1.0;
        burnoutTargetRpm += this.donutLimiterPhase < 0.5 ? 240 : -240;
      } else {
        this.donutLimiterPhase = 0;
      }
      this.currentRpm = lerp(this.currentRpm, burnoutTargetRpm, 1 - Math.exp(-36.0 * dt));
    } else if (this.isShifting && this.isDownshiftBlip) {
      this.currentRpm = lerp(this.currentRpm, this.targetBlipRpm, 1 - Math.exp(-42.0 * dt));
    } else {
      const rpmBlendSpeed = targetRpm > this.currentRpm ? 28.0 : 18.0;
      this.currentRpm = lerp(this.currentRpm, targetRpm, 1 - Math.exp(-rpmBlendSpeed * dt));
    }
    this.currentRpm = clamp(this.currentRpm, idleRpm, limiterRpm);

    // Helper to compute theoretical road speed (km/h) for given engine RPM in a gear ratio
    const rearRadius = this.profile.tires.rear.radiusM;
    const speedAtRpm = (rpm: number, ratio: number) => {
      const totRatio = Math.abs(ratio * finalDrive);
      return (rpm / totRatio) * ((2 * Math.PI * rearRadius) / 60) * 3.6;
    };

    // Automatic sequential shifting logic (when not already shifting and not in donut mode)
    if (!donutMode && !this.manualMode && !this.isShifting && this.currentGear > 0) {
      const currentRatio = ratios[this.currentGear - 1];
      const speedAtUpshift = speedAtRpm(upshiftRpm, currentRatio);

      // Upshift: triggered when engine reaches upshift RPM and ground speed is mechanically matched
      const canUpshift =
        this.currentGear < ratios.length &&
        this.postDownshiftInhibitTimer <= 0 &&
        throttle > 0.35 &&
        brake < 0.15 &&
        (
          (this.currentRpm >= upshiftRpm && carSpeedKmh >= speedAtUpshift * 0.90) ||
          (this.currentRpm >= redlineRpm * 0.995 && carSpeedKmh >= speedAtUpshift * 0.84)
        );
      if (canUpshift) {
        this.currentGear++;
        this.isShifting = true;
        this.shiftTimer = shiftTimeS;
        this.postUpshiftInhibitTimer = 0.55;
        this.postDownshiftInhibitTimer = 0;
      }
      // Downshift: triggered when engine RPM drops below ratio-aware threshold or car slows into lower gear speed range
      else if (this.currentGear > 1) {
        const lowerRatio = ratios[this.currentGear - 2];
        const lowerGearUpshiftSpeed = speedAtRpm(upshiftRpm, lowerRatio);
        const lowerGearRpmAtSpeed = (Math.abs(carSpeedKmh) / lowerGearUpshiftSpeed) * upshiftRpm;

        // Expected engine RPM in current gear immediately after upshifting from (currentGear - 1)
        const postUpshiftRpm = upshiftRpm * (currentRatio / lowerRatio);
        const isAccelerating = throttle > 0.25 && brake <= 0.15;

        // Per-gear ratio-aware downshift ceiling guarantees a real deadband below postUpshiftRpm
        // across every gear step (especially 1 <-> 2) for all 23 vehicles.
        const effectiveDownshiftRpm = isAccelerating
          ? Math.min(downshiftRpm * 0.85, postUpshiftRpm * 0.72)
          : Math.min(downshiftRpm, postUpshiftRpm * 0.82);

        const currentGearDownshiftSpeed = speedAtRpm(effectiveDownshiftRpm, currentRatio);
        const nearStallSpeed = speedAtRpm(idleRpm * 1.35, currentRatio);
        const lowSpeedKickdownThreshold = Math.min(32, lowerGearUpshiftSpeed * 0.58);

        // Suppress kickdowns during the post-upshift hold window unless the driver brakes
        // or speed drops near engine stall.
        const inhibitDownshift =
          this.postUpshiftInhibitTimer > 0 &&
          brake <= 0.20 &&
          carSpeedKmh >= nearStallSpeed;

        // Ensure downshifting will not over-rev past redline
        if (!inhibitDownshift && lowerGearRpmAtSpeed <= redlineRpm * 0.94) {
          const rpmTriggered = !isAccelerating && this.currentRpm <= effectiveDownshiftRpm;
          const speedTriggered = carSpeedKmh < currentGearDownshiftSpeed;
          const crawlTriggered = carSpeedKmh < lowSpeedKickdownThreshold;
          if (rpmTriggered || speedTriggered || crawlTriggered) {
            this.currentGear--;
            this.isShifting = true;
            this.shiftTimer = shiftTimeS;
            this.postUpshiftInhibitTimer = 0;
            this.postDownshiftInhibitTimer = 0.25;
            // Electronic throttle rev-matching blip (auto-blip) bounded safely below upshiftRpm
            this.isDownshiftBlip = true;
            this.targetBlipRpm = clamp(
              lowerGearRpmAtSpeed * 1.05,
              idleRpm,
              Math.min(redlineRpm * 0.96, upshiftRpm * 0.96)
            );
          }
        }
      }
    }

    // Compute wheel drive torque
    let driveTorque = 0;
    const clutchTorqueFactor = this.manualMode ? 1.0 - this.clutchInput : 1.0;

    if (!this.isShifting && currentRatio !== 0) {
      if (effectiveThrottle > 0.01) {
        const peakTorque = this.getEngineTorque(this.currentRpm);
        // Clutch engagement ramp at low speed (crisp launch bite)
        const clutchFactor = this.currentGear === 1 ? clamp(Math.abs(carSpeedKmh) / 3.0, 0.96, 1.0) : 1.0;

        // Fuel / ignition cut at rev limiter (Porsche flat-6 high-rpm protection)
        let limiterCut = 1.0;
        if (this.currentRpm >= limiterRpm) {
          limiterCut = 0.0;
        } else if (this.currentRpm > redlineRpm) {
          limiterCut = Math.max(0.0, 1.0 - (this.currentRpm - redlineRpm) / (limiterRpm - redlineRpm));
        }

        const ecuTorqueMult =
          this.ecuMap === 'quali' ? 1.03 : this.ecuMap === 'fuel_save' ? 0.93 : this.ecuMap === 'wet' ? 0.95 : 1.0;
        const engineTorque = peakTorque * ecuTorqueMult * effectiveThrottle * tcTorqueFactor * clutchFactor * limiterCut;

        // Mechanical coupling: if wheels are spinning faster than limiter RPM, engine provides compression drag
        if (coupledRpm > limiterRpm && this.currentGear > 0) {
          driveTorque = -engineBrakeNm * Math.abs(totalRatio) * 2.0 * clutchTorqueFactor;
        } else if (coupledRpm > limiterRpm && this.currentGear === -1) {
          driveTorque = engineBrakeNm * Math.abs(totalRatio) * 2.0 * clutchTorqueFactor;
        } else {
          // Total wheel torque = engineTorque * gearRatio * finalDrive * efficiency (~94%)
          driveTorque = engineTorque * totalRatio * 0.94 * clutchTorqueFactor;
        }
      } else {
        // Engine braking / coasting (effectiveThrottle <= 0.01)
        if (Math.abs(rearWheelAvgSpeed) > 0.4) {
          // 1. Dynamic internal compression drag (vacuum pumping loss + rotational friction)
          // Scales quadratically with engine RPM
          const rpmRatio = clamp((this.currentRpm - idleRpm) / (redlineRpm - idleRpm), 0, 1);
          // Baseline mechanical friction (~50% of engineBrakeNm) + quadratic piston pumping losses (~up to 160% at redline)
          const compressionDragNm = engineBrakeNm * (0.50 + 1.10 * rpmRatio * rpmRatio);

          // 2. Powertrain-specific drag architecture (ICE vs Hybrid vs Electric)
          const pType = this.profile.engine.type || 'ice';
          let totalRetardationNm = compressionDragNm;

          if (pType === 'hybrid') {
            // ICE compression drag + MGU-K regen generator harvesting
            // Cars with dedicated ERS controllers (e.g. 2026 F1 MGU-K + BBW) supply regen via f1Systems instead of stacking here.
            const regenNm = this.profile.ers ? 0 : (this.profile.engine.regenBrakeNm ?? 120);
            // Electrical regeneration fades below 20 km/h
            const regenFactor = clamp(Math.abs(carSpeedKmh) / 20.0, 0, 1);
            totalRetardationNm = compressionDragNm + regenNm * regenFactor;
          } else if (pType === 'electric') {
            // Pure electric regen drag without reciprocal piston pumping losses
            const regenNm = this.profile.engine.regenBrakeNm ?? 180;
            const regenFactor = clamp(Math.abs(carSpeedKmh) / 15.0, 0, 1);
            totalRetardationNm = regenNm * regenFactor;
          }

          // 3. Low-speed clutch disengagement in 1st gear / reverse (prevents stall and allows smooth coast to stop)
          let clutchEngagement = 1.0;
          if (Math.abs(this.currentGear) === 1) {
            clutchEngagement = clamp((Math.abs(carSpeedKmh) - 0.3) / 3.5, 0.20, 1.0);
          }

          driveTorque = -Math.sign(rearWheelAvgSpeed) * totalRetardationNm * Math.abs(totalRatio) * clutchEngagement * clutchTorqueFactor;
        } else {
          driveTorque = 0;
        }
      }
    }

    const rpmRatio = clamp((this.currentRpm - idleRpm) / (redlineRpm - idleRpm), 0, 1);
    const shiftLight = this.currentRpm >= upshiftRpm;

    return {
      wheelTorqueNm: driveTorque,
      rpm: this.currentRpm,
      rpmRatio,
      gear: this.currentGear,
      isShifting: this.isShifting,
      isDownshiftBlip: this.isDownshiftBlip,
      shiftLight,
      isManual: this.manualMode,
      clutchInput: this.clutchInput,
    };
  }

  reset(): void {
    this.currentGear = this.manualMode ? 1 : 0; // Manual launches in first; automatic waits in Neutral
    this.currentRpm = this.profile.engine.idleRpm;
    this.shiftTimer = 0;
    this.isShifting = false;
    this.isDownshiftBlip = false;
    this.targetBlipRpm = this.profile.engine.idleRpm;
    this.reverseHoldTimer = 0;
    this.postUpshiftInhibitTimer = 0;
    this.postDownshiftInhibitTimer = 0;
    this.clutchInput = 0;
    this.pendingGearCommand = null;
  }

  setGearAndRpm(gear: number, rpm: number): void {
    this.currentGear = clamp(Math.trunc(gear), -1, this.profile.transmission.ratios.length);
    this.currentRpm = Math.min(this.profile.engine.limiterRpm, Math.max(this.profile.engine.idleRpm, rpm));
    this.postUpshiftInhibitTimer = 0;
    this.postDownshiftInhibitTimer = 0;
  }
}
