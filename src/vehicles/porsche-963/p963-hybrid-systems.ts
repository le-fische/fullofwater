import type { CarProfile, VehicleTelemetry } from '../../common/types';
import { clamp } from '../../common/math';
import type { ErsMode } from '../redbull-rb22/rb22-f1-systems';

export interface P963HybridStepInput {
  speedKmh: number;
  throttle: number;
  brake: number;
  steerAngleDeg: number;
  lateralG: number;
  gear: number;
  rearWheelOmega: number;
}

export interface P963HybridStepOutput {
  mgukWheelTorqueNm: number;
  isBrakingHarvest: boolean;
  batterySoc: number;
  deployKw: number;
  harvestKw: number;
  isHarvesting: boolean;
  ersMode: ErsMode;
  boostActive: boolean;
  lapHarvestRemainingMj: number;
}

/**
 * Spec FIA LMDh Bosch rear-axle MGU-K hybrid controller for the Porsche 963.
 * - 1.35 kWh (4.86 MJ) Williams Advanced Engineering battery
 * - 50 kW FIA-capped continuous deploy (68 kW short push-to-deploy trim)
 * - Up to 200 kW rear braking regeneration blended via electronic BBW
 * - No active aero flaps (fixed FIA Hypercar homologated bodywork)
 */
export class P963HybridSystems {
  private readonly ersCfg: NonNullable<CarProfile['ers']>;
  private readonly pushBoostKw = 68;

  private ersMode: ErsMode = 'balanced';
  private boostOverride = false;
  private batteryEnergyMj: number;
  private lapHarvestedMj = 0;

  private lastDeployKw = 0;
  private lastHarvestKw = 0;
  private lastIsHarvesting = false;

  private readonly stepOut: P963HybridStepOutput = {
    mgukWheelTorqueNm: 0,
    isBrakingHarvest: false,
    batterySoc: 1,
    deployKw: 0,
    harvestKw: 0,
    isHarvesting: false,
    ersMode: 'balanced',
    boostActive: false,
    lapHarvestRemainingMj: 9.0,
  };

  constructor(profile: CarProfile) {
    this.ersCfg = profile.ers ?? {
      batteryCapacityMj: 4.86,
      maxLapHarvestMj: 9.0,
      maxDeployKw: 50,
      maxHarvestKw: 200,
      standardTaperStartKmh: 325,
      standardTaperEndKmh: 344,
      overtakeHoldKmh: 334,
      overtakeTaperEndKmh: 348,
      maxMgukWheelTorqueNm: 1150,
    };
    this.batteryEnergyMj = this.ersCfg.batteryCapacityMj;
    this.stepOut.lapHarvestRemainingMj = this.ersCfg.maxLapHarvestMj;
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

  /**
   * Clears transient actuation state on track recovery respawn while preserving
   * battery SoC and selected hybrid map.
   */
  public resetTransient(): void {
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

  public step(dt: number, input: P963HybridStepInput): P963HybridStepOutput {
    const absSpeedKmh = Math.abs(input.speedKmh);
    const ersCfg = this.ersCfg;

    let deployKw = 0;
    let harvestKw = 0;
    let mgukWheelTorqueNm = 0;
    let isBrakingHarvest = false;

    const minAvailMj = 0.005;
    const isDeployingThrottle = input.throttle > 0.05 && input.gear > 0;
    const isBoostDeploying = this.boostOverride && isDeployingThrottle && this.batteryEnergyMj > minAvailMj;

    // LMDh rules allow electric deployment smoothly off pit-lane speed (no rear wheelspin spikes)
    const lowSpeedRamp = clamp((absSpeedKmh - 20) / 45, 0.25, 1.0);

    if (isDeployingThrottle && this.batteryEnergyMj > minAvailMj) {
      let targetKw = 0;
      if (this.boostOverride) {
        targetKw =
          this.pushBoostKw *
          P963HybridSystems.taperFactor(absSpeedKmh, ersCfg.overtakeHoldKmh, ersCfg.overtakeTaperEndKmh) *
          input.throttle *
          lowSpeedRamp;
      } else if (this.ersMode === 'attack') {
        targetKw =
          ersCfg.maxDeployKw *
          P963HybridSystems.taperFactor(absSpeedKmh, ersCfg.standardTaperStartKmh, ersCfg.standardTaperEndKmh) *
          input.throttle *
          lowSpeedRamp;
      } else if (this.ersMode === 'balanced') {
        targetKw =
          40 *
          P963HybridSystems.taperFactor(absSpeedKmh, ersCfg.standardTaperStartKmh, ersCfg.standardTaperEndKmh) *
          input.throttle *
          lowSpeedRamp;
      } else {
        // Harvest mode: modest low-speed traction fill only, conserving charge
        targetKw =
          25 * P963HybridSystems.taperFactor(absSpeedKmh, 140, 210) * input.throttle * lowSpeedRamp;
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
    } else if (
      absSpeedKmh > 30 &&
      this.batteryEnergyMj < ersCfg.batteryCapacityMj - 0.001 &&
      this.lapHarvestedMj < ersCfg.maxLapHarvestMj &&
      dt > 0
    ) {
      const lowSpeedFade = clamp((absSpeedKmh - 30) / 25, 0, 1);
      let targetHarvestKw = 0;
      let maxHarvestTorqueNm = ersCfg.maxMgukWheelTorqueNm * 0.85;

      if (input.brake > 0.05) {
        isBrakingHarvest = true;
        targetHarvestKw = ersCfg.maxHarvestKw * clamp(input.brake * 1.25, 0.25, 1.0) * lowSpeedFade;
      } else if (input.throttle < 0.08 && input.gear > 0) {
        const coastSpeedFade = clamp((absSpeedKmh - 65) / 110, 0, 1);
        const steerFade = clamp(1.0 - Math.abs(input.steerAngleDeg) / 7.5, 0.3, 1.0);
        const coastCapKw = this.ersMode === 'harvest' ? 45 : this.ersMode === 'balanced' ? 28 : 14;
        targetHarvestKw = coastCapKw * coastSpeedFade * steerFade;
        maxHarvestTorqueNm = 260;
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
    this.lastIsHarvesting = harvestKw > 20;

    const out = this.stepOut;
    out.mgukWheelTorqueNm = mgukWheelTorqueNm;
    out.isBrakingHarvest = isBrakingHarvest;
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
    // Explicit no active aero for fixed-bodywork LMDh Hypercar
    target.activeAeroMode = undefined;
    target.activeAeroFlapOpen = undefined;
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
