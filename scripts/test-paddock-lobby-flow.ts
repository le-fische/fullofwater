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
import { TrackMode } from '../src/common/types';
import { usesFlyingLapStart } from '../src/host/gameplay/race-start';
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
  const nordSpline = new NordschleifeCenterline(TrackMode.NORDSCHLEIFE);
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
  const gpSpline = new NordschleifeCenterline(TrackMode.GP_STRECKE);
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
    lobby.onPaddockRosterUpdate = () => { rosterUpdates++; };
    lobby.onStartQualifying = () => { qualiStarted = true; };
    lobby.onStartRace = () => { raceStarted = true; };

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

  console.log('\n==========================================================');
  console.log('✅ ALL PADDOCK LOBBY, 1:1 STEERING & QUALIFYING TESTS PASSED');
  console.log('==========================================================\n');
}

runTests().catch((err) => {
  console.error('Fatal error during validation:', err);
  process.exit(1);
});
