import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { sharedGrid } from '../src/host/gameplay/ai-grid';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { racecraft } from '../src/host/gameplay/ai-racecraft';
import { CompetitionField, type GridCar } from '../src/host/gameplay/competition-field';
import { captureField, validFrame } from '../src/host/gameplay/shared-field';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';

const id='spa_francorchamps';
const {rawData,config,features}=await loadCircuitRuntimeAssets(id);
const line=new AiTrack(new CircuitCenterline(id,rawData,config));
const drivers=[
  {peerId:'host',vehicleId:'porsche_963_lmdh',carNumber:'7'},
  {peerId:'guest',vehicleId:'porsche_911_rsr_19_992',carNumber:'77'},
];
const [host,guest]=drivers.map(d=>{
  const field=new CompetitionField();
  field.start(line,9,sharedGrid('imsa',drivers,d.peerId,42,true),features!.pitLane,[0,1],'rolling_3lights');
  return field;
});
assert.equal(host.cars.length,59);
const send=()=>guest.receiveField(JSON.parse(JSON.stringify(captureField(host))));
send();
assert(guest.rollingFormationActive);
host.releaseRollingGreen();
send();
assert(!guest.rollingFormationActive);
assert(host.cars.every((c,i)=>c.greenTravel===guest.cars[i].greenTravel));
const proto=host.cars.find(c=>c.entry!.division==='GTP')!;
const gt=host.cars.filter(c=>c.entry!.division==='GTD').slice(0,3);
const absent={offset:20,distanceM:0,speedKmh:0};
function place(c:GridCar,distanceM:number,offset:number,speedKmh:number) {
  const side=new Vector3();
  const node=c.stint.track.sample(distanceM,c.worldPos,side);
  c.worldPos.addScaledVector(side,offset-node.offset);
  Object.assign(c,{distanceM,travel:c.startGap+distanceM,offset,shift:offset-node.offset,
    speedKmh,latVel:0,hold:0,move:'line',lane:offset,gridOffset:0});
}
place(gt[0],1900,0,225);
racecraft(gt[0],[],absent,1/30,true,0,1,10,
  [{peerId:'guest',distanceM:1880,offset:0,speedKmh:275,division:'GTP'}]);
assert.equal(gt[0].move,'yield');
assert(Math.abs(gt[0].latVel)<.25);
place(proto,1900,0,270);
proto.move='pass';
proto.hold=2;
proto.lane=3;
racecraft(proto,[],absent,1/30,true,.2,1,10,
  [{peerId:'guest',distanceM:1884,offset:3,speedKmh:310}]);
assert.equal(proto.move,'line','abandon pass when a closing car occupies the chosen side');
host.cars=[proto,...gt];
place(proto,1550,0,275);
gt.forEach((c,i)=>place(c,1585+i*19,0,205));
let clearance=Infinity;
for(let tick=0;tick<30*42;tick++){
  host.update(0,0,1/30,20);
  for(const other of gt) if(Math.abs(other.distanceM-proto.distanceM)<4.5)
    clearance=Math.min(clearance,Math.abs(proto.offset-other.offset));
}
console.log('Kemmel',proto.distanceM,gt.map(c=>c.distanceM),clearance);
assert(clearance>=1.95);
assert(gt.every(c=>proto.distanceM>c.distanceM));
host.cars=[proto];
place(proto,3075,1.35,130);
let minGap=Infinity;
for(let i=0;i<120;i++){
  host.update(0,0,1/30,20,0,[{peerId:'guest',distanceM:proto.distanceM,offset:-1.35,speedKmh:proto.speedKmh,division:'GTD'}]);
  minGap=Math.min(minGap,proto.offset+1.35);
}
assert(minGap>2,'leave room for a remote guest through Bruxelles');
const pos=proto.worldPos.clone().addScaledVector(proto.forward,-4);
const v=proto.forward.clone().multiplyScalar(proto.speedKmh/3.6+16);
host.resolveGuestContact({peerId:'guest',pos:[pos.x,pos.y+.4,pos.z],vel:[v.x,v.y,v.z],speedKmh:v.length()*3.6,
  quat:[0,Math.sin(proto.headingRad/2),0,Math.cos(proto.headingRad/2)]},1/60);
assert.equal(host.lastIncident?.peerId,'guest');
guest.cars=[guest.cars.find(c=>c.number===proto.number)!];
send();
assert.deepEqual(guest.lastIncident,host.lastIncident);
assert(!validFrame({...captureField(host),greenCm:[NaN]},guest));
guest.followHost(.5);
const frozen=guest.cars[0].travel;
guest.followHost(.5);
assert.equal(guest.cars[0].travel,frozen);
console.log('Bruxelles clearance',minGap,'m, incident',guest.lastIncident);
