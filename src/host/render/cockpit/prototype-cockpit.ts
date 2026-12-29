import * as THREE from 'three';
import { CockpitRig, CockpitType } from './types';
import { VehicleTelemetry } from '../../../common/types';
import { LmdhEnduranceSteeringWheel } from './lmdh-steering-wheel';

export class PrototypeCockpit implements CockpitRig {
  readonly type: CockpitType = 'prototype';
  readonly group = new THREE.Group();
  readonly steeringWheelGroup = new THREE.Group();

  readonly driverEyeOffset = new THREE.Vector3(0, 0.72, -0.28);
  readonly verticalFov = 86;

  private readonly wheel: LmdhEnduranceSteeringWheel;

  constructor(private readonly accentHex = '#06b6d4', title = 'LMP SPEC') {
    this.steeringWheelGroup.position.set(0, 0.56, 0.06);
    this.steeringWheelGroup.rotation.x = 0.30;

    this.wheel = new LmdhEnduranceSteeringWheel({
      accentHex: this.accentHex,
      title,
      shiftStartRpm: 6400,
      shiftEndRpm: 8500,
      redlineRpm: 8800,
      idleRpm: 2400,
      showHybrid: false,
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
