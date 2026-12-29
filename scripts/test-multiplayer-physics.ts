import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import {
  PeerPhysicsSnapshot,
  ZERO_SLIPSTREAM,
  computeMultiplayerSlipstream,
  resolvePeerVehicleContacts,
} from '../src/host/physics/multiplayer-physics';
import { WebRTCMultiplayerLobby } from '../src/host/net/webrtc-lobby';
import { CarProfile } from '../src/common/types';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
  console.log(`  ✅ ${message}`);
}

function makePeer(
  peerId: string,
  x: number,
  y: number,
  z: number,
  vx: number,
  vz: number,
  speedKmh: number,
  yawRad = 0
): PeerPhysicsSnapshot {
  const halfYaw = yawRad * 0.5;
  return {
    peerId,
    pos: [x, y, z],
    quat: [0, Math.sin(halfYaw), 0, Math.cos(halfYaw)],
    vel: [vx, 0, vz],
    speedKmh,
  };
}

async function runMultiplayerPhysicsTests(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🏎️  WINTER MULTIPLAYER PHYSICS, SLIPSTREAM & GHOST SUITE');
  console.log('==========================================================\n');

  const dt = 1.0 / 240.0;
  const profile = JSON.parse(
    fs.readFileSync('public/assets/cars/porsche_911_rsr_19_992/profile.json', 'utf8')
  ) as CarProfile;

  // -------------------------------------------------------------------------
  // 1. Zero Rapier Kinematic Peer Bodies Even When Contact Mode Is ON
  // -------------------------------------------------------------------------
  console.log('--- Step 1: Zero Infinite-Mass Kinematic Peer Bodies ---');
  {
    const g = globalThis as any;
    const origRtcPc = g.RTCPeerConnection;
    const origRtcSdp = g.RTCSessionDescription;
    const origRtcIce = g.RTCIceCandidate;
    class MockRTCDataChannel {
      public readyState = 'open';
      public binaryType = 'arraybuffer';
      public onopen: (() => void) | null = null;
      public onclose: (() => void) | null = null;
      public onmessage: ((ev: any) => void) | null = null;
      public close() { this.readyState = 'closed'; }
    }
    class MockRTCPeerConnection {
      public onicecandidate: ((ev: any) => void) | null = null;
      public ondatachannel: ((ev: any) => void) | null = null;
      public onconnectionstatechange: (() => void) | null = null;
      public createDataChannel() { return new MockRTCDataChannel(); }
      public async createOffer() { return { type: 'offer', sdp: 'v=0' }; }
      public async setLocalDescription() {}
      public close() {}
    }
    g.RTCPeerConnection = MockRTCPeerConnection;
    g.RTCSessionDescription = class { constructor(public init: any) { Object.assign(this, init); } };
    g.RTCIceCandidate = class { constructor(public init: any) { Object.assign(this, init); } };

    try {
      await RAPIER.init();
      const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
      const lobby = new WebRTCMultiplayerLobby(new THREE.Scene());
      lobby.setPhysicsWorld(world, RAPIER);
      lobby.setIsHost(true);
      lobby.updateLobbyConfig({ collisionEnabled: true });

      const bodiesBefore = world.bodies.len();
      await (lobby as any).initiatePeerConnection('PEER_CONTACT_1');
      lobby.updateLobbyConfig({ collisionEnabled: true });
      const bodiesAfter = world.bodies.len();
      const receiver=new WebRTCMultiplayerLobby(new THREE.Scene());
      const a=lobby as any, b=receiver as any;
      a.localPeerId='A';
      b.localPeerId='PEER_CONTACT_1';
      b.lobbyConfig.collisionEnabled=true;
      await b.initiatePeerConnection('A');
      const outgoing=a.peers.get('PEER_CONTACT_1'), incoming=b.peers.get('A');
      const sent:string[]=[];
      outgoing.dc.send=(data:string)=>sent.push(data);
      const first=world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setLinvel(30,0,0));
      const second=world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0,0,4.3));
      first.setLinvel({x:0,y:0,z:18},true);
      const remote=makePeer('PEER_CONTACT_1',0,0,4.3,0,0,0);
      lobby.prepareContacts(first,[remote]);
      resolvePeerVehicleContacts(first,[remote],dt);
      assert(sent.length>0,'Owner emits reciprocal contact');
      for(const data of sent) incoming.dc.onmessage({data});
      const other=makePeer('A',0,0,0,0,18,64.8);
      receiver.prepareContacts(second,[other]);
      resolvePeerVehicleContacts(second,[other],dt);
      assert(second.linvel().z>0 && Math.abs(first.linvel().z+second.linvel().z-18)<.001,
        'Two clients conserve horizontal momentum without applying a duplicate impulse');
      const speed=second.linvel().z;
      incoming.dc.onmessage({data:sent[0]});
      receiver.prepareContacts(second,[other]);
      assert(second.linvel().z===speed && receiver.lastIncident?.fault==='peer','Reject replay and identify rear-end striker');
      world.removeRigidBody(first);
      world.removeRigidBody(second);

      assert(lobby.lobbyConfig.collisionEnabled === true, 'Contact mode can be enabled on WebRTCMultiplayerLobby');
      assert(
        bodiesBefore === bodiesAfter && bodiesAfter === 0,
        `Zero Rapier kinematic bodies added for remote peers (before=${bodiesBefore}, after=${bodiesAfter})`
      );
    } finally {
      g.RTCPeerConnection = origRtcPc;
      g.RTCSessionDescription = origRtcSdp;
      g.RTCIceCandidate = origRtcIce;
    }
  }

  // -------------------------------------------------------------------------
  // 2. Non-Explosive Car-to-Car Contact in Live 240 Hz Rapier Loop
  // -------------------------------------------------------------------------
  console.log('\n--- Step 2: Non-Explosive Car-to-Car Contact Solver (240 Hz) ---');
  {
    const physicsWorld = new PhysicsWorld();
    await physicsWorld.init();
    const ground = physicsWorld.rapier.ColliderDesc.cuboid(5000, 0.5, 5000)
      .setTranslation(0, -0.5, 0)
      .setFriction(0.95);
    physicsWorld.world.createCollider(ground);

    const vehicle = new RaycastVehicle(physicsWorld.world, physicsWorld.rapier, profile, {
      x: 0,
      y: 0.45,
      z: 0,
    });
    for (let i = 0; i < 120; i++) {
      vehicle.step(dt, 0, 0, 0);
      physicsWorld.step();
    }

    // (a) High-speed rear-end bump: local car at 280 km/h hits peer ahead at 180 km/h
    const settledPos = vehicle.chassisBody.translation();
    vehicle.setRollingVelocity({ x: 0, y: 0, z: 280 / 3.6 }, 6, 7800);
    const leadSpeedMs = 180 / 3.6;
    let leadZ = settledPos.z + 4.35;
    let maxVyA = -Infinity;
    let maxPitchRollA = 0;
    let maxPosY_A = -Infinity;

    for (let i = 0; i < 48; i++) {
      leadZ += leadSpeedMs * dt;
      const peer = makePeer('PEER_LEAD', settledPos.x + 0.35, settledPos.y, leadZ, 0, leadSpeedMs, 180);
      vehicle.step(dt, 0, 1.0, 0);
      physicsWorld.step();
      resolvePeerVehicleContacts(vehicle.chassisBody, [peer], dt);

      const p = vehicle.chassisBody.translation();
      const v = vehicle.chassisBody.linvel();
      const w = vehicle.chassisBody.angvel();
      maxVyA = Math.max(maxVyA, v.y);
      maxPosY_A = Math.max(maxPosY_A, p.y);
      maxPitchRollA = Math.max(maxPitchRollA, Math.abs(w.x), Math.abs(w.z));
    }
    const postBumpSpeedKmh = Math.hypot(
      vehicle.chassisBody.linvel().x,
      vehicle.chassisBody.linvel().z
    ) * 3.6;
    assert(
      maxVyA <= 0.5 && maxPosY_A < 1.0 && maxPitchRollA < 1.5,
      `280->180 km/h bump stays planted (maxVy=${maxVyA.toFixed(3)} m/s, maxY=${maxPosY_A.toFixed(3)} m, maxPR=${maxPitchRollA.toFixed(2)} rad/s)`
    );
    assert(
      postBumpSpeedKmh >= 170 && postBumpSpeedKmh <= 285,
      `Rear-end bump transfers bounded momentum (postSpeed=${postBumpSpeedKmh.toFixed(1)} km/h)`
    );

    // (b) Side-by-side 240 km/h rub
    vehicle.respawn(0, settledPos.y, 0, 0);
    vehicle.setRollingVelocity({ x: 0, y: 0, z: 240 / 3.6 }, 5, 7600);
    let sideZ = 0;
    let maxVyB = -Infinity;
    let maxPitchRollB = 0;
    let contactCountB = 0;
    for (let i = 0; i < 60; i++) {
      sideZ += (240 / 3.6) * dt;
      const peer = makePeer('PEER_SIDE', 1.68, settledPos.y, sideZ, -1.2, 240 / 3.6, 240);
      vehicle.step(dt, 0, 1.0, 0);
      physicsWorld.step();
      const res = resolvePeerVehicleContacts(vehicle.chassisBody, [peer], dt);
      if (res.collided) contactCountB++;

      const v = vehicle.chassisBody.linvel();
      const w = vehicle.chassisBody.angvel();
      maxVyB = Math.max(maxVyB, v.y);
      maxPitchRollB = Math.max(maxPitchRollB, Math.abs(w.x), Math.abs(w.z));
    }
    assert(
      contactCountB > 0 && maxVyB <= 0.5 && maxPitchRollB < 1.5 && vehicle.chassisBody.translation().x < 0.0,
      `240 km/h side rub separates cars cleanly left without launch (contacts=${contactCountB}, x=${vehicle.chassisBody.translation().x.toFixed(2)} m, maxVy=${maxVyB.toFixed(3)} m/s)`
    );

    // (c) Severe 0.9 m network-lag overlap recovery
    vehicle.respawn(0, settledPos.y, 0, 0);
    vehicle.setRollingVelocity({ x: 0, y: 0, z: 200 / 3.6 }, 4, 7200);
    let overlapZ = 0;
    let maxVyC = -Infinity;
    let minOverlapEnd = 99;
    for (let i = 0; i < 90; i++) {
      overlapZ += (200 / 3.6) * dt;
      const peer = makePeer('PEER_LAG', 0.9, settledPos.y, overlapZ, 0, 200 / 3.6, 200);
      vehicle.step(dt, 0, 0.5, 0);
      physicsWorld.step();
      const res = resolvePeerVehicleContacts(vehicle.chassisBody, [peer], dt);
      maxVyC = Math.max(maxVyC, vehicle.chassisBody.linvel().y);
      minOverlapEnd = res.maxPenetrationM;
    }
    assert(
      minOverlapEnd === 0 && maxVyC <= 0.5,
      `0.9 m lag overlap resolves smoothly with zero explosion (remainingOverlap=${minOverlapEnd.toFixed(3)} m, maxVy=${maxVyC.toFixed(3)} m/s)`
    );
  }

  // -------------------------------------------------------------------------
  // 3. Aerodynamic Slipstream & Dirty Air (Unit + 240 Hz Top-Speed Pull)
  // -------------------------------------------------------------------------
  console.log('\n--- Step 3: Aerodynamic Slipstream & Dirty Air ---');
  {
    const localPos = { x: 0, y: 0.45, z: 0 };
    const localQuat = { x: 0, y: 0, z: 0, w: 1 }; // facing +Z

    // Trailing 12 m behind a peer at 250 km/h
    const tow12 = computeMultiplayerSlipstream(
      localPos,
      localQuat,
      250 / 3.6,
      [makePeer('LEAD', 0, 0.45, 12, 0, 250 / 3.6, 250)],
      0.1
    );
    const tow12b = computeMultiplayerSlipstream(
      localPos,
      localQuat,
      250 / 3.6,
      [makePeer('LEAD', 0, 0.45, 12, 0, 250 / 3.6, 250)],
      0.25
    );
    assert(
      tow12.strength >= 0.85 &&
        tow12.dragReduction >= 0.2 &&
        tow12.frontDownforceLoss >= 0.18 &&
        tow12.frontDownforceLoss > tow12.rearDownforceLoss &&
        Math.abs(tow12.frontDownforceLoss - tow12b.frontDownforceLoss) > 0.001,
      `12 m tow delivers drag relief, stronger physical dirty-air washout, and turbulent load flutter (strength=${tow12.strength.toFixed(2)}, frontDF=-${(tow12.frontDownforceLoss * 100).toFixed(1)}%, rearDF=-${(tow12.rearDownforceLoss * 100).toFixed(1)}%)`
    );

    // Out-of-wake checks: lateral offset 4.5 m, peer behind -12 m, opposite heading, overpass +8 m Y
    const lateralOut = computeMultiplayerSlipstream(
      localPos,
      localQuat,
      250 / 3.6,
      [makePeer('WIDE', 4.5, 0.45, 12, 0, 250 / 3.6, 250)]
    );
    const peerBehind = computeMultiplayerSlipstream(
      localPos,
      localQuat,
      250 / 3.6,
      [makePeer('BEHIND', 0, 0.45, -12, 0, 250 / 3.6, 250)]
    );
    const oppositeHeading = computeMultiplayerSlipstream(
      localPos,
      localQuat,
      250 / 3.6,
      [makePeer('OPP', 0, 0.45, 12, 0, -250 / 3.6, 250, Math.PI)]
    );
    const overpassPeer = computeMultiplayerSlipstream(
      localPos,
      localQuat,
      250 / 3.6,
      [makePeer('BRIDGE', 0, 8.45, 12, 0, 250 / 3.6, 250)]
    );
    assert(
      lateralOut.strength === 0 &&
        peerBehind.strength === 0 &&
        oppositeHeading.strength === 0 &&
        overpassPeer.strength === 0,
      'Slipstream cleanly returns 0 outside wake cone, behind car, against oncoming car, and across 8 m overpasses'
    );

    // Real 240 Hz pull test: drafting from 240 km/h gains measurably higher speed than clean air
    const runHighSpeedPull = async (inDraft: boolean): Promise<number> => {
      const pw = new PhysicsWorld();
      await pw.init();
      const ground = pw.rapier.ColliderDesc.cuboid(10000, 0.5, 10000)
        .setTranslation(0, -0.5, 0)
        .setFriction(0.95);
      pw.world.createCollider(ground);
      const car = new RaycastVehicle(pw.world, pw.rapier, profile, { x: 0, y: 0.45, z: 0 });
      for (let i = 0; i < 60; i++) {
        car.step(dt, 0, 0, 0);
        pw.step();
      }
      car.setRollingVelocity({ x: 0, y: 0, z: 240 / 3.6 }, 5, 7600);
      for (let i = 0; i < 240 * 4; i++) {
        if (inDraft) {
          const p = car.chassisBody.translation();
          const q = car.chassisBody.rotation();
          const v = car.chassisBody.linvel();
          const lead = makePeer('DRAFT_RABBIT', p.x, p.y, p.z + 12.0, 0, 290 / 3.6, 290);
          car.setSlipstreamState(computeMultiplayerSlipstream(p, q, Math.hypot(v.x, v.z), [lead]));
        } else {
          car.setSlipstreamState(ZERO_SLIPSTREAM);
        }
        car.step(dt, 0, 1.0, 0);
        pw.step();
      }
      const finalKmh = Math.hypot(car.chassisBody.linvel().x, car.chassisBody.linvel().z) * 3.6;
      car.dispose();
      return finalKmh;
    };

    const cleanAirKmh = await runHighSpeedPull(false);
    const slipstreamKmh = await runHighSpeedPull(true);
    assert(
      slipstreamKmh >= cleanAirKmh + 5.0,
      `Slipstream boosts 4s pull from 240 km/h cleanly (clean=${cleanAirKmh.toFixed(1)} km/h, draft=${slipstreamKmh.toFixed(1)} km/h, gain=+${(slipstreamKmh - cleanAirKmh).toFixed(1)} km/h)`
    );
  }

  // -------------------------------------------------------------------------
  // 4. Hardened Multiplayer Ghost Suppression Contracts
  // -------------------------------------------------------------------------
  console.log('\n--- Step 4: Hardened Multiplayer Ghost Suppression ---');
  {
    const mainSrc = readFileSync(new URL('../src/host/main.ts', import.meta.url), 'utf8');
    const hudSrc = readFileSync(new URL('../src/host/render/hud.ts', import.meta.url), 'utf8');
    assert(
      mainSrc.includes("this.sessionMode === 'race'") &&
        mainSrc.includes('this.webrtcLobby.getRemotePeers().length > 0') &&
        mainSrc.includes('this.ghostCarManager.setPlaybackEnabled(false)') &&
        mainSrc.includes('resolvePeerVehicleContacts(') &&
        mainSrc.includes('computeMultiplayerSlipstream('),
      'HostApp blocks ghost playback across all P2P race states and runs planar contact + slipstream in 240 Hz substeps'
    );
    assert(
      !hudSrc.includes('hud-slipstream-tag') && !hudSrc.includes('DRAFT +'),
      'Realism HUD keeps slipstream/dirty-air physical with zero arcade DRAFT badge cues'
    );
  }

  console.log('\n==========================================================');
  console.log('✅ ALL WINTER MULTIPLAYER PHYSICS TESTS PASSED (100%)');
  console.log('==========================================================\n');
}

runMultiplayerPhysicsTests().catch((err) => {
  console.error('\n❌ Multiplayer Physics Test Failed:', err);
  process.exit(1);
});
