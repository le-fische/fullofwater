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
      const angle = t * (Math.PI * 0.5);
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

  formula_apex_2026: {
    engine: {
      firingOrdersPerRev: 3.0,
      fallback: {
        harmonicMultipliers: [1.0, 1.5, 3.0],
        harmonicWeights: [0.95, 0.65, 0.58],
        subWeight: 0.24,
        waveshaperDrive: 14,
        formantHz: 2250,
        formantQ: 2.6,
        intakeResonanceHz: 1450,
        overrunCrackleGain: 0.14,
        revUpGain: 0.36,
        revDownGain: 0.18,
      },
    },
    drivetrain: {
      gearMeshTeeth: 39,
      gearMeshRatios: [1.0, 1.04, 1.09, 1.13, 1.18, 1.22, 1.27, 1.32],
      diffWhineRatio: 15.2,
      straightCutGain: 0.78,
      overrunChatterGain: 0.55,
      lowPassCutoffHz: 3800,
    },
    shifts: {
      ignitionCutMs: 12,
      upshiftPopGain: 0.12,
      downshiftBlipGain: 0.34,
      dogRingClashHz: 3100,
      pneumaticHissGain: 0.14,
    },
    hybrid: { enabled: true, baseFreqHz: 520, maxFreqHz: 2950, deployGain: 0.22, regenGain: 0.26 },
    ignition: { crankHz: 210, flareRpm: 6200 },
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
    ignition: { crankHz: 135, flareRpm: 3800 },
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
      onThrottleSamples: override.engine?.onThrottleSamples ?? base.engine.onThrottleSamples,
      offThrottleSamples: override.engine?.offThrottleSamples ?? base.engine.offThrottleSamples,
      revUpSamples: override.engine?.revUpSamples ?? base.engine.revUpSamples,
      revDownSamples: override.engine?.revDownSamples ?? base.engine.revDownSamples,
      fallback: {
        ...base.engine.fallback,
        ...override.engine?.fallback,
      },
    },
    drivetrain: {
      ...base.drivetrain,
      ...override.drivetrain,
      gearMeshRatios: override.drivetrain?.gearMeshRatios ?? base.drivetrain.gearMeshRatios,
    },
    shifts: {
      ...base.shifts,
      ...override.shifts,
      upshiftSamples: override.shifts?.upshiftSamples ?? base.shifts.upshiftSamples,
      downshiftSamples: override.shifts?.downshiftSamples ?? base.shifts.downshiftSamples,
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

export function resolveVehicleAudioManifest(
  entry: VehicleCatalogEntry,
  jsonOverride?: DeepPartialManifest | null
): VehicleAudioManifest {
  const base = createDefaultManifestForVehicle(entry);
  const codeOverride = VEHICLE_AUDIO_MANIFESTS[entry.id];
  const withCode = mergeVehicleAudioManifest(base, codeOverride);
  return mergeVehicleAudioManifest(withCode, jsonOverride);
}

export interface WorkletEngineConfig {
  vehicleId: string;
  cylinders: number;
  firingAnglesDeg: number[];       // length === cylinders, values in [0, 720)
  cylinderBanks: number[];         // length === cylinders, 0 = Left bank, 1 = Right bank
  idleRpm: number;
  redlineRpm: number;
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
  let pipeDampingHz = clampWorklet(2550 + (fb.formantHz - 750) * 0.85, 2400, 4100);
  let intakeHelmholtzHz = clampWorklet(fb.intakeResonanceHz * 0.72, 260, 1450);
  let exhaustFormantHz = clampWorklet(fb.formantHz * 0.68, 380, 2100);
  let exhaustFormantQ = clampWorklet(fb.formantQ, 1.2, 3.0);
  let micCrunchDrive = clampWorklet(1.18 + (fb.waveshaperDrive - 12) * 0.03, 1.15, 1.85);
  let combustionSharpness = sharpnessFromDrive;
  let intakePresence = clampWorklet(0.72 + fb.revUpGain * 1.25, 0.52, 1.25);
  let straightCutGain = dt.straightCutGain;
  let overrunChatterGain = dt.overrunChatterGain;
  let gearLowPassHz = Math.min(dt.lowPassCutoffHz, 3600);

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
    pipeDampingHz = 3400;
    intakeHelmholtzHz = 410;
    exhaustFormantHz = 1180;
    exhaustFormantQ = 1.85;
    micCrunchDrive = 1.52;
    combustionSharpness = 1.08;
    intakePresence = 1.24;
    straightCutGain = 0.88;
    overrunChatterGain = 0.82;
    gearLowPassHz = 3400;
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
    pipeDampingHz = 3300;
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
    pipeDampingHz = 3650;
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
    pipeDampingHz = isHighRevLmp2 ? 3550 : 2750;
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
    pipeDampingHz = clampWorklet(2650 + (fb.formantHz - 800) * 0.65, 2400, 3450);
    combustionSharpness = 0.90;
    micCrunchDrive = 1.40;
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
    pipeDampingHz = 3950;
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
    pipeDampingHz = clampWorklet(2750 + (fb.formantHz - 1000) * 0.75, 2450, 3900);
    combustionSharpness = vehicleId === 'formula_apex_2026' ? 1.05 : 0.92;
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
    pipeDampingHz = 2650;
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
    cylinders,
    firingAnglesDeg,
    cylinderBanks,
    idleRpm: manifest.engine.idleRpm,
    redlineRpm: manifest.engine.redlineRpm,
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
