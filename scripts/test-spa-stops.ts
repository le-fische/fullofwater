import assert from 'node:assert/strict';
import { CompetitionField } from '../src/host/gameplay/competition-field';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { buildGrid } from '../src/host/gameplay/ai-grid';
import { PitLaneManager } from '../src/host/gameplay/pit-manager';
import { Vector3 } from 'three';
import { resolveVehicleAudioManifest, buildWorkletVehicleConfig } from '../src/common/vehicle-audio';

const id='spa_francorchamps';
const data=await loadCircuitRuntimeAssets(id);
const track=new CircuitCenterline(id,data.rawData,data.config);
const pit=data.features!.pitLane!;
const contact=new CompetitionField();
contact.start(new AiTrack(track),3);
const victim=contact.cars[0];
const proxy=contact.nearbyPhysics(victim.worldPos)[0];
proxy.onImpact!({x:victim.forward.x*6+victim.forward.z,z:victim.forward.z*6-victim.forward.x,yaw:.05,fault:'local'});
// dFwd is clamped to ±5.5 m/s (19.8 km/h) per-impact budget to prevent AI velocity spikes
assert(Math.abs(victim.speedKmh-19.8)<.001 && victim.lateralKick>.9 && victim.yawKick>0);
assert.equal(contact.lastIncident?.fault,'local');
const mgr=new PitLaneManager();
mgr.configure('f1','slick_medium');
assert.equal(mgr.updatePlan({refuelLiters:40}).refuelLiters,0);
const input={carPos:new Vector3(),speedKmh:0,trackDistM:55,totalTrackLengthM:track.totalLengthM,
  inPitLane:true,pitConfig:pit,assignedPitBoxPos:new Vector3()};
assert(mgr.update(.5,input).pitStopActive);
assert.equal(mgr.updatePlan({compound:'wet'}).compound,'slick_medium');
assert(mgr.update(2,input).servicedThisVisit);
assert(!mgr.update(1,input).pitStopActive);
for (const [model,bank,n] of [['lexus_rc_f_gt3','gt3_v8_crossplane',8],['lamborghini_huracan_gt3_evo2','gt3_v10',10],
  ['aston_martin_valkyrie_lmh','',12]] as const) {
  const v=VehicleRegistry.getVehicle(model),m=resolveVehicleAudioManifest(v);
  const w=buildWorkletVehicleConfig(m,v.audioProfile);
  assert.equal(w.firingAnglesDeg.length,n);
  for(const bands of [m.engine.onThrottleSamples,m.engine.offThrottleSamples]) {
    assert.equal(bands.length,0);
    assert.equal(m.orderFamily ?? "", bank);
  }
}
for(const [model,laps,weather] of [['porsche_911_rsr_19_992',12,false],['redbull_rb22_2026',16,false],['lexus_rc_f_gt3',4,true]] as const) {
  const field=new CompetitionField();
  const grid=buildGrid('duel',model,17);
  field.start(new AiTrack(track,VehicleRegistry.getVehicle(model)),laps,grid,pit);
  const car=field.cars[0];
  // A deliberately short first tank forces a forecast-driven stop. The
  // other car has enough to finish the same 12-lap sprint without stopping.
  if(model==='porsche_911_rsr_19_992') car.stint.fuelL=30;
  let stationary=0,maxStep=0,lastFuel=car.stint.fuelL,added=0;
  const reasons=new Set<string>();
  const last=car.worldPos.clone();
  for(let tick=0;tick<30*210*laps && car.finish===null;tick++) {
    field.update(0,0,1/30,20,weather && tick>500 ? .75 : 0);
    maxStep=Math.max(maxStep,last.distanceTo(car.worldPos));
    last.copy(car.worldPos);
    if(car.pit) {
      reasons.add(car.pit.reason);
      if(car.speedKmh===0) stationary++;
      if(car.distanceM>=6970 || car.distanceM<315) assert(car.speedKmh<=60.5, String(car.speedKmh));
    }
    added+=Math.max(0,car.stint.fuelL-lastFuel);
    lastFuel=car.stint.fuelL;
  }
  console.log(model,{laps,completed:car.completed,stops:car.stops,stationary:stationary/30,maxStep,added,reasons,
    fuelPerLap:car.stint.used/laps,health:car.stint.tyreHealth,remaining:car.stint.fuelL});
  assert.equal(car.completed,laps);
  assert(maxStep<4 && stationary>=70 && car.stops>=1 && lastFuel>0);
  if(weather) assert.equal(car.stint.compound,'wet');
  else if(model==='redbull_rb22_2026') assert.equal(added,0);
  else {
    assert(added>0);
    assert.equal(field.cars[1].stops,0);
  }
}

for(const mode of ['wec','imsa'] as const) {
  const field=new CompetitionField(), grid=buildGrid(mode,'porsche_911_rsr_19_992',25);
  grid.rotate=true;
  field.start(new AiTrack(track),3,grid,pit,10);
  const boxes=new Set(field.cars.map(c=>c.box));
  assert.equal(boxes.size,pit.stallCount-1);
  let closest=Infinity;
  for(let tick=0;tick<30*720 && field.cars.some(c=>c.finish===null);tick++) {
    field.update(0,0,1/30,20);
    for (const c of field.cars) {
      if(!c.pit) continue;
      for (const other of field.cars) if(other!==c && other.pit)
        closest=Math.min(closest,c.worldPos.distanceTo(other.worldPos));
    }
  }
  assert(closest>2);
  console.log(mode,'pit rotation',closest,field.cars.map(c=>[c.completed,c.stops,c.driver]).slice(-4));
  assert(field.cars.every(c=>c.completed===3 && c.driver===c.entry!.crew.length-1 && c.stops>=c.driver));
}
