import { validDamage } from './race-control';
import type { CompetitionField, QualiPhase, RaceFlagStatus } from './competition-field';

// Ordered by AI slot, never by track position. Distances in centimetres,
// angles in milliradians, elapsed times in milliseconds. One host per race.
// Row index 12 encodes session phase: 0=race, 1=garage(hidden), 2=release,
// 3=outlap, 4=push, 5=inlap, 6=parked, 7=waiting in a visible stall.
export interface FieldFrame {
  ms: number;
  rows: number[][];
  formation?: boolean;
  flag?: RaceFlagStatus;
  control?: number[][];
  flashes?: number[][]; // [AI slot, end time in host simulation ms]
  greenCm?: number[];
  incident?: CompetitionField['lastIncident'];
}

export function encodeQualiPhase(inGarage?: boolean, phase?: QualiPhase): number {
  if (inGarage) return 1;
  if (phase === 'garage') return 7;
  switch (phase) {

    case 'release': return 2;
    case 'outlap': return 3;
    case 'push': return 4;
    case 'inlap': return 5;
    case 'parked': return 6;
    default: return 0;
  }
}

export function decodeQualiPhase(code: number): { inGarage: boolean; qualiPhase?: QualiPhase } {
  switch (code) {
    case 1: return { inGarage: true, qualiPhase: 'garage' };
    case 2: return { inGarage: false, qualiPhase: 'release' };
    case 3: return { inGarage: false, qualiPhase: 'outlap' };
    case 4: return { inGarage: false, qualiPhase: 'push' };
    case 5: return { inGarage: false, qualiPhase: 'inlap' };
    case 6: return { inGarage: false, qualiPhase: 'parked' };
    case 7: return { inGarage: false, qualiPhase: 'garage' };
    default: return { inGarage: false, qualiPhase: undefined };
  }
}

export function captureField(field: CompetitionField): FieldFrame {
  const ms = (s:number|null)=>s===null ? -1 : Math.round(s*1000);
  const control:number[][]=[];
  const flashes:number[][]=[];
  field.cars.forEach((car,i)=>{
    if (car.flashUntil && car.flashUntil>field.elapsed) flashes.push([i,ms(car.flashUntil)]);
    const code=car.condition.pack();
    if (code || car.condition.seconds) control.push([i,code,car.condition.seconds]);
  });
  return {
    ms:ms(field.elapsed),
    flag:field.flagStatus,
    flashes:flashes.length ? flashes : undefined,
    control:control.length ? control : undefined,
    formation:field.rollingFormationActive,
    greenCm:field.startFormat==='rolling_3lights' && !field.rollingFormationActive &&
      field.cars.some(c=>c.travel-(c.greenTravel ?? 0)<125)
      ? field.cars.map(c=>Math.round((c.greenTravel ?? 0)*100)) : undefined,
    incident:field.lastIncident,
    rows:field.cars.map(c=>[
      Math.max(0, Math.round(c.travel*100)),Math.round(c.shift*100),Math.round(c.speedKmh*10),
      c.completed,ms(c.finish),ms(c.lastLap),ms(c.bestLap),ms(c.lapStart),
      c.driver,+c.braking,c.pit ? Math.round(c.pit.s*100) : -1,Math.round(c.box*100),
      encodeQualiPhase(c.inGarage, c.qualiPhase),
    ]),
  };
}

export function validFrame(frame: FieldFrame, field: CompetitionField) {
  if (frame.flashes!==undefined && (!Array.isArray(frame.flashes) || frame.flashes.length>field.cars.length ||
      !frame.flashes.every(r=>Array.isArray(r) && r.length===2 && r.every(Number.isSafeInteger) &&
        r[0]>=0 && r[0]<field.cars.length && r[1]>=frame.ms && r[1]<=frame.ms+901))) return false;
  if (frame.flag!==undefined && (typeof frame.flag!=='string' || !/^(GREEN|FULL_YELLOW|RED|SECTOR_([1-9]|10)_YELLOW)$/.test(frame.flag))) return false;
  if (frame.control!==undefined && (!Array.isArray(frame.control) || frame.control.length>field.cars.length ||
      !frame.control.every(r=>Array.isArray(r) && r.length===3 && r.every(Number.isSafeInteger) &&
        r[0]>=0 && r[0]<field.cars.length && validDamage(r[1]) && r[2]>=0 && r[2]<=3600))) return false;
  if (frame.formation!==undefined && typeof frame.formation!=='boolean') return false;
  if (frame.greenCm!==undefined && (!Array.isArray(frame.greenCm) || frame.greenCm.length!==field.cars.length ||
      !frame.greenCm.every(x=>Number.isSafeInteger(x) && x>=0 && x<1e9))) return false;
  const incident=frame.incident;
  if (incident!==undefined && (!incident || !Number.isFinite(incident.at) || incident.at<0 ||
      typeof incident.car!=='string' || incident.car.length>12 ||
      (incident.peerId!==undefined && (typeof incident.peerId!=='string' || incident.peerId.length>128)) ||
      typeof incident.fault!=='string' || incident.fault.length>64)) return false;
  return Number.isSafeInteger(frame.ms) && frame.ms>=0 && Array.isArray(frame.rows) &&
    frame.rows.length===field.cars.length && frame.rows.every((r,i)=>
      Array.isArray(r) && r.length===13 && r.every(Number.isSafeInteger) &&
      r[0]>=0 && r[0]<1e9 && Math.abs(r[1])<5000 && r[2]>=0 && r[2]<6000 &&
      r[3]>=0 && r[3]<=Math.max(99,field.laps) && r[8]>=0 && r[8]<(field.cars[i].entry?.crew.length ?? 1) &&
      r[10]>=-1 && r[10]<500000 && r[11]>=0 && r[11]<500000 &&
      r[12]>=0 && r[12]<=7);
}
