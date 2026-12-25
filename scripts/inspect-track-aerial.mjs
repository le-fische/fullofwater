#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const circuitId = args.find((a) => !a.startsWith('--')) || 'spa_francorchamps';
const outFlag = args.find((a) => a.startsWith('--out='));
const outDir = outFlag
  ? path.resolve(rootDir, outFlag.slice('--out='.length))
  : path.join(rootDir, 'artifacts', 'aerial');

const trackDir = path.join(rootDir, 'tracks', circuitId);
if (!fs.existsSync(trackDir)) {
  console.error(`Unknown circuit directory: ${trackDir}`);
  process.exit(1);
}

const osmCandidates = [
  path.join(trackDir, `osm_${circuitId}.json`),
  path.join(trackDir, 'osm_raw.json'),
];
const osmPath = osmCandidates.find((p) => fs.existsSync(p));
if (!osmPath) {
  console.error(`Missing osm JSON in ${trackDir}`);
  process.exit(1);
}

const osm = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
const configPath = path.join(trackDir, 'circuit-config.json');
const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8')) : { trackWidthM: 12 };
const featuresPath = path.join(trackDir, 'features.json');
const features = fs.existsSync(featuresPath) ? JSON.parse(fs.readFileSync(featuresPath, 'utf8')) : null;

const pts = osm.points;
const N = pts.length;
const stepM = osm.step || 5;
const totalM = osm.total || N * stepM;

function inWrappedRange(dist, startM, endM) {
  const d = ((dist % totalM) + totalM) % totalM;
  const s = ((startM % totalM) + totalM) % totalM;
  const e = ((endM % totalM) + totalM) % totalM;
  return s <= e ? d >= s && d <= e : d >= s || d <= e;
}

function getWidthAt(distM) {
  if (circuitId === 'spa_francorchamps') {
    const d = ((distM % totalM) + totalM) % totalM;
    const cosB = (a, b, t) => a + (b - a) * (0.5 * (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, t)))));
    if (d >= 6835 || d <= 345) return 14.5;
    if (d <= 375) return cosB(14.5, 15.5, (d - 345) / 30);
    if (d <= 415) return 15.5;
    if (d <= 510) return cosB(15.5, 12.8, (d - 415) / 95);
    if (d <= 960) return 12.8;
    if (d <= 1010) return cosB(12.8, 12.5, (d - 960) / 50);
    if (d <= 1240) return 12.5;
    if (d <= 1280) return cosB(12.5, 13.2, (d - 1240) / 40);
    if (d <= 1420) return 13.2;
    if (d <= 1470) return cosB(13.2, 12.5, (d - 1420) / 50);
    if (d <= 2380) return 12.5;
    if (d <= 2420) return cosB(12.5, 12.2, (d - 2380) / 40);
    if (d <= 2780) return 12.2;
    if (d <= 2980) return cosB(12.2, 12.5, (d - 2780) / 200);
    if (d <= 3030) return cosB(12.5, 14.2, (d - 2980) / 50);
    if (d <= 3150) return 14.2;
    if (d <= 3210) return cosB(14.2, 12.2, (d - 3150) / 60);
    if (d <= 3400) return 12.2;
    if (d <= 3740) return cosB(12.2, 12.5, (d - 3400) / 340);
    if (d <= 3800) return cosB(12.5, 13.5, (d - 3740) / 60);
    if (d <= 4120) return 13.5;
    if (d <= 4180) return cosB(13.5, 12.5, (d - 4120) / 60);
    if (d <= 4440) return 12.5;
    if (d <= 4475) return cosB(12.5, 12.4, (d - 4440) / 35);
    if (d <= 4800) return 12.4;
    if (d <= 4920) return cosB(12.4, 12.5, (d - 4800) / 120);
    if (d <= 4970) return cosB(12.5, 13.2, (d - 4920) / 50);
    if (d <= 5260) return 13.2;
    if (d <= 5320) return cosB(13.2, 12.5, (d - 5260) / 60);
    if (d <= 6640) return 12.5;
    if (d <= 6690) return cosB(12.5, 13.8, (d - 6640) / 50);
    if (d <= 6735) return 13.8;
    if (d <= 6750) return cosB(13.8, 13.0, (d - 6735) / 15);
    if (d <= 6810) return 13.0;
    return cosB(13.0, 14.5, (d - 6810) / 25);
  }
  if (circuitId === 'monza') {
    const d = ((distM % totalM) + totalM) % totalM;
    const cosB = (a, b, t) => a + (b - a) * (0.5 * (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, t)))));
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
  }
  if (circuitId === 'red_bull_ring') {
    const d = ((distM % totalM) + totalM) % totalM;
    const cosB = (a, b, t) => a + (b - a) * (0.5 * (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, t)))));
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
  }
  const baseW = config.trackWidthM || 12;
  if (!config.widthZones?.length) return baseW;
  let w = baseW;
  for (const z of config.widthZones) {
    if (distM >= z.start && distM <= z.end) w = z.widthM;
  }
  return w;
}

// Compute per-sample track frame & 1:1 edge coordinates
const samples = [];
for (let i = 0; i < N; i++) {
  const p = pts[i];
  const prev = pts[(i - 1 + N) % N];
  const next = pts[(i + 1) % N];
  let tx = next[0] - prev[0];
  let tz = next[2] - prev[2];
  const tl = Math.hypot(tx, tz) || 1;
  tx /= tl;
  tz /= tl;
  // Driver Right = (-tz, tx), Driver Left = (tz, -tx)
  const drx = -tz;
  const drz = tx;
  const distM = i * stepM;
  const halfW = getWidthAt(distM) * 0.5;
  samples.push({
    x: p[0],
    y: p[1],
    z: p[2],
    tx,
    tz,
    drx,
    drz,
    distM,
    halfW,
    leftEdge: [p[0] - drx * halfW, p[2] - drz * halfW],
    rightEdge: [p[0] + drx * halfW, p[2] + drz * halfW],
    leftKerbOuter: [p[0] - drx * (halfW + 1.25), p[2] - drz * (halfW + 1.25)],
    rightKerbOuter: [p[0] + drx * (halfW + 1.25), p[2] + drz * (halfW + 1.25)],
    barL: features ? features.rightBarrierM[i] : 4.5, // Driver Left
    barR: features ? features.leftBarrierM[i] : 4.5,  // Driver Right
    surfL: features ? features.rightSurface[i] : 0,   // Driver Left
    surfR: features ? features.leftSurface[i] : 0,    // Driver Right
  });
}

function sampleAtWrappedDist(rawD) {
  const wd = ((rawD % totalM) + totalM) % totalM;
  const f = wd / stepM;
  const i0 = Math.floor(f) % N;
  const i1 = (i0 + 1) % N;
  const t = f - Math.floor(f);
  const a = samples[i0];
  const b = samples[i1];
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;
  const z = a.z + (b.z - a.z) * t;
  let tx = a.tx + (b.tx - a.tx) * t;
  let tz = a.tz + (b.tz - a.tz) * t;
  const tl = Math.hypot(tx, tz) || 1;
  tx /= tl;
  tz /= tl;
  const drx = -tz;
  const drz = tx;
  const halfW = a.halfW + (b.halfW - a.halfW) * t;
  return { x, y, z, tx, tz, drx, drz, halfW, distM: wd };
}

// Compute audit metrics
let minInnerClearM = Infinity;
let raidillonRunoffWidthM = 0;
const pit = features?.pitLane;
const roadway = pit?.roadwayPoints || [];

if (roadway.length >= 2) {
  for (const wp of roadway) {
    const sp = sampleAtWrappedDist(wp.trackDistM);
    const latDr = (wp.x - sp.x) * sp.drx + (wp.z - sp.z) * sp.drz;
    const clr = latDr - wp.widthM * 0.5 - sp.halfW;
    if (clr < minInnerClearM) minInnerClearM = clr;
    if (wp.trackDistM >= 1335 && wp.trackDistM <= 1450) {
      const rw = latDr + wp.widthM * 0.5 - sp.halfW;
      if (rw > raidillonRunoffWidthM) raidillonRunoffWidthM = rw;
    }
  }
}

let minBldgClearM = Infinity;
for (const b of features?.buildings || []) {
  const cy = Math.cos(b.yawRad || 0);
  const sy = Math.sin(b.yawRad || 0);
  const hw = (b.widthM || 10) * 0.5;
  const hl = (b.lengthM || 10) * 0.5;
  for (const lx of [-hw, 0, hw]) {
    for (const lz of [-hl, 0, hl]) {
      const wx = b.x + lx * cy + lz * sy;
      const wz = b.z - lx * sy + lz * cy;
      for (const s of samples) {
        const d = Math.hypot(s.x - wx, s.z - wz) - s.halfW;
        if (d < minBldgClearM) minBldgClearM = d;
      }
      for (const wp of roadway) {
        const d = Math.hypot(wp.x - wx, wp.z - wz) - wp.widthM * 0.5;
        if (d < minBldgClearM) minBldgClearM = d;
      }
    }
  }
}

function pointsToSvgPath(polyPts, closed = false) {
  if (!polyPts.length) return '';
  return (
    polyPts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ') +
    (closed ? ' Z' : '')
  );
}

function ribbonToSvgPolygon(leftPts, rightPts) {
  if (leftPts.length < 2) return '';
  return pointsToSvgPath([...leftPts, ...[...rightPts].reverse()], true);
}

// Build track visual paths
const trackPolyPath = ribbonToSvgPolygon(
  samples.map((s) => s.leftEdge),
  samples.map((s) => s.rightEdge)
);

// Contiguous polylines honoring openEdgeRanges & barrierBypassRanges
function extractRuns(predicate, pointFn) {
  const runs = [];
  let cur = [];
  for (let i = 0; i <= N; i++) {
    const idx = i % N;
    if (predicate(idx)) {
      cur.push(pointFn(idx));
    } else if (cur.length >= 2) {
      runs.push(cur);
      cur = [];
    } else {
      cur = [];
    }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

const pitSide = pit?.side || 'right';
const isOpenWhiteR = (d) =>
  pitSide === 'right' && Boolean(pit?.openEdgeRanges?.some((r) => inWrappedRange(d, r.startM, r.endM)));
const isOpenWhiteL = (d) =>
  pitSide === 'left' && Boolean(pit?.openEdgeRanges?.some((r) => inWrappedRange(d, r.startM, r.endM)));
const isBypassR = (d) =>
  pitSide === 'right' && Boolean(pit?.barrierBypassRanges?.some((r) => inWrappedRange(d, r.startM, r.endM)));
const isBypassL = (d) =>
  pitSide === 'left' && Boolean(pit?.barrierBypassRanges?.some((r) => inWrappedRange(d, r.startM, r.endM)));

const whiteLineLeftRuns = extractRuns((i) => !isOpenWhiteL(samples[i].distM), (i) => samples[i].leftEdge);
const whiteLineRightRuns = extractRuns((i) => !isOpenWhiteR(samples[i].distM), (i) => samples[i].rightEdge);

const barrierLeftRuns = extractRuns(
  (i) => !isBypassL(samples[i].distM),
  (i) => {
    const s = samples[i];
    const off = s.halfW + 1.25 + s.barL;
    return [s.x - s.drx * off, s.z - s.drz * off];
  }
);
const barrierRightRuns = extractRuns(
  (i) => !isBypassR(samples[i].distM),
  (i) => {
    const s = samples[i];
    const off = s.halfW + 1.25 + s.barR;
    return [s.x + s.drx * off, s.z + s.drz * off];
  }
);

// Kerb zones & color-coded Runoff Zones (1=gravel #9a8b70, 2=tarmac #2e3440, 7=Spa red/yellow apron #b91c1c)
const runoffPaths = [];
if (features) {
  const runoffColors = { 1: '#8b7a5e', 2: '#2d333f', 7: '#a62626' };
  for (const [sideSign, key] of [[-1, 'surfL'], [1, 'surfR']]) {
    const barKey = sideSign === -1 ? 'barL' : 'barR';
    for (const [surfStr, color] of Object.entries(runoffColors)) {
      const code = Number(surfStr);
      const runs = extractRuns((i) => samples[i][key] === code, (i) => i);
      for (const idxRun of runs) {
        const inner = idxRun.map((i) => {
          const s = samples[i];
          return [s.x + s.drx * (s.halfW + 1.25) * sideSign, s.z + s.drz * (s.halfW + 1.25) * sideSign];
        });
        const outer = idxRun.map((i) => {
          const s = samples[i];
          const off = s.halfW + 1.25 + s[barKey];
          return [s.x + s.drx * off * sideSign, s.z + s.drz * off * sideSign];
        });
        runoffPaths.push(`<path d="${ribbonToSvgPolygon(inner, outer)}" fill="${color}" opacity="0.58"/>`);
      }
    }
  }
}

const kerbRibbons = [];
if (features?.kerbZones?.length) {
  for (const kz of features.kerbZones) {
    const steps = Math.max(2, Math.round((((kz.endM - kz.startM + totalM) % totalM) || totalM) / 5));
    const sides = kz.driverSide === 'both' ? ['left', 'right'] : [kz.driverSide];
    for (const side of sides) {
      const inner = [];
      const outer = [];
      const dirSign = side === 'right' ? 1 : -1;
      for (let s = 0; s <= steps; s++) {
        const sp = sampleAtWrappedDist(kz.startM + s * 5);
        inner.push([sp.x + sp.drx * sp.halfW * dirSign, sp.z + sp.drz * sp.halfW * dirSign]);
        outer.push([
          sp.x + sp.drx * (sp.halfW + (kz.widthM || 1.25)) * dirSign,
          sp.z + sp.drz * (sp.halfW + (kz.widthM || 1.25)) * dirSign,
        ]);
      }
      kerbRibbons.push(ribbonToSvgPolygon(inner, outer));
    }
  }
}

// Surveyed Pit Layers
const pitSvgElements = [];
if (roadway.length >= 2) {
  const innerEdge = [];
  const outerEdge = [];
  const outerLine = [];
  const innerLine = [];
  const outerWall = [];
  const fastDivPts = [];
  const blendRuns = [];
  let curBlend = [];

  // Start outerWall at exact main-track Armco entry point (barrierBypassRanges[0].startM)
  const startD = pit.barrierBypassRanges?.[0]?.startM ?? pit.entryStartM;
  const endD = pit.barrierBypassRanges?.[0]?.endM ?? pit.exitEndM;
  const startSp = sampleAtWrappedDist(startD);
  const startIdx = Math.round(startD / stepM) % N;
  const startArmcoLat = startSp.halfW + 1.25 + (pitSide === 'right' ? samples[startIdx].barR : samples[startIdx].barL);
  outerWall.push([startSp.x + startSp.drx * startArmcoLat, startSp.z + startSp.drz * startArmcoLat]);

  for (let i = 0; i < roadway.length; i++) {
    const prev = roadway[Math.max(0, i - 1)];
    const next = roadway[Math.min(roadway.length - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const drx = -tz * (pitSide === 'right' ? 1 : -1);
    const drz = tx * (pitSide === 'right' ? 1 : -1);
    const hw = roadway[i].widthM * 0.5;
    const iPt = [roadway[i].x - drx * hw, roadway[i].z - drz * hw];
    const oPt = [roadway[i].x + drx * hw, roadway[i].z + drz * hw];
    innerEdge.push(iPt);
    outerEdge.push(oPt);
    outerLine.push([oPt[0] - drx * 0.22, oPt[1] - drz * 0.22]);
    if (roadway[i].hasInnerWall || roadway[i].hasBlendLine) {
      innerLine.push([iPt[0] + drx * 0.22, iPt[1] + drz * 0.22]);
    }
    const sp = sampleAtWrappedDist(roadway[i].trackDistM);
    const spIdx = Math.round(roadway[i].trackDistM / stepM) % N;
    const spArmcoLat = sp.halfW + 1.25 + (pitSide === 'right' ? samples[spIdx].barR : samples[spIdx].barL);
    const rawOuterLat = (oPt[0] - sp.x) * sp.drx + (oPt[1] - sp.z) * sp.drz;
    const inThroatOrMerge =
      inWrappedRange(roadway[i].trackDistM, startD, roadway[0].trackDistM + 24) ||
      inWrappedRange(roadway[i].trackDistM, 1495, endD);
    const wallLat = inThroatOrMerge ? Math.max(rawOuterLat + 0.48, spArmcoLat) : rawOuterLat + 0.48;
    const wPt = inThroatOrMerge
      ? [sp.x + sp.drx * wallLat, sp.z + sp.drz * wallLat]
      : [oPt[0] + drx * 0.48, oPt[1] + drz * 0.48];
    outerWall.push(wPt);

    if (roadway[i].hasBlendLine) {
      // At Kemmel merge (1520..1630m), extend inner blend line onto main-track right asphalt
      if (roadway[i].trackDistM >= 1520 && roadway[i].trackDistM <= 1630) {
        const tIn = Math.max(0, Math.min(1, (roadway[i].trackDistM - 1520) / 75));
        const sweep = 0.5 * (1 - Math.cos(Math.PI * tIn));
        const origLat = (iPt[0] - sp.x) * sp.drx + (iPt[1] - sp.z) * sp.drz;
        const blendedLat = origLat + (Math.min(origLat, sp.halfW - 1.55) - origLat) * sweep;
        curBlend.push([sp.x + sp.drx * blendedLat, sp.z + sp.drz * blendedLat]);
      } else {
        curBlend.push(iPt);
      }
    } else if (curBlend.length >= 2) {
      blendRuns.push(curBlend);
      curBlend = [];
    } else {
      curBlend = [];
    }

    if (inWrappedRange(roadway[i].trackDistM, pit.speedLimitStartM ?? 6970, 235)) {
      fastDivPts.push([iPt[0] + drx * 5.0, iPt[1] + drz * 5.0]);
    }
  }
  const endSp = sampleAtWrappedDist(endD);
  const endIdx = Math.round(endD / stepM) % N;
  const endArmcoLat = endSp.halfW + 1.25 + (pitSide === 'right' ? samples[endIdx].barR : samples[endIdx].barL);
  outerWall.push([endSp.x + endSp.drx * endArmcoLat, endSp.z + endSp.drz * endArmcoLat]);
  if (curBlend.length >= 2) blendRuns.push(curBlend);

  // Add Bus Stop track-extending entry peel-off prefix & Kemmel track-extending exit tail to blendRuns
  if (blendRuns.length >= 1) {
    const extEntry = [];
    for (let s = 7; s >= 1; s--) {
      const d = roadway[0].trackDistM - s * 2.5;
      const frac = 1 - s / 7;
      const sp = sampleAtWrappedDist(d);
      const firstInnerLat = (innerEdge[0][0] - sp.x) * sp.drx + (innerEdge[0][1] - sp.z) * sp.drz;
      const lat = (sp.halfW - 1.55) + (firstInnerLat - (sp.halfW - 1.55)) * 0.5 * (1 - Math.cos(Math.PI * frac));
      extEntry.push([sp.x + sp.drx * lat, sp.z + sp.drz * lat]);
    }
    blendRuns[0] = [...extEntry, ...blendRuns[0]];
  }
  if (blendRuns.length >= 2) {
    const exitRun = blendRuns[blendRuns.length - 1];
    const lastD = roadway[roadway.length - 1].trackDistM;
    for (let s = 1; s <= 8; s++) {
      const sp = sampleAtWrappedDist(lastD + s * 2.5);
      const frac = s / 8;
      const lat = (sp.halfW - 1.55) + ((sp.halfW - 0.16) - (sp.halfW - 1.55)) * 0.5 * (1 - Math.cos(Math.PI * frac));
      exitRun.push([sp.x + sp.drx * lat, sp.z + sp.drz * lat]);
    }
  }

  // Full infill between track right edge & outerWall
  const spanInfill = [];
  const totalSpan = ((endD - startD) % totalM + totalM) % totalM;
  for (let s = 0; s <= totalSpan; s += 5) {
    const sp = sampleAtWrappedDist(startD + s);
    spanInfill.push([sp.x + sp.drx * sp.halfW, sp.z + sp.drz * sp.halfW]);
  }
  // Track-to-pit-inner infill matching 3D TracksideAssetsManager
  pitSvgElements.push(`<path d="${ribbonToSvgPolygon(spanInfill, innerEdge)}" fill="#30343d" stroke="none" opacity="0.92"/>`);

  // Teal runoff zones
  for (const zone of pit.tealRunoffZones || []) {
    const zSpan = ((zone.endM - zone.startM) % totalM + totalM) % totalM;
    const tSide = [];
    const pSide = [];
    for (let s = 0; s <= zSpan; s += 5) {
      const sp = sampleAtWrappedDist(zone.startM + s);
      tSide.push([sp.x + sp.drx * (sp.halfW + 1.6), sp.z + sp.drz * (sp.halfW + 1.6)]);
    }
    for (let i = 0; i < roadway.length - 1; i++) {
      const d0 = roadway[i].trackDistM;
      const d1 = roadway[i + 1].trackDistM;
      if (inWrappedRange(d0, zone.startM, zone.endM) || inWrappedRange(d1, zone.startM, zone.endM)) {
        pSide.push(innerEdge[i], innerEdge[i + 1]);
      }
    }
    if (tSide.length >= 2 && pSide.length >= 2) {
      pitSvgElements.push(`<path d="${ribbonToSvgPolygon(tSide, pSide)}" fill="#1b8f8c" opacity="0.88"/>`);
    }
  }

  // Pit roadway surface
  pitSvgElements.push(`<path d="${ribbonToSvgPolygon(innerEdge, outerEdge)}" fill="#3a3f4a" stroke="none"/>`);
  // Pit outer & inner white lines
  pitSvgElements.push(`<path d="${pointsToSvgPath(outerLine)}" fill="none" stroke="#f8fafc" stroke-width="0.32"/>`);
  if (innerLine.length >= 2) {
    pitSvgElements.push(`<path d="${pointsToSvgPath(innerLine)}" fill="none" stroke="#f8fafc" stroke-width="0.28"/>`);
  }
  for (const br of blendRuns) {
    pitSvgElements.push(`<path d="${pointsToSvgPath(br)}" fill="none" stroke="#ffffff" stroke-width="0.45"/>`);
  }
  if (fastDivPts.length >= 2) {
    pitSvgElements.push(`<path d="${pointsToSvgPath(fastDivPts)}" fill="none" stroke="#e2e8f0" stroke-width="0.30"/>`);
  }
  // Outer wall, track-side dividing wall (wallStartM -> wallEndM), and island inner pit-exit wall
  pitSvgElements.push(`<path d="${pointsToSvgPath(outerWall)}" fill="none" stroke="#cbd5e1" stroke-width="0.70"/>`);

  const wallSpan = ((pit.wallEndM - pit.wallStartM) % totalM + totalM) % totalM;
  const trackWallPts = [];
  for (let s = 0; s <= wallSpan; s += 5) {
    const sp = sampleAtWrappedDist(pit.wallStartM + s);
    trackWallPts.push([sp.x + sp.drx * (sp.halfW + 1.45), sp.z + sp.drz * (sp.halfW + 1.45)]);
  }
  pitSvgElements.push(`<path d="${pointsToSvgPath(trackWallPts)}" fill="none" stroke="#f1f5f9" stroke-width="0.65"/>`);

  const islandRuns = [];
  let curIsland = [];
  for (let i = 0; i < roadway.length; i++) {
    const prev = roadway[Math.max(0, i - 1)];
    const next = roadway[Math.min(roadway.length - 1, i + 1)];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const tl = Math.hypot(tx, tz) || 1;
    const drx = (-tz / tl) * (pitSide === 'right' ? 1 : -1);
    const drz = (tx / tl) * (pitSide === 'right' ? 1 : -1);
    const pt = [innerEdge[i][0] - drx * 0.45, innerEdge[i][1] - drz * 0.45];
    let minTrkWallDist = Infinity;
    for (const tp of trackWallPts) {
      const d = Math.hypot(pt[0] - tp[0], pt[1] - tp[1]);
      if (d < minTrkWallDist) minTrkWallDist = d;
    }
    if (roadway[i].hasInnerWall && minTrkWallDist > 1.35) {
      curIsland.push(pt);
    } else if (curIsland.length >= 2) {
      islandRuns.push(curIsland);
      curIsland = [];
    } else {
      curIsland = [];
    }
  }
  if (curIsland.length >= 2) islandRuns.push(curIsland);
  for (const ir of islandRuns) {
    pitSvgElements.push(`<path d="${pointsToSvgPath(ir)}" fill="none" stroke="#f1f5f9" stroke-width="0.65"/>`);
  }
}

// Pit Building Bays (anchored to surveyed pit roadway outer edge) & Grandstands overlay
const pitBuildingShapes = [];
if (pit?.buildPitBuilding) {
  const count = Math.max(pit.stallCount || 10, pit.garageCount || 11);
  const bDepth = pit.garageBayDepthM || 7.5;
  const bayLen = Math.min(27.6, pit.stallSpacingM * 0.96);
  for (let g = 0; g < count; g++) {
    const d = (pit.firstStallM + g * pit.stallSpacingM) % totalM;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < roadway.length; i++) {
      const df = Math.abs(roadway[i].trackDistM - d);
      const wdf = Math.min(df, totalM - df);
      if (wdf < bestDiff) {
        bestDiff = wdf;
        bestIdx = i;
      }
    }
    let cx, cz, deg;
    if (roadway.length >= 2) {
      const prev = roadway[Math.max(0, bestIdx - 1)];
      const next = roadway[Math.min(roadway.length - 1, bestIdx + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const drx = -tz * (pitSide === 'right' ? 1 : -1);
      const drz = tx * (pitSide === 'right' ? 1 : -1);
      const off = roadway[bestIdx].widthM * 0.5 + 2.0 + bDepth * 0.5;
      cx = roadway[bestIdx].x + drx * off;
      cz = roadway[bestIdx].z + drz * off;
      deg = (Math.atan2(tx, tz) * 180) / Math.PI;
    } else {
      const sp = sampleAtWrappedDist(d);
      const lat = (pit.wallOffsetM || 9) + 14.3;
      cx = sp.x + sp.drx * lat;
      cz = sp.z + sp.drz * lat;
      deg = (Math.atan2(sp.tx, sp.tz) * 180) / Math.PI;
    }
    pitBuildingShapes.push(
      `<rect x="${(-bDepth * 0.5).toFixed(2)}" y="${(-bayLen * 0.5).toFixed(2)}" width="${bDepth.toFixed(2)}" height="${bayLen.toFixed(2)}" transform="translate(${cx.toFixed(1)},${cz.toFixed(1)}) rotate(${-deg.toFixed(1)})" fill="#94a3b8" stroke="#dc2626" stroke-width="0.4"/>`
    );
  }
}

const grandstandShapes = (features?.grandstands || []).map((gs) => {
  let nearest = samples[0];
  let minD2 = Infinity;
  for (const s of samples) {
    const d2 = (s.x - gs.x) ** 2 + (s.z - gs.z) ** 2;
    if (d2 < minD2) {
      minD2 = d2;
      nearest = s;
    }
  }
  if (minD2 < 13 * 13) return '';
  let yaw = gs.yawRad || 0;
  let lengthM = gs.lengthM;
  let widthM = gs.widthM;
  const toX = nearest.x - gs.x;
  const toZ = nearest.z - gs.z;
  const frontX = -Math.cos(yaw);
  const frontZ = Math.sin(yaw);
  const sideZ_X = Math.sin(yaw);
  const sideZ_Z = Math.cos(yaw);
  if (Math.abs(sideZ_X * toX + sideZ_Z * toZ) > Math.abs(frontX * toX + frontZ * toZ) * 1.15) {
    yaw += Math.PI * 0.5;
    const tmp = lengthM;
    lengthM = widthM;
    widthM = tmp;
  }
  const deg = (yaw * 180) / Math.PI;
  return `<rect x="${(-widthM * 0.5).toFixed(1)}" y="${(-lengthM * 0.5).toFixed(1)}" width="${widthM.toFixed(1)}" height="${lengthM.toFixed(1)}" transform="translate(${gs.x.toFixed(1)},${gs.z.toFixed(1)}) rotate(${-deg.toFixed(1)})" fill="#38bdf8" opacity="0.45" stroke="#0284c7" stroke-width="0.5"/>`;
});

// Buildings
const bldgShapes = (features?.buildings || []).map((b) => {
  const deg = ((b.yawRad || 0) * 180) / Math.PI;
  return `<rect x="${(-b.widthM * 0.5).toFixed(1)}" y="${(-b.lengthM * 0.5).toFixed(1)}" width="${b.widthM.toFixed(1)}" height="${b.lengthM.toFixed(1)}" transform="translate(${b.x.toFixed(1)},${b.z.toFixed(1)}) rotate(${-deg.toFixed(1)})" fill="#64748b" opacity="0.65" stroke="#334155" stroke-width="0.5"/>`;
});

// Compute full bounding box
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (const s of samples) {
  if (s.x < minX) minX = s.x;
  if (s.x > maxX) maxX = s.x;
  if (s.z < minZ) minZ = s.z;
  if (s.z > maxZ) maxZ = s.z;
}

const layerMarkup = `
  <g>
    ${runoffPaths.join('\n    ')}
    ${bldgShapes.join('\n    ')}
    ${grandstandShapes.join('\n    ')}
    ${pitBuildingShapes.join('\n    ')}
    ${pitSvgElements.join('\n    ')}
    <path d="${trackPolyPath}" fill="#22262e" stroke="none"/>
    ${kerbRibbons.map((d) => `<path d="${d}" fill="#dc2626" opacity="0.9"/>`).join('\n    ')}
    ${whiteLineLeftRuns.map((r) => `<path d="${pointsToSvgPath(r)}" fill="none" stroke="#ffffff" stroke-width="0.35"/>`).join('\n    ')}
    ${whiteLineRightRuns.map((r) => `<path d="${pointsToSvgPath(r)}" fill="none" stroke="#ffffff" stroke-width="0.35"/>`).join('\n    ')}
    ${barrierLeftRuns.map((r) => `<path d="${pointsToSvgPath(r)}" fill="none" stroke="#eab308" stroke-width="0.55"/>`).join('\n    ')}
    ${barrierRightRuns.map((r) => `<path d="${pointsToSvgPath(r)}" fill="none" stroke="#eab308" stroke-width="0.55"/>`).join('\n    ')}
  </g>`;

function writeSvgView(filename, vbX, vbY, vbW, vbH, title, extraLegend = []) {
  const aspect = vbH / Math.max(1, vbW);
  const imgW = 1400;
  const imgH = Math.max(700, Math.round(imgW * aspect));
  const legendLines = [
    `${circuitId.toUpperCase()} — ${title}`,
    `Length: ${totalM.toFixed(1)} m  |  Min Building Clear: ${Number.isFinite(minBldgClearM) ? minBldgClearM.toFixed(1) + ' m' : 'N/A'}`,
    ...(roadway.length
      ? [
          `Surveyed Pit: ${roadway.length} pts  |  Min Pit Edge->Track Clear: ${minInnerClearM.toFixed(2)} m`,
          `Raidillon Crest Right Open Runoff: ${raidillonRunoffWidthM.toFixed(1)} m  |  Pit Wall Ends: s=${pit.wallEndM} m`,
        ]
      : []),
    ...extraLegend,
  ];
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${imgW}" height="${imgH}" viewBox="${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}" style="background:#0f172a">
  <defs>
    <style>text { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }</style>
  </defs>
  ${layerMarkup}
  <g transform="translate(${(vbX + vbW * 0.02).toFixed(1)}, ${(vbY + vbH * 0.03).toFixed(1)}) scale(${(vbW / 1200).toFixed(4)})">
    <rect x="0" y="0" width="660" height="${22 + legendLines.length * 18}" rx="6" fill="#020617" opacity="0.86" stroke="#334155"/>
    ${legendLines
      .map(
        (line, idx) =>
          `<text x="12" y="${22 + idx * 18}" font-size="13" fill="${idx === 0 ? '#facc15' : '#e2e8f0'}">${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</text>`
      )
      .join('\n    ')}
  </g>
</svg>`;
  const fullPath = path.join(outDir, filename);
  fs.writeFileSync(fullPath, svg, 'utf8');
  return fullPath;
}

fs.mkdirSync(outDir, { recursive: true });
const written = [];

const padFull = 80;
const fullW = maxX - minX + padFull * 2;
const fullH = maxZ - minZ + padFull * 2;
const fullSide = Math.max(fullW, fullH);
const fullCx = (minX + maxX) * 0.5;
const fullCz = (minZ + maxZ) * 0.5;
written.push(
  writeSvgView(
    `${circuitId}-full.svg`,
    fullCx - fullSide * 0.5,
    fullCz - fullSide * 0.5,
    fullSide,
    fullSide,
    'Full Circuit Blueprint'
  )
);

function bboxForWrappedRange(startD, endD, padM = 55) {
  const span = ((endD - startD) % totalM + totalM) % totalM;
  let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
  for (let s = 0; s <= span; s += 5) {
    const sp = sampleAtWrappedDist(startD + s);
    bx0 = Math.min(bx0, sp.x - 35);
    bx1 = Math.max(bx1, sp.x + 35);
    bz0 = Math.min(bz0, sp.z - 35);
    bz1 = Math.max(bz1, sp.z + 35);
  }
  return [bx0 - padM, bz0 - padM, bx1 - bx0 + padM * 2, bz1 - bz0 + padM * 2];
}

if (pit) {
  const [ex, ez, ew, eh] = bboxForWrappedRange(pit.entryStartM - 90, pit.entryStartM + 190, 40);
  written.push(writeSvgView(`${circuitId}-pit-entry.svg`, ex, ez, ew, eh, 'Pit Entry & Chicane Zoom'));

  const midEnd = pit.speedLimitEndM ?? Math.min(pit.wallEndM, pit.firstStallM + 400);
  const [mx, mz, mw, mh] = bboxForWrappedRange(pit.firstStallM - 30, midEnd + 170, 45);
  written.push(writeSvgView(`${circuitId}-pit-straight-hairpin.svg`, mx, mz, mw, mh, 'Pit Straight & Turn 1 Curve'));

  const [ox, oz, ow, oh] = bboxForWrappedRange(Math.min(pit.wallEndM - 320, 960), pit.exitEndM + 90, 45);
  written.push(writeSvgView(`${circuitId}-pit-exit.svg`, ox, oz, ow, oh, 'Eau Rouge, Raidillon & Pit Exit Zoom'));
}

if (circuitId === 'spa_francorchamps' || totalM > 4000) {
  const sectors =
    circuitId === 'spa_francorchamps'
      ? [
          ['sector-les-combes-bruxelles', 2300, 3460, 'Les Combes, Malmedy, Bruxelles & No-Name'],
          ['sector-pouhon-fagnes', 3700, 4860, 'Pouhon Double Left & Campus / Fagnes'],
          ['sector-stavelot-blanchimont', 4880, 6420, 'Stavelot, Paul Frere & Blanchimont'],
        ]
      : [
          ['sector-2', totalM * 0.28, totalM * 0.52, 'Sector 2 Zoom'],
          ['sector-3', totalM * 0.52, totalM * 0.78, 'Sector 3 Zoom'],
        ];
  for (const [slug, s0, s1, title] of sectors) {
    const [sx, sz, sw, sh] = bboxForWrappedRange(s0, s1, 55);
    written.push(writeSvgView(`${circuitId}-${slug}.svg`, sx, sz, sw, sh, title));
  }
}

// Rasterize PNGs on macOS using qlmanage if present
try {
  execFileSync('qlmanage', ['-t', '-s', '2400', '-o', outDir, ...written], { stdio: 'ignore' });
} catch {
  // Optional on non-macOS CI
}

console.log(`Generated ${written.length} aerial blueprints for ${circuitId} in ${path.relative(rootDir, outDir)}`);
console.log(`  Min Pit->Track Clearance: ${Number.isFinite(minInnerClearM) ? minInnerClearM.toFixed(3) + ' m' : 'N/A'}`);
console.log(`  Raidillon Open Right Runoff Width: ${raidillonRunoffWidthM.toFixed(1)} m`);
console.log(`  Min Building Clearance: ${Number.isFinite(minBldgClearM) ? minBldgClearM.toFixed(1) + ' m' : 'N/A'}`);
