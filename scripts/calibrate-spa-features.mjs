#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const featuresPath = path.join(rootDir, 'tracks', 'spa_francorchamps', 'features.json');
const osmPath = path.join(rootDir, 'tracks', 'spa_francorchamps', 'osm_spa_francorchamps.json');
const circuitConfigPath = path.join(rootDir, 'tracks', 'spa_francorchamps', 'circuit-config.json');

const features = JSON.parse(fs.readFileSync(featuresPath, 'utf8'));
const osm = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
const circuitConfig = JSON.parse(fs.readFileSync(circuitConfigPath, 'utf8'));

const N = osm.points.length; // 1399 samples @ 5m = 6993.6m
const stepM = osm.step || 5;
const totalM = osm.total || N * stepM;

function inWrappedRange(dist, startM, endM) {
  const d = ((dist % totalM) + totalM) % totalM;
  const s = ((startM % totalM) + totalM) % totalM;
  const e = ((endM % totalM) + totalM) % totalM;
  return s <= e ? d >= s && d <= e : d >= s || d <= e;
}

// 0. Full-lap 1:1 Spa-Francorchamps elevation model (monotone cubic Hermite PCHIP + 80-pass circular fairing)
// ONLY runs when Wallonia 50cm bare-earth LiDAR has not been loaded into osm_spa_francorchamps.json.
if (!osm.lidarSource) {
  const anchorPairs = [
    [0, 419.80],      // Start/Finish straight (+2.45% uphill climb)
    [180, 424.20],    // Mid F1 straight
    [360, 428.60],    // La Source braking crest
    [400, 428.80],    // La Source apex
    [520, 423.20],    // Endurance upper descent
    [740, 411.50],    // Endurance mid descent
    [950, 396.80],    // Eau Rouge approach
    [1040, 392.50],   // Eau Rouge valley bottom (compression)
    [1150, 404.00],   // Raidillon lower climb
    [1275, 423.50],   // Raidillon steep face
    [1365, 435.50],   // Raidillon blind crest
    [1460, 438.20],   // Kemmel Straight entry
    [1950, 452.80],   // Kemmel Straight mid
    [2420, 467.20],   // Les Combes entry
    [2680, 469.50],   // Malmedy summit (highest point)
    [3060, 452.50],   // Bruxelles / Rivage
    [3305, 439.50],   // Speaker's Corner / No-Name
    [3550, 421.50],   // Pouhon approach
    [3815, 403.50],   // Pouhon T10
    [4020, 390.50],   // Pouhon exit
    [4280, 380.00],   // Campus approach
    [4510, 378.50],   // Campus T12
    [4710, 374.50],   // Fagnes T13
    [4965, 370.50],   // Stavelot T14
    [5150, 369.00],   // Stavelot T15 valley floor (lowest point)
    [5350, 372.50],   // Courbe Paul Frere
    [5650, 383.00],   // Blanchimont approach
    [6150, 399.50],   // Blanchimont apex
    [6520, 412.80],   // Bus Stop approach
    [6615, 415.45],   // Bus Stop braking crest
    [6685, 414.70],   // Bus Stop T18 entry dip
    [6745, 412.75],   // Bus Stop apex downhill
    [6790, 412.20],   // Bus Stop T19 trough
    [6835, 413.45],   // Bus Stop exit climb start
    [6905, 416.65],   // F1 straight dramatic uphill climb
    [totalM, 419.80], // Closed loop return to Start/Finish
  ];

  const m = anchorPairs.length;
  const h = [];
  const delta = [];
  for (let k = 0; k < m - 1; k++) {
    h.push(anchorPairs[k + 1][0] - anchorPairs[k][0]);
    delta.push((anchorPairs[k + 1][1] - anchorPairs[k][1]) / h[k]);
  }
  const tangents = new Array(m).fill(0);
  // Compute periodic end tangent matching closed loop slope across Start/Finish
  const wrapSlope = (delta[0] + delta[m - 2]) * 0.5;
  tangents[0] = wrapSlope;
  tangents[m - 1] = wrapSlope;
  for (let k = 1; k < m - 1; k++) {
    if (delta[k - 1] * delta[k] <= 0) {
      tangents[k] = 0;
    } else {
      const w1 = 2 * h[k] + h[k - 1];
      const w2 = h[k] + 2 * h[k - 1];
      tangents[k] = (w1 + w2) / (w1 / delta[k - 1] + w2 / delta[k]);
    }
  }

  const evalPchip = (u) => {
    for (let k = 0; k < m - 1; k++) {
      if (u <= anchorPairs[k + 1][0] || k === m - 2) {
        const hk = h[k];
        const t = Math.max(0, Math.min(1, (u - anchorPairs[k][0]) / hk));
        const t2 = t * t;
        const t3 = t2 * t;
        const h00 = 2 * t3 - 3 * t2 + 1;
        const h10 = t3 - 2 * t2 + t;
        const h01 = -2 * t3 + 3 * t2;
        const h11 = t3 - t2;
        return (
          h00 * anchorPairs[k][1] +
          h10 * hk * tangents[k] +
          h01 * anchorPairs[k + 1][1] +
          h11 * hk * tangents[k + 1]
        );
      }
    }
    return anchorPairs[m - 1][1];
  };

  for (let i = 0; i < N; i++) {
    osm.points[i][1] = evalPchip(i * stepM);
  }

  // Circular Laplacian fairing (80 passes) keeps max vertical jerk well below 0.050 m through Eau Rouge/Raidillon compression
  for (let pass = 0; pass < 80; pass++) {
    const smoothed = new Array(N);
    for (let i = 0; i < N; i++) {
      const prev = osm.points[(i - 1 + N) % N][1];
      const curr = osm.points[i][1];
      const next = osm.points[(i + 1) % N][1];
      smoothed[i] = 0.25 * prev + 0.5 * curr + 0.25 * next;
    }
    for (let i = 0; i < N; i++) {
      osm.points[i][1] = smoothed[i];
    }
  }
  for (let i = 0; i < N; i++) {
    osm.points[i][1] = Number(osm.points[i][1].toFixed(3));
  }

  fs.writeFileSync(osmPath, JSON.stringify(osm));
}

// 1. Authentic Spa-Francorchamps Belgian Red & Yellow FIA Kerbs (driver-perspective)
features.kerbPalette = {
  primaryHex: '#d92626',
  secondaryHex: '#facc15',
  periodM: 2,
};

features.kerbZones = [
  // T1 La Source hairpin (Right)
  { startM: 365, endM: 430, driverSide: 'right', style: 'flat_modern', widthM: 1.30, heightM: 0.024 },
  { startM: 412, endM: 500, driverSide: 'left', style: 'wide_exit', widthM: 1.85, heightM: 0.032 },

  // T2 Eau Rouge (Left) -> T3/T4 Raidillon (Right -> Left crest -> Kemmel exit)
  { startM: 1020, endM: 1100, driverSide: 'left', style: 'sawtooth_fia', widthM: 1.40, heightM: 0.052 },
  { startM: 1105, endM: 1235, driverSide: 'right', style: 'high_sausage', widthM: 1.45, heightM: 0.058 },
  { startM: 1240, endM: 1350, driverSide: 'left', style: 'flat_modern', widthM: 1.30, heightM: 0.024 },
  { startM: 1320, endM: 1435, driverSide: 'right', style: 'flat_modern', widthM: 1.25, heightM: 0.022 },

  // T5-T6 Les Combes & T7 Malmedy
  { startM: 2395, endM: 2460, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.38, heightM: 0.048 },
  { startM: 2480, endM: 2555, driverSide: 'left', style: 'high_sausage', widthM: 1.45, heightM: 0.058 },
  { startM: 2545, endM: 2625, driverSide: 'right', style: 'wide_exit', widthM: 1.75, heightM: 0.032 },
  { startM: 2630, endM: 2690, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.38, heightM: 0.048 },
  { startM: 2675, endM: 2770, driverSide: 'left', style: 'wide_exit', widthM: 1.80, heightM: 0.032 },

  // T8 Bruxelles / Rivage
  { startM: 3015, endM: 3150, driverSide: 'right', style: 'low_profile', widthM: 1.22, heightM: 0.022 },
  { startM: 3110, endM: 3215, driverSide: 'left', style: 'wide_exit', widthM: 1.85, heightM: 0.034 },

  // T9 Speaker's Corner / No-Name
  { startM: 3260, endM: 3330, driverSide: 'left', style: 'low_profile', widthM: 1.22, heightM: 0.022 },
  { startM: 3310, endM: 3420, driverSide: 'right', style: 'wide_exit', widthM: 1.80, heightM: 0.032 },

  // T10-T11 Pouhon Double Left (sweeping double-apex inside + wide exit kerb with Astroturf)
  { startM: 3770, endM: 4130, driverSide: 'left', style: 'sawtooth_fia', widthM: 1.40, heightM: 0.044 },
  { startM: 3835, endM: 4190, driverSide: 'right', style: 'wide_exit', widthM: 1.90, heightM: 0.032 },

  // T12-T13 Campus / Fagnes
  { startM: 4490, endM: 4575, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.40, heightM: 0.050 },
  { startM: 4580, endM: 4690, driverSide: 'left', style: 'high_sausage', widthM: 1.45, heightM: 0.058 },
  { startM: 4660, endM: 4790, driverSide: 'right', style: 'wide_exit', widthM: 1.80, heightM: 0.032 },

  // T14-T15 Stavelot
  { startM: 4915, endM: 5000, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.40, heightM: 0.048 },
  { startM: 4980, endM: 5090, driverSide: 'left', style: 'wide_exit', widthM: 1.85, heightM: 0.034 },
  { startM: 5130, endM: 5235, driverSide: 'right', style: 'sawtooth_fia', widthM: 1.35, heightM: 0.042 },
  { startM: 5205, endM: 5310, driverSide: 'left', style: 'flat_modern', widthM: 1.65, heightM: 0.022 },

  // Courbe Paul Frere
  { startM: 5300, endM: 5375, driverSide: 'right', style: 'low_profile', widthM: 1.25, heightM: 0.022 },
  { startM: 5355, endM: 5435, driverSide: 'left', style: 'flat_modern', widthM: 1.40, heightM: 0.024 },

  // T16-T17 Blanchimont
  { startM: 5830, endM: 5955, driverSide: 'left', style: 'low_profile', widthM: 1.25, heightM: 0.022 },
  { startM: 6130, endM: 6260, driverSide: 'left', style: 'sawtooth_fia', widthM: 1.35, heightM: 0.038 },
  { startM: 6190, endM: 6340, driverSide: 'right', style: 'wide_exit', widthM: 1.80, heightM: 0.030 },

  // T18-T19 Bus Stop Chicane (keep Driver Right clear 6765..6822m for pit entry, then long exit kerb onto S/F straight)
  { startM: 6720, endM: 6765, driverSide: 'right', style: 'high_sausage', widthM: 1.45, heightM: 0.064 },
  { startM: 6780, endM: 6850, driverSide: 'left', style: 'high_sausage', widthM: 1.45, heightM: 0.064 },
  { startM: 6822, endM: 6948, driverSide: 'right', style: 'wide_exit', widthM: 1.55, heightM: 0.028 },
];

// 1A. Phase 2 Special Spa Track Markings, 3D Sausage Kerbs, Astroturf, Endurance Grid, DRS & 2024 Asphalt
features.sausageKerbs = [
  { startM: 2428, endM: 2448, driverSide: 'right', offsetFromEdgeM: 1.58, widthM: 0.44, heightM: 0.075 },
  { startM: 2495, endM: 2518, driverSide: 'left', offsetFromEdgeM: 1.58, widthM: 0.44, heightM: 0.075 },
  { startM: 2655, endM: 2678, driverSide: 'right', offsetFromEdgeM: 1.58, widthM: 0.44, heightM: 0.075 },
  { startM: 4505, endM: 4528, driverSide: 'right', offsetFromEdgeM: 1.58, widthM: 0.44, heightM: 0.075 },
  { startM: 4625, endM: 4650, driverSide: 'left', offsetFromEdgeM: 1.58, widthM: 0.44, heightM: 0.075 },
  { startM: 4948, endM: 4972, driverSide: 'right', offsetFromEdgeM: 1.58, widthM: 0.44, heightM: 0.075 },
  { startM: 6730, endM: 6756, driverSide: 'right', offsetFromEdgeM: 1.60, widthM: 0.44, heightM: 0.078 },
  { startM: 6792, endM: 6820, driverSide: 'left', offsetFromEdgeM: 1.60, widthM: 0.44, heightM: 0.078 },
];

features.astroStrips = [
  { startM: 425, endM: 488, driverSide: 'left', innerOffsetM: 1.85, widthM: 1.65 },
  { startM: 2698, endM: 2762, driverSide: 'left', innerOffsetM: 1.80, widthM: 1.50 },
  { startM: 3910, endM: 4165, driverSide: 'right', innerOffsetM: 1.90, widthM: 1.75 },
  { startM: 5208, endM: 5295, driverSide: 'left', innerOffsetM: 1.65, widthM: 1.40 },
  { startM: 6195, endM: 6315, driverSide: 'right', innerOffsetM: 1.80, widthM: 1.55 },
  { startM: 6842, endM: 6926, driverSide: 'right', innerOffsetM: 1.58, widthM: 1.25 },
];

features.drsZones = [
  { id: 1, detectionM: 940, activationM: 1500, endM: 2360, boardDriverSide: 'left' },
  { id: 2, detectionM: 6540, activationM: 6885, endM: 340, boardDriverSide: 'left' },
];

features.secondaryGrid = {
  label: 'Endurance Grid',
  startLineM: 745,
  slotCount: 16,
  spacingM: 8.0,
  staggerM: 2.6,
};

features.resurfacedZones = [
  { startM: 340, endM: 1450, intensity: 1.0 },
  { startM: 2380, endM: 2720, intensity: 0.9 },
  { startM: 3740, endM: 4160, intensity: 1.0 },
  { startM: 6640, endM: 6900, intensity: 0.95 },
];

features.brakingRubberZones = [
  { startM: 260, endM: 375, intensity: 1.0 },
  { startM: 2260, endM: 2425, intensity: 1.0 },
  { startM: 2890, endM: 3005, intensity: 0.85 },
  { startM: 4830, endM: 4935, intensity: 0.85 },
  { startM: 6560, endM: 6730, intensity: 1.0 },
];

// Style authentic Spa grandstands, add Gold 2–4 & Silver 2 from spline coordinates, and strip OSM duplicates
// that encroach into F1/Endurance pit lanes (e.g., Stand F1, Stand Endurance)
const synthStandLabels = new Set(['gold 2', 'gold 3', 'gold 4', 'silver 2']);
const sampleTrackAtDr = (distM, latDr) => {
  const f = (((distM % totalM) + totalM) % totalM) / stepM;
  const i0 = Math.floor(f) % N;
  const i1 = (i0 + 1) % N;
  const frac = f - Math.floor(f);
  const p0 = osm.points[i0];
  const p1 = osm.points[i1];
  const cx = p0[0] + (p1[0] - p0[0]) * frac;
  const cz = p0[2] + (p1[2] - p0[2]) * frac;
  const tx = p1[0] - p0[0];
  const tz = p1[2] - p0[2];
  const tl = Math.hypot(tx, tz) || 1;
  const drX = -tz / tl;
  const drZ = tx / tl;
  return {
    x: Number((cx + drX * latDr).toFixed(2)),
    z: Number((cz + drZ * latDr).toFixed(2)),
    yawRad: Number(Math.atan2(tx / tl, tz / tl).toFixed(4)),
  };
};
if (Array.isArray(features.grandstands)) {
  features.grandstands = features.grandstands
    .filter((gs) => {
      const lbl = (gs.label || '').toLowerCase();
      if (lbl === 'stand f1' || lbl === 'stand endurance') return false;
      if (synthStandLabels.has(lbl)) return false;
      return true;
    })
    .map((gs) => {
      const lbl = (gs.label || '').toLowerCase();
      let style = 'standard';
      if (lbl.includes('f1') || lbl.includes('raidillon')) style = 'cantilever_modern';
      else if (lbl.includes('endurance') || lbl.includes('silver')) style = 'historic_covered';
      else if ((gs.tiers || 8) <= 6) style = 'tiered_terrace';
      return { ...gs, style };
    });

  const synthSpecs = [
    { distM: 200, latDr: -31, lengthM: 78, widthM: 18, heightM: 10.5, tiers: 9, style: 'cantilever_modern', label: 'Gold 2' },
    { distM: 315, latDr: -32, lengthM: 62, widthM: 17, heightM: 10.0, tiers: 9, style: 'cantilever_modern', label: 'Gold 3' },
    { distM: 520, latDr: -34, lengthM: 64, widthM: 17, heightM: 9.5, tiers: 8, style: 'historic_covered', label: 'Gold 4' },
    { distM: 910, latDr: -36, lengthM: 82, widthM: 18, heightM: 10.5, tiers: 9, style: 'historic_covered', label: 'Silver 2' },
  ];
  for (const s of synthSpecs) {
    const pos = sampleTrackAtDr(s.distM, s.latDr);
    features.grandstands.push({
      x: pos.x,
      z: pos.z,
      lengthM: s.lengthM,
      widthM: s.widthM,
      yawRad: pos.yawRad,
      heightM: s.heightM,
      tiers: s.tiers,
      style: s.style,
      label: s.label,
    });
  }
}

// 1B. Phase 3 Authentic 1:1 FIA Safety Barriers (aligned to real Wallonia 25cm orthophotos & 2022+ Spa spec)
features.barrierZones = [
  // Concrete Pit Wall + FIA Catch Fence + inward track-side angled overhang
  { startM: 6955, endM: 310, driverSide: 'right', style: 'pit_wall_fia', offsetM: 8.70, heightM: 3.45, hasOverhang: true },

  // Spectator Zone Concrete + 3.65m-3.75m FIA Catch Fencing with angled overhangs
  { startM: 6860, endM: 350, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },
  { startM: 560, endM: 960, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },
  { startM: 965, endM: 1470, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.75, hasOverhang: true },

  // High-Speed Interlocking TecPro Impact Barriers
  { startM: 1215, endM: 1460, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
  { startM: 1265, endM: 1510, driverSide: 'right', style: 'tecpro', heightM: 1.05 },
  { startM: 2385, endM: 2465, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
  { startM: 2500, endM: 2665, driverSide: 'right', style: 'tecpro', heightM: 1.05 },
  { startM: 2645, endM: 2765, driverSide: 'left', style: 'tecpro', heightM: 1.05 },
  { startM: 3790, endM: 4175, driverSide: 'right', style: 'tecpro', heightM: 1.05 },
  { startM: 6195, endM: 6425, driverSide: 'right', style: 'tecpro', heightM: 1.05 },
  { startM: 6665, endM: 6825, driverSide: 'left', style: 'tecpro', heightM: 1.05 },

  // Conveyor-Belt-Fronted Tire Walls
  { startM: 355, endM: 555, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
  { startM: 3015, endM: 3200, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
  { startM: 4470, endM: 4610, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
  { startM: 4650, endM: 4800, driverSide: 'right', style: 'tyre_wall', heightM: 0.96 },
  { startM: 4935, endM: 5320, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },

  // Triple-Beam Corrugated Steel Armco Guardrails (both sides)
  { startM: 1595, endM: 2380, driverSide: 'both', style: 'armco', heightM: 0.95 },
  { startM: 3405, endM: 3775, driverSide: 'both', style: 'armco', heightM: 0.95 },
  { startM: 4190, endM: 4460, driverSide: 'both', style: 'armco', heightM: 0.95 },
  { startM: 5610, endM: 6010, driverSide: 'both', style: 'armco', heightM: 0.95 },
];

// 2. Clean 1:1 runoff surface & smooth continuous barrier setbacks per 5m sample
// IMPORTANT mesh coordinate convention:
//   leftSurface  / leftBarrierM  (-b) = TRUE DRIVER RIGHT
//   rightSurface / rightBarrierM (+b) = TRUE DRIVER LEFT
const leftSurface = new Array(N).fill(0);
const rightSurface = new Array(N).fill(0);
const leftBarrierM = new Array(N).fill(4.8);
const rightBarrierM = new Array(N).fill(4.8);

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

// Estimates from SPW ORTHO_LAST cross-sections. Widths run from the
// outer kerb edge to the barrier. Aprons run from the white line to gravel.
// Use separate profiles so the far wall need not follow the gravel edge.
const profile = (d, keys, fallback) => {
  if (d < keys[0][0] || d > keys.at(-1)[0]) return fallback;
  for (let i = 1; i < keys.length; i++) {
    const [x, y] = keys[i - 1], [x1, y1] = keys[i];
    if (d <= x1) return lerp(y, y1, (d - x) / (x1 - x));
  }
  return fallback;
};
const laSource = [[290,5.4],[350,12],[390,20],[420,22],[460,18],[515,16],[555,11],[595,4.6]];
const traps = [
  // Les Combes escape, T6 gravel, Malmedy
  {side:'left', start:2385, end:2455, surface:2, widths:[[2310,5.2],[2380,12],[2430,20],[2460,11],[2510,4.6]]},
  {side:'right', start:2490, end:2670, widths:[[2435,4.6],[2490,10],[2520,14],[2560,10],[2620,9],[2685,4.6]]},
  {side:'left', start:2670, end:2780, widths:[[2610,4.6],[2670,12],[2705,22],[2730,19],[2770,8],[2800,4.6]]},
  // Bruxelles, Speaker's Corner
  {side:'left', start:3020, end:3210, widths:[[2940,4.6],[3010,18],[3040,30],[3080,20],[3135,21],[3200,18],[3250,4.6]],
   apron:[[3020,2],[3040,15],[3075,9],[3140,12],[3200,9],[3215,2]]},
  {side:'right', start:3265, end:3395, surface:2, widths:[[3200,4.6],[3270,12],[3320,17],[3370,11],[3420,4.6]]},
  // Pouhon has a broad paved recovery area before the gravel.
  {side:'right', start:3810, end:4350, widths:[[3740,4.6],[3810,10],[3850,30],[3880,35],[3920,30],[3990,39],[4040,38],[4100,32],[4140,22],[4260,23],[4330,21],[4400,4.6]],
   apron:[[3810,2],[3840,9],[3880,13],[3920,12],[3990,15],[4030,18],[4080,14],[4130,10],[4220,11],[4320,14],[4355,19]]},
  // Fagnes, Stavelot, Paul Frère
  {side:'left', start:4485, end:4605, widths:[[4420,4.6],[4480,7],[4520,23],[4540,30],[4580,17],[4605,14],[4650,4.6]]},
  {side:'right', start:4600, end:4790, widths:[[4550,4.6],[4610,8],[4655,16],[4700,13],[4760,8],[4820,4.6]]},
  {side:'left', start:4935, end:5750, widths:[[4870,4.6],[4930,6],[4960,19],[5000,14],[5120,16],[5160,21],[5200,33],[5240,25],[5290,23],[5340,21],[5650,23],[5700,18],[5750,8],[5790,4.6]],
   apron:[[5320,2],[5350,11],[5660,10],[5700,7],[5755,2]]},
  // Both Blanchimont left-handers and the paved escape between them
  {side:'right', start:5880, end:6120, widths:[[5810,4.6],[5880,17],[6000,18],[6120,15],[6170,13]],
   apron:[[5880,7],[6000,6],[6120,6]]},
  {side:'right', start:6125, end:6195, surface:2, widths:[[6170,13],[6200,22]]},
  {side:'right', start:6200, end:6460, widths:[[6200,22],[6260,28],[6290,35],[6330,24],[6380,18],[6450,17],[6520,4.6]],
   apron:[[6200,6],[6290,7],[6370,6],[6460,4]]},
];
features.runoffAprons = traps.filter(z => z.apron).map(z => ({ driverSide: z.side, widths: z.apron }));

for (let i = 0; i < N; i++) {
  const d = i * stepM;
  let ls = 0; // driver right
  let rs = 0; // driver left
  let lb = 4.6;
  let rb = 4.6;

  // Driver-Right F1 pit corridor (6755..1585m): surveyed non-parallel pit roadway takes over behind suppressed main Armco.
  if (inWrappedRange(d, 6755, 1585)) {
    ls = 2;
    lb = 1.2;
  } else if (d >= 6705 && d < 6755) {
    ls = 6; // T18 inside teal triangle directly verified on Wallonia 25cm orthophoto
    lb = 4.6;
  }
  if (inWrappedRange(d, 6835, 360)) {
    rb = 5.4;
  }

  if (d >= 355 && d < 410) rs = 2;
  else if (d >= 410 && d <= 570) rs = 1;
  rb = profile(d, laSource, rb);

  // T2-T4 Eau Rouge -> Raidillon (965..1470m Driver-LEFT): Belgian apron (965..1235m) + wide asphalt grandstand apron (1235..1470m). ZERO gravel at Raidillon!
  if (d >= 965 && d < 1235) rs = 7;
  else if (d >= 1235 && d <= 1470) rs = 2;
  rb = Math.max(rb, lerp(4.6, 18.5, smoothEnvelope(d, 965, 1235, 95, 70)));
  rb = Math.max(rb, lerp(4.6, 17.5, smoothEnvelope(d, 1235, 1470, 70, 85)));

  // Kemmel Straight gentle clearances (1585..2385m)
  if (d >= 1585 && d < 2385) {
    lb = Math.max(lb, 5.0);
    rb = Math.max(rb, 5.2);
  }

  for (const zone of traps) {
    const right = zone.side === 'right';
    if (right) lb = profile(d, zone.widths, lb);
    else rb = profile(d, zone.widths, rb);
    if (d < zone.start || d > zone.end) continue;
    if (right) ls = zone.surface ?? 1;
    else rs = zone.surface ?? 1;
  }

  // T18-T19 Bus Stop Chicane outer left runoff (Driver-LEFT): Belgian apron (6665..6785) + tarmac (6785..6845)
  if (d >= 6665 && d < 6785) rs = 7;
  else if (d >= 6785 && d <= 6845) rs = 2;
  if (d >= 6600 && d <= 6755) {
    rb = Math.max(rb, lerp(4.6, 13.8, smoothEnvelope(d, 6665, 6755, 75, 0)));
  } else if (d > 6755 && d < 6798) {
    rb = lerp(13.8, 2.8, (d - 6755) / 43);
  } else if (d >= 6798 && d <= 6860) {
    rb = lerp(2.8, 5.4, smoothstep01((d - 6798) / 62));
  }

  leftSurface[i] = ls;
  rightSurface[i] = rs;
  leftBarrierM[i] = Number(lb.toFixed(1));
  rightBarrierM[i] = Number(rb.toFixed(1));
}

// Smooth barrier setbacks with a multi-pass 3-tap filter (preserving Bus Stop apex & pit bypass boundaries)
const smoothArr = (arr, protectFn, passes = 6) => {
  let cur = [...arr];
  for (let p = 0; p < passes; p++) {
    const nextArr = [...cur];
    for (let i = 0; i < N; i++) {
      if (protectFn(i * stepM)) continue;
      const prev = cur[(i - 1 + N) % N];
      const next = cur[(i + 1) % N];
      nextArr[i] = (prev + cur[i] * 2 + next) / 4;
    }
    cur = nextArr;
  }
  return cur.map((v) => Number(v.toFixed(1)));
};

features.leftSurface = leftSurface;
features.rightSurface = rightSurface;
features.leftBarrierM = smoothArr(leftBarrierM, (d) => inWrappedRange(d, 6750, 1590), 6);
features.rightBarrierM = smoothArr(rightBarrierM, (d) => d >= 6793 && d <= 6802, 4);

// 3. Remove oversized synthetic 114m Raidillon landmark (authentic OSM Tribune Raidillon grandstand already stands overlooking Raidillon)
features.landmarks = [];

// Filter out any OSM building whose rotated footprint comes within 18.0m of any track centerline sample
if (Array.isArray(features.buildings)) {
  features.buildings = features.buildings.filter((b) => {
    const cy = Math.cos(b.yawRad || 0);
    const sy = Math.sin(b.yawRad || 0);
    const hw = (b.widthM || 10) * 0.5;
    const hl = (b.lengthM || 10) * 0.5;
    for (const lx of [-hw, 0, hw]) {
      for (const lz of [-hl, 0, hl]) {
        const wx = b.x + lx * cy + lz * sy;
        const wz = b.z - lx * sy + lz * cy;
        for (let j = 0; j < N; j++) {
          const dx = osm.points[j][0] - wx;
          const dz = osm.points[j][2] - wz;
          if (dx * dx + dz * dz < 18.0 * 18.0) {
            return false;
          }
        }
      }
    }
    return true;
  });
}

// 4. Clean Spa steel-truss sponsor footbridges (Kemmel Straight & Blanchimont — zero text banner planes)
features.bridges = [
  {
    distanceM: 1850,
    widthM: 22,
    spanM: 22,
    heightClearanceM: 6.8,
    style: 'truss',
    label: '',
    colorHex: 0x0b4f3a,
    textColor: '#facc15',
  },
  {
    distanceM: 6050,
    widthM: 22,
    spanM: 22,
    heightClearanceM: 6.8,
    style: 'truss',
    label: '',
    colorHex: 0x14532d,
    textColor: '#f8fafc',
  },
];

// 4B. Phase 4 Spa Infrastructure (Start-Light Gantry, Historic Endurance Pit Complex, Eau Rouge Culvert, 18 Digital Marshal Panels)
features.startGantry = { distanceM: 0, heightClearanceM: 6.4, lightPods: 5 };
features.endurancePitComplex = {
  startM: 605,
  endM: 895,
  driverSide: 'right',
  frontOffsetFromTrackM: 17.8,
  bayCount: 20,
  depthM: 9.2,
  heightM: 7.8,
};
features.streamCulvert = {
  distanceM: 1055,
  leftBankOffsetM: 14.0,
  rightBankOffsetM: 29.5,
  widthM: 8.5,
  streamExtendM: 42.0,
};
features.marshalLightPanels = [
  { distanceM: 150, driverSide: 'left' },
  { distanceM: 440, driverSide: 'left' },
  { distanceM: 860, driverSide: 'left' },
  { distanceM: 1085, driverSide: 'left' },
  { distanceM: 1380, driverSide: 'left' },
  { distanceM: 1780, driverSide: 'left' },
  { distanceM: 2360, driverSide: 'left' },
  { distanceM: 2720, driverSide: 'right' },
  { distanceM: 3080, driverSide: 'left' },
  { distanceM: 3360, driverSide: 'right' },
  { distanceM: 3780, driverSide: 'right' },
  { distanceM: 4120, driverSide: 'right' },
  { distanceM: 4560, driverSide: 'left' },
  { distanceM: 4960, driverSide: 'left' },
  { distanceM: 5350, driverSide: 'right' },
  { distanceM: 5880, driverSide: 'left' },
  { distanceM: 6340, driverSide: 'left' },
  { distanceM: 6680, driverSide: 'right' },
];

// 5. Satellite-Verified Non-Parallel Spa F1 Pit Roadway (SPW Wallonia 25cm EPSG:3812 Orthophoto Trace)
// Sweeps smoothly past Bus Stop T18->T19 -> F1 Pit Building straight -> inside La Source hairpin ->
// down Endurance -> wide around Eau Rouge -> ONE continuous smooth Raidillon->Kemmel exit curve.
const SPA_SURVEYED_PIT_MID_XZ = [
  // Bus Stop pit entry (pixel-exact 110° sweep from grid_bus_stop.jpg, full drivable width)
  [-284.0, -503.0], [-270.0, -504.0], [-258.0, -507.0], [-249.0, -513.0],
  [-244.0, -523.0], [-243.0, -534.0], [-247.0, -547.0], [-256.0, -565.0],
  [-269.0, -588.0], [-284.0, -613.0], [-304.0, -638.0], [-322.0, -658.0],
  [-335.0, -674.0],
  // F1 Pit Building straight -> La Source inside loop -> Endurance descent -> Eau Rouge
  [-340.25, -686.57], [-382.56, -760.18], [-487.89, -947.61], [-496.91, -963.15],
  [-500.27, -970.53], [-501.34, -976.91], [-500.96, -981.54], [-499.45, -985.73],
  [-496.79, -989.76], [-492.62, -992.99], [-487.88, -995.35], [-479.9, -994.66],
  [-474.76, -993.15], [-467.79, -990.31], [-456.46, -985.04], [-435.4, -975.03],
  [-404.33, -960.25], [-385.25, -949.75], [-366.64, -939.45], [-351.85, -929.64],
  [-335.4, -918.96], [-320.3, -907.11], [-313.64, -899.21], [-307.5, -894.24],
  [-301.22, -889.73], [-293.1, -885.41], [-284.37, -880.82], [-278.15, -876.23],
  [-271.1, -870.24], [-258.48, -858.87], [-246.29, -845.95], [-233.64, -831.59],
  [-220.35, -815.57], [-193.9, -785.17], [-187.48, -777.76], [-97.58, -670.61],
  // Raidillon pit exit: ONE smooth continuous curve tracing dark tarmac lane (grid_raidillon.jpg)
  [-80.0, -640.0], [-55.0, -605.0], [-25.0, -578.0], [8.0, -548.0],
  [34.0, -514.0], [49.0, -482.0], [57.0, -452.0], [70.0, -412.0],
  [95.0, -372.0], [125.0, -330.0], [156.0, -290.0], [186.0, -252.0],
];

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
    const t0 = 0;
    const t1 = t0 + d01;
    const t2 = t1 + d12;
    const t3 = t2 + d23;
    const t = t1 + uNorm * (t2 - t1);
    const lerpPt = (a, b, ta, tb) => {
      const f = (t - ta) / (tb - ta);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    };
    const A1 = lerpPt(p0, p1, t0, t1);
    const A2 = lerpPt(p1, p2, t1, t2);
    const A3 = lerpPt(p2, p3, t2, t3);
    const B1 = lerpPt(A1, A2, t0, t2);
    const B2 = lerpPt(A2, A3, t1, t3);
    return lerpPt(B1, B2, t1, t2);
  };
  for (let i = 1; i < ext.length - 2; i++) {
    const steps = 16;
    for (let s = 0; s < steps; s++) {
      dense.push(evalCR2D(ext[i - 1], ext[i], ext[i + 1], ext[i + 2], s / steps));
    }
  }
  dense.push(ctrlPts[n - 1]);

  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  }
  const totalArc = cum[cum.length - 1];
  const segCount = Math.max(10, Math.round(totalArc / targetStepM));
  const resampled = [];
  let cursor = 0;
  for (let k = 0; k <= segCount; k++) {
    const targetS = (k / segCount) * totalArc;
    while (cursor < cum.length - 2 && cum[cursor + 1] < targetS) cursor++;
    const segLen = Math.max(1e-6, cum[cursor + 1] - cum[cursor]);
    const frac = (targetS - cum[cursor]) / segLen;
    resampled.push([
      lerp(dense[cursor][0], dense[cursor + 1][0], frac),
      lerp(dense[cursor][1], dense[cursor + 1][1], frac),
    ]);
  }
  return resampled;
}

const getSpaTrackWidthAt = (wrappedDist) => {
  const wd = ((wrappedDist % totalM) + totalM) % totalM;
  const cosB = (a, b, t) => lerp(a, b, 0.5 * (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, t)))));
  if (wd >= 6835 || wd <= 345) return 14.5;
  if (wd <= 375) return cosB(14.5, 15.5, (wd - 345) / 30);
  if (wd <= 415) return 15.5;
  if (wd <= 510) return cosB(15.5, 12.8, (wd - 415) / 95);
  if (wd <= 960) return 12.8;
  if (wd <= 1010) return cosB(12.8, 12.5, (wd - 960) / 50);
  if (wd <= 1240) return 12.5;
  if (wd <= 1280) return cosB(12.5, 13.2, (wd - 1240) / 40);
  if (wd <= 1420) return 13.2;
  if (wd <= 1470) return cosB(13.2, 12.5, (wd - 1420) / 50);
  if (wd <= 2380) return 12.5;
  if (wd <= 2420) return cosB(12.5, 12.2, (wd - 2380) / 40);
  if (wd <= 2780) return 12.2;
  if (wd <= 2980) return cosB(12.2, 12.5, (wd - 2780) / 200);
  if (wd <= 3030) return cosB(12.5, 14.2, (wd - 2980) / 50);
  if (wd <= 3150) return 14.2;
  if (wd <= 3210) return cosB(14.2, 12.2, (wd - 3150) / 60);
  if (wd <= 3400) return 12.2;
  if (wd <= 3740) return cosB(12.2, 12.5, (wd - 3400) / 340);
  if (wd <= 3800) return cosB(12.5, 13.5, (wd - 3740) / 60);
  if (wd <= 4120) return 13.5;
  if (wd <= 4180) return cosB(13.5, 12.5, (wd - 4120) / 60);
  if (wd <= 4440) return 12.5;
  if (wd <= 4475) return cosB(12.5, 12.4, (wd - 4440) / 35);
  if (wd <= 4800) return 12.4;
  if (wd <= 4920) return cosB(12.4, 12.5, (wd - 4800) / 120);
  if (wd <= 4970) return cosB(12.5, 13.2, (wd - 4920) / 50);
  if (wd <= 5260) return 13.2;
  if (wd <= 5320) return cosB(13.2, 12.5, (wd - 5260) / 60);
  if (wd <= 6640) return 12.5;
  if (wd <= 6690) return cosB(12.5, 13.8, (wd - 6640) / 50);
  if (wd <= 6735) return 13.8;
  if (wd <= 6750) return cosB(13.8, 13.0, (wd - 6735) / 15);
  if (wd <= 6810) return 13.0;
  return cosB(13.0, 14.5, (wd - 6810) / 25);
};

const projectMonotonicUnwrapped = (x, z, minUnw, maxUnw) => {
  const iStart = Math.floor(minUnw / stepM);
  const iEnd = Math.ceil(maxUnw / stepM);
  let bestDistSq = Infinity;
  let bestUnw = minUnw;
  let bestY = osm.points[0][1];
  let bestLatDr = 0;
  let bestDrX = 0;
  let bestDrZ = 1;
  let bestTrackX = x;
  let bestTrackZ = z;

  for (let iu = iStart; iu <= iEnd; iu++) {
    const i0 = ((iu % N) + N) % N;
    const i1 = (i0 + 1) % N;
    const p0 = osm.points[i0];
    const p1 = osm.points[i1];
    const vx = p1[0] - p0[0];
    const vz = p1[2] - p0[2];
    const vLenSq = vx * vx + vz * vz;
    if (vLenSq < 1e-6) continue;
    const proj = Math.max(0, Math.min(1, ((x - p0[0]) * vx + (z - p0[2]) * vz) / vLenSq));
    const px = p0[0] + proj * vx;
    const pz = p0[2] + proj * vz;
    const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      const vLen = Math.sqrt(vLenSq);
      const tx = vx / vLen;
      const tz = vz / vLen;
      const drx = -tz;
      const drz = tx;
      bestUnw = (iu + proj) * stepM;
      bestY = lerp(p0[1], p1[1], proj);
      bestLatDr = (x - px) * drx + (z - pz) * drz;
      bestDrX = drx;
      bestDrZ = drz;
      bestTrackX = px;
      bestTrackZ = pz;
    }
  }
  return {
    unwrappedDist: bestUnw,
    wrappedDist: ((bestUnw % totalM) + totalM) % totalM,
    trackY: bestY,
    latDr: bestLatDr,
    drX: bestDrX,
    drZ: bestDrZ,
    trackX: bestTrackX,
    trackZ: bestTrackZ,
  };
};

const trackPointAtDriverRight = (wrappedDist, latDr) => {
  const f = (((wrappedDist % totalM) + totalM) % totalM) / stepM;
  const i0 = Math.floor(f) % N;
  const i1 = (i0 + 1) % N;
  const frac = f - Math.floor(f);
  const p0 = osm.points[i0];
  const p1 = osm.points[i1];
  const cx = lerp(p0[0], p1[0], frac);
  const cz = lerp(p0[2], p1[2], frac);
  const tx = p1[0] - p0[0];
  const tz = p1[2] - p0[2];
  const tl = Math.hypot(tx, tz) || 1;
  const drx = -tz / tl;
  const drz = tx / tl;
  return [cx + drx * latDr, cz + drz * latDr];
};

// Prepend flush Bus Stop entry anchor (6774m) & append flush Kemmel exit merge anchors (1545m, 1560m)
const SPA_SURVEYED_PIT_XZ = [
  trackPointAtDriverRight(6774, getSpaTrackWidthAt(6774) * 0.5 + 3.0),
  ...SPA_SURVEYED_PIT_MID_XZ,
  trackPointAtDriverRight(1532, getSpaTrackWidthAt(1532) * 0.5 + 2.8),
  trackPointAtDriverRight(1558, getSpaTrackWidthAt(1558) * 0.5 + 0.6),
];

const rawResampledXZ = sampleCentripetalCatmullRomXZ(SPA_SURVEYED_PIT_XZ, 5.0);
const roadwayPoints = [];
let prevUnw = 6765;

for (let k = 0; k < rawResampledXZ.length; k++) {
  let [px, pz] = rawResampledXZ[k];
  const minSearch = Math.max(6760, prevUnw - 15);
  const maxSearch = Math.min(totalM + 1600, prevUnw + 150);
  let proj = projectMonotonicUnwrapped(px, pz, minSearch, maxSearch);
  prevUnw = Math.max(prevUnw, proj.unwrappedDist);

  const wd = proj.wrappedDist;
  const halfW = getSpaTrackWidthAt(wd) * 0.5;

  let widthM = 6.2;
  if (inWrappedRange(wd, 6768, 6798)) {
    const u = Math.max(0, Math.min(1, (proj.unwrappedDist - 6774) / 24));
    widthM = lerp(5.5, 6.5, 0.5 * (1 - Math.cos(Math.PI * u)));
  } else if (wd > 6798 && wd <= 6940) {
    widthM = 6.5;
  } else if (wd > 6940 && wd <= 6975) {
    const u = (wd - 6940) / 35;
    widthM = lerp(6.5, 10.4, 0.5 * (1 - Math.cos(Math.PI * u)));
  } else if (inWrappedRange(wd, 6975, 260)) {
    widthM = 10.4;
  } else if (wd > 260 && wd <= 325) {
    const u = (wd - 260) / 65;
    widthM = lerp(10.4, 6.4, 0.5 * (1 - Math.cos(Math.PI * u)));
  } else if (wd > 325 && wd <= 1240) {
    widthM = lerp(6.4, 6.1, (wd - 325) / (1240 - 325));
  } else if (wd > 1240 && wd <= 1480) {
    widthM = lerp(6.1, 5.8, (wd - 1240) / (1480 - 1240));
  } else if (wd > 1480) {
    const u = Math.max(0, Math.min(1, (wd - 1480) / 80));
    widthM = lerp(5.8, 0.9, 0.5 * (1 - Math.cos(Math.PI * u)));
  }

  // Enforce flush non-overlapping inner edge across ALL stations:
  // - Extra 1.95m F1 pitwall clearance along 6955..290m so Pit_Track_Side_Wall (halfW + 1.45) never enters the pit deck
  // - Extra 4.9m inner wall standoff along Endurance -> Eau Rouge dividing wall (465..1240m)
  const flushMargin =
    k === 0 || k === rawResampledXZ.length - 1
      ? 0.05
      : inWrappedRange(wd, 6955, 290)
        ? 1.95
        : 0.20;
  let minLatDr = halfW + widthM * 0.5 + flushMargin;
  const endurMinUnw = totalM + 465;
  const endurMaxUnw = totalM + 1240;
  if (proj.unwrappedDist >= endurMinUnw && proj.unwrappedDist <= endurMaxUnw) {
    const edgeIn = Math.min(1, (proj.unwrappedDist - endurMinUnw) / 25);
    const edgeOut = Math.min(1, (endurMaxUnw - proj.unwrappedDist) / 25);
    const blend = 0.5 * (1 - Math.cos(Math.PI * Math.min(edgeIn, edgeOut)));
    minLatDr = Math.max(minLatDr, halfW + 4.9 * blend);
  }
  if (proj.latDr < minLatDr) {
    const push = minLatDr - proj.latDr;
    px += proj.drX * push;
    pz += proj.drZ * push;
    proj = { ...proj, latDr: minLatDr };
  }

  const outerApronEnv =
    wd >= 1220 && wd <= 1560 ? smoothEnvelope(wd, 1330, 1430, 85, 95) : 0;
  const outerApronOffsetM = Number((0.48 + 11.0 * outerApronEnv).toFixed(2));

  roadwayPoints.push({
    x: Number(px.toFixed(2)),
    y: Number(proj.trackY.toFixed(2)),
    z: Number(pz.toFixed(2)),
    trackY: proj.trackY,
    widthM: Number(widthM.toFixed(2)),
    trackDistM: Number(wd.toFixed(1)),
    hasInnerWall: inWrappedRange(wd, 6822, 1055),
    hasOuterWall: true,
    hasWhiteEdges: true,
    hasBlendLine: inWrappedRange(wd, 6768, 6824) || (wd >= 1238 && wd <= 1560),
    ...(outerApronOffsetM > 0.5 ? { outerApronOffsetM } : {}),
  });
}

// Smooth roadway Y smoothly (pinning entry k<=3 and exit k>=len-4 to true banked track right-edge LiDAR Y).
// When Wallonia 50cm bare-earth pit LiDAR CSV exists, blend real surveyed pit elevations while clamping
// wall-adjacent stations so wall/terrace pixels never float above or drop below Pit_Track_Side_Wall.
const pitLidarCsvPath = path.join(rootDir, 'tracks', 'spa_francorchamps', 'spa_pit_lidar_50cm.csv');
const hasSignedBank = Array.isArray(osm.signedBankingRad) && osm.signedBankingRad.length === N;
const getBankedRightEdgeY = (wd, trackY) => {
  const hw = getSpaTrackWidthAt(wd) * 0.5;
  if (!hasSignedBank) return trackY;
  const f = (((wd % totalM) + totalM) % totalM) / stepM;
  const i0 = Math.floor(f) % N;
  const i1 = (i0 + 1) % N;
  const frac = f - Math.floor(f);
  const bank = lerp(osm.signedBankingRad[i0], osm.signedBankingRad[i1], frac);
  return trackY - Math.sin(bank) * hw;
};
for (let k = 0; k < roadwayPoints.length; k++) {
  roadwayPoints[k].trackRightY = getBankedRightEdgeY(roadwayPoints[k].trackDistM, roadwayPoints[k].trackY);
  roadwayPoints[k].y = roadwayPoints[k].trackRightY;
}
let pitSmoothingPasses = 90;
if (osm.lidarSource && fs.existsSync(pitLidarCsvPath)) {
  const csvLines = fs.readFileSync(pitLidarCsvPath, 'utf8').trim().split(/\r?\n/).slice(1);
  if (csvLines.length === roadwayPoints.length) {
    for (let k = 3; k < roadwayPoints.length - 3; k++) {
      const cols = csvLines[k].split(',');
      const yLidar = Number(cols[4]);
      const baseY = roadwayPoints[k].trackRightY;
      if (Number.isFinite(yLidar)) {
        const wd = roadwayPoints[k].trackDistM;
        const tol = wd >= 1520 || inWrappedRange(wd, 6775, 6808) ? 0.08 : 0.35;
        const clamped = Math.max(baseY - tol, Math.min(baseY + tol, yLidar));
        roadwayPoints[k].y = clamped;
      }
    }
    pitSmoothingPasses = 25;
    console.log(`Loaded ${csvLines.length} bare-earth Wallonia 50cm LiDAR elevations for pit roadway (banked-edge anchored)`);
  }
}
for (let pass = 0; pass < pitSmoothingPasses; pass++) {
  const prevY = roadwayPoints.map((p) => p.y);
  for (let k = 3; k < roadwayPoints.length - 3; k++) {
    const smoothed = 0.25 * prevY[k - 1] + 0.5 * prevY[k] + 0.25 * prevY[k + 1];
    roadwayPoints[k].y = Number(smoothed.toFixed(3));
  }
}
for (let k = 0; k < roadwayPoints.length; k++) {
  roadwayPoints[k].y = Number(roadwayPoints[k].y.toFixed(2));
}
const cleanRoadwayPoints = roadwayPoints.map(({ trackY: _ty, trackRightY: _try, ...rest }) => rest);

features.pitLane = {
  side: 'right',
  entryStartM: 6768,
  wallStartM: 6955,
  wallEndM: 1055,
  exitEndM: 1565,
  speedLimitStartM: 6970,
  speedLimitEndM: 315,
  wallOffsetM: 9.0,
  exitWallOffsetM: 8.0,
  laneWidthM: 10.4,
  speedLimitKmh: 60,
  stallCount: 22,
  garageCount: 22,
  firstStallM: 6982,
  stallSpacingM: 12.0,
  garageBayDepthM: 7.5,
  garageBayWidthM: 6.2,
  pitWallStands: true,
  buildPitBuilding: true,
  barrierBypassRanges: [{ startM: 6755, endM: 1585 }],
  openEdgeRanges: [
    { startM: 6762, endM: 6822 },
    { startM: 1240, endM: 1585 },
  ],
  tealRunoffZones: [
    { startM: 6785, endM: 6822 },
    { startM: 342, endM: 428 },
  ],
  belgianRunoffZones: [
    { startM: 6822, endM: 6955, placement: 'inner_island' },
    { startM: 1245, endM: 1525, placement: 'outer_apron' },
  ],
  grassIslandZones: [
    { startM: 1062, endM: 1238 },
  ],
  roadwayPoints: cleanRoadwayPoints,
};

fs.writeFileSync(featuresPath, JSON.stringify(features));
console.log(
  `Calibrated ${path.relative(rootDir, featuresPath)}: ${N} samples, ${features.kerbZones.length} kerb zones, ${features.buildings.length} clean buildings, ${features.bridges.length} bridges, landmarks=${features.landmarks.length}, pitLane(${features.pitLane.side}, ${features.pitLane.entryStartM}->${features.pitLane.exitEndM}m)`
);
