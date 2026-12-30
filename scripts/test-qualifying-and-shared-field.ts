import { QualifyingClock, SPA_QUALIFYING_SECONDS } from '../src/host/gameplay/qualifying-clock';
import { RaceResultsModal } from '../src/host/ui/race-results-modal';
import assert from 'node:assert/strict';
import {
  applyQualifyingOrder,
  buildGrid,
  sharedGrid,
} from '../src/host/gameplay/ai-grid';
import { CompetitionField } from '../src/host/gameplay/competition-field';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { captureField, validFrame } from '../src/host/gameplay/shared-field';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { createDriverRaceTiming } from '../src/host/gameplay/race-timing';

// 1. Official WEC (36) & IMSA (61) shared multiplayer grids with human seats + number dedup
const wecDrivers = [
  { peerId: 'peer_a', vehicleId: 'porsche_963_lmdh', carNumber: '12' },
  { peerId: 'peer_b', vehicleId: 'porsche_911_rsr_19_992', carNumber: '91' },
];
const wecShared = sharedGrid('wec', wecDrivers, 'peer_a', 25, true)!;
assert.equal(wecShared.entries.length, 36);
assert.equal(wecShared.entries.filter((e) => e.player).length, 2);
assert.equal(wecShared.entries[wecShared.playerSlot].peerId, 'peer_a');
assert.equal(wecShared.entries[wecShared.playerSlot].division, 'Hypercar');
const gtSeat = wecShared.entries.find((e) => e.peerId === 'peer_b')!;
assert.equal(gtSeat.division, 'LMGT3');
assert.equal(wecShared.entries.filter((e) => e.number === '12').length, 1);
assert.equal(wecShared.entries.filter((e) => e.number === '91').length, 1);

const imsaDrivers = [
  { peerId: 'peer_1', vehicleId: 'porsche_963_lmdh', carNumber: '7' },
  { peerId: 'peer_2', vehicleId: 'oreca_07_gibson', carNumber: '22' },
  { peerId: 'peer_3', vehicleId: 'porsche_911_rsr_19_992', carNumber: '77' },
];
const imsaShared = sharedGrid('imsa', imsaDrivers, 'peer_3', 42, false)!;
assert.equal(imsaShared.entries.length, 61);
assert.equal(imsaShared.entries[imsaShared.playerSlot].division, 'GTD');
assert.equal(imsaShared.entries.find((e) => e.peerId === 'peer_2')!.division, 'LMP2');

const imsaPro = sharedGrid('imsaPro', [imsaDrivers[2]], 'peer_3', 42, true)!;
assert.equal(imsaPro.entries[imsaPro.playerSlot].division, 'GTD PRO');

assert.throws(() =>
  sharedGrid(
    'class',
    [
      { peerId: 'p1', vehicleId: 'porsche_963_lmdh', carNumber: '1' },
      { peerId: 'p2', vehicleId: 'porsche_911_rsr_19_992', carNumber: '2' },
    ],
    'p1',
    1,
    true
  )
);
const duelShared = sharedGrid(
  'duel',
  [
    { peerId: 'p1', vehicleId: 'porsche_963_lmdh', carNumber: '5' },
    { peerId: 'p2', vehicleId: 'acura_arx_06', carNumber: '10' },
  ],
  'p2',
  19,
  true
)!;
assert.equal(duelShared.entries.length, 3);
assert.equal(duelShared.entries.filter((e) => e.player).length, 2);
const wecGtpShared = sharedGrid(
  'wec',
  [
    { peerId: 'p1', vehicleId: 'porsche_963_lmdh', carNumber: '5' },
    { peerId: 'p2', vehicleId: 'acura_arx_06', carNumber: '10' },
    { peerId: 'p3', vehicleId: 'porsche_911_rsr_19_992', carNumber: '91' },
  ],
  'p2',
  27,
  true
)!;
assert.equal(wecGtpShared.entries.length, 36);
assert.equal(wecGtpShared.entries.find((e) => e.peerId === 'p2')!.division, 'Hypercar');
const f1Shared = sharedGrid(
  'spa25',
  [
    { peerId: 'p1', vehicleId: 'redbull_rb22_2026', carNumber: '1' },
    { peerId: 'p2', vehicleId: 'redbull_rb22_2026', carNumber: '44' },
  ],
  'p1',
  7,
  true
)!;
assert.equal(f1Shared.entries.length, 20);
assert.equal(f1Shared.entries.filter((e) => e.player).length, 2);
console.log('PASS sharedGrid WEC (36) / IMSA (61) / GTD PRO / duel / spa25 / GTP-Hypercar / class guard');

// 2. applyQualifyingOrder preserves class blocks and real measured times
const humanTimes = new Map<string, number>([
  ['peer_a', 118_500],
  ['peer_b', 135_200],
]);
const seeded = applyQualifyingOrder(wecShared, humanTimes);
assert.equal(seeded.entries.length, 36);
assert.equal(seeded.entries[0].peerId, 'peer_a');
assert.equal(seeded.entries[0].qualifyingMs, 118_500);
assert.equal(seeded.entries[18].peerId, 'peer_b');
assert.equal(seeded.entries[18].qualifyingMs, 135_200);
assert.equal(seeded.entries[seeded.playerSlot].peerId, 'peer_a');
console.log('PASS applyQualifyingOrder class blocks & pole seeding');

// 3. Spa dynamic pit qualifying with 22 stalls for WEC (36) and IMSA (61)
const id = 'spa_francorchamps';
const data = await loadCircuitRuntimeAssets(id);
const centerline = new CircuitCenterline(id, data.rawData, data.config);
const pit = data.features!.pitLane!;
const aiTrack = new AiTrack(centerline, VehicleRegistry.getVehicle('porsche_963_lmdh'));

for (const mode of ['wec', 'imsa'] as const) {
  const field = new CompetitionField();
  const baseGrid = buildGrid(mode, 'porsche_963_lmdh', 33);
  const reserved = [3, 11];
  field.startQualifying(aiTrack, baseGrid, pit, reserved, SPA_QUALIFYING_SECONDS, 0);
  const expectedAi = mode === 'wec' ? 35 : 60;
  assert.equal(field.cars.length, expectedAi);
  assert(field.cars.every((c) => !reserved.includes(c.stallIndex!)), 'AI must not steal human stalls');
  assert(field.cars.some((c) => c.inGarage), 'Wave 1+ cars must start hidden in garage');

  const phasesSeen = new Set<string>();
  let closest = Infinity;
  let maxPitSpeed = 0;

  // Stop at the actual game cutoff, before any extra lap clearance.
  for (let tick = 0; tick < 30 * SPA_QUALIFYING_SECONDS; tick++) {
    field.update(0, 0, 1 / 30, 20, 0);
    for (const c of field.cars) {
      if (c.qualiPhase) phasesSeen.add(c.qualiPhase);
      if (c.inGarage) continue;
      if (c.pit && (c.distanceM >= 6970 || c.distanceM < 315)) {
        maxPitSpeed = Math.max(maxPitSpeed, c.speedKmh);
      }
      for (const other of field.cars) {
        if (other === c || other.inGarage || !other.pit || !c.pit) continue;
        closest = Math.min(closest, c.worldPos.distanceTo(other.worldPos));
      }
    }
  }

  const timedCount = field.cars.filter((c) => c.bestLap !== null && Number.isFinite(c.bestLap)).length;
  console.log(mode, {
    aiCount: field.cars.length,
    phases: [...phasesSeen].sort(),
    timedCount,
    closestPitM: Number(closest.toFixed(2)),
    maxPitSpeed: Number(maxPitSpeed.toFixed(1)),
  });

  assert(phasesSeen.has('garage'), 'must include garage phase');
  assert(phasesSeen.has('release'), 'must include release phase');
  assert(phasesSeen.has('outlap'), 'must include outlap phase');
  assert(phasesSeen.has('push'), 'must include push phase');
  assert(phasesSeen.has('inlap'), 'must include inlap phase');
  assert(phasesSeen.has('parked'), 'must include parked phase');
  assert(timedCount === expectedAi, `expected every timed AI cars in ${mode}, got ${timedCount}`);
  assert(maxPitSpeed > 40 && maxPitSpeed <= 60.5, `pit speed check failed in ${mode}: ${maxPitSpeed} km/h`);
  assert(closest > 2.0, `pit-lane overlap detected in ${mode}: ${closest}m`);

  // Check guest sync frame round-trip including inGarage state
  const frame = captureField(field);
  assert(validFrame(frame, field), 'captured frame must pass validFrame');
  const guest = new CompetitionField();
  guest.startQualifying(aiTrack, baseGrid, pit, reserved, SPA_QUALIFYING_SECONDS, 0);
  guest.receiveField(frame, true);
  assert.equal(
    guest.cars.filter((c) => c.inGarage).length,
    field.cars.filter((c) => c.inGarage).length,
    'guest inGarage state must match host'
  );

  // Check qualifying timing snapshot ordering & class gaps
  const localTiming = {
    sessionId: 'test_q',
    mode: 'qualifying' as const,
    totalLaps: 1,
    updatedAtMs: Date.now(),
    sessionElapsedMs: field.elapsed * 1000,
    isFinal: false,
    standings: [
      createDriverRaceTiming({
        peerId: 'local',
        driverTag: 'YOU',
        carNumber: '80',
        liveryIndex: 0,
      }),
    ],
    overallFastestLapMs: null,
    overallFastestLapPeerId: null,
  };
  const snap = field.timing(localTiming, true)!;
  assert.equal(snap.mode, 'qualifying');
  assert.equal(snap.standings.length, expectedAi + 1);
  assert(snap.overallFastestLapMs !== null && snap.overallFastestLapMs > 100_000);

  // Check finishQualifyingAndSeed keeps all entries and valid playerSlot
  const seededAfterQ = field.finishQualifyingAndSeed(new Map([['local', 119_900]]));
  assert.equal(seededAfterQ.entries.length, expectedAi + 1);
  assert.equal(seededAfterQ.entries[seededAfterQ.playerSlot].player, true);
  assert.equal(seededAfterQ.entries[seededAfterQ.playerSlot].qualifyingMs, 119_900);
}

const player = createDriverRaceTiming({peerId:'peer_b',driverTag:'YOU',carNumber:'91',liveryIndex:0});
player.runPhase = 'PUSH';
player.currentLapTimeMs = 45_000;
const clock = new QualifyingClock();
assert.equal(clock.advance(599,[player],false),false);
assert.equal(clock.advance(1,[player],true),false);
player.completedLaps++;
assert(clock.accepts(player));
assert.equal(clock.advance(1,[player],true),false);
assert.equal(clock.accepts(player),false);
assert.equal(clock.advance(1,[player],false),true);
const stalled = new QualifyingClock();
assert(!stalled.advance(600,[player],false));
assert(stalled.advance(240,[player],false));
const out = new QualifyingClock();
assert(out.advance(600,[{...player,runPhase:'OUT'}],false));

// A GT winner behind 18 prototypes must see a GT podium on both clients.
const hostGrid = sharedGrid('wec',wecDrivers,'peer_a',25,true)!;
const guestGrid = sharedGrid('wec',wecDrivers,'peer_b',25,true)!;
const host = new CompetitionField(), client = new CompetitionField();
host.start(aiTrack,3,hostGrid,pit,[0,1]);
client.start(aiTrack,3,guestGrid,pit,[0,1]);
for(const car of host.cars) {
  car.completed=3;
  car.finish=car.entry!.division==='Hypercar' ? 360 : 425;
}
client.receiveField(captureField(host),true);
const result = {sessionId:'race',mode:'race' as const,totalLaps:3,updatedAtMs:0,isFinal:true,
  standings:[{...player,peerId:'peer_a',status:'finished' as const,completedLaps:3,totalRaceTimeMs:350000},
    {...player,status:'finished' as const,completedLaps:3,totalRaceTimeMs:420000}],
  overallFastestLapMs:null,overallFastestLapPeerId:null};
for(const field of [host,client]){
  const snapshot = field.timing(result,true)!;
  assert.equal(snapshot.standings[18].peerId,'peer_b');
  assert.equal(snapshot.standings[18].classPosition,1);
  const modal = Object.create(RaceResultsModal.prototype);
  modal.options={isMultiplayer:()=>true,onRestart:()=>{}};
  modal.modalEl={querySelector:()=>null};
  modal.render(snapshot,'peer_b','Spa');
  assert.match(modal.modalEl.innerHTML,/LMGT3 P1 \/ 18/);
  assert.match(modal.modalEl.innerHTML,/RETURN TO PADDOCK/);
  assert(!modal.modalEl.innerHTML.includes('RACE AGAIN'));
  assert.match(modal.modalEl.innerHTML,/podium-first[\s\S]*?YOU/);
}
console.log('ALL QUALIFYING & SHARED FIELD TESTS PASSED');
