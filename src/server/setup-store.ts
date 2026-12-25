import { getCache, type RuntimeCache } from '@vercel/functions';
import type { SavedCarSetupPreset } from '../common/car-setup';
import { createUpstashRestCache, getUpstashCredentials } from './leaderboard-store';

const SETUP_TTL_SEC = 60 * 60 * 24 * 30; // 30 days (Runtime Cache fallback)
let cachedSetupNamespace: RuntimeCache | null = null;
let cachedSetupBackend: 'upstash' | 'vercel-cache' | null = null;

export function resetSharedSetupStoreCacheForTests(): void {
  cachedSetupNamespace = null;
  cachedSetupBackend = null;
}

export function isSharedSetupStoreEnabled(): boolean {
  if (typeof process === 'undefined') return false;
  return Boolean(getUpstashCredentials(process.env) || process.env?.VERCEL === '1');
}

function getSetupCache(): { cache: RuntimeCache; backend: 'upstash' | 'vercel-cache' } | null {
  if (typeof process === 'undefined') return null;
  if (cachedSetupNamespace && cachedSetupBackend) {
    return { cache: cachedSetupNamespace, backend: cachedSetupBackend };
  }
  const creds = getUpstashCredentials(process.env);
  if (creds) {
    cachedSetupNamespace = createUpstashRestCache(creds, globalThis.fetch, 'fow:setup:');
    cachedSetupBackend = 'upstash';
    return { cache: cachedSetupNamespace, backend: cachedSetupBackend };
  }
  if (process.env?.VERCEL !== '1') return null;
  try {
    cachedSetupNamespace = getCache({ namespace: 'fow-car-setups' });
    cachedSetupBackend = 'vercel-cache';
    return { cache: cachedSetupNamespace, backend: cachedSetupBackend };
  } catch {
    return null;
  }
}

function setupsKey(userId: string): string {
  return `setups:${encodeURIComponent(userId)}`;
}

export async function loadSharedUserSetups(userId: string): Promise<SavedCarSetupPreset[] | null> {
  const ctx = getSetupCache();
  if (!ctx) return null;
  try {
    const raw = (await ctx.cache.get(setupsKey(userId))) as SavedCarSetupPreset[] | null;
    return Array.isArray(raw) ? raw : [];
  } catch {
    return null;
  }
}

export async function saveSharedUserSetups(
  userId: string,
  presets: SavedCarSetupPreset[]
): Promise<void> {
  const ctx = getSetupCache();
  if (!ctx) return;
  try {
    const opts = ctx.backend === 'upstash' ? undefined : { ttl: SETUP_TTL_SEC };
    await ctx.cache.set(setupsKey(userId), presets, opts);
  } catch {
    // Ignore transient cache write errors; DriverDatabase still holds local state
  }
}
