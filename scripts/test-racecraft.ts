import assert from 'node:assert/strict';
import { buildGrid, driverIndex, formulaGrid, q1Status, validCrew } from '../src/host/gameplay/ai-grid';
import { CompetitionField } from '../src/host/gameplay/competition-field';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';

assert.equal(q1Status(107000,100000,true,false),'classified');
assert.equal(q1Status(107001,100000,true,false),'review');
assert.equal(q1Status(107001,100000,true,true),'classified');
assert.equal(q1Status(null,100000,true,true),'review');
assert.equal(q1Status(107001,100000,true,false,true),'waiver');
assert.equal(formulaGrid().length,20);
assert.equal(formulaGrid()[19].qualifyingMs-formulaGrid()[0].qualifyingMs,1940);
assert(validCrew('GTD PRO',['P','P','G']));
assert(!validCrew('GTD',['P','G','S']));
assert(validCrew('GTD',['P','S','S']));
assert(!validCrew('LMP2',['P','S','S']));
assert(!validCrew('LMGT3',['B','P','G']));
assert(validCrew('LMGT3',['B','S','G']));
assert(!validCrew('Hypercar',['B','G','P']));

assert.equal(driverIndex([105,105,150], 3, 2),2);
assert.equal(driverIndex([105,105,150], 24, 7),1);
assert.equal(driverIndex([105,105,150], 24, 14),2);
const id = 'spa_francorchamps';
const data = await loadCircuitRuntimeAssets(id);
const track = new AiTrack(new CircuitCenterline(id,data.rawData,data.config));
const field = new CompetitionField();
for (const mode of ['wec','imsa','class','spa25'] as const) {
  const grid = buildGrid(mode,mode==='spa25'?'redbull_rb22_2026':'porsche_911_rsr_19_992',25);
  const total=mode==='wec'?36:mode==='imsa'?61:20;
  assert.equal(grid.entries.length,total);
  assert.equal(grid.entries.filter(e=>e.player).length,1);
  assert(grid.entries.every(e=>validCrew(e.division,e.crew.map(d=>d.rating))));
  for (const e of grid.entries) {
    assert.equal(e.minutes.reduce((sum,m)=>sum+m,0),360);
    if (e.division==='LMGT3') e.crew.forEach((d,j)=>{
      if (d.rating==='B' || d.rating==='S') assert(e.minutes[j]>=105);
    });
  }
  grid.rotate = true;
  const laps=mode==="wec" || mode==="imsa" ? 9 : 3;
  field.start(track,laps,grid);
  const moves = new Set<string>();
  let overlaps = 0;
  const winners = new Set<number>();
  for(let tick=0; tick<30*185*laps; tick++) {
    field.update(0,0,1/30,20);
    field.cars.forEach((c,i)=>{
      moves.add(c.move);
      assert(Number.isFinite(c.distanceM) && Number.isFinite(c.speedKmh));
      if (c.finish!==null) winners.add(i);
      for(let j=0;j<i;j++) {
        const other = field.cars[j];
        const gap = Math.abs(c.distanceM-other.distanceM);
        if (Math.min(gap,track.circuit.totalLengthM-gap)<4.5 && Math.abs(c.offset-other.offset)<1.95) overlaps++;
      }
    });
    if(winners.size===total-1) break;
  }
  assert(moves.has('pass') && moves.has('defend'));
  assert.equal(overlaps,0);
  assert(field.cars.some((car,i)=>i>0 && car.finish! < field.cars[i-1].finish!));
  if (mode==='wec'||mode==='imsa') assert(moves.has('yield'));
  console.log(mode, moves, winners.size, 'overlap frames',overlaps);
  assert.equal(winners.size,total-1);
  assert(field.cars.every(c=>c.driver===c.entry!.crew.length-1));
}

const duel = buildGrid('duel','porsche_911_rsr_19_992',14);
field.start(track,3,duel);
let passedPlayer = false;
for(let i=0;i<900;i++){
  const player = 150 + i/30*15;
  const before = field.cars[0].worldPos.clone();
  field.update(player,54,1/30,0);
  const delta = before.sub(field.cars[0].worldPos);
  const {forward, speedKmh} = field.cars[0];
  assert(Math.abs(delta.x*forward.z - delta.z*forward.x) < .03, 'Car must face its path during pass');
  assert(delta.length() <= speedKmh/3.6/30 * 1.2 + .03, 'No lateral teleport during pass');
  const car = field.cars[0];
  if (car.distanceM>player && car.distanceM<player+15 && Math.abs(car.offset)>=2.35) passedPlayer=true;
}
assert(passedPlayer,'Clear a slower player on the straight');
