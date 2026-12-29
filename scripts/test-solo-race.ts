import assert from 'node:assert/strict';
import { blueReason, lapsDown, towerGroups } from '../src/host/gameplay/race-display';
import { SoloLimits } from '../src/host/gameplay/solo-rules';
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
const limits = new SoloLimits();
limits.tick(1,4,true);
assert.equal(limits.strikes,0);
for (let i=0;i<3;i++) {
  limits.tick(1,-1,false);
  limits.tick(.5,2,false);
  limits.tick(1,2,false);
}
assert.equal(limits.remaining,5);
assert.equal(limits.throttle(1,1,false),1);
assert.equal(limits.throttle(1,1,true),.5);
assert.equal(limits.remaining,4);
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
