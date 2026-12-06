import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { SplinePoint } from '../streaming/centerline';
import type { NightLightingMode } from '../../common/circuit-features';
import { mergeStaticGroupByMaterial } from './geometry-batching';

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
  const avgStepM = totalLengthM / n;
  const winSteps = Math.max(2, Math.round(15.0 / Math.max(1.0, avgStepM)));

  const wrapIdx = (idx: number) => ((idx % n) + n) % n;
  const wrapDist = (d: number) => ((d % totalLengthM) + totalLengthM) % totalLengthM;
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
  private brakingBoardMaterials: THREE.MeshStandardMaterial[] = [];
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
  private toGantryScratch = new THREE.Vector3();
  private fwdNormScratch = new THREE.Vector3();

  // Dedicated Pit Lane State
  public pitBoxes: PitBox[] = [];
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

  constructor(
    scene: THREE.Scene,
    rapierWorld: RAPIER.World,
    samples: SplinePoint[],
    circuitId = 'nordschleife',
    options?: { skipGenericBridges?: boolean; nightLighting?: NightLightingMode }
  ) {
    this.scene = scene;
    this.rapierWorld = rapierWorld;
    this.circuitId = circuitId;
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
      // Catch fences and tire barriers removed per user directive (clean basic Armco guardrails only)
      this.buildDedicatedPitLane(samples);
      mergeStaticGroupByMaterial(this.group, { namePrefix: 'Trackside_Merged' });
    }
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
      metalness: 0.85,
      roughness: 0.35,
      name: 'Bridge_Truss_Steel',
    });
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.5,
      metalness: 0.7,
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
      let bannerMat: THREE.Material;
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
        bannerTex.anisotropy = 4;
        this.textures.push(bannerTex);
        bannerMat = new THREE.MeshStandardMaterial({
          map: bannerTex,
          roughness: 0.3,
          metalness: 0.2,
        });
      } else {
        bannerMat = new THREE.MeshStandardMaterial({
          color: def.brandColor,
          roughness: 0.3,
          metalness: 0.2,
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
          .setFriction(0.6);
        const col = this.rapierWorld.createCollider(colDesc, rb);
        this.colliders.push(col);
      }
    }
  }

  /**
   * Checks whether a 3D vehicle position falls inside the dedicated pit lane boundary.
   */
  public isInPitLane(carPos: THREE.Vector3, currentTrackDistM: number): boolean {
    // Pit lane corridor runs along distance range [pitEntryDistanceM .. 20832] and [0 .. pitExitDistanceM]
    const inDistRange =
      currentTrackDistM >= this.pitEntryDistanceM || currentTrackDistM <= this.pitExitDistanceM;
    if (!inDistRange) return false;

    // Check lateral distance to any pit stall center
    for (const box of this.pitBoxes) {
      const d = carPos.distanceTo(box.centerPos);
      if (d <= 14.0) return true;
    }

    return false;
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
    for (const boardMat of this.brakingBoardMaterials) {
      boardMat.emissiveIntensity = headlightsOn ? 0.42 : 0.08;
    }

    if (!headlightsOn) {
      this.floodlightBarMaterial.emissiveIntensity = 0.0;
      for (const spot of this.floodlightPool) {
        spot.intensity = 0;
        spot.visible = false;
      }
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

    const limit = Math.min(this.maxPooledFloodlights, Math.max(0, Math.floor(maxActiveLights)));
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
        spot.visible = fade > 0.01;
      } else {
        spot.intensity = 0;
        spot.visible = false;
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
      roughness: 0.7,
      metalness: 0.5,
      name: 'Braking_Marker_Post',
    });
    const backMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.85,
      metalness: 0.1,
      name: 'Braking_Marker_Back',
    });
    this.materials.push(postMat, backMat);

    const boardW = profile.boardWidthM;
    const boardH = profile.boardHeightM;
    const postHeight = 1.35 + boardH; // -0.8m underground + 0.55m clearance + board height
    const boardGeo = new THREE.BoxGeometry(boardW, boardH, 0.045);
    const faceGeo = new THREE.PlaneGeometry(boardW * 0.98, boardH * 0.96);
    const postGeo = new THREE.BoxGeometry(0.05, postHeight, 0.05);

    const frontMatCache = new Map<string, THREE.MeshStandardMaterial>();
    const getFrontMaterial = (label: number, unit: 'm' | 'ft'): THREE.MeshStandardMaterial => {
      const key = `${label}_${unit}`;
      const cached = frontMatCache.get(key);
      if (cached) return cached;

      let mat: THREE.MeshStandardMaterial;
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 192;
        const ctx = canvas.getContext('2d')!;

        // Crisp matte white sign background + dark frame
        ctx.fillStyle = '#f8fafc';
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
        mat = new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.42,
          metalness: 0.04,
          emissive: 0x334155,
          emissiveMap: tex,
          emissiveIntensity: 0.08,
          name: `Braking_Board_${key}`,
        });
      } else {
        mat = new THREE.MeshStandardMaterial({
          color: 0xf8fafc,
          roughness: 0.42,
          metalness: 0.04,
          emissive: 0x334155,
          emissiveIntensity: 0.08,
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
        this.rapierWorld.removeCollider(col, true);
      } catch {
        // ignore
      }
    }
    const disposedGeos = new Set<THREE.BufferGeometry>();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry && !disposedGeos.has(obj.geometry)) {
        obj.geometry.dispose();
        disposedGeos.add(obj.geometry);
      }
    });
    this.scene.remove(this.group);
  }
}
