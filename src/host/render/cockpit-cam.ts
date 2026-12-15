import * as THREE from 'three';
import { VehicleRegistry } from '../../common/vehicle-registry';
import { RaycastVehicle } from '../physics/raycast-vehicle';
import { CockpitRig } from './cockpit/types';
import { RB22_CAMERA_OFFSETS } from '../../vehicles/redbull-rb22/rb22-profile';

export enum CameraViewMode {
  COCKPIT = 'cockpit',
  TCAM = 'tcam',
  CHASE = 'chase',
}

export class DynamicCameraController {
  public camera: THREE.PerspectiveCamera;
  public mode: CameraViewMode = CameraViewMode.COCKPIT;
  private isRearViewActive = false;
  private freeLookYaw = 0;
  private freeLookPitch = 0;
  private freeLookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private freeLookQuat = new THREE.Quaternion();
  private static readonly freeLookSensitivity = 0.0032;
  private static readonly freeLookPitchLimit = THREE.MathUtils.degToRad(75);

  private vehicle: RaycastVehicle;
  private cockpit: CockpitRig | null = null;

  // Driver eye offset in chassis coordinate space (left-hand drive Porsche cockpit: +X is Left)
  private driverEyeOffset = new THREE.Vector3(0.35, 0.72, -0.28);
  private tcamOffset = new THREE.Vector3(...RB22_CAMERA_OFFSETS.tcamEye);

  // Chase camera parameters
  private chaseOffset = new THREE.Vector3(0, 1.8, -5.5);
  private chaseLookAhead = new THREE.Vector3(0, 0.8, 4.0);

  // Phase 5 Step 5.10: Biomechanical Vestibulo-Ocular Reflex (VOR) Horizon Lock
  public readonly vorHorizonLockFactor = 0.88; // 88% horizon lock
  private currentCameraPos = new THREE.Vector3();
  private currentCameraLookAt = new THREE.Vector3();

  // Reusable scratch vectors (zero heap allocations per frame)
  private scratchFwd = new THREE.Vector3();
  private scratchCarPos = new THREE.Vector3();
  private scratchCarQuat = new THREE.Quaternion();
  private scratchEyeWorld = new THREE.Vector3();
  private scratchCarUp = new THREE.Vector3();
  private scratchRearMount = new THREE.Vector3();
  private scratchRearLook = new THREE.Vector3();
  private scratchChaseOffset = new THREE.Vector3();
  private scratchChaseLook = new THREE.Vector3();
  private scratchTargetPos = new THREE.Vector3();
  private scratchTargetLook = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera, vehicle: RaycastVehicle, cockpit?: CockpitRig) {
    this.camera = camera;
    this.vehicle = vehicle;
    if (cockpit) {
      this.setCockpit(cockpit);
    } else if (vehicle?.profile?.id) {
      this.driverEyeOffset.fromArray(VehicleRegistry.getVehicle(vehicle.profile.id).cockpitEyeOffset);
    }
  }

  public getChaseDynamicFov(speedKmh: number): number {
    const t = Math.max(0, Math.min(1, Math.abs(speedKmh) / 280.0));
    return 60.0 + t * 12.0;
  }

  setCockpit(cockpit: CockpitRig): void {
    this.cockpit = cockpit;
    this.driverEyeOffset.copy(cockpit.driverEyeOffset);
    if (this.mode === CameraViewMode.COCKPIT) {
      this.camera.fov = cockpit.verticalFov;
      this.camera.updateProjectionMatrix();
    }
  }

  setRearView(active: boolean): void {
    if (active !== this.isRearViewActive) {
      this.recenterFreeLook();
    }
    this.isRearViewActive = active;
  }

  public rotateFreeLook(deltaX: number, deltaY: number): void {
    this.freeLookYaw -= deltaX * DynamicCameraController.freeLookSensitivity;
    this.freeLookPitch = THREE.MathUtils.clamp(
      this.freeLookPitch - deltaY * DynamicCameraController.freeLookSensitivity,
      -DynamicCameraController.freeLookPitchLimit,
      DynamicCameraController.freeLookPitchLimit
    );
  }

  public recenterFreeLook(): void {
    this.freeLookYaw = 0;
    this.freeLookPitch = 0;
  }

  reset(): void {
    this.currentCameraPos.set(0, 0, 0);
    this.currentCameraLookAt.set(0, 0, 0);
    this.recenterFreeLook();
  }

  cycleView(): void {
    const isF1 = this.cockpit?.type === 'f1';
    if (isF1) {
      this.mode =
        this.mode === CameraViewMode.COCKPIT
          ? CameraViewMode.TCAM
          : this.mode === CameraViewMode.TCAM
            ? CameraViewMode.CHASE
            : CameraViewMode.COCKPIT;
    } else {
      this.mode =
        this.mode === CameraViewMode.COCKPIT
          ? CameraViewMode.CHASE
          : CameraViewMode.COCKPIT;
    }

    this.camera.fov =
      this.mode === CameraViewMode.COCKPIT
        ? (this.cockpit?.verticalFov ?? 82)
        : this.mode === CameraViewMode.TCAM
          ? 74
          : 60;
    this.camera.updateProjectionMatrix();
    this.recenterFreeLook();
  }

  update(
    dt: number,
    overridePos?: THREE.Vector3,
    overrideQuat?: THREE.Quaternion
  ): void {
    if (overridePos && overrideQuat) {
      this.scratchCarPos.copy(overridePos);
      this.scratchCarQuat.copy(overrideQuat);
    } else {
      const chassisPos = this.vehicle.chassisBody.translation();
      const chassisRot = this.vehicle.chassisBody.rotation();
      this.scratchCarPos.set(chassisPos.x, chassisPos.y, chassisPos.z);
      this.scratchCarQuat.set(chassisRot.x, chassisRot.y, chassisRot.z, chassisRot.w);
    }

    const telemetry = this.vehicle.getTelemetry();
    const speedKmh = Math.abs(telemetry.speedKmh);

    if (this.mode === CameraViewMode.COCKPIT) {
      this.updateCockpitView(dt, this.scratchCarPos, this.scratchCarQuat, telemetry.longitudinalG, speedKmh);
    } else if (this.mode === CameraViewMode.TCAM) {
      this.updateTcamView(dt, this.scratchCarPos, this.scratchCarQuat);
    } else {
      this.updateChaseView(dt, this.scratchCarPos, this.scratchCarQuat, speedKmh);
    }

    if (this.freeLookYaw !== 0 || this.freeLookPitch !== 0) {
      this.freeLookEuler.set(this.freeLookPitch, this.freeLookYaw, 0, 'YXZ');
      this.freeLookQuat.setFromEuler(this.freeLookEuler);
      this.camera.quaternion.multiply(this.freeLookQuat);
    }
  }

  private updateCockpitView(
    _dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    _longG: number,
    _speedKmh: number
  ): void {
    const cockpitFov = this.cockpit?.verticalFov ?? 82;
    if (Math.abs(this.camera.fov - cockpitFov) > 0.05) {
      this.camera.fov = cockpitFov;
      this.camera.updateProjectionMatrix();
    }

    this.scratchEyeWorld.copy(this.driverEyeOffset).applyQuaternion(carQuat).add(carPos);
    this.scratchCarUp.set(0, 1, 0).applyQuaternion(carQuat);

    if (this.isRearViewActive) {
      this.scratchRearMount.set(0, 1.15, -2.35).applyQuaternion(carQuat).add(carPos);
      this.camera.position.copy(this.scratchRearMount);
      this.camera.up.copy(this.scratchCarUp);

      this.scratchRearLook.set(0, -0.05, -50).applyQuaternion(carQuat).add(this.scratchRearMount);
      this.camera.lookAt(this.scratchRearLook);
    } else {
      // Direct rigid chassis lock: zero lag, zero lerp, zero relative displacement.
      this.currentCameraPos.copy(this.scratchEyeWorld);
      this.camera.position.copy(this.currentCameraPos);
      this.camera.up.copy(this.scratchCarUp);

      this.scratchFwd.set(0, 0, 1).applyQuaternion(carQuat);
      this.currentCameraLookAt
        .copy(this.scratchEyeWorld)
        .addScaledVector(this.scratchFwd, 40.0)
        .addScaledVector(this.scratchCarUp, -1.5);

      this.camera.lookAt(this.currentCameraLookAt);
    }
  }

  private updateTcamView(
    _dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion
  ): void {
    const tcamFov = 74;
    if (Math.abs(this.camera.fov - tcamFov) > 0.05) {
      this.camera.fov = tcamFov;
      this.camera.updateProjectionMatrix();
    }

    this.scratchEyeWorld.copy(this.tcamOffset).applyQuaternion(carQuat).add(carPos);
    this.scratchCarUp.set(0, 1, 0).applyQuaternion(carQuat);

    if (this.isRearViewActive) {
      this.scratchRearMount.set(0, 1.0, -0.35).applyQuaternion(carQuat).add(carPos);
      this.camera.position.copy(this.scratchRearMount);
      this.camera.up.copy(this.scratchCarUp);
      this.scratchRearLook.set(0, -0.1, -50).applyQuaternion(carQuat).add(this.scratchRearMount);
      this.camera.lookAt(this.scratchRearLook);
    } else {
      this.currentCameraPos.copy(this.scratchEyeWorld);
      this.camera.position.copy(this.currentCameraPos);
      this.camera.up.copy(this.scratchCarUp);
      this.scratchFwd.set(0, 0, 1).applyQuaternion(carQuat);
      this.currentCameraLookAt
        .copy(this.scratchEyeWorld)
        .addScaledVector(this.scratchFwd, 40.0)
        .addScaledVector(this.scratchCarUp, RB22_CAMERA_OFFSETS.tcamLookPitchOffset);
      this.camera.lookAt(this.currentCameraLookAt);
    }
  }

  private updateChaseView(
    _dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    speedKmh: number
  ): void {
    const isRear = this.isRearViewActive;

    const targetFov = isRear ? 60.0 : this.getChaseDynamicFov(speedKmh);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    if (isRear) {
      this.scratchChaseOffset.set(0, 1.8, 5.5);
      this.scratchChaseLook.set(0, 0.8, -4.0);
    } else {
      this.scratchChaseOffset.copy(this.chaseOffset);
      this.scratchChaseLook.copy(this.chaseLookAhead);
    }

    this.scratchChaseOffset.applyQuaternion(carQuat);
    this.scratchTargetPos.copy(carPos).add(this.scratchChaseOffset);
    this.scratchChaseLook.applyQuaternion(carQuat);
    this.scratchTargetLook.copy(carPos).add(this.scratchChaseLook);

    this.currentCameraPos.copy(this.scratchTargetPos);
    this.currentCameraLookAt.copy(this.scratchTargetLook);
    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(this.currentCameraPos);
    this.camera.lookAt(this.currentCameraLookAt);
  }
}
