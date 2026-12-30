import { ScreenLightingPass } from './screen-lighting';
import * as THREE from 'three';
import { SceneBudget } from './scene-budget';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BloomPass } from './bloom';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { GraphicsQualityPreset, getGraphicsPresetConfig } from './graphics-settings';

export function computeSpeedBlurNorm(speedKmh: number): number {
  return Math.max(0, Math.min(1, (Math.abs(speedKmh) - 140.0) / 160.0));
}

export const CINEMATIC_GRADE_SHADER = {
  name: 'CinematicGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tBloom: { value: null as THREE.Texture | null },
    uBloomStrength: { value: 0.12 },
    tLighting: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uClip: { value: new THREE.Vector2() },
    uContrast: { value: 1.085 },
    uShadowLift: { value: 0.002 },
    uTintColor: { value: new THREE.Color(1, 1, 1) },
    uVignette: { value: 0.17 },
    uSpeedNorm: { value: 0.0 },
    uMotionBlurScale: { value: 1.0 },
    uCenterMaskRadius: { value: 0.38 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse, tLighting, tDepth, tBloom;
    uniform float uBloomStrength;
    uniform vec2 uClip;
    uniform float uContrast;
    uniform float uShadowLift;
    uniform vec3 uTintColor;
    uniform float uVignette;
    uniform float uSpeedNorm;
    uniform float uMotionBlurScale;
    uniform float uCenterMaskRadius;

    varying vec2 vUv;

    vec3 safeHdr(vec3 c) {
      return vec3(
        (c.r >= 0.0 && c.r < 65000.0) ? min(c.r, 64.0) : 0.0,
        (c.g >= 0.0 && c.g < 65000.0) ? min(c.g, 64.0) : 0.0,
        (c.b >= 0.0 && c.b < 65000.0) ? min(c.b, 64.0) : 0.0
      );
    }

    vec3 safeDelta(vec3 c) {
      return vec3(
        (c.r > -65000.0 && c.r < 65000.0) ? clamp(c.r, -8.0, 8.0) : 0.0,
        (c.g > -65000.0 && c.g < 65000.0) ? clamp(c.g, -8.0, 8.0) : 0.0,
        (c.b > -65000.0 && c.b < 65000.0) ? clamp(c.b, -8.0, 8.0) : 0.0
      );
    }

    void main() {
      vec2 apexCenter = vec2(0.5, 0.52);
      vec2 toCenter = vUv - apexCenter;
      float radialDist = length(toCenter);
      float edgeMask = smoothstep(uCenterMaskRadius, 0.78, radialDist);
      float blurAmount = uSpeedNorm * uMotionBlurScale * edgeMask * 0.028;

      vec4 baseSample = texture2D(tDiffuse, vUv);
      vec3 hdr = safeHdr(baseSample.rgb);

      float depth = texture2D(tDepth,vUv).r;
      float eyeZ = uClip.x / (1. - depth * uClip.y);
      // The dashboard and steering wheel move with the camera.
      if (blurAmount > 0.0002 && eyeZ > 1.8) {
        vec2 dir = radialDist > 0.0001 ? toCenter / radialDist : vec2(0.0);
        vec3 accum = hdr;
        const int SAMPLES = 5;
        for (int i = 1; i <= SAMPLES; i++) {
          float t = float(i) / float(SAMPLES);
          vec2 sampleUv = clamp(vUv - dir * (blurAmount * t), vec2(0.001), vec2(0.999));
          accum += safeHdr(texture2D(tDiffuse, sampleUv).rgb);
        }
        hdr = accum / float(SAMPLES + 1);
      }

      vec4 light = texture2D(tLighting,vUv);
      float confidence = 1. - smoothstep(.035,.16,abs(light.a-eyeZ)/max(.1,eyeZ));
      hdr = max(hdr + safeDelta(light.rgb) * confidence, vec3(0.));
      if (uBloomStrength > 0.0001) {
        hdr += safeHdr(texture2D(tBloom,vUv).rgb) * uBloomStrength;
      }
      // Apply subtle time-of-day color balance tint in linear HDR
      hdr *= uTintColor;

      // Keep dark cockpit materials legible while preserving contrast around middle grey.
      float lum = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.0, 0.35, lum);
      hdr = max(vec3(0.0), hdr + uShadowLift * shadowMask + min(hdr,vec3(.018)) * shadowMask * .44);

      const float pivot = 0.18;
      vec3 safeColor = max(hdr, vec3(1e-5));
      vec3 contrasted = pivot * pow(safeColor / pivot, vec3(uContrast));
      float hdrPreserve = smoothstep(1.2, 4.0, lum);
      hdr = mix(contrasted, hdr, hdrPreserve * 0.65);

      // Optical corner lens vignette
      vec2 vigDelta = vUv - vec2(0.5);
      float vig = clamp(1.0 - dot(vigDelta, vigDelta) * uVignette * 2.1, 0.45, 1.0);
      hdr *= vig;

      gl_FragColor = vec4(hdr, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};

export class PostProcessingPipeline {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private lighting: ScreenLightingPass;
  private bloomPass: BloomPass;
  private gradePass: ShaderPass;

  private currentPreset: GraphicsQualityPreset;
  private enabled = true;
  private activeSamples = 0;
  private width: number;
  private height: number;
  private pixelRatio: number;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    initialPreset: GraphicsQualityPreset = 'high',
    sun?: THREE.DirectionalLight
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.currentPreset = initialPreset;

    const size = renderer.getSize(new THREE.Vector2());
    this.width = Math.max(1, size.x || 1280);
    this.height = Math.max(1, size.y || 720);
    this.pixelRatio = Math.max(0.7, renderer.getPixelRatio() || 1);

    const config = getGraphicsPresetConfig(initialPreset);
    const isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
    this.activeSamples = isWebGL2 ? config.msaaSamples : 0;
    this.enabled = config.postProcessingEnabled;

    const renderTarget = new THREE.WebGLRenderTarget(
      Math.round(this.width * this.pixelRatio),
      Math.round(this.height * this.pixelRatio),
      {
        type: THREE.HalfFloatType,
        samples: this.activeSamples,
      }
    );
    renderTarget.texture.name = 'HDR_MSAA_RenderTarget';

    this.composer = new EffectComposer(renderer, renderTarget);
    this.composer.setPixelRatio(1);
    this.renderPass = new RenderPass(scene, camera);
    this.lighting = new ScreenLightingPass(scene, camera, sun);
    this.bloomPass = new BloomPass();
    this.gradePass = new ShaderPass(CINEMATIC_GRADE_SHADER);
    this.gradePass.needsSwap = false;
    this.gradePass.uniforms.tBloom.value = this.bloomPass.texture;

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.lighting);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.gradePass);

    this.configureTargets();
    // Each pass receives physical pixels and applies its own resolution scale.
    this.resizeTargets();

    this.applyPreset(initialPreset);
  }

  readonly budget=new SceneBudget();

  // Allocate at the crowded start size during loading. Sustained spare
  // capacity lets the normal controller restore full resolution.
  prepareFullGrid() {
    if (this.currentPreset !== 'ultra') return;
    this.budget.scale = .88;
    this.resizeTargets();
  }

  updateBudget(ms:number,spaGrid:boolean,dense:boolean) {
    if(this.budget.update(ms,spaGrid && this.currentPreset==='ultra',dense)) this.resizeTargets();
  }

  private resizeTargets(): void {
    const ratio=Math.max(.7,this.pixelRatio*this.budget.scale);
    // Match WebGLRenderer's integer drawing buffer, including fractional DPR.
    this.composer.setSize(
      Math.max(1, Math.floor(this.width * ratio)),
      Math.max(1, Math.floor(this.height * ratio))
    );
  }

  private configureTargets(): void {
    // No swaps. The last pass grades and tone-maps straight to the display.
    const { readBuffer, writeBuffer } = this.composer;
    readBuffer.depthTexture = new THREE.DepthTexture(readBuffer.width, readBuffer.height);
    writeBuffer.depthBuffer = false;
    writeBuffer.samples = 0;
    this.gradePass.uniforms.tDepth.value = readBuffer.depthTexture;
    this.gradePass.uniforms.tLighting.value = this.lighting.target.texture;
  }

  public getLightingResolution(): { width: number; height: number } {
    const { width, height } = this.lighting.target;
    return { width, height };
  }

  public getBloomResolution(): { width: number; height: number } {
    return this.bloomPass.resolution;
  }

  public getPreset(): GraphicsQualityPreset {
    return this.currentPreset;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getMsaaSamples(): number {
    return this.activeSamples;
  }

  public isBloomEnabled(): boolean {
    return this.bloomPass.enabled;
  }

  public getMotionBlurScale(): number {
    return this.gradePass.uniforms.uMotionBlurScale.value as number;
  }

  public getSpeedBlurNorm(): number {
    return this.gradePass.uniforms.uSpeedNorm.value as number;
  }

  public getBloomStrength(): number {
    return this.bloomPass.strength;
  }

  public getBloomThreshold(): number {
    return this.bloomPass.threshold;
  }

  public applyPreset(preset: GraphicsQualityPreset): void {
    if (this.budget.update(0,false,false)) this.resizeTargets();
    this.currentPreset = preset;
    const config = getGraphicsPresetConfig(preset);
    const isWebGL2 = Boolean(this.renderer.capabilities?.isWebGL2);
    const nextSamples = isWebGL2 ? config.msaaSamples : 0;

    if (this.enabled && !config.postProcessingEnabled) {
      // Release dormant HDR/MSAA allocations while driving in Performance.
      this.composer.readBuffer.dispose();
      this.lighting.target.dispose();
      this.bloomPass.releaseTargets();
    }
    this.enabled = config.postProcessingEnabled;
    this.bloomPass.enabled = config.bloomEnabled;
    this.lighting.setUltra(preset === 'ultra');
    this.gradePass.uniforms.uMotionBlurScale.value = config.motionBlurScale;

    if (config.postProcessingEnabled && nextSamples !== this.activeSamples) {
      this.activeSamples = nextSamples;
      const nextTarget = new THREE.WebGLRenderTarget(
        Math.round(this.width * this.pixelRatio),
        Math.round(this.height * this.pixelRatio),
        {
          type: THREE.HalfFloatType,
          samples: nextSamples,
        }
      );
      nextTarget.texture.name = 'HDR_MSAA_RenderTarget';
      this.composer.reset(nextTarget);
      this.configureTargets();
      this.resizeTargets();
    } else {
      this.activeSamples = nextSamples;
    }
  }

  public update(speedKmh: number, sunElev: number, rainIntensity: number): void {
    this.gradePass.uniforms.uSpeedNorm.value = computeSpeedBlurNorm(speedKmh);

    // Selective HDR bloom strength: crisp daylight (0.12) -> golden sunset (0.30) -> night floodlights (0.45)
    const sunsetBand =
      THREE.MathUtils.smoothstep(sunElev, -0.22, -0.02) *
      (1.0 - THREE.MathUtils.smoothstep(sunElev, 0.14, 0.34));
    const nightBand = 1.0 - THREE.MathUtils.smoothstep(sunElev, -0.22, -0.10);
    const dayBand = THREE.MathUtils.smoothstep(sunElev, 0.14, 0.34);

    const dayBloom = 0.12 * (1.0 - rainIntensity * 0.15);
    this.bloomPass.strength =
      dayBloom * dayBand + 0.30 * sunsetBand + 0.45 * nightBand;

    // Subtle filmic grade tint across time-of-day
    const tint = this.gradePass.uniforms.uTintColor.value as THREE.Color;
    const r = 1.0 * dayBand + 1.05 * sunsetBand + 0.93 * nightBand;
    const g = 1.0 * dayBand + 0.98 * sunsetBand + 0.97 * nightBand;
    const b = 1.0 * dayBand + 0.92 * sunsetBand + 1.06 * nightBand;
    tint.setRGB(r, g, b);
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.pixelRatio = Math.max(0.7, pixelRatio);
    this.resizeTargets();
  }

  public render(): void {
    if (this.enabled) {
      const { near, far } = this.camera;
      this.gradePass.uniforms.uClip.value.set(near, 1 - near / far);
      this.gradePass.uniforms.uBloomStrength.value = this.bloomPass.enabled ? this.bloomPass.strength : 0;
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    this.lighting.dispose();
    this.bloomPass.dispose();
    this.gradePass.dispose();
    this.composer.dispose();
  }
}
