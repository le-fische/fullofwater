import { roadLighting } from './road-lighting';
import * as THREE from 'three';

/**
 * Flush-mounted sculpted LED light signatures matching iconic real-world Hypercar
 * (Porsche 963, Ferrari 499P, Peugeot 9X8, Cadillac V-Series.R, BMW M Hybrid V8,
 * Toyota GR010, Acura ARX-06, Alpine A424, Lamborghini SC63) and 2026 F1 FIA rear
 * rain/ERS-harvest beacons across all 11 F1 cars.
 */
export class VehicleLightSignatureRig {
  public readonly group = new THREE.Group();
  private readonly frontMats: THREE.MeshStandardMaterial[] = [];
  private readonly rearMats: THREE.MeshStandardMaterial[] = [];
  private readonly rainMats: THREE.MeshStandardMaterial[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private pulseTime = 0;
  private isF1 = false;

  constructor() {
    this.group.name = 'Vehicle_Light_Signature_Rig';
  }

  private trackMat(color: number, emissive: number, baseIntensity: number): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({
      color,
      emissive,
      emissiveIntensity: baseIntensity,
      roughness: 0.12,
      metalness: 0.08,
    });
    this.materials.push(m);
    return m;
  }

  private addBar(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    rx = 0,
    ry = 0,
    rz = 0
  ): void {
    const g = new THREE.BoxGeometry(w, h, d);
    this.geometries.push(g);
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    this.group.add(mesh);
  }

  public attachForVehicle(
    vehicleId: string,
    category: string,
    modelBounds: THREE.Box3,
    hasImportedRearLights = false,
    hasImportedFrontLights = false
  ): void {
    this.clear();
    this.isF1 = category === 'f1';
    if (modelBounds.isEmpty()) return;

    const min = modelBounds.min;
    const max = modelBounds.max;
    const halfW = Math.max(0.5, (max.x - min.x) * 0.5);
    const rearZ = min.z;
    const frontZ = max.z;
    const baseY = min.y;
    const height = max.y - min.y;

    if (this.isF1) {
      // FIA central rear rain/ERS-harvest LED beacon + twin vertical rear-wing endplate flashing strips
      const rainMat = this.trackMat(0x7f1d1d, 0xff1111, 0.35);
      this.rainMats.push(rainMat);
      this.addBar(0.036, 0.115, 0.018, 0, baseY + 0.32, rearZ - 0.008, rainMat);
      for (const s of [-1, 1]) {
        this.addBar(0.014, 0.24, 0.014, s * (halfW * 0.54), baseY + 0.68, rearZ + 0.04, rainMat);
      }
      return;
    }

    if (category !== 'prototype') {
      // Skip duplicate traced box bars when the GLB already provides native sculpted rear brake/tail lights
      if (hasImportedRearLights) return;

      // Fallback flush rear LED brake-light signatures for GT3 / GT4 cars lacking native rear light meshes
      const rearMat = this.trackMat(0x991b1b, 0xff1a1a, 1.4);
      const rainMat = this.trackMat(0x7f1d1d, 0xff1111, 0.3);
      this.rearMats.push(rearMat);
      this.rainMats.push(rainMat);
      const gtDeckY = baseY + height * 0.60;
      const gtRearZ = rearZ + 0.015;
      if (vehicleId === 'porsche_911_rsr_19_992' || vehicleId === 'porsche_718_cayman_gt4_rs') {
        // Continuous Porsche crimson rear LED lightbar
        this.addBar(halfW * 1.62, 0.030, 0.022, 0, gtDeckY + 0.02, gtRearZ, rearMat);
      } else if (vehicleId === 'ford_mustang_gt3') {
        // Signature triple vertical tri-bar LED tail lamps
        for (const s of [-1, 1]) {
          for (let i = 0; i < 3; i++) {
            this.addBar(0.028, 0.15, 0.022, s * (halfW * 0.46 + i * 0.075), gtDeckY + 0.02, gtRearZ, rearMat);
          }
        }
      } else if (vehicleId === 'ferrari_296_gt3' || vehicleId === 'corvette_z06_gt3_r') {
        // Twin crisp horizontal rear LED quad-bars
        for (const s of [-1, 1]) {
          this.addBar(0.30, 0.036, 0.022, s * (halfW * 0.56), gtDeckY + 0.02, gtRearZ, rearMat);
          this.addBar(0.20, 0.024, 0.022, s * (halfW * 0.56), gtDeckY - 0.04, gtRearZ, rearMat);
        }
      } else if (vehicleId === 'bmw_m4_gt3') {
        // Wide L-shaped crimson rear LED blades
        for (const s of [-1, 1]) {
          this.addBar(0.38, 0.030, 0.022, s * (halfW * 0.58), gtDeckY, gtRearZ, rearMat);
          this.addBar(0.030, 0.13, 0.022, s * (halfW * 0.78), gtDeckY + 0.055, gtRearZ, rearMat);
        }
      } else {
        // Sleek wide twin rear LED brake bars (AMG GT3, Audi R8, Vantage, McLaren 720S, Supra GT4)
        for (const s of [-1, 1]) {
          this.addBar(0.42, 0.032, 0.022, s * (halfW * 0.58), gtDeckY + 0.02, gtRearZ, rearMat, 0, 0, s * -0.06);
        }
      }
      // Always include subtle center rain beacon / third brake strip when GLB lacked rear lights
      if (!hasImportedRearLights) {
        this.addBar(0.24, 0.022, 0.018, 0, gtDeckY + 0.10, gtRearZ, rearMat);
      }
      return;
    }

    const isHypercar = (category === 'prototype') && (
      vehicleId === 'porsche_963_lmdh' ||
      vehicleId === 'ferrari_499p' ||
      vehicleId === 'toyota_gr010' ||
      vehicleId === 'cadillac_v_series_r' ||
      vehicleId === 'bmw_m_hybrid_v8' ||
      vehicleId === 'acura_arx_06' ||
      vehicleId === 'alpine_a424' ||
      vehicleId === 'peugeot_9x8_2024' ||
      vehicleId === 'lamborghini_sc63'
    );

    // When a Hypercar GLB has both sculpted native front & rear light meshes bound, skip duplicate floating boxes.
    // Ferrari 499P omits its full-width horizontal red rear bar; Lamborghini SC63's thin rear Y-strips sit recessed behind Carbon1_Geo_lodA.
    if (
      isHypercar &&
      vehicleId !== 'ferrari_499p' &&
      vehicleId !== 'lamborghini_sc63' &&
      hasImportedFrontLights &&
      hasImportedRearLights
    ) {
      return;
    }

    const frontMat = this.trackMat(0xffffff, 0xe0f2fe, 1.35);
    const rearMat = this.trackMat(0x991b1b, 0xff1a1a, 1.5);
    const rainMat = this.trackMat(0x7f1d1d, 0xff1111, 0.25);
    if (!hasImportedFrontLights) this.frontMats.push(frontMat);
    this.rearMats.push(rearMat);
    this.rainMats.push(rainMat);

    const wSpan = halfW * 1.58;
    const deckY = baseY + height * 0.44;

    switch (vehicleId) {
      case 'porsche_963_lmdh': {
        if (!hasImportedRearLights) {
          this.addBar(wSpan * 0.96, 0.018, 0.02, 0, deckY + 0.04, rearZ + 0.06, rearMat);
        }
        if (!hasImportedFrontLights) {
          for (const s of [-1, 1]) {
            for (const ox of [-0.045, 0.045]) {
              for (const oy of [-0.025, 0.025]) {
                this.addBar(0.032, 0.018, 0.022, s * (halfW * 0.64) + ox, baseY + 0.40 + oy, frontZ - 0.36, frontMat);
              }
            }
          }
        }
        break;
      }
      case 'ferrari_499p': {
        // Real 499P GLB has sculpted front headlights (Object_138..142) and rear endplate rain LEDs (Object_35/36),
        // but omits Ferrari's signature full-width horizontal crimson LED blades inside the rear wing/deck channel.
        // Anchored flush to measured Object_147 rear body bounds (x[-0.92,0.92], y[0.48,0.61], z[-2.40,-2.11]).
        this.addBar(1.76, 0.018, 0.018, 0, 0.505, -2.385, rearMat);
        this.addBar(1.44, 0.014, 0.016, 0, 0.22, -2.28, rearMat);
        if (!hasImportedFrontLights) {
          for (const s of [-1, 1]) {
            this.addBar(0.24, 0.016, 0.022, s * (halfW * 0.62), baseY + 0.39, frontZ - 0.32, frontMat, 0, s * -0.18, s * 0.14);
          }
        }
        break;
      }
      case 'peugeot_9x8_2024': {
        // Iconic triple diagonal white lion-claw front DRLs + triple crimson rear lion claws
        for (const s of [-1, 1]) {
          for (let i = 0; i < 3; i++) {
            this.addBar(0.018, 0.105, 0.02, s * (halfW * 0.56 + i * 0.055), baseY + 0.42, frontZ - 0.34 - i * 0.03, frontMat, 0.25, 0, s * 0.22);
            this.addBar(0.018, 0.135, 0.02, s * (halfW * 0.48 + i * 0.075), deckY + 0.02, rearZ + 0.05, rearMat, 0, 0, s * -0.24);
          }
        }
        break;
      }
      case 'cadillac_v_series_r': {
        // Signature vertical front DRL blades + twin vertical crimson rear wing-endplate LED blades
        for (const s of [-1, 1]) {
          this.addBar(0.02, 0.24, 0.022, s * (halfW * 0.72), baseY + 0.40, frontZ - 0.28, frontMat, 0.22, 0, 0);
          this.addBar(0.02, 0.38, 0.022, s * (halfW * 0.90), deckY + 0.10, rearZ + 0.06, rearMat);
        }
        break;
      }
      case 'bmw_m_hybrid_v8': {
        // Illuminated twin kidney-grille perimeter white LED rings + L-shaped crimson rear LEDs
        for (const s of [-1, 1]) {
          const gx = s * 0.22;
          const gy = baseY + 0.34;
          const gz = frontZ - 0.08;
          this.addBar(0.30, 0.015, 0.018, gx, gy + 0.085, gz, frontMat);
          this.addBar(0.30, 0.015, 0.018, gx, gy - 0.085, gz, frontMat);
          this.addBar(0.015, 0.18, 0.018, gx + s * 0.145, gy, gz, frontMat);
          this.addBar(0.015, 0.18, 0.018, gx - s * 0.145, gy, gz, frontMat);
          // Rear L-blades
          this.addBar(0.42, 0.018, 0.02, s * (halfW * 0.62), deckY + 0.03, rearZ + 0.06, rearMat);
          this.addBar(0.018, 0.18, 0.02, s * (halfW * 0.84), deckY + 0.11, rearZ + 0.06, rearMat);
        }
        break;
      }
      case 'toyota_gr010': {
        // Swept twin crimson rear LED light strips + wide endurance front LED blades
        for (const s of [-1, 1]) {
          this.addBar(0.46, 0.02, 0.02, s * (halfW * 0.56), deckY + 0.04, rearZ + 0.06, rearMat, 0, 0, s * 0.08);
          this.addBar(0.26, 0.018, 0.022, s * (halfW * 0.66), baseY + 0.41, frontZ - 0.34, frontMat, 0, s * -0.15, 0);
        }
        this.addBar(0.028, 0.12, 0.018, 0, baseY + 0.30, rearZ + 0.02, rainMat);
        break;
      }
      case 'acura_arx_06': {
        // Chicane-shaped twin front DRL blades + sweeping full-width crimson rear LED bar
        this.addBar(wSpan * 0.94, 0.016, 0.02, 0, deckY + 0.05, rearZ + 0.06, rearMat);
        for (const s of [-1, 1]) {
          this.addBar(0.24, 0.016, 0.02, s * (halfW * 0.62), baseY + 0.39, frontZ - 0.30, frontMat, 0, 0, s * 0.25);
          this.addBar(0.14, 0.016, 0.02, s * (halfW * 0.74), baseY + 0.43, frontZ - 0.36, frontMat, 0, 0, s * -0.22);
        }
        break;
      }
      case 'alpine_a424': {
        // Distinctive chevron / A-arrow crimson rear LED blades + tri-LED front headlights
        for (const s of [-1, 1]) {
          this.addBar(0.22, 0.018, 0.02, s * (halfW * 0.62), deckY + 0.06, rearZ + 0.05, rearMat, 0, 0, s * 0.58);
          this.addBar(0.22, 0.018, 0.02, s * (halfW * 0.62), deckY - 0.02, rearZ + 0.05, rearMat, 0, 0, s * -0.58);
          for (let i = 0; i < 3; i++) {
            this.addBar(0.036, 0.016, 0.02, s * (halfW * 0.56 + i * 0.055), baseY + 0.40, frontZ - 0.32 - i * 0.02, frontMat);
          }
        }
        break;
      }
      case 'lamborghini_sc63': {
        // Exact rear Y-shaped crimson LED blades matching SC63 Light_Geo_lodA clusters (x=[±0.38..±0.96], y=[-0.09..0.30], z=-2.145)
        // nudged slightly aft so Carbon1_Geo_lodA never Z-occludes them into dotted pixels.
        for (const s of [-1, 1]) {
          this.addBar(0.28, 0.022, 0.022, s * 0.56, 0.115, -2.156, rearMat);
          this.addBar(0.26, 0.022, 0.022, s * 0.80, 0.215, -2.152, rearMat, 0, 0, s * 0.62);
          this.addBar(0.26, 0.022, 0.022, s * 0.80, 0.015, -2.152, rearMat, 0, 0, s * -0.62);
          if (!hasImportedFrontLights) {
            this.addBar(0.18, 0.016, 0.02, s * (halfW * 0.66), baseY + 0.40, frontZ - 0.30, frontMat);
            this.addBar(0.12, 0.016, 0.02, s * (halfW * 0.54), baseY + 0.44, frontZ - 0.30, frontMat, 0, 0, s * -0.62);
            this.addBar(0.12, 0.016, 0.02, s * (halfW * 0.54), baseY + 0.36, frontZ - 0.30, frontMat, 0, 0, s * 0.62);
          }
        }
        break;
      }
      case 'oreca_07_gibson': {
        // Real Oreca 07 GLB native ARX03_LIGHTS covers front headlamps and a small center rain light only.
        // Add authentic flush vertical outer rear-fender crimson LED brake/taillight blades + lower return.
        for (const s of [-1, 1]) {
          this.addBar(0.022, 0.24, 0.020, s * 0.88, 0.14, -2.055, rearMat);
          this.addBar(0.10, 0.018, 0.020, s * 0.84, 0.025, -2.055, rearMat);
        }
        if (!hasImportedRearLights) {
          this.addBar(0.028, 0.11, 0.018, 0, baseY + 0.30, rearZ + 0.02, rainMat);
        }
        break;
      }
      default: {
        // LMP2 / LMP3 clean twin rear endurance LED bars
        for (const s of [-1, 1]) {
          this.addBar(0.32, 0.018, 0.02, s * (halfW * 0.62), deckY + 0.02, rearZ + 0.05, rearMat);
        }
        this.addBar(0.028, 0.11, 0.018, 0, baseY + 0.30, rearZ + 0.02, rainMat);
        break;
      }
    }
  }

  public update(
    dt: number,
    isBraking: boolean,
    headlightsEnabled: boolean,
    flashOn: boolean,
    ersHarvesting: boolean,
    pitLimiterActive: boolean
  ): void {
    this.pulseTime += dt;
    const frontIntensity = (flashOn ? 6.5 : headlightsEnabled ? 3.8 : 1.15) * roadLighting.lens;
    for (const m of this.frontMats) {
      m.emissiveIntensity = frontIntensity;
    }

    const rearIntensity = isBraking ? 7.2 : headlightsEnabled ? 2.4 : 1.4;
    for (const m of this.rearMats) {
      m.emissiveIntensity = rearIntensity;
    }

    const shouldFlash = ersHarvesting || pitLimiterActive;
    const flashBlink = Math.sin(this.pulseTime * 26) > 0;
    const rainIntensity = shouldFlash ? (flashBlink ? 5.6 : 0.25) : isBraking ? 7.0 : 0.45;
    for (const m of this.rainMats) {
      m.emissiveIntensity = rainIntensity;
    }
  }

  public clear(): void {
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    for (const m of this.materials) m.dispose();
    for (const g of this.geometries) g.dispose();
    this.materials.length = 0;
    this.geometries.length = 0;
    this.frontMats.length = 0;
    this.rearMats.length = 0;
    this.rainMats.length = 0;
  }

  public dispose(): void {
    this.clear();
  }
}
