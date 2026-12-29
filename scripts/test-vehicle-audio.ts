import { decodeGrains, recordedPorsche } from '../src/host/audio/onboard-grains';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { CAR_CONTENT } from '../src/common/content-registry';
import { VEHICLE_DATABASE, VehicleRegistry } from '../src/common/vehicle-registry';
import {
  buildWorkletVehicleConfig,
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
  assert(allVehicles.length === 36, `Race-only roster contains exactly 36 cars (got ${allVehicles.length})`);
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
    // The shared 2026 F1 preset intentionally uses the same power unit bank.
    if (vehicle.category==='f1') {
      assert(manifest.engine.firingOrdersPerRev===3 && manifest.hybrid.enabled,
        vehicle.id+' uses the hybrid V6 preset');
    } else assert(!seenSignatures.has(sig), `${vehicle.id}: unique bespoke acoustic signature`);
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
  const rsrManifest = synth.getManifest();
  assert(
    rsrManifest.vehicleId === 'porsche_911_rsr_19_992' &&
      rsrManifest.engine.fallback.harmonicMultipliers[1] === 1.5 &&
      rsrManifest.drivetrain.lowPassCutoffHz >= 5000,
    'Porsche 911 RSR-19 exposes calibrated 4.2L flat-6 boxer harmonics and wide transaxle whine headroom'
  );

  const cockpitMix = synth.getCameraAudioMix(true);
  const chaseMix = synth.getCameraAudioMix(false);
  assert(
    cockpitMix.engineScale === 1.0 &&
      cockpitMix.subBassScale === 1.0 &&
      cockpitMix.transmissionScale === 1.0 &&
      cockpitMix.windMix === 0.0 &&
      chaseMix.engineScale === 1.0 &&
      chaseMix.subBassScale === 1.0 &&
      chaseMix.transmissionScale === 1.0 &&
      chaseMix.windMix === 1.0,
    'Chase camera preserves 100% of onboard engine & gearbox audio while adding exterior aerodynamic wind'
  );

  // 6. Verify 23-car AudioWorklet physical engine & waveguide topology configs
  for (const vehicle of allVehicles) {
    const manifest = resolveVehicleAudioManifest(vehicle);
    const wCfg = buildWorkletVehicleConfig(manifest, vehicle.audioProfile);
    assert(
      wCfg.firingAnglesDeg.length === wCfg.cylinders &&
        wCfg.cylinderBanks.length === wCfg.cylinders &&
        wCfg.firingAnglesDeg.every((a) => a >= 0 && a < 720) &&
        Math.abs(wCfg.headerFeedback) <= 0.42 &&
        Math.abs(wCfg.collectorFeedback) <= 0.46 &&
        wCfg.headerLeftMs > 1.0 &&
        wCfg.headerRightMs > 1.0 &&
        wCfg.collectorMs > 1.5,
      `${vehicle.id}: valid physical firing table (${wCfg.cylinders} cyl) & stable waveguide feedback`
    );
  }

  const rsrWorkletCfg = buildWorkletVehicleConfig(
    rsrManifest,
    VehicleRegistry.getVehicle('porsche_911_rsr_19_992').audioProfile
  );
  assert(
    rsrWorkletCfg.cylinders === 6 &&
      rsrWorkletCfg.cylinderBanks.join(',') === '0,1,0,1,0,1' &&
      rsrWorkletCfg.turboFactor === 0 &&
      rsrWorkletCfg.micCrunchDrive >= 1.4,
    'Porsche 911 RSR-19 worklet config uses flat-6 alternating banks, zero turbo, and Driver\'s Eye preamp crunch'
  );

  const amgWorkletCfg = buildWorkletVehicleConfig(
    amgGt3,
    VehicleRegistry.getVehicle('mercedes_amg_gt3_evo').audioProfile
  );
  const z06WorkletCfg = buildWorkletVehicleConfig(
    corvetteZ06,
    VehicleRegistry.getVehicle('corvette_z06_gt3_r').audioProfile
  );
  const r8WorkletCfg = buildWorkletVehicleConfig(
    resolveVehicleAudioManifest(VehicleRegistry.getVehicle('audi_r8_lms_gt3_evo2')),
    VehicleRegistry.getVehicle('audi_r8_lms_gt3_evo2').audioProfile
  );
  assert(
    amgWorkletCfg.cylinderBanks.join(',') !== z06WorkletCfg.cylinderBanks.join(',') &&
      r8WorkletCfg.cylinders === 10 &&
      r8WorkletCfg.firingAnglesDeg.length === 10,
    'Cross-plane V8 (AMG GT3), flat-plane V8 (Corvette Z06), and odd-fire V10 (Audi R8) retain distinct crank/bank topologies'
  );

  // 7. Headless AudioWorklet DSP smoke & stability test (public/audio/engine-worklet.js)
  const workletPath = path.resolve(process.cwd(), 'public/audio/engine-worklet.js');
  assert(fs.existsSync(workletPath), 'AudioWorklet DSP module exists at public/audio/engine-worklet.js');
  const workletSource = fs.readFileSync(workletPath, 'utf8');

  let RegisteredProcessorCtor: any = null;
  const mockSandbox: Record<string, any> = {
    Math,
    Float32Array,
    Array,
    Number,
    Boolean,
    sampleRate: 48000,
    AudioWorkletProcessor: class {
      port = {
        onmessage: null as ((ev: { data: any }) => void) | null,
        postMessage: () => {},
      };
    },
    registerProcessor: (name: string, ctor: any) => {
      if (name === 'engine-physics-processor') {
        RegisteredProcessorCtor = ctor;
      }
    },
  };
  vm.runInNewContext(workletSource, mockSandbox, { filename: 'engine-worklet.js' });
  assert(RegisteredProcessorCtor !== null, 'Registered engine-physics-processor class in AudioWorklet sandbox');

  const proc = new RegisteredProcessorCtor();
  proc.port.onmessage?.({ data: { type: 'configure', config: rsrWorkletCfg } });

  const renderCondition = (
    blocks: number,
    params: {
      rpm: number;
      throttle: number;
      speedKmh: number;
      gear: number;
      gearMeshMultiplier: number;
      slipAmount: number;
      clutchInput: number;
      engineGain: number;
      transGain: number;
      fxGain: number;
      isShifting: number;
      isDownshiftBlip: number;
      useExternalEngineSamples: number;
    }
  ): { rms: number; peak: number; lowRms: number } => {
    const paramArrays: Record<string, Float32Array> = {
      rpm: new Float32Array([params.rpm]),
      throttle: new Float32Array([params.throttle]),
      speedKmh: new Float32Array([params.speedKmh]),
      gear: new Float32Array([params.gear]),
      gearMeshMultiplier: new Float32Array([params.gearMeshMultiplier]),
      slipAmount: new Float32Array([params.slipAmount]),
      clutchInput: new Float32Array([params.clutchInput]),
      engineGain: new Float32Array([params.engineGain]),
      transGain: new Float32Array([params.transGain]),
      fxGain: new Float32Array([params.fxGain]),
      isShifting: new Float32Array([params.isShifting]),
      isDownshiftBlip: new Float32Array([params.isDownshiftBlip]),
      useExternalEngineSamples: new Float32Array([params.useExternalEngineSamples]),
    };

    const lpAlpha = 1.0 - Math.exp((-2 * Math.PI * 500) / 48000);
    let lpState = 0;
    let sumSq = 0;
    let lowSumSq = 0;
    let count = 0;
    let peak = 0;
    for (let b = 0; b < blocks; b++) {
      const outL = new Float32Array(128);
      const outR = new Float32Array(128);
      proc.process([], [[outL, outR]], paramArrays);
      for (let i = 0; i < 128; i++) {
        const sL = outL[i];
        const sR = outR[i];
        if (!Number.isFinite(sL) || !Number.isFinite(sR) || Math.abs(sL) > 1.0 || Math.abs(sR) > 1.0) {
          throw new Error(`Invalid DSP sample (${sL}, ${sR}) at block ${b}, idx ${i}`);
        }
        peak = Math.max(peak, Math.abs(sL), Math.abs(sR));
        const mono = 0.5 * (sL + sR);
        lpState += (mono - lpState) * lpAlpha;
        lowSumSq += lpState * lpState;
        sumSq += sL * sL + sR * sR;
        count += 2;
      }
    }
    return {
      rms: Math.sqrt(sumSq / Math.max(1, count)),
      lowRms: Math.sqrt(lowSumSq / Math.max(1, count / 2)),
      peak,
    };
  };

  const valkyrie=VehicleRegistry.getVehicle('aston_martin_valkyrie_lmh');
  proc.port.onmessage({data:{type:'configure',config:buildWorkletVehicleConfig(resolveVehicleAudioManifest(valkyrie),valkyrie.audioProfile)}});
  const donor = 'prototype_v12';
  const donorBytes = fs.readFileSync('public/assets/audio/grains/' + donor + '.bin');
  proc.port.onmessage({data:{type:'grains',vehicleId:valkyrie.id,bank:decodeGrains(Uint8Array.from(donorBytes).buffer,donor)}});
  const levels=Array.from({length:15},()=>renderCondition(30,{
    rpm:6800,throttle:.85,speedKmh:200,gear:5,gearMeshMultiplier:1.2,
    slipAmount:0,clutchInput:0,engineGain:.8,transGain:0,fxGain:0,isShifting:0,
    isDownshiftBlip:0,useExternalEngineSamples:0,
  }).rms).slice(3);
  assert(Math.min(...levels)>.02 && Math.max(...levels)/Math.min(...levels)<1.45,'Steady V12 worklet level over 80 ms windows');
  for (const id of ['lexus_rc_f_gt3','lamborghini_huracan_gt3_evo2','ford_mustang_gt3','mercedes_amg_gt3_evo','porsche_911_rsr_19_992']) {
    const engine=resolveVehicleAudioManifest(VehicleRegistry.getVehicle(id)).engine;
    assert(!engine.onThrottleSamples.length && !engine.offThrottleSamples.length,
      id+' runs without onboard loops');
  }
  proc.port.onmessage({data:{type:'reset'}});
  proc.port.onmessage({data:{type:'configure',config:rsrWorkletCfg}});
  const wavBank = fs.readFileSync('public/assets/audio/grains/' + recordedPorsche + '.bin');
  const bank = decodeGrains(Uint8Array.from(wavBank).buffer, recordedPorsche);
  proc.port.onmessage({data:{type:'grains',vehicleId:recordedPorsche,bank}});
  const idleStats = renderCondition(30, {
    rpm: 1800, throttle: 0.05, speedKmh: 0, gear: 0, gearMeshMultiplier: 1.0,
    slipAmount: 0, clutchInput: 0, engineGain: 0.8, transGain: 0.5, fxGain: 0.7,
    isShifting: 0, isDownshiftBlip: 0, useExternalEngineSamples: 0,
  });
  const wotStats = renderCondition(40, {
    rpm: 8600, throttle: 1.0, speedKmh: 220, gear: 4, gearMeshMultiplier: 1.22,
    slipAmount: 0.1, clutchInput: 0, engineGain: 0.8, transGain: 0.5, fxGain: 0.7,
    isShifting: 0, isDownshiftBlip: 0, useExternalEngineSamples: 0,
  });
  const wotWarmthRatio = wotStats.lowRms / Math.max(1e-6, wotStats.rms);
  proc.port.onmessage?.({
    data: {
      type: 'shift', isDownshift: false, cutMs: 42, upshiftPopGain: 0.38,
      downshiftBlipGain: 0.44, dogRingClashHz: 2450, pneumaticHissGain: 0.24,
      fxScale: 0.7, playedSample: false,
    },
  });
  const shiftStats = renderCondition(20, {
    rpm: 7100, throttle: 1.0, speedKmh: 225, gear: 5, gearMeshMultiplier: 1.30,
    slipAmount: 0.05, clutchInput: 0, engineGain: 0.8, transGain: 0.5, fxGain: 0.7,
    isShifting: 1, isDownshiftBlip: 0, useExternalEngineSamples: 0,
  });
  // Throttle-lift overrun gargle transition (1.0 -> 0.0 at 5400 RPM)
  renderCondition(8, {
    rpm: 5400, throttle: 1.0, speedKmh: 140, gear: 3, gearMeshMultiplier: 1.15,
    slipAmount: 0.0, clutchInput: 0, engineGain: 0.8, transGain: 0.5, fxGain: 0.7,
    isShifting: 0, isDownshiftBlip: 0, useExternalEngineSamples: 0,
  });
  const gargleLiftStats = renderCondition(45, {
    rpm: 5300, throttle: 0.0, speedKmh: 140, gear: 3, gearMeshMultiplier: 1.15,
    slipAmount: 0.02, clutchInput: 0, engineGain: 0.8, transGain: 0.5, fxGain: 0.7,
    isShifting: 0, isDownshiftBlip: 0, useExternalEngineSamples: 0,
  });
  const overrunStats = renderCondition(40, {
    rpm: 7200, throttle: 0.0, speedKmh: 180, gear: 4, gearMeshMultiplier: 1.22,
    slipAmount: 0.05, clutchInput: 0, engineGain: 0.8, transGain: 0.5, fxGain: 0.7,
    isShifting: 0, isDownshiftBlip: 0, useExternalEngineSamples: 0,
  });

  assert(
    idleStats.rms > 0.005 && wotStats.rms > 0.02 && wotStats.rms <= 0.45 && shiftStats.rms > 0.01 &&
      overrunStats.rms > 0.015 && gargleLiftStats.rms > 0.02 &&
      wotStats.rms > idleStats.rms &&
      wotWarmthRatio >= 0.35,
    `Headless AudioWorklet DSP stable, weighty & gargly (Idle=${idleStats.rms.toFixed(4)}, WOT=${wotStats.rms.toFixed(4)}, WarmthRatio(<500Hz)=${wotWarmthRatio.toFixed(3)}, LiftGargle=${gargleLiftStats.rms.toFixed(4)}, Overrun=${overrunStats.rms.toFixed(4)})`
  );

  console.log('\n==========================================================');
  console.log('✅ ALL PER-CAR AUDIO & RACE ROSTER TESTS PASSED (100%)');
  console.log('==========================================================\n');
}

runVehicleAudioSuite().catch((err) => {
  console.error('\n❌ Audio Test Suite Failed:', err);
  process.exit(1);
});
