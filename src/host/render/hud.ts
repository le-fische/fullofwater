import { classColor, lapsDown, towerGroups } from '../gameplay/race-display';
import { CarSetup, SectorSplit, TireCompound, VehicleTelemetry } from '../../common/types';
import { RaceTimingSnapshot } from '../../common/protocol';
import { RaceStartState } from '../gameplay/race-start';
import {
  computeEstimatedServiceSec,
  type PitLaneState,
  type PitStopPlan,
} from '../gameplay/pit-manager';
import { buildRelativeStandings, formatRaceTimeMs } from '../gameplay/race-timing';
import { DriverManager } from '../auth/driver-manager';
import { TrackSectorDefinition, getTrackSectorDefinitions } from '../../common/track-sectors';
import { TRACK_CONTENT } from '../../common/content-registry';
import { isDeveloperTag } from '../../common/auth/driver-types';
import {
  convertElevationM,
  convertSpeed,
  convertTempC,
  elevationUnitLabel,
  formatElevationText,
  formatHotPressurePsi,
  formatSpeed,
  formatTempC,
  formatTrackLengthText,
  onUnitSystemChange,
  speedUnitLabel,
  tempUnitLabel,
} from '../../common/units';

export interface HudData {
  telemetry: VehicleTelemetry;
  fps: number;
  cameraMode: string;
  trackName: string;
  landmarkName?: string;
  lapTimeMs?: number;
  bestLapTimeMs?: number | null;
  lastLapTimeMs?: number | null;
  lapCount?: number;
  isLapValid?: boolean;
  flagStatus?: string;
  flagSector?: number;
  blueFlag?: string;
  penaltySeconds?: number;
  damage?: string;
  opponentCars?: Array<{ x: number; z: number; color: string; number: string }>;
  sectorSplits?: SectorSplit[];
  currentSectorIndex?: number;
  liveDeltaMs?: number | null;
  weatherLabel?: string;
  timeOfDayLabel?: string;
  ambientTempC?: number;
  trackTempC?: number;
  elevationM?: number;
  pitStatusLabel?: string;
  pitState?: PitLaneState | null;
  ghostActive?: boolean;
  trackLengthM?: number;
  p2pPeerCount?: number;
  netSummary?: string;
  raceTiming?: RaceTimingSnapshot | null;
  localPeerId?: string;
}

export interface TrackChoice {
  id: string;
  title: string;
  badge: string;
  badgeClass: string;
  subtitle: string;
  length: string;
  corners: string;
  elevation: string;
  devOnly?: boolean;
}

export const TRACK_CATALOG: TrackChoice[] = TRACK_CONTENT.map((track) => ({
  id: track.id,
  title: track.fullName,
  badge: track.discipline,
  badgeClass: `badge-${track.id.replace(/_/g, '-')}`,
  subtitle: track.description,
  length: track.length,
  corners: track.corners,
  elevation: track.elevation,
  devOnly: track.devOnly,
}));

function formatLapTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms <= 0) return '--:--.--';
  const totalSec = ms / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const hundredths = Math.floor((ms % 1000) / 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getDriverCode(driverTag: string): string {
  const compact = driverTag.replace(/[^a-z0-9]/gi, '').toUpperCase();
  return compact.slice(0, 3).padEnd(3, '·') || 'DRV';
}

export class HostHud {
  private container: HTMLElement;
  private speedDigits!: HTMLElement;
  private speedUnitEl!: HTMLElement;
  private speedMsDigits!: HTMLElement;
  private gearNumeral!: HTMLElement;
  private rpmBar!: HTMLElement;
  private fpsDisplay!: HTMLElement;
  public rttDisplay!: HTMLElement;
  private distLabel!: HTMLElement;
  private distanceDisplay!: HTMLElement;
  private landmarkRow!: HTMLElement;
  private landmarkDisplay!: HTMLElement;
  private lapRow!: HTMLElement;
  private lapTimeDisplay!: HTMLElement;
  private lapStatusBadge!: HTMLElement;
  private bestRow!: HTMLElement;
  private bestTimeDisplay!: HTMLElement;
  private lastTimeDisplay!: HTMLElement;
  private sprintRow!: HTMLElement;
  private sprintTimeDisplay!: HTMLElement;
  private sprint200TimeDisplay!: HTMLElement;
  private maxSpeedDisplay: HTMLElement | null = null;
  private camModeDisplay!: HTMLElement;
  private driveModeDisplay!: HTMLElement;
  private transmissionHint!: HTMLElement;
  private paintButton: HTMLButtonElement | null = null;
  public onPaintCycle?: () => string;

  // Phase 3 HUD Elements & Action Callbacks
  private liveDeltaBadge!: HTMLElement;
  private sectorStripEl!: HTMLElement;
  private sectorBoxes: HTMLElement[] = [];
  private currentSectorDefinitions: TrackSectorDefinition[] = [];
  private envSummaryEl!: HTMLElement;
  public onCycleWeather?: () => void;
  public onCycleTimeOfDay?: () => void;
  public onToggleHeadlights?: () => void;
  public onToggleGhost?: () => void;
  public onOpenMultiplayerLobby?: () => void;
  public onOpenSettings?: () => void;
  public onOpenChat?: () => void;
  public onSkipQualifying?: () => void;

  // Phase 4 Race Start & Smart Recovery Notification Elements
  private startOverlayEl!: HTMLElement;
  private startPodsRowEl!: HTMLElement;
  private startBannerEl!: HTMLElement;
  private startRollingMetaEl!: HTMLElement;
  private lastRollingMetaHtml = '';
  private notificationBannerEl!: HTMLElement;
  private notificationTimer: any = null;

  // Pit lane and service status
  private pitRow!: HTMLElement;
  private pitStatusDisplay!: HTMLElement;
  public onPitPlanChange?: (partial: Partial<PitStopPlan>) => void;
  public onOpenGarageSetup?: () => void;
  public onTogglePitLimiter?: () => void;

  // Stage 2 Racing HUD: Tyre Panel, LMU Proximity Radar, Pitstop MFD, Garage Banner
  private tyreBoxes: HTMLElement[] = [];
  private tyrePosEls: (HTMLElement | null)[] = [];
  private tyreWearEls: (HTMLElement | null)[] = [];
  private tyreMetaEls: (HTMLElement | null)[] = [];
  private hudTextCache = new Map<string, string>();
  private lastSlowHudUpdateMs = 0;
  private lastTimingDomUpdateMs = 0;
  private lastTimingHtml = '';
  private lastRelativeHtml = '';
  private tyreCompoundBadge!: HTMLElement;
  private fuelReadoutEl!: HTMLElement;
  private limiterPillEl!: HTMLElement;
  private penaltyPillEl!: HTMLElement;
  private radarWrapEl!: HTMLElement;
  private radarCanvas!: HTMLCanvasElement;
  private radarCtx!: CanvasRenderingContext2D;
  private pitMenuEl!: HTMLElement;
  private pitMenuOpen = false;
  private pitTiresBtn!: HTMLButtonElement;
  private pitCompoundBtn!: HTMLButtonElement;
  private pitFuelValEl!: HTMLElement;
  private pitRepairBtn!: HTMLButtonElement;
  private localInPits=false;
  private pitEstEl!: HTMLElement;
  private garageBannerEl!: HTMLElement;
  private garageBannerTitleEl!: HTMLElement;
  private garageBannerSuppressed = false;
  private currentPitPlan: PitStopPlan = {
    changeTires: true,
    compound: 'slick_medium',
    refuelLiters: 40,
    repairAndCool: true,
  };

  // Live multiplayer timing tower
  private blueFlagEl!: HTMLElement;
  private timingTowerEl!: HTMLElement;
  private timingTowerRowsEl!: HTMLElement;
  private timingTowerModeEl!: HTMLElement;
  private timingTowerLapEl!: HTMLElement;
  private timingTowerClockEl!: HTMLElement;
  private timingTowerGapLabelEl!: HTMLElement;
  private timingTowerFastestEl!: HTMLElement;
  private timingTowerFastestTimeEl!: HTMLElement;
  private timingTowerFastestDriverEl!: HTMLElement;
  private relativeBoxEl!: HTMLElement;
  private relativeRowsEl!: HTMLElement;
  private lastTimingSnapshot: RaceTimingSnapshot | null = null;

  // Minimap
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private minimapPanelEl: HTMLElement | null = null;
  private minimapMode: 'gps_heading' | 'full_track' = 'gps_heading';
  private cachedCenterlinePoints: { x: number; z: number }[] = [];
  private cachedCenterlineDistances: number[] = [];
  private minimapSectorRanges: { start: number; end: number }[] = [];

  // Track Menu Modal
  private trackModalBackdrop!: HTMLElement;
  private isTrackModalOpen = false;
  private currentTrackId = 'nordschleife';
  private onSelectTrackCallback?: (trackId: string) => void;
  public driverManager?: DriverManager;

  // Phase 5B Step 5B.6: Clean Onboard / No-HUD Mode + Phase 5D F4 Perf Overlay
  private isVisible = false;
  private cleanOnboardMode = false;
  private perfOverlayEl: HTMLElement | null = null;
  private perfStatsTextEl: HTMLElement | null = null;
  private isPerfOverlayVisible = false;
  private rearMirrorBezelEl: HTMLElement | null = null;
  private lastMirrorVisible: boolean | null = null;
  private lastMirrorKey = '';
  private lastStartVisible: boolean | null = null;
  private lastPodsHtml = '';
  private lastBannerText = '';
  private lastJumpPenalty: boolean | null = null;
  private chatButtonEl!: HTMLButtonElement;
  private skipQualiBtnEl!: HTMLButtonElement;
  private wrongWayBannerEl!: HTMLElement;
  private f1StripEl!: HTMLElement;
  private f1AeroBadgeEl!: HTMLElement;
  private f1ErsModeEl!: HTMLElement;
  private f1SocBarEl!: HTMLElement;
  private f1SocValEl!: HTMLElement;
  private f1PowerValEl!: HTMLElement;
  private f1BoostBadgeEl!: HTMLElement;

  constructor(container: HTMLElement, onSelectTrack?: (trackId: string) => void) {
    this.container = container;
    this.onSelectTrackCallback = onSelectTrack;
    this.buildDOM();
    this.bindEvents();
    onUnitSystemChange(() => {
      this.hudTextCache.clear();
      if (this.speedUnitEl) this.speedUnitEl.textContent = speedUnitLabel(true);
      this.renderTrackCards();
    });
  }

  public setDriverManager(dm: DriverManager): void {
    this.driverManager = dm;
  }

  public setChatAvailable(available: boolean): void {
    this.chatButtonEl.hidden = !available;
    this.chatButtonEl.disabled = !available;
  }

  public setSkipQualifyingVisible(visible: boolean, label = 'SKIP TO GRID [F8]'): void {
    this.skipQualiBtnEl.hidden = !visible;
    this.skipQualiBtnEl.disabled = !visible;
    this.skipQualiBtnEl.style.display = visible ? '' : 'none';
    this.skipQualiBtnEl.textContent = label;
  }

  public setGarageBannerSuppressed(suppressed: boolean): void {
    this.garageBannerSuppressed = suppressed;
    if (suppressed && this.garageBannerEl) {
      this.garageBannerEl.style.display = 'none';
    }
  }

  private buildDOM(): void {
    this.container.innerHTML = `
      <div class="hud-overlay">
        <!-- Top Left Cluster: Frameless Icon-First Timing & Controls -->
        <div class="hud-panel hud-top-left hud-minimal">
          <div class="hud-badge-row hud-icon-strip">
            <span class="hud-tag hud-chip-icon" id="hud-cam-mode" title="Camera [C]">COCKPIT</span>
            <span class="hud-tag hud-chip-icon" id="hud-drive-mode" title="Transmission [F2]">AUTO</span>
            <button class="hud-tag hud-tag-action hud-icon-btn" id="hud-settings-btn" type="button" title="Settings [ESC]" aria-label="Settings"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>
            <button class="hud-tag hud-tag-action hud-icon-btn" id="hud-chat-btn" type="button" title="Session Chat [Enter]" hidden aria-label="Session Chat"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></button>
            <button class="hud-tag hud-tag-action hud-skip-chip" id="hud-skip-quali-btn" type="button" title="End Qualifying and Seed Grid [F8]" hidden>SKIP [F8]</button>
          </div>
          <div class="hud-meta-row hud-hidden-diag" aria-hidden="true">
            <span class="meta-label">FPS:</span>
            <span class="meta-val" id="hud-fps">--</span>
            <span class="meta-label">RTT:</span>
            <span class="meta-val" id="hud-rtt">-- ms</span>
          </div>
          <div class="hud-meta-row hud-compact-loc">
            <span class="meta-label hud-sr-only" id="hud-dist-label">DIST</span>
            <span class="meta-val" id="hud-distance">0 m</span>
            <span class="hud-dot-sep" aria-hidden="true">·</span>
            <span class="hud-meta-row" id="hud-landmark-row" style="margin:0;">
              <span class="meta-label hud-sr-only">NEAR</span>
              <span class="meta-val hud-landmark-val" id="hud-landmark">--</span>
            </span>
          </div>
          <div class="hud-meta-row hud-lap-line" id="hud-lap-row">
            <svg class="hud-inline-ico" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M9 2h6"/></svg>
            <span class="meta-val hud-lap-main" id="hud-lap-time">--:--.--</span>
            <span id="hud-live-delta" class="hud-delta-pill">--.--s</span>
            <span id="hud-lap-status" class="hud-lap-status"></span>
          </div>
          <div class="hud-meta-row hud-best-line" id="hud-best-row">
            <svg class="hud-inline-ico hud-ico-gold" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4a2 2 0 0 1 0-4h2M18 9h2a2 2 0 0 0 0-4h-2M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>
            <span class="meta-val" id="hud-best-time" style="color: #facc15;">--:--.--</span>
            <span class="hud-dot-sep" aria-hidden="true">·</span>
            <span class="meta-val hud-last-val" id="hud-last-time">--:--.--</span>
          </div>
          <!-- Circuit-specific ultra-slim sector timing strip -->
          <div class="hud-sector-strip" id="hud-sector-strip"></div>
          <div class="hud-meta-row" id="hud-sprint-row" style="display: none;">
            <span class="meta-label">0-100:</span>
            <span class="meta-val" id="hud-sprint">--</span>
            <span class="meta-label">0-200:</span>
            <span class="meta-val" id="hud-sprint-200">--</span>
          </div>
          <!-- Pit Lane & Service Indicator -->
          <div class="hud-meta-row" id="hud-pit-row" style="display: none; margin-top: 4px;">
            <span id="hud-pit-status" class="hud-pit-pill">PIT</span>
          </div>
        </div>

        <!-- Top Right Cluster: Frameless Speed / Gear / RPM -->
        <div class="hud-panel hud-top-right hud-minimal">
          <div class="hud-speed-gear">
            <div class="hud-speed-box">
              <span class="hud-speed-num" id="hud-speed">0</span>
              <div class="hud-speed-units">
                <span class="hud-speed-unit">KM/H</span>
                <span id="hud-speed-ms" class="hud-hidden-diag">0.0 m/s</span>
              </div>
            </div>
            <div class="hud-gear-box" id="hud-gear">N</div>
          </div>
          <div class="hud-rpm-wrapper">
            <div class="hud-rpm-bar" id="hud-rpm"></div>
          </div>
          <div class="hud-env-line">
            <svg class="hud-inline-ico" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
            <span class="meta-val" id="hud-env-summary">CLEAR • 14:00</span>
          </div>
          <div id="hud-f1-strip" class="hud-f1-strip" style="display: none;">
            <div class="hud-f1-pills">
              <span id="hud-f1-aero">Z-MODE</span>
              <span id="hud-f1-ers-mode">BAL</span>
              <span id="hud-f1-boost">OT</span>
            </div>
            <div class="hud-f1-soc-row">
              <div class="hud-f1-soc-track">
                <div id="hud-f1-soc-bar" style="width: 100%; height: 100%; background: #22c55e; transition: width 80ms linear;"></div>
              </div>
              <span id="hud-f1-soc-val">100%</span>
              <span id="hud-f1-power-val">0 kW</span>
            </div>
          </div>
        </div>

        <div id="race-blue-flag" hidden><strong>BLUE FLAG</strong><span></span></div>
        <div class="hud-timing-tower" id="hud-timing-tower" style="display: none;">
          <div class="hud-timing-header">
            <div class="hud-timing-title">
              <span class="hud-timing-live-dot" aria-hidden="true"></span>
              <span>LIVE TIMING</span>
            </div>
            <div class="hud-timing-session">
              <span id="hud-timing-mode">RACE</span>
              <span id="hud-timing-lap">LAP 1/1</span>
              <span id="hud-timing-clock">00:00.000</span>
            </div>
          </div>
          <div class="hud-timing-columns">
            <span>POS</span><span>DRIVER</span><span id="hud-timing-gap-label">INT</span><span>LAST</span>
          </div>
          <div id="hud-timing-rows" class="hud-timing-rows"></div>
          <div class="hud-timing-fastest" id="hud-timing-fastest">
            <span class="timing-fastest-label">FASTEST LAP</span>
            <strong id="hud-timing-fastest-time">--:--.---</strong>
            <span id="hud-timing-fastest-driver">--</span>
          </div>
        </div>

        <!-- Bottom Left (above minimap): Frameless Translucent Relative -->
        <div class="hud-relative-box" id="hud-relative-box" style="display: none;">
          <div class="hud-relative-header hud-sr-only">
            <span>REL</span>
            <span>GAP</span>
          </div>
          <div class="hud-relative-rows" id="hud-relative-rows"></div>
        </div>

        <!-- Bottom Left: Frameless Floating Track Map -->
        <div class="hud-minimap-panel" id="hud-minimap-panel" title="Toggle Track Map [N]" aria-label="Track map (press N to switch view)" style="cursor: pointer;">
          <canvas id="hud-minimap-canvas" width="210" height="132"></canvas>
        </div>

        <!-- Bottom Right: Frameless Tyre & Fuel Icon Cluster -->
        <div class="hud-tyre-panel" id="hud-tyre-panel">
          <div class="hud-tyre-header">
            <span class="hud-tyre-title hud-sr-only">TYRES</span>
            <span class="hud-fuel-wrap" title="Fuel remaining">
              <svg class="hud-inline-ico" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 22V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 10h10M13 8h2a2 2 0 0 1 2 2v6a2 2 0 0 0 4 0V9l-3-3M2 22h12"/></svg>
              <span class="hud-fuel-pill" id="hud-fuel-readout">60.0 L</span>
            </span>
            <span class="hud-compound-pill" id="hud-compound-pill">MED</span>
            <button type="button" class="hud-limiter-pill" id="hud-limiter-pill" title="Toggle pit speed limiter [L]">LIM</button>
            <span class="hud-penalty-pill" id="hud-penalty-pill" style="display: none;">+0s</span>
          </div>
          <div class="hud-tyre-grid">
            <div class="hud-tyre-cell" id="hud-tyre-0">
              <span class="tyre-pos hud-sr-only">FL</span>
              <strong class="tyre-wear">100%</strong>
              <span class="tyre-meta">80°</span>
            </div>
            <div class="hud-tyre-cell" id="hud-tyre-1">
              <span class="tyre-pos hud-sr-only">FR</span>
              <strong class="tyre-wear">100%</strong>
              <span class="tyre-meta">80°</span>
            </div>
            <div class="hud-tyre-cell" id="hud-tyre-2">
              <span class="tyre-pos hud-sr-only">RL</span>
              <strong class="tyre-wear">100%</strong>
              <span class="tyre-meta">80°</span>
            </div>
            <div class="hud-tyre-cell" id="hud-tyre-3">
              <span class="tyre-pos hud-sr-only">RR</span>
              <strong class="tyre-wear">100%</strong>
              <span class="tyre-meta">80°</span>
            </div>
          </div>
        </div>

        <!-- Bottom Right Dock: Interactive Pitstop Strategy MFD ([F] Toggle) -->
        <div class="hud-pit-menu" id="hud-pit-menu" style="display: none;">
          <div class="hud-pit-menu-hdr">
            <span id="hud-stop-title">PIT STRATEGY</span>
            <span id="hud-pit-est">EST 4.5s</span>
          </div>
          <div class="hud-pit-menu-row">
            <span id="hud-stall">BOX</span>
            <span id="hud-burn">MEASURING FUEL</span>
          </div>
          <div class="hud-pit-menu-row">
            <span>CHANGE TYRES</span>
            <button type="button" class="hud-mfd-btn is-on" id="hud-mfd-tires">ON</button>
          </div>
          <div class="hud-pit-menu-row">
            <span>COMPOUND</span>
            <button type="button" class="hud-mfd-btn" id="hud-mfd-compound">MEDIUM</button>
          </div>
          <div class="hud-pit-menu-row">
            <span>ADD FUEL</span>
            <div class="hud-mfd-step">
              <button type="button" class="hud-mfd-btn" id="hud-mfd-fuel-dec" title="Shift-click for 1 litre">-10L</button>
              <span id="hud-mfd-fuel-val">40 L</span>
              <button type="button" class="hud-mfd-btn" id="hud-mfd-fuel-inc" title="Shift-click for 1 litre">+10L</button>
            </div>
          </div>
          <div class="hud-pit-menu-row">
            <span>PROJECTED RANGE</span>
            <span id="hud-range">—</span>
          </div>
          <div class="hud-pit-menu-row">
            <span>REPAIR + COOL</span>
            <button type="button" class="hud-mfd-btn is-on" id="hud-mfd-repair">ON</button>
          </div>
        </div>

        <!-- Bottom Center (Auto-fades in < 26m): LMU Car-Local Proximity Radar -->
        <div class="hud-lmu-radar-wrap" id="hud-lmu-radar-wrap">
          <canvas id="hud-lmu-radar" width="164" height="164"></canvas>
        </div>

        <!-- Top Center (Visible while parked inside Garage Bay): Qualifying/Practice Garage Prompt -->
        <div class="hud-garage-banner" id="hud-garage-banner" style="display: none;">
          <span id="hud-garage-title">GARAGE BAY 01 • DRIVE OUT FOR OUT-LAP</span>
          <button type="button" class="hud-garage-setup-btn" id="hud-garage-setup-btn">[Y] CAR SETUP</button>
        </div>

        <!-- Bottom Minimal Micro Keybind Strip -->
        <div class="hud-footer-hints" aria-label="Controls">
          <div class="hud-control-group">
            <span><kbd>C</kbd> Cam</span>
            <span><kbd>L</kbd> Lim</span>
            <span><kbd>F</kbd> Pit</span>
            <span><kbd>N</kbd> Map</span>
            <span id="hud-flash-hint"><kbd>/</kbd> Flash</span>
            <span id="hud-space-hint"><kbd>SPC</kbd></span>
            <span id="hud-transmission-hint"><kbd>F2</kbd> Man</span>
            <span><kbd>F4</kbd> Perf</span>
            <span><kbd>ESC</kbd></span>
          </div>
        </div>

        <!-- Phase 5D: F4 Live Performance Telemetry Overlay (hidden by default) -->
        <div
          id="hud-perf-overlay"
          style="display: none; position: fixed; top: 108px; left: 50%; transform: translateX(-50%); background: rgba(10, 14, 22, 0.82); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 6px; padding: 6px 12px; font-family: monospace; font-size: 11px; color: #e2e8f0; z-index: 40; pointer-events: none; white-space: nowrap; backdrop-filter: blur(8px);"
        >
          <span id="hud-perf-stats">FPS: -- | CALLS: -- | TRIS: -- | DPR: --</span>
        </div>

        <!-- Phase 4 Race Start Gantry Overlay (Top Center) -->
        <div class="hud-race-start-overlay" id="hud-race-start-overlay" style="display: none;">
          <div class="hud-lights-pod-row" id="hud-lights-pod-row"></div>
          <div class="hud-start-banner" id="hud-start-banner">GRID FORMED</div>
          <div class="hud-start-rolling-meta" id="hud-start-rolling-meta" style="display: none;"></div>
        </div>

        <!-- Phase 4 Smart Near-Crash Track Recovery Notification Banner -->
        <div class="hud-notification-banner" id="hud-notification-banner" style="display: none;"></div>

        <!-- Wrong-Way Alert Banner -->
        <div class="hud-wrong-way-banner" id="hud-wrong-way-banner" style="display: none;" role="alert">
          <span class="hud-wrong-way-title">WRONG WAY</span>
          <span class="hud-wrong-way-sub">TURN AROUND OR PRESS [R] TO RECOVER</span>
        </div>
      </div>

      <!-- Track Selection Modal -->
      <div class="track-menu-backdrop" id="track-menu-backdrop">
        <div class="track-menu-dialog">
          <div class="track-menu-header">
            <div class="track-menu-title">
              <span>SELECT CIRCUIT & LAYOUT</span>
            </div>
            <button class="track-menu-close" id="track-menu-close-btn">ESC / CLOSE</button>
          </div>
          <div class="track-grid" id="track-grid-cards">
            <!-- Injected dynamically -->
          </div>
        </div>
      </div>
    `;

    this.speedDigits = this.container.querySelector('#hud-speed')!;
    this.speedUnitEl = this.container.querySelector('.hud-speed-unit')!;
    this.speedMsDigits = this.container.querySelector('#hud-speed-ms')!;
    this.gearNumeral = this.container.querySelector('#hud-gear')!;
    this.rpmBar = this.container.querySelector('#hud-rpm')!;
    this.fpsDisplay = this.container.querySelector('#hud-fps')!;
    this.rttDisplay = this.container.querySelector('#hud-rtt')!;
    this.paintButton = this.container.querySelector('#hud-paint-btn') as HTMLButtonElement | null;
    this.distLabel = this.container.querySelector('#hud-dist-label')!;
    this.distanceDisplay = this.container.querySelector('#hud-distance')!;
    this.landmarkRow = this.container.querySelector('#hud-landmark-row')!;
    this.landmarkDisplay = this.container.querySelector('#hud-landmark')!;
    this.lapRow = this.container.querySelector('#hud-lap-row')!;
    this.lapTimeDisplay = this.container.querySelector('#hud-lap-time')!;
    this.lapStatusBadge = this.container.querySelector('#hud-lap-status')!;
    this.bestRow = this.container.querySelector('#hud-best-row')!;
    this.bestTimeDisplay = this.container.querySelector('#hud-best-time')!;
    this.lastTimeDisplay = this.container.querySelector('#hud-last-time')!;
    this.sprintRow = this.container.querySelector('#hud-sprint-row')!;
    this.sprintTimeDisplay = this.container.querySelector('#hud-sprint')!;
    this.sprint200TimeDisplay = this.container.querySelector('#hud-sprint-200')!;
    this.maxSpeedDisplay = this.container.querySelector('#hud-max-speed');
    this.camModeDisplay = this.container.querySelector('#hud-cam-mode')!;
    this.driveModeDisplay = this.container.querySelector('#hud-drive-mode')!;
    this.transmissionHint = this.container.querySelector('#hud-transmission-hint')!;
    this.liveDeltaBadge = this.container.querySelector('#hud-live-delta')!;
    this.sectorStripEl = this.container.querySelector('#hud-sector-strip')!;
    this.envSummaryEl = this.container.querySelector('#hud-env-summary')!;

    // Minimap Canvas initialization
    this.minimapPanelEl = this.container.querySelector('#hud-minimap-panel');
    this.minimapCanvas = this.container.querySelector('#hud-minimap-canvas') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;

    // Phase 4 Elements
    this.startOverlayEl = this.container.querySelector('#hud-race-start-overlay')!;
    this.startPodsRowEl = this.container.querySelector('#hud-lights-pod-row')!;
    this.startBannerEl = this.container.querySelector('#hud-start-banner')!;
    this.startRollingMetaEl = this.container.querySelector('#hud-start-rolling-meta')!;
    this.notificationBannerEl = this.container.querySelector('#hud-notification-banner')!;
    this.wrongWayBannerEl = this.container.querySelector('#hud-wrong-way-banner')!;

    // Phase 5 Elements
    this.pitRow = this.container.querySelector('#hud-pit-row')!;
    this.pitStatusDisplay = this.container.querySelector('#hud-pit-status')!;
    this.tyreBoxes = [
      this.container.querySelector('#hud-tyre-0')!,
      this.container.querySelector('#hud-tyre-1')!,
      this.container.querySelector('#hud-tyre-2')!,
      this.container.querySelector('#hud-tyre-3')!,
    ];
    this.tyrePosEls = this.tyreBoxes.map((b) => b?.querySelector('.tyre-pos') as HTMLElement | null);
    this.tyreWearEls = this.tyreBoxes.map((b) => b?.querySelector('.tyre-wear') as HTMLElement | null);
    this.tyreMetaEls = this.tyreBoxes.map((b) => b?.querySelector('.tyre-meta') as HTMLElement | null);
    this.tyreCompoundBadge = this.container.querySelector('#hud-compound-pill')!;
    this.fuelReadoutEl = this.container.querySelector('#hud-fuel-readout')!;
    this.limiterPillEl = this.container.querySelector('#hud-limiter-pill')!;
    this.penaltyPillEl = this.container.querySelector('#hud-penalty-pill')!;
    this.radarWrapEl = this.container.querySelector('#hud-lmu-radar-wrap')!;
    this.radarCanvas = this.container.querySelector('#hud-lmu-radar')!;
    this.radarCtx = this.radarCanvas.getContext('2d')!;
    this.pitMenuEl = this.container.querySelector('#hud-pit-menu')!;
    this.pitTiresBtn = this.container.querySelector('#hud-mfd-tires')!;
    this.pitCompoundBtn = this.container.querySelector('#hud-mfd-compound')!;
    this.pitFuelValEl = this.container.querySelector('#hud-mfd-fuel-val')!;
    this.pitRepairBtn = this.container.querySelector('#hud-mfd-repair')!;
    this.pitEstEl = this.container.querySelector('#hud-pit-est')!;
    this.garageBannerEl = this.container.querySelector('#hud-garage-banner')!;
    this.garageBannerTitleEl = this.container.querySelector('#hud-garage-title')!;
    this.blueFlagEl = this.container.querySelector('#race-blue-flag')!;
    this.timingTowerEl = this.container.querySelector('#hud-timing-tower')!;
    this.timingTowerRowsEl = this.container.querySelector('#hud-timing-rows')!;
    this.timingTowerModeEl = this.container.querySelector('#hud-timing-mode')!;
    this.timingTowerLapEl = this.container.querySelector('#hud-timing-lap')!;
    this.timingTowerClockEl = this.container.querySelector('#hud-timing-clock')!;
    this.timingTowerGapLabelEl = this.container.querySelector('#hud-timing-gap-label')!;
    this.timingTowerFastestEl = this.container.querySelector('#hud-timing-fastest')!;
    this.timingTowerFastestTimeEl = this.container.querySelector('#hud-timing-fastest-time')!;
    this.timingTowerFastestDriverEl = this.container.querySelector('#hud-timing-fastest-driver')!;
    this.relativeBoxEl = this.container.querySelector('#hud-relative-box')!;
    this.relativeRowsEl = this.container.querySelector('#hud-relative-rows')!;
    this.perfOverlayEl = this.container.querySelector('#hud-perf-overlay');
    this.perfStatsTextEl = this.container.querySelector('#hud-perf-stats');
    this.chatButtonEl = this.container.querySelector<HTMLButtonElement>('#hud-chat-btn')!;
    this.skipQualiBtnEl = this.container.querySelector<HTMLButtonElement>('#hud-skip-quali-btn')!;

    // Sleek minimal transparent-center bezel for the live top-center rear-view camera screen
    // Attached to document.body so it stays visible even in Clean Onboard [F9] mode.
    const existingBezel = document.getElementById('hud-rear-mirror-bezel');
    if (existingBezel) {
      this.rearMirrorBezelEl = existingBezel;
    } else {
      const bezel = document.createElement('div');
      bezel.id = 'hud-rear-mirror-bezel';
      bezel.style.cssText =
        'display:none;position:fixed;pointer-events:none;z-index:25;box-sizing:border-box;' +
        'border:1px solid rgba(148,163,184,0.45);border-radius:3px;background:transparent;' +
        'box-shadow:0 4px 18px rgba(0,0,0,0.45);';
      const label = document.createElement('span');
      label.textContent = 'REAR CAM';
      label.style.cssText =
        'position:absolute;top:2px;left:5px;font-family:monospace;font-size:8px;font-weight:700;' +
        'letter-spacing:0.08em;color:rgba(226,232,240,0.78);text-shadow:0 1px 2px rgba(0,0,0,0.9);';
      bezel.appendChild(label);
      document.body.appendChild(bezel);
      this.rearMirrorBezelEl = bezel;
    }
    this.f1StripEl = this.container.querySelector('#hud-f1-strip')!;
    this.f1AeroBadgeEl = this.container.querySelector('#hud-f1-aero')!;
    this.f1ErsModeEl = this.container.querySelector('#hud-f1-ers-mode')!;
    this.f1SocBarEl = this.container.querySelector('#hud-f1-soc-bar')!;
    this.f1SocValEl = this.container.querySelector('#hud-f1-soc-val')!;
    this.f1PowerValEl = this.container.querySelector('#hud-f1-power-val')!;
    this.f1BoostBadgeEl = this.container.querySelector('#hud-f1-boost')!;

    // Modal
    this.trackModalBackdrop = this.container.querySelector('#track-menu-backdrop')!;
    this.renderTrackCards();
  }

  private bindEvents(): void {
    this.paintButton?.addEventListener('click', () => {
      if (this.onPaintCycle) {
        const name = this.onPaintCycle();
        this.setPaintName(name);
      }
    });

    this.container.querySelector('#hud-settings-btn')?.addEventListener('click', () => {
      this.onOpenSettings?.();
    });

    this.container.querySelector('#hud-chat-btn')?.addEventListener('click', () => {
      this.onOpenChat?.();
    });

    this.container.querySelector('#hud-skip-quali-btn')?.addEventListener('click', () => {
      this.onSkipQualifying?.();
    });

    this.container.querySelector('#hud-btn-weather')?.addEventListener('click', () => {
      this.onCycleWeather?.();
    });
    this.container.querySelector('#hud-btn-time')?.addEventListener('click', () => {
      this.onCycleTimeOfDay?.();
    });
    this.container.querySelector('#hud-btn-lights')?.addEventListener('click', () => {
      this.onToggleHeadlights?.();
    });
    this.container.querySelector('#hud-btn-ghost')?.addEventListener('click', () => {
      this.onToggleGhost?.();
    });
    this.container.querySelector('#hud-btn-p2p')?.addEventListener('click', () => {
      this.onOpenMultiplayerLobby?.();
    });

    this.limiterPillEl?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onTogglePitLimiter?.();
    });
    this.container.querySelector('#hud-garage-setup-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onOpenGarageSetup?.();
    });
    this.pitTiresBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = !this.currentPitPlan.changeTires;
      this.currentPitPlan.changeTires = next;
      this.syncPitMenuDom();
      this.onPitPlanChange?.({ changeTires: next });
    });
    this.pitCompoundBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const order: CarSetup['tireCompound'][] = ['slick_soft', 'slick_medium', 'slick_hard', 'intermediate', 'wet'];
      const idx = order.indexOf(this.currentPitPlan.compound);
      const next = order[(idx + 1) % order.length];
      this.currentPitPlan.compound = next;
      this.syncPitMenuDom();
      this.onPitPlanChange?.({ compound: next });
    });
    this.container.querySelector<HTMLButtonElement>('#hud-mfd-fuel-dec')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = Math.max(0, this.currentPitPlan.refuelLiters - (e.shiftKey ? 1 : 10));
      this.currentPitPlan.refuelLiters = next;
      this.syncPitMenuDom();
      this.onPitPlanChange?.({ refuelLiters: next });
    });
    this.container.querySelector<HTMLButtonElement>('#hud-mfd-fuel-inc')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = Math.min(110, this.currentPitPlan.refuelLiters + (e.shiftKey ? 1 : 10));
      this.currentPitPlan.refuelLiters = next;
      this.syncPitMenuDom();
      this.onPitPlanChange?.({ refuelLiters: next });
    });
    this.pitRepairBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = !this.currentPitPlan.repairAndCool;
      this.currentPitPlan.repairAndCool = next;
      this.syncPitMenuDom();
      this.onPitPlanChange?.({ repairAndCool: next });
    });

    // Minimap click toggle
    const minimapPanel = this.container.querySelector('#hud-minimap-panel');
    minimapPanel?.addEventListener('click', () => {
      this.toggleMinimapMode();
    });

    const closeBtn = this.container.querySelector('#track-menu-close-btn');
    closeBtn?.addEventListener('click', () => {
      this.closeTrackMenu();
    });

    window.addEventListener('keydown', (e) => {
      // Only process HUD hotkeys when HUD is actively displayed
      if (this.container.style.display === 'none') {
        return;
      }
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
      if (e.code === 'KeyN') {
        this.toggleMinimapMode();
      }
    });
  }

  private syncVisibility(): void {
    const showDom = this.isVisible && !this.cleanOnboardMode;
    this.container.style.display = showDom ? 'block' : 'none';
    this.container.classList?.toggle?.('hud-clean-onboard', this.cleanOnboardMode);
  }

  public show(): void {
    this.isVisible = true;
    this.syncVisibility();
  }

  public hide(): void {
    this.isVisible = false;
    this.setWrongWay(false);
    this.setRearMirrorVisible(false);
    this.syncVisibility();
  }

  public setRearMirrorVisible(
    visible: boolean,
    rect?: { x: number; yTop: number; width: number; height: number }
  ): void {
    if (!this.rearMirrorBezelEl) return;
    const show = Boolean(visible && this.isVisible && rect);
    if (!show) {
      if (this.lastMirrorVisible !== false) {
        this.lastMirrorVisible = false;
        this.lastMirrorKey = '';
        this.rearMirrorBezelEl.style.display = 'none';
      }
      return;
    }
    const key = `${rect!.x}|${rect!.yTop}|${rect!.width}|${rect!.height}`;
    if (this.lastMirrorVisible === true && this.lastMirrorKey === key) return;
    this.lastMirrorVisible = true;
    this.lastMirrorKey = key;
    this.rearMirrorBezelEl.style.display = 'block';
    this.rearMirrorBezelEl.style.left = `${rect!.x}px`;
    this.rearMirrorBezelEl.style.top = `${rect!.yTop}px`;
    this.rearMirrorBezelEl.style.width = `${rect!.width}px`;
    this.rearMirrorBezelEl.style.height = `${rect!.height}px`;
  }

  public setWrongWay(active: boolean): void {
    if (!this.wrongWayBannerEl) return;
    this.wrongWayBannerEl.style.display = active ? 'flex' : 'none';
  }

  public setCleanOnboardMode(enabled: boolean): void {
    this.cleanOnboardMode = Boolean(enabled);
    this.syncVisibility();
  }

  public isCleanOnboardMode(): boolean {
    return this.cleanOnboardMode;
  }

  public toggleCleanOnboardMode(): boolean {
    this.setCleanOnboardMode(!this.cleanOnboardMode);
    return this.cleanOnboardMode;
  }

  /**
   * Phase 4: Updates starting lights gantry and banner overlay in cockpit/chase view.
   */
  public updateRaceStart(state: RaceStartState): void {
    if (!this.startOverlayEl) return;

    if (!state.visible || (state.isGreenFlag && this.blueFlagEl.classList.contains('caution'))) {
      if (this.lastStartVisible !== false) {
        this.lastStartVisible = false;
        this.startOverlayEl.style.display = 'none';
      }
      return;
    }

    if (this.lastStartVisible !== true) {
      this.lastStartVisible = true;
      this.startOverlayEl.style.display = 'flex';
    }
    const totalPods = state.format === 'standing_f1_5lights' ? 5 : 3;

    // Render lights pods only when light state changes
    let podsHtml = '';
    for (let i = 0; i < totalPods; i++) {
      let podClass = '';
      if (state.format === 'standing_f1_5lights') {
        if (state.isLightsOut) {
          podClass = ''; // All lights extinguished simultaneously
        } else if (i < state.lightsCount) {
          podClass = 'pod-red';
        }
      } else {
        // Rolling 3-light start
        if (state.isGreenFlag) {
          podClass = 'pod-green';
        } else if (i < state.lightsCount) {
          podClass = 'pod-amber';
        }
      }
      podsHtml += `<div class="hud-start-pod ${podClass}"></div>`;
    }
    if (podsHtml !== this.lastPodsHtml) {
      this.lastPodsHtml = podsHtml;
      this.startPodsRowEl.innerHTML = podsHtml;
    }

    if (state.bannerText !== this.lastBannerText) {
      this.lastBannerText = state.bannerText;
      this.startBannerEl.textContent = state.bannerText;
    }
    if (state.jumpStartInfraction !== this.lastJumpPenalty) {
      this.lastJumpPenalty = state.jumpStartInfraction;
      if (state.jumpStartInfraction) {
        this.startBannerEl.classList.add('banner-penalty');
      } else {
        this.startBannerEl.classList.remove('banner-penalty');
      }
    }

    if (state.rollingGuidance) {
      const g = state.rollingGuidance;
      const warnClass = g.earlyPassWarning ? ' is-warn' : g.status === 'GREEN FLAG' ? ' is-green' : '';
      const html = `<span class="rm-chip">${g.column} LINE</span><span class="rm-chip">${Math.round(convertSpeed(g.targetSpeedKmh))} ${speedUnitLabel(true)} PACE</span><span class="rm-status${warnClass}">${escapeHtml(g.status)}</span><span class="rm-zone">${escapeHtml(g.landmark)}</span>`;
      if (html !== this.lastRollingMetaHtml) {
        this.lastRollingMetaHtml = html;
        this.startRollingMetaEl.innerHTML = html;
      }
      this.startRollingMetaEl.style.display = 'flex';
    } else if (this.startRollingMetaEl.style.display !== 'none') {
      this.startRollingMetaEl.style.display = 'none';
      this.lastRollingMetaHtml = '';
    }
  }

  /**
   * Phase 4.5: Shows temporary notification banner (e.g. Smart Respawn Near Track, Ghost Aura).
   */
  public showNotification(text: string, durationMs = 3000): void {
    if (!this.notificationBannerEl) return;
    if (this.notificationTimer) {
      clearTimeout(this.notificationTimer);
    }
    this.notificationBannerEl.textContent = text;
    this.notificationBannerEl.style.display = 'block';
    this.notificationBannerEl.style.opacity = '1';

    this.notificationTimer = setTimeout(() => {
      this.notificationBannerEl.style.opacity = '0';
      setTimeout(() => {
        this.notificationBannerEl.style.display = 'none';
      }, 300);
    }, durationMs);
  }

  public setCenterlineSamples(samples: { x: number; z: number; distance?: number }[]): void {
    this.cachedCenterlinePoints = samples;
    const definitions = getTrackSectorDefinitions(this.currentTrackId);
    const fallbackTotal = definitions[definitions.length - 1]?.endDistanceM ?? samples.length;
    this.cachedCenterlineDistances = samples.map(
      (sample, index) => sample.distance ?? (index / Math.max(1, samples.length - 1)) * fallbackTotal
    );
    this.rebuildMinimapSectorRanges();
  }

  public openTrackMenu(): void {
    this.isTrackModalOpen = true;
    this.renderTrackCards();
    this.trackModalBackdrop.classList.add('active');
  }

  public closeTrackMenu(): void {
    this.isTrackModalOpen = false;
    this.trackModalBackdrop.classList.remove('active');
  }

  public toggleTrackMenu(): void {
    if (this.isTrackModalOpen) {
      this.closeTrackMenu();
    } else {
      this.openTrackMenu();
    }
  }

  private isDeveloperUser(): boolean {
    const acc = this.driverManager?.getAccount();
    const tag = this.driverManager?.getDriverTag() || '';
    return Boolean(acc?.isDeveloper || isDeveloperTag(tag));
  }

  private renderTrackCards(): void {
    const grid = this.container.querySelector('#track-grid-cards');
    if (!grid) return;

    const visibleCatalog = this.isDeveloperUser()
      ? TRACK_CATALOG
      : TRACK_CATALOG.filter((track) => !track.devOnly);

    grid.innerHTML = visibleCatalog.map((track) => {
      const isCurrent = track.id === this.currentTrackId;
      return `
        <div class="track-card ${isCurrent ? 'current' : ''}" data-track-id="${track.id}">
          <span class="track-card-badge ${track.badgeClass}">${track.badge}</span>
          <div>
            <div class="track-card-title">${track.title}</div>
            <div class="track-card-desc">${track.subtitle}</div>
            <div class="track-card-metrics">
              <div class="metric-item">
                <span class="metric-item-label">Length</span>
                <span class="metric-item-val">${formatTrackLengthText(track.length)}</span>
              </div>
              <div class="metric-item">
                <span class="metric-item-label">Configuration</span>
                <span class="metric-item-val">${track.corners}</span>
              </div>
              <div class="metric-item">
                <span class="metric-item-label">Profile</span>
                <span class="metric-item-val">${formatElevationText(track.elevation)}</span>
              </div>
            </div>
          </div>
          <button class="track-card-action">
            ${isCurrent ? 'CURRENTLY ACTIVE' : 'SELECT TRACK'}
          </button>
        </div>
      `;
    }).join('');

    // Attach click events to cards
    grid.querySelectorAll('.track-card').forEach((card) => {
      card.addEventListener('click', () => {
        const trackId = card.getAttribute('data-track-id');
        if (trackId) {
          this.currentTrackId = trackId;
          this.closeTrackMenu();
          if (this.onSelectTrackCallback) {
            this.onSelectTrackCallback(trackId);
          }
        }
      });
    });
  }

  public setCurrentTrack(trackId: string): void {
    this.currentTrackId = trackId;
    this.currentSectorDefinitions = getTrackSectorDefinitions(trackId);
    this.renderSectorStrip();
    this.rebuildMinimapSectorRanges();
    this.updateMinimapHeader();
    this.renderTrackCards();
  }

  private renderSectorStrip(): void {
    this.sectorStripEl.innerHTML = this.currentSectorDefinitions
      .map(
        (sector) =>
          `<span class="hud-sector-cell" data-sec="${sector.index}" title="${escapeHtml(sector.name)}">S${sector.index + 1}</span>`
      )
      .join('');
    this.sectorBoxes = Array.from(this.sectorStripEl.querySelectorAll<HTMLElement>('.hud-sector-cell'));
    this.sectorStripEl.style.display = this.currentSectorDefinitions.length > 0 ? 'grid' : 'none';
    this.sectorStripEl.style.gridTemplateColumns = `repeat(${this.currentSectorDefinitions.length}, minmax(0, 1fr))`;
  }

  private rebuildMinimapSectorRanges(): void {
    if (this.cachedCenterlinePoints.length === 0 || this.currentSectorDefinitions.length === 0) {
      this.minimapSectorRanges = [];
      return;
    }

    this.minimapSectorRanges = this.currentSectorDefinitions.map((sector, index) => ({
      start: this.findClosestCenterlineIndex(sector.startDistanceM),
      end:
        index === this.currentSectorDefinitions.length - 1
          ? this.cachedCenterlinePoints.length - 1
          : this.findClosestCenterlineIndex(sector.endDistanceM),
    }));
  }

  private findClosestCenterlineIndex(distanceM: number): number {
    let low = 0;
    let high = this.cachedCenterlineDistances.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (this.cachedCenterlineDistances[mid] < distanceM) low = mid + 1;
      else high = mid;
    }
    if (low > 0) {
      const previousDelta = Math.abs(this.cachedCenterlineDistances[low - 1] - distanceM);
      const currentDelta = Math.abs(this.cachedCenterlineDistances[low] - distanceM);
      if (previousDelta <= currentDelta) return low - 1;
    }
    return low;
  }

  private updateMinimapHeader(): void {
    if (this.minimapPanelEl) {
      const label = this.minimapMode === 'gps_heading'
        ? 'Track radar (press N for full circuit)'
        : 'Full circuit map (press N for radar)';
      this.minimapPanelEl.title = label;
      this.minimapPanelEl.setAttribute('aria-label', label);
    }
  }

  public getMinimapMode(): 'gps_heading' | 'full_track' {
    return this.minimapMode;
  }

  public toggleMinimapMode(): void {
    this.minimapMode = this.minimapMode === 'gps_heading' ? 'full_track' : 'gps_heading';
    this.updateMinimapHeader();
  }

  /**
   * Updates the live 2D HUD Minimap.
   * In GPS Mode: Player icon is permanently locked facing North (strictly UP) with rotating track and opponents.
   * In Full Track Mode: Static birds-eye view of complete track geometry with rotating blip.
   */
  public updateMinimap(
    carX: number,
    carZ: number,
    carRotation: { x: number; y: number; z: number; w: number },
    trackId: string,
    flagStatus = 'GREEN',
    opponentCars: Array<{ x: number; z: number; color: string; number: string }> = []
  ): void {
    if (this.minimapMode === 'gps_heading') {
      this.renderGpsTrackUpMinimap(carX, carZ, carRotation, trackId, flagStatus, opponentCars);
    } else {
      this.renderFullTrackMinimap(carX, carZ, carRotation, trackId, flagStatus, opponentCars);
    }
  }

  /**
   * Authentic GPS / Track-Up Navigation Display.
   * Player vehicle icon is permanently LOCKED FACING NORTH (strictly UP along -Y axis).
   * Circuit ribbon, sectors, FIA flag states, and competitors rotate and translate around the car.
   */
  private renderGpsTrackUpMinimap(
    carX: number,
    carZ: number,
    carRotation: { x: number; y: number; z: number; w: number },
    trackId: string,
    flagStatus: string,
    opponentCars: Array<{ x: number; z: number; color: string; number: string }>
  ): void {
    const ctx = this.minimapCtx;
    const cw = this.minimapCanvas.width;
    const ch = this.minimapCanvas.height;

    ctx.clearRect(0, 0, cw, ch);

    // Dark motorsport cockpit glass background
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, cw, ch);

    // Car position on screen: centered horizontally, lower-middle vertically for forward lookahead
    const carScreenX = cw * 0.50;
    const carScreenY = ch * 0.62;
    const scale = 0.22; // Pixels per meter (~420m forward lookahead)

    // Compute car orientation vectors from quaternion in Three.js right-handed space
    const qx = carRotation.x, qy = carRotation.y, qz = carRotation.z, qw = carRotation.w;
    let fwdX = 2 * (qx * qz + qw * qy);
    let fwdZ = 1 - 2 * (qx * qx + qy * qy);
    const len = Math.hypot(fwdX, fwdZ) || 1.0;
    fwdX /= len;
    fwdZ /= len;
    // Driver's true right vector: perpendicular to forward vector (Right = -fwdZ, +fwdX)
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const isFlashing = Math.sin(performance.now() * 0.008) > 0;

    // 1. Subtle Polar Range Rings (100m, 250m, 400m)
    const rangeRings = [
      { r: 100 * scale, label: '100m' },
      { r: 250 * scale, label: '250m' },
      { r: 400 * scale, label: '400m' },
    ];
    for (const ring of rangeRings) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(carScreenX, carScreenY, ring.r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.font = '7px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(ring.label, carScreenX + ring.r + 2, carScreenY - 2);
    }

    // Ahead guide line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(carScreenX, carScreenY);
    ctx.lineTo(carScreenX, 26);
    ctx.stroke();
    ctx.setLineDash([]);

    if (trackId === 'proving_ground') {
      // Proving Ground GPS track-up view
      const laneWidth = 18; // Runway is 36m wide (-18m to +18m)
      const maxDist = 500;

      // Project runway center and borders
      ctx.strokeStyle = 'rgba(250, 250, 250, 0.38)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let z = Math.max(0, carZ - 100); z <= Math.min(5000, carZ + maxDist); z += 50) {
        const dx = 0 - carX;
        const dz = z - carZ;
        const fwd = dx * fwdX + dz * fwdZ;
        const rgt = dx * rightX + dz * rightZ;
        const sx = carScreenX + rgt * scale;
        const sy = carScreenY - fwd * scale;
        if (z === Math.max(0, carZ - 100)) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();

      // Lateral borders
      for (const side of [-laneWidth, laneWidth]) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let z = Math.max(0, carZ - 100); z <= Math.min(5000, carZ + maxDist); z += 50) {
          const dx = side - carX;
          const dz = z - carZ;
          const fwd = dx * fwdX + dz * fwdZ;
          const rgt = dx * rightX + dz * rightZ;
          const sx = carScreenX + rgt * scale;
          const sy = carScreenY - fwd * scale;
          if (z === Math.max(0, carZ - 100)) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }
    } else {
      // Surveyed Circuit Ribbon (Car-Centric Track-Up)
      const pts = this.cachedCenterlinePoints;
      if (pts.length > 0) {
        const step = Math.max(1, Math.floor(pts.length / 500));
        const sectors = this.minimapSectorRanges.map((range, index) => ({
          start: range.start,
          end: range.end,
          isYellow:
            flagStatus === `SECTOR_${index + 1}_YELLOW` || flagStatus === 'FULL_YELLOW',
        }));

        for (const sec of sectors) {
          let strokeColor = 'rgba(250, 250, 250, 0.86)';
          let glowColor = 'rgba(220, 38, 38, 0.45)';
          let lineWidth = 2.4;

          if (flagStatus === 'RED') {
            strokeColor = isFlashing ? '#ef4444' : '#991b1b';
            glowColor = '#ef4444';
            lineWidth = 2.8;
          } else if (sec.isYellow) {
            strokeColor = isFlashing ? '#facc15' : '#ca8a04';
            glowColor = '#facc15';
            lineWidth = 2.8;
          }

          ctx.beginPath();
          let prevSx = 0, prevSy = 0;
          let isDrawing = false;

          for (let i = sec.start; i <= sec.end; i += step) {
            const pt = pts[Math.min(pts.length - 1, i)];
            const dx = pt.x - carX;
            const dz = pt.z - carZ;
            const fwd = dx * fwdX + dz * fwdZ;
            const rgt = dx * rightX + dz * rightZ;
            const sx = carScreenX + rgt * scale;
            const sy = carScreenY - fwd * scale;

            // Cull points far outside screen view
            if (sx < -60 || sx > cw + 60 || sy < -60 || sy > ch + 60) {
              isDrawing = false;
              continue;
            }

            if (!isDrawing) {
              ctx.moveTo(sx, sy);
              isDrawing = true;
            } else {
              // Discard wrap-around line jumps across circuit boundaries
              if (Math.hypot(sx - prevSx, sy - prevSy) > 80) {
                ctx.moveTo(sx, sy);
              } else {
                ctx.lineTo(sx, sy);
              }
            }
            prevSx = sx;
            prevSy = sy;
          }

          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = lineWidth;
          ctx.shadowColor = glowColor;
          ctx.shadowBlur = 5;
          ctx.stroke();
        }
        ctx.shadowBlur = 0;

        // Landmark Beacons in range
        const beaconFractions = [0.0, 0.25, 0.5, 0.75];
        const beaconColors = ['#dc2626', '#f59e0b', '#fafafa', '#71717a'];
        for (let b = 0; b < beaconFractions.length; b++) {
          const sampleIdx = Math.floor(beaconFractions[b] * pts.length);
          const lmPt = pts[sampleIdx];
          const dx = lmPt.x - carX;
          const dz = lmPt.z - carZ;
          const fwd = dx * fwdX + dz * fwdZ;
          const rgt = dx * rightX + dz * rightZ;
          const lx = carScreenX + rgt * scale;
          const ly = carScreenY - fwd * scale;

          if (lx >= 4 && lx <= cw - 4 && ly >= 4 && ly <= ch - 4) {
            ctx.fillStyle = beaconColors[b];
            ctx.beginPath();
            ctx.arc(lx, ly, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // 2. Opponent Cars Projected in Car-Centric Coordinates
    for (const opp of opponentCars) {
      const odx = opp.x - carX;
      const odz = opp.z - carZ;
      const oFwd = odx * fwdX + odz * fwdZ;
      const oRgt = odx * rightX + odz * rightZ;
      const ox = carScreenX + oRgt * scale;
      const oy = carScreenY - oFwd * scale;

      if (ox >= 6 && ox <= cw - 6 && oy >= 6 && oy <= ch - 6) {
        // Outer halo
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ox, oy, 3.4, 0, Math.PI * 2);
        ctx.fill();

        // Competitor colored core
        ctx.fillStyle = opp.color || '#eab308';
        ctx.beginPath();
        ctx.arc(ox, oy, 2.4, 0, Math.PI * 2);
        ctx.fill();

        // Competitor number tag
        ctx.font = 'bold 8px monospace';
        ctx.textAlign = 'left';
        ctx.strokeStyle = '#020617';
        ctx.lineWidth = 2.0;
        ctx.strokeText(`${opp.number}`, ox + 5, oy + 3);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(`${opp.number}`, ox + 5, oy + 3);
      }
    }

    // 3. Player Vehicle Beacon: LOCKED FACING NORTH (Strictly UP along -Y axis)
    // Directional Pointer Arrow permanently points toward 12 o'clock / North
    ctx.fillStyle = '#fafafa';
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(carScreenX, carScreenY - 11); // Tip strictly facing North
    ctx.lineTo(carScreenX - 5.5, carScreenY + 4.5); // Left fin
    ctx.lineTo(carScreenX, carScreenY + 2.0); // Center rear notch
    ctx.lineTo(carScreenX + 5.5, carScreenY + 4.5); // Right fin
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Pulsing radar blip ring
    const pulse = 1 + 0.22 * Math.sin(performance.now() * 0.007);
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.8)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(carScreenX, carScreenY, 6.0 * pulse, 0, Math.PI * 2);
    ctx.stroke();

    // 4. Motorsport Compass Rose (Geographic True North Indicator)
    const cx = 20, cy = 20;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.stroke();

    // True world North is (0, -1). In car local coordinates:
    // fwdNorth = -fwdZ, rightNorth = -rightZ
    const northAngle = Math.atan2(-rightZ, -fwdZ);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(northAngle);

    // Red North Needle
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(-3, 0);
    ctx.lineTo(3, 0);
    ctx.closePath();
    ctx.fill();

    // White South Needle
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(0, 9);
    ctx.lineTo(-3, 0);
    ctx.lineTo(3, 0);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 7px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, 8);

    // 5. FIA Flag Status Pill (Top Right of Radar Box)
    this.drawFlagPill(ctx, cw, flagStatus, isFlashing);
  }

  /**
   * Static Full Track Birds-Eye Radar View (Toggleable via [N] or click).
   */
  private renderFullTrackMinimap(
    carX: number,
    carZ: number,
    carRotation: { x: number; y: number; z: number; w: number },
    trackId: string,
    flagStatus: string,
    opponentCars: Array<{ x: number; z: number; color: string; number: string }>
  ): void {
    const ctx = this.minimapCtx;
    const cw = this.minimapCanvas.width;
    const ch = this.minimapCanvas.height;

    ctx.clearRect(0, 0, cw, ch);

    if (trackId === 'proving_ground') {
      const pad = 20;
      const midY = ch / 2;

      ctx.strokeStyle = 'rgba(250, 250, 250, 0.45)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(pad, midY);
      ctx.lineTo(cw - pad, midY);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 5; i++) {
        const x = pad + (i / 5) * (cw - 2 * pad);
        ctx.beginPath();
        ctx.moveTo(x, midY - 6);
        ctx.lineTo(x, midY + 6);
        ctx.stroke();
      }

      const normZ = Math.max(0, Math.min(5000, carZ)) / 5000;
      const carScreenX = pad + normZ * (cw - 2 * pad);
      const carScreenY = midY - (carX / 100) * 20;

      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(carScreenX, carScreenY, 4, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const pts = this.cachedCenterlinePoints;
    if (pts.length > 0) {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
    } else {
      minX = -3019; maxX = 3055; minZ = -1870; maxZ = 2950;
    }

    const spanX = Math.max(10, maxX - minX);
    const spanZ = Math.max(10, maxZ - minZ);
    const pad = 14;
    const scale = Math.min((cw - 2 * pad) / spanX, (ch - 2 * pad) / spanZ);
    const offsetX = (cw - spanX * scale) / 2;
    const offsetY = (ch - spanZ * scale) / 2;

    const isFlashing = Math.sin(performance.now() * 0.008) > 0;

    if (pts.length > 0) {
      const step = Math.max(1, Math.floor(pts.length / 450));
      const sectors = this.minimapSectorRanges.map((range, index) => ({
        start: range.start,
        end: range.end,
        isYellow:
          flagStatus === `SECTOR_${index + 1}_YELLOW` || flagStatus === 'FULL_YELLOW',
      }));

      for (const sec of sectors) {
        ctx.beginPath();
        let isFirst = true;
        for (let i = sec.start; i <= sec.end; i += step) {
          const pt = pts[Math.min(pts.length - 1, i)];
          const sx = offsetX + (pt.x - minX) * scale;
          const sy = offsetY + (pt.z - minZ) * scale;
          if (isFirst) {
            ctx.moveTo(sx, sy);
            isFirst = false;
          } else {
            ctx.lineTo(sx, sy);
          }
        }

        if (flagStatus === 'RED') {
          ctx.strokeStyle = isFlashing ? '#ef4444' : '#991b1b';
          ctx.lineWidth = 2.4;
          ctx.shadowColor = '#ef4444';
          ctx.shadowBlur = 6;
        } else if (sec.isYellow) {
          ctx.strokeStyle = isFlashing ? '#facc15' : '#ca8a04';
          ctx.lineWidth = 2.8;
          ctx.shadowColor = '#facc15';
          ctx.shadowBlur = 6;
        } else {
          ctx.strokeStyle = 'rgba(220, 38, 38, 0.8)';
          ctx.lineWidth = 2.0;
          ctx.shadowColor = 'rgba(56, 189, 248, 0.5)';
          ctx.shadowBlur = 4;
        }

        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    }

    // Landmark Beacons
    if (pts.length > 0) {
      const beaconFractions = [0.0, 0.25, 0.5, 0.75];
      const beaconColors = ['#dc2626', '#f59e0b', '#fafafa', '#71717a'];
      for (let b = 0; b < beaconFractions.length; b++) {
        const sampleIdx = Math.floor(beaconFractions[b] * pts.length);
        const lmPt = pts[sampleIdx];
        const lx = offsetX + (lmPt.x - minX) * scale;
        const ly = offsetY + (lmPt.z - minZ) * scale;
        ctx.fillStyle = beaconColors[b];
        ctx.beginPath();
        ctx.arc(lx, ly, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Competitor dots
    for (const opp of opponentCars) {
      const ox = offsetX + (opp.x - minX) * scale;
      const oy = offsetY + (opp.z - minZ) * scale;

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ox, oy, 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = opp.color || '#eab308';
      ctx.beginPath();
      ctx.arc(ox, oy, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'left';
      ctx.strokeStyle = '#020617';
      ctx.lineWidth = 2.0;
      ctx.strokeText(`${opp.number}`, ox + 4, oy + 3);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`${opp.number}`, ox + 4, oy + 3);
    }

    // Player Vehicle Beacon with Heading Arrow
    const carScreenX = offsetX + (carX - minX) * scale;
    const carScreenY = offsetY + (carZ - minZ) * scale;

    const qx = carRotation.x, qy = carRotation.y, qz = carRotation.z, qw = carRotation.w;
    const fwdX = 2 * (qx * qz + qw * qy);
    const fwdZ = 1 - 2 * (qx * qx + qy * qy);
    const headingAngle = Math.atan2(fwdZ, fwdX);

    ctx.strokeStyle = 'rgba(239, 68, 68, 0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(carScreenX, carScreenY, 7.0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(carScreenX, carScreenY, 3.8, 0, Math.PI * 2);
    ctx.fill();

    const arrowLen = 9;
    const tipX = carScreenX + Math.cos(headingAngle) * arrowLen;
    const tipY = carScreenY + Math.sin(headingAngle) * arrowLen;
    const leftX = carScreenX + Math.cos(headingAngle + 2.5) * 5;
    const leftY = carScreenY + Math.sin(headingAngle + 2.5) * 5;
    const rightX = carScreenX + Math.cos(headingAngle - 2.5) * 5;
    const rightY = carScreenY + Math.sin(headingAngle - 2.5) * 5;

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(leftX, leftY);
    ctx.lineTo(rightX, rightY);
    ctx.closePath();
    ctx.fill();

    this.drawFlagPill(ctx, cw, flagStatus, isFlashing);
  }

  private drawFlagPill(ctx: CanvasRenderingContext2D, cw: number, flagStatus: string, isFlashing: boolean): void {
    let flagText = 'GREEN FLAG';
    let flagBg = 'rgba(22, 163, 74, 0.22)';
    let flagBorder = '#22c55e';
    let flagColor = '#86efac';

    if (flagStatus === 'BLUE') {
      flagText = 'BLUE FLAG';
      flagBg = '#144dba';
      flagBorder = '#60adff';
      flagColor = '#ffffff';
    } else if (flagStatus === 'FULL_YELLOW') {
      flagText = 'FCY · 80';
      flagBg = isFlashing ? 'rgba(234, 179, 8, 0.34)' : 'rgba(161, 98, 7, 0.2)';
      flagBorder = '#eab308';
      flagColor = '#fef08a';
    } else if (flagStatus === 'RED') {
      flagText = 'RED FLAG';
      flagBg = isFlashing ? 'rgba(239, 68, 68, 0.4)' : 'rgba(153, 27, 27, 0.2)';
      flagBorder = '#ef4444';
      flagColor = '#fca5a5';
    } else if (flagStatus.startsWith('SECTOR_')) {
      const secNum = 'S'+flagStatus.split('_')[1];
      flagText = `YELLOW ${secNum}`;
      flagBg = isFlashing ? 'rgba(250, 204, 21, 0.34)' : 'rgba(161, 98, 7, 0.2)';
      flagBorder = '#facc15';
      flagColor = '#fef08a';
    }

    ctx.fillStyle = flagBg;
    ctx.fillRect(cw - 114, 6, 106, 18);
    ctx.strokeStyle = flagBorder;
    ctx.lineWidth = 1.1;
    ctx.strokeRect(cw - 114, 6, 106, 18);
    ctx.fillStyle = flagBorder;
    ctx.fillRect(cw - 114, 6, 4, 18);
    ctx.fillStyle = flagColor;
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(flagText, cw - 59, 18);
  }

  private setText(key: string, el: HTMLElement | null | undefined, val: string): void {
    if (!el) return;
    if (this.hudTextCache.get(key) === val) return;
    this.hudTextCache.set(key, val);
    el.textContent = val;
  }

  public update(data: HudData): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const displaySpeed = Math.abs(Math.round(convertSpeed(data.telemetry.speedKmh)));
    const speedMs = (Math.abs(data.telemetry.speedKmh) / 3.6).toFixed(1);

    this.setText('speed', this.speedDigits, displaySpeed.toString());
    this.setText('speedUnit', this.speedUnitEl, speedUnitLabel(true));
    this.setText('speedMs', this.speedMsDigits, `${speedMs} m/s`);

    let gearText = 'N';
    if (data.telemetry.gear === -1) gearText = 'R';
    else if (data.telemetry.gear > 0) gearText = data.telemetry.gear.toString();
    this.setText('gear', this.gearNumeral, gearText);

    const rpmPercent = Math.min(100, Math.max(0, data.telemetry.rpmRatio * 100));
    const rpmWidthStr = `${rpmPercent.toFixed(1)}%`;
    if (this.hudTextCache.get('rpmW') !== rpmWidthStr) {
      this.hudTextCache.set('rpmW', rpmWidthStr);
      this.rpmBar.style.width = rpmWidthStr;
    }

    const rpmClass = data.telemetry.isShiftLightActive
      ? 'rpm-shift-flash'
      : rpmPercent > 85
        ? 'rpm-warn'
        : 'rpm-normal';
    if (this.hudTextCache.get('rpmC') !== rpmClass) {
      this.hudTextCache.set('rpmC', rpmClass);
      this.rpmBar.classList.remove('rpm-normal', 'rpm-warn', 'rpm-shift-flash');
      this.rpmBar.classList.add(rpmClass);
    }

    this.setText('fps', this.fpsDisplay, Math.round(data.fps).toString());
    this.setText('rtt', this.rttDisplay, data.netSummary ? data.netSummary : '-- ms');

    this.setText('cam', this.camModeDisplay, data.cameraMode.toUpperCase());

    const isManual = data.telemetry.isManual ?? false;
    const clutchPressed = (data.telemetry.clutchInput ?? 0) > 0.5;
    const driveModeText = isManual ? (clutchPressed ? 'MANUAL • CLUTCH' : 'MANUAL') : 'AUTO';
    if (this.hudTextCache.get('driveMode') !== driveModeText) {
      this.hudTextCache.set('driveMode', driveModeText);
      this.driveModeDisplay.textContent = driveModeText;
      this.driveModeDisplay.style.color = isManual ? '#f87171' : '#a1a1aa';
      this.driveModeDisplay.style.borderColor = isManual ? 'rgba(248, 113, 113, 0.55)' : 'rgba(255, 255, 255, 0.12)';
      this.gearNumeral.style.color = isManual ? '#f87171' : '#eab308';
    }
    this.setText(
      'transHint',
      this.transmissionHint,
      isManual ? 'Q/E SHIFT • SHIFT CLUTCH • Z N • R REVERSE @ STOP' : '[F2] Enable manual'
    );

    const dist = data.telemetry.distanceM ?? 0;
    const distStr = dist >= 1000 ? `${(dist / 1000).toFixed(2)} km` : `${Math.round(dist)} m`;
    this.setText('dist', this.distanceDisplay, distStr);

    if (this.currentTrackId !== 'proving_ground') {
      this.setText('distLbl', this.distLabel, 'LAP DIST:');
      if (this.hudTextCache.get('trackMode') !== 'circuit') {
        this.hudTextCache.set('trackMode', 'circuit');
        this.landmarkRow.style.display = 'flex';
        this.lapRow.style.display = 'flex';
        this.bestRow.style.display = 'flex';
        this.sprintRow.style.display = 'none';
      }
      this.setText('landmark', this.landmarkDisplay, data.landmarkName || '--');
      this.setText('lapTime', this.lapTimeDisplay, formatLapTime(data.lapTimeMs));
      this.setText('bestTime', this.bestTimeDisplay, formatLapTime(data.bestLapTimeMs));
      this.setText('lastTime', this.lastTimeDisplay, formatLapTime(data.lastLapTimeMs));

      const statusKey = data.pitState?.inPitLane ? 'PIT' : data.isLapValid === false ? 'INVALID' : 'VALID';
      if (this.hudTextCache.get('lapStatus') !== statusKey) {
        this.hudTextCache.set('lapStatus', statusKey);
        this.lapStatusBadge.textContent = statusKey;
        this.lapStatusBadge.style.background =
          statusKey === 'PIT' ? '#0369a1' : statusKey === 'INVALID' ? '#ef4444' : '#22c55e';
        this.lapStatusBadge.style.color = '#fff';
      }
    } else {
      this.setText('distLbl', this.distLabel, 'RUNWAY DIST:');
      if (this.hudTextCache.get('trackMode') !== 'pg') {
        this.hudTextCache.set('trackMode', 'pg');
        this.landmarkRow.style.display = 'none';
        this.lapRow.style.display = 'none';
        this.bestRow.style.display = 'none';
        this.sprintRow.style.display = 'flex';
      }

      this.setText(
        'sprint100',
        this.sprintTimeDisplay,
        data.telemetry.sprint0to100Time !== null && data.telemetry.sprint0to100Time !== undefined
          ? `${data.telemetry.sprint0to100Time.toFixed(2)}s`
          : '--'
      );
      this.setText(
        'sprint200',
        this.sprint200TimeDisplay,
        data.telemetry.sprint0to200Time !== null && data.telemetry.sprint0to200Time !== undefined
          ? `${data.telemetry.sprint0to200Time.toFixed(2)}s`
          : '--'
      );
    }

    if (this.maxSpeedDisplay) {
      this.setText('maxSpd', this.maxSpeedDisplay, formatSpeed(data.telemetry.maxSpeedKmh ?? 0, 0));
    }

    // Live delta and circuit-specific sector timing breakdown
    const deltaMs = data.liveDeltaMs ?? data.telemetry.liveDeltaMs ?? null;
    if (deltaMs !== null && !isNaN(deltaMs)) {
      const sec = deltaMs / 1000.0;
      this.setText('delta', this.liveDeltaBadge, `${sec > 0 ? '+' : ''}${sec.toFixed(2)}s`);
      const dClass = sec <= 0 ? 'hud-delta-pill delta-faster' : 'hud-delta-pill delta-slower';
      if (this.hudTextCache.get('deltaC') !== dClass) {
        this.hudTextCache.set('deltaC', dClass);
        this.liveDeltaBadge.className = dClass;
      }
    } else {
      this.setText('delta', this.liveDeltaBadge, '--.--s');
      if (this.hudTextCache.get('deltaC') !== 'hud-delta-pill') {
        this.hudTextCache.set('deltaC', 'hud-delta-pill');
        this.liveDeltaBadge.className = 'hud-delta-pill';
      }
    }

    const splits = data.sectorSplits ?? data.telemetry.sectorSplits;
    const activeSec = data.currentSectorIndex ?? data.telemetry.currentSectorIndex ?? 0;
    for (let i = 0; i < this.sectorBoxes.length; i++) {
      const box = this.sectorBoxes[i];
      const split = splits?.[i];
      const nextCls =
        split && split.status !== 'pending'
          ? `hud-sector-cell sector-${split.status}`
          : i === activeSec
            ? 'hud-sector-cell sector-active'
            : 'hud-sector-cell';
      const sKey = `secC${i}`;
      if (this.hudTextCache.get(sKey) !== nextCls) {
        this.hudTextCache.set(sKey, nextCls);
        box.className = nextCls;
      }
    }

    const penalty = data.penaltySeconds ?? 0;
    const flag=data.flagStatus;
    const localYellow=flag==='SECTOR_'+data.flagSector+'_YELLOW';
    const caution=flag==='FULL_YELLOW' ? `FCY · ${Math.round(convertSpeed(80))} ${speedUnitLabel(true)}` : flag==='RED' ? 'RED FLAG' :
      flag?.startsWith('SECTOR_') ? 'YELLOW · S'+flag.split('_')[1] : '';
    const title=caution || (data.blueFlag ? 'BLUE FLAG' : penalty ? 'TIME PENALTY' : 'DAMAGE');
    this.blueFlagEl.hidden=!(caution || data.blueFlag || penalty || data.damage);
    this.blueFlagEl.classList.toggle('caution',!!caution);
    this.blueFlagEl.classList.toggle('penalty',!data.blueFlag || !!caution);
    if (!this.blueFlagEl.hidden) {
      const detail=[caution ? flag==='RED' ? 'STOP' : flag==='FULL_YELLOW' || localYellow ? 'SLOW · NO PASSING' : 'CAUTION AHEAD' : data.blueFlag,
        penalty ? '+'+penalty+'s' : '',data.damage].filter(Boolean).join(' · ');
      if (this.blueFlagEl.firstElementChild!.textContent!==title) this.blueFlagEl.firstElementChild!.textContent=title;
      if (this.blueFlagEl.lastElementChild!.textContent!==detail) this.blueFlagEl.lastElementChild!.textContent=detail;
    }
    this.updateTimingTower(data.raceTiming ?? null, data.localPeerId, data.trackLengthM, nowMs);

    // Phase 3.3 + Stage 2: Throttle slow-changing env, tyre & fuel DOM updates to ~15 Hz
    const doSlow = nowMs - this.lastSlowHudUpdateMs >= 66;
    if (doSlow) {
      this.lastSlowHudUpdateMs = nowMs;
      const weatherStr = data.weatherLabel || 'CLEAR';
      const timeStr = data.timeOfDayLabel || '14:00';
      const wetPct = Math.round((data.telemetry.surfaceWetness ?? 0) * 100);
      const hydroTag = data.telemetry.isHydroplaning ? ' | HYDROPLANE' : '';
      const tempPart =
        typeof data.ambientTempC === 'number' && typeof data.trackTempC === 'number'
          ? ` · ${Math.round(convertTempC(data.ambientTempC))}°/${Math.round(convertTempC(data.trackTempC))}${tempUnitLabel()}`
          : '';
      const elevPart = typeof data.elevationM === 'number' ? ` · ${Math.round(convertElevationM(data.elevationM))}${elevationUnitLabel()}` : '';
      const envText =
        wetPct > 0
          ? `${weatherStr} (${wetPct}% WET)${tempPart}${elevPart} | ${timeStr}${hydroTag}`
          : `${weatherStr}${tempPart}${elevPart} | ${timeStr}`;
      this.setText('env', this.envSummaryEl, envText);
      const envCol = data.telemetry.isHydroplaning ? '#ef4444' : '#f4f4f5';
      if (this.hudTextCache.get('envCol') !== envCol) {
        this.hudTextCache.set('envCol', envCol);
        this.envSummaryEl.style.color = envCol;
      }

      // Dedicated Pit Lane & Service Status Indicator
      this.localInPits = !!data.pitState?.inPitLane;
      const pitLabel = data.pitState?.statusLabel ?? data.pitStatusLabel;
      if (pitLabel) {
        if (this.hudTextCache.get('pitVis') !== 'flex') {
          this.hudTextCache.set('pitVis', 'flex');
          this.pitRow.style.display = 'flex';
        }
        this.setText('pitLbl', this.pitStatusDisplay, pitLabel);
        const pitTone = pitLabel.includes('COMPLETE') || pitLabel.includes('GO GO GO')
          ? 'ok'
          : pitLabel.includes('SLOW DOWN')
            ? 'bad'
            : 'warn';
        if (this.hudTextCache.get('pitTone') !== pitTone) {
          this.hudTextCache.set('pitTone', pitTone);
          if (pitTone === 'ok') {
            this.pitStatusDisplay.style.background = 'rgba(34, 197, 94, 0.35)';
            this.pitStatusDisplay.style.borderColor = '#22c55e';
            this.pitStatusDisplay.style.color = '#86efac';
          } else if (pitTone === 'bad') {
            this.pitStatusDisplay.style.background = 'rgba(220, 38, 38, 0.40)';
            this.pitStatusDisplay.style.borderColor = '#ef4444';
            this.pitStatusDisplay.style.color = '#fecaca';
          } else {
            this.pitStatusDisplay.style.background = 'rgba(234, 179, 8, 0.25)';
            this.pitStatusDisplay.style.borderColor = '#eab308';
            this.pitStatusDisplay.style.color = '#fef08a';
          }
        }
      } else if (this.hudTextCache.get('pitVis') !== 'none') {
        this.hudTextCache.set('pitVis', 'none');
        this.pitRow.style.display = 'none';
      }

      // Stage 2: 4-corner Tyre Wear, Temp, Pressure, Compound, Fuel & Pit Limiter Panel
      this.updateTyreAndPitPanel(data.telemetry, data.pitState ?? null);
    }
    this.updateF1TelemetryStrip(data.telemetry);
  }

  private updateF1TelemetryStrip(telemetry: VehicleTelemetry): void {
    if (!this.f1StripEl) return;
    if (telemetry.ersBatterySoc === undefined) {
      this.f1StripEl.style.display = 'none';
      return;
    }
    this.f1StripEl.style.display = 'flex';

    const hasActiveAero = telemetry.activeAeroMode !== undefined;
    if (hasActiveAero) {
      const isStraight = telemetry.activeAeroMode === 'straightline';
      this.f1AeroBadgeEl.style.display = '';
      this.f1AeroBadgeEl.textContent = isStraight ? 'X-MODE [TAB]' : 'Z-MODE [TAB]';
      this.f1AeroBadgeEl.style.background = isStraight ? 'rgba(16, 185, 129, 0.25)' : 'rgba(30, 41, 59, 0.9)';
      this.f1AeroBadgeEl.style.color = isStraight ? '#6ee7b7' : '#94a3b8';
      this.f1AeroBadgeEl.style.borderColor = isStraight ? '#10b981' : 'rgba(148, 163, 184, 0.35)';
    } else {
      this.f1AeroBadgeEl.style.display = 'none';
    }

    const ersMode = telemetry.ersMode ?? 'balanced';
    const ersPrefix = hasActiveAero ? 'ERS' : 'MGU-K';
    this.f1ErsModeEl.textContent =
      ersMode === 'harvest'
        ? `${ersPrefix} HRV [1-3]`
        : ersMode === 'attack'
          ? `${ersPrefix} ATK [1-3]`
          : `${ersPrefix} BAL [1-3]`;
    this.f1ErsModeEl.style.color = ersMode === 'attack' ? '#facc15' : ersMode === 'harvest' ? '#4ade80' : '#38bdf8';

    const boostOn = Boolean(telemetry.ersBoostActive);
    this.f1BoostBadgeEl.textContent = hasActiveAero
      ? boostOn
        ? 'OVERTAKE ON'
        : 'OVERTAKE [ALT]'
      : boostOn
        ? 'PUSH ON'
        : 'PUSH [ALT]';
    this.f1BoostBadgeEl.style.background = boostOn ? 'rgba(236, 72, 153, 0.32)' : 'rgba(30, 41, 59, 0.9)';
    this.f1BoostBadgeEl.style.color = boostOn ? '#f9a8d4' : '#64748b';
    this.f1BoostBadgeEl.style.borderColor = boostOn ? '#ec4899' : 'rgba(100, 116, 139, 0.3)';

    const socPct = Math.round(Math.max(0, Math.min(1, telemetry.ersBatterySoc)) * 100);
    this.f1SocBarEl.style.width = `${socPct}%`;
    this.f1SocBarEl.style.background = socPct > 25 ? '#22c55e' : '#ef4444';
    this.f1SocValEl.textContent = `${socPct}%`;

    const deployKw = Math.round(telemetry.ersDeployKw ?? 0);
    const harvestKw = Math.round(telemetry.ersHarvestKw ?? 0);
    if (deployKw > 1) {
      this.f1PowerValEl.textContent = `+${deployKw} kW`;
      this.f1PowerValEl.style.color = boostOn ? '#f472b6' : '#38bdf8';
    } else if (harvestKw > 1) {
      this.f1PowerValEl.textContent = `-${harvestKw} kW`;
      this.f1PowerValEl.style.color = '#facc15';
    } else {
      this.f1PowerValEl.textContent = '0 kW';
      this.f1PowerValEl.style.color = '#64748b';
    }
  }

  public setSpaceControlHint(isF1: boolean): void {
    const flash = this.container.querySelector<HTMLElement>('#hud-flash-hint');
    if (flash) flash.style.display = isF1 ? 'none' : '';
    const el = this.container.querySelector('#hud-space-hint');
    if (el) {
      el.innerHTML = isF1 ? '<kbd>SPACE</kbd> Donuts' : '<kbd>SPACE</kbd> Handbrake';
    }
  }

  public togglePitMenu(force?: boolean): boolean {
    this.pitMenuOpen = force !== undefined ? force : !this.pitMenuOpen;
    if (this.pitMenuEl) {
      this.pitMenuEl.style.display = this.pitMenuOpen ? 'block' : 'none';
    }
    this.syncPitMenuDom();
    return this.pitMenuOpen;
  }

  public isPitMenuOpen(): boolean {
    return this.pitMenuOpen;
  }

  public setPitPlan(plan: PitStopPlan): void {
    this.currentPitPlan = { ...plan };
    this.syncPitMenuDom();
  }

  private formatCompoundTag(compound: TireCompound | undefined): string {
    switch (compound) {
      case 'slick_soft':
        return 'SOFT';
      case 'slick_hard':
        return 'HARD';
      case 'intermediate':
        return 'INTER';
      case 'wet':
        return 'WET';
      case 'slick_medium':
      default:
        return 'MED';
    }
  }

  private syncPitMenuDom(): void {
    if (!this.pitTiresBtn) return;
    this.pitTiresBtn.textContent = this.currentPitPlan.changeTires ? 'ON' : 'OFF';
    this.pitTiresBtn.classList.toggle('is-on', this.currentPitPlan.changeTires);
    this.pitCompoundBtn.textContent = this.formatCompoundTag(this.currentPitPlan.compound);
    const locked = this.currentPitPlan.series==='f1';
    this.container.querySelector<HTMLElement>('#hud-stop-title')!.textContent =
      (this.currentPitPlan.series ?? 'open').toUpperCase()+' · PIT STRATEGY';
    this.pitFuelValEl.textContent = locked ? 'NO REFUEL' : '+'+this.currentPitPlan.refuelLiters+' L';
    this.container.querySelectorAll<HTMLButtonElement>('#hud-mfd-fuel-dec,#hud-mfd-fuel-inc').forEach(btn=>{btn.disabled=locked;btn.hidden=locked});
    this.pitRepairBtn.textContent = this.currentPitPlan.repairAndCool ? 'ON' : 'OFF';
    this.pitRepairBtn.classList.toggle('is-on', this.currentPitPlan.repairAndCool);
    this.pitEstEl.textContent = `EST ${computeEstimatedServiceSec(this.currentPitPlan).toFixed(1)}s`;
  }

  private updateTyreAndPitPanel(
    telemetry: VehicleTelemetry,
    pitState: PitLaneState | null
  ): void {
    if (!this.tyreBoxes.length) return;
    const labels = ['FL', 'FR', 'RL', 'RR'];
    const healthArr = telemetry.tireHealthPercent ?? [100, 100, 100, 100];
    const tempArr = telemetry.tireTempsC ?? [80, 80, 80, 80];
    const psiArr = telemetry.tireHotPressurePsi ?? [26.5, 26.5, 26.5, 26.5];

    for (let i = 0; i < 4; i++) {
      const cell = this.tyreBoxes[i];
      if (!cell) continue;
      const health = Math.max(0, Math.min(100, Math.round(healthArr[i] ?? 100)));
      const tempC = Math.round(tempArr[i] ?? 80);
      const psi = Number(psiArr[i] ?? 26.5);

      cell.classList.remove('temp-cold', 'temp-opt', 'temp-hot');
      if (tempC < 65) cell.classList.add('temp-cold');
      else if (tempC > 105) cell.classList.add('temp-hot');
      else cell.classList.add('temp-opt');

      const posEl = this.tyrePosEls[i];
      const wearEl = this.tyreWearEls[i];
      const metaEl = this.tyreMetaEls[i];
      this.setText(`tPos${i}`, posEl, labels[i]);
      if (wearEl) {
        this.setText(`tWear${i}`, wearEl, `${health}%`);
        const wCol = health > 65 ? '#f8fafc' : health > 35 ? '#facc15' : '#ef4444';
        if (this.hudTextCache.get(`tCol${i}`) !== wCol) {
          this.hudTextCache.set(`tCol${i}`, wCol);
          wearEl.style.color = wCol;
        }
      }
      this.setText(`tMeta${i}`, metaEl, `${Math.round(convertTempC(tempC))}°`);
      cell.title = `${labels[i]} · ${formatTempC(tempC)} · ${formatHotPressurePsi(psi)}`;
    }

    const compTag = this.formatCompoundTag(telemetry.tireCompound);
    this.tyreCompoundBadge.textContent = compTag;
    this.tyreCompoundBadge.className = `hud-compound-pill compound-${compTag.toLowerCase()}`;
    const fuelL = telemetry.fuelLiters ?? 60;
    if (this.pitMenuOpen && pitState) {
      const rate=pitState.litresPerLap;
      const total=Math.min(110,fuelL+this.currentPitPlan.refuelLiters);
      this.pitMenuEl.querySelector<HTMLElement>('#hud-stall')!.textContent='BOX '+(pitState.boxNumber ?? '—');
      this.pitMenuEl.querySelector<HTMLElement>('#hud-burn')!.textContent=rate ? rate.toFixed(2)+' L/LAP' : 'AWAITING LAP';
      this.pitMenuEl.querySelector<HTMLElement>('#hud-range')!.textContent=rate ? (total/rate).toFixed(1)+' LAPS' : '—';
      const work=computeEstimatedServiceSec({...this.currentPitPlan,refuelLiters:total-fuelL});
      this.pitEstEl.textContent=pitState.pitStopActive ? pitState.pitStopRemainingSec.toFixed(1)+'s' : 'EST '+work.toFixed(1)+'s';
    }
    this.fuelReadoutEl.textContent = `${fuelL.toFixed(1)} L`;
    this.fuelReadoutEl.style.color = fuelL < 8 ? '#ef4444' : '#e2e8f0';

    const limOn = Boolean(pitState?.limiterActive ?? telemetry.pitLimiterActive);
    const limSpeed = pitState?.speedLimitKmh ?? 60;
    const isSpeeding = Boolean(pitState?.isSpeeding);
    this.limiterPillEl.classList.remove('is-active', 'is-speeding');
    if (isSpeeding) {
      this.limiterPillEl.classList.add('is-speeding');
      this.limiterPillEl.textContent = `SPEEDING >${limSpeed}`;
    } else if (limOn) {
      this.limiterPillEl.classList.add('is-active');
      this.limiterPillEl.textContent = `LIM ${limSpeed}`;
    } else {
      this.limiterPillEl.textContent = 'LIM';
    }

    const totalPen = pitState?.totalPenaltySec ?? 0;
    if (totalPen > 0) {
      this.penaltyPillEl.style.display = 'inline-block';
      this.penaltyPillEl.textContent = `+${totalPen}s PEN`;
    } else {
      this.penaltyPillEl.style.display = 'none';
    }

    if (pitState?.inGarageBay && pitState.garageBayNumber !== null && !this.garageBannerSuppressed) {
      this.garageBannerEl.style.display = 'flex';
      this.garageBannerTitleEl.textContent = `GARAGE BAY ${String(pitState.garageBayNumber).padStart(2, '0')} • DRIVE OUT TO BEGIN LAP`;
    } else {
      this.garageBannerEl.style.display = 'none';
    }
  }

  /**
   * Renders LMU-style car-local 2D proximity radar (fades in automatically when an
   * opponent or PB ghost approaches within 26 m, displaying amber <12 m / red <5.5 m proximity arcs).
   */
  public updateProximityRadar(
    playerPos: { x: number; z: number },
    playerYawRad: number,
    opponents: Array<{ x: number; z: number; yawRad?: number; color?: string }>
  ): void {
    if (!this.radarWrapEl || !this.radarCtx) return;

    const rangeM = 26.0;
    let closestDistM = Infinity;
    for (let i = 0; i < opponents.length; i++) {
      const d = Math.hypot(opponents[i].x - playerPos.x, opponents[i].z - playerPos.z);
      if (d < closestDistM) closestDistM = d;
    }

    if (closestDistM > rangeM) {
      this.radarWrapEl.classList.remove('is-visible');
      return;
    }
    this.radarWrapEl.classList.add('is-visible');

    const ctx = this.radarCtx;
    const cw = this.radarCanvas.width;
    const ch = this.radarCanvas.height;
    const cx = cw * 0.5;
    const cy = ch * 0.5;
    const pxPerM = 5.2; // ~15.5m radius inside 164px disc

    ctx.clearRect(0, 0, cw, ch);

    // Subtle dark cockpit disc & lane grid
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, cx - 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(9, 12, 18, 0.78)';
    ctx.fill();
    ctx.clip();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    for (const rM of [6, 12]) {
      ctx.beginPath();
      ctx.arc(cx, cy, rM * pxPerM, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx, 6);
    ctx.lineTo(cx, ch - 6);
    ctx.moveTo(6, cy);
    ctx.lineTo(cw - 6, cy);
    ctx.stroke();

    const sinY = Math.sin(playerYawRad);
    const cosY = Math.cos(playerYawRad);

    // Player car footprint (centered, pointing straight up)
    const carW = 2.0 * pxPerM;
    const carL = 4.6 * pxPerM;
    ctx.fillStyle = '#22c55e';
    ctx.strokeStyle = '#dcfce7';
    ctx.lineWidth = 1.2;
    ctx.fillRect(cx - carW * 0.5, cy - carL * 0.5, carW, carL);
    ctx.strokeRect(cx - carW * 0.5, cy - carL * 0.5, carW, carL);

    // Nearby opponents & proximity arcs
    for (const opp of opponents) {
      const dx = opp.x - playerPos.x;
      const dz = opp.z - playerPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > rangeM) continue;

      const relFwd = dx * sinY + dz * cosY;
      const relRight = dx * -cosY + dz * sinY;
      const sx = cx + relRight * pxPerM;
      const sy = cy - relFwd * pxPerM;

      const relYaw = (opp.yawRad ?? playerYawRad) - playerYawRad;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(-relYaw);
      ctx.fillStyle = opp.color || '#ef4444';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.fillRect(-carW * 0.5, -carL * 0.5, carW, carL);
      ctx.strokeRect(-carW * 0.5, -carL * 0.5, carW, carL);
      ctx.restore();

      if (dist < 12.0) {
        const bearing = Math.atan2(-relFwd, relRight);
        const arcColor = dist < 5.5 ? 'rgba(239, 68, 68, 0.92)' : 'rgba(250, 204, 21, 0.85)';
        ctx.strokeStyle = arcColor;
        ctx.lineWidth = dist < 5.5 ? 5 : 3.5;
        ctx.beginPath();
        ctx.arc(cx, cy, cx - 5, bearing - 0.55, bearing + 0.55);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private updateTimingTower(
    snapshot: RaceTimingSnapshot | null,
    localPeerId?: string,
    trackLengthM = 5000,
    nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
  ): void {
    if (!snapshot || snapshot.isFinal || snapshot.standings.length === 0) {
      this.timingTowerEl.style.display = 'none';
      if (this.relativeBoxEl) this.relativeBoxEl.style.display = 'none';
      this.lastTimingSnapshot = null;
      this.lastTimingHtml = '';
      this.lastRelativeHtml = '';
      return;
    }
    if (snapshot === this.lastTimingSnapshot) return;
    if (this.lastTimingSnapshot !== null && nowMs - this.lastTimingDomUpdateMs < 500) return;
    this.lastTimingDomUpdateMs = nowMs;
    this.lastTimingSnapshot = snapshot;
    this.timingTowerEl.style.display = 'block';
    this.updateRelativeBox(snapshot, localPeerId, trackLengthM);

    const leader = snapshot.standings[0];
    const currentLap = Math.min(
      snapshot.totalLaps,
      Math.max(1, leader.completedLaps + 1)
    );
    this.timingTowerModeEl.textContent = snapshot.mode === 'qualifying' ? 'QUALIFYING' : 'RACE';
    this.timingTowerLapEl.textContent = snapshot.mode === 'qualifying'
      ? 'SESSION'
      : `LAP ${currentLap}/${snapshot.totalLaps}`;
    const remaining = snapshot.qualifyingDurationMs === undefined ? undefined :
      snapshot.qualifyingDurationMs - (snapshot.sessionElapsedMs ?? 0);
    this.timingTowerClockEl.textContent = remaining !== undefined && remaining <= 0
      ? 'FLAG' : formatRaceTimeMs(remaining ?? snapshot.sessionElapsedMs ?? 0);
    this.timingTowerGapLabelEl.textContent = snapshot.mode === 'qualifying' ? 'GAP' : 'INT';

    const sectorCount = this.currentSectorDefinitions.length;
    const multi = snapshot.standings.some(row=>row.division);
    const classes = new Set(snapshot.standings.map(row=>row.division)).size;
    const compact = innerHeight<910;
    this.timingTowerEl.classList.toggle('compact',compact);
    const budget = Math.floor((innerHeight-305-(multi ? classes*20 : 0))/(compact?19:22));
    const groups = towerGroups(snapshot.standings,localPeerId,Math.min(20,Math.max(5,budget)));
    this.timingTowerEl.classList.toggle('is-multiclass',multi);
    if (multi) {
      this.timingTowerGapLabelEl.textContent = 'GAP';
      const local = snapshot.standings.find(row => row.peerId === localPeerId);
      if (local?.division) this.timingTowerModeEl.textContent = local.division + ' P' + local.classPosition;
    }
    const nextTimingHtml = groups.map(({division,all,visible})=>{
      const colour = classColor[division] ?? '#f3474a';
      const heading = division ? `<div class="tower-division" style="--division:${colour}"><strong>${escapeHtml(division)}</strong><span>${all.length} CARS</span></div>` : '';
      return heading+visible.map((entry) => {
      const standingsIndex = snapshot.standings.indexOf(entry);
      const isLocal = entry.peerId === localPeerId;
      const isLeader = entry===all[0];
      const deficit = lapsDown(all[0],entry);
      const gapMs = multi ? entry.classGapMs : snapshot.mode==='qualifying' ? entry.gapToLeaderMs : entry.intervalMs ?? entry.gapToLeaderMs;
      let gap = '—';
      if (entry.status === 'dnf') gap='DNF';
      else if (entry.status==='finished') gap='FIN';
      else if (entry.inPits || (isLocal && this.localInPits)) gap='PIT';
      else if (snapshot.mode==='qualifying' && entry.runPhase && entry.runPhase!=='PUSH' && entry.bestLapTimeMs===null) gap=entry.runPhase;
      else if (isLeader) gap=snapshot.mode==='qualifying'?'POLE':'LEADER';
      else if (snapshot.mode==='race' && deficit>=1) gap='+'+deficit+' LAP'+(deficit>1?'S':'');
      else if (gapMs!=null) gap='+'+(gapMs/1000).toFixed(3);

      let lastLapClass = '';
      if (
        entry.lastLapTimeMs !== null &&
        snapshot.overallFastestLapMs !== null &&
        Math.abs(entry.lastLapTimeMs - snapshot.overallFastestLapMs) < 0.5
      ) {
        lastLapClass = 'is-fastest';
      } else if (
        entry.lastLapTimeMs !== null &&
        entry.bestLapTimeMs !== null &&
        Math.abs(entry.lastLapTimeMs - entry.bestLapTimeMs) < 0.5
      ) {
        lastLapClass = 'is-personal-best';
      }

      const currentSector = entry.currentSectorIndex;
      const sectorDots = sectorCount > 0 &&
        entry.status === 'racing' &&
        currentSector !== null &&
        currentSector !== undefined
        ? `<span class="timing-sector-dots" aria-label="Sector ${currentSector + 1} of ${sectorCount}">${Array.from({ length: sectorCount }, (_, sectorIndex) => {
            const stateClass = sectorIndex < currentSector
              ? 'is-complete'
              : sectorIndex === currentSector
              ? 'is-current'
              : '';
            return `<i class="${stateClass}"></i>`;
          }).join('')}</span>`
        : '';

      const inPit = gap === 'PIT';
      const noTimedLapYet = entry.completedLaps === 0 && !entry.lastLapTimeMs;
      const status = entry.status === 'dnf'
        ? 'DNF'
        : entry.status === 'finished'
        ? 'FIN'
        : entry.penaltySeconds ? '+'+Number(entry.penaltySeconds)+'s'
        : entry.damageCode ? 'DMG'
        : !entry.isConnected
        ? 'OFF'
        : !inPit && !entry.isLapValid && !(snapshot.mode === 'qualifying' && noTimedLapYet)
        ? 'INV'
        : '';
      const statusClass = entry.status === 'dnf'
        ? 'is-dnf'
        : entry.status === 'finished'
        ? 'is-finished'
        : !entry.isConnected
        ? 'is-offline'
        : 'is-invalid';

      return `
        <div style="--division:${colour}" class="hud-timing-row ${isLocal ? 'timing-row-local' : ''} ${isLeader ? 'timing-row-leader' : ''} ${entry.status === 'dnf' ? 'timing-row-dnf' : ''}">
          <span class="timing-pos">${entry.classPosition ?? entry.finishPosition ?? standingsIndex + 1}</span>
          <span class="timing-driver">
            <span class="timing-driver-line">
              <span class="timing-car-number">#${escapeHtml(entry.carNumber)}</span>
              <b>${escapeHtml(entry.driverTag.slice(0,10))}</b>
              ${isLocal ? '<em>YOU</em>' : ''}
            </span>
            <span class="timing-driver-meta">
              ${sectorDots}
              ${status ? `<small class="timing-status-chip ${statusClass}">${status}</small>` : ''}
            </span>
          </span>
          <span class="timing-gap ${isLeader ? 'is-leader' : ''}">${gap}</span>
          <span class="timing-last ${lastLapClass}">${formatRaceTimeMs(entry.lastLapTimeMs)}</span>
        </div>
      `;
    }).join('');
    }).join('');
    if (nextTimingHtml !== this.lastTimingHtml) {
      this.lastTimingHtml = nextTimingHtml;
      this.timingTowerRowsEl.innerHTML = nextTimingHtml;
    }

    const fastest = snapshot.standings.find((entry) => entry.peerId === snapshot.overallFastestLapPeerId);
    this.timingTowerFastestEl.classList.toggle('is-empty', snapshot.overallFastestLapMs === null);
    this.timingTowerFastestTimeEl.textContent = formatRaceTimeMs(snapshot.overallFastestLapMs);
    this.timingTowerFastestDriverEl.textContent = fastest
      ? `#${fastest.carNumber} ${getDriverCode(fastest.driverTag)}`
      : '--';
  }

  private updateRelativeBox(
    snapshot: RaceTimingSnapshot,
    localPeerId?: string,
    trackLengthM = 5000
  ): void {
    if (!this.relativeBoxEl || !this.relativeRowsEl) return;
    const rows = buildRelativeStandings(snapshot, localPeerId, trackLengthM);
    if (rows.length <= 1) {
      this.relativeBoxEl.style.display = 'none';
      return;
    }
    this.relativeBoxEl.style.display = 'block';
    const nextRelHtml = rows
      .map((row) => {
        const relClass =
          row.relation === 'self'
            ? 'rel-self'
            : row.relation === 'ahead_lap'
            ? 'rel-lapping'
            : row.relation === 'behind_lap'
            ? 'rel-lapped'
            : 'rel-same';
        const gapStr =
          row.relation === 'self'
            ? '0.0s'
            : `${row.signedGapSec > 0 ? '+' : ''}${row.signedGapSec.toFixed(1)}s`;
        return `
          <div class="hud-relative-row ${relClass}">
            <span class="rel-pos">P${row.position}</span>
            <span class="rel-num">#${escapeHtml(row.carNumber)}</span>
            <span class="rel-tag">${getDriverCode(row.driverTag)}</span>
            <span class="rel-gap">${gapStr}</span>
          </div>
        `;
      })
      .join('');
    if (nextRelHtml !== this.lastRelativeHtml) {
      this.lastRelativeHtml = nextRelHtml;
      this.relativeRowsEl.innerHTML = nextRelHtml;
    }
  }

  public togglePerfOverlay(): boolean {
    this.isPerfOverlayVisible = !this.isPerfOverlayVisible;
    if (this.perfOverlayEl) {
      this.perfOverlayEl.style.display = this.isPerfOverlayVisible ? 'block' : 'none';
    }
    return this.isPerfOverlayVisible;
  }

  public isPerfOverlayEnabled(): boolean {
    return this.isPerfOverlayVisible;
  }

  public updatePerfStats(stats: {
    fps: number;
    frameMs: number;
    passes?: string;
    drawCalls: number;
    triangles: number;
    dpr: number;
    preset: string;
    sceneName: string;
    netSummary?: string;
  }): void {
    if (!this.isPerfOverlayVisible || !this.perfStatsTextEl) return;
    const netPart = stats.netSummary ? ` | NET: ${stats.netSummary}` : '';
    this.perfStatsTextEl.style.whiteSpace="pre-line";
    this.perfStatsTextEl.textContent =
      `FPS: ${Math.round(stats.fps)} (peak ${stats.frameMs.toFixed(1)}ms) | CALLS: ${stats.drawCalls} | TRIS: ${(stats.triangles / 1000).toFixed(0)}k | DPR: ${stats.dpr.toFixed(2)} | ${stats.preset.toUpperCase()} | ${stats.sceneName}${netPart}\n${stats.passes ?? ""}`;
  }

  public setPaintName(name: string): void {
    if (this.paintButton) {
      this.paintButton.textContent = `LIVERY: ${name.toUpperCase()} [P]`;
    }
  }
}
