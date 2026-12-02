import fs from 'node:fs';
import path from 'node:path';
import { TRACK_CONTENT } from '../src/common/content-registry';
import { getCircuitDefinition } from '../src/common/circuit-registry';
import { loadCircuitCenterlineData } from '../src/host/streaming/circuit-loader';

interface Point3 {
  x: number;
  y: number;
  z: number;
}

function resampleClosedPolyline(rawPoints: number[][], targetCount: number): [number, number, number][] {
  let pts: Point3[] = rawPoints
    .filter((p) => Array.isArray(p) && p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]))
    .map((p) => ({ x: p[0], y: p[1], z: p[2] }));

  const n = pts.length;
  for (let pass = 0; pass < 3; pass++) {
    for (const factor of [0.35, -0.36]) {
      const next = new Array<Point3>(n);
      for (let i = 0; i < n; i++) {
        const prev = pts[(i - 1 + n) % n];
        const curr = pts[i];
        const nxt = pts[(i + 1) % n];
        next[i] = {
          x: curr.x + factor * (0.5 * (prev.x + nxt.x) - curr.x),
          y: curr.y + factor * (0.5 * (prev.y + nxt.y) - curr.y),
          z: curr.z + factor * (0.5 * (prev.z + nxt.z) - curr.z),
        };
      }
      pts = next;
    }
  }

  const cumLen = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    cumLen[i + 1] = cumLen[i] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  const totalLen = Math.max(cumLen[n], 1e-4);

  const round1 = (v: number) => Math.round(v * 10) / 10;
  const out: [number, number, number][] = [];
  let seg = 0;
  for (let k = 0; k < targetCount; k++) {
    const s = (k / targetCount) * totalLen;
    while (seg < n - 1 && cumLen[seg + 1] < s) seg++;
    const span = Math.max(cumLen[seg + 1] - cumLen[seg], 1e-6);
    const alpha = Math.max(0, Math.min(1, (s - cumLen[seg]) / span));
    const a = pts[seg];
    const b = pts[(seg + 1) % n];
    out.push([
      round1(a.x + (b.x - a.x) * alpha),
      round1(a.y + (b.y - a.y) * alpha),
      round1(a.z + (b.z - a.z) * alpha),
    ]);
  }
  return out;
}

async function main(): Promise<void> {
  const result: Record<string, { total: number; points: [number, number, number][] }> = {};
  for (const track of TRACK_CONTENT) {
    const def = getCircuitDefinition(track.id);
    const raw = await loadCircuitCenterlineData(track.id);
    const points = resampleClosedPolyline(raw.points, 220);
    result[def.id] = {
      total: Math.round(raw.total),
      points,
    };
  }

  const outPath = path.resolve(process.cwd(), 'src/common/track-hologram-previews.json');
  fs.writeFileSync(outPath, JSON.stringify(result), 'utf8');
  const bytes = fs.statSync(outPath).size;
  console.log(`Generated ${Object.keys(result).length} track previews -> ${outPath} (${(bytes / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
