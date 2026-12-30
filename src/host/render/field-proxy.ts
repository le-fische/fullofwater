import * as THREE from 'three';
import { compactStaticGeometry } from './compact-geometry';

// Vite emits hashed URLs. Node-only tests and vehicles without a bake use the normal batch.
const assets = typeof window === 'undefined' ? {} :
  import.meta.glob<string>('./field/*.bin', { eager:true, query:'?url', import:'default' });

export function decodeFieldProxy(buffer:ArrayBuffer) {
  const count=new Uint16Array(buffer,0,1)[0];
  const offset=2+6*count;
  if (!count || offset>=buffer.byteLength || (buffer.byteLength-offset)%6) throw Error('Invalid field mesh');
  const bytes=new Uint8Array(buffer);
  const positions=new Float32Array(count*3), colors=new Float32Array(count*3);
  const color=new THREE.Color();
  for(let i=0;i<count;i++) {
    const k=2+6*i;
    for(let j=0;j<3;j++) positions[i*3+j]=(bytes[k+j]-128)/8;
    color.setRGB(bytes[k+3]/255,bytes[k+4]/255,bytes[k+5]/255,THREE.SRGBColorSpace).toArray(colors,i*3);
  }
  const indices=new Uint16Array(buffer,offset);
  if(indices.some(i=>i>=count)) throw Error('Invalid field indices');
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(positions,3));
  geo.setAttribute('color',new THREE.BufferAttribute(colors,3));
  geo.setIndex(new THREE.BufferAttribute(indices,1));
  geo.computeVertexNormals();
  compactStaticGeometry(geo);
  return geo;
}

export async function fieldProxy(id:string) {
  const url=assets['./field/'+id+'.bin'];
  if(!url) return;
  try {
    const response=await fetch(url,{signal:AbortSignal.timeout(4000)});
    if(response.ok) return decodeFieldProxy(await response.arrayBuffer());
  } catch { /* The normal instanced car is always available. */ }
  return undefined;
}
