import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { buildBarrierStrips } from '../src/host/physics/barrier-strips';
import { PORSCHE_963_LMDH } from '../src/vehicles/porsche-963/p963-profile';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { NordschleifeChunkStreamer } from '../src/host/streaming/chunk-streamer';
import { TracksideAssetsManager } from '../src/host/render/trackside-assets';

await RAPIER.init();
const dt=1/240;
for (const angle of [0,.38,-.38]) {
  const world=new RAPIER.World({x:0,y:0,z:0});
  world.timestep=dt;
  buildBarrierStrips(world,[],[new Vector3(-15,0,10),new Vector3(15,0,10)],.08,2,1,.51,.35,.1);
  const car=new RaycastVehicle(world,RAPIER,PORSCHE_963_LMDH,{x:0,y:.6,z:0});
  car.enableCircuitSweeps();
  world.step();
  const body=car.chassisBody;
  body.setLinvel({x:100*Math.sin(angle),y:0,z:100*Math.cos(angle)},true);
  let hard=false, maxZ=0;
  for (let i=0;i<60;i++) {
    car.step(dt,0,0,0);
    hard ||= body.isCcdEnabled();
    world.step();
    maxZ=Math.max(maxZ,body.translation().z);
  }
  console.log({angle, hard, maxZ});
  assert(hard && maxZ>5 && maxZ<9.9,'360 km/h wall interception');
  world.free();
}
const id='spa_francorchamps';
const {rawData,config,features,dem}=await loadCircuitRuntimeAssets(id);
const line=new CircuitCenterline(id,rawData,config);
const world=new RAPIER.World({x:0,y:-9.81,z:0});
world.timestep=dt;
const scene=new Scene();
const trackside=new TracksideAssetsManager(scene,world,line.samples,id,{features,skipGenericBridges:true});
const streamer=new NordschleifeChunkStreamer(scene,world,RAPIER,line,{config,features,dem});
streamer.update(0);
const car=new RaycastVehicle(world,RAPIER,PORSCHE_963_LMDH,{x:0,y:0,z:0});
car.enableCircuitSweeps();
assert(world.colliders.len()<400,'unexpected per-segment collider growth');
for(const distance of [40,3150,3370,3860,3980,4800]) {
  const a=line.samples[Math.floor(distance/line.sampleSpacingM)], p=a.position;
  car.respawn(p.x,p.y+.45,p.z,Math.atan2(a.tangent.x,a.tangent.z),a.normal);
  world.step();
  car.chassisBody.setLinvel(a.tangent.clone().multiplyScalar(72),true);
  const start=performance.now();
  for(let i=0;i<60;i++) {
    car.step(dt,0,0,0);
    world.step();
  }
  const elapsed=performance.now()-start;
  const position=new Vector3().copy(car.chassisBody.translation());
  const hit=line.projectPosition(position,Math.floor(distance/line.sampleSpacingM));
  console.log(distance,'m', (elapsed/60).toFixed(3),'ms/step');
  assert(position.distanceTo(p)>12 && Math.abs(position.y-hit.projectedPosition.y)<2);
}
trackside.dispose();
assert.equal(world.bodies.len(),1);
world.free();
