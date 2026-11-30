import { clamp, degToRad } from '../../common/math';
import { SteeringFilter } from './filter';

export interface OrientationData {
  steer: number; // -1.0 to 1.0
  angleDeg: number;
  inPlaneG: number;
  isCalibrated: boolean;
}

export class DeviceOrientationManager {
  private filter = new SteeringFilter(0.8, 0.015, 1.0);
  private isCalibrated = true;
  private currentSteer = 0;
  private currentAngleDeg = 0;
  private currentInPlaneG = 0;
  private lastMotionTime = 0;

  // Physical gravity axis and neutral direction detected from sensor samples.
  // iPadOS can report a screen angle that does not match these hardware axes.
  private gravityAxis: 'auto' | 'x' | 'y' = 'auto';
  private neutralGravitySign = 1;
  private lastGx = 0;
  private lastGy = 0;
  private hasMotionSample = false;

  // Max tilt angle in degrees for full lock (+/- 55 deg for progressive sim feel)
  public maxTiltAngleDeg = 55.0;

  // Deadzone around center (in normalized range [-1, 1], approx 1.3 deg)
  public deadzone = 0.024;

  // Exponent for non-linear progressive steering response curve
  public steerExponent = 1.75;

  constructor() {
    this.handleMotion = this.handleMotion.bind(this);
    this.handleOrientation = this.handleOrientation.bind(this);
    this.handleOrientationChange = this.handleOrientationChange.bind(this);
  }

  /**
   * Request permissions on iOS 13+ devices.
   * Prompts once for motion/orientation permission in the user gesture window.
   * Crucial: requests BOTH DeviceMotionEvent and DeviceOrientationEvent without early return,
   * guaranteeing WebKit authorizes both gyro stream and devicemotion accelerometer events.
   */
  async requestPermission(): Promise<boolean> {
    let motionGranted = false;
    let orientGranted = false;
    let hadPrompt = false;

    // 1. DeviceMotionEvent (accelerometer & gravity vector)
    const MotionTyped = (typeof window !== 'undefined' ? window.DeviceMotionEvent : undefined) as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied' | 'default'>;
    };
    if (typeof MotionTyped?.requestPermission === 'function') {
      hadPrompt = true;
      try {
        const response = await MotionTyped.requestPermission();
        if (response === 'granted') motionGranted = true;
      } catch (err) {
        console.warn('DeviceMotionEvent permission error:', err);
      }
    }

    // 2. DeviceOrientationEvent (gyroscope fusion)
    const OrientTyped = (typeof window !== 'undefined' ? window.DeviceOrientationEvent : undefined) as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied' | 'default'>;
    };
    if (typeof OrientTyped?.requestPermission === 'function') {
      hadPrompt = true;
      try {
        const response = await OrientTyped.requestPermission();
        if (response === 'granted') orientGranted = true;
      } catch (err) {
        console.warn('DeviceOrientationEvent permission error:', err);
      }
    }

    // On Android, desktop, or older iOS where requestPermission API does not exist, default to true
    if (!hadPrompt) {
      return true;
    }

    return motionGranted || orientGranted;
  }

  start(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('devicemotion', this.handleMotion, { passive: false });
    window.addEventListener('deviceorientation', this.handleOrientation, { passive: true });
    window.addEventListener('orientationchange', this.handleOrientationChange, { passive: true });
  }

  stop(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('devicemotion', this.handleMotion);
    window.removeEventListener('deviceorientation', this.handleOrientation);
    window.removeEventListener('orientationchange', this.handleOrientationChange);
    this.filter.reset();
  }

  private handleOrientationChange(): void {
    this.gravityAxis = 'auto';
    this.neutralGravitySign = 1;
    this.hasMotionSample = false;
    this.filter.reset();
  }

  calibrate(): void {
    this.gravityAxis = 'auto';
    this.neutralGravitySign = 1;
    this.filter.reset();
    this.isCalibrated = true;
  }

  resetHorizon(): void {
    if (this.hasMotionSample) {
      this.gravityAxis = Math.abs(this.lastGx) >= Math.abs(this.lastGy) ? 'x' : 'y';
      const neutralGravity = this.gravityAxis === 'x' ? this.lastGx : this.lastGy;
      this.neutralGravitySign = neutralGravity >= 0 ? 1 : -1;
    }
    this.filter.reset();
    this.isCalibrated = true;
  }

  private resolveLandscapeRawAngle(gx: number, gy: number): number {
    const dominantAxis = Math.abs(gx) >= Math.abs(gy) ? 'x' : 'y';
    const axis = this.gravityAxis === 'auto' ? dominantAxis : this.gravityAxis;
    const axisGravity = axis === 'x' ? gx : gy;
    const crossGravity = axis === 'x' ? gy : gx;

    if (this.gravityAxis === 'auto') {
      const neutralSign = axisGravity >= 0 ? 1 : -1;
      if (Math.abs(axisGravity) > 5.0 && Math.abs(crossGravity) < 3.5) {
        this.gravityAxis = dominantAxis;
        this.neutralGravitySign = neutralSign;
      }
      return Math.atan2(crossGravity * neutralSign, axisGravity * neutralSign);
    }

    // Screen angle is unreliable on iPadOS; steering follows the measured gravity axis and neutral sign.
    return Math.atan2(crossGravity * this.neutralGravitySign, axisGravity * this.neutralGravitySign);
  }

  private handleMotion(event: DeviceMotionEvent): void {
    const acc = event.accelerationIncludingGravity;
    if (!acc || acc.x === null || acc.y === null || acc.z === null) return;

    const gx = acc.x;
    const gy = acc.y;
    const inPlaneG = Math.sqrt(gx * gx + gy * gy);
    this.currentInPlaneG = inPlaneG;

    // Only process via devicemotion if there is sufficient in-plane gravity vector (>= 0.35 m/s^2)
    // If device is resting flat on a table, let handleOrientation process orientation instead.
    if (inPlaneG < 0.35) {
      return;
    }

    this.lastMotionTime = performance.now();
    this.lastGx = gx;
    this.lastGy = gy;
    this.hasMotionSample = true;

    const rawAngleRad = this.resolveLandscapeRawAngle(gx, gy);

    this.processAngle(rawAngleRad);
  }

  /**
   * Dual Fallback: processes DeviceOrientationEvent (gyro/compass/gravity fusion)
   * if devicemotion does not provide updates or if device is held flat.
   * Synthesizes gravity vector from pitch (beta) and roll (gamma) to avoid pitch-lock.
   */
  private handleOrientation(event: DeviceOrientationEvent): void {
    // If devicemotion is actively processing high-confidence motion, prioritize devicemotion
    if (performance.now() - this.lastMotionTime < 150) {
      return;
    }
    if (event.gamma === null && event.beta === null) return;

    // Synthesize physical device-frame gravity components from pitch (beta) and roll (gamma)
    const betaRad = degToRad(event.beta ?? 0);
    const gammaRad = degToRad(event.gamma ?? 0);
    const gx = -Math.sin(gammaRad) * Math.cos(betaRad) * 9.81;
    const gy = Math.sin(betaRad) * 9.81;

    this.lastGx = gx;
    this.lastGy = gy;
    this.hasMotionSample = true;

    const rawAngleRad = this.resolveLandscapeRawAngle(gx, gy);

    this.processAngle(rawAngleRad);
  }

  private processAngle(rawAngleRad: number): void {
    let deltaAngle = rawAngleRad;
    // Normalize to [-PI, PI]
    while (deltaAngle > Math.PI) deltaAngle -= 2 * Math.PI;
    while (deltaAngle < -Math.PI) deltaAngle += 2 * Math.PI;

    const nowSec = performance.now() / 1000;

    // Linear fraction of max tilt angle
    const maxAngleRad = degToRad(this.maxTiltAngleDeg);
    const linearFraction = clamp(deltaAngle / maxAngleRad, -1.0, 1.0);

    // Apply deadzone around center
    let shapedSteer = 0;
    const absFraction = Math.abs(linearFraction);
    if (absFraction > this.deadzone) {
      const remapped = (absFraction - this.deadzone) / (1.0 - this.deadzone);
      shapedSteer = Math.sign(linearFraction) * Math.pow(remapped, this.steerExponent);
    }

    // Filter with One Euro filter: responsive when moving, rock-solid stable when held still
    this.currentSteer = clamp(this.filter.process(shapedSteer, nowSec), -1.0, 1.0);
    this.currentAngleDeg = (deltaAngle * 180) / Math.PI;
  }

  getSteer(): number {
    return this.currentSteer;
  }

  getTelemetry(): OrientationData {
    return {
      steer: this.currentSteer,
      angleDeg: this.currentAngleDeg,
      inPlaneG: this.currentInPlaneG,
      isCalibrated: this.isCalibrated,
    };
  }
}
