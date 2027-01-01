import type { AiTrack } from './ai-track';

// Cumulative clean-line time. Integrate the vehicle's acceleration as well
// as the braking envelope. Shared by drivers on the same vehicle profile.
const references = new WeakMap<AiTrack, Float64Array>();
export function referenceClock(line: AiTrack, station: number): number {
  const { nodes, step } = line;
  const n = nodes.length;
  let times = references.get(line);
  if (!times) {
    times = new Float64Array(n + 1);
    let v = nodes[0].speed;
    for (let k = 0; k < n * 2; k++) {
      const i = k % n, p = nodes[i];
      const ds = step * p.pathScale;
      const a = line.acceleration(v, p.grade, 1, 1, 1);
      const next = Math.min(nodes[(i+1)%n].speed, Math.sqrt(Math.max(1, v*v + 2*a*ds)));
      times[i+1] = times[i] + 2*ds / Math.max(2, v + next);
      v = next;
    }
    references.set(line, times);
  }
  const x = Math.min(n, Math.max(0, station / step));
  const i = Math.min(n-1, Math.floor(x));
  return times[i] + (times[i+1]-times[i]) * (x-i);
}

// One review per excursion. No strike for merely leaving the road.
// Observe moving competitors ahead at departure, then allow the driver
// to return a position or lift to give back time on the rejoin.
export class SoloLimits {
  remaining = 0;
  private elapsed = 0;
  private rejoined = 0;
  private gain = 0;
  private last = 0;
  private lastReference = 0;
  private ahead = new Set<string>();
  private passed = new Set<string>();
  private seen = new Set<string>();
  private prompted = false;

  get reviewing() { return this.elapsed > 0; }

  reset() {
    this.elapsed = this.rejoined = this.gain = 0;
    this.prompted = false;
    this.ahead.clear();
    this.passed.clear();
    this.seen.clear();
  }

  // Gap is signed race distance, including completed laps. A rival who
  // slows to a stop, pits or disappears cannot trigger a passing penalty.
  observe(id: string, gap: number, kmh: number) {
    if (kmh < 35 || !Number.isFinite(gap) || Math.abs(gap) > 250) return;
    if (!this.reviewing && gap > 2) this.ahead.add(id);
    if (!this.ahead.has(id)) return;
    this.seen.add(id);
    if (gap > 0) this.passed.delete(id);
    else if (gap < -3 && !this.rejoined) this.passed.add(id);
  }

  tick(dt: number, outside: boolean, station: number, line: AiTrack, finish = false): string {
    if (!outside && !this.reviewing) return '';
    const length = line.circuit.totalLengthM;
    const ref = referenceClock(line, station);
    if (this.reviewing) {
      const wrap = Math.round((this.last - station) / length);
      const delta = ref - this.lastReference + wrap * referenceClock(line, length);
      // Allow projection to jump across a chicane, but ignore teleports.
      if (Math.abs(station - this.last + wrap * length) > 250) {
        this.reset();
        return '';
      }
      // Conservative margin for racing line and vehicle-model differences.
      const change = delta * .95 - dt;
      this.gain += change;
    }
    this.last = station;
    this.lastReference = ref;
    this.elapsed += dt;
    for (const id of this.ahead) if (!this.seen.has(id)) {
      this.ahead.delete(id);
      this.passed.delete(id);
    }
    this.seen.clear();
    if (outside && !finish) {
      this.rejoined = 0;
      return '';
    }
    const pass = this.passed.size > 0;
    if (!pass && this.gain <= .35) {
      this.reset();
      return '';
    }
    this.rejoined += Math.min(dt, .1);
    if (!finish && this.rejoined < 3) {
      if (this.prompted) return '';
      this.prompted = true;
      return pass ? 'RETURN POSITION · 3s' : 'GIVE BACK ' + this.gain.toFixed(1) + 's · 3s';
    }
    this.remaining += 5;
    this.reset();
    return pass ? 'OFF-TRACK PASS · +5s' : 'TIME GAIN OFF TRACK · +5s';
  }
}

// Test the inside edge of each tyre against the white line. Use the actual
// vehicle footprint, including yaw, rather than a fixed centreline tolerance.
export function beyondTrack(offset: number, width: number, lateralX: number, lateralZ: number,
  wheels: readonly { hardpoint: readonly number[]; width: number }[]) {
  if (Math.abs(offset) <= width / 2) return false;
  const side = Math.sign(offset);
  for (const wheel of wheels) {
    const lat = offset + lateralX * wheel.hardpoint[0] + lateralZ * wheel.hardpoint[2];
    if (side * lat <= width / 2 + wheel.width / 2) return false;
  }
  return true;
}
