import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CompetitionField } from '../src/host/gameplay/competition-field';
import { buildGrid } from '../src/host/gameplay/ai-grid';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import assert from 'node:assert/strict';
import { nurburgringPace } from '../src/host/gameplay/nurburgring-pace';
import { aiRoadMargin } from '../src/host/gameplay/nurburgring-ai';

const fmt = (s:number) => Math.floor(s/60)+':'+(s%60).toFixed(2).padStart(5,'0');
for (const id of ['gp_strecke','nordschleife','24h'] as const) {
  const data = await loadCircuitRuntimeAssets(id);
  const circuit = new CircuitCenterline(id,data.rawData,data.config);
  const pit = data.features!.pitLane!;
  console.log(id, circuit.totalLengthM, 'metres | Q | race | Q speed range km/h');
  const seen = new Set<string>();
  for (const v of VehicleRegistry.getAllVehicles()) {
    if (seen.has(v.class)) continue;
    seen.add(v.class);
    const reference = nurburgringPace(id,v.class);
    assert(reference, v.class);
    const track = new AiTrack(circuit,v);
    for (const p of track.nodes) {
      assert(Math.abs(p.offset) <= p.width/2-aiRoadMargin(id,p.width)+1e-6);
      assert(Number.isFinite(p.speed) && p.speed>5 && p.pathScale>0);
    }
    // Keep the fastest seeded rival and place the human off the road.
    const grid = buildGrid('duel',v.id,33,false,0,id);
    grid.entries = grid.entries.filter((e,i)=>i===0 || e.player);
    grid.playerSlot = grid.entries.findIndex(e=>e.player);
    assert(Math.abs(grid.entries[0].qualifyingMs/1000/reference.qualifying-1)<.01);
    const laps:number[] = [];
    let peak=0, low=Infinity;
    for (const qualifying of [true,false]) {
      const field = new CompetitionField();
      if (qualifying) field.startQualifying(track,grid,pit);
      else field.start(track,4,grid,pit);
      const car = field.cars[0];
      for (let i=0;i<30*1600;i++) {
        field.update(0,0,1/30,20,0);
        if (car.qualiPhase==='push') {
          peak=Math.max(peak,car.speedKmh);
          low=Math.min(low,car.speedKmh);
        }
        if (qualifying ? car.bestLap!==null : car.completed>=2) break;
      }
      assert(qualifying ? car.bestLap!==null : car.completed===2);
      assert(car.stint.fuelL>0 && car.stops===0);
      laps.push(car.lastLap!);
    }
    const [q,race]=laps;
    console.log(v.class,fmt(q),fmt(race),Math.round(low),Math.round(peak));
    assert(low>40 && peak<=track.topSpeed*3.6*1.04);
    assert(Math.abs(q/reference.qualifying-1)<.015);
    assert(Math.abs(race/reference.race-1)<.025 && race>q);
  }
}
