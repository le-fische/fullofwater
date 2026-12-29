import * as THREE from 'three';
import type { LiveryTheme } from '../../host/render/livery-system';
import { RB22_VEHICLE_ID } from './rb22-profile';

export type Rb22LiveryTheme = LiveryTheme & {
  preserveOriginalTextures?: boolean;
};

export const RB22_LIVERIES: Rb22LiveryTheme[] = [
  {
    id: 'rb22_factory_2026_verstappen',
    name: 'Oracle Red Bull RB22 #3 (Factory)',
    team: 'Oracle Red Bull Racing',
    carNumber: '3',
    primaryColor: '#13203d',
    secondaryColor: '#dc2626',
    accentColor: '#facc15',
    caliperColor: '#dc2626',
    rimColor: '#18181b',
    carbonFinish: 'matte',
    decalType: 'stripes',
    preserveOriginalTextures: true,
    compatibleVehicles: [RB22_VEHICLE_ID],
  },
  {
    id: 'rb22_factory_2026_hadjar',
    name: 'Oracle Red Bull RB22 #6 (Factory)',
    team: 'Oracle Red Bull Racing',
    carNumber: '6',
    primaryColor: '#13203d',
    secondaryColor: '#dc2626',
    accentColor: '#facc15',
    caliperColor: '#dc2626',
    rimColor: '#18181b',
    carbonFinish: 'matte',
    decalType: 'stripes',
    preserveOriginalTextures: true,
    compatibleVehicles: [RB22_VEHICLE_ID],
  },
];

const originalMaterialMap = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();
const originalUvMap = new WeakMap<THREE.Mesh, THREE.BufferAttribute>();

/**
 * Snapshot original Sketchfab materials & UVs before StandardWrapMapper or livery overrides run.
 * Stored in module-level WeakMaps so Object3D.clone(true) JSON userData serialization never strips prototypes.
 */
export function backupOriginalModelState(model: THREE.Object3D): void {
  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    if (!originalMaterialMap.has(child) && child.material) {
      originalMaterialMap.set(child, child.material);
    }
    const uvAttr = child.geometry?.getAttribute?.('uv');
    if (uvAttr instanceof THREE.BufferAttribute && !originalUvMap.has(child)) {
      originalUvMap.set(child, uvAttr.clone());
    }
  });
}

/**
 * Ensure an instance mesh has its own cloned geometry before mutating UV attributes.
 */
export function ensureUniqueGeometryForWrap(model: THREE.Object3D): void {
  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.geometry) return;
    if (child.userData.rb22UniqueGeo) return;
    const name = child.name.toLowerCase();
    const matName = (!Array.isArray(child.material) ? child.material?.name || '' : '').toLowerCase();
    const origMat = originalMaterialMap.get(child);
    const origMatName = (!Array.isArray(origMat) ? origMat?.name || '' : '').toLowerCase();

    const isPaintTarget =
      name.includes('paint') ||
      name.includes('chassis_paint') ||
      name.includes('door_paint') ||
      name.includes('hood_paint') ||
      name.includes('aero_parts') ||
      name.includes('wing_flap') ||
      name.includes('endplate') ||
      matName.includes('paint') ||
      matName.includes('body') ||
      origMatName.includes('paint') ||
      origMatName.includes('body');

    if (isPaintTarget) {
      child.geometry = child.geometry.clone();
      child.userData.rb22UniqueGeo = true;
      child.userData.sharedVehicleGeometry = false;
    }
  });
}

/**
 * Toggle visibility of baked Sketchfab factory sponsor/number decal meshes when switching
 * between Factory RB22 textures and custom procedural wraps.
 */
export function setFactoryDecalsVisible(
  model: THREE.Object3D,
  visible: boolean,
  customCarNumber?: string
): void {
  const normalizedNum = customCarNumber?.trim();
  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const name = child.name.toLowerCase();
    if (!name.includes('rb22_factory_decal')) return;
    if (!visible) {
      child.visible = false;
      return;
    }
    if (name.includes('num3') && normalizedNum && normalizedNum !== '3') {
      child.visible = false;
    } else {
      child.visible = true;
    }
  });
}

/**
 * Losslessly restores original Sketchfab PBR textures & UVs for Factory RB22 liveries,
 * while syncing rim/caliper accents and clearcoat/matte sheen.
 */
export function restoreOriginalModelMaterials(
  model: THREE.Object3D,
  livery: LiveryTheme,
  rimMaterial: THREE.MeshStandardMaterial,
  caliperMaterial: THREE.MeshStandardMaterial,
  customCarNumber?: string
): void {
  caliperMaterial.color.set(livery.caliperColor);
  caliperMaterial.roughness = 0.35;
  caliperMaterial.metalness = 0.2;
  caliperMaterial.needsUpdate = true;

  rimMaterial.color.set(livery.rimColor);
  rimMaterial.roughness = 0.28;
  rimMaterial.metalness = 0.85;
  rimMaterial.needsUpdate = true;

  setFactoryDecalsVisible(model, true, customCarNumber);

  const finish = livery.paintFinish ?? (livery.carbonFinish === 'matte' ? 'matte' : 'gloss');
  const finishProps =
    finish === 'matte'
      ? { roughness: 0.62, metalness: 0.14, clearcoat: 0.08, clearcoatRoughness: 0.55, envMapIntensity: 1.1 }
      : finish === 'satin'
        ? { roughness: 0.36, metalness: 0.26, clearcoat: 0.38, clearcoatRoughness: 0.28, envMapIntensity: 1.35 }
        : finish === 'metallic'
          ? { roughness: 0.22, metalness: 0.58, clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.85 }
          : { roughness: 0.16, metalness: 0.25, clearcoat: 1.0, clearcoatRoughness: 0.05, envMapIntensity: 1.7 };

  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.castShadow = true;
    child.receiveShadow = true;

    const origUv = originalUvMap.get(child);
    if (origUv instanceof THREE.BufferAttribute && child.geometry) {
      child.geometry.setAttribute('uv', origUv.clone());
      child.geometry.attributes.uv.needsUpdate = true;
    }

    const origMat = originalMaterialMap.get(child);
    if (origMat) {
      child.material = origMat;
      if (!Array.isArray(origMat) && origMat instanceof THREE.MeshStandardMaterial) {
        const mName = (origMat.name || '').toLowerCase();
        const isPaintSlot =
          /paint|carpaint|body|livery/.test(mName) &&
          !/glass|window|light|lamp|brake|tire|tyre|rim|wheel|caliper|disc|carbon|interior|cockpit|seat|mirror|dash|steer|decal|sticker/.test(mName);
        if (isPaintSlot) {
          origMat.roughness = finishProps.roughness;
          origMat.metalness = finishProps.metalness;
          origMat.envMapIntensity = finishProps.envMapIntensity;
          if (origMat instanceof THREE.MeshPhysicalMaterial) {
            origMat.clearcoat = finishProps.clearcoat;
            origMat.clearcoatRoughness = finishProps.clearcoatRoughness;
          }
          origMat.needsUpdate = true;
        }
      }
    }

    const name = child.name.toLowerCase();
    const origHasMap =
      Boolean(origMat && !Array.isArray(origMat) && origMat instanceof THREE.MeshStandardMaterial && origMat.map);
    if (name.includes('caliper')) {
      child.material = caliperMaterial;
    } else if (name.includes('rim') && !origHasMap) {
      child.material = rimMaterial;
    }
  });
}
