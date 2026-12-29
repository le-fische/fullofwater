import assert from 'node:assert/strict';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { CompetitionField } from '../src/host/gameplay/competition-field';
import { buildGrid } from '../src/host/gameplay/ai-grid';
import { VehicleRegistry } from '../src/common/vehicle-registry';

const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`;

const spaAssets = await loadCircuitRuntimeAssets('spa_francorchamps');
const spaCircuit = new CircuitCenterline('spa_francorchamps', spaAssets.rawData, spaAssets.config);
const pit = spaAssets.features!.pitLane!;

// 1. Live Spa Qualifying across all 4 session modes (360s)
const liveTargets: Array<{
  mode: 'spa25' | 'wec' | 'imsa' | 'class';
  model: string;
  div: string;
  minS: number;
  maxS: number;
  ref: string;
}> = [
  { mode: 'spa25', model: 'redbull_rb22_2026', div: 'F1', minS: 99.5, maxS: 102.2, ref: '1:40.562 (2025 F1 pole)' },
  { mode: 'wec', model: 'porsche_963_lmdh', div: 'Hypercar', minS: 118.5, maxS: 121.2, ref: '1:59.617 (2025 WEC pole)' },
  { mode: 'wec', model: 'porsche_963_lmdh', div: 'LMGT3', minS: 136.0, maxS: 139.2, ref: '2:17.732 (2025 WEC pole)' },
  { mode: 'imsa', model: 'porsche_963_lmdh', div: 'GTP', minS: 118.5, maxS: 121.2, ref: '1:59.617 (2025 Hypercar ref)' },
  { mode: 'imsa', model: 'porsche_963_lmdh', div: 'LMP2', minS: 123.5, maxS: 128.0, ref: '2:05.979 WEC regulated' },
  { mode: 'imsa', model: 'porsche_963_lmdh', div: 'GTD PRO', minS: 134.0, maxS: 137.5, ref: '2:15.113 (2025 GTWC Pro pole)' },
  { mode: 'class', model: 'porsche_911_rsr_19_992', div: 'Cup', minS: 134.0, maxS: 137.0, ref: '2:15.113 (2025 GTWC Pro pole)' },
];

const cacheByMode = new Map<string, Map<string, number[]>>();
console.log('=== LIVE SPA QUALIFYING BENCHMARKS (360s, pit release -> outlap -> push -> inlap) ===');
for (const [mode, model] of [
  ['spa25', 'redbull_rb22_2026'],
  ['wec', 'porsche_963_lmdh'],
  ['imsa', 'porsche_963_lmdh'],
  ['class', 'porsche_911_rsr_19_992'],
] as const) {
  const aiTrack = new AiTrack(spaCircuit, VehicleRegistry.getVehicle(model));
  const field = new CompetitionField();
  field.startQualifying(aiTrack, buildGrid(mode, model, 33), pit, [0], 360, 0);
  let saveTicks = 0;
  let attackTicks = 0;
  for (let tick = 0; tick < 30 * 360; tick++) {
    field.update(0, 0, 1 / 30, 20, 0);
    for (const c of field.cars) {
      if (c.qualiPhase === 'push') {
        if (c.stint.mode === 'save') saveTicks++;
        else if (c.stint.mode === 'attack') attackTicks++;
      }
    }
  }
  assert.equal(saveTicks, 0, `${mode}: push laps must never fall into save mode (got ${saveTicks})`);
  assert(attackTicks > 1000, `${mode}: expected active push ticks`);
  const byDiv = new Map<string, number[]>();
  for (const c of field.cars) {
    if (c.bestLap !== null && Number.isFinite(c.bestLap)) {
      const div = c.entry?.division ?? 'Unknown';
      const arr = byDiv.get(div) ?? [];
      arr.push(c.bestLap);
      byDiv.set(div, arr);
    }
  }
  for (const arr of byDiv.values()) arr.sort((a, b) => a - b);
  cacheByMode.set(mode, byDiv);
}

for (const t of liveTargets) {
  const times = cacheByMode.get(t.mode)?.get(t.div) ?? [];
  assert(times.length > 0, `No timed cars for ${t.mode}/${t.div}`);
  const best = times[0];
  const med = times[Math.floor(times.length / 2)];
  console.log(`  ${t.mode.padEnd(5)} ${t.div.padEnd(8)} best=${fmt(best)} med=${fmt(med)} n=${String(times.length).padStart(2)}  ref=${t.ref}`);
  assert(
    best >= t.minS && best <= t.maxS,
    `${t.mode}/${t.div} best ${fmt(best)} outside [${fmt(t.minS)}, ${fmt(t.maxS)}]`
  );
}

// 2. Solo Qualifying vs Race Pace Benchmarks (Spa-Francorchamps)
console.log('\n=== SPA SOLO QUALI VS RACE PACE BENCHMARKS ===');
const realRefs: Record<string, string> = {
  redbull_rb22_2026: 'Q 1:40.562 | R 1:44.861',
  porsche_963_lmdh: 'Q 1:59.617 | R 2:04.109',
  oreca_07_gibson: 'Q ~2:05.979 (WEC regulated)',
  porsche_911_rsr_19_992: 'Q 2:15.113 | R 2:17.202',
};

const soloResults = new Map<string, { qBest: number; rAvg: number; kemmelMax: number }>();
for (const model of ['redbull_rb22_2026', 'porsche_963_lmdh', 'oreca_07_gibson', 'porsche_911_rsr_19_992'] as const) {
  const line = new AiTrack(spaCircuit, VehicleRegistry.getVehicle(model));
  // Race pace
  const rField = new CompetitionField();
  rField.start(line, 5);
  const rCar = rField.cars[0];
  let rStart = 0;
  let kemmelMax = 0;
  const rLaps: number[] = [];
  for (let tick = 0; tick < 60 * 900; tick++) {
    rField.update(0, 0, 1 / 60, 20);
    if (rCar.travel < spaCircuit.totalLengthM + 8) continue;
    if (rCar.distanceM > 1500 && rCar.distanceM < 2250) {
      kemmelMax = Math.max(kemmelMax, rCar.speedKmh);
    }
    if (!rStart) rStart = tick;
    if (rCar.travel >= (2 + rLaps.length) * spaCircuit.totalLengthM + 8) {
      rLaps.push((tick - rStart) / 60);
      rStart = tick;
      if (rLaps.length === 3) break;
    }
  }
  // Qualifying push pace
  const qField = new CompetitionField();
  qField.start(line, 3);
  qField.sessionMode = 'qualifying';
  const qCar = qField.cars[0];
  qCar.qualiPhase = 'push';
  qCar.stint.fuelL = 14;
  qCar.stint.compound = 'slick_soft';
  qCar.stint.tyreHealth = 1.0;
  qCar.stint.temp = 90;
  let qStart = 0;
  const qLaps: number[] = [];
  for (let tick = 0; tick < 60 * 600; tick++) {
    qCar.qualiPhase = 'push';
    qCar.stint.tyreHealth = 1.0;
    qField.update(0, 0, 1 / 60, 20);
    if (qCar.travel < spaCircuit.totalLengthM + 8) continue;
    if (!qStart) qStart = tick;
    if (qCar.travel >= (2 + qLaps.length) * spaCircuit.totalLengthM + 8) {
      qLaps.push((tick - qStart) / 60);
      qStart = tick;
      if (qLaps.length === 2) break;
    }
  }
  const qBest = Math.min(...qLaps);
  const rAvg = rLaps.reduce((a, b) => a + b, 0) / rLaps.length;
  const delta = rAvg - qBest;
  soloResults.set(model, { qBest, rAvg, kemmelMax });
  console.log(
    `  ${model.padEnd(23)} Q=${fmt(qBest)}  R=${fmt(rAvg)}  Δ=${delta.toFixed(2)}s  kemmel=${kemmelMax.toFixed(1)} km/h  ref=[${realRefs[model]}]`
  );
  const minDeltaPct = model === 'redbull_rb22_2026' ? 0.032 : 0.015;
  assert(
    delta / rAvg >= minDeltaPct,
    `spa/${model} quali-to-race delta ${delta.toFixed(2)}s (${(100 * delta / rAvg).toFixed(2)}%) < ${(minDeltaPct * 100).toFixed(1)}%`
  );
}

// Guardrails: regulated LMP2 stays well below Hypercar on Kemmel Straight
const hypKemmel = soloResults.get('porsche_963_lmdh')!.kemmelMax;
const lmp2Kemmel = soloResults.get('oreca_07_gibson')!.kemmelMax;
const lmp2Q = soloResults.get('oreca_07_gibson')!.qBest;
console.log(`Hypercar vs LMP2 Kemmel delta: ${(hypKemmel - lmp2Kemmel).toFixed(1)} km/h (${hypKemmel.toFixed(1)} vs ${lmp2Kemmel.toFixed(1)})`);
assert(
  hypKemmel - lmp2Kemmel >= 18,
  `Expected Hypercar >= 18 km/h faster than regulated LMP2 on Kemmel Straight, got ${(hypKemmel - lmp2Kemmel).toFixed(1)}`
);
assert(
  lmp2Q >= 123.5 && lmp2Q <= 128.0,
  `Expected regulated LMP2 Spa quali in [2:03.5, 2:08.0], got ${fmt(lmp2Q)}`
);

console.log('\nALL SPA QUALIFYING & RACE PACE BENCHMARK ASSERTIONS PASSED.');
