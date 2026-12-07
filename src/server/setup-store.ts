import { getCache, type RuntimeCache } from '@vercel/functions';
import type { SavedCarSetupPreset } from '../common/car-setup';

const SETUP_TTL_SEC = 60 * 60 * 24 * 30; // 30 days
let cachedSetupNamespace: RuntimeCache | null = null;

export function isSharedSetupStoreEnabled(): boolean {
  return typeof process !== 'undefined' && process.env?.VERCEL === '1';
}

function getSetupCache(): RuntimeCache | null {
  if (!isSharedSetupStoreEnabled()) return null;
  if (cachedSetupNamespace) return cachedSetupNamespace;
  try {
    cachedSetupNamespace = getCache({ namespace: 'fow-car-setups' });
    return cachedSetupNamespace;
  } catch {
    return null;
  }
}

function setupsKey(userId: string): string {
  return `setups:${encodeURIComponent(userId)}`;
}

export async function loadSharedUserSetups(userId: string): Promise<SavedCarSetupPreset[] | null> {
  const cache = getSetupCache();
  if (!cache) return null;
  try {
    const raw = (await cache.get(setupsKey(userId))) as SavedCarSetupPreset[] | null;
    return Array.isArray(raw) ? raw : [];
  } catch {
    return null;
  }
}

export async function saveSharedUserSetups(
  userId: string,
  presets: SavedCarSetupPreset[]
): Promise<void> {
  const cache = getSetupCache();
  if (!cache) return;
  try {
    await cache.set(setupsKey(userId), presets, { ttl: SETUP_TTL_SEC });
  } catch {
    // Ignore transient cache write errors; DriverDatabase still holds local state
  }
}
