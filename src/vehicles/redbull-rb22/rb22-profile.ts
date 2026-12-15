import type { VehicleCatalogEntry } from '../../common/vehicle-registry';
import type { VehicleBoPOverlay } from '../../common/vehicle-bop';
import type { VehicleWrapBounds } from '../../common/vehicle-registry';

export const RB22_VEHICLE_ID = 'redbull_rb22_2026';

export const RB22_WRAP_BOUNDS: VehicleWrapBounds = {
  zMin: -2.46,
  zMax: 2.94,
  yMin: 0.03,
  yMax: 1.18,
  xMin: -0.96,
  xMax: 0.96,
  frontBumperZ: 2.25,
  frontBumperYMax: 0.45,
};

export const RB22_CAMERA_OFFSETS = {
  cockpitEye: [0, 0.37, 0.40] as [number, number, number],
  tcamEye: [0, 0.78, -0.03] as [number, number, number],
  tcamLookPitchOffset: -2.2,
  steeringWheelPos: [0, 0.200, 0.876] as [number, number, number],
};

export const REDBULL_RB22_2026: VehicleCatalogEntry = {
  id: RB22_VEHICLE_ID,
  name: 'Oracle Red Bull Racing RB22',
  class: 'Formula 1',
  category: 'f1',
  trim: 'race',
  year: 2026,
  description:
    '2026 Oracle Red Bull Racing RB22 powered by Red Bull Ford 1.6L V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K) with FIA X/Z-Mode Active Aero and Boost Overtake.',
  modelPath: '/assets/cars/redbull_rb22_2026/model.glb',
  modelOffset: [0, -0.410, 0.153],
  wrapBounds: RB22_WRAP_BOUNDS,
  cockpitType: 'f1',
  cockpitEyeOffset: RB22_CAMERA_OFFSETS.cockpitEye,
  audioProfile: {
    architecture: 'v6turbo',
    baseFreqHz: 255,
    cylinders: 6,
    turboBoost: 1.85,
    redlineRpm: 15000,
  },
  specs: {
    engine: '1.6L Red Bull Ford V6 Turbo-Hybrid (400 kW ICE + 350 kW MGU-K)',
    powerPS: 1020,
    torqueNm: 680,
    weightKg: 768,
    topSpeedKmh: 340,
    topSpeedDrsKmh: 372,
  },
  chassis: {
    massKg: 768,
    cgHeightM: 0.27,
    frontWeightFraction: 0.455,
    wheelbaseM: 3.402,
    trackFrontM: 1.55,
    trackRearM: 1.472,
    inertiaTensor: [980, 235, 1180],
  },
  suspension: {
    front: {
      springNPerM: 148000,
      bumpNsPerM: 12800,
      reboundNsPerM: 15000,
      travelM: 0.082,
      antiRollNmPerRad: 138000,
    },
    rear: {
      springNPerM: 168000,
      bumpNsPerM: 14200,
      reboundNsPerM: 16600,
      travelM: 0.082,
      antiRollNmPerRad: 148000,
    },
  },
  tires: {
    compound: 'slick_soft',
    front: {
      radiusM: 0.354,
      widthM: 0.28,
      pacejkaLat: { B: 15.8, C: 1.9, D: 2.52, E: 0.95 },
      pacejkaLong: { B: 16.5, C: 1.72, D: 2.46, E: 0.95 },
    },
    rear: {
      radiusM: 0.354,
      widthM: 0.375,
      pacejkaLat: { B: 15.8, C: 1.9, D: 2.66, E: 0.95 },
      pacejkaLong: { B: 16.5, C: 1.72, D: 2.60, E: 0.95 },
    },
  },
  steering: {
    maxWheelAngleDeg: 23.0,
    maxRateDegPerS: 480,
    highSpeedLockFraction: 0.44,
    speedSensitivityStartKmh: 60,
  },
  engine: {
    type: 'hybrid',
    idleRpm: 4200,
    redlineRpm: 15000,
    limiterRpm: 15300,
    inertiaKgM2: 0.052,
    engineBrakeNm: 38,
    regenBrakeNm: 0,
    torqueCurve: [
      [4200, 225],
      [7000, 325],
      [10000, 385],
      [11500, 365],
      [13000, 330],
      [14500, 295],
      [15300, 255],
    ],
  },
  transmission: {
    type: 'sequential',
    auto: true,
    ratios: [3.18, 2.5, 2.02, 1.68, 1.44, 1.26, 1.13, 1.03],
    reverse: -3.45,
    finalDrive: 4.82,
    shiftTimeS: 0.015,
    upshiftRpm: 14600,
    downshiftRpm: 10200,
  },
  brakes: {
    maxTorqueNm: 8600,
    frontBias: 0.595,
    padFrictionCoeff: 0.58,
    initialTempC: 360,
  },
  aero: {
    dragCdA: 0.91,
    downforceClA: 6.55,
    aeroBalanceFront: 0.476,
    drs: {
      dragReduction: 0.44,
      downforceReduction: 0.44,
    },
  },
  activeAero: {
    straightlineDragReduction: 0.44,
    straightlineDownforceReduction: 0.44,
    aeroBalanceDelta: -0.005,
    minSpeedKmh: 80,
    maxSteerDeg: 3.2,
    maxLateralG: 1.85,
    openTimeS: 0.22,
    closeTimeS: 0.12,
  },
  ers: {
    batteryCapacityMj: 4.0,
    maxLapHarvestMj: 8.5,
    maxDeployKw: 350,
    maxHarvestKw: 350,
    standardTaperStartKmh: 290,
    standardTaperEndKmh: 355,
    overtakeHoldKmh: 337,
    overtakeTaperEndKmh: 368,
    maxMgukWheelTorqueNm: 3800,
  },
  assists: {
    tractionControl: 0.0,
    abs: false,
    stability: 0.3,
    counterSteer: 0.28,
    throttleRampS: 0.07,
    brakeRampS: 0.06,
  },
};

export const RB22_BOP_OVERLAYS: VehicleBoPOverlay[] = [
  {
    id: 'rb22_f1_2026_works',
    vehicleId: RB22_VEHICLE_ID,
    series: 'FIA Formula 1 2026 (Red Bull Ford)',
    massKg: 768,
    torqueScale: 1.0,
    dragScale: 1.0,
    downforceScale: 1.0,
    aeroBalanceFront: 0.445,
    powerPS: 1020,
  },
];
