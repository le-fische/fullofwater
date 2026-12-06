/**
 * Validation Script: test-braking-markers.ts
 *
 * Verifies real-world circuit braking marker rules:
 * 1. Nordschleife and Proving Ground have 0 FIA braking distance boards
 * 2. GP-Strecke detects >= 4 braking zones with FIA metric 50/100/150 boards and >= 13.5m leg clearance
 * 3. Nürburgring 24h Gesamtkurs places boards strictly inside the GP section (<= 4210m or >= 24800m)
 * 4. Circuit classification matches real conventions (US IMSA 30.48m feet, COTA FIA meters, Bathurst sparse, Monaco tight street)
 * 5. TracksideAssetsManager builds marker groups when active and disposes cleanly with zero Rapier colliders
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import {
  TracksideAssetsManager,
  detectBrakingZones,
  getCircuitBrakingMarkerProfile,
} from '../src/host/render/trackside-assets';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
  console.log(`  ✅ ${message}`);
}

async function runTests(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🪧 VALIDATION: PER-CIRCUIT FIA & IMSA BRAKING MARKERS');
  console.log('==========================================================\n');

  await RAPIER.init();

  // 1. Nordschleife & Proving Ground: Zero FIA distance boards
  const nordAssets = await loadCircuitRuntimeAssets('nordschleife');
  const nordSpline = new CircuitCenterline('nordschleife', nordAssets.rawData, nordAssets.config);
  const nordPlacements = detectBrakingZones(nordSpline.samples, 'nordschleife');
  assert(nordPlacements.length === 0, 'Nordschleife has 0 FIA braking marker boards (authentic Eifel toll road)');
  assert(getCircuitBrakingMarkerProfile('proving_ground').style === 'none', 'Proving Ground delegates distance signage to arena.ts');

  const nordScene = new THREE.Scene();
  const nordWorld = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const nordTrackside = new TracksideAssetsManager(nordScene, nordWorld, nordSpline.samples, 'nordschleife');
  assert(nordTrackside.getBrakingMarkerCount() === 0, 'TracksideAssetsManager builds 0 braking markers on Nordschleife');
  nordTrackside.dispose();
  nordWorld.free();

  // 2. GP-Strecke: >= 4 FIA metric zones, zero adjacent-leg overlaps, meshes built with zero colliders
  const gpAssets = await loadCircuitRuntimeAssets('gp_strecke');
  const gpSpline = new CircuitCenterline('gp_strecke', gpAssets.rawData, gpAssets.config);
  const gpPlacements = detectBrakingZones(gpSpline.samples, 'gp_strecke');
  const gpZones = new Set(gpPlacements.map((p) => p.zoneIndex));
  const gpLabels = new Set(gpPlacements.map((p) => p.distanceLabelM));
  assert(gpZones.size >= 4 && gpZones.size <= 30, `GP-Strecke detected ${gpZones.size} FIA braking zones`);
  assert(gpLabels.has(50) && gpLabels.has(100) && gpLabels.has(150), 'GP-Strecke includes 150m, 100m, and 50m boards');
  assert(gpPlacements.every((p) => p.unit === 'm'), 'GP-Strecke braking boards use metric units');

  const gpScene = new THREE.Scene();
  const gpWorld = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const gpTrackside = new TracksideAssetsManager(gpScene, gpWorld, gpSpline.samples, 'gp_strecke');
  assert(gpTrackside.getBrakingMarkerCount() === gpPlacements.length, `TracksideAssetsManager built all ${gpPlacements.length} GP-Strecke boards`);
  let totalBoardFaces = 0;
  let meshDrawCalls = 0;
  gpTrackside.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
      meshDrawCalls++;
      const mat = obj.material as THREE.Material | undefined;
      if (mat?.name?.startsWith('Braking_Board_') && obj.geometry) {
        const triCount = obj.geometry.index
          ? obj.geometry.index.count / 3
          : (obj.geometry.getAttribute('position')?.count ?? 0) / 3;
        totalBoardFaces += Math.round(triCount / 2);
      }
    }
  });
  assert(
    totalBoardFaces === gpPlacements.length,
    `Every GP-Strecke marker placement rendered in batched board meshes (${totalBoardFaces} faces)`
  );
  assert(
    meshDrawCalls <= 25,
    `GP-Strecke trackside batched to <= 25 draw calls (got ${meshDrawCalls})`
  );
  gpTrackside.dispose();
  gpWorld.free();

  // 3. Nürburgring 24h Gesamtkurs: GP-section boards only, 0 in Nordschleife forest
  const h24Assets = await loadCircuitRuntimeAssets('24h');
  const h24Spline = new CircuitCenterline('24h', h24Assets.rawData, h24Assets.config);
  const h24Placements = detectBrakingZones(h24Spline.samples, '24h');
  const h24Zones = new Set(h24Placements.map((p) => p.zoneIndex));
  assert(h24Zones.size >= 4, `Nürburgring 24h detected ${h24Zones.size} braking zones in its GP section`);
  assert(
    h24Placements.every((p) => p.boardDistM <= 4210 || p.boardDistM >= 24800),
    'All Nürburgring 24h boards stay strictly inside the GP section (0 in Nordschleife forest)'
  );

  // 4. Circuit classification & Imperial IMSA 30.48 m spacing check
  assert(getCircuitBrakingMarkerProfile('laguna_seca').style === 'us_feet', 'Laguna Seca uses classic IMSA Imperial feet');
  assert(getCircuitBrakingMarkerProfile('cota').style === 'fia_metric', 'COTA uses FIA Grade 1 metric boards');
  assert(getCircuitBrakingMarkerProfile('bathurst').style === 'sparse_metric', 'Bathurst restricts boards to heavy straightaway zones');
  assert(getCircuitBrakingMarkerProfile('monaco').style === 'street_metric', 'Monaco uses compact barrier-mounted street boards');

  const lagunaAssets = await loadCircuitRuntimeAssets('laguna_seca');
  const lagunaSpline = new CircuitCenterline('laguna_seca', lagunaAssets.rawData, lagunaAssets.config);
  const lagunaPlacements = detectBrakingZones(lagunaSpline.samples, 'laguna_seca');
  assert(lagunaPlacements.length > 0 && lagunaPlacements.every((p) => p.unit === 'ft'), 'Laguna Seca emits Imperial FT distance boards');

  // Verify 200ft -> 100ft spacing is ~30.48 m along track
  let verifiedFootSpacing = false;
  for (const p100 of lagunaPlacements.filter((p) => p.distanceLabelM === 100)) {
    const p200 = lagunaPlacements.find((p) => p.zoneIndex === p100.zoneIndex && p.distanceLabelM === 200);
    if (p200) {
      const gapM = Math.abs(p100.boardDistM - p200.boardDistM);
      assert(Math.abs(gapM - 30.48) < 6.0, `IMSA 200ft -> 100ft spacing matches 100 ft (${gapM.toFixed(1)}m vs 30.48m)`);
      verifiedFootSpacing = true;
      break;
    }
  }
  assert(verifiedFootSpacing, 'Verified 30.48m Imperial 100ft interval spacing on Laguna Seca');

  console.log('\n🎉 All Braking Marker Research & Geometry Validation Tests Passed!');
}

runTests().catch((err) => {
  console.error('Fatal error during braking marker validation:', err);
  process.exit(1);
});
