// Offline build. With Vite running, call (await import('/scripts/bake-field.mjs')).bake()
// in a local browser. Supply a writer for automated builds. Never imported by the game.
import * as THREE from 'three';
import {buildGrid} from '../src/host/gameplay/ai-grid.ts';
import {opponentTemplate} from '../src/host/render/opponent-lod.ts';
import {loadVehicleTemplate} from '../src/host/render/vehicle-model-cache.ts';
import {RemoteCarRig} from '../src/host/render/remote-car-rig.ts';
import {FieldBatch} from '../src/host/render/field-batches.ts';

function download(id,bytes) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([bytes]));
  link.download=id+'.bin';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),5000);
}

export async function bake(write=download) {
  const models=new Set();
  for (const mode of ['imsa','wec','spa25']) {
    const grid=buildGrid(mode,mode==='spa25'?'redbull_rb22_2026':'lexus_rc_f_gt3',14);
    for (const entry of grid.entries) models.add(entry.visual??entry.model);
  }
  for (const id of models) {
    const rig=new RemoteCarRig('bake',id);
    const model=await opponentTemplate(await loadVehicleTemplate(id));
    rig.mountVehicleModel(model.clone(true),id);
    const batch=new FieldBatch(new THREE.Scene(),rig,1);
    const pixels=new Map(), vertices=[], indices=[], cells=new Map(), faces=new Set();
    const v=new THREE.Vector3(), uv=new THREE.Vector2(), color=new THREE.Color();
    for(const part of batch.parts) {
      const mat=part.material, geo=part.geometry, attr=geo.attributes;
      if(batch.lamps.has(part)||Array.isArray(mat)||mat.opacity<.25) continue;
      const map=mat.map;
      if(map?.image && attr.uv && !pixels.has(map)) {
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=128;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(map.image,0,0,128,128);
        pixels.set(map,ctx.getImageData(0,0,128,128).data);
        map.updateMatrix();
      }
      function vertex(i) {
        v.fromBufferAttribute(attr.position,i).multiplyScalar(8).round();
        const key=(v.x+128)*65536+(v.y+128)*256+v.z+128;
        if(cells.has(key)) return cells.get(key);
        color.copy(mat.color??new THREE.Color());
        if(attr.color && mat.vertexColors) color.multiply(new THREE.Color().fromBufferAttribute(attr.color,i));
        const data=pixels.get(map);
        if(data && attr.uv) {
          map.transformUv(uv.fromBufferAttribute(attr.uv,i));
          const k=4*(Math.min(127,Math.floor(uv.y*128))*128+Math.min(127,Math.floor(uv.x*128)));
          color.multiply(new THREE.Color(data[k]/255,data[k+1]/255,data[k+2]/255).convertSRGBToLinear());
        }
        color.convertLinearToSRGB();
        const n=vertices.length/6;
        vertices.push(v.x+128,v.y+128,v.z+128,...color.toArray().map(c=>Math.min(255,Math.round(c*255))));
        cells.set(key,n);
        return n;
      }
      for(let i=0;i<(geo.index?.count??attr.position.count);i+=3) {
        const a=vertex(geo.index?.getX(i)??i), b=vertex(geo.index?.getX(i+1)??i+1), c=vertex(geo.index?.getX(i+2)??i+2);
        if(a===b || b===c || a===c) continue;
        const key=[a,b,c].sort((x,y)=>x-y).join(',');
        if(!faces.has(key)) indices.push(a,b,c);
        faces.add(key);
      }
    }
    if(!indices.length||cells.size>65535) throw Error(id);
    const bytes=new Uint8Array(2+vertices.length+indices.length*2);
    new Uint16Array(bytes.buffer)[0]=cells.size;
    bytes.set(vertices,2);
    new Uint16Array(bytes.buffer,2+vertices.length).set(indices);
    await write(id,bytes);
    batch.dispose();
    rig.dispose();
  }
}
