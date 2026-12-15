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
  opponentCars?: Array<{ x: number; z: number; color: string; number: string }>;
  sectorSplits?: SectorSplit[];
  currentSectorIndex?: number;
  liveDeltaMs?: number | null;
  weatherLabel?: string;
  timeOfDayLabel?: string;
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

  // Phase 4 Race Start & Smart Recovery Notification Elements
  private startOverlayEl!: HTMLElement;
  private startPodsRowEl!: HTMLElement;
  private startBannerEl!: HTMLElement;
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
  private pitEstEl!: HTMLElement;
  private garageBannerEl!: HTMLElement;
  private garageBannerTitleEl!: HTMLElement;
  private currentPitPlan: PitStopPlan = {
    changeTires: true,
    compound: 'slick_medium',
    refuelLiters: 40,
    repairAndCool: true,
  };

  // Live multiplayer timing tower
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
  private minimapTag!: HTMLElement;
  private minimapTitleText!: HTMLElement;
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
  private chatButtonEl!: HTMLButtonElement;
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
  }

  public setDriverManager(dm: DriverManager): void {
    this.driverManager = dm;
  }

  public setChatAvailable(available: boolean): void {
    this.chatButtonEl.hidden = !available;
    this.chatButtonEl.disabled = !available;
  }

  private buildDOM(): void {
    this.container.innerHTML = `
      <div class="hud-overlay">
        <!-- Top Left Cluster: System Diagnostics, Distance & Performance -->
        <div class="hud-panel hud-top-left">
          <div class="hud-badge-row">
            <span class="hud-tag" id="hud-cam-mode">CAM: COCKPIT</span>
            <span class="hud-tag" id="hud-drive-mode">AUTO</span>
            <button class="hud-tag hud-tag-action" id="hud-settings-btn" type="button" title="Universal Settings [ESC]">SETTINGS [ESC]</button>
            <button class="hud-tag hud-tag-action" id="hud-chat-btn" type="button" title="Session Chat [Enter]" hidden>CHAT</button>
          </div>
          <div class="hud-meta-row">
            <span class="meta-label">FPS:</span>
            <span class="meta-val" id="hud-fps">--</span>
            <span class="meta-label">RTT:</span>
            <span class="meta-val" id="hud-rtt">-- ms</span>
          </div>
          <div class="hud-meta-row">
            <span class="meta-label" id="hud-dist-label">TRACK DIST:</span>
            <span class="meta-val" id="hud-distance">0 m</span>
          </div>
          <div class="hud-meta-row" id="hud-landmark-row">
            <span class="meta-label">NEAR:</span>
            <span class="meta-val" id="hud-landmark" style="color: #c084fc;">--</span>
          </div>
          <div class="hud-meta-row" id="hud-lap-row">
            <span class="meta-label">LAP:</span>
            <span class="meta-val" id="hud-lap-time" style="color: #4ade80;">--:--.--</span>
            <span id="hud-live-delta" class="hud-delta-pill">--.--s</span>
            <span id="hud-lap-status" style="font-size: 10px; font-weight: 700; padding: 1px 4px; border-radius: 2px;"></span>
          </div>
          <div class="hud-meta-row" id="hud-best-row">
            <span class="meta-label">BEST:</span>
            <span class="meta-val" id="hud-best-time" style="color: #facc15;">--:--.--</span>
            <span class="meta-label" style="margin-left: 6px;">LAST:</span>
            <span class="meta-val" id="hud-last-time">--:--.--</span>
          </div>
          <!-- Circuit-specific sector timing strip -->
          <div class="hud-sector-strip" id="hud-sector-strip"></div>
          <div class="hud-meta-row" id="hud-sprint-row" style="display: none;">
            <span class="meta-label">0-100 KM/H:</span>
            <span class="meta-val" id="hud-sprint">--</span>
            <span class="meta-label">0-200:</span>
            <span class="meta-val" id="hud-sprint-200">--</span>
          </div>
          <!-- Pit Lane & Service Indicator -->
          <div class="hud-meta-row" id="hud-pit-row" style="display: none; margin-top: 4px;">
            <span id="hud-pit-status" style="font-size: 11px; font-weight: 800; padding: 2px 8px; border-radius: 4px; background: rgba(234, 179, 8, 0.25); border: 1px solid #eab308; color: #fef08a; letter-spacing: 0.5px;">PIT LANE</span>
          </div>
        </div>

        <!-- Top Right Cluster: Cockpit Telemetry with 1:1 Physical Speed -->
        <div class="hud-panel hud-top-right">
          <div class="hud-speed-gear">
            <div class="hud-speed-box">
              <span class="hud-speed-num" id="hud-speed">0</span>
              <div style="display: flex; flex-direction: column; align-items: flex-start;">
                <span class="hud-speed-unit">KM/H</span>
                <span id="hud-speed-ms" style="font-size: 11px; font-family: monospace; color: #94a3b8; font-weight: 600;">0.0 m/s</span>
              </div>
            </div>
            <div class="hud-gear-box" id="hud-gear">N</div>
          </div>
          <div class="hud-rpm-wrapper">
            <div class="hud-rpm-bar" id="hud-rpm"></div>
          </div>
          <div class="hud-consumables-grid">
            <div class="hud-consumable-row">
              <span class="meta-label">ENV:</span>
              <span class="meta-val" id="hud-env-summary">CLEAR • 14:00</span>
            </div>
          </div>
          <div id="hud-f1-strip" style="display: none; margin-top: 8px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.12); flex-direction: column; gap: 5px; font-family: monospace;">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 10px; font-weight: 800;">
              <span id="hud-f1-aero" style="padding: 2px 6px; border-radius: 3px; background: rgba(30,41,59,0.9); color: #94a3b8; border: 1px solid rgba(148,163,184,0.35);">Z-MODE [TAB]</span>
              <span id="hud-f1-ers-mode" style="padding: 2px 6px; border-radius: 3px; background: rgba(30,41,59,0.9); color: #38bdf8; border: 1px solid rgba(56,189,248,0.35);">ERS BAL [1-3]</span>
              <span id="hud-f1-boost" style="padding: 2px 6px; border-radius: 3px; background: rgba(30,41,59,0.9); color: #64748b; border: 1px solid rgba(100,116,139,0.3);">OVERTAKE [ALT]</span>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
              <div style="flex: 1; height: 7px; background: rgba(15,23,42,0.95); border-radius: 4px; overflow: hidden; border: 1px solid rgba(255,255,255,0.12);">
                <div id="hud-f1-soc-bar" style="width: 100%; height: 100%; background: #22c55e; transition: width 80ms linear;"></div>
              </div>
              <span id="hud-f1-soc-val" style="font-size: 11px; font-weight: 800; color: #f8fafc; min-width: 36px; text-align: right;">100%</span>
              <span id="hud-f1-power-val" style="font-size: 11px; font-weight: 800; color: #38bdf8; min-width: 56px; text-align: right;">0 kW</span>
            </div>
          </div>
        </div>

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

        <!-- Bottom Left (above minimap): ACC-Style Live Relative Gap Box -->
        <div class="hud-relative-box" id="hud-relative-box" style="display: none;">
          <div class="hud-relative-header">
            <span>RELATIVE</span>
            <span>GAP</span>
          </div>
          <div class="hud-relative-rows" id="hud-relative-rows"></div>
        </div>

        <!-- Bottom Left: Live Circuit Radar Minimap -->
        <div class="hud-minimap-panel" id="hud-minimap-panel" title="Click or press [N] to toggle GPS North-Locked / Static Overview" style="cursor: pointer;">
          <div class="minimap-header">
            <div class="minimap-title-wrap">
              <span class="minimap-kicker">NAVIGATION</span>
              <span id="minimap-title-text">GPS RADAR</span>
            </div>
            <button class="minimap-tag" id="minimap-track-tag" type="button">GPS: NORTH LOCKED</button>
          </div>
          <canvas id="hud-minimap-canvas" width="240" height="150"></canvas>
        </div>

        <!-- Bottom Right: Motorsport 4-Corner Tyre, Fuel & Pit Limiter Telemetry Card -->
        <div class="hud-tyre-panel" id="hud-tyre-panel">
          <div class="hud-tyre-header">
            <span class="hud-tyre-title">TYRES &amp; FUEL</span>
            <span class="hud-compound-pill" id="hud-compound-pill">MED</span>
            <span class="hud-fuel-pill" id="hud-fuel-readout">60.0 L</span>
          </div>
          <div class="hud-tyre-grid">
            <div class="hud-tyre-cell" id="hud-tyre-0">
              <span class="tyre-pos">FL</span>
              <strong class="tyre-wear">100%</strong>
              <span class="tyre-meta">80°C • 26.5</span>
            </div>
            <div class="hud-tyre-cell" id="hud-tyre-1">
              <span class="tyre-pos">FR</span>
              <strong class="tyre-wear">100%</strong>
              <span class="tyre-meta">80°C • 26.5</span>
            </div>
            <div class="hud-tyre-cell" id="hud-tyre-2">
              <span class="tyre-pos">RL</span>
              <strong class="tyre-wear">100%</strong>
              <span class="tyre-meta">80°C • 26.5</span>
            </div>
            <div class="hud-tyre-cell" id="hud-tyre-3">
              <span class="tyre-pos">RR</span>
              <strong class="tyre-wear">100%</strong>
              <span class="tyre-meta">80°C • 26.5</span>
            </div>
          </div>
          <div class="hud-pit-badges">
            <button type="button" class="hud-limiter-pill" id="hud-limiter-pill" title="Toggle pit speed limiter [L]">LIM OFF</button>
            <span class="hud-penalty-pill" id="hud-penalty-pill" style="display: none;">+0s</span>
          </div>
        </div>

        <!-- Bottom Right Dock: Interactive Pitstop Strategy MFD ([F] Toggle) -->
        <div class="hud-pit-menu" id="hud-pit-menu" style="display: none;">
          <div class="hud-pit-menu-hdr">
            <span>PIT STRATEGY MFD</span>
            <span id="hud-pit-est">EST 4.5s</span>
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
            <span>REFUEL LOAD</span>
            <div class="hud-mfd-step">
              <button type="button" class="hud-mfd-btn" id="hud-mfd-fuel-dec">-10L</button>
              <span id="hud-mfd-fuel-val">40 L</span>
              <button type="button" class="hud-mfd-btn" id="hud-mfd-fuel-inc">+10L</button>
            </div>
          </div>
          <div class="hud-pit-menu-row">
            <span>REPAIR / COOL</span>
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

        <!-- Center Bottom: Grouped Keyboard Controls -->
        <div class="hud-footer-hints" aria-label="Driving controls">
          <div class="hud-control-group">
            <span class="hud-control-group-title">DRIVE</span>
            <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Drive</span>
            <span id="hud-space-hint"><kbd>SPACE</kbd> Handbrake</span>
            <span><kbd>RMB</kbd> Free look</span>
            <span><kbd>X</kbd> Center</span>
          </div>
          <div class="hud-control-group hud-control-group-manual">
            <span class="hud-control-group-title">MANUAL</span>
            <span id="hud-transmission-hint">[F2] Enable manual</span>
          </div>
          <div class="hud-control-group hud-control-group-system">
            <span class="hud-control-group-title">SYSTEM</span>
            <span><kbd>L</kbd> Limiter</span>
            <span><kbd>F</kbd> Pit MFD</span>
            <span><kbd>N</kbd> Map</span>
            <span><kbd>ESC</kbd> Settings</span>
            <span><kbd>C</kbd> Camera</span>
            <span><kbd>F4</kbd> Perf</span>
          </div>
        </div>

        <!-- Phase 5D: F4 Live Performance Telemetry Overlay (hidden by default) -->
        <div
          id="hud-perf-overlay"
          style="display: none; position: fixed; top: 14px; left: 50%; transform: translateX(-50%); background: rgba(10, 14, 22, 0.82); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 6px; padding: 6px 12px; font-family: monospace; font-size: 11px; color: #e2e8f0; z-index: 40; pointer-events: none; white-space: nowrap; backdrop-filter: blur(8px);"
        >
          <span id="hud-perf-stats">FPS: -- | CALLS: -- | TRIS: -- | DPR: --</span>
        </div>

        <!-- Phase 4 Race Start Gantry Overlay (Top Center) -->
        <div class="hud-race-start-overlay" id="hud-race-start-overlay" style="display: none;">
          <div class="hud-lights-pod-row" id="hud-lights-pod-row"></div>
          <div class="hud-start-banner" id="hud-start-banner">GRID FORMED</div>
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
    this.minimapCanvas = this.container.querySelector('#hud-minimap-canvas') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.minimapTag = this.container.querySelector('#minimap-track-tag')!;
    this.minimapTitleText = this.container.querySelector('#minimap-title-text')!;

    // Phase 4 Elements
    this.startOverlayEl = this.container.querySelector('#hud-race-start-overlay')!;
    this.startPodsRowEl = this.container.querySelector('#hud-lights-pod-row')!;
    this.startBannerEl = this.container.querySelector('#hud-start-banner')!;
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
    this.container.querySelector('#hud-mfd-fuel-dec')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = Math.max(0, this.currentPitPlan.refuelLiters - 10);
      this.currentPitPlan.refuelLiters = next;
      this.syncPitMenuDom();
      this.onPitPlanChange?.({ refuelLiters: next });
    });
    this.container.querySelector('#hud-mfd-fuel-inc')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = Math.min(110, this.currentPitPlan.refuelLiters + 10);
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
    this.syncVisibility();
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

    if (!state.visible) {
      this.startOverlayEl.style.display = 'none';
      return;
    }

    this.startOverlayEl.style.display = 'flex';
    const totalPods = state.format === 'standing_f1_5lights' ? 5 : 3;

    // Render lights pods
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
    this.startPodsRowEl.innerHTML = podsHtml;

    this.startBannerEl.textContent = state.bannerText;
    if (state.jumpStartInfraction) {
      this.startBannerEl.classList.add('banner-penalty');
    } else {
      this.startBannerEl.classList.remove('banner-penalty');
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
                <span class="metric-item-val">${track.length}</span>
              </div>
              <div class="metric-item">
                <span class="metric-item-label">Configuration</span>
                <span class="metric-item-val">${track.corners}</span>
              </div>
              <div class="metric-item">
                <span class="metric-item-label">Profile</span>
                <span class="metric-item-val">${track.elevation}</span>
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
    if (this.minimapTag) {
      if (this.minimapMode === 'gps_heading') {
        this.minimapTag.textContent = 'GPS: NORTH LOCKED';
        this.minimapTag.classList.remove('is-static');
      } else {
        const trackTitle = this.currentTrackId.toUpperCase().replace('_', ' ');
        this.minimapTag.textContent = `${trackTitle} [STATIC]`;
        this.minimapTag.classList.add('is-static');
      }
    }
    if (this.minimapTitleText) {
      this.minimapTitleText.textContent = this.minimapMode === 'gps_heading' ? 'GPS RADAR' : 'CIRCUIT OVERVIEW';
    }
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

    if (flagStatus === 'FULL_YELLOW') {
      flagText = 'FCY / VSC';
      flagBg = isFlashing ? 'rgba(234, 179, 8, 0.34)' : 'rgba(161, 98, 7, 0.2)';
      flagBorder = '#eab308';
      flagColor = '#fef08a';
    } else if (flagStatus === 'RED') {
      flagText = 'RED FLAG';
      flagBg = isFlashing ? 'rgba(239, 68, 68, 0.4)' : 'rgba(153, 27, 27, 0.2)';
      flagBorder = '#ef4444';
      flagColor = '#fca5a5';
    } else if (flagStatus.startsWith('SECTOR_')) {
      const secNum = flagStatus.includes('1') ? 'S1' : flagStatus.includes('2') ? 'S2' : 'S3';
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

  public update(data: HudData): void {
    const speedKmh = Math.abs(Math.round(data.telemetry.speedKmh));
    const speedMs = (Math.abs(data.telemetry.speedKmh) / 3.6).toFixed(1);

    this.speedDigits.innerText = speedKmh.toString();
    this.speedMsDigits.innerText = `${speedMs} m/s`;

    let gearText = 'N';
    if (data.telemetry.gear === -1) gearText = 'R';
    else if (data.telemetry.gear > 0) gearText = data.telemetry.gear.toString();
    this.gearNumeral.innerText = gearText;

    const rpmPercent = Math.min(100, Math.max(0, data.telemetry.rpmRatio * 100));
    this.rpmBar.style.width = `${rpmPercent}%`;

    this.rpmBar.classList.remove('rpm-normal', 'rpm-warn', 'rpm-shift-flash');
    if (data.telemetry.isShiftLightActive) {
      this.rpmBar.classList.add('rpm-shift-flash');
    } else if (rpmPercent > 85) {
      this.rpmBar.classList.add('rpm-warn');
    } else {
      this.rpmBar.classList.add('rpm-normal');
    }

    this.fpsDisplay.innerText = Math.round(data.fps).toString();
    this.rttDisplay.innerText = data.netSummary ? data.netSummary : '-- ms';

    this.camModeDisplay.innerText = `CAM: ${data.cameraMode.toUpperCase()}`;

    const isManual = data.telemetry.isManual ?? false;
    const clutchPressed = (data.telemetry.clutchInput ?? 0) > 0.5;
    this.driveModeDisplay.innerText = isManual ? (clutchPressed ? 'MANUAL • CLUTCH' : 'MANUAL') : 'AUTO';
    this.driveModeDisplay.style.color = isManual ? '#f87171' : '#a1a1aa';
    this.driveModeDisplay.style.borderColor = isManual ? 'rgba(248, 113, 113, 0.55)' : 'rgba(255, 255, 255, 0.12)';
    this.gearNumeral.style.color = isManual ? '#f87171' : '#eab308';
    this.transmissionHint.innerText = isManual
      ? 'Q/E SHIFT • SHIFT CLUTCH • Z N • R REVERSE @ STOP'
      : '[F2] Enable manual';

    const dist = data.telemetry.distanceM ?? 0;
    if (dist >= 1000) {
      this.distanceDisplay.innerText = `${(dist / 1000).toFixed(2)} km`;
    } else {
      this.distanceDisplay.innerText = `${Math.round(dist)} m`;
    }

    if (this.currentTrackId !== 'proving_ground') {
      this.distLabel.innerText = 'LAP DIST:';
      this.landmarkRow.style.display = 'flex';
      this.landmarkDisplay.innerText = data.landmarkName || '--';
      this.lapRow.style.display = 'flex';
      this.lapTimeDisplay.innerText = formatLapTime(data.lapTimeMs);
      this.bestRow.style.display = 'flex';
      this.bestTimeDisplay.innerText = formatLapTime(data.bestLapTimeMs);
      this.lastTimeDisplay.innerText = formatLapTime(data.lastLapTimeMs);
      this.sprintRow.style.display = 'none';

      if (data.isLapValid === false) {
        this.lapStatusBadge.innerText = 'INVALID';
        this.lapStatusBadge.style.background = '#ef4444';
        this.lapStatusBadge.style.color = '#fff';
      } else {
        this.lapStatusBadge.innerText = 'VALID';
        this.lapStatusBadge.style.background = '#22c55e';
        this.lapStatusBadge.style.color = '#fff';
      }
    } else {
      this.distLabel.innerText = 'RUNWAY DIST:';
      this.landmarkRow.style.display = 'none';
      this.lapRow.style.display = 'none';
      this.bestRow.style.display = 'none';
      this.sprintRow.style.display = 'flex';

      if (data.telemetry.sprint0to100Time !== null && data.telemetry.sprint0to100Time !== undefined) {
        this.sprintTimeDisplay.innerText = `${data.telemetry.sprint0to100Time.toFixed(2)}s`;
      } else {
        this.sprintTimeDisplay.innerText = '--';
      }

      if (data.telemetry.sprint0to200Time !== null && data.telemetry.sprint0to200Time !== undefined) {
        this.sprint200TimeDisplay.innerText = `${data.telemetry.sprint0to200Time.toFixed(2)}s`;
      } else {
        this.sprint200TimeDisplay.innerText = '--';
      }
    }

    if (this.maxSpeedDisplay) {
      const maxSpeed = Math.round(data.telemetry.maxSpeedKmh ?? 0);
      this.maxSpeedDisplay.innerText = `${maxSpeed} km/h`;
    }

    // Live delta and circuit-specific sector timing breakdown
    const deltaMs = data.liveDeltaMs ?? data.telemetry.liveDeltaMs ?? null;
    if (deltaMs !== null && !isNaN(deltaMs)) {
      const sec = deltaMs / 1000.0;
      this.liveDeltaBadge.innerText = `${sec > 0 ? '+' : ''}${sec.toFixed(2)}s`;
      this.liveDeltaBadge.className =
        sec <= 0 ? 'hud-delta-pill delta-faster' : 'hud-delta-pill delta-slower';
    } else {
      this.liveDeltaBadge.innerText = '--.--s';
      this.liveDeltaBadge.className = 'hud-delta-pill';
    }

    const splits = data.sectorSplits ?? data.telemetry.sectorSplits;
    const activeSec = data.currentSectorIndex ?? data.telemetry.currentSectorIndex ?? 0;
    for (let i = 0; i < this.sectorBoxes.length; i++) {
      const box = this.sectorBoxes[i];
      const split = splits?.[i];
      box.className = 'hud-sector-cell';
      if (split && split.status !== 'pending') {
        box.classList.add(`sector-${split.status}`);
      } else if (i === activeSec) {
        box.classList.add('sector-active');
      }
    }

    this.updateTimingTower(data.raceTiming ?? null, data.localPeerId, data.trackLengthM);

    // Phase 3.3: Environment & Weather Summary
    const weatherStr = data.weatherLabel || 'CLEAR';
    const timeStr = data.timeOfDayLabel || '14:00';
    const wetPct = Math.round((data.telemetry.surfaceWetness ?? 0) * 100);
    const hydroTag = data.telemetry.isHydroplaning ? ' | HYDROPLANE' : '';
    this.envSummaryEl.innerText =
      wetPct > 0
        ? `${weatherStr} (${wetPct}% WET) | ${timeStr}${hydroTag}`
        : `${weatherStr} | ${timeStr}`;
    this.envSummaryEl.style.color = data.telemetry.isHydroplaning ? '#ef4444' : '#f4f4f5';

    // Dedicated Pit Lane & Service Status Indicator
    const pitLabel = data.pitState?.statusLabel ?? data.pitStatusLabel;
    if (pitLabel) {
      this.pitRow.style.display = 'flex';
      this.pitStatusDisplay.innerText = pitLabel;
      if (pitLabel.includes('COMPLETE') || pitLabel.includes('GO GO GO')) {
        this.pitStatusDisplay.style.background = 'rgba(34, 197, 94, 0.35)';
        this.pitStatusDisplay.style.borderColor = '#22c55e';
        this.pitStatusDisplay.style.color = '#86efac';
      } else if (pitLabel.includes('SLOW DOWN')) {
        this.pitStatusDisplay.style.background = 'rgba(220, 38, 38, 0.40)';
        this.pitStatusDisplay.style.borderColor = '#ef4444';
        this.pitStatusDisplay.style.color = '#fecaca';
      } else {
        this.pitStatusDisplay.style.background = 'rgba(234, 179, 8, 0.25)';
        this.pitStatusDisplay.style.borderColor = '#eab308';
        this.pitStatusDisplay.style.color = '#fef08a';
      }
    } else {
      this.pitRow.style.display = 'none';
    }

    // Stage 2: 4-corner Tyre Wear, Temp, Pressure, Compound, Fuel & Pit Limiter Panel
    this.updateTyreAndPitPanel(data.telemetry, data.pitState ?? null);
    this.updateF1TelemetryStrip(data.telemetry);
  }

  private updateF1TelemetryStrip(telemetry: VehicleTelemetry): void {
    if (!this.f1StripEl) return;
    if (telemetry.ersBatterySoc === undefined) {
      this.f1StripEl.style.display = 'none';
      return;
    }
    this.f1StripEl.style.display = 'flex';

    const isStraight = telemetry.activeAeroMode === 'straightline';
    this.f1AeroBadgeEl.textContent = isStraight ? 'X-MODE [TAB]' : 'Z-MODE [TAB]';
    this.f1AeroBadgeEl.style.background = isStraight ? 'rgba(16, 185, 129, 0.25)' : 'rgba(30, 41, 59, 0.9)';
    this.f1AeroBadgeEl.style.color = isStraight ? '#6ee7b7' : '#94a3b8';
    this.f1AeroBadgeEl.style.borderColor = isStraight ? '#10b981' : 'rgba(148, 163, 184, 0.35)';

    const ersMode = telemetry.ersMode ?? 'balanced';
    this.f1ErsModeEl.textContent =
      ersMode === 'harvest' ? 'ERS HRV [1-3]' : ersMode === 'attack' ? 'ERS ATK [1-3]' : 'ERS BAL [1-3]';
    this.f1ErsModeEl.style.color = ersMode === 'attack' ? '#facc15' : ersMode === 'harvest' ? '#4ade80' : '#38bdf8';

    const boostOn = Boolean(telemetry.ersBoostActive);
    this.f1BoostBadgeEl.textContent = boostOn ? 'OVERTAKE ON' : 'OVERTAKE [ALT]';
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
    this.pitFuelValEl.textContent = `${this.currentPitPlan.refuelLiters} L`;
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
      const psi = Number(psiArr[i] ?? 26.5).toFixed(1);

      cell.classList.remove('temp-cold', 'temp-opt', 'temp-hot');
      if (tempC < 65) cell.classList.add('temp-cold');
      else if (tempC > 105) cell.classList.add('temp-hot');
      else cell.classList.add('temp-opt');

      const wearEl = cell.querySelector('.tyre-wear') as HTMLElement | null;
      const metaEl = cell.querySelector('.tyre-meta') as HTMLElement | null;
      const posEl = cell.querySelector('.tyre-pos') as HTMLElement | null;
      if (posEl) posEl.textContent = labels[i];
      if (wearEl) {
        wearEl.textContent = `${health}%`;
        wearEl.style.color = health > 65 ? '#f8fafc' : health > 35 ? '#facc15' : '#ef4444';
      }
      if (metaEl) metaEl.textContent = `${tempC}°C • ${psi}`;
    }

    const compTag = this.formatCompoundTag(telemetry.tireCompound);
    this.tyreCompoundBadge.textContent = compTag;
    this.tyreCompoundBadge.className = `hud-compound-pill compound-${compTag.toLowerCase()}`;
    const fuelL = telemetry.fuelLiters ?? 60;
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
      this.limiterPillEl.textContent = `PIT LIM ${limSpeed}`;
    } else {
      this.limiterPillEl.textContent = 'LIM [L] OFF';
    }

    const totalPen = pitState?.totalPenaltySec ?? 0;
    if (totalPen > 0) {
      this.penaltyPillEl.style.display = 'inline-block';
      this.penaltyPillEl.textContent = `+${totalPen}s PEN`;
    } else {
      this.penaltyPillEl.style.display = 'none';
    }

    if (pitState?.inGarageBay && pitState.garageBayNumber !== null) {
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
    trackLengthM = 5000
  ): void {
    if (!snapshot || snapshot.isFinal || snapshot.standings.length === 0) {
      this.timingTowerEl.style.display = 'none';
      if (this.relativeBoxEl) this.relativeBoxEl.style.display = 'none';
      this.lastTimingSnapshot = null;
      return;
    }
    if (snapshot === this.lastTimingSnapshot) return;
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
    this.timingTowerClockEl.textContent = formatRaceTimeMs(snapshot.sessionElapsedMs ?? 0);
    this.timingTowerGapLabelEl.textContent = snapshot.mode === 'qualifying' ? 'GAP' : 'INT';

    const sectorCount = this.currentSectorDefinitions.length;
    const localIndex = localPeerId
      ? snapshot.standings.findIndex((entry) => entry.peerId === localPeerId)
      : -1;
    const rowLimit = 10;
    const visibleEntries = snapshot.standings.slice(0, rowLimit);
    if (localIndex >= rowLimit) {
      visibleEntries.push(snapshot.standings[localIndex]);
    }

    this.timingTowerRowsEl.innerHTML = visibleEntries.map((entry) => {
      const standingsIndex = snapshot.standings.indexOf(entry);
      const isLocal = entry.peerId === localPeerId;
      const isLeader = standingsIndex === 0;
      let gap = '--';
      if (entry.status === 'dnf' || entry.status === 'finished') {
        gap = '--';
      } else if (isLeader) {
        gap = snapshot.mode === 'qualifying' ? 'POLE' : 'LEADER';
      } else if (snapshot.mode === 'qualifying' && entry.gapToLeaderMs !== null) {
        gap = `+${(entry.gapToLeaderMs / 1000).toFixed(3)}`;
      } else if (entry.intervalMs !== null) {
        gap = `+${(entry.intervalMs / 1000).toFixed(3)}`;
      } else if (entry.gapToLeaderMs !== null) {
        gap = `+${(entry.gapToLeaderMs / 1000).toFixed(3)}`;
      } else if (entry.completedLaps < leader.completedLaps) {
        const lapsBehind = leader.completedLaps - entry.completedLaps;
        gap = `+${lapsBehind} LAP${lapsBehind === 1 ? '' : 'S'}`;
      }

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

      const status = entry.status === 'dnf'
        ? 'DNF'
        : entry.status === 'finished'
        ? 'FINISHED'
        : !entry.isConnected
        ? 'OFFLINE'
        : !entry.isLapValid
        ? 'INVALID LAP'
        : '';
      const statusClass = entry.status === 'dnf'
        ? 'is-dnf'
        : entry.status === 'finished'
        ? 'is-finished'
        : !entry.isConnected
        ? 'is-offline'
        : 'is-invalid';

      return `
        <div class="hud-timing-row ${isLocal ? 'timing-row-local' : ''} ${isLeader ? 'timing-row-leader' : ''} ${entry.status === 'dnf' ? 'timing-row-dnf' : ''}">
          <span class="timing-pos">${entry.finishPosition ?? standingsIndex + 1}</span>
          <span class="timing-driver">
            <span class="timing-driver-line">
              <span class="timing-car-number">#${escapeHtml(entry.carNumber)}</span>
              <b>${getDriverCode(entry.driverTag)}</b>
              <span class="timing-driver-tag">${escapeHtml(entry.driverTag)}</span>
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
    this.relativeRowsEl.innerHTML = rows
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
    drawCalls: number;
    triangles: number;
    dpr: number;
    preset: string;
    sceneName: string;
    netSummary?: string;
  }): void {
    if (!this.isPerfOverlayVisible || !this.perfStatsTextEl) return;
    const netPart = stats.netSummary ? ` | NET: ${stats.netSummary}` : '';
    this.perfStatsTextEl.textContent =
      `FPS: ${Math.round(stats.fps)} (${stats.frameMs.toFixed(1)}ms) | CALLS: ${stats.drawCalls} | TRIS: ${(stats.triangles / 1000).toFixed(0)}k | DPR: ${stats.dpr.toFixed(2)} | ${stats.preset.toUpperCase()} | ${stats.sceneName}${netPart}`;
  }

  public setPaintName(name: string): void {
    if (this.paintButton) {
      this.paintButton.textContent = `LIVERY: ${name.toUpperCase()} [P]`;
    }
  }
}
