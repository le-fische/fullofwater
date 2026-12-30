import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CompetitionField } from '../src/host/gameplay/competition-field';
import { buildGrid } from '../src/host/gameplay/ai-grid';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { racecraft } from '../src/host/gameplay/ai-racecraft';
import { captureField,validFrame } from '../src/host/gameplay/shared-field';
import { RemoteCarRig,createEmptyRemoteWheelState,REMOTE_FLAG_BURST,REMOTE_FLAG_HEADLIGHTS,REMOTE_FLAG_FLASH } from '../src/host/render/remote-car-rig';
import { FieldBatch } from '../src/host/render/field-batches';
import { encodePeerPoseBinaryV4, decodePeerPoseBinary } from '../src/host/net/webrtc-lobby';

const assets=await loadCircuitRuntimeAssets('spa_francorchamps');
const circuit=new CircuitCenterline('spa_francorchamps',assets.rawData,assets.config);
const model='porsche_911_rsr_19_992';
const line=new AiTrack(circuit,VehicleRegistry.getVehicle(model));
const field=new CompetitionField(), guest=new CompetitionField();
for (const f of [field,guest]) f.start(line,3,buildGrid('duel',model,33));
const car=field.cars[0];
const d=line.nodes.findIndex((n,i)=>i>500 && n.bend<.002 && n.speed>55)*line.step;
assert(d>100);
Object.assign(car,{offset:0,travel:d,distanceM:d,speedKmh:160});
const ahead={distanceM:d+19,offset:0,speedKmh:152,division:'GTD'};
racecraft(car,[car],ahead,1/30,false,.1,1,1);
assert.equal(car.flashUntil,undefined);
racecraft(car,[car],ahead,1/30,true,.1,1,2);
assert.equal(car.flashUntil,2.9);
field.elapsed=2;
const frame=JSON.parse(JSON.stringify(captureField(field)));
assert(validFrame(frame,guest));
guest.receiveField(frame);
assert.equal(guest.cars[0].flashUntil,2.9);
racecraft(car,[car],ahead,1/30,true,.1,1,4);
assert.equal(car.flashUntil,2.9,'cooldown');
const away={...ahead,offset:20};
const peer={...ahead,peerId:'peer',speedKmh:160};
for(let i=0;i<25;i++) racecraft(car,[car],away,1/30,true,.1,1,30+i/30,[peer]);
assert((car.flashUntil??0)>30,'close pursuit of remote human');
car.entry!.division='GTD';
const rear={...peer,distanceM:d-20,flashing:true};
for (const division of ['GTD','GTP']) {
  Object.assign(car,{move:'line',hold:0,offset:0});
  racecraft(car,[car],away,1/30,true,.1,1,32,[{...rear,division}]);
  assert.equal(car.move==='yield',division==='GTP');
}

const rig=new RemoteCarRig('peer');
const wheel={...createEmptyRemoteWheelState(),contactMask:15|REMOTE_FLAG_BURST|REMOTE_FLAG_HEADLIGHTS|REMOTE_FLAG_FLASH};
const packet=encodePeerPoseBinaryV4([1,2,3],[0,0,0,1],[10,0,20],80,.05,1.2,wheel,1234.5,42);
const state=decodePeerPoseBinary(packet)!.wheelState!;
assert.equal(state.contactMask,wheel.contactMask);
const clock=performance.now;
let now=100;
try {
  performance.now=()=>now;
  rig.setState(state);
  for (const elapsed of [0,220,330,500,630,840,950]) {
    now=100+elapsed;
    if (elapsed===500) rig.setState({...state,contactMask:15|REMOTE_FLAG_HEADLIGHTS});
    rig.update();
    assert.equal(rig.flashing,elapsed<900);
    assert.equal(rig.getLightIntensities().headlight,[0,330,630].includes(elapsed) ? 6.8 : 3.2);
  }
} finally {
  performance.now=clock;
}
const scene=new THREE.Scene();
const batch=new FieldBatch(scene,rig,3);
batch.add(new THREE.Matrix4().makeTranslation(0,0,-20),false,false,true);
batch.add(new THREE.Matrix4().makeTranslation(0,0,-30),false,true,false);
batch.add(new THREE.Matrix4().makeTranslation(0,0,20),false,false,true);
const camera=new THREE.PerspectiveCamera(60,2,.1,150);
batch.flush(new THREE.Frustum().setFromProjectionMatrix(camera.projectionMatrix),true);
const lamps=scene.getObjectByName('Field headlamps') as THREE.InstancedMesh;
assert.equal(lamps.count,2);
assert(lamps.instanceColor!.getX(0)>lamps.instanceColor!.getX(1));
batch.flush();
assert.equal(lamps.count,3);
batch.flush();
assert(!lamps.visible);
console.log('PASS Spa pressure, shared AI, peer flash bits and mirror batches');
