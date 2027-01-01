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

function buildGT4FromBenchmark(opts: {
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
  const base = PORSCHE_718_CAYMAN_GT4_RS;
  const rpmScale = opts.redlineRpm / base.engine.redlineRpm;
  return {
    ...base,
    id: opts.id,
    name: opts.name,
    year: opts.year,
    description: opts.description,
    modelPath: `/assets/cars/${opts.id}/model.glb`,
    modelOffset: [0, -0.39, 0],
    cockpitEyeOffset: opts.cockpitEyeOffset,
    audioProfile: opts.audio,
    specs: {
      ...base.specs,
      engine: opts.engineLabel,
    },
    chassis: {
      ...base.chassis,
      frontWeightFraction: opts.isFrontEngine ? 0.50 : 0.45,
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

function buildTCRFromBenchmark(opts: {
  id: string;
  name: string;
  year: number;
  description: string;
  engineLabel: string;
  wheelbaseM: number;
  trackFrontM: number;
  trackRearM: number;
  audio: VehicleCatalogEntry['audioProfile'];
  cockpitEyeOffset: [number, number, number];
}): VehicleCatalogEntry {
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: 'TCR',
    category: 'gt',
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: 340,
    torqueNm: 410,
    weightKg: 1265,
    topSpeedKmh: 250,
    frontWeightFraction: 0.60,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: 7000,
    gearRatios: [3.35, 2.38, 1.82, 1.45, 1.20, 1.02],
    finalDrive: 3.30,
    dragCdA: 0.86,
    downforceClA: 1.25,
    aeroBalanceFront: 0.56,
    abs: true,
    tractionControl: 0.55,
    audio: opts.audio,
    cockpitType: 'gt',
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.330,
    tireRadiusRear: 0.330,
    tireWidthFront: 0.250,
    tireWidthRear: 0.250,
    tireGrip: 1.42,
  });
}

// N24 / NLS / Le Mans Expansion Pack
export const GENESIS_GMR_001 = buildHypercarFromBenchmark({
  id: 'genesis_gmr_001', name: 'Genesis GMR-001 Hypercar', year: 2026,
  description: '3.2L twin-turbo V8 LMDh Hypercar built by Genesis Magma Racing for WEC and Le Mans.',
  engineLabel: '3.2L Twin-Turbo V8 Hybrid',
  wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8200,
  audio: { architecture: 'v8turbo', baseFreqHz: 108, cylinders: 8, turboBoost: 1.55, redlineRpm: 8200 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});

export const GLICKENHAUS_SCG_007 = buildHypercarFromBenchmark({
  id: 'glickenhaus_scg_007', name: 'Glickenhaus SCG 007 LMH', year: 2023,
  description: 'Non-hybrid 3.5L Pipo Moteurs twin-turbo V8 Le Mans Hypercar campaigned at Le Mans.',
  engineLabel: '3.5L Twin-Turbo V8',
  wheelbaseM: 3.050, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8000,
  audio: { architecture: 'v8turbo', baseFreqHz: 104, cylinders: 8, turboBoost: 1.50, redlineRpm: 8000 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});
GLICKENHAUS_SCG_007.engine = {
  ...GLICKENHAUS_SCG_007.engine,
  type: 'ice',
  torqueCurve: GLICKENHAUS_SCG_007.engine.torqueCurve.map(([rpm, tq]) => [
    rpm,
    Math.round(tq * 1.092),
  ]),
};
delete GLICKENHAUS_SCG_007.ers;

export const ISOTTA_FRASCHINI_TIPO6 = buildHypercarFromBenchmark({
  id: 'isotta_fraschini_tipo6', name: 'Isotta Fraschini Tipo 6 LMH-C', year: 2024,
  description: '3.0L HWA single-turbo V6 hybrid AWD Le Mans Hypercar.',
  engineLabel: '3.0L Turbo V6 Hybrid',
  wheelbaseM: 3.060, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8500,
  audio: { architecture: 'v6turbo', baseFreqHz: 112, cylinders: 6, turboBoost: 1.60, redlineRpm: 8500 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});

export const DALLARA_P217_GIBSON: VehicleCatalogEntry = {
  ...ORECA_07_GIBSON,
  id: 'dallara_p217_gibson',
  name: 'Dallara P217 Gibson',
  year: 2024,
  description: 'Dallara P217 LMP2 chassis powered by the regulated 4.2L Gibson GK428 NA V8.',
  modelPath: '/assets/cars/dallara_p217_gibson/model.glb',
  modelOffset: [0, -0.40, 0],
};

export const PORSCHE_911_GT3_CUP_992 = buildSpecVehicle({
  id: 'porsche_911_gt3_cup_992', name: 'Porsche 911 GT3 Cup (992)', class: 'Cup', category: 'gt', year: 2025,
  description: 'Cup 2 spec 4.0L naturally aspirated flat-six 992 GT3 Cup without ABS for NLS and Nürburgring 24h.',
  engineLabel: '4.0L NA Flat-6', powerPS: 510, torqueNm: 470, weightKg: 1260, topSpeedKmh: 285,
  frontWeightFraction: 0.41, wheelbaseM: 2.457, trackFrontM: 1.595, trackRearM: 1.560, redlineRpm: 8750,
  gearRatios: [3.20, 2.28, 1.78, 1.46, 1.24, 1.07], finalDrive: 3.44, dragCdA: 0.90, downforceClA: 2.40,
  aeroBalanceFront: 0.44, abs: false, tractionControl: 0.35,
  audio: { architecture: 'flat6', baseFreqHz: 98, cylinders: 6, turboBoost: 1.0, redlineRpm: 8750 },
  cockpitType: 'gt', cockpitEyeOffset: [0.31, 0.54, 0.08],
});

export const BMW_M2_CS_RACING = buildSpecVehicle({
  id: 'bmw_m2_cs_racing', name: 'BMW M2 CS Racing', class: 'Cup', category: 'gt', year: 2024,
  description: 'NLS Cup 5 / SP8T spec 3.0L twin-turbo inline-six BMW M2 CS Racing endurance cup car.',
  engineLabel: '3.0L Twin-Turbo Inline-6', powerPS: 450, torqueNm: 550, weightKg: 1500, topSpeedKmh: 260,
  frontWeightFraction: 0.53, wheelbaseM: 2.693, trackFrontM: 1.579, trackRearM: 1.601, redlineRpm: 7200,
  gearRatios: [3.40, 2.42, 1.85, 1.48, 1.24, 1.08], finalDrive: 3.10, dragCdA: 0.94, downforceClA: 1.45,
  aeroBalanceFront: 0.47, abs: true, tractionControl: 0.60,
  audio: { architecture: 'inline6turbo', baseFreqHz: 88, cylinders: 6, turboBoost: 1.45, redlineRpm: 7200 },
  cockpitType: 'gt', cockpitEyeOffset: [0.32, 0.60, -0.25],
});

export const SCG_004C = buildSpecVehicle({
  id: 'scg_004c', name: 'Glickenhaus SCG 004C', class: 'SP-X', category: 'gt', year: 2024,
  description: 'Nürburgring 24h SP-X central-seat 6.2L naturally aspirated V8 endurance special.',
  engineLabel: '6.2L NA V8', powerPS: 540, torqueNm: 560, weightKg: 1320, topSpeedKmh: 290,
  frontWeightFraction: 0.44, wheelbaseM: 2.680, trackFrontM: 1.640, trackRearM: 1.630, redlineRpm: 7200,
  gearRatios: [3.20, 2.28, 1.78, 1.46, 1.24, 1.07], finalDrive: 2.95, dragCdA: 0.89, downforceClA: 3.10,
  aeroBalanceFront: 0.45, abs: true, tractionControl: 0.55,
  audio: { architecture: 'v8na', baseFreqHz: 94, cylinders: 8, turboBoost: 1.0, redlineRpm: 7200 },
  cockpitType: 'gt', cockpitEyeOffset: [0.0, 0.52, 0.16],
});

export const KTM_XBOW_GT2 = buildSpecVehicle({
  id: 'ktm_xbow_gt2', name: 'KTM X-Bow GT2', class: 'SP-X', category: 'gt', year: 2024,
  description: 'Lightweight carbon-monocoque SP-X Nürburgring 24h contender powered by a 2.5L 5-cylinder turbo.',
  engineLabel: '2.5L Turbo Inline-5', powerPS: 530, torqueNm: 550, weightKg: 1048, topSpeedKmh: 285,
  frontWeightFraction: 0.43, wheelbaseM: 2.850, trackFrontM: 1.640, trackRearM: 1.620, redlineRpm: 7000,
  gearRatios: [3.20, 2.28, 1.78, 1.46, 1.24, 1.07], finalDrive: 2.86, dragCdA: 0.88, downforceClA: 2.75,
  aeroBalanceFront: 0.44, abs: true, tractionControl: 0.50,
  audio: { architecture: 'inline6turbo', baseFreqHz: 106, cylinders: 5, turboBoost: 1.55, redlineRpm: 7000 },
  cockpitType: 'gt', cockpitEyeOffset: [0.24, 0.46, 0.22],
});

export const BMW_M4_GT4 = buildGT4FromBenchmark({
  id: 'bmw_m4_gt4', name: 'BMW M4 GT4 (F82)', year: 2018,
  description: 'NLS SP10 and N24 GT4 contender powered by a 3.0L twin-turbo inline-six.',
  engineLabel: '3.0L Twin-Turbo Inline-6', isFrontEngine: true,
  wheelbaseM: 2.812, trackFrontM: 1.590, trackRearM: 1.600, redlineRpm: 7200,
  audio: { architecture: 'inline6turbo', baseFreqHz: 88, cylinders: 6, turboBoost: 1.45, redlineRpm: 7200 },
  cockpitEyeOffset: [0.31, 0.62, -0.34],
});

export const MERCEDES_AMG_GT4 = buildGT4FromBenchmark({
  id: 'mercedes_amg_gt4', name: 'Mercedes-AMG GT4', year: 2024,
  description: '4.0L twin-turbo V8 SP10 endurance GT4 engineered for consistent Nordschleife stints.',
  engineLabel: '4.0L Twin-Turbo V8', isFrontEngine: true,
  wheelbaseM: 2.630, trackFrontM: 1.660, trackRearM: 1.650, redlineRpm: 7000,
  audio: { architecture: 'v8turbo', baseFreqHz: 90, cylinders: 8, turboBoost: 1.45, redlineRpm: 7000 },
  cockpitEyeOffset: [0.39, 0.55, -0.44],
});

export const AUDI_R8_LMS_GT4 = buildGT4FromBenchmark({
  id: 'audi_r8_lms_gt4', name: 'Audi R8 LMS GT4', year: 2024,
  description: '5.2L naturally aspirated V10 mid-engine SP10 / GT4 customer racecar.',
  engineLabel: '5.2L NA V10', isFrontEngine: false,
  wheelbaseM: 2.650, trackFrontM: 1.640, trackRearM: 1.630, redlineRpm: 8500,
  audio: { architecture: 'v10na', baseFreqHz: 124, cylinders: 10, turboBoost: 1.0, redlineRpm: 8500 },
  cockpitEyeOffset: [0.33, 0.52, 0.22],
});

export const ASTON_MARTIN_VANTAGE_GT4 = buildGT4FromBenchmark({
  id: 'aston_martin_vantage_gt4', name: 'Aston Martin Vantage AMR GT4', year: 2024,
  description: '4.0L twin-turbo V8 SP10 / GT4 racer campaigned at Nürburgring 24h and NLS.',
  engineLabel: '4.0L Twin-Turbo V8', isFrontEngine: true,
  wheelbaseM: 2.704, trackFrontM: 1.650, trackRearM: 1.640, redlineRpm: 7000,
  audio: { architecture: 'v8turbo', baseFreqHz: 90, cylinders: 8, turboBoost: 1.45, redlineRpm: 7000 },
  cockpitEyeOffset: [0.35, 0.54, -0.38],
});

export const ALPINE_A110_GT4 = buildGT4FromBenchmark({
  id: 'alpine_a110_gt4', name: 'Alpine A110 GT4', year: 2024,
  description: 'Agile lightweight mid-engine 1.8L turbo I4 GT4 chassis built for technical endurance tracks.',
  engineLabel: '1.8L Turbo Inline-4', isFrontEngine: false,
  wheelbaseM: 2.420, trackFrontM: 1.560, trackRearM: 1.560, redlineRpm: 6800,
  audio: { architecture: 'inline6turbo', baseFreqHz: 102, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.31, 0.50, 0.08],
});

export const MCLAREN_ARTURA_GT4 = buildGT4FromBenchmark({
  id: 'mclaren_artura_gt4', name: 'McLaren Artura GT4', year: 2024,
  description: 'Carbon-tub 3.0L 120-degree twin-turbo V6 GT4 endurance challenger.',
  engineLabel: '3.0L Twin-Turbo V6', isFrontEngine: false,
  wheelbaseM: 2.640, trackFrontM: 1.630, trackRearM: 1.610, redlineRpm: 8200,
  audio: { architecture: 'v6turbo', baseFreqHz: 104, cylinders: 6, turboBoost: 1.50, redlineRpm: 8200 },
  cockpitEyeOffset: [0.28, 0.52, 0.22],
});

export const CUPRA_LEON_TCR = buildTCRFromBenchmark({
  id: 'cupra_leon_tcr', name: 'Cupra Leon TCR', year: 2024,
  description: '2.0L turbo NLS / N24 TCR touring car built by Cupra Racing.',
  engineLabel: '2.0L Turbo Inline-4',
  wheelbaseM: 2.665, trackFrontM: 1.655, trackRearM: 1.645,
  audio: { architecture: 'inline6turbo', baseFreqHz: 95, cylinders: 4, turboBoost: 1.50, redlineRpm: 7000 },
  cockpitEyeOffset: [0.32, 0.61, -0.22],
});

// ---------------------------------------------------------------------------
// Wave 2: Full NLS (2026 Sportwarte Trophy), ADAC 24h Nürburgring & Le Mans
// ---------------------------------------------------------------------------
function solveFinalDrive(redlineRpm: number, tireRadiusM: number, topGearRatio: number, targetKmh: number): number {
  const wheelOmega = (targetKmh * 1.04) / 3.6 / tireRadiusM;
  const engOmega = (redlineRpm * 2 * Math.PI) / 60;
  return Number((engOmega / (wheelOmega * topGearRatio)).toFixed(3));
}

function buildGT2FromBenchmark(opts: {
  id: string;
  name: string;
  year: number;
  description: string;
  engineLabel: string;
  powerPS: number;
  torqueNm: number;
  weightKg: number;
  topSpeedKmh?: number;
  isFrontEngine: boolean;
  wheelbaseM: number;
  trackFrontM: number;
  trackRearM: number;
  redlineRpm: number;
  audio: VehicleCatalogEntry['audioProfile'];
  cockpitEyeOffset: [number, number, number];
}): VehicleCatalogEntry {
  const topSpeedKmh = opts.topSpeedKmh ?? 305;
  const gearRatios = [3.15, 2.24, 1.75, 1.44, 1.21, 1.05];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: 'GT2',
    category: 'gt',
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh,
    frontWeightFraction: opts.isFrontEngine ? 0.48 : 0.43,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, 0.348, gearRatios[5], topSpeedKmh),
    dragCdA: 0.85,
    downforceClA: 2.35,
    aeroBalanceFront: 0.44,
    abs: true,
    tractionControl: 0.55,
    audio: opts.audio,
    cockpitType: 'gt',
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.342,
    tireRadiusRear: 0.354,
    tireGrip: 1.72,
  });
}

function buildSP3TFromBenchmark(opts: {
  id: string;
  name: string;
  year: number;
  description: string;
  engineLabel: string;
  powerPS: number;
  torqueNm: number;
  weightKg: number;
  topSpeedKmh: number;
  frontWeightFraction: number;
  wheelbaseM: number;
  trackFrontM: number;
  trackRearM: number;
  redlineRpm: number;
  audio: VehicleCatalogEntry['audioProfile'];
  cockpitEyeOffset: [number, number, number];
}): VehicleCatalogEntry {
  const gearRatios = [3.35, 2.38, 1.82, 1.45, 1.20, 1.02];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: 'SP3T',
    category: 'gt',
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh: opts.topSpeedKmh,
    frontWeightFraction: opts.frontWeightFraction,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, 0.325, gearRatios[5], opts.topSpeedKmh),
    dragCdA: 0.88,
    downforceClA: 1.15,
    aeroBalanceFront: 0.50,
    abs: true,
    tractionControl: 0.50,
    audio: opts.audio,
    cockpitType: 'gt',
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.325,
    tireRadiusRear: 0.325,
    tireWidthFront: 0.245,
    tireWidthRear: 0.245,
    tireGrip: 1.40,
  });
}

function buildVT2FromBenchmark(opts: {
  id: string;
  name: string;
  year: number;
  description: string;
  engineLabel: string;
  powerPS: number;
  torqueNm: number;
  weightKg: number;
  topSpeedKmh: number;
  frontWeightFraction: number;
  wheelbaseM: number;
  trackFrontM: number;
  trackRearM: number;
  redlineRpm: number;
  audio: VehicleCatalogEntry['audioProfile'];
  cockpitEyeOffset: [number, number, number];
}): VehicleCatalogEntry {
  const gearRatios = [3.40, 2.40, 1.84, 1.46, 1.21, 1.02];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: 'VT2',
    category: 'gt',
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh: opts.topSpeedKmh,
    frontWeightFraction: opts.frontWeightFraction,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, 0.320, gearRatios[5], opts.topSpeedKmh),
    dragCdA: 0.90,
    downforceClA: 0.85,
    aeroBalanceFront: 0.50,
    abs: true,
    tractionControl: 0.50,
    audio: opts.audio,
    cockpitType: 'gt',
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.320,
    tireRadiusRear: 0.320,
    tireWidthFront: 0.235,
    tireWidthRear: 0.235,
    tireGrip: 1.34,
  });
}

function buildWave2Cup(opts: {
  id: string;
  name: string;
  year: number;
  description: string;
  engineLabel: string;
  powerPS: number;
  torqueNm: number;
  weightKg: number;
  topSpeedKmh: number;
  frontWeightFraction: number;
  wheelbaseM: number;
  trackFrontM: number;
  trackRearM: number;
  redlineRpm: number;
  dragCdA: number;
  downforceClA: number;
  tireGrip: number;
  abs: boolean;
  tireRadiusM?: number;
  audio: VehicleCatalogEntry['audioProfile'];
  cockpitEyeOffset: [number, number, number];
}): VehicleCatalogEntry {
  const r = opts.tireRadiusM ?? 0.340;
  const gearRatios = [3.25, 2.32, 1.80, 1.46, 1.22, 1.05];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: 'Cup',
    category: 'gt',
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh: opts.topSpeedKmh,
    frontWeightFraction: opts.frontWeightFraction,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, r, gearRatios[5], opts.topSpeedKmh),
    dragCdA: opts.dragCdA,
    downforceClA: opts.downforceClA,
    aeroBalanceFront: 0.45,
    abs: opts.abs,
    tractionControl: 0.45,
    audio: opts.audio,
    cockpitType: 'gt',
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: r,
    tireRadiusRear: r + 0.004,
    tireGrip: opts.tireGrip,
  });
}

function buildWave2SPX(opts: {
  id: string;
  name: string;
  year: number;
  description: string;
  engineLabel: string;
  powerPS: number;
  torqueNm: number;
  weightKg: number;
  topSpeedKmh: number;
  frontWeightFraction: number;
  wheelbaseM: number;
  trackFrontM: number;
  trackRearM: number;
  redlineRpm: number;
  audio: VehicleCatalogEntry['audioProfile'];
  cockpitEyeOffset: [number, number, number];
}): VehicleCatalogEntry {
  const gearRatios = [3.20, 2.28, 1.78, 1.46, 1.24, 1.07];
  return buildSpecVehicle({
    id: opts.id,
    name: opts.name,
    class: 'SP-X',
    category: 'gt',
    year: opts.year,
    description: opts.description,
    engineLabel: opts.engineLabel,
    powerPS: opts.powerPS,
    torqueNm: opts.torqueNm,
    weightKg: opts.weightKg,
    topSpeedKmh: opts.topSpeedKmh,
    frontWeightFraction: opts.frontWeightFraction,
    wheelbaseM: opts.wheelbaseM,
    trackFrontM: opts.trackFrontM,
    trackRearM: opts.trackRearM,
    redlineRpm: opts.redlineRpm,
    gearRatios,
    finalDrive: solveFinalDrive(opts.redlineRpm, 0.342, gearRatios[5], opts.topSpeedKmh),
    dragCdA: 0.89,
    downforceClA: 2.95,
    aeroBalanceFront: 0.45,
    abs: true,
    tractionControl: 0.50,
    audio: opts.audio,
    cockpitType: 'gt',
    cockpitEyeOffset: opts.cockpitEyeOffset,
    tireRadiusFront: 0.340,
    tireRadiusRear: 0.348,
    tireGrip: 1.70,
  });
}

// 1. Hypercar (1)
export const VANWALL_VANDERVELL_680 = buildHypercarFromBenchmark({
  id: 'vanwall_vandervell_680', name: 'Vanwall Vandervell 680 LMH', year: 2023,
  description: 'Non-hybrid 4.5L naturally aspirated Gibson V8 Le Mans Hypercar.',
  engineLabel: '4.5L Gibson GL458 NA V8',
  wheelbaseM: 3.120, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8500,
  audio: { architecture: 'v8na', baseFreqHz: 110, cylinders: 8, turboBoost: 1.0, redlineRpm: 8500 },
  cockpitEyeOffset: [0.16, 0.42, 0.42],
});
VANWALL_VANDERVELL_680.engine = {
  ...VANWALL_VANDERVELL_680.engine,
  type: 'ice',
  torqueCurve: VANWALL_VANDERVELL_680.engine.torqueCurve.map(([rpm, tq]) => [
    rpm,
    Math.round(tq * 1.092),
  ]),
};
delete VANWALL_VANDERVELL_680.ers;

// 2. GT3 / SP9 & Le Mans GTE (6)
export const NISSAN_GTR_NISMO_GT3 = buildGT3FromBenchmark({
  id: 'nissan_gtr_nismo_gt3', name: 'Nissan GT-R NISMO GT3', year: 2018,
  description: '3.8L VR38DETT twin-turbo V6 front-mid GT3 built for endurance combat.',
  engineLabel: '3.8L Twin-Turbo V6', isFrontEngine: true,
  wheelbaseM: 2.780, trackFrontM: 1.670, trackRearM: 1.660, redlineRpm: 7000,
  audio: { architecture: 'v6turbo', baseFreqHz: 92, cylinders: 6, turboBoost: 1.55, redlineRpm: 7000 },
  cockpitEyeOffset: [0.34, 0.56, -0.18],
});
export const BENTLEY_CONTINENTAL_GT3 = buildGT3FromBenchmark({
  id: 'bentley_continental_gt3', name: 'Bentley Continental GT3', year: 2020,
  description: '4.0L twin-turbo V8 long-wheelbase GT3 cruiser with stable high-speed composure.',
  engineLabel: '4.0L Twin-Turbo V8', isFrontEngine: true,
  wheelbaseM: 2.851, trackFrontM: 1.680, trackRearM: 1.665, redlineRpm: 7200,
  audio: { architecture: 'v8turbo', baseFreqHz: 90, cylinders: 8, turboBoost: 1.50, redlineRpm: 7200 },
  cockpitEyeOffset: [0.36, 0.58, -0.22],
});
export const ACURA_NSX_GT3 = buildGT3FromBenchmark({
  id: 'acura_nsx_gt3', name: 'Honda / Acura NSX GT3 Evo', year: 2020,
  description: 'Mid-engine 3.5L twin-turbo V6 GT3 challenger from IMSA, IGTC, and N24.',
  engineLabel: '3.5L Twin-Turbo V6', isFrontEngine: false,
  wheelbaseM: 2.630, trackFrontM: 1.660, trackRearM: 1.650, redlineRpm: 7500,
  audio: { architecture: 'v6turbo', baseFreqHz: 98, cylinders: 6, turboBoost: 1.55, redlineRpm: 7500 },
  cockpitEyeOffset: [0.31, 0.50, 0.14],
});
export const FERRARI_488_GT3 = buildGT3FromBenchmark({
  id: 'ferrari_488_gt3', name: 'Ferrari 488 GT3 Evo', year: 2020,
  description: '3.9L flat-plane twin-turbo V8 GT3 icon with sharp mid-corner agility.',
  engineLabel: '3.9L Twin-Turbo V8', isFrontEngine: false,
  wheelbaseM: 2.650, trackFrontM: 1.660, trackRearM: 1.645, redlineRpm: 7800,
  audio: { architecture: 'v8turbo', baseFreqHz: 106, cylinders: 8, turboBoost: 1.55, redlineRpm: 7800 },
  cockpitEyeOffset: [0.31, 0.50, 0.14],
});
const FORD_GT_LM_BASE = buildGT3FromBenchmark({
  id: 'ford_gt_lm_gte', name: 'Ford GT LM GTE', year: 2016,
  description: 'Le Mans winning 3.5L twin-turbo EcoBoost V6 LMGTE Pro chassis without ABS.',
  engineLabel: '3.5L Twin-Turbo EcoBoost V6', isFrontEngine: false,
  wheelbaseM: 2.710, trackFrontM: 1.660, trackRearM: 1.650, redlineRpm: 7400,
  audio: { architecture: 'v6turbo', baseFreqHz: 96, cylinders: 6, turboBoost: 1.55, redlineRpm: 7400 },
  cockpitEyeOffset: [0.28, 0.48, 0.22],
});
export const FORD_GT_LM_GTE: VehicleCatalogEntry = {
  ...FORD_GT_LM_BASE,
  class: 'GTE',
  assists: { ...FORD_GT_LM_BASE.assists, abs: false },
};
const CORVETTE_C8R_BASE = buildGT3FromBenchmark({
  id: 'corvette_c8r_gte', name: 'Chevrolet Corvette C8.R GTE', year: 2020,
  description: '5.5L flat-plane naturally aspirated V8 LMGTE Pro machine without ABS.',
  engineLabel: '5.5L Flat-Plane NA V8', isFrontEngine: false,
  wheelbaseM: 2.722, trackFrontM: 1.665, trackRearM: 1.655, redlineRpm: 8600,
  audio: { architecture: 'v8flat', baseFreqHz: 114, cylinders: 8, turboBoost: 1.0, redlineRpm: 8600 },
  cockpitEyeOffset: [0.32, 0.53, -0.02],
});
export const CORVETTE_C8R_GTE: VehicleCatalogEntry = {
  ...CORVETTE_C8R_BASE,
  class: 'GTE',
  assists: { ...CORVETTE_C8R_BASE.assists, abs: false },
};

// 3. GT2 / SP11 (2)
export const PORSCHE_911_GT2_RS_CLUBSPORT = buildGT2FromBenchmark({
  id: 'porsche_911_gt2_rs_clubsport', name: 'Porsche 911 GT2 RS Clubsport', year: 2019,
  description: 'SP11 / GT2 700 PS 3.8L twin-turbo flat-six 991.2 Clubsport racer.',
  engineLabel: '3.8L Twin-Turbo Flat-6', powerPS: 700, torqueNm: 750, weightKg: 1390, isFrontEngine: false,
  wheelbaseM: 2.453, trackFrontM: 1.590, trackRearM: 1.570, redlineRpm: 7200,
  audio: { architecture: 'flat6', baseFreqHz: 94, cylinders: 6, turboBoost: 1.55, redlineRpm: 7200 },
  cockpitEyeOffset: [0.31, 0.54, 0.08],
});
export const MASERATI_MC20_GT2 = buildGT2FromBenchmark({
  id: 'maserati_mc20_gt2', name: 'Maserati MC20 GT2', year: 2024,
  description: 'SP11 / SRO GT2 3.0L twin-turbo Nettuno V6 carbon-tub racer.',
  engineLabel: '3.0L Twin-Turbo V6', powerPS: 630, torqueNm: 730, weightKg: 1350, isFrontEngine: false,
  wheelbaseM: 2.700, trackFrontM: 1.655, trackRearM: 1.645, redlineRpm: 8000,
  audio: { architecture: 'v6turbo', baseFreqHz: 104, cylinders: 6, turboBoost: 1.60, redlineRpm: 8000 },
  cockpitEyeOffset: [0.30, 0.50, 0.14],
});

// 4. SP-X / Classic N24 Overall Legends (3)
export const BMW_M3_E46_GTR = buildWave2SPX({
  id: 'bmw_m3_e46_gtr', name: 'BMW M3 GTR (E46) N24', year: 2005,
  description: 'Legendary Nürburgring 24h overall winner powered by the 4.0L P60B40 NA V8.',
  engineLabel: '4.0L P60B40 NA V8', powerPS: 500, torqueNm: 480, weightKg: 1120, topSpeedKmh: 290,
  frontWeightFraction: 0.50, wheelbaseM: 2.731, trackFrontM: 1.610, trackRearM: 1.600, redlineRpm: 8200,
  audio: { architecture: 'v8flat', baseFreqHz: 108, cylinders: 8, turboBoost: 1.0, redlineRpm: 8200 },
  cockpitEyeOffset: [0.32, 0.58, -0.22],
});
export const BMW_M3_E92_GT2 = buildWave2SPX({
  id: 'bmw_m3_e92_gt2', name: 'BMW M3 GT2 (E92) N24', year: 2010,
  description: '2010 Nürburgring 24h overall winner with a 4.0L high-revving V8.',
  engineLabel: '4.0L P65B40 NA V8', powerPS: 500, torqueNm: 465, weightKg: 1245, topSpeedKmh: 290,
  frontWeightFraction: 0.49, wheelbaseM: 2.761, trackFrontM: 1.630, trackRearM: 1.620, redlineRpm: 8300,
  audio: { architecture: 'v8flat', baseFreqHz: 110, cylinders: 8, turboBoost: 1.0, redlineRpm: 8300 },
  cockpitEyeOffset: [0.32, 0.58, -0.24],
});

// 5. Cup & NLS One-Make (4)
export const LAMBORGHINI_HURACAN_SUPER_TROFEO = buildWave2Cup({
  id: 'lamborghini_huracan_super_trofeo', name: 'Lamborghini Huracán Super Trofeo EVO2', year: 2022,
  description: '620 PS 5.2L V10 one-make prototype-style cup racer with high top speed.',
  engineLabel: '5.2L NA V10', powerPS: 620, torqueNm: 570, weightKg: 1270, topSpeedKmh: 295,
  frontWeightFraction: 0.43, wheelbaseM: 2.620, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8500,
  dragCdA: 0.87, downforceClA: 2.45, tireGrip: 1.68, abs: true,
  audio: { architecture: 'v10na', baseFreqHz: 136, cylinders: 10, turboBoost: 1.0, redlineRpm: 8500 },
  cockpitEyeOffset: [0.31, 0.50, 0.12],
});
export const FERRARI_488_CHALLENGE_EVO = buildWave2Cup({
  id: 'ferrari_488_challenge_evo', name: 'Ferrari 488 Challenge EVO', year: 2021,
  description: '670 PS 3.9L twin-turbo V8 Ferrari one-make Challenge EVO racer.',
  engineLabel: '3.9L Twin-Turbo V8', powerPS: 670, torqueNm: 760, weightKg: 1340, topSpeedKmh: 298,
  frontWeightFraction: 0.43, wheelbaseM: 2.650, trackFrontM: 1.650, trackRearM: 1.640, redlineRpm: 8000,
  dragCdA: 0.86, downforceClA: 2.35, tireGrip: 1.66, abs: true,
  audio: { architecture: 'v8turbo', baseFreqHz: 108, cylinders: 8, turboBoost: 1.55, redlineRpm: 8000 },
  cockpitEyeOffset: [0.31, 0.50, 0.14],
});
export const BMW_325I_E90_CHALLENGE = buildWave2Cup({
  id: 'bmw_325i_e90_challenge', name: 'BMW 325i E90 Challenge', year: 2012,
  description: 'Classic NLS BMW 325i Challenge by Goodyear rear-drive club endurance sedan.',
  engineLabel: '2.5L NA Inline-6', powerPS: 225, torqueNm: 265, weightKg: 1270, topSpeedKmh: 228,
  frontWeightFraction: 0.51, wheelbaseM: 2.760, trackFrontM: 1.520, trackRearM: 1.530, redlineRpm: 7200,
  dragCdA: 0.93, downforceClA: 0.85, tireGrip: 1.32, abs: true, tireRadiusM: 0.318,
  audio: { architecture: 'inline6turbo', baseFreqHz: 82, cylinders: 6, turboBoost: 1.0, redlineRpm: 7200 },
  cockpitEyeOffset: [0.33, 0.63, -0.22],
});
export const RENAULT_CLIO_RS_CUP = buildWave2Cup({
  id: 'renault_clio_rs_cup', name: 'Renault Clio RS Cup', year: 2013,
  description: 'Nimble lightweight 1.6L turbo FWD club endurance cup hatchback.',
  engineLabel: '1.6L Turbo Inline-4', powerPS: 220, torqueNm: 270, weightKg: 1080, topSpeedKmh: 232,
  frontWeightFraction: 0.61, wheelbaseM: 2.589, trackFrontM: 1.520, trackRearM: 1.500, redlineRpm: 6800,
  dragCdA: 0.90, downforceClA: 1.05, tireGrip: 1.35, abs: true, tireRadiusM: 0.312,
  audio: { architecture: 'inline6turbo', baseFreqHz: 94, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.30, 0.63, -0.20],
});

// 6. GT4 / SP10 (3)
export const NISSAN_Z_GT4 = buildGT4FromBenchmark({
  id: 'nissan_z_gt4', name: 'Nissan Z GT4', year: 2023,
  description: '3.0L VR30DDTT twin-turbo V6 SP10 / SRO GT4 endurance contender.',
  engineLabel: '3.0L Twin-Turbo V6', isFrontEngine: true,
  wheelbaseM: 2.550, trackFrontM: 1.575, trackRearM: 1.595, redlineRpm: 7000,
  audio: { architecture: 'v6turbo', baseFreqHz: 90, cylinders: 6, turboBoost: 1.50, redlineRpm: 7000 },
  cockpitEyeOffset: [0.32, 0.56, -0.26],
});
export const LOTUS_EMIRA_GT4 = buildGT4FromBenchmark({
  id: 'lotus_emira_gt4', name: 'Lotus Emira GT4', year: 2023,
  description: '3.5L supercharged V6 mid-engine British GT4 track machine.',
  engineLabel: '3.5L Supercharged V6', isFrontEngine: false,
  wheelbaseM: 2.575, trackFrontM: 1.600, trackRearM: 1.600, redlineRpm: 7200,
  audio: { architecture: 'v6turbo', baseFreqHz: 98, cylinders: 6, turboBoost: 1.40, redlineRpm: 7200 },
  cockpitEyeOffset: [0.30, 0.50, 0.10],
});
export const GINETTA_G55_GT4 = buildGT4FromBenchmark({
  id: 'ginetta_g55_gt4', name: 'Ginetta G55 GT4', year: 2020,
  description: 'Lightweight tubular-frame 3.7L NA V6 endurance GT4 racer.',
  engineLabel: '3.7L NA V6', isFrontEngine: true,
  wheelbaseM: 2.450, trackFrontM: 1.580, trackRearM: 1.570, redlineRpm: 7200,
  audio: { architecture: 'v6turbo', baseFreqHz: 95, cylinders: 6, turboBoost: 1.0, redlineRpm: 7200 },
  cockpitEyeOffset: [0.31, 0.52, -0.18],
});

// 7. TCR (2)
export const HYUNDAI_ELANTRA_N_TCR = buildTCRFromBenchmark({
  id: 'hyundai_elantra_n_tcr', name: 'Hyundai Elantra N TCR', year: 2024,
  description: 'N24 TCR class-winning 2.0L turbo front-wheel-drive touring sedan.',
  engineLabel: '2.0L Turbo Inline-4',
  wheelbaseM: 2.720, trackFrontM: 1.660, trackRearM: 1.650,
  audio: { architecture: 'inline6turbo', baseFreqHz: 97, cylinders: 4, turboBoost: 1.50, redlineRpm: 7000 },
  cockpitEyeOffset: [0.32, 0.61, -0.22],
});
export const ALFA_ROMEO_GIULIETTA_TCR = buildTCRFromBenchmark({
  id: 'alfa_romeo_giulietta_tcr', name: 'Alfa Romeo Giulietta TCR', year: 2016,
  description: '1.75L turbo Italian TCR touring hatchback.',
  engineLabel: '1.75L Turbo Inline-4',
  wheelbaseM: 2.634, trackFrontM: 1.640, trackRearM: 1.630,
  audio: { architecture: 'inline6turbo', baseFreqHz: 93, cylinders: 4, turboBoost: 1.50, redlineRpm: 7000 },
  cockpitEyeOffset: [0.32, 0.62, -0.20],
});

// 8. SP3T / SP2T / H2 Specials (6)
export const VW_GOLF_GTI_CLUBSPORT_24H = buildSP3TFromBenchmark({
  id: 'vw_golf_gti_clubsport_24h', name: 'VW Golf GTI Clubsport 24h', year: 2016,
  description: 'NLS SP3T / AT Max Kruse Racing 2.0L turbo Nürburgring endurance hatchback.',
  engineLabel: '2.0L Turbo Inline-4', powerPS: 340, torqueNm: 420, weightKg: 1240, topSpeedKmh: 250,
  frontWeightFraction: 0.60, wheelbaseM: 2.631, trackFrontM: 1.580, trackRearM: 1.560, redlineRpm: 7000,
  audio: { architecture: 'inline6turbo', baseFreqHz: 92, cylinders: 4, turboBoost: 1.50, redlineRpm: 7000 },
  cockpitEyeOffset: [0.32, 0.64, -0.20],
});
export const SUBARU_WRX_STI_NBR = buildSP3TFromBenchmark({
  id: 'subaru_wrx_sti_nbr', name: 'Subaru WRX STI NBR Challenge', year: 2020,
  description: 'Multi-time N24 SP3T winner powered by the 2.0L EJ20 boxer turbo.',
  engineLabel: '2.0L Boxer Turbo AWD', powerPS: 340, torqueNm: 440, weightKg: 1220, topSpeedKmh: 252,
  frontWeightFraction: 0.56, wheelbaseM: 2.650, trackFrontM: 1.590, trackRearM: 1.580, redlineRpm: 7400,
  audio: { architecture: 'flat6', baseFreqHz: 88, cylinders: 4, turboBoost: 1.55, redlineRpm: 7400 },
  cockpitEyeOffset: [-0.32, 0.62, -0.22],
});
export const MINI_JCW_GP_SP3T = buildSP3TFromBenchmark({
  id: 'mini_jcw_gp_sp3t', name: 'Mini John Cooper Works GP', year: 2020,
  description: 'N24 SP3T widebody 306 PS 2.0L turbo hot hatch.',
  engineLabel: '2.0L Turbo Inline-4', powerPS: 306, torqueNm: 450, weightKg: 1180, topSpeedKmh: 248,
  frontWeightFraction: 0.61, wheelbaseM: 2.495, trackFrontM: 1.545, trackRearM: 1.530, redlineRpm: 6800,
  audio: { architecture: 'inline6turbo', baseFreqHz: 91, cylinders: 4, turboBoost: 1.50, redlineRpm: 6800 },
  cockpitEyeOffset: [0.30, 0.63, -0.18],
});
export const TOYOTA_GR_YARIS_SP2T = buildSP3TFromBenchmark({
  id: 'toyota_gr_yaris_sp2t', name: 'Toyota GR Yaris SP2T', year: 2021,
  description: 'NLS SP2T #385 agile 1.6L turbo 3-cylinder AWD endurance entry.',
  engineLabel: '1.6L Turbo Inline-3 AWD', powerPS: 280, torqueNm: 390, weightKg: 1190, topSpeedKmh: 238,
  frontWeightFraction: 0.57, wheelbaseM: 2.560, trackFrontM: 1.535, trackRearM: 1.545, redlineRpm: 7000,
  audio: { architecture: 'inline6turbo', baseFreqHz: 99, cylinders: 3, turboBoost: 1.55, redlineRpm: 7000 },
  cockpitEyeOffset: [-0.30, 0.64, -0.20],
});
export const HONDA_CIVIC_TYPE_R_H2 = buildSP3TFromBenchmark({
  id: 'honda_civic_type_r_h2', name: 'Honda Civic Type R (FL5) H2', year: 2023,
  description: 'NLS H2 / SP3T 2.0L VTEC turbo endurance touring car.',
  engineLabel: '2.0L Turbo Inline-4', powerPS: 325, torqueNm: 420, weightKg: 1260, topSpeedKmh: 250,
  frontWeightFraction: 0.60, wheelbaseM: 2.735, trackFrontM: 1.610, trackRearM: 1.600, redlineRpm: 7000,
  audio: { architecture: 'inline6turbo', baseFreqHz: 98, cylinders: 4, turboBoost: 1.45, redlineRpm: 7000 },
  cockpitEyeOffset: [0.32, 0.62, -0.22],
});
export const DACIA_LOGAN_N24 = buildSP3TFromBenchmark({
  id: 'dacia_logan_n24', name: 'Dacia Logan Ollis Garage N24', year: 2026,
  description: 'Fan-favorite Nürburgring 24h underdog powered by a 2.0L Renault Sport engine.',
  engineLabel: '2.0L NA Inline-4', powerPS: 215, torqueNm: 230, weightKg: 1040, topSpeedKmh: 224,
  frontWeightFraction: 0.59, wheelbaseM: 2.630, trackFrontM: 1.490, trackRearM: 1.480, redlineRpm: 7200,
  audio: { architecture: 'inline6turbo', baseFreqHz: 89, cylinders: 4, turboBoost: 1.0, redlineRpm: 7200 },
  cockpitEyeOffset: [0.32, 0.68, -0.18],
});

// 9. VT2 / V5 / V6 / V3 Production Endurance (6)
export const PORSCHE_CAYMAN_981_V6 = buildVT2FromBenchmark({
  id: 'porsche_cayman_981_v6', name: 'Porsche Cayman S (981) V6', year: 2014,
  description: 'NLS V5/V6 production endurance favorite with a 3.4L naturally aspirated flat-six.',
  engineLabel: '3.4L NA Flat-6', powerPS: 325, torqueNm: 370, weightKg: 1320, topSpeedKmh: 258,
  frontWeightFraction: 0.46, wheelbaseM: 2.475, trackFrontM: 1.526, trackRearM: 1.536, redlineRpm: 7600,
  audio: { architecture: 'flat6', baseFreqHz: 90, cylinders: 6, turboBoost: 1.0, redlineRpm: 7600 },
  cockpitEyeOffset: [0.33, 0.56, -0.05],
});
export const BMW_330I_G20_VT2 = buildVT2FromBenchmark({
  id: 'bmw_330i_g20_vt2', name: 'BMW 330i (G20) VT2-RWD', year: 2019,
  description: 'NLS VT2-RWD class staple run by Adrenalin Motorsport and Team Sorg Rennsport.',
  engineLabel: '2.0L Turbo Inline-4', powerPS: 285, torqueNm: 420, weightKg: 1410, topSpeedKmh: 244,
  frontWeightFraction: 0.51, wheelbaseM: 2.851, trackFrontM: 1.589, trackRearM: 1.604, redlineRpm: 6800,
  audio: { architecture: 'inline6turbo', baseFreqHz: 85, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.34, 0.64, -0.24],
});
export const VW_SCIROCCO_R_VT2 = buildVT2FromBenchmark({
  id: 'vw_scirocco_r_vt2', name: 'VW Scirocco R VT2-FWD', year: 2015,
  description: 'NLS VT2-FWD Mathilda Racing #490 2.0L turbo front-drive coupe.',
  engineLabel: '2.0L Turbo Inline-4', powerPS: 280, torqueNm: 380, weightKg: 1310, topSpeedKmh: 242,
  frontWeightFraction: 0.61, wheelbaseM: 2.578, trackFrontM: 1.569, trackRearM: 1.575, redlineRpm: 6800,
  audio: { architecture: 'inline6turbo', baseFreqHz: 87, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.32, 0.60, -0.20],
});
export const AUDI_S3_VT2 = buildVT2FromBenchmark({
  id: 'audi_s3_vt2', name: 'Audi S3 VT2-4WD', year: 2018,
  description: 'NLS VT2-4WD #480 2.0L TFSI turbo all-wheel-drive production touring car.',
  engineLabel: '2.0L Turbo Inline-4 AWD', powerPS: 300, torqueNm: 400, weightKg: 1380, topSpeedKmh: 246,
  frontWeightFraction: 0.58, wheelbaseM: 2.631, trackFrontM: 1.552, trackRearM: 1.528, redlineRpm: 6800,
  audio: { architecture: 'inline6turbo', baseFreqHz: 86, cylinders: 4, turboBoost: 1.45, redlineRpm: 6800 },
  cockpitEyeOffset: [0.32, 0.63, -0.22],
});
export const TOYOTA_GT86_V3 = buildVT2FromBenchmark({
  id: 'toyota_gt86_v3', name: 'Toyota GT86 Cup V3', year: 2017,
  description: 'NLS V3 balanced rear-drive 2.0L naturally aspirated boxer-four club coupe.',
  engineLabel: '2.0L NA Boxer-4', powerPS: 210, torqueNm: 215, weightKg: 1220, topSpeedKmh: 222,
  frontWeightFraction: 0.53, wheelbaseM: 2.570, trackFrontM: 1.520, trackRearM: 1.540, redlineRpm: 7400,
  audio: { architecture: 'flat6', baseFreqHz: 84, cylinders: 4, turboBoost: 1.0, redlineRpm: 7400 },
  cockpitEyeOffset: [-0.32, 0.56, -0.18],
});
export const MAZDA_MX5_ND_CUP = buildVT2FromBenchmark({
  id: 'mazda_mx5_nd_cup', name: 'Mazda MX-5 ND Cup V3', year: 2015,
  description: 'Featherweight 2.0L naturally aspirated rear-drive endurance cup roadster.',
  engineLabel: '2.0L NA Inline-4', powerPS: 195, torqueNm: 205, weightKg: 1040, topSpeedKmh: 218,
  frontWeightFraction: 0.50, wheelbaseM: 2.310, trackFrontM: 1.495, trackRearM: 1.505, redlineRpm: 7500,
  audio: { architecture: 'inline6turbo', baseFreqHz: 91, cylinders: 4, turboBoost: 1.0, redlineRpm: 7500 },
  cockpitEyeOffset: [-0.31, 0.54, -0.15],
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
  genesis_gmr_001: GENESIS_GMR_001,
  glickenhaus_scg_007: GLICKENHAUS_SCG_007,
  isotta_fraschini_tipo6: ISOTTA_FRASCHINI_TIPO6,
  dallara_p217_gibson: DALLARA_P217_GIBSON,
  porsche_911_gt3_cup_992: PORSCHE_911_GT3_CUP_992,
  bmw_m2_cs_racing: BMW_M2_CS_RACING,
  scg_004c: SCG_004C,
  ktm_xbow_gt2: KTM_XBOW_GT2,
  bmw_m4_gt4: BMW_M4_GT4,
  mercedes_amg_gt4: MERCEDES_AMG_GT4,
  audi_r8_lms_gt4: AUDI_R8_LMS_GT4,
  aston_martin_vantage_gt4: ASTON_MARTIN_VANTAGE_GT4,
  alpine_a110_gt4: ALPINE_A110_GT4,
  mclaren_artura_gt4: MCLAREN_ARTURA_GT4,
  cupra_leon_tcr: CUPRA_LEON_TCR,
  vanwall_vandervell_680: VANWALL_VANDERVELL_680,
  nissan_gtr_nismo_gt3: NISSAN_GTR_NISMO_GT3,
  bentley_continental_gt3: BENTLEY_CONTINENTAL_GT3,
  acura_nsx_gt3: ACURA_NSX_GT3,
  ferrari_488_gt3: FERRARI_488_GT3,
  ford_gt_lm_gte: FORD_GT_LM_GTE,
  corvette_c8r_gte: CORVETTE_C8R_GTE,
  porsche_911_gt2_rs_clubsport: PORSCHE_911_GT2_RS_CLUBSPORT,
  maserati_mc20_gt2: MASERATI_MC20_GT2,
  bmw_m3_e46_gtr: BMW_M3_E46_GTR,
  bmw_m3_e92_gt2: BMW_M3_E92_GT2,
  lamborghini_huracan_super_trofeo: LAMBORGHINI_HURACAN_SUPER_TROFEO,
  ferrari_488_challenge_evo: FERRARI_488_CHALLENGE_EVO,
  bmw_325i_e90_challenge: BMW_325I_E90_CHALLENGE,
  renault_clio_rs_cup: RENAULT_CLIO_RS_CUP,
  nissan_z_gt4: NISSAN_Z_GT4,
  lotus_emira_gt4: LOTUS_EMIRA_GT4,
  ginetta_g55_gt4: GINETTA_G55_GT4,
  hyundai_elantra_n_tcr: HYUNDAI_ELANTRA_N_TCR,
  alfa_romeo_giulietta_tcr: ALFA_ROMEO_GIULIETTA_TCR,
  vw_golf_gti_clubsport_24h: VW_GOLF_GTI_CLUBSPORT_24H,
  subaru_wrx_sti_nbr: SUBARU_WRX_STI_NBR,
  mini_jcw_gp_sp3t: MINI_JCW_GP_SP3T,
  toyota_gr_yaris_sp2t: TOYOTA_GR_YARIS_SP2T,
  honda_civic_type_r_h2: HONDA_CIVIC_TYPE_R_H2,
  dacia_logan_n24: DACIA_LOGAN_N24,
  porsche_cayman_981_v6: PORSCHE_CAYMAN_981_V6,
  bmw_330i_g20_vt2: BMW_330I_G20_VT2,
  vw_scirocco_r_vt2: VW_SCIROCCO_R_VT2,
  audi_s3_vt2: AUDI_S3_VT2,
  toyota_gt86_v3: TOYOTA_GT86_V3,
  mazda_mx5_nd_cup: MAZDA_MX5_ND_CUP,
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
