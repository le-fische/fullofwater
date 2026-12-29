import type { TireCompound } from '../../common/types';
import { compoundFactors, fuelFlow, tyreWear, wearGrip } from '../physics/race-consumables';
import type { AiTrack } from './ai-track';

export type PushMode = 'attack' | 'balanced' | 'save';
const settings = {
  attack:   { power: 1,    grip: 1,    wear: 1.38, burn: 1.05 },
  balanced: { power: .985, grip: .985, wear: 1,    burn: 1 },
  save:     { power: .955, grip: .965, wear: .72,  burn: .92 },
};

// Estimate load from the pace controller. Both vehicles use the same consumption curves.
export class AiStint {
  fuelL: number;
  tyreHealth = 1;
  compound: TireCompound = 'slick_medium';
  temp = 80;
  used = 0;
  metres = 0;
  get perMetre() { return this.metres>3000 ? this.used/this.metres : this.litresPerM; }
  mode: PushMode;
  readonly distance: number;
  readonly startFuelL: number;
  private readonly litresPerM: number;
  private nextDecision = 0;
  private readonly plannedStopM:number;

  constructor(readonly track: AiTrack, laps: number, readonly plan: 'early' | 'late', canPit = false, handoverLap = laps) {
    this.distance = track.circuit.totalLengthM * Math.max(1,laps);
    this.litresPerM = track.fuelPerKm / 1000;
    // Carry enough to finish a sprint. Only short-fill when a stop is already
    // expected for a driver change or the full race will exceed the tank.
    const tankLaps=Math.max(1,Math.floor(104/(this.litresPerM*track.circuit.totalLengthM*1.05)));
    const balanceLap=laps>tankLaps && plan==='early' ? Math.ceil(laps/2) : tankLaps;
    this.plannedStopM = canPit && track.category!=='f1'
      ? Math.min(laps,handoverLap,balanceLap)*track.circuit.totalLengthM : this.distance;
    this.startFuelL = this.fuelL = Math.min(110,
      this.plannedStopM * this.litresPerM * 1.05 + (plan === 'early' ? 2 : 6));
    this.mode = plan === 'early' ? 'attack' : 'save';
  }

  get massRatio() { return this.track.dryMass / (this.track.dryMass + .75 * this.fuelL); }
  get grip() { return settings[this.mode].grip * wearGrip(1-this.tyreHealth) * compoundFactors(this.compound).gripScale * this.massRatio**.4; }
  get power() { return this.fuelL > 0 ? settings[this.mode].power : 0; }

  decide(travel: number, gapSeconds: number, wetness: number) {
    if (travel < this.nextDecision) return;
    this.nextDecision = travel + 250;
    const fraction = travel / this.distance;
    const target=travel<this.plannedStopM ? this.plannedStopM : this.distance;
    const reserve = this.fuelL - Math.max(0,target-travel)*this.perMetre;
    if (reserve < .5 || this.tyreHealth < .3 || wetness > .7) this.mode = 'save';
    else if (fraction >= .78 || (gapSeconds < 1.5 && fraction > .25 && this.tyreHealth > .6)) this.mode = 'attack';
    else if (fraction < .32) this.mode = this.plan === 'early' ? 'attack' : 'save';
    else this.mode = 'balanced';
  }

  advance(metres: number, load: number, braking: boolean, dt: number, speed: number, wet: number, throttle: number) {
    const tune = settings[this.mode];
    const rpm = Math.min(.97,.27+speed*.032);
    const burn = fuelFlow(this.track.vehicleClass,braking ? 0 : throttle,rpm,tune.burn)*dt;
    this.used += Math.min(burn,this.fuelL);
    this.metres += metres;
    this.fuelL = Math.max(0,this.fuelL-burn);
    // AI has no wheel solver. Proxy the mean per-wheel slip work from the friction budget.
    const work = metres*(16*throttle+112*load*load+(braking ? 110 : 0))*tune.wear;
    this.temp += (70+25*load+15*throttle+12*Number(braking)-wet*27-this.temp)*Math.min(1,dt/12);
    const rain = this.compound==='wet' || this.compound==='intermediate';
    this.tyreHealth = Math.max(0,this.tyreHealth-tyreWear(work,metres,this.temp,
      compoundFactors(this.compound).wearRateScale,rain,wet,this.track.category));
  }
}
