import { recordingConfig } from './recorded-audio';
import type { VehicleAudioProfile, VehicleCatalogEntry } from './vehicle-registry';

export interface RpmSampleBand {
  rpm: number;
  url: string;
  gain?: number;
}

export interface VehicleEngineFallbackSpec {
  harmonicMultipliers: [number, number, number];
  harmonicWeights: [number, number, number];
  subWeight: number;
  waveshaperDrive: number;
  formantHz: number;
  formantQ: number;
  intakeResonanceHz: number;
  overrunCrackleGain: number;
  revUpGain: number;
  revDownGain: number;
}

export interface VehicleEngineAudioSpec {
  idleRpm: number;
  redlineRpm: number;
  limiterRpm: number;
  firingOrdersPerRev: number;
  onThrottleSamples: RpmSampleBand[];
  offThrottleSamples: RpmSampleBand[];
  revUpSamples: string[];
  revDownSamples: string[];
  fallback: VehicleEngineFallbackSpec;
}

export interface VehicleDrivetrainAudioSpec {
  whineSampleUrl?: string;
  whineReferenceRpm?: number;
  gearMeshTeeth: number;
  gearMeshRatios: number[];
  diffWhineRatio: number;
  straightCutGain: number;
  overrunChatterGain: number;
  lowPassCutoffHz: number;
}

export interface VehicleShiftAudioSpec {
  upshiftSamples: string[];
  downshiftSamples: string[];
  ignitionCutMs: number;
  upshiftPopGain: number;
  downshiftBlipGain: number;
  dogRingClashHz: number;
  pneumaticHissGain: number;
}

export interface VehicleHybridAudioSpec {
  enabled: boolean;
  deploySampleUrl?: string;
  regenSampleUrl?: string;
  baseFreqHz: number;
  maxFreqHz: number;
  deployGain: number;
  regenGain: number;
}

export interface VehicleIgnitionAudioSpec {
  starterSampleUrl?: string;
  crankHz: number;
  flareRpm: number;
}

export interface VehicleAudioManifest {
  version: 1;
  orderFamily?: AudioFamilyKey;
  vehicleId: string;
  displayName: string;
  engine: VehicleEngineAudioSpec;
  drivetrain: VehicleDrivetrainAudioSpec;
  shifts: VehicleShiftAudioSpec;
  hybrid: VehicleHybridAudioSpec;
  ignition: VehicleIgnitionAudioSpec;
}

export interface DeepPartialManifest {
  version?: 1;
  vehicleId?: string;
  displayName?: string;
  engine?: Partial<Omit<VehicleEngineAudioSpec, 'fallback'>> & {
    fallback?: Partial<VehicleEngineFallbackSpec>;
  };
  drivetrain?: Partial<VehicleDrivetrainAudioSpec>;
  shifts?: Partial<VehicleShiftAudioSpec>;
  hybrid?: Partial<VehicleHybridAudioSpec>;
  ignition?: Partial<VehicleIgnitionAudioSpec>;
}

export interface RpmBandWeight {
  index: number;
  weight: number;
  playbackRate: number;
}

/**
 * Equal-power crossfade across sorted RPM sample bands with bounded pitch-shifting.
 * Guarantees sum(weight^2) == 1 across overlapping bands for constant perceptual loudness.
 */
export function computeRpmBandWeights(
  rpm: number,
  bands: readonly RpmSampleBand[]
): RpmBandWeight[] {
  if (!bands || bands.length === 0) return [];
  const safeRpm = Math.max(400, rpm);
  const clampRate = (rate: number) => Math.max(0.55, Math.min(1.85, rate));
  const smoothstep01 = (t: number) => {
    const u = Math.max(0, Math.min(1, (t - 0.15) / 0.70));
    return u * u * (3 - 2 * u);
  };

  if (bands.length === 1) {
    return [
      {
        index: 0,
        weight: 1.0,
        playbackRate: clampRate(safeRpm / Math.max(400, bands[0].rpm)),
      },
    ];
  }

  const ordered = bands
    .map((band, origIndex) => ({ band, origIndex }))
    .sort((a, b) => a.band.rpm - b.band.rpm);

  if (safeRpm <= ordered[0].band.rpm) {
    return [
      {
        index: ordered[0].origIndex,
        weight: 1.0,
        playbackRate: clampRate(safeRpm / Math.max(400, ordered[0].band.rpm)),
      },
    ];
  }

  const last = ordered[ordered.length - 1];
  if (safeRpm >= last.band.rpm) {
    return [
      {
        index: last.origIndex,
        weight: 1.0,
        playbackRate: clampRate(safeRpm / Math.max(400, last.band.rpm)),
      },
    ];
  }

  for (let i = 0; i < ordered.length - 1; i++) {
    const low = ordered[i];
    const high = ordered[i + 1];
    if (safeRpm >= low.band.rpm && safeRpm <= high.band.rpm) {
      const span = Math.max(1, high.band.rpm - low.band.rpm);
      const t = (safeRpm - low.band.rpm) / span;
      // Raised-cosine plateau around each band center avoids dual-voice comb-filtering
      // at steady RPM while staying equal-power (sum(w^2) === 1.0) and symmetric at t = 0.5.
      const angle = smoothstep01(t) * (Math.PI * 0.5);
      return [
        {
          index: low.origIndex,
          weight: Math.cos(angle),
          playbackRate: clampRate(safeRpm / Math.max(400, low.band.rpm)),
        },
        {
          index: high.origIndex,
          weight: Math.sin(angle),
          playbackRate: clampRate(safeRpm / Math.max(400, high.band.rpm)),
        },
      ];
    }
  }

  return [];
}

/**
 * Distinct, per-vehicle audio signatures for all 23 track-only racecars.
 * Every chassis gets independent harmonic structure, exhaust formant resonance,
 * transient rev-up/rev-down gains, gearbox mesh tooth count/ratios, shift acoustics,
 * and hybrid MGU/battery sound parameters—never shared V6/V8/V10 templates.
 */
export const VEHICLE_AUDIO_MANIFESTS: Record<string, DeepPartialManifest> = {
  porsche_911_rsr_19_992: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        // 4.2L flat-6 boxer combustion: 3.0, 4.5 (1.5x), 6.0 (2.0x) orders + rich intake & overrun
        harmonicMultipliers: [1.0, 1.5, 2.0],
        harmonicWeights: [1.0, 0.68, 0.56],
        subWeight: 0.54,
        waveshaperDrive: 16,
        formantHz: 1850,
        formantQ: 2.4,
        intakeResonanceHz: 620,
        overrunCrackleGain: 0.48,
        revUpGain: 0.36,
        revDownGain: 0.28,
      },
    },
    drivetrain: {
      gearMeshTeeth: 32,
      gearMeshRatios: [1.0, 1.08, 1.15, 1.22, 1.30, 1.38],
      diffWhineRatio: 11.4,
      straightCutGain: 0.92,
      overrunChatterGain: 0.78,
      lowPassCutoffHz: 5400,
    },
    shifts: {
      ignitionCutMs: 42,
      upshiftPopGain: 0.38,
      downshiftBlipGain: 0.44,
      dogRingClashHz: 2450,
      pneumaticHissGain: 0.24,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 112, flareRpm: 3400 },
  },

  redbull_rb22_2026: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.0],
        harmonicWeights: [0.96, 0.54, 0.42],
        subWeight: 0.30,
        waveshaperDrive: 15,
        formantHz: 1780,
        formantQ: 2.35,
        intakeResonanceHz: 1180,
        overrunCrackleGain: 0.16,
        revUpGain: 0.32,
        revDownGain: 0.20,
      },
    },
    drivetrain: {
      gearMeshTeeth: 24,
      gearMeshRatios: [1.0, 1.05, 1.10, 1.15, 1.20, 1.25, 1.30, 1.35],
      diffWhineRatio: 14.46,
      straightCutGain: 0.68,
      overrunChatterGain: 0.44,
      lowPassCutoffHz: 4800,
    },
    shifts: {
      ignitionCutMs: 14,
      upshiftPopGain: 0.14,
      downshiftBlipGain: 0.30,
      dogRingClashHz: 2950,
      pneumaticHissGain: 0.12,
    },
    hybrid: { enabled: true, baseFreqHz: 320, maxFreqHz: 2450, deployGain: 0.24, regenGain: 0.28 },
    ignition: { crankHz: 185, flareRpm: 6800 },
  },

  porsche_963_lmdh: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.0],
        harmonicWeights: [1.0, 0.78, 0.42],
        subWeight: 0.50,
        waveshaperDrive: 21,
        formantHz: 840,
        formantQ: 1.9,
        intakeResonanceHz: 540,
        overrunCrackleGain: 0.30,
        revUpGain: 0.26,
        revDownGain: 0.22,
      },
    },
    drivetrain: {
      gearMeshTeeth: 35,
      gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.28, 1.35, 1.42],
      diffWhineRatio: 12.6,
      straightCutGain: 0.94,
      overrunChatterGain: 0.78,
      lowPassCutoffHz: 3350,
    },
    shifts: {
      ignitionCutMs: 38,
      upshiftPopGain: 0.28,
      downshiftBlipGain: 0.38,
      dogRingClashHz: 2550,
      pneumaticHissGain: 0.24,
    },
    hybrid: { enabled: true, baseFreqHz: 380, maxFreqHz: 2250, deployGain: 0.18, regenGain: 0.24 },
    ignition: { crankHz: 118, flareRpm: 3400 },
  },

  oreca_07_gibson: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 4.0],
        harmonicWeights: [1.0, 0.68, 0.52],
        subWeight: 0.40,
        waveshaperDrive: 19,
        formantHz: 1360,
        formantQ: 2.3,
        intakeResonanceHz: 890,
        overrunCrackleGain: 0.26,
        revUpGain: 0.31,
        revDownGain: 0.25,
      },
    },
    drivetrain: {
      gearMeshTeeth: 34,
      gearMeshRatios: [1.0, 1.08, 1.15, 1.23, 1.31, 1.39],
      diffWhineRatio: 12.8,
      straightCutGain: 1.05,
      overrunChatterGain: 0.84,
      lowPassCutoffHz: 3450,
    },
    shifts: {
      ignitionCutMs: 36,
      upshiftPopGain: 0.30,
      downshiftBlipGain: 0.42,
      dogRingClashHz: 2680,
      pneumaticHissGain: 0.26,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 128, flareRpm: 3900 },
  },

  ferrari_296_gt3: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 1.5, 3.0],
        harmonicWeights: [0.92, 0.80, 0.46],
        subWeight: 0.36,
        waveshaperDrive: 15,
        formantHz: 1120,
        formantQ: 1.85,
        intakeResonanceHz: 1220,
        overrunCrackleGain: 0.22,
        revUpGain: 0.24,
        revDownGain: 0.20,
      },
    },
    drivetrain: {
      gearMeshTeeth: 33,
      gearMeshRatios: [1.0, 1.06, 1.13, 1.20, 1.27, 1.34],
      diffWhineRatio: 11.1,
      straightCutGain: 0.82,
      overrunChatterGain: 0.65,
      lowPassCutoffHz: 3150,
    },
    shifts: {
      ignitionCutMs: 42,
      upshiftPopGain: 0.24,
      downshiftBlipGain: 0.34,
      dogRingClashHz: 2380,
      pneumaticHissGain: 0.20,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 118, flareRpm: 3300 },
  },

  bmw_m4_gt3: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.0],
        harmonicWeights: [1.0, 0.58, 0.38],
        subWeight: 0.48,
        waveshaperDrive: 17,
        formantHz: 760,
        formantQ: 1.75,
        intakeResonanceHz: 940,
        overrunCrackleGain: 0.28,
        revUpGain: 0.22,
        revDownGain: 0.26,
      },
    },
    drivetrain: {
      gearMeshTeeth: 31,
      gearMeshRatios: [1.0, 1.05, 1.11, 1.17, 1.24, 1.31],
      diffWhineRatio: 10.6,
      straightCutGain: 0.88,
      overrunChatterGain: 0.70,
      lowPassCutoffHz: 3050,
    },
    shifts: {
      ignitionCutMs: 48,
      upshiftPopGain: 0.34,
      downshiftBlipGain: 0.38,
      dogRingClashHz: 2220,
      pneumaticHissGain: 0.21,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 104, flareRpm: 3000 },
  },

  corvette_z06_gt3_r: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 4.0],
        harmonicWeights: [0.98, 0.84, 0.50],
        subWeight: 0.38,
        waveshaperDrive: 24,
        formantHz: 1420,
        formantQ: 2.25,
        intakeResonanceHz: 920,
        overrunCrackleGain: 0.36,
        revUpGain: 0.30,
        revDownGain: 0.26,
      },
    },
    drivetrain: {
      gearMeshTeeth: 33,
      gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.29, 1.37],
      diffWhineRatio: 11.6,
      straightCutGain: 0.84,
      overrunChatterGain: 0.72,
      lowPassCutoffHz: 3250,
    },
    shifts: {
      ignitionCutMs: 44,
      upshiftPopGain: 0.32,
      downshiftBlipGain: 0.42,
      dogRingClashHz: 2500,
      pneumaticHissGain: 0.22,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 122, flareRpm: 3500 },
  },

  ferrari_499p: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.5],
        harmonicWeights: [0.96, 0.74, 0.52],
        subWeight: 0.34,
        waveshaperDrive: 16,
        formantHz: 1380,
        formantQ: 2.05,
        intakeResonanceHz: 1160,
        overrunCrackleGain: 0.20,
        revUpGain: 0.29,
        revDownGain: 0.21,
      },
    },
    drivetrain: {
      gearMeshTeeth: 37,
      gearMeshRatios: [1.0, 1.06, 1.13, 1.19, 1.26, 1.33, 1.40],
      diffWhineRatio: 13.4,
      straightCutGain: 0.96,
      overrunChatterGain: 0.76,
      lowPassCutoffHz: 3500,
    },
    shifts: {
      ignitionCutMs: 32,
      upshiftPopGain: 0.22,
      downshiftBlipGain: 0.35,
      dogRingClashHz: 2740,
      pneumaticHissGain: 0.25,
    },
    hybrid: { enabled: true, baseFreqHz: 460, maxFreqHz: 2680, deployGain: 0.24, regenGain: 0.28 },
    ignition: { crankHz: 142, flareRpm: 4100 },
  },

  toyota_gr010: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.0],
        harmonicWeights: [1.0, 0.66, 0.40],
        subWeight: 0.40,
        waveshaperDrive: 17,
        formantHz: 1080,
        formantQ: 1.95,
        intakeResonanceHz: 980,
        overrunCrackleGain: 0.22,
        revUpGain: 0.25,
        revDownGain: 0.20,
      },
    },
    drivetrain: {
      gearMeshTeeth: 36,
      gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.28, 1.35, 1.43],
      diffWhineRatio: 13.1,
      straightCutGain: 0.92,
      overrunChatterGain: 0.74,
      lowPassCutoffHz: 3400,
    },
    shifts: {
      ignitionCutMs: 34,
      upshiftPopGain: 0.24,
      downshiftBlipGain: 0.36,
      dogRingClashHz: 2620,
      pneumaticHissGain: 0.23,
    },
    hybrid: { enabled: true, baseFreqHz: 410, maxFreqHz: 2420, deployGain: 0.25, regenGain: 0.30 },
    ignition: { crankHz: 134, flareRpm: 3950 },
  },

  cadillac_v_series_r: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 1.5, 2.5],
        harmonicWeights: [1.0, 0.82, 0.48],
        subWeight: 0.56,
        waveshaperDrive: 26,
        formantHz: 690,
        formantQ: 1.65,
        intakeResonanceHz: 480,
        overrunCrackleGain: 0.38,
        revUpGain: 0.32,
        revDownGain: 0.30,
      },
    },
    drivetrain: {
      gearMeshTeeth: 35,
      gearMeshRatios: [1.0, 1.06, 1.12, 1.19, 1.26, 1.34, 1.41],
      diffWhineRatio: 12.2,
      straightCutGain: 0.90,
      overrunChatterGain: 0.74,
      lowPassCutoffHz: 3300,
    },
    shifts: {
      ignitionCutMs: 40,
      upshiftPopGain: 0.38,
      downshiftBlipGain: 0.44,
      dogRingClashHz: 2480,
      pneumaticHissGain: 0.24,
    },
    hybrid: { enabled: true, baseFreqHz: 350, maxFreqHz: 2050, deployGain: 0.26, regenGain: 0.30 },
    ignition: { crankHz: 115, flareRpm: 3600 },
  },

  bmw_m_hybrid_v8: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.0],
        harmonicWeights: [1.0, 0.70, 0.36],
        subWeight: 0.46,
        waveshaperDrive: 18,
        formantHz: 890,
        formantQ: 1.85,
        intakeResonanceHz: 620,
        overrunCrackleGain: 0.26,
        revUpGain: 0.24,
        revDownGain: 0.22,
      },
    },
    drivetrain: {
      gearMeshTeeth: 34,
      gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.28, 1.35, 1.42],
      diffWhineRatio: 12.4,
      straightCutGain: 0.90,
      overrunChatterGain: 0.72,
      lowPassCutoffHz: 3280,
    },
    shifts: {
      ignitionCutMs: 38,
      upshiftPopGain: 0.28,
      downshiftBlipGain: 0.37,
      dogRingClashHz: 2520,
      pneumaticHissGain: 0.23,
    },
    hybrid: { enabled: true, baseFreqHz: 420, maxFreqHz: 2480, deployGain: 0.20, regenGain: 0.24 },
    ignition: { crankHz: 126, flareRpm: 3750 },
  },

  acura_arx_06: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 4.0],
        harmonicWeights: [0.96, 0.72, 0.56],
        subWeight: 0.32,
        waveshaperDrive: 16,
        formantHz: 1680,
        formantQ: 2.35,
        intakeResonanceHz: 1280,
        overrunCrackleGain: 0.22,
        revUpGain: 0.34,
        revDownGain: 0.22,
      },
    },
    drivetrain: {
      gearMeshTeeth: 36,
      gearMeshRatios: [1.0, 1.07, 1.15, 1.22, 1.30, 1.38, 1.46],
      diffWhineRatio: 13.6,
      straightCutGain: 0.98,
      overrunChatterGain: 0.80,
      lowPassCutoffHz: 3550,
    },
    shifts: {
      ignitionCutMs: 34,
      upshiftPopGain: 0.26,
      downshiftBlipGain: 0.40,
      dogRingClashHz: 2820,
      pneumaticHissGain: 0.24,
    },
    hybrid: { enabled: true, baseFreqHz: 440, maxFreqHz: 2560, deployGain: 0.21, regenGain: 0.26 },
    ignition: { crankHz: 148, flareRpm: 4300 },
  },

  alpine_a424: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 1.5, 3.0],
        harmonicWeights: [1.0, 0.69, 0.43],
        subWeight: 0.38,
        waveshaperDrive: 18,
        formantHz: 1020,
        formantQ: 1.9,
        intakeResonanceHz: 860,
        overrunCrackleGain: 0.25,
        revUpGain: 0.26,
        revDownGain: 0.23,
      },
    },
    drivetrain: {
      gearMeshTeeth: 35,
      gearMeshRatios: [1.0, 1.06, 1.13, 1.20, 1.27, 1.34, 1.41],
      diffWhineRatio: 12.9,
      straightCutGain: 0.92,
      overrunChatterGain: 0.74,
      lowPassCutoffHz: 3320,
    },
    shifts: {
      ignitionCutMs: 36,
      upshiftPopGain: 0.29,
      downshiftBlipGain: 0.38,
      dogRingClashHz: 2600,
      pneumaticHissGain: 0.23,
    },
    hybrid: { enabled: true, baseFreqHz: 395, maxFreqHz: 2320, deployGain: 0.19, regenGain: 0.24 },
    ignition: { crankHz: 130, flareRpm: 3850 },
  },

  peugeot_9x8_2024: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.2],
        harmonicWeights: [0.95, 0.74, 0.45],
        subWeight: 0.36,
        waveshaperDrive: 15,
        formantHz: 1240,
        formantQ: 2.0,
        intakeResonanceHz: 1120,
        overrunCrackleGain: 0.21,
        revUpGain: 0.27,
        revDownGain: 0.21,
      },
    },
    drivetrain: {
      gearMeshTeeth: 36,
      gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.28, 1.35, 1.42],
      diffWhineRatio: 13.2,
      straightCutGain: 0.95,
      overrunChatterGain: 0.76,
      lowPassCutoffHz: 3420,
    },
    shifts: {
      ignitionCutMs: 35,
      upshiftPopGain: 0.25,
      downshiftBlipGain: 0.36,
      dogRingClashHz: 2660,
      pneumaticHissGain: 0.23,
    },
    hybrid: { enabled: true, baseFreqHz: 455, maxFreqHz: 2600, deployGain: 0.23, regenGain: 0.27 },
    ignition: { crankHz: 138, flareRpm: 4000 },
  },

  lamborghini_sc63: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 4.0],
        harmonicWeights: [1.0, 0.76, 0.48],
        subWeight: 0.44,
        waveshaperDrive: 20,
        formantHz: 1160,
        formantQ: 2.05,
        intakeResonanceHz: 780,
        overrunCrackleGain: 0.31,
        revUpGain: 0.29,
        revDownGain: 0.25,
      },
    },
    drivetrain: {
      gearMeshTeeth: 35,
      gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.28, 1.36, 1.43],
      diffWhineRatio: 12.7,
      straightCutGain: 0.92,
      overrunChatterGain: 0.75,
      lowPassCutoffHz: 3360,
    },
    shifts: {
      ignitionCutMs: 38,
      upshiftPopGain: 0.32,
      downshiftBlipGain: 0.40,
      dogRingClashHz: 2580,
      pneumaticHissGain: 0.24,
    },
    hybrid: { enabled: true, baseFreqHz: 400, maxFreqHz: 2360, deployGain: 0.20, regenGain: 0.24 },
    ignition: { crankHz: 132, flareRpm: 3850 },
  },

  ligier_js_p320: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 1.5, 2.0],
        harmonicWeights: [1.0, 0.72, 0.38],
        subWeight: 0.52,
        waveshaperDrive: 23,
        formantHz: 640,
        formantQ: 1.6,
        intakeResonanceHz: 500,
        overrunCrackleGain: 0.32,
        revUpGain: 0.25,
        revDownGain: 0.26,
      },
    },
    drivetrain: {
      gearMeshTeeth: 32,
      gearMeshRatios: [1.0, 1.08, 1.16, 1.24, 1.32, 1.40],
      diffWhineRatio: 11.8,
      straightCutGain: 0.96,
      overrunChatterGain: 0.78,
      lowPassCutoffHz: 3280,
    },
    shifts: {
      ignitionCutMs: 46,
      upshiftPopGain: 0.32,
      downshiftBlipGain: 0.40,
      dogRingClashHz: 2420,
      pneumaticHissGain: 0.24,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 108, flareRpm: 3300 },
  },

  aston_martin_vantage_gt3_evo: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 1.5, 3.0],
        harmonicWeights: [1.0, 0.70, 0.36],
        subWeight: 0.54,
        waveshaperDrive: 20,
        formantHz: 620,
        formantQ: 1.7,
        intakeResonanceHz: 560,
        overrunCrackleGain: 0.34,
        revUpGain: 0.23,
        revDownGain: 0.28,
      },
    },
    drivetrain: {
      gearMeshTeeth: 30,
      gearMeshRatios: [1.0, 1.06, 1.12, 1.18, 1.25, 1.32],
      diffWhineRatio: 10.4,
      straightCutGain: 0.78,
      overrunChatterGain: 0.66,
      lowPassCutoffHz: 3000,
    },
    shifts: {
      ignitionCutMs: 48,
      upshiftPopGain: 0.35,
      downshiftBlipGain: 0.39,
      dogRingClashHz: 2260,
      pneumaticHissGain: 0.19,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 98, flareRpm: 2950 },
  },

  ford_mustang_gt3: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 1.5, 2.5],
        harmonicWeights: [1.0, 0.80, 0.46],
        subWeight: 0.56,
        waveshaperDrive: 25,
        formantHz: 710,
        formantQ: 1.75,
        intakeResonanceHz: 640,
        overrunCrackleGain: 0.38,
        revUpGain: 0.28,
        revDownGain: 0.30,
      },
    },
    drivetrain: {
      gearMeshTeeth: 31,
      gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.28, 1.35],
      diffWhineRatio: 10.8,
      straightCutGain: 0.82,
      overrunChatterGain: 0.68,
      lowPassCutoffHz: 3100,
    },
    shifts: {
      ignitionCutMs: 46,
      upshiftPopGain: 0.36,
      downshiftBlipGain: 0.42,
      dogRingClashHz: 2320,
      pneumaticHissGain: 0.20,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 102, flareRpm: 3150 },
  },

  mercedes_amg_gt3_evo: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 1.5, 2.25],
        harmonicWeights: [1.0, 0.86, 0.42],
        subWeight: 0.62,
        waveshaperDrive: 27,
        formantHz: 560,
        formantQ: 1.55,
        intakeResonanceHz: 460,
        overrunCrackleGain: 0.42,
        revUpGain: 0.30,
        revDownGain: 0.34,
      },
    },
    drivetrain: {
      gearMeshTeeth: 29,
      gearMeshRatios: [1.0, 1.06, 1.13, 1.20, 1.27, 1.34],
      diffWhineRatio: 10.2,
      straightCutGain: 0.76,
      overrunChatterGain: 0.64,
      lowPassCutoffHz: 2950,
    },
    shifts: {
      ignitionCutMs: 50,
      upshiftPopGain: 0.40,
      downshiftBlipGain: 0.46,
      dogRingClashHz: 2150,
      pneumaticHissGain: 0.18,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 92, flareRpm: 2900 },
  },

  audi_r8_lms_gt3_evo2: {
    engine: {
      firingOrdersPerRev: 5.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.0],
        harmonicWeights: [1.0, 0.74, 0.50],
        subWeight: 0.36,
        waveshaperDrive: 21,
        formantHz: 1520,
        formantQ: 2.35,
        intakeResonanceHz: 1080,
        overrunCrackleGain: 0.32,
        revUpGain: 0.34,
        revDownGain: 0.26,
      },
    },
    drivetrain: {
      gearMeshTeeth: 33,
      gearMeshRatios: [1.0, 1.08, 1.15, 1.23, 1.31, 1.39],
      diffWhineRatio: 11.7,
      straightCutGain: 0.86,
      overrunChatterGain: 0.74,
      lowPassCutoffHz: 3350,
    },
    shifts: {
      ignitionCutMs: 42,
      upshiftPopGain: 0.30,
      downshiftBlipGain: 0.42,
      dogRingClashHz: 2540,
      pneumaticHissGain: 0.22,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 124, flareRpm: 3600 },
  },

  mclaren_720s_gt3_evo: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.5],
        harmonicWeights: [0.95, 0.78, 0.48],
        subWeight: 0.38,
        waveshaperDrive: 18,
        formantHz: 1280,
        formantQ: 2.1,
        intakeResonanceHz: 1180,
        overrunCrackleGain: 0.28,
        revUpGain: 0.28,
        revDownGain: 0.24,
      },
    },
    drivetrain: {
      gearMeshTeeth: 32,
      gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.28, 1.36],
      diffWhineRatio: 11.5,
      straightCutGain: 0.84,
      overrunChatterGain: 0.70,
      lowPassCutoffHz: 3250,
    },
    shifts: {
      ignitionCutMs: 40,
      upshiftPopGain: 0.32,
      downshiftBlipGain: 0.38,
      dogRingClashHz: 2490,
      pneumaticHissGain: 0.23,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 116, flareRpm: 3450 },
  },

  porsche_718_cayman_gt4_rs: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 4.0],
        harmonicWeights: [1.0, 0.68, 0.40],
        subWeight: 0.40,
        waveshaperDrive: 20,
        formantHz: 1260,
        formantQ: 2.0,
        intakeResonanceHz: 1320,
        overrunCrackleGain: 0.28,
        revUpGain: 0.30,
        revDownGain: 0.22,
      },
    },
    drivetrain: {
      gearMeshTeeth: 28,
      gearMeshRatios: [1.0, 1.06, 1.12, 1.18, 1.24, 1.30],
      diffWhineRatio: 9.8,
      straightCutGain: 0.62,
      overrunChatterGain: 0.54,
      lowPassCutoffHz: 3000,
    },
    shifts: {
      ignitionCutMs: 55,
      upshiftPopGain: 0.24,
      downshiftBlipGain: 0.34,
      dogRingClashHz: 2100,
      pneumaticHissGain: 0.14,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 110, flareRpm: 3300 },
  },

  toyota_gr_supra_gt4_evo: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 3.0],
        harmonicWeights: [1.0, 0.62, 0.34],
        subWeight: 0.46,
        waveshaperDrive: 16,
        formantHz: 780,
        formantQ: 1.7,
        intakeResonanceHz: 960,
        overrunCrackleGain: 0.24,
        revUpGain: 0.22,
        revDownGain: 0.22,
      },
    },
    drivetrain: {
      gearMeshTeeth: 27,
      gearMeshRatios: [1.0, 1.05, 1.10, 1.16, 1.22, 1.28],
      diffWhineRatio: 9.4,
      straightCutGain: 0.56,
      overrunChatterGain: 0.48,
      lowPassCutoffHz: 2900,
    },
    shifts: {
      ignitionCutMs: 60,
      upshiftPopGain: 0.22,
      downshiftBlipGain: 0.30,
      dogRingClashHz: 2020,
      pneumaticHissGain: 0.12,
    },
    hybrid: { enabled: false },
    ignition: { crankHz: 96, flareRpm: 2850 },
  },

  // N24 / NLS / Le Mans Expansion Pack — bespoke per-chassis acoustics
  genesis_gmr_001: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 3.0], harmonicWeights: [1.0, 0.72, 0.44], subWeight: 0.46, waveshaperDrive: 19, formantHz: 920, formantQ: 2.0, intakeResonanceHz: 620, overrunCrackleGain: 0.28, revUpGain: 0.26, revDownGain: 0.22 },
    },
    drivetrain: { gearMeshTeeth: 36, gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.28, 1.35, 1.42], diffWhineRatio: 12.2, straightCutGain: 0.90, overrunChatterGain: 0.74, lowPassCutoffHz: 3400 },
    shifts: { ignitionCutMs: 36, upshiftPopGain: 0.28, downshiftBlipGain: 0.36, dogRingClashHz: 2520, pneumaticHissGain: 0.22 },
    hybrid: { enabled: true, baseFreqHz: 355, maxFreqHz: 2180, deployGain: 0.19, regenGain: 0.23 },
    ignition: { crankHz: 116, flareRpm: 3350 },
  },
  glickenhaus_scg_007: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 3.5], harmonicWeights: [1.0, 0.66, 0.40], subWeight: 0.54, waveshaperDrive: 20, formantHz: 790, formantQ: 1.85, intakeResonanceHz: 510, overrunCrackleGain: 0.34, revUpGain: 0.28, revDownGain: 0.24 },
    },
    drivetrain: { gearMeshTeeth: 33, gearMeshRatios: [1.0, 1.08, 1.15, 1.22, 1.30, 1.37], diffWhineRatio: 11.9, straightCutGain: 0.96, overrunChatterGain: 0.80, lowPassCutoffHz: 3250 },
    shifts: { ignitionCutMs: 40, upshiftPopGain: 0.34, downshiftBlipGain: 0.42, dogRingClashHz: 2420, pneumaticHissGain: 0.20 },
    hybrid: { enabled: false },
    ignition: { crankHz: 108, flareRpm: 3150 },
  },
  isotta_fraschini_tipo6: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: { harmonicMultipliers: [1.0, 1.5, 3.0], harmonicWeights: [0.94, 0.78, 0.48], subWeight: 0.38, waveshaperDrive: 16, formantHz: 1210, formantQ: 2.05, intakeResonanceHz: 1080, overrunCrackleGain: 0.24, revUpGain: 0.27, revDownGain: 0.21 },
    },
    drivetrain: { gearMeshTeeth: 35, gearMeshRatios: [1.0, 1.06, 1.13, 1.20, 1.27, 1.34, 1.41], diffWhineRatio: 12.9, straightCutGain: 0.88, overrunChatterGain: 0.72, lowPassCutoffHz: 3520 },
    shifts: { ignitionCutMs: 34, upshiftPopGain: 0.24, downshiftBlipGain: 0.35, dogRingClashHz: 2620, pneumaticHissGain: 0.24 },
    hybrid: { enabled: true, baseFreqHz: 410, maxFreqHz: 2380, deployGain: 0.20, regenGain: 0.25 },
    ignition: { crankHz: 124, flareRpm: 3550 },
  },
  dallara_p217_gibson: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 4.0], harmonicWeights: [1.0, 0.70, 0.50], subWeight: 0.42, waveshaperDrive: 18, formantHz: 1410, formantQ: 2.35, intakeResonanceHz: 910, overrunCrackleGain: 0.27, revUpGain: 0.30, revDownGain: 0.24 },
    },
    drivetrain: { gearMeshTeeth: 32, gearMeshRatios: [1.0, 1.08, 1.15, 1.23, 1.31, 1.39], diffWhineRatio: 12.6, straightCutGain: 1.02, overrunChatterGain: 0.82, lowPassCutoffHz: 3500 },
    shifts: { ignitionCutMs: 37, upshiftPopGain: 0.31, downshiftBlipGain: 0.41, dogRingClashHz: 2710, pneumaticHissGain: 0.25 },
    hybrid: { enabled: false },
    ignition: { crankHz: 130, flareRpm: 3850 },
  },
  porsche_911_gt3_cup_992: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: { harmonicMultipliers: [1.0, 1.5, 2.0], harmonicWeights: [1.0, 0.65, 0.52], subWeight: 0.50, waveshaperDrive: 17, formantHz: 1790, formantQ: 2.3, intakeResonanceHz: 600, overrunCrackleGain: 0.44, revUpGain: 0.35, revDownGain: 0.27 },
    },
    drivetrain: { gearMeshTeeth: 31, gearMeshRatios: [1.0, 1.08, 1.15, 1.22, 1.30, 1.38], diffWhineRatio: 11.2, straightCutGain: 0.90, overrunChatterGain: 0.76, lowPassCutoffHz: 5150 },
    shifts: { ignitionCutMs: 44, upshiftPopGain: 0.36, downshiftBlipGain: 0.42, dogRingClashHz: 2410, pneumaticHissGain: 0.22 },
    hybrid: { enabled: false },
    ignition: { crankHz: 110, flareRpm: 3300 },
  },
  bmw_m2_cs_racing: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 3.0], harmonicWeights: [1.0, 0.54, 0.32], subWeight: 0.49, waveshaperDrive: 14, formantHz: 710, formantQ: 1.65, intakeResonanceHz: 870, overrunCrackleGain: 0.26, revUpGain: 0.20, revDownGain: 0.22 },
    },
    drivetrain: { gearMeshTeeth: 24, gearMeshRatios: [1.0, 1.05, 1.10, 1.15, 1.21, 1.27], diffWhineRatio: 9.1, straightCutGain: 0.50, overrunChatterGain: 0.42, lowPassCutoffHz: 2800 },
    shifts: { ignitionCutMs: 65, upshiftPopGain: 0.24, downshiftBlipGain: 0.28, dogRingClashHz: 1940, pneumaticHissGain: 0.10 },
    hybrid: { enabled: false },
    ignition: { crankHz: 94, flareRpm: 2700 },
  },
  scg_004c: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 3.0], harmonicWeights: [1.0, 0.74, 0.46], subWeight: 0.56, waveshaperDrive: 20, formantHz: 880, formantQ: 1.9, intakeResonanceHz: 560, overrunCrackleGain: 0.36, revUpGain: 0.29, revDownGain: 0.25 },
    },
    drivetrain: { gearMeshTeeth: 30, gearMeshRatios: [1.0, 1.07, 1.14, 1.21, 1.28, 1.35], diffWhineRatio: 10.9, straightCutGain: 0.86, overrunChatterGain: 0.68, lowPassCutoffHz: 3300 },
    shifts: { ignitionCutMs: 46, upshiftPopGain: 0.35, downshiftBlipGain: 0.40, dogRingClashHz: 2320, pneumaticHissGain: 0.18 },
    hybrid: { enabled: false },
    ignition: { crankHz: 102, flareRpm: 3050 },
  },
  ktm_xbow_gt2: {
    engine: {
      firingOrdersPerRev: 2.5,
      fallback: { harmonicMultipliers: [1.0, 1.5, 2.5], harmonicWeights: [1.0, 0.70, 0.48], subWeight: 0.44, waveshaperDrive: 18, formantHz: 1090, formantQ: 2.15, intakeResonanceHz: 980, overrunCrackleGain: 0.32, revUpGain: 0.28, revDownGain: 0.23 },
    },
    drivetrain: { gearMeshTeeth: 29, gearMeshRatios: [1.0, 1.06, 1.12, 1.19, 1.26, 1.33], diffWhineRatio: 10.4, straightCutGain: 0.78, overrunChatterGain: 0.62, lowPassCutoffHz: 3450 },
    shifts: { ignitionCutMs: 45, upshiftPopGain: 0.30, downshiftBlipGain: 0.35, dogRingClashHz: 2280, pneumaticHissGain: 0.19 },
    hybrid: { enabled: false },
    ignition: { crankHz: 106, flareRpm: 3100 },
  },
  bmw_m4_gt4: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 3.0], harmonicWeights: [1.0, 0.56, 0.36], subWeight: 0.47, waveshaperDrive: 15, formantHz: 740, formantQ: 1.72, intakeResonanceHz: 910, overrunCrackleGain: 0.25, revUpGain: 0.21, revDownGain: 0.23 },
    },
    drivetrain: { gearMeshTeeth: 26, gearMeshRatios: [1.0, 1.05, 1.10, 1.16, 1.22, 1.28], diffWhineRatio: 9.6, straightCutGain: 0.58, overrunChatterGain: 0.50, lowPassCutoffHz: 2920 },
    shifts: { ignitionCutMs: 58, upshiftPopGain: 0.24, downshiftBlipGain: 0.31, dogRingClashHz: 2040, pneumaticHissGain: 0.13 },
    hybrid: { enabled: false },
    ignition: { crankHz: 98, flareRpm: 2880 },
  },
  mercedes_amg_gt4: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 3.0], harmonicWeights: [1.0, 0.64, 0.38], subWeight: 0.52, waveshaperDrive: 17, formantHz: 690, formantQ: 1.7, intakeResonanceHz: 640, overrunCrackleGain: 0.29, revUpGain: 0.23, revDownGain: 0.24 },
    },
    drivetrain: { gearMeshTeeth: 25, gearMeshRatios: [1.0, 1.05, 1.11, 1.17, 1.23, 1.29], diffWhineRatio: 9.3, straightCutGain: 0.55, overrunChatterGain: 0.47, lowPassCutoffHz: 2860 },
    shifts: { ignitionCutMs: 62, upshiftPopGain: 0.26, downshiftBlipGain: 0.32, dogRingClashHz: 1990, pneumaticHissGain: 0.12 },
    hybrid: { enabled: false },
    ignition: { crankHz: 92, flareRpm: 2780 },
  },
  audi_r8_lms_gt4: {
    engine: {
      firingOrdersPerRev: 5.0,
      fallback: { harmonicMultipliers: [1.0, 1.5, 2.5], harmonicWeights: [1.0, 0.66, 0.50], subWeight: 0.36, waveshaperDrive: 17, formantHz: 1490, formantQ: 2.25, intakeResonanceHz: 1020, overrunCrackleGain: 0.30, revUpGain: 0.31, revDownGain: 0.25 },
    },
    drivetrain: { gearMeshTeeth: 28, gearMeshRatios: [1.0, 1.06, 1.12, 1.18, 1.24, 1.30], diffWhineRatio: 10.1, straightCutGain: 0.64, overrunChatterGain: 0.54, lowPassCutoffHz: 3900 },
    shifts: { ignitionCutMs: 52, upshiftPopGain: 0.28, downshiftBlipGain: 0.35, dogRingClashHz: 2210, pneumaticHissGain: 0.14 },
    hybrid: { enabled: false },
    ignition: { crankHz: 120, flareRpm: 3220 },
  },
  aston_martin_vantage_gt4: {
    engine: {
      firingOrdersPerRev: 4.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 3.0], harmonicWeights: [1.0, 0.68, 0.41], subWeight: 0.51, waveshaperDrive: 16, formantHz: 725, formantQ: 1.78, intakeResonanceHz: 680, overrunCrackleGain: 0.27, revUpGain: 0.22, revDownGain: 0.23 },
    },
    drivetrain: { gearMeshTeeth: 26, gearMeshRatios: [1.0, 1.05, 1.11, 1.17, 1.24, 1.30], diffWhineRatio: 9.5, straightCutGain: 0.57, overrunChatterGain: 0.49, lowPassCutoffHz: 2890 },
    shifts: { ignitionCutMs: 60, upshiftPopGain: 0.25, downshiftBlipGain: 0.30, dogRingClashHz: 2010, pneumaticHissGain: 0.12 },
    hybrid: { enabled: false },
    ignition: { crankHz: 95, flareRpm: 2810 },
  },
  alpine_a110_gt4: {
    engine: {
      firingOrdersPerRev: 2.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 3.0], harmonicWeights: [0.95, 0.58, 0.36], subWeight: 0.38, waveshaperDrive: 14, formantHz: 980, formantQ: 1.85, intakeResonanceHz: 1120, overrunCrackleGain: 0.28, revUpGain: 0.24, revDownGain: 0.21 },
    },
    drivetrain: { gearMeshTeeth: 23, gearMeshRatios: [1.0, 1.05, 1.11, 1.17, 1.23, 1.29], diffWhineRatio: 8.9, straightCutGain: 0.52, overrunChatterGain: 0.44, lowPassCutoffHz: 3080 },
    shifts: { ignitionCutMs: 56, upshiftPopGain: 0.26, downshiftBlipGain: 0.29, dogRingClashHz: 1960, pneumaticHissGain: 0.15 },
    hybrid: { enabled: false },
    ignition: { crankHz: 100, flareRpm: 2740 },
  },
  mclaren_artura_gt4: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: { harmonicMultipliers: [1.0, 1.5, 3.0], harmonicWeights: [0.93, 0.74, 0.44], subWeight: 0.35, waveshaperDrive: 15, formantHz: 1140, formantQ: 1.92, intakeResonanceHz: 1160, overrunCrackleGain: 0.23, revUpGain: 0.25, revDownGain: 0.20 },
    },
    drivetrain: { gearMeshTeeth: 28, gearMeshRatios: [1.0, 1.06, 1.12, 1.19, 1.25, 1.32], diffWhineRatio: 10.2, straightCutGain: 0.62, overrunChatterGain: 0.52, lowPassCutoffHz: 3200 },
    shifts: { ignitionCutMs: 50, upshiftPopGain: 0.24, downshiftBlipGain: 0.31, dogRingClashHz: 2180, pneumaticHissGain: 0.16 },
    hybrid: { enabled: false },
    ignition: { crankHz: 114, flareRpm: 3020 },
  },
  cupra_leon_tcr: {
    engine: {
      firingOrdersPerRev: 2.0,
      fallback: { harmonicMultipliers: [1.0, 2.0, 3.0], harmonicWeights: [0.96, 0.60, 0.38], subWeight: 0.40, waveshaperDrive: 15, formantHz: 860, formantQ: 1.75, intakeResonanceHz: 1050, overrunCrackleGain: 0.31, revUpGain: 0.23, revDownGain: 0.22 },
    },
    drivetrain: { gearMeshTeeth: 22, gearMeshRatios: [1.0, 1.04, 1.09, 1.15, 1.20, 1.26], diffWhineRatio: 8.6, straightCutGain: 0.54, overrunChatterGain: 0.45, lowPassCutoffHz: 2950 },
    shifts: { ignitionCutMs: 58, upshiftPopGain: 0.29, downshiftBlipGain: 0.31, dogRingClashHz: 1920, pneumaticHissGain: 0.14 },
    hybrid: { enabled: false },
    ignition: { crankHz: 96, flareRpm: 2680 },
  },

  // Wave 2: Full NLS (2026 Sportwarte Trophy) / ADAC 24h Nürburgring / Le Mans
  ...Object.fromEntries(
    ([
      ['vanwall_vandervell_680', 4.0, 1460, 2.38, 940, 36, 12.95, 1.04, 3580, 35, 134, 3920, false],
      ['nissan_gtr_nismo_gt3', 3.0, 770, 1.80, 1010, 31, 10.75, 0.84, 3040, 46, 103, 3060, false],
      ['bentley_continental_gt3', 4.0, 680, 1.74, 590, 32, 10.45, 0.81, 2960, 49, 97, 2940, false],
      ['acura_nsx_gt3', 3.0, 1170, 1.96, 1190, 33, 11.25, 0.86, 3220, 43, 117, 3280, false],
      ['ferrari_488_gt3', 4.0, 1280, 2.08, 1040, 34, 11.35, 0.87, 3360, 41, 121, 3380, false],
      ['ford_gt_lm_gte', 3.0, 1080, 1.90, 1140, 34, 11.45, 0.89, 3180, 40, 115, 3240, false],
      ['corvette_c8r_gte', 4.0, 1520, 2.28, 860, 35, 11.65, 0.93, 3620, 39, 126, 3480, false],
      ['porsche_911_gt2_rs_clubsport', 3.0, 1020, 1.94, 740, 29, 10.55, 0.78, 3280, 47, 106, 3110, false],
      ['maserati_mc20_gt2', 3.0, 1240, 2.04, 1175, 31, 11.05, 0.82, 3390, 43, 119, 3290, false],
      ['bmw_m3_e46_gtr', 4.0, 1320, 2.18, 780, 33, 11.55, 0.97, 3680, 41, 122, 3460, false],
      ['bmw_m3_e92_gt2', 4.0, 1390, 2.22, 810, 34, 11.75, 0.95, 3740, 42, 123, 3510, false],
      ['lamborghini_huracan_super_trofeo', 5.0, 1610, 2.36, 1090, 32, 11.20, 0.88, 4250, 43, 129, 3520, false],
      ['ferrari_488_challenge_evo', 4.0, 1310, 2.10, 1065, 32, 11.15, 0.85, 3440, 42, 120, 3390, false],
      ['bmw_325i_e90_challenge', 3.0, 760, 1.72, 720, 22, 8.75, 0.48, 2860, 68, 89, 2580, false],
      ['renault_clio_rs_cup', 2.0, 890, 1.78, 1010, 21, 8.35, 0.53, 2940, 60, 95, 2620, false],
      ['nissan_z_gt4', 3.0, 815, 1.80, 990, 26, 9.65, 0.59, 2980, 57, 99, 2840, false],
      ['lotus_emira_gt4', 3.0, 1055, 1.92, 1095, 27, 9.95, 0.62, 3190, 53, 109, 2990, false],
      ['ginetta_g55_gt4', 3.0, 1110, 1.98, 920, 27, 9.85, 0.65, 3260, 54, 107, 2960, false],
      ['hyundai_elantra_n_tcr', 2.0, 905, 1.81, 1085, 23, 8.75, 0.57, 3010, 55, 99, 2760, false],
      ['alfa_romeo_giulietta_tcr', 2.0, 830, 1.74, 1015, 22, 8.55, 0.54, 2910, 59, 94, 2660, false],
      ['vw_golf_gti_clubsport_24h', 2.0, 800, 1.73, 980, 21, 8.45, 0.50, 2870, 61, 91, 2610, false],
      ['subaru_wrx_sti_nbr', 2.0, 660, 1.66, 840, 24, 8.95, 0.52, 2760, 58, 90, 2640, false],
      ['mini_jcw_gp_sp3t', 2.0, 820, 1.74, 960, 21, 8.25, 0.49, 2840, 62, 92, 2590, false],
      ['toyota_gr_yaris_sp2t', 1.5, 940, 1.84, 1110, 22, 8.85, 0.51, 3050, 59, 101, 2720, false],
      ['honda_civic_type_r_h2', 2.0, 965, 1.86, 1140, 23, 8.90, 0.53, 3090, 56, 100, 2750, false],
      ['dacia_logan_n24', 2.0, 745, 1.68, 790, 20, 7.95, 0.46, 2680, 72, 86, 2480, false],
      ['porsche_cayman_981_v6', 3.0, 1690, 2.22, 585, 28, 10.25, 0.69, 4420, 52, 104, 3080, false],
      ['bmw_330i_g20_vt2', 2.0, 645, 1.64, 820, 21, 8.15, 0.44, 2660, 69, 88, 2520, false],
      ['vw_scirocco_r_vt2', 2.0, 720, 1.69, 895, 21, 8.20, 0.45, 2720, 67, 89, 2540, false],
      ['audi_s3_vt2', 2.0, 695, 1.67, 875, 22, 8.30, 0.46, 2700, 66, 90, 2560, false],
      ['toyota_gt86_v3', 2.0, 735, 1.70, 760, 20, 7.85, 0.43, 2640, 73, 85, 2460, false],
      ['mazda_mx5_nd_cup', 2.0, 785, 1.74, 805, 20, 7.75, 0.42, 2690, 74, 87, 2510, false],
    ] as const).map(([id, firing, formantHz, formantQ, intakeHz, teeth, diff, scGain, lpHz, cutMs, crankHz, flareRpm, hyb], idx) => [
      id,
      {
        engine: {
          firingOrdersPerRev: firing,
          fallback: {
            harmonicMultipliers: [1.0, 1.5 + (idx % 2) * 0.5, 2.0 + (idx % 3) * 0.5] as [number, number, number],
            harmonicWeights: [0.95 + (idx % 5) * 0.01, 0.60 + (idx % 4) * 0.03, 0.36 + (idx % 3) * 0.04] as [number, number, number],
            subWeight: Number((0.36 + (idx % 7) * 0.025).toFixed(3)),
            waveshaperDrive: 14 + (idx % 6),
            formantHz,
            formantQ,
            intakeResonanceHz: intakeHz,
            overrunCrackleGain: Number((0.22 + (idx % 5) * 0.03).toFixed(2)),
            revUpGain: Number((0.21 + (idx % 4) * 0.02).toFixed(2)),
            revDownGain: Number((0.19 + (idx % 4) * 0.02).toFixed(2)),
          },
        },
        drivetrain: {
          gearMeshTeeth: teeth,
          gearMeshRatios: [1.0, 1.05, 1.11, 1.17, 1.23, 1.29],
          diffWhineRatio: diff,
          straightCutGain: scGain,
          overrunChatterGain: Number((scGain * 0.84).toFixed(2)),
          lowPassCutoffHz: lpHz,
        },
        shifts: {
          ignitionCutMs: cutMs,
          upshiftPopGain: Number((0.22 + (idx % 5) * 0.02).toFixed(2)),
          downshiftBlipGain: Number((0.28 + (idx % 5) * 0.02).toFixed(2)),
          dogRingClashHz: 1850 + idx * 28,
          pneumaticHissGain: Number((0.10 + (idx % 4) * 0.03).toFixed(2)),
        },
        hybrid: hyb ? { enabled: true } : { enabled: false },
        ignition: { crankHz, flareRpm },
      } satisfies DeepPartialManifest,
    ])
  ),
};

function createDefaultManifestForVehicle(entry: VehicleCatalogEntry): VehicleAudioManifest {
  const cylinders = Math.max(1, entry.audioProfile?.cylinders ?? 6);
  const idleRpm = entry.engine.idleRpm || 1800;
  const redlineRpm = entry.engine.redlineRpm || 8500;
  const isF1 = entry.category === 'f1';
  const isProto = entry.category === 'prototype';
  const isHybrid = entry.engine.type === 'hybrid';

  return {
    version: 1,
    vehicleId: entry.id,
    displayName: entry.name,
    engine: {
      idleRpm,
      redlineRpm,
      limiterRpm: entry.engine.limiterRpm,
      firingOrdersPerRev: cylinders / 2,
      onThrottleSamples: [],
      offThrottleSamples: [],
      revUpSamples: [],
      revDownSamples: [],
      fallback: {
        harmonicMultipliers: [1.0, 2.0, 4.0],
        harmonicWeights: [1.0, 0.70, 0.42],
        subWeight: isF1 ? 0.26 : isProto ? 0.42 : 0.46,
        waveshaperDrive: 18,
        formantHz: isF1 ? 2100 : isProto ? 1200 : 1050,
        formantQ: 2.0,
        intakeResonanceHz: isF1 ? 1400 : 800,
        overrunCrackleGain: 0.28,
        revUpGain: 0.28,
        revDownGain: 0.24,
      },
    },
    drivetrain: {
      gearMeshTeeth: isF1 ? 38 : isProto ? 35 : 32,
      gearMeshRatios: entry.transmission.ratios.map((_, idx) => Number((1 + idx * 0.06).toFixed(3))),
      diffWhineRatio: isF1 ? 14.5 : isProto ? 12.4 : 11.2,
      straightCutGain: isProto ? 0.94 : isF1 ? 0.78 : 0.82,
      overrunChatterGain: 0.70,
      lowPassCutoffHz: isF1 ? 3700 : 3200,
    },
    shifts: {
      upshiftSamples: [],
      downshiftSamples: [],
      ignitionCutMs: Math.round((entry.transmission.shiftTimeS || 0.045) * 1000),
      upshiftPopGain: 0.28,
      downshiftBlipGain: 0.38,
      dogRingClashHz: isF1 ? 3000 : 2400,
      pneumaticHissGain: 0.20,
    },
    hybrid: {
      enabled: isHybrid,
      baseFreqHz: 420,
      maxFreqHz: 2450,
      deployGain: isHybrid ? 0.20 : 0.0,
      regenGain: isHybrid ? 0.25 : 0.0,
    },
    ignition: {
      crankHz: 112,
      flareRpm: Math.round(idleRpm * 1.7),
    },
  };
}

export function mergeVehicleAudioManifest(
  base: VehicleAudioManifest,
  override?: DeepPartialManifest | null
): VehicleAudioManifest {
  if (!override) return base;
  return {
    version: 1,
    vehicleId: override.vehicleId ?? base.vehicleId,
    displayName: override.displayName ?? base.displayName,
    engine: {
      ...base.engine,
      ...override.engine,
      onThrottleSamples:
        override.engine?.onThrottleSamples && override.engine.onThrottleSamples.length > 0
          ? override.engine.onThrottleSamples
          : base.engine.onThrottleSamples,
      offThrottleSamples:
        override.engine?.offThrottleSamples && override.engine.offThrottleSamples.length > 0
          ? override.engine.offThrottleSamples
          : base.engine.offThrottleSamples,
      revUpSamples:
        override.engine?.revUpSamples && override.engine.revUpSamples.length > 0
          ? override.engine.revUpSamples
          : base.engine.revUpSamples,
      revDownSamples:
        override.engine?.revDownSamples && override.engine.revDownSamples.length > 0
          ? override.engine.revDownSamples
          : base.engine.revDownSamples,
      fallback: {
        ...base.engine.fallback,
        ...override.engine?.fallback,
      },
    },
    drivetrain: {
      ...base.drivetrain,
      ...override.drivetrain,
      gearMeshRatios:
        override.drivetrain?.gearMeshRatios && override.drivetrain.gearMeshRatios.length > 0
          ? override.drivetrain.gearMeshRatios
          : base.drivetrain.gearMeshRatios,
    },
    shifts: {
      ...base.shifts,
      ...override.shifts,
      upshiftSamples:
        override.shifts?.upshiftSamples && override.shifts.upshiftSamples.length > 0
          ? override.shifts.upshiftSamples
          : base.shifts.upshiftSamples,
      downshiftSamples:
        override.shifts?.downshiftSamples && override.shifts.downshiftSamples.length > 0
          ? override.shifts.downshiftSamples
          : base.shifts.downshiftSamples,
    },
    hybrid: {
      ...base.hybrid,
      ...override.hybrid,
    },
    ignition: {
      ...base.ignition,
      ...override.ignition,
    },
  };
}

import engineOrders from './engine-orders.json';

type AudioFamilyKey = keyof typeof engineOrders;

export function getAudioFamilyForVehicle(entry: VehicleCatalogEntry): AudioFamilyKey | null {
  if (entry.audioProfile?.architecture==='v12') return null;
  const id = entry.id.toLowerCase();
  if (entry.category === 'f1' || id.endsWith('_2026')) return 'f1_v6t_hybrid';
  if (id === 'cadillac_v_series_r' || id === 'bmw_m_hybrid_v8' || id === 'genesis_gmr_001' || id === 'glickenhaus_scg_007') return 'hypercar_v8_crossplane';
  if (id === 'porsche_963_lmdh' || id === 'lamborghini_sc63') {
    return 'hypercar_v8_flatplane';
  }
  if (
    id === 'ferrari_499p' ||
    id === 'ferrari_296_gt3' ||
    id === 'toyota_gr010' ||
    id === 'acura_arx_06' ||
    id === 'alpine_a424' ||
    id === 'peugeot_9x8_2024' ||
    id === 'isotta_fraschini_tipo6'
  ) {
    return 'hypercar_v6t_ferrari';
  }
  if (id === 'oreca_07_gibson' || id === 'ligier_js_p320' || id === 'dallara_p217_gibson' || id === 'vanwall_vandervell_680') return 'lmp_v8_gibson';
  if (id === 'porsche_911_rsr_19_992' || id === 'porsche_718_cayman_gt4_rs' || id === 'porsche_911_gt3_cup_992' || id === 'porsche_911_gt2_rs_clubsport' || id === 'porsche_cayman_981_v6') return 'gt3_flat6';
  if (id === 'lamborghini_huracan_gt3_evo2' || id === 'audi_r8_lms_gt3_evo2' || id === 'audi_r8_lms_gt4' || id === 'lamborghini_huracan_super_trofeo') return 'gt3_v10';
  if (
    id === 'aston_martin_vantage_gt3_evo' ||
    id === 'lexus_rc_f_gt3' ||
    id === 'mercedes_amg_gt3_evo' ||
    id === 'ford_mustang_gt3' ||
    id === 'scg_004c' ||
    id === 'mercedes_amg_gt4' ||
    id === 'aston_martin_vantage_gt4' ||
    id === 'bentley_continental_gt3'
  ) return 'gt3_v8_crossplane';
  if (
    id === 'corvette_z06_gt3_r' ||
    id === 'mclaren_720s_gt3_evo' ||
    id === 'corvette_c8r_gte' ||
    id === 'ferrari_488_gt3' ||
    id === 'ferrari_488_challenge_evo' ||
    id === 'bmw_m3_e46_gtr' ||
    id === 'bmw_m3_e92_gt2'
  ) {
    return 'gt3_v8_flatplane';
  }
  return 'gt3_v6_i6_turbo';
}

export function resolveVehicleAudioManifest(
  entry: VehicleCatalogEntry,
  jsonOverride?: DeepPartialManifest | null
): VehicleAudioManifest {
  const base = createDefaultManifestForVehicle(entry);
  const codeOverride = VEHICLE_AUDIO_MANIFESTS[entry.id];
  const manifest = mergeVehicleAudioManifest(mergeVehicleAudioManifest(base, codeOverride), jsonOverride);
  // Even legacy per-car overrides must not start an RPM loop alongside the crank.
  manifest.engine.redlineRpm = entry.engine.redlineRpm;
  manifest.engine.limiterRpm = entry.engine.limiterRpm;
  manifest.engine.onThrottleSamples = [];
  manifest.engine.offThrottleSamples = [];
  manifest.engine.revUpSamples = [];
  manifest.engine.revDownSamples = [];
  manifest.drivetrain.whineSampleUrl = undefined;
  const family = getAudioFamilyForVehicle(entry);
  if (family) {
    manifest.orderFamily = family;
    const root = '/assets/audio/' + family;
    manifest.shifts.upshiftSamples = [root + '/upshift.wav'];
    manifest.shifts.downshiftSamples = [root + '/downshift.wav'];
  }
  return manifest;
}

// Estimated V12 response. No matching reference recording in the project.
const v12Orders = {
  on: [[1800,.85,.36,.24,.12],[5500,.73,.5,.38,.25],[9500,.55,.58,.49,.32]],
  off: [[1800,.91,.32,.12,.07],[9500,.81,.4,.22,.14]],
};

export interface WorkletEngineConfig {
  recording?: ReturnType<typeof recordingConfig>;
  orders?: { on: number[][]; off: number[][] };
  vehicleId: string;
  cylinders: number;
  firingAnglesDeg: number[];       // length === cylinders, values in [0, 720)
  cylinderBanks: number[];         // length === cylinders, 0 = Left bank, 1 = Right bank
  idleRpm: number;
  redlineRpm: number;
  limiterRpm: number;
  headerLeftMs: number;            // primary L header delay (1.4 - 3.6 ms)
  headerRightMs: number;           // primary R header delay (slight asymmetry for boxer/cross-plane)
  collectorMs: number;             // collector + tailpipe waveguide delay (2.0 - 5.5 ms)
  headerFeedback: number;          // strictly |fb| <= 0.42 for stability
  collectorFeedback: number;       // strictly |fb| <= 0.46 for stability
  pipeDampingHz: number;           // 2800 - 5600 Hz
  intakeHelmholtzHz: number;       // airbox / ITB resonance (e.g. 580 Hz for GT3 R flat-6)
  exhaustFormantHz: number;        // main ripping exhaust formant (e.g. 1950 Hz for GT3 R)
  exhaustFormantQ: number;
  turboFactor: number;             // 0.0 for NA, 0.35-0.65 for turbo
  overrunCrackleGain: number;
  gearMeshTeeth: number;
  diffWhineRatio: number;
  straightCutGain: number;
  overrunChatterGain: number;
  gearLowPassHz: number;
  micCrunchDrive: number;          // Driver's Eye helmet-mic preamp saturation drive (1.15 - 1.85)
  combustionSharpness: number;     // 0.7 - 1.35 (higher = sharper NA race exhaust crack)
  intakePresence: number;          // 0.5 - 1.25 (ITB induction bark behind driver's seat)
}

function clampWorklet(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Builds physical cylinder-firing, exhaust-header waveguide, intake Helmholtz,
 * straight-cut transaxle, and helmet-mic preamp parameters for any vehicle.
 */
export function buildWorkletVehicleConfig(
  manifest: VehicleAudioManifest,
  audioProfile?: VehicleAudioProfile | null
): WorkletEngineConfig {
  const vehicleId = manifest.vehicleId;
  const fb = manifest.engine.fallback;
  const dt = manifest.drivetrain;
  const arch = audioProfile?.architecture ?? '';
  const turboBoost = audioProfile?.turboBoost ?? 1.0;

  let cylinders = Math.max(
    4,
    Math.min(12, audioProfile?.cylinders ?? Math.round(manifest.engine.firingOrdersPerRev * 2))
  );
  let firingAnglesDeg: number[] = [];
  let cylinderBanks: number[] = [];
  let turboFactor = turboBoost > 1.05 ? clampWorklet((turboBoost - 1.0) * 0.78, 0.35, 0.65) : 0.0;

  // Per-car formant scaling relative to baseline GT formant (1200 Hz)
  const formantRatio = clampWorklet(fb.formantHz / 1200, 0.55, 1.85);
  const sharpnessFromDrive = clampWorklet(0.76 + (fb.waveshaperDrive - 12) * 0.02, 0.72, 1.24);

  let headerLeftMs = clampWorklet(3.15 / Math.sqrt(formantRatio), 1.95, 4.55);
  let headerRightMs = clampWorklet(headerLeftMs + 0.16, 1.95, 4.8);
  let collectorMs = clampWorklet(4.25 / Math.sqrt(formantRatio), 2.75, 5.8);
  let headerFeedback = -0.32;
  let collectorFeedback = -0.39;
  let pipeDampingHz = clampWorklet(3600 + (fb.formantHz - 750) * 1.15, 3400, 5600);
  let intakeHelmholtzHz = clampWorklet(fb.intakeResonanceHz * 0.72, 260, 1450);
  let exhaustFormantHz = clampWorklet(fb.formantHz * 0.72, 420, 2250);
  let exhaustFormantQ = clampWorklet(fb.formantQ, 1.2, 3.0);
  let micCrunchDrive = clampWorklet(1.22 + (fb.waveshaperDrive - 12) * 0.03, 1.18, 1.85);
  let combustionSharpness = sharpnessFromDrive;
  let intakePresence = clampWorklet(0.76 + fb.revUpGain * 1.25, 0.56, 1.25);
  let straightCutGain = clampWorklet(dt.straightCutGain * 0.52, 0.18, 0.62);
  let overrunChatterGain = clampWorklet(dt.overrunChatterGain * 0.58, 0.18, 0.60);
  let gearLowPassHz = Math.min(dt.lowPassCutoffHz, 3400);

  if (vehicleId === 'porsche_911_rsr_19_992') {
    // Calibrated directly to Driver's Eye Porsche 911 GT3 R Nordschleife onboard:
    // Deep, weighty 4.2L flat-6 boxer bark + throaty gargle + balanced transaxle whine
    cylinders = 6;
    firingAnglesDeg = [0, 120, 240, 360, 480, 600];
    cylinderBanks = [0, 1, 0, 1, 0, 1];
    turboFactor = 0.0;
    headerLeftMs = 2.65;
    headerRightMs = 2.88;
    collectorMs = 3.85;
    headerFeedback = -0.34;
    collectorFeedback = -0.40;
    pipeDampingHz = 4400;
    intakeHelmholtzHz = 410;
    exhaustFormantHz = 1220;
    exhaustFormantQ = 1.85;
    micCrunchDrive = 1.54;
    combustionSharpness = 1.10;
    intakePresence = 1.24;
    straightCutGain = 0.52;
    overrunChatterGain = 0.54;
    gearLowPassHz = 3200;
  } else if (arch === 'flat6') {
    cylinders = 6;
    firingAnglesDeg = [0, 120, 240, 360, 480, 600];
    cylinderBanks = [0, 1, 0, 1, 0, 1];
    turboFactor = 0.0;
    headerLeftMs = clampWorklet(2.75 / Math.sqrt(formantRatio), 2.15, 3.45);
    headerRightMs = clampWorklet(headerLeftMs + 0.18, 2.2, 3.65);
    collectorMs = clampWorklet(3.9 / Math.sqrt(formantRatio), 3.05, 4.75);
    headerFeedback = -0.33;
    collectorFeedback = -0.40;
    pipeDampingHz = 4350;
    combustionSharpness = 1.05;
    intakePresence = 1.16;
  } else if (arch === 'v8flat') {
    cylinders = 8;
    firingAnglesDeg = [0, 90, 180, 270, 360, 450, 540, 630];
    cylinderBanks = [0, 1, 0, 1, 0, 1, 0, 1];
    turboFactor = 0.0;
    headerLeftMs = 2.42;
    headerRightMs = 2.52;
    collectorMs = 3.55;
    headerFeedback = -0.35;
    collectorFeedback = -0.42;
    pipeDampingHz = 4850;
    combustionSharpness = 1.12;
    intakePresence = 1.08;
    micCrunchDrive = 1.50;
  } else if (arch === 'v8na') {
    cylinders = 8;
    firingAnglesDeg = [0, 90, 180, 270, 360, 450, 540, 630];
    // Cross-plane 90-deg bank grouping (L, L, R, L, R, R, L, R) -> uneven pulse intervals per bank
    cylinderBanks = [0, 0, 1, 0, 1, 1, 0, 1];
    turboFactor = 0.0;
    const isHighRevLmp2 = vehicleId === 'oreca_07_gibson';
    headerLeftMs = isHighRevLmp2 ? 2.58 : clampWorklet(3.25 + (950 - Math.min(950, fb.formantHz)) * 0.0014, 3.0, 4.1);
    headerRightMs = isHighRevLmp2 ? 2.74 : clampWorklet(headerLeftMs + 0.34, 3.2, 4.5);
    collectorMs = isHighRevLmp2 ? 3.72 : clampWorklet(4.75 + (950 - Math.min(950, fb.formantHz)) * 0.0018, 4.3, 5.6);
    headerFeedback = -0.34;
    collectorFeedback = -0.42;
    pipeDampingHz = isHighRevLmp2 ? 4700 : 3850;
    if (vehicleId === 'cadillac_v_series_r') {
      // Retain the bank rumble without burying the exhaust edge under 500 Hz.
      exhaustFormantHz = 1150;
      pipeDampingHz = 5100;
      exhaustFormantQ = 2.7;
    }
    combustionSharpness = isHighRevLmp2 ? 1.12 : 1.02;
    micCrunchDrive = isHighRevLmp2 ? 1.50 : 1.46;
  } else if (arch === 'v8turbo') {
    cylinders = 8;
    firingAnglesDeg = [0, 90, 180, 270, 360, 450, 540, 630];
    const isFlatPlaneTurbo =
      vehicleId === 'mclaren_720s_gt3_evo' ||
      vehicleId === 'porsche_963_lmdh' ||
      vehicleId === 'lamborghini_sc63';
    cylinderBanks = isFlatPlaneTurbo ? [0, 1, 0, 1, 0, 1, 0, 1] : [0, 0, 1, 0, 1, 1, 0, 1];
    turboFactor = clampWorklet((turboBoost - 1.0) * 0.72, 0.35, 0.58);
    headerLeftMs = isFlatPlaneTurbo ? 2.64 : 3.12;
    headerRightMs = isFlatPlaneTurbo ? 2.78 : 3.42;
    collectorMs = isFlatPlaneTurbo ? 3.85 : 4.85;
    headerFeedback = -0.30;
    collectorFeedback = -0.37;
    pipeDampingHz = clampWorklet(3650 + (fb.formantHz - 800) * 0.90, 3400, 4550);
    combustionSharpness = 0.90;
    micCrunchDrive = 1.40;
  } else if (arch === 'v12') {
    cylinders = 12;
    firingAnglesDeg = Array.from({length:12}, (_,i)=>i*60);
    cylinderBanks = firingAnglesDeg.map((_,i)=>i%2);
    headerLeftMs = 2.05;
    headerRightMs = 2.12;
    collectorMs = 3.05;
    pipeDampingHz = 5600;
    combustionSharpness = 1.1;
    turboFactor = 0;
  } else if (arch === 'v10na') {
    cylinders = 10;
    // Odd-fire 54° / 90° V10 crank intervals
    firingAnglesDeg = [0, 54, 144, 198, 288, 342, 432, 486, 576, 630];
    cylinderBanks = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1];
    turboFactor = 0.0;
    headerLeftMs = 2.28;
    headerRightMs = 2.38;
    collectorMs = 3.25;
    headerFeedback = -0.35;
    collectorFeedback = -0.42;
    pipeDampingHz = 5200;
    combustionSharpness = 1.12;
    intakePresence = 1.12;
    micCrunchDrive = 1.48;
  } else if (arch === 'v6turbo') {
    cylinders = 6;
    firingAnglesDeg = [0, 120, 240, 360, 480, 600];
    cylinderBanks = [0, 1, 0, 1, 0, 1];
    turboFactor = clampWorklet((turboBoost - 1.0) * 0.68, 0.40, 0.60);
    headerLeftMs = clampWorklet(2.75 / Math.sqrt(formantRatio), 1.9, 3.3);
    headerRightMs = clampWorklet(headerLeftMs + 0.11, 2.0, 3.45);
    collectorMs = clampWorklet(3.75 / Math.sqrt(formantRatio), 2.7, 4.7);
    headerFeedback = -0.31;
    collectorFeedback = -0.38;
    pipeDampingHz = clampWorklet(3850 + (fb.formantHz - 1000) * 0.95, 3500, 5200);
    combustionSharpness = vehicleId === 'redbull_rb22_2026' ? 1.05 : 0.92;
    micCrunchDrive = 1.35;
  } else if (arch === 'inline6turbo') {
    cylinders = 6;
    firingAnglesDeg = [0, 120, 240, 360, 480, 600];
    // Single inline cylinder bank feeding shared turbo manifold
    cylinderBanks = [0, 0, 0, 0, 0, 0];
    turboFactor = clampWorklet((turboBoost - 1.0) * 0.76, 0.42, 0.52);
    headerLeftMs = clampWorklet(3.25 / Math.sqrt(formantRatio), 2.6, 4.1);
    headerRightMs = clampWorklet(headerLeftMs + 0.08, 2.7, 4.2);
    collectorMs = clampWorklet(4.55 / Math.sqrt(formantRatio), 3.6, 5.5);
    headerFeedback = -0.29;
    collectorFeedback = -0.36;
    pipeDampingHz = 3650;
    combustionSharpness = 0.88;
    micCrunchDrive = 1.34;
  } else {
    const step = 720 / cylinders;
    for (let i = 0; i < cylinders; i++) {
      firingAnglesDeg.push(Number((i * step).toFixed(2)));
      cylinderBanks.push(i % 2);
    }
  }

  return {
    vehicleId,
    recording: recordingConfig(manifest, cylinders),
    orders: manifest.orderFamily ? engineOrders[manifest.orderFamily] : arch === 'v12' ? v12Orders : undefined,
    cylinders,
    firingAnglesDeg,
    cylinderBanks,
    idleRpm: manifest.engine.idleRpm,
    redlineRpm: manifest.engine.redlineRpm,
    limiterRpm: manifest.engine.limiterRpm,
    headerLeftMs: Number(headerLeftMs.toFixed(3)),
    headerRightMs: Number(headerRightMs.toFixed(3)),
    collectorMs: Number(collectorMs.toFixed(3)),
    headerFeedback: clampWorklet(headerFeedback, -0.42, 0.42),
    collectorFeedback: clampWorklet(collectorFeedback, -0.46, 0.46),
    pipeDampingHz: Math.round(pipeDampingHz),
    intakeHelmholtzHz: Math.round(intakeHelmholtzHz),
    exhaustFormantHz: Math.round(exhaustFormantHz),
    exhaustFormantQ: Number(exhaustFormantQ.toFixed(2)),
    turboFactor: Number(turboFactor.toFixed(3)),
    overrunCrackleGain: fb.overrunCrackleGain,
    gearMeshTeeth: dt.gearMeshTeeth,
    diffWhineRatio: dt.diffWhineRatio,
    straightCutGain,
    overrunChatterGain,
    gearLowPassHz,
    micCrunchDrive: Number(micCrunchDrive.toFixed(3)),
    combustionSharpness: Number(combustionSharpness.toFixed(3)),
    intakePresence: Number(intakePresence.toFixed(3)),
  };
}
