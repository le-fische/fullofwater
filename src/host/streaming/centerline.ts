import * as THREE from 'three';
import {
  CircuitRuntimeConfig,
  RawCenterlineData,
  getCircuitDefinition,
  getCircuitRuntimeConfig,
  normalizeCircuitId,
} from '../../common/circuit-registry';

export interface TrackLandmark {
  name: string;
  distanceM: number;
  elevationM: number;
  bankingDeg: number;
  trackWidthM: number;
}

export interface SplinePoint {
  distance: number;
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  normal: THREE.Vector3;
  binormal: THREE.Vector3;
  bankingRad: number;
  hasSignedBanking?: boolean;
  crownHeightM?: number;
  turnRate: number;
  trackWidth: number;
  elevation: number;
  landmark?: TrackLandmark;
}

export interface TrackProjection {
  distanceMeters: number;
  lapProgressRatio: number;
  projectedPosition: THREE.Vector3;
  distanceFromCenterlineMeters: number;
  isOffTrack: boolean;
  tangent: THREE.Vector3;
  trackHeadingRad: number;
  landmarkName: string;
}

export type RawTrackData = RawCenterlineData;

export class CircuitCenterline {
  public totalLengthM: number;
  public sampleSpacingM: number;
  public samples: SplinePoint[] = [];
  public trackName: string;
  public circuitId: string;
  private config: CircuitRuntimeConfig;

  constructor(
    trackMode: string = 'nordschleife',
    rawData?: RawCenterlineData,
    config?: CircuitRuntimeConfig
  ) {
    this.circuitId = normalizeCircuitId(trackMode);
    const definition = getCircuitDefinition(this.circuitId);
    const data = rawData;
    if (!data) {
      throw new Error(
        `Circuit ${this.circuitId} requires loaded centerline data (use loadCircuitCenterlineData / loadCircuitRuntimeAssets).`
      );
    }
    this.config = config ?? getCircuitRuntimeConfig(this.circuitId);
    this.trackName = data.name || definition.name;
    this.totalLengthM = data.total;
    this.sampleSpacingM = data.step;
    this.generateCenterlineFromDataset(data);
  }

  /**
   * Generates continuous 3D spline geometry mapping surveyed OSM coordinates and SRTM elevations.
   */
  private generateCenterlineFromDataset(data: RawTrackData): void {
    const rawCoords = data.points;
    const N = rawCoords.length;
    this.samples = [];

    // 1. Apply 8-pass Taubin zero-shrinkage curve fairing (lambda = 0.45, mu = -0.473)
    // Eliminates 5m-15m OpenStreetMap polyline vertex discretization kinks while preserving
    // corner radii and keeping vertical elevation within < 2mm of surveyed SRTM data.
    const hasSignedBanking =
      Array.isArray(data.signedBankingRad) && data.signedBankingRad.length === N;
    const fairingPasses = hasSignedBanking ? 4 : 8;

    let currPts = rawCoords.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    let nextPts = rawCoords.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const applyLaplacianStep = (factor: number) => {
      for (let i = 0; i < N; i++) {
        const pPrev = currPts[(i - 1 + N) % N];
        const pCurr = currPts[i];
        const pNext = currPts[(i + 1) % N];
        nextPts[i].set(
          pCurr.x + factor * (0.5 * (pPrev.x + pNext.x) - pCurr.x),
          hasSignedBanking ? pCurr.y : pCurr.y + factor * (0.5 * (pPrev.y + pNext.y) - pCurr.y),
          pCurr.z + factor * (0.5 * (pPrev.z + pNext.z) - pCurr.z)
        );
      }
      const tmp = currPts;
      currPts = nextPts;
      nextPts = tmp;
    };
    for (let iter = 0; iter < fairingPasses; iter++) {
      applyLaplacianStep(0.45);
      applyLaplacianStep(-0.473);
    }
    const fairedPoints = currPts;

    let cumDist = 0;
    const dists: number[] = [0];

    // Compute cumulative distance along the faired loop
    for (let i = 1; i < N; i++) {
      const pPrev = fairedPoints[i - 1];
      const pCurr = fairedPoints[i];
      const step = pCurr.distanceTo(pPrev);
      cumDist += step;
      dists.push(cumDist);
    }
    const loopClosingStep = fairedPoints[0].distanceTo(fairedPoints[N - 1]);
    const measuredTotal = cumDist + loopClosingStep;

    // Rescale dists slightly to match data.total
    const scale = this.totalLengthM / measuredTotal;

    // Dynamically locate Karussell and Mini-Karussell curvature apexes from segment markers
    const karussellSeg = data.segments.find(
      (s) => s.name.includes('Karussell') && !s.name.includes('Mini') && !s.name.includes('Kleines')
    );
    const karussellApex = karussellSeg ? karussellSeg.s + 72 : 12092;

    const miniKarussellSeg = data.segments.find(
      (s) => s.name.includes('Mini-Karussell') || s.name.includes('Kleines Karussell')
    );
    const miniKarussellApex = miniKarussellSeg ? miniKarussellSeg.s + 170 : 16977;

    for (let i = 0; i < N; i++) {
      const p = fairedPoints[i];
      const pPrev2 = fairedPoints[(i - 2 + N) % N];
      const pPrev = fairedPoints[(i - 1 + N) % N];
      const pNext = fairedPoints[(i + 1) % N];
      const pNext2 = fairedPoints[(i + 2) % N];

      const pos = p.clone();

      // 4th-order central difference for C1/C2 continuous tangents
      const tangent = new THREE.Vector3(
        (-pNext2.x + 8 * pNext.x - 8 * pPrev.x + pPrev2.x) / 12,
        (-pNext2.y + 8 * pNext.y - 8 * pPrev.y + pPrev2.y) / 12,
        (-pNext2.z + 8 * pNext.z - 8 * pPrev.z + pPrev2.z) / 12
      ).normalize();

      // Horizontal Direction & Upward Normal
      const hLen = Math.hypot(tangent.x, tangent.z) || 1e-5;
      // Driver's Right in the horizontal plane: (tz/hLen, 0, -tx/hLen)
      const hRight = new THREE.Vector3(tangent.z / hLen, 0, -tangent.x / hLen);

      // Track surface upward normal perpendicular to slope: tangent x hRight
      let normal = new THREE.Vector3().crossVectors(tangent, hRight).normalize();
      if (normal.y < 0) normal.negate();

      // Driver's Right in the plane of the track
      let binormal = new THREE.Vector3().crossVectors(normal, tangent).normalize();

      // Curvature & Banking Calculation
      // Horizontal turn rate between consecutive segments
      const segPrev = new THREE.Vector3(p.x - pPrev.x, 0, p.z - pPrev.z).normalize();
      const segNext = new THREE.Vector3(pNext.x - p.x, 0, pNext.z - p.z).normalize();
      const turnRate = segPrev.x * segNext.z - segPrev.z * segNext.x;

      const dist = dists[i] * scale;

      // Identify nearest named landmark segment
      const landmark = this.findLandmark(dist, pos.y, data.segments);

      const distToKarussellApex = Math.abs(dist - karussellApex);
      const distToMiniKarussellApex = Math.abs(dist - miniKarussellApex);
      let bankingRad = 0;
      const legacyLayout = this.circuitId === 'nordschleife' || this.circuitId === '24h';
      if (hasSignedBanking) {
        bankingRad = data.signedBankingRad![i];
      } else if (legacyLayout) {
        if (distToKarussellApex <= 75) {
          const t = Math.cos((distToKarussellApex / 75) * (Math.PI / 2));
          bankingRad = THREE.MathUtils.degToRad(33.0 * t * t);
        } else if (distToMiniKarussellApex <= 45) {
          const t = Math.cos((distToMiniKarussellApex / 45) * (Math.PI / 2));
          bankingRad = THREE.MathUtils.degToRad(22.0 * t * t);
        }
      } else {
        for (const segment of this.config.bankedSegments) {
          const distanceToApex = Math.abs(dist - segment.center);
          const rampLength = Math.max(30, segment.length / 2);
          if (distanceToApex <= rampLength) {
            const t = Math.cos((distanceToApex / rampLength) * (Math.PI / 2));
            bankingRad = Math.max(bankingRad, THREE.MathUtils.degToRad(segment.angleDeg * t * t));
          }
        }
      }

      // Apply inward bowl banking rotation around forward tangent:
      // When hasSignedBanking is true, rotate directly by signed cross-slope (+ raises +b driver-left).
      // Otherwise, legacy left-hand bends (turnRate <= 0) lower +binormal and right-hand raise +binormal.
      if (Math.abs(bankingRad) > 1e-5) {
        if (hasSignedBanking) {
          normal.applyAxisAngle(tangent, bankingRad);
        } else {
          const bankSign = turnRate > 0.001 ? 1 : -1;
          normal.applyAxisAngle(tangent, bankSign * Math.abs(bankingRad));
        }
        binormal.crossVectors(normal, tangent).normalize();
      }

      // Track width: smoothly varying with authentic satellite-verified Nürburgring widths & real 18 m Daytona oval width
      let trackWidth = this.config.trackWidthM;
      if (this.circuitId === 'gp_strecke') {
        const cosBlend = (a: number, b: number, t: number): number => {
          const c = Math.max(0, Math.min(1, t));
          return THREE.MathUtils.lerp(a, b, 0.5 * (1 - Math.cos(Math.PI * c)));
        };
        if (dist <= 620 || dist >= 4960) {
          trackWidth = 15.0; // GP Start-Ziel straight
        } else if (dist <= 680) {
          trackWidth = cosBlend(15.0, 14.5, (dist - 620) / 60);
        } else if (dist <= 1050) {
          trackWidth = 14.5; // Castrol-S
        } else if (dist <= 1120) {
          trackWidth = cosBlend(14.5, 13.5, (dist - 1050) / 70);
        } else if (dist <= 1720) {
          trackWidth = 13.5; // Mercedes-Arena
        } else if (dist <= 1800) {
          trackWidth = cosBlend(13.5, 12.5, (dist - 1720) / 80);
        } else if (dist <= 4760) {
          trackWidth = 12.5; // Ford -> Dunlop -> Schumacher-S -> Bit -> NGK
        } else {
          trackWidth = cosBlend(12.5, 14.0, (dist - 4760) / 200); // Coca-Cola Kurve
        }
      } else if (this.circuitId === 'nordschleife' || this.circuitId === '24h') {
        const ln = landmark.name;
        const isGpPortion =
          this.circuitId === '24h' && (dist <= 4250 || dist >= this.totalLengthM - 420);
        if (isGpPortion) {
          if (dist <= 620 || dist >= this.totalLengthM - 420) trackWidth = 15.0;
          else if (dist <= 950) trackWidth = 14.2; // Castrol-S -> 24h Variante entry
          else if (dist <= 1180) trackWidth = 11.5; // Variante 24h-Rennen cut
          else trackWidth = 12.5; // Ford -> Dunlop -> Schumacher-S -> NGK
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
          ln.includes('Bergwerk') ||
          ln.includes('Hohe Acht') ||
          ln.includes('Wippermann') ||
          ln.includes('Eschbach') ||
          ln.includes('Brünnchen') ||
          ln.includes('Pflanzgarten') ||
          ln.includes('Schwalbenschwanz')
        ) {
          trackWidth = 8.4; // Unforgiving narrow Eifel green-hell sections
        } else {
          trackWidth = 8.8;
        }
      } else if (this.circuitId === 'daytona') {
        const ovalBlend = (d: number): number => {
          const bands: [number, number][] = [
            [0, 650],
            [2500, 3650],
            [4450, this.totalLengthM],
          ];
          let maxW = 0;
          for (const [a, b] of bands) {
            if (d >= a && d <= b) {
              const edgeIn = Math.min(1, (d - a) / 60);
              const edgeOut = Math.min(1, (b - d) / 60);
              const w = Math.min(a === 0 ? 1 : edgeIn, b === this.totalLengthM ? 1 : edgeOut);
              if (w > maxW) maxW = w;
            }
          }
          return maxW;
        };
        trackWidth = THREE.MathUtils.lerp(this.config.trackWidthM, 18.0, ovalBlend(dist));
      } else if (this.circuitId === 'spa_francorchamps') {
        // Satellite-verified 1:1 Spa-Francorchamps widths measured from SPW Wallonia 25cm EPSG:3812 orthophotos
        const cosBlend = (a: number, b: number, t: number): number => {
          const c = Math.max(0, Math.min(1, t));
          return THREE.MathUtils.lerp(a, b, 0.5 * (1 - Math.cos(Math.PI * c)));
        };
        if (dist >= 6835 || dist <= 345) {
          trackWidth = 14.5; // F1 Start/Finish straight
        } else if (dist <= 375) {
          trackWidth = cosBlend(14.5, 15.5, (dist - 345) / 30);
        } else if (dist <= 415) {
          trackWidth = 15.5; // La Source hairpin apex
        } else if (dist <= 510) {
          trackWidth = cosBlend(15.5, 12.8, (dist - 415) / 95);
        } else if (dist <= 960) {
          trackWidth = 12.8; // Endurance descent
        } else if (dist <= 1010) {
          trackWidth = cosBlend(12.8, 12.5, (dist - 960) / 50);
        } else if (dist <= 1240) {
          trackWidth = 12.5; // Eau Rouge
        } else if (dist <= 1280) {
          trackWidth = cosBlend(12.5, 13.2, (dist - 1240) / 40);
        } else if (dist <= 1420) {
          trackWidth = 13.2; // Raidillon crest
        } else if (dist <= 1470) {
          trackWidth = cosBlend(13.2, 12.5, (dist - 1420) / 50);
        } else if (dist <= 2380) {
          trackWidth = 12.5; // Kemmel Straight
        } else if (dist <= 2420) {
          trackWidth = cosBlend(12.5, 12.2, (dist - 2380) / 40);
        } else if (dist <= 2780) {
          trackWidth = 12.2; // Les Combes & Malmedy
        } else if (dist <= 2980) {
          trackWidth = cosBlend(12.2, 12.5, (dist - 2780) / 200);
        } else if (dist <= 3030) {
          trackWidth = cosBlend(12.5, 14.2, (dist - 2980) / 50);
        } else if (dist <= 3150) {
          trackWidth = 14.2; // Bruxelles / Rivage hairpin apex
        } else if (dist <= 3210) {
          trackWidth = cosBlend(14.2, 12.2, (dist - 3150) / 60);
        } else if (dist <= 3400) {
          trackWidth = 12.2; // Speaker's Corner / No-Name
        } else if (dist <= 3740) {
          trackWidth = cosBlend(12.2, 12.5, (dist - 3400) / 340);
        } else if (dist <= 3800) {
          trackWidth = cosBlend(12.5, 13.5, (dist - 3740) / 60);
        } else if (dist <= 4120) {
          trackWidth = 13.5; // Pouhon double-left
        } else if (dist <= 4180) {
          trackWidth = cosBlend(13.5, 12.5, (dist - 4120) / 60);
        } else if (dist <= 4440) {
          trackWidth = 12.5;
        } else if (dist <= 4475) {
          trackWidth = cosBlend(12.5, 12.4, (dist - 4440) / 35);
        } else if (dist <= 4800) {
          trackWidth = 12.4; // Campus / Fagnes
        } else if (dist <= 4920) {
          trackWidth = cosBlend(12.4, 12.5, (dist - 4800) / 120);
        } else if (dist <= 4970) {
          trackWidth = cosBlend(12.5, 13.2, (dist - 4920) / 50);
        } else if (dist <= 5260) {
          trackWidth = 13.2; // Stavelot T14-T15
        } else if (dist <= 5320) {
          trackWidth = cosBlend(13.2, 12.5, (dist - 5260) / 60);
        } else if (dist <= 6640) {
          trackWidth = 12.5; // Courbe Paul Frère & Blanchimont
        } else if (dist <= 6690) {
          trackWidth = cosBlend(12.5, 13.8, (dist - 6640) / 50);
        } else if (dist <= 6735) {
          trackWidth = 13.8; // Bus Stop braking
        } else if (dist <= 6750) {
          trackWidth = cosBlend(13.8, 13.0, (dist - 6735) / 15);
        } else if (dist <= 6810) {
          trackWidth = 13.0; // Bus Stop T18-T19
        } else {
          trackWidth = cosBlend(13.0, 14.5, (dist - 6810) / 25);
        }
      } else if (this.circuitId === 'monza') {
        const cosBlend = (a: number, b: number, t: number): number => {
          const c = Math.max(0, Math.min(1, t));
          return THREE.MathUtils.lerp(a, b, 0.5 * (1 - Math.cos(Math.PI * c)));
        };
        if (dist >= 5200 || dist <= 555) trackWidth = 13.5;
        else if (dist <= 585) trackWidth = cosBlend(13.5, 14.5, (dist - 555) / 30);
        else if (dist <= 625) trackWidth = 14.5;
        else if (dist <= 655) trackWidth = cosBlend(14.5, 12.0, (dist - 625) / 30);
        else if (dist <= 705) trackWidth = 12.0;
        else if (dist <= 760) trackWidth = cosBlend(12.0, 12.5, (dist - 705) / 55);
        else if (dist <= 1760) trackWidth = 12.5;
        else if (dist <= 1795) trackWidth = cosBlend(12.5, 11.5, (dist - 1760) / 35);
        else if (dist <= 1930) trackWidth = 11.5;
        else if (dist <= 1985) trackWidth = cosBlend(11.5, 12.0, (dist - 1930) / 55);
        else if (dist <= 2130) trackWidth = 12.0;
        else if (dist <= 2165) trackWidth = cosBlend(12.0, 11.5, (dist - 2130) / 35);
        else if (dist <= 2650) trackWidth = 11.5;
        else if (dist <= 2705) trackWidth = cosBlend(11.5, 12.0, (dist - 2650) / 55);
        else if (dist <= 3890) trackWidth = 12.0;
        else if (dist <= 3950) trackWidth = cosBlend(12.0, 12.5, (dist - 3890) / 60);
        else if (dist <= 4740) trackWidth = 12.5;
        else if (dist <= 4800) trackWidth = cosBlend(12.5, 13.5, (dist - 4740) / 60);
        else trackWidth = 13.5;
      } else if (this.circuitId === 'red_bull_ring') {
        const cosBlend = (a: number, b: number, t: number): number => {
          const c = Math.max(0, Math.min(1, t));
          return THREE.MathUtils.lerp(a, b, 0.5 * (1 - Math.cos(Math.PI * c)));
        };
        if (dist >= 3950 || dist <= 285) trackWidth = 14.0;
        else if (dist <= 315) trackWidth = cosBlend(14.0, 15.0, (dist - 285) / 30);
        else if (dist <= 385) trackWidth = 15.0;
        else if (dist <= 435) trackWidth = cosBlend(15.0, 13.0, (dist - 385) / 50);
        else if (dist <= 1185) trackWidth = 13.0;
        else if (dist <= 1220) trackWidth = cosBlend(13.0, 14.5, (dist - 1185) / 35);
        else if (dist <= 1330) trackWidth = 14.5;
        else if (dist <= 1385) trackWidth = cosBlend(14.5, 12.5, (dist - 1330) / 55);
        else if (dist <= 1995) trackWidth = 12.5;
        else if (dist <= 2030) trackWidth = cosBlend(12.5, 14.0, (dist - 1995) / 35);
        else if (dist <= 2160) trackWidth = 14.0;
        else if (dist <= 2210) trackWidth = cosBlend(14.0, 12.2, (dist - 2160) / 50);
        else if (dist <= 3150) trackWidth = 12.2;
        else if (dist <= 3210) trackWidth = cosBlend(12.2, 12.5, (dist - 3150) / 60);
        else if (dist <= 3550) trackWidth = 12.5;
        else if (dist <= 3595) trackWidth = cosBlend(12.5, 13.5, (dist - 3550) / 45);
        else trackWidth = 13.5;
      }

      landmark.bankingDeg = THREE.MathUtils.radToDeg(bankingRad);
      landmark.trackWidthM = trackWidth;

      this.samples.push({
        distance: dist,
        position: pos,
        tangent,
        normal,
        binormal,
        bankingRad,
        hasSignedBanking,
        crownHeightM: hasSignedBanking ? (data.crownHeightM?.[i] ?? 0) : 0,
        turnRate,
        trackWidth,
        elevation: pos.y,
        landmark,
      });
    }

    // Moving-average smoothing pass on trackWidth to ensure smooth boundary curves
    const smoothedWidths = new Float32Array(N);
    const win = 4;
    for (let i = 0; i < N; i++) {
      let sum = 0;
      for (let w = -win; w <= win; w++) {
        sum += this.samples[(i + w + N) % N].trackWidth;
      }
      smoothedWidths[i] = sum / (win * 2 + 1);
    }
    for (let i = 0; i < N; i++) {
      this.samples[i].trackWidth = smoothedWidths[i];
      if (this.samples[i].landmark) {
        this.samples[i].landmark!.trackWidthM = smoothedWidths[i];
      }
    }
  }

  private findLandmark(
    distanceM: number,
    elevationM: number,
    segments: { name: string; s: number }[]
  ): TrackLandmark {
    if (!segments || segments.length === 0) {
      return {
        name: this.trackName,
        distanceM,
        elevationM,
        bankingDeg: 0,
        trackWidthM: 10.0,
      };
    }

    // Find segment that started most recently before distanceM
    let active = segments[0];
    for (let i = 0; i < segments.length; i++) {
      if (segments[i].s <= distanceM) {
        active = segments[i];
      } else {
        break;
      }
    }

    return {
      name: active.name,
      distanceM: active.s,
      elevationM,
      bankingDeg: 0,
      trackWidthM: 10.0,
    };
  }

  /**
   * Projects a 3D point onto the spline with local search optimization.
   * Runs in < 0.05 ms.
   */
  public projectPosition(point: THREE.Vector3, hintIndex = 0): TrackProjection {
    const total = this.samples.length;
    let bestIndex = hintIndex;
    let minDistSq = Infinity;

    // Search localized neighborhood (+-150 samples = 750m) around hint
    const searchRadius = 150;
    const startIdx = hintIndex - searchRadius;
    const endIdx = hintIndex + searchRadius;

    for (let i = startIdx; i <= endIdx; i++) {
      const idx = ((i % total) + total) % total;
      const sample = this.samples[idx];
      const distSq = sample.position.distanceToSquared(point);
      if (distSq < minDistSq) {
        minDistSq = distSq;
        bestIndex = idx;
      }
    }

    // Global scan fallback if distance is large (> 200m)
    if (minDistSq > 200 * 200) {
      for (let i = 0; i < total; i += 10) {
        const distSq = this.samples[i].position.distanceToSquared(point);
        if (distSq < minDistSq) {
          minDistSq = distSq;
          bestIndex = i;
        }
      }

      // The coarse fallback is only a hint. Resolve the nearest actual sample
      // before reporting lateral position for newly joined remote cars.

      const coarse = bestIndex;
      for (let j=-9; j<=9; j++) {
        const idx = (coarse+j+total)%total;
        const d = this.samples[idx].position.distanceToSquared(point);
        if (d < minDistSq) { minDistSq=d; bestIndex=idx; }
      }
    }
    const matched = this.samples[bestIndex];
    const offset = new THREE.Vector3().subVectors(point, matched.position);
    const lateralDist = offset.dot(matched.binormal);
    const kerbTolerance =
      this.circuitId === 'spa_francorchamps' ||
      this.circuitId === 'monza' ||
      this.circuitId === 'red_bull_ring'
        ? 1.40
        : 2.0;
    const halfWidth = matched.trackWidth / 2 + kerbTolerance;
    const isOffTrack = Math.abs(lateralDist) > halfWidth;

    return {
      distanceMeters: matched.distance,
      lapProgressRatio: matched.distance / this.totalLengthM,
      projectedPosition: matched.position.clone(),
      distanceFromCenterlineMeters: lateralDist,
      isOffTrack,
      tangent: matched.tangent.clone(),
      trackHeadingRad: Math.atan2(matched.tangent.x, matched.tangent.z),
      landmarkName: matched.landmark?.name || this.trackName,
    };
  }

  /**
   * Returns sample by index.
   */
  public getSample(index: number): SplinePoint {
    const idx = ((index % this.samples.length) + this.samples.length) % this.samples.length;
    return this.samples[idx];
  }
}

export { CircuitCenterline as NordschleifeCenterline };
