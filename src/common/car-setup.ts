import { CarProfile, CarSetup, DEFAULT_CAR_SETUP } from './types';
import { clamp } from './math';
import { isProfaneOrBanned } from './auth/moderation';

export type BuiltInSetupPresetId = 'default' | 'high_speed' | 'high_downforce' | 'wet';

export interface BuiltInSetupPreset {
  id: BuiltInSetupPresetId;
  name: string;
  tag: string;
  summary: string;
  setup: CarSetup;
}

export interface SavedCarSetupPreset {
  id: string;
  userId: string;
  vehicleId: string;
  name: string;
  setup: CarSetup;
  createdAt: number;
  updatedAt: number;
}

export interface SetupPerformanceMetrics {
  aeroBalanceFrontPct: number;
  rakeMm: number;
  estimatedTopSpeedKmh: number;
  downforceAt250Kg: number;
  fuelMassKg: number;
  gearSetMultiplier: number;
  radarScores: {
    topSpeed: number;
    downforce: number;
    cornering: number;
    braking: number;
    stability: number;
  };
}

export interface SetupParameterHint {
  key: string;
  label: string;
  summary: string;
  lowerEffect: string;
  higherEffect: string;
}

const VALID_COMPOUNDS = new Set<CarSetup['tireCompound']>([
  'slick_soft',
  'slick_medium',
  'slick_hard',
  'intermediate',
  'wet',
]);
const VALID_GEAR_SETS = new Set<CarSetup['gearRatioSet']>(['short', 'standard', 'long']);
const VALID_ECU_MAPS = new Set<CarSetup['ecuMap']>(['quali', 'race', 'fuel_save', 'wet']);

export function getGearSetMultiplier(gearRatioSet: CarSetup['gearRatioSet']): number {
  if (gearRatioSet === 'short') return 1.06;
  if (gearRatioSet === 'long') return 0.91;
  return 1.0;
}

/**
 * Computes effective forward gear ratios either from explicit per-gear overrides
 * or a progressive non-compounding spread across gears 1..N (preserving 1st gear launch torque
 * while stretching or tightening upper gears).
 */
export function computeEffectiveGearRatios(
  profile: CarProfile,
  setup: Pick<CarSetup, 'gearRatioSet' | 'customGearRatios'>
): number[] {
  const baseRatios = profile.transmission.ratios;
  const count = baseRatios.length;

  if (Array.isArray(setup.customGearRatios) && setup.customGearRatios.length === count) {
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const base = baseRatios[i];
      const raw = typeof setup.customGearRatios[i] === 'number' && Number.isFinite(setup.customGearRatios[i])
        ? setup.customGearRatios[i]
        : base;
      let val = clamp(Number(raw.toFixed(3)), Number((base * 0.85).toFixed(3)), Number((base * 1.15).toFixed(3)));
      if (i > 0 && val > out[i - 1] - 0.04) {
        val = Number(Math.max(0.55, out[i - 1] - 0.04).toFixed(3));
      }
      out.push(val);
    }
    return out;
  }

  return baseRatios.map((r, i) => {
    const t = count > 1 ? i / (count - 1) : 0;
    const mult =
      setup.gearRatioSet === 'long'
        ? 1.0 - 0.09 * t
        : setup.gearRatioSet === 'short'
          ? 1.0 + 0.06 * t
          : 1.0;
    return Number((r * mult).toFixed(3));
  });
}

/**
 * Computes theoretical road speed (km/h) at upshift RPM for each forward gear 1..N.
 */
export function computeGearTopSpeedsKmh(profile: CarProfile, setup: CarSetup): number[] {
  const ratios = computeEffectiveGearRatios(profile, setup);
  const wheelCircumference = 2 * Math.PI * profile.tires.rear.radiusM;
  return ratios.map((r) => {
    const totalRatio = Math.abs(r * setup.finalDriveRatio);
    return Math.round((setup.upshiftRpm / totalRatio) * (wheelCircumference / 60) * 3.6);
  });
}

export function getDefaultRideHeightsForClass(carClass: string): { frontMm: number; rearMm: number } {
  const cls = (carClass || '').toUpperCase();
  if (cls.includes('F1')) return { frontMm: 46, rearMm: 56 };
  if (cls.includes('LMH') || cls.includes('LMDH') || cls === 'GTP' || cls.includes('LMP')) {
    return { frontMm: 50, rearMm: 62 };
  }
  if (cls.includes('GT4')) return { frontMm: 68, rearMm: 80 };
  return { frontMm: 60, rearMm: 72 };
}

export function createDefaultCarSetup(profile: CarProfile): CarSetup {
  const baseHeights = getDefaultRideHeightsForClass(profile.class);
  const compound: CarSetup['tireCompound'] = VALID_COMPOUNDS.has(
    profile.tires.compound as CarSetup['tireCompound']
  )
    ? (profile.tires.compound as CarSetup['tireCompound'])
    : 'slick_medium';

  const tcDefault = clamp(Math.round((profile.assists.tractionControl ?? 0.6) * 10), 0, 10);
  const absDefault = profile.assists.abs === false ? 0 : 8;

  return {
    ...DEFAULT_CAR_SETUP,
    frontRideHeightMm: baseHeights.frontMm,
    rearRideHeightMm: baseHeights.rearMm,
    drsEnabled: Boolean(profile.aero.drs),
    finalDriveRatio: profile.transmission.finalDrive,
    gearRatioSet: 'standard',
    upshiftRpm: profile.transmission.upshiftRpm,
    frontSpringNPerM: profile.suspension.front.springNPerM,
    rearSpringNPerM: profile.suspension.rear.springNPerM,
    frontAntiRollNmPerRad: profile.suspension.front.antiRollNmPerRad,
    rearAntiRollNmPerRad: profile.suspension.rear.antiRollNmPerRad,
    frontBrakeBias: profile.brakes.frontBias,
    maxBrakeTorqueNm: profile.brakes.maxTorqueNm,
    tireCompound: compound,
    tcLevel: tcDefault,
    tcCutLevel: clamp(Math.round(tcDefault * 0.85), 0, 10),
    absLevel: absDefault,
    absEnabled: profile.assists.abs !== false,
    espGain: profile.assists.stability ?? DEFAULT_CAR_SETUP.espGain,
    counterSteerGain: profile.assists.counterSteer ?? DEFAULT_CAR_SETUP.counterSteerGain,
    highSpeedLockFraction: profile.steering.highSpeedLockFraction ?? DEFAULT_CAR_SETUP.highSpeedLockFraction,
  };
}

function asFiniteNumber(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

export function sanitizeCarSetup(
  raw: Partial<CarSetup> | null | undefined,
  profile: CarProfile
): CarSetup {
  const base = createDefaultCarSetup(profile);
  if (!raw || typeof raw !== 'object') {
    return base;
  }

  const baseFd = profile.transmission.finalDrive;
  const minFd = Math.min(2.50, Number((baseFd * 0.75).toFixed(2)));
  const maxFd = Math.max(5.50, Number((baseFd * 1.25).toFixed(2)));
  const minUpshift = Math.max(profile.engine.idleRpm + 500, Math.round(profile.engine.redlineRpm * 0.80));
  const maxUpshift = profile.engine.limiterRpm;

  const frontSpringBase = profile.suspension.front.springNPerM;
  const rearSpringBase = profile.suspension.rear.springNPerM;
  const frontArbBase = profile.suspension.front.antiRollNmPerRad;
  const rearArbBase = profile.suspension.rear.antiRollNmPerRad;

  const padRaw = asFiniteNumber(raw.brakePadCompound, base.brakePadCompound);
  const clampedPad = clamp(Math.round(padRaw), 1, 4) as 1 | 2 | 3 | 4;

  const absLevel = clamp(Math.round(asFiniteNumber(raw.absLevel, base.absLevel)), 0, 10);
  const absEnabled =
    typeof raw.absEnabled === 'boolean'
      ? raw.absEnabled && absLevel > 0
      : absLevel > 0;

  return {
    rearWingAngleDeg: clamp(asFiniteNumber(raw.rearWingAngleDeg, base.rearWingAngleDeg), 0.0, 20.0),
    frontSplitterClicks: clamp(Math.round(asFiniteNumber(raw.frontSplitterClicks, base.frontSplitterClicks)), 0, 8),
    frontRideHeightMm: clamp(Math.round(asFiniteNumber(raw.frontRideHeightMm, base.frontRideHeightMm)), 42, 95),
    rearRideHeightMm: clamp(Math.round(asFiniteNumber(raw.rearRideHeightMm, base.rearRideHeightMm)), 46, 105),
    drsEnabled: typeof raw.drsEnabled === 'boolean' ? raw.drsEnabled : base.drsEnabled,

    finalDriveRatio: clamp(Number(asFiniteNumber(raw.finalDriveRatio, base.finalDriveRatio).toFixed(3)), minFd, maxFd),
    gearRatioSet: VALID_GEAR_SETS.has(raw.gearRatioSet as CarSetup['gearRatioSet'])
      ? (raw.gearRatioSet as CarSetup['gearRatioSet'])
      : base.gearRatioSet,
    customGearRatios:
      Array.isArray(raw.customGearRatios) && raw.customGearRatios.length === profile.transmission.ratios.length
        ? computeEffectiveGearRatios(profile, {
            gearRatioSet: VALID_GEAR_SETS.has(raw.gearRatioSet as CarSetup['gearRatioSet'])
              ? (raw.gearRatioSet as CarSetup['gearRatioSet'])
              : base.gearRatioSet,
            customGearRatios: raw.customGearRatios,
          })
        : undefined,
    upshiftRpm: clamp(Math.round(asFiniteNumber(raw.upshiftRpm, base.upshiftRpm)), minUpshift, maxUpshift),

    frontSpringNPerM: clamp(
      Math.round(asFiniteNumber(raw.frontSpringNPerM, base.frontSpringNPerM)),
      Math.round(frontSpringBase * 0.65),
      Math.round(frontSpringBase * 1.45)
    ),
    rearSpringNPerM: clamp(
      Math.round(asFiniteNumber(raw.rearSpringNPerM, base.rearSpringNPerM)),
      Math.round(rearSpringBase * 0.65),
      Math.round(rearSpringBase * 1.45)
    ),
    frontAntiRollNmPerRad: clamp(
      Math.round(asFiniteNumber(raw.frontAntiRollNmPerRad, base.frontAntiRollNmPerRad)),
      Math.round(frontArbBase * 0.45),
      Math.round(frontArbBase * 1.65)
    ),
    rearAntiRollNmPerRad: clamp(
      Math.round(asFiniteNumber(raw.rearAntiRollNmPerRad, base.rearAntiRollNmPerRad)),
      Math.round(rearArbBase * 0.45),
      Math.round(rearArbBase * 1.65)
    ),
    rideHeightOffsetM: clamp(asFiniteNumber(raw.rideHeightOffsetM, base.rideHeightOffsetM), -0.015, 0.020),
    frontBumpstopRangeMm: clamp(Math.round(asFiniteNumber(raw.frontBumpstopRangeMm, base.frontBumpstopRangeMm)), 5, 45),
    rearBumpstopRangeMm: clamp(Math.round(asFiniteNumber(raw.rearBumpstopRangeMm, base.rearBumpstopRangeMm)), 5, 50),
    frontBumpstopRateNPerMm: clamp(Math.round(asFiniteNumber(raw.frontBumpstopRateNPerMm, base.frontBumpstopRateNPerMm)), 200, 1200),
    rearBumpstopRateNPerMm: clamp(Math.round(asFiniteNumber(raw.rearBumpstopRateNPerMm, base.rearBumpstopRateNPerMm)), 200, 1200),

    frontBumpSlow: clamp(Number(asFiniteNumber(raw.frontBumpSlow, base.frontBumpSlow).toFixed(2)), 0.55, 1.60),
    frontBumpFast: clamp(Number(asFiniteNumber(raw.frontBumpFast, base.frontBumpFast).toFixed(2)), 0.55, 1.60),
    frontReboundSlow: clamp(Number(asFiniteNumber(raw.frontReboundSlow, base.frontReboundSlow).toFixed(2)), 0.55, 1.60),
    frontReboundFast: clamp(Number(asFiniteNumber(raw.frontReboundFast, base.frontReboundFast).toFixed(2)), 0.55, 1.60),
    rearBumpSlow: clamp(Number(asFiniteNumber(raw.rearBumpSlow, base.rearBumpSlow).toFixed(2)), 0.55, 1.60),
    rearBumpFast: clamp(Number(asFiniteNumber(raw.rearBumpFast, base.rearBumpFast).toFixed(2)), 0.55, 1.60),
    rearReboundSlow: clamp(Number(asFiniteNumber(raw.rearReboundSlow, base.rearReboundSlow).toFixed(2)), 0.55, 1.60),
    rearReboundFast: clamp(Number(asFiniteNumber(raw.rearReboundFast, base.rearReboundFast).toFixed(2)), 0.55, 1.60),

    frontCamberDeg: clamp(Number(asFiniteNumber(raw.frontCamberDeg, base.frontCamberDeg).toFixed(1)), -4.2, -0.8),
    rearCamberDeg: clamp(Number(asFiniteNumber(raw.rearCamberDeg, base.rearCamberDeg).toFixed(1)), -3.8, -0.5),
    frontToeDeg: clamp(Number(asFiniteNumber(raw.frontToeDeg, base.frontToeDeg).toFixed(2)), -0.40, 0.40),
    rearToeDeg: clamp(Number(asFiniteNumber(raw.rearToeDeg, base.rearToeDeg).toFixed(2)), -0.20, 0.50),
    casterDeg: clamp(Number(asFiniteNumber(raw.casterDeg, base.casterDeg).toFixed(1)), 6.0, 15.0),
    diffPreloadNm: clamp(Math.round(asFiniteNumber(raw.diffPreloadNm, base.diffPreloadNm)), 20, 300),
    diffPowerLock: clamp(Number(asFiniteNumber(raw.diffPowerLock, base.diffPowerLock).toFixed(2)), 0.25, 0.95),
    diffCoastLock: clamp(Number(asFiniteNumber(raw.diffCoastLock, base.diffCoastLock).toFixed(2)), 0.15, 0.85),
    steeringRatio: clamp(Number(asFiniteNumber(raw.steeringRatio, base.steeringRatio).toFixed(1)), 10.0, 18.0),

    frontBrakeBias: clamp(Number(asFiniteNumber(raw.frontBrakeBias, base.frontBrakeBias).toFixed(3)), 0.48, 0.68),
    maxBrakeTorqueNm: clamp(Math.round(asFiniteNumber(raw.maxBrakeTorqueNm, base.maxBrakeTorqueNm)), 2500, 12000),
    brakePadCompound: clampedPad,
    brakeDuctFront: clamp(Math.round(asFiniteNumber(raw.brakeDuctFront, base.brakeDuctFront)), 0, 6),
    brakeDuctRear: clamp(Math.round(asFiniteNumber(raw.brakeDuctRear, base.brakeDuctRear)), 0, 6),

    tireCompound: VALID_COMPOUNDS.has(raw.tireCompound as CarSetup['tireCompound'])
      ? (raw.tireCompound as CarSetup['tireCompound'])
      : base.tireCompound,
    tirePressureBarFront: clamp(Number(asFiniteNumber(raw.tirePressureBarFront, base.tirePressureBarFront).toFixed(2)), 1.40, 2.20),
    tirePressureBarRear: clamp(Number(asFiniteNumber(raw.tirePressureBarRear, base.tirePressureBarRear).toFixed(2)), 1.40, 2.20),

    tcLevel: clamp(Math.round(asFiniteNumber(raw.tcLevel, base.tcLevel)), 0, 10),
    tcCutLevel: clamp(Math.round(asFiniteNumber(raw.tcCutLevel, base.tcCutLevel)), 0, 10),
    absLevel,
    absEnabled,
    ecuMap: VALID_ECU_MAPS.has(raw.ecuMap as CarSetup['ecuMap'])
      ? (raw.ecuMap as CarSetup['ecuMap'])
      : base.ecuMap,
    espGain: clamp(Number(asFiniteNumber(raw.espGain, base.espGain).toFixed(2)), 0.0, 1.0),
    counterSteerGain: clamp(Number(asFiniteNumber(raw.counterSteerGain, base.counterSteerGain).toFixed(2)), 0.0, 1.0),
    highSpeedLockFraction: clamp(Number(asFiniteNumber(raw.highSpeedLockFraction, base.highSpeedLockFraction).toFixed(2)), 0.25, 0.55),

    fuelLoadL: clamp(Math.round(asFiniteNumber(raw.fuelLoadL, base.fuelLoadL)), 5, 110),
  };
}

export function getBuiltInSetupPresets(profile: CarProfile): BuiltInSetupPreset[] {
  const def = sanitizeCarSetup(
    {
      ...createDefaultCarSetup(profile),
      rearWingAngleDeg: 9.0,
      frontSplitterClicks: 3,
      gearRatioSet: 'standard',
      finalDriveRatio: profile.transmission.finalDrive,
      ecuMap: 'race',
    },
    profile
  );

  // Monza / Le Mans: progressive overdrive in upper gears (1st stays 1.00x for chicane exits),
  // zero final-drive compounding, low-drag wing/ducts, Quali map.
  const highSpeed = sanitizeCarSetup(
    {
      ...def,
      rearWingAngleDeg: 3.5,
      frontSplitterClicks: 2,
      frontRideHeightMm: Math.max(44, def.frontRideHeightMm - 2),
      rearRideHeightMm: Math.max(48, def.rearRideHeightMm - 4),
      finalDriveRatio: profile.transmission.finalDrive,
      gearRatioSet: 'long',
      customGearRatios: undefined,
      upshiftRpm: Math.min(profile.engine.limiterRpm - 80, Math.round(profile.transmission.upshiftRpm * 1.02)),
      frontSpringNPerM: Math.round(profile.suspension.front.springNPerM * 1.04),
      rearSpringNPerM: Math.round(profile.suspension.rear.springNPerM * 1.05),
      frontAntiRollNmPerRad: Math.round(profile.suspension.front.antiRollNmPerRad * 0.96),
      rearAntiRollNmPerRad: Math.round(profile.suspension.rear.antiRollNmPerRad * 1.03),
      frontCamberDeg: -2.9,
      rearCamberDeg: -2.3,
      frontToeDeg: -0.04,
      rearToeDeg: 0.10,
      diffPreloadNm: 85,
      diffPowerLock: 0.80,
      brakeDuctFront: 2,
      brakeDuctRear: 2,
      ecuMap: 'quali',
      tcLevel: Math.max(0, def.tcLevel - 2),
      tcCutLevel: Math.max(0, def.tcCutLevel - 1),
    },
    profile
  );

  // Technical / High Downforce: progressive close-ratio upper gears without double-shortening final drive,
  // steeper rake, soft front ARB + firm rear ARB for sharp apex rotation.
  const highDownforce = sanitizeCarSetup(
    {
      ...def,
      rearWingAngleDeg: 16.5,
      frontSplitterClicks: 6,
      frontRideHeightMm: Math.max(44, def.frontRideHeightMm - 3),
      rearRideHeightMm: def.rearRideHeightMm + 5,
      finalDriveRatio: profile.transmission.finalDrive,
      gearRatioSet: 'short',
      customGearRatios: undefined,
      frontSpringNPerM: Math.round(profile.suspension.front.springNPerM * 1.08),
      rearSpringNPerM: Math.round(profile.suspension.rear.springNPerM * 1.05),
      frontAntiRollNmPerRad: Math.round(profile.suspension.front.antiRollNmPerRad * 0.88),
      rearAntiRollNmPerRad: Math.round(profile.suspension.rear.antiRollNmPerRad * 1.12),
      frontCamberDeg: -3.6,
      rearCamberDeg: -2.8,
      frontToeDeg: -0.14,
      rearToeDeg: 0.14,
      diffPreloadNm: 65,
      diffPowerLock: 0.78,
      brakeDuctFront: 4,
      brakeDuctRear: 4,
      ecuMap: 'race',
    },
    profile
  );

  // Rain / Wet Track: Wet tread compound, higher ride clearance, soft springs/ARBs/dampers, rain TC/ABS.
  const wet = sanitizeCarSetup(
    {
      ...def,
      tireCompound: 'wet',
      tirePressureBarFront: 1.92,
      tirePressureBarRear: 1.92,
      rearWingAngleDeg: 14.5,
      frontSplitterClicks: 5,
      frontRideHeightMm: def.frontRideHeightMm + 6,
      rearRideHeightMm: def.rearRideHeightMm + 6,
      finalDriveRatio: profile.transmission.finalDrive,
      gearRatioSet: 'standard',
      customGearRatios: undefined,
      frontSpringNPerM: Math.round(profile.suspension.front.springNPerM * 0.85),
      rearSpringNPerM: Math.round(profile.suspension.rear.springNPerM * 0.84),
      frontAntiRollNmPerRad: Math.round(profile.suspension.front.antiRollNmPerRad * 0.80),
      rearAntiRollNmPerRad: Math.round(profile.suspension.rear.antiRollNmPerRad * 0.76),
      frontBumpSlow: 0.82,
      frontBumpFast: 0.78,
      rearBumpSlow: 0.82,
      rearBumpFast: 0.78,
      frontCamberDeg: -2.5,
      rearCamberDeg: -2.0,
      diffPreloadNm: 115,
      diffPowerLock: 0.65,
      brakePadCompound: 3,
      brakeDuctFront: 1,
      brakeDuctRear: 1,
      frontBrakeBias: clamp(def.frontBrakeBias + 0.02, 0.48, 0.68),
      tcLevel: 8,
      tcCutLevel: 7,
      absLevel: 9,
      absEnabled: true,
      ecuMap: 'wet',
    },
    profile
  );

  return [
    {
      id: 'default',
      name: 'DEFAULT',
      tag: 'ALL-ROUND',
      summary: 'Balanced baseline for Nordschleife, Spa, and unknown track conditions.',
      setup: def,
    },
    {
      id: 'high_speed',
      name: 'HIGH SPEED',
      tag: 'MONZA / LE MANS',
      summary: 'Low wing trim, long gear ratios, tighter ducts, and Quali map for peak Vmax.',
      setup: highSpeed,
    },
    {
      id: 'high_downforce',
      name: 'HIGH DOWNFORCE',
      tag: 'TECHNICAL',
      summary: 'High wing, steeper rake, short gearing, and aggressive front bite for corners.',
      setup: highDownforce,
    },
    {
      id: 'wet',
      name: 'WET WEATHER',
      tag: 'RAIN SAFE',
      summary: 'Wet tyres, higher ride height, soft springs/ARBs, closed ducts, and rain TC/ABS.',
      setup: wet,
    },
  ];
}

export function validateSetupPresetName(rawName: string): {
  valid: boolean;
  cleanName?: string;
  reason?: string;
} {
  const cleanName = String(rawName ?? '')
    .trim()
    .replace(/\s+/g, ' ');

  if (cleanName.length < 2) {
    return { valid: false, reason: 'Setup name must be at least 2 characters.' };
  }
  if (cleanName.length > 32) {
    return { valid: false, reason: 'Setup name must be 32 characters or fewer.' };
  }
  if (!/^[a-zA-Z0-9 _\-().+/#]+$/.test(cleanName)) {
    return {
      valid: false,
      reason: 'Use letters, numbers, spaces, or _ - ( ) . + / # only.',
    };
  }
  const profanityCheck = isProfaneOrBanned(cleanName);
  if (profanityCheck.isBanned) {
    return {
      valid: false,
      reason: profanityCheck.reason || 'Setup name violates content moderation policy.',
    };
  }
  return { valid: true, cleanName };
}

export function computeSetupPerformanceMetrics(
  setup: CarSetup,
  profile: CarProfile
): SetupPerformanceMetrics {
  const baseHeights = getDefaultRideHeightsForClass(profile.class);
  const baseRake = baseHeights.rearMm - baseHeights.frontMm;
  const rakeMm = Math.round(setup.rearRideHeightMm - setup.frontRideHeightMm);
  const rakeDelta = rakeMm - baseRake;

  const wingDelta = setup.rearWingAngleDeg - 10.0;
  const splitterDelta = setup.frontSplitterClicks - 3;
  const totalDucts = setup.brakeDuctFront + setup.brakeDuctRear;

  const rakeClFactor = 1.0 + clamp(rakeDelta * 0.004, -0.08, 0.10);
  const wingClFactor = 1.0 + wingDelta * 0.032 + splitterDelta * 0.012;
  const wingCdFactor = 1.0 + wingDelta * 0.022 + splitterDelta * 0.006 + (totalDucts - 6) * 0.0035;

  const clA = profile.aero.downforceClA * wingClFactor * rakeClFactor;
  const cdA = profile.aero.dragCdA * wingCdFactor;

  const aeroBalanceFront = clamp(
    profile.aero.aeroBalanceFront - wingDelta * 0.003 + splitterDelta * 0.008 + rakeDelta * 0.003,
    0.34,
    0.54
  );

  // Estimate aero equilibrium vs gearing limit at 250 km/h and top speed
  const v250 = 250 / 3.6;
  const downforceAt250N = 0.5 * 1.225 * v250 * v250 * clA;
  const downforceAt250Kg = Math.round(downforceAt250N / 9.81);

  const effectiveRatios = computeEffectiveGearRatios(profile, setup);
  const topRatio = effectiveRatios[effectiveRatios.length - 1];
  const gearMult = Number((topRatio / profile.transmission.ratios[profile.transmission.ratios.length - 1]).toFixed(3));
  const maxTotalRatio = topRatio * setup.finalDriveRatio;
  const gearLimitedSpeedKmh =
    (profile.engine.limiterRpm / maxTotalRatio) *
    ((2 * Math.PI * profile.tires.rear.radiusM) / 60) *
    3.6;

  const ecuPowerMult =
    setup.ecuMap === 'quali' ? 1.03 : setup.ecuMap === 'fuel_save' ? 0.93 : setup.ecuMap === 'wet' ? 0.95 : 1.0;
  const peakWatts = profile.specs.powerPS * 735.5 * ecuPowerMult * 0.92;
  const dragLimitedSpeedMs = Math.pow(peakWatts / Math.max(0.25, 0.5 * 1.225 * cdA), 1 / 3);
  const dragLimitedSpeedKmh = dragLimitedSpeedMs * 3.6;
  const estimatedTopSpeedKmh = Math.round(Math.min(gearLimitedSpeedKmh, dragLimitedSpeedKmh));

  const aeroFrac = clamp((setup.rearWingAngleDeg + setup.frontSplitterClicks * 1.5) / 32, 0, 1);
  const speedScore = clamp(Math.round(((estimatedTopSpeedKmh - 230) / 140) * 100), 15, 100);
  const downforceScore = clamp(Math.round(aeroFrac * 85 + (rakeDelta > 0 ? 10 : 0)), 10, 100);
  const cornerScore = clamp(
    Math.round(45 + Math.abs(setup.frontCamberDeg) * 7 + downforceScore * 0.3),
    20,
    100
  );
  const brakeScore = clamp(
    Math.round(50 + (setup.maxBrakeTorqueNm / 8000) * 30 + (setup.brakePadCompound === 1 || setup.brakePadCompound === 4 ? 14 : 6)),
    25,
    100
  );
  const stabScore = clamp(
    Math.round(
      45 +
        setup.tcLevel * 2 +
        (setup.absEnabled ? 12 : 0) +
        (setup.rearToeDeg * 30) -
        Math.max(0, (aeroBalanceFront - 0.46) * 200)
    ),
    15,
    100
  );

  return {
    aeroBalanceFrontPct: Number((aeroBalanceFront * 100).toFixed(1)),
    rakeMm,
    estimatedTopSpeedKmh,
    downforceAt250Kg,
    fuelMassKg: Number((setup.fuelLoadL * 0.75).toFixed(1)),
    gearSetMultiplier: gearMult,
    radarScores: {
      topSpeed: speedScore,
      downforce: downforceScore,
      cornering: cornerScore,
      braking: brakeScore,
      stability: stabScore,
    },
  };
}

export const SETUP_PARAMETER_HINTS: Record<string, SetupParameterHint> = {
  tireCompound: {
    key: 'tireCompound',
    label: 'Tyre Compound',
    summary: 'Matches rubber compound and tread geometry to stint length and rain.',
    lowerEffect: 'Soft warms fastest with peak 1-lap grip; Inter drains damp tarmac.',
    higherEffect: 'Hard extends long-stint life; Wet clears heavy standing water.',
  },
  tirePressureBarFront: {
    key: 'tirePressureBarFront',
    label: 'Front Cold Pressure',
    summary: 'Cold inflation pressure; target ~26.5 PSI hot on dry slicks.',
    lowerEffect: 'More mechanical sidewall flex & bite when cold, slower peak temps.',
    higherEffect: 'Crisper steering response, but overheating over-inflates the crown.',
  },
  tirePressureBarRear: {
    key: 'tirePressureBarRear',
    label: 'Rear Cold Pressure',
    summary: 'Cold rear inflation; target ~26.5 PSI hot for balanced traction.',
    lowerEffect: 'Broader longitudinal traction patch off slow corners.',
    higherEffect: 'Sharper rear response, less stability if pressure climbs above 27.5 PSI.',
  },
  frontCamberDeg: {
    key: 'frontCamberDeg',
    label: 'Front Camber',
    summary: 'Negative top-in tilt counteracting chassis body roll in corners.',
    lowerEffect: 'More negative camber increases mid-corner front bite & inside temp.',
    higherEffect: 'Less negative camber improves straight-line braking efficiency.',
  },
  rearCamberDeg: {
    key: 'rearCamberDeg',
    label: 'Rear Camber',
    summary: 'Negative rear wheel tilt balancing cornering grip vs drive traction.',
    lowerEffect: 'More negative improves rear lateral hold in fast sweepers.',
    higherEffect: 'Closer to 0 deg maximizes forward traction out of hairpins.',
  },
  frontToeDeg: {
    key: 'frontToeDeg',
    label: 'Front Toe',
    summary: 'Static front wheel angle; negative is toe-out, positive is toe-in.',
    lowerEffect: 'Toe-out (-): sharper turn-in bite at the cost of slight drag.',
    higherEffect: 'Toe-in (+): calmer straight-line tracking under braking.',
  },
  rearToeDeg: {
    key: 'rearToeDeg',
    label: 'Rear Toe',
    summary: 'Static rear wheel alignment (usually positive toe-in on RWD racers).',
    lowerEffect: 'Less toe-in lets the rear rotate faster on throttle.',
    higherEffect: 'More toe-in locks in straight-line traction & stability.',
  },
  casterDeg: {
    key: 'casterDeg',
    label: 'Caster Angle',
    summary: 'Kingpin inclination adding negative camber as steering angle builds.',
    lowerEffect: 'Lighter steering feel with less dynamic camber gain.',
    higherEffect: 'Stronger front outside tyre bite in tight hairpins.',
  },
  tcLevel: {
    key: 'tcLevel',
    label: 'TC1 (Slip Threshold)',
    summary: 'How early Traction Control intervenes when rear slip begins.',
    lowerEffect: 'Allows more rear wheelspin and rotation; 0 disables TC.',
    higherEffect: 'Intervenes earlier to prevent power oversteer.',
  },
  tcCutLevel: {
    key: 'tcCutLevel',
    label: 'TC2 (Torque Cut)',
    summary: 'How aggressively engine torque is cut once TC triggers.',
    lowerEffect: 'Smoother torque modulation allowing corner-exit slip.',
    higherEffect: 'Harder torque cut for instant wet-weather catch.',
  },
  absLevel: {
    key: 'absLevel',
    label: 'ABS Level',
    summary: 'Bosch motorsport ABS modulation under heavy braking.',
    lowerEffect: '0 turns ABS off; low values let drivers push near lock-up.',
    higherEffect: 'Stronger trail-brake pressure relief to preserve steering.',
  },
  ecuMap: {
    key: 'ecuMap',
    label: 'ECU Engine Map',
    summary: 'Selects torque delivery curve and fuel consumption map.',
    lowerEffect: 'Fuel Save trims fuel burn (-16%) and mild top-end power.',
    higherEffect: 'Quali delivers +3% peak torque at higher fuel consumption; Wet softens pedal curve.',
  },
  steeringRatio: {
    key: 'steeringRatio',
    label: 'Steering Ratio',
    summary: 'Rack quickness controlling steering response speed.',
    lowerEffect: 'Quicker rack for chicanes & hairpins.',
    higherEffect: 'Calmer, less twitchy steering at 280+ km/h.',
  },
  frontBrakeBias: {
    key: 'frontBrakeBias',
    label: 'Brake Bias (Front %)',
    summary: 'Hydraulic split between front and rear calipers.',
    lowerEffect: 'Moves braking rearward for sharper trail-brake rotation.',
    higherEffect: 'Moves braking forward for straight-line stability.',
  },
  maxBrakeTorqueNm: {
    key: 'maxBrakeTorqueNm',
    label: 'Brake Pressure',
    summary: 'Peak master-cylinder hydraulic clamping torque.',
    lowerEffect: 'Easier threshold modulation without ABS cars locking.',
    higherEffect: 'Shorter straight-line stopping distances from 280+ km/h.',
  },
  brakePadCompound: {
    key: 'brakePadCompound',
    label: 'Brake Pads (1–4)',
    summary: '1 = Sprint Bite, 2 = Balanced Endurance, 3 = Wet/Cold, 4 = Quali Max.',
    lowerEffect: 'Pad 1/2 cover sprint and long-stint thermal stability.',
    higherEffect: 'Pad 3 excels in rain/cold; Pad 4 maximizes dry cold-to-warm bite.',
  },
  brakeDuctFront: {
    key: 'brakeDuctFront',
    label: 'Front Brake Ducts',
    summary: 'Cooling airflow to front discs, trading drag for lower rotor temp.',
    lowerEffect: 'Closed ducts cut aero drag & keep front tyres warmer.',
    higherEffect: 'Open ducts prevent brake fade above 750 C in heavy braking zones.',
  },
  brakeDuctRear: {
    key: 'brakeDuctRear',
    label: 'Rear Brake Ducts',
    summary: 'Cooling airflow to rear rotors & tyre heat bleed.',
    lowerEffect: 'Lower drag and faster warm-up on cold track surfaces.',
    higherEffect: 'Prevents rear rotor overheating with rearward brake bias.',
  },
  fuelLoadL: {
    key: 'fuelLoadL',
    label: 'Fuel Load',
    summary: 'Starting fuel (0.75 kg/L); affects car weight, acceleration, and range.',
    lowerEffect: 'Lighter car for qualifying/hotlap pace.',
    higherEffect: 'Full stint range without running dry.',
  },
  frontAntiRollNmPerRad: {
    key: 'frontAntiRollNmPerRad',
    label: 'Front Anti-Roll Bar',
    summary: 'Couples left/right front wheels in roll via non-linear tyre load sensitivity.',
    lowerEffect: 'Reduces entry understeer and increases front mechanical grip.',
    higherEffect: 'Calms aggressive turn-in oversteer and speeds direction changes.',
  },
  rearAntiRollNmPerRad: {
    key: 'rearAntiRollNmPerRad',
    label: 'Rear Anti-Roll Bar',
    summary: 'Controls rear axle roll stiffness and corner-exit rotation.',
    lowerEffect: 'More rear traction off slow corners.',
    higherEffect: 'Helps the car rotate mid-corner (cures understeer).',
  },
  frontSpringNPerM: {
    key: 'frontSpringNPerM',
    label: 'Front Wheel Rate',
    summary: 'Primary front coil stiffness supporting aero load and braking dive.',
    lowerEffect: 'Softer over bumps and more mechanical front bite.',
    higherEffect: 'Holds front ride height & splitter closer to the optimal aero window.',
  },
  rearSpringNPerM: {
    key: 'rearSpringNPerM',
    label: 'Rear Wheel Rate',
    summary: 'Primary rear coil stiffness supporting squat and rear aero load.',
    lowerEffect: 'Softer rear launches better over undulating exits.',
    higherEffect: 'Crisper rear responsiveness and stable high-speed rake.',
  },
  frontBumpstopRangeMm: {
    key: 'frontBumpstopRangeMm',
    label: 'Front Bumpstop Range',
    summary: 'Remaining suspension stroke before progressive bump rubbers engage.',
    lowerEffect: 'Shorter gap engages bumpstops earlier to lock front ride height under braking.',
    higherEffect: 'Longer free spring travel before hitting the bumpstop.',
  },
  frontBumpstopRateNPerMm: {
    key: 'frontBumpstopRateNPerMm',
    label: 'Front Bumpstop Rate',
    summary: 'Progressive rubber stiffness near full compression.',
    lowerEffect: 'Gentler curb absorption at high front compression.',
    higherEffect: 'Prevents splitter bottoming in heavy braking or Fuchsröhre.',
  },
  rearBumpstopRangeMm: {
    key: 'rearBumpstopRangeMm',
    label: 'Rear Bumpstop Range',
    summary: 'Stroke window before rear bump rubbers limit squat/compression.',
    lowerEffect: 'Earlier platform support under high-speed aero load.',
    higherEffect: 'Allows deeper rear squat on throttle.',
  },
  rearBumpstopRateNPerMm: {
    key: 'rearBumpstopRateNPerMm',
    label: 'Rear Bumpstop Rate',
    summary: 'Stiffness of rear bump rubbers when compressed.',
    lowerEffect: 'More compliant rear over harsh compressions.',
    higherEffect: 'Firmer rear aero platform at 250+ km/h.',
  },
  diffPreloadNm: {
    key: 'diffPreloadNm',
    label: 'Differential Preload',
    summary: 'Static clutch pack torque resisting wheel speed difference on both entry and exit.',
    lowerEffect: 'Frees up off-throttle corner-entry rotation.',
    higherEffect: 'More braking & straight-line traction stability.',
  },
  diffPowerLock: {
    key: 'diffPowerLock',
    label: 'Diff Power Lock',
    summary: 'Torque biasing toward the loaded outside rear wheel under throttle.',
    lowerEffect: 'Less exit push / inside spin mitigation.',
    higherEffect: 'Stronger two-wheel drive forward out of slow corners.',
  },
  diffCoastLock: {
    key: 'diffCoastLock',
    label: 'Diff Coast Lock',
    summary: 'Off-throttle/braking locking resistance stabilizing rear yaw.',
    lowerEffect: 'Car pitches & rotates more freely on trailing brake.',
    higherEffect: 'Locks rear axle under heavy downshift braking.',
  },
  frontBumpSlow: {
    key: 'frontBumpSlow',
    label: 'Front Slow Bump',
    summary: 'Controls front compression speed during braking pitch & body roll.',
    lowerEffect: 'Faster nose dive & sharper initial turn-in.',
    higherEffect: 'Slows front weight transfer to reduce snap entry.',
  },
  frontReboundSlow: {
    key: 'frontReboundSlow',
    label: 'Front Slow Rebound',
    summary: 'Controls how quickly the nose lifts when releasing brake/adding throttle.',
    lowerEffect: 'Nose rises faster on throttle (more exit rotation).',
    higherEffect: 'Holds the front splitter down longer past apex.',
  },
  frontBumpFast: {
    key: 'frontBumpFast',
    label: 'Front Fast Bump',
    summary: 'Controls high-velocity impacts (kerbs, road joints) with wobble-safe damping floor.',
    lowerEffect: 'Better compliance climbing aggressive kerbs without bouncing.',
    higherEffect: 'Firmer impact control on large compressions.',
  },
  frontReboundFast: {
    key: 'frontReboundFast',
    label: 'Front Fast Rebound',
    summary: 'Controls rapid extension after dropping off kerbs or crests.',
    lowerEffect: 'Tyre regains road contact quickly after bumps.',
    higherEffect: 'Prevents chassis hop rebound bounce.',
  },
  rearBumpSlow: {
    key: 'rearBumpSlow',
    label: 'Rear Slow Bump',
    summary: 'Controls rear squat speed during throttle application.',
    lowerEffect: 'Allows quicker rear squat for forward grip.',
    higherEffect: 'Supports rear aero height and stabilizes power delivery.',
  },
  rearReboundSlow: {
    key: 'rearReboundSlow',
    label: 'Rear Slow Rebound',
    summary: 'Controls rear lift rate under braking entry.',
    lowerEffect: 'Allows weight onto front tyres quickly on brake.',
    higherEffect: 'Slows rear lift to prevent braking oversteer.',
  },
  rearBumpFast: {
    key: 'rearBumpFast',
    label: 'Rear Fast Bump',
    summary: 'Controls rear high-velocity curb & bump absorption.',
    lowerEffect: 'Soaks up exit kerbs cleanly on power.',
    higherEffect: 'Limits sharp rear compression spikes.',
  },
  rearReboundFast: {
    key: 'rearReboundFast',
    label: 'Rear Fast Rebound',
    summary: 'Controls rapid rear extension over crests (Flugplatz) and bumps.',
    lowerEffect: 'Keeps rear tyres planted dropping down from crests.',
    higherEffect: 'Prevents rear pogo after abrupt compression.',
  },
  rearWingAngleDeg: {
    key: 'rearWingAngleDeg',
    label: 'Rear Wing Angle',
    summary: 'Primary drag vs downforce control; 0–3 deg for Monza, 12–18 deg for technical tracks.',
    lowerEffect: 'Large straight-line drag reduction (+top speed), shifts balance forward.',
    higherEffect: 'High rear cornering stability and aero grip, costs straight-line speed.',
  },
  frontSplitterClicks: {
    key: 'frontSplitterClicks',
    label: 'Front Splitter',
    summary: 'Front aero trim shifting aerodynamic balance toward the front axle.',
    lowerEffect: 'Lower drag & less front aero sensitivity.',
    higherEffect: 'Stronger high-speed turn-in & front aero balance %.',
  },
  frontRideHeightMm: {
    key: 'frontRideHeightMm',
    label: 'Front Ride Height',
    summary: 'Front static ground clearance; shapes diffuser rake and stall risk.',
    lowerEffect: 'Lower nose = more rake & front downforce (stall risk below 40 mm).',
    higherEffect: 'Safer curb clearance in heavy compressions; calmer front.',
  },
  rearRideHeightMm: {
    key: 'rearRideHeightMm',
    label: 'Rear Ride Height',
    summary: 'Rear static clearance; raising rear increases rake & forward aero balance.',
    lowerEffect: 'Shifts aero balance rearward and trims drag.',
    higherEffect: 'Adds diffuser rake and forward aero bite.',
  },
  gearRatioSet: {
    key: 'gearRatioSet',
    label: 'Gear Spread / Custom Ratios',
    summary: 'Progressively spreads upper gears (Close, Standard, Overdrive) or tune individual gears directly without starving 1st-gear chicane exits.',
    lowerEffect: 'Close (+6% top gears): sharper acceleration between high-speed corners.',
    higherEffect: 'Overdrive (-9% top gear, 1st unchanged): stretches Monza/Le Mans Vmax while keeping sharp launch acceleration.',
  },
  finalDriveRatio: {
    key: 'finalDriveRatio',
    label: 'Final Drive Ratio',
    summary: 'Fine-tunes all forward gear ratios for track-specific corner & straight matching.',
    lowerEffect: 'Taller gearing raises theoretical top speed per gear.',
    higherEffect: 'Shorter gearing improves acceleration out of hairpins.',
  },
  upshiftRpm: {
    key: 'upshiftRpm',
    label: 'Auto Shift Target RPM',
    summary: 'Automatic gearbox shift point tailored to the power band.',
    lowerEffect: 'Short-shifts earlier to save fuel or tame wheelspin.',
    higherEffect: 'Holds gears closer to redline for maximum straight-line pull.',
  },
};
