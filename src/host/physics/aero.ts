import { CarProfile } from '../../common/types';
import { clamp } from '../../common/math';
import { getDefaultRideHeightsForClass } from '../../common/car-setup';
import { SlipstreamState } from './multiplayer-physics';

export interface ActiveAeroOverride {
  dragReduction: number;
  downforceReduction: number;
  aeroBalanceDelta?: number;
}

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

  private isFormulaClass(): boolean {
    const cls = (this.profile.class || '').toUpperCase();
    return cls.includes('F1') || cls.includes('FORMULA') || Boolean(this.profile.activeAero);
  }

  private isHypercarClass(): boolean {
    const cls = (this.profile.class || '').toUpperCase();
    return cls.includes('HYPERCAR') || cls.includes('GTP') || cls.includes('LMDH');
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
    rideState?: { frontHeightMm: number; rearHeightMm: number },
    activeAero?: ActiveAeroOverride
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

    if (activeAero) {
      cdA *= 1.0 - clamp(activeAero.dragReduction, 0, 0.75);
      clA *= 1.0 - clamp(activeAero.downforceReduction, 0, 0.75);
    }

    const isF1 = this.isFormulaClass();
    const isHypercar = !isF1 && this.isHypercarClass();
    const speedKmh = Math.abs(forwardSpeedMs) * 3.6;
    const activeFlapFrac = clamp(activeAero?.downforceReduction ?? 0, 0, 1);
    const cornerModeFactor = drsActive ? 0 : clamp(1.0 - activeFlapFrac / 0.25, 0, 1);
    let lowSpeedGainN = 0;
    if (isF1 && cornerModeFactor > 0.001) {
      // Calibrated F1 Corner Mode aero gain tapering cleanly to 0 in X-Mode/DRS:
      // +15% low/mid-speed ClA boost (60 -> 240 km/h) plus a mild progressive suction gain
      // ramping 18 -> 70 km/h and tapering out 200 -> 350 km/h so high-speed v^2 dominates.
      const lowMidClBoost = 1.0 + 0.15 * cornerModeFactor * clamp(1.0 - (speedKmh - 60) / 180, 0, 1);
      clA *= lowMidClBoost;

      const rampIn = clamp((speedKmh - 18) / 52, 0, 1);
      const rampOut = clamp(1.0 - (speedKmh - 200) / 150, 0, 1);
      lowSpeedGainN =
        this.profile.chassis.massKg * 9.81 * 0.30 * rampIn * rampOut * clamp(wingClFactor, 0.7, 1.4) * cornerModeFactor;
    } else if (isHypercar) {
      // Mild low-speed ground-effect floor bite in hairpins & slow chicanes only;
      // tapers completely to 0 by 145 km/h so medium and high-speed aero remain pure v^2.
      const rampIn = clamp((speedKmh - 18) / 37, 0, 1);
      const rampOut = clamp(1.0 - (speedKmh - 95) / 50, 0, 1);
      lowSpeedGainN =
        this.profile.chassis.massKg * 9.81 * 0.07 * rampIn * rampOut * clamp(wingClFactor, 0.7, 1.4);
    }

    if (slipstream && slipstream.strength > 0.001) {
      cdA *= Math.max(0.5, 1.0 - slipstream.dragReduction);
    }

    const totalDownforce = dynamicPressure * clA + lowSpeedGainN;
    const totalDrag = dynamicPressure * cdA;

    // Wing shifts balance rearward; splitter & rake shift aero balance forward
    const rawFrontFrac = clamp(
      this.profile.aero.aeroBalanceFront - wingDelta * 0.003 + splitterDelta * 0.008 + rakeDeltaMm * 0.003 + (activeAero?.aeroBalanceDelta ?? 0),
      0.34,
      0.54
    );

    // Front diffuser stall guard: ground-effect F1 floors run cleanly down to 26 mm; Hypercars down to 30 mm
    const stallStartMm = isF1 ? 26 : isHypercar ? 30 : 40;
    const stallFloorMm = isF1 ? 18 : isHypercar ? 20 : 28;
    const frontStallFactor =
      frontHeightMm < stallStartMm
        ? clamp(0.78 + ((frontHeightMm - stallFloorMm) / Math.max(1, stallStartMm - stallFloorMm)) * 0.22, 0.78, 1.0)
        : 1.0;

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
