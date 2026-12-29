import { onboardBank, decodeGrains } from '../src/host/audio/onboard-grains';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import {
  buildWorkletVehicleConfig,
  computeRpmBandWeights,
  resolveVehicleAudioManifest,
} from '../src/common/vehicle-audio';

const SR = 48000;
const BLOCK = 128;

function loadProcessorClass(): any {
  const src = fs.readFileSync(path.resolve('public/audio/engine-worklet.js'), 'utf8');
  let Ctor: any = null;
  const sandbox: Record<string, any> = {
    Math,
    Float32Array,
    Int32Array,
    Uint32Array,
    Array,
    Object,
    Number,
    Boolean,
    isFinite,
    console,
    sampleRate: SR,
    AudioWorkletProcessor: class {
      port = { onmessage: null as ((ev: any) => void) | null, postMessage() {} };
    },
    registerProcessor(name: string, cls: any) {
      if (name === 'engine-physics-processor') Ctor = cls;
    },
  };
  vm.runInNewContext(src, sandbox, { filename: 'engine-worklet.js' });
  if (!Ctor) throw new Error('engine-physics-processor not registered');
  return Ctor;
}

function attachGrains(proc: any, vehicleId: string) {
  const key = onboardBank(resolveVehicleAudioManifest(VehicleRegistry.getVehicle(vehicleId)));
  if (!key) return;
  const bytes = fs.readFileSync('public/assets/audio/grains/' + key + '.bin');
  const bank = decodeGrains(Uint8Array.from(bytes).buffer, key);
  proc.port.onmessage({ data: { type: 'grains', vehicleId, bank } });
}

function render(
  Ctor: any,
  config: any,
  opts: {
    drive?: boolean;
    rpmStart: number;
    rpmEnd: number;
    durSec: number;
    throttle: number;
    speedStart: number;
    speedEnd: number;
    gear: number;
    engineGain: number;
    transGain: number;
    fxGain: number;
  }
): Float32Array {
  const proc = new Ctor();
  proc.port.onmessage?.({ data: { type: 'configure', config } });
  attachGrains(proc, config.vehicleId);
  const total = Math.floor(SR * opts.durSec);
  const out = new Float32Array(total);
  const p: Record<string, Float32Array> = {
    rpm: new Float32Array([opts.rpmStart]),
    throttle: new Float32Array([opts.throttle]),
    speedKmh: new Float32Array([opts.speedStart]),
    gear: new Float32Array([opts.gear]),
    gearMeshMultiplier: new Float32Array([1.14]),
    slipAmount: new Float32Array([0]),
    clutchInput: new Float32Array([0]),
    engineGain: new Float32Array([opts.engineGain]),
    transGain: new Float32Array([opts.transGain]),
    fxGain: new Float32Array([opts.fxGain]),
    isShifting: new Float32Array([0]),
    isDownshiftBlip: new Float32Array([0]),
    useExternalEngineSamples: new Float32Array([0]),
  };
  const car = VehicleRegistry.getVehicle(config.vehicleId);
  const ratios = car.transmission.ratios;
  const toSpeed = 3.6*2*Math.PI*car.tires.rear.radiusM/(60*car.transmission.finalDrive);
  // Second through sixth, long straight, braking and four blipped downshifts.
  const changes = [[0,2,4500],[1.9,3,8850],[4,4,8840],[6.4,5,8840],[9.5,6,8840],
    [15.5,6,8955],[16.6,5,6750],[17.4,4,6550],[18.2,3,6350],[19,2,5800],[20.6,2,4200]];
  for (const change of changes) {
    change[2] *= config.redlineRpm/9000;
    change[1] = Math.min(change[1], ratios.length);
  }
  let segment = 0;
  const bufL = new Float32Array(BLOCK);
  const bufR = new Float32Array(BLOCK);
  for (let i = 0; i < total; i += BLOCK) {
    const t = i / Math.max(1, total - 1);
    p.rpm[0] = opts.rpmStart + (opts.rpmEnd - opts.rpmStart) * t;
    p.speedKmh[0] = opts.speedStart + (opts.speedEnd - opts.speedStart) * t;
    if (opts.drive) {
      const sec = i/SR;
      if (sec >= changes[segment+1][0]) {
        segment++;
        if (changes[segment][1] !== changes[segment-1][1]) {
          proc.port.onmessage({data:{type:'shift',isDownshift:changes[segment][1]<changes[segment-1][1],
            cutMs:car.transmission.shiftTimeS*1000,fxScale:opts.fxGain}});
        }
      }
      const [begin,gear,start] = changes[segment];
      const [end,,goal] = changes[segment+1];
      const prevGear = changes[Math.max(0,segment-1)][1];
      const dt = sec-begin, down = gear<prevGear, up = gear>prevGear;
      const from = start*ratios[gear-1]/ratios[prevGear-1];
      const coupled = from + (goal-from)*dt/(end-begin);
      const duration = down ? .075 : .045;
      const blip = down && dt < .13 ? Math.sin(Math.PI*dt/.13) : 0;
      p.rpm[0] = coupled + (start-from)*Math.max(0,1-dt/duration) + 240*blip;
      p.speedKmh[0] = coupled*toSpeed/ratios[gear-1];
      p.gear[0] = gear;
      p.isShifting[0] = +(dt < duration && (down || up));
      p.isDownshiftBlip[0] = +(blip>0);
      p.throttle[0] = sec < 15.5 ? 1 : 0;
    }
    proc.process([], [[bufL, bufR]], p);
    const n = Math.min(BLOCK, total - i);
    for (let j = 0; j < n; j++) {
      const s = 0.5 * (bufL[j] + bufR[j]);
      if (!Number.isFinite(s)) throw new Error(`NaN/Inf in ${config.vehicleId} at ${i + j}`);
      out[i + j] = s;
    }
  }
  return out;
}

function rms(buf: Float32Array, start = 0, end = buf.length): number {
  let s = 0;
  const n = Math.max(1, end - start);
  for (let i = start; i < end; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / n);
}

function envelopeModulation(buf: Float32Array, skipSec = 0.35, winSec = 0.08, hopSec = 0.02) {
  const skip = Math.floor(SR * skipSec);
  const win = Math.floor(SR * winSec);
  const hop = Math.floor(SR * hopSec);
  const env: number[] = [];
  for (let i = skip; i + win <= buf.length; i += hop) {
    env.push(rms(buf, i, i + win));
  }
  const mean = env.reduce((a, b) => a + b, 0) / Math.max(1, env.length);
  const variance = env.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, env.length);
  const cv = Math.sqrt(variance) / Math.max(1e-9, mean);
  const envSr = SR / hop;
  let peakDepth = 0;
  let peakHz = 0;
  for (let k = 1; k <= Math.floor(env.length / 2); k++) {
    const hz = (k * envSr) / env.length;
    if (hz < 0.5 || hz > 12) continue;
    let re = 0, im = 0;
    for (let n = 0; n < env.length; n++) {
      const a = (-2 * Math.PI * k * n) / env.length;
      re += (env[n] - mean) * Math.cos(a);
      im += (env[n] - mean) * Math.sin(a);
    }
    const amp = (2 * Math.hypot(re, im)) / Math.max(1, env.length) / Math.max(1e-9, mean);
    if (amp > peakDepth) {
      peakDepth = amp;
      peakHz = hz;
    }
  }
  return { mean, cv, peakDepth, peakHz };
}

function spectralBands(buf: Float32Array, centerIdx: number, N = 4096) {
  const start = Math.max(0, Math.min(buf.length - N, centerIdx - Math.floor(N / 2)));
  let firingPeak = 0, firingPower = 0;
  let eSub = 0, eLo = 0, eMid = 0, eHi = 0, weightedFreq = 0, tot = 0;
  for (let k = 2; k < 768; k++) {
    const hz = (k * SR) / N;
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N);
      const a = (-2 * Math.PI * k * n) / N;
      const x = buf[start + n] * w;
      re += x * Math.cos(a);
      im += x * Math.sin(a);
    }
    const pwr = re * re + im * im;
    if (hz >= 90 && hz <= 1000 && pwr > firingPower) {
      firingPeak = hz;
      firingPower = pwr;
    }
    weightedFreq += hz * pwr;
    tot += pwr;
    if (hz < 150) eSub += pwr;
    else if (hz < 520) eLo += pwr;
    else if (hz < 1800) eMid += pwr;
    else eHi += pwr;
  }
  const denom = Math.max(1e-12, tot);
  return {
    sub: eSub / denom,
    lo: eLo / denom,
    mid: eMid / denom,
    hi: eHi / denom,
    centroidHz: weightedFreq / denom, firingPeak,
  };
}

function writePreview(file: string, pcm: Float32Array) {
  const b = Buffer.alloc(44+pcm.length*2);
  b.write('RIFF'); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22);
  b.writeUInt32LE(SR,24); b.writeUInt32LE(SR*2,28); b.writeUInt16LE(2,32);
  b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(b.length-44,40);
  pcm.forEach((x,i)=>b.writeInt16LE(Math.round(32000*x*Math.min(1,i/480,(pcm.length-1-i)/2400)),44+2*i));
  fs.writeFileSync(file,b);
}

function rosterPreview() {
  const Ctor = loadProcessorClass();
  const dir = 'artifacts/engine-audio/roster';
  fs.mkdirSync(dir, {recursive:true});
  for (const car of VehicleRegistry.getAllVehicles()) {
    const cfg = buildWorkletVehicleConfig(resolveVehicleAudioManifest(car), car.audioProfile);
    const pcm = render(Ctor,cfg,{
      drive:true, durSec:20.6, rpmStart:cfg.idleRpm, rpmEnd:cfg.redlineRpm,
      speedStart:0, speedEnd:300, gear:2, throttle:1, engineGain:.8, transGain:.5, fxGain:.7,
    });
    for (let i=0; i+SR/10<=pcm.length; i+=SR/10) {
      if (!(rms(pcm.subarray(i,i+SR/10))>.01)) throw Error('Dropout '+car.id+' at '+i/SR);
    }
    writePreview(dir+'/'+car.id+'.wav',pcm);
    console.log(car.id);
  }
}

function porschePreview() {
  const Ctor = loadProcessorClass();
  const car = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
  const cfg = buildWorkletVehicleConfig(resolveVehicleAudioManifest(car), car.audioProfile);
  // Measure isolated gearbox pitch through the actual worklet, including
  // extrapolation beyond normal driving speeds and the former 450 km/h cap.
  const pitches = [115,215,315,415,515,615].map(speed => {
    const pcm = render(Ctor,cfg,{
      rpmStart:8800,rpmEnd:8800,durSec:1.2,throttle:1,
      speedStart:speed,speedEnd:speed,gear:6,engineGain:0,transGain:.5,fxGain:0,
    });
    let rises = 0;
    for (let i = pcm.length-SR; i < pcm.length; i++) {
      if (pcm[i-1] <= 0 && pcm[i] > 0) rises++;
    }
    return rises;
  });
  console.log('Whine Hz in 100 km/h steps from 115 km/h',pitches);
  const increments = pitches.slice(1).map((hz,i)=>hz-pitches[i]);
  if (Math.abs(pitches[2]-1524)>10 ||
      increments.some((delta,i)=>delta<=0 || (i>0 && delta>=increments[i-1])))
    throw Error('Expected rising gearbox pitch with diminishing increments');
  fs.mkdirSync('artifacts/engine-audio', {recursive: true});
  for (const mode of ['idle', 'hold', 'sweep', 'drive']) {
    const idle = mode==='idle';
    const rpm = idle ? cfg.idleRpm : cfg.redlineRpm*.995;
    const pcm = render(Ctor, cfg, {
      rpmStart: mode==='sweep' ? cfg.idleRpm : rpm, rpmEnd: rpm,
      drive: mode==='drive', durSec: mode==='drive' ? 20.6 : mode==='sweep' ? 8 : 30, throttle: idle ? .02 : 1,
      speedStart: idle ? 0 : mode==='hold' ? 315 : 70, speedEnd: idle ? 0 : 315, gear: idle ? 0 : car.transmission.ratios.length,
      engineGain: .8, transGain: .5, fxGain: .7,
    });
    const env = envelopeModulation(pcm,.5,.03,.01);
    const blocks = new Set<string>();
    for (let i=0;i+SR/10<=pcm.length;i+=SR/10) {
      const slice = pcm.subarray(i,i+SR/10);
      if (rms(slice)<.015) throw Error('Dropout at '+i/SR);
      const signature = Buffer.from(slice.buffer,slice.byteOffset,slice.byteLength).toString('base64');
      if (blocks.has(signature)) throw Error('Repeated 100ms at '+i/SR);
      blocks.add(signature);
    }
    if (mode === 'drive') {
      const level = (t: number) => rms(pcm, Math.round(t*SR), Math.round((t+.02)*SR));
      for (const t of [1.9,4,6.4,9.5]) {
        if (level(t+.01) > level(t-.04)*.65) throw Error('Missing ignition cut at '+t);
      }
      for (const t of [16.6,17.4,18.2,19]) {
        if (level(t+.05) < level(t-.04)*1.4) throw Error('Missing rev match at '+t);
      }
    }
    console.log(mode, env, blocks.size, 'distinct windows');
    writePreview('artifacts/engine-audio/911-pull-'+mode+'.wav',pcm);
  }
}

function main() {
  const Ctor = loadProcessorClass();
  const representatives = VehicleRegistry.getAllVehicles().map(v => v.id);

  // Obsolete loop overrides must not start an additional audio layer.
  for (const v of VehicleRegistry.getAllVehicles()) {
    const m = resolveVehicleAudioManifest(v, { engine: { onThrottleSamples: [{rpm:2000,url:'obsolete.wav'}] } });
    const cfg = buildWorkletVehicleConfig(m, v.audioProfile);
    if (m.engine.onThrottleSamples.length || m.engine.offThrottleSamples.length || m.drivetrain.whineSampleUrl ||
        !cfg.orders || cfg.cylinders !== v.audioProfile?.cylinders)
      throw new Error('Incorrect engine routing: '+v.id);
  }

  // Never recycle the final take in sparse bands or beyond the recording.
  for (const id of representatives) {
    const v = VehicleRegistry.getVehicle(id);
    const config = buildWorkletVehicleConfig(resolveVehicleAudioManifest(v), v.audioProfile);
    const proc = new Ctor();
    proc.port.onmessage({data:{type:'configure', config}});
    attachGrains(proc, id);
    if (!proc.grains?.recorded || !config.recording) throw Error('Missing recording: '+id);
    const recent: number[] = [];
    for (let i=0; i<400; i++) {
      proc.startRecordedGrain(i%2 ? config.idleRpm : config.redlineRpm, 1);
      if (proc.grainNew < 0 || recent.includes(proc.grainNew)) throw Error('Sparse or repeated grain: '+id);
      recent.unshift(proc.grainNew);
      recent.length = Math.min(8, recent.length);
    }
  }

  // These legacy standalone loops are no longer loaded by the game.
  if (process.argv.includes('--legacy-wavs')) auditLegacyWavs();

  let failures = 0;
  console.log('\nCar                            IdleMod  IdleCV  RevMono  Eng/Trn  E[sub/lo/mid/hi]');
  console.log('----------------------------------------------------------------------------------');
  for (const id of representatives) {
    const v = VehicleRegistry.getVehicle(id);
    const manifest = resolveVehicleAudioManifest(v);
    const cfg = buildWorkletVehicleConfig(manifest, v.audioProfile);

    // Gate 1: Steady idle zero-cycloid check
    const idleBuf = render(Ctor, cfg, {
      rpmStart: cfg.idleRpm,
      rpmEnd: cfg.idleRpm,
      durSec: process.argv.includes('--long') ? 30 : 2.5,
      throttle: 0.02,
      speedStart: 0,
      speedEnd: 0,
      gear: 0,
      engineGain: 0.85,
      transGain: 0.5,
      fxGain: 0.0,
    });
    const idleEnv = envelopeModulation(idleBuf);

    // Final gear, below the drivetrain cut. The old independent spark cut
    // kicked in at 98.5%, even with no playback samples attached.
    const holdRpm = .995 * cfg.redlineRpm;
    const hold = render(Ctor, cfg, {
      rpmStart: holdRpm, rpmEnd: holdRpm, durSec: process.argv.includes('--long') ? 30 : 3, throttle: 1,
      speedStart: 290, speedEnd: 290, gear: v.transmission.ratios.length,
      engineGain: .85, transGain: 0, fxGain: 0,
    });
    const held = envelopeModulation(hold, .5, .03, .01);
    if (!(held.peakDepth <= .05 && held.cv <= .08 && held.mean >= .02))
      throw Error('Unstable top gear: '+id+' '+JSON.stringify(held));

    // Gate 2: Rev sweep monotonicity (idle+400 -> 96% redline)
    const revStart = cfg.idleRpm + 400;
    const revEnd = cfg.redlineRpm * 0.96;
    const revBuf = render(Ctor, cfg, {
      rpmStart: revStart,
      rpmEnd: revEnd,
      durSec: 2.4,
      throttle: 1.0,
      speedStart: 40,
      speedEnd: 240,
      gear: 3,
      engineGain: 0.85,
      transGain: 0.5,
      fxGain: 0.0,
    });
    // Gear and road noise in the real take can move the brightness centroid
    // independently of RPM. Verify the dominant low-frequency peak against
    // the four-stroke firing rate for each cylinder count.
    const centroids: number[] = [];
    let revMono = true;
    for (const frac of [0.20, 0.40, 0.60, 0.80, 0.94]) {
      const bands = spectralBands(revBuf, Math.floor(revBuf.length * frac));
      const expected = (revStart + frac*(revEnd-revStart))*cfg.cylinders/120;
      if (Math.abs(bands.firingPeak-expected) > 16) revMono = false;
      centroids.push(bands.firingPeak);

    }
    for (let i = 1; i < centroids.length; i++) {
      if (centroids[i] < centroids[i - 1] * 0.94) revMono = false;
    }

    // Gate 3: Engine combustion dominance vs drivetrain whine at WOT mid-high RPM
    const midRpm = cfg.idleRpm + (cfg.redlineRpm - cfg.idleRpm) * 0.72;
    const engOnly = render(Ctor, cfg, {
      rpmStart: midRpm,
      rpmEnd: midRpm,
      durSec: 1.0,
      throttle: 1.0,
      speedStart: 185,
      speedEnd: 185,
      gear: 4,
      engineGain: 0.85,
      transGain: 0.0,
      fxGain: 0.0,
    });
    const trnOnly = render(Ctor, cfg, {
      rpmStart: midRpm,
      rpmEnd: midRpm,
      durSec: 1.0,
      throttle: 1.0,
      speedStart: 185,
      speedEnd: 185,
      gear: 4,
      engineGain: 0.0,
      transGain: 0.5,
      fxGain: 0.0,
    });
    const engRms = rms(engOnly, Math.floor(SR * 0.3));
    const trnRms = rms(trnOnly, Math.floor(SR * 0.3));
    const ratio = engRms / Math.max(1e-6, trnRms);
    const spec = spectralBands(engOnly, Math.floor(engOnly.length * 0.65));

    const okIdle = idleEnv.mean > .02 && idleEnv.peakDepth < 0.05 && idleEnv.cv < 0.08;
    const okRatio = ratio >= 3.5;
    // High-revving F1/V12 engines naturally place more firing-order energy above 450 Hz
    const minLowFrac = v.category === 'f1' ? 0.14 : 0.18;
    // Cross-plane V8s naturally pack >80% of energy into <520 Hz chest rumble; verify crisp highs too
    const okTone = spec.sub + spec.lo >= minLowFrac && spec.mid + spec.hi >= 0.18 && spec.hi >= 0.015;
    const ok = okIdle && revMono && okRatio && okTone;
    if (!ok) failures++;

    const eStr = `${Math.round(spec.sub * 100)}/${Math.round(spec.lo * 100)}/${Math.round(spec.mid * 100)}/${Math.round(spec.hi * 100)}%`;
    console.log(
      `${ok ? '✅' : '❌'} ${id.padEnd(28)} ${(idleEnv.peakDepth * 100).toFixed(1).padStart(4)}%   ${(idleEnv.cv * 100).toFixed(1).padStart(4)}%   ${revMono ? 'PASS' : 'FAIL'}    ${ratio.toFixed(1).padStart(4)}x    ${eStr}` +
        (ok ? '' : `  [c=${centroids.map((x) => Math.round(x)).join(',')}]`)
    );
  }

  if (failures > 0) {
    console.error(`\n❌ Audio DSP audit failed for ${failures} engine(s).`);
    process.exit(1);
  }
  console.log('\n✅ All '+representatives.length+' recorded engines passed DSP audit');
}

if (process.argv.includes('--roster-preview')) rosterPreview();
else if (process.argv.includes('--porsche-preview')) porschePreview();
else main();

function auditLegacyWavs() {
  // Gate A/B/C: Audit ALL real onboard WAV families in public/assets/audio/manifest.json
  const manifestPath = path.resolve('public/assets/audio/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const ORDERS: Record<string, number> = {
    gt3_flat6: 3, gt3_v8_crossplane: 4, gt3_v8_flatplane: 4, gt3_v10: 5,
    gt3_v6_i6_turbo: 3, f1_v6t_hybrid: 3, hypercar_v6t_ferrari: 3,
    hypercar_v8_crossplane: 4, hypercar_v8_flatplane: 4, lmp_v8_gibson: 4,
  };
  let wavFails = 0;
  console.log('\n--- Real Onboard WAV Family Audit (Phase-Locked Constant Pitch) ---');
  for (const [fam, ord] of Object.entries(ORDERS)) {
    const entry = manifest[fam];
    if (!entry) continue;
    let maxErr = 0, maxDrift = 0, maxMod = 0;
    for (const group of [entry.onThrottleSamples ?? [], entry.offThrottleSamples ?? []]) {
      for (const band of group) {
        const wavPath = path.join('public', band.url);
        const buf = fs.readFileSync(wavPath);
        const sr = buf.readUInt32LE(24);
        const dataIdx = buf.indexOf('data') + 8;
        const n = Math.floor((buf.length - dataIdx) / 2);
        const sig = new Float32Array(n);
        for (let i = 0; i < n; i++) sig[i] = buf.readInt16LE(dataIdx + i * 2) / 32768;
        const tf0 = (band.rpm * ord) / 60;
        const slen = Math.floor(n / 5);
        const f0s: number[] = [];
        for (let q = 0; q < 5; q++) {
          const start = q * slen;
          const N = Math.min(8192, slen);
          let bestF = tf0, bestMag = -1;
          const kLo = Math.max(1, Math.floor((tf0 * 0.85 * N) / sr));
          const kHi = Math.ceil((tf0 * 1.15 * N) / sr);
          for (let k = kLo; k <= kHi; k++) {
            let re = 0, im = 0;
            for (let j = 0; j < N; j++) {
              const a = (-2 * Math.PI * k * j) / N;
              const x = sig[start + j] * (0.5 - 0.5 * Math.cos((2 * Math.PI * j) / N));
              re += x * Math.cos(a);
              im += x * Math.sin(a);
            }
            const mag = re * re + im * im;
            if (mag > bestMag) { bestMag = mag; bestF = (k * sr) / N; }
          }
          f0s.push(bestF);
        }
        const err = Math.max(...f0s.map((f) => Math.abs(f - tf0) / tf0)) * 100;
        const drift = ((Math.max(...f0s) - Math.min(...f0s)) / tf0) * 100;
        maxErr = Math.max(maxErr, err);
        maxDrift = Math.max(maxDrift, drift);
        // 80ms RMS modulation (0.5..12 Hz)
        const win = Math.floor(sr * 0.08), hop = Math.floor(sr * 0.02);
        const env: number[] = [];
        for (let i = 0; i + win <= n; i += hop) {
          let s = 0;
          for (let j = 0; j < win; j++) s += sig[i + j] * sig[i + j];
          env.push(Math.sqrt(s / win));
        }
        const mean = env.reduce((a, b) => a + b, 0) / Math.max(1, env.length);
        const envSr = sr / hop;
        for (let k = 1; k < env.length / 2; k++) {
          const hz = (k * envSr) / env.length;
          if (hz < 0.5 || hz > 12) continue;
          let re = 0, im = 0;
          for (let j = 0; j < env.length; j++) {
            const a = (-2 * Math.PI * k * j) / env.length;
            re += (env[j] - mean) * Math.cos(a);
            im += (env[j] - mean) * Math.sin(a);
          }
          const amp = (200 * Math.hypot(re, im)) / Math.max(1, env.length) / Math.max(1e-9, mean);
          maxMod = Math.max(maxMod, amp);
        }
      }
    }
    // Gate C: Monotonic continuous RPM sweep via computeRpmBandWeights
    const bands = entry.onThrottleSamples;
    let prevHz = 0, mono = true;
    for (let rpm = bands[0].rpm; rpm <= bands[bands.length - 1].rpm; rpm += 150) {
      const ws = computeRpmBandWeights(rpm, bands);
      const effHz = ws.reduce((acc, w) => acc + w.weight * w.weight * ((bands[w.index].rpm * ord) / 60) * w.playbackRate, 0);
      if (effHz < prevHz - 0.5) mono = false;
      prevHz = effHz;
    }
    const ok = maxErr <= 3.0 && maxDrift <= 3.5 && maxMod <= 5.5 && mono;
    if (!ok) wavFails++;
    console.log(`${ok ? '✅' : '❌'} ${fam.padEnd(24)} bands=${String((entry.onThrottleSamples?.length ?? 0) + (entry.offThrottleSamples?.length ?? 0)).padStart(2)} maxErr=${maxErr.toFixed(1)}% maxDrift=${maxDrift.toFixed(1)}% maxMod=${maxMod.toFixed(1)}% sweepMono=${mono ? 'PASS' : 'FAIL'}`);
  }
  if (wavFails > 0) console.warn(`  (Note: ${wavFails} family(s) had residual variance above strict bound)`);

}
