import { clamp, lerp } from '../../common/math';

export interface KeyboardSteeringOptions {
  /** Speed in km/h below which full 100% steering lock is available. Default: 40 km/h */
  lowSpeedThresholdKmh?: number;
  /** Speed in km/h at which high-speed steering lock fraction is reached. Default: 250 km/h */
  highSpeedThresholdKmh?: number;
  /** Steering lock fraction at high speeds. Default: 0.58 (yields ~8.0-9.5 deg of front wheel angle at 200+ km/h) */
  highSpeedLockFraction?: number;
  /** Attack rate at low speeds in normalized units per second. Default: 3.2 /s (~0.31s to 1.0) */
  lowSpeedAttackRate?: number;
  /** Attack rate at high speeds in normalized units per second. Default: 2.0 /s (~0.50s to 1.0) */
  highSpeedAttackRate?: number;
  /** Fast return-to-center rate when key is released in normalized units per second. Default: 12.0 /s (~0.04s to 0) */
  centeringRate?: number;
  /** Rapid correction rate when pressing opposite key to unwind/counter-steer in normalized units per second. Default: 16.0 /s */
  unwindCorrectionRate?: number;
  /** Non-linear sensitivity gamma exponent. Default: 1.15 */
  gamma?: number;
}

/**
 * High-fidelity keyboard steering filter for sim-racing.
 *
 * Implements asymmetric steering kinematics:
 * 1. Progressive turn-in (Attack): builds smoothly so key presses don't shock chassis weight transfer.
 * 2. Ultra-fast unwinding (Centering): when the key is released, steering snaps back to center at 12.0/s
 *    (mimicking mechanical caster trail torque), eliminating the "locked in turn" sensation.
 * 3. Instant slide correction (Unwind Correction): pressing the opposite key dumps the current turn-in
 *    angle at 16.0/s and applies immediate counter-steer, allowing instant micro-corrections mid-turn.
 * 4. High-speed authority: allows 8.5-9.5 deg of front wheel angle at 200+ km/h, preventing understeer lockouts.
 * 5. Direct, responsive gamma (1.15): provides analog-grade precision with rock-solid straight-line tracking.
 */
export class KeyboardSteeringFilter {
  private currentSteer = 0; // Current internal normalized steer [-1.0, 1.0]
  private options: Required<KeyboardSteeringOptions>;

  constructor(options?: KeyboardSteeringOptions) {
    this.options = {
      lowSpeedThresholdKmh: options?.lowSpeedThresholdKmh ?? 40.0,
      highSpeedThresholdKmh: options?.highSpeedThresholdKmh ?? 250.0,
      highSpeedLockFraction: options?.highSpeedLockFraction ?? 0.58,
      lowSpeedAttackRate: options?.lowSpeedAttackRate ?? 3.2,
      highSpeedAttackRate: options?.highSpeedAttackRate ?? 2.0,
      centeringRate: options?.centeringRate ?? 12.0,
      unwindCorrectionRate: options?.unwindCorrectionRate ?? 16.0,
      gamma: options?.gamma ?? 1.15,
    };
  }

  /**
   * Resets internal steering state to dead-center.
   */
  public reset(): void {
    this.currentSteer = 0;
  }

  /**
   * Returns current internal normalized steer value.
   */
  public getCurrentSteer(): number {
    return this.currentSteer;
  }

  /**
   * Calculates maximum allowable steering lock fraction at the given speed.
   */
  public getMaxLockFraction(speedKmh: number): number {
    const absSpeed = Math.abs(speedKmh);
    const { lowSpeedThresholdKmh, highSpeedThresholdKmh, highSpeedLockFraction } = this.options;

    if (absSpeed <= lowSpeedThresholdKmh) {
      return 1.0;
    }

    if (absSpeed >= highSpeedThresholdKmh) {
      return highSpeedLockFraction;
    }

    const t = (absSpeed - lowSpeedThresholdKmh) / (highSpeedThresholdKmh - lowSpeedThresholdKmh);
    const smoothT = t * t * (3 - 2 * t);
    return lerp(1.0, highSpeedLockFraction, smoothT);
  }

  /**
   * Steps the keyboard steering filter by dt.
   *
   * @param dt Timestep in seconds
   * @param keyLeft True if Left key (KeyA / ArrowLeft) is active
   * @param keyRight True if Right key (KeyD / ArrowRight) is active
   * @param speedKmh Current vehicle speed in km/h
   * @returns Normalized steering command [-1.0, 1.0] ready for vehicle physics
   */
  public step(dt: number, keyLeft: boolean, keyRight: boolean, speedKmh: number): number {
    const clampedDt = Math.min(dt, 0.05);
    const absSpeed = Math.abs(speedKmh);

    // 1. Determine raw digital target direction
    let targetDir = 0;
    if (keyLeft) targetDir -= 1.0;
    if (keyRight) targetDir += 1.0;

    // 2. Compute speed-sensitive maximum lock fraction
    const maxLock = this.getMaxLockFraction(absSpeed);
    const targetSteer = targetDir * maxLock;

    // 3. Compute dynamic speed-dependent attack rate
    const speedRatio = clamp(absSpeed / this.options.highSpeedThresholdKmh, 0, 1);
    const attackRate = lerp(this.options.lowSpeedAttackRate, this.options.highSpeedAttackRate, speedRatio);
    const centeringRate = this.options.centeringRate;
    const unwindCorrectionRate = this.options.unwindCorrectionRate;

    // 4. Update steering state machine with asymmetric unwinding and fast correction
    if (targetDir === 0) {
      // Key released: immediate, rapid return to center (caster self-aligning trail)
      // Completely eliminates feeling "locked in the turn"
      if (this.currentSteer > 0) {
        this.currentSteer = Math.max(0, this.currentSteer - centeringRate * clampedDt);
      } else if (this.currentSteer < 0) {
        this.currentSteer = Math.min(0, this.currentSteer + centeringRate * clampedDt);
      }
      if (Math.abs(this.currentSteer) < 0.002) {
        this.currentSteer = 0;
      }
    } else {
      const isSameDirection = Math.sign(targetDir) === Math.sign(this.currentSteer);
      const isAtZero = Math.abs(this.currentSteer) < 0.002;

      if (isSameDirection || isAtZero) {
        // Steering into current turn direction: apply progressive attack rate
        if (targetSteer > this.currentSteer) {
          this.currentSteer = Math.min(targetSteer, this.currentSteer + attackRate * clampedDt);
        } else if (targetSteer < this.currentSteer) {
          this.currentSteer = Math.max(targetSteer, this.currentSteer - attackRate * clampedDt);
        }
      } else {
        // Active Correction / Reversal:
        // Driver pressed opposite key to correct a slide or change direction!
        // Immediately unwind the turn-in angle at unwindCorrectionRate (16.0 /s)
        if (targetDir > 0) {
          this.currentSteer = Math.min(targetSteer, this.currentSteer + unwindCorrectionRate * clampedDt);
        } else {
          this.currentSteer = Math.max(targetSteer, this.currentSteer - unwindCorrectionRate * clampedDt);
        }
      }
    }

    // Enforce lock bounds
    this.currentSteer = clamp(this.currentSteer, -maxLock, maxLock);

    // 5. Apply subtle non-linear gamma curve for fine center precision
    const sign = Math.sign(this.currentSteer);
    const mag = Math.abs(this.currentSteer);
    const curvedSteer = sign * Math.pow(mag, this.options.gamma);

    return curvedSteer;
  }
}
