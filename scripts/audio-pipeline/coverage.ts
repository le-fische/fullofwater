import { writeFileSync, mkdirSync } from 'node:fs';
import { VehicleRegistry } from '../../src/common/vehicle-registry';
import { resolveVehicleAudioManifest } from '../../src/common/vehicle-audio';
import { onboardBank, recordedPorsche, recordingConfig } from '../../src/common/recorded-audio';

const lines = [
  '# Onboard recording coverage', '',
  'Each preview runs through acceleration, upshifts, a sustained pull and braking. The game resamples the measured firing band to follow engine RPM. The rates below are playback speeds at redline, relative to the processed pull.', '',
  'The original ten family takes have no synchronized tachometer readings or verified model identities. All cars share the gearbox whine. The 911 retains its approved mix. Other cars change timbre on throttle lift.', '',
  'The Valkyrie uses a Murciélago idle and recombined Ferrari 456 revs. The cross-plane GT V8s use a GranTurismo idle. Formula, GT V10, inline-six and V12 banks mix Elise engagement clicks with the original flat-six shifts.', '',
  '[Recording sources and license notices](../../public/audio/credits.txt)', '',
  '| Driving preview | Recorded family | Idle RPM | Redline RPM | Pull rate |',
  '|---|---|---:|---:|---:|',
];
for (const car of VehicleRegistry.getAllVehicles()) {
  const manifest = resolveVehicleAudioManifest(car);
  const key = onboardBank(manifest);
  const config = recordingConfig(manifest, car.audioProfile!.cylinders);
  if (!key || !config) throw Error('Missing recording for '+car.id);
  const {idleRpm,redlineRpm} = car.engine;
  const family = key === recordedPorsche ? 'gt3_flat6' : key;
  lines.push('| ['+car.name+'](roster/'+car.id+'.wav) | '+family+' | '+idleRpm+' | '+redlineRpm+' | '+(redlineRpm/config.referenceRpm).toFixed(2)+'× |');
}
mkdirSync('artifacts/engine-audio', {recursive:true});
writeFileSync('artifacts/engine-audio/coverage.md', lines.join('\n')+'\n');
