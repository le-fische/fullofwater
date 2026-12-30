import type { DriverRaceTiming } from '../../common/protocol';

export const SPA_QUALIFYING_SECONDS = 600;
// Allow for the outlap and staggered pit releases on the long circuits.
export function qualifyingSeconds(circuit:string) {
  return circuit === '24h' ? 900 : circuit === 'nordschleife' ? 780 : SPA_QUALIFYING_SECONDS;
}
export function qualifyingClearance(circuit:string) {
  return circuit === '24h' ? 720 : circuit === 'nordschleife' ? 600 : 240;
}

// Host simulation time excludes loading and solo pauses. At zero only a lap
// already in progress can improve the classification, once per driver.
export class QualifyingClock {
  elapsed = 0;
  private pending?: Map<string, number>;
  constructor(readonly duration = SPA_QUALIFYING_SECONDS, readonly clearance = 240) {}

  accepts(row: DriverRaceTiming) {
    if (!this.pending) return true;
    const laps = this.pending.get(row.peerId);
    if (laps === undefined || row.completedLaps < laps) return false;
    if (row.completedLaps > laps || !this.flying(row)) this.pending.delete(row.peerId);
    return row.completedLaps <= laps + 1;
  }

  private flying(row: DriverRaceTiming) {
    return row.isConnected && row.status === 'racing' && row.runPhase === 'PUSH' && row.isLapValid;
  }

  advance(dt: number, humans: Iterable<DriverRaceTiming>, aiOnPush: boolean) {
    this.elapsed += dt;
    if (this.elapsed < this.duration) return false;
    const rows = Array.from(humans);
    if (!this.pending) {
      this.pending = new Map();
      for (const row of rows) {
        if (this.flying(row) && row.currentLapTimeMs > (this.elapsed - this.duration) * 1000)
          this.pending.set(row.peerId, row.completedLaps);
      }
    }
    for (const row of rows) if (!row.isConnected) this.pending.delete(row.peerId);
    return (!aiOnPush && this.pending.size === 0) || this.elapsed >= this.duration + this.clearance;
  }
}
