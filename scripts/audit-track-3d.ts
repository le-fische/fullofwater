/**
 * Full-Track 3D Mesh, Terrain & Collider Audit Tool
 *
 * Usage:
 *   npx tsx scripts/audit-track-3d.ts --circuit spa_francorchamps
 */

import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { CircuitTerrain } from '../src/host/render/terrain';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { TracksideAssetsManager } from '../src/host/render/trackside-assets';
import { CircuitArchitecture } from '../src/host/render/circuit-architecture';

function assert(cond: boolean, message: string): void {
  if (!cond) {
    console.error(`❌ AUDIT FAIL: ${message}`);
    process.exitCode = 1;
  } else {
    console.log(`  ✅ ${message}`);
  }
}

async function main(): Promise<void> {
  const circuitArgIdx = process.argv.indexOf('--circuit');
  const circuitId =
    circuitArgIdx >= 0 && process.argv[circuitArgIdx + 1]
      ? process.argv[circuitArgIdx + 1]
      : 'spa_francorchamps';

  console.log(`\n==========================================================`);
  console.log(`🔎 3D TRACK, PIT LANE, TERRAIN & COLLIDER AUDIT: ${circuitId.toUpperCase()}`);
  console.log(`==========================================================\n`);

  await RAPIER.init();
  const assets = await loadCircuitRuntimeAssets(circuitId);
  const features = assets.features;
  const spline = new CircuitCenterline(circuitId, assets.rawData, assets.config);
  const scene = new THREE.Scene();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

  const terrain = new CircuitTerrain(scene, {
    circuitId,
    dem: assets.dem,
    trackPointSets: [assets.rawData.points],
    config: assets.config,
    features,
  });

  const nS = spline.samples.length;
  const chunkRes = TrackMeshGenerator.generateChunkRawBuffers(spline.samples, 0, nS - 1, 5, {
    circuitId,
    config: assets.config,
    features,
  });
  world.createCollider(
    RAPIER.ColliderDesc.trimesh(
      chunkRes.collisionVertices ?? chunkRes.visualPositions,
      chunkRes.collisionIndices
    )
  );

  const trackGeo = new THREE.BufferGeometry();
  trackGeo.setAttribute('position', new THREE.BufferAttribute(chunkRes.visualPositions, 3));
  trackGeo.setIndex(new THREE.BufferAttribute(chunkRes.visualIndices, 1));
  const trackMesh = new THREE.Mesh(trackGeo, new THREE.MeshBasicMaterial({ name: 'Main_Track_Mesh' }));
  trackMesh.name = 'Main_Track_Mesh';
  scene.add(trackMesh);

  const trackside = new TracksideAssetsManager(scene, world, spline.samples, circuitId, {
    skipGenericBridges: Boolean(features?.bridges.length),
    features,
    assignedPeerId: 'solo',
  });

  const arch = features
    ? new CircuitArchitecture(spline.samples, {
        dem: assets.dem,
        features,
        trackside,
        sampleGroundY: (x, z, fb) => terrain.sampleSculptedHeight(x, z, fb),
      })
    : null;
  if (arch) scene.add(arch.group);

  world.step();
  scene.updateMatrixWorld(true);

  const up = new THREE.Vector3(0, 1, 0);
  const rw = features?.pitLane?.roadwayPoints ?? [];

  // ------------------------------------------------------------------
  // 1. Track-wide DEM terrain spill check across all centerline samples
  // ------------------------------------------------------------------
  const terrainSpills: string[] = [];
  for (let i = 0; i < nS; i++) {
    const s = spline.samples[i];
    const hw = s.trackWidth * 0.5;
    const lb = features?.leftBarrierM[i] ?? 5; // driver right
    const rb = features?.rightBarrierM[i] ?? 5; // driver left
    const checks: Array<[string, number]> = [
      ['center', 0],
      ['L_edge', hw],
      ['R_edge', -hw],
      ['L_runoff', hw + rb * 0.5],
      ['R_runoff', -(hw + lb * 0.5)],
      ['L_barrier', hw + rb - 0.5],
      ['R_barrier', -(hw + lb - 0.5)],
    ];
    for (const [lbl, latLeft] of checks) {
      const wx = s.position.x + s.binormal.x * latLeft;
      const wz = s.position.z + s.binormal.z * latLeft;
      const ty = terrain.sampleSculptedHeight(wx, wz, -999);
      const diff = ty - s.position.y;
      if (diff > -0.05) {
        terrainSpills.push(`s=${Math.round(s.distance)}m ${lbl} (+${diff.toFixed(2)}m)`);
      }
    }
  }
  for (let i = 0; i < rw.length; i++) {
    const wp = rw[i];
    const ty = terrain.sampleSculptedHeight(wp.x, wp.z, -999);
    if (ty - wp.y > -0.05) {
      terrainSpills.push(`pit[${i}] s=${Math.round(wp.trackDistM)}m (+${(ty - wp.y).toFixed(2)}m)`);
    }
  }
  if (terrainSpills.length > 0) {
    console.log('Terrain spills sample:', terrainSpills.slice(0, 15));
  }
  assert(
    terrainSpills.length === 0,
    `Zero DEM terrain spills across all ${nS} track samples & ${rw.length} pit stations (got ${terrainSpills.length})`
  );

  // ------------------------------------------------------------------
  // 2. Surveyed Pit Lane 3D Physics, Visual Overlap & Turn-1 Continuity
  // ------------------------------------------------------------------
  if (rw.length >= 2) {
    const rapierErrs: string[] = [];
    const visualAbove: string[] = [];
    const overlapZFight: string[] = [];
    const trackIntrudeErrs: string[] = [];
    const rc = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);

    for (let i = 0; i < rw.length; i++) {
      const wp = rw[i];
      const prev = rw[Math.max(0, i - 1)];
      const next = rw[Math.min(rw.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const rx = -dz / len;
      const rz = dx / len;

      for (const [side, frac] of [
        ['L', -0.4],
        ['C', 0],
        ['R', 0.4],
      ] as const) {
        const px = wp.x + rx * (wp.widthM * frac);
        const pz = wp.z + rz * (wp.widthM * frac);
        const hit = world.castRay(
          new RAPIER.Ray({ x: px, y: wp.y + 6.0, z: pz }, { x: 0, y: -1, z: 0 }),
          30.0,
          true
        );
        if (!hit) {
          // Filter zero-width IEEE-754 shared-diagonal misses: require valid floor on BOTH sides ±2cm
          const hitNeg = world.castRay(
            new RAPIER.Ray({ x: px - rx * 0.02, y: wp.y + 6.0, z: pz - rz * 0.02 }, { x: 0, y: -1, z: 0 }),
            30.0,
            true
          );
          const hitPos = world.castRay(
            new RAPIER.Ray({ x: px + rx * 0.02, y: wp.y + 6.0, z: pz + rz * 0.02 }, { x: 0, y: -1, z: 0 }),
            30.0,
            true
          );
          const bothValid =
            hitNeg !== null &&
            hitPos !== null &&
            Math.abs(wp.y + 6.0 - hitNeg.timeOfImpact - wp.y) <= 0.12 &&
            Math.abs(wp.y + 6.0 - hitPos.timeOfImpact - wp.y) <= 0.12;
          if (!bothValid) {
            rapierErrs.push(`rw[${i}] s=${wp.trackDistM}m ${side}: NO FLOOR`);
          }
        } else {
          const hitY = wp.y + 6.0 - hit.timeOfImpact;
          const err = hitY - wp.y;
          if (Math.abs(err) > 0.12) {
            rapierErrs.push(
              `rw[${i}] s=${wp.trackDistM}m ${side}: err=${err >= 0 ? '+' : ''}${err.toFixed(2)}m`
            );
          }
        }
      }

      // Visual check at centerline
      rc.set(new THREE.Vector3(wp.x, wp.y + 12.0, wp.z), down);
      const hits = rc.intersectObjects(scene.children, true);
      const above = hits.filter((h) => h.point.y > wp.y + 0.08 && h.point.y < wp.y + 8.0);
      if (above.length > 0) {
        visualAbove.push(
          `rw[${i}] s=${wp.trackDistM}m ABOVE +${(above[0].point.y - wp.y).toFixed(2)}m (${above[0].object.name})`
        );
      }
      const sameAsphalt = hits.filter(
        (h) =>
          Math.abs(h.point.y - wp.y) <= 0.12 &&
          ((h.object as THREE.Mesh).material as THREE.Material | undefined)?.name === 'Pit_Bypass_Asphalt'
      );
      // Filter false-positive ray hits landing directly on the shared diagonal edge of two adjacent triangles
      const distinctAsphalt = sameAsphalt.filter((h, idx) => {
        if (idx === 0) return true;
        const prev = sameAsphalt[idx - 1];
        if (
          prev.object === h.object &&
          typeof prev.faceIndex === 'number' &&
          typeof h.faceIndex === 'number' &&
          Math.abs(prev.faceIndex - h.faceIndex) === 1 &&
          Math.abs(prev.point.y - h.point.y) < 1e-4
        ) {
          return false;
        }
        return true;
      });
      if (distinctAsphalt.length >= 2) {
        overlapZFight.push(`rw[${i}] s=${wp.trackDistM}m double asphalt x${distinctAsphalt.length}`);
      }

      // Check Main_Track_Mesh overlap at separated stations (gap > 0.5m outside track half-width)
      const sIdx = Math.round(wp.trackDistM / 5) % nS;
      const sp = spline.samples[sIdx];
      const dr = new THREE.Vector3().crossVectors(sp.tangent, up).normalize();
      const latDr = (wp.x - sp.position.x) * dr.x + (wp.z - sp.position.z) * dr.z;
      const trkHalfW = sp.trackWidth * 0.5;
      if (Math.abs(latDr) > trkHalfW + wp.widthM * 0.5 + 0.5) {
        const mHits = rc.intersectObject(trackMesh, false);
        if (mHits.length > 0 && mHits[0].point.y > wp.y - 0.12) {
          trackIntrudeErrs.push(
            `rw[${i}] s=${wp.trackDistM}m Main_Track_Mesh at ${(mHits[0].point.y - wp.y).toFixed(2)}m`
          );
        }
      }
    }

    if (rapierErrs.length) console.log('Rapier pit errors sample:', rapierErrs.slice(0, 15));
    if (visualAbove.length) console.log('Visual above pit errors:', visualAbove.slice(0, 15));
    if (overlapZFight.length) console.log('Double asphalt overlaps:', overlapZFight.slice(0, 15));
    if (trackIntrudeErrs.length) console.log('Main_Track_Mesh pit overlaps:', trackIntrudeErrs.slice(0, 15));

    assert(
      rapierErrs.length === 0,
      `Zero pit-lane Rapier drops/obstructions across all ${rw.length} stations (got ${rapierErrs.length})`
    );
    assert(
      visualAbove.length === 0,
      `Zero meshes protruding above pit-lane floor across all ${rw.length} stations (got ${visualAbove.length})`
    );
    assert(
      overlapZFight.length === 0,
      `Zero double-layered Pit_Bypass_Asphalt Z-fighting overlaps (got ${overlapZFight.length})`
    );
    assert(
      trackIntrudeErrs.length === 0,
      `Zero Main_Track_Mesh intrusions into separated pit roadway (got ${trackIntrudeErrs.length})`
    );
  }

  // ------------------------------------------------------------------
  // 3. Open Garage Drive-Out, Gap to Pit Roadway & Zero In-Pit Overhangs
  // ------------------------------------------------------------------
  const blockedBays: string[] = [];
  const overhangBays: string[] = [];
  const tightBays: string[] = [];
  const rcDown = new THREE.Raycaster();
  const downVec = new THREE.Vector3(0, -1, 0);

  for (const bay of trackside.garageBays) {
    let minPitD = Infinity;
    let nearWp = rw[0];
    for (const wp of rw) {
      const d = Math.hypot(bay.bayCenterPos.x - wp.x, bay.bayCenterPos.z - wp.z);
      if (d < minPitD) {
        minPitD = d;
        nearWp = wp;
      }
    }
    const frontGap = minPitD - 7.5 * 0.5 - (nearWp ? nearWp.widthM * 0.5 : 5.2);
    if (frontGap < 1.2) {
      tightBays.push(`Bay ${bay.bayNumber} gap=${frontGap.toFixed(2)}m`);
    }

    if (bay.isOpen) {
      const toStop = new THREE.Vector3().subVectors(bay.pitStopPos, bay.spawnPos);
      const dist = Math.hypot(toStop.x, toStop.z);
      const dir = { x: toStop.x / dist, y: 0, z: toStop.z / dist };
      const hit = world.castRay(
        new RAPIER.Ray({ x: bay.spawnPos.x, y: bay.spawnPos.y + 0.35, z: bay.spawnPos.z }, dir),
        dist + 2.0,
        true
      );
      if (hit) {
        blockedBays.push(`Open Bay ${bay.bayNumber} hit at ${hit.timeOfImpact.toFixed(2)}m`);
      }
    }

    // Verify ZERO overhang/post planted at pitStopPos (all hits must be on ground deck <= +0.10m)
    rcDown.set(new THREE.Vector3(bay.pitStopPos.x, bay.pitStopPos.y + 8.0, bay.pitStopPos.z), downVec);
    const stopHits = rcDown.intersectObjects(scene.children, true);
    const highHits = stopHits.filter((h) => h.point.y > bay.pitStopPos.y + 0.10);
    if (highHits.length > 0) {
      overhangBays.push(
        `Bay ${bay.bayNumber} pitStop hit +${(highHits[0].point.y - bay.pitStopPos.y).toFixed(2)}m (${highHits[0].object.name})`
      );
    }
  }
  assert(
    tightBays.length === 0,
    `All ${trackside.garageBays.length} pit garages clear pit outer edge by >= 1.2m (got ${tightBays.length} tight)`
  );
  assert(
    blockedBays.length === 0,
    `All open garage drive-out paths completely unobstructed (got ${blockedBays.length} blocked)`
  );
  assert(
    overhangBays.length === 0,
    `Zero posts or canopy overhangs planted over pit stalls (got ${overhangBays.length})`
  );

  // ------------------------------------------------------------------
  // 4. Barrier Continuity, Pit Outer Wall Junctions, Orthogonal Alignment & Real Garage Cavities
  // ------------------------------------------------------------------
  let maxBarStepL = 0;
  let maxBarStepR = 0;
  if (features?.leftBarrierM && features?.rightBarrierM) {
    const totalLen = spline.totalLengthM;
    const isInPitBypass = (distM: number) =>
      Boolean(
        features.pitLane?.barrierBypassRanges?.some((r) => {
          const d = ((distM % totalLen) + totalLen) % totalLen;
          const s = ((r.startM % totalLen) + totalLen) % totalLen;
          const e = ((r.endM % totalLen) + totalLen) % totalLen;
          return s <= e ? d >= s && d <= e : d >= s || d <= e;
        })
      );
    for (let i = 0; i < nS; i++) {
      const ni = (i + 1) % nS;
      const d0 = spline.samples[i].distance;
      const d1 = spline.samples[ni].distance;
      if (!isInPitBypass(d0) && !isInPitBypass(d1)) {
        const dl = Math.abs(features.leftBarrierM[ni] - features.leftBarrierM[i]);
        if (dl > maxBarStepL) maxBarStepL = dl;
      }
      const dr = Math.abs(features.rightBarrierM[ni] - features.rightBarrierM[i]);
      if (dr > maxBarStepR) maxBarStepR = dr;
    }
  }
  assert(
    maxBarStepL <= 1.35 && maxBarStepR <= 1.35,
    `Full-lap barrier curves continuous without abrupt elbows (max ΔL=${maxBarStepL.toFixed(2)}m, ΔR=${maxBarStepR.toFixed(2)}m <= 1.35m)`
  );

  if (trackside.pitOuterWallJunctions) {
    assert(
      trackside.pitOuterWallJunctions.entryGapM <= 0.65 &&
        trackside.pitOuterWallJunctions.exitGapM <= 0.65,
      `Pit_Outer_Wall joins main-track Armco cleanly (entryGap=${trackside.pitOuterWallJunctions.entryGapM.toFixed(2)}m, exitGap=${trackside.pitOuterWallJunctions.exitGapM.toFixed(2)}m <= 0.65m)`
    );
  }

  const oa = trackside.orientationAudit;
  assert(
    oa.negativeDetCount === 0 &&
      oa.garageBaysChecked === trackside.garageBays.length &&
      oa.garageMinDot >= 0.995 &&
      (oa.pitWallStandsChecked === 0 || oa.pitWallMinDot >= 0.995),
    `Right-handed orthogonal alignment across ${oa.garageBaysChecked} garages & ${oa.pitWallStandsChecked} pitwall stands (negDet=${oa.negativeDetCount}, garageMinDot=${oa.garageMinDot.toFixed(4)}, pitWallMinDot=${oa.pitWallMinDot.toFixed(4)})`
  );

  let flatBlockGarages = 0;
  trackside.group.traverse((obj) => {
    if (obj.name.startsWith('Modular_PitBuilding_Bay_')) flatBlockGarages++;
  });
  assert(flatBlockGarages === 0, `Zero flat solid-block pit garages exist (got ${flatBlockGarages})`);

  const shallowCavities: string[] = [];
  const rcInward = new THREE.Raycaster();
  for (const bay of trackside.garageBays) {
    if (!bay.frontFacePos || !bay.inwardDir) {
      shallowCavities.push(`Bay ${bay.bayNumber}: missing cavity basis`);
      continue;
    }
    const origin = bay.frontFacePos
      .clone()
      .addScaledVector(bay.inwardDir, -0.25)
      .add(new THREE.Vector3(0, 1.5, 0));
    rcInward.set(origin, bay.inwardDir.clone().normalize());
    rcInward.far = 15.0;
    const hits = rcInward.intersectObjects(scene.children, true);
    const depthM = hits.length > 0 ? hits[0].distance - 0.25 : 0;
    const requiredMinDepth = bay.isOpen ? 6.5 : 1.5;
    if (hits.length === 0 || depthM < requiredMinDepth) {
      shallowCavities.push(
        `Bay ${bay.bayNumber} (${bay.isOpen ? 'open' : 'recessed'}): depth=${depthM.toFixed(2)}m < ${requiredMinDepth}m`
      );
    }
  }
  if (shallowCavities.length > 0) console.log('Shallow garage cavities:', shallowCavities.slice(0, 10));
  assert(
    shallowCavities.length === 0,
    `All ${trackside.garageBays.length} pit garages have real 3D cavities (open >= 6.5m, recessed >= 1.5m)`
  );

  // ------------------------------------------------------------------
  // 5. Barrier Zone Offsets Outside Runoff (Zero Mid-Runoff Barriers)
  // ------------------------------------------------------------------
  const badBarriers: string[] = [];
  if (features?.barrierZones) {
    trackside.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mat = obj.material as THREE.Material | undefined;
        if (
          mat?.name === 'Modular_TyreWall_Red' ||
          mat?.name === 'Modular_TyreWall_Belt' ||
          mat?.name === 'Modular_CatchFence_WireMesh'
        ) {
          const posAttr = obj.geometry.getAttribute('position');
          if (posAttr) {
            for (let v = 0; v < posAttr.count; v += 25) {
              const vx = posAttr.getX(v);
              const vz = posAttr.getZ(v);
              let minTrkD = Infinity;
              let nearHalfW = 7.0;
              for (let s = 0; s < nS; s += 2) {
                const d = Math.hypot(vx - spline.samples[s].position.x, vz - spline.samples[s].position.z);
                if (d < minTrkD) {
                  minTrkD = d;
                  nearHalfW = spline.samples[s].trackWidth * 0.5;
                }
              }
              if (minTrkD < nearHalfW + 1.0) {
                badBarriers.push(`${mat.name} at dist=${minTrkD.toFixed(1)}m < halfW+1`);
                break;
              }
            }
          }
        }
      }
    });
  }
  assert(
    badBarriers.length === 0,
    `Zero modular barriers encroaching inside track/kerb envelope (got ${badBarriers.length})`
  );

  // ------------------------------------------------------------------
  // 5b. Full Pit-Lane Left/Right Barrier Coverage & Kemmel Clearance Audit
  // ------------------------------------------------------------------
  if (rw.length >= 3) {
    const leftPitGaps: string[] = [];
    const rightPitGaps: string[] = [];
    let maxInnerWallDistM = 0;
    let lastInnerWallClearanceM = Infinity;
    const isRightPit = (features?.pitLane?.side ?? 'right') === 'right';

    for (let i = 1; i < rw.length - 1; i++) {
      const p = rw[i];
      const prev = rw[i - 1];
      const next = rw[i + 1];
      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const tl = Math.hypot(tx, tz) || 1;
      const lx = (tz / tl) * (isRightPit ? 1 : -1);
      const lz = (-tx / tl) * (isRightPit ? 1 : -1);
      const rx = -lx;
      const rz = -lz;
      const halfW = p.widthM * 0.5;

      if (p.hasInnerWall) {
        const hitL = world.castRay(new RAPIER.Ray({ x: p.x, y: p.y + 0.65, z: p.z }, { x: lx, y: 0, z: lz }), halfW + 2.5, true);
        if (!hitL) leftPitGaps.push(`i=${i}@${p.trackDistM.toFixed(0)}m`);
        if (circuitId === 'spa_francorchamps' && p.trackDistM < 3000 && p.trackDistM >= maxInnerWallDistM) {
          maxInnerWallDistM = p.trackDistM;
          const stepM = spline.totalLengthM / nS;
          const spIdx = Math.floor(p.trackDistM / stepM) % nS;
          const sp0 = spline.samples[spIdx];
          const sp1 = spline.samples[(spIdx + 1) % nS];
          const stx = sp1.position.x - sp0.position.x;
          const stz = sp1.position.z - sp0.position.z;
          const stl = Math.hypot(stx, stz) || 1;
          const sdrx = -stz / stl;
          const sdrz = stx / stl;
          const pitCenterLat = (p.x - sp0.position.x) * sdrx + (p.z - sp0.position.z) * sdrz;
          const pitInnerGap = pitCenterLat - halfW - sp0.trackWidth * 0.5;
          lastInnerWallClearanceM = pitInnerGap - 0.80;
        }
      }
      if (p.hasOuterWall) {
        const reach = Math.max(halfW + 10.0, halfW + (p.outerApronOffsetM ?? 0) + 3.0);
        const hitR = world.castRay(new RAPIER.Ray({ x: p.x, y: p.y + 0.65, z: p.z }, { x: rx, y: 0, z: rz }), reach, true);
        if (!hitR) rightPitGaps.push(`i=${i}@${p.trackDistM.toFixed(0)}m`);
      }
    }

    assert(
      leftPitGaps.length === 0 && rightPitGaps.length === 0,
      `Pit lane walls continuous along all configured nodes (leftGaps=${leftPitGaps.length}, rightGaps=${rightPitGaps.length})`
    );
    if (circuitId === 'spa_francorchamps') {
      assert(
        maxInnerWallDistM >= 1040 && maxInnerWallDistM <= 1070 && lastInnerWallClearanceM >= 0.40,
        `Spa pit-exit dividing wall ends at base of Eau Rouge (${maxInnerWallDistM.toFixed(0)}m in [1040..1070]m) with >= 0.40m track clearance (${lastInnerWallClearanceM.toFixed(2)}m)`
      );
      const eauRougeRightWalls: string[] = [];
      for (const dCheck of [1080, 1120, 1160, 1200, 1240, 1280, 1340, 1400]) {
        const spIdx = Math.round((dCheck / spline.totalLengthM) * nS) % nS;
        const sp = spline.samples[spIdx];
        const dr = new THREE.Vector3().crossVectors(sp.tangent, up).normalize();
        const origin = {
          x: sp.position.x + dr.x * (sp.trackWidth * 0.5 + 0.2),
          y: sp.position.y + 0.65,
          z: sp.position.z + dr.z * (sp.trackWidth * 0.5 + 0.2),
        };
        const hit = world.castRay(new RAPIER.Ray(origin, { x: dr.x, y: 0, z: dr.z }), 6.0, true);
        if (hit) {
          eauRougeRightWalls.push(`d=${dCheck}m hit at +${hit.timeOfImpact.toFixed(2)}m`);
        }
      }
      if (eauRougeRightWalls.length > 0) console.log('Eau Rouge/Raidillon right-side wall hits:', eauRougeRightWalls);
      assert(
        eauRougeRightWalls.length === 0,
        `Zero barriers along right side of Eau Rouge & Raidillon 1080..1400m within 6.0m (got ${eauRougeRightWalls.length})`
      );
    }

    // Verify ZERO bridge pillars stand inside the pit lane roadway
    const badBridgePillars: string[] = [];
    if (arch?.group) {
      arch.group.updateMatrixWorld(true);
      arch.group.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const box = new THREE.Box3().setFromObject(obj);
        if (box.min.y > 420 && box.max.y - box.min.y < 3.0) return;
        const sz = new THREE.Vector3();
        box.getSize(sz);
        // Tall slender vertical pillar or abutment crossing ground level
        if (sz.y < 6.0 || sz.x > 6.0 && sz.z > 6.0) return;
        const ctr = new THREE.Vector3();
        box.getCenter(ctr);
        for (const p of rw) {
          if (Math.hypot(ctr.x - p.x, ctr.z - p.z) < p.widthM * 0.5 + 1.0 && box.min.y <= p.y + 3.0 && box.max.y >= p.y) {
            badBridgePillars.push(`pillar@(${ctr.x.toFixed(1)},${ctr.z.toFixed(1)}) inside pit@${p.trackDistM.toFixed(0)}m`);
            break;
          }
        }
      });
    }
    assert(
      badBridgePillars.length === 0,
      `Zero bridge pillars/abutments inside pit lane (got ${badBridgePillars.length})`
    );
  }

  // ------------------------------------------------------------------
  // 6. Draw Call Budget + Clean Dispose
  // ------------------------------------------------------------------
  let drawCalls = 0;
  trackside.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) drawCalls++;
  });
  assert(drawCalls <= 60, `Trackside draw calls compact (${drawCalls} <= 60)`);

  arch?.dispose();
  trackside.dispose();
  terrain.dispose();
  world.free();

  if (process.exitCode && process.exitCode !== 0) {
    console.error(`\n❌ 3D Audit failed on ${circuitId}`);
    process.exit(process.exitCode);
  }
  console.log(`\n🎉 ALL 3D MESH, TERRAIN & COLLIDER AUDITS PASSED FOR ${circuitId.toUpperCase()}!`);
}

main().catch((err) => {
  console.error('Fatal error during 3D track audit:', err);
  process.exit(1);
});
