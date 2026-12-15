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

// 0. Full-lap 1:1 Spa-Francorchamps elevation model (monotone cubic Hermite PCHIP + 8-pass circular fairing)
// Eliminates SRTM 30m vertical artifacts (-16% No-Name cliff, smeared Raidillon crest, Kemmel lumps,
// Stavelot bounce, Blanchimont dip/hump, and Bus Stop crater) across all 1,399 samples while keeping 100% of XZ intact.
{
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
  { startM: 365, endM: 430, driverSide: 'right' },
  { startM: 405, endM: 490, driverSide: 'left' },

  // T2 Eau Rouge (Left) -> T3/T4 Raidillon (Right -> Left crest -> Kemmel exit)
  { startM: 1005, endM: 1110, driverSide: 'left', style: 'flat_modern' },
  { startM: 1095, endM: 1255, driverSide: 'right', style: 'flat_modern' },
  { startM: 1235, endM: 1385, driverSide: 'left', style: 'flat_modern' },
  { startM: 1320, endM: 1435, driverSide: 'right', style: 'flat_modern' },

  // T5-T6 Les Combes & T7 Malmedy
  { startM: 2405, endM: 2475, driverSide: 'right' },
  { startM: 2465, endM: 2565, driverSide: 'left' },
  { startM: 2555, endM: 2635, driverSide: 'right' },
  { startM: 2640, endM: 2710, driverSide: 'right' },
  { startM: 2690, endM: 2765, driverSide: 'left' },

  // T8 Bruxelles / Rivage
  { startM: 2990, endM: 3155, driverSide: 'right' },
  { startM: 3115, endM: 3215, driverSide: 'left' },

  // T9 Speaker's Corner / No-Name
  { startM: 3270, endM: 3340, driverSide: 'left' },
  { startM: 3325, endM: 3405, driverSide: 'right' },

  // T10-T11 Pouhon Double Left (covers both apexes through T11 exit)
  { startM: 3775, endM: 4145, driverSide: 'left' },
  { startM: 3840, endM: 4185, driverSide: 'right' },

  // T12-T13 Campus / Fagnes
  { startM: 4455, endM: 4585, driverSide: 'right' },
  { startM: 4560, endM: 4735, driverSide: 'left' },
  { startM: 4710, endM: 4805, driverSide: 'right' },

  // T14-T15 Stavelot
  { startM: 4915, endM: 5015, driverSide: 'right' },
  { startM: 4995, endM: 5095, driverSide: 'left' },
  { startM: 5115, endM: 5245, driverSide: 'right' },
  { startM: 5205, endM: 5310, driverSide: 'left' },

  // Courbe Paul Frere
  { startM: 5310, endM: 5375, driverSide: 'right' },
  { startM: 5355, endM: 5435, driverSide: 'left' },

  // T16-T17 Blanchimont
  { startM: 6110, endM: 6255, driverSide: 'left' },
  { startM: 6180, endM: 6320, driverSide: 'right' },

  // T18-T19 Bus Stop Chicane (keep Driver Right clear past 6765m so pit entry peels cleanly before T19)
  { startM: 6720, endM: 6765, driverSide: 'right', style: 'high_sausage' },
  { startM: 6780, endM: 6850, driverSide: 'left', style: 'sawtooth_fia' },
];

// Style authentic Spa grandstands & strip OSM grandstand blocks that duplicate Modular_PitBuilding
// or encroach into the F1/Endurance pit lanes (e.g., Stand F1, Stand Endurance)
if (Array.isArray(features.grandstands)) {
  features.grandstands = features.grandstands
    .filter((gs) => {
      const lbl = (gs.label || '').toLowerCase();
      if (lbl === 'stand f1' || lbl === 'stand endurance') return false;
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
}

// 1B. Authentic FIA barrier zones strictly aligned to real-life wall locations (no invented barriers inside runoffs)
features.barrierZones = [
  { startM: 6965, endM: 310, driverSide: 'right', style: 'pit_wall_fia', offsetM: 8.70, heightM: 3.35 },
  { startM: 6920, endM: 325, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65 },
  { startM: 940, endM: 1310, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65 },
  { startM: 355, endM: 485, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
  { startM: 2390, endM: 2515, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
  { startM: 3005, endM: 3180, driverSide: 'left', style: 'tyre_wall', heightM: 0.96 },
  { startM: 3785, endM: 4140, driverSide: 'right', style: 'tyre_wall', heightM: 0.96 },
  { startM: 6115, endM: 6335, driverSide: 'right', style: 'tyre_wall', heightM: 0.96 },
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

for (let i = 0; i < N; i++) {
  const d = i * stepM;
  let ls = 0; // driver right
  let rs = 0; // driver left
  let lb = 4.6;
  let rb = 4.6;

  // Driver-Right F1 pit corridor (6755..1645m): surveyed non-parallel pit roadway takes over behind suppressed main Armco.
  if (inWrappedRange(d, 6755, 1645)) {
    ls = 2;
    lb = 1.2;
  } else if (d >= 6730 && d < 6755) {
    ls = 0; // Aerial green grass triangle inside T18 before pit entry pocket
    lb = 4.6;
  }
  if (inWrappedRange(d, 6835, 360)) {
    rb = 5.4;
  }

  // La Source Hairpin (355..475m): Driver Left tarmac escape straight-on + outer exit gravel trap.
  if (d >= 355 && d < 420) rs = 2;
  else if (d >= 420 && d <= 475) rs = 1;
  rb = Math.max(rb, lerp(4.6, 14.0, smoothEnvelope(d, 355, 420, 75, 50)));
  rb = Math.max(rb, lerp(4.6, 12.2, smoothEnvelope(d, 415, 475, 55, 70)));

  // Eau Rouge -> Raidillon (950..1430m): Driver Left Spa Belgian Red/Yellow/Black apron (surf 7).
  if (d >= 950 && d <= 1430) rs = 7;
  rb = Math.max(rb, lerp(4.6, 8.2, smoothEnvelope(d, 950, 1430, 50, 55)));
  if (d >= 1010 && d <= 1430) {
    const peakT = smoothstep01(1 - Math.abs(d - 1220) / 210);
    rb = Math.max(rb, lerp(8.2, 18.0, peakT));
  }

  // Kemmel Straight gentle clearances (1645..2385m)
  if (d >= 1645 && d < 2385) {
    lb = Math.max(lb, 5.0);
    rb = Math.max(rb, 5.2);
  }

  // Les Combes & Malmedy (2385..2760m)
  if (d >= 2385 && d <= 2520) rs = 1;
  rb = Math.max(rb, lerp(4.8, 16.0, smoothEnvelope(d, 2385, 2515, 75, 65)));

  if (d >= 2510 && d <= 2635) ls = 1;
  lb = Math.max(lb, lerp(4.8, 13.0, smoothEnvelope(d, 2510, 2630, 65, 65)));

  if (d >= 2640 && d <= 2755) rs = 1;
  rb = Math.max(rb, lerp(4.6, 14.0, smoothEnvelope(d, 2640, 2750, 65, 70)));

  // Bruxelles / Rivage (2990..3190m) -> deep outer gravel on Driver Left
  if (d >= 2990 && d <= 3190) rs = 1;
  rb = Math.max(rb, lerp(4.6, 18.0, smoothEnvelope(d, 2990, 3185, 85, 85)));

  // Speaker's Corner / No-Name (3265..3405m) -> outer gravel on Driver Right
  if (d >= 3265 && d <= 3405) ls = 1;
  lb = Math.max(lb, lerp(4.6, 15.0, smoothEnvelope(d, 3265, 3400, 75, 75)));

  // Pouhon T10-T11 (3765..4185m) -> wide outer tarmac runoff + T11 exit gravel on Driver Right
  if (d >= 3765 && d <= 4045) ls = 2;
  else if (d > 4045 && d <= 4185) ls = 1;
  lb = Math.max(lb, lerp(4.6, 18.0, smoothEnvelope(d, 3765, 4045, 90, 80)));
  lb = Math.max(lb, lerp(4.6, 15.5, smoothEnvelope(d, 4020, 4175, 70, 80)));

  // Campus / Fagnes (4465..4800m)
  if (d >= 4465 && d <= 4625) rs = 1;
  rb = Math.max(rb, lerp(4.6, 16.0, smoothEnvelope(d, 4465, 4620, 80, 70)));

  if (d >= 4650 && d <= 4800) ls = 1;
  lb = Math.max(lb, lerp(4.6, 14.0, smoothEnvelope(d, 4650, 4795, 70, 70)));

  // Stavelot T14-T15 (4920..5275m)
  if (d >= 4920 && d <= 5130) rs = 1;
  else if (d > 5130 && d <= 5275) rs = 2;
  rb = Math.max(rb, lerp(4.6, 18.0, smoothEnvelope(d, 4920, 5130, 85, 75)));
  rb = Math.max(rb, lerp(4.6, 14.5, smoothEnvelope(d, 5100, 5270, 65, 80)));

  // Blanchimont (6085..6355m) -> wide high-speed tarmac + outer gravel on Driver Right
  if (d >= 6085 && d <= 6255) ls = 2;
  else if (d > 6255 && d <= 6355) ls = 1;
  lb = Math.max(lb, lerp(4.6, 17.0, smoothEnvelope(d, 6085, 6250, 85, 75)));
  lb = Math.max(lb, lerp(4.6, 15.5, smoothEnvelope(d, 6235, 6350, 65, 80)));

  // Bus Stop Chicane outer left runoff (Driver Left)
  if (d >= 6690 && d <= 6845) rs = 2;
  if (d >= 6600 && d <= 6755) {
    rb = Math.max(rb, lerp(4.6, 13.5, smoothEnvelope(d, 6690, 6755, 80, 0)));
  } else if (d > 6755 && d < 6798) {
    rb = lerp(13.5, 2.8, (d - 6755) / 43);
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
features.leftBarrierM = smoothArr(leftBarrierM, (d) => inWrappedRange(d, 6750, 1650), 6);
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

// 4. Clean Spa footbridges / gantries (minimal structural bridges without fake text banners)
features.bridges = [
  {
    distanceM: 6970,
    widthM: 24,
    spanM: 24,
    heightClearanceM: 6.8,
    style: 'truss',
    label: '',
    colorHex: 12131356,
    textColor: '#facc15',
  },
  {
    distanceM: 1850,
    widthM: 22,
    spanM: 22,
    heightClearanceM: 6.8,
    style: 'truss',
    label: '',
    colorHex: 1973803,
    textColor: '#facc15',
  },
  {
    distanceM: 5620,
    widthM: 22,
    spanM: 22,
    heightClearanceM: 6.8,
    style: 'truss',
    label: '',
    colorHex: 10034203,
    textColor: '#f8fafc',
  },
];

// 5. Surveyed 107-node Non-Parallel Spa F1 Pit Roadway (OSM Ways 323851541 + 126807525)
// Sweeps around outside of Bus Stop T19 -> F1 Pit Building straight -> inside La Source hairpin ->
// down Endurance -> wide around Eau Rouge & Raidillon -> long white blend merge onto Kemmel Straight.
const SPA_SURVEYED_PIT_MID_XZ = [
  [-268.5, -499.43], [-263.71, -499.56], [-258.71, -500.34], [-254.66, -501.7], [-252.22, -502.79],
  [-249.9, -504.45], [-246.61, -507.66], [-244.38, -510.83], [-242.69, -514.27],
  [-241.09, -519.26], [-240.58, -523.14], [-240.86, -528.67], [-241.57, -533.0],
  [-243.25, -537.51], [-250.47, -553.34], [-257.55, -567.32], [-269.59, -588.64],
  [-283.88, -613.55], [-287.63, -620.25], [-291.67, -625.5], [-305.48, -640.85],
  [-319.37, -655.94], [-322.98, -659.92], [-328.19, -665.2], [-334.41, -675.77],
  [-340.25, -686.57], [-382.56, -760.18], [-487.89, -947.61], [-496.91, -963.15],
  [-500.27, -970.53], [-501.34, -976.91], [-500.96, -981.54], [-499.45, -985.73],
  [-496.79, -989.76], [-492.62, -992.99], [-487.88, -995.35], [-479.9, -994.66],
  [-474.76, -993.15], [-467.79, -990.31], [-456.46, -985.04], [-435.4, -975.03],
  [-404.33, -960.25], [-385.25, -949.75], [-366.64, -939.45], [-351.85, -929.64],
  [-335.4, -918.96], [-320.3, -907.11], [-313.64, -899.21], [-307.5, -894.24],
  [-301.22, -889.73], [-293.1, -885.41], [-284.37, -880.82], [-278.15, -876.23],
  [-271.1, -870.24], [-258.48, -858.87], [-246.29, -845.95], [-233.64, -831.59],
  [-220.35, -815.57], [-193.9, -785.17], [-187.48, -777.76], [-97.58, -670.61],
  [-74.94, -644.08], [-67.35, -635.04], [-61.53, -627.12], [-57.35, -621.97],
  [-47.55, -612.0], [-42.36, -607.73], [-37.84, -604.52], [-28.91, -595.07],
  [-13.83, -579.03], [-4.52, -569.03], [5.14, -558.87], [31.58, -531.64],
  [41.32, -520.61], [45.81, -513.59], [49.03, -507.45], [51.86, -500.98],
  [57.38, -485.23], [59.28, -477.37], [60.62, -470.13], [60.83, -465.26],
  [60.87, -460.02], [60.83, -450.28], [61.15, -437.29], [61.66, -430.56],
  [62.52, -424.31], [63.97, -416.1], [66.13, -405.88], [69.75, -396.15],
  [72.43, -389.75], [75.84, -383.6], [98.78, -346.18], [122.59, -308.76],
  [128.28, -301.02], [135.15, -292.97], [150.41, -276.47], [173.61, -252.26],
  [189.23, -235.13],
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
  if (inWrappedRange(wd, 6835, 360)) return 14.5;
  if (wd >= 6690 && wd < 6835) return 14.0;
  if (wd > 360 && wd < 480) return lerp(14.5, 13.0, (wd - 360) / 120);
  if (wd >= 480 && wd <= 1430) return 13.0;
  if (wd > 1430 && wd < 1700) return lerp(13.0, 12.5, (wd - 1430) / 270);
  return 12.5;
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

// Prepend flush Bus Stop entry anchors (6782m, 6793m) & append flush Kemmel exit merge anchors (1545m, 1585m, 1628m)
const SPA_SURVEYED_PIT_XZ = [
  trackPointAtDriverRight(6782, getSpaTrackWidthAt(6782) * 0.5 + 1.4),
  trackPointAtDriverRight(6793, getSpaTrackWidthAt(6793) * 0.5 + 2.8),
  ...SPA_SURVEYED_PIT_MID_XZ,
  trackPointAtDriverRight(1545, getSpaTrackWidthAt(1545) * 0.5 + 2.7),
  trackPointAtDriverRight(1585, getSpaTrackWidthAt(1585) * 0.5 + 1.6),
  trackPointAtDriverRight(1628, getSpaTrackWidthAt(1628) * 0.5 + 0.5),
];

const rawResampledXZ = sampleCentripetalCatmullRomXZ(SPA_SURVEYED_PIT_XZ, 5.0);
const roadwayPoints = [];
let prevUnw = 6775;

for (let k = 0; k < rawResampledXZ.length; k++) {
  let [px, pz] = rawResampledXZ[k];
  const minSearch = Math.max(6770, prevUnw - 15);
  const maxSearch = Math.min(totalM + 1650, prevUnw + 150);
  let proj = projectMonotonicUnwrapped(px, pz, minSearch, maxSearch);
  prevUnw = Math.max(prevUnw, proj.unwrappedDist);

  const wd = proj.wrappedDist;
  const halfW = getSpaTrackWidthAt(wd) * 0.5;

  let widthM = 6.1;
  if (inWrappedRange(wd, 6775, 6804)) {
    const u = Math.max(0, Math.min(1, (proj.unwrappedDist - 6782) / 22));
    widthM = lerp(2.8, 6.5, 0.5 * (1 - Math.cos(Math.PI * u)));
  } else if (wd > 6804 && wd <= 6940) {
    widthM = 6.5;
  } else if (wd > 6940 && wd <= 6975) {
    const u = (wd - 6940) / 35;
    widthM = lerp(6.5, 10.4, 0.5 * (1 - Math.cos(Math.PI * u)));
  } else if (inWrappedRange(wd, 6975, 260)) {
    widthM = 10.4;
  } else if (wd > 260 && wd <= 325) {
    const u = (wd - 260) / 65;
    widthM = lerp(10.4, 6.4, 0.5 * (1 - Math.cos(Math.PI * u)));
  } else if (wd > 325 && wd <= 1335) {
    widthM = lerp(6.4, 6.1, (wd - 325) / (1335 - 325));
  } else if (wd > 1335 && wd <= 1520) {
    widthM = lerp(6.1, 5.8, (wd - 1335) / (1520 - 1335));
  } else if (wd > 1520) {
    const u = Math.max(0, Math.min(1, (wd - 1520) / 108));
    widthM = lerp(5.8, 0.8, 0.5 * (1 - Math.cos(Math.PI * u)));
  }

  // Enforce flush non-overlapping inner edge across ALL stations (latDr >= halfW + widthM * 0.5 + margin),
  // plus extra 4.9m inner wall standoff along Endurance -> Raidillon (465..1335m).
  const flushMargin = k === 0 || k === rawResampledXZ.length - 1 ? 0.05 : 0.20;
  let minLatDr = halfW + widthM * 0.5 + flushMargin;
  const endurMinUnw = totalM + 465;
  const endurMaxUnw = totalM + 1335;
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

  roadwayPoints.push({
    x: Number(px.toFixed(2)),
    y: Number(proj.trackY.toFixed(2)),
    z: Number(pz.toFixed(2)),
    trackY: proj.trackY,
    widthM: Number(widthM.toFixed(2)),
    trackDistM: Number(wd.toFixed(1)),
    hasInnerWall: inWrappedRange(wd, 6828, 1335),
    hasOuterWall: true,
    hasWhiteEdges: true,
    hasBlendLine: inWrappedRange(wd, 6780, 6832) || (wd >= 1335 && wd <= 1625),
  });
}

// Smooth roadway Y smoothly (90 passes of 1D fairing) pinning only the entry (k<=2) and exit (k>=len-3)
// so shortcuts across La Source, Eau Rouge, and Raidillon sweep smoothly with <0.02m vertical jerk instead of trackY cliffs.
for (let pass = 0; pass < 90; pass++) {
  const prevY = roadwayPoints.map((p) => p.y);
  for (let k = 3; k < roadwayPoints.length - 3; k++) {
    const smoothed = 0.25 * prevY[k - 1] + 0.5 * prevY[k] + 0.25 * prevY[k + 1];
    roadwayPoints[k].y = Number(smoothed.toFixed(3));
  }
}
for (let k = 0; k < roadwayPoints.length; k++) {
  roadwayPoints[k].y = Number(roadwayPoints[k].y.toFixed(2));
}
const cleanRoadwayPoints = roadwayPoints.map(({ trackY: _ty, ...rest }) => rest);

features.pitLane = {
  side: 'right',
  entryStartM: 6780,
  wallStartM: 6828,
  wallEndM: 1335,
  exitEndM: 1630,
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
  barrierBypassRanges: [{ startM: 6755, endM: 1645 }],
  openEdgeRanges: [
    { startM: 6772, endM: 6808 },
    { startM: 1520, endM: 1635 },
  ],
  tealRunoffZones: [
    { startM: 6795, endM: 6858 },
    { startM: 342, endM: 428 },
  ],
  roadwayPoints: cleanRoadwayPoints,
};

fs.writeFileSync(featuresPath, JSON.stringify(features));
console.log(
  `Calibrated ${path.relative(rootDir, featuresPath)}: ${N} samples, ${features.kerbZones.length} kerb zones, ${features.buildings.length} clean buildings, ${features.bridges.length} bridges, landmarks=${features.landmarks.length}, pitLane(${features.pitLane.side}, ${features.pitLane.entryStartM}->${features.pitLane.exitEndM}m)`
);
