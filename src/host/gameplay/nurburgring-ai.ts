// Measured Nürburgring complex lap distances (metres). Positive fraction is driver-LEFT.
// Shared helper powers AiTrack, AiRacecraft, CompetitionField, and bakeSpaSurface.

export const SPA_SPEC_CIRCUITS = new Set([
  'spa_francorchamps',
  'gp_strecke',
  'nordschleife',
  '24h',
]);

export const NURBURGRING_CIRCUITS = new Set([
  'gp_strecke',
  'nordschleife',
  '24h',
]);

export function isSpaSpecCircuit(circuitId: string): boolean {
  return SPA_SPEC_CIRCUITS.has(circuitId);
}

export function isNurburgringCircuit(circuitId: string): boolean {
  return NURBURGRING_CIRCUITS.has(circuitId);
}

/** Width-aware safe AI lateral margin so narrow 8.4m Nordschleife corners retain kerb clearance. */
export function aiRoadMargin(circuitId: string, roadWidthM: number): number {
  if (circuitId === 'spa_francorchamps') return 1.40;
  if (NURBURGRING_CIRCUITS.has(circuitId)) {
    return Math.min(1.40, Math.max(0.85, roadWidthM * 0.5 * 0.22));
  }
  return 1.65;
}

// Interpolate smoothstep racing-line fraction across a closed waypoint list.
function interpLine(points: [number, number][], distance: number, length: number): number {
  const d = ((distance % length) + length) % length;
  const idx = points.findIndex(([m]) => m > d);
  const [a, x] = points[idx < 0 ? points.length - 1 : idx - 1];
  const [b, y] = idx < 0 ? [length, points[0][1]] : points[idx];
  const span = Math.max(1e-3, b - a);
  const t = Math.max(0, Math.min(1, (d - a) / span));
  return x + (y - x) * t * t * (3 - 2 * t);
}

// GP-Strecke (5100m source spline -> 5148m official timing length)
// Turn signs verified from osm_gp.json: RIGHT = -frac, LEFT = +frac.
const GP_LINE: [number, number][] = [
  [0, 0.72], [580, 0.88], [655, -0.90], [740, 0.82], // T1 Castrol-S (Right)
  [840, 0.88], [940, -0.78], [1060, 0.72],           // Mercedes-Arena entry
  [1455, -0.76], [1555, 0.84], [1680, 0.88],         // Arena Apex / Valvoline (Left)
  [1780, 0.82], [1850, -0.90], [1960, 0.80],         // Ford-Kurve (Right)
  [2100, 0.84], [2330, 0.90], [2424, -0.92], [2540, 0.86], // Dunlop Hairpin (Right)
  [2720, -0.78], [2830, 0.90], [2950, -0.82],        // Michael-Schumacher-S (Left->Right)
  [3160, 0.76], [3284, -0.86], [3404, 0.90], [3560, -0.80], // Michelin / Bit-Kurve
  [4100, 0.65], [4440, 0.86], [4534, -0.86], [4605, 0.88], [4720, -0.76], // NGK Chicane
  [4880, 0.72],
];

// Nordschleife (20703.5m source spline -> 20832m official timing length)
const NORD_LINE: [number, number][] = [
  [0, -0.72], [180, -0.78], [290, 0.88], [410, -0.76], [500, -0.84], // T13 -> Sabine-Schmitz -> Hatzenbogen
  [740, -0.72], [820, 0.86], [960, -0.82], [1180, 0.74], [1380, -0.70], // Hatzenbach
  [1510, 0.78], [1590, -0.88], [1740, 0.72], [2010, -0.75], // Hocheichen -> Quiddelbacher
  [2280, 0.78], [2384, -0.86], [2620, 0.72], [3120, 0.82], // Flugplatz -> Schwedenkreuz
  [3760, 0.88], [3920, -0.90], [4100, 0.80],               // Aremberg
  [4290, 0.86], [4540, -0.68], [4860, 0.72],               // Fuchsröhre
  [5020, -0.84], [5105, -0.88], [5240, 0.84], [5460, -0.76], // Adenauer Forst
  [5584, 0.84], [5840, -0.78], [6234, 0.88], [6480, -0.82], // Metzgesfeld -> Kallenhard
  [6838, 0.86], [7043, -0.84], [7320, -0.78], [7448, 0.88], // Spiegelkurve -> Wehrseifen
  [7788, -0.74], [8060, 0.82], [8183, -0.90], [8420, 0.78], // Breidscheid -> Exmühle
  [8718, 0.84], [8900, 0.82], [8988, -0.90], [9160, 0.82], // Lauda-Links -> Bergwerk
  [9403, 0.82], [9780, -0.74], [10108, -0.80], [10520, 0.72], // Senkenlinks -> Kesselchen
  [10868, 0.84], [11293, -0.82], [11608, -0.88],           // Mutkurve -> Klostertal -> Steilstrecke
  [11980, -0.78], [12077, 0.90], [12145, 0.88], [12225, -0.84], // Caracciola-Karussell (-33° bowl!) -> Hohe Acht
  [12580, 0.76], [13020, -0.72], [13372, -0.84], [13552, 0.86], // Hedwigshöhe -> Wippermann
  [13857, -0.86], [14160, 0.82], [14272, -0.88], [14480, 0.78], // Eschbach -> Brünnchen
  [14751, 0.86], [14951, 0.84], [15340, -0.76], [15731, 0.84], // Eiskurve -> Pflanzgarten -> Sprunghügel
  [15886, -0.80], [16481, -0.84], [16860, -0.72], [16956, 0.90], [17045, 0.84], // Stefan-Bellof -> Kleines Karussell (-22° bowl!)
  [17240, 0.80], [17321, -0.88], [17620, 0.76],            // Galgenkopf
  [18400, 0.0], [19390, 0.0], [20181, 0.80], [20326, -0.86], [20490, 0.72], // Döttinger Höhe -> Tiergarten -> Hohenrain
];

// 24h Gesamtkurs (25249.1m source spline -> 25378m official timing length)
// GP S/F -> 24h Variante Cut -> Dunlop -> NGK -> Anbindung -> Nordschleife -> Hohenrain -> GP S/F
const H24_SHIFT = 4211;
const H24_LINE: [number, number][] = [
  [0, 0.72], [580, 0.88], [655, -0.90], [740, 0.78], [860, 0.82], // T1 Castrol-S -> 24h Variante Cut
  [1030, -0.78], [1165, 0.86], [1255, 0.82], [1335, -0.90], [1450, 0.78], // Valvoline -> Ford
  [1620, 0.84], [1820, 0.90], [1915, -0.92], [2030, 0.86], // Dunlop Hairpin
  [2205, -0.78], [2315, 0.90], [2435, -0.82],              // Schumacher-S
  [2650, 0.76], [2775, -0.86], [2895, 0.90], [3045, -0.80], // Michelin / Bit-Kurve
  [3600, 0.65], [3930, 0.86], [4025, -0.86], [4105, 0.86], [4265, -0.74], // NGK -> Anbindung
  ...NORD_LINE.filter(([d]) => d >= 280 && d <= 20490).map(([d, f]): [number, number] => [d + H24_SHIFT, f]),
  [24925, -0.76], [25080, 0.68],
];

// Dry GT3 corner speed envelopes (km/h). Unrestricted sections use full available power.
const GP_CORNERS: [number, number, number][] = [
  [640, 675, 76],   // T1 Castrol-S
  [1495, 1540, 86], // Mercedes-Arena
  [1665, 1700, 96], // Valvoline
  [1830, 1870, 94], // Ford-Kurve
  [2395, 2445, 72], // Dunlop-Kehre
  [2805, 2860, 152],// Michael-Schumacher-S
  [3255, 3305, 148],// Michelin-Kurve
  [3380, 3425, 128],// Bit-Kurve
  [4515, 4565, 78], // NGK-Schikane
];

const NORD_CORNERS: [number, number, number][] = [
  [270, 315, 98],     // Sabine-Schmitz-Kurve
  [795, 845, 118],    // Hatzenbach
  [1565, 1615, 108],  // Hocheichen
  [2355, 2410, 175],  // Flugplatz
  [3085, 3155, 205],  // Schwedenkreuz
  [3895, 3950, 124],  // Aremberg
  [5080, 5140, 92],   // Adenauer Forst
  [6205, 6265, 102],  // Kallenhard
  [7420, 7475, 86],   // Wehrseifen
  [7755, 7815, 92],   // Breidscheid
  [8155, 8210, 88],   // Exmühle
  [8960, 9020, 86],   // Bergwerk
  [10840, 10900, 198],// Mutkurve
  [11580, 11635, 118],// Steilstrecke
  [12035, 12125, 76], // Caracciola-Karussell
  [12175, 12225, 96], // Hohe Acht
  [13525, 13580, 116],// Wippermann
  [14245, 14305, 112],// Brünnchen
  [14725, 14780, 118],// Eiskurve
  [14925, 14980, 130],// Pflanzgarten
  [16915, 17000, 98], // Kleines Karussell
  [17295, 17355, 122],// Galgenkopf
  [20295, 20360, 92], // Hohenrain-Schikane
];

const H24_CORNERS: [number, number, number][] = [
  [640, 675, 76],     // T1 Castrol-S
  [975, 1025, 110],   // 24h Variante Cut exit
  [1150, 1190, 96],   // Valvoline
  [1315, 1355, 94],   // Ford-Kurve
  [1885, 1935, 72],   // Dunlop-Kehre
  [2295, 2345, 152],  // Schumacher-S
  [2745, 2795, 148],  // Michelin
  [2870, 2915, 128],  // Bit-Kurve
  [4005, 4055, 78],   // NGK-Schikane
  ...NORD_CORNERS.filter(([s]) => s >= 795 && s <= 20360).map(([s, e, k]): [number, number, number] => [s + H24_SHIFT, e + H24_SHIFT, k]),
];

export function nurburgringLineFraction(circuitId: string, distance: number, length: number): number {
  if (circuitId === 'gp_strecke') return interpLine(GP_LINE, distance, length);
  if (circuitId === '24h') return interpLine(H24_LINE, distance, length);
  return interpLine(NORD_LINE, distance, length);
}

export function nurburgringCornerLimit(circuitId: string, distance: number): number {
  const table =
    circuitId === 'gp_strecke' ? GP_CORNERS :
    circuitId === '24h' ? H24_CORNERS :
    NORD_CORNERS;
  const corner = table.find(([start, end]) => distance >= start && distance <= end);
  return corner ? corner[2] / 3.6 : Infinity;
}
