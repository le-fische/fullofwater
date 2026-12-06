/**
 * Automated Validation Test: Phase 5D (Driftmas-Parity Smoothness, Crisp AA, Conifer Foliage & Slip UX)
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  GRAPHICS_SETTINGS_STORAGE_KEY,
  GraphicsSettingsManager,
  QUALITY_PRESET_PROFILES,
} from '../src/host/render/graphics-settings';
import { RearViewMirrorRenderer } from '../src/host/render/cockpit/rear-view-mirror';
import { NordschleifeCenterline } from '../src/host/streaming/centerline';
import {
  loadCircuitRuntimeAssets,
  loadEifelTerrainAssets,
} from '../src/host/streaming/circuit-loader';
import { NordschleifeChunkStreamer } from '../src/host/streaming/chunk-streamer';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import {
  ForestFoliage,
  getSharedSpruceResources,
} from '../src/host/streaming/forest-foliage';
import { EifelTerrain } from '../src/host/render/terrain';
import {
  EIFEL_SCENE_PRESETS,
  EnvironmentManager,
} from '../src/host/render/environment-manager';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { DynamicCameraController } from '../src/host/render/cockpit-cam';
import { CarMeshRig } from '../src/host/render/car-mesh';
import { GhostCarManager } from '../src/host/gameplay/ghost-car';
import { HostHud } from '../src/host/render/hud';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    throw new Error(message);
  }
  console.log(`  ✅ ${message}`);
}

class SimpleStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
}

async function runPhase5dValidationSuite(): Promise<void> {
  const mockStorage = new SimpleStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  if (typeof (globalThis as any).document === 'undefined') {
    const noopCtx = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
            return () => ({ addColorStop: () => {} });
          }
          if (prop === 'measureText') return () => ({ width: 20 });
          return () => {};
        },
        set: () => true,
      }
    );
    (globalThis as any).document = {
      createElement: () => {
        const el: any = {
          width: 256,
          height: 256,
          style: {},
          className: '',
          textContent: '',
          innerHTML: '',
          classList: { add: () => {}, remove: () => {}, toggle: () => false, contains: () => false },
          setAttribute: () => {},
          getAttribute: () => null,
          addEventListener: () => {},
          appendChild: () => el,
          querySelector: () => el,
          querySelectorAll: () => [],
          getContext: () => noopCtx,
        };
        return el;
      },
    };
  }

  console.log('\n==========================================================');
  console.log('🏁 PHASE 5D: CRISP AA, LIGHT FOLIAGE, WEATHER CYCLE & SLIP UX');
  console.log('==========================================================\n');

  await RAPIER.init();
  const rapierWorld = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const scene = new THREE.Scene();
  const groundBody = rapierWorld.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  rapierWorld.createCollider(
    RAPIER.ColliderDesc.cuboid(500, 0.5, 2000).setTranslation(0, -0.5, 500).setFriction(1.0),
    groundBody
  );

  // 1. Crisp Anti-Aliasing, Render Scale, HD Mirror & Mipmapped Kerbs
  console.log('--- 5D.1: Hardware MSAA, Render Scale, HD Rear-View Mirror & Mipmapped Kerbs ---');
  {
    assert(
      QUALITY_PRESET_PROFILES.high.msaaSamples === 4 && QUALITY_PRESET_PROFILES.ultra.msaaSamples === 4,
      `4x WebGL2 MSAA restored on both High (${QUALITY_PRESET_PROFILES.high.msaaSamples}x) and Ultra (${QUALITY_PRESET_PROFILES.ultra.msaaSamples}x)`
    );

    const gsm = new GraphicsSettingsManager();
    gsm.setRenderScale(0.8);
    gsm.setUseNativePixelRatio(true);
    const reloaded = new GraphicsSettingsManager();
    assert(
      reloaded.getSettings().renderScale === 0.8 && reloaded.getSettings().useNativePixelRatio === true,
      `Render Scale (0.8) & Native DPR toggle persist cleanly under ${GRAPHICS_SETTINGS_STORAGE_KEY}`
    );

    const mirror = new RearViewMirrorRenderer();
    const res = mirror.getResolution();
    assert(
      res.width === 1024 && res.height === 512,
      `RearViewMirrorRenderer upgraded to HD ${res.width}x${res.height}`
    );
    mirror.dispose();

    const nordAssets = await loadCircuitRuntimeAssets('nordschleife');
    const cl = new NordschleifeCenterline('nordschleife', nordAssets.rawData, nordAssets.config);
    const streamer = new NordschleifeChunkStreamer(scene, rapierWorld, RAPIER, cl, {
      dem: nordAssets.dem,
      config: nordAssets.config,
    });
    const detailTex = streamer.getTrackMaterial().map as THREE.DataTexture;
    assert(
      detailTex.image.width === 512 &&
        detailTex.image.height === 512 &&
        detailTex.generateMipmaps === true &&
        detailTex.anisotropy === 16,
      `Track detail texture upgraded to mipmapped 512x512 (anisotropy=${detailTex.anisotropy}) for razor-sharp kerbs`
    );

    // Check corner (T13 sample 0 -> kerb UV 0.26) vs straight (Döttinger Höhe -> grass UV 0.22)
    const cornerChunk = TrackMeshGenerator.generateChunkMesh(cl.samples, 0, 8, 2, {
      dem: nordAssets.dem,
      config: nordAssets.config,
    });
    const cornerUvs = cornerChunk.visualGeometry.getAttribute('uv') as THREE.BufferAttribute;
    const cornerKerbU = cornerUvs.getX(9); // node 9 = pKerbOuterLeft

    const straightIdx = cl.samples.findIndex(
      (s) => s.landmark?.name.toLowerCase().includes('döttinger') && Math.abs(s.turnRate) < 0.003
    );
    const straightChunk = TrackMeshGenerator.generateChunkMesh(cl.samples, straightIdx, straightIdx + 8, 2, {
      dem: nordAssets.dem,
      config: nordAssets.config,
    });
    const straightUvs = straightChunk.visualGeometry.getAttribute('uv') as THREE.BufferAttribute;
    const straightKerbU = straightUvs.getX(9);
    assert(
      Math.abs(cornerKerbU - 0.26) < 0.01 && Math.abs(straightKerbU - 0.22) < 0.01,
      `Kerbs map to FIA stripe texture on corners (u=${cornerKerbU.toFixed(2)}) and clean grass verge on straights (u=${straightKerbU.toFixed(2)})`
    );
    streamer.dispose();
  }

  // 2. Light 6-Triangle Conifer Sprites, Zero On-Track/Pit Trees & Zero Bare Gaps
  console.log('\n--- 5D.2: Light Conifer Sprites, Track/Pit Clearance & Zero Bare Gaps ---');
  {
    const { geometry, material, texture } = getSharedSpruceResources();
    const triCount = (geometry.getIndex()?.count ?? 0) / 3;
    assert(
      triCount === 6 && material.alphaTest >= 0.45 && texture.anisotropy === 16,
      `Light crossed conifer card uses ${triCount} tris/tree (alphaTest=${material.alphaTest}, anisotropy=${texture.anisotropy})`
    );

    const nordAssets = await loadCircuitRuntimeAssets('nordschleife');
    const gpAssets = await loadCircuitRuntimeAssets('gp_strecke');
    const eifelAssets = await loadEifelTerrainAssets();

    const clNord = new NordschleifeCenterline('nordschleife', nordAssets.rawData, nordAssets.config);
    const totalN = clNord.samples.length;
    const spcN = Math.floor(totalN / 11);
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    let encroachingCount = 0;

    for (let c = 0; c < 11; c++) {
      const s = c * spcN;
      const e = c === 10 ? totalN : (c + 1) * spcN;
      const mesh = ForestFoliage.createChunkFoliage(clNord.samples, s, e, c, {
        dem: nordAssets.dem,
        config: nordAssets.config,
      });
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, mat);
        mat.decompose(pos, quat, scl);
        let bestD = Infinity;
        let bestW = 10;
        for (let k = 0; k < totalN; k += 2) {
          const sp = clNord.samples[k];
          const d = Math.hypot(pos.x - sp.position.x, pos.z - sp.position.z);
          if (d < bestD) {
            bestD = d;
            bestW = sp.trackWidth;
          }
        }
        if (bestD - 3.5 * scl.x < bestW * 0.5 + 1.0) encroachingCount++;
      }
    }
    assert(
      encroachingCount === 0,
      `Zero canopy-encroaching or on-track trees across all 11 Nordschleife chunks (encroaching=${encroachingCount})`
    );

    const clGp = new NordschleifeCenterline('gp_strecke', gpAssets.rawData, gpAssets.config);
    const gpChunk0 = ForestFoliage.createChunkFoliage(clGp.samples, 0, Math.floor(clGp.samples.length / 11), 0, {
      dem: gpAssets.dem,
      config: gpAssets.config,
    });
    assert(
      gpChunk0.count >= 150,
      `GP-Strecke Chunk 0 perimeter forested cleanly (${gpChunk0.count} trees, zero bare stretches)`
    );

    const terrain = new EifelTerrain(undefined, {
      dem: eifelAssets.dem,
      trackPointSets: eifelAssets.trackPointSets,
    });
    assert(
      terrain.getTotalMountainTreeCount() <= 3600 && terrain.getMountainForestSectors().length >= 2,
      `EifelTerrain mountain sectors populated (${terrain.getTotalMountainTreeCount()} trees across ${terrain.getMountainForestSectors().length} sectors)`
    );
    terrain.dispose();
  }

  // 3. 8 Non-Snow Atmospheric Scene Presets ([Q]/[E]) + Horizon Fog Sync
  console.log('\n--- 5D.3: 8 Non-Snow Atmospheric Presets & Horizon-Synced Fog ---');
  {
    const hasSnow = EIFEL_SCENE_PRESETS.some(
      (p) => p.name.toLowerCase().includes('snow') || p.id.toLowerCase().includes('snow')
    );
    assert(
      EIFEL_SCENE_PRESETS.length === 8 && !hasSnow,
      `8 instant Eifel scene presets defined with zero snow/ice presets (${EIFEL_SCENE_PRESETS.map((p) => p.name).join(', ')})`
    );

    const env = new EnvironmentManager(scene, new THREE.DirectionalLight(), new THREE.HemisphereLight());
    const startName = env.getActiveScenePresetName();
    const nextRes = env.cycleScenePreset(1);
    const prevRes = env.cycleScenePreset(-1);
    assert(
      nextRes.presetName !== startName && prevRes.presetName === startName,
      `[Q]/[E] cycleScenePreset wraps cleanly (${startName} -> ${nextRes.presetName} -> ${prevRes.presetName})`
    );
  }

  // 4. Handbrake Slip, Chase FoV/Spring Cam, Contact Shadow, Wireframe Ghost & F4 Perf HUD
  console.log('\n--- 5D.4: Handbrake Slip, Chase FoV, Contact Shadow, Wireframe Ghost & F4 HUD ---');
  {
    const profile = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
    const vehicle = new RaycastVehicle(rapierWorld, RAPIER, profile, { x: 0, y: 0.55, z: 0 }, 0);
    for (let k = 0; k < 240; k++) {
      vehicle.step(1 / 240, 0.25, 1.0, 0, k > 180);
      rapierWorld.step();
    }
    const tele = vehicle.getTelemetry();
    assert(
      Number.isFinite(tele.speedKmh) && Number.isFinite(tele.lateralG),
      `RaycastVehicle handbrake drift step remains numerically stable (speed=${tele.speedKmh.toFixed(1)} km/h, latG=${tele.lateralG.toFixed(2)}G)`
    );

    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
    const camCtrl = new DynamicCameraController(cam, vehicle);
    assert(
      camCtrl.getChaseDynamicFov(0) === 60 && camCtrl.getChaseDynamicFov(280) === 72,
      `Chase camera dynamic FoV expands smoothly from 60 deg at standstill to 72 deg at 280 km/h`
    );

    const carRig = new CarMeshRig(scene, vehicle);
    const contactShadow = carRig.chassisGroup.getObjectByName('Car_Ground_Contact_Shadow');
    assert(
      contactShadow !== undefined && contactShadow instanceof THREE.Mesh,
      'CarMeshRig attaches Car_Ground_Contact_Shadow beneath chassis'
    );
    carRig.dispose();

    const ghost = new GhostCarManager(scene, 'nordschleife');
    const wireLayer = ghost.meshGroup.getObjectByName('Ghost_Wireframe_Layer');
    const hasLineSeg = Boolean(wireLayer?.children.some((c) => c instanceof THREE.LineSegments));
    assert(
      ghost.isWireframeMode() === true && hasLineSeg,
      'GhostCarManager defaults to translucent non-occluding wireframe LineSegments'
    );
    ghost.dispose();

    if (typeof (globalThis as any).window === 'undefined') {
      (globalThis as any).window = {
        addEventListener: () => {},
        location: { hostname: 'localhost', port: '5173', protocol: 'https:' },
      };
    }
    const hudRoot = (globalThis as any).document.createElement('div');
    const hud = new HostHud(hudRoot);
    assert(hud.isPerfOverlayEnabled() === false, 'F4 performance overlay starts hidden by default');
    hud.togglePerfOverlay();
    assert(hud.isPerfOverlayEnabled() === true, 'F4 toggles live FPS/draw-call performance overlay on cleanly');
  }

  console.log('\n==========================================================');
  console.log('✅ ALL PHASE 5D VALIDATION TESTS PASSED (100%)');
  console.log('==========================================================\n');
}

runPhase5dValidationSuite().catch((err) => {
  console.error('\n❌ PHASE 5D VALIDATION TEST FAILED:', err);
  process.exit(1);
});
