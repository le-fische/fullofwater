import * as THREE from 'three';
import {
  PRESET_LIVERIES,
  VehicleModelAdapter,
  LiveryTheme,
  getDefaultLiveryIndexForVehicle,
  isLiveryCompatibleWithVehicle,
} from './livery-system';
import { VehicleCatalogEntry, VehicleRegistry } from '../../common/vehicle-registry';
import { getCircuitDefinition, type RawCenterlineData } from '../../common/circuit-registry';
import trackHologramPreviews from '../../common/track-hologram-previews.json';
import type { TireCompound, WeatherCondition } from '../../common/types';
import { loadCircuitCenterlineData } from '../streaming/circuit-loader';
import { buildTrackHologramAsset, TrackHologramAsset } from './track-hologram';
import { cloneVehicleModel, loadVehicleTemplate } from './vehicle-model-cache';
import { applyCompoundToWheelRig } from './tyre-visuals';

export type ShowroomStageMode = 'car' | 'track' | 'mode' | 'conditions';

export interface ProjectedTrackPin {
  id: string;
  code: string;
  label?: string;
  isStartFinish?: boolean;
  anchorX: number;
  anchorY: number;
  topX: number;
  topY: number;
  visible: boolean;
}

export class ShowroomStage {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private readonly carStudioGroup: THREE.Group;
  private readonly turntableGroup: THREE.Group;
  private readonly carPivot: THREE.Group;

  private readonly trackBackdropGroup: THREE.Group;
  private readonly trackPivot: THREE.Group;
  private trackHologramAsset: TrackHologramAsset | null = null;
  private trackPreviewGeneration = 0;
  private trackMotionPaused = false;
  private onTrackPinsProjected: ((pins: ProjectedTrackPin[]) => void) | null = null;
  private trackFocalOffsetY = 0;

  private readonly modeBackdropGroup: THREE.Group;
  private modePreviewId = 'quick_race';
  private modeGantryPods: THREE.Mesh[] = [];
  private modeGantryMat!: THREE.MeshStandardMaterial;
  private modeBeamMesh!: THREE.Mesh;
  private modeBeamMat!: THREE.MeshBasicMaterial;
  private modePointLight!: THREE.PointLight;

  private readonly conditionsBackdropGroup: THREE.Group;
  private conditionsWeather: WeatherCondition = 'clear';
  private conditionsTimeHours = 19.5;
  private skyMat!: THREE.ShaderMaterial;
  private skyTargetTop = new THREE.Color(0x0c1324);
  private skyTargetMid = new THREE.Color(0x3a283f);
  private skyTargetHorizon = new THREE.Color(0xf97316);
  private skyTargetGlow = new THREE.Color(0xfde68a);
  private conditionsGroundMat!: THREE.MeshStandardMaterial;
  private rainLines!: THREE.LineSegments;
  private rainPositions!: Float32Array;
  private rainMat!: THREE.LineBasicMaterial;
  private conditionsKeyLight!: THREE.DirectionalLight;
  private conditionsFillLight!: THREE.HemisphereLight;

  private container: HTMLElement;
  private stageMode: ShowroomStageMode = 'car';
  private centeredCarFraming = false;

  // Car model state
  private carModel: THREE.Object3D | null = null;
  public isModelLoaded = false;
  private currentLiveryIndex = 0;
  private customLiveryOverride: LiveryTheme | null = null;
  private currentTireCompound: TireCompound = 'slick_medium';
  private wheelSpinGroups: { spinGroup: THREE.Object3D; isLeft: boolean; radius: number; width: number }[] = [];
  private vehicleId = 'porsche_911_rsr_19_992';
  private catalogEntry: VehicleCatalogEntry = VehicleRegistry.getVehicle(this.vehicleId);
  private modelGeneration = 0;
  public selectedCarNumber: string = PRESET_LIVERIES[0]?.carNumber || '80';

  // Materials
  private paintMaterial: THREE.MeshStandardMaterial;
  private caliperMaterial: THREE.MeshStandardMaterial;
  private rimMaterial: THREE.MeshStandardMaterial;
  private wingEndplateMaterial: THREE.MeshStandardMaterial;

  // Orbit / Swivel Controls state
  private isPointerDown = false;
  private prevPointerX = 0;
  private prevPointerY = 0;
  private yaw = 0.65;
  private pitch = 0.28;
  private distance = 5.2;
  private targetYaw = 0.65;
  private targetPitch = 0.28;
  private targetDistance = 5.2;
  private focalCenter = new THREE.Vector3(0, 0.55, 0);
  private targetFocalCenter = new THREE.Vector3(0, 0.55, 0);

  // Auto-rotation & clocks
  private lastUserInteractTime = performance.now();
  private autoRotateSpeed = 0.18;
  private stageClockSec = 0;
  private isEnabled = false;
  private viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280;
  private viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800;

  // Bound event listeners
  private boundOnPointerDown = this.onPointerDown.bind(this);
  private boundOnPointerMove = this.onPointerMove.bind(this);
  private boundOnPointerUp = this.onPointerUp.bind(this);
  private boundOnWheel = this.onWheel.bind(this);
  private boundOnResize = () => this.onResize(window.innerWidth, window.innerHeight);

  constructor(container: HTMLElement) {
    this.container = container;

    // 1. Scene setup with luxury dark motorsport studio ambiance
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07080b);
    this.scene.fog = new THREE.FogExp2(0x07080b, 0.032);

    // 2. Camera setup (45 deg FOV)
    this.camera = new THREE.PerspectiveCamera(
      45,
      this.viewportWidth / Math.max(1, this.viewportHeight),
      0.1,
      200
    );
    this.updateCameraOffset(this.viewportWidth, this.viewportHeight);
    window.addEventListener('resize', this.boundOnResize);

    // 3. Shared Car Materials
    this.paintMaterial = new THREE.MeshStandardMaterial({
      color: 0x84cc16,
      roughness: 0.18,
      metalness: 0.25,
      name: 'Showroom_Paint',
    });
    this.caliperMaterial = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.35,
      metalness: 0.2,
      name: 'Showroom_Caliper',
    });
    this.rimMaterial = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.30,
      metalness: 0.85,
      name: 'Showroom_Rim',
    });
    this.wingEndplateMaterial = new THREE.MeshStandardMaterial({
      color: 0x16a34a,
      roughness: 0.3,
      name: 'Showroom_Endplate',
    });

    // 4. Stage Groups (isolated cleanly so car never appears on Track / Mode / Conditions)
    this.carStudioGroup = new THREE.Group();
    this.carStudioGroup.name = 'Showroom_CarStudioGroup';
    this.turntableGroup = new THREE.Group();
    this.carPivot = new THREE.Group();
    this.turntableGroup.add(this.carPivot);
    this.carStudioGroup.add(this.turntableGroup);
    this.scene.add(this.carStudioGroup);

    this.trackBackdropGroup = new THREE.Group();
    this.trackBackdropGroup.name = 'Showroom_TrackBackdropGroup';
    this.trackBackdropGroup.visible = false;
    this.trackPivot = new THREE.Group();
    this.trackBackdropGroup.add(this.trackPivot);
    this.scene.add(this.trackBackdropGroup);

    this.modeBackdropGroup = new THREE.Group();
    this.modeBackdropGroup.name = 'Showroom_ModeBackdropGroup';
    this.modeBackdropGroup.visible = false;
    this.scene.add(this.modeBackdropGroup);

    this.conditionsBackdropGroup = new THREE.Group();
    this.conditionsBackdropGroup.name = 'Showroom_ConditionsBackdropGroup';
    this.conditionsBackdropGroup.visible = false;
    this.scene.add(this.conditionsBackdropGroup);

    // 5. Build backdrops and lights
    this.buildStudioStage();
    this.setupStudioLighting();
    this.buildTrackBackdrop();
    this.buildModeBackdrop();
    this.buildConditionsBackdrop();

    // 6. Load default car model
    this.loadVehicleModel();
  }

  public get currentLivery(): LiveryTheme {
    return this.customLiveryOverride ?? PRESET_LIVERIES[this.currentLiveryIndex];
  }

  public get liveryIndex(): number {
    return this.currentLiveryIndex;
  }

  public getStageMode(): ShowroomStageMode {
    return this.stageMode;
  }

  private prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }

  /**
   * Builds the circular turntable podium and reflective studio floor.
   */
  private buildStudioStage(): void {
    const podiumGeo = new THREE.CylinderGeometry(2.72, 2.88, 0.16, 128);
    const podiumMat = new THREE.MeshStandardMaterial({
      color: 0x0b0c10,
      roughness: 0.32,
      metalness: 0.72,
    });
    const podiumMesh = new THREE.Mesh(podiumGeo, podiumMat);
    podiumMesh.position.set(0, 0.08, 0);
    podiumMesh.receiveShadow = true;
    podiumMesh.castShadow = true;
    this.carStudioGroup.add(podiumMesh);

    const centerDiskGeo = new THREE.CylinderGeometry(2.58, 2.58, 0.006, 128);
    const centerDiskMat = new THREE.MeshStandardMaterial({
      color: 0x111318,
      roughness: 0.42,
      metalness: 0.48,
    });
    const centerDisk = new THREE.Mesh(centerDiskGeo, centerDiskMat);
    centerDisk.position.set(0, 0.163, 0);
    centerDisk.receiveShadow = true;
    this.carStudioGroup.add(centerDisk);

    const haloGeo = new THREE.TorusGeometry(2.69, 0.005, 16, 128);
    haloGeo.rotateX(Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xe4e4e7,
      transparent: true,
      opacity: 0.16,
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.position.set(0, 0.165, 0);
    this.carStudioGroup.add(haloMesh);

    const floorGeo = new THREE.CircleGeometry(28, 128);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x050608,
      roughness: 0.18,
      metalness: 0.85,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.set(0, 0, 0);
    floorMesh.receiveShadow = true;
    this.carStudioGroup.add(floorMesh);

    const shadowGeo = new THREE.CircleGeometry(3.6, 64);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.72,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.set(0, 0.002, 0);
    this.carStudioGroup.add(shadowMesh);
  }

  /**
   * High-contrast automotive studio lighting setup (scoped to Car Studio group).
   */
  private setupStudioLighting(): void {
    const ambientLight = new THREE.AmbientLight(0x24262e, 1.45);
    this.carStudioGroup.add(ambientLight);

    const keySpot = new THREE.SpotLight(0xffffff, 4.8, 24, Math.PI / 4.0, 0.4, 1.0);
    keySpot.position.set(3.6, 4.4, 3.8);
    keySpot.target.position.set(0, 0.5, 0);
    keySpot.castShadow = true;
    keySpot.shadow.mapSize.width = 2048;
    keySpot.shadow.mapSize.height = 2048;
    keySpot.shadow.bias = -0.0002;
    keySpot.shadow.camera.near = 1.0;
    keySpot.shadow.camera.far = 15;
    this.carStudioGroup.add(keySpot);
    this.carStudioGroup.add(keySpot.target);

    const rimSpot = new THREE.SpotLight(0xe2e8f0, 3.6, 22, Math.PI / 3.6, 0.5, 1.0);
    rimSpot.position.set(-3.8, 3.4, -3.5);
    rimSpot.target.position.set(0, 0.6, 0);
    this.carStudioGroup.add(rimSpot);
    this.carStudioGroup.add(rimSpot.target);

    const topLight = new THREE.DirectionalLight(0xf8fafc, 1.35);
    topLight.position.set(0, 6.0, 0);
    topLight.target.position.set(0, 0, 0);
    this.carStudioGroup.add(topLight);
    this.carStudioGroup.add(topLight.target);

    const floorBounce = new THREE.DirectionalLight(0x18181b, 0.75);
    floorBounce.position.set(0, -2, 0);
    this.carStudioGroup.add(floorBounce);
  }

  /**
   * Minimalist obsidian architectural stage for the 3D holographic circuit viewer.
   */
  private buildTrackBackdrop(): void {
    const ringGeo = new THREE.RingGeometry(4.35, 4.37, 128);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xd2ff00,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 0.002, 0);
    this.trackBackdropGroup.add(ring);

    const subtleFloorGeo = new THREE.CircleGeometry(14, 64);
    subtleFloorGeo.rotateX(-Math.PI / 2);
    const subtleFloorMat = new THREE.MeshBasicMaterial({
      color: 0x090a0c,
      transparent: true,
      opacity: 0.65,
    });
    const subtleFloor = new THREE.Mesh(subtleFloorGeo, subtleFloorMat);
    subtleFloor.position.set(0, -0.001, 0);
    this.trackBackdropGroup.add(subtleFloor);
  }

  /**
   * Clean motorsport dark telemetry + 5-light start gantry backdrop for Stage 3 (Mode).
   */
  private buildModeBackdrop(): void {
    const ambient = new THREE.AmbientLight(0x1f2430, 1.3);
    this.modeBackdropGroup.add(ambient);

    const grid = new THREE.GridHelper(36, 36, 0x262a33, 0x15171d);
    grid.position.set(0, 0, -2);
    if (Array.isArray(grid.material)) {
      grid.material.forEach((m) => {
        m.transparent = true;
        m.opacity = 0.55;
      });
    } else {
      grid.material.transparent = true;
      grid.material.opacity = 0.55;
    }
    this.modeBackdropGroup.add(grid);

    const gantryBarGeo = new THREE.BoxGeometry(4.4, 0.22, 0.22);
    const gantryBarMat = new THREE.MeshStandardMaterial({
      color: 0x111318,
      roughness: 0.4,
      metalness: 0.85,
    });
    const gantryBar = new THREE.Mesh(gantryBarGeo, gantryBarMat);
    gantryBar.position.set(0, 2.05, -4.2);
    this.modeBackdropGroup.add(gantryBar);

    this.modeGantryMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      emissive: 0xef4444,
      emissiveIntensity: 1.5,
      roughness: 0.2,
      metalness: 0.1,
    });
    this.modeGantryPods = [];
    const podGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.14, 24);
    podGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 5; i++) {
      const pod = new THREE.Mesh(podGeo, this.modeGantryMat);
      pod.position.set((i - 2) * 0.72, 2.05, -4.08);
      this.modeBackdropGroup.add(pod);
      this.modeGantryPods.push(pod);
    }

    const beamGeo = new THREE.PlaneGeometry(8.5, 0.04);
    this.modeBeamMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
    });
    this.modeBeamMesh = new THREE.Mesh(beamGeo, this.modeBeamMat);
    this.modeBeamMesh.rotation.x = -Math.PI / 2;
    this.modeBeamMesh.position.set(0, 0.015, -4.2);
    this.modeBackdropGroup.add(this.modeBeamMesh);

    this.modePointLight = new THREE.PointLight(0xef4444, 3.2, 16);
    this.modePointLight.position.set(0, 1.8, -3.5);
    this.modeBackdropGroup.add(this.modePointLight);
  }

  /**
   * Live atmospheric sky dome + wet/dry tarmac + rain streaks for Stage 4 (Conditions).
   */
  private buildConditionsBackdrop(): void {
    this.conditionsFillLight = new THREE.HemisphereLight(0xdbeafe, 0x090d16, 0.65);
    this.conditionsBackdropGroup.add(this.conditionsFillLight);

    this.conditionsKeyLight = new THREE.DirectionalLight(0xffedd5, 2.0);
    this.conditionsKeyLight.position.set(4, 6, -8);
    this.conditionsBackdropGroup.add(this.conditionsKeyLight);

    const skyGeo = new THREE.SphereGeometry(65, 40, 24);
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTopColor: { value: this.skyTargetTop.clone() },
        uMidColor: { value: this.skyTargetMid.clone() },
        uHorizonColor: { value: this.skyTargetHorizon.clone() },
        uGlowColor: { value: this.skyTargetGlow.clone() },
        uSunDir: { value: new THREE.Vector3(0.18, 0.14, -0.97).normalize() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uGlowColor;
        uniform vec3 uSunDir;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y, -0.2, 1.0);
          vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.24, max(h, 0.0)));
          col = mix(col, uTopColor, smoothstep(0.22, 0.85, max(h, 0.0)));
          float sunAmt = max(dot(normalize(vWorldDir), uSunDir), 0.0);
          col += uGlowColor * (pow(sunAmt, 24.0) * 0.55 + pow(sunAmt, 160.0) * 0.85);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const skyDome = new THREE.Mesh(skyGeo, this.skyMat);
    this.conditionsBackdropGroup.add(skyDome);

    const tarmacGeo = new THREE.PlaneGeometry(54, 54);
    tarmacGeo.rotateX(-Math.PI / 2);
    this.conditionsGroundMat = new THREE.MeshStandardMaterial({
      color: 0x0b0e14,
      roughness: 0.68,
      metalness: 0.25,
    });
    const tarmac = new THREE.Mesh(tarmacGeo, this.conditionsGroundMat);
    tarmac.position.set(0, -0.02, -8);
    this.conditionsBackdropGroup.add(tarmac);

    // Subtle rain streak particles
    const dropCount = 320;
    this.rainPositions = new Float32Array(dropCount * 2 * 3);
    for (let i = 0; i < dropCount; i++) {
      const rx = (Math.random() - 0.5) * 16;
      const ry = Math.random() * 9;
      const rz = -10 + Math.random() * 14;
      const idx = i * 6;
      this.rainPositions[idx] = rx;
      this.rainPositions[idx + 1] = ry;
      this.rainPositions[idx + 2] = rz;
      this.rainPositions[idx + 3] = rx - 0.04;
      this.rainPositions[idx + 4] = ry - 0.42;
      this.rainPositions[idx + 5] = rz;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.0,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainLines.visible = false;
    this.conditionsBackdropGroup.add(this.rainLines);

    this.applyConditionsTargets();
  }

  public setStageMode(mode: ShowroomStageMode): void {
    const changed = this.stageMode !== mode;
    this.stageMode = mode;

    this.carStudioGroup.visible = mode === 'car';
    this.trackBackdropGroup.visible = mode === 'track';
    this.modeBackdropGroup.visible = mode === 'mode';
    this.conditionsBackdropGroup.visible = mode === 'conditions';

    if (mode === 'track') {
      this.scene.background = new THREE.Color(0x0c0d0e);
      this.scene.fog = new THREE.FogExp2(0x0c0d0e, 0.024);
      if (changed) {
        this.targetYaw = 0.42;
        this.targetPitch = 0.54;
        this.targetDistance = 8.4;
        this.targetFocalCenter.set(0, -0.22 + this.trackFocalOffsetY, 0);
      }
      this.clearFrustumOffset();
    } else if (mode === 'mode') {
      this.scene.background = new THREE.Color(0x07080b);
      this.scene.fog = new THREE.FogExp2(0x07080b, 0.042);
      this.targetYaw = 0.0;
      this.targetPitch = 0.14;
      this.targetDistance = 6.5;
      this.targetFocalCenter.set(0, 1.0, -2.0);
      this.clearFrustumOffset();
    } else if (mode === 'conditions') {
      this.scene.background = new THREE.Color(0x07090d);
      this.scene.fog = new THREE.FogExp2(0x07090d, 0.015);
      this.targetYaw = 0.0;
      this.targetPitch = 0.06;
      this.targetDistance = 6.0;
      this.targetFocalCenter.set(0, 0.9, -4.0);
      this.clearFrustumOffset();
    } else {
      this.scene.background = new THREE.Color(0x07080b);
      this.scene.fog = new THREE.FogExp2(0x07080b, 0.032);
      if (changed) {
        this.targetYaw = 0.65;
        this.targetPitch = 0.28;
        this.targetDistance = 5.2;
        this.targetFocalCenter.set(0, 0.55, 0);
      }
      this.updateCameraOffset(this.viewportWidth, this.viewportHeight);
    }

    if (mode !== 'track' && this.onTrackPinsProjected) {
      this.onTrackPinsProjected([]);
    }
  }

  public setTrackPreview(circuitId: string): void {
    const gen = ++this.trackPreviewGeneration;
    const def = getCircuitDefinition(circuitId);
    this.onTrackPinsProjected?.([]);

    const mountRaw = (rawData: RawCenterlineData) => {
      if (gen !== this.trackPreviewGeneration) return;
      const asset = buildTrackHologramAsset(def.id, rawData, def.racingDirection);
      if (this.trackHologramAsset) {
        this.trackPivot.remove(this.trackHologramAsset.group);
        this.trackHologramAsset.dispose();
      }
      this.trackHologramAsset = asset;
      asset.uniforms.uPulseEnabled.value =
        this.trackMotionPaused || this.prefersReducedMotion() ? 0.0 : 1.0;
      this.trackPivot.add(asset.group);
      this.trackFocalOffsetY = 0;
      if (this.stageMode === 'track') {
        this.targetFocalCenter.set(0, -0.22, 0);
      }
    };

    const prebaked = (trackHologramPreviews as Record<string, { total: number; points: number[][] }>)[def.id];
    if (prebaked && prebaked.points?.length >= 3) {
      mountRaw({
        name: def.name,
        step: prebaked.total / prebaked.points.length,
        total: prebaked.total,
        points: prebaked.points,
        segments: [],
      });
      return;
    }

    void loadCircuitCenterlineData(circuitId)
      .then((rawData) => mountRaw(rawData))
      .catch((err) => {
        console.warn('Showroom Stage: Failed to build track hologram:', circuitId, err);
      });
  }

  public setModePreview(modeId: string): void {
    this.modePreviewId = modeId;
    const accent =
      modeId === 'time_attack' ? 0xd2ff00 : modeId === 'practice' ? 0x38bdf8 : 0xef4444;
    if (this.modeGantryMat) {
      this.modeGantryMat.emissive.setHex(accent);
    }
    if (this.modeBeamMat) {
      this.modeBeamMat.color.setHex(accent);
    }
    if (this.modePointLight) {
      this.modePointLight.color.setHex(accent);
    }
  }

  public setConditionsPreview(weather: WeatherCondition, timeOfDayHours: number): void {
    this.conditionsWeather = weather;
    this.conditionsTimeHours = timeOfDayHours;
    this.applyConditionsTargets();
  }

  private applyConditionsTargets(): void {
    const h = this.conditionsTimeHours;
    const w = this.conditionsWeather;
    const isRain = w === 'drizzle' || w === 'light_rain' || w === 'heavy_rain' || w === 'storm';
    const isHeavyRain = w === 'heavy_rain' || w === 'storm';
    const isStorm = w === 'storm';
    const isFog = w === 'fog';
    const isSnow = w === 'snow';
    const isOvercast = w === 'overcast' || w === 'partly_cloudy';

    // Continuous solar elevation arc from timeOfDayHours [0, 24)
    const sunSin = Math.sin(((h - 6.5) / 12.0) * Math.PI);
    const sunAz = ((h - 6.5) / 24.0) * Math.PI * 2;
    this.skyMat.uniforms.uSunDir.value
      .set(Math.sin(sunAz) * 0.45, Math.max(-0.25, sunSin * 0.72), -0.82)
      .normalize();

    if (sunSin <= -0.15) {
      // Night
      this.skyTargetTop.setHex(0x02040a);
      this.skyTargetMid.setHex(0x070d1b);
      this.skyTargetHorizon.setHex(0x152238);
      this.skyTargetGlow.setHex(0x93c5fd);
      this.conditionsKeyLight.color.setHex(0x93c5fd);
      this.conditionsKeyLight.intensity = 0.85;
    } else if (sunSin <= 0.24) {
      // Dawn / Sunset Golden Hour
      this.skyTargetTop.setHex(h < 12 ? 0x162238 : 0x0c1324);
      this.skyTargetMid.setHex(h < 12 ? 0x473854 : 0x43233c);
      this.skyTargetHorizon.setHex(h < 12 ? 0xfb923c : 0xea580c);
      this.skyTargetGlow.setHex(h < 12 ? 0xfde68a : 0xfde047);
      this.conditionsKeyLight.color.setHex(0xfb923c);
      this.conditionsKeyLight.intensity = isRain || isSnow ? 1.0 : 2.1;
    } else {
      // Day
      this.skyTargetTop.setHex(0x0c3460);
      this.skyTargetMid.setHex(0x28649e);
      this.skyTargetHorizon.setHex(0x88b4d8);
      this.skyTargetGlow.setHex(0xfff7ed);
      this.conditionsKeyLight.color.setHex(0xfff7ed);
      this.conditionsKeyLight.intensity = isRain ? 1.3 : isOvercast || isFog ? 1.7 : 2.5;
    }

    if (isRain || isOvercast) {
      const overcast = new THREE.Color(isStorm ? 0x111722 : isHeavyRain ? 0x161c26 : 0x2c3746);
      const factor = isStorm ? 0.78 : isHeavyRain ? 0.68 : isRain ? 0.42 : 0.36;
      this.skyTargetTop.lerp(overcast, factor);
      this.skyTargetMid.lerp(overcast, factor);
      this.skyTargetHorizon.lerp(overcast, factor * 0.72);
    } else if (isFog) {
      const fogCol = new THREE.Color(0x7d92a2);
      this.skyTargetTop.lerp(fogCol, 0.55);
      this.skyTargetMid.lerp(fogCol, 0.70);
      this.skyTargetHorizon.lerp(fogCol, 0.85);
    } else if (isSnow) {
      const snowCol = new THREE.Color(0xb8c7d8);
      this.skyTargetTop.lerp(snowCol, 0.48);
      this.skyTargetMid.lerp(snowCol, 0.62);
      this.skyTargetHorizon.lerp(snowCol, 0.78);
      this.conditionsKeyLight.color.setHex(0xe2eefc);
    }

    if (this.conditionsGroundMat) {
      this.conditionsGroundMat.roughness = isHeavyRain ? 0.14 : isRain ? 0.28 : isSnow ? 0.86 : 0.72;
      this.conditionsGroundMat.metalness = isHeavyRain ? 0.82 : isRain ? 0.62 : isSnow ? 0.08 : 0.22;
    }
    if (this.rainLines && this.rainMat) {
      this.rainLines.visible = isRain || isSnow;
      this.rainMat.color.setHex(isSnow ? 0xffffff : 0xdbeafe);
      this.rainMat.opacity = isStorm ? 0.68 : isHeavyRain ? 0.55 : isSnow ? 0.42 : isRain ? 0.28 : 0.0;
    }
  }

  public rotateTrackBy(deltaYaw: number): void {
    this.targetYaw += deltaYaw;
    this.lastUserInteractTime = performance.now();
  }

  public resetTrackView(): void {
    this.targetYaw = 0.42;
    this.targetPitch = 0.50;
    this.targetDistance = 7.4;
    this.lastUserInteractTime = performance.now();
  }

  public setTrackMotionPaused(paused: boolean): void {
    this.trackMotionPaused = paused;
    if (this.trackHologramAsset) {
      this.trackHologramAsset.uniforms.uPulseEnabled.value =
        paused || this.prefersReducedMotion() ? 0.0 : 1.0;
    }
  }

  public isTrackMotionPaused(): boolean {
    return this.trackMotionPaused;
  }

  public setOnTrackPinsProjected(cb: ((pins: ProjectedTrackPin[]) => void) | null): void {
    this.onTrackPinsProjected = cb;
  }

  /**
   * Loads the active 3D vehicle model via shared preloaded template cache.
   */
  private loadVehicleModel(): void {
    const generation = ++this.modelGeneration;
    const entry = this.catalogEntry;
    this.isModelLoaded = false;
    this.wheelSpinGroups = [];
    this.carPivot.clear();
    loadVehicleTemplate(entry.id)
      .then((template) => {
        if (generation !== this.modelGeneration) return;
        const carModel = cloneVehicleModel(entry.id, template);
        if (!carModel) return;
        this.carModel = carModel;

        VehicleModelAdapter.applyLivery(
          carModel,
          this.currentLivery,
          this.paintMaterial,
          this.caliperMaterial,
          this.rimMaterial,
          this.wingEndplateMaterial,
          this.selectedCarNumber,
          entry.wrapBounds
        );

        this.extractAndAttachWheels(carModel, entry);
        this.applyCompoundToWheels();

        carModel.position.set(0, 0.166, 0);
        carModel.scale.set(1.0, 1.0, 1.0);

        carModel.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });

        this.carPivot.add(carModel);
        this.isModelLoaded = true;
      })
      .catch((err) => {
        console.warn('Showroom Stage: Failed to load 3D GLB model:', err);
      });
  }

  private extractAndAttachWheels(carModel: THREE.Object3D, entry: VehicleCatalogEntry): void {
    const wheelNodeFL = carModel.getObjectByName('Wheel_Node_FL');
    const wheelNodeFR = carModel.getObjectByName('Wheel_Node_FR');
    const wheelNodeRL = carModel.getObjectByName('Wheel_Node_RL') ?? wheelNodeFL;
    const wheelNodeRR = carModel.getObjectByName('Wheel_Node_RR') ?? wheelNodeFR;

    if (!wheelNodeFL || !wheelNodeFR || !wheelNodeRL || !wheelNodeRR) {
      return;
    }

    const frontZ = (1.0 - entry.chassis.frontWeightFraction) * entry.chassis.wheelbaseM;
    const rearZ = -entry.chassis.frontWeightFraction * entry.chassis.wheelbaseM;
    const podiumTopY = 0.166;
    const hasGlbHubPositions =
      wheelNodeFL.position.lengthSq() > 0.01 &&
      wheelNodeRL.position.lengthSq() > 0.01;
    const wheelConfigs = hasGlbHubPositions
      ? [
        { node: wheelNodeFL, spinName: 'Spin_Node_FL', pos: new THREE.Vector3(wheelNodeFL.position.x, podiumTopY + wheelNodeFL.position.y, wheelNodeFL.position.z) },
        { node: wheelNodeFR, spinName: 'Spin_Node_FR', pos: new THREE.Vector3(wheelNodeFR.position.x, podiumTopY + wheelNodeFR.position.y, wheelNodeFR.position.z) },
        { node: wheelNodeRL, spinName: 'Spin_Node_RL', pos: new THREE.Vector3(wheelNodeRL.position.x, podiumTopY + wheelNodeRL.position.y, wheelNodeRL.position.z) },
        { node: wheelNodeRR, spinName: 'Spin_Node_RR', pos: new THREE.Vector3(wheelNodeRR.position.x, podiumTopY + wheelNodeRR.position.y, wheelNodeRR.position.z) },
      ]
      : [
        { node: wheelNodeFL, spinName: 'Spin_Node_FL', pos: new THREE.Vector3(-entry.chassis.trackFrontM / 2, podiumTopY + entry.tires.front.radiusM, frontZ) },
        { node: wheelNodeFR, spinName: 'Spin_Node_FR', pos: new THREE.Vector3(entry.chassis.trackFrontM / 2, podiumTopY + entry.tires.front.radiusM, frontZ) },
        { node: wheelNodeRL, spinName: 'Spin_Node_RL', pos: new THREE.Vector3(-entry.chassis.trackRearM / 2, podiumTopY + entry.tires.rear.radiusM, rearZ) },
        { node: wheelNodeRR, spinName: 'Spin_Node_RR', pos: new THREE.Vector3(entry.chassis.trackRearM / 2, podiumTopY + entry.tires.rear.radiusM, rearZ) },
      ];

    const preserveOriginal = Boolean(this.currentLivery.preserveOriginalTextures);
    this.wheelSpinGroups = [];
    for (let wi = 0; wi < wheelConfigs.length; wi++) {
      const config = wheelConfigs[wi];
      const wheelAssembly = new THREE.Group();
      wheelAssembly.position.copy(config.pos);

      config.node.traverse((child) => {
        if (child instanceof THREE.Mesh && child.name.toLowerCase().includes('caliper')) {
          const cal = child.clone(true);
          if (!preserveOriginal) {
            cal.material = this.caliperMaterial;
          }
          wheelAssembly.add(cal);
        }
      });

      const spinNode =
        config.node.getObjectByName(config.spinName) ??
        config.node.getObjectByName(config.spinName.endsWith('R') ? 'Spin_Node_FR' : 'Spin_Node_FL');
      if (spinNode) {
        const spinGroup = new THREE.Group();
        const clonedSpin = spinNode.clone(true);
        clonedSpin.position.set(0, 0, 0);
        clonedSpin.traverse((child) => {
          if (!preserveOriginal && child instanceof THREE.Mesh && child.name.toLowerCase().includes('rim')) {
            child.material = this.rimMaterial;
          }
        });
        spinGroup.add(clonedSpin);
        wheelAssembly.add(spinGroup);
        const tireSpec = wi < 2 ? entry.tires.front : entry.tires.rear;
        this.wheelSpinGroups.push({
          spinGroup,
          isLeft: wi % 2 === 0,
          radius: tireSpec.radiusM,
          width: tireSpec.widthM,
        });
      }

      this.carPivot.add(wheelAssembly);
    }

    const groupDynamics = carModel.getObjectByName('Group_Dynamics');
    if (groupDynamics) {
      groupDynamics.visible = false;
    }
  }

  public setTireCompound(compound: TireCompound): void {
    this.currentTireCompound = compound;
    this.applyCompoundToWheels();
  }

  private applyCompoundToWheels(): void {
    const brandStyle = this.catalogEntry.category === 'prototype' ? 'michelin' : 'pirelli';
    for (const ref of this.wheelSpinGroups) {
      applyCompoundToWheelRig(
        ref.spinGroup,
        this.currentTireCompound,
        ref.isLeft,
        ref.radius,
        ref.width,
        brandStyle
      );
    }
  }

  public setLivery(index: number): LiveryTheme {
    this.customLiveryOverride = null;
    const normalized = (index + PRESET_LIVERIES.length) % PRESET_LIVERIES.length;
    this.currentLiveryIndex = isLiveryCompatibleWithVehicle(normalized, this.catalogEntry.id, this.catalogEntry.class)
      ? normalized
      : getDefaultLiveryIndexForVehicle(this.catalogEntry.id, this.catalogEntry.class);
    const livery = PRESET_LIVERIES[this.currentLiveryIndex];

    if (this.carModel) {
      VehicleModelAdapter.applyLivery(
        this.carModel,
        livery,
        this.paintMaterial,
        this.caliperMaterial,
        this.rimMaterial,
        this.wingEndplateMaterial,
        this.selectedCarNumber,
        this.catalogEntry.wrapBounds
      );
    }

    return livery;
  }

  public setCustomLivery(livery: LiveryTheme | null): LiveryTheme {
    this.customLiveryOverride = livery;
    if (!livery) {
      return this.setLivery(this.currentLiveryIndex);
    }
    if (this.carModel) {
      VehicleModelAdapter.applyLivery(
        this.carModel,
        livery,
        this.paintMaterial,
        this.caliperMaterial,
        this.rimMaterial,
        this.wingEndplateMaterial,
        this.selectedCarNumber,
        this.catalogEntry.wrapBounds
      );
    }
    return livery;
  }

  public setCarNumber(num: string): void {
    this.selectedCarNumber = num.trim();
    if (this.carModel) {
      VehicleModelAdapter.applyLivery(
        this.carModel,
        this.currentLivery,
        this.paintMaterial,
        this.caliperMaterial,
        this.rimMaterial,
        this.wingEndplateMaterial,
        this.selectedCarNumber,
        this.catalogEntry.wrapBounds
      );
    }
  }

  public setVehicleId(vehicleId: string): void {
    if (this.vehicleId === vehicleId) return;
    this.vehicleId = vehicleId;
    this.catalogEntry = VehicleRegistry.getVehicle(vehicleId);
    if (!isLiveryCompatibleWithVehicle(this.currentLiveryIndex, this.catalogEntry.id, this.catalogEntry.class)) {
      this.currentLiveryIndex = getDefaultLiveryIndexForVehicle(this.catalogEntry.id, this.catalogEntry.class);
      this.selectedCarNumber = PRESET_LIVERIES[this.currentLiveryIndex]?.carNumber || '1';
    }
    this.loadVehicleModel();
  }

  public nextLivery(): LiveryTheme {
    return this.setLivery(this.currentLiveryIndex + 1);
  }

  public prevLivery(): LiveryTheme {
    return this.setLivery(this.currentLiveryIndex - 1);
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.stageMode !== 'car' && this.stageMode !== 'track') return;
    this.isPointerDown = true;
    this.prevPointerX = e.clientX;
    this.prevPointerY = e.clientY;
    this.lastUserInteractTime = performance.now();
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.isPointerDown) return;
    if (this.stageMode !== 'car' && this.stageMode !== 'track') return;
    const deltaX = e.clientX - this.prevPointerX;
    const deltaY = e.clientY - this.prevPointerY;
    this.prevPointerX = e.clientX;
    this.prevPointerY = e.clientY;

    this.targetYaw -= deltaX * 0.007;
    this.targetPitch -= deltaY * 0.005;

    const minPitch = this.stageMode === 'track' ? 0.18 : 0.06;
    const maxPitch = this.stageMode === 'track' ? 1.25 : 1.15;
    this.targetPitch = Math.max(minPitch, Math.min(maxPitch, this.targetPitch));
    this.lastUserInteractTime = performance.now();
  }

  private onPointerUp(): void {
    this.isPointerDown = false;
    this.lastUserInteractTime = performance.now();
  }

  private onWheel(e: WheelEvent): void {
    if (this.stageMode !== 'car' && this.stageMode !== 'track') return;
    this.targetDistance += e.deltaY * 0.005;
    const minDist = this.stageMode === 'track' ? 4.2 : 3.2;
    const maxDist = this.stageMode === 'track' ? 11.5 : 8.5;
    this.targetDistance = Math.max(minDist, Math.min(maxDist, this.targetDistance));
    this.lastUserInteractTime = performance.now();
  }

  public setEnabled(enabled: boolean): void {
    if (this.isEnabled === enabled) return;
    this.isEnabled = enabled;

    if (enabled) {
      this.container.addEventListener('pointerdown', this.boundOnPointerDown);
      window.addEventListener('pointermove', this.boundOnPointerMove);
      window.addEventListener('pointerup', this.boundOnPointerUp);
      this.container.addEventListener('wheel', this.boundOnWheel, { passive: true });
      this.lastUserInteractTime = performance.now();
    } else {
      this.container.removeEventListener('pointerdown', this.boundOnPointerDown);
      window.removeEventListener('pointermove', this.boundOnPointerMove);
      window.removeEventListener('pointerup', this.boundOnPointerUp);
      this.container.removeEventListener('wheel', this.boundOnWheel);
      this.isPointerDown = false;
    }
  }

  public onResize(width: number, height: number): void {
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.camera.aspect = width / Math.max(1, height);
    this.updateCameraOffset(width, height);
  }

  public setCenteredCarFraming(centered: boolean): void {
    this.centeredCarFraming = centered;
    this.updateCameraOffset(this.viewportWidth, this.viewportHeight);
  }

  public updateCameraOffset(width: number, height: number): void {
    if (this.stageMode !== 'car' || width < 860 || this.centeredCarFraming) {
      this.camera.clearViewOffset();
    } else {
      const sidebarWidth = Math.min(460, Math.round(width * 0.36));
      this.camera.setViewOffset(width, height, -Math.round(sidebarWidth / 2), 0, width, height);
    }
  }

  public clearFrustumOffset(): void {
    this.camera.clearViewOffset();
  }

  private projectAndEmitTrackPins(): void {
    if (!this.onTrackPinsProjected || !this.trackHologramAsset || this.stageMode !== 'track') return;

    const w = this.viewportWidth;
    const h = this.viewportHeight;
    const topSafeY = h * 0.20;
    const bottomSafeY = h * 0.72;
    const sideSafeX = 96;

    const candidateList = [...this.trackHologramAsset.pins]
      .sort((a, b) => b.priority - a.priority)
      .map((pin) => {
        const anchorNdc = pin.anchor.clone().project(this.camera);
        const topNdc = pin.pinTop.clone().project(this.camera);
        const anchorX = (anchorNdc.x * 0.5 + 0.5) * w;
        const anchorY = (-anchorNdc.y * 0.5 + 0.5) * h;
        const topX = (topNdc.x * 0.5 + 0.5) * w;
        const topY = (-topNdc.y * 0.5 + 0.5) * h;
        const inFront = anchorNdc.z < 1.0 && topNdc.z < 1.0;
        const inBounds = topX > sideSafeX && topX < w - sideSafeX && topY > topSafeY && topY < bottomSafeY;
        return {
          pin,
          anchorX,
          anchorY,
          topX,
          topY,
          valid: inFront && inBounds,
        };
      });

    const accepted: { x: number; y: number }[] = [];
    const output: ProjectedTrackPin[] = [];

    for (const item of candidateList) {
      let show = item.valid;
      if (show) {
        for (const placed of accepted) {
          if (Math.abs(item.topX - placed.x) < 76 && Math.abs(item.topY - placed.y) < 28) {
            show = false;
            break;
          }
        }
      }
      if (show) {
        accepted.push({ x: item.topX, y: item.topY });
      }
      output.push({
        id: item.pin.id,
        code: item.pin.code,
        label: item.pin.label,
        isStartFinish: item.pin.isStartFinish,
        anchorX: item.anchorX,
        anchorY: item.anchorY,
        topX: item.topX,
        topY: item.topY,
        visible: show,
      });
    }

    this.onTrackPinsProjected(output);
  }

  public updateAndRender(renderer: THREE.WebGLRenderer, dt: number): void {
    const now = performance.now();
    const clampedDt = Math.min(dt, 0.05);
    const reduced = this.prefersReducedMotion();

    if (!reduced && !(this.stageMode === 'track' && this.trackMotionPaused)) {
      this.stageClockSec += clampedDt;
    }

    if (this.stageMode === 'car') {
      if (!reduced && !this.isPointerDown && now - this.lastUserInteractTime > 1500) {
        this.targetYaw += this.autoRotateSpeed * clampedDt;
      }
    } else if (this.stageMode === 'track') {
      if (!reduced && !this.trackMotionPaused && !this.isPointerDown && now - this.lastUserInteractTime > 1600) {
        this.targetYaw += 0.08 * clampedDt;
      }
      if (this.trackHologramAsset) {
        this.trackHologramAsset.uniforms.uTime.value = this.stageClockSec;
        this.trackHologramAsset.uniforms.uPulseEnabled.value =
          this.trackMotionPaused || reduced ? 0.0 : 1.0;
      }
    } else if (this.stageMode === 'mode') {
      const pulse = 1.2 + 0.65 * Math.sin(this.stageClockSec * 3.0);
      if (this.modeGantryMat) {
        this.modeGantryMat.emissiveIntensity = this.modePreviewId === 'quick_race' ? 1.4 + pulse * 0.45 : 1.35;
      }
      this.targetYaw = reduced ? 0 : Math.sin(this.stageClockSec * 0.35) * 0.06;
    } else if (this.stageMode === 'conditions') {
      const colorLerp = 1 - Math.exp(-4.5 * clampedDt);
      this.skyMat.uniforms.uTopColor.value.lerp(this.skyTargetTop, colorLerp);
      this.skyMat.uniforms.uMidColor.value.lerp(this.skyTargetMid, colorLerp);
      this.skyMat.uniforms.uHorizonColor.value.lerp(this.skyTargetHorizon, colorLerp);
      this.skyMat.uniforms.uGlowColor.value.lerp(this.skyTargetGlow, colorLerp);

      if (this.rainLines?.visible && !reduced) {
        const dropSpeed = this.conditionsWeather === 'heavy_rain' ? 16.0 : 9.5;
        for (let i = 0; i < this.rainPositions.length; i += 6) {
          this.rainPositions[i] -= clampedDt * 1.1;
          this.rainPositions[i + 1] -= clampedDt * dropSpeed;
          this.rainPositions[i + 3] = this.rainPositions[i] - 0.04;
          this.rainPositions[i + 4] = this.rainPositions[i + 1] - 0.42;
          if (this.rainPositions[i + 1] < 0) {
            const rx = (Math.random() - 0.5) * 16;
            const ry = 8.5 + Math.random() * 1.5;
            this.rainPositions[i] = rx;
            this.rainPositions[i + 1] = ry;
            this.rainPositions[i + 3] = rx - 0.04;
            this.rainPositions[i + 4] = ry - 0.42;
          }
        }
        (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }
      this.targetYaw = reduced ? 0 : Math.sin(this.stageClockSec * 0.25) * 0.04;
    }

    const lerpFactor = 1 - Math.exp(-12 * clampedDt);
    this.yaw += (this.targetYaw - this.yaw) * lerpFactor;
    this.pitch += (this.targetPitch - this.pitch) * lerpFactor;
    this.distance += (this.targetDistance - this.distance) * lerpFactor;
    this.focalCenter.lerp(this.targetFocalCenter, lerpFactor);

    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);
    const cosYaw = Math.cos(this.yaw);
    const sinYaw = Math.sin(this.yaw);

    const camX = this.focalCenter.x + this.distance * cosPitch * sinYaw;
    const camY = this.focalCenter.y + this.distance * sinPitch;
    const camZ = this.focalCenter.z + this.distance * cosPitch * cosYaw;

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(this.focalCenter);
    this.camera.updateMatrixWorld();

    if (this.stageMode === 'track') {
      this.projectAndEmitTrackPins();
    }

    const prevExposure = renderer.toneMappingExposure;
    renderer.toneMappingExposure = this.stageMode === 'conditions' ? 0.98 : 1.05;
    renderer.render(this.scene, this.camera);
    renderer.toneMappingExposure = prevExposure;
  }

  public dispose(): void {
    window.removeEventListener('resize', this.boundOnResize);
    this.setEnabled(false);
    if (this.trackHologramAsset) {
      this.trackHologramAsset.dispose();
      this.trackHologramAsset = null;
    }
  }
}
