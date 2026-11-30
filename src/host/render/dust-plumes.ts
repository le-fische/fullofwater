import * as THREE from 'three';
import { WheelState } from '../physics/raycast-vehicle';

export interface DustPlumeUpdateParams {
  dt: number;
  wheels: ReadonlyArray<WheelState>;
  carVelocityWorld: THREE.Vector3;
  speedKmh: number;
  isOffTrack: boolean;
  ambientTrackWetness: number;
  cameraQuaternion: THREE.Quaternion;
  cameraForward: THREE.Vector3;
  sunDirection: THREE.Vector3;
  sunElevation: number;
  sunColor: THREE.Color;
}

/**
 * Generates a soft-alpha radial particle puff sprite DataTexture (DOM-free).
 */
function createPuffSpriteTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const radial = Math.max(0.0, 1.0 - r);
      const soft = Math.pow(radial, 1.85);
      const alpha = Math.min(255, Math.max(0, Math.round(soft * 255)));

      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = alpha;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Phase 5B Step 5B.5: Pooled InstancedMesh emitter for rear-tire gravel dust,
 * tarmac slip smoke, and wet track spray plumes with golden-hour sun backlighting.
 */
export class TireDustPlumeSystem {
  public readonly instancedMesh: THREE.InstancedMesh;

  private readonly scene: THREE.Scene;
  private readonly poolCapacity: number;
  private effectiveCap: number;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly puffTexture: THREE.DataTexture;

  // Structure-of-arrays particle state (zero per-frame heap allocation)
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly age: Float32Array;
  private readonly maxAge: Float32Array;
  private readonly startScale: Float32Array;
  private readonly endScale: Float32Array;
  private readonly baseR: Float32Array;
  private readonly baseG: Float32Array;
  private readonly baseB: Float32Array;
  private readonly alive: Uint8Array;

  private emitAccumulator = 0;
  private nextSlot = 0;
  private activeCount = 0;

  // Reusable scratch objects
  private readonly scratchMatrix = new THREE.Matrix4();
  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchScale = new THREE.Vector3();
  private readonly scratchColor = new THREE.Color();
  private readonly scratchSunGlow = new THREE.Color();
  private readonly scratchCamFwd = new THREE.Vector3();
  private readonly scratchSunDir = new THREE.Vector3();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene: THREE.Scene, poolCapacity = 180) {
    this.scene = scene;
    this.poolCapacity = Math.max(16, poolCapacity);
    this.effectiveCap = this.poolCapacity;

    this.px = new Float32Array(this.poolCapacity);
    this.py = new Float32Array(this.poolCapacity);
    this.pz = new Float32Array(this.poolCapacity);
    this.vx = new Float32Array(this.poolCapacity);
    this.vy = new Float32Array(this.poolCapacity);
    this.vz = new Float32Array(this.poolCapacity);
    this.age = new Float32Array(this.poolCapacity);
    this.maxAge = new Float32Array(this.poolCapacity);
    this.startScale = new Float32Array(this.poolCapacity);
    this.endScale = new Float32Array(this.poolCapacity);
    this.baseR = new Float32Array(this.poolCapacity);
    this.baseG = new Float32Array(this.poolCapacity);
    this.baseB = new Float32Array(this.poolCapacity);
    this.alive = new Uint8Array(this.poolCapacity);

    this.puffTexture = createPuffSpriteTexture();
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.material = new THREE.MeshBasicMaterial({
      map: this.puffTexture,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.instancedMesh = new THREE.InstancedMesh(this.geometry, this.material, this.poolCapacity);
    this.instancedMesh.name = 'Tire_Dust_Plumes_Instanced';
    this.instancedMesh.frustumCulled = false;
    this.instancedMesh.renderOrder = 15;

    for (let i = 0; i < this.poolCapacity; i++) {
      this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
      this.instancedMesh.setColorAt(i, this.scratchColor.setRGB(0.8, 0.8, 0.8));
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }

    this.scene.add(this.instancedMesh);
  }

  public getPoolCapacity(): number {
    return this.poolCapacity;
  }

  public getEffectiveCap(): number {
    return this.effectiveCap;
  }

  public getActiveParticleCount(): number {
    return this.activeCount;
  }

  public setMaxActiveParticles(cap: number): void {
    this.effectiveCap = Math.max(0, Math.min(this.poolCapacity, Math.floor(cap)));
  }

  public update(params: DustPlumeUpdateParams): void {
    const dt = Math.max(0, Math.min(0.1, params.dt));
    const speedKmh = Math.abs(params.speedKmh);
    const wetness = Math.max(0, Math.min(1, params.ambientTrackWetness));

    // 1. Compute golden-hour backlighting factor
    if (params.cameraForward.lengthSq() > 0.0001) {
      this.scratchCamFwd.copy(params.cameraForward).normalize();
    } else {
      this.scratchCamFwd.set(0, 0, 1);
    }
    if (params.sunDirection.lengthSq() > 0.0001) {
      this.scratchSunDir.copy(params.sunDirection).normalize();
    } else {
      this.scratchSunDir.set(0, 1, 0);
    }

    const sunAxisAlign = Math.abs(this.scratchCamFwd.dot(this.scratchSunDir));
    const goldenWindow = Math.max(
      0,
      Math.min(1, 1.0 - Math.abs(params.sunElevation - 0.06) / 0.34)
    );
    const backlight = sunAxisAlign * goldenWindow;
    const nightDim = params.sunElevation < -0.15 ? 0.28 : 1.0;

    this.scratchSunGlow.copy(params.sunColor).multiplyScalar(1.15);

    // 2. Step existing particles
    let liveCount = 0;
    for (let i = 0; i < this.poolCapacity; i++) {
      if (this.alive[i] === 0) continue;

      this.age[i] += dt;
      if (this.age[i] >= this.maxAge[i]) {
        this.alive[i] = 0;
        this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }

      const lifeT = this.age[i] / this.maxAge[i];
      const drag = Math.max(0, 1.0 - dt * 2.4);
      this.vx[i] *= drag;
      this.vz[i] *= drag;
      this.vy[i] = this.vy[i] * drag + dt * 0.85; // Gentle wake uplift

      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;

      const fade = (1.0 - lifeT) * (1.0 - lifeT);
      const scale =
        (this.startScale[i] + (this.endScale[i] - this.startScale[i]) * lifeT) *
        (0.35 + 0.65 * Math.sqrt(fade));

      this.scratchPos.set(this.px[i], this.py[i], this.pz[i]);
      this.scratchScale.set(scale, scale, scale);
      this.scratchMatrix.compose(this.scratchPos, params.cameraQuaternion, this.scratchScale);
      this.instancedMesh.setMatrixAt(i, this.scratchMatrix);

      const tintMix = backlight * 0.72;
      const r = (this.baseR[i] + (this.scratchSunGlow.r - this.baseR[i]) * tintMix) * nightDim * (0.4 + 0.6 * fade);
      const g = (this.baseG[i] + (this.scratchSunGlow.g - this.baseG[i]) * tintMix) * nightDim * (0.4 + 0.6 * fade);
      const b = (this.baseB[i] + (this.scratchSunGlow.b - this.baseB[i]) * tintMix) * nightDim * (0.4 + 0.6 * fade);
      this.scratchColor.setRGB(r, g, b);
      this.instancedMesh.setColorAt(i, this.scratchColor);

      liveCount++;
    }

    // 3. Emit new puffs from rear driven wheel contact patches
    let maxEmitRate = 0;
    let dominantSlip = 0;
    for (let wIdx = 0; wIdx < params.wheels.length; wIdx++) {
      const w = params.wheels[wIdx];
      if (!w.isDriven || !w.isInContact) continue;

      const slipMag = Math.min(
        1.0,
        Math.abs(w.slipRatio) * 1.6 + Math.abs(w.slipAngleRad) * 2.2
      );
      if (slipMag > dominantSlip) dominantSlip = slipMag;

      const speedNorm = Math.max(0, Math.min(1, (speedKmh - 20.0) / 180.0));
      const wetRate = wetness > 0.05 && speedKmh > 30.0 ? wetness * speedNorm * 68.0 : 0.0;
      const offTrackRate = params.isOffTrack && speedKmh > 15.0 ? (0.35 + speedNorm * 0.65) * 62.0 : 0.0;
      const slipRate = slipMag > 0.22 && speedKmh > 20.0 ? (slipMag - 0.22) * 58.0 : 0.0;

      const wheelRate = wetRate + offTrackRate + slipRate;
      if (wheelRate > maxEmitRate) maxEmitRate = wheelRate;
    }

    if (maxEmitRate > 0 && dt > 0 && liveCount < this.effectiveCap) {
      this.emitAccumulator += maxEmitRate * dt;
      const toSpawn = Math.min(Math.floor(this.emitAccumulator), this.effectiveCap - liveCount);
      if (toSpawn > 0) {
        this.emitAccumulator -= toSpawn;

        const drivenWheels = params.wheels.filter((w) => w.isDriven && w.isInContact);
        for (let s = 0; s < toSpawn && drivenWheels.length > 0; s++) {
          const wheel = drivenWheels[s % drivenWheels.length];
          const slot = this.findFreeSlot();
          if (slot === -1) break;

          const jitterX = (Math.random() - 0.5) * 0.35;
          const jitterZ = (Math.random() - 0.5) * 0.35;

          this.px[slot] = wheel.contactPointWorld[0] + jitterX;
          this.py[slot] = wheel.contactPointWorld[1] + 0.16 + Math.random() * 0.12;
          this.pz[slot] = wheel.contactPointWorld[2] + jitterZ;

          this.vx[slot] = -params.carVelocityWorld.x * 0.12 + (Math.random() - 0.5) * 1.6;
          this.vy[slot] = 0.65 + Math.random() * 0.9 + wetness * 0.7;
          this.vz[slot] = -params.carVelocityWorld.z * 0.12 + (Math.random() - 0.5) * 1.6;

          this.age[slot] = 0;
          this.maxAge[slot] = 0.65 + Math.random() * 0.55;
          this.startScale[slot] = 0.42 + dominantSlip * 0.25;
          this.endScale[slot] = 1.65 + (speedKmh / 260.0) * 1.45;

          if (wetness > 0.15 && !params.isOffTrack) {
            // Fine misty wet spray
            this.baseR[slot] = 0.78;
            this.baseG[slot] = 0.84;
            this.baseB[slot] = 0.90;
          } else if (params.isOffTrack) {
            // Warm Eifel gravel/dirt plume
            this.baseR[slot] = 0.64;
            this.baseG[slot] = 0.56;
            this.baseB[slot] = 0.44;
          } else {
            // Tarmac tire smoke
            this.baseR[slot] = 0.72;
            this.baseG[slot] = 0.73;
            this.baseB[slot] = 0.76;
          }

          this.alive[slot] = 1;
          this.scratchPos.set(this.px[slot], this.py[slot], this.pz[slot]);
          this.scratchScale.set(this.startScale[slot], this.startScale[slot], this.startScale[slot]);
          this.scratchMatrix.compose(this.scratchPos, params.cameraQuaternion, this.scratchScale);
          this.instancedMesh.setMatrixAt(slot, this.scratchMatrix);

          const tintMix = backlight * 0.72;
          const r = (this.baseR[slot] + (this.scratchSunGlow.r - this.baseR[slot]) * tintMix) * nightDim;
          const g = (this.baseG[slot] + (this.scratchSunGlow.g - this.baseG[slot]) * tintMix) * nightDim;
          const b = (this.baseB[slot] + (this.scratchSunGlow.b - this.baseB[slot]) * tintMix) * nightDim;
          this.scratchColor.setRGB(r, g, b);
          this.instancedMesh.setColorAt(slot, this.scratchColor);

          liveCount++;
        }
      }
    } else if (maxEmitRate <= 0) {
      this.emitAccumulator = 0;
    }

    this.activeCount = liveCount;
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }
  }

  private findFreeSlot(): number {
    for (let offset = 0; offset < this.poolCapacity; offset++) {
      const idx = (this.nextSlot + offset) % this.poolCapacity;
      if (this.alive[idx] === 0) {
        this.nextSlot = (idx + 1) % this.poolCapacity;
        return idx;
      }
    }
    return -1;
  }

  public getAverageParticleColor(out = new THREE.Color()): THREE.Color {
    if (this.activeCount === 0) {
      return out.setRGB(0, 0, 0);
    }
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let n = 0;
    for (let i = 0; i < this.poolCapacity; i++) {
      if (this.alive[i] === 1) {
        this.instancedMesh.getColorAt(i, this.scratchColor);
        sr += this.scratchColor.r;
        sg += this.scratchColor.g;
        sb += this.scratchColor.b;
        n++;
      }
    }
    if (n === 0) return out.setRGB(0, 0, 0);
    return out.setRGB(sr / n, sg / n, sb / n);
  }

  public reset(): void {
    this.emitAccumulator = 0;
    this.activeCount = 0;
    this.alive.fill(0);
    for (let i = 0; i < this.poolCapacity; i++) {
      this.instancedMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.scene.remove(this.instancedMesh);
    this.instancedMesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
    this.puffTexture.dispose();
  }
}
