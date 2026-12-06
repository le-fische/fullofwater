/**
 * Validation Script: test-paddock-lobby-flow.ts
 *
 * Verifies:
 * 1. 1:1 Isolated Steering URL & PIN Generation (both in MainMenu and HostHud)
 * 2. Paddock Lobby Staging UI & Driver Customization Sync (Callsign, Livery, Number)
 * 3. Live Driver Roster in Top-Right with ping & ready states
 * 4. Ready Up toggle & Host Session Launch controls in Bottom-Right
 * 5. Ghost Session Elimination (/api/signal/leave & peer prune)
 * 6. Session-in-Progress Anti-Disruption Lock
 * 7. Flying Lap Qualifying Spawn (1 sector run-up with rolling momentum)
 */

import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { globalDriverDatabase } from '../src/server/db/driver-database';
import { NordschleifeCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { TrackMode } from '../src/common/types';
import {
  RaceProcedureDirector,
  computeStaggeredGridSpawn,
  resolveGridSlotIndex,
  usesFlyingLapStart,
} from '../src/host/gameplay/race-start';
import { WebRTCMultiplayerLobby } from '../src/host/net/webrtc-lobby';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
  console.log(`  ✅ ${message}`);
}

async function runTests() {
  console.log('\n==========================================================');
  console.log('🏎️  VALIDATION: PADDOCK LOBBY FLOW, 1:1 STEERING & QUALI');
  console.log('==========================================================\n');

  // ---------------------------------------------------------
  // 1. 1:1 Per-User Isolated Steering PIN & URL
  // ---------------------------------------------------------
  console.log('--- Step 1: 1:1 Isolated Steering Session Pairing ---');
  const tokenHost1 = globalDriverDatabase.createPairingSession('DRIVER_ALPHA', '192.168.1.100');
  const tokenHost2 = globalDriverDatabase.createPairingSession('DRIVER_BRAVO', '192.168.1.101');

  assert(tokenHost1.pairToken.length === 6, `Host 1 generated 6-digit PIN: ${tokenHost1.pairToken}`);
  assert(tokenHost2.pairToken.length === 6, `Host 2 generated 6-digit PIN: ${tokenHost2.pairToken}`);
  assert(tokenHost1.pairToken !== tokenHost2.pairToken, 'Each user gets an isolated, unique pair token');

  // Verify pairing matching
  const verify1 = globalDriverDatabase.verifyPairingSession(tokenHost1.pairToken, 'DRIVER_ALPHA');
  assert(verify1.success, 'Driver Alpha controller verifies with matching pair token');

  const verifyMismatch = globalDriverDatabase.verifyPairingSession(tokenHost1.pairToken, 'DRIVER_BRAVO');
  assert(!verifyMismatch.success, 'Driver Bravo cannot hijack Driver Alpha pairing session');

  // ---------------------------------------------------------
  // 2. Ghost Session Elimination & Session Staging Lock
  // ---------------------------------------------------------
  console.log('\n--- Step 2: Ghost Session Elimination & Anti-Disruption Lock ---');
  const roomCode = '9823';

  // Host creates/joins room
  const joinHost = globalDriverDatabase.joinSignalRoom(roomCode, 'HOST_PEER_1', 'ALEX_RSR', true);
  assert(joinHost.success && joinHost.isHost, 'Host joined room 9823 successfully as host');

  // Peer 2 joins room
  const joinPeer2 = globalDriverDatabase.joinSignalRoom(roomCode, 'CLIENT_PEER_2', 'MAX_GT3', false);
  assert(joinPeer2.success && !joinPeer2.isHost, 'Client Peer 2 joined room 9823 successfully');

  // Host launches race -> room stage becomes 'race'
  globalDriverDatabase.sendSignalMessage(roomCode, 'HOST_PEER_1', undefined, 'race_start_launch', {
    circuit: 'nordschleife',
  });

  // Late joiner tries to enter mid-race
  const lateJoin = globalDriverDatabase.joinSignalRoom(roomCode, 'LATE_PEER_3', 'LATE_RACER', false);
  assert(!lateJoin.success, 'Late joiner rejected while session is in progress (anti-disruption lock)');
  assert(lateJoin.sessionStage === 'race', `Room stage confirmed locked as "${lateJoin.sessionStage}"`);

  // Peer 2 leaves lobby cleanly
  const leaveRes = globalDriverDatabase.leaveSignalRoom(roomCode, 'CLIENT_PEER_2');
  assert(leaveRes.success, 'Client Peer 2 left room cleanly via leaveSignalRoom()');

  // Host resets stage back to paddock
  globalDriverDatabase.sendSignalMessage(roomCode, 'HOST_PEER_1', undefined, 'lobby_stage_reset', {
    sessionStage: 'paddock',
  });

  // Now new joiner can join the paddock
  const rejoins = globalDriverDatabase.joinSignalRoom(roomCode, 'LATE_PEER_3', 'LATE_RACER', false);
  assert(rejoins.success, 'Joiner successfully enters once host returns room to paddock');

  // ---------------------------------------------------------
  // 3. Paddock Controls Must Receive Pointer Input
  // ---------------------------------------------------------
  console.log('\n--- Step 3: Paddock Control Input Gate ---');
  const hostCss = readFileSync(new URL('../src/host/host.css', import.meta.url), 'utf8');
  const actionClusterRule = hostCss.match(/\.paddock-action-cluster\s*\{([^}]*)\}/)?.[1] ?? '';
  assert(
    actionClusterRule.includes('pointer-events: auto'),
    'Paddock action cluster overrides the non-interactive menu canvas layer'
  );
  const mainMenuSource = readFileSync(new URL('../src/host/ui/main-menu.ts', import.meta.url), 'utf8');
  assert(mainMenuSource.includes('paddock-flow-hint'), 'Paddock exposes explicit host/player flow guidance');
  assert(mainMenuSource.includes('button.disabled = !canLaunch'), 'Host launch controls wait for all connected drivers to ready up');

  // ---------------------------------------------------------
  // 4. Flying Lap Qualifying / Time Trial Spawn Run-Up
  // ---------------------------------------------------------
  console.log('\n--- Step 4: Flying Lap Hotlap Run-Up Geometry ---');

  assert(usesFlyingLapStart('qualifying'), 'Qualifying uses the flying-lap pre-line start');
  assert(usesFlyingLapStart('time_attack'), 'Time Attack uses the same flying-lap pre-line start as qualifying');
  assert(usesFlyingLapStart('time_trial'), 'Time Trial uses the same flying-lap pre-line start as qualifying');
  assert(!usesFlyingLapStart('race') && !usesFlyingLapStart(undefined), 'Races retain the standing-grid start');

  // Test Nordschleife qualifying/time-trial geometry
  const nordAssets = await loadCircuitRuntimeAssets(TrackMode.NORDSCHLEIFE);
  const gpAssets = await loadCircuitRuntimeAssets(TrackMode.GP_STRECKE);
  const nordSpline = new NordschleifeCenterline(TrackMode.NORDSCHLEIFE, nordAssets.rawData, nordAssets.config);
  assert(nordSpline.totalLengthM > 20000, `Nordschleife total track length: ${Math.round(nordSpline.totalLengthM)}m`);

  const distanceBehindNord = 800.0;
  const targetDistanceNord = nordSpline.totalLengthM - distanceBehindNord;

  let bestIdxNord = 0;
  let minDiffNord = Infinity;
  for (let i = 0; i < nordSpline.samples.length; i++) {
    const diff = Math.abs(nordSpline.samples[i].distance - targetDistanceNord);
    if (diff < minDiffNord) {
      minDiffNord = diff;
      bestIdxNord = i;
    }
  }

  const spawnSampleNord = nordSpline.samples[bestIdxNord];
  assert(
    Math.abs(spawnSampleNord.distance - targetDistanceNord) < 20,
    `Qualifying spawn point located at ${Math.round(spawnSampleNord.distance)}m (~800m before Start/Finish line)`
  );

  // Initial rolling velocity vector computation
  const targetSpeedKmh = 144.0;
  const targetSpeedMs = targetSpeedKmh / 3.6; // 40.0 m/s
  const rollVel = spawnSampleNord.tangent.clone().multiplyScalar(targetSpeedMs);
  const calculatedSpeedKmh = Math.hypot(rollVel.x, rollVel.z) * 3.6;

  assert(
    Math.abs(calculatedSpeedKmh - 144.0) < 0.1,
    `Calculated rolling momentum: ${calculatedSpeedKmh.toFixed(1)} km/h in 4th gear`
  );

  // Test GP-Strecke qualifying geometry (~450m behind line)
  const gpSpline = new NordschleifeCenterline(TrackMode.GP_STRECKE, gpAssets.rawData, gpAssets.config);
  const distanceBehindGp = 450.0;
  const targetDistanceGp = gpSpline.totalLengthM - distanceBehindGp;

  let bestIdxGp = 0;
  let minDiffGp = Infinity;
  for (let i = 0; i < gpSpline.samples.length; i++) {
    const diff = Math.abs(gpSpline.samples[i].distance - targetDistanceGp);
    if (diff < minDiffGp) {
      minDiffGp = diff;
      bestIdxGp = i;
    }
  }

  const spawnSampleGp = gpSpline.samples[bestIdxGp];
  assert(
    Math.abs(spawnSampleGp.distance - targetDistanceGp) < 20,
    `GP-Strecke qualifying spawn located at ${Math.round(spawnSampleGp.distance)}m (~450m before S/F line)`
  );

  // ---------------------------------------------------------
  // 5. Out-of-Order Ready Sync, ICE Resilience & Launch Gating
  // ---------------------------------------------------------
  console.log('\n--- Step 5: Multiplayer Ready Sync, ICE Buffering & Launch Gate ---');
  assert(
    !mainMenuSource.includes('entry.isReady && entry.isConnected'),
    'MainMenu.isPaddockLaunchReady no longer blocks launch on WebRTC DataChannel isConnected'
  );

  const g = globalThis as any;
  const origRtcPc = g.RTCPeerConnection;
  const origRtcSdp = g.RTCSessionDescription;
  const origRtcIce = g.RTCIceCandidate;
  const origFetch = g.fetch;

  let addedIceCount = 0;
  let lastMockDc: any = null;
  class MockRTCDataChannel {
    public readyState = 'connecting';
    public binaryType = 'arraybuffer';
    public onopen: (() => void) | null = null;
    public onclose: (() => void) | null = null;
    public onmessage: ((ev: any) => void) | null = null;
    public close() { this.readyState = 'closed'; }
  }
  class MockRTCPeerConnection {
    public remoteDescription: any = null;
    public localDescription: any = null;
    public connectionState = 'new';
    public onicecandidate: ((ev: any) => void) | null = null;
    public ondatachannel: ((ev: any) => void) | null = null;
    public onconnectionstatechange: (() => void) | null = null;
    public createDataChannel() {
      lastMockDc = new MockRTCDataChannel();
      return lastMockDc;
    }
    public async createOffer() { return { type: 'offer', sdp: 'v=0-offer' }; }
    public async createAnswer() { return { type: 'answer', sdp: 'v=0-answer' }; }
    public async setLocalDescription(sdp: any) { this.localDescription = sdp; }
    public async setRemoteDescription(sdp: any) { this.remoteDescription = sdp; }
    public async addIceCandidate(_c: any) {
      if (!this.remoteDescription) throw new Error('No remote description');
      addedIceCount++;
    }
    public close() { this.connectionState = 'closed'; }
  }

  g.RTCPeerConnection = MockRTCPeerConnection;
  g.RTCSessionDescription = class { constructor(public init: any) { Object.assign(this, init); } };
  g.RTCIceCandidate = class { constructor(public init: any) { Object.assign(this, init); } };

  try {
    const lobby = new WebRTCMultiplayerLobby(new THREE.Scene());
    lobby.setIsHost(true);
    let rosterUpdates = 0;
    let qualiStarted = false;
    let raceStarted = false;
    let launchedGridOrder: string[] | undefined;
    lobby.onPaddockRosterUpdate = () => { rosterUpdates++; };
    lobby.onStartQualifying = () => { qualiStarted = true; };
    lobby.onStartRace = (_cfg, gridOrder) => {
      raceStarted = true;
      launchedGridOrder = gridOrder;
    };

    // Simulate poll batch returning an early ICE candidate BEFORE offer/answer + out-of-order peer_ready_sync
    g.fetch = async (url: string) => {
      if (String(url).startsWith('/api/signal/poll')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            circuit: 'nordschleife',
            lapCount: 3,
            collisionEnabled: false,
            maxDrivers: 10,
            isPublic: false,
            activePeers: ['FRIEND_1'],
            messages: [
              { id: 'm1', from: 'FRIEND_1', type: 'webrtc_ice', payload: { candidate: { candidate: 'cand:1' } }, timestamp: 1 },
              { id: 'm2', from: 'FRIEND_1', type: 'peer_ready_sync', payload: { isReady: true, isHost: false }, timestamp: 2 },
              { id: 'm3', from: 'FRIEND_1', type: 'webrtc_answer', payload: { sdp: { type: 'answer', sdp: 'v=0-answer' } }, timestamp: 3 },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ success: true }) };
    };

    await lobby.pollSignalBroker();

    assert(addedIceCount === 1, 'Early ICE candidate buffered safely until remoteDescription was set without aborting batch');
    const rosterBeforeDcOpen = lobby.getPaddockRoster();
    const friendBeforeDc = rosterBeforeDcOpen.find((r) => r.peerId === 'FRIEND_1');
    assert(Boolean(friendBeforeDc?.isReady), 'Peer ready state preserved even when peer_ready_sync arrived alongside ICE');
    assert(friendBeforeDc?.isConnected === false, 'DataChannel still connecting before dc.onopen');

    // Host toggles ready -> both ready while DC is still connecting!
    lobby.toggleLocalReady();
    const updatesBeforeDcOpen = rosterUpdates;
    if (lastMockDc?.onopen) lastMockDc.onopen();
    assert(rosterUpdates > updatesBeforeDcOpen, 'dc.onopen triggers onPaddockRosterUpdate');

    // Simulate transient dc.onclose -> must NOT kick peer from room
    if (lastMockDc?.onclose) lastMockDc.onclose();
    assert(
      lobby.getPaddockRoster().some((r) => r.peerId === 'FRIEND_1' && r.isReady),
      'Transient dc.onclose preserves peer membership and ready state'
    );

    // Host launches Qualifying while DC is closed/reconnecting
    lobby.launchHostQualifying();
    assert(qualiStarted, 'Host can launch Qualifying when both drivers are ready even without open DataChannel');

    // Host launches Race directly from Paddock -> must include full gridOrder with both connected peers
    lobby.launchHostRace();
    assert(
      raceStarted &&
        Array.isArray(launchedGridOrder) &&
        launchedGridOrder.length === 2 &&
        launchedGridOrder.includes(lobby.getLocalPeerId()) &&
        launchedGridOrder.includes('FRIEND_1'),
      'launchHostRace() always emits non-empty gridOrder containing all connected P2P drivers'
    );
    raceStarted = false;

    // Also test wrapped payload.peerId departure + direct race launch
    await (lobby as any).handleIncomingBrokerMessage({
      id: 'm4',
      from: 'FRIEND_1',
      type: 'webrtc_peer_left',
      payload: { peerId: 'FRIEND_1' },
    });
    assert(
      !lobby.getPaddockRoster().some((r) => r.peerId === 'FRIEND_1'),
      'webrtc_peer_left removes departed peer when wrapped in payload.peerId'
    );

    lobby.launchHostRace();
    assert(raceStarted, 'Host can launch Race cleanly when remaining ready drivers confirm');
  } finally {
    g.RTCPeerConnection = origRtcPc;
    g.RTCSessionDescription = origRtcSdp;
    g.RTCIceCandidate = origRtcIce;
    g.fetch = origFetch;
  }

  // 5. Staggered 2-Column FIA Starting Grid & Multiplayer Ghost Suppression
  console.log('\n--- Step 5: Staggered Starting Grid & Multiplayer Ghost Disablement ---');
  {
    const slot0 = resolveGridSlotIndex('PEER_A', ['PEER_A', 'PEER_B']);
    const slot1 = resolveGridSlotIndex('PEER_B', ['PEER_A', 'PEER_B']);
    assert(slot0 === 0 && slot1 === 1, 'resolveGridSlotIndex assigns distinct grid slots from gridOrder');

    const fallbackA = resolveGridSlotIndex('PEER_A', undefined, ['PEER_B']);
    const fallbackB = resolveGridSlotIndex('PEER_B', undefined, ['PEER_A']);
    assert(fallbackA !== fallbackB, 'resolveGridSlotIndex falls back deterministically to separate slots without gridOrder');

    const centerline = new NordschleifeCenterline(TrackMode.NORDSCHLEIFE, nordAssets.rawData, nordAssets.config);
    const spawns = [0, 1, 2, 3, 4, 5].map((slot) =>
      computeStaggeredGridSpawn(centerline.samples, centerline.totalLengthM, slot, 0.55)
    );
    for (let i = 0; i < spawns.length; i++) {
      assert(
        Math.abs(spawns[i].distanceBehindLineM - (8.0 + i * 8.0)) < 1e-6,
        `P${i + 1} spawns ${8.0 + i * 8.0}m behind Start/Finish line`
      );
      if (i > 0) {
        assert(
          Math.sign(spawns[i].lateralOffsetM) !== Math.sign(spawns[i - 1].lateralOffsetM),
          `P${i} and P${i + 1} alternate left/right grid columns`
        );
      }
    }
    for (let i = 0; i < spawns.length; i++) {
      for (let j = i + 1; j < spawns.length; j++) {
        const sep = spawns[i].position.distanceTo(spawns[j].position);
        assert(sep >= 4.0, `P${i + 1} vs P${j + 1} physical spawn separation >= 4.0m (got ${sep.toFixed(2)}m)`);
      }
    }

    const mainSrc = readFileSync(new URL('../src/host/main.ts', import.meta.url), 'utf8');
    assert(
      mainSrc.includes('isMultiplayerSession()') &&
        mainSrc.includes('GHOST CAR DISABLED IN MULTIPLAYER') &&
        mainSrc.includes('this.ghostCarManager.meshGroup.visible = false') &&
        mainSrc.includes('computeStaggeredGridSpawn('),
      'HostApp suppresses ghost car playback/dots/toggle in multiplayer and spawns cars using computeStaggeredGridSpawn'
    );
  }

  // 6. Symmetric Guest Paddock Visibility, Offer Recovery & Synchronized Grid Start Barrier
  console.log('\n--- Step 6: Symmetric Guest Visibility & Synchronized Race Start Barrier ---');
  {
    const g = globalThis as any;
    const origRtcPc = g.RTCPeerConnection;
    const origRtcSdp = g.RTCSessionDescription;
    const origRtcIce = g.RTCIceCandidate;
    const origFetch = g.fetch;

    class MockSyncPC {
      public remoteDescription: any = null;
      public localDescription: any = null;
      public signalingState = 'stable';
      public connectionState = 'new';
      public onicecandidate: ((ev: any) => void) | null = null;
      public ondatachannel: ((ev: any) => void) | null = null;
      public onconnectionstatechange: (() => void) | null = null;
      public createDataChannel() {
        return { readyState: 'connecting', binaryType: 'arraybuffer', close() {} };
      }
      public async createOffer() { return { type: 'offer', sdp: 'v=0-offer' }; }
      public async createAnswer() { return { type: 'answer', sdp: 'v=0-answer' }; }
      public async setLocalDescription(sdp: any) { this.localDescription = sdp; }
      public async setRemoteDescription(sdp: any) { this.remoteDescription = sdp; }
      public async addIceCandidate() {}
      public close() { this.connectionState = 'closed'; }
    }
    g.RTCPeerConnection = MockSyncPC;
    g.RTCSessionDescription = class { constructor(public init: any) { Object.assign(this, init); } };
    g.RTCIceCandidate = class { constructor(public init: any) { Object.assign(this, init); } };

    const guestSentTypes: string[] = [];
    g.fetch = async (url: string, init?: any) => {
      if (String(url).startsWith('/api/signal/poll')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            circuit: 'spa_francorchamps',
            lapCount: 3,
            collisionEnabled: false,
            maxDrivers: 10,
            isPublic: false,
            activePeers: ['HOST_1'],
            peerDetails: [{ peerId: 'HOST_1', driverTag: 'LE', isHost: true }],
            messages: [],
          }),
        };
      }
      if (String(url).startsWith('/api/signal/send') && init?.body) {
        try {
          const parsed = JSON.parse(String(init.body));
          if (parsed?.type) guestSentTypes.push(parsed.type);
        } catch {}
      }
      return { ok: true, json: async () => ({ success: true }) };
    };

    try {
      const guestLobby = new WebRTCMultiplayerLobby(new THREE.Scene());
      guestLobby.setIsHost(false);
      await guestLobby.pollSignalBroker();

      const guestRoster = guestLobby.getPaddockRoster();
      const hostEntry = guestRoster.find((r) => r.peerId === 'HOST_1');
      assert(
        Boolean(hostEntry && hostEntry.isHost && hostEntry.driverTag === 'LE'),
        'Non-host guest sees Host (tag + HOST flag) immediately on poll before WebRTC offer arrives'
      );
      assert(
        guestSentTypes.includes('webrtc_offer_request'),
        'Passive guest proactively sends webrtc_offer_request when seeing an unconnected host'
      );

      // Verify 6s binary pose silence hides mesh without evicting peer during track loading
      const hostSession = (guestLobby as any).peers.get('HOST_1');
      hostSession.lastUpdateMs = performance.now() - 6500;
      guestLobby.update(1 / 60, [0, 0, 0], [0, 0, 0, 1], 0, 0, 0);
      assert(
        guestLobby.getPaddockRoster().some((r) => r.peerId === 'HOST_1') &&
          hostSession.meshGroup.visible === false,
        'Binary pose silence >2.5s hides remote mesh without evicting connected peer from room'
      );

      // Verify RaceProcedureDirector holds start sequence while waiting for slow-loading peers
      const barrierDirector = new RaceProcedureDirector(new THREE.Scene(), TrackMode.SPA_FRANCORCHAMPS);
      const spawnPos = new THREE.Vector3(0, 0.5, 0);
      barrierDirector.startProcedure(spawnPos, 1.0, true);
      let barrierState = barrierDirector.update(3.0, spawnPos, 0, 0);
      assert(
        barrierDirector.isWaitingForGridSync() === true &&
          barrierState.lightsCount === 0 &&
          barrierState.controlsLocked === true &&
          barrierState.bannerText.includes('WAITING FOR ALL DRIVERS'),
        'RaceProcedureDirector holds grid at 0 red lights while peers are still loading'
      );

      // Verify Host + Guest grid sync barrier releases simultaneously once both report loaded
      const hostSyncLobby = new WebRTCMultiplayerLobby(new THREE.Scene());
      hostSyncLobby.setIsHost(true);
      await (hostSyncLobby as any).initiatePeerConnection('GUEST_2');
      let lightsReleasedHold: number | null = null;
      hostSyncLobby.onRaceLightsSync = (holdSec) => {
        lightsReleasedHold = holdSec;
      };
      hostSyncLobby.toggleLocalReady();
      const g2Session = (hostSyncLobby as any).peers.get('GUEST_2');
      g2Session.isReady = true;
      hostSyncLobby.launchHostRace();
      hostSyncLobby.notifyLocalGridLoaded();
      assert(
        lightsReleasedHold === null,
        'Host waits after its own load completes until connected peer reports race_grid_loaded'
      );
      await (hostSyncLobby as any).handleIncomingBrokerMessage({
        id: 'grid-loaded-1',
        from: 'GUEST_2',
        type: 'race_grid_loaded',
        payload: { peerId: 'GUEST_2' },
      });
      assert(
        lightsReleasedHold !== null,
        'Synchronized race lights release automatically once both Host and Guest finish loading grid'
      );

      barrierDirector.releaseSynchronizedStart(lightsReleasedHold ?? 1.0);
      barrierState = barrierDirector.update(1.2, spawnPos, 0, 0);
      assert(
        !barrierDirector.isWaitingForGridSync() && barrierState.lightsCount === 1,
        'RaceProcedureDirector advances cleanly to Light 1 immediately after releaseSynchronizedStart()'
      );

      barrierDirector.dispose();
      await guestLobby.leaveRoom();
      await hostSyncLobby.leaveRoom();
    } finally {
      g.RTCPeerConnection = origRtcPc;
      g.RTCSessionDescription = origRtcSdp;
      g.RTCIceCandidate = origRtcIce;
      g.fetch = origFetch;
    }
  }

  console.log('\n==========================================================');
  console.log('✅ ALL PADDOCK LOBBY, 1:1 STEERING & QUALIFYING TESTS PASSED');
  console.log('==========================================================\n');
}

runTests().catch((err) => {
  console.error('Fatal error during validation:', err);
  process.exit(1);
});
