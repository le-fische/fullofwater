import { CarSetup, TrackMode, WeatherCondition } from '../../common/types';
import {
  CAR_CONTENT,
  DEFAULT_CAR_ID,
  TrackContent,
  getCarContent,
  getTrackContent,
  getVisibleTrackContent,
  isDevOnlyTrack,
} from '../../common/content-registry';
import {
  CustomLiveryConfig,
  CustomLiveryPattern,
  LiveryTheme,
  PRESET_LIVERIES,
  buildCustomLiveryTheme,
  customConfigFromLivery,
  getCompatibleLiveryIndices,
  getDefaultLiveryIndexForVehicle,
  isLiveryCompatibleWithVehicle,
  loadSavedCustomLivery,
  saveCustomLivery,
} from '../render/livery-system';
import { ColorWheelWidget } from './color-wheel';
import type { ProjectedTrackPin, ShowroomStageMode } from '../render/showroom-stage';
import { DriverManager } from '../auth/driver-manager';
import { isDeveloperTag } from '../../common/auth/driver-types';
import { getCosmetic } from '../../common/auth/social-types';
import { LobbyConfig, PaddockRosterEntry, PublicRoomSummary } from '../net/webrtc-lobby';

export type SingleplayerStage = 'track' | 'car' | 'session';

export const SINGLEPLAYER_STAGE_ORDER: readonly SingleplayerStage[] = [
  'track',
  'car',
  'session',
];

export interface MainMenuOptions {
  onStartRace: (
    track: TrackMode,
    liveryIndex: number,
    carNumber: string,
    weather: WeatherCondition,
    timeOfDayHours: number,
    lapCount: number,
    mode: string,
    vehicleId: string
  ) => void;
  onLiveryChanged: (liveryIndex: number, carNumber: string) => void;
  onCustomLiveryChanged?: (theme: LiveryTheme | null, carNumber: string) => void;
  onTireCompoundChanged?: (compound: CarSetup['tireCompound'], vehicleId: string) => void;
  getActiveTireCompound?: (vehicleId?: string) => CarSetup['tireCompound'];
  onCarChanged?: (vehicleId: string) => void;
  onCarPreviewChanged?: (vehicleId: string) => void;
  onCarNumberChanged: (carNumber: string) => void;
  onStageModeChanged?: (mode: ShowroomStageMode) => void;
  onTrackPreviewChanged?: (trackId: TrackMode) => void;
  onModePreviewChanged?: (modeId: string) => void;
  onConditionsPreviewChanged?: (weather: WeatherCondition, timeOfDayHours: number) => void;
  onTrackCameraControl?: (action: 'rotate_left' | 'rotate_right' | 'reset' | 'toggle_pause') => void;
  onOpenMultiplayer: () => void;
  onCreateMultiplayerRoom?: () => void;
  onJoinMultiplayerRoom?: (roomCode: string) => void;
  onRefreshPublicRooms?: () => Promise<PublicRoomSummary[]>;
  onUpdateLobbyConfig?: (patch: Partial<LobbyConfig>) => void;
  getLobbyConfig?: () => LobbyConfig;
  onOpenLeaderboard?: () => void;
  onOpenDriverProfile?: () => void;
  onOpenChat?: () => void;
  onOpenShop?: () => void;
  onOpenCustomization?: () => void;
  onOpenAdmin?: () => void;
  onOpenSettings?: () => void;
  onOpenCarSetup?: () => void;
  getActiveSetupSummary?: (vehicleId?: string) => {
    name: string;
    estimatedTopSpeedKmh: number;
    aeroBalanceFrontPct: number;
    gearRatioSet: string;
  };
  driverManager?: DriverManager;
  onLeavePaddock?: () => void;
  onPaddockReadyToggle?: () => boolean;
  onPaddockStartQuali?: () => void;
  onPaddockStartRace?: () => void;
  onPaddockCustomization?: (cust: { liveryIndex: number; carNumber: string; driverTag: string }) => void;
  onOpenLobbySettings?: () => void;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const CAR_CLASS_FILTERS = ['ALL', 'GT3', 'HYPERCAR', 'F1', 'LMP2', 'GT4'] as const;
const TRACK_DISCIPLINE_FILTERS = ['ALL', 'F1 / GP', 'ENDURANCE', 'GT / SPRINT', 'IMSA / US'] as const;
const MENU_COMPOUND_OPTIONS: ReadonlyArray<{ id: CarSetup['tireCompound']; label: string; color: string }> = [
  { id: 'slick_soft', label: 'SOFT', color: '#ef4444' },
  { id: 'slick_medium', label: 'MED', color: '#facc15' },
  { id: 'slick_hard', label: 'HARD', color: '#f8fafc' },
  { id: 'intermediate', label: 'INTER', color: '#22c55e' },
  { id: 'wet', label: 'WET', color: '#38bdf8' },
];
type CustomColorChannel = 'primaryColor' | 'secondaryColor' | 'accentColor' | 'rimColor';
const CUSTOM_CHANNELS: ReadonlyArray<{ key: CustomColorChannel; label: string }> = [
  { key: 'primaryColor', label: 'BASE' },
  { key: 'secondaryColor', label: 'STRIPE' },
  { key: 'accentColor', label: 'ACCENT' },
  { key: 'rimColor', label: 'RIMS' },
];
const CUSTOM_PATTERNS: ReadonlyArray<{ id: CustomLiveryPattern; label: string }> = [
  { id: 'stripes', label: 'STRIPES' },
  { id: 'stealth', label: 'AERO CUT' },
  { id: 'grello', label: 'CHEVRON' },
  { id: 'weissach', label: 'WEISSACH' },
  { id: 'rothmans', label: 'TWO-TONE' },
];

function matchesTrackFilter(track: TrackContent, filter: string): boolean {
  if (filter === 'ALL') return true;
  const disc = track.discipline.toUpperCase();
  if (filter === 'F1 / GP') return disc.includes('F1') || disc.includes('GP') || track.id === TrackMode.GP_STRECKE;
  if (filter === 'ENDURANCE') return disc.includes('ENDURANCE') || disc.includes('WEC');
  if (filter === 'GT / SPRINT') {
    return disc.includes('GT') || disc.includes('SPRINT') || disc.includes('TOURING') || disc.includes('SUPERCARS');
  }
  if (filter === 'IMSA / US') return disc.includes('IMSA') || track.country === 'US';
  return true;
}

function matchesCarFilter(carClass: string, category: string, filter: string): boolean {
  if (filter === 'ALL') return true;
  const cls = carClass.toUpperCase();
  const cat = category.toUpperCase();
  if (filter === 'GT3') return cls.includes('GT3') || cls.includes('GTE') || cls === 'RSR';
  if (filter === 'HYPERCAR') return cls.includes('LMH') || cls.includes('LMDH') || cls === 'GTP' || cat.includes('HYPERCAR');
  if (filter === 'F1') return cls.includes('F1') || cat.includes('FORMULA');
  if (filter === 'LMP2') return cls.includes('LMP');
  if (filter === 'GT4') return cls.includes('GT4');
  return true;
}

export class MainMenu {
  private container: HTMLElement;
  private rootElement: HTMLElement;
  private options: MainMenuOptions;

  private viewMode: 'landing' | 'singleplayer' | 'paddock' = 'landing';
  private spStage: SingleplayerStage = 'track';
  private showMultiplayerDrawer = false;
  private joinRoomDraft = '';
  private publicRooms: PublicRoomSummary[] = [];
  private paddockRoomCode = '4821';
  private paddockIsHost = false;
  private paddockIsLocalReady = false;
  private paddockRoster: PaddockRosterEntry[] = [];

  private selectedTrack: TrackMode = TrackMode.NORDSCHLEIFE;
  private trackViewMode: 'gallery' | 'inspect' = 'gallery';
  private trackDisciplineFilter: string = 'ALL';
  private trackGalleryScrollLeft = 0;
  private selectedCarId: string = DEFAULT_CAR_ID;
  private carPreviewIndex = Math.max(0, CAR_CONTENT.findIndex((car) => car.id === DEFAULT_CAR_ID));
  private carClassFilter: string = 'ALL';
  private selectedLiveryIndex = 0;
  private customLiveryOpen = false;
  private customLiveryActive = false;
  private activeCustomChannel: CustomColorChannel = 'primaryColor';
  private customLiveryConfig: CustomLiveryConfig = customConfigFromLivery(PRESET_LIVERIES[0]);
  private colorWheelWidget: ColorWheelWidget | null = null;
  private selectedCarNumber: string = PRESET_LIVERIES[0].carNumber;
  private selectedMode = 'quick_race';
  private selectedLapCount = 3;
  private selectedWeather: WeatherCondition = 'clear';
  private selectedTimeOfDay: number = 19.5;
  private isTrackMotionPaused = false;

  // Pooled DOM refs for zero-churn 3D track label updates
  private trackPinDomCache = new Map<string, { tagEl: HTMLElement; stemEl: SVGLineElement }>();
  private trackPinLayerEl: HTMLElement | null = null;
  private trackPinSvgEl: SVGSVGElement | null = null;

  constructor(container: HTMLElement, options: MainMenuOptions) {
    this.container = container;
    this.options = options;

    this.rootElement = document.createElement('div');
    this.rootElement.className = 'main-menu-root';
    this.container.appendChild(this.rootElement);

    this.render();
    this.bindEvents();
    this.notifyStageBackdrop();
  }

  public updateCarSetupUI(vehicleId?: string): void {
    const summary = this.options.getActiveSetupSummary?.(vehicleId ?? this.getPreviewOrSelectedCarId());
    if (!summary) return;
    const nameEls = this.rootElement.querySelectorAll('[data-setup-summary-name]');
    nameEls.forEach((el) => {
      el.textContent = summary.name;
    });
    const detailEls = this.rootElement.querySelectorAll('[data-setup-summary-detail]');
    detailEls.forEach((el) => {
      el.textContent = `${summary.estimatedTopSpeedKmh} km/h · BAL ${summary.aeroBalanceFrontPct}% F · ${summary.gearRatioSet.toUpperCase()}`;
    });
  }

  private getPreviewOrSelectedCarId(): string {
    if (this.viewMode === 'singleplayer' && this.spStage === 'car') {
      const preview = CAR_CONTENT[this.carPreviewIndex];
      if (preview && preview.status === 'available') {
        return preview.id;
      }
    }
    return this.selectedCarId;
  }

  private renderSetupEntryCardMarkup(buttonId: string, vehicleId?: string): string {
    const summary = this.options.getActiveSetupSummary?.(vehicleId ?? this.getPreviewOrSelectedCarId()) ?? {
      name: 'DEFAULT',
      estimatedTopSpeedKmh: 295,
      aeroBalanceFrontPct: 44.0,
      gearRatioSet: 'standard',
    };
    return `
      <div class="setup-menu-entry">
        <div class="setup-menu-meta">
          <strong data-setup-summary-name>${escapeHtml(summary.name)}</strong>
          <small data-setup-summary-detail>${summary.estimatedTopSpeedKmh} km/h &bull; BAL ${summary.aeroBalanceFrontPct}% F &bull; ${escapeHtml(summary.gearRatioSet.toUpperCase())}</small>
        </div>
        <button id="${buttonId}" class="setup-menu-open-btn" type="button">TUNE / PRESETS</button>
      </div>
    `;
  }

  public getActiveStageMode(): ShowroomStageMode {
    if (this.viewMode === 'singleplayer') {
      if (this.spStage === 'track') {
        return this.trackViewMode === 'inspect' ? 'track' : 'mode';
      }
      return this.spStage === 'session' ? 'conditions' : this.spStage;
    }
    return 'car';
  }

  public getSingleplayerStage(): SingleplayerStage {
    return this.spStage;
  }

  public getViewMode(): 'landing' | 'singleplayer' | 'paddock' {
    return this.viewMode;
  }

  private isDeveloperUser(): boolean {
    const dm = this.options.driverManager;
    const acc = dm?.getAccount();
    const tag = dm?.getDriverTag() || '';
    return Boolean(acc?.isDeveloper || isDeveloperTag(tag));
  }

  private getVisibleTracks(): TrackContent[] {
    return getVisibleTrackContent(this.isDeveloperUser());
  }

  private ensureValidSelectedTrack(): void {
    if (!this.isDeveloperUser() && isDevOnlyTrack(this.selectedTrack)) {
      this.selectedTrack = TrackMode.NORDSCHLEIFE;
      this.options.onTrackPreviewChanged?.(this.selectedTrack);
    }
  }

  public getSelectedTrack(): TrackMode {
    this.ensureValidSelectedTrack();
    return this.selectedTrack;
  }

  public getSelectedCarId(): string {
    return this.selectedCarId;
  }

  public getSelectedLiveryIndex(): number {
    return this.selectedLiveryIndex;
  }

  public getSelectedCarNumber(): string {
    return this.selectedCarNumber;
  }

  public getSelectedWeather(): WeatherCondition {
    return this.selectedWeather;
  }

  public getSelectedTimeOfDay(): number {
    return this.selectedTimeOfDay;
  }

  public getSelectedLapCount(): number {
    return this.selectedLapCount;
  }

  public getSelectedMode(): string {
    return this.selectedMode;
  }

  private notifyStageBackdrop(): void {
    const mode = this.getActiveStageMode();
    this.options.onStageModeChanged?.(mode);
    if (mode === 'track') {
      this.options.onTrackPreviewChanged?.(this.selectedTrack);
    } else if (mode === 'car') {
      const previewCar = CAR_CONTENT[this.carPreviewIndex];
      if (previewCar && previewCar.status === 'available') {
        this.options.onCarPreviewChanged?.(previewCar.id);
      } else {
        this.options.onCarPreviewChanged?.(this.selectedCarId);
      }
    } else if (mode === 'conditions') {
      const isTimeTrial = this.selectedMode === 'time_attack';
      const weather = isTimeTrial ? 'clear' : this.selectedWeather;
      const timeOfDay = isTimeTrial ? 12.0 : this.selectedTimeOfDay;
      this.options.onModePreviewChanged?.(this.selectedMode);
      this.options.onConditionsPreviewChanged?.(weather, timeOfDay);
    }
  }

  private transitionView(direction: 'forward' | 'backward' | 'none', mutate: () => void): void {
    const docAny = typeof document !== 'undefined'
      ? (document as Document & {
          startViewTransition?: (cb: { update: () => void; types?: string[] }) => unknown;
        })
      : null;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const stageEl = this.rootElement.querySelector<HTMLElement>('.sp-stage-view');

    if (direction !== 'none' && stageEl && docAny?.startViewTransition && !reduced) {
      try {
        docAny.startViewTransition({
          update: () => {
            mutate();
            this.render();
            this.bindEvents();
            this.notifyStageBackdrop();
          },
          types: [direction],
        });
        return;
      } catch {
        // Fallback when active-view-transition types aren't supported
      }
    }

    mutate();
    this.render();
    this.bindEvents();
    this.notifyStageBackdrop();
  }

  public goToSingleplayerStage(target: SingleplayerStage): void {
    const currIdx = SINGLEPLAYER_STAGE_ORDER.indexOf(this.spStage);
    const nextIdx = SINGLEPLAYER_STAGE_ORDER.indexOf(target);
    const dir = nextIdx > currIdx ? 'forward' : nextIdx < currIdx ? 'backward' : 'none';
    if (target === 'track') {
      this.trackViewMode = 'gallery';
      this.updateTrackHologramPins([]);
    }
    this.transitionView(dir, () => {
      this.viewMode = 'singleplayer';
      this.showMultiplayerDrawer = false;
      this.spStage = target;
    });
  }

  public handleEnterKey(): void {
    if (this.viewMode === 'landing') {
      this.goToSingleplayerStage('track');
      return;
    }
    if (this.viewMode === 'singleplayer') {
      const idx = SINGLEPLAYER_STAGE_ORDER.indexOf(this.spStage);
      if (idx < SINGLEPLAYER_STAGE_ORDER.length - 1) {
        this.goToSingleplayerStage(SINGLEPLAYER_STAGE_ORDER[idx + 1]);
      } else {
        this.launchSelectedSession();
      }
    }
  }

  public handleEscapeBack(): boolean {
    if (this.viewMode !== 'singleplayer') return false;
    if (this.spStage === 'track' && this.trackViewMode === 'inspect') {
      this.closeTrackInspect();
      return true;
    }
    const idx = SINGLEPLAYER_STAGE_ORDER.indexOf(this.spStage);
    if (idx > 0) {
      this.goToSingleplayerStage(SINGLEPLAYER_STAGE_ORDER[idx - 1]);
      return true;
    }
    this.transitionView('backward', () => {
      this.viewMode = 'landing';
    });
    return true;
  }

  public launchSelectedSession(): void {
    const isTimeTrial = this.selectedMode === 'time_attack';
    const weather = isTimeTrial ? 'clear' : this.selectedWeather;
    const timeOfDay = isTimeTrial ? 12.0 : this.selectedTimeOfDay;

    this.options.onStartRace(
      this.selectedTrack,
      this.selectedLiveryIndex,
      this.selectedCarNumber,
      weather,
      timeOfDay,
      this.selectedLapCount,
      this.selectedMode,
      this.selectedCarId
    );
  }

  public show(): void {
    this.rootElement.style.display = 'flex';
    this.notifyStageBackdrop();
  }

  public hide(): void {
    this.rootElement.style.display = 'none';
  }

  public isVisible(): boolean {
    return this.rootElement.style.display !== 'none';
  }

  public setLiveryIndex(index: number): void {
    this.selectLivery(index);
  }

  public selectLivery(index: number): void {
    if (index < 0 || index >= PRESET_LIVERIES.length) return;
    this.customLiveryActive = false;
    this.selectedLiveryIndex = index;
    const liv = PRESET_LIVERIES[index];
    this.selectedCarNumber = liv.carNumber;
    this.options.onCustomLiveryChanged?.(null, this.selectedCarNumber);
    this.options.onLiveryChanged(index, this.selectedCarNumber);

    const titleEl = this.rootElement.querySelector('#menu-active-livery-name');
    if (titleEl) titleEl.textContent = liv.name;

    const btns = this.rootElement.querySelectorAll('.livery-swatch-btn');
    btns.forEach((btn) => {
      const btnIdx = Number(btn.getAttribute('data-livery-idx') || '-1');
      btn.classList.toggle('livery-swatch-active', btnIdx === index);
    });
    this.rootElement.querySelector('#menu-custom-livery-toggle')?.classList.remove('is-active');

    this.syncCarNumberUI(true);
  }

  private getDisplayedCarId(): string {
    const preview = CAR_CONTENT[this.carPreviewIndex];
    return preview && preview.status === 'available' ? preview.id : this.selectedCarId;
  }

  private applyAndNotifyCustomLivery(carId: string): void {
    this.customLiveryActive = true;
    saveCustomLivery(carId, this.customLiveryConfig);
    const theme = buildCustomLiveryTheme(this.customLiveryConfig, carId, this.selectedCarNumber);
    this.options.onCustomLiveryChanged?.(theme, this.selectedCarNumber);

    const titleEl = this.rootElement.querySelector('#menu-active-livery-name');
    if (titleEl) titleEl.textContent = theme.name;
    this.rootElement.querySelectorAll('.livery-swatch-btn').forEach((btn) => btn.classList.remove('livery-swatch-active'));
    this.rootElement.querySelector('#menu-custom-livery-toggle')?.classList.add('is-active');
    this.syncCustomChannelPips();
  }

  private syncCustomChannelPips(): void {
    this.rootElement.querySelectorAll<HTMLElement>('[data-custom-channel]').forEach((btn) => {
      const ch = btn.dataset.customChannel as CustomColorChannel | undefined;
      if (!ch) return;
      btn.classList.toggle('is-active', ch === this.activeCustomChannel);
      const pip = btn.querySelector<HTMLElement>('.custom-channel-pip');
      const hexEl = btn.querySelector<HTMLElement>('.custom-channel-hex');
      const col = this.customLiveryConfig[ch];
      if (pip) pip.style.background = col;
      if (hexEl) hexEl.textContent = col.toUpperCase();
    });
  }

  private renderCompatibleSwatchesMarkup(carId: string, carClass?: string): string {
    const indices = getCompatibleLiveryIndices(carId, carClass);
    const presetButtons = indices
      .map((idx) => {
        const liv = PRESET_LIVERIES[idx];
        const isActive = !this.customLiveryActive && idx === this.selectedLiveryIndex;
        return `
                    <button
                      class="livery-swatch-btn ${isActive ? 'livery-swatch-active' : ''}"
                      data-livery-idx="${idx}"
                      title="${escapeHtml(liv.name)}"
                      aria-label="${escapeHtml(liv.name)}"
                      type="button"
                      style="background: linear-gradient(135deg, ${liv.primaryColor} 50%, ${liv.secondaryColor} 50%, ${liv.secondaryColor} 82%, ${liv.accentColor} 82%);"
                    ></button>
                  `;
      })
      .join('');
    const customToggle = `
      <button
        id="menu-custom-livery-toggle"
        class="livery-custom-toggle-btn ${this.customLiveryActive || this.customLiveryOpen ? 'is-active' : ''}"
        type="button"
        aria-expanded="${this.customLiveryOpen ? 'true' : 'false'}"
        title="Custom 4-Color Wheel Studio"
      >
        <span class="custom-wheel-mini-icon" aria-hidden="true"></span>
        <span>CUSTOM</span>
      </button>
    `;
    return presetButtons + customToggle;
  }

  private renderCustomLiveryStudioMarkup(): string {
    if (!this.customLiveryOpen) return '';
    return `
      <div class="custom-livery-studio" id="custom-livery-studio">
        <div class="custom-channel-tabs">
          ${CUSTOM_CHANNELS.map((ch) => {
            const val = this.customLiveryConfig[ch.key];
            return `
              <button type="button" class="custom-channel-btn ${ch.key === this.activeCustomChannel ? 'is-active' : ''}" data-custom-channel="${ch.key}">
                <span class="custom-channel-pip" style="background:${val}" aria-hidden="true"></span>
                <span class="custom-channel-name">${ch.label}</span>
                <span class="custom-channel-hex">${val.toUpperCase()}</span>
              </button>
            `;
          }).join('')}
        </div>
        <div id="custom-livery-wheel-host"></div>
        <div class="custom-livery-meta-controls">
          <div class="custom-pattern-row" role="group" aria-label="Livery Pattern">
            ${CUSTOM_PATTERNS.map(
              (p) => `<button type="button" class="custom-mini-pill ${this.customLiveryConfig.decalType === p.id ? 'is-active' : ''}" data-custom-pattern="${p.id}">${p.label}</button>`
            ).join('')}
          </div>
          <div class="custom-finish-row">
            <button type="button" class="custom-mini-pill ${this.customLiveryConfig.carbonFinish === 'matte' ? 'is-active' : ''}" data-custom-finish="matte">MATTE</button>
            <button type="button" class="custom-mini-pill ${this.customLiveryConfig.carbonFinish === 'gloss' ? 'is-active' : ''}" data-custom-finish="gloss">GLOSS</button>
            <button type="button" class="custom-mini-pill is-reset" id="custom-livery-seed-btn" title="Copy current preset colors">RESET PRESET</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderTyreCompoundRowMarkup(carId: string): string {
    const active = this.options.getActiveTireCompound?.(carId) ?? 'slick_medium';
    return `
      <div class="menu-tyre-pill-row" id="menu-tyre-compound-row" role="group" aria-label="Tyre Compound">
        ${MENU_COMPOUND_OPTIONS.map(
          (c) => `
            <button type="button" class="menu-tyre-pill ${active === c.id ? 'is-active' : ''}" data-menu-compound="${c.id}">
              <span class="menu-tyre-dot" style="background:${c.color}" aria-hidden="true"></span>
              <span>${c.label}</span>
            </button>
          `
        ).join('')}
      </div>
    `;
  }

  private ensureCompatibleLiveryForVehicle(vehicleId: string): void {
    const car = getCarContent(vehicleId);
    if (!isLiveryCompatibleWithVehicle(this.selectedLiveryIndex, car.id, car.class)) {
      const nextIdx = getDefaultLiveryIndexForVehicle(car.id, car.class);
      this.selectedLiveryIndex = nextIdx;
      this.selectedCarNumber = PRESET_LIVERIES[nextIdx]?.carNumber || '1';
      this.options.onLiveryChanged(this.selectedLiveryIndex, this.selectedCarNumber);
    }

    const savedCustom = loadSavedCustomLivery(car.id);
    if (savedCustom) {
      this.customLiveryConfig = savedCustom;
      this.customLiveryActive = true;
      this.options.onCustomLiveryChanged?.(
        buildCustomLiveryTheme(savedCustom, car.id, this.selectedCarNumber),
        this.selectedCarNumber
      );
    } else {
      this.customLiveryActive = false;
      this.customLiveryConfig = customConfigFromLivery(
        PRESET_LIVERIES[this.selectedLiveryIndex] || PRESET_LIVERIES[0]
      );
      this.options.onCustomLiveryChanged?.(null, this.selectedCarNumber);
    }

    const swatchContainer = this.rootElement.querySelector('.studio-swatches');
    if (swatchContainer) {
      swatchContainer.innerHTML = this.renderCompatibleSwatchesMarkup(car.id, car.class);
      this.bindLiveryAndCustomEvents(car.id);
    }
    const tyreHost = this.rootElement.querySelector('#menu-tyre-compound-row');
    if (tyreHost) {
      const activeComp = this.options.getActiveTireCompound?.(car.id) ?? 'slick_medium';
      tyreHost.querySelectorAll<HTMLElement>('[data-menu-compound]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.menuCompound === activeComp);
      });
    }
    const titleEl = this.rootElement.querySelector('#menu-active-livery-name');
    if (titleEl) {
      titleEl.textContent = this.customLiveryActive
        ? 'Custom Studio Wrap'
        : (PRESET_LIVERIES[this.selectedLiveryIndex] || PRESET_LIVERIES[0]).name;
    }
    this.colorWheelWidget?.setColor(this.customLiveryConfig[this.activeCustomChannel]);
    this.syncCustomChannelPips();
    this.syncCarNumberUI(true);
  }

  private bindLiveryAndCustomEvents(carId: string): void {
    this.rootElement.querySelectorAll('.livery-swatch-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-livery-idx') || '0', 10);
        this.selectLivery(idx);
        if (this.viewMode === 'paddock') {
          this.options.onPaddockCustomization?.({
            liveryIndex: this.selectedLiveryIndex,
            carNumber: this.selectedCarNumber,
            driverTag: this.options.driverManager?.getDriverTag() || 'RACER',
          });
        }
      });
    });

    this.rootElement.querySelector('#menu-custom-livery-toggle')?.addEventListener('click', () => {
      const targetCarId = this.getDisplayedCarId();
      this.customLiveryOpen = !this.customLiveryOpen;
      if (this.customLiveryOpen && !this.customLiveryActive) {
        this.customLiveryConfig =
          loadSavedCustomLivery(targetCarId) ??
          customConfigFromLivery(PRESET_LIVERIES[this.selectedLiveryIndex] || PRESET_LIVERIES[0]);
        this.applyAndNotifyCustomLivery(targetCarId);
      }
      this.render();
      this.bindEvents();
    });

    const wheelHost = this.rootElement.querySelector('#custom-livery-wheel-host') as HTMLElement | null;
    if (this.customLiveryOpen && wheelHost) {
      this.colorWheelWidget = new ColorWheelWidget(
        wheelHost,
        this.customLiveryConfig[this.activeCustomChannel],
        (hex) => {
          const activeCarId = this.getDisplayedCarId();
          this.customLiveryConfig[this.activeCustomChannel] = hex;
          if (this.activeCustomChannel === 'accentColor') {
            this.customLiveryConfig.caliperColor = hex;
          }
          this.applyAndNotifyCustomLivery(activeCarId);
        }
      );

      this.rootElement.querySelectorAll<HTMLButtonElement>('[data-custom-channel]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const ch = btn.dataset.customChannel as CustomColorChannel | undefined;
          if (!ch) return;
          this.activeCustomChannel = ch;
          this.colorWheelWidget?.setColor(this.customLiveryConfig[ch]);
          this.syncCustomChannelPips();
        });
      });

      this.rootElement.querySelectorAll<HTMLButtonElement>('[data-custom-pattern]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pattern = btn.dataset.customPattern as CustomLiveryPattern | undefined;
          if (!pattern) return;
          this.customLiveryConfig.decalType = pattern;
          this.rootElement.querySelectorAll('[data-custom-pattern]').forEach((b) =>
            b.classList.toggle('is-active', b === btn)
          );
          this.applyAndNotifyCustomLivery(this.getDisplayedCarId());
        });
      });

      this.rootElement.querySelectorAll<HTMLButtonElement>('[data-custom-finish]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const finish = btn.dataset.customFinish === 'matte' ? 'matte' : 'gloss';
          this.customLiveryConfig.carbonFinish = finish;
          this.rootElement.querySelectorAll('[data-custom-finish]').forEach((b) =>
            b.classList.toggle('is-active', b === btn)
          );
          this.applyAndNotifyCustomLivery(this.getDisplayedCarId());
        });
      });

      this.rootElement.querySelector('#custom-livery-seed-btn')?.addEventListener('click', () => {
        const activeCarId = this.getDisplayedCarId();
        this.customLiveryConfig = customConfigFromLivery(
          PRESET_LIVERIES[this.selectedLiveryIndex] || PRESET_LIVERIES[0]
        );
        this.colorWheelWidget?.setColor(this.customLiveryConfig[this.activeCustomChannel]);
        this.applyAndNotifyCustomLivery(activeCarId);
        this.render();
        this.bindEvents();
      });
    } else {
      this.colorWheelWidget = null;
    }

    this.rootElement.querySelectorAll<HTMLButtonElement>('[data-menu-compound]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const comp = btn.dataset.menuCompound as CarSetup['tireCompound'] | undefined;
        if (!comp) return;
        const activeCarId = this.getDisplayedCarId() || carId;
        this.rootElement.querySelectorAll('[data-menu-compound]').forEach((b) =>
          b.classList.toggle('is-active', b === btn)
        );
        this.options.onTireCompoundChanged?.(comp, activeCarId);
      });
    });
  }

  private resetTrackPinCache(): void {
    this.trackPinDomCache.clear();
    this.trackPinLayerEl = this.rootElement.querySelector('#track-pin-layer');
    this.trackPinSvgEl = this.rootElement.querySelector('#track-hologram-svg');
  }

  public updateTrackHologramPins(pins: ProjectedTrackPin[]): void {
    if (!this.trackPinLayerEl || !this.trackPinSvgEl) {
      this.trackPinLayerEl = this.rootElement.querySelector('#track-pin-layer');
      this.trackPinSvgEl = this.rootElement.querySelector('#track-hologram-svg');
      if (!this.trackPinLayerEl || !this.trackPinSvgEl) return;
    }

    const activeIds = new Set<string>();
    for (const pin of pins) {
      activeIds.add(pin.id);
      let entry = this.trackPinDomCache.get(pin.id);
      if (!entry) {
        const stemEl = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        stemEl.setAttribute('class', pin.isStartFinish ? 'track-pin-stem is-sf' : 'track-pin-stem');
        this.trackPinSvgEl.appendChild(stemEl);

        const tagEl = document.createElement('div');
        tagEl.className = pin.isStartFinish ? 'track-pin-tag is-sf' : 'track-pin-tag';
        if (pin.isStartFinish) {
          tagEl.innerHTML = `
            <svg class="sf-flag-icon" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="1" y="2" width="12" height="8" fill="none" stroke="currentColor" stroke-width="1.2"/>
              <rect x="2" y="3" width="3" height="3" fill="currentColor"/>
              <rect x="8" y="3" width="3" height="3" fill="currentColor"/>
              <rect x="5" y="6" width="3" height="3" fill="currentColor"/>
              <line x1="1" y1="2" x2="1" y2="15" stroke="currentColor" stroke-width="1.4"/>
            </svg>
            <span class="pin-code">S/F</span>
          `;
        } else {
          tagEl.innerHTML = `<span class="pin-code">${escapeHtml(pin.code)}</span>${
            pin.label ? `<span class="pin-name">${escapeHtml(pin.label)}</span>` : ''
          }`;
        }
        this.trackPinLayerEl.appendChild(tagEl);
        entry = { tagEl, stemEl };
        this.trackPinDomCache.set(pin.id, entry);
      }

      if (!pin.visible) {
        entry.tagEl.style.opacity = '0';
        entry.stemEl.style.opacity = '0';
        continue;
      }

      entry.stemEl.setAttribute('x1', pin.anchorX.toFixed(1));
      entry.stemEl.setAttribute('y1', pin.anchorY.toFixed(1));
      entry.stemEl.setAttribute('x2', pin.topX.toFixed(1));
      entry.stemEl.setAttribute('y2', pin.topY.toFixed(1));
      entry.stemEl.style.opacity = '1';

      entry.tagEl.style.opacity = '1';
      entry.tagEl.style.transform = `translate3d(${pin.topX.toFixed(1)}px, ${pin.topY.toFixed(1)}px, 0)`;
    }

    for (const [id, entry] of this.trackPinDomCache.entries()) {
      if (!activeIds.has(id)) {
        entry.tagEl.remove();
        entry.stemEl.remove();
        this.trackPinDomCache.delete(id);
      }
    }
  }

  private render(): void {
    this.ensureValidSelectedTrack();
    this.resetTrackPinCache();
    if (this.viewMode === 'landing') {
      this.renderLanding();
    } else if (this.viewMode === 'paddock') {
      this.renderPaddock();
    } else {
      this.renderSingleplayerStudio();
    }
  }

  public enterPaddock(roomCode: string, isHost: boolean): void {
    this.viewMode = 'paddock';
    this.showMultiplayerDrawer = false;
    this.paddockRoomCode = roomCode;
    this.paddockIsHost = isHost;
    this.paddockIsLocalReady = false;
    this.show();
    this.render();
    this.bindEvents();
    this.notifyStageBackdrop();
  }

  private renderPublicRoomsMarkup(): string {
    if (this.publicRooms.length === 0) {
      return '<div class="mp-public-empty">No public paddocks right now. Create one and enable Public visibility.</div>';
    }
    return this.publicRooms
      .map((room) => {
        const track = getTrackContent(room.circuit);
        const full = room.driverCount >= room.maxDrivers;
        return `
          <button class="mp-public-room ${full ? 'is-full' : ''}" type="button" data-room-code="${escapeHtml(room.roomCode)}" ${full ? 'disabled' : ''}>
            <span class="mp-public-room-code">${escapeHtml(room.roomCode)}</span>
            <span class="mp-public-room-meta">${escapeHtml(track?.name || room.circuit)} · ${room.lapCount} LAP${room.lapCount === 1 ? '' : 'S'}</span>
            <span class="mp-public-room-host">${escapeHtml(room.hostTag)} · ${room.driverCount}/${room.maxDrivers}</span>
          </button>
        `;
      })
      .join('');
  }

  private async loadPublicRooms(): Promise<void> {
    if (!this.options.onRefreshPublicRooms) return;
    this.publicRooms = await this.options.onRefreshPublicRooms();
    if (this.viewMode === 'landing' && this.showMultiplayerDrawer) {
      this.render();
      this.bindEvents();
    }
  }

  public updatePaddockRoster(roster: PaddockRosterEntry[]): void {
    this.paddockRoster = roster;
    if (this.viewMode === 'paddock') {
      const localEntry = roster[0];
      if (localEntry) {
        this.paddockIsLocalReady = localEntry.isReady;
        if (localEntry.isHost !== this.paddockIsHost) {
          this.paddockIsHost = localEntry.isHost;
          this.render();
          this.bindEvents();
          return;
        }
      }
      this.syncPaddockConfigUI();
      const readyBtn = this.rootElement.querySelector('#paddock-toggle-ready-btn') as HTMLButtonElement | null;
      if (readyBtn) {
        readyBtn.classList.toggle('is-ready', this.paddockIsLocalReady);
        readyBtn.textContent = this.paddockIsLocalReady ? 'READY' : 'READY UP';
      }
      const rosterListEl = this.rootElement.querySelector('#paddock-roster-list');
      if (rosterListEl) {
        rosterListEl.innerHTML = this.renderPaddockRosterItems();
      }
      const rosterCountEl = this.rootElement.querySelector('#paddock-roster-count');
      if (rosterCountEl) {
        rosterCountEl.textContent = `${this.paddockRoster.length} IN ROOM`;
      }
      const bannerEl = this.rootElement.querySelector('#paddock-ready-status-banner');
      if (bannerEl) {
        bannerEl.textContent = this.getReadyStatusSummary();
      }
      this.syncPaddockLaunchControls();
    }
  }

  private isPaddockLaunchReady(): boolean {
    return this.paddockRoster.length > 0 && this.paddockRoster.every((entry) =>
      entry.peerId === 'RSR-PACE-91' || entry.isReady
    );
  }

  private getPaddockFlowHint(): string {
    if (!this.paddockIsHost) return 'Ready up and wait for the host to start the session.';
    if (this.isPaddockLaunchReady()) return 'All drivers ready. Choose Qualifying or start the race.';
    return 'Waiting for every driver to ready up.';
  }

  private syncPaddockLaunchControls(): void {
    const canLaunch = this.isPaddockLaunchReady();
    const qualiBtn = this.rootElement.querySelector('#paddock-start-quali-btn') as HTMLButtonElement | null;
    const raceBtn = this.rootElement.querySelector('#paddock-start-race-btn') as HTMLButtonElement | null;
    const hintEl = this.rootElement.querySelector('#paddock-flow-hint');
    for (const button of [qualiBtn, raceBtn]) {
      if (!button) continue;
      button.disabled = !canLaunch;
      button.classList.toggle('ready-pulse', canLaunch);
      button.title = canLaunch ? '' : 'Waiting for every driver to ready up.';
    }
    if (hintEl) hintEl.textContent = this.getPaddockFlowHint();
  }

  private syncPaddockConfigUI(): void {
    const config = this.options.getLobbyConfig?.();
    if (!config) return;
    const visibility = this.rootElement.querySelector('.paddock-visibility-badge');
    if (visibility) {
      visibility.textContent = config.isPublic ? 'PUBLIC' : 'PRIVATE';
      visibility.classList.toggle('is-public', !!config.isPublic);
    }
    const circuit = this.rootElement.querySelector('#paddock-circuit-select') as HTMLSelectElement | null;
    if (circuit) circuit.value = config.circuit;
    const laps = this.rootElement.querySelector('#paddock-laps-display');
    if (laps) laps.textContent = `${config.lapCount} LAPS`;
    const collision = this.rootElement.querySelector('#paddock-collision-toggle') as HTMLButtonElement | null;
    if (collision) {
      collision.classList.toggle('is-active', config.collisionEnabled);
      collision.textContent = config.collisionEnabled ? 'CONTACT: ON' : 'GHOST: DEFAULT';
    }
    const publicButton = this.rootElement.querySelector('#paddock-public-toggle') as HTMLButtonElement | null;
    if (publicButton) {
      publicButton.classList.toggle('is-active', !!config.isPublic);
      publicButton.textContent = config.isPublic ? 'PUBLIC' : 'PRIVATE';
    }
  }

  private getReadyStatusSummary(): string {
    const total = this.paddockRoster.length;
    const readyCount = this.paddockRoster.filter((r) => r.isReady).length;
    if (total === 0) return 'WAITING FOR DRIVERS';
    if (readyCount === total) return `ALL ${total} READY`;
    return `${readyCount}/${total} READY`;
  }

  private renderHeaderActionsMarkup(): string {
    const dm = this.options.driverManager;
    const acc = dm?.getAccount();
    const tag = dm?.getDriverTag() || 'GUEST';
    const isGuest = dm?.isGuest() ?? true;
    const isDev = acc?.isDeveloper || isDeveloperTag(tag);
    const color = acc?.avatarColor || (isDev ? '#f59e0b' : '#dc2626');
    const wallet = dm?.getSocialState()?.wallet;
    const social = dm?.getSocialState();
    const icon = getCosmetic(social?.loadout.iconId);
    const badges = (social?.loadout.badgeIds || []).map((id) => getCosmetic(id)).filter(Boolean).slice(0, 3);

    return `
      <div id="menu-driver-passport-pill" class="menu-driver-pill" role="button" tabindex="0" title="Driver Account & Stats">
        <span class="menu-driver-avatar" style="background: ${escapeHtml(icon?.background || color)}; color: ${escapeHtml(icon?.accent || '#ffffff')};">${escapeHtml(icon?.glyph || tag.slice(0, 2).toUpperCase())}</span>
        <span class="menu-driver-tag">${escapeHtml(tag)}</span>
        ${badges.map((badge) => `<span class="menu-driver-mini-badge" title="${escapeHtml(badge!.name)}">${escapeHtml(badge!.glyph)}</span>`).join('')}
        ${isDev ? '<span class="dev-badge-xs">DEV</span>' : ''}
        ${isGuest ? '<button class="menu-claim-btn" id="header-claim-license-btn" type="button">SIGN IN</button>' : ''}
      </div>

      <div class="menu-wallet-pill" title="Driving credits and local test tokens">
        <span class="wallet-credits">C ${Number(wallet?.credits || 0).toLocaleString()}</span>
        <span class="wallet-tokens">T ${Number(wallet?.tokens || 0).toLocaleString()}</span>
      </div>

      ${this.viewMode === 'paddock' ? `
      <button id="menu-chat-btn" class="menu-icon-btn" type="button" title="Room Chat" aria-label="Room Chat">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z"></path><line x1="8" y1="9" x2="16" y2="9"></line><line x1="8" y1="13" x2="13" y2="13"></line></svg>
      </button>` : ''}

      <button id="menu-shop-btn" class="menu-icon-btn" type="button" title="Garage Shop" aria-label="Garage Shop">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h18l-2-5H5L3 9Z"></path><path d="M5 9v11h14V9"></path><path d="M9 20v-6h6v6"></path></svg>
      </button>

      ${isDev ? `
      <button id="menu-admin-btn" class="menu-icon-btn menu-admin-btn" type="button" title="Admin Dashboard" aria-label="Admin Dashboard">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"></path><path d="m9 12 2 2 4-4"></path></svg>
      </button>` : ''}

      <button id="menu-leaderboard-btn" class="menu-icon-btn" type="button" title="Leaderboards" aria-label="Leaderboards">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"></path>
          <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"></path>
          <path d="M4 22h16"></path>
          <path d="M10 14.66V17c0 .55-.45 1-1 1H7"></path>
          <path d="M14 14.66V17c0 .55.45 1 1 1h2"></path>
          <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"></path>
        </svg>
      </button>

      <button id="menu-settings-btn" class="menu-icon-btn" type="button" title="Settings" aria-label="Settings">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="3"></circle>
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1.01 1.44 1.09H21a2 2 0 1 1 0 4h-.09c-.65.08-1.18.49-1.51 1.09Z"></path>
        </svg>
      </button>
    `;
  }

  private renderLanding(): void {
    const activeLivery = PRESET_LIVERIES[this.selectedLiveryIndex] || PRESET_LIVERIES[0];
    const account = this.options.driverManager?.getAccount();
    const isDev = Boolean(account?.isDeveloper || isDeveloperTag(this.options.driverManager?.getDriverTag() || ''));

    this.rootElement.innerHTML = `
      <header class="menu-header">
        <div class="menu-brand">
          <span class="menu-logo-mark">FULL OF WATER</span>
          <span class="menu-brand-sep"></span>
          <span class="menu-model-tag">${escapeHtml(getCarContent(this.selectedCarId).shortName.toUpperCase())}</span>
        </div>

        <div class="menu-header-actions">
          ${this.renderHeaderActionsMarkup()}
        </div>
      </header>

      <div class="game-stage-row">
        <aside class="game-rail">
          <nav class="game-nav-list">
            <button id="landing-btn-sp" class="game-nav-btn game-nav-primary" type="button">
              <span class="game-nav-label">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg>
                <span>SINGLEPLAYER</span>
              </span>
              <span class="game-nav-meta">SOLO</span>
            </button>

            <button id="landing-btn-mp" class="game-nav-btn ${this.showMultiplayerDrawer ? 'is-open' : ''}" type="button">
              <span class="game-nav-label">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
                <span>MULTIPLAYER</span>
              </span>
              <span class="game-nav-meta">P2P</span>
            </button>

            ${
              this.showMultiplayerDrawer
                ? `
              <div class="mp-inline-drawer">
                <button id="mp-quick-create-btn" class="mp-create-btn" type="button">
                  CREATE PRIVATE ROOM
                </button>
                <div class="mp-join-row">
                  <input id="mp-quick-join-input" class="mp-join-input" type="text" maxlength="8" placeholder="ROOM CODE" value="${escapeHtml(this.joinRoomDraft)}" autocomplete="off" />
                  <button id="mp-quick-join-btn" class="mp-join-btn" type="button">JOIN</button>
                </div>
                <div class="mp-public-head">
                  <span>PUBLIC PADDOCKS</span>
                  <button id="mp-public-refresh-btn" class="mp-public-refresh" type="button">REFRESH</button>
                </div>
                <div id="mp-public-room-list" class="mp-public-room-list">
                  ${this.renderPublicRoomsMarkup()}
                </div>
                <button id="mp-advanced-lobby-btn" class="mp-advanced-link" type="button">ADVANCED P2P SETTINGS</button>
              </div>
            `
                : ''
            }

            <button id="landing-btn-lb" class="game-nav-btn" type="button">
              <span class="game-nav-label">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>
                <span>LEADERBOARDS</span>
              </span>
              <span class="game-nav-meta">TOP</span>
            </button>

            <button id="landing-btn-profile" class="game-nav-btn" type="button">
              <span class="game-nav-label">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                <span>PROFILE &amp; ACCOUNT</span>
              </span>
              <span class="game-nav-meta">${this.options.driverManager?.isGuest() ? 'GUEST' : 'PRO'}</span>
            </button>

            <button id="landing-btn-customize" class="game-nav-btn" type="button">
              <span class="game-nav-label">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 2.1 4.3L19 8l-3.5 3.4.8 4.8L12 14l-4.3 2.2.8-4.8L5 8l4.9-.7L12 3Z"></path></svg>
                <span>CUSTOMIZATION</span>
              </span>
              <span class="game-nav-meta">LOADOUT</span>
            </button>

            <button id="landing-btn-shop" class="game-nav-btn" type="button">
              <span class="game-nav-label">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h18l-2-5H5L3 9Z"></path><path d="M5 9v11h14V9"></path><path d="M9 20v-6h6v6"></path></svg>
                <span>GARAGE SHOP</span>
              </span>
              <span class="game-nav-meta">LOCAL</span>
            </button>

            ${isDev ? `
            <button id="landing-btn-admin" class="game-nav-btn game-nav-admin" type="button">
              <span class="game-nav-label">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"></path><path d="m9 12 2 2 4-4"></path></svg>
                <span>ADMIN DASHBOARD</span>
              </span>
              <span class="game-nav-meta">DEV</span>
            </button>` : ''}
          </nav>

          <div class="game-car-spec-chip">
            <span class="spec-livery-pip" style="background: linear-gradient(135deg, ${activeLivery.primaryColor} 50%, ${activeLivery.secondaryColor} 50%);"></span>
            <span class="spec-name">${activeLivery.name}</span>
            <span class="spec-num">#${this.selectedCarNumber}</span>
          </div>
        </aside>
      </div>

      <div class="showroom-viewport-hint">
        <span>DRAG TO ROTATE &bull; SCROLL TO ZOOM</span>
      </div>
    `;
  }

  private getFilteredCarIndices(): number[] {
    const out: number[] = [];
    for (let i = 0; i < CAR_CONTENT.length; i++) {
      const car = CAR_CONTENT[i];
      if (matchesCarFilter(car.class, car.category, this.carClassFilter)) {
        out.push(i);
      }
    }
    return out.length > 0 ? out : CAR_CONTENT.map((_, idx) => idx);
  }

  private getFilteredTracks(): TrackContent[] {
    const visible = this.getVisibleTracks();
    const filtered = visible.filter((track) => matchesTrackFilter(track, this.trackDisciplineFilter));
    return filtered.length > 0 ? filtered : visible;
  }

  private openTrackInspect(trackId: TrackMode): void {
    const scroller = this.rootElement.querySelector<HTMLElement>('#track-flashcard-scroller');
    if (scroller) {
      this.trackGalleryScrollLeft = scroller.scrollLeft;
    }
    this.updateTrackHologramPins([]);
    this.transitionView('forward', () => {
      this.selectedTrack = trackId;
      this.trackViewMode = 'inspect';
    });
  }

  private closeTrackInspect(): void {
    this.updateTrackHologramPins([]);
    this.transitionView('backward', () => {
      this.trackViewMode = 'gallery';
    });
  }

  private renderTrackCardVisual(track: TrackContent): string {
    if (track.mapAsset) {
      return `<img class="track-card-map-img" src="${escapeHtml(track.mapAsset)}" alt="${escapeHtml(track.name)} circuit layout" loading="lazy" draggable="false" />`;
    }
    return `
      <svg class="track-card-map-fallback" viewBox="0 0 200 124" aria-hidden="true">
        <rect x="2" y="2" width="196" height="120" rx="10" fill="none" stroke="rgba(255,255,255,0.08)" />
        <line x1="26" y1="62" x2="174" y2="62" stroke="#e2e8f0" stroke-width="4" stroke-linecap="round" />
        <circle cx="100" cy="62" r="24" fill="none" stroke="#94a3b8" stroke-width="2.5" stroke-dasharray="5 4" />
        <circle cx="42" cy="62" r="5" fill="#22c55e" stroke="#ffffff" stroke-width="2" />
      </svg>
    `;
  }

  private renderTrackFlashcard(item: TrackContent): string {
    const isSelected = item.id === this.selectedTrack;
    const disciplineLabel = item.devOnly ? `[DEV] ${item.discipline}` : item.discipline;
    return `
      <button
        class="track-flashcard ${isSelected ? 'is-selected' : ''}"
        type="button"
        data-track-inspect="${item.id}"
        style="--track-accent: ${item.accent};"
      >
        <div class="track-card-hero" style="background: ${item.gradient};">
          <div class="track-card-badges">
            <span class="track-card-discipline">${escapeHtml(disciplineLabel)}</span>
            ${
              isSelected
                ? `
                  <span class="track-card-selected-badge">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12"></polyline>
                    </svg>
                    <span>SELECTED</span>
                  </span>
                `
                : ''
            }
          </div>
          <div class="track-card-map-frame">
            ${this.renderTrackCardVisual(item)}
          </div>
        </div>

        <div class="track-card-body">
          <div class="track-card-title-block">
            <h2 class="track-card-name">${escapeHtml(item.name)}</h2>
            <p class="track-card-location">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"></path>
                <circle cx="12" cy="10" r="3"></circle>
              </svg>
              <span>${escapeHtml(item.location)} &bull; ${escapeHtml(item.country)}</span>
            </p>
          </div>

          <div class="track-card-specs">
            <div class="track-card-spec">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="6" cy="19" r="3"></circle>
                <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"></path>
                <circle cx="18" cy="5" r="3"></circle>
              </svg>
              <span>${escapeHtml(item.length)}</span>
            </div>
            <div class="track-card-spec">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="9 14 4 9 9 4"></polyline>
                <path d="M20 20v-7a4 4 0 0 0-4-4H4"></path>
              </svg>
              <span>${escapeHtml(item.corners)}</span>
            </div>
            <div class="track-card-spec">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m8 3 4 8 5-5 5 15H2L8 3z"></path>
              </svg>
              <span>${escapeHtml(item.elevation)}</span>
            </div>
          </div>

          <p class="track-card-desc">${escapeHtml(item.description)}</p>

          <div class="track-card-cta">
            <span>${isSelected ? 'REVEAL 3D MAP' : 'INSPECT 3D MAP'}</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="5" y1="12" x2="19" y2="12"></line>
              <polyline points="12 5 19 12 12 19"></polyline>
            </svg>
          </div>
        </div>
      </button>
    `;
  }

  private renderTrackGalleryView(): string {
    this.ensureValidSelectedTrack();
    const filteredTracks = this.getFilteredTracks();
    const selectedContent = getTrackContent(this.selectedTrack);

    return `
      <div class="sp-stage-view track-gallery-shell">
        <div class="track-gallery-header">
          <div class="track-gallery-heading">
            <span class="stage-eyebrow">01 / SELECT CIRCUIT</span>
            <h1>CHOOSE CIRCUIT</h1>
            <div class="track-gallery-selected-chip">
              <span class="selected-dot" style="background: ${selectedContent.accent};"></span>
              <span>ACTIVE: <strong>${escapeHtml(selectedContent.name.toUpperCase())}</strong> &bull; ${escapeHtml(selectedContent.length)}</span>
            </div>
          </div>

          <div class="track-gallery-actions">
            <div class="track-gallery-scroll-btns">
              <button class="track-gallery-scroll-btn" type="button" data-gallery-scroll="-1" aria-label="Scroll circuits left">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="15 18 9 12 15 6"></polyline>
                </svg>
              </button>
              <button class="track-gallery-scroll-btn" type="button" data-gallery-scroll="1" aria-label="Scroll circuits right">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="9 18 15 12 9 6"></polyline>
                </svg>
              </button>
            </div>

            <button id="stage-next-btn" class="stage-primary-btn" type="button">
              <span>NEXT: CAR</span>
              <span aria-hidden="true">&rarr;</span>
            </button>
          </div>
        </div>

        <div class="track-gallery-filters">
          <div class="track-filter-row" role="group" aria-label="Filter circuits by series">
            ${TRACK_DISCIPLINE_FILTERS.map((filter) => {
              const active = this.trackDisciplineFilter === filter;
              return `<button class="track-filter-pill ${active ? 'is-active' : ''}" type="button" data-track-filter="${filter}" aria-pressed="${active}">${filter}</button>`;
            }).join('')}
          </div>
          <span id="track-gallery-status" class="track-gallery-count" aria-live="polite">
            ${filteredTracks.length} CIRCUIT${filteredTracks.length === 1 ? '' : 'S'}
          </span>
        </div>

        <div
          id="studio-track-gallery"
          class="track-gallery-carousel"
          role="region"
          aria-roledescription="carousel"
          aria-label="Circuit flashcards"
        >
          <div id="track-flashcard-scroller" class="track-flashcard-scroller" tabindex="0">
            ${filteredTracks.map((item) => this.renderTrackFlashcard(item)).join('')}
          </div>
        </div>

        <div class="track-gallery-hint">
          <span>SWIPE OR SCROLL HORIZONTALLY TO BROWSE &bull; CLICK ANY CARD TO REVEAL 3D MAP</span>
        </div>
      </div>
    `;
  }

  private renderTrackInspectView(): string {
    this.ensureValidSelectedTrack();
    const tracks = this.getVisibleTracks();
    const activeIndex = Math.max(0, tracks.findIndex((item) => item.id === this.selectedTrack));
    const track = tracks[activeIndex];

    return `
      <div class="sp-stage-view track-stage-shell">
        <div class="track-stage-frame" aria-hidden="true"></div>

        <div id="track-hologram-labels" class="track-hologram-labels" aria-hidden="true">
          <svg id="track-hologram-svg" class="track-hologram-svg"></svg>
          <div id="track-pin-layer" class="track-pin-layer"></div>
        </div>

        <div class="track-editorial-top">
          <div class="track-editorial-identity">
            <span id="track-editorial-location" class="track-editorial-location">${escapeHtml(track.location.toUpperCase())} &bull; ${escapeHtml(track.country)}</span>
            <h1 id="track-editorial-title" class="track-editorial-title">${escapeHtml(track.name.toUpperCase())}</h1>
          </div>

          <div class="track-telemetry-strip">
            <div class="track-tel-cell">
              <span class="tel-label">LENGTH</span>
              <strong id="track-metric-length">${track.lengthKm.toFixed(3)} KM</strong>
            </div>
            <div class="track-tel-cell">
              <span class="tel-label">CORNERS</span>
              <strong id="track-metric-turns">${escapeHtml(track.corners.toUpperCase())}</strong>
            </div>
            <div class="track-tel-cell">
              <span class="tel-label">ELEVATION</span>
              <strong id="track-metric-elev">${escapeHtml(track.elevation.toUpperCase())}</strong>
            </div>
            <div class="track-tel-cell">
              <span class="tel-label">SERIES</span>
              <strong id="track-metric-disc">${escapeHtml(track.discipline.toUpperCase())}</strong>
            </div>
          </div>
        </div>

        <div class="track-cam-controls">
          <button id="track-rot-left" class="track-cam-btn" type="button" title="Rotate circuit left" aria-label="Rotate circuit left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
          </button>
          <button id="track-rot-right" class="track-cam-btn" type="button" title="Rotate circuit right" aria-label="Rotate circuit right">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>
          </button>
          <button id="track-motion-toggle" class="track-cam-btn is-toggle" type="button" aria-label="${this.isTrackMotionPaused ? 'Play track animation' : 'Pause track animation'}" title="${this.isTrackMotionPaused ? 'Play animation' : 'Pause animation'}">
            ${
              this.isTrackMotionPaused
                ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>'
                : '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>'
            }
          </button>
        </div>

        <div class="track-inspect-bar">
          <div class="track-inspect-bar-left">
            <button id="track-back-gallery-btn" class="stage-ghost-btn track-back-btn" type="button">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="19" y1="12" x2="5" y2="12"></line>
                <polyline points="12 19 5 12 12 5"></polyline>
              </svg>
              <span>ALL TRACKS</span>
            </button>

            <div class="track-dock-nav">
              <button class="track-dock-arrow" type="button" data-track-step="-1" aria-label="Previous circuit">&#8249;</button>
              <span id="track-inspect-counter" class="track-dock-counter">${String(activeIndex + 1).padStart(2, '0')} / ${String(tracks.length).padStart(2, '0')}</span>
              <button class="track-dock-arrow" type="button" data-track-step="1" aria-label="Next circuit">&#8250;</button>
            </div>
          </div>

          <p id="track-inspect-desc" class="track-inspect-desc">${escapeHtml(track.description)}</p>

          <button id="stage-next-btn" class="stage-primary-btn" type="button">
            <span>NEXT: CAR</span>
            <span aria-hidden="true">&rarr;</span>
          </button>
        </div>
      </div>
    `;
  }

  private renderCarCarousel(): string {
    const filteredIndices = this.getFilteredCarIndices();
    const car = CAR_CONTENT[this.carPreviewIndex] || CAR_CONTENT[0];
    const available = car.status === 'available';
    const selected = car.id === this.selectedCarId;

    return `
      <div id="studio-car-carousel" class="content-carousel car-carousel" role="region" aria-label="Car selection" tabindex="0" style="--content-accent: ${car.accent};">
        <div class="car-class-filter-row" role="tablist" aria-label="Car class filter">
          ${CAR_CLASS_FILTERS.map((cls) => `
            <button class="car-class-pill ${this.carClassFilter === cls ? 'is-active' : ''}" type="button" data-car-filter="${cls}">${cls}</button>
          `).join('')}
        </div>

        <div class="car-carousel-topline">
          <span>${escapeHtml(car.category)}</span>
          <span class="car-status ${available ? 'is-available' : 'is-development'}">${available ? 'READY' : 'PENDING'}</span>
        </div>
        <div class="car-carousel-identity">
          <span class="car-class-mark">${escapeHtml(car.class)}</span>
          <div>
            <h3>${escapeHtml(car.shortName)}</h3>
            <p>${car.year}</p>
          </div>
        </div>
        <div class="content-metrics">
          <span><strong>${car.powerPs} PS</strong>POWER</span>
          <span><strong>${car.weightKg} KG</strong>WEIGHT</span>
          <span><strong>${escapeHtml(car.class)}</strong>CLASS</span>
        </div>
        <div class="car-carousel-controls">
          <button class="content-carousel-arrow is-inline" type="button" data-car-step="-1" aria-label="Previous car">&#8249;</button>
          <div class="content-carousel-dots" role="tablist" aria-label="Cars">
            ${filteredIndices.map((index) => {
              const item = CAR_CONTENT[index];
              return `
                <button class="content-carousel-dot ${item.id === car.id ? 'is-active' : ''}" type="button" role="tab" aria-selected="${item.id === car.id}" data-car-dot="${index}" aria-label="${escapeHtml(item.name)}"></button>
              `;
            }).join('')}
          </div>
          <button class="content-carousel-arrow is-inline" type="button" data-car-step="1" aria-label="Next car">&#8250;</button>
        </div>
        <button class="car-select-btn ${selected ? 'is-selected' : ''}" type="button" data-car-select ${available ? '' : 'disabled'}>
          ${selected ? 'SELECTED' : available ? 'SELECT CAR' : 'AWAITING REAL GLB'}
        </button>
      </div>
    `;
  }

  private refreshTrackInspectDetails(): void {
    const tracks = this.getVisibleTracks();
    const activeIndex = Math.max(0, tracks.findIndex((item) => item.id === this.selectedTrack));
    const track = tracks[activeIndex];

    const titleEl = this.rootElement.querySelector('#track-editorial-title');
    if (titleEl) titleEl.textContent = track.name.toUpperCase();
    const locEl = this.rootElement.querySelector('#track-editorial-location');
    if (locEl) locEl.textContent = `${track.location.toUpperCase()} · ${track.country}`;
    const lenEl = this.rootElement.querySelector('#track-metric-length');
    if (lenEl) lenEl.textContent = `${track.lengthKm.toFixed(3)} KM`;
    const turnsEl = this.rootElement.querySelector('#track-metric-turns');
    if (turnsEl) turnsEl.textContent = track.corners.toUpperCase();
    const elevEl = this.rootElement.querySelector('#track-metric-elev');
    if (elevEl) elevEl.textContent = track.elevation.toUpperCase();
    const discEl = this.rootElement.querySelector('#track-metric-disc');
    if (discEl) discEl.textContent = track.discipline.toUpperCase();
    const counterEl = this.rootElement.querySelector('#track-inspect-counter');
    if (counterEl) counterEl.textContent = `${String(activeIndex + 1).padStart(2, '0')} / ${String(tracks.length).padStart(2, '0')}`;
    const descEl = this.rootElement.querySelector('#track-inspect-desc');
    if (descEl) descEl.textContent = track.description;
  }

  private refreshCarCarousel(): void {
    const mount = this.rootElement.querySelector('#studio-car-carousel');
    if (!mount) return;
    mount.outerHTML = this.renderCarCarousel();
    this.bindCarCarouselEvents();
  }

  private stepTrack(delta: number): void {
    const tracks = this.getVisibleTracks();
    const currentIndex = Math.max(0, tracks.findIndex((track) => track.id === this.selectedTrack));
    const nextIndex = (currentIndex + delta + tracks.length) % tracks.length;
    this.selectedTrack = tracks[nextIndex].id;
    this.updateTrackHologramPins([]);
    this.refreshTrackInspectDetails();
    this.options.onTrackPreviewChanged?.(this.selectedTrack);
  }

  private stepCar(delta: number): void {
    const filtered = this.getFilteredCarIndices();
    const currentPos = Math.max(0, filtered.indexOf(this.carPreviewIndex));
    const nextPos = (currentPos + delta + filtered.length) % filtered.length;
    this.carPreviewIndex = filtered[nextPos];
    this.refreshCarCarousel();
    const previewCar = CAR_CONTENT[this.carPreviewIndex];
    if (previewCar.status === 'available') {
      this.ensureCompatibleLiveryForVehicle(previewCar.id);
      this.updateCarSetupUI(previewCar.id);
    }
    this.options.onCarPreviewChanged?.(previewCar.id);
  }

  private syncGalleryScrollControls(scroller: HTMLElement): void {
    const gallery = this.rootElement.querySelector<HTMLElement>('#studio-track-gallery');
    const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const canLeft = scroller.scrollLeft > 2;
    const canRight = scroller.scrollLeft < maxScroll - 2;
    if (gallery) {
      gallery.classList.toggle('can-scroll-left', canLeft);
      gallery.classList.toggle('can-scroll-right', canRight);
    }
    const prevBtn = this.rootElement.querySelector<HTMLButtonElement>('[data-gallery-scroll="-1"]');
    const nextBtn = this.rootElement.querySelector<HTMLButtonElement>('[data-gallery-scroll="1"]');
    if (prevBtn) prevBtn.disabled = !canLeft;
    if (nextBtn) nextBtn.disabled = !canRight;
  }

  private bindTrackGalleryEvents(): void {
    const scroller = this.rootElement.querySelector<HTMLElement>('#track-flashcard-scroller');
    const reducedMotion =
      typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    if (scroller) {
      scroller.scrollLeft = this.trackGalleryScrollLeft;
      this.syncGalleryScrollControls(scroller);
      if (typeof requestAnimationFrame !== 'undefined') {
        requestAnimationFrame(() => this.syncGalleryScrollControls(scroller));
      }

      scroller.addEventListener(
        'scroll',
        () => {
          this.trackGalleryScrollLeft = scroller.scrollLeft;
          this.syncGalleryScrollControls(scroller);
        },
        { passive: true }
      );

      // Keep two-finger touchpad horizontal swiping (deltaX !== 0) 100% native while letting vertical mouse wheels pan horizontally
      scroller.addEventListener(
        'wheel',
        (event: WheelEvent) => {
          event.stopPropagation();
          if (event.deltaX === 0 && Math.abs(event.deltaY) > 0) {
            event.preventDefault();
            scroller.scrollLeft += event.deltaY;
          }
        },
        { passive: false }
      );

      let isMouseDragging = false;
      let dragStartX = 0;
      let dragStartScrollLeft = 0;
      let didDrag = false;

      scroller.addEventListener('pointerdown', (event: PointerEvent) => {
        if (event.pointerType !== 'mouse' || event.button !== 0) return;
        isMouseDragging = true;
        didDrag = false;
        dragStartX = event.clientX;
        dragStartScrollLeft = scroller.scrollLeft;
      });

      scroller.addEventListener('pointermove', (event: PointerEvent) => {
        if (!isMouseDragging) return;
        const dx = event.clientX - dragStartX;
        if (!didDrag && Math.abs(dx) > 6) {
          didDrag = true;
          scroller.classList.add('is-dragging');
        }
        if (didDrag) {
          scroller.scrollLeft = dragStartScrollLeft - dx;
        }
      });

      const endMouseDrag = () => {
        if (!isMouseDragging) return;
        isMouseDragging = false;
        scroller.classList.remove('is-dragging');
        if (didDrag) {
          setTimeout(() => {
            didDrag = false;
          }, 0);
        }
      };

      scroller.addEventListener('pointerup', endMouseDrag);
      scroller.addEventListener('pointercancel', endMouseDrag);
      scroller.addEventListener('pointerleave', endMouseDrag);

      scroller.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          const dir = event.key === 'ArrowRight' ? 1 : -1;
          scroller.scrollBy({ left: dir * 310, behavior: reducedMotion ? 'auto' : 'smooth' });
        }
      });

      scroller.querySelectorAll<HTMLButtonElement>('[data-track-inspect]').forEach((card) => {
        card.addEventListener('click', () => {
          if (didDrag) return;
          const trackId = card.dataset.trackInspect as TrackMode | undefined;
          const tracks = this.getVisibleTracks();
          if (!trackId || !tracks.some((item) => item.id === trackId)) return;
          this.openTrackInspect(trackId);
        });
      });

      this.rootElement.querySelectorAll<HTMLButtonElement>('[data-gallery-scroll]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const dir = Number(btn.dataset.galleryScroll) || 0;
          const stride = Math.max(300, Math.round(scroller.clientWidth * 0.65));
          scroller.scrollBy({ left: dir * stride, behavior: reducedMotion ? 'auto' : 'smooth' });
        });
      });
    }

    this.rootElement.querySelectorAll<HTMLButtonElement>('[data-track-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextFilter = btn.dataset.trackFilter || 'ALL';
        if (nextFilter === this.trackDisciplineFilter) return;
        this.trackDisciplineFilter = nextFilter;
        this.trackGalleryScrollLeft = 0;
        this.render();
        this.bindEvents();
      });
    });

    this.rootElement.querySelector('#stage-next-btn')?.addEventListener('click', () => {
      this.goToSingleplayerStage('car');
    });
  }

  private bindTrackInspectEvents(): void {
    this.rootElement.querySelector('#track-back-gallery-btn')?.addEventListener('click', () => {
      this.closeTrackInspect();
    });

    this.rootElement.querySelectorAll<HTMLButtonElement>('[data-track-step]').forEach((button) => {
      button.addEventListener('click', () => this.stepTrack(Number(button.dataset.trackStep) || 0));
    });

    this.rootElement.querySelector('#track-rot-left')?.addEventListener('click', () => {
      this.options.onTrackCameraControl?.('rotate_left');
    });
    this.rootElement.querySelector('#track-rot-right')?.addEventListener('click', () => {
      this.options.onTrackCameraControl?.('rotate_right');
    });

    const motionBtn = this.rootElement.querySelector<HTMLButtonElement>('#track-motion-toggle');
    motionBtn?.addEventListener('click', () => {
      this.isTrackMotionPaused = !this.isTrackMotionPaused;
      this.options.onTrackCameraControl?.('toggle_pause');
      motionBtn.setAttribute('aria-label', this.isTrackMotionPaused ? 'Play track animation' : 'Pause track animation');
      motionBtn.setAttribute('title', this.isTrackMotionPaused ? 'Play animation' : 'Pause animation');
      motionBtn.innerHTML = this.isTrackMotionPaused
        ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>'
        : '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
    });

    this.rootElement.querySelector('#stage-next-btn')?.addEventListener('click', () => {
      this.goToSingleplayerStage('car');
    });
  }

  private bindCarCarouselEvents(): void {
    const root = this.rootElement.querySelector<HTMLElement>('#studio-car-carousel');
    if (!root) return;

    root.querySelectorAll<HTMLButtonElement>('[data-car-filter]').forEach((button) => {
      button.addEventListener('click', () => {
        this.carClassFilter = button.dataset.carFilter || 'ALL';
        const filtered = this.getFilteredCarIndices();
        if (!filtered.includes(this.carPreviewIndex)) {
          this.carPreviewIndex = filtered[0] ?? 0;
        }
        this.refreshCarCarousel();
        const previewCar = CAR_CONTENT[this.carPreviewIndex];
        if (previewCar?.status === 'available') {
          this.ensureCompatibleLiveryForVehicle(previewCar.id);
          this.updateCarSetupUI(previewCar.id);
          this.options.onCarPreviewChanged?.(previewCar.id);
        }
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-car-step]').forEach((button) => {
      button.addEventListener('click', () => this.stepCar(Number(button.dataset.carStep) || 0));
    });
    root.querySelectorAll<HTMLButtonElement>('[data-car-dot]').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.dataset.carDot);
        if (!CAR_CONTENT[index]) return;
        this.carPreviewIndex = index;
        this.refreshCarCarousel();
        if (CAR_CONTENT[index].status === 'available') {
          this.ensureCompatibleLiveryForVehicle(CAR_CONTENT[index].id);
          this.updateCarSetupUI(CAR_CONTENT[index].id);
        }
        this.options.onCarPreviewChanged?.(CAR_CONTENT[index].id);
      });
    });
    root.querySelector<HTMLButtonElement>('[data-car-select]')?.addEventListener('click', () => {
      const car = CAR_CONTENT[this.carPreviewIndex];
      if (!car || car.status !== 'available') return;
      this.selectedCarId = car.id;
      this.ensureCompatibleLiveryForVehicle(car.id);
      this.refreshCarCarousel();
      this.options.onCarChanged?.(car.id);
    });
    root.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        this.stepCar(event.key === 'ArrowRight' ? 1 : -1);
      }
    });
  }

  private renderStageStepperMarkup(): string {
    const stages: { id: SingleplayerStage; num: string; label: string }[] = [
      { id: 'track', num: '01', label: 'TRACK' },
      { id: 'car', num: '02', label: 'CAR' },
      { id: 'session', num: '03', label: 'SESSION' },
    ];
    return `
      <nav class="stage-stepper" aria-label="Session setup steps">
        ${stages
          .map((s) => {
            const active = s.id === this.spStage;
            return `
              <button
                class="stage-step-btn ${active ? 'is-active' : ''}"
                type="button"
                data-sp-stage="${s.id}"
                ${active ? 'aria-current="step"' : ''}
              >
                <span class="stage-step-num">${s.num}</span>
                <span class="stage-step-label">${s.label}</span>
              </button>
            `;
          })
          .join('')}
      </nav>
    `;
  }

  private renderTrackStageView(): string {
    return this.trackViewMode === 'inspect' ? this.renderTrackInspectView() : this.renderTrackGalleryView();
  }

  private renderCarStageView(): string {
    const selectedCar = getCarContent(this.selectedCarId);
    const displayCar = CAR_CONTENT[this.carPreviewIndex]?.status === 'available' ? CAR_CONTENT[this.carPreviewIndex] : selectedCar;
    if (!isLiveryCompatibleWithVehicle(this.selectedLiveryIndex, displayCar.id, displayCar.class)) {
      this.selectedLiveryIndex = getDefaultLiveryIndexForVehicle(displayCar.id, displayCar.class);
      this.selectedCarNumber = PRESET_LIVERIES[this.selectedLiveryIndex]?.carNumber || this.selectedCarNumber;
    }
    const activeLivery = this.customLiveryActive
      ? buildCustomLiveryTheme(this.customLiveryConfig, displayCar.id, this.selectedCarNumber)
      : PRESET_LIVERIES[this.selectedLiveryIndex] || PRESET_LIVERIES[0];

    return `
      <div class="sp-stage-view game-stage-row car-stage-row">
        <aside class="studio-panel car-stage-panel">
          <div class="studio-scroll">
            <section class="studio-group">
              <div class="studio-group-head">
                <span>02 / CAR</span>
              </div>
              ${this.renderCarCarousel()}
            </section>

            <section class="studio-group">
              <div class="studio-group-head">
                <span>LIVERY &amp; NUMBER</span>
                <span id="menu-active-livery-name" class="studio-livery-label">${escapeHtml(activeLivery.name)}</span>
              </div>
              <div class="studio-livery-row">
                <div class="studio-swatches">
                  ${this.renderCompatibleSwatchesMarkup(displayCar.id, displayCar.class)}
                </div>
                <div class="studio-number-box">
                  <span>#</span>
                  <input type="text" id="custom-car-number-input" value="${escapeHtml(this.selectedCarNumber)}" maxlength="3" placeholder="80" autocomplete="off" />
                </div>
              </div>
              ${this.renderCustomLiveryStudioMarkup()}
            </section>

            <section class="studio-group">
              <div class="studio-group-head">
                <span>TYRE COMPOUND</span>
                <span class="studio-livery-label">VISUAL &amp; GRIP</span>
              </div>
              ${this.renderTyreCompoundRowMarkup(displayCar.id)}
            </section>

            <section class="studio-group">
              <div class="studio-group-head">
                <span>CAR SETUP</span>
                <span class="studio-livery-label">PRESETS &amp; ACC</span>
              </div>
              ${this.renderSetupEntryCardMarkup('menu-car-setup-btn', displayCar.id)}
            </section>
          </div>

          <div class="studio-footer stage-footer-split">
            <button id="stage-prev-btn" class="stage-ghost-btn" type="button">&larr; TRACK</button>
            <button id="stage-next-btn" class="stage-primary-btn" type="button">
              <span>NEXT: SESSION</span>
              <span aria-hidden="true">&rarr;</span>
            </button>
          </div>
        </aside>

        <div class="showroom-viewport-hint">
          <span>DRAG TO ROTATE CAR &bull; SCROLL TO ZOOM</span>
        </div>
      </div>
    `;
  }

  private getSessionSummaryText(): string {
    const isTimeTrial = this.selectedMode === 'time_attack';
    const weather = isTimeTrial ? 'clear' : this.selectedWeather;
    const timeOfDay = isTimeTrial ? 12.0 : this.selectedTimeOfDay;
    const timeLabel =
      timeOfDay <= 8.0 ? 'DAWN 06:30' : timeOfDay <= 16.5 ? 'DAY 12:00' : timeOfDay <= 21.0 ? 'SUNSET 19:30' : 'NIGHT 23:30';
    const weatherLabel = weather === 'heavy_rain' ? 'HEAVY RAIN' : weather === 'drizzle' ? 'DRIZZLE' : 'DRY';
    const modeLabel =
      this.selectedMode === 'time_attack' ? 'TIME TRIAL' : this.selectedMode === 'practice' ? 'PRACTICE' : `RACE · ${this.selectedLapCount} LAPS`;
    return `${modeLabel} · ${timeLabel} · ${weatherLabel}`;
  }

  private renderSessionStageView(): string {
    const track = getTrackContent(this.selectedTrack);
    const car = getCarContent(this.selectedCarId);
    const isTimeTrial = this.selectedMode === 'time_attack';
    const weather = isTimeTrial ? 'clear' : this.selectedWeather;
    const timeOfDay = isTimeTrial ? 12.0 : this.selectedTimeOfDay;

    return `
      <div class="sp-stage-view session-stage-shell">
        <div class="centered-stage-header">
          <span class="stage-eyebrow">03 / SESSION</span>
          <h1>RACE SETUP</h1>
        </div>

        <div class="session-control-stack">
          <div class="conditions-block">
            <div class="session-block-head">
              <span class="tel-label">MODE</span>
              ${
                this.selectedMode === 'quick_race'
                  ? `
                <div class="studio-stepper">
                  <button id="studio-laps-minus" class="stepper-btn" type="button" aria-label="Decrease laps">&minus;</button>
                  <span id="menu-lap-count-display">${this.selectedLapCount} LAPS</span>
                  <button id="studio-laps-plus" class="stepper-btn" type="button" aria-label="Increase laps">+</button>
                </div>
              `
                  : isTimeTrial
                    ? '<span class="conditions-lock-pill is-inline">RANKED · 12:00 DRY</span>'
                    : ''
              }
            </div>
            <div class="mode-card-grid session-mode-grid">
              <button class="mode-card session-mode-card ${this.selectedMode === 'quick_race' ? 'is-active' : ''}" data-mode-id="quick_race" type="button">
                <div class="mode-card-top">
                  <span class="mode-card-badge">5-LIGHT START</span>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
                </div>
                <h2>RACE</h2>
              </button>

              <button class="mode-card session-mode-card ${this.selectedMode === 'time_attack' ? 'is-active' : ''}" data-mode-id="time_attack" type="button">
                <div class="mode-card-top">
                  <span class="mode-card-badge is-ranked">RANKED</span>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5"/><path d="M9 2h6"/></svg>
                </div>
                <h2>TIME TRIAL</h2>
              </button>

              <button class="mode-card session-mode-card ${this.selectedMode === 'practice' ? 'is-active' : ''}" data-mode-id="practice" type="button">
                <div class="mode-card-top">
                  <span class="mode-card-badge">FREE RUN</span>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/></svg>
                </div>
                <h2>PRACTICE</h2>
              </button>
            </div>
          </div>

          <div class="conditions-block ${isTimeTrial ? 'is-locked' : ''}">
            <span class="tel-label">TIME</span>
            <div class="conditions-tile-row">
              <button class="condition-tile studio-pill ${timeOfDay === 6.5 ? 'is-active' : ''}" data-time="6.5" type="button" ${isTimeTrial ? 'disabled' : ''}>
                <strong>DAWN</strong>
                <small>06:30</small>
              </button>
              <button class="condition-tile studio-pill ${timeOfDay === 12.0 ? 'is-active' : ''}" data-time="12.0" type="button" ${isTimeTrial ? 'disabled' : ''}>
                <strong>DAY</strong>
                <small>12:00</small>
              </button>
              <button class="condition-tile studio-pill ${timeOfDay === 19.5 ? 'is-active' : ''}" data-time="19.5" type="button" ${isTimeTrial ? 'disabled' : ''}>
                <strong>SUNSET</strong>
                <small>19:30</small>
              </button>
              <button class="condition-tile studio-pill ${timeOfDay === 23.5 ? 'is-active' : ''}" data-time="23.5" type="button" ${isTimeTrial ? 'disabled' : ''}>
                <strong>NIGHT</strong>
                <small>23:30</small>
              </button>
            </div>
          </div>

          <div class="conditions-block ${isTimeTrial ? 'is-locked' : ''}">
            <span class="tel-label">WEATHER</span>
            <div class="conditions-tile-row">
              <button class="condition-tile studio-pill ${weather === 'clear' ? 'is-active' : ''}" data-weather="clear" type="button" ${isTimeTrial ? 'disabled' : ''}>
                <strong>DRY</strong>
                <small>OPTIMAL</small>
              </button>
              <button class="condition-tile studio-pill ${weather === 'drizzle' ? 'is-active' : ''}" data-weather="drizzle" type="button" ${isTimeTrial ? 'disabled' : ''}>
                <strong>DRIZZLE</strong>
                <small>DAMP</small>
              </button>
              <button class="condition-tile studio-pill ${weather === 'heavy_rain' ? 'is-active' : ''}" data-weather="heavy_rain" type="button" ${isTimeTrial ? 'disabled' : ''}>
                <strong>HEAVY RAIN</strong>
                <small>WET</small>
              </button>
            </div>
          </div>
        </div>

        <div class="launch-summary-dock">
          <div class="launch-summary-chips">
            <button class="launch-summary-chip" type="button" data-sp-stage="track">
              <span>TRACK</span>
              <strong>${escapeHtml(track.name.toUpperCase())}</strong>
            </button>
            <button class="launch-summary-chip" type="button" data-sp-stage="car">
              <span>CAR</span>
              <strong>${escapeHtml(car.shortName.toUpperCase())} #${escapeHtml(this.selectedCarNumber)}</strong>
            </button>
            <div class="launch-summary-chip is-static">
              <span>SESSION</span>
              <strong>${escapeHtml(this.getSessionSummaryText())}</strong>
            </div>
            <button class="launch-summary-chip" type="button" id="session-car-setup-btn">
              <span>CAR SETUP</span>
              <strong data-setup-summary-name>${escapeHtml(this.options.getActiveSetupSummary?.().name || 'DEFAULT')}</strong>
            </button>
          </div>

          <div class="launch-actions-row">
            <button id="stage-prev-btn" class="stage-ghost-btn" type="button">&larr; CAR</button>
            <button id="menu-start-btn" class="studio-drive-btn launch-drive-cta" type="button">
              <span>DRIVE</span>
              <span class="drive-kbd">ENTER</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private renderSingleplayerStudio(): void {
    let stageContent = '';
    if (this.spStage === 'track') {
      stageContent = this.renderTrackStageView();
    } else if (this.spStage === 'car') {
      stageContent = this.renderCarStageView();
    } else {
      stageContent = this.renderSessionStageView();
    }

    this.rootElement.innerHTML = `
      <header class="menu-header stage-header">
        <div class="menu-brand">
          <button id="wizard-home-btn" class="wizard-back-home-btn" type="button">&larr; MENU</button>
          <span class="menu-brand-sep"></span>
          ${this.renderStageStepperMarkup()}
        </div>

        <div class="menu-header-actions">
          ${this.renderHeaderActionsMarkup()}
        </div>
      </header>

      ${stageContent}
    `;
  }

  private renderPaddockRosterItems(): string {
    if (this.paddockRoster.length === 0) {
      return `<div class="paddock-roster-empty">Share room <strong>${this.paddockRoomCode}</strong> or copy invite link.</div>`;
    }

    return this.paddockRoster
      .map((driver) => {
        const liv = PRESET_LIVERIES[driver.liveryIndex] || PRESET_LIVERIES[0];
        let pillLabel = 'SYNC';
        let pillClass = '';
        if (driver.transportMode === 'local') {
          pillLabel = 'LOCAL';
        } else if (driver.transportMode === 'p2p' || driver.isConnected) {
          pillLabel = driver.rttMs > 0 ? `P2P ${Math.round(driver.rttMs)}ms` : 'P2P';
          pillClass = 'transport-p2p';
        } else if (driver.transportMode === 'relay') {
          pillLabel = 'RELAY';
          pillClass = 'transport-relay';
        }
        return `
          <div class="paddock-driver-card ${driver.isReady ? 'driver-card-ready' : 'driver-card-staging'}">
            <div class="driver-card-left">
              <span class="driver-livery-pip" style="background: linear-gradient(135deg, ${liv.primaryColor} 50%, ${liv.secondaryColor} 50%);"></span>
              <span class="driver-num-badge">#${escapeHtml(driver.carNumber)}</span>
              <span class="driver-name-text">${escapeHtml(driver.driverTag)}</span>
              ${driver.isHost ? '<span class="driver-crown-tag">HOST</span>' : ''}
            </div>
            <div class="driver-card-right">
              <span class="driver-ping-pill ${pillClass}">${pillLabel}</span>
              <span class="driver-ready-pill ${driver.isReady ? 'ready-true' : 'ready-false'}">
                ${driver.isReady ? 'READY' : 'WAIT'}
              </span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  private renderPaddock(): void {
    const activeLivery = PRESET_LIVERIES[this.selectedLiveryIndex] || PRESET_LIVERIES[0];
    const currentTag = this.options.driverManager?.getDriverTag() || 'GUEST';
    const lobbyCfg = this.options.getLobbyConfig?.() ?? {
      roomCode: this.paddockRoomCode,
      circuit: TrackMode.NORDSCHLEIFE,
      lapCount: 3,
      maxDrivers: 10,
      sessionStage: 'paddock',
      collisionEnabled: false,
      isPublic: false,
      startFormat: 'standing_f1_5lights',
    };

    this.rootElement.innerHTML = `
      <header class="menu-header">
        <div class="menu-brand">
          <button id="paddock-back-home-btn" class="wizard-back-home-btn" type="button">&larr; LEAVE</button>
          <span class="menu-brand-sep"></span>
          <span class="menu-model-tag paddock-room-tag">ROOM ${escapeHtml(this.paddockRoomCode)}</span>
          <span class="paddock-role-badge ${this.paddockIsHost ? 'is-host' : 'is-client'}">${this.paddockIsHost ? 'HOST' : 'DRIVER'}</span>
          <span class="paddock-visibility-badge ${lobbyCfg.isPublic ? 'is-public' : ''}">${lobbyCfg.isPublic ? 'PUBLIC' : 'PRIVATE'}</span>
        </div>

        <div class="menu-header-actions">
          ${this.renderHeaderActionsMarkup()}
        </div>
      </header>

      <div class="game-stage-row">
        <aside class="studio-panel">
          <div class="studio-scroll">
            <section class="studio-group paddock-invite-card">
              <div class="studio-group-head">
                <span>ROOM CODE</span>
                <span class="paddock-invite-visibility ${lobbyCfg.isPublic ? 'is-public' : ''}">${lobbyCfg.isPublic ? 'PUBLIC ROOM' : 'PRIVATE ROOM'}</span>
              </div>
              <div class="paddock-room-code-row">
                <strong id="paddock-room-code">${escapeHtml(this.paddockRoomCode)}</strong>
                <div class="paddock-invite-actions">
                  <button id="paddock-copy-code-btn" class="paddock-copy-btn" type="button">COPY CODE</button>
                  <button id="paddock-copy-link-btn" class="paddock-copy-btn" type="button">COPY INVITE LINK</button>
                </div>
              </div>
              <p class="paddock-invite-hint">Share this code with friends so they can join from the Multiplayer panel.</p>
            </section>

            <section class="studio-group">
              <div class="studio-group-head">
                <span>CALLSIGN</span>
                <span id="paddock-tag-feedback" class="studio-livery-label"></span>
              </div>
              <div class="paddock-callsign-row">
                <input type="text" id="paddock-driver-tag-input" class="paddock-tag-field" value="${escapeHtml(currentTag)}" maxlength="16" placeholder="CALLSIGN" autocomplete="off" />
                <button id="paddock-update-tag-btn" class="paddock-tag-btn" type="button">SET</button>
              </div>
            </section>

            <section class="studio-group">
              <div class="studio-group-head">
                <span>LIVERY</span>
                <span id="menu-active-livery-name" class="studio-livery-label">${activeLivery.name}</span>
              </div>
              <div class="studio-livery-row">
                <div class="studio-swatches">
                  ${this.renderCompatibleSwatchesMarkup(
                    (CAR_CONTENT[this.carPreviewIndex]?.status === 'available' ? CAR_CONTENT[this.carPreviewIndex] : getCarContent(this.selectedCarId)).id,
                    (CAR_CONTENT[this.carPreviewIndex]?.status === 'available' ? CAR_CONTENT[this.carPreviewIndex] : getCarContent(this.selectedCarId)).class
                  )}
                </div>
                <div class="studio-number-box">
                  <span>#</span>
                  <input type="text" id="custom-car-number-input" value="${escapeHtml(this.selectedCarNumber)}" maxlength="3" placeholder="80" autocomplete="off" />
                </div>
              </div>
            </section>

            <section class="studio-group">
              <div class="studio-group-head">
                <span>CAR SETUP</span>
                <span class="studio-livery-label">TRACK TUNE</span>
              </div>
              ${this.renderSetupEntryCardMarkup('paddock-car-setup-btn')}
            </section>

            ${
              this.paddockIsHost
                ? `
              <section class="studio-group">
                <div class="studio-group-head">
                  <span>RACE SETUP</span>
                  <div class="studio-stepper">
                    <button id="paddock-laps-minus" class="stepper-btn" type="button">&minus;</button>
                    <span id="paddock-laps-display">${lobbyCfg.lapCount} LAPS</span>
                    <button id="paddock-laps-plus" class="stepper-btn" type="button">+</button>
                  </div>
                </div>
                <select id="paddock-circuit-select" class="paddock-select">
                  ${this.getVisibleTracks().map(
                    (t) => `<option value="${t.id}" ${lobbyCfg.circuit === t.id ? 'selected' : ''}>${t.devOnly ? '[DEV] ' : ''}${t.name} (${t.length})</option>`
                  ).join('')}
                </select>
                <div class="studio-pill-row" style="margin-top: 8px;">
                  <button id="paddock-collision-toggle" class="studio-pill ${lobbyCfg.collisionEnabled ? 'is-active' : ''}" type="button">
                    ${lobbyCfg.collisionEnabled ? 'CONTACT: ON' : 'GHOST: DEFAULT'}
                  </button>
                  <button id="paddock-public-toggle" class="studio-pill ${lobbyCfg.isPublic ? 'is-active' : ''}" type="button">
                    ${lobbyCfg.isPublic ? 'PUBLIC' : 'PRIVATE'}
                  </button>
                  <button id="paddock-settings-btn" class="studio-pill" type="button">ADVANCED P2P</button>
                </div>
              </section>
            `
                : `
              <section class="studio-group">
                <div class="studio-group-head">
                  <span>LOBBY</span>
                  <button id="paddock-settings-btn" class="paddock-tag-btn" type="button">P2P DETAILS</button>
                </div>
                <div class="paddock-readonly-meta">
                  ${getTrackContent(lobbyCfg.circuit).name} &bull; ${lobbyCfg.lapCount} LAPS &bull; ${lobbyCfg.collisionEnabled ? 'CONTACT' : 'GHOST'} &bull; ${lobbyCfg.isPublic ? 'PUBLIC' : 'PRIVATE'}
                </div>
              </section>
            `
            }
          </div>
        </aside>
      </div>

      <div class="paddock-roster-panel">
        <div class="paddock-roster-header">
          <span class="roster-title">DRIVERS</span>
          <span id="paddock-roster-count" class="roster-count">${this.paddockRoster.length} IN ROOM</span>
        </div>
        <div id="paddock-roster-list" class="paddock-roster-list">
          ${this.renderPaddockRosterItems()}
        </div>
      </div>

      <div class="paddock-action-cluster">
        <div id="paddock-ready-status-banner" class="paddock-ready-status-banner">
          ${this.getReadyStatusSummary()}
        </div>
        <div id="paddock-flow-hint" class="paddock-flow-hint">${this.getPaddockFlowHint()}</div>
        <div class="paddock-action-buttons">
          <button id="paddock-toggle-ready-btn" class="paddock-ready-btn ${this.paddockIsLocalReady ? 'is-ready' : ''}" type="button">
            ${this.paddockIsLocalReady ? 'READY' : 'READY UP'}
          </button>
          ${
            this.paddockIsHost
              ? `
            <button id="paddock-start-quali-btn" class="paddock-launch-btn btn-quali ${this.isPaddockLaunchReady() ? 'ready-pulse' : ''}" type="button" ${this.isPaddockLaunchReady() ? '' : 'disabled'}>QUALIFYING</button>
            <button id="paddock-start-race-btn" class="paddock-launch-btn btn-race ${this.isPaddockLaunchReady() ? 'ready-pulse' : ''}" type="button" ${this.isPaddockLaunchReady() ? '' : 'disabled'}>START RACE</button>
          `
              : ''
          }
        </div>
      </div>
    `;
  }

  private bindHeaderAndModalEvents(): void {
    const passportPill = this.rootElement.querySelector('#menu-driver-passport-pill');
    passportPill?.addEventListener('click', () => {
      this.options.onOpenDriverProfile?.();
    });

    const headerClaimBtn = this.rootElement.querySelector('#header-claim-license-btn');
    headerClaimBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.options.onOpenDriverProfile?.();
    });

    const lbBtn = this.rootElement.querySelector('#menu-leaderboard-btn');
    lbBtn?.addEventListener('click', () => {
      this.options.onOpenLeaderboard?.();
    });

    this.rootElement.querySelector('#menu-chat-btn')?.addEventListener('click', () => {
      this.options.onOpenChat?.();
    });

    this.rootElement.querySelector('#menu-shop-btn')?.addEventListener('click', () => {
      this.options.onOpenShop?.();
    });

    this.rootElement.querySelector('#menu-admin-btn')?.addEventListener('click', () => {
      this.options.onOpenAdmin?.();
    });

    const settingsBtn = this.rootElement.querySelector('#menu-settings-btn');
    settingsBtn?.addEventListener('click', () => {
      this.options.onOpenSettings?.();
    });
  }

  private bindPaddockEvents(): void {
    this.bindHeaderAndModalEvents();

    const backBtn = this.rootElement.querySelector('#paddock-back-home-btn');
    backBtn?.addEventListener('click', () => {
      this.options.onLeavePaddock?.();
      this.viewMode = 'landing';
      this.render();
      this.bindEvents();
      this.notifyStageBackdrop();
    });

    const copyBtn = this.rootElement.querySelector('#paddock-copy-link-btn') as HTMLButtonElement | null;
    copyBtn?.addEventListener('click', () => {
      if (typeof window === 'undefined') return;
      const url = `${window.location.origin}/?room=${encodeURIComponent(this.paddockRoomCode)}`;
      navigator.clipboard
        ?.writeText(url)
        .then(() => {
          copyBtn.textContent = 'LINK COPIED';
          setTimeout(() => {
            copyBtn.textContent = 'COPY INVITE LINK';
          }, 1800);
        })
        .catch(() => {
          prompt('Share invite link:', url);
        });
    });

    const copyCodeBtn = this.rootElement.querySelector('#paddock-copy-code-btn') as HTMLButtonElement | null;
    copyCodeBtn?.addEventListener('click', () => {
      const code = this.paddockRoomCode;
      const showCopied = () => {
        if (!copyCodeBtn) return;
        copyCodeBtn.textContent = 'CODE COPIED';
        setTimeout(() => {
          copyCodeBtn.textContent = 'COPY CODE';
        }, 1800);
      };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(code).then(showCopied).catch(() => {
          prompt('Share room code:', code);
        });
      } else {
        prompt('Share room code:', code);
      }
    });

    const tagInput = this.rootElement.querySelector('#paddock-driver-tag-input') as HTMLInputElement | null;
    const tagBtn = this.rootElement.querySelector('#paddock-update-tag-btn') as HTMLButtonElement | null;
    const feedbackEl = this.rootElement.querySelector('#paddock-tag-feedback') as HTMLElement | null;

    const commitTagChange = () => {
      const raw = tagInput?.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || '';
      if (!raw || raw.length < 2) {
        if (feedbackEl) {
          feedbackEl.textContent = 'Min 2 chars';
          feedbackEl.style.color = '#f87171';
        }
        return;
      }
      if (tagInput) tagInput.value = raw;
      this.options.driverManager?.updateGuestIdentity(raw, raw, 'GLOBAL');
      this.options.onPaddockCustomization?.({
        liveryIndex: this.selectedLiveryIndex,
        carNumber: this.selectedCarNumber,
        driverTag: raw,
      });
      if (feedbackEl) {
        feedbackEl.textContent = 'SAVED';
        feedbackEl.style.color = '#34d399';
        setTimeout(() => {
          if (feedbackEl) feedbackEl.textContent = '';
        }, 2000);
      }
    };

    tagBtn?.addEventListener('click', commitTagChange);
    tagInput?.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Enter') commitTagChange();
      if (e.code === 'Escape') tagInput.blur();
    });
    tagInput?.addEventListener('keyup', (e) => e.stopPropagation());

    const swatches = this.rootElement.querySelectorAll('.livery-swatch-btn');
    swatches.forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-livery-idx') || '0', 10);
        this.selectLivery(idx);
        this.options.onPaddockCustomization?.({
          liveryIndex: this.selectedLiveryIndex,
          carNumber: this.selectedCarNumber,
          driverTag: this.options.driverManager?.getDriverTag() || 'RACER',
        });
      });
    });

    const numberInput = this.rootElement.querySelector('#custom-car-number-input') as HTMLInputElement | null;
    if (numberInput) {
      numberInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.code === 'Escape') numberInput.blur();
      });
      numberInput.addEventListener('keyup', (e) => e.stopPropagation());
      numberInput.addEventListener('input', () => {
        const clean = numberInput.value.replace(/[^0-9]/g, '').slice(0, 3);
        numberInput.value = clean;
        this.selectedCarNumber = clean || '80';
        this.options.onCarNumberChanged(this.selectedCarNumber);
        this.options.onPaddockCustomization?.({
          liveryIndex: this.selectedLiveryIndex,
          carNumber: this.selectedCarNumber,
          driverTag: this.options.driverManager?.getDriverTag() || 'RACER',
        });
      });
    }

    const circuitSel = this.rootElement.querySelector('#paddock-circuit-select') as HTMLSelectElement | null;
    circuitSel?.addEventListener('change', () => {
      this.options.onUpdateLobbyConfig?.({ circuit: circuitSel.value as TrackMode });
    });

    const lapsMinus = this.rootElement.querySelector('#paddock-laps-minus');
    const lapsPlus = this.rootElement.querySelector('#paddock-laps-plus');
    const lapsDisp = this.rootElement.querySelector('#paddock-laps-display');
    const adjustLaps = (delta: number) => {
      const current = this.options.getLobbyConfig?.().lapCount ?? 3;
      const next = Math.max(1, Math.min(25, current + delta));
      if (lapsDisp) lapsDisp.textContent = `${next} LAPS`;
      this.options.onUpdateLobbyConfig?.({ lapCount: next });
    };
    lapsMinus?.addEventListener('click', () => adjustLaps(-1));
    lapsPlus?.addEventListener('click', () => adjustLaps(1));

    const colBtn = this.rootElement.querySelector('#paddock-collision-toggle') as HTMLButtonElement | null;
    colBtn?.addEventListener('click', () => {
      const next = !(this.options.getLobbyConfig?.().collisionEnabled ?? false);
      colBtn.classList.toggle('is-active', next);
      colBtn.textContent = next ? 'CONTACT: ON' : 'GHOST: DEFAULT';
      this.options.onUpdateLobbyConfig?.({ collisionEnabled: next });
    });

    const publicBtn = this.rootElement.querySelector('#paddock-public-toggle') as HTMLButtonElement | null;
    publicBtn?.addEventListener('click', () => {
      const next = !(this.options.getLobbyConfig?.().isPublic ?? false);
      publicBtn.classList.toggle('is-active', next);
      publicBtn.textContent = next ? 'PUBLIC' : 'PRIVATE';
      this.options.onUpdateLobbyConfig?.({ isPublic: next });
    });

    const readyBtn = this.rootElement.querySelector('#paddock-toggle-ready-btn') as HTMLButtonElement | null;
    readyBtn?.addEventListener('click', () => {
      const nextState = this.options.onPaddockReadyToggle?.() ?? !this.paddockIsLocalReady;
      this.paddockIsLocalReady = nextState;
      if (readyBtn) {
        readyBtn.classList.toggle('is-ready', this.paddockIsLocalReady);
        readyBtn.textContent = this.paddockIsLocalReady ? 'READY' : 'READY UP';
      }
    });

    this.rootElement.querySelector('#paddock-start-quali-btn')?.addEventListener('click', () => {
      this.options.onPaddockStartQuali?.();
    });
    this.rootElement.querySelector('#paddock-start-race-btn')?.addEventListener('click', () => {
      this.options.onPaddockStartRace?.();
    });
    this.rootElement.querySelector('#paddock-settings-btn')?.addEventListener('click', () => {
      this.options.onOpenLobbySettings?.();
    });
    this.rootElement.querySelector('#paddock-car-setup-btn')?.addEventListener('click', () => {
      this.options.onOpenCarSetup?.();
    });
  }

  private bindEvents(): void {
    if (this.viewMode === 'paddock') {
      this.bindPaddockEvents();
      return;
    }

    this.bindHeaderAndModalEvents();

    if (this.viewMode === 'landing') {
      this.rootElement.querySelector('#landing-btn-sp')?.addEventListener('click', () => {
        this.goToSingleplayerStage('track');
      });

      this.rootElement.querySelector('#landing-btn-mp')?.addEventListener('click', () => {
        this.showMultiplayerDrawer = !this.showMultiplayerDrawer;
        this.render();
        this.bindEvents();
        if (this.showMultiplayerDrawer) void this.loadPublicRooms();
      });

      this.rootElement.querySelector('#mp-quick-create-btn')?.addEventListener('click', () => {
        if (this.options.onCreateMultiplayerRoom) {
          this.options.onCreateMultiplayerRoom();
        } else {
          this.options.onOpenMultiplayer();
        }
      });

      const joinInput = this.rootElement.querySelector('#mp-quick-join-input') as HTMLInputElement | null;
      const submitJoin = () => {
        const code = (joinInput?.value || '').trim().toUpperCase();
        if (code.length >= 4 && this.options.onJoinMultiplayerRoom) {
          this.options.onJoinMultiplayerRoom(code);
        } else {
          this.options.onOpenMultiplayer();
        }
      };
      joinInput?.addEventListener('input', () => {
        this.joinRoomDraft = joinInput.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
        joinInput.value = this.joinRoomDraft;
      });
      joinInput?.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.code === 'Enter') submitJoin();
        if (e.code === 'Escape') joinInput.blur();
      });
      joinInput?.addEventListener('keyup', (e) => e.stopPropagation());

      this.rootElement.querySelector('#mp-quick-join-btn')?.addEventListener('click', submitJoin);
      this.rootElement.querySelector('#mp-public-refresh-btn')?.addEventListener('click', () => {
        void this.loadPublicRooms();
      });
      this.rootElement.querySelectorAll('.mp-public-room[data-room-code]').forEach((button) => {
        button.addEventListener('click', () => {
          const code = button.getAttribute('data-room-code');
          if (code) this.options.onJoinMultiplayerRoom?.(code);
        });
      });
      this.rootElement.querySelector('#mp-advanced-lobby-btn')?.addEventListener('click', () => {
        this.options.onOpenMultiplayer();
      });

      this.rootElement.querySelector('#landing-btn-lb')?.addEventListener('click', () => {
        this.options.onOpenLeaderboard?.();
      });

      this.rootElement.querySelector('#landing-btn-profile')?.addEventListener('click', () => {
        this.options.onOpenDriverProfile?.();
      });

      this.rootElement.querySelector('#landing-btn-customize')?.addEventListener('click', () => {
        this.options.onOpenCustomization?.();
      });

      this.rootElement.querySelector('#landing-btn-shop')?.addEventListener('click', () => {
        this.options.onOpenShop?.();
      });

      this.rootElement.querySelector('#landing-btn-admin')?.addEventListener('click', () => {
        this.options.onOpenAdmin?.();
      });
      return;
    }

    // Singleplayer Staged Header & Stepper bindings
    this.rootElement.querySelector('#wizard-home-btn')?.addEventListener('click', () => {
      this.transitionView('backward', () => {
        this.viewMode = 'landing';
      });
    });

    this.rootElement.querySelectorAll<HTMLButtonElement>('[data-sp-stage]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.spStage as SingleplayerStage | undefined;
        if (target && SINGLEPLAYER_STAGE_ORDER.includes(target)) {
          this.goToSingleplayerStage(target);
        }
      });
    });

    if (this.spStage === 'track') {
      if (this.trackViewMode === 'inspect') {
        this.bindTrackInspectEvents();
      } else {
        this.bindTrackGalleryEvents();
      }
      return;
    }

    if (this.spStage === 'car') {
      this.bindCarCarouselEvents();
      this.bindLiveryAndCustomEvents(this.getDisplayedCarId());

      const numberInput = this.rootElement.querySelector('#custom-car-number-input') as HTMLInputElement | null;
      if (numberInput) {
        numberInput.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.code === 'Escape') numberInput.blur();
        });
        numberInput.addEventListener('keyup', (e) => e.stopPropagation());
        numberInput.addEventListener('input', () => {
          const clean = numberInput.value.replace(/[^0-9]/g, '').slice(0, 3);
          numberInput.value = clean;
          this.selectedCarNumber = clean || '80';
          this.options.onCarNumberChanged(this.selectedCarNumber);
        });
      }

      this.rootElement.querySelector('#stage-prev-btn')?.addEventListener('click', () => {
        this.goToSingleplayerStage('track');
      });
      this.rootElement.querySelector('#stage-next-btn')?.addEventListener('click', () => {
        this.goToSingleplayerStage('session');
      });
      this.rootElement.querySelector('#menu-car-setup-btn')?.addEventListener('click', () => {
        const preview = CAR_CONTENT[this.carPreviewIndex];
        if (preview && preview.status === 'available' && preview.id !== this.selectedCarId) {
          this.selectedCarId = preview.id;
          this.ensureCompatibleLiveryForVehicle(preview.id);
          this.refreshCarCarousel();
          this.options.onCarChanged?.(preview.id);
        }
        this.options.onOpenCarSetup?.();
      });
      return;
    }

    this.rootElement.querySelector('#session-car-setup-btn')?.addEventListener('click', () => {
      this.options.onOpenCarSetup?.();
    });

    // Stage 3: Unified Session Setup (Mode + Laps + Time + Weather + Drive)
    this.rootElement.querySelectorAll<HTMLButtonElement>('[data-mode-id]').forEach((card) => {
      card.addEventListener('click', () => {
        const modeId = card.dataset.modeId || 'quick_race';
        this.selectedMode = modeId;
        if (modeId === 'time_attack') {
          this.selectedWeather = 'clear';
          this.selectedTimeOfDay = 12.0;
        }
        this.render();
        this.bindEvents();
        this.notifyStageBackdrop();
      });
    });

    const lapsDisp = this.rootElement.querySelector('#menu-lap-count-display');
    const stepLaps = (delta: number) => {
      this.selectedLapCount = Math.max(1, Math.min(25, this.selectedLapCount + delta));
      if (lapsDisp) lapsDisp.textContent = `${this.selectedLapCount} LAPS`;
      this.syncConditionsSummaryChip();
    };
    this.rootElement.querySelector('#studio-laps-minus')?.addEventListener('click', () => stepLaps(-1));
    this.rootElement.querySelector('#studio-laps-plus')?.addEventListener('click', () => stepLaps(1));

    this.rootElement.querySelectorAll('.studio-pill[data-time]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedTimeOfDay = parseFloat(btn.getAttribute('data-time') || '12.0');
        this.rootElement.querySelectorAll('.studio-pill[data-time]').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        this.options.onConditionsPreviewChanged?.(this.selectedWeather, this.selectedTimeOfDay);
        this.syncConditionsSummaryChip();
      });
    });

    this.rootElement.querySelectorAll('.studio-pill[data-weather]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const w = btn.getAttribute('data-weather') as WeatherCondition;
        if (w) {
          this.selectedWeather = w;
          this.rootElement.querySelectorAll('.studio-pill[data-weather]').forEach((b) => b.classList.remove('is-active'));
          btn.classList.add('is-active');
          this.options.onConditionsPreviewChanged?.(this.selectedWeather, this.selectedTimeOfDay);
          this.syncConditionsSummaryChip();
        }
      });
    });

    this.rootElement.querySelector('#stage-prev-btn')?.addEventListener('click', () => {
      this.goToSingleplayerStage('car');
    });

    this.rootElement.querySelector('#menu-start-btn')?.addEventListener('click', () => {
      this.launchSelectedSession();
    });
  }

  private syncConditionsSummaryChip(): void {
    const el = this.rootElement.querySelector('.launch-summary-chip.is-static strong');
    if (el) el.textContent = this.getSessionSummaryText();
  }

  public updateDriverUI(): void {
    this.ensureValidSelectedTrack();
    this.render();
    this.bindEvents();
  }

  public updateWalletUI(): void {
    const dm = this.options.driverManager;
    const social = dm?.getSocialState();
    const wallet = social?.wallet;
    const credits = this.rootElement.querySelector('.wallet-credits');
    const tokens = this.rootElement.querySelector('.wallet-tokens');
    if (credits) credits.textContent = `C ${Number(wallet?.credits || 0).toLocaleString()}`;
    if (tokens) tokens.textContent = `T ${Number(wallet?.tokens || 0).toLocaleString()}`;

    const avatar = this.rootElement.querySelector<HTMLElement>('.menu-driver-avatar');
    const icon = getCosmetic(social?.loadout.iconId);
    const tag = dm?.getDriverTag() || 'GUEST';
    if (avatar) {
      avatar.style.background = icon?.background || dm?.getAccount()?.avatarColor || '#dc2626';
      avatar.style.color = icon?.accent || '#ffffff';
      avatar.textContent = icon?.glyph || tag.slice(0, 2).toUpperCase();
    }
    this.rootElement.querySelectorAll('.menu-driver-mini-badge').forEach((badge) => badge.remove());
    const tagElement = this.rootElement.querySelector('.menu-driver-tag');
    const badges = (social?.loadout.badgeIds || [])
      .map((id) => getCosmetic(id))
      .filter(Boolean)
      .slice(0, 3);
    for (const badge of badges) {
      const element = document.createElement('span');
      element.className = 'menu-driver-mini-badge';
      element.title = badge!.name;
      element.textContent = badge!.glyph;
      tagElement?.after(element);
    }
  }

  private syncCarNumberUI(updateInputField: boolean = true): void {
    if (updateInputField) {
      const input = this.rootElement.querySelector('#custom-car-number-input') as HTMLInputElement | null;
      if (input) input.value = this.selectedCarNumber;
    }
  }
}
