import { buildRaceTimingSnapshot, createDriverRaceTiming } from '../src/host/gameplay/race-timing';
import assert from 'node:assert/strict';
import { gridModes, applyQualifyingOrder } from '../src/host/gameplay/ai-grid';
import { QualifyingClock, qualifyingClearance, qualifyingSeconds } from '../src/host/gameplay/qualifying-clock';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CompetitionField } from '../src/host/gameplay/competition-field';
import { buildGrid } from '../src/host/gameplay/ai-grid';
import { VehicleRegistry } from '../src/common/vehicle-registry';
for(const [id,mode,model] of [
  ['24h','n24','porsche_718_cayman_gt4_rs'],
  ['nordschleife','class','porsche_911_rsr_19_992'],
  ['gp_strecke','gpGT','porsche_911_rsr_19_992'],
  ['gp_strecke','gpGT','toyota_gr_supra_gt4_evo']
] as const) {
  const data=await loadCircuitRuntimeAssets(id);
  const circuit=new CircuitCenterline(id,data.rawData,data.config);
  const line=new AiTrack(circuit,VehicleRegistry.getVehicle(model));
  const grid=buildGrid(mode,model,33,false,0,id);
  assert.equal(grid.entries.length,mode==='gpGT' ? (model.startsWith('toyota') ? 38 : 61) : mode==='n24' ? 35 : 20);
  assert.equal(grid.entries[grid.playerSlot].player,true);
  for(const v of VehicleRegistry.getAllVehicles()) {
    const modes = gridModes(v.id,id);
    assert(!modes.includes('imsa') && !modes.includes('wec'));
    const gt = ['GT3','GT4'].includes(v.class);
    assert.equal(modes.includes('n24'), id==='24h' && gt);
    assert.equal(modes.includes('gpGT'), id==='gp_strecke' && gt);
  }
  if(mode==='n24') {
    assert.equal(grid.entries[grid.playerSlot].division,'SP10');
    assert.equal(grid.entries.filter(e=>e.division==='SP9').length,26);
    const gt3 = buildGrid('n24','bmw_m4_gt3',33);
    assert.equal(gt3.entries[gt3.playerSlot].division,'SP9');
    assert.equal(applyQualifyingOrder(grid,new Map([['local',500000]])).playerSlot,26);
  }
  const clock = new QualifyingClock(qualifyingSeconds(id), qualifyingClearance(id));
  const field=new CompetitionField();
  field.startQualifying(line,grid,data.features!.pitLane!);
  for(let i=0;i<30*1600;i++){
    field.update(0,0,1/30,20,0);
    if(clock.advance(1/30,[],field.cars.some(c=>c.qualiPhase==='push')))break;
  }
  for (const div of new Set(grid.entries.map(e=>e.division))) {
    const cars=field.cars.filter(c=>c.entry?.division===div);
    const laps=cars.flatMap(c=>c.bestLap?[c.bestLap]:[]).sort((a,b)=>a-b);
    console.log(id,model,div,laps.length,cars.length,laps[0],laps[Math.floor(laps.length/2)],laps.at(-1),field.elapsed);
    assert.equal(laps.length,cars.length, id+' '+div+' missing timed laps');
    assert(Math.abs(laps[0]*1000/cars[0].entry!.qualifyingMs-1)<.025);
    assert(laps[0]<laps.at(-1)!);
  }
  if(mode==='n24') {
    field.start(line,3,grid,data.features!.pitLane!);
    for(let i=0;i<30*1900 && field.cars.some(c=>c.finish===null);i++) field.update(0,0,1/30,20,0);
    const local = createDriverRaceTiming({peerId:'local',driverTag:'YOU',carNumber:'80',liveryIndex:0});
    const snapshot = field.timing(buildRaceTimingSnapshot([local],'race','race',3,true),true)!;
    assert.equal(snapshot.standings.filter(row=>row.classPosition===1).length,2);
    assert.equal(snapshot.standings.find(row=>row.peerId==='local')!.division,'SP10');
    for(const div of ['SP9','SP10']) {
      const cars=field.cars.filter(c=>c.entry!.division===div);
      const laps=cars.map(c=>c.bestLap!).sort((a,b)=>a-b);
      console.log(div,'race',cars.filter(c=>c.finish!==null).length,laps[0],laps[Math.floor(laps.length/2)],laps.at(-1));
      assert(cars.every(c=>c.finish!==null));
    }
  }
}
