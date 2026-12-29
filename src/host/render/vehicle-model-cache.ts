import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { VehicleCatalogEntry, VehicleRegistry } from '../../common/vehicle-registry';
import { VehicleModelAdapter, vehiclePreservesOriginalTextures } from './livery-system';
import { StandardWrapMapper } from './standard-wrap-mapper';
import { backupOriginalModelState } from '../../vehicles/redbull-rb22/rb22-livery';

const templates = new Map<string, THREE.Group>();
const loading = new Map<string, Promise<THREE.Group>>();

export async function loadVehicleTemplate(vehicleId: string): Promise<THREE.Group> {
  const cached = templates.get(vehicleId);
  if (cached) return cached;
  const pending = loading.get(vehicleId);
  if (pending) return pending;
  if (typeof window === 'undefined') {
    throw new Error('GLTF model loading is unavailable in headless Node runtime.');
  }

  const entry = VehicleRegistry.getVehicle(vehicleId);
  const promise = new Promise<THREE.Group>((resolve, reject) => {
    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath('/draco/');
    loader.setDRACOLoader(draco);
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(entry.modelPath, (gltf) => {
      const template = gltf.scene;
      template.position.set(0, 0, 0);
      template.rotation.set(0, 0, 0);
      template.scale.set(1, 1, 1);
      // Maximize anisotropic filtering across all livery/decal/normal maps for razor-sharp oblique views
      template.traverse((child) => {
        if (!(child instanceof THREE.Mesh) || !child.material) return;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          const std = mat as THREE.MeshStandardMaterial;
          for (const tex of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.emissiveMap, std.aoMap]) {
            if (tex) {
              tex.anisotropy = 16;
              tex.minFilter = THREE.LinearMipmapLinearFilter;
              tex.magFilter = THREE.LinearFilter;
              tex.needsUpdate = true;
            }
          }
        }
      });
      VehicleModelAdapter.sanitizeModel(template);
      backupOriginalModelState(template);
      if (!vehiclePreservesOriginalTextures(vehicleId, entry.class)) {
        StandardWrapMapper.applyToModel(template, entry.wrapBounds);
      }
      template.updateMatrixWorld(true);
      templates.set(vehicleId, template);
      loading.delete(vehicleId);
      resolve(template);
    }, undefined, (error) => {
      loading.delete(vehicleId);
      reject(error);
    });
  });
  loading.set(vehicleId, promise);
  return promise;
}

export function getCachedVehicleTemplate(vehicleId: string): THREE.Group | null {
  return templates.get(vehicleId) ?? null;
}

export function cloneVehicleModel(vehicleId: string, sourceTemplate?: THREE.Group | null): THREE.Group | null {
  const template = sourceTemplate ?? templates.get(vehicleId);
  if (!template) return null;
  const clone = template.clone(true);
  // Deduplicate cloned materials per instance so draw-call merging works across shared GLB materials
  const matClones = new Map<THREE.Material, THREE.Material>();
  const getClonedMat = (mat: THREE.Material): THREE.Material => {
    let cloned = matClones.get(mat);
    if (!cloned) {
      cloned = mat.clone();
      matClones.set(mat, cloned);
    }
    return cloned;
  };
  clone.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material) {
      child.material = Array.isArray(child.material)
        ? child.material.map(getClonedMat)
        : getClonedMat(child.material);
      child.userData.sharedVehicleGeometry = true;
      if (vehicleId === 'porsche_911_rsr_19_992') child.userData.sharedPorscheGeometry = true;
    }
  });
  backupOriginalModelState(clone);
  return clone;
}

const WIREFRAME_SKIP_KEYWORDS = [
  'interior', 'cockpit', 'seat', 'harness', 'steering', 'mirror',
  'screen', 'paddle', 'glass', 'window', 'caliper', 'disc', 'hub',
];

export function buildVehicleWireframeGroup(
  template: THREE.Group,
  entry: VehicleCatalogEntry,
  lineMaterial: THREE.LineBasicMaterial,
  fillMaterial: THREE.Material,
  edgeThresholdAngleDeg = 28
): { wireframeGroup: THREE.Group; fillGroup: THREE.Group } {
  const wireframeGroup = new THREE.Group();
  wireframeGroup.name = `${entry.id}_wireframe`;
  const fillGroup = new THREE.Group();
  fillGroup.name = `${entry.id}_fill`;
  wireframeGroup.position.fromArray(entry.modelOffset);
  fillGroup.position.fromArray(entry.modelOffset);

  template.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(template.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();
  template.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.geometry) return;
    const positions = child.geometry.getAttribute('position');
    if (!positions || positions.count < 6) return;
    const lowerName = child.name.toLowerCase();
    if (WIREFRAME_SKIP_KEYWORDS.some((keyword) => lowerName.includes(keyword))) return;
    relMatrix.multiplyMatrices(invRoot, child.matrixWorld);

    const edges = new THREE.EdgesGeometry(child.geometry, edgeThresholdAngleDeg);
    if (edges.getAttribute('position')?.count > 0) {
      const lines = new THREE.LineSegments(edges, lineMaterial);
      lines.name = `${child.name || 'part'}_wire`;
      lines.applyMatrix4(relMatrix);
      wireframeGroup.add(lines);
    } else {
      edges.dispose();
    }

    const fill = new THREE.Mesh(child.geometry, fillMaterial);
    fill.name = `${child.name || 'part'}_fill`;
    fill.applyMatrix4(relMatrix);
    fillGroup.add(fill);
  });
  return { wireframeGroup, fillGroup };
}
