import type { RemoteCarRig } from './remote-car-rig';
import * as THREE from 'three';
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
  private carBounds = new THREE.Sphere(new THREE.Vector3(),4);
  private bounds = new THREE.Sphere();
  private point = new THREE.Vector3();
  private lamps = new Map<THREE.InstancedMesh,THREE.Color>();
  private braking = new THREE.Color(3,.04,.01);

  constructor(scene: THREE.Scene, rig: RemoteCarRig, capacity: number) {
    const root=rig.root;
    root.updateWorldMatrix(true,true);
    const inverse = root.matrixWorld.clone().invert();
    for (const child of root.children) child.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh) || mesh instanceof THREE.SkinnedMesh) return;
      const transform = new THREE.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld);
      const geo = Array.isArray(mesh.material) ? mesh.geometry.clone().applyMatrix4(transform)
        : distantGeometry(mesh.geometry,transform);
      if (!geo) return;
      const material = mesh.material;
      const brake = material === rig.brakeLightMaterial;
      const lamp = brake || material === rig.taillightMaterial;
      const part = new THREE.InstancedMesh(geo,lamp ? new THREE.MeshBasicMaterial() : material,capacity);
      if (lamp) this.lamps.set(part,new THREE.Color(brake ? 0x420000 : 0xbc1000));
      part.name='Distant_'+mesh.name;
      part.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      part.count=0;
      part.visible=false;
      this.parts.push(part);
      scene.add(part);
    });
  }

  add(matrix: THREE.Matrix4, braking=false) {
    this.matrices.push(matrix);
    this.brakes.push(braking);
  }

  // Each model can span both sides of the player. A single group bounding
  // sphere makes every instance render in both cameras even at the grid.
  flush(frustum?: THREE.Frustum, retain=false) {
    let count=0;
    for (let i=0;i<this.matrices.length;i++) {
      const matrix=this.matrices[i];
      this.point.setFromMatrixPosition(matrix);
      this.carBounds.center.copy(this.point);
      if (frustum && !frustum.intersectsSphere(this.carBounds)) continue;
      if (!count) this.bounds.set(this.point,0);
      else this.bounds.expandByPoint(this.point);
      for (const part of this.parts) part.setMatrixAt(count,matrix);
      for (const [lamp,color] of this.lamps) lamp.setColorAt(count,this.brakes[i] ? this.braking : color);
      count++;
    }
    this.bounds.radius+=4;
    for (const part of this.parts) {
      part.visible=count>0;
      part.count=count;
      if (count) {
        part.boundingSphere=this.bounds;
        part.instanceMatrix.needsUpdate=true;
        if (part.instanceColor) part.instanceColor.needsUpdate=true;
      }
    }
    if (!retain) this.matrices.length=this.brakes.length=0;
  }

  dispose() {
    for (const part of this.parts) {
      part.removeFromParent();
      part.geometry.dispose();
      part.dispose();
    }
    for (const lamp of this.lamps.keys()) (lamp.material as THREE.Material).dispose();
  }
}
