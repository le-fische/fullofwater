import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { EIFEL_FOG_UNIFORMS as weather } from './atmospheric-fog';

// One quarter of the pixels, one depth resolve, no normal prepass or history buffers.
// RGB is the change in scene radiance, A is eye distance for edge-aware upsampling.
const fragmentShader = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tScene, tDepth;
  uniform highp sampler2DShadow tSun;
  uniform mat4 uProject, uUnproject, uWorld, uShadow;
  uniform vec2 uPixel;
  uniform vec3 uSunDir, uSunScatterColor, uMist;
  uniform float uSunScatterStrength, uDensity, uUltra;
  vec3 safeHdr(vec3 c) {
    return vec3(
      (c.r >= 0.0 && c.r < 65000.0) ? min(c.r, 64.0) : 0.0,
      (c.g >= 0.0 && c.g < 65000.0) ? min(c.g, 64.0) : 0.0,
      (c.b >= 0.0 && c.b < 65000.0) ? min(c.b, 64.0) : 0.0
    );
  }
  vec3 positionAt(vec2 uv) {
    vec4 p = uUnproject * vec4(uv * 2. - 1., texture2D(tDepth, uv).r * 2. - 1., 1.);
    return p.xyz / p.w;
  }
  vec3 reflection(vec3 p, vec3 n, vec3 base) {
    vec3 ray = reflect(normalize(p), n);
    float lastGap = 0.;
    vec3 previous = p;
    for(int i=1; i<=12; ++i) {
      float t = float(i);
      vec3 q = p + n * .045 + ray * (t * (.14 + .18*t));
      vec4 clip = uProject * vec4(q,1.);
      if(clip.w <= 0.) break;
      vec2 uv = clip.xy / clip.w * .5 + .5;
      vec2 edge = min(uv, 1.-uv);
      if(min(edge.x,edge.y) < .002) break;
      float gap = positionAt(uv).z - q.z;
      if(gap >= 0. && lastGap < 0.) {
        // Refine the first depth crossing. Coarse strides alone leave visible
        // bands in reflections of long walls and thin trackside fences.
        for (int j=0; j<3; ++j) {
          vec3 mid = (previous + q) * .5;
          vec4 midClip = uProject * vec4(mid,1.);
          vec2 midUv = midClip.xy / midClip.w * .5 + .5;
          float midGap = positionAt(midUv).z - mid.z;
          if (midGap >= 0.) {
            q = mid;
            gap = midGap;
            uv = midUv;
          } else {
            previous = mid;
          }
        }
        float thickness = .14 + t * .10;
        float confidence = (1.-smoothstep(.0,thickness,gap)) *
          smoothstep(.0,.09,min(edge.x,edge.y)) * (1.-smoothstep(8.,13.,t));
        return (min(safeHdr(texture2D(tScene,uv).rgb),vec3(3.))-base) * confidence;
      }
      previous = q;
      lastGap = gap;
    }
    return vec3(0.);
  }
  void main() {
    vec3 p = positionAt(vUv);
    vec3 rawNormal = cross(dFdx(p),dFdy(p));
    vec3 n = rawNormal * inversesqrt(max(1.e-18,dot(rawNormal,rawNormal)));
    float z = -p.z;
    vec4 surface = texture2D(tScene,vUv);
    surface.rgb = safeHdr(surface.rgb);
    vec3 delta = vec3(0.);
    if(z < 90.) {
      // Short, view-space hemisphere gather. Reject disconnected surfaces and sky.
      float radius = min(1.6, .42 + z * .045);
      vec2 extent = min(vec2(30.)*uPixel, .5*radius*vec2(uProject[0][0],uProject[1][1])/z);
      vec2 dir = vec2(.8,.6);
      float occlusion = 0.;
      vec3 bounce = vec3(0.);
      for(int i=0;i<8;i++) {
        float t = (float(i)+1.)*.125;
        vec2 uv = vUv + dir * extent * t;
        vec3 d = positionAt(uv) - p;
        float dist = length(d);
        float weight = max(dot(n,d)/max(.001,dist)-.085,0.) *
          (1.-smoothstep(.04,radius,dist));
        occlusion += weight;
        if(uUltra > .5 && weight > .001)
          bounce += min(safeHdr(texture2D(tScene,uv).rgb),vec3(1.5)) * weight;
        dir = mat2(-.737,.676,-.676,-.737) * dir;
      }
      delta += (min(surface.rgb,vec3(1.)) * (-.18 * occlusion)
              + min(surface.rgb*3.,vec3(1.)) * bounce * .05) * (1.-smoothstep(55.,90.,z));
      // Only the wet track shader writes HDR alpha above one. Misses retain its IBL.
      if(uUltra > .5 && surface.a > 1.025 && z > 1. && z < 45.) {
        float grazing = 1. - clamp(dot(n,-normalize(p)),0.,1.);
        delta += reflection(p,n,surface.rgb) * (surface.a-1.) * (.14+.56*grazing*grazing)
          * (1.-smoothstep(25.,45.,z));
      }
    }
    if (z < 1.8) {
      gl_FragColor = vec4(delta,z);
      return;
    }
    // Integrate near-field mist along the eye ray. Existing material fog covers the far field.
    vec3 ray = mat3(uWorld) * normalize(p);
    float travel = min(length(p),65.);
    float forwardLight = pow(max(dot(ray,uSunDir),0.),8.);
    float scatter = 0.;
    float mass = 0.;
    vec3 origin = uWorld[3].xyz;
    for(int i=0;i<5;i++) {
      vec3 stepPos = origin + ray * (travel * (.1 + float(i)*.2));
      vec3 st = (uShadow * vec4(stepPos,1.)).xyz;
      float light = 1.;
      if(all(greaterThan(st,vec3(0.))) && all(lessThan(st,vec3(1.))))
        light = texture(tSun,st);
      float density = exp(-max(stepPos.y-origin.y+1.5,0.)*.095);
      mass += density;
      scatter += light * density;
    }
    float extinction = 1.-exp(-travel*uDensity*mass*.10);
    delta += (uMist - min(surface.rgb,vec3(1.))) * extinction * smoothstep(1.8,6.,z);
    delta += uSunScatterColor * uSunScatterStrength * scatter * travel * .00042 *
             (.11+forwardLight*2.2);
    gl_FragColor = vec4(delta,z);
  }
`;

export class ScreenLightingPass extends Pass {
  readonly target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthBuffer: false,
  });
  private readonly material = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null }, tDepth: { value: null }, tSun: { value: null },
      uProject: { value: null }, uUnproject: { value: null }, uWorld: { value: null },
      uShadow: { value: null }, uPixel: { value: new THREE.Vector2() },
      uUltra: { value: 0 }, uDensity: { value: 0 }, uMist: { value: new THREE.Color() },
      uSunDir: weather.uSunDir, uSunScatterColor: weather.uSunScatterColor,
      uSunScatterStrength: weather.uSunScatterStrength,
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader, depthTest: false, depthWrite: false,
  });
  private readonly quad = new FullScreenQuad(this.material);
  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera,
              private sun?: THREE.DirectionalLight) {
    super();
    this.needsSwap = false;
    this.target.texture.name = 'HalfResolutionLighting';
  }
  setUltra(enabled: boolean): void {
    this.material.uniforms.uUltra.value = Number(enabled);
  }
  override setSize(width: number, height: number): void {
    this.target.setSize(Math.max(1, Math.floor(width / 2)), Math.max(1, Math.floor(height / 2)));
    this.material.uniforms.uPixel.value.set(1 / width, 1 / height);
  }
  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    const u = this.material.uniforms;
    const shadow = this.sun?.shadow;
    renderer.setRenderTarget(this.target);
    if (!shadow?.map?.depthTexture || !read.depthTexture) {
      renderer.clear();
      return;
    }
    u.tScene.value = read.texture;
    u.tDepth.value = read.depthTexture;
    u.tSun.value = shadow.map.depthTexture;
    u.uShadow.value = shadow.matrix;
    u.uProject.value = this.camera.projectionMatrix;
    u.uUnproject.value = this.camera.projectionMatrixInverse;
    u.uWorld.value = this.camera.matrixWorld;
    const fog = this.scene.fog;
    u.uDensity.value = fog instanceof THREE.FogExp2 ? fog.density : 0;
    if (fog) u.uMist.value.copy(fog.color);
    this.quad.render(renderer);
  }
  override dispose(): void {
    this.quad.dispose();
    this.material.dispose();
    this.target.dispose();
  }
}
