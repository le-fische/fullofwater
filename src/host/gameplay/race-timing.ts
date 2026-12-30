import { validDamage } from './race-control';
import {
  DriverRaceTiming,
  DriverRaceTimingUpdate,
  RaceTimingMode,
  RaceTimingSnapshot,
  RaceTimingStatus,
} from '../../common/protocol';

export interface RaceTimingIdentity {
  peerId: string;
  driverTag: string;
  carNumber: string;
  liveryIndex: number;
}

function nonNegativeOrNull(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value > 0 ? value : null;
}

export function sanitizeTimingUpdate(update: DriverRaceTimingUpdate): DriverRaceTimingUpdate {
  const status: RaceTimingStatus =
    update.status === 'finished' || update.status === 'dnf' ? update.status : 'racing';
  return {
    penaltySeconds: Math.min(3600, Math.max(0, Math.floor(Number.isFinite(update.penaltySeconds) ? update.penaltySeconds! : 0))),
    damageCode: validDamage(update.damageCode ?? 0) ? update.damageCode ?? 0 : 0,
    cautionSector: Number.isInteger(update.cautionSector) && update.cautionSector!>=1 && update.cautionSector!<=10 ? update.cautionSector : 0,
    completedLaps: Math.max(0, Math.floor(Number.isFinite(update.completedLaps) ? update.completedLaps : 0)),
    currentLapTimeMs: Math.max(0, Number.isFinite(update.currentLapTimeMs) ? update.currentLapTimeMs : 0),
    lastLapTimeMs: nonNegativeOrNull(update.lastLapTimeMs),
    bestLapTimeMs: nonNegativeOrNull(update.bestLapTimeMs),
    totalRaceTimeMs: status === 'dnf' ? null : nonNegativeOrNull(update.totalRaceTimeMs),
    lapProgressRatio: Number.isFinite(update.lapProgressRatio)
      ? Math.max(0, Math.min(1, update.lapProgressRatio))
      : 0,
    currentSectorIndex:
      update.currentSectorIndex === null || update.currentSectorIndex === undefined
        ? null
        : Number.isFinite(update.currentSectorIndex)
        ? Math.max(0, Math.floor(update.currentSectorIndex))
        : null,
    runPhase: update.runPhase && ['PIT','OUT','PUSH','IN'].includes(update.runPhase) ? update.runPhase : undefined,
    isLapValid: Boolean(update.isLapValid),
    status,
    updatedAtMs: Number.isFinite(update.updatedAtMs) ? update.updatedAtMs : Date.now(),
  };
}

export function createDriverRaceTiming(identity: RaceTimingIdentity): DriverRaceTiming {
  return {
    ...identity,
    completedLaps: 0,
    currentLapTimeMs: 0,
    lastLapTimeMs: null,
    bestLapTimeMs: null,
    totalRaceTimeMs: null,
    lapProgressRatio: 0,
    currentSectorIndex: null,
    isLapValid: true,
    status: 'racing',
    updatedAtMs: Date.now(),
    isConnected: true,
    finishPosition: null,
    gapToLeaderMs: null,
    intervalMs: null,
  };
}

export function mergeTimingUpdate(
  current: DriverRaceTiming,
  update: DriverRaceTimingUpdate,
  isConnected = true
): DriverRaceTiming {
  const sanitized = sanitizeTimingUpdate(update);
  return {
    ...current,
    ...sanitized,
    // Unordered telemetry can arrive after a newer penalty report.
    penaltySeconds:Math.max(current.penaltySeconds ?? 0,sanitized.penaltySeconds ?? 0),
    isConnected,
    finishPosition: sanitized.status === 'finished' ? current.finishPosition : null,
    gapToLeaderMs: null,
    intervalMs: null,
  };
}

// Keep raw elapsed time in the protocol. Snapshots may be rebuilt with the
// AI field repeatedly and must never accumulate the same penalty twice.
export function classifiedTime(entry:DriverRaceTiming) {
  return entry.totalRaceTimeMs===null ? null : entry.totalRaceTimeMs+(entry.penaltySeconds ?? 0)*1000;
}

function compareRaceEntries(a: DriverRaceTiming, b: DriverRaceTiming): number {
  const statusRank: Record<RaceTimingStatus, number> = { finished: 0, racing: 1, dnf: 2 };
  if (statusRank[a.status] !== statusRank[b.status]) {
    return statusRank[a.status] - statusRank[b.status];
  }
  if (a.status === 'finished') {
    return b.completedLaps-a.completedLaps || (classifiedTime(a) ?? Infinity) - (classifiedTime(b) ?? Infinity);
  }
  if (a.status === 'dnf') {
    return b.completedLaps - a.completedLaps;
  }
  if (a.completedLaps !== b.completedLaps) {
    return b.completedLaps - a.completedLaps;
  }
  if (a.lapProgressRatio !== b.lapProgressRatio) {
    return b.lapProgressRatio - a.lapProgressRatio;
  }
  if (a.bestLapTimeMs !== null || b.bestLapTimeMs !== null) {
    if (a.bestLapTimeMs === null) return 1;
    if (b.bestLapTimeMs === null) return -1;
    if (a.bestLapTimeMs !== b.bestLapTimeMs) return a.bestLapTimeMs - b.bestLapTimeMs;
  }
  return (a.totalRaceTimeMs ?? Infinity) - (b.totalRaceTimeMs ?? Infinity);
}

function compareQualifyingEntries(a: DriverRaceTiming, b: DriverRaceTiming): number {
  if (a.status === 'dnf' || b.status === 'dnf') {
    if (a.status !== b.status) return a.status === 'dnf' ? 1 : -1;
    return b.completedLaps - a.completedLaps;
  }
  if (a.bestLapTimeMs !== null || b.bestLapTimeMs !== null) {
    if (a.bestLapTimeMs === null) return 1;
    if (b.bestLapTimeMs === null) return -1;
    if (a.bestLapTimeMs !== b.bestLapTimeMs) return a.bestLapTimeMs - b.bestLapTimeMs;
  }
  if (a.completedLaps !== b.completedLaps) {
    return b.completedLaps - a.completedLaps;
  }
  return (a.totalRaceTimeMs ?? Infinity) - (b.totalRaceTimeMs ?? Infinity);
}

export function buildRaceTimingSnapshot(
  entries: Iterable<DriverRaceTiming>,
  sessionId: string,
  mode: RaceTimingMode,
  totalLaps: number,
  isFinal: boolean,
  nowMs = Date.now(),
  sessionElapsedMs = 0
): RaceTimingSnapshot {
  const standings: DriverRaceTiming[] = Array.from(entries, (entry) => ({
    ...entry,
    status: isFinal && mode === 'race' && entry.status === 'racing' ? 'dnf' as const : entry.status,
    totalRaceTimeMs: isFinal && mode === 'race' && entry.status === 'racing' ? null : entry.totalRaceTimeMs,
    finishPosition: null,
    gapToLeaderMs: null,
    intervalMs: null,
  }));

  standings.sort(mode === 'qualifying' ? compareQualifyingEntries : compareRaceEntries);
  standings.forEach((entry, index) => {
    entry.finishPosition = index + 1;
  });

  let overallFastestLapMs: number | null = null;
  let overallFastestLapPeerId: string | null = null;
  for (const entry of standings) {
    if (entry.bestLapTimeMs === null) continue;
    if (overallFastestLapMs === null || entry.bestLapTimeMs < overallFastestLapMs) {
      overallFastestLapMs = entry.bestLapTimeMs;
      overallFastestLapPeerId = entry.peerId;
    }
  }

  for (let i = 0; i < standings.length; i++) {
    const entry = standings[i];
    const leader = standings[0];
    const previous = standings[i - 1];
    const reference = mode === 'qualifying'
      ? entry.bestLapTimeMs
      : classifiedTime(entry);
    const leaderReference = mode === 'qualifying'
      ? leader.bestLapTimeMs
      : classifiedTime(leader);
    const previousReference = mode === 'qualifying'
      ? previous?.bestLapTimeMs ?? null
      : previous ? classifiedTime(previous) : null;

    if (i > 0 && reference !== null && leaderReference !== null && (mode === 'qualifying' || entry.completedLaps === leader.completedLaps)) {
      entry.gapToLeaderMs = Math.max(0, reference - leaderReference);
    }
    if (previous && reference !== null && previousReference !== null && (mode === 'qualifying' || entry.completedLaps === previous.completedLaps)) {
      entry.intervalMs = Math.max(0, reference - previousReference);
    }
  }

  return {
    sessionId,
    mode,
    totalLaps: Math.max(1, Math.floor(totalLaps)),
    updatedAtMs: nowMs,
    sessionElapsedMs: Math.max(0, Number.isFinite(sessionElapsedMs) ? sessionElapsedMs : 0),
    isFinal,
    standings,
    overallFastestLapMs,
    overallFastestLapPeerId,
  };
}

export function shouldFinalizeTiming(
  entries: Iterable<DriverRaceTiming>,
  mode: RaceTimingMode,
  totalLaps: number,
  startedAtMs: number,
  firstFinishAtMs: number | null,
  nowMs: number,
  qualifyingTimeLimitMs = 6 * 60 * 1000
): boolean {
  const active = Array.from(entries).filter((entry) => entry.isConnected && entry.status !== 'dnf');
  if (active.length === 0) return false;

  if (mode === 'qualifying') {
    return active.every((entry) => entry.completedLaps >= totalLaps) || nowMs - startedAtMs >= qualifyingTimeLimitMs;
  }

  if (active.every((entry) => entry.status === 'finished')) return true;
  return firstFinishAtMs !== null && nowMs - firstFinishAtMs >= 90 * 1000;
}

export type RelativeLapRelation = 'self' | 'same' | 'ahead_lap' | 'behind_lap';

export interface RelativeTimingRow {
  peerId: string;
  driverTag: string;
  carNumber: string;
  position: number;
  signedGapSec: number;
  relation: RelativeLapRelation;
  isConnected: boolean;
}

export function buildRelativeStandings(
  snapshot: RaceTimingSnapshot | null | undefined,
  localPeerId: string | undefined,
  trackLengthM = 5000,
  maxAhead = 2,
  maxBehind = 2
): RelativeTimingRow[] {
  if (!snapshot || !localPeerId || snapshot.standings.length <= 1) return [];
  const local = snapshot.standings.find((entry) => entry.peerId === localPeerId);
  if (!local) return [];

  const safeTrackLengthM = Math.max(500, trackLengthM);
  const referenceLapSec =
    snapshot.overallFastestLapMs !== null && snapshot.overallFastestLapMs > 10_000
      ? snapshot.overallFastestLapMs / 1000
      : Math.max(25, safeTrackLengthM / 48);

  const localTotalProgress = local.completedLaps + local.lapProgressRatio;
  const ahead: RelativeTimingRow[] = [];
  const behind: RelativeTimingRow[] = [];

  for (let i = 0; i < snapshot.standings.length; i++) {
    const entry = snapshot.standings[i];
    if (entry.peerId === localPeerId || entry.status === 'dnf') continue;

    // Wrapped signed track fraction in (-0.5, +0.5]: > 0 means ahead on track, < 0 behind
    let deltaRatio = ((entry.lapProgressRatio - local.lapProgressRatio + 1.5) % 1) - 0.5;
    if (deltaRatio <= -0.5) deltaRatio += 1;

    const entryTotalProgress = entry.completedLaps + entry.lapProgressRatio;
    const progressDiff = entryTotalProgress - localTotalProgress;
    const relation: RelativeLapRelation =
      progressDiff >= 0.5 ? 'ahead_lap' : progressDiff <= -0.5 ? 'behind_lap' : 'same';

    const row: RelativeTimingRow = {
      peerId: entry.peerId,
      driverTag: entry.driverTag,
      carNumber: entry.carNumber,
      position: entry.classPosition ?? entry.finishPosition ?? i + 1,
      signedGapSec: deltaRatio * referenceLapSec,
      relation,
      isConnected: entry.isConnected,
    };

    if (deltaRatio >= 0) {
      ahead.push(row);
    } else {
      behind.push(row);
    }
  }

  // Ahead: take closest N, order furthest-to-closest from top down toward player
  ahead.sort((a, b) => a.signedGapSec - b.signedGapSec);
  const pickedAhead = ahead.slice(0, maxAhead).reverse();

  // Behind: closest-to-furthest (e.g. -0.4s then -2.1s)
  behind.sort((a, b) => b.signedGapSec - a.signedGapSec);
  const pickedBehind = behind.slice(0, maxBehind);

  const localRow: RelativeTimingRow = {
    peerId: local.peerId,
    driverTag: local.driverTag,
    carNumber: local.carNumber,
    position: local.classPosition ?? local.finishPosition ?? snapshot.standings.indexOf(local) + 1,
    signedGapSec: 0,
    relation: 'self',
    isConnected: local.isConnected,
  };

  return [...pickedAhead, localRow, ...pickedBehind];
}

export function createTimingSessionId(): string {
  const randomId = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 12);
  if (randomId) return `RACE-${randomId.toUpperCase()}`;
  return `RACE-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
}

export function formatRaceTimeMs(ms: number | null | undefined, precision = 3): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) {
    return precision === 3 ? '--:--.---' : '--:--.--';
  }
  const factor = 10 ** precision;
  const rounded = Math.round(ms * factor) / factor;
  const totalSeconds = rounded / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  const fraction = Math.floor((rounded % 1000) * factor / 1000);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(fraction).padStart(precision, '0')}`;
}
