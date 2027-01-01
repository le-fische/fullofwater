import * as THREE from 'three';
import { mergeStaticGroupByMaterial } from './geometry-batching';

const cache = new WeakMap<THREE.Group,Promise<THREE.Group>>();

const INTERIOR_PRUNE_RE = /(cockpit|interior|dashboard|steering|seat|harness|pedal|mirror_interior|driver|helmet)/i;
const KEEP_NODE_RE = /(glass|window|windshield|wheel|spin|caliper|headlight|taillight|brake|signal|rain_light|group_dynamics)/i;
const LIGHT_NAME_RE = /(headlight_emissive|signal_front_emissive|taillight_strip_emissive|taillight_brake_emissive|tailgate_brake_emissive|taillight_emissive)/i;

function isProtectedNode(obj: THREE.Object3D): boolean {
  const n = obj.name || '';
  if (KEEP_NODE_RE.test(n) || LIGHT_NAME_RE.test(n)) return true;
  if (n.startsWith('Wheel_Node_') || n.startsWith('Spin_Node_') || n === 'Group_Dynamics') return true;
  if (obj instanceof THREE.Mesh && obj.material && !Array.isArray(obj.material)) {
    const mn = obj.material.name || '';
    if (LIGHT_NAME_RE.test(mn) || mn.toLowerCase().includes('emissive')) return true;
  }
  return false;
}

function finalizeOpponentModel(model: THREE.Group): THREE.Group {
  const toRemove: THREE.Object3D[] = [];
  const skip = new Set<THREE.Object3D>();
  model.traverse((obj) => {
    if (obj === model) return;
    if (isProtectedNode(obj)) {
      // Keep wheels, dynamics, and light meshes intact and out of static merging.
      if (
        obj.name.startsWith('Wheel_Node_') ||
        obj.name.startsWith('Spin_Node_') ||
        obj.name === 'Group_Dynamics' ||
        (obj instanceof THREE.Mesh && (
          LIGHT_NAME_RE.test(obj.name || '') ||
          (!Array.isArray(obj.material) && (
            LIGHT_NAME_RE.test(obj.material?.name || '') ||
            (obj.material?.name || '').toLowerCase().includes('emissive')
          ))
        ))
      ) {
        skip.add(obj);
      }
      return;
    }
    if (obj instanceof THREE.Mesh && INTERIOR_PRUNE_RE.test(obj.name || '')) {
      toRemove.push(obj);
    }
  });
  for (const obj of toRemove) obj.removeFromParent();
  mergeStaticGroupByMaterial(model, {
    skip,
    spatialCellSizeM: 0,
    namePrefix: 'Opponent_Merged',
  });
  // Also merge static sub-meshes inside each Wheel_Node_* / Spin_Node_* container by material
  // while keeping the node transforms intact so steering & spinning still work identically.
  model.traverse((obj) => {
    if (obj.name.startsWith('Wheel_Node_') || obj.name.startsWith('Spin_Node_')) {
      const subSkip = new Set<THREE.Object3D>();
      obj.traverse((child) => {
        if (child === obj) return;
        if (child.name.startsWith('Spin_Node_') || child.name.startsWith('Wheel_Node_')) {
          subSkip.add(child);
        }
      });
      if (obj.children.length > 1) {
        mergeStaticGroupByMaterial(obj, {
          skip: subSkip,
          spatialCellSizeM: 0,
          namePrefix: 'Opponent_Wheel_Merged',
        });
      }
    }
  });
  return model;
}

// Preserve original normals, UV seams, material assignments and wheel hierarchy.
// Prune hidden interiors, gently simplify large meshes, and merge static exterior parts by material.
export function opponentTemplate(source: THREE.Group): Promise<THREE.Group> {
  const existing = cache.get(source);
  if (existing) return existing;
  const task = new Promise<THREE.Group>((resolve)=>{
    const model = source.clone(true);
    const meshes: THREE.Mesh[] = [];
    const parts: {positions:Float32Array; indices:Uint32Array}[] = [];
    let totalIndices = 0;
    model.traverse(m=>{
      if (!(m instanceof THREE.Mesh) || m instanceof THREE.SkinnedMesh || m.geometry.groups.length) return;
      if (INTERIOR_PRUNE_RE.test(m.name || '') && !KEEP_NODE_RE.test(m.name || '')) return;
      const {index,attributes} = m.geometry;
      if (!index || index.count<2400 || !(attributes.position instanceof THREE.BufferAttribute) ||
          !(attributes.position.array instanceof Float32Array)) return;
      totalIndices += index.count;
      meshes.push(m);
      parts.push({positions:attributes.position.array,indices:new Uint32Array(index.array)});
    });
    // Skip spawning a WASM simplifier worker when the opponent is already lightweight (<= 60k tris).
    if (!parts.length || totalIndices <= 180_000) return resolve(finalizeOpponentModel(model));
    const worker = new Worker(new URL('./opponent-lod.worker.ts',import.meta.url),{type:'module'});
    const timer = setTimeout(()=>finish(finalizeOpponentModel(model)),4000);
    function finish(group: THREE.Group) {
      clearTimeout(timer);
      worker.terminate();
      resolve(group);
    }
    worker.onerror = ()=>finish(finalizeOpponentModel(model));
    worker.onmessage = ({data}:MessageEvent<(Uint32Array|null)[]>)=>{
      data.forEach((indices,i)=>{
        if (!indices) return;
        const mesh = meshes[i];
        const geometry = new THREE.BufferGeometry();
        for (const [name,attr] of Object.entries(mesh.geometry.attributes)) geometry.setAttribute(name,attr);
        geometry.setIndex(new THREE.BufferAttribute(indices,1));
        mesh.geometry = geometry;
      });
      finish(finalizeOpponentModel(model));
    };
    worker.postMessage(parts,parts.map(p=>p.indices.buffer));
  }).catch(()=>source);
  cache.set(source,task);
  return task;
}
