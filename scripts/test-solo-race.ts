import assert from 'node:assert/strict';
import { blueReason, lapsDown, towerGroups } from '../src/host/gameplay/race-display';
import { TrackMode } from '../src/common/types';
import { TrackLapTimer } from '../src/host/streaming/lap-timer';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { beyondTrack, referenceClock, SoloLimits } from '../src/host/gameplay/solo-rules';
import { createDriverRaceTiming } from '../src/host/gameplay/race-timing';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { PRESET_LIVERIES, isLiveryCompatibleWithVehicle } from '../src/host/render/livery-system';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { fuelFlow, wearGrip, tyreWear } from '../src/host/physics/race-consumables';

const rows = Array.from({length:20},(_,i)=>({
  ...createDriverRaceTiming({peerId:String(i),driverTag:'AI',carNumber:String(i),liveryIndex:0}),
  division:i<10?'Hypercar':'LMGT3',completedLaps:i===0?3:2,lapProgressRatio:i===0?.02:.98
}));
assert.equal(lapsDown(rows[0],rows[1]),0);
rows[0].lapProgressRatio=.99;
assert.equal(lapsDown(rows[0],rows[1]),1);
assert(towerGroups(rows,'19',10)[1].visible.includes(rows[19]));
assert.equal(blueReason('GTD','GTP',45,-.01,240,211),'FASTER CLASS');
assert.equal(blueReason('GTD','GTD',24,.99,240,220),'LAPPING');
assert.equal(blueReason('GTD','GTD',24,-.01,240,220),'');
assert.equal(blueReason('GTD','GTP',150,-.01,240,220),'');
assert.equal(blueReason('GTD','GTP',24,-.01,200,220),'');
const assets = await loadCircuitRuntimeAssets('monza');
const circuit = new CircuitCenterline('monza',assets.rawData,assets.config);
const line = new AiTrack(circuit);
const wheels = [[-.85,0,1],[.85,0,1],[-.85,0,-1],[.85,0,-1]].map(hardpoint => ({hardpoint,width:.3}));
assert(!beyondTrack(6.98,12,1,0,wheels));
assert(beyondTrack(-7.05,12,1,0,wheels));
assert(!beyondTrack(7.05,12,0,1,wheels));
const timer = new TrackLapTimer(circuit.totalLengthM, TrackMode.MONZA);
timer.update(40,false,1000);
timer.update(640,true,11000);
timer.update(2900,false,50000);
timer.update(5750,false,90000);
const crossed = timer.update(8,false,91000);
assert.equal(crossed.lastCompletedLap?.isValid,false);
assert.equal(crossed.bestLapTimeMs,null);
assert(crossed.isLapValid);
const limits = new SoloLimits();
const clean = referenceClock(line,730)-referenceClock(line,600);
assert(clean > 1);
for (let i=0;i<5;i++) {
  limits.tick(.01,true,600,line);
  assert.equal(limits.tick(clean+1,false,730,line),'');
  assert.equal(limits.remaining,0,'avoidance costs no strikes');
}
limits.tick(.01,true,600,line);
assert.match(limits.tick(clean-1,false,730,line),/GIVE BACK/);
limits.tick(1.4,false,730,line);
assert(!limits.reviewing && !limits.remaining);
limits.tick(.01,true,600,line);
limits.tick(clean-1,false,730,line);
limits.tick(.1,false,735,line,true);
assert.equal(limits.remaining,5,'finish settles retained shortcut');
for (const [returned, stopped] of [[true,false],[false,true],[false,false]]) {
  const review = new SoloLimits();
  review.observe('rival',6,90);
  review.tick(.1,true,600,line);
  review.observe('rival',-6,stopped ? 0 : 100);
  review.tick(clean+1,true,730,line);
  for (let i=0;i<35;i++) {
    review.observe('rival',returned && i>8 ? 5 : -7,100);
    review.tick(.1,false,730+i*2,line);
  }
  assert.equal(review.remaining,returned || stopped ? 0 : 5);
}
const seam = new SoloLimits();
seam.tick(.02,true,circuit.totalLengthM-8,line);
seam.tick(1,false,8,line,true);
assert(!seam.remaining);
assert(tyreWear(200,2,135,1,false,0)>tyreWear(200,2,85,1,false,0));
assert(tyreWear(200,2,85,1,true,0)>tyreWear(200,2,85,1,true,.7));
assert(wearGrip(.9)<wearGrip(.3));
assert(fuelFlow('Formula 1',1,1)<fuelFlow('GT3',1,1));
assert(fuelFlow('GT3',1,1)>fuelFlow('GT3',.5,1));
for (const v of VehicleRegistry.getAllVehicles()) {
  assert(PRESET_LIVERIES.some((_,i)=>isLiveryCompatibleWithVehicle(i,v.id,v.class)),v.id);
}
const pw=new PhysicsWorld();
await pw.init();
const ground=pw.world.createRigidBody(pw.rapier.RigidBodyDesc.fixed());
pw.world.createCollider(pw.rapier.ColliderDesc.cuboid(1000,.5,1000).setTranslation(0,-.5,0),ground);
const v=new RaycastVehicle(pw.world,pw.rapier,VehicleRegistry.getVehicle('lexus_rc_f_gt3'),{x:0,y:.65,z:0},0);
v.setConsumablesEnabled(true);
function run(seconds:number,throttle:number) {
  for(let i=0;i<seconds*240;i++) {
    v.step(1/240,0,throttle,0,false,'keyboard',0);
    pw.step();
  }
}
run(2,0);
v.fuelLiters=0;
run(3,1);
assert(Math.abs(v.getTelemetry().speedKmh)<2,'no drive on empty tank');
v.fuelLiters=10;
run(12,1);
assert(v.getTelemetry().speedKmh>100 && v.fuelLiters<10);
console.log('Solo race controls, timing, blue flags and fuel passed', {
  speed:v.getTelemetry().speedKmh, litresUsed:10-v.fuelLiters,wear:v.wheels.map(w=>w.tireWear),
});
const remaining=v.fuelLiters;
v.serviceCar(true,undefined,false);
assert.equal(v.fuelLiters,remaining,'Tyre-only service must never restore the starting fuel load');
assert(v.wheels.every(w=>w.tireWear===0));
v.wheels[1].tireWear=.33;
v.serviceCar(false,remaining+10,false);
assert.equal(v.wheels[1].tireWear,.33);
assert.equal(v.fuelLiters,remaining+10);
pw.world.free();
