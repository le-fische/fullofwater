import coverage from './grain-banks.json';
import type { VehicleAudioManifest } from './vehicle-audio';

export const recordedPorsche = 'porsche_911_rsr_19_992';

export function onboardBank(manifest: VehicleAudioManifest) {
  const donor = manifest.orderFamily === 'gt3_flat6' ? recordedPorsche :
    manifest.vehicleId === 'aston_martin_valkyrie_lmh' ? 'prototype_v12' : manifest.orderFamily;
  for (const id of [manifest.vehicleId, donor]) {
    if (id && Object.hasOwn(coverage, id)) return id as keyof typeof coverage;
  }
  return undefined;
}

export function recordingConfig(manifest: VehicleAudioManifest, cylinders: number) {
  const key = onboardBank(manifest);
  if (!key) return undefined;
  // The offline phase clock fixes the recorded firing ridge at this frequency.
  const hz = key === 'prototype_v12' || key === 'gt3_v10' || key === 'f1_v6t_hybrid' ? 600 : 400;
  const reference = manifest.vehicleId === recordedPorsche;
  // Approximate spectral rolloff on lift, in Hz. Use the catalog's intake
  // resonance where no useful comparable recording was available.
  const liftHz = liftCornerHz[manifest.vehicleId] ?? manifest.engine.fallback.intakeResonanceHz;
  return {
    reference,
    liftHz: Math.max(480, Math.min(1900, liftHz)),
    referenceRpm: hz * 120 / cylinders,
    cycle: 24000 * cylinders / hz,
    whinePitch: reference ? 1 : manifest.drivetrain.gearMeshTeeth / 32,
    shiftPitch: reference ? 1 : Math.sqrt(manifest.engine.redlineRpm / 9000),
  };
}

// Rounded high-energy bandwidths from road-car references. These set only
// the lift filter, never the pitch or the full-throttle recording.
const liftCornerHz: Record<string, number> = {
  aston_martin_valkyrie_lmh: 1270,
  cadillac_v_series_r: 840,
  ford_mustang_gt3: 760,
  lamborghini_huracan_gt3_evo2: 1070,
  aston_martin_vantage_gt3_evo: 500,
  bmw_m4_gt3: 480,
};
