import { getCache, type RuntimeCache } from '@vercel/functions';
import type { ServerlessSignalMessage } from './db/driver-database';

interface SharedSignalPeer {
  peerId: string;
  driverTag?: string;
  isHost: boolean;
  lastSeen: number;
}

interface SharedSignalMeta {
  roomCode: string;
  circuit: string;
  sessionStage: string;
  lapCount: number;
  maxDrivers: number;
  collisionEnabled: boolean;
  isPublic: boolean;
  hostPeerId: string | null;
  hostTag: string;
  driverCount: number;
  lastActivity: number;
}

export interface SharedSignalPeerDetail {
  peerId: string;
  driverTag: string;
  isHost: boolean;
}

export interface SharedSignalJoinResult {
  success: boolean;
  inProgress?: boolean;
  message?: string;
  roomCode: string;
  peerId: string;
  isHost: boolean;
  activePeers: string[];
  peerDetails?: SharedSignalPeerDetail[];
  circuit: string;
  sessionStage: string;
  lapCount: number;
  collisionEnabled: boolean;
  maxDrivers: number;
  isPublic: boolean;
}

export interface SharedSignalPollResult {
  success: boolean;
  messages: ServerlessSignalMessage[];
  activePeers: string[];
  peerDetails?: SharedSignalPeerDetail[];
  circuit?: string;
  sessionStage?: string;
  lapCount?: number;
  collisionEnabled?: boolean;
  maxDrivers?: number;
  isPublic?: boolean;
}

const PEER_TTL_SEC = 90;
const ROOM_TTL_SEC = 150;
const MESSAGE_TTL_SEC = 60;
const STALE_PEER_MS = 65_000;
const PEER_HEARTBEAT_MS = 10_000;
const ROOM_HEARTBEAT_MS = 45_000;
const VALID_SESSION_STAGES = new Set(['lobby', 'paddock', 'qualifying', 'race']);
const COALESCED_SIGNAL_TYPES = new Set([
  'peer_pose_relay',
  'race_timing_update',
  'race_timing_snapshot',
  'ai_field_frame',
]);

export interface SharedSignalRoomConfigPatch {
  circuit?: string;
  lapCount?: number;
  collisionEnabled?: boolean;
  maxDrivers?: number;
  isPublic?: boolean;
  sessionStage?: string;
}

function keyPart(value: string): string {
  return encodeURIComponent(value);
}

function defaultMeta(roomCode: string): SharedSignalMeta {
  return {
    roomCode,
    circuit: 'spa_francorchamps',
    sessionStage: 'lobby',
    lapCount: 3,
    maxDrivers: 10,
    collisionEnabled: false,
    isPublic: false,
    hostPeerId: null,
    hostTag: 'HOST',
    driverCount: 0,
    lastActivity: Date.now(),
  };
}

export class SharedSignalRoomStore {
  constructor(private readonly cache: RuntimeCache) {}

  private metaKey(roomCode: string): string {
    return `meta:${keyPart(roomCode)}`;
  }

  private indexKey(roomCode: string): string {
    return `idx:${keyPart(roomCode)}`;
  }

  private peerKey(roomCode: string, peerId: string): string {
    return `peer:${keyPart(roomCode)}:${keyPart(peerId)}`;
  }

  private streamKey(roomCode: string, from: string, to: string): string {
    return `stream:${keyPart(roomCode)}:${keyPart(from)}:${keyPart(to)}`;
  }

  private inboxIndexKey(roomCode: string, to: string): string {
    return `inbox:${keyPart(roomCode)}:${keyPart(to)}`;
  }

  private async getMeta(roomCode: string): Promise<SharedSignalMeta | null> {
    return (await this.cache.get(this.metaKey(roomCode))) as SharedSignalMeta | null;
  }

  private async setMeta(meta: SharedSignalMeta): Promise<void> {
    await this.cache.set(this.metaKey(meta.roomCode), meta, { ttl: ROOM_TTL_SEC });
  }

  private async getIndex(roomCode: string): Promise<string[]> {
    const index = (await this.cache.get(this.indexKey(roomCode))) as string[] | null;
    return Array.isArray(index) ? index.filter((id) => typeof id === 'string' && id.length > 0) : [];
  }

  private async setIndex(roomCode: string, peerIds: Iterable<string>): Promise<void> {
    const index = Array.from(new Set(peerIds)).sort();
    await this.cache.set(this.indexKey(roomCode), index, { ttl: ROOM_TTL_SEC });
  }

  private async getPeer(roomCode: string, peerId: string): Promise<SharedSignalPeer | null> {
    return (await this.cache.get(this.peerKey(roomCode, peerId))) as SharedSignalPeer | null;
  }

  private async setPeer(roomCode: string, peer: SharedSignalPeer): Promise<void> {
    await this.cache.set(this.peerKey(roomCode, peer.peerId), peer, { ttl: PEER_TTL_SEC });
  }

  private async loadActivePeers(
    roomCode: string,
    index: string[],
    now: number,
    staleMs = STALE_PEER_MS
  ): Promise<Map<string, SharedSignalPeer>> {
    const entries = await Promise.all(index.map(async (peerId) => {
      const peer = await this.getPeer(roomCode, peerId);
      return [peerId, peer] as const;
    }));
    const peers = new Map<string, SharedSignalPeer>();
    for (const [peerId, peer] of entries) {
      if (peer && now - peer.lastSeen <= staleMs) peers.set(peerId, peer);
    }
    return peers;
  }

  private async appendMessage(
    roomCode: string,
    from: string,
    to: string,
    type: string,
    payload: any,
    timestamp = Date.now()
  ): Promise<void> {
    const key = this.streamKey(roomCode, from, to);
    const existing = ((await this.cache.get(key)) as ServerlessSignalMessage[] | null) || [];
    const message: ServerlessSignalMessage = {
      id: `msg_${timestamp}_${Math.random().toString(36).slice(2, 10)}`,
      roomCode,
      from,
      to,
      type,
      payload,
      timestamp,
    };
    if (COALESCED_SIGNAL_TYPES.has(type)) {
      const prevIdx = existing.findIndex((entry) => entry.type === type && entry.from === from);
      if (prevIdx >= 0) {
        existing[prevIdx] = message;
      } else {
        existing.push(message);
      }
    } else {
      existing.push(message);
    }
    if (existing.length > 64) existing.splice(0, existing.length - 64);
    await this.cache.set(key, existing, { ttl: MESSAGE_TTL_SEC });

    const inboxKey = this.inboxIndexKey(roomCode, to);
    const inboxSenders = ((await this.cache.get(inboxKey)) as string[] | null) || [];
    if (!inboxSenders.includes(from)) {
      inboxSenders.push(from);
      await this.cache.set(inboxKey, inboxSenders, { ttl: MESSAGE_TTL_SEC });
    }
  }

  private async refreshPublicIndex(meta: SharedSignalMeta, forceRefresh = false): Promise<void> {
    const key = 'public-rooms:v1';
    const current = ((await this.cache.get(key)) as string[] | null) || [];
    const indexed = new Set(current);
    const wasListed = indexed.has(meta.roomCode);
    const isListable = meta.isPublic &&
      meta.driverCount > 0 &&
      Date.now() - meta.lastActivity < 30000 &&
      (meta.sessionStage === 'lobby' || meta.sessionStage === 'paddock');

    if (isListable) {
      if (wasListed && !forceRefresh) return;
      indexed.add(meta.roomCode);
    } else {
      if (!wasListed) return;
      indexed.delete(meta.roomCode);
    }
    await this.cache.set(key, Array.from(indexed).sort(), { ttl: ROOM_TTL_SEC });
  }

  private async removeFromPublicIndex(roomCode: string): Promise<void> {
    const key = 'public-rooms:v1';
    const current = ((await this.cache.get(key)) as string[] | null) || [];
    const next = current.filter((code) => code !== roomCode);
    if (next.length !== current.length) {
      await this.cache.set(key, next, { ttl: ROOM_TTL_SEC });
    }
  }

  public async join(
    roomCode: string,
    peerId: string,
    driverTag?: string,
    isHost = false,
    roomConfig?: SharedSignalRoomConfigPatch
  ): Promise<SharedSignalJoinResult> {
    const code = (roomCode || '').trim().toUpperCase();
    const now = Date.now();
    let meta = await this.getMeta(code);
    if (!meta) meta = defaultMeta(code);
    const wasPublic = meta.isPublic;

    let index = await this.getIndex(code);
    let peers = await this.loadActivePeers(code, index, now, STALE_PEER_MS);
    const existingPeer = peers.get(peerId);

    // Unlock abandoned empty rooms so a crashed host never permanently locks a room code.
    if (peers.size === 0) {
      meta = defaultMeta(code);
    }

    const buildPeerDetails = (): SharedSignalPeerDetail[] =>
      Array.from(peers.values())
        .filter((entry) => entry.peerId !== peerId)
        .map((entry) => ({
          peerId: entry.peerId,
          driverTag: entry.driverTag || entry.peerId,
          isHost: entry.isHost,
        }));
    const failure = (message: string, inProgress = false): SharedSignalJoinResult => ({
      success: false,
      message,
      ...(inProgress ? { inProgress: true } : {}),
      roomCode: code,
      peerId,
      isHost: false,
      activePeers: Array.from(peers.keys()).filter((id) => id !== peerId),
      peerDetails: buildPeerDetails(),
      circuit: meta.circuit,
      sessionStage: meta.sessionStage,
      lapCount: meta.lapCount,
      collisionEnabled: meta.collisionEnabled,
      maxDrivers: meta.maxDrivers,
      isPublic: meta.isPublic,
    });

    if (meta.sessionStage && meta.sessionStage !== 'lobby' && meta.sessionStage !== 'paddock' && !existingPeer) {
      return failure(`Session is currently in progress (${meta.sessionStage.toUpperCase()}). Please wait for the host to restart or finish the race.`, true);
    }

    const activeHost = Array.from(peers.values()).find((peer) => peer.isHost);
    if (isHost && activeHost && activeHost.peerId !== peerId) {
      return failure('That room code is already in use. Generate another room or join as a driver.');
    }
    if (!existingPeer && peers.size >= meta.maxDrivers) {
      return failure(`This room is full (${meta.maxDrivers} drivers).`);
    }

    const actualHost = Boolean(existingPeer?.isHost || isHost || !activeHost);

    // Apply host's live room config on room creation or host rejoin so room state never resets to defaults.
    if (isHost && roomConfig && (peers.size === 0 || existingPeer?.isHost)) {
      if (roomConfig.circuit) meta.circuit = String(roomConfig.circuit);
      if (typeof roomConfig.lapCount === 'number' && Number.isFinite(roomConfig.lapCount)) {
        meta.lapCount = Math.max(1, Math.floor(roomConfig.lapCount));
      }
      if (typeof roomConfig.collisionEnabled === 'boolean') {
        meta.collisionEnabled = roomConfig.collisionEnabled;
      }
      if (typeof roomConfig.isPublic === 'boolean') {
        meta.isPublic = roomConfig.isPublic;
      }
      if (typeof roomConfig.maxDrivers === 'number' && Number.isFinite(roomConfig.maxDrivers)) {
        meta.maxDrivers = Math.max(peers.size + (existingPeer ? 0 : 1), Math.max(2, Math.min(16, Math.floor(roomConfig.maxDrivers))));
      }
      if (roomConfig.sessionStage && VALID_SESSION_STAGES.has(roomConfig.sessionStage)) {
        meta.sessionStage = roomConfig.sessionStage;
      }
    }

    const peer: SharedSignalPeer = {
      peerId,
      driverTag: driverTag?.trim().slice(0, 32) || peerId,
      isHost: actualHost,
      lastSeen: now,
    };
    await this.setPeer(code, peer);
    peers.set(peerId, peer);
    index = Array.from(new Set([...index, ...peers.keys()]));
    await this.setIndex(code, index);

    if (!meta.hostPeerId || (actualHost && meta.hostPeerId !== peerId)) {
      meta.hostPeerId = actualHost ? peerId : meta.hostPeerId;
    }
    meta.hostTag = Array.from(peers.values()).find((entry) => entry.peerId === meta.hostPeerId)?.driverTag || 'HOST';
    meta.driverCount = peers.size;
    meta.lastActivity = now;
    await this.setMeta(meta);
    if (meta.isPublic || wasPublic) {
      await this.refreshPublicIndex(meta, true);
    }

    const existingPeers = Array.from(peers.keys()).filter((id) => id !== peerId);
    await Promise.all(existingPeers.map((otherId) => this.appendMessage(
      code,
      peerId,
      otherId,
      'peer_joined',
      { peerId, driverTag: peer.driverTag, isHost: actualHost },
      now
    )));

    return {
      success: true,
      roomCode: code,
      peerId,
      isHost: actualHost,
      activePeers: existingPeers,
      peerDetails: buildPeerDetails(),
      circuit: meta.circuit,
      sessionStage: meta.sessionStage,
      lapCount: meta.lapCount,
      collisionEnabled: meta.collisionEnabled,
      maxDrivers: meta.maxDrivers,
      isPublic: meta.isPublic,
    };
  }

  public async send(
    roomCode: string,
    from: string,
    to: string | undefined,
    type: string,
    payload: any
  ): Promise<{ success: boolean; deliveredTo: number }> {
    const code = (roomCode || '').trim().toUpperCase();
    const meta = await this.getMeta(code);
    if (!meta) return { success: false, deliveredTo: 0 };

    const now = Date.now();
    const index = await this.getIndex(code);
    const peers = await this.loadActivePeers(code, index, now);
    const sender = peers.get(from);
    if (!sender) return { success: false, deliveredTo: 0 };

    if (now - sender.lastSeen >= PEER_HEARTBEAT_MS) {
      sender.lastSeen = now;
      await this.setPeer(code, sender);
    }

    const canControlSession = sender.isHost || meta.hostPeerId === from;
    const wasPublic = meta.isPublic;
    const config = payload?.config ?? payload;
    let metaDirty = false;
    const applyConfigToMeta = () => {
      if (!config) return;
      if (config.circuit && meta.circuit !== String(config.circuit)) {
        meta.circuit = String(config.circuit);
        metaDirty = true;
      }
      if (typeof config.lapCount === 'number') {
        const nextLaps = Math.max(1, Math.floor(config.lapCount));
        if (meta.lapCount !== nextLaps) {
          meta.lapCount = nextLaps;
          metaDirty = true;
        }
      }
      if (typeof config.collisionEnabled === 'boolean' && meta.collisionEnabled !== config.collisionEnabled) {
        meta.collisionEnabled = config.collisionEnabled;
        metaDirty = true;
      }
      if (typeof config.isPublic === 'boolean' && meta.isPublic !== config.isPublic) {
        meta.isPublic = config.isPublic;
        metaDirty = true;
      }
      if (typeof config.maxDrivers === 'number') {
        const nextMax = Math.max(peers.size, Math.max(2, Math.min(16, Math.floor(config.maxDrivers))));
        if (meta.maxDrivers !== nextMax) {
          meta.maxDrivers = nextMax;
          metaDirty = true;
        }
      }
    };
    if (type === 'lobby_config_update' && config && canControlSession) {
      applyConfigToMeta();
      if (config.sessionStage && meta.sessionStage !== String(config.sessionStage)) {
        meta.sessionStage = String(config.sessionStage);
        metaDirty = true;
      }
    } else if (type === 'race_start_qualifying' && canControlSession) {
      applyConfigToMeta();
      if (meta.sessionStage !== 'qualifying') {
        meta.sessionStage = 'qualifying';
        metaDirty = true;
      }
    } else if (type === 'race_start_launch' && canControlSession) {
      applyConfigToMeta();
      if (meta.sessionStage !== 'race') {
        meta.sessionStage = 'race';
        metaDirty = true;
      }
    } else if (type === 'lobby_stage_reset' && canControlSession) {
      if (meta.sessionStage !== 'lobby') {
        meta.sessionStage = 'lobby';
        metaDirty = true;
      }
    }

    const nextHostTag = Array.from(peers.values()).find((peer) => peer.isHost)?.driverTag || 'HOST';
    if (meta.driverCount !== peers.size || meta.hostTag !== nextHostTag) {
      metaDirty = true;
    }
    if (metaDirty || (meta.isPublic && now - meta.lastActivity >= ROOM_HEARTBEAT_MS)) {
      meta.lastActivity = now;
      meta.driverCount = peers.size;
      meta.hostTag = nextHostTag;
      await this.setMeta(meta);
      if (metaDirty && (meta.isPublic || wasPublic)) {
        await this.refreshPublicIndex(meta, true);
      }
    }

    const recipients = to && to !== 'all'
      ? [to]
      : Array.from(peers.keys()).filter((peerId) => peerId !== from);
    await Promise.all(recipients.map((recipient) => this.appendMessage(
      code,
      from,
      recipient,
      type,
      payload,
      now
    )));
    return { success: true, deliveredTo: recipients.length };
  }

  public async poll(roomCode: string, peerId: string): Promise<SharedSignalPollResult> {
    const code = (roomCode || '').trim().toUpperCase();
    const meta = await this.getMeta(code);
    if (!meta) {
      return { success: false, messages: [], activePeers: [] };
    }

    const now = Date.now();
    const previousIndex = await this.getIndex(code);
    let peers = await this.loadActivePeers(code, previousIndex, now);
    const caller = peers.get(peerId);
    if (!caller) {
      return { success: false, messages: [], activePeers: Array.from(peers.keys()).filter((id) => id !== peerId) };
    }

    if (now - caller.lastSeen >= PEER_HEARTBEAT_MS) {
      caller.lastSeen = now;
      await this.setPeer(code, caller);
    }

    const stalePeerIds = previousIndex.filter((id) => id !== peerId && !peers.has(id));
    for (const staleId of stalePeerIds) {
      await this.cache.delete(this.peerKey(code, staleId));
    }
    const activeIndex = Array.from(peers.keys()).sort();
    const indexChanged =
      stalePeerIds.length > 0 ||
      activeIndex.length !== previousIndex.length ||
      activeIndex.some((id, i) => id !== previousIndex[i]);
    if (indexChanged || now - meta.lastActivity >= ROOM_HEARTBEAT_MS) {
      await this.setIndex(code, activeIndex);
    }

    let metaDirty = stalePeerIds.length > 0;
    let activeHost = Array.from(peers.values()).find((peer) => peer.isHost);
    let hostMigrationSender: string | null = null;
    if (!activeHost) {
      const promotedId = activeIndex[0];
      const promoted = promotedId ? peers.get(promotedId) : undefined;
      if (promoted) {
        promoted.isHost = true;
        await this.setPeer(code, promoted);
        activeHost = promoted;
        meta.hostPeerId = promoted.peerId;
        metaDirty = true;
        const migrationSender = stalePeerIds[0] || 'system';
        hostMigrationSender = migrationSender;
        await Promise.all(activeIndex.map((id) => this.appendMessage(
          code,
          migrationSender,
          id,
          'host_changed',
          { hostPeerId: promoted.peerId },
          now
        )));
      }
    } else if (meta.hostPeerId !== activeHost.peerId) {
      meta.hostPeerId = activeHost.peerId;
      metaDirty = true;
    }

    const inboxSenders = ((await this.cache.get(this.inboxIndexKey(code, peerId))) as string[] | null) || [];
    const senderIds = Array.from(new Set([
      ...previousIndex,
      ...activeIndex,
      ...inboxSenders,
      ...(hostMigrationSender ? [hostMigrationSender] : []),
    ])).filter((id) => id !== peerId);
    const streamKeys = senderIds.map((id) => this.streamKey(code, id, peerId));
    const streams = await Promise.all(streamKeys.map((key) => (
      (this.cache.get(key)) as Promise<ServerlessSignalMessage[] | null>
    )));
    const byId = new Map<string, ServerlessSignalMessage>();
    streams.forEach((stream) => {
      for (const message of stream || []) {
        if (message?.id) byId.set(message.id, message);
      }
    });

    await Promise.all(streamKeys.map(async (key, index) => {
      const batch = streams[index];
      if (!batch || batch.length === 0) return;

      // Pure ephemeral relay slots (poses & timing) are overwritten in place on next send and
      // deduplicated client-side by msg.id, so skip deleting them on every poll.
      const hasNonCoalesced = batch.some((message) => !COALESCED_SIGNAL_TYPES.has(message.type));
      if (!hasNonCoalesced) return;

      const drained = new Set(batch.map((message) => message.id));
      const latest = ((await this.cache.get(key)) as ServerlessSignalMessage[] | null) || [];
      const remaining = latest.filter((message) => !drained.has(message.id));
      if (remaining.length > 0) {
        await this.cache.set(key, remaining, { ttl: MESSAGE_TTL_SEC });
      } else {
        await this.cache.delete(key);
      }
    }));

    if (stalePeerIds.length > 0) {
      await Promise.all(stalePeerIds.flatMap((staleId) => activeIndex.map((recipient) => this.appendMessage(
        code,
        staleId,
        recipient,
        'webrtc_peer_left',
        { peerId: staleId },
        now
      ))));
    }

    const nextHostTag = activeHost?.driverTag || 'HOST';
    if (meta.driverCount !== peers.size || meta.hostTag !== nextHostTag) {
      metaDirty = true;
    }
    if (metaDirty || now - meta.lastActivity >= ROOM_HEARTBEAT_MS) {
      meta.driverCount = peers.size;
      meta.hostPeerId = activeHost?.peerId ?? null;
      meta.hostTag = nextHostTag;
      meta.lastActivity = now;
      await this.setMeta(meta);
      if (meta.isPublic) {
        await this.refreshPublicIndex(meta, true);
      }
    }

    return {
      success: true,
      messages: Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp),
      activePeers: activeIndex.filter((id) => id !== peerId),
      peerDetails: Array.from(peers.values())
        .filter((entry) => entry.peerId !== peerId)
        .map((entry) => ({
          peerId: entry.peerId,
          driverTag: entry.driverTag || entry.peerId,
          isHost: entry.isHost,
        })),
      circuit: meta.circuit,
      sessionStage: meta.sessionStage,
      lapCount: meta.lapCount,
      collisionEnabled: meta.collisionEnabled,
      maxDrivers: meta.maxDrivers,
      isPublic: meta.isPublic,
    };
  }

  public async leave(roomCode: string, peerId: string): Promise<{ success: boolean; remainingPeers: number }> {
    const code = (roomCode || '').trim().toUpperCase();
    const meta = await this.getMeta(code);
    if (!meta) return { success: true, remainingPeers: 0 };

    const now = Date.now();
    const index = await this.getIndex(code);
    const peers = await this.loadActivePeers(code, index, now);
    const leaving = peers.get(peerId);
    peers.delete(peerId);
    await this.cache.delete(this.peerKey(code, peerId));
    const activeIndex = Array.from(peers.keys());

    if (activeIndex.length === 0) {
      await this.cache.delete(this.metaKey(code));
      await this.cache.delete(this.indexKey(code));
      if (meta.isPublic) {
        await this.removeFromPublicIndex(code);
      }
      return { success: true, remainingPeers: 0 };
    }

    await Promise.all(activeIndex.map((recipient) => this.appendMessage(
      code,
      peerId,
      recipient,
      'webrtc_peer_left',
      { peerId },
      now
    )));

    let activeHost = Array.from(peers.values()).find((peer) => peer.isHost);
    if (!activeHost || leaving?.isHost) {
      const promotedId = activeIndex.slice().sort()[0];
      const promoted = peers.get(promotedId);
      if (promoted) {
        for (const peer of peers.values()) peer.isHost = peer.peerId === promoted.peerId;
        await Promise.all(Array.from(peers.values()).map((peer) => this.setPeer(code, peer)));
        activeHost = promoted;
        await Promise.all(activeIndex.map((recipient) => this.appendMessage(
          code,
          leaving?.peerId || 'system',
          recipient,
          'host_changed',
          { hostPeerId: promoted.peerId },
          now
        )));
      }
    }

    meta.hostPeerId = activeHost?.peerId ?? null;
    meta.hostTag = activeHost?.driverTag || 'HOST';
    meta.driverCount = peers.size;
    meta.lastActivity = now;
    await this.setIndex(code, activeIndex);
    await this.setMeta(meta);
    if (meta.isPublic) {
      await this.refreshPublicIndex(meta);
    }
    return { success: true, remainingPeers: peers.size };
  }

  public async listPublic(): Promise<Array<{
    roomCode: string;
    hostTag: string;
    circuit: string;
    lapCount: number;
    driverCount: number;
    maxDrivers: number;
  }>> {
    const index = ((await this.cache.get('public-rooms:v1')) as string[] | null) || [];
    const metas = await Promise.all(index.map((code) => this.getMeta(code)));
    const now = Date.now();
    return metas.filter((meta): meta is SharedSignalMeta => Boolean(
      meta &&
      meta.isPublic &&
      meta.driverCount > 0 &&
      now - meta.lastActivity < 30000 &&
      (meta.sessionStage === 'lobby' || meta.sessionStage === 'paddock')
    )).map((meta) => ({
      roomCode: meta.roomCode,
      hostTag: meta.hostTag,
      circuit: meta.circuit,
      lapCount: meta.lapCount,
      driverCount: meta.driverCount,
      maxDrivers: meta.maxDrivers,
    })).sort((a, b) => a.roomCode.localeCompare(b.roomCode));
  }
}

let cachedStore: SharedSignalRoomStore | null = null;

export function isSharedSignalStoreEnabled(): boolean {
  return typeof process !== 'undefined' && process.env?.VERCEL === '1';
}

function getSharedSignalStore(): SharedSignalRoomStore | null {
  if (!isSharedSignalStoreEnabled()) return null;
  if (cachedStore) return cachedStore;
  try {
    cachedStore = new SharedSignalRoomStore(getCache({ namespace: 'fow-signal' }));
    return cachedStore;
  } catch {
    return null;
  }
}

export async function joinSharedSignalRoom(
  roomCode: string,
  peerId: string,
  driverTag?: string,
  isHost?: boolean,
  roomConfig?: SharedSignalRoomConfigPatch
): Promise<SharedSignalJoinResult | null> {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.join(roomCode, peerId, driverTag, isHost, roomConfig);
  } catch {
    return null;
  }
}

export async function leaveSharedSignalRoom(
  roomCode: string,
  peerId: string
): Promise<{ success: boolean; remainingPeers: number } | null> {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.leave(roomCode, peerId);
  } catch {
    return null;
  }
}

export async function sendSharedSignalMessage(
  roomCode: string,
  from: string,
  to: string | undefined,
  type: string,
  payload: any
): Promise<{ success: boolean; deliveredTo: number } | null> {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.send(roomCode, from, to, type, payload);
  } catch {
    return null;
  }
}

export async function pollSharedSignalMessages(
  roomCode: string,
  peerId: string
): Promise<SharedSignalPollResult | null> {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.poll(roomCode, peerId);
  } catch {
    return null;
  }
}

export async function listSharedPublicSignalRooms(): Promise<Array<{
  roomCode: string;
  hostTag: string;
  circuit: string;
  lapCount: number;
  driverCount: number;
  maxDrivers: number;
}> | null> {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.listPublic();
  } catch {
    return null;
  }
}
