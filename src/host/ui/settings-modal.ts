import { EngineAudioSynth } from '../audio/engine-synth';
import {
  GraphicsQualityPreset,
  GraphicsSettings,
  GraphicsSettingsManager,
  QUALITY_PRESET_PROFILES,
} from '../render/graphics-settings';

export interface SettingsModalOptions {
  audio: EngineAudioSynth;
  graphicsSettings?: GraphicsSettingsManager;
  onGraphicsChange?: (settings: GraphicsSettings) => void;
  onGraphicsPresetChange?: (preset: GraphicsQualityPreset) => void;
  onClose?: () => void;
}

const PRESET_ORDER: readonly GraphicsQualityPreset[] = ['ultra', 'high', 'performance'];

function getVolumeIconSvg(isMuted: boolean, masterPct: number): string {
  if (isMuted) {
    return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;
  }
  if (masterPct === 0) {
    return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon></svg>`;
  }
  return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
}

export class SettingsModal {
  private container: HTMLElement;
  private modalEl: HTMLDialogElement;
  private audio: EngineAudioSynth;
  private graphicsSettings: GraphicsSettingsManager;
  private onGraphicsChange?: (settings: GraphicsSettings) => void;
  private onGraphicsPresetChange?: (preset: GraphicsQualityPreset) => void;
  private onClose?: () => void;
  private isModalOpen = false;

  constructor(container: HTMLElement, options: SettingsModalOptions) {
    this.container = container;
    this.audio = options.audio;
    this.graphicsSettings = options.graphicsSettings ?? new GraphicsSettingsManager();
    this.onGraphicsChange = options.onGraphicsChange;
    this.onGraphicsPresetChange = options.onGraphicsPresetChange;
    this.onClose = options.onClose;

    this.modalEl = document.createElement('dialog') as HTMLDialogElement;
    this.modalEl.className = 'settings-modal-dialog';
    this.modalEl.id = 'settings-modal-backdrop';
    this.modalEl.setAttribute('closedby', 'any');
    this.modalEl.setAttribute('aria-labelledby', 'settings-title');
    this.container.appendChild(this.modalEl);

    this.bindDialogEvents();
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
        this.onClose?.();
      }
    });

    // Contain all keyboard events inside settings modal so driving/menu hotkeys never fire underneath
    this.modalEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'KeyV') {
        e.preventDefault();
        this.close();
      }
    });
    this.modalEl.addEventListener('keyup', (e) => {
      e.stopPropagation();
    });

    // Progressive fallback for browsers without native <dialog closedby="any"> (e.g. Safari)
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

    this.modalEl.innerHTML = `
      <div class="settings-modal-window">
        <header class="settings-modal-header">
          <div class="settings-header-title-wrap">
            <span class="settings-title-badge">GRAPHICS &amp; AUDIO ENGINE</span>
            <h1 id="settings-title" class="settings-modal-title">SIMULATION SETTINGS</h1>
          </div>
          <button class="settings-close-btn" id="settings-close-btn" aria-label="Close Settings" type="button">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </header>

        <div class="settings-modal-body">
          <!-- Graphics Quality Preset Card -->
          <section class="settings-card settings-card-graphics" aria-labelledby="settings-gfx-heading">
            <div class="settings-card-header">
              <div>
                <span id="settings-gfx-heading" class="settings-card-title">GRAPHICS QUALITY PRESET</span>
                <span class="settings-card-desc" id="settings-graphics-summary">${activeProfile.summary}</span>
              </div>
              <span class="settings-val-badge" id="settings-preset-badge">${activeProfile.label}</span>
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

          <div class="settings-section-divider">
            <span>AUDIO &amp; MIXER</span>
          </div>

          <!-- Master Volume Card -->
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

          <!-- Channel Sliders Grid -->
          <div class="settings-grid">
            <!-- 1. Engine Combustion -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <span class="settings-card-title">ENGINE COMBUSTION</span>
                  <span class="settings-card-desc">Flat-six cylinder firing, revs, and exhaust rumble</span>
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

            <!-- 2. Transmission & Straight-Cut Gear Whine -->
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

            <!-- 3. Tire Scrub & Aerodynamic Wind -->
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

          <!-- Bottom Footer -->
          <div class="settings-footer">
            <span class="settings-tip">Settings auto-save to browser storage. Press <strong>[V]</strong> or <strong>[ESC]</strong> to close.</span>
            <button id="settings-reset-defaults-btn" class="settings-btn-secondary" type="button">
              RESET TO DEFAULTS
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private bindContentEvents(): void {
    const closeBtn = this.modalEl.querySelector('#settings-close-btn');
    closeBtn?.addEventListener('click', () => this.close());

    // Graphics quality radio buttons (query by ID so both real DOM and lightweight MockDomElement work)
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

    // Render Scale slider
    const renderScaleSlider = this.modalEl.querySelector('#settings-renderscale-slider') as HTMLInputElement | null;
    const renderScaleVal = this.modalEl.querySelector('#settings-renderscale-val') as HTMLElement | null;
    renderScaleSlider?.addEventListener('input', () => {
      const pct = parseInt(renderScaleSlider.value, 10);
      if (renderScaleVal) renderScaleVal.textContent = `${pct}%`;
      const updated = this.graphicsSettings.setRenderScale(pct / 100);
      this.onGraphicsChange?.(updated);
    });

    // Native Retina DPR toggle
    const nativeDprBtn = this.modalEl.querySelector('#settings-native-dpr-btn') as HTMLButtonElement | null;
    nativeDprBtn?.addEventListener('click', () => {
      const nextNative = !this.graphicsSettings.getSettings().useNativePixelRatio;
      const updated = this.graphicsSettings.setUseNativePixelRatio(nextNative);
      this.updateGraphicsUI();
      this.onGraphicsChange?.(updated);
    });

    // Clean Onboard Mode toggle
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

    // Master Slider
    const masterSlider = this.modalEl.querySelector('#settings-master-slider') as HTMLInputElement;
    const masterVal = this.modalEl.querySelector('#settings-master-val') as HTMLElement;
    masterSlider?.addEventListener('input', () => {
      const val = parseInt(masterSlider.value, 10);
      if (masterVal) masterVal.textContent = `${val}%`;
      this.audio.setSettings({ masterVolume: val / 100, isMuted: false });
      this.updateMuteButtonUI(false);
    });

    // Mute Toggle Button
    const muteBtn = this.modalEl.querySelector('#settings-mute-btn') as HTMLButtonElement;
    muteBtn?.addEventListener('click', () => {
      const isMuted = this.audio.toggleMute();
      this.updateMuteButtonUI(isMuted);
    });

    // Engine Slider
    const engineSlider = this.modalEl.querySelector('#settings-engine-slider') as HTMLInputElement;
    const engineVal = this.modalEl.querySelector('#settings-engine-val') as HTMLElement;
    engineSlider?.addEventListener('input', () => {
      const val = parseInt(engineSlider.value, 10);
      if (engineVal) engineVal.textContent = `${val}%`;
      this.audio.setSettings({ engineVolume: val / 100 });
    });

    // Transmission Slider
    const transSlider = this.modalEl.querySelector('#settings-trans-slider') as HTMLInputElement;
    const transVal = this.modalEl.querySelector('#settings-trans-val') as HTMLElement;
    transSlider?.addEventListener('input', () => {
      const val = parseInt(transSlider.value, 10);
      if (transVal) transVal.textContent = `${val}%`;
      this.audio.setSettings({ transmissionVolume: val / 100 });
    });

    // Effects Slider
    const effectsSlider = this.modalEl.querySelector('#settings-effects-slider') as HTMLInputElement;
    const effectsVal = this.modalEl.querySelector('#settings-effects-val') as HTMLElement;
    effectsSlider?.addEventListener('input', () => {
      const val = parseInt(effectsSlider.value, 10);
      if (effectsVal) effectsVal.textContent = `${val}%`;
      this.audio.setSettings({ effectsVolume: val / 100 });
    });

    // Reset Defaults Button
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
      const isActive = presetKey === gfx.qualityPreset;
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
