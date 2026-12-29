import * as THREE from 'three';
import { VehicleRegistry } from '../../common/vehicle-registry';
import { RaycastVehicle } from '../physics/raycast-vehicle';
import { CockpitRig } from './cockpit/types';
import { RB22_CAMERA_OFFSETS } from '../../vehicles/redbull-rb22/rb22-profile';
import { P963_CAMERA_OFFSETS } from '../../vehicles/porsche-963/p963-profile';

export enum CameraViewMode {
  COCKPIT = 'cockpit',
  HALO = 'halo',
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
  private seatOffset = new THREE.Vector3(0, 0, 0);
  private seatFovOverride: number | null = null;
  private onModeChange?: (mode: CameraViewMode) => void;
  private tcamOffset = new THREE.Vector3(...RB22_CAMERA_OFFSETS.tcamEye);
  private haloOffset = new THREE.Vector3(0, 0.64, 0.22);
  private measuredRoofTopY: number | null = null;

  // Chase camera parameters
  private chaseOffset = new THREE.Vector3(0, 1.8, -5.5);
  private chaseGarageOffset = new THREE.Vector3(0, 1.5, -2.85);
  private chaseLookAhead = new THREE.Vector3(0, 0.8, 4.0);
  private inGarageClamp = false;
  private garageClampBlend = 0;

  // Biomechanical driver-head dynamics (damped inertia + apex look-in + tactile suspension heave)
  public readonly vorHorizonLockFactor = 0.88; // 88% horizon lock
  private currentCameraPos = new THREE.Vector3();
  private currentCameraLookAt = new THREE.Vector3();
  private headOffsetX = 0;
  private headOffsetY = 0;
  private headOffsetZ = 0;
  private headPitchRad = 0;
  private headRollRad = 0;
  private headYawRad = 0;
  private lastGearSeen = 0;
  private shiftJoltTimer = 0;
  private shiftJoltSign = 1;
  private suspHeavePhase = 0;
  private scratchHeadQuat = new THREE.Quaternion();
  private scratchHeadEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private scratchLocalOffset = new THREE.Vector3();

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
    if (vehicle?.profile?.id && VehicleRegistry.getVehicle(vehicle.profile.id).category === 'prototype') {
      this.tcamOffset.fromArray(P963_CAMERA_OFFSETS.tcamEye);
    }
    this.syncCameraNear();
  }

  private getTargetNearForMode(): number {
    if (this.mode === CameraViewMode.COCKPIT) return 0.09;
    if (this.mode === CameraViewMode.CHASE) return 0.30;
    return 0.15;
  }

  private syncCameraNear(): boolean {
    const targetNear = this.getTargetNearForMode();
    if (Math.abs(this.camera.near - targetNear) > 1e-4) {
      this.camera.near = targetNear;
      return true;
    }
    return false;
  }

  public getChaseDynamicFov(speedKmh: number): number {
    const t = Math.max(0, Math.min(1, Math.abs(speedKmh) / 280.0));
    return 60.0 + t * 12.0;
  }

  public setOnModeChange(cb: (mode: CameraViewMode) => void): void {
    this.onModeChange = cb;
  }

  public setSeatAdjustment(dx: number, dy: number, dz: number, fovOverride: number | null): void {
    this.seatOffset.set(
      THREE.MathUtils.clamp(dx, -0.25, 0.25),
      THREE.MathUtils.clamp(dy, -0.22, 0.22),
      THREE.MathUtils.clamp(dz, -0.25, 0.25)
    );
    this.seatFovOverride = fovOverride === null ? null : THREE.MathUtils.clamp(fovOverride, 50, 100);
    if (this.mode === CameraViewMode.COCKPIT) {
      this.camera.fov = this.seatFovOverride ?? (this.cockpit?.verticalFov ?? 82);
      this.camera.updateProjectionMatrix();
    }
  }

  public getSeatAdjustment(): { dx: number; dy: number; dz: number; fov: number } {
    return {
      dx: this.seatOffset.x,
      dy: this.seatOffset.y,
      dz: this.seatOffset.z,
      fov: this.seatFovOverride ?? (this.cockpit?.verticalFov ?? 82),
    };
  }

  setCockpit(cockpit: CockpitRig): void {
    this.cockpit = cockpit;
    this.driverEyeOffset.copy(cockpit.driverEyeOffset);
    if (this.mode === CameraViewMode.COCKPIT) {
      this.camera.fov = this.seatFovOverride ?? cockpit.verticalFov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Calibrates Halo, T-Cam, and Roof onboard camera mounts against the loaded GLB's real roof height
   * so no camera ever clips inside an airbox, canopy, or rollbar across all 33 vehicles.
   */
  public setVehicleCameraAnchors(roofTopY: number, eyeOffset?: THREE.Vector3): void {
    this.measuredRoofTopY = roofTopY;
    if (eyeOffset) {
      this.driverEyeOffset.copy(eyeOffset);
    }
    const isF1 = this.cockpit?.type === 'f1';
    const isPrototype = this.cockpit?.type === 'prototype';
    if (isF1) {
      // Authentic F1 Halo / Helmet cam looking cleanly over the Halo ring and front tyres
      this.haloOffset.set(0, Math.max(0.56, roofTopY - 0.14), this.driverEyeOffset.z - 0.08);
      // Broadcast T-Cam cleanly above the airbox/roll-hoop (zero airbox clipping)
      this.tcamOffset.set(0.04, roofTopY + 0.16, -0.18);
    } else if (isPrototype) {
      // Endurance roof pod cam cleanly above the canopy
      this.tcamOffset.set(0, roofTopY + 0.15, -0.10);
    } else {
      // GT3 / GT4 roof-line onboard cleanly above the roof panel
      this.tcamOffset.set(0, roofTopY + 0.14, 0.06);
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

  public setGarageCameraClamp(inGarage: boolean): void {
    this.inGarageClamp = inGarage;
  }

  reset(): void {
    this.headOffsetX = 0;
    this.headOffsetY = 0;
    this.headOffsetZ = 0;
    this.headPitchRad = 0;
    this.headRollRad = 0;
    this.headYawRad = 0;
    this.shiftJoltTimer = 0;
    this.garageClampBlend = this.inGarageClamp ? 1 : 0;
    this.currentCameraPos.set(0, 0, 0);
    this.currentCameraLookAt.set(0, 0, 0);
    this.recenterFreeLook();
  }

  cycleView(): void {
    const isF1 = this.cockpit?.type === 'f1';
    if (isF1) {
      this.mode =
        this.mode === CameraViewMode.COCKPIT
          ? CameraViewMode.HALO
          : this.mode === CameraViewMode.HALO
            ? CameraViewMode.TCAM
            : this.mode === CameraViewMode.TCAM
              ? CameraViewMode.CHASE
              : CameraViewMode.COCKPIT;
    } else {
      this.mode =
        this.mode === CameraViewMode.COCKPIT
          ? CameraViewMode.TCAM
          : this.mode === CameraViewMode.TCAM
            ? CameraViewMode.CHASE
            : CameraViewMode.COCKPIT;
    }

    this.camera.fov =
      this.mode === CameraViewMode.COCKPIT
        ? (this.seatFovOverride ?? (this.cockpit?.verticalFov ?? 84))
        : this.mode === CameraViewMode.HALO
          ? 80
          : this.mode === CameraViewMode.TCAM
            ? (this.cockpit?.type === 'prototype' ? 78 : 76)
            : 60;
    this.syncCameraNear();
    this.camera.updateProjectionMatrix();
    this.recenterFreeLook();
    this.onModeChange?.(this.mode);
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

    if (this.syncCameraNear()) {
      this.camera.updateProjectionMatrix();
    }

    if (this.mode === CameraViewMode.COCKPIT) {
      this.updateCockpitView(dt, this.scratchCarPos, this.scratchCarQuat, telemetry.longitudinalG, speedKmh);
    } else if (this.mode === CameraViewMode.HALO) {
      this.updateHaloView(dt, this.scratchCarPos, this.scratchCarQuat);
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
    dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    longG: number,
    speedKmh: number
  ): void {
    const cockpitFov = this.seatFovOverride ?? (this.cockpit?.verticalFov ?? 82);
    if (Math.abs(this.camera.fov - cockpitFov) > 0.05) {
      this.camera.fov = cockpitFov;
      this.camera.updateProjectionMatrix();
    }

    const clampedDt = Math.min(0.05, Math.max(0.001, dt));
    const telemetry = this.vehicle.getTelemetry();
    const latG = THREE.MathUtils.clamp(telemetry.lateralG ?? 0, -4.5, 4.5);
    const clampedLongG = THREE.MathUtils.clamp(longG, -5.0, 3.0);

    // Gear-shift transient head kick (75 ms impulse)
    if (telemetry.gear !== this.lastGearSeen) {
      if (telemetry.gear > 0 && this.lastGearSeen > 0) {
        this.shiftJoltTimer = 0.075;
        this.shiftJoltSign = telemetry.gear > this.lastGearSeen ? -1 : 1;
      }
      this.lastGearSeen = telemetry.gear;
    }
    let shiftKickZ = 0;
    let shiftKickPitch = 0;
    if (this.shiftJoltTimer > 0) {
      this.shiftJoltTimer = Math.max(0, this.shiftJoltTimer - clampedDt);
      const env = Math.sin((this.shiftJoltTimer / 0.075) * Math.PI);
      shiftKickZ = this.shiftJoltSign * 0.011 * env;
      shiftKickPitch = this.shiftJoltSign * THREE.MathUtils.degToRad(0.55) * env;
    }

    // Live suspension heave & kerb/asphalt micro-excitation
    let avgSuspVel = 0;
    let onKerb = false;
    let onOffTrack = false;
    const wheels = this.vehicle.wheels;
    if (wheels) {
      for (let i = 0; i < 4; i++) {
        const w = wheels[i];
        if (!w) continue;
        avgSuspVel += w.suspVel ?? 0;
        if (w.lastSurface === 'rumble_kerb') onKerb = true;
        else if (w.lastSurface === 'grass' || w.lastSurface === 'gravel') onOffTrack = true;
      }
    }
    avgSuspVel *= 0.25;
    const speedNorm = THREE.MathUtils.clamp(Math.abs(speedKmh) / 240, 0, 1);
    this.suspHeavePhase += clampedDt * (onKerb ? 38 : onOffTrack ? 26 : 16 + speedNorm * 18);
    const vibAmp =
      (onKerb ? 0.0055 : onOffTrack ? 0.0075 : 0.0012 * speedNorm) *
      THREE.MathUtils.clamp(Math.abs(speedKmh) / 35, 0, 1);
    const vibY = Math.sin(this.suspHeavePhase) * vibAmp + THREE.MathUtils.clamp(-avgSuspVel * 0.022, -0.018, 0.018);

    // Damped head inertia targets (positive Z = forward, positive X = left in cockpit convention)
    const targetZ = THREE.MathUtils.clamp(-clampedLongG * 0.0055, -0.018, 0.022) + shiftKickZ;
    const targetX = THREE.MathUtils.clamp(latG * 0.0042, -0.016, 0.016);
    const targetY = vibY;
    const targetPitch = THREE.MathUtils.clamp(clampedLongG * THREE.MathUtils.degToRad(0.24), -THREE.MathUtils.degToRad(0.95), THREE.MathUtils.degToRad(0.65)) + shiftKickPitch;
    const targetRoll = THREE.MathUtils.clamp(latG * THREE.MathUtils.degToRad(0.32), -THREE.MathUtils.degToRad(1.1), THREE.MathUtils.degToRad(1.1));
    const steerDeg = this.vehicle.assists?.getSteerAngleDeg?.() ?? 0;
    const targetYaw = THREE.MathUtils.clamp(steerDeg * 0.075, -2.0, 2.0) * (Math.PI / 180) * THREE.MathUtils.clamp(Math.abs(speedKmh) / 50, 0, 1);

    const kPos = 1 - Math.exp(-15 * clampedDt);
    const kRot = 1 - Math.exp(-12 * clampedDt);
    this.headOffsetX = THREE.MathUtils.lerp(this.headOffsetX, targetX, kPos);
    this.headOffsetY = THREE.MathUtils.lerp(this.headOffsetY, targetY, kPos);
    this.headOffsetZ = THREE.MathUtils.lerp(this.headOffsetZ, targetZ, kPos);
    this.headPitchRad = THREE.MathUtils.lerp(this.headPitchRad, targetPitch, kRot);
    this.headRollRad = THREE.MathUtils.lerp(this.headRollRad, targetRoll, kRot);
    this.headYawRad = THREE.MathUtils.lerp(this.headYawRad, targetYaw, kRot);

    this.scratchLocalOffset.set(this.headOffsetX, this.headOffsetY, this.headOffsetZ);
    this.scratchEyeWorld
      .copy(this.driverEyeOffset)
      .add(this.seatOffset)
      .add(this.scratchLocalOffset)
      .applyQuaternion(carQuat)
      .add(carPos);
    this.scratchCarUp.set(0, 1, 0).applyQuaternion(carQuat);

    if (this.isRearViewActive) {
      this.scratchRearMount.set(0, 1.15, -2.35).applyQuaternion(carQuat).add(carPos);
      this.camera.position.copy(this.scratchRearMount);
      this.camera.up.copy(this.scratchCarUp);

      this.scratchRearLook.set(0, -0.05, -50).applyQuaternion(carQuat).add(this.scratchRearMount);
      this.camera.lookAt(this.scratchRearLook);
    } else {
      this.currentCameraPos.copy(this.scratchEyeWorld);
      this.camera.position.copy(this.currentCameraPos);
      this.camera.up.copy(this.scratchCarUp);

      this.scratchFwd.set(0, 0, 1).applyQuaternion(carQuat);
      this.currentCameraLookAt
        .copy(this.scratchEyeWorld)
        .addScaledVector(this.scratchFwd, 40.0)
        .addScaledVector(this.scratchCarUp, -1.35);

      this.camera.lookAt(this.currentCameraLookAt);
      this.scratchHeadEuler.set(this.headPitchRad, -this.headYawRad, this.headRollRad, 'YXZ');
      this.scratchHeadQuat.setFromEuler(this.scratchHeadEuler);
      this.camera.quaternion.multiply(this.scratchHeadQuat);
    }
  }

  private updateHaloView(
    _dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion
  ): void {
    const haloFov = 80;
    if (Math.abs(this.camera.fov - haloFov) > 0.05) {
      this.camera.fov = haloFov;
      this.camera.updateProjectionMatrix();
    }

    this.scratchEyeWorld.copy(this.haloOffset).applyQuaternion(carQuat).add(carPos);
    this.scratchCarUp.set(0, 1, 0).applyQuaternion(carQuat);

    if (this.isRearViewActive) {
      this.scratchRearMount.set(0, this.haloOffset.y + 0.35, -0.35).applyQuaternion(carQuat).add(carPos);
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
        .addScaledVector(this.scratchCarUp, -1.9);
      this.camera.lookAt(this.currentCameraLookAt);
    }
  }

  private updateTcamView(
    _dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion
  ): void {
    const isProto = this.cockpit?.type === 'prototype';
    const isF1 = this.cockpit?.type === 'f1';
    const tcamFov = isProto ? 78 : 76;
    if (Math.abs(this.camera.fov - tcamFov) > 0.05) {
      this.camera.fov = tcamFov;
      this.camera.updateProjectionMatrix();
    }

    this.scratchEyeWorld.copy(this.tcamOffset).applyQuaternion(carQuat).add(carPos);
    this.scratchCarUp.set(0, 1, 0).applyQuaternion(carQuat);

    if (this.isRearViewActive) {
      const mountY = this.measuredRoofTopY !== null ? this.measuredRoofTopY + 0.25 : 1.05;
      this.scratchRearMount.set(0, mountY, -0.35).applyQuaternion(carQuat).add(carPos);
      this.camera.position.copy(this.scratchRearMount);
      this.camera.up.copy(this.scratchCarUp);
      this.scratchRearLook.set(0, -0.1, -50).applyQuaternion(carQuat).add(this.scratchRearMount);
      this.camera.lookAt(this.scratchRearLook);
    } else {
      this.currentCameraPos.copy(this.scratchEyeWorld);
      this.camera.position.copy(this.currentCameraPos);
      this.camera.up.copy(this.scratchCarUp);
      this.scratchFwd.set(0, 0, 1).applyQuaternion(carQuat);
      const pitchOffset = isF1 ? -2.6 : isProto ? -2.4 : -2.2;
      this.currentCameraLookAt
        .copy(this.scratchEyeWorld)
        .addScaledVector(this.scratchFwd, 40.0)
        .addScaledVector(this.scratchCarUp, pitchOffset);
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

    const targetFov = isRear ? 60.0 : this.getChaseDynamicFov(speedKmh);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    const clampTarget = this.inGarageClamp ? 1 : 0;
    if (this.currentCameraPos.lengthSq() === 0) {
      this.garageClampBlend = clampTarget;
    } else {
      const alpha = Math.min(1, Math.max(0, dt) * 6);
      this.garageClampBlend += (clampTarget - this.garageClampBlend) * alpha;
    }

    if (isRear) {
      this.scratchChaseOffset.set(0, 1.8, 5.5);
      this.scratchChaseLook.set(0, 0.8, -4.0);
    } else {
      this.scratchChaseOffset.copy(this.chaseOffset).lerp(this.chaseGarageOffset, this.garageClampBlend);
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
