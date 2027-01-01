import * as THREE from 'three';
import type { VehicleTelemetry } from '../../../common/types';
import { convertSpeed, getUnitSystem, speedUnitLabel } from '../../../common/units';

function createCarbonWeaveTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#111215';
  ctx.fillRect(0, 0, size, size);
  const step = 16;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const diag = ((x / step) + (y / step)) % 4;
      ctx.fillStyle = diag < 2 ? '#202229' : '#101114';
      ctx.fillRect(x, y, step - 1, step - 1);
      ctx.fillStyle = diag < 2 ? '#2d313b' : '#191b20';
      ctx.fillRect(x + 1, y + 1, step - 3, 3);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3.2, 2.2);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface LmdhWheelOptions {
  accentHex?: string;
  title?: string;
  shiftStartRpm?: number;
  shiftEndRpm?: number;
  redlineRpm?: number;
  idleRpm?: number;
  showHybrid?: boolean;
}

/**
 * High-detail sculpted Cosworth CCW Mk3 / Bosch LMDh endurance steering wheel.
 * Used across all Hypercar, GTP, LMP2, and LMP3 cockpits.
 */
export class LmdhEnduranceSteeringWheel {
  public readonly group = new THREE.Group();
  public readonly rotatingMesh = new THREE.Group();

  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly ledMaterials: THREE.MeshBasicMaterial[] = [];
  private readonly sideLedMats: THREE.MeshBasicMaterial[] = [];

  private readonly accentHex: string;
  private readonly title: string;
  private readonly shiftStartRpm: number;
  private readonly shiftEndRpm: number;
  private readonly redlineRpm: number;
  private readonly idleRpm: number;
  private readonly showHybrid: boolean;

  private dashCanvas: HTMLCanvasElement | null = null;
  private dashCtx: CanvasRenderingContext2D | null = null;
  private dashTexture: THREE.Texture | null = null;
  private flashPhase = 0;
  private lastDrawKey = '';
  private lcdAccum = 999;
  private lastGear = -99;

  constructor(opts: LmdhWheelOptions = {}) {
    this.accentHex = opts.accentHex ?? '#dc2626';
    this.title = opts.title ?? 'LMDh HYBRID';
    this.shiftStartRpm = opts.shiftStartRpm ?? 6500;
    this.shiftEndRpm = opts.shiftEndRpm ?? 8450;
    this.redlineRpm = opts.redlineRpm ?? 8600;
    this.idleRpm = opts.idleRpm ?? 2200;
    this.showHybrid = opts.showHybrid ?? true;

    this.group.name = 'LMDh_Endurance_Steering_Wheel_Assembly';
    this.rotatingMesh.name = 'LMDh_Endurance_Rotating_Wheel';
    this.rotatingMesh.userData.isSteeringWheelFace = true;
    this.group.add(this.rotatingMesh);

    this.buildColumnAndHub();
    this.buildCarbonFrame();
    this.buildErgonomicGrips();
    this.buildThumbEncoders();
    this.buildRotaryDials();
    this.buildPushbuttons();
    this.buildShiftPaddles();
    this.buildLeds();
    this.buildOledDisplay();
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private buildColumnAndHub(): void {
    const billet = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3f3f46, roughness: 0.28, metalness: 0.88 })
    );
    const collar = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.26, metalness: 0.82 })
    );
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.22, 20), billet);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, -0.008, 0.13);
    this.group.add(shaft);

    const qr = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.026, 20), collar);
    qr.rotation.x = Math.PI / 2;
    qr.position.set(0, -0.008, 0.028);
    this.rotatingMesh.add(qr);
  }

  private buildCarbonFrame(): void {
    const carbonTex = createCarbonWeaveTexture();
    if (carbonTex) this.textures.push(carbonTex);
    const carbonMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        ...(carbonTex ? { map: carbonTex } : {}),
        roughness: 0.34,
        metalness: 0.35,
        clearcoat: 0.6,
        clearcoatRoughness: 0.2,
      })
    );
    if (!carbonTex) carbonMat.color.setHex(0x18181b);

    const shape = new THREE.Shape();
    shape.moveTo(-0.112, 0.068);
    shape.lineTo(-0.072, 0.078);
    shape.lineTo(0.072, 0.078);
    shape.lineTo(0.112, 0.068);
    shape.quadraticCurveTo(0.125, 0.04, 0.120, 0.0);
    shape.quadraticCurveTo(0.125, -0.042, 0.106, -0.072);
    shape.lineTo(0.062, -0.076);
    shape.lineTo(0.046, -0.063);
    shape.lineTo(-0.046, -0.063);
    shape.lineTo(-0.062, -0.076);
    shape.lineTo(-0.106, -0.072);
    shape.quadraticCurveTo(-0.125, -0.042, -0.120, 0.0);
    shape.quadraticCurveTo(-0.125, 0.04, -0.112, 0.068);

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.017,
      bevelEnabled: true,
      bevelSegments: 4,
      steps: 1,
      bevelSize: 0.004,
      bevelThickness: 0.004,
    });
    geo.center();
    this.rotatingMesh.add(new THREE.Mesh(geo, carbonMat));

    // Beveled rear carbon quick-release center boss so wheel reads solid from any angle
    const rearBossGeo = new THREE.CylinderGeometry(0.042, 0.050, 0.022, 24);
    rearBossGeo.rotateX(Math.PI / 2);
    const rearBoss = new THREE.Mesh(rearBossGeo, carbonMat);
    rearBoss.position.set(0, -0.008, 0.016);
    this.rotatingMesh.add(rearBoss);

    const bezelMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.28, metalness: 0.72 })
    );
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.114, 0.074, 0.005), bezelMat);
    bezel.position.set(0, 0.013, -0.0125);
    this.rotatingMesh.add(bezel);

    const accentMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: new THREE.Color(this.accentHex), roughness: 0.35, metalness: 0.45 })
    );
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.003, 0.004), accentMat);
    stripe.position.set(0, 0.055, -0.013);
    this.rotatingMesh.add(stripe);
  }

  private buildErgonomicGrips(): void {
    const suedeMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.94, metalness: 0.04 })
    );
    for (const side of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.110, 0.064, -0.001),
        new THREE.Vector3(side * 0.126, 0.032, 0.005),
        new THREE.Vector3(side * 0.122, -0.002, 0.007),
        new THREE.Vector3(side * 0.126, -0.038, 0.005),
        new THREE.Vector3(side * 0.109, -0.068, -0.001),
      ]);
      const grip = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.0148, 16, false), suedeMat);
      this.rotatingMesh.add(grip);

      const bolster = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 10), suedeMat);
      bolster.scale.set(0.92, 1.35, 0.85);
      bolster.position.set(side * 0.111, 0.024, -0.006);
      this.rotatingMesh.add(bolster);
    }
  }

  private buildThumbEncoders(): void {
    const colors = [0xdc2626, 0x22c55e, 0x38bdf8, 0xfacc15];
    const pos: [number, number, number][] = [
      [0.094, 0.030, -0.012],
      [-0.094, 0.030, -0.012],
      [0.094, -0.014, -0.012],
      [-0.094, -0.014, -0.012],
    ];
    const geo = new THREE.CylinderGeometry(0.008, 0.008, 0.0065, 18);
    geo.rotateZ(Math.PI / 2);
    for (let i = 0; i < pos.length; i++) {
      const m = this.trackMat(new THREE.MeshStandardMaterial({ color: colors[i], roughness: 0.34, metalness: 0.78 }));
      const w = new THREE.Mesh(geo, m);
      w.position.set(...pos[i]);
      this.rotatingMesh.add(w);
    }
  }

  private buildRotaryDials(): void {
    const collarMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.35, metalness: 0.85 })
    );
    const pointerMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const dials: Array<{ x: number; y: number; hex: number; rot: number }> = [
      { x: 0.072, y: -0.043, hex: 0xdc2626, rot: 0.4 },
      { x: 0.038, y: -0.046, hex: 0xeab308, rot: -0.6 },
      { x: 0.0, y: -0.046, hex: 0x22c55e, rot: 0.1 },
      { x: -0.038, y: -0.046, hex: 0x38bdf8, rot: 0.75 },
      { x: -0.072, y: -0.043, hex: 0xf97316, rot: -0.3 },
    ];
    const baseGeo = new THREE.CylinderGeometry(0.010, 0.0106, 0.0055, 18);
    baseGeo.rotateX(Math.PI / 2);
    const knobGeo = new THREE.CylinderGeometry(0.0064, 0.0072, 0.0105, 16);
    knobGeo.rotateX(Math.PI / 2);
    const ptrGeo = new THREE.BoxGeometry(0.0014, 0.0058, 0.002);

    for (const d of dials) {
      const g = new THREE.Group();
      g.position.set(d.x, d.y, -0.013);
      g.add(new THREE.Mesh(baseGeo, collarMat));
      const knob = new THREE.Mesh(
        knobGeo,
        this.trackMat(new THREE.MeshStandardMaterial({ color: d.hex, roughness: 0.32, metalness: 0.55 }))
      );
      knob.position.z = -0.004;
      const ptr = new THREE.Mesh(ptrGeo, pointerMat);
      ptr.position.set(0, 0.0022, -0.010);
      ptr.rotation.z = d.rot;
      g.add(knob, ptr);
      this.rotatingMesh.add(g);
    }
  }

  private buildPushbuttons(): void {
    const collarMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xe4e4e7, roughness: 0.25, metalness: 0.8 })
    );
    const btns: Array<[number, number, number]> = [
      [0.077, 0.046, 0xfacc15],
      [0.077, 0.018, 0x38bdf8],
      [0.077, -0.010, 0xef4444],
      [-0.077, 0.046, 0x22c55e],
      [-0.077, 0.018, 0xec4899],
      [-0.077, -0.010, 0xf97316],
    ];
    const collarGeo = new THREE.CylinderGeometry(0.0052, 0.0052, 0.004, 14);
    collarGeo.rotateX(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(0.0039, 0.0041, 0.006, 14);
    capGeo.rotateX(Math.PI / 2);
    for (const [bx, by, hex] of btns) {
      const collar = new THREE.Mesh(collarGeo, collarMat);
      collar.position.set(bx, by, -0.013);
      const cap = new THREE.Mesh(
        capGeo,
        this.trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.35, metalness: 0.25 }))
      );
      cap.position.set(bx, by, -0.015);
      this.rotatingMesh.add(collar, cap);
    }
  }

  private buildShiftPaddles(): void {
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.36, metalness: 0.55 })
    );
    const geo = new THREE.BoxGeometry(0.064, 0.024, 0.0045);
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(geo, mat);
      p.position.set(side * 0.070, 0.012, 0.024);
      this.rotatingMesh.add(p);
    }
  }

  private buildLeds(): void {
    const hoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.5, metalness: 0.3 })
    );
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.0085, 0.008), hoodMat);
    hood.position.set(0, 0.068, -0.013);
    this.rotatingMesh.add(hood);

    const ledGeo = new THREE.CylinderGeometry(0.0026, 0.0026, 0.004, 10);
    ledGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 15; i++) {
      const frac = (7 - i) / 7;
      const mat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x18181b }));
      const led = new THREE.Mesh(ledGeo, mat);
      led.position.set(frac * 0.052, 0.068, -0.015);
      this.rotatingMesh.add(led);
      this.ledMaterials.push(mat);
    }

    const sGeo = new THREE.CylinderGeometry(0.003, 0.003, 0.004, 10);
    sGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const mat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x18181b }));
      const led = new THREE.Mesh(sGeo, mat);
      const side = i < 2 ? 1 : -1;
      const row = i % 2;
      led.position.set(side * 0.062, 0.044 - row * 0.014, -0.0145);
      this.rotatingMesh.add(led);
      this.sideLedMats.push(mat);
    }
  }

  private buildOledDisplay(): void {
    if (typeof document !== 'undefined') {
      this.dashCanvas = document.createElement('canvas');
      this.dashCanvas.width = 1024;
      this.dashCanvas.height = 640;
      this.dashCtx = this.dashCanvas.getContext('2d');
      const tex = new THREE.CanvasTexture(this.dashCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      this.dashTexture = tex;
    } else {
      const data = new Uint8Array([10, 10, 14, 255]);
      const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
      tex.needsUpdate = true;
      this.dashTexture = tex;
    }
    this.textures.push(this.dashTexture);

    const screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.106, 0.062),
      this.trackMat(new THREE.MeshBasicMaterial({ map: this.dashTexture }))
    );
    screenMesh.position.set(0, 0.013, -0.0154);
    screenMesh.rotation.y = Math.PI;
    this.rotatingMesh.add(screenMesh);

    this.renderLcd({
      gear: 0,
      speed: 0,
      rpm: this.idleRpm,
      socPct: 100,
      deployKw: 0,
      harvestKw: 0,
      mode: 'balanced',
      boostActive: false,
      tyrePct: 100,
    });
  }

  private renderLcd(state: {
    gear: number;
    speed: number;
    rpm: number;
    socPct: number;
    deployKw: number;
    harvestKw: number;
    mode: 'harvest' | 'balanced' | 'attack';
    boostActive: boolean;
    tyrePct: number;
  }): void {
    const ctx = this.dashCtx;
    const canvas = this.dashCanvas;
    if (!ctx || !canvas || !this.dashTexture) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#07080b';
    ctx.fillRect(0, 0, w, h);

    // Top RPM bar
    const rpmFrac = Math.max(0, Math.min(1, (state.rpm - this.idleRpm) / Math.max(1000, this.redlineRpm - this.idleRpm)));
    ctx.fillStyle = '#14171f';
    ctx.fillRect(28, 22, w - 56, 44);
    ctx.fillStyle = rpmFrac > 0.92 ? '#38bdf8' : rpmFrac > 0.78 ? '#ef4444' : '#22c55e';
    ctx.fillRect(28, 22, (w - 56) * rpmFrac, 44);

    // Center Gear box
    ctx.fillStyle = '#0f131b';
    ctx.fillRect(w / 2 - 118, 102, 236, 316);
    ctx.strokeStyle = state.boostActive ? '#ec4899' : this.accentHex;
    ctx.lineWidth = 7;
    ctx.strokeRect(w / 2 - 118, 102, 236, 316);
    const gText = state.gear === 0 ? 'N' : state.gear === -1 ? 'R' : String(state.gear);
    ctx.fillStyle = state.gear === 0 ? '#22c55e' : state.gear === -1 ? '#ef4444' : '#f8fafc';
    ctx.font = 'bold 242px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(gText, w / 2, 266);

    // Left speed + RPM
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 132px monospace';
    ctx.fillText(String(state.speed), 38, 232);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(speedUnitLabel(true), 44, 312);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 48px monospace';
    ctx.fillText(`${state.rpm} RPM`, 44, 382);

    // Right status
    ctx.textAlign = 'right';
    if (this.showHybrid) {
      const modeLabel = state.boostActive ? 'PUSH' : state.mode === 'attack' ? 'ATK' : state.mode === 'harvest' ? 'HRV' : 'BAL';
      ctx.fillStyle = state.boostActive ? '#f472b6' : state.mode === 'attack' ? '#facc15' : state.mode === 'harvest' ? '#4ade80' : '#38bdf8';
      ctx.font = 'bold 62px monospace';
      ctx.fillText(`MGU ${modeLabel}`, w - 42, 184);

      const kwStr = state.deployKw > 1 ? `+${state.deployKw} kW` : state.harvestKw > 1 ? `-${state.harvestKw} kW` : '0 kW';
      ctx.fillStyle = state.deployKw > 1 ? '#38bdf8' : state.harvestKw > 1 ? '#facc15' : '#64748b';
      ctx.font = 'bold 64px monospace';
      ctx.fillText(kwStr, w - 42, 286);
    } else {
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 54px monospace';
      ctx.fillText('LMP SPEC', w - 42, 194);
    }
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 40px monospace';
    ctx.fillText(`TYR ${state.tyrePct}%`, w - 42, 382);

    // Bottom bar
    ctx.fillStyle = '#14171f';
    ctx.fillRect(28, 474, w - 56, 78);
    if (this.showHybrid) {
      ctx.fillStyle = state.socPct > 25 ? '#22c55e' : '#ef4444';
      ctx.fillRect(32, 478, (w - 64) * (state.socPct / 100), 70);
    }
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.strokeRect(28, 474, w - 56, 78);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 42px monospace';
    ctx.fillText(
      this.showHybrid ? `HYBRID SOC ${state.socPct}%   |   ${this.title}` : this.title,
      w / 2,
      592
    );

    this.dashTexture.needsUpdate = true;
  }

  public update(telemetry: VehicleTelemetry, steerAngleDeg: number, dt: number): void {
    const steerRad = steerAngleDeg * (Math.PI / 180);
    this.rotatingMesh.rotation.z = -steerRad * 3.1;

    const rpm = telemetry.rpm;
    this.flashPhase = (this.flashPhase + dt * 8) % 1.0;
    const flashOn = rpm >= this.shiftEndRpm && this.flashPhase < 0.5;
    for (let i = 0; i < 15; i++) {
      const th = this.shiftStartRpm + i * ((this.shiftEndRpm - this.shiftStartRpm) / 14);
      const col = i < 5 ? 0x22c55e : i < 10 ? 0xef4444 : 0x3b82f6;
      const lit = flashOn || (rpm < this.shiftEndRpm && rpm >= th);
      this.ledMaterials[i].color.setHex(lit ? col : 0x18181b);
    }

    this.sideLedMats[0]?.color.setHex(telemetry.pitLimiterActive ? 0xfacc15 : 0x18181b);
    this.sideLedMats[1]?.color.setHex(telemetry.isTcActive ? 0x38bdf8 : 0x18181b);
    this.sideLedMats[2]?.color.setHex(telemetry.ersBoostActive ? 0xec4899 : 0x18181b);
    this.sideLedMats[3]?.color.setHex(telemetry.ersHarvesting ? 0x22c55e : 0x18181b);

    this.lcdAccum += dt;
    const gearChanged = telemetry.gear !== this.lastGear;
    if (!gearChanged && this.lcdAccum < 0.05) {
      return;
    }

    const unitSys = getUnitSystem();
    const speed = Math.round(convertSpeed(Math.abs(telemetry.speedKmh)));
    const socPct = Math.round((telemetry.ersBatterySoc ?? 1) * 100);
    const deployKw = Math.round(telemetry.ersDeployKw ?? 0);
    const harvestKw = Math.round(telemetry.ersHarvestKw ?? 0);
    const mode = telemetry.ersMode ?? 'balanced';
    const boostActive = Boolean(telemetry.ersBoostActive);
    const tArr = telemetry.tireHealthPercent ?? [100, 100, 100, 100];
    const tyrePct = Math.round((tArr[0] + tArr[1] + tArr[2] + tArr[3]) * 0.25);

    const key = `${unitSys}|${telemetry.gear}|${speed}|${Math.round(rpm / 100)}|${socPct}|${deployKw}|${harvestKw}|${mode}|${boostActive ? 1 : 0}|${tyrePct}`;
    if (gearChanged || key !== this.lastDrawKey) {
      this.lcdAccum = 0;
      this.lastGear = telemetry.gear;
      this.lastDrawKey = key;
      this.renderLcd({ gear: telemetry.gear, speed, rpm: Math.round(rpm), socPct, deployKw, harvestKw, mode, boostActive, tyrePct });
    }
  }

  public dispose(): void {
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}
