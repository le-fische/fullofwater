import { PacejkaCoefficients } from '../../common/types';
import { clamp } from '../../common/math';

export interface TireForces {
  fx: number; // Longitudinal force (N)
  fy: number; // Lateral force (N)
  slipRatio: number; // kappa
  slipAngle: number; // alpha (radians)
}

/**
 * Pacejka Magic Formula tire friction model with non-linear load sensitivity,
 * dynamic camber grip, and combined-slip friction ellipse.
 * Evaluates: F = D * sin(C * arctan(B * s - E * (B * s - arctan(B * s))))
 */
export class PacejkaTireModel {
  /**
   * Computes non-linear tire load sensitivity factor:
   * grip coefficient decays slightly as vertical load Fz increases beyond nominal corner weight,
   * so anti-roll bar & spring load transfer genuinely shifts axle balance.
   */
  public static computeLoadSensitivityFactor(
    normalLoad: number,
    loadSensitivityRefFz?: number
  ): number {
    if (!loadSensitivityRefFz || loadSensitivityRefFz <= 1.0 || normalLoad <= 1.0) {
      return 1.0;
    }
    const ratio = normalLoad / loadSensitivityRefFz;
    return clamp(Math.pow(ratio, -0.10), 0.78, 1.14);
  }

  /**
   * Calculate single-axis Pacejka force.
   */
  private static evaluatePacejka(
    slip: number,
    Fz: number,
    coef: PacejkaCoefficients,
    frictionMultiplier: number = 1.0
  ): number {
    const B = coef.B;
    const C = coef.C;
    const D = coef.D * Fz * frictionMultiplier; // Peak force = friction coefficient * normal load * surface multiplier
    const E = coef.E;

    const Bs = B * slip;
    const force = D * Math.sin(C * Math.atan(Bs - E * (Bs - Math.atan(Bs))));
    return force;
  }

  /**
   * Compute combined longitudinal and lateral tire forces under load Fz.
   *
   * @param vx Wheel contact patch forward velocity (m/s)
   * @param vy Wheel contact patch lateral velocity (m/s)
   * @param wheelAngularVelocity Wheel rotational velocity (rad/s)
   * @param tireRadius Loaded tire radius (m)
   * @param normalLoad Vertical downforce on wheel Fz (N)
   * @param coefLong Longitudinal Pacejka coefficients
   * @param coefLat Lateral Pacejka coefficients
   * @param frictionMultiplier Surface friction multiplier (1.0 = asphalt, 0.35 = grass, etc.)
   * @param applyCombinedSlip Apply the friction ellipse here. Pass false when the caller clamps
   *   fx afterwards and applies {@link applyFrictionEllipse} itself.
   * @param loadSensitivityRefFz Nominal corner weight Fz0 (N) enabling non-linear tire load sensitivity.
   * @param camberGripFactor Lateral grip multiplier from dynamic wheel camber [0.92 .. 1.05].
   */
  static computeForces(
    vx: number,
    vy: number,
    wheelAngularVelocity: number,
    tireRadius: number,
    normalLoad: number,
    coefLong: PacejkaCoefficients,
    coefLat: PacejkaCoefficients,
    frictionMultiplier: number = 1.0,
    applyCombinedSlip: boolean = true,
    loadSensitivityRefFz?: number,
    camberGripFactor: number = 1.0
  ): TireForces {
    if (normalLoad <= 1.0) {
      return { fx: 0, fy: 0, slipRatio: 0, slipAngle: 0 };
    }

    const rw = wheelAngularVelocity * tireRadius;
    const absVx = Math.abs(vx);
    const maxV = Math.max(absVx, Math.abs(rw), 0.1);

    // Longitudinal slip ratio kappa = (rw - vx) / max(|vx|, |rw|)
    const slipRatio = (rw - vx) / maxV;

    // Lateral slip angle alpha = -atan2(vy, |vx|)
    // (using small velocity threshold to avoid singularity at standstill)
    const slipAngle = -Math.atan2(vy, Math.max(absVx, 1.0));

    const loadFactor = this.computeLoadSensitivityFactor(normalLoad, loadSensitivityRefFz);
    const effectiveLongMult = frictionMultiplier * loadFactor;
    const effectiveLatMult = frictionMultiplier * loadFactor * camberGripFactor;

    // Pure slip forces scaled by surface friction, non-linear load sensitivity, and camber
    let fx = this.evaluatePacejka(slipRatio, normalLoad, coefLong, effectiveLongMult);
    let fy = this.evaluatePacejka(slipAngle, normalLoad, coefLat, effectiveLatMult);

    if (applyCombinedSlip) {
      const combined = this.applyFrictionEllipse(
        fx,
        fy,
        normalLoad,
        coefLong,
        coefLat,
        frictionMultiplier,
        loadSensitivityRefFz,
        camberGripFactor
      );
      fx = combined.fx;
      fy = combined.fy;
    }

    return {
      fx,
      fy,
      slipRatio,
      slipAngle,
    };
  }

  /**
   * Combined-slip friction ellipse: (fx / fxMax)^2 + (fy / fyMax)^2 <= 1.
   * Call this with the longitudinal force the tire actually transmits (after drive-torque and
   * brake-caliper limits), otherwise lateral grip is cut for traction that never reaches the road.
   */
  static applyFrictionEllipse(
    fx: number,
    fy: number,
    normalLoad: number,
    coefLong: PacejkaCoefficients,
    coefLat: PacejkaCoefficients,
    frictionMultiplier: number = 1.0,
    loadSensitivityRefFz?: number,
    camberGripFactor: number = 1.0
  ): { fx: number; fy: number } {
    const loadFactor = this.computeLoadSensitivityFactor(normalLoad, loadSensitivityRefFz);
    const fxMax = coefLong.D * normalLoad * frictionMultiplier * loadFactor;
    const fyMax = coefLat.D * normalLoad * frictionMultiplier * loadFactor * camberGripFactor;
    if (fxMax > 0 && fyMax > 0) {
      const qx = fx / fxMax;
      const qy = fy / fyMax;
      const combined = Math.sqrt(qx * qx + qy * qy);
      if (combined > 1.0) {
        return { fx: fx / combined, fy: fy / combined };
      }
    }
    return { fx, fy };
  }
}
