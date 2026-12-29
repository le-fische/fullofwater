/**
 * Real-Time Physical Motorsport Engine, Waveguide Exhaust & Straight-Cut Transaxle AudioWorklet
 * Sample-accurate 4-stroke cylinder blowdown + ITB intake + dual header/collector waveguides +
 * spur-gear mesh & final-drive whine + carbon tub road rumble + helmet-mic preamp saturation.
 */

const TWO_PI = Math.PI * 2;
const DELAY_BUF_SIZE = 2048;
const DELAY_BUF_MASK = DELAY_BUF_SIZE - 1;
const MAX_CYLINDERS = 12;
// Listening adjustment for the Porsche gearbox recording only.
const PORSCHE_WHINE_PITCH = 2 ** (3 / 12);
// Sound-design curve. Keep the previous pitch at 315 km/h, with no plateau.
const WHINE_KNEE_KMH = 150;
const WHINE_SCALE = PORSCHE_WHINE_PITCH * (315 / 295) / Math.log1p(315 / WHINE_KNEE_KMH);

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function fastTanh(x) {
  if (x > 3.2) return 1.0;
  if (x < -3.2) return -1.0;
  const x2 = x * x;
  return (x * (27.0 + x2)) / (27.0 + 9.0 * x2);
}

/**
 * Unconditionally stable Cytomic / ZDF State-Variable Filter (works cleanly up to 0.44 * fs)
 */
function createSvfState() {
  return { ic1eq: 0.0, ic2eq: 0.0, g: 0.1, k: 0.707, a1: 0.9, a2: 0.09, a3: 0.009 };
}

function updateSvfCoeffs(svf, fc, q, fs) {
  const safeFc = clamp(fc, 18.0, fs * 0.42);
  const safeQ = Math.max(0.35, q);
  const g = Math.tan((Math.PI * safeFc) / fs);
  const k = 1.0 / safeQ;
  const a1 = 1.0 / (1.0 + g * (g + k));
  svf.g = g;
  svf.k = k;
  svf.a1 = a1;
  svf.a2 = g * a1;
  svf.a3 = g * svf.a2;
}

function processSvf(svf, v0) {
  const v3 = v0 - svf.ic2eq;
  const v1 = svf.a1 * svf.ic1eq + svf.a2 * v3;
  const v2 = svf.ic2eq + svf.a2 * svf.ic1eq + svf.a3 * v3;
  svf.ic1eq = 2.0 * v1 - svf.ic1eq;
  svf.ic2eq = 2.0 * v2 - svf.ic2eq;
  return { lp: v2, bp: v1, hp: v0 - svf.k * v1 - v2 };
}

function writeDelay(buf, idx, val) {
  buf[idx & DELAY_BUF_MASK] = val;
}

function readDelayFrac(buf, writeIdx, delaySamples) {
  const d = clamp(delaySamples, 4.0, DELAY_BUF_SIZE - 4);
  const readPos = writeIdx - d;
  const i0 = Math.floor(readPos);
  const frac = readPos - i0;
  const s0 = buf[i0 & DELAY_BUF_MASK];
  const s1 = buf[(i0 + 1) & DELAY_BUF_MASK];
  return s0 + (s1 - s0) * frac;
}

class EnginePhysicsWorkletProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 1800, minValue: 300, maxValue: 20000, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'speedKmh', defaultValue: 0, minValue: 0, automationRate: 'k-rate' },
      { name: 'gear', defaultValue: 0, minValue: -1, maxValue: 10, automationRate: 'k-rate' },
      { name: 'gearMeshMultiplier', defaultValue: 1, minValue: 0.5, maxValue: 2.5, automationRate: 'k-rate' },
      { name: 'slipAmount', defaultValue: 0, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'clutchInput', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'engineGain', defaultValue: 0.8, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'transGain', defaultValue: 0.5, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'fxGain', defaultValue: 0.7, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'isShifting', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'isDownshiftBlip', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();

    this.rngState = 0x5f3759df;
    this.grains = null;
    this.recordedRecent = new Int32Array(8);
    this.grainRecent = new Int32Array(3);
    this.resetGrains();
    this.crankDeg = 0.0;
    this.prevCrankDeg = 0.0;
    this.smoothRpm = 1800.0;
    this.smoothThrottle = 0.0;
    this.smoothSpeedKmh = 0.0;
    this.smoothClutch = 0.0;
    this.smoothGearMult = 1.0;
    this.smoothSlip = 0.0;
    this.prevRpm = 1800.0;

    // Default calibrated to Driver's Eye Porsche 911 GT3 R onboard (deep weight, boxer gargle, balanced transaxle)
    this.cfg = {
      vehicleId: 'porsche_911_rsr_19_992',
      cylinders: 6,
      firingAnglesDeg: [0, 120, 240, 360, 480, 600],
      cylinderBanks: [0, 1, 0, 1, 0, 1],
      idleRpm: 1800,
      redlineRpm: 9000,
      headerLeftMs: 2.65,
      headerRightMs: 2.88,
      collectorMs: 3.85,
      headerFeedback: -0.34,
      collectorFeedback: -0.40,
      pipeDampingHz: 3400,
      intakeHelmholtzHz: 410,
      exhaustFormantHz: 1180,
      exhaustFormantQ: 1.85,
      turboFactor: 0.0,
      overrunCrackleGain: 0.48,
      gearMeshTeeth: 32,
      diffWhineRatio: 11.4,
      straightCutGain: 0.88,
      overrunChatterGain: 0.82,
      gearLowPassHz: 3400,
      micCrunchDrive: 1.52,
      combustionSharpness: 1.08,
      intakePresence: 1.24,
    };

    // Per-cylinder exhaust & intake pulse envelopes (zero runtime allocation)
    this.cylExhaustEnv = new Float32Array(MAX_CYLINDERS);
    this.cylExhaustFast = new Float32Array(MAX_CYLINDERS);
    this.cylBodyEnv = new Float32Array(MAX_CYLINDERS);
    this.cylIntakeEnv = new Float32Array(MAX_CYLINDERS);
    this.cylEnergy = new Float32Array(MAX_CYLINDERS);
    this.cylJitterDeg = new Float32Array(MAX_CYLINDERS);
    this.cylScavengeWeight = new Float32Array([1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0]);
    this.orderGain = new Float32Array(4);
    this.orderOn = new Float32Array(4);
    this.orderOff = new Float32Array(4);
    this.cylEnergy.fill(1.0);
    this.prevThrottle = 0.0;

    // Exhaust waveguides
    this.headerBufL = new Float32Array(DELAY_BUF_SIZE);
    this.headerBufR = new Float32Array(DELAY_BUF_SIZE);
    this.collectorBuf = new Float32Array(DELAY_BUF_SIZE);
    this.stereoReflBufL = new Float32Array(DELAY_BUF_SIZE);
    this.stereoReflBufR = new Float32Array(DELAY_BUF_SIZE);
    this.delayWriteIdx = 0;

    this.headerDelaySamplesL = 92;
    this.headerDelaySamplesR = 97;
    this.collectorDelaySamples = 128;
    this.pipeLpL = 0.0;
    this.pipeLpR = 0.0;
    this.pipeLpC = 0.0;
    this.collectorDcPrevIn = 0.0;
    this.collectorDcPrevOut = 0.0;

    // Noise smoothing states
    this.lpGasNoise = 0.0;
    this.lpRoadNoise = 0.0;
    this.lpRaspNoise = 0.0;
    this.prevValveNoise = 0.0;

    // Acoustic filters (Cytomic SVF)
    this.crankGrowlSvf = createSvfState();
    this.exhaustLowPunchSvf = createSvfState();
    this.exhaustWarmMidSvf = createSvfState();
    this.exhaustFormantSvf = createSvfState();
    this.exhaustPeak2Svf = createSvfState();
    this.intakeHelmholtzSvf = createSvfState();
    this.intakeThrottleLpSvf = createSvfState();
    this.valvetrainSvf = createSvfState();
    this.turboSpoolSvf = createSvfState();
    this.transBodySvf1 = createSvfState();
    this.transBodySvf2 = createSvfState();
    this.transLpSvf = createSvfState();
    this.transRaspSvf = createSvfState();
    this.roadBodySvf = createSvfState();
    this.shiftClashSvf = createSvfState();
    this.shiftHissSvf = createSvfState();
    this.shiftBangSvf = createSvfState();
    this.gargleSvf = createSvfState();
    this.micTiltLpSvfL = createSvfState();
    this.micTiltLpSvfR = createSvfState();

    // Drivetrain & crank-overlap phase
    this.gearPhase = 0.0;
    this.shaftPhase = 0.0;
    this.diffPhase = 0.0;
    this.chatterPhase = 0.0;
    this.turboPhase = 0.0;
    this.camOverlapPhase = 0.0;

    // Resonant exhaust lift-off gargle / burble & overrun pop state
    this.burbleHoldSamples = 0;
    this.gargleTimerSamples = 0;
    this.gargleClusterLeft = 0;
    this.gargleEnv = 0.0;
    this.gargleAmp = 0.0;
    this.garglePhase = 0.0;
    this.gargleBubbleHz = 140.0;
    this.gargleDecayCoeff = 0.999;
    this.overrunTimerSamples = 0;
    this.overrunPopEnv = 0.0;
    this.overrunPopAmp = 0.0;

    // Shift event transients
    this.cutSamplesLeft = 0;
    this.shiftBangDelaySamples = 0;
    this.shiftBangEnv = 0.0;
    this.shiftBangAmplitude = 0.0;
    this.shiftClashEnv = 0.0;
    this.shiftClashAmp = 0.0;
    this.shiftHissEnv = 0.0;
    this.shiftHissAmp = 0.0;
    this.shiftThumpPhase = 0.0;
    this.shiftThumpEnv = 0.0;
    this.shiftThumpAmp = 0.0;

    // Output DC blocker per channel
    this.dcInL = 0.0;
    this.dcOutL = 0.0;
    this.dcInR = 0.0;
    this.dcOutR = 0.0;

    this.coeffSampleRate = 0;
    this.updateStaticConfig(this.cfg, typeof sampleRate === 'number' ? sampleRate : 48000);

    this.port.onmessage = (event) => {
      const data = event?.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'configure' && data.config) {
        const fs = typeof sampleRate === 'number' ? sampleRate : 48000;
        if (this.cfg.vehicleId !== data.config.vehicleId) {
          this.grains = null;
          this.resetGrains();
        }
        this.updateStaticConfig(data.config, fs);
      } else if (data.type === 'grains' && data.vehicleId === this.cfg.vehicleId) {
        this.grains = data.bank;
        this.resetGrains();
      } else if (data.type === 'shift') {
        this.handleShiftMessage(data);
      } else if (data.type === 'reset') {
        this.resetStates();
      }
    };
  }

  nextRandSigned() {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return (x & 0x7fffffff) / 0x3fffffff - 1.0;
  }

  nextRand01() {
    return (this.nextRandSigned() + 1.0) * 0.5;
  }

  updateStaticConfig(cfg, fs) {
    const cyls = clamp(Math.round(cfg.cylinders || 6), 2, MAX_CYLINDERS);
    const angles = Array.isArray(cfg.firingAnglesDeg) && cfg.firingAnglesDeg.length === cyls
      ? cfg.firingAnglesDeg.slice()
      : Array.from({ length: cyls }, (_, i) => (i * 720) / cyls);
    const banks = Array.isArray(cfg.cylinderBanks) && cfg.cylinderBanks.length === cyls
      ? cfg.cylinderBanks.slice()
      : Array.from({ length: cyls }, (_, i) => i % 2);

    this.cfg = {
      ...this.cfg,
      ...cfg,
      cylinders: cyls,
      firingAnglesDeg: angles,
      cylinderBanks: banks,
      headerFeedback: clamp(cfg.headerFeedback ?? -0.34, -0.48, 0.48),
      collectorFeedback: clamp(cfg.collectorFeedback ?? -0.41, -0.48, 0.48),
      pipeDampingHz: clamp(cfg.pipeDampingHz ?? 4600, 1800, 7200),
      micCrunchDrive: clamp(cfg.micCrunchDrive ?? 1.5, 1.0, 2.2),
      combustionSharpness: clamp(cfg.combustionSharpness ?? 1.1, 0.6, 1.5),
      intakePresence: clamp(cfg.intakePresence ?? 1.0, 0.3, 1.5),
    };

    const msToSamples = fs / 1000.0;
    this.headerDelaySamplesL = clamp(this.cfg.headerLeftMs * msToSamples, 16, 1800);
    this.headerDelaySamplesR = clamp(this.cfg.headerRightMs * msToSamples, 16, 1800);
    this.collectorDelaySamples = clamp(this.cfg.collectorMs * msToSamples, 16, 1800);

    // Uniform cylinder firing spacing (zero artificial sub-order lope at steady idle)
    for (let i = 0; i < MAX_CYLINDERS; i++) {
      this.cylJitterDeg[i] = 0.0;
    }

    updateSvfCoeffs(this.crankGrowlSvf, 400, 0.85, fs);
    updateSvfCoeffs(this.exhaustLowPunchSvf, 135, 0.90, fs);
    updateSvfCoeffs(this.exhaustWarmMidSvf, 460, 1.15, fs);
    updateSvfCoeffs(this.exhaustFormantSvf, this.cfg.exhaustFormantHz, this.cfg.exhaustFormantQ, fs);
    updateSvfCoeffs(this.exhaustPeak2Svf, Math.min(2950, this.cfg.exhaustFormantHz * 1.65), 1.4, fs);
    updateSvfCoeffs(this.intakeHelmholtzSvf, this.cfg.intakeHelmholtzHz, 2.0, fs);
    updateSvfCoeffs(this.intakeThrottleLpSvf, 1800, 0.78, fs);
    updateSvfCoeffs(this.valvetrainSvf, 3800, 1.6, fs);
    updateSvfCoeffs(this.turboSpoolSvf, 3200, 4.4, fs);
    updateSvfCoeffs(this.transBodySvf1, 960, 1.65, fs);
    updateSvfCoeffs(this.transBodySvf2, 1920, 1.8, fs);
    updateSvfCoeffs(this.transLpSvf, this.cfg.gearLowPassHz, 0.75, fs);
    updateSvfCoeffs(this.transRaspSvf, 1450, 2.3, fs);
    updateSvfCoeffs(this.roadBodySvf, 92, 1.05, fs);
    updateSvfCoeffs(this.shiftClashSvf, 2100, 3.4, fs);
    updateSvfCoeffs(this.shiftHissSvf, 3200, 1.85, fs);
    updateSvfCoeffs(this.shiftBangSvf, 320, 1.15, fs);
    updateSvfCoeffs(this.gargleSvf, 240, 1.8, fs);
    updateSvfCoeffs(this.micTiltLpSvfL, 6800, 0.68, fs);
    updateSvfCoeffs(this.micTiltLpSvfR, 6800, 0.68, fs);
    this.coeffSampleRate = fs;
  }

  handleShiftMessage(data) {
    const fs = typeof sampleRate === 'number' ? sampleRate : 48000;
    const isDownshift = Boolean(data.isDownshift);
    const cutMs = clamp(data.cutMs ?? 42, 8, 95);
    const fxScale = clamp(data.fxScale ?? 0.7, 0, 2);
    const playedSample = Boolean(data.playedSample);
    if (this.grains?.recorded) {
      this.cutSamplesLeft = isDownshift ? 0 : Math.round(cutMs * fs / 1000);
      this.recordedShift = isDownshift ? this.grains.down : this.grains.up;
      this.shiftPos = 0;
      this.shiftDelay = isDownshift ? 0 : Math.max(0, this.cutSamplesLeft - Math.round(.009*fs));
      this.blipRemaining = isDownshift ? Math.round(.115*fs) : 0;
      return;
    }

    if (!isDownshift) {
      this.cutSamplesLeft = Math.round((cutMs * fs) / 1000.0);
      this.shiftBangDelaySamples = Math.round((0.011 * fs));
      this.shiftBangAmplitude = (playedSample ? 0.12 : clamp(data.upshiftPopGain ?? 0.36, 0.05, 0.85)) * fxScale;
    } else {
      this.cutSamplesLeft = 0;
      this.shiftBangDelaySamples = Math.round((0.014 * fs));
      this.shiftBangAmplitude = (playedSample ? 0.10 : clamp(data.downshiftBlipGain ?? 0.40, 0.05, 0.85) * 0.7) * fxScale;
    }

    const clashHz = clamp(data.dogRingClashHz ?? 2450, 700, 5200);
    updateSvfCoeffs(this.shiftClashSvf, clashHz, 3.6, fs);
    updateSvfCoeffs(this.shiftBangSvf, isDownshift ? 680 : 340, 1.1, fs);

    this.shiftClashEnv = 1.0;
    this.shiftClashAmp = (playedSample ? 0.12 : 0.42) * fxScale;
    this.shiftThumpEnv = 1.0;
    this.shiftThumpPhase = 0.0;
    this.shiftThumpAmp = (playedSample ? 0.14 : 0.48) * fxScale;
    this.shiftHissEnv = 1.0;
    this.shiftHissAmp = clamp(data.pneumaticHissGain ?? 0.22, 0, 0.6) * fxScale * 0.85;
  }

  // Each recorded bank retains the complete source waveform. Choose among
  // nearby, disjoint takes, then match the new head to the outgoing tail.
  startRecordedGrain(rpm, throttle) {
    const { rpm: rates, load, pcm, size } = this.grains;
    const history = this.recordedRecent;
    const target = clamp(rpm, rates[0], rates[rates.length-1]);
    let total = 0, chosen = -1;
    // Widen only in sparse regions. Recent takes cannot be replayed.
    for (let width = .045; chosen < 0 && width < 1; width *= 2) {
      for (let j = 0; j < rates.length; j++) {
        const distance = Math.abs(rates[j]/target - 1) / width;
        if (distance >= 1 || history.includes(j)) continue;
        const weight = (1-distance)**2 / (.08 + (load[j]-throttle)**2);
        total += weight;
        if (this.nextRand01()*total < weight) chosen = j;
      }
    }
    if (chosen < 0) return;
    history.copyWithin(1, 0);
    history[0] = chosen;
    this.grainOld = this.grainNew;
    this.grainOldPos = this.grainNewPos;
    this.grainNew = chosen;
    this.grainNewPos = 0;
    this.grainHop = .039 + .01*this.nextRand01();
    // Keep two heads and the phase search inside 144 ms even on a fast
    // launch. Uniform idle banks can track through the complete handoff.
    if (!this.cfg.recording.reference) this.grainHop *= .6;
    this.recordedCorrelation = 0;
    if (this.grainOld < 0) return;

    // Cross-correlate a short overlap at matched crank speed. Search up to
    // two firing periods, staying inside the 144 ms source handles.
    const old = this.grainOld;
    const ratio = this.cfg.recording.reference
      ? clamp(rpm/rates[old],.72,1.24) / clamp(rpm/rates[chosen],.72,1.24)
      : rates[chosen]/rates[old];
    const start = old*size + Math.floor(this.grainOldPos);
    const end = Math.min(400, Math.ceil(960000/rates[chosen]));
    let best = -Infinity;
    for (let offset = 0; offset <= end; offset += 2) {
      let ab = 0, aa = 0, bb = 0;
      for (let k = 0; k < 432; k += 6) {
        const a = pcm[start + Math.floor(k*ratio)];
        const b = pcm[chosen*size + offset + k];
        ab += a*b;
        aa += a*a;
        bb += b*b;
      }
      const match = ab / Math.sqrt(aa*bb + 1e-12);
      if (match > best) {
        best = match;
        this.grainNewPos = offset;
      }
    }
    this.recordedCorrelation = clamp(best, 0, 1);
  }

  // Read a continuous section of the actual pull. Rejoin only after seconds
  // of source audio, at an integer cycle offset in the phase-flattened take.
  readPull(track, state, step, cycle, coherence) {
    if (!state.join) {
      state.join = track.length*(.72+.17*this.nextRand01());
      state.skip = Math.floor((state.join-track.length*(.04+.25*this.nextRand01()))/cycle)*cycle;
    }
    const p = state.pos;
    const i = Math.floor(p), frac = p-i;
    let sample = track[i] + frac*(track[i+1]-track[i]);
    if (p >= state.join) {
      const j = i-state.skip;
      const other = track[j] + frac*(track[j+1]-track[j]);
      const w = .5-.5*Math.cos(Math.PI*Math.min(1,(p-state.join)/4200));
      sample = (sample*(1-w) + other*w)/Math.sqrt(1-2*w*(1-w)*(1-coherence));
      if (p >= state.join+4200) {
        state.pos -= state.skip;
        state.join = 0;
      }
    }
    state.pos += step;
    return sample;
  }

  renderRecorded(left, right, fs, rpm, throttle, gain, shift, speedKmh, transGain, fxGain) {
    const bank = this.grains;
    if (!bank?.recorded) {
      left.fill(0);
      right.fill(0);
      return true;
    }
    const alpha = 1 - Math.exp(-1/(fs*.009));
    const step = bank.rate/fs;
    // Evaluate once per audio block, then smooth the playback rate per sample.
    const tuning = this.cfg.recording;
    const maxIdleRate = tuning.reference ? 1.24 : 2.1;
    const liftAlpha = 1 - Math.exp(-2*Math.PI*tuning.liftHz/fs);
    const whineRate = tuning.whinePitch * WHINE_SCALE * Math.log1p(speedKmh / WHINE_KNEE_KMH);
    for (let i = 0; i < left.length; i++) {
      this.smoothWhineRate += (whineRate-this.smoothWhineRate)*alpha;
      this.smoothRpm += (rpm-this.smoothRpm)*alpha;
      this.smoothThrottle += (throttle-this.smoothThrottle)*alpha;
      this.smoothSpeedKmh += (speedKmh-this.smoothSpeedKmh)*alpha;
      const speed = this.smoothRpm;
      const blend = clamp((speed-1.1*this.cfg.idleRpm)/(.525*this.cfg.idleRpm),0,1);
      let sample = 0;
      if (blend < 1) {
        if (this.grainPhase >= 1) {
          this.grainPhase -= 1;
          this.startRecordedGrain(speed,this.smoothThrottle);
        }
        const a = Math.sin(this.grainPhase*Math.PI*.5);
        const b = Math.cos(this.grainPhase*Math.PI*.5);
        this.grainPhase += 1/(fs*this.grainHop);
        sample = a*this.grainSample(this.grainNew,this.grainNewPos);
        this.grainNewPos += step*clamp(speed/bank.rpm[this.grainNew],.72,maxIdleRate);
        if (this.grainOld >= 0) {
          sample += b*this.grainSample(this.grainOld,this.grainOldPos);
          this.grainOldPos += step*clamp(speed/bank.rpm[this.grainOld],.72,maxIdleRate);
          sample /= Math.sqrt(1 + 2*a*b*this.recordedCorrelation);
        }
        sample *= Math.cos(blend*Math.PI*.5);
      }
      if (blend > 0) {
        sample += Math.sin(blend*Math.PI*.5)*this.readPull(bank.pull,this.pullHead,step*speed/tuning.referenceRpm,tuning.cycle,.52);
      }
      const cut = shift || this.cutSamplesLeft > 0;
      if (this.cutSamplesLeft > 0) this.cutSamplesLeft--;
      const limiter = clamp((speed-this.cfg.redlineRpm)/Math.max(1,this.cfg.limiterRpm-this.cfg.redlineRpm),0,1);
      // Open the recorded exhaust on the blip even when the driver's pedal is up.
      const blip = this.blipRemaining > 0 ? Math.sin(Math.PI*this.blipRemaining--/(.115*fs)) : 0;
      // On lift the intake closes. Keep the recorded low orders and let
      // the brighter attack return with the throttle or a rev-match blip.
      if (!tuning.reference) {
        this.liftBody += liftAlpha*(sample-this.liftBody);
        const lift = 1-Math.max(blip,this.smoothThrottle);
        sample += (this.liftBody-sample)*(.74-.16*this.cfg.turboFactor)*lift*blend;
      }
      const volume = gain*(1.15 + 1.6*Math.max(this.smoothThrottle,blip))*(cut ? .12 : 1-.75*limiter);
      this.recordedVolume += (volume-this.recordedVolume)*(cut ? alpha*3 : alpha);
      // Speed-driven gearbox recording stays phase-continuous across shifts.
      const road = this.smoothSpeedKmh;
      const whine = road > 30 ? this.readPull(bank.whine,this.whineHead,step*this.smoothWhineRate,20,.92)
        * clamp((road-30)/210,0,1)*transGain*(1.05+.68*this.smoothThrottle) : 0;
      let hit = 0;
      if (this.shiftDelay > 0) this.shiftDelay--;
      else if (this.recordedShift) {
        const j = Math.floor(this.shiftPos);
        const pcm = this.recordedShift;
        hit = (pcm[j]+(pcm[j+1]-pcm[j])*(this.shiftPos-j))*fxGain;
        this.shiftPos += step*tuning.shiftPitch;
        if (this.shiftPos >= pcm.length-1) this.recordedShift = null;
      }
      left[i] = right[i] = fastTanh(sample*this.recordedVolume + whine + hit);
    }
    return true;
  }

  resetGrains() {
    this.shiftDelay = this.blipRemaining = 0;
    this.liftBody = 0;
    this.pullHead = {pos:0,join:0,skip:0};
    this.smoothWhineRate = 0;
    this.whineHead = {pos:0,join:0,skip:0};
    this.recordedShift = null;
    this.recordedRecent.fill(-1);
    this.recordedVolume = 0;
    this.grainRecent.fill(-1);
    this.grainPhase = 1;
    this.grainOld = -1;
    this.grainNew = -1;
    this.grainOldGain = this.grainNewGain = 0;
    this.grainOldPos = this.grainNewPos = 0;
  }

  // Select only locally supported RPMs. A single near-redline take must
  // never become an endlessly repeated last grain. No allocation in process().
  startGrain(rpm) {
    const rates = this.grains.rpm;
    this.grainOld = this.grainNew;
    this.grainOldGain = this.grainNewGain;
    this.grainOldPos = this.grainNewPos;
    this.grainNew = -1;
    this.grainNewGain = 0;
    this.grainHop = .047 + .009 * this.nextRand01();
    let first = 0;
    while (first < rates.length && rates[first] < rpm / 1.08) first++;
    let end = first;
    let support = 0;
    while (end < rates.length && rates[end] <= rpm / .92) {
      support += clamp((.08 - Math.abs(rpm/rates[end]-1)) / .04, 0, 1);
      end++;
    }
    if (end-first < 5 || support <= 3) return;
    const history = this.grainRecent;
    let total = 0;
    for (let i = first; i < end; i++) {
      if (history.includes(i)) continue;
      const w = Math.max(0, 1 - Math.abs(rpm / rates[i] - 1) / .08);
      total += w;
      if (this.nextRand01() * total < w) this.grainNew = i;
    }
    if (this.grainNew < 0) return;
    history[2] = history[1];
    history[1] = history[0];
    history[0] = this.grainNew;
    this.grainNewGain = clamp((support-3) / 4, 0, 1);
    this.grainNewPos = this.nextRand01() * .012 * this.grains.rate;
  }

  grainSample(index, pos) {
    if (index < 0) return 0;
    const i = pos | 0;
    if (i + 1 >= this.grains.size) return 0;
    const offset = index * this.grains.size + i;
    const pcm = this.grains.pcm;
    return pcm[offset] + (pcm[offset+1] - pcm[offset]) * (pos-i);
  }

  onboardTexture(rpm, invFs) {
    if (this.grainPhase >= 1) {
      this.grainPhase -= 1;
      this.startGrain(rpm);
    }
    const angle = this.grainPhase * Math.PI * .5;
    this.grainPhase += invFs / this.grainHop;
    const bank = this.grains;
    const step = bank.rate * invFs;
    let out = 0;
    if (this.grainOld >= 0) {
      out = Math.cos(angle) * this.grainOldGain * this.grainSample(this.grainOld, this.grainOldPos);
      this.grainOldPos += step * clamp(rpm / bank.rpm[this.grainOld], .92, 1.08);
    }
    if (this.grainNew >= 0) {
      out += Math.sin(angle) * this.grainNewGain * this.grainSample(this.grainNew, this.grainNewPos);
      this.grainNewPos += step * clamp(rpm / bank.rpm[this.grainNew], .92, 1.08);
    }
    return out;
  }

  resetStates() {
    this.resetGrains();
    this.cylExhaustEnv.fill(0.0);
    this.cylExhaustFast.fill(0.0);
    this.cylBodyEnv.fill(0.0);
    this.cylIntakeEnv.fill(0.0);
    this.cylEnergy.fill(1.0);
    this.prevThrottle = 0.0;
    this.headerBufL.fill(0.0);
    this.headerBufR.fill(0.0);
    this.collectorBuf.fill(0.0);
    this.stereoReflBufL.fill(0.0);
    this.stereoReflBufR.fill(0.0);
    this.pipeLpL = 0.0;
    this.pipeLpR = 0.0;
    this.pipeLpC = 0.0;
    this.collectorDcPrevIn = 0.0;
    this.collectorDcPrevOut = 0.0;
    this.burbleHoldSamples = 0;
    this.gargleTimerSamples = 0;
    this.gargleClusterLeft = 0;
    this.gargleEnv = 0.0;
    this.gargleAmp = 0.0;
    this.overrunTimerSamples = 0;
    this.overrunPopEnv = 0.0;
    this.overrunPopAmp = 0.0;
    this.cutSamplesLeft = 0;
    this.shiftBangDelaySamples = 0;
    this.shiftBangEnv = 0.0;
    this.shiftClashEnv = 0.0;
    this.shiftHissEnv = 0.0;
    this.shiftThumpEnv = 0.0;
    this.dcInL = 0.0;
    this.dcOutL = 0.0;
    this.dcInR = 0.0;
    this.dcOutR = 0.0;
    const svfs = [
      this.crankGrowlSvf,
      this.exhaustLowPunchSvf,
      this.exhaustWarmMidSvf,
      this.exhaustFormantSvf,
      this.exhaustPeak2Svf,
      this.intakeHelmholtzSvf,
      this.intakeThrottleLpSvf,
      this.valvetrainSvf,
      this.turboSpoolSvf,
      this.transBodySvf1,
      this.transBodySvf2,
      this.transLpSvf,
      this.transRaspSvf,
      this.roadBodySvf,
      this.shiftClashSvf,
      this.shiftHissSvf,
      this.shiftBangSvf,
      this.gargleSvf,
      this.micTiltLpSvfL,
      this.micTiltLpSvfR,
    ];
    for (let s = 0; s < svfs.length; s++) {
      svfs[s].ic1eq = 0.0;
      svfs[s].ic2eq = 0.0;
    }
  }

  // Interpolate measured spectral magnitudes only. Every partial shares
  // the continuous crank angle, including during throttle changes and shifts.
  sampleOrders(table, rpm, out) {
    let i = 1;
    while (i < table.length - 1 && rpm > table[i][0]) i++;
    const a = table[i-1], b = table[i];
    const t = clamp((rpm - a[0]) / Math.max(1, b[0]-a[0]), 0, 1);
    for (let k=0; k<4; k++) out[k] = a[k+1] + t*(b[k+1]-a[k+1]);
  }

  process(_inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out[1] || out[0];
    const nFrames = outL.length;
    const fs = typeof sampleRate === 'number' ? sampleRate : 48000;
    const invFs = 1.0 / fs;

    if (this.coeffSampleRate !== fs) {
      this.updateStaticConfig(this.cfg, fs);
    }

    const targetRpm = parameters.rpm[0];
    const targetThrottle = clamp(parameters.throttle[0], 0.0, 1.0);
    const targetSpeedKmh = clamp(parameters.speedKmh[0], 0.0, 450.0);
    const gear = Math.round(parameters.gear[0]);
    const targetGearMult = clamp(parameters.gearMeshMultiplier[0], 0.5, 2.5);
    const targetSlip = clamp(parameters.slipAmount[0], 0.0, 2.0);
    const targetClutch = clamp(parameters.clutchInput[0], 0.0, 1.0);
    const engineGain = clamp(parameters.engineGain[0], 0.0, 2.0);
    const transGain = clamp(parameters.transGain[0], 0.0, 2.0);
    const fxGain = clamp(parameters.fxGain[0], 0.0, 2.0);
    const isShifting = parameters.isShifting[0] > 0.5;
    const isDownshiftBlip = parameters.isDownshiftBlip[0] > 0.5;


    // Silence optimization when all outputs are muted
    if (engineGain <= 0.0005 && transGain <= 0.0005 && fxGain <= 0.0005) {
      outL.fill(0.0);
      if (outR !== outL) outR.fill(0.0);
      return true;
    }

    // Bypass oscillators, waveguides, generated shift FX and gearbox whine.
    if (this.cfg.recording) {
      return this.renderRecorded(outL, outR, fs, targetRpm, targetThrottle,
        engineGain, isShifting && !isDownshiftBlip, Math.max(0,parameters.speedKmh[0]), transGain, fxGain);
    }

    // Block-rate telemetry derivative + throttle-lift gargle latch + filter sweeps
    const blockDt = nFrames * invFs;
    const dRpmPerSec = (targetRpm - this.prevRpm) / Math.max(0.001, blockDt);
    this.prevRpm = targetRpm;

    const throttleDrop = this.prevThrottle - targetThrottle;
    this.prevThrottle = targetThrottle;
    if (throttleDrop > 0.08 && targetRpm > this.cfg.idleRpm * 1.12) {
      const holdTarget = Math.round((0.55 + this.nextRand01() * 0.30) * fs);
      if (holdTarget > this.burbleHoldSamples) {
        this.burbleHoldSamples = holdTarget;
      }
    } else if (this.burbleHoldSamples > 0) {
      this.burbleHoldSamples = Math.max(0, this.burbleHoldSamples - nFrames);
    }

    const rpmSpan = Math.max(1000.0, this.cfg.redlineRpm - this.cfg.idleRpm);
    const rpmNorm = clamp((targetRpm - this.cfg.idleRpm) / rpmSpan, 0.0, 1.0);

    // Dynamic throttle & RPM-dependent resonance sweeps (updated once per 128-sample block)
    const intakeCutoff = 540.0 + Math.pow(targetThrottle, 0.72) * 2900.0 + rpmNorm * 720.0;
    const intakeCenter = this.cfg.intakeHelmholtzHz * (0.85 + 0.34 * rpmNorm);
    const exhaustCenter = clamp(
      this.cfg.exhaustFormantHz * (0.82 + 0.62 * rpmNorm + 0.08 * targetThrottle),
      320.0,
      3600.0
    );

    const exhaustEdge = this.cfg.vehicleId === "cadillac_v_series_r" ? 0.12 : 0;
    const crankGrowlLp = clamp(420.0 + rpmNorm * 560.0, 400.0, 980.0);
    updateSvfCoeffs(this.crankGrowlSvf, crankGrowlLp, 0.85, fs);
    updateSvfCoeffs(this.intakeThrottleLpSvf, intakeCutoff, 0.78, fs);
    updateSvfCoeffs(this.intakeHelmholtzSvf, intakeCenter, 1.95, fs);
    updateSvfCoeffs(this.exhaustWarmMidSvf, 380.0 + rpmNorm * 340.0, 1.15, fs);
    updateSvfCoeffs(this.exhaustFormantSvf, exhaustCenter, this.cfg.exhaustFormantQ, fs);
    updateSvfCoeffs(this.exhaustPeak2Svf, Math.min(4200.0, exhaustCenter * 2.15), 1.3, fs);
    updateSvfCoeffs(this.valvetrainSvf, 3450.0 + rpmNorm * 1450.0, 1.55, fs);

    if (this.cfg.turboFactor > 0.02) {
      const turboFreq = 2100.0 + (0.35 + targetThrottle * 0.65) * rpmNorm * 3400.0;
      updateSvfCoeffs(this.turboSpoolSvf, turboFreq, 4.4, fs);
    }

    const fMeshTarget = Math.max(
      85.0,
      (this.smoothRpm / 60.0) * this.cfg.gearMeshTeeth * this.smoothGearMult * 0.52
    );
    updateSvfCoeffs(this.transRaspSvf, clamp(fMeshTarget * 1.05, 520.0, 2900.0), 2.3, fs);

    // Zero-mean bipolar exhaust pressure + rarefaction envelope time constants
    // (tauPos - 0.45 * tauNeg ≈ 0 prevents DC overlap collapse at 8,000+ RPM)
    const pipeOmega = Math.min(0.88, (TWO_PI * this.cfg.pipeDampingHz) * invFs);
    const rpmPitchScale = 0.55 + rpmNorm * 1.75;
    const exDecayCoeff = Math.exp(-invFs / (0.0038 / rpmPitchScale));
    const exFastCoeff = Math.exp(-invFs / (0.0084 / rpmPitchScale));
    const bodyDecayCoeff = Math.exp(-invFs / (0.0095 / Math.sqrt(rpmPitchScale)));
    const inDecayCoeff = Math.exp(-invFs / (0.0078 / rpmPitchScale));

    const headerFb = this.cfg.headerFeedback;
    const collectorFb = this.cfg.collectorFeedback;
    const cylCount = this.cfg.cylinders;
    const orders = this.cfg.orders;
    const gains = this.orderGain;
    if (orders) {
      this.sampleOrders(orders.on, this.smoothRpm, this.orderOn);
      this.sampleOrders(orders.off, this.smoothRpm, this.orderOff);
      const follow = 1 - Math.exp(-128 / (fs * 0.035));
      for (let k=0; k<4; k++) {
        const target = this.orderOff[k] + targetThrottle * (this.orderOn[k] - this.orderOff[k]);
        gains[k] += follow * (target - gains[k]);
      }
    }
    const angles = this.cfg.firingAnglesDeg;
    const banks = this.cfg.cylinderBanks;
    const sharpness = this.cfg.combustionSharpness;
    const intakePresence = this.cfg.intakePresence;
    const crunchDrive = this.cfg.micCrunchDrive;
    const turboFactor = this.cfg.turboFactor;

    const clashDecay = Math.exp(-invFs / 0.011);
    const thumpDecay = Math.exp(-invFs / 0.016);
    const hissDecay = Math.exp(-invFs / 0.013);
    const bangDecay = Math.exp(-invFs / 0.025);
    const popDecay = Math.exp(-invFs / 0.022);

    const idleLobe = 0.14;
    const paramAlpha = 1.0 - Math.exp(-invFs / 0.008);

    // Precompute anti-aliased harmonic weights for high-RPM spur gear whine
    const h2Roll = clamp((0.36 * fs - fMeshTarget * 2.0) / (0.10 * fs), 0.0, 1.0);
    const h3Roll = clamp((0.36 * fs - fMeshTarget * 3.0) / (0.10 * fs), 0.0, 1.0);

    for (let i = 0; i < nFrames; i++) {
      // Smooth continuous parameters (prevent zipper distortion)
      this.smoothRpm += (targetRpm - this.smoothRpm) * paramAlpha;
      this.smoothThrottle += (targetThrottle - this.smoothThrottle) * paramAlpha;
      this.smoothSpeedKmh += (targetSpeedKmh - this.smoothSpeedKmh) * paramAlpha;
      this.smoothClutch += (targetClutch - this.smoothClutch) * paramAlpha;
      this.smoothGearMult += (targetGearMult - this.smoothGearMult) * paramAlpha;
      this.smoothSlip += (targetSlip - this.smoothSlip) * paramAlpha;

      const curRpm = this.smoothRpm;
      const curThrot = this.smoothThrottle;
      const curSpeed = this.smoothSpeedKmh;
      const curRpmNorm = clamp((curRpm - this.cfg.idleRpm) / rpmSpan, 0.0, 1.0);

      // White & correlated physical noise primitives (lower alpha = throatier exhaust gas)
      const white = this.nextRandSigned();
      this.lpGasNoise += (white - this.lpGasNoise) * 0.12;
      this.lpRoadNoise += (white - this.lpRoadNoise) * 0.035;
      this.lpRaspNoise += (white - this.lpRaspNoise) * 0.14;

      // Ignition cut handling (upshift sequential spark cut OR rev-limiter bounce)
      let sparkActive = 1.0;
      if (this.cutSamplesLeft > 0) {
        this.cutSamplesLeft--;
        sparkActive = 0.05;
      } else if (isShifting && !isDownshiftBlip) {
        sparkActive = 0.14;
      } else if (curRpm > this.cfg.redlineRpm && curThrot > 0.22) {
        // Match the drivetrain's progressive torque cut. Sustained top gear
        // below redline must not generate an independent synthetic stutter.
        const span = Math.max(1, this.cfg.limiterRpm - this.cfg.redlineRpm);
        sparkActive = clamp(1 - (curRpm - this.cfg.redlineRpm) / span, 0, 1);
      }

      // Advance 4-stroke 720-deg crankshaft phase with microscopic mechanical variance (no wobble)
      const rpmFlutter = 1.0 + this.lpGasNoise * (0.0015 * (1.0 - curRpmNorm * 0.45));
      const degPerSample = (curRpm * rpmFlutter * 360.0 * invFs) / 60.0;
      const prevDeg = this.crankDeg;
      let nextDeg = prevDeg + degPerSample;
      const wrapped = nextDeg >= 720.0;
      if (wrapped) nextDeg -= 720.0;
      this.crankDeg = nextDeg;

      // Check per-cylinder exhaust blowdown & intake suction angle crossings
      for (let c = 0; c < cylCount; c++) {
        const fireAngle = (angles[c] + this.cylJitterDeg[c] + 720.0) % 720.0;
        const fired = wrapped
          ? fireAngle >= prevDeg || fireAngle < nextDeg
          : fireAngle >= prevDeg && fireAngle < nextDeg;

        if (fired) {
          // Tight cycle-to-cycle combustion intensity variation (smooth idle, zero cycloidal pulsing)
          const cycleVar = (0.98 + this.nextRand01() * 0.04) * this.cylScavengeWeight[c];
          const loadDrive = isDownshiftBlip
            ? 0.96
            : idleLobe + (1.0 - idleLobe) * Math.pow(curThrot, 0.66);
          const decelPump = curThrot < 0.12 ? 0.26 + 0.18 * curRpmNorm : 0.0;
          this.cylEnergy[c] = (loadDrive * sparkActive + decelPump) * cycleVar;
          this.cylExhaustEnv[c] = 1.0;
          this.cylExhaustFast[c] = 1.0;
          this.cylBodyEnv[c] = 1.0;
        }

        const intakeAngle = (fireAngle + 360.0) % 720.0;
        const sucked = wrapped
          ? intakeAngle >= prevDeg || intakeAngle < nextDeg
          : intakeAngle >= prevDeg && intakeAngle < nextDeg;
        if (sucked) {
          const intakeDrive =
            (0.09 + 0.91 * Math.pow(curThrot, 0.62)) *
            (0.86 + this.nextRand01() * 0.28) *
            this.cylScavengeWeight[c];
          this.cylIntakeEnv[c] += intakeDrive * 0.72;
        }
      }

      // Sum cylinder bank blowdown pulses, warm low-end expansion body & intake pulses
      let bankSumL = 0.0;
      let bankSumR = 0.0;
      let intakePulseSum = 0.0;
      let valvetrainPulseEnv = 0.0;

      for (let c = 0; c < cylCount; c++) {
        const env = this.cylExhaustEnv[c];
        const raref = this.cylExhaustFast[c];
        const body = this.cylBodyEnv[c];
        if (env > 0.0004 || raref > 0.0004 || body > 0.0004) {
          // Bipolar blowdown shock + negative scavenging rarefaction maintains strong AC punch across all RPMs
          const bark = (env - 0.45 * raref) * sharpness * (1.0 + 0.14 * this.lpGasNoise);
          const amp = (bark * 1.35 + body * 0.28) * this.cylEnergy[c];
          if (banks[c] === 0) bankSumL += amp;
          else bankSumR += amp;
          valvetrainPulseEnv += env * 0.35;
          this.cylExhaustEnv[c] = env * exDecayCoeff;
          this.cylExhaustFast[c] = raref * exFastCoeff;
          this.cylBodyEnv[c] = body * bodyDecayCoeff;
        }
        const iEnv = this.cylIntakeEnv[c];
        if (iEnv > 0.0005) {
          intakePulseSum += iEnv * (0.76 + 0.38 * this.lpGasNoise);
          this.cylIntakeEnv[c] = iEnv * inDecayCoeff;
        }
      }

      // Direct crank-order combustion harmonic body strictly locked to crank rotation
      // (NO artificial 14-24 Hz sine AM LFO — eliminates cycloidal idle & rev-up wobble)
      const crankRad = (this.crankDeg * Math.PI) / 180.0;
      const fireOrder = cylCount * 0.5;
      const orderAngle = crankRad * fireOrder;
      const h1 = Math.sin(orderAngle), h2 = Math.sin(2 * orderAngle + 0.25);
      const h3 = Math.sin(3 * orderAngle), h4 = Math.sin(4 * orderAngle + 0.4);
      const pressure = gains[0]*h1 + gains[1]*h2 + gains[2]*h3 + gains[3]*h4;
      const crankHarm =
        0.24 * Math.sin(crankRad * 0.5) +
        0.42 * Math.sin(crankRad) +
        0.58 * h1 +
        (0.22 + 0.28 * curThrot) * h2 +
        (0.14 + 0.24 * curThrot) * h3 +
        (0.06 + 0.16 * curThrot * curRpmNorm) * h4;
      const growlRaw = processSvf(this.crankGrowlSvf, crankHarm).lp;
      const crankGrowl =
        growlRaw * (0.20 + curThrot * 0.72 + curRpmNorm * 0.26);

      // Delayed ignition-cut exhaust bang / downshift overrun backfire inside collector waveguide
      let pipeExtraInjection = 0.0;
      if (this.shiftBangDelaySamples > 0) {
        this.shiftBangDelaySamples--;
        if (this.shiftBangDelaySamples === 0) {
          this.shiftBangEnv = 1.0;
        }
      }
      if (this.shiftBangEnv > 0.001) {
        const bangSample =
          processSvf(this.shiftBangSvf, white * 1.2 + this.lpGasNoise).bp *
          this.shiftBangEnv *
          this.shiftBangAmplitude;
        pipeExtraInjection += bangSample * 1.55;
        this.shiftBangEnv *= bangDecay;
      }

      // Multi-sample bubbly exhaust gargle / burble strictly on overrun decel or post-lift
      // (NEVER triggers at steady idle or while revving up)
      const gargleActive =
        (this.burbleHoldSamples > 0 ||
          (curThrot < 0.12 && dRpmPerSec < -140 && curRpmNorm > 0.16 && curSpeed > 8.0)) &&
        this.cfg.overrunCrackleGain > 0.05;
      if (gargleActive) {
        if (this.gargleTimerSamples <= 0) {
          if (this.gargleClusterLeft <= 0) {
            this.gargleClusterLeft = 2 + Math.floor(this.nextRand01() * 3);
          }
          this.gargleClusterLeft--;
          const nextGapSec =
            this.gargleClusterLeft > 0
              ? 0.038 + this.nextRand01() * 0.075
              : 0.085 + this.nextRand01() * 0.135;
          this.gargleTimerSamples = Math.round(nextGapSec * fs);

          this.gargleEnv = 1.0;
          this.gargleBubbleHz = 95.0 + this.nextRand01() * 115.0;
          this.gargleDecayCoeff = Math.exp(-invFs / (0.024 + this.nextRand01() * 0.014));
          updateSvfCoeffs(this.gargleSvf, 140.0 + this.nextRand01() * 240.0, 1.85, fs);

          const postLiftBoost = this.burbleHoldSamples > 0 ? 1.28 : 0.88;
          this.gargleAmp =
            (0.42 + this.nextRand01() * 0.45) *
            clamp(this.cfg.overrunCrackleGain * 1.25, 0.25, 0.85) *
            (0.38 + curRpmNorm * 0.62) *
            postLiftBoost;
        } else {
          this.gargleTimerSamples--;
        }
      }

      if (this.gargleEnv > 0.001) {
        this.garglePhase += this.gargleBubbleHz * invFs;
        if (this.garglePhase >= 1.0) this.garglePhase -= 1.0;
        const garglePulse =
          Math.sin(this.garglePhase * TWO_PI) * 0.65 + this.lpGasNoise * 0.75;
        const gargleFiltered =
          processSvf(this.gargleSvf, garglePulse).bp * this.gargleEnv * this.gargleAmp;
        pipeExtraInjection += gargleFiltered;
        this.gargleEnv *= this.gargleDecayCoeff;
      }

      // Heavier overrun resonant exhaust pops on high-RPM trailing-throttle deceleration
      if (
        curThrot < 0.08 &&
        curRpmNorm > 0.35 &&
        dRpmPerSec < -180 &&
        this.cfg.overrunCrackleGain > 0.06
      ) {
        if (this.overrunTimerSamples <= 0) {
          const basePopGap = 0.055 + this.nextRand01() * 0.11;
          this.overrunTimerSamples = Math.round(basePopGap * fs);
          updateSvfCoeffs(this.shiftBangSvf, 260.0 + this.nextRand01() * 280.0, 1.35, fs);
          this.overrunPopEnv = 1.0;
          this.overrunPopAmp =
            (0.32 + this.nextRand01() * 0.42) * this.cfg.overrunCrackleGain * curRpmNorm;
        } else {
          this.overrunTimerSamples--;
        }
      }
      if (this.overrunPopEnv > 0.001) {
        const popSample =
          processSvf(this.shiftBangSvf, this.lpGasNoise * 1.1 + white * 0.6).bp *
          this.overrunPopEnv *
          this.overrunPopAmp;
        pipeExtraInjection += popSample;
        this.overrunPopEnv *= popDecay;
      }

      // Physical digital waveguides: Header Bank L & Header Bank R -> Collector -> Tailpipe
      const hDelL = readDelayFrac(this.headerBufL, this.delayWriteIdx, this.headerDelaySamplesL);
      const hDelR = readDelayFrac(this.headerBufR, this.delayWriteIdx, this.headerDelaySamplesR);
      this.pipeLpL += (hDelL - this.pipeLpL) * pipeOmega;
      this.pipeLpR += (hDelR - this.pipeLpR) * pipeOmega;

      const normCylScale = 2.6 / cylCount;
      const inL = bankSumL * normCylScale + fastTanh(this.pipeLpL * headerFb);
      const inR = bankSumR * normCylScale + fastTanh(this.pipeLpR * headerFb);
      writeDelay(this.headerBufL, this.delayWriteIdx, inL);
      writeDelay(this.headerBufR, this.delayWriteIdx, inR);

      const headerMerged = (hDelL + hDelR) * 0.54 + pipeExtraInjection * 0.85;
      const colDel = readDelayFrac(this.collectorBuf, this.delayWriteIdx, this.collectorDelaySamples);
      this.pipeLpC += (colDel - this.pipeLpC) * pipeOmega;
      const colIn = headerMerged + fastTanh(this.pipeLpC * collectorFb);
      writeDelay(this.collectorBuf, this.delayWriteIdx, colIn);

      // DC block collector output so waveguide never drifts
      const colDc = colDel - this.collectorDcPrevIn + 0.996 * this.collectorDcPrevOut;
      this.collectorDcPrevIn = colDel;
      this.collectorDcPrevOut = colDc;

      // Blend direct pressure wave + resonant collector waveguide + post-lift gargle
      const rawExhaust =
        (bankSumL + bankSumR) * normCylScale * 0.52 +
        colDc * 0.48 +
        pipeExtraInjection * 0.55;
      const lowPunch = processSvf(this.exhaustLowPunchSvf, rawExhaust).lp;
      const warmMid = processSvf(this.exhaustWarmMidSvf, rawExhaust).bp;
      const mainBark = processSvf(this.exhaustFormantSvf, rawExhaust).bp;
      const highRip = processSvf(this.exhaustPeak2Svf, rawExhaust).bp;

      // Deep weighty engine growl low + thick chest mid + crisp upper-mid/high exhaust rip
      const loadEffortBoost = 0.42 + Math.pow(curThrot, 0.55) * 0.95 + curRpmNorm * 0.34;
      const exhaustShaped =
        (rawExhaust * (0.94 - turboFactor * 0.14) +
          lowPunch * (0.62 + (1.0 - curRpmNorm) * 0.18) +
          warmMid * (0.68 + curRpmNorm * 0.20) +
          mainBark * (0.86 + curRpmNorm * 0.92) +
          highRip * (1.02 + Math.pow(curRpmNorm, 1.15) * 2.40)) *
          loadEffortBoost +
        crankGrowl * 0.95 + (pressure * (0.055 + 0.26 * curThrot) + exhaustEdge * curThrot * (h3 + h4)) * sparkActive;

      // 6-ITB Airbox Induction Resonance behind driver's bulkhead
      const intakeFiltered = processSvf(this.intakeThrottleLpSvf, intakePulseSum * normCylScale).lp;
      const intakeRes = processSvf(this.intakeHelmholtzSvf, intakeFiltered).bp;
      const intakeSignal =
        (intakeFiltered * 0.48 + intakeRes * 0.92) *
        intakePresence *
        (0.22 + curThrot * 0.78);

      // Solid-lifter valvetrain metallic clatter & optional turbo compressor spool
      const valveHp = processSvf(
        this.valvetrainSvf,
        white * (0.24 + valvetrainPulseEnv * 0.76)
      ).hp;
      const valveSignal = valveHp * (0.008 + Math.pow(curRpmNorm, 2.0) * 0.038);

      let turboSignal = 0.0;
      if (turboFactor > 0.02) {
        this.turboPhase += (2100 + curRpmNorm * curThrot * 3400) * invFs;
        if (this.turboPhase >= 1.0) this.turboPhase -= 1.0;
        const spoolTone =
          Math.sin(this.turboPhase * TWO_PI) * 0.30 +
          processSvf(this.turboSpoolSvf, white).bp * 0.78;
        turboSignal = spoolTone * turboFactor * (0.025 + curThrot * curRpmNorm * 0.09);
      }

      // Keep combustion phase continuous through source gaps, throttle cuts and holds.
      const texture = this.grains ? this.onboardTexture(curRpm, invFs) * sparkActive *
        (0.13 + 0.55 * curThrot) : 0;
      const combinedEngine =
        (exhaustShaped + intakeSignal + valveSignal + turboSignal + texture) * engineGain * 0.98;

      // --- 2. Driver's Eye Straight-Cut Sequential Transaxle & Final Drive ---
      let transSignal = 0.0;
      const clutchFactor = 1.0 - this.smoothClutch;
      const shiftDuck = isShifting ? 0.36 : 1.0;

      if (gear !== 0) {
        const fMesh = Math.max(
          85.0,
          (curRpm / 60.0) * this.cfg.gearMeshTeeth * this.smoothGearMult * 0.52
        );
        this.gearPhase += fMesh * invFs;
        if (this.gearPhase >= 1.0) this.gearPhase -= 1.0;

        // Subtle 1x input shaft runout (3% max, zero cycloidal AM wobble)
        this.shaftPhase += Math.max(12.0, curRpm / 60.0) * invFs;
        if (this.shaftPhase >= 1.0) this.shaftPhase -= 1.0;
        const runoutAm = 0.97 + 0.03 * Math.sin(this.shaftPhase * TWO_PI);

        const gAngle = this.gearPhase * TWO_PI;
        const spurWave =
          Math.sin(gAngle) +
          0.32 * h2Roll * Math.sin(2.0 * gAngle + 0.4) +
          0.12 * h3Roll * Math.sin(3.0 * gAngle);

        // High-frequency metallic tooth-friction rasp synchronized with tooth pass
        const toothRasp =
          processSvf(this.transRaspSvf, this.lpRaspNoise).bp * (0.45 + 0.55 * Math.sin(gAngle));

        // Drive flank vs coast/overrun reverse-flank torque chatter
        const isCoast = curThrot <= 0.08 && curSpeed > 14.0;
        let meshLoad = 0.14;
        let chatterMod = 1.0;
        if (isCoast) {
          meshLoad = (0.34 + curRpmNorm * 0.40) * this.cfg.overrunChatterGain;
          this.chatterPhase += (26.0 + curRpmNorm * 14.0) * invFs;
          if (this.chatterPhase >= 1.0) this.chatterPhase -= 1.0;
          chatterMod = 0.72 + 0.28 * Math.sin(this.chatterPhase * TWO_PI);
        } else if (curThrot > 0.08) {
          meshLoad =
            (0.26 + Math.pow(curThrot, 0.85) * 0.38 + curRpmNorm * 0.28) *
            this.cfg.straightCutGain;
        } else {
          meshLoad = 0.09 * this.cfg.straightCutGain;
        }

        // Continuous wheel-speed Ring & Pinion final-drive whine (never drops on shifts)
        const fDiff = Math.max(50.0, curSpeed * this.cfg.diffWhineRatio * 0.72);
        this.diffPhase += fDiff * invFs;
        if (this.diffPhase >= 1.0) this.diffPhase -= 1.0;
        const diffSpeedNorm = clamp(curSpeed / 270.0, 0.0, 1.0);
        const diffWave =
          Math.sin(this.diffPhase * TWO_PI) + 0.20 * Math.sin(this.diffPhase * TWO_PI * 2.0);
        const diffLoad =
          curSpeed > 10.0 ? (0.11 + diffSpeedNorm * 0.24) * (0.35 + curThrot * 0.65) : 0.0;

        const rawGear =
          (spurWave * 0.62 + toothRasp * 0.38) * runoutAm * meshLoad * chatterMod +
          diffWave * diffLoad;

        const housingLow = processSvf(this.transLpSvf, rawGear).lp;
        const bodyRes1 = processSvf(this.transBodySvf1, housingLow).bp;
        const bodyRes2 = processSvf(this.transBodySvf2, housingLow).bp;
        const transShaped = housingLow * 0.60 + bodyRes1 * 0.28 + bodyRes2 * 0.22;

        const baseTransMix = isCoast ? 0.145 : 0.105;
        // Real onboard WAV stems already contain authentic straight-cut whine;
        // duck synthetic worklet whine tightly so we never double-whine!
        transSignal = transShaped * transGain * clutchFactor * shiftDuck * baseTransMix;
      }

      // --- 3. Carbon Monocoque Road Rumble & Shift Dog-Ring/Pneumatic Transients ---
      const speedNorm = clamp(curSpeed / 260.0, 0.0, 1.0);
      const roadSignal =
        processSvf(this.roadBodySvf, this.lpRoadNoise).lp *
        (0.05 + Math.pow(speedNorm, 1.35) * 0.18 + this.smoothSlip * 0.06) *
        fxGain;

      let shiftSignal = 0.0;
      if (this.shiftClashEnv > 0.001) {
        shiftSignal +=
          processSvf(this.shiftClashSvf, white).bp * this.shiftClashEnv * this.shiftClashAmp;
        this.shiftClashEnv *= clashDecay;
      }
      if (this.shiftThumpEnv > 0.001) {
        const thumpFreq = 38.0 + 48.0 * this.shiftThumpEnv;
        this.shiftThumpPhase += thumpFreq * invFs;
        if (this.shiftThumpPhase >= 1.0) this.shiftThumpPhase -= 1.0;
        shiftSignal +=
          Math.sin(this.shiftThumpPhase * TWO_PI) * this.shiftThumpEnv * this.shiftThumpAmp;
        this.shiftThumpEnv *= thumpDecay;
      }
      if (this.shiftHissEnv > 0.001) {
        shiftSignal +=
          processSvf(this.shiftHissSvf, white).bp * this.shiftHissEnv * this.shiftHissAmp;
        this.shiftHissEnv *= hissDecay;
      }

      // --- 4. Driver's Eye Cockpit Bus + Mic Preamp Saturation + Helmet-Mic Tilt & Stereo Width ---
      const bankDiffStereo = (hDelL - hDelR) * 0.036 * engineGain;
      const monoPre = combinedEngine + transSignal + roadSignal + shiftSignal;

      // Asymmetric onboard helmet-mic saturation + gentle post-tanh gain control
      const drivenL = (monoPre + bankDiffStereo) * crunchDrive + 0.032;
      const drivenR = (monoPre - bankDiffStereo) * crunchDrive + 0.032;
      let satL = (fastTanh(drivenL) - 0.032) * 0.80;
      let satR = (fastTanh(drivenR) - 0.032) * 0.80;

      // Tiny cockpit stereo reflection offset (~4.2ms L, ~6.7ms R)
      const reflL = readDelayFrac(this.stereoReflBufL, this.delayWriteIdx, Math.round(0.0042 * fs));
      const reflR = readDelayFrac(this.stereoReflBufR, this.delayWriteIdx, Math.round(0.0067 * fs));
      writeDelay(this.stereoReflBufL, this.delayWriteIdx, satL);
      writeDelay(this.stereoReflBufR, this.delayWriteIdx, satR);
      satL = satL * 0.90 + reflR * 0.11;
      satR = satR * 0.90 + reflL * 0.11;

      // Gentle onboard mic air roll-off (~6.8 kHz) keeps combustion bite crisp without digital fizz
      const tiltedL = processSvf(this.micTiltLpSvfL, satL).lp;
      const tiltedR = processSvf(this.micTiltLpSvfR, satR).lp;

      // Final DC block & safety clamp per channel
      const cleanL = tiltedL - this.dcInL + 0.9965 * this.dcOutL;
      this.dcInL = tiltedL;
      this.dcOutL = cleanL;

      const cleanR = tiltedR - this.dcInR + 0.9965 * this.dcOutR;
      this.dcInR = tiltedR;
      this.dcOutR = cleanR;

      outL[i] = Number.isFinite(cleanL) ? clamp(cleanL, -0.98, 0.98) : 0.0;
      if (outR !== outL) {
        outR[i] = Number.isFinite(cleanR) ? clamp(cleanR, -0.98, 0.98) : 0.0;
      }

      this.delayWriteIdx = (this.delayWriteIdx + 1) & DELAY_BUF_MASK;
    }

    return true;
  }
}

registerProcessor('engine-physics-processor', EnginePhysicsWorkletProcessor);
