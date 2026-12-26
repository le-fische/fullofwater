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
import { getCarContent, getTrackContent, isDevOnlyTrack } from '../common/content-registry';
import { isDeveloperTag } from '../common/auth/driver-types';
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
import { loadVehicleTemplate } from './render/vehicle-model-cache';
import { MainMenu } from './ui/main-menu';
import { LiveryTheme, PRESET_LIVERIES } from './render/livery-system';
import { StadiumAssets } from './render/stadium-assets';
import { CircuitArchitecture } from './render/circuit-architecture';
import { TracksideAssetsManager } from './render/trackside-assets';
import { PitLaneManager } from './gameplay/pit-manager';
import type { CircuitFeatures } from '../common/circuit-features';
import { CompetitionField, RaceFlagStatus } from './gameplay/competition-field';
import { TrackDryingLine } from './physics/drying-line';
import { EnvironmentManager } from './render/environment-manager';
import { GhostCarManager } from './gameplay/ghost-car';
import { StagedGridPose, WebRTCMultiplayerLobby } from './net/webrtc-lobby';
import {
  RaceProcedureDirector,
  computeFlyingLapSpawn,
  computeSpawnQuaternion,
  computeStaggeredGridSpawn,
  resolveGridSlotIndex,
  usesFlyingLapStart,
} from './gameplay/race-start';
import { WrongWayMonitor } from './gameplay/wrong-way';
import {
  ZERO_SLIPSTREAM,
  computeMultiplayerSlipstream,
  resolvePeerVehicleContacts,
} from './physics/multiplayer-physics';
import {
  REMOTE_FLAG_BRAKE_LIGHTS,
  REMOTE_FLAG_HEADLIGHTS,
} from './render/remote-car-rig';
import { DriverManager } from './auth/driver-manager';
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
  private selectedCustomLivery: LiveryTheme | null = null;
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
  public originManager?: FloatingOriginManager;
  private lastSampleIndex = 0;
  private currentLandmarkName = 'T13 / Antoniusbuche (Start/Finish)';
  private latestLapTelemetry?: LapTelemetry;
  public competitionField = new CompetitionField();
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

  // Phase 4 Race Procedures, Start Sequences & Track Recovery
  public raceDirector?: RaceProcedureDirector;
  private sessionLapCount = 3;
  private sessionMode = 'standard';
  private raceClockStartMs: number | null = null;
  private raceFinishTimeMs: number | null = null;
  private localRaceFinished = false;
  private timingUpdateAccumulatorMs = 0;
  private completedLapTimesMs: number[] = [];
  private shownRaceResultSessionId: string | null = null;
  private lastGridOrder: string[] | undefined;
  private ghostInvulnerableTimer = 0;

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
      onRaceGhost: async (circuitId, vehicleClass, weather) => {
        if (this.isMultiplayerSession()) return;
        const ghostData = await this.driverManager.fetchWorldRecordGhost(circuitId, vehicleClass, weather);
        if (ghostData && ghostData.keyframes && ghostData.keyframes.length > 1 && !this.isMultiplayerSession()) {
          this.ghostCarManager.loadExternalGhost(ghostData.lapTimeMs, ghostData.keyframes as any, true);
          this.hud.showNotification(`⚡ WORLD RECORD GHOST LOADED: ${ghostData.driverTag} (${(ghostData.lapTimeMs / 1000).toFixed(3)}s)`);
        }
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
        if (ev.isQualifyingInvalidation) {
          this.lapTimer?.invalidateCurrentLap();
        }
      },
      onServiceComplete: (plan) => {
        if (!this.vehicle) return;
        this.vehicle.setTireCompound(plan.compound);
        this.carMesh?.setTireCompound(plan.compound);
        const targetFuel =
          plan.refuelLiters > 0
            ? Math.min(this.vehicle.fuelCapacityLiters, this.vehicle.fuelLiters + plan.refuelLiters)
            : undefined;
        this.vehicle.serviceCar(plan.changeTires, targetFuel);
        this.hud?.showNotification('PIT SERVICE COMPLETE — GO GO GO');
      },
    });

    this.settingsModal = new SettingsModal(menuContainer, {
      audio: this.audio,
      graphicsSettings: this.graphicsSettings,
      onGraphicsChange: (settings) => this.applyGraphicsSettings(settings),
      getGameplayState: () => ({
        manualTransmission: this.manualTransmission,
        absEnabled: this.vehicle?.assists.getAbsEnabled() ?? true,
        tcLevel: this.vehicle?.assists.getTcLevel() ?? 6,
        cameraMode: this.cameraCtrl?.mode.toUpperCase() ?? 'COCKPIT',
        autoPitLimiter: this.pitManager.isAutoPitLimiterEnabled(),
      }),
      onToggleManualTransmission: () => this.toggleManualTransmission(),
      onSetAbsEnabled: (enabled) => this.vehicle?.assists.setAbsEnabled(enabled),
      onSetTcLevel: (level) => this.vehicle?.assists.setTcLevel(level),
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
          this.lastGridOrder
        );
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
          this.vehicle.applySetup(setup);
          this.carMesh?.setTireCompound(setup.tireCompound);
          this.hud.showNotification(`SETUP APPLIED: ${(activeLabel || 'CUSTOM').toUpperCase()}`);
        }
      },
    });

    this.loadPersistedActiveSetups();

    this.raceResultsModal = new RaceResultsModal(menuContainer, {
      isMultiplayer: () => this.webrtcLobby.isConnectedToRoom() || this.webrtcLobby.getPaddockRoster().length > 1,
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
          this.lastGridOrder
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
      onStartRace: (trackId, liveryIdx, carNumber, weather, timeOfDay, lapCount, mode, vehicleId) =>
        this.startRace(trackId, liveryIdx, carNumber, weather, timeOfDay, lapCount, mode, undefined, undefined, vehicleId),
      onLiveryChanged: (idx, carNumber) => {
        this.selectedCustomLivery = null;
        this.selectedLiveryIndex = idx;
        this.selectedCarNumber = carNumber;
        this.showroomStage.setLivery(idx);
        this.showroomStage.setCarNumber(carNumber);
      },
      onCustomLiveryChanged: (theme, carNumber) => {
        this.selectedCustomLivery = theme;
        this.selectedCarNumber = carNumber;
        this.showroomStage.setCustomLivery(theme);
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
        this.leaderboardModal.open(this.currentTrack);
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
    this.hud.onOpenSettings = () => this.settingsModal.open();
    this.hud.onOpenChat = () => this.openChat();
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
      this.soloGhostPlaybackEnabled = !this.soloGhostPlaybackEnabled;
      this.ghostCarManager.setPlaybackEnabled(this.soloGhostPlaybackEnabled);
    };
    this.hud.onOpenMultiplayerLobby = () => {
      this.webrtcLobby.toggleModal();
    };
    this.hud.onPitPlanChange = (partial) => this.pitManager.updatePlan(partial);
    this.hud.onTogglePitLimiter = () => {
      const on = this.pitManager.toggleManualLimiter();
      this.hud.showNotification(on ? 'PIT LIMITER: ENGAGED' : 'PIT LIMITER: OFF');
    };
    this.hud.onOpenGarageSetup = () => this.openInGarageSetup();
    this.hud.setPitPlan(this.pitManager.getPlan());
    this.hud.hide();

    // 7b. Initialize Phase 3 & Phase 5B Subsystems (Environment, Ghost Car, WebRTC P2P)
    this.applyGraphicsSettings(this.graphicsSettings.getSettings());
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
        if (this.appState === AppState.RACING && this.sessionMode === 'qualifying') {
          setTimeout(() => {
            if (this.appState === AppState.RACING && this.sessionMode === 'qualifying') {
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
        snapshot,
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

  private isMultiplayerSession(): boolean {
    return (
      this.webrtcLobby.isConnectedToRoom() ||
      this.webrtcLobby.isTimingSessionActive() ||
      this.sessionMode === 'qualifying' ||
      this.sessionMode === 'race' ||
      this.webrtcLobby.getRemotePeers().length > 0 ||
      Boolean(this.lastGridOrder && this.lastGridOrder.length > 0)
    );
  }

  public getSessionLapCount(): number {
    return this.sessionLapCount;
  }

  public getSessionMode(): string {
    return this.sessionMode;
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

    const update: DriverRaceTimingUpdate = {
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
    this.stage?.applyGraphicsSettings(settings);
    this.hud?.setCleanOnboardMode(settings.cleanOnboardMode);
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
    vehicleId?: string
  ): Promise<void> {
    const generation = ++this.raceStartGeneration;
    if (!this.isDeveloperAccount() && isDevOnlyTrack(targetTrack)) {
      targetTrack = TrackMode.NORDSCHLEIFE;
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
      this.environmentManager.setWeather(effectiveWeather);
    }
    if (effectiveTimeOfDay !== undefined) {
      this.environmentManager.setTimeOfDay(effectiveTimeOfDay);
    }
    if (lapCount !== undefined) {
      this.sessionLapCount = lapCount;
    }
    if (mode !== undefined) {
      this.sessionMode = mode;
    }

    this.raceClockStartMs = null;
    this.raceFinishTimeMs = null;
    this.localRaceFinished = false;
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
        this.webrtcLobby.beginTimingSession(timingMode, undefined, this.sessionLapCount);
      }
    }

    // 2. Setup Track environment & Spawn Vehicle
    this.setLoading(true, 'BUILDING CIRCUIT & PHYSICS', 0.48);
    await this.yieldToBrowser();
    if (generation !== this.raceStartGeneration) return;
    this.raceDirector = new RaceProcedureDirector(this.stage.scene, this.currentTrack);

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
      const desiredTerrainKey = isEifelTrack ? 'eifel' : this.currentTrack;
      if (this.activeTerrainKey !== desiredTerrainKey || !this.terrain) {
        let terrainDem = circuitAssets.dem;
        let terrainTrackSets: number[][][] = [circuitAssets.rawData.points];
        if (isEifelTrack) {
          const eifelAssets = await loadEifelTerrainAssets();
          if (generation !== this.raceStartGeneration) return;
          terrainDem = eifelAssets.dem;
          terrainTrackSets = eifelAssets.trackPointSets;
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
          features: isEifelTrack ? undefined : circuitAssets.features,
        });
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
      this.streamer = new NordschleifeChunkStreamer(
        this.stage.scene,
        this.physicsWorld.world,
        this.physicsWorld.rapier,
        this.centerline,
        {
          dem: circuitAssets.dem,
          config: circuitAssets.config,
          features: circuitAssets.features,
          sculptedHeightField: !isEifelTrack && this.terrain
            ? this.terrain.getSculptedHeightField()
            : undefined,
          sampleGroundY: !isEifelTrack && this.terrain
            ? (x, z, fb) => this.terrain!.sampleSculptedHeight(x, z, fb)
            : undefined,
        }
      );
      this.lapTimer = new TrackLapTimer(this.centerline.totalLengthM, this.currentTrack);
      this.originManager = new FloatingOriginManager();

      // Position Start Gantry at Start Line (sample 0)
      const sp0 = this.centerline.samples[0];
      this.raceDirector.setGantryTransform(sp0.position, sp0.tangent);

      // Initialize AI Competition Field on Track Spline
      this.competitionField.setCenterline(this.centerline);

      // Initialize authentic 3D GP Stadium Grandstand Architecture if on GP-Strecke
      if (this.currentTrack === TrackMode.GP_STRECKE) {
        this.stadiumAssets = new StadiumAssets(this.centerline.samples);
        this.stage.scene.add(this.stadiumAssets.group);
      }

      // Phase 5 Trackside Realism: Sponsor bridges, catch fences, red/white barriers, dedicated pit lane
      this.tracksideAssets?.dispose();
      this.activeCircuitFeatures = isEifelTrack ? undefined : circuitAssets.features;
      this.pitManager.resetSession();
      this.hud.setPitPlan(this.pitManager.getPlan());
      const useCustomArch = !isEifelTrack && Boolean(circuitAssets.features);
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
        }
      );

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
        this.streamer.update(0);
        this.lastSampleIndex = 0;
        this.raceDirector.setImmediateRacing();
        this.pitManager.setManualLimiter(true);
        this.vehicle.setPitLimiter(true, circuitAssets.features?.pitLane?.speedLimitKmh ?? 60);
        this.hud.showNotification(
          `GARAGE BAY ${String(assignedGarage.bayNumber).padStart(2, '0')} — PRESS [Y] FOR SETUP OR DRIVE OUT FOR OUT-LAP`
        );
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
      } else {
        // Standing start: spawn in authentic staggered 2x2 FIA grid box along the spline behind Start/Finish line
        const fallbackPeers = this.isMultiplayerSession()
          ? this.webrtcLobby.getRemotePeers().map((p) => p.peerId)
          : undefined;
        const gridSlot = resolveGridSlotIndex(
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

    // Phase 5: Enable dynamic consumables (tyre wear & fuel mass depletion) and apply car setup
    this.vehicle.applySetup(this.getActiveSetupForCar(this.selectedVehicleId));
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
    this.ghostCarManager.setPlaybackEnabled(!this.isMultiplayerSession() && this.soloGhostPlaybackEnabled);
    this.ghostCarManager.startLapRecording();
    this.lastLapCountForGhost = 0;
    this.qualifyingTimedLapStarted = false;

    // 3. Visual Car Mesh Rig with selected competition livery
    this.setLoading(true, 'ASSEMBLING VEHICLE SYSTEMS', 0.76);
    await this.yieldToBrowser();
    if (generation !== this.raceStartGeneration) return;
    this.carMesh = new CarMeshRig(this.stage.scene, this.vehicle);
    if (this.selectedCustomLivery) {
      this.carMesh.setCustomLivery(this.selectedCustomLivery, this.selectedCarNumber);
    } else {
      this.carMesh.setLivery(liveryIndex, this.selectedCarNumber);
    }
    this.carMesh.setTireCompound(this.vehicle.getSetup().tireCompound);

    // 4. Dynamic Cockpit Camera
    this.cameraCtrl = new DynamicCameraController(this.stage.camera, this.vehicle, this.carMesh.cockpit);
    this.rearViewMirror.bindScreen(this.carMesh.cockpit.getRearViewScreenMesh?.() ?? null);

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
        const peerSlot = resolveGridSlotIndex(peerId, gridOrder, allPeerIds);
        if (this.currentTrack !== TrackMode.PROVING_GROUND && this.centerline) {
          const spawn = isFlyingStart
            ? computeFlyingLapSpawn(this.centerline.samples, this.centerline.totalLengthM, 0.40, peerSlot)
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

    // 7. Warm up the completed frame before revealing the race
    this.setLoading(true, 'FINALIZING RENDER', 0.96);
    this.stage.render();
    await this.yieldToBrowser();
    if (generation !== this.raceStartGeneration) return;

    this.spawnGraceTimer = 3.0;
    this.wrongWayMonitor.reset();
    this.isWrongWayActive = false;
    this.isCurrentlyInPitLane = false;
    this.hud.setWrongWay(false);
    this.rolloverTimer = 0;
    this.offTrackStuckTimer = 0;

    // 8. Lock state to RACING
    this.clearDrivingInput();
    this.clearFreeLookDrag();
    this.keyboardSteeringFilter.reset();
    this.appState = AppState.RACING;
    this.hud.show();
    this.setLoading(false);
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

    this.hud.hide();
    this.showroomStage.setEnabled(true);
    this.showroomStage.setVehicleId(this.selectedVehicleId);
    this.showroomStage.setCarNumber(this.selectedCarNumber);
    if (this.selectedCustomLivery) {
      this.showroomStage.setCustomLivery(this.selectedCustomLivery);
    } else {
      this.showroomStage.setLivery(this.selectedLiveryIndex);
    }
    this.showroomStage.setTireCompound(this.getActiveSetupForCar(this.selectedVehicleId).tireCompound);
    this.mainMenu.setLiveryIndex(this.selectedLiveryIndex);
    this.mainMenu.show();

    if (this.webrtcLobby.isConnectedToRoom() || this.webrtcLobby.getPaddockRoster().length > 1) {
      void this.webrtcLobby.returnToPaddock();
      this.mainMenu.enterPaddock(this.webrtcLobby.lobbyConfig.roomCode, this.webrtcLobby.isHost);
    }
  }

  private disposeRaceSession(): void {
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

      // In Showroom mode: Enter advances stage or launches race on final stage
      if (this.appState === AppState.SHOWROOM) {
        if (e.code === 'Enter' && !e.repeat) {
          this.mainMenu.handleEnterKey();
        }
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
        case 'KeyK':
          if (this.isMultiplayerSession()) {
            this.ghostCarManager.setPlaybackEnabled(false);
            this.hud.showNotification('GHOST CAR DISABLED IN MULTIPLAYER');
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
        case 'F4':
          e.preventDefault();
          this.hud.togglePerfOverlay();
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
    if (pitState.inGarageBay && speedKmh < 3.0) {
      this.clearDrivingInput();
      this.carSetupModal.open();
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

  private mainLoop(now: number): void {
    requestAnimationFrame(this.mainLoop.bind(this));

    const frameDelta = Math.min((now - this.lastFrameTime) / 1000, 0.1);
    this.lastFrameTime = now;

    // Calculate FPS
    this.frameCount++;
    if (now - this.lastFpsUpdateTime > 500) {
      this.currentFps = Math.round((this.frameCount * 1000) / (now - this.lastFpsUpdateTime));
      this.frameCount = 0;
      this.lastFpsUpdateTime = now;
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
    const isModalHoldActive =
      this.localRaceFinished ||
      this.raceResultsModal.isModalOpen() ||
      this.webrtcLobby.isModalOpen() ||
      isSettingsOpen ||
      this.hasOpenModal();
    const isMultiplayerSession = this.webrtcLobby.isConnectedToRoom() ||
      this.webrtcLobby.getPaddockRoster().length > 1;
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
    // Clamp frameDelta to max 50ms (prevents large delta spikes from queuing infinite physics steps)
    const clampedDelta = Math.min(frameDelta, 0.05);
    this.physicsAccumulator += clampedDelta;
    const rawInputs = this.getCompositeInputs(frameDelta);
    const speedNow = Math.abs(this.vehicle.getTelemetry().speedKmh);
    const governed = this.raceDirector
      ? this.raceDirector.filterInputs(rawInputs.throttle, rawInputs.brake, speedNow)
      : { throttle: rawInputs.throttle, brake: rawInputs.brake, isGoverned: false };

    // Prevent vehicle from shifting into reverse during race start procedures or while any UI modal holds the car
    const isProcedureActive = Boolean(this.raceDirector?.isProcedureActive());
    this.vehicle.setReverseLock(isProcedureActive || isModalHoldActive);
    this.webrtcLobby.setGridStagingActive(isProcedureActive);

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
    const effectiveHandbrake =
      this.keyState.handbrake || (isModalHoldActive && speedNow <= 0.4 && !isF1Category);

    // Step 2D dynamic drying line moisture & evaporation
    this.dryingLine.step(frameDelta);

    // Evaluate peer aerodynamic slipstream / dirty air before 240 Hz substeps
    const activePeers = this.webrtcLobby.getActivePeerPhysicsStates();
    if (activePeers.length > 0 && !isProcedureActive) {
      const currBodyPos = this.vehicle.chassisBody.translation();
      const currBodyRot = this.vehicle.chassisBody.rotation();
      const currBodyVel = this.vehicle.chassisBody.linvel();
      const horizontalSpeedMs = Math.hypot(currBodyVel.x, currBodyVel.z);
      const slipstream = computeMultiplayerSlipstream(
        currBodyPos,
        currBodyRot,
        horizontalSpeedMs,
        activePeers,
        performance.now() * 0.001
      );
      this.vehicle.setSlipstreamState(slipstream);
    } else {
      this.vehicle.setSlipstreamState(ZERO_SLIPSTREAM);
    }

    // Substep limiter: run at most 6 substeps (25ms physics) per animation frame
    // Prevents the "Spiral of Death" where frames take longer due to physics backlog
    const maxSubSteps = 6;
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
      this.physicsWorld.step();
      if (
        activePeers.length > 0 &&
        this.webrtcLobby.lobbyConfig.collisionEnabled &&
        !this.webrtcLobby.isLocalGhostInvulnerableActive() &&
        !isProcedureActive
      ) {
        resolvePeerVehicleContacts(this.vehicle.chassisBody, activePeers, this.fixedDt);
      }
      this.physicsAccumulator -= this.fixedDt;
      subSteps++;
    }
    // Discard any residual accumulator backlog if saturated
    if (this.physicsAccumulator >= this.fixedDt) {
      this.physicsAccumulator = 0;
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

    if (this.currentTrack !== TrackMode.PROVING_GROUND && this.centerline && this.streamer && this.lapTimer) {
      this.carPosScratch.set(chassisPos.x, chassisPos.y, chassisPos.z);
      const proj = this.centerline.projectPosition(this.carPosScratch, this.lastSampleIndex);
      this.lastSampleIndex = Math.floor(proj.distanceMeters / this.centerline.sampleSpacingM);
      const latSign =
        proj.tangent.z * (this.carPosScratch.x - proj.projectedPosition.x) -
          proj.tangent.x * (this.carPosScratch.z - proj.projectedPosition.z) >=
        0
          ? 1
          : -1;
      this.vehicle.currentTrackDistanceM = proj.distanceMeters;
      this.vehicle.currentLateralOffsetM = proj.distanceFromCenterlineMeters * latSign;
      this.isCurrentlyInPitLane =
        this.tracksideAssets?.isInPitLane(this.carPosScratch, proj.distanceMeters) ?? false;

      // Instant Safety Catch: If vehicle breached barrier/terrain or fell below road/terrain level
      const terrainY = this.activeDem
        ? sampleDem(
            this.activeDem,
            this.carPosScratch.x,
            this.carPosScratch.z,
            proj.projectedPosition.y
          )
        : proj.projectedPosition.y;
      const isFarOutsideRoadCut = Math.abs(this.vehicle.currentLateralOffsetM) > 16.0;
      const isBreached = this.isCurrentlyInPitLane
        ? this.carPosScratch.y < proj.projectedPosition.y - 6.0 ||
          this.carPosScratch.y < this.activeMinTrackY - 30.0
        : (isFarOutsideRoadCut && this.carPosScratch.y < terrainY - 1.5) ||
          this.carPosScratch.y < proj.projectedPosition.y - 3.2 ||
          this.carPosScratch.y < this.activeMinTrackY - 30.0 ||
          Math.abs(this.vehicle.currentLateralOffsetM) > 28.0;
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
      this.latestLapTelemetry = this.lapTimer.update(proj.distanceMeters, proj.isOffTrack, now);
      this.currentLandmarkName = proj.landmarkName;

      // Phase 4 Qualifying: Crossing S/F line commences the official timed hotlap
      if (this.sessionMode === 'qualifying' && !this.qualifyingTimedLapStarted && this.latestLapTelemetry.lapCount === 1) {
        this.qualifyingTimedLapStarted = true;
        this.hud.showNotification('🟢 TIMED HOTLAP COMMENCED! PUSH FOR POLE POSITION!');
      }

      // Ghost car recording & playback
      const completedLap = this.latestLapTelemetry.lastCompletedLap;
      if (completedLap && this.latestLapTelemetry.completedLapCount > this.lastLapCountForGhost) {
        this.lastLapCountForGhost = this.latestLapTelemetry.completedLapCount;
        this.vehicle.onNewLap();
        this.completedLapTimesMs.push(completedLap.timeMs);
        this.ghostCarManager.onLapCompleted(completedLap.timeMs, completedLap.isValid);

        const sectorSplits = completedLap.sectorTimesMs.filter(
          (s): s is number => s !== null && isFinite(s)
        );
        const inputCategory: InputCategory = 'keyboard';
        const rawGhostFrames = this.ghostCarManager.getBestRecording();
        const isGhostMonotonic =
          completedLap.isValid &&
          rawGhostFrames.length >= 5 &&
          rawGhostFrames.every((f, idx) => idx === 0 || f.timeMs >= rawGhostFrames[idx - 1].timeMs);
        const safeGhostPayload = isGhostMonotonic
          ? rawGhostFrames.map((f) => ({
              timeMs: f.timeMs,
              distanceM: f.distanceM,
              x: f.x,
              y: f.y,
              z: f.z,
              qx: f.qx,
              qy: f.qy,
              qz: f.qz,
              qw: f.qw,
              steerRad: f.steerRad,
            }))
          : undefined;
        const completedLapTimeMs = completedLap.timeMs;
        const submittedLapMaxSpeedKmh = Math.max(this.lapMaxSpeedKmh, 1);
        this.lapMaxSpeedKmh = 0;

        this.driverManager.submitLap(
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

        if (this.sessionMode === 'qualifying' && completedLap.isValid && this.latestLapTelemetry.bestLapTimeMs !== null) {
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
          const finishPosition = this.webrtcLobby.getRaceTimingSnapshot()?.standings.find(
            (entry) => entry.peerId === this.webrtcLobby.getLocalPeerId()
          )?.finishPosition;
          this.hud.showNotification(`CHEQUERED FLAG - P${finishPosition ?? '--'}`, 5000);
        }
      }

      if (this.webrtcLobby.isTimingSessionActive()) {
        this.timingUpdateAccumulatorMs += frameDelta * 1000;
        if (this.timingUpdateAccumulatorMs >= 200) {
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
      if (this.isMultiplayerSession() || this.latestLapTelemetry.lapCount === 0) {
        if (this.isMultiplayerSession()) {
          this.ghostCarManager.setPlaybackEnabled(false);
        }
        this.ghostCarManager.meshGroup.visible = false;
      } else {
        this.ghostCarManager.updatePlayback(this.latestLapTelemetry.currentLapTimeMs);
      }

      // Update AI Competitor Field Simulation along circuit spline
      this.competitionField.update(proj.distanceMeters, speed, frameDelta);

      telemetry.distanceM = proj.distanceMeters;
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
    this.cameraCtrl.update(frameDelta, this.renderChassisPos, this.renderChassisQuat);

    // Step Phase 3.3 & Phase 5B Dynamic Environment (Day/Night sun cycle, exterior rain, dry windshield glare)
    const linVel = this.vehicle.chassisBody.linvel();
    this.carVelScratch.set(linVel.x, linVel.y, linVel.z);
    this.stage.camera.getWorldDirection(this.camForwardScratch);
    const envState = this.environmentManager.update(
      frameDelta,
      this.stage.camera.position,
      this.carVelScratch,
      speed,
      this.cameraCtrl.mode === CameraViewMode.COCKPIT,
      this.dryingLine.getAmbientWetness(),
      this.camForwardScratch
    );
    this.carMesh.setHeadlightsEnabled(envState.headlightsOn);

    // Specular asphalt wetness and night gantry floodlights
    const ambientWetness = envState.ambientTrackWetness ?? 0.0;
    this.streamer?.setTrackWetness(ambientWetness);
    this.carPosScratch.set(chassisPos.x, chassisPos.y, chassisPos.z);
    this.carQuatScratch.set(chassisRot.x, chassisRot.y, chassisRot.z, chassisRot.w);
    if (this.tracksideAssets) {
      this.carForwardScratch.set(0, 0, 1).applyQuaternion(this.carQuatScratch);
      this.tracksideAssets.updateNightFloodlights(
        this.carPosScratch,
        this.carForwardScratch,
        envState.headlightsOn,
        this.graphicsSettings.getActiveProfile().maxFloodlights
      );
    }
    this.circuitArchitecture?.update(
      frameDelta,
      envState.headlightsOn || this.environmentManager.getSolarElevationFactor() < 0.0
    );

    // Step Phase 3.4C & Phase II-A WebRTC DataChannel P2P Multiplayer
    const remoteWheelState = this.carMesh.getWheelVisualState(interpAlpha);
    if ((telemetry.brake ?? 0) > 0.04) {
      remoteWheelState.contactMask |= REMOTE_FLAG_BRAKE_LIGHTS;
    }
    if (envState.headlightsOn) {
      remoteWheelState.contactMask |= REMOTE_FLAG_HEADLIGHTS;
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

      const raceStartState = this.raceDirector.update(frameDelta, this.carPosScratch, speed, distToLine);
      this.hud.updateRaceStart(raceStartState);
      if (
        this.sessionMode !== 'qualifying' &&
        this.raceClockStartMs === null &&
        raceStartState.isLightsOut
      ) {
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
    this.carMesh.setGhostMode(shouldGhost);
    this.webrtcLobby.setLocalGhostInvulnerable(shouldGhost);

    if (this.spawnGraceTimer > 0) {
      this.spawnGraceTimer = Math.max(0, this.spawnGraceTimer - frameDelta);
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

      // Step Phase 4.5 Barrier stuck detection (off-track stationary for >4.0s, never inside pit lane)
      if (
        this.currentTrack !== TrackMode.PROVING_GROUND &&
        !this.isCurrentlyInPitLane &&
        this.latestLapTelemetry &&
        !this.latestLapTelemetry.isLapValid &&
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

    // Render live in-cockpit digital rear-view mirror & micro radar if in cockpit view
    if (this.cameraCtrl.mode === CameraViewMode.COCKPIT) {
      this.rearViewMirror.render(
        this.stage.renderer,
        this.stage.scene,
        this.renderChassisPos,
        this.renderChassisQuat,
        this.carMesh.rootGroup
      );

      const ghostVisible =
        !this.isMultiplayerSession() &&
        this.ghostCarManager.isPlaybackEnabled() &&
        this.ghostCarManager.hasBestGhost();
      const microRadar = this.carMesh.cockpit?.getMicroRadarDisplay?.();
      if (microRadar && this.centerline) {
        // Phase 5 Step 5.6: Strictly retain personal best ghost car in solo or real peers in multiplayer
        const nearbyCars: any[] = [];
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
    const pitState = this.pitManager.update(frameDelta, {
      carPos: this.renderChassisPos,
      speedKmh: speed,
      trackDistM: telemetry.distanceM ?? 0,
      totalTrackLengthM: this.centerline?.totalLengthM ?? 5000,
      inPitLane: this.isCurrentlyInPitLane,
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

    // Update motorsport Web Audio synthesis
    const maxSlipAngle = Math.max(...telemetry.wheelSlipAngle.map(Math.abs));
    this.audio.update(
      telemetry.rpm,
      inputs.throttle,
      telemetry.speedKmh,
      telemetry.gear,
      maxSlipAngle,
      telemetry.isShifting ?? false,
      telemetry.isDownshiftBlip ?? false,
      this.cameraCtrl.mode === CameraViewMode.COCKPIT,
      telemetry.clutchInput ?? 0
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
    this.hud.update({
      telemetry,
      fps: this.currentFps,
      cameraMode: this.cameraCtrl.mode,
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
      weatherLabel: envState.weather.replace('_', ' ').toUpperCase(),
      timeOfDayLabel: this.environmentManager.formatTimeOfDay(),
      pitStatusLabel,
      pitState,
      ghostActive:
        !this.isMultiplayerSession() &&
        this.ghostCarManager.isPlaybackEnabled() &&
        this.ghostCarManager.hasBestGhost(),
      trackLengthM: this.centerline?.totalLengthM ?? 5000,
      p2pPeerCount: this.webrtcLobby.getConnectedPeerCount(),
      netSummary,
      raceTiming: this.webrtcLobby.getRaceTimingSnapshot(),
      localPeerId: this.webrtcLobby.getLocalPeerId(),
    });

    // Phase 5 Step 5.6 & Stage 2: Update Live Circuit Radar Minimap + LMU Car-Local Proximity Radar
    const radarDots: Array<{ x: number; z: number; color: string; number: string }> = [];
    const proximityOpponents: Array<{ x: number; z: number; yawRad?: number; color?: string }> = [];
    if (
      !this.isMultiplayerSession() &&
      this.ghostCarManager.isPlaybackEnabled() &&
      this.ghostCarManager.hasBestGhost()
    ) {
      const gPos = this.ghostCarManager.getCurrentPosition();
      if (gPos) {
        radarDots.push({
          x: gPos.x,
          z: gPos.z,
          color: '#38bdf8', // Cyan PB Ghost
          number: 'PB',
        });
        proximityOpponents.push({
          x: gPos.x,
          z: gPos.z,
          color: '#38bdf8',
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
    this.hud.updateProximityRadar(
      { x: chassisPos.x, z: chassisPos.z },
      playerYawRad,
      proximityOpponents
    );
    this.hud.updateMinimap(
      chassisPos.x,
      chassisPos.z,
      chassisRot,
      this.currentTrack,
      'GREEN', // Clean all-clear FIA flag status
      radarDots
    );

    // Update shadow frustum & speed-coupled HDR post-processing uniforms
    this.stage.updateFramePostFX(
      speed,
      this.environmentManager.getShadowLightDirection(this.shadowDirScratch),
      this.environmentManager.getSolarElevationFactor(),
      envState.rainIntensity
    );

    // Render Three.js frame
    this.stage.render();

    // Update optional F4 Live Performance Telemetry Overlay
    if (this.hud.isPerfOverlayEnabled()) {
      const renderInfo = this.stage.renderer.info.render;
      this.hud.updatePerfStats({
        fps: this.currentFps,
        frameMs: frameDelta * 1000,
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
