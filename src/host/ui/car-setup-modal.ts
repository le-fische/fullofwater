import { CarProfile, CarSetup } from '../../common/types';
import {
  downforceRefLabel,
  formatSetupDelta,
  formatSetupMetric,
  formatSpeed,
  getUnitSystem,
  onUnitSystemChange,
  setUnitSystem,
  type UnitSystem,
} from '../../common/units';
import {
  BuiltInSetupPreset,
  BuiltInSetupPresetId,
  computeEffectiveGearRatios,
  computeGearTopSpeedsKmh,
  computeSetupPerformanceMetrics,
  createDefaultCarSetup,
  getBuiltInSetupPresets,
  sanitizeCarSetup,
  SETUP_PARAMETER_HINTS,
  SavedCarSetupPreset,
  SetupParameterHint,
  validateSetupPresetName,
} from '../../common/car-setup';
import { DriverManager } from '../auth/driver-manager';

export type SetupModeView = 'simple' | 'advanced';
export type AdvancedSetupTab =
  | 'tyres'
  | 'electronics'
  | 'fuel_brakes'
  | 'mechanical'
  | 'dampers'
  | 'aero_gears';

export interface CarSetupOpenOptions {
  garageContext?: {
    bayNumber: number;
    sessionLabel?: string;
  };
}

export interface CarSetupModalOptions {
  driverManager: DriverManager;
  getActiveProfile: () => CarProfile;
  getCurrentSetup: () => CarSetup;
  onApplySetup: (setup: CarSetup, activeLabel?: string) => void;
  onClose?: () => void;
}

interface SliderSpec {
  key: keyof CarSetup;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  displayScale?: number;
  hintKey?: string;
}

const ADVANCED_TABS: ReadonlyArray<{ id: AdvancedSetupTab; label: string }> = [
  { id: 'tyres', label: 'TYRES & ALIGN' },
  { id: 'electronics', label: 'ELECTRONICS' },
  { id: 'fuel_brakes', label: 'FUEL & BRAKES' },
  { id: 'mechanical', label: 'MECHANICAL' },
  { id: 'dampers', label: 'DAMPERS' },
  { id: 'aero_gears', label: 'AERO & GEARS' },
];

const COMPOUND_OPTIONS: ReadonlyArray<{ id: CarSetup['tireCompound']; label: string; color: string }> = [
  { id: 'slick_soft', label: 'SOFT', color: '#ef4444' },
  { id: 'slick_medium', label: 'MEDIUM', color: '#facc15' },
  { id: 'slick_hard', label: 'HARD', color: '#f8fafc' },
  { id: 'intermediate', label: 'INTER', color: '#22c55e' },
  { id: 'wet', label: 'WET', color: '#38bdf8' },
];

function formatSetupCompoundLabel(compound: CarSetup['tireCompound']): string {
  if (compound === 'intermediate') return 'INTER';
  return compound.replace('slick_', '').toUpperCase();
}

const ECU_OPTIONS: ReadonlyArray<{ id: CarSetup['ecuMap']; label: string }> = [
  { id: 'quali', label: 'QUALI' },
  { id: 'race', label: 'RACE' },
  { id: 'fuel_save', label: 'ECO' },
  { id: 'wet', label: 'WET' },
];

const GEAR_SET_OPTIONS: ReadonlyArray<{ id: CarSetup['gearRatioSet']; label: string }> = [
  { id: 'short', label: 'CLOSE' },
  { id: 'standard', label: 'STANDARD' },
  { id: 'long', label: 'OVERDRIVE' },
];

const BRAKE_PAD_OPTIONS: ReadonlyArray<{ id: CarSetup['brakePadCompound']; label: string }> = [
  { id: 1, label: 'PAD 1' },
  { id: 2, label: 'PAD 2' },
  { id: 3, label: 'PAD 3' },
  { id: 4, label: 'PAD 4' },
];

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export class CarSetupModal {
  private container: HTMLElement;
  private modalEl: HTMLDialogElement;
  private options: CarSetupModalOptions;

  private isModalOpen = false;
  private mode: SetupModeView = 'simple';
  private activeTab: AdvancedSetupTab = 'tyres';
  private compareEnabled = false;

  private draftSetup: CarSetup;
  private activePresetLabel = 'DEFAULT';
  private activePresetId: BuiltInSetupPresetId | string = 'default';
  private savedPresets: SavedCarSetupPreset[] = [];
  private activeHintKey: string = 'rearWingAngleDeg';
  private hasUnappliedChanges = false;
  private saveStatusMessage: { text: string; isError: boolean } | null = null;
  private isSaving = false;
  private garageContext: CarSetupOpenOptions['garageContext'] | null = null;

  constructor(container: HTMLElement, options: CarSetupModalOptions) {
    this.container = container;
    this.options = options;
    this.draftSetup = sanitizeCarSetup(options.getCurrentSetup(), options.getActiveProfile());

    this.modalEl = document.createElement('dialog') as HTMLDialogElement;
    this.modalEl.className = 'car-setup-dialog';
    this.modalEl.id = 'car-setup-modal-dialog';
    this.modalEl.setAttribute('closedby', 'any');
    this.modalEl.setAttribute('aria-labelledby', 'car-setup-title');
    this.container.appendChild(this.modalEl);

    this.bindDialogEvents();
    onUnitSystemChange(() => {
      if (this.isModalOpen) {
        this.render();
        this.bindContentEvents();
      }
    });
  }

  public isOpen(): boolean {
    return this.isModalOpen;
  }

  public async open(initialMode?: SetupModeView, openOptions?: CarSetupOpenOptions): Promise<void> {
    if (initialMode) this.mode = initialMode;
    this.garageContext = openOptions?.garageContext ?? null;
    const profile = this.options.getActiveProfile();
    this.draftSetup = sanitizeCarSetup(this.options.getCurrentSetup(), profile);
    this.hasUnappliedChanges = false;
    this.saveStatusMessage = null;
    this.isModalOpen = true;

    this.render();
    this.bindContentEvents();
    if (!this.modalEl.open) {
      if (typeof this.modalEl.showModal === 'function') {
        this.modalEl.showModal();
      } else {
        this.modalEl.setAttribute('open', '');
      }
    }

    // Load saved presets asynchronously and update list cleanly
    this.savedPresets = await this.options.driverManager.getSavedCarSetups(profile.id);
    if (this.isModalOpen) {
      this.render();
      this.bindContentEvents();
    }
  }

  public close(): void {
    if (!this.isModalOpen) return;
    this.isModalOpen = false;
    this.garageContext = null;
    if (this.modalEl.open) {
      if (typeof this.modalEl.close === 'function') {
        this.modalEl.close();
      } else {
        this.modalEl.removeAttribute('open');
      }
    }
    this.options.onClose?.();
  }

  private bindDialogEvents(): void {
    this.modalEl.addEventListener('close', () => {
      this.modalEl.returnValue = '';
      if (this.isModalOpen) {
        this.isModalOpen = false;
        this.garageContext = null;
        this.options.onClose?.();
      }
    });

    this.modalEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });
    this.modalEl.addEventListener('keyup', (e) => e.stopPropagation());

    // Safari / fallback outside click dismissal when dialog closedby="any" is unsupported
    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent): boolean => {
        if (typeof this.modalEl.getBoundingClientRect !== 'function') return false;
        const r = this.modalEl.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      this.modalEl.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e as PointerEvent);
      });
      this.modalEl.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e as PointerEvent)) {
          this.close();
        }
        pressedOutside = false;
      });
    }
  }

  private getTabSliderSpecs(profile: CarProfile, tab: AdvancedSetupTab): SliderSpec[] {
    const fSpringBase = profile.suspension.front.springNPerM;
    const rSpringBase = profile.suspension.rear.springNPerM;
    const fArbBase = profile.suspension.front.antiRollNmPerRad;
    const rArbBase = profile.suspension.rear.antiRollNmPerRad;
    const fdBase = profile.transmission.finalDrive;

    switch (tab) {
      case 'tyres':
        return [
          { key: 'tirePressureBarFront', label: 'FRONT COLD PRESS.', unit: 'bar', min: 1.40, max: 2.20, step: 0.01, decimals: 2 },
          { key: 'tirePressureBarRear', label: 'REAR COLD PRESS.', unit: 'bar', min: 1.40, max: 2.20, step: 0.01, decimals: 2 },
          { key: 'frontCamberDeg', label: 'FRONT CAMBER', unit: 'deg', min: -4.2, max: -0.8, step: 0.1, decimals: 1 },
          { key: 'rearCamberDeg', label: 'REAR CAMBER', unit: 'deg', min: -3.8, max: -0.5, step: 0.1, decimals: 1 },
          { key: 'frontToeDeg', label: 'FRONT TOE', unit: 'deg', min: -0.40, max: 0.40, step: 0.02, decimals: 2 },
          { key: 'rearToeDeg', label: 'REAR TOE', unit: 'deg', min: -0.20, max: 0.50, step: 0.02, decimals: 2 },
          { key: 'casterDeg', label: 'CASTER', unit: 'deg', min: 6.0, max: 15.0, step: 0.2, decimals: 1 },
        ];
      case 'electronics':
        return [
          { key: 'tcLevel', label: 'TC1 SLIP THRESHOLD', unit: '/ 10', min: 0, max: 10, step: 1, decimals: 0 },
          { key: 'tcCutLevel', label: 'TC2 TORQUE CUT', unit: '/ 10', min: 0, max: 10, step: 1, decimals: 0 },
          { key: 'absLevel', label: 'ABS LEVEL', unit: '/ 10', min: 0, max: 10, step: 1, decimals: 0 },
          { key: 'steeringRatio', label: 'STEERING RATIO', unit: ':1', min: 10.0, max: 18.0, step: 0.2, decimals: 1 },
        ];
      case 'fuel_brakes':
        return [
          { key: 'fuelLoadL', label: 'FUEL LOAD', unit: 'L', min: 5, max: 110, step: 1, decimals: 0 },
          { key: 'frontBrakeBias', label: 'BRAKE BIAS FRONT', unit: '%', min: 0.48, max: 0.68, step: 0.005, decimals: 1, displayScale: 100 },
          { key: 'maxBrakeTorqueNm', label: 'BRAKE POWER', unit: 'Nm', min: 3000, max: 11500, step: 100, decimals: 0 },
          { key: 'brakeDuctFront', label: 'FRONT BRAKE DUCT', unit: 'click', min: 0, max: 6, step: 1, decimals: 0 },
          { key: 'brakeDuctRear', label: 'REAR BRAKE DUCT', unit: 'click', min: 0, max: 6, step: 1, decimals: 0 },
        ];
      case 'mechanical':
        return [
          {
            key: 'frontAntiRollNmPerRad',
            label: 'FRONT ARB',
            unit: 'kNm/rad',
            min: Math.round(fArbBase * 0.45),
            max: Math.round(fArbBase * 1.65),
            step: 2500,
            decimals: 1,
            displayScale: 0.001,
          },
          {
            key: 'rearAntiRollNmPerRad',
            label: 'REAR ARB',
            unit: 'kNm/rad',
            min: Math.round(rArbBase * 0.45),
            max: Math.round(rArbBase * 1.65),
            step: 2500,
            decimals: 1,
            displayScale: 0.001,
          },
          {
            key: 'frontSpringNPerM',
            label: 'FRONT WHEEL RATE',
            unit: 'N/mm',
            min: Math.round(fSpringBase * 0.65),
            max: Math.round(fSpringBase * 1.45),
            step: 2500,
            decimals: 0,
            displayScale: 0.001,
          },
          {
            key: 'rearSpringNPerM',
            label: 'REAR WHEEL RATE',
            unit: 'N/mm',
            min: Math.round(rSpringBase * 0.65),
            max: Math.round(rSpringBase * 1.45),
            step: 2500,
            decimals: 0,
            displayScale: 0.001,
          },
          { key: 'frontBumpstopRangeMm', label: 'FRONT BUMPSTOP RANGE', unit: 'mm', min: 5, max: 45, step: 1, decimals: 0 },
          { key: 'rearBumpstopRangeMm', label: 'REAR BUMPSTOP RANGE', unit: 'mm', min: 5, max: 50, step: 1, decimals: 0 },
          { key: 'frontBumpstopRateNPerMm', label: 'FRONT BUMPSTOP RATE', unit: 'N/mm', min: 200, max: 1200, step: 25, decimals: 0 },
          { key: 'rearBumpstopRateNPerMm', label: 'REAR BUMPSTOP RATE', unit: 'N/mm', min: 200, max: 1200, step: 25, decimals: 0 },
          { key: 'diffPreloadNm', label: 'DIFF PRELOAD', unit: 'Nm', min: 20, max: 300, step: 5, decimals: 0 },
          { key: 'diffPowerLock', label: 'DIFF POWER LOCK', unit: '%', min: 0.25, max: 0.95, step: 0.05, decimals: 0, displayScale: 100 },
          { key: 'diffCoastLock', label: 'DIFF COAST LOCK', unit: '%', min: 0.15, max: 0.85, step: 0.05, decimals: 0, displayScale: 100 },
        ];
      case 'dampers':
        return [
          { key: 'frontBumpSlow', label: 'FRONT SLOW BUMP', unit: 'x', min: 0.55, max: 1.60, step: 0.05, decimals: 2 },
          { key: 'frontReboundSlow', label: 'FRONT SLOW REBOUND', unit: 'x', min: 0.55, max: 1.60, step: 0.05, decimals: 2 },
          { key: 'frontBumpFast', label: 'FRONT FAST BUMP', unit: 'x', min: 0.55, max: 1.60, step: 0.05, decimals: 2 },
          { key: 'frontReboundFast', label: 'FRONT FAST REBOUND', unit: 'x', min: 0.55, max: 1.60, step: 0.05, decimals: 2 },
          { key: 'rearBumpSlow', label: 'REAR SLOW BUMP', unit: 'x', min: 0.55, max: 1.60, step: 0.05, decimals: 2 },
          { key: 'rearReboundSlow', label: 'REAR SLOW REBOUND', unit: 'x', min: 0.55, max: 1.60, step: 0.05, decimals: 2 },
          { key: 'rearBumpFast', label: 'REAR FAST BUMP', unit: 'x', min: 0.55, max: 1.60, step: 0.05, decimals: 2 },
          { key: 'rearReboundFast', label: 'REAR FAST REBOUND', unit: 'x', min: 0.55, max: 1.60, step: 0.05, decimals: 2 },
        ];
      case 'aero_gears':
        return [
          { key: 'rearWingAngleDeg', label: 'REAR WING ANGLE', unit: 'deg', min: 0.0, max: 20.0, step: 0.5, decimals: 1 },
          { key: 'frontSplitterClicks', label: 'FRONT SPLITTER', unit: 'clicks', min: 0, max: 8, step: 1, decimals: 0 },
          { key: 'frontRideHeightMm', label: 'FRONT RIDE HEIGHT', unit: 'mm', min: 42, max: 95, step: 1, decimals: 0 },
          { key: 'rearRideHeightMm', label: 'REAR RIDE HEIGHT', unit: 'mm', min: 46, max: 105, step: 1, decimals: 0 },
          {
            key: 'finalDriveRatio',
            label: 'FINAL DRIVE RATIO',
            unit: ':1',
            min: Number((Math.min(2.50, fdBase * 0.75)).toFixed(2)),
            max: Number((Math.max(5.50, fdBase * 1.25)).toFixed(2)),
            step: 0.02,
            decimals: 2,
          },
          {
            key: 'upshiftRpm',
            label: 'AUTO SHIFT RPM',
            unit: 'RPM',
            min: Math.max(profile.engine.idleRpm + 500, Math.round(profile.engine.redlineRpm * 0.80)),
            max: profile.engine.limiterRpm,
            step: 100,
            decimals: 0,
          },
        ];
    }
  }

  private formatMetricValue(spec: SliderSpec, value: number): string {
    return formatSetupMetric(spec.unit, value, spec.displayScale ?? 1, spec.decimals ?? 0);
  }

  private formatCompareDelta(spec: SliderSpec, draftVal: number, baseVal: number): string {
    if (!this.compareEnabled) return '';
    const diff = draftVal - baseVal;
    if (Math.abs(diff) < spec.step * 0.25) return '';
    const signed = formatSetupDelta(spec.unit, diff, spec.displayScale ?? 1, spec.decimals ?? 0);
    return `<span class="setup-delta-pill">${signed} vs STOCK</span>`;
  }

  private renderSliderControl(spec: SliderSpec, defaultSetup: CarSetup): string {
    const val = Number(this.draftSetup[spec.key]);
    const defVal = Number(defaultSetup[spec.key]);
    const pct = Math.max(0, Math.min(100, ((val - spec.min) / Math.max(1e-6, spec.max - spec.min)) * 100));
    const inputId = `setup-slider-${String(spec.key)}`;
    const hintKey = spec.hintKey || String(spec.key);

    return `
      <div class="setup-param-card" data-hint-key="${escapeHtml(hintKey)}">
        <div class="setup-param-head">
          <div class="setup-param-title-wrap">
            <label class="setup-param-label" for="${inputId}">${escapeHtml(spec.label)}</label>
            <button class="setup-hint-trigger ${this.activeHintKey === hintKey ? 'is-active' : ''}" type="button" data-hint-btn="${escapeHtml(hintKey)}" aria-label="Explain ${escapeHtml(spec.label)}">?</button>
          </div>
          <div class="setup-param-readout">
            ${this.formatCompareDelta(spec, val, defVal)}
            <strong class="setup-param-value" data-val-for="${String(spec.key)}">${escapeHtml(this.formatMetricValue(spec, val))}</strong>
          </div>
        </div>
        <div class="setup-slider-row">
          <button class="setup-step-btn" type="button" data-step-key="${String(spec.key)}" data-step-delta="${-spec.step}" aria-label="Decrease ${escapeHtml(spec.label)}">&minus;</button>
          <input
            id="${inputId}"
            class="setup-range-input"
            type="range"
            min="${spec.min}"
            max="${spec.max}"
            step="${spec.step}"
            value="${val}"
            data-setup-key="${String(spec.key)}"
            style="--control-value:${val}; --attr-min:${spec.min}; --attr-max:${spec.max}; --slider-progress:${pct}%;"
            aria-valuetext="${escapeHtml(this.formatMetricValue(spec, val))}"
          />
          <button class="setup-step-btn" type="button" data-step-key="${String(spec.key)}" data-step-delta="${spec.step}" aria-label="Increase ${escapeHtml(spec.label)}">+</button>
        </div>
      </div>
    `;
  }

  private renderSimpleModeMarkup(profile: CarProfile, builtIn: BuiltInSetupPreset[]): string {
    const acc = this.options.driverManager.getAccount();
    const isSignedIn = Boolean(acc && !acc.isGuest);

    const builtInCards = builtIn
      .map((preset) => {
        const m = computeSetupPerformanceMetrics(preset.setup, profile);
        const isActive = this.activePresetId === preset.id;
        return `
          <button class="setup-preset-card ${isActive ? 'is-active' : ''}" type="button" data-built-in-preset="${preset.id}">
            <div class="setup-preset-top">
              <span class="setup-preset-tag">${escapeHtml(preset.tag)}</span>
              <strong>${escapeHtml(preset.name)}</strong>
            </div>
            <p class="setup-preset-desc">${escapeHtml(preset.summary)}</p>
            <div class="setup-preset-stats">
              <span>VMAX <b>${formatSpeed(m.estimatedTopSpeedKmh, 0)}</b></span>
              <span>DF <b>${m.downforceAt250Kg}</b> kg</span>
              <span>BAL <b>${m.aeroBalanceFrontPct}%</b></span>
            </div>
          </button>
        `;
      })
      .join('');

    const savedCards =
      this.savedPresets.length === 0
        ? `<div class="setup-saved-empty">No custom presets saved for <strong>${escapeHtml(profile.name)}</strong> yet. Customize sliders or enter a name below to save one for use on every circuit.</div>`
        : this.savedPresets
            .map((preset) => {
              const m = computeSetupPerformanceMetrics(preset.setup, profile);
              const isActive = this.activePresetId === preset.id;
              return `
                <div class="setup-saved-card ${isActive ? 'is-active' : ''}">
                  <button class="setup-saved-apply" type="button" data-apply-saved-id="${escapeHtml(preset.id)}">
                    <div class="setup-saved-main">
                      <strong>${escapeHtml(preset.name)}</strong>
                      <small>ANY CIRCUIT &bull; VMAX ${formatSpeed(m.estimatedTopSpeedKmh, 0)} &bull; WING ${preset.setup.rearWingAngleDeg.toFixed(1)}&deg; &bull; GEAR ${preset.setup.gearRatioSet.toUpperCase()}</small>
                    </div>
                    <span class="setup-saved-pill">${isActive ? 'ACTIVE' : 'LOAD'}</span>
                  </button>
                  <button class="setup-saved-delete" type="button" data-delete-saved-id="${escapeHtml(preset.id)}" aria-label="Delete ${escapeHtml(preset.name)}">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                  </button>
                </div>
              `;
            })
            .join('');

    const defaultSetup = createDefaultCarSetup(profile);

    return `
      <div class="setup-simple-view">
        <section class="setup-section">
          <div class="setup-section-head">
            <div>
              <span class="setup-kicker">01 / TRACK PRESETS</span>
              <h2>QUICK PRESETS</h2>
            </div>
            <span class="setup-section-note">One-click apply &bull; Works across every circuit</span>
          </div>
          <div class="setup-preset-grid">
            ${builtInCards}
          </div>
        </section>

        <section class="setup-section">
          <div class="setup-section-head">
            <div>
              <span class="setup-kicker">02 / ESSENTIALS</span>
              <h2>QUICK TUNING</h2>
            </div>
            <button id="setup-jump-advanced-btn" class="setup-inline-cta" type="button">
              <span>OPEN ADVANCED ACC GARAGE</span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
            </button>
          </div>
          <div class="setup-essentials-grid">
            <div class="setup-param-card" data-hint-key="tireCompound">
              <div class="setup-param-head">
                <span class="setup-param-label">TYRE COMPOUND</span>
                <strong class="setup-param-value">${escapeHtml(formatSetupCompoundLabel(this.draftSetup.tireCompound))}</strong>
              </div>
              <div class="setup-pill-row">
                ${COMPOUND_OPTIONS.map(
                  (c) => `<button type="button" class="setup-choice-pill ${this.draftSetup.tireCompound === c.id ? 'is-active' : ''}" data-set-field="tireCompound" data-set-val="${c.id}"><span class="compound-dot" style="background:${c.color}" aria-hidden="true"></span><span>${c.label}</span></button>`
                ).join('')}
              </div>
            </div>
            ${this.renderSliderControl({ key: 'fuelLoadL', label: 'FUEL LOAD', unit: 'L', min: 5, max: 110, step: 1, decimals: 0 }, defaultSetup)}
            ${this.renderSliderControl({ key: 'tcLevel', label: 'TRACTION CONTROL (TC1)', unit: '/ 10', min: 0, max: 10, step: 1, decimals: 0 }, defaultSetup)}
            <div class="setup-param-card" data-hint-key="absLevel">
              <div class="setup-param-head">
                <span class="setup-param-label">ANTI-LOCK BRAKES (ABS)</span>
                <strong class="setup-param-value">${this.draftSetup.absEnabled ? `ON (${this.draftSetup.absLevel}/10)` : 'OFF'}</strong>
              </div>
              <div class="setup-pill-row">
                <button type="button" class="setup-choice-pill ${this.draftSetup.absEnabled ? 'is-active' : ''}" data-set-abs="1">ABS ON</button>
                <button type="button" class="setup-choice-pill ${!this.draftSetup.absEnabled ? 'is-active' : ''}" data-set-abs="0">ABS OFF</button>
              </div>
            </div>
          </div>
        </section>

        <section class="setup-section">
          <div class="setup-section-head">
            <div>
              <span class="setup-kicker">03 / ACCOUNT LIBRARY</span>
              <h2>SAVED SETUPS</h2>
            </div>
            <span class="setup-account-badge ${isSignedIn ? 'is-synced' : ''}">
              ${isSignedIn ? `SYNCED TO @${escapeHtml(acc!.driverTag.toUpperCase())}` : 'LOCAL GUEST CACHE (SIGN IN TO SYNC)'}
            </span>
          </div>
          <div class="setup-saved-list">
            ${savedCards}
          </div>
        </section>
      </div>
    `;
  }

  private renderAdvancedModeMarkup(profile: CarProfile): string {
    const defaultSetup = createDefaultCarSetup(profile);
    const specs = this.getTabSliderSpecs(profile, this.activeTab);
    const hint: SetupParameterHint =
      SETUP_PARAMETER_HINTS[this.activeHintKey] || SETUP_PARAMETER_HINTS.rearWingAngleDeg;

    let extraTabControls = '';
    if (this.activeTab === 'tyres') {
      extraTabControls = `
        <div class="setup-param-card" data-hint-key="tireCompound">
          <div class="setup-param-head">
            <div class="setup-param-title-wrap">
              <span class="setup-param-label">TYRE COMPOUND</span>
              <button class="setup-hint-trigger" type="button" data-hint-btn="tireCompound" aria-label="Explain Tyre Compound">?</button>
            </div>
            <strong class="setup-param-value">${escapeHtml(formatSetupCompoundLabel(this.draftSetup.tireCompound))}</strong>
          </div>
          <div class="setup-pill-row">
            ${COMPOUND_OPTIONS.map(
              (c) => `<button type="button" class="setup-choice-pill ${this.draftSetup.tireCompound === c.id ? 'is-active' : ''}" data-set-field="tireCompound" data-set-val="${c.id}"><span class="compound-dot" style="background:${c.color}" aria-hidden="true"></span><span>${c.label}</span></button>`
            ).join('')}
          </div>
        </div>
      `;
    } else if (this.activeTab === 'electronics') {
      extraTabControls = `
        <div class="setup-param-card" data-hint-key="ecuMap">
          <div class="setup-param-head">
            <div class="setup-param-title-wrap">
              <span class="setup-param-label">ECU ENGINE MAP</span>
              <button class="setup-hint-trigger" type="button" data-hint-btn="ecuMap" aria-label="Explain ECU Map">?</button>
            </div>
            <strong class="setup-param-value">${escapeHtml(this.draftSetup.ecuMap.toUpperCase())}</strong>
          </div>
          <div class="setup-pill-row">
            ${ECU_OPTIONS.map(
              (m) => `<button type="button" class="setup-choice-pill ${this.draftSetup.ecuMap === m.id ? 'is-active' : ''}" data-set-field="ecuMap" data-set-val="${m.id}">${m.label}</button>`
            ).join('')}
          </div>
        </div>
      `;
    } else if (this.activeTab === 'fuel_brakes') {
      extraTabControls = `
        <div class="setup-param-card" data-hint-key="brakePadCompound">
          <div class="setup-param-head">
            <div class="setup-param-title-wrap">
              <span class="setup-param-label">BRAKE PAD COMPOUND</span>
              <button class="setup-hint-trigger" type="button" data-hint-btn="brakePadCompound" aria-label="Explain Brake Pads">?</button>
            </div>
            <strong class="setup-param-value">PAD ${this.draftSetup.brakePadCompound}</strong>
          </div>
          <div class="setup-pill-row">
            ${BRAKE_PAD_OPTIONS.map(
              (p) => `<button type="button" class="setup-choice-pill ${this.draftSetup.brakePadCompound === p.id ? 'is-active' : ''}" data-set-pad="${p.id}">${p.label}</button>`
            ).join('')}
          </div>
        </div>
      `;
    } else if (this.activeTab === 'aero_gears') {
      const effectiveRatios = computeEffectiveGearRatios(profile, this.draftSetup);
      const gearSpeeds = computeGearTopSpeedsKmh(profile, this.draftSetup);
      const hasCustomGears =
        Array.isArray(this.draftSetup.customGearRatios) &&
        this.draftSetup.customGearRatios.length === effectiveRatios.length;

      extraTabControls = `
        <div class="setup-param-card" data-hint-key="gearRatioSet">
          <div class="setup-param-head">
            <div class="setup-param-title-wrap">
              <span class="setup-param-label">GEAR RATIO SPREAD</span>
              <button class="setup-hint-trigger" type="button" data-hint-btn="gearRatioSet" aria-label="Explain Gear Ratio Spread">?</button>
            </div>
            <strong class="setup-param-value">${hasCustomGears ? 'CUSTOM PER-GEAR' : this.draftSetup.gearRatioSet === 'long' ? 'OVERDRIVE' : this.draftSetup.gearRatioSet === 'short' ? 'CLOSE' : 'STANDARD'}</strong>
          </div>
          <div class="setup-pill-row">
            ${GEAR_SET_OPTIONS.map(
              (g) => `<button type="button" class="setup-choice-pill ${!hasCustomGears && this.draftSetup.gearRatioSet === g.id ? 'is-active' : ''}" data-set-field="gearRatioSet" data-set-val="${g.id}">${g.label}</button>`
            ).join('')}
          </div>
        </div>

        <div class="setup-param-card setup-gear-ratio-card" data-hint-key="gearRatioSet">
          <div class="setup-param-head">
            <div class="setup-param-title-wrap">
              <span class="setup-param-label">INDIVIDUAL GEARS (AT ${this.draftSetup.upshiftRpm} RPM)</span>
            </div>
            ${
              hasCustomGears
                ? '<button id="setup-reset-gears-btn" class="setup-mini-reset-btn" type="button">RESET TO SPREAD</button>'
                : `<span class="setup-section-note">TOP GEAR: ${formatSpeed(gearSpeeds[gearSpeeds.length - 1], 0)}</span>`
            }
          </div>
          <div class="setup-gear-ratio-grid">
            ${effectiveRatios
              .map(
                (ratio, idx) => `
              <div class="setup-gear-cell">
                <div class="setup-gear-cell-head">
                  <strong>G${idx + 1}</strong>
                  <span>${formatSpeed(gearSpeeds[idx], 0)}</span>
                </div>
                <div class="setup-gear-cell-controls">
                  <button type="button" class="setup-gear-step" data-gear-step="${idx}" data-gear-delta="-0.02" aria-label="Taller gear ${idx + 1}">&minus;</button>
                  <b>${ratio.toFixed(2)}</b>
                  <button type="button" class="setup-gear-step" data-gear-step="${idx}" data-gear-delta="0.02" aria-label="Shorter gear ${idx + 1}">+</button>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `;
    }

    return `
      <div class="setup-advanced-view">
        <div class="setup-tablist" role="tablist" aria-label="Advanced Car Setup Categories">
          ${ADVANCED_TABS.map(
            (tab) => `
            <button
              type="button"
              role="tab"
              id="setup-tab-${tab.id}"
              class="setup-tab-btn"
              aria-selected="${this.activeTab === tab.id ? 'true' : 'false'}"
              data-setup-tab="${tab.id}"
            >${escapeHtml(tab.label)}</button>
          `
          ).join('')}
        </div>

        <div class="setup-param-grid" role="tabpanel" aria-labelledby="setup-tab-${this.activeTab}">
          ${extraTabControls}
          ${specs.map((spec) => this.renderSliderControl(spec, defaultSetup)).join('')}
        </div>

        <aside class="setup-engineer-hint" id="setup-engineer-hint" aria-live="polite">
          <div class="setup-hint-title-row">
            <span class="setup-hint-badge">ENGINEER BRIEF</span>
            <strong id="setup-hint-label">${escapeHtml(hint.label)}</strong>
          </div>
          <p id="setup-hint-summary">${escapeHtml(hint.summary)}</p>
          <div class="setup-hint-effects">
            <span><b>LOWER:</b> <em id="setup-hint-lower">${escapeHtml(hint.lowerEffect)}</em></span>
            <span><b>HIGHER:</b> <em id="setup-hint-higher">${escapeHtml(hint.higherEffect)}</em></span>
          </div>
        </aside>
      </div>
    `;
  }

  private getPrimaryActionLabel(): string {
    if (this.garageContext) {
      return this.hasUnappliedChanges ? 'APPLY & DRIVE OUT' : 'DRIVE OUT';
    }
    return this.hasUnappliedChanges ? 'APPLY SETUP' : 'DONE';
  }

  private render(): void {
    const profile = this.options.getActiveProfile();
    const builtIn = getBuiltInSetupPresets(profile);
    const metrics = computeSetupPerformanceMetrics(this.draftSetup, profile);
    const garageBadge = this.garageContext
      ? `<span class="setup-garage-pill">GARAGE BAY ${String(this.garageContext.bayNumber).padStart(2, '0')} · ${escapeHtml(this.garageContext.sessionLabel || 'GARAGE')}</span>`
      : '';

    this.modalEl.innerHTML = `
      <div class="setup-dialog-shell">
        <header class="setup-header">
          <div class="setup-header-id">
            <span class="setup-class-pill">${escapeHtml(profile.class)}</span>
            ${garageBadge}
            <div>
              <h1 id="car-setup-title">${escapeHtml(profile.name)}</h1>
              <span class="setup-active-label">ACTIVE: <b>${escapeHtml(this.activePresetLabel)}</b>${this.hasUnappliedChanges ? ' <span class="setup-unsaved-tag">UNAPPLIED</span>' : ' <span class="setup-applied-tag">APPLIED</span>'}</span>
            </div>
          </div>

          <div class="setup-header-switches">
            <div class="setup-mode-switch" role="group" aria-label="Setup complexity">
              <button type="button" class="setup-mode-btn ${this.mode === 'simple' ? 'is-active' : ''}" data-setup-mode="simple">SIMPLE</button>
              <button type="button" class="setup-mode-btn ${this.mode === 'advanced' ? 'is-active' : ''}" data-setup-mode="advanced">ADVANCED</button>
            </div>
            <div class="setup-mode-switch" role="radiogroup" aria-label="Measurement units">
              <button type="button" class="setup-mode-btn ${getUnitSystem() === 'metric' ? 'is-active' : ''}" data-setup-unit="metric" role="radio" aria-checked="${getUnitSystem() === 'metric' ? 'true' : 'false'}">KM/H</button>
              <button type="button" class="setup-mode-btn ${getUnitSystem() === 'imperial' ? 'is-active' : ''}" data-setup-unit="imperial" role="radio" aria-checked="${getUnitSystem() === 'imperial' ? 'true' : 'false'}">MPH</button>
            </div>
          </div>

          <button id="setup-close-btn" class="setup-close-btn" type="button" aria-label="Close setup garage">&times;</button>
        </header>

        <section class="setup-telemetry-strip" aria-label="Estimated car balance and performance">
          <div class="setup-tel-metrics">
            <div class="setup-tel-cell"><span>AERO BAL</span><strong id="tel-aero-bal">${metrics.aeroBalanceFrontPct}% F</strong></div>
            <div class="setup-tel-cell"><span>RAKE</span><strong id="tel-rake">${metrics.rakeMm} mm</strong></div>
            <div class="setup-tel-cell"><span>EST. VMAX</span><strong id="tel-vmax">${formatSpeed(metrics.estimatedTopSpeedKmh, 0)}</strong></div>
            <div class="setup-tel-cell"><span id="tel-df-label">${downforceRefLabel()}</span><strong id="tel-df">${metrics.downforceAt250Kg} kg</strong></div>
            <div class="setup-tel-cell"><span>FUEL MASS</span><strong id="tel-fuel">${metrics.fuelMassKg} kg</strong></div>
          </div>
          <div class="setup-radar-bars">
            <div class="setup-bar-item"><span>SPD</span><div><i id="bar-speed" style="width:${metrics.radarScores.topSpeed}%"></i></div></div>
            <div class="setup-bar-item"><span>AERO</span><div><i id="bar-df" style="width:${metrics.radarScores.downforce}%"></i></div></div>
            <div class="setup-bar-item"><span>GRIP</span><div><i id="bar-grip" style="width:${metrics.radarScores.cornering}%"></i></div></div>
            <div class="setup-bar-item"><span>BRK</span><div><i id="bar-brk" style="width:${metrics.radarScores.braking}%"></i></div></div>
          </div>
        </section>

        <div class="setup-body-scroll">
          ${this.mode === 'simple' ? this.renderSimpleModeMarkup(profile, builtIn) : this.renderAdvancedModeMarkup(profile)}
        </div>

        <footer class="setup-footer">
          <div class="setup-save-bar">
            <input
              id="setup-save-name-input"
              class="setup-name-input"
              type="text"
              maxlength="32"
              placeholder="Name setup (e.g. Monza Low Drag)..."
              autocomplete="off"
              aria-label="Custom setup preset name"
            />
            <button id="setup-save-account-btn" class="setup-btn-secondary" type="button" ${this.isSaving ? 'disabled' : ''}>
              ${this.isSaving ? 'SAVING...' : 'SAVE PRESET'}
            </button>
            ${
              this.saveStatusMessage
                ? `<span class="setup-save-feedback ${this.saveStatusMessage.isError ? 'is-error' : 'is-ok'}">${escapeHtml(this.saveStatusMessage.text)}</span>`
                : ''
            }
          </div>

          <div class="setup-footer-actions">
            <button id="setup-compare-btn" class="setup-btn-ghost ${this.compareEnabled ? 'is-active' : ''}" type="button" aria-pressed="${this.compareEnabled ? 'true' : 'false'}">COMPARE</button>
            <button id="setup-reset-btn" class="setup-btn-ghost" type="button">RESET</button>
            <button id="setup-apply-btn" class="setup-btn-primary" type="button">${this.getPrimaryActionLabel()}</button>
          </div>
        </footer>
      </div>
    `;
  }

  private refreshTelemetryAndHint(): void {
    const profile = this.options.getActiveProfile();
    const metrics = computeSetupPerformanceMetrics(this.draftSetup, profile);

    const setTxt = (id: string, txt: string) => {
      const el = this.modalEl.querySelector(`#${id}`);
      if (el) el.textContent = txt;
    };
    setTxt('tel-aero-bal', `${metrics.aeroBalanceFrontPct}% F`);
    setTxt('tel-rake', `${metrics.rakeMm} mm`);
    setTxt('tel-vmax', formatSpeed(metrics.estimatedTopSpeedKmh, 0));
    setTxt('tel-df-label', downforceRefLabel());
    setTxt('tel-df', `${metrics.downforceAt250Kg} kg`);
    setTxt('tel-fuel', `${metrics.fuelMassKg} kg`);

    const setW = (id: string, pct: number) => {
      const el = this.modalEl.querySelector(`#${id}`) as HTMLElement | null;
      if (el) el.style.width = `${pct}%`;
    };
    setW('bar-speed', metrics.radarScores.topSpeed);
    setW('bar-df', metrics.radarScores.downforce);
    setW('bar-grip', metrics.radarScores.cornering);
    setW('bar-brk', metrics.radarScores.braking);
  }

  private setActiveHint(hintKey: string): void {
    if (!SETUP_PARAMETER_HINTS[hintKey]) return;
    this.activeHintKey = hintKey;
    const hint = SETUP_PARAMETER_HINTS[hintKey];
    const lbl = this.modalEl.querySelector('#setup-hint-label');
    const sum = this.modalEl.querySelector('#setup-hint-summary');
    const low = this.modalEl.querySelector('#setup-hint-lower');
    const high = this.modalEl.querySelector('#setup-hint-higher');
    if (lbl) lbl.textContent = hint.label;
    if (sum) sum.textContent = hint.summary;
    if (low) low.textContent = hint.lowerEffect;
    if (high) high.textContent = hint.higherEffect;
  }

  private bindContentEvents(): void {
    const profile = this.options.getActiveProfile();

    this.modalEl.querySelector('#setup-close-btn')?.addEventListener('click', () => this.close());

    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-setup-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.setupMode as SetupModeView | undefined;
        if (nextMode && nextMode !== this.mode) {
          this.mode = nextMode;
          this.render();
          this.bindContentEvents();
        }
      });
    });

    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-setup-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextUnit = btn.dataset.setupUnit as UnitSystem | undefined;
        if (!nextUnit) return;
        setUnitSystem(nextUnit);
        if (this.isModalOpen) {
          this.render();
          this.bindContentEvents();
        }
      });
    });

    this.modalEl.querySelector('#setup-jump-advanced-btn')?.addEventListener('click', () => {
      this.mode = 'advanced';
      this.render();
      this.bindContentEvents();
    });

    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-setup-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.setupTab as AdvancedSetupTab | undefined;
        if (tab && tab !== this.activeTab) {
          this.activeTab = tab;
          this.render();
          this.bindContentEvents();
          const newTabBtn = this.modalEl.querySelector(`#setup-tab-${tab}`) as HTMLElement | null;
          newTabBtn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      });
    });

    const commitLiveInSimpleMode = () => {
      if (this.mode !== 'simple') {
        this.hasUnappliedChanges = true;
        const applyBtn = this.modalEl.querySelector('#setup-apply-btn');
        if (applyBtn) applyBtn.textContent = this.getPrimaryActionLabel();
        const statusEl = this.modalEl.querySelector('.setup-active-label');
        if (statusEl) {
          statusEl.innerHTML = `ACTIVE: <b>${escapeHtml(this.activePresetLabel)}</b> <span class="setup-unsaved-tag">UNAPPLIED</span>`;
        }
        return;
      }
      this.hasUnappliedChanges = false;
      this.options.onApplySetup(sanitizeCarSetup(this.draftSetup, profile), this.activePresetLabel);
    };

    // Built-in quick presets (instant apply in Simple mode, preview + mark dirty in Advanced)
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-built-in-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.builtInPreset as BuiltInSetupPresetId;
        const found = getBuiltInSetupPresets(profile).find((p) => p.id === id);
        if (!found) return;
        this.draftSetup = sanitizeCarSetup(found.setup, profile);
        this.activePresetId = found.id;
        this.activePresetLabel = found.name;
        this.hasUnappliedChanges = false;
        this.saveStatusMessage = null;
        this.options.onApplySetup(this.draftSetup, this.activePresetLabel);
        this.render();
        this.bindContentEvents();
      });
    });

    // Apply saved user preset immediately
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-apply-saved-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.applySavedId;
        const found = this.savedPresets.find((p) => p.id === id);
        if (!found) return;
        this.draftSetup = sanitizeCarSetup(found.setup, profile);
        this.activePresetId = found.id;
        this.activePresetLabel = found.name;
        this.hasUnappliedChanges = false;
        this.saveStatusMessage = null;
        this.options.onApplySetup(this.draftSetup, this.activePresetLabel);
        this.render();
        this.bindContentEvents();
      });
    });

    // Delete saved user preset
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-delete-saved-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.deleteSavedId;
        if (!id) return;
        const res = await this.options.driverManager.deleteCarSetup(id, profile.id);
        if (res.success && res.presets) {
          this.savedPresets = res.presets;
          if (this.activePresetId === id) {
            this.activePresetId = 'custom';
            this.activePresetLabel = 'CUSTOM';
          }
          this.saveStatusMessage = { text: 'Preset removed.', isError: false };
          this.render();
          this.bindContentEvents();
        }
      });
    });

    // Field choice pills (Compound, ECU, Gear Ratio Spread)
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-set-field]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const field = btn.dataset.setField as keyof CarSetup;
        const val = btn.dataset.setVal;
        if (!field || !val) return;
        (this.draftSetup as any)[field] = val;
        if (field === 'gearRatioSet') {
          this.draftSetup.customGearRatios = undefined;
        }
        this.draftSetup = sanitizeCarSetup(this.draftSetup, profile);
        this.activePresetId = 'custom';
        this.activePresetLabel = 'CUSTOM';
        this.setActiveHint(String(field));
        commitLiveInSimpleMode();
        this.render();
        this.bindContentEvents();
      });
    });

    // Per-gear ratio steppers & reset-to-spread
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-gear-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.gearStep);
        const delta = Number(btn.dataset.gearDelta || 0);
        if (!Number.isInteger(idx) || !Number.isFinite(delta)) return;
        const ratios = computeEffectiveGearRatios(profile, this.draftSetup);
        if (idx < 0 || idx >= ratios.length) return;
        ratios[idx] = Number((ratios[idx] + delta).toFixed(3));
        this.draftSetup.customGearRatios = ratios;
        this.draftSetup = sanitizeCarSetup(this.draftSetup, profile);
        this.activePresetId = 'custom';
        this.activePresetLabel = 'CUSTOM';
        this.hasUnappliedChanges = true;
        this.setActiveHint('gearRatioSet');
        this.render();
        this.bindContentEvents();
      });
    });

    this.modalEl.querySelector('#setup-reset-gears-btn')?.addEventListener('click', () => {
      this.draftSetup.customGearRatios = undefined;
      this.draftSetup = sanitizeCarSetup(this.draftSetup, profile);
      this.hasUnappliedChanges = true;
      this.render();
      this.bindContentEvents();
    });

    // Brake pad compound buttons (1..4)
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-set-pad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pad = Number(btn.dataset.setPad) as 1 | 2 | 3 | 4;
        this.draftSetup.brakePadCompound = pad;
        this.draftSetup = sanitizeCarSetup(this.draftSetup, profile);
        this.activePresetId = 'custom';
        this.activePresetLabel = 'CUSTOM';
        this.hasUnappliedChanges = true;
        this.setActiveHint('brakePadCompound');
        this.render();
        this.bindContentEvents();
      });
    });

    // Quick ABS toggle in Simple mode
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-set-abs]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const enabled = btn.dataset.setAbs === '1';
        this.draftSetup.absEnabled = enabled;
        this.draftSetup.absLevel = enabled ? Math.max(6, this.draftSetup.absLevel || 8) : 0;
        this.activePresetId = 'custom';
        this.activePresetLabel = 'CUSTOM';
        commitLiveInSimpleMode();
        this.render();
        this.bindContentEvents();
      });
    });

    // Sliders + steppers + live hint syncing
    const allSpecs = ADVANCED_TABS.flatMap((t) => this.getTabSliderSpecs(profile, t.id));
    const specMap = new Map<string, SliderSpec>(allSpecs.map((s) => [String(s.key), s]));

    const updateSliderVisual = (slider: HTMLInputElement, spec: SliderSpec, nextVal: number) => {
      slider.value = String(nextVal);
      slider.style.setProperty('--control-value', String(nextVal));
      slider.style.setProperty('--attr-min', String(spec.min));
      slider.style.setProperty('--attr-max', String(spec.max));
      const pct = Math.max(0, Math.min(100, ((nextVal - spec.min) / Math.max(1e-6, spec.max - spec.min)) * 100));
      slider.style.setProperty('--slider-progress', `${pct}%`);
      const formatted = this.formatMetricValue(spec, nextVal);
      slider.setAttribute('aria-valuetext', formatted);
      const valNode = this.modalEl.querySelector(`[data-val-for="${String(spec.key)}"]`);
      if (valNode) valNode.textContent = formatted;
    };

    this.modalEl.querySelectorAll<HTMLInputElement>('.setup-range-input').forEach((slider) => {
      const key = slider.dataset.setupKey || '';
      const spec = specMap.get(key);
      if (!spec) return;

      slider.addEventListener('input', () => {
        const num = Number(slider.value);
        (this.draftSetup as any)[key] = num;
        if (key === 'absLevel') {
          this.draftSetup.absEnabled = num > 0;
        }
        this.draftSetup = sanitizeCarSetup(this.draftSetup, profile);
        this.activePresetId = 'custom';
        this.activePresetLabel = 'CUSTOM';
        updateSliderVisual(slider, spec, Number((this.draftSetup as any)[key]));
        this.refreshTelemetryAndHint();
        this.setActiveHint(key);
        commitLiveInSimpleMode();
      });

      slider.addEventListener('focus', () => this.setActiveHint(key));
    });

    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-step-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.stepKey || '';
        const delta = Number(btn.dataset.stepDelta || 0);
        const spec = specMap.get(key);
        if (!spec || !Number.isFinite(delta)) return;
        const cur = Number((this.draftSetup as any)[key]);
        const nextRaw = Math.max(spec.min, Math.min(spec.max, cur + delta));
        const nextRounded = Number(nextRaw.toFixed(spec.decimals !== undefined && spec.step < 1 ? 3 : 0));
        (this.draftSetup as any)[key] = nextRounded;
        if (key === 'absLevel') {
          this.draftSetup.absEnabled = nextRounded > 0;
        }
        this.draftSetup = sanitizeCarSetup(this.draftSetup, profile);
        this.activePresetId = 'custom';
        this.activePresetLabel = 'CUSTOM';
        const slider = this.modalEl.querySelector(`#setup-slider-${key}`) as HTMLInputElement | null;
        if (slider) {
          updateSliderVisual(slider, spec, Number((this.draftSetup as any)[key]));
        }
        this.refreshTelemetryAndHint();
        this.setActiveHint(key);
        commitLiveInSimpleMode();
      });
    });

    this.modalEl.querySelectorAll<HTMLElement>('[data-hint-key]').forEach((card) => {
      const hKey = card.dataset.hintKey;
      if (!hKey) return;
      card.addEventListener('mouseenter', () => this.setActiveHint(hKey));
    });

    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-hint-btn]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const hKey = btn.dataset.hintBtn;
        if (hKey) this.setActiveHint(hKey);
      });
    });

    // Save preset with censorship check
    const saveNameInput = this.modalEl.querySelector('#setup-save-name-input') as HTMLInputElement | null;
    saveNameInput?.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Enter') {
        e.preventDefault();
        (this.modalEl.querySelector('#setup-save-account-btn') as HTMLButtonElement | null)?.click();
      }
    });
    saveNameInput?.addEventListener('keyup', (e) => e.stopPropagation());

    this.modalEl.querySelector('#setup-save-account-btn')?.addEventListener('click', async () => {
      const rawName = saveNameInput?.value || '';
      const check = validateSetupPresetName(rawName);
      if (!check.valid || !check.cleanName) {
        this.saveStatusMessage = { text: check.reason || 'Invalid preset name.', isError: true };
        this.render();
        this.bindContentEvents();
        return;
      }

      this.isSaving = true;
      this.render();
      this.bindContentEvents();

      const res = await this.options.driverManager.saveCarSetup(
        profile.id,
        check.cleanName,
        this.draftSetup
      );
      this.isSaving = false;

      if (res.success && res.preset) {
        this.savedPresets = res.presets?.filter((p) => p.vehicleId === profile.id) || [res.preset, ...this.savedPresets];
        this.activePresetId = res.preset.id;
        this.activePresetLabel = res.preset.name;
        this.saveStatusMessage = {
          text: `Saved "${res.preset.name}" (${this.options.driverManager.getAccount()?.isGuest ? 'local cache' : 'synced to account'}).`,
          isError: false,
        };
      } else {
        this.saveStatusMessage = { text: res.message || 'Could not save preset.', isError: true };
      }
      this.render();
      this.bindContentEvents();
    });

    // Footer actions
    this.modalEl.querySelector('#setup-compare-btn')?.addEventListener('click', () => {
      this.compareEnabled = !this.compareEnabled;
      this.render();
      this.bindContentEvents();
    });

    this.modalEl.querySelector('#setup-reset-btn')?.addEventListener('click', () => {
      this.draftSetup = createDefaultCarSetup(profile);
      this.activePresetId = 'default';
      this.activePresetLabel = 'DEFAULT';
      this.hasUnappliedChanges = false;
      this.options.onApplySetup(this.draftSetup, this.activePresetLabel);
      this.saveStatusMessage = { text: 'Reset & applied baseline setup.', isError: false };
      this.render();
      this.bindContentEvents();
    });

    this.modalEl.querySelector('#setup-apply-btn')?.addEventListener('click', () => {
      const finalSetup = sanitizeCarSetup(this.draftSetup, profile);
      this.hasUnappliedChanges = false;
      this.options.onApplySetup(finalSetup, this.activePresetLabel);
      this.close();
    });
  }
}
