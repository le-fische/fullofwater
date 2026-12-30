import type { DriverRaceTiming } from '../../common/protocol';

export const classColor: Record<string,string> = {
  Hypercar:'#ff454d', GTP:'#f34553', LMP2:'#55afff', LMGT3:'#ffb22d', GTD:'#64d899',
  'GTD PRO':'#ffba26', F1:'#ff383f', Cup:'#ff7540', SP9:'#ffce47', SP10:'#4ac8ff',
};

export function lapsDown(leader: DriverRaceTiming, car: DriverRaceTiming) {
  // Crossing the line a second before the car behind is not a lap advantage.
  return Math.max(0, Math.floor(leader.completedLaps + leader.lapProgressRatio -
    car.completedLaps - car.lapProgressRatio + 1e-7));
}

export const CLASS_ORDER = ['F1', 'Hypercar', 'GTP', 'LMP2', 'GTD PRO', 'GTD', 'LMGT3', 'Cup', 'SP9', 'SP10'] as const;
const classRank = (division: string) => {
  const idx = CLASS_ORDER.indexOf(division as typeof CLASS_ORDER[number]);
  return idx >= 0 ? idx : 99;
};

export function towerGroups(rows: DriverRaceTiming[], local: string | undefined, capacity: number) {
  const groups = new Map<string,DriverRaceTiming[]>();
  for (const row of rows) {
    const key = row.division ?? '';
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(row);
  }
  const perGroup = Math.max(2,Math.floor(capacity/groups.size));
  return Array.from(groups,([division,all])=>{
    const index = all.findIndex(e=>e.peerId===local);
    const visible = all.slice(0,perGroup);
    if (index>=perGroup) {
      const nearby = Math.min(perGroup-1,3);
      const from = Math.min(all.length-nearby,index-Math.floor(nearby/2));
      visible.splice(perGroup-nearby,nearby,...all.slice(from,from+nearby));
    }
    return {division,all,visible};
  }).sort((a, b) => classRank(a.division) - classRank(b.division));
}

const performance: Record<string,number> = { SP9:2, SP10:1, GTP:3, Hypercar:3, LMP2:2, LMGT3:1, GTD:1, 'GTD PRO':1 };
export function blueReason(playerClass: string, otherClass: string, gapM: number, progressDelta: number,
                           speedKmh: number, playerKmh: number) {
  if (gapM<=0 || speedKmh<40 || gapM>Math.min(115,speedKmh/3.6*1.5) || speedKmh<playerKmh-5) return '';
  if (progressDelta>0.5) return 'LAPPING';
  return performance[otherClass]>performance[playerClass] && speedKmh>playerKmh+3 ? 'FASTER CLASS' : '';
}
