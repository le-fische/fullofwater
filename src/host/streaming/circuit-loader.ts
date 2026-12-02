import osmNordschleife from '../../../tracks/nordschleife/osm_nordschleife.json';
import osm24h from '../../../tracks/24h/osm_24h.json';
import osmGp from '../../../tracks/gp/osm_gp.json';
import eifelDem from '../../../tracks/nordschleife/dem.json';
import {
  CircuitRuntimeConfig,
  DemGrid,
  RawCenterlineData,
  getCircuitDefinition,
  getCircuitRuntimeConfig,
  normalizeCircuitId,
} from '../../common/circuit-registry';
import type { CircuitFeatures } from '../../common/circuit-features';

export interface LoadedCircuitAssets {
  circuitId: string;
  rawData: RawCenterlineData;
  dem: DemGrid;
  config: CircuitRuntimeConfig;
  features?: CircuitFeatures;
}

const BUILTIN_OSM: Record<string, RawCenterlineData> = {
  nordschleife: osmNordschleife as RawCenterlineData,
  '24h': osm24h as RawCenterlineData,
  gp_strecke: osmGp as RawCenterlineData,
};

declare global {
  interface ImportMeta {
    readonly glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
}

let lazyTrackModules: Record<string, () => Promise<unknown>> = {};
try {
  // Keep direct import.meta.glob(...) call syntax so Vite transforms it at compile/dev time.
  lazyTrackModules = import.meta.glob('../../../tracks/*/*.json');
} catch {
  lazyTrackModules = {};
}

function unwrapJsonModule<T>(mod: unknown): T {
  const rec = mod as { default?: T };
  return (rec && 'default' in rec ? rec.default : mod) as T;
}

export async function loadCircuitRuntimeAssets(trackMode: string): Promise<LoadedCircuitAssets> {
  const circuitId = normalizeCircuitId(trackMode);
  const def = getCircuitDefinition(circuitId);
  const fallbackConfig = getCircuitRuntimeConfig(circuitId);

  if (BUILTIN_OSM[circuitId]) {
    return {
      circuitId,
      rawData: BUILTIN_OSM[circuitId],
      dem: eifelDem as DemGrid,
      config: fallbackConfig,
    };
  }

  const osmKey = `../../../tracks/${def.artifactDirectory}/osm_${def.osmFileId}.json`;
  const demKey = `../../../tracks/${def.artifactDirectory}/dem.json`;
  const cfgKey = `../../../tracks/${def.artifactDirectory}/circuit-config.json`;
  const featKey = `../../../tracks/${def.artifactDirectory}/features.json`;

  if (lazyTrackModules[osmKey] && lazyTrackModules[demKey]) {
    const [rawMod, demMod, cfgMod, featMod] = await Promise.all([
      lazyTrackModules[osmKey](),
      lazyTrackModules[demKey](),
      lazyTrackModules[cfgKey] ? lazyTrackModules[cfgKey]() : Promise.resolve(null),
      lazyTrackModules[featKey] ? lazyTrackModules[featKey]() : Promise.resolve(null),
    ]);
    return {
      circuitId,
      rawData: unwrapJsonModule<RawCenterlineData>(rawMod),
      dem: unwrapJsonModule<DemGrid>(demMod),
      config: cfgMod ? { ...fallbackConfig, ...unwrapJsonModule<Partial<CircuitRuntimeConfig>>(cfgMod) } : fallbackConfig,
      features: featMod ? unwrapJsonModule<CircuitFeatures>(featMod) : undefined,
    };
  }

  if (typeof window === 'undefined') {
    const fs = await import('fs');
    const path = await import('path');
    const dir = path.resolve(process.cwd(), 'tracks', def.artifactDirectory);
    const osmPath = path.join(dir, `osm_${def.osmFileId}.json`);
    const demPath = path.join(dir, 'dem.json');
    const cfgPath = path.join(dir, 'circuit-config.json');
    const featPath = path.join(dir, 'features.json');
    const rawData = JSON.parse(fs.readFileSync(osmPath, 'utf8')) as RawCenterlineData;
    const dem = JSON.parse(fs.readFileSync(demPath, 'utf8')) as DemGrid;
    const config = fs.existsSync(cfgPath)
      ? { ...fallbackConfig, ...(JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<CircuitRuntimeConfig>) }
      : fallbackConfig;
    const features = fs.existsSync(featPath)
      ? (JSON.parse(fs.readFileSync(featPath, 'utf8')) as CircuitFeatures)
      : undefined;
    return { circuitId, rawData, dem, config, features };
  }

  throw new Error(`Circuit assets missing for ${circuitId} (${osmKey}).`);
}
