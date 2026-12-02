import * as THREE from 'three';
import { VehicleCatalogEntry, VehicleRegistry } from '../../common/vehicle-registry';

export interface RemoteWheelVisualState {
  steerRad: [number, number, number, number];
  spinRad: [number, number, number, number];
  compression: [number, number, number, number];
  contactMask: number;
}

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
  public readonly root = new THREE.Group();
  public readonly state = createEmptyRemoteWheelState();

  private readonly fallbackGroup = new THREE.Group();
  private readonly wheelGroups: THREE.Group[] = [];
  private readonly steerGroups: THREE.Group[] = [];
  private readonly spinGroups: THREE.Group[] = [];
  private readonly wheelBaseY: number[] = [];
  private catalogEntry: VehicleCatalogEntry;
  private mountedModel: THREE.Object3D | null = null;
  private disposed = false;

  constructor(peerId: string, vehicleId = 'porsche_911_rsr_19_992') {
    this.catalogEntry = VehicleRegistry.getVehicle(vehicleId);
    this.root.name = `WebRTC_Peer_Car_${peerId}`;
    this.root.visible = false;
    this.fallbackGroup.name = 'Peer_Proxy_Fallback';
    this.fallbackGroup.visible = true;
    this.root.add(this.fallbackGroup);
    this.buildFallbackBody();
    this.buildFallbackWheels();
  }

  public mountPorscheModel(model: THREE.Object3D): void {
    this.mountVehicleModel(model, 'porsche_911_rsr_19_992');
  }

  public mountVehicleModel(model: THREE.Object3D, vehicleId: string): void {
    if (this.disposed) return;
    this.mountedModel?.removeFromParent();
    this.catalogEntry = VehicleRegistry.getVehicle(vehicleId);
    model.name = 'Peer_Vehicle_Model';
    model.position.fromArray(this.catalogEntry.modelOffset);
    model.traverse((child) => {
      child.userData.sharedVehicleGeometry = true;
      if (vehicleId === 'porsche_911_rsr_19_992') child.userData.sharedPorscheGeometry = true;
    });
    this.mountedModel = model;
    this.root.add(model);
    this.extractVehicleWheels(model);
    this.fallbackGroup.visible = false;
  }

  public setState(state: RemoteWheelVisualState): void {
    this.state.steerRad = state.steerRad;
    this.state.spinRad = state.spinRad;
    this.state.compression = state.compression;
    this.state.contactMask = state.contactMask;
  }

  public update(): void {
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

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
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
