import { roadLighting } from './road-lighting';
import * as THREE from 'three';

// One front-facing, depth-tested quad for both lenses. This also works in
// the small mirror target, where there is no bloom pass and lenses disappear.
function lensMap() {
  const w=128, h=48, data=new Uint8Array(w*h*4);
  for (let i=0; i<w*h; i++) {
    const x=Math.abs((i%w+.5)/w-.5)*2.7-.67;
    const y=(Math.floor(i/w)+.5)/h-.5;
    const r=x*x+y*y;
    const intensity=Math.exp(-r*85)+.16*Math.exp(-r*20);
    data.set([255,255,255,Math.round(255*Math.min(1,intensity))],i*4);
  }
  const map=new THREE.DataTexture(data,w,h);
  map.magFilter=map.minFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return map;
}
const lenses = lensMap();
export const highBeam = new THREE.Color(7,7.5,8);
export const lowBeam = new THREE.Color(.84,.82,.72);

export function headlampGlow(prototype:boolean) {
  const geometry = new THREE.PlaneGeometry(2.7,1).translate(0,prototype ? .06 : .18,prototype ? 2.56 : 2.45);
  const material = new THREE.MeshBasicMaterial({
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, map:lenses
  });
  // Additive light must fade to black, otherwise even a fully fogged
  // lens adds the fog colour on top of the horizon.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
      #ifdef FOG_EXP2
        gl_FragColor.a *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
      #endif
    `);
  };
  material.onBeforeRender = () => { material.opacity = roadLighting.halo; };
  return {geometry,material};
}
