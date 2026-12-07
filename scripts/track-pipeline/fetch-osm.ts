import fs from 'fs';
import path from 'path';
import {
  CircuitDefinition,
  RawCenterlineData,
  getArtifactPaths,
  projectWgs84,
} from '../../src/common/circuit-registry';
import { getCircuitArgument, hasFlag } from './cli';

interface OsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}

interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}

interface OsmRelation {
  type: 'relation';
  id: number;
  members: { type: string; ref: number; role: string }[];
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements: (OsmNode | OsmWay | OsmRelation)[];
}

interface ProjectedWay {
  id: number;
  nodeIds: number[];
  points: [number, number][];
  length: number;
  tags: Record<string, string>;
}

function polylineLength(points: [number, number][], closed = false): number {
  let length = 0;
  const limit = closed ? points.length : points.length - 1;
  for (let i = 0; i < limit; i++) {
    const next = points[(i + 1) % points.length];
    length += Math.hypot(next[0] - points[i][0], next[1] - points[i][1]);
  }
  return length;
}

function signedArea(points: [number, number][]): number {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, z1] = points[i];
    const [x2, z2] = points[(i + 1) % points.length];
    area += x1 * z2 - x2 * z1;
  }
  return area * 0.5;
}

function isExcludedWay(tags: Record<string, string> = {}): boolean {
  const service = (tags.service ?? '').toLowerCase();
  const sport = (tags.sport ?? '').toLowerCase();
  const name = (tags.name ?? '').toLowerCase();
  if (
    service === 'pitlane' ||
    service === 'pit_lane' ||
    service === 'pit_entry' ||
    service === 'pit_exit' ||
    service === 'parking_aisle' ||
    service === 'driveway'
  ) {
    return true;
  }
  if (sport === 'karting' || name.includes('kart')) {
    return true;
  }
  if (
    name.includes('pit lane') ||
    name.includes('pitlane') ||
    name.includes('boxen') ||
    name.includes('des stands')
  ) {
    return true;
  }
  return false;
}

interface StitchedLoop {
  points: [number, number][];
  onewayNetMeters: number;
}

function stitchLoops(ways: ProjectedWay[], allowBridgeGapM = 0): StitchedLoop[] {
  const workingWays: ProjectedWay[] = [...ways];
  const pointByNode = new Map<number, [number, number]>();
  const adj = new Map<number, { wayIdx: number; to: number; forward: boolean }[]>();

  const registerWay = (way: ProjectedWay, wayIdx: number): void => {
    way.nodeIds.forEach((nid, i) => pointByNode.set(nid, way.points[i]));
    const first = way.nodeIds[0];
    const last = way.nodeIds[way.nodeIds.length - 1];
    if (!adj.has(first)) adj.set(first, []);
    if (!adj.has(last)) adj.set(last, []);
    adj.get(first)!.push({ wayIdx, to: last, forward: true });
    if (first !== last) {
      adj.get(last)!.push({ wayIdx, to: first, forward: false });
    }
  };

  workingWays.forEach((way, wayIdx) => registerWay(way, wayIdx));

  // Optional gap-bridge pass for street circuits with small unshared crosswalk splits (e.g. Monaco Sainte Dévote)
  if (allowBridgeGapM > 0) {
    const deadEnds = Array.from(adj.entries())
      .filter(([, edges]) => edges.length === 1)
      .map(([nid]) => nid);
    const paired = new Set<number>();
    for (let i = 0; i < deadEnds.length; i++) {
      const a = deadEnds[i];
      if (paired.has(a)) continue;
      const pa = pointByNode.get(a)!;
      let bestB = -1;
      let bestDist = allowBridgeGapM;
      for (let j = i + 1; j < deadEnds.length; j++) {
        const b = deadEnds[j];
        if (paired.has(b)) continue;
        const pb = pointByNode.get(b)!;
        const d = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
        if (d < bestDist) {
          bestDist = d;
          bestB = b;
        }
      }
      if (bestB !== -1) {
        paired.add(a);
        paired.add(bestB);
        const pa2 = pointByNode.get(a)!;
        const pb2 = pointByNode.get(bestB)!;
        const bridge: ProjectedWay = {
          id: -(workingWays.length + 1),
          nodeIds: [a, bestB],
          points: [pa2, pb2],
          length: bestDist,
          tags: { bridge: 'virtual' },
        };
        const idx = workingWays.length;
        workingWays.push(bridge);
        registerWay(bridge, idx);
      }
    }
  }

  const loops: StitchedLoop[] = [];
  const seenKeys = new Set<string>();

  const computeOnewayNet = (steps: { wayIdx: number; forward: boolean }[]): number => {
    let score = 0;
    for (const step of steps) {
      const w = workingWays[step.wayIdx];
      if (w.tags.oneway === 'yes') {
        score += step.forward ? w.length : -w.length;
      }
    }
    return score;
  };

  const buildPointsFromPath = (steps: { wayIdx: number; forward: boolean }[]): [number, number][] => {
    const nodeChain: number[] = [];
    for (const step of steps) {
      const way = workingWays[step.wayIdx];
      const ids = step.forward ? way.nodeIds : [...way.nodeIds].reverse();
      if (nodeChain.length === 0) nodeChain.push(...ids);
      else nodeChain.push(...ids.slice(1));
    }
    if (nodeChain.length < 4 || nodeChain[0] !== nodeChain[nodeChain.length - 1]) return [];
    return nodeChain
      .slice(0, -1)
      .map((id) => pointByNode.get(id))
      .filter((p): p is [number, number] => Boolean(p));
  };

  // 1. Single-way closed loops
  workingWays.forEach((way, wayIdx) => {
    if (way.nodeIds.length >= 4 && way.nodeIds[0] === way.nodeIds[way.nodeIds.length - 1]) {
      const pts = way.points.slice(0, -1);
      if (pts.length >= 4 && polylineLength(pts, true) > 500) {
        const key = String(way.id);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          loops.push({ points: pts, onewayNetMeters: way.tags.oneway === 'yes' ? way.length : 0 });
        }
      }
    }
    // 2. Bounded DFS / cycle search from each way to handle multi-way junctions (pit splits / chicanes)
    const startNode = way.nodeIds[0];
    const firstEnd = way.nodeIds[way.nodeIds.length - 1];
    if (startNode === firstEnd) return;

    const usedWays = new Set<number>([wayIdx]);
    const steps: { wayIdx: number; forward: boolean }[] = [{ wayIdx, forward: true }];
    let statesExplored = 0;

    const dfs = (currNode: number, prevDir: [number, number], depth: number): void => {
      if (statesExplored++ > 4000 || depth > 48) return;
      if (currNode === startNode && steps.length >= 2) {
        const key = [...usedWays].sort((a, b) => a - b).join(',');
        if (!seenKeys.has(key)) {
          const pts = buildPointsFromPath(steps);
          if (pts.length >= 4 && polylineLength(pts, true) > 500) {
            seenKeys.add(key);
            loops.push({ points: pts, onewayNetMeters: computeOnewayNet(steps) });
          }
        }
        return;
      }

      const edges = (adj.get(currNode) ?? []).filter((e) => !usedWays.has(e.wayIdx));
      // Sort candidates by smallest steering kink so main track flows smoothly past pit/spur forks
      const scored = edges
        .map((e) => {
          const nextWay = workingWays[e.wayIdx];
          const p0 = pointByNode.get(currNode)!;
          const nextPt = e.forward ? nextWay.points[1] : nextWay.points[nextWay.points.length - 2];
          const dx = nextPt[0] - p0[0];
          const dz = nextPt[1] - p0[1];
          const len = Math.hypot(dx, dz) || 1;
          const dot = (dx * prevDir[0] + dz * prevDir[1]) / len;
          return { e, dot, nextWay };
        })
        .sort((a, b) => b.dot - a.dot);

      for (const { e, nextWay } of scored.slice(0, 3)) {
        const tailA = e.forward ? nextWay.points[nextWay.points.length - 2] : nextWay.points[1];
        const tailB = e.forward ? nextWay.points[nextWay.points.length - 1] : nextWay.points[0];
        const tLen = Math.hypot(tailB[0] - tailA[0], tailB[1] - tailA[1]) || 1;
        const nextDir: [number, number] = [(tailB[0] - tailA[0]) / tLen, (tailB[1] - tailA[1]) / tLen];
        usedWays.add(e.wayIdx);
        steps.push({ wayIdx: e.wayIdx, forward: e.forward });
        dfs(e.to, nextDir, depth + 1);
        steps.pop();
        usedWays.delete(e.wayIdx);
      }
    };

    const pPrev = way.points[way.points.length - 2];
    const pLast = way.points[way.points.length - 1];
    const dLen = Math.hypot(pLast[0] - pPrev[0], pLast[1] - pPrev[1]) || 1;
    dfs(firstEnd, [(pLast[0] - pPrev[0]) / dLen, (pLast[1] - pPrev[1]) / dLen], 1);
  });

  // 3. Fallback greedy chain stitcher if DFS hit branch limits on very large complexes
  if (loops.length === 0) {
    const unused = new Set(ways.map((_, i) => i));
    while (unused.size > 0) {
      const startIdx = unused.values().next().value as number;
      unused.delete(startIdx);
      const first = ways[startIdx];
      const chain = [...first.nodeIds];
      const used = new Set<number>([startIdx]);
      const chainSteps: { wayIdx: number; forward: boolean }[] = [{ wayIdx: startIdx, forward: true }];
      let extended = true;
      while (extended && chain[0] !== chain[chain.length - 1]) {
        extended = false;
        const end = chain[chain.length - 1];
        const pPrev = pointByNode.get(chain[chain.length - 2])!;
        const pEnd = pointByNode.get(end)!;
        const endLen = Math.hypot(pEnd[0] - pPrev[0], pEnd[1] - pPrev[1]) || 1;
        const dirX = (pEnd[0] - pPrev[0]) / endLen;
        const dirZ = (pEnd[1] - pPrev[1]) / endLen;
        const candidates = (adj.get(end) ?? [])
          .filter((e) => unused.has(e.wayIdx) && !used.has(e.wayIdx))
          .map((e) => {
            const w = workingWays[e.wayIdx];
            const nextPt = e.forward ? w.points[1] : w.points[w.points.length - 2];
            const dx = nextPt[0] - pEnd[0];
            const dz = nextPt[1] - pEnd[1];
            const len = Math.hypot(dx, dz) || 1;
            return { e, dot: (dx * dirX + dz * dirZ) / len };
          })
          .sort((a, b) => b.dot - a.dot);
        const pick = candidates[0]?.e;
        if (!pick) break;
        unused.delete(pick.wayIdx);
        used.add(pick.wayIdx);
        chainSteps.push({ wayIdx: pick.wayIdx, forward: pick.forward });
        const ids = pick.forward ? workingWays[pick.wayIdx].nodeIds : [...workingWays[pick.wayIdx].nodeIds].reverse();
        chain.push(...ids.slice(1));
        extended = true;
      }
      if (chain.length >= 4 && chain[0] === chain[chain.length - 1]) {
        const pts = chain
          .slice(0, -1)
          .map((id) => pointByNode.get(id))
          .filter((p): p is [number, number] => Boolean(p));
        if (pts.length >= 4 && polylineLength(pts, true) > 500) {
          loops.push({ points: pts, onewayNetMeters: computeOnewayNet(chainSteps) });
        }
      }
    }
  }

  return loops;
}

function linearResampleClosedLoop(points: [number, number][], step: number): [number, number][] {
  const cumulative = [0];
  for (let i = 1; i <= points.length; i++) {
    const previous = points[i - 1];
    const current = points[i % points.length];
    cumulative.push(cumulative[i - 1] + Math.hypot(current[0] - previous[0], current[1] - previous[1]));
  }
  const total = cumulative[cumulative.length - 1];
  if (total <= 0) return points;
  const count = Math.max(4, Math.round(total / step));
  const result: [number, number][] = [];
  let segment = 0;
  for (let i = 0; i < count; i++) {
    const distance = (i / count) * total;
    while (segment < points.length - 1 && cumulative[segment + 1] < distance) segment++;
    const span = cumulative[segment + 1] - cumulative[segment] || 1;
    const t = Math.max(0, Math.min(1, (distance - cumulative[segment]) / span));
    const p1 = points[segment];
    const p2 = points[(segment + 1) % points.length];
    result.push([p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t]);
  }
  return result;
}

function gaussianSmoothClosed2d(points: [number, number][], sigmaSamples: number): [number, number][] {
  const n = points.length;
  if (n < 3 || sigmaSamples <= 0) return points;
  const radius = Math.max(1, Math.ceil(sigmaSamples * 3));
  const weights = Array.from({ length: radius * 2 + 1 }, (_, i) => {
    const d = i - radius;
    return Math.exp(-(d * d) / (2 * sigmaSamples * sigmaSamples));
  });
  const weightSum = weights.reduce((a, b) => a + b, 0);
  return points.map((_, idx) => {
    let sx = 0;
    let sz = 0;
    for (let w = -radius; w <= radius; w++) {
      const p = points[(idx + w + n) % n];
      const weight = weights[w + radius];
      sx += p[0] * weight;
      sz += p[1] * weight;
    }
    return [sx / weightSum, sz / weightSum];
  });
}

function resampleClosedLoop(points: [number, number][], step: number): [number, number][] {
  // (a) Drop near-duplicate consecutive vertices (< 0.25 m), including wrap-around
  const cleaned: [number, number][] = [];
  for (const pt of points) {
    if (cleaned.length === 0) {
      cleaned.push(pt);
    } else {
      const prev = cleaned[cleaned.length - 1];
      if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 0.25) {
        cleaned.push(pt);
      }
    }
  }
  while (cleaned.length > 3) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.25) {
      cleaned.pop();
    } else {
      break;
    }
  }
  if (cleaned.length < 4) return cleaned;

  // (b) Uniform arc-length resample at step / 2
  let pts = linearResampleClosedLoop(cleaned, Math.max(0.5, step * 0.5));
  // (c) 2 closed-loop Gaussian smoothing passes (sigma = 1.2 samples) on x and z independently
  pts = gaussianSmoothClosed2d(pts, 1.2);
  pts = gaussianSmoothClosed2d(pts, 1.2);
  // (d) Final uniform arc-length resample at exact step
  return linearResampleClosedLoop(pts, step);
}

function rotateToStartFinish(pts: [number, number][], circuit: CircuitDefinition): [number, number][] {
  if (pts.length === 0) return pts;
  const [startX, startZ] = projectWgs84(circuit.startFinish.lat, circuit.startFinish.lon, circuit.origin);
  let bestSegIdx = 0;
  let bestT = 0;
  let bestProj: [number, number] = pts[0];
  let minDistance = Infinity;

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const abx = b[0] - a[0];
    const abz = b[1] - a[1];
    const abLenSq = abx * abx + abz * abz;
    const t = abLenSq > 1e-6
      ? Math.max(0, Math.min(1, ((startX - a[0]) * abx + (startZ - a[1]) * abz) / abLenSq))
      : 0;
    const px = a[0] + abx * t;
    const pz = a[1] + abz * t;
    const distance = Math.hypot(px - startX, pz - startZ);
    if (distance < minDistance) {
      minDistance = distance;
      bestSegIdx = i;
      bestT = t;
      bestProj = [px, pz];
    }
  }

  if (bestT <= 1e-4) {
    return [...pts.slice(bestSegIdx), ...pts.slice(0, bestSegIdx)];
  }
  const nextIdx = (bestSegIdx + 1) % pts.length;
  if (bestT >= 1 - 1e-4) {
    return [...pts.slice(nextIdx), ...pts.slice(0, nextIdx)];
  }
  return [bestProj, ...pts.slice(nextIdx), ...pts.slice(0, nextIdx)];
}

function selectAndAlignLoop(circuit: CircuitDefinition, loops: StitchedLoop[]): { points: [number, number][]; length: number } {
  const candidates = loops
    .map((item) => ({ ...item, length: polylineLength(item.points, true) }))
    .sort((a, b) => Math.abs(a.length - circuit.expectedLengthM) - Math.abs(b.length - circuit.expectedLengthM));
  const selected = candidates[0];
  if (!selected) throw new Error(`No closed raceway loop found for ${circuit.id}.`);
  const deviation = Math.abs(selected.length - circuit.expectedLengthM) / circuit.expectedLengthM;
  if (deviation > 0.03) {
    throw new Error(
      `Best ${circuit.id} loop is ${selected.length.toFixed(0)} m, outside ±3% of ${circuit.expectedLengthM} m (candidates: ${candidates.slice(0, 4).map((c) => c.length.toFixed(0)).join(', ')}).`
    );
  }

  let loopPts = rotateToStartFinish(selected.points, circuit);

  if (Math.abs(selected.onewayNetMeters) > 300) {
    // Primary ground truth: OSM oneway=yes racing direction along the stitched loop
    if (selected.onewayNetMeters < 0) {
      loopPts = rotateToStartFinish([...selected.points].reverse(), circuit);
    }
  } else if (circuit.startFinishHeadingDeg !== undefined) {
    // Explicit S/F compass heading (0=North=-Z, 90=East=+X, 180=South=+Z, 270=West=-X)
    const rad = (circuit.startFinishHeadingDeg * Math.PI) / 180;
    const desX = Math.sin(rad);
    const desZ = -Math.cos(rad);
    const lookIdx = Math.min(4, loopPts.length - 1);
    const dx = loopPts[lookIdx][0] - loopPts[0][0];
    const dz = loopPts[lookIdx][1] - loopPts[0][1];
    if (dx * desX + dz * desZ < 0) {
      loopPts = rotateToStartFinish([...selected.points].reverse(), circuit);
    }
  } else {
    // Fallback to shoelace area in +X=East, +Z=South coords (positive = CW, negative = CCW)
    const area = signedArea(loopPts);
    if ((circuit.racingDirection > 0 && area < 0) || (circuit.racingDirection < 0 && area > 0)) {
      loopPts = rotateToStartFinish([...selected.points].reverse(), circuit);
    }
  }

  return { points: loopPts, length: selected.length };
}

function buildDataset(circuit: CircuitDefinition, loops: StitchedLoop[]): RawCenterlineData {
  const aligned = selectAndAlignLoop(circuit, loops);
  const points = resampleClosedLoop(aligned.points, circuit.sampleStepM);
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const next = points[(i + 1) % points.length];
    total += Math.hypot(next[0] - points[i][0], next[1] - points[i][1]);
  }
  const fractions =
    circuit.sectorFractions && circuit.sectorFractions.length === circuit.sectors.length + 1
      ? circuit.sectorFractions
      : null;
  return {
    name: circuit.name,
    origin: circuit.origin,
    step: circuit.sampleStepM,
    total,
    points: points.map(([x, z]) => [x, 0, z]),
    segments: circuit.sectors.map((name, index) => ({
      name,
      s: total * (fractions ? fractions[index] : index / Math.max(1, circuit.sectors.length)),
    })),
  };
}

function extractCandidateLoops(circuit: CircuitDefinition, payload: OverpassResponse): StitchedLoop[] {
  const nodes = new Map(
    payload.elements.filter((element): element is OsmNode => element.type === 'node').map((node) => [node.id, node])
  );
  const allWays = new Map<number, OsmWay>();
  for (const el of payload.elements) {
    if (el.type === 'way') allWays.set(el.id, el);
  }

  const toProjectedWay = (way: OsmWay): ProjectedWay | null => {
    if (isExcludedWay(way.tags)) return null;
    const points = way.nodes
      .map((nodeId) => nodes.get(nodeId))
      .filter((node): node is OsmNode => Boolean(node))
      .map((node) => projectWgs84(node.lat, node.lon, circuit.origin));
    if (points.length < 2) return null;
    return { id: way.id, nodeIds: way.nodes, points, length: polylineLength(points, false), tags: way.tags ?? {} };
  };

  const loops: StitchedLoop[] = [];

  // Prefer matching circuit relations first (especially helpful for Monaco street circuit & multi-layout tracks)
  const relations = payload.elements.filter((el): el is OsmRelation => el.type === 'relation');
  for (const rel of relations) {
    const relWays: ProjectedWay[] = [];
    for (const member of rel.members) {
      if (member.type !== 'way') continue;
      if (member.role && (member.role.includes('pit') || member.role.includes('escape'))) continue;
      const w = allWays.get(member.ref);
      if (!w) continue;
      const pw = toProjectedWay(w);
      if (pw) relWays.push(pw);
    }
    if (relWays.length > 0) {
      const exact = stitchLoops(relWays, 0);
      loops.push(...(exact.length > 0 ? exact : stitchLoops(relWays, 25)));
    }
  }

  // Also stitch all raceway ways in the bbox
  const racewayWays = Array.from(allWays.values())
    .filter((way) => way.tags?.highway === 'raceway')
    .map(toProjectedWay)
    .filter((w): w is ProjectedWay => Boolean(w));
  if (racewayWays.length > 0) {
    loops.push(...stitchLoops(racewayWays));
  }

  // Fallback: if no loop matches expectedLengthM within +-3% (e.g. mixed public roads like Le Mans / Bathurst / Monaco), stitch all filtered ways
  const hasTargetLoop = loops.some(
    (loop) => Math.abs(polylineLength(loop.points, true) - circuit.expectedLengthM) / circuit.expectedLengthM <= 0.03
  );
  if (!hasTargetLoop) {
    const allFiltered = Array.from(allWays.values())
      .map(toProjectedWay)
      .filter((w): w is ProjectedWay => Boolean(w));
    if (allFiltered.length > 0) {
      loops.push(...stitchLoops(allFiltered));
    }
  }

  return loops;
}

export async function fetchCircuitOsm(circuitId: string, force = false): Promise<RawCenterlineData> {
  const paths = getArtifactPaths(circuitId);
  const circuit = paths.definition;
  if (circuit.source === 'procedural') throw new Error(`${circuit.id} uses the in-repo proving-ground arena.`);
  if (!force && fs.existsSync(paths.osm)) {
    return JSON.parse(fs.readFileSync(paths.osm, 'utf8')) as RawCenterlineData;
  }

  const rawDirectory = path.resolve('scratch/osm-raw');
  const rawFile = path.join(rawDirectory, `${circuit.id}.json`);
  let payload: OverpassResponse;

  if (!force && fs.existsSync(rawFile)) {
    payload = JSON.parse(fs.readFileSync(rawFile, 'utf8')) as OverpassResponse;
  } else {
    const [south, west, north, east] = circuit.bbox;
    const escapedName = circuit.osmQueryName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const query = `[out:json][timeout:120];(way["highway"="raceway"](${south},${west},${north},${east});relation["name"~"${escapedName}",i](${south},${west},${north},${east});relation["type"="circuit"](${south},${west},${north},${east});relation["route"="race"](${south},${west},${north},${east});relation["sport"~"motor|motorsport",i](${south},${west},${north},${east});way["name"~"${escapedName}",i]["highway"](${south},${west},${north},${east}););out body;>;out skel qt;`;
    console.log(`Fetching OSM geometry for ${circuit.id}...`);
    const endpoints = [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    ];
    let fetchedPayload: OverpassResponse | null = null;
    let lastStatus = 0;
    for (const endpoint of endpoints) {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'FullOfWaterSim/1.0' },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(45000),
        });
        if (response.ok) {
          fetchedPayload = (await response.json()) as OverpassResponse;
          if (fetchedPayload.elements && fetchedPayload.elements.length > 0) break;
        }
        lastStatus = response.status;
      } catch (err) {
        console.warn(`Overpass endpoint ${endpoint} failed for ${circuit.id}:`, err instanceof Error ? err.message : err);
      }
      await new Promise((r) => setTimeout(r, 2500));
    }
    if (!fetchedPayload || !fetchedPayload.elements) {
      throw new Error(`Overpass HTTP ${lastStatus || 'network_error'}; circuit left BLOCKED, no placeholder written.`);
    }
    payload = fetchedPayload;
    fs.mkdirSync(rawDirectory, { recursive: true });
    fs.writeFileSync(rawFile, JSON.stringify(payload, null, 2));
  }

  const loops = extractCandidateLoops(circuit, payload);
  const data = buildDataset(circuit, loops);
  fs.mkdirSync(path.dirname(paths.osm), { recursive: true });
  fs.writeFileSync(paths.osm, JSON.stringify(data, null, 2));
  console.log(`Wrote ${paths.osm}: ${data.total.toFixed(1)} m, ${data.points.length} samples.`);
  return data;
}

export async function fetchSelectedCircuit(): Promise<void> {
  await fetchCircuitOsm(getCircuitArgument(), hasFlag('force'));
}

if (process.argv[1]?.endsWith('fetch-osm.ts')) {
  fetchSelectedCircuit().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
