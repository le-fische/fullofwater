export interface WrongWayResult {
  isWrongWay: boolean;
  justActivated: boolean;
}

/**
 * Hysteresis-gated wrong-way detector comparing horizontal heading and
 * velocity vector against the local track tangent.
 * Ignores brief spins/corrections and race start holds.
 */
export class WrongWayMonitor {
  private static readonly TRIGGER_HOLD_SEC = 0.55;
  private static readonly CLEAR_HOLD_SEC = 0.40;

  private active = false;
  private triggerTimer = 0;
  private clearTimer = 0;

  public reset(): void {
    this.active = false;
    this.triggerTimer = 0;
    this.clearTimer = 0;
  }

  public isActive(): boolean {
    return this.active;
  }

  public update(
    dt: number,
    carForward: { x: number; z: number },
    trackTangent: { x: number; z: number },
    vel: { x: number; z: number },
    isProcedureActive = false
  ): WrongWayResult {
    const safeDt = Math.max(0, Math.min(0.25, dt));
    if (isProcedureActive) {
      this.reset();
      return { isWrongWay: false, justActivated: false };
    }

    const fwdLen = Math.hypot(carForward.x, carForward.z);
    const tanLen = Math.hypot(trackTangent.x, trackTangent.z);
    if (fwdLen <= 1e-4 || tanLen <= 1e-4) {
      return { isWrongWay: this.active, justActivated: false };
    }

    const fx = carForward.x / fwdLen;
    const fz = carForward.z / fwdLen;
    const tx = trackTangent.x / tanLen;
    const tz = trackTangent.z / tanLen;

    const headingDot = fx * tx + fz * tz;
    const travelDot = vel.x * tx + vel.z * tz;
    const horizSpeedMs = Math.hypot(vel.x, vel.z);

    const isDrivingWrong = (headingDot < -0.35 && horizSpeedMs > 2.0) || travelDot < -4.0;
    const isRecovered = headingDot > 0.35 && travelDot >= -1.0;

    let justActivated = false;

    if (!this.active) {
      if (isDrivingWrong) {
        this.triggerTimer += safeDt;
        if (this.triggerTimer >= WrongWayMonitor.TRIGGER_HOLD_SEC) {
          this.active = true;
          this.triggerTimer = 0;
          this.clearTimer = 0;
          justActivated = true;
        }
      } else {
        this.triggerTimer = 0;
      }
    } else {
      if (isRecovered) {
        this.clearTimer += safeDt;
        if (this.clearTimer >= WrongWayMonitor.CLEAR_HOLD_SEC) {
          this.active = false;
          this.clearTimer = 0;
          this.triggerTimer = 0;
        }
      } else {
        this.clearTimer = 0;
      }
    }

    return {
      isWrongWay: this.active,
      justActivated,
    };
  }
}
