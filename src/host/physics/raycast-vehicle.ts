import { RaceCarState } from '../gameplay/race-control';
import { compoundFactors, fuelFlow, tyreWear, wearGrip } from './race-consumables';
import RAPIER from '@dimforge/rapier3d-compat';
import { CarProfile, CarSetup, SteeringInputMode, VehicleTelemetry } from '../../common/types';
import { createDefaultCarSetup, getDefaultRideHeightsForClass, sanitizeCarSetup } from '../../common/car-setup';
import { clamp, degToRad, lerp } from '../../common/math';
import { PacejkaTireModel } from './tire-model';
import { Drivetrain } from './drivetrain';
import { Aerodynamics } from './aero';
import { DrivingAssists } from './assists';
import { getSurfaceProperties, SurfaceType } from './materials';
import { BrakeSystem } from './brakes';
import { TrackDryingLine } from './drying-line';
import { SlipstreamState, ZERO_SLIPSTREAM } from './multiplayer-physics';
import { Rb22F1Systems, type ErsMode } from '../../vehicles/redbull-rb22/rb22-f1-systems';
import { P963HybridSystems } from '../../vehicles/porsche-963/p963-hybrid-systems';

export const FUEL_DENSITY_KG_PER_LITER = 0.75; // 0.75 kg/L motorsport E20/racing fuel

export interface WheelState {
  hardpoint: [number, number, number]; // chassis-relative [x, y, z]
  isSteered: boolean;
  isDriven: boolean;
  radius: number;
  width: number;
  steerAngleRad: number;
  angularVelocity: number; // rad/s
  suspensionCompression: number; // m
  prevCompression: number;
  prevRawCompression: number;
  renderPrevCompression: number;
  suspVel: number; // m/s (2nd-order pneumatic low-pass filtered damper velocity)
  normalForce: number; // N
  slipRatio: number;
  slipAngleRad: number;
  contactPointWorld: [number, number, number];
  isInContact: boolean;
  rotationalInertia: number; // kg m^2
  // Phase 3: Tyre degradation & thermal state
  slipEnergyJ: number; // Accumulated frictional slip work (Joules)
  tireWear: number; // 0.0 (fresh 100% grip) to 1.0 (worn out)
  tireTempC: number; // Carcass temperature (°C)
  lastSurface?: SurfaceType;
}

export class RaycastVehicle {
  readonly condition=new RaceCarState();
  public chassisBody: RAPIER.RigidBody;
  public chassisCollider: RAPIER.Collider;
  public profile: CarProfile;
  public setup: CarSetup;
  public drivetrain: Drivetrain;
  public aero: Aerodynamics;
  public assists: DrivingAssists;
  public brakes: BrakeSystem;
  private f1Systems?: Rb22F1Systems;
  private lmdhHybrid?: P963HybridSystems;

  public wheels: WheelState[];

  // Phase 3 & 5: Consumables, Fuel Mass & Pit Auto-Stop
  public fuelLiters = 60.0;
  private lapBurnL=0;
  public litresPerLap=0;
  public beginFuelLap() { this.lapBurnL=0; }
  private readonly wearCategory: string;
  public fuelCapacityLiters = 110.0;
  public consumablesEnabled = false; // Enabled dynamically in Phase 5 simulation
  public wearRateMultiplier = 0.0;
  public fuelBurnMultiplier = 0.0;
  private lastBrakeInput = 0;
  private pitLimiterActive = false;
  private pitLimiterKmh = 60;

  // Phase 3: Weather & 2D Drying Line link
  public dryingLine?: TrackDryingLine;
  public currentTrackDistanceM = 0;
  public currentLateralOffsetM = 0;
  private isHydroplaningNow = false;
  private currentSurfaceWetness = 0;
  private slipstreamState: SlipstreamState = ZERO_SLIPSTREAM;

  private world: RAPIER.World;
  private sweepShapes: RAPIER.Collider[] = [];

  // High-speed Rapier CCD against the full circuit can exceed the 240 Hz
  // step budget. Sweep both chassis boxes first and run hard CCD whenever
  // either sweep approaches geometry. Keep speculative contacts throughout.
  public enableCircuitSweeps(): void {
    const body = this.chassisBody;
    this.sweepShapes = Array.from({length:body.numColliders()}, (_,i) => body.collider(i));
    body.setSoftCcdPrediction(.45);
  }

  private prepareCircuitSweep(dt: number, velocity: RAPIER.Vector, angular: RAPIER.Vector) {
    const body = this.chassisBody;
    const rotationMargin = 3 * dt * Math.hypot(angular.x,angular.y,angular.z);
    let hard = rotationMargin > .10 || Math.abs(velocity.y) > 18;
    for (const collider of this.sweepShapes) {
      if (hard) break;
      hard = !!this.world.castShape(collider.translation(),collider.rotation(),velocity,
        collider.shape, .025 + rotationMargin, dt, true, undefined, undefined, undefined, body);
    }
    if (hard !== body.isCcdEnabled()) body.enableCcd(hard);
  }
  public rapier: typeof RAPIER;
  private surfaceResolver?: (worldX: number, worldZ: number) => SurfaceType;
  private wheelTravelDist: [number, number, number, number] = [0, 0, 0, 0];

  // Telemetry caches
  private currentSpeedKmh = 0;
  private currentForwardSpeedMs = 0;
  private lateralG = 0;
  private longitudinalG = 0;
  private prevForwardSpeedMs = 0;
  private prevLatVel = 0;
  private frontZ = 1.43;
  private rearZ = -1.08;
  private baseFrontHeightMm = 60;
  private baseRearHeightMm = 72;
  private lastAeroBalanceFrontPct = 44.0;

  // Scratch vectors for zero allocation in 240Hz tick
  private scratchRay = new RAPIER.Ray(new RAPIER.Vector3(0, 0, 0), new RAPIER.Vector3(0, -1, 0));

  private lastDrivetrainInfo = {
    wheelTorqueNm: 0,
    rpm: 2000,
    rpmRatio: 0,
    gear: 0,
    isShifting: false,
    isDownshiftBlip: false,
    shiftLight: false,
    isManual: false,
    clutchInput: 0,
  };

  constructor(
    world: RAPIER.World,
    rapier: typeof RAPIER,
    profile: CarProfile,
    spawnPos = { x: 0, y: 0.8, z: 0 },
    spawnYaw = 0,
    spawnNormal?: { x: number; y: number; z: number }
  ) {
    this.world = world;
    this.rapier = rapier;
    this.profile = JSON.parse(JSON.stringify(profile)) as CarProfile;
    const baseHeights = getDefaultRideHeightsForClass(profile.class);
    this.baseFrontHeightMm = baseHeights.frontMm;
    this.baseRearHeightMm = baseHeights.rearMm;
    this.setup = createDefaultCarSetup(this.profile);
    this.wearCategory = this.profile.class==='Formula 1' ? 'f1' :
      ['Hypercar','GTP','LMP2','LMP3'].includes(this.profile.class) ? 'prototype' : 'gt';
    this.fuelLiters = this.setup.fuelLoadL;

    this.drivetrain = new Drivetrain(this.profile);
    this.aero = new Aerodynamics(this.profile);
    this.assists = new DrivingAssists(this.profile);
    this.brakes = new BrakeSystem(this.profile.brakes);
    if (this.profile.activeAero) {
      this.f1Systems = new Rb22F1Systems(this.profile);
    } else if (this.profile.ers) {
      this.lmdhHybrid = new P963HybridSystems(this.profile);
    }
    this.lastAeroBalanceFrontPct = Number((this.profile.aero.aeroBalanceFront * 100).toFixed(1));

    // 1. Create chassis rigid body with Continuous Collision Detection (CCD) enabled
    // Eliminates high-speed boundary tunneling & noclipping during 300+ km/h barrier impacts
    const spawnQuat = this.computeChassisSpawnQuat(spawnYaw, spawnNormal);
    const bodyDesc = rapier.RigidBodyDesc.dynamic()
      .setTranslation(spawnPos.x, spawnPos.y, spawnPos.z)
      .setRotation(spawnQuat)
      .setCanSleep(false)
      .setLinearDamping(0.001) // Minimal numerical damping: authentic aerodynamic drag (Cd*A) governs equilibrium top speed
      .setAngularDamping(0.85) // Realistic motorsport pitch/roll response without frozen hovercraft feel
      .setCcdEnabled(true);

    this.chassisBody = world.createRigidBody(bodyDesc);
    this.chassisBody.enableCcd(true);

    // Set mass & inertia tensor from spec
    // Note: Rapier coordinate axes are X (right), Y (up), Z (forward)
    // inertiaTensor is [pitch(X), roll(Z), yaw(Y)] in automotive spec
    const { massKg, inertiaTensor, wheelbaseM, trackFrontM, trackRearM, frontWeightFraction } = profile.chassis;
    const pitchInertia = inertiaTensor[0]; // ~1650 around pitch axis X
    const yawInertia = inertiaTensor[2];   // ~1850 around yaw axis Y (vertical)
    const rollInertia = inertiaTensor[1];  // ~420 around roll axis Z (forward)

    this.chassisBody.setAdditionalMassProperties(
      massKg,
      new rapier.Vector3(0, 0, 0),
      new rapier.Vector3(pitchInertia, yawInertia, rollInertia),
      new rapier.Quaternion(0, 0, 0, 1),
      true
    );

    const isBaseline992 = profile.id === 'porsche_911_rsr_19_992';
    const upperHalfW = isBaseline992 ? 0.82 : Math.min(0.85, Math.max(0.45, Math.max(trackFrontM, trackRearM) * 0.45));
    const upperHalfL = isBaseline992 ? 1.98 : Math.min(2.35, Math.max(1.05, wheelbaseM * 0.68));
    const lowerHalfW = isBaseline992 ? 0.85 : Math.min(0.88, Math.max(0.48, Math.max(trackFrontM, trackRearM) * 0.48));
    const lowerHalfL = isBaseline992 ? 2.05 : Math.min(2.45, Math.max(1.12, wheelbaseM * 0.72));

    // Box collider approximating upper cabin/chassis dimensions for barrier and obstacle collisions.
    const colliderDesc = rapier.ColliderDesc.cuboid(upperHalfW, 0.22, upperHalfL)
      .setTranslation(0, 0.72, 0)
      .setFriction(0.1)
      .setRestitution(0.0);

    this.chassisCollider = world.createCollider(colliderDesc, this.chassisBody);

    // Full-perimeter lower chassis/bumper collider (raises bottom clearance for small-wheel vehicles):
    // Prevents vehicle nose, splitter, and side sills from wedging under barriers
    // or noclipping into terrain during high-speed 300+ km/h crashes.
    const minTireRadius = Math.min(profile.tires.front.radiusM, profile.tires.rear.radiusM);
    const lowerHalfY = isBaseline992 ? 0.18 : 0.15;
    const lowerCenterY = isBaseline992 ? 0.35 : Math.max(0.32, 0.35 + Math.max(0, 0.34 - minTireRadius) * 0.25);
    const lowerColliderDesc = rapier.ColliderDesc.cuboid(lowerHalfW, lowerHalfY, lowerHalfL)
      .setTranslation(0, lowerCenterY, 0)
      .setFriction(0.1)
      .setRestitution(0.0);
    world.createCollider(lowerColliderDesc, this.chassisBody);

    // 2. Setup 4 wheels hardpoints
    const frontZ = (1.0 - frontWeightFraction) * wheelbaseM; // ~ +1.43m
    const rearZ = -frontWeightFraction * wheelbaseM;          // ~ -1.08m
    this.frontZ = frontZ;
    this.rearZ = rearZ;
    const frontHalfTrack = trackFrontM / 2;                   // ~ 0.852m
    const rearHalfTrack = trackRearM / 2;                     // ~ 0.835m

    const frontTireRadius = profile.tires.front.radiusM;
    const rearTireRadius = profile.tires.rear.radiusM;

    // Wheel rotational inertia Iw = 0.5 * m * r^2 (~14kg per wheel/tire assembly)
    const frontInertia = 0.5 * 14.0 * frontTireRadius * frontTireRadius;
    const rearInertia = 0.5 * 16.0 * rearTireRadius * rearTireRadius;

    this.wheels = [
      // FL (0)
      {
        hardpoint: [-frontHalfTrack, 0.05, frontZ],
        isSteered: true,
        isDriven: false,
        radius: frontTireRadius,
        width: profile.tires.front.widthM,
        steerAngleRad: 0,
        angularVelocity: 0,
        suspensionCompression: 0,
        prevCompression: 0,
        prevRawCompression: 0,
        renderPrevCompression: 0,
        suspVel: 0,
        normalForce: (massKg * 9.81 * frontWeightFraction) / 2,
        slipRatio: 0,
        slipAngleRad: 0,
        contactPointWorld: [0, 0, 0],
        isInContact: false,
        rotationalInertia: frontInertia,
        slipEnergyJ: 0,
        tireWear: 0,
        tireTempC: 75,
      },
      // FR (1)
      {
        hardpoint: [frontHalfTrack, 0.05, frontZ],
        isSteered: true,
        isDriven: false,
        radius: frontTireRadius,
        width: profile.tires.front.widthM,
        steerAngleRad: 0,
        angularVelocity: 0,
        suspensionCompression: 0,
        prevCompression: 0,
        prevRawCompression: 0,
        renderPrevCompression: 0,
        suspVel: 0,
        normalForce: (massKg * 9.81 * frontWeightFraction) / 2,
        slipRatio: 0,
        slipAngleRad: 0,
        contactPointWorld: [0, 0, 0],
        isInContact: false,
        rotationalInertia: frontInertia,
        slipEnergyJ: 0,
        tireWear: 0,
        tireTempC: 75,
      },
      // RL (2)
      {
        hardpoint: [-rearHalfTrack, 0.05, rearZ],
        isSteered: false,
        isDriven: true,
        radius: rearTireRadius,
        width: profile.tires.rear.widthM,
        steerAngleRad: 0,
        angularVelocity: 0,
        suspensionCompression: 0,
        prevCompression: 0,
        prevRawCompression: 0,
        renderPrevCompression: 0,
        suspVel: 0,
        normalForce: (massKg * 9.81 * (1 - frontWeightFraction)) / 2,
        slipRatio: 0,
        slipAngleRad: 0,
        contactPointWorld: [0, 0, 0],
        isInContact: false,
        rotationalInertia: rearInertia,
        slipEnergyJ: 0,
        tireWear: 0,
        tireTempC: 75,
      },
      // RR (3)
      {
        hardpoint: [rearHalfTrack, 0.05, rearZ],
        isSteered: false,
        isDriven: true,
        radius: rearTireRadius,
        width: profile.tires.rear.widthM,
        steerAngleRad: 0,
        angularVelocity: 0,
        suspensionCompression: 0,
        prevCompression: 0,
        prevRawCompression: 0,
        renderPrevCompression: 0,
        suspVel: 0,
        normalForce: (massKg * 9.81 * (1 - frontWeightFraction)) / 2,
        slipRatio: 0,
        slipAngleRad: 0,
        contactPointWorld: [0, 0, 0],
        isInContact: false,
        rotationalInertia: rearInertia,
        slipEnergyJ: 0,
        tireWear: 0,
        tireTempC: 75,
      },
    ];

    this.updateDynamicMassAndBalance();
    this.applySetup(this.setup);
  }

  /**
   * Computes total vehicle mass (dry chassis + 0.75 kg/L fuel) and updates
   * Rapier RigidBody mass and longitudinal Center of Mass shift.
   */
  public updateDynamicMassAndBalance(): void {
    const dryMassKg = this.profile.chassis.massKg;
    const fuelMassKg = Math.max(0, this.fuelLiters) * FUEL_DENSITY_KG_PER_LITER;
    const totalMassKg = dryMassKg + fuelMassKg;

    // Front fuel tank sits at Z = +0.95m forward of dry CG.
    // Shifting fuel load shifts longitudinal center of mass and front/rear weight balance.
    const tankZ = 0.95;
    const comZShift = (fuelMassKg * tankZ) / totalMassKg;

    const { inertiaTensor } = this.profile.chassis;
    const massScale = totalMassKg / dryMassKg;
    const pitchInertia = inertiaTensor[0] * massScale;
    const yawInertia = inertiaTensor[2] * massScale;
    const rollInertia = inertiaTensor[1] * massScale;

    this.chassisBody.setAdditionalMassProperties(
      totalMassKg,
      new this.rapier.Vector3(0, 0, comZShift),
      new this.rapier.Vector3(pitchInertia, yawInertia, rollInertia),
      new this.rapier.Quaternion(0, 0, 0, 1),
      true
    );
  }

  public getFuelMassKg(): number {
    return Math.max(0, this.fuelLiters) * FUEL_DENSITY_KG_PER_LITER;
  }

  public getTotalMassKg(): number {
    return this.profile.chassis.massKg + this.getFuelMassKg();
  }

  public getSetup(): CarSetup {
    return { ...this.setup };
  }

  public setSlipstreamState(state: SlipstreamState): void {
    this.slipstreamState = state;
  }

  public getSlipstreamState(): SlipstreamState {
    return this.slipstreamState;
  }

  /**
   * Applies tunable CarSetup parameters from the Pit Lane / Garage UI or Controller.
   */
  public applySetup(partialSetup: Partial<CarSetup>): CarSetup {
    this.setup = sanitizeCarSetup({ ...this.setup, ...partialSetup }, this.profile);

    this.aero.setRearWingAngleDeg(this.setup.rearWingAngleDeg);
    this.aero.setFrontSplitterClicks(this.setup.frontSplitterClicks);
    this.aero.setBrakeDuctDragClicks(this.setup.brakeDuctFront + this.setup.brakeDuctRear);

    this.brakes.setFrontBias(this.setup.frontBrakeBias);
    this.brakes.setMaxTorqueNm(this.setup.maxBrakeTorqueNm);
    this.brakes.setPadCompound(this.setup.brakePadCompound);
    this.brakes.setBrakeDucts(this.setup.brakeDuctFront, this.setup.brakeDuctRear);

    this.drivetrain.setFinalDriveRatio(this.setup.finalDriveRatio);
    this.drivetrain.setGearRatioSet(this.setup.gearRatioSet);
    this.drivetrain.setCustomGearRatios(this.setup.customGearRatios);
    this.drivetrain.setUpshiftRpm(this.setup.upshiftRpm);
    this.drivetrain.setEcuMap(this.setup.ecuMap);

    this.profile.suspension.front.springNPerM = this.setup.frontSpringNPerM;
    this.profile.suspension.rear.springNPerM = this.setup.rearSpringNPerM;
    this.profile.suspension.front.antiRollNmPerRad = this.setup.frontAntiRollNmPerRad;
    this.profile.suspension.rear.antiRollNmPerRad = this.setup.rearAntiRollNmPerRad;

    this.assists.setTcLevel(this.setup.tcLevel);
    this.assists.setTcCutLevel(this.setup.tcCutLevel);
    this.assists.setAbsLevel(this.setup.absLevel);
    if (partialSetup.absEnabled !== undefined && partialSetup.absLevel === undefined) {
      this.assists.setAbsEnabled(this.setup.absEnabled);
    }
    this.assists.setEspGain(this.setup.espGain);
    this.assists.setCounterSteerGain(this.setup.counterSteerGain);
    this.assists.setHighSpeedLockFraction(this.setup.highSpeedLockFraction);
    this.assists.setSteeringRatio(this.setup.steeringRatio);

    if (partialSetup.fuelLoadL !== undefined) {
      this.fuelLiters = clamp(this.setup.fuelLoadL, 0, this.fuelCapacityLiters);
      this.updateDynamicMassAndBalance();
    }

    return { ...this.setup };
  }

  public getWheelHotPressurePsi(wheelIndex: number): number {
    const w = this.wheels[wheelIndex];
    const isFront = wheelIndex < 2;
    const coldBar = isFront ? this.setup.tirePressureBarFront : this.setup.tirePressureBarRear;
    const hotBar = coldBar * ((w.tireTempC + 273.15) / 298.15);
    return Number((hotBar * 14.5038).toFixed(1));
  }

  /**
   * Registers a per-wheel XZ surface lookup callback for streamed tracks whose Rapier trimeshes
   * combine asphalt, kerbs, grass, and gravel into single chunks.
   */
  public setSurfaceResolver(resolver?: (worldX: number, worldZ: number) => SurfaceType): void {
    this.surfaceResolver = resolver;
  }

  public getWheelSurface(wheelIndex: number): SurfaceType {
    return this.wheels[wheelIndex]?.lastSurface ?? 'asphalt';
  }

  /**
   * Phase 5: Configures dynamic consumables simulation (tyre degradation & fuel mass depletion).
   */
  public setConsumablesEnabled(enabled: boolean, wearMultiplier = 1.0, fuelBurnMultiplier = 1.0): void {
    this.consumablesEnabled = enabled;
    this.wearRateMultiplier = enabled ? wearMultiplier : 0.0;
    this.fuelBurnMultiplier = enabled ? fuelBurnMultiplier : 0.0;
  }

  public setPitLimiter(active: boolean, limitKmh = 60): void {
    this.pitLimiterActive = active;
    this.pitLimiterKmh = clamp(limitKmh, 30, 120);
  }

  public isPitLimiterActive(): boolean {
    return this.pitLimiterActive;
  }

  public setTireCompound(compound: CarSetup['tireCompound']): void {
    this.setup.tireCompound = compound;
  }

  /**
   * Pit stop service: fits fresh tires (0% wear), resets brake temps, and refuels to target load.
   */
  public serviceCar(freshTires = true, targetFuelLiters?: number, coolBrakes = true): void {
    this.condition.service(freshTires,coolBrakes);
    if (freshTires) {
      for (const w of this.wheels) {
        w.slipEnergyJ = 0;
        w.tireWear = 0;
        w.tireTempC = 80;
      }
    }
    if (targetFuelLiters !== undefined) {
      this.fuelLiters = clamp(targetFuelLiters, this.fuelLiters, this.fuelCapacityLiters);
    }
    if (coolBrakes) this.brakes.reset(120);
    this.updateDynamicMassAndBalance();
  }

  /**
   * Returns compound grip & wear rate characteristics.
   */
  public getCompoundCharacteristics(): { gripScale: number; wearRateScale: number } {
    return compoundFactors(this.setup.tireCompound,!!this.dryingLine);
  }

  /**
   * Returns effective Pacejka peak friction multiplier D for a wheel after accounting
   * for compound selection and accumulated slip-energy wear.
   */
  public getEffectiveWheelGripMultiplier(wheelIndex: number): number {
    const w = this.wheels[wheelIndex];
    const { gripScale } = this.getCompoundCharacteristics();
    const wearPenalty = wearGrip(w.tireWear);
    // Hot pressure optimal window (~26.5 PSI dry slick, ~27.8 PSI inter, ~29.2 PSI wet)
    const hotPsi = this.getWheelHotPressurePsi(wheelIndex);
    const optimalPsi =
      this.setup.tireCompound === 'wet'
        ? 29.2
        : this.setup.tireCompound === 'intermediate'
          ? 27.8
          : 26.5;
    const psiDelta = hotPsi - optimalPsi;
    const pressurePenalty = clamp(1.0 - 0.0045 * psiDelta * psiDelta, 0.90, 1.0);
    return gripScale * wearPenalty * pressurePenalty * (1-.32*this.condition.suspension) *
      (this.condition.puncture===wheelIndex ? .25 : 1);
  }

  /**
   * Fixed-timestep physics update at 240 Hz (supports optional handbrake for catchable oversteer).
   */
  step(
    dt: number,
    rawSteerInput: number,
    rawThrottleInput: number,
    rawBrakeInput: number,
    handbrake = false,
    steeringInputMode: SteeringInputMode = 'keyboard',
    clutchInput = 0
  ): void {
    // Reset forces & torques from previous tick before applying new tick forces
    this.chassisBody.resetForces(true);
    this.chassisBody.resetTorques(true);
    this.isHydroplaningNow = false;
    for (const w of this.wheels) {
      w.renderPrevCompression = w.suspensionCompression;
    }

    const chassisPos = this.chassisBody.translation();
    const chassisRot = this.chassisBody.rotation();
    const chassisLinvel = this.chassisBody.linvel();
    const chassisAngvel = this.chassisBody.angvel();
    if (this.sweepShapes.length) this.prepareCircuitSweep(dt, chassisLinvel, chassisAngvel);

    // Compute chassis orientation vectors in world coordinates
    // Quaternion to forward (+Z), up (+Y), right (+X)
    const qx = chassisRot.x, qy = chassisRot.y, qz = chassisRot.z, qw = chassisRot.w;

    // Forward vector (+Z in chassis space)
    const fwdX = 2 * (qx * qz + qw * qy);
    const fwdY = 2 * (qy * qz - qw * qx);
    const fwdZ = 1 - 2 * (qx * qx + qy * qy);

    // Up vector (+Y in chassis space)
    const upX = 2 * (qx * qy - qw * qz);
    const upY = 1 - 2 * (qx * qx + qz * qz);
    const upZ = 2 * (qy * qz + qw * qx);

    // Right vector (+X in chassis space)
    const rightX = 1 - 2 * (qy * qy + qz * qz);
    const rightY = 2 * (qx * qy + qw * qz);
    const rightZ = 2 * (qx * qz - qw * qy);

    // Speed metrics
    this.currentForwardSpeedMs = chassisLinvel.x * fwdX + chassisLinvel.y * fwdY + chassisLinvel.z * fwdZ;
    this.currentSpeedKmh = this.currentForwardSpeedMs * 3.6;

    // Accelerations (G) with low-pass filtering and standstill silence
    const rawLongAccel = (this.currentForwardSpeedMs - this.prevForwardSpeedMs) / (dt * 9.81);
    this.prevForwardSpeedMs = this.currentForwardSpeedMs;

    const latVel = chassisLinvel.x * rightX + chassisLinvel.y * rightY + chassisLinvel.z * rightZ;
    const chassisYawRateRadPerS = chassisAngvel.x * upX + chassisAngvel.y * upY + chassisAngvel.z * upZ;
    const rawLatDeriv = clamp((latVel - this.prevLatVel) / dt, -80, 80);
    this.prevLatVel = latVel;
    // Right-turn-positive motorsport lateral G (+X is local left, so right turn has negative yawRate)
    const rawLatAccel = clamp(
      -(rawLatDeriv + this.currentForwardSpeedMs * chassisYawRateRadPerS) / 9.81,
      -12,
      12
    );

    if (Math.abs(this.currentForwardSpeedMs) < 0.25) {
      this.longitudinalG = 0;
      this.lateralG = 0;
    } else {
      this.longitudinalG = lerp(this.longitudinalG, rawLongAccel, 1 - Math.exp(-14 * dt));
      this.lateralG = lerp(this.lateralG, rawLatAccel, 1 - Math.exp(-14 * dt));
    }

    // Chassis sideslip angle beta = atan2(vy, vx)
    const forwardSpeedRef = Math.max(1.0, Math.abs(this.currentForwardSpeedMs));
    const chassisSideslipRad = Math.atan2(latVel, forwardSpeedRef);

    // 1. Process driver assists & pedal ramps with Counter-Steer Assist
    let { throttle, brake } = this.assists.processPedalRamps(dt, rawThrottleInput, rawBrakeInput);
    const outOfFuel = this.consumablesEnabled && this.fuelLiters <= 0;
    throttle *= this.condition.power;
    if (this.condition.puncture>=0) throttle*=clamp((110-this.currentSpeedKmh)/25,0,1);
    if (outOfFuel) throttle = 0;
    this.lastBrakeInput = brake;

    // Realistic Ignition-Cut Pit Speed Limiter: tapers/cuts forward throttle at the limit without
    // injecting any artificial automatic braking force (entering too fast requires real driver braking).
    if (this.pitLimiterActive && this.lastDrivetrainInfo.gear !== -1) {
      const speedKmh = this.currentForwardSpeedMs * 3.6;
      const cutStartKmh = this.pitLimiterKmh - 3.5;
      const cutFullKmh = this.pitLimiterKmh - 0.5;
      if (speedKmh >= cutFullKmh) {
        throttle = 0;
      } else if (speedKmh > cutStartKmh) {
        const ratio = (cutFullKmh - speedKmh) / (cutFullKmh - cutStartKmh);
        throttle *= Math.max(0, Math.min(1, ratio));
      }
    }

    // Front axle velocity direction in the chassis frame (same convention as the steer angle:
    // wheel forward = fwd*cos(δ) + right*sin(δ)). Front slip angle α = δ - θ_front.
    const fRx = fwdX * this.frontZ, fRy = fwdY * this.frontZ, fRz = fwdZ * this.frontZ;
    const vFrontX = chassisLinvel.x + (chassisAngvel.y * fRz - chassisAngvel.z * fRy);
    const vFrontY = chassisLinvel.y + (chassisAngvel.z * fRx - chassisAngvel.x * fRz);
    const vFrontZ = chassisLinvel.z + (chassisAngvel.x * fRy - chassisAngvel.y * fRx);
    const vFrontFwd = vFrontX * fwdX + vFrontY * fwdY + vFrontZ * fwdZ;
    const vFrontRight = vFrontX * rightX + vFrontY * rightY + vFrontZ * rightZ;
    const frontAxleVelAngleRad = vFrontFwd > 2.0 ? Math.atan2(vFrontRight, vFrontFwd) : null;

    const isF1Vehicle =
      (this.profile.class || '').toUpperCase().includes('F1') ||
      (this.profile.class || '').toUpperCase().includes('FORMULA') ||
      Boolean(this.f1Systems);
    const isF1DonutHold =
      isF1Vehicle && handbrake && this.lastDrivetrainInfo.gear !== -1 && Math.abs(this.currentSpeedKmh) < 68.0;
    const isF1DonutRevving = isF1DonutHold && throttle > 0.08;
    const isF1DonutSpinning = isF1DonutRevving && Math.abs(rawSteerInput) > 0.08;

    const rawSteerAngleRad =
      steeringInputMode === 'wheel'
        ? this.assists.processWheelSteering(rawSteerInput, this.currentSpeedKmh)
        : this.assists.processSteering(
            dt,
            rawSteerInput,
            this.currentSpeedKmh,
            chassisSideslipRad,
            frontAxleVelAngleRad
          );
    const steerAngleRad = isF1DonutSpinning
      ? -clamp(rawSteerInput, -1, 1) * degToRad(this.profile.steering.maxWheelAngleDeg)
      : rawSteerAngleRad;

    // 2. Active Stability Control (ESP): Apply yaw damping moment (disabled in F1 Donuts mode, relaxed on GT handbrake)
    const isHandbraking = !isF1Vehicle && handbrake && Math.abs(this.currentSpeedKmh) > 12.0;
    const espMult = isF1DonutRevving ? 0.0 : isHandbraking ? 0.35 : 1.0;
    const espStabilizingTorque =
      this.assists.processStabilityControl(
        this.currentForwardSpeedMs,
        steerAngleRad,
        chassisYawRateRadPerS
      ) * espMult;

    if (Math.abs(espStabilizingTorque) > 0.1) {
      this.chassisBody.addTorque(
        {
          x: upX * espStabilizingTorque,
          y: upY * espStabilizingTorque,
          z: upZ * espStabilizingTorque,
        },
        true
      );
    }

    // Dedicated yaw-axis damping (1.15 s^-1 + 0.85 body damping = 2.0 s^-1 OG yaw stability)
    // while leaving pitch & roll free at 0.85 s^-1 for tangible chassis weight transfer.
    if (!isF1DonutRevving) {
      const yawInertia = this.profile.chassis.inertiaTensor[2] || 1850;
      const yawDampCoeff = isHandbraking ? 0.35 : 1.15;
      const yawDampTorque = clamp(-yawDampCoeff * yawInertia * chassisYawRateRadPerS, -6000, 6000);
      if (Math.abs(yawDampTorque) > 0.1) {
        this.chassisBody.addTorque(
          { x: upX * yawDampTorque, y: upY * yawDampTorque, z: upZ * yawDampTorque },
          true
        );
      }
    }

    if (isF1DonutRevving) {
      const yawInertia = this.profile.chassis.inertiaTensor[2] || 1180;
      if (isF1DonutSpinning) {
        const targetDonutYawRate = -clamp(rawSteerInput, -1, 1) * (2.5 + 1.6 * throttle);
        const donutYawTorque = clamp(
          (targetDonutYawRate - chassisYawRateRadPerS) * yawInertia * 10.0,
          -14000,
          14000
        );
        this.chassisBody.addTorque(
          {
            x: upX * donutYawTorque,
            y: upY * donutYawTorque,
            z: upZ * donutYawTorque,
          },
          true
        );
      }

      // Keep car anchored tightly on its front axle pivot instead of driving straight forward
      const horizSpd = Math.hypot(chassisLinvel.x, chassisLinvel.z);
      const maxPivotDriftMs = isF1DonutSpinning ? 3.2 : 0.6;
      if (horizSpd > maxPivotDriftMs) {
        const totalMass = this.getTotalMassKg();
        const excessRatio = (horizSpd - maxPivotDriftMs) / horizSpd;
        const restoreCoeff = -totalMass * 7.5 * excessRatio;
        this.chassisBody.addForce(
          { x: chassisLinvel.x * restoreCoeff, y: 0, z: chassisLinvel.z * restoreCoeff },
          true
        );
      }
    }

    // 3. Aerodynamics: Apply front and rear downforce at axle hardpoints (with live rake + peer wake dirty air + active aero)
    const rearAvgSpeedPre = (this.wheels[2].angularVelocity + this.wheels[3].angularVelocity) / 2.0;
    const hybridInput = {
      speedKmh: this.currentSpeedKmh,
      throttle,
      brake,
      steerAngleDeg: steerAngleRad * (180 / Math.PI),
      lateralG: this.lateralG,
      gear: this.lastDrivetrainInfo.gear,
      rearWheelOmega: rearAvgSpeedPre,
    };
    const f1Out = this.f1Systems?.step(dt, hybridInput);
    const lmdhOut = this.lmdhHybrid?.step(dt, hybridInput);
    const avgFrontComp = (this.wheels[0].suspensionCompression + this.wheels[1].suspensionCompression) * 0.5;
    const avgRearComp = (this.wheels[2].suspensionCompression + this.wheels[3].suspensionCompression) * 0.5;
    const liveFrontHeightMm = Math.max(25, this.setup.frontRideHeightMm - avgFrontComp * 450);
    const liveRearHeightMm = Math.max(28, this.setup.rearRideHeightMm - avgRearComp * 450);
    const aero = this.aero.computeForces(this.currentForwardSpeedMs, false, this.slipstreamState, {
      frontHeightMm: liveFrontHeightMm,
      rearHeightMm: liveRearHeightMm,
    }, f1Out?.activeAero);
    aero.downforceFrontN*=1-.55*this.condition.front;
    aero.downforceRearN*=1-.60*this.condition.rear;
    aero.dragForceN*=this.condition.drag;
    const downforce=aero.downforceFrontN+aero.downforceRearN;
    this.lastAeroBalanceFrontPct = Math.round(1000*(downforce>1 ? aero.downforceFrontN/downforce : aero.aeroBalanceFront))/10;
    const hpFrontWorld = {
      x: chassisPos.x + fwdX * this.frontZ,
      y: chassisPos.y + fwdY * this.frontZ,
      z: chassisPos.z + fwdZ * this.frontZ,
    };
    const hpRearWorld = {
      x: chassisPos.x + fwdX * this.rearZ,
      y: chassisPos.y + fwdY * this.rearZ,
      z: chassisPos.z + fwdZ * this.rearZ,
    };
    this.chassisBody.addForceAtPoint(
      { x: -upX * aero.downforceFrontN, y: -upY * aero.downforceFrontN, z: -upZ * aero.downforceFrontN },
      hpFrontWorld,
      true
    );
    this.chassisBody.addForceAtPoint(
      { x: -upX * aero.downforceRearN, y: -upY * aero.downforceRearN, z: -upZ * aero.downforceRearN },
      hpRearWorld,
      true
    );

    // Apply drag opposing linear velocity
    const speed = Math.sqrt(chassisLinvel.x * chassisLinvel.x + chassisLinvel.y * chassisLinvel.y + chassisLinvel.z * chassisLinvel.z);
    if (speed > 0.1) {
      const dragFactor = -aero.dragForceN / speed;
      this.chassisBody.addForce(
        { x: chassisLinvel.x * dragFactor, y: chassisLinvel.y * dragFactor, z: chassisLinvel.z * dragFactor },
        true
      );
    }

    // 3. Traction control evaluation
    const rearSlipRatios: [number, number] = [this.wheels[2].slipRatio, this.wheels[3].slipRatio];
    const tcFactor = isF1DonutRevving ? 1.0 : this.assists.processTractionControl(rearSlipRatios, this.currentSpeedKmh);

    // 4. Drivetrain update
    const rearAvgSpeed = (this.wheels[2].angularVelocity + this.wheels[3].angularVelocity) / 2.0;
    const dtInfo = this.drivetrain.update(
      dt,
      throttle,
      brake,
      rearAvgSpeed,
      this.currentSpeedKmh,
      tcFactor,
      clutchInput,
      isF1DonutRevving
    );
    this.lastDrivetrainInfo = dtInfo;
    const f1MgukTorqueNm = f1Out?.mgukWheelTorqueNm ?? lmdhOut?.mgukWheelTorqueNm ?? 0;
    const hasBbwHybrid = Boolean(this.f1Systems || this.lmdhHybrid);
    const isF1BrakingHarvest = Boolean(
      hasBbwHybrid &&
      (f1Out?.isBrakingHarvest || lmdhOut?.isBrakingHarvest) &&
      dtInfo.gear !== -1 &&
      !isF1DonutRevving
    );
    // When F1 Brake-By-Wire is active under braking, MGU-K harvest torque is blended inside the rear
    // brake budget rather than stacked on top of driveTorqueOnWheel + hydraulic calipers.
    const totalDriveWheelTorqueNm = outOfFuel || isF1BrakingHarvest
      ? 0
      : dtInfo.wheelTorqueNm + f1MgukTorqueNm;

    // 5. Wheel Raycast Suspension, Brakes & Tire Dynamics
    const wheelBrakeTorques: [number, number, number, number] = [0, 0, 0, 0];
    const wheelOmegas: [number, number, number, number] = [
      this.wheels[0].angularVelocity,
      this.wheels[1].angularVelocity,
      this.wheels[2].angularVelocity,
      this.wheels[3].angularVelocity,
    ];
    const maxWheelForce = Math.max(20000, this.profile.chassis.massKg * 9.81 * 5.5);

    // Motorsport clutch/Torsen LSD torque split: preload + power lock bias drive torque toward the loaded outside rear tire
    const fzRL = this.wheels[2].isInContact ? Math.max(0, this.wheels[2].normalForce) : 0;
    const fzRR = this.wheels[3].isInContact ? Math.max(0, this.wheels[3].normalForce) : 0;
    const rearFzSum = fzRL + fzRR;
    let rlDriveShare = 0.5;
    let rrDriveShare = 0.5;
    const isPowerDriveTorque = dtInfo.gear === -1 ? totalDriveWheelTorqueNm < 0 : totalDriveWheelTorqueNm > 0;
    if (isPowerDriveTorque && rearFzSum > 1.0 && this.wheels[2].isDriven && this.wheels[3].isDriven) {
      const preloadFraction = clamp(this.setup.diffPreloadNm / 300, 0.05, 0.35);
      const lsdLock = clamp(this.setup.diffPowerLock + preloadFraction * 0.15, 0.25, 0.95);
      rlDriveShare = clamp(lerp(0.5, fzRL / rearFzSum, lsdLock), 0.15, 0.85);
      rrDriveShare = 1.0 - rlDriveShare;
    }

    // Off-throttle / braking differential coast locking torque resisting speed delta between driven rear wheels
    const rearOmegaDelta = this.wheels[2].angularVelocity - this.wheels[3].angularVelocity;
    const diffCoastResistanceNm =
      !isPowerDriveTorque
        ? clamp(rearOmegaDelta * (this.setup.diffPreloadNm * 0.25 + this.setup.diffCoastLock * 85), -650, 650)
        : clamp(rearOmegaDelta * (this.setup.diffPreloadNm * 0.12), -350, 350);

    // Precompute previous-tick axle compression deltas for real Anti-Roll Bar (ARB) forces + roll camber estimate
    const prevCompDiffFront = this.wheels[0].suspensionCompression - this.wheels[1].suspensionCompression;
    const prevCompDiffRear = this.wheels[2].suspensionCompression - this.wheels[3].suspensionCompression;
    const frontTrack = Math.max(1.2, this.profile.chassis.trackFrontM || 1.65);
    const rearTrack = Math.max(1.2, this.profile.chassis.trackRearM || 1.65);
    const maxArbForceFront = this.profile.suspension.front.springNPerM * this.profile.suspension.front.travelM * 0.75;
    const maxArbForceRear = this.profile.suspension.rear.springNPerM * this.profile.suspension.rear.travelM * 0.75;
    const arbForceFront = clamp(
      prevCompDiffFront * (this.setup.frontAntiRollNmPerRad / (frontTrack * frontTrack)),
      -maxArbForceFront,
      maxArbForceFront
    );
    const arbForceRear = clamp(
      prevCompDiffRear * (this.setup.rearAntiRollNmPerRad / (rearTrack * rearTrack)),
      -maxArbForceRear,
      maxArbForceRear
    );
    const axleRollDegFront = clamp((prevCompDiffFront / frontTrack) * (180 / Math.PI) * 1.4, -4.5, 4.5);
    const axleRollDegRear = clamp((prevCompDiffRear / rearTrack) * (180 / Math.PI) * 1.4, -4.5, 4.5);
    const totalVehicleMassKg = this.getTotalMassKg();
    const refCornerFz = (totalVehicleMassKg * 9.81) / 4;
    const cornerMassKg = totalVehicleMassKg / 4;

    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const isFront = i < 2;
      const isLeft = i % 2 === 0;
      const baseHeightMm = isFront ? this.baseFrontHeightMm : this.baseRearHeightMm;
      const setupHeightMm = isFront ? this.setup.frontRideHeightMm : this.setup.rearRideHeightMm;
      const baseRest = isFront ? 0.13 : 0.12;
      const restSuspensionLength = clamp(
        baseRest + (setupHeightMm - baseHeightMm) * 0.001 + this.setup.rideHeightOffsetM,
        baseRest - 0.035,
        baseRest + 0.045
      );
      const suspConfig = isFront ? this.profile.suspension.front : this.profile.suspension.rear;
      const maxTravel = suspConfig.travelM;
      const tireConfig = isFront ? this.profile.tires.front : this.profile.tires.rear;

      if (w.isSteered) {
        w.steerAngleRad = steerAngleRad;
      }

      // Hardpoint in world coordinates
      const hp = w.hardpoint;
      const hpWorldX = chassisPos.x + hp[0] * rightX + hp[1] * upX + hp[2] * fwdX;
      const hpWorldY = chassisPos.y + hp[0] * rightY + hp[1] * upY + hp[2] * fwdY;
      const hpWorldZ = chassisPos.z + hp[0] * rightZ + hp[1] * upZ + hp[2] * fwdZ;

      // Down vector in world coords
      const downX = -upX;
      const downY = -upY;
      const downZ = -upZ;

      // Raycast downwards
      const maxRayDist = restSuspensionLength + maxTravel + w.radius;
      this.scratchRay.origin.x = hpWorldX;
      this.scratchRay.origin.y = hpWorldY;
      this.scratchRay.origin.z = hpWorldZ;
      this.scratchRay.dir.x = downX;
      this.scratchRay.dir.y = downY;
      this.scratchRay.dir.z = downZ;

      const hit = this.world.castRayAndGetNormal(
        this.scratchRay,
        maxRayDist,
        true,
        undefined,
        undefined,
        undefined,
        this.chassisBody
      );

      if (hit && hit.timeOfImpact < maxRayDist) {
        const hitDist = hit.timeOfImpact;

        // Retrieve surface properties from Rapier collider or streamed track surface resolver
        const hitWorldX = hpWorldX + downX * hitDist;
        const hitWorldZ = hpWorldZ + downZ * hitDist;
        const hitCollider = (hit as any).collider ?? null;
        const explicitSurface = (hitCollider?.userData as any)?.surface as SurfaceType | undefined;
        const resolvedSurface =
          explicitSurface ??
          (this.surfaceResolver ? this.surfaceResolver(hitWorldX, hitWorldZ) : undefined);
        const surfaceProp = getSurfaceProperties(resolvedSurface);
        w.lastSurface = surfaceProp.type;

        // Track wheel roll distance for speed-coupled surface vibration (kerbs, grass, gravel)
        const wheelHorizontalSpeed = Math.hypot(chassisLinvel.x, chassisLinvel.z);
        this.wheelTravelDist[i] += wheelHorizontalSpeed * dt;

        // Real kerb, grass, and gravel relief excitation plus subtle aggregate tarmac grain
        // above 25 km/h so the chassis feels planted and tactile on asphalt.
        let bumpOffset = 0.0;
        if (surfaceProp.bumpAmplitudeM > 0 && wheelHorizontalSpeed > 0.5) {
          const speedFactor = clamp(wheelHorizontalSpeed / 8.0, 0, 1);
          const wavelengthM =
            surfaceProp.type === 'rumble_kerb'
              ? 0.85
              : surfaceProp.type === 'gravel'
                ? 0.55
                : 1.1;
          const phase = (this.wheelTravelDist[i] / wavelengthM) * Math.PI * 2 + i * 1.17;
          bumpOffset = surfaceProp.bumpAmplitudeM * 0.55 * speedFactor * Math.sin(phase);
        } else if (surfaceProp.type === 'asphalt' && wheelHorizontalSpeed > 7.0) {
          const speedFactor = clamp((wheelHorizontalSpeed - 7.0) / 35.0, 0, 1);
          const dist = this.wheelTravelDist[i] + i * 2.13;
          const grain =
            Math.sin(dist * 1.85) * 0.55 +
            Math.sin(dist * 4.7) * 0.30 +
            Math.sin(dist * 9.3) * 0.15;
          bumpOffset = 0.0016 * speedFactor * grain;
        }

        // Compression: deflection from rest with tactile road micro-undulations
        const currentLength = (hitDist - bumpOffset) - w.radius;
        const rawCompression = clamp(restSuspensionLength - currentLength, 0, maxTravel);

        // 2nd-order pneumatic contact patch compliance filter:
        // Smooths C0 triangle facet edge transitions at 250+ km/h so damper velocity never spikes
        const compression = w.isInContact
          ? lerp(w.suspensionCompression, rawCompression, 0.28)
          : rawCompression;
        w.suspensionCompression = compression;

        // Single-stage suspension velocity computed from raw compression delta to eliminate double phase lag
        let suspVel = 0;
        if (w.isInContact) {
          const rawVel = (rawCompression - w.prevRawCompression) / dt;
          w.suspVel = lerp(w.suspVel, clamp(rawVel, -1.5, 1.5), 0.42);
          suspVel = w.suspVel;
        } else {
          w.suspVel = 0;
        }
        w.prevRawCompression = rawCompression;
        w.prevCompression = compression;
        w.isInContact = true;

        // Smart wobble-safe 4-way dampers (slow/fast bump & rebound around 0.06 m/s knee)
        // Floored against dynamic critical damping c_crit = 2 * sqrt(k * m_corner) so extreme clicks never wobble.
        const cCrit = 2.0 * Math.sqrt(Math.max(1000, suspConfig.springNPerM) * Math.max(80, cornerMassKg));
        const slowMult =
          suspVel > 0
            ? isFront
              ? this.setup.frontBumpSlow
              : this.setup.rearBumpSlow
            : isFront
              ? this.setup.frontReboundSlow
              : this.setup.rearReboundSlow;
        const fastMult =
          suspVel > 0
            ? isFront
              ? this.setup.frontBumpFast
              : this.setup.rearBumpFast
            : isFront
              ? this.setup.frontReboundFast
              : this.setup.rearReboundFast;
        const baseDamper = suspVel > 0 ? suspConfig.bumpNsPerM : suspConfig.reboundNsPerM;
        const slowRate = Math.max(0.48 * cCrit, baseDamper * slowMult);
        const fastRate = Math.max(0.35 * cCrit, baseDamper * 0.72 * fastMult);
        const vKnee = 0.06;
        const absSuspVel = Math.abs(suspVel);
        const rawDamperForce =
          absSuspVel <= vKnee
            ? slowRate * suspVel
            : Math.sign(suspVel) * (slowRate * vKnee + fastRate * (absSuspVel - vKnee));
        const maxDamperForce = 0.72 * suspConfig.springNPerM * maxTravel + 8000;
        const damperForce = clamp(rawDamperForce, -maxDamperForce, maxDamperForce);

        // Tunable progressive bumpstops from setup range (mm) & stiffness (N/mm)
        const bumpstopRangeMm = isFront ? this.setup.frontBumpstopRangeMm : this.setup.rearBumpstopRangeMm;
        const bumpstopRateNPerMm = isFront ? this.setup.frontBumpstopRateNPerMm : this.setup.rearBumpstopRateNPerMm;
        const bumpstopRangeM = clamp(bumpstopRangeMm * 0.001, 0.005, maxTravel * 0.70);
        const bumpstopStartM = Math.max(0, maxTravel - bumpstopRangeM);
        let bumpStopForce = 0;
        if (compression > bumpstopStartM && bumpstopRangeM > 1e-4) {
          const pen = compression - bumpstopStartM;
          const u = clamp(pen / bumpstopRangeM, 0, 1);
          bumpStopForce = clamp(
            0.5 * bumpstopRateNPerMm * 1000 * bumpstopRangeM * u * u,
            0,
            suspConfig.springNPerM * maxTravel * 2.2
          );
        }

        // Real Anti-Roll Bar (ARB) vertical load transfer opposing roll
        const arbVerticalOffset = (isFront ? arbForceFront : arbForceRear) * (isLeft ? 1 : -1);

        let suspForce = suspConfig.springNPerM * compression + bumpStopForce + damperForce + arbVerticalOffset;
        // Clamp to positive normal force with high-downforce headroom
        suspForce = clamp(suspForce, 0, maxWheelForce);

        w.normalForce = suspForce;

        // Contact point in world coords
        const hitX = hpWorldX + downX * hitDist;
        const hitY = hpWorldY + downY * hitDist;
        const hitZ = hpWorldZ + downZ * hitDist;
        w.contactPointWorld = [hitX, hitY, hitZ];

        // Velocity at contact point
        // Vp = Vchassis + omega x r
        const rx = hitX - chassisPos.x;
        const ry = hitY - chassisPos.y;
        const rz = hitZ - chassisPos.z;

        const vpX = chassisLinvel.x + (chassisAngvel.y * rz - chassisAngvel.z * ry);
        const vpY = chassisLinvel.y + (chassisAngvel.z * rx - chassisAngvel.x * rz);
        const vpZ = chassisLinvel.z + (chassisAngvel.x * ry - chassisAngvel.y * rx);

        // Wheel forward & right directions in world space (accounting for steer + static toe angle)
        const toeDeg = isFront ? this.setup.frontToeDeg : this.setup.rearToeDeg;
        const toeSign = isLeft ? 1 : -1; // Left wheel +angle turns inward; right wheel -angle turns inward
        const headingRad = w.steerAngleRad + toeSign * degToRad(toeDeg);
        const cosS = Math.cos(headingRad);
        const sinS = Math.sin(headingRad);

        const wheelFwdX = fwdX * cosS + rightX * sinS;
        const wheelFwdY = fwdY * cosS + rightY * sinS;
        const wheelFwdZ = fwdZ * cosS + rightZ * sinS;

        const wheelRightX = rightX * cosS - fwdX * sinS;
        const wheelRightY = rightY * cosS - fwdY * sinS;
        const wheelRightZ = rightZ * cosS - fwdZ * sinS;

        // Contact patch velocity projections
        const vx = vpX * wheelFwdX + vpY * wheelFwdY + vpZ * wheelFwdZ;
        const vy = vpX * wheelRightX + vpY * wheelRightY + vpZ * wheelRightZ;

        // Drive & Brake Torques (including diff preload/coast lock differential resistance)
        const inReverse = dtInfo.gear === -1;
        const effectiveBrakePedal = inReverse ? throttle : brake;
        const isDrivingThrottle = inReverse ? (brake > 0.01) : (throttle > 0.01);

        let driveTorqueOnWheel = 0;
        if (w.isDriven && !(isF1BrakingHarvest && !inReverse)) {
          const share = i === 2 ? rlDriveShare : i === 3 ? rrDriveShare : 0.5;
          const lockTorque = i === 2 ? -diffCoastResistanceNm : i === 3 ? diffCoastResistanceNm : 0;
          driveTorqueOnWheel = totalDriveWheelTorqueNm * share + lockTorque;
        }

        const rawBrakeTorque = this.brakes.computeWheelBrakeTorque(i, effectiveBrakePedal);
        const handbrakeTorque = !isFront && isHandbraking ? 3600.0 : 0.0;
        const frontDonutAnchorNm =
          isFront && isF1DonutRevving
            ? 1850.0 * clamp(1.0 - Math.abs(this.currentSpeedKmh) / 40.0, 0.25, 1.0)
            : 0.0;

        let effectiveBrakeTorque = 0;
        let thermalHydraulicTorque = 0;
        if (hasBbwHybrid && !isFront && effectiveBrakePedal > 0.01 && !inReverse) {
          // Electronic Brake-By-Wire (BBW): blends rear MGU-K regen seamlessly within rear brake bias
          // budget and modulates rear slip at -0.13 to prevent rear-first lockup on trail-braking.
          const mgukSharePerWheel = f1MgukTorqueNm < 0 ? Math.min(Math.abs(f1MgukTorqueNm) * 0.5, rawBrakeTorque * 0.90) : 0;
          const bbwSlipMod = w.slipRatio < -0.13
            ? clamp(1.0 - (-0.13 - w.slipRatio) * 2.4, 0.38, 1.0)
            : 1.0;
          const modulatedTarget = rawBrakeTorque * bbwSlipMod;
          effectiveBrakeTorque = Math.max(modulatedTarget, handbrakeTorque);
          thermalHydraulicTorque = Math.max(0, effectiveBrakeTorque - mgukSharePerWheel);
        } else if (
          hasBbwHybrid &&
          isFront &&
          steeringInputMode === 'keyboard' &&
          effectiveBrakePedal > 0.01 &&
          !inReverse
        ) {
          // Keyboard Trail-Braking Assist: digital S + A/D cannot feather brake pressure,
          // so when turning (absSteer > 0.025) modulate front caliper slip (-0.14) and bleed up to
          // 34% brake pressure with steering lock to prevent front-lockup plow. In straight-line braking,
          // keep full caliper pressure down to deep-lock threshold (-0.45) for maximum stopping G.
          const absSteer = Math.abs(w.steerAngleRad);
          const isTrailTurning = absSteer > 0.025;
          if (isTrailTurning) {
            const slipMod =
              w.slipRatio < -0.12
                ? clamp(1.0 - (-0.12 - w.slipRatio) * 6.5, 0.16, 1.0)
                : 1.0;
            const steerTrailBleed = 1.0 - clamp((absSteer - 0.025) / 0.22, 0, 0.28);
            effectiveBrakeTorque = Math.max(rawBrakeTorque * slipMod * steerTrailBleed, frontDonutAnchorNm);
          } else {
            const straightAntiLockMod =
              w.slipRatio < -0.45
                ? clamp(1.0 - (-0.45 - w.slipRatio) * 2.2, 0.45, 1.0)
                : 1.0;
            effectiveBrakeTorque = Math.max(rawBrakeTorque * straightAntiLockMod, frontDonutAnchorNm);
          }
          thermalHydraulicTorque = effectiveBrakeTorque;
        } else {
          // Apply ABS assist with steer-aware trail-braking pressure modulation
          effectiveBrakeTorque = Math.max(
            this.assists.processAbs(
              w.slipRatio,
              rawBrakeTorque,
              w.isSteered,
              Math.abs(w.steerAngleRad)
            ),
            handbrakeTorque,
            frontDonutAnchorNm
          );
          thermalHydraulicTorque = effectiveBrakeTorque;
        }
        wheelBrakeTorques[i] = thermalHydraulicTorque;

        // Longitudinal wheel spin coupling:
        if (!w.isDriven && effectiveBrakePedal <= 0.01 && frontDonutAnchorNm <= 0.01) {
          // Free-rolling undriven front wheels match road velocity (zero parasitic drag)
          w.angularVelocity = vx / w.radius;
        } else if (w.isDriven && isF1DonutRevving) {
          // F1 Donuts burnout: rear tyres spin up rapidly in 1st gear
          const donutSpinTarget = 95.0 + throttle * 125.0;
          w.angularVelocity = lerp(w.angularVelocity, donutSpinTarget, 1 - Math.exp(-28 * dt));
        } else if (w.isDriven && !isHandbraking && effectiveBrakePedal <= 0.01 && isDrivingThrottle) {
          // Driven rear wheels under driving throttle maintain optimal traction slip (~8-10% slip ratio)
          const baseRoadSpin = vx / w.radius;
          const desiredDir = inReverse ? -1 : 1;
          const launchBonus = Math.abs(vx) < 10.0 ? desiredDir * 14.0 * (1.0 - Math.abs(vx) / 10.0) : 0;
          const targetDriveSpin = baseRoadSpin * 1.09 + launchBonus;
          w.angularVelocity = lerp(w.angularVelocity, targetDriveSpin, 1 - Math.exp(-32 * dt));
        }

        // Compute effective surface friction (dry surface * wet drying line / hydroplaning * tire wear & compound)
        const wheelLatOffset = this.currentLateralOffsetM + hp[0];
        let surfaceFriction = surfaceProp.frictionMultiplier;
        if (this.dryingLine) {
          const wetEval = this.dryingLine.evaluateWetGrip(
            surfaceProp.frictionMultiplier,
            this.currentTrackDistanceM + hp[2],
            wheelLatOffset,
            this.currentSpeedKmh,
            this.setup.tireCompound
          );
          surfaceFriction = wetEval.effectiveFrictionMultiplier;
          if (wetEval.isHydroplaning) {
            this.isHydroplaningNow = true;
          }
          if (i === 0) {
            this.currentSurfaceWetness = wetEval.localWaterDepth;
          }
        }

        const tireWearGripMult = this.getEffectiveWheelGripMultiplier(i);
        const handbrakeGripMult = isF1DonutSpinning
          ? isFront
            ? 0.28
            : 0.12
          : isF1DonutRevving
            ? isFront
              ? 1.0
              : 0.18
            : !isFront && isHandbraking
              ? 0.64
              : 1.0;
        const totalFrictionMultiplier = surfaceFriction * tireWearGripMult * handbrakeGripMult;

        // Dynamic camber & caster cornering bite
        const staticCamberDeg = isFront ? this.setup.frontCamberDeg : this.setup.rearCamberDeg;
        const rollAngleDeg = isFront ? axleRollDegFront : axleRollDegRear;
        const casterGainDeg = isFront
          ? (isLeft ? 1 : -1) * Math.sin(degToRad(this.setup.casterDeg)) * (w.steerAngleRad * (180 / Math.PI)) * 0.45
          : 0;
        const dynamicCamberDeg = staticCamberDeg + (isLeft ? rollAngleDeg : -rollAngleDeg) * 0.65 + casterGainDeg;
        const camberGripFactor = clamp(1.03 - 0.012 * Math.abs(dynamicCamberDeg), 0.93, 1.035);

        // Compute tire forces via Pacejka Magic Formula (non-linear load sensitivity + dynamic camber)
        const tireForces = PacejkaTireModel.computeForces(
          vx,
          vy,
          w.angularVelocity,
          w.radius,
          suspForce,
          tireConfig.pacejkaLong,
          tireConfig.pacejkaLat,
          totalFrictionMultiplier,
          false, // friction ellipse applied below, after drive/brake clamps
          refCornerFz,
          camberGripFactor
        );

        if (!w.isDriven && effectiveBrakePedal <= 0.01) {
          // Free-rolling wheel produces zero longitudinal braking drag (only rolling resistance applies)
          tireForces.fx = 0;
          tireForces.slipRatio = 0;
        } else if (w.isDriven && !isDrivingThrottle && effectiveBrakePedal <= 0.01) {
          // Drivetrain engine braking / compression drag retarding authority
          const engineBrakeForceN = (totalDriveWheelTorqueNm * 0.5) / w.radius;
          tireForces.fx = engineBrakeForceN;
        }

        // Physical Caliper Clamping Limit:
        // A vehicle's brake system cannot exert more retarding force on the road than the mechanical
        // torque clamp of its calipers (F_clamp = tau_brake / r_wheel).
        // This ensures stopping distance scales faithfully with car mass, momentum, and brake properties.
        if (effectiveBrakePedal > 0.01 || handbrakeTorque > 0.01) {
          const maxRetardingForce = effectiveBrakeTorque / w.radius;
          if (Math.abs(vx) < 1.2) {
            // Low-speed brake clamping: direct mechanical caliper retarding force opposing road motion.
            // Prevents Pacejka slip-ratio collapse from eliminating brake authority below 4 km/h.
            const roadFrictionLimit = surfaceProp.frictionMultiplier * suspForce;
            const lowSpeedBrakeN = Math.min(maxRetardingForce, roadFrictionLimit);
            tireForces.fx = -Math.sign(vx) * lowSpeedBrakeN;
          } else if (vx * tireForces.fx < 0) {
            tireForces.fx = Math.sign(tireForces.fx) * Math.min(Math.abs(tireForces.fx), maxRetardingForce);
          }
        }

        // Mechanical Axle Drive Torque Limit:
        // A driven wheel cannot exert more propulsive traction force on the road than the mechanical
        // torque delivered by the powertrain to the wheel axle (|F_propulsive| <= |tau_drive| / r_wheel).
        // This ensures vehicle acceleration in higher gears and reverse reflects actual powertrain torque.
        if (w.isDriven && isDrivingThrottle) {
          if (!inReverse && tireForces.fx > 0) {
            const maxPropulsiveForce = Math.max(0, driveTorqueOnWheel / w.radius);
            tireForces.fx = Math.min(tireForces.fx, maxPropulsiveForce);
          } else if (inReverse && tireForces.fx < 0) {
            const maxReverseForce = Math.min(0, driveTorqueOnWheel / w.radius);
            tireForces.fx = Math.max(tireForces.fx, maxReverseForce);
          }
        }

        // Combined slip with the longitudinal force the tire really transmits. The driven rear
        // wheels are held at ~9% slip under throttle, which on its own reads as ~93% of peak
        // longitudinal grip; applying the ellipse before the drive-torque clamp threw away ~27%
        // of rear lateral grip at high speed even though the engine was only using a fraction of it.
        const combinedForces = PacejkaTireModel.applyFrictionEllipse(
          tireForces.fx,
          tireForces.fy,
          suspForce,
          tireConfig.pacejkaLong,
          tireConfig.pacejkaLat,
          totalFrictionMultiplier,
          refCornerFz,
          camberGripFactor
        );
        tireForces.fx = combinedForces.fx;
        tireForces.fy = combinedForces.fy;

        // Prevent 240 Hz explicit-Euler Nyquist lateral flip-flop on high-grip slicks at standstill
        if (Math.abs(vx) < 0.5 && Math.abs(vy) < 0.5) {
          const maxStandstillLatForce = (this.getTotalMassKg() * 0.25 * Math.abs(vy) * 0.65) / dt;
          if (Math.abs(tireForces.fy) > maxStandstillLatForce) {
            tireForces.fy = Math.sign(tireForces.fy) * maxStandstillLatForce;
          }
        }

        // Phase 3.2: Slip energy wear accumulation E_slip = integral |F_tire * v_slip| dt
        if (this.consumablesEnabled && Math.abs(vx) > 0.5) {
          // The traction assist imposes 9% spin even at light loads. Weight that
          // synthetic component by delivered traction, retaining real wheelspin.
          const slip = Math.abs(w.angularVelocity * w.radius - vx);
          const assisted = w.isDriven && isDrivingThrottle && !isHandbraking &&
            !isF1DonutSpinning && effectiveBrakePedal <= .01 ? Math.min(slip,.09*Math.abs(vx)) : 0;
          const vSlipLong = slip-assisted*(1-clamp(Math.abs(tireForces.fx)/Math.max(1,suspForce),0,1));
          const vSlipLat = Math.abs(vy);
          const slipPowerWatts = Math.abs(tireForces.fx) * vSlipLong + Math.abs(tireForces.fy) * vSlipLat;
          const deltaEnergyJ = slipPowerWatts * dt;
          w.slipEnergyJ += deltaEnergyJ;

          const { wearRateScale } = this.getCompoundCharacteristics();
          const wearIncrement = tyreWear(deltaEnergyJ,Math.abs(vx)*dt,w.tireTempC,wearRateScale,
            this.setup.tireCompound==='wet' || this.setup.tireCompound==='intermediate',this.currentSurfaceWetness, this.wearCategory)
            * this.wearRateMultiplier;
          w.tireWear = clamp(w.tireWear + wearIncrement, 0.0, 1.0);

          // Update tire carcass temperature from slip power, brake radiation, and convective air cooling
          const targetAmbient = this.currentSurfaceWetness > 0.2 ? 45 : 68;
          const heatGainC = (slipPowerWatts * dt) / 2800 + this.brakes.getBrakeHeatRadiationC(i, dt);
          const coolLossC = (w.tireTempC - targetAmbient) * 0.028 * dt;
          w.tireTempC = clamp(w.tireTempC + heatGainC - coolLossC, 25, 145);
        }

        w.slipRatio = tireForces.slipRatio;
        w.slipAngleRad = tireForces.slipAngle;

        // Update wheel spin velocity (omega)
        const drivetrainInertia = w.isDriven ? 2.0 : 0.0;
        const totalInertia = w.rotationalInertia + drivetrainInertia;

        // Numerical chatter prevention: brake torque cannot reverse wheel rotation direction in a single step
        const maxStopTorque = (totalInertia * Math.abs(w.angularVelocity)) / dt;
        const clampedBrakeTorque = Math.min(effectiveBrakeTorque, maxStopTorque);
        const brakeTorqueDir = w.angularVelocity > 0 ? -clampedBrakeTorque : (w.angularVelocity < 0 ? clampedBrakeTorque : 0);
        
        // Physical tire road reaction torque (tau = -Fx * r) balancing drive torque
        const tireReactionTorque = -tireForces.fx * w.radius;
        const netTorque = driveTorqueOnWheel + brakeTorqueDir + (w.isDriven ? tireReactionTorque : 0);
        w.angularVelocity += (netTorque / totalInertia) * dt;

        // Ground rolling relaxation when coasting, braking, or free-rolling
        if (!(w.isDriven && (isF1DonutRevving || (!isHandbraking && effectiveBrakePedal <= 0.01 && isDrivingThrottle)))) {
          const targetRoadSpin = vx / w.radius;
          w.angularVelocity = lerp(w.angularVelocity, targetRoadSpin, 1 - Math.exp(-32 * dt));
        }

        // 1. Suspension force pushes UP on chassis at the suspension hardpoint
        this.chassisBody.addForceAtPoint(
          { x: upX * suspForce, y: upY * suspForce, z: upZ * suspForce },
          { x: hpWorldX, y: hpWorldY, z: hpWorldZ },
          true
        );

        // Surface rolling resistance / displacement drag (e.g. heavy gravel plowing decelerates runaway cars)
        const gravelPlowN =
          surfaceProp.type === 'gravel'
            ? 0.08 * vx * vx * Math.max(0.25, suspForce / 3200)
            : 0;
        const rollingDragN = surfaceProp.rollingResistanceCoeff * suspForce + gravelPlowN;
        const dragDir = vx > 0.05 ? -1 : (vx < -0.05 ? 1 : 0);
        const rollingDragX = dragDir * rollingDragN * wheelFwdX;
        const rollingDragY = dragDir * rollingDragN * wheelFwdY;
        const rollingDragZ = dragDir * rollingDragN * wheelFwdZ;

        // 2. Tire traction & cornering forces act at the ground contact patch (adjusted upward by
        // suspension roll-center height / true low-CG offset so low-CG F1 prototypes don't artificially roll-tip at 4+ G).
        const rollCenterRaiseM = isF1Vehicle
          ? clamp((0.41 - this.profile.chassis.cgHeightM) + 0.08, 0.08, 0.24)
          : 0.0;
        const appX = hitX + upX * rollCenterRaiseM;
        const appY = hitY + upY * rollCenterRaiseM;
        const appZ = hitZ + upZ * rollCenterRaiseM;
        const tireForceX = tireForces.fx * wheelFwdX + tireForces.fy * wheelRightX + rollingDragX;
        const tireForceY = tireForces.fx * wheelFwdY + tireForces.fy * wheelRightY + rollingDragY;
        const tireForceZ = tireForces.fx * wheelFwdZ + tireForces.fy * wheelRightZ + rollingDragZ;

        this.chassisBody.addForceAtPoint(
          { x: tireForceX, y: tireForceY, z: tireForceZ },
          { x: appX, y: appY, z: appZ },
          true
        );
      } else {
        w.isInContact = false;
        w.prevCompression = 0;
        w.prevRawCompression = 0;
        w.suspensionCompression = 0;
        w.suspVel = 0;
        w.normalForce = 0;
        w.slipRatio = 0;
        w.slipAngleRad = 0;
        // Free spin decay in air
        w.angularVelocity *= Math.exp(-1.5 * dt);
      }
    }

    // Update background thermal simulation of brake discs
    this.brakes.updateThermal(dt, this.currentSpeedKmh, wheelBrakeTorques, wheelOmegas);

    // Phase 3.2: Dynamic Fuel Mass Depletion (0.75 kg/L, modulated by active ECU map)
    if (this.consumablesEnabled && this.fuelLiters > 0) {
      const ecuFuelScale = this.drivetrain.getFuelBurnMultiplier();
      const burnedLiters = fuelFlow(this.profile.class, throttle * tcFactor, dtInfo.rpmRatio, ecuFuelScale) * this.fuelBurnMultiplier * dt;
      const prevMassInt = Math.round(this.getTotalMassKg() * 100);
      this.lapBurnL+=Math.min(this.fuelLiters,burnedLiters);
      this.fuelLiters = Math.max(0, this.fuelLiters - burnedLiters);
      const newMassInt = Math.round(this.getTotalMassKg() * 100);
      if (newMassInt !== prevMassInt) {
        this.updateDynamicMassAndBalance();
      }
    }

    // Displace standing water along the 2D drying line when wheels roll on track
    if (this.dryingLine && Math.abs(this.currentSpeedKmh) > 5.0) {
      this.dryingLine.clearWaterAlongGroove(
        this.currentTrackDistanceM,
        this.currentLateralOffsetM,
        this.currentSpeedKmh,
        0.04 * dt * 60
      );
    }

    // Standstill damping, low-speed coast-down, and static hold:
    // If the car is slowing down without driving throttle (< 0.85 m/s ≈ 3 km/h):
    const inReverseMode = dtInfo.gear === -1;
    const isDrivingActive = inReverseMode ? (brake > 0.05) : (throttle > 0.05);
    const effectiveBrakeInput = inReverseMode ? throttle : brake;

    // Automatic reverse coast-down: releasing pedals while reversing halts vehicle into Neutral
    if (inReverseMode && !isDrivingActive) {
      const linvel = this.chassisBody.linvel();
      this.chassisBody.setLinvel(
        { x: linvel.x * 0.985, y: linvel.y, z: linvel.z * 0.985 },
        true
      );
    }

    if (!isDrivingActive && !isF1DonutRevving && Math.abs(this.currentForwardSpeedMs) < 0.85) {
      const linvel = this.chassisBody.linvel();
      const angvel = this.chassisBody.angvel();
      // If brakes are applied even lightly, stop firmly; if coasting, apply smooth low-speed deceleration to 0
      const holdDamping = effectiveBrakeInput > 0.5 && Math.hypot(linvel.x,linvel.z)<.35 ? 0 : effectiveBrakeInput > 0.02
        ? 0.75
        : (Math.abs(this.currentForwardSpeedMs) < 0.35 ? 0.88 : 0.95);

      this.chassisBody.setLinvel(
        { x: linvel.x * holdDamping, y: linvel.y, z: linvel.z * holdDamping },
        true
      );
      this.chassisBody.setAngvel(
        { x: angvel.x * holdDamping, y: angvel.y * holdDamping, z: angvel.z * holdDamping },
        true
      );
      if (Math.abs(this.currentForwardSpeedMs) < 0.06) {
        this.currentForwardSpeedMs = 0;
        this.currentSpeedKmh = 0;
      }
    }
  }

  getTelemetry(): VehicleTelemetry {
    const dtInfo = this.lastDrivetrainInfo;
    const cleanSpeed = Math.abs(this.currentSpeedKmh) < 0.35 ? 0 : this.currentSpeedKmh;

    const telemetry: VehicleTelemetry = {
      speedKmh: cleanSpeed,
      brake: this.lastBrakeInput,
      rpm: dtInfo.rpm,
      rpmRatio: dtInfo.rpmRatio,
      gear: dtInfo.gear,
      isShiftLightActive: dtInfo.shiftLight,
      isAbsActive: this.assists.getAbsActive(),
      isTcActive: this.assists.getTcActive(),
      steerAngleDeg: this.assists.getSteerAngleDeg(),
      engineTorqueNm: dtInfo.wheelTorqueNm,
      wheelSlipAngle: [
        this.wheels[0].slipAngleRad,
        this.wheels[1].slipAngleRad,
        this.wheels[2].slipAngleRad,
        this.wheels[3].slipAngleRad,
      ],
      wheelSlipRatio: [
        this.wheels[0].slipRatio,
        this.wheels[1].slipRatio,
        this.wheels[2].slipRatio,
        this.wheels[3].slipRatio,
      ],
      suspensionCompression: [
        this.wheels[0].suspensionCompression,
        this.wheels[1].suspensionCompression,
        this.wheels[2].suspensionCompression,
        this.wheels[3].suspensionCompression,
      ],
      lateralG: this.lateralG,
      longitudinalG: this.longitudinalG,
      brakeTempsC: [...this.brakes.tempsC],
      brakePadFriction: [...this.brakes.padFrictionCoeffs],
      brakeFadeFactor: [...this.brakes.fadeFactors],
      tireWear: [
        this.wheels[0].tireWear,
        this.wheels[1].tireWear,
        this.wheels[2].tireWear,
        this.wheels[3].tireWear,
      ],
      tireHealthPercent: [
        Math.round((1 - this.wheels[0].tireWear) * 100),
        Math.round((1 - this.wheels[1].tireWear) * 100),
        Math.round((1 - this.wheels[2].tireWear) * 100),
        Math.round((1 - this.wheels[3].tireWear) * 100),
      ],
      tireTempsC: [
        Math.round(this.wheels[0].tireTempC),
        Math.round(this.wheels[1].tireTempC),
        Math.round(this.wheels[2].tireTempC),
        Math.round(this.wheels[3].tireTempC),
      ],
      tireSlipEnergyJ: [
        Math.round(this.wheels[0].slipEnergyJ),
        Math.round(this.wheels[1].slipEnergyJ),
        Math.round(this.wheels[2].slipEnergyJ),
        Math.round(this.wheels[3].slipEnergyJ),
      ],
      fuelLiters: Number(this.fuelLiters.toFixed(2)),
      fuelMassKg: Number(this.getFuelMassKg().toFixed(2)),
      totalMassKg: Number(this.getTotalMassKg().toFixed(2)),
      tireCompound: this.setup.tireCompound,
      tireHotPressurePsi: [
        this.getWheelHotPressurePsi(0),
        this.getWheelHotPressurePsi(1),
        this.getWheelHotPressurePsi(2),
        this.getWheelHotPressurePsi(3),
      ],
      aeroBalanceFrontPct: this.lastAeroBalanceFrontPct,
      isHydroplaning: this.isHydroplaningNow,
      surfaceWetness: this.currentSurfaceWetness,
      wheelSurfaces: this.wheels.map((w) => w.lastSurface ?? 'asphalt'),
      isDownshiftBlip: dtInfo.isDownshiftBlip,
      isShifting: dtInfo.isShifting,
      isManual: dtInfo.isManual,
      clutchInput: dtInfo.clutchInput,
      pitLimiterActive: this.pitLimiterActive,
      lapTimeSeconds: 0,
      bestLapSeconds: null,
      sprint0to100Time: null,
      rttMs: 0,
    };
    this.f1Systems?.populateTelemetry(telemetry);
    this.lmdhHybrid?.populateTelemetry(telemetry);
    return telemetry;
  }

  /** Compute orthonormal chassis spawn/respawn quaternion aligned to optional road surface normal. */
  private computeChassisSpawnQuat(
    spawnYaw: number,
    spawnNormal?: { x: number; y: number; z: number }
  ): { x: number; y: number; z: number; w: number } {
    let qx = 0;
    let qy = Math.sin(spawnYaw / 2);
    let qz = 0;
    let qw = Math.cos(spawnYaw / 2);
    if (!spawnNormal) return { x: qx, y: qy, z: qz, w: qw };

    const nLen = Math.hypot(spawnNormal.x, spawnNormal.y, spawnNormal.z);
    if (nLen <= 1e-4) return { x: qx, y: qy, z: qz, w: qw };

    const ux = spawnNormal.x / nLen;
    const uy = spawnNormal.y / nLen;
    const uz = spawnNormal.z / nLen;
    if (uy <= 0.1) return { x: qx, y: qy, z: qz, w: qw };

    const fx0 = Math.sin(spawnYaw);
    const fz0 = Math.cos(spawnYaw);
    const fDotU = fx0 * ux + fz0 * uz;
    let fx = fx0 - fDotU * ux;
    let fy = -fDotU * uy;
    let fz = fz0 - fDotU * uz;
    const fLen = Math.hypot(fx, fy, fz) || 1;
    fx /= fLen;
    fy /= fLen;
    fz /= fLen;

    const rx = uy * fz - uz * fy;
    const ry = uz * fx - ux * fz;
    const rz = ux * fy - uy * fx;
    const m00 = rx, m01 = ux, m02 = fx;
    const m10 = ry, m11 = uy, m12 = fy;
    const m20 = rz, m21 = uz, m22 = fz;
    const trace = m00 + m11 + m22;
    if (trace > 0) {
      const s = 2 * Math.sqrt(trace + 1);
      qw = 0.25 * s;
      qx = (m21 - m12) / s;
      qy = (m02 - m20) / s;
      qz = (m10 - m01) / s;
    } else if (m00 > m11 && m00 > m22) {
      const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
      qw = (m21 - m12) / s;
      qx = 0.25 * s;
      qy = (m01 + m10) / s;
      qz = (m02 + m20) / s;
    } else if (m11 > m22) {
      const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
      qw = (m02 - m20) / s;
      qx = (m01 + m10) / s;
      qy = 0.25 * s;
      qz = (m12 + m21) / s;
    } else {
      const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
      qw = (m10 - m01) / s;
      qx = (m02 + m20) / s;
      qy = (m12 + m21) / s;
      qz = 0.25 * s;
    }
    return { x: qx, y: qy, z: qz, w: qw };
  }

  respawn(
    x = 0,
    y = 0.8,
    z = 0,
    angleYaw = 0,
    spawnNormal?: { x: number; y: number; z: number },
    options?: { resetConsumables?: boolean }
  ): void {
    const resetConsumables = options?.resetConsumables === true;
    const q = this.computeChassisSpawnQuat(angleYaw, spawnNormal);

    this.chassisBody.setTranslation({ x, y, z }, true);
    this.chassisBody.setRotation(q, true);
    this.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.prevForwardSpeedMs = 0;
    this.prevLatVel = 0;
    this.longitudinalG = 0;
    this.lateralG = 0;

    this.drivetrain.reset();
    this.assists.reset();
    if (resetConsumables) {
      this.brakes.reset();
      this.f1Systems?.reset();
      this.lmdhHybrid?.reset();
    } else {
      this.f1Systems?.resetTransient();
      this.lmdhHybrid?.resetTransient();
    }
    this.lastDrivetrainInfo = {
      wheelTorqueNm: 0,
      rpm: this.profile.engine.idleRpm,
      rpmRatio: 0,
      gear: 0,
      isShifting: false,
      isDownshiftBlip: false,
      shiftLight: false,
      isManual: this.drivetrain.isManualMode(),
      clutchInput: 0,
    };

    for (const w of this.wheels) {
      w.angularVelocity = 0;
      w.suspensionCompression = 0;
      w.prevCompression = 0;
      w.prevRawCompression = 0;
      w.renderPrevCompression = 0;
      w.suspVel = 0;
      w.slipRatio = 0;
      w.slipAngleRad = 0;
      if (resetConsumables) {
        w.slipEnergyJ = 0;
        w.tireWear = 0;
        w.tireTempC = 75;
      }
    }
    if (resetConsumables) {
      this.fuelLiters = this.setup.fuelLoadL;
    }
    this.isHydroplaningNow = false;
    this.updateDynamicMassAndBalance();
    if (resetConsumables) {
      this.applySetup(this.setup);
    }
  }

  public setReverseLock(locked: boolean): void {
    this.drivetrain.setReverseLock(locked);
  }

  public hasActiveAero(): boolean {
    return Boolean(this.profile.activeAero);
  }

  public hasErs(): boolean {
    return Boolean(this.profile.ers);
  }

  public toggleStraightlineMode(): boolean {
    return this.f1Systems ? this.f1Systems.toggleStraightlineMode() : false;
  }

  public setStraightlineMode(active: boolean): void {
    this.f1Systems?.setStraightlineMode(active);
  }

  public setBoostOverride(active: boolean): void {
    this.f1Systems?.setBoostOverride(active);
    this.lmdhHybrid?.setBoostOverride(active);
  }

  public setErsMode(mode: ErsMode): void {
    this.f1Systems?.setErsMode(mode);
    this.lmdhHybrid?.setErsMode(mode);
  }

  public onNewLap(): void {
    if(this.lapBurnL>.1) this.litresPerLap=this.litresPerLap ? .65*this.litresPerLap+.35*this.lapBurnL : this.lapBurnL;
    this.beginFuelLap();
    this.f1Systems?.onNewLap();
    this.lmdhHybrid?.onNewLap();
  }

  public getF1Systems(): Rb22F1Systems | undefined {
    return this.f1Systems;
  }

  public getLmdhHybrid(): P963HybridSystems | undefined {
    return this.lmdhHybrid;
  }

  public setManualMode(enabled: boolean): void {
    this.drivetrain.setManualMode(enabled);
    this.lastDrivetrainInfo.isManual = enabled;
    this.lastDrivetrainInfo.clutchInput = 0;
  }

  public requestShift(direction: -1 | 1): void {
    this.drivetrain.requestShift(direction);
  }

  public requestNeutral(): void {
    this.drivetrain.requestNeutral();
  }

  public requestReverse(): void {
    this.drivetrain.requestReverse();
  }

  public setRollingVelocity(vel: { x: number; y: number; z: number }, gear = 4, rpm = 6500): void {
    this.chassisBody.setLinvel(vel, true);
    const speedMs = Math.hypot(vel.x, vel.z);
    this.currentForwardSpeedMs = speedMs;
    this.currentSpeedKmh = speedMs * 3.6;
    this.prevForwardSpeedMs = speedMs;
    this.prevLatVel = 0;
    this.longitudinalG = 0;
    this.lateralG = 0;
    this.drivetrain.setGearAndRpm(gear, rpm);
    this.lastDrivetrainInfo.gear = gear;
    this.lastDrivetrainInfo.rpm = rpm;
    this.lastDrivetrainInfo.rpmRatio = (rpm - this.profile.engine.idleRpm) / (this.profile.engine.limiterRpm - this.profile.engine.idleRpm);
    for (const w of this.wheels) {
      w.angularVelocity = speedMs / Math.max(0.1, w.radius);
    }
  }

  public dispose(): void {
    if (this.chassisBody) {
      try {
        this.world.removeRigidBody(this.chassisBody);
      } catch (e) {
        console.warn('RaycastVehicle: Error removing rigid body:', e);
      }
    }
  }
}
