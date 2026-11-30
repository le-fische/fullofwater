import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GraphicsQualityPreset, getGraphicsPresetConfig } from './graphics-settings';

export function computeSpeedBlurNorm(speedKmh: number): number {
  return Math.max(0, Math.min(1, (Math.abs(speedKmh) - 140.0) / 160.0));
}

export const CINEMATIC_GRADE_SHADER = {
  name: 'CinematicGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uContrast: { value: 1.18 },
    uShadowLift: { value: -0.028 },
    uTintColor: { value: new THREE.Color(1, 1, 1) },
    uVignette: { value: 0.28 },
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
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uShadowLift;
    uniform vec3 uTintColor;
    uniform float uVignette;
    uniform float uSpeedNorm;
    uniform float uMotionBlurScale;
    uniform float uCenterMaskRadius;

    varying vec2 vUv;

    void main() {
      vec2 apexCenter = vec2(0.5, 0.52);
      vec2 toCenter = vUv - apexCenter;
      float radialDist = length(toCenter);
      float edgeMask = smoothstep(uCenterMaskRadius, 0.78, radialDist);
      float blurAmount = uSpeedNorm * uMotionBlurScale * edgeMask * 0.028;

      vec4 baseSample = texture2D(tDiffuse, vUv);
      vec3 hdr = baseSample.rgb;

      if (blurAmount > 0.0002) {
        vec2 dir = radialDist > 0.0001 ? toCenter / radialDist : vec2(0.0);
        vec3 accum = hdr;
        const int SAMPLES = 7;
        for (int i = 1; i <= SAMPLES; i++) {
          float t = float(i) / float(SAMPLES);
          vec2 sampleUv = clamp(vUv - dir * (blurAmount * t), vec2(0.001), vec2(0.999));
          accum += texture2D(tDiffuse, sampleUv).rgb;
        }
        hdr = accum / float(SAMPLES + 1);
      }

      // Apply subtle time-of-day color balance tint in linear HDR
      hdr *= uTintColor;

      // CSP / Pure-inspired crushed shadow floor & filmic S-curve contrast around 0.18 middle grey
      float lum = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.0, 0.35, lum);
      hdr = max(vec3(0.0), hdr + uShadowLift * shadowMask);

      const float pivot = 0.18;
      vec3 safeColor = max(hdr, vec3(1e-5));
      vec3 contrasted = pivot * pow(safeColor / pivot, vec3(uContrast));
      float hdrPreserve = smoothstep(1.2, 4.0, lum);
      hdr = mix(contrasted, hdr, hdrPreserve * 0.65);

      // Optical corner lens vignette
      vec2 vigDelta = vUv - vec2(0.5);
      float vig = clamp(1.0 - dot(vigDelta, vigDelta) * uVignette * 2.1, 0.45, 1.0);
      hdr *= vig;

      gl_FragColor = vec4(hdr, baseSample.a);
    }
  `,
};

export class PostProcessingPipeline {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloomPass: UnrealBloomPass;
  private gradePass: ShaderPass;
  private outputPass: OutputPass;

  private currentPreset: GraphicsQualityPreset;
  private enabled = true;
  private activeSamples = 0;
  private width: number;
  private height: number;
  private pixelRatio: number;
  private bloomWidth = 1;
  private bloomHeight = 1;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    initialPreset: GraphicsQualityPreset = 'high'
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.currentPreset = initialPreset;

    const size = renderer.getSize(new THREE.Vector2());
    this.width = Math.max(1, size.x || 1280);
    this.height = Math.max(1, size.y || 720);
    this.pixelRatio = Math.max(1, renderer.getPixelRatio() || 1);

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

    this.bloomWidth = Math.max(1, Math.floor(this.width * this.pixelRatio * 0.5));
    this.bloomHeight = Math.max(1, Math.floor(this.height * this.pixelRatio * 0.5));

    this.composer = new EffectComposer(renderer, renderTarget);
    this.renderPass = new RenderPass(scene, camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.bloomWidth, this.bloomHeight),
      0.12,
      0.40,
      1.45
    );
    this.gradePass = new ShaderPass(CINEMATIC_GRADE_SHADER);
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(this.outputPass);

    // Sync logical size + pixelRatio cleanly, then re-apply half-res dimensions to UnrealBloomPass
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(this.width, this.height);
    this.applyHalfResBloomSize();

    this.applyPreset(initialPreset);
  }

  private applyHalfResBloomSize(): void {
    this.bloomWidth = Math.max(1, Math.floor(this.width * this.pixelRatio * 0.5));
    this.bloomHeight = Math.max(1, Math.floor(this.height * this.pixelRatio * 0.5));
    this.bloomPass.setSize(this.bloomWidth, this.bloomHeight);
  }

  public getBloomResolution(): { width: number; height: number } {
    return { width: this.bloomWidth, height: this.bloomHeight };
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
    this.currentPreset = preset;
    const config = getGraphicsPresetConfig(preset);
    const isWebGL2 = Boolean(this.renderer.capabilities?.isWebGL2);
    const nextSamples = isWebGL2 ? config.msaaSamples : 0;

    this.enabled = config.postProcessingEnabled;
    this.bloomPass.enabled = config.bloomEnabled;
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
      this.composer.setPixelRatio(this.pixelRatio);
      this.composer.setSize(this.width, this.height);
      this.applyHalfResBloomSize();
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
    this.pixelRatio = Math.max(1, pixelRatio);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(this.width, this.height);
    this.applyHalfResBloomSize();
  }

  public render(): void {
    if (this.enabled) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.gradePass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
  }
}
