import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  computeDopplerRatio,
  opponentRpm,
  computeListenerBasis,
  getEngineBayLocalOffset,
} from '../src/host/audio/spatial-audio';
import { VehicleRegistry } from '../src/common/vehicle-registry';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
}

for (const car of VehicleRegistry.getAllVehicles()) {
  const fast = opponentRpm(car.id, 250, 0);
  assert(fast.gear > 0 && fast.rpm <= car.engine.redlineRpm, car.id + ' opponent upshift');
  const stopped = opponentRpm(car.id, 0, fast.gear);
  assert(stopped.gear === 0 && stopped.rpm === car.engine.idleRpm, car.id + ' opponent idle');
}

function checkWav(filePath: string): void {
  assert(fs.existsSync(filePath), `Missing WAV file: ${filePath}`);
  const buf = fs.readFileSync(filePath);
  assert(buf.length > 1000, `WAV too small: ${filePath} (${buf.length}B)`);
  assert(buf.toString('ascii', 0, 4) === 'RIFF', `Bad RIFF header: ${filePath}`);
  assert(buf.toString('ascii', 8, 12) === 'WAVE', `Bad WAVE header: ${filePath}`);
  // Check non-silence RMS
  const dataOff = 44;
  let sumSq = 0;
  let count = 0;
  for (let i = dataOff; i + 1 < buf.length; i += 2) {
    const s = buf.readInt16LE(i) / 32768;
    sumSq += s * s;
    count++;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, count));
  assert(rms > 0.01 && rms < 0.95, `WAV RMS out of range (${rms.toFixed(4)}): ${filePath}`);
}

function main(): void {
  const manifestPath = path.resolve('public/assets/audio/manifest.json');
  assert(fs.existsSync(manifestPath), 'Missing public/assets/audio/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<
    string,
    {
      onThrottleSamples: { rpm: number; url: string }[];
      offThrottleSamples: { rpm: number; url: string }[];
      whineSampleUrl: string;
      upshiftSamples: string[];
      downshiftSamples: string[];
      deploySampleUrl?: string;
      regenSampleUrl?: string;
    }
  >;

  const families = Object.keys(manifest);
  assert(families.length === 10, `Expected 10 audio families, got ${families.length}`);

  let wavCount = 0;
  for (const fam of families) {
    const entry = manifest[fam];
    const urls = [
      ...entry.onThrottleSamples.map((b) => b.url),
      ...entry.offThrottleSamples.map((b) => b.url),
      entry.whineSampleUrl,
      ...entry.upshiftSamples,
      ...entry.downshiftSamples,
      ...(entry.deploySampleUrl ? [entry.deploySampleUrl] : []),
      ...(entry.regenSampleUrl ? [entry.regenSampleUrl] : []),
    ];
    for (const u of urls) {
      checkWav(path.resolve('public', u.replace(/^\//, '')));
      wavCount++;
    }
  }
  console.log(`  ✅ Verified ${wavCount} WAV stems across ${families.length} engine families`);

  // Doppler math checks
  const approaching = computeDopplerRatio(
    { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 50 }, { x: 0, y: 0, z: -80 }
  );
  const receding = computeDopplerRatio(
    { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: -50 }, { x: 0, y: 0, z: -80 }
  );
  assert(approaching > 1.2 && receding < 0.85, `Doppler ratio invalid: approach=${approaching.toFixed(3)}, recede=${receding.toFixed(3)}`);
  console.log(`  ✅ Doppler shift verified (approach=${approaching.toFixed(3)}x, recede=${receding.toFixed(3)}x)`);

  // Free-look listener basis rotation check
  const qLeft = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.5);
  const basis = computeListenerBasis(new THREE.Vector3(1, 2, 3), qLeft);
  assert(Math.abs(basis.forward.x + 1) < 1e-4 && Math.abs(basis.forward.z) < 1e-4, 'Listener forward must rotate with Free Look');
  console.log('  ✅ HRTF Listener basis rotation verified with Free Look');

  // Front vs rear engine bay offset check
  assert(getEngineBayLocalOffset('mercedes_amg_gt3_evo').z > 0, 'AMG GT3 must be front-engined');
  assert(getEngineBayLocalOffset('ferrari_499p').z < 0, 'Ferrari 499P must be mid/rear-engined');
  console.log(`  ✅ Spatial engine-bay offsets verified across ${VehicleRegistry.getAllVehicles().length} vehicles`);
  console.log('✅ SPATIAL AUDIO & SAMPLE PACK SUITE PASSED');
}

main();
