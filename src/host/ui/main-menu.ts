import QRCode from 'qrcode';
import { TrackMode, WeatherCondition } from '../../common/types';
import { PRESET_LIVERIES } from '../render/livery-system';
import { DriverManager } from '../auth/driver-manager';
import { isDeveloperTag } from '../../common/auth/driver-types';
import { LobbyConfig, PaddockRosterEntry, PublicRoomSummary } from '../net/webrtc-lobby';

export interface MainMenuOptions {
  onStartRace: (
    track: TrackMode,
    liveryIndex: number,
    carNumber: string,
    weather: WeatherCondition,
    timeOfDayHours: number,
    lapCount: number,
    mode: string
  ) => void;
  onLiveryChanged: (liveryIndex: number, carNumber: string) => void;
  onCarNumberChanged: (carNumber: string) => void;
  onOpenMultiplayer: () => void;
  onCreateMultiplayerRoom?: () => void;
  onJoinMultiplayerRoom?: (roomCode: string) => void;
  onRefreshPublicRooms?: () => Promise<PublicRoomSummary[]>;
  onUpdateLobbyConfig?: (patch: Partial<LobbyConfig>) => void;
  getLobbyConfig?: () => LobbyConfig;
  onOpenLeaderboard?: () => void;
  onOpenDriverProfile?: () => void;
  onOpenSettings?: () => void;
  driverManager?: DriverManager;
  onLeavePaddock?: () => void;
  onPaddockReadyToggle?: () => boolean;
  onPaddockStartQuali?: () => void;
  onPaddockStartRace?: () => void;
  onPaddockCustomization?: (cust: { liveryIndex: number; carNumber: string; driverTag: string }) => void;
  onOpenLobbySettings?: () => void;
}

interface TrackTileSpec {
  id: TrackMode;
  name: string;
  meta: string;
}

const TRACK_TILES: readonly TrackTileSpec[] = [
  { id: TrackMode.NORDSCHLEIFE, name: 'Nordschleife', meta: '20.8 KM' },
  { id: TrackMode.NURBURGRING_24H, name: '24h Gesamtkurs', meta: '25.4 KM' },
  { id: TrackMode.GP_STRECKE, name: 'GP-Strecke', meta: '5.1 KM' },
  { id: TrackMode.PROVING_GROUND, name: 'Proving Ground', meta: '6.0 KM' },
];

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export class MainMenu {
  private container: HTMLElement;
  private rootElement: HTMLElement;
  private options: MainMenuOptions;

  private viewMode: 'landing' | 'singleplayer' | 'paddock' = 'landing';
  private showMultiplayerDrawer = false;
  private joinRoomDraft = '';
  private publicRooms: PublicRoomSummary[] = [];
  private paddockRoomCode = '4821';
  private paddockIsHost = false;
  private paddockIsLocalReady = false;
  private paddockRoster: PaddockRosterEntry[] = [];

  private selectedTrack: TrackMode = TrackMode.NORDSCHLEIFE;
  private selectedLiveryIndex = 0;
  private selectedCarNumber: string = PRESET_LIVERIES[0].carNumber;
  private selectedMode = 'quick_race';
  private selectedLapCount = 3;
  private selectedWeather: WeatherCondition = 'clear';
  private selectedTimeOfDay: number = 19.5;

  private isPhoneConnected = false;
  private isQrModalOpen = false;

  constructor(container: HTMLElement, options: MainMenuOptions) {
    this.container = container;
    this.options = options;

    this.rootElement = document.createElement('div');
    this.rootElement.className = 'main-menu-root';
    this.container.appendChild(this.rootElement);

    this.render();
    this.bindEvents();
    void this.generateQrCode();
  }

  public setPhoneConnected(connected: boolean): void {
    this.isPhoneConnected = connected;
    const pill = this.rootElement.querySelector('#menu-qr-toggle-btn');
    if (pill) {
      pill.className = `menu-pill ${connected ? 'menu-pill-green' : 'menu-pill-standby'}`;
      const text = pill.querySelector('.status-text');
      if (text) text.textContent = connected ? 'WHEEL LINKED' : 'PHONE WHEEL';
    }
  }

  public getSelectedTrack(): TrackMode {
    return this.selectedTrack;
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

  public show(): void {
    this.rootElement.style.display = 'flex';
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
    this.selectedLiveryIndex = index;
    const liv = PRESET_LIVERIES[index];
    this.selectedCarNumber = liv.carNumber;
    this.options.onLiveryChanged(index, this.selectedCarNumber);

    const titleEl = this.rootElement.querySelector('#menu-active-livery-name');
    if (titleEl) titleEl.textContent = liv.name;

    const btns = this.rootElement.querySelectorAll('.livery-swatch-btn');
    btns.forEach((btn, i) => {
      btn.classList.toggle('livery-swatch-active', i === index);
    });

    this.syncCarNumberUI(true);
  }

  private render(): void {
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
  }

  private renderPublicRoomsMarkup(): string {
    if (this.publicRooms.length === 0) {
      return '<div class="mp-public-empty">No public paddocks right now. Create one and enable Public visibility.</div>';
    }
    return this.publicRooms
      .map((room) => {
        const track = TRACK_TILES.find((tile) => tile.id === room.circuit);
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
      this.syncPaddockConfigUI();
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
    return this.paddockRoster.length > 0 && this.paddockRoster.every((entry) => entry.isReady && entry.isConnected);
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

    return `
      <button id="menu-qr-toggle-btn" class="menu-pill ${this.isPhoneConnected ? 'menu-pill-green' : 'menu-pill-standby'}" type="button" title="Pair Phone Steering">
        <span class="status-dot"></span>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="7" y="2" width="10" height="20" rx="2"></rect>
          <line x1="12" y1="18" x2="12" y2="18.01"></line>
        </svg>
        <span class="status-text" id="menu-controller-status-text">${this.isPhoneConnected ? 'WHEEL LINKED' : 'PHONE WHEEL'}</span>
      </button>

      <div id="menu-driver-passport-pill" class="menu-driver-pill" role="button" tabindex="0" title="Driver Account & Stats">
        <span class="menu-driver-avatar" style="background-color: ${color};">${tag.slice(0, 2).toUpperCase()}</span>
        <span class="menu-driver-tag">${tag}</span>
        ${isDev ? '<span class="dev-badge-xs">DEV</span>' : ''}
        ${isGuest ? '<button class="menu-claim-btn" id="header-claim-license-btn" type="button">SIGN IN</button>' : ''}
      </div>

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

    this.rootElement.innerHTML = `
      <header class="menu-header">
        <div class="menu-brand">
          <span class="menu-logo-mark">FULL OF WATER</span>
          <span class="menu-brand-sep"></span>
          <span class="menu-model-tag">911 RSR-19</span>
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

      ${this.renderQrModalMarkup()}
    `;
  }

  private renderSingleplayerStudio(): void {
    const activeLivery = PRESET_LIVERIES[this.selectedLiveryIndex] || PRESET_LIVERIES[0];
    const isTimeTrial = this.selectedMode === 'time_attack';
    const activeWeather = isTimeTrial ? 'clear' : this.selectedWeather;
    const activeTime = isTimeTrial ? 12.0 : this.selectedTimeOfDay;

    this.rootElement.innerHTML = `
      <header class="menu-header">
        <div class="menu-brand">
          <button id="wizard-home-btn" class="wizard-back-home-btn" type="button">&larr; MENU</button>
          <span class="menu-brand-sep"></span>
          <span class="menu-title">SINGLEPLAYER</span>
        </div>

        <div class="menu-header-actions">
          ${this.renderHeaderActionsMarkup()}
        </div>
      </header>

      <div class="game-stage-row">
        <aside class="studio-panel">
          <div class="studio-scroll">
            <section class="studio-group">
              <div class="studio-group-head">
                <span>CIRCUIT</span>
              </div>
              <div class="studio-circuit-grid">
                ${TRACK_TILES.map(
                  (t) => `
                  <button class="studio-tile ${this.selectedTrack === t.id ? 'is-active' : ''}" data-track-id="${t.id}" type="button">
                    <span class="studio-tile-name">${t.name}</span>
                    <span class="studio-tile-meta">${t.meta}</span>
                  </button>
                `
                ).join('')}
              </div>
            </section>

            <section class="studio-group">
              <div class="studio-group-head">
                <span>SESSION</span>
                ${
                  this.selectedMode === 'quick_race'
                    ? `
                  <div class="studio-stepper">
                    <button id="studio-laps-minus" class="stepper-btn" type="button">&minus;</button>
                    <span id="menu-lap-count-display">${this.selectedLapCount} LAPS</span>
                    <button id="studio-laps-plus" class="stepper-btn" type="button">+</button>
                  </div>
                `
                    : ''
                }
              </div>
              <div class="studio-pill-row">
                <button class="studio-pill ${this.selectedMode === 'quick_race' ? 'is-active' : ''}" data-mode-id="quick_race" type="button">RACE</button>
                <button class="studio-pill ${this.selectedMode === 'time_attack' ? 'is-active' : ''}" data-mode-id="time_attack" type="button">TIME TRIAL</button>
                <button class="studio-pill ${this.selectedMode === 'practice' ? 'is-active' : ''}" data-mode-id="practice" type="button">PRACTICE</button>
              </div>
            </section>

            <section class="studio-group ${isTimeTrial ? 'is-locked' : ''}">
              <div class="studio-group-head">
                <span>CONDITIONS</span>
                ${isTimeTrial ? '<span class="studio-lock-note">RANKED: NOON DRY</span>' : ''}
              </div>
              <div class="studio-pill-row">
                <button class="studio-pill ${activeTime === 6.5 ? 'is-active' : ''}" data-time="6.5" type="button" ${isTimeTrial ? 'disabled' : ''}>DAWN</button>
                <button class="studio-pill ${activeTime === 12.0 ? 'is-active' : ''}" data-time="12.0" type="button" ${isTimeTrial ? 'disabled' : ''}>DAY</button>
                <button class="studio-pill ${activeTime === 19.5 ? 'is-active' : ''}" data-time="19.5" type="button" ${isTimeTrial ? 'disabled' : ''}>SUNSET</button>
                <button class="studio-pill ${activeTime === 23.5 ? 'is-active' : ''}" data-time="23.5" type="button" ${isTimeTrial ? 'disabled' : ''}>NIGHT</button>
              </div>
              <div class="studio-pill-row" style="margin-top: 6px;">
                <button class="studio-pill ${activeWeather === 'clear' ? 'is-active' : ''}" data-weather="clear" type="button" ${isTimeTrial ? 'disabled' : ''}>DRY</button>
                <button class="studio-pill ${activeWeather === 'drizzle' ? 'is-active' : ''}" data-weather="drizzle" type="button" ${isTimeTrial ? 'disabled' : ''}>DRIZZLE</button>
                <button class="studio-pill ${activeWeather === 'heavy_rain' ? 'is-active' : ''}" data-weather="heavy_rain" type="button" ${isTimeTrial ? 'disabled' : ''}>RAIN</button>
              </div>
            </section>

            <section class="studio-group">
              <div class="studio-group-head">
                <span>LIVERY</span>
                <span id="menu-active-livery-name" class="studio-livery-label">${activeLivery.name}</span>
              </div>
              <div class="studio-livery-row">
                <div class="studio-swatches">
                  ${PRESET_LIVERIES.map(
                    (liv, idx) => `
                    <button
                      class="livery-swatch-btn ${idx === this.selectedLiveryIndex ? 'livery-swatch-active' : ''}"
                      data-livery-idx="${idx}"
                      title="${liv.name}"
                      type="button"
                      style="background: linear-gradient(135deg, ${liv.primaryColor} 55%, ${liv.secondaryColor} 55%);"
                    ></button>
                  `
                  ).join('')}
                </div>
                <div class="studio-number-box">
                  <span>#</span>
                  <input type="text" id="custom-car-number-input" value="${escapeHtml(this.selectedCarNumber)}" maxlength="3" placeholder="80" autocomplete="off" />
                </div>
              </div>
            </section>
          </div>

          <div class="studio-footer">
            <button id="menu-start-btn" class="studio-drive-btn" type="button">
              <span>DRIVE</span>
              <span class="drive-kbd">ENTER</span>
            </button>
          </div>
        </aside>
      </div>

      <div class="showroom-viewport-hint">
        <span>DRAG TO ROTATE &bull; SCROLL TO ZOOM</span>
      </div>

      ${this.renderQrModalMarkup()}
    `;
  }

  private renderPaddockRosterItems(): string {
    if (this.paddockRoster.length === 0) {
      return `<div class="paddock-roster-empty">Share room <strong>${this.paddockRoomCode}</strong> or copy invite link.</div>`;
    }

    return this.paddockRoster
      .map((driver) => {
        const liv = PRESET_LIVERIES[driver.liveryIndex] || PRESET_LIVERIES[0];
        return `
          <div class="paddock-driver-card ${driver.isReady ? 'driver-card-ready' : 'driver-card-staging'}">
            <div class="driver-card-left">
              <span class="driver-livery-pip" style="background: linear-gradient(135deg, ${liv.primaryColor} 50%, ${liv.secondaryColor} 50%);"></span>
              <span class="driver-num-badge">#${escapeHtml(driver.carNumber)}</span>
              <span class="driver-name-text">${escapeHtml(driver.driverTag)}</span>
              ${driver.isHost ? '<span class="driver-crown-tag">HOST</span>' : ''}
            </div>
            <div class="driver-card-right">
              ${driver.rttMs > 0 ? `<span class="driver-ping-pill">${Math.round(driver.rttMs)}ms</span>` : ''}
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
                  ${PRESET_LIVERIES.map(
                    (liv, idx) => `
                    <button
                      class="livery-swatch-btn ${idx === this.selectedLiveryIndex ? 'livery-swatch-active' : ''}"
                      data-livery-idx="${idx}"
                      title="${liv.name}"
                      type="button"
                      style="background: linear-gradient(135deg, ${liv.primaryColor} 55%, ${liv.secondaryColor} 55%);"
                    ></button>
                  `
                  ).join('')}
                </div>
                <div class="studio-number-box">
                  <span>#</span>
                  <input type="text" id="custom-car-number-input" value="${escapeHtml(this.selectedCarNumber)}" maxlength="3" placeholder="80" autocomplete="off" />
                </div>
              </div>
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
                  ${TRACK_TILES.map(
                    (t) => `<option value="${t.id}" ${lobbyCfg.circuit === t.id ? 'selected' : ''}>${t.name} (${t.meta})</option>`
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
                  ${TRACK_TILES.find((t) => t.id === lobbyCfg.circuit)?.name || lobbyCfg.circuit} &bull; ${lobbyCfg.lapCount} LAPS &bull; ${lobbyCfg.collisionEnabled ? 'CONTACT' : 'GHOST'} &bull; ${lobbyCfg.isPublic ? 'PUBLIC' : 'PRIVATE'}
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

      ${this.renderQrModalMarkup()}
    `;
  }

  private renderQrModalMarkup(): string {
    const dm = this.options.driverManager;
    const tag = dm?.getDriverTag() || 'GUEST';
    const pairToken = dm?.getActivePairToken() || '------';

    return `
      <div id="menu-qr-modal" class="menu-modal-backdrop" style="display: ${this.isQrModalOpen ? 'flex' : 'none'};">
        <div class="menu-modal-card">
          <div class="modal-header">
            <h3>PHONE STEERING</h3>
            <button id="menu-qr-close-btn" class="modal-close-btn" aria-label="Close" type="button">&times;</button>
          </div>
          <p class="modal-desc">Scan QR code with your phone camera (Driver: <strong>${tag}</strong>)</p>
          <div class="qr-box">
            <canvas id="menu-qr-canvas"></canvas>
          </div>
          <div id="menu-qr-pin-wrap" style="text-align: center; margin: 10px 0 4px 0; font-size: 11px; color: #94a3b8;">
            PIN <strong id="menu-qr-pin-code" style="color: #fafafa; font-family: monospace; font-size: 16px; letter-spacing: 2px;">${pairToken}</strong>
          </div>
          <div id="menu-qr-url" class="modal-tip"></div>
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

    const settingsBtn = this.rootElement.querySelector('#menu-settings-btn');
    settingsBtn?.addEventListener('click', () => {
      this.options.onOpenSettings?.();
    });

    const qrToggleBtn = this.rootElement.querySelector('#menu-qr-toggle-btn');
    qrToggleBtn?.addEventListener('click', () => {
      if (this.isQrModalOpen) {
        this.closeQrModal();
      } else {
        this.openQrModal();
      }
    });

    const qrCloseBtn = this.rootElement.querySelector('#menu-qr-close-btn');
    qrCloseBtn?.addEventListener('click', () => {
      this.closeQrModal();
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
        feedbackEl.textContent = `SAVED`;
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

    // Host inline lobby settings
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
  }

  private bindEvents(): void {
    if (this.viewMode === 'paddock') {
      this.bindPaddockEvents();
      return;
    }

    this.bindHeaderAndModalEvents();

    if (this.viewMode === 'landing') {
      this.rootElement.querySelector('#landing-btn-sp')?.addEventListener('click', () => {
        this.viewMode = 'singleplayer';
        this.showMultiplayerDrawer = false;
        this.render();
        this.bindEvents();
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
      return;
    }

    // Singleplayer Studio bindings
    this.rootElement.querySelector('#wizard-home-btn')?.addEventListener('click', () => {
      this.viewMode = 'landing';
      this.render();
      this.bindEvents();
    });

    this.rootElement.querySelectorAll('.studio-tile[data-track-id]').forEach((tile) => {
      tile.addEventListener('click', () => {
        const trackId = tile.getAttribute('data-track-id') as TrackMode;
        if (trackId) {
          this.selectedTrack = trackId;
          this.rootElement.querySelectorAll('.studio-tile[data-track-id]').forEach((t) => t.classList.remove('is-active'));
          tile.classList.add('is-active');
        }
      });
    });

    this.rootElement.querySelectorAll('.studio-pill[data-mode-id]').forEach((pill) => {
      pill.addEventListener('click', () => {
        const modeId = pill.getAttribute('data-mode-id') || 'quick_race';
        this.selectedMode = modeId;
        if (modeId === 'time_attack') {
          this.selectedWeather = 'clear';
          this.selectedTimeOfDay = 12.0;
        }
        this.render();
        this.bindEvents();
      });
    });

    const lapsDisp = this.rootElement.querySelector('#menu-lap-count-display');
    const stepLaps = (delta: number) => {
      this.selectedLapCount = Math.max(1, Math.min(25, this.selectedLapCount + delta));
      if (lapsDisp) lapsDisp.textContent = `${this.selectedLapCount} LAPS`;
    };
    this.rootElement.querySelector('#studio-laps-minus')?.addEventListener('click', () => stepLaps(-1));
    this.rootElement.querySelector('#studio-laps-plus')?.addEventListener('click', () => stepLaps(1));

    this.rootElement.querySelectorAll('.studio-pill[data-time]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedTimeOfDay = parseFloat(btn.getAttribute('data-time') || '12.0');
        this.rootElement.querySelectorAll('.studio-pill[data-time]').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
      });
    });

    this.rootElement.querySelectorAll('.studio-pill[data-weather]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const w = btn.getAttribute('data-weather') as WeatherCondition;
        if (w) {
          this.selectedWeather = w;
          this.rootElement.querySelectorAll('.studio-pill[data-weather]').forEach((b) => b.classList.remove('is-active'));
          btn.classList.add('is-active');
        }
      });
    });

    this.rootElement.querySelectorAll('.livery-swatch-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-livery-idx') || '0', 10);
        this.selectLivery(idx);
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
      });
    }

    this.rootElement.querySelector('#menu-start-btn')?.addEventListener('click', () => {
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
        this.selectedMode
      );
    });
  }

  public openQrModal(): void {
    this.isQrModalOpen = true;
    const modal = this.rootElement.querySelector('#menu-qr-modal') as HTMLElement | null;
    if (modal) modal.style.display = 'flex';
    void this.generateQrCode();
  }

  public closeQrModal(): void {
    this.isQrModalOpen = false;
    const modal = this.rootElement.querySelector('#menu-qr-modal') as HTMLElement | null;
    if (modal) modal.style.display = 'none';
  }

  public isQrModalActive(): boolean {
    return this.isQrModalOpen;
  }

  public updateDriverUI(): void {
    this.render();
    this.bindEvents();
  }

  private syncCarNumberUI(updateInputField: boolean = true): void {
    if (updateInputField) {
      const input = this.rootElement.querySelector('#custom-car-number-input') as HTMLInputElement | null;
      if (input) input.value = this.selectedCarNumber;
    }
  }

  private async generateQrCode(): Promise<void> {
    const canvas = this.rootElement.querySelector('#menu-qr-canvas') as HTMLCanvasElement | null;
    const urlEl = this.rootElement.querySelector('#menu-qr-url');
    const pinEl = this.rootElement.querySelector('#menu-qr-pin-code');
    if (!canvas || typeof window === 'undefined') return;

    let controllerUrl = `${window.location.origin}/controller.html`;
    let hostIp = window.location.hostname;
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      try {
        const resp = await fetch('/api/network-info');
        if (resp.ok) {
          const info = await resp.json();
          if (info.controllerUrl) controllerUrl = info.controllerUrl;
          if (info.ip) hostIp = info.ip;
        }
      } catch {
        // fallback origin url
      }
    }

    if (this.options.driverManager) {
      const pairToken = await this.options.driverManager.startPairingSession(hostIp);
      if (pairToken) {
        if (pinEl) pinEl.textContent = pairToken;
        const separator = controllerUrl.includes('?') ? '&' : '?';
        controllerUrl += `${separator}pairToken=${pairToken}&driverTag=${encodeURIComponent(
          this.options.driverManager.getDriverTag()
        )}`;
      }
    }

    if (urlEl) {
      urlEl.innerHTML = `<a href="${controllerUrl}" target="_blank" rel="noopener" style="color: #fafafa; text-decoration: underline; font-family: monospace; word-break: break-all;">${controllerUrl}</a>`;
    }

    try {
      await QRCode.toCanvas(canvas, controllerUrl, {
        width: 180,
        margin: 1,
        color: {
          dark: '#09090b',
          light: '#ffffff',
        },
      });
    } catch (err) {
      console.error('Failed to generate Menu QR code:', err);
    }
  }
}
