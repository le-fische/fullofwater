import * as THREE from 'three';
import { roadLighting } from './road-lighting';

// Integrate scattered light through the two cones with depth-tested cross
// sections. Opaque road, cars and barriers stop the accumulation naturally.
// Both lamps share one draw and no extra lights, render targets or shadow maps.
export function createFogBeams(prototype: boolean) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const slices = 48;
  const spacing = prototype ? .72 : .66;
  for (let i=0; i<slices; i++) {
    const t = (i+.5)/slices;
    for (const side of [-1, 1]) {
      const start = positions.length/3;
      for (const [x,y] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
        positions.push(side*spacing, 0, t);
        uv.push(x,y);
      }
      indices.push(start,start+1,start+2,start,start+2,start+3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setIndex(indices);
  // Bounds include the shader displacement at maximum throw.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0,0,27),28);
  const material = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide,
    blending:THREE.AdditiveBlending,
    uniforms:{ strength:{value:0}, reach:{value:0}, lift:{value:0} },
    vertexShader:`
      uniform float strength, reach, lift;
      varying vec2 radial;
      varying float weight;
      void main() {
        float t = position.z;
        // Smaller steps close to the nose prevent visible gaps in perspective.
        float d = reach * t * t;
        vec3 p = vec3(position.x + sign(position.x)*.045*d, lift*d, d);
        p.xy += uv * (vec2(.27,.16) + d*vec2(.072,.053));
        radial = uv;
        weight = strength * smoothstep(.0,.16,t) * (1.0 - smoothstep(.50,1.0,t)) / (1.0 + 1.2*t*t);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0);
      }`,
    fragmentShader:`
      varying vec2 radial;
      varying float weight;
      void main() {
        float core = max(0.0, 1.0 - dot(radial,radial));
        gl_FragColor = vec4(.94,.97,1.0,weight*core*core*core);
      }`,
  });
  material.forceSinglePass = true;
  const mesh = new THREE.Mesh(geometry,material);
  mesh.name = 'Twin fog beams';
  mesh.position.set(0,prototype ? .36 : .39,prototype ? 2.42 : 2.3);
  mesh.visible = false;
  return {
    mesh,
    update(enabled:boolean, pulse:boolean) {
      mesh.visible = (enabled || pulse) && roadLighting.scatter > .001;
      if (!mesh.visible) return;
      material.uniforms.reach.value = pulse ? 52 : 34;
      material.uniforms.lift.value = pulse ? .002 : -.012;
      material.uniforms.strength.value = roadLighting.scatter * (pulse ? 3.6 : 1) / slices;
    },
    dispose() {
      mesh.removeFromParent();
      material.dispose();
      geometry.dispose();
    }
  };
}
