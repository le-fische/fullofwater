import { onboardBank } from '../../common/recorded-audio';
/**
 * Audio Sample Manager & Per-Vehicle Manifest Loader
 * Loads optional per-car audio manifests (`/assets/cars/<vehicleId>/audio.json`),
 * decodes multi-RPM engine/drivetrain/shift/hybrid stems, and preserves synchronous
 * procedural fallback when stems are not present yet.
 */

import {
  DEFAULT_CAR_AUDIO_ENTRY,
  DeepPartialManifest,
  RpmSampleBand,
  VehicleAudioManifest,
  resolveVehicleAudioManifest,
} from '../../common/vehicle-audio-helpers';
import {
  PORSCHE_992_RSR,
  VehicleAudioProfile,
  VehicleCatalogEntry,
  VehicleClassId,
  VehicleSoundConfig,
} from '../../common/vehicle-registry';

export type { VehicleClassId, VehicleSoundConfig };

export const STANDARD_SOUND_PROFILES: Record<VehicleClassId, VehicleSoundConfig> = {
  gt: {
    classId: 'gt',
    gearMeshTeeth: 32,
    diffWhineRatio: 11.4,
    engineCylinders: 6,
    samplePaths: {},
  },
  f1: {
    classId: 'f1',
    gearMeshTeeth: 39,
    diffWhineRatio: 15.2,
    engineCylinders: 6,
    samplePaths: {},
  },
  prototype: {
    classId: 'prototype',
    gearMeshTeeth: 35,
    diffWhineRatio: 12.6,
    engineCylinders: 8,
    samplePaths: {},
  },
};

export class AudioSampleManager {
  private ctx: AudioContext | null = null;
  private samples = new Map<string, AudioBuffer>();
  private loadingPromises = new Map<string, Promise<AudioBuffer | null>>();
  private manifestCache = new Map<string, DeepPartialManifest | null>();
  private activeEntry: VehicleCatalogEntry = PORSCHE_992_RSR;
  private currentManifest: VehicleAudioManifest = DEFAULT_CAR_AUDIO_ENTRY;
  private currentConfig: VehicleSoundConfig = { ...STANDARD_SOUND_PROFILES.gt };
  private audioProfile: VehicleAudioProfile | null = PORSCHE_992_RSR.audioProfile;
  private generation = 0;

  public onManifestUpdated?: (manifest: VehicleAudioManifest) => void;

  constructor() {}

  async setContext(ctx: AudioContext): Promise<void> {
    this.ctx = ctx;
    if (this.activeEntry) {
      const reqGen = this.generation;
      await this.preloadManifestSamples(this.currentManifest);
      if (reqGen === this.generation) {
        this.onManifestUpdated?.(this.currentManifest);
      }
    }
  }

  setVehicleClass(classId: VehicleClassId): void {
    if (STANDARD_SOUND_PROFILES[classId]) {
      this.currentConfig = { ...STANDARD_SOUND_PROFILES[classId] };
    }
  }

  setVehicleEntry(entry: VehicleCatalogEntry): void {
    const reqGen = ++this.generation;
    this.activeEntry = entry;
    this.audioProfile = entry.audioProfile;

    const cachedJson = this.manifestCache.get(entry.id) ?? null;
    this.applyManifest(resolveVehicleAudioManifest(entry, cachedJson));

    if (typeof window === 'undefined' || typeof fetch !== 'function') {
      return;
    }

    if (!this.manifestCache.has(entry.id)) {
      void this.fetchCarManifestJson(entry.id).then((jsonOverride) => {
        if (reqGen !== this.generation) return;
        if (jsonOverride) {
          this.applyManifest(resolveVehicleAudioManifest(entry, jsonOverride));
          this.onManifestUpdated?.(this.currentManifest);
        }
        void this.preloadManifestSamples(this.currentManifest).then(() => {
          if (reqGen === this.generation) {
            this.onManifestUpdated?.(this.currentManifest);
          }
        });
      });
    } else {
      void this.preloadManifestSamples(this.currentManifest).then(() => {
        if (reqGen === this.generation) {
          this.onManifestUpdated?.(this.currentManifest);
        }
      });
    }
  }

  private applyManifest(manifest: VehicleAudioManifest): void {
    this.currentManifest = manifest;
    const classId: VehicleClassId =
      this.activeEntry.category === 'f1'
        ? 'f1'
        : this.activeEntry.category === 'prototype'
        ? 'prototype'
        : 'gt';
    this.currentConfig = {
      classId,
      gearMeshTeeth: manifest.drivetrain.gearMeshTeeth,
      diffWhineRatio: manifest.drivetrain.diffWhineRatio,
      engineCylinders: Math.round(manifest.engine.firingOrdersPerRev * 2),
      samplePaths: {
        shiftUp: manifest.shifts.upshiftSamples[0],
        shiftDown: manifest.shifts.downshiftSamples[0],
        transmissionWhine: manifest.drivetrain.whineSampleUrl,
      },
    };
  }

  private async fetchCarManifestJson(vehicleId: string): Promise<DeepPartialManifest | null> {
    try {
      const resp = await fetch(`/assets/cars/${encodeURIComponent(vehicleId)}/audio.json`);
      if (!resp.ok) {
        this.manifestCache.set(vehicleId, null);
        return null;
      }
      const parsed = (await resp.json()) as DeepPartialManifest;
      this.manifestCache.set(vehicleId, parsed);
      return parsed;
    } catch {
      this.manifestCache.set(vehicleId, null);
      return null;
    }
  }

  private async preloadManifestSamples(manifest: VehicleAudioManifest): Promise<void> {
    if (!this.ctx) return;
    if (onboardBank(manifest)) {
      const starter = manifest.ignition.starterSampleUrl;
      if (starter) await this.loadSample(starter, starter);
      return;
    }
    const urls = new Set<string>();
    for (const band of manifest.engine.onThrottleSamples) {
      if (band.url) urls.add(band.url);
    }
    for (const band of manifest.engine.offThrottleSamples) {
      if (band.url) urls.add(band.url);
    }
    for (const u of manifest.engine.revUpSamples) if (u) urls.add(u);
    for (const u of manifest.engine.revDownSamples) if (u) urls.add(u);
    for (const u of manifest.shifts.upshiftSamples) if (u) urls.add(u);
    for (const u of manifest.shifts.downshiftSamples) if (u) urls.add(u);
    if (manifest.drivetrain.whineSampleUrl) urls.add(manifest.drivetrain.whineSampleUrl);
    if (manifest.hybrid.deploySampleUrl) urls.add(manifest.hybrid.deploySampleUrl);
    if (manifest.hybrid.regenSampleUrl) urls.add(manifest.hybrid.regenSampleUrl);
    if (manifest.ignition.starterSampleUrl) urls.add(manifest.ignition.starterSampleUrl);

    if (urls.size === 0) return;
    await Promise.all(Array.from(urls, (url) => this.loadSample(url, url)));
  }

  getManifest(): VehicleAudioManifest {
    return this.currentManifest;
  }

  getConfig(): VehicleSoundConfig {
    return this.currentConfig;
  }

  getAudioProfile(): VehicleAudioProfile | null {
    return this.audioProfile;
  }

  getLoadedSampleBands(mode: 'on' | 'off'): Array<{ band: RpmSampleBand; buffer: AudioBuffer }> {
    const bands =
      mode === 'on'
        ? this.currentManifest.engine.onThrottleSamples
        : this.currentManifest.engine.offThrottleSamples;
    const loaded: Array<{ band: RpmSampleBand; buffer: AudioBuffer }> = [];
    for (const band of bands) {
      if (!band.url) continue;
      const buf = this.samples.get(band.url);
      if (buf) {
        loaded.push({ band, buffer: buf });
      }
    }
    return loaded;
  }

  async loadSample(id: string, url: string): Promise<AudioBuffer | null> {
    if (this.samples.has(id)) {
      return this.samples.get(id)!;
    }
    if (this.loadingPromises.has(id)) {
      return this.loadingPromises.get(id)!;
    }
    if (!this.ctx || typeof fetch !== 'function') return null;

    const promise = (async () => {
      try {
        const resp = await fetch(url);
        if (!resp.ok) return null;
        const arrayBuffer = await resp.arrayBuffer();
        const decoded = await this.ctx!.decodeAudioData(arrayBuffer);
        this.samples.set(id, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.loadingPromises.delete(id);
      }
    })();

    this.loadingPromises.set(id, promise);
    return promise;
  }

  hasSample(id: string): boolean {
    return this.samples.has(id);
  }

  getSample(id: string): AudioBuffer | undefined {
    return this.samples.get(id);
  }

  playRandomOneShot(
    urls: readonly string[],
    destination: AudioNode,
    volume = 1.0,
    playbackRate = 1.0
  ): boolean {
    const ready = urls.filter((u) => this.samples.has(u));
    if (ready.length === 0) return false;
    const chosen = ready[Math.floor(Math.random() * ready.length)];
    return this.playOneShot(chosen, destination, volume, playbackRate);
  }

  playOneShot(
    id: string,
    destination: AudioNode,
    volume = 1.0,
    playbackRate = 1.0
  ): boolean {
    const buffer = this.samples.get(id);
    if (!buffer || !this.ctx) return false;

    try {
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = playbackRate;

      const gain = this.ctx.createGain();
      gain.gain.value = volume;

      source.connect(gain);
      gain.connect(destination);

      source.start();
      return true;
    } catch {
      return false;
    }
  }
}
