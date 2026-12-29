import RAPIER from '@dimforge/rapier3d-compat';
import {
  resolvePeerVehicleContacts,
  type MutableChassisBody,
  type PeerPhysicsSnapshot,
} from '../src/host/physics/multiplayer-physics';
import { CompetitionField } from '../src/host/gameplay/competition-field';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { buildGrid } from '../src/host/gameplay/ai-grid';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { VehicleRegistry } from '../src/common/vehicle-registry';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  console.log(`  ✅ ${msg}`);
}

function makeMockBody(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  yawRad = 0
): MutableChassisBody & { state: any; translations: number } {
  const state = {
    pos: { x, y, z },
    rot: { x: 0, y: Math.sin(yawRad * 0.5), z: 0, w: Math.cos(yawRad * 0.5) },
    vel: { x: vx, y: vy, z: vz },
    ang: { x: 0, y: 0, z: 0 },
  };
  let translations = 0;
  return {
    state,
    get translations() {
      return translations;
    },
    translation: () => ({ ...state.pos }),
    rotation: () => ({ ...state.rot }),
    linvel: () => ({ ...state.vel }),
    angvel: () => ({ ...state.ang }),
    setTranslation(t) {
      translations++;
      state.pos = { ...t };
    },
    setLinvel(v) {
      state.vel = { ...v };
    },
    setAngvel(w) {
      state.ang = { ...w };
    },
  };
}

async function run(): Promise<void> {
  console.log('\n==========================================================');
  console.log('💥 COLLISION PHYSICS & ANTI-NOCLIP STRESS TESTS');
  console.log('==========================================================\n');

  const dt = 1 / 240;

  // Scenario 1: Side-by-side rub (mass-asymmetric F1 768 kg vs GT3 1242 kg) across 16 substeps
  {
    const f1 = makeMockBody(0, 0.5, 0, 1.8, 0, 50);
    let impactCalls = 0;
    let totalPeerLatKick = 0;
    const gt3: PeerPhysicsSnapshot = {
      peerId: 'ai_gt3',
      pos: [1.65, 0.5, 0],
      quat: [0, 0, 0, 1],
      vel: [-0.8, 0, 50],
      speedKmh: 180,
      massKg: 1242,
      halfWidthM: 0.96,
      halfLengthM: 2.25,
      onImpact: (k) => {
        impactCalls++;
        totalPeerLatKick += k.x;
      },
    };
    const f1Spec = { massKg: 768, halfWidthM: 0.98, halfLengthM: 2.65 };

    for (let s = 0; s < 16; s++) {
      f1.state.pos.x += f1.state.vel.x * dt;
      f1.state.pos.z += f1.state.vel.z * dt;
      gt3.pos[0] += gt3.vel[0] * dt;
      gt3.pos[2] += gt3.vel[2] * dt;
      resolvePeerVehicleContacts(f1, [gt3], dt, f1Spec);
    }

    const f1DeltaVx = Math.abs(f1.state.vel.x - 1.8);
    const gt3DeltaVx = Math.abs(gt3.vel[0] - -0.8);
    assert(f1.translations === 0, 'Scenario 1: Zero teleporting setTranslation() on light side-by-side rub');
    assert(
      f1DeltaVx > gt3DeltaVx * 1.25,
      `Scenario 1: Mass-weighted exchange (F1 dVx=${f1DeltaVx.toFixed(2)} > GT3 dVx=${gt3DeltaVx.toFixed(2)})`
    );
    assert(
      Math.abs(f1.state.ang.y) <= 0.35,
      `Scenario 1: Bounded rub yaw rate (yaw=${f1.state.ang.y.toFixed(3)} rad/s <= 0.35)`
    );
    assert(
      impactCalls <= 3 && Math.abs(totalPeerLatKick) < 3.5,
      `Scenario 1: Zero 16x substep stacking (calls=${impactCalls}, totalKick=${totalPeerLatKick.toFixed(2)} m/s)`
    );
  }

  // Scenario 2: Rear-end bump (+30 km/h closing) -> clean impulse & fault attribution
  {
    const chaser = makeMockBody(0, 0.5, 0, 0, 0, 58);
    let lastFault = '';
    const lead: PeerPhysicsSnapshot = {
      peerId: 'ai_lead',
      pos: [0, 0.5, 4.1],
      quat: [0, 0, 0, 1],
      vel: [0, 0, 49.6],
      speedKmh: 178.6,
      massKg: 1200,
      halfWidthM: 0.94,
      halfLengthM: 2.22,
      onImpact: (k) => {
        lastFault = k.fault;
      },
    };
    const res = resolvePeerVehicleContacts(chaser, [lead], dt, { massKg: 1200 });
    assert(res.collided, 'Scenario 2: Rear-end bump detected');
    assert(lastFault === 'local', `Scenario 2: Fault correctly attributed to chaser (got ${lastFault})`);
    assert(
      chaser.state.vel.z < 58 && lead.vel[2] > 49.6,
      `Scenario 2: Realistic momentum transfer (chaser=${chaser.state.vel.z.toFixed(2)}, lead=${lead.vel[2].toFixed(2)})`
    );
  }

  // Scenario 3: Barrier-blocked push check prevents teleporting player into walls
  {
    const trapped = makeMockBody(0, 0.5, 0, 0, 0, 30);
    const peer: PeerPhysicsSnapshot = {
      peerId: 'ai_side',
      pos: [1.1, 0.5, 0],
      quat: [0, 0, 0, 1],
      vel: [-4.0, 0, 30],
      speedKmh: 108,
      massKg: 1250,
    };
    resolvePeerVehicleContacts(trapped, [peer], dt, {
      massKg: 1200,
      canPushXZ: () => false,
    });
    assert(trapped.translations === 0, 'Scenario 3: canPushXZ=false blocks positional push into barrier/deck');
  }

  // Scenario 4: Edge-of-track AI collision stays strictly inside track bounds (no wall-slam)
  {
    const data = await loadCircuitRuntimeAssets('spa_francorchamps');
    const centerline = new CircuitCenterline('spa_francorchamps', data.rawData, data.config);
    const porsche = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
    const track = new AiTrack(centerline, porsche);
    const grid = buildGrid('wec', porsche.id, 42);
    const field = new CompetitionField();
    field.start(track, 2, grid);

    // Move AI car 0 near right edge and slam with massive lateral kick repeatedly over 120 frames
    const victim = field.cars[0];
    victim.travel = 200;
    victim.speedKmh = 180;
    victim.shift = 4.2;
    victim.lateralKick = 3.5;
    let maxOffset = 0;
    for (let f = 0; f < 120; f++) {
      field.update(victim.distanceM - 200, 180, 1 / 60, 0, 0);
      const road = field.roadAt(victim.distanceM);
      const bound = (road?.width ?? 12) * 0.5 - 1.35;
      maxOffset = Math.max(maxOffset, Math.abs(victim.offset) - bound);
    }
    assert(
      maxOffset <= 0.25 && Math.abs(victim.lateralKick) < 0.1,
      `Scenario 4: AI stayed inside track bound & recovered (overshoot=${maxOffset.toFixed(3)}m, kick=${victim.lateralKick.toFixed(3)})`
    );
  }

  // Scenario 5: Rapier full-world angled barrier crash at 200 km/h + anti-submarine floor guard
  {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    // Road deck plane (thin box at y = 0)
    const floor = world.createCollider(
      RAPIER.ColliderDesc.cuboid(100, 0.2, 200).setTranslation(0, -0.2, 0).setFriction(1.0)
    );
    void floor;
    // Angled barrier wall (friction = 0.15, restitution = 0.05) at x = 6m
    const wall = world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.5, 1.5, 100)
        .setTranslation(6.0, 1.0, 0)
        .setFriction(0.15)
        .setRestitution(0.05)
    );
    void wall;
    const carBody = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(4.0, 0.55, -20)
        .setLinvel(14.0, 0, 53.7) // 200 km/h angled 14.6 deg into right wall
        .setCcdEnabled(true)
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.88, 0.22, 2.15).setFriction(0.1).setRestitution(0.0),
      carBody
    );

    const floorRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    let minCarY = Infinity;
    let maxCarVy = -Infinity;
    for (let s = 0; s < 240; s++) {
      world.step();
      const p = carBody.translation();
      const v = carBody.linvel();
      floorRay.origin = { x: p.x, y: p.y + 1.4, z: p.z };
      const hit = world.castRay(floorRay, 5.0, true, undefined, undefined, undefined, carBody);
      if (hit !== null) {
        const floorY = p.y + 1.4 - hit.timeOfImpact;
        if (p.y < floorY + 0.16 && p.y > floorY - 3.5) {
          carBody.setTranslation({ x: p.x, y: floorY + 0.22, z: p.z }, true);
          if (v.y < 0) carBody.setLinvel({ x: v.x, y: 0, z: v.z }, true);
        }
      }
      const pAfter = carBody.translation();
      const vAfter = carBody.linvel();
      minCarY = Math.min(minCarY, pAfter.y);
      maxCarVy = Math.max(maxCarVy, vAfter.y);
    }
    const endVel = carBody.linvel();
    assert(
      minCarY >= 0.15 && maxCarVy < 2.0 && endVel.z > 25.0,
      `Scenario 5: Smooth glancing wall slide at 200 km/h (minY=${minCarY.toFixed(2)}m, maxVy=${maxCarVy.toFixed(2)}, endVz=${endVel.z.toFixed(1)}m/s)`
    );
  }

  console.log('\n==========================================================');
  console.log('✅ ALL 5 COLLISION & ANTI-NOCLIP STRESS TESTS PASSED');
  console.log('==========================================================\n');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
