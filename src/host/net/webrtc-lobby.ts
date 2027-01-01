import { PoseLoss } from './pose-loss';
import type { SpatialOpponentSnapshot } from '../audio/spatial-audio';
import { isSpaSpecCircuit } from '../gameplay/nurburgring-ai';
import { QualifyingClock, qualifyingSeconds, qualifyingClearance } from '../gameplay/qualifying-clock';
import { applyQualifyingOrder, fieldModesForCircuit, sharedGrid, type FieldDriver, type FieldMode } from '../gameplay/ai-grid';
import { resolveStartFormat, type StartFormat, type StartFormatPreference } from '../gameplay/race-start';
import type { FieldFrame } from '../gameplay/shared-field';
import * as THREE from 'three';
import { TrackMode } from '../../common/types';
import {
  DriverRaceTiming,
  DriverRaceTimingUpdate,
  RaceTimingMode,
  RaceTimingSnapshot,
  isSequenceNewer,
} from '../../common/protocol';
import {
  buildRaceTimingSnapshot,
  createDriverRaceTiming,
  createTimingSessionId,
  mergeTimingUpdate,
  shouldFinalizeTiming,
} from '../gameplay/race-timing';
import {
  PRESET_LIVERIES,
  VehicleModelAdapter,
} from '../render/livery-system';
import { VehicleRegistry } from '../../common/vehicle-registry';
import { getVisibleTrackContent, isDevOnlyTrack } from '../../common/content-registry';
import { isDeveloperTag } from '../../common/auth/driver-types';
import {
  cloneVehicleModel,
  loadVehicleTemplate,
} from '../render/vehicle-model-cache';
import {
  REMOTE_FLAG_BRAKE_LIGHTS,
  RemoteCarRig,
  RemoteWheelVisualState,
  createEmptyRemoteWheelState,
} from '../render/remote-car-rig';
import { getCachedIceServers, getIceServers, prefetchIceServers } from '../../common/ice-servers';
import type { ContactKick, MutableChassisBody, PeerPhysicsSnapshot } from '../physics/multiplayer-physics';

export interface StagedGridPose {
  pos: [number, number, number];
  quat: [number, number, number, number];
}

export interface PeerTelemetryPacket {
  peerId: string;
  carNumber: string;
  pos: [number, number, number];
  quat: [number, number, number, number];
  vel: [number, number, number];
  speedKmh: number;
  steerAngleRad: number;
  wheelSpinRad: number;
  wheelState?: RemoteWheelVisualState;
  timestampMs: number;
}

export interface DecodedPeerPose {
  pos: [number, number, number];
  quat: [number, number, number, number];
  vel: [number, number, number];
  speedKmh: number;
  steerAngleRad: number;
  wheelSpinRad: number;
  wheelState?: RemoteWheelVisualState;
  sequence?: number;
  senderTimestampMs?: number;
  version: 1 | 2 | 3 | 4;
}

export const PEER_POSE_MAGIC_V1 = 0x50325031; // 'P2P1' (Legacy 44-byte frame)
export const PEER_POSE_MAGIC_V2 = 0x50325032; // 'P2P2' (Phase II-A 56-byte frame with velocity)
export const PEER_POSE_MAGIC_V3 = 0x50325033; // 'P2P3' (Sequenced sender-timestamped frame)
export const PEER_POSE_MAGIC_V4 = 0x50325034; // 'P2P4' (V3 plus four-wheel visual state)
export const PEER_POSE_V1_SIZE = 44;
export const PEER_POSE_V2_SIZE = 56;
export const PEER_POSE_V3_SIZE = 68;
export const PEER_POSE_V4_SIZE = 120;

export interface LobbyConfig {
  roomCode: string;          // 4-digit code e.g. "4821"
  circuit: TrackMode;        // GP_STRECKE, NORDSCHLEIFE, NURBURGRING_24H, PROVING_GROUND
  lapCount: number;          // 1 to 25
  maxDrivers: number;        // 2 to 10
  damageEnabled?: boolean;
  penaltiesEnabled?: boolean;
  collisionEnabled: boolean; // false = Ghost Mode, true = Kinematic Impulse
  isPublic?: boolean;
  startFormat: StartFormat;
  startPreference?: StartFormatPreference;
  sessionStage?: 'lobby' | 'paddock' | 'qualifying' | 'grid_staging' | 'race' | 'results';
  isRandomGrid?: boolean;
  startHoldDurationSec?: number;
  timingSessionId?: string;
  qualiLapCount?: number;
  qualiTimeLimitSec?: number;
  fieldMode?: FieldMode;
  fieldSeed?: number;
  fieldDrivers?: FieldDriver[];
  qualiTimesMs?: Record<string, number>;
  rotateDrivers?: boolean;
}

export interface RaceTimingMessage {
  kind: 'race_timing_update' | 'race_timing_snapshot';
  sessionId: string;
  update?: DriverRaceTimingUpdate;
  snapshot?: RaceTimingSnapshot;
  field?: FieldFrame;
  qualiTimesMs?: Record<string, number>;
}

export interface PaddockRosterEntry {
  peerId: string;
  driverTag: string;
  carNumber: string;
  liveryIndex: number;
  vehicleId?: string;
  isReady: boolean;
  isHost: boolean;
  isConnected: boolean;
  rttMs: number;
  transportMode?: 'local' | 'p2p' | 'relay' | 'connecting';
}

export interface PublicRoomSummary {
  roomCode: string;
  hostTag: string;
  circuit: string;
  lapCount: number;
  driverCount: number;
  maxDrivers: number;
}

/**
 * Encodes a peer vehicle pose into an ArrayBuffer:
 * - If 3rd parameter is a velocity vector [vx, vy, vz]: encodes 56 bytes (0x50325032, Phase II-A)
 * - If 3rd parameter is a number: encodes legacy 44 bytes (0x50325031, Phase 4)
 */
export function encodePeerPoseBinary(
  pos: [number, number, number],
  quat: [number, number, number, number],
  velOrSpeed: [number, number, number] | number,
  speedOrSteer?: number,
  steerOrSpin?: number,
  wheelSpinOrTimestamp?: number,
  timestampMs?: number
): ArrayBuffer {
  if (Array.isArray(velOrSpeed)) {
    // 56-byte Phase II-A packet: pos(12), quat(16), vel(12), speed(4), steer(4), wheelSpin(4)
    const vel = velOrSpeed;
    const speedKmh = speedOrSteer ?? 0;
    const steerAngleRad = steerOrSpin ?? 0;
    const wheelSpinRad = wheelSpinOrTimestamp ?? 0;

    const buf = new ArrayBuffer(PEER_POSE_V2_SIZE);
    const view = new DataView(buf);
    view.setUint32(0, PEER_POSE_MAGIC_V2, true); // Magic 'P2P2'
    view.setFloat32(4, pos[0], true);
    view.setFloat32(8, pos[1], true);
    view.setFloat32(12, pos[2], true);
    view.setFloat32(16, quat[0], true);
    view.setFloat32(20, quat[1], true);
    view.setFloat32(24, quat[2], true);
    view.setFloat32(28, quat[3], true);
    view.setFloat32(32, vel[0], true);
    view.setFloat32(36, vel[1], true);
    view.setFloat32(40, vel[2], true);
    view.setFloat32(44, speedKmh, true);
    view.setFloat32(48, steerAngleRad, true);
    view.setFloat32(52, wheelSpinRad, true);
    void timestampMs;
    return buf;
  } else {
    // 44-byte Legacy Phase 4 packet
    const speedKmh = velOrSpeed;
    const steerAngleRad = speedOrSteer ?? 0;
    const wheelSpinRad = steerOrSpin ?? 0;

    const buf = new ArrayBuffer(PEER_POSE_V1_SIZE);
    const view = new DataView(buf);
    view.setUint32(0, PEER_POSE_MAGIC_V1, true); // Magic 'P2P1'
    view.setFloat32(4, pos[0], true);
    view.setFloat32(8, pos[1], true);
    view.setFloat32(12, pos[2], true);
    view.setFloat32(16, quat[0], true);
    view.setFloat32(20, quat[1], true);
    view.setFloat32(24, quat[2], true);
    view.setFloat32(28, quat[3], true);
    view.setFloat32(32, speedKmh, true);
    view.setFloat32(36, steerAngleRad, true);
    view.setFloat32(40, wheelSpinRad, true);
    void wheelSpinOrTimestamp;
    void timestampMs;
    return buf;
  }
}

/**
 * Explicit 56-byte Phase II-A packet encoder with velocity vectors.
 */
export function encodePeerPoseBinary56(
  pos: [number, number, number],
  quat: [number, number, number, number],
  vel: [number, number, number],
  speedKmh: number,
  steerAngleRad: number,
  wheelSpinRad: number,
  timestampMs?: number
): ArrayBuffer {
  return encodePeerPoseBinary(pos, quat, vel, speedKmh, steerAngleRad, wheelSpinRad, timestampMs);
}

export function encodePeerPoseBinaryV3(
  pos: [number, number, number],
  quat: [number, number, number, number],
  vel: [number, number, number],
  speedKmh: number,
  steerAngleRad: number,
  wheelSpinRad: number,
  senderTimestampMs: number,
  sequence: number
): ArrayBuffer {
  const buf = new ArrayBuffer(PEER_POSE_V3_SIZE);
  const view = new DataView(buf);
  view.setUint32(0, PEER_POSE_MAGIC_V3, true);
  view.setFloat32(4, pos[0], true);
  view.setFloat32(8, pos[1], true);
  view.setFloat32(12, pos[2], true);
  view.setFloat32(16, quat[0], true);
  view.setFloat32(20, quat[1], true);
  view.setFloat32(24, quat[2], true);
  view.setFloat32(28, quat[3], true);
  view.setFloat32(32, vel[0], true);
  view.setFloat32(36, vel[1], true);
  view.setFloat32(40, vel[2], true);
  view.setFloat32(44, speedKmh, true);
  view.setFloat32(48, steerAngleRad, true);
  view.setFloat32(52, wheelSpinRad, true);
  view.setUint32(56, sequence >>> 0, true);
  view.setFloat64(60, senderTimestampMs, true);
  return buf;
}

export function encodePeerPoseBinaryV4(
  pos: [number, number, number],
  quat: [number, number, number, number],
  vel: [number, number, number],
  speedKmh: number,
  steerAngleRad: number,
  wheelSpinRad: number,
  wheelState: RemoteWheelVisualState,
  senderTimestampMs: number,
  sequence: number
): ArrayBuffer {
  const buf = new ArrayBuffer(PEER_POSE_V4_SIZE);
  const view = new DataView(buf);
  view.setUint32(0, PEER_POSE_MAGIC_V4, true);
  view.setFloat32(4, pos[0], true);
  view.setFloat32(8, pos[1], true);
  view.setFloat32(12, pos[2], true);
  view.setFloat32(16, quat[0], true);
  view.setFloat32(20, quat[1], true);
  view.setFloat32(24, quat[2], true);
  view.setFloat32(28, quat[3], true);
  view.setFloat32(32, vel[0], true);
  view.setFloat32(36, vel[1], true);
  view.setFloat32(40, vel[2], true);
  view.setFloat32(44, speedKmh, true);
  view.setFloat32(48, steerAngleRad, true);
  view.setFloat32(52, wheelSpinRad, true);
  view.setUint32(56, sequence >>> 0, true);
  view.setFloat64(60, senderTimestampMs, true);
  for (let i = 0; i < 4; i++) {
    view.setFloat32(68 + i * 4, wheelState.steerRad[i], true);
    view.setFloat32(84 + i * 4, wheelState.spinRad[i], true);
    view.setFloat32(100 + i * 4, wheelState.compression[i], true);
  }
  view.setUint32(116, wheelState.contactMask >>> 0, true);
  return buf;
}

/**
 * Decodes V3 sequenced packets, V2 velocity packets, or legacy V1 packets.
 */
export function decodePeerPoseBinary(buf: ArrayBuffer): DecodedPeerPose | null {
  if (buf.byteLength < PEER_POSE_V1_SIZE) return null;
  const view = new DataView(buf);
  const magic = view.getUint32(0, true);

  if (magic === PEER_POSE_MAGIC_V4 && buf.byteLength >= PEER_POSE_V4_SIZE) {
    return {
      pos: [view.getFloat32(4, true), view.getFloat32(8, true), view.getFloat32(12, true)],
      quat: [
        view.getFloat32(16, true),
        view.getFloat32(20, true),
        view.getFloat32(24, true),
        view.getFloat32(28, true),
      ],
      vel: [view.getFloat32(32, true), view.getFloat32(36, true), view.getFloat32(40, true)],
      speedKmh: view.getFloat32(44, true),
      steerAngleRad: view.getFloat32(48, true),
      wheelSpinRad: view.getFloat32(52, true),
      wheelState: {
        steerRad: [
          view.getFloat32(68, true),
          view.getFloat32(72, true),
          view.getFloat32(76, true),
          view.getFloat32(80, true),
        ],
        spinRad: [
          view.getFloat32(84, true),
          view.getFloat32(88, true),
          view.getFloat32(92, true),
          view.getFloat32(96, true),
        ],
        compression: [
          view.getFloat32(100, true),
          view.getFloat32(104, true),
          view.getFloat32(108, true),
          view.getFloat32(112, true),
        ],
        contactMask: view.getUint32(116, true),
      },
      sequence: view.getUint32(56, true),
      senderTimestampMs: view.getFloat64(60, true),
      version: 4,
    };
  }

  if (magic === PEER_POSE_MAGIC_V3 && buf.byteLength >= PEER_POSE_V3_SIZE) {
    return {
      pos: [view.getFloat32(4, true), view.getFloat32(8, true), view.getFloat32(12, true)],
      quat: [
        view.getFloat32(16, true),
        view.getFloat32(20, true),
        view.getFloat32(24, true),
        view.getFloat32(28, true),
      ],
      vel: [view.getFloat32(32, true), view.getFloat32(36, true), view.getFloat32(40, true)],
      speedKmh: view.getFloat32(44, true),
      steerAngleRad: view.getFloat32(48, true),
      wheelSpinRad: view.getFloat32(52, true),
      sequence: view.getUint32(56, true),
      senderTimestampMs: view.getFloat64(60, true),
      version: 3,
    };
  }

  if (magic === PEER_POSE_MAGIC_V2 && buf.byteLength >= PEER_POSE_V2_SIZE) {
    return {
      pos: [view.getFloat32(4, true), view.getFloat32(8, true), view.getFloat32(12, true)],
      quat: [
        view.getFloat32(16, true),
        view.getFloat32(20, true),
        view.getFloat32(24, true),
        view.getFloat32(28, true),
      ],
      vel: [view.getFloat32(32, true), view.getFloat32(36, true), view.getFloat32(40, true)],
      speedKmh: view.getFloat32(44, true),
      steerAngleRad: view.getFloat32(48, true),
      wheelSpinRad: view.getFloat32(52, true),
      version: 2,
    };
  }

  if (magic === PEER_POSE_MAGIC_V1) {
    return {
      pos: [view.getFloat32(4, true), view.getFloat32(8, true), view.getFloat32(12, true)],
      quat: [
        view.getFloat32(16, true),
        view.getFloat32(20, true),
        view.getFloat32(24, true),
        view.getFloat32(28, true),
      ],
      vel: [0, 0, 0],
      speedKmh: view.getFloat32(32, true),
      steerAngleRad: view.getFloat32(36, true),
      wheelSpinRad: view.getFloat32(40, true),
      version: 1,
    };
  }

  return null;
}

export interface PeerTrajectorySnapshot {
  timeMs: number;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  speedKmh: number;
  steerAngleRad: number;
  wheelSpinRad: number;
  wheelState: RemoteWheelVisualState;
}

export interface HermiteEvaluation {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  speedKmh: number;
  steerAngleRad: number;
  wheelSpinRad: number;
  wheelState: RemoteWheelVisualState;
}

export class StablePeerClock {
  private offsetMs: number | null = null;
  private sampleCount = 0;
  private lastMappedMs: number | null = null;

  public reset(): void {
    this.offsetMs = null;
    this.sampleCount = 0;
    this.lastMappedMs = null;
  }

  public map(senderTimestampMs: number, arrivalTimestampMs: number): number {
    if (!Number.isFinite(senderTimestampMs) || !Number.isFinite(arrivalTimestampMs)) {
      return arrivalTimestampMs;
    }

    if (this.offsetMs === null) {
      this.offsetMs = arrivalTimestampMs - senderTimestampMs;
    } else {
      const sampleOffsetMs = arrivalTimestampMs - senderTimestampMs;
      if (sampleOffsetMs < this.offsetMs) {
        const blend = this.sampleCount < 20 ? 0.2 : 0.02;
        this.offsetMs += (sampleOffsetMs - this.offsetMs) * blend;
      }
      this.sampleCount++;
    }

    let mappedMs = senderTimestampMs + this.offsetMs;
    if (this.lastMappedMs !== null && mappedMs <= this.lastMappedMs) {
      mappedMs = this.lastMappedMs + 0.001;
    }
    this.lastMappedMs = mappedMs;
    return mappedMs;
  }
}

export class HermiteTrajectoryInterpolator {
  private snapshots: PeerTrajectorySnapshot[] = [];
  private readonly maxSnapshots = 32;
  private retentionMs = 350;
  private maxExtrapolationSec = 0.18;
  private readonly lambda = 1.8;
  private transportProfile: 'p2p' | 'relay' = 'p2p';
  private maxGapResetMs = 250;
  public bufferDelayMs = 70;

  public setTransportProfile(mode: 'p2p' | 'relay'): void {
    this.transportProfile = mode;
    if (mode === 'relay') {
      this.bufferDelayMs = 350;
      this.retentionMs = 1500;
      this.maxExtrapolationSec = 0.65;
      this.maxGapResetMs = 1600;
    } else {
      this.bufferDelayMs = 70;
      this.retentionMs = 350;
      this.maxExtrapolationSec = 0.18;
      this.maxGapResetMs = 250;
    }
  }

  public pushSnapshot(
    timeMs: number,
    pos: [number, number, number],
    quat: [number, number, number, number],
    vel: [number, number, number],
    speedKmh: number,
    steerAngleRad: number,
    wheelSpinRad: number,
    wheelState?: RemoteWheelVisualState
  ): void {
    const p = new THREE.Vector3(pos[0], pos[1], pos[2]);
    const q = new THREE.Quaternion(quat[0], quat[1], quat[2], quat[3]);
    const v = new THREE.Vector3(vel[0], vel[1], vel[2]);
    if (q.lengthSq() < 1e-8) q.identity();
    else q.normalize();
    const resolvedWheelState = wheelState ?? createEmptyRemoteWheelState();
    if (!wheelState) {
      resolvedWheelState.steerRad[0] = steerAngleRad;
      resolvedWheelState.steerRad[1] = steerAngleRad;
      resolvedWheelState.spinRad.fill(wheelSpinRad);
    }

    let previous: PeerTrajectorySnapshot | undefined =
      this.snapshots[this.snapshots.length - 1];
    if (previous) {
      const gapMs = timeMs - previous.timeMs;
      const distance = p.distanceTo(previous.pos);
      const expectedDistance =
        Math.max(previous.vel.length(), v.length()) * Math.max(0, gapMs) * 0.001;
      const teleportLimit = Math.max(6, expectedDistance * 4 + 2);
      if (gapMs > this.maxGapResetMs || gapMs < -0.01 || distance > teleportLimit) {
        this.snapshots.length = 0;
        previous = undefined;
      }
    }

    if (v.lengthSq() < 1e-4 && previous) {
      const dtSec = Math.max(0.001, (timeMs - previous.timeMs) * 0.001);
      v.copy(p).sub(previous.pos).divideScalar(dtSec);
    }

    if (previous && this.transportProfile === 'p2p') {
      const intervalMs = timeMs - previous.timeMs;
      if (intervalMs > 35 || intervalMs < 8) {
        this.bufferDelayMs = Math.min(100, this.bufferDelayMs + 1.5);
      } else {
        this.bufferDelayMs = Math.max(60, this.bufferDelayMs - 0.005);
      }
    }

    this.snapshots.push({
      timeMs,
      pos: p,
      quat: q,
      vel: v,
      speedKmh,
      steerAngleRad,
      wheelSpinRad,
      wheelState: resolvedWheelState,
    });

    while (
      this.snapshots.length > 1 &&
      timeMs - this.snapshots[0].timeMs > this.retentionMs
    ) {
      this.snapshots.shift();
    }
    while (this.snapshots.length > this.maxSnapshots) {
      this.snapshots.shift();
    }
  }

  public evaluateInto(nowMs: number, out: HermiteEvaluation): boolean {
    if (this.snapshots.length === 0) return false;

    const tRenderMs = nowMs - this.bufferDelayMs;
    const oldest = this.snapshots[0];
    const latest = this.snapshots[this.snapshots.length - 1];

    if (this.snapshots.length === 1) {
      this.copySnapshot(oldest, out);
      if (tRenderMs > oldest.timeMs) {
        this.extrapolate(oldest, (tRenderMs - oldest.timeMs) * 0.001, out);
      }
      return true;
    }

    if (tRenderMs <= oldest.timeMs) {
      this.copySnapshot(oldest, out);
      return true;
    }

    if (tRenderMs >= latest.timeMs) {
      this.copySnapshot(latest, out);
      this.extrapolate(latest, (tRenderMs - latest.timeMs) * 0.001, out);
      return true;
    }

    let index = 0;
    for (let i = 0; i < this.snapshots.length - 1; i++) {
      if (
        this.snapshots[i].timeMs <= tRenderMs &&
        tRenderMs <= this.snapshots[i + 1].timeMs
      ) {
        index = i;
        break;
      }
    }

    const a = this.snapshots[index];
    const b = this.snapshots[index + 1];
    const dtMs = b.timeMs - a.timeMs;
    const u = dtMs > 0.001 ? Math.max(0, Math.min(1, (tRenderMs - a.timeMs) / dtMs)) : 0;
    const dtSec = dtMs * 0.001;
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;

    out.pos
      .set(0, 0, 0)
      .addScaledVector(a.pos, h00)
      .addScaledVector(a.vel, h10 * dtSec)
      .addScaledVector(b.pos, h01)
      .addScaledVector(b.vel, h11 * dtSec);
    out.quat.copy(a.quat).slerp(b.quat, u);
    out.speedKmh = a.speedKmh + u * (b.speedKmh - a.speedKmh);
    out.steerAngleRad = a.steerAngleRad + u * (b.steerAngleRad - a.steerAngleRad);
    out.wheelSpinRad = a.wheelSpinRad + u * (b.wheelSpinRad - a.wheelSpinRad);
    for (let i = 0; i < 4; i++) {
      out.wheelState.steerRad[i] = a.wheelState.steerRad[i] + u * (b.wheelState.steerRad[i] - a.wheelState.steerRad[i]);
      out.wheelState.spinRad[i] = a.wheelState.spinRad[i] + u * (b.wheelState.spinRad[i] - a.wheelState.spinRad[i]);
      out.wheelState.compression[i] = a.wheelState.compression[i] + u * (b.wheelState.compression[i] - a.wheelState.compression[i]);
    }
    out.wheelState.contactMask = u < 0.5 ? a.wheelState.contactMask : b.wheelState.contactMask;
    return true;
  }

  public evaluate(nowMs: number): HermiteEvaluation | null {
    const out: HermiteEvaluation = {
      pos: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      speedKmh: 0,
      steerAngleRad: 0,
      wheelSpinRad: 0,
      wheelState: createEmptyRemoteWheelState(),
    };
    return this.evaluateInto(nowMs, out) ? out : null;
  }

  public getSnapshotCount(): number {
    return this.snapshots.length;
  }

  public clear(): void {
    this.snapshots.length = 0;
  }

  private copySnapshot(snapshot: PeerTrajectorySnapshot, out: HermiteEvaluation): void {
    out.pos.copy(snapshot.pos);
    out.quat.copy(snapshot.quat);
    out.speedKmh = snapshot.speedKmh;
    out.steerAngleRad = snapshot.steerAngleRad;
    out.wheelSpinRad = snapshot.wheelSpinRad;
    for (let i = 0; i < 4; i++) {
      out.wheelState.steerRad[i] = snapshot.wheelState.steerRad[i];
      out.wheelState.spinRad[i] = snapshot.wheelState.spinRad[i];
      out.wheelState.compression[i] = snapshot.wheelState.compression[i];
    }
    out.wheelState.contactMask = snapshot.wheelState.contactMask;
  }

  private extrapolate(
    snapshot: PeerTrajectorySnapshot,
    dtSec: number,
    out: HermiteEvaluation
  ): void {
    const boundedDtSec = Math.min(Math.max(dtSec, 0), this.maxExtrapolationSec);
    const decay = Math.exp(-this.lambda * boundedDtSec);
    const integratedDistance = (1 - decay) / this.lambda;
    out.pos.addScaledVector(snapshot.vel, integratedDistance);
    out.speedKmh = snapshot.speedKmh * decay;
    const wheelAdvance = (snapshot.speedKmh / 3.6 / 0.34) * boundedDtSec;
    for (let i = 0; i < 4; i++) {
      out.wheelState.spinRad[i] = snapshot.wheelState.spinRad[i] + wheelAdvance;
      out.wheelState.compression[i] = snapshot.wheelState.compression[i] * decay;
    }
  }
}

interface RemotePeerSession {
  peerId: string;
  driverTag?: string;
  liveryIndex?: number;
  vehicleId?: string;
  mountedVehicleId?: string;
  rttMs?: number;
  carNumber: string;
  isReady: boolean;
  isHost: boolean;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  meshGroup: THREE.Group;
  rig: RemoteCarRig;
  wheelState: RemoteWheelVisualState;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  vel: [number, number, number];
  speedKmh: number;
  steerAngleRad: number;
  wheelSpinRad: number;
  lastUpdateMs: number;
  interpolator: HermiteTrajectoryInterpolator;
  clock: StablePeerClock;
  lastPoseSequence: number | null;
  loss?:PoseLoss;
  outboundLoss?:number;
  lossAt?:number;
  lastHitSeq?: number;
  lastHitAt?: number;
  pendingHit?: ContactKick & {received:number};
  hitSentAt?: number;
  predictedKick?: ContactKick;
  evaluation: HermiteEvaluation;
  createdAtMs: number;
  lastOfferRequestMs: number;
  offerEpoch: number;
  lastOfferSentMs: number;
  lastPingSentMs: number;
  lastPacketReceivedMs: number;
  dcOpenedAtMs: number;
  iceRecoveryTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempts: number;
  transportMode: 'connecting' | 'p2p' | 'relay';
  stagedGridPose: StagedGridPose | null;
  hasLivePoseInSession: boolean;
  kinematicBody?: any;
  kinematicCollider?: any;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Phase 4: WebRTC DataChannel Peer-to-Peer Multiplayer Lobby.
 * - Private 4-digit room signaling [0000, 9999] (e.g. 4821)
 * - Host race settings (Circuit, Laps, Max Drivers, Collision Mode)
 * - Quick-join URL query parameter support (?room=4821)
 * - Kinematic Rapier collision mode vs Ghost mode
 * - Peer roster & readiness synchronization
 */
export class WebRTCMultiplayerLobby {
  private scene: THREE.Scene;
  private localPeerId: string;
  private roomId = '4821';
  public isHost = true;
  private isLocalReady = false;
  private signalingWs: WebSocket | null = null;
  private signalPollTimer: number | null = null;
  private signalPollIntervalMs = 1000;
  private pollInFlight = false;
  private roomGeneration = 0;
  private processedBrokerMessageIds = new Set<string>();
  private peers: Map<string, RemotePeerSession> = new Map();

  public getSpatialOpponentSnapshots(): SpatialOpponentSnapshot[] {
    const out: SpatialOpponentSnapshot[] = [];
    for (const p of this.peers.values()) {
      if (!p.meshGroup?.visible) continue;
      const pos = p.meshGroup.position;
      out.push({
        id: p.peerId, vehicleId: p.vehicleId,
        position: { x: pos.x, y: pos.y, z: pos.z },
        velocity: { x: p.vel?.[0] ?? 0, y: p.vel?.[1] ?? 0, z: p.vel?.[2] ?? 0 },
        speedKmh: p.speedKmh ?? 0,
      });
    }
    return out;
  }
  private pendingIceCandidates = new Map<string, Array<{ epoch?: number; candidate: RTCIceCandidateInit }>>();
  private pendingPeerReady = new Map<string, boolean>();
  private pendingPeerCustomization = new Map<
    string,
    { driverTag?: string; liveryIndex?: number; carNumber?: string; vehicleId?: string; isHost?: boolean }
  >();
  private poseSequence = 0;
  private relaySequence = 0;
  private poseSendAccumulatorMs = 0;
  private readonly poseSendIntervalMs = 1000 / 60;
  private poseRelayAccumulatorMs = 0;
  private readonly poseRelayIntervalMs = 500;
  private poseRelayInFlight = false;
  private lastTimingUpdateRelayMs = 0;
  private lastTimingSnapshotRelayMs = 0;
  private signalRejoinInFlight = false;

  // Physics collision world & Rapier handles (Phase 4.6 Kinematic Impulse Mode)
  private physicsWorld: any = null;
  private isLocalGhostInvulnerable = false;

  // Host configuration (Spa-only multiplayer release scope)
  public lobbyConfig: LobbyConfig = {
    roomCode: '4821',
    circuit: TrackMode.SPA_FRANCORCHAMPS,
    lapCount: 3,
    maxDrivers: 10,
    sessionStage: 'lobby',
    damageEnabled: true,
    penaltiesEnabled: true,
    collisionEnabled: false, // Default: Ghost Mode
    startFormat: 'standing_f1_5lights',
    startPreference: 'auto',
    qualiLapCount: 3,
    // Spa uses the simulation clock. Other circuits keep the lap/time rule.
    fieldMode: 'off',
  };

  // Callbacks for 2-Stage Multiplayer Flow & Paddock
  public onStartQualifying?: (config: LobbyConfig) => void;
  public onStartRace?: (config: LobbyConfig, gridOrder?: string[]) => void;
  public onRaceLightsSync?: (holdDurationSec: number) => void;
  public onEnterPaddock?: (roomCode: string, isHost: boolean) => void;
  public onPaddockRosterUpdate?: (roster: PaddockRosterEntry[]) => void;
  public onPaddockReturn?: () => void;
  public onSessionLocked?: (message: string) => void;
  public onRaceTimingUpdate?: (snapshot: RaceTimingSnapshot) => void;
  public onRaceTimingFinal?: (snapshot: RaceTimingSnapshot) => void;
  public onFieldFrame?: (frame: FieldFrame, final?: boolean) => void;
  public captureFinalField?: () => FieldFrame | undefined;
  private spaClock?: QualifyingClock;
  private sessionHostId?: string;
  private roomHostId?: string;

  public advanceSpaQualifying(dt: number, aiOnPush: boolean): void {
    if (!this.isHost || !this.spaClock || this.timingSnapshot?.isFinal) return;
    if (this.spaClock.advance(dt, this.timingEntries.values(), aiOnPush)) this.finalizeTimingSession();
  }

  private acceptsHostPacket(peerId: string, sid?: string): boolean {
    return !this.isHost && !!sid && sid === this.timingSessionId && !this.timingSnapshot?.isFinal &&
      peerId === this.sessionHostId;
  }
  public getHostQualiTimes?: () => Record<string, number>;
  private lastFieldFrameRelayMs = 0;
  public onPeerWorldRecord?: (info: {
    driverTag: string;
    circuitId: string;
    vehicleClass: string;
    lapTimeMs: number;
  }) => void;

  public localLiveryIndex = 0;
  public localVehicleId = 'porsche_911_rsr_19_992';
  public localCarNumber = '80';
  public qualiResults: Map<string, { carNumber: string; bestLapMs: number }> = new Map();
  public isGridReady: boolean = false;
  private timingSessionId: string | null = null;
  private timingMode: RaceTimingMode = 'race';
  private timingTotalLaps = 3;
  private timingStartedAtMs = 0;
  private timingFirstFinishAtMs: number | null = null;
  private timingEntries = new Map<string, DriverRaceTiming>();
  private timingSnapshot: RaceTimingSnapshot | null = null;
  private timingFinalNotified = false;
  private gridDialogEl: HTMLDialogElement | null = null;
  private gridRosterTableEl: HTMLElement | null = null;
  private gridReadyBtnEl: HTMLButtonElement | null = null;
  private gridLaunchBtnEl: HTMLButtonElement | null = null;
  private gridShuffleBtnEl: HTMLButtonElement | null = null;
  private customGridOrder: string[] | null = null;
  private expectedGridPeers = new Set<string>();
  private loadedGridPeers = new Set<string>();
  private gridSyncReleased = false;
  private gridSyncFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private lastLaunchedTimingSessionId: string | null = null;
  private stagedGridPoses = new Map<string, StagedGridPose>();
  private gridStagingHoldActive = false;

  // In-browser loopback RTCPeerConnection for solo P2P verification
  private loopbackRemotePc: RTCPeerConnection | null = null;
  private loopbackRemoteDc: RTCDataChannel | null = null;
  private loopbackHistory: { pos: [number, number, number]; quat: [number, number, number, number]; speedKmh: number; steerAngleRad: number; wheelSpinRad: number; wheelState?: RemoteWheelVisualState }[] = [];

  // Native <dialog> modal UI
  private dialogEl: HTMLDialogElement | null = null;
  private roomInputEl: HTMLInputElement | null = null;
  private peerListEl: HTMLElement | null = null;
  private statusBadgeEl: HTMLElement | null = null;
  private manualSdpTextarea: HTMLTextAreaElement | null = null;
  private hostSettingsPanelEl: HTMLElement | null = null;
  private startRaceBtnEl: HTMLButtonElement | null = null;
  private startQualiBtnEl: HTMLButtonElement | null = null;
  private skipQualiBtnEl: HTMLButtonElement | null = null;
  private readyBtnEl: HTMLButtonElement | null = null;
  private collisionBtnEl: HTMLButtonElement | null = null;
  private publicToggleBtnEl: HTMLButtonElement | null = null;
  private circuitSelectEl: HTMLSelectElement | null = null;
  private lapInputEl: HTMLInputElement | null = null;
  private maxDriversInputEl: HTMLInputElement | null = null;
  private driverTag: string | null = null;
  private isDeveloper = false;
  private isLobbyOpen = false;
  private isGridOpen = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.localPeerId = this.createLocalPeerId();

    // Read URL query parameter for instant 4-digit room pairing (e.g. ?room=4821)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get('room');
      if (roomParam) {
        this.roomId = roomParam.trim().slice(0, 8);
        this.lobbyConfig.roomCode = this.roomId;
        this.isHost = false; // Joiner by default if URL parameter provided
      } else {
        // Generate a random 4-digit room code
        this.roomId = String(Math.floor(1000 + Math.random() * 9000));
        this.lobbyConfig.roomCode = this.roomId;
      }

      this.buildDialogUI();

      // Reliable unload beacon: Ensure leaving room immediately cleans up peer from server without leaving ghost sessions
      const beaconCleanup = () => {
        if (this.roomId && this.localPeerId && navigator?.sendBeacon) {
          const payload = JSON.stringify({ roomCode: this.roomId, peerId: this.localPeerId });
          const blob = new Blob([payload], { type: 'application/json' });
          navigator.sendBeacon('/api/signal/leave', blob);
        }
      };
      window.addEventListener('beforeunload', beaconCleanup);
      window.addEventListener('unload', beaconCleanup);
    }
  }

  private createLocalPeerId(): string {
    const randomId = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 16);
    if (randomId) return `RSR-${randomId.toUpperCase()}`;
    return `RSR-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`.toUpperCase();
  }

  public setPhysicsWorld(world: any, _rapier?: any): void {
    this.physicsWorld = world;
    this.syncPeerColliders();
  }

  public setLocalGhostInvulnerable(ghost: boolean): void {
    this.isLocalGhostInvulnerable = ghost;
  }

  private buildDialogUI(): void {
    this.dialogEl = document.createElement('dialog');
    this.dialogEl.id = 'webrtc-lobby-dialog';
    this.dialogEl.className = 'webrtc-lobby-dialog';

    this.dialogEl.innerHTML = `
      <div class="webrtc-modal-inner">
        <header class="webrtc-modal-header">
          <div>
            <span class="webrtc-eyebrow">PEER-TO-PEER MULTIPLAYER</span>
            <h2 class="webrtc-title">PADDOCK &amp; CONNECTION</h2>
          </div>
          <div class="webrtc-header-right">
            <span id="webrtc-status-badge" class="webrtc-badge">ROOM ${this.roomId} • ${this.localPeerId}</span>
            <button type="button" id="webrtc-close-btn" class="webrtc-close-btn" aria-label="Close Multiplayer Lobby">×</button>
          </div>
        </header>

        <div class="webrtc-modal-body">
          <!-- Room allocation & join bar -->
          <div class="webrtc-section">
            <label for="webrtc-room-input" class="webrtc-label">ROOM CODE</label>
            <div class="webrtc-room-row">
              <input
                type="text"
                id="webrtc-room-input"
                class="webrtc-input"
                value="${escapeHtml(this.roomId)}"
                maxlength="8"
                placeholder="4821"
                autocomplete="off"
              />
              <button type="button" id="webrtc-join-btn" class="webrtc-btn webrtc-btn-primary">
                JOIN ROOM
              </button>
              <button type="button" id="webrtc-create-room-btn" class="webrtc-btn webrtc-btn-secondary">
                CREATE ROOM
              </button>
              <button type="button" id="webrtc-copy-link-btn" class="webrtc-btn webrtc-btn-secondary">
                COPY INVITE
              </button>
            </div>
            <p id="webrtc-role-hint" class="webrtc-role-hint">Create a room or join with a friend's code.</p>
          </div>

          <!-- Host Authoritative Race Settings Panel -->
          <div class="webrtc-section webrtc-host-settings" id="webrtc-host-settings">
            <span class="webrtc-label">HOST RACE CONFIGURATION</span>
            <div class="webrtc-settings-grid">
              <div class="webrtc-setting-item">
                <label for="webrtc-circuit-select">CIRCUIT</label>
                <select id="webrtc-circuit-select" class="webrtc-select"></select>
              </div>

              <div class="webrtc-setting-item">
                <label for="webrtc-laps-input">LAPS (1-25)</label>
                <input type="number" id="webrtc-laps-input" class="webrtc-number-input" value="3" min="1" max="25" />
              </div>

              <div class="webrtc-setting-item">
                <label for="webrtc-max-drivers-input">MAX DRIVERS (2-10)</label>
                <input type="number" id="webrtc-max-drivers-input" class="webrtc-number-input" value="10" min="2" max="10" />
              </div>

              <div class="webrtc-setting-item">
                <label>COLLISION MODE</label>
                <button type="button" id="webrtc-collision-toggle-btn" class="webrtc-toggle-btn">
                  GHOST MODE (DEFAULT)
                </button>
              </div>

              <div class="webrtc-setting-item">
                <label>SESSION VISIBILITY</label>
                <button type="button" id="webrtc-public-toggle-btn" class="webrtc-toggle-btn">
                  PRIVATE
                </button>
              </div>
            </div>
          </div>

          <!-- Active P2P Peer Roster -->
          <div class="webrtc-section">
            <div class="webrtc-roster-header">
              <span class="webrtc-label">DRIVER ROSTER &amp; READINESS</span>
              <span id="webrtc-ready-summary" class="webrtc-ready-summary">0 DRIVERS READY</span>
            </div>
            <div id="webrtc-peer-list" class="webrtc-peer-list">
              <div class="webrtc-empty-state">Create or join a room to see the driver roster.</div>
            </div>
          </div>

          <!-- Bottom Action Bar: Ready Checkmark + Host Start / Skip Options -->
          <div class="webrtc-actions-bar">
            <button type="button" id="webrtc-ready-btn" class="webrtc-btn webrtc-btn-ready">
              READY UP
            </button>
            <button type="button" id="webrtc-start-quali-btn" class="webrtc-btn webrtc-btn-launch">
              START QUALIFYING
            </button>
            <button type="button" id="webrtc-skip-quali-btn" class="webrtc-btn webrtc-btn-skip">
              RACE NOW
            </button>
            <button type="button" id="webrtc-leave-btn" class="webrtc-btn webrtc-btn-leave">
              LEAVE
            </button>
          </div>

          <!-- Serverless SDP Token Accordion -->
          <details class="webrtc-sdp-accordion">
            <summary class="webrtc-sdp-summary">Serverless Manual SDP Token Exchange (Fallback)</summary>
            <div class="webrtc-sdp-inner">
              <div class="webrtc-sdp-actions">
                <button type="button" id="webrtc-loopback-btn" class="webrtc-btn-small">SPAWN LOCAL TEST DRIVER</button>
                <button type="button" id="webrtc-create-offer-btn" class="webrtc-btn-small">1. GENERATE OFFER</button>
                <button type="button" id="webrtc-accept-sdp-btn" class="webrtc-btn-small">2. ACCEPT OFFER/ANSWER</button>
              </div>
              <textarea
                id="webrtc-sdp-textarea"
                class="webrtc-sdp-textarea"
                rows="2"
                placeholder="Paste peer base64 token..."
              ></textarea>
            </div>
          </details>
        </div>
      </div>
    `;

    document.body.appendChild(this.dialogEl);

    this.roomInputEl = this.dialogEl.querySelector('#webrtc-room-input') as HTMLInputElement;
    this.peerListEl = this.dialogEl.querySelector('#webrtc-peer-list') as HTMLElement;
    this.statusBadgeEl = this.dialogEl.querySelector('#webrtc-status-badge') as HTMLElement;
    this.manualSdpTextarea = this.dialogEl.querySelector('#webrtc-sdp-textarea') as HTMLTextAreaElement;
    this.hostSettingsPanelEl = this.dialogEl.querySelector('#webrtc-host-settings') as HTMLElement;
    this.startQualiBtnEl = this.dialogEl.querySelector('#webrtc-start-quali-btn') as HTMLButtonElement;
    this.skipQualiBtnEl = this.dialogEl.querySelector('#webrtc-skip-quali-btn') as HTMLButtonElement;
    this.startRaceBtnEl = this.startQualiBtnEl; // Backward compatibility alias
    this.readyBtnEl = this.dialogEl.querySelector('#webrtc-ready-btn') as HTMLButtonElement;
    this.collisionBtnEl = this.dialogEl.querySelector('#webrtc-collision-toggle-btn') as HTMLButtonElement;
    this.publicToggleBtnEl = this.dialogEl.querySelector('#webrtc-public-toggle-btn') as HTMLButtonElement;
    this.circuitSelectEl = this.dialogEl.querySelector('#webrtc-circuit-select') as HTMLSelectElement;
    this.renderCircuitSelectOptions();
    this.lapInputEl = this.dialogEl.querySelector('#webrtc-laps-input') as HTMLInputElement;
    this.maxDriversInputEl = this.dialogEl.querySelector('#webrtc-max-drivers-input') as HTMLInputElement;

    // Event Listeners
    const closeBtn = this.dialogEl.querySelector('#webrtc-close-btn') as HTMLButtonElement;
    closeBtn.addEventListener('click', () => this.closeModal());

    this.dialogEl.addEventListener('click', (e) => {
      if (e.target === this.dialogEl) this.closeModal();
    });

    // Contain all keyboard events inside the dialog
    this.dialogEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Escape') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
          target.blur();
        } else {
          this.closeModal();
        }
      }
    });
    this.dialogEl.addEventListener('keyup', (e) => {
      e.stopPropagation();
    });

    const joinBtn = this.dialogEl.querySelector('#webrtc-join-btn') as HTMLButtonElement;
    joinBtn.addEventListener('click', () => {
      const code = (this.roomInputEl?.value || '4821').trim().toUpperCase();
      this.joinSignalingRoom(code);
    });

    const createRoomBtn = this.dialogEl.querySelector('#webrtc-create-room-btn') as HTMLButtonElement;
    createRoomBtn.addEventListener('click', () => {
      const newPin = String(Math.floor(1000 + Math.random() * 9000));
      if (this.roomInputEl) this.roomInputEl.value = newPin;
      this.isHost = true;
      this.joinSignalingRoom(newPin);
    });

    const copyLinkBtn = this.dialogEl.querySelector('#webrtc-copy-link-btn') as HTMLButtonElement;
    copyLinkBtn.addEventListener('click', () => {
      this.copyInviteLink(copyLinkBtn);
    });

    // Host Settings Listeners
    this.circuitSelectEl?.addEventListener('change', () => {
      if (!this.circuitSelectEl) return;
      this.updateLobbyConfig({
        circuit: this.circuitSelectEl.value as TrackMode,
      });
    });

    this.lapInputEl?.addEventListener('change', () => {
      const laps = Math.max(1, Math.min(25, parseInt(this.lapInputEl?.value || '3', 10)));
      this.updateLobbyConfig({ lapCount: laps });
    });

    this.maxDriversInputEl?.addEventListener('change', () => {
      const maxD = Math.max(2, Math.min(16, parseInt(this.maxDriversInputEl?.value || '10', 10)));
      this.updateLobbyConfig({ maxDrivers: maxD });
    });

    this.collisionBtnEl?.addEventListener('click', () => {
      this.updateLobbyConfig({ collisionEnabled: !this.lobbyConfig.collisionEnabled });
    });

    this.publicToggleBtnEl?.addEventListener('click', () => {
      this.updateLobbyConfig({ isPublic: !this.lobbyConfig.isPublic });
    });

    // Driver Readiness & Host Start
    this.readyBtnEl?.addEventListener('click', () => {
      this.toggleLocalReady();
    });

    this.startRaceBtnEl?.addEventListener('click', () => {
      this.launchHostQualifying();
    });

    this.skipQualiBtnEl?.addEventListener('click', () => {
      this.launchHostRaceWithRandomGrid();
    });

    this.dialogEl.querySelector('#webrtc-leave-btn')?.addEventListener('click', () => {
      void this.leaveRoom();
      this.closeModal();
    });

    const loopbackBtn = this.dialogEl.querySelector('#webrtc-loopback-btn') as HTMLButtonElement;
    loopbackBtn.addEventListener('click', () => {
      void this.spawnLocalLoopbackPeer().catch((error: Error) => this.notifySessionLocked(error.message));
    });

    const createOfferBtn = this.dialogEl.querySelector('#webrtc-create-offer-btn') as HTMLButtonElement;
    createOfferBtn.addEventListener('click', async () => {
      const token = await this.createManualOfferInvite();
      if (!token) return;
      if (this.manualSdpTextarea) {
        this.manualSdpTextarea.value = token;
        this.manualSdpTextarea.select();
      }
    });

    const acceptSdpBtn = this.dialogEl.querySelector('#webrtc-accept-sdp-btn') as HTMLButtonElement;
    acceptSdpBtn.addEventListener('click', async () => {
      const raw = this.manualSdpTextarea?.value.trim() || '';
      if (!raw) return;
      const responseToken = await this.acceptManualSdpToken(raw);
      if (responseToken && this.manualSdpTextarea) {
        this.manualSdpTextarea.value = responseToken;
        this.manualSdpTextarea.select();
      }
    });

    this.updateCollisionBtnUI();
    this.updatePublicBtnUI();
  }

  private updateCollisionBtnUI(): void {
    if (!this.collisionBtnEl) return;
    if (this.lobbyConfig.collisionEnabled) {
      this.collisionBtnEl.textContent = 'PHYSICAL CONTACT MODE (ON)';
      this.collisionBtnEl.classList.add('collision-active');
    } else {
      this.collisionBtnEl.textContent = 'GHOST MODE (DEFAULT - OFF)';
      this.collisionBtnEl.classList.remove('collision-active');
    }
  }

  public async refreshPublicRooms(): Promise<PublicRoomSummary[]> {
    if (typeof fetch === 'undefined') return [];
    try {
      const response = await fetch('/api/signal/rooms', { cache: 'no-store' });
      if (!response.ok) return [];
      const data = await response.json();
      return data?.success && Array.isArray(data.rooms) ? data.rooms : [];
    } catch {
      return [];
    }
  }

  private updatePublicBtnUI(): void {
    if (!this.publicToggleBtnEl) return;
    this.publicToggleBtnEl.textContent = this.lobbyConfig.isPublic ? 'PUBLIC' : 'PRIVATE';
    this.publicToggleBtnEl.classList.toggle('public-active', !!this.lobbyConfig.isPublic);
  }

  public copyInviteLink(btn?: HTMLButtonElement): void {
    if (typeof window === 'undefined') return;
    void prefetchIceServers();
    const url = `${window.location.origin}/?room=${this.roomId}`;
    navigator.clipboard?.writeText(url).then(() => {
      if (btn) {
        const originalText = btn.textContent;
        btn.textContent = 'COPIED!';
        setTimeout(() => {
          btn.textContent = originalText;
        }, 1800);
      }
    }).catch(() => {
      prompt('Copy multiplayer join link:', url);
    });
  }

  private renderCircuitSelectOptions(): void {
    if (!this.isDeveloper && isDevOnlyTrack(this.lobbyConfig.circuit)) {
      this.lobbyConfig.circuit = TrackMode.NORDSCHLEIFE;
    }
    if (!this.circuitSelectEl) return;
    const tracks = getVisibleTrackContent(this.isDeveloper);
    this.circuitSelectEl.innerHTML = tracks
      .map(
        (t) =>
          `<option value="${escapeHtml(t.id)}">${t.devOnly ? '[DEV] ' : ''}${escapeHtml(t.name)} (${escapeHtml(t.length)})${
            t.id === TrackMode.PROVING_GROUND ? ' - Standing Start' : ' - Standing F1 5-Light'
          }</option>`
      )
      .join('');
    this.circuitSelectEl.value = this.lobbyConfig.circuit;
  }

  public setDeveloperAccess(isDev: boolean): void {
    this.isDeveloper = isDev;
    this.renderCircuitSelectOptions();
  }

  public openModal(): void {
    if (!this.dialogEl) return;
    this.renderCircuitSelectOptions();
    this.isLobbyOpen = true;
    if (!this.dialogEl.open) {
      this.dialogEl.showModal();
    }
    this.refreshLobbyUI();
  }

  public closeModal(): void {
    this.isLobbyOpen = false;
    if (this.dialogEl && this.dialogEl.open) {
      this.dialogEl.close();
    }
  }

  public toggleModal(): void {
    if (this.isLobbyOpen || this.dialogEl?.open) {
      this.closeModal();
    } else {
      this.openModal();
    }
  }

  public isModalOpen(): boolean {
    return this.isLobbyOpen || this.isGridOpen || !!(this.dialogEl?.open || this.gridDialogEl?.open);
  }

  public setDriverTag(tag: string): void {
    this.driverTag = tag;
    if (isDeveloperTag(tag) && !this.isDeveloper) {
      this.isDeveloper = true;
      this.renderCircuitSelectOptions();
    }
    if (this.statusBadgeEl) {
      this.statusBadgeEl.textContent = `ROOM ${this.roomId} • ${this.driverTag || this.localPeerId}`;
    }
    this.broadcastCustomization({
      liveryIndex: this.localLiveryIndex,
      carNumber: this.localCarNumber,
      driverTag: tag,
      vehicleId: this.localVehicleId,
    });
  }

  public setVehicleId(vehicleId: string): void {
    this.localVehicleId = VehicleRegistry.getVehicle(vehicleId).id;
    this.broadcastCustomization({
      liveryIndex: this.localLiveryIndex,
      carNumber: this.localCarNumber,
      driverTag: this.driverTag || this.localPeerId,
      vehicleId: this.localVehicleId,
    });
  }

  public setLocalCustomization(liveryIndex: number, carNumber: string, tag?: string, vehicleId?: string): void {
    this.localLiveryIndex = liveryIndex;
    this.localCarNumber = carNumber;
    if (vehicleId) this.localVehicleId = VehicleRegistry.getVehicle(vehicleId).id;
    if (tag) this.driverTag = tag;
    this.broadcastCustomization({
      liveryIndex: this.localLiveryIndex,
      carNumber: this.localCarNumber,
      driverTag: this.driverTag || this.localPeerId,
      vehicleId: this.localVehicleId,
    });
  }

  public getPaddockRoster(): PaddockRosterEntry[] {
    const list: PaddockRosterEntry[] = [];
    list.push({
      peerId: this.localPeerId,
      driverTag: this.driverTag || this.localPeerId,
      carNumber: this.localCarNumber,
      liveryIndex: this.localLiveryIndex,
      vehicleId: this.localVehicleId,
      isReady: this.isLocalReady,
      isHost: this.isHost,
      isConnected: true,
      rttMs: 0,
      transportMode: 'local',
    });
    for (const session of this.peers.values()) {
      const isOpen = session.dc?.readyState === 'open';
      list.push({
        peerId: session.peerId,
        driverTag: session.driverTag || session.peerId,
        carNumber: session.carNumber || '80',
        liveryIndex: session.liveryIndex ?? 0,
        vehicleId: session.vehicleId || this.localVehicleId,
        isReady: session.isReady,
        isHost: session.isHost,
        isConnected: isOpen,
        rttMs: isOpen ? Math.round(session.rttMs ?? 0) : 0,
        transportMode: isOpen ? 'p2p' : session.transportMode,
      });
    }
    return list;
  }

  public getFieldDrivers(): FieldDriver[] {
    const list: FieldDriver[] = [
      {
        peerId: this.localPeerId,
        vehicleId: this.localVehicleId,
        carNumber: this.localCarNumber || '80',
      },
    ];
    for (const session of this.peers.values()) {
      if (session.peerId === 'RSR-PACE-91' || session.peerId.startsWith('MANUAL-')) continue;
      list.push({
        peerId: session.peerId,
        vehicleId: session.vehicleId || this.localVehicleId,
        carNumber: session.carNumber || '80',
      });
    }
    list.sort((a, b) => a.peerId.localeCompare(b.peerId));
    return list;
  }

  private prepareSharedFieldConfig(includeQualiTimes: boolean): boolean {
    this.normalizeField();
    const mode = this.lobbyConfig.fieldMode ?? 'off';
    if (mode === 'off') {
      this.lobbyConfig.fieldDrivers = undefined;
      this.lobbyConfig.qualiTimesMs = undefined;
      return true;
    }
    const drivers = this.getFieldDrivers();
    const seed = this.lobbyConfig.fieldSeed ?? Math.floor(1 + Math.random() * 99999);
    try {
      sharedGrid(mode, drivers, this.localPeerId, seed, this.lobbyConfig.collisionEnabled, this.lobbyConfig.circuit);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Incompatible cars for selected AI field.';
      this.notifySessionLocked(msg);
      return false;
    }
    this.lobbyConfig.fieldSeed = seed;
    this.lobbyConfig.fieldDrivers = drivers;
    if (includeQualiTimes) {
      const merged: Record<string, number> = { ...(this.getHostQualiTimes?.() ?? {}) };
      for (const [peerId, res] of this.qualiResults.entries()) {
        if (Number.isFinite(res.bestLapMs) && res.bestLapMs > 10_000) {
          merged[peerId] = Math.round(res.bestLapMs);
        }
      }
      this.lobbyConfig.qualiTimesMs = Object.keys(merged).length > 0 ? merged : undefined;
    } else {
      this.lobbyConfig.qualiTimesMs = undefined;
    }
    return true;
  }

  public broadcastFieldFrame(frame: FieldFrame): void {
    if (!this.isHost || !this.timingSessionId) return;
    const message = { kind: 'ai_field_frame', sessionId: this.timingSessionId, frame };
    const payload = JSON.stringify(message);
    let hasRelayPeer = false;
    for (const session of this.peers.values()) {
      if (session.peerId === 'RSR-PACE-91' || session.peerId.startsWith('MANUAL-')) continue;
      if (session.dc?.readyState === 'open') {
        try {
          session.dc.send(payload);
          continue;
        } catch {
          // Fall through to relay
        }
      }
      hasRelayPeer = true;
    }
    if (hasRelayPeer && this.isConnectedToRoom()) {
      const now = performance.now();
      if (this.lastFieldFrameRelayMs === 0 || now - this.lastFieldFrameRelayMs >= 750) {
        this.lastFieldFrameRelayMs = now;
        void this.sendSignalBrokerMessage('ai_field_frame', message);
      }
    }
  }

  // Show the worst measured peer in each direction. Unavailable data is
  // distinct from a measured zero (solo, relay or an older client).
  public getPoseLoss() {
    let down:number|undefined,up:number|undefined;
    const now=performance.now();
    for(const p of this.peers.values()){
      if (p.transportMode!=='p2p' || p.dc?.readyState!=='open') continue;
      const sample=p.loss?.percent(now);
      if (sample!==undefined) down=Math.max(down ?? 0,sample);
      if (p.outboundLoss!==undefined && now-(p.lossAt ?? 0)<6000) up=Math.max(up ?? 0,p.outboundLoss);
    }
    return {down,up};
  }

  public getTransportSummary(): {
    mode: 'solo' | 'p2p' | 'relay' | 'connecting';
    peerCount: number;
    avgRttMs: number;
  } {
    let realPeers = 0;
    let openPeers = 0;
    let relayPeers = 0;
    let rttSum = 0;
    let rttCount = 0;
    for (const session of this.peers.values()) {
      if (session.peerId === 'RSR-PACE-91' || session.peerId.startsWith('MANUAL-')) continue;
      realPeers++;
      if (session.dc?.readyState === 'open') {
        openPeers++;
        if ((session.rttMs ?? 0) > 0) {
          rttSum += session.rttMs!;
          rttCount++;
        }
      } else if (session.transportMode === 'relay') {
        relayPeers++;
      }
    }
    if (realPeers === 0) return { mode: 'solo', peerCount: 0, avgRttMs: 0 };
    const avgRttMs = rttCount > 0 ? Math.round(rttSum / rttCount) : 0;
    if (openPeers === realPeers) return { mode: 'p2p', peerCount: realPeers, avgRttMs };
    if (relayPeers > 0) return { mode: 'relay', peerCount: realPeers, avgRttMs };
    return { mode: 'connecting', peerCount: realPeers, avgRttMs };
  }

  public toggleLocalReady(): boolean {
    if (this.isSessionActive()) return this.isLocalReady;
    this.isLocalReady = !this.isLocalReady;
    this.broadcastReadyState();
    this.onPaddockRosterUpdate?.(this.getPaddockRoster());
    this.refreshLobbyUI();
    return this.isLocalReady;
  }

  public broadcastCustomization(cust: { liveryIndex: number; carNumber: string; driverTag: string; vehicleId?: string }): void {
    if (cust.driverTag) this.driverTag = cust.driverTag;
    if (typeof cust.liveryIndex === 'number') this.localLiveryIndex = cust.liveryIndex;
    if (cust.carNumber) this.localCarNumber = cust.carNumber;
    if (cust.vehicleId) this.localVehicleId = VehicleRegistry.getVehicle(cust.vehicleId).id;
    void this.sendSignalBrokerMessage('peer_customization', cust);
    this.onPaddockRosterUpdate?.(this.getPaddockRoster());
  }

  public async leaveRoom(): Promise<void> {
    console.log(`[WebRTC Lobby] Leaving signaling room ${this.roomId}...`);
    try {
      if (typeof fetch !== 'undefined') {
        await fetch('/api/signal/leave', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomCode: this.roomId,
            peerId: this.localPeerId,
          }),
        });
      }
    } catch (_err) {}

    void this.sendSignalBrokerMessage('webrtc_peer_left', { peerId: this.localPeerId });
    this.roomGeneration++;
    this.detachFromRoom();
    this.onPaddockRosterUpdate?.(this.getPaddockRoster());
  }

  private clearGridSync(): void {
    if (this.gridSyncFallbackTimer !== null) {
      clearTimeout(this.gridSyncFallbackTimer);
      this.gridSyncFallbackTimer = null;
    }
    this.expectedGridPeers.clear();
    this.loadedGridPeers.clear();
    this.gridSyncReleased = false;
  }

  private detachFromRoom(): void {
    this.clearGridSync();
    this.lastLaunchedTimingSessionId = null;
    this.processedBrokerMessageIds.clear();
    this.pendingIceCandidates.clear();
    this.pendingPeerReady.clear();
    this.pendingPeerCustomization.clear();
    for (const peerId of Array.from(this.peers.keys())) {
      this.removePeer(peerId);
    }
    if (this.loopbackRemotePc) {
      try { this.loopbackRemotePc.close(); } catch (_e) {}
      this.loopbackRemotePc = null;
    }
    this.loopbackRemoteDc = null;
    this.loopbackHistory = [];

    if (this.signalingWs) {
      try { this.signalingWs.close(); } catch (_e) {}
      this.signalingWs = null;
    }
    if (this.signalPollTimer !== null) {
      clearInterval(this.signalPollTimer);
      this.signalPollTimer = null;
    }
    this.signalPollIntervalMs = 1000;
    this.pollInFlight = false;
    this.poseRelayAccumulatorMs = 0;
    this.poseRelayInFlight = false;
    this.lastTimingUpdateRelayMs = 0;
    this.lastTimingSnapshotRelayMs = 0;
    this.signalRejoinInFlight = false;
    this.roomHostId = undefined;
    this.resetSessionState();
  }

  public async returnToPaddock(): Promise<void> {
    this.resetSessionState();
    this.setSignalPollInterval(1000);
    for (const session of this.peers.values()) {
      session.isReady = false;
    }
    void this.sendSignalBrokerMessage('paddock_return', { roomCode: this.roomId });
    if (typeof fetch !== 'undefined') {
      try {
        await fetch('/api/signal/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomCode: this.roomId,
            from: this.localPeerId,
            type: 'lobby_stage_reset',
            payload: { sessionStage: 'paddock' },
          }),
        });
      } catch (_e) {}
    }
    this.onPaddockRosterUpdate?.(this.getPaddockRoster());
  }

  public launchHostRace(): void {
    if (!this.canLaunchSession()) {
      this.notifySessionLocked('All drivers in the room must be ready before the race can start.');
      return;
    }
    const hasQuali = this.qualiResults.size > 0 || Boolean(this.getHostQualiTimes && Object.keys(this.getHostQualiTimes()).length > 0);
    if (!this.prepareSharedFieldConfig(hasQuali)) return;
    this.closeModal();
    this.closeGridModal();
    this.lobbyConfig.sessionStage = 'race';
    this.lobbyConfig.startFormat = resolveStartFormat({
      track: this.lobbyConfig.circuit,
      vehicleCategory: VehicleRegistry.getVehicle(this.localVehicleId).category,
      gridMode: this.lobbyConfig.fieldMode === 'off' ? undefined : this.lobbyConfig.fieldMode,
      preference: this.lobbyConfig.startPreference ?? 'auto',
    });
    this.lobbyConfig.startHoldDurationSec =
      this.lobbyConfig.startFormat === 'rolling_3lights'
        ? 0.2 + Math.random() * 0.6
        : 0.4 + Math.random() * 2.0;
    this.beginTimingSession('race');
    this.lastLaunchedTimingSessionId = this.timingSessionId;
    const gridOrder =
      this.qualiResults.size > 0 || (this.customGridOrder && this.customGridOrder.length > 0)
        ? this.getSeededGridOrder().map((d) => d.peerId)
        : this.getRandomGridOrder();
    this.customGridOrder = gridOrder;
    this.prepareGridSync(gridOrder);
    void this.sendSignalBrokerMessage('race_start_launch', { config: this.lobbyConfig, gridOrder });
    this.onStartRace?.(this.lobbyConfig, gridOrder);
  }

  public getIsHost(): boolean {
    return this.isHost;
  }

  public getRoomCode(): string {
    return this.roomId;
  }

  public createAndJoinNewRoom(): string {
    const newPin = String(Math.floor(1000 + Math.random() * 9000));
    if (this.roomInputEl) {
      this.roomInputEl.value = newPin;
    }
    this.isHost = true;
    this.joinSignalingRoom(newPin);
    return newPin;
  }

  private normalizeField(): void {
    const circuit = this.lobbyConfig.circuit;
    const mode = this.lobbyConfig.fieldMode ?? 'off';
    if (isSpaSpecCircuit(circuit) && fieldModesForCircuit(circuit).includes(mode)) return;
    Object.assign(this.lobbyConfig,{fieldMode:'off',fieldDrivers:undefined,fieldSeed:undefined,qualiTimesMs:undefined});
  }

  public updateLobbyConfig(patch: Partial<LobbyConfig>): void {
    if (!this.isHost || this.isSessionActive()) return;
    if (patch.maxDrivers !== undefined) {
      patch.maxDrivers = Math.max(this.getPaddockRoster().length, Math.max(2, Math.min(16, patch.maxDrivers)));
    }
    Object.assign(this.lobbyConfig, patch);
    this.normalizeField();
    if (patch.collisionEnabled !== undefined) {
      this.updateCollisionBtnUI();
      this.syncPeerColliders();
    }
    if (patch.isPublic !== undefined) {
      this.updatePublicBtnUI();
    }
    this.broadcastLobbyConfig();
    this.onPaddockRosterUpdate?.(this.getPaddockRoster());
  }

  public getLocalPeerId(): string {
    return this.localPeerId;
  }

  public setIsHost(val: boolean): void {
    this.isHost = val;
    if (this.hostSettingsPanelEl) {
      this.hostSettingsPanelEl.style.opacity = val ? '1' : '0.85';
    }
    this.refreshLobbyUI();
    if (this.gridDialogEl?.open) {
      this.refreshGridStagingUI();
    }
  }

  private canAcceptPeer(remotePeerId: string): boolean {
    if (!remotePeerId || remotePeerId === this.localPeerId) return false;
    if (this.peers.has(remotePeerId)) return true;
    return this.getPaddockRoster().length < this.lobbyConfig.maxDrivers;
  }

  private isSessionActive(): boolean {
    return this.lobbyConfig.sessionStage === 'qualifying' ||
      this.lobbyConfig.sessionStage === 'grid_staging' ||
      this.lobbyConfig.sessionStage === 'race' ||
      this.lobbyConfig.sessionStage === 'results';
  }

  private canLaunchSession(): boolean {
    if (!this.isHost) return false;
    const roster = this.getPaddockRoster();
    return roster.length > 0 && roster.every((entry) =>
      entry.peerId === 'RSR-PACE-91' || entry.isReady
    );
  }

  private notifySessionLocked(message: string): void {
    this.onSessionLocked?.(message);
    this.refreshLobbyUI(message);
  }

  private resetSessionState(): void {
    this.clearGridSync();
    this.clearStagedGridPoses();
    this.lastLaunchedTimingSessionId = null;
    this.isLocalReady = false;
    this.isGridReady = false;
    this.customGridOrder = null;
    this.lobbyConfig.qualiTimesMs = undefined;
    this.lobbyConfig.fieldDrivers = undefined;
    this.lobbyConfig.fieldSeed = undefined;
    this.qualiResults.clear();
    this.clearTimingSession();
    this.lobbyConfig.sessionStage = 'lobby';
    this.readyBtnEl?.classList.remove('ready-active');
    if (this.readyBtnEl) this.readyBtnEl.textContent = 'TOGGLE READY: NOT READY';
    this.gridReadyBtnEl?.classList.remove('ready-active');
    if (this.gridReadyBtnEl) this.gridReadyBtnEl.textContent = 'RACE READY: NOT READY';
  }

  public getConnectedPeerCount(): number {
    const now = performance.now();
    let count = 0;
    for (const peer of this.peers.values()) {
      const hasOpenDc = Boolean(peer.dc && peer.dc.readyState === 'open');
      const hasLiveRelay = peer.transportMode === 'relay' && now - peer.lastUpdateMs < 2500;
      if (hasOpenDc || hasLiveRelay) {
        count++;
      }
    }
    return count;
  }

  private getTimingElapsedMs(): number {
    if (this.spaClock) return this.isHost ? this.spaClock.elapsed * 1000 : this.timingSnapshot?.sessionElapsedMs ?? 0;
    return this.timingStartedAtMs > 0
      ? Math.max(0, performance.now() - this.timingStartedAtMs)
      : 0;
  }

  public beginTimingSession(mode: RaceTimingMode, sessionId?: string, totalLaps?: number, circuit = this.lobbyConfig.circuit): RaceTimingSnapshot {
    if (this.timingSessionId && this.timingSessionId === sessionId && this.timingMode === mode && this.timingSnapshot) {
      return this.timingSnapshot;
    }

    this.clearTimingSession();
    this.timingSessionId = sessionId ?? createTimingSessionId();
    this.timingMode = mode;
    this.sessionHostId = this.isHost ? this.localPeerId : this.roomHostId;
    if (mode === 'qualifying') {
      this.qualiResults.clear();
      this.customGridOrder = null;
      this.lobbyConfig.qualiTimesMs = undefined;
      if (isSpaSpecCircuit(circuit))
        this.spaClock = new QualifyingClock(Math.max(60, this.lobbyConfig.qualiTimeLimitSec ?? qualifyingSeconds(circuit)), qualifyingClearance(circuit));
    }
    this.timingTotalLaps = mode === 'qualifying'
      ? Math.max(1, Math.floor(totalLaps ?? this.lobbyConfig.qualiLapCount ?? 3))
      : Math.max(1, Math.floor(totalLaps ?? this.lobbyConfig.lapCount));
    this.timingStartedAtMs = performance.now();
    this.lobbyConfig.timingSessionId = this.timingSessionId;

    for (const driver of this.getPaddockRoster()) {
      if (driver.peerId === 'RSR-PACE-91') continue;
      this.timingEntries.set(driver.peerId, createDriverRaceTiming(driver));
    }

    this.timingSnapshot = buildRaceTimingSnapshot(
      this.timingEntries.values(),
      this.timingSessionId,
      this.timingMode,
      this.timingTotalLaps,
      false,
      Date.now(),
      this.getTimingElapsedMs()
    );
    this.onRaceTimingUpdate?.(this.timingSnapshot);
    return this.timingSnapshot;
  }

  public isTimingSessionActive(mode?: RaceTimingMode): boolean {
    return this.timingSessionId !== null && (mode === undefined || this.timingMode === mode);
  }

  public getRaceTimingSnapshot(): RaceTimingSnapshot | null {
    return this.timingSnapshot;
  }

  public updateLocalTiming(update: DriverRaceTimingUpdate): void {
    if (!this.timingSessionId || this.timingSnapshot?.isFinal) return;
    const current = this.timingEntries.get(this.localPeerId) ?? createDriverRaceTiming({
      peerId: this.localPeerId,
      driverTag: this.driverTag || this.localPeerId,
      carNumber: this.localCarNumber,
      liveryIndex: this.localLiveryIndex,
    });
    const merged = mergeTimingUpdate(current, update, true);
    if (this.isHost && this.spaClock && !this.spaClock.accepts(merged)) return;
    this.timingEntries.set(this.localPeerId, merged);

    if (merged.status === 'finished' && this.timingFirstFinishAtMs === null) {
      this.timingFirstFinishAtMs = performance.now();
    }

    if (this.isHost) {
      this.maybeFinalizeTiming();
      this.publishTimingSnapshot();
      return;
    }

    this.timingSnapshot = buildRaceTimingSnapshot(
      this.timingEntries.values(),
      this.timingSessionId,
      this.timingMode,
      this.timingTotalLaps,
      false,
      Date.now(),
      this.getTimingElapsedMs()
    );
    if (this.spaClock) this.timingSnapshot.qualifyingDurationMs = this.spaClock.duration * 1000;
    this.onRaceTimingUpdate?.(this.timingSnapshot);
    this.sendTimingUpdateToPeers(update);
  }

  public endQualifyingEarly(): void {
    if (!this.isHost || this.timingMode !== 'qualifying') return;
    this.finalizeTimingSession();
  }

  private maybeFinalizeTiming(): void {
    if (!this.timingSessionId || this.timingSnapshot?.isFinal) return;
    if (this.spaClock) return;
    const shouldFinalize = shouldFinalizeTiming(
      this.timingEntries.values(),
      this.timingMode,
      this.timingTotalLaps,
      this.timingStartedAtMs,
      this.timingFirstFinishAtMs,
      performance.now(),
      Math.max(30, this.lobbyConfig.qualiTimeLimitSec ?? 360) * 1000
    );
    if (shouldFinalize) this.finalizeTimingSession();
  }

  private publishTimingSnapshot(): void {
    if (!this.isHost || !this.timingSessionId || this.timingSnapshot?.isFinal) return;
    this.timingSnapshot = buildRaceTimingSnapshot(
      this.timingEntries.values(),
      this.timingSessionId,
      this.timingMode,
      this.timingTotalLaps,
      false,
      Date.now(),
      this.getTimingElapsedMs()
    );
    if (this.spaClock) this.timingSnapshot.qualifyingDurationMs = this.spaClock.duration * 1000;
    this.sendTimingSnapshotToPeers(this.timingSnapshot);
    this.onRaceTimingUpdate?.(this.timingSnapshot);
  }

  private finalizeTimingSession(): void {
    if (!this.isHost || !this.timingSessionId || this.timingSnapshot?.isFinal) return;
    this.timingSnapshot = buildRaceTimingSnapshot(
      this.timingEntries.values(),
      this.timingSessionId,
      this.timingMode,
      this.timingTotalLaps,
      true,
      Date.now(),
      this.getTimingElapsedMs()
    );

    if (this.timingMode === 'qualifying') {
      for (const entry of this.timingSnapshot.standings) {
        if (entry.bestLapTimeMs !== null) {
          this.qualiResults.set(entry.peerId, {
            carNumber: entry.carNumber,
            bestLapMs: entry.bestLapTimeMs,
          });
        }
      }
      if (this.lobbyConfig.fieldDrivers?.length) {
        const times = { ...this.getHostQualiTimes?.() };
        for (const [id, result] of this.qualiResults) times[id] = Math.round(result.bestLapMs);
        this.lobbyConfig.qualiTimesMs = times;
      }
      this.lobbyConfig.sessionStage = 'grid_staging';
    } else {
      this.lobbyConfig.sessionStage = 'results';
    }

    if (this.spaClock) this.timingSnapshot.qualifyingDurationMs = this.spaClock.duration * 1000;
    this.sendTimingSnapshotToPeers(this.timingSnapshot);
    this.onRaceTimingUpdate?.(this.timingSnapshot);
    if (!this.timingFinalNotified) {
      this.timingFinalNotified = true;
      this.onRaceTimingFinal?.(this.timingSnapshot);
    }
  }

  private clearTimingSession(): void {
    for (const p of this.peers.values()) {
      p.pendingHit=p.predictedKick=undefined;
      p.lastHitSeq=p.lastHitAt=p.hitSentAt=undefined;
    }
    this.lastIncident=undefined;
    this.spaClock = undefined;
    this.sessionHostId = undefined;
    this.timingSessionId = null;
    this.timingSnapshot = null;
    this.timingEntries.clear();
    this.timingFirstFinishAtMs = null;
    this.timingFinalNotified = false;
    this.lastTimingUpdateRelayMs = 0;
    this.lastTimingSnapshotRelayMs = 0;
    this.lobbyConfig.timingSessionId = undefined;
  }

  private sendTimingUpdateToPeers(update: DriverRaceTimingUpdate): void {
    if (!this.timingSessionId) return;
    const message: RaceTimingMessage = {
      kind: 'race_timing_update',
      sessionId: this.timingSessionId,
      update,
    };
    const payload = JSON.stringify(message);
    let hasRelayPeer = false;
    for (const session of this.peers.values()) {
      if (session.peerId === 'RSR-PACE-91' || session.peerId.startsWith('MANUAL-')) continue;
      if (session.dc?.readyState === 'open') {
        try {
          session.dc.send(payload);
          continue;
        } catch (_e) {
          // Fall through to HTTP relay for this peer if send throws.
        }
      }
      hasRelayPeer = true;
    }
    if (hasRelayPeer && this.isConnectedToRoom()) {
      const now = performance.now();
      if (
        update.status === 'finished' ||
        this.lastTimingUpdateRelayMs === 0 ||
        now - this.lastTimingUpdateRelayMs >= 1000
      ) {
        this.lastTimingUpdateRelayMs = now;
        void this.sendSignalBrokerMessage('race_timing_update', message);
      }
    }
  }

  private sendTimingSnapshotToPeers(snapshot: RaceTimingSnapshot): void {
    const message: RaceTimingMessage = {
      kind: 'race_timing_snapshot',
      sessionId: snapshot.sessionId,
      snapshot,
      field: snapshot.isFinal ? this.captureFinalField?.() : undefined,
      qualiTimesMs: snapshot.isFinal && snapshot.mode === 'qualifying' ? this.lobbyConfig.qualiTimesMs : undefined,
    };
    const payload = JSON.stringify(message);
    let hasRelayPeer = false;
    for (const session of this.peers.values()) {
      if (session.peerId === 'RSR-PACE-91' || session.peerId.startsWith('MANUAL-')) continue;
      if (session.dc?.readyState === 'open') {
        try {
          session.dc.send(payload);
          continue;
        } catch (_e) {
          // Fall through to HTTP relay for this peer if send throws.
        }
      }
      hasRelayPeer = true;
    }
    if (hasRelayPeer && this.isConnectedToRoom()) {
      const now = performance.now();
      if (
        snapshot.isFinal ||
        this.lastTimingSnapshotRelayMs === 0 ||
        now - this.lastTimingSnapshotRelayMs >= 1000
      ) {
        this.lastTimingSnapshotRelayMs = now;
        void this.sendSignalBrokerMessage('race_timing_snapshot', message);
      }
    }
  }

  private handleTimingMessage(session: RemotePeerSession, message: RaceTimingMessage): void {
    if (!this.timingSessionId || message.sessionId !== this.timingSessionId || this.timingSnapshot?.isFinal) return;

    if (message.kind === 'race_timing_update' && this.isHost && message.update) {
      const current = this.timingEntries.get(session.peerId) ?? createDriverRaceTiming({
        peerId: session.peerId,
        driverTag: session.driverTag || session.peerId,
        carNumber: session.carNumber,
        liveryIndex: session.liveryIndex ?? 0,
      });
      const merged = mergeTimingUpdate(current, message.update, true);
      // A guest on an older client may still report disabled effects.
      if (this.lobbyConfig.penaltiesEnabled === false) merged.penaltySeconds = 0;
      if (this.lobbyConfig.damageEnabled === false) merged.damageCode = 0;
      if (this.spaClock && !this.spaClock.accepts(merged)) return;
      this.timingEntries.set(session.peerId, merged);
      if (merged.status === 'finished' && this.timingFirstFinishAtMs === null) {
        this.timingFirstFinishAtMs = performance.now();
      }
      this.maybeFinalizeTiming();
      this.publishTimingSnapshot();
      return;
    }

    if (message.kind !== 'race_timing_snapshot' || !message.snapshot || message.snapshot.sessionId !== this.timingSessionId) {
      return;
    }

    if (!this.acceptsHostPacket(session.peerId, message.sessionId)) return;
    if (message.snapshot.isFinal) {
      if (message.field) this.onFieldFrame?.(message.field, true);
      if (this.timingMode === 'qualifying') this.lobbyConfig.qualiTimesMs = message.qualiTimesMs;
    }
    this.timingSnapshot = message.snapshot;
    for (const entry of message.snapshot.standings) {
      this.timingEntries.set(entry.peerId, { ...entry });
    }
    if (message.snapshot.isFinal) {
      if (this.timingMode === 'qualifying') {
        this.lobbyConfig.sessionStage = 'grid_staging';
        for (const entry of message.snapshot.standings) {
          if (entry.bestLapTimeMs !== null) {
            this.qualiResults.set(entry.peerId, {
              carNumber: entry.carNumber,
              bestLapMs: entry.bestLapTimeMs,
            });
          }
        }
      } else {
        this.lobbyConfig.sessionStage = 'results';
      }
      this.onRaceTimingUpdate?.(message.snapshot);
      if (!this.timingFinalNotified) {
        this.timingFinalNotified = true;
        this.onRaceTimingFinal?.(message.snapshot);
      }
    } else {
      this.onRaceTimingUpdate?.(message.snapshot);
    }
  }

  public getRemotePeers(): { peerId: string; pos: [number, number, number]; speedKmh: number; steer: number; carNumber: string }[] {
    const list: { peerId: string; pos: [number, number, number]; speedKmh: number; steer: number; carNumber: string }[] = [];
    for (const p of this.peers.values()) {
      list.push({
        peerId: p.peerId,
        pos: [p.meshGroup.position.x, p.meshGroup.position.y, p.meshGroup.position.z],
        speedKmh: p.speedKmh,
        steer: p.steerAngleRad,
        carNumber: p.carNumber,
      });
    }
    return list;
  }

  public isLocalGhostInvulnerableActive(): boolean {
    return this.isLocalGhostInvulnerable;
  }

  private hitSeq=0;
  public onReceivedImpact?: (x:number,z:number,fault:ContactKick['fault'])=>void;
  public lastIncident?: {peer:string;fault:ContactKick['fault'];at:number};

  // One authority per directly connected pair. The receiver still separates
  // overlapping bodies locally, but never applies the velocity exchange twice.
  public prepareContacts(body:MutableChassisBody, peers:PeerPhysicsSnapshot[]) {
    if (!this.lobbyConfig.collisionEnabled || this.isLocalGhostInvulnerable) return;
    const now=performance.now(), local=body.translation();
    for(const peer of peers) {
      const p=this.peers.get(peer.peerId);
      if (!p || p.dc?.readyState!=='open') continue; // relay peers solve their own half
      const hit=p.pendingHit;
      p.pendingHit=undefined;
      if(Math.hypot(local.x-peer.pos[0],local.z-peer.pos[2])>9 || Math.abs(local.y-peer.pos[1])>1.5) continue;
      if(this.localPeerId>p.peerId) {
        peer.receiveOnly=true;
        if(!hit || now-hit.received>120) continue;
        const v=body.linvel(),w=body.angvel();
        body.setLinvel({x:v.x+hit.x,y:v.y,z:v.z+hit.z},true);
        body.setAngvel({x:w.x,y:Math.max(-3.5,Math.min(3.5,w.y+hit.yaw)),z:w.z},true);
        this.onReceivedImpact?.(hit.x,hit.z,hit.fault);
        this.lastIncident={peer:p.peerId,fault:hit.fault,at:now};
      } else {
        // Compensate for the interpolated remote pose until a new velocity arrives.
        if (now-(p.hitSentAt ?? -Infinity)<100 && p.predictedKick) {
          peer.vel[0]+=p.predictedKick.x;
          peer.vel[2]+=p.predictedKick.z;
          peer.receiveOnly=true;
        }
        peer.onImpact=kick=>{
          if(Math.hypot(kick.x,kick.z)<.05) return;
          p.predictedKick=kick;
          p.hitSentAt=now;
          peer.receiveOnly=true;
          this.lastIncident={peer:p.peerId,fault:kick.fault,at:now};
          const packet=JSON.stringify({kind:'contact',timingSessionId:this.timingSessionId,
            payload:{...kick,seq:++this.hitSeq}});
          try {
            p.dc?.send(packet);
            // Telemetry is unordered and unreliable. The receiver deduplicates by sequence.
            p.dc?.send(packet);
          } catch { /* A disconnected peer returns to local relay prediction. */ }
        };
      }
    }
  }

  public getActivePeerPhysicsStates(): PeerPhysicsSnapshot[] {
    const list: PeerPhysicsSnapshot[] = [];
    for (const p of this.peers.values()) {
      if (!p.meshGroup.visible || p.meshGroup.position.y <= -50) continue;
      list.push({
        flashing: p.rig.flashing,
        peerId: p.peerId,
        pos: [p.meshGroup.position.x, p.meshGroup.position.y, p.meshGroup.position.z],
        quat: [
          p.meshGroup.quaternion.x,
          p.meshGroup.quaternion.y,
          p.meshGroup.quaternion.z,
          p.meshGroup.quaternion.w,
        ],
        vel: [p.vel[0], p.vel[1], p.vel[2]],
        speedKmh: p.speedKmh,
      });
    }
    return list;
  }

  public isConnectedToRoom(): boolean {
    return Boolean(
      this.signalPollTimer !== null ||
      (this.signalingWs && this.signalingWs.readyState === WebSocket.OPEN)
    );
  }

  /**
   * Connects to the serverless signaling broker and WebSocket (if available) for automatic WebRTC P2P discovery.
   */
  public joinSignalingRoom(roomId: string): void {
    const normalizedRoomId = roomId.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{4,8}$/.test(normalizedRoomId)) {
      this.notifySessionLocked('Room codes must be 4–8 letters or numbers.');
      return;
    }

    const previousRoomId = this.roomId;
    const changingRoom = previousRoomId !== normalizedRoomId;
    if (!changingRoom && this.isConnectedToRoom()) {
      this.refreshLobbyUI();
      return;
    }

    if (changingRoom) {
      if (this.isConnectedToRoom() || this.peers.size > 0) {
        void fetch('/api/signal/leave', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomCode: previousRoomId, peerId: this.localPeerId }),
        }).catch(() => {});
      }
      this.roomGeneration++;
      this.detachFromRoom();
    }

    this.roomId = normalizedRoomId;
    this.lobbyConfig.roomCode = this.roomId;
    const generation = ++this.roomGeneration;

    if (this.roomInputEl) {
      this.roomInputEl.value = this.roomId;
    }

    if (typeof window === 'undefined') return;
    void prefetchIceServers();

    if (typeof fetch !== 'undefined') {
      fetch('/api/signal/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomCode: this.roomId,
          peerId: this.localPeerId,
          driverTag: this.driverTag || this.localPeerId,
          isHost: this.isHost,
        }),
      })
        .then((r) => r.json())
        .then(async (data) => {
          if (generation !== this.roomGeneration || this.roomId !== normalizedRoomId) return;
          if (data && data.success) {
            this.isHost = !!data.isHost;
            const incomingCircuit = data.circuit || this.lobbyConfig.circuit;
            const shouldNormalizeToSpa =
              this.isHost &&
              !isSpaSpecCircuit(incomingCircuit) &&
              (!Array.isArray(data.activePeers) || data.activePeers.length === 0);
            this.applyIncomingLobbyConfig({
              circuit: shouldNormalizeToSpa ? TrackMode.SPA_FRANCORCHAMPS : incomingCircuit,
              sessionStage: data.sessionStage || 'lobby',
              lapCount: data.lapCount ?? this.lobbyConfig.lapCount,
              collisionEnabled: data.collisionEnabled ?? this.lobbyConfig.collisionEnabled,
              maxDrivers: data.maxDrivers ?? this.lobbyConfig.maxDrivers,
              isPublic: data.isPublic ?? this.lobbyConfig.isPublic,
            } as Partial<LobbyConfig>);
            if (shouldNormalizeToSpa) {
              this.broadcastLobbyConfig();
            }
            await this.reconcileActivePeers(data.activePeers, data.peerDetails);
            this.closeModal();
            this.onEnterPaddock?.(this.roomId, this.isHost);
            this.onPaddockRosterUpdate?.(this.getPaddockRoster());
            this.refreshLobbyUI(`ROOM: ${this.roomId}`);
          } else if (data && !data.success) {
            const msg = data.message || 'Session is currently in progress. Please wait for the host to return to the paddock.';
            this.notifySessionLocked(msg);
          }
        })
        .catch(() => {
          if (generation === this.roomGeneration) {
            this.notifySessionLocked('Could not reach the signaling server. Retrying is safe.');
          }
        });

      this.signalPollIntervalMs = 1000;
      this.pollInFlight = false;
      this.signalPollTimer = window.setInterval(() => {
        void this.pollSignalBroker();
      }, this.signalPollIntervalMs);
    }

    const host = window.location.hostname || '';
    const isLocalWsHost =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);

    if (isLocalWsHost) {
      try {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}/ws?role=peer&room=${encodeURIComponent(
          this.roomId
        )}&peerId=${encodeURIComponent(this.localPeerId)}`;

        const ws = new WebSocket(wsUrl);
        this.signalingWs = ws;
        ws.onopen = () => {
          if (generation !== this.roomGeneration) return;
          this.refreshLobbyUI(`ROOM: ${this.roomId}`);
          this.broadcastLobbyConfig();
        };

        ws.onmessage = async (ev) => {
          if (generation !== this.roomGeneration || typeof ev.data !== 'string') return;
          try {
            const msg = JSON.parse(ev.data);
            await this.handleIncomingBrokerMessage(msg);
          } catch (_e) {
            // Ignore malformed signaling messages.
          }
        };

        ws.onerror = () => {
          // WebSocket unavailable, serverless HTTP broker handles signaling.
        };
      } catch (_err) {
        // Ignore WebSocket init failure on serverless host.
      }
    }
  }

  private isPeerDataChannelHealthy(session: RemotePeerSession, nowMs: number = performance.now()): boolean {
    if (!session.dc || session.dc.readyState !== 'open') return false;
    if (session.peerId === 'RSR-PACE-91' || session.peerId.startsWith('MANUAL-')) return true;
    // Allow initial grace window right after DC opens before enforcing liveness watchdog.
    if (session.dcOpenedAtMs > 0 && nowMs - session.dcOpenedAtMs < 6000) return true;
    // Only enforce silence watchdog during active sessions or if we have received at least one packet.
    const expectsTraffic =
      session.hasLivePoseInSession ||
      this.lobbyConfig.sessionStage === 'race' ||
      this.lobbyConfig.sessionStage === 'qualifying';
    if (!expectsTraffic && session.lastPacketReceivedMs === 0) return true;
    if (session.lastPacketReceivedMs > 0 && nowMs - session.lastPacketReceivedMs > 5500) {
      return false;
    }
    return true;
  }

  private sendControlOverDataChannel(
    type: string,
    payload: any,
    to?: string
  ): Set<string> {
    const reached = new Set<string>();
    const encoded = JSON.stringify({
      kind: '__ctrl',
      from: this.localPeerId,
      type,
      payload,
    });
    const targets =
      to && to !== 'all'
        ? [this.peers.get(to)].filter((s): s is RemotePeerSession => Boolean(s))
        : Array.from(this.peers.values());
    for (const session of targets) {
      if (session.dc && session.dc.readyState === 'open' && typeof session.dc.send === 'function') {
        try {
          session.dc.send(encoded);
          reached.add(session.peerId);
        } catch (_e) {
          // Fall back to HTTP broker for this peer.
        }
      }
    }
    return reached;
  }

  public broadcastWorldRecord(
    driverTag: string,
    circuitId: string,
    vehicleClass: string,
    lapTimeMs: number
  ): void {
    void this.sendSignalBrokerMessage('wr_announced', {
      driverTag,
      circuitId,
      vehicleClass,
      lapTimeMs,
    });
  }

  public async sendSignalBrokerMessage(type: string, payload: any, to?: string): Promise<void> {
    const isPeerOnlyControl =
      type === 'peer_customization' ||
      type === 'peer_ready_sync' ||
      type === 'race_timing_update' ||
      type === 'race_timing_snapshot' ||
      type === 'ai_field_frame' ||
      type === 'race_grid_loaded' ||
      type === 'quali_lap_result' ||
      type === 'grid_ready_sync' ||
      type === 'grid_order_update' ||
      type === 'wr_announced';

    const isRoomStateMutation =
      type === 'lobby_config_update' ||
      type === 'race_start_qualifying' ||
      type === 'race_start_launch' ||
      type === 'lobby_stage_reset' ||
      type === 'paddock_return';

    // 0. Route peer-only control messages over open DataChannels first to slash HTTP/cache writes.
    let missingDcTargetIds: string[] = [];
    if (isPeerOnlyControl) {
      const reached = this.sendControlOverDataChannel(type, payload, to);
      if (to && to !== 'all') {
        if (reached.has(to)) return;
        missingDcTargetIds = [to];
      } else {
        const realPeers = Array.from(this.peers.keys()).filter(
          (id) => id !== 'RSR-PACE-91' && !id.startsWith('MANUAL-')
        );
        missingDcTargetIds = realPeers.filter((id) => !reached.has(id));
        // Every active remote peer received it directly over P2P DataChannel (zero HTTP writes!).
        if (realPeers.length > 0 && missingDcTargetIds.length === 0) return;
      }
    }

    // 1. Send via local WebSocket if connected
    let sentViaWs = false;
    if (this.signalingWs && this.signalingWs.readyState === WebSocket.OPEN) {
      try {
        this.signalingWs.send(
          JSON.stringify({
            type,
            from: this.localPeerId,
            to,
            ...payload,
          })
        );
        sentViaWs = true;
      } catch (_e) {
        // Ignore
      }
    }

    // Skip duplicate HTTP write when local WS already delivered a non-room-state message.
    if (sentViaWs && !isRoomStateMutation) return;

    // 2. Send via serverless signaling endpoint on Vercel
    if (typeof fetch !== 'undefined') {
      const targetTo =
        isPeerOnlyControl && !to && missingDcTargetIds.length === 1
          ? missingDcTargetIds[0]
          : to;
      try {
        await fetch('/api/signal/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomCode: this.roomId,
            from: this.localPeerId,
            to: targetTo,
            type,
            payload,
          }),
        });
      } catch (_e) {
        // Ignore
      }
    }
  }

  private setSignalPollInterval(nextIntervalMs: number): void {
    if (typeof window === 'undefined' || this.signalPollTimer === null) return;
    if (this.signalPollIntervalMs === nextIntervalMs) return;
    this.signalPollIntervalMs = nextIntervalMs;
    clearInterval(this.signalPollTimer);
    this.signalPollTimer = window.setInterval(() => {
      void this.pollSignalBroker();
    }, nextIntervalMs);
  }

  public async pollSignalBroker(): Promise<void> {
    if (typeof fetch === 'undefined' || this.pollInFlight) return;
    if (typeof document !== 'undefined') {
      if (document.visibilityState === 'hidden') {
        this.setSignalPollInterval(6000);
      } else if (this.signalPollIntervalMs >= 6000) {
        this.setSignalPollInterval(750);
      }
    }
    this.pollInFlight = true;
    const roomId = this.roomId;
    const generation = this.roomGeneration;
    try {
      const res = await fetch(
        `/api/signal/poll?room=${encodeURIComponent(roomId)}&peerId=${encodeURIComponent(this.localPeerId)}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (generation !== this.roomGeneration || roomId !== this.roomId || !data) return;
      if (!data.success) {
        if (this.isConnectedToRoom() && !this.signalRejoinInFlight) {
          this.signalRejoinInFlight = true;
          try {
            const joinRes = await fetch('/api/signal/join', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                roomCode: roomId,
                peerId: this.localPeerId,
                driverTag: this.driverTag || this.localPeerId,
                isHost: this.isHost,
                circuit: this.lobbyConfig.circuit,
                lapCount: this.lobbyConfig.lapCount,
                collisionEnabled: this.lobbyConfig.collisionEnabled,
                maxDrivers: this.lobbyConfig.maxDrivers,
                isPublic: this.lobbyConfig.isPublic,
                sessionStage: this.lobbyConfig.sessionStage,
              }),
            });
            if (joinRes.ok) {
              const joinData = await joinRes.json();
              if (generation === this.roomGeneration && roomId === this.roomId && joinData?.success && Array.isArray(joinData.activePeers)) {
                await this.reconcileActivePeers(joinData.activePeers, joinData.peerDetails);
              }
            }
          } finally {
            this.signalRejoinInFlight = false;
          }
        }
        return;
      }

      if (!this.isHost && (
        data.circuit !== this.lobbyConfig.circuit ||
        data.lapCount !== this.lobbyConfig.lapCount ||
        data.collisionEnabled !== this.lobbyConfig.collisionEnabled ||
        data.maxDrivers !== this.lobbyConfig.maxDrivers ||
        data.isPublic !== this.lobbyConfig.isPublic
      )) {
        this.applyIncomingLobbyConfig({
          circuit: data.circuit,
          lapCount: data.lapCount,
          collisionEnabled: data.collisionEnabled,
          maxDrivers: data.maxDrivers,
          isPublic: data.isPublic,
        });
      }

      // Reconcile active peers symmetrically for both Host and Guests
      if (Array.isArray(data.activePeers)) {
        await this.reconcileActivePeers(data.activePeers, data.peerDetails);
      }

      // Process pending queued messages (never abort batch on a single ICE/signal error)
      if (Array.isArray(data.messages)) {
        for (const msg of data.messages) {
          if (generation !== this.roomGeneration || roomId !== this.roomId) return;
          try {
            await this.handleIncomingBrokerMessage(msg);
          } catch (_err) {
            // Keep processing subsequent signaling/ready messages
          }
        }
      }
    } catch (_e) {
      // Ignore poll network failures
    } finally {
      this.pollInFlight = false;
    }
  }

  private async flushPendingIceCandidates(remotePeerId: string, session: RemotePeerSession): Promise<void> {
    const queued = this.pendingIceCandidates.get(remotePeerId);
    if (!queued || queued.length === 0) return;
    this.pendingIceCandidates.delete(remotePeerId);
    for (const item of queued) {
      if (
        typeof item.epoch === 'number' &&
        session.offerEpoch > 0 &&
        item.epoch < session.offerEpoch
      ) {
        continue;
      }
      try {
        await session.pc.addIceCandidate(new RTCIceCandidate(item.candidate));
      } catch (_err) {
        // Ignore stale or duplicate ICE candidates
      }
    }
  }

  private shouldInitiateConnection(remotePeerId: string, remoteIsHost: boolean): boolean {
    if (this.isHost && !remoteIsHost) return true;
    if (!this.isHost && remoteIsHost) return false;
    return this.localPeerId < remotePeerId;
  }

  private async reconcileActivePeers(
    activePeers?: string[],
    peerDetails?: Array<{ peerId: string; driverTag?: string; isHost?: boolean }>
  ): Promise<void> {
    const detailsMap = new Map<string, { driverTag?: string; isHost?: boolean }>();
    if (Array.isArray(peerDetails)) {
      const host = peerDetails.find(detail => detail.isHost);
      if (host) {
        this.roomHostId = host.peerId;
        if (!this.isHost && this.timingSessionId) this.sessionHostId = host.peerId;
      }
      for (const detail of peerDetails) {
        if (detail?.peerId && detail.peerId !== this.localPeerId) {
          detailsMap.set(detail.peerId, detail);
        }
      }
    }

    if (Array.isArray(activePeers)) {
      const activeSet = new Set<string>(activePeers);
      for (const existingPeerId of Array.from(this.peers.keys())) {
        if (existingPeerId === 'RSR-PACE-91' || existingPeerId.startsWith('MANUAL-')) continue;
        if (!activeSet.has(existingPeerId)) {
          this.removePeer(existingPeerId);
        }
      }
    }

    const candidates = Array.isArray(activePeers) ? activePeers : Array.from(detailsMap.keys());
    const now = Date.now();
    let rosterDirty = false;

    for (const remotePeerId of candidates) {
      if (!remotePeerId || remotePeerId === this.localPeerId) continue;
      const detail = detailsMap.get(remotePeerId);
      const existing = this.peers.get(remotePeerId);

      if (existing) {
        if (detail?.driverTag && existing.driverTag !== detail.driverTag) {
          existing.driverTag = detail.driverTag;
          rosterDirty = true;
        }
        if (typeof detail?.isHost === 'boolean' && existing.isHost !== detail.isHost) {
          existing.isHost = detail.isHost;
          rosterDirty = true;
        }
        const pcFailed =
          existing.pc.connectionState === 'failed' || existing.pc.iceConnectionState === 'failed';
        const dcOpen = existing.dc?.readyState === 'open';
        const lastAttemptMs = Math.max(
          existing.createdAtMs,
          existing.lastOfferSentMs,
          existing.lastOfferRequestMs
        );
        const retryDelayMs = Math.min(15000, 6000 + existing.reconnectAttempts * 4000);

        if (!dcOpen) {
          if (!this.shouldInitiateConnection(remotePeerId, existing.isHost)) {
            if (!existing.pc.remoteDescription && now - lastAttemptMs > 3000) {
              existing.lastOfferRequestMs = now;
              void this.sendSignalBrokerMessage('webrtc_offer_request', {}, remotePeerId);
            } else if ((pcFailed && now - lastAttemptMs > 4000) || now - lastAttemptMs > retryDelayMs) {
              existing.reconnectAttempts = Math.min(existing.reconnectAttempts + 1, 4);
              existing.lastOfferRequestMs = now;
              void this.sendSignalBrokerMessage('webrtc_offer_request', {}, remotePeerId);
            }
          } else if ((pcFailed && now - lastAttemptMs > 4000) || now - lastAttemptMs > retryDelayMs) {
            existing.reconnectAttempts = Math.min(existing.reconnectAttempts + 1, 4);
            existing.lastOfferSentMs = now;
            void this.reinitiatePeerConnection(remotePeerId);
          }
        }
        continue;
      }

      if (detail) {
        const prev = this.pendingPeerCustomization.get(remotePeerId) || {};
        this.pendingPeerCustomization.set(remotePeerId, {
          ...prev,
          ...(detail.driverTag ? { driverTag: detail.driverTag } : {}),
          ...(typeof detail.isHost === 'boolean' ? { isHost: detail.isHost } : {}),
        });
      }

      if (!this.canAcceptPeer(remotePeerId)) {
        continue;
      }

      const remoteIsHost = Boolean(detail?.isHost);
      if (this.shouldInitiateConnection(remotePeerId, remoteIsHost)) {
        await this.initiatePeerConnection(remotePeerId);
        this.syncLocalStateToPeer(remotePeerId);
      } else {
        const created = this.createPeerSession(remotePeerId, false);
        if (created) {
          created.lastOfferRequestMs = now;
          this.syncLocalStateToPeer(remotePeerId);
          void this.sendSignalBrokerMessage('webrtc_offer_request', {}, remotePeerId);
        }
      }
    }

    if (rosterDirty) {
      this.refreshLobbyUI();
      this.onPaddockRosterUpdate?.(this.getPaddockRoster());
    }
  }

  private prepareGridSync(gridOrder?: string[]): void {
    this.clearGridSync();
    const expected = new Set<string>([this.localPeerId]);
    if (Array.isArray(gridOrder) && gridOrder.length > 0) {
      for (const id of gridOrder) {
        if (id && id !== 'RSR-PACE-91') expected.add(id);
      }
    } else {
      for (const peerId of this.peers.keys()) {
        if (peerId !== 'RSR-PACE-91' && !peerId.startsWith('MANUAL-')) {
          expected.add(peerId);
        }
      }
    }
    this.expectedGridPeers = expected;
  }

  public notifyLocalGridLoaded(): void {
    if (this.gridSyncReleased) {
      this.onRaceLightsSync?.(this.lobbyConfig.startHoldDurationSec ?? 1.2);
      return;
    }

    this.loadedGridPeers.add(this.localPeerId);
    const payload = {
      kind: 'race_grid_loaded',
      peerId: this.localPeerId,
      timingSessionId: this.timingSessionId,
    };
    const encoded = JSON.stringify(payload);
    for (const session of this.peers.values()) {
      if (session.dc && session.dc.readyState === 'open') {
        try {
          session.dc.send(encoded);
        } catch (_e) {
          // HTTP broker fallback delivers reliably below.
        }
      }
    }
    void this.sendSignalBrokerMessage('race_grid_loaded', {
      peerId: this.localPeerId,
      timingSessionId: this.timingSessionId,
    });

    if (this.gridSyncFallbackTimer === null) {
      const timeoutMs = this.isHost ? 12000 : 15000;
      const timer = setTimeout(() => {
        this.gridSyncFallbackTimer = null;
        if (!this.gridSyncReleased) {
          this.releaseSynchronizedRaceLights();
        }
      }, timeoutMs);
      (timer as { unref?: () => void }).unref?.();
      this.gridSyncFallbackTimer = timer;
    }

    if (this.isHost) {
      this.checkAllGridPeersLoaded();
    }
  }

  private handleGridLoadedSignal(peerId: string, timingSessionId?: string | null): void {
    if (!peerId) return;
    if (timingSessionId && this.timingSessionId && timingSessionId !== this.timingSessionId) {
      return;
    }
    this.loadedGridPeers.add(peerId);
    if (this.isHost) {
      this.checkAllGridPeersLoaded();
    }
  }

  private checkAllGridPeersLoaded(): void {
    if (!this.isHost || this.gridSyncReleased) return;
    if (!this.loadedGridPeers.has(this.localPeerId)) return;

    const requiredPeers = new Set<string>([this.localPeerId]);
    for (const id of this.expectedGridPeers) {
      if (id === this.localPeerId || this.peers.has(id)) {
        requiredPeers.add(id);
      }
    }
    for (const peerId of this.peers.keys()) {
      if (peerId !== 'RSR-PACE-91' && !peerId.startsWith('MANUAL-')) {
        requiredPeers.add(peerId);
      }
    }

    for (const requiredId of requiredPeers) {
      if (!this.loadedGridPeers.has(requiredId)) {
        return;
      }
    }
    this.releaseSynchronizedRaceLights();
  }

  private releaseSynchronizedRaceLights(): void {
    if (this.gridSyncReleased) return;
    this.gridSyncReleased = true;
    if (this.gridSyncFallbackTimer !== null) {
      clearTimeout(this.gridSyncFallbackTimer);
      this.gridSyncFallbackTimer = null;
    }
    const holdDurationSec = this.lobbyConfig.startHoldDurationSec ?? 1.2;
    if (this.isHost) {
      const encoded = JSON.stringify({
        kind: 'race_lights_go',
        holdDurationSec,
        timingSessionId: this.timingSessionId,
      });
      for (const session of this.peers.values()) {
        if (session.dc && session.dc.readyState === 'open') {
          try {
            session.dc.send(encoded);
          } catch (_e) {
            // HTTP broker fallback delivers reliably below.
          }
        }
      }
      void this.sendSignalBrokerMessage('race_lights_go', {
        holdDurationSec,
        timingSessionId: this.timingSessionId,
      });
    }
    this.onRaceLightsSync?.(holdDurationSec);
  }

  private handleLightsGoSignal(holdDurationSec?: number, timingSessionId?: string | null): void {
    if (timingSessionId && this.timingSessionId && timingSessionId !== this.timingSessionId) {
      return;
    }
    if (typeof holdDurationSec === 'number' && isFinite(holdDurationSec)) {
      this.lobbyConfig.startHoldDurationSec = holdDurationSec;
    }
    this.gridSyncReleased = true;
    if (this.gridSyncFallbackTimer !== null) {
      clearTimeout(this.gridSyncFallbackTimer);
      this.gridSyncFallbackTimer = null;
    }
    this.onRaceLightsSync?.(this.lobbyConfig.startHoldDurationSec ?? 1.2);
  }

  private async reinitiatePeerConnection(remotePeerId: string): Promise<void> {
    if (!remotePeerId || remotePeerId === this.localPeerId) return;
    const existing = this.peers.get(remotePeerId);
    if (existing?.dc?.readyState === 'open') return;
    const now = Date.now();
    const isFailed =
      existing?.pc.connectionState === 'failed' || existing?.pc.iceConnectionState === 'failed';
    // Ignore duplicate offer requests while our initial/recent offer is still fresh to prevent glare
    if (
      existing &&
      !isFailed &&
      !existing.pc.remoteDescription &&
      existing.lastOfferSentMs > 0 &&
      now - existing.lastOfferSentMs < 4000
    ) {
      return;
    }
    const iceServers = await getIceServers();
    const current = this.peers.get(remotePeerId);
    if (!current) {
      if (this.canAcceptPeer(remotePeerId)) {
        await this.initiatePeerConnection(remotePeerId);
      }
      return;
    }
    if (current.dc?.readyState === 'open') return;
    current.offerEpoch = (current.offerEpoch || 0) + 1;
    current.lastOfferSentMs = Date.now();
    // Keep candidates from the current/new epoch so fast answers/candidates are not dropped.
    const existingQueue = this.pendingIceCandidates.get(remotePeerId);
    if (existingQueue && existingQueue.length > 0) {
      const kept = existingQueue.filter(
        (item) => item.epoch === undefined || item.epoch >= current.offerEpoch - 1
      );
      if (kept.length > 0) {
        this.pendingIceCandidates.set(remotePeerId, kept);
      } else {
        this.pendingIceCandidates.delete(remotePeerId);
      }
    }
    if (current.iceRecoveryTimer) {
      clearTimeout(current.iceRecoveryTimer);
      current.iceRecoveryTimer = null;
    }
    try {
      current.pc.close();
    } catch (_e) {}
    this.attachPeerConnection(current, true, iceServers);
    const offer = await current.pc.createOffer();
    await current.pc.setLocalDescription(offer);
    void this.sendSignalBrokerMessage(
      'webrtc_offer',
      { sdp: current.pc.localDescription, epoch: current.offerEpoch },
      remotePeerId
    );
  }

  private syncLocalStateToPeer(remotePeerId: string): void {
    if (!remotePeerId || remotePeerId === this.localPeerId) return;
    void this.sendSignalBrokerMessage(
      'peer_ready_sync',
      { isReady: this.isLocalReady, isHost: this.isHost },
      remotePeerId
    );
    void this.sendSignalBrokerMessage(
      'peer_customization',
      {
        liveryIndex: this.localLiveryIndex,
        carNumber: this.localCarNumber,
        driverTag: this.driverTag || this.localPeerId,
        vehicleId: this.localVehicleId,
        isHost: this.isHost,
      },
      remotePeerId
    );
    if (this.isHost) {
      void this.sendSignalBrokerMessage('lobby_config_update', { config: this.lobbyConfig }, remotePeerId);
    }
  }

  private async handleIncomingBrokerMessage(msg: any): Promise<void> {
    if (!msg || !msg.type) return;
    if (typeof msg.id === 'string') {
      if (this.processedBrokerMessageIds.has(msg.id)) return;
      this.processedBrokerMessageIds.add(msg.id);
      if (this.processedBrokerMessageIds.size > 512) {
        const oldestId = this.processedBrokerMessageIds.values().next().value;
        if (oldestId) this.processedBrokerMessageIds.delete(oldestId);
      }
    }

    if (msg.type === 'peer_joined' && msg.from) {
      const joinedHost = !!(msg.payload?.isHost ?? msg.isHost);
      const joinedTag = msg.payload?.driverTag ?? msg.driverTag;
      if (!this.peers.has(msg.from) && this.canAcceptPeer(msg.from)) {
        if (this.shouldInitiateConnection(msg.from, joinedHost)) {
          await this.initiatePeerConnection(msg.from);
        } else {
          const created = this.createPeerSession(msg.from, false);
          if (created) {
            created.lastOfferRequestMs = Date.now();
            void this.sendSignalBrokerMessage('webrtc_offer_request', {}, msg.from);
          }
        }
      }
      const session = this.peers.get(msg.from);
      if (session) {
        session.isHost = joinedHost;
        if (joinedTag) session.driverTag = joinedTag;
        session.rig.setDriverIdentity(session.carNumber, session.driverTag || session.peerId);
        this.refreshLobbyUI();
        this.onPaddockRosterUpdate?.(this.getPaddockRoster());
      } else {
        const prev = this.pendingPeerCustomization.get(msg.from) || {};
        this.pendingPeerCustomization.set(msg.from, {
          ...prev,
          isHost: joinedHost,
          ...(joinedTag ? { driverTag: joinedTag } : {}),
        });
      }
      this.syncLocalStateToPeer(msg.from);
    } else if (msg.type === 'host_changed' && (msg.hostPeerId || msg.payload?.hostPeerId)) {
      const hostPeerId = msg.hostPeerId || msg.payload.hostPeerId;
      const promoted = hostPeerId === this.localPeerId;
      for (const session of this.peers.values()) {
        session.isHost = session.peerId === hostPeerId;
      }
      this.roomHostId = this.sessionHostId = hostPeerId;
      this.setIsHost(promoted);
      if (promoted) {
        this.broadcastLobbyConfig();
        if (this.isTimingSessionActive()) this.publishTimingSnapshot();
      }
      this.onPaddockRosterUpdate?.(this.getPaddockRoster());
    } else if (msg.type === 'webrtc_room_peers' && Array.isArray(msg.peers)) {
      await this.reconcileActivePeers(msg.peers, msg.peerDetails);
    } else if (msg.type === 'webrtc_offer_request' && msg.from) {
      await this.reinitiatePeerConnection(msg.from);
      this.syncLocalStateToPeer(msg.from);
    } else if (msg.type === 'webrtc_offer' && msg.from && (msg.sdp || msg.payload?.sdp)) {
      if (this.canAcceptPeer(msg.from)) {
        const epoch = msg.epoch ?? msg.payload?.epoch;
        await this.handleIncomingOffer(
          msg.from,
          msg.sdp || msg.payload?.sdp,
          typeof epoch === 'number' ? epoch : undefined
        );
      }
    } else if (msg.type === 'webrtc_answer' && msg.from && (msg.sdp || msg.payload?.sdp)) {
      const epoch = msg.epoch ?? msg.payload?.epoch;
      await this.handleIncomingAnswer(
        msg.from,
        msg.sdp || msg.payload?.sdp,
        typeof epoch === 'number' ? epoch : undefined
      );
    } else if (msg.type === 'webrtc_ice' && msg.from && (msg.candidate || msg.payload?.candidate)) {
      const candidate = msg.candidate || msg.payload?.candidate;
      const iceEpoch = msg.epoch ?? msg.payload?.epoch;
      const session = this.peers.get(msg.from);
      if (
        session &&
        typeof iceEpoch === 'number' &&
        session.offerEpoch > 0 &&
        iceEpoch !== session.offerEpoch
      ) {
        return;
      }
      if (!session || !session.pc.remoteDescription) {
        const queue = this.pendingIceCandidates.get(msg.from) || [];
        if (queue.length < 64) {
          queue.push({
            epoch: typeof iceEpoch === 'number' ? iceEpoch : undefined,
            candidate,
          });
          this.pendingIceCandidates.set(msg.from, queue);
        }
      } else {
        try {
          await session.pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (_err) {
          // Ignore invalid or late ICE candidate
        }
      }
    } else if (msg.type === 'peer_pose_relay' && msg.from) {
      const session = this.peers.get(msg.from);
      const relayPayload = msg.payload?.p ? msg.payload : msg;
      if (session && Array.isArray(relayPayload?.p) && Array.isArray(relayPayload?.q)) {
        const rawWh = relayPayload.wh;
        const wheelState: RemoteWheelVisualState | undefined = rawWh
          ? {
              steerRad: [
                Number(rawWh.s?.[0] ?? 0),
                Number(rawWh.s?.[1] ?? 0),
                Number(rawWh.s?.[2] ?? 0),
                Number(rawWh.s?.[3] ?? 0),
              ],
              spinRad: [
                Number(rawWh.r?.[0] ?? 0),
                Number(rawWh.r?.[1] ?? 0),
                Number(rawWh.r?.[2] ?? 0),
                Number(rawWh.r?.[3] ?? 0),
              ],
              compression: [
                Number(rawWh.c?.[0] ?? 0),
                Number(rawWh.c?.[1] ?? 0),
                Number(rawWh.c?.[2] ?? 0),
                Number(rawWh.c?.[3] ?? 0),
              ],
              contactMask: Number(rawWh.m ?? 0),
            }
          : undefined;
        this.applyIncomingPeerPose(
          session,
          {
            pos: [Number(relayPayload.p[0]), Number(relayPayload.p[1]), Number(relayPayload.p[2])],
            quat: [
              Number(relayPayload.q[0]),
              Number(relayPayload.q[1]),
              Number(relayPayload.q[2]),
              Number(relayPayload.q[3]),
            ],
            vel: Array.isArray(relayPayload.v)
              ? [Number(relayPayload.v[0] ?? 0), Number(relayPayload.v[1] ?? 0), Number(relayPayload.v[2] ?? 0)]
              : [0, 0, 0],
            speedKmh: Number(relayPayload.spd ?? 0),
            steerAngleRad: Number(relayPayload.st ?? 0),
            wheelSpinRad: Number(relayPayload.ws ?? 0),
            wheelState,
            sequence: typeof relayPayload.seq === 'number' ? relayPayload.seq : undefined,
            senderTimestampMs: typeof relayPayload.ts === 'number' ? relayPayload.ts : undefined,
            version: wheelState ? 4 : 3,
          },
          'relay'
        );
      }
    } else if (
      (msg.type === 'race_timing_update' || msg.type === 'race_timing_snapshot') &&
      msg.from
    ) {
      const session = this.peers.get(msg.from);
      const timingPayload = (msg.payload?.kind ? msg.payload : msg) as RaceTimingMessage;
      if (session && timingPayload?.kind) {
        this.handleTimingMessage(session, timingPayload);
      }
    } else if (msg.type === 'ai_field_frame' && !this.isHost) {
      const frame = (msg.payload?.frame ?? msg.frame) as FieldFrame | undefined;
      const sid = msg.payload?.sessionId ?? msg.sessionId;
      if (frame && msg.from && this.acceptsHostPacket(msg.from, sid)) {
        this.onFieldFrame?.(frame);
      }
    } else if (msg.type === 'lobby_config_update' && (msg.config || msg.payload?.config)) {
      this.applyIncomingLobbyConfig(msg.config || msg.payload?.config);
    } else if (msg.type === 'peer_ready_sync' && msg.from) {
      const isReady = !!(msg.isReady ?? msg.payload?.isReady);
      const isPeerHost = msg.isHost ?? msg.payload?.isHost;
      const session = this.peers.get(msg.from);
      if (session) {
        session.isReady = isReady;
        if (typeof isPeerHost === 'boolean') session.isHost = isPeerHost;
        this.refreshLobbyUI();
        this.onPaddockRosterUpdate?.(this.getPaddockRoster());
      } else {
        this.pendingPeerReady.set(msg.from, isReady);
        if (typeof isPeerHost === 'boolean') {
          const prev = this.pendingPeerCustomization.get(msg.from) || {};
          this.pendingPeerCustomization.set(msg.from, { ...prev, isHost: isPeerHost });
        }
      }
    } else if (msg.type === 'peer_customization' && msg.from) {
      const driverTag = msg.driverTag || msg.payload?.driverTag;
      const liveryIndex = msg.liveryIndex ?? msg.payload?.liveryIndex;
      const carNumber = msg.carNumber || msg.payload?.carNumber;
      const rawVehicleId = msg.vehicleId || msg.payload?.vehicleId;
      const isPeerHost = msg.isHost ?? msg.payload?.isHost;
      const session = this.peers.get(msg.from);
      if (session) {
        if (driverTag) session.driverTag = driverTag;
        if (typeof liveryIndex === 'number') session.liveryIndex = liveryIndex;
        if (carNumber) session.carNumber = carNumber;
        if (rawVehicleId) {
          session.vehicleId = VehicleRegistry.getVehicle(rawVehicleId).id;
        }
        if (typeof isPeerHost === 'boolean') session.isHost = isPeerHost;
        session.rig.setDriverIdentity(session.carNumber || '80', session.driverTag || session.peerId);
        const peerModel = session.meshGroup.getObjectByName('Peer_Vehicle_Model');
        if (peerModel) {
          this.applyPeerVehicleLivery(peerModel, session.vehicleId, session.liveryIndex ?? 0, session.carNumber || '80');
          if (session.vehicleId && session.vehicleId !== session.mountedVehicleId) this.mountRemoteVehicle(session, true);
        }
        this.onPaddockRosterUpdate?.(this.getPaddockRoster());
      } else {
        const prev = this.pendingPeerCustomization.get(msg.from) || {};
        this.pendingPeerCustomization.set(msg.from, {
          ...prev,
          ...(driverTag ? { driverTag } : {}),
          ...(typeof liveryIndex === 'number' ? { liveryIndex } : {}),
          ...(carNumber ? { carNumber } : {}),
          ...(rawVehicleId ? { vehicleId: VehicleRegistry.getVehicle(rawVehicleId).id } : {}),
          ...(typeof isPeerHost === 'boolean' ? { isHost: isPeerHost } : {}),
        });
      }
    } else if (msg.type === 'paddock_return') {
      this.lobbyConfig.sessionStage = 'paddock';
      this.isLocalReady = false;
      this.pendingPeerReady.clear();
      for (const session of this.peers.values()) {
        session.isReady = false;
      }
      this.onPaddockReturn?.();
      this.onPaddockRosterUpdate?.(this.getPaddockRoster());
    } else if (msg.type === 'race_start_qualifying' && (msg.config || msg.payload?.config)) {
      this.closeModal();
      this.lobbyConfig.sessionStage = 'qualifying';
      const config = msg.config || msg.payload?.config;
      this.applyIncomingLobbyConfig(config);
      this.beginTimingSession('qualifying', config.timingSessionId);
      this.onStartQualifying?.(this.lobbyConfig);
    } else if (msg.type === 'quali_lap_result' && msg.from && !this.spaClock && !this.timingSnapshot?.isFinal) {
      this.recordQualiResult(msg.from, msg.carNumber || msg.payload?.carNumber, msg.bestLapMs || msg.payload?.bestLapMs);
    } else if (msg.type === 'grid_ready_sync' && msg.from) {
      const isGridReady = !!(msg.isReady ?? msg.payload?.isReady);
      const session = this.peers.get(msg.from);
      if (session) {
        session.isReady = isGridReady;
      } else {
        this.pendingPeerReady.set(msg.from, isGridReady);
      }
      this.refreshGridStagingUI();
      this.refreshLobbyUI();
      this.onPaddockRosterUpdate?.(this.getPaddockRoster());
    } else if (msg.type === 'grid_order_update' && (Array.isArray(msg.gridOrder) || Array.isArray(msg.payload?.gridOrder))) {
      this.customGridOrder = msg.gridOrder || msg.payload?.gridOrder;
      this.refreshGridStagingUI();
    } else if (msg.type === 'race_start_launch' && (msg.config || msg.payload?.config)) {
      const config = msg.config || msg.payload?.config;
      const sid = config.timingSessionId || null;
      if (sid && sid === this.lastLaunchedTimingSessionId) {
        return;
      }
      this.lastLaunchedTimingSessionId = sid;
      const gridOrder = msg.gridOrder || msg.payload?.gridOrder;
      this.closeModal();
      this.closeGridModal();
      this.lobbyConfig.sessionStage = 'race';
      this.lobbyConfig.qualiTimesMs = config.qualiTimesMs;
      this.applyIncomingLobbyConfig(config);
      this.beginTimingSession('race', config.timingSessionId);
      this.prepareGridSync(gridOrder);
      this.onStartRace?.(this.lobbyConfig, gridOrder);
    } else if (msg.type === 'race_grid_loaded' && msg.from) {
      const loadedPeerId = msg.payload?.peerId || msg.peerId || msg.from;
      const sid = msg.payload?.timingSessionId || msg.timingSessionId;
      this.handleGridLoadedSignal(loadedPeerId, sid);
    } else if (msg.type === 'race_lights_go') {
      const holdSec = msg.payload?.holdDurationSec ?? msg.holdDurationSec;
      const sid = msg.payload?.timingSessionId || msg.timingSessionId;
      this.handleLightsGoSignal(holdSec, sid);
    } else if (msg.type === 'wr_announced' && msg.from) {
      const info = msg.payload?.driverTag ? msg.payload : msg;
      if (info?.driverTag && typeof info.lapTimeMs === 'number' && Number.isFinite(info.lapTimeMs)) {
        this.onPeerWorldRecord?.({
          driverTag: String(info.driverTag),
          circuitId: String(info.circuitId || this.lobbyConfig.circuit),
          vehicleClass: String(info.vehicleClass || ''),
          lapTimeMs: info.lapTimeMs,
        });
      }
    } else if (msg.type === 'webrtc_peer_left') {
      const departedPeerId = msg.peerId || msg.payload?.peerId || msg.from;
      if (departedPeerId && departedPeerId !== this.localPeerId) {
        this.removePeer(departedPeerId);
      }
    }
  }

  private broadcastLobbyConfig(): void {
    void this.sendSignalBrokerMessage('lobby_config_update', { config: this.lobbyConfig });
  }

  private broadcastReadyState(): void {
    void this.sendSignalBrokerMessage('peer_ready_sync', { isReady: this.isLocalReady, isHost: this.isHost });
  }

  private applyIncomingLobbyConfig(config: Partial<LobbyConfig>): void {
    this.lobbyConfig = { ...this.lobbyConfig, ...config };
    this.normalizeField();
    this.renderCircuitSelectOptions();
    if (this.circuitSelectEl) this.circuitSelectEl.value = this.lobbyConfig.circuit;
    if (this.lapInputEl) this.lapInputEl.value = String(this.lobbyConfig.lapCount);
    if (this.maxDriversInputEl) this.maxDriversInputEl.value = String(this.lobbyConfig.maxDrivers);
    this.updateCollisionBtnUI();
    this.updatePublicBtnUI();
    this.syncPeerColliders();
    this.refreshLobbyUI();
    this.onPaddockRosterUpdate?.(this.getPaddockRoster());
  }


  public launchHostQualifying(): void {
    if (!this.canLaunchSession()) {
      this.notifySessionLocked('All drivers in the room must be ready before qualifying can start.');
      return;
    }
    this.qualiResults.clear();
    if (!this.prepareSharedFieldConfig(false)) return;
    this.closeModal();
    this.lobbyConfig.sessionStage = 'qualifying';
    this.beginTimingSession('qualifying');
    void this.sendSignalBrokerMessage('race_start_qualifying', { config: this.lobbyConfig });
    this.onStartQualifying?.(this.lobbyConfig);
  }

  public recordQualiResult(peerId: string, carNumber: string, bestLapMs: number): void {
    this.qualiResults.set(peerId, { carNumber, bestLapMs });
    this.refreshGridStagingUI();
  }

  public broadcastQualiResult(bestLapMs: number, carNumber: string = '80'): void {
    this.qualiResults.set(this.localPeerId, { carNumber, bestLapMs });
    void this.sendSignalBrokerMessage('quali_lap_result', { carNumber, bestLapMs });
    this.refreshGridStagingUI();
  }

  public getSeededGridOrder(): Array<{ gridPos: number; peerId: string; carNumber: string; lapMs: number | null }> {
    const drivers: Array<{ peerId: string; carNumber: string; lapMs: number | null }> = [];
    const localRes = this.qualiResults.get(this.localPeerId);
    drivers.push({
      peerId: this.localPeerId,
      carNumber: localRes?.carNumber || '80',
      lapMs: localRes?.bestLapMs ?? null,
    });

    for (const peer of this.peers.values()) {
      const res = this.qualiResults.get(peer.peerId);
      drivers.push({
        peerId: peer.peerId,
        carNumber: res?.carNumber || peer.carNumber,
        lapMs: res?.bestLapMs ?? null,
      });
    }

    // If host set a custom/shuffled random grid order, honor it; otherwise sort by hotlap
    if (this.customGridOrder && this.customGridOrder.length > 0) {
      const orderMap = new Map<string, number>();
      this.customGridOrder.forEach((id, idx) => orderMap.set(id, idx));
      drivers.sort((a, b) => {
        const orderA = orderMap.has(a.peerId) ? orderMap.get(a.peerId)! : 999;
        const orderB = orderMap.has(b.peerId) ? orderMap.get(b.peerId)! : 999;
        return orderA - orderB;
      });
    } else {
      // Sort by bestLapMs ascending (fastest first). null times go to back.
      drivers.sort((a, b) => {
        if (a.lapMs === null && b.lapMs === null) return 0;
        if (a.lapMs === null) return 1;
        if (b.lapMs === null) return -1;
        return a.lapMs - b.lapMs;
      });
    }

    const limit = Math.max(10, this.lobbyConfig.maxDrivers || 10);
    return drivers.slice(0, limit).map((d, idx) => ({
      gridPos: idx + 1,
      peerId: d.peerId,
      carNumber: d.carNumber,
      lapMs: d.lapMs,
    }));
  }

  public openGridStagingModal(): void {
    if (!this.gridDialogEl) {
      this.buildGridDialogUI();
    }
    this.isGridOpen = true;
    if (this.gridDialogEl && !this.gridDialogEl.open) {
      this.gridDialogEl.showModal();
    }
    this.refreshGridStagingUI();
  }

  public closeGridModal(): void {
    this.isGridOpen = false;
    if (this.gridDialogEl && this.gridDialogEl.open) {
      this.gridDialogEl.close();
    }
  }

  private buildGridDialogUI(): void {
    this.gridDialogEl = document.createElement('dialog');
    this.gridDialogEl.id = 'webrtc-grid-dialog';
    this.gridDialogEl.className = 'webrtc-lobby-dialog';

    this.gridDialogEl.innerHTML = `
      <div class="webrtc-modal-inner">
        <header class="webrtc-modal-header">
          <div>
            <span class="webrtc-eyebrow">STAGE 2 • POST-QUALIFYING GRID</span>
            <h2 class="webrtc-title">STARTING GRID</h2>
          </div>
          <div class="webrtc-header-right">
            <span class="webrtc-badge">QUALIFYING RESULTS</span>
            <button type="button" id="webrtc-grid-close-btn" class="webrtc-close-btn" aria-label="Close Grid Dialog">✕</button>
          </div>
        </header>

        <div class="webrtc-modal-body">
          <div class="webrtc-section">
            <div id="webrtc-grid-roster-table" class="webrtc-grid-table"></div>
          </div>

          <div class="webrtc-actions-bar">
            <button type="button" id="webrtc-grid-ready-btn" class="webrtc-btn webrtc-btn-ready">
              RACE READY: NOT READY
            </button>
            <button type="button" id="webrtc-grid-shuffle-btn" class="webrtc-btn webrtc-btn-skip">
              🎲 SHUFFLE RANDOM GRID [HOST]
            </button>
            <button type="button" id="webrtc-grid-launch-btn" class="webrtc-btn webrtc-btn-launch">
              START RACE [HOST] &rarr; SPAWN ON GRID
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(this.gridDialogEl);
    this.gridRosterTableEl = this.gridDialogEl.querySelector('#webrtc-grid-roster-table');
    this.gridReadyBtnEl = this.gridDialogEl.querySelector('#webrtc-grid-ready-btn');
    this.gridShuffleBtnEl = this.gridDialogEl.querySelector('#webrtc-grid-shuffle-btn');
    this.gridLaunchBtnEl = this.gridDialogEl.querySelector('#webrtc-grid-launch-btn');

    this.gridDialogEl.querySelector('#webrtc-grid-close-btn')?.addEventListener('click', () => {
      this.closeGridModal();
    });

    this.gridDialogEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Escape') {
        this.closeGridModal();
      }
    });
    this.gridDialogEl.addEventListener('keyup', (e) => {
      e.stopPropagation();
    });

    this.gridReadyBtnEl?.addEventListener('click', () => {
      this.isGridReady = !this.isGridReady;
      this.isLocalReady = this.isGridReady;
      if (this.gridReadyBtnEl) {
        this.gridReadyBtnEl.textContent = this.isGridReady ? 'RACE READY: ✅ READY' : 'RACE READY: NOT READY';
        this.gridReadyBtnEl.classList.toggle('ready-active', this.isGridReady);
      }
      void this.sendSignalBrokerMessage('grid_ready_sync', { isReady: this.isGridReady });
      this.onPaddockRosterUpdate?.(this.getPaddockRoster());
    });

    this.gridShuffleBtnEl?.addEventListener('click', () => {
      this.shuffleGridOrder();
    });

    this.gridLaunchBtnEl?.addEventListener('click', () => {
      this.launchHostRaceFromGrid();
    });
  }

  public refreshGridStagingUI(): void {
    if (!this.gridRosterTableEl) return;
    const { fieldMode, fieldDrivers, fieldSeed, collisionEnabled, qualiTimesMs } = this.lobbyConfig;
    const base = fieldMode && fieldDrivers?.length
      ? sharedGrid(fieldMode, fieldDrivers, this.localPeerId, fieldSeed ?? 25, collisionEnabled, this.lobbyConfig.circuit) : undefined;
    const seeded = base && applyQualifyingOrder(base, new Map(Object.entries(qualiTimesMs ?? {})));
    const names = new Map(this.getPaddockRoster().map(d => [d.peerId, d.driverTag]));
    const grid = seeded ? seeded.entries.map((e, i) => ({
      gridPos: i + 1, carNumber: e.number, lapMs: e.qualifyingMs,
      name: e.peerId ? names.get(e.peerId) ?? e.peerId : e.crew[0].tag,
      division: e.division, simulated: e.simulatedTime, local: e.peerId === this.localPeerId,
    })) : this.getSeededGridOrder().map(e => ({
      ...e, name: names.get(e.peerId) ?? e.peerId, division: '', simulated: false, local: e.peerId === this.localPeerId,
    }));
    const counts = new Map<string, number>();
    let poleMs: number | null = null;
    const rows = grid.map((entry) => {
      const place = (counts.get(entry.division) ?? 0) + 1;
      counts.set(entry.division, place);
      const posLabel = entry.division ? entry.division + ' P' + place : 'P' + entry.gridPos;
      const isPole = place === 1;
      if (isPole) poleMs = entry.lapMs;
      let timeStr = '--:--.---';
      let gapStr = isPole ? 'POLE' : '--';

      if (entry.lapMs !== null) {
        const m = Math.floor(entry.lapMs / 60000);
        const s = Math.floor((entry.lapMs % 60000) / 1000);
        const ms = Math.floor(entry.lapMs % 1000);
        timeStr = `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;

        if (!isPole && poleMs !== null) {
          const diffSec = (entry.lapMs - poleMs) / 1000;
          gapStr = `+${diffSec.toFixed(3)}s`;
        }
      }

      return `
        <div class="webrtc-grid-row ${isPole ? 'grid-row-pole' : ''}">
          <span class="grid-pos">${escapeHtml(posLabel)}</span>
          <span class="grid-driver">${entry.local ? 'YOU' : escapeHtml(entry.name)} (#${escapeHtml(entry.carNumber)})</span>
          <span class="grid-time">${entry.simulated ? 'SIM ' : ''}${timeStr}</span>
          <span class="grid-gap">${gapStr}</span>
        </div>
      `;
    });

    this.gridRosterTableEl.innerHTML = `
      <div class="webrtc-grid-header">
        <span>GRID</span>
        <span>DRIVER</span>
        <span>BEST HOTLAP</span>
        <span>GAP</span>
      </div>
      <div class="webrtc-grid-body">
        ${rows.join('')}
      </div>
    `;

    if (this.gridShuffleBtnEl) {
      this.gridShuffleBtnEl.style.display = this.isHost && !seeded ? 'inline-block' : 'none';
    }
    if (this.gridLaunchBtnEl) {
      this.gridLaunchBtnEl.style.display = this.isHost ? 'inline-block' : 'none';
    }
  }

  public getRandomGridOrder(): string[] {
    const list = Array.from(new Set([this.localPeerId, ...Array.from(this.peers.keys())]));
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  public shuffleGridOrder(): void {
    const randomOrder = this.getRandomGridOrder();
    this.customGridOrder = randomOrder;
    this.refreshGridStagingUI();
    void this.sendSignalBrokerMessage('grid_order_update', {
      gridOrder: randomOrder,
    });
  }

  public launchHostRaceWithRandomGrid(): void {
    if (!this.canLaunchSession()) {
      this.notifySessionLocked('All drivers in the room must be ready before the race can start.');
      return;
    }
    if (!this.prepareSharedFieldConfig(false)) return;
    this.closeModal();
    this.closeGridModal();
    this.lobbyConfig.sessionStage = 'race';
    this.lobbyConfig.startFormat = resolveStartFormat({
      track: this.lobbyConfig.circuit,
      vehicleCategory: VehicleRegistry.getVehicle(this.localVehicleId).category,
      gridMode: this.lobbyConfig.fieldMode === 'off' ? undefined : this.lobbyConfig.fieldMode,
      preference: this.lobbyConfig.startPreference ?? 'auto',
    });
    this.lobbyConfig.startHoldDurationSec =
      this.lobbyConfig.startFormat === 'rolling_3lights'
        ? 0.2 + Math.random() * 0.6
        : 0.4 + Math.random() * 2.0;
    this.beginTimingSession('race');
    this.lastLaunchedTimingSessionId = this.timingSessionId;
    const gridOrder = this.getRandomGridOrder();
    this.customGridOrder = gridOrder;
    this.prepareGridSync(gridOrder);
    void this.sendSignalBrokerMessage('race_start_launch', {
      config: this.lobbyConfig,
      gridOrder,
    });
    this.onStartRace?.(this.lobbyConfig, gridOrder);
  }

  public launchHostRaceFromGrid(): void {
    if (!this.canLaunchSession()) {
      this.notifySessionLocked('All drivers in the room must be ready before the race can start.');
      return;
    }
    // Retain the exact seats and times shown in staging. A changed roster
    // would reassign slot-indexed AI lap times to different drivers.
    if (this.lobbyConfig.fieldDrivers?.length && this.lobbyConfig.qualiTimesMs) {
      if (JSON.stringify(this.getFieldDrivers()) !== JSON.stringify(this.lobbyConfig.fieldDrivers)) {
        this.notifySessionLocked('The roster changed. Return to the paddock and restart qualifying.');
        return;
      }
    } else if (!this.prepareSharedFieldConfig(true)) return;
    this.closeModal();
    this.closeGridModal();
    this.lobbyConfig.sessionStage = 'race';
    this.lobbyConfig.startFormat = resolveStartFormat({
      track: this.lobbyConfig.circuit,
      vehicleCategory: VehicleRegistry.getVehicle(this.localVehicleId).category,
      gridMode: this.lobbyConfig.fieldMode === 'off' ? undefined : this.lobbyConfig.fieldMode,
      preference: this.lobbyConfig.startPreference ?? 'auto',
    });
    this.lobbyConfig.startHoldDurationSec =
      this.lobbyConfig.startFormat === 'rolling_3lights'
        ? 0.2 + Math.random() * 0.6
        : 0.4 + Math.random() * 2.0;
    this.beginTimingSession('race');
    this.lastLaunchedTimingSessionId = this.timingSessionId;
    const gridOrder = this.getSeededGridOrder().map((d) => d.peerId);
    this.prepareGridSync(gridOrder);
    void this.sendSignalBrokerMessage('race_start_launch', { config: this.lobbyConfig, gridOrder });
    this.onStartRace?.(this.lobbyConfig, gridOrder);
  }

  private attachPeerConnection(
    session: RemotePeerSession,
    isInitiator: boolean,
    iceServers: RTCIceServer[] = getCachedIceServers()
  ): void {
    const remotePeerId = session.peerId;
    const boundEpoch = session.offerEpoch;
    const pc = new RTCPeerConnection({ iceServers });
    session.pc = pc;
    session.dc = null;

    pc.onicecandidate = (ev) => {
      if (session.pc !== pc || !ev.candidate) return;
      void this.sendSignalBrokerMessage(
        'webrtc_ice',
        { candidate: ev.candidate, epoch: boundEpoch },
        remotePeerId
      );
    };

    if (isInitiator) {
      const dc = pc.createDataChannel('telemetry-p2p', {
        ordered: false,
        maxRetransmits: 0,
      });
      this.bindDataChannel(session, dc);
    } else {
      pc.ondatachannel = (ev) => {
        if (session.pc !== pc) return;
        this.bindDataChannel(session, ev.channel);
      };
    }

    const handleConnectionState = () => {
      if (this.peers.get(remotePeerId) !== session || session.pc !== pc) return;
      const connState = pc.connectionState;
      const iceState = pc.iceConnectionState;

      if (connState === 'connected' || iceState === 'connected' || iceState === 'completed') {
        if (session.iceRecoveryTimer) {
          clearTimeout(session.iceRecoveryTimer);
          session.iceRecoveryTimer = null;
        }
        return;
      }

      if (iceState === 'disconnected' && connState !== 'failed' && connState !== 'closed') {
        if (!session.iceRecoveryTimer) {
          const timer = setTimeout(() => {
            session.iceRecoveryTimer = null;
            if (this.peers.get(remotePeerId) !== session || session.pc !== pc) return;
            if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
              try {
                (pc as { restartIce?: () => void }).restartIce?.();
              } catch (_e) {}
              if (this.shouldInitiateConnection(remotePeerId, session.isHost)) {
                void this.reinitiatePeerConnection(remotePeerId);
              } else {
                session.lastOfferRequestMs = Date.now();
                void this.sendSignalBrokerMessage('webrtc_offer_request', {}, remotePeerId);
              }
            }
          }, 3000);
          (timer as { unref?: () => void }).unref?.();
          session.iceRecoveryTimer = timer;
        }
        return;
      }

      if (connState === 'failed' || connState === 'closed' || iceState === 'failed') {
        if (session.iceRecoveryTimer) {
          clearTimeout(session.iceRecoveryTimer);
          session.iceRecoveryTimer = null;
        }
        session.dc = null;
        this.refreshLobbyUI();
        this.onPaddockRosterUpdate?.(this.getPaddockRoster());
        const now = Date.now();
        const lastAttemptMs = Math.max(session.lastOfferSentMs, session.lastOfferRequestMs);
        if (connState !== 'closed' && now - lastAttemptMs > 4000) {
          if (this.shouldInitiateConnection(remotePeerId, session.isHost)) {
            void this.reinitiatePeerConnection(remotePeerId);
          } else {
            session.lastOfferRequestMs = now;
            void this.sendSignalBrokerMessage('webrtc_offer_request', {}, remotePeerId);
          }
        }
      }
    };

    pc.onconnectionstatechange = handleConnectionState;
    pc.oniceconnectionstatechange = handleConnectionState;
  }

  private createPeerSession(
    remotePeerId: string,
    isInitiator: boolean,
    iceServers: RTCIceServer[] = getCachedIceServers()
  ): RemotePeerSession | null {
    const existing = this.peers.get(remotePeerId);
    if (existing) return existing;
    if (!this.canAcceptPeer(remotePeerId)) {
      this.notifySessionLocked('This session has reached its driver limit.');
      return null;
    }

    const pendingCust = this.pendingPeerCustomization.get(remotePeerId);
    const pendingReady = this.pendingPeerReady.get(remotePeerId);
    this.pendingPeerCustomization.delete(remotePeerId);
    this.pendingPeerReady.delete(remotePeerId);

    const carNumber = pendingCust?.carNumber || remotePeerId.replace(/\D/g, '').slice(0, 2) || '92';
    const rig = new RemoteCarRig(remotePeerId, pendingCust?.vehicleId, carNumber, pendingCust?.driverTag);
    this.scene.add(rig.root);

    const nowMs = Date.now();
    const session: RemotePeerSession = {
      peerId: remotePeerId,
      driverTag: pendingCust?.driverTag,
      liveryIndex: pendingCust?.liveryIndex,
      vehicleId: pendingCust?.vehicleId,
      carNumber,
      isReady: pendingReady ?? false,
      isHost: pendingCust?.isHost ?? false,
      pc: null as unknown as RTCPeerConnection,
      dc: null,
      meshGroup: rig.root,
      rig,
      wheelState: createEmptyRemoteWheelState(),
      targetPos: new THREE.Vector3(0, -100, 0),
      targetQuat: new THREE.Quaternion(),
      vel: [0, 0, 0],
      speedKmh: 0,
      steerAngleRad: 0,
      wheelSpinRad: 0,
      lastUpdateMs: performance.now(),
      createdAtMs: nowMs,
      lastOfferRequestMs: 0,
      offerEpoch: isInitiator ? 1 : 0,
      lastOfferSentMs: isInitiator ? nowMs : 0,
      lastPingSentMs: 0,
      lastPacketReceivedMs: 0,
      dcOpenedAtMs: 0,
      iceRecoveryTimer: null,
      reconnectAttempts: 0,
      transportMode: 'connecting',
      stagedGridPose: null,
      hasLivePoseInSession: false,
      interpolator: new HermiteTrajectoryInterpolator(),
      clock: new StablePeerClock(),
      lastPoseSequence: null,
      evaluation: {
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        speedKmh: 0,
        steerAngleRad: 0,
        wheelSpinRad: 0,
        wheelState: createEmptyRemoteWheelState(),
      },
    };

    this.peers.set(remotePeerId, session);
    const stagedPose = this.stagedGridPoses.get(remotePeerId);
    if (stagedPose) {
      this.applyStagedGridPoseToSession(session, stagedPose);
    }
    this.mountRemoteVehicle(session);
    this.attachPeerConnection(session, isInitiator, iceServers);
    this.createKinematicColliderForPeer(session);
    this.refreshLobbyUI();
    this.onPaddockRosterUpdate?.(this.getPaddockRoster());
    return session;
  }

  private applyIncomingPeerPose(
    session: RemotePeerSession,
    decoded: DecodedPeerPose,
    transport: 'p2p' | 'relay'
  ): void {
    // Reject NaN / Infinity corrupted pose frames so a glitch can never hide or poison a remote car.
    if (
      !Array.isArray(decoded.pos) ||
      !decoded.pos.every(Number.isFinite) ||
      !Array.isArray(decoded.quat) ||
      !decoded.quat.every(Number.isFinite) ||
      !Array.isArray(decoded.vel) ||
      !decoded.vel.every(Number.isFinite) ||
      !Number.isFinite(decoded.speedKmh) ||
      !Number.isFinite(decoded.steerAngleRad) ||
      !Number.isFinite(decoded.wheelSpinRad)
    ) {
      return;
    }

    const arrivalMs = performance.now();
    if (transport === 'relay' && this.isPeerDataChannelHealthy(session, arrivalMs)) {
      return;
    }
    if (transport!==session.transportMode) {
      session.lastPoseSequence=null;
      session.loss=undefined;
      session.outboundLoss=undefined;
    }
    if (transport==='p2p' && decoded.sequence!==undefined)
      (session.loss ??= new PoseLoss()).observe(decoded.sequence,arrivalMs);
    if (
      decoded.sequence !== undefined &&
      session.lastPoseSequence !== null &&
      !isSequenceNewer(decoded.sequence, session.lastPoseSequence, 32)
    ) {
      return;
    }
    if (decoded.sequence !== undefined) {
      session.lastPoseSequence = decoded.sequence;
    }

    // Normalize quaternion safely (fallback to identity if degenerate).
    let [qx, qy, qz, qw] = decoded.quat;
    const qLen = Math.hypot(qx, qy, qz, qw);
    if (qLen > 1e-4 && Number.isFinite(qLen)) {
      qx /= qLen;
      qy /= qLen;
      qz /= qLen;
      qw /= qLen;
    } else {
      qx = 0;
      qy = 0;
      qz = 0;
      qw = 1;
    }
    const cleanQuat: [number, number, number, number] = [qx, qy, qz, qw];

    if (transport === 'p2p') {
      session.lastPacketReceivedMs = arrivalMs;
    }

    const snapshotTimeMs =
      decoded.senderTimestampMs !== undefined
        ? session.clock.map(decoded.senderTimestampMs, arrivalMs)
        : arrivalMs;

    session.targetPos.set(decoded.pos[0], decoded.pos[1], decoded.pos[2]);
    session.targetQuat.set(qx, qy, qz, qw);
    session.vel = decoded.vel;
    session.speedKmh = decoded.speedKmh;
    session.steerAngleRad = decoded.steerAngleRad;
    session.wheelSpinRad = decoded.wheelSpinRad;
    session.wheelState = decoded.wheelState ?? createEmptyRemoteWheelState();
    if (!decoded.wheelState) {
      session.wheelState.steerRad[0] = decoded.steerAngleRad;
      session.wheelState.steerRad[1] = decoded.steerAngleRad;
      session.wheelState.spinRad.fill(decoded.wheelSpinRad);
    }
    session.lastUpdateMs = arrivalMs;
    session.hasLivePoseInSession = true;
    session.meshGroup.visible = true;

    if (session.transportMode !== transport) {
      session.transportMode = transport;
      session.interpolator.setTransportProfile(transport);
      if (transport === 'relay') {
        this.refreshLobbyUI();
        this.onPaddockRosterUpdate?.(this.getPaddockRoster());
      }
    }

    session.interpolator.pushSnapshot(
      snapshotTimeMs,
      decoded.pos,
      cleanQuat,
      decoded.vel,
      decoded.speedKmh,
      decoded.steerAngleRad,
      decoded.wheelSpinRad,
      session.wheelState
    );
  }

  private bindDataChannel(session: RemotePeerSession, dc: RTCDataChannel): void {
    session.dc = dc;
    dc.binaryType = 'arraybuffer';

    dc.onopen = () => {
      if (this.peers.get(session.peerId) !== session || session.dc !== dc) return;
      const wasRelay = session.transportMode === 'relay';
      session.transportMode = 'p2p';
      session.reconnectAttempts = 0;
      const openNow = performance.now();
      session.dcOpenedAtMs = openNow;
      session.lastPacketReceivedMs = openNow;
      if (session.iceRecoveryTimer) {
        clearTimeout(session.iceRecoveryTimer);
        session.iceRecoveryTimer = null;
      }
      session.interpolator.clear();
      session.interpolator.setTransportProfile('p2p');
      session.clock.reset();
      session.lastPoseSequence = null;
      session.loss = undefined;
      session.outboundLoss = undefined;
      if (!wasRelay && !(this.gridStagingHoldActive && session.stagedGridPose)) {
        session.meshGroup.visible = false;
      }
      this.refreshLobbyUI();
      this.onPaddockRosterUpdate?.(this.getPaddockRoster());
      this.syncLocalStateToPeer(session.peerId);
      session.lastPingSentMs = openNow;
      if (typeof dc.send === 'function') {
        try {
          dc.send(JSON.stringify({ kind: '__ping', ts: session.lastPingSentMs }));
        } catch (_e) {}
      }
    };

    dc.onclose = () => {
      if (this.peers.get(session.peerId) !== session) return;
      if (session.dc === dc) {
        session.dc = null;
        if (session.transportMode === 'p2p') {
          session.transportMode = 'connecting';
        }
        this.refreshLobbyUI();
        this.onPaddockRosterUpdate?.(this.getPaddockRoster());
      }
    };

    dc.onmessage = (ev) => {
      session.lastPacketReceivedMs = performance.now();
      if (typeof ev.data === 'string') {
        try {
          const message = JSON.parse(ev.data) as {
            kind?: string;
            from?: string;
            type?: string;
            payload?: any;
            peerId?: string;
            loss?: number;
            ts?: number;
            holdDurationSec?: number;
            timingSessionId?: string;
            sessionId?: string;
            frame?: FieldFrame;
          };
          if (message.kind==='contact') {
            const k=message.payload, now=performance.now();
            if (session.dc!==dc || this.peers.get(session.peerId)!==session || session.peerId>=this.localPeerId ||
              !this.lobbyConfig.collisionEnabled || this.isLocalGhostInvulnerable ||
              message.timingSessionId!==this.timingSessionId || !k || !Number.isSafeInteger(k.seq) ||
              k.seq<=(session.lastHitSeq ?? -1) || now-(session.lastHitAt ?? -Infinity)<70 ||
              ![k.x,k.z,k.yaw].every(Number.isFinite) || Math.hypot(k.x,k.z)>10.6 || Math.abs(k.yaw)>.85) return;
            session.lastHitSeq=k.seq;
            session.lastHitAt=now;
            session.pendingHit={x:k.x,z:k.z,yaw:k.yaw,received:now,
              fault:k.fault==='local'?'peer':k.fault==='peer'?'local':'unclear'};
            return;
          }
          if (message.kind === '__ping' && typeof message.ts === 'number') {
            try {
              session.dc?.send(JSON.stringify({ kind: '__pong', ts: message.ts, loss:session.loss?.percent(performance.now()) }));
            } catch (_e) {}
            return;
          }
          if (message.kind === '__pong' && typeof message.ts === 'number') {
            session.outboundLoss=typeof message.loss==='number' && message.loss>=0 && message.loss<=100 ? message.loss : undefined;
            session.lossAt=performance.now();
            const sampleRtt = Math.max(1, Math.min(2000, performance.now() - message.ts));
            session.rttMs = session.rttMs && session.rttMs > 0
              ? session.rttMs * 0.7 + sampleRtt * 0.3
              : sampleRtt;
            this.onPaddockRosterUpdate?.(this.getPaddockRoster());
            return;
          }
          if (message.kind === '__ctrl' && message.type) {
            void this.handleIncomingBrokerMessage({
              type: message.type,
              from: message.from || session.peerId,
              payload: message.payload,
            });
            return;
          }
          if (message.kind === 'race_timing_update' || message.kind === 'race_timing_snapshot') {
            this.handleTimingMessage(session, message as RaceTimingMessage);
          } else if (message.kind === 'ai_field_frame' && !this.isHost && message.frame) {
            if (this.acceptsHostPacket(session.peerId, message.sessionId)) {
              this.onFieldFrame?.(message.frame as FieldFrame);
            }
          } else if (message.kind === 'race_grid_loaded') {
            this.handleGridLoadedSignal(message.peerId || session.peerId, message.timingSessionId);
          } else if (message.kind === 'race_lights_go') {
            this.handleLightsGoSignal(message.holdDurationSec, message.timingSessionId);
          }
        } catch (_e) {
          // Ignore malformed peer control messages.
        }
        return;
      }
      if (!(ev.data instanceof ArrayBuffer)) return;
      const decoded = decodePeerPoseBinary(ev.data);
      if (!decoded) return;
      this.applyIncomingPeerPose(session, decoded, 'p2p');
    };
  }

  private async initiatePeerConnection(remotePeerId: string): Promise<void> {
    if (this.peers.has(remotePeerId)) return;
    const iceServers = await getIceServers();
    if (this.peers.has(remotePeerId)) return;
    const session = this.createPeerSession(remotePeerId, true, iceServers);
    if (!session) return;
    session.offerEpoch = Math.max(1, session.offerEpoch || 1);
    session.lastOfferSentMs = Date.now();
    const offer = await session.pc.createOffer();
    await session.pc.setLocalDescription(offer);

    void this.sendSignalBrokerMessage(
      'webrtc_offer',
      { sdp: session.pc.localDescription, epoch: session.offerEpoch },
      remotePeerId
    );
  }

  private async handleIncomingOffer(
    remotePeerId: string,
    sdp: RTCSessionDescriptionInit,
    offerEpoch?: number
  ): Promise<void> {
    const iceServers = await getIceServers();
    const existingSession = this.peers.get(remotePeerId);
    if (
      existingSession &&
      typeof offerEpoch === 'number' &&
      offerEpoch < existingSession.offerEpoch
    ) {
      return;
    }
    const session = existingSession ?? this.createPeerSession(remotePeerId, false, iceServers);
    if (!session) return;
    const sigState = (session.pc as { signalingState?: string }).signalingState;
    const newerEpoch = typeof offerEpoch === 'number' && offerEpoch > session.offerEpoch;
    if (
      existingSession &&
      session.dc?.readyState !== 'open' &&
      (sigState === 'have-local-offer' ||
        Boolean(session.pc.remoteDescription) ||
        newerEpoch ||
        session.pc.connectionState === 'failed' ||
        session.pc.iceConnectionState === 'failed')
    ) {
      session.offerEpoch = typeof offerEpoch === 'number' ? offerEpoch : session.offerEpoch + 1;
      this.pendingIceCandidates.delete(remotePeerId);
      try {
        session.pc.close();
      } catch (_e) {}
      this.attachPeerConnection(session, false, iceServers);
    } else if (typeof offerEpoch === 'number') {
      session.offerEpoch = offerEpoch;
    }
    await session.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this.flushPendingIceCandidates(remotePeerId, session);
    const answer = await session.pc.createAnswer();
    await session.pc.setLocalDescription(answer);

    void this.sendSignalBrokerMessage(
      'webrtc_answer',
      { sdp: session.pc.localDescription, epoch: session.offerEpoch },
      remotePeerId
    );
    this.syncLocalStateToPeer(remotePeerId);
  }

  private async handleIncomingAnswer(
    remotePeerId: string,
    sdp: RTCSessionDescriptionInit,
    answerEpoch?: number
  ): Promise<void> {
    const session = this.peers.get(remotePeerId);
    if (!session) return;
    if (
      typeof answerEpoch === 'number' &&
      session.offerEpoch > 0 &&
      answerEpoch !== session.offerEpoch
    ) {
      return;
    }
    const sigState = (session.pc as { signalingState?: string }).signalingState;
    if (sigState && sigState !== 'have-local-offer') {
      return;
    }
    await session.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this.flushPendingIceCandidates(remotePeerId, session);
    this.refreshLobbyUI();
    this.onPaddockRosterUpdate?.(this.getPaddockRoster());
  }

  public async createManualOfferInvite(): Promise<string | null> {
    const manualPeerId = `MANUAL-${Math.floor(10 + Math.random() * 89)}`;
    const session = this.createPeerSession(manualPeerId, true);
    if (!session) return null;
    const offer = await session.pc.createOffer();
    await session.pc.setLocalDescription(offer);

    return btoa(
      JSON.stringify({
        kind: 'offer',
        peerId: this.localPeerId,
        targetId: manualPeerId,
        sdp: session.pc.localDescription,
      })
    );
  }

  public async acceptManualSdpToken(token: string): Promise<string | null> {
    try {
      const payload = JSON.parse(atob(token));
      if (payload.kind === 'offer' && payload.sdp) {
        const remoteId = payload.peerId || 'PEER-MANUAL';
        const session = this.createPeerSession(remoteId, false);
        if (!session) return null;
        await session.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await session.pc.createAnswer();
        await session.pc.setLocalDescription(answer);
        this.refreshLobbyUI();
        return btoa(
          JSON.stringify({
            kind: 'answer',
            peerId: this.localPeerId,
            targetId: payload.targetId,
            sdp: session.pc.localDescription,
          })
        );
      } else if (payload.kind === 'answer' && payload.sdp) {
        const session =
          this.peers.get(payload.targetId) || Array.from(this.peers.values())[0];
        if (session) {
          await session.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          this.refreshLobbyUI();
        }
      }
    } catch (_e) {
      // Invalid token
    }
    return null;
  }

  public async spawnLocalLoopbackPeer(): Promise<string> {
    const peerId = 'RSR-PACE-91';
    if (this.peers.has(peerId)) {
      return peerId;
    }

    const localSession = this.createPeerSession(peerId, true);
    if (!localSession) throw new Error('This session has reached its driver limit.');
    const remotePc = new RTCPeerConnection();
    this.loopbackRemotePc = remotePc;

    localSession.pc.onicecandidate = (e) => {
      if (e.candidate) void remotePc.addIceCandidate(e.candidate);
    };
    remotePc.onicecandidate = (e) => {
      if (e.candidate) void localSession.pc.addIceCandidate(e.candidate);
    };

    remotePc.ondatachannel = (ev) => {
      this.loopbackRemoteDc = ev.channel;
      this.loopbackRemoteDc.binaryType = 'arraybuffer';
    };

    const offer = await localSession.pc.createOffer();
    await localSession.pc.setLocalDescription(offer);
    await remotePc.setRemoteDescription(offer);
    const answer = await remotePc.createAnswer();
    await remotePc.setLocalDescription(answer);
    await localSession.pc.setRemoteDescription(answer);

    this.refreshLobbyUI('P2P PACE PEER ACTIVE');
    return peerId;
  }

  public removePeer(peerId: string): void {
    this.pendingIceCandidates.delete(peerId);
    this.pendingPeerReady.delete(peerId);
    this.pendingPeerCustomization.delete(peerId);
    this.loadedGridPeers.delete(peerId);
    this.expectedGridPeers.delete(peerId);
    this.stagedGridPoses.delete(peerId);
    this.qualiResults.delete(peerId);
    const session = this.peers.get(peerId);
    if (!session) {
      if (this.isHost && this.loadedGridPeers.has(this.localPeerId) && !this.gridSyncReleased) {
        this.checkAllGridPeersLoaded();
      }
      return;
    }
    if (session.iceRecoveryTimer) {
      clearTimeout(session.iceRecoveryTimer);
      session.iceRecoveryTimer = null;
    }
    this.peers.delete(peerId);
    if (this.loopbackRemotePc && peerId === 'RSR-PACE-91') {
      this.loopbackRemotePc.close();
      this.loopbackRemotePc = null;
    }
    session.dc?.close();
    session.pc.close();
    this.removeKinematicColliderForPeer(session);
    session.rig.dispose();
    this.scene.remove(session.meshGroup);
    const timingEntry = this.timingEntries.get(peerId);
    if (timingEntry) {
      this.timingEntries.set(peerId, {
        ...timingEntry,
        isConnected: false,
        status: timingEntry.status === 'finished' ? 'finished' : 'dnf',
        totalRaceTimeMs: timingEntry.status === 'finished' ? timingEntry.totalRaceTimeMs : null,
      });
      if (this.isHost) {
        this.maybeFinalizeTiming();
        this.publishTimingSnapshot();
      }
    }
    if (this.isHost && this.loadedGridPeers.has(this.localPeerId) && !this.gridSyncReleased) {
      this.checkAllGridPeersLoaded();
    }
    this.refreshLobbyUI();
    this.onPaddockRosterUpdate?.(this.getPaddockRoster());
  }

  /**
   * Phase 4.6 / Winter Multiplayer Contact:
   * Car-to-car contact is resolved by the 240 Hz planar OBB soft-elastic solver
   * (`resolvePeerVehicleContacts` in `main.ts`) instead of infinite-mass Rapier
   * kinematic rigid bodies, eliminating high-speed sweep/tunneling launch bugs.
   */
  private createKinematicColliderForPeer(_session: RemotePeerSession): void {
    // Handled via 240 Hz planar OBB contact solver in HostApp when collisionEnabled is true.
  }

  private removeKinematicColliderForPeer(session: RemotePeerSession): void {
    if (session.kinematicBody && this.physicsWorld) {
      try {
        this.physicsWorld.removeRigidBody(session.kinematicBody);
      } catch (_e) {
        // Ignore
      }
      session.kinematicBody = undefined;
      session.kinematicCollider = undefined;
    }
  }

  private applyStagedGridPoseToSession(
    session: RemotePeerSession,
    pose: StagedGridPose,
    nowMs = performance.now()
  ): void {
    session.stagedGridPose = {
      pos: [pose.pos[0], pose.pos[1], pose.pos[2]],
      quat: [pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]],
    };
    session.hasLivePoseInSession = false;
    session.targetPos.set(pose.pos[0], pose.pos[1], pose.pos[2]);
    session.targetQuat.set(pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]);
    if (session.targetQuat.lengthSq() < 1e-8) session.targetQuat.identity();
    else session.targetQuat.normalize();

    session.meshGroup.position.copy(session.targetPos);
    session.meshGroup.quaternion.copy(session.targetQuat);
    session.meshGroup.visible = true;
    session.vel = [0, 0, 0];
    session.speedKmh = 0;
    session.steerAngleRad = 0;
    session.wheelSpinRad = 0;
    session.interpolator.clear();
    session.lastPoseSequence = null;
    session.loss = undefined;
    session.outboundLoss = undefined;
    session.lastUpdateMs = nowMs;

    const wheelState = createEmptyRemoteWheelState();
    wheelState.compression = [0.05, 0.05, 0.05, 0.05];
    wheelState.contactMask = 0x0f | REMOTE_FLAG_BRAKE_LIGHTS;
    session.wheelState = wheelState;
    session.rig.setState(wheelState);
    session.rig.update();
  }

  public placePeersOnGrid(
    poses: Map<string, StagedGridPose>,
    holdGridVisibility = true
  ): void {
    this.stagedGridPoses.clear();
    for (const [peerId, pose] of poses.entries()) {
      this.stagedGridPoses.set(peerId, {
        pos: [pose.pos[0], pose.pos[1], pose.pos[2]],
        quat: [pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]],
      });
    }
    this.gridStagingHoldActive = holdGridVisibility;
    const nowMs = performance.now();
    for (const session of this.peers.values()) {
      if (session.peerId === 'RSR-PACE-91' || session.peerId.startsWith('MANUAL-')) continue;
      const pose = this.stagedGridPoses.get(session.peerId);
      if (pose) {
        this.applyStagedGridPoseToSession(session, pose, nowMs);
      }
    }
  }

  public clearStagedGridPoses(): void {
    this.stagedGridPoses.clear();
    this.gridStagingHoldActive = false;
    for (const session of this.peers.values()) {
      session.stagedGridPose = null;
      session.hasLivePoseInSession = false;
    }
  }

  public setGridStagingActive(active: boolean): void {
    if (this.gridStagingHoldActive && !active) {
      const nowMs = performance.now();
      for (const session of this.peers.values()) {
        if (session.stagedGridPose !== null) {
          session.lastUpdateMs = Math.max(session.lastUpdateMs, nowMs);
        }
      }
    }
    this.gridStagingHoldActive = active;
  }

  public flushImmediatePose(
    localPos: [number, number, number],
    localQuat: [number, number, number, number],
    speedKmh: number,
    steerAngleRad: number,
    wheelSpinRad: number,
    localVel: [number, number, number] = [0, 0, 0],
    wheelState?: RemoteWheelVisualState
  ): void {
    this.poseSendAccumulatorMs = this.poseSendIntervalMs;
    this.poseRelayAccumulatorMs = this.poseRelayIntervalMs;
    this.update(0, localPos, localQuat, speedKmh, steerAngleRad, wheelSpinRad, localVel, wheelState);
  }

  private syncPeerColliders(): void {
    for (const session of this.peers.values()) {
      if (this.lobbyConfig.collisionEnabled) {
        this.createKinematicColliderForPeer(session);
      } else {
        this.removeKinematicColliderForPeer(session);
      }
    }
  }

  /**
   * Broadcasts local vehicle pose over all open WebRTC DataChannels and updates remote 3D peer cars.
   * Emergency Phase II-A: Transmits 56-byte packets including velocity vectors [vx, vy, vz],
   * and evaluates remote peers via Hermite cubic spline trajectory interpolation.
   */
  public update(
    dt: number,
    localPos: [number, number, number],
    localQuat: [number, number, number, number],
    speedKmh: number,
    steerAngleRad: number,
    wheelSpinRad: number,
    localVel: [number, number, number] = [0, 0, 0],
    wheelState?: RemoteWheelVisualState
  ): void {
    const now = performance.now();
    this.poseSendAccumulatorMs += Math.min(Math.max(dt, 0), 0.1) * 1000;
    const shouldSendPose = this.poseSendAccumulatorMs >= this.poseSendIntervalMs;
    if (shouldSendPose) {
      this.poseSendAccumulatorMs %= this.poseSendIntervalMs;
    }

    let hasOpenPeer = false;
    let hasUnconnectedRealPeer = false;
    for (const session of this.peers.values()) {
      if (session.peerId === 'RSR-PACE-91' || session.peerId.startsWith('MANUAL-')) continue;
      if (this.isPeerDataChannelHealthy(session, now)) {
        hasOpenPeer = true;
        if (now - session.lastPingSentMs >= 2500) {
          session.lastPingSentMs = now;
          try {
            session.dc?.send(JSON.stringify({ kind: '__ping', ts: now }));
          } catch (_e) {}
        }
      } else {
        hasUnconnectedRealPeer = true;
      }
    }
    const isTabHidden =
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const nextPollMs = isTabHidden
      ? 6000
      : hasUnconnectedRealPeer
        ? 750
        : hasOpenPeer
          ? 3000
          : 2000;
    this.setSignalPollInterval(nextPollMs);

    const hasLoopbackPeer =
      this.loopbackRemoteDc !== null && this.loopbackRemoteDc.readyState === 'open';

    if (!isTabHidden && hasUnconnectedRealPeer && this.isConnectedToRoom()) {
      this.poseRelayAccumulatorMs += Math.min(Math.max(dt, 0), 0.25) * 1000;
      if (this.poseRelayAccumulatorMs >= this.poseRelayIntervalMs && !this.poseRelayInFlight) {
        this.poseRelayAccumulatorMs %= this.poseRelayIntervalMs;
        const relaySeq = (this.relaySequence + 1) >>> 0;
        this.relaySequence = relaySeq;
        const r3 = (v: number) => Math.round(v * 1000) / 1000;
        const r4 = (v: number) => Math.round(v * 10000) / 10000;
        const payload = {
          p: [r3(localPos[0]), r3(localPos[1]), r3(localPos[2])],
          q: [r4(localQuat[0]), r4(localQuat[1]), r4(localQuat[2]), r4(localQuat[3])],
          v: [r3(localVel[0]), r3(localVel[1]), r3(localVel[2])],
          spd: r3(speedKmh),
          st: r3(steerAngleRad),
          ws: r3(wheelSpinRad),
          seq: relaySeq,
          ts: now,
          ...(wheelState
            ? {
                wh: {
                  s: wheelState.steerRad.map(r3),
                  r: wheelState.spinRad.map(r3),
                  c: wheelState.compression.map(r3),
                  m: wheelState.contactMask >>> 0,
                },
              }
            : {}),
        };
        this.poseRelayInFlight = true;
        void this.sendSignalBrokerMessage('peer_pose_relay', payload).finally(() => {
          this.poseRelayInFlight = false;
        });
      }
    } else {
      this.poseRelayAccumulatorMs = 0;
    }

    if (shouldSendPose && (hasOpenPeer || hasLoopbackPeer)) {
      const sequence = (this.poseSequence + 1) >>> 0;
      this.poseSequence = sequence;
      const packet = wheelState
        ? encodePeerPoseBinaryV4(
            localPos,
            localQuat,
            localVel,
            speedKmh,
            steerAngleRad,
            wheelSpinRad,
            wheelState,
            now,
            sequence
          )
        : encodePeerPoseBinaryV3(
            localPos,
            localQuat,
            localVel,
            speedKmh,
            steerAngleRad,
            wheelSpinRad,
            now,
            sequence
          );

      for (const session of this.peers.values()) {
        if (session.dc && session.dc.readyState === 'open' && session.peerId !== 'RSR-PACE-91') {
          try {
            session.dc.send(packet);
          } catch (_e) {
            // Ignore a channel that closed between the state check and send.
          }
        }
      }

      if (hasLoopbackPeer && this.loopbackRemoteDc) {
        this.loopbackHistory.push({
          pos: [...localPos],
          quat: [...localQuat],
          speedKmh,
          steerAngleRad,
          wheelSpinRad,
          wheelState,
        });
        if (this.loopbackHistory.length > 45) {
          this.loopbackHistory.shift();
        }
        const sample = this.loopbackHistory[0];
        const q = new THREE.Quaternion(sample.quat[0], sample.quat[1], sample.quat[2], sample.quat[3]);
        const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
        const right = new THREE.Vector3(-1, 0, 0).applyQuaternion(q);
        const pacePos: [number, number, number] = [
          sample.pos[0] + forward.x * 14.0 + right.x * 2.8,
          sample.pos[1],
          sample.pos[2] + forward.z * 14.0 + right.z * 2.8,
        ];
        const pacePacket = sample.wheelState
          ? encodePeerPoseBinaryV4(
              pacePos,
              sample.quat,
              [0, 0, 0],
              sample.speedKmh,
              sample.steerAngleRad,
              sample.wheelSpinRad,
              sample.wheelState,
              now,
              sequence
            )
          : encodePeerPoseBinaryV3(
              pacePos,
              sample.quat,
              [0, 0, 0],
              sample.speedKmh,
              sample.steerAngleRad,
              sample.wheelSpinRad,
              now,
              sequence
            );
        try {
          this.loopbackRemoteDc.send(pacePacket);
        } catch (_e) {
          // Ignore a channel that closed between the state check and send.
        }
      }
    }

    for (const session of Array.from(this.peers.values())) {
      const holdOnGrid =
        this.gridStagingHoldActive &&
        session.stagedGridPose !== null &&
        !session.hasLivePoseInSession;
      if (holdOnGrid && session.stagedGridPose) {
        session.meshGroup.visible = true;
        session.meshGroup.position.set(
          session.stagedGridPose.pos[0],
          session.stagedGridPose.pos[1],
          session.stagedGridPose.pos[2]
        );
        session.meshGroup.quaternion.set(
          session.stagedGridPose.quat[0],
          session.stagedGridPose.quat[1],
          session.stagedGridPose.quat[2],
          session.stagedGridPose.quat[3]
        );
        session.rig.update();
        continue;
      }

      const visibilityTimeoutMs = session.transportMode === 'relay' ? 4500 : 3000;
      if (now - session.lastUpdateMs > visibilityTimeoutMs) {
        if (this.gridStagingHoldActive && session.stagedGridPose !== null) {
          session.meshGroup.visible = true;
          session.rig.update();
        } else {
          session.meshGroup.visible = false;
          session.interpolator.clear();
        }
        continue;
      }
      if (!session.meshGroup.visible) continue;

      const evaluated = session.evaluation;
      if (session.interpolator.evaluateInto(now, evaluated)) {
        session.meshGroup.position.copy(evaluated.pos);
        session.meshGroup.quaternion.copy(evaluated.quat);
        session.speedKmh = evaluated.speedKmh;
        session.steerAngleRad = evaluated.steerAngleRad;
        session.wheelSpinRad = evaluated.wheelSpinRad;
      } else {
        const alpha = 1 - Math.exp(-18 * Math.min(Math.max(dt, 0), 0.1));
        if (session.meshGroup.position.y < -50) {
          session.meshGroup.position.copy(session.targetPos);
          session.meshGroup.quaternion.copy(session.targetQuat);
        } else {
          session.meshGroup.position.lerp(session.targetPos, alpha);
          session.meshGroup.quaternion.slerp(session.targetQuat, alpha);
        }
      }

      session.wheelState = evaluated.wheelState;
      session.rig.setState(evaluated.wheelState);
      session.rig.update();
    }
  }

  private applyPeerVehicleLivery(peerModel: THREE.Object3D, vehicleId: string | undefined, liveryIndex: number, carNumber: string): void {
    const liv = PRESET_LIVERIES[liveryIndex] || PRESET_LIVERIES[0];
    const paintMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(liv.primaryColor),
      roughness: 0.22,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.055,
      envMapIntensity: 1.5,
    });
    const caliperMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(liv.caliperColor),
      roughness: 0.35,
      metalness: 0.2,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(liv.rimColor),
      roughness: 0.3,
      metalness: 0.85,
    });
    const endplateMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(liv.accentColor),
      roughness: 0.3,
      metalness: 0.4,
    });
    const entry = VehicleRegistry.getVehicle(vehicleId || 'porsche_911_rsr_19_992');
    VehicleModelAdapter.applyLivery(peerModel, liv, paintMat, caliperMat, rimMat, endplateMat, carNumber, entry.wrapBounds);
  }

  private mountRemoteVehicle(session: RemotePeerSession, force = false): void {
    if (typeof window === 'undefined') return;
    void prefetchIceServers();
    const vehicleId = VehicleRegistry.getVehicle(session.vehicleId || 'porsche_911_rsr_19_992').id;
    if (!force && session.mountedVehicleId === vehicleId) return;
    const mount = (model?: THREE.Object3D) => {
      if (!model || this.peers.get(session.peerId) !== session) return;
      this.applyPeerVehicleLivery(model, vehicleId, session.liveryIndex ?? 0, session.carNumber);
      session.rig.mountVehicleModel(model, vehicleId);
      session.mountedVehicleId = vehicleId;
    };

    const cached = cloneVehicleModel(vehicleId);
    if (cached) {
      mount(cached);
      this.addRemoteDriverTag(session);
      return;
    }

    void loadVehicleTemplate(vehicleId)
      .then((template) => mount(cloneVehicleModel(vehicleId, template) ?? undefined))
      .catch(() => {
        // The procedural fallback remains visible until a model is available.
      });
    this.addRemoteDriverTag(session);
  }

  private addRemoteDriverTag(session: RemotePeerSession): void {
    if (typeof document === 'undefined') return;
    const tagCanvas = document.createElement('canvas');
    tagCanvas.width = 256;
    tagCanvas.height = 64;
    const ctx = tagCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(0, 0, 256, 64);
      ctx.strokeStyle = '#e11d48';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, 252, 60);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 26px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(session.driverTag || session.peerId, 128, 32);
    }
    const tagTex = new THREE.CanvasTexture(tagCanvas);
    const spriteMat = new THREE.SpriteMaterial({ map: tagTex, depthTest: false });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(0, 1.85, 0);
    sprite.scale.set(1.8, 0.45, 1);
    session.meshGroup.add(sprite);
  }

  private refreshLobbyUI(statusOverride?: string): void {
    if (!this.peerListEl || !this.statusBadgeEl) return;

    const roster = this.getPaddockRoster();
    const openCount = this.getConnectedPeerCount();
    const readyCount = roster.filter((entry) => entry.peerId !== 'RSR-PACE-91' && entry.isReady).length;
    const requiredReadyCount = roster.filter((entry) => entry.peerId !== 'RSR-PACE-91').length;
    const sessionActive = this.isSessionActive();
    const canLaunch = this.canLaunchSession();
    const visibility = this.lobbyConfig.isPublic ? 'PUBLIC' : 'PRIVATE';

    if (statusOverride) {
      this.statusBadgeEl.textContent = `${statusOverride} • ${openCount} PEER(S)`;
    } else {
      this.statusBadgeEl.textContent = `${visibility} ROOM ${this.roomId} • ${openCount} CONNECTED`;
    }

    const roleHint = this.dialogEl?.querySelector('#webrtc-role-hint');
    if (roleHint) {
      roleHint.textContent = this.isHost
        ? `You are the host. Share code ${this.roomId}; start once every driver is ready.`
        : `You joined as a driver. Ready up and wait for the host to start the session.`;
    }

    const readySummary = this.dialogEl?.querySelector('#webrtc-ready-summary');
    if (readySummary) readySummary.textContent = `${readyCount}/${requiredReadyCount} READY`;

    if (this.startQualiBtnEl) {
      this.startQualiBtnEl.style.display = this.isHost ? '' : 'none';
      this.startQualiBtnEl.disabled = !canLaunch;
      this.startQualiBtnEl.textContent = canLaunch ? 'START QUALIFYING' : 'WAITING FOR DRIVERS';
    }
    if (this.skipQualiBtnEl) {
      this.skipQualiBtnEl.style.display = this.isHost ? '' : 'none';
      this.skipQualiBtnEl.disabled = !canLaunch;
      this.skipQualiBtnEl.textContent = canLaunch ? 'RACE NOW' : 'WAITING FOR DRIVERS';
    }
    if (this.readyBtnEl) {
      this.readyBtnEl.disabled = sessionActive;
      this.readyBtnEl.textContent = this.isLocalReady ? 'READY' : 'READY UP';
      this.readyBtnEl.classList.toggle('ready-active', this.isLocalReady);
    }
    if (this.circuitSelectEl) this.circuitSelectEl.disabled = !this.isHost || sessionActive;
    if (this.lapInputEl) this.lapInputEl.disabled = !this.isHost || sessionActive;
    if (this.maxDriversInputEl) this.maxDriversInputEl.disabled = !this.isHost || sessionActive;
    if (this.collisionBtnEl) this.collisionBtnEl.disabled = !this.isHost || sessionActive;
    if (this.publicToggleBtnEl) this.publicToggleBtnEl.disabled = !this.isHost || sessionActive;
    if (this.hostSettingsPanelEl) {
      this.hostSettingsPanelEl.style.opacity = this.isHost ? '1' : '0.55';
      this.hostSettingsPanelEl.setAttribute('aria-disabled', String(!this.isHost || sessionActive));
    }

    const rows = roster.map((driver) => {
      const peer = this.peers.get(driver.peerId);
      const isLocal = driver.peerId === this.localPeerId;
      const hasOpenDc = Boolean(peer?.dc?.readyState === 'open');
      const hasLiveRelay = Boolean(peer && peer.transportMode === 'relay' && performance.now() - peer.lastUpdateMs < 2500);
      const connected = isLocal || hasOpenDc || hasLiveRelay;
      const stateClass = connected ? 'peer-open' : 'peer-connecting';
      const stateLabel = isLocal ? 'YOU' : hasOpenDc ? 'LIVE' : hasLiveRelay ? 'RELAY' : 'CONNECTING';
      const readyBadge = driver.isReady ? 'READY' : 'WAITING';
      return `
        <div class="webrtc-peer-row">
          <span class="webrtc-peer-id">${escapeHtml(driver.driverTag)} (#${escapeHtml(driver.carNumber)})${driver.isHost ? ' · HOST' : ''}</span>
          <span class="webrtc-peer-speed">${driver.rttMs > 0 ? `${Math.round(driver.rttMs)} ms` : 'P2P'}</span>
          <span class="webrtc-peer-ready-state ${driver.isReady ? 'ready-true' : ''}">${readyBadge}</span>
          <span class="webrtc-peer-state ${stateClass}">${stateLabel}</span>
        </div>
      `;
    });
    this.peerListEl.innerHTML = rows.join('');
  }
}
