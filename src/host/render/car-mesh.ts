import * as THREE from 'three';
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

export class CarMeshRig {
  public rootGroup = new THREE.Group();
  public chassisGroup = new THREE.Group();
  public cockpit!: CockpitRig;
  public wheelMeshes: THREE.Group[] = [];

  private steerGroups: THREE.Group[] = [];
  private spinGroups: THREE.Group[] = [];
  private wheelSpinAngles: number[] = [0, 0, 0, 0];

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

  // Working Racing Headlights, Recessed Brake Lights & Aerodynamic Wing Mesh
  private headlightsGroup = new THREE.Group();
  private leftHeadlightSpot!: THREE.SpotLight;
  private rightHeadlightSpot!: THREE.SpotLight;
  private apronFloodSpot!: THREE.SpotLight;
  private leftBrakeLight!: THREE.SpotLight;
  private rightBrakeLight!: THREE.SpotLight;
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

    this.chassisGroup.add(this.proxyGroup);
    this.chassisGroup.add(this.modelGroup);
    this.chassisGroup.add(this.headlightsGroup);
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
        const r2 = dx * dx * 1.15 + dy * dy * 1.05;
        const falloff = Math.exp(-r2 * 2.6) * Math.max(0, 1.0 - r2 * 0.92);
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
    const shadowGeo = new THREE.PlaneGeometry(isF1 ? 1.95 : 2.35, isF1 ? 5.15 : 4.95);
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
    shadowMesh.position.set(0, isF1 ? this.catalogEntry.modelOffset[1] + 0.008 : -0.34, 0.14);
    shadowMesh.renderOrder = 2;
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
    // High-output Endurance Racing LED Matrix Headlight Beams
    // Positioned directly inside the recessed 992 fender housings (X = +-0.76, Y = 0.39, Z = 1.85),
    // with ZERO protruding geometry blocking the cockpit windshield view.
    this.leftHeadlightSpot = new THREE.SpotLight(0xfffbeb, 0, 280, Math.PI / 3.8, 0.65, 0.45);
    this.leftHeadlightSpot.position.set(0.76, 0.39, 1.85);
    this.leftHeadlightSpot.target.position.set(0.32, -0.05, 110.0);
    this.headlightsGroup.add(this.leftHeadlightSpot);
    this.headlightsGroup.add(this.leftHeadlightSpot.target);

    this.rightHeadlightSpot = new THREE.SpotLight(0xfffbeb, 0, 280, Math.PI / 3.8, 0.65, 0.45);
    this.rightHeadlightSpot.position.set(-0.76, 0.39, 1.85);
    this.rightHeadlightSpot.target.position.set(-0.32, -0.05, 110.0);
    this.headlightsGroup.add(this.rightHeadlightSpot);
    this.headlightsGroup.add(this.rightHeadlightSpot.target);

    // Wide Cornering Apron Flood Beam (illuminates apex kerbs and immediate track edges)
    this.apronFloodSpot = new THREE.SpotLight(0xfef9c3, 0, 115, Math.PI / 2.2, 0.85, 0.50);
    this.apronFloodSpot.position.set(0.0, 0.38, 1.90);
    this.apronFloodSpot.target.position.set(0.0, -0.25, 42.0);
    this.headlightsGroup.add(this.apronFloodSpot);
    this.headlightsGroup.add(this.apronFloodSpot.target);

    // Recessed Rear Brake & Taillight Directional SpotLight Beams (cast red light strictly rearward)
    // Positioned at rear taillight buckets (Z = -2.02m) and aimed backward (-Z).
    // Eliminates omnidirectional spill so ZERO red light ever shines forward into the cockpit cabin.
    this.leftBrakeLight = new THREE.SpotLight(0xff1e1e, 0, 16.0, Math.PI / 3.0, 0.78, 1.2);
    this.leftBrakeLight.position.set(0.64, 0.42, -2.02);
    this.leftBrakeLight.target.position.set(0.40, 0.15, -14.0);
    this.headlightsGroup.add(this.leftBrakeLight);
    this.headlightsGroup.add(this.leftBrakeLight.target);

    this.rightBrakeLight = new THREE.SpotLight(0xff1e1e, 0, 16.0, Math.PI / 3.0, 0.78, 1.2);
    this.rightBrakeLight.position.set(-0.64, 0.42, -2.02);
    this.rightBrakeLight.target.position.set(-0.40, 0.15, -14.0);
    this.headlightsGroup.add(this.rightBrakeLight);
    this.headlightsGroup.add(this.rightBrakeLight.target);
  }

  public setHeadlightsEnabled(enabled: boolean): void {
    this.headlightsEnabled = enabled;
    const isF1 = this.catalogEntry.category === 'f1';
    const mainBeamIntensity = enabled && !isF1 ? 24.0 : 0.0;
    const floodIntensity = enabled && !isF1 ? 14.0 : 0.0;
    this.leftHeadlightSpot.intensity = mainBeamIntensity;
    this.rightHeadlightSpot.intensity = mainBeamIntensity;
    this.apronFloodSpot.intensity = floodIntensity;
    this.headlightLensMaterial.emissiveIntensity = enabled && !isF1 ? 3.5 : 0.8;
  }

  public getHeadlightsEnabled(): boolean {
    return this.headlightsEnabled;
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
    }
    return `${livery.name} #${this.activeCarNumber}`;
  }

  public setTireCompound(compound: TireCompound): void {
    this.currentTireCompound = compound;
    this.applyCompoundToWheels();
  }

  private applyCompoundToWheels(): void {
    for (let i = 0; i < this.spinGroups.length; i++) {
      const spinGroup = this.spinGroups[i];
      const wheel = this.vehicle.wheels[i];
      if (!spinGroup || !wheel) continue;
      applyCompoundToWheelRig(
        spinGroup,
        this.currentTireCompound,
        i % 2 === 0,
        wheel.radius,
        wheel.width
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
    // Offset Y -0.305m aligns wheel hubs with Rapier physics contact line; Z +0.230m aligns wheel arches with frontZ (+1.399m) and rearZ (-1.056m)
    this.modelGroup.scale.set(1.0, 1.0, 1.0);
    this.modelGroup.position.fromArray(this.catalogEntry.modelOffset);
    this.modelGroup.add(carModel);

    // 6. Hide procedural proxy body
    this.proxyGroup.visible = false;
    this.isModelLoaded = true;
    if (this.catalogEntry.id === RB22_VEHICLE_ID) {
      this.rb22Visuals = new Rb22VisualController();
      this.rb22Visuals.attachModel(carModel, this.taillightMaterial);
    }
    console.log(`✅ ${this.catalogEntry.name} 3D model loaded and mapped into standardized livery system.`);
  }

  /**
   * Connects the recessed headlight projector meshes and rear taillight/brake meshes
   * inside the Porsche 911 3D model directly to our live headlight and brake materials.
   */
  private bindRecessedLightMeshes(carModel: THREE.Object3D): void {
    const livery = this.currentLivery;
    const isRexy = livery?.decalType === 'rexy';
    this.headlightLensMaterial.color.set(isRexy ? 0xfef08a : 0xffffff);
    this.headlightLensMaterial.emissive.set(isRexy ? 0xfbbf24 : 0xe0f2fe);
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
    const caliperContainer = new THREE.Group();
    sourceWheelNode.traverse((child) => {
      if (child instanceof THREE.Mesh && child.name.toLowerCase().includes('caliper')) {
        const cal = child.clone(true);
        cal.material = this.caliperMaterial;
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
      clonedSpin.traverse((child) => {
        if (child instanceof THREE.Mesh) {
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
    if (this.leftBrakeLight && this.rightBrakeLight) {
      const rearGlow = isBraking ? 2.8 : this.headlightsEnabled ? 0.55 : 0.0;
      this.leftBrakeLight.intensity = rearGlow;
      this.rightBrakeLight.intensity = rearGlow;
    }
    this.rb22Visuals?.update(telemetry, dt);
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

    // 3. Update 4 wheels with physical suspension, steering, and forward rolling spin
    for (let i = 0; i < 4; i++) {
      const w = this.vehicle.wheels[i];
      const wheelGroup = this.wheelMeshes[i];
      const steerGroup = this.steerGroups[i];
      const spinGroup = this.spinGroups[i];

      const hp = w.hardpoint;
      const restLength = i < 2 ? 0.13 : 0.12;
      const compression = w.isInContact
        ? THREE.MathUtils.lerp(w.renderPrevCompression, w.suspensionCompression, interpAlpha)
        : 0;
      wheelGroup.position.set(hp[0], hp[1] - restLength + compression, hp[2]);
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
  public setGhostMode(active: boolean): void {
    this.isGhostMode = active;
    this.ghostShieldGroup.visible = active;
    const targetOpacity = active ? 0.4 : 1.0;

    if (this.paintMaterial) {
      this.paintMaterial.transparent = active;
      this.paintMaterial.opacity = targetOpacity;
      this.paintMaterial.needsUpdate = true;
    }

    if (this.carModelRoot) {
      this.carModelRoot.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material) {
          if (Array.isArray(child.material)) {
            child.material.forEach((m) => {
              m.transparent = active;
              m.opacity = targetOpacity;
            });
          } else {
            child.material.transparent = active;
            child.material.opacity = targetOpacity;
          }
        }
      });
    }
  }

  public getIsGhostMode(): boolean {
    return this.isGhostMode;
  }

  public dispose(): void {
    this.scene.remove(this.rootGroup);
  }
}
