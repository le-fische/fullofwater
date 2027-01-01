import { SectorSplit, TrackMode } from '../../common/types';
import {
  TrackSectorDefinition,
  getSectorIndexAtDistance,
  getTrackSectorDefinitions,
  getTrackSectorLayout,
} from '../../common/track-sectors';

export interface CompletedLap {
  timeMs: number;
  isValid: boolean;
  recordEligible: boolean;
  sectorTimesMs: (number | null)[];
  completedAtMs: number;
}

export interface LapTelemetry {
  currentLapTimeMs: number;
  lastLapTimeMs: number | null;
  bestLapTimeMs: number | null;
  lapCount: number;
  completedLapCount: number;
  lastCompletedLap: CompletedLap | null;
  isLapValid: boolean;
  lapProgressRatio: number;
  trackDistanceM: number;
  currentSectorIndex: number;
  currentSectorName: string;
  sectors: SectorSplit[];
  sectorSplits: SectorSplit[];
  currentSectorTimesMs: (number | null)[];
  bestLapSectorTimesMs: (number | null)[];
  purpleSectorTimesMs: (number | null)[];
  liveDeltaMs: number | null;
  lastSectorDeltaMs: number | null;
  theoreticalBestLapMs: number | null;
}

export class TrackLapTimer {
  private lapStartTime: number | null = null;
  private currentLapTime = 0;
  private lastLapTime: number | null = null;
  private bestLapTime: number | null = null;
  private lapCount = 0;
  private completedLapCount = 0;
  private lastCompletedLap: CompletedLap | null = null;
  private isLapValid = true;
  private recordEligible = true;

  private prevDistance = 0;
  private prevTimeMs: number | null = null;
  private stationScale = 1;
  // Grid, out-lap and pit incidents may precede the first timed crossing.
  public flagSectorAt(stationM:number) {
    return 1+getSectorIndexAtDistance(this.sectorDefinitions,stationM*this.stationScale);
  }
  public get timingLengthM(): number { return this.totalLengthM; }
  private hasPassedHalfway = false;
  private totalLengthM = 0;
  // Spa's source stations already follow cumulative 3D arc length. Convert
  // only at the timing boundary so pits, AI and world-space triggers stay put.
  private configureDistance(length: number): void {
    const source = Math.max(100, length);
    const officialScaled =
      this.trackMode === TrackMode.SPA_FRANCORCHAMPS ||
      this.trackMode === TrackMode.GP_STRECKE ||
      this.trackMode === TrackMode.NORDSCHLEIFE ||
      this.trackMode === TrackMode.NURBURGRING_24H;
    this.totalLengthM = officialScaled
      ? getTrackSectorLayout(this.trackMode).totalLengthM : source;
    this.stationScale = this.totalLengthM / source;
  }
  private sectorDefinitions: TrackSectorDefinition[];
  private sectorCount: number;

  private currentSectorIndex = 0;
  private currentSectorTimesMs: (number | null)[] = [];
  private bestLapSectorTimesMs: (number | null)[] = [];
  private bestLapCumulativeMs: (number | null)[] = [];
  private purpleSectorTimesMs: (number | null)[] = [];
  private sectorDeltasMs: (number | null)[] = [];
  private sectorStatuses: ('pending' | 'purple' | 'green' | 'yellow')[] = [];
  private lastSectorDeltaMs: number | null = null;

  constructor(totalLengthM = 20832, private trackMode: TrackMode = TrackMode.NORDSCHLEIFE) {
    this.configureDistance(totalLengthM);
    this.sectorDefinitions = getTrackSectorDefinitions(trackMode, this.totalLengthM);
    this.sectorCount = this.sectorDefinitions.length;
    this.allocateSectorArrays();
  }

  public setTotalLength(totalLengthM: number): void {
    this.configureDistance(totalLengthM);
    this.sectorDefinitions = getTrackSectorDefinitions(this.trackMode, this.totalLengthM);
    this.sectorCount = this.sectorDefinitions.length;
    this.allocateSectorArrays();
    this.reset();
  }

  private allocateSectorArrays(): void {
    this.currentSectorTimesMs = new Array(this.sectorCount).fill(null);
    this.bestLapSectorTimesMs = new Array(this.sectorCount).fill(null);
    this.bestLapCumulativeMs = new Array(this.sectorCount).fill(null);
    this.purpleSectorTimesMs = new Array(this.sectorCount).fill(null);
    this.sectorDeltasMs = new Array(this.sectorCount).fill(null);
    this.sectorStatuses = new Array(this.sectorCount).fill('pending');
  }

  public invalidateCurrentLap(): void {
    this.isLapValid = false;
  }

  public seedReferenceBestLap(totalMs: number, sectorSplitsMs?: number[]): void {
    this.bestLapTime = totalMs;
    const hasValidSplits =
      sectorSplitsMs &&
      sectorSplitsMs.length === this.sectorCount &&
      sectorSplitsMs.every((value) => Number.isFinite(value) && value > 0);

    if (hasValidSplits) {
      this.bestLapSectorTimesMs = [...sectorSplitsMs];
    } else {
      const totalSectorDistance = this.sectorDefinitions.reduce(
        (sum, sector) => sum + (sector.endDistanceM - sector.startDistanceM),
        0
      );
      this.bestLapSectorTimesMs = this.sectorDefinitions.map((sector) =>
        totalSectorDistance > 0
          ? (totalMs * (sector.endDistanceM - sector.startDistanceM)) / totalSectorDistance
          : totalMs / Math.max(1, this.sectorCount)
      );
    }

    let cumulative = 0;
    for (let i = 0; i < this.sectorCount; i++) {
      const sectorTime = this.bestLapSectorTimesMs[i]!;
      cumulative += sectorTime;
      this.bestLapCumulativeMs[i] = cumulative;
      if (this.purpleSectorTimesMs[i] === null || sectorTime < this.purpleSectorTimesMs[i]!) {
        this.purpleSectorTimesMs[i] = sectorTime;
      }
    }
  }

  private computeLiveDeltaMs(trackDistanceM: number, currentLapTimeMs: number): number | null {
    if (
      this.bestLapTime === null ||
      this.lapStartTime === null ||
      currentLapTimeMs <= 0 ||
      this.sectorCount === 0
    ) {
      return null;
    }

    const clampedDistance = Math.max(0, Math.min(this.totalLengthM, trackDistanceM));
    const sectorIndex = getSectorIndexAtDistance(this.sectorDefinitions, clampedDistance);
    const sector = this.sectorDefinitions[sectorIndex];
    const sectorLength = Math.max(1, sector.endDistanceM - sector.startDistanceM);
    const sectorFraction = Math.max(
      0,
      Math.min(1, (clampedDistance - sector.startDistanceM) / sectorLength)
    );

    const previousCumulative =
      this.bestLapCumulativeMs[sectorIndex - 1] ??
      (this.bestLapTime * sector.startDistanceM) / this.totalLengthM;
    const nextCumulative =
      this.bestLapCumulativeMs[sectorIndex] ??
      (this.bestLapTime * sector.endDistanceM) / this.totalLengthM;
    const expectedTimeAtDistance =
      previousCumulative + (nextCumulative - previousCumulative) * sectorFraction;

    if (expectedTimeAtDistance <= 50) return null;
    return currentLapTimeMs - expectedTimeAtDistance;
  }

  private recordSectorCompletion(sectorIndex: number, elapsedLapTimeMs: number): void {
    if (sectorIndex < 0 || sectorIndex >= this.sectorCount) return;

    let previousCumulativeElapsed = 0;
    for (let i = 0; i < sectorIndex; i++) {
      previousCumulativeElapsed += this.currentSectorTimesMs[i] ?? 0;
    }

    const sectorDurationMs = Math.max(1, elapsedLapTimeMs - previousCumulativeElapsed);
    this.currentSectorTimesMs[sectorIndex] = sectorDurationMs;

    const referenceBestSector = this.bestLapSectorTimesMs[sectorIndex];
    const referencePurpleSector = this.purpleSectorTimesMs[sectorIndex];

    if (referenceBestSector !== null) {
      const delta = sectorDurationMs - referenceBestSector;
      this.sectorDeltasMs[sectorIndex] = delta;
      this.lastSectorDeltaMs = delta;
    } else {
      this.sectorDeltasMs[sectorIndex] = 0;
      this.lastSectorDeltaMs = 0;
    }

    if (this.isLapValid && this.recordEligible) {
      if (referencePurpleSector === null || sectorDurationMs <= referencePurpleSector) {
        this.purpleSectorTimesMs[sectorIndex] = sectorDurationMs;
        this.sectorStatuses[sectorIndex] = 'purple';
      } else if (referenceBestSector !== null && sectorDurationMs <= referenceBestSector) {
        this.sectorStatuses[sectorIndex] = 'green';
      } else {
        this.sectorStatuses[sectorIndex] = 'yellow';
      }
    } else {
      this.sectorStatuses[sectorIndex] =
        referenceBestSector !== null && sectorDurationMs <= referenceBestSector ? 'green' : 'yellow';
    }
  }

  public update(trackDistanceM: number, isOffTrack: boolean, nowMs = performance.now(), raceRunoff = false): LapTelemetry {
    trackDistanceM *= this.stationScale;
    const elapsed = this.prevTimeMs === null ? 0 : nowMs - this.prevTimeMs;
    const advance = trackDistanceM - this.prevDistance;
    const span = advance < 0 ? this.totalLengthM + advance : advance;
    // Interpolate ordinary forward crossings only. Never interpolate a reset.
    const interpolate = (
      this.trackMode === TrackMode.SPA_FRANCORCHAMPS ||
      this.trackMode === TrackMode.GP_STRECKE ||
      this.trackMode === TrackMode.NORDSCHLEIFE ||
      this.trackMode === TrackMode.NURBURGRING_24H
    ) && elapsed > 0 && elapsed <= 250 && span > 0 && span <= 0.13 * elapsed + 0.5;
    const crossingMs = interpolate && advance < 0 ? nowMs - elapsed * trackDistanceM / span : nowMs;
    this.prevTimeMs = nowMs;
    if (raceRunoff) this.recordEligible = false;
    if (isOffTrack && this.lapStartTime !== null) {
      this.isLapValid = false;
    }

    const newSectorIndex = getSectorIndexAtDistance(this.sectorDefinitions, trackDistanceM);

    const startGateThreshold = Math.min(250, this.totalLengthM * 0.1);
    const outLapGateThreshold = Math.min(400, this.totalLengthM * 0.15);
    const crossedStartLineFromOutLap =
      this.prevDistance > this.totalLengthM - outLapGateThreshold &&
      trackDistanceM < startGateThreshold;

    if (
      this.sectorCount > 0 &&
      this.lapStartTime === null &&
      (crossedStartLineFromOutLap ||
        (trackDistanceM > 10 && trackDistanceM < startGateThreshold))
    ) {
      this.lapStartTime = crossingMs;
      this.lapCount = 1;
      this.isLapValid = !isOffTrack;
      this.recordEligible = !raceRunoff;
      this.hasPassedHalfway = false;
      this.currentSectorIndex = 0;
      this.currentSectorTimesMs.fill(null);
      this.sectorDeltasMs.fill(null);
      this.sectorStatuses.fill('pending');
      this.lastSectorDeltaMs = null;
    }

    if (this.lapStartTime !== null) {
      this.currentLapTime = nowMs - this.lapStartTime;

      if (
        newSectorIndex > this.currentSectorIndex &&
        newSectorIndex - this.currentSectorIndex <= Math.max(4, this.sectorCount)
      ) {
        const steps = newSectorIndex - this.currentSectorIndex;
        let previousCumulative = 0;
        for (let i = 0; i < this.currentSectorIndex; i++) {
          previousCumulative += this.currentSectorTimesMs[i] ?? 0;
        }
        const totalSpanMs = Math.max(1, this.currentLapTime - previousCumulative);
        const perStepMs = totalSpanMs / steps;

        for (let step = 0; step < steps; step++) {
          const sectorIndex = this.currentSectorIndex + step;
          const gate = this.sectorDefinitions[sectorIndex].endDistanceM;
          const split = interpolate && advance > 0 && this.prevDistance <= gate && gate <= trackDistanceM
            ? this.currentLapTime - elapsed * (trackDistanceM - gate) / span
            : previousCumulative + perStepMs * (step + 1);
          this.recordSectorCompletion(sectorIndex, split);
        }
        this.currentSectorIndex = newSectorIndex;
      }
    }

    if (trackDistanceM > this.totalLengthM * 0.45 && trackDistanceM < this.totalLengthM * 0.75) {
      this.hasPassedHalfway = true;
    }

    const finishGateThreshold = Math.min(400, this.totalLengthM * 0.15);
    const crossedFinishLine =
      this.prevDistance > this.totalLengthM - finishGateThreshold &&
      trackDistanceM < finishGateThreshold;

    if (crossedFinishLine && this.hasPassedHalfway && this.lapStartTime !== null) {
      this.lastLapTime = crossingMs - this.lapStartTime;
      const completedLapValidity = this.isLapValid;

      let previousCumulative = 0;
      let firstMissingSector = -1;
      for (let i = 0; i < this.sectorCount; i++) {
        const sectorTime = this.currentSectorTimesMs[i];
        if (sectorTime === null) {
          if (firstMissingSector === -1) firstMissingSector = i;
        } else {
          previousCumulative += sectorTime;
        }
      }

      if (firstMissingSector !== -1) {
        const remainingMs = Math.max(1, this.lastLapTime - previousCumulative);
        const remainingDistance = Math.max(
          1,
          this.totalLengthM - this.sectorDefinitions[firstMissingSector].startDistanceM
        );
        let completedDistance = 0;
        for (let i = firstMissingSector; i < this.sectorCount; i++) {
          const sector = this.sectorDefinitions[i];
          completedDistance += sector.endDistanceM - sector.startDistanceM;
          this.recordSectorCompletion(
            i,
            previousCumulative + remainingMs * (completedDistance / remainingDistance)
          );
        }
      }

      if (this.isLapValid && this.recordEligible) {
        if (this.bestLapTime === null || this.lastLapTime < this.bestLapTime) {
          this.bestLapTime = this.lastLapTime;
          this.bestLapSectorTimesMs = [...this.currentSectorTimesMs];

          let cumulative = 0;
          for (let i = 0; i < this.sectorCount; i++) {
            const sector = this.sectorDefinitions[i];
            const sectorDistance = sector.endDistanceM - sector.startDistanceM;
            const sectorTime =
              this.bestLapSectorTimesMs[i] ??
              (this.bestLapTime * sectorDistance) / this.totalLengthM;
            cumulative += sectorTime;
            this.bestLapCumulativeMs[i] = cumulative;
          }
        }
      }

      this.completedLapCount++;
      this.lastCompletedLap = {
        timeMs: this.lastLapTime,
        isValid: completedLapValidity,
        recordEligible: completedLapValidity && this.recordEligible,
        sectorTimesMs: [...this.currentSectorTimesMs],
        completedAtMs: crossingMs,
      };

      this.lapCount++;
      this.lapStartTime = crossingMs;
      this.currentLapTime = nowMs - crossingMs;
      this.isLapValid = !isOffTrack;
      this.recordEligible = !raceRunoff;
      this.hasPassedHalfway = false;
      this.currentSectorIndex = 0;
      this.currentSectorTimesMs.fill(null);
      this.sectorDeltasMs.fill(null);
      this.sectorStatuses.fill('pending');
      this.lastSectorDeltaMs = null;
    }

    this.prevDistance = trackDistanceM;
    const liveDeltaMs = this.computeLiveDeltaMs(trackDistanceM, this.currentLapTime);

    const sectors: SectorSplit[] = [];
    let theoreticalBest: number | null = 0;
    for (let i = 0; i < this.sectorCount; i++) {
      const purpleSectorTime = this.purpleSectorTimesMs[i];
      if (purpleSectorTime === null) {
        theoreticalBest = null;
      } else if (theoreticalBest !== null) {
        theoreticalBest += purpleSectorTime;
      }

      sectors.push({
        sectorIndex: i,
        sectorName: `S${i + 1} · ${this.sectorDefinitions[i].name}`,
        currentMs: this.currentSectorTimesMs[i],
        bestMs: this.bestLapSectorTimesMs[i],
        sessionBestMs: purpleSectorTime,
        deltaMs: this.sectorDeltasMs[i],
        status: this.sectorStatuses[i],
      });
    }

    return {
      currentLapTimeMs: this.currentLapTime,
      lastLapTimeMs: this.lastLapTime,
      bestLapTimeMs: this.bestLapTime,
      lapCount: this.lapCount,
      completedLapCount: this.completedLapCount,
      lastCompletedLap: this.lastCompletedLap,
      isLapValid: this.isLapValid,
      lapProgressRatio: Math.min(1, Math.max(0, trackDistanceM / this.totalLengthM)),
      trackDistanceM,
      currentSectorIndex: this.currentSectorIndex,
      currentSectorName: this.sectorDefinitions[this.currentSectorIndex]
        ? `S${this.currentSectorIndex + 1} · ${this.sectorDefinitions[this.currentSectorIndex].name}`
        : '—',
      sectors,
      sectorSplits: sectors,
      currentSectorTimesMs: [...this.currentSectorTimesMs],
      bestLapSectorTimesMs: [...this.bestLapSectorTimesMs],
      purpleSectorTimesMs: [...this.purpleSectorTimesMs],
      liveDeltaMs,
      lastSectorDeltaMs: this.lastSectorDeltaMs,
      theoreticalBestLapMs: theoreticalBest,
    };
  }

  public reset(): void {
    this.lapStartTime = null;
    this.currentLapTime = 0;
    this.lastLapTime = null;
    this.bestLapTime = null;
    this.lapCount = 0;
    this.completedLapCount = 0;
    this.lastCompletedLap = null;
    this.isLapValid = true;
    this.recordEligible = true;
    this.hasPassedHalfway = false;
    this.prevDistance = 0;
    this.prevTimeMs = null;
    this.currentSectorIndex = 0;
    this.currentSectorTimesMs.fill(null);
    this.bestLapSectorTimesMs.fill(null);
    this.bestLapCumulativeMs.fill(null);
    this.purpleSectorTimesMs.fill(null);
    this.sectorDeltasMs.fill(null);
    this.sectorStatuses.fill('pending');
    this.lastSectorDeltaMs = null;
  }
}
