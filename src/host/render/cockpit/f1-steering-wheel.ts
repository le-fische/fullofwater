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
      ctx.fillStyle = diag < 2 ? '#1e2026' : '#0f1013';
      ctx.fillRect(x, y, step - 1, step - 1);
      ctx.fillStyle = diag < 2 ? '#2b2f38' : '#181a1f';
      ctx.fillRect(x + 1, y + 1, step - 3, 3);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3.5, 2.2);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * High-detail sculpted 2026 Formula 1 butterfly carbon steering wheel.
 * Features a beveled carbon faceplate, contoured Alcantara TubeGeometry grips,
 * knurled shoulder thumbwheels, miniature metallic rotary switches with pointers,
 * tactile pushbuttons with white collars, twin-tier carbon shift/clutch paddles,
 * 15 hooded RPM shift LEDs, 6 side status LEDs, and a crisp 1024x640 OLED display.
 */
export class FormulaOneSteeringWheel {
  public readonly group = new THREE.Group();
  public readonly rotatingMesh = new THREE.Group();

  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly ledMaterials: THREE.MeshBasicMaterial[] = [];
  private readonly leftStatusMats: THREE.MeshBasicMaterial[] = [];
  private readonly rightStatusMats: THREE.MeshBasicMaterial[] = [];

  private dashCanvas: HTMLCanvasElement | null = null;
  private dashCtx: CanvasRenderingContext2D | null = null;
  private dashTexture: THREE.CanvasTexture | null = null;
  private lastRenderKey = '';
  private lcdAccum = 999;
  private lastGear = -99;

  constructor(private readonly accentHex = '#dc2626') {
    this.group.name = 'F1_Butterfly_Steering_Wheel_Assembly';
    this.rotatingMesh.name = 'F1_Butterfly_Rotating_Wheel';
    this.rotatingMesh.userData.isSteeringWheelFace = true;
    this.group.add(this.rotatingMesh);

    this.buildColumnAndHub();
    this.buildCarbonFaceplate();
    this.buildErgonomicGrips();
    this.buildThumbEncoders();
    this.buildRotarySwitches();
    this.buildPushbuttons();
    this.buildShiftAndClutchPaddles();
    this.buildLeds();
    this.buildOledDisplay();
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private buildColumnAndHub(): void {
    const billetMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3f3f46, roughness: 0.28, metalness: 0.88 })
    );
    const goldMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.24, metalness: 0.9 })
    );
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.22, 20), billetMat);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, -0.01, 0.13);
    this.group.add(shaft);

    const qrCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.028, 24), goldMat);
    qrCollar.rotation.x = Math.PI / 2;
    qrCollar.position.set(0, -0.01, 0.028);
    this.rotatingMesh.add(qrCollar);
  }

  private buildCarbonFaceplate(): void {
    const carbonTex = createCarbonWeaveTexture();
    if (carbonTex) this.textures.push(carbonTex);
    const carbonMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        ...(carbonTex ? { map: carbonTex } : {}),
        roughness: 0.34,
        metalness: 0.35,
        clearcoat: 0.55,
        clearcoatRoughness: 0.22,
      })
    );
    if (!carbonTex) carbonMat.color.setHex(0x18181b);

    // Sculpted F1 butterfly silhouette (width ~0.275 m, height ~0.155 m)
    const shape = new THREE.Shape();
    shape.moveTo(-0.112, 0.056);
    shape.quadraticCurveTo(-0.082, 0.072, -0.068, 0.078);
    shape.lineTo(0.068, 0.078);
    shape.quadraticCurveTo(0.082, 0.072, 0.112, 0.056);
    shape.quadraticCurveTo(0.128, 0.036, 0.118, 0.008);
    shape.quadraticCurveTo(0.112, -0.016, 0.124, -0.044);
    shape.quadraticCurveTo(0.118, -0.072, 0.082, -0.074);
    shape.lineTo(0.058, -0.066);
    shape.lineTo(0.044, -0.078);
    shape.lineTo(-0.044, -0.078);
    shape.lineTo(-0.058, -0.066);
    shape.lineTo(-0.082, -0.074);
    shape.quadraticCurveTo(-0.118, -0.072, -0.124, -0.044);
    shape.quadraticCurveTo(-0.112, -0.016, -0.118, 0.008);
    shape.quadraticCurveTo(-0.128, 0.036, -0.112, 0.056);

    const plateGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.016,
      bevelEnabled: true,
      bevelSegments: 4,
      steps: 1,
      bevelSize: 0.004,
      bevelThickness: 0.004,
    });
    plateGeo.center();
    const plate = new THREE.Mesh(plateGeo, carbonMat);
    this.rotatingMesh.add(plate);

    // Machined anodized bezel framing the central OLED screen
    const bezelMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0d0f12, roughness: 0.28, metalness: 0.72 })
    );
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.116, 0.074, 0.005), bezelMat);
    bezel.position.set(0, 0.016, -0.012);
    this.rotatingMesh.add(bezel);

    // Accent eyebrow racing stripe
    const accentMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: new THREE.Color(this.accentHex), roughness: 0.35, metalness: 0.45 })
    );
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.128, 0.0028, 0.004), accentMat);
    brow.position.set(0, 0.058, -0.0125);
    this.rotatingMesh.add(brow);
  }

  private buildErgonomicGrips(): void {
    const suedeMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.94, metalness: 0.04 })
    );
    for (const side of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.104, 0.062, -0.002),
        new THREE.Vector3(side * 0.128, 0.036, 0.004),
        new THREE.Vector3(side * 0.125, 0.002, 0.006),
        new THREE.Vector3(side * 0.128, -0.036, 0.004),
        new THREE.Vector3(side * 0.112, -0.068, -0.001),
      ]);
      const grip = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.0155, 16, false), suedeMat);
      this.rotatingMesh.add(grip);

      // Subtle thumb rest bolster
      const bolster = new THREE.Mesh(new THREE.SphereGeometry(0.015, 14, 12), suedeMat);
      bolster.scale.set(0.95, 1.45, 0.85);
      bolster.position.set(side * 0.112, 0.024, -0.006);
      this.rotatingMesh.add(bolster);
    }
  }

  private buildThumbEncoders(): void {
    const knurlColors = [0xef4444, 0x38bdf8, 0xfacc15, 0x22c55e];
    const positions: [number, number, number][] = [
      [0.095, 0.026, -0.012],
      [-0.095, 0.026, -0.012],
      [0.092, -0.016, -0.012],
      [-0.092, -0.016, -0.012],
    ];
    const geo = new THREE.CylinderGeometry(0.0085, 0.0085, 0.007, 18);
    geo.rotateZ(Math.PI / 2);
    for (let i = 0; i < positions.length; i++) {
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: knurlColors[i], roughness: 0.34, metalness: 0.78 })
      );
      const wheel = new THREE.Mesh(geo, mat);
      wheel.position.set(...positions[i]);
      this.rotatingMesh.add(wheel);
    }
  }

  private buildRotarySwitches(): void {
    const collarMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.35, metalness: 0.85 })
    );
    const pointerMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const specs: Array<{ x: number; y: number; color: number; angle: number }> = [
      { x: 0.046, y: -0.049, color: 0x0ea5e9, angle: 0.5 },
      { x: 0.0, y: -0.052, color: 0xeab308, angle: -0.3 },
      { x: -0.046, y: -0.049, color: 0xef4444, angle: 0.9 },
    ];
    const baseGeo = new THREE.CylinderGeometry(0.0115, 0.012, 0.006, 20);
    baseGeo.rotateX(Math.PI / 2);
    const knobGeo = new THREE.CylinderGeometry(0.0072, 0.0082, 0.011, 16);
    knobGeo.rotateX(Math.PI / 2);
    const ptrGeo = new THREE.BoxGeometry(0.0016, 0.0068, 0.002);

    for (const s of specs) {
      const grp = new THREE.Group();
      grp.position.set(s.x, s.y, -0.0125);
      grp.add(new THREE.Mesh(baseGeo, collarMat));
      const knobMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: s.color, roughness: 0.32, metalness: 0.55 })
      );
      const knob = new THREE.Mesh(knobGeo, knobMat);
      knob.position.z = -0.004;
      grp.add(knob);
      const ptr = new THREE.Mesh(ptrGeo, pointerMat);
      ptr.position.set(0, 0.0026, -0.0102);
      ptr.rotation.z = s.angle;
      grp.add(ptr);
      this.rotatingMesh.add(grp);
    }
  }

  private buildPushbuttons(): void {
    const collarMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd4d4d8, roughness: 0.25, metalness: 0.8 })
    );
    const btns: Array<[number, number, number]> = [
      [0.072, 0.044, 0x22c55e],
      [0.072, 0.014, 0x38bdf8],
      [0.072, -0.014, 0xfacc15],
      [0.072, -0.042, 0xef4444],
      [-0.072, 0.044, 0xec4899],
      [-0.072, 0.014, 0xf97316],
      [-0.072, -0.014, 0x10b981],
      [-0.072, -0.042, 0x3b82f6],
    ];
    const collarGeo = new THREE.CylinderGeometry(0.0056, 0.0056, 0.004, 14);
    collarGeo.rotateX(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(0.0042, 0.0044, 0.006, 14);
    capGeo.rotateX(Math.PI / 2);
    for (const [bx, by, hex] of btns) {
      const collar = new THREE.Mesh(collarGeo, collarMat);
      collar.position.set(bx, by, -0.0125);
      const cap = new THREE.Mesh(
        capGeo,
        this.trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.35, metalness: 0.25 }))
      );
      cap.position.set(bx, by, -0.0145);
      this.rotatingMesh.add(collar, cap);
    }
  }

  private buildShiftAndClutchPaddles(): void {
    const paddleMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.36, metalness: 0.55 })
    );
    const shiftGeo = new THREE.BoxGeometry(0.068, 0.022, 0.004);
    const clutchGeo = new THREE.BoxGeometry(0.056, 0.018, 0.004);
    for (const side of [-1, 1]) {
      const sp = new THREE.Mesh(shiftGeo, paddleMat);
      sp.position.set(side * 0.074, 0.014, 0.022);
      const cp = new THREE.Mesh(clutchGeo, paddleMat);
      cp.position.set(side * 0.066, -0.028, 0.022);
      this.rotatingMesh.add(sp, cp);
    }
  }

  private buildLeds(): void {
    const hoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.5, metalness: 0.3 })
    );
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.009, 0.008), hoodMat);
    hood.position.set(0, 0.068, -0.013);
    this.rotatingMesh.add(hood);

    const ledGeo = new THREE.CylinderGeometry(0.0026, 0.0026, 0.004, 12);
    ledGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 15; i++) {
      const frac = (7 - i) / 7;
      const mat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x18181b }));
      const led = new THREE.Mesh(ledGeo, mat);
      led.position.set(frac * 0.050, 0.068, -0.0145);
      this.rotatingMesh.add(led);
      this.ledMaterials.push(mat);
    }

    const sGeo = new THREE.CylinderGeometry(0.0032, 0.0032, 0.004, 12);
    sGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const lMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x18181b }));
      const rMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x18181b }));
      const lLed = new THREE.Mesh(sGeo, lMat);
      const rLed = new THREE.Mesh(sGeo, rMat);
      lLed.position.set(0.088, 0.048 - i * 0.012, -0.014);
      rLed.position.set(-0.088, 0.048 - i * 0.012, -0.014);
      this.rotatingMesh.add(lLed, rLed);
      this.leftStatusMats.push(lMat);
      this.rightStatusMats.push(rMat);
    }
  }

  private buildOledDisplay(): void {
    if (typeof document === 'undefined') return;
    this.dashCanvas = document.createElement('canvas');
    this.dashCanvas.width = 1024;
    this.dashCanvas.height = 640;
    this.dashCtx = this.dashCanvas.getContext('2d');
    this.dashTexture = new THREE.CanvasTexture(this.dashCanvas);
    this.dashTexture.colorSpace = THREE.SRGBColorSpace;
    this.dashTexture.anisotropy = 8;
    this.textures.push(this.dashTexture);

    const screenMat = this.trackMat(new THREE.MeshBasicMaterial({ map: this.dashTexture }));
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.106, 0.066), screenMat);
    screen.position.set(0, 0.016, -0.0149);
    screen.rotation.y = Math.PI;
    this.rotatingMesh.add(screen);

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
      tyrePct: 100,
    });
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
    tyrePct: number;
  }): void {
    const ctx = this.dashCtx;
    const canvas = this.dashCanvas;
    if (!ctx || !canvas || !this.dashTexture) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#050608';
    ctx.fillRect(0, 0, w, h);

    // Subtle top RPM bar
    const rpmFrac = Math.max(0, Math.min(1, (state.rpm - 4200) / (15000 - 4200)));
    ctx.fillStyle = '#14161c';
    ctx.fillRect(24, 18, w - 48, 30);
    ctx.fillStyle = rpmFrac > 0.9 ? '#38bdf8' : rpmFrac > 0.72 ? '#ef4444' : '#22c55e';
    ctx.fillRect(24, 18, (w - 48) * rpmFrac, 30);

    // Aero & ERS mode badges
    ctx.fillStyle = state.aeroMode === 'straightline' ? '#10b981' : '#1e293b';
    ctx.fillRect(24, 64, 280, 74);
    ctx.fillStyle = state.aeroMode === 'straightline' ? '#022c22' : '#cbd5e1';
    ctx.font = 'bold 44px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(state.aeroMode === 'straightline' ? 'X-MODE' : 'Z-MODE', 164, 102);

    const rightTag = state.boostActive
      ? 'OVERTAKE'
      : state.ersMode === 'attack'
        ? 'ERS ATK'
        : state.ersMode === 'harvest'
          ? 'ERS HRV'
          : 'ERS BAL';
    ctx.fillStyle = state.boostActive ? '#ec4899' : state.ersMode === 'attack' ? '#eab308' : '#1e293b';
    ctx.fillRect(w - 304, 64, 280, 74);
    ctx.fillStyle = state.boostActive || state.ersMode === 'attack' ? '#09090b' : '#e2e8f0';
    ctx.fillText(rightTag, w - 164, 102);

    // Central gear readout
    ctx.fillStyle = '#0f1218';
    ctx.fillRect(w / 2 - 118, 166, 236, 286);
    ctx.strokeStyle = state.boostActive ? '#ec4899' : this.accentHex;
    ctx.lineWidth = 7;
    ctx.strokeRect(w / 2 - 118, 166, 236, 286);
    const gText = state.gear === 0 ? 'N' : state.gear === -1 ? 'R' : String(state.gear);
    ctx.fillStyle = state.gear === 0 ? '#22c55e' : state.gear === -1 ? '#ef4444' : '#f8fafc';
    ctx.font = 'bold 232px monospace';
    ctx.fillText(gText, w / 2, 318);

    // Left speed + tyre
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 124px monospace';
    ctx.fillText(String(state.speedKmh), 36, 268);
    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(speedUnitLabel(true), 42, 344);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 36px monospace';
    ctx.fillText(`TYR ${state.tyrePct}%`, 42, 412);

    // Right RPM + kW
    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 92px monospace';
    ctx.fillText(String(state.rpm), w - 36, 268);
    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('RPM', w - 42, 340);
    if (state.deployKw > 1) {
      ctx.fillStyle = state.boostActive ? '#f472b6' : '#38bdf8';
      ctx.font = 'bold 46px monospace';
      ctx.fillText(`+${state.deployKw} kW`, w - 42, 412);
    } else if (state.harvestKw > 1) {
      ctx.fillStyle = '#facc15';
      ctx.font = 'bold 46px monospace';
      ctx.fillText(`-${state.harvestKw} kW`, w - 42, 412);
    } else {
      ctx.fillStyle = '#475569';
      ctx.font = 'bold 42px monospace';
      ctx.fillText('0 kW', w - 42, 412);
    }

    // Bottom SoC bar
    ctx.fillStyle = '#14161c';
    ctx.fillRect(24, 492, w - 48, 66);
    const barFrac = Math.max(0, Math.min(1, state.socPct / 100));
    ctx.fillStyle = state.socPct > 25 ? '#22c55e' : '#ef4444';
    ctx.fillRect(28, 496, Math.round((w - 56) * barFrac), 58);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.strokeRect(24, 492, w - 48, 66);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 40px monospace';
    ctx.fillText(`ERS BATTERY ${state.socPct}%`, w / 2, 600);

    this.dashTexture.needsUpdate = true;
  }

  public getLitShiftLedCount(): number {
    let count = 0;
    for (const mat of this.ledMaterials) {
      if (mat.color.getHex() !== 0x18181b) count++;
    }
    return count;
  }

  public update(telemetry: VehicleTelemetry, steerAngleDeg: number, dt = 0.016): void {
    const steerRad = steerAngleDeg * (Math.PI / 180);
    this.rotatingMesh.rotation.z = -steerRad * 3.1;

    const rpm = telemetry.rpm;
    for (let i = 0; i < 15; i++) {
      const col = i < 5 ? 0x22c55e : i < 10 ? 0xef4444 : 0x3b82f6;
      const th = 10500 + i * ((14800 - 10500) / 14);
      this.ledMaterials[i].color.setHex(rpm >= th ? col : 0x18181b);
    }

    const aeroMode = telemetry.activeAeroMode ?? 'corner';
    const ersMode = telemetry.ersMode ?? 'balanced';
    const boostActive = Boolean(telemetry.ersBoostActive);
    const harvestActive = Boolean(telemetry.ersHarvesting);

    this.leftStatusMats[0]?.color.setHex(aeroMode === 'straightline' ? 0x10b981 : 0x18181b);
    this.leftStatusMats[1]?.color.setHex(telemetry.pitLimiterActive ? 0xfacc15 : 0x18181b);
    this.leftStatusMats[2]?.color.setHex(telemetry.isTcActive ? 0x38bdf8 : 0x18181b);
    this.rightStatusMats[0]?.color.setHex(boostActive ? 0xec4899 : harvestActive ? 0xfacc15 : 0x18181b);
    this.rightStatusMats[1]?.color.setHex(ersMode === 'attack' ? 0xf97316 : 0x18181b);
    this.rightStatusMats[2]?.color.setHex(telemetry.isAbsActive ? 0xef4444 : 0x18181b);

    this.lcdAccum += dt;
    const gearChanged = telemetry.gear !== this.lastGear;
    if (!gearChanged && this.lcdAccum < 0.05) {
      return;
    }

    const unitSys = getUnitSystem();
    const speedKmh = Math.round(convertSpeed(Math.abs(telemetry.speedKmh)));
    const socPct = Math.round((telemetry.ersBatterySoc ?? 1) * 100);
    const deployKw = Math.round(telemetry.ersDeployKw ?? 0);
    const harvestKw = Math.round(telemetry.ersHarvestKw ?? 0);
    const thp = telemetry.tireHealthPercent ?? [100, 100, 100, 100];
    const tyrePct = Math.round((thp[0] + thp[1] + thp[2] + thp[3]) * 0.25);

    const key = `${unitSys}|${telemetry.gear}|${speedKmh}|${Math.round(rpm / 100)}|${socPct}|${deployKw}|${harvestKw}|${aeroMode}|${ersMode}|${boostActive ? 1 : 0}|${tyrePct}`;
    if (gearChanged || key !== this.lastRenderKey) {
      this.lcdAccum = 0;
      this.lastGear = telemetry.gear;
      this.lastRenderKey = key;
      this.renderOled({ speedKmh, gear: telemetry.gear, rpm: Math.round(rpm), socPct, deployKw, harvestKw, aeroMode, ersMode, boostActive, tyrePct });
    }
  }

  public dispose(): void {
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}
