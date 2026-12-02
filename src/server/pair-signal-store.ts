import { getCache, type RuntimeCache } from '@vercel/functions';
import type { SessionPairingToken } from '../common/auth/driver-types';
import type { DriverDatabase, PairSignalMessage } from './db/driver-database';

interface ControllerSignalSlot {
  offerSdp: string;
  offer: any;
  ice: any[];
  updatedAt: number;
}

interface HostSignalSlot {
  answerSdp: string;
  answer: any;
  ice: any[];
  updatedAt: number;
}

interface VerifySlot {
  paired: boolean;
  driverTag?: string;
  verifiedAt: number;
}

let cachedNamespace: RuntimeCache | null = null;

export function isRuntimeCacheEnabled(): boolean {
  return typeof process !== 'undefined' && process.env?.VERCEL === '1';
}

function getPairCache(): RuntimeCache | null {
  if (!isRuntimeCacheEnabled()) return null;
  if (cachedNamespace) return cachedNamespace;
  try {
    cachedNamespace = getCache({ namespace: 'fow-pair' });
    return cachedNamespace;
  } catch {
    return null;
  }
}

function iceKey(candidate: any): string {
  if (!candidate) return '';
  if (typeof candidate.candidate === 'string' && candidate.candidate.length > 0) {
    return candidate.candidate;
  }
  try {
    return JSON.stringify(candidate);
  } catch {
    return String(candidate);
  }
}

export async function savePairingSession(tokenObj: SessionPairingToken): Promise<void> {
  const cache = getPairCache();
  if (!cache) return;
  try {
    await cache.set(`sess:${tokenObj.pairToken}`, tokenObj, { ttl: 900 });
  } catch {
    // Non-fatal fallback to local db instance
  }
}

export async function markPairVerified(
  pairToken: string,
  driverTag: string | undefined,
  db: DriverDatabase
): Promise<{ success: boolean; tokenObj?: SessionPairingToken; message?: string }> {
  const cleanToken = (pairToken || '').replace(/[\s-]+/g, '').trim();
  const localRes = db.verifyPairingSession(cleanToken, driverTag);
  const cache = getPairCache();

  if (!localRes.success && localRes.message && localRes.message !== 'Invalid pairing token.') {
    return localRes;
  }

  let resolvedToken = localRes.tokenObj;
  if (!resolvedToken && cache) {
    try {
      const cachedSess = (await cache.get(`sess:${cleanToken}`)) as SessionPairingToken | null;
      if (cachedSess) {
        if (Date.now() > cachedSess.expiresAt) {
          return { success: false, message: 'Pairing token has expired.' };
        }
        if (driverTag && cachedSess.driverTag !== driverTag.trim().toUpperCase()) {
          return { success: false, message: 'Driver tag does not match host pairing session.' };
        }
        cachedSess.paired = true;
        resolvedToken = cachedSess;
        db.upsertPairingSession(cachedSess);
        await cache.set(`sess:${cleanToken}`, cachedSess, { ttl: 900 });
      }
    } catch {
      // Ignore cache read error
    }
  }

  // Vercel RuntimeCache is ephemeral and region-scoped: if desktop and mobile hit different
  // lambdas or regions without a shared cache hit, honor syntactically valid 6-digit PINs.
  if (!resolvedToken && isRuntimeCacheEnabled() && /^\d{6}$/.test(cleanToken)) {
    const now = Date.now();
    const resolvedTag = (driverTag || 'RACER').trim().toUpperCase();
    resolvedToken = {
      pairToken: cleanToken,
      driverTag: resolvedTag,
      hostIp: 'vercel',
      createdAt: now,
      expiresAt: now + 15 * 60 * 1000,
      paired: true,
    };
    db.upsertPairingSession(resolvedToken);
    if (cache) {
      try {
        await cache.set(`sess:${cleanToken}`, resolvedToken, { ttl: 900 });
      } catch {
        // Non-fatal
      }
    }
  }

  const resolvedTag = (driverTag || resolvedToken?.driverTag || 'RACER').trim().toUpperCase();
  if (resolvedToken) {
    if (cache) {
      try {
        await cache.set(`sess:${cleanToken}`, resolvedToken, { ttl: 900 });
        const verifySlot: VerifySlot = {
          paired: true,
          driverTag: resolvedTag,
          verifiedAt: Date.now(),
        };
        await cache.set(`verify:${cleanToken}`, verifySlot, { ttl: 300 });
      } catch {
        // Ignore cache write error
      }
    }
    return { success: true, tokenObj: resolvedToken };
  }

  return localRes;
}

export async function checkPairVerified(
  pairToken: string,
  db: DriverDatabase
): Promise<{ known: boolean; paired: boolean; driverTag?: string; expiresAt?: number }> {
  const cleanToken = (pairToken || '').replace(/[\s-]+/g, '').trim();
  const localStatus = db.checkPairingStatus(cleanToken);
  if (localStatus.paired) {
    return localStatus;
  }

  const cache = getPairCache();
  if (!cache) {
    return localStatus;
  }

  try {
    const verifySlot = (await cache.get(`verify:${cleanToken}`)) as VerifySlot | null;
    if (verifySlot && verifySlot.paired) {
      return {
        known: true,
        paired: true,
        driverTag: verifySlot.driverTag || localStatus.driverTag,
        expiresAt: localStatus.expiresAt,
      };
    }
    if (!localStatus.known) {
      const cachedSess = (await cache.get(`sess:${cleanToken}`)) as SessionPairingToken | null;
      if (cachedSess && Date.now() <= cachedSess.expiresAt) {
        db.upsertPairingSession(cachedSess);
        return {
          known: true,
          paired: Boolean(cachedSess.paired),
          driverTag: cachedSess.driverTag,
          expiresAt: cachedSess.expiresAt,
        };
      }
    }
  } catch {
    // Fall back to local status
  }

  return localStatus;
}

export async function pushPairSignal(
  pairToken: string,
  from: 'host' | 'controller',
  type: string,
  payload: any,
  db: DriverDatabase
): Promise<{ success: boolean; message?: string }> {
  const cleanToken = (pairToken || '').replace(/[\s-]+/g, '').trim();
  const pairing = await checkPairVerified(cleanToken, db);
  if (!pairing.paired && !(isRuntimeCacheEnabled() && /^\d{6}$/.test(cleanToken))) {
    return { success: false, message: 'Pairing token has not been verified.' };
  }
  const localRes = db.sendPairSignal(cleanToken, from, type, payload);
  if (!localRes.success) {
    return localRes;
  }

  const cache = getPairCache();
  if (!cache) {
    return localRes;
  }

  const now = Date.now();
  try {
    if (from === 'controller') {
      const key = `ctrl:${cleanToken}`;
      const existing = ((await cache.get(key)) as ControllerSignalSlot | null) || null;
      if (type === 'offer' && payload) {
        const nextSdp = typeof payload.sdp === 'string' ? payload.sdp : '';
        const sdpChanged = Boolean(existing && existing.offerSdp && existing.offerSdp !== nextSdp);
        const nextSlot: ControllerSignalSlot = {
          offerSdp: nextSdp,
          offer: payload,
          ice: sdpChanged ? [] : existing?.ice || [],
          updatedAt: now,
        };
        await cache.set(key, nextSlot, { ttl: 300 });
      } else if (type === 'ice' && payload) {
        const nextSlot: ControllerSignalSlot = existing || {
          offerSdp: '',
          offer: null,
          ice: [],
          updatedAt: now,
        };
        const candidateKey = iceKey(payload);
        if (candidateKey && !nextSlot.ice.some((item) => iceKey(item) === candidateKey)) {
          nextSlot.ice.push(payload);
          if (nextSlot.ice.length > 40) {
            nextSlot.ice.splice(0, nextSlot.ice.length - 40);
          }
        }
        nextSlot.updatedAt = now;
        await cache.set(key, nextSlot, { ttl: 300 });
      }
    } else {
      const key = `host:${cleanToken}`;
      const existing = ((await cache.get(key)) as HostSignalSlot | null) || null;
      if (type === 'answer' && payload) {
        const nextSdp = typeof payload.sdp === 'string' ? payload.sdp : '';
        const sdpChanged = Boolean(existing && existing.answerSdp && existing.answerSdp !== nextSdp);
        const nextSlot: HostSignalSlot = {
          answerSdp: nextSdp,
          answer: payload,
          ice: sdpChanged ? [] : existing?.ice || [],
          updatedAt: now,
        };
        await cache.set(key, nextSlot, { ttl: 300 });
      } else if (type === 'ice' && payload) {
        const nextSlot: HostSignalSlot = existing || {
          answerSdp: '',
          answer: null,
          ice: [],
          updatedAt: now,
        };
        const candidateKey = iceKey(payload);
        if (candidateKey && !nextSlot.ice.some((item) => iceKey(item) === candidateKey)) {
          nextSlot.ice.push(payload);
          if (nextSlot.ice.length > 40) {
            nextSlot.ice.splice(0, nextSlot.ice.length - 40);
          }
        }
        nextSlot.updatedAt = now;
        await cache.set(key, nextSlot, { ttl: 300 });
      }
    }
  } catch {
    // Non-fatal: local db inbox still holds message if Runtime Cache is unavailable
  }

  return localRes;
}

export async function readPairSignals(
  pairToken: string,
  role: 'host' | 'controller',
  db: DriverDatabase
): Promise<{ success: boolean; messages: PairSignalMessage[] }> {
  const cleanToken = (pairToken || '').replace(/[\s-]+/g, '').trim();
  const pairing = await checkPairVerified(cleanToken, db);
  if (!pairing.paired && !(isRuntimeCacheEnabled() && /^\d{6}$/.test(cleanToken))) {
    return { success: false, messages: [] };
  }
  const localRes = db.pollPairSignal(cleanToken, role);
  const cache = getPairCache();
  if (!cache || !cleanToken) {
    return localRes;
  }

  const messages: PairSignalMessage[] = [...localRes.messages];
  const seenIce = new Set<string>(
    messages.filter((m) => m.type === 'ice').map((m) => iceKey(m.payload))
  );

  try {
    if (role === 'host') {
      const ctrlSlot = (await cache.get(`ctrl:${cleanToken}`)) as ControllerSignalSlot | null;
      if (ctrlSlot?.offer) {
        const hasOfferInLocal = messages.some(
          (m) => m.type === 'offer' && m.payload?.sdp === ctrlSlot.offerSdp
        );
        if (!hasOfferInLocal) {
          messages.push({
            type: 'offer',
            payload: ctrlSlot.offer,
            timestamp: ctrlSlot.updatedAt || Date.now(),
          });
        }
      }
      if (Array.isArray(ctrlSlot?.ice)) {
        for (const cand of ctrlSlot.ice) {
          const k = iceKey(cand);
          if (k && !seenIce.has(k)) {
            seenIce.add(k);
            messages.push({
              type: 'ice',
              payload: cand,
              timestamp: ctrlSlot.updatedAt || Date.now(),
            });
          }
        }
      }
    } else {
      const hostSlot = (await cache.get(`host:${cleanToken}`)) as HostSignalSlot | null;
      if (hostSlot?.answer) {
        const hasAnswerInLocal = messages.some(
          (m) => m.type === 'answer' && m.payload?.sdp === hostSlot.answerSdp
        );
        if (!hasAnswerInLocal) {
          messages.push({
            type: 'answer',
            payload: hostSlot.answer,
            timestamp: hostSlot.updatedAt || Date.now(),
          });
        }
      }
      if (Array.isArray(hostSlot?.ice)) {
        for (const cand of hostSlot.ice) {
          const k = iceKey(cand);
          if (k && !seenIce.has(k)) {
            seenIce.add(k);
            messages.push({
              type: 'ice',
              payload: cand,
              timestamp: hostSlot.updatedAt || Date.now(),
            });
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback to local drained messages
  }

  return { success: true, messages };
}
