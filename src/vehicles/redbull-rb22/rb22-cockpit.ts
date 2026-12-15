import * as THREE from 'three';
import type { CockpitRig, CockpitType } from '../../host/render/cockpit/types';
import type { VehicleTelemetry } from '../../common/types';
import { RB22_CAMERA_OFFSETS } from './rb22-profile';

/**
 * Dedicated 2026 Oracle Red Bull RB22 F1 Cockpit Rig.
 * Renders the animated Red Bull F1 butterfly carbon steering wheel, 10,500–14,800 RPM shift LEDs,
 * X-Mode/Boost/Harvest status LEDs, and live OLED telemetry screen directly inside the real RB22 GLB tub.
 */
export class Rb22Cockpit implements CockpitRig {
  readonly type: CockpitType = 'f1';
  readonly group = new THREE.Group();
  readonly steeringWheelGroup = new THREE.Group();

  readonly driverEyeOffset = new THREE.Vector3(...RB22_CAMERA_OFFSETS.cockpitEye);
  readonly verticalFov = 80;

  private wheelMesh = new THREE.Group();
  private dashCanvas: HTMLCanvasElement | null = null;
  private dashCtx: CanvasRenderingContext2D | null = null;
  private dashTexture: THREE.CanvasTexture | null = null;
  private ledMaterials: THREE.MeshBasicMaterial[] = [];
  private leftStatusLedMat!: THREE.MeshBasicMaterial;
  private rightStatusLedMat!: THREE.MeshBasicMaterial;

  private lastRenderKey = '';

  constructor() {
    this.buildSteeringWheel();
    this.group.add(this.steeringWheelGroup);
  }

  getRearViewScreenMesh(): THREE.Mesh | null {
    return null;
  }

  private buildSteeringWheel(): void {
    const [wx, wy, wz] = RB22_CAMERA_OFFSETS.steeringWheelPos;
    this.steeringWheelGroup.position.set(wx, wy, wz);
    this.steeringWheelGroup.rotation.x = 0.26;
    this.steeringWheelGroup.add(this.wheelMesh);

    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.34,
      metalness: 0.45,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x27272a,
      roughness: 0.88,
      metalness: 0.08,
    });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.25 });
    const yellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.25 });
    const blueMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35, metalness: 0.25 });

    // Butterfly carbon faceplate
    const mainPlate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.145, 0.018), carbonMat);
    this.wheelMesh.add(mainPlate);

    const upperBridge = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.032, 0.02), carbonMat);
    upperBridge.position.set(0, 0.078, 0);
    this.wheelMesh.add(upperBridge);

    // Ergonomic sculpted grips
    const gripGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.155, 14);
    const leftGrip = new THREE.Mesh(gripGeo, gripMat);
    leftGrip.position.set(0.125, -0.005, -0.004);
    leftGrip.rotation.z = -0.08;
    const rightGrip = new THREE.Mesh(gripGeo, gripMat);
    rightGrip.position.set(-0.125, -0.005, -0.004);
    rightGrip.rotation.z = 0.08;
    this.wheelMesh.add(leftGrip, rightGrip);

    // Carbon shift paddles behind wheel
    const paddleGeo = new THREE.BoxGeometry(0.068, 0.026, 0.006);
    const leftPaddle = new THREE.Mesh(paddleGeo, carbonMat);
    leftPaddle.position.set(0.075, 0.015, 0.022);
    const rightPaddle = new THREE.Mesh(paddleGeo, carbonMat);
    rightPaddle.position.set(-0.075, 0.015, 0.022);
    this.wheelMesh.add(leftPaddle, rightPaddle);

    // Rotary encoders (DIFF / SOC / BBAL)
    const dialGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.012, 12);
    dialGeo.rotateX(Math.PI / 2);
    const dialL = new THREE.Mesh(dialGeo, blueMat);
    dialL.position.set(0.068, -0.045, -0.012);
    const dialM = new THREE.Mesh(dialGeo, yellowMat);
    dialM.position.set(0, -0.052, -0.012);
    const dialR = new THREE.Mesh(dialGeo, redMat);
    dialR.position.set(-0.068, -0.045, -0.012);
    this.wheelMesh.add(dialL, dialM, dialR);

    // 15 Shift LEDs across top eyebrow (10,500 -> 14,800 RPM)
    const ledGeo = new THREE.CylinderGeometry(0.0033, 0.0033, 0.005, 12);
    ledGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 15; i++) {
      const frac = (7 - i) / 7;
      const mat = new THREE.MeshBasicMaterial({ color: 0x18181b });
      const led = new THREE.Mesh(ledGeo, mat);
      led.position.set(frac * 0.056, 0.078, -0.013);
      this.wheelMesh.add(led);
      this.ledMaterials.push(mat);
    }

    // Left (X-Mode Active Aero) & Right (Boost / Harvest) status LEDs
    const statusGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.005, 12);
    statusGeo.rotateX(Math.PI / 2);
    this.leftStatusLedMat = new THREE.MeshBasicMaterial({ color: 0x18181b });
    const leftStatus = new THREE.Mesh(statusGeo, this.leftStatusLedMat);
    leftStatus.position.set(0.088, 0.048, -0.013);

    this.rightStatusLedMat = new THREE.MeshBasicMaterial({ color: 0x18181b });
    const rightStatus = new THREE.Mesh(statusGeo, this.rightStatusLedMat);
    rightStatus.position.set(-0.088, 0.048, -0.013);
    this.wheelMesh.add(leftStatus, rightStatus);

    // OLED Telemetry Screen (guarded for headless Node test execution)
    if (typeof document !== 'undefined') {
      this.dashCanvas = document.createElement('canvas');
      this.dashCanvas.width = 512;
      this.dashCanvas.height = 340;
      this.dashCtx = this.dashCanvas.getContext('2d');
      this.dashTexture = new THREE.CanvasTexture(this.dashCanvas);
      const screenMat = new THREE.MeshBasicMaterial({ map: this.dashTexture });
      const screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.126, 0.084), screenMat);
      screenMesh.position.set(0, 0.012, -0.011);
      screenMesh.rotation.y = Math.PI;
      this.wheelMesh.add(screenMesh);
      this.renderOled({
        speedKmh: 0,
        gear: 0,
        rpm: 4200,
        socPct: 100,
        deployKw: 0,
        harvestKw: 0,
        aeroMode: 'corner',
        ersMode: 'balanced',
        boostActive: false,
      });
    }
  }

  private renderOled(state: {
    speedKmh: number;
    gear: number;
    rpm: number;
    socPct: number;
    deployKw: number;
    harvestKw: number;
    aeroMode: 'corner' | 'straightline';
    ersMode: 'harvest' | 'balanced' | 'attack';
    boostActive: boolean;
  }): void {
    const ctx = this.dashCtx;
    const canvas = this.dashCanvas;
    if (!ctx || !canvas || !this.dashTexture) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, w, h);

    // Top status strip: X-MODE / Z-MODE left, OVERTAKE/ERS right
    ctx.fillStyle = state.aeroMode === 'straightline' ? '#10b981' : '#1e293b';
    ctx.fillRect(16, 14, 154, 42);
    ctx.fillStyle = state.aeroMode === 'straightline' ? '#042f2e' : '#94a3b8';
    ctx.font = 'bold 26px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(state.aeroMode === 'straightline' ? 'X-MODE' : 'Z-MODE', 93, 36);

    const rightTag = state.boostActive
      ? 'OVERTAKE'
      : state.ersMode === 'attack'
        ? 'ERS ATK'
        : state.ersMode === 'harvest'
          ? 'ERS HRV'
          : 'ERS BAL';
    ctx.fillStyle = state.boostActive ? '#ec4899' : state.ersMode === 'attack' ? '#eab308' : '#1e293b';
    ctx.fillRect(w - 170, 14, 154, 42);
    ctx.fillStyle = state.boostActive || state.ersMode === 'attack' ? '#09090b' : '#e2e8f0';
    ctx.fillText(rightTag, w - 93, 36);

    // Center Gear Box
    ctx.fillStyle = '#18181b';
    ctx.fillRect(w / 2 - 58, 72, 116, 150);
    ctx.strokeStyle = state.boostActive ? '#ec4899' : '#dc2626';
    ctx.lineWidth = 4;
    ctx.strokeRect(w / 2 - 58, 72, 116, 150);

    const gText = state.gear === 0 ? 'N' : state.gear === -1 ? 'R' : String(state.gear);
    ctx.fillStyle = state.gear === 0 ? '#22c55e' : state.gear === -1 ? '#ef4444' : '#ffffff';
    ctx.font = 'bold 116px monospace';
    ctx.fillText(gText, w / 2, 152);

    // Speed Left, RPM Right
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 64px monospace';
    ctx.fillText(String(state.speedKmh), 20, 140);
    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 22px monospace';
    ctx.fillText('KM/H', 24, 188);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 50px monospace';
    ctx.fillText(String(state.rpm), w - 20, 140);
    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 22px monospace';
    ctx.fillText('RPM', w - 24, 188);

    // Bottom Battery SoC bar & Deploy / Harvest kW
    ctx.fillStyle = '#18181b';
    ctx.fillRect(16, 250, w - 32, 34);
    const barFrac = Math.max(0, Math.min(1, state.socPct / 100));
    ctx.fillStyle = state.socPct > 25 ? '#22c55e' : '#ef4444';
    ctx.fillRect(20, 254, Math.round((w - 40) * barFrac), 26);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 26px monospace';
    ctx.fillText(`SOC ${state.socPct}%`, 22, 312);

    ctx.textAlign = 'right';
    if (state.deployKw > 1) {
      ctx.fillStyle = state.boostActive ? '#f472b6' : '#38bdf8';
      ctx.fillText(`+${state.deployKw} kW`, w - 22, 312);
    } else if (state.harvestKw > 1) {
      ctx.fillStyle = '#facc15';
      ctx.fillText(`-${state.harvestKw} kW`, w - 22, 312);
    } else {
      ctx.fillStyle = '#64748b';
      ctx.fillText('0 kW', w - 22, 312);
    }

    this.dashTexture.needsUpdate = true;
  }

  public getLitShiftLedCount(): number {
    let count = 0;
    for (const mat of this.ledMaterials) {
      if (mat.color.getHex() !== 0x18181b) count++;
    }
    return count;
  }

  update(telemetry: VehicleTelemetry, steerAngleDeg: number, _dt: number): void {
    const steerRad = steerAngleDeg * (Math.PI / 180);
    this.wheelMesh.rotation.z = -steerRad * 3.1;

    // 2026 F1 Shift LEDs: 10,500 RPM -> 14,800 RPM
    const rpm = telemetry.rpm;
    for (let i = 0; i < 15; i++) {
      const col = i < 5 ? 0x22c55e : i < 10 ? 0xef4444 : 0x3b82f6;
      const th = 10500 + i * ((14800 - 10500) / 14);
      this.ledMaterials[i].color.setHex(rpm >= th ? col : 0x18181b);
    }

    const isStraightline = telemetry.activeAeroMode === 'straightline';
    this.leftStatusLedMat.color.setHex(isStraightline ? 0x10b981 : 0x18181b);
    this.rightStatusLedMat.color.setHex(
      telemetry.ersBoostActive ? 0xec4899 : telemetry.ersHarvesting ? 0xfacc15 : 0x18181b
    );

    const speedKmh = Math.round(Math.abs(telemetry.speedKmh));
    const rpmRounded = Math.round(telemetry.rpm / 50) * 50;
    const socPct = Math.round((telemetry.ersBatterySoc ?? 1) * 100);
    const deployKw = Math.round(telemetry.ersDeployKw ?? 0);
    const harvestKw = Math.round(telemetry.ersHarvestKw ?? 0);
    const aeroMode = telemetry.activeAeroMode ?? 'corner';
    const ersMode = telemetry.ersMode ?? 'balanced';
    const boostActive = Boolean(telemetry.ersBoostActive);

    const key = `${telemetry.gear}|${speedKmh}|${rpmRounded}|${socPct}|${deployKw}|${harvestKw}|${aeroMode}|${ersMode}|${boostActive}`;
    if (key !== this.lastRenderKey) {
      this.lastRenderKey = key;
      this.renderOled({
        speedKmh,
        gear: telemetry.gear,
        rpm: rpmRounded,
        socPct,
        deployKw,
        harvestKw,
        aeroMode,
        ersMode,
        boostActive,
      });
    }
  }

  dispose(): void {
    this.dashTexture?.dispose();
  }
}
