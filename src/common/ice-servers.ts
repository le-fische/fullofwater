export const DEFAULT_STUN_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

interface CachedIceConfig {
  iceServers: RTCIceServer[];
  hasTurn: boolean;
  expiresAtMs: number;
}

let cachedConfig: CachedIceConfig | null = null;
let inflightPromise: Promise<RTCIceServer[]> | null = null;

function cloneIceServers(list: readonly RTCIceServer[]): RTCIceServer[] {
  return list.map((server) => ({
    ...server,
    urls: Array.isArray(server.urls) ? [...server.urls] : server.urls,
  }));
}

export function getCachedIceServers(): RTCIceServer[] {
  if (cachedConfig && Date.now() < cachedConfig.expiresAtMs) {
    return cloneIceServers(cachedConfig.iceServers);
  }
  return cloneIceServers(DEFAULT_STUN_ICE_SERVERS);
}

export function hasCachedTurnRelay(): boolean {
  return Boolean(cachedConfig && Date.now() < cachedConfig.expiresAtMs && cachedConfig.hasTurn);
}

export async function getIceServers(forceRefresh = false): Promise<RTCIceServer[]> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return cloneIceServers(DEFAULT_STUN_ICE_SERVERS);
  }

  const now = Date.now();
  if (!forceRefresh && cachedConfig && now < cachedConfig.expiresAtMs) {
    return cloneIceServers(cachedConfig.iceServers);
  }

  if (!forceRefresh && inflightPromise) {
    return inflightPromise;
  }

  inflightPromise = (async () => {
    try {
      const response = await fetch('/api/ice-servers', {
        method: 'GET',
        cache: 'no-store',
      });
      if (!response.ok) {
        return getCachedIceServers();
      }
      const data = (await response.json()) as {
        iceServers?: RTCIceServer[];
        hasTurn?: boolean;
        ttlSeconds?: number;
      };
      if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
        const ttlMs = Math.max(
          60_000,
          Math.min((data.ttlSeconds ?? 3600) * 500, 30 * 60 * 1000)
        );
        cachedConfig = {
          iceServers: cloneIceServers(data.iceServers),
          hasTurn: Boolean(data.hasTurn),
          expiresAtMs: Date.now() + ttlMs,
        };
        return cloneIceServers(cachedConfig.iceServers);
      }
    } catch {
      // Keep STUN defaults offline/when API endpoint is unreachable
    } finally {
      inflightPromise = null;
    }
    return getCachedIceServers();
  })();

  return inflightPromise;
}

export function prefetchIceServers(): Promise<RTCIceServer[]> {
  return getIceServers(false);
}
