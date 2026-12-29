export enum TrackMode {
  NURBURGRING_24H = '24h',
  NORDSCHLEIFE = 'nordschleife',
  GP_STRECKE = 'gp_strecke',
  PROVING_GROUND = 'proving_ground',
  SPA_FRANCORCHAMPS = 'spa_francorchamps',
  MONZA = 'monza',
  RED_BULL_RING = 'red_bull_ring',
  LE_MANS = 'le_mans',
  IMOLA = 'imola',
  BATHURST = 'bathurst',
  LAGUNA_SECA = 'laguna_seca',
  SILVERSTONE = 'silverstone',
  BARCELONA = 'barcelona',
  PAUL_RICARD = 'paul_ricard',
  BRANDS_HATCH = 'brands_hatch',
  WATKINS_GLEN = 'watkins_glen',
  ROAD_AMERICA = 'road_america',
  ROAD_ATLANTA = 'road_atlanta',
  SEBRING = 'sebring',
  COTA = 'cota',
  INTERLAGOS = 'interlagos',
  FUJI = 'fuji',
  BAHRAIN = 'bahrain',
  LUSAIL = 'lusail',
  YAS_MARINA = 'yas_marina',
  DAYTONA = 'daytona',
  SUZUKA = 'suzuka',
  MONACO = 'monaco',
}

export type SteeringInputMode = 'keyboard' | 'wheel';

export interface ControllerInput {
  seq: number;
  steer: number;      // Normalized -1.0 (full left) to +1.0 (full right)
  throttle: number;   // 0.0 or 1.0 (or analog 0..1)
  brake: number;      // 0.0 or 1.0 (or analog 0..1)
  buttons: number;    // Bitfield: bit 0 = Reset/Respawn, bit 1 = Toggle Camera
  timestamp: number;
}

export type TireCompound = 'slick_soft' | 'slick_medium' | 'slick_hard' | 'intermediate' | 'wet' | 'street_sport';

export interface VehicleTelemetry {
  speedKmh: number;
  rpm: number;
  rpmRatio: number;   // 0.0 to 1.0 (normalized between idle and redline)
  gear: number;       // -1 = R, 0 = N, 1..6 = 1..6
  brake?: number;
  isShiftLightActive: boolean;
  isAbsActive: boolean;
  isTcActive: boolean;
  steerAngleDeg: number;
  engineTorqueNm: number;
  wheelSlipAngle: [number, number, number, number]; // FL, FR, RL, RR
  wheelSlipRatio: [number, number, number, number]; // FL, FR, RL, RR
  suspensionCompression: [number, number, number, number]; // FL, FR, RL, RR
  lateralG: number;
  longitudinalG: number;
  lapTimeSeconds: number;
  bestLapSeconds: number | null;
  liveDeltaMs?: number | null;
  currentSectorIndex?: number;
  sectorSplits?: SectorSplit[];
  sprint0to100Time: number | null;
  sprint0to200Time?: number | null;
  maxSpeedKmh?: number;
  distanceM?: number;
  brakeTempsC?: [number, number, number, number]; // Background brake rotor temperatures in °C (FL, FR, RL, RR)
  brakePadFriction?: [number, number, number, number]; // Effective pad friction coefficient mu_pad (FL, FR, RL, RR)
  brakeFadeFactor?: [number, number, number, number]; // 1.0 = no fade, < 1.0 = thermal fade above 750°C
  tireWear?: [number, number, number, number]; // 0.0 (fresh) to 1.0 (worn) per wheel
  tireHealthPercent?: [number, number, number, number]; // 100% down to 0% per wheel
  tireTempsC?: [number, number, number, number]; // Tire carcass temperature °C
  tireSlipEnergyJ?: [number, number, number, number]; // Accumulated slip energy (Joules)
  fuelLiters?: number; // Remaining fuel in liters
  fuelMassKg?: number; // Remaining fuel mass in kg (0.75 kg/L)
  totalMassKg?: number; // Dynamic chassis + fuel mass in kg
  tireCompound?: TireCompound;
  tireHotPressurePsi?: [number, number, number, number];
  aeroBalanceFrontPct?: number;
  isHydroplaning?: boolean;
  surfaceWetness?: number; // 0.0 (dry) to 1.0 (soaked) at vehicle position
  wheelSurfaces?: string[]; // Per-wheel surface type ('asphalt', 'rumble_kerb', 'gravel', 'grass')
  isDownshiftBlip?: boolean; // Electronic throttle rev-matching blip during downshifts
  isShifting?: boolean; // Pneumatic sequential shift actuator active
  isManual?: boolean; // Keyboard/desktop manual transmission mode
  clutchInput?: number; // 0.0 = engaged, 1.0 = fully disengaged
  pitLimiterActive?: boolean;
  activeAeroMode?: 'corner' | 'straightline';
  activeAeroFlapOpen?: number;
  ersBatterySoc?: number;
  ersDeployKw?: number;
  ersHarvestKw?: number;
  ersHarvesting?: boolean;
  ersMode?: 'harvest' | 'balanced' | 'attack';
  ersBoostActive?: boolean;
  ersLapHarvestRemainingMj?: number;
  rttMs: number;
}

export interface PacejkaCoefficients {
  B: number;
  C: number;
  D: number;
  E: number;
}

export interface CarProfile {
  id: string;
  name: string;
  class: string;
  specs: {
    engine: string;
    powerPS: number;
    torqueNm: number;
    weightKg: number;
    topSpeedKmh?: number;
    topSpeedDrsKmh?: number;
  };
  chassis: {
    massKg: number;
    cgHeightM: number;
    frontWeightFraction: number;
    wheelbaseM: number;
    trackFrontM: number;
    trackRearM: number;
    inertiaTensor: [number, number, number];
  };
  suspension: {
    front: {
      springNPerM: number;
      bumpNsPerM: number;
      reboundNsPerM: number;
      travelM: number;
      antiRollNmPerRad: number;
    };
    rear: {
      springNPerM: number;
      bumpNsPerM: number;
      reboundNsPerM: number;
      travelM: number;
      antiRollNmPerRad: number;
    };
  };
  tires: {
    compound: string;
    front: {
      radiusM: number;
      widthM: number;
      pacejkaLat: PacejkaCoefficients;
      pacejkaLong: PacejkaCoefficients;
    };
    rear: {
      radiusM: number;
      widthM: number;
      pacejkaLat: PacejkaCoefficients;
      pacejkaLong: PacejkaCoefficients;
    };
  };
  steering: {
    maxWheelAngleDeg: number;
    maxRateDegPerS: number;
    highSpeedLockFraction: number;
    speedSensitivityStartKmh: number;
  };
  engine: {
    type?: 'ice' | 'hybrid' | 'electric'; // Powertrain architecture
    idleRpm: number;
    redlineRpm: number;
    limiterRpm: number;
    inertiaKgM2: number;
    engineBrakeNm: number;
    regenBrakeNm?: number; // Regenerative braking torque for hybrid/electric
    torqueCurve: [number, number][]; // [RPM, Nm]
  };
  transmission: {
    type: string;
    auto: boolean;
    ratios: number[];
    reverse: number;
    finalDrive: number;
    shiftTimeS: number;
    upshiftRpm: number;
    downshiftRpm: number;
  };
  brakes: {
    maxTorqueNm: number;
    frontBias: number;
    padFrictionCoeff?: number;
    initialTempC?: number;
  };
  aero: {
    dragCdA: number;
    downforceClA: number;
    aeroBalanceFront: number;
    drs?: {
      dragReduction: number;
      downforceReduction: number;
    };
  };
  activeAero?: {
    straightlineDragReduction: number;
    straightlineDownforceReduction: number;
    aeroBalanceDelta?: number;
    minSpeedKmh: number;
    maxSteerDeg: number;
    maxLateralG: number;
    openTimeS: number;
    closeTimeS: number;
  };
  ers?: {
    batteryCapacityMj: number;
    maxLapHarvestMj: number;
    maxDeployKw: number;
    maxHarvestKw: number;
    standardTaperStartKmh: number;
    standardTaperEndKmh: number;
    overtakeHoldKmh: number;
    overtakeTaperEndKmh: number;
    maxMgukWheelTorqueNm: number;
  };
  assists: {
    tractionControl: number;
    abs: boolean;
    stability: number;
    counterSteer: number;
    throttleRampS: number;
    brakeRampS: number;
  };
}

/**
 * Tunable Car Setup parameters editable by the player in the Pit Lane / Garage screen.
 * These override or scale the baseline homologation values from CarProfile.
 */
export interface CarSetup {
  // Aerodynamics & Ride Height
  rearWingAngleDeg: number;       // 0.0° (Monza low-drag) to 20.0° (max downforce)
  frontSplitterClicks: number;    // 0 to 8 clicks
  frontRideHeightMm: number;      // 45 to 95 mm
  rearRideHeightMm: number;       // 50 to 105 mm
  drsEnabled: boolean;            // Whether DRS is installed/operational

  // Transmission & Gearing
  finalDriveRatio: number;        // Track final drive ratio
  gearRatioSet: 'short' | 'standard' | 'long';
  customGearRatios?: number[];    // Optional per-gear ratios overriding progressive gear spread
  upshiftRpm: number;             // Driver-preferred shift target

  // Suspension & Anti-Roll
  frontSpringNPerM: number;       // Front coil stiffness
  rearSpringNPerM: number;        // Rear coil stiffness
  frontAntiRollNmPerRad: number;  // Front ARB stiffness
  rearAntiRollNmPerRad: number;   // Rear ARB stiffness
  rideHeightOffsetM: number;      // Legacy perch offset (-0.015m to +0.020m)
  frontBumpstopRangeMm: number;   // 5 to 45 mm
  rearBumpstopRangeMm: number;    // 5 to 50 mm
  frontBumpstopRateNPerMm: number;// 200 to 1200 N/mm
  rearBumpstopRateNPerMm: number; // 200 to 1200 N/mm

  // 4-Way Dampers (multipliers around profile baseline: 0.55 to 1.60)
  frontBumpSlow: number;
  frontBumpFast: number;
  frontReboundSlow: number;
  frontReboundFast: number;
  rearBumpSlow: number;
  rearBumpFast: number;
  rearReboundSlow: number;
  rearReboundFast: number;

  // Alignment & Differential
  frontCamberDeg: number;         // -4.2 to -0.8 deg
  rearCamberDeg: number;          // -3.8 to -0.5 deg
  frontToeDeg: number;            // -0.40 to +0.40 deg
  rearToeDeg: number;             // -0.20 to +0.50 deg
  casterDeg: number;              // 6.0 to 15.0 deg
  diffPreloadNm: number;          // 20 to 300 Nm
  diffPowerLock: number;          // 0.25 to 0.95
  diffCoastLock: number;          // 0.15 to 0.85
  steeringRatio: number;          // 10.0 to 18.0

  // Brakes & Cooling
  frontBrakeBias: number;         // Front balance fraction (0.48 to 0.68)
  maxBrakeTorqueNm: number;       // Peak pedal torque clamp
  brakePadCompound: 1 | 2 | 3 | 4;// 1=Aggressive Sprint, 2=Endurance Balanced, 3=Wet/Cold, 4=Max Bite Quali
  brakeDuctFront: number;         // 0 (Closed) to 6 (Max Cooling)
  brakeDuctRear: number;          // 0 (Closed) to 6 (Max Cooling)

  // Tires
  tireCompound: 'slick_soft' | 'slick_medium' | 'slick_hard' | 'intermediate' | 'wet';
  tirePressureBarFront: number;   // Cold tire pressure (1.4 - 2.2 bar)
  tirePressureBarRear: number;

  // Steering & Driver Electronics
  tcLevel: number;                // TC1 slip threshold: 0 (Off) to 10 (Max intervention)
  tcCutLevel: number;             // TC2 cut severity: 0 to 10
  absLevel: number;               // 0 (Off) to 10 (Max intervention)
  absEnabled: boolean;            // Master ABS toggle
  ecuMap: 'quali' | 'race' | 'fuel_save' | 'wet';
  espGain: number;                // 0.0 to 1.0 (Stability yaw damping)
  counterSteerGain: number;       // 0.0 to 1.0 (Counter-steer assist)
  highSpeedLockFraction: number;  // 0.25 to 0.50 (Steering lock clamp at 250+ km/h)

  // Consumables & Strategy (Phase 3)
  fuelLoadL: number;              // Starting / pit refuel load in liters (5 to 110 L, 0.75 kg/L)
}

export type WeatherCondition =
  | 'clear'
  | 'partly_cloudy'
  | 'overcast'
  | 'drizzle'
  | 'light_rain'
  | 'heavy_rain'
  | 'storm'
  | 'fog'
  | 'snow'
  | 'dynamic'
  | 'dry';

export interface EnvironmentState {
  timeOfDayHours: number;        // 0.0 to 24.0 (e.g. 14.0 = midday, 19.5 = sunset, 23.0 = night)
  timeScale: number;             // Progression multiplier (0 = paused, 1 = real-time, 60 = 1 min/sec)
  weather: WeatherCondition;
  activeCondition?: WeatherCondition;
  nextCondition?: WeatherCondition | null;
  forecastEtaSec?: number;
  ambientTrackWetness?: number;  // 0.0 (dry) to 1.0 (drenched)
  globalWetness?: number;
  grooveWetness?: number;
  offlineWetness?: number;
  rainIntensity: number;         // 0.0 to 1.0
  snowIntensity?: number;        // 0.0 to 1.0
  snowCover?: number;            // 0.0 to 1.0
  cloudCoverage?: number;        // 0.0 to 1.0
  fogDensity?: number;
  windSpeedMs?: number;
  windHeadingRad?: number;
  lightningFlash?: number;       // 0.0 to 1.0
  headlightsOn: boolean;
  elevationM?: number;
  ambientTempC?: number;
  trackTempC?: number;
}

export interface SectorSplit {
  sectorIndex: number;           // Zero-based index within the circuit's sector layout
  sectorName: string;
  currentMs: number | null;
  bestMs: number | null;
  sessionBestMs: number | null;  // Purple sector
  deltaMs: number | null;        // +/- vs best lap sector
  status: 'pending' | 'purple' | 'green' | 'yellow';
}

export const DEFAULT_CAR_SETUP: CarSetup = {
  rearWingAngleDeg: 10.0,
  frontSplitterClicks: 3,
  frontRideHeightMm: 60,
  rearRideHeightMm: 72,
  drsEnabled: false,
  finalDriveRatio: 3.44,
  gearRatioSet: 'standard',
  upshiftRpm: 8800,
  frontSpringNPerM: 125000,
  rearSpringNPerM: 145000,
  frontAntiRollNmPerRad: 95000,
  rearAntiRollNmPerRad: 75000,
  rideHeightOffsetM: 0.0,
  frontBumpstopRangeMm: 18,
  rearBumpstopRangeMm: 22,
  frontBumpstopRateNPerMm: 500,
  rearBumpstopRateNPerMm: 500,
  frontBumpSlow: 1.0,
  frontBumpFast: 1.0,
  frontReboundSlow: 1.0,
  frontReboundFast: 1.0,
  rearBumpSlow: 1.0,
  rearBumpFast: 1.0,
  rearReboundSlow: 1.0,
  rearReboundFast: 1.0,
  frontCamberDeg: -3.2,
  rearCamberDeg: -2.6,
  frontToeDeg: -0.08,
  rearToeDeg: 0.16,
  casterDeg: 10.5,
  diffPreloadNm: 90,
  diffPowerLock: 0.75,
  diffCoastLock: 0.45,
  steeringRatio: 13.5,
  frontBrakeBias: 0.57,
  maxBrakeTorqueNm: 6800,
  brakePadCompound: 2,
  brakeDuctFront: 3,
  brakeDuctRear: 3,
  tireCompound: 'slick_medium',
  tirePressureBarFront: 1.72,
  tirePressureBarRear: 1.72,
  tcLevel: 6,
  tcCutLevel: 5,
  absLevel: 8,
  absEnabled: true,
  ecuMap: 'race',
  espGain: 0.45,
  counterSteerGain: 0.30,
  highSpeedLockFraction: 0.35,
  fuelLoadL: 60,
};
