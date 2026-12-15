import * as THREE from 'three';
import type { VehicleTelemetry } from '../../common/types';

interface FlapRef {
  obj: THREE.Object3D;
  restRotX: number;
}

/**
 * Animates RB22 Active Aero front/rear wing flaps and the 4 Hz FIA rear ERS-harvest / rain LED.
 */
export class Rb22VisualController {
  private frontFlaps: FlapRef[] = [];
  private rearFlaps: FlapRef[] = [];
  private taillightMaterial: THREE.MeshStandardMaterial | null = null;
  private flashPhase = 0;

  public attachModel(model: THREE.Object3D, taillightMaterial?: THREE.MeshStandardMaterial): void {
    this.frontFlaps = [];
    this.rearFlaps = [];
    this.taillightMaterial = taillightMaterial ?? null;

    model.traverse((obj) => {
      const name = obj.name.toLowerCase();
      if (name === 'wing_flap_front' || name.includes('front_flap') || name.includes('fw_flap')) {
        this.frontFlaps.push({ obj, restRotX: obj.rotation.x });
      } else if (
        name === 'wing_flap_rear' ||
        name.includes('rear_flap') ||
        name.includes('rw_flap') ||
        name.includes('drs_flap')
      ) {
        this.rearFlaps.push({ obj, restRotX: obj.rotation.x });
      }
    });
  }

  public update(telemetry: VehicleTelemetry, dt: number): void {
    const flapOpen = THREE.MathUtils.clamp(telemetry.activeAeroFlapOpen ?? 0, 0, 1);

    // Flatten front & rear upper wing elements when Straightline Mode (X-Mode) opens
    for (const flap of this.frontFlaps) {
      flap.obj.rotation.x = flap.restRotX + flapOpen * 0.24;
    }
    for (const flap of this.rearFlaps) {
      flap.obj.rotation.x = flap.restRotX + flapOpen * 0.42;
    }

    // 4 Hz FIA rear rain / ERS harvesting LED pulse
    if (this.taillightMaterial) {
      if (telemetry.ersHarvesting) {
        this.flashPhase = (this.flashPhase + dt * 4.0) % 1.0;
        const pulseOn = this.flashPhase < 0.5;
        this.taillightMaterial.emissiveIntensity = pulseOn ? 3.6 : 0.45;
      } else {
        this.flashPhase = 0;
      }
    }
  }
}
