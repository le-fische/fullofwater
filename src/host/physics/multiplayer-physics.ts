import { clamp } from '../../common/math';

export interface ContactKick {
  x:number;
  z:number;
  yaw:number;
  fault:'local'|'peer'|'unclear';
}

export interface PeerPhysicsSnapshot {
  flashing?: boolean;
  receiveOnly?: boolean;
  onImpact?: (kick:ContactKick)=>void;
  peerId: string;
  pos: [number, number, number];
  quat: [number, number, number, number];
  vel: [number, number, number];
  speedKmh: number;
  massKg?: number;
  halfWidthM?: number;
  halfLengthM?: number;
}

export interface LocalContactSpec {
  massKg?: number;
  halfWidthM?: number;
  halfLengthM?: number;
  canPushXZ?: (nx: number, nz: number, dist: number) => boolean;
}

export interface SlipstreamState {
  strength: number;
  dragReduction: number;
  frontDownforceLoss: number;
  rearDownforceLoss: number;
  leadPeerId: string | null;
}

export interface PeerContactResult {
  impact?: ContactKick;
  collided: boolean;
  maxPenetrationM: number;
  maxClosingSpeedMs: number;
  impactIntensity?: number;
  isScrape?: boolean;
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
const DEFAULT_CAR_MASS_KG = 1200;
const VERTICAL_CONTACT_TOLERANCE_M = 1.35;
const MAX_PEER_SPEED_COMPONENT_MS = 120.0;
const MAX_IMPULSE_DELTA_MS = 8.5;
const TANGENT_FRICTION_MU = 0.16;
const MAX_RUB_YAW_NUDGE_RAD_S = 0.32;
const MAX_HARD_YAW_NUDGE_RAD_S = 0.95;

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
 * Resolves car-to-car contacts against remote peers / AI using planar XZ OBB SAT,
 * mass-weighted velocity impulse exchange, velocity-level Baumgarte separation, and
 * Coulomb side-rub friction (iRacing / ACC-inspired model).
 * Never teleports the rigid body into barriers or beneath road decks.
 */
export function resolvePeerVehicleContacts(
  chassisBody: MutableChassisBody,
  peers: readonly PeerPhysicsSnapshot[],
  _dt: number,
  localSpec?: LocalContactSpec
): PeerContactResult {
  if (peers.length === 0) {
    return { collided: false, maxPenetrationM: 0, maxClosingSpeedMs: 0, impactIntensity: 0, isScrape: false };
  }

  let collided = false;
  let maxPenetrationM = 0;
  let maxClosingSpeedMs = 0;
  let maxImpactIntensity = 0;
  let anyScrape = false;
  let impact: ContactKick|undefined;

  const localHalfW = localSpec?.halfWidthM ?? CAR_HALF_WIDTH_M;
  const localHalfL = localSpec?.halfLengthM ?? CAR_HALF_LENGTH_M;
  const localMassKg = Math.max(400, localSpec?.massKg ?? DEFAULT_CAR_MASS_KG);
  const invMassA = 1.0 / localMassKg;
  // Approximate yaw moment of inertia Iz = m * ((2L)^2 + (2W)^2) / 12
  const yawInertiaA = (localMassKg * ((2 * localHalfL) ** 2 + (2 * localHalfW) ** 2)) / 12;

  let pos = chassisBody.translation();
  const rot = chassisBody.rotation();
  let lv = chassisBody.linvel();
  let aw = chassisBody.angvel();

  const localAxes = extractHorizontalAxes(rot);

  for (let i = 0; i < peers.length; i++) {
    const peer = peers[i];
    if (peer.pos[1] < -50) continue;
    if (Math.abs(peer.pos[1] - pos.y) > VERTICAL_CONTACT_TOLERANCE_M) continue;

    const dx = pos.x - peer.pos[0];
    const dz = pos.z - peer.pos[2];
    const peerHalfW = peer.halfWidthM ?? CAR_HALF_WIDTH_M;
    const peerHalfL = peer.halfLengthM ?? CAR_HALF_LENGTH_M;
    const broadRad = Math.hypot(localHalfL, localHalfW) + Math.hypot(peerHalfL, peerHalfW) + 0.4;
    if (dx * dx + dz * dz > broadRad * broadRad) continue;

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
        localHalfL * Math.abs(localAxes.fx * ux + localAxes.fz * uz) +
        localHalfW * Math.abs(localAxes.rx * ux + localAxes.rz * uz);
      const rb =
        peerHalfL * Math.abs(peerAxes.fx * ux + peerAxes.fz * uz) +
        peerHalfW * Math.abs(peerAxes.rx * ux + peerAxes.rz * uz);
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

    const peerMassKg = Math.max(400, peer.massKg ?? DEFAULT_CAR_MASS_KG);
    const invMassB = peer.receiveOnly ? 0 : 1.0 / peerMassKg;
    const invMassSum = invMassA + invMassB;
    const weightA = invMassSum > 0 ? invMassA / invMassSum : 0.5;
    const weightB = invMassSum > 0 ? invMassB / invMassSum : 0.5;

    // 1. Velocity-level Baumgarte separation (replaces teleporting setTranslation into walls/decks).
    // Only apply tiny emergency positional relief when deeply overlapped AND raycast confirms clear space.
    const sepSpeedA = clamp(minOverlap * 8.5, 0.35, 3.2) * (peer.receiveOnly ? 1.0 : weightA * 1.15);
    const sepPushAllow = !localSpec?.canPushXZ || localSpec.canPushXZ(mtvX, mtvZ, 0.25);
    if (minOverlap > 0.35 && sepPushAllow) {
      const relief = Math.min(0.016, (minOverlap - 0.35) * 0.30 * weightA);
      pos = {
        x: pos.x + mtvX * relief,
        y: pos.y,
        z: pos.z + mtvZ * relief,
      };
      chassisBody.setTranslation(pos, true);
    }

    // 2. Mass-weighted momentum exchange in XZ plane with speed-adaptive restitution
    const pvx = clamp(peer.vel[0] || 0, -MAX_PEER_SPEED_COMPONENT_MS, MAX_PEER_SPEED_COMPONENT_MS);
    const pvz = clamp(peer.vel[2] || 0, -MAX_PEER_SPEED_COMPONENT_MS, MAX_PEER_SPEED_COMPONENT_MS);
    const rvx = lv.x - pvx;
    const rvz = lv.z - pvz;
    const vn = rvx * mtvX + rvz * mtvZ;
    const tx = -mtvZ;
    const tz = mtvX;
    const vt = rvx * tx + rvz * tz;

    let newVx = lv.x;
    let newVz = lv.z;
    let newYawVel = aw.y;

    // Apply gentle Baumgarte separation nudge only when already separating too slowly (vn >= 0);
    // during active impacts (vn < 0) the momentum-conserving impulse handles separation cleanly.
    if (vn >= 0 && vn < sepSpeedA && sepPushAllow) {
      const addSep = Math.min(1.6, sepSpeedA - vn);
      newVx += mtvX * addSep * 0.5;
      newVz += mtvZ * addSep * 0.5;
    }

    if (vn < 0 && !peer.receiveOnly) {
      const closing = -vn;
      if (closing > maxClosingSpeedMs) maxClosingSpeedMs = closing;
      const intensity = clamp(closing / 12.0, 0, 1);
      if (intensity > maxImpactIntensity) maxImpactIntensity = intensity;
      if (closing < 2.2 && Math.abs(vt) > 1.5) anyScrape = true;

      // Low restitution on light rubs (0.08), moderate damped bounce on hard impacts (0.22)
      const restitution = 0.08 + 0.14 * smoothstep(2.0, 6.0, closing);
      const totalImpulse = Math.min(
        MAX_IMPULSE_DELTA_MS / Math.max(invMassA, 1e-6),
        (-(1.0 + restitution) * vn) / Math.max(invMassSum, 1e-6)
      );
      const jnA = Math.min(MAX_IMPULSE_DELTA_MS, totalImpulse * invMassA);
      const jnB = Math.min(MAX_IMPULSE_DELTA_MS, totalImpulse * invMassB);
      const jtMax = jnA * TANGENT_FRICTION_MU;
      const jt = clamp(vt * 0.35, -jtMax, jtMax);

      newVx += mtvX * jnA - tx * jt;
      newVz += mtvZ * jnA - tz * jt;

      // Yaw torque scaled by real vehicle yaw inertia (prevents instant pinball spins)
      const offX = clamp(-dx * 0.5, -localHalfL, localHalfL);
      const offZ = clamp(-dz * 0.5, -localHalfL, localHalfL);
      const lever = offZ * mtvX - offX * mtvZ;
      const yawCap = lerpNum(MAX_RUB_YAW_NUDGE_RAD_S, MAX_HARD_YAW_NUDGE_RAD_S, smoothstep(2.0, 7.0, closing));
      const rawDeltaYaw = (lever * (jnA * localMassKg)) / Math.max(400, yawInertiaA) * 0.55;
      const deltaYaw = clamp(rawDeltaYaw, -yawCap, yawCap);
      newYawVel = clamp(aw.y + deltaYaw, -3.2, 3.2);

      const aligned = localAxes.fx * peerAxes.fx + localAxes.fz * peerAxes.fz > 0.94;
      const frontal = mtvX * localAxes.fx + mtvZ * localAxes.fz;
      const forwards = lv.x * localAxes.fx + lv.z * localAxes.fz > 0 && pvx * peerAxes.fx + pvz * peerAxes.fz >= 0;
      const fault =
        aligned && forwards && Math.abs(frontal) > 0.95 && closing > 3
          ? frontal < 0
            ? 'local'
            : 'peer'
          : 'unclear';
      if (jnA>=2 && closing>=maxClosingSpeedMs)
        impact={x:newVx-lv.x,z:newVz-lv.z,yaw:deltaYaw,fault};
      if (peer.onImpact) {
        const bx = -mtvX * jnB + tx * jt * (weightB / Math.max(0.05, weightA));
        const bz = -mtvZ * jnB + tz * jt * (weightB / Math.max(0.05, weightA));
        // Immediately update peer proxy velocity so subsequent 240 Hz substeps separate cleanly (no 16x stacking)
        peer.vel[0] = clamp(peer.vel[0] + bx, -MAX_PEER_SPEED_COMPONENT_MS, MAX_PEER_SPEED_COMPONENT_MS);
        peer.vel[2] = clamp(peer.vel[2] + bz, -MAX_PEER_SPEED_COMPONENT_MS, MAX_PEER_SPEED_COMPONENT_MS);
        peer.onImpact({ x: bx, z: bz, yaw: deltaYaw, fault });
      }
    } else if (collided && Math.abs(vt) > 1.5) {
      anyScrape = true;
      if (maxImpactIntensity < 0.14) maxImpactIntensity = 0.14;
    }

    // 3. Anti-launch vertical & roll/pitch clamp while overlapping
    const clampedVy = clamp(lv.y, -1.2, 0.35);
    lv = { x: newVx, y: clampedVy, z: newVz };
    aw = { x: aw.x * 0.78, y: newYawVel, z: aw.z * 0.78 };
    chassisBody.setLinvel(lv, true);
    chassisBody.setAngvel(aw, true);
  }

  return {
    collided,
    maxPenetrationM,
    maxClosingSpeedMs,
    impactIntensity: maxImpactIntensity,
    impact,
    isScrape: anyScrape,
  };
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
