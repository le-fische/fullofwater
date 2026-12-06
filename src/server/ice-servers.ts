export interface IceServerResolution {
  iceServers: RTCIceServer[];
  hasTurn: boolean;
  provider: 'cloudflare' | 'static' | 'stun-only';
  ttlSeconds: number;
}

export const DEFAULT_STUN_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const CLOUDFLARE_TURN_TTL_SEC = 86400;
const CLOUDFLARE_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

let cachedCloudflareTurn: {
  tokenId: string;
  iceServers: RTCIceServer[];
  expiresAtMs: number;
} | null = null;

function parseTurnUrls(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && /^(turns?:|stuns?:)/i.test(entry));
}

function hasTurnEntry(iceServers: readonly RTCIceServer[]): boolean {
  return iceServers.some((server) => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.some((u) => typeof u === 'string' && /^turns?:/i.test(u.trim()));
  });
}

export function resetIceServerResolverCacheForTests(): void {
  cachedCloudflareTurn = null;
}

export async function resolveServerIceServers(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch | undefined = globalThis.fetch
): Promise<IceServerResolution> {
  const tokenId = env.CLOUDFLARE_TURN_TOKEN_ID?.trim();
  const apiToken = env.CLOUDFLARE_TURN_API_TOKEN?.trim();

  if (tokenId && apiToken && typeof fetchImpl === 'function') {
    const now = Date.now();
    if (
      cachedCloudflareTurn &&
      cachedCloudflareTurn.tokenId === tokenId &&
      now < cachedCloudflareTurn.expiresAtMs
    ) {
      return {
        iceServers: cachedCloudflareTurn.iceServers.map((s) => ({ ...s })),
        hasTurn: hasTurnEntry(cachedCloudflareTurn.iceServers),
        provider: 'cloudflare',
        ttlSeconds: CLOUDFLARE_TURN_TTL_SEC,
      };
    }

    try {
      const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(tokenId)}/credentials/generate-ice-servers`;
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: CLOUDFLARE_TURN_TTL_SEC }),
      });

      if (response.ok) {
        const data = (await response.json()) as { iceServers?: RTCIceServer | RTCIceServer[] };
        const rawList = Array.isArray(data?.iceServers)
          ? data.iceServers
          : data?.iceServers
          ? [data.iceServers]
          : [];
        if (rawList.length > 0) {
          const merged = [...DEFAULT_STUN_ICE_SERVERS.map((s) => ({ ...s })), ...rawList];
          cachedCloudflareTurn = {
            tokenId,
            iceServers: merged,
            expiresAtMs: now + CLOUDFLARE_CACHE_TTL_MS,
          };
          return {
            iceServers: merged.map((s) => ({ ...s })),
            hasTurn: hasTurnEntry(merged),
            provider: 'cloudflare',
            ttlSeconds: CLOUDFLARE_TURN_TTL_SEC,
          };
        }
      }
    } catch {
      // Fall back to static TURN or STUN-only cleanly
    }
  }

  const staticTurnUrls = parseTurnUrls(env.TURN_URLS);
  if (staticTurnUrls.length > 0) {
    const turnEntry: RTCIceServer = {
      urls: staticTurnUrls.length === 1 ? staticTurnUrls[0] : staticTurnUrls,
    };
    if (env.TURN_USERNAME?.trim()) {
      turnEntry.username = env.TURN_USERNAME.trim();
    }
    if (env.TURN_CREDENTIAL?.trim()) {
      turnEntry.credential = env.TURN_CREDENTIAL.trim();
    }
    const merged = [...DEFAULT_STUN_ICE_SERVERS.map((s) => ({ ...s })), turnEntry];
    return {
      iceServers: merged,
      hasTurn: hasTurnEntry(merged),
      provider: 'static',
      ttlSeconds: 3600,
    };
  }

  return {
    iceServers: DEFAULT_STUN_ICE_SERVERS.map((s) => ({ ...s })),
    hasTurn: false,
    provider: 'stun-only',
    ttlSeconds: 3600,
  };
}
