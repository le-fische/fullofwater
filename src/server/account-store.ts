import { getCache, type RuntimeCache } from '@vercel/functions';
import { createUpstashRestCache, getUpstashCredentials } from './leaderboard-store';

const ACCOUNT_TTL_SEC = 60 * 60 * 24 * 30; // 30 days (Vercel Runtime Cache fallback)
const SNAPSHOT_KEY = 'snapshot:v1';

export type AccountStorageBackend = 'upstash' | 'vercel-cache' | 'memory';

export interface SharedAccountSnapshot {
  version: number;
  updatedAt: number;
  users: Array<[string, any]>;
  passwords: Array<[string, string]>;
  profiles: Array<[string, any]>;
  stats: Array<[string, any]>;
  personalRecords: Array<[string, any[]]>;
  wallets: Array<[string, any]>;
  ledgers: Array<[string, any[]]>;
  inventories: Array<[string, any[]]>;
  loadouts: Array<[string, any]>;
  memberships: Array<[string, any]>;
  chatMessages: any[];
  auditLogs: any[];
  chatMutes: Array<[string, number]>;
  authorizedShortTags: string[];
  deletedUserIds: string[];
  bannedUsers: Array<[string, { reason: string; bannedAt: number; bannedBy: string }]>;
}

let cachedAccountCtx: {
  cache: RuntimeCache;
  backend: Exclude<AccountStorageBackend, 'memory'>;
} | null = null;

export function resetSharedAccountStoreCacheForTests(): void {
  cachedAccountCtx = null;
}

export function isSharedAccountStoreEnabled(): boolean {
  if (typeof process === 'undefined') return false;
  return Boolean(getUpstashCredentials(process.env) || process.env?.VERCEL === '1');
}

export function getActiveAccountStoreBackend(): AccountStorageBackend {
  if (typeof process === 'undefined') return 'memory';
  if (getUpstashCredentials(process.env)) return 'upstash';
  if (process.env?.VERCEL === '1') return 'vercel-cache';
  return 'memory';
}

function getAccountCacheContext(): {
  cache: RuntimeCache;
  backend: Exclude<AccountStorageBackend, 'memory'>;
} | null {
  if (typeof process === 'undefined') return null;
  if (cachedAccountCtx) return cachedAccountCtx;

  const creds = getUpstashCredentials(process.env);
  if (creds) {
    cachedAccountCtx = {
      cache: createUpstashRestCache(creds, globalThis.fetch, 'fow:acct:'),
      backend: 'upstash',
    };
    return cachedAccountCtx;
  }

  if (process.env?.VERCEL !== '1') return null;
  try {
    cachedAccountCtx = {
      cache: getCache({ namespace: 'fow-accounts' }),
      backend: 'vercel-cache',
    };
    return cachedAccountCtx;
  } catch {
    return null;
  }
}

export async function loadSharedAccountSnapshot(
  cacheOverride?: RuntimeCache
): Promise<SharedAccountSnapshot | null> {
  const cache = cacheOverride || getAccountCacheContext()?.cache;
  if (!cache) return null;
  try {
    const raw = (await cache.get(SNAPSHOT_KEY)) as SharedAccountSnapshot | null;
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.users)) return null;
    return raw;
  } catch {
    return null;
  }
}

export async function saveSharedAccountSnapshot(
  snapshot: SharedAccountSnapshot,
  cacheOverride?: { cache: RuntimeCache; backend: Exclude<AccountStorageBackend, 'memory'> }
): Promise<boolean> {
  const ctx = cacheOverride || getAccountCacheContext();
  if (!ctx) return false;
  try {
    const opts = ctx.backend === 'upstash' ? undefined : { ttl: ACCOUNT_TTL_SEC };
    await ctx.cache.set(SNAPSHOT_KEY, snapshot, opts);
    return true;
  } catch (err) {
    console.warn(`[AccountStore] Failed to persist account snapshot to ${ctx.backend}:`, err);
    return false;
  }
}
