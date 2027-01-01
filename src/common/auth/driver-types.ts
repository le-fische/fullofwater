import { TrackMode, WeatherCondition } from '../types';
import { getTrackSectorCount } from '../track-sectors';
import { CIRCUITS, getCircuitDefinition } from '../circuit-registry';
import type { SocialAccountState } from './social-types';

export interface UserAccount {
  id: string;
  driverTag: string;
  email: string;
  emailVerified?: boolean;
  displayName: string;
  countryCode: string;
  avatarColor: string;
  preferredUnits: 'km/h' | 'mph';
  isGuest: boolean;
  isDeveloper?: boolean;
  createdAt: number;
}

export interface DriverProfile {
  userId: string;
  driverTag: string;
  displayName: string;
  countryCode: string;
  avatarColor: string;
  preferredUnits: 'km/h' | 'mph';
  isDeveloper?: boolean;
  joinedDate: number;
}

export interface DriverStats {
  userId: string;
  driverTag: string;
  totalDistanceKm: number;
  totalLapsCompleted: number;
  cleanLapsCompleted: number;
  cleanLapRatio: number; // 0 to 100%
  favoriteVehicle: string;
  favoriteLivery: string;
  totalFlightTimeSeconds: number;
  maxTopSpeedKmh: number;
  lastActive: number;
  vehiclesDriven: Record<string, number>; // vehicleId -> km
  liveriesUsed: Record<string, number>;   // liveryName -> session count
}

export interface PersonalRecord {
  circuitId: TrackMode | string;
  vehicleId: string;
  weather: WeatherCondition | string;
  bestLapTimeMs: number;
  sectorSplitsMs: number[];
  sectorLayoutVersion?: number;
  topSpeedKmh: number;
  achievedAt: number;
}

export type InputCategory = 'gyro' | 'keyboard' | 'wheel';

export interface LeaderboardEntry {
  rank: number;
  id: string;
  userId?: string;
  driverTag: string;
  displayName: string;
  countryCode: string;
  avatarColor: string;
  bannerBackground?: string;
  iconGlyph?: string;
  iconAccent?: string;
  badgeGlyphs?: string[];
  circuitId: string;
  vehicleId: string;
  vehicleName: string;
  vehicleClass: string;
  weather: string;
  inputCategory: InputCategory;
  lapTimeMs: number;
  lapTimeFormatted: string;
  deltaToLeaderMs: number;
  sectorSplitsMs: number[];
  sectorLayoutVersion?: number;
  topSpeedKmh: number;
  averageSpeedKmh?: number;
  timestamp: number;
  hasGhostTrajectory: boolean;
  verificationStatus?: 'unreviewed' | 'verified' | 'flagged';
  reviewNote?: string;
  reviewedBy?: string;
  reviewedAt?: number;
}

const CANONICAL_CIRCUIT_LENGTH_KM: Record<string, number> = {
  nordschleife: 20.832,
  '24h': 25.378,
  gp_strecke: 5.148,
  proving_ground: 6.0,
};

export function getCircuitLengthKm(circuitId: string): number {
  const key = (circuitId || '').trim().toLowerCase();
  if (key in CANONICAL_CIRCUIT_LENGTH_KM) {
    return CANONICAL_CIRCUIT_LENGTH_KM[key];
  }
  const def = getCircuitDefinition(key);
  return def && def.expectedLengthM > 0 ? def.expectedLengthM / 1000 : 0;
}

export function computeLapAverageSpeedKmh(circuitId: string, lapTimeMs: number): number | null {
  if (!Number.isFinite(lapTimeMs) || lapTimeMs <= 0) return null;
  const lengthKm = getCircuitLengthKm(circuitId);
  if (lengthKm <= 0) return null;
  return (lengthKm * 3_600_000) / lapTimeMs;
}

export function normalizeLeaderboardClassBucket(vehicleClass?: string): string {
  const clean = (vehicleClass || 'GT3').trim();
  const key = clean.toLowerCase();
  if (key === 'gt3' || key === 'gte' || key === 'lmgt3' || key === 'gtd' || key === 'gtd pro' || key === 'gtd_pro') {
    return 'GT3';
  }
  if (key === 'hypercar' || key === 'gtp' || key === 'lmdh' || key === 'lmh') {
    return 'Hypercar';
  }
  if (key === 'formula 1' || key === 'f1' || key === 'formula1') {
    return 'Formula 1';
  }
  if (key === 'lmp2') return 'LMP2';
  if (key === 'lmp3') return 'LMP3';
  if (key === 'gt2' || key === 'sp11') return 'GT2';
  if (key === 'cup' || key === 'cup 2' || key === 'cup 3' || key === 'cup 5' || key === 'sp8t') return 'Cup';
  if (key === 'sp-x' || key === 'spx') return 'SP-X';
  if (key === 'gt4' || key === 'sp10') return 'GT4';
  if (key === 'tcr') return 'TCR';
  if (key === 'sp3t' || key === 'sp2t' || key === 'h2') return 'SP3T';
  if (key === 'vt2' || key === 'vt2-fwd' || key === 'vt2-rwd' || key === 'v3' || key === 'v4' || key === 'v5' || key === 'v6') return 'VT2';
  return clean || 'GT3';
}

export interface LeaderboardFilter {
  circuitId?: string;
  vehicleClass?: string;
  weather?: string;
  inputCategory?: InputCategory | 'all';
  classLeadersOnly?: boolean;
  limit?: number;
  offset?: number;
}

export interface GhostKeyframePayload {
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

export const MAX_STORED_GHOSTS_PER_CLASS = 20;

export function compactGhostTrajectory(
  frames: GhostKeyframePayload[],
  maxFrames = 600
): GhostKeyframePayload[] {
  if (!Array.isArray(frames) || frames.length === 0) return [];
  const round = (f: GhostKeyframePayload): GhostKeyframePayload => ({
    timeMs: Math.round(f.timeMs),
    distanceM: Math.round(f.distanceM * 100) / 100,
    x: Math.round(f.x * 100) / 100,
    y: Math.round(f.y * 100) / 100,
    z: Math.round(f.z * 100) / 100,
    qx: Math.round(f.qx * 1000) / 1000,
    qy: Math.round(f.qy * 1000) / 1000,
    qz: Math.round(f.qz * 1000) / 1000,
    qw: Math.round(f.qw * 1000) / 1000,
    steerRad: Math.round(f.steerRad * 1000) / 1000,
  });

  if (frames.length <= maxFrames) {
    return frames.map(round);
  }

  const keep = new Set<number>([0, frames.length - 1]);
  // Always keep frames with >15m jump from previous frame so teleport cheats survive compaction.
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    const jump = Math.hypot((b.x ?? 0) - (a.x ?? 0), (b.y ?? 0) - (a.y ?? 0), (b.z ?? 0) - (a.z ?? 0));
    if (jump > 15) {
      keep.add(i - 1);
      keep.add(i);
    }
  }

  if (keep.size < maxFrames) {
    const remainingBudget = maxFrames - keep.size;
    const step = (frames.length - 1) / Math.max(1, remainingBudget + 1);
    for (let k = 1; k <= remainingBudget; k++) {
      const idx = Math.min(frames.length - 1, Math.round(k * step));
      keep.add(idx);
      if (keep.size >= maxFrames) break;
    }
  }

  const sortedIndices = Array.from(keep).sort((a, b) => a - b);
  if (sortedIndices.length > maxFrames) {
    // Hard cap while always preserving first and last
    const capped: number[] = [sortedIndices[0]];
    const inner = sortedIndices.slice(1, -1);
    const innerBudget = Math.max(0, maxFrames - 2);
    const stride = inner.length / Math.max(1, innerBudget);
    for (let k = 0; k < innerBudget; k++) {
      capped.push(inner[Math.min(inner.length - 1, Math.floor(k * stride))]);
    }
    capped.push(sortedIndices[sortedIndices.length - 1]);
    return capped.map((i) => round(frames[i]));
  }
  return sortedIndices.map((i) => round(frames[i]));
}

export interface LapSubmissionPayload {
  driverTag: string;
  sessionToken?: string;
  circuitId: string;
  vehicleId: string;
  vehicleClass: string;
  weather: string;
  inputCategory: InputCategory;
  totalLapTimeMs: number;
  sectorSplitsMs: number[];
  topSpeedKmh: number;
  isLapValid: boolean;
  ghostTrajectory?: GhostKeyframePayload[];
}

export interface LapSubmissionResult {
  accepted: boolean;
  reason?: string;
  newPersonalBest: boolean;
  newWorldRecord: boolean;
  classWorldRecord?: boolean;
  overallWorldRecord?: boolean;
  persistedShared?: boolean;
  storageBackend?: 'upstash' | 'vercel-cache' | 'memory';
  leaderboardRank?: number;
  deltaToLeaderMs?: number;
  entry?: LeaderboardEntry;
  social?: SocialAccountState;
}

export interface SessionPairingToken {
  pairToken: string;
  driverTag: string;
  hostIp?: string;
  createdAt: number;
  expiresAt: number;
  paired: boolean;
}

export interface RegisterPayload {
  driverTag: string;
  email: string;
  password?: string;
  displayName?: string;
  countryCode?: string;
  avatarColor?: string;
  preferredUnits?: 'km/h' | 'mph';
  verificationCode?: string;
}

export interface LoginPayload {
  driverTagOrEmail: string;
  password?: string;
  verificationCode?: string;
}

export interface ClaimGuestPayload {
  guestTag: string;
  newDriverTag: string;
  email: string;
  password?: string;
  displayName?: string;
  countryCode?: string;
  avatarColor?: string;
  preferredUnits?: 'km/h' | 'mph';
  verificationCode?: string;
}

export function isAutoGeneratedGuestTag(driverTag?: string): boolean {
  const clean = (driverTag || '').trim().toUpperCase();
  return !clean || /^GUEST(?:$|[_-]?\d+)$/.test(clean);
}

export function isDeveloperTag(tag: string, email?: string): boolean {
  const cleanTag = (tag || '').trim().toLowerCase();
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail === 'hzguo117@gmail.com') return true;
  if (cleanTag === 'le') {
    if (!cleanEmail || cleanEmail === 'hzguo117@gmail.com' || cleanEmail.includes('antigravity') || cleanEmail.includes('motorsport.dev')) {
      return true;
    }
  }
  return cleanTag === 'dev' || cleanTag === 'admin';
}

export interface AuthResponse {
  success: boolean;
  message?: string;
  account?: UserAccount;
  profile?: DriverProfile;
  stats?: DriverStats;
  personalRecords?: PersonalRecord[];
  sessionToken?: string;
}

/**
 * Homologation & Anti-Cheat Thresholds per Circuit & Vehicle Class
 */
export interface CircuitHomologationBounds {
  circuitId: string;
  name: string;
  minPlausibleLapTimeMs: number; // Theoretical fastest possible time (world record threshold)
  maxPlausibleAverageSpeedKmh: number;
  sectorCount: number;
}

const BASELINE_CIRCUIT_HOMOLOGATION: Record<string, CircuitHomologationBounds> = {
  nordschleife: {
    circuitId: 'nordschleife',
    name: 'Nürburgring Nordschleife',
    minPlausibleLapTimeMs: 330000, // 5:30.000 (below real 919 Evo 5:19; 911 RSR is ~6:40)
    maxPlausibleAverageSpeedKmh: 275.0,
    sectorCount: getTrackSectorCount(TrackMode.NORDSCHLEIFE),
  },
  '24h': {
    circuitId: '24h',
    name: 'Nürburgring 24h Gesamtkurs',
    minPlausibleLapTimeMs: 440000, // 7:20.000 (911 GT3/GTE is ~8:05)
    maxPlausibleAverageSpeedKmh: 260.0,
    sectorCount: getTrackSectorCount(TrackMode.NURBURGRING_24H),
  },
  gp_strecke: {
    circuitId: 'gp_strecke',
    name: 'Nürburgring GP-Strecke',
    minPlausibleLapTimeMs: 85000, // 1:25.000 (F1 is 1:28, GT3 is ~1:53)
    maxPlausibleAverageSpeedKmh: 250.0,
    sectorCount: getTrackSectorCount(TrackMode.GP_STRECKE),
  },
  proving_ground: {
    circuitId: 'proving_ground',
    name: 'High-Speed Proving Ground',
    minPlausibleLapTimeMs: 50000, // 0:50.000
    maxPlausibleAverageSpeedKmh: 350.0,
    sectorCount: getTrackSectorCount(TrackMode.PROVING_GROUND),
  },
};

const registeredHomologation = Object.fromEntries(
  CIRCUITS.filter((circuit) => !(circuit.id in BASELINE_CIRCUIT_HOMOLOGATION)).map((circuit) => {
    const maxSpeedKmh = circuit.id === 'monaco' ? 220 : circuit.id === 'proving_ground' ? 350 : 310;
    return [circuit.id, {
      circuitId: circuit.id,
      name: circuit.name,
      minPlausibleLapTimeMs: Math.round((circuit.expectedLengthM / (maxSpeedKmh * 0.95)) * 3600),
      maxPlausibleAverageSpeedKmh: maxSpeedKmh,
      sectorCount: getTrackSectorCount(circuit.id),
    }];
  })
);

export const CIRCUIT_HOMOLOGATION: Record<string, CircuitHomologationBounds> = {
  ...BASELINE_CIRCUIT_HOMOLOGATION,
  ...registeredHomologation,
};