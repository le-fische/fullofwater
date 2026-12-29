import * as THREE from 'three';
import type { VehicleTelemetry } from '../../common/types';

/**
 * Controls Porsche 963 LMDh rear central FIA rain / MGU-K harvest LED beacon
 * independently from the full-width solid Porsche rear LED lightbar.
 */
export class P963VisualController {
  private rainLightMaterial: THREE.MeshStandardMaterial | null = null;
  private flashPhase = 0;

  public attachModel(model: THREE.Object3D): void {
    this.rainLightMaterial = null;
    model.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.name.toLowerCase().includes('p963_rain_light_emissive')) {
        const dedicatedMat = new THREE.MeshStandardMaterial({
          name: 'p963_rain_light_live',
          color: 0x991b1b,
          emissive: 0xff1e1e,
          emissiveIntensity: 0.35,
          roughness: 0.14,
          metalness: 0.08,
        });
        obj.material = dedicatedMat;
        this.rainLightMaterial = dedicatedMat;
      }
    });
  }

  public update(telemetry: VehicleTelemetry, dt: number): void {
    if (!this.rainLightMaterial) return;
    const shouldPulse = Boolean(telemetry.ersHarvesting) || (telemetry.surfaceWetness ?? 0) > 0.2;
    if (shouldPulse) {
      this.flashPhase = (this.flashPhase + dt * 4.0) % 1.0;
      this.rainLightMaterial.emissiveIntensity = this.flashPhase < 0.5 ? 3.8 : 0.35;
    } else {
      this.flashPhase = 0;
      this.rainLightMaterial.emissiveIntensity = (telemetry.brake ?? 0) > 0.05 ? 1.4 : 0.35;
    }
  }
}
