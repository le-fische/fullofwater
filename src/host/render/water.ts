import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { EIFEL_FOG_UNIFORMS as weather } from './atmospheric-fog';

const WATER = /* glsl */ `
  uniform float uWeatherTime;
  uniform vec3 uSunDir;
  varying vec3 vWater;
  vec2 ripple(vec2 p) {
    float t = uWeatherTime;
    return sin(p * vec2(1.3,2.3) + vec2(t,-t*.81) + sin(p.yx*3. + t*.68))
         + .4*sin(p.yx*6.7 - t*1.3);
  }
  float caustics(vec2 p) {
    vec2 a = ripple(p*.84);
    vec2 b = ripple(p*1.21 + a*.42);
    float ridge = 1.-smoothstep(.0,.28,abs(a.x + b.y*.72));
    return ridge*ridge * max(0.,uSunDir.y) *
           (1.-smoothstep(25.,110.,length(cameraPosition-vWater)));
  }
`;

export function addWaterDetail(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = shader => {
    shader.uniforms.uWeatherTime = weather.uWeatherTime;
    shader.uniforms.uSunDir = weather.uSunDir;
    shader.vertexShader = 'varying vec3 vWater;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>
      vWater = (modelMatrix * vec4(transformed,1.)).xyz;`);
    shader.fragmentShader = WATER + shader.fragmentShader.replace(
      '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec2 wave = ripple(vWater.xz);
      normal = normalize(normal + mat3(viewMatrix)*vec3(wave.x,0.,wave.y)*.037);
      totalEmissiveRadiance += vec3(.038,.103,.089)*caustics(vWater.xz);`);
  };
}

/** One camera for the level's flat harbor plane. Reuse the projected image between captures. */
export class HarborReflection extends Reflector {
  private frame = 0;
  private lastPosition = new THREE.Vector3(Infinity, Infinity, Infinity);
  private lastRotation = new THREE.Quaternion();

  constructor(width: number, height: number, color: THREE.Color) {
    super(new THREE.PlaneGeometry(width, height), {
      textureWidth: 512, textureHeight: 288, multisample: 0, clipBias: .001, color,
      shader: {
        name: 'HarborWater',
        uniforms: { color: { value: null }, textureMatrix: { value: null }, tDiffuse: { value: null } },
        vertexShader: `
          varying vec4 vProject;
          varying vec3 vWater;
          uniform mat4 textureMatrix;
          void main() {
            vWater = (modelMatrix * vec4(position,1.)).xyz;
            vProject = textureMatrix * vec4(position,1.);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
          }`,
        fragmentShader: WATER + `
          varying vec4 vProject;
          uniform vec3 color;
          uniform sampler2D tDiffuse;
          void main() {
            vec2 wave = ripple(vWater.xz);
            vec2 uv = vProject.xy/vProject.w + wave * vec2(.0018,.004);
            vec3 eye = normalize(cameraPosition-vWater);
            float fresnel = .12 + .75*pow(1.-clamp(eye.y,0.,1.),4.);
            vec3 shallows = color*(.08 + max(uSunDir.y,0.)) + vec3(.038,.103,.089)*caustics(vWater.xz);
            vec3 reflected = texture2D(tDiffuse,clamp(uv,.001,.999)).rgb;
            gl_FragColor = vec4(mix(shallows,reflected,fresnel),1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      },
    });
    this.rotation.x = -Math.PI / 2;
    const material = this.material as THREE.ShaderMaterial;
    material.uniforms.uWeatherTime = weather.uWeatherTime;
    material.uniforms.uSunDir = weather.uSunDir;
    const capture = this.onBeforeRender;
    this.onBeforeRender = (renderer, scene, camera, geometry, mat, group) => {
      // Rear camera disables shadows. Never recursively capture the mirror or rear screen.
      if (!renderer.shadowMap.enabled || camera === this.camera) return;
      if (++this.frame < 3 && this.lastPosition.distanceToSquared(camera.position) < 16 &&
          this.lastRotation.angleTo(camera.quaternion) < .075) return;
      this.frame = 0;
      this.lastPosition.copy(camera.position);
      this.lastRotation.copy(camera.quaternion);
      capture.call(this, renderer, scene, camera, geometry, mat, group);
    };
  }
  override dispose(): void {
    this.geometry.dispose();
    super.dispose();
  }
}
