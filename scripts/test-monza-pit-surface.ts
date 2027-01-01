import { NordschleifeChunkStreamer } from '../src/host/streaming/chunk-streamer';
import { createTrackSurfaceResolver } from '../src/host/streaming/track-surface-resolver';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';

import { CircuitArchitecture } from '../src/host/render/circuit-architecture';
import { TracksideAssetsManager } from '../src/host/render/trackside-assets';

await RAPIER.init();
const circuitId = 'monza';
const { rawData, config, features, dem } = await loadCircuitRuntimeAssets(circuitId);
if (!features?.pitLane?.roadwayPoints) throw Error('Missing Monza pit lane');
const spline = new CircuitCenterline(circuitId, rawData, config);
const { samples } = spline;
const scene = new THREE.Scene();
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
const trackside = new TracksideAssetsManager(scene, world, samples, circuitId, { features, skipGenericBridges: true });
const arch = new CircuitArchitecture(samples, { features, dem, trackside });
arch.group.updateMatrixWorld(true);

const streamer = new NordschleifeChunkStreamer(scene,world,RAPIER,spline,{config,features,dem});
streamer.update(0);
for (const chunk of streamer.activeChunks.values()) {
  const g=chunk.visualMesh.geometry;
  if (g.attributes.aWheelPath?.count!==g.attributes.position.count) throw Error('Missing Monza wear data');
}
world.step();
const down = new THREE.Vector3(0, -1, 0);
const failures: string[] = [];
let checks = 0;
function probe(p: THREE.Vector3, label: string, buildings: boolean) {
  checks++;
  const origin = p.clone().setY(p.y + 3);
  const hit = world.castRay(new RAPIER.Ray(origin, down), 6, true);
  if (!hit || Math.abs(hit.timeOfImpact - 3) > 0.45) failures.push(label + ' surface ' + hit?.timeOfImpact);
  if (buildings && new THREE.Raycaster(origin, down, 0, 2.55).intersectObject(arch.group, true).length)
    failures.push(label + ' building');
}
const surface = createTrackSurfaceResolver(spline, features, config);
const points = features.pitLane.roadwayPoints;
for (let i = 1; i < points.length; i++) {
  const a = new THREE.Vector3().copy(points[i-1]);
  const b = new THREE.Vector3().copy(points[i]);
  const right = b.clone().sub(a).cross(new THREE.Vector3(0,1,0)).normalize();
  const steps = Math.ceil(a.distanceTo(b));
  for (let j = 0; j < steps; j++) {
    const p = a.clone().lerp(b, j / steps);
    for (const offset of [-0.95, 0, 0.95]) {
      probe(p.clone().addScaledVector(right, offset), points[i-1].trackDistM + '/' + offset, j === 0);
    }
  }
}
// Check the strip between the main road and pit pavement along the
// entire bypass, especially between spline samples on the hairpins.
for (let i = 0; i < samples.length; i++) {
  const s = samples[i];
  if (s.distance > 215 && s.distance < 5225) continue;
  const next = samples[(i + 1) % samples.length];
  for (let j = 0; j < 5; j++) {
    const t = j / 5;
    const right = s.binormal.clone().lerp(next.binormal, t).normalize().negate();
    const p = s.position.clone().lerp(next.position, t);
    p.addScaledVector(right, THREE.MathUtils.lerp(s.trackWidth, next.trackWidth, t) / 2 + 0.08);
    probe(p, 'shoulder ' + s.distance + '/' + j, false);
  }
}
for (const s of samples) {
  if (!(s.distance >= 5225 && s.distance <= 5240 || s.distance >= 195 && s.distance <= 215)) continue;
  const right = s.tangent.clone().cross(new THREE.Vector3(0,1,0)).normalize();
  for (let offset = 0.25; offset <= 3; offset += 0.25) {
    const p = s.position.clone().addScaledVector(right, s.trackWidth / 2 + offset);
    probe(p, s.distance + '/' + offset, true);
    if (!['asphalt', 'rumble_kerb'].includes(surface(p.x, p.z))) failures.push('unpaved taper at ' + s.distance);
  }
}
// Rectangular chassis and wheel probes along the *incoming* tangent, so
// turning with the spline cannot hide a barrier across an escape road.
const body = new RAPIER.Cuboid(1, 0.35, 2.4);
for (const [station, length, lanes] of [
  [580, 124, [-3, 0, 3]], [1810, 98, [-3, 0, 3]], [5190, 54, [6, 8, 10]],
] as const) {
  const s = samples[Math.round(station / spline.sampleSpacingM)];
  const forward = s.tangent.clone().setY(0).normalize();
  const right = forward.clone().cross(new THREE.Vector3(0, 1, 0));
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0),
    Math.atan2(forward.x, forward.z));
  for (const lateral of lanes) {
    let lastY = s.position.y;
    for (let d = 0; d <= length; d++) {
      const p = s.position.clone().addScaledVector(right, lateral).addScaledVector(forward, d);
      p.y = lastY + 2;
      const hit = world.castRay(new RAPIER.Ray(p, down), 4, true);
      const label = station + ' + ' + d + ' at ' + lateral;
      if (!hit || Math.abs(hit.timeOfImpact - 2) > 0.17) {
        failures.push('blocked or missing floor ' + label);
        break;
      }
      lastY = p.y - hit.timeOfImpact;
      p.y = lastY + 0.56;
      if (world.intersectionWithShape(p, rotation, body)) failures.push('chassis blocked ' + label);
      for (const side of [-0.86, 0.86]) {
        const wheel = p.clone().addScaledVector(right, side);
        const floor = world.castRay(new RAPIER.Ray(wheel, down), 1, true);
        if (!floor || Math.abs(floor.timeOfImpact - 0.56) > 0.16) failures.push('wheel gap ' + label);
      }
      checks += 4;
    }
  }
}

// Bounds measured out from the white line. The upper bound also catches
// accidentally removing the physical wall when widening the escape.
for (const [station, sign, min, max] of [
  [660,-1,70,78], [690,1,11,18], [1200,-1,22,40], [1900,1,45,62],
  [2300,-1,30,40], [2600,-1,30,40], [3700,1,61,67], [3900,1,13,20],
  [4900,-1,45,52], [5000,-1,30,42], [5210,1,5.4,6.2], [5220,1,5.4,6.2],
]) {
  const s = samples[Math.round(station / spline.sampleSpacingM)];
  const origin = s.position.clone().setY(s.position.y + 0.5);
  const dir = s.tangent.clone().cross(new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(sign);
  const hit = world.castRay(new RAPIER.Ray(origin, dir), 85, true);
  const clearance = (hit?.timeOfImpact ?? Infinity) - s.trackWidth / 2;
  if (clearance < min || clearance > max) failures.push('wall clearance ' + station + ' = ' + clearance);
  checks++;
}

// Shoot horizontally from the racing surface. This checks the concrete
// spine through the timing seam, independently of the painted edge.
const pit = features.pitLane;
for (let d=pit.wallStartM; d<spline.totalLengthM+pit.wallEndM-1; d+=.5) {
  const u=d%spline.totalLengthM;
  const i=Math.min(samples.length-1,Math.floor(u/spline.sampleSpacingM));
  const a=samples[i], b=samples[(i+1)%samples.length];
  const t=(u-a.distance)/spline.sampleSpacingM;
  const origin=a.position.clone().lerp(b.position,t);
  origin.y+=.5;
  const right=a.tangent.clone().lerp(b.tangent,t).cross(new THREE.Vector3(0,1,0)).normalize();
  const hit=world.castRay(new RAPIER.Ray(origin,right),pit.wallOffsetM+1,true);
  if(!hit || Math.abs(hit.timeOfImpact-pit.wallOffsetM)>.65) failures.push('pit wall '+d+'/'+hit?.timeOfImpact);
  checks++;
}
// Probe the actual raised collision faces, including the recorded grip type.
for (const kerb of features.sausageKerbs ?? []) {
  const d=(kerb.startM+kerb.endM)/2;
  const sample=samples[Math.round(d/spline.sampleSpacingM)];
  const right=sample.tangent.clone().cross(new THREE.Vector3(0,1,0)).normalize();
  const sign=kerb.driverSide==='right'?1:-1;
  const p=sample.position.clone().addScaledVector(right,sign*(sample.trackWidth/2+kerb.offsetFromEdgeM));
  const hit=world.castRay(new RAPIER.Ray(p.clone().setY(p.y+1),down),2,true);
  if (!hit || (hit.collider as any).userData?.phase2!=='sausage_kerb' || surface(p.x,p.z)!=='rumble_kerb')
    failures.push('raised kerb '+d+' '+surface(p.x,p.z)+' '+JSON.stringify((hit?.collider as any)?.userData));
  checks++;
}
const length3D = samples.reduce((sum, p, i) =>
  sum + p.position.distanceTo(samples[(i + 1) % samples.length].position), 0);
console.log(`Monza distance table ${spline.totalLengthM.toFixed(2)} m, closed 3D polyline ${length3D.toFixed(2)} m`);
if (failures.length) throw Error(`${failures.length} Monza failures: ${failures.slice(0, 20).join(', ')}`);
console.log(`Passed ${checks} Monza pit, runoff, chassis and barrier checks`);

// Verify every open Monza garage bay is contained in pit/garage status, has floor support,
// clear drive-out path, and resets back inside the bay on manual/pit respawn.
let garageChecks = 0;
for (const bay of trackside.garageBays) {
  if (!bay.isOpen) continue;
  garageChecks++;
  const proj = spline.projectPosition(bay.spawnPos);
  if (!trackside.isInGarageBay(bay.spawnPos)) {
    throw Error(`Monza garage bay ${bay.bayNumber} spawnPos not detected by isInGarageBay()`);
  }
  if (!trackside.isInPitLane(bay.spawnPos, proj.distanceMeters)) {
    throw Error(`Monza garage bay ${bay.bayNumber} spawnPos not detected by isInPitLane()`);
  }
  const respawn = trackside.getPitRespawnPose(bay.spawnPos);
  if (!respawn || respawn.position.distanceTo(bay.spawnPos) > 0.25) {
    throw Error(`Monza garage bay ${bay.bayNumber} getPitRespawnPose() moved car out of bay`);
  }
  const floorHit = world.castRay(
    new RAPIER.Ray({ x: bay.spawnPos.x, y: bay.spawnPos.y + 0.5, z: bay.spawnPos.z }, { x: 0, y: -1, z: 0 }),
    2.5,
    true
  );
  if (!floorHit || floorHit.timeOfImpact > 1.2) {
    throw Error(`Monza garage bay ${bay.bayNumber} missing solid floor collider (${floorHit?.timeOfImpact})`);
  }
  const fwdHit = world.castRay(
    new RAPIER.Ray({ x: bay.spawnPos.x, y: bay.spawnPos.y + 0.3, z: bay.spawnPos.z }, { x: bay.forwardDir.x, y: 0, z: bay.forwardDir.z }),
    20.0,
    true
  );
  if (fwdHit && fwdHit.timeOfImpact < 12.0) {
    throw Error(`Monza garage bay ${bay.bayNumber} drive-out obstructed at ${fwdHit.timeOfImpact.toFixed(2)} m`);
  }
}
console.log(`Passed ${garageChecks} open Monza garage bay containment, floor, respawn & drive-out checks`);
streamer.dispose();
arch.dispose();
trackside.dispose();
world.free();
