import fs from 'node:fs';
import path from 'node:path';
import { CAR_CONTENT } from '../src/common/content-registry';
import { VEHICLE_DATABASE, VehicleRegistry } from '../src/common/vehicle-registry';
import {
  computeRpmBandWeights,
  mergeVehicleAudioManifest,
  resolveVehicleAudioManifest,
} from '../src/common/vehicle-audio';
import { AudioSampleManager } from '../src/host/audio/sample-manager';
import { EngineAudioSynth } from '../src/host/audio/engine-synth';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    throw new Error(message);
  }
  console.log(`  ✅ ${message}`);
}

async function runVehicleAudioSuite(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🔊 PER-CAR AUDIO ARCHITECTURE & RACE-ONLY ROSTER TESTS');
  console.log('==========================================================\n');

  // 1. Verify scrapped non-track, street-legal & Carrera Cup cars are completely removed
  const scrappedIds = [
    'porsche_992_gt3_street',
    'porsche_911_gt3_cup_992',
    'autorickshaw_tuk_tuk',
    'tuk_tuk_turbo_hayabusa',
  ];
  for (const id of scrappedIds) {
    assert(!(id in VEHICLE_DATABASE), `Scrapped vehicle removed from VEHICLE_DATABASE: ${id}`);
    assert(!CAR_CONTENT.some((c) => c.id === id), `Scrapped vehicle removed from CAR_CONTENT: ${id}`);
  }

  const allVehicles = VehicleRegistry.getAllVehicles();
  assert(allVehicles.length === 23, `Race-only roster contains exactly 23 cars (got ${allVehicles.length})`);
  assert(
    allVehicles.every((v) => v.trim === 'race' && (v.category === 'gt' || v.category === 'f1' || v.category === 'prototype')),
    'Every remaining vehicle is a dedicated GT / F1 / Prototype racecar'
  );

  // 2. Verify every vehicle resolves its own unique manifest + distinct same-cylinder signatures
  const seenSignatures = new Set<string>();
  for (const vehicle of allVehicles) {
    const manifest = resolveVehicleAudioManifest(vehicle);
    assert(manifest.vehicleId === vehicle.id, `Manifest vehicleId matches ${vehicle.id}`);
    assert(manifest.drivetrain.gearMeshRatios.length >= 6, `${vehicle.id}: gear mesh ratios populated`);
    const sig = JSON.stringify({
      fb: manifest.engine.fallback,
      dt: manifest.drivetrain,
      sh: manifest.shifts,
      hy: manifest.hybrid,
    });
    assert(!seenSignatures.has(sig), `${vehicle.id}: unique bespoke acoustic signature`);
    seenSignatures.add(sig);
  }

  // Same-cylinder comparisons (multiple V6s and V8s remain strictly distinct)
  const ferrari296 = resolveVehicleAudioManifest(VehicleRegistry.getVehicle('ferrari_296_gt3'));
  const ferrari499p = resolveVehicleAudioManifest(VehicleRegistry.getVehicle('ferrari_499p'));
  const acuraArx06 = resolveVehicleAudioManifest(VehicleRegistry.getVehicle('acura_arx_06'));
  assert(
    ferrari296.engine.fallback.formantHz !== ferrari499p.engine.fallback.formantHz &&
      ferrari499p.engine.fallback.formantHz !== acuraArx06.engine.fallback.formantHz &&
      ferrari296.hybrid.enabled === false &&
      ferrari499p.hybrid.enabled === true,
    'V6 racers (Ferrari 296 GT3 vs 499P vs Acura ARX-06) each retain distinct engine & hybrid signatures'
  );

  const cadillac = resolveVehicleAudioManifest(VehicleRegistry.getVehicle('cadillac_v_series_r'));
  const amgGt3 = resolveVehicleAudioManifest(VehicleRegistry.getVehicle('mercedes_amg_gt3_evo'));
  const corvetteZ06 = resolveVehicleAudioManifest(VehicleRegistry.getVehicle('corvette_z06_gt3_r'));
  assert(
    cadillac.engine.fallback.formantHz !== amgGt3.engine.fallback.formantHz &&
      amgGt3.engine.fallback.formantHz !== corvetteZ06.engine.fallback.formantHz &&
      cadillac.drivetrain.gearMeshTeeth !== amgGt3.drivetrain.gearMeshTeeth,
    'V8 racers (Cadillac V-Series.R vs Mercedes-AMG GT3 vs Corvette Z06) each retain distinct acoustic & drivetrain profiles'
  );

  // 3. Equal-power RPM crossfading math
  const sampleBands = [
    { rpm: 3000, url: '/on_3000.wav' },
    { rpm: 5500, url: '/on_5500.wav' },
    { rpm: 8000, url: '/on_8000.wav' },
  ];
  const atMid = computeRpmBandWeights(4250, sampleBands);
  assert(atMid.length === 2, 'Midpoint RPM blends 2 adjacent sample bands');
  const powerSum = atMid[0].weight * atMid[0].weight + atMid[1].weight * atMid[1].weight;
  assert(Math.abs(powerSum - 1.0) < 1e-6, `Equal-power blend squares sum to 1.0 (got ${powerSum.toFixed(6)})`);
  assert(
    Math.abs(atMid[0].playbackRate - 4250 / 3000) < 1e-4 &&
      Math.abs(atMid[1].playbackRate - 4250 / 5500) < 1e-4,
    'Playback rates track RPM ratios cleanly'
  );

  // 4. Per-car audio.json manifest override merge
  const rsrJsonPath = path.resolve(process.cwd(), 'public/assets/cars/porsche_911_rsr_19_992/audio.json');
  assert(fs.existsSync(rsrJsonPath), 'Template audio.json exists for porsche_911_rsr_19_992');
  const rsrJson = JSON.parse(fs.readFileSync(rsrJsonPath, 'utf8'));
  const rsrMerged = mergeVehicleAudioManifest(
    resolveVehicleAudioManifest(VehicleRegistry.getVehicle('porsche_911_rsr_19_992')),
    {
      ...rsrJson,
      engine: {
        ...rsrJson.engine,
        onThrottleSamples: [{ rpm: 4500, url: '/assets/cars/porsche_911_rsr_19_992/audio/on_4500.wav' }],
        revUpSamples: ['/assets/cars/porsche_911_rsr_19_992/audio/rev_up.wav'],
      },
    }
  );
  assert(
    rsrMerged.engine.onThrottleSamples.length === 1 &&
      rsrMerged.engine.revUpSamples.length === 1 &&
      rsrMerged.shifts.dogRingClashHz === 2450,
    'mergeVehicleAudioManifest cleanly merges JSON sample bands while preserving car spec fields'
  );

  // 5. AudioSampleManager & EngineAudioSynth headless wiring
  const mgr = new AudioSampleManager();
  mgr.setVehicleEntry(VehicleRegistry.getVehicle('ferrari_499p'));
  assert(mgr.getManifest().vehicleId === 'ferrari_499p' && mgr.getManifest().hybrid.enabled === true,
    'AudioSampleManager updates active manifest per car cleanly in headless mode');

  const synth = new EngineAudioSynth();
  synth.setVehicleProfile(VehicleRegistry.getVehicle('porsche_911_rsr_19_992'));
  assert(synth.getManifest().vehicleId === 'porsche_911_rsr_19_992',
    'EngineAudioSynth exposes per-car manifest cleanly before Web Audio context init');

  console.log('\n==========================================================');
  console.log('✅ ALL PER-CAR AUDIO & RACE ROSTER TESTS PASSED (100%)');
  console.log('==========================================================\n');
}

runVehicleAudioSuite().catch((err) => {
  console.error('\n❌ Audio Test Suite Failed:', err);
  process.exit(1);
});
