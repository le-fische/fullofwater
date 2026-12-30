import { roadLighting } from './road-lighting';
import { FLASH_DURATION, flashPulse } from '../gameplay/headlight-flash';
import { headlampGlow, highBeam, lowBeam } from './headlamp-glow';
import * as THREE from 'three';
import { VehicleCatalogEntry, VehicleRegistry } from '../../common/vehicle-registry';

export interface RemoteWheelVisualState {
  steerRad: [number, number, number, number];
  spinRad: [number, number, number, number];
  compression: [number, number, number, number];
  contactMask: number;
}

export const REMOTE_FLAG_BRAKE_LIGHTS = 1 << 4;
export const REMOTE_FLAG_HEADLIGHTS = 1 << 5;
export const REMOTE_FLAG_FLASH = 1 << 6;
export const REMOTE_FLAG_BURST = 1 << 7;

export const createEmptyRemoteWheelState = (): RemoteWheelVisualState => ({
  steerRad: [0, 0, 0, 0],
  spinRad: [0, 0, 0, 0],
  compression: [0, 0, 0, 0],
  contactMask: 0,
});

const WHEEL_LAYOUT: [number, number, number][] = [
  [-0.852, -0.08, 1.43],
  [0.852, -0.08, 1.43],
  [-0.835, -0.07, -1.08],
  [0.835, -0.07, -1.08],
];

export class RemoteCarRig {
  public readonly root = new class extends THREE.Group {
    override updateMatrixWorld(force?: boolean) {
      // Three normally walks even hidden hierarchies in every render pass.
      if (this.visible) super.updateMatrixWorld(force);
    }
  }();
  public readonly state = createEmptyRemoteWheelState();

  private readonly fallbackGroup = new THREE.Group();
  private readonly wheelGroups: THREE.Group[] = [];
  private readonly steerGroups: THREE.Group[] = [];
  private readonly spinGroups: THREE.Group[] = [];
  private readonly wheelBaseY: number[] = [];
  private catalogEntry: VehicleCatalogEntry;
  private mountedModel: THREE.Object3D | null = null;
  private disposed = false;

  private burstEnd = 0;
  private glow?: THREE.Mesh<THREE.PlaneGeometry,THREE.MeshBasicMaterial>;
  get category() { return this.catalogEntry.category; }
  get flashing() {
    return this.category !== 'f1' && (this.burstEnd > performance.now() ||
      !!(this.state.contactMask & REMOTE_FLAG_FLASH) && !(this.state.contactMask & REMOTE_FLAG_BURST));
  }

  private clearGlow() {
    if (!this.glow) return;
    this.glow.removeFromParent();
    this.glow.geometry.dispose();
    this.glow.material.dispose();
    this.glow=undefined;
  }

  readonly headlightLensMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfef08a,
    emissiveIntensity: 0.15,
    roughness: 0.08,
    metalness: 0.1,
  });
  readonly taillightMaterial = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0xff1e1e,
    emissiveIntensity: 1.4,
    roughness: 0.15,
    metalness: 0.1,
  });
  readonly brakeLightMaterial = new THREE.MeshStandardMaterial({
    color: 0x991b1b,
    emissive: 0xff0000,
    emissiveIntensity: 0.25,
    roughness: 0.12,
    metalness: 0.1,
  });

  private nameplateSprite: THREE.Sprite | null = null;
  private nameplateMaterial: THREE.SpriteMaterial | null = null;
  private nameplateTexture: THREE.CanvasTexture | null = null;
  private identityNumber = '92';
  private identityTag = '';
  private wheelsActive = true;
  private shadowsActive = false;

  constructor(peerId: string, vehicleId = 'porsche_911_rsr_19_992', carNumber?: string, driverTag?: string) {
    this.catalogEntry = VehicleRegistry.getVehicle(vehicleId);
    this.identityNumber = carNumber || peerId.replace(/\D/g, '').slice(0, 2) || '92';
    this.identityTag = driverTag || peerId;
    this.root.name = `WebRTC_Peer_Car_${peerId}`;
    this.root.visible = false;
    this.fallbackGroup.name = 'Peer_Proxy_Fallback';
    this.fallbackGroup.visible = true;
    this.root.add(this.fallbackGroup);
    this.buildFallbackBody();
    this.buildFallbackWheels();
    this.buildDriverNameplate();
  }

  public mountPorscheModel(model: THREE.Object3D): void {
    this.mountVehicleModel(model, 'porsche_911_rsr_19_992');
  }

  public mountVehicleModel(model: THREE.Object3D, vehicleId: string): void {
    if (this.disposed) return;
    this.clearGlow();
    this.mountedModel?.removeFromParent();
    this.catalogEntry = VehicleRegistry.getVehicle(vehicleId);
    model.name = 'Peer_Vehicle_Model';
    model.position.fromArray(this.catalogEntry.modelOffset);
    model.traverse((child) => {
      child.userData.sharedVehicleGeometry = true;
      if (vehicleId === 'porsche_911_rsr_19_992') child.userData.sharedPorscheGeometry = true;
      if (child instanceof THREE.Mesh) {
        child.castShadow = false;
        const name = child.name.toLowerCase();
        const matName = (!Array.isArray(child.material) ? child.material?.name || '' : '').toLowerCase();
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
      }
    });
    this.mountedModel = model;
    this.mountedModel.visible = true;
    this.shadowsActive = false;
    this.root.add(model);
    this.extractVehicleWheels(model);
    this.fallbackGroup.visible = false;
  }

  public setDetail(_high: boolean): void {
    if (!this.mountedModel) return;
    // Never swap back to the blocky red box fallback once the real GLB is mounted.
    this.mountedModel.visible = true;
    this.fallbackGroup.visible = false;
  }

  // Batched cars have no visible rig hierarchy. Keep the original label
  // in world space, including at the near/far transition and driver swaps.
  public updateFieldLabel(scene: THREE.Scene, visible: boolean): void {
    const sprite=this.nameplateSprite;
    if (!sprite) return;
    if (sprite.parent!==scene) scene.add(sprite);
    sprite.visible=visible;
    if (visible) sprite.position.set(0,1.62,0).applyQuaternion(this.root.quaternion).add(this.root.position);
  }

  public setDistanceLod(distSq: number, allowShadow?: boolean): void {
    if (this.mountedModel) {
      this.mountedModel.visible = true;
      this.fallbackGroup.visible = false;
    }
    this.wheelsActive = distSq < 140 ** 2;
    if (this.nameplateSprite) {
      this.nameplateSprite.visible = distSq < 110 ** 2;
    }
    const wantShadow = allowShadow !== undefined ? allowShadow : distSq < 45 ** 2;
    if (this.mountedModel && wantShadow !== this.shadowsActive) {
      this.shadowsActive = wantShadow;
      this.mountedModel.traverse((child) => {
        if (child instanceof THREE.Mesh) child.castShadow = wantShadow;
      });
    }
  }

  public setDriverIdentity(carNumber: string, driverTag: string): void {
    const cleanNum = (carNumber || '80').trim().slice(0, 4);
    const cleanTag = (driverTag || 'RACER').trim().slice(0, 14);
    if (cleanNum === this.identityNumber && cleanTag === this.identityTag) return;
    this.identityNumber = cleanNum;
    this.identityTag = cleanTag;
    this.refreshNameplateTexture();
  }

  public getLightIntensities(): { brake: number; tail: number; headlight: number } {
    return {
      brake: this.brakeLightMaterial.emissiveIntensity,
      tail: this.taillightMaterial.emissiveIntensity,
      headlight: this.headlightLensMaterial.emissiveIntensity,
    };
  }

  public setState(state: RemoteWheelVisualState): void {
    this.state.steerRad = state.steerRad;
    this.state.spinRad = state.spinRad;
    this.state.compression = state.compression;
    // Reconstruct all pulses on the receiver even if the relay skips a dark interval.
    if ((state.contactMask & REMOTE_FLAG_BURST) && !(this.state.contactMask & REMOTE_FLAG_BURST)) {
      this.burstEnd = performance.now() + FLASH_DURATION*1000;
    }
    this.state.contactMask = state.contactMask;
  }

  public update(): void {
    if (this.wheelsActive) {
      for (let i = 0; i < 4; i++) {
        const wheelGroup = this.wheelGroups[i];
        const steerGroup = this.steerGroups[i];
        const spinGroup = this.spinGroups[i];
        const inContact = (this.state.contactMask & (1 << i)) !== 0;
        const compression = inContact ? this.state.compression[i] : 0;
        wheelGroup.position.y = this.wheelBaseY[i] + compression;
        steerGroup.rotation.y = i < 2 ? this.state.steerRad[i] : 0;
        spinGroup.rotation.x = this.state.spinRad[i];
      }
    }

    const isBraking = (this.state.contactMask & REMOTE_FLAG_BRAKE_LIGHTS) !== 0;
    const mask = this.category === 'f1' ? 0 : this.state.contactMask;
    const headlightsOn = !!(mask & REMOTE_FLAG_HEADLIGHTS);
    const remaining = this.burstEnd ? (this.burstEnd-performance.now())/1000 : 0;
    if (remaining<=0) this.burstEnd=0;
    const flashOn = (mask & REMOTE_FLAG_BURST) || remaining>0
      ? this.category !== 'f1' && flashPulse(remaining)
      : !!(mask & REMOTE_FLAG_FLASH);
    if (flashOn || headlightsOn) {
      if (!this.glow) {
        const {geometry,material}=headlampGlow(this.category==='prototype');
        this.glow = new THREE.Mesh(geometry,material);
        this.glow.name='Front lens glow';
        this.root.add(this.glow);
      }
      this.glow.visible=true;
      this.glow.material.color.copy(flashOn ? highBeam : lowBeam);
    } else if (this.glow) this.glow.visible=false;
    this.taillightMaterial.emissiveIntensity = isBraking ? 1.95 : headlightsOn ? 1.6 : 1.1;
    this.brakeLightMaterial.emissiveIntensity = isBraking
      ? 3.8
      : headlightsOn
      ? 0.65
      : 0.22;
    this.headlightLensMaterial.emissiveIntensity = (flashOn ? 6.8 : headlightsOn ? 3.2 : 0.12) * roadLighting.lens;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearGlow();
    this.headlightLensMaterial.dispose();
    this.taillightMaterial.dispose();
    this.brakeLightMaterial.dispose();
    this.nameplateSprite?.removeFromParent();
    if (this.nameplateTexture) {
      this.nameplateTexture.dispose();
      this.nameplateTexture = null;
    }
    if (this.nameplateMaterial) {
      this.nameplateMaterial.dispose();
      this.nameplateMaterial = null;
    }
    this.root.traverse((child) => {
      if (!(child instanceof THREE.Mesh) && !(child instanceof THREE.Sprite)) return;
      if (child instanceof THREE.Mesh && (child.userData.sharedPorscheGeometry || child.userData.sharedVehicleGeometry)) return;
      child.geometry?.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (!material) continue;
        const map = (material as THREE.MeshStandardMaterial).map;
        map?.dispose();
        material.dispose();
      }
    });
    this.root.removeFromParent();
  }

  private buildDriverNameplate(): void {
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 56;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      opacity: 0.92,
    });
    const sprite = new THREE.Sprite(material);
    sprite.name = 'Peer_Driver_Nameplate';
    sprite.position.set(0, 1.62, 0);
    sprite.scale.set(2.15, 0.47, 1);
    this.nameplateSprite = sprite;
    this.nameplateTexture = texture;
    this.nameplateMaterial = material;
    this.root.add(sprite);
    this.refreshNameplateTexture();
  }

  private refreshNameplateTexture(): void {
    if (!this.nameplateTexture || typeof document === 'undefined') return;
    const canvas = this.nameplateTexture.image as HTMLCanvasElement | undefined;
    const ctx = canvas?.getContext?.('2d');
    if (!canvas || !ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Clean ACC-style dark obsidian bar with crisp border and red number stripe
    ctx.fillStyle = 'rgba(9, 10, 14, 0.84)';
    ctx.fillRect(4, 6, w - 8, h - 12);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 6, w - 8, h - 12);

    ctx.fillStyle = '#dc2626';
    ctx.fillRect(4, 6, 56, h - 12);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${this.identityNumber}`, 32, h / 2 + 1);

    ctx.fillStyle = '#f4f4f5';
    ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(this.identityTag.toUpperCase(), 72, h / 2 + 1, w - 86);

    this.nameplateTexture.needsUpdate = true;
  }

  private buildFallbackBody(): void {
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      roughness: 0.22,
      metalness: 0.35,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.5,
      metalness: 0.6,
    });

    const tub = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.36, 4.4), bodyMat);
    tub.position.set(0, 0.18, 0);
    tub.castShadow = true;
    this.fallbackGroup.add(tub);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.48, 1.85), darkMat);
    cabin.position.set(0, 0.62, -0.15);
    this.fallbackGroup.add(cabin);

    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.04, 0.42), darkMat);
    wing.position.set(0, 1.12, -2.05);
    this.fallbackGroup.add(wing);

    const tailStrip = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.05, 0.04), this.taillightMaterial);
    tailStrip.position.set(0, 0.32, -2.21);
    this.fallbackGroup.add(tailStrip);

    const brakePodGeo = new THREE.BoxGeometry(0.32, 0.07, 0.04);
    const brakeLeft = new THREE.Mesh(brakePodGeo, this.brakeLightMaterial);
    brakeLeft.position.set(-0.62, 0.26, -2.21);
    const brakeRight = new THREE.Mesh(brakePodGeo, this.brakeLightMaterial);
    brakeRight.position.set(0.62, 0.26, -2.21);
    this.fallbackGroup.add(brakeLeft, brakeRight);

    const headGeo = new THREE.BoxGeometry(0.28, 0.08, 0.04);
    const headLeft = new THREE.Mesh(headGeo, this.headlightLensMaterial);
    headLeft.position.set(-0.66, 0.28, 2.21);
    const headRight = new THREE.Mesh(headGeo, this.headlightLensMaterial);
    headRight.position.set(0.66, 0.28, 2.21);
    this.fallbackGroup.add(headLeft, headRight);
  }

  private getWheelLayout(): [number, number, number][] {
    if (this.catalogEntry.modelPath === '/assets/cars/porsche_992_rsr/model.glb') {
      return WHEEL_LAYOUT;
    }
    const { wheelbaseM, trackFrontM, trackRearM, frontWeightFraction } = this.catalogEntry.chassis;
    const frontZ = (1.0 - frontWeightFraction) * wheelbaseM;
    const rearZ = -frontWeightFraction * wheelbaseM;
    const frontY = 0.05 - 0.13;
    const rearY = 0.05 - 0.12;
    return [
      [-trackFrontM / 2, frontY, frontZ],
      [trackFrontM / 2, frontY, frontZ],
      [-trackRearM / 2, rearY, rearZ],
      [trackRearM / 2, rearY, rearZ],
    ];
  }

  private buildFallbackWheels(): void {
    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x1c1917,
      roughness: 0.9,
    });
    const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.3, 20);
    tireGeo.rotateZ(Math.PI / 2);

    const layout = this.getWheelLayout();
    for (let i = 0; i < 4; i++) {
      const [x, y, z] = layout[i];
      const wheelGroup = new THREE.Group();
      const steerGroup = new THREE.Group();
      const spinGroup = new THREE.Group();
      wheelGroup.name = `Remote_Wheel_${i}`;
      steerGroup.name = `Remote_Steer_${i}`;
      spinGroup.name = `Remote_Spin_${i}`;
      wheelGroup.position.set(x, y, z);
      steerGroup.add(spinGroup);
      wheelGroup.add(steerGroup);
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      spinGroup.add(tire);
      this.fallbackGroup.add(wheelGroup);
      this.wheelGroups.push(wheelGroup);
      this.steerGroups.push(steerGroup);
      this.spinGroups.push(spinGroup);
      this.wheelBaseY.push(y);
    }
  }

  private extractVehicleWheels(model: THREE.Object3D): void {
    const wheelNodeFL = model.getObjectByName('Wheel_Node_FL');
    const wheelNodeFR = model.getObjectByName('Wheel_Node_FR');
    const wheelNodeRL = model.getObjectByName('Wheel_Node_RL') ?? wheelNodeFL;
    const wheelNodeRR = model.getObjectByName('Wheel_Node_RR') ?? wheelNodeFR;
    if (!wheelNodeFL || !wheelNodeFR || !wheelNodeRL || !wheelNodeRR) return;

    const layout = this.getWheelLayout();
    const sources = [wheelNodeFL, wheelNodeFR, wheelNodeRL, wheelNodeRR];
    const spinNames = [
      'Spin_Node_FL',
      'Spin_Node_FR',
      wheelNodeRL === wheelNodeFL ? 'Spin_Node_FL' : 'Spin_Node_RL',
      wheelNodeRR === wheelNodeFR ? 'Spin_Node_FR' : 'Spin_Node_RR',
    ];

    for (let i = 0; i < 4; i++) {
      const wheelGroup = this.wheelGroups[i];
      const steerGroup = this.steerGroups[i];
      const spinGroup = this.spinGroups[i];
      const [lx, ly, lz] = layout[i];
      wheelGroup.position.set(lx, ly, lz);
      this.wheelBaseY[i] = ly;
      wheelGroup.removeFromParent();
      steerGroup.clear();
      spinGroup.clear();
      steerGroup.add(spinGroup);

      const source = sources[i];
      const caliperContainer = new THREE.Group();
      source.traverse((child) => {
        if (child instanceof THREE.Mesh && child.name.toLowerCase().includes('caliper')) {
          const caliper = child.clone(true);
          caliper.userData.sharedVehicleGeometry = true;
          if (this.catalogEntry.id === 'porsche_911_rsr_19_992') caliper.userData.sharedPorscheGeometry = true;
          caliperContainer.add(caliper);
        }
      });

      const spinNode =
        source.getObjectByName(spinNames[i]) ??
        source.getObjectByName(i % 2 === 1 ? 'Spin_Node_FR' : 'Spin_Node_FL');
      if (spinNode) {
        const spinClone = spinNode.clone(true);
        spinClone.position.set(0, 0, 0);
        spinClone.traverse((child) => {
          child.userData.sharedVehicleGeometry = true;
          if (this.catalogEntry.id === 'porsche_911_rsr_19_992') child.userData.sharedPorscheGeometry = true;
        });
        spinGroup.add(spinClone);
      }

      steerGroup.add(caliperContainer);
      this.root.add(wheelGroup);
    }

    const dynamics = model.getObjectByName('Group_Dynamics');
    if (dynamics) dynamics.visible = false;
  }
}
