import * as THREE from 'three';
import { CockpitRig, CockpitType } from './types';
import { VehicleTelemetry } from '../../../common/types';
import { MicroRadarDisplay } from './micro-radar-display';
import { PorscheRsrSteeringWheel } from './rsr-steering-wheel';

export class GtCockpit implements CockpitRig {
  readonly type: CockpitType = 'gt';
  readonly group = new THREE.Group();
  readonly steeringWheelGroup = new THREE.Group();

  // Driver eye position in chassis space: seated in left racing bucket seat (authentic LHD for Porsche 911 RSR)
  readonly driverEyeOffset = new THREE.Vector3(0.35, 0.70, -0.26);

  // Expansive sim-racing sightlines showing full wheel, rotary dials, dash screen, mirror, and apexes
  readonly verticalFov = 84;

  public dashMaterial!: THREE.MeshStandardMaterial;
  public carbonMaterial!: THREE.MeshPhysicalMaterial;

  private rearViewScreenMesh: THREE.Mesh | null = null;
  private microRadar: MicroRadarDisplay | null = null;
  private rsrWheel!: PorscheRsrSteeringWheel;
  private proceduralTextures: THREE.Texture[] = [];

  constructor(private readonly accentHex = '#ef4444', private readonly badgeText = 'PORSCHE', private readonly isPorsche = true) {
    void this.accentHex;
    // Real GLB provides the authentic enclosed cabin, rollcage, A-pillars, dash, and mirrors.
    // Procedural rig contributes only the live animated steering wheel + telemetry LCD.
    this.initSharedMaterials();
    this.buildSteeringWheel();
    this.group.add(this.steeringWheelGroup);
  }

  private initSharedMaterials(): void {
    const size = 64;
    const bumpData = new Uint8Array(size * size * 4);
    const roughData = new Uint8Array(size * size * 4);
    const normData = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const grain = ((x * 73856093) ^ (y * 19349663)) & 255;
        const bVal = 112 + (grain & 31);
        bumpData[i] = bumpData[i + 1] = bumpData[i + 2] = bVal;
        bumpData[i + 3] = 255;
        const rVal = 228 + (grain & 23);
        roughData[i] = roughData[i + 1] = roughData[i + 2] = rVal;
        roughData[i + 3] = 255;
        const weave = (((x >> 1) + (y >> 1)) & 1) === 0 ? 1 : -1;
        normData[i] = 128 + weave * 22;
        normData[i + 1] = 128 - weave * 22;
        normData[i + 2] = 250;
        normData[i + 3] = 255;
      }
    }
    const bumpMap = new THREE.DataTexture(bumpData, size, size, THREE.RGBAFormat);
    bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.needsUpdate = true;
    const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
    roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.needsUpdate = true;
    const normalMap = new THREE.DataTexture(normData, size, size, THREE.RGBAFormat);
    normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
    normalMap.needsUpdate = true;
    this.proceduralTextures.push(bumpMap, roughnessMap, normalMap);

    this.dashMaterial = new THREE.MeshStandardMaterial({
      color: 0x16181c,
      roughness: 0.94,
      metalness: 0.04,
      bumpMap,
      bumpScale: 0.008,
      roughnessMap,
    });
    this.carbonMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x14171c,
      roughness: 0.34,
      metalness: 0.25,
      clearcoat: 0.38,
      clearcoatRoughness: 0.14,
      normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
    });
  }

  getRearViewScreenMesh(): THREE.Mesh | null {
    return this.rearViewScreenMesh;
  }

  getMicroRadarDisplay(): MicroRadarDisplay | null {
    return this.microRadar;
  }

  /**
   * Builds the authentic Porsche 911 RSR GT/GTE steering wheel assembly.
   */
  private buildSteeringWheel(): void {
    // Wheel assembly located directly in front of the driver in left seat (LHD at X = +0.35), elevated in commanding view
    this.steeringWheelGroup.position.set(0.35, 0.58, 0.04);
    this.steeringWheelGroup.rotation.x = 0.36; // Tilts wheel face toward driver eyes and aims column forward/down into dash

    this.rsrWheel = new PorscheRsrSteeringWheel(this.isPorsche, this.badgeText);
    this.steeringWheelGroup.add(this.rsrWheel.group);
  }

  /**
   * Updates shift lights, 1:1 LCD screen, and rotation with live vehicle telemetry.
   */
  update(telemetry: VehicleTelemetry, steerAngleDeg: number, dt: number): void {
    this.rsrWheel.update(telemetry, steerAngleDeg, dt);
  }

  dispose(): void {
    this.rsrWheel.dispose();
    this.microRadar?.dispose();
    this.dashMaterial?.dispose();
    this.carbonMaterial?.dispose();
    for (const tex of this.proceduralTextures) {
      tex.dispose();
    }
    this.proceduralTextures = [];
  }
}
