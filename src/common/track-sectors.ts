import { TrackMode } from './types';
import { CIRCUITS, getCircuitDefinition, normalizeCircuitId } from './circuit-registry';

export const SECTOR_LAYOUT_VERSION = 2;

export interface TrackSectorDefinition {
  index: number;
  name: string;
  startDistanceM: number;
  endDistanceM: number;
}

interface TrackSectorLayout {
  totalLengthM: number;
  sectors: Omit<TrackSectorDefinition, 'index'>[];
}

const NORDSCHLEIFE_LAYOUT: TrackSectorLayout = {
  totalLengthM: 20832,
  sectors: [
    { name: 'Hatzenbach–Hocheichen', startDistanceM: 0, endDistanceM: 2373.8 },
    { name: 'Flugplatz–Aremberg', startDistanceM: 2373.8, endDistanceM: 5135.8 },
    { name: 'Fuchsröhre–Adenauer Forst', startDistanceM: 5135.8, endDistanceM: 7738.6 },
    { name: 'Breidscheid–Exmühle', startDistanceM: 7738.6, endDistanceM: 10147.5 },
    { name: 'Kesselchen–Klostertal', startDistanceM: 10147.5, endDistanceM: 12096.3 },
    { name: 'Karussell–Hohe Acht', startDistanceM: 12096.3, endDistanceM: 13430.8 },
    { name: 'Eschbach–Brünnchen', startDistanceM: 13430.8, endDistanceM: 14948.5 },
    { name: 'Pflanzgarten–Schwalbenschwanz', startDistanceM: 14948.5, endDistanceM: 18531.0 },
    { name: 'Döttinger Höhe–Tiergarten', startDistanceM: 18531.0, endDistanceM: 20832 },
  ],
};

const GESAMTKURS_24H_LAYOUT: TrackSectorLayout = {
  totalLengthM: 25378,
  sectors: [
    { name: 'GP Sprint–Nordanschluss', startDistanceM: 0, endDistanceM: 4243.0 },
    { name: 'Hatzenbach–Aremberg', startDistanceM: 4243.0, endDistanceM: 8078.4 },
    { name: 'Fuchsröhre–Breidscheid', startDistanceM: 8078.4, endDistanceM: 11930.6 },
    { name: 'Exmühle–Kesselchen', startDistanceM: 11930.6, endDistanceM: 14342.1 },
    { name: 'Klostertal–Karussell', startDistanceM: 14342.1, endDistanceM: 16292.9 },
    { name: 'Hohe Acht–Eschbach', startDistanceM: 16292.9, endDistanceM: 18062.0 },
    { name: 'Brünnchen–Pflanzgarten', startDistanceM: 18062.0, endDistanceM: 19953.4 },
    { name: 'Sprunghügel–Galgenkopf', startDistanceM: 19953.4, endDistanceM: 22734.5 },
    { name: 'Döttinger Höhe–GP Rejoin', startDistanceM: 22734.5, endDistanceM: 25378 },
  ],
};

const GP_STRECKE_LAYOUT: TrackSectorLayout = {
  totalLengthM: 5148,
  sectors: [
    { name: 'Mercedes-Arena–Ford', startDistanceM: 0, endDistanceM: 2382.5 },
    { name: 'Dunlop–Michelin', startDistanceM: 2382.5, endDistanceM: 4565.7 },
    { name: 'NGK-Schikane', startDistanceM: 4565.7, endDistanceM: 5148 },
  ],
};

const PROVING_GROUND_LAYOUT: TrackSectorLayout = {
  totalLengthM: 6000,
  sectors: [],
};

const TRACK_SECTOR_LAYOUTS: Partial<Record<TrackMode, TrackSectorLayout>> = {
  [TrackMode.NORDSCHLEIFE]: NORDSCHLEIFE_LAYOUT,
  [TrackMode.NURBURGRING_24H]: GESAMTKURS_24H_LAYOUT,
  [TrackMode.GP_STRECKE]: GP_STRECKE_LAYOUT,
  [TrackMode.PROVING_GROUND]: PROVING_GROUND_LAYOUT,
};

export function normalizeTrackMode(trackMode: TrackMode | string): TrackMode {
  return normalizeCircuitId(trackMode) as TrackMode;
}

function getRegisteredSectorLayout(circuitId: string): TrackSectorLayout {
  const circuit = getCircuitDefinition(circuitId);
  const totalLengthM = circuit.expectedLengthM;
  const fractions =
    circuit.sectorFractions && circuit.sectorFractions.length === circuit.sectors.length + 1
      ? circuit.sectorFractions
      : null;
  const sectors = circuit.sectors.map((name, index) => ({
    name,
    startDistanceM: totalLengthM * (fractions ? fractions[index] : index / circuit.sectors.length),
    endDistanceM: totalLengthM * (fractions ? fractions[index + 1] : (index + 1) / circuit.sectors.length),
  }));
  return { totalLengthM, sectors };
}

export function getTrackSectorLayout(trackMode: TrackMode | string): TrackSectorLayout {
  const mode = normalizeTrackMode(trackMode);
  return TRACK_SECTOR_LAYOUTS[mode] ?? getRegisteredSectorLayout(mode);
}

export function getTrackSectorDefinitions(
  trackMode: TrackMode | string,
  totalLengthM?: number
): TrackSectorDefinition[] {
  const layout = getTrackSectorLayout(trackMode);
  const length = totalLengthM && totalLengthM > 0 ? totalLengthM : layout.totalLengthM;
  const scale = length / layout.totalLengthM;

  return layout.sectors.map((sector, index) => ({
    index,
    name: sector.name,
    startDistanceM: sector.startDistanceM * scale,
    endDistanceM: index === layout.sectors.length - 1 ? length : sector.endDistanceM * scale,
  }));
}

export const REGISTERED_CIRCUIT_IDS = CIRCUITS.map((circuit) => circuit.id);

export function getTrackSectorCount(trackMode: TrackMode | string): number {
  return getTrackSectorLayout(trackMode).sectors.length;
}

export function getSectorIndexAtDistance(
  sectors: TrackSectorDefinition[],
  distanceM: number
): number {
  if (sectors.length === 0) return -1;
  for (let i = sectors.length - 1; i >= 0; i--) {
    if (distanceM >= sectors[i].startDistanceM) return i;
  }
  return 0;
}
