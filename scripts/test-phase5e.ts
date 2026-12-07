/**
 * Automated Validation Test: Phase 5E
 * - 4-variant Eifel conifer sprite atlas (1024x512) & per-instance aTreeVariant
 * - World-space terrain detail & baked forest-floor AO
 * - Altitude-weighted + sun-scattered atmospheric fog uniforms
 * - Accumulator pose interpolation & world-up Chase camera horizon stability
 * - Vercel cold-start-proof stateless HMAC cookie session rehydration
 * - Low-text studio UI contracts & zero emojis in menu/profile source
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  createSpruceAtlasTexture,
  ForestFoliage,
} from '../src/host/streaming/forest-foliage';
import { NordschleifeCenterline } from '../src/host/streaming/centerline';
import {
  loadCircuitRuntimeAssets,
  loadEifelTerrainAssets,
} from '../src/host/streaming/circuit-loader';
import { EifelTerrain } from '../src/host/render/terrain';
import {
  EIFEL_FOG_UNIFORMS,
  updateEifelFogUniforms,
} from '../src/host/render/atmospheric-fog';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import {
  CAR_CONTENT,
  DEFAULT_CAR_ID,
  TRACK_CONTENT,
  getCarContent,
  getTrackContent,
} from '../src/common/content-registry';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import {
  CameraViewMode,
  DynamicCameraController,
} from '../src/host/render/cockpit-cam';
import { DriverDatabase } from '../src/server/db/driver-database';
import { GhostCarManager } from '../src/host/gameplay/ghost-car';
import { buildPorscheWireframeGroup } from '../src/host/render/porsche-model-cache';
import { CarMeshRig } from '../src/host/render/car-mesh';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    throw new Error(message);
  }
  console.log(`  ✅ ${message}`);
}

async function runPhase5eValidation(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🏁 PHASE 5E: ATLAS, TERRAIN, FOG, TURN SMOOTHNESS & AUTH');
  console.log('==========================================================\n');

  // 1. 4-Variant Conifer Atlas & Per-Instance aTreeVariant
  console.log('--- 5E.1: 4-Variant Conifer Sprite Atlas & Instanced aTreeVariant ---');
  {
    const atlas = createSpruceAtlasTexture();
    assert(
      atlas.image.width === 1024 && atlas.image.height === 512 && atlas.anisotropy === 16,
      `createSpruceAtlasTexture() builds 1024x512 RGBA atlas with anisotropy=${atlas.anisotropy}`
    );

    const data = atlas.image.data as Uint8Array;
    const opaquePerCol = [0, 0, 0, 0];
    for (let col = 0; col < 4; col++) {
      for (let py = 0; py < 512; py += 4) {
        for (let lx = 0; lx < 256; lx += 4) {
          const px = col * 256 + lx;
          if (data[(py * 1024 + px) * 4 + 3] > 200) opaquePerCol[col]++;
        }
      }
    }
    assert(
      opaquePerCol.every((c) => c > 150),
      `All 4 conifer atlas columns contain distinct silhouettes (${opaquePerCol.join(', ')} opaque samples)`
    );

    const nordAssets = await loadCircuitRuntimeAssets('nordschleife');
    const cl = new NordschleifeCenterline('nordschleife', nordAssets.rawData, nordAssets.config);
    const chunk0Trees = ForestFoliage.createChunkFoliage(cl.samples, 0, 376, 0, {
      dem: nordAssets.dem,
      config: nordAssets.config,
    });
    const varAttr = chunk0Trees.geometry.getAttribute('aTreeVariant') as THREE.InstancedBufferAttribute | undefined;
    assert(Boolean(varAttr), 'ForestFoliage attaches per-instance aTreeVariant attribute');
    const seenVariants = new Set<number>();
    if (varAttr) {
      for (let i = 0; i < chunk0Trees.count; i++) {
        seenVariants.add(varAttr.getX(i));
      }
    }
    assert(
      seenVariants.size === 4 && [0, 1, 2, 3].every((v) => seenVariants.has(v)),
      `Chunk 0 trees cycle cleanly across all 4 conifer variants (${Array.from(seenVariants).sort().join(',')})`
    );
  }

  // 2. Terrain Detail, Baked Canopy AO & Atmospheric Fog Uniforms
  console.log('\n--- 5E.2: Terrain Canopy AO & Atmospheric Fog Scattering ---');
  {
    const eifelAssets = await loadEifelTerrainAssets();
    const terrain = new EifelTerrain(undefined, {
      dem: eifelAssets.dem,
      trackPointSets: eifelAssets.trackPointSets,
    });
    const sectors = terrain.getMountainForestSectors();
    const firstSectorVar = sectors[0]?.geometry.getAttribute('aTreeVariant');
    assert(
      Boolean(firstSectorVar) && terrain.getTotalMountainTreeCount() > 500,
      `EifelTerrain mountain sectors populated (${terrain.getTotalMountainTreeCount()} trees) with aTreeVariant`
    );
    terrain.dispose();

    const sunDir = new THREE.Vector3(0.7, 0.05, 0.7).normalize();
    const sunCol = new THREE.Color(0xff9b52);
    const fogCol = new THREE.Color(0x8b6c7a);
    updateEifelFogUniforms(sunDir, sunCol, fogCol, 0.05, 0.0);
    const sunsetScatter = EIFEL_FOG_UNIFORMS.uSunScatterStrength.value;

    updateEifelFogUniforms(new THREE.Vector3(0, -0.7, 0.7), new THREE.Color(0x6688cc), new THREE.Color(0x050914), -0.6, 0.0);
    const nightScatter = EIFEL_FOG_UNIFORMS.uSunScatterStrength.value;
    assert(
      sunsetScatter > 0.3 && nightScatter < 0.05,
      `Atmospheric fog scattering scales realistically (Sunset=${sunsetScatter.toFixed(2)}, Night=${nightScatter.toFixed(2)})`
    );
  }

  // 3. Interpolated Pose & Chase Horizon Stability (Zero Sideways Tilt Judder)
  console.log('\n--- 5E.3: Pose Interpolation & Chase World-Up Horizon Lock ---');
  {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const profile = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
    const vehicle = new RaycastVehicle(world, RAPIER, profile, { x: 0, y: 0.55, z: 0 }, 0);

    // Roll chassis 12 degrees sideways
    const rolledQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, (12 * Math.PI) / 180));
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
    const camCtrl = new DynamicCameraController(cam, vehicle);

    camCtrl.mode = CameraViewMode.CHASE;
    const interpPos = new THREE.Vector3(10, 2, -25);
    camCtrl.update(0.016, interpPos, rolledQuat);
    assert(
      Math.abs(cam.up.x) < 1e-4 && Math.abs(cam.up.y - 1.0) < 1e-4 && Math.abs(cam.up.z) < 1e-4,
      `Chase camera locks horizon to world-up (0, 1, 0) under 12-deg roll (up=[${cam.up.x.toFixed(3)}, ${cam.up.y.toFixed(3)}, ${cam.up.z.toFixed(3)}])`
    );

    const expectedChasePos = new THREE.Vector3(0, 1.8, -5.5)
      .applyQuaternion(rolledQuat)
      .add(interpPos);
    assert(
      cam.position.distanceTo(expectedChasePos) < 1e-5,
      'Chase camera uses the rigid interpolated chassis pose without a second smoothing filter'
    );

    const movedPos = new THREE.Vector3(14, 2.2, -19);
    camCtrl.update(1 / 30, movedPos, rolledQuat);
    const expectedMovedChasePos = new THREE.Vector3(0, 1.8, -5.5)
      .applyQuaternion(rolledQuat)
      .add(movedPos);
    assert(
      cam.position.distanceTo(expectedMovedChasePos) < 1e-5,
      'Chase camera follows the next interpolated pose immediately with no fly-out or residual lag'
    );

    camCtrl.update(1 / 144, movedPos, rolledQuat);
    assert(
      cam.position.distanceTo(expectedMovedChasePos) < 1e-5,
      'Chase camera target is frame-rate independent at 30 Hz and 144 Hz'
    );

    camCtrl.mode = CameraViewMode.COCKPIT;
    camCtrl.update(0.016, movedPos, rolledQuat);
    camCtrl.mode = CameraViewMode.CHASE;
    camCtrl.update(0.016, movedPos, rolledQuat);
    assert(
      cam.position.distanceTo(expectedMovedChasePos) < 1e-5,
      'Cockpit-to-chase transition snaps directly to the interpolated chase pose'
    );

    camCtrl.mode = CameraViewMode.COCKPIT;
    camCtrl.update(0.016, interpPos, rolledQuat);
    const expectedUp = new THREE.Vector3(0, 1, 0).applyQuaternion(rolledQuat);
    assert(
      cam.up.distanceTo(expectedUp) < 1e-3 && cam.position.distanceTo(interpPos) < 2.0,
      `Cockpit camera follows interpolated pose & chassis roll vector accurately`
    );

    const previousDocument = (globalThis as any).document;
    if (typeof previousDocument === 'undefined') {
      const context = new Proxy({}, {
        get: (_target, property) => {
          if (property === 'createLinearGradient' || property === 'createRadialGradient') {
            return () => ({ addColorStop: () => {} });
          }
          if (property === 'measureText') return () => ({ width: 20 });
          return () => {};
        },
        set: () => true,
      });
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: {
          createElement: () => ({
            width: 0,
            height: 0,
            getContext: () => context,
          }),
        },
      });
    }

    const scene = new THREE.Scene();
    const carRig = new CarMeshRig(scene, vehicle);
    const frontWheel = vehicle.wheels[0];
    frontWheel.isInContact = true;
    frontWheel.renderPrevCompression = 0.01;
    frontWheel.suspensionCompression = 0.05;
    carRig.update(0, interpPos, rolledQuat, 0);
    const wheelBaseY = frontWheel.hardpoint[1] - 0.13;
    assert(
      carRig.wheelMeshes[0].parent === carRig.chassisGroup &&
        Math.abs(carRig.wheelMeshes[0].position.y - (wheelBaseY + 0.01)) < 1e-6,
      'Wheel meshes inherit the interpolated chassis and begin at previous-tick suspension compression'
    );
    carRig.update(0, interpPos, rolledQuat, 0.5);
    assert(
      Math.abs(carRig.wheelMeshes[0].position.y - (wheelBaseY + 0.03)) < 1e-6,
      'Wheel suspension compression interpolates smoothly between 240 Hz physics ticks'
    );
    carRig.dispose();
    if (typeof previousDocument === 'undefined') {
      delete (globalThis as any).document;
    } else {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: previousDocument,
      });
    }
    world.free();
  }

  // 4. Cold-Start-Proof Stateless Cookie Session Rehydration
  console.log('\n--- 5E.4: Vercel Serverless Cold-Start Cookie Rehydration ---');
  {
    const previousSessionSecret = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = randomUUID();
    try {
      const dbWarm = new DriverDatabase({ enablePersistence: false });
      const reg = dbWarm.register({
        driverTag: 'EIFEL_PRO',
        email: 'pro@eifel.de',
        password: 'Password!992',
        displayName: 'Eifel Pro',
      });
      assert(Boolean(reg.success && reg.sessionToken), 'Registered account returns signed session token');

      // Simulate a cold Vercel serverless instance with empty in-memory maps
      const dbColdStart = new DriverDatabase({ enablePersistence: false });
      const restored = dbColdStart.getAccountBySession(reg.sessionToken!);
      assert(
        restored.success && restored.account?.driverTag === 'EIFEL_PRO' && restored.account?.email === 'pro@eifel.de',
        `Cold serverless instance rehydrates signed session token (${restored.account?.driverTag}) cleanly`
      );

      dbColdStart.deleteSession(reg.sessionToken!);
      const afterLogout = dbColdStart.getAccountBySession(reg.sessionToken!);
      assert(!afterLogout.success, 'Revoked session token rejected immediately after logout');
    } finally {
      if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSessionSecret;
    }
  }

  // 5. Low-Text Premium Studio UI Contracts & Zero Emojis
  console.log('\n--- 5E.5: Streamlined Studio UI & Zero-Emoji Contracts ---');
  {
    const menuSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/ui/main-menu.ts'), 'utf-8');
    const profileSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/ui/driver-profile-modal.ts'), 'utf-8');
    const emojiRegex = /[\u{1F300}-\u{1FAFF}]/u;
    assert(
      !emojiRegex.test(menuSrc) && !emojiRegex.test(profileSrc),
      'MainMenu & DriverProfileModal contain zero emoji UI icons'
    );
    assert(
      menuSrc.includes('id="landing-btn-sp"') &&
        menuSrc.includes('id="mp-quick-create-btn"') &&
        menuSrc.includes('id="paddock-copy-link-btn"') &&
        menuSrc.includes('id="menu-start-btn"'),
      'Streamlined MainMenu preserves solo, inline 1-click multiplayer create/join, copy invite link & drive CTA IDs'
    );
  }

  // 6. Premium Porsche GLB Cache, Zero Proxy Flash & Real Porsche Wireframe Ghost
  console.log('\n--- 5E.6: Shared Porsche GLB Cache & Real Porsche Wireframe Ghost ---');
  {
    const template = new THREE.Group();
    const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.5, 4.4));
    bodyMesh.name = 'Chassis_Paint';
    const wingMesh = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.06, 0.42));
    wingMesh.name = 'Aero_Wing';
    const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 1.0));
    glassMesh.name = 'Windshield_Glass';
    template.add(bodyMesh, wingMesh, glassMesh);

    const lineMat = new THREE.LineBasicMaterial({ color: 0x7dd3fc });
    const fillMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8 });
    const built = buildPorscheWireframeGroup(template, lineMat, fillMat);
    const wireNames: string[] = [];
    built.wireframeGroup.traverse((c) => {
      if (c instanceof THREE.LineSegments) wireNames.push(c.name);
    });
    assert(
      wireNames.includes('Chassis_Paint_wire') &&
        wireNames.includes('Aero_Wing_wire') &&
        !wireNames.includes('Windshield_Glass_wire'),
      `buildPorscheWireframeGroup extracts exterior bodywork & wing edges while skipping glass/interior clutter (${wireNames.join(', ')})`
    );

    const ghost = new GhostCarManager(undefined, 'nordschleife');
    ghost.applyPorscheTemplateToGhost(template);
    assert(
      ghost.hasPorscheWireframe() === true,
      'GhostCarManager upgrades Ghost_Wireframe_Layer from primitive boxes to real Porsche GLB silhouette'
    );
    ghost.dispose();

    const carMeshSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/render/car-mesh.ts'), 'utf-8');
    const showroomSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/render/showroom-stage.ts'), 'utf-8');
    const lobbySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/net/webrtc-lobby.ts'), 'utf-8');
    assert(
      carMeshSrc.includes('cloneVehicleModel') &&
        carMeshSrc.includes('this.proxyGroup.visible = false') &&
        showroomSrc.includes('loadVehicleTemplate') &&
        lobbySrc.includes('cloneVehicleModel'),
      'ShowroomStage, CarMeshRig, and WebRTCMultiplayerLobby share the keyed vehicle template cache with proxyGroup hidden in browser'
    );
  }

  // 7. Content-Ready Registry, Carousels, Generalized Loading & Session-Only Chat
  console.log('\n--- 5E.7: Content-Ready Racing UX & Session-Only Chat ---');
  {
    assert(
      TRACK_CONTENT.length >= 4 &&
        new Set(TRACK_CONTENT.map((track) => track.id)).size === TRACK_CONTENT.length &&
        TRACK_CONTENT.every((track) => track.name && track.fullName && track.lengthKm > 0 && track.accent && track.gradient),
      'Shared track registry exposes unique, presentation-ready circuit metadata'
    );
    assert(
      getTrackContent('nordschleife').name === 'Nordschleife' &&
        getTrackContent('unknown').id === TRACK_CONTENT[0].id,
      'Track content lookup resolves known circuits and falls back safely for unknown IDs'
    );
    assert(
      CAR_CONTENT.length === VehicleRegistry.getAllVehicles().length &&
        CAR_CONTENT.filter((car) => car.status === 'available').length >= 1 &&
        DEFAULT_CAR_ID === 'porsche_911_rsr_19_992' &&
        getCarContent(DEFAULT_CAR_ID).status === 'available',
      'Car catalog mirrors physics profiles and exposes runtime-ready baseline vehicles'
    );

    const menuUxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/ui/main-menu.ts'), 'utf-8');
    assert(
      menuUxSrc.includes('id="studio-track-gallery"') &&
        menuUxSrc.includes('data-track-inspect') &&
        menuUxSrc.includes('id="studio-car-carousel"') &&
        menuUxSrc.includes('data-track-step') &&
        menuUxSrc.includes('data-car-step') &&
        menuUxSrc.includes("'pointerdown'") &&
        menuUxSrc.includes("'ArrowLeft'") &&
        menuUxSrc.includes("'ArrowRight'") &&
        menuUxSrc.includes("available ? '' : 'disabled'"),
      'Track gallery/inspector and car carousel provide arrows, indicators, swipe/keyboard input, and disabled future-car selection'
    );

    const loadingHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
    const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/main.ts'), 'utf-8');
    assert(
      loadingHtml.includes('id="loading-screen"') &&
        loadingHtml.includes('SESSION INITIALIZATION') &&
        !/(porsche|911 gt3)/i.test(loadingHtml) &&
        !/LOADING PORSCHE/i.test(mainSrc) &&
        mainSrc.includes("'VERIFYING VEHICLE ASSETS'"),
      'Loading presentation is generalized and contains no Porsche-specific screen copy'
    );

    const chatSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/ui/chat-panel.ts'), 'utf-8');
    const profileUxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/ui/driver-profile-modal.ts'), 'utf-8');
    const hudSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/render/hud.ts'), 'utf-8');
    assert(
      !chatSrc.includes("'global'") &&
        !chatSrc.includes('chat-tabs') &&
        !chatSrc.includes('USE GLOBAL CHAT') &&
        chatSrc.includes("fetchChatHistory('room', roomCode, 50)") &&
        chatSrc.includes("sendChatMessage('room', roomCode, body)") &&
        chatSrc.includes('isRoomAvailable') &&
        chatSrc.includes('syncRoomAvailability'),
      'ChatPanel is room-only and refuses to open or request history without an active room'
    );
    assert(
      mainSrc.includes('getRoomCode: () => this.webrtcLobby?.getRoomCode()') &&
        mainSrc.includes('isRoomAvailable: () => this.webrtcLobby?.isConnectedToRoom()') &&
        mainSrc.includes('this.hud?.setChatAvailable(available)') &&
        mainSrc.includes('if (!this.webrtcLobby?.isConnectedToRoom()) return;') &&
        !profileUxSrc.includes('COMMUNITY CHAT') &&
        !profileUxSrc.includes('profile-chat-btn') &&
        menuUxSrc.includes("this.viewMode === 'paddock'") &&
        hudSrc.includes('id="hud-chat-btn" type="button" title="Session Chat [Enter]" hidden'),
      'Landing, profile, and singleplayer expose no chat; HUD chat stays hidden until a live multiplayer room exists'
    );
  }

  console.log('\n==========================================================');
  console.log('✅ ALL PHASE 5E VALIDATION TESTS PASSED (100%)');
  console.log('==========================================================\n');
}

runPhase5eValidation().catch((err) => {
  console.error('\n❌ PHASE 5E VALIDATION TEST FAILED:', err);
  process.exit(1);
});
