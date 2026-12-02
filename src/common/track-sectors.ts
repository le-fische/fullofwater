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
  totalLengthM: 20710,
  sectors: [
    { name: 'Hatzenbach–Hocheichen', startDistanceM: 0, endDistanceM: 2359.9 },
    { name: 'Flugplatz–Aremberg', startDistanceM: 2359.9, endDistanceM: 5105.7 },
    { name: 'Fuchsröhre–Adenauer Forst', startDistanceM: 5105.7, endDistanceM: 7693.3 },
    { name: 'Breidscheid–Exmühle', startDistanceM: 7693.3, endDistanceM: 10088.1 },
    { name: 'Kesselchen–Klostertal', startDistanceM: 10088.1, endDistanceM: 12025.5 },
    { name: 'Karussell–Hohe Acht', startDistanceM: 12025.5, endDistanceM: 13352.2 },
    { name: 'Eschbach–Brünnchen', startDistanceM: 13352.2, endDistanceM: 14861.0 },
    { name: 'Pflanzgarten–Schwalbenschwanz', startDistanceM: 14861.0, endDistanceM: 18422.5 },
    { name: 'Döttinger Höhe–Tiergarten', startDistanceM: 18422.5, endDistanceM: 20710 },
  ],
};

const GESAMTKURS_24H_LAYOUT: TrackSectorLayout = {
  totalLengthM: 25200,
  sectors: [
    { name: 'GP Sprint–Nordanschluss', startDistanceM: 0, endDistanceM: 4213.2 },
    { name: 'Hatzenbach–Aremberg', startDistanceM: 4213.2, endDistanceM: 8021.7 },
    { name: 'Fuchsröhre–Breidscheid', startDistanceM: 8021.7, endDistanceM: 11846.9 },
    { name: 'Exmühle–Kesselchen', startDistanceM: 11846.9, endDistanceM: 14241.5 },
    { name: 'Klostertal–Karussell', startDistanceM: 14241.5, endDistanceM: 16178.6 },
    { name: 'Hohe Acht–Eschbach', startDistanceM: 16178.6, endDistanceM: 17935.3 },
    { name: 'Brünnchen–Pflanzgarten', startDistanceM: 17935.3, endDistanceM: 19813.4 },
    { name: 'Sprunghügel–Galgenkopf', startDistanceM: 19813.4, endDistanceM: 22575.0 },
    { name: 'Döttinger Höhe–GP Rejoin', startDistanceM: 22575.0, endDistanceM: 25200 },
  ],
};

const GP_STRECKE_LAYOUT: TrackSectorLayout = {
  totalLengthM: 5105,
  sectors: [
    { name: 'Mercedes-Arena–Ford', startDistanceM: 0, endDistanceM: 2362.6 },
    { name: 'Dunlop–Michelin', startDistanceM: 2362.6, endDistanceM: 4527.6 },
    { name: 'NGK-Schikane', startDistanceM: 4527.6, endDistanceM: 5105 },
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
