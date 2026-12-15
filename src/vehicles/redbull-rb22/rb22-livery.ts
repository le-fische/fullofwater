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
  {
    id: 'rb22_camo_testing_2026',
    name: 'RB22 Silverstone Camo Bull',
    team: 'Red Bull Ford Powertrains',
    carNumber: '3',
    primaryColor: '#0f172a',
    secondaryColor: '#38bdf8',
    accentColor: '#ef4444',
    caliperColor: '#38bdf8',
    rimColor: '#09090b',
    carbonFinish: 'matte',
    decalType: 'stripes',
    preserveOriginalTextures: false,
    compatibleVehicles: [RB22_VEHICLE_ID],
  },
  {
    id: 'rb22_white_heritage_2026',
    name: 'RB22 White Bull Tribute',
    team: 'Oracle Red Bull Racing',
    carNumber: '3',
    primaryColor: '#f8fafc',
    secondaryColor: '#dc2626',
    accentColor: '#eab308',
    caliperColor: '#dc2626',
    rimColor: '#f8fafc',
    carbonFinish: 'gloss',
    decalType: 'stripes',
    preserveOriginalTextures: false,
    compatibleVehicles: [RB22_VEHICLE_ID],
  },
  {
    id: 'rb22_miami_vice_2026',
    name: 'RB22 Miami Vice Special',
    team: 'Oracle Red Bull Racing',
    carNumber: '3',
    primaryColor: '#0f172a',
    secondaryColor: '#ec4899',
    accentColor: '#22d3ee',
    caliperColor: '#ec4899',
    rimColor: '#18181b',
    carbonFinish: 'matte',
    decalType: 'stealth',
    preserveOriginalTextures: false,
    compatibleVehicles: [RB22_VEHICLE_ID],
  },
  {
    id: 'rb22_vegas_neon_2026',
    name: 'RB22 Las Vegas Neon Gold',
    team: 'Oracle Red Bull Racing',
    carNumber: '3',
    primaryColor: '#09090b',
    secondaryColor: '#9333ea',
    accentColor: '#facc15',
    caliperColor: '#facc15',
    rimColor: '#facc15',
    carbonFinish: 'gloss',
    decalType: 'grello',
    preserveOriginalTextures: false,
    compatibleVehicles: [RB22_VEHICLE_ID],
  },
  {
    id: 'rb22_monza_gold_2026',
    name: 'RB22 Monza Carbon Gold',
    team: 'Oracle Red Bull Racing',
    carNumber: '3',
    primaryColor: '#111827',
    secondaryColor: '#f59e0b',
    accentColor: '#ef4444',
    caliperColor: '#f59e0b',
    rimColor: '#ca8a04',
    carbonFinish: 'matte',
    decalType: 'stripes',
    preserveOriginalTextures: false,
    compatibleVehicles: [RB22_VEHICLE_ID],
  },
  {
    id: 'rb22_suzuka_crimson_2026',
    name: 'RB22 Suzuka Crimson Rising',
    team: 'Oracle Red Bull Racing',
    carNumber: '3',
    primaryColor: '#b91c1c',
    secondaryColor: '#f8fafc',
    accentColor: '#18181b',
    caliperColor: '#f8fafc',
    rimColor: '#f8fafc',
    carbonFinish: 'gloss',
    decalType: 'weissach',
    preserveOriginalTextures: false,
    compatibleVehicles: [RB22_VEHICLE_ID],
  },
  {
    id: 'rb22_papaya_aero_2026',
    name: 'RB22 Papaya Aero Concept',
    team: 'Red Bull Ford Powertrains',
    carNumber: '3',
    primaryColor: '#f97316',
    secondaryColor: '#09090b',
    accentColor: '#38bdf8',
    caliperColor: '#38bdf8',
    rimColor: '#18181b',
    carbonFinish: 'matte',
    decalType: 'stealth',
    preserveOriginalTextures: false,
    compatibleVehicles: [RB22_VEHICLE_ID],
  },
  {
    id: 'rb22_emerald_stealth_2026',
    name: 'RB22 Emerald Stealth',
    team: 'Red Bull Ford Powertrains',
    carNumber: '3',
    primaryColor: '#022c22',
    secondaryColor: '#10b981',
    accentColor: '#a3e635',
    caliperColor: '#a3e635',
    rimColor: '#09090b',
    carbonFinish: 'matte',
    decalType: 'grello',
    preserveOriginalTextures: false,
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
  rimMaterial.roughness = 0.3;
  rimMaterial.metalness = 0.85;
  rimMaterial.needsUpdate = true;

  setFactoryDecalsVisible(model, true, customCarNumber);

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
        if (mName.includes('paint')) {
          origMat.roughness = livery.carbonFinish === 'matte' ? 0.38 : 0.22;
          origMat.metalness = 0.22;
          if (origMat instanceof THREE.MeshPhysicalMaterial) {
            origMat.clearcoat = livery.carbonFinish === 'matte' ? 0.35 : 1.0;
            origMat.clearcoatRoughness = livery.carbonFinish === 'matte' ? 0.24 : 0.06;
          }
          origMat.needsUpdate = true;
        }
      }
    }

    const name = child.name.toLowerCase();
    if (name.includes('caliper')) {
      child.material = caliperMaterial;
    } else if (name.includes('rim')) {
      child.material = rimMaterial;
    }
  });
}
