import * as THREE from 'three';
import { spaLineFraction } from '../gameplay/spa-ai';
import { isNurburgringCircuit, nurburgringLineFraction } from '../gameplay/nurburgring-ai';

// Bake once into the 32-column road ribbon. World-space coordinates keep the
// canopy shading stable when LOD changes or the mirror skips nearby foliage.
export function bakeSpaSurface(
  geo:THREE.BufferGeometry,
  length:number,
  trees?:THREE.InstancedMesh,
  bridges:readonly {distanceM:number}[]=[],
  circuitId = 'spa_francorchamps'
) {
  const {position,uv,color}=geo.attributes;
  const canopy=new Map<number,number>();
  const key=(x:number,z:number)=>x*65536+z;
  if(trees) {
    const m=new THREE.Matrix4();
    for(let i=0;i<trees.count;i++) {
      trees.getMatrixAt(i,m);
      const x=m.elements[12]/4,z=m.elements[14]/4;
      const r=Math.min(4,2.6*Math.hypot(m.elements[0],m.elements[1],m.elements[2]));
      for(let a=Math.floor(x-r);a<=x+r;a++) for(let b=Math.floor(z-r);b<=z+r;b++) {
        const w=1-((a-x)**2+(b-z)**2)/(r*r);
        if(w>0) canopy.set(key(a,b),Math.max(canopy.get(key(a,b))??0,w));
      }
    }
  }
  const shade=(x:number,z:number)=>canopy.get(key(x,z))??0;
  const isNurb = isNurburgringCircuit(circuitId);
  const wear=new Int16Array(position.count);
  const left=new THREE.Vector3(),right=new THREE.Vector3();
  for(let row=0;row+31<position.count;row+=32) {
    const d=uv.getY(row)*5;
    // Soft diffuse occlusion directly under the deck. The directional
    // shadow from the truss follows the sun separately.
    let deckLight=1;
    for(const bridge of bridges) {
      const delta=(d-bridge.distanceM)/3.5;
      deckLight=Math.min(deckLight,1-.23*Math.exp(-delta*delta));
    }
    const half=left.fromBufferAttribute(position,row+11).distanceTo(right.fromBufferAttribute(position,row+20))*.5;
    const dist = Math.max(0, d) % length;
    const lineFrac = isNurb ? nurburgringLineFraction(circuitId, dist, length) : spaLineFraction(dist, length);
    const line=lineFrac*Math.max(0,half-1.2);
    for(let j=0;j<32;j++) {
      const i=row+j;
      // Signed wheel-path distance, interpolated in metres across the lane.
      const lateral=(uv.getX(i)-.5)*half*5.85;
      wear[i]=Math.round(2048*THREE.MathUtils.clamp(lateral-line,-15,15));
      if(j>=11 && j<=20) {
        if(deckLight<.999) color.setXYZ(i,color.getX(i)*deckLight,color.getY(i)*deckLight,color.getZ(i)*deckLight);
        continue;
      }
      const x=position.getX(i)/4,z=position.getZ(i)/4,a=Math.floor(x),b=Math.floor(z);
      const mix=THREE.MathUtils.lerp;
      const ao=mix(mix(shade(a,b),shade(a+1,b),x-a),mix(shade(a,b+1),shade(a+1,b+1),x-a),z-b);
      const edge=Math.min(j,31-j);
      const contact=edge===3 || edge===7 ? .73 : edge===6 ? .85 : 1;
      const light=contact*(1-.39*ao)*(edge>=8 ? deckLight : 1);
      color.setXYZ(i,color.getX(i)*light,color.getY(i)*light,color.getZ(i)*light);
    }
  }
  geo.setAttribute('aWheelPath',new THREE.Int16BufferAttribute(wear,1));
}
