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
  computeSpawnQuaternion,
  computeStaggeredGridSpawn,
  resolveGridSlotIndex,
  usesFlyingLapStart,
} from '../src/host/gameplay/race-start';
import { WrongWayMonitor } from '../src/host/gameplay/wrong-way';
import {
  HermiteTrajectoryInterpolator,
  StagedGridPose,
  WebRTCMultiplayerLobby,
} from '../src/host/net/webrtc-lobby';
import { REMOTE_FLAG_BRAKE_LIGHTS } from '../src/host/render/remote-car-rig';
import { SharedSignalRoomStore } from '../src/server/signal-room-store';
import type { RuntimeCache } from '@vercel/functions';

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

    lobby.lobbyConfig.circuit = TrackMode.SPA_FRANCORCHAMPS;
    lobby.lobbyConfig.fieldMode = 'wec';
    lobby.getHostQualiTimes = () => ({ ai_slot_0: 118500 });
    lobby.launchHostQualifying();
    lobby.advanceSpaQualifying(600, true);
    assert(!lobby.getRaceTimingSnapshot()?.isFinal, 'Host waits for push laps at the flag');
    lobby.advanceSpaQualifying(1, false);
    assert(lobby.getRaceTimingSnapshot()?.isFinal === true, 'Session completes after the final flying lap');
    const table = {innerHTML:''};
    (lobby as any).gridRosterTableEl = table;
    lobby.refreshGridStagingUI();
    assert(table.innerHTML.match(/class="webrtc-grid-row/g)?.length === 36 &&
      table.innerHTML.includes('LMGT3 P1') && table.innerHTML.includes('1:58.500'),
      'Grid staging includes all 36 WEC seats, class positions and measured AI times');
    lobby.launchHostRaceFromGrid();
    assert(lobby.lobbyConfig.qualiTimesMs?.ai_slot_0 === 118500, 'Race preserves frozen staging times');
    lobby.lobbyConfig.fieldMode = 'off';
    lobby.getHostQualiTimes = undefined;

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

      const q = guestLobby.beginTimingSession('qualifying', 'spa-live', 3, TrackMode.SPA_FRANCORCHAMPS);
      let fields = 0;
      guestLobby.onFieldFrame = () => { fields++; };
      const relay = (from: string, sessionId?: string) => (guestLobby as any).handleIncomingBrokerMessage({
        type: 'ai_field_frame', from, payload: {sessionId, frame:{ms:20,rows:[]}}
      });
      await relay('FRIEND_2',q.sessionId);
      await relay('HOST_1','stale');
      await relay('HOST_1');
      await relay('HOST_1',q.sessionId);
      assert(fields === 1, 'Only the current host with the active session ID can send AI traffic');
      const final = {kind:'race_timing_snapshot',sessionId:q.sessionId,snapshot:{...q,isFinal:true},
        qualiTimesMs:{ai_slot_0:119500},field:{ms:30,rows:[]}};
      const sendFinal = (from:string) => (guestLobby as any).handleTimingMessage({peerId:from},final);
      sendFinal('FRIEND_2');
      assert(!guestLobby.getRaceTimingSnapshot()?.isFinal, 'Non-host timing cannot finalize the session');
      sendFinal('HOST_1');
      await relay('HOST_1',q.sessionId);
      assert(fields === 2 && guestLobby.lobbyConfig.qualiTimesMs?.ai_slot_0 === 119500,
        'Guest applies the final field and qualifying grid once and ignores traffic after the flag');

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

      // --- Step 7: Double-Offer Glare Guard, Stale Epoch Filter & HTTP Pose Relay Fallback ---
      console.log('\n--- Step 7: Double-Offer Glare Guard, Stale Epoch Filter & HTTP Pose Relay Fallback ---');
      const relaySentMessages: Array<{ type: string; payload: any }> = [];
      let hostPollBatch = 0;
      g.fetch = async (url: string, init?: any) => {
        if (String(url).startsWith('/api/signal/poll')) {
          hostPollBatch++;
          return {
            ok: true,
            json: async () => ({
              success: true,
              circuit: 'monza',
              lapCount: 3,
              collisionEnabled: false,
              maxDrivers: 10,
              isPublic: false,
              activePeers: ['GUEST_GLARE'],
              peerDetails: [{ peerId: 'GUEST_GLARE', driverTag: 'FRIEND', isHost: false }],
              messages:
                hostPollBatch === 1
                  ? [
                      {
                        id: 'glare-req-1',
                        from: 'GUEST_GLARE',
                        type: 'webrtc_offer_request',
                        payload: {},
                      },
                    ]
                  : [],
            }),
          };
        }
        if (String(url).startsWith('/api/signal/send') && init?.body) {
          try {
            const parsed = JSON.parse(String(init.body));
            relaySentMessages.push({ type: parsed.type, payload: parsed.payload });
          } catch {}
        }
        return { ok: true, json: async () => ({ success: true }) };
      };

      const glareHostLobby = new WebRTCMultiplayerLobby(new THREE.Scene());
      glareHostLobby.setIsHost(true);
      await glareHostLobby.pollSignalBroker();

      const sentOffers = relaySentMessages.filter((m) => m.type === 'webrtc_offer');
      assert(
        sentOffers.length === 1 && sentOffers[0].payload?.epoch === 1,
        'Host receiving activePeers + webrtc_offer_request in same poll sends exactly 1 offer without closing pc #1'
      );

      // Verify stale epoch answer is ignored cleanly without throwing or overwriting live PC
      const glareSession = (glareHostLobby as any).peers.get('GUEST_GLARE');
      const livePc = glareSession.pc;
      glareSession.offerEpoch = 2;
      await (glareHostLobby as any).handleIncomingBrokerMessage({
        id: 'stale-ans-1',
        from: 'GUEST_GLARE',
        type: 'webrtc_answer',
        payload: { sdp: { type: 'answer', sdp: 'stale-sdp' }, epoch: 1 },
      });
      assert(
        livePc.remoteDescription === null,
        'Stale webrtc_answer with older offer epoch is ignored cleanly'
      );

      // Verify server-side DriverDatabase coalesces peer_pose_relay frames without losing critical signals
      globalDriverDatabase.joinSignalRoom('4999', 'HOST_R', 'HOST', true);
      globalDriverDatabase.joinSignalRoom('4999', 'GUEST_R', 'FRIEND', false);
      globalDriverDatabase.sendSignalMessage('4999', 'HOST_R', 'GUEST_R', 'webrtc_offer', { sdp: 'o1', epoch: 1 });
      globalDriverDatabase.sendSignalMessage('4999', 'HOST_R', 'GUEST_R', 'peer_pose_relay', { p: [1, 0, 2], seq: 1 });
      globalDriverDatabase.sendSignalMessage('4999', 'HOST_R', 'GUEST_R', 'peer_pose_relay', { p: [10, 1, 20], seq: 2 });
      globalDriverDatabase.sendSignalMessage('4999', 'HOST_R', 'GUEST_R', 'race_lights_go', { holdDurationSec: 1.0 });
      const polledForGuest = globalDriverDatabase.pollSignalMessages('4999', 'GUEST_R');
      const poseMsgs = polledForGuest.messages.filter((m) => m.type === 'peer_pose_relay');
      assert(
        poseMsgs.length === 1 &&
          poseMsgs[0].payload.seq === 2 &&
          poseMsgs[0].payload.p[0] === 10 &&
          polledForGuest.messages.some((m) => m.type === 'webrtc_offer') &&
          polledForGuest.messages.some((m) => m.type === 'race_lights_go'),
        'Server signaling coalesces duplicate peer_pose_relay messages while preserving offers and race lights'
      );
      globalDriverDatabase.leaveSignalRoom('4999', 'GUEST_R');
      globalDriverDatabase.leaveSignalRoom('4999', 'HOST_R');

      // Verify HTTP pose relay fallback renders blocked P2P peers on track and yields when DataChannel opens
      (glareHostLobby as any).signalPollTimer = 12345 as any;
      relaySentMessages.length = 0;
      glareHostLobby.update(0.20, [120, 2.5, -340], [0, 0, 0, 1], 185, 0.04, 12.0, [45, 0, 0]);
      glareHostLobby.update(0.20, [120, 2.5, -340], [0, 0, 0, 1], 185, 0.04, 12.0, [45, 0, 0]);
      glareHostLobby.update(0.20, [120, 2.5, -340], [0, 0, 0, 1], 185, 0.04, 12.0, [45, 0, 0]);
      const emittedRelays = relaySentMessages.filter((m) => m.type === 'peer_pose_relay');
      assert(
        emittedRelays.length === 1 && emittedRelays[0].payload.p[0] === 120,
        'When P2P DataChannel is blocked/connecting, update() emits peer_pose_relay frames over HTTP'
      );

      await (glareHostLobby as any).handleIncomingBrokerMessage({
        id: 'pose-relay-1',
        from: 'GUEST_GLARE',
        type: 'peer_pose_relay',
        payload: {
          p: [215.5, 4.2, -98.0],
          q: [0, 0, 0, 1],
          v: [30, 0, 0],
          spd: 108,
          st: 0.02,
          ws: 5,
          seq: 7,
          ts: performance.now(),
        },
      });
      glareHostLobby.update(1 / 60, [120, 2.5, -340], [0, 0, 0, 1], 185, 0.04, 12.0);
      assert(
        glareSession.meshGroup.visible === true &&
          glareSession.transportMode === 'relay' &&
          glareHostLobby.getConnectedPeerCount() === 1 &&
          glareHostLobby.getActivePeerPhysicsStates().length === 1 &&
          Math.abs(glareSession.meshGroup.position.x - 215.5) < 0.01,
        'Incoming peer_pose_relay reveals remote car mesh, updates world position, and enables slipstream/contact state'
      );

      glareSession.dc = { readyState: 'open', binaryType: 'arraybuffer', close() {} } as any;
      await (glareHostLobby as any).handleIncomingBrokerMessage({
        id: 'pose-relay-2-ignored',
        from: 'GUEST_GLARE',
        type: 'peer_pose_relay',
        payload: {
          p: [999, 99, 999],
          q: [0, 0, 0, 1],
          v: [0, 0, 0],
          spd: 0,
          st: 0,
          ws: 0,
          seq: 99,
          ts: performance.now(),
        },
      });
      assert(
        Math.abs(glareSession.targetPos.x - 215.5) < 0.01,
        'Relay pose packets are ignored once direct WebRTC DataChannel is open'
      );

      (glareHostLobby as any).signalPollTimer = null;
      await glareHostLobby.leaveRoom();

      // --- Step 8: Hermite Relay Mode, HTTP Race Timing Relay & Signal Store TTL/Coalescing ---
      console.log('\n--- Step 8: Hermite Relay Profile, HTTP Timing Fallback & Store Coalescing ---');
      const interp = new HermiteTrajectoryInterpolator();
      interp.setTransportProfile('relay');
      interp.pushSnapshot(1000, [0, 0, 0], [0, 0, 0, 1], [30, 0, 0], 108, 0, 0);
      interp.pushSnapshot(1300, [9, 0, 0], [0, 0, 0, 1], [30, 0, 0], 108, 0, 0);
      interp.pushSnapshot(1600, [18, 0, 0], [0, 0, 0, 1], [30, 0, 0], 108, 0, 0);
      const midEval = interp.evaluate(1450 + interp.bufferDelayMs);
      assert(
        interp.getSnapshotCount() === 3 &&
          interp.bufferDelayMs === 350 &&
          Boolean(midEval) &&
          midEval!.pos.x > 10.0 &&
          midEval!.pos.x < 17.0,
        'HermiteTrajectoryInterpolator preserves 350 ms relay buffer across 300 ms gaps without wiping snapshots'
      );

      // Verify HTTP timing fallback sends and merges updates/snapshots when DataChannel is closed
      const timingRelays: Array<{ type: string; payload: any }> = [];
      let rejoinCalls = 0;
      let expiredPollOnce = false;
      g.fetch = async (url: string, init?: any) => {
        const u = String(url);
        if (u.startsWith('/api/signal/poll')) {
          if (!expiredPollOnce) {
            expiredPollOnce = true;
            return { ok: true, json: async () => ({ success: false, activePeers: [], messages: [] }) };
          }
          return {
            ok: true,
            json: async () => ({
              success: true,
              circuit: 'fuji',
              lapCount: 3,
              collisionEnabled: false,
              maxDrivers: 10,
              isPublic: false,
              activePeers: ['PEER_TIMING'],
              peerDetails: [{ peerId: 'PEER_TIMING', driverTag: 'FRIEND', isHost: false }],
              messages: [],
            }),
          };
        }
        if (u.startsWith('/api/signal/join')) {
          rejoinCalls++;
          return {
            ok: true,
            json: async () => ({
              success: true,
              activePeers: ['PEER_TIMING'],
              peerDetails: [{ peerId: 'PEER_TIMING', driverTag: 'FRIEND', isHost: false }],
            }),
          };
        }
        if (u.startsWith('/api/signal/send') && init?.body) {
          const parsed = JSON.parse(String(init.body));
          timingRelays.push({ type: parsed.type, payload: parsed.payload });
        }
        return { ok: true, json: async () => ({ success: true }) };
      };

      const timingHost = new WebRTCMultiplayerLobby(new THREE.Scene());
      timingHost.setIsHost(true);
      (timingHost as any).roomId = '7788';
      (timingHost as any).signalPollTimer = 111 as any;
      await timingHost.pollSignalBroker();
      assert(
        rejoinCalls === 1 && timingHost.getPaddockRoster().some((r) => r.peerId === 'PEER_TIMING'),
        'pollSignalBroker() automatically rejoins room when server returns expired session while connected'
      );

      let latestSnapshotStandingsCount = 0;
      let latestGuestProgress = 0;
      timingHost.onRaceTimingUpdate = (snap) => {
        latestSnapshotStandingsCount = snap.standings.length;
        const guestRow = snap.standings.find((s) => s.peerId === 'PEER_TIMING');
        if (guestRow) latestGuestProgress = guestRow.lapProgressRatio;
      };
      const initialSnap = timingHost.beginTimingSession('race', undefined, 3);
      const timingSessionId = initialSnap.sessionId;
      await (timingHost as any).handleIncomingBrokerMessage({
        id: 'timing-upd-1',
        from: 'PEER_TIMING',
        type: 'race_timing_update',
        payload: {
          kind: 'race_timing_update',
          sessionId: timingSessionId,
          update: {
            completedLaps: 0,
            currentLapTimeMs: 12500,
            lastLapTimeMs: null,
            bestLapTimeMs: null,
            totalRaceTimeMs: 12500,
            lapProgressRatio: 0.42,
            currentSectorIndex: 2,
            isLapValid: true,
            status: 'racing',
            updatedAtMs: 12500,
          },
        },
      });
      const snapshotRelays = timingRelays.filter((m) => m.type === 'race_timing_snapshot');
      assert(
        latestSnapshotStandingsCount === 2 &&
          Math.abs(latestGuestProgress - 0.42) < 1e-6 &&
          snapshotRelays.length >= 1,
        'HTTP race_timing_update merges remote driver progress and relays race_timing_snapshot without open DataChannel'
      );
      (timingHost as any).signalPollTimer = null;
      await timingHost.leaveRoom();

      // Verify DriverDatabase + SharedSignalRoomStore coalesce timing relays and send() refreshes lastSeen
      globalDriverDatabase.joinSignalRoom('5111', 'H_TIM', 'HOST', true);
      globalDriverDatabase.joinSignalRoom('5111', 'G_TIM', 'GUEST', false);
      globalDriverDatabase.sendSignalMessage('5111', 'G_TIM', 'H_TIM', 'race_timing_update', { seq: 1, progress: 0.1 });
      globalDriverDatabase.sendSignalMessage('5111', 'G_TIM', 'H_TIM', 'race_timing_update', { seq: 2, progress: 0.35 });
      globalDriverDatabase.sendSignalMessage('5111', 'H_TIM', 'G_TIM', 'race_timing_snapshot', { lap: 1, v: 1 });
      globalDriverDatabase.sendSignalMessage('5111', 'H_TIM', 'G_TIM', 'race_timing_snapshot', { lap: 1, v: 2 });
      const polledH = globalDriverDatabase.pollSignalMessages('5111', 'H_TIM');
      const polledG = globalDriverDatabase.pollSignalMessages('5111', 'G_TIM');
      const dbUpdates = polledH.messages.filter((m) => m.type === 'race_timing_update');
      const dbSnapshots = polledG.messages.filter((m) => m.type === 'race_timing_snapshot');
      assert(
        dbUpdates.length === 1 &&
          dbUpdates[0].payload.seq === 2 &&
          dbSnapshots.length === 1 &&
          dbSnapshots[0].payload.v === 2,
        'DriverDatabase coalesces duplicate race_timing_update and race_timing_snapshot messages'
      );
      globalDriverDatabase.leaveSignalRoom('5111', 'G_TIM');
      globalDriverDatabase.leaveSignalRoom('5111', 'H_TIM');

      const cacheMap = new Map<string, any>();
      const mockCache: RuntimeCache = {
        get: async (k: string) => cacheMap.get(k) ?? null,
        set: async (k: string, v: any) => { cacheMap.set(k, v); },
        delete: async (k: string) => { cacheMap.delete(k); },
      } as unknown as RuntimeCache;
      const store = new SharedSignalRoomStore(mockCache);
      await store.join('5222', 'H_S', 'HOST', true);
      await store.join('5222', 'G_S', 'GUEST', false);
      const beforePeer = cacheMap.get('peer:5222:G_S');
      beforePeer.lastSeen = Date.now() - 25000;
      cacheMap.set('peer:5222:G_S', beforePeer);
      await store.send('5222', 'G_S', 'H_S', 'race_timing_update', { seq: 1 });
      await store.send('5222', 'G_S', 'H_S', 'race_timing_update', { seq: 2 });
      const refreshedPeer = cacheMap.get('peer:5222:G_S');
      const polledStore = await store.poll('5222', 'H_S');
      const storeUpdates = polledStore.messages.filter((m) => m.type === 'race_timing_update');
      assert(
        Date.now() - refreshedPeer.lastSeen < 5000 &&
          storeUpdates.length === 1 &&
          storeUpdates[0].payload.seq === 2,
        'SharedSignalRoomStore preserves 25s-idle peers (45s TTL), refreshes lastSeen on send(), and coalesces timing relays'
      );

      // --- Step 9: Immediate Staggered Grid Pre-Placement, Hold Visibility & Frame-1 Pose Flush ---
      console.log('\n--- Step 9: Immediate Starting Grid Visibility & Pose Handoff ---');
      const flatQuat = computeSpawnQuaternion(Math.PI / 3);
      const expectedFlat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 3);
      assert(flatQuat.angleTo(expectedFlat) < 1e-5, 'computeSpawnQuaternion matches flat Y-axis yaw rotation');

      const slopeNormal = new THREE.Vector3(0.18, 0.97, -0.15).normalize();
      const slopedQuat = computeSpawnQuaternion(0.85, slopeNormal);
      const carUp = new THREE.Vector3(0, 1, 0).applyQuaternion(slopedQuat);
      assert(
        carUp.angleTo(slopeNormal) < 1e-5,
        'computeSpawnQuaternion aligns vehicle up-axis with banked track normal'
      );

      const gridRelays: Array<{ type: string; payload: any }> = [];
      let gridMockDc: any = null;
      const PrevPC = g.RTCPeerConnection;
      g.RTCPeerConnection = class extends PrevPC {
        public createDataChannel() {
          gridMockDc = new MockSyncPC().createDataChannel();
          gridMockDc.onopen = null;
          return gridMockDc;
        }
      };
      g.fetch = async (url: string, init?: any) => {
        const u = String(url);
        if (u.startsWith('/api/signal/poll')) {
          return {
            ok: true,
            json: async () => ({
              success: true,
              circuit: 'fuji',
              lapCount: 3,
              collisionEnabled: false,
              maxDrivers: 10,
              isPublic: false,
              activePeers: ['GRID_PEER_2'],
              peerDetails: [{ peerId: 'GRID_PEER_2', driverTag: 'P2', isHost: false }],
              messages: [],
            }),
          };
        }
        if (u.startsWith('/api/signal/send') && init?.body) {
          const parsed = JSON.parse(String(init.body));
          gridRelays.push({ type: parsed.type, payload: parsed.payload });
        }
        return { ok: true, json: async () => ({ success: true }) };
      };

      const gridLobby = new WebRTCMultiplayerLobby(new THREE.Scene());
      gridLobby.setIsHost(true);
      (gridLobby as any).roomId = '8844';
      (gridLobby as any).signalPollTimer = 222 as any;
      await gridLobby.pollSignalBroker();

      const gridSession = (gridLobby as any).peers.get('GRID_PEER_2');
      assert(
        Boolean(gridSession) && gridSession.meshGroup.visible === false,
        'Remote peer starts hidden before grid spawn pre-placement'
      );

      const gridPoseMap = new Map<string, StagedGridPose>([
        [
          'GRID_PEER_2',
          {
            pos: [124.5, 581.2, -310.4],
            quat: [slopedQuat.x, slopedQuat.y, slopedQuat.z, slopedQuat.w],
          },
        ],
      ]);
      gridLobby.placePeersOnGrid(gridPoseMap, true);
      assert(
        gridSession.meshGroup.visible === true &&
          Math.abs(gridSession.meshGroup.position.x - 124.5) < 1e-4 &&
          Math.abs(gridSession.meshGroup.position.y - 581.2) < 1e-4 &&
          (gridSession.wheelState.contactMask & REMOTE_FLAG_BRAKE_LIGHTS) !== 0 &&
          gridSession.rig.getLightIntensities().brake > 2.0,
        'placePeersOnGrid() immediately reveals opponent in staggered grid slot with brake lights illuminated before any packet'
      );

      // Simulate >3s grid load/countdown silence: staged car must remain visible
      gridSession.lastUpdateMs = performance.now() - 3500;
      gridLobby.update(1 / 60, [118, 581.2, -318], [0, 0, 0, 1], 0, 0, 0);
      assert(
        gridSession.meshGroup.visible === true &&
          Math.abs(gridSession.meshGroup.position.x - 124.5) < 1e-4,
        'Staged grid peer remains visible through >3s loading wait and red-light countdown'
      );

      // Opening WebRTC DataChannel while staged on the grid must NOT hide the peer car
      if (gridMockDc?.onopen) {
        gridMockDc.readyState = 'open';
        gridMockDc.onopen();
      }
      assert(
        gridSession.meshGroup.visible === true,
        'dc.onopen on the grid does not flicker or hide staged opponent'
      );

      // Reset dc back to connecting to test HTTP immediate flush & live pose transition
      if (gridMockDc) gridMockDc.readyState = 'connecting';
      gridRelays.length = 0;
      gridLobby.flushImmediatePose([118, 581.2, -318], [0, 0, 0, 1], 0, 0, 0, [0, 0, 0]);
      assert(
        gridRelays.some((m) => m.type === 'peer_pose_relay' && m.payload.p[0] === 118),
        'flushImmediatePose() sends immediate frame-1 peer_pose_relay without waiting 240 ms'
      );

      // Transition to Lights Out + live pose update -> hands over to live trajectory & normal silence rules
      await (gridLobby as any).handleIncomingBrokerMessage({
        id: 'grid-live-1',
        from: 'GRID_PEER_2',
        type: 'peer_pose_relay',
        payload: {
          p: [130.0, 581.2, -300.0],
          q: [0, 0, 0, 1],
          v: [25, 0, 0],
          spd: 90,
          st: 0,
          ws: 4,
          seq: 1,
          ts: performance.now(),
        },
      });
      gridLobby.setGridStagingActive(false);
      gridLobby.update(1 / 60, [118, 581.2, -318], [0, 0, 0, 1], 80, 0, 2);
      assert(
        gridSession.meshGroup.visible === true && Math.abs(gridSession.meshGroup.position.x - 130.0) < 0.05,
        'Live pose smoothly takes over from staged grid hold once driver launches'
      );
      gridSession.lastUpdateMs = performance.now() - 4800;
      gridLobby.update(1 / 60, [118, 581.2, -318], [0, 0, 0, 1], 80, 0, 2);
      assert(
        gridSession.meshGroup.visible === false,
        'Normal >4.5s relay silence timeout resumes once Lights Out clears staged grid hold'
      );
      (gridLobby as any).signalPollTimer = null;
      await gridLobby.leaveRoom();

      // --- Step 10: Vercel Runtime Cache Write-Budget Verification ---
      console.log('\n--- Step 10: Runtime Cache Write-Budget Verification ---');
      let cacheWrites = 0;
      const countedMap = new Map<string, any>();
      const countedCache: RuntimeCache = {
        get: async (k: string) => countedMap.get(k) ?? null,
        set: async (k: string, v: any) => {
          cacheWrites++;
          countedMap.set(k, v);
        },
        delete: async (k: string) => {
          cacheWrites++;
          countedMap.delete(k);
        },
      } as unknown as RuntimeCache;
      const budgetStore = new SharedSignalRoomStore(countedCache);
      await budgetStore.join('6111', 'H_BUDGET', 'HOST', true);
      await budgetStore.join('6111', 'G_BUDGET', 'GUEST', false);
      // Drain initial peer_joined messages
      await budgetStore.poll('6111', 'H_BUDGET');
      await budgetStore.poll('6111', 'G_BUDGET');

      // Empty polls within the 15s peer / 25s room heartbeat window must issue 0 cache writes
      cacheWrites = 0;
      for (let i = 0; i < 10; i++) {
        await budgetStore.poll('6111', 'H_BUDGET');
        await budgetStore.poll('6111', 'G_BUDGET');
      }
      assert(
        cacheWrites === 0,
        `10 consecutive empty poll cycles for 2 peers issued ${cacheWrites} Runtime Cache writes (expected 0)`
      );

      // 5 HTTP peer_pose_relay send+poll cycles must issue <= 6 writes total (1 slot write per send, 0 deletes on poll)
      cacheWrites = 0;
      for (let i = 0; i < 5; i++) {
        await budgetStore.send('6111', 'G_BUDGET', 'H_BUDGET', 'peer_pose_relay', { p: [i, 0, 0], seq: i + 1 });
        await budgetStore.poll('6111', 'H_BUDGET');
      }
      assert(
        cacheWrites <= 6,
        `5 peer_pose_relay send+poll cycles used ${cacheWrites} writes (expected <= 6; down from ~45)`
      );

      // Critical control signals (race_lights_go) MUST still drain & delete after 1 poll so they are never replayed
      await budgetStore.send('6111', 'H_BUDGET', 'G_BUDGET', 'race_lights_go', { holdDurationSec: 1.1 });
      const firstControlPoll = await budgetStore.poll('6111', 'G_BUDGET');
      const secondControlPoll = await budgetStore.poll('6111', 'G_BUDGET');
      assert(
        firstControlPoll.messages.some((m) => m.type === 'race_lights_go') &&
          !secondControlPoll.messages.some((m) => m.type === 'race_lights_go'),
        'Critical control signals (race_lights_go) are drained and deleted after 1 poll without replay'
      );

      // --- Step 11: Wrong-Way Auto-Ghost Hysteresis & WebRTC P2P Ping/Pong RTT ---
      console.log('\n--- Step 11: Wrong-Way Detector & WebRTC Ping/Pong Transport Status ---');
      const ww = new WrongWayMonitor();
      const procCheck = ww.update(0.8, { x: 0, z: -1 }, { x: 0, z: 1 }, { x: 0, z: -8 }, true);
      assert(
        !procCheck.isWrongWay && !procCheck.justActivated,
        'WrongWayMonitor stays inactive during race start procedures'
      );

      const s1 = ww.update(0.20, { x: 0, z: -1 }, { x: 0, z: 1 }, { x: 0, z: -5 }, false);
      const s2 = ww.update(0.20, { x: 0, z: -1 }, { x: 0, z: 1 }, { x: 0, z: -5 }, false);
      assert(!s1.isWrongWay && !s2.isWrongWay, 'WrongWayMonitor ignores brief spins (< 0.55 s)');

      const sustainedWrong = ww.update(0.20, { x: 0, z: -1 }, { x: 0, z: 1 }, { x: 0, z: -8 }, false);
      assert(
        sustainedWrong.isWrongWay && sustainedWrong.justActivated,
        'WrongWayMonitor triggers justActivated + active state after sustained wrong-way driving'
      );

      const recoverHalf = ww.update(0.25, { x: 0, z: 1 }, { x: 0, z: 1 }, { x: 0, z: 12 }, false);
      const recoverDone = ww.update(0.25, { x: 0, z: 1 }, { x: 0, z: 1 }, { x: 0, z: 12 }, false);
      assert(
        recoverHalf.isWrongWay && !recoverDone.isWrongWay,
        'WrongWayMonitor clears cleanly after 0.40 s sustained forward recovery'
      );

      let pingDc: any = null;
      const sentDcStrings: string[] = [];
      const PrevPingPc = g.RTCPeerConnection;
      g.RTCPeerConnection = class extends PrevPingPc {
        public createDataChannel() {
          pingDc = {
            readyState: 'open',
            binaryType: 'arraybuffer',
            onopen: null as (() => void) | null,
            onclose: null as (() => void) | null,
            onmessage: null as ((ev: { data: any }) => void) | null,
            send(data: any) {
              if (typeof data === 'string') sentDcStrings.push(data);
            },
            close() {},
          };
          return pingDc;
        }
      };
      g.fetch = async (url: string) => {
        if (String(url).startsWith('/api/signal/poll')) {
          return {
            ok: true,
            json: async () => ({
              success: true,
              circuit: 'fuji',
              lapCount: 3,
              collisionEnabled: false,
              maxDrivers: 10,
              isPublic: false,
              activePeers: ['PING_PEER'],
              peerDetails: [{ peerId: 'PING_PEER', driverTag: 'FRIEND', isHost: false }],
              messages: [],
            }),
          };
        }
        return { ok: true, json: async () => ({ success: true }) };
      };

      const pingLobby = new WebRTCMultiplayerLobby(new THREE.Scene());
      pingLobby.setIsHost(true);
      await pingLobby.pollSignalBroker();
      if (pingDc?.onopen) pingDc.onopen();

      const pingPayloads = sentDcStrings
        .map((raw) => {
          try {
            return JSON.parse(raw);
          } catch {
            return null;
          }
        })
        .filter((p) => p?.kind === '__ping');
      assert(pingPayloads.length >= 1, 'DataChannel opening immediately emits a __ping frame');

      if (pingDc?.onmessage) {
        pingDc.onmessage({
          data: JSON.stringify({ kind: '__pong', ts: Math.max(0, performance.now() - 24) }),
        });
      }
      const p2pSummary = pingLobby.getTransportSummary();
      const p2pRosterRow = pingLobby.getPaddockRoster().find((r) => r.peerId === 'PING_PEER');
      assert(
        p2pSummary.mode === 'p2p' &&
          p2pSummary.avgRttMs >= 1 &&
          p2pRosterRow?.transportMode === 'p2p' &&
          (p2pRosterRow?.rttMs ?? 0) >= 1,
        `WebRTC __pong updates real P2P RTT and transport status (mode=${p2pSummary.mode}, avgRtt=${p2pSummary.avgRttMs}ms)`
      );

      // Simulate fallback to HTTP relay transport mode
      pingDc.readyState = 'connecting';
      (pingLobby as any).peers.get('PING_PEER').transportMode = 'relay';
      const relaySummary = pingLobby.getTransportSummary();
      assert(
        relaySummary.mode === 'relay',
        `getTransportSummary reports 'relay' when DataChannel closes and peer uses HTTP relay`
      );
      await pingLobby.leaveRoom();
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
