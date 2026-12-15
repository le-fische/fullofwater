/**
 * Automated Validation Test: Stage 2 Modular Trackside Assets, Pit Limiter & PitLaneManager
 */

import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { PitLaneManager, type PitPenaltyEvent, type PitStopPlan } from '../src/host/gameplay/pit-manager';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { TracksideAssetsManager } from '../src/host/render/trackside-assets';
import { CircuitArchitecture } from '../src/host/render/circuit-architecture';

function assert(cond: boolean, message: string): void {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
  console.log(`  ✅ ${message}`);
}

async function runTests(): Promise<void> {
  console.log('\n==========================================================');
  console.log('🏁 VALIDATION: STAGE 2 MODULAR ASSETS & PIT LIMITER');
  console.log('==========================================================\n');

  await RAPIER.init();
  const carProfile = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');

  // ------------------------------------------------------------------
  // Test 1: No Magic Pit Braking at High Speed (200 km/h -> 1.0s coast)
  // ------------------------------------------------------------------
  {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(1000, 0.5, 1000).setTranslation(0, -0.5, 0).setFriction(1.0)
    );
    const vehicle = new RaycastVehicle(world, RAPIER, carProfile, { x: 0, y: 0.45, z: 0 }, 0);
    vehicle.setRollingVelocity(new THREE.Vector3(0, 0, 55.6), 4, 6200);
    vehicle.setPitLimiter(true, 60);

    const dt = 1 / 240;
    for (let i = 0; i < 240; i++) {
      vehicle.step(dt, 0.0, 1.0, 0.0, false, 'keyboard');
      world.step();
    }
    const endKmh = vehicle.getTelemetry().speedKmh;
    assert(
      endKmh > 145.0,
      `Pit limiter has ZERO magic braking from 200 km/h after 1.0s (${endKmh.toFixed(1)} km/h > 145 km/h)`
    );
    world.free();
  }

  // ------------------------------------------------------------------
  // Test 2: Throttle-Cut Governor Steady State (0 -> 60 km/h @ 5.0s)
  // ------------------------------------------------------------------
  {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(1000, 0.5, 1000).setTranslation(0, -0.5, 0).setFriction(1.0)
    );
    const vehicle = new RaycastVehicle(world, RAPIER, carProfile, { x: 0, y: 0.45, z: 0 }, 0);
    vehicle.setPitLimiter(true, 60);

    const dt = 1 / 240;
    for (let i = 0; i < 240 * 5; i++) {
      vehicle.step(dt, 0.0, 1.0, 0.0, false, 'keyboard');
      world.step();
    }
    const steadyKmh = vehicle.getTelemetry().speedKmh;
    assert(
      steadyKmh >= 54.0 && steadyKmh <= 63.0,
      `Pit limiter throttle-cut holds steady target near 60 km/h (${steadyKmh.toFixed(1)} km/h in [54..63])`
    );
    world.free();
  }

  // ------------------------------------------------------------------
  // Test 3: PitLaneManager Penalties, Limiter Mode & Pitstop Service
  // ------------------------------------------------------------------
  {
    const penalties: PitPenaltyEvent[] = [];
    const services: PitStopPlan[] = [];
    const mgr = new PitLaneManager({
      onPenalty: (p) => penalties.push(p),
      onServiceComplete: (plan) => services.push(plan),
    });

    // Manual vs Auto Limiter
    mgr.setAutoPitLimiter(false);
    const manualInitial = mgr.toggleManualLimiter();
    assert(manualInitial === true, 'PitLaneManager toggles manual pit limiter cleanly');

    mgr.setAutoPitLimiter(true);
    const pitCfg = {
      side: 'right' as const,
      entryStartM: 6780,
      wallStartM: 6828,
      wallEndM: 1335,
      exitEndM: 1630,
      speedLimitStartM: 6970,
      speedLimitEndM: 315,
      wallOffsetM: 9.0,
      laneWidthM: 10.4,
      speedLimitKmh: 60,
      stallCount: 22,
      garageCount: 22,
      firstStallM: 6982,
      stallSpacingM: 12,
      buildPitBuilding: true,
    };

    const pitBoxPos = new THREE.Vector3(10, 0, 10);
    const garageCenter = new THREE.Vector3(25, 0, 10);
    const fakeGarage = {
      bayNumber: 1,
      isOpen: true,
      spawnPos: new THREE.Vector3(25, 0.4, 10),
      spawnYaw: 0,
      bayCenterPos: garageCenter,
      pitStopPos: pitBoxPos,
      forwardDir: new THREE.Vector3(-1, 0, 0),
      pitExitDir: new THREE.Vector3(0, 0, 1),
    };

    const autoState = mgr.update(0.1, {
      carPos: garageCenter,
      speedKmh: 0,
      trackDistM: 6985,
      totalTrackLengthM: 7004,
      inPitLane: true,
      pitConfig: pitCfg,
      assignedGarage: fakeGarage,
      assignedPitBoxPos: pitBoxPos,
      sessionMode: 'qualifying',
    });
    assert(
      autoState.limiterActive === true && autoState.inGarageBay === true,
      'Auto limiter engages automatically inside speed zone & detects garage bay'
    );

    // Mild speeding (+12 km/h => +5s) + Qualifying lap invalidation
    for (let i = 0; i < 4; i++) {
      mgr.update(0.1, {
        carPos: new THREE.Vector3(18, 0, 10),
        speedKmh: 72,
        trackDistM: 6990,
        totalTrackLengthM: 7004,
        inPitLane: true,
        pitConfig: pitCfg,
        assignedGarage: fakeGarage,
        assignedPitBoxPos: pitBoxPos,
        sessionMode: 'qualifying',
      });
    }
    assert(
      penalties.length === 1 &&
        penalties[0].seconds === 5 &&
        penalties[0].isQualifyingInvalidation === true,
      'Mild pit speeding (72 km/h) triggers +5s penalty & invalidates Qualifying lap'
    );

    // Escalate to severe (+35 km/h => +15s total)
    for (let i = 0; i < 4; i++) {
      mgr.update(0.1, {
        carPos: new THREE.Vector3(18, 0, 10),
        speedKmh: 95,
        trackDistM: 50,
        totalTrackLengthM: 7004,
        inPitLane: true,
        pitConfig: pitCfg,
        assignedGarage: fakeGarage,
        assignedPitBoxPos: pitBoxPos,
        sessionMode: 'standard',
      });
    }
    assert(
      mgr.getState().totalPenaltySec === 15,
      `Severe pit speeding escalates total penalty to +15s (got +${mgr.getState().totalPenaltySec}s)`
    );

    // Stationary pit-box service countdown
    mgr.updatePlan({ changeTires: true, compound: 'slick_soft', refuelLiters: 20, repairAndCool: false });
    const expectedSec = mgr.getState().estimatedServiceSec;
    for (let t = 0; t < expectedSec + 0.5; t += 0.25) {
      mgr.update(0.25, {
        carPos: pitBoxPos,
        speedKmh: 0,
        trackDistM: 6995,
        totalTrackLengthM: 7004,
        inPitLane: true,
        pitConfig: pitCfg,
        assignedGarage: fakeGarage,
        assignedPitBoxPos: pitBoxPos,
        sessionMode: 'standard',
      });
    }
    assert(
      services.length === 1 && services[0].compound === 'slick_soft' && services[0].refuelLiters === 20,
      'Stationary pit-box countdown invokes onServiceComplete with chosen compound & refuel load'
    );
  }

  // ------------------------------------------------------------------
  // Test 4: Spa Modular Trackside Assets, Open Garage Drive-Out & Grandstands
  // ------------------------------------------------------------------
  {
    const assets = await loadCircuitRuntimeAssets('spa_francorchamps');
    const features = assets.features!;
    const spline = new CircuitCenterline('spa_francorchamps', assets.rawData, assets.config);
    const scene = new THREE.Scene();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

    const trackside = new TracksideAssetsManager(scene, world, spline.samples, 'spa_francorchamps', {
      skipGenericBridges: true,
      features,
      assignedPeerId: 'driver_spa_test',
    });
    const garage = trackside.assignGarage('driver_spa_test');
    assert(trackside.garageBays.length === 22, `Spa builds 22 modular garages (got ${trackside.garageBays.length})`);
    assert(garage !== null && garage.isOpen === true, `Assigned player bay #${garage?.bayNumber} is physically open`);

    // Raycast outward from player spawnPos along forwardDir to prove NO front shutter collider blocks exit
    const rayOrigin = {
      x: garage!.spawnPos.x,
      y: garage!.spawnPos.y + 0.45,
      z: garage!.spawnPos.z,
    };
    const rayDir = {
      x: garage!.forwardDir.x,
      y: 0,
      z: garage!.forwardDir.z,
    };
    const hit = world.castRay(new RAPIER.Ray(rayOrigin, rayDir), 5.5, true);
    assert(
      hit === null || hit.timeOfImpact > 5.0,
      `Open garage exit path unobstructed for drive-out (raycast toi=${hit ? hit.timeOfImpact.toFixed(2) : 'clear'})`
    );

    // Check modular barrier zones & bridge banners & grandstands
    let modularCatchFenceCount = 0;
    let modularTyreCount = 0;
    let modularPitStandCount = 0;
    let tracksideMeshCount = 0;
    trackside.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
        tracksideMeshCount++;
      }
      if (obj.name.includes('Modular_CatchFence') || obj.name.includes('Static_Merged')) {
        // merged names become Static_Merged_*; check material name instead
      }
      const mat = (obj as THREE.Mesh).material as THREE.Material | undefined;
      if (mat?.name === 'Modular_CatchFence_WireMesh') modularCatchFenceCount++;
      if (mat?.name === 'Modular_TyreWall_Red') modularTyreCount++;
      if (mat?.name === 'Modular_PitWall_StandFrame') modularPitStandCount++;
    });
    assert(
      modularCatchFenceCount > 0 && modularTyreCount > 0 && modularPitStandCount > 0,
      `Modular barrier zones rendered wire catch fence (${modularCatchFenceCount}), tyre walls (${modularTyreCount}), & pitwall stands (${modularPitStandCount})`
    );
    assert(tracksideMeshCount <= 60, `Spa trackside batched within draw-call budget (${tracksideMeshCount} <= 60)`);

    const arch = new CircuitArchitecture(spline.samples, {
      dem: assets.dem,
      features,
      trackside,
    });
    const cantileverStands = features.grandstands.filter((g) => g.style === 'cantilever_modern').length;
    const historicStands = features.grandstands.filter((g) => g.style === 'historic_covered').length;
    let grandstandDetailsBatched = 0;
    let bridgeBanners = 0;
    arch.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mat = obj.material as THREE.Material | undefined;
        if (
          mat?.name === 'Grandstand_Aisles' ||
          mat?.name === 'Grandstand_Balustrade' ||
          mat?.name === 'Grandstand_Trusses'
        ) {
          grandstandDetailsBatched++;
        }
        if (obj.geometry instanceof THREE.PlaneGeometry) {
          bridgeBanners++;
        }
      }
    });
    assert(
      cantileverStands > 0 && historicStands > 0 && grandstandDetailsBatched === 3,
      `Upgraded CircuitArchitecture styled Spa grandstands & batched aisles/balustrades/trusses (cantilever=${cantileverStands}, historic=${historicStands}, batches=${grandstandDetailsBatched})`
    );
    assert(
      bridgeBanners === 0,
      `Empty Spa bridge labels produced zero unwanted bridge banner planes (got ${bridgeBanners})`
    );

    arch.dispose();
    trackside.dispose();
    world.free();
  }

  // ------------------------------------------------------------------
  // Test 5: Modal / Setup Reverse Lock Prevents Brake-Hold Reversing
  // ------------------------------------------------------------------
  {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(1000, 0.5, 1000).setTranslation(0, -0.5, 0).setFriction(1.0)
    );
    const vehicle = new RaycastVehicle(world, RAPIER, carProfile, { x: 0, y: 0.45, z: 0 }, 0);
    vehicle.setReverseLock(true);

    const dt = 1 / 240;
    for (let i = 0; i < 240 * 2; i++) {
      vehicle.step(dt, 0.0, 0.0, 1.0, true, 'keyboard');
      world.step();
    }
    const tel = vehicle.getTelemetry();
    assert(
      tel.gear !== -1 && tel.speedKmh >= -0.05,
      `Reverse lock prevents brake-hold reversing while ESC/Y modal open (gear=${tel.gear}, speed=${tel.speedKmh.toFixed(2)} km/h)`
    );
    world.free();
  }

  console.log('\n🎉 All Stage 2 Modular Trackside & Pit Limiter Tests Passed!');
}

runTests().catch((err) => {
  console.error('Fatal error during Stage 2 validation:', err);
  process.exit(1);
});
