import {
  PORSCHE_992_RSR,
  VehicleAudioProfile,
  VehicleCatalogEntry,
} from './vehicle-registry';
import {
  DeepPartialManifest,
  RpmBandWeight,
  RpmSampleBand,
  VehicleAudioManifest,
  computeRpmBandWeights,
  mergeVehicleAudioManifest,
  resolveVehicleAudioManifest,
} from './vehicle-audio';

export type { DeepPartialManifest, RpmBandWeight, RpmSampleBand, VehicleAudioManifest };
export { computeRpmBandWeights, mergeVehicleAudioManifest, resolveVehicleAudioManifest };

export const DEFAULT_CAR_AUDIO_ENTRY: VehicleAudioManifest =
  resolveVehicleAudioManifest(PORSCHE_992_RSR);

export type { VehicleAudioProfile, VehicleCatalogEntry };
