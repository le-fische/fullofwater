import { nurburgringPace } from './nurburgring-pace';
import { VehicleRegistry } from '../../common/vehicle-registry';

export type GridMode = 'off' | 'duel' | 'class' | 'n24' | 'nls' | 'gpGT' | 'wec' | 'imsa' | 'spa25';
export type Rating = 'B' | 'S' | 'G' | 'P';
export type Division = 'F1' | 'Hypercar' | 'LMGT3' | 'GTP' | 'LMP2' | 'GTD PRO' | 'GTD' | 'Cup' | 'SP9' | 'SP11' | 'SP10' | 'SP-X' | 'TCR' | 'SP3T' | 'VT2';
export interface Driver {
  tag: string;
  rating: Rating;
  loss: number; // fractional clean-lap deficit relative to the class leader
  scatter: number;
}
export interface Entry {
  team: string;
  number: string;
  division: Division;
  model: string;
  visual?: string;
  crew: Driver[];
  carLoss: number;
  minutes: number[];
  tier: 'Works' | 'Independent' | 'Club';
  qualifyingMs: number;
  qualifyingSourceSlot?: number;
  simulatedTime?: boolean;
  q1Ms?: number;
  phase?: number;
  player?: boolean;
  peerId?: string;
}
export interface Grid {
  mode: GridMode;
  seed: number;
  entries: Entry[];
  playerSlot: number;
  rotate?: boolean;
  contact?: boolean;
  limits?: boolean;
}

// 2025 six-hour line-up restrictions only. Driver categorisation is separate from licensing.
export function validCrew(division: Division, ratings: Rating[]) {
  const count = ratings.length;
  const bronze = ratings.filter(r => r === 'B').length;
  const pro = ratings.filter(r => r === 'P' || r === 'G').length;
  switch (division) {
    case 'F1': case 'Cup': return count === 1;
    case 'LMGT3': return count >= 2 && count <= 3 && bronze >= 1 && count-pro >= 2;
    case 'Hypercar': return count >= 2 && count <= 3 && !bronze;
    case 'GTD': return count === 3 && pro <= 1;
    case 'LMP2': return count === 3 && pro <= 1 && bronze >= 1;
    case 'SP9': case 'SP11': case 'SP10': case 'SP-X': case 'TCR': case 'SP3T': case 'VT2': return count >= 2 && count <= 4;
    case 'GTP': case 'GTD PRO': return count >= 2 && count <= 3;
  }
}

// Six-hour strategy budget across all stints. WEC LMGT3 B and S each need
// 105 minutes. Allocate more time to the quickest eligible driver.
export function driveMinutes(division: Division, crew: Driver[]): number[] {
  if (!validCrew(division,crew.map(d=>d.rating))) throw Error('Invalid crew');
  if (crew.length === 1) return [360];
  if (division !== 'LMGT3' && division !== 'Hypercar') return crew.map(()=>360/crew.length);
  const minutes: number[] = crew.map(d=>division==='LMGT3' && (d.rating==='B'||d.rating==='S') ? 105 : 90);
  const order = crew.map((_,i)=>i).sort((a,b)=>crew[a].loss-crew[b].loss);
  let spare = 360-minutes.reduce((a,b)=>a+b);
  for (const i of order) {
    const add = Math.min(spare,180-minutes[i]);
    minutes[i] += add;
    spare -= add;
  }
  return minutes;
}

// Compress the time budget to completed laps, preserving a turn for each
// driver whenever the race is long enough.
export function driverIndex(minutes: number[], laps: number, completed: number) {
  let end = 0, elapsed = 0;
  for (let i=0;i<minutes.length;i++) {
    elapsed += minutes[i];
    end = Math.max(end+1,Math.min(laps-(minutes.length-i-1),Math.round(laps*elapsed/360)));
    if (completed < end) return i;
  }
  return minutes.length-1;
}

export function q1Status(timeMs: number | null, fastestMs: number, eliminated: boolean, wet: boolean, waiver = false) {
  const review = timeMs === null || (eliminated && !wet && timeMs * 100 > fastestMs * 107);
  return !review ? 'classified' : waiver ? 'waiver' : 'review';
}

// Official Belgian GP 2025 qualifying, in session order. The driver/car split below
// is an estimate from teammate performance, not measured vehicle telemetry.
const spa25: [string,string,string,number,number?,number?][] = [
  ['NOR','McLaren','4',101010,100715,100562], ['PIA','McLaren','81',101201,100626,100647],
  ['LEC','Ferrari','16',101635,101084,100900], ['VER','Red Bull','1',101334,100951,100903],
  ['ALB','Williams','23',101772,101505,101201], ['RUS','Mercedes','63',101784,101254,101260],
  ['TSU','Red Bull','22',101840,101245,101284], ['HAD','Racing Bulls','6',101572,101281,101310],
  ['LAW','Racing Bulls','30',101748,101297,101328], ['BOR','Sauber','5',101908,101336,102387],
  ['OCO','Haas','31',101884,101525], ['BEA','Haas','87',101617,101617],
  ['GAS','Alpine','10',101800,101633], ['HUL','Sauber','27',101844,101707],
  ['SAI','Williams','55',101691,101758], ['HAM','Ferrari','44',101939],
  ['COL','Alpine','43',102022], ['ANT','Mercedes','12',102139],
  ['ALO','Aston Martin','14',102385], ['STR','Aston Martin','18',102502],
];

export function formulaGrid(wet = false): Entry[] {
  const fastest = Math.min(...spa25.map(row => row[3]));
  return spa25.filter((row,i) => q1Status(row[3],fastest,i>=15,wet) !== 'review')
    .map(([tag,team,number,q1,q2,q3]) => {
      const best = Math.min(...spa25.filter(r => r[1] === team).map(r => r[3]));
      const carLoss = .38*(best/fastest-1);
      const loss = .55*(q1/fastest-1)+.45*(Math.min(q1,q2??Infinity,q3??Infinity)/100562-1)-carLoss;
      return { team, number, minutes:[360], tier:'Works', division: 'F1', model: 'redbull_rb22_2026', carLoss,
        crew: [{tag,rating:'P',loss:Math.max(0,loss),scatter:.0017}],
        qualifyingMs:q3??q2??q1, q1Ms:q1, phase:q3 ? 3 : q2 ? 2 : 1 };
    });
}

export function gridModes(model: string, track: string): GridMode[] {
  const v = VehicleRegistry.getVehicle(model);
  const modes: GridMode[] = ['off','duel','class'];
  if (track === 'spa_francorchamps') {
    if (v.category === 'f1') modes.push('spa25');
    if (['GT3','Hypercar','GTP'].includes(v.class)) modes.push('wec');
    if (['GT3','Hypercar','GTP','LMP2'].includes(v.class)) modes.push('imsa');
  } else if (track === '24h') {
    if (['GT3', 'GT4'].includes(v.class)) modes.push('n24');
    if (['GT3', 'GTE', 'GT2', 'SP-X', 'Cup', 'GT4', 'TCR', 'SP3T', 'VT2'].includes(v.class)) modes.push('nls');
  } else if (track === 'nordschleife') {
    if (['GT3', 'GTE', 'GT2', 'SP-X', 'Cup', 'GT4', 'TCR', 'SP3T', 'VT2'].includes(v.class)) modes.push('nls');
  } else if (track === 'gp_strecke' && ['GT3', 'GT4'].includes(v.class)) {
    modes.push('gpGT');
  }
  return modes;
}

export function noise(seed: number) {
  const x = Math.sin(seed*123.456 + 7.89)*43658.5453;
  return x - Math.floor(x);
}

const teams = ['Aster','Meridian','Orion','Cobalt','Falcon','Summit','Slate','Alba','Evergreen','North'];
const gt = 'porsche_911_rsr_19_992', hyper = 'porsche_963_lmdh';
const classes: Record<Division, [string,number,Rating[]]> = {
  SP9: [gt,492741,['P','G','P']], SP11: ['porsche_911_gt2_rs_clubsport',508000,['P','G','P']],
  SP10: ['porsche_718_cayman_gt4_rs',540245,['G','S','G']],
  'SP-X': ['scg_004c',505000,['P','G','P']], TCR: ['cupra_leon_tcr',554000,['S','G','S']],
  SP3T: ['vw_golf_gti_clubsport_24h',564000,['S','G','S']],
  VT2: ['bmw_330i_g20_vt2',592000,['S','B','G']],
  F1: ['redbull_rb22_2026',100562,['P']], Cup: [gt,135400,['P']],
  Hypercar: [hyper,119617,['P','G','P']], LMGT3: [gt,137732,['B','S','P']],
  GTP: [hyper,119617,['P','G','P']], LMP2: ['oreca_07_gibson',125200,['B','S','P']],
  'GTD PRO': [gt,135400,['P','G','P']], GTD: [gt,137200,['S','B','G']],
};

export function buildGrid(mode: GridMode, model: string, seed: number, wet = false, minSize = 0, circuit = (mode === 'n24' || mode === 'nls') ? '24h' : mode === 'gpGT' ? 'gp_strecke' : 'spa_francorchamps'): Grid {
  const v = VehicleRegistry.getVehicle(model);
  if (!gridModes(model,circuit).includes(mode)) throw Error('Unsupported field for this layout and car');
  const divisions: Division[] = mode === 'n24' ? ['SP9','SP10'] :
    mode === 'nls' ? ['SP9','SP11','SP-X','Cup','SP10','TCR','SP3T','VT2'] :
    mode === 'wec' ? ['Hypercar','LMGT3'] :
    mode === 'imsa' ? ['GTP','LMP2','GTD PRO','GTD'] : [v.category === 'f1' ? 'F1' : 'Cup'];
  const playerClass: Division = divisions.length === 1 ? divisions[0] :
    mode === 'n24' ? (v.class === 'GT3' ? 'SP9' : 'SP10') :
    mode === 'nls' ? (
      v.class === 'GT3' || v.class === 'GTE' ? 'SP9' :
      v.class === 'GT2' ? 'SP11' :
      v.class === 'SP-X' ? 'SP-X' :
      v.class === 'Cup' ? 'Cup' :
      v.class === 'GT4' ? 'SP10' :
      v.class === 'TCR' ? 'TCR' :
      v.class === 'SP3T' ? 'SP3T' : 'VT2'
    ) : v.class === 'GT3' ?
    (mode === 'wec' ? 'LMGT3' : 'GTD PRO') : v.class === 'LMP2' ? 'LMP2' : divisions[0];
  const entries: Entry[] = [];
  // Spa 2025 WEC, Daytona 2026 IMSA, N24 (35), and NLS multi-class (64) entry lists.
  const sizes: Partial<Record<Division,number>> = {
    SP9: mode === 'nls' ? 16 : 26,
    SP11: 4,
    'SP-X': 4,
    SP10: mode === 'nls' ? 10 : 9,
    TCR: 4,
    SP3T: 6,
    VT2: 10,
    Cup: mode === 'nls' ? 10 : mode === 'gpGT' ? (v.class === 'GT3' ? 61 : 38) : undefined,
    Hypercar: 18, LMGT3: 18, GTP: 11, LMP2: 14, 'GTD PRO': 15, GTD: 21,
  };
  if (mode === 'spa25') entries.push(...formulaGrid(wet));
  else for (const division of divisions) {
    const size = Math.max(minSize, sizes[division] ?? (mode === 'duel' ? 3 : mode === 'off' ? 1 : 20));
    const [base, spaPole, ratings] = classes[division];
    const physicalClass = divisions.length === 1 ? v.class : VehicleRegistry.getVehicle(base).class;
    const reference = nurburgringPace(circuit, physicalClass);
    const pole = reference ? reference.qualifying * 1000 : spaPole;
    const rows: Entry[] = [];
    for (let i=0; i<size; i++) {
      const id = entries.length+i+1;
      const tier = i / Math.max(1,size-1);
      const carLoss = tier*.002;
      // In the 2025 N24 Q1/Q2 sheets the main SP9 field spans ~4%,
      // with a larger amateur tail in SP10. Keep that spread in drivers.
      const eventLoss = (mode==='n24' || mode==='nls') ? (division==='SP10' ? .038 : .033)*tier**1.6
        : mode==='gpGT' ? .024*tier**1.5 : 0;
      const tierName = tier < .3 ? 'Works' : tier < .75 ? 'Independent' : 'Club';
      const lineup = [...ratings];
      if (tierName==='Club' && division==='LMGT3') lineup[2]='S';
      if (tierName==='Club' && division==='Hypercar') lineup[1]='S';
      if (tierName==='Club' && division==='GTD') lineup[2]='S';
      const crew = lineup.map((rating,j): Driver => {
        const talent = noise(id*37+j);
        const category = {P:0,G:.003,S:.009,B:.024}[rating];
        return { rating, tag: teams[(id+j*3)%10].slice(0,3).toUpperCase()+id,
          loss: category + eventLoss + tier*.011 + talent*(rating==='B' ? .024 : .005),
          scatter: .001 + tier*.0015 + category*.15 };
      });
      if (!validCrew(division,crew.map(d=>d.rating))) throw Error('Invalid crew');
      const qualifier = division==='LMGT3' ? crew[1] : reference
        ? crew.reduce((best,d)=>d.loss < best.loss ? d : best) : crew[0];
      const form = (noise(seed+id*83)-.5)*qualifier.scatter*2;
      const qualifyingMs = Math.round(pole*(1+carLoss+qualifier.loss+form-(!reference && division==='LMGT3'?.009:0)));
      if (i%2 && division!=='LMGT3' && division!=='LMP2' && division!=='GTD') crew.reverse();
      if (i%2 && division==='LMGT3') [crew[1],crew[2]]=[crew[2],crew[1]];
      rows.push({team:teams[i%10]+' '+(i<10?'Racing':i<20?'Sport':'Motorsport'), division, crew, carLoss, tier:tierName, minutes:driveMinutes(division,crew),
        model: divisions.length===1 ? model : base, number:String(10+id), qualifyingMs});
    }
    rows.sort((a,b)=>a.qualifyingMs-b.qualifyingMs);
    entries.push(...rows);
  }
  // Keep driving profiles matched within the class, independently of the rendered body.
  const skins: Partial<Record<Division,string[]>> = {
    Hypercar:[hyper,'aston_martin_valkyrie_lmh','ferrari_499p'],
    LMGT3:[gt,'lexus_rc_f_gt3','bmw_m4_gt3'],
    GTP:[hyper,'aston_martin_valkyrie_lmh'],
    LMP2:['oreca_07_gibson','dallara_p217_gibson'],
    'GTD PRO':[gt,'lexus_rc_f_gt3'],
    GTD:['lamborghini_huracan_gt3_evo2',gt],
  };
  // Keep the driving model common within each division. Vary exterior models.
  if (mode === 'n24' || mode === 'nls' || mode === 'gpGT') {
    const gt3 = [gt,'lexus_rc_f_gt3','bmw_m4_gt3','lamborghini_huracan_gt3_evo2','nissan_gtr_nismo_gt3','bentley_continental_gt3','acura_nsx_gt3','ferrari_488_gt3'];
    const gt4 = ['porsche_718_cayman_gt4_rs','toyota_gr_supra_gt4_evo','bmw_m4_gt4','mercedes_amg_gt4','audi_r8_lms_gt4','aston_martin_vantage_gt4','alpine_a110_gt4','mclaren_artura_gt4','nissan_z_gt4','lotus_emira_gt4','ginetta_g55_gt4'];
    if (mode === 'n24') {
      skins.SP9 = gt3.slice(0, 4);
      skins.SP10 = gt4.slice(0, 2);
    } else if (mode === 'nls') {
      // Curated 15-model lightweight pool spanning all 8 NLS divisions (players can still drive all 83 cars).
      skins.SP9 = [gt, 'bmw_m4_gt3', 'ferrari_488_gt3'];
      skins.SP11 = ['porsche_911_gt2_rs_clubsport'];
      skins['SP-X'] = ['scg_004c', 'bmw_m3_e46_gtr'];
      skins.Cup = ['bmw_325i_e90_challenge', 'renault_clio_rs_cup'];
      skins.SP10 = ['bmw_m4_gt4', 'audi_r8_lms_gt4'];
      skins.TCR = ['alfa_romeo_giulietta_tcr'];
      skins.SP3T = ['vw_golf_gti_clubsport_24h', 'dacia_logan_n24'];
      skins.VT2 = ['porsche_cayman_981_v6', 'bmw_330i_g20_vt2'];
    } else skins.Cup = v.class === 'GT3' ? gt3.slice(0, 4) : gt4.slice(0, 2);
  }
  entries.forEach((entry,i)=>{
    const pool = skins[entry.division];
    if (pool) entry.visual = pool[i%pool.length];
  });
  const candidates = entries.filter(e=>e.division===playerClass);
  const player = candidates[Math.floor(candidates.length/2)];
  if (!player) throw Error('Unsupported player class');
  player.player = true;
  if (mode==='spa25') for (const entry of entries) entry.model=model;
  return {mode, seed, entries, playerSlot:entries.indexOf(player), contact: true};
}


export type FieldMode = 'off' | 'duel' | 'class' | 'spa25' | 'wec' | 'imsa' | 'imsaPro' | 'n24' | 'nls' | 'gpGT';
export const fieldLabels: Record<FieldMode,string> = {
  off:'Human drivers only',
  duel:'Quick AI · 3 cars minimum',
  class:'20 cars · Single class',
  spa25:'20 cars · F1 2025 Spa',
  wec:'36 cars · WEC (Hypercar + GT3)',
  imsa:'61 cars · IMSA (GT3 in GTD)',
  imsaPro:'61 cars · IMSA (GT3 in GTD PRO)',
  n24:'35 cars · N24 (SP9 + SP10)',
  nls:'64 cars · NLS Multi-Class (2026)',
  gpGT:'GT World / GT4 European Field',
};

export function fieldModesForCircuit(circuit: string): FieldMode[] {
  if (circuit === 'spa_francorchamps') {
    return ['off', 'duel', 'class', 'spa25', 'wec', 'imsa', 'imsaPro'];
  }
  if (circuit === '24h') {
    return ['off', 'duel', 'class', 'n24', 'nls'];
  }
  if (circuit === 'nordschleife') {
    return ['off', 'duel', 'class', 'nls'];
  }
  if (circuit === 'gp_strecke') {
    return ['off', 'duel', 'class', 'gpGT'];
  }
  return ['off'];
}

export interface FieldDriver { peerId:string; vehicleId:string; carNumber:string }

const sameClassGroup = (a: string, b: string) =>
  a === b || ((a === 'Hypercar' || a === 'GTP') && (b === 'Hypercar' || b === 'GTP'));

export function sharedGrid(mode: FieldMode, drivers: FieldDriver[], local: string, seed:number, contact:boolean, circuit = 'spa_francorchamps') {
  if (mode==='off' || !drivers.length) return;
  const series = mode==='imsaPro' ? 'imsa' : mode;
  const base = VehicleRegistry.getVehicle(drivers[0].vehicleId);
  const grid = buildGrid(series, drivers[0].vehicleId, seed, false, series === 'duel' ? Math.max(3, drivers.length + 1) : 0, circuit);
  grid.entries[grid.playerSlot].player = false;
  grid.playerSlot = -1;
  grid.contact = contact;
  grid.limits = true;
  const numbers = new Set(drivers.map(d=>d.carNumber));
  const seats = new Map<Division,FieldDriver[]>();
  for (const driver of drivers) {
    const car = VehicleRegistry.getVehicle(driver.vehicleId);
    if ((series==='class' || series==='duel' || series==='gpGT') && !sameClassGroup(car.class, base.class)) {
      throw Error(`${car.name} (${car.class}) doesn't match ${base.class}. Pick cars in the same class or switch AI FIELD to a multi-class grid.`);
    }
    if (!gridModes(car.id, circuit).includes(series)) {
      throw Error(`${car.name} (${car.class}) is not eligible for ${series.toUpperCase()}. Switch cars or choose another AI FIELD.`);
    }
    const division: Division = (series==='class' || series==='duel' || series==='spa25' || series==='gpGT') ? grid.entries[0].division :
      series==='wec' ? (car.class==='GT3'?'LMGT3':'Hypercar') :
      series==='n24' ? (car.class==='GT3'?'SP9':'SP10') :
      series==='nls' ? (
        car.class === 'GT3' || car.class === 'GTE' ? 'SP9' :
        car.class === 'GT2' ? 'SP11' :
        car.class === 'SP-X' ? 'SP-X' :
        car.class === 'Cup' ? 'Cup' :
        car.class === 'GT4' ? 'SP10' :
        car.class === 'TCR' ? 'TCR' :
        car.class === 'SP3T' ? 'SP3T' : 'VT2'
      ) :
      car.class==='GT3' ? (mode==='imsaPro'?'GTD PRO':'GTD') : car.class==='LMP2'?'LMP2':'GTP';
    const group = seats.get(division) ?? [];
    group.push(driver);
    seats.set(division,group);
  }
  // The host sends qualifying/random order once. Preserve it inside each class.
  for (const [division,group] of seats) {
    const rows = grid.entries.filter(e=>e.division===division);
    if (group.length>rows.length) throw Error('Only '+rows.length+' seats available in '+division+'.');
    const first = Math.floor((rows.length-group.length+1)/2);
    group.forEach((driver,i)=>{
      const entry = rows[first+i];
      entry.peerId=driver.peerId;
      entry.player=true;
      entry.number=driver.carNumber;
      entry.visual=driver.vehicleId;
      if (driver.peerId===local) grid.playerSlot=grid.entries.indexOf(entry);
    });
  }
  if (grid.playerSlot<0) throw Error('Missing local grid seat.');
  let spare=72;
  for (const entry of grid.entries) {
    if (entry.player || !numbers.has(entry.number)) continue;
    while (numbers.has(String(spare))) spare++;
    entry.number=String(spare++);
  }
  return grid;
}

/**
 * Applies measured qualifying lap times (human peerId or AI entry index) onto a grid
 * while preserving authentic class-block ordering (e.g., Hypercar then LMGT3;
 * GTP, LMP2, GTD PRO, GTD). Entries without a valid timed lap retain their simulated
 * qualifyingMs, optionally scaled by the per-division median ratio when at least one
 * car in that division completed a flying lap.
 */
export function applyQualifyingOrder(
  grid: Grid,
  humanTimesMs: ReadonlyMap<string, number>,
  aiTimesBySlot?: ReadonlyMap<number, number>
): Grid {
  const entries = grid.entries.map((entry, idx) => ({ ...entry, _origIdx: idx }));
  const CLASS_RANK: Record<Division, number> = {
    F1: 0, Hypercar: 1, GTP: 2, LMP2: 3, 'GTD PRO': 4, GTD: 5, LMGT3: 6, SP9: 7, SP11: 8, 'SP-X': 9, Cup: 10, SP10: 11, TCR: 12, SP3T: 13, VT2: 14,
  };
  const divisionOrder: Division[] = [];
  for (const e of entries) {
    if (!divisionOrder.includes(e.division)) divisionOrder.push(e.division);
  }
  divisionOrder.sort((a, b) => CLASS_RANK[a] - CLASS_RANK[b]);

  const realByEntry = new Map<number, number>();
  for (const e of entries) {
    const raw = e.peerId
      ? humanTimesMs.get(e.peerId)
      : e.player
        ? humanTimesMs.get('local')
        : (aiTimesBySlot?.get(e._origIdx) ?? humanTimesMs.get(`ai_slot_${e._origIdx}`));
    if (raw !== undefined && Number.isFinite(raw) && raw > 10_000) {
      realByEntry.set(e._origIdx, Math.round(raw));
    }
  }

  const sorted: typeof entries = [];
  for (const div of divisionOrder) {
    const group = entries.filter((e) => e.division === div);
    const aiRatios: number[] = [];
    for (const e of group) {
      if (e.player || e.peerId) continue;
      const realMs = realByEntry.get(e._origIdx);
      if (realMs !== undefined && e.qualifyingMs > 0) {
        aiRatios.push(realMs / e.qualifyingMs);
      }
    }
    aiRatios.sort((a, b) => a - b);
    const medianRatio = aiRatios.length > 0 ? aiRatios[Math.floor(aiRatios.length / 2)] : 1;
    for (const e of group) {
      const realMs = realByEntry.get(e._origIdx);
      e.qualifyingSourceSlot = e._origIdx;
      e.simulatedTime = realMs === undefined;
      if (realMs !== undefined) {
        e.qualifyingMs = realMs;
      } else if (aiRatios.length > 0) {
        e.qualifyingMs = Math.round(e.qualifyingMs * medianRatio);
      }
    }
    group.sort((a, b) => a.qualifyingMs - b.qualifyingMs || a._origIdx - b._origIdx);
    sorted.push(...group);
  }

  const localOrigIdx = grid.playerSlot;
  const nextPlayerSlot = sorted.findIndex((e) => e._origIdx === localOrigIdx);
  return {
    ...grid,
    entries: sorted.map(({ _origIdx: _, ...rest }) => rest),
    playerSlot: nextPlayerSlot >= 0 ? nextPlayerSlot : 0,
  };
}
