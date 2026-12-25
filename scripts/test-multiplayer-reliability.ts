/**
 * Regression Suite: Multiplayer & World Record Reliability
 *
 * Verifies:
 * 1. Cross-lambda deterministic session secret (cold lambda accepts signed WR lap without 401)
 * 2. Multi-class World Records per driver on the same circuit (F1 + GT3 both kept and ranked #1)
 * 3. Concurrent multiplayer WR finishes (2-pass optimistic merge preserves both drivers)
 * 4. SharedLeaderboardStore failure honesty (persisted: false when cache throws)
 * 5. Upstash / Vercel KV REST adapter read/write round-trip
 * 6. SharedSignalRoomStore cache write reduction on repeated empty polls
 * 7. Abandoned room auto-unlock & host rejoin roomConfig preservation
 * 8. WebRTC resilience: NaN pose rejection, removePeer grid-sync unblock, P2P control routing
 */

import * as THREE from 'three';
import type { RuntimeCache } from '@vercel/functions';
import { DriverDatabase } from '../src/server/db/driver-database';
import {
  SharedLeaderboardStore,
  createUpstashRestCache,
  saveSharedLeaderboardEntryWithStatus,
} from '../src/server/leaderboard-store';
import { SharedSignalRoomStore } from '../src/server/signal-room-store';
import { handleApiRequest } from '../src/server/api-dispatcher';
import { WebRTCMultiplayerLobby } from '../src/host/net/webrtc-lobby';
import { CIRCUIT_HOMOLOGATION } from '../src/common/auth/driver-types';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

function assert(condition: boolean, msg: string): void {
  if (!condition) {
    console.error(`❌ FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`  ✅ ${msg}`);
}

function makeSplits(circuitId: string, totalMs: number): number[] {
  const count = CIRCUIT_HOMOLOGATION[circuitId].sectorCount;
  const base = Math.floor(totalMs / count);
  return Array.from({ length: count }, (_, idx) =>
    idx === count - 1 ? totalMs - base * (count - 1) : base
  );
}

function createMemoryCache(options?: { failSet?: boolean }) {
  const map = new Map<string, unknown>();
  let setCount = 0;
  let getCount = 0;
  let deleteCount = 0;

  const cache = {
    get: async (key: string) => {
      getCount++;
      return map.has(key) ? structuredClone(map.get(key)) : null;
    },
    set: async (key: string, value: unknown) => {
      setCount++;
      if (options?.failSet) throw new Error('Runtime Cache write quota exceeded');
      map.set(key, structuredClone(value));
    },
    delete: async (key: string) => {
      deleteCount++;
      map.delete(key);
    },
    expireTag: async () => {},
  } as unknown as RuntimeCache;

  return {
    cache,
    map,
    stats: () => ({ setCount, getCount, deleteCount }),
    resetStats: () => {
      setCount = 0;
      getCount = 0;
      deleteCount = 0;
    },
  };
}

async function mockFetchApi(
  pathname: string,
  method: 'GET' | 'POST',
  body: any,
  db: DriverDatabase
): Promise<{ status: number; data: any; headers: Record<string, string | number | string[] | undefined> }> {
  return new Promise((resolve) => {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.url = pathname;
    req.method = method;
    req.headers = { host: 'localhost:5173' };

    const chunks: Buffer[] = [];
    const res = new ServerResponse(req);
    res.write = (chunk: any) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk?: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString('utf-8');
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      resolve({
        status: res.statusCode || 200,
        data,
        headers: res.getHeaders(),
      });
      return res;
    };

    void handleApiRequest(req, res, db);
    if (body !== undefined) {
      req.emit('data', Buffer.from(JSON.stringify(body)));
    }
    req.emit('end');
  });
}

async function runTests(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🛡️  MULTIPLAYER & WORLD RECORD RELIABILITY SUITE');
  console.log('==========================================================\n');

  // 1. Cross-lambda deterministic session secret (NO SESSION_SECRET env var)
  console.log('--- 1. Cross-Lambda Deterministic Session Verification ---');
  {
    const prevSecret = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    try {
      const lambdaA = new DriverDatabase({ enablePersistence: false });
      const lambdaB = new DriverDatabase({ enablePersistence: false });

      const reg = lambdaA.register({
        driverTag: 'FRIEND_COLD',
        displayName: 'Cold Lambda Friend',
        email: 'friend.cold@example.com',
        password: 'Password123!',
      });
      assert(reg.success && Boolean(reg.sessionToken), 'Registered friend on Lambda A');

      const submitRes = await mockFetchApi(
        '/api/laps/submit',
        'POST',
        {
          driverTag: 'FRIEND_COLD',
          sessionToken: reg.sessionToken,
          circuitId: 'spa_francorchamps',
          vehicleId: 'porsche_911_rsr_19_992',
          vehicleClass: 'GTE',
          weather: 'clear',
          inputCategory: 'keyboard',
          totalLapTimeMs: 135_000,
          sectorSplitsMs: makeSplits('spa_francorchamps', 135_000),
          topSpeedKmh: 282,
          isLapValid: true,
        },
        lambdaB
      );
      assert(submitRes.status === 200, `Cold Lambda B accepted signed session lap (got ${submitRes.status})`);
      assert(submitRes.data?.accepted === true && submitRes.data?.newWorldRecord === true, 'Cold Lambda B recorded WR');
      assert(
        String(submitRes.headers['cache-control'] || '').includes('no-store'),
        'POST /api/laps/submit sends Cache-Control: no-store'
      );

      const lbRes = await mockFetchApi('/api/leaderboard?circuit=spa_francorchamps', 'GET', undefined, lambdaB);
      assert(
        String(lbRes.headers['cache-control'] || '').includes('no-store'),
        'GET /api/leaderboard sends Cache-Control: no-store'
      );
      assert(
        lbRes.data?.storageBackend === 'memory',
        `GET /api/leaderboard exposes storageBackend (got ${lbRes.data?.storageBackend})`
      );
    } finally {
      if (prevSecret !== undefined) process.env.SESSION_SECRET = prevSecret;
    }
  }

  // 2. Multi-class World Records per driver on same circuit
  console.log('\n--- 2. Multi-Class World Records Per Driver ---');
  {
    const db = new DriverDatabase({ enablePersistence: false });
    const reg = db.register({
      driverTag: 'MULTI_CLASS',
      displayName: 'Multi Class Driver',
      email: 'multiclass@example.com',
      password: 'Password123!',
    });
    const f1Res = db.submitLap({
      sessionToken: reg.sessionToken,
      driverTag: 'MULTI_CLASS',
      circuitId: 'spa_francorchamps',
      vehicleId: 'redbull_rb22',
      vehicleClass: 'Formula 1',
      weather: 'clear',
      inputCategory: 'keyboard',
      totalLapTimeMs: 105_000,
      sectorSplitsMs: makeSplits('spa_francorchamps', 105_000),
      topSpeedKmh: 398, // Verify raised 415 km/h envelope accepts 2026 F1 straight-mode speed
      isLapValid: true,
    });
    assert(f1Res.accepted && f1Res.newWorldRecord && f1Res.overallWorldRecord === true, 'F1 lap accepted at 398 km/h as overall WR');

    const gt3Res = db.submitLap({
      sessionToken: reg.sessionToken,
      driverTag: 'MULTI_CLASS',
      circuitId: 'spa_francorchamps',
      vehicleId: 'porsche_911_rsr_19_992',
      vehicleClass: 'GTE',
      weather: 'clear',
      inputCategory: 'keyboard',
      totalLapTimeMs: 135_000,
      sectorSplitsMs: makeSplits('spa_francorchamps', 135_000),
      topSpeedKmh: 280,
      isLapValid: true,
    });
    assert(
      gt3Res.accepted && gt3Res.classWorldRecord === true && gt3Res.overallWorldRecord === false,
      'Slower GT3 lap by same driver STILL recorded as GT3 class World Record'
    );

    const allBoard = db.queryLeaderboard({ circuitId: 'spa_francorchamps' });
    assert(allBoard.total === 2, `Both F1 and GT3 entries coexist on Spa board (got ${allBoard.total})`);
    const gt3Board = db.queryLeaderboard({ circuitId: 'spa_francorchamps', vehicleClass: 'GTE' });
    const f1Board = db.queryLeaderboard({ circuitId: 'spa_francorchamps', vehicleClass: 'Formula 1' });
    assert(gt3Board.entries.length === 1 && gt3Board.entries[0].rank === 1 && gt3Board.entries[0].lapTimeMs === 135_000, 'GT3 filter shows GT3 WR at Rank #1');
    assert(f1Board.entries.length === 1 && f1Board.entries[0].rank === 1 && f1Board.entries[0].lapTimeMs === 105_000, 'F1 filter shows F1 WR at Rank #1');
  }

  // 3. Concurrent multiplayer WR finishes (lost-update prevention)
  console.log('\n--- 3. Concurrent Finish Race Prevention ---');
  {
    const mem = createMemoryCache();
    // Simulate interleaved read-before-write between two lambdas by delaying reads cleanly via a barrier
    const storeA = new SharedLeaderboardStore(mem.cache);
    const storeB = new SharedLeaderboardStore(mem.cache);
    const mkEntry = (tag: string, ms: number) => ({
      rank: 1,
      id: `${tag}_spa_francorchamps_gte`,
      driverTag: tag,
      displayName: tag,
      countryCode: 'BE',
      avatarColor: '#38bdf8',
      circuitId: 'spa_francorchamps',
      vehicleId: 'porsche_911_rsr_19_992',
      vehicleName: 'Porsche 911 RSR-19 (992)',
      vehicleClass: 'GTE',
      weather: 'clear',
      inputCategory: 'keyboard' as const,
      lapTimeMs: ms,
      lapTimeFormatted: '2:15.000',
      deltaToLeaderMs: 0,
      sectorSplitsMs: makeSplits('spa_francorchamps', ms),
      topSpeedKmh: 280,
      timestamp: Date.now(),
      hasGhostTrajectory: false,
    });
    const [resA, resB] = await Promise.all([
      storeA.saveEntry('spa_francorchamps', mkEntry('FRIEND_A', 135_000), undefined, true),
      storeB.saveEntry('spa_francorchamps', mkEntry('FRIEND_B', 134_500), undefined, true),
    ]);
    const finalBoard = await storeA.loadEntries('spa_francorchamps');
    const tags = new Set(finalBoard.map((e) => e.driverTag));
    assert(
      resA.length >= 1 && resB.length >= 1 && tags.has('FRIEND_A') && tags.has('FRIEND_B'),
      `Both simultaneous finishers survived on board: [${Array.from(tags).join(', ')}]`
    );
  }

  // 4. Shared store failure honesty
  console.log('\n--- 4. Shared Store Failure Honesty ---');
  {
    const failing = createMemoryCache({ failSet: true });
    const failingStore = new SharedLeaderboardStore(failing.cache);
    const status = await saveSharedLeaderboardEntryWithStatus(
      'spa_francorchamps',
      {
        rank: 1,
        id: 'u1_spa_francorchamps_gte',
        driverTag: 'QUOTA_TEST',
        displayName: 'Quota Test',
        countryCode: 'US',
        avatarColor: '#fff',
        circuitId: 'spa_francorchamps',
        vehicleId: 'porsche_911_rsr_19_992',
        vehicleName: 'Porsche 911 RSR-19 (992)',
        vehicleClass: 'GTE',
        weather: 'clear',
        inputCategory: 'keyboard',
        lapTimeMs: 136_000,
        lapTimeFormatted: '2:16.000',
        deltaToLeaderMs: 0,
        sectorSplitsMs: makeSplits('spa_francorchamps', 136_000),
        topSpeedKmh: 278,
        timestamp: Date.now(),
        hasGhostTrajectory: false,
      },
      undefined,
      true,
      failingStore
    );
    assert(status.persisted === false, 'Reports persisted=false when Runtime Cache throws quota error');
  }

  // 5. Upstash / Vercel KV REST adapter
  console.log('\n--- 5. Upstash REST Permanent Storage Adapter ---');
  {
    const redisStore = new Map<string, string>();
    const mockFetch = (async (_url: string, init?: RequestInit) => {
      const cmd = JSON.parse(String(init?.body || '[]')) as string[];
      if (cmd[0] === 'GET') {
        return { ok: true, json: async () => ({ result: redisStore.get(cmd[1]) ?? null }) };
      }
      if (cmd[0] === 'SET') {
        redisStore.set(cmd[1], cmd[2]);
        assert(cmd.length === 3, 'Upstash SET omits TTL so world records persist permanently');
        return { ok: true, json: async () => ({ result: 'OK' }) };
      }
      if (cmd[0] === 'DEL') {
        redisStore.delete(cmd[1]);
        return { ok: true, json: async () => ({ result: 1 }) };
      }
      return { ok: false, status: 400, json: async () => ({ error: 'Unknown cmd' }) };
    }) as unknown as typeof fetch;

    const upstashCache = createUpstashRestCache(
      { url: 'https://example.upstash.io', token: 'test-token' },
      mockFetch
    );
    const upstashStore = new SharedLeaderboardStore(upstashCache, 'upstash');
    const saved = await saveSharedLeaderboardEntryWithStatus(
      'spa_francorchamps',
      {
        rank: 1,
        id: 'up_spa_francorchamps_gte',
        driverTag: 'PERMA_WR',
        displayName: 'Perma WR',
        countryCode: 'DE',
        avatarColor: '#10b981',
        circuitId: 'spa_francorchamps',
        vehicleId: 'porsche_911_rsr_19_992',
        vehicleName: 'Porsche 911 RSR-19 (992)',
        vehicleClass: 'GTE',
        weather: 'clear',
        inputCategory: 'keyboard',
        lapTimeMs: 133_000,
        lapTimeFormatted: '2:13.000',
        deltaToLeaderMs: 0,
        sectorSplitsMs: makeSplits('spa_francorchamps', 133_000),
        topSpeedKmh: 282,
        timestamp: Date.now(),
        hasGhostTrajectory: false,
      },
      undefined,
      true,
      upstashStore
    );
    assert(saved.persisted && saved.backend === 'upstash', 'Upstash backend saved entry with persisted=true');
    const loaded = await upstashStore.loadEntries('spa_francorchamps');
    assert(loaded.length === 1 && loaded[0].driverTag === 'PERMA_WR', 'Upstash backend read back entry accurately');

    const setupKeys: string[] = [];
    const setupFetch = (async (_url: string, init?: RequestInit) => {
      const cmd = JSON.parse(String(init?.body || '[]')) as string[];
      if (cmd[0] === 'SET') {
        setupKeys.push(cmd[1]);
        return { ok: true, json: async () => ({ result: 'OK' }) };
      }
      return { ok: true, json: async () => ({ result: null }) };
    }) as unknown as typeof fetch;
    const setupCache = createUpstashRestCache(
      { url: 'https://example.upstash.io', token: 'test-token' },
      setupFetch,
      'fow:setup:'
    );
    await setupCache.set('setups:usr_1', [{ id: 's1' }]);
    assert(
      setupKeys.length === 1 && setupKeys[0] === 'fow:setup:setups:usr_1',
      `Upstash custom prefix isolates setup keys (${setupKeys[0]})`
    );
  }

  // 6. Signal cache write reduction on repeated empty polls
  console.log('\n--- 6. Signal Room Cache Write Reduction ---');
  {
    const mem = createMemoryCache();
    const signalStore = new SharedSignalRoomStore(mem.cache);
    await signalStore.join('7711', 'HOST_1', 'HOST', true, {
      circuit: 'spa_francorchamps',
      lapCount: 5,
      isPublic: false,
    });
    mem.resetStats();
    for (let i = 0; i < 20; i++) {
      await signalStore.poll('7711', 'HOST_1');
    }
    const { setCount } = mem.stats();
    assert(setCount <= 2, `20 empty private-room polls triggered only ${setCount} Runtime Cache writes (<= 2)`);
  }

  // 7. Abandoned room auto-unlock & host rejoin roomConfig preservation
  console.log('\n--- 7. Abandoned Room Unlock & Host Rejoin Config Preservation ---');
  {
    const mem = createMemoryCache();
    const signalStore = new SharedSignalRoomStore(mem.cache);
    const join1 = await signalStore.join('8822', 'HOST_X', 'HOST', true, {
      circuit: 'spa_francorchamps',
      lapCount: 7,
      collisionEnabled: true,
      maxDrivers: 8,
    });
    assert(join1.success && join1.circuit === 'spa_francorchamps' && join1.lapCount === 7, 'Initial host join applied Spa + 7 laps');
    await signalStore.send('8822', 'HOST_X', undefined, 'race_start_launch', {
      config: { circuit: 'spa_francorchamps', lapCount: 7 },
    });

    // Simulate host crash / expiry beyond 65s
    const peerEntry = mem.map.get('peer:8822:HOST_X') as any;
    if (peerEntry) {
      peerEntry.lastSeen = Date.now() - 70_000;
      mem.map.set('peer:8822:HOST_X', peerEntry);
    }

    const unlockedJoin = await signalStore.join('8822', 'NEW_HOST', 'FRESH', true, {
      circuit: 'monza',
      lapCount: 4,
    });
    assert(
      unlockedJoin.success && unlockedJoin.sessionStage === 'lobby' && unlockedJoin.circuit === 'monza' && unlockedJoin.lapCount === 4,
      'Expired locked room auto-unlocked to lobby and accepted new host roomConfig'
    );

    // Also verify DriverDatabase API route forwards roomConfig on join
    const db = new DriverDatabase({ enablePersistence: false });
    const apiJoin = await mockFetchApi(
      '/api/signal/join',
      'POST',
      {
        roomCode: '9911',
        peerId: 'HOST_API',
        driverTag: 'API_HOST',
        isHost: true,
        circuit: 'spa_francorchamps',
        lapCount: 6,
        collisionEnabled: true,
        maxDrivers: 6,
      },
      db
    );
    assert(
      apiJoin.status === 200 && apiJoin.data.circuit === 'spa_francorchamps' && apiJoin.data.lapCount === 6,
      'POST /api/signal/join preserves host roomConfig instead of resetting to Nordschleife'
    );
  }

  // 8. WebRTC resilience: NaN pose guard, removePeer grid-sync unblock, P2P control routing
  console.log('\n--- 8. WebRTC Pose Guard, Grid-Sync Unblock & P2P Control Routing ---');
  {
    const g = globalThis as any;
    const origFetch = g.fetch;
    const origRtcPc = g.RTCPeerConnection;
    let httpSendCalls = 0;
    g.RTCPeerConnection = class MockPc {
      public connectionState = 'connected';
      public iceConnectionState = 'connected';
      public remoteDescription: any = { type: 'answer', sdp: 'v=0' };
      public onicecandidate: any = null;
      public ondatachannel: any = null;
      public onconnectionstatechange: any = null;
      public oniceconnectionstatechange: any = null;
      public close() {}
    };
    g.fetch = async (url: string) => {
      if (String(url).includes('/api/signal/send')) httpSendCalls++;
      return { ok: true, json: async () => ({ success: true, deliveredTo: 1 }) };
    };
    try {
      const lobby = new WebRTCMultiplayerLobby(new THREE.Scene());
      lobby.setIsHost(true);
      const sentDcMessages: string[] = [];
      const mockDc = {
        readyState: 'open',
        binaryType: 'arraybuffer',
        send: (data: any) => {
          if (typeof data === 'string') sentDcMessages.push(data);
        },
        close: () => {},
      } as unknown as RTCDataChannel;
      const mockPc = {
        connectionState: 'connected',
        iceConnectionState: 'connected',
        remoteDescription: { type: 'answer', sdp: 'v=0' },
        close: () => {},
      } as unknown as RTCPeerConnection;

      const peer = (lobby as any).createPeerSession('PEER_DC_1', false);
      peer.pc = mockPc;
      peer.dc = mockDc;
      peer.dcOpenedAtMs = performance.now();
      peer.lastPacketReceivedMs = performance.now();

      // P2P control message should go over DataChannel with zero HTTP calls
      httpSendCalls = 0;
      await lobby.sendSignalBrokerMessage('peer_ready_sync', { isReady: true, isHost: true });
      await lobby.sendSignalBrokerMessage('wr_announced', {
        driverTag: 'HOST',
        circuitId: 'spa_francorchamps',
        vehicleClass: 'GTE',
        lapTimeMs: 134_000,
      });
      assert(httpSendCalls === 0, 'Peer-only control messages routed over open DataChannel with 0 HTTP writes');
      assert(sentDcMessages.some((m) => m.includes('wr_announced')), 'DataChannel carried wr_announced control frame');

      // Valid pose followed by NaN pose must preserve valid pose
      (lobby as any).applyIncomingPeerPose(
        peer,
        {
          pos: [10, 2, 30],
          quat: [0, 0, 0, 1],
          vel: [20, 0, 0],
          speedKmh: 72,
          steerAngleRad: 0.05,
          wheelSpinRad: 12,
          version: 3,
        },
        'p2p'
      );
      (lobby as any).applyIncomingPeerPose(
        peer,
        {
          pos: [NaN, 2, Infinity],
          quat: [0, NaN, 0, 1],
          vel: [0, 0, 0],
          speedKmh: NaN,
          steerAngleRad: 0,
          wheelSpinRad: 0,
          version: 3,
        },
        'p2p'
      );
      assert(
        peer.targetPos.x === 10 && peer.targetPos.z === 30 && Number.isFinite(peer.speedKmh),
        'Corrupted NaN/Infinity pose frame safely rejected without poisoning remote car'
      );

      // removePeer during grid load must immediately unblock race lights
      let lightsReleased = false;
      lobby.onRaceLightsSync = () => {
        lightsReleased = true;
      };
      (lobby as any).prepareGridSync([lobby.getLocalPeerId(), 'PEER_DC_1']);
      lobby.notifyLocalGridLoaded();
      assert(!lightsReleased, 'Race lights wait while PEER_DC_1 is still loading');
      lobby.removePeer('PEER_DC_1');
      assert(lightsReleased, 'removePeer() immediately unblocked synchronized race lights start');
    } finally {
      g.fetch = origFetch;
      g.RTCPeerConnection = origRtcPc;
    }
  }

  console.log('\n==========================================================');
  console.log('✅ ALL MULTIPLAYER & WR RELIABILITY REGRESSION TESTS PASSED');
  console.log('==========================================================\n');
}

runTests().catch((err) => {
  console.error('\n❌ Multiplayer reliability test failed:', err);
  process.exit(1);
});
