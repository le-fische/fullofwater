import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/** Half-resolution highlight extraction and a compact dual-filter pyramid.
 * The grade shader composites the result without another full-size MSAA resolve. */
export class BloomPass extends Pass {
  strength = .12;
  threshold = 1.45;
  private readonly levels = Array.from({ length: 4 }, () =>
    new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
  private readonly filter = new THREE.ShaderMaterial({
    uniforms: {
      source: { value: null }, offset: { value: new THREE.Vector2() }, threshold: { value: 0 },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D source;
      uniform vec2 offset;
      uniform float threshold;
      varying vec2 vUv;
      vec3 safeHdr(vec3 c) {
        return vec3(
          (c.r >= 0.0 && c.r < 65000.0) ? min(c.r, 64.0) : 0.0,
          (c.g >= 0.0 && c.g < 65000.0) ? min(c.g, 64.0) : 0.0,
          (c.b >= 0.0 && c.b < 65000.0) ? min(c.b, 64.0) : 0.0
        );
      }
      void main(){
        vec2 diagonal = vec2(offset.x,-offset.y);
        vec3 col = .25*(safeHdr(texture2D(source,vUv+offset).rgb) + safeHdr(texture2D(source,vUv-offset).rgb)
                     + safeHdr(texture2D(source,vUv+diagonal).rgb) + safeHdr(texture2D(source,vUv-diagonal).rgb));
        if(threshold > 0.){
          float lum = dot(col,vec3(.2126,.7152,.0722));
          col *= smoothstep(threshold,threshold+.36,lum);
        }
        gl_FragColor = vec4(col,1.);
      }`,
    depthTest: false, depthWrite: false,
  });
  private readonly quad = new FullScreenQuad(this.filter);

  constructor() {
    super();
    this.needsSwap = false;
  }

  get resolution(): { width: number; height: number } {
    const { width, height } = this.levels[0];
    return { width, height };
  }

  get texture(): THREE.Texture { return this.levels[0].texture; }

  override setSize(width: number, height: number): void {
    for (const level of this.levels) {
      width = Math.max(1, Math.floor(width / 2));
      height = Math.max(1, Math.floor(height / 2));
      level.setSize(width, height);
    }
  }

  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    const u = this.filter.uniforms;
    let input = read;
    const last = this.levels.length - 1;
    for (let i = 0; i <= 2 * last; i++) {
      const target = this.levels[i <= last ? i : 2 * last - i];
      const radius = i === 0 ? .5 : i <= last ? 1 : .65;
      u.source.value = input.texture;
      u.offset.value.set(radius / input.width, radius / input.height);
      u.threshold.value = i === 0 ? this.threshold : 0;
      renderer.setRenderTarget(target);
      this.quad.render(renderer);
      input = target;
    }
  }

  releaseTargets(): void {
    for (const level of this.levels) level.dispose();
  }

  override dispose(): void {
    this.releaseTargets();
    this.quad.dispose();
    this.filter.dispose();
  }
}
