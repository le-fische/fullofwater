#!/usr/bin/env node
/**
 * Satellite-verified 1:1 Red Bull Ring (Spielberg, Austria — 4.318 km, 10 turns, 2024 FIA Grade 1 spec):
 * - Austrian Red/White kerbs, corner-specific profiles & 4m longitudinal ramps
 * - 3D sausage kerbs, Astroturf exit strips, 3 FIA DRS zones, braking rubber grooves
 * - Surveyed non-parallel Boxenstraße pit lane (OSM way 289111668, 3735m -> 475m, 80 km/h)
 * - 2024 T9 Rindt & T10 Red Bull Mobile perimeter gravel traps + T4/T5/T6/T7 massive traps
 * - Phase 3 safety barriers (pitwall w/ overhang, catch fencing, TecPro, tyre walls, Armco)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const trackDir = path.join(rootDir, 'tracks', 'red_bull_ring');
const featuresPath = path.join(trackDir, 'features.json');
const osmPath = path.join(trackDir, 'osm_red_bull_ring.json');
const extrasPath = path.join(trackDir, 'rbr_osm_extras.json');
const pitLidarCsvPath = path.join(trackDir, 'rbr_pit_lidar_1m.csv');

const osm = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
const extras = JSON.parse(fs.readFileSync(extrasPath, 'utf8'));
const N = osm.points.length;
const stepM = osm.step || 5.0;
const totalM = osm.total || N * stepM;

const lerp = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));
const smoothstep01 = (t) => {
  const c = Math.max(0, Math.min(1, t));
  return 0.5 * (1 - Math.cos(Math.PI * c));
};
const smoothEnvelope = (d, startM, endM, rampInM = 50, rampOutM = 50) => {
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

const getRbrTrackWidthAt = (wd) => {
  const d = ((wd % totalM) + totalM) % totalM;
  const cosB = (a, b, t) => lerp(a, b, smoothstep01(t));
  if (d >= 3950 || d <= 285) return 14.0;
  if (d <= 315) return cosB(14.0, 15.0, (d - 285) / 30);
  if (d <= 385) return 15.0;
  if (d <= 435) return cosB(15.0, 13.0, (d - 385) / 50);
  if (d <= 1185) return 13.0;
  if (d <= 1220) return cosB(13.0, 14.5, (d - 1185) / 35);
  if (d <= 1330) return 14.5;
  if (d <= 1385) return cosB(14.5, 12.5, (d - 1330) / 55);
  if (d <= 1995) return 12.5;
  if (d <= 2030) return cosB(12.5, 14.0, (d - 1995) / 35);
  if (d <= 2160) return 14.0;
  if (d <= 2210) return cosB(14.0, 12.2, (d - 2160) / 50);
  if (d <= 3150) return 12.2;
  if (d <= 3210) return cosB(12.2, 12.5, (d - 3150) / 60);
  if (d <= 3550) return 12.5;
  if (d <= 3595) return cosB(12.5, 13.5, (d - 3550) / 45);
  return 13.5;
};

const features = {
  circuitId: 'red_bull_ring',
  nightLighting: 'none',
  kerbPalette: {
    primaryHex: '#dc2626',
    secondaryHex: '#f8fafc',
    periodM: 2,
  },
  defaultRunoffSurface: 0,
  kerbZones: [
    // T1 Niki Lauda Kurve (Right)
    { startM: 300, endM: 365, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.40, heightM: 0.044 },
    { startM: 345, endM: 430, driverSide: 'left', style: 'wide_exit', widthM: 1.85, heightM: 0.030 },

    // T3 Remus uphill hairpin (Right)
    { startM: 1235, endM: 1305, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.42, heightM: 0.048 },
    { startM: 1285, endM: 1365, driverSide: 'left', style: 'wide_exit', widthM: 1.85, heightM: 0.030 },

    // T4 Schlossgold (Right)
    { startM: 2040, endM: 2135, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.40, heightM: 0.046 },
    { startM: 2105, endM: 2210, driverSide: 'left', style: 'wide_exit', widthM: 1.85, heightM: 0.032 },

    // T5 fast sweep (Right)
    { startM: 2285, endM: 2375, driverSide: 'right', style: 'low_profile', widthM: 1.25, heightM: 0.024 },

    // T6 Rauch (Left)
    { startM: 2510, endM: 2605, driverSide: 'left', style: 'sawtooth_fia', widthM: 1.40, heightM: 0.046 },
    { startM: 2575, endM: 2705, driverSide: 'right', style: 'wide_exit', widthM: 1.85, heightM: 0.032 },

    // T7 Würth Kurve (Left)
    { startM: 2860, endM: 2945, driverSide: 'left', style: 'sawtooth_fia', widthM: 1.38, heightM: 0.042 },
    { startM: 2925, endM: 3005, driverSide: 'right', style: 'wide_exit', widthM: 1.75, heightM: 0.030 },

    // T8 fast right kink
    { startM: 3035, endM: 3125, driverSide: 'right', style: 'low_profile', widthM: 1.25, heightM: 0.024 },
    { startM: 3105, endM: 3180, driverSide: 'left', style: 'flat_modern', widthM: 1.45, heightM: 0.024 },

    // T9 Rindt (Right)
    { startM: 3585, endM: 3675, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.40, heightM: 0.044 },
    { startM: 3645, endM: 3745, driverSide: 'left', style: 'wide_exit', widthM: 1.90, heightM: 0.032 },

    // T10 Red Bull Mobile (Right)
    { startM: 3825, endM: 3905, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.40, heightM: 0.044 },
    { startM: 3885, endM: 3985, driverSide: 'left', style: 'wide_exit', widthM: 1.90, heightM: 0.032 },
  ],
  sausageKerbs: [
    { startM: 315, endM: 338, driverSide: 'right', offsetFromEdgeM: 1.56, widthM: 0.44, heightM: 0.072 },
    { startM: 1255, endM: 1280, driverSide: 'right', offsetFromEdgeM: 1.56, widthM: 0.44, heightM: 0.072 },
    { startM: 2060, endM: 2085, driverSide: 'right', offsetFromEdgeM: 1.56, widthM: 0.44, heightM: 0.070 },
    { startM: 2530, endM: 2555, driverSide: 'left', offsetFromEdgeM: 1.56, widthM: 0.44, heightM: 0.070 },
    { startM: 3610, endM: 3632, driverSide: 'right', offsetFromEdgeM: 1.56, widthM: 0.44, heightM: 0.068 },
    { startM: 3845, endM: 3868, driverSide: 'right', offsetFromEdgeM: 1.56, widthM: 0.44, heightM: 0.068 },
  ],
  astroStrips: [
    { startM: 355, endM: 428, driverSide: 'left', innerOffsetM: 1.86, widthM: 1.55 },
    { startM: 1295, endM: 1362, driverSide: 'left', innerOffsetM: 1.86, widthM: 1.55 },
    { startM: 2115, endM: 2205, driverSide: 'left', innerOffsetM: 1.86, widthM: 1.55 },
    { startM: 2585, endM: 2698, driverSide: 'right', innerOffsetM: 1.86, widthM: 1.55 },
    { startM: 3655, endM: 3740, driverSide: 'left', innerOffsetM: 1.92, widthM: 1.50 },
    { startM: 3895, endM: 3980, driverSide: 'left', innerOffsetM: 1.92, widthM: 1.50 },
  ],
  // 3 Authentic Red Bull Ring FIA DRS zones
  drsZones: [
    { id: 1, detectionM: 3740, activationM: 4160, endM: 290, boardDriverSide: 'left' },
    { id: 2, detectionM: 170, activationM: 520, endM: 1210, boardDriverSide: 'left' },
    { id: 3, detectionM: 1200, activationM: 1410, endM: 2010, boardDriverSide: 'left' },
  ],
  resurfacedZones: [{ startM: 3800, endM: 4100, intensity: 0.75 }],
  brakingRubberZones: [
    { startM: 190, endM: 325, intensity: 1.0 },
    { startM: 1110, endM: 1265, intensity: 1.0 },
    { startM: 1920, endM: 2065, intensity: 0.95 },
    { startM: 2430, endM: 2540, intensity: 0.85 },
    { startM: 2780, endM: 2890, intensity: 0.85 },
    { startM: 3500, endM: 3615, intensity: 0.95 },
  ],
  barrierZones: [
    // Concrete pit wall + FIA catch fence + trackward angled overhang (8.45 = 14.0/2 + 1.45)
    { startM: 3985, endM: 290, driverSide: 'right', style: 'pit_wall_fia', offsetM: 8.45, heightM: 3.45, hasOverhang: true },

    // Spectator catch fencing along S/F Grandstand & Red Bull Tribüne
    { startM: 3950, endM: 320, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },
    { startM: 550, endM: 1180, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },

    // High-speed interlocking TecPro barriers
    { startM: 280, endM: 430, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
    { startM: 1200, endM: 1360, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
    { startM: 2015, endM: 2200, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
    { startM: 2500, endM: 2715, driverSide: 'right', style: 'tecpro', heightM: 1.05 },
    { startM: 3580, endM: 3750, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
    { startM: 3815, endM: 3985, driverSide: 'left', style: 'tecpro', heightM: 1.05 },

    // Conveyor-belt-fronted tire walls
    { startM: 2245, endM: 2405, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
    { startM: 2800, endM: 3000, driverSide: 'right', style: 'tyre_wall', heightM: 0.96 },
    { startM: 3025, endM: 3185, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },

    // Triple-beam Armco guardrails on alpine straight corridors
    { startM: 1390, endM: 1990, driverSide: 'both', style: 'armco', heightM: 0.95 },
    { startM: 3210, endM: 3550, driverSide: 'both', style: 'armco', heightM: 0.95 },
  ],
  leftBarrierM: [],
  rightBarrierM: [],
  leftSurface: [],
  rightSurface: [],
  grandstands: [],
  buildings: [],
  forestPolygons: [],
  hasRealForestMap: false,
  escapeRoads: [],
  tunnels: [],
  bridges: [
    { distanceM: 110, widthM: 22, spanM: 22, heightClearanceM: 6.8, style: 'truss', label: '', colorHex: 1973803, textColor: '#f8fafc' },
    { distanceM: 650, widthM: 22, spanM: 22, heightClearanceM: 6.8, style: 'truss', label: '', colorHex: 10034203, textColor: '#f8fafc' },
    { distanceM: 3320, widthM: 22, spanM: 22, heightClearanceM: 6.8, style: 'truss', label: '', colorHex: 1973803, textColor: '#f8fafc' },
  ],
  landmarks: [],
};

// 2024 Red Bull Ring runoffs & smooth continuous barrier curves
const leftSurface = new Array(N).fill(0);
const rightSurface = new Array(N).fill(0);
const leftBarrierM = new Array(N).fill(4.8);
const rightBarrierM = new Array(N).fill(4.8);

for (let i = 0; i < N; i++) {
  const d = i * stepM;
  let ls = 0; // driver right (-b)
  let rs = 0; // driver left (+b)
  let lb = 4.6;
  let rb = 4.6;

  // Driver-Right Boxenstraße pit corridor (3720..495m)
  if (inWrappedRange(d, 3720, 495)) {
    ls = 2;
    lb = 1.2;
  }
  if (inWrappedRange(d, 3950, 320)) {
    rb = 5.4;
  }

  // T1 Niki Lauda Kurve: left paved escape + red/white runoff apron
  if (d >= 270 && d <= 430) rs = 2;
  rb = Math.max(rb, lerp(4.6, 18.0, smoothEnvelope(d, 270, 430, 65, 70)));

  // T3 Remus: left paved escape runoff
  if (d >= 1190 && d <= 1360) rs = 2;
  rb = Math.max(rb, lerp(4.6, 20.0, smoothEnvelope(d, 1190, 1360, 75, 75)));

  // T4 Schlossgold to T5 fast sweep: continuous massive outer left gravel trap
  if (d >= 2030 && d <= 2435) rs = 1;
  rb = Math.max(rb, lerp(4.6, 21.5, smoothEnvelope(d, 2030, 2435, 90, 90)));

  // T6 Rauch: massive right gravel trap (starts after grass approach at 2565m)
  if (d >= 2565 && d <= 2725) ls = 1;
  lb = Math.max(lb, lerp(4.6, 23.0, smoothEnvelope(d, 2565, 2725, 90, 95)));

  // T7 Würth Kurve: right gravel trap
  if (d >= 2795 && d <= 3005) ls = 1;
  lb = Math.max(lb, lerp(4.6, 20.0, smoothEnvelope(d, 2795, 3005, 85, 85)));

  // T8 exit: continuous outer left gravel trap
  if (d >= 3035 && d <= 3195) rs = 1;
  rb = Math.max(rb, lerp(4.6, 15.0, smoothEnvelope(d, 3035, 3195, 80, 80)));

  // 2024 T9 Rindt: perimeter gravel trap behind exit kerb (kills track limits!)
  if (d >= 3630 && d <= 3770) rs = 1;
  rb = Math.max(rb, lerp(4.6, 20.0, smoothEnvelope(d, 3630, 3770, 85, 85)));

  // 2024 T10 Red Bull Mobile: gravel + tarmac outer runoff
  if (d >= 3810 && d < 3920) rs = 1;
  else if (d >= 3920 && d <= 3990) rs = 2;
  rb = Math.max(rb, lerp(4.6, 21.0, smoothEnvelope(d, 3810, 3990, 90, 90)));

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

features.leftSurface = leftSurface;
features.rightSurface = rightSurface;
features.leftBarrierM = smoothArr(leftBarrierM, (d) => inWrappedRange(d, 3715, 500), 40);
features.rightBarrierM = smoothArr(rightBarrierM, () => false, 40);

// Surveyed Non-Parallel Boxenstraße Pit Lane (OSM way 289111668)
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

// Skip pre-entry OSM nodes (idx 0..2 sit at s=3712..3731m behind our 3735m anchor)
const pitInterior = extras.pitWayXz.slice(3, extras.pitWayXz.length - 1);
const ctrlPit = [
  trackPointAtDriverRight(3735, getRbrTrackWidthAt(3735) * 0.5 + 3.0),
  ...pitInterior,
  trackPointAtDriverRight(445, getRbrTrackWidthAt(445) * 0.5 + 2.8),
  trackPointAtDriverRight(475, getRbrTrackWidthAt(475) * 0.5 + 0.6),
];

const resampledPit = sampleCentripetalCatmullRomXZ(ctrlPit, 5.0);
const roadwayPoints = [];
let prevUnw = 3730;

for (let k = 0; k < resampledPit.length; k++) {
  let [px, pz] = resampledPit[k];
  let proj = projectMonotonicUnwrapped(px, pz, Math.max(3725, prevUnw - 15), Math.min(totalM + 510, prevUnw + 150));
  prevUnw = Math.max(prevUnw, proj.unwrappedDist);
  const wd = proj.wrappedDist;
  const halfW = getRbrTrackWidthAt(wd) * 0.5;

  let widthM = 6.2;
  if (inWrappedRange(wd, 3735, 3785)) {
    widthM = lerp(5.4, 6.4, smoothstep01((wd - 3735) / 50));
  } else if (wd > 3785 && wd <= 3940) {
    widthM = 6.4;
  } else if (wd > 3940 && wd <= 3995) {
    widthM = lerp(6.4, 10.4, smoothstep01((wd - 3940) / 55));
  } else if (inWrappedRange(wd, 3995, 295)) {
    widthM = 10.4;
  } else if (wd > 295 && wd <= 345) {
    widthM = lerp(10.4, 6.2, smoothstep01((wd - 295) / 50));
  } else if (wd > 345 && wd <= 415) {
    widthM = 6.2;
  } else {
    widthM = lerp(6.2, 1.0, smoothstep01((wd - 415) / 60));
  }

  const flushMargin =
    k === 0 || k === resampledPit.length - 1
      ? 0.05
      : inWrappedRange(wd, 3985, 310)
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
    hasInnerWall: inWrappedRange(wd, 3785, 410),
    hasOuterWall: true,
    hasWhiteEdges: true,
    hasBlendLine: inWrappedRange(wd, 3730, 3790) || (wd >= 408 && wd <= 478),
  });
}

// Anchor pit Y to banked track right edge + blend cached Styria 1m ALS pit LiDAR
const hasSignedBank = Array.isArray(osm.signedBankingRad) && osm.signedBankingRad.length === N;
const getBankedRightEdgeY = (wd, trackY) => {
  const hw = getRbrTrackWidthAt(wd) * 0.5;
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
let smoothPasses = 12;
if (osm.lidarSource && fs.existsSync(pitLidarCsvPath)) {
  const lines = fs.readFileSync(pitLidarCsvPath, 'utf8').trim().split(/\r?\n/).slice(1);
  if (lines.length === roadwayPoints.length) {
    for (let k = 3; k < roadwayPoints.length - 3; k++) {
      const yL = Number(lines[k].split(',')[4]);
      const baseY = roadwayPoints[k].trackRightY;
      if (Number.isFinite(yL)) {
        const wd = roadwayPoints[k].trackDistM;
        const tol = wd >= 430 || inWrappedRange(wd, 3735, 3775) ? 0.08 : 0.35;
        roadwayPoints[k].y = Math.max(baseY - tol, Math.min(baseY + tol, yL));
      }
    }
    smoothPasses = 12;
    console.log(`Loaded ${lines.length} bare-earth Styria 1m ALS LiDAR elevations for RBR pit roadway`);
  }
}
for (let p = 0; p < smoothPasses; p++) {
  const prev = roadwayPoints.map((r) => r.y);
  for (let k = 3; k < roadwayPoints.length - 3; k++) {
    roadwayPoints[k].y = 0.25 * prev[k - 1] + 0.5 * prev[k] + 0.25 * prev[k + 1];
  }
}
// Keep pit exit merge flush with the convex banked T1 crest (no smoothing sag below main track)
for (let k = 0; k < roadwayPoints.length; k++) {
  const wd = roadwayPoints[k].trackDistM;
  if (wd >= 285 && wd <= 475) {
    roadwayPoints[k].y = roadwayPoints[k].trackRightY;
  }
}
const cleanRoadway = roadwayPoints.map(({ trackY: _ty, trackRightY: _try, ...rest }) => ({
  ...rest,
  y: Number(rest.y.toFixed(2)),
}));

features.pitLane = {
  side: 'right',
  entryStartM: 3735,
  wallStartM: 3985,
  wallEndM: 290,
  exitEndM: 475,
  speedLimitStartM: 3995,
  speedLimitEndM: 290,
  wallOffsetM: 8.45,
  exitWallOffsetM: 8.0,
  laneWidthM: 10.4,
  speedLimitKmh: 80,
  stallCount: 22,
  garageCount: 22,
  firstStallM: 4015,
  stallSpacingM: 11.5,
  garageBayDepthM: 7.5,
  garageBayWidthM: 6.2,
  pitWallStands: true,
  buildPitBuilding: true,
  barrierBypassRanges: [{ startM: 3720, endM: 495 }],
  openEdgeRanges: [
    { startM: 3725, endM: 3785 },
    { startM: 410, endM: 480 },
  ],
  roadwayPoints: cleanRoadway,
};

// Clean OSM Grandstands (>= 16m from track, >= 10m from pit lane)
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

features.grandstands = (extras.grandstands || [])
  .filter((gs) => clearsFootprint(gs, 16.0, 10.0))
  .map((gs) => {
    const lbl = (gs.label || '').toLowerCase();
    let style = 'standard';
    if (lbl.includes('start') || lbl.includes('red bull') || lbl.includes('steiermark')) style = 'cantilever_modern';
    else if ((gs.tiers || 8) >= 8) style = 'historic_covered';
    else style = 'tiered_terrace';
    return { ...gs, style };
  });

fs.writeFileSync(featuresPath, JSON.stringify(features));
console.log(
  `Calibrated ${path.relative(rootDir, featuresPath)}: ${N} samples, ${features.kerbZones.length} kerb zones, ${cleanRoadway.length} pit stations, ${features.grandstands.length} stands, ${features.barrierZones.length} barrier zones`
);
