import { buildBarrierStrips } from '../physics/barrier-strips';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { SplinePoint } from '../streaming/centerline';
import {
  isDistanceInWrappedRange,
  type CircuitFeatures,
  type CircuitPitLaneConfig,
  type NightLightingMode,
} from '../../common/circuit-features';
import { mergeStaticGroupByMaterial } from './geometry-batching';
import {
  assignPlayerGarageIndex,
  buildModularBarrierZones,
  buildModularPitComplex,
  buildPhase2TrackMarkingsAndSpecialKerbs,
  createAtlasNumberPlaneGeometry,
  createNumberPlateAtlasMaterial,
  type GarageBaySpec,
  type ModularOrientationAudit,
  type Phase2TrackDetailStats,
  type Phase3BarrierStats,
} from './modular-trackside-assets';

export interface SponsorBridgeDef {
  name: string;
  distanceM: number;
  sponsorText: string;
  brandColor: number;
  textColor: string;
  widthM?: number;
  heightClearanceM?: number;
}

export type BrakingMarkerStyle =
  | 'none'
  | 'fia_metric'
  | 'us_feet'
  | 'sparse_metric'
  | 'street_metric';

export interface CircuitBrakingMarkerProfile {
  style: BrakingMarkerStyle;
  unit: 'm' | 'ft';
  minDeltaVMs: number;
  lateralExtraM: number;
  boardWidthM: number;
  boardHeightM: number;
  allowedDistanceRanges?: Array<[number, number]>;
}

export interface BrakingMarkerPlacement {
  zoneIndex: number;
  cornerApexDistM: number;
  turnInDistM: number;
  boardDistM: number;
  distanceLabelM: number;
  unit: 'm' | 'ft';
  side: -1 | 1; // -1 = left outside, +1 = right outside
  cornerSpeedMs: number;
  approachSpeedMs: number;
}

const US_FEET_CIRCUITS = new Set([
  'laguna_seca',
  'watkins_glen',
  'road_america',
  'road_atlanta',
  'sebring',
  'daytona',
]);

const NO_MARKER_CIRCUITS = new Set(['nordschleife', 'proving_ground']);

export function getCircuitBrakingMarkerProfile(circuitId: string): CircuitBrakingMarkerProfile {
  const id = (circuitId || '').toLowerCase();
  if (NO_MARKER_CIRCUITS.has(id)) {
    return {
      style: 'none',
      unit: 'm',
      minDeltaVMs: Infinity,
      lateralExtraM: 2.35,
      boardWidthM: 1.15,
      boardHeightM: 0.85,
    };
  }
  if (id === '24h') {
    return {
      style: 'fia_metric',
      unit: 'm',
      minDeltaVMs: 11,
      lateralExtraM: 2.35,
      boardWidthM: 1.15,
      boardHeightM: 0.85,
      // 24h combines GP-Strecke (boards present) with Nordschleife forest (no boards)
      allowedDistanceRanges: [
        [0, 4210],
        [24800, 26000],
      ],
    };
  }
  if (US_FEET_CIRCUITS.has(id)) {
    return {
      style: 'us_feet',
      unit: 'ft',
      minDeltaVMs: 11,
      lateralExtraM: 2.35,
      boardWidthM: 1.15,
      boardHeightM: 0.85,
    };
  }
  if (id === 'bathurst') {
    return {
      style: 'sparse_metric',
      unit: 'm',
      minDeltaVMs: 22,
      lateralExtraM: 2.25,
      boardWidthM: 1.15,
      boardHeightM: 0.85,
    };
  }
  if (id === 'monaco') {
    return {
      style: 'street_metric',
      unit: 'm',
      minDeltaVMs: 12,
      lateralExtraM: 1.45,
      boardWidthM: 0.90,
      boardHeightM: 0.65,
    };
  }
  return {
    style: 'fia_metric',
    unit: 'm',
    minDeltaVMs: 11,
    lateralExtraM: 2.35,
    boardWidthM: 1.15,
    boardHeightM: 0.85,
  };
}

function isDistanceInAllowedRanges(
  distanceM: number,
  ranges?: Array<[number, number]>
): boolean {
  if (!ranges || ranges.length === 0) return true;
  return ranges.some(([startM, endM]) => distanceM >= startM && distanceM <= endM);
}

export interface ExplicitBrakingZoneSpec {
  apexDistM: number;
  turnInDistM: number;
  side: -1 | 1; // -1 = driver left outside, +1 = driver right outside
  labels: number[];
  cornerSpeedMs: number;
  approachSpeedMs: number;
}

const EXPLICIT_BRAKING_ZONES: Record<string, ExplicitBrakingZoneSpec[]> = {
  // 1:1 FIA Grade 1 braking zones for Circuit de Spa-Francorchamps (zero boards at flat-out Eau Rouge, Raidillon, Blanchimont)
  spa_francorchamps: [
    { apexDistM: 400, turnInDistM: 355, side: -1, labels: [150, 100, 50], cornerSpeedMs: 18, approachSpeedMs: 72 },   // T1 La Source
    { apexDistM: 2435, turnInDistM: 2385, side: -1, labels: [200, 150, 100, 50], cornerSpeedMs: 28, approachSpeedMs: 88 }, // T5 Les Combes
    { apexDistM: 3060, turnInDistM: 2980, side: -1, labels: [150, 100, 50], cornerSpeedMs: 24, approachSpeedMs: 68 }, // T8 Bruxelles / Rivage
    { apexDistM: 3305, turnInDistM: 3255, side: 1, labels: [100, 50], cornerSpeedMs: 34, approachSpeedMs: 58 },      // T9 Speaker's Corner / No-Name
    { apexDistM: 3815, turnInDistM: 3770, side: 1, labels: [150, 100, 50], cornerSpeedMs: 42, approachSpeedMs: 74 }, // T10 Pouhon
    { apexDistM: 4505, turnInDistM: 4445, side: -1, labels: [150, 100, 50], cornerSpeedMs: 32, approachSpeedMs: 71 }, // T12 Campus / Fagnes
    { apexDistM: 4965, turnInDistM: 4905, side: -1, labels: [150, 100, 50], cornerSpeedMs: 30, approachSpeedMs: 68 }, // T14 Stavelot
    { apexDistM: 6745, turnInDistM: 6710, side: -1, labels: [200, 150, 100, 50], cornerSpeedMs: 17, approachSpeedMs: 85 }, // T18 Bus Stop Chicane
  ],
  // 1:1 FIA Grade 1 braking zones for Autodromo Nazionale Monza (6 zones / 22 boards)
  monza: [
    { apexDistM: 625, turnInDistM: 595, side: -1, labels: [200, 150, 100, 50], cornerSpeedMs: 20, approachSpeedMs: 95 },  // T1 Variante del Rettifilo
    { apexDistM: 1840, turnInDistM: 1810, side: 1, labels: [200, 150, 100, 50], cornerSpeedMs: 25, approachSpeedMs: 92 }, // T4 Variante della Roggia
    { apexDistM: 2215, turnInDistM: 2175, side: -1, labels: [150, 100, 50], cornerSpeedMs: 42, approachSpeedMs: 74 },     // T6 Lesmo 1
    { apexDistM: 2575, turnInDistM: 2530, side: -1, labels: [150, 100, 50], cornerSpeedMs: 38, approachSpeedMs: 72 },     // T7 Lesmo 2
    { apexDistM: 3650, turnInDistM: 3610, side: 1, labels: [200, 150, 100, 50], cornerSpeedMs: 46, approachSpeedMs: 90 }, // T8 Variante Ascari
    { apexDistM: 4830, turnInDistM: 4780, side: -1, labels: [200, 150, 100, 50], cornerSpeedMs: 52, approachSpeedMs: 92 }, // T11 Curva Alboreto / Parabolica
  ],
  // 1:1 FIA Grade 1 braking zones for Red Bull Ring Spielberg (6 zones / 20 boards)
  red_bull_ring: [
    { apexDistM: 330, turnInDistM: 295, side: -1, labels: [150, 100, 50], cornerSpeedMs: 28, approachSpeedMs: 88 },       // T1 Niki Lauda Kurve
    { apexDistM: 1270, turnInDistM: 1235, side: -1, labels: [200, 150, 100, 50], cornerSpeedMs: 18, approachSpeedMs: 90 }, // T3 Remus
    { apexDistM: 2075, turnInDistM: 2040, side: -1, labels: [200, 150, 100, 50], cornerSpeedMs: 26, approachSpeedMs: 86 }, // T4 Schlossgold
    { apexDistM: 2545, turnInDistM: 2505, side: 1, labels: [150, 100, 50], cornerSpeedMs: 46, approachSpeedMs: 72 },      // T6 Rauch
    { apexDistM: 2900, turnInDistM: 2860, side: 1, labels: [150, 100, 50], cornerSpeedMs: 52, approachSpeedMs: 74 },      // T7 Würth Kurve
    { apexDistM: 3625, turnInDistM: 3585, side: -1, labels: [150, 100, 50], cornerSpeedMs: 55, approachSpeedMs: 82 },     // T9 Rindt
  ],
  // 1:1 FIA Grade 1 braking zones for Nürburgring GP-Strecke (5.148 km official)
  gp_strecke: [
    { apexDistM: 655, turnInDistM: 615, side: -1, labels: [200, 150, 100, 50], cornerSpeedMs: 21, approachSpeedMs: 74 },    // T1 Castrol-S
    { apexDistM: 1514, turnInDistM: 1475, side: 1, labels: [100, 50], cornerSpeedMs: 23, approachSpeedMs: 52 },             // T3 Mercedes-Arena
    { apexDistM: 1826, turnInDistM: 1790, side: -1, labels: [100, 50], cornerSpeedMs: 26, approachSpeedMs: 54 },            // T6 Ford-Kurve
    { apexDistM: 2363, turnInDistM: 2320, side: -1, labels: [150, 100, 50], cornerSpeedMs: 20, approachSpeedMs: 68 },       // T7 Dunlop-Kehre
    { apexDistM: 3243, turnInDistM: 3205, side: -1, labels: [150, 100, 50], cornerSpeedMs: 36, approachSpeedMs: 64 },       // T10 Bit-Kurve / Michelin
    { apexDistM: 4528, turnInDistM: 4485, side: -1, labels: [150, 100, 50], cornerSpeedMs: 22, approachSpeedMs: 71 },       // T13/14 NGK-Schikane
  ],
  // 1:1 authentic braking boards for Nürburgring Nordschleife (major heavy braking zones only)
  nordschleife: [
    { apexDistM: 265, turnInDistM: 225, side: -1, labels: [100, 50], cornerSpeedMs: 27, approachSpeedMs: 56 },              // Sabine-Schmitz-Kurve
    { apexDistM: 830, turnInDistM: 790, side: 1, labels: [100, 50], cornerSpeedMs: 33, approachSpeedMs: 64 },               // Hatzenbach
    { apexDistM: 3875, turnInDistM: 3830, side: -1, labels: [150, 100, 50], cornerSpeedMs: 34, approachSpeedMs: 74 },       // Aremberg
    { apexDistM: 5110, turnInDistM: 5065, side: -1, labels: [150, 100, 50], cornerSpeedMs: 26, approachSpeedMs: 68 },       // Adenauer Forst
    { apexDistM: 6235, turnInDistM: 6195, side: -1, labels: [100, 50], cornerSpeedMs: 29, approachSpeedMs: 58 },            // Kallenhard
    { apexDistM: 7375, turnInDistM: 7335, side: 1, labels: [100, 50], cornerSpeedMs: 24, approachSpeedMs: 54 },             // Wehrseifen
    { apexDistM: 7705, turnInDistM: 7665, side: -1, labels: [100, 50], cornerSpeedMs: 25, approachSpeedMs: 50 },            // Breidscheid
    { apexDistM: 8935, turnInDistM: 8895, side: -1, labels: [150, 100, 50], cornerSpeedMs: 25, approachSpeedMs: 62 },       // Bergwerk
    { apexDistM: 12075, turnInDistM: 12035, side: 1, labels: [100, 50], cornerSpeedMs: 22, approachSpeedMs: 54 },           // Caracciola-Karussell
    { apexDistM: 14195, turnInDistM: 14150, side: -1, labels: [100, 50], cornerSpeedMs: 30, approachSpeedMs: 60 },          // Brünnchen
    { apexDistM: 14870, turnInDistM: 14830, side: -1, labels: [100, 50], cornerSpeedMs: 33, approachSpeedMs: 64 },          // Pflanzgarten
    { apexDistM: 16955, turnInDistM: 16915, side: 1, labels: [100, 50], cornerSpeedMs: 28, approachSpeedMs: 58 },           // Kleines Karussell
    { apexDistM: 20330, turnInDistM: 20285, side: -1, labels: [200, 150, 100, 50], cornerSpeedMs: 24, approachSpeedMs: 78 }, // Hohenrain-Schikane
  ],
  // 1:1 authentic braking boards for Nürburgring 24h Gesamtkurs (GP-Strecke section only — matches real N24 & allowedDistanceRanges)
  '24h': [
    { apexDistM: 655, turnInDistM: 615, side: -1, labels: [200, 150, 100, 50], cornerSpeedMs: 21, approachSpeedMs: 74 },    // T1 Castrol-S
    { apexDistM: 1312, turnInDistM: 1275, side: -1, labels: [100, 50], cornerSpeedMs: 26, approachSpeedMs: 54 },            // Ford-Kurve
    { apexDistM: 1852, turnInDistM: 1810, side: -1, labels: [150, 100, 50], cornerSpeedMs: 20, approachSpeedMs: 68 },       // Dunlop-Kehre
    { apexDistM: 2732, turnInDistM: 2690, side: -1, labels: [150, 100, 50], cornerSpeedMs: 36, approachSpeedMs: 64 },       // Bit-Kurve / Michelin
    { apexDistM: 4016, turnInDistM: 3975, side: -1, labels: [150, 100, 50], cornerSpeedMs: 22, approachSpeedMs: 71 },       // NGK-Schikane
  ],
};

/**
 * Curvature + deceleration solver that locates authentic braking zones on any closed circuit spline
 * and places distance boards strictly on the outside edge of the upcoming turn.
 */
export function detectBrakingZones(
  samples: SplinePoint[],
  circuitId = 'gp_strecke'
): BrakingMarkerPlacement[] {
  const profile = getCircuitBrakingMarkerProfile(circuitId);
  if (profile.style === 'none' || !samples || samples.length < 24) {
    return [];
  }

  const n = samples.length;
  const totalLengthM = Math.max(
    1,
    samples[n - 1].distance +
      samples[n - 1].position.distanceTo(samples[0].position)
  );
  const wrapDist = (d: number) => ((d % totalLengthM) + totalLengthM) % totalLengthM;

  const explicitZones = EXPLICIT_BRAKING_ZONES[(circuitId || '').toLowerCase()];
  if (explicitZones) {
    const unitScaleM = profile.unit === 'ft' ? 0.3048 : 1.0;
    const explicitPlacements: BrakingMarkerPlacement[] = [];
    for (let zoneIndex = 0; zoneIndex < explicitZones.length; zoneIndex++) {
      const z = explicitZones[zoneIndex];
      for (const label of z.labels) {
        const boardDistM = wrapDist(z.turnInDistM - label * unitScaleM);
        if (!isDistanceInAllowedRanges(boardDistM, profile.allowedDistanceRanges)) continue;
        explicitPlacements.push({
          zoneIndex,
          cornerApexDistM: z.apexDistM,
          turnInDistM: z.turnInDistM,
          boardDistM,
          distanceLabelM: label,
          unit: profile.unit,
          side: z.side,
          cornerSpeedMs: z.cornerSpeedMs,
          approachSpeedMs: z.approachSpeedMs,
        });
      }
    }
    return explicitPlacements;
  }

  const avgStepM = totalLengthM / n;
  const winSteps = Math.max(2, Math.round(15.0 / Math.max(1.0, avgStepM)));

  const wrapIdx = (idx: number) => ((idx % n) + n) % n;
  const loopDistBetween = (a: number, b: number) => {
    const diff = Math.abs(a - b);
    return Math.min(diff, totalLengthM - diff);
  };

  // 1. Smoothed signed horizontal curvature kappa[i] over +-15m
  // In Three.js right-handed (+Y up): +kappa turns LEFT (outside = right, side +1),
  // -kappa turns RIGHT (outside = left, side -1).
  const kappa = new Float64Array(n);
  const vLimit = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const pPrev = samples[wrapIdx(i - winSteps)];
    const pNext = samples[wrapIdx(i + winSteps)];
    const chord = pPrev.position.distanceTo(pNext.position);
    const crossY =
      pPrev.tangent.z * pNext.tangent.x - pPrev.tangent.x * pNext.tangent.z;
    const k = chord > 0.5 ? crossY / chord : 0;
    kappa[i] = k;
    vLimit[i] = Math.min(82.0, Math.sqrt(16.5 / Math.max(Math.abs(k), 1e-5)));
  }

  // 2. Circular forward-acceleration (4.5 m/s^2) and backward-braking (14.5 m/s^2) passes
  const speed = Float64Array.from(vLimit);
  const stepDs = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const next = samples[wrapIdx(i + 1)];
    const ds = Math.max(0.5, samples[i].position.distanceTo(next.position));
    stepDs[i] = ds;
  }

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const next = wrapIdx(i + 1);
      const accelV = Math.sqrt(speed[i] * speed[i] + 2.0 * 4.5 * stepDs[i]);
      if (accelV < speed[next]) speed[next] = accelV;
    }
    for (let i = n - 1; i >= 0; i--) {
      const next = wrapIdx(i + 1);
      const brakeV = Math.sqrt(speed[next] * speed[next] + 2.0 * 14.5 * stepDs[i]);
      if (brakeV < speed[i]) speed[i] = brakeV;
    }
  }

  // 3. Identify distinct deceleration apex minima
  interface CandidateZone {
    apexIdx: number;
    apexDistM: number;
    turnInIdx: number;
    turnInDistM: number;
    cornerSpeedMs: number;
    approachSpeedMs: number;
    deltaV: number;
    side: -1 | 1;
  }

  const candidates: CandidateZone[] = [];
  const lookbackSteps = Math.max(10, Math.round(280.0 / Math.max(1.0, avgStepM)));
  const findSampleAtDist = (targetDistM: number): number => {
    const wrapped = wrapDist(targetDistM);
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(samples[i].distance - wrapped);
      if (d < bestDiff) {
        bestDiff = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  for (let i = 0; i < n; i++) {
    const vApex = vLimit[i];
    if (vApex >= 54.0) continue;
    if (vApex > vLimit[wrapIdx(i - 1)] || vApex > vLimit[wrapIdx(i + 1)]) continue;
    if (Math.abs(kappa[i]) < 0.0052) continue;

    // Look back up to 280 m along approach for peak speed
    let maxApproachV = vApex;
    for (let back = 1; back <= lookbackSteps; back++) {
      const prevIdx = wrapIdx(i - back);
      if (speed[prevIdx] > maxApproachV) maxApproachV = speed[prevIdx];
      if (vLimit[prevIdx] > maxApproachV && back <= Math.round(60.0 / avgStepM)) {
        maxApproachV = Math.max(maxApproachV, speed[prevIdx]);
      }
    }

    const deltaV = maxApproachV - vApex;
    if (deltaV < profile.minDeltaVMs) continue;

    // Walk backward from apex to where straight transitions into corner turn-in
    let turnInIdx = i;
    const maxTurnInBack = Math.max(6, Math.round(95.0 / Math.max(1.0, avgStepM)));
    for (let back = 1; back <= maxTurnInBack; back++) {
      const probe = wrapIdx(i - back);
      if (Math.abs(kappa[probe]) < 0.0045) {
        turnInIdx = probe;
        break;
      }
      turnInIdx = probe;
    }

    // Ignore apexes inside non-allowed sections (e.g., 24h Nordschleife forest)
    const apexDistM = samples[i].distance;
    const turnInDistM = samples[turnInIdx].distance;
    if (
      !isDistanceInAllowedRanges(turnInDistM, profile.allowedDistanceRanges) &&
      !isDistanceInAllowedRanges(apexDistM, profile.allowedDistanceRanges)
    ) {
      continue;
    }

    const side: -1 | 1 = kappa[i] >= 0 ? 1 : -1;
    candidates.push({
      apexIdx: i,
      apexDistM,
      turnInIdx,
      turnInDistM,
      cornerSpeedMs: vApex,
      approachSpeedMs: maxApproachV,
      deltaV,
      side,
    });
  }

  // Deduplicate zones within 170 m along the loop (keep earlier/sharper entry)
  candidates.sort((a, b) => a.turnInDistM - b.turnInDistM);
  const filteredZones: CandidateZone[] = [];
  for (const cand of candidates) {
    const nearbyIdx = filteredZones.findIndex(
      (z) => loopDistBetween(z.turnInDistM, cand.turnInDistM) < 170.0
    );
    if (nearbyIdx === -1) {
      filteredZones.push(cand);
    } else if (cand.deltaV > filteredZones[nearbyIdx].deltaV + 4.0) {
      filteredZones[nearbyIdx] = cand;
    }
  }

  // 4. Emit distance boards per deduplicated braking zone
  const placements: BrakingMarkerPlacement[] = [];
  const tempBoardPos = new THREE.Vector3();
  const tempRight = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);

  for (let zoneIndex = 0; zoneIndex < filteredZones.length; zoneIndex++) {
    const zone = filteredZones[zoneIndex];
    let labels: number[] = [];
    let unitScaleM = 1.0;

    if (profile.style === 'us_feet') {
      unitScaleM = 0.3048;
      if (zone.deltaV >= 22.0) labels = [400, 300, 200, 100];
      else if (zone.deltaV >= 14.0) labels = [300, 200, 100];
      else labels = [200, 100];
    } else if (profile.style === 'street_metric') {
      unitScaleM = 1.0;
      labels = [100, 50];
    } else if (profile.style === 'sparse_metric') {
      unitScaleM = 1.0;
      labels = zone.deltaV >= 30.0 ? [200, 150, 100, 50] : [150, 100, 50];
    } else {
      unitScaleM = 1.0;
      if (zone.deltaV >= 32.0) labels = [300, 200, 150, 100, 50];
      else if (zone.deltaV >= 22.0) labels = [200, 150, 100, 50];
      else if (zone.deltaV >= 14.0) labels = [150, 100, 50];
      else labels = [100, 50];
    }

    for (const label of labels) {
      const offsetM = label * unitScaleM;
      const boardDistM = wrapDist(zone.turnInDistM - offsetM);
      if (!isDistanceInAllowedRanges(boardDistM, profile.allowedDistanceRanges)) {
        continue;
      }

      const bIdx = findSampleAtDist(boardDistM);
      // Do not place a board inside a preceding sharp corner
      if (Math.abs(kappa[bIdx]) > 0.0055) {
        continue;
      }

      const sp = samples[bIdx];
      const halfWidth = (sp.trackWidth || 12.0) * 0.5;
      tempRight.crossVectors(sp.tangent, upVec).normalize();
      tempBoardPos
        .copy(sp.position)
        .addScaledVector(tempRight, zone.side * (halfWidth + profile.lateralExtraM));

      // Guard against tight infield hairpins / stadium loops where another road leg runs close by
      let touchesOtherLeg = false;
      for (let j = 0; j < n; j += 2) {
        if (loopDistBetween(samples[j].distance, boardDistM) < 120.0) continue;
        const dx = samples[j].position.x - tempBoardPos.x;
        const dz = samples[j].position.z - tempBoardPos.z;
        if (dx * dx + dz * dz < 13.5 * 13.5) {
          touchesOtherLeg = true;
          break;
        }
      }
      if (touchesOtherLeg) continue;

      placements.push({
        zoneIndex,
        cornerApexDistM: zone.apexDistM,
        turnInDistM: zone.turnInDistM,
        boardDistM,
        distanceLabelM: label,
        unit: profile.unit,
        side: zone.side,
        cornerSpeedMs: zone.cornerSpeedMs,
        approachSpeedMs: zone.approachSpeedMs,
      });
    }
  }

  return placements;
}

export interface PitBox {
  id: number;
  name: string;
  centerPos: THREE.Vector3;
  widthM: number;
  lengthM: number;
  stallNumber: number;
}

/**
 * Phase 5 Trackside Assets & Infrastructure:
 * - Authentic Overhead Sponsor Truss Bridges (Bilstein, Audi Sport, Yokohama, Dunlop)
 * - FIA Debris Catch Fencing with Steel Stanchions & Wire Mesh Netting along spectator zones
 * - Red-and-White Safety Tire Barriers & Tecpro energy absorption blocks at acute runoffs
 * - Dedicated Drivable Pit Lane Geometry, Concrete Dividing Pit Wall, and 10+ Team Pit Stalls
 *   with Overhead Lollipop Gantries.
 */
export class TracksideAssetsManager {
  public group: THREE.Group;
  private scene: THREE.Scene;
  private rapierWorld: RAPIER.World;
  private materials: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];
  private brakingBoardMaterials: THREE.MeshBasicMaterial[] = [];
  private signMaterials: THREE.MeshBasicMaterial[] = [];
  private pitCorridorPoints: THREE.Vector3[] = [];
  private pitCorridorHalfWidths: number[] = [];
  private brakingMarkerCount = 0;
  private colliders: RAPIER.Collider[] = [];

  // Phase 5B Step 5B.5: Night Gantry Floodlight Pool & Emissive Lamp Bars
  private floodlightBarMaterial!: THREE.MeshStandardMaterial;
  private gantryFloodPositions: Array<{
    position: THREE.Vector3;
    forward: THREE.Vector3;
    heightClearanceM: number;
    distanceM: number;
  }> = [];
  private maxPooledFloodlights = 3;
  private nightLightingMode: NightLightingMode = 'none';
  private floodlightPool: THREE.SpotLight[] = [];
  private activeFloodlightCount = 0;
  private lastSignHeadlightsOn: boolean | null = null;
  private lastFloodlightHeadlightsOn: boolean | null = null;
  private lastFloodlightLimit = -1;
  private toGantryScratch = new THREE.Vector3();
  private fwdNormScratch = new THREE.Vector3();

  // Dedicated Pit Lane State
  public pitBoxes: PitBox[] = [];
  public garageBays: GarageBaySpec[] = [];
  public pitOuterWallJunctions: { entryGapM: number; exitGapM: number } | null = null;
  public orientationAudit: ModularOrientationAudit = {
    negativeDetCount: 0,
    garageBaysChecked: 0,
    garageMinDot: 1,
    pitWallStandsChecked: 0,
    pitWallMinDot: 1,
  };
  public phase2Stats: Phase2TrackDetailStats = {
    sausageKerbCount: 0,
    astroStripCount: 0,
    f1GridBoxCount: 0,
    secondaryGridBoxCount: 0,
    drsZoneCount: 0,
    drsBoardCount: 0,
  };
  public phase3BarrierStats: Phase3BarrierStats = {
    tecproZones: 0,
    tyreWallZones: 0,
    armcoZones: 0,
    catchFenceZones: 0,
    pitWallZones: 0,
    concreteWallZones: 0,
    totalZones: 0,
  };
  public assignedGarageIndex = 0;
  public pitEntryDistanceM = 20420;
  public pitExitDistanceM = 250;
  public activePitBoxIndex = 0; // Driver's designated pit stall (Box 1)
  public pitServiceTimer = 0;
  public isServicingInPit = false;
  public pitServiceComplete = false;

  // Sponsor Bridges Catalog
  private static readonly SPONSOR_BRIDGES: SponsorBridgeDef[] = [
    {
      name: 'Audi Sport Gantry',
      distanceM: 20680,
      sponsorText: 'AUDI SPORT  •  START-ZIEL',
      brandColor: 0xdc2626, // Audi Red
      textColor: '#ffffff',
      widthM: 24.0,
      heightClearanceM: 6.8,
    },
    {
      name: 'Yokohama Bridge',
      distanceM: 3450,
      sponsorText: 'YOKOHAMA  •  ADVAN',
      brandColor: 0x18181b, // Yokohama Black/Red
      textColor: '#ef4444',
      widthM: 22.0,
      heightClearanceM: 6.5,
    },
    {
      name: 'Dunlop Bridge',
      distanceM: 7850,
      sponsorText: 'DUNLOP  •  BREIDSCHEID',
      brandColor: 0xeab308, // Dunlop Yellow
      textColor: '#000000',
      widthM: 20.0,
      heightClearanceM: 6.2,
    },
    {
      name: 'Bilstein Bridge',
      distanceM: 19150,
      sponsorText: 'BILSTEIN  •  DÖTTINGER HÖHE',
      brandColor: 0x0284c7, // Bilstein Blue
      textColor: '#facc15',
      widthM: 26.0,
      heightClearanceM: 7.2,
    },
  ];

  private circuitId: string;
  private features?: CircuitFeatures;

  constructor(
    scene: THREE.Scene,
    rapierWorld: RAPIER.World,
    samples: SplinePoint[],
    circuitId = 'nordschleife',
    options?: {
      skipGenericBridges?: boolean;
      nightLighting?: NightLightingMode;
      features?: CircuitFeatures;
      assignedPeerId?: string;
      assignedGarageIndex?: number;
    }
  ) {
    this.scene = scene;
    this.rapierWorld = rapierWorld;
    this.circuitId = circuitId;
    this.features = options?.features;
    const totalGarages = Math.max(
      1,
      this.features?.pitLane?.garageCount ?? this.features?.pitLane?.stallCount ?? 1
    );
    this.assignedGarageIndex =
      options?.assignedGarageIndex !== undefined
        ? Math.max(0, Math.min(totalGarages - 1, options.assignedGarageIndex))
        : assignPlayerGarageIndex(options?.assignedPeerId, totalGarages);
    this.activePitBoxIndex = this.assignedGarageIndex;
    this.nightLightingMode = options?.nightLighting ?? 'none';
    this.maxPooledFloodlights = this.nightLightingMode === 'full' ? 6 : 3;
    this.group = new THREE.Group();
    this.group.name = 'Trackside_Realism_Infrastructure';

    this.scene.add(this.group);

    this.initFloodlightPool();

    if (samples && samples.length > 0) {
      if (!options?.skipGenericBridges) {
        this.buildSponsorBridges(samples);
      }
      this.buildBrakingMarkers(samples);
      this.buildDedicatedPitLane(samples);
      if (this.features) {
        const totalLengthM = Math.max(
          1,
          samples[samples.length - 1].distance +
            samples[samples.length - 1].position.distanceTo(samples[0].position)
        );
        const modCtx = {
          circuitId: this.circuitId,
          group: this.group,
          rapierWorld: this.rapierWorld,
          colliders: this.colliders,
          materials: this.materials,
          textures: this.textures,
          samples,
          totalLengthM,
          orientationAudit: this.orientationAudit,
          samplePoseAtWrappedDistance: (s: SplinePoint[], d: number, t: number) =>
            this.samplePoseAtWrappedDistance(s, d, t),
          makeSignMaterial: (
            k: string,
            draw: (ctx: CanvasRenderingContext2D) => void,
            hex: number
          ) => this.makePitSignMaterial(k, draw, hex),
        };
        if (this.features.barrierZones && this.features.barrierZones.length > 0) {
          this.phase3BarrierStats = buildModularBarrierZones(modCtx, this.features);
        }
        this.phase2Stats = buildPhase2TrackMarkingsAndSpecialKerbs(modCtx, this.features);
        if (this.features.inactiveBranches && this.features.inactiveBranches.length > 0) {
          this.buildInactiveComplexBranches(samples);
        }
        if (this.features.blockoffBarriers && this.features.blockoffBarriers.length > 0) {
          this.buildBlockoffBarriers(samples);
        }
      }
      mergeStaticGroupByMaterial(this.group, { namePrefix: 'Trackside_Merged', batchCells: true });
    }
  }

  public assignGarage(peerId?: string, occupiedIndices?: Set<number>): GarageBaySpec | null {
    if (this.garageBays.length === 0) return null;
    const preferred = assignPlayerGarageIndex(peerId, this.garageBays.length, occupiedIndices);
    if (this.garageBays[preferred]?.isOpen) {
      this.assignedGarageIndex = preferred;
      this.activePitBoxIndex = preferred;
      return this.garageBays[preferred];
    }
    const fallbackOpen = this.garageBays.find((b) => b.isOpen);
    if (fallbackOpen) {
      this.assignedGarageIndex = fallbackOpen.bayNumber - 1;
      this.activePitBoxIndex = this.assignedGarageIndex;
      return fallbackOpen;
    }
    return this.garageBays[this.assignedGarageIndex] ?? this.garageBays[0] ?? null;
  }

  public getAssignedGarage(): GarageBaySpec | null {
    if (this.garageBays.length === 0) return null;
    return this.garageBays[this.assignedGarageIndex] ?? this.garageBays[0] ?? null;
  }

  private initFloodlightPool(): void {
    this.floodlightBarMaterial = new THREE.MeshStandardMaterial({
      color: 0xfff8e7,
      emissive: 0xfff4d6,
      emissiveIntensity: 0.0,
      roughness: 0.15,
      metalness: 0.1,
      name: 'Gantry_Floodlight_LED_Bar',
    });
    this.materials.push(this.floodlightBarMaterial);

    const range = this.nightLightingMode === 'full' ? 92.0 : 58.0;
    const angle = this.nightLightingMode === 'full' ? Math.PI / 2.2 : Math.PI / 2.6;
    for (let i = 0; i < this.maxPooledFloodlights; i++) {
      const spot = new THREE.SpotLight(0xfff6e0, 0, range, angle, 0.72, 1.3);
      spot.castShadow = false;
      spot.visible = false;
      this.group.add(spot);
      this.group.add(spot.target);
      this.floodlightPool.push(spot);
    }
  }

  public registerFloodlightPosition(
    position: THREE.Vector3,
    forward: THREE.Vector3,
    heightClearanceM: number,
    distanceM: number
  ): void {
    this.gantryFloodPositions.push({ position, forward, heightClearanceM, distanceM });
  }

  /**
   * Builds overhead steel truss sponsor bridges spanning the full track width.
   */
  private buildSponsorBridges(samples: SplinePoint[]): void {
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x52525b,
      metalness: 0.72,
      roughness: 0.52,
      envMapIntensity: 0.16,
      name: 'Bridge_Truss_Steel',
    });
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.65,
      metalness: 0.45,
      envMapIntensity: 0.12,
      name: 'Bridge_Floodlight_Housing',
    });
    this.materials.push(steelMat, housingMat);

    const totalLengthM = samples[samples.length - 1]?.distance || 20832;
    const isNordschleife = this.circuitId === 'nordschleife' || this.circuitId === '24h';
    const bridges: SponsorBridgeDef[] = isNordschleife
      ? TracksideAssetsManager.SPONSOR_BRIDGES
      : [
          {
            name: 'Start-Finish Gantry',
            distanceM: Math.max(0, totalLengthM - 25),
            sponsorText: 'FULL OF WATER  •  START / FINISH',
            brandColor: 0x18181b,
            textColor: '#f8fafc',
            widthM: 22.0,
            heightClearanceM: 6.5,
          },
          {
            name: 'Sector 2 Bridge',
            distanceM: totalLengthM * 0.48,
            sponsorText: 'MOTORSPORT  •  TIMING SECTOR',
            brandColor: 0xdc2626,
            textColor: '#ffffff',
            widthM: 22.0,
            heightClearanceM: 6.5,
          },
        ];

    for (const def of bridges) {
      const sp = this.sampleSplineAtDistance(samples, def.distanceM);
      if (!sp) continue;

      const bridgeGroup = new THREE.Group();
      bridgeGroup.position.copy(sp.position);

      const fwd = sp.tangent.clone().normalize();
      const up = new THREE.Vector3(0, 1, 0);
      const lat = new THREE.Vector3().crossVectors(up, fwd).normalize();
      const rotMatrix = new THREE.Matrix4().makeBasis(lat, up, fwd);
      bridgeGroup.quaternion.setFromRotationMatrix(rotMatrix);

      const spanW = def.widthM ?? 24.0;
      const hClear = def.heightClearanceM ?? 6.5;
      const trussH = 1.8;

      // 1. Steel Support Columns (Pillars left & right outside Armco barriers)
      const pillarGeo = new THREE.BoxGeometry(0.9, hClear + trussH, 0.9);
      const leftPillar = new THREE.Mesh(pillarGeo, steelMat);
      leftPillar.position.set(-spanW * 0.5, (hClear + trussH) * 0.5, 0);
      const rightPillar = new THREE.Mesh(pillarGeo, steelMat);
      rightPillar.position.set(spanW * 0.5, (hClear + trussH) * 0.5, 0);
      bridgeGroup.add(leftPillar);
      bridgeGroup.add(rightPillar);

      // 2. Horizontal Overhead Truss Beam
      const beamGeo = new THREE.BoxGeometry(spanW + 1.6, trussH, 1.4);
      const beamMesh = new THREE.Mesh(beamGeo, steelMat);
      beamMesh.position.set(0, hClear + trussH * 0.5, 0);
      bridgeGroup.add(beamMesh);

      // 3. Branded Sponsor Fascia Board
      let bannerMat: THREE.MeshBasicMaterial;
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = 1024;
        canvas.height = 128;
        const ctx = canvas.getContext('2d')!;

        // Background banner color
        ctx.fillStyle = '#' + def.brandColor.toString(16).padStart(6, '0');
        ctx.fillRect(0, 0, 1024, 128);

        // Border accents
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 6;
        ctx.strokeRect(4, 4, 1016, 120);

        // Sponsor Text
        ctx.fillStyle = def.textColor;
        ctx.font = '900 52px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(def.sponsorText, 512, 64);

        const bannerTex = new THREE.CanvasTexture(canvas);
        bannerTex.colorSpace = THREE.SRGBColorSpace;
        bannerTex.anisotropy = 4;
        this.textures.push(bannerTex);
        bannerMat = new THREE.MeshBasicMaterial({
          map: bannerTex,
          color: 0xd8dee6,
          toneMapped: true,
        });
        this.signMaterials.push(bannerMat);
      } else {
        bannerMat = new THREE.MeshBasicMaterial({
          color: def.brandColor,
          toneMapped: true,
        });
      }
      this.materials.push(bannerMat);

      // Front fascia (facing oncoming cars)
      const fasciaGeo = new THREE.PlaneGeometry(spanW * 0.92, trussH * 0.88);
      const frontFascia = new THREE.Mesh(fasciaGeo, bannerMat);
      frontFascia.position.set(0, hClear + trussH * 0.5, -0.72);
      frontFascia.rotation.y = Math.PI; // Face oncoming -Z
      bridgeGroup.add(frontFascia);

      // Rear fascia (facing trailing traffic)
      const rearFascia = new THREE.Mesh(fasciaGeo, bannerMat);
      rearFascia.position.set(0, hClear + trussH * 0.5, 0.72);
      bridgeGroup.add(rearFascia);

      // 4. Overhead Floodlight Housings & HDR Emissive LED Lamp Bars
      const barGeo = new THREE.BoxGeometry(4.2, 0.14, 0.28);
      const housingGeo = new THREE.BoxGeometry(4.35, 0.12, 0.36);
      for (const side of [-1, 1] as const) {
        const lampX = side * spanW * 0.24;
        const housing = new THREE.Mesh(housingGeo, housingMat);
        housing.position.set(lampX, hClear - 0.02, 0);
        bridgeGroup.add(housing);

        const lampBar = new THREE.Mesh(barGeo, this.floodlightBarMaterial);
        lampBar.position.set(lampX, hClear - 0.09, 0);
        bridgeGroup.add(lampBar);
      }

      this.gantryFloodPositions.push({
        position: sp.position.clone(),
        forward: fwd.clone(),
        heightClearanceM: hClear,
        distanceM: def.distanceM,
      });

      this.group.add(bridgeGroup);
    }
  }

  /**
   * Builds FIA debris catch fences with galvanized steel vertical posts and wire mesh netting
   * mounted directly along high-speed spectator zones.
   */
  public buildCatchFences(samples: SplinePoint[]): void {
    const totalSamples = samples.length;

    // High-tensile steel wire mesh material
    const wireMeshMat = new THREE.MeshStandardMaterial({
      color: 0x27272a,
      roughness: 0.75,
      metalness: 0.65,
      wireframe: true,
      transparent: true,
      opacity: 0.70,
      name: 'FIA_Catch_Fence_Netting',
    });
    this.materials.push(wireMeshMat);

    const postMat = new THREE.MeshStandardMaterial({
      color: 0x71717a,
      roughness: 0.45,
      metalness: 0.8,
      name: 'FIA_Catch_Fence_Post',
    });
    this.materials.push(postMat);

    // Spectator zones (distance ranges along Nordschleife)
    const spectatorRanges: [number, number][] = [
      [750, 1450],     // Hatzenbach
      [2750, 3550],    // Flugplatz / Schwedenkreuz
      [5000, 5400],    // Adenauer Forst
      [13950, 14550],  // Brünnchen
      [14950, 15550],  // Pflanzgarten
      [16250, 16800],  // Schwalbenschwanz
      [20150, 20832],  // Antoniusbuche / T13
    ];

    const postGeo = new THREE.CylinderGeometry(0.045, 0.045, 2.7, 6);

    for (let i = 0; i < totalSamples; i += 4) {
      const sp = samples[i];
      const inZone = spectatorRanges.some(([start, end]) => sp.distance >= start && sp.distance <= end);
      if (!inZone) continue;

      const fwd = sp.tangent.clone().normalize();
      const hRight = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize();

      const halfW = sp.trackWidth * 0.5 + 5.0; // Anchored just behind Armco barrier face

      for (const side of [-1, 1] as const) {
        // Post
        const postMesh = new THREE.Mesh(postGeo, postMat);
        postMesh.position.copy(sp.position)
          .addScaledVector(hRight, side * halfW);
        postMesh.position.y += 1.35;
        this.group.add(postMesh);

        // Netting panel between consecutive posts
        if (i + 4 < totalSamples) {
          const nextSp = samples[i + 4];
          const nextPos = nextSp.position.clone()
            .addScaledVector(new THREE.Vector3(nextSp.tangent.z, 0, -nextSp.tangent.x).normalize(), side * (nextSp.trackWidth * 0.5 + 5.0));
          nextPos.y += 1.35;

          const panelMid = new THREE.Vector3().addVectors(postMesh.position, nextPos).multiplyScalar(0.5);
          const panelLen = postMesh.position.distanceTo(nextPos);
          const panelGeo = new THREE.PlaneGeometry(panelLen, 2.2);

          const panelMesh = new THREE.Mesh(panelGeo, wireMeshMat);
          panelMesh.position.copy(panelMid);
          panelMesh.lookAt(panelMid.clone().add(hRight.clone().multiplyScalar(side)));
          this.group.add(panelMesh);
        }
      }
    }
  }

  /**
   * Places high-impact red-and-white tire barrier stacks and Tecpro blocks at acute runoffs.
   */
  public buildTireBarriers(samples: SplinePoint[]): void {
    const runoffDistances: { distM: number; side: -1 | 1 }[] = [
      { distM: 3950, side: -1 },  // Aremberg outside left
      { distM: 5180, side: 1 },   // Adenauer Forst outside right
      { distM: 7480, side: -1 },  // Wehrseifen downhill trap
      { distM: 14200, side: -1 }, // Brünnchen runoff
      { distM: 20380, side: -1 }, // Hohenrain chicane outside left
    ];

    const tireRedMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      roughness: 0.85,
      metalness: 0.1,
      name: 'Tire_Barrier_Red',
    });
    const tireWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xf4f4f5,
      roughness: 0.85,
      metalness: 0.1,
      name: 'Tire_Barrier_White',
    });
    this.materials.push(tireRedMat, tireWhiteMat);

    const tireGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 12);

    for (const r of runoffDistances) {
      const sp = this.sampleSplineAtDistance(samples, r.distM);
      if (!sp) continue;

      const fwd = sp.tangent.clone().normalize();
      const hRight = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize();
      const basePos = sp.position.clone().addScaledVector(hRight, r.side * (sp.trackWidth * 0.5 + 5.5));

      // Construct a 3-layer x 4-column stack of tires
      for (let row = 0; row < 4; row++) {
        for (let tier = 0; tier < 3; tier++) {
          const isRed = (row + tier) % 2 === 0;
          const tireMesh = new THREE.Mesh(tireGeo, isRed ? tireRedMat : tireWhiteMat);
          tireMesh.position.copy(basePos)
            .addScaledVector(fwd, (row - 1.5) * 0.8)
            .addScaledVector(hRight, r.side * (tier * 0.25));
          tireMesh.position.y += 0.14 + tier * 0.28;
          tireMesh.rotation.z = Math.PI * 0.5;
          this.group.add(tireMesh);
        }
      }
    }
  }

  /**
   * Constructs the physically dedicated drivable pit lane running parallel to Start-Ziel straight,
   * partitioned by continuous concrete pit wall divider, 10+ marked team pit stalls with
   * overhead lollipop rigs, deceleration entry taper, and acceleration exit blend lane.
   */
  private buildDedicatedPitLane(samples: SplinePoint[]): void {
    if (this.features?.pitLane) {
      this.buildConfiguredPitLane(samples, this.features.pitLane);
      return;
    }
    const totalSamples = samples.length;
    const totalLengthM = samples[totalSamples - 1].distance || 20832.0;

    // Dynamically calculate authentic pit entrance and exit along the Start-Ziel straight
    this.pitEntryDistanceM = Math.max(0, totalLengthM - 260.0);
    this.pitExitDistanceM = Math.min(totalLengthM, 240.0);

    const pitStartSample = Math.floor((this.pitEntryDistanceM / totalLengthM) * totalSamples);
    const pitSpanSamples = Math.min(100, Math.floor((500.0 / totalLengthM) * totalSamples)); // ~500m pit straight span

    const pitApronMat = new THREE.MeshStandardMaterial({
      color: 0x3f3f46,
      roughness: 0.75,
      metalness: 0.15,
      name: 'Pit_Apron_Asphalt',
    });
    const pitWallMat = new THREE.MeshStandardMaterial({
      color: 0x27272a,
      roughness: 0.8,
      metalness: 0.2,
      name: 'Pit_Wall_Concrete',
    });
    const lollipopMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.35,
      metalness: 0.8,
      name: 'Pit_Lollipop_Steel',
    });
    const activeMarkMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.75,
      name: 'Pit_Box_Active_Mark',
    });
    const otherMarkMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.75,
      name: 'Pit_Box_Mark',
    });
    const activeSignMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      name: 'Pit_Lollipop_Active_Sign',
    });
    const otherSignMat = new THREE.MeshBasicMaterial({
      color: 0x71717a,
      name: 'Pit_Lollipop_Sign',
    });
    this.materials.push(pitApronMat, pitWallMat, lollipopMat, activeMarkMat, otherMarkMat, activeSignMat, otherSignMat);

    const pitWidthM = 7.5;
    const pitOffsetM = 11.5; // Offset to driver's right of track centerline
    const wallHeightM = 1.05;
    const wallThicknessM = 0.45;

    // Build 10 Marked Team Pit Boxes along the apron
    const pitBoxLengthM = 6.5;
    const pitBoxWidthM = 3.2;
    this.pitBoxes = [];

    const stallBaseSample = (pitStartSample + 12) % totalSamples;
    for (let b = 0; b < 10; b++) {
      const spIdx = (stallBaseSample + b * 4) % totalSamples;
      const sp = samples[spIdx];
      const fwd = sp.tangent.clone().normalize();
      const hRight = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize();

      const boxCenter = sp.position.clone()
        .addScaledVector(hRight, pitOffsetM + pitWidthM * 0.35);

      this.pitBoxes.push({
        id: b,
        name: `Pit Box ${b + 1}`,
        centerPos: boxCenter,
        widthM: pitBoxWidthM,
        lengthM: pitBoxLengthM,
        stallNumber: b + 1,
      });

      // Visual Pit Box Ground Markings
      const markGeo = new THREE.PlaneGeometry(pitBoxWidthM, pitBoxLengthM);
      const markMat = b === this.activePitBoxIndex ? activeMarkMat : otherMarkMat;
      const markMesh = new THREE.Mesh(markGeo, markMat);
      markMesh.position.copy(boxCenter);
      markMesh.position.y += 0.02; // Sits flush on apron
      markMesh.rotation.x = -Math.PI * 0.5;
      markMesh.rotation.z = Math.atan2(fwd.x, fwd.z);
      this.group.add(markMesh);

      // Overhead Team Lollipop Gantry Rig
      const gantryGroup = new THREE.Group();
      gantryGroup.position.copy(boxCenter).addScaledVector(hRight, pitWidthM * 0.35);
      const postGeo = new THREE.CylinderGeometry(0.06, 0.06, 3.8, 8);
      const post = new THREE.Mesh(postGeo, lollipopMat);
      post.position.y = 1.9;
      gantryGroup.add(post);

      // Overhead boom arm swinging over pit box
      const boomGeo = new THREE.BoxGeometry(2.4, 0.08, 0.08);
      const boom = new THREE.Mesh(boomGeo, lollipopMat);
      boom.position.set(-1.2, 3.7, 0);
      gantryGroup.add(boom);

      // Hanging digital stop sign / lollipop
      const lollipopSignGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.04, 16);
      const lollipopSignMat = b === this.activePitBoxIndex ? activeSignMat : otherSignMat;
      const lollipopSign = new THREE.Mesh(lollipopSignGeo, lollipopSignMat);
      lollipopSign.position.set(-2.0, 2.5, 0);
      lollipopSign.rotation.x = Math.PI * 0.5;
      gantryGroup.add(lollipopSign);

      this.group.add(gantryGroup);
    }

    // Extrude Concrete Dividing Pit Wall along the length
    const wallVerts: THREE.Vector3[] = [];
    for (let s = 0; s < pitSpanSamples; s++) {
      const idx = (pitStartSample + s) % totalSamples;
      const sp = samples[idx];
      const hRight = new THREE.Vector3(sp.tangent.z, 0, -sp.tangent.x).normalize();
      const wallCenter = sp.position.clone().addScaledVector(hRight, pitOffsetM - wallThicknessM * 0.5);
      wallVerts.push(wallCenter);
    }

    if (wallVerts.length >= 2) {
      // Create Three.js Pit Wall Geometry
      const wallGeo = new THREE.BufferGeometry();
      const positions: number[] = [];
      const indices: number[] = [];

      for (let i = 0; i < wallVerts.length; i++) {
        const p = wallVerts[i];
        positions.push(p.x, p.y, p.z);
        positions.push(p.x, p.y + wallHeightM, p.z);
      }
      for (let i = 0; i < wallVerts.length - 1; i++) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        indices.push(a, b, c);
        indices.push(c, b, d);
      }
      wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      wallGeo.setIndex(indices);
      wallGeo.computeVertexNormals();

      const wallMesh = new THREE.Mesh(wallGeo, pitWallMat);
      this.group.add(wallMesh);

      // Register Rapier Cuboid Colliders for the dividing pit wall segments to prevent cutting
      for (let i = 0; i < wallVerts.length - 1; i += 3) {
        const p0 = wallVerts[i];
        const p1 = wallVerts[Math.min(wallVerts.length - 1, i + 3)];
        const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
        const segLen = p0.distanceTo(p1);
        const fwd = new THREE.Vector3().subVectors(p1, p0).normalize();
        const yaw = Math.atan2(fwd.x, fwd.z);

        const qy = Math.sin(yaw * 0.5);
        const qw = Math.cos(yaw * 0.5);

        const bodyDesc = RAPIER.RigidBodyDesc.fixed()
          .setTranslation(mid.x, mid.y + wallHeightM * 0.5, mid.z)
          .setRotation({ x: 0, y: qy, z: 0, w: qw });
        const rb = this.rapierWorld.createRigidBody(bodyDesc);

        const colDesc = RAPIER.ColliderDesc.cuboid(wallThicknessM * 0.5, wallHeightM * 0.5, segLen * 0.5)
          .setFriction(0.15)
          .setRestitution(0.05);
        const col = this.rapierWorld.createCollider(colDesc, rb);
        this.colliders.push(col);
      }
    }
  }

  private samplePoseAtWrappedDistance(
    samples: SplinePoint[],
    rawDistM: number,
    totalLengthM: number
  ): {
    position: THREE.Vector3;
    tangent: THREE.Vector3;
    trackWidth: number;
    bankingRad: number;
    hasSignedBanking: boolean;
    crownHeightM: number;
  } {
    const wrapped = ((rawDistM % totalLengthM) + totalLengthM) % totalLengthM;
    let lo = 0;
    let hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (samples[mid].distance <= wrapped) lo = mid;
      else hi = mid - 1;
    }
    const i0 = lo;
    const i1 = (lo + 1) % samples.length;
    const d0 = samples[i0].distance;
    const d1 = i1 === 0 ? totalLengthM : samples[i1].distance;
    const span = Math.max(0.001, d1 - d0);
    const alpha = Math.max(0, Math.min(1, (wrapped - d0) / span));

    const position = new THREE.Vector3().lerpVectors(
      samples[i0].position,
      samples[i1].position,
      alpha
    );
    const tangent = new THREE.Vector3()
      .lerpVectors(samples[i0].tangent, samples[i1].tangent, alpha)
      .normalize();
    const trackWidth = THREE.MathUtils.lerp(samples[i0].trackWidth, samples[i1].trackWidth, alpha);
    const bankingRad = THREE.MathUtils.lerp(samples[i0].bankingRad, samples[i1].bankingRad, alpha);
    const hasSignedBanking = Boolean(samples[i0].hasSignedBanking || samples[i1].hasSignedBanking);
    const crownHeightM = THREE.MathUtils.lerp(
      samples[i0].crownHeightM ?? 0,
      samples[i1].crownHeightM ?? 0,
      alpha
    );
    return { position, tangent, trackWidth, bankingRad, hasSignedBanking, crownHeightM };
  }

  private surfaceYAtPitOffset(
    pose: {
      position: THREE.Vector3;
      bankingRad: number;
      hasSignedBanking: boolean;
      crownHeightM: number;
    },
    latPit: number,
    halfW: number,
    isRightPit: boolean
  ): number {
    const pitSign = isRightPit ? 1 : -1;
    const bankY = pose.hasSignedBanking ? -Math.sin(pose.bankingRad) * latPit * pitSign : 0;
    const uNorm = Math.min(1, Math.abs(latPit) / Math.max(1, halfW));
    const crownY = pose.crownHeightM * Math.max(0, 1 - uNorm * uNorm);
    return pose.position.y + bankY + crownY;
  }

  private makePitSignMaterial(
    key: string,
    draw: (ctx: CanvasRenderingContext2D) => void,
    fallbackHex: number
  ): THREE.MeshBasicMaterial {
    if (typeof document === 'undefined') {
      const mat = new THREE.MeshBasicMaterial({
        color: fallbackHex,
        toneMapped: true,
        name: `Pit_Sign_${key}`,
      });
      this.materials.push(mat);
      return mat;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    draw(ctx);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.textures.push(tex);
    // Use reflection-free matte MeshBasicMaterial so signage never washes out with glare under sun, dusk, or headlights
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: 0xdce2e8,
      toneMapped: true,
      name: `Pit_Sign_${key}`,
    });
    this.materials.push(mat);
    this.signMaterials.push(mat);
    return mat;
  }

  private buildConfiguredPitLane(samples: SplinePoint[], pit: CircuitPitLaneConfig): void {
    const totalSamples = samples.length;
    const totalLengthM = Math.max(
      1,
      samples[totalSamples - 1].distance +
        samples[totalSamples - 1].position.distanceTo(samples[0].position)
    );

    this.pitEntryDistanceM = pit.entryStartM;
    this.pitExitDistanceM = pit.exitEndM;
    this.pitBoxes = [];
    this.pitCorridorPoints = [];
    this.pitCorridorHalfWidths = [];

    const unwrapRelativeTo = (d: number, anchor: number): number => {
      let val = d;
      if (val < anchor - 50) val += totalLengthM;
      return val;
    };

    const wallStartUnwrapped = pit.wallStartM;
    const wallEndUnwrapped = unwrapRelativeTo(pit.wallEndM, wallStartUnwrapped);
    const exitEndUnwrapped = unwrapRelativeTo(pit.exitEndM, wallStartUnwrapped);

    // Precompute drivable pit corridor centerline points for fast O(N) isInPitLane checks across entry + exit
    const entryAnchor = wallStartUnwrapped - Math.max(0, ((wallStartUnwrapped - pit.entryStartM + totalLengthM) % totalLengthM));
    for (let d = entryAnchor; d <= exitEndUnwrapped; d += 15.0) {
      if (pit.hairpinBypass && d > pit.hairpinBypass.fromDistM && d < pit.hairpinBypass.toDistM) {
        continue; // Populated accurately from Hermite bypass curve below
      }
      const pose = this.samplePoseAtWrappedDistance(samples, d, totalLengthM);
      const fwd = pose.tangent;
      const driverRight = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
      const pitDir = pit.side === 'right' ? driverRight : driverRight.negate();
      const offset =
        d >= 450 && d <= 2000 && pit.exitWallOffsetM !== undefined
          ? pit.exitWallOffsetM + 3.0
          : pit.wallOffsetM + 5.2;
      this.pitCorridorPoints.push(pose.position.clone().addScaledVector(pitDir, offset));
      this.pitCorridorHalfWidths.push(pit.laneWidthM * 0.5);
    }

    const pitWallMat = new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      roughness: 0.90,
      metalness: 0.02,
      envMapIntensity: 0.04,
      name: 'Pit_Wall_Concrete',
    });
    const pitDeckMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0.15, 0.16, 0.18),
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      name: 'Pit_Bypass_Asphalt',
    });
    const pitInfillMat = pitDeckMat.clone();
    pitInfillMat.name = 'Pit_Infill_Asphalt';
    pitInfillMat.polygonOffset = true;
    pitInfillMat.polygonOffsetFactor = 4;
    pitInfillMat.polygonOffsetUnits = 4;
    const pitTealMat = new THREE.MeshStandardMaterial({
      color: 0x1b8f8c,
      roughness: 0.90,
      metalness: 0.02,
      envMapIntensity: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
      name: 'Pit_Teal_Runoff',
    });
    const pitBelgianMat = (() => {
      if (typeof document === 'undefined') {
        const mat = new THREE.MeshStandardMaterial({
          color: 0xc8a430,
          roughness: 0.90,
          metalness: 0.02,
          envMapIntensity: 0.04,
          polygonOffset: true,
          polygonOffsetFactor: 2,
          polygonOffsetUnits: 2,
          name: 'Pit_Belgian_Runoff_Stripes',
        });
        this.materials.push(mat);
        return mat;
      }
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext('2d')!;
      // Authentic Spa white / yellow / red / cream / dark-grey longitudinal runoff stripes (u=0 track/pit edge -> u=1 outward)
      const bands: Array<[number, string]> = [
        [0.0, '#e5dcc5'],
        [0.18, '#e2b926'],
        [0.44, '#c82b2b'],
        [0.74, '#e5dcc5'],
        [0.88, '#24272c'],
        [1.0, '#24272c'],
      ];
      for (let i = 0; i < bands.length - 1; i++) {
        ctx.fillStyle = bands[i][1];
        ctx.fillRect(bands[i][0] * 256, 0, (bands[i + 1][0] - bands[i][0]) * 256 + 1, 64);
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      this.textures.push(tex);
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.90,
        metalness: 0.02,
        envMapIntensity: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
        name: 'Pit_Belgian_Runoff_Stripes',
      });
      this.materials.push(mat);
      return mat;
    })();
    const whiteLineMat = new THREE.MeshBasicMaterial({
      color: 0xd8dee6,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      name: 'Pit_Lane_White_Line',
    });
    const pitStopLineMat = new THREE.MeshBasicMaterial({
      color: 0xd92626,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      name: 'Pit_Speed_Threshold_Line',
    });
    const lollipopMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.55,
      metalness: 0.35,
      envMapIntensity: 0.12,
      name: 'Pit_Lollipop_Steel',
    });
    const activeMarkMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.72,
      name: 'Pit_Box_Active_Mark',
    });
    const otherMarkMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.62,
      name: 'Pit_Box_Mark',
    });
    const activeSignMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      name: 'Pit_Lollipop_Active_Sign',
    });
    const otherSignMat = new THREE.MeshBasicMaterial({
      color: 0x71717a,
      name: 'Pit_Lollipop_Sign',
    });
    const postMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.85,
      metalness: 0.15,
      envMapIntensity: 0.08,
      name: 'Pit_Marker_Post',
    });
    const signBackMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.0,
      name: 'Pit_Sign_Back',
    });
    this.materials.push(
      pitWallMat,
      pitDeckMat,
      pitInfillMat,
      pitTealMat,
      whiteLineMat,
      pitStopLineMat,
      lollipopMat,
      activeMarkMat,
      otherMarkMat,
      activeSignMat,
      otherSignMat,
      postMat,
      signBackMat
    );

    const up = new THREE.Vector3(0, 1, 0);
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const faceGeo = new THREE.PlaneGeometry(1, 1);

    const sideSign = pit.side === 'right' ? 1 : -1;
    const buildTangentBasis = (fwd: THREE.Vector3, targetMat: THREE.Matrix4): void => {
      const zAxis = fwd.clone().normalize();
      const xAxis = new THREE.Vector3().crossVectors(up, zAxis).normalize(); // driver left
      const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
      targetMat.makeBasis(xAxis, yAxis, zAxis);
    };

    const getPitDir = (fwd: THREE.Vector3): THREE.Vector3 => {
      const driverRight = new THREE.Vector3().crossVectors(fwd, up).normalize();
      return pit.side === 'right' ? driverRight : driverRight.negate();
    };

    const rotMat = new THREE.Matrix4();
    const wallHeightM = 1.10;
    const wallThicknessM = 0.45;

    // Helper: build indexed continuous extruded concrete wall along spine pts (matches BoxGeometry attributes for batching)
    const buildContinuousWallGeometry = (
      pts: THREE.Vector3[],
      heightM: number,
      thicknessM: number
    ): THREE.BufferGeometry => {
      const n = pts.length;
      const hw = thicknessM * 0.5;
      const rightDirs: THREE.Vector3[] = [];
      let accumDist = 0;
      const cumDist: number[] = [0];
      for (let i = 0; i < n; i++) {
        if (i > 0) {
          accumDist += pts[i].distanceTo(pts[i - 1]);
          cumDist.push(accumDist);
        }
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(n - 1, i + 1)];
        const tan = new THREE.Vector3(next.x - prev.x, 0, next.z - prev.z);
        if (tan.lengthSq() < 1e-6) tan.set(0, 0, 1);
        tan.normalize();
        const right = new THREE.Vector3().crossVectors(tan, up).normalize();
        rightDirs.push(right);
      }

      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];

      const pushQuadStrip = (getPair: (i: number) => [THREE.Vector3, THREE.Vector3], flip = false): void => {
        const base = positions.length / 3;
        for (let i = 0; i < n; i++) {
          const [a, b] = getPair(i);
          positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
          const uCoord = cumDist[i] * 0.25;
          uvs.push(uCoord, 0, uCoord, 1);
        }
        for (let i = 0; i < n - 1; i++) {
          const i0 = base + i * 2;
          const i1 = i0 + 1;
          const i2 = i0 + 2;
          const i3 = i0 + 3;
          if (!flip) {
            indices.push(i0, i1, i2, i1, i3, i2);
          } else {
            indices.push(i0, i2, i1, i1, i2, i3);
          }
        }
      };

      const pAt = (i: number, side: -1 | 1, dy: number): THREE.Vector3 => {
        const p = pts[i];
        const r = rightDirs[i];
        return new THREE.Vector3(p.x + r.x * side * hw, p.y + dy, p.z + r.z * side * hw);
      };
      const yBot = -0.05;
      const yTop = heightM - 0.05;

      // Left face (-r), Right face (+r), Top face (+up)
      pushQuadStrip((i) => [pAt(i, -1, yBot), pAt(i, -1, yTop)], false);
      pushQuadStrip((i) => [pAt(i, 1, yTop), pAt(i, 1, yBot)], false);
      pushQuadStrip((i) => [pAt(i, -1, yTop), pAt(i, 1, yTop)], false);

      // Start & end caps
      const addCap = (idx: number, reverse: boolean): void => {
        const base = positions.length / 3;
        const lb = pAt(idx, -1, yBot);
        const lt = pAt(idx, -1, yTop);
        const rt = pAt(idx, 1, yTop);
        const rb = pAt(idx, 1, yBot);
        positions.push(lb.x, lb.y, lb.z, lt.x, lt.y, lt.z, rt.x, rt.y, rt.z, rb.x, rb.y, rb.z);
        uvs.push(0, 0, 0, 1, 1, 1, 1, 0);
        if (!reverse) {
          indices.push(base, base + 3, base + 1, base + 1, base + 3, base + 2);
        } else {
          indices.push(base, base + 1, base + 3, base + 1, base + 2, base + 3);
        }
      };
      addCap(0, false);
      addCap(n - 1, true);

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      return geo;
    };

    // Helper: build indexed continuous ground ribbon along spine pts
    const buildContinuousRibbonGeometry = (
      pts: THREE.Vector3[],
      widthM: number,
      yOffsetM: number
    ): THREE.BufferGeometry => {
      const n = pts.length;
      const hw = widthM * 0.5;
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      let accumDist = 0;

      for (let i = 0; i < n; i++) {
        if (i > 0) accumDist += pts[i].distanceTo(pts[i - 1]);
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(n - 1, i + 1)];
        const tan = new THREE.Vector3(next.x - prev.x, 0, next.z - prev.z);
        if (tan.lengthSq() < 1e-6) tan.set(0, 0, 1);
        tan.normalize();
        const r = new THREE.Vector3().crossVectors(tan, up).normalize();
        const p = pts[i];
        positions.push(
          p.x - r.x * hw, p.y + yOffsetM, p.z - r.z * hw,
          p.x + r.x * hw, p.y + yOffsetM, p.z + r.z * hw
        );
        const vCoord = accumDist * 0.1;
        uvs.push(0, vCoord, 1, vCoord);
      }

      for (let i = 0; i < n - 1; i++) {
        const i0 = i * 2;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        indices.push(i0, i1, i2, i1, i3, i2);
      }

      // Guarantee +Y upward winding for both left-side and right-side ribbons (visual + Rapier colliders)
      let nySum = 0;
      for (let t = 0; t < indices.length; t += 3) {
        const ia = indices[t] * 3;
        const ib = indices[t + 1] * 3;
        const ic = indices[t + 2] * 3;
        const ux = positions[ib] - positions[ia];
        const uz = positions[ib + 2] - positions[ia + 2];
        const vx = positions[ic] - positions[ia];
        const vz = positions[ic + 2] - positions[ia + 2];
        nySum += uz * vx - ux * vz;
      }
      if (nySum < 0) {
        for (let t = 0; t < indices.length; t += 3) {
          const tmp = indices[t + 1];
          indices[t + 1] = indices[t + 2];
          indices[t + 2] = tmp;
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      return geo;
    };

    // Helper: build indexed continuous variable-width ribbon between leftPts and rightPts
    const buildVariableRibbonGeometry = (
      leftPts: THREE.Vector3[],
      rightPts: THREE.Vector3[],
      yOffsetL: number | number[],
      yOffsetR: number | number[] = yOffsetL
    ): THREE.BufferGeometry => {
      const n = Math.min(leftPts.length, rightPts.length);
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      let accumDist = 0;

      for (let i = 0; i < n; i++) {
        if (i > 0) {
          accumDist += leftPts[i].distanceTo(leftPts[i - 1]);
        }
        const l = leftPts[i];
        const r = rightPts[i];
        const yL = Array.isArray(yOffsetL) ? (yOffsetL[i] ?? 0) : yOffsetL;
        const yR = Array.isArray(yOffsetR) ? (yOffsetR[i] ?? 0) : yOffsetR;
        positions.push(l.x, l.y + yL, l.z, r.x, r.y + yR, r.z);
        const vCoord = accumDist * 0.1;
        uvs.push(0, vCoord, 1, vCoord);
      }

      for (let i = 0; i < n - 1; i++) {
        const i0 = i * 2;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        indices.push(i0, i1, i2, i1, i3, i2);
      }

      // Guarantee +Y upward winding for both left-side and right-side ribbons (visual + Rapier colliders)
      let nySum = 0;
      for (let t = 0; t < indices.length; t += 3) {
        const ia = indices[t] * 3;
        const ib = indices[t + 1] * 3;
        const ic = indices[t + 2] * 3;
        const ux = positions[ib] - positions[ia];
        const uz = positions[ib + 2] - positions[ia + 2];
        const vx = positions[ic] - positions[ia];
        const vz = positions[ic + 2] - positions[ia + 2];
        nySum += uz * vx - ux * vz;
      }
      if (nySum < 0) {
        for (let t = 0; t < indices.length; t += 3) {
          const tmp = indices[t + 1];
          indices[t + 1] = indices[t + 2];
          indices[t + 2] = tmp;
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      return geo;
    };

    // Helper: build continuous concrete dividing pit wall + painted white lane lines over [startUnw .. endUnw]
    const buildWallAndLinesSegment = (
      startUnw: number,
      endUnw: number,
      wallOffsetM: number,
      includeFastDivider: boolean,
      fastDividerEndUnw?: number
    ): void => {
      const span = Math.max(8, endUnw - startUnw);
      const count = Math.max(2, Math.round(span / 8.0));
      const fastDivOffsetM = wallOffsetM + 5.2;
      const innerEdgeOffsetM = wallOffsetM + 0.50;

      for (let s = 0; s < count; s++) {
        const d0 = startUnw + (s / count) * span;
        const d1 = startUnw + ((s + 1) / count) * span;
        const dMid = 0.5 * (d0 + d1);
        const p0 = this.samplePoseAtWrappedDistance(samples, d0, totalLengthM);
        const p1 = this.samplePoseAtWrappedDistance(samples, d1, totalLengthM);
        const pMid = this.samplePoseAtWrappedDistance(samples, dMid, totalLengthM);

        const segFwd = new THREE.Vector3().subVectors(p1.position, p0.position);
        const segLen = Math.max(1.0, segFwd.length());
        segFwd.normalize();
        const pitDirMid = getPitDir(pMid.tangent);
        const wallCenter = new THREE.Vector3()
          .lerpVectors(p0.position, p1.position, 0.5)
          .addScaledVector(pitDirMid, wallOffsetM);

        buildTangentBasis(segFwd, rotMat);

        const wallSeg = new THREE.Mesh(boxGeo, pitWallMat);
        wallSeg.name = `Pit_Wall_Seg_${Math.round(dMid)}`;
        wallSeg.scale.set(wallThicknessM, wallHeightM, segLen * 1.02);
        wallSeg.position.set(wallCenter.x, wallCenter.y + wallHeightM * 0.5 - 0.05, wallCenter.z);
        wallSeg.quaternion.setFromRotationMatrix(rotMat);
        wallSeg.castShadow = true;
        wallSeg.receiveShadow = true;
        this.group.add(wallSeg);

        if (includeFastDivider && (fastDividerEndUnw === undefined || dMid <= fastDividerEndUnw)) {
          const divLine = new THREE.Mesh(boxGeo, whiteLineMat);
          divLine.scale.set(0.18, 0.02, segLen * 1.02);
          const divCenter = new THREE.Vector3()
            .lerpVectors(p0.position, p1.position, 0.5)
            .addScaledVector(pitDirMid, fastDivOffsetM);
          divLine.position.set(divCenter.x, divCenter.y + 0.025, divCenter.z);
          divLine.quaternion.setFromRotationMatrix(rotMat);
          this.group.add(divLine);
        }

        const edgeLine = new THREE.Mesh(boxGeo, whiteLineMat);
        edgeLine.scale.set(0.16, 0.02, segLen * 1.02);
        const edgeCenter = new THREE.Vector3()
          .lerpVectors(p0.position, p1.position, 0.5)
          .addScaledVector(pitDirMid, innerEdgeOffsetM);
        edgeLine.position.set(edgeCenter.x, edgeCenter.y + 0.025, edgeCenter.z);
        edgeLine.quaternion.setFromRotationMatrix(rotMat);
        this.group.add(edgeLine);

        if (s % 2 === 0 || s === count - 1) {
          const yaw = Math.atan2(segFwd.x, segFwd.z);
          const bodyDesc = RAPIER.RigidBodyDesc.fixed()
            .setTranslation(wallCenter.x, wallCenter.y + wallHeightM * 0.5, wallCenter.z)
            .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) });
          const rb = this.rapierWorld.createRigidBody(bodyDesc);
          const colDesc = RAPIER.ColliderDesc.cuboid(wallThicknessM * 0.5, wallHeightM * 0.55, segLen * 0.55)
            .setFriction(0.15)
            .setRestitution(0.05);
          this.colliders.push(this.rapierWorld.createCollider(colDesc, rb));
        }
      }
    };

    const roadway = pit.roadwayPoints;
    const hasSurveyedRoadway = Boolean(roadway && roadway.length >= 2);

    const pitSideSignVal = pit.side === 'right' ? 1 : -1;
    const getSurveyedPoseAtDist = (
      wrappedDistM: number
    ): { position: THREE.Vector3; tangent: THREE.Vector3; rDir: THREE.Vector3; widthM: number } | null => {
      if (!roadway || roadway.length < 2) return null;
      const rnLocal = roadway.length;
      const unw: number[] = [];
      let prevU = roadway[0].trackDistM;
      for (let i = 0; i < rnLocal; i++) {
        let u = roadway[i].trackDistM;
        while (u < prevU - 500) u += totalLengthM;
        prevU = u;
        unw.push(u);
      }
      let targetU = wrappedDistM;
      while (targetU < unw[0] - 50) targetU += totalLengthM;
      if (targetU <= unw[0]) {
        const tan = new THREE.Vector3(
          roadway[1].x - roadway[0].x,
          roadway[1].y - roadway[0].y,
          roadway[1].z - roadway[0].z
        ).normalize();
        const hTan = new THREE.Vector3(tan.x, 0, tan.z).normalize();
        const rDir = new THREE.Vector3().crossVectors(hTan, up).normalize().multiplyScalar(pitSideSignVal);
        return {
          position: new THREE.Vector3(roadway[0].x, roadway[0].y, roadway[0].z),
          tangent: tan,
          rDir,
          widthM: roadway[0].widthM,
        };
      }
      if (targetU >= unw[rnLocal - 1]) {
        const tan = new THREE.Vector3(
          roadway[rnLocal - 1].x - roadway[rnLocal - 2].x,
          roadway[rnLocal - 1].y - roadway[rnLocal - 2].y,
          roadway[rnLocal - 1].z - roadway[rnLocal - 2].z
        ).normalize();
        const hTan = new THREE.Vector3(tan.x, 0, tan.z).normalize();
        const rDir = new THREE.Vector3().crossVectors(hTan, up).normalize().multiplyScalar(pitSideSignVal);
        return {
          position: new THREE.Vector3(
            roadway[rnLocal - 1].x,
            roadway[rnLocal - 1].y,
            roadway[rnLocal - 1].z
          ),
          tangent: tan,
          rDir,
          widthM: roadway[rnLocal - 1].widthM,
        };
      }
      let idx = 0;
      for (let i = 0; i < rnLocal - 1; i++) {
        if (targetU >= unw[i] && targetU <= unw[i + 1]) {
          idx = i;
          break;
        }
      }
      const spanU = Math.max(1e-4, unw[idx + 1] - unw[idx]);
      const frac = Math.max(0, Math.min(1, (targetU - unw[idx]) / spanU));
      const a = roadway[idx];
      const b = roadway[idx + 1];
      const pos = new THREE.Vector3(
        THREE.MathUtils.lerp(a.x, b.x, frac),
        THREE.MathUtils.lerp(a.y, b.y, frac),
        THREE.MathUtils.lerp(a.z, b.z, frac)
      );
      const tan = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
      const hTan = new THREE.Vector3(tan.x, 0, tan.z).normalize();
      const rDir = new THREE.Vector3().crossVectors(hTan, up).normalize().multiplyScalar(pitSideSignVal);
      return {
        position: pos,
        tangent: tan,
        rDir,
        widthM: THREE.MathUtils.lerp(a.widthM, b.widthM, frac),
      };
    };

    // 1. Concrete Dividing Pit Wall + Smooth 1.25m C1 Catmull-Rom Trimesh Deck + White Lines + Island Infills
    if (hasSurveyedRoadway && roadway) {
      const monza = this.circuitId === 'monza';
      const rp = roadway;
      const rn = rp.length;
      this.pitCorridorPoints = [];
      this.pitCorridorHalfWidths = [];

      const rawUnwDists: number[] = [];
      let lastUnw = rp[0].trackDistM;
      for (let i = 0; i < rn; i++) {
        let uDist = rp[i].trackDistM;
        while (uDist < lastUnw - 500) uDist += totalLengthM;
        lastUnw = uDist;
        rawUnwDists.push(uDist);
      }

      // C1 Catmull-Rom upsampling (subSteps = 4 -> ~1.25m spacing matching TrackMeshGenerator)
      const catmullScalar = (v0: number, v1: number, v2: number, v3: number, t: number): number => {
        const t2 = t * t;
        const t3 = t2 * t;
        return (
          0.5 *
          (2 * v1 +
            (-v0 + v2) * t +
            (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 +
            (-v0 + 3 * v1 - 3 * v2 + v3) * t3)
        );
      };
      const ghostStart = {
        x: 2 * rp[0].x - rp[1].x,
        y: 2 * rp[0].y - rp[1].y,
        z: 2 * rp[0].z - rp[1].z,
        widthM: rp[0].widthM,
        outerApronOffsetM: rp[0].outerApronOffsetM,
      };
      const ghostEnd = {
        x: 2 * rp[rn - 1].x - rp[rn - 2].x,
        y: 2 * rp[rn - 1].y - rp[rn - 2].y,
        z: 2 * rp[rn - 1].z - rp[rn - 2].z,
        widthM: rp[rn - 1].widthM,
        outerApronOffsetM: rp[rn - 1].outerApronOffsetM,
      };
      const getNode = (idx: number) => (idx < 0 ? ghostStart : idx >= rn ? ghostEnd : rp[idx]);

      const subSteps = 4;
      const denseSpinePts: THREE.Vector3[] = [];
      const denseWidths: number[] = [];
      const denseUnwDists: number[] = [];
      const denseWrappedDists: number[] = [];
      const denseHasInnerWall: boolean[] = [];
      const denseHasBlendLine: boolean[] = [];
      const denseOuterApronOffset: number[] = [];

      for (let i = 0; i < rn - 1; i++) {
        const n0 = getNode(i - 1);
        const n1 = rp[i];
        const n2 = rp[i + 1];
        const n3 = getNode(i + 2);
        const sCount = i === rn - 2 ? subSteps + 1 : subSteps;
        for (let s = 0; s < sCount; s++) {
          const t = Math.min(1, s / subSteps);
          const x = catmullScalar(n0.x, n1.x, n2.x, n3.x, t);
          const y = catmullScalar(n0.y, n1.y, n2.y, n3.y, t);
          const z = catmullScalar(n0.z, n1.z, n2.z, n3.z, t);
          const widthM = Math.max(0.6, catmullScalar(n0.widthM, n1.widthM, n2.widthM, n3.widthM, t));
          const outerApronOffsetM = Math.max(
            0.48,
            catmullScalar(
              n0.outerApronOffsetM ?? 0.48,
              n1.outerApronOffsetM ?? 0.48,
              n2.outerApronOffsetM ?? 0.48,
              n3.outerApronOffsetM ?? 0.48,
              t
            )
          );
          const uDist = rawUnwDists[i] + (rawUnwDists[i + 1] - rawUnwDists[i]) * t;
          const wDist = ((uDist % totalLengthM) + totalLengthM) % totalLengthM;

          denseSpinePts.push(new THREE.Vector3(x, y, z));
          denseWidths.push(widthM);
          denseUnwDists.push(uDist);
          denseWrappedDists.push(wDist);
          denseHasInnerWall.push(t < 0.5 ? n1.hasInnerWall : n2.hasInnerWall);
          denseHasBlendLine.push(t < 0.5 ? Boolean(n1.hasBlendLine) : Boolean(n2.hasBlendLine));
          denseOuterApronOffset.push(outerApronOffsetM);
        }
      }

      const dn = denseSpinePts.length;
      const pitSideSign = pit.side === 'right' ? 1 : -1;
      const denseRightDirs: THREE.Vector3[] = [];
      const denseInnerEdgePts: THREE.Vector3[] = [];
      const denseOuterEdgePts: THREE.Vector3[] = [];
      const denseDeckYOff: number[] = [];

      for (let k = 0; k < dn; k++) {
        const prev = denseSpinePts[Math.max(0, k - 1)];
        const next = denseSpinePts[Math.min(dn - 1, k + 1)];
        const tan = new THREE.Vector3(next.x - prev.x, 0, next.z - prev.z);
        if (tan.lengthSq() < 1e-6) tan.set(0, 0, 1);
        tan.normalize();
        const rDir = new THREE.Vector3().crossVectors(tan, up).normalize().multiplyScalar(pitSideSign);
        denseRightDirs.push(rDir);

        const hw = denseWidths[k] * 0.5;
        denseInnerEdgePts.push(denseSpinePts[k].clone().addScaledVector(rDir, -hw));
        denseOuterEdgePts.push(denseSpinePts[k].clone().addScaledVector(rDir, hw));

        // 0.000m vertical entry & exit seams ramping smoothly over 15m (12 substeps) to +0.012m separated deck
        const rampIn = Math.min(1, k / 12);
        const rampOut = Math.min(1, (dn - 1 - k) / 12);
        const rMin = Math.min(rampIn, rampOut);
        denseDeckYOff.push(0.012 * 0.5 * (1 - Math.cos(Math.PI * rMin)));

        if (k % 2 === 0 || k === dn - 1) {
          this.pitCorridorPoints.push(denseSpinePts[k].clone());
          this.pitCorridorHalfWidths.push(hw);
        }
      }

      // Flush-clamp Pit_Roadway_Deck inner edge strictly outside closest 2D main track white line & blend merge height
      for (let k = 0; k < dn; k++) {
        const inPt = denseInnerEdgePts[k];
        // Find closest main-track sample in 2D XZ so tight curves (e.g. Bus Stop T18-T19) never drift past white line
        const basePose = this.samplePoseAtWrappedDistance(samples, denseUnwDists[k], totalLengthM);
        let bestS = 0;
        let bestD2 = Infinity;
        for (let s = 0; s < samples.length; s++) {
          const d2 = (inPt.x - samples[s].position.x) ** 2 + (inPt.z - samples[s].position.z) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestS = s;
          }
        }
        const nearSp = samples[bestS];
        // Project along the local tangent before sampling elevation. Snapping
        // to a 5 m station made the deck edge staircase up Raidillon.
        const along = inPt.clone().sub(nearSp.position).dot(nearSp.tangent);
        const pose = bestD2 < 900
          ? this.samplePoseAtWrappedDistance(samples, nearSp.distance + along, totalLengthM)
          : basePose;
        const tDir = getPitDir(pose.tangent);
        const halfW = (pose.trackWidth || 13.0) * 0.5;
        const innerLat = (inPt.x - pose.position.x) * tDir.x + (inPt.z - pose.position.z) * tDir.z;
        const minClearLat = halfW + 0.06;
        if (innerLat > -5.0 && innerLat < minClearLat) {
          inPt.addScaledVector(tDir, minClearLat - innerLat);
        }
        const effLat = Math.max(halfW, (inPt.x - pose.position.x) * tDir.x + (inPt.z - pose.position.z) * tDir.z);
        if (effLat > -5.0 && effLat < halfW + 2.4) {
          const trackSurfaceY = this.surfaceYAtPitOffset(pose, Math.min(halfW, effLat), halfW, pit.side === 'right');
          const tLin = 1 - Math.max(0, Math.min(1, (effLat - minClearLat) / 2.34));
          const w = tLin * tLin * (3 - 2 * tLin);
          inPt.y = THREE.MathUtils.lerp(inPt.y, trackSurfaceY - 0.002 - denseDeckYOff[k], w);
          if (k < 28 || k > dn - 29) {
            denseOuterEdgePts[k].y = THREE.MathUtils.lerp(
              denseOuterEdgePts[k].y,
              trackSurfaceY - 0.002 - denseDeckYOff[k],
              w * 0.75
            );
          }
        }
      }

      // Main Smooth Continuous Visual Pit Roadway Deck (1.25m C1 stations)
      const roadwayDeckMesh = new THREE.Mesh(
        buildVariableRibbonGeometry(denseInnerEdgePts, denseOuterEdgePts, denseDeckYOff),
        pitDeckMat
      );
      roadwayDeckMesh.name = 'Pit_Roadway_Deck';
      roadwayDeckMesh.receiveShadow = true;
      this.group.add(roadwayDeckMesh);

      // Use exactly the rendered triangles for wheel contacts, including banked edges.
      const addPavementCollider = (geometry: THREE.BufferGeometry) => {
        const positions = geometry.getAttribute('position');
        const indices = new Uint32Array(geometry.getIndex()!.array);
        let verts: Float32Array;
        if (monza && geometry === roadwayDeckMesh.geometry) {
          // A wheel ray exactly on a shared edge can miss both faces after
          // float32 rounding. Extend each triangle within its own plane by
          // a fraction of a millimetre across the seam, without a second deck.
          verts = new Float32Array(indices.length*3);
          const center = new THREE.Vector3(), v = new THREE.Vector3();
          for (let i=0; i<indices.length; i+=3) {
            center.set(0,0,0);
            for (let k=i;k<i+3;k++) center.add(v.fromBufferAttribute(positions,indices[k]));
            center.multiplyScalar(1/3);
            for (let k=i;k<i+3;k++) {
              v.fromBufferAttribute(positions,indices[k]).lerp(center,-.0005).toArray(verts,k*3);
              indices[k]=k;
            }
          }
        } else verts = new Float32Array(positions.array);
        const desc = RAPIER.ColliderDesc.trimesh(verts,indices).setFriction(1).setRestitution(0);
        const col = this.rapierWorld.createCollider(desc);
        (col as any).userData = { surface: 'asphalt' };
        this.colliders.push(col);
      };
      addPavementCollider(roadwayDeckMesh.geometry);

      // Extract smooth 2.5m-spaced stations (stride 2) for walls, painted white lines, and infill strips
      const wStep = monza ? 1 : 2;
      const smoothIndices: number[] = [];
      for (let k = 0; k < dn; k += wStep) smoothIndices.push(k);
      if (smoothIndices[smoothIndices.length - 1] !== dn - 1) smoothIndices.push(dn - 1);

      const outerLinePts: THREE.Vector3[] = [];
      const innerSepPts: THREE.Vector3[] = [];
      for (const k of smoothIndices) {
        const hw = denseWidths[k] * 0.5;
        const inset = Math.min(0.22, hw * 0.35);
        outerLinePts.push(denseOuterEdgePts[k].clone().addScaledVector(denseRightDirs[k], -inset));
        if (!denseHasBlendLine[k]) innerSepPts.push(denseInnerEdgePts[k].clone());
        else if (monza && k>0 && k+1<dn && (!denseHasBlendLine[k-1] || !denseHasBlendLine[k+1])) {
          // Both paint runs must share an endpoint at the change of width.
          innerSepPts.push(denseInnerEdgePts[k].clone());
        }
      }

      // Compute continuous Outer Perimeter Wall strictly outside pit tarmac edge
      // Anchored flush to main-track Armco at barrierBypassRanges start/end (zero pinch or jump)
      const bypassStartM = pit.barrierBypassRanges?.[0]?.startM;
      const bypassEndM = pit.barrierBypassRanges?.[0]?.endM;
      const entryUnwStart =
        bypassStartM !== undefined
          ? Math.min(denseUnwDists[0] - 2.0, unwrapRelativeTo(bypassStartM, denseUnwDists[0]))
          : denseUnwDists[0] - 20;
      const exitUnwEnd =
        bypassEndM !== undefined
          ? Math.max(denseUnwDists[dn - 1] + 2.0, unwrapRelativeTo(bypassEndM, wallStartUnwrapped))
          : Math.max(denseUnwDists[dn - 1] + 15, exitEndUnwrapped + 15);
      const outerWallPts: THREE.Vector3[] = [];
      const outerWallUnw: number[] = [];
      const outerWallRefEdge: THREE.Vector3[] = [];
      const outerWallRefDir: THREE.Vector3[] = [];

      const getMainArmcoInfoAtUnw = (dU: number) => {
        const pose = this.samplePoseAtWrappedDistance(samples, dU, totalLengthM);
        const dir = getPitDir(pose.tangent);
        const halfW = (pose.trackWidth || 12.5) * 0.5;
        const wrapped = ((dU % totalLengthM) + totalLengthM) % totalLengthM;
        const idx = Math.round((wrapped / totalLengthM) * (samples.length - 1)) % samples.length;
        const barArr = pit.side === 'right' ? this.features?.leftBarrierM : this.features?.rightBarrierM;
        const barSetback = barArr?.[idx] ?? 4.6;
        const lat = halfW + 1.25 + barSetback;
        const pt = pose.position.clone().addScaledVector(dir, lat);
        pt.y = this.surfaceYAtPitOffset(pose, lat, halfW, pit.side === 'right');
        return {
          pose,
          dir,
          halfW,
          lat,
          pt,
        };
      };

      const entryArmco = getMainArmcoInfoAtUnw(entryUnwStart);
      const exitArmco = getMainArmcoInfoAtUnw(exitUnwEnd);
      const entryStartEdgeLat =
        (denseOuterEdgePts[0].x - entryArmco.pose.position.x) * entryArmco.dir.x +
        (denseOuterEdgePts[0].z - entryArmco.pose.position.z) * entryArmco.dir.z;
      // Anchor outerWallPts[k=0] cleanly outside denseOuterEdgePts[0] with minimum 0.85m clearance so entry throat never clips Pit_Outer_Wall
      const preEntrySpan = Math.max(2.5, denseUnwDists[0] - entryUnwStart);
      const preEntrySteps = Math.max(1, Math.round(preEntrySpan / 2.5));
      for (let step = 0; step < preEntrySteps; step++) {
        const frac = step / preEntrySteps;
        const dU = entryUnwStart + frac * preEntrySpan;
        const info = getMainArmcoInfoAtUnw(dU);
        const targetLat = THREE.MathUtils.lerp(
          info.lat,
          Math.max(info.lat, entryStartEdgeLat + 0.85),
          0.5 * (1 - Math.cos(Math.PI * frac))
        );
        const p = info.pose.position.clone().addScaledVector(info.dir, targetLat);
        p.y = THREE.MathUtils.lerp(entryArmco.pt.y, denseOuterEdgePts[0].y, frac);
        outerWallPts.push(p);
        outerWallUnw.push(dU);
        outerWallRefEdge.push(p.clone());
        outerWallRefDir.push(info.dir);
      }

      const entryThroatEndUnw = denseUnwDists[0] + 24.0;
      const exitMergeStartUnw = denseUnwDists[dn - 1] - 135.0;
      for (const k of smoothIndices) {
        const uD = denseUnwDists[k];
        const edgePt = denseOuterEdgePts[k]
          .clone()
          .addScaledVector(denseRightDirs[k], Math.max(0.48, denseOuterApronOffset[k]));
        if (uD <= entryThroatEndUnw) {
          const info = getMainArmcoInfoAtUnw(uD);
          const edgeLat =
            (edgePt.x - info.pose.position.x) * info.dir.x +
            (edgePt.z - info.pose.position.z) * info.dir.z;
          const fadeOut = 1.0 - Math.max(0, Math.min(1, (uD - denseUnwDists[0]) / 24.0));
          const minEnvLat = info.lat * (0.5 * (1 - Math.cos(Math.PI * fadeOut)));
          if (edgeLat < minEnvLat) {
            edgePt.copy(info.pose.position).addScaledVector(info.dir, minEnvLat);
            edgePt.y = denseOuterEdgePts[k].y;
          }
        } else if (uD >= exitMergeStartUnw) {
          const info = getMainArmcoInfoAtUnw(uD);
          const edgeLat =
            (edgePt.x - info.pose.position.x) * info.dir.x +
            (edgePt.z - info.pose.position.z) * info.dir.z;
          const rampIn = Math.max(0, Math.min(1, (uD - exitMergeStartUnw) / 65.0));
          const smoothWeight = 0.5 * (1 - Math.cos(Math.PI * rampIn));
          const targetLat = THREE.MathUtils.lerp(edgeLat, Math.max(edgeLat, info.lat), smoothWeight);
          edgePt.copy(info.pose.position).addScaledVector(info.dir, targetLat);
          edgePt.y = denseOuterEdgePts[k].y;
        }
        outerWallPts.push(edgePt);
        outerWallUnw.push(uD);
        outerWallRefEdge.push(denseOuterEdgePts[k]);
        outerWallRefDir.push(denseRightDirs[k]);
      }

      const lastOuterPt = outerWallPts[outerWallPts.length - 1].clone();
      const postExitSpan = Math.max(2.5, exitUnwEnd - denseUnwDists[dn - 1]);
      const postExitSteps = Math.max(1, Math.round(postExitSpan / 2.5));
      for (let step = 1; step <= postExitSteps; step++) {
        const frac = step / postExitSteps;
        const dU = denseUnwDists[dn - 1] + frac * postExitSpan;
        const info = getMainArmcoInfoAtUnw(dU);
        const lastLat =
          (lastOuterPt.x - exitArmco.pose.position.x) * exitArmco.dir.x +
          (lastOuterPt.z - exitArmco.pose.position.z) * exitArmco.dir.z;
        const targetLat = THREE.MathUtils.lerp(
          lastLat,
          info.lat,
          0.5 * (1 - Math.cos(Math.PI * frac))
        );
        const p = info.pose.position.clone().addScaledVector(info.dir, targetLat);
        p.y = THREE.MathUtils.lerp(lastOuterPt.y, exitArmco.pt.y, frac);
        outerWallPts.push(p);
        outerWallUnw.push(dU);
        outerWallRefEdge.push(p.clone());
        outerWallRefDir.push(info.dir);
      }

      // Smooth outerWallPts cleanly across entry/exit curves without pulling any node inside pit tarmac
      for (let pass = 0; pass < 5; pass++) {
        const snap = outerWallPts.map((p) => p.clone());
        for (let m = 1; m < outerWallPts.length - 1; m++) {
          const uD = outerWallUnw[m];
          const nearGarage =
            pit.buildPitBuilding &&
            uD >= unwrapRelativeTo(pit.firstStallM - 10, denseUnwDists[0]) &&
            uD <= unwrapRelativeTo(pit.firstStallM, denseUnwDists[0]) +
              Math.max(pit.stallCount, pit.garageCount) * pit.stallSpacingM +
              14;
          if (nearGarage) continue;
          const sx = snap[m - 1].x * 0.25 + snap[m].x * 0.5 + snap[m + 1].x * 0.25;
          const sy = snap[m - 1].y * 0.25 + snap[m].y * 0.5 + snap[m + 1].y * 0.25;
          const sz = snap[m - 1].z * 0.25 + snap[m].z * 0.5 + snap[m + 1].z * 0.25;
          outerWallPts[m].set(sx, sy, sz);
          const refPt = outerWallRefEdge[m];
          const rDir = outerWallRefDir[m];
          const outProj = (outerWallPts[m].x - refPt.x) * rDir.x + (outerWallPts[m].z - refPt.z) * rDir.z;
          if (outProj < 0.85) {
            outerWallPts[m].addScaledVector(rDir, 0.85 - outProj);
          }
        }
      }

      if (outerWallPts.length >= 2) {
        this.pitOuterWallJunctions = {
          entryGapM: Math.hypot(
            outerWallPts[0].x - entryArmco.pt.x,
            outerWallPts[0].z - entryArmco.pt.z
          ),
          exitGapM: Math.hypot(
            outerWallPts[outerWallPts.length - 1].x - exitArmco.pt.x,
            outerWallPts[outerWallPts.length - 1].z - exitArmco.pt.z
          ),
        };
      }

      // Split Pit_Outer_Wall around pit building frontage so every garage opening has clear access to the pit lane
      const firstBldgUnw = pit.buildPitBuilding
        ? unwrapRelativeTo(pit.firstStallM - 6.0, denseUnwDists[0])
        : Infinity;
      const lastBldgUnw = pit.buildPitBuilding
        ? firstBldgUnw + Math.max(pit.stallCount, pit.garageCount) * pit.stallSpacingM - 1.5
        : -Infinity;

      const outerWallSegments: THREE.Vector3[][] = [];
      let curWallSeg: THREE.Vector3[] = [];
      for (let m = 0; m < outerWallPts.length; m++) {
        const uD = outerWallUnw[m];
        const insideBuildingFront = pit.buildPitBuilding && uD >= firstBldgUnw && uD <= lastBldgUnw;
        if (!insideBuildingFront) {
          curWallSeg.push(outerWallPts[m]);
        } else {
          if (curWallSeg.length >= 2) outerWallSegments.push(curWallSeg);
          curWallSeg = [];
        }
      }
      if (curWallSeg.length >= 2) outerWallSegments.push(curWallSeg);

      outerWallSegments.forEach((segPts, sIdx) => {
        const wMesh = new THREE.Mesh(
          buildContinuousWallGeometry(segPts, 1.25, wallThicknessM),
          pitWallMat
        );
        wMesh.name = sIdx === 0 ? 'Pit_Outer_Wall' : `Pit_Outer_Wall_${sIdx}`;
        wMesh.castShadow = true;
        wMesh.receiveShadow = true;
        this.group.add(wMesh);
      });

      // Flush Pit Outer Apron (0.00m drop along garage frontage, smoothly spanning out to Pit_Outer_Wall + 0.6m)
      const apronInnerPts: THREE.Vector3[] = [];
      const apronOuterPts: THREE.Vector3[] = [];
      const skirtInnerPts: THREE.Vector3[] = [];
      const skirtOuterPts: THREE.Vector3[] = [];
      for (let k = 0; k < dn; k++) {
        const pIn = denseOuterEdgePts[k].clone();
        const uD = denseUnwDists[k];
        const nearBldg = pit.buildPitBuilding && uD >= firstBldgUnw - 15 && uD <= lastBldgUnw + 15;
        let apronW = nearBldg ? 3.5 : Math.max(6.5, denseOuterApronOffset[k] + 0.6);
        const wallIdx = preEntrySteps + Math.round(k / wStep);
        if (wallIdx >= 0 && wallIdx < outerWallPts.length) {
          const wpOut = outerWallPts[wallIdx];
          const dWall =
            (wpOut.x - pIn.x) * denseRightDirs[k].x +
            (wpOut.z - pIn.z) * denseRightDirs[k].z;
          if (!nearBldg) apronW = Math.max(4.5, Math.min(20.0, dWall + 0.6));
        }
        const pOut = denseOuterEdgePts[k].clone().addScaledVector(denseRightDirs[k], apronW);
        pIn.y += denseDeckYOff[k];
        pOut.y += nearBldg ? denseDeckYOff[k] : -0.02;
        apronInnerPts.push(pIn);
        apronOuterPts.push(pOut);

        {
          const sIn = pOut.clone();
          const sOut = pOut.clone().addScaledVector(denseRightDirs[k], 2.2);
          sOut.y -= 1.4;
          skirtInnerPts.push(sIn);
          skirtOuterPts.push(sOut);
        }
      }
      // Assign one material per strip section. Separate overlapping decals on a
      // different station grid used to cut through the asphalt on slopes.
      const grass = new THREE.MeshStandardMaterial({ color: 0x26441e, roughness: 0.94, name: 'Pit_Grass_Island_Mat' });
      this.materials.push(grass);
      const addStrip = (name: string, a: THREE.Vector3[], b: THREE.Vector3[], material: THREE.Material) => {
        const mesh = new THREE.Mesh(buildVariableRibbonGeometry(a, b, 0), material);
        mesh.name = name;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        addPavementCollider(mesh.geometry);
      };
      const addZonedStrip = (name: string, a: THREE.Vector3[], b: THREE.Vector3[], outer: boolean) => {
        const materialAt = (i: number) => {
          const inZone = (z: { startM: number; endM: number }) =>
            isDistanceInWrappedRange(denseWrappedDists[i], z.startM, z.endM, totalLengthM);
          if (pit.belgianRunoffZones?.some(z => (z.placement === 'outer_apron') === outer && inZone(z))) return pitBelgianMat;
          if (!outer && pit.tealRunoffZones?.some(inZone)) return pitTealMat;
          if (!outer && pit.grassIslandZones?.some(inZone)) return grass;
          return pitInfillMat;
        };
        let start = 0;
        for (let i = 1; i < dn; i++) {
          if (i < dn - 1 && materialAt(i) === materialAt(start)) continue;
          addStrip(start ? name + '_' + start : name, a.slice(start, i + 1), b.slice(start, i + 1), materialAt(start));
          start = i;
        }
      };
      addZonedStrip('Pit_Outer_Apron', apronInnerPts, apronOuterPts, true);

      if (skirtInnerPts.length >= 2) {
        const skirtMesh = new THREE.Mesh(
          buildVariableRibbonGeometry(skirtInnerPts, skirtOuterPts, 0, 0),
          pitInfillMat
        );
        skirtMesh.name = 'Pit_Outer_Apron_Skirt';
        this.group.add(skirtMesh);
      }

      // Underlap the main asphalt slightly below its surface. Share every
      // station with the pit deck, even where the gap narrows to centimetres.
      const roadEdge = (u: number) => {
        const { pose, dir, halfW } = getMainArmcoInfoAtUnw(u);
        const lat = halfW - 0.25;
        const pt = pose.position.clone().addScaledVector(dir, lat);
        pt.y = this.surfaceYAtPitOffset(pose, lat, halfW, pit.side === 'right') - 0.025;
        return pt;
      };
      const trackEdge = denseUnwDists.map(roadEdge);
      const pitEdge = denseInnerEdgePts.map((p, k) => p.clone().setY(p.y + denseDeckYOff[k]));
      addZonedStrip('Pit_Track_Infill', trackEdge, pitEdge, false);

      // The Armco opens before the lane and closes after it. Carry all three
      // shared boundaries through the tapers, including the outer white line.
      for (const entry of [true, false]) {
        const k = entry ? 0 : dn - 1;
        const steps = entry ? preEntrySteps : postExitSteps;
        const wallStart = entry ? preEntrySteps : outerWallPts.length - 1 - postExitSteps;
        const rows = [[trackEdge[k]], [pitEdge[k]], [apronInnerPts[k]], [apronOuterPts[k]]];
        const paint = entry ? outerLinePts[0] : outerLinePts[outerLinePts.length - 1];
        const info = getMainArmcoInfoAtUnw(denseUnwDists[k]);
        const startLat = paint.clone().sub(info.pose.position).dot(info.dir);
        for (let j = 1; j <= steps; j++) {
          const m = wallStart + (entry ? -j : j);
          const u = outerWallUnw[m];
          const { pose, dir, halfW } = getMainArmcoInfoAtUnw(u);
          const edge = roadEdge(u);
          const far = outerWallPts[m].clone().addScaledVector(dir, 0.65);
          far.y = edge.y;
          for (const [i, f] of [0, 0.1, 0.55, 1].entries()) rows[i].push(edge.clone().lerp(far, f));
          const lat = THREE.MathUtils.lerp(startLat, halfW - 0.16, THREE.MathUtils.smoothstep(j / steps, 0, 1));
          const pt = pose.position.clone().addScaledVector(dir, lat);
          pt.y = this.surfaceYAtPitOffset(pose, Math.min(lat, halfW), halfW, pit.side === 'right');
          if (entry) outerLinePts.unshift(pt);
          else outerLinePts.push(pt);
        }
        for (let i = 0; i < 3; i++) {
          addStrip((entry ? 'Pit_Entry_' : 'Pit_Exit_') + i, rows[i], rows[i + 1], pitInfillMat);
        }
      }

      // Track-side concrete dividing wall (wallStartM -> wallEndM, stopping at base of Eau Rouge on Spa)
      const divStartUnw = wallStartUnwrapped;
      const divEndUnw = wallEndUnwrapped;
      const divSteps = Math.max(40, Math.round((divEndUnw - divStartUnw) / 2.5));
      const trackWallPts: THREE.Vector3[] = [];
      for (let j = 0; j <= divSteps; j++) {
        const dU = divStartUnw + (j / divSteps) * (divEndUnw - divStartUnw);
        const pose = this.samplePoseAtWrappedDistance(samples, dU, totalLengthM);
        const tDir = getPitDir(pose.tangent);
        const halfW = (pose.trackWidth || 13.0) * 0.5;
        const wLat = halfW + 1.45;
        const wp = pose.position.clone().addScaledVector(tDir, wLat);
        wp.y = this.surfaceYAtPitOffset(pose, wLat, halfW, pit.side === 'right');
        trackWallPts.push(wp);
      }
      // The Monza divider starts at a single nose on the pit-side edge,
      // then widens to the fenced island. Join both walls at the very same
      // vertex rather than leaving an isolated wall beside the entry road.
      const nose = monza ? denseHasInnerWall.indexOf(true) : -1;
      if (nose >= 0) {
        const start = denseInnerEdgePts[nose].clone().addScaledVector(denseRightDirs[nose], -.45);
        const end = trackWallPts[0];
        const n = Math.ceil(start.distanceTo(end)/2);
        const initial=getMainArmcoInfoAtUnw(denseUnwDists[nose]);
        const offset=start.clone().sub(initial.pose.position).dot(initial.dir);
        const approach: THREE.Vector3[] = [];
        for (let j=0;j<n;j++) {
          const t=j/n;
          const info=getMainArmcoInfoAtUnw(THREE.MathUtils.lerp(denseUnwDists[nose],divStartUnw,t));
          const lat=THREE.MathUtils.lerp(offset,pit.wallOffsetM,THREE.MathUtils.smoothstep(t,0,1));
          const point=info.pose.position.clone().addScaledVector(info.dir,lat);
          point.y=this.surfaceYAtPitOffset(info.pose,lat,info.halfW,true);
          approach.push(j===0 ? start : point);
        }
        trackWallPts.unshift(...approach);
      }
      const trackSideWallMesh = new THREE.Mesh(
        buildContinuousWallGeometry(trackWallPts, wallHeightM, wallThicknessM),
        pitWallMat
      );
      trackSideWallMesh.name = 'Pit_Track_Side_Wall';
      trackSideWallMesh.castShadow = true;
      trackSideWallMesh.receiveShadow = true;
      this.group.add(trackSideWallMesh);

      // Island inner walls wherever surveyed pit innerEdge diverges > 1.25m from trackSideWall (stopping cleanly at wallEndM)
      const findClosestTrackWallPt = (pt: THREE.Vector3): { pt: THREE.Vector3; dist: number } => {
        let bestDistSq = Infinity;
        let bestPt = trackWallPts[0];
        for (const tp of trackWallPts) {
          const d2 = (pt.x - tp.x) * (pt.x - tp.x) + (pt.z - tp.z) * (pt.z - tp.z);
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestPt = tp;
          }
        }
        return { pt: bestPt.clone(), dist: Math.sqrt(bestDistSq) };
      };

      let islandRun: THREE.Vector3[] = [];
      let islandCount = 0;
      const flushIslandWall = () => {
        if (islandRun.length >= 2) {
          const startAnchor = findClosestTrackWallPt(islandRun[0]);
          const endAnchor = findClosestTrackWallPt(islandRun[islandRun.length - 1]);
          const fullRun = [
            ...(!monza && startAnchor.dist <= 4.0 ? [startAnchor.pt] : []),
            ...islandRun,
            ...(monza ? [trackWallPts[trackWallPts.length-1]] : endAnchor.dist <= 4.0 ? [endAnchor.pt] : []),
          ];
          const islandWallMesh = new THREE.Mesh(
            buildContinuousWallGeometry(fullRun, wallHeightM, wallThicknessM),
            pitWallMat
          );
          islandWallMesh.name = `Pit_Island_Inner_Wall_${islandCount++}`;
          islandWallMesh.castShadow = true;
          islandWallMesh.receiveShadow = true;
          this.group.add(islandWallMesh);

          buildBarrierStrips(this.rapierWorld, this.colliders, fullRun, .35, 1, .9, .52, .15, .05);
        }
        islandRun = [];
      };

      for (const k of smoothIndices) {
        if (denseHasInnerWall[k] && (monza || findClosestTrackWallPt(denseInnerEdgePts[k]).dist > 1.35)) {
          // Shift wall spine -0.45m onto the island side so wall half-thickness (0.35m) never enters Pit_Roadway_Deck
          islandRun.push(denseInnerEdgePts[k].clone().addScaledVector(denseRightDirs[k], -0.45));
        } else {
          flushIslandWall();
        }
      }
      flushIslandWall();

      // Smooth Continuous Painted White Lines (outer edge, inner edge, Bus Stop / Kemmel blend lines, F1 fast-lane divider)
      const outerEdgeLineMesh = new THREE.Mesh(
        buildContinuousRibbonGeometry(outerLinePts, 0.16, 0.026),
        whiteLineMat
      );
      outerEdgeLineMesh.name = 'Pit_Outer_Edge_Line';
      this.group.add(outerEdgeLineMesh);

      if (innerSepPts.length >= 2) {
        const innerEdgeLineMesh = new THREE.Mesh(
          buildContinuousRibbonGeometry(innerSepPts, 0.16, 0.026),
          whiteLineMat
        );
        innerEdgeLineMesh.name = 'Pit_Inner_Edge_Line';
        this.group.add(innerEdgeLineMesh);
      }

      // Bold blend lines (Bus Stop T19 peel-off & Kemmel Straight merge blend line)
      // Outer pit edge merges flush with main track boundary while the inner white line
      // extends cleanly across onto main track asphalt like real Spa-Francorchamps.
      let blendRun: THREE.Vector3[] = [];
      const blendSegments: THREE.Vector3[][] = [];
      for (const k of smoothIndices) {
        if (denseHasBlendLine[k]) {
          blendRun.push(denseInnerEdgePts[k].clone());
        } else {
          if (blendRun.length >= 2) blendSegments.push(blendRun);
          blendRun = [];
        }
      }
      if (blendRun.length >= 2) blendSegments.push(blendRun);

      // 1) Extend Bus Stop entry inner peel-off line smoothly from right after T18 (6760m, on racing asphalt) onto denseInnerEdgePts
      if (monza && blendSegments.length && denseHasBlendLine[0]) {
        // After Alboreto the separator follows the straight before it
        // diverges towards the nose. No Spa-style hook onto the racing line.
        const entry=blendSegments[0];
        const end=entry.length-1;
        for (let j=0;j<end;j++) {
          const k=smoothIndices[j];
          const u=denseUnwDists[k];
          const info=getMainArmcoInfoAtUnw(u);
          const edge=info.pose.position.clone().addScaledVector(info.dir,info.halfW-.1);
          edge.y=this.surfaceYAtPitOffset(info.pose,info.halfW-.1,info.halfW,true);
          entry[j].lerp(edge,1-THREE.MathUtils.smoothstep(u,pit.entryStartM+65,pit.entryStartM+105));
        }
      } else if (blendSegments.length >= 1 && denseHasBlendLine[0]) {
        const firstSeg = blendSegments[0];
        const firstInfo = getMainArmcoInfoAtUnw(denseUnwDists[0]);
        const endLat =
          (firstSeg[0].x - firstInfo.pose.position.x) * firstInfo.dir.x +
          (firstSeg[0].z - firstInfo.pose.position.z) * firstInfo.dir.z;
        const extPts: THREE.Vector3[] = [];
        for (let s = 7; s >= 1; s--) {
          const dU = denseUnwDists[0] - s * 2.4;
          const frac = 1 - s / 7;
          const pose = this.samplePoseAtWrappedDistance(samples, dU, totalLengthM);
          const dir = getPitDir(pose.tangent);
          const hw = (pose.trackWidth || 13.0) * 0.5;
          const startOnTrackLat = hw - 1.80;
          const lat = THREE.MathUtils.lerp(
            startOnTrackLat,
            endLat,
            0.5 * (1 - Math.cos(Math.PI * frac))
          );
          const pt = pose.position.clone().addScaledVector(dir, lat);
          pt.y = this.surfaceYAtPitOffset(pose, lat, hw, pit.side === 'right') + 0.012;
          extPts.push(pt);
        }
        blendSegments[0] = [...extPts, ...firstSeg];
      }

      // 2) Raidillon -> Kemmel pit exit inner blend line (continuous from 1240m wall V-nose across Kemmel Straight asphalt to 1575m)
      if (blendSegments.length && denseHasBlendLine[dn - 1]) {
        const exitCount = blendSegments[blendSegments.length - 1].length;
        const mergeEndUnw = exitUnwEnd;
        const mergeStartUnw = denseUnwDists[dn - 1] - 75.0;
        const remappedExit: THREE.Vector3[] = [];
        for (const k of smoothIndices.slice(-exitCount)) {
          const uD = denseUnwDists[k];
          if (uD < mergeStartUnw) {
            remappedExit.push(denseInnerEdgePts[k].clone());
          } else {
            const pose = this.samplePoseAtWrappedDistance(samples, uD, totalLengthM);
            const dir = getPitDir(pose.tangent);
            const hw = (pose.trackWidth || 12.5) * 0.5;
            const origLat =
              (denseInnerEdgePts[k].x - pose.position.x) * dir.x +
              (denseInnerEdgePts[k].z - pose.position.z) * dir.z;
            const tIn = Math.max(0, Math.min(1, (uD - mergeStartUnw) / 60.0));
            const sweepFrac = 0.5 * (1 - Math.cos(Math.PI * tIn));
            const targetInnerTrackLat = hw - 1.65;
            const lat = THREE.MathUtils.lerp(origLat, Math.min(origLat, targetInnerTrackLat), sweepFrac);
            const pt = pose.position.clone().addScaledVector(dir, lat);
            const surfY = this.surfaceYAtPitOffset(pose, lat, hw, pit.side === 'right');
            pt.y = (lat <= hw ? surfY : Math.max(surfY, denseInnerEdgePts[k].y)) + 0.012;
            remappedExit.push(pt);
          }
        }
        for (let s = 1; s <= 6; s++) {
          const dU = denseUnwDists[dn - 1] + (s / 6) * (mergeEndUnw - denseUnwDists[dn - 1]);
          const frac = s / 6;
          const pose = this.samplePoseAtWrappedDistance(samples, dU, totalLengthM);
          const dir = getPitDir(pose.tangent);
          const hw = (pose.trackWidth || 12.5) * 0.5;
          const lat = THREE.MathUtils.lerp(
            hw - 1.65,
            hw - 0.16,
            0.5 * (1 - Math.cos(Math.PI * frac))
          );
          const pt = pose.position.clone().addScaledVector(dir, lat);
          pt.y = this.surfaceYAtPitOffset(pose, lat, hw, pit.side === 'right') + 0.012;
          remappedExit.push(pt);
        }
        blendSegments[blendSegments.length - 1] = remappedExit;
      }

      blendSegments.forEach((seg, idx) => {
        if (seg.length >= 2) {
          const blendMesh = new THREE.Mesh(
            buildContinuousRibbonGeometry(seg, 0.22, 0.028),
            whiteLineMat
          );
          blendMesh.name = `Pit_Blend_Line_${idx}`;
          this.group.add(blendMesh);
        }
      });

      // Fast-lane / working-lane divider
      const fastDivPts: THREE.Vector3[] = [];
      const divEndD = monza ? (pit.speedLimitEndM ?? 40) : Math.min(235, pit.firstStallM + pit.stallCount * pit.stallSpacingM - totalLengthM + 20);
      for (const k of smoothIndices) {
        if (isDistanceInWrappedRange(denseWrappedDists[k], pit.speedLimitStartM ?? 6970, divEndD, totalLengthM)) {
          fastDivPts.push(denseInnerEdgePts[k].clone().addScaledVector(denseRightDirs[k], 5.0));
        }
      }
      if (fastDivPts.length >= 2) {
        const fastDivMesh = new THREE.Mesh(
          buildContinuousRibbonGeometry(fastDivPts, 0.18, 0.026),
          whiteLineMat
        );
        fastDivMesh.name = 'Pit_Fast_Lane_Divider';
        this.group.add(fastDivMesh);
      }

      // Outer Wall & Track-Side Wall Rapier Colliders (outer wall splits cleanly around pit building)
      for (const wallCurve of [...outerWallSegments, trackWallPts]) {
        buildBarrierStrips(this.rapierWorld, this.colliders, wallCurve, .35, 1, 1, .62, .15, .05);
      }

      // Junction seal colliders oriented along Pit_Outer_Wall end tangents (compact so entry throat stays clear)
      if (outerWallPts.length >= 2) {
        const sealDefs: Array<[THREE.Vector3, THREE.Vector3]> = [
          [outerWallPts[0], outerWallPts[1]],
          [outerWallPts[outerWallPts.length - 1], outerWallPts[outerWallPts.length - 2]],
        ];
        for (const [sealPt, nextPt] of sealDefs) {
          const sx = nextPt.x - sealPt.x;
          const sz = nextPt.z - sealPt.z;
          const yaw = Math.atan2(sx, sz);
          const sealRb = this.rapierWorld.createRigidBody(
            RAPIER.RigidBodyDesc.fixed()
              .setTranslation(sealPt.x, sealPt.y + 1.0, sealPt.z)
              .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
          );
          const sealCol = RAPIER.ColliderDesc.cuboid(0.45, 1.15, 0.90).setFriction(0.15).setRestitution(0.05);
          this.colliders.push(this.rapierWorld.createCollider(sealCol, sealRb));
        }
      }

      // Transverse red speed-limit bars cleanly across surveyed roadway width
      for (const speedDist of [pit.speedLimitStartM ?? 6970, pit.speedLimitEndM ?? 315]) {
        const sPose = getSurveyedPoseAtDist(speedDist);
        if (!sPose) continue;
        buildTangentBasis(sPose.tangent, rotMat);
        const bar = new THREE.Mesh(boxGeo, monza ? whiteLineMat : pitStopLineMat);
        bar.scale.set(Math.max(4.0, sPose.widthM - 0.35), 0.026, 0.38);
        bar.position.set(sPose.position.x, sPose.position.y + 0.028, sPose.position.z);
        bar.quaternion.setFromRotationMatrix(rotMat);
        this.group.add(bar);
      }
    } else if (pit.hairpinBypass) {
      const bypass = pit.hairpinBypass;
      const bypassFromUnw = unwrapRelativeTo(bypass.fromDistM, wallStartUnwrapped);
      const bypassToUnw = unwrapRelativeTo(bypass.toDistM, wallStartUnwrapped);
      const fastDivStopUnw = unwrapRelativeTo(225, wallStartUnwrapped);

      // Segment A: Main F1 pit straight (pit entry -> La Source bypass start)
      buildWallAndLinesSegment(wallStartUnwrapped, bypassFromUnw, pit.wallOffsetM, true, fastDivStopUnw);

      // Segment B: Smooth cubic Hermite curved bypass deck around inside of hairpin (e.g. La Source)
      const pStart = this.samplePoseAtWrappedDistance(samples, bypassFromUnw, totalLengthM);
      const pEnd = this.samplePoseAtWrappedDistance(samples, bypassToUnw, totalLengthM);
      const dir0 = getPitDir(pStart.tangent);
      const dir1 = getPitDir(pEnd.tangent);
      const P0 = pStart.position.clone().addScaledVector(dir0, bypass.fromLatM);
      const P1 = pEnd.position.clone().addScaledVector(dir1, bypass.toLatM);
      const chordLen = Math.max(20, P0.distanceTo(P1));
      const T0 = pStart.tangent.clone().multiplyScalar(chordLen * 0.9);
      const T1 = pEnd.tangent.clone().multiplyScalar(chordLen * 0.9);

      const evalBypass = (t: number): THREE.Vector3 => {
        const t2 = t * t;
        const t3 = t2 * t;
        const h00 = 2 * t3 - 3 * t2 + 1;
        const h10 = t3 - 2 * t2 + t;
        const h01 = -2 * t3 + 3 * t2;
        const h11 = t3 - t2;
        return new THREE.Vector3()
          .addScaledVector(P0, h00)
          .addScaledVector(T0, h10)
          .addScaledVector(P1, h01)
          .addScaledVector(T1, h11);
      };

      const curveSegs = 24;
      const bypassPts: THREE.Vector3[] = [];
      const bypassInnerEdgePts: THREE.Vector3[] = [];
      const bypassOuterEdgePts: THREE.Vector3[] = [];
      for (let k = 0; k <= curveSegs; k++) {
        bypassPts.push(evalBypass(k / curveSegs));
      }
      for (let k = 0; k <= curveSegs; k++) {
        const prev = bypassPts[Math.max(0, k - 1)];
        const next = bypassPts[Math.min(curveSegs, k + 1)];
        const segTan = new THREE.Vector3(next.x - prev.x, 0, next.z - prev.z).normalize();
        const sideDir = getPitDir(segTan);
        bypassInnerEdgePts.push(bypassPts[k].clone().addScaledVector(sideDir, -bypass.laneWidthM * 0.5));
        bypassOuterEdgePts.push(bypassPts[k].clone().addScaledVector(sideDir, bypass.laneWidthM * 0.5));
        if (k < curveSegs) {
          this.pitCorridorPoints.push(new THREE.Vector3().lerpVectors(bypassPts[k], bypassPts[k + 1], 0.5));
        }
      }

      // Smooth continuous asphalt ribbon & center white guide line
      const bypassDeckMesh = new THREE.Mesh(
        buildContinuousRibbonGeometry(bypassPts, bypass.laneWidthM, 0.025),
        pitDeckMat
      );
      bypassDeckMesh.name = 'Pit_Bypass_Deck';
      bypassDeckMesh.receiveShadow = true;
      this.group.add(bypassDeckMesh);

      const bypassGuideMesh = new THREE.Mesh(
        buildContinuousRibbonGeometry(bypassPts, 0.16, 0.042),
        whiteLineMat
      );
      bypassGuideMesh.name = 'Pit_Bypass_GuideLine';
      this.group.add(bypassGuideMesh);

      // Continuous extruded inner & outer safety walls bounding the bypass chute
      const bypassInnerWallMesh = new THREE.Mesh(
        buildContinuousWallGeometry(bypassInnerEdgePts, wallHeightM, wallThicknessM),
        pitWallMat
      );
      bypassInnerWallMesh.name = 'Pit_Bypass_InnerWall';
      bypassInnerWallMesh.castShadow = true;
      bypassInnerWallMesh.receiveShadow = true;
      this.group.add(bypassInnerWallMesh);

      const bypassOuterWallMesh = new THREE.Mesh(
        buildContinuousWallGeometry(bypassOuterEdgePts, 1.25, wallThicknessM),
        pitWallMat
      );
      bypassOuterWallMesh.name = 'Pit_Bypass_OuterWall';
      bypassOuterWallMesh.castShadow = true;
      bypassOuterWallMesh.receiveShadow = true;
      this.group.add(bypassOuterWallMesh);

      // Dense overlapping floor & barrier colliders over t in [-0.04 .. 1.04] to seal both junctions
      const colSteps = 26;
      const colWallHeight = 1.60;
      const colWallThick = 0.65;
      for (let k = 0; k < colSteps; k++) {
        const t0 = -0.04 + (k / colSteps) * 1.08;
        const t1 = -0.04 + ((k + 1) / colSteps) * 1.08;
        const a = evalBypass(t0);
        const b = evalBypass(t1);
        const segFwd = new THREE.Vector3().subVectors(b, a);
        const segLen = Math.max(0.8, segFwd.length());
        segFwd.normalize();
        const mid = new THREE.Vector3().lerpVectors(a, b, 0.5);
        const sideDir = getPitDir(segFwd);
        const yaw = Math.atan2(segFwd.x, segFwd.z);

        for (const wSign of [-1, 1] as const) {
          const wPos = mid.clone().addScaledVector(sideDir, wSign * (bypass.laneWidthM * 0.5));
          const wallRb = this.rapierWorld.createRigidBody(
            RAPIER.RigidBodyDesc.fixed()
              .setTranslation(wPos.x, wPos.y + colWallHeight * 0.5, wPos.z)
              .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
          );
          const wallCol = RAPIER.ColliderDesc.cuboid(colWallThick * 0.5, colWallHeight * 0.55, segLen * 0.62)
            .setFriction(0.15)
            .setRestitution(0.05);
          this.colliders.push(this.rapierWorld.createCollider(wallCol, wallRb));
        }

        const floorRb = this.rapierWorld.createRigidBody(
          RAPIER.RigidBodyDesc.fixed()
            .setTranslation(mid.x, mid.y - 0.25 + 0.02, mid.z)
            .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
        );
        const floorCol = RAPIER.ColliderDesc.cuboid((bypass.laneWidthM + 1.2) * 0.5, 0.25, segLen * 0.62)
          .setFriction(1.0);
        const createdFloorCol = this.rapierWorld.createCollider(floorCol, floorRb);
        (createdFloorCol as any).userData = { surface: 'asphalt' };
        this.colliders.push(createdFloorCol);
      }

      // Dedicated junction seal colliders locking TrackMeshGenerator outer Armco <-> bypass outer wall
      for (const seam of [
        { dist: bypass.fromDistM - 2, lat: bypass.fromLatM + bypass.laneWidthM * 0.5 },
        { dist: bypass.toDistM + 2, lat: bypass.toLatM + bypass.laneWidthM * 0.5 },
      ]) {
        const sPose = this.samplePoseAtWrappedDistance(samples, seam.dist, totalLengthM);
        const sPitDir = getPitDir(sPose.tangent);
        const sPos = sPose.position.clone().addScaledVector(sPitDir, seam.lat);
        const yaw = Math.atan2(sPose.tangent.x, sPose.tangent.z);
        const sealRb = this.rapierWorld.createRigidBody(
          RAPIER.RigidBodyDesc.fixed()
            .setTranslation(sPos.x, sPos.y + colWallHeight * 0.5, sPos.z)
            .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
        );
        const sealCol = RAPIER.ColliderDesc.cuboid(0.85, colWallHeight * 0.6, 5.0).setFriction(0.15).setRestitution(0.05);
        this.colliders.push(this.rapierWorld.createCollider(sealCol, sealRb));
      }

      // Continuous inside concrete wall hugging the hairpin apex (8.0m offset: 0.75m outside kerb)
      // plus flush tarmac island fill bridging cleanly to the bypass chute
      const exitWallOff = pit.exitWallOffsetM ?? pit.wallOffsetM;
      const laSourceWallPts: THREE.Vector3[] = [];
      for (let k = 0; k <= curveSegs; k++) {
        const u = k / curveSegs;
        const d = bypassFromUnw + u * (bypassToUnw - bypassFromUnw);
        const pose = this.samplePoseAtWrappedDistance(samples, d, totalLengthM);
        const pitDir = getPitDir(pose.tangent);
        const latOff = u < 0.15 ? pit.wallOffsetM + ((exitWallOff - pit.wallOffsetM) * u) / 0.15 : exitWallOff;
        laSourceWallPts.push(pose.position.clone().addScaledVector(pitDir, latOff));
      }

      const hairpinWallMesh = new THREE.Mesh(
        buildContinuousWallGeometry(laSourceWallPts, wallHeightM, wallThicknessM),
        pitWallMat
      );
      hairpinWallMesh.name = 'Pit_Hairpin_InnerWall';
      hairpinWallMesh.castShadow = true;
      hairpinWallMesh.receiveShadow = true;
      this.group.add(hairpinWallMesh);

      for (let k = 0; k < curveSegs; k += 2) {
        const w0 = laSourceWallPts[k];
        const w1 = laSourceWallPts[Math.min(curveSegs, k + 2)];
        const segFwd = new THREE.Vector3().subVectors(w1, w0);
        const segLen = Math.max(0.8, segFwd.length());
        segFwd.normalize();
        const mid = new THREE.Vector3().lerpVectors(w0, w1, 0.5);
        const yaw = Math.atan2(segFwd.x, segFwd.z);
        const rb = this.rapierWorld.createRigidBody(
          RAPIER.RigidBodyDesc.fixed()
            .setTranslation(mid.x, mid.y + wallHeightM * 0.5, mid.z)
            .setRotation({ x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) })
        );
        const col = RAPIER.ColliderDesc.cuboid(colWallThick * 0.5, colWallHeight * 0.55, segLen * 0.58).setFriction(0.15).setRestitution(0.05);
        this.colliders.push(this.rapierWorld.createCollider(col, rb));
      }

      // Flush paved island triangle bridging inside hairpin wall -> bypass inner wall (+up normal)
      const islandVerts: number[] = [];
      const islandUvs: number[] = [];
      const islandIndices: number[] = [];
      for (let k = 0; k <= curveSegs; k++) {
        const lw = laSourceWallPts[k];
        const bw = bypassInnerEdgePts[k];
        islandVerts.push(lw.x, lw.y + 0.012, lw.z);
        islandVerts.push(bw.x, bw.y + 0.012, bw.z);
        islandUvs.push(0, k / curveSegs, 1, k / curveSegs);
      }
      for (let k = 0; k < curveSegs; k++) {
        const i0 = k * 2;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        islandIndices.push(i0, i1, i2, i1, i3, i2);
      }
      const islandGeo = new THREE.BufferGeometry();
      islandGeo.setAttribute('position', new THREE.Float32BufferAttribute(islandVerts, 3));
      islandGeo.setAttribute('uv', new THREE.Float32BufferAttribute(islandUvs, 2));
      islandGeo.setIndex(islandIndices);
      islandGeo.computeVertexNormals();
      const islandMesh = new THREE.Mesh(islandGeo, pitDeckMat);
      islandMesh.name = 'Pit_Hairpin_Island_Fill';
      islandMesh.receiveShadow = true;
      this.group.add(islandMesh);

      // Segment C: Extended pit-exit wall (after La Source -> down Endurance -> up Eau Rouge & Raidillon)
      buildWallAndLinesSegment(
        bypassToUnw,
        wallEndUnwrapped,
        pit.exitWallOffsetM ?? pit.wallOffsetM,
        false
      );
    } else {
      buildWallAndLinesSegment(wallStartUnwrapped, wallEndUnwrapped, pit.wallOffsetM, true);
    }

    // Pit entry & exit transverse speed-limit lines across non-surveyed pit lanes
    if (!hasSurveyedRoadway) {
      const speedEndDist = pit.hairpinBypass
        ? unwrapRelativeTo(pit.hairpinBypass.fromDistM - 6.0, wallStartUnwrapped)
        : wallEndUnwrapped - 5.0;
      for (const [idx, thresholdDist] of [pit.wallStartM + 5.0, speedEndDist].entries()) {
        const pose = this.samplePoseAtWrappedDistance(samples, thresholdDist, totalLengthM);
        const pitDir = getPitDir(pose.tangent);
        buildTangentBasis(pose.tangent, rotMat);
        const isBypassEnd = idx === 1 && Boolean(pit.hairpinBypass);
        const barCenterLat = isBypassEnd
          ? pit.hairpinBypass!.fromLatM
          : pit.wallOffsetM + pit.laneWidthM * 0.5;
        const barWidthM = isBypassEnd
          ? Math.max(4.0, pit.hairpinBypass!.laneWidthM - 0.2)
          : pit.laneWidthM * 0.92;
        const lineCenter = pose.position.clone().addScaledVector(pitDir, barCenterLat);
        const bar = new THREE.Mesh(boxGeo, pitStopLineMat);
        bar.scale.set(barWidthM, 0.024, 0.38);
        bar.position.set(lineCenter.x, lineCenter.y + 0.028, lineCenter.z);
        bar.quaternion.setFromRotationMatrix(rotMat);
        this.group.add(bar);
      }
    }

    // 2. Numbered Team Pit Boxes (1..stallCount) — clean flush ground markings without in-lane posts
    const pitBoxLengthM = 6.5;
    const pitBoxWidthM = 3.2;
    const stallLatM = pit.wallOffsetM + 7.1;
    const stallNumAtlasStandardMat = createNumberPlateAtlasMaterial(
      this.materials,
      this.textures,
      false,
      'Pit_Sign_StallAtlas'
    );
    const stallNumAtlasActiveMat = createNumberPlateAtlasMaterial(
      this.materials,
      this.textures,
      true,
      'Pit_Sign_StallAtlas'
    );
    this.signMaterials.push(stallNumAtlasStandardMat, stallNumAtlasActiveMat);

    for (let b = 0; b < pit.stallCount; b++) {
      const stallDist = pit.firstStallM + b * pit.stallSpacingM;
      const surveyedStall = hasSurveyedRoadway ? getSurveyedPoseAtDist(stallDist) : null;
      const trkPose = this.samplePoseAtWrappedDistance(samples, stallDist, totalLengthM);
      const stallPosTan = surveyedStall ? surveyedStall.tangent : trkPose.tangent;
      const pitDir = surveyedStall ? surveyedStall.rDir : getPitDir(trkPose.tangent);
      buildTangentBasis(stallPosTan, rotMat);

      const boxCenter = surveyedStall
        ? surveyedStall.position.clone().addScaledVector(pitDir, surveyedStall.widthM * 0.5 - 1.9)
        : trkPose.position.clone().addScaledVector(pitDir, stallLatM);
      const stallNum = b + 1;
      this.pitBoxes.push({
        id: b,
        name: `Pit Box ${stallNum}`,
        centerPos: boxCenter,
        widthM: pitBoxWidthM,
        lengthM: pitBoxLengthM,
        stallNumber: stallNum,
      });

      const isActive = b === this.activePitBoxIndex;
      const markMat = isActive ? activeMarkMat : otherMarkMat;
      const frameThickness = 0.14;

      // Crisp rectangular stall boundary frame (painted bars flush on working lane — zero in-pit posts or overhangs)
      const frontBar = new THREE.Mesh(boxGeo, markMat);
      frontBar.scale.set(pitBoxWidthM, 0.022, frameThickness);
      const frontPos = boxCenter.clone().addScaledVector(stallPosTan, pitBoxLengthM * 0.5);
      frontBar.position.set(frontPos.x, frontPos.y + 0.026, frontPos.z);
      frontBar.quaternion.setFromRotationMatrix(rotMat);
      this.group.add(frontBar);

      const rearBar = new THREE.Mesh(boxGeo, markMat);
      rearBar.scale.set(pitBoxWidthM, 0.022, frameThickness);
      const rearPos = boxCenter.clone().addScaledVector(stallPosTan, -pitBoxLengthM * 0.5);
      rearBar.position.set(rearPos.x, rearPos.y + 0.026, rearPos.z);
      rearBar.quaternion.setFromRotationMatrix(rotMat);
      this.group.add(rearBar);

      const innerBar = new THREE.Mesh(boxGeo, markMat);
      innerBar.scale.set(frameThickness, 0.022, pitBoxLengthM);
      const innerPos = boxCenter.clone().addScaledVector(pitDir, -pitBoxWidthM * 0.5);
      innerBar.position.set(innerPos.x, innerPos.y + 0.026, innerPos.z);
      innerBar.quaternion.setFromRotationMatrix(rotMat);
      this.group.add(innerBar);

      // Painted pit stall number decal on asphalt (batched via 8x4 texture atlas)
      const stallNumMat = isActive ? stallNumAtlasActiveMat : stallNumAtlasStandardMat;
      const numPlate = new THREE.Mesh(createAtlasNumberPlaneGeometry(stallNum), stallNumMat);
      numPlate.scale.set(2.2, 1.8, 1);
      numPlate.position.set(boxCenter.x, boxCenter.y + 0.032, boxCenter.z);
      numPlate.rotation.order = 'YXZ';
      numPlate.rotation.y = Math.atan2(stallPosTan.x, stallPosTan.z);
      numPlate.rotation.x = -Math.PI * 0.5;
      this.group.add(numPlate);
    }

    // 3. High-contrast Pit Marker Boards (PIT IN, 60 Speed Limit, PIT OUT / END 60)
    const addPitMarkerSign = (
      distM: number,
      latOffsetM: number,
      signMat: THREE.MeshBasicMaterial,
      signName: string,
      w = 1.05,
      h = 0.85,
      baseHeight = 0.85
    ): void => {
      const pose = this.samplePoseAtWrappedDistance(samples, distM, totalLengthM);
      const pitDir = getPitDir(pose.tangent);
      const safeLatOffsetM = Math.max(latOffsetM, pose.trackWidth * 0.5 + w * 0.5 + 0.45);
      const pos = pose.position.clone().addScaledVector(pitDir, safeLatOffsetM);
      const signGroup = new THREE.Group();
      signGroup.name = signName;
      signGroup.position.copy(pos);

      const signFwd = pose.tangent.clone().negate().normalize();
      const signRight = new THREE.Vector3().crossVectors(up, signFwd).normalize();
      const signRot = new THREE.Matrix4().makeBasis(signRight, up, signFwd);
      signGroup.quaternion.setFromRotationMatrix(signRot);

      const backing = new THREE.Mesh(boxGeo, signBackMat);
      backing.scale.set(w, h, 0.05);
      backing.position.set(0, baseHeight + h * 0.5, 0);
      signGroup.add(backing);

      const front = new THREE.Mesh(faceGeo, signMat);
      front.scale.set(w * 0.96, h * 0.94, 1);
      front.position.set(0, baseHeight + h * 0.5, 0.03);
      signGroup.add(front);

      const post = new THREE.Mesh(boxGeo, postMat);
      post.scale.set(0.06, baseHeight + h + 0.5, 0.06);
      post.position.set(0, (baseHeight + h - 0.5) * 0.5, -0.02);
      signGroup.add(post);

      this.group.add(signGroup);
    };

    const speedLimitMat = this.makePitSignMaterial(
      `LIMIT_${pit.speedLimitKmh}`,
      (ctx) => {
        ctx.fillStyle = '#dce2e8';
        ctx.fillRect(0, 0, 256, 192);
        ctx.beginPath();
        ctx.arc(128, 96, 78, 0, Math.PI * 2);
        ctx.fillStyle = '#e2e8f0';
        ctx.fill();
        ctx.lineWidth = 18;
        ctx.strokeStyle = '#dc2626';
        ctx.stroke();
        ctx.fillStyle = '#09090b';
        ctx.font = '900 84px "Arial Narrow", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(pit.speedLimitKmh), 128, 102);
      },
      0xdc2626
    );
    const endLimitMat = this.makePitSignMaterial(
      `END_${pit.speedLimitKmh}`,
      (ctx) => {
        ctx.fillStyle = '#dce2e8';
        ctx.fillRect(0, 0, 256, 192);
        ctx.beginPath();
        ctx.arc(128, 96, 76, 0, Math.PI * 2);
        ctx.fillStyle = '#e2e8f0';
        ctx.fill();
        ctx.lineWidth = 12;
        ctx.strokeStyle = '#0f172a';
        ctx.stroke();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.moveTo(76, 148);
        ctx.lineTo(180, 44);
        ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.font = '900 72px "Arial Narrow", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(pit.speedLimitKmh), 128, 102);
      },
      0x22c55e
    );

    // Place only authentic FIA speed-limit roundels (60 / END 60) without fabricated text signs
    if (hasSurveyedRoadway && roadway) {
      const addWorldPitSign = (
        pos: THREE.Vector3,
        tan: THREE.Vector3,
        signMat: THREE.MeshBasicMaterial,
        signName: string,
        w = 1.05,
        h = 0.85,
        baseHeight = 0.95
      ): void => {
        // Ensure pit speed-limit roundels never overhang active main track asphalt
        const safePos = pos.clone();
        const pitDir = getPitDir(tan);
        let nearest = samples[0];
        let bestDistSq = Infinity;
        for (let i = 0; i < samples.length; i++) {
          const sp = samples[i];
          const dx = safePos.x - sp.position.x;
          const dz = safePos.z - sp.position.z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            nearest = sp;
          }
        }
        if (nearest) {
          const reqClr = (nearest.trackWidth || 12) * 0.5 + w * 0.5 + 0.45;
          const curDist = Math.sqrt(bestDistSq);
          if (curDist < reqClr) {
            safePos.addScaledVector(pitDir, reqClr - curDist + 0.1);
          }
        }
        const sg = new THREE.Group();
        sg.name = signName;
        sg.position.copy(safePos);
        const signFwd = tan.clone().negate().normalize();
        const signRight = new THREE.Vector3().crossVectors(up, signFwd).normalize();
        sg.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(signRight, up, signFwd));
        const backing = new THREE.Mesh(boxGeo, signBackMat);
        backing.scale.set(w, h, 0.05);
        backing.position.set(0, baseHeight + h * 0.5, 0);
        sg.add(backing);
        const front = new THREE.Mesh(faceGeo, signMat);
        front.scale.set(w * 0.96, h * 0.94, 1);
        front.position.set(0, baseHeight + h * 0.5, 0.03);
        sg.add(front);
        const post = new THREE.Mesh(boxGeo, postMat);
        post.scale.set(0.06, baseHeight + h + 0.5, 0.06);
        post.position.set(0, (baseHeight + h - 0.5) * 0.5, -0.02);
        sg.add(post);
        this.group.add(sg);
      };

      const sStartPose = getSurveyedPoseAtDist(pit.speedLimitStartM ?? 6970);
      if (sStartPose) {
        addWorldPitSign(
          sStartPose.position.clone().addScaledVector(sStartPose.rDir, -sStartPose.widthM * 0.5 - 0.15),
          sStartPose.tangent,
          speedLimitMat,
          'Pit_Marker_Speed_Wall',
          1.0,
          0.85,
          1.15
        );
        addWorldPitSign(
          sStartPose.position.clone().addScaledVector(sStartPose.rDir, sStartPose.widthM * 0.5 + 0.15),
          sStartPose.tangent,
          speedLimitMat,
          'Pit_Marker_Speed_Garage',
          1.0,
          0.85,
          1.15
        );
      }
      const sEndPose = getSurveyedPoseAtDist(pit.speedLimitEndM ?? 315);
      if (sEndPose) {
        addWorldPitSign(
          sEndPose.position.clone().addScaledVector(sEndPose.rDir, -sEndPose.widthM * 0.5 - 0.15),
          sEndPose.tangent,
          endLimitMat,
          'Pit_Marker_End_Speed',
          1.05,
          0.85,
          1.15
        );
      }
    } else {
      addPitMarkerSign(pit.wallStartM + 5, pit.wallOffsetM, speedLimitMat, 'Pit_Marker_Speed_Wall', 1.0, 0.85, 1.15);
      addPitMarkerSign(pit.wallStartM + 5, pit.wallOffsetM + pit.laneWidthM - 0.5, speedLimitMat, 'Pit_Marker_Speed_Garage', 1.0, 0.85, 1.15);
      if (pit.hairpinBypass) {
        addPitMarkerSign(pit.hairpinBypass.fromDistM - 6, pit.wallOffsetM, endLimitMat, 'Pit_Marker_End_Speed', 1.05, 0.85, 1.15);
      } else {
        addPitMarkerSign(wallEndUnwrapped - 5, pit.wallOffsetM, endLimitMat, 'Pit_Marker_End_Speed', 1.05, 0.85, 1.15);
      }
    }

    // 4. Modular F1/GT3 Pit Building & Open Drive-Out Garages + Minimalist Race Control Tower
    if (pit.buildPitBuilding) {
      this.garageBays = buildModularPitComplex(
        {
          circuitId: this.circuitId,
          group: this.group,
          rapierWorld: this.rapierWorld,
          colliders: this.colliders,
          materials: this.materials,
          textures: this.textures,
          samples,
          totalLengthM,
          orientationAudit: this.orientationAudit,
          samplePoseAtWrappedDistance: (s, d, t) => this.samplePoseAtWrappedDistance(s, d, t),
          makeSignMaterial: (k, draw, hex) => this.makePitSignMaterial(k, draw, hex),
        },
        pit,
        {
          hasSurveyedRoadway,
          assignedBayIndex: this.assignedGarageIndex,
          additionalOpenIndices: [0, 1],
          samplePitRoadwayAtDist: hasSurveyedRoadway ? getSurveyedPoseAtDist : undefined,
        }
      );
    }

    // Cleanup temporary primitive template geometries if unreferenced (keep boxGeo/faceGeo/cylinderGeo for merged disposal tracking)
    void sideSign;
  }

  /**
   * Finds the open modular garage bay containing `carPos` (including the concrete apron
   * right outside the doorway so cars never drop out of pit/garage status while inside).
   */
  public findGarageBayAt(carPos: THREE.Vector3): GarageBaySpec | null {
    for (const bay of this.garageBays) {
      if (!bay.isOpen) continue;
      if (!bay.frontFacePos || !bay.inwardDir || bay.bayDepthM === undefined || bay.bayWidthM === undefined) {
        if (carPos.distanceTo(bay.bayCenterPos) <= 6.2) return bay;
        continue;
      }
      const dx = carPos.x - bay.frontFacePos.x;
      const dz = carPos.z - bay.frontFacePos.z;
      const inLen = Math.hypot(bay.inwardDir.x, bay.inwardDir.z);
      const exLen = Math.hypot(bay.pitExitDir.x, bay.pitExitDir.z);
      if (inLen < 1e-6 || exLen < 1e-6) continue;
      const inX = bay.inwardDir.x / inLen;
      const inZ = bay.inwardDir.z / inLen;
      const exX = bay.pitExitDir.x / exLen;
      const exZ = bay.pitExitDir.z / exLen;
      const depth = dx * inX + dz * inZ;
      const along = dx * exX + dz * exZ;
      if (
        depth >= -3.0 &&
        depth <= bay.bayDepthM + 0.75 &&
        Math.abs(along) <= bay.bayWidthM * 0.5 + 0.75 &&
        Math.abs(carPos.y - bay.frontFacePos.y) <= 4.0
      ) {
        return bay;
      }
    }
    return null;
  }

  public isInGarageBay(carPos: THREE.Vector3): boolean {
    return this.findGarageBayAt(carPos) !== null;
  }

  /**
   * Checks whether a 3D vehicle position falls strictly inside the dedicated pit lane roadway
   * (isolated from adjacent main-track racing lines even on tight circuits like Monaco or Spa).
   */
  public isInPitLane(carPos: THREE.Vector3, currentTrackDistM: number): boolean {
    if (this.isInGarageBay(carPos)) return true;

    if (this.features?.pitLane) {
      const pit = this.features.pitLane;
      const d = currentTrackDistM;
      const inDistRange =
        pit.entryStartM > pit.exitEndM
          ? d >= pit.entryStartM || d <= pit.exitEndM
          : d >= pit.entryStartM && d <= pit.exitEndM;
      if (!inDistRange) return false;

      if (this.pitCorridorPoints.length >= 2) {
        const hasWidths = this.pitCorridorHalfWidths.length === this.pitCorridorPoints.length;
        for (let i = 0; i < this.pitCorridorPoints.length - 1; i++) {
          const a = this.pitCorridorPoints[i];
          const b = this.pitCorridorPoints[i + 1];
          const vx = b.x - a.x;
          const vz = b.z - a.z;
          const lenSq = vx * vx + vz * vz;
          const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((carPos.x - a.x) * vx + (carPos.z - a.z) * vz) / lenSq)) : 0;
          const px = a.x + t * vx;
          const pz = a.z + t * vz;
          const dx = carPos.x - px;
          const dz = carPos.z - pz;
          const hw = hasWidths
            ? this.pitCorridorHalfWidths[i] + (this.pitCorridorHalfWidths[i + 1] - this.pitCorridorHalfWidths[i]) * t + 0.45
            : 5.8;
          if (dx * dx + dz * dz <= hw * hw) {
            return true;
          }
        }
        return false;
      }

      for (const box of this.pitBoxes) {
        if (carPos.distanceTo(box.centerPos) <= 3.8) return true;
      }
      for (const bay of this.garageBays) {
        if (bay.isOpen && carPos.distanceTo(bay.bayCenterPos) <= 8.5) return true;
      }
      return false;
    }

    // Pit lane corridor runs along distance range [pitEntryDistanceM .. 20832] and [0 .. pitExitDistanceM]
    const inDistRange =
      currentTrackDistM >= this.pitEntryDistanceM || currentTrackDistM <= this.pitExitDistanceM;
    if (!inDistRange) return false;

    // Check lateral distance to any pit stall center
    for (const box of this.pitBoxes) {
      const d = carPos.distanceTo(box.centerPos);
      if (d <= 6.5) return true;
    }

    return false;
  }

  /**
   * Computes a safe in-pit-lane recovery respawn pose (~6m behind current pit location)
   * so cars resetting from inside the pit lane stay inside the pit lane.
   */
  public getPitRespawnPose(
    carPos: THREE.Vector3
  ): { position: THREE.Vector3; yaw: number; normal: THREE.Vector3 } | null {
    const garageBay = this.findGarageBayAt(carPos);
    if (garageBay) {
      return {
        position: garageBay.spawnPos.clone(),
        yaw: garageBay.spawnYaw,
        normal: new THREE.Vector3(0, 1, 0),
      };
    }
    if (this.pitCorridorPoints.length < 2) return null;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < this.pitCorridorPoints.length; i++) {
      const dx = carPos.x - this.pitCorridorPoints[i].x;
      const dz = carPos.z - this.pitCorridorPoints[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
    let targetIdx = bestIdx;
    let backDist = 0;
    while (targetIdx > 0 && backDist < 6.0) {
      backDist += this.pitCorridorPoints[targetIdx].distanceTo(this.pitCorridorPoints[targetIdx - 1]);
      targetIdx--;
    }
    const p0 = this.pitCorridorPoints[targetIdx];
    const pA = this.pitCorridorPoints[Math.max(0, targetIdx - 1)];
    const pB = this.pitCorridorPoints[Math.min(this.pitCorridorPoints.length - 1, targetIdx + 1)];
    const dir = new THREE.Vector3(pB.x - pA.x, 0, pB.z - pA.z);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    return {
      position: new THREE.Vector3(p0.x, p0.y + 0.55, p0.z),
      yaw: Math.atan2(dir.x, dir.z),
      normal: new THREE.Vector3(0, 1, 0),
    };
  }

  /**
   * Checks whether the vehicle is stopped inside its designated pit stall (Box 1).
   */
  public isInsideAssignedPitBox(carPos: THREE.Vector3): boolean {
    const box = this.pitBoxes[this.activePitBoxIndex];
    if (!box) return false;
    const d = carPos.distanceTo(box.centerPos);
    return d <= 3.2; // Inside the 6.5m x 3.2m stall envelope
  }

  /**
   * Updates stationary pit service state.
   * Returns current pit status summary for HUD and controller telemetry.
   */
  public update(dt: number, carPos: THREE.Vector3, speedKmh: number, currentTrackDistM: number): {
    inPitLane: boolean;
    pitStatusLabel?: string;
    triggerServiceComplete: boolean;
  } {
    const inPit = this.isInPitLane(carPos, currentTrackDistM);

    if (!inPit) {
      this.isServicingInPit = false;
      this.pitServiceTimer = 0;
      this.pitServiceComplete = false;
    }

    let triggerServiceComplete = false;
    let label: string | undefined;

    if (inPit) {
      if (this.isInsideAssignedPitBox(carPos)) {
        if (speedKmh < 2.0) {
          // Stationary in assigned pit box: initiate 4-second service sequence
          this.isServicingInPit = true;
          this.pitServiceTimer += dt;
          const remainingSec = Math.max(0, 4.0 - this.pitServiceTimer).toFixed(1);
          label = `PIT SERVICE: ${remainingSec}s (REFUEL & TIRES)`;

          if (this.pitServiceTimer >= 4.0 && !this.pitServiceComplete) {
            this.pitServiceComplete = true;
            triggerServiceComplete = true;
            label = 'PIT SERVICE COMPLETE • GO GO GO!';
          }
        } else {
          label = 'ASSIGNED PIT BOX AHEAD • HALT VEHICLE';
        }
      } else {
        label = 'PIT LANE';
      }
    }

    return {
      inPitLane: inPit,
      pitStatusLabel: label,
      triggerServiceComplete,
    };
  }

  /**
   * Updates HDR emissive gantry floodlight bars and activates at most 2–3 pooled spotlights
   * on the nearest overhead gantries ahead of the vehicle when headlights are active.
   */
  public updateNightFloodlights(
    carPos: THREE.Vector3,
    carForward: THREE.Vector3,
    headlightsOn: boolean,
    maxActiveLights = this.maxPooledFloodlights
  ): number {
    // Keep braking boards and trackside/pit signage matte and glare-free across every lighting preset
    if (this.lastSignHeadlightsOn !== headlightsOn) {
      this.lastSignHeadlightsOn = headlightsOn;
      const signTintHex = headlightsOn ? 0xb0b8c4 : 0xe0e5ec;
      for (const boardMat of this.brakingBoardMaterials) {
        boardMat.color.setHex(signTintHex);
      }
      for (const signMat of this.signMaterials) {
        signMat.color.setHex(signTintHex);
      }
    }

    const limit = Math.min(this.maxPooledFloodlights, Math.max(0, Math.floor(maxActiveLights)));
    const visChanged =
      this.lastFloodlightHeadlightsOn !== headlightsOn || this.lastFloodlightLimit !== limit;
    if (visChanged) {
      this.lastFloodlightHeadlightsOn = headlightsOn;
      this.lastFloodlightLimit = limit;
      for (let slot = 0; slot < this.floodlightPool.length; slot++) {
        // Keep active night pool slots permanently visible to avoid mid-lap shader recompiles
        this.floodlightPool[slot].visible = headlightsOn && slot < limit;
        if (!headlightsOn || slot >= limit) {
          this.floodlightPool[slot].intensity = 0;
        }
      }
    }

    if (!headlightsOn) {
      this.floodlightBarMaterial.emissiveIntensity = 0.0;
      this.activeFloodlightCount = 0;
      return 0;
    }

    this.floodlightBarMaterial.emissiveIntensity = 4.0;

    if (carForward.lengthSq() > 0.0001) {
      this.fwdNormScratch.copy(carForward).normalize();
    } else {
      this.fwdNormScratch.set(0, 0, 1);
    }

    const candidates: Array<{
      idx: number;
      dist: number;
    }> = [];

    for (let i = 0; i < this.gantryFloodPositions.length; i++) {
      const g = this.gantryFloodPositions[i];
      this.toGantryScratch.subVectors(g.position, carPos);
      const dist = this.toGantryScratch.length();
      if (dist > 320.0) continue;

      const dotAhead = dist > 0.5 ? this.toGantryScratch.dot(this.fwdNormScratch) / dist : 1.0;
      if (dotAhead > -0.25) {
        candidates.push({ idx: i, dist });
      }
    }

    candidates.sort((a, b) => a.dist - b.dist);

    const activeCount = Math.min(limit, candidates.length);

    for (let slot = 0; slot < this.floodlightPool.length; slot++) {
      const spot = this.floodlightPool[slot];
      if (slot < activeCount) {
        const cand = candidates[slot];
        const g = this.gantryFloodPositions[cand.idx];
        const fade = cand.dist <= 240.0 ? 1.0 : Math.max(0.0, 1.0 - (cand.dist - 240.0) / 80.0);

        spot.position.set(
          g.position.x,
          g.position.y + g.heightClearanceM - 0.15,
          g.position.z
        );
        spot.target.position.set(
          g.position.x + g.forward.x * 4.0,
          g.position.y,
          g.position.z + g.forward.z * 4.0
        );
        spot.target.updateMatrixWorld();
        spot.intensity = (this.nightLightingMode === 'full' ? 68.0 : 42.0) * fade;
      } else {
        spot.intensity = 0;
      }
    }

    this.activeFloodlightCount = activeCount;
    return activeCount;
  }

  /**
   * Builds high-contrast styrofoam distance marker boards ahead of braking zones according
   * to real-world circuit conventions (zero on Nordschleife, Imperial feet on classic IMSA,
   * FIA meters on Grade 1 circuits, etc.) with zero Rapier colliders.
   */
  private buildBrakingMarkers(samples: SplinePoint[]): void {
    const profile = getCircuitBrakingMarkerProfile(this.circuitId);
    const placements = detectBrakingZones(samples, this.circuitId);
    this.brakingMarkerCount = placements.length;
    if (placements.length === 0) return;

    const postMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.85,
      metalness: 0.15,
      envMapIntensity: 0.08,
      name: 'Braking_Marker_Post',
    });
    const backMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.0,
      name: 'Braking_Marker_Back',
    });
    this.materials.push(postMat, backMat);

    const boardW = profile.boardWidthM;
    const boardH = profile.boardHeightM;
    const postHeight = 1.35 + boardH; // -0.8m underground + 0.55m clearance + board height
    const boardGeo = new THREE.BoxGeometry(boardW, boardH, 0.045);
    const faceGeo = new THREE.PlaneGeometry(boardW * 0.98, boardH * 0.96);
    const postGeo = new THREE.BoxGeometry(0.05, postHeight, 0.05);

    const frontMatCache = new Map<string, THREE.MeshBasicMaterial>();
    const getFrontMaterial = (label: number, unit: 'm' | 'ft'): THREE.MeshBasicMaterial => {
      const key = `${label}_${unit}`;
      const cached = frontMatCache.get(key);
      if (cached) return cached;

      let mat: THREE.MeshBasicMaterial;
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 192;
        const ctx = canvas.getContext('2d')!;

        // Crisp matte off-white sign background + dark frame (zero HDR bloom clipping or reflection glare)
        ctx.fillStyle = '#dce2e8';
        ctx.fillRect(0, 0, 256, 192);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, 248, 184);

        if (unit === 'm') {
          // Top & bottom FIA motorsport crimson accent bars
          ctx.fillStyle = '#dc2626';
          ctx.fillRect(10, 10, 236, 18);
          ctx.fillRect(10, 164, 236, 18);

          // Countdown slash bars (3 at >=150, 2 at 100, 1 at 50)
          const bars = label >= 150 ? 3 : label >= 100 ? 2 : 1;
          ctx.fillStyle = '#dc2626';
          for (let b = 0; b < bars; b++) {
            const x0 = 20 + b * 14;
            ctx.beginPath();
            ctx.moveTo(x0, 56);
            ctx.lineTo(x0 + 8, 56);
            ctx.lineTo(x0 + 16, 36);
            ctx.lineTo(x0 + 8, 36);
            ctx.closePath();
            ctx.fill();
          }
        } else {
          // IMSA Imperial footer badge so 300/200/100 FT is distinct from FIA meters
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(88, 152, 80, 24);
          ctx.fillStyle = '#ffffff';
          ctx.font = '800 16px system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('FEET', 128, 164);
        }

        // Bold high-contrast condensed numerals
        ctx.fillStyle = '#09090b';
        ctx.font = '900 94px "Arial Narrow", "Impact", system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(label), 128, unit === 'm' ? 100 : 92);

        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        this.textures.push(tex);
        // Matte unlit MeshBasicMaterial eliminates specular glare & headlight whiteout across all lighting presets
        mat = new THREE.MeshBasicMaterial({
          map: tex,
          color: 0xe0e5ec,
          toneMapped: true,
          name: `Braking_Board_${key}`,
        });
      } else {
        mat = new THREE.MeshBasicMaterial({
          color: 0xe0e5ec,
          toneMapped: true,
          name: `Braking_Board_${key}`,
        });
      }

      this.materials.push(mat);
      this.brakingBoardMaterials.push(mat);
      frontMatCache.set(key, mat);
      return mat;
    };

    const up = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3();
    const boardFwd = new THREE.Vector3();
    const boardRight = new THREE.Vector3();
    const rotMatrix = new THREE.Matrix4();
    const toeInTan = Math.tan((7.0 * Math.PI) / 180.0);

    for (const p of placements) {
      const sp = this.sampleSplineAtDistance(samples, p.boardDistM);
      if (!sp) continue;

      const fwd = sp.tangent.clone().normalize();
      right.crossVectors(fwd, up).normalize();
      const halfWidth = (sp.trackWidth || 12.0) * 0.5;
      const latOffset = p.side * (halfWidth + profile.lateralExtraM);

      const boardGroup = new THREE.Group();
      boardGroup.name = `Brake_Marker_${p.distanceLabelM}${p.unit}`;
      boardGroup.position.set(
        sp.position.x + right.x * latOffset,
        sp.position.y,
        sp.position.z + right.z * latOffset
      );

      // Face oncoming drivers (-fwd) rotated ~7 degrees inward toward the racing line
      boardFwd
        .copy(fwd)
        .negate()
        .addScaledVector(right, -p.side * toeInTan)
        .normalize();
      boardRight.crossVectors(up, boardFwd).normalize();
      rotMatrix.makeBasis(boardRight, up, boardFwd);
      boardGroup.quaternion.setFromRotationMatrix(rotMatrix);

      const backing = new THREE.Mesh(boardGeo, backMat);
      backing.position.set(0, 0.55 + boardH * 0.5, 0);
      boardGroup.add(backing);

      const frontFace = new THREE.Mesh(
        faceGeo,
        getFrontMaterial(p.distanceLabelM, p.unit)
      );
      frontFace.position.set(0, 0.55 + boardH * 0.5, 0.025);
      boardGroup.add(frontFace);

      const postX = boardW * 0.34;
      const postCenterY = -0.8 + postHeight * 0.5;
      for (const px of [-postX, postX]) {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(px, postCenterY, -0.02);
        boardGroup.add(post);
      }

      this.group.add(boardGroup);
    }
  }

  public getBrakingMarkerCount(): number {
    return this.brakingMarkerCount;
  }

  private buildInactiveComplexBranches(samples: SplinePoint[]): void {
    const branches = this.features?.inactiveBranches;
    if (!branches || branches.length === 0) return;

    // Build 2D spatial grid over active track segments for exact active-road clearance checks.
    // Prevents inactive-branch Armco, posts, kerbs, and edge lines from jutting onto active asphalt
    // at shallow-angle Y-junctions (e.g., Nordschleife/GP/24h connectors).
    const cellSize = 40;
    const roadGrid = new Map<string, number[]>();
    const sampleCount = samples.length;
    for (let i = 0; i < sampleCount; i++) {
      const sp = samples[i];
      const key = `${Math.floor(sp.position.x / cellSize)},${Math.floor(sp.position.z / cellSize)}`;
      let bucket = roadGrid.get(key);
      if (!bucket) {
        bucket = [];
        roadGrid.set(key, bucket);
      }
      bucket.push(i);
    }

    const distPointToSeg2D = (
      px: number,
      pz: number,
      ax: number,
      az: number,
      bx: number,
      bz: number
    ): { dist: number; t: number } => {
      const vx = bx - ax;
      const vz = bz - az;
      const wx = px - ax;
      const wz = pz - az;
      const lenSq = vx * vx + vz * vz;
      const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
      return { dist: Math.hypot(px - (ax + vx * t), pz - (az + vz * t)), t };
    };

    const exactActiveRoadClearance = (px: number, pz: number): { clr: number; roadY: number } => {
      const cx = Math.floor(px / cellSize);
      const cz = Math.floor(pz / cellSize);
      let bestClr = Infinity;
      let bestRoadY = 0;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = roadGrid.get(`${cx + dx},${cz + dz}`);
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const i = bucket[k];
            const sp = samples[i];
            const sp2 = samples[(i + 1) % sampleCount];
            const { dist, t } = distPointToSeg2D(
              px,
              pz,
              sp.position.x,
              sp.position.z,
              sp2.position.x,
              sp2.position.z
            );
            const hw = ((sp.trackWidth || 12) + ((sp2.trackWidth || 12) - (sp.trackWidth || 12)) * t) * 0.5;
            const clr = dist - hw;
            if (clr < bestClr) {
              bestClr = clr;
              bestRoadY = sp.position.y + (sp2.position.y - sp.position.y) * t;
            }
          }
        }
      }
      return { clr: bestClr, roadY: bestRoadY };
    };

    const pitNodes = this.features?.pitLane?.roadwayPoints;
    const exactPitLaneClearance = (px: number, pz: number): number => {
      if (!pitNodes || pitNodes.length < 2) return Infinity;
      let best = Infinity;
      for (let i = 0; i < pitNodes.length - 1; i++) {
        const a = pitNodes[i];
        const b = pitNodes[i + 1];
        const { dist, t } = distPointToSeg2D(px, pz, a.x, a.z, b.x, b.z);
        const hw = (a.widthM + (b.widthM - a.widthM) * t) * 0.5;
        const clr = dist - hw;
        if (clr < best) best = clr;
      }
      return best;
    };

    const hasClearance = (px: number, pz: number, minRoadM: number, minPitM: number): boolean =>
      exactActiveRoadClearance(px, pz).clr >= minRoadM &&
      exactPitLaneClearance(px, pz) >= minPitM;

    const asphaltMat = new THREE.MeshStandardMaterial({
      color: 0x303338,
      roughness: 0.93,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 2,
    });
    const whiteLineMat = new THREE.MeshStandardMaterial({
      color: 0xe6e8ea,
      roughness: 0.78,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const kerbRedMat = new THREE.MeshStandardMaterial({
      color: 0xc22828,
      roughness: 0.85,
      metalness: 0.0,
    });
    const kerbWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xe8e4dc,
      roughness: 0.85,
      metalness: 0.0,
    });
    const armcoBeamMat = new THREE.MeshStandardMaterial({
      color: 0x9aa2aa,
      roughness: 0.58,
      metalness: 0.55,
    });
    const armcoPostMat = new THREE.MeshStandardMaterial({
      color: 0x626970,
      roughness: 0.72,
      metalness: 0.4,
    });
    this.materials.push(asphaltMat, whiteLineMat, kerbRedMat, kerbWhiteMat, armcoBeamMat, armcoPostMat);

    const makeRibbon = (
      pts: Array<{ x: number; y: number; z: number; rx: number; rz: number; halfW: number }>,
      leftOff: number,
      rightOff: number,
      yOff: number
    ): THREE.BufferGeometry => {
      const m = pts.length;
      const positions = new Float32Array(m * 2 * 3);
      const uvs = new Float32Array(m * 2 * 2);
      const indices: number[] = [];
      let dist = 0;
      for (let i = 0; i < m; i++) {
        const p = pts[i];
        if (i > 0) {
          dist += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
        }
        const lx = p.x + p.rx * leftOff;
        const lz = p.z + p.rz * leftOff;
        const rx = p.x + p.rx * rightOff;
        const rz = p.z + p.rz * rightOff;
        const base = i * 6;
        positions[base] = lx;
        positions[base + 1] = p.y + yOff;
        positions[base + 2] = lz;
        positions[base + 3] = rx;
        positions[base + 4] = p.y + yOff;
        positions[base + 5] = rz;
        const uvBase = i * 4;
        uvs[uvBase] = 0;
        uvs[uvBase + 1] = dist * 0.1;
        uvs[uvBase + 2] = 1;
        uvs[uvBase + 3] = dist * 0.1;
        if (i < m - 1) {
          const a = i * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          indices.push(a, c, b, b, c, d);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      return geo;
    };

    for (const branch of branches) {
      const raw = branch.points;
      if (!raw || raw.length < 2) continue;

      const cum: number[] = [0];
      for (let i = 1; i < raw.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(raw[i].x - raw[i - 1].x, raw[i].z - raw[i - 1].z));
      }
      const totalLen = Math.max(1e-3, cum[cum.length - 1]);

      const ribbonPts: Array<{ x: number; y: number; z: number; rx: number; rz: number; halfW: number; d: number }> = [];
      for (let i = 0; i < raw.length; i++) {
        const pPrev = raw[Math.max(0, i - 1)];
        const pNext = raw[Math.min(raw.length - 1, i + 1)];
        let tx = pNext.x - pPrev.x;
        let tz = pNext.z - pPrev.z;
        const tLen = Math.hypot(tx, tz) || 1;
        tx /= tLen;
        tz /= tLen;
        // Driver-left (+b = (tz, -tx)) perpendicular in XZ
        const rx = tz;
        const rz = -tx;
        // Slight sink near junctions so inactive asphalt stays cleanly underneath active mesh
        const dEnd = Math.min(cum[i], totalLen - cum[i]);
        const sink = dEnd < 18 ? -0.028 * (1 - dEnd / 18) : -0.008;
        ribbonPts.push({
          x: raw[i].x,
          y: raw[i].y + sink,
          z: raw[i].z,
          rx,
          rz,
          halfW: Math.max(3.5, (raw[i].widthM || 10.5) * 0.5),
          d: cum[i],
        });
      }

      // Main inactive road deck (depress vertices under active track so inactive asphalt never rises over racing lane)
      const m = ribbonPts.length;
      const deckPos = new Float32Array(m * 2 * 3);
      const deckUv = new Float32Array(m * 2 * 2);
      const deckIdx: number[] = [];
      for (let i = 0; i < m; i++) {
        const p = ribbonPts[i];
        const base = i * 6;
        const lx = p.x + p.rx * p.halfW;
        const lz = p.z + p.rz * p.halfW;
        const rx = p.x - p.rx * p.halfW;
        const rz = p.z - p.rz * p.halfW;
        const lRoad = exactActiveRoadClearance(lx, lz);
        const rRoad = exactActiveRoadClearance(rx, rz);
        const ly = lRoad.clr < 0.0 ? Math.min(p.y, lRoad.roadY - 0.08) : p.y;
        const ry = rRoad.clr < 0.0 ? Math.min(p.y, rRoad.roadY - 0.08) : p.y;
        deckPos[base] = lx;
        deckPos[base + 1] = ly;
        deckPos[base + 2] = lz;
        deckPos[base + 3] = rx;
        deckPos[base + 4] = ry;
        deckPos[base + 5] = rz;
        const uvb = i * 4;
        deckUv[uvb] = 0;
        deckUv[uvb + 1] = p.d * 0.1;
        deckUv[uvb + 2] = 1;
        deckUv[uvb + 3] = p.d * 0.1;
        if (i < m - 1) {
          const a = i * 2;
          deckIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      const deckGeo = new THREE.BufferGeometry();
      deckGeo.setAttribute('position', new THREE.BufferAttribute(deckPos, 3));
      deckGeo.setAttribute('uv', new THREE.BufferAttribute(deckUv, 2));
      deckGeo.setIndex(deckIdx);
      deckGeo.computeVertexNormals();
      const deckMesh = new THREE.Mesh(deckGeo, asphaltMat);
      deckMesh.name = `InactiveBranch_${branch.id}`;
      deckMesh.receiveShadow = true;
      this.group.add(deckMesh);

      // White painted edge lines on interior portion of branch, split cleanly outside active track & pit lane
      const innerPts = ribbonPts.filter((p) => p.d >= 14 && p.d <= totalLen - 14);
      if (innerPts.length >= 2) {
        const avgHalfW = innerPts.reduce((acc, p) => acc + p.halfW, 0) / innerPts.length;
        const lineW = 0.16;
        const buildFilteredLineRuns = (side: 1 | -1, label: string) => {
          const off = side * (avgHalfW - 0.18 - lineW * 0.5);
          const leftOff = side === 1 ? avgHalfW - 0.18 : -(avgHalfW - 0.18 - lineW);
          const rightOff = side === 1 ? avgHalfW - 0.18 - lineW : -(avgHalfW - 0.18);
          let run: typeof innerPts = [];
          const flush = () => {
            if (run.length >= 2) {
              const mesh = new THREE.Mesh(makeRibbon(run, leftOff, rightOff, 0.022), whiteLineMat);
              mesh.name = `${label}_${branch.id}`;
              this.group.add(mesh);
            }
            run = [];
          };
          for (const p of innerPts) {
            const px = p.x + p.rx * off;
            const pz = p.z + p.rz * off;
            if (!hasClearance(px, pz, 0.45, 0.35)) {
              flush();
              continue;
            }
            if (run.length > 0) {
              const prev = run[run.length - 1];
              const mx = 0.5 * (prev.x + prev.rx * off + px);
              const mz = 0.5 * (prev.z + prev.rz * off + pz);
              if (!hasClearance(mx, mz, 0.45, 0.35)) {
                flush();
              }
            }
            run.push(p);
          }
          flush();
        };
        buildFilteredLineRuns(1, 'InactiveBranchLineL');
        buildFilteredLineRuns(-1, 'InactiveBranchLineR');
      }

      // Optional shoulder kerbs (only where entire kerb footprint clears active track & pit lane)
      if (branch.hasKerbs && innerPts.length >= 2) {
        const kerbW = 0.85;
        for (let i = 0; i < innerPts.length - 1; i++) {
          const a = innerPts[i];
          const b = innerPts[i + 1];
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          if (segLen < 0.5) continue;
          const yaw = Math.atan2(b.x - a.x, b.z - a.z);
          const mat = Math.floor(a.d / 2.2) % 2 === 0 ? kerbRedMat : kerbWhiteMat;
          for (const side of [-1, 1] as const) {
            const kOffA = side * (a.halfW + kerbW * 0.45);
            const kOffB = side * (b.halfW + kerbW * 0.45);
            const ax = a.x + a.rx * kOffA;
            const az = a.z + a.rz * kOffA;
            const bx = b.x + b.rx * kOffB;
            const bz = b.z + b.rz * kOffB;
            const mx = 0.5 * (ax + bx);
            const mz = 0.5 * (az + bz);
            if (
              !hasClearance(ax, az, 0.65, 0.45) ||
              !hasClearance(mx, mz, 0.65, 0.45) ||
              !hasClearance(bx, bz, 0.65, 0.45)
            ) {
              continue;
            }
            const my = 0.5 * (a.y + b.y) + 0.028;
            const kerbGeo = new THREE.BoxGeometry(kerbW, 0.06, segLen + 0.05);
            const kerb = new THREE.Mesh(kerbGeo, mat);
            kerb.position.set(mx, my, mz);
            kerb.rotation.y = yaw;
            this.group.add(kerb);
          }
        }
      }

      // Optional twin Armco guardrails (stopping 16m from endpoints AND strictly clear of active road & pit lane)
      if (branch.hasArmco && totalLen > 40) {
        const armcoPts = ribbonPts.filter((p) => p.d >= 16 && p.d <= totalLen - 16);
        const beamH = 0.31;
        const postGeo = new THREE.BoxGeometry(0.11, 0.95, 0.11);
        const isRailPtClear = (cx: number, cz: number, rx: number, rz: number): boolean =>
          hasClearance(cx, cz, 1.80, 1.00) &&
          hasClearance(cx + rx * 0.25, cz + rz * 0.25, 1.80, 1.00) &&
          hasClearance(cx - rx * 0.25, cz - rz * 0.25, 1.80, 1.00);
        for (let i = 0; i < armcoPts.length - 1; i++) {
          const a = armcoPts[i];
          const b = armcoPts[i + 1];
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          if (segLen < 0.5) continue;
          const yaw = Math.atan2(b.x - a.x, b.z - a.z);
          const pitch = -Math.atan2(b.y - a.y, segLen);
          for (const side of [-1, 1] as const) {
            const bOffA = side * (a.halfW + 2.4);
            const bOffB = side * (b.halfW + 2.4);
            const ax = a.x + a.rx * bOffA;
            const az = a.z + a.rz * bOffA;
            const bx = b.x + b.rx * bOffB;
            const bz = b.z + b.rz * bOffB;
            const mx = 0.5 * (ax + bx);
            const mz = 0.5 * (az + bz);
            const mrx = 0.5 * (a.rx + b.rx);
            const mrz = 0.5 * (a.rz + b.rz);
            if (
              !isRailPtClear(ax, az, a.rx, a.rz) ||
              !isRailPtClear(mx, mz, mrx, mrz) ||
              !isRailPtClear(bx, bz, b.rx, b.rz)
            ) {
              continue;
            }
            const my = 0.5 * (a.y + b.y);
            const railGeo = new THREE.BoxGeometry(0.1, beamH, segLen + 0.12);
            const railUpper = new THREE.Mesh(railGeo, armcoBeamMat);
            railUpper.position.set(mx, my + 0.68, mz);
            railUpper.rotation.set(pitch, yaw, 0, 'YXZ');
            const railLower = new THREE.Mesh(railGeo.clone(), armcoBeamMat);
            railLower.position.set(mx, my + 0.34, mz);
            railLower.rotation.set(pitch, yaw, 0, 'YXZ');
            this.group.add(railUpper, railLower);

            if (i % 2 === 0 && isRailPtClear(ax, az, a.rx, a.rz)) {
              const post = new THREE.Mesh(postGeo, armcoPostMat);
              post.position.set(ax, a.y + 0.44, az);
              post.rotation.y = yaw;
              this.group.add(post);
            }
          }
        }
      }
    }
  }

  private buildBlockoffBarriers(samples: SplinePoint[]): void {
    const barriers = this.features?.blockoffBarriers;
    if (!barriers || barriers.length === 0) return;

    const minDistAlongBarrier = (cx: number, cz: number, yawRad: number, widthM: number): number => {
      const rx = Math.cos(yawRad);
      const rz = -Math.sin(yawRad);
      let minClearance = Infinity;
      for (const f of [-0.5, -0.25, 0, 0.25, 0.5]) {
        const px = cx + rx * widthM * f;
        const pz = cz + rz * widthM * f;
        for (let i = 0; i < samples.length; i += 2) {
          const sp = samples[i];
          const halfW = (sp.trackWidth || 13.0) * 0.5;
          const clr = Math.hypot(px - sp.position.x, pz - sp.position.z) - halfW;
          if (clr < minClearance) minClearance = clr;
        }
      }
      return minClearance;
    };

    const tecproRedMat = new THREE.MeshStandardMaterial({
      color: 0xc41e1e,
      roughness: 0.72,
      metalness: 0.04,
    });
    const tecproWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xe6e8ea,
      roughness: 0.72,
      metalness: 0.04,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x8f98a2,
      roughness: 0.55,
      metalness: 0.55,
    });
    const postMat = new THREE.MeshStandardMaterial({
      color: 0x525860,
      roughness: 0.78,
      metalness: 0.35,
    });
    const bollardOrangeMat = new THREE.MeshStandardMaterial({
      color: 0xe05d14,
      roughness: 0.65,
      metalness: 0.05,
    });

    // Matte anti-glare black/white/yellow chevron board texture (guarded for headless Node audits/tests)
    let chevMat: THREE.MeshBasicMaterial;
    if (typeof document !== 'undefined') {
      const chevCanvas = document.createElement('canvas');
      chevCanvas.width = 512;
      chevCanvas.height = 128;
      const cctx = chevCanvas.getContext('2d');
      if (cctx) {
        cctx.fillStyle = '#181a1f';
        cctx.fillRect(0, 0, 512, 128);
        cctx.strokeStyle = '#f2f3f5';
        cctx.lineWidth = 18;
        for (let x = -40; x < 560; x += 84) {
          cctx.beginPath();
          cctx.moveTo(x + 36, 18);
          cctx.lineTo(x, 64);
          cctx.lineTo(x + 36, 110);
          cctx.stroke();
        }
        cctx.strokeStyle = '#e12525';
        cctx.lineWidth = 8;
        cctx.strokeRect(4, 4, 504, 120);
      }
      const chevTex = new THREE.CanvasTexture(chevCanvas);
      chevTex.colorSpace = THREE.SRGBColorSpace;
      this.textures.push(chevTex);
      chevMat = new THREE.MeshBasicMaterial({ map: chevTex, side: THREE.DoubleSide });
    } else {
      chevMat = new THREE.MeshBasicMaterial({ color: 0xe12525, side: THREE.DoubleSide });
    }

    this.materials.push(tecproRedMat, tecproWhiteMat, steelMat, postMat, bollardOrangeMat, chevMat);

    for (const bo of barriers) {
      // Ironclad runtime anti-encroachment guard: never place a blockoff barrier on active track!
      let bx = bo.x;
      let bz = bo.z;
      const w = Math.max(4.0, bo.widthM);
      let clr = minDistAlongBarrier(bx, bz, bo.yawRad, w);
      if (clr < 3.5) {
        // Attempt to slide barrier further down inactive branch normal away from active track
        const nx = Math.sin(bo.yawRad);
        const nz = Math.cos(bo.yawRad);
        let bestX = bx;
        let bestZ = bz;
        let bestClr = clr;
        for (const sign of [1, -1]) {
          for (let push = 2; push <= 32; push += 2) {
            const tx = bo.x + nx * sign * push;
            const tz = bo.z + nz * sign * push;
            const c = minDistAlongBarrier(tx, tz, bo.yawRad, w);
            if (c > bestClr) {
              bestClr = c;
              bestX = tx;
              bestZ = tz;
            }
          }
        }
        if (bestClr < 3.5) {
          console.warn(`[TracksideAssets] Skipping encroaching blockoff barrier ${bo.id} (clearance=${bestClr.toFixed(2)}m)`);
          continue;
        }
        bx = bestX;
        bz = bestZ;
      }

      const grp = new THREE.Group();
      grp.name = `Blockoff_${bo.id}`;
      grp.position.set(bx, bo.y, bz);
      grp.rotation.y = bo.yawRad;
      if (bo.style === 'tecpro_chevron') {
        const blockW = 1.5;
        const nBlocks = Math.max(3, Math.round(w / blockW));
        const actualW = w / nBlocks;
        const blockGeo = new THREE.BoxGeometry(actualW - 0.04, 1.1, 0.85);
        for (let i = 0; i < nBlocks; i++) {
          const lx = -w * 0.5 + (i + 0.5) * actualW;
          const blk = new THREE.Mesh(blockGeo, i % 2 === 0 ? tecproRedMat : tecproWhiteMat);
          blk.position.set(lx, 0.55, 0);
          blk.castShadow = true;
          blk.receiveShadow = true;
          grp.add(blk);
        }
        // Mounted anti-glare chevron board across the barrier top
        const boardH = 0.72;
        const boardGeo = new THREE.PlaneGeometry(Math.min(w, 8.5), boardH);
        const board = new THREE.Mesh(boardGeo, chevMat);
        board.position.set(0, 1.15 + boardH * 0.5, 0);
        grp.add(board);
        const framePostGeo = new THREE.BoxGeometry(0.08, 1.55, 0.08);
        const pSpan = Math.min(w * 0.42, 3.6);
        for (const px of [-pSpan, 0, pSpan]) {
          const post = new THREE.Mesh(framePostGeo, postMat);
          post.position.set(px, 0.9, -0.14);
          grp.add(post);
        }
      } else if (bo.style === 'armco_gate') {
        const railGeo = new THREE.BoxGeometry(w, 0.34, 0.14);
        const upper = new THREE.Mesh(railGeo, steelMat);
        upper.position.set(0, 0.74, 0);
        const lower = new THREE.Mesh(railGeo.clone(), steelMat);
        lower.position.set(0, 0.38, 0);
        grp.add(upper, lower);
        const nPosts = Math.max(2, Math.round(w / 2.5) + 1);
        const pGeo = new THREE.BoxGeometry(0.14, 1.05, 0.14);
        for (let i = 0; i < nPosts; i++) {
          const lx = -w * 0.5 + (i / (nPosts - 1)) * w;
          const post = new THREE.Mesh(pGeo, postMat);
          post.position.set(lx, 0.525, 0);
          grp.add(post);
        }
        const stripGeo = new THREE.PlaneGeometry(Math.min(w, 6.0), 0.42);
        const strip = new THREE.Mesh(stripGeo, chevMat);
        strip.position.set(0, 0.74, 0.09);
        grp.add(strip);
      } else {
        const nBollards = Math.max(4, Math.round(w / 1.2));
        const bGeo = new THREE.CylinderGeometry(0.09, 0.11, 0.95, 10);
        for (let i = 0; i < nBollards; i++) {
          const lx = -w * 0.5 + ((i + 0.5) / nBollards) * w;
          const bollard = new THREE.Mesh(bGeo, i % 2 === 0 ? bollardOrangeMat : tecproWhiteMat);
          bollard.position.set(lx, 0.475, 0);
          grp.add(bollard);
        }
        const barGeo = new THREE.BoxGeometry(w, 0.24, 0.08);
        const bar = new THREE.Mesh(barGeo, chevMat);
        bar.position.set(0, 0.78, 0);
        grp.add(bar);
      }

      this.group.add(grp);

      // Rotated solid Rapier cuboid collider preventing cars from driving into closed layout branches
      const halfYaw = bo.yawRad * 0.5;
      const bodyDesc = RAPIER.ColliderDesc.cuboid(w * 0.5, 0.55, 0.48)
        .setTranslation(bx, bo.y + 0.55, bz)
        .setRotation({ x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) })
        .setRestitution(0.06)
        .setFriction(0.15);
      this.colliders.push(this.rapierWorld.createCollider(bodyDesc));
    }
  }

  public getActiveFloodlightCount(): number {
    return this.activeFloodlightCount;
  }

  public getFloodlightEmissiveIntensity(): number {
    return this.floodlightBarMaterial?.emissiveIntensity ?? 0.0;
  }

  private sampleSplineAtDistance(samples: SplinePoint[], targetDist: number): SplinePoint | null {
    if (!samples || samples.length === 0) return null;
    let closest = samples[0];
    let minDiff = Infinity;
    for (const sp of samples) {
      const diff = Math.abs(sp.distance - targetDist);
      if (diff < minDiff) {
        minDiff = diff;
        closest = sp;
      }
    }
    return closest;
  }

  public dispose(): void {
    for (const mat of this.materials) {
      mat.dispose();
    }
    for (const tex of this.textures) {
      tex.dispose();
    }
    for (const col of this.colliders) {
      try {
        const parent = col.parent();
        this.rapierWorld.removeCollider(col, true);
        if (parent?.isFixed() && parent.numColliders() === 0) this.rapierWorld.removeRigidBody(parent);
      } catch {
        // ignore
      }
    }
    const disposedGeos = new Set<THREE.BufferGeometry>();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.BatchedMesh) {
        obj.dispose();
      } else if (obj instanceof THREE.Mesh && obj.geometry && !disposedGeos.has(obj.geometry)) {
        obj.geometry.dispose();
        disposedGeos.add(obj.geometry);
      }
    });
    this.scene.remove(this.group);
  }
}
