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
  private calibratedNeutralAngle = 0; // Absolute truth neutral: 0.0 rad when horizontal edge is flat
  private isCalibrated = true;
  private currentSteer = 0;
  private currentAngleDeg = 0;
  private currentInPlaneG = 0;
  private lastMotionTime = 0;

  // Max tilt angle in degrees for full lock (+/- 55 deg for progressive sim feel)
  public maxTiltAngleDeg = 55.0;

  // Deadzone around center (in normalized range [-1, 1], approx 1.3 deg)
  public deadzone = 0.024;

  // Exponent for non-linear progressive steering response curve
  public steerExponent = 1.75;

  constructor() {
    this.handleMotion = this.handleMotion.bind(this);
    this.handleOrientation = this.handleOrientation.bind(this);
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
  }

  stop(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('devicemotion', this.handleMotion);
    window.removeEventListener('deviceorientation', this.handleOrientation);
    this.filter.reset();
  }

  calibrate(): void {
    // Reset to absolute truth horizontal neutral (0.0 rad)
    this.calibratedNeutralAngle = 0;
    this.filter.reset();
    this.isCalibrated = true;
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

    // 1. Determine Screen Orientation Angle & Aspect Ratio:
    let orientAngle = 90;
    if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
      orientAngle = screen.orientation.angle;
    } else if (typeof window !== 'undefined' && typeof (window as unknown as { orientation?: number }).orientation === 'number') {
      orientAngle = (window as unknown as { orientation: number }).orientation;
    }
    orientAngle = ((orientAngle % 360) + 360) % 360;

    const isLandscape = typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : true;

    // 2. Compute Absolute Truth Steering Angle across Phone and iPad:
    // - On Phone Landscape: physical long edge is Y-axis, gravity is along X-axis when level.
    //   Primary (USB-C right, gx > 2.5): atan2(gy, gx) -> turn right yields +steer
    //   Secondary (USB-C left, gx < -2.5): atan2(-gy, -gx) -> turn right yields +steer
    // - On iPad / Tablet Native Landscape: physical long edge is X-axis, gravity is along Y-axis when level.
    //   Primary (held normally, gy > 0): atan2(gx, gy) -> turn right yields +steer
    //   Secondary (inverted, gy < 0): atan2(-gx, -gy) -> turn right yields +steer
    let rawAngleRad = 0;

    if (isLandscape && typeof window !== 'undefined' && (orientAngle === 0 || orientAngle === 180)) {
      // iPad / Tablet in native landscape orientation (innerWidth > innerHeight with 0/180 orientation angle)
      rawAngleRad = gy > 0 ? Math.atan2(gx, gy) : Math.atan2(-gx, -gy);
    } else {
      // Phone Landscape (or Node.js simulation test environment)
      let isLandscapeSecondary = false;
      if (orientAngle === 270) {
        isLandscapeSecondary = true;
      }
      // Dynamic Gravity Confirmation (auto-heals if screen rotation lock is active)
      if (Math.abs(gx) > 2.5) {
        isLandscapeSecondary = gx < -2.5;
      }

      if (isLandscapeSecondary) {
        rawAngleRad = Math.atan2(-gy, -gx);
      } else {
        rawAngleRad = Math.atan2(gy, gx);
      }
    }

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

    let orientAngle = 90;
    if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
      orientAngle = screen.orientation.angle;
    } else if (typeof window !== 'undefined' && typeof (window as unknown as { orientation?: number }).orientation === 'number') {
      orientAngle = (window as unknown as { orientation: number }).orientation;
    }
    orientAngle = ((orientAngle % 360) + 360) % 360;

    const isLandscape = typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : true;

    // Synthesize physical device-frame gravity components from pitch (beta) and roll (gamma)
    const betaRad = degToRad(event.beta ?? 0);
    const gammaRad = degToRad(event.gamma ?? 0);
    const gx = -Math.sin(gammaRad) * Math.cos(betaRad) * 9.81;
    const gy = Math.sin(betaRad) * 9.81;

    let rawAngleRad = 0;
    if (isLandscape && typeof window !== 'undefined' && (orientAngle === 0 || orientAngle === 180)) {
      // iPad / Tablet in native landscape
      rawAngleRad = gy > 0 ? Math.atan2(gx, gy) : Math.atan2(-gx, -gy);
    } else if (orientAngle === 270 || (Math.abs(gx) > 2.5 && gx < -2.5)) {
      // Landscape-Secondary (USB-C on left)
      rawAngleRad = Math.atan2(-gy, -gx);
    } else {
      // Landscape-Primary (USB-C on right)
      rawAngleRad = Math.atan2(gy, gx);
    }

    this.processAngle(rawAngleRad);
  }

  private processAngle(rawAngleRad: number): void {
    // Compute relative angle to absolute neutral (calibratedNeutralAngle = 0 by default)
    let deltaAngle = rawAngleRad - this.calibratedNeutralAngle;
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
