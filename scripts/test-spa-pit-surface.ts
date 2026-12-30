import { NordschleifeChunkStreamer } from '../src/host/streaming/chunk-streamer';
import { createTrackSurfaceResolver } from '../src/host/streaming/track-surface-resolver';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { CircuitArchitecture } from '../src/host/render/circuit-architecture';
import { TracksideAssetsManager } from '../src/host/render/trackside-assets';

await RAPIER.init();
const circuitId = 'spa_francorchamps';
const { rawData, config, features, dem } = await loadCircuitRuntimeAssets(circuitId);
if (!features?.pitLane?.roadwayPoints) throw Error('Missing Spa pit lane');
const spline = new CircuitCenterline(circuitId, rawData, config);
const { samples } = spline;
const scene = new THREE.Scene();
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
const trackside = new TracksideAssetsManager(scene, world, samples, circuitId, { features, skipGenericBridges: true });
const arch = new CircuitArchitecture(samples, { features, dem, trackside });
arch.group.updateMatrixWorld(true);
const road = TrackMeshGenerator.generateChunkRawBuffers(samples, 0, samples.length, 0, { circuitId, config, features, dem });
const streamer = new NordschleifeChunkStreamer(scene,world,RAPIER,spline,{config,features,dem});
streamer.update(0);
if (streamer.activeChunks.size !== 4) throw Error('Spa should stay fully resident');
const chunks = [...streamer.activeChunks.values()];
for(const chunk of chunks) {
  const g=chunk.visualMesh.geometry;
  const path=g.getAttribute('aWheelPath');
  if (!path || path.count!==g.getAttribute('position').count || path.getX(11)>=path.getX(20))
    throw Error('Missing or reversed Spa surface wear');
}
const strips = chunks.map(c => c.collisionCollider);
const positions = strips.map(c => c.vertices());
let indexCount = 0;
for (const [i,strip] of strips.entries()) {
  const a = positions[i], b = positions[(i+1)%chunks.length];
  const stride = 25*3;
  for (let j=0;j<stride;j++) {
    if (Math.abs(a[a.length-stride+j]-b[j]) > .001) throw Error('Collision seam at Spa chunk '+i+' column '+j);
  }
  const indices = strip.indices();
  if (!indices) throw Error('Missing collision indices at Spa chunk '+i);
  for (let k=0; k<indices.length; k++) {
    const ref = road.collisionIndices[indexCount+k];
    for (let axis=0; axis<3; axis++)
      if (Math.abs(a[indices[k]*3+axis]-road.collisionVertices[ref*3+axis])>.001)
        throw Error('Collision vertex changed at strip '+i+' index '+k);
  }
  indexCount += indices.length;
}
if (indexCount !== road.collisionIndices.length) throw Error('Duplicated or missing Spa collision triangles');
const ranges = chunks.map(c => ({...c.visualMesh.geometry.drawRange}));
streamer.setMirrorPass(true);
streamer.setMirrorPass(false);
chunks.forEach((c,i) => {
  const {start,count} = c.visualMesh.geometry.drawRange;
  if (start !== ranges[i].start || count !== ranges[i].count) throw Error('Mirror changed main road LOD');
});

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
  if (s.distance > 1585 && s.distance < 6755) continue;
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
  if (!(s.distance >= 6755 && s.distance <= 6774 || s.distance >= 1560 && s.distance <= 1585)) continue;
  const right = s.tangent.clone().cross(new THREE.Vector3(0,1,0)).normalize();
  for (let offset = 0.25; offset <= 3; offset += 0.25) {
    const p = s.position.clone().addScaledVector(right, s.trackWidth / 2 + offset);
    probe(p, s.distance + '/' + offset, true);
    if (!['asphalt', 'rumble_kerb'].includes(surface(p.x, p.z))) failures.push('unpaved taper at ' + s.distance);
  }
}
const length3D = samples.reduce((sum, p, i) =>
  sum + p.position.distanceTo(samples[(i + 1) % samples.length].position), 0);
console.log(`Spa distance table ${spline.totalLengthM.toFixed(2)} m, closed 3D polyline ${length3D.toFixed(2)} m`);
if (failures.length) throw Error(`${failures.length} Spa failures: ${failures.slice(0, 10).join(', ')}`);
console.log(`Passed ${checks} pit surface probes and sampled building clearance checks`);

// Verify every open Spa garage bay is contained in pit/garage status, has floor support,
// clear drive-out path, and resets back inside the bay on manual/pit respawn.
let garageChecks = 0;
for (const bay of trackside.garageBays) {
  if (!bay.isOpen) continue;
  garageChecks++;
  const proj = spline.projectPosition(bay.spawnPos);
  if (!trackside.isInGarageBay(bay.spawnPos)) {
    throw Error(`Spa garage bay ${bay.bayNumber} spawnPos not detected by isInGarageBay()`);
  }
  if (!trackside.isInPitLane(bay.spawnPos, proj.distanceMeters)) {
    throw Error(`Spa garage bay ${bay.bayNumber} spawnPos not detected by isInPitLane()`);
  }
  const respawn = trackside.getPitRespawnPose(bay.spawnPos);
  if (!respawn || respawn.position.distanceTo(bay.spawnPos) > 0.25) {
    throw Error(`Spa garage bay ${bay.bayNumber} getPitRespawnPose() moved car out of bay`);
  }
  const floorHit = world.castRay(
    new RAPIER.Ray({ x: bay.spawnPos.x, y: bay.spawnPos.y + 0.5, z: bay.spawnPos.z }, { x: 0, y: -1, z: 0 }),
    2.5,
    true
  );
  if (!floorHit || floorHit.timeOfImpact > 1.2) {
    throw Error(`Spa garage bay ${bay.bayNumber} missing solid floor collider (${floorHit?.timeOfImpact})`);
  }
  const fwdHit = world.castRay(
    new RAPIER.Ray({ x: bay.spawnPos.x, y: bay.spawnPos.y + 0.3, z: bay.spawnPos.z }, { x: bay.forwardDir.x, y: 0, z: bay.forwardDir.z }),
    20.0,
    true
  );
  if (fwdHit && fwdHit.timeOfImpact < 12.0) {
    throw Error(`Spa garage bay ${bay.bayNumber} drive-out obstructed at ${fwdHit.timeOfImpact.toFixed(2)} m`);
  }
}
console.log(`Passed ${garageChecks} open Spa garage bay containment, floor, respawn & drive-out checks`);
streamer.dispose();
arch.dispose();
trackside.dispose();
world.free();
