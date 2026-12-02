import * as THREE from 'three';
import { VehicleRegistry } from '../../common/vehicle-registry';
import {
  buildVehicleWireframeGroup,
  cloneVehicleModel,
  getCachedVehicleTemplate,
  loadVehicleTemplate,
} from './vehicle-model-cache';

const PORSCHE_ID = 'porsche_911_rsr_19_992';

export function loadPorscheTemplate(): Promise<THREE.Group> {
  return loadVehicleTemplate(PORSCHE_ID);
}

export function getCachedPorscheTemplate(): THREE.Group | null {
  return getCachedVehicleTemplate(PORSCHE_ID);
}

export function clonePorscheModel(sourceTemplate?: THREE.Group | null): THREE.Group | null {
  return cloneVehicleModel(PORSCHE_ID, sourceTemplate);
}

export function buildPorscheWireframeGroup(
  template: THREE.Group,
  lineMaterial: THREE.LineBasicMaterial,
  fillMaterial: THREE.Material,
  edgeThresholdAngleDeg = 28
): { wireframeGroup: THREE.Group; fillGroup: THREE.Group } {
  return buildVehicleWireframeGroup(template, VehicleRegistry.getVehicle(PORSCHE_ID), lineMaterial, fillMaterial, edgeThresholdAngleDeg);
}
