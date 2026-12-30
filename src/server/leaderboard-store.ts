import { getCache, type RuntimeCache } from '@vercel/functions';
import {
  MAX_STORED_GHOSTS_PER_CLASS,
  compactGhostTrajectory,
  normalizeLeaderboardClassBucket,
  type GhostKeyframePayload,
  type LeaderboardEntry,
} from '../common/auth/driver-types';

const BOARD_TTL_SEC = 60 * 60 * 24 * 7; // 7 days (Vercel Runtime Cache max window)
const MAX_SHARED_BOARD_ENTRIES = 200;

export type LeaderboardStorageBackend = 'upstash' | 'vercel-cache' | 'memory';

export interface SaveLeaderboardStatusResult {
  entries: LeaderboardEntry[];
  persisted: boolean;
  backend: LeaderboardStorageBackend;
}

interface UpstashCredentials {
  url: string;
  token: string;
}

export function getUpstashCredentials(env: Record<string, string | undefined> = process.env): UpstashCredentials | null {
  const url = (env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const token = (env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url, token };
}

function normalizeClassKey(vehicleClass?: string): string {
  const clean = (vehicleClass || 'GTE').trim().toLowerCase();
  return clean || 'gte';
}

export function leaderboardEntrySlotKey(entry: Pick<LeaderboardEntry, 'driverTag' | 'vehicleClass'>): string {
  return `${entry.driverTag.trim().toLowerCase()}::${normalizeClassKey(entry.vehicleClass)}`;
}

function mergeLeaderboardLists(
  base: readonly LeaderboardEntry[],
  incoming: readonly LeaderboardEntry[]
): LeaderboardEntry[] {
  const bySlot = new Map<string, LeaderboardEntry>();
  for (const item of [...base, ...incoming]) {
    if (!item || !item.driverTag || !Number.isFinite(item.lapTimeMs) || item.lapTimeMs <= 0) continue;
    const slot = leaderboardEntrySlotKey(item);
    const prev = bySlot.get(slot);
    if (!prev || item.lapTimeMs < prev.lapTimeMs) {
      bySlot.set(slot, { ...item });
    }
  }

  const merged = Array.from(bySlot.values());
  merged.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
  const trimmed = merged.slice(0, MAX_SHARED_BOARD_ENTRIES);
  if (trimmed.length > 0) {
    const leaderTime = trimmed[0].lapTimeMs;
    trimmed.forEach((item, index) => {
      item.rank = index + 1;
      item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
    });
  }
  return trimmed;
}

/**
 * Lightweight zero-dependency Upstash / Vercel KV REST adapter implementing the
 * RuntimeCache subset used by SharedLeaderboardStore. Values persist permanently
 * without a 7-day TTL when no ttl is passed.
 */
export function createUpstashRestCache(
  creds: UpstashCredentials,
  fetchImpl: typeof fetch = globalThis.fetch,
  keyPrefix = 'fow:lb:'
): RuntimeCache {
  const exec = async (command: unknown[]): Promise<any> => {
    const res = await fetchImpl(creds.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(command),
    });
    if (!res.ok) {
      throw new Error(`Upstash REST error HTTP ${res.status}`);
    }
    const data = (await res.json()) as { result?: unknown; error?: string };
    if (data.error) {
      throw new Error(`Upstash REST command error: ${data.error}`);
    }
    return data.result;
  };

  return {
    get: async (key: string) => {
      const raw = await exec(['GET', `${keyPrefix}${key}`]);
      if (typeof raw !== 'string') return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
    set: async (key: string, value: unknown) => {
      // Omit EX/PX so world records and WR ghosts persist permanently in Upstash/KV.
      await exec(['SET', `${keyPrefix}${key}`, JSON.stringify(value)]);
    },
    delete: async (key: string) => {
      await exec(['DEL', `${keyPrefix}${key}`]);
    },
    expireTag: async () => {},
  } as unknown as RuntimeCache;
}

let cachedLeaderboardBackend: {
  cache: RuntimeCache;
  backend: Exclude<LeaderboardStorageBackend, 'memory'>;
  store: SharedLeaderboardStore;
} | null = null;

export function resetSharedLeaderboardStoreCacheForTests(): void {
  cachedLeaderboardBackend = null;
}

export function isSharedLeaderboardEnabled(): boolean {
  if (typeof process === 'undefined') return false;
  return Boolean(getUpstashCredentials(process.env) || process.env?.VERCEL === '1');
}

export function getActiveLeaderboardBackend(): LeaderboardStorageBackend {
  if (typeof process === 'undefined') return 'memory';
  if (getUpstashCredentials(process.env)) return 'upstash';
  if (process.env?.VERCEL === '1') return 'vercel-cache';
  return 'memory';
}

function getSharedLeaderboardContext(): {
  cache: RuntimeCache;
  backend: Exclude<LeaderboardStorageBackend, 'memory'>;
  store: SharedLeaderboardStore;
} | null {
  if (typeof process === 'undefined') return null;
  if (cachedLeaderboardBackend) return cachedLeaderboardBackend;

  const upstashCreds = getUpstashCredentials(process.env);
  if (upstashCreds) {
    const cache = createUpstashRestCache(upstashCreds);
    const store = new SharedLeaderboardStore(cache, 'upstash');
    cachedLeaderboardBackend = { cache, backend: 'upstash', store };
    return cachedLeaderboardBackend;
  }

  if (process.env?.VERCEL !== '1') return null;
  try {
    const cache = getCache({ namespace: 'fow-leaderboard' });
    const store = new SharedLeaderboardStore(cache, 'vercel-cache');
    cachedLeaderboardBackend = { cache, backend: 'vercel-cache', store };
    return cachedLeaderboardBackend;
  } catch {
    return null;
  }
}

export class SharedLeaderboardStore {
  constructor(
    private readonly cache: RuntimeCache,
    public readonly backend: Exclude<LeaderboardStorageBackend, 'memory'> = 'vercel-cache'
  ) {}

  private boardKey(circuitId: string): string {
    return `board:${encodeURIComponent(circuitId.toLowerCase())}`;
  }

  private slotKey(circuitId: string, entry: Pick<LeaderboardEntry, 'driverTag' | 'vehicleClass'>): string {
    return `entry:${encodeURIComponent(circuitId.toLowerCase())}:${encodeURIComponent(leaderboardEntrySlotKey(entry))}`;
  }

  private ghostKey(circuitId: string, vehicleClass: string, weather: string): string {
    return `ghost:${encodeURIComponent(circuitId.toLowerCase())}:${encodeURIComponent(vehicleClass)}:${encodeURIComponent(weather)}`;
  }

  private entryGhostKey(circuitId: string, entryId: string): string {
    return `entry-ghost:${encodeURIComponent(circuitId.toLowerCase())}:${encodeURIComponent(entryId)}`;
  }

  private setOptions(): { ttl: number } | undefined {
    return this.backend === 'upstash' ? undefined : { ttl: BOARD_TTL_SEC };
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
    const targetSlot = leaderboardEntrySlotKey(entry);
    const opts = this.setOptions();

    // Persist an isolated per-driver-class entry slot so concurrent finishes can never destroy it.
    await this.cache.set(this.slotKey(cid, entry), entry, opts);

    // 2-pass optimistic read-merge-write so two friends crossing S/F together both survive.
    const existing = await this.loadEntries(cid);
    let merged = mergeLeaderboardLists(existing, [entry]);
    await this.cache.set(this.boardKey(cid), merged, opts);

    // Re-read once to detect a concurrent writer that overwrote our board snapshot.
    const verify = await this.loadEntries(cid);
    const verifiedMine = verify.find((item) => leaderboardEntrySlotKey(item) === targetSlot);
    if (!verifiedMine || entry.lapTimeMs < verifiedMine.lapTimeMs) {
      merged = mergeLeaderboardLists(verify, merged);
      await this.cache.set(this.boardKey(cid), merged, opts);
    } else {
      merged = verify;
    }

    const entryClassKey = normalizeClassKey(entry.vehicleClass);
    const entryBucket = normalizeLeaderboardClassBucket(entry.vehicleClass);
    const entryWeatherKey = (entry.weather || 'clear').trim().toLowerCase();
    const bucketEntries = merged.filter(
      (item) => normalizeLeaderboardClassBucket(item.vehicleClass) === entryBucket
    );
    const bucketRank = bucketEntries.findIndex(
      (item) => leaderboardEntrySlotKey(item) === targetSlot
    ) + 1;
    const compactedGhost =
      ghostTrajectory && ghostTrajectory.length >= 5
        ? compactGhostTrajectory(ghostTrajectory, 600)
        : null;

    let boardDirty = false;
    const savedMine = merged.find((item) => leaderboardEntrySlotKey(item) === targetSlot);
    if (savedMine && savedMine.lapTimeMs === entry.lapTimeMs) {
      if (bucketRank > 0 && bucketRank <= MAX_STORED_GHOSTS_PER_CLASS && compactedGhost) {
        await this.cache.set(this.entryGhostKey(cid, savedMine.id), compactedGhost, opts);
        if (!savedMine.hasGhostTrajectory) {
          savedMine.hasGhostTrajectory = true;
          boardDirty = true;
        }
      } else if (bucketRank > MAX_STORED_GHOSTS_PER_CLASS && savedMine.hasGhostTrajectory) {
        await this.cache.delete(this.entryGhostKey(cid, savedMine.id));
        savedMine.hasGhostTrajectory = false;
        boardDirty = true;
      }
    }

    // Prune entries pushed beyond Top 20 in this canonical class bucket
    for (let idx = MAX_STORED_GHOSTS_PER_CLASS; idx < bucketEntries.length; idx++) {
      const displaced = bucketEntries[idx];
      if (displaced.hasGhostTrajectory) {
        await this.cache.delete(this.entryGhostKey(cid, displaced.id));
        displaced.hasGhostTrajectory = false;
        boardDirty = true;
      }
    }
    if (boardDirty) {
      await this.cache.set(this.boardKey(cid), merged, opts);
    }

    const fastestInClassWeather = merged
      .filter(
        (item) =>
          normalizeClassKey(item.vehicleClass) === entryClassKey &&
          (item.weather || 'clear').trim().toLowerCase() === entryWeatherKey
      )
      .reduce((min, item) => Math.min(min, item.lapTimeMs), Infinity);

    const isSharedClassWeatherLeader =
      Boolean(isWorldRecord) &&
      Number.isFinite(fastestInClassWeather) &&
      entry.lapTimeMs <= fastestInClassWeather &&
      merged.some(
        (item) =>
          leaderboardEntrySlotKey(item) === targetSlot &&
          item.lapTimeMs === entry.lapTimeMs
      );

    if (isSharedClassWeatherLeader && compactedGhost) {
      await this.cache.set(
        this.ghostKey(cid, entry.vehicleClass || 'GTE', entry.weather || 'clear'),
        compactedGhost,
        opts
      );
    }

    return merged;
  }

  public async loadEntryGhost(
    circuitId: string,
    entryId: string
  ): Promise<GhostKeyframePayload[] | null> {
    const frames = (await this.cache.get(
      this.entryGhostKey(circuitId, entryId)
    )) as GhostKeyframePayload[] | null;
    return Array.isArray(frames) && frames.length > 0 ? frames : null;
  }

  public async removeEntryGhost(circuitId: string, entryId: string): Promise<void> {
    await this.cache.delete(this.entryGhostKey(circuitId, entryId));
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

  public async removeEntry(circuitId: string, entryId: string): Promise<LeaderboardEntry | null> {
    const cid = circuitId.toLowerCase();
    const existing = await this.loadEntries(cid);
    const target = existing.find((entry) => entry.id === entryId) || null;
    const filtered = existing.filter((entry) => entry.id !== entryId);
    if (target) {
      await this.cache.delete(this.slotKey(cid, target));
      await this.cache.delete(this.entryGhostKey(cid, target.id));
    }
    if (filtered.length === existing.length) return null;
    filtered.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    if (filtered.length > 0) {
      const leaderTime = filtered[0].lapTimeMs;
      filtered.forEach((item, index) => {
        item.rank = index + 1;
        item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
      });
    }
    await this.cache.set(this.boardKey(cid), filtered, this.setOptions());
    if (target && target.rank === 1) {
      await this.removeWorldRecordGhost(cid, target.vehicleClass || 'GTE', target.weather || 'clear');
    }
    return target;
  }

  public async updateEntry(
    circuitId: string,
    entryId: string,
    updatedEntry: LeaderboardEntry
  ): Promise<LeaderboardEntry[]> {
    const cid = circuitId.toLowerCase();
    const existing = await this.loadEntries(cid);
    const idx = existing.findIndex((entry) => entry.id === entryId);
    const nextList = existing.slice();
    let previous: LeaderboardEntry | null = null;
    if (idx >= 0) {
      previous = existing[idx];
      nextList[idx] = { ...updatedEntry };
    } else {
      nextList.push({ ...updatedEntry });
    }
    if (
      previous &&
      leaderboardEntrySlotKey(previous) !== leaderboardEntrySlotKey(updatedEntry)
    ) {
      await this.cache.delete(this.slotKey(cid, previous));
    }
    nextList.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    if (nextList.length > 0) {
      const leaderTime = nextList[0].lapTimeMs;
      nextList.forEach((item, index) => {
        item.rank = index + 1;
        item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
      });
    }
    const opts = this.setOptions();
    await this.cache.set(this.slotKey(cid, updatedEntry), updatedEntry, opts);
    await this.cache.set(this.boardKey(cid), nextList, opts);
    return nextList;
  }

  public async removeWorldRecordGhost(
    circuitId: string,
    vehicleClass: string,
    weather: string
  ): Promise<void> {
    await this.cache.delete(this.ghostKey(circuitId, vehicleClass || 'GTE', weather || 'clear'));
  }

  public async removeEntriesByDriver(
    circuitIds: string[],
    driverTag: string,
    userId?: string
  ): Promise<{ removedCount: number; clearedGhosts: Array<{ circuitId: string; vehicleClass: string; weather: string }> }> {
    const tagKey = driverTag.trim().toLowerCase();
    let removedCount = 0;
    const clearedGhosts: Array<{ circuitId: string; vehicleClass: string; weather: string }> = [];

    for (const rawCid of circuitIds) {
      const cid = rawCid.toLowerCase();
      const existing = await this.loadEntries(cid);
      if (existing.length === 0) continue;
      const toRemove = existing.filter(
        (entry) =>
          (tagKey && entry.driverTag.trim().toLowerCase() === tagKey) ||
          (userId && entry.userId === userId)
      );
      if (toRemove.length === 0) continue;
      removedCount += toRemove.length;
      const remaining = existing.filter((entry) => !toRemove.includes(entry));
      for (const removed of toRemove) {
        await this.cache.delete(this.slotKey(cid, removed));
        await this.cache.delete(this.entryGhostKey(cid, removed.id));
        if (removed.rank === 1) {
          const ghostInfo = {
            circuitId: cid,
            vehicleClass: removed.vehicleClass || 'GTE',
            weather: removed.weather || 'clear',
          };
          clearedGhosts.push(ghostInfo);
          await this.removeWorldRecordGhost(ghostInfo.circuitId, ghostInfo.vehicleClass, ghostInfo.weather);
        }
      }
      remaining.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
      if (remaining.length > 0) {
        const leaderTime = remaining[0].lapTimeMs;
        remaining.forEach((item, index) => {
          item.rank = index + 1;
          item.deltaToLeaderMs = Math.round(item.lapTimeMs - leaderTime);
        });
      }
      await this.cache.set(this.boardKey(cid), remaining, this.setOptions());
    }

    return { removedCount, clearedGhosts };
  }
}

export async function loadSharedLeaderboardEntries(circuitId: string): Promise<LeaderboardEntry[] | null> {
  const ctx = getSharedLeaderboardContext();
  if (!ctx) return null;
  try {
    return await ctx.store.loadEntries(circuitId);
  } catch {
    return null;
  }
}

export async function loadAllSharedLeaderboardEntries(
  circuitIds: string[]
): Promise<Record<string, LeaderboardEntry[]> | null> {
  const ctx = getSharedLeaderboardContext();
  if (!ctx) return null;
  try {
    const out: Record<string, LeaderboardEntry[]> = {};
    await Promise.all(
      circuitIds.map(async (cid) => {
        const entries = await ctx.store.loadEntries(cid);
        if (entries.length > 0) {
          out[cid.toLowerCase()] = entries;
        }
      })
    );
    return out;
  } catch {
    return null;
  }
}

export async function updateSharedLeaderboardEntry(
  circuitId: string,
  entryId: string,
  updatedEntry: LeaderboardEntry,
  storeOverride?: SharedLeaderboardStore
): Promise<LeaderboardEntry[] | null> {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return null;
  try {
    return await store.updateEntry(circuitId, entryId, updatedEntry);
  } catch {
    return null;
  }
}

export async function removeSharedWorldRecordGhost(
  circuitId: string,
  vehicleClass = 'GTE',
  weather = 'clear',
  storeOverride?: SharedLeaderboardStore
): Promise<void> {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return;
  try {
    await store.removeWorldRecordGhost(circuitId, vehicleClass, weather);
  } catch {
    // Non-fatal
  }
}

export async function removeSharedLeaderboardEntriesByDriver(
  circuitIds: string[],
  driverTag: string,
  userId?: string,
  storeOverride?: SharedLeaderboardStore
): Promise<{ removedCount: number; clearedGhosts: Array<{ circuitId: string; vehicleClass: string; weather: string }> } | null> {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return null;
  try {
    return await store.removeEntriesByDriver(circuitIds, driverTag, userId);
  } catch {
    return null;
  }
}

export async function saveSharedLeaderboardEntryWithStatus(
  circuitId: string,
  entry: LeaderboardEntry,
  ghostTrajectory?: GhostKeyframePayload[],
  isWorldRecord?: boolean,
  storeOverride?: SharedLeaderboardStore
): Promise<SaveLeaderboardStatusResult> {
  if (storeOverride) {
    try {
      const entries = await storeOverride.saveEntry(circuitId, entry, ghostTrajectory, isWorldRecord);
      return { entries, persisted: true, backend: storeOverride.backend };
    } catch (err) {
      console.warn('[LeaderboardStore] Shared save failed:', err);
      return { entries: [], persisted: false, backend: storeOverride.backend };
    }
  }

  const ctx = getSharedLeaderboardContext();
  if (!ctx) {
    return { entries: [], persisted: false, backend: 'memory' };
  }
  try {
    const entries = await ctx.store.saveEntry(circuitId, entry, ghostTrajectory, isWorldRecord);
    return { entries, persisted: true, backend: ctx.backend };
  } catch (err) {
    console.warn(`[LeaderboardStore] Failed to persist leaderboard entry to ${ctx.backend}:`, err);
    return { entries: [], persisted: false, backend: ctx.backend };
  }
}

export async function saveSharedLeaderboardEntry(
  circuitId: string,
  entry: LeaderboardEntry,
  ghostTrajectory?: GhostKeyframePayload[],
  isWorldRecord?: boolean
): Promise<LeaderboardEntry[] | null> {
  const res = await saveSharedLeaderboardEntryWithStatus(circuitId, entry, ghostTrajectory, isWorldRecord);
  return res.persisted ? res.entries : null;
}

export async function loadSharedWorldRecordGhost(
  circuitId: string,
  vehicleClass = 'GTE',
  weather = 'clear'
): Promise<GhostKeyframePayload[] | null> {
  const ctx = getSharedLeaderboardContext();
  if (!ctx) return null;
  try {
    return await ctx.store.loadWorldRecordGhost(circuitId, vehicleClass, weather);
  } catch {
    return null;
  }
}

export async function loadSharedEntryGhost(
  circuitId: string,
  entryId: string,
  storeOverride?: SharedLeaderboardStore
): Promise<GhostKeyframePayload[] | null> {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return null;
  try {
    return await store.loadEntryGhost(circuitId, entryId);
  } catch {
    return null;
  }
}

export async function removeSharedEntryGhost(
  circuitId: string,
  entryId: string,
  storeOverride?: SharedLeaderboardStore
): Promise<void> {
  const store = storeOverride || getSharedLeaderboardContext()?.store;
  if (!store) return;
  try {
    await store.removeEntryGhost(circuitId, entryId);
  } catch {
    // Non-fatal
  }
}

export async function removeSharedLeaderboardEntry(circuitId: string, entryId: string): Promise<void> {
  const ctx = getSharedLeaderboardContext();
  if (!ctx) return;
  try {
    await ctx.store.removeEntry(circuitId, entryId);
  } catch {
    // Non-fatal
  }
}
