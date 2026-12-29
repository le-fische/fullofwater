import assert from 'node:assert/strict';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { PhysicsWorld } from '../src/host/physics/world';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CompetitionField } from '../src/host/gameplay/competition-field';

interface ClassReference {
  qualiRangeS: [number, number];
  raceRangeS: [number, number];
  label: string;
  parityLimitS?: number;
}

const SPA_REFS: Record<string, ClassReference> = {
  'Formula 1': { label: '1:40.5–1:42.5 Q / 1:44–1:47 R', qualiRangeS: [100.5, 102.5], raceRangeS: [104, 107], parityLimitS: 0.25 },
  Hypercar: { label: '1:59.6–2:02.0 Q / 2:02–2:06 R', qualiRangeS: [119.6, 122.0], raceRangeS: [122, 126], parityLimitS: 0.25 },
  GTP: { label: '1:59.6–2:02.0 Q / 2:02–2:06 R', qualiRangeS: [119.6, 122.0], raceRangeS: [122, 126] },
  LMP2: { label: '2:05–2:09 Q / 2:07–2:12 R', qualiRangeS: [125, 129], raceRangeS: [127, 132] },
  LMP3: { label: '2:11–2:15 Q / 2:13–2:18 R', qualiRangeS: [131, 135], raceRangeS: [133, 138] },
  GT3: { label: '2:17.5–2:20.0 Q / 2:18.5–2:22 R', qualiRangeS: [137.5, 140.0], raceRangeS: [138.5, 142], parityLimitS: 0.25 },
  GT4: { label: '2:27–2:32 Q / 2:29–2:35 R', qualiRangeS: [147, 152], raceRangeS: [149, 155], parityLimitS: 0.25 },
};

const fmt = (sec: number) =>
  `${Math.floor(sec / 60)}:${(sec % 60).toFixed(2).padStart(5, '0')}`;

async function main() {
  const assets = await loadCircuitRuntimeAssets('spa_francorchamps');
  const cl = new CircuitCenterline('spa_francorchamps', assets.rawData, assets.config);
  const baseLine = new AiTrack(cl, VehicleRegistry.getVehicle('porsche_911_rsr_19_992'));
  const nodes = baseLine.nodes;
  const n = nodes.length;
  const step = baseLine.step;

  const pw = new PhysicsWorld();
  await pw.init();
  const ground = pw.world.createRigidBody(pw.rapier.RigidBodyDesc.fixed());
  pw.world.createCollider(pw.rapier.ColliderDesc.cuboid(50000, 0.5, 50000).setTranslation(0, -0.5, 0), ground);

  const aiField = new CompetitionField();
  const aiCache = new Map<string, number>();

  const measureAiLap = (id: string): number => {
    const v = VehicleRegistry.getVehicle(id);
    const key = `${v.class}:${v.specs.powerPS}:${v.specs.weightKg}:${v.specs.topSpeedKmh}`;
    if (aiCache.has(key)) return aiCache.get(key)!;
    const line = new AiTrack(cl, v);
    aiField.start(line, 2);
    const car = aiField.cars[0];
    let start = 0;
    let lapS = 0;
    for (let tick = 0; tick < 60 * 420; tick++) {
      aiField.update(0, 0, 1 / 60, 20);
      if (!start && car.travel >= cl.totalLengthM + 8) start = tick;
      if (car.travel >= 2 * cl.totalLengthM + 8) {
        lapS = (tick - start) / 60;
        break;
      }
    }
    aiCache.set(key, lapS);
    return lapS;
  };

  const results: Array<{
    cls: string;
    id: string;
    kg: number;
    hp: number;
    ersKw: number;
    t100: number;
    t200: number;
    t300: string;
    vMax: number;
    brkG: number;
    g80: number;
    g200: number;
    estSpa: string;
    estSec: number;
    kemmel: number;
    raidillon: number;
    pouhon: number;
    aiSpa: string;
    aiSec: number;
  }> = [];

  for (const v of VehicleRegistry.getAllVehicles()) {
    const curve = v.engine.torqueCurve;
    const peakHp = Math.max(...curve.map(([rpm, tq]) => (tq * rpm) / 7127));
    const car = new RaycastVehicle(pw.world, pw.rapier, v, { x: 0, y: 0.65, z: 0 }, 0);
    car.setConsumablesEnabled(false);

    for (let i = 0; i < 60; i++) {
      car.step(1 / 240, 0, 0, 1, false, 'keyboard', 0);
      pw.step();
    }

    const accelBin = new Float64Array(115);
    const accelCnt = new Int32Array(115);
    let t100 = -1;
    let t200 = -1;
    let t300 = -1;
    let prevV = 0;
    let maxV = 0;

    for (let i = 0; i < 25 * 240; i++) {
      car.step(1 / 240, 0, 1, 0, false, 'keyboard', 0);
      pw.step();
      const kmh = car.getTelemetry().speedKmh;
      const ms = Math.max(0, kmh / 3.6);
      if (ms > maxV) maxV = ms;
      const t = (i + 1) / 240;
      if (t100 < 0 && kmh >= 100) t100 = t;
      if (t200 < 0 && kmh >= 200) t200 = t;
      if (t300 < 0 && kmh >= 300) t300 = t;
      const a = (ms - prevV) * 240;
      const b = Math.min(114, Math.floor(ms));
      if (a > -2 && a < 35) {
        accelBin[b] += a;
        accelCnt[b]++;
      }
      prevV = ms;
    }

    for (let b = 0; b < 115; b++) {
      if (accelCnt[b] > 0) accelBin[b] /= accelCnt[b];
      else if (b > 0) accelBin[b] = b < maxV ? accelBin[b - 1] : 0;
    }

    const decelBin = new Float64Array(115);
    const decelCnt = new Int32Array(115);
    prevV = Math.max(0, car.getTelemetry().speedKmh / 3.6);
    for (let i = 0; i < 12 * 240; i++) {
      car.step(1 / 240, 0, 0, 1, false, 'keyboard', 0);
      pw.step();
      const ms = Math.max(0, car.getTelemetry().speedKmh / 3.6);
      const d = (prevV - ms) * 240;
      const b = Math.min(114, Math.floor(ms));
      if (d > 2 && d < 65) {
        decelBin[b] += d;
        decelCnt[b]++;
      }
      prevV = ms;
      if (ms < 5) break;
    }
    for (let b = 0; b < 115; b++) {
      if (decelCnt[b] > 0) decelBin[b] /= decelCnt[b];
    }
    const decelVals = Array.from(decelBin).filter((x) => x > 0);
    const meanDecel = decelVals.reduce((s, x) => s + x, 0) / Math.max(1, decelVals.length);
    for (let b = 0; b < 115; b++) if (decelBin[b] <= 0) decelBin[b] = meanDecel;

    const mass = v.chassis.massKg;
    const avgD = 0.5 * (v.tires.front.pacejkaLat.D + v.tires.rear.pacejkaLat.D);
    const isF1 = v.category === 'f1';
    const isHyp = v.class === 'Hypercar' || v.class === 'GTP';
    const latLimitAt = (speedMs: number) => {
      const kmh = speedMs * 3.6;
      let clA = v.aero.downforceClA;
      let lowSpeedGainN = 0;
      if (isF1) {
        clA *= 1.0 + 0.15 * Math.max(0, Math.min(1, 1 - (kmh - 60) / 180));
        const rampIn = Math.max(0, Math.min(1, (kmh - 18) / 52));
        const rampOut = Math.max(0, Math.min(1, 1 - (kmh - 200) / 150));
        lowSpeedGainN = mass * 9.81 * 0.30 * rampIn * rampOut;
      } else if (isHyp) {
        const rampIn = Math.max(0, Math.min(1, (kmh - 18) / 37));
        const rampOut = Math.max(0, Math.min(1, 1 - (kmh - 95) / 50));
        lowSpeedGainN = mass * 9.81 * 0.07 * rampIn * rampOut;
      }
      const df = 0.5 * 1.225 * clA * speedMs * speedMs + lowSpeedGainN;
      return avgD * 0.92 * ((mass * 9.81 + df) / mass);
    };

    const spd = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.max(1e-5, nodes[i].bend);
      let lo = 5;
      let hi = maxV;
      for (let it = 0; it < 16; it++) {
        const mid = 0.5 * (lo + hi);
        if (mid * mid * k <= latLimitAt(mid)) lo = mid;
        else hi = mid;
      }
      spd[i] = lo;
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const next = spd[(i + 1) % n];
        const b = Math.min(114, Math.floor(next));
        const dec = decelBin[b] + 9.81 * nodes[i].grade;
        const vMaxBrk = Math.sqrt(Math.max(25, next * next + 2 * step * nodes[i].pathScale * Math.max(4, dec)));
        if (vMaxBrk < spd[i]) spd[i] = vMaxBrk;
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const curr = spd[i];
        const b = Math.min(114, Math.floor(curr));
        const acc = accelBin[b] - 9.81 * nodes[i].grade;
        const vNext = Math.sqrt(Math.max(25, curr * curr + 2 * step * nodes[i].pathScale * acc));
        const j = (i + 1) % n;
        if (vNext < spd[j]) spd[j] = vNext;
      }
    }

    let lapS = 0;
    let kemmel = 0;
    let raidillon = Infinity;
    let pouhon = Infinity;
    for (let i = 0; i < n; i++) {
      const ds = step * nodes[i].pathScale;
      const vAvg = 0.5 * (spd[i] + spd[(i + 1) % n]);
      lapS += ds / Math.max(5, vAvg);
      const d = i * step;
      if (d > 1500 && d < 2250) kemmel = Math.max(kemmel, spd[i] * 3.6);
      if (d > 1060 && d < 1350) raidillon = Math.min(raidillon, spd[i] * 3.6);
      if (d > 3800 && d < 4150) pouhon = Math.min(pouhon, spd[i] * 3.6);
    }

    const aiSec = measureAiLap(v.id);
    results.push({
      cls: v.class,
      id: v.id,
      kg: mass,
      hp: Math.round(peakHp),
      ersKw: v.ers?.maxDeployKw ?? 0,
      t100: +t100.toFixed(2),
      t200: +t200.toFixed(2),
      t300: t300 > 0 ? t300.toFixed(2) : '-',
      vMax: +(maxV * 3.6).toFixed(1),
      brkG: +(meanDecel / 9.81).toFixed(2),
      g80: +(latLimitAt(80 / 3.6) / 9.81).toFixed(2),
      g200: +(latLimitAt(200 / 3.6) / 9.81).toFixed(2),
      estSpa: fmt(lapS),
      estSec: +lapS.toFixed(2),
      kemmel: Math.round(kemmel),
      raidillon: Math.round(raidillon),
      pouhon: Math.round(pouhon),
      aiSpa: fmt(aiSec),
      aiSec: +aiSec.toFixed(2),
    });
    pw.world.removeRigidBody(car.chassisBody);
  }
  pw.world.free();

  const grouped: Record<string, typeof results> = {};
  for (const r of results) (grouped[r.cls] ??= []).push(r);

  console.log(`\n36-Car Spa-Francorchamps Physics & AI Benchmark (${results.length} cars)\n`);
  for (const [cls, list] of Object.entries(grouped)) {
    const secs = list.map((r) => r.estSec);
    const spread = +(Math.max(...secs) - Math.min(...secs)).toFixed(2);
    const ref = SPA_REFS[cls];
    console.log(`=== ${cls} (${list.length} cars) | spread=${spread.toFixed(2)}s | real ref: ${ref?.label ?? 'n/a'} ===`);
    console.table(list);
    if (ref?.parityLimitS !== undefined) {
      assert(
        spread <= ref.parityLimitS,
        `${cls} intra-class theoretical Spa spread ${spread.toFixed(2)}s exceeds ${ref.parityLimitS}s`
      );
    }
  }
  console.log('\n✅ All intra-class parity checks passed (<= 0.25s spread).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
