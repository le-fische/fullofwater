import * as THREE from 'three';
import {
  GraphicsQualityPreset,
  GraphicsSettings,
  clampRenderScale,
  getGraphicsPresetConfig,
  loadGraphicsSettings,
} from './graphics-settings';
import { SkyIblManager } from './sky-ibl';
import { PostProcessingPipeline } from './post-processing';

export class RenderStage {
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public renderer: THREE.WebGLRenderer;
  public sunLight!: THREE.DirectionalLight;
  public hemiLight!: THREE.HemisphereLight;
  public skyIbl: SkyIblManager;
  public postProcessing: PostProcessingPipeline;

  private container: HTMLElement;
  private currentPreset: GraphicsQualityPreset;
  private currentRenderScale = 1.0;
  private currentNativeDpr = false;
  private shadowFrameCounter = 0;
  private readonly lastShadowTarget = new THREE.Vector3();
  private readonly lastShadowLight = new THREE.Vector3();
  private shadowDirection = new THREE.Vector3(-0.4, -0.7, -0.5).normalize();
  private boundOnResize = this.onWindowResize.bind(this);

  constructor(container: HTMLElement) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.scene.background = null; // Rendered by Calibrated Procedural Sky Dome
    this.scene.fog = new THREE.FogExp2(0x88b4dc, 0.00032);

    this.camera = new THREE.PerspectiveCamera(
      64,
      window.innerWidth / window.innerHeight,
      0.09,
      10000
    );

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });

    const initialSettings = loadGraphicsSettings();
    this.currentPreset = initialSettings.qualityPreset;
    this.currentRenderScale = clampRenderScale(initialSettings.renderScale);
    this.currentNativeDpr = Boolean(initialSettings.useNativePixelRatio);
    const initialDpr = this.computeEffectiveDpr();

    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(initialDpr);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.localClippingEnabled = true;

    this.container.appendChild(this.renderer.domElement);

    this.setupLighting();

    this.skyIbl = new SkyIblManager(this.scene, this.renderer);
    this.postProcessing = new PostProcessingPipeline(
      this.renderer,
      this.scene,
      this.camera,
      this.currentPreset,
      this.sunLight
    );

    this.applyGraphicsSettings(initialSettings);

    window.addEventListener('resize', this.boundOnResize);
  }

  private computeEffectiveDpr(): number {
    const config = getGraphicsPresetConfig(this.currentPreset);
    const native = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const baseDpr = this.currentNativeDpr ? native : Math.min(native, config.maxPixelRatio);
    return Math.max(0.7, baseDpr * this.currentRenderScale);
  }

  private setupLighting(): void {
    // Low hemisphere ambient fill so cockpit roll-cage and forest silhouettes retain crisp contrast
    this.hemiLight = new THREE.HemisphereLight(0xddeeff, 0x0c1117, 0.18);
    this.hemiLight.position.set(0, 50, 0);
    this.scene.add(this.hemiLight);

    // Single texel-snapped car-following key DirectionalLight shadow caster (+/-55m tight frustum)
    this.sunLight = new THREE.DirectionalLight(0xfff6e5, 2.0);
    this.sunLight.position.set(80, 140, 50);
    this.sunLight.castShadow = true;

    this.sunLight.shadow.mapSize.width = 1024;
    this.sunLight.shadow.mapSize.height = 1024;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 260;

    const shadowDist = 55;
    this.sunLight.shadow.camera.left = -shadowDist;
    this.sunLight.shadow.camera.right = shadowDist;
    this.sunLight.shadow.camera.top = shadowDist;
    this.sunLight.shadow.camera.bottom = -shadowDist;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.03;

    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
  }

  public getGraphicsPreset(): GraphicsQualityPreset {
    return this.currentPreset;
  }

  public applyGraphicsSettings(settings: GraphicsSettings): void {
    this.currentRenderScale = clampRenderScale(settings.renderScale);
    this.currentNativeDpr = Boolean(settings.useNativePixelRatio);
    this.applyGraphicsPreset(settings.qualityPreset);
  }

  public applyGraphicsPreset(preset: GraphicsQualityPreset): void {
    this.currentPreset = preset;
    const config = getGraphicsPresetConfig(preset);
    const effectiveDpr = this.computeEffectiveDpr();

    this.renderer.setPixelRatio(effectiveDpr);
    this.camera.far = preset === 'performance' ? 2400 : preset === 'high' ? 5000 : 10000;
    this.camera.updateProjectionMatrix();
    this.skyIbl.setPmremEnabled(config.pmremEnabled);
    this.skyIbl.setSkyQuality(preset);
    this.postProcessing.setSize(window.innerWidth, window.innerHeight, effectiveDpr);
    this.postProcessing.applyPreset(preset);

    this.sunLight.shadow.autoUpdate = false;
    this.sunLight.shadow.needsUpdate = true;
    this.sunLight.shadow.radius = config.shadowMapSize / 800;
    this.shadowFrameCounter = 0;

    if (!this.sunLight.parent) {
      this.scene.add(this.sunLight);
      this.scene.add(this.sunLight.target);
    }
    this.sunLight.castShadow = true;
    if (
      this.sunLight.shadow.mapSize.width !== config.shadowMapSize ||
      this.sunLight.shadow.mapSize.height !== config.shadowMapSize
    ) {
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
      this.sunLight.shadow.mapSize.set(config.shadowMapSize, config.shadowMapSize);
    }

    const shadowDist = 55;
    this.sunLight.shadow.camera.left = -shadowDist;
    this.sunLight.shadow.camera.right = shadowDist;
    this.sunLight.shadow.camera.top = shadowDist;
    this.sunLight.shadow.camera.bottom = -shadowDist;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 260;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.03;
    this.sunLight.shadow.camera.updateProjectionMatrix();
  }

  /**
   * Updates speed-coupled post-processing uniforms and calibrated filmic exposure each frame.
   */
  public updateFramePostFX(
    speedKmh: number,
    shadowLightDir: THREE.Vector3,
    sunElev: number,
    rainIntensity: number
  ): void {
    this.shadowDirection.copy(shadowLightDir).normalize();

    const sunsetBand =
      THREE.MathUtils.smoothstep(sunElev, -0.22, -0.02) *
      (1.0 - THREE.MathUtils.smoothstep(sunElev, 0.14, 0.34));
    const nightBand = 1.0 - THREE.MathUtils.smoothstep(sunElev, -0.22, -0.10);
    const dayBand = THREE.MathUtils.smoothstep(sunElev, 0.14, 0.34);

    const dayExp = 0.94 * (1.0 - rainIntensity * 0.08);
    const sunsetExp = 0.88;
    const nightExp = 0.92;
    this.renderer.toneMappingExposure =
      dayExp * dayBand + sunsetExp * sunsetBand + nightExp * nightBand;

    this.postProcessing.update(speedKmh, sunElev, rainIntensity);
  }

  /**
   * Translates the single directional light shadow frustum snapped to world-space texels.
   */
  public updateLight(targetPos: THREE.Vector3): void {
    const cam = this.sunLight.shadow.camera;
    const shadowSpan = Math.abs(cam.right - cam.left) || 110.0;
    const mapSize = this.sunLight.shadow.mapSize.width || 1024;
    const texelSize = shadowSpan / Math.max(1, mapSize);

    const lz = this.shadowDirection;
    const worldUpX = Math.abs(lz.y) > 0.95 ? 1 : 0;
    const worldUpY = Math.abs(lz.y) > 0.95 ? 0 : 1;
    let rx = worldUpY * lz.z;
    let ry = -worldUpX * lz.z;
    let rz = worldUpX * lz.y - worldUpY * lz.x;
    const rLen = Math.hypot(rx, ry, rz) || 1.0;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;
    const ux = lz.y * rz - lz.z * ry;
    const uy = lz.z * rx - lz.x * rz;
    const uz = lz.x * ry - lz.y * rx;

    const projR = Math.round((targetPos.x * rx + targetPos.y * ry + targetPos.z * rz) / texelSize) * texelSize;
    const projU = Math.round((targetPos.x * ux + targetPos.y * uy + targetPos.z * uz) / texelSize) * texelSize;
    const projL = targetPos.x * lz.x + targetPos.y * lz.y + targetPos.z * lz.z;

    const snappedX = rx * projR + ux * projU + lz.x * projL;
    const snappedY = ry * projR + uy * projU + lz.y * projL;
    const snappedZ = rz * projR + uz * projU + lz.z * projL;

    const radius = 120.0;
    this.sunLight.position.set(
      snappedX - lz.x * radius,
      snappedY - lz.y * radius,
      snappedZ - lz.z * radius
    );
    this.sunLight.target.position.set(snappedX, snappedY, snappedZ);
    this.sunLight.target.updateMatrixWorld();
  }

  private onWindowResize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const effectiveDpr = this.computeEffectiveDpr();

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(effectiveDpr);
    this.renderer.setSize(width, height);
    this.postProcessing.setSize(width, height, effectiveDpr);
  }

  /**
   * Predicts whether the next render() call will re-render the directional shadow map,
   * allowing secondary passes (e.g. rear-view mirror) to stagger onto alternate frames.
   */
  public willUpdateShadowThisFrame(): boolean {
    const light = this.sunLight;
    const perf = this.currentPreset === 'performance';
    const moved = light.target.position.distanceToSquared(this.lastShadowTarget);
    const changed = light.position.distanceToSquared(this.lastShadowLight);
    const maxFrames = perf ? (moved < 0.01 ? 5 : 2) : this.currentPreset === 'ultra' ? 2 : 3;
    return (
      !light.shadow.map ||
      this.sunLight.shadow.needsUpdate ||
      this.shadowFrameCounter + 1 >= maxFrames ||
      Math.max(moved, changed) > 16
    );
  }

  public render(): void {
    // Refresh immediately after allocation, teleports or light changes. Limit
    // reuse to a few frames even at rest so moving rivals still cast shadows.
    const light = this.sunLight;
    const perf = this.currentPreset === 'performance';
    const moved = light.target.position.distanceToSquared(this.lastShadowTarget);
    const changed = light.position.distanceToSquared(this.lastShadowLight);
    const maxFrames = perf ? (moved < .01 ? 5 : 2) : this.currentPreset === 'ultra' ? 2 : 3;
    if (!light.shadow.map || this.sunLight.shadow.needsUpdate ||
        ++this.shadowFrameCounter >= maxFrames || Math.max(moved, changed) > 16) {
      this.sunLight.shadow.needsUpdate = true;
      this.lastShadowTarget.copy(light.target.position);
      this.lastShadowLight.copy(light.position);
      this.shadowFrameCounter = 0;
    }
    this.postProcessing.render();
  }

  public dispose(): void {
    window.removeEventListener('resize', this.boundOnResize);
    this.postProcessing.dispose();
    this.skyIbl.dispose();
    this.sunLight.shadow.map?.dispose();
    this.renderer.dispose();
  }
}
