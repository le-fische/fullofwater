import { headlampGlow, highBeam, lowBeam } from './headlamp-glow';
import type { RemoteCarRig } from './remote-car-rig';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { compactStaticGeometry } from './compact-geometry';

// Build once from the assembled car (including the extracted wheels). Collapse
// triangles smaller than a distant pixel in car space. The same cell across
// paint, glass and trim gets exactly the same position, retaining separate UVs.
function distantGeometry(source: THREE.BufferGeometry, matrix: THREE.Matrix4) {
  const p = source.attributes.position, index = source.index;
  const n = source.attributes.normal, uv = source.attributes.uv, color = source.attributes.color;
  const point = new THREE.Vector3(), normal = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  const cells = new Int32Array(p.count);
  const scale = 20;
  for (let i=0; i<p.count; i++) {
    point.fromBufferAttribute(p,i).applyMatrix4(matrix).multiplyScalar(scale).round();
    cells[i] = (point.x+512)*1048576 + (point.y+512)*1024 + (point.z+512);
  }
  const positions:number[]=[], normals:number[]=[], coords:number[]=[], colors:number[]=[], faces:number[]=[];
  const remap = new Int32Array(p.count);
  function vertex(i:number) {
    if (remap[i]) return remap[i]-1;
    const cell=cells[i];
    positions.push(((cell>>20)-512)/scale, (((cell>>10)&1023)-512)/scale, ((cell&1023)-512)/scale);
    if (n) {
      normal.fromBufferAttribute(n,i).applyNormalMatrix(normalMatrix);
      normals.push(normal.x,normal.y,normal.z);
    }
    if (uv) coords.push(uv.getX(i),uv.getY(i));
    if (color) colors.push(color.getX(i),color.getY(i),color.getZ(i));
    remap[i]=positions.length/3;
    return remap[i]-1;
  }
  const reverse=matrix.determinant()<0;
  for (let i=0; i<(index?.count ?? p.count); i+=3) {
    const a=index?.getX(i) ?? i, b=index?.getX(i+1) ?? i+1, c=index?.getX(i+2) ?? i+2;
    if (cells[a]===cells[b] || cells[a]===cells[c] || cells[b]===cells[c]) continue;
    faces.push(vertex(a),vertex(reverse?c:b),vertex(reverse?b:c));
  }
  if (!faces.length) return;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  if (n) geo.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  if (uv) geo.setAttribute('uv',new THREE.Float32BufferAttribute(coords,2));
  if (color) geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(faces);
  compactStaticGeometry(geo);
  return geo;
}

export class FieldBatch {
  private parts: THREE.InstancedMesh[] = [];
  private matrices: THREE.Matrix4[] = [];
  private brakes: boolean[] = [];
  private beams: number[] = [];
  private glow?: THREE.InstancedMesh;
  private lens?: THREE.MeshStandardMaterial;
  private carBounds = new THREE.Sphere(new THREE.Vector3(),4);
  private bounds = new THREE.Sphere();
  private point = new THREE.Vector3();
  private lamps = new Map<THREE.InstancedMesh,THREE.Color>();
  private braking = new THREE.Color(3,.04,.01);

  private proxy?: THREE.InstancedMesh;
  private caster?: THREE.InstancedMesh;

  resetCasters() {
    if (this.caster) {
      this.caster.count = 0;
      this.caster.visible = false;
    }
  }

  addCaster(matrix: THREE.Matrix4) {
    const caster = this.caster;
    if (!caster) return;
    caster.visible = true;
    caster.setMatrixAt(caster.count++, matrix);
    caster.instanceMatrix.needsUpdate = true;
  }

  get hasProxy() { return !!this.proxy; }
  constructor(scene: THREE.Scene, rig: RemoteCarRig, capacity: number, geometry?: THREE.BufferGeometry) {
    if (geometry) {
      this.proxy=new THREE.InstancedMesh(geometry,new THREE.MeshLambertMaterial({
        vertexColors:true,side:THREE.DoubleSide
      }),capacity);
      this.proxy.name='Field silhouette';
      this.proxy.visible=false;
      this.proxy.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(this.proxy);
      // Shadow draws use the baked body even when the camera sees the HD rig.
      // Keep these instances independent of the mirror and main view frusta.
      const material = new THREE.MeshBasicMaterial({
        colorWrite: false, depthWrite: false, side: THREE.DoubleSide
      });
      this.caster = new THREE.InstancedMesh(geometry, material, Math.min(capacity, 4));
      this.caster.name = 'Field shadow casters';
      this.caster.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.caster.frustumCulled = false;
      this.caster.castShadow = true;
      this.resetCasters();
      scene.add(this.caster);
    }
    if (rig.category !== 'f1') {
      const {geometry,material}=headlampGlow(rig.category==='prototype');
      this.glow=new THREE.InstancedMesh(geometry,material,capacity);
      this.glow.name='Field headlamps';
      this.glow.visible=false;
      this.glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(this.glow);
    }
    const root=rig.root;
    root.updateWorldMatrix(true,true);
    const inverse = root.matrixWorld.clone().invert();
    for (const child of root.children) child.traverseVisible(mesh => {
      if (mesh.name==='Front lens glow' || !(mesh instanceof THREE.Mesh) || mesh instanceof THREE.SkinnedMesh) return;
      const transform = new THREE.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld);
      const geo = Array.isArray(mesh.material) ? mesh.geometry.clone().applyMatrix4(transform)
        : distantGeometry(mesh.geometry,transform);
      if (!geo) return;
      // The template rig may flash independently of every batched instance.
      const material = mesh.material===rig.headlightLensMaterial
        ? (this.lens ??= rig.headlightLensMaterial.clone()) : mesh.material;
      const brake = material === rig.brakeLightMaterial;
      const lamp = brake || material === rig.taillightMaterial;
      const part = new THREE.InstancedMesh(geo,lamp ? new THREE.MeshBasicMaterial() : material,lamp ? Math.max(2,capacity) : capacity);
      if (lamp) this.lamps.set(part,new THREE.Color(brake ? 0x420000 : 0xbc1000));
      part.name='Distant_'+mesh.name;
      part.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      part.count=0;
      part.visible=false;
      this.parts.push(part);
      scene.add(part);
    });
    // A distant wheel no longer steers independently. Join its material
    // siblings in car space once, keeping emissive brake instances dynamic.
    const buckets=new Map<string,THREE.InstancedMesh[]>();
    for(const part of this.parts) {
      if(this.lamps.has(part) || Array.isArray(part.material) || part.material.transparent) continue;
      const key=part.material.uuid+Object.keys(part.geometry.attributes).join('/');
      const list=buckets.get(key);
      if(list) list.push(part);
      else buckets.set(key,[part]);
    }
    for(const list of buckets.values()) {
      if(list.length<2) continue;
      const merged=mergeGeometries(list.map(p=>p.geometry));
      if(!merged) continue;
      for(const part of list) {
        part.geometry.dispose();
        if(part===list[0]) part.geometry=merged;
        else {
          part.removeFromParent();
          part.dispose();
          this.parts.splice(this.parts.indexOf(part),1);
        }
      }
    }
  }

  add(matrix: THREE.Matrix4, braking=false, headlights=false, flash=false) {
    this.beams.push(flash ? 2 : headlights ? 1 : 0);
    this.matrices.push(matrix);
    this.brakes.push(braking);
  }

  // Each model can span both sides of the player. A single group bounding
  // sphere makes every instance render in both cameras even at the grid.
  flush(frustum?: THREE.Frustum, retain=false, eye?: THREE.Vector3, range=65) {
    let far=0, visible=0, lit=0;
    let count=0;
    for (let i=0;i<this.matrices.length;i++) {
      const matrix=this.matrices[i];
      this.point.setFromMatrixPosition(matrix);
      this.carBounds.center.copy(this.point);
      if (frustum && !frustum.intersectsSphere(this.carBounds)) continue;
      if (!visible) this.bounds.set(this.point,0);
      else this.bounds.expandByPoint(this.point);
      for (const [lamp,color] of this.lamps) {
        lamp.setMatrixAt(visible,matrix);
        lamp.setColorAt(visible,this.brakes[i] ? this.braking : color);
      }
      if (this.glow && this.beams[i]) {
        this.glow.setMatrixAt(lit,matrix);
        this.glow.setColorAt(lit++,this.beams[i]===2 ? highBeam : lowBeam);
      }
      visible++;
      if(this.proxy && eye && this.point.distanceToSquared(eye)>range*range) {
        this.proxy.setMatrixAt(far++,matrix);
        continue;
      }
      for (const part of this.parts) if (!this.lamps.has(part)) part.setMatrixAt(count,matrix);

      count++;
    }
    this.bounds.radius+=4;
    if (this.glow) {
      this.glow.count=lit;
      this.glow.visible=lit>0;
      this.glow.boundingSphere=this.bounds;
      if (lit) {
        this.glow.instanceMatrix.needsUpdate=true;
        this.glow.instanceColor!.needsUpdate=true;
      }
    }
    for (const part of this.parts) {
      part.count=this.lamps.has(part) ? visible : count;
      part.visible=part.count>0;
      if (part.visible) {
        part.boundingSphere=this.bounds;
        part.instanceMatrix.needsUpdate=true;
        if (part.instanceColor) part.instanceColor.needsUpdate=true;
      }
    }
    if(this.proxy) {
      this.proxy.visible=far>0;
      this.proxy.count=far;
      this.proxy.boundingSphere=this.bounds;
      if(far) this.proxy.instanceMatrix.needsUpdate=true;
    }
    if (!retain) this.matrices.length=this.brakes.length=this.beams.length=0;
  }

  dispose() {
    this.lens?.dispose();
    if (this.glow) {
      this.glow.removeFromParent();
      this.glow.geometry.dispose();
      (this.glow.material as THREE.Material).dispose();
      this.glow.dispose();
    }
    if (this.caster) {
      this.caster.removeFromParent();
      (this.caster.material as THREE.Material).dispose();
      this.caster.dispose();
    }
    if(this.proxy) {
      this.proxy.removeFromParent();
      this.proxy.geometry.dispose();
      (this.proxy.material as THREE.Material).dispose();
      this.proxy.dispose();
    }
    for (const part of this.parts) {
      part.removeFromParent();
      part.geometry.dispose();
      part.dispose();
    }
    for (const lamp of this.lamps.keys()) (lamp.material as THREE.Material).dispose();
  }
}
