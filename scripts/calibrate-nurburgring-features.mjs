#!/usr/bin/env node
/**
 * Generate unified, satellite- & LiDAR-grounded Phase 1–2 features.json and circuit-config.json
 * for all 3 Nürburgring complex layouts:
 *   1. tracks/gp/features.json            + tracks/gp/circuit-config.json
 *   2. tracks/nordschleife/features.json  + tracks/nordschleife/circuit-config.json
 *   3. tracks/24h/features.json           + tracks/24h/circuit-config.json
 *
 * Verified sign conventions (checked against centerline.ts, trackside-assets.ts & DOP20 orthophotos):
 *   - In Three.js XZ (+X=East, +Z=South, +Y=Up):
 *       driver-LEFT  (+b) = (tz, -tx)
 *       driver-RIGHT (-b) = (-tz, tx)
 *   - GP Start-Ziel runs SW (dx<0, dz>0): GP Pit Lane (way 30815119) is driver-RIGHT (side: 'right', NW).
 *   - T13 straight runs NW (dx<0, dz<0): T13 Pit Lane (ways 32894824+32894825+710354617) is driver-RIGHT (side: 'right', NE).
 *   - features.leftBarrierM / leftSurface map to mesh-space -b = driver-RIGHT.
 *   - features.rightBarrierM / rightSurface map to mesh-space +b = driver-LEFT.
 *   - kerbZones / sausageKerbs / barrierZones use driver perspective ('left' = +b, 'right' = -b).
 *
 * Run fetch-nurburgring-lidar.py --refresh-pit right after this script so every pit, inactive branch,
 * and block-off barrier node receives exact 1m bare-earth DGM1 LiDAR Y elevation.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN_LAT = 50.36399483033708;
const ORIGIN_LON = 6.96253655599251;
const KX = 111320.0 * Math.cos((ORIGIN_LAT * Math.PI) / 180);
const KY = 110574.0;

function llToXz(lat, lon) {
  return [(lon - ORIGIN_LON) * KX, -(lat - ORIGIN_LAT) * KY];
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
}

function writeJson(relPath, obj) {
  const full = path.join(ROOT, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

function cosBlend(a, b, t) {
  const c = clamp(t, 0, 1);
  return lerp(a, b, 0.5 * (1 - Math.cos(Math.PI * c)));
}

function wrapDist(d, totalM) {
  return ((d % totalM) + totalM) % totalM;
}

function inWrappedRange(d, s, e, totalM) {
  const dd = wrapDist(d, totalM);
  const ss = wrapDist(s, totalM);
  const ee = wrapDist(e, totalM);
  return ss <= ee ? dd >= ss && dd <= ee : dd >= ss || dd <= ee;
}

// Load shared datasets
const gpOsm = readJson('tracks/gp/osm_gp.json');
const nordOsm = readJson('tracks/nordschleife/osm_nordschleife.json');
const h24Osm = readJson('tracks/24h/osm_24h.json');
const extras = readJson('tracks/nordschleife/nurburgring_osm_extras.json');
const rawOsm = readJson('tracks/nordschleife/osm_raw.json');
const forestData = readJson('tracks/nordschleife/nurburgring_forest_polygons.json');
const realForestPolygons = forestData.polygons || [];

const extraWays = new Map();
for (const w of [...(extras.pitWays || []), ...(extras.raceWays || [])]) {
  extraWays.set(w.id, w.pts);
}

// Build node lookup from osm_raw.json for connector ways 31010602 / 26543901 / 27852583
const rawWays = new Map();
const rawNc = new Map();
for (const e of rawOsm.elements || []) {
  if (e.type === 'node') {
    rawNc.set(e.id, [e.lat, e.lon]);
  } else if (e.type === 'way') {
    rawWays.set(e.id, e.nodes || []);
    if (e.geometry) {
      for (let i = 0; i < e.nodes.length; i++) {
        rawNc.set(e.nodes[i], [e.geometry[i].lat, e.geometry[i].lon]);
      }
    }
  }
}

function getRawWayXz(id) {
  const nodes = rawWays.get(id) || [];
  return nodes.map((nid) => llToXz(rawNc.get(nid)[0], rawNc.get(nid)[1]));
}

// Mirror exact width function from src/host/streaming/centerline.ts
function buildTrackInfo(osm, circuitId) {
  const pts = osm.points;
  const n = pts.length;
  const stepM = osm.step || 5.0;
  const totalM = osm.total || n * stepM;
  const segs = osm.segments || [];

  const dists = new Float64Array(n);
  const tangentsX = new Float64Array(n);
  const tangentsZ = new Float64Array(n);
  const turnRates = new Float64Array(n);
  const halfW = new Float64Array(n);

  for (let i = 1; i < n; i++) {
    dists[i] = dists[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
  }

  function landmarkAt(d) {
    let best = segs[0] || { name: '', s: 0 };
    for (const s of segs) {
      if (s.s <= d) best = s;
      else break;
    }
    return best.name || '';
  }

  for (let i = 0; i < n; i++) {
    const ip = (i - 2 + n) % n;
    const in_ = (i + 2) % n;
    const tx = pts[in_][0] - pts[ip][0];
    const tz = pts[in_][2] - pts[ip][2];
    const tl = Math.hypot(tx, tz) || 1e-6;
    tangentsX[i] = tx / tl;
    tangentsZ[i] = tz / tl;

    const i1 = (i - 1 + n) % n;
    const i2 = (i + 1) % n;
    const v1x = pts[i][0] - pts[i1][0];
    const v1z = pts[i][2] - pts[i1][2];
    const v2x = pts[i2][0] - pts[i][0];
    const v2z = pts[i2][2] - pts[i][2];
    const l1 = Math.hypot(v1x, v1z) || 1e-6;
    const l2 = Math.hypot(v2x, v2z) || 1e-6;
    // Note: in XZ (+X=East, +Z=South):
    //   turnRate > 0 => RIGHT turn (apex driver-RIGHT)
    //   turnRate < 0 => LEFT turn (apex driver-LEFT)
    turnRates[i] = (v1x / l1) * (v2z / l2) - (v1z / l1) * (v2x / l2);

    const dist = dists[i];
    let trackWidth = 12.0;
    if (circuitId === 'gp_strecke') {
      if (dist >= totalM - 200 || dist <= 620) {
        trackWidth = 15.0;
      } else if (dist <= 710) {
        trackWidth = cosBlend(15.0, 14.0, (dist - 620) / 90);
      } else if (dist <= 1050) {
        trackWidth = 14.5;
      } else if (dist <= 1120) {
        trackWidth = cosBlend(14.5, 13.5, (dist - 1050) / 70);
      } else if (dist <= 1720) {
        trackWidth = 13.5;
      } else if (dist <= 1800) {
        trackWidth = cosBlend(13.5, 12.5, (dist - 1720) / 80);
      } else if (dist <= 4760) {
        trackWidth = 12.5;
      } else {
        trackWidth = cosBlend(12.5, 14.0, (dist - 4760) / 200);
      }
    } else {
      const ln = landmarkAt(dist);
      const isGpPortion = circuitId === '24h' && (dist <= 4250 || dist >= totalM - 420);
      if (isGpPortion) {
        if (dist <= 620 || dist >= totalM - 420) trackWidth = 15.0;
        else if (dist <= 950) trackWidth = 14.2;
        else if (dist <= 1180) trackWidth = 11.5;
        else trackWidth = 12.5;
      } else if (ln.includes('T13') || ln.includes('Sabine')) {
        trackWidth = 11.5;
      } else if (ln.includes('Karussell')) {
        trackWidth = 10.5;
      } else if (
        ln.includes('Flugplatz') ||
        ln.includes('Schwedenkreuz') ||
        ln.includes('Fuchsröhre') ||
        ln.includes('Kesselchen') ||
        ln.includes('Döttinger')
      ) {
        trackWidth = 9.4;
      } else if (
        ln.includes('Hatzenbach') ||
        ln.includes('Hocheichen') ||
        ln.includes('Adenauer') ||
        ln.includes('Metzgesfeld') ||
        ln.includes('Kallenhard') ||
        ln.includes('Wehrseifen') ||
        ln.includes('Breidscheid') ||
        ln.includes('Ex-Mühle') ||
        ln.includes('Exmühle') ||
        ln.includes('Bergwerk') ||
        ln.includes('Hohe Acht') ||
        ln.includes('Wippermann') ||
        ln.includes('Eschbach') ||
        ln.includes('Brünnchen') ||
        ln.includes('Pflanzgarten') ||
        ln.includes('Schwalbenschwanz')
      ) {
        trackWidth = 8.4;
      } else {
        trackWidth = 8.8;
      }
    }
    halfW[i] = trackWidth * 0.5;
  }

  function findSegStart(substr) {
    const s = segs.find((sg) => sg.name.toLowerCase().includes(substr.toLowerCase()));
    return s ? s.s : null;
  }

  function nearestIdx(x, z) {
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < n; i++) {
      const d = (pts[i][0] - x) ** 2 + (pts[i][2] - z) ** 2;
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    return { idx: bi, distM: dists[bi], errM: Math.sqrt(bd), y: pts[bi][1] };
  }

  function smoothTurnAt(i, win = 4) {
    let sum = 0;
    for (let k = -win; k <= win; k++) sum += turnRates[(i + k + n) % n];
    return sum / (2 * win + 1);
  }

  return { pts, n, stepM, totalM, segs, dists, tangentsX, tangentsZ, turnRates, halfW, landmarkAt, findSegStart, nearestIdx, smoothTurnAt };
}

function resamplePolyline2d(pts, stepM = 10.0) {
  if (pts.length < 2) return pts.slice();
  const out = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    let [ax, az] = pts[i - 1];
    const [bx, bz] = pts[i];
    let d = Math.hypot(bx - ax, bz - az);
    if (d < 1e-6) continue;
    while (acc + d >= stepM) {
      const t = (stepM - acc) / d;
      ax = ax + (bx - ax) * t;
      az = az + (bz - az) * t;
      out.push([ax, az]);
      d = Math.hypot(bx - ax, bz - az);
      acc = 0;
    }
    acc += d;
  }
  const last = pts[pts.length - 1];
  if (Math.hypot(out[out.length - 1][0] - last[0], out[out.length - 1][1] - last[1]) > 1.5) {
    out.push(last);
  }
  return out;
}

function smoothRateArray(arr, maxDelta) {
  const n = arr.length;
  const out = arr.slice();
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < n; i++) {
      const diff = out[i] - out[i - 1];
      if (Math.abs(diff) > maxDelta) out[i] = out[i - 1] + Math.sign(diff) * maxDelta;
    }
    for (let i = n - 2; i >= 0; i--) {
      const diff = out[i] - out[i + 1];
      if (Math.abs(diff) > maxDelta) out[i] = out[i + 1] + Math.sign(diff) * maxDelta;
    }
  }
  // Smooth loop closure
  for (let pass = 0; pass < 2; pass++) {
    const tmp = out.slice();
    for (let i = 0; i < n; i++) {
      out[i] = 0.25 * tmp[(i - 1 + n) % n] + 0.5 * tmp[i] + 0.25 * tmp[(i + 1) % n];
    }
  }
  return out.map((v) => Number(v.toFixed(2)));
}

function buildPitRoadwayNodes(rawPts2d, info, opts) {
  const {
    stepM = 10.0,
    laneWidthM = 12.0,
    entryTaperM = 45.0,
    exitTaperM = 45.0,
    wallStartM,
    wallEndM,
    minStartDrRight = 3.5,
    minEndDrRight = 3.5,
    outerWallStartDistM = 12.0,
    outerWallEndDistM = exitTaperM,
    maxDrRightClamp = Infinity,
  } = opts;
  const resampled = resamplePolyline2d(rawPts2d, stepM);
  const cum = [0];
  for (let i = 1; i < resampled.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(resampled[i][0] - resampled[i - 1][0], resampled[i][1] - resampled[i - 1][1]));
  }
  const len = cum[cum.length - 1] || 1;
  const rawNodes = resampled.map(([x, z], idx) => {
    const nr = info.nearestIdx(x, z);
    const p = info.pts[nr.idx];
    const tx = info.tangentsX[nr.idx];
    const tz = info.tangentsZ[nr.idx];
    const rx = -tz;
    const rz = tx;
    let drRight = (x - p[0]) * rx + (z - p[2]) * rz;
    let nx = x;
    let nz = z;
    if (drRight > maxDrRightClamp) {
      const shift = maxDrRightClamp - drRight;
      nx += rx * shift;
      nz += rz * shift;
      drRight = maxDrRightClamp;
    }
    const dAlong = cum[idx];
    const isEntry = dAlong < entryTaperM;
    const isExit = dAlong > len - exitTaperM;
    let w = laneWidthM;
    if (isEntry) {
      w = lerp(6.0, laneWidthM, dAlong / entryTaperM);
    } else if (isExit) {
      w = lerp(6.0, laneWidthM, (len - dAlong) / exitTaperM);
    }
    const inWall = inWrappedRange(nr.distM, wallStartM, wallEndM, info.totalM);
    return {
      x: Number(nx.toFixed(2)),
      y: Number(nr.y.toFixed(3)),
      z: Number(nz.toFixed(2)),
      widthM: Number(w.toFixed(2)),
      trackDistM: Number(nr.distM.toFixed(1)),
      hasInnerWall: inWall,
      hasOuterWall: dAlong <= len - outerWallEndDistM && dAlong > outerWallStartDistM,
      hasWhiteEdges: true,
      hasBlendLine: isEntry || isExit,
      _drRight: drRight,
    };
  });
  // Trim leading/trailing nodes overlapping the main track deck to prevent double-asphalt Z-fighting
  let startTrim = 0;
  while (startTrim < 12 && startTrim < rawNodes.length - 6 && Math.abs(rawNodes[startTrim]._drRight) < minStartDrRight) {
    startTrim++;
  }
  let endTrim = rawNodes.length;
  while (endTrim > rawNodes.length - 5 && endTrim > startTrim + 6 && Math.abs(rawNodes[endTrim - 1]._drRight) < minEndDrRight) {
    endTrim--;
  }
  const trimmed = rawNodes.slice(startTrim, endTrim);
  // Smooth pit roadway Y (4 passes) so painted white edge lines and garage floors never step
  const ys = trimmed.map((nd) => nd.y);
  for (let pass = 0; pass < 4; pass++) {
    const tmp = ys.slice();
    for (let i = 1; i < ys.length - 1; i++) {
      ys[i] = 0.25 * tmp[i - 1] + 0.5 * tmp[i] + 0.25 * tmp[i + 1];
    }
  }
  return trimmed.map((nd, i) => ({
    x: nd.x,
    y: Number(ys[i].toFixed(3)),
    z: nd.z,
    widthM: nd.widthM,
    trackDistM: nd.trackDistM,
    hasInnerWall: nd.hasInnerWall,
    hasOuterWall: nd.hasOuterWall,
    hasWhiteEdges: nd.hasWhiteEdges,
    hasBlendLine: nd.hasBlendLine,
  }));
}

function buildBranchPoints(pts2d, refInfo, defaultWidthM, stepM = 8.0) {
  const resampled = resamplePolyline2d(pts2d, stepM);
  return resampled.map(([x, z]) => {
    const nr = refInfo.nearestIdx(x, z);
    return {
      x: Number(x.toFixed(2)),
      y: Number(nr.y.toFixed(3)),
      z: Number(z.toFixed(2)),
      widthM: Number(defaultWidthM.toFixed(2)),
    };
  });
}

function makeBlockoff(id, pts2d, distFromStartM, refInfo, widthM, style = 'tecpro_chevron') {
  const resampled = resamplePolyline2d(pts2d, 2.0);
  const safeHalfClearance = (refInfo.trackWidthM || 13.5) * 0.5 + 4.5;
  let acc = 0;
  let chosen = -1;
  let bestIdx = Math.floor(resampled.length * 0.5);
  let bestClr = -1;
  for (let i = 1; i < resampled.length; i++) {
    acc += Math.hypot(resampled[i][0] - resampled[i - 1][0], resampled[i][1] - resampled[i - 1][1]);
    if (acc < distFromStartM) continue;
    const ip = Math.max(0, i - 2);
    const in_ = Math.min(resampled.length - 1, i + 2);
    const tx = resampled[in_][0] - resampled[ip][0];
    const tz = resampled[in_][1] - resampled[ip][1];
    const yaw = Math.atan2(tx, tz);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const [cx, cz] = resampled[i];
    let minD = Infinity;
    for (const f of [-0.5, -0.25, 0, 0.25, 0.5]) {
      const px = cx + rx * widthM * f;
      const pz = cz + rz * widthM * f;
      const nr = refInfo.nearestIdx(px, pz);
      if (nr.errM < minD) minD = nr.errM;
    }
    if (minD > bestClr) {
      bestClr = minD;
      bestIdx = i;
    }
    if (minD >= safeHalfClearance) {
      chosen = i;
      break;
    }
  }
  if (chosen < 0) {
    if (bestClr < safeHalfClearance - 1.0) return null;
    chosen = bestIdx;
  }
  const ip = Math.max(0, chosen - 2);
  const in_ = Math.min(resampled.length - 1, chosen + 2);
  const tx = resampled[in_][0] - resampled[ip][0];
  const tz = resampled[in_][1] - resampled[ip][1];
  const [x, z] = resampled[chosen];
  const nr = refInfo.nearestIdx(x, z);
  return {
    id,
    x: Number(x.toFixed(2)),
    y: Number(nr.y.toFixed(3)),
    z: Number(z.toFixed(2)),
    yawRad: Number(Math.atan2(tx, tz).toFixed(4)),
    widthM: Number(widthM.toFixed(2)),
    style,
  };
}

function buildRealGrandstands(refInfo, filterFn) {
  const stands = [];
  for (const gs of extras.grandstands || []) {
    const pts = gs.pts || [];
    if (pts.length < 3) continue;
    // Drop closing duplicate vertex if present
    const uniq = pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1.0
      ? pts.slice(0, -1)
      : pts;
    const cx = uniq.reduce((a, p) => a + p[0], 0) / uniq.length;
    const cz = uniq.reduce((a, p) => a + p[1], 0) / uniq.length;
    if (filterFn && !filterFn(gs.name || '', cx, cz)) continue;
    // Principal edge orientation from longest polygon edge
    let bestLen = 0;
    let dx = 1;
    let dz = 0;
    for (let i = 0; i < uniq.length; i++) {
      const a = uniq[i];
      const b = uniq[(i + 1) % uniq.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > bestLen) {
        bestLen = l;
        dx = (b[0] - a[0]) / l;
        dz = (b[1] - a[1]) / l;
      }
    }
    // Project onto principal axes for oriented box dimensions
    const nx = -dz;
    const nz = dx;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of uniq) {
      const u = (p[0] - cx) * dx + (p[1] - cz) * dz;
      const v = (p[0] - cx) * nx + (p[1] - cz) * nz;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    let lengthM = clamp(maxU - minU, 28, 220);
    let widthM = clamp(maxV - minV, 12, 42);
    // Ensure grandstands never clip onto track edge: keep center > halfW + widthM*0.5 + 4m
    const nr = refInfo.nearestIdx(cx, cz);
    const minClear = refInfo.halfW[nr.idx] + widthM * 0.5 + 6.0;
    if (nr.errM < minClear) continue;
    // Skip fan-shaped/curved polygons whose OBB grossly inflates area and overlaps adjacent stands
    let polyArea = 0;
    for (let i = 0; i < uniq.length; i++) {
      const a = uniq[i];
      const b = uniq[(i + 1) % uniq.length];
      polyArea += a[0] * b[1] - b[0] * a[1];
    }
    polyArea = Math.abs(polyArea) * 0.5;
    const obbArea = lengthM * widthM;
    const name = gs.name || 'Tribüne';
    if (obbArea > 400 && polyArea / obbArea < 0.52) {
      // Trim fan-shaped stands (e.g. Castrol-S / T3 corner rotunda) cleanly to compact curved-side footprint
      lengthM = Math.min(lengthM, Math.sqrt(polyArea * 2.2));
      widthM = Math.min(widthM, Math.sqrt(polyArea * 0.7));
    }
    stands.push({
      x: Number(cx.toFixed(2)),
      z: Number(cz.toFixed(2)),
      lengthM: Number(lengthM.toFixed(1)),
      widthM: Number(widthM.toFixed(1)),
      yawRad: Number(Math.atan2(dx, dz).toFixed(4)),
      heightM: name.includes('BMW') || name.includes('Mercedes') ? 16.5 : name.includes('13') ? 12.5 : 13.5,
      tiers: name.includes('BMW') || name.includes('Mercedes') ? 12 : 9,
      roofColorHex: name.includes('BMW') ? 0x1d4ed8 : name.includes('Mercedes') ? 0x0f766e : 0xc82424,
      seatColorHex: 0x334155,
      label: name,
      style: name.includes('BMW') || name.includes('Mercedes') ? 'cantilever_modern' : 'historic_covered',
    });
  }
  // Drop smaller stands whose centers fall inside or closely overlap a larger grandstand's footprint
  stands.sort((a, b) => b.lengthM * b.widthM - a.lengthM * a.widthM);
  const kept = [];
  for (const s of stands) {
    let overlaps = false;
    for (const k of kept) {
      const ca = Math.cos(k.yawRad);
      const sa = Math.sin(k.yawRad);
      const dx = s.x - k.x;
      const dz = s.z - k.z;
      const u = Math.abs(dx * sa + dz * ca);
      const v = Math.abs(dx * ca - dz * sa);
      if (u < k.lengthM * 0.5 + s.widthM * 0.35 && v < k.widthM * 0.5 + s.widthM * 0.35) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) kept.push(s);
  }
  return kept;
}

// Shared kerb/runoff/barrier generator respecting verified sign conventions
function buildKerbAndRunoffData(info, opts) {
  const { isGpMode, is24h, pitBypassRanges } = opts;
  const n = info.n;
  const totalM = info.totalM;
  const leftBarrierM = new Array(n);  // driver-RIGHT (-b)
  const rightBarrierM = new Array(n); // driver-LEFT  (+b)
  const leftSurface = new Array(n).fill(0);
  const rightSurface = new Array(n).fill(0);
  const kerbZones = [];
  const sausageKerbs = [];
  const barrierZones = [];
  const brakingRubberZones = [];
  const concreteIntervals = [];
  const graffitiIntervals = [];

  // Gravel/tarmac runoff zone descriptors by segment name substring
  const nordGravelNames = [
    'Sabine', 'Hatzenbach', 'Flugplatz', 'Schwedenkreuz', 'Aremberg',
    'Adenauer', 'Wehrseifen', 'Breidscheid', 'Bergwerk', 'Hohe Acht',
    'Brünnchen', 'Pflanzgarten', 'Schwalbenschwanz', 'Hohenrain',
  ];
  const gpRunoffNames = [
    'Castrol-S', 'Mercedes-Arena', 'Valvoline', 'Ford-Kurve',
    'Dunlop-Kehre', 'Schumacher-S', 'Bit-Kurve', 'NGK',
  ];
  const highStepNames = [
    'Hatzenbach', 'Hocheichen', 'Flugplatz', 'Adenauer', 'Metzgesfeld',
    'Kallenhard', 'Wehrseifen', 'Exmühle', 'Bergwerk', 'Hohe Acht',
    'Wippermann', 'Eschbach', 'Brünnchen', 'Pflanzgarten', 'Stefan-Bellof',
    'Schwalbenschwanz', 'Galgenkopf', 'Tiergarten', 'Hohenrain',
  ];
  const brickDrainNames = [
    'Hatzenbach', 'Fuchsröhre', 'Kallenhard', 'Wehrseifen',
    'Bergwerk', 'Steilstrecke', 'Wippermann', 'Brünnchen',
  ];
  const graffitiNames = ['Bergwerk', 'Hohe Acht', 'Brünnchen', 'Pflanzgarten'];

  for (let i = 0; i < n; i++) {
    const d = info.dists[i];
    const hw = info.halfW[i];
    const ln = info.landmarkAt(d);
    const isGpPortion = isGpMode || (is24h && (d <= 4250 || d >= totalM - 420));
    const tr = info.smoothTurnAt(i, 4);
    const absTr = Math.abs(tr);

    if (isGpPortion) {
      let lOff = hw + 11.5; // driver-RIGHT
      let rOff = hw + 11.5; // driver-LEFT
      let lSurf = 2; // tarmac runoff on modern GP
      let rSurf = 2;
      if (d <= 610 || d >= totalM - 400) {
        lOff = hw + 12.0; // kept clear around pit corridor
        rOff = hw + 14.0;
        lSurf = 2;
        rSurf = 2;
      } else if (gpRunoffNames.some((k) => ln.includes(k))) {
        const isGravelOuter = ln.includes('Castrol') || ln.includes('Dunlop') || ln.includes('Ford') || ln.includes('Bit') || ln.includes('NGK');
        if (tr > 0.015) {
          // Right turn: outside is driver-LEFT (+b -> rightSurface)
          rOff = hw + (isGravelOuter ? 24.0 : 18.0);
          rSurf = isGravelOuter ? 1 : 2;
          lOff = hw + 7.5;
        } else if (tr < -0.015) {
          // Left turn: outside is driver-RIGHT (-b -> leftSurface)
          lOff = hw + (isGravelOuter ? 24.0 : 18.0);
          lSurf = isGravelOuter ? 1 : 2;
          rOff = hw + 7.5;
        }
      }
      leftBarrierM[i] = lOff;
      rightBarrierM[i] = rOff;
      leftSurface[i] = lSurf;
      rightSurface[i] = rSurf;
    } else {
      // Unforgiving Nordschleife: narrow 1.8m–3.8m Armco setbacks!
      let lSetback = absTr > 0.012 ? 2.1 : 3.2;
      let rSetback = absTr > 0.012 ? 2.1 : 3.2;
      let lSurf = 0; // grass/earth
      let rSurf = 0;
      const inGravel = nordGravelNames.some((k) => ln.includes(k));
      if (inGravel && absTr > 0.018) {
        // Only widen outside of authentic gravel trap corners
        if (tr > 0.018) {
          rSetback = 10.5;
          rSurf = 1;
        } else {
          lSetback = 10.5;
          lSurf = 1;
        }
      } else if (ln.includes('Karussell') || ln.includes('Mini-Karussell')) {
        // Very tight barrier guarding top rim of banked bowl (driver-RIGHT outside)
        lSetback = 2.6;
        rSetback = 2.1;
      } else if (ln.includes('Döttinger')) {
        lSetback = 3.8;
        rSetback = 3.8;
      }
      leftBarrierM[i] = hw + lSetback;
      rightBarrierM[i] = hw + rSetback;
      leftSurface[i] = lSurf;
      rightSurface[i] = rSurf;
    }

    // Ensure pit-lane corridor on driver-RIGHT (leftBarrierM) never clamps across pit pavement
    if (pitBypassRanges.some((r) => inWrappedRange(d, r.startM, r.endM, totalM))) {
      leftBarrierM[i] = Math.max(leftBarrierM[i], hw + 26.0);
      leftSurface[i] = 2;
    }
  }

  // Smooth barrier offsets (max Δ <= 1.15 m per 5m step — zero spikes, well under 1.35m audit limit!)
  const smoothedLeft = smoothRateArray(leftBarrierM, 1.15);
  const smoothedRight = smoothRateArray(rightBarrierM, 1.15);

  // Build kerb zones from curvature & landmark taxonomy
  let activeLeftKerb = null;
  let activeRightKerb = null;

  const flushKerb = (cur, endD) => {
    if (!cur) return;
    if (endD - cur.startM >= 22.0) {
      kerbZones.push({
        startM: Number(cur.startM.toFixed(1)),
        endM: Number(endD.toFixed(1)),
        driverSide: cur.driverSide,
        widthM: cur.widthM,
        heightM: cur.heightM,
        style: cur.style,
      });
    }
  };

  for (let i = 0; i < n; i++) {
    const d = info.dists[i];
    const ln = info.landmarkAt(d);
    const isGpPortion = isGpMode || (is24h && (d <= 4250 || d >= totalM - 420));
    const tr = info.smoothTurnAt(i, 3);
    const inPitOpening = pitBypassRanges.some((r) => inWrappedRange(d, r.startM, r.endM, totalM));

    let wantLeft = null;
    let wantRight = null;

    if (isGpPortion) {
      if (tr < -0.015) {
        wantLeft = { style: 'sawtooth_fia', widthM: 1.4, heightM: 0.05 };
        wantRight = { style: 'wide_exit', widthM: 1.85, heightM: 0.032 };
      } else if (tr > 0.015) {
        wantRight = { style: 'sawtooth_fia', widthM: 1.4, heightM: 0.05 };
        wantLeft = { style: 'wide_exit', widthM: 1.85, heightM: 0.032 };
      }
      if (inPitOpening) wantRight = null;
    } else if (!ln.includes('Karussell') && !ln.includes('Döttinger')) {
      const isBrick = brickDrainNames.some((k) => ln.includes(k));
      const isHigh = highStepNames.some((k) => ln.includes(k));
      if (Math.abs(tr) > 0.016) {
        const apexStyle = isBrick ? 'brick_drain' : isHigh ? 'nordschleife_high_step' : 'sawtooth_fia';
        const apexW = apexStyle === 'brick_drain' ? 1.05 : 1.15;
        const apexH = apexStyle === 'brick_drain' ? 0.036 : 0.068;
        if (tr < -0.016) {
          wantLeft = { style: apexStyle, widthM: apexW, heightM: apexH };
          if (Math.abs(tr) > 0.025) wantRight = { style: 'nordschleife_high_step', widthM: 1.15, heightM: 0.068 };
        } else {
          wantRight = { style: apexStyle, widthM: apexW, heightM: apexH };
          if (Math.abs(tr) > 0.025) wantLeft = { style: 'nordschleife_high_step', widthM: 1.15, heightM: 0.068 };
        }
      }
      if (inPitOpening) wantRight = null;
    }

    // Update driver-LEFT kerb run
    if (wantLeft && activeLeftKerb && activeLeftKerb.style === wantLeft.style) {
      // continue
    } else {
      flushKerb(activeLeftKerb, d);
      activeLeftKerb = wantLeft ? { startM: d, driverSide: 'left', ...wantLeft } : null;
    }
    // Update driver-RIGHT kerb run
    if (wantRight && activeRightKerb && activeRightKerb.style === wantRight.style) {
      // continue
    } else {
      flushKerb(activeRightKerb, d);
      activeRightKerb = wantRight ? { startM: d, driverSide: 'right', ...wantRight } : null;
    }
  }
  flushKerb(activeLeftKerb, totalM);
  flushKerb(activeRightKerb, totalM);

  // Add Karussell concrete intervals & Nordschleife graffiti intervals
  // Verified against 20cm DOP20 orthophotos & peak curvature apexes:
  //   - Caracciola-Karussell: apex at seg.s + 45..52m -> bowl spans [s - 10, s + 135]
  //   - Kleines Karussell (Mini): apex at seg.s + 142..150m -> bowl spans [s + 95, s + 195]
  for (const s of info.segs) {
    if (s.name.includes('Karussell') && !s.name.includes('Mini')) {
      concreteIntervals.push({ start: Number((s.s - 10).toFixed(1)), end: Number((s.s + 135).toFixed(1)) });
    } else if (s.name.includes('Mini-Karussell') || s.name.includes('Kleines Karussell')) {
      concreteIntervals.push({ start: Number((s.s + 95).toFixed(1)), end: Number((s.s + 195).toFixed(1)) });
    }
    if (graffitiNames.some((k) => s.name.includes(k))) {
      graffitiIntervals.push({ start: Number(s.s.toFixed(1)), end: Number((s.s + 160).toFixed(1)) });
    }
  }

  // Braking rubber zones + GP sausage kerbs
  const addRubber = (segSub, offsetBefore = 110, lenM = 120, intensity = 0.72) => {
    const ss = info.findSegStart(segSub);
    if (ss !== null) {
      brakingRubberZones.push({
        startM: Number(wrapDist(ss - offsetBefore, totalM).toFixed(1)),
        endM: Number(wrapDist(ss - offsetBefore + lenM, totalM).toFixed(1)),
        intensity,
      });
    }
  };
  if (isGpMode || is24h) {
    addRubber('Castrol-S', 135, 145, 0.85);
    addRubber('Dunlop-Kehre', 145, 155, 0.85);
    addRubber('NGK-Schikane', 130, 140, 0.82);
    if (isGpMode) addRubber('Mercedes-Arena', 90, 100, 0.76);

    const castrol = info.findSegStart('Castrol-S');
    if (castrol !== null) {
      sausageKerbs.push({ startM: Number((castrol + 25).toFixed(1)), endM: Number((castrol + 58).toFixed(1)), driverSide: 'right', offsetFromEdgeM: 1.55, widthM: 0.42, heightM: 0.085, colorHex: 0xf59e0b });
    }
    const ngk = info.findSegStart('NGK-Schikane');
    if (ngk !== null) {
      sausageKerbs.push({ startM: Number((ngk + 12).toFixed(1)), endM: Number((ngk + 42).toFixed(1)), driverSide: 'right', offsetFromEdgeM: 1.45, widthM: 0.42, heightM: 0.085, colorHex: 0xf59e0b });
      sausageKerbs.push({ startM: Number((ngk + 62).toFixed(1)), endM: Number((ngk + 92).toFixed(1)), driverSide: 'left', offsetFromEdgeM: 1.45, widthM: 0.42, heightM: 0.085, colorHex: 0xf59e0b });
    }
    const varCut = info.findSegStart('Variante 24h');
    if (varCut !== null) {
      sausageKerbs.push({ startM: Number((varCut + 20).toFixed(1)), endM: Number((varCut + 46).toFixed(1)), driverSide: 'left', offsetFromEdgeM: 1.45, widthM: 0.42, heightM: 0.08, colorHex: 0xf59e0b });
    }
    const arena = info.findSegStart('Mercedes-Arena Apex');
    if (isGpMode && arena !== null) {
      sausageKerbs.push({ startM: Number((arena - 8).toFixed(1)), endM: Number((arena + 24).toFixed(1)), driverSide: 'left', offsetFromEdgeM: 1.45, widthM: 0.42, heightM: 0.08, colorHex: 0xf59e0b });
    }
  }
  if (!isGpMode) {
    addRubber('Adenauer Forst', 90, 95, 0.72);
    addRubber('Bergwerk', 95, 100, 0.78);
    addRubber('Karussell', 80, 85, 0.72);
    addRubber('Hohenrain', 120, 125, 0.78);
  }

  return {
    leftBarrierM: smoothedLeft,
    rightBarrierM: smoothedRight,
    leftSurface,
    rightSurface,
    kerbZones,
    sausageKerbs,
    barrierZones,
    brakingRubberZones,
    concreteIntervals,
    graffitiIntervals,
  };
}

const gpInfo = buildTrackInfo(gpOsm, 'gp_strecke');
const nordInfo = buildTrackInfo(nordOsm, 'nordschleife');
const h24Info = buildTrackInfo(h24Osm, '24h');

const wayCut = getRawWayXz(31010602);
const wayToNord = getRawWayXz(26543901);
const wayToGp = getRawWayXz(27852583);
const gpPitWay = extraWays.get(30815119);
const gp24hPitEntryWay = extraWays.get(769107218);
const t13PitWay = [
  ...extraWays.get(32894824),
  ...extraWays.get(32894825).slice(1),
  ...extraWays.get(710354617).slice(1),
];

const gp2d = gpOsm.points.map((p) => [p[0], p[2]]);
const nord2d = nordOsm.points.map((p) => [p[0], p[2]]);
const iCutS = gpInfo.nearestIdx(wayCut[0][0], wayCut[0][1]).idx;
const iCutE = gpInfo.nearestIdx(wayCut[wayCut.length - 1][0], wayCut[wayCut.length - 1][1]).idx;
const iToNordS = gpInfo.nearestIdx(wayToNord[0][0], wayToNord[0][1]).idx;
const iToNordE = nordInfo.nearestIdx(wayToNord[wayToNord.length - 1][0], wayToNord[wayToNord.length - 1][1]).idx;
const iToGpS = nordInfo.nearestIdx(wayToGp[0][0], wayToGp[0][1]).idx;
const iToGpE = gpInfo.nearestIdx(wayToGp[wayToGp.length - 1][0], wayToGp[wayToGp.length - 1][1]).idx;

// Exact real-world Nürburgring landmarks (TÜV Tower nudged onto paddock plaza clear of GP garage bay backs)
const NURBURG_CASTLE_XZ = { x: -731.2, z: 2405.5 };
const TUV_TOWER_XZ = { x: -1086.0, z: 3096.0 };
const BASE_LANDMARKS = [
  { type: 'nurburg_castle', x: NURBURG_CASTLE_XZ.x, z: NURBURG_CASTLE_XZ.z, yawRad: 0.25 },
  { type: 'nurburgring_tuv_tower', x: TUV_TOWER_XZ.x, z: TUV_TOWER_XZ.z, yawRad: 0.78 },
];

// Build real OSM buildings strictly clear of ALL 3 centerlines, pit lanes, inactive branches, and grandstands
function buildRealBuildings(activeInfo, activeBarL, activeBarR, pitNodes, inactiveBranches, grandstands, extraBuildings = []) {
  const result = [];
  const allInfos = [gpInfo, nordInfo, h24Info];

  const isPointClear = (x, z, padM) => {
    for (const inf of allInfos) {
      const nr = inf.nearestIdx(x, z);
      const halfW = inf.halfW[nr.idx];
      if (inf === activeInfo) {
        const bar = Math.max(activeBarL[nr.idx] ?? halfW + 4, activeBarR[nr.idx] ?? halfW + 4);
        if (nr.errM < bar + padM + 3.0) return false;
      } else {
        if (nr.errM < halfW + padM + 9.0) return false;
      }
    }
    for (const wp of pitNodes || []) {
      if (Math.hypot(x - wp.x, z - wp.z) < wp.widthM * 0.5 + padM + 6.0) return false;
    }
    for (const br of inactiveBranches || []) {
      for (const bp of br.points || []) {
        if (Math.hypot(x - bp.x, z - bp.z) < (bp.widthM || 11.0) * 0.5 + padM + 4.0) return false;
      }
    }
    for (const gs of grandstands || []) {
      const r = Math.hypot(gs.lengthM * 0.5, gs.widthM * 0.5) + padM + 2.0;
      if (Math.hypot(x - gs.x, z - gs.z) < r) return false;
    }
    return true;
  };

  for (const b of extras.buildings || []) {
    if (b.id === 33076412) continue; // TÜV Rheinland Tower rendered as bespoke landmark
    const pts = b.pts || [];
    if (pts.length < 3) continue;
    const uniq = pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1.0
      ? pts.slice(0, -1)
      : pts;
    const cx = uniq.reduce((a, p) => a + p[0], 0) / uniq.length;
    const cz = uniq.reduce((a, p) => a + p[1], 0) / uniq.length;
    let bestLen = 0;
    let dx = 1;
    let dz = 0;
    for (let i = 0; i < uniq.length; i++) {
      const a = uniq[i];
      const c = uniq[(i + 1) % uniq.length];
      const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (l > bestLen) {
        bestLen = l;
        dx = (c[0] - a[0]) / l;
        dz = (c[1] - a[1]) / l;
      }
    }
    const nx = -dz;
    const nz = dx;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of uniq) {
      const u = (p[0] - cx) * dx + (p[1] - cz) * dz;
      const v = (p[0] - cx) * nx + (p[1] - cz) * nz;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const lengthM = clamp(maxU - minU, 6, 145);
    const widthM = clamp(maxV - minV, 5, 65);
    const halfDiag = Math.hypot(lengthM * 0.5, widthM * 0.5);
    // Skip building if center or any corner approaches track/pit/grandstand
    const corners = [
      [cx, cz],
      [cx + dx * lengthM * 0.45 + nx * widthM * 0.45, cz + dz * lengthM * 0.45 + nz * widthM * 0.45],
      [cx - dx * lengthM * 0.45 + nx * widthM * 0.45, cz - dz * lengthM * 0.45 + nz * widthM * 0.45],
      [cx + dx * lengthM * 0.45 - nx * widthM * 0.45, cz + dz * lengthM * 0.45 - nz * widthM * 0.45],
      [cx - dx * lengthM * 0.45 - nx * widthM * 0.45, cz - dz * lengthM * 0.45 - nz * widthM * 0.45],
    ];
    if (!corners.every(([px, pz]) => isPointClear(px, pz, 2.5))) continue;
    if (halfDiag > 90) continue;

    const nm = (b.name || '').toLowerCase();
    const isHotel = nm.includes('hotel') || nm.includes('dorint') || nm.includes('lindner');
    const isPitLike = nm.includes('box') || nm.includes('werkstatt') || nm.includes('werkstätten') || nm.includes('ring werk') || nm.includes('boulevard') || nm.includes('abnahme');
    result.push({
      x: Number(cx.toFixed(1)),
      z: Number(cz.toFixed(1)),
      lengthM: Number(lengthM.toFixed(1)),
      widthM: Number(widthM.toFixed(1)),
      yawRad: Number(Math.atan2(dx, dz).toFixed(4)),
      heightM: isHotel ? 22.0 : isPitLike ? 11.5 : 8.5,
      colorHex: isHotel ? 0xd8dee6 : isPitLike ? 0x64748b : 0xcbd2d9,
      style: isPitLike ? 'pit' : isHotel ? 'terrace' : 'paddock',
    });
  }
  for (const eb of extraBuildings) {
    result.push(eb);
  }
  return result;
}

// Helper: add marshal light panels evenly while skipping pit corridors
function buildMarshalPanels(info, stepSpacingM, pitBypassRanges) {
  const panels = [];
  for (let d = 120; d < info.totalM - 80; d += stepSpacingM) {
    if (pitBypassRanges.some((r) => inWrappedRange(d, r.startM, r.endM, info.totalM))) continue;
    const i = Math.round(d / info.stepM) % info.n;
    const tr = info.smoothTurnAt(i, 3);
    // Place on the outside of bends so drivers sight them approaching the corner
    const driverSide = tr >= 0 ? 'left' : 'right';
    panels.push({ distanceM: Number(d.toFixed(1)), driverSide });
  }
  return panels;
}

// Helper: add 1..20 km roadside marker boards along Nordschleife section
function buildNordKmMarkers(startDistM, endDistM, baseKm = 1) {
  const out = [];
  for (let km = 0; km < 20; km++) {
    const d = startDistM + (km + 1) * 1000.0;
    if (d >= endDistM - 80) break;
    out.push({
      distanceM: Number(d.toFixed(1)),
      kmLabel: String(baseKm + km),
      driverSide: km % 2 === 0 ? 'right' : 'left',
    });
  }
  return out;
}

// Shared kerb palette (classic Nürburgring red/white)
const nurbKerbPalette = {
  primaryHex: '#c82424',
  secondaryHex: '#eae7df',
  periodM: 1.8,
};

// ==================== 1. GP-STRECKE ====================
{
  const pitBypass = [{ startM: 4620, endM: 525 }];
  const kr = buildKerbAndRunoffData(gpInfo, { isGpMode: true, is24h: false, pitBypassRanges: pitBypass });
  const gpPitNodes = buildPitRoadwayNodes(gpPitWay, gpInfo, {
    stepM: 10.0,
    laneWidthM: 10.4,
    entryTaperM: 50.0,
    exitTaperM: 145.0,
    wallStartM: 4865,
    wallEndM: 360,
    minStartDrRight: 3.5,
    minEndDrRight: 5.5,
    outerWallStartDistM: 18.0,
    maxDrRightClamp: 16.0,
  });

  // Phase 3: 1:1 GP modular barriers (concrete pit wall, catch fencing along grandstands, TecPro, tyre walls, Armco)
  kr.barrierZones.push(
    { startM: 4865, endM: 360, driverSide: 'right', style: 'pit_wall_fia', offsetM: 9.0, heightM: 3.45, hasOverhang: true },
    { startM: 4850, endM: 600, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },
    { startM: 600, endM: 880, driverSide: 'left', style: 'tecpro', heightM: 1.25 },
    { startM: 880, endM: 1450, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },
    { startM: 1450, endM: 1710, driverSide: 'left', style: 'tecpro', heightM: 1.25 },
    { startM: 1640, endM: 1940, driverSide: 'right', style: 'tyre_wall', heightM: 1.3 },
    { startM: 2220, endM: 2560, driverSide: 'left', style: 'tecpro', heightM: 1.25 },
    { startM: 2800, endM: 3140, driverSide: 'right', style: 'tecpro', heightM: 1.25 },
    { startM: 3320, endM: 3620, driverSide: 'left', style: 'tecpro', heightM: 1.25 },
    { startM: 4460, endM: 4720, driverSide: 'right', style: 'tecpro', heightM: 1.25 },
    { startM: 4320, endM: 4620, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },
    { startM: 1450, endM: 4620, driverSide: 'both', style: 'armco', heightM: 0.9 }
  );

  // Inactive branches visible from GP-Strecke
  const nordPreview = [...wayToNord, ...nord2d.slice(iToNordE + 1, iToNordE + 52)];
  const gpReturnPreview = [...nord2d.slice(Math.max(0, iToGpS - 25), iToGpS + 1).reverse(), ...wayToGp].reverse();
  const inactiveBranches = [
    { id: 'anbindung_zur_nordschleife', label: 'Nordschleife Connector', points: buildBranchPoints(nordPreview, gpInfo, 11.0, 8.0), hasKerbs: true, hasArmco: true },
    { id: 'anbindung_zum_gp_kurs', label: 'Hohenrain / T13 Return', points: buildBranchPoints(gpReturnPreview, gpInfo, 11.0, 8.0), hasKerbs: false, hasArmco: true },
    { id: 'variante_24h_cut', label: '24h Variante Cut', points: buildBranchPoints(wayCut, gpInfo, 11.5, 6.0), hasKerbs: true, hasArmco: false },
  ];
  const blockoffBarriers = [
    makeBlockoff('gp_block_to_nord', wayToNord, 18, gpInfo, 11.5, 'tecpro_chevron'),
    makeBlockoff('gp_block_to_gp_return', wayToGp.slice().reverse(), 18, gpInfo, 11.5, 'tecpro_chevron'),
    makeBlockoff('gp_block_24h_cut_in', wayCut, 16, gpInfo, 11.5, 'tecpro_chevron'),
    makeBlockoff('gp_block_24h_cut_out', wayCut.slice().reverse(), 16, gpInfo, 11.5, 'tecpro_chevron'),
  ].filter(Boolean);

  const gpGrandstands = buildRealGrandstands(gpInfo);
  const gpBuildings = buildRealBuildings(gpInfo, kr.leftBarrierM, kr.rightBarrierM, gpPitNodes, inactiveBranches, gpGrandstands);
  const gpBridges = [
    { distanceM: 1470, widthM: 6.5, spanM: 34, heightClearanceM: 6.8, style: 'pedestrian', label: '', colorHex: 0x334155 },
    { distanceM: 3310, widthM: 7.5, spanM: 36, heightClearanceM: 6.8, style: 'truss', label: '', colorHex: 0x475569 },
  ];
  const gpMarshalPanels = buildMarshalPanels(gpInfo, 310, pitBypass);

  writeJson('tracks/gp/features.json', {
    circuitId: 'gp_strecke',
    nightLighting: 'partial',
    kerbPalette: nurbKerbPalette,
    defaultRunoffSurface: 0,
    leftBarrierM: kr.leftBarrierM,
    rightBarrierM: kr.rightBarrierM,
    leftSurface: kr.leftSurface,
    rightSurface: kr.rightSurface,
    grandstands: gpGrandstands,
    buildings: gpBuildings,
    forestPolygons: realForestPolygons,
    hasRealForestMap: realForestPolygons.length > 0,
    escapeRoads: [],
    tunnels: [],
    bridges: gpBridges,
    landmarks: BASE_LANDMARKS,
    startGantry: { distanceM: 0, heightClearanceM: 6.4, lightPods: 5 },
    marshalLightPanels: gpMarshalPanels,
    kerbZones: kr.kerbZones,
    sausageKerbs: kr.sausageKerbs,
    barrierZones: kr.barrierZones,
    brakingRubberZones: kr.brakingRubberZones,
    pitLane: {
      side: 'right',
      entryStartM: 4635,
      wallStartM: 4865,
      wallEndM: 360,
      exitEndM: 510,
      speedLimitStartM: 4880,
      speedLimitEndM: 360,
      wallOffsetM: 9.0,
      laneWidthM: 10.4,
      speedLimitKmh: 60,
      stallCount: 30,
      garageCount: 30,
      firstStallM: 5062,
      stallSpacingM: 10.8,
      garageBayDepthM: 7.5,
      garageBayWidthM: 6.2,
      pitWallStands: true,
      buildPitBuilding: true,
      barrierBypassRanges: pitBypass,
      openEdgeRanges: [{ startM: 4620, endM: 4725 }, { startM: 435, endM: 525 }],
      roadwayPoints: gpPitNodes,
    },
    inactiveBranches,
    blockoffBarriers,
  });

  writeJson('tracks/gp/circuit-config.json', {
    id: 'gp_strecke',
    biome: 'forest_europe',
    pitExclusionPolygons: [],
    gravelIntervals: [],
    concreteIntervals: kr.concreteIntervals,
    graffitiIntervals: kr.graffitiIntervals,
    bankedSegments: [],
    sectorFractions: [0, 0.34, 0.68, 1],
    verticalSeparationM: 4,
    urbanBarrierOffsetM: 4.5,
    trackWidthM: 13.5,
    seed: 5148,
    sectors: ['Start-Ziel–Ford', 'Dunlop–Bit-Kurve', 'NGK–Start-Ziel'],
    elevationSmoothingSigmaM: 10,
  });
  console.log(`✅ gp_strecke: ${gpInfo.n} pts, pit=${gpPitNodes.length} nodes, kerbs=${kr.kerbZones.length}, grandstands=${gpGrandstands.length}, branches=${inactiveBranches.length}, blockoffs=${blockoffBarriers.length}`);
}

// ==================== 2. NORDSCHLEIFE ====================
{
  const pitBypass = [{ startM: 20640, endM: 255 }];
  const kr = buildKerbAndRunoffData(nordInfo, { isGpMode: false, is24h: false, pitBypassRanges: pitBypass });
  // Trace T13 pit lane smoothly along the straight concrete apron beside the T13 grandstand
  // (clamping outer swing so the entry never hooks into the eastern service road shown on DOP20).
  const t13PitOffset = t13PitWay.map(([x, z], idx) => {
    const nr = nordInfo.nearestIdx(x, z);
    const p = nordInfo.pts[nr.idx];
    const tx = nordInfo.tangentsX[nr.idx];
    const tz = nordInfo.tangentsZ[nr.idx];
    const rx = -tz;
    const rz = tx;
    const curOff = (x - p[0]) * rx + (z - p[2]) * rz;
    const isStart = idx <= 1;
    const isEnd = idx >= t13PitWay.length - 2;
    const targetOff = isStart
      ? clamp(curOff, 7.2, 10.5)
      : isEnd
        ? clamp(curOff, 7.2, 10.5)
        : clamp(curOff, 13.0, 14.4);
    const delta = targetOff - curOff;
    return [x + rx * delta, z + rz * delta];
  });
  const t13PitNodesRaw = buildPitRoadwayNodes(t13PitOffset, nordInfo, {
    stepM: 10.0,
    laneWidthM: 10.4,
    entryTaperM: 32.0,
    exitTaperM: 42.0,
    outerWallEndDistM: 56.0,
    wallStartM: 20690,
    wallEndM: 190,
    maxDrRightClamp: 14.6,
  });
  // Trim final 2 T13 exit nodes merging into main track deck (s >= 195m)
  const t13PitNodes = t13PitNodesRaw.filter((nd, idx) => idx < t13PitNodesRaw.length - 2 || nd.trackDistM < 195);

  // Phase 3: 1:1 Nordschleife barriers (T13 pit wall, 3.5m FIA debris catch fences clear of T13 pit lane, tyre walls, tight Armco)
  kr.barrierZones.push(
    { startM: 20690, endM: 190, driverSide: 'right', style: 'pit_wall_fia', offsetM: 6.8, heightM: 3.1, hasOverhang: true },
    { startM: 20180, endM: 480, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },
    { startM: 20180, endM: 20640, driverSide: 'right', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },
    { startM: 255, endM: 480, driverSide: 'right', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },
    { startM: 2290, endM: 3250, driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },   // Flugplatz & Schwedenkreuz
    { startM: 3820, endM: 4040, driverSide: 'left', style: 'tyre_wall', heightM: 1.3 },                                 // Aremberg
    { startM: 5040, endM: 5450, driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },   // Adenauer Forst
    { startM: 7330, endM: 7520, driverSide: 'left', style: 'tyre_wall', heightM: 1.3 },                                 // Wehrseifen
    { startM: 7620, endM: 7920, driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },   // Breidscheid
    { startM: 8890, endM: 9120, driverSide: 'right', style: 'tyre_wall', heightM: 1.3 },                                // Bergwerk
    { startM: 12000, endM: 12210, driverSide: 'right', style: 'tyre_wall', heightM: 1.3 },                              // Karussell outer rim
    { startM: 12180, endM: 12450, driverSide: 'left', style: 'tyre_wall', heightM: 1.3 },                               // Hohe Acht
    { startM: 14100, endM: 15250, driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true }, // Brünnchen & Pflanzgarten
    { startM: 16380, endM: 16650, driverSide: 'right', style: 'tyre_wall', heightM: 1.3 },                             // Schwalbenschwanz
    { startM: 190, endM: 20690, driverSide: 'both', style: 'armco', heightM: 0.9 }
  );

  // Inactive GP connector loop visible from T13 & Sabine-Schmitz-Kurve
  const gpPreviewToNord = [...wayToNord].reverse().concat(gp2d.slice(Math.max(0, iToNordS - 35), iToNordS).reverse());
  const gpPreviewFromT13 = [...wayToGp, ...gp2d.slice(iToGpE, iToGpE + 45)];
  const inactiveBranches = [
    { id: 'gp_connector_out', label: 'GP Coca-Cola Connector', points: buildBranchPoints(gpPreviewToNord, nordInfo, 11.5, 8.0), hasKerbs: true, hasArmco: true },
    { id: 'gp_sf_connector_in', label: 'GP Start-Ziel Connector', points: buildBranchPoints(gpPreviewFromT13, nordInfo, 12.0, 8.0), hasKerbs: true, hasArmco: true },
  ];
  const blockoffBarriers = [
    makeBlockoff('nord_block_to_gp_sabine', wayToNord.slice().reverse(), 18, nordInfo, 11.0, 'tecpro_chevron'),
    makeBlockoff('nord_block_to_gp_hohenrain', wayToGp, 18, nordInfo, 11.5, 'armco_gate'),
  ].filter(Boolean);

  const t13Grandstands = buildRealGrandstands(nordInfo, (name) => name.includes('13') || name.includes('T13'));
  const nordBuildings = buildRealBuildings(nordInfo, kr.leftBarrierM, kr.rightBarrierM, t13PitNodes, inactiveBranches, t13Grandstands);
  const nordBridges = [
    { distanceM: 4580, widthM: 5.5, spanM: 30, heightClearanceM: 6.4, style: 'pedestrian', label: '', colorHex: 0x475569 },
    { distanceM: 7695, widthM: 12.0, spanM: 34, heightClearanceM: 6.6, style: 'truss', label: '', colorHex: 0x64748b },
    { distanceM: 12250, widthM: 9.0, spanM: 32, heightClearanceM: 6.6, style: 'truss', label: '', colorHex: 0x475569 },
    { distanceM: 19775, widthM: 6.0, spanM: 32, heightClearanceM: 6.6, style: 'pedestrian', label: '', colorHex: 0x334155 },
    { distanceM: 20210, widthM: 11.0, spanM: 34, heightClearanceM: 6.6, style: 'truss', label: '', colorHex: 0x64748b },
  ];
  const nordMarshalPanels = buildMarshalPanels(nordInfo, 560, pitBypass);
  const nordKmMarkers = buildNordKmMarkers(0, nordInfo.totalM, 1);

  writeJson('tracks/nordschleife/features.json', {
    circuitId: 'nordschleife',
    nightLighting: 'none',
    kerbPalette: nurbKerbPalette,
    defaultRunoffSurface: 0,
    leftBarrierM: kr.leftBarrierM,
    rightBarrierM: kr.rightBarrierM,
    leftSurface: kr.leftSurface,
    rightSurface: kr.rightSurface,
    grandstands: t13Grandstands,
    buildings: nordBuildings,
    forestPolygons: realForestPolygons,
    hasRealForestMap: realForestPolygons.length > 0,
    escapeRoads: [],
    tunnels: [],
    bridges: nordBridges,
    landmarks: BASE_LANDMARKS,
    startGantry: { distanceM: 0, heightClearanceM: 6.4, lightPods: 5 },
    marshalLightPanels: nordMarshalPanels,
    kmMarkers: nordKmMarkers,
    kerbZones: kr.kerbZones,
    sausageKerbs: kr.sausageKerbs,
    barrierZones: kr.barrierZones,
    brakingRubberZones: kr.brakingRubberZones,
    pitLane: {
      side: 'right',
      entryStartM: 20650,
      wallStartM: 20690,
      wallEndM: 190,
      exitEndM: 250,
      speedLimitStartM: 20680,
      speedLimitEndM: 185,
      wallOffsetM: 6.8,
      laneWidthM: 10.4,
      speedLimitKmh: 60,
      stallCount: 12,
      garageCount: 12,
      firstStallM: 52,
      stallSpacingM: 7.4,
      garageBayDepthM: 7.5,
      garageBayWidthM: 5.8,
      pitWallStands: false,
      buildPitBuilding: true,
      barrierBypassRanges: pitBypass,
      openEdgeRanges: [{ startM: 20640, endM: 20695 }, { startM: 185, endM: 255 }],
      roadwayPoints: t13PitNodes,
    },
    inactiveBranches,
    blockoffBarriers,
  });

  writeJson('tracks/nordschleife/circuit-config.json', {
    id: 'nordschleife',
    biome: 'forest_europe',
    pitExclusionPolygons: [],
    gravelIntervals: [],
    concreteIntervals: kr.concreteIntervals,
    graffitiIntervals: kr.graffitiIntervals,
    bankedSegments: [],
    sectorFractions: [0, 0.33, 0.66, 1],
    verticalSeparationM: 4,
    urbanBarrierOffsetM: 2.8,
    trackWidthM: 9.0,
    seed: 20832,
    sectors: ['T13–Kallenhard', 'Breidscheid–Hohe Acht', 'Wippermann–T13'],
    elevationSmoothingSigmaM: 10,
  });
  console.log(`✅ nordschleife: ${nordInfo.n} pts, pit=${t13PitNodes.length} nodes, kerbs=${kr.kerbZones.length}, concrete=${kr.concreteIntervals.length}, grandstands=${t13Grandstands.length}, blockoffs=${blockoffBarriers.length}`);
}

// ==================== 3. 24H GESAMTKURS ====================
{
  const pitBypass = [{ startM: 24910, endM: 525 }];
  const kr = buildKerbAndRunoffData(h24Info, { isGpMode: false, is24h: true, pitBypassRanges: pitBypass });
  // Authentic 24h pit route: Hohenrain/Anbindung -> way 769107218 -> exact node 30815119[19] -> GP exit at 510m
  const h24PitRaw = [...gp24hPitEntryWay, ...gpPitWay.slice(20)];
  const h24PitNodes = buildPitRoadwayNodes(h24PitRaw, h24Info, {
    stepM: 10.0,
    laneWidthM: 10.4,
    entryTaperM: 45.0,
    exitTaperM: 145.0,
    outerWallEndDistM: 160.0,
    wallStartM: 25040,
    wallEndM: 360,
    minStartDrRight: 13.5,
    minEndDrRight: 8.5,
    outerWallStartDistM: 150.0,
    maxDrRightClamp: 16.0,
  });

  // Shift helper from Nordschleife distance to 24h distance (~+4211m after Sabine-Schmitz-Kurve)
  const nordToH24 = (nd) => 4211 + nd;

  // Phase 3: Combined 24h barriers (GP pit wall + catch fences + TecPro clear of tight Variante apex + Nordschleife catch fences/tyres/Armco)
  kr.barrierZones.push(
    { startM: 25040, endM: 360, driverSide: 'right', style: 'pit_wall_fia', offsetM: 9.0, heightM: 3.45, hasOverhang: true },
    { startM: 25020, endM: 600, driverSide: 'left', style: 'concrete_catch_fence', heightM: 3.65, hasOverhang: true },
    { startM: 600, endM: 685, driverSide: 'left', style: 'tecpro', heightM: 1.25 },
    { startM: 820, endM: 940, driverSide: 'left', style: 'tecpro', heightM: 1.25 },
    { startM: 1710, endM: 2050, driverSide: 'left', style: 'tecpro', heightM: 1.25 },
    { startM: 2290, endM: 2630, driverSide: 'right', style: 'tecpro', heightM: 1.25 },
    { startM: 3950, endM: 4220, driverSide: 'right', style: 'tecpro', heightM: 1.25 },
    { startM: 4250, endM: 4720, driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },
    { startM: nordToH24(2290), endM: nordToH24(3250), driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },
    { startM: nordToH24(3820), endM: nordToH24(4040), driverSide: 'left', style: 'tyre_wall', heightM: 1.3 },
    { startM: nordToH24(5040), endM: nordToH24(5450), driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },
    { startM: nordToH24(7330), endM: nordToH24(7520), driverSide: 'left', style: 'tyre_wall', heightM: 1.3 },
    { startM: nordToH24(7620), endM: nordToH24(7920), driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },
    { startM: nordToH24(8890), endM: nordToH24(9120), driverSide: 'right', style: 'tyre_wall', heightM: 1.3 },
    { startM: nordToH24(12000), endM: nordToH24(12210), driverSide: 'right', style: 'tyre_wall', heightM: 1.3 },
    { startM: nordToH24(12180), endM: nordToH24(12450), driverSide: 'left', style: 'tyre_wall', heightM: 1.3 },
    { startM: nordToH24(14100), endM: nordToH24(15250), driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },
    { startM: nordToH24(16380), endM: nordToH24(16650), driverSide: 'right', style: 'tyre_wall', heightM: 1.3 },
    { startM: 24390, endM: 24910, driverSide: 'both', style: 'concrete_catch_fence', heightM: 3.5, hasOverhang: true },
    { startM: 600, endM: 4250, driverSide: 'both', style: 'armco', heightM: 0.9 },
    { startM: 4250, endM: 24910, driverSide: 'both', style: 'armco', heightM: 0.9 }
  );

  // Unused Mercedes-Arena loop + T13 Tourist bypass visible & blocked off!
  const arenaUnused = gp2d.slice(iCutS, iCutE + 1);
  const t13Unused = nord2d.slice(iToGpS, iToNordE + 1);
  const inactiveBranches = [
    { id: 'mercedes_arena_loop', label: 'Unused Mercedes-Arena Loop', points: buildBranchPoints(arenaUnused, h24Info, 13.5, 8.0), hasKerbs: true, hasArmco: true },
    { id: 't13_bypass', label: 'Unused T13 Tourist Straight', points: buildBranchPoints(t13Unused, h24Info, 11.5, 8.0), hasKerbs: false, hasArmco: true },
  ];
  const blockoffBarriers = [
    makeBlockoff('h24_block_arena_in', arenaUnused, 18, h24Info, 13.5, 'tecpro_chevron'),
    makeBlockoff('h24_block_arena_out', arenaUnused.slice().reverse(), 18, h24Info, 13.5, 'tecpro_chevron'),
    makeBlockoff('h24_block_t13_in', t13Unused, 18, h24Info, 11.5, 'tecpro_chevron'),
    makeBlockoff('h24_block_t13_out', t13Unused.slice().reverse(), 18, h24Info, 11.5, 'tecpro_chevron'),
  ].filter(Boolean);

  const h24Grandstands = buildRealGrandstands(h24Info);
  // Include historic T13 pit building massing along the bypassed T13 straight for 1:1 24h realism
  const t13BldgCenter = [
    (t13PitWay[2][0] + t13PitWay[t13PitWay.length - 3][0]) * 0.5 + 11.5,
    (t13PitWay[2][1] + t13PitWay[t13PitWay.length - 3][1]) * 0.5 - 12.5,
  ];
  const h24ExtraBuildings = [
    {
      x: Number(t13BldgCenter[0].toFixed(1)),
      z: Number(t13BldgCenter[1].toFixed(1)),
      lengthM: 96.0,
      widthM: 12.5,
      yawRad: 0.92,
      heightM: 9.5,
      colorHex: 0x64748b,
      style: 'pit',
    },
  ];
  const h24Buildings = buildRealBuildings(h24Info, kr.leftBarrierM, kr.rightBarrierM, h24PitNodes, inactiveBranches, h24Grandstands, h24ExtraBuildings);
  const h24Bridges = [
    { distanceM: 955, widthM: 6.5, spanM: 34, heightClearanceM: 6.8, style: 'pedestrian', label: '', colorHex: 0x334155 },
    { distanceM: 2800, widthM: 7.5, spanM: 36, heightClearanceM: 6.8, style: 'truss', label: '', colorHex: 0x475569 },
    { distanceM: nordToH24(4580), widthM: 5.5, spanM: 30, heightClearanceM: 6.4, style: 'pedestrian', label: '', colorHex: 0x475569 },
    { distanceM: nordToH24(7695), widthM: 12.0, spanM: 34, heightClearanceM: 6.6, style: 'truss', label: '', colorHex: 0x64748b },
    { distanceM: nordToH24(12250), widthM: 9.0, spanM: 32, heightClearanceM: 6.6, style: 'truss', label: '', colorHex: 0x475569 },
    { distanceM: nordToH24(19775), widthM: 6.0, spanM: 32, heightClearanceM: 6.6, style: 'pedestrian', label: '', colorHex: 0x334155 },
    { distanceM: nordToH24(20210), widthM: 11.0, spanM: 34, heightClearanceM: 6.6, style: 'truss', label: '', colorHex: 0x64748b },
  ];
  const h24MarshalPanels = buildMarshalPanels(h24Info, 540, pitBypass);
  const h24KmMarkers = buildNordKmMarkers(4211, 24910, 1);

  writeJson('tracks/24h/features.json', {
    circuitId: '24h',
    nightLighting: 'partial',
    nightLitRanges: [[0, 4250], [24750, h24Info.totalM]],
    kerbPalette: nurbKerbPalette,
    defaultRunoffSurface: 0,
    leftBarrierM: kr.leftBarrierM,
    rightBarrierM: kr.rightBarrierM,
    leftSurface: kr.leftSurface,
    rightSurface: kr.rightSurface,
    grandstands: h24Grandstands,
    buildings: h24Buildings,
    forestPolygons: realForestPolygons,
    hasRealForestMap: realForestPolygons.length > 0,
    escapeRoads: [],
    tunnels: [],
    bridges: h24Bridges,
    landmarks: BASE_LANDMARKS,
    startGantry: { distanceM: 0, heightClearanceM: 6.4, lightPods: 5 },
    marshalLightPanels: h24MarshalPanels,
    kmMarkers: h24KmMarkers,
    kerbZones: kr.kerbZones,
    sausageKerbs: kr.sausageKerbs,
    barrierZones: kr.barrierZones,
    brakingRubberZones: kr.brakingRubberZones,
    pitLane: {
      side: 'right',
      entryStartM: 24925,
      wallStartM: 25040,
      wallEndM: 360,
      exitEndM: 510,
      speedLimitStartM: 25060,
      speedLimitEndM: 360,
      wallOffsetM: 9.0,
      laneWidthM: 10.4,
      speedLimitKmh: 60,
      stallCount: 30,
      garageCount: 30,
      firstStallM: 25205,
      stallSpacingM: 10.8,
      garageBayDepthM: 7.5,
      garageBayWidthM: 6.2,
      pitWallStands: true,
      buildPitBuilding: true,
      barrierBypassRanges: pitBypass,
      openEdgeRanges: [{ startM: 24910, endM: 25015 }, { startM: 435, endM: 525 }],
      roadwayPoints: h24PitNodes,
    },
    inactiveBranches,
    blockoffBarriers,
  });

  writeJson('tracks/24h/circuit-config.json', {
    id: '24h',
    biome: 'forest_europe',
    pitExclusionPolygons: [],
    gravelIntervals: [],
    concreteIntervals: kr.concreteIntervals,
    graffitiIntervals: kr.graffitiIntervals,
    bankedSegments: [],
    sectorFractions: [0, 0.34, 0.68, 1],
    verticalSeparationM: 4,
    urbanBarrierOffsetM: 3.0,
    trackWidthM: 10.0,
    seed: 25378,
    sectors: ['GP–Hatzenbach–Adenauer', 'Breidscheid–Karussell', 'Pflanzgarten–GP'],
    elevationSmoothingSigmaM: 10,
  });
  console.log(`✅ 24h: ${h24Info.n} pts, pit=${h24PitNodes.length} nodes, kerbs=${kr.kerbZones.length}, concrete=${kr.concreteIntervals.length}, grandstands=${h24Grandstands.length}, branches=${inactiveBranches.length}, blockoffs=${blockoffBarriers.length}`);
}
