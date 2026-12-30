import { createFogBeams } from './fog-beams';
import { roadLighting } from './road-lighting';
import { FLASH_DURATION, flashPulse } from '../gameplay/headlight-flash';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TireCompound } from '../../common/types';
import { RaycastVehicle } from '../physics/raycast-vehicle';
import { CockpitRig } from './cockpit/types';
import { CockpitFactory } from './cockpit/cockpit-factory';
import {
  LiveryTheme,
  PRESET_LIVERIES,
  VehicleModelAdapter,
  getCompatibleLiveryIndices,
  getDefaultLiveryIndexForVehicle,
  isLiveryCompatibleWithVehicle,
} from './livery-system';
import { applyCompoundToWheelRig } from './tyre-visuals';
import { VehicleCatalogEntry, VehicleRegistry } from '../../common/vehicle-registry';
import { cloneVehicleModel, loadVehicleTemplate } from './vehicle-model-cache';
import type { RemoteWheelVisualState } from './remote-car-rig';
import { Rb22VisualController } from '../../vehicles/redbull-rb22/rb22-visuals';
import { RB22_VEHICLE_ID } from '../../vehicles/redbull-rb22/rb22-profile';
import { P963VisualController } from '../../vehicles/porsche-963/p963-visuals';
import { P963_VEHICLE_ID } from '../../vehicles/porsche-963/p963-profile';
import { VehicleLightSignatureRig } from './vehicle-lights';
import { ExhaustFlameKind, ExhaustFlameRig } from './exhaust-flames';
import type { GraphicsQualityPreset } from './graphics-settings';

export class CarMeshRig {
  public rootGroup = new THREE.Group();
  public chassisGroup = new THREE.Group();
  public cockpit!: CockpitRig;
  public contactShadow!: THREE.Mesh;
  private readonly shadowUp=new THREE.Vector3();
  public wheelMeshes: THREE.Group[] = [];

  private steerGroups: THREE.Group[] = [];
  private spinGroups: THREE.Group[] = [];
  private wheelSpinAngles: number[] = [0, 0, 0, 0];
  private visualWheelRestPos: Array<THREE.Vector3 | null> = [null, null, null, null];
  private initialWheelCompression: Array<number | null> = [null, null, null, null];
  private headlightFlashTimer = 0;
  private currentCameraMode: 'cockpit' | 'halo' | 'tcam' | 'chase' = 'cockpit';
  private graphicsPreset: GraphicsQualityPreset = 'high';
  private cockpitHiddenMeshes: THREE.Object3D[] = [];
  private staticWheelMeshes: THREE.Object3D[] = [];
  private numberplateGroup = new THREE.Group();
  private numberplateTextures: THREE.Texture[] = [];
  private importedHeadlightMaterials: Array<{ mat: THREE.MeshStandardMaterial; baseEmissive: number; baseHex: number }> = [];
  private importedRearLightMaterials: Array<{ mat: THREE.MeshStandardMaterial; baseEmissive: number; baseHex: number }> = [];
  private importedRainLightMaterials: Array<{ mat: THREE.MeshStandardMaterial; baseEmissive: number; baseHex: number }> = [];
  private lightSignatures = new VehicleLightSignatureRig();
  private exhaustFlames = new ExhaustFlameRig();
  private measuredRoofTopY = 1.0;
  private modelBoundsChassis = new THREE.Box3();
  private onModelReadyCb?: (info: { roofTopY: number; eyeOffset: THREE.Vector3 }) => void;

  private proxyGroup = new THREE.Group();
  private modelGroup = new THREE.Group();
  private carModelRoot: THREE.Object3D | null = null;

  // Standardized PBR Materials
  private paintMaterial!: THREE.MeshPhysicalMaterial;
  private caliperMaterial!: THREE.MeshStandardMaterial;
  private rimMaterial!: THREE.MeshStandardMaterial;
  private wingEndplateMaterial!: THREE.MeshStandardMaterial;
  private headlightLensMaterial!: THREE.MeshStandardMaterial;
  private taillightMaterial!: THREE.MeshStandardMaterial;
  private brakeLightMaterial!: THREE.MeshStandardMaterial;

  // Working Racing Headlights (single consolidated beam; 0 spots for F1).
  // Kept outside rootGroup so hiding the car body during rear-view mirror renders never
  // toggles NUM_SPOT_LIGHTS (which forces shader/shadow-depth recompilation stalls).
  private headlightsGroup = new THREE.Group();
  private headlightLightGroup = new THREE.Group();
  private fogBeams?: ReturnType<typeof createFogBeams>;
  private mainHeadlightSpot: THREE.SpotLight | null = null;
  private headlightsEnabled = false;
  private proxyWingMesh: THREE.Mesh | null = null;

  // Phase 4.5: Translucent Ghost Invulnerability & Cyan Shield Aura
  private ghostShieldGroup = new THREE.Group();
  private ghostShieldMaterial!: THREE.MeshStandardMaterial;
  private isGhostMode = false;
  private ghostAnimTime = 0;

  private currentLiveryIndex = 0;
  private customLiveryOverride: LiveryTheme | null = null;
  private currentTireCompound: TireCompound = 'slick_medium';
  private activeCarNumber: string = PRESET_LIVERIES[0]?.carNumber || '80';
  private isModelLoaded = false;
  private vehicle: RaycastVehicle;
  private scene: THREE.Scene;
  private catalogEntry: VehicleCatalogEntry;
  private rb22Visuals: Rb22VisualController | null = null;
  private p963Visuals: P963VisualController | null = null;

  constructor(scene: THREE.Scene, vehicle: RaycastVehicle) {
    this.scene = scene;
    this.vehicle = vehicle;
    this.catalogEntry = VehicleRegistry.getVehicle(vehicle.profile.id);
    this.currentTireCompound = vehicle.getSetup().tireCompound;
    this.currentLiveryIndex = getDefaultLiveryIndexForVehicle(
      this.catalogEntry.id,
      this.catalogEntry.class
    );
    this.activeCarNumber = PRESET_LIVERIES[this.currentLiveryIndex]?.carNumber || '1';
    this.rootGroup.add(this.chassisGroup);
    scene.add(this.rootGroup);
    scene.add(this.headlightLightGroup);

    this.chassisGroup.add(this.proxyGroup);
    this.chassisGroup.add(this.modelGroup);
    this.chassisGroup.add(this.headlightsGroup);
    this.chassisGroup.add(this.lightSignatures.group);
    this.chassisGroup.add(this.exhaustFlames.group);
    this.chassisGroup.add(this.numberplateGroup);
    this.chassisGroup.add(this.ghostShieldGroup);

    this.initStandardMaterials();
    this.buildProxyChassis();
    if (typeof window !== 'undefined') {
      // Never flash the blocky procedural proxy box in browser play while the Porsche GLB resolves
      this.proxyGroup.visible = false;
    }
    this.initContactShadow();
    this.initHeadlights();
    this.initGhostShield();
    this.setupCockpit();
    this.buildWheels();
    this.loadGlbModel();
  }

  /**
   * Soft elliptical contact shadow under chassis so car feels visually grounded on any surface.
   */
  private initContactShadow(): void {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    const half = (size - 1) * 0.5;
    for (let y = 0; y < size; y++) {
      const dy = (y - half) / half;
      for (let x = 0; x < size; x++) {
        const dx = (x - half) / half;
        const r2 = dx ** 4 + dy ** 4;
        const falloff = 1-THREE.MathUtils.smoothstep(r2,.28,1.04);
        const alpha = Math.min(255, Math.max(0, Math.round(falloff * 215)));
        const idx = (y * size + x) * 4;
        data[idx] = 8;
        data[idx + 1] = 10;
        data[idx + 2] = 14;
        data[idx + 3] = alpha;
      }
    }
    const shadowTex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    shadowTex.generateMipmaps = true;
    shadowTex.minFilter = THREE.LinearMipmapLinearFilter;
    shadowTex.magFilter = THREE.LinearFilter;
    shadowTex.needsUpdate = true;

    const isF1 = this.catalogEntry.category === 'f1';
    const isPrototype = this.catalogEntry.category === 'prototype';
    const shadowGeo = new THREE.PlaneGeometry(
      isF1 ? 2.5 : isPrototype ? 2.7 : 2.85,
      isF1 ? 6.1 : isPrototype ? 5.9 : 5.7
    );
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.name = 'Car_Ground_Contact_Shadow';
    shadowMesh.position.set(
      0,
      isF1 || isPrototype ? this.catalogEntry.modelOffset[1] + 0.008 : -0.34,
      isPrototype ? 0.12 : 0.14
    );
    shadowMesh.renderOrder = 2;
    this.contactShadow=shadowMesh;
    this.chassisGroup.add(shadowMesh);
  }

  private initStandardMaterials(): void {
    const livery = PRESET_LIVERIES[this.currentLiveryIndex];

    this.paintMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(livery.primaryColor),
      roughness: 0.22,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.055,
      envMapIntensity: 1.8,
    });

    this.caliperMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(livery.caliperColor),
      roughness: 0.35,
      metalness: 0.2,
    });

    this.rimMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(livery.rimColor),
      roughness: 0.30,
      metalness: 0.85,
    });

    this.wingEndplateMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(livery.accentColor),
      roughness: 0.30,
      metalness: 0.40,
    });

    this.headlightLensMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfef08a,
      emissiveIntensity: 0.8,
      roughness: 0.08,
      metalness: 0.1,
    });

    this.taillightMaterial = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0xff1e1e,
      emissiveIntensity: 1.6,
      roughness: 0.15,
      metalness: 0.1,
    });

    this.brakeLightMaterial = new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      emissive: 0xff0000,
      emissiveIntensity: 0.35,
      roughness: 0.12,
      metalness: 0.1,
    });

    // Apply initial livery skin
    VehicleModelAdapter.applyLivery(
      this.proxyGroup,
      livery,
      this.paintMaterial,
      this.caliperMaterial,
      this.rimMaterial,
      this.wingEndplateMaterial,
      undefined,
      this.catalogEntry.wrapBounds
    );
  }

  private initHeadlights(): void {
    this.headlightsGroup.name = 'Car_Headlights_Group';
    // F1 cars do not carry headlights — avoid adding an unused SpotLight to the global shader loop.
    if (this.catalogEntry.category === 'f1') {
      return;
    }
    const isPrototype = this.catalogEntry.category === 'prototype';
    const hlY = isPrototype ? 0.36 : 0.39;
    const hlZ = isPrototype ? 2.2 : 1.85;
    this.fogBeams = createFogBeams(isPrototype);
    this.headlightLightGroup.add(this.fogBeams.mesh);
    // The road receives a single light. Visible scattering is per lamp.
    this.mainHeadlightSpot = new THREE.SpotLight(0xfffbeb, 0, roadLighting.range, roadLighting.angle, 0.74, 0.45);
    this.mainHeadlightSpot.position.set(0.0, hlY, hlZ);
    this.mainHeadlightSpot.target.position.set(0.0, -0.15, 80.0);
    this.headlightLightGroup.add(this.mainHeadlightSpot);
    this.headlightLightGroup.add(this.mainHeadlightSpot.target);
  }

  public setHeadlightsEnabled(enabled: boolean): void {
    this.headlightsEnabled = enabled;
    const isF1 = this.catalogEntry.category === 'f1';
    const pulse = this.isHeadlightFlashOn();
    this.fogBeams?.update(enabled, pulse);
    if (this.mainHeadlightSpot) {
      this.mainHeadlightSpot.distance = roadLighting.range;
      this.mainHeadlightSpot.angle = roadLighting.angle;
      this.mainHeadlightSpot.intensity = pulse ? roadLighting.flashBeam : enabled && !isF1 ? roadLighting.beam : 0;
    }
    this.headlightLensMaterial.emissiveIntensity = (pulse ? 6.8 : enabled && !isF1 ? 3.5 : .8) * roadLighting.lens;
  }

  public getHeadlightsEnabled(): boolean {
    return this.headlightsEnabled;
  }

  public triggerHeadlightFlash(): boolean {
    if (this.catalogEntry.category === 'f1' || this.headlightFlashTimer > 0) return false;
    this.headlightFlashTimer = FLASH_DURATION;
    return true;
  }

  public get flashing() { return this.headlightFlashTimer > 0; }

  public isHeadlightFlashOn(): boolean {
    return flashPulse(this.headlightFlashTimer);
  }

  public setOnModelReady(cb: (info: { roofTopY: number; eyeOffset: THREE.Vector3 }) => void): void {
    this.onModelReadyCb = cb;
    if (this.isModelLoaded) {
      cb({
        roofTopY: this.measuredRoofTopY,
        eyeOffset: this.cockpit.driverEyeOffset,
      });
    }
  }

  public getRoofTopY(): number {
    return this.measuredRoofTopY;
  }

  public setCameraViewMode(mode: 'cockpit' | 'halo' | 'tcam' | 'chase'): void {
    this.currentCameraMode = mode;
    const isCockpit = mode === 'cockpit';
    const isHalo = mode === 'halo';
    const isF1 = this.catalogEntry.category === 'f1';
    const showLiveWheel = isCockpit || (isHalo && isF1) || (mode === 'tcam' && isF1);
    if (this.cockpit?.group) {
      // Show live animated steering wheel / LCD inside real cabin, F1 Halo, and F1 T-Cam
      this.cockpit.group.visible = showLiveWheel;
    }
    // Hide windshield glass, opaque banners/stickers/nets, headrests, and helmets in cockpit view
    for (const obj of this.cockpitHiddenMeshes) {
      obj.visible = !isCockpit;
    }
    // Always hide the static GLB steering wheel whenever our live animated steering wheel is active
    for (const obj of this.staticWheelMeshes) {
      obj.visible = !showLiveWheel;
    }
    for (let i = 0; i < this.wheelMeshes.length; i++) {
      // Open-wheel F1 cars show their front wheels from cockpit; closed-fender GT3/LMP2/Hypercars enclose all 4 wheels.
      this.wheelMeshes[i].visible = !isCockpit || (isF1 && i < 2);
    }
    this.syncCarShadowCasting();
  }

  public setGraphicsPreset(preset: GraphicsQualityPreset): void {
    this.graphicsPreset = preset;
    this.syncCarShadowCasting();
  }

  private syncCarShadowCasting(): void {
    const enableCarShadows =
      this.graphicsPreset !== 'performance' && this.currentCameraMode !== 'cockpit';
    if (this.carModelRoot) {
      this.carModelRoot.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = enableCarShadows && Boolean(child.userData.allowExteriorShadow);
        }
      });
    }
    for (const wg of this.wheelMeshes) {
      wg.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = enableCarShadows;
        }
      });
    }
    this.proxyGroup.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = enableCarShadows;
      }
    });
  }

  private updateCustomNumberplates(carModel: THREE.Object3D): void {
    while (this.numberplateGroup.children.length > 0) {
      this.numberplateGroup.remove(this.numberplateGroup.children[0]);
    }
    for (const t of this.numberplateTextures) t.dispose();
    this.numberplateTextures = [];

    const livery = this.currentLivery;
    const num = this.activeCarNumber.trim();
    const isCustomOnFactory =
      Boolean(livery.preserveOriginalTextures) &&
      num.length > 0 &&
      num !== livery.carNumber &&
      typeof document !== 'undefined' &&
      !this.modelBoundsChassis.isEmpty() &&
      this.catalogEntry.category !== 'f1';
    if (!isCustomOnFactory) return;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 256, 192);
    ctx.strokeStyle = livery.secondaryColor || '#dc2626';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, 242, 178);
    ctx.fillStyle = '#09090b';
    ctx.font = '900 124px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(num.slice(0, 3), 128, 102);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.numberplateTextures.push(tex);
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
    const geo = new THREE.PlaneGeometry(0.32, 0.24);
    const halfW = Math.max(0.86, (this.modelBoundsChassis.max.x - this.modelBoundsChassis.min.x) * 0.5);
    const doorY = this.modelBoundsChassis.min.y + 0.54;
    const doorZ = this.catalogEntry.category === 'prototype' ? 0.12 : 0.08;
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(s * (halfW - 0.025), doorY, doorZ);
      m.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
      this.numberplateGroup.add(m);
    }
    void carModel;
  }

  private splitCombinedLightMeshByZ(
    mesh: THREE.Mesh,
    invChassis: THREE.Matrix4,
    frontMat: THREE.Material,
    rearMat: THREE.Material,
    midMat: THREE.Material
  ): { hasFront: boolean; hasRear: boolean } {
    const srcGeo = mesh.geometry;
    if (!srcGeo) return { hasFront: false, hasRear: false };
    const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    const pos = geo.getAttribute('position');
    if (!pos || pos.count < 3) {
      geo.dispose();
      return { hasFront: false, hasRear: false };
    }

    const toChassis = new THREE.Matrix4().copy(invChassis).multiply(mesh.matrixWorld);
    const triCount = Math.floor(pos.count / 3);
    const frontTris: number[] = [];
    const rearTris: number[] = [];
    const midTris: number[] = [];
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();

    for (let t = 0; t < triCount; t++) {
      const i0 = t * 3;
      v0.fromBufferAttribute(pos, i0).applyMatrix4(toChassis);
      v1.fromBufferAttribute(pos, i0 + 1).applyMatrix4(toChassis);
      v2.fromBufferAttribute(pos, i0 + 2).applyMatrix4(toChassis);
      const cz = (v0.z + v1.z + v2.z) / 3;
      if (cz >= 0.4) frontTris.push(t);
      else if (cz <= -0.4) rearTris.push(t);
      else midTris.push(t);
    }

    const ordered = [...frontTris, ...rearTris, ...midTris];
    const attrNames = Object.keys(geo.attributes);
    for (const key of attrNames) {
      const attr = geo.getAttribute(key);
      if (!(attr instanceof THREE.BufferAttribute)) continue;
      const itemSize = attr.itemSize;
      const srcArr = attr.array as Float32Array;
      const dstArr = new (srcArr.constructor as new (len: number) => Float32Array)(ordered.length * 3 * itemSize);
      for (let oi = 0; oi < ordered.length; oi++) {
        const srcBase = ordered[oi] * 3 * itemSize;
        const dstBase = oi * 3 * itemSize;
        for (let k = 0; k < 3 * itemSize; k++) {
          dstArr[dstBase + k] = srcArr[srcBase + k];
        }
      }
      geo.setAttribute(key, new THREE.BufferAttribute(dstArr, itemSize, attr.normalized));
    }

    geo.clearGroups();
    let offset = 0;
    if (frontTris.length > 0) {
      geo.addGroup(offset, frontTris.length * 3, 0);
      offset += frontTris.length * 3;
    }
    if (rearTris.length > 0) {
      geo.addGroup(offset, rearTris.length * 3, 1);
      offset += rearTris.length * 3;
    }
    if (midTris.length > 0) {
      geo.addGroup(offset, midTris.length * 3, 2);
    }
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    mesh.geometry = geo;
    mesh.material = [frontMat, rearMat, midMat];
    return { hasFront: frontTris.length > 0, hasRear: rearTris.length > 0 };
  }

  private collectCockpitInteriorRefs(carModel: THREE.Object3D): void {
    this.cockpitHiddenMeshes = [];
    this.staticWheelMeshes = [];
    this.importedHeadlightMaterials = [];
    this.importedRearLightMaterials = [];
    this.importedRainLightMaterials = [];
    const chassisBody = carModel.getObjectByName('Chassis_Body') ?? carModel;
    const clonedMap = new Map<THREE.Material, THREE.Material>();
    const eye = this.cockpit?.driverEyeOffset ?? new THREE.Vector3(...this.catalogEntry.cockpitEyeOffset);

    let seedWheelBox: THREE.Box3 | null = null;
    let faceWheelBox: THREE.Box3 | null = null;
    const box = new THREE.Box3();
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    const candidateForwardMeshes: THREE.Mesh[] = [];
    const staticWheelSet = new Set<THREE.Object3D>();
    const hiddenSet = new Set<THREE.Object3D>();
    const meshBounds = new Map<THREE.Mesh, { box: THREE.Box3; center: THREE.Vector3; size: THREE.Vector3; combo: string }>();

    // Measure full model bounds in chassis space for cameras, light bars & door numberplates
    this.modelGroup.updateMatrixWorld(true);
    this.chassisGroup.updateMatrixWorld(true);
    const invChassis = new THREE.Matrix4().copy(this.chassisGroup.matrixWorld).invert();
    this.modelBoundsChassis.makeEmpty();
    const tmpBox = new THREE.Box3();
    chassisBody.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.geometry) return;
      if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
      if (!child.geometry.boundingBox) return;
      tmpBox.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld).applyMatrix4(invChassis);
      this.modelBoundsChassis.union(tmpBox);
    });
    if (!this.modelBoundsChassis.isEmpty()) {
      this.measuredRoofTopY = this.modelBoundsChassis.max.y;
    }

    const staticWheelSeedRe =
      /static_steering_wheel|steer|steering_?w(h)?eel|volant|steeer_|fanatec|logo_cos|963_clearled|rpmled_|rpm_pit|ledpit|vehicle_revs_|digi_revs|rev_lights|(^|[_.\-\s])sw([_.\-\s]|$)|_sw\b|sw_(decals|handles|buttons|switches|carbon|metal|plastic|texture|qr|chrome)|generic_?s?_lcd|sf25_lcd|gp21_lcd|lcd_mcl39/;
    const staticWheelExcludeRe = /dashboard|dash_panel|cockpit_screen|mirror|chassis_body|carpaint/;
    const structuralSkipRe =
      /chassis_body|carpaint|body|hood|bonnet|fender|nose|mirror|windscreen|windshield|roll|cage|pillar|halo|seat|belt|helmet|dash_panel|dashboard|pedal|floor|wing|splitter|diffuser/;

    chassisBody.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      const childNameLow = (child.name || '').toLowerCase();
      const matNamesLow = mats.map((m) => (m?.name || '').toLowerCase()).join(' ');
      const combo = `${childNameLow} ${matNamesLow}`;

      const isDriverObstruction =
        /helmet|driver_head|driver_color|headrest|int_occlusion|seat|seatbelt|bucket|backrest/.test(combo) &&
        !/chassis|body|carpaint/.test(childNameLow);
      const isStaticWheel =
        staticWheelSeedRe.test(combo) && !staticWheelExcludeRe.test(combo);
      const isCabinGlass =
        /glass|window|windscreen|windshield|canopy|transparente|frostyglass|ext_windows|int_windows|banner|sticker|sunstrip|visor|tint|int_net|net_share|wc_team_windows|lcover/.test(combo) &&
        !/light|lamp|head|tail|brake|emissive|glow|red_glass|display|screen|mirror|dash|chassis|carpaint/.test(combo);
      const isInteriorCenterMirrorCandidate =
        /mirror|retro|espejo|spiegel/.test(combo) &&
        !/chassis|carpaint|body|hood|fender|door|wing/.test(combo);

      if (child.geometry) {
        if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
        if (child.geometry.boundingBox) {
          const mBox = child.geometry.boundingBox.clone().applyMatrix4(child.matrixWorld).applyMatrix4(invChassis);
          const mCenter = mBox.getCenter(new THREE.Vector3());
          const mSize = mBox.getSize(new THREE.Vector3());
          meshBounds.set(child, { box: mBox, center: mCenter, size: mSize, combo });
        }
      }

      if (isStaticWheel) {
        staticWheelSet.add(child);
        this.staticWheelMeshes.push(child);
        const info = meshBounds.get(child);
        if (info && info.size.x > 0.10 && info.size.x < 0.45 && info.size.y > 0.07 && info.size.y < 0.40) {
          seedWheelBox = seedWheelBox ? seedWheelBox.union(info.box) : info.box.clone();
          if (info.size.z <= 0.15) {
            faceWheelBox = faceWheelBox ? faceWheelBox.union(info.box) : info.box.clone();
          }
        }
      } else if (isDriverObstruction || isCabinGlass) {
        hiddenSet.add(child);
        this.cockpitHiddenMeshes.push(child);
        // SC63 GLB exports WindowInsideA_Material opaque (alpha=1, transmission=0), covering the real rear/front Y-lights in Chase view.
        if (this.catalogEntry.id === 'lamborghini_sc63' && isCabinGlass && child.material) {
          const glassMats = (Array.isArray(child.material) ? child.material : [child.material]).map((gm) => {
            if (!(gm instanceof THREE.MeshStandardMaterial)) return gm;
            const gClone = gm.clone();
            gClone.transparent = true;
            gClone.opacity = 0.24;
            gClone.depthWrite = false;
            gClone.roughness = 0.06;
            gClone.metalness = 0.1;
            gClone.needsUpdate = true;
            return gClone;
          });
          child.material = Array.isArray(child.material) ? glassMats : glassMats[0];
        }
      } else if (child.geometry) {
        candidateForwardMeshes.push(child);
      }

      // Clear opaque/dark/masked exterior light cover glass so native sculpted GT3 brake/taillights shine cleanly
      const isOpaqueLightCover =
        (this.catalogEntry.id === 'aston_martin_vantage_gt3_evo' && /lights_glass_inst/.test(combo)) ||
        (this.catalogEntry.id === 'mercedes_amg_gt3_evo' && /lights_glass_inst/.test(combo)) ||
        (this.catalogEntry.id === 'ford_mustang_gt3' && /vidro_farois_tras/.test(combo)) ||
        (this.catalogEntry.id === 'corvette_z06_gt3_r' && /ext_lights_glass_rear/.test(combo));
      if (isOpaqueLightCover && child.material) {
        const coverMats = (Array.isArray(child.material) ? child.material : [child.material]).map((gm) => {
          if (!(gm instanceof THREE.MeshStandardMaterial)) return gm;
          const gClone = gm.clone();
          gClone.color.setHex(0xffffff);
          gClone.transparent = true;
          gClone.opacity = 0.22;
          gClone.depthWrite = false;
          gClone.alphaTest = 0;
          gClone.roughness = 0.08;
          gClone.metalness = 0.05;
          gClone.needsUpdate = true;
          return gClone;
        });
        child.material = Array.isArray(child.material) ? coverMats : coverMats[0];
      }

      if (isInteriorCenterMirrorCandidate && child.geometry) {
        if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
        if (child.geometry.boundingBox) {
          box.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld).applyMatrix4(invChassis);
          box.getCenter(center);
          box.getSize(size);
          // Hide hanging interior center mirrors so they never obstruct the forward windshield in cockpit view
          if (size.length() < 0.48 && Math.abs(center.x) < 0.34 && center.y > eye.y - 0.04 && center.z > eye.z + 0.08) {
            if (!hiddenSet.has(child)) {
              hiddenSet.add(child);
              this.cockpitHiddenMeshes.push(child);
            }
          }
        }
      }

      const nextMats = mats.map((m) => {
        if (!m) return m;
        if (
          m === this.headlightLensMaterial ||
          m === this.taillightMaterial ||
          m === this.brakeLightMaterial
        ) {
          return m;
        }
        const mName = `${childNameLow} ${(m.name || '').toLowerCase()}`;
        const isExcludedLight =
          /disc|caliper|rotor|shift|rpm|steer|963_clearled|hybrid|numberplate|led_pos|lights_pos|int_lights|aux_light|kers_red|cockpit_plastic|glass_front|glass_rear|lights_glass|ext_glass|int_glass|window/.test(
            mName
          );
        const isLightCandidate =
          !isExcludedLight &&
          /front_light|sm_light_front|headlight|emissive_light_front|lighting_grill|whitelight|drl|light_cool_white|lightsblue|body-lights|rear_light|rearlight|taillight|taillamp|rearlamp|tail_light|tail_lamp|brake_light|brakelight|stop_light|stoplight|back_light|backlight|emissive_light_rear|ext_lights_rear|glowing_glass_red|led_?red|red_light|red_lamp|faro_post|luce_post|ext_lights|(^|[_.\-\s])lights($|[_.\-\s])|lighta_material|lcover_red|hglob|hglow\d*|(^|[_.\-\s])glow\d*(\.\d+)?($|[_.\-\s])|lrain|farol_led|farois_tras|brakes?_emissive|endu_lights|lights_emissive/.test(
            mName
          );
        if (!isLightCandidate) return m;

        const mInfo = meshBounds.get(child);
        if (mInfo && mInfo.box.max.z > 0.6 && mInfo.box.min.z < -0.6 && mats.length === 1) {
          // Combined front+rear exterior light mesh (e.g. SC63, V-Series.R, GR010, 9X8, AMG GT3, Corvette): split by chassis Z
          const fClone = m.clone();
          const rClone = m.clone();
          if (fClone instanceof THREE.MeshStandardMaterial) {
            fClone.color.setHex(0xffffff);
            fClone.emissive.setHex(0xeef6ff);
            fClone.emissiveIntensity = Math.max(fClone.emissiveIntensity || 0, 1.2);
            this.importedHeadlightMaterials.push({
              mat: fClone,
              baseEmissive: 1.2,
              baseHex: 0xeef6ff,
            });
          }
          if (rClone instanceof THREE.MeshStandardMaterial) {
            rClone.color.setHex(0xb91c1c);
            rClone.emissive.setHex(0xff1a1a);
            rClone.emissiveMap = null;
            rClone.alphaTest = 0;
            if (rClone.transparent && rClone.opacity < 0.85) {
              rClone.opacity = 1.0;
              rClone.transparent = false;
            }
            rClone.emissiveIntensity = Math.max(rClone.emissiveIntensity || 0, 1.5);
            this.importedRearLightMaterials.push({
              mat: rClone,
              baseEmissive: 1.5,
              baseHex: 0xff1a1a,
            });
          }
          this.splitCombinedLightMeshByZ(child, invChassis, fClone, rClone, m);
          return null as unknown as THREE.Material;
        }

        const isPureFront = mInfo
          ? mInfo.box.min.z > 0.2
          : /front_light|sm_light_front|headlight|emissive_light_front|lighting_grill|whitelight|drl|light_cool_white|lightsblue|body-lights|hglow\d*|farol_led|endu_lights/.test(mName);
        const isPureRear = mInfo
          ? mInfo.box.max.z < -0.2
          : /rear_light|rearlight|taillight|taillamp|rearlamp|tail_light|tail_lamp|brake_light|brakelight|stop_light|stoplight|back_light|backlight|emissive_light_rear|ext_lights_rear|glowing_glass_red|led_?red|red_light|red_lamp|faro_post|luce_post|lcover_red|hglob|(^|[_.\-\s])glow\d*(\.\d+)?($|[_.\-\s])|lrain|farois_tras|brakes?_emissive/.test(mName);

        if (!isPureFront && !isPureRear) return m;

        const isRainBeacon =
          isPureRear &&
          /lrain|(^|[_.\-\s])glow(\.\d+)?($|[_.\-\s])/.test(mName) &&
          Boolean(
            mInfo &&
              ((Math.abs(mInfo.center.x) < 0.14 && mInfo.size.x < 0.28) ||
                (Math.abs(mInfo.center.x) > 0.88 && mInfo.size.x < 0.15))
          );

        const roleKey = isPureFront ? 'F' : isRainBeacon ? 'B' : 'R';
        const cacheKey = `${roleKey}:${m.uuid}`;
        let target = clonedMap.get(m);
        if (!target || target.userData?.lightRole !== cacheKey) {
          const fresh = m.clone();
          fresh.userData = { ...(fresh.userData || {}), lightRole: cacheKey };
          clonedMap.set(m, fresh);
          target = fresh;
          if (fresh instanceof THREE.MeshStandardMaterial) {
            if (isPureFront) {
              fresh.color.setHex(0xffffff);
              fresh.emissive.setHex(0xeef6ff);
              fresh.emissiveIntensity = Math.max(fresh.emissiveIntensity || 0, 1.2);
              this.importedHeadlightMaterials.push({
                mat: fresh,
                baseEmissive: 1.2,
                baseHex: 0xeef6ff,
              });
            } else if (isRainBeacon) {
              fresh.color.setHex(0x991b1b);
              fresh.emissive.setHex(0xff1111);
              fresh.emissiveMap = null;
              fresh.emissiveIntensity = 0.45;
              this.importedRainLightMaterials.push({
                mat: fresh,
                baseEmissive: 0.45,
                baseHex: 0xff1111,
              });
            } else {
              // Ensure full sculpted rear tail/brake lamps respond evenly to crimson braking intensity
              const lum =
                fresh.color.r * 0.299 + fresh.color.g * 0.587 + fresh.color.b * 0.114;
              if (lum > 0.45 && fresh.color.r - fresh.color.g < 0.25) {
                fresh.color.setHex(0xb91c1c);
              }
              fresh.emissive.setHex(0xff1a1a);
              if (fresh.emissiveMap) {
                fresh.emissiveMap = null;
              }
              if (this.catalogEntry.id === 'aston_martin_vantage_gt3_evo' || this.catalogEntry.id === 'mclaren_720s_gt3_evo') {
                fresh.alphaTest = 0;
              }
              if (fresh.transparent && fresh.opacity < 0.85) {
                fresh.opacity = 1.0;
                fresh.transparent = false;
              }
              fresh.emissiveIntensity = Math.max(fresh.emissiveIntensity || 0, 1.5);
              this.importedRearLightMaterials.push({
                mat: fresh,
                baseEmissive: 1.5,
                baseHex: 0xff1a1a,
              });
            }
          }
        }
        return target;
      });
      if (!nextMats.some((x) => x === null)) {
        child.material = Array.isArray(child.material) ? nextMats : nextMats[0];
      }
    });

    // Explicit Alpine A424 driver helmet/visor/collar/torso/arms strip (independent of livery material naming)
    if (this.catalogEntry.id === 'alpine_a424') {
      for (const [mesh] of meshBounds) {
        if (hiddenSet.has(mesh) || staticWheelSet.has(mesh)) continue;
        if (/^object_(15|16|34|35|36)$/i.test(mesh.name || '')) {
          hiddenSet.add(mesh);
          this.cockpitHiddenMeshes.push(mesh);
        }
      }
    }

    // Ensure Lamborghini SC63 interior/chassis shells stay DoubleSide (never back-face culled from inside)
    if (this.catalogEntry.id === 'lamborghini_sc63') {
      for (const [mesh] of meshBounds) {
        const matsArr = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mm of matsArr) {
          if (mm && mm.side !== THREE.DoubleSide) {
            mm.side = THREE.DoubleSide;
            mm.needsUpdate = true;
          }
        }
      }
    }

    // Geometric driver-helmet / head / upper-torso obstruction guard for unnamed GLBs (e.g. Alpine A424)
    const eyeGuardBox = new THREE.Box3(
      new THREE.Vector3(eye.x - 0.14, eye.y - 0.14, eye.z - 0.18),
      new THREE.Vector3(eye.x + 0.14, eye.y + 0.14, eye.z + 0.16)
    );
    for (const [mesh, info] of meshBounds) {
      if (hiddenSet.has(mesh) || staticWheelSet.has(mesh)) continue;
      if (structuralSkipRe.test(info.combo)) continue;
      if (/paint|coloured|carbon|exterior|body|window|glass|light/.test(info.combo)) continue;
      if (
        info.size.x < 0.56 &&
        info.size.y < 0.58 &&
        info.size.z < 0.72 &&
        info.box.intersectsBox(eyeGuardBox) &&
        info.center.z < eye.z + 0.28
      ) {
        hiddenSet.add(mesh);
        this.cockpitHiddenMeshes.push(mesh);
      }
    }

    // Unnamed-wheel fallback detection (e.g. Alpine A424 or future unnamed GLBs)
    if (this.staticWheelMeshes.length === 0) {
      for (const [mesh, info] of meshBounds) {
        if (hiddenSet.has(mesh)) continue;
        if (structuralSkipRe.test(info.combo)) continue;
        if (/glass|window|display|screen|dash/.test(info.combo)) continue;
        const c = info.center;
        const s = info.size;
        if (
          Math.abs(c.x - eye.x) < 0.14 &&
          c.y > eye.y - 0.36 &&
          c.y < eye.y - 0.06 &&
          c.z > eye.z + 0.22 &&
          c.z < eye.z + 0.72 &&
          s.x >= 0.16 &&
          s.x <= 0.38 &&
          s.y >= 0.09 &&
          s.y <= 0.32 &&
          s.z <= 0.25
        ) {
          staticWheelSet.add(mesh);
          this.staticWheelMeshes.push(mesh);
          seedWheelBox = seedWheelBox ? seedWheelBox.union(info.box) : info.box.clone();
          if (s.z <= 0.15) {
            faceWheelBox = faceWheelBox ? faceWheelBox.union(info.box) : info.box.clone();
          }
        }
      }
    }

    // Spatial companion-mesh sweep: strip stray wheel-mounted LEDs, buttons, decals, grips, and LCDs
    if (seedWheelBox) {
      const sweepBox = seedWheelBox.clone().expandByScalar(0.035);
      const seedCenter = seedWheelBox.getCenter(new THREE.Vector3());
      const seedSize = seedWheelBox.getSize(new THREE.Vector3());
      const maxX = Math.max(seedSize.x + 0.08, 0.36);
      const maxY = Math.max(seedSize.y + 0.08, 0.34);
      const maxDeltaZ = Math.max(0.085, Math.min(seedSize.z, 0.16) * 0.55 + 0.025);

      for (const [mesh, info] of meshBounds) {
        if (staticWheelSet.has(mesh) || hiddenSet.has(mesh)) continue;
        if (structuralSkipRe.test(info.combo)) continue;
        const s = info.size;
        const c = info.center;
        if (
          s.x <= maxX &&
          s.y <= maxY &&
          s.z <= 0.24 &&
          Math.max(s.x, s.y, s.z) < 0.42 &&
          sweepBox.containsPoint(c) &&
          Math.abs(c.z - seedCenter.z) <= maxDeltaZ
        ) {
          staticWheelSet.add(mesh);
          this.staticWheelMeshes.push(mesh);
          if (s.x > 0.16 && s.y > 0.09 && s.z <= 0.15) {
            faceWheelBox = faceWheelBox ? faceWheelBox.union(info.box) : info.box.clone();
          }
        }
      }
    }

    // Surgical static-wheel triangle strip for cars whose GLB bakes steering wheel geometry into interior/console meshes (BMW M4 GT3)
    if (this.catalogEntry.id === 'bmw_m4_gt3' && seedWheelBox) {
      const clipBox = seedWheelBox.clone().expandByScalar(0.032);
      // Protect the dashboard LCD/column well ahead of the wheel face
      clipBox.max.z = Math.min(clipBox.max.z, 0.085);
      for (const [mesh, info] of meshBounds) {
        if (staticWheelSet.has(mesh) || hiddenSet.has(mesh)) continue;
        if (/car_chassis|carpaint|paint|glass|window|light|glow|rollcage|seat|mirror|dash_plastic/.test(info.combo)) continue;
        if (!info.box.intersectsBox(clipBox)) continue;
        const stripped = this.splitTrianglesInBox(mesh, clipBox, invChassis);
        if (stripped) {
          staticWheelSet.add(stripped);
          this.staticWheelMeshes.push(stripped);
        }
      }
    }

    // Exclude stripped static-wheel meshes from forward-sightline candidate array
    const filteredForwardCandidates = candidateForwardMeshes.filter((m) => !staticWheelSet.has(m));

    // Forward-sightline raycast safety net: auto-hide any opaque banner/tint/glass blocking the center windshield
    if (filteredForwardCandidates.length > 0 && this.catalogEntry.category !== 'f1') {
      const raycaster = new THREE.Raycaster();
      raycaster.near = 0.08;
      raycaster.far = 1.35;
      const dirs = [
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(0.18, 0.02, 0.98).normalize(),
        new THREE.Vector3(-0.18, 0.02, 0.98).normalize(),
        new THREE.Vector3(0, 0.08, 0.99).normalize(),
        new THREE.Vector3(0, -0.04, 0.99).normalize(),
      ];
      const worldEye = eye.clone().applyMatrix4(this.chassisGroup.matrixWorld);
      const hitSet = new Set<THREE.Object3D>();
      for (const localDir of dirs) {
        const worldDir = localDir.clone().transformDirection(this.chassisGroup.matrixWorld).normalize();
        raycaster.set(worldEye, worldDir);
        const hits = raycaster.intersectObjects(filteredForwardCandidates, false);
        for (const h of hits) {
          const mesh = h.object as THREE.Mesh;
          if (!mesh.geometry) continue;
          const mLow = `${(mesh.name || '').toLowerCase()} ${(Array.isArray(mesh.material) ? mesh.material[0]?.name : mesh.material?.name || '').toLowerCase()}`;
          // Never hide structural body, dash, hood, rollcage, or full-car exterior shells (e.g. Lamborghini SC63)
          if (/dash|hood|bonnet|fender|nose|chassis_body|carpaint|paint|coloured|carbon|body|base_geo|grille|roll|cage|pillar|halo|mirror|splitter|wing|interior/.test(mLow)) {
            continue;
          }
          const hitInfo = meshBounds.get(mesh);
          if (hitInfo && (hitInfo.size.z > 1.75 || hitInfo.size.x > 1.45 || hitInfo.size.y > 0.85)) {
            continue;
          }
          const hLocal = h.point.clone().applyMatrix4(invChassis);
          // Only hide meshes directly across the forward windshield aperture above the dash line
          if (hLocal.z > eye.z + 0.16 && hLocal.z < eye.z + 1.15 && hLocal.y > eye.y - 0.10) {
            if (!hitSet.has(mesh)) {
              hitSet.add(mesh);
              this.cockpitHiddenMeshes.push(mesh);
            }
          }
        }
      }
    }

    // Place & scale the live animated steering wheel 1:1 to match the car's real static steering wheel
    if (this.cockpit?.steeringWheelGroup) {
      const swGroup = this.cockpit.steeringWheelGroup;
      const targetBox = faceWheelBox ?? seedWheelBox;
      swGroup.scale.set(1, 1, 1);

      if (targetBox) {
        let faceObj: THREE.Object3D = swGroup;
        swGroup.traverse((c) => {
          if (c.userData?.isSteeringWheelFace === true) faceObj = c;
        });
        swGroup.updateMatrixWorld(true);
        const invSw = new THREE.Matrix4().copy(swGroup.matrixWorld).invert();
        const ownBox = new THREE.Box3();
        const partBox = new THREE.Box3();
        faceObj.traverse((c) => {
          if (!(c instanceof THREE.Mesh) || !c.geometry) return;
          if (!c.geometry.boundingBox) c.geometry.computeBoundingBox();
          if (!c.geometry.boundingBox) return;
          partBox.copy(c.geometry.boundingBox).applyMatrix4(c.matrixWorld).applyMatrix4(invSw);
          ownBox.union(partBox);
        });
        const ownSize = ownBox.isEmpty() ? new THREE.Vector3(0.28, 0.16, 0.06) : ownBox.getSize(new THREE.Vector3());
        const ownW = ownSize.x;
        const ownH = ownSize.y;

        const targetCenter = targetBox.getCenter(new THREE.Vector3());
        const targetSize = targetBox.getSize(new THREE.Vector3());
        const targetW = THREE.MathUtils.clamp(targetSize.x, 0.24, 0.35);
        const targetH = THREE.MathUtils.clamp(targetSize.y, 0.135, 0.26);
        const scaleX = ownW > 0.05 ? THREE.MathUtils.clamp(targetW / ownW, 0.74, 1.18) : 1.0;
        const rawScaleY = ownH > 0.05 ? targetH / ownH : scaleX;
        const scaleY = THREE.MathUtils.clamp(
          THREE.MathUtils.lerp(scaleX, rawScaleY, 0.45),
          scaleX * 0.88,
          scaleX * 1.15
        );
        swGroup.scale.set(scaleX, scaleY, scaleX);

        const targetZ =
          targetSize.z > 0.13
            ? targetBox.min.z + Math.min(0.05, targetSize.z * 0.35)
            : targetCenter.z;
        const safeZ = THREE.MathUtils.clamp(targetZ, eye.z + 0.20, eye.z + 0.68);
        swGroup.position.set(targetCenter.x, targetCenter.y, safeZ);
      } else {
        const isF1 = this.catalogEntry.category === 'f1';
        swGroup.position.set(
          eye.x,
          eye.y - (isF1 ? 0.13 : 0.16),
          eye.z + (isF1 ? 0.45 : 0.38)
        );
      }
    }

    // Attach sculpted Hypercar / F1 / GT LED light signatures flush to the real loaded GLB bounds
    this.lightSignatures.attachForVehicle(
      this.catalogEntry.id,
      this.catalogEntry.category,
      this.modelBoundsChassis,
      this.importedRearLightMaterials.length > 0,
      this.importedHeadlightMaterials.length > 0
    );
    this.exhaustFlames.attachForVehicle(
      this.catalogEntry.id,
      this.catalogEntry.category,
      this.modelBoundsChassis
    );

    // Seal hollow lower footwell / firewall / A-pillar gaps inside Lamborghini SC63 cockpit view only
    if (this.catalogEntry.id === 'lamborghini_sc63' && this.cockpit?.group) {
      this.buildSc63CockpitSeal(this.cockpit.group);
    }

    // Update optional custom race number door plates on factory cars
    this.updateCustomNumberplates(carModel);
    this.setCameraViewMode(this.currentCameraMode);

    this.onModelReadyCb?.({
      roofTopY: this.measuredRoofTopY,
      eyeOffset: this.cockpit.driverEyeOffset,
    });
  }

  private buildSc63CockpitSeal(cockpitGroup: THREE.Group): void {
    const existing = cockpitGroup.getObjectByName('SC63_Cockpit_Seal');
    if (existing) cockpitGroup.remove(existing);

    const sealGroup = new THREE.Group();
    sealGroup.name = 'SC63_Cockpit_Seal';

    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x101216,
      roughness: 0.82,
      metalness: 0.12,
      side: THREE.DoubleSide,
    });

    const addBox = (
      name: string,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), carbonMat);
      m.name = name;
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = false;
      m.receiveShadow = true;
      sealGroup.add(m);
    };

    // Solid footwell floor & pedal box underside (eliminates seeing track/grass under the car)
    addBox('SC63_Seal_Floor', 0.96, 0.04, 1.32, 0.0, -0.26, 0.78);
    // Vertical front firewall bulkhead closing off the nose cavity strictly ahead of the steering wheel
    addBox('SC63_Seal_Firewall', 0.96, 0.56, 0.05, 0.0, 0.02, 1.26);
    // Upper front cowl tray strictly ahead of the steering wheel & below the windshield bottom edge
    addBox('SC63_Seal_Cowl', 0.96, 0.04, 0.42, 0.0, 0.22, 1.24, 0.08, 0, 0);
    // Left & right lower sill / tub side walls closing lower cabin perimeter
    addBox('SC63_Seal_Sill_L', 0.04, 0.54, 1.08, 0.48, 0.01, 0.68);
    addBox('SC63_Seal_Sill_R', 0.04, 0.54, 1.08, -0.48, 0.01, 0.68);
    // Angled left & right inner A-pillar liners connecting sills to roof arch without narrowing windshield center
    addBox('SC63_Seal_APillar_L', 0.065, 0.56, 0.09, 0.44, 0.44, 0.80, -0.68, 0, 0.14);
    addBox('SC63_Seal_APillar_R', 0.065, 0.56, 0.09, -0.44, 0.44, 0.80, -0.68, 0, -0.14);

    cockpitGroup.add(sealGroup);
  }

  private splitTrianglesInBox(
    mesh: THREE.Mesh,
    clipBoxChassis: THREE.Box3,
    invChassis: THREE.Matrix4
  ): THREE.Mesh | null {
    const srcGeo = mesh.geometry;
    if (!srcGeo || Array.isArray(mesh.material) || !mesh.parent) return null;
    const posAttr = srcGeo.getAttribute('position');
    if (!posAttr || posAttr.count < 3) return null;

    const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo;
    const pos = geo.getAttribute('position');
    const triCount = Math.floor(pos.count / 3);
    const toChassis = new THREE.Matrix4().copy(invChassis).multiply(mesh.matrixWorld);
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const c = new THREE.Vector3();

    const insideTris: number[] = [];
    const keepTris: number[] = [];
    for (let t = 0; t < triCount; t++) {
      const i0 = t * 3;
      v0.fromBufferAttribute(pos, i0).applyMatrix4(toChassis);
      v1.fromBufferAttribute(pos, i0 + 1).applyMatrix4(toChassis);
      v2.fromBufferAttribute(pos, i0 + 2).applyMatrix4(toChassis);
      c.set((v0.x + v1.x + v2.x) / 3, (v0.y + v1.y + v2.y) / 3, (v0.z + v1.z + v2.z) / 3);
      if (clipBoxChassis.containsPoint(c)) {
        insideTris.push(t);
      } else {
        keepTris.push(t);
      }
    }

    if (insideTris.length === 0) {
      if (geo !== srcGeo) geo.dispose();
      return null;
    }
    if (keepTris.length === 0) {
      if (geo !== srcGeo) geo.dispose();
      return mesh;
    }

    const buildSubset = (tris: number[]): THREE.BufferGeometry => {
      const out = new THREE.BufferGeometry();
      for (const key of Object.keys(geo.attributes)) {
        const attr = geo.getAttribute(key);
        if (!(attr instanceof THREE.BufferAttribute)) continue;
        const itemSize = attr.itemSize;
        const srcArr = attr.array as Float32Array;
        const Ctor = srcArr.constructor as new (len: number) => Float32Array;
        const dstArr = new Ctor(tris.length * 3 * itemSize);
        for (let oi = 0; oi < tris.length; oi++) {
          const srcBase = tris[oi] * 3 * itemSize;
          const dstBase = oi * 3 * itemSize;
          for (let k = 0; k < 3 * itemSize; k++) dstArr[dstBase + k] = srcArr[srcBase + k];
        }
        out.setAttribute(key, new THREE.BufferAttribute(dstArr, itemSize, attr.normalized));
      }
      out.computeBoundingBox();
      out.computeBoundingSphere();
      return out;
    };

    const keepGeo = buildSubset(keepTris);
    const stripGeo = buildSubset(insideTris);
    mesh.geometry = keepGeo;
    if (geo !== srcGeo) geo.dispose();

    const stripMesh = new THREE.Mesh(stripGeo, mesh.material);
    stripMesh.name = `${mesh.name}_wheel_strip`;
    stripMesh.position.copy(mesh.position);
    stripMesh.quaternion.copy(mesh.quaternion);
    stripMesh.scale.copy(mesh.scale);
    stripMesh.castShadow = mesh.castShadow;
    stripMesh.receiveShadow = mesh.receiveShadow;
    stripMesh.userData = { ...mesh.userData };
    mesh.parent.add(stripMesh);
    return stripMesh;
  }

  private optimizeCarDrawCalls(carModel: THREE.Object3D): void {
    const protectedMeshes = new Set<THREE.Object3D>([
      ...this.cockpitHiddenMeshes,
      ...this.staticWheelMeshes,
    ]);
    const protectedMaterials = new Set<THREE.Material>([
      ...this.importedHeadlightMaterials.map((x) => x.mat),
      ...this.importedRearLightMaterials.map((x) => x.mat),
      ...this.importedRainLightMaterials.map((x) => x.mat),
    ]);

    const chassisBody = carModel.getObjectByName('Chassis_Body') ?? carModel;
    const countMeshes = (root: THREE.Object3D): number => {
      let c = 0;
      root.traverse((n) => { if (n instanceof THREE.Mesh) c++; });
      return c;
    };
    const beforeChassis = countMeshes(chassisBody);
    this.mergeContainerByMaterial(
      chassisBody,
      protectedMeshes,
      protectedMaterials,
      /^(Group_Dynamics|Wheel_Node_|Spin_Node_)/i
    );
    const afterChassis = countMeshes(chassisBody);

    let beforeWheels = 0;
    let afterWheels = 0;
    for (let i = 0; i < 4; i++) {
      const sg = this.spinGroups[i];
      if (sg) {
        beforeWheels += countMeshes(sg);
        this.mergeContainerByMaterial(sg, protectedMeshes, protectedMaterials, /^(proceduralTire|tyre_compound)/i);
        afterWheels += countMeshes(sg);
      }
      const stg = this.steerGroups[i];
      if (stg) {
        this.mergeContainerByMaterial(stg, protectedMeshes, protectedMaterials, /^Spin_Node_/i, sg);
      }
    }
    if (beforeChassis + beforeWheels > afterChassis + afterWheels) {
      console.log(
        `⚡ [${this.catalogEntry.id}] Merged draw calls: chassis ${beforeChassis}→${afterChassis}, wheels ${beforeWheels}→${afterWheels}`
      );
    }
  }

  private mergeContainerByMaterial(
    container: THREE.Object3D,
    protectedMeshes: Set<THREE.Object3D>,
    protectedMaterials: Set<THREE.Material>,
    stopAtNames?: RegExp,
    skipObject?: THREE.Object3D
  ): void {
    container.updateMatrixWorld(true);
    const containerInv = container.matrixWorld.clone().invert();
    const buckets = new Map<string, { mat: THREE.Material; meshes: THREE.Mesh[]; allowShadow: boolean; castShadow: boolean; receiveShadow: boolean }>();

    const walk = (node: THREE.Object3D) => {
      if (node === skipObject) return;
      if (node !== container && stopAtNames && stopAtNames.test(node.name || '')) return;
      if (node instanceof THREE.Mesh && !protectedMeshes.has(node)) {
        const mat = node.material;
        if (
          !Array.isArray(mat) &&
          mat &&
          !protectedMaterials.has(mat) &&
          node.geometry?.attributes?.position &&
          !node.userData?.skipMerge
        ) {
          const allowShadow = Boolean(node.userData.allowExteriorShadow);
          const key = `${mat.uuid}|${allowShadow ? 1 : 0}|${node.castShadow ? 1 : 0}|${node.receiveShadow ? 1 : 0}`;
          let b = buckets.get(key);
          if (!b) {
            b = { mat, meshes: [], allowShadow, castShadow: node.castShadow, receiveShadow: node.receiveShadow };
            buckets.set(key, b);
          }
          b.meshes.push(node);
        }
      }
      for (const child of [...node.children]) {
        walk(child);
      }
    };
    walk(container);

    for (const bucket of buckets.values()) {
      if (bucket.meshes.length < 2) continue;
      const prepared: THREE.BufferGeometry[] = [];
      const tmpMat = new THREE.Matrix4();
      let attrIntersection: Map<string, { itemSize: number; normalized: boolean }> | null = null;

      for (const m of bucket.meshes) {
        const src = m.geometry;
        const g = src.index ? src.toNonIndexed() : src.clone();
        tmpMat.copy(containerInv).multiply(m.matrixWorld);
        g.applyMatrix4(tmpMat);
        // Ensure normals exist for consistent merging when possible
        if (!g.attributes.normal) {
          g.computeVertexNormals();
        }
        const curAttrs = new Map<string, { itemSize: number; normalized: boolean }>();
        for (const k of Object.keys(g.attributes)) {
          const a = g.attributes[k];
          if (a instanceof THREE.BufferAttribute) {
            curAttrs.set(k, { itemSize: a.itemSize, normalized: a.normalized });
          }
        }
        if (attrIntersection === null) {
          attrIntersection = curAttrs;
        } else {
          for (const [k, meta] of [...attrIntersection.entries()]) {
            const other = curAttrs.get(k);
            if (!other || other.itemSize !== meta.itemSize || other.normalized !== meta.normalized) {
              attrIntersection.delete(k);
            }
          }
        }
        prepared.push(g);
      }

      if (!attrIntersection || !attrIntersection.has('position')) {
        for (const g of prepared) g.dispose();
        continue;
      }
      for (const g of prepared) {
        for (const k of Object.keys(g.attributes)) {
          if (!attrIntersection.has(k)) g.deleteAttribute(k);
        }
      }

      let merged: THREE.BufferGeometry | null = null;
      try {
        merged = mergeGeometries(prepared, false);
      } catch {
        merged = null;
      }
      for (const g of prepared) g.dispose();

      if (!merged) continue;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();

      const mergedMesh = new THREE.Mesh(merged, bucket.mat);
      mergedMesh.name = `merged_${bucket.mat.name || 'part'}`;
      mergedMesh.castShadow = bucket.castShadow;
      mergedMesh.receiveShadow = bucket.receiveShadow;
      mergedMesh.userData.allowExteriorShadow = bucket.allowShadow;
      container.add(mergedMesh);

      for (const orig of bucket.meshes) {
        orig.parent?.remove(orig);
      }
    }
  }

  public toggleHeadlights(): boolean {
    this.setHeadlightsEnabled(!this.headlightsEnabled);
    return this.headlightsEnabled;
  }

  /**
   * Sets the standardized competition livery by index and optional custom car number.
   */
  public setLivery(index: number, customCarNumber?: string): string {
    this.customLiveryOverride = null;
    const normalized = (index + PRESET_LIVERIES.length) % PRESET_LIVERIES.length;
    this.currentLiveryIndex = isLiveryCompatibleWithVehicle(normalized, this.catalogEntry.id, this.catalogEntry.class)
      ? normalized
      : getDefaultLiveryIndexForVehicle(this.catalogEntry.id, this.catalogEntry.class);
    const livery = PRESET_LIVERIES[this.currentLiveryIndex];
    if (customCarNumber !== undefined && customCarNumber.trim().length > 0) {
      this.activeCarNumber = customCarNumber.trim();
    }

    if (this.carModelRoot) {
      VehicleModelAdapter.applyLivery(
        this.carModelRoot,
        livery,
        this.paintMaterial,
        this.caliperMaterial,
        this.rimMaterial,
        this.wingEndplateMaterial,
        this.activeCarNumber,
        this.catalogEntry.wrapBounds
      );
      this.bindRecessedLightMeshes(this.carModelRoot);
      this.collectCockpitInteriorRefs(this.carModelRoot);
    } else {
      VehicleModelAdapter.applyLivery(
        this.proxyGroup,
        livery,
        this.paintMaterial,
        this.caliperMaterial,
        this.rimMaterial,
        this.wingEndplateMaterial,
        this.activeCarNumber,
        this.catalogEntry.wrapBounds
      );
    }

    return `${livery.name} #${this.activeCarNumber}`;
  }

  public setCustomLivery(livery: LiveryTheme | null, customCarNumber?: string): string {
    this.customLiveryOverride = livery;
    if (!livery) {
      return this.setLivery(this.currentLiveryIndex, customCarNumber);
    }
    if (customCarNumber !== undefined && customCarNumber.trim().length > 0) {
      this.activeCarNumber = customCarNumber.trim();
    }
    const target = this.carModelRoot ?? this.proxyGroup;
    VehicleModelAdapter.applyLivery(
      target,
      livery,
      this.paintMaterial,
      this.caliperMaterial,
      this.rimMaterial,
      this.wingEndplateMaterial,
      this.activeCarNumber,
      this.catalogEntry.wrapBounds
    );
    if (this.carModelRoot) {
      this.bindRecessedLightMeshes(this.carModelRoot);
      this.collectCockpitInteriorRefs(this.carModelRoot);
    }
    return `${livery.name} #${this.activeCarNumber}`;
  }

  public setTireCompound(compound: TireCompound): void {
    this.currentTireCompound = compound;
    this.applyCompoundToWheels();
  }

  private applyCompoundToWheels(): void {
    const brandStyle = this.catalogEntry.category === 'prototype' ? 'michelin' : 'pirelli';
    for (let i = 0; i < this.spinGroups.length; i++) {
      const spinGroup = this.spinGroups[i];
      const wheel = this.vehicle.wheels[i];
      if (!spinGroup || !wheel) continue;
      applyCompoundToWheelRig(
        spinGroup,
        this.currentTireCompound,
        i % 2 === 0,
        wheel.radius,
        wheel.width,
        brandStyle
      );
    }
  }

  public setCarNumber(num: string): void {
    this.activeCarNumber = num.trim();
    if (this.customLiveryOverride) {
      this.setCustomLivery(this.customLiveryOverride, this.activeCarNumber);
    } else {
      this.setLivery(this.currentLiveryIndex, this.activeCarNumber);
    }
  }

  /**
   * Cycles to the next vehicle-compatible competition livery.
   */
  public cyclePaintColor(): string {
    const valid = getCompatibleLiveryIndices(this.catalogEntry.id, this.catalogEntry.class);
    const pos = valid.indexOf(this.currentLiveryIndex);
    const nextIdx = pos >= 0 ? valid[(pos + 1) % valid.length] : getDefaultLiveryIndexForVehicle(this.catalogEntry.id, this.catalogEntry.class);
    return this.setLivery(nextIdx);
  }

  public get currentLivery(): LiveryTheme {
    return this.customLiveryOverride ?? PRESET_LIVERIES[this.currentLiveryIndex];
  }

  public get liveryIndex(): number {
    return this.currentLiveryIndex;
  }

  public get isLoaded(): boolean {
    return this.isModelLoaded;
  }

  public getPaintName(): string {
    const livery = this.currentLivery;
    return `${livery.name} #${this.activeCarNumber || livery.carNumber}`;
  }

  private setupCockpit(): void {
    this.cockpit = CockpitFactory.createCockpit(this.catalogEntry.cockpitType, this.catalogEntry.id);
    this.cockpit.driverEyeOffset.fromArray(this.catalogEntry.cockpitEyeOffset);
    this.chassisGroup.add(this.cockpit.group);
  }

  /**
   * Procedural proxy chassis body (displayed instantly on startup until 3D GLTF is ready).
   */
  private buildProxyChassis(): void {
    const bodyMat = this.paintMaterial;

    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.4,
      metalness: 0.8,
    });

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x111111,
      roughness: 0.1,
      transmission: 0.85,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
    });

    // Main lower chassis tub
    const tubGeo = new THREE.BoxGeometry(1.85, 0.35, 4.4);
    const tubMesh = new THREE.Mesh(tubGeo, bodyMat);
    tubMesh.position.set(0, 0.18, 0);
    tubMesh.castShadow = true;
    tubMesh.receiveShadow = true;
    this.proxyGroup.add(tubMesh);

    // Dipped center frunk hood
    const hoodGeo = new THREE.BoxGeometry(1.10, 0.10, 1.55);
    const hoodMesh = new THREE.Mesh(hoodGeo, bodyMat);
    hoodMesh.position.set(0, 0.35, 1.40);
    hoodMesh.rotation.x = -0.14;
    hoodMesh.castShadow = true;
    this.proxyGroup.add(hoodMesh);

    // Left front fender crest
    const leftFenderGeo = new THREE.BoxGeometry(0.38, 0.18, 1.65);
    const leftFender = new THREE.Mesh(leftFenderGeo, bodyMat);
    leftFender.position.set(0.72, 0.45, 1.40);
    leftFender.rotation.x = -0.12;
    leftFender.castShadow = true;
    this.proxyGroup.add(leftFender);

    // Right front fender crest
    const rightFenderGeo = new THREE.BoxGeometry(0.38, 0.18, 1.65);
    const rightFender = new THREE.Mesh(rightFenderGeo, bodyMat);
    rightFender.position.set(-0.72, 0.45, 1.40);
    rightFender.rotation.x = -0.12;
    rightFender.castShadow = true;
    this.proxyGroup.add(rightFender);

    // Front splitter (carbon)
    const splitterGeo = new THREE.BoxGeometry(1.95, 0.04, 0.6);
    const splitterMesh = new THREE.Mesh(splitterGeo, carbonMat);
    splitterMesh.position.set(0, 0.06, 2.2);
    splitterMesh.castShadow = true;
    this.proxyGroup.add(splitterMesh);

    // Roof panel
    const roofGeo = new THREE.BoxGeometry(1.35, 0.03, 1.3);
    const roofMesh = new THREE.Mesh(roofGeo, bodyMat);
    roofMesh.position.set(0, 1.18, -0.35);
    roofMesh.castShadow = true;
    this.proxyGroup.add(roofMesh);

    // Rear engine deck
    const rearDeckGeo = new THREE.BoxGeometry(1.5, 0.18, 1.4);
    const rearDeck = new THREE.Mesh(rearDeckGeo, bodyMat);
    rearDeck.position.set(0, 0.50, -1.3);
    rearDeck.rotation.x = 0.10;
    rearDeck.castShadow = true;
    this.proxyGroup.add(rearDeck);

    // Windshield frame & glass
    const windshieldGeo = new THREE.PlaneGeometry(1.30, 0.85);
    const windshield = new THREE.Mesh(windshieldGeo, glassMat);
    windshield.position.set(0, 0.86, 0.45);
    windshield.rotation.x = -Math.PI / 4.2;
    this.proxyGroup.add(windshield);

    // Rear swan-neck wing (RSR signature) firmly rooted into the engine lid
    const wingGeo = new THREE.BoxGeometry(1.9, 0.04, 0.45);
    const wingMesh = new THREE.Mesh(wingGeo, carbonMat);
    wingMesh.position.set(0, 1.15, -2.05);
    wingMesh.castShadow = true;
    this.proxyWingMesh = wingMesh;
    this.proxyGroup.add(wingMesh);

    // Wing endplates
    const endplateGeo = new THREE.BoxGeometry(0.03, 0.35, 0.5);
    const leftEndplate = new THREE.Mesh(endplateGeo, this.wingEndplateMaterial);
    leftEndplate.position.set(-0.95, 1.15, -2.05);
    this.proxyGroup.add(leftEndplate);

    const rightEndplate = new THREE.Mesh(endplateGeo, this.wingEndplateMaterial);
    rightEndplate.position.set(0.95, 1.15, -2.05);
    this.proxyGroup.add(rightEndplate);

    // Wing upright swan-neck pylons anchored into deck
    const pylonGeo = new THREE.BoxGeometry(0.04, 0.65, 0.15);
    const leftPylon = new THREE.Mesh(pylonGeo, carbonMat);
    leftPylon.position.set(-0.4, 0.82, -1.95);
    this.proxyGroup.add(leftPylon);

    const rightPylon = new THREE.Mesh(pylonGeo, carbonMat);
    rightPylon.position.set(0.4, 0.82, -1.95);
    this.proxyGroup.add(rightPylon);

    // Recessed Proxy Headlight Buckets & Taillight Cavity (strictly below fender line inside proxyGroup)
    const bucketGeo = new THREE.BoxGeometry(0.24, 0.10, 0.18);
    const leftBucket = new THREE.Mesh(bucketGeo, carbonMat);
    leftBucket.position.set(0.72, 0.36, 1.86);
    this.proxyGroup.add(leftBucket);

    const rightBucket = new THREE.Mesh(bucketGeo, carbonMat);
    rightBucket.position.set(-0.72, 0.36, 1.86);
    this.proxyGroup.add(rightBucket);

    const recLensGeo = new THREE.PlaneGeometry(0.20, 0.08);
    const leftRecLens = new THREE.Mesh(recLensGeo, this.headlightLensMaterial);
    leftRecLens.position.set(0.72, 0.36, 1.94);
    leftRecLens.rotation.x = -0.25;
    this.proxyGroup.add(leftRecLens);

    const rightRecLens = new THREE.Mesh(recLensGeo, this.headlightLensMaterial);
    rightRecLens.position.set(-0.72, 0.36, 1.94);
    rightRecLens.rotation.x = -0.25;
    this.proxyGroup.add(rightRecLens);

    const rearCavityGeo = new THREE.BoxGeometry(1.56, 0.08, 0.08);
    const rearCavity = new THREE.Mesh(rearCavityGeo, carbonMat);
    rearCavity.position.set(0, 0.42, -2.14);
    this.proxyGroup.add(rearCavity);

    const rearStripGeo = new THREE.PlaneGeometry(1.48, 0.035);
    const rearStrip = new THREE.Mesh(rearStripGeo, this.taillightMaterial);
    rearStrip.position.set(0, 0.42, -2.175);
    rearStrip.rotation.y = Math.PI;
    this.proxyGroup.add(rearStrip);
  }

  /**
   * Initializes 4 wheel rigs with separate steering and spin hierarchies.
   */
  private buildWheels(): void {
    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x1c1917,
      roughness: 0.9,
    });

    for (let i = 0; i < 4; i++) {
      const w = this.vehicle.wheels[i];
      const wheelGroup = new THREE.Group();
      const steerGroup = new THREE.Group();
      const spinGroup = new THREE.Group();

      steerGroup.add(spinGroup);
      wheelGroup.add(steerGroup);

      // Initial procedural tire cylinder
      const tireGeo = new THREE.CylinderGeometry(w.radius, w.radius, w.width, 24);
      tireGeo.rotateZ(Math.PI / 2);
      const tireMesh = new THREE.Mesh(tireGeo, tireMat);
      tireMesh.name = 'proceduralTire';
      tireMesh.castShadow = true;
      spinGroup.add(tireMesh);

      this.wheelMeshes.push(wheelGroup);
      this.steerGroups.push(steerGroup);
      this.spinGroups.push(spinGroup);
      this.chassisGroup.add(wheelGroup);
    }
    this.applyCompoundToWheels();
  }

  /**
   * Mounts the authentic Porsche 911 GT3 RS GLB model synchronously from the shared cache
   * when preloaded by ShowroomStage, or awaits the shared download otherwise.
   */
  private loadGlbModel(): void {
    if (typeof window === 'undefined') return;

    const vehicleId = this.catalogEntry.id;
    const cachedClone = cloneVehicleModel(vehicleId);
    if (cachedClone) {
      this.applyLoadedVehicleModel(cachedClone);
      return;
    }

    loadVehicleTemplate(vehicleId)
      .then((template) => {
        const carModel = cloneVehicleModel(vehicleId, template);
        if (carModel) this.applyLoadedVehicleModel(carModel);
      })
      .catch((err) => {
        console.warn(`${this.catalogEntry.name} GLB failed to load; falling back to procedural proxy:`, err);
        this.proxyGroup.visible = true;
      });
  }

  private applyLoadedVehicleModel(carModel: THREE.Object3D): void {
    this.carModelRoot = carModel;

    // 1. Sanitize model: strip all civilian license plates, helper dummies, and cameras
    VehicleModelAdapter.sanitizeModel(carModel);

    // 2. Extract authentic 3D wheels from the model and apply active tyre compound viewmodel
    this.extractAndAttachWheels(carModel);
    this.applyCompoundToWheels();

    // 3. Apply standardized competition or custom livery with user car number
    VehicleModelAdapter.applyLivery(
      carModel,
      this.currentLivery,
      this.paintMaterial,
      this.caliperMaterial,
      this.rimMaterial,
      this.wingEndplateMaterial,
      this.activeCarNumber,
      this.catalogEntry.wrapBounds
    );

    // 4. Bind recessed 3D model headlight & brake/taillight emissive meshes directly to dynamic materials
    this.bindRecessedLightMeshes(carModel);

    // 5. Align chassis body with Rapier physics center of mass and wheelbase
    this.modelGroup.scale.set(1.0, 1.0, 1.0);
    this.modelGroup.position.fromArray(this.catalogEntry.modelOffset);
    this.modelGroup.add(carModel);

    // 5b. Record GLB wheel resting positions in chassis space (eliminates Hypercar fender bulge & loose F1 wheels)
    const offset = this.catalogEntry.modelOffset;
    const cornerNames = ['Wheel_Node_FL', 'Wheel_Node_FR', 'Wheel_Node_RL', 'Wheel_Node_RR'];
    for (let i = 0; i < 4; i++) {
      const wn = carModel.getObjectByName(cornerNames[i]);
      if (wn) {
        this.visualWheelRestPos[i] = new THREE.Vector3(
          wn.position.x + offset[0],
          wn.position.y + offset[1],
          wn.position.z + offset[2]
        );
      }
    }

    // 5c. Configure real 3D interior visibility (clear windshield glass + hide static wheel/helmet)
    this.modelGroup.updateMatrixWorld(true);
    this.collectCockpitInteriorRefs(carModel);

    // 5d. Merge static meshes sharing materials per rigid container for locked 120 FPS (e.g. Audi R8: 2247 -> ~25 draw calls)
    this.optimizeCarDrawCalls(carModel);
    this.syncCarShadowCasting();

    // 6. Hide procedural proxy body
    this.proxyGroup.visible = false;
    this.isModelLoaded = true;
    if (this.catalogEntry.id === RB22_VEHICLE_ID) {
      this.rb22Visuals = new Rb22VisualController();
      this.rb22Visuals.attachModel(carModel, this.taillightMaterial);
    } else if (this.catalogEntry.id === P963_VEHICLE_ID) {
      this.p963Visuals = new P963VisualController();
      this.p963Visuals.attachModel(carModel);
    }
    console.log(`✅ ${this.catalogEntry.name} 3D model loaded and mapped into standardized livery system.`);
  }

  /**
   * Connects the recessed headlight projector meshes and rear taillight/brake meshes
   * inside the Porsche 911 3D model directly to our live headlight and brake materials.
   */
  private bindRecessedLightMeshes(carModel: THREE.Object3D): void {
    const livery = this.currentLivery;
    const isYellowHeadlights =
      livery?.decalType === 'rexy' ||
      livery?.id === 'porsche_penske_7' ||
      livery?.id === 'porsche_jdcmiller_85';
    this.headlightLensMaterial.color.set(isYellowHeadlights ? 0xfef08a : 0xffffff);
    this.headlightLensMaterial.emissive.set(isYellowHeadlights ? 0xfbbf24 : 0xe0f2fe);
    this.headlightLensMaterial.emissiveIntensity = this.headlightsEnabled ? 3.5 : 0.8;

    carModel.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const name = child.name.toLowerCase();
      const matName = (child.material?.name || '').toLowerCase();

      if (
        name.includes('headlight_emissive') ||
        name.includes('signal_front_emissive') ||
        matName.includes('headlight_emissive')
      ) {
        child.material = this.headlightLensMaterial;
      } else if (
        name.includes('taillight_strip_emissive') ||
        matName.includes('taillight_emissive')
      ) {
        child.material = this.taillightMaterial;
      } else if (
        name.includes('taillight_brake_emissive') ||
        name.includes('tailgate_brake_emissive') ||
        matName.includes('taillight_brake_emissive')
      ) {
        child.material = this.brakeLightMaterial;
      }
    });
  }

  /**
   * Extracts separated wheel assemblies (caliper, disc, hub, rim, tire) into 4 dynamic rigs.
   */
  private extractAndAttachWheels(carModel: THREE.Object3D): void {
    const wheelNodeFL = carModel.getObjectByName('Wheel_Node_FL');
    const wheelNodeFR = carModel.getObjectByName('Wheel_Node_FR');
    const wheelNodeRL = carModel.getObjectByName('Wheel_Node_RL') ?? wheelNodeFL;
    const wheelNodeRR = carModel.getObjectByName('Wheel_Node_RR') ?? wheelNodeFR;

    if (!wheelNodeFL || !wheelNodeFR || !wheelNodeRL || !wheelNodeRR) {
      console.warn('Could not locate Wheel_Node_FL / Wheel_Node_FR in model.');
      return;
    }

    // FL: Front Left (wheel 0)
    this.buildWheelFromNode(0, wheelNodeFL, 'Spin_Node_FL');
    // FR: Front Right (wheel 1)
    this.buildWheelFromNode(1, wheelNodeFR, 'Spin_Node_FR');
    // RL: Rear Left (wheel 2)
    this.buildWheelFromNode(2, wheelNodeRL, wheelNodeRL === wheelNodeFL ? 'Spin_Node_FL' : 'Spin_Node_RL');
    // RR: Rear Right (wheel 3)
    this.buildWheelFromNode(3, wheelNodeRR, wheelNodeRR === wheelNodeFR ? 'Spin_Node_FR' : 'Spin_Node_RR');

    // Hide static in-chassis wheel nodes from carModel
    const groupDynamics = carModel.getObjectByName('Group_Dynamics');
    if (groupDynamics) {
      groupDynamics.visible = false;
    }
  }

  private buildWheelFromNode(
    wheelIndex: number,
    sourceWheelNode: THREE.Object3D,
    spinNodeName: string
  ): void {
    const steerGroup = this.steerGroups[wheelIndex];
    const spinGroup = this.spinGroups[wheelIndex];

    // Remove placeholder meshes
    const procTire = spinGroup.getObjectByName('proceduralTire');
    if (procTire) spinGroup.remove(procTire);

    // 1. Fixed Brake Caliper Container (steers, does not spin)
    const preserveOriginal = Boolean(this.currentLivery.preserveOriginalTextures);
    const caliperContainer = new THREE.Group();
    sourceWheelNode.traverse((child) => {
      if (child instanceof THREE.Mesh && child.name.toLowerCase().includes('caliper')) {
        const cal = child.clone(true);
        if (!preserveOriginal) {
          cal.material = this.caliperMaterial;
        }
        caliperContainer.add(cal);
      }
    });

    // 2. Spinning Wheel Assembly (rims, tires, ventilated disc, hub)
    const spinContainer = new THREE.Group();
    const spinNode =
      sourceWheelNode.getObjectByName(spinNodeName) ??
      sourceWheelNode.getObjectByName(wheelIndex % 2 === 1 ? 'Spin_Node_FR' : 'Spin_Node_FL');

    if (spinNode) {
      const clonedSpin = spinNode.clone(true);
      clonedSpin.position.set(0, 0, 0);
      this.straightenSpinWheelAxle(clonedSpin);
      clonedSpin.traverse((child) => {
        if (!preserveOriginal && child instanceof THREE.Mesh) {
          const name = child.name.toLowerCase();
          if (name.includes('rim')) {
            child.material = this.rimMaterial;
          }
        }
      });
      spinContainer.add(clonedSpin);
    }

    steerGroup.add(caliperContainer);
    spinGroup.add(spinContainer);
  }

  /**
   * Runtime PCA axle straightening for baked-camber/toe wheels (e.g. RB22 / A526
   * or any residual tilted tire/rim where |sy - sz| > 8 mm). Rotates only the
   * cloned Spin_Node wrapper — never mutates shared template geometries.
   */
  private straightenSpinWheelAxle(clonedSpin: THREE.Object3D): void {
    clonedSpin.updateMatrixWorld(true);
    let targetMesh: THREE.Mesh | null = null;
    let targetScore = -1;
    let targetSy = 0;
    let targetSz = 0;
    const tmpBox = new THREE.Box3();
    const tmpSize = new THREE.Vector3();

    clonedSpin.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const pos = child.geometry.attributes.position;
      if (!pos || pos.count < 16) return;
      child.geometry.computeBoundingBox();
      if (!child.geometry.boundingBox) return;
      tmpBox.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld);
      tmpBox.getSize(tmpSize);
      const maxDia = Math.max(tmpSize.y, tmpSize.z);
      if (maxDia <= 0.35) return;
      const lname = child.name.toLowerCase();
      const isTire = lname.includes('tire') || lname.includes('tyre');
      const isRim = lname.includes('rim') || lname.includes('wheel');
      const score = maxDia + (isTire ? 2.0 : isRim ? 1.0 : 0.0);
      if (score > targetScore) {
        targetScore = score;
        targetMesh = child;
        targetSy = tmpSize.y;
        targetSz = tmpSize.z;
      }
    });

    if (!targetMesh) return;
    const mesh: THREE.Mesh = targetMesh;
    const pos = mesh.geometry.attributes.position;
    const n = pos.count;
    const stride = n > 6000 ? Math.ceil(n / 6000) : 1;
    const v = new THREE.Vector3();
    let count = 0;
    let mx = 0;
    let my = 0;
    let mz = 0;
    for (let i = 0; i < n; i += stride) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      mx += v.x;
      my += v.y;
      mz += v.z;
      count++;
    }
    if (count < 16) return;
    mx /= count;
    my /= count;
    mz /= count;

    let c00 = 0;
    let c01 = 0;
    let c02 = 0;
    let c11 = 0;
    let c12 = 0;
    let c22 = 0;
    for (let i = 0; i < n; i += stride) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const dx = v.x - mx;
      const dy = v.y - my;
      const dz = v.z - mz;
      c00 += dx * dx;
      c01 += dx * dy;
      c02 += dx * dz;
      c11 += dy * dy;
      c12 += dy * dz;
      c22 += dz * dz;
    }

    const inv = 1 / count;
    const axle = this.jacobiSmallestEigenvector3x3(
      c00 * inv,
      c01 * inv,
      c02 * inv,
      c11 * inv,
      c12 * inv,
      c22 * inv
    );
    if (axle.x < 0) axle.negate();

    const angleRad = Math.acos(THREE.MathUtils.clamp(axle.x, -1, 1));
    const minRad = (0.15 * Math.PI) / 180;
    const maxRad = (20.0 * Math.PI) / 180;
    if (angleRad > minRad && angleRad < maxRad) {
      const alignQuat = new THREE.Quaternion().setFromUnitVectors(axle, new THREE.Vector3(1, 0, 0));
      clonedSpin.quaternion.premultiply(alignQuat);
      clonedSpin.updateMatrixWorld(true);
    }

    // ALWAYS radially re-center combined spinning wheel assembly around the X-spin axle (0.0mm runout)
    void targetSy;
    void targetSz;
    const combinedBox = new THREE.Box3();
    clonedSpin.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry) {
        child.geometry.computeBoundingBox();
        if (child.geometry.boundingBox) {
          tmpBox.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld);
          combinedBox.union(tmpBox);
        }
      }
    });
    if (!combinedBox.isEmpty()) {
      const center = new THREE.Vector3();
      combinedBox.getCenter(center);
      clonedSpin.position.y -= center.y;
      clonedSpin.position.z -= center.z;
      clonedSpin.updateMatrixWorld(true);
    }
  }

  private jacobiSmallestEigenvector3x3(
    c00: number,
    c01: number,
    c02: number,
    c11: number,
    c12: number,
    c22: number
  ): THREE.Vector3 {
    const a: number[][] = [
      [c00, c01, c02],
      [c01, c11, c12],
      [c02, c12, c22],
    ];
    const v: number[][] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    for (let iter = 0; iter < 32; iter++) {
      let p = 0;
      let q = 1;
      let maxVal = Math.abs(a[0][1]);
      if (Math.abs(a[0][2]) > maxVal) {
        p = 0;
        q = 2;
        maxVal = Math.abs(a[0][2]);
      }
      if (Math.abs(a[1][2]) > maxVal) {
        p = 1;
        q = 2;
        maxVal = Math.abs(a[1][2]);
      }
      if (maxVal < 1e-12) break;
      const diff = a[q][q] - a[p][p];
      let t: number;
      if (Math.abs(a[p][q]) < Math.abs(diff) * 1e-12) {
        t = a[p][q] / diff;
      } else {
        const phi = diff / (2 * a[p][q]);
        t = 1 / (Math.abs(phi) + Math.sqrt(phi * phi + 1));
        if (phi < 0) t = -t;
      }
      const c = 1 / Math.sqrt(1 + t * t);
      const s = t * c;
      const tau = s / (1 + c);
      const h = t * a[p][q];
      a[p][q] = 0;
      a[q][p] = 0;
      a[p][p] -= h;
      a[q][q] += h;
      for (let r = 0; r < 3; r++) {
        if (r !== p && r !== q) {
          const arp = a[r][p];
          const arq = a[r][q];
          a[r][p] = a[p][r] = arp - s * (arq + tau * arp);
          a[r][q] = a[q][r] = arq + s * (arp - tau * arq);
        }
        const vrp = v[r][p];
        const vrq = v[r][q];
        v[r][p] = vrp - s * (vrq + tau * vrp);
        v[r][q] = vrq + s * (vrp - tau * vrq);
      }
    }
    const evals = [a[0][0], a[1][1], a[2][2]];
    let idx = 0;
    if (evals[1] < evals[idx]) idx = 1;
    if (evals[2] < evals[idx]) idx = 2;
    return new THREE.Vector3(v[0][idx], v[1][idx], v[2][idx]).normalize();
  }

  /**
   * Sync visual meshes and modular cockpit with Rapier physics states every frame.
   */
  private readonly scratchUpAxis = new THREE.Vector3(0, 1, 0);

  update(
    dt: number = 0.016,
    overridePos?: THREE.Vector3,
    overrideQuat?: THREE.Quaternion,
    interpAlpha: number = 1
  ): void {
    const chassisPos = overridePos ?? this.vehicle.chassisBody.translation();
    const chassisRot = overrideQuat ?? this.vehicle.chassisBody.rotation();

    // 1. Strictly align chassis group with interpolated physics rigid body pose
    this.chassisGroup.position.set(chassisPos.x, chassisPos.y, chassisPos.z);
    this.chassisGroup.quaternion.set(chassisRot.x, chassisRot.y, chassisRot.z, chassisRot.w);
    this.headlightLightGroup.position.copy(this.chassisGroup.position);
    this.headlightLightGroup.quaternion.copy(this.chassisGroup.quaternion);

    // Ground the contact patch on the suspension rays instead of assuming
    // every chassis origin is 34 cm above the surface.
    const up=this.shadowUp.set(0,1,0).applyQuaternion(this.chassisGroup.quaternion);
    let height=0, contacts=0;
    for(const wheel of this.vehicle.wheels) if(wheel.isInContact) {
      const [x,y,z]=wheel.contactPointWorld;
      height+=(x-chassisPos.x)*up.x+(y-chassisPos.y)*up.y+(z-chassisPos.z)*up.z;
      contacts++;
    }
    this.contactShadow.visible=contacts>=2 && up.y>.5;
    if(contacts) this.contactShadow.position.y=height/contacts+.035;

    // 2. Update modular cockpit (steering wheel, gloved hands, LCD dash, shift LEDs)
    const telemetry = this.vehicle.getTelemetry();
    const steerDeg = this.vehicle.assists.getSteerAngleDeg();
    this.cockpit.update(telemetry, steerDeg, dt);

    // 2b. Phase 5B Step 5B.4: HDR Rear Taillights & Brake Lights
    // Taillight bar stays >= 1.6 (crosses 0.95 HDR bloom) and <= 2.0 (diffuse balance); brake lights spike to 3.8
    const isBraking = (telemetry.brake ?? 0) > 0.04;
    if (this.taillightMaterial) {
      this.taillightMaterial.emissiveIntensity = isBraking ? 1.95 : 1.6;
    }
    if (this.brakeLightMaterial) {
      this.brakeLightMaterial.emissiveIntensity = isBraking
        ? 3.8
        : this.headlightsEnabled
          ? 0.65
          : 0.25;
    }
    this.rb22Visuals?.update(telemetry, dt);
    this.p963Visuals?.update(telemetry, dt);
    if (this.proxyWingMesh) {
      const wingDeg = this.vehicle.getSetup().rearWingAngleDeg;
      this.proxyWingMesh.rotation.x = -(wingDeg * Math.PI) / 180;
    }

    // Step Phase 4.5 Cyan Ghost Shield Pulse
    if (this.isGhostMode && this.ghostShieldMaterial) {
      this.ghostAnimTime += dt;
      const pulse = 0.5 + 0.5 * Math.sin(this.ghostAnimTime * 8.0);
      this.ghostShieldMaterial.emissiveIntensity = 2.0 + pulse * 3.0;
      this.ghostShieldMaterial.opacity = 0.28 + pulse * 0.22;
    }

    this.headlightFlashTimer = Math.max(0, this.headlightFlashTimer - dt);
    this.setHeadlightsEnabled(this.headlightsEnabled);
    const flashOn = this.isHeadlightFlashOn();
    for (const h of this.importedHeadlightMaterials) {
      if (flashOn) {
        h.mat.emissive.setHex(0xf8fafc);
        h.mat.emissiveIntensity = 7.0 * roadLighting.lens;
      } else {
        h.mat.emissive.setHex(h.baseHex);
        h.mat.emissiveIntensity = (this.headlightsEnabled ? Math.max(h.baseEmissive, 4.2) : 1.15) * roadLighting.lens;
      }
    }
    for (const r of this.importedRearLightMaterials) {
      r.mat.emissive.setHex(r.baseHex);
      r.mat.emissiveIntensity = isBraking ? 7.2 : this.headlightsEnabled ? 2.4 : 1.35;
    }
    const rainShouldFlash = Boolean(telemetry.ersHarvesting) || Boolean(telemetry.pitLimiterActive);
    const rainFlashOn = Math.sin(performance.now() * 0.026) > 0;
    for (const b of this.importedRainLightMaterials) {
      b.mat.emissive.setHex(b.baseHex);
      b.mat.emissiveIntensity = rainShouldFlash
        ? rainFlashOn
          ? 5.6
          : 0.25
        : isBraking
          ? 7.0
          : 0.45;
    }
    this.lightSignatures.update(
      dt,
      isBraking,
      this.headlightsEnabled,
      flashOn,
      Boolean(telemetry.ersHarvesting),
      Boolean(telemetry.pitLimiterActive)
    );

    // (Chassis_Body remains 100% intact for true enclosed 3D interiors — no clipping plane cut.)

    // 3. Update 4 wheels anchored to exact GLB Wheel_Node_* resting arches + live travel delta
    const maxTravel = this.catalogEntry.category === 'f1' ? 0.045 : 0.068;
    for (let i = 0; i < 4; i++) {
      const w = this.vehicle.wheels[i];
      const wheelGroup = this.wheelMeshes[i];
      const steerGroup = this.steerGroups[i];
      const spinGroup = this.spinGroups[i];

      const compression = w.isInContact
        ? THREE.MathUtils.lerp(w.renderPrevCompression, w.suspensionCompression, interpAlpha)
        : 0;
      const restPos = this.visualWheelRestPos[i];
      if (restPos) {
        if (this.initialWheelCompression[i] === null && w.isInContact && compression > 0.005) {
          this.initialWheelCompression[i] = compression;
        }
        const staticSag = this.initialWheelCompression[i] ?? 0.025;
        const deltaY = THREE.MathUtils.clamp(compression - staticSag, -maxTravel, maxTravel);
        wheelGroup.position.set(restPos.x, restPos.y + deltaY, restPos.z);
      } else {
        const hp = w.hardpoint;
        const restLength = i < 2 ? 0.13 : 0.12;
        wheelGroup.position.set(hp[0], hp[1] - restLength + compression, hp[2]);
      }
      wheelGroup.quaternion.identity();

      // Steering angle on front wheels
      if (w.isSteered) {
        steerGroup.quaternion.setFromAxisAngle(
          this.scratchUpAxis,
          w.steerAngleRad
        );
      } else {
        steerGroup.quaternion.identity();
      }

      // Rolling spin angle around local axle
      this.wheelSpinAngles[i] += w.angularVelocity * dt;
      spinGroup.rotation.x = this.wheelSpinAngles[i];
    }
  }

  public getWheelSpinRad(index = 0): number {
    return this.wheelSpinAngles[index] ?? 0;
  }

  public getWheelVisualState(interpAlpha: number = 1): RemoteWheelVisualState {
    const state: RemoteWheelVisualState = {
      steerRad: [0, 0, 0, 0],
      spinRad: [0, 0, 0, 0],
      compression: [0, 0, 0, 0],
      contactMask: 0,
    };
    for (let i = 0; i < 4; i++) {
      const wheel = this.vehicle.wheels[i];
      state.steerRad[i] = wheel.steerAngleRad;
      state.spinRad[i] = this.wheelSpinAngles[i];
      if (wheel.isInContact) {
        state.contactMask |= 1 << i;
        state.compression[i] = THREE.MathUtils.clamp(
          THREE.MathUtils.lerp(wheel.renderPrevCompression, wheel.suspensionCompression, interpAlpha),
          0,
          0.095
        );
      }
    }
    return state;
  }

  /**
   * Initializes Phase 4.5 Cyan Shield Aura Geometry around chassis.
   */
  private initGhostShield(): void {
    this.ghostShieldGroup.name = 'Car_Ghost_Shield_Group';
    this.ghostShieldGroup.visible = false;

    this.ghostShieldMaterial = new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      emissive: 0x22d3ee,
      emissiveIntensity: 3.5,
      transparent: true,
      opacity: 0.35,
      roughness: 0.2,
      metalness: 0.1,
      depthWrite: false,
    });

    const shieldGeo = new THREE.BoxGeometry(2.1, 1.25, 4.65);
    const shieldMesh = new THREE.Mesh(shieldGeo, this.ghostShieldMaterial);
    shieldMesh.position.set(0, 0.6, 0);
    this.ghostShieldGroup.add(shieldMesh);

    // Glowing cyan outline wireframe perimeter
    const edges = new THREE.EdgesGeometry(shieldGeo);
    const wireframeMat = new THREE.LineBasicMaterial({ color: 0x67e8f9, linewidth: 2 });
    const wireframe = new THREE.LineSegments(edges, wireframeMat);
    wireframe.position.set(0, 0.6, 0);
    this.ghostShieldGroup.add(wireframe);
  }

  /**
   * Toggles Phase 4.5 Translucent Non-Colliding Ghost Invulnerability State (40% opacity + cyan shield).
   */
  private ghostRoot?: THREE.Object3D | null;
  private beforeGhost = new Map<THREE.Material,{opacity:number; transparent:boolean}>();

  public setGhostMode(active: boolean): void {
    if (this.isGhostMode===active && this.ghostRoot===this.carModelRoot) return;
    this.ghostRoot=this.carModelRoot;
    this.isGhostMode=active;
    this.ghostShieldGroup.visible=active;
    for (const [material,saved] of this.beforeGhost) {
      Object.assign(material,saved);
      material.needsUpdate=true;
    }
    this.beforeGhost.clear();
    if (!active) return;
    const fade=(m:THREE.Material)=>{
      if (this.beforeGhost.has(m)) return;
      this.beforeGhost.set(m,{opacity:m.opacity,transparent:m.transparent});
      m.transparent=true;
      m.opacity*=.4;
      m.needsUpdate=true;
    };
    if (this.paintMaterial) fade(this.paintMaterial);
    this.carModelRoot?.traverse(child=>{
      if (!(child instanceof THREE.Mesh)) return;
      if (Array.isArray(child.material)) child.material.forEach(fade);
      else if (child.material) fade(child.material);
    });
  }

  public getIsGhostMode(): boolean {
    return this.isGhostMode;
  }

  public triggerExhaustFlame(intensity: number, durationSec: number, kind: ExhaustFlameKind = 'overrun'): void {
    this.exhaustFlames.triggerPulse(intensity, durationSec, kind);
  }

  public updateExhaustFlames(dt: number): void {
    this.exhaustFlames.update(dt);
  }

  public dispose(): void {
    this.lightSignatures.dispose();
    this.exhaustFlames.dispose();
    for (const t of this.numberplateTextures) t.dispose();
    const patch=this.contactShadow;
    patch.geometry.dispose();
    const material=patch.material as THREE.MeshBasicMaterial;
    material.map?.dispose();
    material.dispose();
    this.scene.remove(this.rootGroup);
    this.fogBeams?.dispose();
    this.scene.remove(this.headlightLightGroup);
  }
}
