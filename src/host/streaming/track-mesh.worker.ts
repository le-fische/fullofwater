import * as THREE from 'three';
import type { CircuitRuntimeConfig, DemGrid } from '../../common/circuit-registry';
import type { CircuitFeatures } from '../../common/circuit-features';
import type { SplinePoint, TrackLandmark } from './centerline';
import {
  ChunkRawBuffers,
  SculptedHeightField,
  TrackMeshGenerator,
  TrackMeshOptions,
} from './track-mesh-generator';

export interface SerializedSplinePoint {
  distance: number;
  position: [number, number, number];
  tangent: [number, number, number];
  normal: [number, number, number];
  binormal: [number, number, number];
  bankingRad: number;
  hasSignedBanking?: boolean;
  crownHeightM?: number;
  turnRate: number;
  trackWidth: number;
  elevation: number;
  landmark?: TrackLandmark;
}

export type TrackMeshWorkerRequest =
  | {
      type: 'init';
      circuitId: string;
      samples: SerializedSplinePoint[];
      config?: CircuitRuntimeConfig;
      dem?: DemGrid;
      features?: CircuitFeatures;
      sculptedHeightField?: SculptedHeightField;
    }
  | {
      type: 'build';
      requestId: number;
      chunkIndex: number;
      startIdx: number;
      endIdx: number;
      collisionOverlapSamples: number;
    };

export type TrackMeshWorkerResponse =
  | {
      type: 'chunk';
      requestId: number;
      chunkIndex: number;
      raw: ChunkRawBuffers;
    }
  | {
      type: 'error';
      requestId: number;
      chunkIndex: number;
      message: string;
    };

interface WorkerState {
  samples: SplinePoint[];
  options: TrackMeshOptions;
}

let state: WorkerState | null = null;

export function rehydrateSplineSamples(rawSamples: SerializedSplinePoint[]): SplinePoint[] {
  return rawSamples.map((s) => ({
    distance: s.distance,
    position: new THREE.Vector3(s.position[0], s.position[1], s.position[2]),
    tangent: new THREE.Vector3(s.tangent[0], s.tangent[1], s.tangent[2]),
    normal: new THREE.Vector3(s.normal[0], s.normal[1], s.normal[2]),
    binormal: new THREE.Vector3(s.binormal[0], s.binormal[1], s.binormal[2]),
    bankingRad: s.bankingRad,
    hasSignedBanking: s.hasSignedBanking,
    crownHeightM: s.crownHeightM,
    turnRate: s.turnRate,
    trackWidth: s.trackWidth,
    elevation: s.elevation,
    landmark: s.landmark,
  }));
}

if (typeof self !== 'undefined') {
  self.onmessage = (event: MessageEvent<TrackMeshWorkerRequest>) => {
    const msg = event.data;
    if (!msg) return;

    if (msg.type === 'init') {
      state = {
        samples: rehydrateSplineSamples(msg.samples),
        options: {
          circuitId: msg.circuitId,
          config: msg.config,
          dem: msg.dem,
          features: msg.features,
          sculptedHeightField: msg.sculptedHeightField,
        },
      };
      return;
    }

    if (msg.type === 'build') {
      if (!state) {
        const err: TrackMeshWorkerResponse = {
          type: 'error',
          requestId: msg.requestId,
          chunkIndex: msg.chunkIndex,
          message: 'Track mesh worker not initialized',
        };
        self.postMessage(err);
        return;
      }

      try {
        const raw = TrackMeshGenerator.generateChunkRawBuffers(
          state.samples,
          msg.startIdx,
          msg.endIdx,
          msg.collisionOverlapSamples,
          state.options
        );
        const response: TrackMeshWorkerResponse = {
          type: 'chunk',
          requestId: msg.requestId,
          chunkIndex: msg.chunkIndex,
          raw,
        };
        const transfers: ArrayBuffer[] = [
          raw.visualPositions.buffer as ArrayBuffer,
          raw.visualNormals.buffer as ArrayBuffer,
          raw.visualColors.buffer as ArrayBuffer,
          raw.visualUvs.buffer as ArrayBuffer,
          raw.visualIndices.buffer as ArrayBuffer,
          raw.collisionVertices.buffer as ArrayBuffer,
          raw.collisionIndices.buffer as ArrayBuffer,
        ];
        (self as unknown as { postMessage: (msg: any, transfer: Transferable[]) => void }).postMessage(
          response,
          transfers
        );
      } catch (err: any) {
        const errResp: TrackMeshWorkerResponse = {
          type: 'error',
          requestId: msg.requestId,
          chunkIndex: msg.chunkIndex,
          message: err?.message || String(err),
        };
        self.postMessage(errResp);
      }
    }
  };
}
