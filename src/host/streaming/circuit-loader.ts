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

const centerlineDataCache = new Map<string, RawCenterlineData>();
const demDataCache = new Map<string, DemGrid>();
let eifelTerrainAssetsCache: { dem: DemGrid; trackPointSets: number[][][] } | null = null;

function getDemDirectoryForCircuit(circuitId: string, artifactDirectory: string): string {
  if (circuitId === 'nordschleife' || circuitId === '24h' || circuitId === 'gp_strecke') {
    return 'nordschleife';
  }
  return artifactDirectory;
}

function buildProvingGroundCenterlineData(): RawCenterlineData {
  const straightHalf = 680;
  const radius = 260;
  const totalSamples = 180;
  const straightLen = 2 * straightHalf;
  const curveLen = Math.PI * radius;
  const perimeter = 2 * straightLen + 2 * curveLen;
  const points: number[][] = [];

  for (let i = 0; i < totalSamples; i++) {
    const d = (i / totalSamples) * perimeter;
    let x = 0;
    let z = 0;
    if (d < straightLen) {
      x = -straightHalf + d;
      z = radius;
    } else if (d < straightLen + curveLen) {
      const a = -Math.PI / 2 + ((d - straightLen) / curveLen) * Math.PI;
      x = straightHalf + Math.cos(a) * radius;
      z = -Math.sin(a) * radius;
    } else if (d < 2 * straightLen + curveLen) {
      x = straightHalf - (d - straightLen - curveLen);
      z = -radius;
    } else {
      const a = Math.PI / 2 + ((d - 2 * straightLen - curveLen) / curveLen) * Math.PI;
      x = -straightHalf + Math.cos(a) * radius;
      z = -Math.sin(a) * radius;
    }
    points.push([x, 0, z]);
  }

  return {
    name: 'High-Speed Proving Ground',
    step: perimeter / totalSamples,
    total: 6000,
    points,
    segments: [
      { name: 'Runway Straight', s: 0 },
      { name: 'North Bowl', s: 1500 },
      { name: 'Skidpad Return', s: 3000 },
      { name: 'South Sweep', s: 4500 },
    ],
  };
}

declare global {
  interface ImportMeta {
    readonly glob: {
      (pattern:string): Record<string, () => Promise<unknown>>;
      <T>(pattern:string,options:{eager:true;query:string;import:string}):Record<string,T>;
    };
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

export async function loadCircuitCenterlineData(trackMode: string): Promise<RawCenterlineData> {
  const circuitId = normalizeCircuitId(trackMode);
  const cached = centerlineDataCache.get(circuitId);
  if (cached) return cached;

  const def = getCircuitDefinition(circuitId);
  if (circuitId === 'proving_ground' || def.source === 'procedural') {
    const procedural = buildProvingGroundCenterlineData();
    centerlineDataCache.set(circuitId, procedural);
    return procedural;
  }

  const osmKey = `../../../tracks/${def.artifactDirectory}/osm_${def.osmFileId}.json`;
  if (lazyTrackModules[osmKey]) {
    const rawMod = await lazyTrackModules[osmKey]();
    const rawData = unwrapJsonModule<RawCenterlineData>(rawMod);
    centerlineDataCache.set(circuitId, rawData);
    return rawData;
  }

  if (typeof window === 'undefined') {
    const fs = await import('fs');
    const path = await import('path');
    const osmPath = path.resolve(process.cwd(), 'tracks', def.artifactDirectory, `osm_${def.osmFileId}.json`);
    const rawData = JSON.parse(fs.readFileSync(osmPath, 'utf8')) as RawCenterlineData;
    centerlineDataCache.set(circuitId, rawData);
    return rawData;
  }

  throw new Error(`Circuit centerline asset missing for ${circuitId} (${osmKey}).`);
}

export async function loadCircuitRuntimeAssets(trackMode: string): Promise<LoadedCircuitAssets> {
  const circuitId = normalizeCircuitId(trackMode);
  const def = getCircuitDefinition(circuitId);
  const fallbackConfig = getCircuitRuntimeConfig(circuitId);
  const demDir = getDemDirectoryForCircuit(circuitId, def.artifactDirectory);

  const osmKey = `../../../tracks/${def.artifactDirectory}/osm_${def.osmFileId}.json`;
  const demKey = `../../../tracks/${demDir}/dem.json`;
  const cfgKey = `../../../tracks/${def.artifactDirectory}/circuit-config.json`;
  const featKey = `../../../tracks/${def.artifactDirectory}/features.json`;

  if (lazyTrackModules[osmKey] && lazyTrackModules[demKey]) {
    const cachedRaw = centerlineDataCache.get(circuitId);
    const cachedDem = demDataCache.get(demDir);
    const [rawMod, demMod, cfgMod, featMod] = await Promise.all([
      cachedRaw ? Promise.resolve(cachedRaw) : lazyTrackModules[osmKey](),
      cachedDem ? Promise.resolve(cachedDem) : lazyTrackModules[demKey](),
      lazyTrackModules[cfgKey] ? lazyTrackModules[cfgKey]() : Promise.resolve(null),
      lazyTrackModules[featKey] ? lazyTrackModules[featKey]() : Promise.resolve(null),
    ]);
    const rawData = cachedRaw ?? unwrapJsonModule<RawCenterlineData>(rawMod);
    const dem = cachedDem ?? unwrapJsonModule<DemGrid>(demMod);
    centerlineDataCache.set(circuitId, rawData);
    demDataCache.set(demDir, dem);
    return {
      circuitId,
      rawData,
      dem,
      config: cfgMod ? { ...fallbackConfig, ...unwrapJsonModule<Partial<CircuitRuntimeConfig>>(cfgMod) } : fallbackConfig,
      features: featMod ? unwrapJsonModule<CircuitFeatures>(featMod) : undefined,
    };
  }

  if (typeof window === 'undefined') {
    const fs = await import('fs');
    const path = await import('path');
    const dir = path.resolve(process.cwd(), 'tracks', def.artifactDirectory);
    const demPath = path.resolve(process.cwd(), 'tracks', demDir, 'dem.json');
    const osmPath = path.join(dir, `osm_${def.osmFileId}.json`);
    const cfgPath = path.join(dir, 'circuit-config.json');
    const featPath = path.join(dir, 'features.json');
    const rawData =
      centerlineDataCache.get(circuitId) ??
      (JSON.parse(fs.readFileSync(osmPath, 'utf8')) as RawCenterlineData);
    const dem =
      demDataCache.get(demDir) ??
      (JSON.parse(fs.readFileSync(demPath, 'utf8')) as DemGrid);
    centerlineDataCache.set(circuitId, rawData);
    demDataCache.set(demDir, dem);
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

export async function loadEifelTerrainAssets(): Promise<{
  dem: DemGrid;
  trackPointSets: number[][][];
}> {
  if (eifelTerrainAssetsCache) {
    return eifelTerrainAssetsCache;
  }

  const [nordAssets, gpData, h24Data] = await Promise.all([
    loadCircuitRuntimeAssets('nordschleife'),
    loadCircuitCenterlineData('gp_strecke'),
    loadCircuitCenterlineData('24h'),
  ]);

  eifelTerrainAssetsCache = {
    dem: nordAssets.dem,
    trackPointSets: [nordAssets.rawData.points, gpData.points, h24Data.points],
  };
  return eifelTerrainAssetsCache;
}
