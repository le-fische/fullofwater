import { monzaRunoffAt } from './monza-runoff';
import { usesDetailedSurface } from '../gameplay/nurburgring-ai';
import {
  CircuitFeatures,
  getExplicitKerbZoneAt,
  pavedRunoffWidth,
  isDistanceInWrappedRange,
  KerbProfileStyle,
  mapRunoffCodeToSurface,
  RunoffSurfaceCode,
} from '../../common/circuit-features';
import type { CircuitRuntimeConfig } from '../../common/circuit-registry';
import type { SurfaceType } from '../physics/materials';
import type { CircuitCenterline, SplinePoint } from './centerline';

const KERB_WIDTH_M = 1.25;

function getKerbWidthForStyle(style?: KerbProfileStyle): number {
  switch (style) {
    case 'wide_exit':
      return 1.85;
    case 'high_sausage':
      return 1.45;
    case 'sawtooth_fia':
      return 1.35;
    case 'nordschleife_high_step':
      return 1.15;
    case 'brick_drain':
      return 1.05;
    case 'low_profile':
      return 1.20;
    case 'flat_modern':
    default:
      return 1.25;
  }
}

function hasFallbackSideKerb(
  samples: SplinePoint[],
  centerIdx: number,
  meshSide: 'left' | 'right',
  circuitId: string,
  hasFeatures: boolean
): boolean {
  const totalSamples = samples.length;
  const isSurveyedTrack =
    hasFeatures &&
    circuitId !== 'nordschleife' &&
    circuitId !== '24h' &&
    circuitId !== 'gp_strecke';

  if (!isSurveyedTrack) {
    const sp = samples[centerIdx];
    if (Math.abs(sp.bankingRad) >= 0.035) return true;
    return Math.abs(sp.turnRate) >= 0.0035;
  }

  if (Math.abs(samples[centerIdx].bankingRad) >= 0.035) return true;
  let minTr = Infinity;
  let maxTr = -Infinity;
  for (let w = -4; w <= 5; w++) {
    const s = samples[((centerIdx + w) % totalSamples + totalSamples) % totalSamples];
    if (s.turnRate < minTr) minTr = s.turnRate;
    if (s.turnRate > maxTr) maxTr = s.turnRate;
  }
  if (meshSide === 'right') {
    return maxTr >= 0.0024 || minTr <= -0.0046;
  }
  return minTr <= -0.0024 || maxTr >= 0.0046;
}

/**
 * Resolves physical surface material ('asphalt', 'rumble_kerb', 'grass', 'gravel', 'concrete_kerb')
 * at any Rapier world XZ wheel contact coordinate on a streamed circuit spline.
 */
export function createTrackSurfaceResolver(
  centerline: CircuitCenterline,
  features?: CircuitFeatures,
  config?: CircuitRuntimeConfig,
  getOriginOffset?: () => { x: number; z: number }
): (worldX: number, worldZ: number) => SurfaceType {
  const samples = centerline.samples;
  const total = samples.length;
  if (total === 0) {
    return () => 'asphalt';
  }

  const totalLengthM = centerline.totalLengthM || samples[total - 1].distance || 1;
  const circuitId = centerline.circuitId;
  let hintIdx = 0;

  const pitRoadway = features?.pitLane?.roadwayPoints;
  let pitMinX = Infinity;
  let pitMaxX = -Infinity;
  let pitMinZ = Infinity;
  let pitMaxZ = -Infinity;
  if (pitRoadway && pitRoadway.length >= 2) {
    for (const p of pitRoadway) {
      if (p.x < pitMinX) pitMinX = p.x;
      if (p.x > pitMaxX) pitMaxX = p.x;
      if (p.z < pitMinZ) pitMinZ = p.z;
      if (p.z > pitMaxZ) pitMaxZ = p.z;
    }
    pitMinX -= 12;
    pitMaxX += 12;
    pitMinZ -= 12;
    pitMaxZ += 12;
  }

  return (worldX: number, worldZ: number): SurfaceType => {
    const offset = getOriginOffset?.();
    const gx = offset ? worldX + offset.x : worldX;
    const gz = offset ? worldZ + offset.z : worldZ;

    let bestIdx = hintIdx;
    let minDistSq = Infinity;
    const radius = 28;
    for (let i = hintIdx - radius; i <= hintIdx + radius; i++) {
      const idx = ((i % total) + total) % total;
      const p = samples[idx].position;
      const dx = gx - p.x;
      const dz = gz - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minDistSq) {
        minDistSq = d2;
        bestIdx = idx;
      }
    }

    const localHitBoundary =
      bestIdx === (((hintIdx - radius) % total) + total) % total ||
      bestIdx === (((hintIdx + radius) % total) + total) % total;
    if (minDistSq > 60 * 60 || localHitBoundary) {
      for (let i = 0; i < total; i += 8) {
        const p = samples[i].position;
        const dx = gx - p.x;
        const dz = gz - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minDistSq) {
          minDistSq = d2;
          bestIdx = i;
        }
      }
      // Refine around coarse hit
      const coarse = bestIdx;
      for (let i = coarse - 8; i <= coarse + 8; i++) {
        const idx = ((i % total) + total) % total;
        const p = samples[idx].position;
        const dx = gx - p.x;
        const dz = gz - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minDistSq) {
          minDistSq = d2;
          bestIdx = idx;
        }
      }
    }

    hintIdx = bestIdx;
    const sp = samples[bestIdx];
    const dx = gx - sp.position.x;
    const dz = gz - sp.position.z;
    // Note: sp.binormal points to -meshLeft / +meshRight (i.e. +driverLeft)
    const lat = dx * sp.binormal.x + dz * sp.binormal.z;
    const halfW = (sp.trackWidth || config?.trackWidthM || 12) * 0.5;
    const absLat = Math.abs(lat);

    if (absLat <= halfW) {
      // Concrete Karussell bowls or concrete road patches retain asphalt/concrete grip
      return 'asphalt';
    }

    const meshSide: 'left' | 'right' = lat < 0 ? 'left' : 'right';

    // Per-corner kerb strip adjacent to road edge takes priority right on the track boundary
    // so driving over wide exit or apex kerbs always gives 'rumble_kerb' even next to a pit exit wall.
    const hasExplicitKerbs = Boolean(features?.kerbZones && features.kerbZones.length > 0);
    // Resolve the wheel between 5 m stations, especially on tapered aprons.
    const station = features?.runoffAprons || features?.gravelStrips
      ? sp.distance + dx * sp.tangent.x + dz * sp.tangent.z : sp.distance;
    const kerbZone = hasExplicitKerbs
      ? getExplicitKerbZoneAt(features, station, meshSide, totalLengthM)
      : null;
    const activeKerbW = kerbZone
      ? Math.max(KERB_WIDTH_M, kerbZone.widthM ?? getKerbWidthForStyle(kerbZone.style))
      : KERB_WIDTH_M;
    if (absLat <= halfW + activeKerbW) {
      const hasKerb = hasExplicitKerbs
        ? kerbZone !== null
        : hasFallbackSideKerb(samples, bestIdx, meshSide, circuitId, Boolean(features));
      if (hasKerb) {
        return 'rumble_kerb';
      }
    }

    // The raised anti-cut strip sits beyond the flat tricolour kerb.
    if (circuitId === 'monza' && absLat-halfW < 3) {
      const side = meshSide === 'left' ? 'right' : 'left';
      if (features?.sausageKerbs?.some(k => k.driverSide === side &&
          station >= k.startM && station <= k.endM &&
          Math.abs(absLat-halfW-k.offsetFromEdgeM) <= (k.widthM ?? .44)/2))
        return 'rumble_kerb';
    }

    if (features?.gravelStrips) {
      const offset = absLat - halfW;
      const side = meshSide === 'left' ? 'right' : 'left';
      for (const strip of features.gravelStrips) {
        if (side === strip.driverSide && station >= strip.startM && station <= strip.endM &&
            offset >= strip.innerM && offset <= strip.innerM + strip.widthM) return 'gravel';
      }
    }

    if (circuitId === 'monza') {
      const runoff = monzaRunoffAt(gx, gz);
      if (runoff) return runoff;
    }

    // Check explicit pit lane corridor (surveyed non-parallel roadway or parallel pit corridor fallback)
    if (features?.pitLane) {
      const pit = features.pitLane;
      const pitMeshSide: 'left' | 'right' = pit.side === 'right' ? 'left' : 'right';
      if (pitRoadway && pitRoadway.length >= 2) {
        // Paved tapers continue from the surveyed endpoints to the Armco.
        if (usesDetailedSurface(circuitId) && meshSide === pitMeshSide && absLat <= halfW + 4 &&
            pit.barrierBypassRanges?.some(r =>
              isDistanceInWrappedRange(sp.distance, r.startM, pitRoadway[0].trackDistM, totalLengthM) ||
              isDistanceInWrappedRange(sp.distance, pitRoadway[pitRoadway.length - 1].trackDistM, r.endM, totalLengthM)
            )) return 'asphalt';
        if (gx >= pitMinX && gx <= pitMaxX && gz >= pitMinZ && gz <= pitMaxZ) {
          for (let i = 0; i < pitRoadway.length - 1; i++) {
            const a = pitRoadway[i];
            const b = pitRoadway[i + 1];
            const vx = b.x - a.x;
            const vz = b.z - a.z;
            const vLenSq = vx * vx + vz * vz;
            const proj = vLenSq > 1e-6 ? Math.max(0, Math.min(1, ((gx - a.x) * vx + (gz - a.z) * vz) / vLenSq)) : 0;
            const px = a.x + proj * vx;
            const pz = a.z + proj * vz;
            const r = (a.widthM + (b.widthM - a.widthM) * proj) * 0.5 + 1.5;
            const dxPit = gx - px;
            const dzPit = gz - pz;
            if (dxPit * dxPit + dzPit * dzPit <= r * r) {
              return 'asphalt';
            }
          }
          // Open green grass wedge between track kerb and pit roadway where no dividing wall exists
          if (
            meshSide === pitMeshSide &&
            pit.grassIslandZones?.some((z) => isDistanceInWrappedRange(sp.distance, z.startM, z.endM, totalLengthM))
          ) {
            let bestPitInnerLat = Infinity;
            let bestDiff = Infinity;
            for (const wp of pitRoadway) {
              const dRaw = Math.abs(wp.trackDistM - sp.distance);
              const dDiff = Math.min(dRaw, totalLengthM - dRaw);
              if (dDiff < bestDiff) {
                bestDiff = dDiff;
                const drX = -sp.binormal.x;
                const drZ = -sp.binormal.z;
                const centerLat = (wp.x - sp.position.x) * drX + (wp.z - sp.position.z) * drZ;
                bestPitInnerLat = centerLat - wp.widthM * 0.5;
              }
            }
            if (absLat < bestPitInnerLat) {
              return 'grass';
            }
          }
          // Open Driver-Right paved runoff after pit wall termination (e.g. Raidillon crest 1330..1635m)
          if (meshSide === pitMeshSide && sp.distance >= pit.wallEndM - 5 && sp.distance <= pit.exitEndM + 5) {
            let bestOuterLat = halfW + 4.0;
            let bestDiff = Infinity;
            for (const wp of pitRoadway) {
              const dDiff = Math.abs(wp.trackDistM - sp.distance);
              if (dDiff < bestDiff) {
                bestDiff = dDiff;
                const oLat =
                  Math.hypot(wp.x - sp.position.x, wp.z - sp.position.z) +
                  wp.widthM * 0.5 +
                  (wp.outerApronOffsetM ?? 0);
                if (oLat > bestOuterLat) bestOuterLat = oLat;
              }
            }
            if (absLat <= bestOuterLat + 1.5) {
              return 'asphalt';
            }
          }
        }
      } else {
        const maxPitOuterM = Math.max(pit.wallOffsetM + pit.laneWidthM, (pit.exitWallOffsetM ?? pit.wallOffsetM) + 8.0);
        if (
          meshSide === pitMeshSide &&
          absLat <= maxPitOuterM &&
          isDistanceInWrappedRange(sp.distance, pit.entryStartM, pit.exitEndM, totalLengthM)
        ) {
          return 'asphalt';
        }
      }
    }

    // Runoff beyond kerb (or flush grass/gravel right against white line where no kerb exists)
    const isConfigGravel = Boolean(
      config?.gravelIntervals?.some(
        (z) =>
          sp.distance >= z.start &&
          sp.distance <= z.end &&
          (!z.side || z.side === 'both' || z.side === meshSide)
      )
    );
    if (isConfigGravel) {
      return 'gravel';
    }

    const code: RunoffSurfaceCode =
      meshSide === 'left'
        ? (features?.leftSurface?.[bestIdx] ?? features?.defaultRunoffSurface ?? 0)
        : (features?.rightSurface?.[bestIdx] ?? features?.defaultRunoffSurface ?? 0);

    if (code === 1 && absLat - halfW < pavedRunoffWidth(features, station, meshSide === 'left' ? 'right' : 'left')) {
      return 'asphalt';
    }
    return mapRunoffCodeToSurface(code);
  };
}
