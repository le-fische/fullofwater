import { getCircuitDefinition } from '../../src/common/circuit-registry';

export interface ChunkBounds {
  min: [number, number, number];
  max: [number, number, number];
}

export interface ChunkManifestEntry {
  index: number;
  name: string;
  startSample: number;
  endSample: number;
  collisionStartSample: number;
  collisionEndSample: number;
  startDistanceM: number;
  endDistanceM: number;
  collisionStartDistanceM: number;
  collisionEndDistanceM: number;
  bounds: ChunkBounds;
  visualMesh: string;
  collisionMesh: string;
}

export interface ChunkManifest {
  totalLengthMeters: number;
  totalLength: number;
  sampleCount: number;
  sampleSpacingM: number;
  chunkCount: number;
  collisionOverlapSamples: number;
  chunks: ChunkManifestEntry[];
  startFinishDistanceM: number;
}

export class TrackSweeper {
  public static readonly CHUNK_COUNT = 11;
  public static readonly TOTAL_LENGTH_M = 20710;
  public static readonly OVERLAP_M = 125;
  public static readonly COLLISION_OVERLAP_SAMPLES = 25;

  static generateChunkManifest(
    totalLengthM: number = this.TOTAL_LENGTH_M,
    sampleCount = Math.ceil(totalLengthM / 5) + 1,
    circuitId = 'nordschleife'
  ): ChunkManifest {
    const circuit = getCircuitDefinition(circuitId);
    const chunkCount = Math.max(
      circuit.minChunkCount,
      Math.min(circuit.maxChunkCount, Math.round(totalLengthM / circuit.chunkTargetLengthM))
    );
    const chunkSamples = sampleCount / chunkCount;
    const sampleSpacingM = totalLengthM / Math.max(1, sampleCount - 1);
    const manifest: ChunkManifest = {
      totalLengthMeters: totalLengthM,
      totalLength: totalLengthM,
      sampleCount,
      sampleSpacingM,
      chunkCount,
      collisionOverlapSamples: this.COLLISION_OVERLAP_SAMPLES,
      chunks: [],
      startFinishDistanceM: 0,
    };

    for (let i = 0; i < chunkCount; i++) {
      const startSample = Math.round(i * chunkSamples);
      const endSample = i === chunkCount - 1 ? sampleCount : Math.round((i + 1) * chunkSamples);
      const collisionStartSample = Math.max(0, startSample - this.COLLISION_OVERLAP_SAMPLES);
      const collisionEndSample = Math.min(sampleCount, endSample + this.COLLISION_OVERLAP_SAMPLES);
      const start = (i * totalLengthM) / chunkCount;
      const end = ((i + 1) * totalLengthM) / chunkCount;
      const overlapM = this.COLLISION_OVERLAP_SAMPLES * sampleSpacingM;
      const pad = String(i).padStart(2, '0');
      manifest.chunks.push({
        index: i,
        name: `chunk_${pad}`,
        startSample,
        endSample,
        collisionStartSample,
        collisionEndSample,
        startDistanceM: start,
        endDistanceM: end,
        collisionStartDistanceM: Math.max(0, start - overlapM),
        collisionEndDistanceM: Math.min(totalLengthM, end + overlapM),
        bounds: { min: [0, 0, 0], max: [0, 0, 0] },
        visualMesh: `/assets/track/chunks/${circuit.id}_chunk_${pad}.glb`,
        collisionMesh: `/assets/track/chunks/${circuit.id}_chunk_${pad}.col.glb`,
      });
    }
    return manifest;
  }

  static populateChunkBounds(
    manifest: ChunkManifest,
    samples: readonly { position: [number, number, number] }[]
  ): void {
    for (const chunk of manifest.chunks) {
      const min: [number, number, number] = [Infinity, Infinity, Infinity];
      const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
      for (let i = chunk.collisionStartSample; i < chunk.collisionEndSample; i++) {
        const position = samples[i]?.position;
        if (!position) continue;
        for (let axis = 0; axis < 3; axis++) {
          min[axis] = Math.min(min[axis], position[axis]);
          max[axis] = Math.max(max[axis], position[axis]);
        }
      }
      if (min[0] !== Infinity) chunk.bounds = { min, max };
    }
  }
}
