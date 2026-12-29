import type { VehicleCatalogEntry, VehicleWrapBounds } from './vehicle-registry';

export interface VehicleTemplateOptions {
  id: string;
  name: string;
  class: string;
  category: VehicleCatalogEntry['category'];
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
  idleRpm?: number;
  gearRatios: number[];
  finalDrive: number;
  dragCdA: number;
  downforceClA: number;
  aeroBalanceFront: number;
  abs: boolean;
  tractionControl: number;
  audio: VehicleCatalogEntry['audioProfile'];
  cockpitType: VehicleCatalogEntry['cockpitType'];
  cockpitEyeOffset: [number, number, number];
  tireRadiusFront?: number;
  tireRadiusRear?: number;
  tireWidthFront?: number;
  tireWidthRear?: number;
  tireGrip?: number;
  springFront?: number;
  springRear?: number;
  travelM?: number;
  modelOffset?: [number, number, number];
  ers?: VehicleCatalogEntry['ers'];
  wrapBounds?: VehicleWrapBounds;
}

export function buildTorqueCurve(
  idleRpm: number,
  redlineRpm: number,
  peakTorqueNm: number,
  powerPS: number
): [number, number][] {
  const peakPowerKw = powerPS * 0.7355;
  const redlineOmega = (redlineRpm * 2 * Math.PI) / 60;
  const redlineTorque = Math.min(peakTorqueNm * 0.94, Math.max(peakTorqueNm * 0.72, (peakPowerKw * 1000) / redlineOmega));
  const midRpm = Math.round(idleRpm + (redlineRpm - idleRpm) * 0.42);
  const peakRpm = Math.round(idleRpm + (redlineRpm - idleRpm) * 0.68);
  const highRpm = Math.round(idleRpm + (redlineRpm - idleRpm) * 0.88);
  const limiterRpm = redlineRpm + 250;
  return [
    [idleRpm, Math.round(peakTorqueNm * 0.56)],
    [midRpm, Math.round(peakTorqueNm * 0.86)],
    [peakRpm, Math.round(peakTorqueNm)],
    [highRpm, Math.round(peakTorqueNm * 0.95)],
    [redlineRpm, Math.round(redlineTorque)],
    [limiterRpm, Math.round(redlineTorque * 0.82)],
  ];
}

export function stabilizeSpringAndDampers(
  requestedSpringNPerM: number,
  cornerMassKg: number
): { springNPerM: number; bumpNsPerM: number; reboundNsPerM: number; antiRollNmPerRad: number } {
  // Cap natural frequency omega_n <= 21.5 rad/s (omega_n^2 <= 462) to eliminate 240 Hz pogo oscillation
  const maxSafeSpring = Math.round(462 * cornerMassKg);
  const springNPerM = Math.max(12000, Math.min(requestedSpringNPerM, maxSafeSpring));
  const critDamping = 2 * Math.sqrt(springNPerM * cornerMassKg);
  return {
    springNPerM,
    bumpNsPerM: Math.round(critDamping * 1.05),
    reboundNsPerM: Math.round(critDamping * 1.22),
    antiRollNmPerRad: Math.round(springNPerM * 0.72),
  };
}

export function buildSpecVehicle(opts: VehicleTemplateOptions): VehicleCatalogEntry {
  const rF = opts.tireRadiusFront ?? 0.342;
  const rR = opts.tireRadiusRear ?? 0.354;
  const wF = opts.tireWidthFront ?? 0.305;
  const wR = opts.tireWidthRear ?? 0.315;
  const isProto = opts.category === 'prototype';
  const isGt4 = opts.class.includes('GT4');
  const grip = opts.tireGrip ?? (isProto ? 1.72 : isGt4 ? 1.50 : 1.78);
  const rearLatGrip = isProto ? grip * 1.08 : isGt4 ? 1.56 : grip * 1.04;
  const frontLongGrip = isProto ? grip * 1.02 : isGt4 ? 1.45 : grip * 0.96;
  const rearLongGrip = isProto ? grip * 1.08 : isGt4 ? 1.45 : grip * 0.98;
  const latB = isProto ? 14.0 : 12.5;
  const latC = isProto ? 1.88 : 1.85;
  const longB = isProto ? 15.0 : 14.5;
  const longC = isProto ? 1.68 : 1.65;
  const reqSpringF = opts.springFront ?? (isProto ? 145000 : 122000);
  const reqSpringR = opts.springRear ?? (isProto ? 165000 : 140000);
  const frontCornerMass = opts.weightKg * opts.frontWeightFraction * 0.5;
  const rearCornerMass = opts.weightKg * (1 - opts.frontWeightFraction) * 0.5;
  const frontSusp = stabilizeSpringAndDampers(reqSpringF, frontCornerMass);
  const rearSusp = stabilizeSpringAndDampers(reqSpringR, rearCornerMass);
  const travelM = Math.max(0.088, opts.travelM ?? 0.092);
  const idleRpm = opts.idleRpm ?? (isProto ? 2400 : 1800);
  const avgR = (rF + rR) * 0.5;
  const modelOffset: [number, number, number] = opts.modelOffset ?? [0, Number(-(avgR + 0.04).toFixed(3)), 0];
  const inertiaScale = opts.weightKg / 1242;

  return {
    id: opts.id,
    name: opts.name,
    class: opts.class,
    category: opts.category,
    trim: 'race',
    year: opts.year,
    description: opts.description,
    modelPath: `/assets/cars/${opts.id}/model.glb`,
    modelOffset,
    wrapBounds: opts.wrapBounds ?? {
      zMin: -2.4,
      zMax: 2.4,
      yMin: 0.12,
      yMax: 1.22,
      xMin: -0.98,
      xMax: 0.98,
      frontBumperZ: 1.75,
      frontBumperYMax: 0.70,
    },
    cockpitType: opts.cockpitType,
    cockpitEyeOffset: opts.cockpitEyeOffset,
    audioProfile: opts.audio,
    specs: {
      engine: opts.engineLabel,
      powerPS: opts.powerPS,
      torqueNm: opts.torqueNm,
      weightKg: opts.weightKg,
      topSpeedKmh: opts.topSpeedKmh,
    },
    chassis: {
      massKg: opts.weightKg,
      cgHeightM: opts.category === 'prototype' ? 0.34 : 0.41,
      frontWeightFraction: opts.frontWeightFraction,
      wheelbaseM: opts.wheelbaseM,
      trackFrontM: opts.trackFrontM,
      trackRearM: opts.trackRearM,
      inertiaTensor: [
        Math.round(1650 * inertiaScale),
        Math.round(420 * inertiaScale),
        Math.round(1850 * inertiaScale),
      ],
    },
    suspension: {
      front: {
        springNPerM: frontSusp.springNPerM,
        bumpNsPerM: frontSusp.bumpNsPerM,
        reboundNsPerM: frontSusp.reboundNsPerM,
        travelM,
        antiRollNmPerRad: frontSusp.antiRollNmPerRad,
      },
      rear: {
        springNPerM: rearSusp.springNPerM,
        bumpNsPerM: rearSusp.bumpNsPerM,
        reboundNsPerM: rearSusp.reboundNsPerM,
        travelM,
        antiRollNmPerRad: rearSusp.antiRollNmPerRad,
      },
    },
    tires: {
      compound: 'slick_medium',
      front: {
        radiusM: rF,
        widthM: wF,
        pacejkaLat: { B: latB, C: latC, D: grip, E: 0.95 },
        pacejkaLong: { B: longB, C: longC, D: frontLongGrip, E: 0.95 },
      },
      rear: {
        radiusM: rR,
        widthM: wR,
        pacejkaLat: { B: latB, C: latC, D: rearLatGrip, E: 0.95 },
        pacejkaLong: { B: longB, C: longC, D: rearLongGrip, E: 0.95 },
      },
    },
    steering: {
      maxWheelAngleDeg: isProto ? 20.5 : isGt4 ? 34.0 : 32.0,
      maxRateDegPerS: isGt4 ? 480.0 : 440.0,
      highSpeedLockFraction: isProto ? 0.36 : 0.42,
      speedSensitivityStartKmh: isProto ? 35.0 : isGt4 ? 85.0 : 80.0,
    },
    engine: {
      type: opts.category === 'prototype' && (opts.class === 'Hypercar' || opts.class === 'GTP' || Boolean(opts.ers)) ? 'hybrid' : 'ice',
      idleRpm,
      redlineRpm: opts.redlineRpm,
      limiterRpm: opts.redlineRpm + 250,
      inertiaKgM2: opts.category === 'prototype' ? 0.085 : 0.115,
      engineBrakeNm: 80,
      regenBrakeNm: opts.ers ? 0 : opts.category === 'prototype' && opts.class === 'Hypercar' ? 240 : undefined,
      torqueCurve: buildTorqueCurve(idleRpm, opts.redlineRpm, opts.torqueNm, opts.powerPS),
    },
    ...(opts.ers ? { ers: opts.ers } : {}),
    transmission: {
      type: 'sequential',
      auto: true,
      ratios: opts.gearRatios,
      reverse: -3.20,
      finalDrive: opts.finalDrive,
      shiftTimeS: 0.042,
      upshiftRpm: Math.round(opts.redlineRpm * 0.97),
      downshiftRpm: Math.round(opts.redlineRpm * 0.68),
    },
    brakes: {
      maxTorqueNm: isProto ? 7400 : 6800,
      frontBias: isProto ? 0.585 : isGt4 ? (opts.frontWeightFraction >= 0.49 ? 0.55 : 0.52) : 0.54,
      padFrictionCoeff: isProto ? 0.54 : 0.49,
      initialTempC: 190,
    },
    aero: {
      dragCdA: opts.dragCdA,
      downforceClA: opts.downforceClA,
      aeroBalanceFront: opts.aeroBalanceFront,
    },
    assists: {
      tractionControl: opts.tractionControl,
      abs: opts.abs,
      stability: isProto ? 0.44 : isGt4 ? 0.45 : 0.38,
      counterSteer: isProto || isGt4 ? 0.30 : 0.28,
      throttleRampS: isProto ? 0.10 : 0.06,
      brakeRampS: isProto ? 0.08 : 0.05,
    },
  };
}
