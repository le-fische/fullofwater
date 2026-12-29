import * as THREE from 'three';
import type { CockpitRig, CockpitType } from '../../host/render/cockpit/types';
import type { VehicleTelemetry } from '../../common/types';
import { P963_CAMERA_OFFSETS } from './p963-profile';
import { LmdhEnduranceSteeringWheel } from '../../host/render/cockpit/lmdh-steering-wheel';

/**
 * Bespoke Hypercar / LMDh / GTP closed-cockpit rig with sculpted Cosworth/Bosch
 * endurance steering wheel inside the real GLB canopy.
 */
export class P963Cockpit implements CockpitRig {
  readonly type: CockpitType = 'prototype';
  readonly group = new THREE.Group();
  readonly steeringWheelGroup = new THREE.Group();

  readonly driverEyeOffset = new THREE.Vector3(...P963_CAMERA_OFFSETS.cockpitEye);
  readonly verticalFov = 86;

  private readonly wheel: LmdhEnduranceSteeringWheel;

  constructor(private readonly accentHex = '#dc2626', title = 'LMDh HYBRID') {
    const [wx, wy, wz] = P963_CAMERA_OFFSETS.steeringWheelPos;
    this.steeringWheelGroup.position.set(wx, wy, wz);
    this.steeringWheelGroup.rotation.x = 0.24;

    this.wheel = new LmdhEnduranceSteeringWheel({
      accentHex: this.accentHex,
      title,
      shiftStartRpm: 6500,
      shiftEndRpm: 8450,
      redlineRpm: 8600,
      idleRpm: 2200,
      showHybrid: true,
    });
    this.steeringWheelGroup.add(this.wheel.group);
    this.group.add(this.steeringWheelGroup);
  }

  getRearViewScreenMesh(): THREE.Mesh | null {
    return null;
  }

  update(telemetry: VehicleTelemetry, steerAngleDeg: number, dt: number): void {
    this.wheel.update(telemetry, steerAngleDeg, dt);
  }

  dispose(): void {
    this.wheel.dispose();
  }
}
