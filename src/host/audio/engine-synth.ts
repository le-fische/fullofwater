import { OnboardGrains, onboardBank, recordedLoop } from './onboard-grains';
import * as THREE from 'three';
import { clamp } from '../../common/math';
import {
  applyListenerBasis,
  computeListenerBasis,
  createHrtfPanner,
  getEngineBayLocalOffset,
  OpponentSpatialAudioManager,
  setPannerPosition,
  SpatialOpponentSnapshot,
} from './spatial-audio';
import {
  VehicleAudioManifest,
  buildWorkletVehicleConfig,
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

export interface ExhaustFlamePulse {
  intensity: number;
  durationSec: number;
  kind: 'upshift' | 'downshift' | 'overrun' | 'limiter';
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
  private lastOverrunCrackleSec = -10;
  private atLimiter = false;
  private lastLimiterPopSec = -10;
  private lastCollisionAudioSec = -10;
  private nextCrackleGapSec = 0.085;
  private overrunGargleEnv = 0;
  private gargleModPhase = 0;
  private pendingFlamePulse: ExhaustFlamePulse | null = null;
  private activeVehicleCategory: string = 'gt';
  private recentDownshiftTimes: number[] = [];
  private exhaustTempNorm = 0.35;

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
  private halfOrderOsc: OscillatorNode | null = null;
  private bankFlutterLfo: OscillatorNode | null = null;
  private bankFlutterGain: GainNode | null = null;
  private distortionNode: WaveShaperNode | null = null;
  private intakeFormantFilter: BiquadFilterNode | null = null;
  private engineFormantFilter: BiquadFilterNode | null = null;
  private loadLowPassFilter: BiquadFilterNode | null = null;
  private cabinConvolver: ConvolverNode | null = null;
  private cabinDryGain: GainNode | null = null;
  private cabinWetGain: GainNode | null = null;

  private subBassGain: GainNode | null = null;
  private halfOrderGain: GainNode | null = null;
  private engineGain: GainNode | null = null;

  // Firing-rate combustion pressure grit + rigid valvetrain metallic top-end
  private combustionNoiseNode: AudioBufferSourceNode | null = null;
  private combustionBandFilter: BiquadFilterNode | null = null;
  private combustionAmOsc: OscillatorNode | null = null;
  private combustionAmDepth: GainNode | null = null;
  private combustionModGain: GainNode | null = null;
  private combustionNoiseGain: GainNode | null = null;

  private valvetrainNoiseNode: AudioBufferSourceNode | null = null;
  private valvetrainFilter: BiquadFilterNode | null = null;
  private valvetrainGain: GainNode | null = null;

  // Dedicated rev-up intake & rev-down decel overrun buses
  private revUpOsc: OscillatorNode | null = null;
  private revUpFilter: BiquadFilterNode | null = null;
  private revUpGain: GainNode | null = null;

  private revDownNoise: AudioBufferSourceNode | null = null;
  private revDownFilter: BiquadFilterNode | null = null;
  private revDownGain: GainNode | null = null;

  // Per-wheel tactile surface audio (stepped kerbs, gravel traps, grass)
  private kerbOsc: OscillatorNode | null = null;
  private kerbThudFilter: BiquadFilterNode | null = null;
  private kerbGain: GainNode | null = null;
  private gravelNoiseNode: AudioBufferSourceNode | null = null;
  private gravelFilterNode: BiquadFilterNode | null = null;
  private gravelGain: GainNode | null = null;
  private grassNoiseNode: AudioBufferSourceNode | null = null;
  private grassFilterNode: BiquadFilterNode | null = null;
  private grassGain: GainNode | null = null;

  // Weather audio channels (cabin rain patter & wet-asphalt tire spray hiss)
  private rainAudioNode: AudioBufferSourceNode | null = null;
  private rainAudioFilter: BiquadFilterNode | null = null;
  private rainAudioGain: GainNode | null = null;
  private sprayAudioNode: AudioBufferSourceNode | null = null;
  private sprayAudioFilter: BiquadFilterNode | null = null;
  private sprayAudioGain: GainNode | null = null;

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

  // Aerodynamic wind noise nodes (two-band exterior airflow for Chase/Hood/Bumper cams)
  private windNoiseNode: AudioBufferSourceNode | null = null;
  private windLowFilterNode: BiquadFilterNode | null = null;
  private windLowGain: GainNode | null = null;
  private windFilterNode: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Master output bus with DynamicsCompressor brickwall limiter
  private masterGain: GainNode | null = null;
  private enginePanner: PannerNode | null = null;
  private opponentSpatial = new OpponentSpatialAudioManager();
  private activeVehicleId = 'porsche_911_rsr_19_992';
  private scratchEnginePos = new THREE.Vector3();
  private scratchFwd = new THREE.Vector3();
  private scratchUp = new THREE.Vector3();
  private masterCompressor: DynamicsCompressorNode | null = null;

  // On browsers without AudioWorklet, use the same native recorded loop as rivals.
  private nativeEngine?: {
    id: string;
    source: AudioBufferSourceNode;
    gain: GainNode;
    referenceRpm: number;
  };
  private get usesRecording() { return !!onboardBank(this.sampleMgr.getManifest()); }
  private onboardGrains = new OnboardGrains();
  private workletNode: AudioWorkletNode | null = null;
  private workletGain: GainNode | null = null;
  private useWorkletEngine = false;
  private workletChecked = false;
  private menuPaused = false;
  private initPromise: Promise<void> | null = null;

  constructor() {
    this.sampleMgr.onManifestUpdated = (manifest) => {
      this.applyManifestToNodes(manifest);
    };
  }

  setVehicleClass(classId: VehicleClassId): void {
    this.sampleMgr.setVehicleClass(classId);
  }

  setVehicleProfile(entry: VehicleCatalogEntry): void {
    this.activeVehicleId = entry.id;
    this.activeVehicleCategory = entry.category;
    this.sampleMgr.setVehicleEntry(entry);
    this.audioProfile = entry.audioProfile;
    this.applyManifestToNodes(this.sampleMgr.getManifest());
  }

  public consumeExhaustFlamePulse(): ExhaustFlamePulse | null {
    const pulse = this.pendingFlamePulse;
    this.pendingFlamePulse = null;
    return pulse;
  }

  private emitExhaustFlamePulse(
    intensity: number,
    durationSec: number,
    kind: ExhaustFlamePulse['kind']
  ): void {
    if (!this.pendingFlamePulse || intensity >= this.pendingFlamePulse.intensity * 0.8) {
      this.pendingFlamePulse = { intensity, durationSec, kind };
    }
  }

  getManifest(): VehicleAudioManifest {
    return this.sampleMgr.getManifest();
  }

  /**
   * Returns camera-specific mix multipliers: Chase cam keeps 100% of the onboard
   * engine & gearbox mix and layers aerodynamic wind rush on top.
   */
  public getCameraAudioMix(isCockpitView: boolean): {
    engineScale: number;
    subBassScale: number;
    transmissionScale: number;
    windMix: number;
  } {
    return {
      engineScale: 1.0,
      subBassScale: 1.0,
      transmissionScale: 1.0,
      windMix: isCockpitView ? 0.0 : 1.0,
    };
  }

  async init(): Promise<void> {
    if (this.isStarted) {
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }
    if (this.initPromise) {
      await this.initPromise;
      return;
    }

    this.initPromise = (async () => {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      const preloadPromise = this.sampleMgr.setContext(this.ctx);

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
      this.setupSurfaceSound();
      this.setupWeatherAudio();
      this.setupWindSound();
      await this.setupWorkletEngine();
      this.workletChecked = true;
      // Wait briefly so real onboard WAV stems bind before frame 1 on first launch
      await Promise.race([preloadPromise, new Promise<void>((resolve) => setTimeout(resolve, 1200))]);
      this.applyManifestToNodes(this.sampleMgr.getManifest());

      this.isStarted = true;
    })();

    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private async setupWorkletEngine(): Promise<void> {
    if (
      !this.ctx ||
      !this.masterGain ||
      typeof AudioWorkletNode === 'undefined' ||
      !this.ctx.audioWorklet ||
      typeof this.ctx.audioWorklet.addModule !== 'function'
    ) {
      this.useWorkletEngine = false;
      return;
    }

    try {
      await this.ctx.audioWorklet.addModule('/audio/engine-worklet.js');
      const node = new AudioWorkletNode(this.ctx, 'engine-physics-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      const gain = this.ctx.createGain();
      gain.gain.value = 0.0;
      node.connect(gain);
      gain.connect(this.cabinDryGain ?? this.masterGain);
      if (this.cabinWetGain) {
        // Light cabin ambiance on top of worklet's internal stereo reflections
        const workletWetTrim = this.ctx.createGain();
        workletWetTrim.gain.value = 0.45;
        gain.connect(workletWetTrim);
        workletWetTrim.connect(this.cabinWetGain);
      }

      this.workletNode = node;
      this.workletGain = gain;
      this.useWorkletEngine = true;
    } catch (err) {
      console.warn('[EngineAudioSynth] AudioWorklet load failed; keeping WebAudio fallback:', err);
      this.workletNode = null;
      this.workletGain = null;
      this.useWorkletEngine = false;
    }
  }

  private applyManifestToNodes(manifest: VehicleAudioManifest): void {
    if (!this.ctx) return;
    const fb = manifest.engine.fallback;

    if (this.distortionNode) {
      this.distortionNode.curve = this.makeDistortionCurve(
        fb.waveshaperDrive
      ) as unknown as Float32Array<ArrayBuffer>;
    }
    if (this.intakeFormantFilter) {
      this.intakeFormantFilter.frequency.setTargetAtTime(
        fb.intakeResonanceHz,
        this.ctx.currentTime,
        0.05
      );
    }
    if (this.engineFormantFilter) {
      this.engineFormantFilter.frequency.setTargetAtTime(fb.formantHz, this.ctx.currentTime, 0.05);
      this.engineFormantFilter.Q.setTargetAtTime(fb.formantQ, this.ctx.currentTime, 0.05);
    }
    const isBoxer = Math.abs((manifest.engine.fallback.harmonicMultipliers?.[1] ?? 2.0) - 1.5) < 0.2;
    this.applyCombustionPeriodicWaves(isBoxer);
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

    if (this.workletNode) {
      this.workletNode.port.postMessage({
        type: 'configure',
        config: buildWorkletVehicleConfig(manifest, this.audioProfile),
      });
      this.onboardGrains.select(this.workletNode, manifest);
    } else if (this.workletChecked && this.masterGain && this.nativeEngine?.id !== manifest.vehicleId) {
      const old = this.nativeEngine;
      this.nativeEngine = undefined;
      if (old) {
        if (old.source.buffer) old.source.stop();
        old.source.disconnect();
        old.gain.disconnect();
      }
      const key = onboardBank(manifest);
      const tuning = buildWorkletVehicleConfig(manifest, this.audioProfile).recording;
      if (!key || !tuning) return;
      const source = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain);
      gain.connect(this.cabinDryGain ?? this.masterGain);
      const voice = this.nativeEngine = {id: manifest.vehicleId, source, gain, referenceRpm: tuning.referenceRpm};
      recordedLoop(this.ctx, key, tuning.cycle).then(buffer => {
        if (voice !== this.nativeEngine) return;
        source.buffer = buffer;
        source.loop = true;
        source.start();
      }).catch(error => console.warn('Recorded engine unavailable', key, error));
    }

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

    if (this.masterGain && (this.isIgnited || this.isStartingSequence) && !this.menuPaused) {
      const targetMaster = this.settings.isMuted ? 0.0 : this.settings.masterVolume;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(targetMaster, now, 0.02);
    }
  }

  public setMenuPaused(paused: boolean): void {
    if (this.menuPaused === paused) return;
    this.menuPaused = paused;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (paused) {
      if (this.masterGain) {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(0.0, now);
      }
      if (this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    } else {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (this.masterGain && (this.isIgnited || this.isStartingSequence)) {
        const targetMaster = this.settings.isMuted ? 0.0 : this.settings.masterVolume;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(targetMaster, now, 0.025);
      }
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
   * Immediately silences all engine, rev-up/rev-down, drivetrain,
   * hybrid MGU, tire, wind, and master output buses. Guarantees silence in menus.
   */
  public stopEngine(): void {
    this.isIgnited = false;
    this.isStartingSequence = false;
    this.menuPaused = false;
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
    zeroGain(this.halfOrderGain);
    zeroGain(this.combustionNoiseGain);
    zeroGain(this.valvetrainGain);
    zeroGain(this.revUpGain);
    zeroGain(this.revDownGain);
    zeroGain(this.gearMeshGain);
    zeroGain(this.diffWhineGain);
    zeroGain(this.overrunTremoloGain);
    zeroGain(this.hybridGain);
    zeroGain(this.tireGain);
    zeroGain(this.kerbGain);
    zeroGain(this.gravelGain);
    zeroGain(this.grassGain);
    zeroGain(this.rainAudioGain);
    zeroGain(this.sprayAudioGain);
    zeroGain(this.windLowGain);
    zeroGain(this.windGain);
    this.overrunGargleEnv = 0;
    this.exhaustTempNorm = 0.35;
    this.pendingFlamePulse = null;
    zeroGain(this.nativeEngine?.gain ?? null);
    zeroGain(this.workletGain);
    zeroGain(this.masterGain);

    if (this.workletNode) {
      const zeroWorkletParam = (name: string) => {
        const param = this.workletNode?.parameters.get(name);
        if (param) {
          param.cancelScheduledValues(now);
          param.setValueAtTime(0.0, now);
        }
      };
      zeroWorkletParam('engineGain');
      zeroWorkletParam('transGain');
      zeroWorkletParam('fxGain');
      this.workletNode.port.postMessage({ type: 'reset' });
    }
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

    if (!playedStarter && !this.usesRecording) {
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

    if (this.useWorkletEngine && this.workletNode && this.workletGain) {
      this.workletGain.gain.cancelScheduledValues(now);
      this.workletGain.gain.setValueAtTime(0.0, now);
      this.workletGain.gain.setValueAtTime(0.001, flareStart);
      this.workletGain.gain.exponentialRampToValueAtTime(1.0, flareStart + 0.05);

      const pRpm = this.workletNode.parameters.get('rpm');
      const pThrot = this.workletNode.parameters.get('throttle');
      const pEng = this.workletNode.parameters.get('engineGain');
      const pTrans = this.workletNode.parameters.get('transGain');
      const pFx = this.workletNode.parameters.get('fxGain');
      if (pRpm && pThrot && pEng && pTrans && pFx) {
        const idleRpm = Math.max(800, manifest.engine.idleRpm);
        const flareRpm = Math.max(idleRpm + 800, manifest.ignition.flareRpm);
        pRpm.cancelScheduledValues(flareStart);
        pRpm.setValueAtTime(idleRpm * 0.72, flareStart);
        pRpm.exponentialRampToValueAtTime(flareRpm, flarePeak);
        pRpm.exponentialRampToValueAtTime(idleRpm, settleEnd);

        pThrot.cancelScheduledValues(flareStart);
        pThrot.setValueAtTime(0.75, flareStart);
        pThrot.linearRampToValueAtTime(0.06, settleEnd);

        pEng.cancelScheduledValues(now);
        pEng.setValueAtTime(0.0, now);
        pEng.setValueAtTime(this.settings.engineVolume, flareStart);

        pTrans.cancelScheduledValues(now);
        pTrans.setValueAtTime(0.0, now);
        pTrans.setValueAtTime(this.settings.transmissionVolume * 0.25, flareStart);

        pFx.cancelScheduledValues(now);
        pFx.setValueAtTime(this.settings.effectsVolume, now);
      }
    } else if (!this.usesRecording && this.fundamentalOsc && this.harmonicOsc1 && this.harmonicOsc2 && this.engineGain) {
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

  private createCombustionPeriodicWave(isBoxer: boolean, variant: number): PeriodicWave | null {
    if (!this.ctx || typeof this.ctx.createPeriodicWave !== 'function') return null;
    const harmonicCount = 13;
    const real = new Float32Array(harmonicCount);
    const imag = new Float32Array(harmonicCount);
    for (let k = 1; k < harmonicCount; k++) {
      // Asymmetric Gaussian-rolloff combustion pulse spectrum (avoids harsh sawtooth buzz)
      const rollOff = Math.exp(-k * (variant === 0 ? 0.24 : 0.28));
      const boxerAccent = isBoxer && (k === 1 || k === 3 || k === 6) ? 1.28 : 1.0;
      const evenSuppression = !isBoxer && k % 2 === 0 && variant === 1 ? 0.72 : 1.0;
      const amp = rollOff * boxerAccent * evenSuppression;
      imag[k] = amp * (variant === 2 ? -0.9 : 1.0);
      real[k] = amp * (k % 2 === 1 ? 0.35 : -0.18);
    }
    try {
      return this.ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    } catch {
      return null;
    }
  }

  private applyCombustionPeriodicWaves(isBoxer: boolean): void {
    const wave0 = this.createCombustionPeriodicWave(isBoxer, 0);
    const wave1 = this.createCombustionPeriodicWave(isBoxer, 1);
    const wave2 = this.createCombustionPeriodicWave(isBoxer, 2);
    if (wave0 && this.fundamentalOsc) this.fundamentalOsc.setPeriodicWave(wave0);
    if (wave1 && this.harmonicOsc1) this.harmonicOsc1.setPeriodicWave(wave1);
    if (wave2 && this.harmonicOsc2) this.harmonicOsc2.setPeriodicWave(wave2);
  }

  private createCarbonCabinImpulse(): AudioBuffer | null {
    if (!this.ctx) return null;
    const durationSec = 0.044; // Tight ~44ms carbon monocoque cabin reflections
    const len = Math.max(64, Math.floor(this.ctx.sampleRate * durationSec));
    const ir = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const earlyTap =
          i === Math.floor(len * 0.14) || i === Math.floor(len * 0.31) || i === Math.floor(len * 0.56)
            ? 0.65
            : 0.22;
        const env = Math.pow(1 - t, 3.2);
        data[i] = (Math.random() * 2 - 1) * env * earlyTap;
      }
      data[0] = 0.85;
    }
    return ir;
  }

  private setupEngineSound(): void {
    if (!this.ctx || !this.masterGain) return;

    this.fundamentalOsc = this.ctx.createOscillator();
    this.fundamentalOsc.type = 'sawtooth';
    this.fundamentalOsc.frequency.value = 100;

    this.harmonicOsc1 = this.ctx.createOscillator();
    this.harmonicOsc1.type = 'triangle';
    this.harmonicOsc1.frequency.value = 150;

    this.harmonicOsc2 = this.ctx.createOscillator();
    this.harmonicOsc2.type = 'sawtooth';
    this.harmonicOsc2.frequency.value = 200;

    // Minimal cylinder-bank micro-detune for fallback path (zero audible cycloidal wobble)
    this.bankFlutterLfo = this.ctx.createOscillator();
    this.bankFlutterLfo.type = 'sine';
    this.bankFlutterLfo.frequency.value = 3.5;
    this.bankFlutterGain = this.ctx.createGain();
    this.bankFlutterGain.gain.value = 0.5;
    this.bankFlutterLfo.connect(this.bankFlutterGain);
    this.bankFlutterGain.connect(this.harmonicOsc1.detune);
    this.bankFlutterLfo.start();

    this.harmonicGain0 = this.ctx.createGain();
    this.harmonicGain0.gain.value = 1.0;
    this.harmonicGain1 = this.ctx.createGain();
    this.harmonicGain1.gain.value = 0.68;
    this.harmonicGain2 = this.ctx.createGain();
    this.harmonicGain2.gain.value = 0.54;

    this.subBassOsc = this.ctx.createOscillator();
    this.subBassOsc.type = 'sine';
    this.subBassOsc.frequency.value = 50;

    // 0.5x crank-order low-mid throb (deep flat-6/V8 cabin chest punch)
    this.halfOrderOsc = this.ctx.createOscillator();
    this.halfOrderOsc.type = 'triangle';
    this.halfOrderOsc.frequency.value = 65;

    this.distortionNode = this.ctx.createWaveShaper();
    this.distortionNode.curve = this.makeDistortionCurve(16) as unknown as Float32Array<ArrayBuffer>;
    this.distortionNode.oversample = '4x';

    // Throttle-body / airbox induction chest resonance
    this.intakeFormantFilter = this.ctx.createBiquadFilter();
    this.intakeFormantFilter.type = 'peaking';
    this.intakeFormantFilter.frequency.value = 620;
    this.intakeFormantFilter.Q.value = 1.6;
    this.intakeFormantFilter.gain.value = 3.5;

    // Exhaust collector & pipe rasp formant
    this.engineFormantFilter = this.ctx.createBiquadFilter();
    this.engineFormantFilter.type = 'peaking';
    this.engineFormantFilter.frequency.value = 1850;
    this.engineFormantFilter.Q.value = 2.4;
    this.engineFormantFilter.gain.value = 6.0;

    // Butterfly throttle valve low-pass (darker off-throttle, snarling open above 4.5 kHz WOT)
    this.loadLowPassFilter = this.ctx.createBiquadFilter();
    this.loadLowPassFilter.type = 'lowpass';
    this.loadLowPassFilter.frequency.value = 3200;
    this.loadLowPassFilter.Q.value = 0.85;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;

    // Carbon monocoque cabin acoustic bus routed in parallel: direct un-muffled presence + gentle 3D HRTF engine-bay panner
    try {
      this.enginePanner = createHrtfPanner(this.ctx, { refDistance: 6.0, maxDistance: 80, rolloffFactor: 0.08 });
      const spatialSend = this.ctx.createGain();
      spatialSend.gain.value = 0.65;
      spatialSend.connect(this.enginePanner);
      this.enginePanner.connect(this.masterGain);
      this.cabinDryGain = this.ctx.createGain();
      this.cabinDryGain.gain.value = 0.85;
      this.cabinDryGain.connect(spatialSend);

      const cabinDirectGain = this.ctx.createGain();
      cabinDirectGain.gain.value = 0.52;
      this.cabinDryGain.connect(cabinDirectGain);
      cabinDirectGain.connect(this.masterGain);
    } catch {
      this.enginePanner = null;
      this.cabinDryGain = this.ctx.createGain();
      this.cabinDryGain.gain.value = 0.85;
      this.cabinDryGain.connect(this.masterGain);
    }
    const spatialTarget = this.enginePanner ?? this.masterGain;
    if (this.masterCompressor) {
      this.opponentSpatial.attach(this.ctx, this.masterCompressor);
    }

    this.cabinWetGain = this.ctx.createGain();
    this.cabinWetGain.gain.value = 0.24;
    const cabinIr = this.createCarbonCabinImpulse();
    if (cabinIr && typeof this.ctx.createConvolver === 'function') {
      try {
        this.cabinConvolver = this.ctx.createConvolver();
        this.cabinConvolver.buffer = cabinIr;
        this.cabinWetGain.connect(this.cabinConvolver);
        this.cabinConvolver.connect(spatialTarget);
      } catch {
        this.cabinWetGain.connect(spatialTarget);
      }
    } else {
      this.cabinWetGain.connect(spatialTarget);
    }

    this.subBassGain = this.ctx.createGain();
    this.subBassGain.gain.value = 0.0;
    this.halfOrderGain = this.ctx.createGain();
    this.halfOrderGain.gain.value = 0.0;

    // Firing-rate AM combustion pressure grit + rigid valvetrain high-RPM edge
    const gritNoiseBuf = this.createNoiseBuffer();
    this.combustionNoiseNode = this.ctx.createBufferSource();
    this.combustionNoiseNode.buffer = gritNoiseBuf;
    this.combustionNoiseNode.loop = true;

    this.combustionBandFilter = this.ctx.createBiquadFilter();
    this.combustionBandFilter.type = 'bandpass';
    this.combustionBandFilter.frequency.value = 1350;
    this.combustionBandFilter.Q.value = 1.25;

    this.combustionModGain = this.ctx.createGain();
    this.combustionModGain.gain.value = 0.58;
    this.combustionAmOsc = this.ctx.createOscillator();
    this.combustionAmOsc.type = 'sine';
    this.combustionAmOsc.frequency.value = 100;
    this.combustionAmDepth = this.ctx.createGain();
    this.combustionAmDepth.gain.value = 0.42;
    this.combustionAmOsc.connect(this.combustionAmDepth);
    this.combustionAmDepth.connect(this.combustionModGain.gain);

    this.combustionNoiseGain = this.ctx.createGain();
    this.combustionNoiseGain.gain.value = 0.0;

    this.combustionNoiseNode.connect(this.combustionBandFilter);
    this.combustionBandFilter.connect(this.combustionModGain);
    this.combustionModGain.connect(this.combustionNoiseGain);
    this.combustionNoiseGain.connect(this.cabinDryGain);
    this.combustionNoiseGain.connect(this.cabinWetGain);

    this.combustionNoiseNode.start();
    this.combustionAmOsc.start();

    this.valvetrainNoiseNode = this.ctx.createBufferSource();
    this.valvetrainNoiseNode.buffer = gritNoiseBuf;
    this.valvetrainNoiseNode.loop = true;
    this.valvetrainFilter = this.ctx.createBiquadFilter();
    this.valvetrainFilter.type = 'bandpass';
    this.valvetrainFilter.frequency.value = 4200;
    this.valvetrainFilter.Q.value = 2.8;
    this.valvetrainGain = this.ctx.createGain();
    this.valvetrainGain.gain.value = 0.0;
    this.valvetrainNoiseNode.connect(this.valvetrainFilter);
    this.valvetrainFilter.connect(this.valvetrainGain);
    this.valvetrainGain.connect(this.cabinDryGain);
    this.valvetrainNoiseNode.start();

    this.fundamentalOsc.connect(this.harmonicGain0);
    this.harmonicOsc1.connect(this.harmonicGain1);
    this.harmonicOsc2.connect(this.harmonicGain2);

    this.harmonicGain0.connect(this.distortionNode);
    this.harmonicGain1.connect(this.distortionNode);
    this.harmonicGain2.connect(this.distortionNode);

    this.distortionNode.connect(this.intakeFormantFilter);
    this.intakeFormantFilter.connect(this.engineFormantFilter);
    this.engineFormantFilter.connect(this.loadLowPassFilter);
    this.loadLowPassFilter.connect(this.engineGain);
    this.engineGain.connect(this.cabinDryGain);
    this.engineGain.connect(this.cabinWetGain);

    this.subBassOsc.connect(this.subBassGain);
    this.subBassGain.connect(this.masterGain);
    this.halfOrderOsc.connect(this.halfOrderGain);
    this.halfOrderGain.connect(this.cabinDryGain);
    this.halfOrderGain.connect(this.cabinWetGain);

    this.fundamentalOsc.start();
    this.harmonicOsc1.start();
    this.harmonicOsc2.start();
    this.subBassOsc.start();
    this.halfOrderOsc.start();

    this.applyCombustionPeriodicWaves(true);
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

    // Glassy straight-cut spur gear carrier (pure sine primary + gentle triangle 2nd harmonic)
    this.gearMeshOsc = this.ctx.createOscillator();
    this.gearMeshOsc.type = 'sine';
    this.gearMeshOsc.frequency.value = 1060;

    this.gearMeshHarmonicOsc = this.ctx.createOscillator();
    this.gearMeshHarmonicOsc.type = 'triangle';
    this.gearMeshHarmonicOsc.frequency.value = 2120;

    const gearHarmonicTrim = this.ctx.createGain();
    gearHarmonicTrim.gain.value = 0.28;

    this.gearMeshFilter = this.ctx.createBiquadFilter();
    this.gearMeshFilter.type = 'bandpass';
    this.gearMeshFilter.frequency.value = 1060;
    this.gearMeshFilter.Q.value = 2.8;

    this.gearMeshLowPass = this.ctx.createBiquadFilter();
    this.gearMeshLowPass.type = 'lowpass';
    this.gearMeshLowPass.frequency.value = 5400;
    this.gearMeshLowPass.Q.value = 0.7071;

    this.gearMeshNotch = this.ctx.createBiquadFilter();
    this.gearMeshNotch.type = 'notch';
    this.gearMeshNotch.frequency.value = 3850;
    this.gearMeshNotch.Q.value = 2.4;

    this.gearMeshGain = this.ctx.createGain();
    this.gearMeshGain.gain.value = 0.0;

    this.overrunLfo = this.ctx.createOscillator();
    this.overrunLfo.type = 'sine';
    this.overrunLfo.frequency.value = 32.0;

    this.overrunTremoloGain = this.ctx.createGain();
    this.overrunTremoloGain.gain.value = 0.0;

    this.gearMeshOsc.connect(this.gearMeshFilter);
    this.gearMeshHarmonicOsc.connect(gearHarmonicTrim);
    gearHarmonicTrim.connect(this.gearMeshFilter);
    this.gearMeshFilter.connect(this.gearMeshLowPass);
    this.gearMeshLowPass.connect(this.gearMeshNotch);
    this.gearMeshNotch.connect(this.gearMeshGain);
    this.gearMeshGain.connect(this.cabinDryGain ?? this.masterGain);
    if (this.cabinWetGain) this.gearMeshGain.connect(this.cabinWetGain);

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
    this.hybridGain.connect(this.cabinDryGain ?? this.masterGain);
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

    // Low-mid turbulent wake buffeting (~240 Hz) + high-frequency slipstream rush (~1100 Hz)
    this.windLowFilterNode = this.ctx.createBiquadFilter();
    this.windLowFilterNode.type = 'bandpass';
    this.windLowFilterNode.frequency.value = 240;
    this.windLowFilterNode.Q.value = 0.85;

    this.windLowGain = this.ctx.createGain();
    this.windLowGain.gain.value = 0.0;

    this.windFilterNode = this.ctx.createBiquadFilter();
    this.windFilterNode.type = 'highpass';
    this.windFilterNode.frequency.value = 780;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.0;

    this.windNoiseNode.connect(this.windLowFilterNode);
    this.windLowFilterNode.connect(this.windLowGain);
    this.windLowGain.connect(this.masterGain);

    this.windNoiseNode.connect(this.windFilterNode);
    this.windFilterNode.connect(this.windGain);
    this.windGain.connect(this.masterGain);

    this.windNoiseNode.start();
  }

  /**
   * Dedicated tactile surface channels: stepped kerb rumble thuds, gravel stone-in-wheelwell
   * rattle, and grass turf brush.
   */
  private setupSurfaceSound(): void {
    if (!this.ctx || !this.masterGain) return;

    // Stepped kerb thud oscillator (speed-coupled 24-44 Hz low thud)
    this.kerbOsc = this.ctx.createOscillator();
    this.kerbOsc.type = 'triangle';
    this.kerbOsc.frequency.value = 30;
    this.kerbThudFilter = this.ctx.createBiquadFilter();
    this.kerbThudFilter.type = 'lowpass';
    this.kerbThudFilter.frequency.value = 115;
    this.kerbThudFilter.Q.value = 2.0;
    this.kerbGain = this.ctx.createGain();
    this.kerbGain.gain.value = 0.0;
    this.kerbOsc.connect(this.kerbThudFilter);
    this.kerbThudFilter.connect(this.kerbGain);
    this.kerbGain.connect(this.masterGain);
    this.kerbOsc.start();

    const surfNoiseBuf = this.createNoiseBuffer();

    // Gravel trap wheel-well stone rattle
    this.gravelNoiseNode = this.ctx.createBufferSource();
    this.gravelNoiseNode.buffer = surfNoiseBuf;
    this.gravelNoiseNode.loop = true;
    this.gravelFilterNode = this.ctx.createBiquadFilter();
    this.gravelFilterNode.type = 'bandpass';
    this.gravelFilterNode.frequency.value = 1750;
    this.gravelFilterNode.Q.value = 0.9;
    this.gravelGain = this.ctx.createGain();
    this.gravelGain.gain.value = 0.0;
    this.gravelNoiseNode.connect(this.gravelFilterNode);
    this.gravelFilterNode.connect(this.gravelGain);
    this.gravelGain.connect(this.masterGain);
    this.gravelNoiseNode.start();

    // Grass turf scrub
    this.grassNoiseNode = this.ctx.createBufferSource();
    this.grassNoiseNode.buffer = surfNoiseBuf;
    this.grassNoiseNode.loop = true;
    this.grassFilterNode = this.ctx.createBiquadFilter();
    this.grassFilterNode.type = 'bandpass';
    this.grassFilterNode.frequency.value = 460;
    this.grassFilterNode.Q.value = 0.85;
    this.grassGain = this.ctx.createGain();
    this.grassGain.gain.value = 0.0;
    this.grassNoiseNode.connect(this.grassFilterNode);
    this.grassFilterNode.connect(this.grassGain);
    this.grassGain.connect(this.masterGain);
    this.grassNoiseNode.start();
  }

  /**
   * Subtle weather audio: cabin rain patter on roof/windshield & wet tire splash hiss.
   */
  private setupWeatherAudio(): void {
    if (!this.ctx || !this.masterGain) return;
    const weatherNoiseBuf = this.createNoiseBuffer();

    this.rainAudioNode = this.ctx.createBufferSource();
    this.rainAudioNode.buffer = weatherNoiseBuf;
    this.rainAudioNode.loop = true;
    this.rainAudioFilter = this.ctx.createBiquadFilter();
    this.rainAudioFilter.type = 'bandpass';
    this.rainAudioFilter.frequency.value = 1450;
    this.rainAudioFilter.Q.value = 0.7;
    this.rainAudioGain = this.ctx.createGain();
    this.rainAudioGain.gain.value = 0.0;
    this.rainAudioNode.connect(this.rainAudioFilter);
    this.rainAudioFilter.connect(this.rainAudioGain);
    this.rainAudioGain.connect(this.masterGain);
    this.rainAudioNode.start();

    this.sprayAudioNode = this.ctx.createBufferSource();
    this.sprayAudioNode.buffer = weatherNoiseBuf;
    this.sprayAudioNode.loop = true;
    this.sprayAudioFilter = this.ctx.createBiquadFilter();
    this.sprayAudioFilter.type = 'bandpass';
    this.sprayAudioFilter.frequency.value = 2100;
    this.sprayAudioFilter.Q.value = 0.65;
    this.sprayAudioGain = this.ctx.createGain();
    this.sprayAudioGain.gain.value = 0.0;
    this.sprayAudioNode.connect(this.sprayAudioFilter);
    this.sprayAudioFilter.connect(this.sprayAudioGain);
    this.sprayAudioGain.connect(this.masterGain);
    this.sprayAudioNode.start();
  }

  /**
   * Fires a realistic multi-stage exhaust backfire pop / unburnt fuel bang
   * (deep exhaust pipe pressure thump + crisp sharp crackle) routed through the
   * cabin/spatial bus so it works identically in sample, worklet, and fallback modes.
   */
  private scheduleExhaustBackfirePop(
    now: number,
    intensity: number,
    isBigBang: boolean,
    kind: ExhaustFlamePulse['kind'] = 'overrun',
    allowFlame = true
  ): void {
    if (!this.ctx || !this.masterGain) return;
    if (this.usesRecording) return;
    const fxScale = Math.max(this.settings.engineVolume, this.settings.effectsVolume * 0.85);
    if (fxScale <= 0.01) return;

    const isTurbo = (this.audioProfile?.turboBoost ?? 1.0) > 1.05;
    const targetBus = this.cabinDryGain ?? this.masterGain;
    const durSec = isBigBang ? 0.088 : 0.052;
    const len = Math.max(160, Math.floor(this.ctx.sampleRate * durSec));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const u = i / len;
      const env = Math.exp(-u * (isBigBang ? 4.2 : 5.6));
      ch[i] = (Math.random() * 2 - 1) * env;
    }

    // Layer 1: sharp unburnt-fuel crackle (slightly deeper/softer on turbocharged engines)
    const crackSrc = this.ctx.createBufferSource();
    crackSrc.buffer = buf;
    const crackFilter = this.ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    const baseHz = isTurbo ? (isBigBang ? 460 : 320) : (isBigBang ? 620 : 420);
    crackFilter.frequency.setValueAtTime(
      baseHz + Math.random() * (isBigBang ? 760 : 540),
      now
    );
    crackFilter.Q.setValueAtTime(isBigBang ? 1.25 : 1.75, now);
    const crackGain = this.ctx.createGain();
    const turboGainTrim = isTurbo ? 0.78 : 1.0;
    const peak = clamp(intensity * (isBigBang ? 0.42 : 0.25) * turboGainTrim * fxScale, 0.01, 0.56);
    crackGain.gain.setValueAtTime(0.001, now);
    crackGain.gain.exponentialRampToValueAtTime(peak, now + 0.0035);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + durSec * 0.92);
    crackSrc.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(targetBus);
    if (this.cabinWetGain) crackGain.connect(this.cabinWetGain);
    crackSrc.start(now);
    crackSrc.stop(now + durSec + 0.008);

    // Layer 2: deep exhaust pipe pressure thump (chest boom on GT3/Hypercar bangs)
    const thumpOsc = this.ctx.createOscillator();
    thumpOsc.type = 'sine';
    const startHz = isBigBang ? 138 + Math.random() * 34 : 96 + Math.random() * 26;
    thumpOsc.frequency.setValueAtTime(startHz, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(38, now + (isBigBang ? 0.068 : 0.042));
    const thumpGain = this.ctx.createGain();
    thumpGain.gain.setValueAtTime(clamp(peak * (isBigBang ? 0.72 : 0.50), 0.01, 0.44), now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + (isBigBang ? 0.072 : 0.046));
    thumpOsc.connect(thumpGain);
    thumpGain.connect(targetBus);
    thumpOsc.start(now);
    thumpOsc.stop(now + (isBigBang ? 0.078 : 0.05));

    // Synchronize visual exhaust flame jet only when heat & ECU logic authorize a flame
    if (allowFlame && (isBigBang || kind === 'downshift' || kind === 'limiter')) {
      const flameStrength = clamp(intensity * (isBigBang ? 1.18 : 0.78), 0.25, 1.35);
      const flameDur = isBigBang ? 0.13 + Math.random() * 0.06 : 0.065 + Math.random() * 0.04;
      this.emitExhaustFlamePulse(flameStrength, flameDur, kind);
    }
  }

  private getCategoryBackfireScale(): number {
    if (this.activeVehicleCategory === 'f1') return 0.28;
    if (this.activeVehicleCategory === 'prototype') return 0.78;
    return 1.28; // Rich, visceral GT3 / GT4 backfires, gurgling & exhaust flames!
  }

  /**
   * Triggers per-car upshift or downshift sample banks (or bespoke car-tuned synth fallbacks).
   */
  triggerGearshift(_oldGear: number, _newGear: number, isDownshift: boolean): void {
    if (!this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    const fxScale = this.settings.effectsVolume;
    const shiftSpec = this.sampleMgr.getManifest().shifts;
    const isF1 = this.activeVehicleCategory === 'f1';
    const catScale = this.getCategoryBackfireScale();

    const sampleUrls = isDownshift ? shiftSpec.downshiftSamples : shiftSpec.upshiftSamples;
    const shiftBus = this.cabinDryGain ?? this.masterGain;
    const playedSample = !this.usesRecording &&
      this.sampleMgr.playRandomOneShot(sampleUrls, shiftBus, 0.62 * fxScale);

    if (isDownshift) {
      // Prune downshift history to the last 1.35s to detect rapid multi-gear braking downshifts
      this.recentDownshiftTimes = this.recentDownshiftTimes.filter((t) => now - t < 1.35);
      this.recentDownshiftTimes.push(now);
      const isRapidDownshift = this.recentDownshiftTimes.length >= 2;
      const rpmNormApprox = this.lastRpm / Math.max(2000, this.sampleMgr.getManifest().engine.redlineRpm);
      const isTurbo = (this.audioProfile?.turboBoost ?? 1.0) > 1.05;
      const heat = this.exhaustTempNorm;

      // Cool exhaust or gentle low-RPM single shifts yield a clean mechanical rev-match blip only
      if (isF1) {
        if (isRapidDownshift && rpmNormApprox > 0.62 && heat >= 0.58 && Math.random() < 0.35) {
          this.emitExhaustFlamePulse(0.42, 0.055, 'downshift');
        }
      } else if (isRapidDownshift && rpmNormApprox > 0.52 && heat >= 0.45) {
        const popProb = isTurbo ? 0.42 : 0.78;
        if (Math.random() < popProb) {
          const heatScale = clamp((heat - 0.35) / 0.55, 0.45, 1.15);
          const bigIntensity = clamp(0.88 + (this.recentDownshiftTimes.length - 2) * 0.14, 0.88, 1.30) * heatScale;
          const allowFlame = heat >= 0.55 && Math.random() < (isTurbo ? 0.45 : 0.85);
          this.scheduleExhaustBackfirePop(now + 0.010, bigIntensity * catScale * 0.82, allowFlame, 'downshift', allowFlame);
          if (!isTurbo && heat >= 0.68 && Math.random() < 0.55) {
            this.scheduleExhaustBackfirePop(now + 0.068 + Math.random() * 0.022, 0.62 * catScale, false, 'downshift', false);
          }
        }
      } else if (rpmNormApprox > 0.64 && heat >= 0.58) {
        const singleProb = isTurbo ? 0.18 : 0.35;
        if (Math.random() < singleProb) {
          const allowFlame = heat >= 0.72 && Math.random() < (isTurbo ? 0.25 : 0.50);
          this.scheduleExhaustBackfirePop(now + 0.014, 0.52 * catScale, false, 'downshift', allowFlame);
        }
      }
    }

    if (this.useWorkletEngine && this.workletNode) {
      this.workletNode.port.postMessage({
        type: 'shift',
        isDownshift,
        cutMs: shiftSpec.ignitionCutMs,
        upshiftPopGain: shiftSpec.upshiftPopGain,
        downshiftBlipGain: shiftSpec.downshiftBlipGain,
        dogRingClashHz: shiftSpec.dogRingClashHz,
        pneumaticHissGain: shiftSpec.pneumaticHissGain,
        fxScale,
        playedSample,
      });
      return;
    }

    if (this.usesRecording) return;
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

    // 4. Upshift ignition-cut bark OR downshift auto-blip exhaust crackle
    const exhaustPopGain = isDownshift ? shiftSpec.downshiftBlipGain : shiftSpec.upshiftPopGain;
    if (exhaustPopGain > 0.02 && !playedSample) {
      const crackBuffer = this.createNoiseBuffer();
      const crackSource = this.ctx.createBufferSource();
      const crackFilter = this.ctx.createBiquadFilter();
      const crackGain = this.ctx.createGain();

      crackSource.buffer = crackBuffer;
      crackFilter.type = 'bandpass';
      crackFilter.frequency.setValueAtTime(isDownshift ? 1150 : 420, now + 0.012);
      crackFilter.Q.setValueAtTime(isDownshift ? 1.4 : 1.8, now + 0.012);

      crackGain.gain.setValueAtTime(0.001, now);
      crackGain.gain.exponentialRampToValueAtTime(exhaustPopGain * fxScale, now + 0.016);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + (isDownshift ? 0.085 : 0.055));

      crackSource.connect(crackFilter);
      crackFilter.connect(crackGain);
      crackGain.connect(this.masterGain);

      crackSource.start(now + 0.01);
      crackSource.stop(now + 0.09);
    }
  }

  /**
   * Updates all per-car audio channels based on 60–120 Hz telemetry.
   * `hybridPowerNorm`: optional [-1..1] MGU regen (-) / battery deploy (+) signal for hybrid chassis.
   */
  public updateSpatialPose(
    cameraPos: THREE.Vector3,
    cameraQuat: THREE.Quaternion,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    carVel: { x: number; y: number; z: number },
    opponents: readonly SpatialOpponentSnapshot[] = []
  ): void {
    if (!this.ctx || !this.isStarted) return;
    const now = this.ctx.currentTime;
    const basis = computeListenerBasis(cameraPos, cameraQuat, this.scratchFwd, this.scratchUp);
    applyListenerBasis(this.ctx, basis, now);

    if (this.enginePanner) {
      const localBay = getEngineBayLocalOffset(this.activeVehicleId);
      this.scratchEnginePos.copy(localBay).applyQuaternion(carQuat).add(carPos);
      setPannerPosition(this.enginePanner, this.scratchEnginePos, now);
    }

    this.opponentSpatial.setVolume(this.settings.isMuted ? 0 : this.settings.masterVolume * this.settings.engineVolume);
    this.opponentSpatial.update(cameraPos, carVel, opponents);
  }

  /**
   * Triggers a physical car-to-car or barrier collision acoustic event.
   * Rate-limited (>= 80ms) to avoid buzzing during sustained wall or door-to-door rubs.
   */
  public triggerCollisionImpact(intensity: number, isScrape = false): void {
    if (!this.ctx || !this.masterGain || !this.isStarted) return;
    const now = this.ctx.currentTime;
    const minGap = isScrape ? 0.095 : 0.08;
    if (now - this.lastCollisionAudioSec < minGap) return;
    this.lastCollisionAudioSec = now;

    const lvl = clamp(intensity, 0.08, 1.0) * this.settings.effectsVolume;
    const dest = this.cabinDryGain ?? this.masterGain;

    if (!isScrape) {
      // Low-end carbon/chassis impact thud (55-115 Hz)
      const thudOsc = this.ctx.createOscillator();
      const thudGain = this.ctx.createGain();
      thudOsc.type = 'triangle';
      const fStart = 95 + lvl * 35;
      thudOsc.frequency.setValueAtTime(fStart, now);
      thudOsc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
      thudGain.gain.setValueAtTime(0.001, now);
      thudGain.gain.linearRampToValueAtTime(0.55 * lvl, now + 0.006);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      thudOsc.connect(thudGain);
      thudGain.connect(dest);
      thudOsc.start(now);
      thudOsc.stop(now + 0.18);
    }

    // Bandpassed carbon/metal crunch or glancing scrape burst
    const buf = this.createNoiseBuffer();
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isScrape ? 1650 : 620 + lvl * 520, now);
    bp.Q.setValueAtTime(isScrape ? 2.6 : 1.1, now);
    const nGain = this.ctx.createGain();
    const dur = isScrape ? 0.11 : 0.18;
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime((isScrape ? 0.18 : 0.42) * lvl, now + 0.008);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(bp);
    bp.connect(nGain);
    nGain.connect(dest);
    src.start(now, Math.random() * 0.4, dur + 0.02);
  }

  public disposeSpatial(): void {
    this.opponentSpatial.dispose();
  }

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
    hybridPowerNorm = 0,
    wheelSurfaces: readonly string[] = [],
    weatherAudio?: { rainIntensity: number; wetness: number }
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
      this.halfOrderGain?.gain.setValueAtTime(0.0, now);
      this.combustionNoiseGain?.gain.setValueAtTime(0.0, now);
      this.valvetrainGain?.gain.setValueAtTime(0.0, now);
      this.revUpGain?.gain.setValueAtTime(0.0, now);
      this.revDownGain?.gain.setValueAtTime(0.0, now);
      this.gearMeshGain?.gain.setValueAtTime(0.0, now);
      this.diffWhineGain?.gain.setValueAtTime(0.0, now);
      this.hybridGain?.gain.setValueAtTime(0.0, now);
      this.tireGain?.gain.setValueAtTime(0.0, now);
      this.kerbGain?.gain.setValueAtTime(0.0, now);
      this.gravelGain?.gain.setValueAtTime(0.0, now);
      this.grassGain?.gain.setValueAtTime(0.0, now);
      this.rainAudioGain?.gain.setValueAtTime(0.0, now);
      this.sprayAudioGain?.gain.setValueAtTime(0.0, now);
      this.windLowGain?.gain.setValueAtTime(0.0, now);
      this.windGain?.gain.setValueAtTime(0.0, now);
      this.nativeEngine?.gain.gain.setValueAtTime(0, now);
      this.workletGain?.gain.setValueAtTime(0.0, now);
      return;
    }

    const manifest = this.sampleMgr.getManifest();
    const engineSpec = manifest.engine;
    const fb = engineSpec.fallback;
    const drivetrain = manifest.drivetrain;
    const camMix = this.getCameraAudioMix(isCockpitView);
    const recordedOnly = this.usesRecording;
    if (this.nativeEngine && !this.useWorkletEngine) {
      const { source, gain, referenceRpm } = this.nativeEngine;
      source.playbackRate.setTargetAtTime(rpm/referenceRpm, now, .012);
      const level = this.settings.engineVolume * camMix.engineScale * (1.15 + 1.6*throttle);
      gain.gain.setTargetAtTime(isShifting ? level*.12 : level, now, .01);
    }
    const engineScale = recordedOnly && !this.useWorkletEngine ? 0 : this.settings.engineVolume * camMix.engineScale;
    const transScale = recordedOnly && !this.useWorkletEngine ? 0 : this.settings.transmissionVolume * camMix.transmissionScale;
    const fxScale = this.settings.effectsVolume;
    const rpmNorm = clamp(
      (rpm - engineSpec.idleRpm) / Math.max(1000, engineSpec.redlineRpm - engineSpec.idleRpm),
      0,
      1
    );

    // --- 0. Exhaust Thermal Model + Overrun Gurgling & Backfire Pop Clusters ---
    const isTurbo = (this.audioProfile?.turboBoost ?? 1.0) > 1.05;
    const heatIn = dtAudio * (0.045 * throttle * Math.pow(rpmNorm, 1.4) + 0.012 * rpmNorm);
    const heatOut =
      dtAudio *
      (0.014 +
        0.014 * (1 - throttle) +
        0.008 * clamp(speedKmh / 280, 0, 1) * (1 - throttle * 0.6));
    this.exhaustTempNorm = clamp(this.exhaustTempNorm + heatIn - heatOut, 0.15, 1.0);

    const catBackfireScale = this.getCategoryBackfireScale();
    const isOverrunDecel = throttle < 0.12 && rpmNorm > 0.24 && dRpmPerSec < -120;
    const isParkedIdle = rpm <= engineSpec.idleRpm * 1.08 && speedKmh < 12.0;
    if (isParkedIdle) {
      // Never run the 12-18 Hz overrun gargle modulation while parked or idling in the pits
      this.overrunGargleEnv = Math.max(0.0, this.overrunGargleEnv - dtAudio * 10.0);
    } else if (throttleDelta < -0.15 && rpmNorm > 0.32) {
      this.overrunGargleEnv = Math.min(1.0, this.overrunGargleEnv + 0.85 * clamp(catBackfireScale, 0.3, 1.3));
    } else if (isOverrunDecel) {
      this.overrunGargleEnv = Math.min(1.0, Math.max(this.overrunGargleEnv - dtAudio * 0.45, 0.55 * rpmNorm));
    } else {
      this.overrunGargleEnv = Math.max(0.0, this.overrunGargleEnv - dtAudio * 3.8);
    }
    this.gargleModPhase += dtAudio * 2 * Math.PI * (12.0 + rpmNorm * 6.0);

    // Rev-limiter fuel-cut pops + blue flames
    // Trigger once on entry, with hysteresis for small RPM fluctuations.
    if (rpm < engineSpec.limiterRpm - 60 || throttle < .2) this.atLimiter = false;
    if (!this.atLimiter && rpm >= engineSpec.limiterRpm && throttle > .35 && now - this.lastLimiterPopSec > .12) {
      this.atLimiter = true;
      this.lastLimiterPopSec = now;
      const allowLimFlame = this.exhaustTempNorm >= 0.45;
      this.scheduleExhaustBackfirePop(now, 0.72 * Math.max(0.55, catBackfireScale), true, 'limiter', allowLimFlame);
    }

    // Authentic heat-gated lift-off overrun backfire clusters (NA louder/sharper, Turbo deeper/rarer)
    const canBackfire =
      catBackfireScale > 0.4 &&
      this.exhaustTempNorm > 0.48 &&
      throttle < 0.10 &&
      rpmNorm > 0.30 &&
      (dRpmPerSec < -180 || this.overrunGargleEnv > 0.38);
    if (canBackfire && now - this.lastOverrunCrackleSec >= this.nextCrackleGapSec) {
      this.lastOverrunCrackleSec = now;
      const isGT = this.activeVehicleCategory !== 'f1' && this.activeVehicleCategory !== 'prototype';
      const popGapMin = isGT ? (isTurbo ? 0.085 : 0.052) : 0.095;
      const popGapSpan = isGT ? (isTurbo ? 0.15 : 0.10) : 0.15;
      this.nextCrackleGapSec = popGapMin + Math.random() * popGapSpan;
      const heatFactor = clamp((this.exhaustTempNorm - 0.44) / 0.50, 0.25, 1.0);
      const isBigBang =
        this.exhaustTempNorm > 0.68 &&
        rpmNorm > 0.45 &&
        Math.random() < (isGT ? (isTurbo ? 0.12 : 0.26) : 0.14);
      const popIntensity = clamp(
        (0.28 + fb.overrunCrackleGain * 1.1) * rpmNorm * catBackfireScale * heatFactor * (isTurbo ? 0.78 : 1.0),
        0.16,
        1.18
      );
      this.scheduleExhaustBackfirePop(now, popIntensity, isBigBang, 'overrun', isBigBang);
    }

    // Firing frequency is locked to crank speed, including the oscillator fallback.
    const f0 = Math.max(28, rpm * engineSpec.firingOrdersPerRev / 60);
    const mult = fb.harmonicMultipliers;

    const gearIndex = Math.max(0, gear - 1);
    let gearRatioMultiplier = 1.0;
    if (gear >= 1) {
      gearRatioMultiplier =
        drivetrain.gearMeshRatios[gearIndex] ?? 1.0 + (gear - 1) * 0.06;
    } else if (gear === -1) {
      gearRatioMultiplier = 0.85;
    }

    if (this.useWorkletEngine && this.workletNode && this.workletGain) {
      this.workletGain.gain.setTargetAtTime(1.0, now, 0.015);
      const setParam = (name: string, val: number, tau = 0.012) => {
        const param = this.workletNode?.parameters.get(name);
        if (param) {
          param.setTargetAtTime(val, now, tau);
        }
      };

      setParam('rpm', clamp(rpm, 350, 19500), 0.01);
      setParam('throttle', clamp(throttle, 0, 1), 0.012);
      setParam('speedKmh', Math.max(0, speedKmh), 0.015);
      setParam('gear', gear, 0.005);
      setParam('gearMeshMultiplier', gearRatioMultiplier, 0.008);
      setParam('slipAmount', clamp(Math.abs(maxSlipAngleRad) / 0.25, 0, 2), 0.02);
      setParam('clutchInput', clamp(clutchInput, 0, 1), 0.012);
      setParam('engineGain', engineScale, 0.018);
      setParam('transGain', transScale, 0.018);
      setParam('fxGain', fxScale, 0.018);
      setParam('isShifting', isShifting ? 1 : 0, 0.005);
      setParam('isDownshiftBlip', isDownshiftBlip ? 1 : 0, 0.005);

      // Keep legacy procedural engine & gearbox oscillators strictly silent (zero bleed)
      this.engineGain?.gain.setTargetAtTime(0.0, now, 0.015);
      this.subBassGain?.gain.setTargetAtTime(0.0, now, 0.015);
      this.halfOrderGain?.gain.setTargetAtTime(0.0, now, 0.015);
      this.combustionNoiseGain?.gain.setTargetAtTime(0.0, now, 0.015);
      this.valvetrainGain?.gain.setTargetAtTime(0.0, now, 0.015);
      this.revUpGain?.gain.setTargetAtTime(0.0, now, 0.015);
      this.revDownGain?.gain.setTargetAtTime(0.0, now, 0.015);
      this.gearMeshGain?.gain.setTargetAtTime(0.0, now, 0.015);
      this.diffWhineGain?.gain.setTargetAtTime(0.0, now, 0.015);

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
    } else {
      this.workletGain?.gain.setTargetAtTime(0.0, now, 0.015);

      this.fundamentalOsc?.frequency.setTargetAtTime(f0 * mult[0], now, 0.02);
      this.harmonicOsc1?.frequency.setTargetAtTime(f0 * mult[1], now, 0.02);
      this.harmonicOsc2?.frequency.setTargetAtTime(f0 * mult[2], now, 0.02);
      this.subBassOsc?.frequency.setTargetAtTime(Math.max(24, f0 * 0.5), now, 0.02);
      this.halfOrderOsc?.frequency.setTargetAtTime(Math.max(22, f0 * 0.5), now, 0.02);
      this.combustionAmOsc?.frequency.setTargetAtTime(f0, now, 0.02);

      // Throttle-coupled intake butterfly + high-RPM exhaust resonance scream
      const targetCutoff = 1250 + Math.pow(throttle, 0.75) * 3200 + rpmNorm * 2000;
      this.loadLowPassFilter?.frequency.setTargetAtTime(targetCutoff, now, 0.025);
      this.intakeFormantFilter?.gain.setTargetAtTime(1.5 + throttle * 4.5, now, 0.03);
      const dynamicFormantHz = fb.formantHz * (0.88 + rpmNorm * 0.32);
      this.engineFormantFilter?.frequency.setTargetAtTime(dynamicFormantHz, now, 0.03);
      this.combustionBandFilter?.frequency.setTargetAtTime(950 + rpmNorm * 1450, now, 0.03);

      if (isDownshiftBlip) {
        this.engineGain?.gain.setTargetAtTime(0.42 * engineScale, now, 0.012);
        this.subBassGain?.gain.setTargetAtTime(0.26 * fb.subWeight * camMix.subBassScale * engineScale, now, 0.012);
        this.halfOrderGain?.gain.setTargetAtTime(0.18 * engineScale, now, 0.012);
        this.combustionNoiseGain?.gain.setTargetAtTime(0.16 * engineScale, now, 0.012);
        this.valvetrainGain?.gain.setTargetAtTime(0.055 * rpmNorm * engineScale, now, 0.015);
      } else if (isShifting) {
        const cutTau = Math.max(0.005, manifest.shifts.ignitionCutMs * 0.00025);
        this.engineGain?.gain.setTargetAtTime(0.035 * engineScale, now, cutTau);
        this.subBassGain?.gain.setTargetAtTime(0.035 * engineScale, now, cutTau);
        this.halfOrderGain?.gain.setTargetAtTime(0.02 * engineScale, now, cutTau);
        this.combustionNoiseGain?.gain.setTargetAtTime(0.01 * engineScale, now, cutTau);
        this.valvetrainGain?.gain.setTargetAtTime(0.02 * rpmNorm * engineScale, now, cutTau);
      } else {
        const loadVolume = (0.16 + throttle * 0.24 + rpmNorm * 0.05) * engineScale;
        this.engineGain?.gain.setTargetAtTime(loadVolume, now, 0.035);
        const subVolume =
          (0.08 + throttle * 0.18) * fb.subWeight * camMix.subBassScale * engineScale;
        this.subBassGain?.gain.setTargetAtTime(subVolume, now, 0.035);
        this.halfOrderGain?.gain.setTargetAtTime(
          (0.06 + throttle * 0.14) * fb.subWeight * engineScale,
          now,
          0.035
        );
        this.combustionNoiseGain?.gain.setTargetAtTime(
          (0.025 + throttle * 0.15) * (0.45 + rpmNorm * 0.55) * engineScale,
          now,
          0.03
        );
        // Rigid mechanical valvetrain metallic clatter rises sharply toward redline
        this.valvetrainGain?.gain.setTargetAtTime(
          (0.012 + Math.pow(rpmNorm, 1.8) * 0.055) * engineScale,
          now,
          0.03
        );
      }

      // --- 2. Dedicated Rev-Up Induction & Rev-Down Decel Overrun Channels + Crackle Pops ---
      const revUpIntensity =
        throttle > 0.35 && dRpmPerSec > 450
          ? clamp(((dRpmPerSec - 450) / 3600) * throttle, 0, 1)
          : 0;
      const revDownIntensity =
        throttle < 0.12 && rpmNorm > 0.28 && dRpmPerSec < -350
          ? clamp(((-dRpmPerSec - 350) / 3200) * rpmNorm, 0, 1)
          : 0;

      // Overrun backfires now fire universally in Section 0 above (both worklet & sample modes)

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

      const shiftMeshDuck = isShifting ? 0.32 : 1.0;
      const clutchDecoupling = 1.0 - clamp(clutchInput, 0, 1);
      this.gearMeshGain?.gain.setTargetAtTime(
        meshVolume * transScale * clutchDecoupling * shiftMeshDuck,
        now,
        0.025
      );
      this.diffWhineGain?.gain.setTargetAtTime(
        diffVolume * transScale * clutchDecoupling * shiftMeshDuck,
        now,
        0.025
      );
    }

    // --- 4. Per-Car Hybrid / Battery Electric MGU Channel ---
    const hybrid = manifest.hybrid;
    if (!recordedOnly && hybrid.enabled && this.hybridOsc && this.hybridGain && this.hybridFilter) {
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
      this.hybridGain.gain.setTargetAtTime(targetHybridGain * transScale * 0.42, now, 0.03);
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

    // --- 5B. Per-Wheel Tactile Surface Audio (Stepped Kerbs, Gravel Traps, Grass) ---
    let kerbWheels = 0;
    let gravelWheels = 0;
    let grassWheels = 0;
    for (let i = 0; i < wheelSurfaces.length; i++) {
      const s = wheelSurfaces[i];
      if (s === 'rumble_kerb') kerbWheels++;
      else if (s === 'gravel') gravelWheels++;
      else if (s === 'grass') grassWheels++;
    }
    const speedFactor = clamp(speedKmh / 140, 0, 1.35);
    if (kerbWheels > 0 && speedKmh > 10) {
      const kerbHz = clamp(22 + speedKmh * 0.16, 22, 46);
      this.kerbOsc?.frequency.setTargetAtTime(kerbHz, now, 0.02);
      const kv = clamp((kerbWheels / 2) * 0.28 * speedFactor, 0, 0.42) * fxScale;
      this.kerbGain?.gain.setTargetAtTime(kv, now, 0.015);
    } else {
      this.kerbGain?.gain.setTargetAtTime(0.0, now, 0.025);
    }
    if (gravelWheels > 0 && speedKmh > 6) {
      const gv = clamp((gravelWheels / 2.5) * 0.30 * speedFactor, 0, 0.42) * fxScale;
      this.gravelFilterNode?.frequency.setTargetAtTime(1400 + Math.random() * 900, now, 0.02);
      this.gravelGain?.gain.setTargetAtTime(gv, now, 0.02);
    } else {
      this.gravelGain?.gain.setTargetAtTime(0.0, now, 0.03);
    }
    if (grassWheels > 0 && speedKmh > 6) {
      const grv = clamp((grassWheels / 2.5) * 0.18 * speedFactor, 0, 0.26) * fxScale;
      this.grassGain?.gain.setTargetAtTime(grv, now, 0.025);
    } else {
      this.grassGain?.gain.setTargetAtTime(0.0, now, 0.035);
    }

    // --- 5C. Weather Audio (Cabin Rain Patter & Wet Tire Splash Hiss) ---
    if (weatherAudio) {
      const rInt = clamp(weatherAudio.rainIntensity, 0, 1);
      const wet = clamp(weatherAudio.wetness, 0, 1);
      this.rainAudioFilter?.frequency.setTargetAtTime(isCockpitView ? 1250 : 1900, now, 0.05);
      this.rainAudioGain?.gain.setTargetAtTime(rInt * (isCockpitView ? 0.16 : 0.11) * fxScale, now, 0.08);
      const sprayVol = clamp(speedKmh / 180, 0, 1) * wet * 0.22 * fxScale;
      this.sprayAudioFilter?.frequency.setTargetAtTime(1600 + clamp(speedKmh / 240, 0, 1) * 1400, now, 0.05);
      this.sprayAudioGain?.gain.setTargetAtTime(sprayVol, now, 0.06);
    } else {
      this.rainAudioGain?.gain.setTargetAtTime(0.0, now, 0.08);
      this.sprayAudioGain?.gain.setTargetAtTime(0.0, now, 0.08);
    }

    // --- 6. Aerodynamic Wind Noise (Exterior Cameras Only: adds airflow over identical onboard audio) ---
    if (camMix.windMix <= 0.001) {
      this.windLowGain?.gain.setTargetAtTime(0.0, now, 0.04);
      this.windGain?.gain.setTargetAtTime(0.0, now, 0.04);
    } else {
      const vNorm = clamp(speedKmh / 270, 0, 1);
      const lowWindVol = Math.pow(vNorm, 1.9) * 0.22 * fxScale * camMix.windMix;
      const highWindVol = Math.pow(vNorm, 2.4) * 0.26 * fxScale * camMix.windMix;
      this.windLowGain?.gain.setTargetAtTime(lowWindVol, now, 0.045);
      this.windFilterNode?.frequency.setTargetAtTime(680 + vNorm * 720, now, 0.05);
      this.windGain?.gain.setTargetAtTime(highWindVol, now, 0.045);
    }
  }
}
