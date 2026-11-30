export const GRAPHICS_SETTINGS_STORAGE_KEY = 'fullofwater_graphics_settings';

export type GraphicsQualityPreset = 'ultra' | 'high' | 'performance';

export interface GraphicsSettings {
  qualityPreset: GraphicsQualityPreset;
  cleanOnboardMode: boolean;
  renderScale: number;
  useNativePixelRatio: boolean;
}

export interface QualityPresetProfile {
  qualityPreset: GraphicsQualityPreset;
  label: string;
  subtitle: string;
  summary: string;
  maxPixelRatio: number;
  postProcessingEnabled: boolean;
  msaaSamples: number;
  bloomEnabled: boolean;
  motionBlurScale: number;
  csmCascades: number;
  shadowMapSize: number;
  pmremEnabled: boolean;
  dustParticleScale: number;
  maxDustParticles: number;
  maxFloodlights: number;
}

export const QUALITY_PRESET_PROFILES = {
  ultra: {
    qualityPreset: 'ultra',
    label: 'ULTRA',
    subtitle: '1.5x DPR · 4x MSAA HDR · Half-Res Bloom · 2048 Shadow',
    summary: '1.5x DPR · 4x MSAA HDR · Half-Res Bloom · 2048 Shadow · Full Dust Plumes',
    maxPixelRatio: 1.5,
    postProcessingEnabled: true,
    msaaSamples: 4,
    bloomEnabled: true,
    motionBlurScale: 1.0,
    csmCascades: 1,
    shadowMapSize: 2048,
    pmremEnabled: true,
    dustParticleScale: 1.0,
    maxDustParticles: 160,
    maxFloodlights: 3,
  },
  high: {
    qualityPreset: 'high',
    label: 'HIGH',
    subtitle: '1.0x DPR · 4x MSAA HDR · Half-Res Bloom · 1024 Shadow',
    summary: '1.0x DPR · 4x MSAA HDR · Half-Res Bloom · 1024 Texel-Snapped Shadow',
    maxPixelRatio: 1.0,
    postProcessingEnabled: true,
    msaaSamples: 4,
    bloomEnabled: true,
    motionBlurScale: 0.55,
    csmCascades: 1,
    shadowMapSize: 1024,
    pmremEnabled: true,
    dustParticleScale: 0.75,
    maxDustParticles: 100,
    maxFloodlights: 2,
  },
  performance: {
    qualityPreset: 'performance',
    label: 'PERFORMANCE',
    subtitle: '1.0x DPR · Direct MSAA ACES · 1024 Shadow · Max FPS',
    summary: '1.0x DPR · Forward MSAA ACES · 1024 Shadow · Reduced Dust · Max FPS',
    maxPixelRatio: 1.0,
    postProcessingEnabled: false,
    msaaSamples: 0,
    bloomEnabled: false,
    motionBlurScale: 0.0,
    csmCascades: 1,
    shadowMapSize: 1024,
    pmremEnabled: false,
    dustParticleScale: 0.35,
    maxDustParticles: 50,
    maxFloodlights: 1,
  },
} as const satisfies Readonly<Record<GraphicsQualityPreset, QualityPresetProfile>>;

export const GRAPHICS_PRESET_CONFIGS = QUALITY_PRESET_PROFILES;

export function isGraphicsQualityPreset(value: unknown): value is GraphicsQualityPreset {
  return value === 'ultra' || value === 'high' || value === 'performance';
}

export function clampRenderScale(scale: unknown): number {
  if (typeof scale !== 'number' || !Number.isFinite(scale)) {
    return 1.0;
  }
  return Math.max(0.7, Math.min(1.0, Math.round(scale * 20) / 20));
}

export function detectDefaultGraphicsPreset(): GraphicsQualityPreset {
  return 'high';
}

export function getGraphicsPresetConfig(preset: GraphicsQualityPreset): QualityPresetProfile {
  return QUALITY_PRESET_PROFILES[preset];
}

export function loadGraphicsSettings(): GraphicsSettings {
  const fallback: GraphicsSettings = {
    qualityPreset: detectDefaultGraphicsPreset(),
    cleanOnboardMode: false,
    renderScale: 1.0,
    useNativePixelRatio: false,
  };
  if (typeof localStorage === 'undefined') {
    return fallback;
  }
  try {
    const raw = localStorage.getItem(GRAPHICS_SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as (Partial<GraphicsSettings> & { preset?: unknown }) | null;
    if (!parsed) return fallback;
    const candidatePreset = parsed.qualityPreset ?? parsed.preset;
    return {
      qualityPreset: isGraphicsQualityPreset(candidatePreset)
        ? candidatePreset
        : fallback.qualityPreset,
      cleanOnboardMode:
        typeof parsed.cleanOnboardMode === 'boolean'
          ? parsed.cleanOnboardMode
          : fallback.cleanOnboardMode,
      renderScale: clampRenderScale(parsed.renderScale),
      useNativePixelRatio:
        typeof parsed.useNativePixelRatio === 'boolean'
          ? parsed.useNativePixelRatio
          : fallback.useNativePixelRatio,
    };
  } catch {
    return fallback;
  }
}

export function saveGraphicsSettings(settings: GraphicsSettings): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(
      GRAPHICS_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        qualityPreset: settings.qualityPreset,
        cleanOnboardMode: settings.cleanOnboardMode,
        renderScale: clampRenderScale(settings.renderScale),
        useNativePixelRatio: Boolean(settings.useNativePixelRatio),
      })
    );
  } catch {
    // Ignore storage quota/access errors
  }
}

export class GraphicsSettingsManager {
  private settings: GraphicsSettings;

  constructor() {
    this.settings = loadGraphicsSettings();
  }

  public getSettings(): GraphicsSettings {
    return { ...this.settings };
  }

  public getActiveProfile(): QualityPresetProfile {
    return QUALITY_PRESET_PROFILES[this.settings.qualityPreset];
  }

  public setQualityPreset(preset: GraphicsQualityPreset): GraphicsSettings {
    this.settings.qualityPreset = preset;
    saveGraphicsSettings(this.settings);
    return this.getSettings();
  }

  public setCleanOnboardMode(enabled: boolean): GraphicsSettings {
    this.settings.cleanOnboardMode = enabled;
    saveGraphicsSettings(this.settings);
    return this.getSettings();
  }

  public setRenderScale(scale: number): GraphicsSettings {
    this.settings.renderScale = clampRenderScale(scale);
    saveGraphicsSettings(this.settings);
    return this.getSettings();
  }

  public setUseNativePixelRatio(enabled: boolean): GraphicsSettings {
    this.settings.useNativePixelRatio = Boolean(enabled);
    saveGraphicsSettings(this.settings);
    return this.getSettings();
  }

  public toggleCleanOnboardMode(): boolean {
    this.settings.cleanOnboardMode = !this.settings.cleanOnboardMode;
    saveGraphicsSettings(this.settings);
    return this.settings.cleanOnboardMode;
  }

  public resetToDefaults(): GraphicsSettings {
    this.settings = {
      qualityPreset: detectDefaultGraphicsPreset(),
      cleanOnboardMode: false,
      renderScale: 1.0,
      useNativePixelRatio: false,
    };
    saveGraphicsSettings(this.settings);
    return this.getSettings();
  }
}
