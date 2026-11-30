import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { VehicleModelAdapter } from './livery-system';
import { StandardWrapMapper } from './standard-wrap-mapper';

const PORSCHE_MODEL_URL = '/assets/cars/porsche_992_rsr/model.glb';

let cachedTemplate: THREE.Group | null = null;
let loadPromise: Promise<THREE.Group> | null = null;

/**
 * Loads and caches the sanitized Porsche 911 GT3 RS (992) GLB template once per session.
 * Eliminates redundant network fetches and prevents fallback proxy flashes across
 * Showroom, Playable CarRig, Wireframe Ghost, and Multiplayer Peers.
 */
export function loadPorscheTemplate(): Promise<THREE.Group> {
  if (cachedTemplate) {
    return Promise.resolve(cachedTemplate);
  }
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('GLTF model loading is unavailable in headless Node runtime.'));
  }
  if (!loadPromise) {
    loadPromise = new Promise<THREE.Group>((resolve, reject) => {
      const loader = new GLTFLoader();
      const dracoLoader = new DRACOLoader();
      dracoLoader.setDecoderPath('/draco/');
      loader.setDRACOLoader(dracoLoader);

      loader.load(
        PORSCHE_MODEL_URL,
        (gltf) => {
          const template = gltf.scene;
          template.position.set(0, 0, 0);
          template.rotation.set(0, 0, 0);
          template.scale.set(1, 1, 1);
          VehicleModelAdapter.sanitizeModel(template);
          StandardWrapMapper.applyToModel(template);
          template.updateMatrixWorld(true);
          cachedTemplate = template;
          resolve(template);
        },
        undefined,
        (err) => {
          loadPromise = null;
          reject(err);
        }
      );
    });
  }
  return loadPromise;
}

export function getCachedPorscheTemplate(): THREE.Group | null {
  return cachedTemplate;
}

/**
 * Clones the cached Porsche 911 GT3 RS hierarchy with isolated material instances
 * while sharing underlying immutable geometry buffers.
 */
export function clonePorscheModel(sourceTemplate: THREE.Group | null = cachedTemplate): THREE.Group | null {
  if (!sourceTemplate) return null;
  const clone = sourceTemplate.clone(true);
  clone.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material) {
      child.material = Array.isArray(child.material)
        ? child.material.map((m) => m.clone())
        : child.material.clone();
    }
  });
  return clone;
}

const WIREFRAME_SKIP_KEYWORDS = [
  'interior',
  'cockpit',
  'seat',
  'harness',
  'steering',
  'mirror',
  'screen',
  'paddle',
  'glass',
  'window',
  'caliper',
  'disc',
  'hub',
];

/**
 * Generates an aligned wireframe LineSegments silhouette + optional faint translucent fill
 * directly from the real Porsche 911 GT3 RS GLB geometry.
 */
export function buildPorscheWireframeGroup(
  template: THREE.Group,
  lineMaterial: THREE.LineBasicMaterial,
  fillMaterial: THREE.Material,
  edgeThresholdAngleDeg = 28
): { wireframeGroup: THREE.Group; fillGroup: THREE.Group } {
  const wireframeGroup = new THREE.Group();
  wireframeGroup.name = 'Porsche_911_Wireframe_Silhouette';
  wireframeGroup.position.set(0, -0.305, 0.23);

  const fillGroup = new THREE.Group();
  fillGroup.name = 'Porsche_911_Fill_Silhouette';
  fillGroup.position.set(0, -0.305, 0.23);

  template.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(template.matrixWorld).invert();
  const relMatrix = new THREE.Matrix4();

  template.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.geometry) return;
    const posAttr = child.geometry.getAttribute('position');
    if (!posAttr || posAttr.count < 6) return;

    const lowerName = child.name.toLowerCase();
    if (WIREFRAME_SKIP_KEYWORDS.some((kw) => lowerName.includes(kw))) {
      return;
    }

    relMatrix.multiplyMatrices(invRoot, child.matrixWorld);

    const edgesGeo = new THREE.EdgesGeometry(child.geometry, edgeThresholdAngleDeg);
    if (edgesGeo.getAttribute('position')?.count > 0) {
      const lineSeg = new THREE.LineSegments(edgesGeo, lineMaterial);
      lineSeg.applyMatrix4(relMatrix);
      lineSeg.name = `${child.name || 'part'}_wire`;
      wireframeGroup.add(lineSeg);
    } else {
      edgesGeo.dispose();
    }

    const fillMesh = new THREE.Mesh(child.geometry, fillMaterial);
    fillMesh.applyMatrix4(relMatrix);
    fillMesh.name = `${child.name || 'part'}_fill`;
    fillGroup.add(fillMesh);
  });

  return { wireframeGroup, fillGroup };
}
