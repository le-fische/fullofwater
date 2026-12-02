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
    bumpNsPerM: Math.round(critDamping * 1.15),
    reboundNsPerM: Math.round(critDamping * 1.35),
    antiRollNmPerRad: Math.round(springNPerM * 0.72),
  };
}

export function buildSpecVehicle(opts: VehicleTemplateOptions): VehicleCatalogEntry {
  const rF = opts.tireRadiusFront ?? 0.342;
  const rR = opts.tireRadiusRear ?? 0.354;
  const wF = opts.tireWidthFront ?? 0.305;
  const wR = opts.tireWidthRear ?? 0.315;
  const grip = opts.tireGrip ?? (opts.category === 'prototype' ? 1.85 : opts.class.includes('GT4') ? 1.48 : 1.76);
  const reqSpringF = opts.springFront ?? (opts.category === 'prototype' ? 145000 : 122000);
  const reqSpringR = opts.springRear ?? (opts.category === 'prototype' ? 165000 : 140000);
  const frontCornerMass = opts.weightKg * opts.frontWeightFraction * 0.5;
  const rearCornerMass = opts.weightKg * (1 - opts.frontWeightFraction) * 0.5;
  const frontSusp = stabilizeSpringAndDampers(reqSpringF, frontCornerMass);
  const rearSusp = stabilizeSpringAndDampers(reqSpringR, rearCornerMass);
  const travelM = Math.max(0.088, opts.travelM ?? 0.092);
  const idleRpm = opts.idleRpm ?? (opts.category === 'prototype' ? 2400 : 1800);
  const avgR = (rF + rR) * 0.5;
  const modelOffset: [number, number, number] = [0, Number(-(avgR + 0.04).toFixed(3)), 0];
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
        pacejkaLat: { B: 12.8, C: 1.85, D: grip, E: 0.95 },
        pacejkaLong: { B: 14.5, C: 1.65, D: grip * 0.96, E: 0.95 },
      },
      rear: {
        radiusM: rR,
        widthM: wR,
        pacejkaLat: { B: 12.8, C: 1.85, D: grip * 1.04, E: 0.95 },
        pacejkaLong: { B: 14.5, C: 1.65, D: grip * 0.98, E: 0.95 },
      },
    },
    steering: {
      maxWheelAngleDeg: opts.category === 'prototype' ? 22.0 : 32.0,
      maxRateDegPerS: 440.0,
      highSpeedLockFraction: opts.category === 'prototype' ? 0.34 : 0.42,
      speedSensitivityStartKmh: 80.0,
    },
    engine: {
      type: opts.category === 'prototype' && opts.class === 'Hypercar' ? 'hybrid' : 'ice',
      idleRpm,
      redlineRpm: opts.redlineRpm,
      limiterRpm: opts.redlineRpm + 250,
      inertiaKgM2: opts.category === 'prototype' ? 0.085 : 0.115,
      engineBrakeNm: 80,
      regenBrakeNm: opts.category === 'prototype' && opts.class === 'Hypercar' ? 240 : undefined,
      torqueCurve: buildTorqueCurve(idleRpm, opts.redlineRpm, opts.torqueNm, opts.powerPS),
    },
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
      maxTorqueNm: opts.category === 'prototype' ? 7600 : 6800,
      frontBias: 0.54,
      padFrictionCoeff: 0.49,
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
      stability: 0.38,
      counterSteer: 0.28,
      throttleRampS: 0.06,
      brakeRampS: 0.05,
    },
  };
}
