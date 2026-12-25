import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { loadCircuitCenterlineData } from '../src/host/streaming/circuit-loader';
import { buildTrackHologramAsset } from '../src/host/render/track-hologram';
import { getCircuitDefinition } from '../src/common/circuit-registry';
import { TRACK_CONTENT, getVisibleTrackContent, isDevOnlyTrack } from '../src/common/content-registry';
import trackHologramPreviews from '../src/common/track-hologram-previews.json';
import { SINGLEPLAYER_STAGE_ORDER } from '../src/host/ui/main-menu';

async function runStagedMenuTests(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🧪 STAGED MENU & TRACK HOLOGRAM VALIDATION');
  console.log('==========================================================\n');

  // 1. Pre-baked synchronous track hologram previews for ALL 27 circuits
  console.log('--- Step 1: Pre-baked Synchronous Track Holograms (All 27 Circuits) ---');
  const previewMap = trackHologramPreviews as Record<string, { total: number; points: number[][] }>;
  for (const track of TRACK_CONTENT) {
    const def = getCircuitDefinition(track.id);
    const preview = previewMap[def.id];
    assert(preview && preview.points.length >= 180, `${track.id} prebaked preview exists (pts=${preview?.points?.length})`);
    const prebakedAsset = buildTrackHologramAsset(
      def.id,
      { name: def.name, step: preview.total / preview.points.length, total: preview.total, points: preview.points, segments: [] },
      def.racingDirection
    );
    assert(prebakedAsset.pins.length >= 5, `${track.id} prebaked hologram builds >=5 pins`);
    prebakedAsset.dispose();
  }
  console.log(`  ✅ All ${TRACK_CONTENT.length} circuits in TRACK_CONTENT build synchronously from inlined previews`);

  // 2. Centerline loading across diverse circuits including procedural proving_ground
  console.log('\n--- Step 2: Lightweight Centerline Loader across key circuits ---');
  const testCircuits = [
    'nordschleife',
    'yas_marina',
    'spa_francorchamps',
    'monza',
    'red_bull_ring',
    'monaco',
    '24h',
    'proving_ground',
  ];

  for (const id of testCircuits) {
    const raw = await loadCircuitCenterlineData(id);
    assert(raw.points.length >= 64, `${id} has at least 64 centerline points (got ${raw.points.length})`);
    assert(raw.total > 1000, `${id} has valid positive circuit length (got ${raw.total})`);

    const def = getCircuitDefinition(id);
    const asset = buildTrackHologramAsset(def.id, raw, def.racingDirection);

    assert.equal(asset.circuitId, def.id, `${id} hologram circuitId matches normalized definition`);
    assert(asset.pins.length >= 5, `${id} generates at least 5 callout pins (got ${asset.pins.length})`);
    assert(asset.pins.every((p) => p.id.startsWith(`${def.id}_`)), `${id} scopes all pin IDs by circuitId to prevent DOM cache collisions`);
    const sfPin = asset.pins.find((p) => p.isStartFinish);
    assert(sfPin && sfPin.code === 'S/F', `${id} includes dedicated S/F start/finish pin`);

    // Check normalized XZ bounds & finite vertices
    let meshCount = 0;
    asset.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        meshCount++;
        const posAttr = obj.geometry.getAttribute('position');
        assert(posAttr && posAttr.count > 0, `${id} mesh ${obj.name} has non-empty positions`);
        for (let i = 0; i < Math.min(posAttr.count, 50); i++) {
          assert(Number.isFinite(posAttr.getX(i)), `${id} finite X`);
          assert(Number.isFinite(posAttr.getY(i)), `${id} finite Y`);
          assert(Number.isFinite(posAttr.getZ(i)), `${id} finite Z`);
        }
      }
    });
    assert(meshCount >= 5, `${id} builds echo, skirt, halo, core, and pin dot meshes`);

    // Confirm elevation drop produces vertical relief on Nordschleife/Spa vs flat on Proving Ground
    const box = new THREE.Box3().setFromObject(asset.group);
    const maxHoriz = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z));
    assert(maxHoriz <= 4.3 && maxHoriz >= 1.5, `${id} normalized XZ span stays framed cleanly (max=${maxHoriz.toFixed(2)})`);
    if (id === 'nordschleife' || id === 'spa_francorchamps' || id === 'red_bull_ring') {
      assert(box.max.y > 0.5, `${id} retains visible 3D elevation relief in hologram (maxY=${box.max.y.toFixed(2)})`);
    }

    asset.dispose();
    console.log(`  ✅ ${id}: ${raw.points.length} raw pts -> ${asset.pins.length} pins, boxY=[${box.min.y.toFixed(2)}, ${box.max.y.toFixed(2)}]`);
  }

  // 2. Stage ordering & isolated car-backdrop contracts
  console.log('\n--- Step 2: Staged UI & Isolated Car Backdrop Contracts ---');
  assert.deepEqual(SINGLEPLAYER_STAGE_ORDER, ['track', 'car', 'session']);

  const menuSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/ui/main-menu.ts'), 'utf-8');
  const stageSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/render/showroom-stage.ts'), 'utf-8');
  const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/main.ts'), 'utf-8');
  const hologramSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/render/track-hologram.ts'), 'utf-8');

  const emojiRegex = /[\u{1F300}-\u{1FAFF}]/u;
  assert(!emojiRegex.test(menuSrc) && !emojiRegex.test(hologramSrc), 'Zero emoji characters in MainMenu and TrackHologram');

  assert(
    stageSrc.includes("this.carStudioGroup.visible = mode === 'car'") &&
      stageSrc.includes("this.trackBackdropGroup.visible = mode === 'track'") &&
      stageSrc.includes("this.modeBackdropGroup.visible = mode === 'mode'") &&
      stageSrc.includes("this.conditionsBackdropGroup.visible = mode === 'conditions'"),
    'ShowroomStage strictly isolates 3D car studio group to car/landing/paddock stages'
  );

  assert(
    menuSrc.includes('id="track-hologram-labels"') &&
      menuSrc.includes('data-sp-stage') &&
      menuSrc.includes('id="stage-next-btn"') &&
      menuSrc.includes('id="stage-prev-btn"') &&
      menuSrc.includes('handleEnterKey') &&
      menuSrc.includes('handleEscapeBack'),
    'MainMenu implements 3-stage navigation, pin overlay, Enter progression, and Escape step-back'
  );

  assert(
    mainSrc.includes('onStageModeChanged:') &&
      mainSrc.includes('onTrackPreviewChanged:') &&
      mainSrc.includes('onModePreviewChanged:') &&
      mainSrc.includes('onConditionsPreviewChanged:') &&
      mainSrc.includes('setOnTrackPinsProjected') &&
      mainSrc.includes('this.mainMenu.handleEnterKey()') &&
      mainSrc.includes('this.mainMenu.handleEscapeBack()'),
    'HostApp wires stage callbacks, pin projection loop, and staged Enter/Escape navigation'
  );

  // 3. Developer-only gating for Proving Ground across UI selectors
  console.log('\n--- Step 3: Developer-Only Gating for Proving Ground ---');
  const publicTracks = getVisibleTrackContent(false);
  const devTracks = getVisibleTrackContent(true);
  assert.equal(publicTracks.length, TRACK_CONTENT.length - 1, 'Public track list omits Proving Ground');
  assert(!publicTracks.some((t) => t.id === 'proving_ground'), 'Proving Ground excluded for non-dev players');
  assert.equal(devTracks.length, TRACK_CONTENT.length, 'Developer track list includes all tracks');
  assert(devTracks.some((t) => t.id === 'proving_ground'), 'Proving Ground visible for dev accounts');
  assert.equal(isDevOnlyTrack('proving_ground'), true, 'isDevOnlyTrack flags proving_ground');
  assert.equal(isDevOnlyTrack('nordschleife'), false, 'isDevOnlyTrack leaves Nordschleife public');

  const hudSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/render/hud.ts'), 'utf-8');
  const lobbySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/host/net/webrtc-lobby.ts'), 'utf-8');
  assert(
    menuSrc.includes('getVisibleTrackContent') &&
      hudSrc.includes('track.devOnly') &&
      lobbySrc.includes('getVisibleTrackContent(this.isDeveloper)'),
    'MainMenu, HostHud, and WebRTCMultiplayerLobby all filter dev-only tracks'
  );
  console.log(`  ✅ Proving Ground restricted to developer accounts (${publicTracks.length} public / ${devTracks.length} dev tracks)`);

  console.log('\n==========================================================');
  console.log('✅ ALL STAGED MENU VALIDATION TESTS PASSED (100%)');
  console.log('==========================================================\n');
}

runStagedMenuTests().catch((err) => {
  console.error('\n❌ STAGED MENU TEST FAILED:', err);
  process.exit(1);
});
