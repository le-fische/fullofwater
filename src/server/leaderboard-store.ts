import { getCache, type RuntimeCache } from '@vercel/functions';
import type { GhostKeyframePayload, LeaderboardEntry } from '../common/auth/driver-types';

const BOARD_TTL_SEC = 60 * 60 * 24 * 7; // 7 days
const MAX_SHARED_BOARD_ENTRIES = 50;

let cachedLeaderboardNamespace: RuntimeCache | null = null;

export function isSharedLeaderboardEnabled(): boolean {
  return typeof process !== 'undefined' && process.env?.VERCEL === '1';
}

function getLeaderboardCache(): RuntimeCache | null {
  if (!isSharedLeaderboardEnabled()) return null;
  if (cachedLeaderboardNamespace) return cachedLeaderboardNamespace;
  try {
    cachedLeaderboardNamespace = getCache({ namespace: 'fow-leaderboard' });
    return cachedLeaderboardNamespace;
  } catch {
    return null;
  }
}

export class SharedLeaderboardStore {
  constructor(private readonly cache: RuntimeCache) {}

  private boardKey(circuitId: string): string {
    return `board:${encodeURIComponent(circuitId.toLowerCase())}`;
  }

  private ghostKey(circuitId: string, vehicleClass: string, weather: string): string {
    return `ghost:${encodeURIComponent(circuitId.toLowerCase())}:${encodeURIComponent(vehicleClass)}:${encodeURIComponent(weather)}`;
  }

  public async loadEntries(circuitId: string): Promise<LeaderboardEntry[]> {
    const raw = (await this.cache.get(this.boardKey(circuitId))) as LeaderboardEntry[] | null;
    return Array.isArray(raw) ? raw : [];
  }

  public async saveEntry(
    circuitId: string,
    entry: LeaderboardEntry,
    ghostTrajectory?: GhostKeyframePayload[],
    isWorldRecord?: boolean
  ): Promise<LeaderboardEntry[]> {
    const cid = circuitId.toLowerCase();
    const existing = await this.loadEntries(cid);
    const next = [...existing];
    const tagKey = entry.driverTag.trim().toLowerCase();
    const idx = next.findIndex((item) => item.driverTag.trim().toLowerCase() === tagKey || item.id === entry.id);

    if (idx >= 0) {
      if (entry.lapTimeMs < next[idx].lapTimeMs) {
        next[idx] = { ...entry };
      }
    } else {
      next.push({ ...entry });
    }

    next.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    const trimmed = next.slice(0, MAX_SHARED_BOARD_ENTRIES);
    if (trimmed.length > 0) {
      const leaderTime = trimmed[0].lapTimeMs;
      trimmed.forEach((item, index) => {
        item.rank = index + 1;
        item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
      });
    }

    await this.cache.set(this.boardKey(cid), trimmed, { ttl: BOARD_TTL_SEC });

    const isSharedLeader =
      trimmed.length > 0 &&
      (trimmed[0].id === entry.id || trimmed[0].driverTag.trim().toLowerCase() === tagKey) &&
      trimmed[0].lapTimeMs === entry.lapTimeMs &&
      Boolean(isWorldRecord);
    if (isSharedLeader && ghostTrajectory && ghostTrajectory.length >= 5) {
      await this.cache.set(
        this.ghostKey(cid, entry.vehicleClass || 'GTE', entry.weather || 'clear'),
        ghostTrajectory,
        { ttl: BOARD_TTL_SEC }
      );
    }

    return trimmed;
  }

  public async loadWorldRecordGhost(
    circuitId: string,
    vehicleClass: string,
    weather: string
  ): Promise<GhostKeyframePayload[] | null> {
    const frames = (await this.cache.get(
      this.ghostKey(circuitId, vehicleClass || 'GTE', weather || 'clear')
    )) as GhostKeyframePayload[] | null;
    return Array.isArray(frames) && frames.length > 0 ? frames : null;
  }

  public async removeEntry(circuitId: string, entryId: string): Promise<void> {
    const cid = circuitId.toLowerCase();
    const existing = await this.loadEntries(cid);
    const filtered = existing.filter((entry) => entry.id !== entryId);
    if (filtered.length === existing.length) return;
    filtered.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    if (filtered.length > 0) {
      const leaderTime = filtered[0].lapTimeMs;
      filtered.forEach((item, index) => {
        item.rank = index + 1;
        item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
      });
    }
    await this.cache.set(this.boardKey(cid), filtered, { ttl: BOARD_TTL_SEC });
  }
}

let cachedStore: SharedLeaderboardStore | null = null;

function getSharedLeaderboardStore(): SharedLeaderboardStore | null {
  const cache = getLeaderboardCache();
  if (!cache) return null;
  if (!cachedStore) cachedStore = new SharedLeaderboardStore(cache);
  return cachedStore;
}

export async function loadSharedLeaderboardEntries(circuitId: string): Promise<LeaderboardEntry[] | null> {
  const store = getSharedLeaderboardStore();
  if (!store) return null;
  try {
    return await store.loadEntries(circuitId);
  } catch {
    return null;
  }
}

export async function saveSharedLeaderboardEntry(
  circuitId: string,
  entry: LeaderboardEntry,
  ghostTrajectory?: GhostKeyframePayload[],
  isWorldRecord?: boolean
): Promise<LeaderboardEntry[] | null> {
  const store = getSharedLeaderboardStore();
  if (!store) return null;
  try {
    return await store.saveEntry(circuitId, entry, ghostTrajectory, isWorldRecord);
  } catch {
    return null;
  }
}

export async function loadSharedWorldRecordGhost(
  circuitId: string,
  vehicleClass = 'GTE',
  weather = 'clear'
): Promise<GhostKeyframePayload[] | null> {
  const store = getSharedLeaderboardStore();
  if (!store) return null;
  try {
    return await store.loadWorldRecordGhost(circuitId, vehicleClass, weather);
  } catch {
    return null;
  }
}

export async function removeSharedLeaderboardEntry(circuitId: string, entryId: string): Promise<void> {
  const store = getSharedLeaderboardStore();
  if (!store) return;
  try {
    await store.removeEntry(circuitId, entryId);
  } catch {
    // Non-fatal
  }
}
