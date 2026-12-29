/**
 * Modular Multi-Vehicle Database & Registry
 * Supports multi-class race vehicle management (GT, F1, Prototype).
 */

import { CarProfile } from './types';
import { buildSpecVehicle } from './vehicle-spec-builder';
import { REDBULL_RB22_2026 } from '../vehicles/redbull-rb22/rb22-profile';
import { PORSCHE_963_LMDH } from '../vehicles/porsche-963/p963-profile';

export interface VehicleWrapBounds {
  zMin: number;
  zMax: number;
  yMin: number;
  yMax: number;
  xMin: number;
  xMax: number;
  frontBumperZ: number;
  frontBumperYMax: number;
}

export interface VehicleAudioProfile {
  architecture: string;
  baseFreqHz: number;
  cylinders: number;
  turboBoost: number;
  redlineRpm: number;
}

export type VehicleClassId = 'gt' | 'f1' | 'prototype';

export interface VehicleSoundConfig {
  classId: VehicleClassId;
  gearMeshTeeth: number;
  diffWhineRatio: number;
  engineCylinders: number;
  samplePaths: {
    shiftUp?: string;
    shiftDown?: string;
    backfire?: string;
    transmissionWhine?: string;
    engineIdle?: string;
    engineRedline?: string;
  };
}

export interface VehicleCatalogEntry extends CarProfile {
  trim: 'race';
  category: 'gt' | 'f1' | 'prototype';
  year: number;
  description: string;
  modelPath: string;
  modelOffset: [number, number, number];
  wrapBounds: VehicleWrapBounds;
  cockpitType: 'gt' | 'f1' | 'prototype';
  cockpitEyeOffset: [number, number, number];
  audioProfile: VehicleAudioProfile;
}

const PORSCHE_WRAP_BOUNDS: VehicleWrapBounds = {
  zMin: -2.36, zMax: 2.20, yMin: 0.15, yMax: 1.26,
  xMin: -0.95, xMax: 0.95, frontBumperZ: 1.68, frontBumperYMax: 0.75,
};

const GT_VISUALS = {
  modelPath: '/assets/cars/porsche_992_rsr/model.glb',
  modelOffset: [0, -0.39, 0] as [number, number, number],
  wrapBounds: PORSCHE_WRAP_BOUNDS,
  cockpitType: 'gt' as const,
  cockpitEyeOffset: [0.31, 0.53, 0.08] as [number, number, number],
};

// 1. Porsche 911 GT3 R (992) (replaced street GT3 RS model with true GT3 R racecar)
export const PORSCHE_992_RSR: VehicleCatalogEntry = {
  id: 'porsche_911_rsr_19_992',
  name: 'Porsche 911 GT3 R (992)',
  class: 'GT3',
  category: 'gt',
  trim: 'race',
  year: 2024,
  description: '4.2L naturally aspirated flat-six 992 GT3 R endurance racecar built for WEC, IMSA, and Nürburgring 24h.',
  ...GT_VISUALS,
  audioProfile: { architecture: 'flat6', baseFreqHz: 96, cylinders: 6, turboBoost: 1, redlineRpm: 9000 },
  specs: {
    engine: '4.2L Naturally Aspirated Flat-6',
    powerPS: 515,
    torqueNm: 470,
    weightKg: 1242,
    topSpeedKmh: 298,
    topSpeedDrsKmh: 318,
  },
  chassis: {
    massKg: 1242,
    cgHeightM: 0.40,
    frontWeightFraction: 0.43,
    wheelbaseM: 2.455,
    trackFrontM: 1.540,
    trackRearM: 1.540,
    inertiaTensor: [1650, 420, 1850],
  },
  suspension: {
    front: {
      springNPerM: 125000,
      bumpNsPerM: 14000,
      reboundNsPerM: 16000,
      travelM: 0.095,
      antiRollNmPerRad: 95000,
    },
    rear: {
      springNPerM: 145000,
      bumpNsPerM: 16000,
      reboundNsPerM: 18000,
      travelM: 0.095,
      antiRollNmPerRad: 105000,
    },
  },
  tires: {
    compound: 'slick_medium',
    front: {
      radiusM: 0.342,
      widthM: 0.305,
      pacejkaLat: { B: 12.5, C: 1.85, D: 1.78, E: 0.95 },
      pacejkaLong: { B: 14.5, C: 1.65, D: 1.55, E: 0.95 },
    },
    rear: {
      radiusM: 0.354,
      widthM: 0.315,
      pacejkaLat: { B: 12.5, C: 1.85, D: 1.80, E: 0.95 },
      pacejkaLong: { B: 14.5, C: 1.65, D: 1.55, E: 0.95 },
    },
  },
  steering: {
    maxWheelAngleDeg: 34.0,
    maxRateDegPerS: 480.0,
    highSpeedLockFraction: 0.42,
    speedSensitivityStartKmh: 85.0,
  },
  engine: {
    type: 'ice',
    idleRpm: 2000,
    redlineRpm: 9000,
    limiterRpm: 9250,
    inertiaKgM2: 0.11,
    engineBrakeNm: 85,
    torqueCurve: [
      [2000, 280],
      [3500, 360],
      [5500, 440],
      [7200, 470],
      [8200, 460],
      [9000, 420],
      [9250, 370],
    ],
  },
  transmission: {
    type: 'sequential',
    auto: true,
    ratios: [3.18, 2.25, 1.78, 1.48, 1.26, 1.10],
    reverse: -3.20,
    finalDrive: 3.44,
    shiftTimeS: 0.045,
    upshiftRpm: 8800,
    downshiftRpm: 6200,
  },
  brakes: {
    maxTorqueNm: 6800,
    frontBias: 0.52,
    padFrictionCoeff: 0.48,
    initialTempC: 180,
  },
  aero: {
    dragCdA: 0.88,
    downforceClA: 3.42,
    aeroBalanceFront: 0.45,
    drs: {
      dragReduction: 0.28,
      downforceReduction: 0.35,
    },
  },
  assists: {
    tractionControl: 0.65,
    abs: true,
    stability: 0.45,
    counterSteer: 0.30,
    throttleRampS: 0.05,
    brakeRampS: 0.05,
  },
};

// 2. Porsche 963 LMDh (Le Mans Prototype Hypercar) — imported from src/vehicles/porsche-963/p963-profile.ts
export { PORSCHE_963_LMDH };

function buildHypercarFromBenchmark(opts: {
  id: string;
  name: string;
  class?: 'Hypercar' | 'GTP';
  year: number;
  description: string;
  engineLabel: string;
  wheelbaseM: number;
  trackFrontM: number;
  trackRearM: number;
  redlineRpm: number;
  audio: VehicleCatalogEntry['audioProfile'];
  cockpitEyeOffset: [number, number, number];
}): VehicleCatalogEntry {
  const base = PORSCHE_963_LMDH;
  const rpmScale = opts.redlineRpm / base.engine.redlineRpm;
  return {
    ...base,
    id: opts.id,
    name: opts.name,
    class: opts.class ?? 'Hypercar',
    year: opts.year,
    description: opts.description,
    modelPath: `/assets/cars/${opts.id}/model.glb`,
    modelOffset: [0, -0.41, 0],
    cockpitEyeOffset: opts.cockpitEyeOffset,
    audioProfile: opts.audio,
    specs: {
      ...base.specs,
      engine: opts.engineLabel,
    },
    chassis: {
      ...base.chassis,
      wheelbaseM: opts.wheelbaseM,
      trackFrontM: opts.trackFrontM,
      trackRearM: opts.trackRearM,
    },
    engine: {
      ...base.engine,
      idleRpm: Math.round(base.engine.idleRpm * rpmScale),
      redlineRpm: opts.redlineRpm,
      limiterRpm: Math.round(base.engine.limiterRpm * rpmScale),
      torqueCurve: base.engine.torqueCurve.map(([rpm, tq]) => [
        Math.round(rpm * rpmScale),
        Math.round(tq / rpmScale),
      ]),
    },
    transmission: {
      ...base.transmission,
      finalDrive: Number((base.transmission.finalDrive * rpmScale).toFixed(3)),
      upshiftRpm: Math.round(base.transmission.upshiftRpm * rpmScale),
      downshiftRpm: Math.round(base.transmission.downshiftRpm * rpmScale),
    },
  };
}

function buildGT3FromBenchmark(opts: {
  id: string;
  name: string;
  year: number;
  description: string;
  engineLabel: string;
  wheelbaseM: number;
  trackFrontM: number;
  trackRearM: number;
  isFrontEngine: boolean;
  redlineRpm: number;
  audio: VehicleCatalogEntry['audioProfile'];
  cockpitEyeOffset: [number, number, number];
}): VehicleCatalogEntry {
  const base = PORSCHE_992_RSR;
  const rpmScale = opts.redlineRpm / base.engine.redlineRpm;
  return {
    ...base,
    id: opts.id,
    name: opts.name,
    year: opts.year,
    description: opts.description,
    modelPath: `/assets/cars/${opts.id}/model.glb`,
    modelOffset: [0, -0.388, 0],
    cockpitEyeOffset: opts.cockpitEyeOffset,
    audioProfile: opts.audio,
    specs: {
      ...base.specs,
      engine: opts.engineLabel,
    },
    chassis: {
      ...base.chassis,
      frontWeightFraction: opts.isFrontEngine ? 0.48 : 0.44,
      wheelbaseM: opts.wheelbaseM,
      trackFrontM: opts.trackFrontM,
      trackRearM: opts.trackRearM,
    },
    engine: {
      ...base.engine,
      idleRpm: Math.round(base.engine.idleRpm * rpmScale),
      redlineRpm: opts.redlineRpm,
      limiterRpm: Math.round(base.engine.limiterRpm * rpmScale),
      torqueCurve: base.engine.torqueCurve.map(([rpm, tq]) => [
        Math.round(rpm * rpmScale),
        Math.round(tq / rpmScale),
      ]),
    },
    transmission: {
      ...base.transmission,
      finalDrive: Number((base.transmission.finalDrive * rpmScale).toFixed(3)),
      upshiftRpm: Math.round(base.transmission.upshiftRpm * rpmScale),
      downshiftRpm: Math.round(base.transmission.downshiftRpm * rpmScale),
    },
    brakes: {
      ...base.brakes,
      frontBias: opts.isFrontEngine ? 0.545 : 0.52,
    },
  };
}

const ORECA_07_BASE = buildSpecVehicle({
  id: 'oreca_07_gibson', name: 'Oreca 07 Gibson', class: 'LMP2', category: 'prototype', year: 2024,
  description: 'Regulated IMSA/WEC Gibson GK428 4.2L NA V8 LMP2 (restricted output, 950 kg minimum weight).',
  engineLabel: '4.2L Gibson GK428 NA V8', powerPS: 550, torqueNm: 478, weightKg: 950, topSpeedKmh: 308,
  frontWeightFraction: 0.465, wheelbaseM: 2.950, trackFrontM: 1.600, trackRearM: 1.590, redlineRpm: 8500,
  gearRatios: [2.88, 2.18, 1.72, 1.40, 1.16, 0.97], finalDrive: 3.25, dragCdA: 0.80, downforceClA: 3.55,
  aeroBalanceFront: 0.465, abs: false, tractionControl: 0.45, tireGrip: 1.72,
  audio: { architecture: 'v8na', baseFreqHz: 110, cylinders: 8, turboBoost: 1.0, redlineRpm: 8500 },
  cockpitType: 'prototype', cockpitEyeOffset: [-0.18, 0.43, 0.44], tireRadiusFront: 0.348, tireRadiusRear: 0.355,
});

export const ORECA_07_GIBSON: VehicleCatalogEntry = {
  ...ORECA_07_BASE,
  tires: {
    ...ORECA_07_BASE.tires,
    front: {
      ...ORECA_07_BASE.tires.front,
      pacejkaLat: { B: 14.2, C: 1.88, D: 1.72, E: 0.95 },
      pacejkaLong: { B: 15.0, C: 1.68, D: 1.71, E: 0.95 },
    },
    rear: {
      ...ORECA_07_BASE.tires.rear,
      pacejkaLat: { B: 14.2, C: 1.88, D: 1.71, E: 0.95 },
      pacejkaLong: { B: 15.0, C: 1.68, D: 1.69, E: 0.95 },
    },
  },
  suspension: {
    front: {
      ...ORECA_07_BASE.suspension.front,
      antiRollNmPerRad: 74000,
    },
    rear: {
      ...ORECA_07_BASE.suspension.rear,
      antiRollNmPerRad: 98000,
    },
  },
  steering: {
    maxWheelAngleDeg: 25.0,
    maxRateDegPerS: 440,
    highSpeedLockFraction: 0.42,
    speedSensitivityStartKmh: 72,
  },
  brakes: {
    maxTorqueNm: 6400,
    frontBias: 0.545,
    padFrictionCoeff: 0.52,
    initialTempC: 290,
  },
  assists: {
    tractionControl: 0.45,
    abs: false,
    stability: 0.34,
    counterSteer: 0.30,
    throttleRampS: 0.10,
    brakeRampS: 0.085,
  },
};

export const FERRARI_296_GT3 = buildGT3FromBenchmark({
  id: 'ferrari_296_gt3', name: 'Ferrari 296 GT3', year: 2024,
  description: '3.0L 120-degree twin-turbo V6 GT3 challenger with agile mid-engine balance.',
  engineLabel: '3.0L 120° Twin-Turbo V6', isFrontEngine: false,
  wheelbaseM: 2.660, trackFrontM: 1.660, trackRearM: 1.640, redlineRpm: 8000,
  audio: { architecture: 'v6turbo', baseFreqHz: 102, cylinders: 6, turboBoost: 1.55, redlineRpm: 8000 },
  cockpitEyeOffset: [0.31, 0.50, 0.16],
});

export const BMW_M4_GT3 = buildGT3FromBenchmark({
  id: 'bmw_m4_gt3', name: 'BMW M4 GT3', year: 2024,
  description: 'Front-mid P58 3.0L twin-turbo inline-six endurance GT3 with planted front stability.',
  engineLabel: '3.0L Twin-Turbo Inline-6', isFrontEngine: true,
  wheelbaseM: 2.917, trackFrontM: 1.670, trackRearM: 1.660, redlineRpm: 7400,
  audio: { architecture: 'inline6turbo', baseFreqHz: 92, cylinders: 6, turboBoost: 1.5, redlineRpm: 7400 },
  cockpitEyeOffset: [0.31, 0.64, -0.36],
});

export const CORVETTE_Z06_GT3_R = buildGT3FromBenchmark({
  id: 'corvette_z06_gt3_r', name: 'Chevrolet Corvette Z06 GT3.R', year: 2024,
  description: '5.5L LT6 flat-plane-crank naturally aspirated V8 GT3 machine for WEC LMGT3 and IMSA GTD PRO.',
  engineLabel: '5.5L Flat-Plane NA V8', isFrontEngine: false,
  wheelbaseM: 2.722, trackFrontM: 1.665, trackRearM: 1.655, redlineRpm: 8600,
  audio: { architecture: 'v8flat', baseFreqHz: 112, cylinders: 8, turboBoost: 1.0, redlineRpm: 8600 },
  cockpitEyeOffset: [0.32, 0.54, -0.04],
});

export const FERRARI_499P = buildHypercarFromBenchmark({
  id: 'ferrari_499p', name: 'Ferrari 499P LMH', year: 2024,
  description: 'Le Mans winning 3.0L twin-turbo V6 LMH prototype with front-axle ERS recovery.',
  engineLabel: '3.0L Twin-Turbo V6 Hybrid',
  wheelbaseM: 3.150, trackFrontM: 1.625, trackRearM: 1.605, redlineRpm: 9500,
  audio: { architecture: 'v6turbo', baseFreqHz: 118, cylinders: 6, turboBoost: 1.65, redlineRpm: 9500 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});

export const TOYOTA_GR010 = buildHypercarFromBenchmark({
  id: 'toyota_gr010', name: 'Toyota GR010 Hybrid', year: 2024,
  description: '3.5L twin-turbo V6 LMH championship prototype engineered for stint consistency.',
  engineLabel: '3.5L Twin-Turbo V6 Hybrid',
  wheelbaseM: 3.130, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 9200,
  audio: { architecture: 'v6turbo', baseFreqHz: 114, cylinders: 6, turboBoost: 1.6, redlineRpm: 9200 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});

export const CADILLAC_V_SERIES_R = buildHypercarFromBenchmark({
  id: 'cadillac_v_series_r', name: 'Cadillac V-Series.R', year: 2024,
  description: '5.5L naturally aspirated DOHC V8 LMDh prototype with unmistakable cross-plane bark.',
  engineLabel: '5.5L NA V8 Hybrid',
  wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8800,
  audio: { architecture: 'v8na', baseFreqHz: 90, cylinders: 8, turboBoost: 1.0, redlineRpm: 8800 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});

export const BMW_M_HYBRID_V8 = buildHypercarFromBenchmark({
  id: 'bmw_m_hybrid_v8', name: 'BMW M Hybrid V8', year: 2024,
  description: '4.0L twin-turbo V8 LMDh prototype built on the Dallara spine for WEC and IMSA.',
  engineLabel: '4.0L Twin-Turbo V8 Hybrid',
  wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8600,
  audio: { architecture: 'v8turbo', baseFreqHz: 112, cylinders: 8, turboBoost: 1.55, redlineRpm: 8600 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});

export const ACURA_ARX_06 = buildHypercarFromBenchmark({
  id: 'acura_arx_06', name: 'Acura ARX-06', class: 'GTP', year: 2024,
  description: 'High-revving 2.4L twin-turbo V6 IMSA GTP prototype built on the Oreca LMDh chassis.',
  engineLabel: '2.4L Twin-Turbo V6 Hybrid',
  wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 10000,
  audio: { architecture: 'v6turbo', baseFreqHz: 124, cylinders: 6, turboBoost: 1.65, redlineRpm: 10000 },
  cockpitEyeOffset: [0.11, 0.42, 0.52],
});

export const ALPINE_A424 = buildHypercarFromBenchmark({
  id: 'alpine_a424', name: 'Alpine A424', year: 2024,
  description: '3.4L single-turbo Mecachrome V6 hybrid Hypercar targeting long-straight Le Mans efficiency.',
  engineLabel: '3.4L Single-Turbo V6 Hybrid',
  wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 9000,
  audio: { architecture: 'v6turbo', baseFreqHz: 112, cylinders: 6, turboBoost: 1.5, redlineRpm: 9000 },
  cockpitEyeOffset: [0.165, 0.41, 0.56],
});

export const PEUGEOT_9X8_2024 = buildHypercarFromBenchmark({
  id: 'peugeot_9x8_2024', name: 'Peugeot 9X8 (2024 Spec)', year: 2024,
  description: '2.6L twin-turbo V6 hybrid AWD LMH updated with rear wing aero and staggered tire widths.',
  engineLabel: '2.6L Twin-Turbo V6 Hybrid',
  wheelbaseM: 3.045, trackFrontM: 1.610, trackRearM: 1.600, redlineRpm: 9200,
  audio: { architecture: 'v6turbo', baseFreqHz: 116, cylinders: 6, turboBoost: 1.6, redlineRpm: 9200 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});

export const LAMBORGHINI_SC63 = buildHypercarFromBenchmark({
  id: 'lamborghini_sc63', name: 'Lamborghini SC63', year: 2024,
  description: '3.8L twin-turbo V8 Ligier-spined LMDh built for WEC and IMSA endurance competition.',
  engineLabel: '3.8L Twin-Turbo V8 Hybrid',
  wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8800,
  audio: { architecture: 'v8turbo', baseFreqHz: 116, cylinders: 8, turboBoost: 1.6, redlineRpm: 8800 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});

export const LIGIER_JS_P320 = buildSpecVehicle({
  id: 'ligier_js_p320', name: 'Ligier JS P320', class: 'LMP3', category: 'prototype', year: 2024,
  description: 'Nissan VK56 5.6L V8 LMP3 prototype for ELMS, Le Mans Cup, and Asian Le Mans Series.',
  engineLabel: '5.6L Nissan VK56 NA V8', powerPS: 460, torqueNm: 540, weightKg: 950, topSpeedKmh: 292,
  frontWeightFraction: 0.45, wheelbaseM: 2.860, trackFrontM: 1.580, trackRearM: 1.560, redlineRpm: 7200,
  gearRatios: [2.95, 2.20, 1.72, 1.38, 1.15, 0.98], finalDrive: 3.30, dragCdA: 0.88, downforceClA: 2.45,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.40, tireGrip: 1.56,
  audio: { architecture: 'v8na', baseFreqHz: 94, cylinders: 8, turboBoost: 1.0, redlineRpm: 7200 },
  cockpitType: 'prototype', cockpitEyeOffset: [-0.23, 0.46, 0.38], tireRadiusFront: 0.340, tireRadiusRear: 0.348,
});

export const ASTON_MARTIN_VANTAGE_GT3_EVO = buildGT3FromBenchmark({
  id: 'aston_martin_vantage_gt3_evo', name: 'Aston Martin Vantage AMR GT3 Evo', year: 2024,
  description: '4.0L twin-turbo V8 front-mid GT3 contender with high-stability aero balance.',
  engineLabel: '4.0L Twin-Turbo V8', isFrontEngine: true,
  wheelbaseM: 2.704, trackFrontM: 1.660, trackRearM: 1.650, redlineRpm: 7200,
  audio: { architecture: 'v8turbo', baseFreqHz: 92, cylinders: 8, turboBoost: 1.5, redlineRpm: 7200 },
  cockpitEyeOffset: [0.36, 0.54, -0.40],
});

export const FORD_MUSTANG_GT3 = buildGT3FromBenchmark({
  id: 'ford_mustang_gt3', name: 'Ford Mustang GT3', year: 2024,
  description: '5.4L Coyote-based naturally aspirated V8 GT3 racer developed by Ford Performance and Multimatic.',
  engineLabel: '5.4L NA Coyote V8', isFrontEngine: true,
  wheelbaseM: 2.720, trackFrontM: 1.670, trackRearM: 1.660, redlineRpm: 7800,
  audio: { architecture: 'v8na', baseFreqHz: 96, cylinders: 8, turboBoost: 1.0, redlineRpm: 7800 },
  cockpitEyeOffset: [0.30, 0.57, -0.26],
});

export const MERCEDES_AMG_GT3_EVO = buildGT3FromBenchmark({
  id: 'mercedes_amg_gt3_evo', name: 'Mercedes-AMG GT3 Evo', year: 2024,
  description: '6.2L M159 naturally aspirated V8 endurance icon built for long-stint predictability.',
  engineLabel: '6.2L NA V8', isFrontEngine: true,
  wheelbaseM: 2.630, trackFrontM: 1.665, trackRearM: 1.655, redlineRpm: 7400,
  audio: { architecture: 'v8na', baseFreqHz: 94, cylinders: 8, turboBoost: 1.0, redlineRpm: 7400 },
  cockpitEyeOffset: [0.41, 0.55, -0.46],
});

export const AUDI_R8_LMS_GT3_EVO2 = buildGT3FromBenchmark({
  id: 'audi_r8_lms_gt3_evo2', name: 'Audi R8 LMS GT3 Evo II', year: 2024,
  description: '5.2L naturally aspirated V10 mid-engine GT3 specialist with screaming top-end.',
  engineLabel: '5.2L NA V10', isFrontEngine: false,
  wheelbaseM: 2.650, trackFrontM: 1.660, trackRearM: 1.650, redlineRpm: 8700,
  audio: { architecture: 'v10na', baseFreqHz: 128, cylinders: 10, turboBoost: 1.0, redlineRpm: 8700 },
  cockpitEyeOffset: [0.33, 0.52, 0.24],
});

export const MCLAREN_720S_GT3_EVO = buildGT3FromBenchmark({
  id: 'mclaren_720s_gt3_evo', name: 'McLaren 720S GT3 Evo', year: 2024,
  description: 'Carbon-tub 4.0L twin-turbo V8 GT3 weapon tuned for razor-sharp high-speed turn-in.',
  engineLabel: '4.0L Twin-Turbo V8', isFrontEngine: false,
  wheelbaseM: 2.670, trackFrontM: 1.660, trackRearM: 1.650, redlineRpm: 8200,
  audio: { architecture: 'v8turbo', baseFreqHz: 108, cylinders: 8, turboBoost: 1.6, redlineRpm: 8200 },
  cockpitEyeOffset: [0.28, 0.55, 0.24],
});

export const PORSCHE_718_CAYMAN_GT4_RS = buildSpecVehicle({
  id: 'porsche_718_cayman_gt4_rs', name: 'Porsche 718 Cayman GT4 RS Clubsport', class: 'GT4', category: 'gt', year: 2024,
  description: '4.0L NA flat-six 9,000 RPM GT4 Clubsport racer with balanced mid-engine chassis.',
  engineLabel: '4.0L NA Flat-6', powerPS: 460, torqueNm: 425, weightKg: 1335, topSpeedKmh: 268,
  frontWeightFraction: 0.45, wheelbaseM: 2.482, trackFrontM: 1.560, trackRearM: 1.545, redlineRpm: 9000,
  gearRatios: [3.40, 2.42, 1.85, 1.48, 1.24, 1.08], finalDrive: 3.60, dragCdA: 0.92, downforceClA: 1.80,
  aeroBalanceFront: 0.43, abs: true, tractionControl: 0.65,
  audio: { architecture: 'flat6', baseFreqHz: 94, cylinders: 6, turboBoost: 1.0, redlineRpm: 9000 },
  cockpitType: 'gt', cockpitEyeOffset: [0.335, 0.57, -0.05],
});

export const TOYOTA_GR_SUPRA_GT4_EVO = buildSpecVehicle({
  id: 'toyota_gr_supra_gt4_evo', name: 'Toyota GR Supra GT4 EVO', class: 'GT4', category: 'gt', year: 2024,
  description: '3.0L single-scroll turbo inline-six GT4 touring/endurance club racer.',
  engineLabel: '3.0L Turbo Inline-6', powerPS: 460, torqueNm: Math.round(425 / (7200 / 9000)), weightKg: 1335, topSpeedKmh: 268,
  frontWeightFraction: 0.50, wheelbaseM: 2.470, trackFrontM: 1.590, trackRearM: 1.580, redlineRpm: 7200,
  gearRatios: [3.40, 2.42, 1.85, 1.48, 1.24, 1.08], finalDrive: Number((3.60 * (7200 / 9000)).toFixed(3)), dragCdA: 0.92, downforceClA: 1.80,
  aeroBalanceFront: 0.44, abs: true, tractionControl: 0.65,
  audio: { architecture: 'inline6turbo', baseFreqHz: 86, cylinders: 6, turboBoost: 1.45, redlineRpm: 7200 },
  cockpitType: 'gt', cockpitEyeOffset: [-0.39, 0.55, -0.40],
});

function build2026F1Car(opts: {
  id: string;
  name: string;
  engineLabel: string;
  description: string;
  modelPath?: string;
  baseFreqHz?: number;
}): VehicleCatalogEntry {
  return {
    ...REDBULL_RB22_2026,
    id: opts.id,
    name: opts.name,
    description: opts.description,
    modelPath: opts.modelPath ?? `/assets/cars/${opts.id}/model.glb`,
    modelOffset: opts.modelPath ? REDBULL_RB22_2026.modelOffset : [0, -0.41, 0],
    audioProfile: {
      ...REDBULL_RB22_2026.audioProfile,
      baseFreqHz: opts.baseFreqHz ?? 255,
    },
    specs: {
      ...REDBULL_RB22_2026.specs,
      engine: opts.engineLabel,
    },
  };
}

export const FERRARI_SF26_2026 = build2026F1Car({
  id: 'ferrari_sf26_2026', name: 'Scuderia Ferrari SF-26',
  engineLabel: '1.6L Ferrari 067/6 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
  description: '2026 Scuderia Ferrari SF-26 with active aero X/Z modes and Ferrari 067/6 power unit.',
  baseFreqHz: 262,
});
export const MCLAREN_MCL40_2026 = build2026F1Car({
  id: 'mclaren_mcl40_2026', name: 'McLaren MCL40',
  engineLabel: '1.6L Mercedes-AMG M17 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
  description: '2026 McLaren Formula 1 MCL40 tuned for high-speed cornering downforce.',
  baseFreqHz: 252,
});
export const MERCEDES_W17_2026 = build2026F1Car({
  id: 'mercedes_w17_2026', name: 'Mercedes-AMG W17',
  engineLabel: '1.6L Mercedes-AMG M17 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
  description: '2026 Mercedes-AMG Petronas W17 Silver Arrow with balanced active aero efficiency.',
  baseFreqHz: 250,
});
export const ASTON_MARTIN_AMR26_2026 = build2026F1Car({
  id: 'aston_martin_amr26_2026', name: 'Aston Martin AMR26',
  engineLabel: '1.6L Honda RA626H V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
  description: '2026 Aston Martin Aramco AMR26 powered by Honda RA626H hybrid unit.',
  baseFreqHz: 248,
});
export const ALPINE_A526_2026 = build2026F1Car({
  id: 'alpine_a526_2026', name: 'BWT Alpine A526',
  engineLabel: '1.6L Mercedes-AMG M17 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
  description: '2026 BWT Alpine F1 A526 challenger running Mercedes customer power unit.',
  baseFreqHz: 249,
});
export const WILLIAMS_FW48_2026 = build2026F1Car({
  id: 'williams_fw48_2026', name: 'Williams FW48',
  engineLabel: '1.6L Mercedes-AMG M17 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
  description: '2026 Atlassian Williams Racing FW48 featuring low-drag straight-line efficiency.',
  baseFreqHz: 251,
});
export const HAAS_VF26_2026 = build2026F1Car({
  id: 'haas_vf26_2026', name: 'Haas VF-26',
  engineLabel: '1.6L Ferrari 067/6 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
  description: '2026 MoneyGram Haas F1 VF-26 powered by Ferrari 067/6 power unit.',
  baseFreqHz: 260,
});
export const RACING_BULLS_VCARB03_2026 = build2026F1Car({
  id: 'racing_bulls_vcarb03_2026', name: 'Racing Bulls VCARB 03',
  engineLabel: '1.6L Red Bull Ford V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
  description: '2026 Visa Cash App Racing Bulls VCARB 03 powered by Red Bull Ford power unit.',
  baseFreqHz: 256,
});
export const AUDI_R26_2026 = build2026F1Car({
  id: 'audi_r26_2026', name: 'Audi R26',
  engineLabel: '1.6L Audi AFR 26 Hybrid V6 Turbo (400 kW ICE + 350 kW MGU-K)',
  description: '2026 Audi F1 Team R26 works debut challenger.',
  baseFreqHz: 244,
});
export const CADILLAC_MAC26_2026 = build2026F1Car({
  id: 'cadillac_mac26_2026', name: 'Cadillac MAC-26',
  engineLabel: '1.6L Ferrari 067/6 V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
  description: '2026 Cadillac Formula 1 Team MAC-26 debut chassis.',
  baseFreqHz: 258,
});

export const ASTON_MARTIN_VALKYRIE_LMH = buildHypercarFromBenchmark({
  id: 'aston_martin_valkyrie_lmh', name: 'Aston Martin Valkyrie LMH', year: 2026,
  description: 'Aston Martin Valkyrie LMH with a 6.5L naturally aspirated V12 and The Heart of Racing colours.',
  engineLabel: '6.5L naturally aspirated V12',
  wheelbaseM: 3.18, trackFrontM: 1.645, trackRearM: 1.64, redlineRpm: 9500,
  audio: { architecture: 'v12', baseFreqHz: 168, cylinders: 12, turboBoost: 1, redlineRpm: 9500 },
  cockpitEyeOffset: [0.16, 0.42, 0.38],
});
ASTON_MARTIN_VALKYRIE_LMH.engine = {
  ...ASTON_MARTIN_VALKYRIE_LMH.engine,
  type: 'ice',
  torqueCurve: ASTON_MARTIN_VALKYRIE_LMH.engine.torqueCurve.map(([rpm, tq]) => [
    rpm,
    Math.round(tq * 1.092),
  ]),
};
ASTON_MARTIN_VALKYRIE_LMH.brakes = {
  ...ASTON_MARTIN_VALKYRIE_LMH.brakes,
  maxTorqueNm: 6600,
};
delete ASTON_MARTIN_VALKYRIE_LMH.ers;

export const LEXUS_RC_F_GT3 = buildGT3FromBenchmark({
  id: 'lexus_rc_f_gt3', name: 'Lexus RC F GT3', year: 2018,
  description: 'Lexus RC F GT3 with a 5.4L naturally aspirated V8 and Emil Frey Racing colours.',
  engineLabel: '5.4L naturally aspirated V8', isFrontEngine: true,
  wheelbaseM: 2.73, trackFrontM: 1.7, trackRearM: 1.64, redlineRpm: 7500,
  audio: { architecture: 'v8na', baseFreqHz: 112, cylinders: 8, turboBoost: 1, redlineRpm: 7500 },
  cockpitEyeOffset: [0.37, 0.56, -0.08],
});

export const LAMBORGHINI_HURACAN_GT3_EVO2 = buildGT3FromBenchmark({
  id: 'lamborghini_huracan_gt3_evo2', name: 'Lamborghini Huracán GT3 EVO2', year: 2023,
  description: 'Lamborghini Huracán GT3 EVO2 with a 5.2L naturally aspirated V10 and Lamborghini Squadra Corse colours.',
  engineLabel: '5.2L naturally aspirated V10', isFrontEngine: false,
  wheelbaseM: 2.62, trackFrontM: 1.61, trackRearM: 1.58, redlineRpm: 8500,
  audio: { architecture: 'v10na', baseFreqHz: 140, cylinders: 10, turboBoost: 1, redlineRpm: 8500 },
  cockpitEyeOffset: [0.31, 0.50, 0.12],
});

export const VEHICLE_DATABASE: Record<string, VehicleCatalogEntry> = {
  porsche_911_rsr_19_992: PORSCHE_992_RSR,
  redbull_rb22_2026: REDBULL_RB22_2026,
  ferrari_sf26_2026: FERRARI_SF26_2026,
  mclaren_mcl40_2026: MCLAREN_MCL40_2026,
  mercedes_w17_2026: MERCEDES_W17_2026,
  aston_martin_amr26_2026: ASTON_MARTIN_AMR26_2026,
  alpine_a526_2026: ALPINE_A526_2026,
  williams_fw48_2026: WILLIAMS_FW48_2026,
  haas_vf26_2026: HAAS_VF26_2026,
  racing_bulls_vcarb03_2026: RACING_BULLS_VCARB03_2026,
  audi_r26_2026: AUDI_R26_2026,
  cadillac_mac26_2026: CADILLAC_MAC26_2026,
  porsche_963_lmdh: PORSCHE_963_LMDH,
  oreca_07_gibson: ORECA_07_GIBSON,
  aston_martin_valkyrie_lmh: ASTON_MARTIN_VALKYRIE_LMH,
  lexus_rc_f_gt3: LEXUS_RC_F_GT3,
  lamborghini_huracan_gt3_evo2: LAMBORGHINI_HURACAN_GT3_EVO2,
  ferrari_296_gt3: FERRARI_296_GT3,
  bmw_m4_gt3: BMW_M4_GT3,
  corvette_z06_gt3_r: CORVETTE_Z06_GT3_R,
  ferrari_499p: FERRARI_499P,
  toyota_gr010: TOYOTA_GR010,
  cadillac_v_series_r: CADILLAC_V_SERIES_R,
  bmw_m_hybrid_v8: BMW_M_HYBRID_V8,
  acura_arx_06: ACURA_ARX_06,
  alpine_a424: ALPINE_A424,
  peugeot_9x8_2024: PEUGEOT_9X8_2024,
  lamborghini_sc63: LAMBORGHINI_SC63,
  ligier_js_p320: LIGIER_JS_P320,
  aston_martin_vantage_gt3_evo: ASTON_MARTIN_VANTAGE_GT3_EVO,
  ford_mustang_gt3: FORD_MUSTANG_GT3,
  mercedes_amg_gt3_evo: MERCEDES_AMG_GT3_EVO,
  audi_r8_lms_gt3_evo2: AUDI_R8_LMS_GT3_EVO2,
  mclaren_720s_gt3_evo: MCLAREN_720S_GT3_EVO,
  porsche_718_cayman_gt4_rs: PORSCHE_718_CAYMAN_GT4_RS,
  toyota_gr_supra_gt4_evo: TOYOTA_GR_SUPRA_GT4_EVO,
};

export class VehicleRegistry {
  static hasVehicle(id: string): boolean {
    return Object.prototype.hasOwnProperty.call(VEHICLE_DATABASE, id);
  }

  static getVehicle(id: string): VehicleCatalogEntry {
    return VEHICLE_DATABASE[id] ?? PORSCHE_992_RSR;
  }

  static getAllVehicles(): VehicleCatalogEntry[] {
    return Object.values(VEHICLE_DATABASE);
  }

  static getVehiclesByCategory(category: VehicleCatalogEntry['category']): VehicleCatalogEntry[] {
    return Object.values(VEHICLE_DATABASE).filter((v) => v.category === category);
  }

  static getVehiclesByTrim(trim: 'race' | 'stock'): VehicleCatalogEntry[] {
    return Object.values(VEHICLE_DATABASE).filter((v) => v.trim === trim);
  }

  static registerVehicle(entry: VehicleCatalogEntry): void {
    VEHICLE_DATABASE[entry.id] = entry;
  }
}
