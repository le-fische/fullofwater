import coverage from '../../common/grain-banks.json';
import type { VehicleAudioManifest } from '../../common/vehicle-audio';

import { onboardBank } from '../../common/recorded-audio';
export { onboardBank, recordedPorsche } from '../../common/recorded-audio';

export function decodeGrains(bytes: ArrayBuffer, key: keyof typeof coverage) {
  const view = new DataView(bytes);
  const rate = view.getUint32(4, true);
  const size = view.getUint32(8, true);
  const count = view.getUint32(12, true);
  const stride = size * 2 + 4;
  if (view.getUint32(0) !== 0x47524e33 || rate !== 24000 || size !== 3456 ||
      count !== coverage[key].length || bytes.byteLength < 16 + count * stride)
    throw Error('Invalid onboard bank ' + key);
  const rpm = new Float32Array(count);
  const load = new Float32Array(count);
  const pcm = new Float32Array(count * size);
  for (let i = 0; i < count; i++) {
    const start = 16 + i * stride;
    rpm[i] = view.getUint16(start, true);
    load[i] = view.getUint8(start+2) / 255;
    if (rpm[i] !== coverage[key][i] || rpm[i] <= 0) throw Error('Stale onboard bank ' + key);
    for (let j = 0; j < size; j++) pcm[i * size + j] = view.getInt16(start + 4 + j * 2, true) / 32768;
  }
  let cursor = 16 + count * stride;
  function readTrack(minimum: number) {
    const length = view.getUint32(cursor, true);
    cursor += 4;
    if (length < minimum || cursor + 2*length > bytes.byteLength) throw Error('Invalid recorded stem');
    const data = new Float32Array(length);
    for (let i = 0; i < length; i++, cursor += 2) data[i] = view.getInt16(cursor, true)/32768;
    return data;
  }
  const tracks = {
    pull: readTrack(48000), whine: readTrack(48000), up: readTrack(2), down: readTrack(2),
  };
  if (cursor !== bytes.byteLength) throw Error('Unexpected trailing audio data');
  return { rate, size, rpm, pcm, load, recorded: true, ...tracks };
}

// Share one fetch and decode across the player and nearby cars. Never
// transfer ownership of these buffers to the audio thread.
type Key = keyof typeof coverage;
const banks = new Map<Key, Promise<ReturnType<typeof decodeGrains>>>();
export function loadBank(key: Key) {
  let pending = banks.get(key);
  if (!pending) {
    pending = fetch('/assets/audio/grains/' + key + '.bin').then(async response => {
      if (!response.ok) throw Error('Missing onboard bank ' + key);
      return decodeGrains(await response.arrayBuffer(), key);
    }).catch(error => {
      banks.delete(key);
      throw error;
    });
    banks.set(key, pending);
  }
  return pending;
}

export class OnboardGrains {
  private current = '';
  private node?: AudioWorkletNode;

  select(node: AudioWorkletNode, manifest: VehicleAudioManifest) {
    const key = onboardBank(manifest);
    const vehicleId = manifest.vehicleId;
    if (this.current === vehicleId && this.node === node) return;
    this.current = vehicleId;
    this.node = node;
    if (!key) return;
    loadBank(key).then(bank => {
      if (this.current === vehicleId && this.node === node)
        node.port.postMessage({type: 'grains', vehicleId, bank});
    }).catch(error => {
      if (this.current === vehicleId && this.node === node) {
        this.current = '';
        console.warn('Onboard bank unavailable for ' + vehicleId, error);
      }
    });
  }
}

// Lightweight native loop for spatial voices. Crossfade into the start at
// an integer crank-cycle offset so the wrap has continuous sample values.
const loops = new Map<Key, Promise<AudioBuffer>>();
export function recordedLoop(ctx: BaseAudioContext, key: Key, cycle: number) {
  let loop = loops.get(key);
  if (!loop) {
    loop = loadBank(key).then(({pull, rate}) => {
      const fade = 4200;
      const n = Math.floor((pull.length - fade) / cycle) * cycle;
      const buffer = ctx.createBuffer(1, n, rate);
      const samples = buffer.getChannelData(0);
      samples.set(pull.subarray(0, n));
      for (let i = 0; i < fade; i++) {
        const w = .5 - .5 * Math.cos(Math.PI * i / fade);
        samples[i] = (pull[n+i]*(1-w) + pull[i]*w) / Math.sqrt(1-.96*w*(1-w));
      }
      return buffer;
    }).catch(error => {
      loops.delete(key);
      throw error;
    });
    loops.set(key, loop);
  }
  return loop;
}
