import { clamp } from '../../common/math';
import {
  RpmSampleBand,
  VehicleAudioManifest,
  computeRpmBandWeights,
} from '../../common/vehicle-audio';
import { VehicleAudioProfile, VehicleCatalogEntry } from '../../common/vehicle-registry';
import { AudioSampleManager, VehicleClassId } from './sample-manager';

export interface AudioSettings {
  masterVolume: number;        // 0.0 to 1.0 (default: 0.60)
  engineVolume: number;        // 0.0 to 1.0 (default: 0.80)
  transmissionVolume: number;  // 0.0 to 1.0 (default: 0.50)
  effectsVolume: number;       // 0.0 to 1.0 (default: 0.70)
  isMuted: boolean;            // true = fully muted (default: false)
}

interface SampleLoopVoice {
  band: RpmSampleBand;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export class EngineAudioSynth {
  private ctx: AudioContext | null = null;
  private isStarted = false;
  private isIgnited = false;
  private isStartingSequence = false;
  private ignitionEndTime = 0;
  private lastGear = 0;
  private lastRpm = 0;
  private lastThrottle = 0;
  private lastUpdateSec = 0;
  private lastRevBurstSec = -10;

  // Audio Mixer & User Volume Settings
  private settings: AudioSettings = this.loadSavedSettings();

  // Per-vehicle sample & manifest manager
  private sampleMgr = new AudioSampleManager();
  private audioProfile: VehicleAudioProfile | null = null;

  // Engine combustion oscillators & per-car acoustic formant filters
  private fundamentalOsc: OscillatorNode | null = null;
  private harmonicOsc1: OscillatorNode | null = null;
  private harmonicOsc2: OscillatorNode | null = null;
  private harmonicGain0: GainNode | null = null;
  private harmonicGain1: GainNode | null = null;
  private harmonicGain2: GainNode | null = null;
  private subBassOsc: OscillatorNode | null = null;
  private distortionNode: WaveShaperNode | null = null;
  private engineFormantFilter: BiquadFilterNode | null = null;

  private subBassGain: GainNode | null = null;
  private engineGain: GainNode | null = null;

  // Dedicated rev-up intake & rev-down decel overrun buses
  private revUpOsc: OscillatorNode | null = null;
  private revUpFilter: BiquadFilterNode | null = null;
  private revUpGain: GainNode | null = null;

  private revDownNoise: AudioBufferSourceNode | null = null;
  private revDownFilter: BiquadFilterNode | null = null;
  private revDownGain: GainNode | null = null;

  // Multi-RPM looped onboard sample voices (populated dynamically when stems exist)
  private onThrottleVoices: SampleLoopVoice[] = [];
  private offThrottleVoices: SampleLoopVoice[] = [];
  private sampleBankGain: GainNode | null = null;

  // Straight-cut transmission whine nodes (spur gear tooth meshing)
  private gearMeshOsc: OscillatorNode | null = null;
  private gearMeshHarmonicOsc: OscillatorNode | null = null;
  private gearMeshFilter: BiquadFilterNode | null = null;
  private gearMeshLowPass: BiquadFilterNode | null = null;
  private gearMeshNotch: BiquadFilterNode | null = null;
  private gearMeshGain: GainNode | null = null;
  private overrunLfo: OscillatorNode | null = null;
  private overrunTremoloGain: GainNode | null = null;

  // Driveshaft & differential final drive whine nodes
  private diffWhineOsc: OscillatorNode | null = null;
  private diffWhineFilter: BiquadFilterNode | null = null;
  private diffWhineGain: GainNode | null = null;

  // Dedicated hybrid / battery electric MGU motor channel (LMH, LMDh, F1)
  private hybridOsc: OscillatorNode | null = null;
  private hybridFilter: BiquadFilterNode | null = null;
  private hybridGain: GainNode | null = null;

  // Tire squeal nodes
  private tireNoiseNode: AudioBufferSourceNode | null = null;
  private tireFilterNode: BiquadFilterNode | null = null;
  private tireGain: GainNode | null = null;

  // Aerodynamic wind noise nodes
  private windNoiseNode: AudioBufferSourceNode | null = null;
  private windFilterNode: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Master output bus with DynamicsCompressor brickwall limiter
  private masterGain: GainNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;

  constructor() {
    this.sampleMgr.onManifestUpdated = (manifest) => {
      this.applyManifestToNodes(manifest);
    };
  }

  setVehicleClass(classId: VehicleClassId): void {
    this.sampleMgr.setVehicleClass(classId);
  }

  setVehicleProfile(entry: VehicleCatalogEntry): void {
    this.sampleMgr.setVehicleEntry(entry);
    this.audioProfile = entry.audioProfile;
    this.applyManifestToNodes(this.sampleMgr.getManifest());
  }

  getManifest(): VehicleAudioManifest {
    return this.sampleMgr.getManifest();
  }

  async init(): Promise<void> {
    if (this.isStarted) {
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.sampleMgr.setContext(this.ctx);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.settings.isMuted ? 0.0 : this.settings.masterVolume;

    // Master Output Dynamics Compressor / Brickwall Limiter
    this.masterCompressor = this.ctx.createDynamicsCompressor();
    this.masterCompressor.threshold.value = -6;
    this.masterCompressor.knee.value = 12;
    this.masterCompressor.ratio.value = 8;
    this.masterCompressor.attack.value = 0.003;
    this.masterCompressor.release.value = 0.15;

    this.masterGain.connect(this.masterCompressor);
    this.masterCompressor.connect(this.ctx.destination);

    this.setupEngineSound();
    this.setupRevTransientChannels();
    this.setupTransmissionSound();
    this.setupHybridSound();
    this.setupTireSound();
    this.setupWindSound();
    this.applyManifestToNodes(this.sampleMgr.getManifest());

    this.isStarted = true;
  }

  private applyManifestToNodes(manifest: VehicleAudioManifest): void {
    if (!this.ctx) return;
    const fb = manifest.engine.fallback;

    if (this.distortionNode) {
      this.distortionNode.curve = this.makeDistortionCurve(
        fb.waveshaperDrive
      ) as unknown as Float32Array<ArrayBuffer>;
    }
    if (this.engineFormantFilter) {
      this.engineFormantFilter.frequency.setTargetAtTime(fb.formantHz, this.ctx.currentTime, 0.05);
      this.engineFormantFilter.Q.setTargetAtTime(fb.formantQ, this.ctx.currentTime, 0.05);
    }
    if (this.harmonicGain0 && this.harmonicGain1 && this.harmonicGain2) {
      this.harmonicGain0.gain.setTargetAtTime(fb.harmonicWeights[0], this.ctx.currentTime, 0.04);
      this.harmonicGain1.gain.setTargetAtTime(fb.harmonicWeights[1], this.ctx.currentTime, 0.04);
      this.harmonicGain2.gain.setTargetAtTime(fb.harmonicWeights[2], this.ctx.currentTime, 0.04);
    }
    if (this.revUpFilter) {
      this.revUpFilter.frequency.setTargetAtTime(fb.intakeResonanceHz, this.ctx.currentTime, 0.05);
    }
    if (this.gearMeshLowPass) {
      this.gearMeshLowPass.frequency.setTargetAtTime(
        manifest.drivetrain.lowPassCutoffHz,
        this.ctx.currentTime,
        0.05
      );
    }
    if (this.hybridFilter) {
      this.hybridFilter.frequency.setTargetAtTime(
        manifest.hybrid.baseFreqHz * 1.4,
        this.ctx.currentTime,
        0.05
      );
    }

    this.rebuildSampleLoopBanks();
  }

  private teardownSampleVoices(voices: SampleLoopVoice[]): void {
    for (const v of voices) {
      try {
        v.source.stop();
      } catch {
        // Ignore already stopped source
      }
      try {
        v.source.disconnect();
        v.gain.disconnect();
      } catch {
        // Ignore
      }
    }
    voices.length = 0;
  }

  private rebuildSampleLoopBanks(): void {
    this.teardownSampleVoices(this.onThrottleVoices);
    this.teardownSampleVoices(this.offThrottleVoices);
    if (!this.ctx || !this.sampleBankGain) return;

    const buildBank = (mode: 'on' | 'off', target: SampleLoopVoice[]) => {
      const loaded = this.sampleMgr.getLoadedSampleBands(mode);
      for (const item of loaded) {
        try {
          const source = this.ctx!.createBufferSource();
          source.buffer = item.buffer;
          source.loop = true;
          const gain = this.ctx!.createGain();
          gain.gain.value = 0.0;
          source.connect(gain);
          gain.connect(this.sampleBankGain!);
          source.start();
          target.push({ band: item.band, source, gain });
        } catch {
          // Skip faulty sample source safely
        }
      }
    };

    buildBank('on', this.onThrottleVoices);
    buildBank('off', this.offThrottleVoices);
  }

  private loadSavedSettings(): AudioSettings {
    const defaults: AudioSettings = {
      masterVolume: 0.60,
      engineVolume: 0.80,
      transmissionVolume: 0.50,
      effectsVolume: 0.70,
      isMuted: false,
    };
    if (typeof localStorage === 'undefined') return defaults;
    try {
      const raw = localStorage.getItem('fullofwater_audio_settings');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          masterVolume:
            typeof parsed.masterVolume === 'number'
              ? Math.max(0, Math.min(1, parsed.masterVolume))
              : defaults.masterVolume,
          engineVolume:
            typeof parsed.engineVolume === 'number'
              ? Math.max(0, Math.min(1, parsed.engineVolume))
              : defaults.engineVolume,
          transmissionVolume:
            typeof parsed.transmissionVolume === 'number'
              ? Math.max(0, Math.min(1, parsed.transmissionVolume))
              : defaults.transmissionVolume,
          effectsVolume:
            typeof parsed.effectsVolume === 'number'
              ? Math.max(0, Math.min(1, parsed.effectsVolume))
              : defaults.effectsVolume,
          isMuted: typeof parsed.isMuted === 'boolean' ? parsed.isMuted : defaults.isMuted,
        };
      }
    } catch {}
    return defaults;
  }

  public saveSettings(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem('fullofwater_audio_settings', JSON.stringify(this.settings));
    } catch {}
  }

  public getSettings(): AudioSettings {
    return { ...this.settings };
  }

  public setSettings(partial: Partial<AudioSettings>): void {
    this.settings = { ...this.settings, ...partial };
    this.saveSettings();

    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    if (this.masterGain && (this.isIgnited || this.isStartingSequence)) {
      const targetMaster = this.settings.isMuted ? 0.0 : this.settings.masterVolume;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(targetMaster, now, 0.02);
    }
  }

  public setMasterVolume(vol: number): void {
    this.setSettings({ masterVolume: Math.max(0, Math.min(1, vol)) });
  }

  public toggleMute(): boolean {
    const isMuted = !this.settings.isMuted;
    this.setSettings({ isMuted });
    return isMuted;
  }

  public isRunning(): boolean {
    return this.isIgnited || this.isStartingSequence;
  }

  /**
   * Immediately silences all engine, sample-bank, rev-up/rev-down, drivetrain,
   * hybrid MGU, tire, wind, and master output buses. Guarantees silence in menus.
   */
  public stopEngine(): void {
    this.isIgnited = false;
    this.isStartingSequence = false;
    this.lastGear = 0;
    this.lastRpm = 0;
    this.lastThrottle = 0;

    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    const zeroGain = (node: GainNode | null) => {
      if (!node) return;
      node.gain.cancelScheduledValues(now);
      node.gain.setValueAtTime(0.0, now);
    };

    zeroGain(this.engineGain);
    zeroGain(this.subBassGain);
    zeroGain(this.revUpGain);
    zeroGain(this.revDownGain);
    zeroGain(this.sampleBankGain);
    for (const v of this.onThrottleVoices) zeroGain(v.gain);
    for (const v of this.offThrottleVoices) zeroGain(v.gain);
    zeroGain(this.gearMeshGain);
    zeroGain(this.diffWhineGain);
    zeroGain(this.overrunTremoloGain);
    zeroGain(this.hybridGain);
    zeroGain(this.tireGain);
    zeroGain(this.windGain);
    zeroGain(this.masterGain);
  }

  /**
   * Per-car starter & ignition turnover sequence using the active car's manifest.
   */
  async startIgnition(): Promise<void> {
    await this.init();
    if (!this.ctx || !this.masterGain || this.isIgnited || this.isStartingSequence) {
      return;
    }

    const manifest = this.sampleMgr.getManifest();
    this.isStartingSequence = true;
    const now = this.ctx.currentTime;
    const t0 = now + 0.02;

    const targetVol = this.settings.isMuted ? 0.0 : this.settings.masterVolume;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(targetVol, now);

    // Optional recorded starter sample takes precedence when provided
    const playedStarter = manifest.ignition.starterSampleUrl
      ? this.sampleMgr.playOneShot(
          manifest.ignition.starterSampleUrl,
          this.masterGain,
          0.5 * this.settings.engineVolume
        )
      : false;

    if (!playedStarter) {
      const crankBase = manifest.ignition.crankHz;
      const starterOsc = this.ctx.createOscillator();
      const starterGain = this.ctx.createGain();
      const starterFilter = this.ctx.createBiquadFilter();

      starterOsc.type = 'sawtooth';
      starterOsc.frequency.setValueAtTime(crankBase, t0);
      starterOsc.frequency.exponentialRampToValueAtTime(crankBase * 1.5, t0 + 0.48);

      starterFilter.type = 'bandpass';
      starterFilter.frequency.setValueAtTime(650, t0);
      starterFilter.Q.setValueAtTime(3.0, t0);

      starterGain.gain.setValueAtTime(0.001, t0);
      starterGain.gain.exponentialRampToValueAtTime(0.24, t0 + 0.05);
      starterGain.gain.setValueAtTime(0.24, t0 + 0.45);
      starterGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.54);

      starterOsc.connect(starterFilter);
      starterFilter.connect(starterGain);
      starterGain.connect(this.masterGain);

      starterOsc.start(t0);
      starterOsc.stop(t0 + 0.58);

      const chugTimes = [t0 + 0.08, t0 + 0.20, t0 + 0.32, t0 + 0.44];
      for (const ct of chugTimes) {
        const chugOsc = this.ctx.createOscillator();
        const chugGain = this.ctx.createGain();

        chugOsc.type = 'sine';
        chugOsc.frequency.setValueAtTime(75, ct);
        chugOsc.frequency.exponentialRampToValueAtTime(35, ct + 0.06);

        chugGain.gain.setValueAtTime(0.32, ct);
        chugGain.gain.exponentialRampToValueAtTime(0.001, ct + 0.065);

        chugOsc.connect(chugGain);
        chugGain.connect(this.masterGain);

        chugOsc.start(ct);
        chugOsc.stop(ct + 0.07);
      }

      const popBuffer = this.createNoiseBuffer();
      const popSource = this.ctx.createBufferSource();
      const popFilter = this.ctx.createBiquadFilter();
      const popGain = this.ctx.createGain();

      popSource.buffer = popBuffer;
      popFilter.type = 'bandpass';
      popFilter.frequency.setValueAtTime(1200, t0 + 0.52);
      popFilter.Q.setValueAtTime(2.2, t0 + 0.52);

      popGain.gain.setValueAtTime(0.38, t0 + 0.52);
      popGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.62);

      popSource.connect(popFilter);
      popFilter.connect(popGain);
      popGain.connect(this.masterGain);

      popSource.start(t0 + 0.52);
      popSource.stop(t0 + 0.64);
    }

    const flareStart = t0 + 0.52;
    const flarePeak = t0 + 0.75;
    const settleEnd = t0 + 1.65;
    this.ignitionEndTime = settleEnd;

    const orders = manifest.engine.firingOrdersPerRev;
    const mult = manifest.engine.fallback.harmonicMultipliers;
    const idleF0 = Math.max(30, (manifest.engine.idleRpm * orders) / 60);
    const flareF0 = Math.max(40, (manifest.ignition.flareRpm * orders) / 60);

    if (this.fundamentalOsc && this.harmonicOsc1 && this.harmonicOsc2 && this.engineGain) {
      this.engineGain.gain.cancelScheduledValues(flareStart);
      this.engineGain.gain.setValueAtTime(0.001, flareStart);
      this.engineGain.gain.exponentialRampToValueAtTime(0.36, flarePeak);
      this.engineGain.gain.exponentialRampToValueAtTime(0.24, settleEnd);

      this.fundamentalOsc.frequency.cancelScheduledValues(flareStart);
      this.fundamentalOsc.frequency.setValueAtTime(idleF0 * 0.8 * mult[0], flareStart);
      this.fundamentalOsc.frequency.exponentialRampToValueAtTime(flareF0 * mult[0], flarePeak);
      this.fundamentalOsc.frequency.exponentialRampToValueAtTime(idleF0 * mult[0], settleEnd);

      this.harmonicOsc1.frequency.cancelScheduledValues(flareStart);
      this.harmonicOsc1.frequency.setValueAtTime(idleF0 * 0.8 * mult[1], flareStart);
      this.harmonicOsc1.frequency.exponentialRampToValueAtTime(flareF0 * mult[1], flarePeak);
      this.harmonicOsc1.frequency.exponentialRampToValueAtTime(idleF0 * mult[1], settleEnd);

      this.harmonicOsc2.frequency.cancelScheduledValues(flareStart);
      this.harmonicOsc2.frequency.setValueAtTime(idleF0 * 0.8 * mult[2], flareStart);
      this.harmonicOsc2.frequency.exponentialRampToValueAtTime(flareF0 * mult[2], flarePeak);
      this.harmonicOsc2.frequency.exponentialRampToValueAtTime(idleF0 * mult[2], settleEnd);
    }

    setTimeout(() => {
      this.isIgnited = true;
      this.isStartingSequence = false;
    }, (settleEnd - now) * 1000);
  }

  private makeDistortionCurve(amount = 25): Float32Array {
    const k = amount;
    const n_samples = 44100;
    const curve = new Float32Array(n_samples);
    const deg = Math.PI / 180;

    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / n_samples - 1;
      curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  private setupEngineSound(): void {
    if (!this.ctx || !this.masterGain) return;

    this.fundamentalOsc = this.ctx.createOscillator();
    this.fundamentalOsc.type = 'sawtooth';
    this.fundamentalOsc.frequency.value = 100;

    this.harmonicOsc1 = this.ctx.createOscillator();
    this.harmonicOsc1.type = 'triangle';
    this.harmonicOsc1.frequency.value = 200;

    this.harmonicOsc2 = this.ctx.createOscillator();
    this.harmonicOsc2.type = 'sawtooth';
    this.harmonicOsc2.frequency.value = 400;

    this.harmonicGain0 = this.ctx.createGain();
    this.harmonicGain0.gain.value = 1.0;
    this.harmonicGain1 = this.ctx.createGain();
    this.harmonicGain1.gain.value = 0.7;
    this.harmonicGain2 = this.ctx.createGain();
    this.harmonicGain2.gain.value = 0.42;

    this.subBassOsc = this.ctx.createOscillator();
    this.subBassOsc.type = 'sine';
    this.subBassOsc.frequency.value = 50;

    this.distortionNode = this.ctx.createWaveShaper();
    this.distortionNode.curve = this.makeDistortionCurve(18) as unknown as Float32Array<ArrayBuffer>;
    this.distortionNode.oversample = '4x';

    // Car-specific exhaust formant filter shapes each chassis's midrange bark vs scream
    this.engineFormantFilter = this.ctx.createBiquadFilter();
    this.engineFormantFilter.type = 'peaking';
    this.engineFormantFilter.frequency.value = 1180;
    this.engineFormantFilter.Q.value = 2.0;
    this.engineFormantFilter.gain.value = 5.5;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;

    this.subBassGain = this.ctx.createGain();
    this.subBassGain.gain.value = 0.0;

    this.sampleBankGain = this.ctx.createGain();
    this.sampleBankGain.gain.value = 0.0;
    this.sampleBankGain.connect(this.masterGain);

    this.fundamentalOsc.connect(this.harmonicGain0);
    this.harmonicOsc1.connect(this.harmonicGain1);
    this.harmonicOsc2.connect(this.harmonicGain2);

    this.harmonicGain0.connect(this.distortionNode);
    this.harmonicGain1.connect(this.distortionNode);
    this.harmonicGain2.connect(this.distortionNode);

    this.distortionNode.connect(this.engineFormantFilter);
    this.engineFormantFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);

    this.subBassOsc.connect(this.subBassGain);
    this.subBassGain.connect(this.masterGain);

    this.fundamentalOsc.start();
    this.harmonicOsc1.start();
    this.harmonicOsc2.start();
    this.subBassOsc.start();
  }

  /**
   * Dedicated Rev-Up (intake induction resonance) & Rev-Down (overrun exhaust burble/decel) channels.
   */
  private setupRevTransientChannels(): void {
    if (!this.ctx || !this.masterGain) return;

    this.revUpOsc = this.ctx.createOscillator();
    this.revUpOsc.type = 'sawtooth';
    this.revUpOsc.frequency.value = 180;

    this.revUpFilter = this.ctx.createBiquadFilter();
    this.revUpFilter.type = 'bandpass';
    this.revUpFilter.frequency.value = 680;
    this.revUpFilter.Q.value = 1.8;

    this.revUpGain = this.ctx.createGain();
    this.revUpGain.gain.value = 0.0;

    this.revUpOsc.connect(this.revUpFilter);
    this.revUpFilter.connect(this.revUpGain);
    this.revUpGain.connect(this.masterGain);
    this.revUpOsc.start();

    this.revDownNoise = this.ctx.createBufferSource();
    this.revDownNoise.buffer = this.createNoiseBuffer();
    this.revDownNoise.loop = true;

    this.revDownFilter = this.ctx.createBiquadFilter();
    this.revDownFilter.type = 'bandpass';
    this.revDownFilter.frequency.value = 260;
    this.revDownFilter.Q.value = 1.4;

    this.revDownGain = this.ctx.createGain();
    this.revDownGain.gain.value = 0.0;

    this.revDownNoise.connect(this.revDownFilter);
    this.revDownFilter.connect(this.revDownGain);
    this.revDownGain.connect(this.masterGain);
    this.revDownNoise.start();
  }

  /**
   * Straight-cut spur gear whine & differential ring-and-pinion whine.
   */
  private setupTransmissionSound(): void {
    if (!this.ctx || !this.masterGain) return;

    this.gearMeshOsc = this.ctx.createOscillator();
    this.gearMeshOsc.type = 'sawtooth';
    this.gearMeshOsc.frequency.value = 1060;

    this.gearMeshHarmonicOsc = this.ctx.createOscillator();
    this.gearMeshHarmonicOsc.type = 'triangle';
    this.gearMeshHarmonicOsc.frequency.value = 2120;

    this.gearMeshFilter = this.ctx.createBiquadFilter();
    this.gearMeshFilter.type = 'bandpass';
    this.gearMeshFilter.frequency.value = 1060;
    this.gearMeshFilter.Q.value = 2.2;

    this.gearMeshLowPass = this.ctx.createBiquadFilter();
    this.gearMeshLowPass.type = 'lowpass';
    this.gearMeshLowPass.frequency.value = 3200;
    this.gearMeshLowPass.Q.value = 0.7071;

    this.gearMeshNotch = this.ctx.createBiquadFilter();
    this.gearMeshNotch.type = 'notch';
    this.gearMeshNotch.frequency.value = 3500;
    this.gearMeshNotch.Q.value = 3.0;

    this.gearMeshGain = this.ctx.createGain();
    this.gearMeshGain.gain.value = 0.0;

    this.overrunLfo = this.ctx.createOscillator();
    this.overrunLfo.type = 'sine';
    this.overrunLfo.frequency.value = 32.0;

    this.overrunTremoloGain = this.ctx.createGain();
    this.overrunTremoloGain.gain.value = 0.0;

    this.gearMeshOsc.connect(this.gearMeshFilter);
    this.gearMeshHarmonicOsc.connect(this.gearMeshFilter);
    this.gearMeshFilter.connect(this.gearMeshLowPass);
    this.gearMeshLowPass.connect(this.gearMeshNotch);
    this.gearMeshNotch.connect(this.gearMeshGain);
    this.gearMeshGain.connect(this.masterGain);

    this.gearMeshOsc.start();
    this.gearMeshHarmonicOsc.start();
    this.overrunLfo.start();

    this.diffWhineOsc = this.ctx.createOscillator();
    this.diffWhineOsc.type = 'triangle';
    this.diffWhineOsc.frequency.value = 100;

    this.diffWhineFilter = this.ctx.createBiquadFilter();
    this.diffWhineFilter.type = 'bandpass';
    this.diffWhineFilter.frequency.value = 100;
    this.diffWhineFilter.Q.value = 4.5;

    this.diffWhineGain = this.ctx.createGain();
    this.diffWhineGain.gain.value = 0.0;

    this.diffWhineOsc.connect(this.diffWhineFilter);
    this.diffWhineFilter.connect(this.diffWhineGain);
    this.diffWhineGain.connect(this.masterGain);

    this.diffWhineOsc.start();
  }

  /**
   * Dedicated hybrid MGU-K / battery electric whine channel for hybrid prototypes and F1.
   */
  private setupHybridSound(): void {
    if (!this.ctx || !this.masterGain) return;

    this.hybridOsc = this.ctx.createOscillator();
    this.hybridOsc.type = 'sine';
    this.hybridOsc.frequency.value = 420;

    this.hybridFilter = this.ctx.createBiquadFilter();
    this.hybridFilter.type = 'bandpass';
    this.hybridFilter.frequency.value = 600;
    this.hybridFilter.Q.value = 3.2;

    this.hybridGain = this.ctx.createGain();
    this.hybridGain.gain.value = 0.0;

    this.hybridOsc.connect(this.hybridFilter);
    this.hybridFilter.connect(this.hybridGain);
    this.hybridGain.connect(this.masterGain);
    this.hybridOsc.start();
  }

  private createNoiseBuffer(): AudioBuffer {
    const bufferSize = this.ctx!.sampleRate * 2;
    const buffer = this.ctx!.createBuffer(1, bufferSize, this.ctx!.sampleRate);
    const output = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private setupTireSound(): void {
    if (!this.ctx || !this.masterGain) return;

    const noiseBuffer = this.createNoiseBuffer();
    this.tireNoiseNode = this.ctx.createBufferSource();
    this.tireNoiseNode.buffer = noiseBuffer;
    this.tireNoiseNode.loop = true;

    this.tireFilterNode = this.ctx.createBiquadFilter();
    this.tireFilterNode.type = 'bandpass';
    this.tireFilterNode.frequency.value = 1100;
    this.tireFilterNode.Q.value = 3.0;

    this.tireGain = this.ctx.createGain();
    this.tireGain.gain.value = 0.0;

    this.tireNoiseNode.connect(this.tireFilterNode);
    this.tireFilterNode.connect(this.tireGain);
    this.tireGain.connect(this.masterGain);

    this.tireNoiseNode.start();
  }

  private setupWindSound(): void {
    if (!this.ctx || !this.masterGain) return;

    const noiseBuffer = this.createNoiseBuffer();
    this.windNoiseNode = this.ctx.createBufferSource();
    this.windNoiseNode.buffer = noiseBuffer;
    this.windNoiseNode.loop = true;

    this.windFilterNode = this.ctx.createBiquadFilter();
    this.windFilterNode.type = 'highpass';
    this.windFilterNode.frequency.value = 450;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.0;

    this.windNoiseNode.connect(this.windFilterNode);
    this.windFilterNode.connect(this.windGain);
    this.windGain.connect(this.masterGain);

    this.windNoiseNode.start();
  }

  /**
   * Triggers per-car upshift or downshift sample banks (or bespoke car-tuned synth fallbacks).
   */
  triggerGearshift(_oldGear: number, _newGear: number, isDownshift: boolean): void {
    if (!this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    const fxScale = this.settings.effectsVolume;
    const shiftSpec = this.sampleMgr.getManifest().shifts;

    const sampleUrls = isDownshift ? shiftSpec.downshiftSamples : shiftSpec.upshiftSamples;
    const playedSample = this.sampleMgr.playRandomOneShot(sampleUrls, this.masterGain, 0.55 * fxScale);

    // 1. Car-specific dog-ring mechanical strike
    const clashOsc = this.ctx.createOscillator();
    const clashFilter = this.ctx.createBiquadFilter();
    const clashGain = this.ctx.createGain();

    const startHz = shiftSpec.dogRingClashHz;
    clashOsc.type = 'triangle';
    clashOsc.frequency.setValueAtTime(startHz, now);
    clashOsc.frequency.exponentialRampToValueAtTime(Math.max(220, startHz * 0.18), now + 0.035);

    clashFilter.type = 'bandpass';
    clashFilter.frequency.setValueAtTime(startHz * 0.75, now);
    clashFilter.Q.setValueAtTime(4.0, now);

    clashGain.gain.setValueAtTime((playedSample ? 0.08 : 0.30) * fxScale, now);
    clashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    clashOsc.connect(clashFilter);
    clashFilter.connect(clashGain);
    clashGain.connect(this.masterGain);

    clashOsc.start(now);
    clashOsc.stop(now + 0.05);

    // 2. Driveline chassis thump
    const thumpOsc = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();

    thumpOsc.type = 'sine';
    thumpOsc.frequency.setValueAtTime(90, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(40, now + 0.04);

    thumpGain.gain.setValueAtTime((playedSample ? 0.12 : 0.34) * fxScale, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.masterGain);

    thumpOsc.start(now);
    thumpOsc.stop(now + 0.05);

    // 3. Pneumatic actuator solenoid burst (upshift & downshift)
    if (shiftSpec.pneumaticHissGain > 0.01) {
      const airBuffer = this.createNoiseBuffer();
      const airSource = this.ctx.createBufferSource();
      const airFilter = this.ctx.createBiquadFilter();
      const airGain = this.ctx.createGain();

      airSource.buffer = airBuffer;
      airFilter.type = 'bandpass';
      airFilter.frequency.setValueAtTime(3400, now);
      airFilter.Q.setValueAtTime(2.5, now);

      airGain.gain.setValueAtTime(shiftSpec.pneumaticHissGain * fxScale, now);
      airGain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);

      airSource.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(this.masterGain);

      airSource.start(now);
      airSource.stop(now + 0.042);
    }

    // 4. Upshift ignition-cut pop OR downshift auto-blip crackle
    const exhaustPopGain = isDownshift ? shiftSpec.downshiftBlipGain : shiftSpec.upshiftPopGain;
    if (exhaustPopGain > 0.02 && !playedSample) {
      const crackBuffer = this.createNoiseBuffer();
      const crackSource = this.ctx.createBufferSource();
      const crackFilter = this.ctx.createBiquadFilter();
      const crackGain = this.ctx.createGain();

      crackSource.buffer = crackBuffer;
      crackFilter.type = 'lowpass';
      crackFilter.frequency.setValueAtTime(isDownshift ? 2600 : 1900, now + 0.015);

      crackGain.gain.setValueAtTime(0.001, now);
      crackGain.gain.setValueAtTime(exhaustPopGain * fxScale, now + 0.018);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + (isDownshift ? 0.075 : 0.055));

      crackSource.connect(crackFilter);
      crackFilter.connect(crackGain);
      crackGain.connect(this.masterGain);

      crackSource.start(now + 0.015);
      crackSource.stop(now + 0.08);
    }
  }

  private updateSampleEngineBanks(rpm: number, throttle: number, engineScale: number, now: number): boolean {
    const hasOn = this.onThrottleVoices.length > 0;
    const hasOff = this.offThrottleVoices.length > 0;
    if (!hasOn && !hasOff) return false;

    const applyBankWeights = (voices: SampleLoopVoice[], mixScale: number) => {
      if (voices.length === 0) return;
      const bands = voices.map((v) => v.band);
      const weights = computeRpmBandWeights(rpm, bands);
      const weightByIndex = new Map<number, { weight: number; rate: number }>();
      for (const w of weights) {
        weightByIndex.set(w.index, { weight: w.weight, rate: w.playbackRate });
      }
      for (let i = 0; i < voices.length; i++) {
        const v = voices[i];
        const info = weightByIndex.get(i);
        const bandGain = v.band.gain ?? 1.0;
        if (info) {
          v.source.playbackRate.setTargetAtTime(info.rate, now, 0.018);
          v.gain.gain.setTargetAtTime(info.weight * mixScale * bandGain, now, 0.02);
        } else {
          v.gain.gain.setTargetAtTime(0.0, now, 0.025);
        }
      }
    };

    const onBlend = hasOff ? clamp(throttle, 0, 1) : 1.0;
    const offBlend = hasOn ? 1.0 - onBlend : 1.0;
    applyBankWeights(this.onThrottleVoices, onBlend);
    applyBankWeights(this.offThrottleVoices, offBlend);
    this.sampleBankGain?.gain.setTargetAtTime(engineScale * (0.45 + throttle * 0.45), now, 0.025);
    return true;
  }

  /**
   * Updates all per-car audio channels based on 60–120 Hz telemetry.
   * `hybridPowerNorm`: optional [-1..1] MGU regen (-) / battery deploy (+) signal for hybrid chassis.
   */
  update(
    rpm: number,
    throttle: number,
    speedKmh: number,
    gear: number,
    maxSlipAngleRad: number,
    isShifting: boolean,
    isDownshiftBlip = false,
    isCockpitView = true,
    clutchInput = 0,
    hybridPowerNorm = 0
  ): void {
    if (!this.isStarted || !this.ctx) return;

    const now = this.ctx.currentTime;
    const dtAudio = this.lastUpdateSec > 0 ? clamp(now - this.lastUpdateSec, 0.001, 0.1) : 1 / 60;
    const dRpmPerSec = (rpm - this.lastRpm) / dtAudio;
    const throttleDelta = throttle - this.lastThrottle;
    this.lastRpm = rpm;
    this.lastThrottle = throttle;
    this.lastUpdateSec = now;

    if (gear !== this.lastGear) {
      const isDownshift = gear < this.lastGear && this.lastGear > 0;
      this.triggerGearshift(this.lastGear, gear, isDownshift || isDownshiftBlip);
      this.lastGear = gear;
    }

    if (this.isStartingSequence && now < this.ignitionEndTime) {
      if (throttle <= 0.25) return;
      this.isStartingSequence = false;
      this.isIgnited = true;
    }

    if (!this.isIgnited && !this.isStartingSequence) {
      this.engineGain?.gain.setValueAtTime(0.0, now);
      this.subBassGain?.gain.setValueAtTime(0.0, now);
      this.revUpGain?.gain.setValueAtTime(0.0, now);
      this.revDownGain?.gain.setValueAtTime(0.0, now);
      this.sampleBankGain?.gain.setValueAtTime(0.0, now);
      this.gearMeshGain?.gain.setValueAtTime(0.0, now);
      this.diffWhineGain?.gain.setValueAtTime(0.0, now);
      this.hybridGain?.gain.setValueAtTime(0.0, now);
      this.tireGain?.gain.setValueAtTime(0.0, now);
      this.windGain?.gain.setValueAtTime(0.0, now);
      return;
    }

    const manifest = this.sampleMgr.getManifest();
    const engineSpec = manifest.engine;
    const fb = engineSpec.fallback;
    const drivetrain = manifest.drivetrain;
    const engineScale = this.settings.engineVolume;
    const transScale = this.settings.transmissionVolume;
    const fxScale = this.settings.effectsVolume;

    // --- 1. Engine Main Bank (Sampled multi-RPM loops take over seamlessly when loaded) ---
    const usingEngineSamples = this.updateSampleEngineBanks(rpm, throttle, engineScale, now);
    const boostHarmonic = 1 + ((this.audioProfile?.turboBoost ?? 1) - 1) * throttle * 0.08;
    const f0 = Math.max(28, ((rpm * engineSpec.firingOrdersPerRev) / 60) * boostHarmonic);
    const mult = fb.harmonicMultipliers;

    this.fundamentalOsc?.frequency.setTargetAtTime(f0 * mult[0], now, 0.02);
    this.harmonicOsc1?.frequency.setTargetAtTime(f0 * mult[1], now, 0.02);
    this.harmonicOsc2?.frequency.setTargetAtTime(f0 * mult[2], now, 0.02);
    this.subBassOsc?.frequency.setTargetAtTime(Math.max(24, f0 * 0.5), now, 0.02);

    if (usingEngineSamples) {
      this.engineGain?.gain.setTargetAtTime(0.0, now, 0.02);
      this.subBassGain?.gain.setTargetAtTime(0.0, now, 0.02);
    } else if (isDownshiftBlip) {
      this.engineGain?.gain.setTargetAtTime(0.40 * engineScale, now, 0.012);
      this.subBassGain?.gain.setTargetAtTime(0.24 * fb.subWeight * engineScale, now, 0.012);
    } else if (isShifting) {
      const cutTau = Math.max(0.005, manifest.shifts.ignitionCutMs * 0.00025);
      this.engineGain?.gain.setTargetAtTime(0.04 * engineScale, now, cutTau);
      this.subBassGain?.gain.setTargetAtTime(0.04 * engineScale, now, cutTau);
    } else {
      const loadVolume = (0.18 + throttle * 0.22) * engineScale;
      this.engineGain?.gain.setTargetAtTime(loadVolume, now, 0.04);
      const subVolume =
        (0.08 + throttle * 0.18) * fb.subWeight * (isCockpitView ? 1.0 : 0.7) * engineScale;
      this.subBassGain?.gain.setTargetAtTime(subVolume, now, 0.04);
    }

    // --- 2. Dedicated Rev-Up Induction & Rev-Down Decel Overrun Channels ---
    const rpmNorm = clamp(
      (rpm - engineSpec.idleRpm) / Math.max(1000, engineSpec.redlineRpm - engineSpec.idleRpm),
      0,
      1
    );
    const revUpIntensity =
      throttle > 0.35 && dRpmPerSec > 450
        ? clamp(((dRpmPerSec - 450) / 3600) * throttle, 0, 1)
        : 0;
    const revDownIntensity =
      throttle < 0.12 && rpmNorm > 0.28 && dRpmPerSec < -350
        ? clamp(((-dRpmPerSec - 350) / 3200) * rpmNorm, 0, 1)
        : 0;

    if (throttleDelta > 0.45 && now - this.lastRevBurstSec > 0.35 && engineSpec.revUpSamples.length > 0) {
      this.lastRevBurstSec = now;
      this.sampleMgr.playRandomOneShot(engineSpec.revUpSamples, this.masterGain!, 0.4 * engineScale);
    } else if (
      throttleDelta < -0.45 &&
      rpmNorm > 0.42 &&
      now - this.lastRevBurstSec > 0.35 &&
      engineSpec.revDownSamples.length > 0
    ) {
      this.lastRevBurstSec = now;
      this.sampleMgr.playRandomOneShot(engineSpec.revDownSamples, this.masterGain!, 0.4 * engineScale);
    }

    this.revUpOsc?.frequency.setTargetAtTime(f0 * 1.5, now, 0.02);
    this.revUpGain?.gain.setTargetAtTime(
      revUpIntensity * fb.revUpGain * engineScale,
      now,
      0.025
    );
    this.revDownFilter?.frequency.setTargetAtTime(220 + rpmNorm * 420, now, 0.03);
    this.revDownGain?.gain.setTargetAtTime(
      revDownIntensity * (fb.revDownGain + fb.overrunCrackleGain * 0.35) * engineScale,
      now,
      0.03
    );

    // --- 3. Per-Car Straight-Cut Gearbox & Differential Drivetrain Whine ---
    const gearIndex = Math.max(0, gear - 1);
    let gearRatioMultiplier = 1.0;
    if (gear >= 1) {
      gearRatioMultiplier =
        drivetrain.gearMeshRatios[gearIndex] ?? 1.0 + (gear - 1) * 0.06;
    } else if (gear === -1) {
      gearRatioMultiplier = 0.85;
    }

    const fMesh = Math.max(80, (rpm / 60) * drivetrain.gearMeshTeeth * gearRatioMultiplier);
    this.gearMeshOsc?.frequency.setTargetAtTime(fMesh, now, 0.02);
    this.gearMeshHarmonicOsc?.frequency.setTargetAtTime(fMesh * 2, now, 0.02);
    this.gearMeshFilter?.frequency.setTargetAtTime(fMesh, now, 0.02);

    const fDiff = Math.max(35, speedKmh * drivetrain.diffWhineRatio);
    this.diffWhineOsc?.frequency.setTargetAtTime(fDiff, now, 0.02);
    this.diffWhineFilter?.frequency.setTargetAtTime(fDiff, now, 0.02);

    let meshVolume = 0;
    let diffVolume = 0;

    if (gear === 0) {
      meshVolume = 0.012 * drivetrain.straightCutGain;
      diffVolume = 0.0;
    } else {
      const speedRatio = clamp(speedKmh / 280, 0, 1);
      const throttleTorque = Math.pow(Math.max(0, throttle), 1.5);
      const overrunBraking = throttle <= 0.05 && speedKmh > 30 ? 0.65 : 0.0;
      const torqueLoad = Math.max(0.125, Math.max(throttleTorque, overrunBraking));

      if (throttle > 0.08) {
        meshVolume =
          (0.16 + throttle * 0.14 + rpmNorm * 0.12) * torqueLoad * drivetrain.straightCutGain;
        diffVolume = (0.05 + speedRatio * 0.10) * torqueLoad;
      } else if (speedKmh > 10) {
        meshVolume =
          (0.12 + rpmNorm * 0.08) * torqueLoad * drivetrain.overrunChatterGain;
        diffVolume = (0.04 + speedRatio * 0.08) * torqueLoad;
      } else {
        meshVolume = 0.015;
        diffVolume = 0.0;
      }
    }

    if (!isCockpitView) {
      meshVolume *= 0.65;
      diffVolume *= 0.65;
    }

    const clutchDecoupling = 1.0 - clamp(clutchInput, 0, 1);
    this.gearMeshGain?.gain.setTargetAtTime(
      meshVolume * transScale * clutchDecoupling,
      now,
      0.03
    );
    this.diffWhineGain?.gain.setTargetAtTime(
      diffVolume * transScale * clutchDecoupling,
      now,
      0.03
    );

    // --- 4. Per-Car Hybrid / Battery Electric MGU Channel ---
    const hybrid = manifest.hybrid;
    if (hybrid.enabled && this.hybridOsc && this.hybridGain && this.hybridFilter) {
      // Infer light deploy/regen curve when explicit battery telemetry isn't wired yet
      const inferredPower =
        hybridPowerNorm !== 0
          ? clamp(hybridPowerNorm, -1, 1)
          : throttle > 0.55 && speedKmh > 60
          ? clamp((throttle - 0.55) / 0.45, 0, 1) * 0.65
          : throttle <= 0.05 && speedKmh > 40
          ? -clamp(speedKmh / 240, 0, 1) * 0.75
          : 0;
      const speedNorm = clamp(speedKmh / 340, 0, 1);
      const hybridFreq =
        hybrid.baseFreqHz + (hybrid.maxFreqHz - hybrid.baseFreqHz) * speedNorm;
      const targetHybridGain =
        inferredPower >= 0
          ? inferredPower * hybrid.deployGain
          : Math.abs(inferredPower) * hybrid.regenGain;
      this.hybridOsc.frequency.setTargetAtTime(hybridFreq, now, 0.025);
      this.hybridFilter.frequency.setTargetAtTime(hybridFreq * 1.15, now, 0.025);
      this.hybridGain.gain.setTargetAtTime(targetHybridGain * transScale, now, 0.03);
    } else {
      this.hybridGain?.gain.setTargetAtTime(0.0, now, 0.03);
    }

    // --- 5. Tire Scrub & Squeal ---
    const slipDeg = (maxSlipAngleRad * 180) / Math.PI;
    let tireVolume = 0;
    if (slipDeg > 4.5 && speedKmh > 12) {
      tireVolume = clamp((slipDeg - 4.5) / 8.0, 0, 0.45);
    }
    this.tireGain?.gain.setTargetAtTime(tireVolume * fxScale, now, 0.03);

    // --- 6. Aerodynamic Wind Noise (Exterior Cameras Only) ---
    if (isCockpitView) {
      this.windGain?.gain.setTargetAtTime(0.0, now, 0.04);
    } else {
      const vNorm = clamp(speedKmh / 260, 0, 1);
      const windVolume = Math.pow(vNorm, 2.5) * 0.30 * fxScale;
      this.windGain?.gain.setTargetAtTime(windVolume, now, 0.05);
    }
  }
}
