export type UnitSystem = 'metric' | 'imperial';

const UNIT_STORAGE_KEY = 'fullofwater_unit_system';

const KMH_TO_MPH = 0.621371192237334;
const KM_TO_MI = 0.621371192237334;
const M_TO_FT = 3.280839895013123;
const BAR_TO_PSI = 14.503773800721814;

type UnitChangeListener = (system: UnitSystem) => void;

const listeners = new Set<UnitChangeListener>();
let currentSystem: UnitSystem = loadInitialUnitSystem();

function loadInitialUnitSystem(): UnitSystem {
  if (typeof localStorage === 'undefined') return 'metric';
  try {
    const raw = localStorage.getItem(UNIT_STORAGE_KEY);
    return raw === 'imperial' ? 'imperial' : 'metric';
  } catch {
    return 'metric';
  }
}

export function getUnitSystem(): UnitSystem {
  return currentSystem;
}

export function isImperial(system: UnitSystem = currentSystem): boolean {
  return system === 'imperial';
}

export function setUnitSystem(next: UnitSystem): UnitSystem {
  const normalized: UnitSystem = next === 'imperial' ? 'imperial' : 'metric';
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(UNIT_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }
  if (normalized === currentSystem) return currentSystem;
  currentSystem = normalized;
  for (const listener of listeners) {
    try {
      listener(currentSystem);
    } catch {
      // Don't let one subscriber break others
    }
  }
  return currentSystem;
}

export function toggleUnitSystem(): UnitSystem {
  return setUnitSystem(currentSystem === 'imperial' ? 'metric' : 'imperial');
}

export function onUnitSystemChange(listener: UnitChangeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function preferredUnitsToSystem(pref?: string): UnitSystem {
  return (pref || '').trim().toLowerCase() === 'mph' ? 'imperial' : 'metric';
}

export function systemToPreferredUnits(system: UnitSystem = currentSystem): 'km/h' | 'mph' {
  return system === 'imperial' ? 'mph' : 'km/h';
}

// ---------- Speed ----------
export function convertSpeed(kmh: number, system: UnitSystem = currentSystem): number {
  return system === 'imperial' ? kmh * KMH_TO_MPH : kmh;
}

export function speedUnitLabel(upper = false, system: UnitSystem = currentSystem): string {
  if (system === 'imperial') return upper ? 'MPH' : 'mph';
  return upper ? 'KM/H' : 'km/h';
}

export function formatSpeed(
  kmh: number,
  decimals = 0,
  upper = false,
  system: UnitSystem = currentSystem
): string {
  return `${convertSpeed(kmh, system).toFixed(decimals)} ${speedUnitLabel(upper, system)}`;
}

// ---------- Distance ----------
export function convertDistanceKm(km: number, system: UnitSystem = currentSystem): number {
  return system === 'imperial' ? km * KM_TO_MI : km;
}

export function distanceUnitLabel(upper = false, system: UnitSystem = currentSystem): string {
  if (system === 'imperial') return upper ? 'MI' : 'mi';
  return upper ? 'KM' : 'km';
}

export function formatDistanceKm(
  km: number,
  decimals = 2,
  upper = false,
  system: UnitSystem = currentSystem
): string {
  return `${convertDistanceKm(km, system).toFixed(decimals)} ${distanceUnitLabel(upper, system)}`;
}

export function formatTrackLengthText(
  text: string,
  system: UnitSystem = currentSystem
): string {
  if (system !== 'imperial') return text;
  return text.replace(/(\d+(?:\.\d+)?)\s*km\b/gi, (_, numStr: string) => {
    const num = Number(numStr);
    if (!Number.isFinite(num)) return `${numStr} km`;
    const decimals = numStr.includes('.') ? numStr.split('.')[1].length : 2;
    return `${(num * KM_TO_MI).toFixed(Math.min(3, Math.max(2, decimals)))} mi`;
  });
}

// ---------- Elevation ----------
export function convertElevationM(m: number, system: UnitSystem = currentSystem): number {
  return system === 'imperial' ? m * M_TO_FT : m;
}

export function elevationUnitLabel(upper = false, system: UnitSystem = currentSystem): string {
  if (system === 'imperial') return upper ? 'FT' : 'ft';
  return upper ? 'M' : 'm';
}

export function formatElevationM(
  m: number,
  decimals = 0,
  upper = false,
  system: UnitSystem = currentSystem
): string {
  return `${convertElevationM(m, system).toFixed(decimals)} ${elevationUnitLabel(upper, system)}`;
}

export function formatElevationText(
  text: string,
  system: UnitSystem = currentSystem
): string {
  if (system !== 'imperial') return text;
  return text.replace(/(\d+(?:\.\d+)?)\s*m\b/gi, (_, numStr: string) => {
    const num = Number(numStr);
    if (!Number.isFinite(num)) return `${numStr} m`;
    return `${Math.round(num * M_TO_FT)} ft`;
  });
}

// ---------- Temperature ----------
export function convertTempC(tempC: number, system: UnitSystem = currentSystem): number {
  return system === 'imperial' ? tempC * 1.8 + 32 : tempC;
}

export function tempUnitLabel(system: UnitSystem = currentSystem): string {
  return system === 'imperial' ? '°F' : '°C';
}

export function formatTempC(
  tempC: number,
  decimals = 0,
  system: UnitSystem = currentSystem
): string {
  return `${convertTempC(tempC, system).toFixed(decimals)}${tempUnitLabel(system)}`;
}

// ---------- Pressure ----------
export function convertPressureBarToPsi(bar: number): number {
  return bar * BAR_TO_PSI;
}

export function formatPressureBar(
  bar: number,
  decimalsMetric = 2,
  decimalsImperial = 1,
  system: UnitSystem = currentSystem
): string {
  if (system === 'imperial') {
    return `${(bar * BAR_TO_PSI).toFixed(decimalsImperial)} psi`;
  }
  return `${bar.toFixed(decimalsMetric)} bar`;
}

export function formatHotPressurePsi(
  psi: number,
  system: UnitSystem = currentSystem
): string {
  if (system === 'imperial') {
    return `${psi.toFixed(1)} PSI`;
  }
  return `${(psi / BAR_TO_PSI).toFixed(2)} bar`;
}

// ---------- Option 2 Setup Helpers (pressure switches bar<->psi; engineering stays metric) ----------
export function downforceRefLabel(system: UnitSystem = currentSystem): string {
  return system === 'imperial' ? 'DF @ 155' : 'DF @ 250';
}

export function formatSetupMetric(
  unit: string,
  value: number,
  displayScale = 1,
  decimals = 0,
  system: UnitSystem = currentSystem
): string {
  if (unit === 'bar') {
    return formatPressureBar(value, 2, 1, system);
  }
  return `${(value * displayScale).toFixed(decimals)} ${unit}`;
}

export function formatSetupDelta(
  unit: string,
  diff: number,
  displayScale = 1,
  decimals = 0,
  system: UnitSystem = currentSystem
): string {
  const sign = diff > 0 ? '+' : '';
  if (unit === 'bar' && system === 'imperial') {
    return `${sign}${(diff * BAR_TO_PSI).toFixed(1)}`;
  }
  return `${sign}${(diff * displayScale).toFixed(Math.max(0, Math.min(4, Math.round(decimals))))}`;
}
