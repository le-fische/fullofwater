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
  if (key === 'gt4') return 'GT4';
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