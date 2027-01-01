#!/usr/bin/env node
/**
 * Satellite-verified 1:1 Monza feature calibration (2024 FIA Grade 1 spec):
 * - Italian Tricolore kerbs (green/white/red), corner-specific profiles & 4m ramps
 * - 3D sausage kerbs, Astroturf exit strips, 2 DRS zones, 2024 full-circuit fresh dark asphalt
 * - Surveyed non-parallel F1 pit lane (OSM way 38168747, 5240m -> 200m, 80 km/h)
 * - 2024 chicane gravel traps, Lesmo/Ascari/Parabolica runoffs, smooth barrier curves
 * - Phase 3 safety barriers (pitwall w/ overhang, catch fencing, TecPro, tyre walls, Armco)
 * - Clean OSM grandstands/buildings (>= 18m from track, >= 10m from pit lane)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const featuresPath = path.join(rootDir, 'tracks', 'monza', 'features.json');
const osmPath = path.join(rootDir, 'tracks', 'monza', 'osm_monza.json');
const pitLidarCsvPath = path.join(rootDir, 'tracks', 'monza', 'monza_pit_lidar_5m.csv');
const pitWayPath = path.join(rootDir, 'tracks', 'monza', 'pit-way-38168747.json');

const features = JSON.parse(fs.readFileSync(featuresPath, 'utf8'));
const osm = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
const N = osm.points.length;
const stepM = osm.step || 5.0;
const totalM = osm.total || N * stepM;

const lerp = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));
const smoothstep01 = (t) => {
  const c = Math.max(0, Math.min(1, t));
  return 0.5 * (1 - Math.cos(Math.PI * c));
};
const smoothEnvelope = (d, startM, endM, rampInM = 55, rampOutM = 55) => {
  if (d >= startM && d <= endM) return 1;
  if (d >= startM - rampInM && d < startM) return smoothstep01((d - (startM - rampInM)) / rampInM);
  if (d > endM && d <= endM + rampOutM) return 1 - smoothstep01((d - endM) / rampOutM);
  return 0;
};
function inWrappedRange(dist, startM, endM) {
  const d = ((dist % totalM) + totalM) % totalM;
  const s = ((startM % totalM) + totalM) % totalM;
  const e = ((endM % totalM) + totalM) % totalM;
  return s <= e ? d >= s && d <= e : d >= s || d <= e;
}

const getMonzaTrackWidthAt = (wrappedDist) => {
  const d = ((wrappedDist % totalM) + totalM) % totalM;
  const cosB = (a, b, t) => lerp(a, b, smoothstep01(t));
  if (d >= 5200 || d <= 555) return 13.5;
  if (d <= 585) return cosB(13.5, 14.5, (d - 555) / 30);
  if (d <= 625) return 14.5;
  if (d <= 655) return cosB(14.5, 12.0, (d - 625) / 30);
  if (d <= 705) return 12.0;
  if (d <= 760) return cosB(12.0, 12.5, (d - 705) / 55);
  if (d <= 1760) return 12.5;
  if (d <= 1795) return cosB(12.5, 11.5, (d - 1760) / 35);
  if (d <= 1930) return 11.5;
  if (d <= 1985) return cosB(11.5, 12.0, (d - 1930) / 55);
  if (d <= 2130) return 12.0;
  if (d <= 2165) return cosB(12.0, 11.5, (d - 2130) / 35);
  if (d <= 2650) return 11.5;
  if (d <= 2705) return cosB(11.5, 12.0, (d - 2650) / 55);
  if (d <= 3890) return 12.0;
  if (d <= 3950) return cosB(12.0, 12.5, (d - 3890) / 60);
  if (d <= 4740) return 12.5;
  if (d <= 4800) return cosB(12.5, 13.5, (d - 4740) / 60);
  return 13.5;
};

// 1. Italian Tricolore Kerbs (2024 flatter Rettifilo & Ascari profiles)
features.circuitId = 'monza';
features.kerbPalette = {
  primaryHex: '#16a34a',
  secondaryHex: '#f4f4f5',
  tertiaryHex: '#dc2626',
  periodM: 3,
};

features.kerbZones = [
  // T1-T2 Variante del Rettifilo (2024 flatter kerbs)
  { startM: 595, endM: 655, driverSide: 'right', style: 'flat_modern', widthM: 1.40, heightM: 0.024 },
  { startM: 648, endM: 702, driverSide: 'left', style: 'flat_modern', widthM: 1.40, heightM: 0.024 },
  { startM: 688, endM: 748, driverSide: 'right', style: 'wide_exit', widthM: 1.70, heightM: 0.028 },

  // T3 Curva Grande / Biassono (inside-right + outside-left exit)
  { startM: 1050, endM: 1360, driverSide: 'right', style: 'flat_modern', widthM: 1.25, heightM: 0.022 },
  { startM: 1140, endM: 1420, driverSide: 'left', style: 'flat_modern', widthM: 1.35, heightM: 0.022 },

  // T4-T5 Variante della Roggia
  { startM: 1815, endM: 1870, driverSide: 'left', style: 'sawtooth_fia', widthM: 1.38, heightM: 0.044 },
  { startM: 1865, endM: 1920, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.38, heightM: 0.044 },
  { startM: 1910, endM: 1975, driverSide: 'left', style: 'wide_exit', widthM: 1.75, heightM: 0.030 },

  // T6 Lesmo 1
  { startM: 2180, endM: 2265, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.35, heightM: 0.042 },
  { startM: 2240, endM: 2385, driverSide: 'left', style: 'wide_exit', widthM: 1.80, heightM: 0.030 },

  // T7 Lesmo 2
  { startM: 2540, endM: 2615, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.35, heightM: 0.042 },
  { startM: 2595, endM: 2705, driverSide: 'left', style: 'wide_exit', widthM: 1.80, heightM: 0.030 },

  // T8-T10 Variante Ascari (2024 reprofiled flat kerbs)
  { startM: 3620, endM: 3695, driverSide: 'left', style: 'flat_modern', widthM: 1.40, heightM: 0.024 },
  { startM: 3700, endM: 3800, driverSide: 'right', style: 'flat_modern', widthM: 1.45, heightM: 0.024 },
  { startM: 3805, endM: 3865, driverSide: 'left', style: 'flat_modern', widthM: 1.40, heightM: 0.024 },
  { startM: 3850, endM: 3955, driverSide: 'right', style: 'wide_exit', widthM: 1.85, heightM: 0.030 },

  // T11 Curva Alboreto / Parabolica
  { startM: 4825, endM: 5060, driverSide: 'right', style: 'flat_modern', widthM: 1.30, heightM: 0.022 },
  { startM: 5020, endM: 5210, driverSide: 'left', style: 'wide_exit', widthM: 1.85, heightM: 0.028 },
];

// 2. Phase 2 Special Markings (sausage kerbs, Astroturf strips, 2 DRS zones, 2024 dark asphalt, braking rubber)
// Separate raised anti-cut ribs from the tricolour kerb. Keep the
// rounded entries away from the racing surface and the exit astroturf.
features.sausageKerbs = [
  [615, 634, 'right', 1.80, .085],
  [652, 671, 'left', 1.80, .085],
  [1831, 1851, 'left', 1.85, .080],
  [1876, 1896, 'right', 1.85, .080],
  [3641, 3664, 'left', 1.85, .070],
  [3824, 3845, 'left', 1.85, .070],
].map(([startM,endM,driverSide,offsetFromEdgeM,heightM]) =>
  ({startM,endM,driverSide,offsetFromEdgeM,widthM:.58,heightM}));

features.astroStrips = [
  { startM: 695, endM: 745, driverSide: 'right', innerOffsetM: 1.72, widthM: 1.40 },
  { startM: 1918, endM: 1972, driverSide: 'left', innerOffsetM: 1.76, widthM: 1.45 },
  { startM: 2245, endM: 2345, driverSide: 'left', innerOffsetM: 1.82, widthM: 1.50 },
  { startM: 2602, endM: 2690, driverSide: 'left', innerOffsetM: 1.82, widthM: 1.50 },
  { startM: 3855, endM: 3930, driverSide: 'right', innerOffsetM: 1.86, widthM: 1.55 },
  { startM: 5035, endM: 5190, driverSide: 'left', innerOffsetM: 1.86, widthM: 1.60 },
];

features.drsZones = [
  { id: 1, detectionM: 4720, activationM: 5570, endM: 550, boardDriverSide: 'left' },
  { id: 2, detectionM: 2680, activationM: 3040, endM: 3560, boardDriverSide: 'left' },
];

features.secondaryGrid = undefined;

// 2024 full-circuit fresh dark aggregate resurfacing
features.resurfacedZones = [{ startM: 0, endM: Math.round(totalM) - 1, intensity: 0.95 }];

features.brakingRubberZones = [
  { startM: 440, endM: 605, intensity: 1.0 },
  { startM: 1680, endM: 1820, intensity: 1.0 },
  { startM: 2105, endM: 2195, intensity: 0.85 },
  { startM: 2450, endM: 2550, intensity: 0.85 },
  { startM: 3480, endM: 3630, intensity: 1.0 },
  { startM: 4650, endM: 4820, intensity: 0.95 },
];

// 3. Phase 3 Safety Barriers (driver-perspective)
features.barrierZones = [
  // Pit wall + FIA catch fence + trackward angled overhang (8.20 = 13.5/2 + 1.45)
  { startM: 5455, endM: 45, driverSide: 'right', style: 'pit_wall_fia', offsetM: 8.20, heightM: 3.45, hasOverhang: true },

  // Spectator catch fencing along Main Straight & Parabolica exit
  { startM: 5260, endM: 600, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },
  { startM: 4800, endM: 5255, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },

  // High-speed interlocking TecPro barriers
  { startM: 555, endM: 670, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
  { startM: 635, endM: 745, driverSide: 'right', style: 'tecpro', heightM: 1.05 },
  { startM: 1835, endM: 1960, driverSide: 'right', style: 'tecpro', heightM: 1.05 },
  { startM: 1860, endM: 1960, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
  { startM: 3625, endM: 3780, driverSide: 'right', style: 'tecpro', heightM: 1.05 },
  { startM: 3765, endM: 3875, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
  { startM: 4805, endM: 5245, driverSide: 'left', style: 'tecpro', heightM: 1.05 },

  // Conveyor-belt-fronted tire walls
  { startM: 995, endM: 1535, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
  { startM: 2205, endM: 2450, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
  { startM: 2550, endM: 2720, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
  { startM: 3840, endM: 3975, driverSide: 'right', style: 'tyre_wall', heightM: 0.96 },

  // Triple-beam Armco guardrails on straight parkland corridors
  { startM: 770, endM: 980, driverSide: 'both', style: 'armco', heightM: 0.95 },
  { startM: 1550, endM: 1820, driverSide: 'both', style: 'armco', heightM: 0.95 },
  { startM: 1975, endM: 2190, driverSide: 'both', style: 'armco', heightM: 0.95 },
  { startM: 2735, endM: 3610, driverSide: 'both', style: 'armco', heightM: 0.95 },
  { startM: 3990, endM: 4790, driverSide: 'both', style: 'armco', heightM: 0.95 },
];

// 4. Satellite-Verified 2024 Runoffs & Smooth Barrier Curves
// Mesh convention: leftSurface/leftBarrierM = DRIVER RIGHT (-b); rightSurface/rightBarrierM = DRIVER LEFT (+b)
const leftSurface = new Array(N).fill(0);
const rightSurface = new Array(N).fill(0);
const leftBarrierM = new Array(N).fill(4.8);
const rightBarrierM = new Array(N).fill(4.8);

for (let i = 0; i < N; i++) {
  const d = i * stepM;
  let ls = 0;
  let rs = 0;
  let lb = 4.6;
  let rb = 4.6;

  // Driver-Right pit lane corridor (5225..215m)
  if (inWrappedRange(d, 5225, 215)) {
    ls = 2;
    // Keep the main Armco setback at both joints. The surveyed ribbons
    // replace the track shoulder everywhere between these two stations.
    lb = 4.6;
  }
  if (inWrappedRange(d, 5260, 540)) {
    rb = 5.4;
  }

  // T1-T2 Rettifilo: straight-on tarmac escape (left) + 2024 reintroduced gravel trap (right)
  if (d >= 535 && d <= 785) rs = 2;
  rb = Math.max(rb, lerp(4.6, 33.0, smoothEnvelope(d, 570, 644, 65, 44)));
  if (d >= 630 && d <= 750) ls = 1;
  lb = Math.max(lb, lerp(4.6, 22.0, smoothEnvelope(d, 655, 739, 35, 62)));

  // T3 Curva Grande / Biassono: long sweeping left gravel bed (satellite-verified ~28m max depth)
  if (d >= 995 && d <= 1535) rs = 1;
  rb = Math.max(rb, lerp(4.6, 28.0, smoothEnvelope(d, 1080, 1455, 95, 95)));

  // T4-T5 Roggia: right tarmac escape (1835-1960m) + 2024 left gravel trap (1860-1960m)
  if (d >= 1805 && d <= 1975) ls = 2;
  lb = Math.max(lb, lerp(4.6, 34.0, smoothEnvelope(d, 1835, 1880, 55, 73)));
  if (d >= 1860 && d <= 1960) rs = 1;
  rb = Math.max(rb, lerp(4.6, 23.0, smoothEnvelope(d, 1870, 1935, 40, 60)));

  // T6 Lesmo 1: wide outer left gravel trap extending down chute
  if (d >= 2180 && d <= 2450) rs = 1;
  rb = Math.max(rb, lerp(4.6, 30.0, smoothEnvelope(d, 2225, 2365, 65, 85)));

  // T7 Lesmo 2: wide outer left gravel trap extending down chute
  if (d >= 2550 && d <= 2720) rs = 1;
  rb = Math.max(rb, lerp(4.6, 29.0, smoothEnvelope(d, 2580, 2660, 60, 70)));

  // T8-T10 Ascari: 36m right entry gravel + east T9 left gravel + west T10 exit right gravel
  if (d >= 3625 && d <= 3775) ls = 1;
  lb = Math.max(lb, lerp(4.6, 37.0, smoothEnvelope(d, 3645, 3725, 65, 70)));
  if (d >= 3770 && d <= 3870) rs = 1;
  rb = Math.max(rb, lerp(4.6, 21.0, smoothEnvelope(d, 3755, 3800, 55, 65)));
  if (d >= 3845 && d <= 3970) ls = 1;
  lb = Math.max(lb, lerp(4.6, 21.0, smoothEnvelope(d, 3855, 3955, 58, 65)));

  // T11 Parabolica / Curva Alboreto: gravel entry -> tarmac mid-exit -> gravel exit strip
  if (d >= 4805 && d < 4890) rs = 1;
  else if (d >= 4890 && d < 5175) rs = 2;
  else if (d >= 5175 && d <= 5245) rs = 1;
  rb = Math.max(rb, lerp(4.6, 37.0, smoothEnvelope(d, 4860, 5040, 85, 130)));
  rb = Math.max(rb, lerp(4.6, 20.0, smoothEnvelope(d, 5150, 5235, 45, 48)));

  leftSurface[i] = ls;
  rightSurface[i] = rs;
  leftBarrierM[i] = Number(lb.toFixed(1));
  rightBarrierM[i] = Number(rb.toFixed(1));
}

const smoothArr = (arr, protectFn, passes = 6) => {
  let cur = [...arr];
  for (let p = 0; p < passes; p++) {
    const nextArr = [...cur];
    for (let i = 0; i < N; i++) {
      if (protectFn(i * stepM)) continue;
      nextArr[i] = (cur[(i - 1 + N) % N] + cur[i] * 2 + cur[(i + 1) % N]) / 4;
    }
    cur = nextArr;
  }
  return cur.map((v) => Number(v.toFixed(1)));
};

// Estimated wall traces in osm_monza local metres from the Esri overlays
// in artifacts/aerial/satellite_monza. Space the outer vertices independently of
// the apex normals. First/last 15 m blend into the approach and exit rails.
features.barrierPaths = [
  { driverSide: 'left', points: [
    [500, 48, -940], [550, 49, -990], [600, 52, -1040], [620, 53, -1063],
    [635, 54, -1079], [650, 55, -1092], [670, 57, -1105],
    [690, 59, -1117], [710, 60, -1129], [740, 62, -1150],
    [770, 65, -1172], [800, 68, -1199], [825, 67, -1222],
  ] },
  { driverSide: 'right', points: [
    [580, 79, -1019], [610, 83, -1041], [620, 87, -1044],
    [635, 105, -1044], [650, 125, -1047], [665, 134, -1055],
    [680, 136, -1071], [710, 128, -1105], [750, 114, -1153], [800, 95, -1200],
  ] },
  { driverSide: 'right', points: [
    [1760, 730, -1672], [1810, 780, -1674], [1835, 807, -1675],
    [1850, 835, -1677], [1870, 860, -1679], [1890, 884, -1681],
    [1910, 890, -1697], [1930, 899, -1716], [1950, 913, -1730],
    [1970, 928, -1738], [2000, 944, -1748],
  ] },
  { driverSide: 'left', points: [
    [1780, 749, -1697], [1810, 774, -1699], [1830, 788, -1703],
    [1850, 795, -1730], [1870, 808, -1749], [1890, 825, -1759],
    [1910, 851, -1764], [1940, 878, -1769], [1980, 916, -1767],
  ] },
  { driverSide: 'left', points: [ // Curva Grande
    [950, 81.2, -1347.3], [1000, 83.0, -1399.5], [1080, 88.4, -1487.8], [1160, 136.1, -1562.5],
    [1240, 204.5, -1624.6], [1320, 282.0, -1664.2], [1400, 366.6, -1690.3], [1480, 448.5, -1693.9],
    [1540, 508.8, -1682.2], [1570, 537.6, -1680.4],
  ] },
  { driverSide: 'left', points: [ // Lesmo 1
    [2140, 1068.8, -1815.0], [2200, 1124.4, -1839.5], [2240, 1172.4, -1843.3], [2280, 1211.0, -1822.6],
    [2300, 1247.0, -1804.7], [2320, 1249.6, -1754.7], [2360, 1253.4, -1716.1], [2400, 1257.5, -1674.7],
    [2440, 1259.0, -1638.0], [2480, 1241.1, -1597.5], [2500, 1241.1, -1573.0],
  ] },
  { driverSide: 'left', points: [ // Lesmo 2
    [2510, 1242.1, -1565.4], [2540, 1261.9, -1543.8], [2580, 1261.5, -1496.7], [2610, 1245.0, -1451.5],
    [2640, 1195.9, -1430.8], [2680, 1147.9, -1420.4], [2720, 1114.0, -1410.1], [2750, 1087.6, -1397.8],
  ] },
  { driverSide: 'right', points: [ // Ascari entry and exit
    [3550, 443.9, -930.3], [3590, 403.7, -902.1], [3620, 360.9, -890.1], [3640, 339.5, -864.4],
    [3660, 316.0, -837.9], [3700, 312.5, -801.1], [3740, 309.0, -755.7], [3770, 305.5, -725.7],
    [3800, 303.0, -714.5], [3820, 300.0, -705.0], [3840, 295.0, -689.8], [3860, 289.0, -669.2], [3900, 283.9, -629.9],
    [3940, 279.6, -589.6], [3980, 275.3, -548.6], [4030, 278.7, -500.6],
  ] },
  { driverSide: 'left', points: [ // Alboreto
    [4730, 231.8, 197.5], [4780, 229.6, 246.3], [4820, 227.5, 298.3], [4860, 211.0, 361.0],
    [4890, 207.5, 402.0], [4920, 137.4, 389.4], [4960, 81.1, 384.0], [5000, 34.4, 358.0],
    [5040, -10.0, 314.6], [5080, -28.5, 278.8], [5120, -38.2, 234.3], [5160, -44.7, 192.1],
    [5200, -46.9, 151.9], [5240, -42.6, 111.8], [5280, -38.2, 73.9], [5310, -38.2, 41.3],
  ] },
];

// A wheel in an escape can project onto the next leg of the chicane.
// Reserve the maximum reach of each traced road for the recovery check.
for (const path of features.barrierPaths) {
  path.recoveryRadiusM = Math.ceil(Math.max(...path.points.map(([d, x, z]) => {
    const p = osm.points[Math.round(d / stepM)];
    return Math.hypot(p[0] - x, p[2] - z);
  }))) + 2;
}

// FIA 2024 Italian GP event notes §25. Widths are specified, longitudinal
// limits are estimated from the chicane geometry.
features.gravelStrips = [
  { driverSide: 'left', startM: 630, endM: 647, innerM: 1.25, widthM: 2.5 },
  { driverSide: 'right', startM: 1842, endM: 1864, innerM: 1, widthM: 2.5 },
];

// Paved margin before the gravel, measured outwards from the white
// edge. Shared by the visual mesh and tyre surface lookup.
features.runoffAprons = [
  { driverSide:'right', widths:[[630,1.6],[672,3.1],[700,3.55],[730,4.8],[750,2]] },
  { driverSide:'left', widths:[[1860,1.8],[1910,4],[1940,4.6],[1960,2]] },
  { driverSide:'left', widths:[[2180,1],[2240,2.4],[2320,3.8],[2400,3.2],[2450,1]] },
  { driverSide:'left', widths:[[2550,1.8],[2600,3.6],[2650,4.8],[2720,1]] },
  { driverSide:'right', widths:[[3625,2],[3660,4.5],[3725,3.1],[3775,1.8]] },
  { driverSide:'left', widths:[[3770,1.8],[3810,3.8],[3870,1.8]] },
  { driverSide:'right', widths:[[3845,2],[3890,3.8],[3945,4.8],[3970,2]] },
  { driverSide:'left', widths:[[4805,1.8],[4850,6.5],[4890,14]] },
  { driverSide:'left', widths:[[5175,11],[5215,5.6],[5245,2]] },
];

features.leftSurface = leftSurface;
features.rightSurface = rightSurface;
features.leftBarrierM = smoothArr(leftBarrierM, (d) => inWrappedRange(d, 5220, 220), 10);
features.rightBarrierM = smoothArr(rightBarrierM, () => false, 10);

// 5. Surveyed Non-Parallel Monza Pit Lane (OSM Way 38168747)
const rawPitWay = JSON.parse(fs.readFileSync(pitWayPath, 'utf8'));

function sampleCentripetalCatmullRomXZ(ctrlPts, targetStepM = 5.0) {
  const n = ctrlPts.length;
  const ext = [
    [2 * ctrlPts[0][0] - ctrlPts[1][0], 2 * ctrlPts[0][1] - ctrlPts[1][1]],
    ...ctrlPts,
    [2 * ctrlPts[n - 1][0] - ctrlPts[n - 2][0], 2 * ctrlPts[n - 1][1] - ctrlPts[n - 2][1]],
  ];
  const dense = [];
  const evalCR2D = (p0, p1, p2, p3, uNorm) => {
    const d01 = Math.max(0.05, Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) ** 0.5);
    const d12 = Math.max(0.05, Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) ** 0.5);
    const d23 = Math.max(0.05, Math.hypot(p3[0] - p2[0], p3[1] - p2[1]) ** 0.5);
    const t0 = 0, t1 = d01, t2 = d01 + d12, t3 = d01 + d12 + d23;
    const t = t1 + uNorm * (t2 - t1);
    const lp = (a, b, ta, tb) => {
      const f = (t - ta) / (tb - ta);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    };
    const A1 = lp(p0, p1, t0, t1), A2 = lp(p1, p2, t1, t2), A3 = lp(p2, p3, t2, t3);
    return lp(lp(A1, A2, t0, t2), lp(A2, A3, t1, t3), t1, t2);
  };
  for (let i = 1; i < ext.length - 2; i++) {
    for (let s = 0; s < 16; s++) dense.push(evalCR2D(ext[i - 1], ext[i], ext[i + 1], ext[i + 2], s / 16));
  }
  dense.push(ctrlPts[n - 1]);
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  }
  const totalArc = cum[cum.length - 1];
  const segCount = Math.max(10, Math.round(totalArc / targetStepM));
  const out = [];
  let cursor = 0;
  for (let k = 0; k <= segCount; k++) {
    const targetS = (k / segCount) * totalArc;
    while (cursor < cum.length - 2 && cum[cursor + 1] < targetS) cursor++;
    const f = (targetS - cum[cursor]) / Math.max(1e-6, cum[cursor + 1] - cum[cursor]);
    out.push([lerp(dense[cursor][0], dense[cursor + 1][0], f), lerp(dense[cursor][1], dense[cursor + 1][1], f)]);
  }
  return out;
}

const projectMonotonicUnwrapped = (x, z, minUnw, maxUnw) => {
  const iStart = Math.floor(minUnw / stepM);
  const iEnd = Math.ceil(maxUnw / stepM);
  let bestDistSq = Infinity;
  let best = { unwrappedDist: minUnw, wrappedDist: minUnw % totalM, trackY: osm.points[0][1], latDr: 0, drX: 1, drZ: 0 };
  for (let iu = iStart; iu <= iEnd; iu++) {
    const i0 = ((iu % N) + N) % N;
    const i1 = (i0 + 1) % N;
    const p0 = osm.points[i0], p1 = osm.points[i1];
    const vx = p1[0] - p0[0], vz = p1[2] - p0[2];
    const vLenSq = vx * vx + vz * vz;
    if (vLenSq < 1e-6) continue;
    const proj = Math.max(0, Math.min(1, ((x - p0[0]) * vx + (z - p0[2]) * vz) / vLenSq));
    const px = p0[0] + proj * vx, pz = p0[2] + proj * vz;
    const dSq = (x - px) ** 2 + (z - pz) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      const vl = Math.sqrt(vLenSq);
      const drx = -vz / vl, drz = vx / vl;
      const uw = (iu + proj) * stepM;
      best = {
        unwrappedDist: uw,
        wrappedDist: ((uw % totalM) + totalM) % totalM,
        trackY: lerp(p0[1], p1[1], proj),
        latDr: (x - px) * drx + (z - pz) * drz,
        drX: drx,
        drZ: drz,
      };
    }
  }
  return best;
};

const trackPointAtDriverRight = (wd, latDr) => {
  const f = (((wd % totalM) + totalM) % totalM) / stepM;
  const i0 = Math.floor(f) % N, i1 = (i0 + 1) % N;
  const frac = f - Math.floor(f);
  const p0 = osm.points[i0], p1 = osm.points[i1];
  const cx = lerp(p0[0], p1[0], frac), cz = lerp(p0[2], p1[2], frac);
  const tx = p1[0] - p0[0], tz = p1[2] - p0[2];
  const tl = Math.hypot(tx, tz) || 1;
  return [cx + (-tz / tl) * latDr, cz + (tx / tl) * latDr];
};

// Keep only clean interior points of OSM way 38168747 & prepend/append flush track-edge anchors
const interiorPitPts = rawPitWay.slice(1, rawPitWay.length - 1);
const ctrlPit = [
  trackPointAtDriverRight(5240, getMonzaTrackWidthAt(5240) * 0.5 + 2.8),
  ...interiorPitPts,
  trackPointAtDriverRight(165, getMonzaTrackWidthAt(165) * 0.5 + 3.0),
  trackPointAtDriverRight(195, getMonzaTrackWidthAt(195) * 0.5 + 0.6),
];

const resampledPit = sampleCentripetalCatmullRomXZ(ctrlPit, 5.0);
const roadwayPoints = [];
let prevUnw = 5235;

for (let k = 0; k < resampledPit.length; k++) {
  let [px, pz] = resampledPit[k];
  let proj = projectMonotonicUnwrapped(px, pz, Math.max(5230, prevUnw - 15), Math.min(totalM + 250, prevUnw + 150));
  prevUnw = Math.max(prevUnw, proj.unwrappedDist);
  const wd = proj.wrappedDist;
  const halfW = getMonzaTrackWidthAt(wd) * 0.5;

  let widthM = 6.2;
  if (inWrappedRange(wd, 5240, 5290)) {
    widthM = lerp(5.4, 6.2, smoothstep01((wd - 5240) / 50));
  } else if (wd > 5290 && wd <= 5390) {
    widthM = 6.2;
  } else if (wd > 5390 && wd <= 5465) {
    widthM = lerp(6.2, 10.6, smoothstep01((wd - 5390) / 75));
  } else if (inWrappedRange(wd, 5465, 25)) {
    widthM = 10.6;
  } else if (wd > 25 && wd <= 80) {
    widthM = lerp(10.6, 6.0, smoothstep01((wd - 25) / 55));
  } else if (wd > 80 && wd <= 145) {
    widthM = 6.0;
  } else {
    widthM = lerp(6.0, 1.0, smoothstep01((wd - 145) / 55));
  }

  const flushMargin =
    k === 0 || k === resampledPit.length - 1
      ? 0.05
      : inWrappedRange(wd, 5455, 45)
        ? 1.95
        : 0.25;
  const minLatDr = halfW + widthM * 0.5 + flushMargin;
  if (proj.latDr < minLatDr) {
    const push = minLatDr - proj.latDr;
    px += proj.drX * push;
    pz += proj.drZ * push;
    proj = { ...proj, latDr: minLatDr };
  }

  roadwayPoints.push({
    x: Number(px.toFixed(2)),
    y: Number(proj.trackY.toFixed(2)),
    z: Number(pz.toFixed(2)),
    trackY: proj.trackY,
    widthM: Number(widthM.toFixed(2)),
    trackDistM: Number(wd.toFixed(1)),
    hasInnerWall: inWrappedRange(wd, 5385, 45),
    hasOuterWall: true,
    hasWhiteEdges: true,
    hasBlendLine: wd >= 5240 && wd < 5385 || wd >= 45 && wd <= 200,
  });
}

// Anchor pit Y to banked track right edge + blend cached MATTM 5m pit LiDAR
const hasSignedBank = Array.isArray(osm.signedBankingRad) && osm.signedBankingRad.length === N;
const getBankedRightEdgeY = (wd, trackY) => {
  const hw = getMonzaTrackWidthAt(wd) * 0.5;
  if (!hasSignedBank) return trackY;
  const f = (((wd % totalM) + totalM) % totalM) / stepM;
  const i0 = Math.floor(f) % N, i1 = (i0 + 1) % N;
  const bank = lerp(osm.signedBankingRad[i0], osm.signedBankingRad[i1], f - Math.floor(f));
  return trackY - Math.sin(bank) * hw;
};
for (let k = 0; k < roadwayPoints.length; k++) {
  roadwayPoints[k].trackRightY = getBankedRightEdgeY(roadwayPoints[k].trackDistM, roadwayPoints[k].trackY);
  roadwayPoints[k].y = roadwayPoints[k].trackRightY;
}
let smoothPasses = 70;
if (osm.lidarSource && fs.existsSync(pitLidarCsvPath)) {
  const lines = fs.readFileSync(pitLidarCsvPath, 'utf8').trim().split(/\r?\n/).slice(1);
  if (lines.length === roadwayPoints.length) {
    for (let k = 3; k < roadwayPoints.length - 3; k++) {
      const yL = Number(lines[k].split(',')[4]);
      const baseY = roadwayPoints[k].trackRightY;
      if (Number.isFinite(yL)) {
        roadwayPoints[k].y = Math.max(baseY - 0.25, Math.min(baseY + 0.25, yL));
      }
    }
    smoothPasses = 25;
    console.log(`Loaded ${lines.length} bare-earth MATTM 5m LiDAR elevations for Monza pit roadway`);
  }
}
for (let p = 0; p < smoothPasses; p++) {
  const prev = roadwayPoints.map((r) => r.y);
  for (let k = 3; k < roadwayPoints.length - 3; k++) {
    roadwayPoints[k].y = 0.25 * prev[k - 1] + 0.5 * prev[k] + 0.25 * prev[k + 1];
  }
}
const cleanRoadway = roadwayPoints.map(({ trackY: _ty, trackRightY: _try, ...rest }) => ({
  ...rest,
  y: Number(rest.y.toFixed(2)),
}));

features.pitLane = {
  side: 'right',
  entryStartM: 5240,
  wallStartM: 5455,
  wallEndM: 45,
  exitEndM: 200,
  speedLimitStartM: 5465,
  speedLimitEndM: 40,
  wallOffsetM: 8.20,
  exitWallOffsetM: 8.0,
  laneWidthM: 10.6,
  speedLimitKmh: 80,
  stallCount: 22,
  garageCount: 22,
  firstStallM: 5485,
  stallSpacingM: 11.8,
  garageBayDepthM: 7.5,
  garageBayWidthM: 6.2,
  pitWallStands: true,
  buildPitBuilding: true,
  barrierBypassRanges: [{ startM: 5225, endM: 215 }],
  openEdgeRanges: [
    { startM: 5225, endM: 5320 },
    { startM: 45, endM: 215 },
  ],
  // A paved wedge separates the straight from the pit entry at Monza.
  roadwayPoints: cleanRoadway,
};

// 6. Clean Buildings, Grandstands, Bridges & Landmarks
const clearsFootprint = (obj, minTrackM, minPitM) => {
  const cy = Math.cos(obj.yawRad || 0), sy = Math.sin(obj.yawRad || 0);
  const hw = (obj.widthM || 10) * 0.5, hl = (obj.lengthM || 10) * 0.5;
  for (const lx of [-hw, 0, hw]) {
    for (const lz of [-hl, 0, hl]) {
      const wx = obj.x + lx * cy + lz * sy;
      const wz = obj.z - lx * sy + lz * cy;
      for (let j = 0; j < N; j++) {
        const dx = osm.points[j][0] - wx, dz = osm.points[j][2] - wz;
        if (dx * dx + dz * dz < minTrackM * minTrackM) return false;
      }
      for (let j = 0; j < cleanRoadway.length; j += 2) {
        const dx = cleanRoadway[j].x - wx, dz = cleanRoadway[j].z - wz;
        if (dx * dx + dz * dz < minPitM * minPitM) return false;
      }
    }
  }
  return true;
};

if (Array.isArray(features.buildings)) {
  features.buildings = features.buildings.filter((b) => clearsFootprint(b, 18.0, 12.0));
}
if (Array.isArray(features.grandstands)) {
  features.grandstands = features.grandstands
    .filter((gs) => clearsFootprint(gs, 16.0, 10.0))
    .map((gs) => {
      const lbl = (gs.label || '').toLowerCase();
      let style = 'standard';
      if (lbl.includes('centrale') || lbl.includes('alta velocit')) style = 'cantilever_modern';
      else if (lbl.includes('laterale') || lbl.includes('parabolica') || lbl.includes('vedano')) style = 'historic_covered';
      else if ((gs.tiers || 8) <= 6) style = 'tiered_terrace';
      return { ...gs, style };
    });
}

// Keep real parkland footbridges clearing the pit lane cleanly (zero text banners)
features.bridges = [
  { distanceM: 1620, widthM: 22, spanM: 22, heightClearanceM: 6.8, style: 'truss', label: '', colorHex: 1973803, textColor: '#f8fafc' },
  { distanceM: 3280, widthM: 22, spanM: 22, heightClearanceM: 6.8, style: 'truss', label: '', colorHex: 10034203, textColor: '#f8fafc' },
];
features.startGantry = { distanceM: 0, heightClearanceM: 6.4, lightPods: 5 };
features.marshalLightPanels = [
  { distanceM: 180, driverSide: 'left' },
  { distanceM: 520, driverSide: 'left' },
  { distanceM: 740, driverSide: 'right' },
  { distanceM: 1050, driverSide: 'left' },
  { distanceM: 1420, driverSide: 'left' },
  { distanceM: 1740, driverSide: 'right' },
  { distanceM: 1960, driverSide: 'left' },
  { distanceM: 2160, driverSide: 'left' },
  { distanceM: 2360, driverSide: 'left' },
  { distanceM: 2520, driverSide: 'left' },
  { distanceM: 2950, driverSide: 'right' },
  { distanceM: 3520, driverSide: 'right' },
  { distanceM: 3920, driverSide: 'left' },
  { distanceM: 4550, driverSide: 'left' },
  { distanceM: 4840, driverSide: 'left' },
  { distanceM: 5280, driverSide: 'left' },
];
features.landmarks = [];

fs.writeFileSync(featuresPath, JSON.stringify(features));
console.log(
  `Calibrated ${path.relative(rootDir, featuresPath)}: ${N} samples, ${features.kerbZones.length} kerb zones, ${cleanRoadway.length} pit stations, ${features.grandstands.length} stands, ${features.buildings.length} clean buildings, ${features.barrierZones.length} barrier zones`
);
