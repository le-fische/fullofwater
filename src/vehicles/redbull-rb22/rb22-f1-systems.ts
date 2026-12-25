import type { CarProfile, VehicleTelemetry } from '../../common/types';
import { clamp } from '../../common/math';
import type { ActiveAeroOverride } from '../../host/physics/aero';

export type ErsMode = 'harvest' | 'balanced' | 'attack';

export interface Rb22SystemsStepInput {
  speedKmh: number;
  throttle: number;
  brake: number;
  steerAngleDeg: number;
  lateralG: number;
  gear: number;
  rearWheelOmega: number;
}

export interface Rb22SystemsStepOutput {
  activeAero: ActiveAeroOverride;
  mgukWheelTorqueNm: number;
  isBrakingHarvest: boolean;
  activeAeroMode: 'corner' | 'straightline';
  flapOpen: number;
  batterySoc: number;
  deployKw: number;
  harvestKw: number;
  isHarvesting: boolean;
  ersMode: ErsMode;
  boostActive: boolean;
  lapHarvestRemainingMj: number;
}

export class Rb22F1Systems {
  private readonly activeAeroCfg: NonNullable<CarProfile['activeAero']>;
  private readonly ersCfg: NonNullable<CarProfile['ers']>;

  private requestedStraightline = false;
  private flapOpen = 0;

  private ersMode: ErsMode = 'balanced';
  private boostOverride = false;
  private batteryEnergyMj: number;
  private lapHarvestedMj = 0;

  private lastDeployKw = 0;
  private lastHarvestKw = 0;
  private lastIsHarvesting = false;

  // Reusable zero-allocation step output
  private readonly activeAeroOut: ActiveAeroOverride = {
    dragReduction: 0,
    downforceReduction: 0,
    aeroBalanceDelta: 0,
  };

  private readonly stepOut: Rb22SystemsStepOutput = {
    activeAero: this.activeAeroOut,
    mgukWheelTorqueNm: 0,
    isBrakingHarvest: false,
    activeAeroMode: 'corner',
    flapOpen: 0,
    batterySoc: 1,
    deployKw: 0,
    harvestKw: 0,
    isHarvesting: false,
    ersMode: 'balanced',
    boostActive: false,
    lapHarvestRemainingMj: 8.5,
  };

  constructor(profile: CarProfile) {
    this.activeAeroCfg = profile.activeAero ?? {
      straightlineDragReduction: 0.4,
      straightlineDownforceReduction: 0.44,
      aeroBalanceDelta: -0.005,
      minSpeedKmh: 80,
      maxSteerDeg: 5.5,
      maxLateralG: 1.85,
      openTimeS: 0.22,
      closeTimeS: 0.12,
    };
    this.ersCfg = profile.ers ?? {
      batteryCapacityMj: 4.0,
      maxLapHarvestMj: 8.5,
      maxDeployKw: 350,
      maxHarvestKw: 350,
      standardTaperStartKmh: 290,
      standardTaperEndKmh: 355,
      overtakeHoldKmh: 337,
      overtakeTaperEndKmh: 368,
      maxMgukWheelTorqueNm: 3800,
    };
    this.batteryEnergyMj = this.ersCfg.batteryCapacityMj;
    this.stepOut.lapHarvestRemainingMj = this.ersCfg.maxLapHarvestMj;
  }

  public toggleStraightlineMode(): boolean {
    this.requestedStraightline = !this.requestedStraightline;
    return this.requestedStraightline;
  }

  public setStraightlineMode(active: boolean): void {
    this.requestedStraightline = active;
  }

  public isStraightlineRequested(): boolean {
    return this.requestedStraightline;
  }

  public setErsMode(mode: ErsMode): void {
    this.ersMode = mode;
  }

  public getErsMode(): ErsMode {
    return this.ersMode;
  }

  public setBoostOverride(active: boolean): void {
    this.boostOverride = active;
  }

  public isBoostOverrideActive(): boolean {
    return this.boostOverride;
  }

  public getBatterySoc(): number {
    return clamp(this.batteryEnergyMj / Math.max(0.01, this.ersCfg.batteryCapacityMj), 0, 1);
  }

  public setBatteryEnergyMj(energyMj: number): void {
    this.batteryEnergyMj = clamp(energyMj, 0, this.ersCfg.batteryCapacityMj);
  }

  public onNewLap(): void {
    this.lapHarvestedMj = 0;
  }

  public resetTransient(): void {
    this.requestedStraightline = false;
    this.flapOpen = 0;
    this.boostOverride = false;
    this.lastDeployKw = 0;
    this.lastHarvestKw = 0;
    this.lastIsHarvesting = false;
  }

  public reset(): void {
    this.resetTransient();
    this.ersMode = 'balanced';
    this.batteryEnergyMj = this.ersCfg.batteryCapacityMj;
    this.lapHarvestedMj = 0;
  }

  private static taperFactor(speedKmh: number, startKmh: number, endKmh: number): number {
    if (speedKmh <= startKmh) return 1.0;
    if (speedKmh >= endKmh) return 0.0;
    return (endKmh - speedKmh) / Math.max(1.0, endKmh - startKmh);
  }

  public step(dt: number, input: Rb22SystemsStepInput): Rb22SystemsStepOutput {
    const absSpeedKmh = Math.abs(input.speedKmh);
    const aeroCfg = this.activeAeroCfg;
    const ersCfg = this.ersCfg;

    // 1. 2026 FIA Active Aero (Z-Mode Corner <-> X-Mode Straightline)
    if (this.requestedStraightline) {
      const shouldCancel =
        input.brake > 0.08 ||
        absSpeedKmh < aeroCfg.minSpeedKmh ||
        (Math.abs(input.steerAngleDeg) > aeroCfg.maxSteerDeg && absSpeedKmh > 140) ||
        Math.abs(input.lateralG) > aeroCfg.maxLateralG ||
        input.gear <= 0;
      if (shouldCancel) {
        this.requestedStraightline = false;
      }
    }

    if (this.requestedStraightline) {
      const openRate = dt / Math.max(0.02, aeroCfg.openTimeS);
      this.flapOpen = clamp(this.flapOpen + openRate, 0, 1);
    } else {
      const closeRate = dt / Math.max(0.02, aeroCfg.closeTimeS);
      this.flapOpen = clamp(this.flapOpen - closeRate, 0, 1);
    }

    this.activeAeroOut.dragReduction = this.flapOpen * aeroCfg.straightlineDragReduction;
    this.activeAeroOut.downforceReduction = this.flapOpen * aeroCfg.straightlineDownforceReduction;
    this.activeAeroOut.aeroBalanceDelta = this.flapOpen * (aeroCfg.aeroBalanceDelta ?? 0);

    // 2. 2026 50/50 Hybrid ERS & Boost / Overtake Deployment
    let deployKw = 0;
    let harvestKw = 0;
    let mgukWheelTorqueNm = 0;
    let isBrakingHarvest = false;

    const minAvailMj = 0.005;
    const isDeployingThrottle = input.throttle > 0.05 && input.gear > 0;
    const isBoostDeploying = this.boostOverride && isDeployingThrottle && this.batteryEnergyMj > minAvailMj;

    if (isDeployingThrottle && this.batteryEnergyMj > minAvailMj) {
      let targetKw = 0;
      if (this.boostOverride) {
        targetKw =
          ersCfg.maxDeployKw *
          Rb22F1Systems.taperFactor(absSpeedKmh, ersCfg.overtakeHoldKmh, ersCfg.overtakeTaperEndKmh) *
          input.throttle;
      } else if (this.ersMode === 'attack') {
        targetKw =
          ersCfg.maxDeployKw *
          Rb22F1Systems.taperFactor(absSpeedKmh, ersCfg.standardTaperStartKmh, ersCfg.standardTaperEndKmh) *
          input.throttle;
      } else if (this.ersMode === 'balanced') {
        targetKw =
          260 *
          Rb22F1Systems.taperFactor(absSpeedKmh, ersCfg.standardTaperStartKmh, 345) *
          input.throttle;
      } else {
        targetKw = 120 * Rb22F1Systems.taperFactor(absSpeedKmh, 140, 190) * input.throttle;
      }

      if (targetKw > 0.1 && dt > 0) {
        const reqMj = (targetKw * 1000 * dt) / 1_000_000;
        const availMj = Math.max(0, this.batteryEnergyMj - 0.001);
        const usedMj = Math.min(reqMj, availMj);
        this.batteryEnergyMj -= usedMj;
        deployKw = (usedMj * 1_000_000) / (1000 * dt);
        mgukWheelTorqueNm = clamp(
          (deployKw * 1000) / Math.max(Math.abs(input.rearWheelOmega), 18),
          0,
          ersCfg.maxMgukWheelTorqueNm
        );
      }

      // Super-clipping harvest on straights when in harvest mode above 290 km/h
      if (
        this.ersMode === 'harvest' &&
        !this.boostOverride &&
        absSpeedKmh > 290 &&
        this.batteryEnergyMj < ersCfg.batteryCapacityMj * 0.98 &&
        this.lapHarvestedMj < ersCfg.maxLapHarvestMj &&
        dt > 0
      ) {
        const clipTargetKw = 110;
        const reqHarvestMj = (clipTargetKw * 1000 * dt) / 1_000_000;
        const roomBattery = Math.max(0, ersCfg.batteryCapacityMj - this.batteryEnergyMj);
        const roomLap = Math.max(0, ersCfg.maxLapHarvestMj - this.lapHarvestedMj);
        const harvestedMj = Math.min(reqHarvestMj, roomBattery, roomLap);
        if (harvestedMj > 0) {
          this.batteryEnergyMj += harvestedMj;
          this.lapHarvestedMj += harvestedMj;
          harvestKw = (harvestedMj * 1_000_000) / (1000 * dt);
          mgukWheelTorqueNm -= clamp(
            (harvestKw * 1000) / Math.max(Math.abs(input.rearWheelOmega), 22),
            0,
            ersCfg.maxMgukWheelTorqueNm * 0.45
          );
        }
      }
    } else if (
      absSpeedKmh > 35 &&
      this.batteryEnergyMj < ersCfg.batteryCapacityMj - 0.001 &&
      this.lapHarvestedMj < ersCfg.maxLapHarvestMj &&
      dt > 0
    ) {
      const lowSpeedFade = clamp((absSpeedKmh - 35) / 25, 0, 1);
      let targetHarvestKw = 0;
      let maxHarvestTorqueNm = ersCfg.maxMgukWheelTorqueNm * 0.65;

      if (input.brake > 0.05) {
        isBrakingHarvest = true;
        targetHarvestKw = ersCfg.maxHarvestKw * clamp(input.brake * 1.25, 0.25, 1.0) * lowSpeedFade;
      } else if (input.throttle < 0.08 && input.gear > 0) {
        // Gentle progressive coast lift-off harvest tapered by speed and steering angle
        // so mid-corner lifts never lock the rear axle.
        const coastSpeedFade = clamp((absSpeedKmh - 65) / 110, 0, 1);
        const steerFade = clamp(1.0 - Math.abs(input.steerAngleDeg) / 7.5, 0.25, 1.0);
        const coastCapKw = this.ersMode === 'harvest' ? 75 : this.ersMode === 'balanced' ? 45 : 22;
        targetHarvestKw = coastCapKw * coastSpeedFade * steerFade;
        maxHarvestTorqueNm = 420;
      }

      if (targetHarvestKw > 0.1) {
        const reqHarvestMj = (targetHarvestKw * 1000 * dt) / 1_000_000;
        const roomBattery = Math.max(0, ersCfg.batteryCapacityMj - this.batteryEnergyMj);
        const roomLap = Math.max(0, ersCfg.maxLapHarvestMj - this.lapHarvestedMj);
        const harvestedMj = Math.min(reqHarvestMj, roomBattery, roomLap);
        if (harvestedMj > 0) {
          this.batteryEnergyMj += harvestedMj;
          this.lapHarvestedMj += harvestedMj;
          harvestKw = (harvestedMj * 1_000_000) / (1000 * dt);
          mgukWheelTorqueNm = -clamp(
            (harvestKw * 1000) / Math.max(Math.abs(input.rearWheelOmega), 22),
            0,
            maxHarvestTorqueNm
          );
        }
      }
    }

    this.lastDeployKw = deployKw;
    this.lastHarvestKw = harvestKw;
    this.lastIsHarvesting = harvestKw > 25;

    const out = this.stepOut;
    out.mgukWheelTorqueNm = mgukWheelTorqueNm;
    out.isBrakingHarvest = isBrakingHarvest;
    out.activeAeroMode = this.requestedStraightline || this.flapOpen > 0.2 ? 'straightline' : 'corner';
    out.flapOpen = this.flapOpen;
    out.batterySoc = this.getBatterySoc();
    out.deployKw = deployKw;
    out.harvestKw = harvestKw;
    out.isHarvesting = this.lastIsHarvesting;
    out.ersMode = this.ersMode;
    out.boostActive = isBoostDeploying;
    out.lapHarvestRemainingMj = Math.max(0, ersCfg.maxLapHarvestMj - this.lapHarvestedMj);
    return out;
  }

  public populateTelemetry(target: VehicleTelemetry): void {
    target.activeAeroMode = this.requestedStraightline || this.flapOpen > 0.2 ? 'straightline' : 'corner';
    target.activeAeroFlapOpen = Number(this.flapOpen.toFixed(3));
    target.ersBatterySoc = Number(this.getBatterySoc().toFixed(4));
    target.ersDeployKw = Math.round(this.lastDeployKw);
    target.ersHarvestKw = Math.round(this.lastHarvestKw);
    target.ersHarvesting = this.lastIsHarvesting;
    target.ersMode = this.ersMode;
    target.ersBoostActive = this.boostOverride && this.lastDeployKw > 1;
    target.ersLapHarvestRemainingMj = Number(
      Math.max(0, this.ersCfg.maxLapHarvestMj - this.lapHarvestedMj).toFixed(3)
    );
  }
}
