import * as THREE from 'three';
import { VehicleRegistry } from '../../common/vehicle-registry';
import { onboardBank, recordedLoop } from './onboard-grains';
import { recordingConfig } from '../../common/recorded-audio';
import { resolveVehicleAudioManifest } from '../../common/vehicle-audio';

const SPEED_OF_SOUND_M_S = 343.0;

/**
 * Computes classic radial Doppler pitch ratio: f' / f = c / (c - v_radial)
 * where v_radial > 0 means source and listener are approaching each other.
 */
export function computeDopplerRatio(
  listenerPos: { x: number; y: number; z: number },
  listenerVel: { x: number; y: number; z: number },
  sourcePos: { x: number; y: number; z: number },
  sourceVel: { x: number; y: number; z: number },
  minRatio = 0.75,
  maxRatio = 1.35
): number {
  const dx = listenerPos.x - sourcePos.x;
  const dy = listenerPos.y - sourcePos.y;
  const dz = listenerPos.z - sourcePos.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.05) return 1.0;

  const nx = dx / dist;
  const ny = dy / dist;
  const nz = dz / dist;

  // Relative velocity of source toward listener along line of sight
  const vSourceToward = sourceVel.x * nx + sourceVel.y * ny + sourceVel.z * nz;
  const vListenerToward = -(listenerVel.x * nx + listenerVel.y * ny + listenerVel.z * nz);

  const num = SPEED_OF_SOUND_M_S + Math.max(-90, Math.min(90, vListenerToward));
  const den = Math.max(120, SPEED_OF_SOUND_M_S - Math.max(-110, Math.min(110, vSourceToward)));
  return Math.max(minRatio, Math.min(maxRatio, num / den));
}

export interface SpatialBasis {
  position: { x: number; y: number; z: number };
  forward: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
}

/**
 * Computes Web Audio AudioListener basis vectors directly from a Three.js camera pose.
 * Free Look automatically rotates the entire 3D soundstage around the driver's head!
 */
export function computeListenerBasis(
  cameraPos: THREE.Vector3,
  cameraQuat: THREE.Quaternion,
  outForward?: THREE.Vector3,
  outUp?: THREE.Vector3
): SpatialBasis {
  const fwd = (outForward ?? new THREE.Vector3()).set(0, 0, -1).applyQuaternion(cameraQuat).normalize();
  const up = (outUp ?? new THREE.Vector3()).set(0, 1, 0).applyQuaternion(cameraQuat).normalize();
  return {
    position: { x: cameraPos.x, y: cameraPos.y, z: cameraPos.z },
    forward: { x: fwd.x, y: fwd.y, z: fwd.z },
    up: { x: up.x, y: up.y, z: up.z },
  };
}

export function applyListenerBasis(ctx: AudioContext, basis: SpatialBasis, time = ctx.currentTime): void {
  const l = ctx.listener as AudioListener & {
    positionX?: AudioParam;
    positionY?: AudioParam;
    positionZ?: AudioParam;
    forwardX?: AudioParam;
    forwardY?: AudioParam;
    forwardZ?: AudioParam;
    upX?: AudioParam;
    upY?: AudioParam;
    upZ?: AudioParam;
  };
  if (l.positionX && l.forwardX && l.upX) {
    l.positionX.setTargetAtTime(basis.position.x, time, 0.012);
    l.positionY!.setTargetAtTime(basis.position.y, time, 0.012);
    l.positionZ!.setTargetAtTime(basis.position.z, time, 0.012);
    l.forwardX.setTargetAtTime(basis.forward.x, time, 0.012);
    l.forwardY!.setTargetAtTime(basis.forward.y, time, 0.012);
    l.forwardZ!.setTargetAtTime(basis.forward.z, time, 0.012);
    l.upX.setTargetAtTime(basis.up.x, time, 0.012);
    l.upY!.setTargetAtTime(basis.up.y, time, 0.012);
    l.upZ!.setTargetAtTime(basis.up.z, time, 0.012);
  } else if (typeof l.setPosition === 'function' && typeof l.setOrientation === 'function') {
    l.setPosition(basis.position.x, basis.position.y, basis.position.z);
    l.setOrientation(
      basis.forward.x, basis.forward.y, basis.forward.z,
      basis.up.x, basis.up.y, basis.up.z
    );
  }
}

export function createHrtfPanner(
  ctx: AudioContext,
  opts?: { refDistance?: number; maxDistance?: number; rolloffFactor?: number }
): PannerNode {
  const p = ctx.createPanner();
  p.panningModel = 'HRTF';
  p.distanceModel = 'inverse';
  p.refDistance = opts?.refDistance ?? 2.2;
  p.maxDistance = opts?.maxDistance ?? 220;
  p.rolloffFactor = opts?.rolloffFactor ?? 1.25;
  p.coneInnerAngle = 360;
  return p;
}

export function setPannerPosition(panner: PannerNode, pos: { x: number; y: number; z: number }, time: number): void {
  if (panner.positionX) {
    panner.positionX.setTargetAtTime(pos.x, time, 0.015);
    panner.positionY.setTargetAtTime(pos.y, time, 0.015);
    panner.positionZ.setTargetAtTime(pos.z, time, 0.015);
  } else if (typeof panner.setPosition === 'function') {
    panner.setPosition(pos.x, pos.y, pos.z);
  }
}

const FRONT_ENGINE_IDS = new Set([
  'mercedes_amg_gt3_evo',
  'ford_mustang_gt3',
  'bmw_m4_gt3',
  'aston_martin_vantage_gt3_evo',
  'toyota_gr_supra_gt4_evo',
]);

export function getEngineBayLocalOffset(vehicleId: string): THREE.Vector3 {
  if (FRONT_ENGINE_IDS.has(vehicleId)) {
    return new THREE.Vector3(0, 0.52, 1.25);
  }
  return new THREE.Vector3(0, 0.50, -1.25);
}

export interface SpatialOpponentSnapshot {
  id: string;
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  speedKmh: number;
  rpm?: number;
  vehicleId?: string;
}

// Estimate engine speed from wheel speed for cars without engine telemetry.
export function opponentRpm(vehicleId: string, speedKmh: number, previousGear: number) {
  const { engine, transmission: box, tires } = VehicleRegistry.getVehicle(vehicleId);
  const shaft = Math.abs(speedKmh) / 3.6 * 60 * box.finalDrive / (2 * Math.PI * tires.rear.radiusM);
  let gear = Math.min(previousGear, box.ratios.length - 1);
  while (gear + 1 < box.ratios.length && shaft * box.ratios[gear] > box.upshiftRpm) gear++;
  while (gear > 0 && shaft * box.ratios[gear] < box.downshiftRpm &&
         shaft * box.ratios[gear-1] < box.upshiftRpm * 0.95) gear--;
  return {gear, rpm: THREE.MathUtils.clamp(shaft * box.ratios[gear], engine.idleRpm, engine.redlineRpm)};
}

interface OpponentVoice {
  vehicleId: string;
  gear: number;
  referenceRpm: number;
  id: string;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  panner: PannerNode;
}

/**
 * Manages up to 6 nearest opponent cars with HRTF 3D panning + real radial Doppler pitch shift.
 */
export class OpponentSpatialAudioManager {
  private ctx: AudioContext | null = null;
  private destination: AudioNode | null = null;
  private voices = new Map<string, OpponentVoice>();
  private readonly maxVoices = 6;
  private masterVolume = 0.45;

  public attach(ctx: AudioContext, destination: AudioNode): void {
    if (ctx !== this.ctx || destination !== this.destination) this.dispose();
    this.ctx = ctx;
    this.destination = destination;
  }

  public setVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
  }

  public update(
    listenerPos: { x: number; y: number; z: number },
    listenerVel: { x: number; y: number; z: number },
    opponents: readonly SpatialOpponentSnapshot[]
  ): void {
    if (!this.ctx || !this.destination) return;
    const now = this.ctx.currentTime;

    const sorted = opponents
      .map((opp) => ({
        opp,
        distSq:
          (opp.position.x - listenerPos.x) ** 2 +
          (opp.position.y - listenerPos.y) ** 2 +
          (opp.position.z - listenerPos.z) ** 2,
      }))
      .filter((item) => item.distSq <= 220 * 220)
      .sort((a, b) => a.distSq - b.distSq)
      .slice(0, this.maxVoices);

    const activeIds = new Set(sorted.map((s) => s.opp.id));
    for (const [id, voice] of this.voices) {
      if (!activeIds.has(id)) {
        this.destroyVoice(voice);
        this.voices.delete(id);
      }
    }

    for (const { opp, distSq } of sorted) {
      let voice = this.voices.get(opp.id);
      const vehicleId = opp.vehicleId ?? 'porsche_911_rsr_19_992';
      if (!voice || voice.vehicleId !== vehicleId) {
        if (voice) this.destroyVoice(voice);
        voice = this.createVoice(opp.id, vehicleId);
        this.voices.set(opp.id, voice);
      }
      setPannerPosition(voice.panner, opp.position, now);
      const doppler = computeDopplerRatio(listenerPos, listenerVel, opp.position, opp.velocity);
      const speedAbs = Math.abs(opp.speedKmh);
      const drive = opponentRpm(vehicleId, speedAbs, voice.gear);
      voice.gear = drive.gear;
      const rpm = opp.rpm ?? drive.rpm;
      voice.source.playbackRate.setTargetAtTime(rpm * doppler / voice.referenceRpm, now, .03);

      const dist = Math.sqrt(distSq);
      // Distance-coupled air absorption: distant cars sound deep and atmospheric, close cars crisp
      const distCutoffScale = Math.max(0.22, 1.0 - dist / 240);
      const cutoffHz = Math.max(480, Math.min(3600, (900 + speedAbs * 10) * distCutoffScale));
      voice.filter.frequency.setTargetAtTime(cutoffHz, now, 0.04);

      const atten = Math.max(0, 1.0 - dist / 220);
      const targetGain = this.masterVolume * 0.48 * atten * (0.45 + 0.55 * Math.min(1, speedAbs / 180));
      voice.gain.gain.setTargetAtTime(targetGain, now, 0.04);
    }
  }

  private createVoice(id: string, vehicleId: string): OpponentVoice {
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    const car = VehicleRegistry.getVehicle(vehicleId);
    const manifest = resolveVehicleAudioManifest(car);
    const key = onboardBank(manifest);
    const tuning = recordingConfig(manifest, car.audioProfile?.cylinders ?? 6);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 980;
    filter.Q.value = 0.85;

    const gain = ctx.createGain();
    gain.gain.value = 0;
    const panner = createHrtfPanner(ctx, { refDistance: 6, maxDistance: 220, rolloffFactor: 1.35 });

    source.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(this.destination!);
    const voice = {id, vehicleId, referenceRpm: tuning?.referenceRpm ?? 8000, gear: 0, source, filter, gain, panner};
    if (key && tuning) {
      recordedLoop(ctx, key, tuning.cycle).then(buffer => {
        if (this.voices.get(id) !== voice) return;
        source.buffer = buffer;
        source.loop = true;
        source.start(0, Math.random() * buffer.duration);
      }).catch(error => console.warn('Opponent recording unavailable', key, error));
    }
    return voice;
  }

  private destroyVoice(voice: OpponentVoice): void {
    if (voice.source.buffer) voice.source.stop();
    voice.source.disconnect();
    voice.filter.disconnect();
    voice.gain.disconnect();
    voice.panner.disconnect();
  }

  public dispose(): void {
    for (const v of this.voices.values()) this.destroyVoice(v);
    this.voices.clear();
  }
}
