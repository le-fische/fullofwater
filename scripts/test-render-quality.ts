import { RearViewMirrorRenderer } from '../src/host/render/cockpit/rear-view-mirror';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { compactStaticGeometry, splitRoadStrips, prepareRoadLod, updateRoadLod } from '../src/host/render/compact-geometry';
import { PostProcessingPipeline } from '../src/host/render/post-processing';
import { FoliageCells } from '../src/host/streaming/foliage-lod';
import { buildTreeLodGeometry } from '../src/host/streaming/forest-foliage';
import { NordschleifeCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { CircuitTerrain } from '../src/host/render/terrain';
import { HarborReflection } from '../src/host/render/water';


// Count completed camera renders, including when every frame requests shadows.
const mirror = new RearViewMirrorRenderer();
const root = new THREE.Group();
root.visible = false;
const scene = new THREE.Scene();
const pos = new THREE.Vector3();
const rotation = new THREE.Quaternion();
let captures = 0;
let activeTarget: THREE.WebGLRenderTarget | null = null;
const mirrorRenderer = {
  capabilities: {isWebGL2: true},
  extensions: {has: () => true},
  shadowMap: {enabled: true, autoUpdate: true, needsUpdate: true},
  toneMapping: THREE.ACESFilmicToneMapping,
  getRenderTarget: () => activeTarget,
  setRenderTarget: (target: THREE.WebGLRenderTarget | null) => { activeTarget = target; },
  render: () => {
    assert.equal(mirrorRenderer.shadowMap.enabled, true);
    assert.equal(mirrorRenderer.shadowMap.autoUpdate, false);
    assert.equal(mirrorRenderer.shadowMap.needsUpdate, false);
    captures++;
  },
} as unknown as THREE.WebGLRenderer;
for (const [preset, expected] of [['ultra',60],['high',40],['performance',30]] as const) {
  mirror.setQualityPreset(preset);
  mirror.reset();
  captures = 0;
  for (let frame = 0; frame < 120; frame++) {
    const now = frame*1000/120;
    if (mirror.shouldCapture(now, false)) mirror.render(mirrorRenderer,scene,pos,rotation,root,now);
  }
  assert.equal(captures, expected);
  assert.equal(root.visible,false);
  assert.equal(mirrorRenderer.shadowMap.enabled,true);
  assert.equal(activeTarget,null);
}
mirror.setQualityPreset('ultra');
mirror.reset();
captures=0;
for(let i=0;i<120;i++) {
  const now=i*1000/120;
  if(mirror.shouldCapture(now,true,true)) mirror.render(mirrorRenderer,scene,pos,rotation,root,now);
}
assert.equal(captures,30);
for (const everyFrame of [false,true]) {
  mirror.reset();
  captures = 0;
  let last = 0;
  for (let frame = 0; frame < 120; frame++) {
    const now = frame*1000/120;
    if (!mirror.shouldCapture(now,everyFrame || frame%2===0)) continue;
    mirror.render(mirrorRenderer,scene,pos,rotation,root,now);
    assert.ok(now-last <= 25.01, 'Shadow updates starved the mirror');
    last = now;
  }
  assert.equal(captures, everyFrame ? 40 : 60);
}
assert.ok(mirror.shouldCapture(1600,true), 'Refresh immediately after a stall');
mirrorRenderer.render = () => { throw Error('test render failure'); };
root.visible = true;
assert.throws(()=>mirror.render(mirrorRenderer,scene,pos,rotation,root,1600),/test render failure/);
assert.equal(root.visible,true);
assert.equal(activeTarget,null);
assert.equal(mirrorRenderer.shadowMap.enabled,true);
assert.equal(mirrorRenderer.toneMapping,THREE.ACESFilmicToneMapping);
assert.equal(mirrorRenderer.shadowMap.autoUpdate, true);
assert.equal(mirrorRenderer.shadowMap.needsUpdate, true);
mirror.dispose();

const renderer = {
  capabilities: { isWebGL2: true },
  getSize: (v: THREE.Vector2) => v.set(1920, 1080),
  getPixelRatio: () => 1,
} as THREE.WebGLRenderer;
const pipeline = new PostProcessingPipeline(renderer, new THREE.Scene(), new THREE.PerspectiveCamera());
for (const preset of ['ultra', 'performance', 'high'] as const) {
  pipeline.applyPreset(preset);
  pipeline.setSize(1920, 1080, .75);
  assert.equal(pipeline.isEnabled(), preset !== 'performance');
  assert.equal(pipeline.isBloomEnabled(), preset !== 'performance');
  assert.deepEqual(pipeline.getLightingResolution(), { width: 720, height: 405 });
  assert.deepEqual(pipeline.getBloomResolution(), pipeline.getLightingResolution());
}
pipeline.dispose();

const source = new THREE.InstancedMesh(buildTreeLodGeometry(0), new THREE.MeshStandardMaterial(), 180);
const variant = Uint8Array.from({ length: source.count }, (_, i) => i % 4);
source.geometry.setAttribute('aTreeVariant', new THREE.InstancedBufferAttribute(variant, 1));
for (let i = 0; i < source.count; i++) source.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 3, 0, 0));
const forest = new FoliageCells(source);
assert.equal(forest.cells.length, 3);
forest.setPreset('ultra');
forest.updateLod(new THREE.Vector3());
assert.equal(forest.cells[0].geometry.drawRange.count, 18);
assert.equal(forest.cells[0].castShadow, true);
assert.equal(forest.cells[2].geometry.drawRange.count, 12);
forest.setPreset('performance');
forest.updateLod(new THREE.Vector3(3000, 0, 0));
for (const cell of forest.cells) {
  assert.equal(cell.geometry.drawRange.count, 6);
  assert.equal(cell.count, 24);
  assert.ok(cell.frustumCulled && !cell.castShadow);
  for (let i = 0; i < cell.count; i++) {
    const m = new THREE.Matrix4();
    cell.getMatrixAt(i, m);
    assert.equal(cell.geometry.getAttribute('aTreeVariant').getX(i), variant[m.elements[12] / 3]);
  }
}
forest.setPreset('ultra');
forest.updateLod(new THREE.Vector3());
const saved=forest.cells.map(c=>[c.count,c.geometry.drawRange.count]);
forest.setMirrorDensity(true);
assert(forest.cells[0].count<saved[0][0]);
assert.equal(forest.cells[0].geometry.drawRange.count,6);
forest.setMirrorDensity(false);
assert.deepEqual(forest.cells.map(c=>[c.count,c.geometry.drawRange.count]),saved);
forest.dispose();
source.material.dispose();

const assets = await loadCircuitRuntimeAssets('nordschleife');
const spline = new NordschleifeCenterline('nordschleife', assets.rawData, assets.config);
const chunk = TrackMeshGenerator.generateChunkMesh(spline.samples, 0, 300, 25, assets);
const geometry = chunk.visualGeometry;
const original = geometry.clone();
const collider = chunk.collisionVertices.slice();
const bytes = (g: THREE.BufferGeometry) => Object.values(g.attributes).reduce(
  (n, a) => n + a.array.byteLength, g.index!.array.byteLength);
compactStaticGeometry(geometry);
const pieces = splitRoadStrips(geometry);
assert.ok(pieces.length > 1);
let cursor = 0;
let packedBytes = 0;
for (const part of pieces) {
  assert.ok(part.index?.array instanceof Uint16Array);
  assert.ok(part.boundingSphere && part.boundingSphere.radius > 0);
  packedBytes += bytes(part);
  const offset = original.index!.getX(cursor) - part.index.getX(0);
  for (let i = 0; i < part.index.count; i++) {
    assert.equal(part.index.getX(i) + offset, original.index!.getX(cursor++));
  }
  for (const name of ['position', 'uv', 'color', 'normal']) {
    const src = original.getAttribute(name);
    const dst = part.getAttribute(name);
    const tolerance = name === 'normal' ? 1 / 32767 : name === 'color' ? 1 / 255 : 0;
    for (let i = 0; i < dst.count; i += 7) {
      for (let j = 0; j < dst.itemSize; j++) {
        assert.ok(Math.abs(src.getComponent(offset + i, j) - dst.getComponent(i, j)) <= tolerance);
      }
    }
  }
  const full = part.index.count;
  prepareRoadLod(part);
  if (part.getAttribute('position').count >= 256) {
    const buffer = part.index;
    const center = part.boundingSphere.center;
    updateRoadLod(part, center.clone().addScalar(5000));
    assert.equal(part.drawRange.start, full);
    assert.ok(part.drawRange.count > 0 && part.drawRange.count < full);
    assert.equal(buffer.getX(full), buffer.getX(0));
    assert.equal(buffer.getX(buffer.count-1), buffer.getX(full-1));
    updateRoadLod(part, center);
    assert.equal(part.index, buffer);
    assert.deepEqual(part.drawRange, {start:0, count:full});
  }
  part.dispose();
}
assert.equal(cursor, original.index!.count);
assert.deepEqual(chunk.collisionVertices, collider);
assert.ok(packedBytes < bytes(original) * .8);
console.log('Road geometry bytes', bytes(original), '→', packedBytes, 'across', pieces.length, 'strips');
original.dispose();

const monaco = await loadCircuitRuntimeAssets('monaco');
const terrain = new CircuitTerrain(undefined, { ...monaco, trackPointSets: [monaco.rawData.points] });
for (const preset of ['high', 'ultra', 'performance', 'ultra'] as const) {
  terrain.setGraphicsPreset(preset);
  const reflections = terrain.mesh.children.filter(c => c instanceof HarborReflection);
  assert.equal(reflections.length, Number(preset === 'ultra'));
  assert.equal(terrain.mesh.getObjectByName('monaco_WaterPlane')?.visible, preset !== 'ultra');
}
terrain.dispose();
console.log('Render quality, resolution, foliage, geometry and water checks passed.');

// A single model spans both cameras. Neither pass should submit the other
// side of the grid, and the brake state must survive instance compaction.
{
  const {FieldBatch}=await import('../src/host/render/field-batches');
  const {RemoteCarRig}=await import('../src/host/render/remote-car-rig');
  const scene=new THREE.Scene();
  const rig=new RemoteCarRig('test');
  const {decodeFieldProxy}=await import('../src/host/render/field-proxy');
  const {readFileSync,readdirSync}=await import('node:fs');
  const dir=new URL('../src/host/render/field/',import.meta.url);
  const files=readdirSync(dir).filter(f=>f.endsWith('.bin'));
  assert(files.length>=9);
  const meshes=files.map(f=>{
    const geo=decodeFieldProxy(Uint8Array.from(readFileSync(new URL(f,dir))).buffer);
    geo.computeBoundingBox();
    const size=geo.boundingBox!.getSize(new THREE.Vector3());
    assert(size.z>3 && size.z<7 && size.x>1 && size.x<3,f+' dimensions '+size.toArray());
    assert(geo.index!.count<30000);
    return geo;
  });
  const batch=new FieldBatch(scene,rig,3,meshes[0]);
  const proxy=scene.getObjectByName('Field silhouette') as THREE.InstancedMesh;
  const caster = scene.getObjectByName('Field shadow casters') as THREE.InstancedMesh;
  assert(caster.castShadow && !caster.visible && caster.geometry === proxy.geometry);
  batch.addCaster(new THREE.Matrix4().makeTranslation(0,0,5));
  meshes.slice(1).forEach(m=>m.dispose());
  const camera=new THREE.PerspectiveCamera(60,1,.1,100);
  const view=()=> {
    camera.updateMatrixWorld();
    return new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  };
  batch.add(new THREE.Matrix4().makeTranslation(0,0,25),true);
  batch.add(new THREE.Matrix4().makeTranslation(0,0,-25));
  batch.add(new THREE.Matrix4().makeTranslation(0,0,-30),true);
  camera.rotation.y=Math.PI;
  batch.flush(view(),true,camera.position,16);
  assert.equal(proxy.count,1);
  assert(caster.visible && caster.count === 1);
  batch.resetCasters();
  assert(!caster.visible);
  assert.equal(caster.count,0);
  const lamp=scene.children.find(c=>(c as THREE.InstancedMesh).instanceColor) as THREE.InstancedMesh;
  assert.equal(lamp.count,1);
  assert(lamp.instanceColor!.getX(0)>1);
  camera.rotation.y=0;
  batch.flush(view());
  assert.equal(proxy.count,0);
  assert.equal(lamp.count,2);
  assert(lamp.instanceColor!.getX(0)<1 && lamp.instanceColor!.getX(1)>1);
  batch.flush(view());
  assert(!lamp.visible);
  batch.dispose();
  assert.equal(scene.children.length,0);
  rig.dispose();
}

{
  const { SceneBudget } = await import('../src/host/render/scene-budget');
  const budget = new SceneBudget();
  function frames(n: number, ms: number, dense = true) {
    for (let i = 0; i < n; i++) budget.update(ms, true, dense);
  }
  frames(100, 1000/60);
  frames(1, 300);
  frames(1, NaN);
  assert.equal(budget.scale, 1);
  frames(80, 18);
  assert.equal(budget.scale, .88);
  frames(200, 25);
  assert.equal(budget.scale, .76);
  frames(100, 10);
  assert.equal(budget.scale, .76);
  frames(900, 10);
  assert.equal(budget.scale, 1);
  frames(160, 22);
  assert.equal(budget.scale, .76);
  assert(budget.update(0, false, false));
  assert.equal(budget.scale, 1);
}
