import * as THREE from 'three';
import type { CockpitRig, CockpitType } from '../../host/render/cockpit/types';
import type { VehicleTelemetry } from '../../common/types';
import { RB22_CAMERA_OFFSETS } from './rb22-profile';
import { FormulaOneSteeringWheel } from '../../host/render/cockpit/f1-steering-wheel';

/**
 * Dedicated 2026 Formula 1 Cockpit Rig using the sculpted FormulaOneSteeringWheel
 * inside the real GLB monocoque/Halo tub.
 */
export class Rb22Cockpit implements CockpitRig {
  readonly type: CockpitType = 'f1';
  readonly group = new THREE.Group();
  readonly steeringWheelGroup = new THREE.Group();

  readonly driverEyeOffset = new THREE.Vector3(...RB22_CAMERA_OFFSETS.cockpitEye);
  readonly verticalFov = 85;

  private readonly wheel: FormulaOneSteeringWheel;

  constructor(private readonly accentHex = '#dc2626') {
    const [wx, wy, wz] = RB22_CAMERA_OFFSETS.steeringWheelPos;
    this.steeringWheelGroup.position.set(wx, wy, wz);
    this.steeringWheelGroup.rotation.x = 0.24;

    this.wheel = new FormulaOneSteeringWheel(this.accentHex);
    this.steeringWheelGroup.add(this.wheel.group);
    this.group.add(this.steeringWheelGroup);
  }

  getRearViewScreenMesh(): THREE.Mesh | null {
    return null;
  }

  public getLitShiftLedCount(): number {
    return this.wheel.getLitShiftLedCount();
  }

  update(telemetry: VehicleTelemetry, steerAngleDeg: number, dt: number): void {
    this.wheel.update(telemetry, steerAngleDeg, dt);
  }

  dispose(): void {
    this.wheel.dispose();
  }
}
