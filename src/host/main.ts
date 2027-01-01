import { roadLighting } from './render/road-lighting';
import { flashPulse } from './gameplay/headlight-flash';
import { FieldBatch } from './render/field-batches';
import { isSpaSpecCircuit, usesDetailedSurface } from './gameplay/nurburgring-ai';
import { qualifyingSeconds } from './gameplay/qualifying-clock';
import * as THREE from 'three';
import { PhysicsWorld } from './physics/world';
import { RaycastVehicle } from './physics/raycast-vehicle';
import { RenderStage } from './render/stage';
import { SkidpadArena } from './render/arena';
import { CarMeshRig } from './render/car-mesh';
import { DynamicCameraController, CameraViewMode } from './render/cockpit-cam';
import { RearViewMirrorRenderer } from './render/cockpit/rear-view-mirror';
import { HostHud } from './render/hud';
import { EngineAudioSynth } from './audio/engine-synth';
import { CarProfile, CarSetup, SteeringInputMode, TrackMode, WeatherCondition } from '../common/types';
import {
  computeSetupPerformanceMetrics,
  createDefaultCarSetup,
  sanitizeCarSetup,
} from '../common/car-setup';
import './ui/car-setup-modal.css';
import { CarSetupModal } from './ui/car-setup-modal';
import { VehicleRegistry } from '../common/vehicle-registry';
import { getCarContent, getTrackContent, isDevOnlyTrack, isTrackUnderDevelopment } from '../common/content-registry';
import { compactGhostTrajectory, isDeveloperTag } from '../common/auth/driver-types';
import { DriverRaceTimingUpdate, RaceTimingSnapshot } from '../common/protocol';
import { NordschleifeCenterline } from './streaming/centerline';
import { NordschleifeChunkStreamer } from './streaming/chunk-streamer';
import { TrackLapTimer, LapTelemetry } from './streaming/lap-timer';
import { createTrackSurfaceResolver } from './streaming/track-surface-resolver';
import { FloatingOriginManager } from './streaming/floating-origin';
import { loadCircuitRuntimeAssets, loadEifelTerrainAssets } from './streaming/circuit-loader';
import { CircuitTerrain } from './render/terrain';
import { DemGrid, sampleDem } from '../common/circuit-registry';
import { ShowroomStage } from './render/showroom-stage';
import { resolveVehicleProfile } from '../common/vehicle-bop';
import { applyQualifyingOrder, sharedGrid, type Grid } from './gameplay/ai-grid';
import { captureField } from './gameplay/shared-field';
import { beyondTrack, referenceClock } from './gameplay/solo-rules';
import { AiTrack } from './gameplay/ai-track';
import { fieldProxy } from './render/field-proxy';
import { opponentTemplate } from './render/opponent-lod';
import { loadVehicleTemplate } from './render/vehicle-model-cache';
import { MainMenu } from './ui/main-menu';
import { PRESET_LIVERIES } from './render/livery-system';
import { StadiumAssets } from './render/stadium-assets';
import { CircuitArchitecture } from './render/circuit-architecture';
import { TracksideAssetsManager } from './render/trackside-assets';
import { PitLaneManager, pitSeries } from './gameplay/pit-manager';
import type { CircuitFeatures } from '../common/circuit-features';
import { CompetitionField, RaceFlagStatus } from './gameplay/competition-field';
import { TrackDryingLine } from './physics/drying-line';
import { EnvironmentManager } from './render/environment-manager';
import { GhostCarManager } from './gameplay/ghost-car';
import { StagedGridPose, WebRTCMultiplayerLobby } from './net/webrtc-lobby';
import {
  RaceProcedureDirector,
  computeFlyingLapSpawn,
  computeRollingGridSpawn,
  computeSpawnQuaternion,
  computeStaggeredGridSpawn,
  getRollingStartProfile,
  resolveGridSlotIndex,
  resolveStartFormat,
  usesFlyingLapStart,
  type StartFormat,
  type StartFormatPreference,
} from './gameplay/race-start';
import { WrongWayMonitor } from './gameplay/wrong-way';
import {
  ZERO_SLIPSTREAM,
  computeMultiplayerSlipstream,
  resolvePeerVehicleContacts,
} from './physics/multiplayer-physics';
import {
  RemoteCarRig,
  REMOTE_FLAG_BRAKE_LIGHTS,
  REMOTE_FLAG_HEADLIGHTS,
  REMOTE_FLAG_FLASH,
  REMOTE_FLAG_BURST,
} from './render/remote-car-rig';
import { DriverManager, EntryGhostPayload } from './auth/driver-manager';
import { LeaderboardModal } from './ui/leaderboard-modal';
import { DriverProfileModal } from './ui/driver-profile-modal';
import { SettingsModal } from './ui/settings-modal';
import { ChatPanel } from './ui/chat-panel';
import { CustomizationModal } from './ui/customization-modal';
import { ShopModal } from './ui/shop-modal';
import { AdminDashboardModal } from './ui/admin-dashboard-modal';
import { RaceResultsModal } from './ui/race-results-modal';
import { ReleaseNotesModal } from './ui/release-notes-modal';
import { KeyboardSteeringFilter } from './physics/keyboard-steering';
import { InputCategory } from '../common/auth/driver-types';
import { GraphicsSettings, GraphicsSettingsManager } from './render/graphics-settings';

export enum AppState {
  SHOWROOM = 'SHOWROOM',
  LOADING = 'LOADING',
  RACING = 'RACING',
}

export { TrackMode, RaceFlagStatus };

class HostApplication {
  // Application State Machine (Showroom Turntable vs Racing Track)
  public appState: AppState = AppState.SHOWROOM;
  private raceStartGeneration = 0;
  private loadingScreenEl: HTMLElement | null = null;
  private loadingLabelEl: HTMLElement | null = null;
  private loadingBarEl: HTMLElement | null = null;
  private loadingPercentEl: HTMLElement | null = null;
  private showroomStage!: ShowroomStage;
  private mainMenu!: MainMenu;
  private selectedLiveryIndex = 0;
  private selectedCarNumber = '80';
  private selectedVehicleId = 'porsche_911_rsr_19_992';
  private carProfile!: CarProfile;

  // Racing physics & rendering components
  private physicsWorld = new PhysicsWorld();
  private vehicle?: RaycastVehicle;
  private stage!: RenderStage;
  public arena!: SkidpadArena;
  public carMesh?: CarMeshRig;
  private cameraCtrl?: DynamicCameraController;
  private hud!: HostHud;
  private audio = new EngineAudioSynth();
  private rearViewMirror = new RearViewMirrorRenderer();

  // Track mode & Nordschleife streaming (Phase 2 default)
  public currentTrack: TrackMode = TrackMode.NORDSCHLEIFE;
  public centerline?: NordschleifeCenterline;
  public streamer?: NordschleifeChunkStreamer;
  public terrain?: CircuitTerrain;
  private activeDem?: DemGrid;
  private activeMinTrackY = 315.0;
  private activeTerrainKey = '';
  public lapTimer?: TrackLapTimer;
  private limitsLine?: AiTrack;
  private readonly limitsRight = new THREE.Vector3();
  public originManager?: FloatingOriginManager;
  private lastSampleIndex = 0;
  private currentLandmarkName = 'T13 / Antoniusbuche (Start/Finish)';
  private latestLapTelemetry?: LapTelemetry;
  public competitionField = new CompetitionField();
  private aiRigs: RemoteCarRig[] = [];
  private fieldShadows?: THREE.InstancedMesh;
  private denseTraffic=false;
  private readonly shadowPose=new THREE.Matrix4();
  private readonly shadowOffset=new THREE.Vector3();
  private readonly fieldFrustum=new THREE.Frustum();
  private readonly fieldProjection=new THREE.Matrix4();
  private readonly prepareMirrorField=(camera: THREE.Camera)=>this.prepareFieldView(camera,true);
  private prepareFieldView(camera: THREE.Camera, mirror=false) {
    if (!this.fieldBatches.size) return;
    camera.updateWorldMatrix(true,false);
    this.fieldFrustum.setFromProjectionMatrix(this.fieldProjection.multiplyMatrices(
      camera.projectionMatrix,camera.matrixWorldInverse));
    const quality=this.graphicsSettings.getActiveProfile().qualityPreset;
    const compact=quality==='performance' || this.denseTraffic ||
      this.stage.postProcessing.budget.scale <= .76;
    const range=mirror ? (compact ? 11 : 16) : this.denseTraffic ? 32 : compact ? 40 : quality==='high' ? 72 : 95;
    for (const batch of this.fieldBatches.values()) batch.flush(this.fieldFrustum,mirror,camera.position,range);
  }

  private fieldBatches = new Map<string,FieldBatch>();
  private batchForCar: (FieldBatch | undefined)[] = [];
  private aiModelOffsetsY: number[] = [];
  private radarDotsScratch: Array<{ x: number; z: number; color: string; number: string }> = [];
  private proximityOpponentsScratch: Array<{ x: number; z: number; yawRad?: number; color?: string }> = [];
  private prevStepVelX = 0;
  private prevStepVelZ = 0;
  private hasPrevStepVel = false;
  private collisionRay?: import('@dimforge/rapier3d-compat').Ray;
  private pushRay?: import('@dimforge/rapier3d-compat').Ray;
  private aiBasis = new THREE.Matrix4();
  private aiSide = new THREE.Vector3();
  private stadiumAssets?: StadiumAssets;
  private circuitArchitecture?: CircuitArchitecture;
  public tracksideAssets?: TracksideAssetsManager;
  private activeCircuitFeatures?: CircuitFeatures;
  public pitManager!: PitLaneManager;

  // Phase 3 Advanced Motorsport Subsystems
  public dryingLine = new TrackDryingLine(20832.0, 256, 7);
  public environmentManager!: EnvironmentManager;
  public ghostCarManager!: GhostCarManager;
  public webrtcLobby!: WebRTCMultiplayerLobby;
  private lastLapCountForGhost = 0;
  private soloGhostPlaybackEnabled = true;
  private qualifyingTimedLapStarted = false;
  private pendingRaceAfterQuali?: {
    track: TrackMode;
    liveryIndex: number;
    carNumber: string;
    weather?: WeatherCondition;
    timeOfDayHours?: number;
    lapCount: number;
    vehicleId: string;
    timeScale?: number;
    baseGrid?: Grid;
    startPreference?: StartFormatPreference;
  };
  private seededQualiGrid?: Grid;
  private soloQualiFinalized = false;
  private fieldFrameAccumulatorMs = 0;
  private activeStartFormat: StartFormat = 'standing_f1_5lights';
  private rollingTargetOffsetM = 0;
  private rollingJumpNotified = false;

  // Phase 4 Race Procedures, Start Sequences & Track Recovery
  public raceDirector?: RaceProcedureDirector;
  private sessionLapCount = 3;
  private sessionMode = 'standard';
  private raceClockStartMs: number | null = null;
  private raceFinishTimeMs: number | null = null;
  private localRaceFinished = false;
  private lastContactNotice=-Infinity;
  private perfWindowStart=0;
  private mirrorCaptures = 0;
  private readonly mirrorHiddenSectors: THREE.Object3D[] = [];
  private perfPeak={frame:0,physics:0,field:0,chunk:0,mirror:0,render:0};
  private timingUpdateAccumulatorMs = 0;
  private completedLapTimesMs: number[] = [];
  private shownRaceResultSessionId: string | null = null;
  private lastGridOrder: string[] | undefined;
  private ghostInvulnerableTimer = 0;
  private activeChallengeGhost: EntryGhostPayload | null = null;

  // Phase I Driver Identity, Leaderboard & Persistence Subsystems
  public driverManager = new DriverManager();
  public leaderboardModal!: LeaderboardModal;
  public driverProfileModal!: DriverProfileModal;
  public chatPanel!: ChatPanel;
  public customizationModal!: CustomizationModal;
  public shopModal!: ShopModal;
  public adminDashboardModal!: AdminDashboardModal;
  public settingsModal!: SettingsModal;
  public carSetupModal!: CarSetupModal;
  private raceResultsModal!: RaceResultsModal;
  private releaseNotesModal!: ReleaseNotesModal;
  private activeSetupsByCar = new Map<string, CarSetup>();
  private activeSetupLabelsByCar = new Map<string, string>();
  public graphicsSettings = new GraphicsSettingsManager();
  private rolloverTimer = 0;
  private offTrackStuckTimer = 0;
  private spawnGraceTimer = 0;
  private wrongWayMonitor = new WrongWayMonitor();
  private isWrongWayActive = false;
  private isCurrentlyInPitLane = false;
  private lastKnownCredits: number | null = null;
  private minimapUpdateAccum = 999;
  private radarUpdateAccum = 999;
  private lastMinimapMode: 'gps_heading' | 'full_track' = 'gps_heading';
  private lastRadarWasHidden = false;

  // Reusable per-frame scratch vectors (zero heap allocations in render loop)
  private camForwardScratch = new THREE.Vector3();
  private shadowDirScratch = new THREE.Vector3();
  private carForwardScratch = new THREE.Vector3();
  private carPosScratch = new THREE.Vector3();
  private carQuatScratch = new THREE.Quaternion();
  private carVelScratch = new THREE.Vector3();
  private carUpScratch = new THREE.Vector3();
  private peerPosScratch = new THREE.Vector3();
  private prevChassisPos = new THREE.Vector3();
  private prevChassisQuat = new THREE.Quaternion();
  private currChassisPos = new THREE.Vector3();
  private currChassisQuat = new THREE.Quaternion();
  private renderChassisPos = new THREE.Vector3();
  private renderChassisQuat = new THREE.Quaternion();
  private hasPrevChassisPose = false;

  // Keyboard input state
  private keyState = {
    up: false,
    down: false,
    left: false,
    right: false,
    rearView: false,
    handbrake: false,
    clutch: false,
  };
  private keyboardSteer = 0;
  private keyboardSteeringFilter = new KeyboardSteeringFilter();
  private steeringInputMode: SteeringInputMode = 'keyboard';
  private manualTransmission = false;
  private lastClutchHintTimeMs = 0;
  private freeLookPointerId: number | null = null;
  private freeLookLastX = 0;
  private freeLookLastY = 0;

  // Frame timing & FPS
  private lastFrameTime = performance.now();
  private frameCount = 0;
  private lastFpsUpdateTime = performance.now();
  private currentFps = 60;
  private cs2PeakFrameMs = 0;
  private cs2MaxEl: HTMLElement | null = null;
  private cs2FpsEl: HTMLElement | null = null;
  private cs2PingEl: HTMLElement | null = null;
  private cs2DownEl: HTMLElement | null = null;
  private cs2UpEl: HTMLElement | null = null;

  // Physics fixed timestep accumulator (240 Hz)
  private physicsAccumulator = 0;
  private readonly fixedDt = 1.0 / 240.0;

  // 0-100 & 0-200 km/h sprint & top speed tracking
  private sprintStartTime: number | null = null;
  private sprintResult: number | null = null;
  private sprint200Result: number | null = null;
  private isSprintTracking = false;
  private sessionMaxSpeed = 0;
  private lapMaxSpeedKmh = 0;

  async start(): Promise<void> {
    console.log('Initializing Full of Water Host...');
    this.setLoading(true, 'INITIALIZING SIMULATION', 0.06);

    // 1. Initialize Rapier 3D physics
    await this.physicsWorld.init();
    this.setLoading(true, 'LOADING VEHICLE PROFILE', 0.24);

    // 2. Fetch or load vehicle profile
    this.carProfile = await this.loadCarProfile(this.selectedVehicleId);
    this.setLoading(true, 'PREPARING GARAGE', 0.52);

    // 3. Setup Three.js rendering stage
    const canvasContainer = document.getElementById('canvas-container');
    if (!canvasContainer) throw new Error('Missing #canvas-container');
    this.stage = new RenderStage(canvasContainer);

    // 4. Create Skidpad Arena (mesh & physics colliders); defer heavy track terrain until startRace()
    this.arena = new SkidpadArena(this.stage.scene, this.physicsWorld.world, this.physicsWorld.rapier);
    this.arena.setEnabled(false);

    // 5. Initialize Interactive 3D Swivel Showroom Turntable Stage
    this.showroomStage = new ShowroomStage(canvasContainer);
    this.showroomStage.setEnabled(true);

    // 6. Initialize Phase I Online Modals & Dedicated Sim-Racing Main Menu UI
    const menuContainer = document.getElementById('menu-container');
    if (!menuContainer) throw new Error('Missing #menu-container');

    this.leaderboardModal = new LeaderboardModal(menuContainer, {
      driverManager: this.driverManager,
      onRaceGhost: async (entry) => {
        if (this.isMultiplayerSession()) {
          this.hud.showNotification('GHOST RACING IS ONLY AVAILABLE IN SOLO TIME TRIAL');
          return false;
        }
        const ghostData = await this.driverManager.fetchEntryGhost(entry.circuitId, entry.id);
        if (!ghostData || !ghostData.keyframes || ghostData.keyframes.length < 2) {
          this.hud.showNotification('NO GHOST AVAILABLE FOR THIS LAP');
          return false;
        }
        if (this.isMultiplayerSession()) return false;
        this.activeChallengeGhost = ghostData;
        this.soloGhostPlaybackEnabled = true;
        this.leaderboardModal.close();
        const validWeathers = new Set<WeatherCondition>([
          'clear',
          'partly_cloudy',
          'overcast',
          'drizzle',
          'light_rain',
          'heavy_rain',
          'storm',
          'fog',
          'snow',
          'dynamic',
        ]);
        const targetWeather: WeatherCondition = validWeathers.has(entry.weather as WeatherCondition)
          ? (entry.weather as WeatherCondition)
          : 'clear';
        void this.startRace(
          entry.circuitId as TrackMode,
          this.mainMenu.getSelectedLiveryIndex(),
          this.mainMenu.getSelectedCarNumber(),
          targetWeather,
          this.mainMenu.getSelectedTimeOfDay(),
          99,
          'time_attack',
          undefined,
          undefined,
          this.mainMenu.getSelectedCarId()
        );
        return true;
      },
    });

    this.chatPanel = new ChatPanel(menuContainer, {
      driverManager: this.driverManager,
      getRoomCode: () => this.webrtcLobby?.getRoomCode() || '',
      isRoomAvailable: () => this.webrtcLobby?.isConnectedToRoom() ?? false,
    });

    this.customizationModal = new CustomizationModal(menuContainer, {
      driverManager: this.driverManager,
    });

    this.shopModal = new ShopModal(menuContainer, {
      driverManager: this.driverManager,
    });

    this.adminDashboardModal = new AdminDashboardModal(menuContainer, {
      driverManager: this.driverManager,
    });

    this.driverProfileModal = new DriverProfileModal(menuContainer, {
      driverManager: this.driverManager,
      onOpenCustomization: () => this.customizationModal.open(),
      onOpenShop: () => this.shopModal.open(),
      onOpenAdmin: () => this.adminDashboardModal.open(),
    });

    this.releaseNotesModal = new ReleaseNotesModal(document.body);

    this.driverManager.onSocialChange = (social) => {
      const credits = social?.wallet.credits || 0;
      if (this.lastKnownCredits !== null && credits > this.lastKnownCredits && this.hud) {
        this.hud.showNotification(`+${(credits - this.lastKnownCredits).toLocaleString()} CREDITS EARNED`);
      }
      this.lastKnownCredits = credits;
      this.mainMenu?.updateWalletUI();
    };

    this.pitManager = new PitLaneManager({
      onPenalty: (ev) => {
        this.hud?.showNotification(ev.message);
        if (this.vehicle && !ev.isQualifyingInvalidation && !this.localRaceFinished && this.raceClockStartMs!==null)
          this.vehicle.condition.penalty+=ev.seconds;
        if (ev.isQualifyingInvalidation) {
          this.lapTimer?.invalidateCurrentLap();
        }
      },
      onServiceComplete: (plan) => {
        if (!this.vehicle) return;
        if (plan.changeTires) {
          this.vehicle.setTireCompound(plan.compound);
          this.carMesh?.setTireCompound(plan.compound);
        }
        const targetFuel =
          plan.refuelLiters > 0
            ? Math.min(this.vehicle.fuelCapacityLiters, this.vehicle.fuelLiters + plan.refuelLiters)
            : undefined;
        this.vehicle.serviceCar(plan.changeTires, targetFuel, plan.repairAndCool);
        this.hud.setPitPlan(this.pitManager.updatePlan({repairSeconds:this.vehicle.condition.repairSeconds}));
        this.hud?.showNotification('PIT SERVICE COMPLETE — GO GO GO');
      },
    });

    this.settingsModal = new SettingsModal(menuContainer, {
      audio: this.audio,
      graphicsSettings: this.graphicsSettings,
      onGraphicsChange: (settings) => this.applyGraphicsSettings(settings),
      getGameplayState: () => {
        const activeSetup = this.getActiveSetupForCar(this.selectedVehicleId);
        return {
          manualTransmission: this.manualTransmission,
          absEnabled: this.vehicle ? this.vehicle.assists.getAbsEnabled() : activeSetup.absEnabled,
          tcLevel: this.vehicle ? this.vehicle.assists.getTcLevel() : activeSetup.tcLevel,
          cameraMode: this.cameraCtrl?.mode.toUpperCase() ?? 'COCKPIT',
          autoPitLimiter: this.pitManager.isAutoPitLimiterEnabled(),
        };
      },
      onToggleManualTransmission: () => this.toggleManualTransmission(),
      onSetAbsEnabled: (enabled) => {
        const profileId = VehicleRegistry.getVehicle(this.selectedVehicleId).id;
        const cur = this.getActiveSetupForCar(profileId);
        const nextAbsLevel = enabled ? (cur.absLevel > 0 ? cur.absLevel : 8) : 0;
        const nextSetup = { ...cur, absEnabled: enabled, absLevel: nextAbsLevel };
        this.setActiveSetupForCar(profileId, nextSetup, this.activeSetupLabelsByCar.get(profileId) || 'CUSTOM');
        if (this.vehicle) {
          this.vehicle.applySetup({ absEnabled: enabled, absLevel: nextAbsLevel });
        }
      },
      onSetTcLevel: (level) => {
        const clamped = Math.max(0, Math.min(10, Math.round(level)));
        const profileId = VehicleRegistry.getVehicle(this.selectedVehicleId).id;
        const cur = this.getActiveSetupForCar(profileId);
        const nextSetup = { ...cur, tcLevel: clamped };
        this.setActiveSetupForCar(profileId, nextSetup, this.activeSetupLabelsByCar.get(profileId) || 'CUSTOM');
        if (this.vehicle) {
          this.vehicle.applySetup({ tcLevel: clamped });
        }
      },
      onToggleAutoPitLimiter: () => {
        const on = this.pitManager.toggleAutoPitLimiter();
        this.hud?.showNotification(on ? 'AUTO PIT LIMITER: ON (THROTTLE CUT)' : 'AUTO PIT LIMITER: OFF (MANUAL [L])');
      },
      onCycleCamera: () => this.cameraCtrl?.cycleView(),
      onRecenterCamera: () => this.cameraCtrl?.recenterFreeLook(),
      getSessionInfo: () => {
        const inRace = this.appState === AppState.RACING;
        const isMultiplayer = this.webrtcLobby?.isConnectedToRoom() ||
          (this.webrtcLobby?.getPaddockRoster().length ?? 0) > 1;
        return {
          title: inRace ? this.getTrackDisplayName(this.currentTrack) : 'SHOWROOM',
          detail: inRace
            ? `${this.sessionMode.toUpperCase()} • ${this.sessionLapCount} LAP${this.sessionLapCount === 1 ? '' : 'S'}`
            : 'No active race session',
          inRace,
          isMultiplayer,
        };
      },
      onRestartSession: () => {
        this.restartCurrentSession();
      },
      onLeaveSession: () => {
        this.settingsModal.close();
        this.leaveRaceToMenu();
      },
    });

    this.carSetupModal = new CarSetupModal(menuContainer, {
      driverManager: this.driverManager,
      getActiveProfile: () =>
        this.appState === AppState.RACING && this.vehicle
          ? this.vehicle.profile
          : VehicleRegistry.getVehicle(this.selectedVehicleId),
      getCurrentSetup: () => this.getActiveSetupForCar(this.selectedVehicleId),
      onApplySetup: (setup, activeLabel) => {
        this.setActiveSetupForCar(this.selectedVehicleId, setup, activeLabel || 'CUSTOM');
        this.mainMenu?.updateCarSetupUI();
        if (this.appState === AppState.SHOWROOM) {
          this.showroomStage.setTireCompound(setup.tireCompound);
        }
        if (this.appState === AppState.RACING && this.vehicle) {
          const {fuelLoadL, tireCompound, ...tuning} = setup;
          this.vehicle.applySetup(['quick_race','race','standard'].includes(this.sessionMode) ? tuning : setup);
          this.carMesh?.setTireCompound(this.vehicle.getSetup().tireCompound);
          this.hud.showNotification(`SETUP APPLIED: ${(activeLabel || 'CUSTOM').toUpperCase()}`);
        }
      },
    });

    this.loadPersistedActiveSetups();

    this.raceResultsModal = new RaceResultsModal(menuContainer, {
      isMultiplayer: () => this.webrtcLobby.isConnectedToRoom() || this.webrtcLobby.getPaddockRoster().length > 1,
      onStartRaceFromQuali: () => this.startRaceFromSoloQualifying(),
      onRestart: () => {
        this.raceResultsModal.close();
        this.startRace(
          this.currentTrack,
          this.selectedLiveryIndex,
          this.selectedCarNumber,
          undefined,
          undefined,
          this.sessionLapCount,
          this.sessionMode,
          this.lastGridOrder, undefined, undefined, undefined, this.competitionField.grid
        );
      },
      onContinue: () => {
        this.raceResultsModal.close();
        this.leaveRaceToMenu();
      },
    });

    this.driverManager.onAuthChange = () => {
      this.mainMenu.updateDriverUI();
      if (this.webrtcLobby) {
        this.webrtcLobby.setDriverTag(this.driverManager.getDriverTag());
        this.webrtcLobby.setDeveloperAccess(this.isDeveloperAccount());
      }
      if (this.appState === AppState.SHOWROOM) {
        this.showroomStage.setTrackPreview(this.mainMenu.getSelectedTrack());
      }
    };

    this.mainMenu = new MainMenu(menuContainer, {
      onStartRace: (trackId, liveryIdx, carNumber, weather, timeOfDay, lapCount, mode, vehicleId, timeScale, aiPreview, runQualifying, startPreference) => {
        if (runQualifying && isSpaSpecCircuit(trackId) && mode === 'quick_race') {
          this.pendingRaceAfterQuali = {
            track: trackId,
            liveryIndex: liveryIdx,
            carNumber,
            weather,
            timeOfDayHours: timeOfDay,
            lapCount,
            vehicleId,
            timeScale,
            baseGrid: aiPreview,
            startPreference,
          };
          this.seededQualiGrid = undefined;
          return this.startRace(trackId, liveryIdx, carNumber, weather, timeOfDay, lapCount, 'qualifying', undefined, undefined, vehicleId, timeScale, aiPreview, startPreference);
        }
        this.pendingRaceAfterQuali = undefined;
        this.seededQualiGrid = undefined;
        return this.startRace(trackId, liveryIdx, carNumber, weather, timeOfDay, lapCount, mode, undefined, undefined, vehicleId, timeScale, aiPreview, startPreference);
      },
      onLiveryChanged: (idx, carNumber) => {
        this.selectedLiveryIndex = idx;
        this.selectedCarNumber = carNumber;
        this.showroomStage.setLivery(idx);
        this.showroomStage.setCarNumber(carNumber);
      },
      onTireCompoundChanged: (compound, vehicleId) => {
        const targetId = VehicleRegistry.getVehicle(vehicleId || this.selectedVehicleId).id;
        const nextSetup: CarSetup = {
          ...this.getActiveSetupForCar(targetId),
          tireCompound: compound,
        };
        this.setActiveSetupForCar(targetId, nextSetup, this.activeSetupLabelsByCar.get(targetId) || 'CUSTOM');
        this.showroomStage.setTireCompound(compound);
        this.mainMenu?.updateCarSetupUI(targetId);
      },
      getActiveTireCompound: (vehicleId) =>
        this.getActiveSetupForCar(vehicleId || this.selectedVehicleId).tireCompound,
      onCarChanged: (vehicleId) => {
        this.selectedVehicleId = VehicleRegistry.getVehicle(vehicleId).id;
        this.showroomStage.setVehicleId(this.selectedVehicleId);
        this.showroomStage.setTireCompound(this.getActiveSetupForCar(this.selectedVehicleId).tireCompound);
        this.webrtcLobby.setVehicleId(this.selectedVehicleId);
        this.mainMenu.updateCarSetupUI();
      },
      onCarPreviewChanged: (vehicleId) => {
        if (getCarContent(vehicleId).status === 'available') {
          this.showroomStage.setVehicleId(vehicleId);
          this.showroomStage.setTireCompound(this.getActiveSetupForCar(vehicleId).tireCompound);
        }
      },
      onCarNumberChanged: (carNumber) => {
        this.selectedCarNumber = carNumber;
        this.showroomStage.setCarNumber(carNumber);
      },
      onStageModeChanged: (mode) => {
        this.showroomStage.setStageMode(mode);
      },
      onLandingFramingChanged: (centered) => {
        this.showroomStage.setCenteredCarFraming(centered);
      },
      onTrackPreviewChanged: (trackId) => {
        this.showroomStage.setTrackPreview(trackId);
      },
      onModePreviewChanged: (modeId) => {
        this.showroomStage.setModePreview(modeId);
      },
      onConditionsPreviewChanged: (weather, timeOfDayHours) => {
        this.showroomStage.setConditionsPreview(weather, timeOfDayHours);
      },
      onTrackCameraControl: (action) => {
        if (action === 'rotate_left') {
          this.showroomStage.rotateTrackBy(-0.55);
        } else if (action === 'rotate_right') {
          this.showroomStage.rotateTrackBy(0.55);
        } else if (action === 'reset') {
          this.showroomStage.resetTrackView();
        } else if (action === 'toggle_pause') {
          this.showroomStage.setTrackMotionPaused(!this.showroomStage.isTrackMotionPaused());
        }
      },
      onOpenMultiplayer: () => {
        this.webrtcLobby.openModal();
      },
      onCreateMultiplayerRoom: () => {
        this.webrtcLobby.createAndJoinNewRoom();
      },
      onJoinMultiplayerRoom: (roomCode: string) => {
        this.webrtcLobby.setIsHost(false);
        this.webrtcLobby.joinSignalingRoom(roomCode);
      },
      onRefreshPublicRooms: () => this.webrtcLobby.refreshPublicRooms(),
      onUpdateLobbyConfig: (patch) => {
        this.webrtcLobby.updateLobbyConfig(patch);
      },
      getLobbyConfig: () => this.webrtcLobby.lobbyConfig,
      onOpenLeaderboard: () => {
        const targetTrack =
          this.appState === AppState.SHOWROOM
            ? this.mainMenu.getSelectedTrack()
            : this.currentTrack;
        this.leaderboardModal.open(targetTrack);
      },
      onOpenDriverProfile: () => {
        this.driverProfileModal.open();
      },
      onOpenChat: () => this.openChat(),
      onOpenShop: () => this.shopModal.open(),
      onOpenCustomization: () => this.customizationModal.open(),
      onOpenAdmin: () => this.adminDashboardModal.open(),
      onOpenSettings: () => {
        this.settingsModal.open();
      },
      onOpenCarSetup: () => {
        if (this.appState !== AppState.SHOWROOM) return;
        void this.carSetupModal.open();
      },
      getActiveSetupSummary: (vehicleId?: string) =>
        this.getActiveSetupSummary(vehicleId || this.selectedVehicleId),
      driverManager: this.driverManager,
      onLeavePaddock: () => {
        void this.webrtcLobby.leaveRoom();
      },
      onPaddockReadyToggle: () => this.webrtcLobby.toggleLocalReady(),
      onPaddockStartQuali: () => this.webrtcLobby.launchHostQualifying(),
      onPaddockStartRace: () => this.webrtcLobby.launchHostRace(),
      onPaddockCustomization: (cust) => {
        if (cust.vehicleId) {
          this.selectedVehicleId = VehicleRegistry.getVehicle(cust.vehicleId).id;
          this.showroomStage.setVehicleId(this.selectedVehicleId);
        }
        this.selectedLiveryIndex = cust.liveryIndex;
        this.selectedCarNumber = cust.carNumber;
        this.showroomStage.setLivery(cust.liveryIndex);
        this.showroomStage.setCarNumber(cust.carNumber);
        this.webrtcLobby.broadcastCustomization(cust);
      },
      onOpenLobbySettings: () => {
        this.webrtcLobby.openModal();
      },
    });

    this.showroomStage.setOnTrackPinsProjected((pins) => {
      this.mainMenu.updateTrackHologramPins(pins);
    });
    this.showroomStage.setTrackPreview(this.mainMenu.getSelectedTrack());
    this.showroomStage.setModePreview(this.mainMenu.getSelectedMode());
    this.showroomStage.setConditionsPreview(
      this.mainMenu.getSelectedWeather(),
      this.mainMenu.getSelectedTimeOfDay()
    );
    this.showroomStage.setStageMode(this.mainMenu.getActiveStageMode());
    this.showroomStage.setTireCompound(this.getActiveSetupForCar(this.selectedVehicleId).tireCompound);

    // 7. HUD with Minimap Radar (Hidden during Showroom mode)
    const hudContainer = document.getElementById('hud-root');
    if (!hudContainer) throw new Error('Missing #hud-root');
    this.hud = new HostHud(hudContainer);
    this.hud.setDriverManager(this.driverManager);
    this.mountCs2TelemetryHud();
    this.hud.onOpenSettings = () => this.settingsModal.open();
    this.hud.onOpenChat = () => this.openChat();
    this.hud.onSkipQualifying = () => this.skipOrFinishQualifying();
    this.hud.onPaintCycle = () => {
      if (this.carMesh) {
        const name = this.carMesh.cyclePaintColor();
        this.selectedLiveryIndex = this.carMesh.liveryIndex;
        return name;
      }
      return '';
    };
    this.hud.onCycleWeather = () => {
      const env = this.environmentManager.cycleWeather();
      this.dryingLine.setRainIntensity(env.rainIntensity);
      this.dryingLine.setSnowIntensity(env.snowIntensity ?? 0);
      this.hud.showNotification(`🌦️ Weather: ${this.environmentManager.formatWeatherBadge()}`);
    };
    this.hud.onCycleTimeOfDay = () => {
      this.environmentManager.cycleTimePreset();
    };
    this.hud.onToggleHeadlights = () => {
      if (this.carMesh) {
        const on = this.carMesh.toggleHeadlights();
        this.environmentManager.setManualHeadlights(on);
      }
    };
    this.hud.onToggleGhost = () => {
      if (this.isMultiplayerSession()) {
        this.ghostCarManager.setPlaybackEnabled(false);
        this.hud.showNotification('GHOST CAR DISABLED IN MULTIPLAYER');
        return;
      }
      if (!this.isTimeTrialSession()) {
        this.ghostCarManager.setPlaybackEnabled(false);
        this.hud.showNotification('GHOST CAR ONLY AVAILABLE IN TIME TRIAL');
        return;
      }
      this.soloGhostPlaybackEnabled = !this.soloGhostPlaybackEnabled;
      this.ghostCarManager.setPlaybackEnabled(this.soloGhostPlaybackEnabled);
    };
    this.hud.onOpenMultiplayerLobby = () => {
      this.webrtcLobby.toggleModal();
    };
    this.hud.onPitPlanChange = (partial) => this.hud.setPitPlan(this.pitManager.updatePlan(partial));
    this.hud.onTogglePitLimiter = () => {
      const on = this.pitManager.toggleManualLimiter();
      this.hud.showNotification(on ? 'PIT LIMITER: ENGAGED' : 'PIT LIMITER: OFF');
    };
    this.hud.onOpenGarageSetup = () => this.openInGarageSetup();
    this.hud.setPitPlan(this.pitManager.getPlan());
    this.hud.hide();

    // 7b. Initialize Phase 3 & Phase 5B Subsystems (Environment, Ghost Car, WebRTC P2P)
    this.applyGraphicsSettings(this.graphicsSettings.getSettings());
    this.stage.camera.layers.enable(EnvironmentManager.windshieldLayer);
    this.environmentManager = new EnvironmentManager(
      this.stage.scene,
      this.stage.sunLight,
      this.stage.hemiLight,
      this.stage.skyIbl
    );
    this.ghostCarManager = new GhostCarManager(this.stage.scene, this.currentTrack, this.selectedVehicleId);
    this.webrtcLobby = new WebRTCMultiplayerLobby(this.stage.scene);
    this.webrtcLobby.setVehicleId(this.selectedVehicleId);
    this.webrtcLobby.setPhysicsWorld(this.physicsWorld.world, this.physicsWorld.rapier);
    this.webrtcLobby.setDriverTag(this.driverManager.getDriverTag());
    this.webrtcLobby.setDeveloperAccess(this.isDeveloperAccount());
    this.webrtcLobby.onSessionLocked = message => {
      if (this.appState === AppState.RACING) {
        this.hud.showNotification(message, 5000);
      } else {
        this.mainMenu.showPaddockNotice(message, true);
      }
    };
    this.webrtcLobby.onStartQualifying = (cfg) => {
      this.startRace(
        cfg.circuit,
        this.selectedLiveryIndex,
        this.selectedCarNumber,
        undefined,
        undefined,
        cfg.qualiLapCount ?? 3,
        'qualifying'
      );
    };
    this.webrtcLobby.onPeerWorldRecord = (info) => {
      const classLabel = info.vehicleClass ? `${info.vehicleClass.toUpperCase()} ` : '';
      this.hud.showNotification(
        `${info.driverTag} SET A NEW ${classLabel}WORLD RECORD: ${(info.lapTimeMs / 1000).toFixed(3)}s`,
        6000
      );
      if (this.leaderboardModal.isModalOpen()) {
        void this.leaderboardModal.refresh();
      }
    };
    this.webrtcLobby.onStartRace = (cfg, gridOrder) => {
      this.startRace(cfg.circuit, this.selectedLiveryIndex, this.selectedCarNumber, undefined, undefined, cfg.lapCount, 'race', gridOrder, cfg.startHoldDurationSec);
    };
    this.webrtcLobby.onRaceLightsSync = (holdDurationSec) => {
      this.raceDirector?.releaseSynchronizedStart(holdDurationSec);
    };
    this.webrtcLobby.onReceivedImpact=(x,z,fault)=>this.recordImpact(x,z,fault==='local');
    this.webrtcLobby.captureFinalField = () => this.competitionField.grid && this.isMultiplayerSession()
      ? captureField(this.competitionField) : undefined;
    this.webrtcLobby.onFieldFrame = (frame, final) => {
      if (!this.webrtcLobby.getIsHost()) this.competitionField.receiveField(frame, final);
    };
    this.webrtcLobby.getHostQualiTimes = () => {
      const out: Record<string, number> = {};
      for (const car of this.competitionField.cars) {
        if (car.entryIndex !== undefined && car.bestLap !== null && Number.isFinite(car.bestLap)) {
          out[`ai_slot_${car.entryIndex}`] = Math.round(car.bestLap * 1000);
        }
      }
      return out;
    };
    this.webrtcLobby.onEnterPaddock = (roomCode, isHost) => {
      this.syncChatAvailability();
      this.mainMenu.enterPaddock(roomCode, isHost);
    };
    this.webrtcLobby.onPaddockRosterUpdate = (roster) => {
      this.syncChatAvailability();
      this.mainMenu.updatePaddockRoster(roster);
    };
    this.webrtcLobby.onPaddockReturn = () => {
      this.syncChatAvailability();
      if (this.appState === AppState.RACING) {
        this.leaveRaceToMenu();
      }
      this.mainMenu.enterPaddock(this.webrtcLobby.lobbyConfig.roomCode, this.webrtcLobby.getIsHost());
    };
    this.webrtcLobby.onRaceTimingFinal = (snapshot: RaceTimingSnapshot) => {
      if (snapshot.mode === 'qualifying') {
        if (this.sessionMode !== 'qualifying') return;
        this.hud.setSkipQualifyingVisible(false);
        if (!this.isMultiplayerSession()) {
          this.finalizeSoloQualifying(snapshot);
          return;
        }
        if (this.appState === AppState.RACING && this.sessionMode === 'qualifying') {
          setTimeout(() => {
            if (this.appState === AppState.RACING && this.sessionMode === 'qualifying') {
              if (this.webrtcLobby.getRaceTimingSnapshot()?.sessionId === snapshot.sessionId)
                this.webrtcLobby.openGridStagingModal();
            }
          }, 900);
        }
        return;
      }
      if (this.appState !== AppState.RACING || this.shownRaceResultSessionId === snapshot.sessionId) return;
      this.shownRaceResultSessionId = snapshot.sessionId;
      this.localRaceFinished = true;
      this.raceResultsModal.open(
        this.competitionField.timing(snapshot,true)!,
        this.webrtcLobby.getLocalPeerId(),
        this.getTrackDisplayName()
      );
    };

    // Instant auto-join if user opened an invite URL (?room=XXXX)
    const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const roomParam = urlParams?.get('room') ?? null;
    const hasInviteRoom = Boolean(roomParam && /^[a-zA-Z0-9_-]{4,8}$/.test(roomParam.trim()));
    if (hasInviteRoom && roomParam) {
      this.webrtcLobby.setIsHost(false);
      this.webrtcLobby.joinSignalingRoom(roomParam.trim());
    }

    // 8. Bind Keyboard & Gesture Events
    this.bindKeyboardEvents();
    this.setupAudioTrigger();

    this.setLoading(true, 'VERIFYING VEHICLE ASSETS', 0.82);
    try {
      await loadVehicleTemplate(this.selectedVehicleId);
    } catch (err) {
      console.warn('Porsche template unavailable; using built-in fallback model.', err);
    }

    (window as any).__racingHost = this;
    (window as any).THREE = THREE;

    this.setLoading(true, 'FINALIZING SHOWROOM', 0.97);
    this.mainMenu.show();
    this.appState = AppState.SHOWROOM;

    // 10. Start RAF main loop
    requestAnimationFrame(this.mainLoop.bind(this));
    this.setLoading(false);

    // Show version / update notes once per version (skip when jumping directly into an invite room)
    if (!hasInviteRoom && this.releaseNotesModal.shouldAutoShow()) {
      this.releaseNotesModal.open();
    }
  }

  public openReleaseNotes(): void {
    this.releaseNotesModal?.open();
  }

  private isDeveloperAccount(): boolean {
    const account = this.driverManager.getAccount();
    return Boolean(account?.isDeveloper || isDeveloperTag(this.driverManager.getDriverTag()));
  }

  private restartCurrentSession(): void {
    if (this.appState !== AppState.RACING || this.isMultiplayerSession()) return;
    this.settingsModal.close();
    const env = this.environmentManager.getState();
    void this.startRace(
      this.currentTrack,
      this.selectedLiveryIndex,
      this.selectedCarNumber,
      env.weather,
      env.timeOfDayHours,
      this.sessionLapCount,
      this.sessionMode,
      this.lastGridOrder,
      undefined,
      undefined,
      undefined,
      this.competitionField.grid
    );
  }

  private isTimeTrialSession(): boolean {
    return this.sessionMode === 'time_attack' || this.sessionMode === 'time_trial';
  }

  private isMultiplayerSession(): boolean {
    return (
      this.webrtcLobby.isConnectedToRoom() ||
      this.sessionMode === 'race' ||
      this.webrtcLobby.getRemotePeers().length > 0 ||
      Boolean(this.lastGridOrder && this.lastGridOrder.length > 0)
    );
  }

  private skipOrFinishQualifying(): void {
    if (this.appState !== AppState.RACING || this.sessionMode !== 'qualifying') return;
    if (this.webrtcLobby.getIsHost()) {
      this.sendLocalRaceTiming(performance.now());
      this.webrtcLobby.endQualifyingEarly();
    }
  }

  private finalizeSoloQualifying(base: RaceTimingSnapshot): void {
    if (this.soloQualiFinalized) return;
    this.soloQualiFinalized = true;
    const humanBest = new Map<string, number>();
    const local = this.webrtcLobby.getLocalPeerId();
    const acceptedBest = base.standings.find(row => row.peerId === local)?.bestLapTimeMs;
    if (acceptedBest) humanBest.set('local', acceptedBest);
    if (this.competitionField.grid) {
      this.seededQualiGrid = this.competitionField.finishQualifyingAndSeed(humanBest);
    }
    const combined = this.competitionField.timing(base, Boolean(this.latestLapTelemetry?.lapCount)) ?? base;
    // The results must preview the exact grid, including simulated fallback laps.
    if (this.seededQualiGrid) {
      const byId = new Map(combined.standings.map(row => [row.peerId, row]));
      const classes = new Map<string, number>();
      const poles = new Map<string, number>();
      combined.standings = this.seededQualiGrid.entries.map((entry, i) => {
        const ai = this.competitionField.cars.find(c => c.entryIndex === entry.qualifyingSourceSlot);
        const row = byId.get(ai?.id ?? local)!;
        const key = row.division ?? '';
        const place = (classes.get(key) ?? 0) + 1;
        classes.set(key, place);
        if (place === 1) poles.set(key, entry.qualifyingMs);
        return { ...row, finishPosition: i + 1, classPosition: place,
          bestLapTimeMs: entry.qualifyingMs, simulatedTime: entry.simulatedTime,
          gapToLeaderMs: entry.qualifyingMs - poles.get(key)! };
      });
    }
    this.hud.setSkipQualifyingVisible(false);
    this.raceResultsModal.open(
      { ...combined, mode: 'qualifying', isFinal: true },
      this.webrtcLobby.getLocalPeerId(),
      this.getTrackDisplayName()
    );
  }

  private startRaceFromSoloQualifying(): void {
    const pending = this.pendingRaceAfterQuali;
    const seeded = this.seededQualiGrid;
    this.raceResultsModal.close();
    this.pendingRaceAfterQuali = undefined;
    this.seededQualiGrid = undefined;
    if (!pending) {
      this.leaveRaceToMenu();
      return;
    }
    void this.startRace(
      pending.track,
      pending.liveryIndex,
      pending.carNumber,
      pending.weather,
      pending.timeOfDayHours,
      pending.lapCount,
      'quick_race',
      undefined,
      undefined,
      pending.vehicleId,
      pending.timeScale,
      seeded ?? pending.baseGrid,
      pending.startPreference
    );
  }

  public getSessionLapCount(): number {
    return this.sessionLapCount;
  }

  public getSessionMode(): string {
    return this.sessionMode;
  }

  private recordImpact(x:number,z:number,atFault=false) {
    const vehicle=this.vehicle;
    if (!vehicle || this.localRaceFinished || this.isTimeTrialSession() ||
        this.raceDirector?.isProcedureActive() || this.pitManager.servicing) return;
    const q=vehicle.chassisBody.rotation();
    const fx=2*(q.x*q.z+q.w*q.y),fz=1-2*(q.x*q.x+q.y*q.y);
    const state=vehicle.condition;
    const before=state.penalty;
    const sector=this.isCurrentlyInPitLane ? 0 : (this.lapTimer?.flagSectorAt(vehicle.currentTrackDistanceM) ?? 0);
    if (!state.impact(x*fx+z*fz,x*fz-z*fx,sector,atFault && this.raceClockStartMs!==null)) return;
    this.hud.setPitPlan(this.pitManager.updatePlan({repairSeconds:state.repairSeconds}));
    if (state.penalty>before) this.hud.showNotification('AVOIDABLE REAR CONTACT · +5s',3500);
  }

  private sendLocalRaceTiming(now: number): void {
    if (!this.latestLapTelemetry) return;
    const timingMode = this.sessionMode === 'qualifying' ? 'qualifying' : 'race';
    if (!this.webrtcLobby.isTimingSessionActive(timingMode)) return;

    const completedLapTotal = this.completedLapTimesMs.reduce((sum, lapMs) => sum + lapMs, 0);
    let totalRaceTimeMs: number;
    if (this.sessionMode === 'qualifying') {
      totalRaceTimeMs = completedLapTotal + this.latestLapTelemetry.currentLapTimeMs;
    } else if (this.localRaceFinished && this.raceFinishTimeMs !== null) {
      totalRaceTimeMs = this.raceFinishTimeMs;
    } else if (this.raceClockStartMs !== null) {
      totalRaceTimeMs = now - this.raceClockStartMs;
    } else {
      totalRaceTimeMs = completedLapTotal + this.latestLapTelemetry.currentLapTimeMs;
    }

    const condition=this.vehicle?.condition;
    const update: DriverRaceTimingUpdate = {
      penaltySeconds:timingMode==='race' ? condition?.seconds : 0,
      damageCode:condition?.pack(),
      cautionSector:this.localRaceFinished || this.isCurrentlyInPitLane ? 0 : condition?.caution,
      runPhase: timingMode === 'qualifying' ? this.isCurrentlyInPitLane ? 'PIT'
        : this.qualifyingTimedLapStarted ? 'PUSH' : 'OUT' : undefined,
      completedLaps: this.latestLapTelemetry.completedLapCount,
      currentLapTimeMs: this.latestLapTelemetry.currentLapTimeMs,
      lastLapTimeMs: this.latestLapTelemetry.lastCompletedLap?.timeMs ?? this.latestLapTelemetry.lastLapTimeMs,
      bestLapTimeMs: this.latestLapTelemetry.bestLapTimeMs,
      totalRaceTimeMs,
      lapProgressRatio: this.latestLapTelemetry.lapProgressRatio,
      currentSectorIndex: this.latestLapTelemetry.currentSectorIndex,
      isLapValid: this.latestLapTelemetry.isLapValid,
      status: this.localRaceFinished ? 'finished' : 'racing',
      updatedAtMs: now,
    };
    this.webrtcLobby.updateLocalTiming(update);
  }

  /**
   * Synchronizes Stage (preset + renderScale + native DPR) and HUD Clean Onboard state.
   */
  public applyGraphicsSettings(settings: GraphicsSettings): void {
    const preset = settings.qualityPreset;
    this.stage?.applyGraphicsSettings(settings);
    this.hud?.setCleanOnboardMode(settings.cleanOnboardMode);
    this.rearViewMirror?.setQualityPreset(preset);
    this.carMesh?.setGraphicsPreset(preset);
    this.environmentManager?.setGraphicsPreset(preset);
    this.terrain?.setGraphicsPreset(preset);
    this.streamer?.setGraphicsPreset(preset);
  }

  /**
   * Toggles Clean Onboard / No-HUD Mode ([F9]), hiding 2D overlays while preserving 3D cockpit LCD & mirror.
   */
  public toggleCleanOnboardMode(): boolean {
    const enabled = this.graphicsSettings.toggleCleanOnboardMode();
    this.applyGraphicsSettings(this.graphicsSettings.getSettings());
    return enabled;
  }

  private setLoading(visible: boolean, label?: string, progress?: number): void {
    this.loadingScreenEl ??= document.getElementById('loading-screen');
    this.loadingLabelEl ??= document.getElementById('loading-label');
    this.loadingBarEl ??= document.getElementById('loading-bar');
    this.loadingPercentEl ??= document.getElementById('loading-percent');
    if (!this.loadingScreenEl) return;

    if (!visible) {
      this.loadingScreenEl.style.display = 'none';
      return;
    }

    this.loadingScreenEl.style.display = 'flex';
    if (label && this.loadingLabelEl) this.loadingLabelEl.textContent = label;
    if (progress !== undefined) {
      const percent = Math.max(0, Math.min(100, Math.round(progress * 100)));
      if (this.loadingBarEl) this.loadingBarEl.style.width = `${percent}%`;
      if (this.loadingPercentEl) this.loadingPercentEl.textContent = `${percent}%`;
    }
  }

  private yieldToBrowser(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  /**
   * Starts a racing session with the chosen track and car livery locked.
   */
  public async startRace(
    targetTrack: TrackMode,
    liveryIndex: number,
    carNumber?: string,
    weather?: WeatherCondition,
    timeOfDayHours?: number,
    lapCount?: number,
    mode?: string,
    gridOrder?: string[],
    startHoldDurationSec?: number,
    vehicleId?: string,
    timeScale?: number,
    aiPreview?: Grid,
    startPreference?: StartFormatPreference
  ): Promise<void> {
    const generation = ++this.raceStartGeneration;
    if (!this.isDeveloperAccount() && isDevOnlyTrack(targetTrack)) {
      targetTrack = TrackMode.NORDSCHLEIFE;
    }
    if (isTrackUnderDevelopment(targetTrack)) {
      this.hud.showNotification(`${getTrackContent(targetTrack).name.toUpperCase()} IS UNDER DEVELOPMENT`);
      this.mainMenu.show();
      return;
    }
    if (vehicleId) this.selectedVehicleId = VehicleRegistry.getVehicle(vehicleId).id;
    if (this.appState === AppState.RACING) {
      this.disposeRaceSession();
    }
    this.webrtcLobby.clearStagedGridPoses();
    this.appState = AppState.LOADING;
    this.setLoading(true, 'PREPARING SESSION', 0.08);
    this.showroomStage.setEnabled(false);
    this.mainMenu.hide();
    this.hud.hide();

    try {
      this.setLoading(true, 'VERIFYING SESSION ASSETS', 0.28);
      try {
        await loadVehicleTemplate(this.selectedVehicleId);
      } catch (err) {
        console.warn('Vehicle template unavailable; using built-in fallback model.', err);
      }
      this.carProfile = await this.loadCarProfile(this.selectedVehicleId);
      const activeCatalogEntry = VehicleRegistry.getVehicle(this.selectedVehicleId);
      this.audio.setVehicleProfile(activeCatalogEntry);
      if (generation !== this.raceStartGeneration) return;
      await this.yieldToBrowser();

      console.log(`🏁 Launching race session on ${targetTrack} (Livery #${liveryIndex}, #${carNumber || this.selectedCarNumber}, Mode: ${mode || 'standard'})...`);
      this.currentTrack = targetTrack;
      this.selectedLiveryIndex = liveryIndex;
      if (carNumber) {
        this.selectedCarNumber = carNumber;
      }

      // 1. Transition UI and Showroom stage
      this.hasPrevChassisPose = false;

    // Apply pre-configured conditions from wizard
    // For Time Trial / Hotlap mode, strictly enforce official homologated conditions: Sunny Noon (12:00) & Optimal Dry Asphalt
    const isTimeTrial = mode === 'time_attack' || mode === 'time_trial';
    const effectiveWeather = isTimeTrial ? 'clear' : weather;
    const effectiveTimeOfDay = isTimeTrial ? 12.0 : timeOfDayHours;

    if (effectiveWeather) {
      this.environmentManager.setWeather(effectiveWeather, true);
      const envInit = this.environmentManager.getState();
      this.dryingLine.setRainIntensity(envInit.rainIntensity);
      this.dryingLine.setSnowIntensity(envInit.snowIntensity ?? 0);
      if (effectiveWeather === 'snow') this.dryingLine.fillUniformSnow(0.45);
      else if (effectiveWeather === 'heavy_rain' || effectiveWeather === 'storm') this.dryingLine.fillUniformWetness(0.75);
      else if (effectiveWeather === 'light_rain' || effectiveWeather === 'drizzle') this.dryingLine.fillUniformWetness(0.35);
      else this.dryingLine.fillUniformWetness(0.0);
    }
    if (effectiveTimeOfDay !== undefined) {
      this.environmentManager.setTimeOfDay(effectiveTimeOfDay);
    }
    this.environmentManager.setTimeScale(isTimeTrial ? 0 : (timeScale ?? 0));
    if (lapCount !== undefined) {
      this.sessionLapCount = lapCount;
    }
    if (mode !== undefined) {
      this.sessionMode = mode;
    }

    this.raceClockStartMs = null;
    this.raceFinishTimeMs = null;
    this.localRaceFinished = false;
    this.soloQualiFinalized = false;
    this.fieldFrameAccumulatorMs = 0;
    this.timingUpdateAccumulatorMs = 0;
    this.completedLapTimesMs = [];
    this.shownRaceResultSessionId = null;
    this.lastGridOrder = gridOrder ? [...gridOrder] : undefined;
    this.raceResultsModal.close();

    const activeSessionMode = mode ?? this.sessionMode;
    const timingMode = activeSessionMode === 'qualifying'
      ? 'qualifying'
      : activeSessionMode === 'time_attack' || activeSessionMode === 'time_trial' || activeSessionMode === 'practice'
        ? null
        : 'race';
    if (timingMode && this.currentTrack !== TrackMode.PROVING_GROUND) {
      if (!this.webrtcLobby.isConnectedToRoom() || !this.webrtcLobby.isTimingSessionActive(timingMode)) {
        if (!this.isMultiplayerSession()) this.webrtcLobby.setIsHost(true);
        this.webrtcLobby.beginTimingSession(timingMode, undefined, this.sessionLapCount, this.currentTrack);
      }
    }

    // 2. Setup Track environment & Spawn Vehicle
    this.setLoading(true, 'BUILDING CIRCUIT & PHYSICS', 0.48);
    await this.yieldToBrowser();
    if (generation !== this.raceStartGeneration) return;
    let spawnedInGarageBay = false;
    let spawnedGarageBayNumber: number | null = null;
    const isMpRaceCfg = this.isMultiplayerSession() && activeSessionMode === 'race';
    this.activeStartFormat = usesFlyingLapStart(mode)
      ? 'standing_f1_5lights'
      : isMpRaceCfg && this.webrtcLobby.lobbyConfig.startFormat
        ? this.webrtcLobby.lobbyConfig.startFormat
        : resolveStartFormat({
            track: this.currentTrack,
            vehicleCategory: VehicleRegistry.getVehicle(this.selectedVehicleId).category,
            gridMode: aiPreview?.mode ?? (this.webrtcLobby.lobbyConfig.fieldMode === 'off' ? undefined : this.webrtcLobby.lobbyConfig.fieldMode),
            preference: startPreference ?? this.webrtcLobby.lobbyConfig.startPreference ?? 'auto',
          });
    this.rollingJumpNotified = false;
    this.rollingTargetOffsetM = 0;
    this.raceDirector = new RaceProcedureDirector(this.stage.scene, this.currentTrack, this.activeStartFormat);

    const waitForGridSync =
      !usesFlyingLapStart(mode) &&
      this.isMultiplayerSession() &&
      (Boolean(gridOrder && gridOrder.length > 1) || this.webrtcLobby.getRemotePeers().length > 0);
    if (this.currentTrack !== TrackMode.PROVING_GROUND) {
      const circuitAssets = await loadCircuitRuntimeAssets(this.currentTrack);
      this.activeDem = circuitAssets.dem;
      const isEifelTrack =
        this.currentTrack === TrackMode.NORDSCHLEIFE ||
        this.currentTrack === TrackMode.NURBURGRING_24H ||
        this.currentTrack === TrackMode.GP_STRECKE;
      const desiredTerrainKey = this.currentTrack;
      if (this.activeTerrainKey !== desiredTerrainKey || !this.terrain) {
        let terrainDem = circuitAssets.dem;
        let terrainTrackSets: number[][][] = [circuitAssets.rawData.points];
        if (isEifelTrack) {
          const eifelAssets = await loadEifelTerrainAssets();
          if (generation !== this.raceStartGeneration) return;
          terrainDem = eifelAssets.dem;
          terrainTrackSets = [
            circuitAssets.rawData.points,
            ...eifelAssets.trackPointSets.filter((pts) => pts !== circuitAssets.rawData.points),
          ];
        }
        if (this.terrain) {
          this.stage.scene.remove(this.terrain.mesh);
          this.terrain.dispose();
        }
        this.terrain = new CircuitTerrain(this.stage.scene, {
          circuitId: this.currentTrack,
          dem: terrainDem,
          trackPointSets: terrainTrackSets,
          config: circuitAssets.config,
          features: circuitAssets.features,
        });
        this.terrain.setGraphicsPreset(this.graphicsSettings.getSettings().qualityPreset);
        this.activeTerrainKey = desiredTerrainKey;
      }

      this.terrain?.setEnabled(true);
      this.arena.setEnabled(false);
      this.environmentManager.setCircuitNightLighting(circuitAssets.features?.nightLighting ?? 'none');
      this.centerline = new NordschleifeCenterline(
        this.currentTrack,
        circuitAssets.rawData,
        circuitAssets.config
      );
      this.activeMinTrackY = this.centerline.samples.reduce(
        (minY, sample) => Math.min(minY, sample.position.y),
        Infinity
      );
      const maxTrackY = this.centerline.samples.reduce(
        (maxY, sample) => Math.max(maxY, sample.position.y),
        -Infinity
      );
      const circuitLat = circuitAssets.rawData.origin?.lat ?? 50.33;
      this.environmentManager.setCircuitGeo(
        circuitLat,
        Number.isFinite(this.activeMinTrackY) ? this.activeMinTrackY : 330,
        Number.isFinite(maxTrackY) ? maxTrackY : 627
      );
      this.streamer = new NordschleifeChunkStreamer(
        this.stage.scene,
        this.physicsWorld.world,
        this.physicsWorld.rapier,
        this.centerline,
        {
          dem: circuitAssets.dem,
          config: circuitAssets.config,
          features: circuitAssets.features,
          sculptedHeightField: this.terrain
            ? this.terrain.getSculptedHeightField()
            : undefined,
          sampleGroundY: this.terrain
            ? (x, z, fb) => this.terrain!.sampleSculptedHeight(x, z, fb)
            : undefined,
        }
      );
      this.streamer.setGraphicsPreset(this.graphicsSettings.getSettings().qualityPreset);
      this.lapTimer = new TrackLapTimer(this.centerline.totalLengthM, this.currentTrack);
      this.originManager = new FloatingOriginManager();

      // Position Start Gantry at Start Line (sample 0)
      const sp0 = this.centerline.samples[0];
      this.raceDirector.setGantryTransform(sp0.position, sp0.tangent);

      // Initialize authentic 3D GP Stadium Grandstand Architecture if on GP-Strecke without features.grandstands
      if (this.currentTrack === TrackMode.GP_STRECKE && !(circuitAssets.features?.grandstands?.length)) {
        this.stadiumAssets = new StadiumAssets(this.centerline.samples);
        this.stage.scene.add(this.stadiumAssets.group);
      }

      // Phase 5 Trackside Realism: Sponsor bridges, catch fences, red/white barriers, dedicated pit lane
      this.tracksideAssets?.dispose();
      this.activeCircuitFeatures = circuitAssets.features;
      this.pitManager.resetSession();
      this.hud.setPitPlan(this.pitManager.getPlan());
      const useCustomArch = Boolean(circuitAssets.features);
      const lobbyCfg = this.webrtcLobby.lobbyConfig;
      const isMpSharedField =
        this.isMultiplayerSession() &&
        Boolean(lobbyCfg.fieldMode && lobbyCfg.fieldMode !== 'off' && lobbyCfg.fieldDrivers?.length);
      let effectiveGrid: Grid | undefined = aiPreview;
      if (!effectiveGrid && isMpSharedField && lobbyCfg.fieldMode && lobbyCfg.fieldDrivers) {
        try {
          effectiveGrid = sharedGrid(
            lobbyCfg.fieldMode,
            lobbyCfg.fieldDrivers,
            this.webrtcLobby.getLocalPeerId(),
            lobbyCfg.fieldSeed ?? 25,
            lobbyCfg.collisionEnabled,
            lobbyCfg.circuit
          );
          if (effectiveGrid && lobbyCfg.qualiTimesMs) {
            effectiveGrid = applyQualifyingOrder(
              effectiveGrid,
              new Map(Object.entries(lobbyCfg.qualiTimesMs))
            );
          }
        } catch (err) {
          console.warn('Could not build shared multiplayer AI grid:', err);
          effectiveGrid = undefined;
        }
      }
      const totalStalls = Math.max(1, circuitAssets.features?.pitLane?.garageCount ?? circuitAssets.features?.pitLane?.stallCount ?? 1);
      let assignedGarageIndex: number | undefined;
      let reservedHumanBoxes: number[] = [];
      if (isMpSharedField && lobbyCfg.fieldDrivers) {
        const sortedDrivers = [...lobbyCfg.fieldDrivers].sort((a, b) => a.peerId.localeCompare(b.peerId));
        reservedHumanBoxes = sortedDrivers.map((_, idx) => idx % totalStalls);
        const localIdx = sortedDrivers.findIndex((d) => d.peerId === this.webrtcLobby.getLocalPeerId());
        if (localIdx >= 0) assignedGarageIndex = localIdx % totalStalls;
      }

      this.tracksideAssets = new TracksideAssetsManager(
        this.stage.scene,
        this.physicsWorld.world,
        this.centerline.samples,
        this.currentTrack,
        {
          skipGenericBridges: useCustomArch && (circuitAssets.features?.bridges.length ?? 0) > 0,
          nightLighting: circuitAssets.features?.nightLighting ?? 'none',
          features: circuitAssets.features,
          assignedPeerId: this.webrtcLobby.getLocalPeerId() || 'solo',
          assignedGarageIndex,
        }
      );
      if (reservedHumanBoxes.length === 0) {
        reservedHumanBoxes = [this.tracksideAssets.activePitBoxIndex];
      }

      const supportsAiField = isSpaSpecCircuit(this.currentTrack);
      const runAiRace = effectiveGrid && (activeSessionMode === 'quick_race' || activeSessionMode === 'race') && supportsAiField;
      const runAiSpaQuali =
        effectiveGrid &&
        activeSessionMode === 'qualifying' &&
        isSpaSpecCircuit(this.currentTrack) &&
        Boolean(circuitAssets.features?.pitLane?.roadwayPoints?.length);

      this.limitsLine = undefined;
      if (timingMode === 'race') {
        this.limitsLine = new AiTrack(this.centerline, VehicleRegistry.getVehicle(this.selectedVehicleId));
        referenceClock(this.limitsLine, 0);
      }
      if (runAiRace || runAiSpaQuali) {
        const aiTrack = this.limitsLine ?? new AiTrack(this.centerline, VehicleRegistry.getVehicle(this.selectedVehicleId));
        if (runAiSpaQuali && circuitAssets.features?.pitLane) {
          this.competitionField.startQualifying(
            aiTrack,
            effectiveGrid!,
            circuitAssets.features.pitLane,
            reservedHumanBoxes,
            lobbyCfg.qualiTimeLimitSec ?? qualifyingSeconds(this.currentTrack),
            this.dryingLine.getAmbientWetness()
          );
        } else {
          const activeRollingProfile = this.activeStartFormat === 'rolling_3lights'
            ? getRollingStartProfile(this.currentTrack)
            : undefined;
          this.competitionField.start(
            aiTrack,
            this.sessionLapCount,
            effectiveGrid!,
            circuitAssets.features?.pitLane,
            reservedHumanBoxes,
            this.activeStartFormat,
            activeRollingProfile
          );
          if (activeRollingProfile) {
            this.competitionField.setExternalRollingControl(true);
          }
        }
        const models = new Set(this.competitionField.cars.map(c=>c.entry!.visual ?? c.entry!.model));
        const templates = new Map<string,THREE.Group>();
        const proxies=new Map<string,THREE.BufferGeometry>();
        const bakeReady=Promise.all([...models].map(async id=>{
          if(this.competitionField.cars.length<10) return;
          const geo=await fieldProxy(id);
          if(geo) proxies.set(id,geo);
        }));
        const pending = [...models];
        const totalModels = pending.length;
        let loadedModels = 0;
        const loadWithTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
          new Promise<T>((resolve, reject) => {
            const t = setTimeout(() => reject(new Error(`Timeout loading ${label}`)), ms);
            promise.then(
              (v) => { clearTimeout(t); resolve(v); },
              (e) => { clearTimeout(t); reject(e); }
            );
          });
        const loadNext = async () => {
          while (pending.length && generation === this.raceStartGeneration) {
            const id = pending.pop()!;
            try {
              const raw = await loadWithTimeout(loadVehicleTemplate(id), 8000, id);
              templates.set(id, await opponentTemplate(raw));
            } catch (err) {
              console.warn('Using proxy for unavailable opponent', id, err);
            } finally {
              loadedModels++;
              if (generation === this.raceStartGeneration && totalModels > 0) {
                const frac = loadedModels / totalModels;
                this.setLoading(true, `LOADING FIELD MODELS (${loadedModels}/${totalModels})`, 0.50 + 0.22 * frac);
              }
            }
          }
        };
        await Promise.all([loadNext(), loadNext(), loadNext(), loadNext(), bakeReady]);
        if (generation !== this.raceStartGeneration) return;
        this.aiModelOffsetsY = [];
        for (const car of this.competitionField.cars) {
          const model = car.entry!.visual ?? car.entry!.model;
          const template = templates.get(model);
          const rig = new RemoteCarRig(car.id, model, car.number, car.name);
          // Share immutable geometry, textures and paint. Each rig owns its lights and wheel transforms.
          if (template) rig.mountVehicleModel(template.clone(true), model);
          if (car.inGarage) rig.root.visible = false;
          if (template && this.competitionField.cars.length >= 10 && !this.fieldBatches.has(model)) {
            this.fieldBatches.set(model,new FieldBatch(this.stage.scene,rig,
              this.competitionField.cars.filter(c => (c.entry!.visual ?? c.entry!.model) === model).length,proxies.get(model)));
          }
          this.batchForCar.push(this.fieldBatches.get(model));
          this.aiRigs.push(rig);
          this.aiModelOffsetsY.push(VehicleRegistry.getVehicle(model).modelOffset[1]);
          this.stage.scene.add(rig.root);
        }
      }

      if (this.circuitArchitecture) {
        this.stage.scene.remove(this.circuitArchitecture.group);
        this.circuitArchitecture.dispose();
        this.circuitArchitecture = undefined;
      }
      if (useCustomArch && circuitAssets.features) {
        this.circuitArchitecture = new CircuitArchitecture(this.centerline.samples, {
          dem: circuitAssets.dem,
          features: circuitAssets.features,
          trackside: this.tracksideAssets,
          sampleGroundY: this.terrain
            ? (x, z, fb) => this.terrain!.sampleSculptedHeight(x, z, fb)
            : undefined,
        });
        this.stage.scene.add(this.circuitArchitecture.group);
      }

      // Spawn vehicle on circuit:
      // Qualifying spawns inside the player's open assigned garage bay (if modular bays exist),
      // Time Trial spawns before Start/Finish with rolling momentum for a flying lap,
      // Races spawn in the standing staggered 2x2 FIA grid with a 5-light start.
      const assignedGarage =
        mode === 'qualifying' ? this.tracksideAssets.getAssignedGarage() : null;
      if (assignedGarage && assignedGarage.isOpen) {
        spawnedInGarageBay = true;
        spawnedGarageBayNumber = assignedGarage.bayNumber;
        this.vehicle = new RaycastVehicle(
          this.physicsWorld.world,
          this.physicsWorld.rapier,
          this.carProfile,
          {
            x: assignedGarage.spawnPos.x,
            y: assignedGarage.spawnPos.y,
            z: assignedGarage.spawnPos.z,
          },
          assignedGarage.spawnYaw
        );
        this.vehicle.setSurfaceResolver(
          createTrackSurfaceResolver(
            this.centerline,
            circuitAssets.features,
            circuitAssets.config,
            () => ({
              x: this.originManager?.globalOffset.x ?? 0,
              z: this.originManager?.globalOffset.z ?? 0,
            })
          )
        );
        this.vehicle.setReverseLock(true);
        const garageProj = this.centerline.projectPosition(assignedGarage.spawnPos);
        this.streamer.update(garageProj.distanceMeters);
        this.lastSampleIndex = Math.floor(garageProj.distanceMeters / this.centerline.sampleSpacingM);
        this.raceDirector.setImmediateRacing();
        this.pitManager.setManualLimiter(true);
        this.vehicle.setPitLimiter(true, circuitAssets.features?.pitLane?.speedLimitKmh ?? 60);
      } else if (usesFlyingLapStart(mode)) {
        const fallbackPeers = this.isMultiplayerSession()
          ? this.webrtcLobby.getRemotePeers().map((p) => p.peerId)
          : undefined;
        const flyingSlot = this.isMultiplayerSession()
          ? resolveGridSlotIndex(this.webrtcLobby.getLocalPeerId(), gridOrder, fallbackPeers)
          : 0;
        const flyingSpawn = computeFlyingLapSpawn(
          this.centerline.samples,
          this.centerline.totalLengthM,
          0.55,
          flyingSlot
        );

        this.vehicle = new RaycastVehicle(
          this.physicsWorld.world,
          this.physicsWorld.rapier,
          this.carProfile,
          { x: flyingSpawn.position.x, y: flyingSpawn.position.y, z: flyingSpawn.position.z },
          flyingSpawn.yawRad,
          flyingSpawn.normal
        );
        this.vehicle.setSurfaceResolver(
          createTrackSurfaceResolver(
            this.centerline,
            circuitAssets.features,
            circuitAssets.config,
            () => ({
              x: this.originManager?.globalOffset.x ?? 0,
              z: this.originManager?.globalOffset.z ?? 0,
            })
          )
        );
        this.vehicle.setReverseLock(true);

        // Rolling out-lap momentum upstream of the final corner complex
        const rollVel = flyingSpawn.tangent.clone().multiplyScalar(flyingSpawn.initialSpeedMs);
        this.vehicle.setRollingVelocity(rollVel, 4, 6500);

        this.streamer.update(flyingSpawn.spawnDistanceM);
        this.lastSampleIndex = flyingSpawn.sampleIndex;

        this.raceDirector.setImmediateRacing();
        this.hud.showNotification('⚡ FLYING LAP OUT-LAP: ACCELERATE THROUGH S/F LINE TO COMMENCE TIMED HOTLAP');
      } else if (this.activeStartFormat === 'rolling_3lights') {
        // iRacing / ACC / WEC / IMSA 2x2 double-file rolling start
        const fallbackPeers = this.isMultiplayerSession()
          ? this.webrtcLobby.getRemotePeers().map((p) => p.peerId)
          : undefined;
        const gridSlot = this.competitionField.grid?.playerSlot ?? resolveGridSlotIndex(
          this.webrtcLobby.getLocalPeerId(),
          gridOrder,
          fallbackPeers
        );
        const rollingProfile = getRollingStartProfile(this.currentTrack);
        const divisions = this.competitionField.grid?.entries.map((e) => e.division);
        const rollingSpawn = computeRollingGridSpawn(
          this.centerline.samples,
          this.centerline.totalLengthM,
          gridSlot,
          rollingProfile,
          divisions,
          0.55
        );
        this.rollingTargetOffsetM = rollingSpawn.lateralOffsetM;
        this.streamer.update(rollingSpawn.slotDistanceM);
        this.lastSampleIndex = rollingSpawn.sampleIndex;

        // Place 3D roadside Start / Acceleration Zone markers at accelZoneStartBackM
        const zoneDistM = ((this.centerline.totalLengthM - rollingProfile.accelZoneStartBackM) % this.centerline.totalLengthM + this.centerline.totalLengthM) % this.centerline.totalLengthM;
        const zoneIdx = Math.floor(zoneDistM / Math.max(0.1, this.centerline.sampleSpacingM)) % this.centerline.samples.length;
        const zoneSp = this.centerline.getSample(zoneIdx);
        const halfW = zoneSp.trackWidth * 0.5 + 0.8;
        this.raceDirector.setStartZoneTransform(
          zoneSp.position.clone().addScaledVector(zoneSp.binormal, -halfW),
          zoneSp.position.clone().addScaledVector(zoneSp.binormal, halfW),
          zoneSp.tangent
        );

        this.vehicle = new RaycastVehicle(
          this.physicsWorld.world,
          this.physicsWorld.rapier,
          this.carProfile,
          { x: rollingSpawn.position.x, y: rollingSpawn.position.y, z: rollingSpawn.position.z },
          rollingSpawn.yawRad,
          rollingSpawn.normal
        );
        this.vehicle.setSurfaceResolver(
          createTrackSurfaceResolver(
            this.centerline,
            circuitAssets.features,
            circuitAssets.config,
            () => ({
              x: this.originManager?.globalOffset.x ?? 0,
              z: this.originManager?.globalOffset.z ?? 0,
            })
          )
        );
        this.vehicle.setReverseLock(true);
        const rollVel = rollingSpawn.tangent.clone().multiplyScalar(rollingSpawn.initialSpeedMs);
        this.vehicle.setRollingVelocity(rollVel, 2, 4600);
        const triggerFrac = startHoldDurationSec !== undefined
          ? THREE.MathUtils.clamp(startHoldDurationSec, 0.15, 0.85)
          : 0.35;
        const greenTriggerBackM = THREE.MathUtils.lerp(
          rollingProfile.accelZoneEndBackM,
          rollingProfile.accelZoneStartBackM,
          triggerFrac
        );
        this.raceDirector.startRollingProcedure(
          rollingSpawn.position.clone(),
          {
            profile: rollingProfile,
            isOverallLeader: gridSlot === 0,
            assignedColumn: rollingSpawn.column,
            slotOffsetFromLeaderM: rollingSpawn.slotOffsetFromLeaderM,
            greenTriggerBackM,
          },
          waitForGridSync
        );
        this.hud.showNotification(
          `ROLLING START · ${rollingSpawn.column.toUpperCase()} LINE · ${rollingProfile.paceSpeedKmh} KM/H (${rollingProfile.landmark})`,
          4200
        );
      } else {
        // Standing start: spawn in authentic staggered 2x2 FIA grid box along the spline behind Start/Finish line
        const fallbackPeers = this.isMultiplayerSession()
          ? this.webrtcLobby.getRemotePeers().map((p) => p.peerId)
          : undefined;
        const gridSlot = this.competitionField.grid?.playerSlot ?? resolveGridSlotIndex(
          this.webrtcLobby.getLocalPeerId(),
          gridOrder,
          fallbackPeers
        );
        const gridSpawn = computeStaggeredGridSpawn(
          this.centerline.samples,
          this.centerline.totalLengthM,
          gridSlot,
          0.55
        );
        this.streamer.update(gridSpawn.slotDistanceM);
        this.lastSampleIndex = gridSpawn.sampleIndex;

        this.vehicle = new RaycastVehicle(
          this.physicsWorld.world,
          this.physicsWorld.rapier,
          this.carProfile,
          { x: gridSpawn.position.x, y: gridSpawn.position.y, z: gridSpawn.position.z },
          gridSpawn.yawRad,
          gridSpawn.normal
        );
        this.vehicle.setSurfaceResolver(
          createTrackSurfaceResolver(
            this.centerline,
            circuitAssets.features,
            circuitAssets.config,
            () => ({
              x: this.originManager?.globalOffset.x ?? 0,
              z: this.originManager?.globalOffset.z ?? 0,
            })
          )
        );
        this.vehicle.setReverseLock(true);
        this.raceDirector.startProcedure(gridSpawn.position.clone(), startHoldDurationSec, waitForGridSync);
      }
    } else {
      this.activeCircuitFeatures = undefined;
      this.pitManager.resetSession();
      this.hud.setPitPlan(this.pitManager.getPlan());
      const fallbackPeers = this.isMultiplayerSession()
        ? this.webrtcLobby.getRemotePeers().map((p) => p.peerId)
        : undefined;
      const gridSlot = resolveGridSlotIndex(
        this.webrtcLobby.getLocalPeerId(),
        gridOrder,
        fallbackPeers
      );
      const pgSpawn = new THREE.Vector3(
        (gridSlot % 2 === 0 ? -1 : 1) * 2.35,
        0.6,
        -gridSlot * 8.0
      );
      this.terrain?.setEnabled(false);
      this.arena.setEnabled(true);
      this.vehicle = new RaycastVehicle(
        this.physicsWorld.world,
        this.physicsWorld.rapier,
        this.carProfile,
        { x: pgSpawn.x, y: pgSpawn.y, z: pgSpawn.z },
        0
      );
      this.vehicle.setReverseLock(true);
      this.raceDirector.setGantryTransform(new THREE.Vector3(0, 0, 15), new THREE.Vector3(0, 0, 1));
      this.raceDirector.startProcedure(pgSpawn, startHoldDurationSec, waitForGridSync);
    }

    // Snapshot the host's rules once for the session, including shared AI.
    const rules = this.isMultiplayerSession() ? this.webrtcLobby.lobbyConfig
      : this.sessionMode === 'quick_race' || this.sessionMode === 'qualifying'
        ? this.mainMenu.raceRules : undefined;
    const damageEnabled = rules?.damageEnabled !== false;
    const penaltiesEnabled = rules?.penaltiesEnabled !== false;
    this.vehicle.condition.damageEnabled = damageEnabled;
    this.vehicle.condition.penaltiesEnabled = penaltiesEnabled;
    for (const car of this.competitionField.cars) {
      car.condition.damageEnabled = damageEnabled;
      car.condition.penaltiesEnabled = penaltiesEnabled;
    }
    this.pitManager.penaltiesEnabled = penaltiesEnabled;
    this.raceDirector.penaltiesEnabled = penaltiesEnabled;

    // Phase 5: Enable dynamic consumables (tyre wear & fuel mass depletion) and apply car setup
    this.vehicle.applySetup(this.getActiveSetupForCar(this.selectedVehicleId));
    if (isSpaSpecCircuit(this.currentTrack)) this.vehicle.enableCircuitSweeps();
    this.pitManager.configure(pitSeries(this.competitionField.grid?.mode, VehicleRegistry.getVehicle(this.selectedVehicleId).category==='f1'),
      this.vehicle.getSetup().tireCompound);
    this.hud.setPitPlan(this.pitManager.getPlan());
    this.vehicle.setConsumablesEnabled(true);
    this.vehicle.setManualMode(this.manualTransmission);

    // 2b. Attach Phase 3 Drying Line & Ghost Car to active track (disabled in multiplayer)
    const trackLen = this.centerline?.totalLengthM ?? 6000.0;
    this.dryingLine = new TrackDryingLine(trackLen, 256, 7);
    this.dryingLine.setRainIntensity(this.environmentManager.getState().rainIntensity);
    this.vehicle.dryingLine = this.dryingLine;
    this.ghostCarManager.setVehicleId(this.selectedVehicleId);
    this.ghostCarManager.setTrackKey(this.currentTrack);
    const activeCenterline = this.centerline;
    this.ghostCarManager.setElevationValidator(
      activeCenterline
        ? (distM, y) => {
            const total = activeCenterline.totalLengthM || 1;
            const wrapped = ((distM % total) + total) % total;
            const idx = Math.floor(wrapped / Math.max(0.1, activeCenterline.sampleSpacingM)) % activeCenterline.samples.length;
            const sp = activeCenterline.getSample(idx);
            return Math.abs(y - sp.position.y) <= 3.5;
          }
        : null
    );
    const showGhostAllowed = this.isTimeTrialSession() && !this.isMultiplayerSession();
    if (
      showGhostAllowed &&
      this.activeChallengeGhost &&
      this.activeChallengeGhost.circuitId.toLowerCase() === this.currentTrack.toLowerCase()
    ) {
      const ok = this.ghostCarManager.loadExternalGhost(
        this.activeChallengeGhost.lapTimeMs,
        this.activeChallengeGhost.keyframes as any,
        this.activeChallengeGhost.rank === 1,
        this.activeChallengeGhost.vehicleId
      );
      if (ok) {
        this.hud.showNotification(
          `RACING GHOST: ${this.activeChallengeGhost.driverTag} (P${this.activeChallengeGhost.rank} · ${this.activeChallengeGhost.lapTimeFormatted})`,
          5000
        );
      } else {
        this.activeChallengeGhost = null;
        this.ghostCarManager.clearExternalGhost();
        this.hud.showNotification('GHOST INCOMPATIBLE WITH CURRENT TRACK MESH', 4500);
      }
    } else if (this.activeChallengeGhost) {
      this.activeChallengeGhost = null;
      this.ghostCarManager.clearExternalGhost();
    }
    this.ghostCarManager.setPlaybackEnabled(showGhostAllowed && this.soloGhostPlaybackEnabled);
    if (!showGhostAllowed) {
      this.ghostCarManager.meshGroup.visible = false;
    }
    this.ghostCarManager.startLapRecording();
    this.lastLapCountForGhost = 0;
    this.qualifyingTimedLapStarted = false;

    // 3. Visual Car Mesh Rig with selected competition livery
    this.setLoading(true, 'ASSEMBLING VEHICLE SYSTEMS', 0.76);
    await this.yieldToBrowser();
    if (generation !== this.raceStartGeneration) return;
    this.carMesh = new CarMeshRig(this.stage.scene, this.vehicle);
    if(this.aiRigs.length) {
      const patch=this.carMesh.contactShadow;
      const shadows=new THREE.InstancedMesh(patch.geometry,patch.material,this.aiRigs.length);
      shadows.count=0;
      shadows.frustumCulled=false;
      shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      shadows.renderOrder=2;
      this.stage.scene.add(shadows);
      this.fieldShadows=shadows;
    }
    this.carMesh.setGraphicsPreset(this.graphicsSettings.getSettings().qualityPreset);
    this.carMesh.setLivery(liveryIndex, this.selectedCarNumber);
    this.carMesh.setTireCompound(this.vehicle.getSetup().tireCompound);

    // 4. Dynamic Cockpit Camera + restore per-car Seat/FOV preferences
    this.cameraCtrl = new DynamicCameraController(this.stage.camera, this.vehicle, this.carMesh.cockpit);
    this.cameraCtrl.setOnModeChange((mode) => this.carMesh?.setCameraViewMode(mode));
    try {
      const savedSeatRaw = localStorage.getItem(`fow_seat_${this.selectedVehicleId}`);
      if (savedSeatRaw) {
        const saved = JSON.parse(savedSeatRaw) as { dx?: number; dy?: number; dz?: number; fov?: number };
        this.cameraCtrl.setSeatAdjustment(saved.dx ?? 0, saved.dy ?? 0, saved.dz ?? 0, saved.fov ?? null);
      }
    } catch {
      // Ignore invalid localStorage payload
    }
    this.carMesh.setCameraViewMode(this.cameraCtrl.mode);
    this.rearViewMirror.reset();
    this.carMesh.setOnModelReady(({ roofTopY, eyeOffset }) => {
      this.cameraCtrl?.setVehicleCameraAnchors(roofTopY, eyeOffset);
    });

    // 5. Configure HUD for active circuit
    if (this.centerline) {
      this.hud.setCenterlineSamples(
        this.centerline.samples.map((s) => ({ x: s.position.x, z: s.position.z, distance: s.distance }))
      );
    }
    this.hud.setCurrentTrack(this.currentTrack);
    this.hud.setPaintName(this.carMesh.getPaintName());
    this.hud.setSpaceControlHint(VehicleRegistry.getVehicle(this.selectedVehicleId).category === 'f1');

    // 6. Ignite audio engine
    this.audio.startIgnition();

    // Pre-place remote multiplayer opponents into their exact staggered grid slots before frame 1 renders
    if (this.isMultiplayerSession()) {
      const peerGridPoses = new Map<string, StagedGridPose>();
      const localPeerId = this.webrtcLobby.getLocalPeerId();
      const allPeerIds = Array.from(
        new Set([
          localPeerId,
          ...(gridOrder ?? []),
          ...this.webrtcLobby.getRemotePeers().map((p) => p.peerId),
        ])
      ).filter((id) => id !== 'RSR-PACE-91' && !id.startsWith('MANUAL-'));
      const remotePeerIds = allPeerIds.filter((id) => id !== localPeerId);
      const isFlyingStart = usesFlyingLapStart(mode);

      for (const peerId of remotePeerIds) {
        const sharedSeat = this.competitionField.grid?.entries.findIndex((e) => e.peerId === peerId) ?? -1;
        const peerSlot = sharedSeat >= 0 ? sharedSeat : resolveGridSlotIndex(peerId, gridOrder, allPeerIds);
        if (this.currentTrack !== TrackMode.PROVING_GROUND && this.centerline) {
          const spawn = isFlyingStart
            ? computeFlyingLapSpawn(this.centerline.samples, this.centerline.totalLengthM, 0.40, peerSlot)
            : this.activeStartFormat === 'rolling_3lights'
              ? computeRollingGridSpawn(
                  this.centerline.samples,
                  this.centerline.totalLengthM,
                  peerSlot,
                  getRollingStartProfile(this.currentTrack),
                  this.competitionField.grid?.entries.map((e) => e.division),
                  0.40
                )
              : computeStaggeredGridSpawn(this.centerline.samples, this.centerline.totalLengthM, peerSlot, 0.40);
          const quat = computeSpawnQuaternion(spawn.yawRad, spawn.normal);
          peerGridPoses.set(peerId, {
            pos: [spawn.position.x, spawn.position.y, spawn.position.z],
            quat: [quat.x, quat.y, quat.z, quat.w],
          });
        } else {
          peerGridPoses.set(peerId, {
            pos: [(peerSlot % 2 === 0 ? -1 : 1) * 2.35, 0.40, -peerSlot * 8.0],
            quat: [0, 0, 0, 1],
          });
        }
      }
      this.webrtcLobby.placePeersOnGrid(peerGridPoses, !isFlyingStart);
    }

    // 7. Warm up the completed frame before revealing the race:
    // Temporarily disable frustum culling & compile one shadow-casting instance of each AI model
    // so WebGL2 uploads all VBOs, textures, and main/shadow shaders upfront during loading
    // (eliminating Lap-1 sector-entry stutters at Raidillon, Bruxelles, Pouhon, and Paul Frere).
    this.setLoading(true, 'FINALIZING RENDER', 0.96);
    const body=this.vehicle.chassisBody;
    this.renderChassisPos.copy(body.translation());
    this.renderChassisQuat.copy(body.rotation());
    this.cameraCtrl.setGarageCameraClamp(spawnedInGarageBay);
    this.cameraCtrl.reset();
    this.carMesh.update(1/60, this.renderChassisPos, this.renderChassisQuat, 1.0);
    this.cameraCtrl.update(1/60,this.renderChassisPos,this.renderChassisQuat);
    this.stage.updateFramePostFX(
      0,
      this.environmentManager.getShadowLightDirection(this.shadowDirScratch),
      this.environmentManager.getSolarElevationFactor(),
      0
    );
    this.stage.updateLight(this.renderChassisPos);
    const savedCull: Array<{ obj: THREE.Object3D; fc: boolean }> = [];
    const savedBatchedCull: Array<{ obj: THREE.BatchedMesh; pfc: boolean }> = [];
    if (isSpaSpecCircuit(this.currentTrack) && this.aiRigs.length >= 40 &&
        !spawnedInGarageBay) this.stage.postProcessing.prepareFullGrid();
    const savedAiVis = this.aiRigs.map((r) => r.root.visible);
    const seen=new Set<string>();
    const prewarmPos=new THREE.Vector3(0,0,12).applyQuaternion(this.renderChassisQuat).add(this.renderChassisPos);
    let warmedLabelRig: RemoteCarRig | undefined;
    for (const [i,rig] of this.aiRigs.entries()) {
      const car=this.competitionField.cars[i];
      const entry=car.entry!;
      const id=entry.visual ?? entry.model;
      if(seen.has(id)) continue;
      seen.add(id);
      rig.root.position.copy(prewarmPos);
      rig.root.visible=true;
      rig.setDistanceLod(0, true);
      rig.root.updateMatrix();
      this.batchForCar[i]?.add(rig.root.matrix);
      this.batchForCar[i]?.addCaster(rig.root.matrix);
      if (!warmedLabelRig) {
        rig.setDriverIdentity(car.number, car.name);
        rig.updateFieldLabel(this.stage.scene, true);
        warmedLabelRig = rig;
      }
    }
    // Include the long-distance shader in the pre-race compile.
    const farPose=new THREE.Matrix4().makeTranslation(prewarmPos.x,prewarmPos.y,prewarmPos.z+150);
    for (const batch of this.fieldBatches.values()) {
      if(batch.hasProxy) batch.add(farPose);
      batch.flush(undefined,false,prewarmPos);
    }
    // Force-warm one instanced foliage cell shadow caster so its customDepthMaterial compiles upfront.
    let savedFoliageCell: { cell: THREE.InstancedMesh; visible: boolean; castShadow: boolean; fc: boolean } | undefined;
    if (this.streamer) {
      for (const chunk of this.streamer.activeChunks.values()) {
        const cell = chunk.foliageMesh?.cells.find((c) => c.count > 0);
        if (cell) {
          savedFoliageCell = { cell, visible: cell.visible, castShadow: cell.castShadow, fc: cell.frustumCulled };
          cell.visible = true;
          cell.castShadow = true;
          cell.frustumCulled = false;
          break;
        }
      }
    }
    // Force-warm instanced contact-shadow decal shader (fieldShadows) for both main and mirror passes.
    if (this.fieldShadows) {
      this.shadowPose.makeTranslation(prewarmPos.x, prewarmPos.y + 0.055, prewarmPos.z);
      this.fieldShadows.setMatrixAt(0, this.shadowPose);
      this.fieldShadows.count = 1;
      this.fieldShadows.visible = true;
      this.fieldShadows.frustumCulled = false;
      this.fieldShadows.instanceMatrix.needsUpdate = true;
    }
    // Force-warm Car_Ground_Contact_Shadow so its MeshBasicMaterial compiles upfront.
    const savedContactShadowVis = this.carMesh.contactShadow.visible;
    this.carMesh.contactShadow.visible = true;
    // Ensure any instanced shadow casters (e.g. OSM_Roofs, Field shadow casters) compile during prewarm.
    const savedInstShadows: Array<{ obj: THREE.InstancedMesh; visible: boolean; fc: boolean }> = [];
    this.stage.scene.traverse((obj) => {
      if (((obj as THREE.Mesh).isMesh || (obj as THREE.Sprite).isSprite) && obj.frustumCulled) {
        savedCull.push({ obj, fc: true });
        obj.frustumCulled = false;
      }
      if (obj instanceof THREE.BatchedMesh && obj.perObjectFrustumCulled) {
        savedBatchedCull.push({ obj, pfc: true });
        obj.perObjectFrustumCulled = false;
      }
      if (obj instanceof THREE.InstancedMesh && obj.castShadow && obj.count > 0 && !obj.visible) {
        savedInstShadows.push({ obj, visible: obj.visible, fc: obj.frustumCulled });
        obj.visible = true;
        obj.frustumCulled = false;
      }
    });
    this.stage.sunLight.shadow.needsUpdate = true;
    try {
      this.stage.renderer.compile(this.stage.scene, this.stage.camera);
    } catch {
      // Non-fatal in headless or software contexts
    }
    this.environmentManager.warmWindshield(() => this.stage.render());
    this.carMesh.contactShadow.visible = savedContactShadowVis;
    if (this.cameraCtrl.mode===CameraViewMode.COCKPIT) {
      const rear=new THREE.Vector3(0,0,-12).applyQuaternion(this.renderChassisQuat).add(this.renderChassisPos);
      for (const rig of this.aiRigs) {
        if (rig.root.visible) rig.root.position.copy(rear);
      }
      if (warmedLabelRig) warmedLabelRig.updateFieldLabel(this.stage.scene, true);
      if (this.fieldShadows) {
        this.shadowPose.makeTranslation(rear.x, rear.y + 0.055, rear.z);
        this.fieldShadows.setMatrixAt(0, this.shadowPose);
        this.fieldShadows.instanceMatrix.needsUpdate = true;
      }
      try {
        this.stage.skyIbl.setMirrorView(true);
        this.streamer?.setMirrorPass(true);
        this.rearViewMirror.render(this.stage.renderer,this.stage.scene,this.renderChassisPos,this.renderChassisQuat,this.carMesh.rootGroup);
      } finally {
        this.stage.skyIbl.setMirrorView(false);
        this.streamer?.setMirrorPass(false);
      }
      this.rearViewMirror.compositeToViewport(this.stage.renderer);
      this.rearViewMirror.reset();
    }
    if (warmedLabelRig) warmedLabelRig.updateFieldLabel(this.stage.scene, false);
    if (this.fieldShadows) {
      this.fieldShadows.count = 0;
      this.fieldShadows.instanceMatrix.needsUpdate = true;
    }
    if (savedFoliageCell) {
      savedFoliageCell.cell.visible = savedFoliageCell.visible;
      savedFoliageCell.cell.castShadow = savedFoliageCell.castShadow;
      savedFoliageCell.cell.frustumCulled = savedFoliageCell.fc;
    }
    for (const s of savedInstShadows) {
      s.obj.visible = s.visible;
      s.obj.frustumCulled = s.fc;
    }
    for (const s of savedBatchedCull) s.obj.perObjectFrustumCulled = s.pfc;
    for (const s of savedCull) s.obj.frustumCulled = s.fc;
    for (let i = 0; i < this.aiRigs.length; i++) {
      this.aiRigs[i].root.visible = savedAiVis[i];
      this.aiRigs[i].setDistanceLod(0, false);
    }
    void seen;
    this.stage.sunLight.shadow.needsUpdate = true;
    await this.yieldToBrowser();
    if (generation !== this.raceStartGeneration) return;

    this.spawnGraceTimer = 3.0;
    this.wrongWayMonitor.reset();
    this.isWrongWayActive = false;
    this.isCurrentlyInPitLane = spawnedInGarageBay;
    this.hud.setWrongWay(false);
    this.rolloverTimer = 0;
    this.offTrackStuckTimer = 0;

    // 8. Lock state to RACING
    this.clearDrivingInput();
    this.clearFreeLookDrag();
    this.keyboardSteeringFilter.reset();
    this.appState = AppState.RACING;
    this.hud.show();
    this.hud.setSkipQualifyingVisible(
      activeSessionMode === 'qualifying' && (!this.isMultiplayerSession() || this.webrtcLobby.getIsHost()),
      this.isMultiplayerSession() ? 'END QUALI [F8]' : 'SKIP TO GRID [F8]'
    );
    this.setLoading(false);
    // F8 can arrive while a slower guest is still building the circuit.
    let openedGridStaging = false;
    if (activeSessionMode === 'qualifying' && this.isMultiplayerSession() &&
        this.webrtcLobby.getRaceTimingSnapshot()?.isFinal) {
      openedGridStaging = true;
      this.hud.setSkipQualifyingVisible(false);
      this.webrtcLobby.openGridStagingModal();
    }
    if (spawnedInGarageBay && spawnedGarageBayNumber !== null && !openedGridStaging) {
      this.audio.setMenuPaused(true);
      this.hud.setGarageBannerSuppressed(true);
      void this.carSetupModal.open(undefined, {
        garageContext: {
          bayNumber: spawnedGarageBayNumber,
          sessionLabel: activeSessionMode === 'qualifying' ? 'QUALIFYING' : 'GARAGE',
        },
      });
    }
    if (waitForGridSync) {
      this.webrtcLobby.notifyLocalGridLoaded();
    }
    if (this.isMultiplayerSession()) {
      const startPos = this.vehicle.chassisBody.translation();
      const startRot = this.vehicle.chassisBody.rotation();
      const startVel = this.vehicle.chassisBody.linvel();
      const startWheelState = this.carMesh.getWheelVisualState(1.0);
      this.webrtcLobby.flushImmediatePose(
        [startPos.x, startPos.y, startPos.z],
        [startRot.x, startRot.y, startRot.z, startRot.w],
        Math.abs(this.vehicle.getTelemetry().speedKmh),
        this.vehicle.wheels[0].steerAngleRad,
        this.carMesh.getWheelSpinRad(0),
        [startVel.x, startVel.y, startVel.z],
        startWheelState
      );
    }
    } catch (err) {
      console.error('Race session failed to load:', err);
      if (generation !== this.raceStartGeneration) return;
      this.disposeRaceSession();
      this.appState = AppState.SHOWROOM;
      this.showroomStage.setEnabled(true);
      this.mainMenu.show();
      this.hud.hide();
      this.hud.setRearMirrorVisible(false);
      this.setLoading(false);
    }
  }

  /**
   * Leaves active race session, unlocks car/track, and returns to 3D Swivel Showroom.
   */
  public leaveRaceToMenu(): void {
    if (this.appState !== AppState.RACING) return;
    console.log('Returning from race to Showroom Main Menu...');
    this.disposeRaceSession();
    this.activeChallengeGhost = null;
    this.ghostCarManager.clearExternalGhost();

    this.hud.hide();
    this.hud.setSkipQualifyingVisible(false);
    this.hud.setRearMirrorVisible(false);
    this.showroomStage.setEnabled(true);
    this.showroomStage.setVehicleId(this.selectedVehicleId);
    this.showroomStage.setCarNumber(this.selectedCarNumber);
    this.showroomStage.setLivery(this.selectedLiveryIndex);
    this.showroomStage.setTireCompound(this.getActiveSetupForCar(this.selectedVehicleId).tireCompound);
    this.mainMenu.setLiveryIndex(this.selectedLiveryIndex);
    this.mainMenu.show();

    if (this.webrtcLobby.isConnectedToRoom() || this.webrtcLobby.getPaddockRoster().length > 1) {
      void this.webrtcLobby.returnToPaddock();
      this.mainMenu.enterPaddock(this.webrtcLobby.lobbyConfig.roomCode, this.webrtcLobby.isHost);
    }
  }

  private disposeRaceSession(): void {
    for (const batch of this.fieldBatches.values()) batch.dispose();
    this.fieldBatches.clear();
    this.batchForCar.length=0;
    for (const rig of this.aiRigs) rig.dispose();
    this.fieldShadows?.removeFromParent();
    this.fieldShadows?.dispose();
    this.fieldShadows=undefined;
    this.denseTraffic=false;
    this.stage.postProcessing.updateBudget(0,false,false);
    this.aiRigs = [];
    this.competitionField.clear();
    this.audio.stopEngine();
    this.clearDrivingInput();
    this.clearFreeLookDrag();
    this.keyboardSteeringFilter.reset();

    this.streamer?.dispose();
    this.streamer = undefined;
    this.centerline = undefined;
    this.lapTimer = undefined;
    this.originManager = undefined;
    this.terrain?.setEnabled(false);
    this.arena?.setEnabled(false);
    this.environmentManager?.setCircuitNightLighting('none');
    this.tracksideAssets?.dispose();
    this.tracksideAssets = undefined;

    if (this.circuitArchitecture) {
      this.stage.scene.remove(this.circuitArchitecture.group);
      this.circuitArchitecture.dispose();
      this.circuitArchitecture = undefined;
    }

    if (this.stadiumAssets) {
      this.stage.scene.remove(this.stadiumAssets.group);
      this.stadiumAssets.dispose();
      this.stadiumAssets = undefined;
    }

    this.raceDirector?.dispose();
    this.raceDirector = undefined;
    this.webrtcLobby.clearStagedGridPoses();
    this.ghostInvulnerableTimer = 0;
    this.wrongWayMonitor.reset();
    this.isWrongWayActive = false;
    this.isCurrentlyInPitLane = false;
    this.hud.setWrongWay(false);
    this.rolloverTimer = 0;
    this.offTrackStuckTimer = 0;
    this.spawnGraceTimer = 0;
    this.hasPrevChassisPose = false;
    this.latestLapTelemetry = undefined;
    this.lastLapCountForGhost = 0;
    this.qualifyingTimedLapStarted = false;
    this.raceClockStartMs = null;
    this.raceFinishTimeMs = null;
    this.localRaceFinished = false;
    this.soloQualiFinalized = false;
    this.fieldFrameAccumulatorMs = 0;
    this.timingUpdateAccumulatorMs = 0;
    this.completedLapTimesMs = [];
    this.lastGridOrder = undefined;
    this.raceResultsModal.close();
    this.sessionMaxSpeed = 0;
    this.lapMaxSpeedKmh = 0;
    this.sprintStartTime = null;
    this.sprintResult = null;
    this.sprint200Result = null;
    this.isSprintTracking = false;
    this.ghostCarManager.setPlaybackEnabled(false);
    this.ghostCarManager.startLapRecording();

    this.driverManager.flushTelemetryStats(
      false,
      false,
      this.carProfile?.id || 'porsche_911_rsr_19_992',
      PRESET_LIVERIES[this.selectedLiveryIndex]?.name || 'Rexy Green #80'
    );

    this.carMesh?.dispose();
    this.carMesh = undefined;
    this.vehicle?.dispose();
    this.vehicle = undefined;
    this.cameraCtrl = undefined;
    this.appState = AppState.SHOWROOM;
  }

  private async loadCarProfile(vehicleId = this.selectedVehicleId): Promise<CarProfile> {
    const entry = VehicleRegistry.getVehicle(vehicleId);
    try {
      const resp = await fetch(`/assets/cars/${entry.id}/profile.json`);
      if (resp.ok) {
        const profile = (await resp.json()) as CarProfile;
        if (profile.id === entry.id) return profile;
      }
    } catch (e) {
      console.warn('Failed to fetch profile.json, using VehicleRegistry baseline', e);
    }

    return resolveVehicleProfile(entry.id);
  }

  private syncChatAvailability(): void {
    const available = this.webrtcLobby?.isConnectedToRoom() ?? false;
    this.hud?.setChatAvailable(available);
    this.chatPanel?.syncRoomAvailability();
  }

  private openChat(): void {
    if (!this.webrtcLobby?.isConnectedToRoom()) return;
    this.clearDrivingInput();
    this.chatPanel.toggle();
  }

  private hasOpenModal(): boolean {
    return Boolean(
      this.settingsModal?.isOpen?.() ||
      this.carSetupModal?.isOpen?.() ||
      this.leaderboardModal?.isModalOpen?.() ||
      this.driverProfileModal?.isModalOpen?.() ||
      this.chatPanel?.isOpen?.() ||
      this.customizationModal?.isModalOpen?.() ||
      this.shopModal?.isModalOpen?.() ||
      this.adminDashboardModal?.isModalOpen?.() ||
      this.webrtcLobby?.isModalOpen?.() ||
      this.raceResultsModal?.isModalOpen?.()
    );
  }

  private loadPersistedActiveSetups(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem('fullofwater_active_setups_v1');
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, { label?: string; setup?: Partial<CarSetup> }>;
      if (!parsed || typeof parsed !== 'object') return;
      for (const [vehicleId, entry] of Object.entries(parsed)) {
        if (!VehicleRegistry.hasVehicle(vehicleId) || !entry?.setup) continue;
        const prof = VehicleRegistry.getVehicle(vehicleId);
        this.activeSetupsByCar.set(vehicleId, sanitizeCarSetup(entry.setup, prof));
        this.activeSetupLabelsByCar.set(vehicleId, (entry.label || 'CUSTOM').slice(0, 32));
      }
    } catch {
      // Ignore malformed local storage
    }
  }

  private getActiveSetupForCar(vehicleId: string): CarSetup {
    const profile = VehicleRegistry.getVehicle(vehicleId);
    const existing = this.activeSetupsByCar.get(profile.id);
    if (existing) {
      return sanitizeCarSetup(existing, profile);
    }
    const def = createDefaultCarSetup(profile);
    this.activeSetupsByCar.set(profile.id, def);
    this.activeSetupLabelsByCar.set(profile.id, 'DEFAULT');
    return def;
  }

  private setActiveSetupForCar(vehicleId: string, setup: CarSetup, label: string): void {
    const profile = VehicleRegistry.getVehicle(vehicleId);
    const clean = sanitizeCarSetup(setup, profile);
    this.activeSetupsByCar.set(profile.id, clean);
    this.activeSetupLabelsByCar.set(profile.id, label);
    if (typeof localStorage !== 'undefined') {
      try {
        const dump: Record<string, { label: string; setup: CarSetup }> = {};
        for (const [vid, s] of this.activeSetupsByCar.entries()) {
          dump[vid] = { label: this.activeSetupLabelsByCar.get(vid) || 'CUSTOM', setup: s };
        }
        localStorage.setItem('fullofwater_active_setups_v1', JSON.stringify(dump));
      } catch {
        // Ignore quota errors
      }
    }
  }

  private getActiveSetupSummary(vehicleId: string): {
    name: string;
    estimatedTopSpeedKmh: number;
    aeroBalanceFrontPct: number;
    gearRatioSet: string;
  } {
    const profile = VehicleRegistry.getVehicle(vehicleId);
    const setup = this.getActiveSetupForCar(profile.id);
    const metrics = computeSetupPerformanceMetrics(setup, profile);
    return {
      name: this.activeSetupLabelsByCar.get(profile.id) || 'DEFAULT',
      estimatedTopSpeedKmh: metrics.estimatedTopSpeedKmh,
      aeroBalanceFrontPct: metrics.aeroBalanceFrontPct,
      gearRatioSet: setup.gearRatioSet,
    };
  }

  private clearDrivingInput(): void {
    this.keyState.up = false;
    this.keyState.down = false;
    this.keyState.left = false;
    this.keyState.right = false;
    this.keyState.rearView = false;
    this.keyState.handbrake = false;
    this.keyState.clutch = false;
    this.keyboardSteer = 0;
    this.keyboardSteeringFilter.reset();
    this.vehicle?.setBoostOverride(false);
  }

  private clearFreeLookDrag(): void {
    const pointerId = this.freeLookPointerId;
    this.freeLookPointerId = null;
    this.stage?.renderer?.domElement?.classList.remove('free-look-active');
    if (pointerId !== null) {
      const canvas = this.stage?.renderer?.domElement;
      if (canvas?.hasPointerCapture(pointerId)) {
        canvas.releasePointerCapture(pointerId);
      }
    }
  }

  private toggleManualTransmission(): void {
    if (!this.vehicle) return;
    this.manualTransmission = !this.manualTransmission;
    this.vehicle.setManualMode(this.manualTransmission);
    this.keyState.clutch = false;
    this.hud.showNotification(
      this.manualTransmission
        ? 'MANUAL GEARBOX • SHIFT [ / ] • CLUTCH SHIFT • N Z • REVERSE R AT STOP'
        : 'AUTOMATIC GEARBOX ENABLED'
    );
  }

  private bindFreeLookEvents(): void {
    const canvas = this.stage.renderer.domElement;
    canvas.addEventListener('contextmenu', (e) => {
      if (this.appState === AppState.RACING && !this.hasOpenModal()) {
        e.preventDefault();
      }
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (
        e.button !== 2 ||
        this.appState !== AppState.RACING ||
        this.hasOpenModal() ||
        !this.cameraCtrl
      ) {
        return;
      }
      e.preventDefault();
      this.freeLookPointerId = e.pointerId;
      this.freeLookLastX = e.clientX;
      this.freeLookLastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('free-look-active');
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.freeLookPointerId || !this.cameraCtrl) return;
      const deltaX = e.clientX - this.freeLookLastX;
      const deltaY = e.clientY - this.freeLookLastY;
      this.freeLookLastX = e.clientX;
      this.freeLookLastY = e.clientY;
      this.cameraCtrl.rotateFreeLook(deltaX, deltaY);
    });
    const endDrag = (e: PointerEvent) => {
      if (e.pointerId === this.freeLookPointerId) {
        this.clearFreeLookDrag();
      }
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('lostpointercapture', endDrag);
    window.addEventListener('blur', () => {
      this.clearDrivingInput();
      this.clearFreeLookDrag();
    });
  }

  private bindKeyboardEvents(): void {
    window.addEventListener('keydown', (e) => {
      // 1. Guard all active editable elements (input, textarea, select, contentEditable)
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isEditable) {
        e.stopPropagation();
        if (e.code === 'Escape') {
          target.blur();
        }
        return;
      }

      // 2. Guard open modals: prevent hotkeys or leaving race when a modal is open
      const isSettingsOpen = this.settingsModal?.isOpen?.() ?? false;
      const isCarSetupOpen = this.carSetupModal?.isOpen?.() ?? false;
      const isLeaderboardOpen = this.leaderboardModal?.isModalOpen?.() ?? false;
      const isProfileOpen = this.driverProfileModal?.isModalOpen?.() ?? false;
      const isChatOpen = this.chatPanel?.isOpen?.() ?? false;
      const isCustomizationOpen = this.customizationModal?.isModalOpen?.() ?? false;
      const isShopOpen = this.shopModal?.isModalOpen?.() ?? false;
      const isAdminOpen = this.adminDashboardModal?.isModalOpen?.() ?? false;
      const isLobbyOpen = this.webrtcLobby?.isModalOpen?.() ?? false;
      const isRaceResultsOpen = this.raceResultsModal?.isModalOpen?.() ?? false;
      const isReleaseNotesOpen = this.releaseNotesModal?.isModalOpen?.() ?? false;

      const isAnyModalOpen = isSettingsOpen || isCarSetupOpen || isLeaderboardOpen || isProfileOpen || isChatOpen || isCustomizationOpen || isShopOpen || isAdminOpen || isLobbyOpen || isRaceResultsOpen || isReleaseNotesOpen;

      if (e.code === 'Escape' || e.key === 'Escape') {
        e.preventDefault();
        if (e.repeat) return;
        if (isReleaseNotesOpen) this.releaseNotesModal.close();
        if (isCarSetupOpen) this.carSetupModal.close();
        if (isSettingsOpen) this.settingsModal.close();
        if (isLeaderboardOpen) this.leaderboardModal.close();
        if (isProfileOpen) this.driverProfileModal.close();
        if (isChatOpen) this.chatPanel.close();
        if (isCustomizationOpen) this.customizationModal.close();
        if (isShopOpen) this.shopModal.close();
        if (isAdminOpen) this.adminDashboardModal.close();
        if (isLobbyOpen) {
          this.webrtcLobby.closeModal();
          this.webrtcLobby.closeGridModal();
        }
        if (!isAnyModalOpen) {
          if (this.appState === AppState.SHOWROOM && this.mainMenu.handleEscapeBack()) {
            return;
          }
          this.clearDrivingInput();
          this.settingsModal.open();
        }
        return;
      }

      if (isAnyModalOpen) {
        if (e.code === 'KeyY' && isCarSetupOpen) {
          this.carSetupModal.close();
          return;
        }
        if (e.code === 'KeyI' && isProfileOpen) {
          this.driverProfileModal.close();
          return;
        }
        if (e.code === 'KeyJ' && isLeaderboardOpen) {
          this.leaderboardModal.close();
          return;
        }
        if ((e.code === 'KeyV' || e.code === 'KeyM') && isSettingsOpen) {
          this.settingsModal.close();
          return;
        }
        if (e.code === 'KeyO' && isLobbyOpen) {
          this.webrtcLobby.closeModal();
          return;
        }

        // Suppress vehicle controls, race ignition, and leaving race while any modal is open
        return;
      }

      // Phase I Global Modals: [J] Leaderboards, [I] Driver Identity, [V] Volume Settings, [O] Multiplayer
      if (e.code === 'KeyJ') {
        this.leaderboardModal.toggle(this.currentTrack);
        return;
      }
      if (e.code === 'KeyI') {
        this.driverProfileModal.toggle();
        return;
      }
      if (e.code === 'KeyV') {
        this.settingsModal.toggle();
        return;
      }
      if (e.code === 'KeyO') {
        this.webrtcLobby.toggleModal();
        return;
      }

      if (this.appState === AppState.RACING && e.code === 'Enter') {
        e.preventDefault();
        if (!e.repeat) this.openChat();
        return;
      }

      // In Showroom mode: Enter advances stage or launches race on final stage; arrows browse in showcase mode
      if (this.appState === AppState.SHOWROOM) {
        if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
          if (this.mainMenu.handleShowcaseArrowKey(e.code === 'ArrowRight' ? 1 : -1)) {
            e.preventDefault();
          }
          return;
        }
        if (e.code === 'Enter' && !e.repeat) {
          this.mainMenu.handleEnterKey();
        }
        return;
      }

      if (
        e.shiftKey &&
        this.cameraCtrl &&
        this.cameraCtrl.mode === CameraViewMode.COCKPIT &&
        (e.code === 'ArrowUp' ||
          e.code === 'ArrowDown' ||
          e.code === 'ArrowLeft' ||
          e.code === 'ArrowRight' ||
          e.code === 'Minus' ||
          e.code === 'Equal' ||
          e.code === 'Digit0')
      ) {
        e.preventDefault();
        const cur = this.cameraCtrl.getSeatAdjustment();
        let { dx, dy, dz, fov } = cur;
        if (e.code === 'ArrowUp') dy += 0.015;
        else if (e.code === 'ArrowDown') dy -= 0.015;
        else if (e.code === 'ArrowLeft') dz -= 0.02;
        else if (e.code === 'ArrowRight') dz += 0.02;
        else if (e.code === 'Minus') fov = Math.max(55, fov - 2);
        else if (e.code === 'Equal') fov = Math.min(95, fov + 2);
        else if (e.code === 'Digit0') {
          dx = 0; dy = 0; dz = 0;
          fov = this.carMesh?.cockpit?.verticalFov ?? 80;
        }
        this.cameraCtrl.setSeatAdjustment(dx, dy, dz, fov);
        const next = this.cameraCtrl.getSeatAdjustment();
        try {
          localStorage.setItem(`fow_seat_${this.selectedVehicleId}`, JSON.stringify(next));
        } catch {
          // Ignore quota errors
        }
        this.hud.showNotification(`SEAT Y ${next.dy >= 0 ? '+' : ''}${next.dy.toFixed(2)}m · Z ${next.dz >= 0 ? '+' : ''}${next.dz.toFixed(2)}m · FOV ${Math.round(next.fov)}°`);
        return;
      }

      this.audio.startIgnition();

      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          this.keyState.up = true;
          break;
        case 'KeyS':
        case 'ArrowDown':
          this.keyState.down = true;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          this.keyState.left = true;
          break;
        case 'KeyD':
        case 'ArrowRight':
          this.keyState.right = true;
          break;
        case 'KeyC':
          this.cameraCtrl?.cycleView();
          break;
        case 'KeyX':
          if (!e.repeat) this.cameraCtrl?.recenterFreeLook();
          break;
        case 'F2':
          e.preventDefault();
          if (!e.repeat) this.toggleManualTransmission();
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          if (this.manualTransmission) this.keyState.clutch = true;
          break;
        case 'KeyQ':
          if (!e.repeat && this.manualTransmission) {
            if (!this.keyState.clutch) {
              const nowMs = performance.now();
              if (nowMs - this.lastClutchHintTimeMs > 1500) {
                this.hud.showNotification('HOLD CLUTCH TO SHIFT');
                this.lastClutchHintTimeMs = nowMs;
              }
            } else {
              this.vehicle?.requestShift(-1);
            }
          }
          break;
        case 'KeyE':
          if (!e.repeat && this.manualTransmission) {
            if (!this.keyState.clutch) {
              const nowMs = performance.now();
              if (nowMs - this.lastClutchHintTimeMs > 1500) {
                this.hud.showNotification('HOLD CLUTCH TO SHIFT');
                this.lastClutchHintTimeMs = nowMs;
              }
            } else {
              this.vehicle?.requestShift(1);
            }
          }
          break;
        case 'KeyZ':
          if (!e.repeat && this.manualTransmission) {
            if (!this.keyState.clutch) {
              const nowMs = performance.now();
              if (nowMs - this.lastClutchHintTimeMs > 1500) {
                this.hud.showNotification('HOLD CLUTCH TO SHIFT');
                this.lastClutchHintTimeMs = nowMs;
              }
            } else {
              this.vehicle?.requestNeutral();
            }
          }
          break;
        case 'KeyP': {
          if (this.carMesh) {
            const name = this.carMesh.cyclePaintColor();
            this.selectedLiveryIndex = this.carMesh.liveryIndex;
            this.hud.setPaintName(name);
          }
          break;
        }
        case 'KeyB':
          this.keyState.rearView = true;
          break;
        case 'KeyL':
          if (!e.repeat) {
            const limOn = this.pitManager.toggleManualLimiter();
            this.hud.showNotification(limOn ? 'PIT LIMITER: ENGAGED' : 'PIT LIMITER: OFF');
          }
          break;
        case 'KeyF':
          if (!e.repeat) {
            this.hud.togglePitMenu();
          }
          break;
        case 'KeyY':
          if (!e.repeat) {
            this.openInGarageSetup();
          }
          break;
        case 'KeyU': {
          const env = this.environmentManager.cycleWeather();
          this.dryingLine.setRainIntensity(env.rainIntensity);
          this.dryingLine.setSnowIntensity(env.snowIntensity ?? 0);
          this.hud.showNotification(`🌦️ Weather: ${this.environmentManager.formatWeatherBadge()}`);
          break;
        }
        case 'BracketLeft':
        case 'BracketRight': {
          e.preventDefault();
          if (this.sessionMode === 'time_attack') {
            this.hud.showNotification('⏱️ Time Trial locked to 12:00 Sunny Noon');
          } else {
            const delta = e.code === 'BracketRight' ? 1 : -1;
            const res = this.environmentManager.cycleScenePreset(delta);
            this.dryingLine.setRainIntensity(res.state.rainIntensity);
            this.hud.showNotification(`🌦️ Scene: ${res.presetName}`);
          }
          break;
        }
        case 'KeyT':
          this.environmentManager.cycleTimePreset();
          break;
        case 'KeyH':
          if (this.carMesh) {
            const on = this.carMesh.toggleHeadlights();
            this.environmentManager.setManualHeadlights(on);
          }
          break;
        case 'Slash':
        case 'NumpadDivide':
          if (e.ctrlKey || e.metaKey || e.altKey) break;
          e.preventDefault();
          if (!e.repeat && this.carMesh?.triggerHeadlightFlash()) {
            this.hud.showNotification('HIGH-BEAM FLASH');
          }
          break;
        case 'KeyK':
          if (this.isMultiplayerSession()) {
            this.ghostCarManager.setPlaybackEnabled(false);
            this.hud.showNotification('GHOST CAR DISABLED IN MULTIPLAYER');
          } else if (!this.isTimeTrialSession()) {
            this.ghostCarManager.setPlaybackEnabled(false);
            this.hud.showNotification('GHOST CAR ONLY AVAILABLE IN TIME TRIAL');
          } else {
            this.soloGhostPlaybackEnabled = !this.soloGhostPlaybackEnabled;
            this.ghostCarManager.setPlaybackEnabled(this.soloGhostPlaybackEnabled);
          }
          break;
        case 'Tab':
          if (this.vehicle?.hasActiveAero()) {
            e.preventDefault();
            if (!e.repeat) {
              const active = this.vehicle.toggleStraightlineMode();
              this.hud.showNotification(active ? 'ACTIVE AERO: X-MODE (STRAIGHTLINE)' : 'ACTIVE AERO: Z-MODE (CORNER)');
            }
          }
          break;
        case 'AltLeft':
        case 'Backquote':
          if (this.vehicle?.hasErs()) {
            e.preventDefault();
            this.vehicle.setBoostOverride(true);
          }
          break;
        case 'Digit1':
          if (!e.repeat && this.vehicle?.hasErs()) {
            this.vehicle.setErsMode('harvest');
            this.hud.showNotification('ERS MODE: HARVEST');
          }
          break;
        case 'Digit2':
          if (!e.repeat && this.vehicle?.hasErs()) {
            this.vehicle.setErsMode('balanced');
            this.hud.showNotification('ERS MODE: BALANCED');
          }
          break;
        case 'Digit3':
          if (!e.repeat && this.vehicle?.hasErs()) {
            this.vehicle.setErsMode('attack');
            this.hud.showNotification('ERS MODE: ATTACK');
          }
          break;
        case 'KeyO':
          this.webrtcLobby.toggleModal();
          break;
        case 'KeyG':
          this.webrtcLobby.openGridStagingModal();
          break;
        case 'KeyM':
          this.settingsModal.open();
          break;
        case 'Space':
          e.preventDefault();
          this.keyState.handbrake = true;
          break;
        case 'KeyR':
          if (!e.repeat) {
            if (this.manualTransmission && Math.abs(this.vehicle?.getTelemetry().speedKmh ?? 0) < 1.0) {
              this.vehicle?.requestReverse();
            } else {
              this.respawnCarNearCrash('manual');
            }
          }
          break;
        case 'Backspace':
          if (!e.repeat && this.isTimeTrialSession() && !this.isMultiplayerSession()) {
            e.preventDefault();
            this.restartCurrentSession();
          }
          break;
        case 'F4':
          e.preventDefault();
          this.hud.togglePerfOverlay();
          break;
        case 'F8':
          e.preventDefault();
          this.skipOrFinishQualifying();
          break;
        case 'F9':
          e.preventDefault();
          this.toggleCleanOnboardMode();
          break;
      }
    }, { capture: true });

    window.addEventListener('keyup', (e) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (this.appState !== AppState.RACING) return;
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          this.keyState.up = false;
          break;
        case 'KeyS':
        case 'ArrowDown':
          this.keyState.down = false;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          this.keyState.left = false;
          break;
        case 'KeyD':
        case 'ArrowRight':
          this.keyState.right = false;
          break;
        case 'KeyB':
          this.keyState.rearView = false;
          break;
        case 'Space':
          this.keyState.handbrake = false;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.keyState.clutch = false;
          break;
        case 'AltLeft':
        case 'Backquote':
          this.vehicle?.setBoostOverride(false);
          break;
      }
    });

    this.bindFreeLookEvents();
  }

  private setupAudioTrigger(): void {
    const trigger = () => {
      if (this.appState === AppState.RACING) {
        this.audio.startIgnition();
        window.removeEventListener('click', trigger);
        window.removeEventListener('touchstart', trigger);
      }
    };
    window.addEventListener('click', trigger);
    window.addEventListener('touchstart', trigger);
  }

  private openInGarageSetup(): void {
    const pitState = this.pitManager.getState();
    const speedKmh = Math.abs(this.vehicle?.getTelemetry().speedKmh ?? 0);
    const carPos = this.vehicle
      ? new THREE.Vector3(
          this.vehicle.chassisBody.translation().x,
          this.vehicle.chassisBody.translation().y,
          this.vehicle.chassisBody.translation().z
        )
      : null;
    const inBay = pitState.inGarageBay || Boolean(carPos && this.tracksideAssets?.isInGarageBay(carPos));
    if (inBay && speedKmh < 3.0) {
      const bayNumber =
        pitState.garageBayNumber ??
        (carPos ? this.tracksideAssets?.findGarageBayAt(carPos)?.bayNumber : null) ??
        this.tracksideAssets?.getAssignedGarage()?.bayNumber ??
        1;
      this.clearDrivingInput();
      this.audio.setMenuPaused(true);
      this.hud.setGarageBannerSuppressed(true);
      void this.carSetupModal.open(undefined, {
        garageContext: {
          bayNumber,
          sessionLabel: this.sessionMode === 'qualifying' ? 'QUALIFYING' : 'GARAGE',
        },
      });
    } else {
      this.hud.showNotification('STOP INSIDE YOUR GARAGE BAY TO EDIT CAR SETUP');
    }
  }

  private getTrackDisplayName(track = this.currentTrack): string {
    const content = getTrackContent(track);
    return `${content.name} (${content.length})`;
  }

  /**
   * Phase 4.5: Smart Near-Crash Track Recovery Respawn.
   * - Projects crash location p_crash onto track centerline spline to find s_crash.
   * - Invariant anti-exploit offset: s_respawn = max(0, s_crash - 8.0m).
   * - Queries centerline at s_respawn for road center p_track, tangent t, and normal n.
   * - Translates vehicle to p_car = p_track + 0.35m * n, facing along tangent t.
   * - Dynamics reset: v = 0, omega = 0, wheel spin = 0, gear = 1.
   * - 3.0s translucent non-colliding ghost invulnerability state with cyan shield aura.
   * - Latches lap timing to invalid (isLapValid = false).
   */
  public respawnCarNearCrash(reason: 'manual' | 'rollover' | 'offtrack' = 'manual'): void {
    if (!this.vehicle) return;

    const chassisPos = this.vehicle.chassisBody.translation();
    const currentPos = new THREE.Vector3(chassisPos.x, chassisPos.y, chassisPos.z);

    let respawnedInPit = false;
    if (this.currentTrack !== TrackMode.PROVING_GROUND && this.centerline) {
      const proj = this.centerline.projectPosition(currentPos, this.lastSampleIndex);
      const inPit = this.tracksideAssets?.isInPitLane(currentPos, proj.distanceMeters) ?? false;
      const pitPose = inPit ? this.tracksideAssets?.getPitRespawnPose(currentPos) : null;
      if (inPit && pitPose) {
        respawnedInPit = true;
        this.vehicle.respawn(
          pitPose.position.x,
          pitPose.position.y,
          pitPose.position.z,
          pitPose.yaw,
          pitPose.normal
        );
        const pitProj = this.centerline.projectPosition(pitPose.position, this.lastSampleIndex);
        this.streamer?.update(pitProj.distanceMeters);
        this.lastSampleIndex = Math.floor(pitProj.distanceMeters / this.centerline.sampleSpacingM);
      } else {
        const s_crash = proj.distanceMeters;
        const totalLen = this.centerline.totalLengthM;
        const s_respawn = (((s_crash - 8.0) % totalLen) + totalLen) % totalLen;

        const sampleIdx = Math.min(
          this.centerline.samples.length - 1,
          Math.max(0, Math.floor(s_respawn / this.centerline.sampleSpacingM))
        );
        const sample = this.centerline.getSample(sampleIdx);

        const normal = sample.normal.clone().normalize();
        const spawnPos = sample.position.clone().addScaledVector(normal, 0.55);
        const tangent = sample.tangent.clone().normalize();
        const spawnYaw = Math.atan2(tangent.x, tangent.z);

        this.vehicle.respawn(spawnPos.x, spawnPos.y, spawnPos.z, spawnYaw, normal);
        this.streamer?.update(s_respawn);
        this.lastSampleIndex = sampleIdx;
      }
    } else {
      const s_crash = Math.max(0, chassisPos.z);
      const s_respawn = Math.max(0, s_crash - 8.0);
      this.vehicle.respawn(0, 0.55, s_respawn, 0);
    }

    this.vehicle.condition.limits.reset();
    // Invalidate current lap on recovery respawn
    this.hasPrevChassisPose = false;
    this.lapTimer?.invalidateCurrentLap();

    // 3.0s Translucent Ghost Invulnerability with cyan shield aura
    this.ghostInvulnerableTimer = 3.0;
    this.wrongWayMonitor.reset();
    this.isWrongWayActive = false;
    this.isCurrentlyInPitLane = respawnedInPit;
    this.hud.setWrongWay(false);
    this.spawnGraceTimer = 3.0;
    this.rolloverTimer = 0;
    this.offTrackStuckTimer = 0;
    this.carMesh?.setGhostMode(true);
    this.webrtcLobby.setLocalGhostInvulnerable(true);
    this.keyboardSteeringFilter.reset();

    this.cameraCtrl?.reset();
    const triggerLabel = respawnedInPit
      ? 'RESPAWNED IN PIT LANE (-6M)'
      : reason === 'manual'
        ? 'RESPAWNED NEAR TRACK (-8M)'
        : reason === 'rollover'
          ? 'ROLLOVER RECOVERY (-8M)'
          : 'OFF-TRACK RECOVERY (-8M)';
    this.hud.showNotification(`${triggerLabel} • GHOST INVULNERABLE`);
  }

  private getCompositeInputs(dt: number): {
    steer: number;
    throttle: number;
    brake: number;
    steeringMode: SteeringInputMode;
  } {
    const steeringMode: SteeringInputMode = 'keyboard';
    if (steeringMode !== this.steeringInputMode) {
      this.steeringInputMode = steeringMode;
      this.keyboardSteer = 0;
      this.keyboardSteeringFilter.reset();
    }

    const keyThrottle = this.keyState.up ? 1.0 : 0.0;
    const keyBrake = this.keyState.down ? 1.0 : 0.0;

    const currentSpeedKmh = Math.abs(this.vehicle?.getTelemetry().speedKmh ?? 0);
    this.keyboardSteer = this.keyboardSteeringFilter.step(
      dt,
      this.keyState.left,
      this.keyState.right,
      currentSpeedKmh
    );

    return {
      steer: this.keyboardSteer,
      throttle: keyThrottle,
      brake: keyBrake,
      steeringMode,
    };
  }

  private mountCs2TelemetryHud(): void {
    if (typeof document === 'undefined' || !document.body) return;
    const existing = document.getElementById('cs2-telemetry-hud');
    const el = existing ?? document.createElement('div');
    if (!existing) {
      el.id = 'cs2-telemetry-hud';
      el.className = 'cs2-telemetry-hud';
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = `
        <div class="cs2-telem-row">
          <span class="cs2-telem-val is-ok" id="cs2-telem-max">Max --.-ms</span>
          <span class="cs2-telem-sep">|</span>
          <span class="cs2-telem-val is-ok" id="cs2-telem-fps">Avg --FPS</span>
        </div>
        <div class="cs2-telem-row cs2-telem-net">
          <span class="cs2-telem-val is-ok" id="cs2-telem-ping">-- ping</span>
          <span class="cs2-telem-val is-ok" id="cs2-telem-down">↓—</span>
          <span class="cs2-telem-val is-ok" id="cs2-telem-up">↑—</span>
        </div>
      `;
      document.body.appendChild(el);
    }
    this.cs2MaxEl = el.querySelector('#cs2-telem-max');
    this.cs2FpsEl = el.querySelector('#cs2-telem-fps');
    this.cs2PingEl = el.querySelector('#cs2-telem-ping');
    this.cs2DownEl = el.querySelector('#cs2-telem-down');
    this.cs2UpEl = el.querySelector('#cs2-telem-up');
  }

  private setCs2Stat(el: HTMLElement | null, text: string, tone: 'is-ok' | 'is-warn' | 'is-bad'): void {
    if (!el) return;
    if (el.textContent !== text) el.textContent = text;
    const cls = `cs2-telem-val ${tone}`;
    if (el.className !== cls) el.className = cls;
  }

  private updateCs2Telemetry(avgFps: number, peakMs: number): void {
    if (!this.cs2MaxEl) return;
    const maxTone = peakMs <= 16.7 ? 'is-ok' : peakMs <= 33.3 ? 'is-warn' : 'is-bad';
    const fpsTone = avgFps >= 55 ? 'is-ok' : avgFps >= 30 ? 'is-warn' : 'is-bad';
    this.setCs2Stat(this.cs2MaxEl, `Max ${peakMs.toFixed(1)}ms`, maxTone);
    this.setCs2Stat(this.cs2FpsEl, `Avg ${avgFps}FPS`, fpsTone);

    const net = this.webrtcLobby?.getTransportSummary?.();
    if (net && net.mode === 'p2p' && net.avgRttMs > 0) {
      const rtt = Math.round(net.avgRttMs);
      const pingTone = rtt < 70 ? 'is-ok' : rtt <= 130 ? 'is-warn' : 'is-bad';
      this.setCs2Stat(this.cs2PingEl, `${rtt} ping`, pingTone);
    } else if (net && net.mode === 'relay') {
      const label = net.avgRttMs > 0 ? `${Math.round(net.avgRttMs)} ping` : 'relay ping';
      this.setCs2Stat(this.cs2PingEl, label, 'is-warn');
    } else {
      this.setCs2Stat(this.cs2PingEl, '-- ping', 'is-ok');
    }
    const loss=this.webrtcLobby.getPoseLoss();
    const showLoss=(el:HTMLElement|null,arrow:string,value?:number)=>this.setCs2Stat(el,
      arrow+(value===undefined ? '—' : value.toFixed(1)+'%'),
      value===undefined || value<1 ? 'is-ok' : value<5 ? 'is-warn' : 'is-bad');
    showLoss(this.cs2DownEl,'↓',loss.down);
    showLoss(this.cs2UpEl,'↑',loss.up);
  }

  private mainLoop(now: number): void {
    requestAnimationFrame(this.mainLoop.bind(this));

    const rawFrameMs = this.lastFrameTime > 0 ? Math.max(0, Math.min(now - this.lastFrameTime, 500)) : 0;
    const frameDelta = Math.min(rawFrameMs / 1000, 0.1);
    this.lastFrameTime = now;
    if (rawFrameMs > this.cs2PeakFrameMs) this.cs2PeakFrameMs = rawFrameMs;

    // Calculate FPS & CS2-style peak frametime
    this.frameCount++;
    if (now - this.lastFpsUpdateTime > 500) {
      this.currentFps = Math.round((this.frameCount * 1000) / (now - this.lastFpsUpdateTime));
      const peakMs = this.cs2PeakFrameMs;
      this.cs2PeakFrameMs = 0;
      this.frameCount = 0;
      this.lastFpsUpdateTime = now;
      this.updateCs2Telemetry(this.currentFps, peakMs);
    }

    if (this.appState === AppState.LOADING) return;
    if (this.freeLookPointerId !== null && this.hasOpenModal()) {
      this.clearFreeLookDrag();
    }

    // 1. STATE: SHOWROOM TURNTABLE STAGE
    if (this.appState === AppState.SHOWROOM) {
      if (this.audio.isRunning()) {
        this.audio.stopEngine();
      }
      this.showroomStage.updateAndRender(this.stage.renderer, frameDelta);
      return;
    }

    // 2. STATE: ACTIVE RACING ON TRACK
    if (!this.vehicle || !this.carMesh || !this.cameraCtrl) return;

    const isSettingsOpen = this.settingsModal.isOpen() || this.carSetupModal.isOpen();
    this.hud.setGarageBannerSuppressed(isSettingsOpen);
    const isModalHoldActive =
      this.localRaceFinished ||
      this.raceResultsModal.isModalOpen() ||
      this.webrtcLobby.isModalOpen() ||
      isSettingsOpen ||
      this.hasOpenModal();
    const isMultiplayerSession = this.webrtcLobby.isConnectedToRoom() ||
      this.webrtcLobby.getPaddockRoster().length > 1;
    this.audio.setMenuPaused(isSettingsOpen || this.raceResultsModal.isModalOpen());
    if (isSettingsOpen) {
      this.clearDrivingInput();
      this.clearFreeLookDrag();
      if (!isMultiplayerSession) {
        this.physicsAccumulator = 0;
        this.stage.render();
        return;
      }
    }

    // Fixed timestep accumulator for 240 Hz Rapier physics
    // Clamp frameDelta to max 67ms (100% real-time down to 15 FPS, guards tab-switch spikes)
    const clampedDelta = Math.min(frameDelta, 0.067);
    this.physicsAccumulator += clampedDelta;
    const rawInputs = this.getCompositeInputs(frameDelta);
    const speedNow = Math.abs(this.vehicle.getTelemetry().speedKmh);
    const governed = this.raceDirector
      ? this.raceDirector.filterInputs(rawInputs.throttle, rawInputs.brake, speedNow)
      : { throttle: rawInputs.throttle, brake: rawInputs.brake, isGoverned: false };

    // Prevent vehicle from shifting into reverse during race start procedures or while any UI modal holds the car
    const isProcedureActive = Boolean(this.raceDirector?.isProcedureActive());
    const isRollingFormation = this.competitionField.rollingFormationActive;
    const isStandingGridHold = isProcedureActive && !isRollingFormation;
    const isQualiSession = this.sessionMode === 'qualifying';
    this.vehicle.setReverseLock(isProcedureActive || isModalHoldActive || this.pitManager.servicing);
    this.webrtcLobby.setGridStagingActive(isStandingGridHold);

    const inputs = {
      steer: rawInputs.steer,
      throttle: governed.throttle,
      brake: governed.brake,
    };
    if (isModalHoldActive) {
      inputs.steer = 0;
      inputs.throttle = 0;
      inputs.brake = speedNow > 0.4 ? 1 : 0;
    }
    const isF1Category = VehicleRegistry.getVehicle(this.selectedVehicleId).category === 'f1';
    const servicing = this.pitManager.servicing;
    if (servicing) {
      inputs.throttle = 0;
      inputs.brake = 1;
    }
    const effectiveHandbrake =
      this.keyState.handbrake || (isModalHoldActive && speedNow <= 0.4 && !isF1Category);

    // Step 2D dynamic drying line moisture & evaporation
    this.dryingLine.step(frameDelta);

    // Evaluate peer aerodynamic slipstream / dirty air before 240 Hz substeps
    const activePeers = this.webrtcLobby.getActivePeerPhysicsStates();
    if (activePeers.length && !isStandingGridHold && !isModalHoldActive)
      this.webrtcLobby.prepareContacts(this.vehicle.chassisBody,activePeers);
    const soloGrid = this.competitionField.grid;
    const soloContactActive = !!soloGrid && !isStandingGridHold && !isModalHoldActive &&
      (this.raceClockStartMs!==null || isQualiSession || isRollingFormation);
    const condition=this.vehicle.condition;
    const raceLive=this.raceClockStartMs!==null && !isProcedureActive && !this.localRaceFinished &&
      !isQualiSession && !this.isTimeTrialSession() && this.sessionMode!=='practice';
    const opponents = soloContactActive ? this.competitionField.nearbyPhysics(this.vehicle.chassisBody.translation()) : [];
    if ((activePeers.length || opponents.length) && !isStandingGridHold) {
      const currBodyPos = this.vehicle.chassisBody.translation();
      const currBodyRot = this.vehicle.chassisBody.rotation();
      const currBodyVel = this.vehicle.chassisBody.linvel();
      const horizontalSpeedMs = Math.hypot(currBodyVel.x, currBodyVel.z);
      const slipstream = computeMultiplayerSlipstream(
        currBodyPos,
        currBodyRot,
        horizontalSpeedMs,
        opponents.length && activePeers.length ? [...activePeers,...opponents] : opponents.length ? opponents : activePeers,
        performance.now() * 0.001
      );
      this.vehicle.setSlipstreamState(slipstream);
    } else {
      this.vehicle.setSlipstreamState(ZERO_SLIPSTREAM);
    }

    // Substep limiter: run up to 16 substeps (66.7ms physics) per frame -> 100% real-time down to 15 FPS
    const localSpec = this.carProfile;
    const activeVehicle = this.vehicle;
    const localHalfW = Math.max(0.84, Math.min(1.06, Math.max(localSpec.chassis.trackFrontM, localSpec.chassis.trackRearM) * 0.56));
    const localHalfL = Math.max(1.95, Math.min(2.65, localSpec.chassis.wheelbaseM * 0.82));
    if (!this.collisionRay) {
      this.collisionRay = new this.physicsWorld.rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    }
    if (!this.pushRay) {
      this.pushRay = new this.physicsWorld.rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    }
    const pushRay = this.pushRay;
    const collisionRay = this.collisionRay;
    const localContactSpec = {
      massKg: activeVehicle.getTotalMassKg(),
      halfWidthM: localHalfW,
      halfLengthM: localHalfL,
      canPushXZ: (nx: number, nz: number, dist: number): boolean => {
        const p = activeVehicle.chassisBody.translation();
        pushRay.origin.x = p.x;
        pushRay.origin.y = p.y + 0.5;
        pushRay.origin.z = p.z;
        pushRay.dir.x = nx;
        pushRay.dir.y = 0;
        pushRay.dir.z = nz;
        const hit = this.physicsWorld.world.castRay(
          pushRay,
          localHalfW + dist + 0.15,
          true,
          undefined,
          undefined,
          undefined,
          activeVehicle.chassisBody
        );
        return hit === null;
      },
    };
    let maxFrameImpactIntensity = 0;
    let frameImpactScrape = false;
    const maxSubSteps = 16;
    const physicsStart=performance.now();
    let subSteps = 0;
    while (this.physicsAccumulator >= this.fixedDt && subSteps < maxSubSteps) {
      const prevT = this.vehicle.chassisBody.translation();
      const prevR = this.vehicle.chassisBody.rotation();
      this.prevChassisPos.set(prevT.x, prevT.y, prevT.z);
      this.prevChassisQuat.set(prevR.x, prevR.y, prevR.z, prevR.w);
      this.hasPrevChassisPose = true;

      this.vehicle.step(
        this.fixedDt,
        inputs.steer,
        inputs.throttle,
        inputs.brake,
        effectiveHandbrake,
        rawInputs.steeringMode,
        this.manualTransmission && this.keyState.clutch ? 1 : 0
      );
      const preWall=this.vehicle.chassisBody.linvel();
      this.physicsWorld.step();
      // Measure only the impulse inside this step. Respawns, network corrections
      // and car-to-car impulses must not also be counted as wall impacts.
      const postWall=this.vehicle.chassisBody.linvel();
      const dx=postWall.x-preWall.x,dz=postWall.z-preWall.z;
      if (dx*dx+dz*dz>12.25 && !isModalHoldActive) this.recordImpact(dx,dz);
      if (
        activePeers.length > 0 &&
        this.webrtcLobby.lobbyConfig.collisionEnabled &&
        !this.webrtcLobby.isLocalGhostInvulnerableActive() &&
        !isStandingGridHold && !isModalHoldActive
      ) {
        const res = resolvePeerVehicleContacts(this.vehicle.chassisBody, activePeers, this.fixedDt, localContactSpec);
        if (res.impact) this.recordImpact(res.impact.x,res.impact.z,res.impact.fault==='local');
        if (res.collided && (res.impactIntensity ?? 0) > maxFrameImpactIntensity) {
          maxFrameImpactIntensity = res.impactIntensity ?? 0;
          frameImpactScrape = Boolean(res.isScrape);
        }
      }
      if (soloGrid?.contact !== false && opponents.length && !this.webrtcLobby.isLocalGhostInvulnerableActive()) {
        // Predict the kinematic opponents between render frames to avoid repeated
        // impacts against a stationary proxy at 240 Hz.
        for (const other of opponents) {
          other.pos[0] += other.vel[0]*this.fixedDt;
          other.pos[2] += other.vel[2]*this.fixedDt;
        }
        const res = resolvePeerVehicleContacts(this.vehicle.chassisBody, opponents, this.fixedDt, localContactSpec);
        if (res.impact) this.recordImpact(res.impact.x,res.impact.z,res.impact.fault==='local');
        if (res.collided && (res.impactIntensity ?? 0) > maxFrameImpactIntensity) {
          maxFrameImpactIntensity = res.impactIntensity ?? 0;
          frameImpactScrape = Boolean(res.isScrape);
        }
      }

      // 240 Hz Anti-Submarine Ground-Deck Guard: prevents chassis underbody from punching
      // through the thin 1-sided trimesh road deck during high-speed impacts or wall brushes.
      const postPos = this.vehicle.chassisBody.translation();
      const postVel = this.vehicle.chassisBody.linvel();
      if (this.hasPrevStepVel) {
        const dvh = Math.hypot(postVel.x - this.prevStepVelX, postVel.z - this.prevStepVelZ);
        if (dvh > 3.5) {
          const wallInt = Math.min(1, dvh / 14);
          if (wallInt > maxFrameImpactIntensity) {
            maxFrameImpactIntensity = wallInt;
            frameImpactScrape = false;
          }
        }
      }
      this.prevStepVelX = postVel.x;
      this.prevStepVelZ = postVel.z;
      this.hasPrevStepVel = true;

      collisionRay.origin.x = postPos.x;
      collisionRay.origin.y = postPos.y + 1.4;
      collisionRay.origin.z = postPos.z;
      const floorHit = this.physicsWorld.world.castRay(
        collisionRay,
        5.0,
        true,
        undefined,
        undefined,
        undefined,
        this.vehicle.chassisBody
      );
      if (floorHit !== null) {
        const floorY = postPos.y + 1.4 - floorHit.timeOfImpact;
        if (postPos.y < floorY + 0.16 && postPos.y > floorY - 3.5) {
          this.vehicle.chassisBody.setTranslation(
            { x: postPos.x, y: floorY + 0.22, z: postPos.z },
            true
          );
          if (postVel.y < 0) {
            this.vehicle.chassisBody.setLinvel({ x: postVel.x, y: 0, z: postVel.z }, true);
          }
          const postAw = this.vehicle.chassisBody.angvel();
          this.vehicle.chassisBody.setAngvel(
            { x: postAw.x * 0.65, y: postAw.y, z: postAw.z * 0.65 },
            true
          );
        }
      }

      this.physicsAccumulator -= this.fixedDt;
      subSteps++;
    }
    const physicsMs=performance.now()-physicsStart;
    if (maxFrameImpactIntensity > 0.08) {
      this.audio.triggerCollisionImpact(maxFrameImpactIntensity, frameImpactScrape);
    }
    const incident=soloGrid ? this.competitionField.lastIncident : this.webrtcLobby.lastIncident;
    const clock=soloGrid ? this.competitionField.elapsed*1000 : performance.now();
    const involved = !soloGrid || !this.competitionField.lastIncident?.peerId ||
      this.competitionField.lastIncident.peerId===this.webrtcLobby.getLocalPeerId();
    if (involved && incident && condition.penalty===0 && clock-(soloGrid ? incident.at*1000 : incident.at)<120 && now-this.lastContactNotice>3500) {
      this.lastContactNotice=now;
      this.hud.showNotification(incident.fault==='unclear' ? 'CONTACT · RACING INCIDENT' :
        'REAR CONTACT · '+(incident.fault==='local' ? 'YOU HIT THE CAR AHEAD' : 'HIT FROM BEHIND'),2400);
    }
    // Cap only extreme overflow (> 2 substeps) without wiping fractional remainder
    if (this.physicsAccumulator > this.fixedDt * 2) {
      this.physicsAccumulator = this.fixedDt;
    }

    // Telemetry & Physical Metrics
    const telemetry = this.vehicle.getTelemetry();
    const speed = Math.abs(telemetry.speedKmh);
    const chassisPos = this.vehicle.chassisBody.translation();
    const chassisRot = this.vehicle.chassisBody.rotation();
    this.currChassisPos.set(chassisPos.x, chassisPos.y, chassisPos.z);
    this.currChassisQuat.set(chassisRot.x, chassisRot.y, chassisRot.z, chassisRot.w);

    const interpAlpha = this.hasPrevChassisPose
      ? THREE.MathUtils.clamp(this.physicsAccumulator / this.fixedDt, 0, 1)
      : 1.0;
    this.renderChassisPos.lerpVectors(this.prevChassisPos, this.currChassisPos, interpAlpha);
    this.renderChassisQuat.slerpQuaternions(this.prevChassisQuat, this.currChassisQuat, interpAlpha);
    if (!this.hasPrevChassisPose) {
      this.renderChassisPos.copy(this.currChassisPos);
      this.renderChassisQuat.copy(this.currChassisQuat);
    }

    // Max session & current lap speed
    if (speed > this.sessionMaxSpeed) {
      this.sessionMaxSpeed = speed;
    }
    if (speed > this.lapMaxSpeedKmh) {
      this.lapMaxSpeedKmh = speed;
    }

    // Phase I: Accumulate telemetry activity step (distance, flight time, max speed)
    const stepDistanceM = (speed * (1000 / 3600)) * frameDelta;
    const isAirborne = telemetry.suspensionCompression.every((c) => c < 0.005);
    this.driverManager.accumulateSessionStep(stepDistanceM, speed, isAirborne, frameDelta);

    let fieldMs=0;
    let inGarageBay = false;
    let playerTrackProj: ReturnType<NordschleifeCenterline['projectPosition']> | null = null;
    if (this.currentTrack !== TrackMode.PROVING_GROUND && this.centerline && this.streamer && this.lapTimer) {
      this.carPosScratch.set(chassisPos.x, chassisPos.y, chassisPos.z);
      const proj = this.centerline.projectPosition(this.carPosScratch, this.lastSampleIndex);
      playerTrackProj = proj;
      this.lastSampleIndex = Math.floor(proj.distanceMeters / this.centerline.sampleSpacingM);
      const latSign = Math.sign(proj.distanceFromCenterlineMeters);
      this.vehicle.currentTrackDistanceM = proj.distanceMeters;
      this.vehicle.currentLateralOffsetM = proj.distanceFromCenterlineMeters;
      inGarageBay = Boolean(this.tracksideAssets?.isInGarageBay(this.carPosScratch));
      this.isCurrentlyInPitLane =
        (this.tracksideAssets?.isInPitLane(this.carPosScratch, proj.distanceMeters) ?? false) ||
        inGarageBay;

      // Instant Safety Catch: If vehicle breached barrier/terrain or fell below road/terrain level
      const terrainY = this.activeDem
        ? sampleDem(
            this.activeDem,
            this.carPosScratch.x,
            this.carPosScratch.z,
            proj.projectedPosition.y
          )
        : proj.projectedPosition.y;
      // Wide gravel beds are supported by the road mesh, even when the
      // raw hillside DEM rises above them. Keep the fall-through checks.
      let roadCut = 16;
      if (usesDetailedSurface(this.currentTrack) && this.activeCircuitFeatures) {
        const i = Math.min(this.lastSampleIndex, this.centerline.samples.length - 1);
        const widths = latSign < 0 ? this.activeCircuitFeatures.leftBarrierM : this.activeCircuitFeatures.rightBarrierM;
        roadCut = Math.max(roadCut, this.centerline.samples[i].trackWidth / 2 + (widths[i] ?? 0) + 2);
      }
      const paths = this.activeCircuitFeatures?.barrierPaths;
      if (paths && Math.abs(this.vehicle.currentLateralOffsetM) > roadCut) {
        for (const path of paths) {
          const pts = path.points;
          if (pts.length && proj.distanceMeters >= pts[0][0] && proj.distanceMeters <= pts[pts.length - 1][0])
            roadCut = Math.max(roadCut, path.recoveryRadiusM);
        }
      }
      const isFarOutsideRoadCut = Math.abs(this.vehicle.currentLateralOffsetM) > roadCut;
      const isBreached = this.isCurrentlyInPitLane || inGarageBay
        ? this.carPosScratch.y < proj.projectedPosition.y - 8.0 ||
          this.carPosScratch.y < this.activeMinTrackY - 30.0
        : (isFarOutsideRoadCut && this.carPosScratch.y < terrainY - 1.5) ||
          this.carPosScratch.y < proj.projectedPosition.y - 3.2 ||
          this.carPosScratch.y < this.activeMinTrackY - 30.0 ||
          Math.abs(this.vehicle.currentLateralOffsetM) > Math.max(28, roadCut + 2);
      if (isBreached) {
        this.respawnCarNearCrash('offtrack');
      }

      // Wrong-way detection with spin hysteresis + lap invalidation + auto-ghost in multiplayer
      const wwVel = this.vehicle.chassisBody.linvel();
      this.carForwardScratch.set(0, 0, 1).applyQuaternion(this.currChassisQuat);
      const ww = this.wrongWayMonitor.update(
        frameDelta,
        this.carForwardScratch,
        proj.tangent,
        wwVel,
        isProcedureActive
      );
      this.isWrongWayActive = ww.isWrongWay;
      this.hud.setWrongWay(ww.isWrongWay);
      if (ww.justActivated) {
        this.lapTimer.invalidateCurrentLap();
      }

      // Dynamic 3-chunk window streaming
      this.streamer.update(proj.distanceMeters);

      // Start/finish and circuit-specific sector timing with live delta splits
      const previousLap = this.latestLapTelemetry?.lapCount ?? 0;
      const started = previousLap > 0;
      const pitQualifying = this.sessionMode === 'qualifying' && this.isCurrentlyInPitLane;
      const nearest = this.centerline.samples[Math.round(proj.distanceMeters / this.centerline.sampleSpacingM) % this.centerline.samples.length];
      const trackWidth = nearest.trackWidth;
      const outside = !this.isCurrentlyInPitLane && beyondTrack(proj.distanceFromCenterlineMeters,
        trackWidth, this.limitsRight.set(1,0,0).applyQuaternion(this.currChassisQuat).dot(nearest.binormal),
        this.carForwardScratch.dot(nearest.binormal), this.vehicle.wheels);
      const wasValid = this.latestLapTelemetry?.isLapValid;
      // Race laps still count for distance. Keep cuts out of records and ghosts.
      const beyondLimits = outside || this.isCurrentlyInPitLane;
      this.latestLapTelemetry = this.lapTimer.update(proj.distanceMeters,
        !raceLive && beyondLimits, now, raceLive && beyondLimits);
      if (outside && wasValid && !this.latestLapTelemetry.isLapValid && (isQualiSession || this.isTimeTrialSession()))
        this.hud.showNotification('TRACK LIMITS · LAP INVALIDATED', 3000);
      if (pitQualifying) {
        this.lapTimer.invalidateCurrentLap();
        this.qualifyingTimedLapStarted = false;
      }
      if(!started && this.latestLapTelemetry.lapCount) this.vehicle.beginFuelLap();
      this.currentLandmarkName = proj.landmarkName;
      const sector=this.lapTimer.flagSectorAt(proj.distanceMeters);
      const onRoad=!this.isCurrentlyInPitLane && !isProcedureActive && !this.localRaceFinished &&
        !isModalHoldActive && Math.abs(this.vehicle.currentLateralOffsetM)<trackWidth/2+1;
      if (condition.tick(clampedDelta,sector,speed,onRoad && (raceLive || isQualiSession),
          raceLive && this.competitionField.flagStatus===RaceFlagStatus.FULL_YELLOW))
        this.hud.showNotification('FULL COURSE YELLOW · SPEEDING +5s',3500);
      const limits = condition.limits;
      const humans = this.webrtcLobby.getRaceTimingSnapshot()?.standings;
      if (!raceLive || !condition.penaltiesEnabled || soloGrid?.limits === false ||
          this.isCurrentlyInPitLane || this.isWrongWayActive || isBreached) {
        if (limits.reviewing) limits.reset();
      } else if (this.limitsLine && !isModalHoldActive && (outside || limits.reviewing)) {
        const length = this.centerline.totalLengthM;
        const d = proj.distanceMeters + this.limitsRight.subVectors(this.carPosScratch,proj.projectedPosition).dot(proj.tangent);
        const distance = this.latestLapTelemetry.completedLapCount * length + d;
        for (const car of this.competitionField.cars) {
          if (car.inGarage || car.pit || car.remotePit || car.finish !== null) continue;
          limits.observe(car.id, car.completed * length + car.distanceM - distance, car.speedKmh);
        }
        for (const peer of activePeers) {
          const row = humans?.find(r => r.peerId === peer.peerId);
          if (row?.status !== 'racing' || row.inPits || !row.isConnected) continue;
          const hit = this.centerline.projectPosition(this.limitsRight.fromArray(peer.pos),
            Math.floor(row.lapProgressRatio * this.centerline.samples.length));
          if (!hit.isOffTrack && !this.tracksideAssets?.isInPitLane(this.limitsRight,hit.distanceMeters))
            limits.observe(peer.peerId, row.completedLaps * length + hit.distanceMeters - distance, peer.speedKmh);
        }
        const message = limits.tick(frameDelta, outside, (d+length)%length, this.limitsLine,
          this.latestLapTelemetry.completedLapCount >= this.sessionLapCount);
        if (message) this.hud.showNotification(message,3000);
      }
      // The host includes human cautions in the shared field. Human-only
      // lobbies use the same timing stream even with no AI frames.
      let warnings=condition.caution && !this.isCurrentlyInPitLane ? 1<<(condition.caution-1) : 0;
      if (humans) for (const row of humans) {
        if (row.peerId!==this.webrtcLobby.getLocalPeerId() && row.isConnected && row.status==='racing' &&
            row.cautionSector && row.cautionSector<=10) warnings|=1<<(row.cautionSector-1);
      }
      this.competitionField.setHumanWarnings(warnings);
      const flag=this.competitionField.flagStatus;
      const yellow=raceLive && onRoad && (flag===RaceFlagStatus.FULL_YELLOW || flag==='SECTOR_'+sector+'_YELLOW');
      condition.yellowStep(clampedDelta,yellow);
      if (condition.penaltiesEnabled && yellow && this.centerline) {
        const length=this.centerline.totalLengthM;
        const observe=(id:string,d:number,kmh:number)=>{
          const gap=(d-proj.distanceMeters+length*1.5)%length-length*.5;
          if (condition.checkPass(id,gap,kmh))
            this.hud.showNotification('PASS UNDER YELLOW · +5s',3500);
        };
        for (const car of this.competitionField.cars) if (!car.inGarage && !car.pit && !car.remotePit && car.finish===null)
          observe(car.id,car.distanceM,car.speedKmh);
        for (const peer of activePeers) {
          const row=humans?.find(r=>r.peerId===peer.peerId);
          if (row?.status!=='racing' || row.inPits) continue;
          const point=new THREE.Vector3().fromArray(peer.pos);
          const hit=this.centerline.projectPosition(point,Math.floor(row.lapProgressRatio*this.centerline.samples.length));
          if (!hit.isOffTrack && !this.tracksideAssets?.isInPitLane(point,hit.distanceMeters))
            observe(peer.peerId,hit.distanceMeters,peer.speedKmh);
        }
      }

      // Phase 4 Qualifying: Crossing S/F line on track commences the official timed hotlap
      if (
        this.sessionMode === 'qualifying' &&
        !this.qualifyingTimedLapStarted &&
        !this.isCurrentlyInPitLane &&
        this.latestLapTelemetry.isLapValid && this.latestLapTelemetry.lapCount >= 1 &&
        proj.distanceMeters < 500
      ) {
        this.qualifyingTimedLapStarted = true;
        this.hud.showNotification('🟢 TIMED HOTLAP COMMENCED! PUSH FOR POLE POSITION!');
      }

      // Ghost car recording & playback
      const completedLap = this.latestLapTelemetry.lastCompletedLap;
      if (completedLap && this.latestLapTelemetry.completedLapCount > this.lastLapCountForGhost) {
        this.lastLapCountForGhost = this.latestLapTelemetry.completedLapCount;
        this.vehicle.onNewLap();
        this.completedLapTimesMs.push(completedLap.timeMs);
        // Capture this exact lap's recording BEFORE onLapCompleted() clears currentRecording.
        const rawGhostFrames = completedLap.recordEligible
          ? this.ghostCarManager.getCurrentLapRecording()
          : [];
        this.ghostCarManager.onLapCompleted(completedLap.timeMs, completedLap.recordEligible);
        if (
          this.activeChallengeGhost &&
          completedLap.recordEligible &&
          completedLap.timeMs < this.activeChallengeGhost.lapTimeMs
        ) {
          const marginSec = ((this.activeChallengeGhost.lapTimeMs - completedLap.timeMs) / 1000).toFixed(3);
          this.hud.showNotification(
            `BEAT ${this.activeChallengeGhost.driverTag}'S GHOST BY ${marginSec}s!`,
            5500
          );
        }

        const sectorSplits = completedLap.sectorTimesMs.filter(
          (s): s is number => s !== null && isFinite(s)
        );
        const inputCategory: InputCategory = 'keyboard';
        const isGhostMonotonic =
          completedLap.isValid &&
          rawGhostFrames.length >= 5 &&
          rawGhostFrames.every((f, idx) => idx === 0 || f.timeMs >= rawGhostFrames[idx - 1].timeMs);
        const safeGhostPayload = isGhostMonotonic
          ? compactGhostTrajectory(rawGhostFrames, 600)
          : undefined;
        const completedLapTimeMs = completedLap.timeMs;
        const submittedLapMaxSpeedKmh = Math.max(this.lapMaxSpeedKmh, 1);
        this.lapMaxSpeedKmh = 0;

        if (completedLap.recordEligible) this.driverManager.submitLap(
          this.currentTrack,
          this.carProfile.id,
          this.carProfile.class,
          this.environmentManager.getState().weather,
          inputCategory,
          completedLapTimeMs,
          sectorSplits,
          submittedLapMaxSpeedKmh,
          completedLap.isValid,
          safeGhostPayload
        ).then((res) => {
          if (res.accepted) {
            if (res.persistedShared === false) {
              this.hud.showNotification(
                `LAP RECORDED LOCALLY (CLOUD SYNC FAILED — CHECK LEADERBOARD)`,
                5000
              );
            } else if (res.newWorldRecord) {
              const wrLabel =
                res.classWorldRecord && !res.overallWorldRecord
                  ? `NEW ${this.carProfile.class.toUpperCase()} WORLD RECORD!`
                  : 'NEW WORLD RECORD! RANK #1';
              this.hud.showNotification(`${wrLabel} (${(completedLapTimeMs / 1000).toFixed(3)}s)`, 5500);
              if (this.isMultiplayerSession()) {
                this.webrtcLobby.broadcastWorldRecord(
                  this.driverManager.getDriverTag(),
                  this.currentTrack,
                  this.carProfile.class,
                  completedLapTimeMs
                );
              }
            } else if (res.newPersonalBest) {
              this.hud.showNotification(`PERSONAL BEST! RANK #${res.leaderboardRank} (${(completedLapTimeMs / 1000).toFixed(3)}s)`);
            } else {
              this.hud.showNotification(`LAP VERIFIED - RANK #${res.leaderboardRank}`);
            }
            if (this.leaderboardModal.isModalOpen()) {
              void this.leaderboardModal.refresh();
            }
          } else {
            const rejectReason = res.reason || 'Submission failed';
            console.warn('[Anti-Cheat / Submit Reject]', rejectReason);
            this.hud.showNotification(`LAP NOT RANKED: ${rejectReason}`, 5000);
          }
        });

        if (this.sessionMode === 'qualifying' && !isSpaSpecCircuit(this.currentTrack) && completedLap.isValid && this.latestLapTelemetry.bestLapTimeMs !== null) {
          this.webrtcLobby.broadcastQualiResult(
            this.latestLapTelemetry.bestLapTimeMs,
            this.selectedCarNumber
          );
        }

        if (
          this.sessionMode !== 'qualifying' &&
          this.sessionMode !== 'time_attack' &&
          this.sessionMode !== 'time_trial' &&
          this.sessionMode !== 'practice' &&
          this.latestLapTelemetry.completedLapCount >= this.sessionLapCount &&
          !this.localRaceFinished
        ) {
          this.localRaceFinished = true;
          this.raceFinishTimeMs = this.raceClockStartMs !== null
            ? completedLap.completedAtMs - this.raceClockStartMs
            : this.completedLapTimesMs.reduce((sum, lapMs) => sum + lapMs, 0);
          this.sendLocalRaceTiming(now);
          const result = this.competitionField.timing(this.webrtcLobby.getRaceTimingSnapshot(),true)?.standings.find(
            (entry) => entry.peerId === this.webrtcLobby.getLocalPeerId()
          );
          const position = result?.classPosition ?? result?.finishPosition ?? '--';
          this.hud.showNotification(`CHEQUERED FLAG · ${result?.division ?? ''} P${position}`, 5000);
        }
      }

      if (this.webrtcLobby.isTimingSessionActive()) {
        this.timingUpdateAccumulatorMs += frameDelta * 1000;
        // Publish crossings immediately so the flag cannot catch a stale lap count.
        const crossedInQualifying = this.sessionMode === 'qualifying' &&
          this.latestLapTelemetry.lapCount !== previousLap;
        if (crossedInQualifying || this.timingUpdateAccumulatorMs >= 200) {
          this.timingUpdateAccumulatorMs = 0;
          this.sendLocalRaceTiming(now);
        }
      }

      if (this.latestLapTelemetry.lapCount > 0) {
        this.ghostCarManager.recordSample(
          this.latestLapTelemetry.currentLapTimeMs,
          proj.distanceMeters,
          [chassisPos.x, chassisPos.y, chassisPos.z],
          [chassisRot.x, chassisRot.y, chassisRot.z, chassisRot.w],
          this.vehicle.wheels[0].steerAngleRad,
          this.carMesh.getWheelSpinRad(0)
        );
      }
      if (!this.isTimeTrialSession() || this.isMultiplayerSession() || this.latestLapTelemetry.lapCount === 0) {
        if (!this.isTimeTrialSession() || this.isMultiplayerSession()) {
          this.ghostCarManager.setPlaybackEnabled(false);
        }
        this.ghostCarManager.meshGroup.visible = false;
      } else {
        this.ghostCarManager.updatePlayback(this.latestLapTelemetry.currentLapTimeMs);
      }

      // Update AI Competitor Field Simulation along circuit spline
      const sessionFinal = this.webrtcLobby.getRaceTimingSnapshot()?.isFinal;
      // Settings and the local chequered flag only hold the host's own car.
      // Keep simulating the other drivers until the shared result is final.
      const runField = !sessionFinal && (this.isMultiplayerSession() || !isModalHoldActive);
      if (this.aiRigs.length) {
        const fieldStart=performance.now();
        const shadows=this.fieldShadows;
        if(shadows) shadows.count=0;
        const isQualiField = this.competitionField.sessionMode === 'qualifying';
        const isMp = this.isMultiplayerSession();
        const isMpGuest = isMp && !this.webrtcLobby.getIsHost();
        if (isMpGuest && runField) {
          this.competitionField.followHost(clampedDelta);
        } else if ((isQualiField || this.competitionField.rollingFormationActive || this.raceClockStartMs !== null) && runField && !isMpGuest) {
          const line = this.centerline;
          const along = (point: THREE.Vector3, hit: typeof proj) =>
            (hit.distanceMeters + point.clone().sub(hit.projectedPosition).dot(hit.tangent) +
              line.totalLengthM) % line.totalLengthM;
          const standings = isMp ? this.webrtcLobby.getRaceTimingSnapshot()?.standings : undefined;
          const traffic = [];
          for (const peer of activePeers) {
            const timing = standings?.find(row => row.peerId === peer.peerId);
            if (timing && timing.status !== 'racing') continue;
            const point = new THREE.Vector3().fromArray(peer.pos);
            const hit = line.projectPosition(point, Math.floor((timing?.lapProgressRatio ?? 0)*line.samples.length));
            if (Math.abs(hit.distanceFromCenterlineMeters)>7 || Math.abs(point.y-hit.projectedPosition.y)>4 ||
                this.tracksideAssets?.isInPitLane(point,hit.distanceMeters)) continue;
            traffic.push({peerId:peer.peerId, flashing:peer.flashing, distanceM:along(point,hit), offset:hit.distanceFromCenterlineMeters,
              speedKmh:peer.speedKmh, completed:timing?.completedLaps ?? 0,
              division:soloGrid?.entries.find(e=>e.peerId===peer.peerId)?.division});
            if ((isQualiField || this.raceClockStartMs!==null) && soloGrid?.contact &&
                this.webrtcLobby.lobbyConfig.collisionEnabled) this.competitionField.resolveGuestContact(peer,clampedDelta);
          }
          this.competitionField.update(along(this.carPosScratch,proj), speed, clampedDelta,
            this.isCurrentlyInPitLane || this.localRaceFinished ? 20 : this.vehicle.currentLateralOffsetM,
            this.dryingLine.getAmbientWetness(),traffic,this.latestLapTelemetry?.completedLapCount ?? 0, this.carMesh.flashing);
          if (isMp && this.webrtcLobby.getIsHost()) {
            this.fieldFrameAccumulatorMs += frameDelta * 1000;
            if (this.fieldFrameAccumulatorMs >= 100) {
              this.fieldFrameAccumulatorMs = 0;
              this.webrtcLobby.broadcastFieldFrame(captureField(this.competitionField));
            }
          }
        }
        const preset = this.graphicsSettings.getSettings().qualityPreset;
        const maxAiDistSq = (preset === 'performance' ? 240 : preset === 'high' ? 310 : 380) ** 2;
        let detailRangeSq = (preset === 'performance' ? 18 : preset === 'high' ? 26 : 34) ** 2;
        let nearbyCount=0;
        for (const batch of this.fieldBatches.values()) batch.resetCasters();
        const shadowRangeSq = Math.min(detailRangeSq,45 ** 2);
        // Identify the 4 closest AI cars within 45m to cap active shadow casters
        const shadowSlots: Array<{ idx: number; distSq: number }> = [];
        for (let i = 0; i < this.competitionField.cars.length; i++) {
          const car = this.competitionField.cars[i];
          if (car.inGarage) continue;
          const distSq = car.worldPos.distanceToSquared(this.carPosScratch);
          if (distSq<100**2) nearbyCount++;
          if (distSq < shadowRangeSq) {
            shadowSlots.push({ idx: i, distSq });
          }
        }
        // Hysteresis prevents repeated switches as a pack spreads out.
        this.denseTraffic=nearbyCount>=(this.denseTraffic ? 9 : 14);
        if (this.denseTraffic || this.stage.postProcessing.budget.scale <= .76) {
          detailRangeSq=Math.min(detailRangeSq,12**2);
        }
        if (shadowSlots.length > 4) shadowSlots.sort((a, b) => a.distSq - b.distSq);
        let sh0 = -1, sh1 = -1, sh2 = -1, sh3 = -1;
        if (shadowSlots.length > 0) sh0 = shadowSlots[0].idx;
        if (shadowSlots.length > 1) sh1 = shadowSlots[1].idx;
        if (shadowSlots.length > 2) sh2 = shadowSlots[2].idx;
        if (shadowSlots.length > 3) sh3 = shadowSlots[3].idx;

        this.stage.camera.getWorldDirection(this.camForwardScratch);
        const cockpit=this.cameraCtrl.mode===CameraViewMode.COCKPIT;
        const aiHeadlights=this.environmentManager.automaticHeadlights;
        for (const [i, car] of this.competitionField.cars.entries()) {
          const rig = this.aiRigs[i];
          const batch = this.batchForCar[i];
          if (batch && (car.inGarage || car.worldPos.distanceToSquared(this.carPosScratch)>=110**2))
            rig.updateFieldLabel(this.stage.scene,false);
          if (car.inGarage) {
            rig.root.visible = false;
            continue;
          }
          const distSq = car.worldPos.distanceToSquared(this.carPosScratch);
          rig.root.visible = distSq < maxAiDistSq;
          if (!rig.root.visible) continue;
          const allowShadow = i === sh0 || i === sh1 || i === sh2 || i === sh3;

          const modelOffsetY = this.aiModelOffsetsY[i] ?? 0;
          rig.root.position.copy(car.worldPos).addScaledVector(car.up, -modelOffsetY);
          this.aiSide.crossVectors(car.up, car.forward).normalize();
          this.aiBasis.makeBasis(this.aiSide, car.up, car.forward);
          rig.root.quaternion.setFromRotationMatrix(this.aiBasis).normalize();
          if (allowShadow && batch?.hasProxy) {
            rig.root.updateMatrix();
            batch.addCaster(rig.root.matrix);
          }
          if(shadows && distSq<100**2) {
            this.shadowOffset.copy(car.worldPos).addScaledVector(car.up,.055);
            this.shadowPose.makeRotationFromQuaternion(rig.root.quaternion).setPosition(this.shadowOffset);
            shadows.setMatrixAt(shadows.count++,this.shadowPose);
          }
          if (batch && distSq < 110**2) {
            rig.setDriverIdentity(car.number,car.name);
            rig.updateFieldLabel(this.stage.scene,true);
          }
          // A mirror occupies only a fraction of the screen. Switch earlier
          // behind the camera, keeping cars alongside at normal detail.
          const inRear = cockpit && this.aiSide.subVectors(car.worldPos,this.carPosScratch)
            .dot(this.camForwardScratch)<-7;
          const flash=flashPulse((car.flashUntil ?? 0)-this.competitionField.elapsed);
          if (batch && distSq > (inRear ? 7**2 : detailRangeSq)) {
            rig.root.visible = false;
            rig.root.updateMatrix();
            batch.add(rig.root.matrix,car.braking,aiHeadlights,flash);
            continue;
          }
          rig.setDistanceLod(distSq, allowShadow && !batch?.hasProxy);
          if (!batch) rig.setDriverIdentity(car.number, car.name);
          rig.state.contactMask = 15 | (car.braking ? REMOTE_FLAG_BRAKE_LIGHTS : 0) |
            (aiHeadlights ? REMOTE_FLAG_HEADLIGHTS : 0) | (flash ? REMOTE_FLAG_FLASH : 0);
          rig.state.spinRad.fill(car.spin);
          rig.state.steerRad[0] = rig.state.steerRad[1] = Math.atan(2.7 * car.curvature);
          rig.update();
        }
        if(shadows) shadows.instanceMatrix.needsUpdate=true;
        fieldMs=performance.now()-fieldStart;
      }

      if (runField && this.sessionMode === 'qualifying' && isSpaSpecCircuit(this.currentTrack)) {
        this.webrtcLobby.advanceSpaQualifying(clampedDelta, this.competitionField.cars.some(c => c.qualiPhase === 'push'));
      }
      telemetry.distanceM = this.latestLapTelemetry.trackDistanceM;
      telemetry.lapTimeSeconds = this.latestLapTelemetry.currentLapTimeMs / 1000;
      telemetry.bestLapSeconds = this.latestLapTelemetry.bestLapTimeMs ? this.latestLapTelemetry.bestLapTimeMs / 1000 : null;
      telemetry.liveDeltaMs = this.latestLapTelemetry.liveDeltaMs;
      telemetry.currentSectorIndex = this.latestLapTelemetry.currentSectorIndex;
      telemetry.sectorSplits = this.latestLapTelemetry.sectorSplits;
      telemetry.maxSpeedKmh = this.sessionMaxSpeed;
    } else {
      this.vehicle.currentTrackDistanceM = Math.max(0, chassisPos.z);
      this.vehicle.currentLateralOffsetM = chassisPos.x;
      // Sprint 0-100 & 0-200 km/h tracking
      if (speed < 1.0 && inputs.throttle > 0.8) {
        this.isSprintTracking = true;
        this.sprintStartTime = now;
        this.sprintResult = null;
        this.sprint200Result = null;
      } else if (this.isSprintTracking && this.sprintStartTime !== null) {
        if (speed >= 100.0 && this.sprintResult === null) {
          this.sprintResult = (now - this.sprintStartTime) / 1000;
          console.log(`0-100 km/h Sprint: ${this.sprintResult.toFixed(2)}s`);
        }
        if (speed >= 200.0 && this.sprint200Result === null) {
          this.sprint200Result = (now - this.sprintStartTime) / 1000;
          console.log(`0-200 km/h Sprint: ${this.sprint200Result.toFixed(2)}s`);
        }
      }

      telemetry.sprint0to100Time = this.sprintResult;
      telemetry.sprint0to200Time = this.sprint200Result;
      telemetry.maxSpeedKmh = this.sessionMaxSpeed;
      telemetry.distanceM = Math.max(0, chassisPos.z);
    }

    // Update 3D car mesh with accumulator-interpolated render pose
    this.carMesh.update(
      frameDelta,
      this.renderChassisPos,
      this.renderChassisQuat,
      interpAlpha
    );

    // Update Rear-View mirror look-behind state from keyboard
    this.cameraCtrl.setRearView(this.keyState.rearView);

    // Update dynamic camera rig with accumulator-interpolated render pose
    this.cameraCtrl.setGarageCameraClamp(inGarageBay);
    this.cameraCtrl.update(frameDelta, this.renderChassisPos, this.renderChassisQuat);

    // Step Phase 3.3 & Phase 5B Dynamic Environment (Day/Night sun cycle, exterior rain, dry windshield glare)
    const linVel = this.vehicle.chassisBody.linvel();
    this.carVelScratch.set(linVel.x, linVel.y, linVel.z);
    // Step dynamic weather, racing-line drying & snow melt
    const prevSnap = this.environmentManager.getLastSnapshot();
    this.dryingLine.stepWeather(
      frameDelta,
      prevSnap?.rainIntensity ?? 0,
      prevSnap?.snowIntensity ?? 0,
      prevSnap?.ambientTempC ?? 18,
      prevSnap?.trackTempC ?? 22,
      prevSnap?.windSpeedMs ?? 3,
      prevSnap?.solar.sunElevationSin ?? 0.5
    );
    let tyreWetness = this.dryingLine.getAmbientWetness();
    if (this.centerline) {
      const playerProj =
        playerTrackProj ??
        this.centerline.projectPosition(
          this.carPosScratch.set(chassisPos.x, chassisPos.y, chassisPos.z),
          this.lastSampleIndex
        );
      this.dryingLine.clearWaterAlongGroove(
        playerProj.distanceMeters,
        playerProj.distanceFromCenterlineMeters,
        speed,
        frameDelta * 0.65
      );
      if (tyreWetness >= 0.002) {
        const spray = this.environmentManager.wetParticles;
        const camera = this.stage.camera.position;
        tyreWetness = this.dryingLine.getWaterDepthAt(playerProj.distanceMeters,playerProj.distanceFromCenterlineMeters);
        for (let i=0;i<this.aiRigs.length;i++) {
          const car = this.competitionField.cars[i];
          if (!car || car.inGarage || car.worldPos.distanceToSquared(camera)>130**2) continue;
          const water = this.dryingLine.getWaterDepthAt(car.distanceM,car.offset);
          spray.source(i,car.worldPos,car.forward,car.speedKmh,water,camera);
        }
        const opps = this.webrtcLobby.getSpatialOpponentSnapshots();
        for (let oi = 0; oi < opps.length; oi++) {
          const opp = opps[oi];
          if (Math.abs(opp.speedKmh) > 15) {
            const op = this.centerline.projectPosition(
              this.carForwardScratch.set(opp.position.x, opp.position.y, opp.position.z)
            );
            spray.source(opp.id,opp.position,opp.velocity,opp.speedKmh,
              this.dryingLine.getWaterDepthAt(op.distanceMeters,op.distanceFromCenterlineMeters),camera);
            this.dryingLine.clearWaterAlongGroove(
              op.distanceMeters,
              op.distanceFromCenterlineMeters,
              opp.speedKmh,
              frameDelta * 0.45
            );
          }
        }
      }
    }
    const surfSummary = this.dryingLine.getVisualSurfaceSummary();

    this.stage.camera.getWorldDirection(this.camForwardScratch);
    const carWorldForSpray = this.carPosScratch.set(chassisPos.x, chassisPos.y, chassisPos.z);
    const envState = this.environmentManager.update(
      frameDelta,
      this.stage.camera.position,
      this.carVelScratch,
      speed,
      this.cameraCtrl.mode === CameraViewMode.COCKPIT,
      surfSummary.ambientWetness,
      this.camForwardScratch,
      chassisPos.y,
      carWorldForSpray,
      surfSummary.snowCover,
      tyreWetness
    );
    this.carMesh.setHeadlightsEnabled(envState.headlightsOn);

    // Specular asphalt wetness, drying racing groove contrast, snow cover & night floodlights
    this.streamer?.setTrackSurfaceWeather(
      surfSummary.ambientWetness,
      surfSummary.grooveWetness,
      surfSummary.snowCover,
      envState.rainIntensity,
      performance.now() * 0.001
    );
    this.carPosScratch.set(chassisPos.x, chassisPos.y, chassisPos.z);
    this.carQuatScratch.set(chassisRot.x, chassisRot.y, chassisRot.z, chassisRot.w);
    if (this.tracksideAssets) {
      this.carForwardScratch.set(0, 0, 1).applyQuaternion(this.carQuatScratch);
      this.tracksideAssets.updateNightFloodlights(
        this.carPosScratch,
        this.carForwardScratch,
        roadLighting.circuitLights,
        this.graphicsSettings.getActiveProfile().maxFloodlights
      );
    }
    this.circuitArchitecture?.update(
      frameDelta,
      roadLighting.circuitLights
    );

    // Step Phase 3.4C & Phase II-A WebRTC DataChannel P2P Multiplayer
    const remoteWheelState = this.carMesh.getWheelVisualState(interpAlpha);
    if ((telemetry.brake ?? 0) > 0.04) {
      remoteWheelState.contactMask |= REMOTE_FLAG_BRAKE_LIGHTS;
    }
    if (envState.headlightsOn) {
      remoteWheelState.contactMask |= REMOTE_FLAG_HEADLIGHTS;
    }
    if (this.carMesh.flashing) remoteWheelState.contactMask |= REMOTE_FLAG_BURST;
    if (this.carMesh.isHeadlightFlashOn()) {
      remoteWheelState.contactMask |= REMOTE_FLAG_FLASH;
    }
    this.webrtcLobby.update(
      frameDelta,
      [this.renderChassisPos.x, this.renderChassisPos.y, this.renderChassisPos.z],
      [
        this.renderChassisQuat.x,
        this.renderChassisQuat.y,
        this.renderChassisQuat.z,
        this.renderChassisQuat.w,
      ],
      speed,
      this.vehicle.wheels[0].steerAngleRad,
      this.carMesh.getWheelSpinRad(0),
      [linVel.x, linVel.y, linVel.z],
      remoteWheelState
    );

    // Step Phase 4 Race Start Sequence & 3D World Gantry
    if (this.raceDirector) {
      this.carPosScratch.set(chassisPos.x, chassisPos.y, chassisPos.z);
      let distToLine = 0;
      if (this.centerline) {
        const total = this.centerline.totalLengthM;
        distToLine =
          this.vehicle.currentTrackDistanceM > total * 0.5
            ? this.vehicle.currentTrackDistanceM - total
            : this.vehicle.currentTrackDistanceM;
      } else {
        distToLine = chassisPos.z;
      }

      const leaderDistToLineM = this.competitionField.grid
        ? this.competitionField.getOverallLeaderDistToLineM(this.vehicle.currentTrackDistanceM)
        : distToLine;
      const raceStartState = this.raceDirector.update(
        frameDelta,
        this.carPosScratch,
        speed,
        distToLine,
        this.activeStartFormat === 'rolling_3lights'
          ? {
              leaderDistToLineM,
              playerThrottle: rawInputs.throttle,
              playerLateralOffsetM: this.vehicle.currentLateralOffsetM,
              targetLateralOffsetM: this.rollingTargetOffsetM,
            }
          : undefined
      );
      this.hud.updateRaceStart(raceStartState);
      if (raceStartState.jumpStartInfraction && !this.rollingJumpNotified && this.activeStartFormat === 'rolling_3lights') {
        this.rollingJumpNotified = true;
        condition.penalty+=5;
        this.hud.showNotification('EARLY PASS / JUMP START PENALTY (+5.0s)', 4500);
      }
      if (
        this.sessionMode !== 'qualifying' &&
        this.raceClockStartMs === null &&
        (raceStartState.isLightsOut || raceStartState.isGreenFlag)
      ) {
        this.competitionField.releaseRollingGreen();
        this.raceClockStartMs = now;
        this.sendLocalRaceTiming(now);
      }
    }

    // Step Phase 4.5 Ghost Invulnerability & Wrong-Way Auto-Ghost State
    if (this.ghostInvulnerableTimer > 0) {
      this.ghostInvulnerableTimer = Math.max(0, this.ghostInvulnerableTimer - frameDelta);
    }
    const shouldGhost =
      this.ghostInvulnerableTimer > 0 ||
      (this.isMultiplayerSession() && (this.isWrongWayActive || this.isCurrentlyInPitLane));
    this.carMesh.setGhostMode(shouldGhost && this.cameraCtrl.mode!==CameraViewMode.COCKPIT);
    this.webrtcLobby.setLocalGhostInvulnerable(shouldGhost);

    if (this.spawnGraceTimer > 0) {
      this.spawnGraceTimer = Math.max(0, this.spawnGraceTimer - frameDelta);
      this.rolloverTimer = 0;
      this.offTrackStuckTimer = 0;
    } else if (isModalHoldActive || this.isCurrentlyInPitLane || inGarageBay) {
      this.rolloverTimer = 0;
      this.offTrackStuckTimer = 0;
    } else {
      // Step Phase 4.5 Rollover Detection (>78° tilt for >2.5s)
      this.carUpScratch.set(0, 1, 0).applyQuaternion(this.currChassisQuat);
      if (this.carUpScratch.y < 0.20) {
        this.rolloverTimer += frameDelta;
        if (this.rolloverTimer >= 2.5) {
          this.rolloverTimer = 0;
          this.respawnCarNearCrash('rollover');
        }
      } else {
        this.rolloverTimer = 0;
      }

      // Step Phase 4.5 Barrier stuck detection (off-track stationary for >4.0s, never inside pit lane or garage bay)
      if (
        this.currentTrack !== TrackMode.PROVING_GROUND &&
        !this.isCurrentlyInPitLane &&
        !inGarageBay &&
        this.latestLapTelemetry &&
        playerTrackProj?.isOffTrack &&
        speed < 2.0 &&
        this.ghostInvulnerableTimer <= 0
      ) {
        this.offTrackStuckTimer += frameDelta;
        if (this.offTrackStuckTimer >= 4.0) {
          this.offTrackStuckTimer = 0;
          this.respawnCarNearCrash('offtrack');
        }
      } else {
        this.offTrackStuckTimer = 0;
      }
    }

    const showRearScreen = this.cameraCtrl.mode === CameraViewMode.COCKPIT;

    const perfEnabled=this.hud.isPerfOverlayEnabled();
    if (!perfEnabled || !this.perfWindowStart) {
      this.mirrorCaptures = 0;
      this.perfWindowStart = now;
    }
    const info=this.stage.renderer.info;
    const autoReset=info.autoReset;
    if (perfEnabled) {
      info.autoReset=false;
      info.reset();
    }
    const mirrorStart=performance.now();
    const limitMirror = this.denseTraffic || this.stage.postProcessing.budget.scale <= .76;
    if (showRearScreen && this.rearViewMirror.shouldCapture(now, this.stage.willUpdateShadowThisFrame(), limitMirror)) {
      const sectors = this.terrain?.getMountainForestSectors();
      try {
        this.stage.skyIbl.setMirrorView(true);
        this.streamer?.setMirrorPass(true);
        if (sectors) {
          for (const sector of sectors) {
            if (!sector.visible) continue;
            this.mirrorHiddenSectors.push(sector);
            sector.visible = false;
          }
        }
        this.rearViewMirror.render(
          this.stage.renderer, this.stage.scene, this.renderChassisPos,
          this.renderChassisQuat, this.carMesh.rootGroup, now, this.prepareMirrorField
        );
        if (perfEnabled) this.mirrorCaptures++;
      } finally {
        this.stage.skyIbl.setMirrorView(false);
        this.streamer?.setMirrorPass(false);
        for (const sector of this.mirrorHiddenSectors) sector.visible = true;
        this.mirrorHiddenSectors.length = 0;
      }
    }

    const mirrorMs=performance.now()-mirrorStart;
    this.prepareFieldView(this.stage.camera);
    if (this.cameraCtrl.mode === CameraViewMode.COCKPIT) {

      const ghostVisible =
        this.isTimeTrialSession() &&
        !this.isMultiplayerSession() &&
        this.ghostCarManager.isPlaybackEnabled() &&
        this.ghostCarManager.hasBestGhost();
      const microRadar = this.carMesh.cockpit?.getMicroRadarDisplay?.();
      if (microRadar && this.centerline) {
        const nearbyCars = this.competitionField.getNearbyCars(this.renderChassisPos,45);
        if (ghostVisible) {
          const gPos = this.ghostCarManager.getCurrentPosition();
          if (gPos && gPos.distanceTo(this.renderChassisPos) < 45.0) {
            nearbyCars.push({
              id: 'pb_ghost',
              number: 'PB',
              color: '#38bdf8',
              worldPos: gPos,
              headingRad: 0,
              speedKmh: 0,
            });
          }
        }
        for (const peer of this.webrtcLobby.getRemotePeers()) {
          this.peerPosScratch.set(peer.pos[0], peer.pos[1], peer.pos[2]);
          if (this.peerPosScratch.distanceTo(this.renderChassisPos) < 45.0) {
            nearbyCars.push({
              id: peer.peerId,
              number: peer.peerId,
              color: '#e11d48',
              worldPos: this.peerPosScratch.clone(),
              headingRad: 0,
              speedKmh: peer.speedKmh,
            });
          }
        }
        microRadar.update(
          this.renderChassisPos,
          this.renderChassisQuat,
          this.centerline.samples,
          this.lastSampleIndex,
          nearbyCars,
          frameDelta
        );
      }
    }

    // Update Dedicated Pit Lane Manager, Realistic Ignition-Cut Limiter & Stationary Service
    const pitState = this.pitManager.update(clampedDelta, {
      carPos: this.renderChassisPos,
      speedKmh: speed,
      trackDistM: playerTrackProj?.distanceMeters ?? telemetry.distanceM ?? 0,
      totalTrackLengthM: this.centerline?.totalLengthM ?? 5000,
      inPitLane: this.isCurrentlyInPitLane,
      inGarageBay,
      litresPerLap:this.vehicle.litresPerLap,
      tankSpaceL: this.vehicle.fuelCapacityLiters-this.vehicle.fuelLiters,
      boxNumber: (this.tracksideAssets?.activePitBoxIndex ?? 0)+1,
      pitConfig: this.activeCircuitFeatures?.pitLane,
      assignedGarage: this.tracksideAssets?.getAssignedGarage() ?? null,
      assignedPitBoxPos:
        this.tracksideAssets && this.tracksideAssets.pitBoxes.length > 0
          ? this.tracksideAssets.pitBoxes[this.tracksideAssets.activePitBoxIndex]?.centerPos ?? null
          : null,
      sessionMode: this.sessionMode,
    });
    this.vehicle.setPitLimiter(pitState.limiterActive, pitState.speedLimitKmh);
    const pitStatusLabel = pitState.statusLabel;

    // Update motorsport Web Audio synthesis (zero-allocation slip angle scan)
    let maxSlipAngle = 0;
    const slips = telemetry.wheelSlipAngle;
    for (let si = 0; si < slips.length; si++) {
      const a = Math.abs(slips[si]);
      if (a > maxSlipAngle) maxSlipAngle = a;
    }
    this.audio.update(
      telemetry.rpm,
      inputs.throttle,
      telemetry.speedKmh,
      telemetry.gear,
      maxSlipAngle,
      telemetry.isShifting ?? false,
      telemetry.isDownshiftBlip ?? false,
      this.cameraCtrl.mode === CameraViewMode.COCKPIT,
      telemetry.clutchInput ?? 0,
      0,
      telemetry.wheelSurfaces,
      {
        rainIntensity: envState.rainIntensity,
        wetness: surfSummary.ambientWetness,
      }
    );
    const flamePulse = this.audio.consumeExhaustFlamePulse();
    if (flamePulse) {
      this.carMesh.triggerExhaustFlame(flamePulse.intensity, flamePulse.durationSec, flamePulse.kind);
    }
    this.carMesh.updateExhaustFlames(frameDelta);
    const localVel = this.vehicle.chassisBody.linvel();
    const oppSnapshots = this.webrtcLobby.getSpatialOpponentSnapshots();
    for (const car of this.competitionField.cars) {
      if (car.inGarage || car.worldPos.distanceToSquared(this.stage.camera.position) > 220 ** 2) continue;
      const speed = car.speedKmh / 3.6;
      oppSnapshots.push({
        id: car.id, vehicleId: car.entry?.model, position: car.worldPos, speedKmh: car.speedKmh,
        velocity: { x: car.forward.x * speed, y: car.forward.y * speed, z: car.forward.z * speed },
      });
    }
    this.audio.updateSpatialPose(
      this.stage.camera.position,
      this.stage.camera.quaternion,
      this.renderChassisPos,
      this.renderChassisQuat,
      localVel,
      oppSnapshots
    );

    const transportSummary = this.webrtcLobby.getTransportSummary();
    const netSummary =
      transportSummary.mode === 'p2p'
        ? transportSummary.avgRttMs > 0
          ? `P2P ${transportSummary.avgRttMs}ms`
          : 'P2P'
        : transportSummary.mode === 'relay'
          ? 'RELAY'
          : transportSummary.mode === 'connecting'
            ? 'SYNC'
            : undefined;

    // Update HUD overlay
    const camLabel =
      this.cameraCtrl.mode === CameraViewMode.TCAM
        ? (VehicleRegistry.getVehicle(this.selectedVehicleId).category === 'f1' ? 'T-CAM' : 'ROOF')
        : this.cameraCtrl.mode.toUpperCase();
    const blueFlag = this.competitionField.flagStatus!==RaceFlagStatus.GREEN || this.isCurrentlyInPitLane || this.localRaceFinished || !this.latestLapTelemetry?.lapCount
      ? '' : this.competitionField.blueFlag(this.vehicle.currentTrackDistanceM, this.latestLapTelemetry.completedLapCount, speed);
    this.hud.update({
      blueFlag,
      penaltySeconds:condition.seconds,
      damage:condition.severity || condition.puncture>=0 ? condition.summary : '',
      flagStatus:this.competitionField.flagStatus,
      flagSector:this.lapTimer?.flagSectorAt(this.vehicle.currentTrackDistanceM),
      telemetry,
      fps: this.currentFps,
      cameraMode: camLabel,
      trackName: this.getTrackDisplayName(),
      landmarkName: this.currentLandmarkName,
      lapTimeMs: this.latestLapTelemetry?.currentLapTimeMs,
      bestLapTimeMs: this.latestLapTelemetry?.bestLapTimeMs,
      lastLapTimeMs: this.latestLapTelemetry?.lastLapTimeMs,
      lapCount: this.latestLapTelemetry?.lapCount,
      isLapValid: this.latestLapTelemetry?.isLapValid,
      sectorSplits: this.latestLapTelemetry?.sectorSplits,
      currentSectorIndex: this.latestLapTelemetry?.currentSectorIndex,
      liveDeltaMs: this.latestLapTelemetry?.liveDeltaMs,
      weatherLabel: this.environmentManager.formatWeatherBadge(),
      timeOfDayLabel: this.environmentManager.formatTimeOfDay(),
      ambientTempC: envState.ambientTempC,
      trackTempC: envState.trackTempC,
      elevationM: envState.elevationM,
      pitStatusLabel,
      pitState,
      ghostActive:
        this.isTimeTrialSession() &&
        !this.isMultiplayerSession() &&
        this.ghostCarManager.isPlaybackEnabled() &&
        this.ghostCarManager.hasBestGhost(),
      trackLengthM: this.lapTimer?.timingLengthM ?? this.centerline?.totalLengthM ?? 5000,
      p2pPeerCount: this.webrtcLobby.getConnectedPeerCount(),
      netSummary,
      raceTiming: this.competitionField.timing(
        this.webrtcLobby.getRaceTimingSnapshot(),
        !!this.latestLapTelemetry?.lapCount,
        this.vehicle.currentTrackDistanceM
      ),
      localPeerId: this.webrtcLobby.getLocalPeerId(),
    });

    // Phase 5 Step 5.6 & Stage 2: Update Live Circuit Radar Minimap + LMU Car-Local Proximity Radar
    const radarDots = this.radarDotsScratch;
    const proximityOpponents = this.proximityOpponentsScratch;
    radarDots.length = 0;
    proximityOpponents.length = 0;
    for (const car of this.competitionField.cars) {
      if (car.inGarage) continue;
      const { x, z } = car.worldPos;
      radarDots.push({ x, z, color: car.color, number: car.number });
      proximityOpponents.push({ x, z, color: car.color, yawRad: car.headingRad });
    }
    if (
      this.isTimeTrialSession() &&
      !this.isMultiplayerSession() &&
      this.ghostCarManager.isPlaybackEnabled() &&
      this.ghostCarManager.hasBestGhost()
    ) {
      const gPos = this.ghostCarManager.getCurrentPosition();
      if (gPos) {
        const ghostColor = this.activeChallengeGhost
          ? this.activeChallengeGhost.rank === 1
            ? '#fbbf24'
            : '#c084fc'
          : '#38bdf8';
        const ghostLabel = this.activeChallengeGhost
          ? `P${this.activeChallengeGhost.rank}`
          : 'PB';
        radarDots.push({
          x: gPos.x,
          z: gPos.z,
          color: ghostColor,
          number: ghostLabel,
        });
        proximityOpponents.push({
          x: gPos.x,
          z: gPos.z,
          color: ghostColor,
        });
      }
    }
    for (const peer of this.webrtcLobby.getRemotePeers()) {
      radarDots.push({
        x: peer.pos[0],
        z: peer.pos[2],
        color: '#e11d48',
        number: peer.peerId,
      });
      proximityOpponents.push({
        x: peer.pos[0],
        z: peer.pos[2],
        color: '#e11d48',
      });
    }
    const playerYawRad = Math.atan2(
      2 * (chassisRot.x * chassisRot.z + chassisRot.w * chassisRot.y),
      1 - 2 * (chassisRot.x * chassisRot.x + chassisRot.y * chassisRot.y)
    );
    this.radarUpdateAccum += frameDelta;
    if (proximityOpponents.length === 0) {
      if (!this.lastRadarWasHidden) {
        this.lastRadarWasHidden = true;
        this.radarUpdateAccum = 0;
        this.hud.updateProximityRadar(
          { x: chassisPos.x, z: chassisPos.z },
          playerYawRad,
          proximityOpponents
        );
      }
    } else if (this.radarUpdateAccum >= 0.033 || this.lastRadarWasHidden) {
      this.lastRadarWasHidden = false;
      this.radarUpdateAccum = 0;
      this.hud.updateProximityRadar(
        { x: chassisPos.x, z: chassisPos.z },
        playerYawRad,
        proximityOpponents
      );
    }

    const activeMinimapMode = this.hud.getMinimapMode();
    this.minimapUpdateAccum += frameDelta;
    if (this.minimapUpdateAccum >= 0.05 || activeMinimapMode !== this.lastMinimapMode) {
      this.minimapUpdateAccum = 0;
      this.lastMinimapMode = activeMinimapMode;
      this.hud.updateMinimap(
        chassisPos.x,
        chassisPos.z,
        chassisRot,
        this.currentTrack,
        blueFlag ? 'BLUE' : this.competitionField.flagStatus,
        radarDots
      );
    }

    const foliageUnderLoad = this.denseTraffic || this.stage.postProcessing.budget.scale < 1;
    this.stage.postProcessing.updateBudget(rawFrameMs,
      this.currentTrack === 'monza' || (isSpaSpecCircuit(this.currentTrack) && this.aiRigs.length >= 20),
      this.denseTraffic);
    this.streamer?.updateFoliageLod(this.stage.camera.position, foliageUnderLoad);

    // Update shadow frustum & speed-coupled HDR post-processing uniforms
    this.stage.updateFramePostFX(
      speed,
      this.environmentManager.getShadowLightDirection(this.shadowDirScratch),
      this.environmentManager.getSolarElevationFactor(),
      envState.rainIntensity
    );

    // Render Three.js frame
    const renderStart=performance.now();
    this.stage.render();

    // Composite top-center digital rear-view camera screen strictly outside windshield view
    if (showRearScreen) {
      this.rearViewMirror.compositeToViewport(this.stage.renderer);
      this.hud.setRearMirrorVisible(
        true,
        this.rearViewMirror.getScreenRect(window.innerWidth, window.innerHeight)
      );
    } else {
      this.hud.setRearMirrorVisible(false);
    }

    // Update optional F4 Live Performance Telemetry Overlay
    info.autoReset=autoReset;
    const chunkMs=this.streamer?.chunkWorkMs ?? 0;
    if(this.streamer) this.streamer.chunkWorkMs=0;
    if (perfEnabled) {
      const peak=this.perfPeak;
      peak.frame=Math.max(peak.frame,frameDelta*1000);
      peak.physics=Math.max(peak.physics,physicsMs);
      peak.field=Math.max(peak.field,fieldMs);
      peak.chunk=Math.max(peak.chunk,chunkMs);
      peak.mirror=Math.max(peak.mirror,mirrorMs);
      peak.render=Math.max(peak.render,performance.now()-renderStart);
      if(now-this.perfWindowStart<500) return;
      const mirrorHz = Math.round(this.mirrorCaptures * 1000 / (now-this.perfWindowStart));
      this.mirrorCaptures = 0;
      this.perfWindowStart=now;
      this.perfPeak={frame:0,physics:0,field:0,chunk:0,mirror:0,render:0};
      const renderInfo = this.stage.renderer.info.render;
      this.hud.updatePerfStats({
        fps: this.currentFps,
        frameMs: peak.frame,
        passes: 'CHUNK '+(this.streamer?.currentChunkIndex ?? '-')+' · CPU PEAK ms   PHYS '+peak.physics.toFixed(1)+'   FIELD '+peak.field.toFixed(1)+'   STREAM '+peak.chunk.toFixed(1)+
          '   MIRROR '+peak.mirror.toFixed(1)+' ('+mirrorHz+' Hz)'+'   RENDER '+peak.render.toFixed(1),
        drawCalls: renderInfo.calls,
        triangles: renderInfo.triangles,
        dpr: this.stage.renderer.getPixelRatio(),
        preset: this.graphicsSettings.getSettings().qualityPreset,
        sceneName: this.environmentManager.getActiveScenePresetName(),
        netSummary,
      });
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new HostApplication();
  app.start().catch((err) => console.error('Host startup error:', err));
});
