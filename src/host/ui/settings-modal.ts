import { EngineAudioSynth } from '../audio/engine-synth';
import {
  getUnitSystem,
  onUnitSystemChange,
  setUnitSystem,
  type UnitSystem,
} from '../../common/units';
import {
  GraphicsQualityPreset,
  GraphicsSettings,
  GraphicsSettingsManager,
  QUALITY_PRESET_PROFILES,
} from '../render/graphics-settings';

export interface SettingsGameplayState {
  manualTransmission: boolean;
  absEnabled: boolean;
  tcLevel: number;
  cameraMode: string;
  autoPitLimiter?: boolean;
}

export interface SettingsSessionInfo {
  title: string;
  detail: string;
  inRace: boolean;
  isMultiplayer: boolean;
}

export interface SettingsModalOptions {
  audio: EngineAudioSynth;
  graphicsSettings?: GraphicsSettingsManager;
  onGraphicsChange?: (settings: GraphicsSettings) => void;
  onGraphicsPresetChange?: (preset: GraphicsQualityPreset) => void;
  getGameplayState?: () => SettingsGameplayState;
  onToggleManualTransmission?: () => void;
  onSetAbsEnabled?: (enabled: boolean) => void;
  onSetTcLevel?: (level: number) => void;
  onToggleAutoPitLimiter?: () => void;
  onCycleCamera?: () => void;
  onRecenterCamera?: () => void;
  getSessionInfo?: () => SettingsSessionInfo;
  onRestartSession?: () => void;
  onLeaveSession?: () => void;
  onClose?: () => void;
}

type SettingsPage = 'display' | 'audio' | 'controls';

const PRESET_ORDER: readonly GraphicsQualityPreset[] = ['ultra', 'high', 'performance'];

const SETTINGS_PAGES: Array<{ id: SettingsPage; label: string; hint: string }> = [
  { id: 'display', label: 'DISPLAY', hint: 'Graphics & HUD' },
  { id: 'audio', label: 'AUDIO', hint: 'Mixer & volume' },
  { id: 'controls', label: 'CONTROLS', hint: 'Driving & assists' },
];

function getVolumeIconSvg(isMuted: boolean, masterPct: number): string {
  if (isMuted) {
    return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;
  }
  if (masterPct === 0) {
    return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon></svg>`;
  }
  return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export class SettingsModal {
  private container: HTMLElement;
  private modalEl: HTMLDialogElement;
  private audio: EngineAudioSynth;
  private graphicsSettings: GraphicsSettingsManager;
  private onGraphicsChange?: (settings: GraphicsSettings) => void;
  private onGraphicsPresetChange?: (preset: GraphicsQualityPreset) => void;
  private getGameplayState?: () => SettingsGameplayState;
  private onToggleManualTransmission?: () => void;
  private onSetAbsEnabled?: (enabled: boolean) => void;
  private onSetTcLevel?: (level: number) => void;
  private onToggleAutoPitLimiter?: () => void;
  private onCycleCamera?: () => void;
  private onRecenterCamera?: () => void;
  private getSessionInfo?: () => SettingsSessionInfo;
  private onRestartSession?: () => void;
  private onLeaveSession?: () => void;
  private onClose?: () => void;
  private isModalOpen = false;
  private activePage: SettingsPage = 'display';
  private leaveConfirmArmed = false;

  constructor(container: HTMLElement, options: SettingsModalOptions) {
    this.container = container;
    this.audio = options.audio;
    this.graphicsSettings = options.graphicsSettings ?? new GraphicsSettingsManager();
    this.onGraphicsChange = options.onGraphicsChange;
    this.onGraphicsPresetChange = options.onGraphicsPresetChange;
    this.getGameplayState = options.getGameplayState;
    this.onToggleManualTransmission = options.onToggleManualTransmission;
    this.onSetAbsEnabled = options.onSetAbsEnabled;
    this.onSetTcLevel = options.onSetTcLevel;
    this.onToggleAutoPitLimiter = options.onToggleAutoPitLimiter;
    this.onCycleCamera = options.onCycleCamera;
    this.onRecenterCamera = options.onRecenterCamera;
    this.getSessionInfo = options.getSessionInfo;
    this.onRestartSession = options.onRestartSession;
    this.onLeaveSession = options.onLeaveSession;
    this.onClose = options.onClose;

    this.modalEl = document.createElement('dialog') as HTMLDialogElement;
    this.modalEl.className = 'settings-modal-dialog';
    this.modalEl.id = 'settings-modal-backdrop';
    this.modalEl.setAttribute('closedby', 'any');
    this.modalEl.setAttribute('aria-labelledby', 'settings-title');
    this.container.appendChild(this.modalEl);

    this.bindDialogEvents();
    onUnitSystemChange(() => {
      if (this.isModalOpen) this.updateUnitsUI();
    });
    this.render();
  }

  public isOpen(): boolean {
    return this.isModalOpen;
  }

  public getGraphicsPreset(): GraphicsQualityPreset {
    return this.graphicsSettings.getSettings().qualityPreset;
  }

  public setGraphicsPreset(preset: GraphicsQualityPreset, notify = true): void {
    const updated = this.graphicsSettings.setQualityPreset(preset);
    this.updateGraphicsUI();
    if (notify) {
      this.onGraphicsChange?.(updated);
      this.onGraphicsPresetChange?.(preset);
    }
  }

  public open(): void {
    if (this.isModalOpen) return;
    this.isModalOpen = true;
    this.leaveConfirmArmed = false;
    this.render();
    this.bindContentEvents();

    if (typeof this.modalEl.showModal === 'function') {
      if (!this.modalEl.open) {
        this.modalEl.showModal();
      }
    } else {
      this.modalEl.style.display = 'flex';
    }
  }

  public close(): void {
    if (!this.isModalOpen) return;
    this.isModalOpen = false;
    this.leaveConfirmArmed = false;

    if (typeof this.modalEl.close === 'function' && this.modalEl.open) {
      this.modalEl.close();
    } else {
      this.modalEl.style.display = 'none';
    }
    this.onClose?.();
  }

  public toggle(): void {
    if (this.isModalOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  private bindDialogEvents(): void {
    this.modalEl.addEventListener('close', () => {
      this.modalEl.returnValue = '';
      if (this.isModalOpen) {
        this.isModalOpen = false;
        this.leaveConfirmArmed = false;
        this.onClose?.();
      }
    });

    this.modalEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Escape' || e.code === 'KeyV') {
        e.preventDefault();
        this.close();
      }
    });
    this.modalEl.addEventListener('keyup', (e) => {
      e.stopPropagation();
    });

    if (
      typeof HTMLDialogElement !== 'undefined' &&
      !('closedBy' in HTMLDialogElement.prototype)
    ) {
      const isOutside = (e: PointerEvent): boolean => {
        if (typeof this.modalEl.getBoundingClientRect !== 'function') return false;
        const r = this.modalEl.getBoundingClientRect();
        return (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        );
      };
      let pressedOutside = false;
      this.modalEl.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e as PointerEvent);
      });
      this.modalEl.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e as PointerEvent)) {
          this.close();
        }
        pressedOutside = false;
      });
    }
  }

  private render(): void {
    const s = this.audio.getSettings();
    const gfx = this.graphicsSettings.getSettings();
    const activeProfile = QUALITY_PRESET_PROFILES[gfx.qualityPreset];
    const renderScalePct = Math.round((gfx.renderScale ?? 1.0) * 100);
    const gameplay = this.getGameplayState?.() ?? {
      manualTransmission: false,
      absEnabled: true,
      tcLevel: 6,
      cameraMode: 'COCKPIT',
    };
    const session = this.getSessionInfo?.() ?? {
      title: 'SHOWROOM',
      detail: 'No active race session',
      inRace: false,
      isMultiplayer: false,
    };

    const masterPct = Math.round(s.masterVolume * 100);
    const enginePct = Math.round(s.engineVolume * 100);
    const transPct = Math.round(s.transmissionVolume * 100);
    const fxPct = Math.round(s.effectsVolume * 100);

    const presetButtonsHtml = PRESET_ORDER.map((presetKey) => {
      const cfg = QUALITY_PRESET_PROFILES[presetKey];
      const isActive = presetKey === gfx.qualityPreset;
      return `
        <button
          id="settings-gfx-${presetKey}"
          class="settings-preset-btn ${isActive ? 'is-active' : ''}"
          type="button"
          role="radio"
          aria-checked="${isActive ? 'true' : 'false'}"
          aria-pressed="${isActive ? 'true' : 'false'}"
          data-preset="${presetKey}"
          ${isActive ? 'autofocus' : ''}
        >
          <span class="settings-preset-name">${cfg.label}</span>
          <span class="settings-preset-sub">${cfg.subtitle}</span>
        </button>
      `;
    }).join('');

    const navHtml = SETTINGS_PAGES.map((page) => `
      <button
        id="settings-nav-${page.id}"
        class="settings-nav-btn ${this.activePage === page.id ? 'is-active' : ''}"
        type="button"
        data-settings-page="${page.id}"
        aria-current="${this.activePage === page.id ? 'page' : 'false'}"
      >
        <span>${page.label}</span>
        <small>${page.hint}</small>
      </button>
    `).join('');

    this.modalEl.innerHTML = `
      <div class="settings-modal-window">
        <header class="settings-modal-header">
          <div class="settings-header-title-wrap">
            <span class="settings-title-badge">UNIVERSAL SETTINGS</span>
            <h1 id="settings-title" class="settings-modal-title">SIMULATION MENU</h1>
          </div>
          <button class="settings-close-btn" id="settings-close-btn" aria-label="Close Settings" type="button">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </header>

        <div class="settings-modal-body">
          <nav class="settings-nav" aria-label="Settings categories">
            ${navHtml}
          </nav>

          <div class="settings-content">
            <section class="settings-page ${this.activePage === 'display' ? 'is-active' : ''}" data-settings-page-panel="display" aria-labelledby="settings-display-heading">
              <div class="settings-page-heading">
                <div>
                  <span class="settings-page-kicker">01 / DISPLAY</span>
                  <h2 id="settings-display-heading">GRAPHICS &amp; HUD</h2>
                </div>
                <span class="settings-val-badge" id="settings-preset-badge">${activeProfile.label}</span>
              </div>

              <section class="settings-card settings-card-graphics" aria-labelledby="settings-gfx-heading">
                <div class="settings-card-header">
                  <div>
                    <span id="settings-gfx-heading" class="settings-card-title">GRAPHICS QUALITY PRESET</span>
                    <span class="settings-card-desc" id="settings-graphics-summary">${activeProfile.summary}</span>
                  </div>
                </div>
                <div class="settings-graphics-grid" role="radiogroup" aria-labelledby="settings-gfx-heading">
                  ${presetButtonsHtml}
                </div>
                <div class="settings-onboard-row">
                  <div>
                    <span class="settings-card-title">RENDER SCALE</span>
                    <span class="settings-card-desc">Resolution multiplier (lower for locked 120 FPS on heavy scenes)</span>
                  </div>
                  <div class="settings-val-actions">
                    <span class="settings-val-badge" id="settings-renderscale-val">${renderScalePct}%</span>
                    <input
                      type="range"
                      id="settings-renderscale-slider"
                      class="sim-range-slider"
                      style="width: 120px"
                      min="70"
                      max="100"
                      step="5"
                      value="${renderScalePct}"
                      aria-label="Render Scale"
                    />
                  </div>
                </div>
                <div class="settings-onboard-row">
                  <div>
                    <span class="settings-card-title">NATIVE RETINA DPR</span>
                    <span class="settings-card-desc">Off caps DPR (1.0x–1.5x) for high FPS; toggle ON for native 2x HiDPI</span>
                  </div>
                  <button
                    id="settings-native-dpr-btn"
                    class="settings-toggle-btn ${gfx.useNativePixelRatio ? 'is-active' : ''}"
                    type="button"
                    aria-pressed="${gfx.useNativePixelRatio ? 'true' : 'false'}"
                  >${gfx.useNativePixelRatio ? 'NATIVE' : 'CAPPED'}</button>
                </div>
                <div class="settings-onboard-row">
                  <div>
                    <span class="settings-card-title">MEASUREMENT UNITS</span>
                    <span class="settings-card-desc">Speed, distance, elevation, temp &amp; tyre pressure (setup geometry stays metric)</span>
                  </div>
                  <div class="settings-unit-group" role="radiogroup" aria-label="Measurement units">
                    <button
                      id="settings-unit-metric"
                      class="settings-toggle-btn ${getUnitSystem() === 'metric' ? 'is-active' : ''}"
                      type="button"
                      role="radio"
                      aria-checked="${getUnitSystem() === 'metric' ? 'true' : 'false'}"
                      aria-pressed="${getUnitSystem() === 'metric' ? 'true' : 'false'}"
                      data-unit-system="metric"
                    >KM/H</button>
                    <button
                      id="settings-unit-imperial"
                      class="settings-toggle-btn ${getUnitSystem() === 'imperial' ? 'is-active' : ''}"
                      type="button"
                      role="radio"
                      aria-checked="${getUnitSystem() === 'imperial' ? 'true' : 'false'}"
                      aria-pressed="${getUnitSystem() === 'imperial' ? 'true' : 'false'}"
                      data-unit-system="imperial"
                    >MPH</button>
                  </div>
                </div>
                <div class="settings-onboard-row">
                  <div>
                    <span class="settings-card-title">CLEAN ONBOARD MODE [F9]</span>
                    <span class="settings-card-desc">Hide 2D telemetry HUD while keeping 3D steering LCD &amp; rear-view mirror</span>
                  </div>
                  <button
                    id="settings-clean-onboard-btn"
                    class="settings-toggle-btn ${gfx.cleanOnboardMode ? 'is-active' : ''}"
                    type="button"
                    aria-pressed="${gfx.cleanOnboardMode ? 'true' : 'false'}"
                  >${gfx.cleanOnboardMode ? 'ON' : 'OFF'}</button>
                </div>
              </section>

              <div class="settings-footer">
                <span class="settings-tip">Settings auto-save to browser storage. Press <strong>[ESC]</strong> to return.</span>
                <button id="settings-reset-defaults-btn" class="settings-btn-secondary" type="button">
                  RESET TO DEFAULTS
                </button>
              </div>
            </section>

            <section class="settings-page ${this.activePage === 'audio' ? 'is-active' : ''}" data-settings-page-panel="audio" aria-labelledby="settings-audio-heading">
              <div class="settings-page-heading">
                <div>
                  <span class="settings-page-kicker">02 / AUDIO</span>
                  <h2 id="settings-audio-heading">ENGINE &amp; MIXER</h2>
                </div>
              </div>

              <div class="settings-card settings-card-master">
                <div class="settings-card-header">
                  <div class="settings-label-wrap">
                    <span class="settings-card-icon ${s.isMuted ? 'is-muted' : ''}">${getVolumeIconSvg(s.isMuted, masterPct)}</span>
                    <div>
                      <span class="settings-card-title">MASTER VOLUME</span>
                      <span class="settings-card-desc">Overall acoustic simulation output across all audio channels</span>
                    </div>
                  </div>
                  <div class="settings-val-actions">
                    <span class="settings-val-badge ${s.isMuted ? 'val-muted' : ''}" id="settings-master-val">
                      ${s.isMuted ? 'MUTED' : `${masterPct}%`}
                    </span>
                    <button class="settings-mute-btn ${s.isMuted ? 'is-muted-active' : ''}" id="settings-mute-btn" type="button">
                      ${s.isMuted ? 'UNMUTE' : 'MUTE'}
                    </button>
                  </div>
                </div>
                <div class="settings-slider-row">
                  <input
                    type="range"
                    id="settings-master-slider"
                    class="sim-range-slider settings-slider-main"
                    min="0"
                    max="100"
                    value="${masterPct}"
                    step="1"
                    aria-label="Master Volume"
                  />
                </div>
              </div>

              <div class="settings-grid">
                <div class="settings-card">
                  <div class="settings-card-header">
                    <div>
                      <span class="settings-card-title">ENGINE COMBUSTION</span>
                      <span class="settings-card-desc">Recorded engine, revs and exhaust</span>
                    </div>
                    <span class="settings-val-badge" id="settings-engine-val">${enginePct}%</span>
                  </div>
                  <input
                    type="range"
                    id="settings-engine-slider"
                    class="sim-range-slider"
                    min="0"
                    max="100"
                    value="${enginePct}"
                    step="1"
                    aria-label="Engine Volume"
                  />
                </div>

                <div class="settings-card">
                  <div class="settings-card-header">
                    <div>
                      <span class="settings-card-title">GEARBOX &amp; DIFF WHINE</span>
                      <span class="settings-card-desc">Straight-cut spur gear meshing &amp; final drive whine</span>
                    </div>
                    <span class="settings-val-badge" id="settings-trans-val">${transPct}%</span>
                  </div>
                  <input
                    type="range"
                    id="settings-trans-slider"
                    class="sim-range-slider"
                    min="0"
                    max="100"
                    value="${transPct}"
                    step="1"
                    aria-label="Transmission Whine Volume"
                  />
                </div>

                <div class="settings-card">
                  <div class="settings-card-header">
                    <div>
                      <span class="settings-card-title">TIRES &amp; WIND EFFECTS</span>
                      <span class="settings-card-desc">Tire scrub, lockup squeal, high-speed wind buffeting</span>
                    </div>
                    <span class="settings-val-badge" id="settings-effects-val">${fxPct}%</span>
                  </div>
                  <input
                    type="range"
                    id="settings-effects-slider"
                    class="sim-range-slider"
                    min="0"
                    max="100"
                    value="${fxPct}"
                    step="1"
                    aria-label="Tire & Wind Effects Volume"
                  />
                </div>
              </div>
              <a class="settings-card-desc" href="/audio/credits.txt" target="_blank" rel="noopener">Engine recording credits</a>
            </section>

            <section class="settings-page ${this.activePage === 'controls' ? 'is-active' : ''}" data-settings-page-panel="controls" aria-labelledby="settings-controls-heading">
              <div class="settings-page-heading">
                <div>
                  <span class="settings-page-kicker">03 / CONTROLS</span>
                  <h2 id="settings-controls-heading">DRIVING &amp; ASSISTS</h2>
                </div>
              </div>

              <div class="settings-card">
                <div class="settings-card-header">
                  <div>
                    <span class="settings-card-title">TRANSMISSION</span>
                    <span class="settings-card-desc">Sequential keyboard gearbox with clutch, neutral, and standstill reverse</span>
                  </div>
                  <button
                    id="settings-manual-btn"
                    class="settings-toggle-btn ${gameplay.manualTransmission ? 'is-active' : ''}"
                    type="button"
                    aria-pressed="${gameplay.manualTransmission ? 'true' : 'false'}"
                  >${gameplay.manualTransmission ? 'MANUAL' : 'AUTO'}</button>
                </div>
                <div class="settings-control-inline">
                  <span><kbd>Q</kbd> Downshift</span>
                  <span><kbd>E</kbd> Upshift</span>
                  <span><kbd>SHIFT</kbd> Clutch</span>
                  <span><kbd>Z</kbd> Neutral</span>
                  <span><kbd>R</kbd> Reverse / recover</span>
                </div>
              </div>

              <div class="settings-card">
                <div class="settings-card-header">
                  <div>
                    <span class="settings-card-title">DRIVER ASSISTS</span>
                    <span class="settings-card-desc">Changes apply immediately to the active car</span>
                  </div>
                </div>
                <div class="settings-onboard-row">
                  <div>
                    <span class="settings-card-title">ANTI-LOCK BRAKING</span>
                    <span class="settings-card-desc">Prevent wheel lock under heavy braking</span>
                  </div>
                  <button
                    id="settings-abs-btn"
                    class="settings-toggle-btn ${gameplay.absEnabled ? 'is-active' : ''}"
                    type="button"
                    aria-pressed="${gameplay.absEnabled ? 'true' : 'false'}"
                  >${gameplay.absEnabled ? 'ON' : 'OFF'}</button>
                </div>
                <div class="settings-onboard-row">
                  <div>
                    <span class="settings-card-title">AUTO PIT LIMITER</span>
                    <span class="settings-card-desc">Throttle-cut speed limiter engages automatically in pit lane; off = manual [L]</span>
                  </div>
                  <button
                    id="settings-pit-limiter-btn"
                    class="settings-toggle-btn ${gameplay.autoPitLimiter ? 'is-active' : ''}"
                    type="button"
                    aria-pressed="${gameplay.autoPitLimiter ? 'true' : 'false'}"
                  >${gameplay.autoPitLimiter ? 'AUTO' : 'MANUAL [L]'}</button>
                </div>
                <div class="settings-onboard-row">
                  <div>
                    <span class="settings-card-title">TRACTION CONTROL</span>
                    <span class="settings-card-desc">0 = off, 10 = maximum intervention</span>
                  </div>
                  <div class="settings-val-actions">
                    <span class="settings-val-badge" id="settings-tc-val">${gameplay.tcLevel}</span>
                    <input
                      type="range"
                      id="settings-tc-slider"
                      class="sim-range-slider"
                      style="width: 140px"
                      min="0"
                      max="10"
                      step="1"
                      value="${gameplay.tcLevel}"
                      aria-label="Traction Control Level"
                    />
                  </div>
                </div>
              </div>

              <div class="settings-card">
                <div class="settings-card-header">
                  <div>
                    <span class="settings-card-title">CAMERA</span>
                    <span class="settings-card-desc">Current view: <strong id="settings-camera-mode">${escapeHtml(gameplay.cameraMode)}</strong></span>
                  </div>
                  <div class="settings-val-actions">
                    <button id="settings-camera-cycle-btn" class="settings-btn-secondary" type="button">CYCLE [C]</button>
                    <button id="settings-camera-recenter-btn" class="settings-btn-secondary" type="button">RECENTER [X]</button>
                  </div>
                </div>
              </div>

              <div class="settings-card">
                <div class="settings-card-header">
                  <div>
                    <span class="settings-card-title">KEYBOARD REFERENCE</span>
                    <span class="settings-card-desc">WASD driving, right-drag free look, and system shortcuts</span>
                  </div>
                </div>
                <div class="settings-control-grid">
                  <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Drive</span>
                  <span><kbd>SPACE</kbd> Handbrake / F1 Donuts</span>
                  <span><kbd>RMB</kbd> Free look</span>
                  <span><kbd>X</kbd> Recenter camera</span>
                  <span><kbd>C</kbd> Cycle camera</span>
                  <span><kbd>L</kbd> Pit limiter</span>
                  <span><kbd>F</kbd> Pit MFD</span>
                  <span><kbd>F2</kbd> Auto / manual</span>
                  <span><kbd>N</kbd> Radar mode</span>
                  <span><kbd>H</kbd> Headlights</span>
                  <span><kbd>/</kbd> Flash headlights ×3 (GT / prototypes)</span>
                  <span><kbd>F4</kbd> Performance</span>
                  <span><kbd>F9</kbd> Clean onboard</span>
                  <span><kbd>BACKSPACE</kbd> Restart (Time Trial)</span>
                  <span><kbd>ESC</kbd> Settings menu</span>
                </div>
              </div>
            </section>
          </div>
        </div>

        <footer class="settings-session-dock">
          <div class="settings-session-summary">
            <span class="settings-session-state ${session.inRace ? '' : 'is-showroom'}">${session.inRace ? 'ACTIVE' : 'SHOWROOM'}</span>
            <div class="settings-session-copy">
              <strong>${escapeHtml(session.title)}</strong>
              <span>${escapeHtml(session.detail)}</span>
              <small>${session.isMultiplayer
                ? 'Online session continues; driving input is suspended until you resume.'
                : session.inRace
                ? 'Session paused while this menu is open.'
                : 'No active race session.'}</small>
            </div>
          </div>
          <div class="settings-session-actions">
            <button id="settings-resume-btn" class="settings-btn-primary" type="button">RESUME</button>
            <button id="settings-restart-session-btn" class="settings-btn-secondary" type="button" ${session.inRace && !session.isMultiplayer && this.onRestartSession ? '' : 'disabled'}>
              RESTART SESSION
            </button>
            <button id="settings-leave-session-btn" class="settings-btn-danger" type="button" ${session.inRace && this.onLeaveSession ? '' : 'disabled'}>
              LEAVE SESSION
            </button>
          </div>
        </footer>
      </div>
    `;
  }

  private bindContentEvents(): void {
    const closeBtn = this.modalEl.querySelector('#settings-close-btn');
    closeBtn?.addEventListener('click', () => this.close());

    for (const page of SETTINGS_PAGES) {
      this.modalEl.querySelector(`#settings-nav-${page.id}`)?.addEventListener('click', () => {
        this.setActivePage(page.id);
      });
    }

    for (const presetKey of PRESET_ORDER) {
      const btn = this.modalEl.querySelector(`#settings-gfx-${presetKey}`) as HTMLButtonElement | null;
      if (!btn) continue;

      btn.addEventListener('click', () => {
        this.setGraphicsPreset(presetKey, true);
      });
      btn.addEventListener('keydown', (e) => {
        const key = (e as KeyboardEvent).code;
        if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'ArrowUp' && key !== 'ArrowDown') {
          return;
        }
        e.preventDefault();
        const curIdx = PRESET_ORDER.indexOf(presetKey);
        const dir = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
        const nextPreset = PRESET_ORDER[(curIdx + dir + PRESET_ORDER.length) % PRESET_ORDER.length];
        this.setGraphicsPreset(nextPreset, true);
        const nextEl = this.modalEl.querySelector(`#settings-gfx-${nextPreset}`) as HTMLButtonElement | null;
        nextEl?.focus?.();
      });
    }

    const renderScaleSlider = this.modalEl.querySelector('#settings-renderscale-slider') as HTMLInputElement | null;
    const renderScaleVal = this.modalEl.querySelector('#settings-renderscale-val') as HTMLElement | null;
    renderScaleSlider?.addEventListener('input', () => {
      const pct = parseInt(renderScaleSlider.value, 10);
      if (renderScaleVal) renderScaleVal.textContent = `${pct}%`;
      const updated = this.graphicsSettings.setRenderScale(pct / 100);
      this.onGraphicsChange?.(updated);
    });

    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-unit-system]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.unitSystem as UnitSystem | undefined;
        if (!next) return;
        setUnitSystem(next);
        this.updateUnitsUI();
      });
    });

    const nativeDprBtn = this.modalEl.querySelector('#settings-native-dpr-btn') as HTMLButtonElement | null;
    nativeDprBtn?.addEventListener('click', () => {
      const nextNative = !this.graphicsSettings.getSettings().useNativePixelRatio;
      const updated = this.graphicsSettings.setUseNativePixelRatio(nextNative);
      this.updateGraphicsUI();
      this.onGraphicsChange?.(updated);
    });

    const cleanOnboardBtn = this.modalEl.querySelector('#settings-clean-onboard-btn') as HTMLButtonElement | null;
    cleanOnboardBtn?.addEventListener('click', () => {
      const nextEnabled = this.graphicsSettings.toggleCleanOnboardMode();
      this.updateGraphicsUI();
      this.onGraphicsChange?.(this.graphicsSettings.getSettings());
      this.onGraphicsPresetChange?.(this.graphicsSettings.getSettings().qualityPreset);
      if (cleanOnboardBtn) {
        cleanOnboardBtn.textContent = nextEnabled ? 'ON' : 'OFF';
      }
    });

    const masterSlider = this.modalEl.querySelector('#settings-master-slider') as HTMLInputElement;
    const masterVal = this.modalEl.querySelector('#settings-master-val') as HTMLElement;
    masterSlider?.addEventListener('input', () => {
      const val = parseInt(masterSlider.value, 10);
      if (masterVal) masterVal.textContent = `${val}%`;
      this.audio.setSettings({ masterVolume: val / 100, isMuted: false });
      this.updateMuteButtonUI(false);
    });

    const muteBtn = this.modalEl.querySelector('#settings-mute-btn') as HTMLButtonElement;
    muteBtn?.addEventListener('click', () => {
      const isMuted = this.audio.toggleMute();
      this.updateMuteButtonUI(isMuted);
    });

    const engineSlider = this.modalEl.querySelector('#settings-engine-slider') as HTMLInputElement;
    const engineVal = this.modalEl.querySelector('#settings-engine-val') as HTMLElement;
    engineSlider?.addEventListener('input', () => {
      const val = parseInt(engineSlider.value, 10);
      if (engineVal) engineVal.textContent = `${val}%`;
      this.audio.setSettings({ engineVolume: val / 100 });
    });

    const transSlider = this.modalEl.querySelector('#settings-trans-slider') as HTMLInputElement;
    const transVal = this.modalEl.querySelector('#settings-trans-val') as HTMLElement;
    transSlider?.addEventListener('input', () => {
      const val = parseInt(transSlider.value, 10);
      if (transVal) transVal.textContent = `${val}%`;
      this.audio.setSettings({ transmissionVolume: val / 100 });
    });

    const effectsSlider = this.modalEl.querySelector('#settings-effects-slider') as HTMLInputElement;
    const effectsVal = this.modalEl.querySelector('#settings-effects-val') as HTMLElement;
    effectsSlider?.addEventListener('input', () => {
      const val = parseInt(effectsSlider.value, 10);
      if (effectsVal) effectsVal.textContent = `${val}%`;
      this.audio.setSettings({ effectsVolume: val / 100 });
    });

    const manualBtn = this.modalEl.querySelector('#settings-manual-btn') as HTMLButtonElement | null;
    manualBtn?.addEventListener('click', () => {
      this.onToggleManualTransmission?.();
      this.updateGameplayUI();
    });

    const absBtn = this.modalEl.querySelector('#settings-abs-btn') as HTMLButtonElement | null;
    absBtn?.addEventListener('click', () => {
      const current = this.getGameplayState?.().absEnabled ?? true;
      this.onSetAbsEnabled?.(!current);
      this.updateGameplayUI();
    });

    const pitLimBtn = this.modalEl.querySelector('#settings-pit-limiter-btn') as HTMLButtonElement | null;
    pitLimBtn?.addEventListener('click', () => {
      this.onToggleAutoPitLimiter?.();
      this.updateGameplayUI();
    });

    const tcSlider = this.modalEl.querySelector('#settings-tc-slider') as HTMLInputElement | null;
    const tcVal = this.modalEl.querySelector('#settings-tc-val') as HTMLElement | null;
    tcSlider?.addEventListener('input', () => {
      const level = parseInt(tcSlider.value, 10);
      if (tcVal) tcVal.textContent = String(level);
      this.onSetTcLevel?.(level);
    });

    this.modalEl.querySelector('#settings-camera-cycle-btn')?.addEventListener('click', () => {
      this.onCycleCamera?.();
      this.updateGameplayUI();
    });
    this.modalEl.querySelector('#settings-camera-recenter-btn')?.addEventListener('click', () => {
      this.onRecenterCamera?.();
    });

    this.modalEl.querySelector('#settings-resume-btn')?.addEventListener('click', () => this.close());
    this.modalEl.querySelector('#settings-restart-session-btn')?.addEventListener('click', () => {
      this.onRestartSession?.();
    });
    this.modalEl.querySelector('#settings-leave-session-btn')?.addEventListener('click', () => {
      const leaveBtn = this.modalEl.querySelector('#settings-leave-session-btn') as HTMLButtonElement | null;
      if (!this.leaveConfirmArmed) {
        this.leaveConfirmArmed = true;
        if (leaveBtn) leaveBtn.textContent = 'CONFIRM LEAVE';
        return;
      }
      this.onLeaveSession?.();
    });

    const resetBtn = this.modalEl.querySelector('#settings-reset-defaults-btn') as HTMLButtonElement;
    resetBtn?.addEventListener('click', () => {
      this.audio.setSettings({
        masterVolume: 0.60,
        engineVolume: 0.80,
        transmissionVolume: 0.50,
        effectsVolume: 0.70,
        isMuted: false,
      });
      const resetGfx = this.graphicsSettings.resetToDefaults();
      this.onGraphicsChange?.(resetGfx);
      this.onGraphicsPresetChange?.(resetGfx.qualityPreset);
      this.render();
      this.bindContentEvents();
    });
  }

  private setActivePage(page: SettingsPage): void {
    this.activePage = page;
    this.leaveConfirmArmed = false;
    for (const candidate of SETTINGS_PAGES) {
      const isActive = candidate.id === page;
      this.modalEl.querySelector(`#settings-nav-${candidate.id}`)?.classList.toggle('is-active', isActive);
      this.modalEl.querySelector(`#settings-nav-${candidate.id}`)?.setAttribute('aria-current', isActive ? 'page' : 'false');
      this.modalEl.querySelector(`[data-settings-page-panel="${candidate.id}"]`)?.classList.toggle('is-active', isActive);
    }
    const leaveBtn = this.modalEl.querySelector('#settings-leave-session-btn') as HTMLButtonElement | null;
    if (leaveBtn) leaveBtn.textContent = 'LEAVE SESSION';
  }

  private updateUnitsUI(): void {
    const active = getUnitSystem();
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-unit-system]').forEach((btn) => {
      const isActive = btn.dataset.unitSystem === active;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
  }

  private updateGraphicsUI(): void {
    const gfx = this.graphicsSettings.getSettings();
    const profile = QUALITY_PRESET_PROFILES[gfx.qualityPreset];

    const valBadge = this.modalEl.querySelector('#settings-preset-badge') as HTMLElement | null;
    if (valBadge) {
      valBadge.textContent = profile.label;
    }
    const summaryEl = this.modalEl.querySelector('#settings-graphics-summary') as HTMLElement | null;
    if (summaryEl) {
      summaryEl.textContent = profile.summary;
    }

    for (const presetKey of PRESET_ORDER) {
      const btn = this.modalEl.querySelector(`#settings-gfx-${presetKey}`) as HTMLButtonElement | null;
      if (!btn) continue;
      const isActive = gfx.qualityPreset === presetKey;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }

    const cleanBtn = this.modalEl.querySelector('#settings-clean-onboard-btn') as HTMLButtonElement | null;
    if (cleanBtn) {
      cleanBtn.textContent = gfx.cleanOnboardMode ? 'ON' : 'OFF';
      cleanBtn.classList.toggle('is-active', gfx.cleanOnboardMode);
      cleanBtn.setAttribute('aria-pressed', gfx.cleanOnboardMode ? 'true' : 'false');
    }
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-unit-system]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.unitSystem as UnitSystem | undefined;
        if (!next) return;
        setUnitSystem(next);
        this.updateUnitsUI();
      });
    });

    const nativeDprBtn = this.modalEl.querySelector('#settings-native-dpr-btn') as HTMLButtonElement | null;
    if (nativeDprBtn) {
      nativeDprBtn.textContent = gfx.useNativePixelRatio ? 'NATIVE' : 'CAPPED';
      nativeDprBtn.classList.toggle('is-active', gfx.useNativePixelRatio);
      nativeDprBtn.setAttribute('aria-pressed', gfx.useNativePixelRatio ? 'true' : 'false');
    }
    const renderScaleSlider = this.modalEl.querySelector('#settings-renderscale-slider') as HTMLInputElement | null;
    const renderScaleVal = this.modalEl.querySelector('#settings-renderscale-val') as HTMLElement | null;
    const scalePct = Math.round((gfx.renderScale ?? 1.0) * 100);
    if (renderScaleSlider) renderScaleSlider.value = String(scalePct);
    if (renderScaleVal) renderScaleVal.textContent = `${scalePct}%`;
  }

  private updateGameplayUI(): void {
    const gameplay = this.getGameplayState?.();
    if (!gameplay) return;

    const manualBtn = this.modalEl.querySelector('#settings-manual-btn') as HTMLButtonElement | null;
    if (manualBtn) {
      manualBtn.textContent = gameplay.manualTransmission ? 'MANUAL' : 'AUTO';
      manualBtn.classList.toggle('is-active', gameplay.manualTransmission);
      manualBtn.setAttribute('aria-pressed', gameplay.manualTransmission ? 'true' : 'false');
    }

    const absBtn = this.modalEl.querySelector('#settings-abs-btn') as HTMLButtonElement | null;
    if (absBtn) {
      absBtn.textContent = gameplay.absEnabled ? 'ON' : 'OFF';
      absBtn.classList.toggle('is-active', gameplay.absEnabled);
      absBtn.setAttribute('aria-pressed', gameplay.absEnabled ? 'true' : 'false');
    }

    const pitLimBtn = this.modalEl.querySelector('#settings-pit-limiter-btn') as HTMLButtonElement | null;
    if (pitLimBtn) {
      const autoPit = Boolean(gameplay.autoPitLimiter);
      pitLimBtn.textContent = autoPit ? 'AUTO' : 'MANUAL [L]';
      pitLimBtn.classList.toggle('is-active', autoPit);
      pitLimBtn.setAttribute('aria-pressed', autoPit ? 'true' : 'false');
    }

    const tcSlider = this.modalEl.querySelector('#settings-tc-slider') as HTMLInputElement | null;
    const tcVal = this.modalEl.querySelector('#settings-tc-val') as HTMLElement | null;
    if (tcSlider) tcSlider.value = String(gameplay.tcLevel);
    if (tcVal) tcVal.textContent = String(gameplay.tcLevel);

    const cameraMode = this.modalEl.querySelector('#settings-camera-mode') as HTMLElement | null;
    if (cameraMode) cameraMode.textContent = gameplay.cameraMode;
  }

  private updateMuteButtonUI(isMuted: boolean): void {
    const muteBtn = this.modalEl.querySelector('#settings-mute-btn') as HTMLButtonElement;
    const masterVal = this.modalEl.querySelector('#settings-master-val') as HTMLElement;
    const masterSlider = this.modalEl.querySelector('#settings-master-slider') as HTMLInputElement;
    const cardIcon = this.modalEl.querySelector('.settings-card-icon') as HTMLElement;

    if (muteBtn) {
      muteBtn.textContent = isMuted ? 'UNMUTE' : 'MUTE';
      muteBtn.classList.toggle('is-muted-active', isMuted);
    }
    if (masterVal) {
      if (isMuted) {
        masterVal.textContent = 'MUTED';
        masterVal.classList.add('val-muted');
      } else {
        const pct = masterSlider ? masterSlider.value : Math.round(this.audio.getSettings().masterVolume * 100);
        masterVal.textContent = `${pct}%`;
        masterVal.classList.remove('val-muted');
      }
    }
    if (cardIcon) {
      const pct = masterSlider ? parseInt(masterSlider.value, 10) : Math.round(this.audio.getSettings().masterVolume * 100);
      cardIcon.innerHTML = getVolumeIconSvg(isMuted, pct);
      cardIcon.classList.toggle('is-muted', isMuted);
    }
  }
}
