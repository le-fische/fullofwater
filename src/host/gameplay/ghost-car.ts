import * as THREE from 'three';
import { lerp } from '../../common/math';
import { VehicleRegistry } from '../../common/vehicle-registry';
import { buildVehicleWireframeGroup, getCachedVehicleTemplate, loadVehicleTemplate } from '../render/vehicle-model-cache';

export interface GhostKeyframe {
  timeMs: number;
  distanceM: number;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  steerRad: number;
}

/** Bump when a track's elevation mesh changes so old ghosts don't float/sink. */
const TRACK_TERRAIN_VERSION: Record<string, number> = {
  spa_francorchamps: 2,
  monza: 2,
  nordschleife: 3,
  gp_strecke: 3,
  '24h': 3,
};

function getExpectedTerrainVersion(trackId: string): number {
  return TRACK_TERRAIN_VERSION[trackId] ?? 1;
}

/**
 * Local Ghost Car Recording & Playback System.
 * Captures 30 Hz vehicle trajectory keyframes during each timed lap, promotes the fastest
 * valid lap to the active Ghost Car, persists to localStorage per circuit, and interpolates
 * a translucent holographic 3D ghost car in real time.
 */
export class GhostCarManager {
  public readonly meshGroup = new THREE.Group();
  private wheelGroups: THREE.Group[] = [];
  private currentRecording: GhostKeyframe[] = [];
  private bestLapRecording: GhostKeyframe[] = [];
  private bestLapDurationMs: number | null = null;
  private lastRecordTimeMs = -1000;
  private isEnabled = true;
  private currentTrackId = 'nordschleife';
  private vehicleId = 'porsche_911_rsr_19_992';
  private silhouetteVehicleId = 'porsche_911_rsr_19_992';
  private externalGhostActive = false;

  private ghostMaterials: THREE.Material[] = [];
  private ghostGeometries: THREE.BufferGeometry[] = [];
  private wireframeGroup = new THREE.Group();
  private fillGroup = new THREE.Group();
  private wireLineMaterial!: THREE.LineBasicMaterial;
  private holoFillMaterial!: THREE.MeshStandardMaterial;
  private hasVehicleSilhouette = false;
  private wireframeMode = true;
  private elevationValidator: ((distanceM: number, y: number) => boolean) | null = null;
  private tempPos0 = new THREE.Vector3();
  private tempPos1 = new THREE.Vector3();
  private tempQuat0 = new THREE.Quaternion();
  private tempQuat1 = new THREE.Quaternion();
  private interpolatedPos = new THREE.Vector3();
  private interpolatedQuat = new THREE.Quaternion();

  constructor(scene?: THREE.Scene, trackId = 'nordschleife', vehicleId = 'porsche_911_rsr_19_992') {
    this.currentTrackId = trackId;
    this.vehicleId = VehicleRegistry.getVehicle(vehicleId).id;
    this.silhouetteVehicleId = this.vehicleId;
    this.meshGroup.name = 'Local_Ghost_Car_Rig';
    this.meshGroup.visible = false;
    this.buildGhostCarMesh();
    this.upgradeToVehicleWireframe();
    if (scene) {
      scene.add(this.meshGroup);
    }
    this.loadFromStorage(trackId);
  }

  private buildGhostCarMesh(): void {
    // Wireframe silhouette overlay (non-occluding, Driftmas-style) + ultra-faint optional fill
    this.wireframeGroup.name = 'Ghost_Wireframe_Layer';
    this.fillGroup.name = 'Ghost_Fill_Layer';
    this.fillGroup.visible = false;
    this.meshGroup.add(this.fillGroup);
    this.meshGroup.add(this.wireframeGroup);

    const holoBodyMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      roughness: 0.15,
      metalness: 0.6,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const holoAccentMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    const holoWheelMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0369a1,
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const wireLineMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });

    this.wireLineMaterial = wireLineMat;
    this.holoFillMaterial = holoBodyMat;
    this.ghostMaterials.push(holoBodyMat, holoAccentMat, holoWheelMat, wireLineMat);

    const addPart = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      px: number,
      py: number,
      pz: number,
      targetWheelGroup?: THREE.Group
    ) => {
      this.ghostGeometries.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      const edgeGeo = new THREE.EdgesGeometry(geo, 18);
      this.ghostGeometries.push(edgeGeo);
      const lines = new THREE.LineSegments(edgeGeo, wireLineMat);

      if (targetWheelGroup) {
        mesh.position.set(px, py, pz);
        lines.position.set(px, py, pz);
        targetWheelGroup.add(lines);
      } else {
        mesh.position.set(px, py, pz);
        lines.position.set(px, py, pz);
        this.fillGroup.add(mesh);
        this.wireframeGroup.add(lines);
      }
    };

    // Lower chassis tub
    addPart(new THREE.BoxGeometry(1.92, 0.36, 4.46), holoBodyMat, 0, 0.22, 0);
    // Sculpted GT cabin greenhouse
    addPart(new THREE.BoxGeometry(1.38, 0.44, 1.95), holoBodyMat, 0, 0.62, -0.18);
    // Front splitter
    addPart(new THREE.BoxGeometry(1.96, 0.04, 0.45), holoAccentMat, 0, 0.06, 2.15);
    // Iconic RSR Swan-Neck Rear Wing
    addPart(new THREE.BoxGeometry(1.90, 0.04, 0.38), holoAccentMat, 0, 1.12, -2.05);

    const endplateGeo = new THREE.BoxGeometry(0.03, 0.32, 0.46);
    this.ghostGeometries.push(endplateGeo);
    const leftPlate = new THREE.Mesh(endplateGeo, holoAccentMat);
    leftPlate.position.set(-0.95, 1.08, -2.05);
    const rightPlate = new THREE.Mesh(endplateGeo, holoAccentMat);
    rightPlate.position.set(0.95, 1.08, -2.05);
    this.fillGroup.add(leftPlate, rightPlate);

    const plateEdgeGeo = new THREE.EdgesGeometry(endplateGeo, 18);
    this.ghostGeometries.push(plateEdgeGeo);
    const leftEdge = new THREE.LineSegments(plateEdgeGeo, wireLineMat);
    leftEdge.position.set(-0.95, 1.08, -2.05);
    const rightEdge = new THREE.LineSegments(plateEdgeGeo, wireLineMat);
    rightEdge.position.set(0.95, 1.08, -2.05);
    this.wireframeGroup.add(leftEdge, rightEdge);

    // 4 Ghost Wheels
    const wheelOffsets: [number, number, number][] = [
      [-0.85, 0.0, 1.40],
      [0.85, 0.0, 1.40],
      [-0.84, 0.0, -1.08],
      [0.84, 0.0, -1.08],
    ];
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.30, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelEdgeGeo = new THREE.EdgesGeometry(wheelGeo, 24);
    this.ghostGeometries.push(wheelGeo, wheelEdgeGeo);

    for (const [wx, wy, wz] of wheelOffsets) {
      const wg = new THREE.Group();
      wg.position.set(wx, wy, wz);
      const wl = new THREE.LineSegments(wheelEdgeGeo, wireLineMat);
      wg.add(wl);
      this.wheelGroups.push(wg);
      this.meshGroup.add(wg);
    }
  }

  public setVehicleId(vehicleId: string): void {
    const resolved = VehicleRegistry.getVehicle(vehicleId).id;
    if (this.vehicleId === resolved) return;
    this.vehicleId = resolved;
    this.silhouetteVehicleId = resolved;
    this.externalGhostActive = false;
    this.applyGhostColorScheme('pb');
    this.currentRecording = [];
    this.bestLapRecording = [];
    this.bestLapDurationMs = null;
    this.lastRecordTimeMs = -1000;
    this.meshGroup.visible = false;
    this.upgradeToVehicleWireframe(resolved);
    this.loadFromStorage(this.currentTrackId);
  }

  private applyGhostColorScheme(mode: 'pb' | 'wr' | 'rival'): void {
    if (mode === 'wr') {
      this.wireLineMaterial.color.setHex(0xfbbf24);
      this.holoFillMaterial.color.setHex(0xf59e0b);
      this.holoFillMaterial.emissive.setHex(0xb45309);
      this.holoFillMaterial.opacity = 0.42;
      if (this.ghostMaterials[1] instanceof THREE.MeshBasicMaterial) {
        this.ghostMaterials[1].color.setHex(0xfde047);
      }
      return;
    }
    if (mode === 'rival') {
      this.wireLineMaterial.color.setHex(0xc084fc);
      this.holoFillMaterial.color.setHex(0xa855f7);
      this.holoFillMaterial.emissive.setHex(0x7e22ce);
      this.holoFillMaterial.opacity = 0.38;
      if (this.ghostMaterials[1] instanceof THREE.MeshBasicMaterial) {
        this.ghostMaterials[1].color.setHex(0xd8b4fe);
      }
      return;
    }
    this.wireLineMaterial.color.setHex(0x7dd3fc);
    this.holoFillMaterial.color.setHex(0x38bdf8);
    this.holoFillMaterial.emissive.setHex(0x0284c7);
    this.holoFillMaterial.opacity = 0.24;
    if (this.ghostMaterials[1] instanceof THREE.MeshBasicMaterial) {
      this.ghostMaterials[1].color.setHex(0x7dd3fc);
    }
  }

  private upgradeToVehicleWireframe(targetVehicleId = this.silhouetteVehicleId): void {
    const cached = getCachedVehicleTemplate(targetVehicleId);
    if (cached) {
      this.applyVehicleTemplateToGhost(cached, targetVehicleId);
      return;
    }
    if (typeof window === 'undefined') return;
    const requestedVehicleId = targetVehicleId;
    loadVehicleTemplate(requestedVehicleId)
      .then((template) => {
        if (this.silhouetteVehicleId === requestedVehicleId) {
          this.applyVehicleTemplateToGhost(template, requestedVehicleId);
        }
      })
      .catch(() => {
        // Keep primitive wireframe only if GLB fails to load
      });
  }

  /**
   * Replaces primitive box ghost parts with crisp LineSegments extracted from the real
   * Porsche 911 GT3 RS (992) GLB geometry.
   */
  public applyPorscheTemplateToGhost(template: THREE.Group): void {
    this.applyVehicleTemplateToGhost(template);
  }

  public applyVehicleTemplateToGhost(
    template: THREE.Group,
    targetVehicleId = this.silhouetteVehicleId
  ): void {
    const { wireframeGroup, fillGroup } = buildVehicleWireframeGroup(
      template,
      VehicleRegistry.getVehicle(targetVehicleId),
      this.wireLineMaterial,
      this.holoFillMaterial,
      28
    );
    if (wireframeGroup.children.length === 0) return;

    this.wireframeGroup.clear();
    this.fillGroup.clear();
    for (const wg of this.wheelGroups) {
      wg.visible = false;
    }

    this.wireframeGroup.add(wireframeGroup);
    this.fillGroup.add(fillGroup);

    wireframeGroup.traverse((child) => {
      if (child instanceof THREE.LineSegments && child.geometry) {
        this.ghostGeometries.push(child.geometry);
      }
    });
    this.hasVehicleSilhouette = true;
  }

  public hasPorscheWireframe(): boolean {
    return this.hasVehicleSilhouette && this.vehicleId === 'porsche_911_rsr_19_992';
  }

  public hasVehicleWireframe(): boolean {
    return this.hasVehicleSilhouette;
  }

  public setWireframeMode(enabled: boolean): void {
    this.wireframeMode = enabled;
    this.wireframeGroup.visible = true;
    this.fillGroup.visible = !enabled;
  }

  public isWireframeMode(): boolean {
    return this.wireframeMode;
  }

  public setTrackId(trackId: string): void {
    this.currentTrackId = trackId;
    this.externalGhostActive = false;
    this.silhouetteVehicleId = this.vehicleId;
    this.applyGhostColorScheme('pb');
    this.currentRecording = [];
    this.bestLapRecording = [];
    this.bestLapDurationMs = null;
    this.lastRecordTimeMs = -1000;
    this.meshGroup.visible = false;
    this.upgradeToVehicleWireframe(this.vehicleId);
    this.loadFromStorage(trackId);
  }

  public setTrackKey(trackKey: string): void {
    this.setTrackId(trackKey);
  }

  public startLapRecording(): void {
    this.resetCurrentLap();
  }

  public setEnabled(enabled: boolean): void {
    this.isEnabled = enabled;
    if (!enabled) {
      this.meshGroup.visible = false;
    }
  }

  public setPlaybackEnabled(enabled: boolean): void {
    this.setEnabled(enabled);
  }

  public isGhostEnabled(): boolean {
    return this.isEnabled;
  }

  public isPlaybackEnabled(): boolean {
    return this.isEnabled;
  }

  public toggleEnabled(): boolean {
    this.setEnabled(!this.isEnabled);
    return this.isEnabled;
  }

  public hasBestGhost(): boolean {
    return this.bestLapRecording.length >= 2;
  }

  public getBestLapDurationMs(): number | null {
    return this.bestLapDurationMs;
  }

  public getBestLapFrameCount(): number {
    return this.bestLapRecording.length;
  }

  public getCurrentRecordingCount(): number {
    return this.currentRecording.length;
  }

  /**
   * Records a vehicle state sample at ~30 Hz during an active timed lap.
   */
  public recordSample(
    lapTimeMs: number,
    distanceM: number,
    position: { x: number; y: number; z: number } | [number, number, number],
    rotation: { x: number; y: number; z: number; w: number } | [number, number, number, number],
    steerRad = 0,
    _wheelSpinRad = 0
  ): void {
    if (lapTimeMs < 0) return;

    // Detect lap reset / new lap start
    if (lapTimeMs < this.lastRecordTimeMs - 500) {
      this.currentRecording = [];
      this.lastRecordTimeMs = -1000;
    }

    // Sample at 30 Hz (every 33 ms)
    if (lapTimeMs - this.lastRecordTimeMs < 32 && this.currentRecording.length > 0) {
      return;
    }

    const px = Array.isArray(position) ? position[0] : position.x;
    const py = Array.isArray(position) ? position[1] : position.y;
    const pz = Array.isArray(position) ? position[2] : position.z;

    const rx = Array.isArray(rotation) ? rotation[0] : rotation.x;
    const ry = Array.isArray(rotation) ? rotation[1] : rotation.y;
    const rz = Array.isArray(rotation) ? rotation[2] : rotation.z;
    const rw = Array.isArray(rotation) ? rotation[3] : rotation.w;

    this.lastRecordTimeMs = lapTimeMs;
    this.currentRecording.push({
      timeMs: Math.round(lapTimeMs),
      distanceM: Number(distanceM.toFixed(2)),
      x: Number(px.toFixed(3)),
      y: Number(py.toFixed(3)),
      z: Number(pz.toFixed(3)),
      qx: Number(rx.toFixed(4)),
      qy: Number(ry.toFixed(4)),
      qz: Number(rz.toFixed(4)),
      qw: Number(rw.toFixed(4)),
      steerRad: Number(steerRad.toFixed(3)),
    });
  }

  /**
   * Called when a lap completes. If valid and faster than previous best, promotes recording to Ghost Car.
   */
  public commitLap(lapDurationMs: number, isValid: boolean): boolean {
    const recorded = this.currentRecording;
    this.currentRecording = [];
    this.lastRecordTimeMs = -1000;

    if (!isValid || recorded.length < 2) {
      return false;
    }

    if (this.externalGhostActive) {
      // Keep the rival/WR ghost active while still updating the player's own PB in localStorage
      const expectedVersion = getExpectedTerrainVersion(this.currentTrackId);
      let storedBestMs: number | null = null;
      try {
        if (typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem(this.getStorageKey());
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.terrainVersion === expectedVersion && Number.isFinite(parsed.durationMs)) {
              storedBestMs = parsed.durationMs;
            }
          }
        }
      } catch {
        // Ignore storage read errors
      }
      if (storedBestMs === null || lapDurationMs < storedBestMs) {
        this.saveFramesToStorage(lapDurationMs, recorded);
        return true;
      }
      return false;
    }

    if (this.bestLapDurationMs === null || lapDurationMs < this.bestLapDurationMs) {
      this.bestLapDurationMs = lapDurationMs;
      this.bestLapRecording = recorded;
      this.saveToStorage();
      return true;
    }

    return false;
  }

  public onLapCompleted(lapDurationMs: number, isValid: boolean): boolean {
    return this.commitLap(lapDurationMs, isValid);
  }

  /**
   * Phase I: Loads a cloud World Record or community ghost trajectory directly into playback.
   */
  public setElevationValidator(
    validator: ((distanceM: number, y: number) => boolean) | null
  ): void {
    this.elevationValidator = validator;
    if (this.elevationValidator && this.bestLapRecording.length >= 2) {
      if (!this.validateFramesElevation(this.bestLapRecording)) {
        this.bestLapRecording = [];
        this.bestLapDurationMs = null;
        this.meshGroup.visible = false;
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(this.getStorageKey());
          }
        } catch {
          // Ignore storage errors
        }
      }
    }
  }

  private validateFramesElevation(frames: GhostKeyframe[]): boolean {
    if (!this.elevationValidator || frames.length < 2) return true;
    const stride = Math.max(1, Math.floor(frames.length / 20));
    let checked = 0;
    let bad = 0;
    for (let i = 0; i < frames.length; i += stride) {
      checked++;
      if (!this.elevationValidator(frames[i].distanceM, frames[i].y)) {
        bad++;
      }
    }
    return checked === 0 || bad / checked <= 0.15;
  }

  public loadExternalGhost(
    lapDurationMs: number,
    frames: GhostKeyframe[],
    isWorldRecord = true,
    ghostVehicleId?: string
  ): boolean {
    if (!frames || frames.length < 2) return false;
    if (!this.validateFramesElevation(frames)) {
      console.warn(`[GhostCar] Rejected stale external ghost for ${this.currentTrackId} (elevation mismatch vs current mesh)`);
      return false;
    }
    this.externalGhostActive = true;
    this.bestLapDurationMs = lapDurationMs;
    this.bestLapRecording = frames;
    this.isEnabled = true;
    this.applyGhostColorScheme(isWorldRecord ? 'wr' : 'rival');
    if (ghostVehicleId && VehicleRegistry.hasVehicle(ghostVehicleId)) {
      const targetSilhouette = VehicleRegistry.getVehicle(ghostVehicleId).id;
      if (this.silhouetteVehicleId !== targetSilhouette) {
        this.silhouetteVehicleId = targetSilhouette;
        this.upgradeToVehicleWireframe(targetSilhouette);
      }
    }
    return true;
  }

  public clearExternalGhost(): void {
    const hadRivalSilhouette = this.silhouetteVehicleId !== this.vehicleId;
    this.externalGhostActive = false;
    this.silhouetteVehicleId = this.vehicleId;
    this.bestLapDurationMs = null;
    this.bestLapRecording = [];
    this.meshGroup.visible = false;
    this.applyGhostColorScheme('pb');
    if (hadRivalSilhouette) {
      this.upgradeToVehicleWireframe(this.vehicleId);
    }
    this.loadFromStorage(this.currentTrackId);
  }

  public isExternalGhostActive(): boolean {
    return this.externalGhostActive;
  }

  public getCurrentLapRecording(): GhostKeyframe[] {
    return [...this.currentRecording];
  }

  public getBestRecording(): GhostKeyframe[] {
    return [...this.bestLapRecording];
  }

  public updatePlayback(lapTimeMs: number): void {
    this.sampleGhostAtTime(lapTimeMs);
  }

  public samplePoseAtTime(lapTimeMs: number): {
    pos: [number, number, number];
    quat: [number, number, number, number];
    distanceM: number;
    steerRad: number;
  } | null {
    const res = this.sampleGhostAtTime(lapTimeMs);
    if (!res) return null;
    return {
      pos: [res.position.x, res.position.y, res.position.z],
      quat: [res.quaternion.x, res.quaternion.y, res.quaternion.z, res.quaternion.w],
      distanceM: res.distanceM,
      steerRad: res.steerRad,
    };
  }

  /**
   * Interpolates the Ghost Car pose at `lapTimeMs` and updates its 3D mesh transform.
   */
  public sampleGhostAtTime(lapTimeMs: number): {
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
    distanceM: number;
    steerRad: number;
  } | null {
    if (!this.isEnabled || this.bestLapRecording.length < 2 || lapTimeMs <= 0) {
      this.meshGroup.visible = false;
      return null;
    }

    const frames = this.bestLapRecording;
    const totalFrames = frames.length;
    const maxTime = frames[totalFrames - 1].timeMs;

    if (lapTimeMs > maxTime + 1500) {
      this.meshGroup.visible = false;
      return null;
    }

    // Binary search for surrounding keyframes [i0, i1]
    let low = 0;
    let high = totalFrames - 1;
    while (low < high - 1) {
      const mid = (low + high) >> 1;
      if (frames[mid].timeMs <= lapTimeMs) {
        low = mid;
      } else {
        high = mid;
      }
    }

    const f0 = frames[low];
    const f1 = frames[high];
    const span = Math.max(1, f1.timeMs - f0.timeMs);
    const alpha = Math.max(0, Math.min(1, (lapTimeMs - f0.timeMs) / span));

    this.tempPos0.set(f0.x, f0.y, f0.z);
    this.tempPos1.set(f1.x, f1.y, f1.z);
    this.interpolatedPos.lerpVectors(this.tempPos0, this.tempPos1, alpha);

    this.tempQuat0.set(f0.qx, f0.qy, f0.qz, f0.qw);
    this.tempQuat1.set(f1.qx, f1.qy, f1.qz, f1.qw);
    this.interpolatedQuat.slerpQuaternions(this.tempQuat0, this.tempQuat1, alpha);

    const distanceM = lerp(f0.distanceM, f1.distanceM, alpha);
    const steerRad = lerp(f0.steerRad, f1.steerRad, alpha);

    this.meshGroup.visible = true;
    this.meshGroup.position.copy(this.interpolatedPos);
    this.meshGroup.quaternion.copy(this.interpolatedQuat);

    // Rotate front ghost wheels with steer angle
    if (this.wheelGroups.length >= 2) {
      this.wheelGroups[0].rotation.y = steerRad;
      this.wheelGroups[1].rotation.y = steerRad;
    }

    return {
      position: this.interpolatedPos,
      quaternion: this.interpolatedQuat,
      distanceM,
      steerRad,
    };
  }

  /**
   * Phase 5 Step 5.6: Returns current world position of active personal best ghost car
   * for radar minimap and cockpit micro-radar rendering.
   */
  public getCurrentPosition(): THREE.Vector3 | null {
    if (!this.isEnabled || !this.meshGroup.visible || !this.hasBestGhost()) {
      return null;
    }
    return this.interpolatedPos.clone();
  }

  public resetCurrentLap(): void {
    this.currentRecording = [];
    this.lastRecordTimeMs = -1000;
    this.meshGroup.visible = false;
  }

  private getStorageKey(trackId = this.currentTrackId, vehicleId = this.vehicleId): string {
    return `ghost_best_${trackId}_${vehicleId}`;
  }

  private saveToStorage(): void {
    this.saveFramesToStorage(this.bestLapDurationMs, this.bestLapRecording);
  }

  private saveFramesToStorage(durationMs: number | null, frames: GhostKeyframe[]): void {
    try {
      if (typeof localStorage === 'undefined' || frames.length < 2) return;
      // Sub-sample if huge to stay well under localStorage quota
      const step = Math.max(1, Math.ceil(frames.length / 1800));
      const compact = frames.filter((_, idx) => idx % step === 0 || idx === frames.length - 1);
      const payload = JSON.stringify({
        durationMs,
        terrainVersion: getExpectedTerrainVersion(this.currentTrackId),
        frames: compact,
      });
      localStorage.setItem(this.getStorageKey(), payload);
    } catch {
      // Ignore storage quota errors in headless or private browsing
    }
  }

  private loadFromStorage(trackId: string): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const key = this.getStorageKey(trackId, this.vehicleId);
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const expectedVersion = getExpectedTerrainVersion(trackId);
      if (!parsed || parsed.terrainVersion !== expectedVersion) {
        localStorage.removeItem(key);
        return;
      }
      if (Array.isArray(parsed.frames)) {
        const sanitized = (parsed.frames as GhostKeyframe[]).filter(
          (frame, idx) => idx > 3 || !(frame.timeMs <= 50 && frame.distanceM > 250)
        );
        if (sanitized.length >= 2 && this.validateFramesElevation(sanitized)) {
          this.bestLapDurationMs = parsed.durationMs;
          this.bestLapRecording = sanitized;
        } else {
          localStorage.removeItem(key);
        }
      }
    } catch {
      // Ignore parse errors
    }
  }

  public dispose(): void {
    if (this.meshGroup.parent) {
      this.meshGroup.parent.remove(this.meshGroup);
    }
    for (const geo of this.ghostGeometries) {
      geo.dispose();
    }
    this.ghostGeometries = [];
    for (const mat of this.ghostMaterials) {
      mat.dispose();
    }
  }
}
