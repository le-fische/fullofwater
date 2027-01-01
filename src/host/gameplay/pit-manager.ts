import * as THREE from 'three';
import {
  CircuitPitLaneConfig,
  isDistanceInWrappedRange,
} from '../../common/circuit-features';
import type { CarSetup } from '../../common/types';
import { convertSpeed, speedUnitLabel } from '../../common/units';
import type { GarageBaySpec } from '../render/modular-trackside-assets';

const AUTO_LIMITER_STORAGE_KEY = 'fow_auto_pit_limiter';

export type PitSeries = 'f1' | 'wec' | 'imsa' | 'open';
export function pitSeries(mode: string | undefined, formula: boolean): PitSeries {
  return formula ? 'f1' : mode === 'wec' || mode === 'imsa' ? mode : 'open';
}

export interface PitStopPlan {
  series?: PitSeries;
  changeTires: boolean;
  compound: CarSetup['tireCompound'];
  refuelLiters: number; // 0 = no refuel; >0 = target liters to add/fill up to tank capacity
  repairAndCool: boolean;
  repairSeconds?: number;
}

export interface PitPenaltyEvent {
  seconds: number;
  overspeedKmh: number;
  isQualifyingInvalidation: boolean;
  message: string;
}

export interface PitLaneState {
  inPitLane: boolean;
  inSpeedZone: boolean;
  inGarageBay: boolean;
  garageBayNumber: number | null;
  limiterActive: boolean;
  autoLimiterEnabled: boolean;
  speedLimitKmh: number;
  isSpeeding: boolean;
  overspeedKmh: number;
  totalPenaltySec: number;
  speedingInfractionCount: number;
  pitStopActive: boolean;
  pitStopRemainingSec: number;
  pitStopTotalSec: number;
  estimatedServiceSec: number;
  servicedThisVisit: boolean;
  plan: PitStopPlan;
  litresPerLap?: number;
  boxNumber?: number;
  statusLabel: string | undefined;
  lastPenaltyMessage: string | null;
}

export interface PitLaneUpdateInput {
  carPos: THREE.Vector3;
  speedKmh: number;
  trackDistM: number;
  totalTrackLengthM: number;
  inPitLane: boolean;
  inGarageBay?: boolean;
  pitConfig?: CircuitPitLaneConfig;
  assignedGarage?: GarageBaySpec | null;
  assignedPitBoxPos?: THREE.Vector3 | null;
  sessionMode?: string;
  tankSpaceL?: number;
  litresPerLap?: number;
  boxNumber?: number;
}

export interface PitLaneManagerOptions {
  defaultCompound?: CarSetup['tireCompound'];
  onPenalty?: (event: PitPenaltyEvent) => void;
  onServiceComplete?: (plan: PitStopPlan) => void;
}

export function computeEstimatedServiceSec(plan: PitStopPlan): number {
  // Game estimates. WEC refuelling requires the car to be on its wheels.
  const tyres = plan.changeTires ? (plan.series==='f1' ? 2.5 : plan.series==='wec' ? 14 : 10) : 0;
  const fuel = plan.series==='f1' || plan.refuelLiters<=0 ? 0 : 1.5+plan.refuelLiters/2.5;
  const work = plan.series==='wec' ? tyres+fuel : Math.max(tyres,fuel);
  return Number((work+(plan.repairAndCool ? 2+(plan.repairSeconds ?? 0) : 0)).toFixed(1));
}

export class PitLaneManager {
  private autoLimiterEnabled = false;
  private manualLimiterOn = false;
  private plan: PitStopPlan;
  private servicePlan!: PitStopPlan;
  penaltiesEnabled = true;
  private totalPenaltySec = 0;
  private speedingInfractionCount = 0;
  private lastPenaltyMessage: string | null = null;

  private overspeedDurationSec = 0;
  private visitSeverity: 'none' | 'mild' | 'severe' = 'none';
  private servicedThisVisit = false;
  private pitStopActive = false;
  private pitStopRemainingSec = 0;
  private pitStopTotalSec = 0;

  private lastState: PitLaneState;
  private onPenalty?: (event: PitPenaltyEvent) => void;
  private onServiceComplete?: (plan: PitStopPlan) => void;

  constructor(options: PitLaneManagerOptions = {}) {
    this.onPenalty = options.onPenalty;
    this.onServiceComplete = options.onServiceComplete;
    this.plan = {
      changeTires: true,
      compound: options.defaultCompound ?? 'slick_medium',
      refuelLiters: 40,
      repairAndCool: true,
    };

    try {
      const saved =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem(AUTO_LIMITER_STORAGE_KEY)
          : null;
      this.autoLimiterEnabled = saved === 'true';
    } catch {
      this.autoLimiterEnabled = false;
    }

    this.lastState = this.buildState(false, false, false, null, 60, false, 0, undefined);
  }

  public isAutoPitLimiterEnabled(): boolean {
    return this.autoLimiterEnabled;
  }

  public setAutoPitLimiter(enabled: boolean): void {
    this.autoLimiterEnabled = Boolean(enabled);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(AUTO_LIMITER_STORAGE_KEY, this.autoLimiterEnabled ? 'true' : 'false');
      }
    } catch {
      // Headless / restricted storage environment
    }
    this.lastState = {
      ...this.lastState,
      autoLimiterEnabled: this.autoLimiterEnabled,
    };
  }

  public toggleAutoPitLimiter(): boolean {
    this.setAutoPitLimiter(!this.autoLimiterEnabled);
    return this.autoLimiterEnabled;
  }

  public setManualLimiter(active: boolean): void {
    this.manualLimiterOn = Boolean(active);
    if (!this.autoLimiterEnabled) {
      this.lastState = {
        ...this.lastState,
        limiterActive: this.manualLimiterOn,
      };
    }
  }

  public toggleManualLimiter(): boolean {
    if (this.autoLimiterEnabled) {
      // Allow emergency manual override even when auto is preferred
      this.autoLimiterEnabled = false;
      this.manualLimiterOn = !this.lastState.limiterActive;
    } else {
      this.manualLimiterOn = !this.manualLimiterOn;
    }
    this.lastState = {
      ...this.lastState,
      limiterActive: this.manualLimiterOn,
    };
    return this.manualLimiterOn;
  }

  public configure(series: PitSeries, compound: PitStopPlan['compound']) {
    this.plan = { series, changeTires:true, compound, refuelLiters:0, repairAndCool:false };
    this.updatePlan({});
  }

  public getPlan(): PitStopPlan {
    return { ...this.plan };
  }

  public updatePlan(partial: Partial<PitStopPlan>): PitStopPlan {
    if (this.pitStopActive) return this.getPlan();
    this.plan = {
      ...this.plan,
      ...partial,
      series: this.plan.series,
      refuelLiters: this.plan.series === 'f1' ? 0 : Math.max(0, Math.min(110, Math.round(partial.refuelLiters ?? this.plan.refuelLiters))),
    };
    this.lastState = {
      ...this.lastState,
      plan: { ...this.plan },
      estimatedServiceSec: computeEstimatedServiceSec(this.plan),
    };
    return this.getPlan();
  }

  public resetSession(): void {
    this.manualLimiterOn = false;
    this.totalPenaltySec = 0;
    this.speedingInfractionCount = 0;
    this.lastPenaltyMessage = null;
    this.overspeedDurationSec = 0;
    this.visitSeverity = 'none';
    this.servicedThisVisit = false;
    this.pitStopActive = false;
    this.pitStopRemainingSec = 0;
    this.pitStopTotalSec = 0;
    this.lastState = this.buildState(false, false, false, null, 60, false, 0, undefined);
  }

  public get servicing() { return this.pitStopActive; }

  public getState(): PitLaneState {
    return {
      ...this.lastState,
      plan: { ...this.plan },
    };
  }

  public update(dt: number, input: PitLaneUpdateInput): PitLaneState {
    const pit = input.pitConfig;
    const limitKmh = pit?.speedLimitKmh ?? 60;

    let inSpeedZone = false;
    if (input.inPitLane && pit) {
      const startM = pit.speedLimitStartM ?? pit.wallStartM;
      const endM = pit.speedLimitEndM ?? pit.wallEndM;
      inSpeedZone = isDistanceInWrappedRange(
        input.trackDistM,
        startM,
        endM,
        input.totalTrackLengthM
      );
    }

    const assignedGarage = input.assignedGarage ?? null;
    const inGarageBay =
      Boolean(input.inGarageBay) ||
      (assignedGarage !== null && input.carPos.distanceTo(assignedGarage.bayCenterPos) <= 6.2);

    if (!input.inPitLane && !inGarageBay) {
      this.overspeedDurationSec = 0;
      this.visitSeverity = 'none';
      this.servicedThisVisit = false;
      this.pitStopActive = false;
      this.pitStopRemainingSec = 0;
    }

    const limiterActive = this.autoLimiterEnabled
      ? inSpeedZone || inGarageBay
      : this.manualLimiterOn;

    // Speeding detection inside enforced speed zone (grace of +2.5 km/h & 0.25 s)
    const overspeedKmh = inSpeedZone ? Math.max(0, input.speedKmh - limitKmh) : 0;
    const isSpeeding = inSpeedZone && overspeedKmh > 2.5;
    if (isSpeeding && (this.penaltiesEnabled || input.sessionMode === 'qualifying')) {
      this.overspeedDurationSec += Math.max(0, dt);
      if (this.overspeedDurationSec >= 0.25) {
        const nextSeverity: 'mild' | 'severe' = overspeedKmh > 20 ? 'severe' : 'mild';
        if (this.visitSeverity === 'none') {
          const penaltySec = nextSeverity === 'severe' ? 15 : 5;
          this.visitSeverity = nextSeverity;
          this.totalPenaltySec += penaltySec;
          this.speedingInfractionCount++;
          const isQuali = input.sessionMode === 'qualifying';
          const overspeedLabel = `+${Math.round(convertSpeed(overspeedKmh))} ${speedUnitLabel(true)}`;
          const msg = isQuali
            ? `PIT SPEEDING (${overspeedLabel}) — LAP INVALIDATED`
            : `PIT SPEEDING (${overspeedLabel}) — +${penaltySec}s PENALTY`;
          this.lastPenaltyMessage = msg;
          this.onPenalty?.({
            seconds: penaltySec,
            overspeedKmh,
            isQualifyingInvalidation: isQuali,
            message: msg,
          });
        } else if (this.visitSeverity === 'mild' && nextSeverity === 'severe') {
          this.visitSeverity = 'severe';
          this.totalPenaltySec += 10;
          const isQuali = input.sessionMode === 'qualifying';
          const overspeedLabel = `+${Math.round(convertSpeed(overspeedKmh))} ${speedUnitLabel(true)}`;
          const msg = isQuali
            ? `SEVERE PIT SPEEDING (${overspeedLabel}) — LAP INVALIDATED`
            : `SEVERE PIT SPEEDING (${overspeedLabel}) — ESCALATED TO +15s`;
          this.lastPenaltyMessage = msg;
          this.onPenalty?.({
            seconds: 10,
            overspeedKmh,
            isQualifyingInvalidation: isQuali,
            message: msg,
          });
        }
      }
    } else {
      this.overspeedDurationSec = 0;
    }

    // Stationary Pit Box Servicing
    const serviceTarget = input.assignedPitBoxPos ?? assignedGarage?.pitStopPos ?? null;
    const inPitBox =
      (input.inPitLane || inGarageBay) && serviceTarget !== null && input.carPos.distanceTo(serviceTarget) <= 2.65;
    let statusLabel: string | undefined;

    if (inPitBox && Math.abs(input.speedKmh) < 0.8 && !this.servicedThisVisit &&
        (this.plan.changeTires || this.plan.refuelLiters>0 || this.plan.repairAndCool)) {
      if (!this.pitStopActive) {
        this.servicePlan = {...this.plan, refuelLiters: Math.min(this.plan.refuelLiters, Math.max(0,input.tankSpaceL ?? 110))};
        this.pitStopTotalSec = computeEstimatedServiceSec(this.servicePlan);
        this.pitStopRemainingSec = this.pitStopTotalSec;
        this.pitStopActive = true;
      }
      this.pitStopRemainingSec = Math.max(0, this.pitStopRemainingSec - Math.max(0, dt));
      if (this.pitStopRemainingSec > 0.01) {
        const p=this.servicePlan;
        const action=p.series==='wec' && p.refuelLiters>0 && this.pitStopTotalSec-this.pitStopRemainingSec<1.5+p.refuelLiters/2.5
          ? 'FUEL' : [p.changeTires && 'TYRES', p.series!=='wec' && p.refuelLiters>0 && 'FUEL',p.repairAndCool && 'REPAIR + COOL'].filter(Boolean).join(' + ');
        statusLabel = 'BOX '+(input.boxNumber ?? '')+' · '+action+' · '+this.pitStopRemainingSec.toFixed(1)+'s';
      } else {
        this.pitStopActive = false;
        this.servicedThisVisit = true;
        statusLabel = 'PIT SERVICE COMPLETE — GO GO GO';
        this.onServiceComplete?.({ ...this.servicePlan });
      }
    } else {
      this.pitStopActive = false;
      this.pitStopRemainingSec = 0;
      const limitLabel = `${Math.round(convertSpeed(limitKmh))} ${speedUnitLabel(true)}`;
      if (inGarageBay) {
        statusLabel = `GARAGE BAY ${String(assignedGarage!.bayNumber).padStart(2, '0')} — DRIVE OUT`;
      } else if (isSpeeding) {
        statusLabel = `PIT LIMIT ${limitLabel} — SLOW DOWN`;
      } else if (input.inPitLane && serviceTarget && !this.servicedThisVisit && input.carPos.distanceTo(serviceTarget)<150) {
        const dist = input.carPos.distanceTo(serviceTarget);
        statusLabel = 'BOX '+(input.boxNumber ?? '')+' · '+(inPitBox ? 'STOP' : dist.toFixed(1)+' m')+
          ' · '+(limiterActive?'LIMITER':'LIMIT '+Math.round(convertSpeed(limitKmh)));
      } else if (input.inPitLane) {
        statusLabel = limiterActive
          ? `PIT LIMITER ${limitLabel}`
          : inSpeedZone
            ? `ENGAGE PIT LIMITER [L] (${limitLabel})`
            : 'PIT LANE';
      }
    }

    this.lastState = this.buildState(
      input.inPitLane,
      inSpeedZone,
      inGarageBay,
      assignedGarage ? assignedGarage.bayNumber : null,
      limitKmh,
      isSpeeding,
      overspeedKmh,
      statusLabel
    );
    this.lastState.litresPerLap=input.litresPerLap;
    this.lastState.boxNumber=input.boxNumber;
    return this.getState();
  }

  private buildState(
    inPitLane: boolean,
    inSpeedZone: boolean,
    inGarageBay: boolean,
    garageBayNumber: number | null,
    speedLimitKmh: number,
    isSpeeding: boolean,
    overspeedKmh: number,
    statusLabel: string | undefined
  ): PitLaneState {
    const limiterActive = this.autoLimiterEnabled
      ? inSpeedZone || inGarageBay
      : this.manualLimiterOn;
    return {
      inPitLane,
      inSpeedZone,
      inGarageBay,
      garageBayNumber,
      limiterActive,
      autoLimiterEnabled: this.autoLimiterEnabled,
      speedLimitKmh,
      isSpeeding,
      overspeedKmh,
      totalPenaltySec: this.totalPenaltySec,
      speedingInfractionCount: this.speedingInfractionCount,
      pitStopActive: this.pitStopActive,
      pitStopRemainingSec: Number(this.pitStopRemainingSec.toFixed(1)),
      pitStopTotalSec: this.pitStopTotalSec,
      estimatedServiceSec: computeEstimatedServiceSec(this.plan),
      servicedThisVisit: this.servicedThisVisit,
      plan: { ...this.plan },
      statusLabel,
      lastPenaltyMessage: this.lastPenaltyMessage,
    };
  }
}
