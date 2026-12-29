import * as THREE from 'three';

export type ExhaustFlameKind = 'upshift' | 'downshift' | 'overrun' | 'limiter';

interface ExhaustTipVisual {
  root: THREE.Group;
  outerGroup: THREE.Group;
  innerCore: THREE.Mesh;
  outerMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  baseScale: number;
}

interface TipPlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch?: number;
  scale?: number;
}

const DEFAULT_REAR_EXIT_GT = new Set([
  'porsche_718_cayman_gt4_rs',
  'toyota_gr_supra_gt4_evo',
]);

function createFlameTexture(kind: 'outer' | 'core'): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Longitudinal flame plume anchored at bottom-center (exhaust nozzle) tapering upward (+Y in UV)
  const grad = ctx.createRadialGradient(64, 210, 4, 64, 145, 92);
  if (kind === 'core') {
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.28, 'rgba(125, 211, 252, 0.92)');
    grad.addColorStop(0.60, 'rgba(56, 189, 248, 0.35)');
    grad.addColorStop(1.0, 'rgba(14, 165, 233, 0.0)');
  } else {
    grad.addColorStop(0.0, 'rgba(255, 245, 210, 0.95)');
    grad.addColorStop(0.22, 'rgba(255, 158, 24, 0.88)');
    grad.addColorStop(0.55, 'rgba(255, 68, 0, 0.52)');
    grad.addColorStop(0.84, 'rgba(180, 20, 0, 0.14)');
    grad.addColorStop(1.0, 'rgba(80, 0, 0, 0.0)');
  }

  // Taper horizontally so the plume shoots cleanly as a razor-sharp jet
  ctx.save();
  ctx.translate(64, 230);
  ctx.scale(0.56, 1.15);
  ctx.translate(-64, -230);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 3D additive exhaust flame & backfire jet rig synchronized directly to
 * EngineAudioSynth upshift ignition cuts, downshift blips, rev-limiter cuts,
 * and overrun exhaust backfire pops.
 */
export class ExhaustFlameRig {
  public readonly group = new THREE.Group();
  private readonly tips: ExhaustTipVisual[] = [];
  private outerTex: THREE.CanvasTexture | null = null;
  private coreTex: THREE.CanvasTexture | null = null;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private pulseRemaining = 0;
  private pulseDuration = 0.09;
  private pulseIntensity = 0;
  private pulseKind: ExhaustFlameKind = 'overrun';
  private flickerPhase = 0;
  private isF1 = false;

  constructor() {
    this.group.name = 'Exhaust_Flame_Rig';
  }

  public attachForVehicle(vehicleId: string, category: string, modelBounds: THREE.Box3): void {
    this.clearTips();
    this.isF1 = category === 'f1';
    if (modelBounds.isEmpty()) return;

    const min = modelBounds.min;
    const max = modelBounds.max;
    const halfW = Math.max(0.5, (max.x - min.x) * 0.5);
    const rearZ = min.z;
    const baseY = min.y;

    const placements: TipPlacement[] = [];
    if (this.isF1) {
      // Single compact central tailpipe above FIA rain light
      placements.push({ x: 0, y: baseY + 0.44, z: rearZ - 0.01, yaw: 0, scale: 0.58 });
    } else if (category === 'prototype') {
      switch (vehicleId) {
        case 'porsche_963_lmdh':
          placements.push(
            { x: -0.34, y: baseY + 0.68, z: rearZ + 0.52, yaw: 0, pitch: -0.22, scale: 0.92 },
            { x: 0.34, y: baseY + 0.68, z: rearZ + 0.52, yaw: 0, pitch: -0.22, scale: 0.92 }
          );
          break;
        case 'ferrari_499p':
          placements.push(
            { x: -0.10, y: baseY + 0.60, z: rearZ + 0.14, yaw: 0, scale: 0.88 },
            { x: 0.10, y: baseY + 0.60, z: rearZ + 0.14, yaw: 0, scale: 0.88 }
          );
          break;
        case 'cadillac_v_series_r':
          placements.push(
            { x: -0.38, y: baseY + 0.66, z: rearZ + 0.62, yaw: 0.14, scale: 0.98 },
            { x: 0.38, y: baseY + 0.66, z: rearZ + 0.62, yaw: -0.14, scale: 0.98 }
          );
          break;
        case 'toyota_gr010':
          placements.push(
            { x: -0.30, y: baseY + 0.62, z: rearZ + 0.22, yaw: 0, scale: 0.92 },
            { x: 0.30, y: baseY + 0.62, z: rearZ + 0.22, yaw: 0, scale: 0.92 }
          );
          break;
        case 'bmw_m_hybrid_v8':
          placements.push(
            { x: -0.24, y: baseY + 0.60, z: rearZ + 0.18, yaw: 0, scale: 0.92 },
            { x: 0.24, y: baseY + 0.60, z: rearZ + 0.18, yaw: 0, scale: 0.92 }
          );
          break;
        case 'peugeot_9x8_2024':
          placements.push(
            { x: -0.28, y: baseY + 0.64, z: rearZ + 0.34, yaw: 0, pitch: -0.18, scale: 0.90 },
            { x: 0.28, y: baseY + 0.64, z: rearZ + 0.34, yaw: 0, pitch: -0.18, scale: 0.90 }
          );
          break;
        case 'acura_arx_06':
          placements.push(
            { x: -0.36, y: baseY + 0.58, z: rearZ + 0.32, yaw: 0, scale: 0.90 },
            { x: 0.36, y: baseY + 0.58, z: rearZ + 0.32, yaw: 0, scale: 0.90 }
          );
          break;
        case 'alpine_a424':
          placements.push(
            { x: -0.26, y: baseY + 0.60, z: rearZ + 0.24, yaw: 0, scale: 0.90 },
            { x: 0.26, y: baseY + 0.60, z: rearZ + 0.24, yaw: 0, scale: 0.90 }
          );
          break;
        case 'lamborghini_sc63':
          placements.push(
            { x: -0.22, y: baseY + 0.64, z: rearZ + 0.30, yaw: 0, pitch: -0.16, scale: 0.92 },
            { x: 0.22, y: baseY + 0.64, z: rearZ + 0.30, yaw: 0, pitch: -0.16, scale: 0.92 }
          );
          break;
        default:
          // LMP2 / LMP3 (oreca_07_gibson, ligier_js_p320)
          placements.push(
            { x: -0.24, y: baseY + 0.44, z: rearZ + 0.06, yaw: 0, scale: 0.92 },
            { x: 0.24, y: baseY + 0.44, z: rearZ + 0.06, yaw: 0, scale: 0.92 }
          );
          break;
      }
    } else if (category !== 'prototype') {
      // Explicit per-vehicle GT3 / GT4 exhaust placements anchored to real & GLB geometry
      switch (vehicleId) {
        case 'bmw_m4_gt3':
          // Single passenger/right-side (-X in LHD) side-exit exhaust ahead of right rear wheel
          placements.push({
            x: -halfW - 0.01,
            y: baseY + 0.19,
            z: rearZ + 1.48,
            yaw: (55 * Math.PI) / 180,
            scale: 0.98,
          });
          break;
        case 'aston_martin_vantage_gt3_evo':
          // Dual side-exit exhausts ahead of rear wheels
          placements.push(
            { x: -halfW - 0.01, y: baseY + 0.20, z: rearZ + 1.25, yaw: (55 * Math.PI) / 180, scale: 0.94 },
            { x: halfW + 0.01, y: baseY + 0.20, z: rearZ + 1.25, yaw: (-55 * Math.PI) / 180, scale: 0.94 }
          );
          break;
        case 'ford_mustang_gt3':
          // Prominent dual side-exit exhausts ahead of rear wheels
          placements.push(
            { x: -halfW - 0.01, y: baseY + 0.19, z: rearZ + 1.32, yaw: (55 * Math.PI) / 180, scale: 1.0 },
            { x: halfW + 0.01, y: baseY + 0.19, z: rearZ + 1.32, yaw: (-55 * Math.PI) / 180, scale: 1.0 }
          );
          break;
        case 'mercedes_amg_gt3_evo':
          // FIA GT3 Evo routes underneath to dual central rear bumper/diffuser exits
          placements.push(
            { x: -0.16, y: baseY + 0.26, z: rearZ + 0.06, yaw: 0, scale: 1.0 },
            { x: 0.16, y: baseY + 0.26, z: rearZ + 0.06, yaw: 0, scale: 1.0 }
          );
          break;
        case 'audi_r8_lms_gt3_evo2':
          // Mid-height twin central rear bumper outlets (between taillights, not diffuser bottom)
          placements.push(
            { x: -0.24, y: baseY + 0.60, z: rearZ + 0.16, yaw: 0, scale: 1.02 },
            { x: 0.24, y: baseY + 0.60, z: rearZ + 0.16, yaw: 0, scale: 1.02 }
          );
          break;
        case 'mclaren_720s_gt3_evo':
          // High-mounted twin rear-deck outlets exiting through upper wire mesh
          placements.push(
            { x: -0.22, y: baseY + 0.54, z: rearZ + 0.22, yaw: 0, scale: 1.02 },
            { x: 0.22, y: baseY + 0.54, z: rearZ + 0.22, yaw: 0, scale: 1.02 }
          );
          break;
        case 'porsche_911_rsr_19_992':
          placements.push(
            { x: -0.12, y: baseY + 0.30, z: rearZ + 0.04, yaw: 0, scale: 1.04 },
            { x: 0.12, y: baseY + 0.30, z: rearZ + 0.04, yaw: 0, scale: 1.04 }
          );
          break;
        case 'ferrari_296_gt3':
          placements.push(
            { x: -0.10, y: baseY + 0.44, z: rearZ + 0.14, yaw: 0, scale: 0.98 },
            { x: 0.10, y: baseY + 0.44, z: rearZ + 0.14, yaw: 0, scale: 0.98 }
          );
          break;
        case 'corvette_z06_gt3_r':
          placements.push(
            { x: -0.13, y: baseY + 0.28, z: rearZ + 0.06, yaw: 0, scale: 1.02 },
            { x: 0.13, y: baseY + 0.28, z: rearZ + 0.06, yaw: 0, scale: 1.02 }
          );
          break;
        default:
          if (DEFAULT_REAR_EXIT_GT.has(vehicleId)) {
            placements.push(
              { x: -0.11, y: baseY + 0.30, z: rearZ - 0.01, yaw: 0, scale: 0.96 },
              { x: 0.11, y: baseY + 0.30, z: rearZ - 0.01, yaw: 0, scale: 0.96 }
            );
          } else {
            placements.push(
              { x: -0.44, y: baseY + 0.34, z: rearZ - 0.02, yaw: 0, scale: 1.0 },
              { x: 0.44, y: baseY + 0.34, z: rearZ - 0.02, yaw: 0, scale: 1.0 }
            );
          }
          break;
      }
    }

    if (!this.outerTex) this.outerTex = createFlameTexture('outer');
    if (!this.coreTex) this.coreTex = createFlameTexture('core');

    // Crossed-plane flame geometry extending along -Z from nozzle origin (z = 0 to -0.78)
    const planeGeoA = new THREE.PlaneGeometry(0.24, 0.78);
    planeGeoA.translate(0, 0.39, 0);
    planeGeoA.rotateX(-Math.PI * 0.5);
    const planeGeoB = new THREE.PlaneGeometry(0.24, 0.78);
    planeGeoB.translate(0, 0.39, 0);
    planeGeoB.rotateX(-Math.PI * 0.5);
    planeGeoB.rotateZ(Math.PI * 0.5);

    const coneGeo = new THREE.ConeGeometry(0.085, 0.52, 8, 1, true);
    coneGeo.translate(0, 0.26, 0);
    coneGeo.rotateX(-Math.PI * 0.5);

    const coreGeo = new THREE.ConeGeometry(0.055, 0.28, 8, 1, true);
    coreGeo.translate(0, 0.14, 0);
    coreGeo.rotateX(-Math.PI * 0.5);

    this.geometries.push(planeGeoA, planeGeoB, coneGeo, coreGeo);

    for (const p of placements) {
      const root = new THREE.Group();
      root.position.set(p.x, p.y, p.z);
      root.rotation.set(p.pitch ?? 0, p.yaw, 0);
      root.visible = false;

      const outerMat = new THREE.MeshBasicMaterial({
        map: this.outerTex ?? undefined,
        color: this.isF1 ? 0x93c5fd : 0xff8a1a,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const coreMat = new THREE.MeshBasicMaterial({
        map: this.coreTex ?? undefined,
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      this.materials.push(outerMat, coreMat);

      const outerGroup = new THREE.Group();
      const qA = new THREE.Mesh(planeGeoA, outerMat);
      const qB = new THREE.Mesh(planeGeoB, outerMat);
      const outerCone = new THREE.Mesh(coneGeo, outerMat);
      outerGroup.add(qA, qB, outerCone);

      const innerCore = new THREE.Mesh(coreGeo, coreMat);
      root.add(outerGroup, innerCore);
      this.group.add(root);

      this.tips.push({
        root,
        outerGroup,
        innerCore,
        outerMat,
        coreMat,
        baseScale: p.scale ?? 1.0,
      });
    }
  }

  public triggerPulse(intensity: number, durationSec: number, kind: ExhaustFlameKind = 'overrun'): void {
    const clampedI = Math.max(0.15, Math.min(1.4, intensity));
    // Always prioritize stronger or fresh pulse so consecutive pops feel snappy and alive
    if (clampedI >= this.pulseIntensity * 0.72 || this.pulseRemaining <= 0.015) {
      this.pulseIntensity = clampedI;
      this.pulseDuration = Math.max(0.035, Math.min(0.24, durationSec));
      this.pulseRemaining = this.pulseDuration;
      this.pulseKind = kind;
    }
  }

  public update(dt: number): void {
    if (this.tips.length === 0) return;

    if (this.pulseRemaining <= 0) {
      for (const tip of this.tips) {
        if (tip.root.visible) tip.root.visible = false;
      }
      return;
    }

    this.pulseRemaining = Math.max(0, this.pulseRemaining - Math.max(0, dt));
    this.flickerPhase += Math.max(0.008, dt) * 64.0;
    const tNorm = this.pulseRemaining / Math.max(0.001, this.pulseDuration);
    const env = Math.pow(tNorm, 0.72) * this.pulseIntensity;
    const jitter = 0.82 + 0.34 * Math.abs(Math.sin(this.flickerPhase * 1.73));

    const isBlueKind = this.isF1 || this.pulseKind === 'limiter';
    const outerHex = isBlueKind
      ? 0x60a5fa
      : this.pulseKind === 'upshift'
        ? 0xff7b00
        : this.pulseKind === 'downshift'
          ? 0xff5a00
          : 0xff4500;

    for (let i = 0; i < this.tips.length; i++) {
      const tip = this.tips[i];
      tip.root.visible = true;
      const tipJitter = 0.88 + 0.24 * Math.sin(this.flickerPhase * 2.1 + i * 2.4);
      const lenScale = tip.baseScale * (0.36 + env * 0.78) * jitter * tipJitter;
      const radScale = tip.baseScale * (0.55 + env * 0.45) * (0.9 + 0.14 * Math.cos(this.flickerPhase * 3.1 + i));

      tip.outerGroup.scale.set(radScale, radScale, lenScale);
      tip.outerGroup.rotation.z = this.flickerPhase * 0.45 + i * 1.1;
      tip.innerCore.scale.set(radScale * 0.9, radScale * 0.9, Math.max(0.3, lenScale * 0.78));

      tip.outerMat.color.setHex(outerHex);
      tip.outerMat.opacity = Math.min(0.96, env * 0.95);
      tip.coreMat.opacity = Math.min(1.0, env * 1.1);
    }
  }

  private clearTips(): void {
    for (const tip of this.tips) {
      this.group.remove(tip.root);
    }
    this.tips.length = 0;
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.pulseRemaining = 0;
    this.pulseIntensity = 0;
  }

  public dispose(): void {
    this.clearTips();
    this.outerTex?.dispose();
    this.coreTex?.dispose();
    this.outerTex = null;
    this.coreTex = null;
  }
}
