import * as THREE from 'three';
import { RaycastVehicle } from '../physics/raycast-vehicle';
import { CockpitRig } from './cockpit/types';

export enum CameraViewMode {
  COCKPIT = 'cockpit',
  CHASE = 'chase',
}

export class DynamicCameraController {
  public camera: THREE.PerspectiveCamera;
  public mode: CameraViewMode = CameraViewMode.COCKPIT;
  private isRearViewActive = false;

  private vehicle: RaycastVehicle;
  private cockpit: CockpitRig | null = null;

  // Driver eye offset in chassis coordinate space (left-hand drive Porsche cockpit: +X is Left)
  private driverEyeOffset = new THREE.Vector3(0.35, 0.72, -0.28);

  // Chase camera parameters
  private chaseOffset = new THREE.Vector3(0, 1.8, -5.5);
  private chaseLookAhead = new THREE.Vector3(0, 0.8, 4.0);

  // Phase 5 Step 5.10: Biomechanical Vestibulo-Ocular Reflex (VOR) Horizon Lock
  public readonly vorHorizonLockFactor = 0.88; // 88% horizon lock
  private currentCameraPos = new THREE.Vector3();
  private currentCameraLookAt = new THREE.Vector3();
  private smoothedSlipYaw = 0;

  // Reusable scratch vectors (zero heap allocations per frame)
  private scratchFwd = new THREE.Vector3();
  private scratchRight = new THREE.Vector3();
  private scratchSlipQuat = new THREE.Quaternion();
  private scratchUpAxis = new THREE.Vector3(0, 1, 0);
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
    this.isRearViewActive = active;
  }

  reset(): void {
    this.currentCameraPos.set(0, 0, 0);
    this.currentCameraLookAt.set(0, 0, 0);
    this.smoothedSlipYaw = 0;
  }

  cycleView(): void {
    this.mode =
      this.mode === CameraViewMode.COCKPIT
        ? CameraViewMode.CHASE
        : CameraViewMode.COCKPIT;

    this.camera.fov =
      this.mode === CameraViewMode.COCKPIT ? (this.cockpit?.verticalFov ?? 82) : 60;
    this.camera.updateProjectionMatrix();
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
    } else {
      this.updateChaseView(dt, this.scratchCarPos, this.scratchCarQuat, speedKmh);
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

  private updateChaseView(
    dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    speedKmh: number
  ): void {
    const isRear = this.isRearViewActive;
    const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);

    // Speed-coupled chase vertical FoV widening (60 deg @ 0 km/h -> 72 deg @ 280 km/h)
    const targetFov = isRear ? 60.0 : this.getChaseDynamicFov(speedKmh);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    // Spring-damped lateral slip swing so oversteer slides read clearly in chase view
    const linvel = this.vehicle.chassisBody.linvel();
    this.scratchFwd.set(0, 0, 1).applyQuaternion(carQuat);
    this.scratchRight.set(1, 0, 0).applyQuaternion(carQuat);
    const fwdSpeed = linvel.x * this.scratchFwd.x + linvel.z * this.scratchFwd.z;
    const latSpeed = linvel.x * this.scratchRight.x + linvel.z * this.scratchRight.z;
    const rawSlipAngle =
      !isRear && fwdSpeed > 4.0
        ? THREE.MathUtils.clamp(-Math.atan2(latSpeed, fwdSpeed) * 0.48, -0.34, 0.34)
        : 0.0;
    this.smoothedSlipYaw = THREE.MathUtils.lerp(
      this.smoothedSlipYaw,
      rawSlipAngle,
      1 - Math.exp(-7.5 * clampedDt)
    );

    if (isRear) {
      this.scratchChaseOffset.set(0, 1.8, 5.5);
      this.scratchChaseLook.set(0, 0.8, -4.0);
    } else {
      this.scratchChaseOffset.copy(this.chaseOffset);
      this.scratchChaseLook.copy(this.chaseLookAhead);
    }

    this.scratchSlipQuat.setFromAxisAngle(this.scratchUpAxis, this.smoothedSlipYaw);
    this.scratchChaseOffset.applyQuaternion(this.scratchSlipQuat).applyQuaternion(carQuat);
    this.scratchTargetPos.copy(carPos).add(this.scratchChaseOffset);

    this.scratchChaseLook.applyQuaternion(carQuat);
    this.scratchTargetLook.copy(carPos).add(this.scratchChaseLook);

    if (this.currentCameraPos.lengthSq() === 0) {
      this.currentCameraPos.copy(this.scratchTargetPos);
      this.currentCameraLookAt.copy(this.scratchTargetLook);
    } else {
      // Smooth spring-damped chase camera follow
      this.currentCameraPos.lerp(this.scratchTargetPos, 1 - Math.exp(-13.5 * clampedDt));
      this.currentCameraLookAt.lerp(this.scratchTargetLook, 1 - Math.exp(-16.5 * clampedDt));
    }

    // Keep Chase horizon locked to world-up (0, 1, 0) for tear-free horizontal pans on turns
    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(this.currentCameraPos);
    this.camera.lookAt(this.currentCameraLookAt);
  }
}
