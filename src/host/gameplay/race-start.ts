import * as THREE from 'three';
import { TrackMode } from '../../common/types';

export type StartFormat = 'standing_f1_5lights' | 'rolling_3lights';
export type StartFormatPreference = 'auto' | 'rolling' | 'standing';

export interface RollingStartTrackProfile {
  /** Human-readable description of the real-world formation → Start Zone sequence. */
  landmark: string;
  /** Formation / Safety Car pace speed in km/h (ACC / iRacing / WEC / IMSA spec). */
  paceSpeedKmh: number;
  /** Distance behind S/F where P1 spawns at session start (m). */
  leaderSpawnBackM: number;
  /** Distance behind S/F where the painted Start / Acceleration Zone begins (m). */
  accelZoneStartBackM: number;
  /** Distance behind S/F where automatic Green Flag fires if leader hasn't launched (m). */
  accelZoneEndBackM: number;
  /** Default multi-class buffer between 2-class packs (scaled down slightly for 3+ classes). */
  classGapM: number;
}

/**
 * Researched rolling start profiles calibrated against each circuit's real-world
 * final-corner exit & Start/Finish straight geometry (WEC / IMSA / SRO / IGTC / N24).
 */
export const TRACK_ROLLING_START_PROFILES: Record<TrackMode, RollingStartTrackProfile> = {
  [TrackMode.SPA_FRANCORCHAMPS]: {
    landmark: 'BLANCHIMONT → BUS STOP → S/F',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 360,
    accelZoneStartBackM: 135,
    accelZoneEndBackM: 25,
    classGapM: 85,
  },
  [TrackMode.MONZA]: {
    landmark: 'PARABOLICA → MAIN STRAIGHT',
    paceSpeedKmh: 80,
    leaderSpawnBackM: 620,
    accelZoneStartBackM: 360,
    accelZoneEndBackM: 45,
    classGapM: 85,
  },
  [TrackMode.RED_BULL_RING]: {
    landmark: 'RINDT → MAIN STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 500,
    accelZoneStartBackM: 260,
    accelZoneEndBackM: 35,
    classGapM: 85,
  },
  [TrackMode.LE_MANS]: {
    landmark: 'FORD CHICANES → S/F STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 420,
    accelZoneStartBackM: 150,
    accelZoneEndBackM: 25,
    classGapM: 85,
  },
  [TrackMode.DAYTONA]: {
    landmark: 'SPEEDWAY T4 → TRI-OVAL',
    paceSpeedKmh: 80,
    leaderSpawnBackM: 640,
    accelZoneStartBackM: 380,
    accelZoneEndBackM: 45,
    classGapM: 85,
  },
  [TrackMode.SEBRING]: {
    landmark: 'SUNSET BEND T17 → ULLMAN STRAIGHT',
    paceSpeedKmh: 75,
    leaderSpawnBackM: 580,
    accelZoneStartBackM: 340,
    accelZoneEndBackM: 40,
    classGapM: 85,
  },
  [TrackMode.WATKINS_GLEN]: {
    landmark: 'THE HEEL T11 → FRONTSTRAIGHT',
    paceSpeedKmh: 75,
    leaderSpawnBackM: 590,
    accelZoneStartBackM: 340,
    accelZoneEndBackM: 40,
    classGapM: 85,
  },
  [TrackMode.ROAD_AMERICA]: {
    landmark: 'TURN 14 → MAIN STRAIGHT',
    paceSpeedKmh: 75,
    leaderSpawnBackM: 620,
    accelZoneStartBackM: 360,
    accelZoneEndBackM: 45,
    classGapM: 85,
  },
  [TrackMode.ROAD_ATLANTA]: {
    landmark: 'TURN 12 → FRONTSTRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 360,
    accelZoneStartBackM: 150,
    accelZoneEndBackM: 20,
    classGapM: 85,
  },
  [TrackMode.LAGUNA_SECA]: {
    landmark: 'TURN 11 HAIRPIN → S/F STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 340,
    accelZoneStartBackM: 130,
    accelZoneEndBackM: 20,
    classGapM: 85,
  },
  [TrackMode.BATHURST]: {
    landmark: 'MURRAY\'S CORNER → PIT STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 430,
    accelZoneStartBackM: 215,
    accelZoneEndBackM: 30,
    classGapM: 85,
  },
  [TrackMode.NURBURGRING_24H]: {
    landmark: 'HOHENRAIN CHICANE → GP STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 420,
    accelZoneStartBackM: 180,
    accelZoneEndBackM: 25,
    classGapM: 85,
  },
  [TrackMode.NORDSCHLEIFE]: {
    landmark: 'DÖTTINGER HÖHE → T13',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 460,
    accelZoneStartBackM: 190,
    accelZoneEndBackM: 25,
    classGapM: 85,
  },
  [TrackMode.GP_STRECKE]: {
    landmark: 'VEEDOL CHICANE → GP STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 420,
    accelZoneStartBackM: 180,
    accelZoneEndBackM: 25,
    classGapM: 85,
  },
  [TrackMode.IMOLA]: {
    landmark: 'RIVAZZA → TRAGUARDO',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 420,
    accelZoneStartBackM: 185,
    accelZoneEndBackM: 25,
    classGapM: 85,
  },
  [TrackMode.SILVERSTONE]: {
    landmark: 'CLUB → HAMILTON STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 440,
    accelZoneStartBackM: 210,
    accelZoneEndBackM: 30,
    classGapM: 85,
  },
  [TrackMode.BARCELONA]: {
    landmark: 'TURN 14 → MAIN STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 520,
    accelZoneStartBackM: 280,
    accelZoneEndBackM: 35,
    classGapM: 85,
  },
  [TrackMode.PAUL_RICARD]: {
    landmark: 'LE PONT → MAIN STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 500,
    accelZoneStartBackM: 265,
    accelZoneEndBackM: 35,
    classGapM: 85,
  },
  [TrackMode.BRANDS_HATCH]: {
    landmark: 'CLEARWAYS → BRABHAM STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 360,
    accelZoneStartBackM: 145,
    accelZoneEndBackM: 20,
    classGapM: 85,
  },
  [TrackMode.COTA]: {
    landmark: 'TURN 20 → MAIN STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 540,
    accelZoneStartBackM: 300,
    accelZoneEndBackM: 35,
    classGapM: 85,
  },
  [TrackMode.INTERLAGOS]: {
    landmark: 'SUBIDA DOS BOXES → S/F',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 460,
    accelZoneStartBackM: 230,
    accelZoneEndBackM: 30,
    classGapM: 85,
  },
  [TrackMode.FUJI]: {
    landmark: 'TURN 16 → MAIN STRAIGHT',
    paceSpeedKmh: 80,
    leaderSpawnBackM: 760,
    accelZoneStartBackM: 420,
    accelZoneEndBackM: 50,
    classGapM: 85,
  },
  [TrackMode.BAHRAIN]: {
    landmark: 'TURN 15 → MAIN STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 380,
    accelZoneStartBackM: 150,
    accelZoneEndBackM: 25,
    classGapM: 85,
  },
  [TrackMode.LUSAIL]: {
    landmark: 'TURN 16 → MAIN STRAIGHT',
    paceSpeedKmh: 80,
    leaderSpawnBackM: 720,
    accelZoneStartBackM: 400,
    accelZoneEndBackM: 50,
    classGapM: 85,
  },
  [TrackMode.YAS_MARINA]: {
    landmark: 'TURN 16 → MAIN STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 420,
    accelZoneStartBackM: 195,
    accelZoneEndBackM: 25,
    classGapM: 85,
  },
  [TrackMode.SUZUKA]: {
    landmark: 'CASIO TRIANGLE → PIT STRAIGHT',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 390,
    accelZoneStartBackM: 145,
    accelZoneEndBackM: 20,
    classGapM: 85,
  },
  [TrackMode.MONACO]: {
    landmark: 'ANTHONY NOGHÈS → S/F',
    paceSpeedKmh: 65,
    leaderSpawnBackM: 360,
    accelZoneStartBackM: 155,
    accelZoneEndBackM: 25,
    classGapM: 80,
  },
  [TrackMode.PROVING_GROUND]: {
    landmark: 'START RUNWAY',
    paceSpeedKmh: 70,
    leaderSpawnBackM: 320,
    accelZoneStartBackM: 140,
    accelZoneEndBackM: 20,
    classGapM: 85,
  },
};

export function getRollingStartProfile(track: TrackMode): RollingStartTrackProfile {
  return TRACK_ROLLING_START_PROFILES[track] ?? TRACK_ROLLING_START_PROFILES[TrackMode.SPA_FRANCORCHAMPS];
}

/**
 * Resolves the authentic motorsport start procedure for a series, vehicle, and track.
 * - F1 (`spa25` or `category === 'f1'`) and Proving Ground default to 5-red-light standing starts.
 * - WEC, IMSA, GT3, GT4, Hypercar, GTP, LMP2, LMP3, Le Mans, N24, and Bathurst default to 2x2 rolling starts.
 */
export function resolveStartFormat(opts: {
  track: TrackMode;
  vehicleCategory?: string;
  gridMode?: string;
  preference?: StartFormatPreference;
}): StartFormat {
  if (opts.track === TrackMode.PROVING_GROUND) return 'standing_f1_5lights';
  if (opts.preference === 'rolling') return 'rolling_3lights';
  if (opts.preference === 'standing') return 'standing_f1_5lights';
  if (opts.gridMode === 'spa25' || opts.vehicleCategory === 'f1') {
    return 'standing_f1_5lights';
  }
  return 'rolling_3lights';
}

export function usesFlyingLapStart(mode?: string): boolean {
  return mode === 'qualifying' || mode === 'time_attack' || mode === 'time_trial';
}

export interface RollingStartGuidance {
  column: 'LEFT' | 'RIGHT';
  targetSpeedKmh: number;
  slotDeltaM: number;
  status:
    | 'HOLD POSITION'
    | 'CATCH UP'
    | 'FALL BACK'
    | 'STAY IN LANE'
    | 'START ZONE — GO!'
    | 'GREEN FLAG';
  landmark: string;
  earlyPassWarning: boolean;
}

export interface RollingProcedureOptions {
  profile: RollingStartTrackProfile;
  isOverallLeader: boolean;
  assignedColumn: 'left' | 'right';
  slotOffsetFromLeaderM: number;
  greenTriggerBackM?: number;
}

export interface RollingUpdateContext {
  leaderDistToLineM?: number;
  playerThrottle?: number;
  playerLateralOffsetM?: number;
  targetLateralOffsetM?: number;
}

export interface RaceStartState {
  format: StartFormat;
  phase: string;
  lightsCount: number; // 0..5 for standing, 0..3 for rolling
  isLightsOut: boolean;
  isGreenFlag: boolean;
  controlsLocked: boolean;
  speedGovernorActive: boolean;
  governorTargetKmh: number;
  jumpStartInfraction: boolean;
  bannerText: string;
  visible: boolean;
  rollingGuidance?: RollingStartGuidance;
}

/**
 * RaceProcedureDirector (Phase 4):
 * Manages format-specific race start sequences:
 * 1. Grand Prix Standing Start (FIA F1 5-Red-Light sequence with random hold & jump-start detection)
 * 2. Nürburgring Nordschleife Rolling Start (Double-file formation rolling approach with 60-80 km/h speed governor & 3-light floating countdown)
 * 3. Overhead 3D World Space Gantry with dynamic light pods in Three.js
 */
export class RaceProcedureDirector {
  private format: StartFormat;
  private track: TrackMode;

  // Standing Start timing & state
  private standingPhase: 'GRID_FORMED' | 'LIGHT_1' | 'LIGHT_2' | 'LIGHT_3' | 'LIGHT_4' | 'LIGHT_5' | 'HOLD_DELAY' | 'LIGHTS_OUT' | 'RACING' = 'GRID_FORMED';
  private timer = 0;
  private randomHoldDuration = 1.2; // 0.4s to 2.4s
  private initialSpawnPosition: THREE.Vector3 = new THREE.Vector3();
  private maxAllowedCreepM = 0.25; // FIA Jump Start threshold (0.25m)
  penaltiesEnabled = true;
  private hasJumpStarted = false;

  // Rolling Start state (iRacing / ACC / WEC / IMSA)
  private rollingPhase: 'FORMATION' | 'LIGHT_1' | 'LIGHT_2' | 'LIGHT_3' | 'GREEN_FLAG' | 'RACING' = 'FORMATION';
  private governorTargetKmh = 70.0;
  private greenFlagTimer = 0;
  private rollingProfile: RollingStartTrackProfile;
  private isOverallLeader = false;
  private assignedColumn: 'left' | 'right' = 'left';
  private slotOffsetFromLeaderM = 0;
  private greenTriggerBackM = 25;
  private lastSlotDeltaM = 0;
  private lastEarlyPassWarning = false;
  private lastLaneWarning = false;
  private leaderTriggeredGreen = false;

  // 3D Gantry & Start Zone markers in Three.js Scene
  public gantryGroup: THREE.Group = new THREE.Group();
  public startZoneGroup: THREE.Group = new THREE.Group();
  private lightMaterials: THREE.MeshStandardMaterial[] = [];
  private gantryLightBeams: THREE.PointLight[] = [];

  private isStarted = false;
  private isFinished = false;
  private waitingForGridSync = false;

  constructor(scene: THREE.Scene, track: TrackMode, forcedFormat?: StartFormat) {
    this.track = track;
    this.rollingProfile = getRollingStartProfile(track);
    this.governorTargetKmh = this.rollingProfile.paceSpeedKmh;
    this.greenTriggerBackM = this.rollingProfile.accelZoneEndBackM;

    // Default to standing start for backward compatibility when omitted;
    // honor 'rolling_3lights' explicitly for WEC / IMSA / GT / endurance races.
    this.format = forcedFormat ?? 'standing_f1_5lights';

    this.initGantry();
    this.initStartZoneMarkers();
    scene.add(this.gantryGroup);
    scene.add(this.startZoneGroup);
  }

  private initStartZoneMarkers(): void {
    this.startZoneGroup.name = 'Rolling_Start_Zone_Markers';
    this.startZoneGroup.visible = false;
    const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.1 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55, metalness: 0.05 });
    const postGeo = new THREE.BoxGeometry(0.14, 1.8, 0.14);
    const boardGeo = new THREE.BoxGeometry(0.16, 0.9, 1.2);
    for (const side of [-1, 1]) {
      const marker = new THREE.Group();
      const post = new THREE.Mesh(postGeo, whiteMat);
      post.position.set(0, 0.9, 0);
      const topBoard = new THREE.Mesh(boardGeo, redMat);
      topBoard.position.set(0, 1.55, 0);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 1.22), whiteMat);
      stripe.position.set(0, 1.55, 0);
      marker.add(post, topBoard, stripe);
      marker.name = side < 0 ? 'StartZone_Left' : 'StartZone_Right';
      this.startZoneGroup.add(marker);
    }
  }

  public setStartZoneTransform(leftPos: THREE.Vector3, rightPos: THREE.Vector3, tangent: THREE.Vector3): void {
    const yaw = Math.atan2(tangent.x, tangent.z);
    const leftMarker = this.startZoneGroup.getObjectByName('StartZone_Left');
    const rightMarker = this.startZoneGroup.getObjectByName('StartZone_Right');
    if (leftMarker) {
      leftMarker.position.copy(leftPos);
      leftMarker.rotation.set(0, yaw, 0);
    }
    if (rightMarker) {
      rightMarker.position.copy(rightPos);
      rightMarker.rotation.set(0, yaw, 0);
    }
    this.startZoneGroup.visible = this.format === 'rolling_3lights';
  }

  /**
   * Initializes overhead 3D world gantry spanning above the track tarmac.
   */
  private initGantry(): void {
    this.gantryGroup.name = 'Race_Start_Gantry';
    const is5Light = this.format === 'standing_f1_5lights';
    const numLights = is5Light ? 5 : 3;

    // Gantry framework frame (Black anodized aluminum truss)
    const trussMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      metalness: 0.85,
      roughness: 0.35,
    });
    const podHousingMat = new THREE.MeshStandardMaterial({
      color: 0x09090b,
      metalness: 0.9,
      roughness: 0.2,
    });

    const gantryWidth = is5Light ? 14.0 : 9.0;
    const trussCrossbar = new THREE.Mesh(
      new THREE.BoxGeometry(gantryWidth, 0.45, 0.6),
      trussMat
    );
    trussCrossbar.position.set(0, 6.2, 0);
    this.gantryGroup.add(trussCrossbar);

    // Left and Right support pylons
    const leftPylon = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 6.4, 12), trussMat);
    leftPylon.position.set(-gantryWidth / 2, 3.2, 0);
    this.gantryGroup.add(leftPylon);

    const rightPylon = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 6.4, 12), trussMat);
    rightPylon.position.set(gantryWidth / 2, 3.2, 0);
    this.gantryGroup.add(rightPylon);

    // Create Light Pods
    const podSpacing = is5Light ? 1.8 : 2.2;
    const startX = -((numLights - 1) * podSpacing) / 2;

    this.lightMaterials = [];
    this.gantryLightBeams = [];

    for (let i = 0; i < numLights; i++) {
      const podGroup = new THREE.Group();
      podGroup.position.set(startX + i * podSpacing, 5.8, 0);

      // Black rectangular beacon box
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.4, 0.4), podHousingMat);
      podGroup.add(box);

      // Circular LED lens
      const lensMat = new THREE.MeshStandardMaterial({
        color: 0x27272a,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        roughness: 0.2,
        metalness: 0.1,
      });
      const lensGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.12, 24);
      lensGeo.rotateX(Math.PI / 2);
      const lensMesh = new THREE.Mesh(lensGeo, lensMat);
      lensMesh.position.set(0, 0, 0.18);
      podGroup.add(lensMesh);

      // Focused glow point light
      const pLight = new THREE.PointLight(0xff0000, 0, 15, 1.2);
      pLight.position.set(0, 0, 0.4);
      podGroup.add(pLight);

      this.lightMaterials.push(lensMat);
      this.gantryLightBeams.push(pLight);
      this.gantryGroup.add(podGroup);
    }
  }

  /**
   * Positions the 3D gantry at a specific track coordinate and orientation.
   */
  public setGantryTransform(position: THREE.Vector3, tangent: THREE.Vector3): void {
    this.gantryGroup.position.copy(position);
    const yaw = Math.atan2(tangent.x, tangent.z);
    this.gantryGroup.rotation.set(0, yaw, 0);
  }

  public setImmediateRacing(): void {
    this.isStarted = true;
    this.isFinished = true;
    this.standingPhase = 'RACING';
    this.rollingPhase = 'RACING';
    this.setAllLights(0, 0x000000, 0);
  }

  /**
   * Begins the race start procedure at car's current position.
   */
  public startProcedure(
    carSpawnPosition: THREE.Vector3,
    holdDurationSec?: number,
    waitForGridSync = false
  ): void {
    this.isStarted = true;
    this.isFinished = false;
    this.waitingForGridSync = this.format === 'standing_f1_5lights' && waitForGridSync;
    this.timer = 0;
    this.hasJumpStarted = false;
    this.initialSpawnPosition.copy(carSpawnPosition);

    if (this.format === 'standing_f1_5lights') {
      this.standingPhase = 'GRID_FORMED';
      this.randomHoldDuration = holdDurationSec ?? 0.4 + Math.random() * 2.0; // FIA variable pause 0.4s - 2.4s
      this.setAllLights(0, 0x000000, 0);
    } else {
      this.rollingPhase = 'FORMATION';
      this.greenFlagTimer = 0;
      this.lastSlotDeltaM = 0;
      this.lastEarlyPassWarning = false;
      this.lastLaneWarning = false;
      this.leaderTriggeredGreen = false;
      this.setAllLights(0, 0x000000, 0);
    }
  }

  public startRollingProcedure(
    carSpawnPosition: THREE.Vector3,
    options: RollingProcedureOptions,
    waitForGridSync = false
  ): void {
    this.rollingProfile = options.profile;
    this.governorTargetKmh = options.profile.paceSpeedKmh;
    this.isOverallLeader = options.isOverallLeader;
    this.assignedColumn = options.assignedColumn;
    this.slotOffsetFromLeaderM = options.slotOffsetFromLeaderM;
    this.greenTriggerBackM =
      options.greenTriggerBackM ??
      THREE.MathUtils.lerp(options.profile.accelZoneEndBackM, options.profile.accelZoneStartBackM, 0.35);
    this.lastSlotDeltaM = 0;
    this.lastEarlyPassWarning = false;
    this.lastLaneWarning = false;
    this.leaderTriggeredGreen = false;
    this.startZoneGroup.visible = true;
    this.isStarted = true;
    this.isFinished = false;
    this.waitingForGridSync = waitForGridSync;
    this.timer = 0;
    this.hasJumpStarted = false;
    this.initialSpawnPosition.copy(carSpawnPosition);
    this.rollingPhase = 'FORMATION';
    this.greenFlagTimer = 0;
    this.setAllLights(0, 0x000000, 0);
  }

  public releaseSynchronizedStart(holdDurationSec?: number): void {
    if (!this.isStarted || !this.waitingForGridSync) return;
    this.waitingForGridSync = false;
    if (holdDurationSec !== undefined) {
      if (this.format === 'standing_f1_5lights') {
        this.randomHoldDuration = holdDurationSec;
      } else {
        const frac = THREE.MathUtils.clamp(holdDurationSec, 0.15, 0.85);
        this.greenTriggerBackM = THREE.MathUtils.lerp(
          this.rollingProfile.accelZoneEndBackM,
          this.rollingProfile.accelZoneStartBackM,
          frac
        );
      }
    }
    this.timer = 0;
    this.standingPhase = 'GRID_FORMED';
    this.rollingPhase = 'FORMATION';
  }

  public isWaitingForGridSync(): boolean {
    return this.waitingForGridSync;
  }

  /**
   * Steps the race start sequence.
   * @param dt Frame delta time in seconds
   * @param currentCarPos Current car 3D position
   * @param speedKmh Current car speed in km/h
   * @param distToStartFinish Distance in meters to start/finish line (negative before line, positive after)
   */
  public update(
    dt: number,
    currentCarPos: THREE.Vector3,
    speedKmh: number,
    distToStartFinish: number = 0.0,
    rollingContext?: RollingUpdateContext
  ): RaceStartState {
    if (!this.isStarted) {
      return this.getState();
    }

    if (this.format === 'standing_f1_5lights') {
      this.updateStandingStart(dt, currentCarPos);
    } else {
      this.updateRollingStart(dt, currentCarPos, speedKmh, distToStartFinish, rollingContext);
    }

    return this.getState();
  }

  /**
   * Grand Prix 5-Red-Light Standing Start State Machine
   */
  private updateStandingStart(dt: number, currentCarPos: THREE.Vector3): void {
    if (this.isFinished) return;

    if (this.waitingForGridSync) {
      this.standingPhase = 'GRID_FORMED';
      this.timer = 0;
      this.setLightsCount(0, 0xef4444, 0);
      return;
    }

    this.timer += dt;

    // Jump-start detection: Forward movement > 0.25m before lights out
    if (this.standingPhase !== 'LIGHTS_OUT' && this.standingPhase !== 'RACING') {
      const forwardDisplacement = currentCarPos.distanceTo(this.initialSpawnPosition);
      if (this.penaltiesEnabled && forwardDisplacement > this.maxAllowedCreepM) {
        this.hasJumpStarted = true;
      }
    }

    // State Transitions
    if (this.timer < 1.0) {
      this.standingPhase = 'GRID_FORMED';
      this.setLightsCount(0, 0xef4444, 0);
    } else if (this.timer < 2.0) {
      this.standingPhase = 'LIGHT_1';
      this.setLightsCount(1, 0xef4444, 7.0);
    } else if (this.timer < 3.0) {
      this.standingPhase = 'LIGHT_2';
      this.setLightsCount(2, 0xef4444, 7.0);
    } else if (this.timer < 4.0) {
      this.standingPhase = 'LIGHT_3';
      this.setLightsCount(3, 0xef4444, 7.0);
    } else if (this.timer < 5.0) {
      this.standingPhase = 'LIGHT_4';
      this.setLightsCount(4, 0xef4444, 7.0);
    } else if (this.timer < 5.0 + this.randomHoldDuration) {
      this.standingPhase = 'HOLD_DELAY';
      this.setLightsCount(5, 0xef4444, 8.5);
    } else if (this.timer < 5.0 + this.randomHoldDuration + 3.0) {
      // LIGHTS OUT! Simultaneous extinction of all 5 red lights -> GREEN FLAG CONDITION
      this.standingPhase = 'LIGHTS_OUT';
      this.setAllLights(0, 0x000000, 0);
    } else {
      this.standingPhase = 'RACING';
      this.isFinished = true;
    }
  }

  /**
   * iRacing / ACC / WEC / IMSA Rolling Start 3-Light Sequence
   * Keys off the overall leader's approach into the circuit Start / Acceleration Zone.
   */
  private updateRollingStart(
    dt: number,
    _currentCarPos: THREE.Vector3,
    _speedKmh: number,
    distToStartFinish: number = 0.0,
    rollingContext?: RollingUpdateContext
  ): void {
    if (this.isFinished) return;

    if (this.waitingForGridSync) {
      this.rollingPhase = 'FORMATION';
      this.setAllLights(0, 0x000000, 0);
      return;
    }

    const leaderDistBeforeLine = -(rollingContext?.leaderDistToLineM ?? distToStartFinish);
    const playerDistBeforeLine = -distToStartFinish;
    const targetBackM = leaderDistBeforeLine + this.slotOffsetFromLeaderM;
    // Negative delta means player has surged ahead of their assigned formation row.
    this.lastSlotDeltaM = playerDistBeforeLine - targetBackM;
    this.lastEarlyPassWarning =
      this.rollingPhase !== 'GREEN_FLAG' &&
      this.rollingPhase !== 'RACING' &&
      !this.isOverallLeader &&
      this.lastSlotDeltaM < -2.5;
    this.lastLaneWarning =
      this.rollingPhase !== 'GREEN_FLAG' &&
      this.rollingPhase !== 'RACING' &&
      rollingContext?.playerLateralOffsetM !== undefined &&
      rollingContext?.targetLateralOffsetM !== undefined &&
      Math.abs(rollingContext.playerLateralOffsetM - rollingContext.targetLateralOffsetM) > 1.8;

    if (this.leaderTriggeredGreen || this.rollingPhase === 'GREEN_FLAG') {
      this.rollingPhase = 'GREEN_FLAG';
      this.greenFlagTimer += dt;
      const isGreenBlink = Math.floor(this.greenFlagTimer * 4) % 2 === 0;
      this.setAllLights(3, 0x22c55e, isGreenBlink ? 9.0 : 3.0);
      if (this.greenFlagTimer >= 4.0) {
        this.rollingPhase = 'RACING';
        this.setAllLights(0, 0x000000, 0);
        this.isFinished = true;
      }
      return;
    }

    const zoneStart = this.rollingProfile.accelZoneStartBackM;
    if (leaderDistBeforeLine > zoneStart + 180.0) {
      this.rollingPhase = 'FORMATION';
      this.setAllLights(0, 0x000000, 0);
    } else if (leaderDistBeforeLine > zoneStart + 75.0) {
      this.rollingPhase = 'LIGHT_1';
      this.setLightsCount(1, 0xf97316, 7.0);
    } else if (leaderDistBeforeLine > zoneStart) {
      this.rollingPhase = 'LIGHT_2';
      this.setLightsCount(2, 0xf97316, 7.5);
    } else if (leaderDistBeforeLine > this.greenTriggerBackM) {
      this.rollingPhase = 'LIGHT_3';
      this.setLightsCount(3, 0xf97316, 8.5);
      // iRacing/IMSA pole-sitter control: leader can launch inside the Start Zone
      if (this.isOverallLeader && (rollingContext?.playerThrottle ?? 0) > 0.75) {
        this.leaderTriggeredGreen = true;
        this.rollingPhase = 'GREEN_FLAG';
        this.greenFlagTimer = 0;
        this.setAllLights(3, 0x22c55e, 9.0);
      }
    } else {
      // Auto Green Flag inside / at end of the Start Zone
      if (this.penaltiesEnabled && !this.isOverallLeader && this.lastSlotDeltaM < -3.5) {
        this.hasJumpStarted = true;
      }
      this.leaderTriggeredGreen = true;
      this.rollingPhase = 'GREEN_FLAG';
      this.greenFlagTimer = 0;
      this.setAllLights(3, 0x22c55e, 9.0);
    }
  }

  /**
   * Sets count of illuminated lights from left to right.
   */
  private setLightsCount(count: number, colorHex: number, intensity: number): void {
    for (let i = 0; i < this.lightMaterials.length; i++) {
      const mat = this.lightMaterials[i];
      const light = this.gantryLightBeams[i];
      if (i < count) {
        mat.color.setHex(colorHex);
        mat.emissive.setHex(colorHex);
        mat.emissiveIntensity = intensity;
        if (light) {
          light.color.setHex(colorHex);
          light.intensity = intensity * 1.5;
        }
      } else {
        mat.color.setHex(0x27272a);
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0.0;
        if (light) light.intensity = 0;
      }
    }
  }

  private setAllLights(count: number, colorHex: number, intensity: number): void {
    this.setLightsCount(count, colorHex, intensity);
  }

  /**
   * Applies automated speed governor and launch lock to user inputs.
   */
  public filterInputs(
    throttle: number,
    brake: number,
    speedKmh: number
  ): { throttle: number; brake: number; isGoverned: boolean } {
    if (!this.isStarted || this.isFinished) {
      return { throttle, brake, isGoverned: false };
    }

    if (this.format === 'standing_f1_5lights') {
      // Locked brakes and throttle limiter before lights out
      if (this.standingPhase !== 'LIGHTS_OUT' && this.standingPhase !== 'RACING') {
        return {
          throttle: Math.min(throttle, 0.15), // allow revving up for launch control
          brake: 1.0,                         // launch clamp brakes locked
          isGoverned: true,
        };
      }
    } else {
      // ACC / iRacing formation lap speed governor (respects braking; releases P1 in Start Zone)
      if (this.rollingPhase !== 'GREEN_FLAG' && this.rollingPhase !== 'RACING') {
        if (this.waitingForGridSync) {
          return { throttle: 0.0, brake: 1.0, isGoverned: true };
        }
        if (this.rollingPhase === 'LIGHT_3' && this.isOverallLeader) {
          return { throttle, brake, isGoverned: false };
        }
        if (brake > 0.1) {
          return { throttle: 0.0, brake, isGoverned: true };
        }
        if (speedKmh > this.governorTargetKmh + 3.0) {
          return { throttle: 0.0, brake: 0.28, isGoverned: true };
        } else if (speedKmh > this.governorTargetKmh) {
          return { throttle: 0.0, brake: 0.0, isGoverned: true };
        } else if (speedKmh > this.governorTargetKmh - 2.0) {
          return { throttle: Math.min(throttle, 0.18), brake: 0.0, isGoverned: true };
        } else {
          return { throttle: Math.max(throttle, 0.42), brake: 0.0, isGoverned: true };
        }
      }
    }

    return { throttle, brake, isGoverned: false };
  }

  /**
   * Returns current start sequence state for HUD rendering.
   */
  public getState(): RaceStartState {
    let phase = '';
    let lightsCount = 0;
    let isLightsOut = false;
    let isGreenFlag = false;
    let controlsLocked = false;
    let speedGovernorActive = false;
    let bannerText = '';

    if (this.format === 'standing_f1_5lights') {
      phase = this.standingPhase;
      switch (this.standingPhase) {
        case 'GRID_FORMED':
          lightsCount = 0;
          controlsLocked = true;
          bannerText = this.waitingForGridSync
            ? 'GRID FORMED • WAITING FOR ALL DRIVERS'
            : 'GRID FORMED • LAUNCH CLAMP ACTIVE';
          break;
        case 'LIGHT_1':
          lightsCount = 1;
          controlsLocked = true;
          bannerText = '1 RED LIGHT';
          break;
        case 'LIGHT_2':
          lightsCount = 2;
          controlsLocked = true;
          bannerText = '2 RED LIGHTS';
          break;
        case 'LIGHT_3':
          lightsCount = 3;
          controlsLocked = true;
          bannerText = '3 RED LIGHTS';
          break;
        case 'LIGHT_4':
          lightsCount = 4;
          controlsLocked = true;
          bannerText = '4 RED LIGHTS';
          break;
        case 'LIGHT_5':
        case 'HOLD_DELAY':
          lightsCount = 5;
          controlsLocked = true;
          bannerText = 'STANDBY FOR LIGHTS OUT';
          break;
        case 'LIGHTS_OUT':
          lightsCount = 0;
          isLightsOut = true;
          isGreenFlag = true;
          controlsLocked = false;
          bannerText = 'LIGHTS OUT • GREEN FLAG!';
          break;
        case 'RACING':
          isGreenFlag = true;
          bannerText = 'RACE ACTIVE';
          break;
      }
    } else {
      phase = this.rollingPhase;
      speedGovernorActive = this.rollingPhase !== 'GREEN_FLAG' && this.rollingPhase !== 'RACING';
      switch (this.rollingPhase) {
        case 'FORMATION':
          lightsCount = 0;
          bannerText = this.waitingForGridSync
            ? 'FORMATION • WAITING FOR ALL DRIVERS'
            : `FORMATION LAP • PACE ${Math.round(this.governorTargetKmh)} KM/H`;
          break;
        case 'LIGHT_1':
          lightsCount = 1;
          bannerText = `DOUBLE FILE • ${this.assignedColumn.toUpperCase()} LINE`;
          break;
        case 'LIGHT_2':
          lightsCount = 2;
          bannerText = 'APPROACHING START ZONE';
          break;
        case 'LIGHT_3':
          lightsCount = 3;
          bannerText = this.isOverallLeader ? 'START ZONE — FULL THROTTLE TO GO!' : 'START ZONE — STAND BY FOR GREEN';
          break;
        case 'GREEN_FLAG':
          lightsCount = 3;
          isGreenFlag = true;
          bannerText = 'GREEN FLAG • GO GO GO!';
          break;
        case 'RACING':
          isGreenFlag = true;
          bannerText = 'RACE ACTIVE';
          break;
      }
    }

    if (this.hasJumpStarted) {
      bannerText = this.format === 'rolling_3lights'
        ? 'EARLY PASS / JUMP START PENALTY (+5.0s)'
        : 'JUMP START PENALTY (+10.0s)';
    }

    let rollingGuidance: RollingStartGuidance | undefined;
    if (this.format === 'rolling_3lights') {
      let status: RollingStartGuidance['status'] = 'HOLD POSITION';
      if (this.rollingPhase === 'GREEN_FLAG' || this.rollingPhase === 'RACING') status = 'GREEN FLAG';
      else if (this.rollingPhase === 'LIGHT_3') status = this.isOverallLeader ? 'START ZONE — GO!' : 'HOLD POSITION';
      else if (this.lastEarlyPassWarning || this.lastSlotDeltaM < -2.0) status = 'FALL BACK';
      else if (this.lastSlotDeltaM > 3.5) status = 'CATCH UP';
      else if (this.lastLaneWarning) status = 'STAY IN LANE';
      rollingGuidance = {
        column: this.assignedColumn === 'left' ? 'LEFT' : 'RIGHT',
        targetSpeedKmh: Math.round(this.governorTargetKmh),
        slotDeltaM: Number(this.lastSlotDeltaM.toFixed(1)),
        status,
        landmark: this.rollingProfile.landmark,
        earlyPassWarning: this.lastEarlyPassWarning,
      };
    }

    return {
      format: this.format,
      phase,
      lightsCount,
      isLightsOut,
      isGreenFlag,
      controlsLocked,
      speedGovernorActive,
      governorTargetKmh: this.governorTargetKmh,
      jumpStartInfraction: this.hasJumpStarted,
      bannerText,
      visible: this.isStarted && !this.isFinished,
      rollingGuidance,
    };
  }

  public getFormat(): StartFormat {
    return this.format;
  }

  public getTrack(): TrackMode {
    return this.track;
  }

  public getHasJumpStarted(): boolean {
    return this.hasJumpStarted;
  }

  public isProcedureActive(): boolean {
    if (!this.isStarted || this.isFinished) return false;
    if (this.format === 'standing_f1_5lights') {
      return this.standingPhase !== 'LIGHTS_OUT' && this.standingPhase !== 'RACING';
    } else {
      return this.rollingPhase !== 'GREEN_FLAG' && this.rollingPhase !== 'RACING';
    }
  }

  public dispose(): void {
    if (this.gantryGroup.parent) {
      this.gantryGroup.parent.remove(this.gantryGroup);
    }
    if (this.startZoneGroup.parent) {
      this.startZoneGroup.parent.remove(this.startZoneGroup);
    }
  }
}

export const GRID_POLE_DISTANCE_BEHIND_LINE_M = 8.0;
export const GRID_SLOT_STAGGER_M = 8.0;

export interface GridSpawnSample {
  distance: number;
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  normal: THREE.Vector3;
  binormal: THREE.Vector3;
  trackWidth: number;
}

export interface StaggeredGridSpawnResult {
  gridSlot: number;
  distanceBehindLineM: number;
  slotDistanceM: number;
  lateralOffsetM: number;
  sampleIndex: number;
  position: THREE.Vector3;
  yawRad: number;
  normal: THREE.Vector3;
}

export function computeSpawnQuaternion(
  yawRad: number,
  normal?: { x: number; y: number; z: number }
): THREE.Quaternion {
  const flatQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
  if (!normal) return flatQuat;

  const nLen = Math.hypot(normal.x, normal.y, normal.z);
  if (nLen <= 1e-4) return flatQuat;

  const ux = normal.x / nLen;
  const uy = normal.y / nLen;
  const uz = normal.z / nLen;
  if (uy <= 0.1) return flatQuat;

  const fx0 = Math.sin(yawRad);
  const fz0 = Math.cos(yawRad);
  const fDotU = fx0 * ux + fz0 * uz;
  let fx = fx0 - fDotU * ux;
  let fy = -fDotU * uy;
  let fz = fz0 - fDotU * uz;
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;

  const right = new THREE.Vector3(uy * fz - uz * fy, uz * fx - ux * fz, ux * fy - uy * fx);
  const up = new THREE.Vector3(ux, uy, uz);
  const fwd = new THREE.Vector3(fx, fy, fz);
  const basis = new THREE.Matrix4().makeBasis(right, up, fwd);
  return new THREE.Quaternion().setFromRotationMatrix(basis);
}

export function resolveGridSlotIndex(
  localPeerId: string,
  gridOrder?: string[],
  fallbackPeerIds?: string[]
): number {
  if (gridOrder && gridOrder.length > 0) {
    const idx = gridOrder.indexOf(localPeerId);
    if (idx !== -1) return idx;
  }
  if (fallbackPeerIds && fallbackPeerIds.length > 0) {
    const sorted = Array.from(new Set([localPeerId, ...fallbackPeerIds])).sort();
    const idx = sorted.indexOf(localPeerId);
    if (idx !== -1) return idx;
  }
  return 0;
}

export function computeStaggeredGridSpawn(
  samples: readonly GridSpawnSample[],
  totalLengthM: number,
  gridSlot: number,
  verticalClearanceM = 0.55
): StaggeredGridSpawnResult {
  if (samples.length === 0) {
    throw new Error('computeStaggeredGridSpawn requires non-empty centerline samples.');
  }

  const safeSlot = Math.max(0, Math.floor(gridSlot));
  const safeTotal = Math.max(1, totalLengthM);
  const distanceBehindLineM = GRID_POLE_DISTANCE_BEHIND_LINE_M + safeSlot * GRID_SLOT_STAGGER_M;
  const slotDistanceM = (((safeTotal - distanceBehindLineM) % safeTotal) + safeTotal) % safeTotal;

  const n = samples.length;
  let s0 = samples[0];
  let s1 = samples[0];
  let alpha = 0;
  let sampleIndex = 0;

  if (n >= 2) {
    const lastIdx = n - 1;
    if (slotDistanceM >= samples[lastIdx].distance) {
      s0 = samples[lastIdx];
      s1 = samples[0];
      const segLen = Math.max(0.01, safeTotal - s0.distance + s1.distance);
      alpha = THREE.MathUtils.clamp((slotDistanceM - s0.distance) / segLen, 0, 1);
      sampleIndex = alpha >= 0.5 ? 0 : lastIdx;
    } else if (slotDistanceM < samples[0].distance) {
      s0 = samples[lastIdx];
      s1 = samples[0];
      const segLen = Math.max(0.01, safeTotal - s0.distance + s1.distance);
      alpha = THREE.MathUtils.clamp((safeTotal - s0.distance + slotDistanceM) / segLen, 0, 1);
      sampleIndex = alpha >= 0.5 ? 0 : lastIdx;
    } else {
      let lo = 0;
      let hi = lastIdx - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (samples[mid].distance <= slotDistanceM) {
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      const idx = Math.max(0, Math.min(lastIdx - 1, lo - 1));
      s0 = samples[idx];
      s1 = samples[idx + 1];
      const segLen = Math.max(0.01, s1.distance - s0.distance);
      alpha = THREE.MathUtils.clamp((slotDistanceM - s0.distance) / segLen, 0, 1);
      sampleIndex = alpha >= 0.5 ? idx + 1 : idx;
    }
  }

  const interpPos = new THREE.Vector3().lerpVectors(s0.position, s1.position, alpha);
  const interpTangent = new THREE.Vector3().lerpVectors(s0.tangent, s1.tangent, alpha).normalize();
  const interpNormal = new THREE.Vector3().lerpVectors(s0.normal, s1.normal, alpha).normalize();
  const interpBinormal = new THREE.Vector3().lerpVectors(s0.binormal, s1.binormal, alpha).normalize();
  const interpTrackWidth = THREE.MathUtils.lerp(s0.trackWidth, s1.trackWidth, alpha);

  const latSign = safeSlot % 2 === 0 ? -1 : 1;
  const lateralMagnitude = Math.min(2.35, Math.max(1.85, interpTrackWidth * 0.5 - 1.9));
  const lateralOffsetM = latSign * lateralMagnitude;

  const position = interpPos
    .addScaledVector(interpBinormal, lateralOffsetM)
    .addScaledVector(interpNormal, verticalClearanceM);
  const yawRad = Math.atan2(interpTangent.x, interpTangent.z);

  return {
    gridSlot: safeSlot,
    distanceBehindLineM,
    slotDistanceM,
    lateralOffsetM,
    sampleIndex,
    position,
    yawRad,
    normal: interpNormal,
  };
}

export interface RollingGridSpawnResult extends StaggeredGridSpawnResult {
  rowIndex: number;
  column: 'left' | 'right';
  divisionIndex: number;
  initialSpeedMs: number;
  tangent: THREE.Vector3;
  slotOffsetFromLeaderM: number;
}

/**
 * Computes a 2x2 double-file multi-class rolling start spawn along the spline:
 * - 9.0 m row pitch inside each class (even = left, odd = right)
 * - Class separation buffer between divisions (85 m for 2 classes, 70 m for 3+ classes)
 * - Wrapped cleanly behind S/F at `profile.leaderSpawnBackM + slotOffsetFromLeaderM`
 */
export function computeRollingGridSpawn(
  samples: readonly GridSpawnSample[],
  totalLengthM: number,
  gridSlot: number,
  profile: RollingStartTrackProfile,
  divisions?: readonly string[],
  verticalClearanceM = 0.55
): RollingGridSpawnResult {
  if (samples.length === 0) {
    throw new Error('computeRollingGridSpawn requires non-empty centerline samples.');
  }
  const safeSlot = Math.max(0, Math.floor(gridSlot));
  const safeTotal = Math.max(1, totalLengthM);
  const distinctDivs = divisions ? new Set(divisions).size : 1;
  const classGapM = distinctDivs >= 3 ? Math.min(70, profile.classGapM) : profile.classGapM;

  let slotOffsetFromLeaderM = 0;
  let divisionIndex = 0;
  let slotInClass = 0;
  let prevDiv = divisions?.[0];

  for (let i = 0; i <= safeSlot; i++) {
    const curDiv = divisions?.[i];
    if (i > 0) {
      if (curDiv !== undefined && prevDiv !== undefined && curDiv !== prevDiv) {
        divisionIndex++;
        slotInClass = 0;
        slotOffsetFromLeaderM += classGapM;
      } else {
        slotInClass++;
        if (slotInClass % 2 === 0) slotOffsetFromLeaderM += 9.0;
      }
    }
    prevDiv = curDiv;
  }

  const rowIndex = Math.floor(slotInClass / 2);
  const column: 'left' | 'right' = slotInClass % 2 === 0 ? 'left' : 'right';
  const distanceBehindLineM = Math.min(safeTotal * 0.48, profile.leaderSpawnBackM + slotOffsetFromLeaderM);
  const slotDistanceM = (((safeTotal - distanceBehindLineM) % safeTotal) + safeTotal) % safeTotal;

  const n = samples.length;
  let s0 = samples[0];
  let s1 = samples[0];
  let alpha = 0;
  let sampleIndex = 0;
  if (n >= 2) {
    const lastIdx = n - 1;
    if (slotDistanceM >= samples[lastIdx].distance) {
      s0 = samples[lastIdx];
      s1 = samples[0];
      const segLen = Math.max(0.01, safeTotal - s0.distance + s1.distance);
      alpha = THREE.MathUtils.clamp((slotDistanceM - s0.distance) / segLen, 0, 1);
      sampleIndex = alpha >= 0.5 ? 0 : lastIdx;
    } else if (slotDistanceM < samples[0].distance) {
      s0 = samples[lastIdx];
      s1 = samples[0];
      const segLen = Math.max(0.01, safeTotal - s0.distance + s1.distance);
      alpha = THREE.MathUtils.clamp((safeTotal - s0.distance + slotDistanceM) / segLen, 0, 1);
      sampleIndex = alpha >= 0.5 ? 0 : lastIdx;
    } else {
      let lo = 0;
      let hi = lastIdx - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (samples[mid].distance <= slotDistanceM) lo = mid + 1;
        else hi = mid - 1;
      }
      const idx = Math.max(0, Math.min(lastIdx - 1, lo - 1));
      s0 = samples[idx];
      s1 = samples[idx + 1];
      const segLen = Math.max(0.01, s1.distance - s0.distance);
      alpha = THREE.MathUtils.clamp((slotDistanceM - s0.distance) / segLen, 0, 1);
      sampleIndex = alpha >= 0.5 ? idx + 1 : idx;
    }
  }

  const interpPos = new THREE.Vector3().lerpVectors(s0.position, s1.position, alpha);
  const interpTangent = new THREE.Vector3().lerpVectors(s0.tangent, s1.tangent, alpha).normalize();
  const interpNormal = new THREE.Vector3().lerpVectors(s0.normal, s1.normal, alpha).normalize();
  const interpBinormal = new THREE.Vector3().lerpVectors(s0.binormal, s1.binormal, alpha).normalize();
  const interpTrackWidth = THREE.MathUtils.lerp(s0.trackWidth, s1.trackWidth, alpha);

  const latSign = column === 'left' ? -1 : 1;
  const lateralMagnitude = Math.min(2.2, Math.max(1.75, interpTrackWidth * 0.5 - 1.95));
  const lateralOffsetM = latSign * lateralMagnitude;

  const position = interpPos
    .addScaledVector(interpBinormal, lateralOffsetM)
    .addScaledVector(interpNormal, verticalClearanceM);
  const yawRad = Math.atan2(interpTangent.x, interpTangent.z);

  return {
    gridSlot: safeSlot,
    distanceBehindLineM,
    slotDistanceM,
    lateralOffsetM,
    sampleIndex,
    position,
    yawRad,
    normal: interpNormal,
    rowIndex,
    column,
    divisionIndex,
    initialSpeedMs: profile.paceSpeedKmh / 3.6,
    tangent: interpTangent,
    slotOffsetFromLeaderM,
  };
}

export interface FlyingLapSplineSample extends GridSpawnSample {
  turnRate: number;
}

export interface FlyingLapSpawnPose {
  sampleIndex: number;
  spawnDistanceM: number;
  distanceBehindLineM: number;
  cornerEntryBehindLineM: number;
  prepStraightAheadM: number;
  prepStraightBehindM: number;
  initialSpeedMs: number;
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  normal: THREE.Vector3;
  yawRad: number;
}

/**
 * Selects an equal-footing flying-lap out-lap spawn on a genuine prep straight
 * 1-2 corners/complexes before Start/Finish (never mid-chicane or on a corner exit),
 * giving Lap 1 the exact same entry rhythm and speed potential as Lap 2+.
 */
export function computeFlyingLapSpawn(
  samples: readonly FlyingLapSplineSample[],
  totalLengthM: number,
  verticalClearanceM = 0.55,
  slotIndex = 0
): FlyingLapSpawnPose {
  if (samples.length === 0) {
    throw new Error('computeFlyingLapSpawn requires non-empty centerline samples.');
  }

  const n = samples.length;
  const avgStepM = Math.max(0.5, totalLengthM / n);
  const backDistOf = (idx: number) => totalLengthM - samples[idx].distance;

  // 1. Locate the final genuine corner exit before Start/Finish
  // (ignoring < 60 m S/F seam kinks and flat-out kinks via cascading turnRate thresholds)
  let finalCornerExitBackM = 120;
  for (const thresh of [0.032, 0.020, 0.014]) {
    let found = -1;
    for (let i = n - 1; i >= 0; i--) {
      const backM = backDistOf(i);
      if (backM < 60) continue;
      if (backM > Math.min(1100, totalLengthM * 0.35)) break;
      if (Math.abs(samples[i].turnRate) >= thresh) {
        found = backM;
        break;
      }
    }
    if (found !== -1) {
      finalCornerExitBackM = found;
      break;
    }
  }

  // 2. Measure contiguous straight runway ahead & behind any candidate sample
  const STRAIGHT_THRESH = 0.014;
  const maxStepLook = Math.ceil(500 / avgStepM);
  const straightRunAt = (idx: number) => {
    let aheadM = 0;
    for (let k = 0; k < maxStepLook; k++) {
      if (Math.abs(samples[(idx + k) % n].turnRate) >= STRAIGHT_THRESH) break;
      aheadM += avgStepM;
    }
    let behindM = 0;
    for (let k = 1; k < maxStepLook; k++) {
      if (Math.abs(samples[((idx - k) % n + n) % n].turnRate) >= STRAIGHT_THRESH) break;
      behindM += avgStepM;
    }
    return { aheadM, behindM, totalM: aheadM + behindM };
  };

  const minRequiredBackM = Math.max(280, finalCornerExitBackM + 110);
  const hasGenuineCornerBeforeSF = (idx: number): boolean => {
    for (let k = idx; k < n; k++) {
      const backM = backDistOf(k);
      if (backM < 55) break;
      if (Math.abs(samples[k].turnRate) >= 0.015) return true;
    }
    return false;
  };

  // 3. Cascading prep-straight quality tiers (closest real prep straight 1-2 corners back wins)
  const tiers = [
    {
      minTotal: 145,
      minAhead: 95,
      minBehind: 45,
      maxBackM: Math.min(1300, totalLengthM * 0.42),
      maxAheadPref: 185,
    },
    {
      minTotal: 100,
      minAhead: 65,
      minBehind: 30,
      maxBackM: Math.min(1420, totalLengthM * 0.45),
      maxAheadPref: 150,
    },
    {
      minTotal: 85,
      minAhead: 55,
      minBehind: 25,
      maxBackM: Math.min(1850, totalLengthM * 0.48),
      maxAheadPref: 140,
    },
  ];

  let chosenIdx = -1;
  for (const tier of tiers) {
    let bestScore = Infinity;
    let bestIdx = -1;

    for (let i = n - 1; i >= 0; i--) {
      const backM = backDistOf(i);
      if (backM < minRequiredBackM) continue;
      if (backM > tier.maxBackM) break;
      if (!hasGenuineCornerBeforeSF(i)) continue;

      const run = straightRunAt(i);
      if (
        run.totalM < tier.minTotal ||
        run.aheadM < tier.minAhead ||
        run.behindM < tier.minBehind
      ) {
        continue;
      }

      const idealAhead = Math.min(
        tier.maxAheadPref,
        Math.max(tier.minAhead + 15, run.totalM * 0.62)
      );
      const posPenalty = Math.abs(run.aheadM - idealAhead) * 1.3;
      const curvePenalty = Math.abs(samples[i].turnRate) * 20000;
      const score = backM * 0.55 + posPenalty + curvePenalty;

      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1) {
      chosenIdx = bestIdx;
      break;
    }
  }

  if (chosenIdx === -1) {
    let bestScore = Infinity;
    const maxFallback = Math.min(1850, totalLengthM * 0.48);
    for (let i = 0; i < n; i++) {
      const backM = backDistOf(i);
      if (backM < minRequiredBackM || backM > maxFallback) continue;
      const run = straightRunAt(i);
      const score = -run.totalM + Math.abs(samples[i].turnRate) * 20000 + backM * 0.25;
      if (score < bestScore) {
        bestScore = score;
        chosenIdx = i;
      }
    }
    if (chosenIdx === -1) {
      chosenIdx = Math.max(0, n - 1);
    }
  }

  // 4. Stagger multiplayer qualifying slots upstream along the straight without backing into the previous corner
  const chosenRun = straightRunAt(chosenIdx);
  const safeSlot = Math.max(0, Math.floor(slotIndex));
  const maxStraightStepsBack =
    chosenRun.behindM > 15
      ? Math.max(0, Math.floor((chosenRun.behindM - 15) / avgStepM))
      : safeSlot * 2;
  const staggerSteps =
    chosenRun.behindM > 15
      ? Math.min(safeSlot * 3, maxStraightStepsBack)
      : safeSlot * 2;
  const finalIdx = (((chosenIdx - staggerSteps) % n) + n) % n;
  const finalRun = straightRunAt(finalIdx);
  const sp = samples[finalIdx];

  // 5. Curvature-safe rolling speed
  let maxAhead = 0;
  for (let k = 0; k <= 12; k++) {
    const tr = Math.abs(samples[(finalIdx + k) % n].turnRate);
    if (tr > maxAhead) maxAhead = tr;
  }
  const initialSpeedMs = Math.min(40.0, Math.max(24.0, 42.0 - maxAhead * 650.0));
  const normal = sp.normal.clone().normalize();
  const tangent = sp.tangent.clone().normalize();
  const position = sp.position.clone().addScaledVector(normal, verticalClearanceM);
  const yawRad = Math.atan2(tangent.x, tangent.z);

  return {
    sampleIndex: finalIdx,
    spawnDistanceM: sp.distance,
    distanceBehindLineM: backDistOf(finalIdx),
    cornerEntryBehindLineM: finalCornerExitBackM,
    prepStraightAheadM: Math.round(finalRun.aheadM),
    prepStraightBehindM: Math.round(finalRun.behindM),
    initialSpeedMs,
    position,
    tangent,
    normal,
    yawRad,
  };
}
