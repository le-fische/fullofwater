/**
 * Modular Multi-Vehicle Database & Registry
 * Supports multi-class vehicle management, stock vs race variants,
 * and sandbox vehicle rosters (GT, F1, Prototype, Street Stock, and Sandbox Tuk-Tuk).
 */

import { CarProfile } from './types';
import { buildSpecVehicle } from './vehicle-spec-builder';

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
  trim: 'race' | 'stock';
  category: 'gt' | 'f1' | 'prototype' | 'street' | 'sandbox';
  year: number;
  description: string;
  modelPath: string;
  modelOffset: [number, number, number];
  wrapBounds: VehicleWrapBounds;
  cockpitType: 'gt' | 'f1' | 'prototype' | 'street' | 'sandbox';
  cockpitEyeOffset: [number, number, number];
  audioProfile: VehicleAudioProfile;
}

const PORSCHE_WRAP_BOUNDS: VehicleWrapBounds = {
  zMin: -2.36, zMax: 2.20, yMin: 0.15, yMax: 1.26,
  xMin: -0.95, xMax: 0.95, frontBumperZ: 1.68, frontBumperYMax: 0.75,
};

const GT_VISUALS = {
  modelPath: '/assets/cars/porsche_992_rsr/model.glb',
  modelOffset: [0, -0.305, 0.230] as [number, number, number],
  wrapBounds: PORSCHE_WRAP_BOUNDS,
  cockpitType: 'gt' as const,
  cockpitEyeOffset: [0.35, 0.70, -0.26] as [number, number, number],
};

// 1. Porsche 911 RSR-19 (GT / GTE Race)
export const PORSCHE_992_RSR: VehicleCatalogEntry = {
  id: 'porsche_911_rsr_19_992',
  name: 'Porsche 911 RSR-19 (992)',
  class: 'GTE',
  category: 'gt',
  trim: 'race',
  year: 2022,
  description: 'Mid-rear 4.2L NA flat-six endurance racing thoroughbred with high aerodynamic downforce.',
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

// 2. Formula Apex 2026 (Open-Wheel Formula 1)
export const FORMULA_APEX_2026: VehicleCatalogEntry = {
  id: 'formula_apex_2026',
  name: 'Formula Apex 2026',
  class: 'Formula 1',
  category: 'f1',
  trim: 'race',
  year: 2026,
  description: '1.6L V6 Turbo-hybrid 1000 PS open-wheel single seater with extreme ground effect downforce.',
  modelPath: '/assets/cars/formula_apex_2026/model.glb',
  modelOffset: [0, -0.40, 0],
  wrapBounds: { zMin: -2.8, zMax: 3.2, yMin: 0.05, yMax: 1.15, xMin: -1.0, xMax: 1.0, frontBumperZ: 2.3, frontBumperYMax: 0.55 },
  cockpitType: 'f1',
  cockpitEyeOffset: [0, 0.65, -0.24],
  audioProfile: { architecture: 'v6turbo', baseFreqHz: 250, cylinders: 6, turboBoost: 1.8, redlineRpm: 15000 },
  specs: {
    engine: '1.6L V6 Turbo-Hybrid (ICE + MGU-K)',
    powerPS: 1000,
    torqueNm: 650,
    weightKg: 798,
    topSpeedKmh: 355,
    topSpeedDrsKmh: 368,
  },
  chassis: {
    massKg: 798,
    cgHeightM: 0.28,
    frontWeightFraction: 0.46,
    wheelbaseM: 3.600,
    trackFrontM: 1.600,
    trackRearM: 1.550,
    inertiaTensor: [850, 240, 950],
  },
  suspension: {
    front: {
      springNPerM: 84000,
      bumpNsPerM: 9200,
      reboundNsPerM: 10800,
      travelM: 0.088,
      antiRollNmPerRad: 65000,
    },
    rear: {
      springNPerM: 98000,
      bumpNsPerM: 10700,
      reboundNsPerM: 12500,
      travelM: 0.088,
      antiRollNmPerRad: 72000,
    },
  },
  tires: {
    compound: 'slick_soft',
    front: {
      radiusM: 0.360,
      widthM: 0.305,
      pacejkaLat: { B: 15.0, C: 1.90, D: 1.85, E: 0.95 },
      pacejkaLong: { B: 16.0, C: 1.70, D: 1.90, E: 0.95 },
    },
    rear: {
      radiusM: 0.360,
      widthM: 0.405,
      pacejkaLat: { B: 15.0, C: 1.90, D: 2.15, E: 0.95 },
      pacejkaLong: { B: 16.0, C: 1.70, D: 2.20, E: 0.95 },
    },
  },
  steering: {
    maxWheelAngleDeg: 16.0,
    maxRateDegPerS: 380.0,
    highSpeedLockFraction: 0.28,
    speedSensitivityStartKmh: 25.0,
  },
  engine: {
    type: 'hybrid',
    idleRpm: 4000,
    redlineRpm: 15000,
    limiterRpm: 15250,
    inertiaKgM2: 0.055,
    engineBrakeNm: 60,
    regenBrakeNm: 350,
    torqueCurve: [
      [4000, 320],
      [7000, 480],
      [10500, 650],
      [12500, 620],
      [14500, 560],
      [15250, 490],
    ],
  },
  transmission: {
    type: 'sequential',
    auto: true,
    ratios: [3.20, 2.52, 2.04, 1.70, 1.46, 1.28, 1.15, 1.06],
    reverse: -3.50,
    finalDrive: 4.95,
    shiftTimeS: 0.020,
    upshiftRpm: 14500,
    downshiftRpm: 10500,
  },
  brakes: {
    maxTorqueNm: 8500,
    frontBias: 0.55,
    padFrictionCoeff: 0.55,
    initialTempC: 350,
  },
  aero: {
    dragCdA: 1.00,
    downforceClA: 5.20,
    aeroBalanceFront: 0.44,
    drs: {
      dragReduction: 0.38,
      downforceReduction: 0.42,
    },
  },
  assists: {
    tractionControl: 0.0, // F1 regulations: 0 TC
    abs: false,           // F1 regulations: 0 ABS
    stability: 0.20,
    counterSteer: 0.25,
    throttleRampS: 0.08,
    brakeRampS: 0.06,
  },
};

// 3. Porsche 963 LMDh (Le Mans Prototype Hypercar)
export const PORSCHE_963_LMDH: VehicleCatalogEntry = {
  id: 'porsche_963_lmdh',
  name: 'Porsche 963 LMDh',
  class: 'Hypercar',
  category: 'prototype',
  trim: 'race',
  year: 2023,
  description: '4.6L twin-turbo V8 + Bosch MGU hybrid prototype competing for overall 24 Hours of Le Mans victory.',
  modelPath: '/assets/cars/porsche_963_lmdh/model.glb',
  modelOffset: [0, -0.395, 0],
  wrapBounds: { zMin: -2.65, zMax: 2.65, yMin: 0.10, yMax: 1.12, xMin: -1.05, xMax: 1.05, frontBumperZ: 1.95, frontBumperYMax: 0.65 },
  cockpitType: 'prototype',
  cockpitEyeOffset: [0, 0.72, -0.28],
  audioProfile: { architecture: 'v8turbo', baseFreqHz: 120, cylinders: 8, turboBoost: 1.65, redlineRpm: 10000 },
  specs: {
    engine: '4.6L Twin-Turbo V8 + Bosch Hybrid MGU',
    powerPS: 680,
    torqueNm: 600,
    weightKg: 1030,
    topSpeedKmh: 340,
    topSpeedDrsKmh: 340,
  },
  chassis: {
    massKg: 1030,
    cgHeightM: 0.34,
    frontWeightFraction: 0.45,
    wheelbaseM: 3.148,
    trackFrontM: 1.620,
    trackRearM: 1.600,
    inertiaTensor: [1250, 310, 1400],
  },
  suspension: {
    front: {
      springNPerM: 106000,
      bumpNsPerM: 11400,
      reboundNsPerM: 13400,
      travelM: 0.088,
      antiRollNmPerRad: 76000,
    },
    rear: {
      springNPerM: 128000,
      bumpNsPerM: 13800,
      reboundNsPerM: 16200,
      travelM: 0.088,
      antiRollNmPerRad: 92000,
    },
  },
  tires: {
    compound: 'slick_medium',
    front: {
      radiusM: 0.355,
      widthM: 0.310,
      pacejkaLat: { B: 13.5, C: 1.88, D: 1.65, E: 0.95 },
      pacejkaLong: { B: 15.0, C: 1.68, D: 1.70, E: 0.95 },
    },
    rear: {
      radiusM: 0.355,
      widthM: 0.310,
      pacejkaLat: { B: 13.5, C: 1.88, D: 1.85, E: 0.95 },
      pacejkaLong: { B: 15.0, C: 1.68, D: 1.85, E: 0.95 },
    },
  },
  steering: {
    maxWheelAngleDeg: 19.0,
    maxRateDegPerS: 340.0,
    highSpeedLockFraction: 0.32,
    speedSensitivityStartKmh: 20.0,
  },
  engine: {
    type: 'hybrid',
    idleRpm: 2500,
    redlineRpm: 10000,
    limiterRpm: 10250,
    inertiaKgM2: 0.085,
    engineBrakeNm: 75,
    regenBrakeNm: 280,
    torqueCurve: [
      [2500, 380],
      [4500, 520],
      [7500, 600],
      [9000, 580],
      [10250, 510],
    ],
  },
  transmission: {
    type: 'sequential',
    auto: true,
    ratios: [3.20, 2.35, 1.85, 1.52, 1.28, 1.10, 0.96],
    reverse: -3.30,
    finalDrive: 3.25,
    shiftTimeS: 0.035,
    upshiftRpm: 9700,
    downshiftRpm: 7200,
  },
  brakes: {
    maxTorqueNm: 7600,
    frontBias: 0.56,
    padFrictionCoeff: 0.52,
    initialTempC: 220,
  },
  aero: {
    dragCdA: 0.95,
    downforceClA: 4.10,
    aeroBalanceFront: 0.45,
  },
  assists: {
    tractionControl: 0.55,
    abs: true,
    stability: 0.35,
    counterSteer: 0.28,
    throttleRampS: 0.14,
    brakeRampS: 0.10,
  },
};

// 4. Porsche 911 GT3 RS (992 Street Stock)
export const PORSCHE_992_GT3_STREET: VehicleCatalogEntry = {
  id: 'porsche_992_gt3_street',
  name: 'Porsche 911 GT3 RS (992 Street)',
  class: 'Street Supercar',
  category: 'street',
  trim: 'stock',
  year: 2023,
  description: 'Production road-legal track weapon with active aero, street Michelin Cup 2 R tires, and road compliance.',
  modelPath: '/assets/cars/porsche_992_rsr/model.glb',
  modelOffset: [0, -0.305, 0.230],
  wrapBounds: PORSCHE_WRAP_BOUNDS,
  cockpitType: 'street',
  cockpitEyeOffset: [0.35, 0.72, -0.26],
  audioProfile: { architecture: 'flat6', baseFreqHz: 90, cylinders: 6, turboBoost: 1, redlineRpm: 9000 },
  specs: {
    engine: '4.0L Naturally Aspirated Flat-6',
    powerPS: 525,
    torqueNm: 465,
    weightKg: 1450,
    topSpeedKmh: 296,
    topSpeedDrsKmh: 305,
  },
  chassis: {
    massKg: 1450,
    cgHeightM: 0.44,
    frontWeightFraction: 0.41,
    wheelbaseM: 2.457,
    trackFrontM: 1.630,
    trackRearM: 1.600,
    inertiaTensor: [1850, 480, 2050],
  },
  suspension: {
    front: {
      springNPerM: 100000,
      bumpNsPerM: 12600,
      reboundNsPerM: 14800,
      travelM: 0.110,
      antiRollNmPerRad: 65000,
    },
    rear: {
      springNPerM: 140000,
      bumpNsPerM: 17800,
      reboundNsPerM: 20900,
      travelM: 0.110,
      antiRollNmPerRad: 75000,
    },
  },
  tires: {
    compound: 'street_sport',
    front: {
      radiusM: 0.340,
      widthM: 0.275,
      pacejkaLat: { B: 11.0, C: 1.70, D: 1.38, E: 0.90 },
      pacejkaLong: { B: 12.0, C: 1.60, D: 1.42, E: 0.90 },
    },
    rear: {
      radiusM: 0.365,
      widthM: 0.335,
      pacejkaLat: { B: 11.0, C: 1.70, D: 1.44, E: 0.90 },
      pacejkaLong: { B: 12.0, C: 1.60, D: 1.48, E: 0.90 },
    },
  },
  steering: {
    maxWheelAngleDeg: 32.0,
    maxRateDegPerS: 420.0,
    highSpeedLockFraction: 0.40,
    speedSensitivityStartKmh: 75.0,
  },
  engine: {
    type: 'ice',
    idleRpm: 1200,
    redlineRpm: 9000,
    limiterRpm: 9200,
    inertiaKgM2: 0.14,
    engineBrakeNm: 75,
    torqueCurve: [
      [1200, 240],
      [3000, 340],
      [5000, 420],
      [6300, 465],
      [8500, 450],
      [9000, 425],
      [9200, 390],
    ],
  },
  transmission: {
    type: 'dual_clutch',
    auto: true,
    ratios: [3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84],
    reverse: -3.40,
    finalDrive: 4.10,
    shiftTimeS: 0.080,
    upshiftRpm: 8800,
    downshiftRpm: 5500,
  },
  brakes: {
    maxTorqueNm: 5800,
    frontBias: 0.56,
    padFrictionCoeff: 0.44,
    initialTempC: 80,
  },
  aero: {
    dragCdA: 0.86,
    downforceClA: 1.45,
    aeroBalanceFront: 0.40,
    drs: {
      dragReduction: 0.22,
      downforceReduction: 0.30,
    },
  },
  assists: {
    tractionControl: 0.80,
    abs: true,
    stability: 0.70,
    counterSteer: 0.40,
    throttleRampS: 0.12,
    brakeRampS: 0.10,
  },
};

// 4b. Porsche 911 GT3 Cup (992 Carrera Cup - Pure Analog No ABS/TC)
export const PORSCHE_911_GT3_CUP_992: VehicleCatalogEntry = {
  id: 'porsche_911_gt3_cup_992',
  name: 'Porsche 911 GT3 Cup (992)',
  class: 'Carrera Cup',
  category: 'gt',
  trim: 'race',
  year: 2024,
  description: 'Single-make Porsche Carrera Cup racer. 510 PS 4.0L flat-six with ABS and traction control electronically disabled.',
  ...GT_VISUALS,
  audioProfile: { architecture: 'flat6', baseFreqHz: 94, cylinders: 6, turboBoost: 1, redlineRpm: 8600 },
  specs: {
    engine: '4.0L Naturally Aspirated Flat-6',
    powerPS: 510,
    torqueNm: 470,
    weightKg: 1260,
    topSpeedKmh: 288,
  },
  chassis: {
    massKg: 1260,
    cgHeightM: 0.41,
    frontWeightFraction: 0.40,
    wheelbaseM: 2.459,
    trackFrontM: 1.560,
    trackRearM: 1.550,
    inertiaTensor: [1680, 430, 1890],
  },
  suspension: {
    front: {
      springNPerM: 115000,
      bumpNsPerM: 12400,
      reboundNsPerM: 14600,
      travelM: 0.088,
      antiRollNmPerRad: 90000,
    },
    rear: {
      springNPerM: 142000,
      bumpNsPerM: 16800,
      reboundNsPerM: 19800,
      travelM: 0.088,
      antiRollNmPerRad: 98000,
    },
  },
  tires: {
    compound: 'slick_medium',
    front: {
      radiusM: 0.340,
      widthM: 0.300,
      pacejkaLat: { B: 12.2, C: 1.82, D: 1.70, E: 0.94 },
      pacejkaLong: { B: 14.0, C: 1.62, D: 1.52, E: 0.94 },
    },
    rear: {
      radiusM: 0.354,
      widthM: 0.310,
      pacejkaLat: { B: 12.2, C: 1.82, D: 1.74, E: 0.94 },
      pacejkaLong: { B: 14.0, C: 1.62, D: 1.54, E: 0.94 },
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
    idleRpm: 1900,
    redlineRpm: 8600,
    limiterRpm: 8750,
    inertiaKgM2: 0.115,
    engineBrakeNm: 82,
    torqueCurve: [
      [1900, 275],
      [3500, 360],
      [5500, 440],
      [6150, 470],
      [7800, 455],
      [8400, 430],
      [8750, 375],
    ],
  },
  transmission: {
    type: 'sequential',
    auto: true,
    ratios: [3.08, 2.22, 1.74, 1.44, 1.22, 1.06],
    reverse: -3.20,
    finalDrive: 3.44,
    shiftTimeS: 0.050,
    upshiftRpm: 8450,
    downshiftRpm: 5800,
  },
  brakes: {
    maxTorqueNm: 6400,
    frontBias: 0.54,
    padFrictionCoeff: 0.47,
    initialTempC: 170,
  },
  aero: {
    dragCdA: 0.89,
    downforceClA: 2.35,
    aeroBalanceFront: 0.44,
  },
  assists: {
    tractionControl: 0.0,
    abs: false,
    stability: 0.15,
    counterSteer: 0.20,
    throttleRampS: 0.05,
    brakeRampS: 0.05,
  },
};

// 5. Bajaj Auto RE Tuk-Tuk (Stock Sandbox Novelty)
export const TUK_TUK_STOCK: VehicleCatalogEntry = {
  id: 'autorickshaw_tuk_tuk',
  name: 'Bajaj RE Auto Tuk-Tuk (Stock)',
  class: 'Novelty / Micro',
  category: 'sandbox',
  trim: 'stock',
  year: 2020,
  description: '198cc single-cylinder 9.5 PS three-wheeled urban legend. High center of gravity, narrow track, and pure comedy.',
  modelPath: '/assets/cars/autorickshaw_tuk_tuk/model.glb',
  modelOffset: [0, -0.26, 0],
  wrapBounds: { zMin: -1.25, zMax: 1.35, yMin: 0.1, yMax: 1.75, xMin: -0.75, xMax: 0.75, frontBumperZ: 0.95, frontBumperYMax: 1.1 },
  cockpitType: 'sandbox',
  cockpitEyeOffset: [-0.35, 1.45, -0.15],
  audioProfile: { architecture: 'single', baseFreqHz: 62, cylinders: 1, turboBoost: 1, redlineRpm: 5500 },
  specs: {
    engine: '198cc Single-Cylinder 4-Stroke Air-Cooled',
    powerPS: 9.5,
    torqueNm: 16.5,
    weightKg: 340,
    topSpeedKmh: 65,
  },
  chassis: {
    massKg: 340,
    cgHeightM: 0.62, // High CG makes aggressive cornering hilariously prone to 2-wheel tipping!
    frontWeightFraction: 0.35,
    wheelbaseM: 2.000,
    trackFrontM: 0.300, // Three-wheeler approximation (single front tire)
    trackRearM: 1.150, // Narrow rear axle
    inertiaTensor: [280, 180, 320],
  },
  suspension: {
    front: {
      springNPerM: 22000,
      bumpNsPerM: 2640,
      reboundNsPerM: 3100,
      travelM: 0.110,
      antiRollNmPerRad: 5000,
    },
    rear: {
      springNPerM: 35000,
      bumpNsPerM: 4520,
      reboundNsPerM: 5300,
      travelM: 0.110,
      antiRollNmPerRad: 8000,
    },
  },
  tires: {
    compound: 'street_sport',
    front: {
      radiusM: 0.220, // Small 8" scooter wheels
      widthM: 0.100,
      pacejkaLat: { B: 8.0, C: 1.40, D: 0.85, E: 0.85 },
      pacejkaLong: { B: 9.0, C: 1.40, D: 0.90, E: 0.85 },
    },
    rear: {
      radiusM: 0.220,
      widthM: 0.100,
      pacejkaLat: { B: 8.0, C: 1.40, D: 0.95, E: 0.85 },
      pacejkaLong: { B: 9.0, C: 1.40, D: 0.95, E: 0.85 },
    },
  },
  steering: {
    maxWheelAngleDeg: 38.0, // High steering lock for tight alley u-turns
    maxRateDegPerS: 450.0,
    highSpeedLockFraction: 0.45,
    speedSensitivityStartKmh: 12.0,
  },
  engine: {
    type: 'ice',
    idleRpm: 1400,
    redlineRpm: 5500,
    limiterRpm: 5800,
    inertiaKgM2: 0.040,
    engineBrakeNm: 18,
    torqueCurve: [
      [1400, 12],
      [2800, 16.5],
      [4200, 15.0],
      [5500, 11.0],
      [5800, 6.0],
    ],
  },
  transmission: {
    type: 'sequential',
    auto: true,
    ratios: [3.80, 2.40, 1.60, 1.10],
    reverse: -4.00,
    finalDrive: 4.80,
    shiftTimeS: 0.120,
    upshiftRpm: 5200,
    downshiftRpm: 2800,
  },
  brakes: {
    maxTorqueNm: 950,
    frontBias: 0.35,
    padFrictionCoeff: 0.38,
    initialTempC: 40,
  },
  aero: {
    dragCdA: 1.25, // Boxy brick aerodynamics
    downforceClA: 0.00, // Zero downforce
    aeroBalanceFront: 0.50,
  },
  assists: {
    tractionControl: 0.0,
    abs: false,
    stability: 0.10,
    counterSteer: 0.15,
    throttleRampS: 0.25,
    brakeRampS: 0.20,
  },
};

// 6. Tuk-Tuk Turbo Hayabusa (Sandbox Special)
export const TUK_TUK_HAYABUSA_TURBO: VehicleCatalogEntry = {
  id: 'tuk_tuk_turbo_hayabusa',
  name: 'Tuk-Tuk Turbo Hayabusa (Sandbox Extreme)',
  class: 'Sandbox Special',
  category: 'sandbox',
  trim: 'race',
  year: 2024,
  description: '1,340cc Suzuki Hayabusa Turbo swapped 250 PS Tuk-Tuk. Terrifying power-to-weight ratio, wheelie-prone sandbox beast.',
  modelPath: '/assets/cars/autorickshaw_tuk_tuk/model.glb',
  modelOffset: [0, -0.31, 0],
  wrapBounds: { zMin: -1.35, zMax: 1.45, yMin: 0.1, yMax: 1.55, xMin: -0.85, xMax: 0.85, frontBumperZ: 1.0, frontBumperYMax: 1.0 },
  cockpitType: 'sandbox',
  cockpitEyeOffset: [-0.35, 1.30, -0.15],
  audioProfile: { architecture: 'inline4turbo', baseFreqHz: 105, cylinders: 4, turboBoost: 1.8, redlineRpm: 11000 },
  specs: {
    engine: '1,340cc Turbocharged Inline-4 Motorcycle Engine',
    powerPS: 250,
    torqueNm: 220,
    weightKg: 380,
    topSpeedKmh: 215,
  },
  chassis: {
    massKg: 380,
    cgHeightM: 0.54,
    frontWeightFraction: 0.38,
    wheelbaseM: 2.100,
    trackFrontM: 0.400,
    trackRearM: 1.350, // Widened rear axle to survive 250 PS
    inertiaTensor: [340, 210, 420],
  },
  suspension: {
    front: {
      springNPerM: 32000,
      bumpNsPerM: 3500,
      reboundNsPerM: 4100,
      travelM: 0.090,
      antiRollNmPerRad: 22000,
    },
    rear: {
      springNPerM: 52000,
      bumpNsPerM: 5600,
      reboundNsPerM: 6600,
      travelM: 0.090,
      antiRollNmPerRad: 34000,
    },
  },
  tires: {
    compound: 'slick_soft',
    front: {
      radiusM: 0.260,
      widthM: 0.140,
      pacejkaLat: { B: 11.5, C: 1.70, D: 1.45, E: 0.90 },
      pacejkaLong: { B: 12.5, C: 1.60, D: 1.50, E: 0.90 },
    },
    rear: {
      radiusM: 0.280,
      widthM: 0.220, // Wide motorcycle slick on rear
      pacejkaLat: { B: 12.5, C: 1.75, D: 1.65, E: 0.90 },
      pacejkaLong: { B: 13.5, C: 1.65, D: 1.75, E: 0.90 },
    },
  },
  steering: {
    maxWheelAngleDeg: 32.0,
    maxRateDegPerS: 400.0,
    highSpeedLockFraction: 0.30,
    speedSensitivityStartKmh: 16.0,
  },
  engine: {
    type: 'ice',
    idleRpm: 1800,
    redlineRpm: 11000,
    limiterRpm: 11300,
    inertiaKgM2: 0.065,
    engineBrakeNm: 45,
    torqueCurve: [
      [1800, 60],
      [4500, 140],
      [7500, 220],
      [9500, 215],
      [11000, 180],
      [11300, 120],
    ],
  },
  transmission: {
    type: 'sequential',
    auto: true,
    ratios: [2.61, 1.93, 1.52, 1.28, 1.13, 1.04],
    reverse: -3.20,
    finalDrive: 3.20,
    shiftTimeS: 0.045,
    upshiftRpm: 10500,
    downshiftRpm: 6800,
  },
  brakes: {
    maxTorqueNm: 2800,
    frontBias: 0.50,
    padFrictionCoeff: 0.48,
    initialTempC: 90,
  },
  aero: {
    dragCdA: 1.15,
    downforceClA: 0.30,
    aeroBalanceFront: 0.40,
  },
  assists: {
    tractionControl: 0.40,
    abs: true,
    stability: 0.30,
    counterSteer: 0.35,
    throttleRampS: 0.12,
    brakeRampS: 0.10,
  },
};

export const ORECA_07_GIBSON = buildSpecVehicle({
  id: 'oreca_07_gibson', name: 'Oreca 07 Gibson', class: 'LMP2', category: 'prototype', year: 2024,
  description: 'Gibson GK428 4.2L naturally aspirated V8 LMP2 benchmark across ELMS, WEC Le Mans, and IMSA.',
  engineLabel: '4.2L Gibson GK428 NA V8', powerPS: 600, torqueNm: 520, weightKg: 950, topSpeedKmh: 325,
  frontWeightFraction: 0.45, wheelbaseM: 2.950, trackFrontM: 1.600, trackRearM: 1.590, redlineRpm: 8800,
  gearRatios: [2.95, 2.22, 1.76, 1.44, 1.21, 1.04], finalDrive: 3.35, dragCdA: 0.85, downforceClA: 3.70,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.45,
  audio: { architecture: 'v8na', baseFreqHz: 110, cylinders: 8, turboBoost: 1.0, redlineRpm: 8800 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.70, -0.26], tireRadiusFront: 0.348, tireRadiusRear: 0.355,
});

export const FERRARI_296_GT3 = buildSpecVehicle({
  id: 'ferrari_296_gt3', name: 'Ferrari 296 GT3', class: 'GT3', category: 'gt', year: 2024,
  description: '3.0L 120-degree twin-turbo V6 GT3 challenger with agile mid-engine balance.',
  engineLabel: '3.0L 120° Twin-Turbo V6', powerPS: 600, torqueNm: 710, weightKg: 1265, topSpeedKmh: 295,
  frontWeightFraction: 0.44, wheelbaseM: 2.660, trackFrontM: 1.660, trackRearM: 1.640, redlineRpm: 8000,
  gearRatios: [3.10, 2.24, 1.74, 1.40, 1.18, 1.02], finalDrive: 3.38, dragCdA: 0.90, downforceClA: 3.35,
  aeroBalanceFront: 0.45, abs: true, tractionControl: 0.65,
  audio: { architecture: 'v6turbo', baseFreqHz: 102, cylinders: 6, turboBoost: 1.55, redlineRpm: 8000 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.70, -0.26],
});

export const BMW_M4_GT3 = buildSpecVehicle({
  id: 'bmw_m4_gt3', name: 'BMW M4 GT3', class: 'GT3', category: 'gt', year: 2024,
  description: 'Front-mid P58 3.0L twin-turbo inline-six endurance GT3 with planted front stability.',
  engineLabel: '3.0L Twin-Turbo Inline-6', powerPS: 590, torqueNm: 700, weightKg: 1265, topSpeedKmh: 293,
  frontWeightFraction: 0.52, wheelbaseM: 2.917, trackFrontM: 1.670, trackRearM: 1.660, redlineRpm: 7400,
  gearRatios: [3.12, 2.24, 1.72, 1.38, 1.15, 0.98], finalDrive: 3.25, dragCdA: 0.92, downforceClA: 3.28,
  aeroBalanceFront: 0.46, abs: true, tractionControl: 0.65,
  audio: { architecture: 'inline6turbo', baseFreqHz: 92, cylinders: 6, turboBoost: 1.5, redlineRpm: 7400 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.72, -0.28],
});

export const CORVETTE_Z06_GT3_R = buildSpecVehicle({
  id: 'corvette_z06_gt3_r', name: 'Chevrolet Corvette Z06 GT3.R', class: 'GT3', category: 'gt', year: 2024,
  description: '5.5L LT6 flat-plane-crank naturally aspirated V8 GT3 machine for WEC LMGT3 and IMSA GTD PRO.',
  engineLabel: '5.5L Flat-Plane NA V8', powerPS: 600, torqueNm: 620, weightKg: 1250, topSpeedKmh: 294,
  frontWeightFraction: 0.44, wheelbaseM: 2.722, trackFrontM: 1.665, trackRearM: 1.655, redlineRpm: 8600,
  gearRatios: [3.12, 2.26, 1.76, 1.44, 1.22, 1.06], finalDrive: 3.40, dragCdA: 0.91, downforceClA: 3.30,
  aeroBalanceFront: 0.45, abs: true, tractionControl: 0.65,
  audio: { architecture: 'v8flat', baseFreqHz: 112, cylinders: 8, turboBoost: 1.0, redlineRpm: 8600 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.70, -0.26],
});

export const FERRARI_499P = buildSpecVehicle({
  id: 'ferrari_499p', name: 'Ferrari 499P LMH', class: 'Hypercar', category: 'prototype', year: 2024,
  description: 'Le Mans winning 3.0L twin-turbo V6 LMH prototype with front-axle ERS recovery.',
  engineLabel: '3.0L Twin-Turbo V6 Hybrid', powerPS: 680, torqueNm: 610, weightKg: 1030, topSpeedKmh: 342,
  frontWeightFraction: 0.45, wheelbaseM: 3.150, trackFrontM: 1.625, trackRearM: 1.605, redlineRpm: 9500,
  gearRatios: [3.20, 2.35, 1.85, 1.52, 1.28, 1.10, 0.96], finalDrive: 3.22, dragCdA: 0.93, downforceClA: 4.15,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.55,
  audio: { architecture: 'v6turbo', baseFreqHz: 118, cylinders: 6, turboBoost: 1.65, redlineRpm: 9500 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.72, -0.28], tireRadiusFront: 0.355, tireRadiusRear: 0.355,
});

export const TOYOTA_GR010 = buildSpecVehicle({
  id: 'toyota_gr010', name: 'Toyota GR010 Hybrid', class: 'Hypercar', category: 'prototype', year: 2024,
  description: '3.5L twin-turbo V6 LMH championship prototype engineered for stint consistency.',
  engineLabel: '3.5L Twin-Turbo V6 Hybrid', powerPS: 680, torqueNm: 620, weightKg: 1040, topSpeedKmh: 339,
  frontWeightFraction: 0.45, wheelbaseM: 3.130, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 9200,
  gearRatios: [3.20, 2.35, 1.85, 1.52, 1.28, 1.10, 0.96], finalDrive: 3.24, dragCdA: 0.95, downforceClA: 4.12,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.55,
  audio: { architecture: 'v6turbo', baseFreqHz: 114, cylinders: 6, turboBoost: 1.6, redlineRpm: 9200 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.72, -0.28], tireRadiusFront: 0.355, tireRadiusRear: 0.355,
});

export const CADILLAC_V_SERIES_R = buildSpecVehicle({
  id: 'cadillac_v_series_r', name: 'Cadillac V-Series.R', class: 'Hypercar', category: 'prototype', year: 2024,
  description: '5.5L naturally aspirated DOHC V8 LMDh prototype with unmistakable cross-plane bark.',
  engineLabel: '5.5L NA V8 Hybrid', powerPS: 670, torqueNm: 600, weightKg: 1030, topSpeedKmh: 338,
  frontWeightFraction: 0.45, wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8800,
  gearRatios: [3.18, 2.32, 1.82, 1.50, 1.26, 1.08, 0.95], finalDrive: 3.25, dragCdA: 0.94, downforceClA: 4.08,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.55,
  audio: { architecture: 'v8na', baseFreqHz: 116, cylinders: 8, turboBoost: 1.0, redlineRpm: 8800 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.72, -0.28], tireRadiusFront: 0.355, tireRadiusRear: 0.355,
});

export const BMW_M_HYBRID_V8 = buildSpecVehicle({
  id: 'bmw_m_hybrid_v8', name: 'BMW M Hybrid V8', class: 'Hypercar', category: 'prototype', year: 2024,
  description: '4.0L twin-turbo V8 LMDh prototype built on the Dallara spine for WEC and IMSA.',
  engineLabel: '4.0L Twin-Turbo V8 Hybrid', powerPS: 680, torqueNm: 615, weightKg: 1030, topSpeedKmh: 339,
  frontWeightFraction: 0.45, wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8600,
  gearRatios: [3.18, 2.32, 1.82, 1.50, 1.26, 1.08, 0.95], finalDrive: 3.24, dragCdA: 0.95, downforceClA: 4.05,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.55,
  audio: { architecture: 'v8turbo', baseFreqHz: 112, cylinders: 8, turboBoost: 1.55, redlineRpm: 8600 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.72, -0.28], tireRadiusFront: 0.355, tireRadiusRear: 0.355,
});

export const ACURA_ARX_06 = buildSpecVehicle({
  id: 'acura_arx_06', name: 'Acura ARX-06', class: 'GTP', category: 'prototype', year: 2024,
  description: 'High-revving 2.4L twin-turbo V6 IMSA GTP prototype built on the Oreca LMDh chassis.',
  engineLabel: '2.4L Twin-Turbo V6 Hybrid', powerPS: 670, torqueNm: 590, weightKg: 1030, topSpeedKmh: 337,
  frontWeightFraction: 0.45, wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 10000,
  gearRatios: [3.20, 2.35, 1.85, 1.52, 1.28, 1.10, 0.96], finalDrive: 3.26, dragCdA: 0.94, downforceClA: 4.14,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.55,
  audio: { architecture: 'v6turbo', baseFreqHz: 124, cylinders: 6, turboBoost: 1.65, redlineRpm: 10000 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.72, -0.28], tireRadiusFront: 0.355, tireRadiusRear: 0.355,
});

export const ALPINE_A424 = buildSpecVehicle({
  id: 'alpine_a424', name: 'Alpine A424', class: 'Hypercar', category: 'prototype', year: 2024,
  description: '3.4L single-turbo Mecachrome V6 hybrid Hypercar targeting long-straight Le Mans efficiency.',
  engineLabel: '3.4L Single-Turbo V6 Hybrid', powerPS: 675, torqueNm: 605, weightKg: 1030, topSpeedKmh: 340,
  frontWeightFraction: 0.45, wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 9000,
  gearRatios: [3.20, 2.35, 1.85, 1.52, 1.28, 1.10, 0.96], finalDrive: 3.24, dragCdA: 0.93, downforceClA: 4.06,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.55,
  audio: { architecture: 'v6turbo', baseFreqHz: 112, cylinders: 6, turboBoost: 1.5, redlineRpm: 9000 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.72, -0.28], tireRadiusFront: 0.355, tireRadiusRear: 0.355,
});

export const PEUGEOT_9X8_2024 = buildSpecVehicle({
  id: 'peugeot_9x8_2024', name: 'Peugeot 9X8 (2024 Spec)', class: 'Hypercar', category: 'prototype', year: 2024,
  description: '2.6L twin-turbo V6 hybrid AWD LMH updated with rear wing aero and staggered tire widths.',
  engineLabel: '2.6L Twin-Turbo V6 Hybrid', powerPS: 680, torqueNm: 615, weightKg: 1030, topSpeedKmh: 341,
  frontWeightFraction: 0.45, wheelbaseM: 3.045, trackFrontM: 1.610, trackRearM: 1.600, redlineRpm: 9200,
  gearRatios: [3.20, 2.35, 1.85, 1.52, 1.28, 1.10, 0.96], finalDrive: 3.24, dragCdA: 0.93, downforceClA: 4.10,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.55,
  audio: { architecture: 'v6turbo', baseFreqHz: 116, cylinders: 6, turboBoost: 1.6, redlineRpm: 9200 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.72, -0.28], tireRadiusFront: 0.355, tireRadiusRear: 0.355,
});

export const LAMBORGHINI_SC63 = buildSpecVehicle({
  id: 'lamborghini_sc63', name: 'Lamborghini SC63', class: 'Hypercar', category: 'prototype', year: 2024,
  description: '3.8L twin-turbo V8 Ligier-spined LMDh built for WEC and IMSA endurance competition.',
  engineLabel: '3.8L Twin-Turbo V8 Hybrid', powerPS: 680, torqueNm: 620, weightKg: 1030, topSpeedKmh: 339,
  frontWeightFraction: 0.45, wheelbaseM: 3.148, trackFrontM: 1.620, trackRearM: 1.600, redlineRpm: 8800,
  gearRatios: [3.18, 2.32, 1.82, 1.50, 1.26, 1.08, 0.95], finalDrive: 3.24, dragCdA: 0.94, downforceClA: 4.07,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.55,
  audio: { architecture: 'v8turbo', baseFreqHz: 116, cylinders: 8, turboBoost: 1.6, redlineRpm: 8800 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.72, -0.28], tireRadiusFront: 0.355, tireRadiusRear: 0.355,
});

export const LIGIER_JS_P320 = buildSpecVehicle({
  id: 'ligier_js_p320', name: 'Ligier JS P320', class: 'LMP3', category: 'prototype', year: 2024,
  description: 'Nissan VK56 5.6L V8 LMP3 prototype for ELMS, Le Mans Cup, and Asian Le Mans Series.',
  engineLabel: '5.6L Nissan VK56 NA V8', powerPS: 460, torqueNm: 540, weightKg: 950, topSpeedKmh: 292,
  frontWeightFraction: 0.45, wheelbaseM: 2.860, trackFrontM: 1.580, trackRearM: 1.560, redlineRpm: 7200,
  gearRatios: [2.95, 2.20, 1.72, 1.38, 1.15, 0.98], finalDrive: 3.30, dragCdA: 0.86, downforceClA: 3.10,
  aeroBalanceFront: 0.45, abs: false, tractionControl: 0.40,
  audio: { architecture: 'v8na', baseFreqHz: 94, cylinders: 8, turboBoost: 1.0, redlineRpm: 7200 },
  cockpitType: 'prototype', cockpitEyeOffset: [0, 0.70, -0.26], tireRadiusFront: 0.340, tireRadiusRear: 0.348,
});

export const ASTON_MARTIN_VANTAGE_GT3_EVO = buildSpecVehicle({
  id: 'aston_martin_vantage_gt3_evo', name: 'Aston Martin Vantage AMR GT3 Evo', class: 'GT3', category: 'gt', year: 2024,
  description: '4.0L twin-turbo V8 front-mid GT3 contender with high-stability aero balance.',
  engineLabel: '4.0L Twin-Turbo V8', powerPS: 540, torqueNm: 680, weightKg: 1260, topSpeedKmh: 292,
  frontWeightFraction: 0.51, wheelbaseM: 2.704, trackFrontM: 1.660, trackRearM: 1.650, redlineRpm: 7200,
  gearRatios: [3.10, 2.22, 1.70, 1.36, 1.14, 0.98], finalDrive: 3.28, dragCdA: 0.88, downforceClA: 3.25,
  aeroBalanceFront: 0.45, abs: true, tractionControl: 0.65,
  audio: { architecture: 'v8turbo', baseFreqHz: 92, cylinders: 8, turboBoost: 1.5, redlineRpm: 7200 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.72, -0.28],
});

export const FORD_MUSTANG_GT3 = buildSpecVehicle({
  id: 'ford_mustang_gt3', name: 'Ford Mustang GT3', class: 'GT3', category: 'gt', year: 2024,
  description: '5.4L Coyote-based naturally aspirated V8 GT3 racer developed by Ford Performance and Multimatic.',
  engineLabel: '5.4L NA Coyote V8', powerPS: 550, torqueNm: 610, weightKg: 1280, topSpeedKmh: 290,
  frontWeightFraction: 0.52, wheelbaseM: 2.720, trackFrontM: 1.670, trackRearM: 1.660, redlineRpm: 7800,
  gearRatios: [3.12, 2.24, 1.74, 1.40, 1.18, 1.02], finalDrive: 3.35, dragCdA: 0.91, downforceClA: 3.22,
  aeroBalanceFront: 0.45, abs: true, tractionControl: 0.65,
  audio: { architecture: 'v8na', baseFreqHz: 96, cylinders: 8, turboBoost: 1.0, redlineRpm: 7800 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.72, -0.28],
});

export const MERCEDES_AMG_GT3_EVO = buildSpecVehicle({
  id: 'mercedes_amg_gt3_evo', name: 'Mercedes-AMG GT3 Evo', class: 'GT3', category: 'gt', year: 2024,
  description: '6.2L M159 naturally aspirated V8 endurance icon built for long-stint predictability.',
  engineLabel: '6.2L NA V8', powerPS: 550, torqueNm: 650, weightKg: 1285, topSpeedKmh: 291,
  frontWeightFraction: 0.52, wheelbaseM: 2.630, trackFrontM: 1.665, trackRearM: 1.655, redlineRpm: 7400,
  gearRatios: [3.10, 2.22, 1.72, 1.38, 1.16, 1.00], finalDrive: 3.32, dragCdA: 0.90, downforceClA: 3.32,
  aeroBalanceFront: 0.45, abs: true, tractionControl: 0.68,
  audio: { architecture: 'v8na', baseFreqHz: 94, cylinders: 8, turboBoost: 1.0, redlineRpm: 7400 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.72, -0.32],
});

export const AUDI_R8_LMS_GT3_EVO2 = buildSpecVehicle({
  id: 'audi_r8_lms_gt3_evo2', name: 'Audi R8 LMS GT3 Evo II', class: 'GT3', category: 'gt', year: 2024,
  description: '5.2L naturally aspirated V10 mid-engine GT3 specialist with screaming top-end.',
  engineLabel: '5.2L NA V10', powerPS: 585, torqueNm: 550, weightKg: 1260, topSpeedKmh: 296,
  frontWeightFraction: 0.43, wheelbaseM: 2.650, trackFrontM: 1.660, trackRearM: 1.650, redlineRpm: 8700,
  gearRatios: [3.15, 2.28, 1.78, 1.44, 1.22, 1.06], finalDrive: 3.42, dragCdA: 0.89, downforceClA: 3.34,
  aeroBalanceFront: 0.45, abs: true, tractionControl: 0.65,
  audio: { architecture: 'v10na', baseFreqHz: 128, cylinders: 10, turboBoost: 1.0, redlineRpm: 8700 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.70, -0.26],
});

export const MCLAREN_720S_GT3_EVO = buildSpecVehicle({
  id: 'mclaren_720s_gt3_evo', name: 'McLaren 720S GT3 Evo', class: 'GT3', category: 'gt', year: 2024,
  description: 'Carbon-tub 4.0L twin-turbo V8 GT3 weapon tuned for razor-sharp high-speed turn-in.',
  engineLabel: '4.0L Twin-Turbo V8', powerPS: 580, torqueNm: 680, weightKg: 1250, topSpeedKmh: 296,
  frontWeightFraction: 0.43, wheelbaseM: 2.670, trackFrontM: 1.660, trackRearM: 1.650, redlineRpm: 8200,
  gearRatios: [3.12, 2.25, 1.75, 1.42, 1.20, 1.04], finalDrive: 3.36, dragCdA: 0.88, downforceClA: 3.38,
  aeroBalanceFront: 0.46, abs: true, tractionControl: 0.65,
  audio: { architecture: 'v8turbo', baseFreqHz: 108, cylinders: 8, turboBoost: 1.6, redlineRpm: 8200 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.68, -0.25],
});

export const PORSCHE_718_CAYMAN_GT4_RS = buildSpecVehicle({
  id: 'porsche_718_cayman_gt4_rs', name: 'Porsche 718 Cayman GT4 RS Clubsport', class: 'GT4', category: 'gt', year: 2024,
  description: '4.0L NA flat-six 9,000 RPM GT4 Clubsport racer with balanced mid-engine chassis.',
  engineLabel: '4.0L NA Flat-6', powerPS: 500, torqueNm: 465, weightKg: 1330, topSpeedKmh: 274,
  frontWeightFraction: 0.45, wheelbaseM: 2.482, trackFrontM: 1.560, trackRearM: 1.545, redlineRpm: 9000,
  gearRatios: [3.40, 2.42, 1.85, 1.48, 1.24, 1.08], finalDrive: 3.60, dragCdA: 0.94, downforceClA: 1.85,
  aeroBalanceFront: 0.43, abs: true, tractionControl: 0.65,
  audio: { architecture: 'flat6', baseFreqHz: 94, cylinders: 6, turboBoost: 1.0, redlineRpm: 9000 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.70, -0.26],
});

export const TOYOTA_GR_SUPRA_GT4_EVO = buildSpecVehicle({
  id: 'toyota_gr_supra_gt4_evo', name: 'Toyota GR Supra GT4 EVO', class: 'GT4', category: 'gt', year: 2024,
  description: '3.0L single-scroll turbo inline-six GT4 touring/endurance club racer.',
  engineLabel: '3.0L Turbo Inline-6', powerPS: 430, torqueNm: 650, weightKg: 1350, topSpeedKmh: 264,
  frontWeightFraction: 0.52, wheelbaseM: 2.470, trackFrontM: 1.590, trackRearM: 1.580, redlineRpm: 7200,
  gearRatios: [3.42, 2.40, 1.82, 1.44, 1.20, 1.02], finalDrive: 3.45, dragCdA: 0.92, downforceClA: 1.72,
  aeroBalanceFront: 0.44, abs: true, tractionControl: 0.70,
  audio: { architecture: 'inline6turbo', baseFreqHz: 86, cylinders: 6, turboBoost: 1.45, redlineRpm: 7200 },
  cockpitType: 'gt', cockpitEyeOffset: [0.35, 0.72, -0.28],
});

export const VEHICLE_DATABASE: Record<string, VehicleCatalogEntry> = {
  porsche_911_rsr_19_992: PORSCHE_992_RSR,
  porsche_992_gt3_street: PORSCHE_992_GT3_STREET,
  porsche_911_gt3_cup_992: PORSCHE_911_GT3_CUP_992,
  formula_apex_2026: FORMULA_APEX_2026,
  porsche_963_lmdh: PORSCHE_963_LMDH,
  oreca_07_gibson: ORECA_07_GIBSON,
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
  autorickshaw_tuk_tuk: TUK_TUK_STOCK,
  tuk_tuk_turbo_hayabusa: TUK_TUK_HAYABUSA_TURBO,
};

export class VehicleRegistry {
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
