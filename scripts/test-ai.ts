import { CompetitionField } from '../src/host/gameplay/competition-field';
import RAPIER from '@dimforge/rapier3d-compat';
import { TrackMeshGenerator } from '../src/host/streaming/track-mesh-generator';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import assert from 'node:assert/strict';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { createTrackSurfaceResolver } from '../src/host/streaming/track-surface-resolver';
import { AiTrack } from '../src/host/gameplay/ai-track';

await RAPIER.init();
for (const id of ['spa_francorchamps','red_bull_ring','monza']) {
  const assets = await loadCircuitRuntimeAssets(id);
  const circuit = new CircuitCenterline(id,assets.rawData,assets.config);
  const line = new AiTrack(circuit, VehicleRegistry.getVehicle('porsche_911_rsr_19_992'));
  const surface = createTrackSurfaceResolver(circuit,assets.features,assets.config);
  const mesh = TrackMeshGenerator.generateChunkRawBuffers(circuit.samples,0,circuit.samples.length,0,
    { circuitId: id, features: assets.features, config: assets.config });
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const road = world.createCollider(RAPIER.ColliderDesc.trimesh(mesh.collisionVertices,mesh.collisionIndices));
  let maxHeightError = 0;
  const issues: string[] = [];
  let maxStep = 0, minSpeed = Infinity, lap = 0;
  line.nodes.forEach((p,i) => {
    const next = line.nodes[(i+1)%line.nodes.length];
    const step = p.position.distanceTo(next.position);
    maxStep = Math.max(maxStep,step);
    minSpeed = Math.min(minSpeed,p.speed);
    lap += line.step / p.speed;
    for (const side of [-1,1]) {
      const wheel = p.position.clone().addScaledVector(p.side,side);
      const material = surface(wheel.x,wheel.z);
      const hit = road.castRay(new RAPIER.Ray({x:wheel.x,y:wheel.y+1,z:wheel.z},{x:0,y:-1,z:0}),2,true);
      maxHeightError = Math.max(maxHeightError,Math.abs(hit-1));
      if (Math.abs(hit-1) > 0.20) issues.push(`${Math.round(i*line.step)}m wheel height error ${hit-1}`);
      if (material !== 'asphalt' || step > 3 || step < 1 || Math.abs(p.offset)+1 > p.width/2)
        issues.push(`${Math.round(i*line.step)}m ${material} step ${step.toFixed(2)}`);
    }
  });
  world.free();
  assert.equal(issues.length,0, id + ' ' + issues.slice(0,8).join(', '));
  assert(Number.isFinite(lap) && minSpeed > 0);
  const field = new CompetitionField();
  if (id === 'spa_francorchamps') {
    const at = (d: number) => line.nodes[Math.round(d/line.step)].offset;
    assert(at(320) > 4 && at(397) < -3 && at(470) > 4, 'La Source entry, apex and exit');
    assert(at(960) < -3 && at(1060) > 3 && at(1170) < -3 && at(1300) > 3, 'Eau Rouge and Raidillon line');
    assert(at(6680) > 3 && at(6748) < -3 && at(6806) > 3, 'Bus Stop direction change');
    // Compare against 2025 Spa class poles and race laps (sources in spec.md).
    // No lap-time correction or catch-up multiplier is applied during driving.
    for (const [vehicle, pole, raceReference] of [
      ['porsche_911_rsr_19_992',137.732,138.721],
      ['redbull_rb22_2026',100.562,106.4],
      ['porsche_963_lmdh',119.617,123.799],
    ] as const) {
      const carLine = new AiTrack(circuit, VehicleRegistry.getVehicle(vehicle));
      field.start(carLine,5);
      const driver = field.cars[0];
      let kemmel = 0, raidillon = Infinity, blanchimont = 0, busStop = Infinity;
      let start = 0, lesCombesBraking = false;
      const flying: number[] = [];
      for (let tick = 0; tick < 60 * 900; tick++) {
        field.update(0,0,1/60,20);
        if (driver.travel < circuit.totalLengthM + 8) continue;
        if (!start) start = tick;
        if (driver.travel >= (2+flying.length)*circuit.totalLengthM + 8) {
          flying.push((tick-start)/60);
          start = tick;
          if (flying.length === 4) break;
        }
        const d = driver.distanceM;

        if (d > 2100 && d < 2410 && driver.braking) lesCombesBraking = true;
        if (d > 1060 && d < 1350) raidillon = Math.min(raidillon,driver.speedKmh);
        if (d > 1500 && d < 2250) kemmel = Math.max(kemmel,driver.speedKmh);
        if (d > 6150 && d < 6250) blanchimont = Math.max(blanchimont,driver.speedKmh);
        if (d > 6730 && d < 6820) busStop = Math.min(busStop,driver.speedKmh);
      }
      const average = flying.reduce((sum,t) => sum+t,0)/flying.length;
      assert(flying.length === 4 && lesCombesBraking && Math.min(...flying) > pole && Math.abs(average-raceReference) < 5);
      assert(kemmel > 260 && busStop < 105 && raidillon > 175 && blanchimont > 210);
      if (vehicle === 'redbull_rb22_2026') assert(raidillon > 310 && kemmel > 320);
      if (vehicle === 'porsche_911_rsr_19_992') assert(raidillon < 240);
      console.log(vehicle, 'Spa flying laps', {flying,average,raidillon,kemmel,blanchimont,busStop});
    }
    field.start(line,25);
    const [early, late] = field.cars;
    assert(early.stint.startFuelL < late.stint.startFuelL && late.stint.startFuelL <= 110);
    assert(early.stint.mode === 'attack' && late.stint.mode === 'save');
    const modes = new Set<string>();
    let checkedOpening = false;
    for (let tick = 0; tick < 30*5000 && late.travel < late.stint.distance + 24; tick++) {
      field.update(0,0,1/30,20);
      modes.add(late.stint.mode);
      if (!checkedOpening && late.travel > circuit.totalLengthM*3) {
        assert(early.stint.tyreHealth < late.stint.tyreHealth);
        assert(early.stint.startFuelL - early.stint.fuelL > late.stint.startFuelL - late.stint.fuelL);
        checkedOpening = true;
      }
    }
    assert(checkedOpening && modes.size === 3);
    for (const car of field.cars) {
      const { distance, fuelL, tyreHealth } = car.stint;
      assert(car.travel >= distance && fuelL > 0 && tyreHealth > 0 && tyreHealth < .8);
      console.log(car.number, '25 Spa laps', { fuelL, tyreHealth });
    }
  }
  field.start(line);
  const [lead, second] = field.cars;
  const dt = 1 / 30;
  let braking = false;
  let minimumGap = Infinity;
  for (let i = 0; i < 1200 / dt && second.travel < circuit.totalLengthM * 5; i++) {
    field.update(0,0,dt,20);
    braking ||= lead.braking;
    minimumGap = Math.min(minimumGap,lead.worldPos.distanceTo(second.worldPos));
    for (const car of field.cars) {
      assert(Number.isFinite(car.headingRad) && car.speedKmh >= 0 && car.speedKmh <= line.topSpeed*3.6 + 0.01);
      assert(car.distanceM >= 0 && car.distanceM < circuit.totalLengthM);
    }
  }
  assert(braking && minimumGap > 5 && second.travel >= circuit.totalLengthM * 5);
  field.start(line);
  for (let i=0; i<300; i++) field.update(50,0,dt,0);
  const stopped = field.cars[0];
  assert(stopped.distanceM > 40 && stopped.distanceM <= 45 && stopped.speedKmh < 0.1);
  field.update(50,0,dt,5);
  assert(stopped.speedKmh > 0.1);
  const stint = field.cars[0].stint;
  stint.decide(500, 4, .9);
  assert.equal(stint.mode,'save');
  stint.decide(1000, 4, 0);
  assert.equal(stint.mode,'attack');
  const freshGrip = stint.grip;
  stint.tyreHealth = .2;
  assert(stint.grip < freshGrip);
  stint.decide(1500, 1, 0);
  assert.equal(stint.mode,'save');
  stint.tyreHealth = 1;
  stint.fuelL = .2;
  stint.decide(2000, 1, 0);
  assert.equal(stint.mode,'save');
  const launch = (wetness: number) => {
    field.start(line);
    for (let i=0; i<120; i++) field.update(0,0,dt,20,wetness);
    return field.cars[0].speedKmh;
  };
  assert(launch(1) < launch(0));
  field.clear();
  assert.equal(field.cars.length,0);
  console.log(id, '5 laps passed', { maxHeightError, maxStep, minimumGap, issues: issues.length });
}
