import { MathUtils, Vector3 } from 'three';
import type { CircuitPitLaneConfig } from '../../common/circuit-features';
import type { GridCar } from './competition-field';
import type { AiTrack } from './ai-track';
import { computeEstimatedServiceSec, type PitSeries, type PitStopPlan } from './pit-manager';

export interface Visit {
  plan: PitStopPlan;
  box: number;
  s: number;
  remaining: number;
  served: boolean;
  reason: string;
}

export function strategy(car: GridCar, laps: number, series: PitSeries, wet: number, swap: boolean) {
  const stint = car.stint;
  const left = laps-car.completed-1;
  if (left<=0) return;
  const length = stint.track.circuit.totalLengthM;
  const burn = stint.perMetre*length;
  const available = stint.fuelL - .07*burn;
  const needFuel = series!=='f1' && available < Math.min(left+.07,1.26)*burn;
  const rain = stint.compound==='wet' || stint.compound==='intermediate';
  const weather = rain ? wet<.12 || (stint.compound==='intermediate' && wet>.7) ||
    (stint.compound==='wet' && wet>.12 && wet<.32) : wet>.38;
  const wear = (1-stint.tyreHealth)/Math.max(1,car.completed+1-car.lastStop);
  const cliff = stint.plan==='early' ? .29 : .19;
  const worn = stint.tyreHealth < cliff && stint.tyreHealth-wear*left<.10;
  // A dry Formula GP needs two slick specifications. Short sprint grids stay stop-free.
  const alternate = series==='f1' && laps>=12 && !rain && !car.stops &&
    car.completed+1 >= Math.ceil(laps*(stint.plan==='early' ? .4 : .56));
  const damage=car.condition;
  const puncture=damage.puncture>=0;
  const repair=damage.severity>=.35 || (damage.severity>=.12 && left>=4);
  if (!(weather || needFuel || worn || alternate || swap || puncture || repair)) return;
  const plan: PitStopPlan = {
    series, changeTires: puncture || weather || worn || alternate || stint.tyreHealth<.6,
    compound: wet>.58 ? 'wet' : wet>.12 && (rain || weather) ? 'intermediate' : left<=5 ? 'slick_soft' :
      (alternate || left>15) ? 'slick_hard' : 'slick_medium',
    refuelLiters: series==='f1' ? 0 : Math.min(110-stint.fuelL,Math.max(0,Math.ceil((left+.18)*burn*1.06-available))),
    repairAndCool:repair, repairSeconds:damage.repairSeconds
  };
  return {plan, reason: puncture?'PUNCTURE':repair?'DAMAGE':weather?'WEATHER':needFuel?'FUEL':swap?'DRIVER':'TYRES',
    remaining:Math.max(swap ? 12 : 0,computeEstimatedServiceSec(plan))};
}

// Physical arc length drives speed and braking. Unwrapped timing distance keeps
// the bypass at La Source and the start/finish crossing in the correct order.
export class PitRoute {
  private points: {p:Vector3; d:number; s:number; width:number}[]=[];
  readonly entry: number;
  readonly end: number;
  readonly slow: number;
  readonly fast: number;
  private readonly direction: number;
  private readonly mergeM:number;
  private readonly up = new Vector3(0,1,0);
  private readonly side = new Vector3();
  constructor(readonly pit: CircuitPitLaneConfig, line: AiTrack) {
    const road = pit.roadwayPoints!;
    const length = line.circuit.totalLengthM;
    this.direction = pit.side==='right' ? 1 : -1;
    this.entry = road[0].trackDistM-42;
    const add = (p:Vector3,d:number,width:number)=>{
      const prev = this.points.at(-1);
      if (prev && d<prev.d-500) d+=length;
      if (prev && d<=prev.d) d=prev.d+.01;
      this.points.push({p,d,width,s:prev ? prev.s+p.distanceTo(prev.p) : 0});
    };
    const connect = (d:number)=>{
      const p=new Vector3();
      line.sample(d%length,p,this.side);
      add(p,d,0);
    };
    connect(this.entry);
    for (const node of road) add(new Vector3(node.x,node.y,node.z),node.trackDistM,node.widthM);
    this.mergeM=this.points.at(-1)!.d+55-length;
    connect(length+this.mergeM);
    this.end=this.points.at(-1)!.s;
    this.slow=this.arc(pit.speedLimitStartM ?? pit.wallStartM);
    this.fast=this.arc(length+(pit.speedLimitEndM ?? pit.wallEndM));
  }

  arc(d:number) {
    const i=this.points.findIndex(p=>p.d>=d);
    if (i<0) return this.end;
    if (!i) return 0;
    const a=this.points[i-1], b=this.points[i];
    return MathUtils.lerp(a.s,b.s,(d-a.d)/(b.d-a.d));
  }

  place(car:GridCar, visit:Pick<Visit, "s" | "box">) {
    const {s,box}=visit;
    let lo=0,hi=this.points.length-1;
    while (hi-lo>1) {
      const mid=(lo+hi)>>1;
      if(this.points[mid].s<=s) lo=mid;
      else hi=mid;
    }
    const a=this.points[lo],b=this.points[hi],t=(s-a.s)/Math.max(.001,b.s-a.s);
    car.worldPos.lerpVectors(a.p,b.p,t);
    car.forward.subVectors(b.p,a.p).normalize();
    this.side.crossVectors(car.forward,this.up).normalize();
    car.up.crossVectors(this.side,car.forward).normalize();
    const intoBox=1-MathUtils.smoothstep(Math.abs(s-box),1,10);
    const width=MathUtils.lerp(a.width,b.width,t);
    const offset=Math.max(0,width*.5-1.9)*intoBox*this.direction;
    car.worldPos.addScaledVector(this.side,offset);
    car.headingRad=Math.atan2(car.forward.x,car.forward.z);
    car.offset=20+offset;
    car.curvature=0;
    return MathUtils.lerp(a.d,b.d,t);
  }

  step(car:GridCar, visit:Visit, field:GridCar[], dt:number, wet:number, player:{distanceM:number;offset:number;speedKmh:number}, peers: readonly (typeof player)[] = []) {
    const st=car.stint;
    const atBox = !visit.served && visit.s>=visit.box-.001;
    if (atBox) {
      car.speedKmh=0;
      visit.remaining=Math.max(0,visit.remaining-dt);
      if (!visit.remaining) {
        if (visit.plan.changeTires) {
          st.compound=visit.plan.compound;
          st.tyreHealth=1;
          st.temp=75;
          car.lastStop=car.completed;
        }
        st.fuelL=Math.min(110,st.fuelL+visit.plan.refuelLiters);
        car.condition.service(visit.plan.changeTires,visit.plan.repairAndCool);
        car.stops++;
        visit.served=true;
      }
      return;
    }
    // A stationary queue behind the stall must let its occupant out.
    if (visit.served && visit.s===visit.box && field.some(c=>c!==car && !c.inGarage && c.pit &&
      c.qualiPhase!=='garage' && c.qualiPhase!=='parked' &&
      (c.pit.served || Math.abs(c.pit.s-c.pit.box)>3) &&
      c.pit.s>visit.s-(c.speedKmh>1 ? 18 : 5) && c.pit.s<visit.s+6)) return;
    const speed=car.speedKmh/3.6;
    const limit=this.pit.speedLimitKmh/3.6;
    let target=visit.s<this.fast ? Math.min(24,Math.sqrt(limit**2+12*Math.max(0,this.slow-visit.s-speed*dt))) : 39;
    let free=visit.served ? this.end-visit.s : visit.box-visit.s;
    if(!visit.served) target=Math.min(target,Math.sqrt(12*free));
    for(const other of field) {
      if (other===car || other.inGarage) continue;
      const ahead=other.pit;
      if(!ahead || ahead.s<=visit.s) continue;
      if (!visit.served && ahead.box===visit.box && ahead.s<visit.box+7) {
        free=Math.min(free,Math.max(0,visit.box-12-visit.s));
        target=Math.min(target,Math.sqrt(12*free));
      }
      if (Math.abs(ahead.s-ahead.box)<.01 && other.speedKmh===0) continue;
      const space=Math.max(0,ahead.s-visit.s-6);
      free=Math.min(free,space);
      target=Math.min(target,Math.sqrt((other.speedKmh/3.6)**2+10*space));
    }
    if (visit.served && this.end-visit.s<175) {
      // Predict who will occupy the exit when this car reaches the blend line.
      const eta=(this.end-visit.s)/Math.max(12,speed);
      const conflict=(o:typeof player)=>{
        const distance=o.distanceM+o.speedKmh/3.6*eta-this.mergeM;
        return Math.abs(o.offset)<8 && distance>-20 && distance<9;
      };
      if (conflict(player) || peers.some(conflict) || field.some(o=>o!==car && !o.inGarage && !o.pit && o.finish===null && conflict(o))) {
        const room=Math.max(0,this.end-visit.s-10);
        target=Math.min(target,Math.sqrt(12*room));
      }
      // Reserve a car length for a predicted overlap at the merge.
      // The wider braking zone alone must not force a stop here.
      if (this.end-visit.s<6) {
        const occupied=(o:typeof player)=>Math.abs(o.offset)<8 &&
          Math.abs(o.distanceM+o.speedKmh/3.6*eta-this.mergeM)<5.5;
        if (occupied(player) || peers.some(occupied) ||
            field.some(o=>o!==car && !o.inGarage && !o.pit && o.finish===null && occupied(o))) {
          free=Math.min(free,Math.max(0,this.end-visit.s-5.5));
        }
      }
    }
    const next=Math.max(0,Math.min(speed+(st.fuelL>0?4:-.8)*dt,Math.max(speed-9*dt,target),free/dt));
    const ds=next*dt;
    visit.s+=ds;
    car.speedKmh=next*3.6;
    car.braking=next<speed;
    car.spin=(car.spin+ds/.34)%(2*Math.PI);
    st.advance(ds,.05,car.braking,dt,next,wet,.25);
    const d=this.place(car,visit);
    const length=st.track.circuit.totalLengthM;
    car.travel=car.startGap+car.pitLap*length+d;
    car.distanceM=d%length;
    if (visit.s>=this.end-.001) {
      car.pit=undefined;
      car.shift=0;
      car.latVel=0;
      car.move='line';
    }
  }
}
