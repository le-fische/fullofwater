import type { VehicleCatalogEntry, VehicleWrapBounds } from '../../common/vehicle-registry';
import type { VehicleBoPOverlay } from '../../common/vehicle-bop';

export const P963_VEHICLE_ID = 'porsche_963_lmdh';

export const P963_WRAP_BOUNDS: VehicleWrapBounds = {
  zMin: -2.42,
  zMax: 2.68,
  yMin: 0.06,
  yMax: 1.06,
  xMin: -1.00,
  xMax: 1.00,
  frontBumperZ: 2.12,
  frontBumperYMax: 0.56,
};

export const P963_CAMERA_OFFSETS = {
  cockpitEye: [0.16, 0.42, 0.34] as [number, number, number],
  tcamEye: [0, 0.82, -0.18] as [number, number, number],
  steeringWheelPos: [0.16, 0.30, 0.82] as [number, number, number],
};

export const PORSCHE_963_LMDH: VehicleCatalogEntry = {
  id: P963_VEHICLE_ID,
  name: 'Porsche 963 LMDh',
  class: 'Hypercar',
  category: 'prototype',
  trim: 'race',
  year: 2025,
  description:
    'Porsche Penske Motorsport 963 LMDh powered by a 4.6L flat-plane twin-turbo V8 paired with the spec Bosch 50 kW rear-axle MGU-K hybrid system.',
  modelPath: '/assets/cars/porsche_963_lmdh/model.glb',
  modelOffset: [0, -0.41, 0],
  wrapBounds: P963_WRAP_BOUNDS,
  cockpitType: 'prototype',
  cockpitEyeOffset: P963_CAMERA_OFFSETS.cockpitEye,
  audioProfile: {
    architecture: 'v8turbo',
    baseFreqHz: 96,
    cylinders: 8,
    turboBoost: 1.55,
    redlineRpm: 8600,
  },
  specs: {
    engine: '4.6L Twin-Turbo V8 + Bosch 50 kW Hybrid MGU-K',
    powerPS: 680,
    torqueNm: 635,
    weightKg: 1030,
    topSpeedKmh: 340,
    topSpeedDrsKmh: 340,
  },
  chassis: {
    massKg: 1030,
    cgHeightM: 0.31,
    frontWeightFraction: 0.468,
    wheelbaseM: 3.148,
    trackFrontM: 1.62,
    trackRearM: 1.6,
    inertiaTensor: [1320, 340, 1540],
  },
  suspension: {
    front: {
      springNPerM: 112000,
      bumpNsPerM: 13800,
      reboundNsPerM: 15800,
      travelM: 0.086,
      antiRollNmPerRad: 76000,
    },
    rear: {
      springNPerM: 138000,
      bumpNsPerM: 15800,
      reboundNsPerM: 18200,
      travelM: 0.086,
      antiRollNmPerRad: 104000,
    },
  },
  tires: {
    compound: 'slick_medium',
    front: {
      radiusM: 0.355,
      widthM: 0.31,
      pacejkaLat: { B: 14.4, C: 1.88, D: 1.84, E: 0.95 },
      pacejkaLong: { B: 15.2, C: 1.70, D: 1.82, E: 0.95 },
    },
    rear: {
      radiusM: 0.355,
      widthM: 0.34,
      pacejkaLat: { B: 14.4, C: 1.88, D: 1.83, E: 0.95 },
      pacejkaLong: { B: 15.2, C: 1.70, D: 1.80, E: 0.95 },
    },
  },
  steering: {
    maxWheelAngleDeg: 25.0,
    maxRateDegPerS: 440,
    highSpeedLockFraction: 0.40,
    speedSensitivityStartKmh: 72,
  },
  engine: {
    type: 'hybrid',
    idleRpm: 2200,
    redlineRpm: 8600,
    limiterRpm: 8850,
    inertiaKgM2: 0.082,
    engineBrakeNm: 62,
    regenBrakeNm: 0,
    torqueCurve: [
      [2200, 420],
      [3500, 515],
      [5000, 575],
      [6500, 595],
      [7600, 565],
      [8400, 520],
      [8850, 460],
    ],
  },
  transmission: {
    type: 'sequential',
    auto: true,
    ratios: [3.12, 2.38, 1.92, 1.59, 1.35, 1.17, 1.00],
    reverse: -3.25,
    finalDrive: 3.18,
    shiftTimeS: 0.026,
    upshiftRpm: 8350,
    downshiftRpm: 5850,
  },
  brakes: {
    maxTorqueNm: 7600,
    frontBias: 0.545,
    padFrictionCoeff: 0.52,
    initialTempC: 300,
  },
  aero: {
    dragCdA: 0.78,
    downforceClA: 3.78,
    aeroBalanceFront: 0.468,
  },
  ers: {
    batteryCapacityMj: 4.86,
    maxLapHarvestMj: 9.0,
    maxDeployKw: 50,
    maxHarvestKw: 200,
    standardTaperStartKmh: 312,
    standardTaperEndKmh: 328,
    overtakeHoldKmh: 322,
    overtakeTaperEndKmh: 332,
    maxMgukWheelTorqueNm: 1150,
  },
  assists: {
    tractionControl: 0.45,
    abs: false,
    stability: 0.32,
    counterSteer: 0.30,
    throttleRampS: 0.12,
    brakeRampS: 0.085,
  },
};

export const P963_BOP_OVERLAYS: VehicleBoPOverlay[] = [
  {
    id: 'porsche_963_lmdh_wec_hypercar',
    vehicleId: P963_VEHICLE_ID,
    series: 'FIA WEC (Hypercar)',
    massKg: 1042,
    restrictorPercent: 98,
    tireCompound: 'slick_medium',
    dragScale: 0.98,
    downforceScale: 0.98,
  },
  {
    id: 'porsche_963_lmdh_imsa_gtp',
    vehicleId: P963_VEHICLE_ID,
    series: 'IMSA WeatherTech (GTP)',
    massKg: 1030,
    restrictorPercent: 100,
    tireCompound: 'slick_soft',
    tireGripScale: 1.01,
    dragScale: 1.01,
    downforceScale: 1.02,
  },
];
