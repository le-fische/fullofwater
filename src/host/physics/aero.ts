import { CarProfile } from '../../common/types';
import { clamp } from '../../common/math';
import { getDefaultRideHeightsForClass } from '../../common/car-setup';
import { SlipstreamState } from './multiplayer-physics';

export interface AeroForces {
  downforceFrontN: number;
  downforceRearN: number;
  totalDownforceN: number;
  dragForceN: number;
  aeroBalanceFront: number;
}

export class Aerodynamics {
  private profile: CarProfile;
  private airDensity = 1.225; // kg/m^3 at sea level
  private rearWingAngleDeg = 10.0; // Baseline 10.0 deg
  private frontSplitterClicks = 3; // Baseline 3 clicks (0..8)
  private totalBrakeDuctClicks = 6; // Baseline front 3 + rear 3 (0..12)
  private baseFrontHeightMm: number;
  private baseRearHeightMm: number;

  constructor(profile: CarProfile) {
    this.profile = profile;
    const baseHeights = getDefaultRideHeightsForClass(profile.class);
    this.baseFrontHeightMm = baseHeights.frontMm;
    this.baseRearHeightMm = baseHeights.rearMm;
  }

  /**
   * Adjusts rear wing angle of attack (0.0° Monza low-drag to 20.0° high-downforce).
   * Baseline homologation is 10.0°.
   */
  public setRearWingAngleDeg(angleDeg: number): void {
    this.rearWingAngleDeg = clamp(angleDeg, 0.0, 20.0);
  }

  public getRearWingAngleDeg(): number {
    return this.rearWingAngleDeg;
  }

  public setFrontSplitterClicks(clicks: number): void {
    this.frontSplitterClicks = clamp(Math.round(clicks), 0, 8);
  }

  public setBrakeDuctDragClicks(totalClicks: number): void {
    this.totalBrakeDuctClicks = clamp(Math.round(totalClicks), 0, 12);
  }

  /**
   * Computes aerodynamic downforce, drag, and front aero balance from forward velocity (m/s),
   * live ride heights (rake), splitter, wing, ducts, DRS, and peer wake slipstream.
   */
  computeForces(
    forwardSpeedMs: number,
    drsActive = false,
    slipstream?: SlipstreamState,
    rideState?: { frontHeightMm: number; rearHeightMm: number }
  ): AeroForces {
    const v2 = forwardSpeedMs * forwardSpeedMs;
    const dynamicPressure = 0.5 * this.airDensity * v2;

    const wingDelta = this.rearWingAngleDeg - 10.0;
    const splitterDelta = this.frontSplitterClicks - 3;
    const frontHeightMm = rideState?.frontHeightMm ?? this.baseFrontHeightMm;
    const rearHeightMm = rideState?.rearHeightMm ?? this.baseRearHeightMm;
    const baseRakeMm = this.baseRearHeightMm - this.baseFrontHeightMm;
    const liveRakeMm = rearHeightMm - frontHeightMm;
    const rakeDeltaMm = liveRakeMm - baseRakeMm;

    const wingClFactor = 1.0 + wingDelta * 0.032 + splitterDelta * 0.012;
    const wingCdFactor = 1.0 + wingDelta * 0.022 + splitterDelta * 0.006 + (this.totalBrakeDuctClicks - 6) * 0.0035;
    const rakeClFactor = 1.0 + clamp(rakeDeltaMm * 0.004, -0.08, 0.10);

    let clA = this.profile.aero.downforceClA * wingClFactor * rakeClFactor;
    let cdA = this.profile.aero.dragCdA * wingCdFactor;

    if (drsActive && this.profile.aero.drs) {
      cdA *= 1.0 - this.profile.aero.drs.dragReduction;
      clA *= 1.0 - this.profile.aero.drs.downforceReduction;
    }

    if (slipstream && slipstream.strength > 0.001) {
      cdA *= Math.max(0.5, 1.0 - slipstream.dragReduction);
    }

    const totalDownforce = dynamicPressure * clA;
    const totalDrag = dynamicPressure * cdA;

    // Wing shifts balance rearward; splitter & rake shift aero balance forward
    const rawFrontFrac = clamp(
      this.profile.aero.aeroBalanceFront - wingDelta * 0.003 + splitterDelta * 0.008 + rakeDeltaMm * 0.003,
      0.34,
      0.54
    );

    // Front diffuser stall guard when nose runs extremely low (< 40 mm)
    const frontStallFactor = frontHeightMm < 40 ? clamp(0.78 + ((frontHeightMm - 28) / 12) * 0.22, 0.78, 1.0) : 1.0;

    const frontFrac = clamp(rawFrontFrac * frontStallFactor, 0.30, 0.54);
    const rearFrac = 1.0 - frontFrac;

    let downforceFrontN = totalDownforce * frontFrac;
    let downforceRearN = totalDownforce * rearFrac;

    if (slipstream && slipstream.strength > 0.001) {
      downforceFrontN *= Math.max(0.60, 1.0 - slipstream.frontDownforceLoss);
      downforceRearN *= Math.max(0.75, 1.0 - slipstream.rearDownforceLoss);
    }

    const sumDownforce = downforceFrontN + downforceRearN;
    const aeroBalanceFront = sumDownforce > 1e-3 ? downforceFrontN / sumDownforce : frontFrac;

    return {
      downforceFrontN,
      downforceRearN,
      totalDownforceN: sumDownforce,
      dragForceN: totalDrag,
      aeroBalanceFront,
    };
  }
}
