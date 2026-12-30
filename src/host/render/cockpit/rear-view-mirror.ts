import * as THREE from 'three';
import type { GraphicsQualityPreset } from '../graphics-settings';

export interface RearMirrorScreenRect {
  x: number;
  yTop: number;
  width: number;
  height: number;
}

/**
 * Renders a live, low-overhead digital rear-view camera feed into a dedicated
 * virtual top-center screen positioned strictly outside the windshield view.
 * No GLB mirror surfaces are patched or replaced.
 */
export class RearViewMirrorRenderer {
  private renderTarget: THREE.WebGLRenderTarget;
  private rearCamera: THREE.PerspectiveCamera;
  private quadScene: THREE.Scene;
  private quadCamera: THREE.OrthographicCamera;
  private quadMaterial: THREE.MeshBasicMaterial;
  private isEnabled = true;
  private hasRenderedOnce = false;
  private lastCaptureMs = -Infinity;
  private deferred = false;
  private width = 512;
  private height = 150;
  private targetSamples = 2;
  private intervalMs = 1000 / 40;
  private preset: GraphicsQualityPreset = 'high';
  private msaaUpgraded = false;
  private hdrConfigured = false;
  private canHalfFloat = false;
  private isWebGL2 = false;
  private activeSamples = 0;
  private readonly scratchRearOffset = new THREE.Vector3();
  private readonly scratchCamPos = new THREE.Vector3();
  private readonly scratchLookDir = new THREE.Vector3();
  private readonly scratchLookTarget = new THREE.Vector3();
  private readonly sizeScratch = new THREE.Vector2();

  constructor() {
    this.renderTarget = this.createTarget(0, false);
    this.rearCamera = new THREE.PerspectiveCamera(68, this.width / this.height, 0.25, 220);

    this.quadScene = new THREE.Scene();
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadMaterial = new THREE.MeshBasicMaterial({
      map: this.renderTarget.texture,
      toneMapped: true,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.quadMaterial);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
  }

  private createTarget(samples: number, useHalfFloat: boolean): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(this.width, this.height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      generateMipmaps: false,
      samples,
    });
    // Optical horizontal mirror reflection so passing cars appear on the correct left/right side
    rt.texture.wrapS = THREE.RepeatWrapping;
    rt.texture.repeat.x = -1;
    rt.texture.offset.x = 1;
    rt.texture.colorSpace = useHalfFloat ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace;
    this.activeSamples = samples;
    return rt;
  }

  public getResolution(): { width: number; height: number; samples: number } {
    return {
      width: this.width,
      height: this.height,
      samples: this.activeSamples,
    };
  }

  /**
   * Computes a compact widescreen top-center screen rect pinned strictly above the windshield.
   */
  public getScreenRect(viewportW: number, viewportH: number): RearMirrorScreenRect {
    const width = Math.round(THREE.MathUtils.clamp(viewportW * 0.22, 230, 320));
    const height = Math.round(width / 3.4);
    const x = Math.round((viewportW - width) * 0.5);
    const yTop = Math.min(10, Math.max(4, Math.round(viewportH * 0.012)));
    return { x, yTop, width, height };
  }

  setEnabled(enabled: boolean): void {
    this.isEnabled = enabled;
  }

  public setQualityPreset(preset: GraphicsQualityPreset): void {
    const nextWidth = preset === 'performance' ? 300 : preset === 'high' ? 400 : 512;
    const nextHeight = preset === 'performance' ? 88 : preset === 'high' ? 118 : 150;
    // Supersample the 320px HUD once, avoiding a multisampled HDR resolve.
    const nextSamples = 0;
    const nextFar = preset === 'performance' ? 110 : preset === 'high' ? 150 : 220;
    this.intervalMs = 1000 / (preset === 'performance' ? 30 : preset === 'high' ? 40 : 60);
    this.preset = preset;

    const dimsChanged =
      this.width !== nextWidth ||
      this.height !== nextHeight ||
      this.targetSamples !== nextSamples;
    this.width = nextWidth;
    this.height = nextHeight;
    this.targetSamples = nextSamples;

    this.rearCamera.aspect = this.width / this.height;
    this.rearCamera.far = nextFar;
    this.rearCamera.updateProjectionMatrix();

    if (dimsChanged && this.msaaUpgraded) {
      this.recreateTarget();
    }
  }

  private recreateTarget(): void {
    const useHalfFloat = this.preset !== 'performance' && this.canHalfFloat;
    const samples = this.isWebGL2 && this.preset !== 'performance' ? this.targetSamples : 0;
    this.hdrConfigured = useHalfFloat;
    const oldRT = this.renderTarget;
    this.renderTarget = this.createTarget(samples, useHalfFloat);
    this.quadMaterial.map = this.renderTarget.texture;
    this.quadMaterial.toneMapped = useHalfFloat;
    this.quadMaterial.needsUpdate = true;
    oldRT.dispose();
    this.hasRenderedOnce = false;
  }

  /** Budget against wall time, including frames spent refreshing the shadow map.
   * Defer at most one frame. A missing shadow map must never starve the feed. */
  shouldCapture(nowMs: number, shadowDue: boolean, denseTraffic=false): boolean {
    if (!this.isEnabled) return false;
    const elapsed = nowMs - this.lastCaptureMs;
    if (this.hasRenderedOnce && elapsed + .5 < (denseTraffic ? 1000/30 : this.intervalMs)) return false;
    if (this.hasRenderedOnce && shadowDue && !this.deferred && elapsed < 30) {
      this.deferred = true;
      return false;
    }
    return true;
  }

  /**
   * Render the rear-view feed before the main camera renders.
   */
  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    carRootGroup?: THREE.Group,
    nowMs = performance.now(),
    prepareView?: (camera: THREE.Camera)=>void
  ): void {
    if (!this.isEnabled) return;

    // Lazy upgrade target to match WebGL2 capabilities & active graphics preset
    if (!this.msaaUpgraded) {
      this.msaaUpgraded = true;
      this.isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
      this.canHalfFloat = Boolean(
        this.isWebGL2 &&
          (renderer.extensions?.has('EXT_color_buffer_float') ||
            renderer.extensions?.has('EXT_color_buffer_half_float'))
      );
      this.recreateTarget();
    }

    this.scratchRearOffset.set(0, 1.08, -2.25).applyQuaternion(carQuat);
    this.scratchCamPos.copy(carPos).add(this.scratchRearOffset);
    this.rearCamera.position.copy(this.scratchCamPos);

    this.scratchLookDir.set(0, -0.04, -50).applyQuaternion(carQuat);
    this.scratchLookTarget.copy(this.scratchCamPos).add(this.scratchLookDir);
    this.rearCamera.lookAt(this.scratchLookTarget);

    const wasVisible = carRootGroup?.visible;
    const prevTarget = renderer.getRenderTarget();
    const prevToneMapping = renderer.toneMapping;
    const { autoUpdate, needsUpdate } = renderer.shadowMap;
    try {
      if (carRootGroup) carRootGroup.visible = false;
      // Reuse the existing shadow atlas. Disabling shadows here forces
      // a second shader variant the first time each material enters the mirror.
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = false;
      if (this.hdrConfigured) renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(this.renderTarget);
      prepareView?.(this.rearCamera);
      renderer.render(scene, this.rearCamera);
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.toneMapping = prevToneMapping;
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.shadowMap.needsUpdate = needsUpdate;
      if (carRootGroup) carRootGroup.visible = wasVisible!;
    }
    this.lastCaptureMs = nowMs;
    this.deferred = false;
    this.hasRenderedOnce = true;
  }

  /**
   * Composites the rear-view screen directly onto the top-center of the main canvas viewport.
   */
  public compositeToViewport(renderer: THREE.WebGLRenderer): void {
    if (!this.isEnabled || !this.hasRenderedOnce) return;

    renderer.getSize(this.sizeScratch);
    const cssW = this.sizeScratch.x;
    const cssH = this.sizeScratch.y;
    if (cssW <= 0 || cssH <= 0) return;

    const rect = this.getScreenRect(cssW, cssH);
    const yBottom = cssH - rect.yTop - rect.height;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = renderer.getScissorTest();
    renderer.setRenderTarget(null);
    renderer.autoClear = false;
    renderer.setScissorTest(true);
    renderer.setScissor(rect.x, yBottom, rect.width, rect.height);
    renderer.setViewport(rect.x, yBottom, rect.width, rect.height);
    renderer.render(this.quadScene, this.quadCamera);
    renderer.setScissorTest(prevScissorTest);
    renderer.setViewport(0, 0, cssW, cssH);
    renderer.autoClear = prevAutoClear;
    if (prevTarget) renderer.setRenderTarget(prevTarget);
  }

  public reset(): void {
    this.hasRenderedOnce = false;
    this.lastCaptureMs = -Infinity;
    this.deferred = false;
  }

  dispose(): void {
    this.renderTarget.dispose();
    this.quadMaterial.dispose();
    this.quadScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
  }
}
