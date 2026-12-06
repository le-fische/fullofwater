import { clamp } from '../../common/math';

export interface PeerPhysicsSnapshot {
  peerId: string;
  pos: [number, number, number];
  quat: [number, number, number, number];
  vel: [number, number, number];
  speedKmh: number;
}

export interface SlipstreamState {
  strength: number;
  dragReduction: number;
  frontDownforceLoss: number;
  rearDownforceLoss: number;
  leadPeerId: string | null;
}

export interface PeerContactResult {
  collided: boolean;
  maxPenetrationM: number;
  maxClosingSpeedMs: number;
}

export interface MutableChassisBody {
  translation(): { x: number; y: number; z: number };
  rotation(): { x: number; y: number; z: number; w: number };
  linvel(): { x: number; y: number; z: number };
  angvel(): { x: number; y: number; z: number };
  setTranslation(t: { x: number; y: number; z: number }, wake: boolean): void;
  setLinvel(v: { x: number; y: number; z: number }, wake: boolean): void;
  setAngvel(w: { x: number; y: number; z: number }, wake: boolean): void;
}

export const ZERO_SLIPSTREAM: SlipstreamState = Object.freeze({
  strength: 0,
  dragReduction: 0,
  frontDownforceLoss: 0,
  rearDownforceLoss: 0,
  leadPeerId: null,
});

const CAR_HALF_WIDTH_M = 0.94;
const CAR_HALF_LENGTH_M = 2.22;
const VERTICAL_CONTACT_TOLERANCE_M = 1.35;
const MAX_PEER_SPEED_COMPONENT_MS = 120.0;
const COLLISION_RESTITUTION = 0.16;
const MAX_IMPULSE_DELTA_MS = 10.0;
const TANGENT_FRICTION_MU = 0.14;
const MAX_YAW_NUDGE_RAD_S = 0.85;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function extractHorizontalAxes(quat: { x: number; y: number; z: number; w: number } | [number, number, number, number]): {
  fx: number;
  fz: number;
  rx: number;
  rz: number;
} {
  const qx = Array.isArray(quat) ? quat[0] : quat.x;
  const qy = Array.isArray(quat) ? quat[1] : quat.y;
  const qz = Array.isArray(quat) ? quat[2] : quat.z;
  const qw = Array.isArray(quat) ? quat[3] : quat.w;

  let fx = 2 * (qx * qz + qw * qy);
  let fz = 1 - 2 * (qx * qx + qy * qy);
  const len = Math.hypot(fx, fz);
  if (len < 1e-4) {
    fx = 0;
    fz = 1;
  } else {
    fx /= len;
    fz /= len;
  }

  return {
    fx,
    fz,
    rx: -fz,
    rz: fx,
  };
}

/**
 * Evaluates aerodynamic tow (drag reduction) and close-range dirty air (front-biased downforce loss
 * and subtle turbulent wake load fluctuation) when trailing a visible multiplayer peer within 3.5m–50m.
 */
export function computeMultiplayerSlipstream(
  localPos: { x: number; y: number; z: number },
  localQuat: { x: number; y: number; z: number; w: number },
  localSpeedMs: number,
  peers: readonly PeerPhysicsSnapshot[],
  timeSec = 0
): SlipstreamState {
  if (peers.length === 0) return ZERO_SLIPSTREAM;

  const speedFactor = smoothstep(22.0, 45.0, Math.abs(localSpeedMs));
  if (speedFactor <= 0.001) return ZERO_SLIPSTREAM;

  const localAxes = extractHorizontalAxes(localQuat);
  let bestStrength = 0;
  let bestLongitudinal = 50.0;
  let bestPeerId: string | null = null;
  let stackedDirtyAir = 0;

  for (let i = 0; i < peers.length; i++) {
    const peer = peers[i];
    if (peer.pos[1] < -50 || peer.speedKmh < 60) continue;
    if (Math.abs(peer.pos[1] - localPos.y) > 4.5) continue;

    const peerAxes = extractHorizontalAxes(peer.quat);
    const headingAlignment = localAxes.fx * peerAxes.fx + localAxes.fz * peerAxes.fz;
    if (headingAlignment < 0.65) continue;

    const dx = peer.pos[0] - localPos.x;
    const dz = peer.pos[2] - localPos.z;
    const longitudinal = dx * localAxes.fx + dz * localAxes.fz;
    if (longitudinal < 3.5 || longitudinal > 50.0) continue;

    const lateral = Math.abs(dx * localAxes.rx + dz * localAxes.rz);
    const wakeHalfWidth = 2.1 + 0.03 * longitudinal;
    if (lateral >= wakeHalfWidth) continue;

    const longFactor =
      longitudinal < 6.0
        ? smoothstep(3.5, 6.0, longitudinal)
        : longitudinal <= 24.0
        ? 1.0
        : 1.0 - smoothstep(24.0, 50.0, longitudinal);

    const latCos = Math.cos((lateral / wakeHalfWidth) * (Math.PI * 0.5));
    const latFactor = latCos * latCos;
    const strength = speedFactor * longFactor * latFactor;
    const carDirtyAir = strength * (1.0 - smoothstep(10.0, 30.0, longitudinal));
    stackedDirtyAir = Math.min(1.35, stackedDirtyAir + carDirtyAir * 0.45);

    if (strength > bestStrength) {
      bestStrength = strength;
      bestLongitudinal = longitudinal;
      bestPeerId = peer.peerId;
    }
  }

  if (bestStrength <= 0.001 || bestPeerId === null) {
    return ZERO_SLIPSTREAM;
  }

  const closeFactor = 1.0 - smoothstep(10.0, 28.0, bestLongitudinal);
  const effectiveWake = Math.min(1.35, Math.max(bestStrength * closeFactor, stackedDirtyAir));
  const wakeFlutter =
    timeSec > 0 ? 0.022 * effectiveWake * Math.sin(timeSec * 19.0 + bestLongitudinal * 0.7) : 0;

  return {
    strength: bestStrength,
    dragReduction: 0.26 * bestStrength,
    frontDownforceLoss: clamp(0.24 * effectiveWake + wakeFlutter, 0, 0.34),
    rearDownforceLoss: clamp(0.08 * effectiveWake, 0, 0.12),
    leadPeerId: bestPeerId,
  };
}

/**
 * Resolves car-to-car contacts against remote peers using planar XZ OBB SAT + soft equal-mass impulses.
 * Keeps vertical coordinates and pitch/roll unperturbed so collisions feel clean rather than launching cars skyward.
 */
export function resolvePeerVehicleContacts(
  chassisBody: MutableChassisBody,
  peers: readonly PeerPhysicsSnapshot[],
  dt: number
): PeerContactResult {
  if (peers.length === 0) {
    return { collided: false, maxPenetrationM: 0, maxClosingSpeedMs: 0 };
  }

  let collided = false;
  let maxPenetrationM = 0;
  let maxClosingSpeedMs = 0;

  let pos = chassisBody.translation();
  const rot = chassisBody.rotation();
  let lv = chassisBody.linvel();
  let aw = chassisBody.angvel();

  const localAxes = extractHorizontalAxes(rot);
  const maxStepPush = Math.max(0.02, Math.min(0.1, 14.0 * dt));

  for (let i = 0; i < peers.length; i++) {
    const peer = peers[i];
    if (peer.pos[1] < -50) continue;
    if (Math.abs(peer.pos[1] - pos.y) > VERTICAL_CONTACT_TOLERANCE_M) continue;

    const dx = pos.x - peer.pos[0];
    const dz = pos.z - peer.pos[2];
    // Quick broadphase reject before SAT
    if (dx * dx + dz * dz > 26.0) continue;

    const peerAxes = extractHorizontalAxes(peer.quat);
    const axesX = [localAxes.fx, localAxes.rx, peerAxes.fx, peerAxes.rx];
    const axesZ = [localAxes.fz, localAxes.rz, peerAxes.fz, peerAxes.rz];

    let minOverlap = Infinity;
    let mtvX = 0;
    let mtvZ = 0;
    let separated = false;

    for (let a = 0; a < 4; a++) {
      const ux = axesX[a];
      const uz = axesZ[a];
      const projDist = Math.abs(dx * ux + dz * uz);
      const ra =
        CAR_HALF_LENGTH_M * Math.abs(localAxes.fx * ux + localAxes.fz * uz) +
        CAR_HALF_WIDTH_M * Math.abs(localAxes.rx * ux + localAxes.rz * uz);
      const rb =
        CAR_HALF_LENGTH_M * Math.abs(peerAxes.fx * ux + peerAxes.fz * uz) +
        CAR_HALF_WIDTH_M * Math.abs(peerAxes.rx * ux + peerAxes.rz * uz);
      const overlap = ra + rb - projDist;
      if (overlap <= 0) {
        separated = true;
        break;
      }
      if (overlap < minOverlap) {
        minOverlap = overlap;
        mtvX = ux;
        mtvZ = uz;
      }
    }

    if (separated || !isFinite(minOverlap) || minOverlap <= 0) continue;

    const centerDot = dx * mtvX + dz * mtvZ;
    if (centerDot < 0 || (Math.abs(centerDot) < 1e-6 && localAxes.rx * mtvX + localAxes.rz * mtvZ < 0)) {
      mtvX = -mtvX;
      mtvZ = -mtvZ;
    }

    collided = true;
    if (minOverlap > maxPenetrationM) maxPenetrationM = minOverlap;

    // 1. Planar horizontal de-penetration (never perturb Y height)
    const pushDist = Math.min(minOverlap * 0.45, maxStepPush);
    pos = {
      x: pos.x + mtvX * pushDist,
      y: pos.y,
      z: pos.z + mtvZ * pushDist,
    };
    chassisBody.setTranslation(pos, true);

    // 2. Soft equal-mass momentum exchange in XZ plane
    const pvx = clamp(peer.vel[0] || 0, -MAX_PEER_SPEED_COMPONENT_MS, MAX_PEER_SPEED_COMPONENT_MS);
    const pvz = clamp(peer.vel[2] || 0, -MAX_PEER_SPEED_COMPONENT_MS, MAX_PEER_SPEED_COMPONENT_MS);
    const rvx = lv.x - pvx;
    const rvz = lv.z - pvz;
    const vn = rvx * mtvX + rvz * mtvZ;

    let newVx = lv.x;
    let newVz = lv.z;
    let newYawVel = aw.y;

    if (vn < 0) {
      const closing = -vn;
      if (closing > maxClosingSpeedMs) maxClosingSpeedMs = closing;

      const jn = Math.min(MAX_IMPULSE_DELTA_MS, -(1.0 + COLLISION_RESTITUTION) * vn * 0.5);
      const tx = -mtvZ;
      const tz = mtvX;
      const vt = rvx * tx + rvz * tz;
      const jt = clamp(vt * 0.35, -jn * TANGENT_FRICTION_MU, jn * TANGENT_FRICTION_MU);

      newVx += mtvX * jn - tx * jt;
      newVz += mtvZ * jn - tz * jt;

      // Subtle yaw nudge around Y only — zero roll/pitch torque spikes
      const offX = clamp(-dx * 0.5, -CAR_HALF_LENGTH_M, CAR_HALF_LENGTH_M);
      const offZ = clamp(-dz * 0.5, -CAR_HALF_LENGTH_M, CAR_HALF_LENGTH_M);
      const lever = offZ * mtvX - offX * mtvZ;
      const deltaYaw = clamp(lever * jn * 0.05, -MAX_YAW_NUDGE_RAD_S, MAX_YAW_NUDGE_RAD_S);
      newYawVel = clamp(aw.y + deltaYaw, -3.5, 3.5);
    }

    // 3. Anti-launch vertical & roll/pitch clamp while overlapping
    const clampedVy = Math.min(lv.y, 0.4);
    lv = { x: newVx, y: clampedVy, z: newVz };
    aw = { x: aw.x * 0.85, y: newYawVel, z: aw.z * 0.85 };
    chassisBody.setLinvel(lv, true);
    chassisBody.setAngvel(aw, true);
  }

  return { collided, maxPenetrationM, maxClosingSpeedMs };
}
