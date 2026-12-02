import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { VehicleCatalogEntry, VehicleWrapBounds } from '../../src/common/vehicle-registry';

// Minimal FileReader polyfill for Three.js GLTFExporter binary mode in Node.js
if (typeof (globalThis as unknown as { FileReader?: unknown }).FileReader === 'undefined') {
  class NodeFileReader {
    public result: ArrayBuffer | string | null = null;
    public onloadend: (() => void) | null = null;
    public onload: (() => void) | null = null;
    public onerror: ((err: unknown) => void) | null = null;

    readAsArrayBuffer(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onload?.();
          this.onloadend?.();
        })
        .catch((err) => {
          this.onerror?.(err);
          this.onloadend?.();
        });
    }

    readAsDataURL(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
          this.onload?.();
          this.onloadend?.();
        })
        .catch((err) => {
          this.onerror?.(err);
          this.onloadend?.();
        });
    }
  }
  (globalThis as unknown as { FileReader: unknown }).FileReader = NodeFileReader;
}

export type ChassisSilhouette =
  | 'formula_2026'
  | 'hypercar_lmh_lmdh'
  | 'lmp_prototype'
  | 'gt_mid_engine'
  | 'gt_front_engine'
  | 'sandbox_tuk_tuk';

export interface SpecGlbStyle {
  silhouette: ChassisSilhouette;
  primaryHex?: number;
  accentHex?: number;
  wingless?: boolean;
  turboIntercooler?: boolean;
  noseSlope?: number;
  roofHeightOffset?: number;
}

interface SharedMats {
  paint: THREE.MeshStandardMaterial;
  aero: THREE.MeshStandardMaterial;
  endplate: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  headlightHousing: THREE.MeshStandardMaterial;
  headlightGlass: THREE.MeshStandardMaterial;
  headlightEmissive: THREE.MeshStandardMaterial;
  taillightHousing: THREE.MeshStandardMaterial;
  taillightGlass: THREE.MeshStandardMaterial;
  taillightStrip: THREE.MeshStandardMaterial;
  taillightBrake: THREE.MeshStandardMaterial;
  tire: THREE.MeshStandardMaterial;
  rim: THREE.MeshStandardMaterial;
  disc: THREE.MeshStandardMaterial;
  caliper: THREE.MeshStandardMaterial;
}

function makeMaterials(style: SpecGlbStyle): SharedMats {
  return {
    paint: new THREE.MeshStandardMaterial({ name: 'chassis_paint', color: style.primaryHex ?? 0xef4444, roughness: 0.24, metalness: 0.28 }),
    aero: new THREE.MeshStandardMaterial({ name: 'carbon_aero', color: 0x18181b, roughness: 0.42, metalness: 0.35 }),
    endplate: new THREE.MeshStandardMaterial({ name: 'endplate_accent', color: style.accentHex ?? 0xf8fafc, roughness: 0.3, metalness: 0.3 }),
    glass: new THREE.MeshStandardMaterial({ name: 'cabin_glass', color: 0x0f172a, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.25 }),
    headlightHousing: new THREE.MeshStandardMaterial({ name: 'headlight_housing_mat', color: 0x09090b, roughness: 0.3, metalness: 0.7 }),
    headlightGlass: new THREE.MeshStandardMaterial({ name: 'glass_lights_front', color: 0xe0f2fe, roughness: 0.06, transparent: true, opacity: 0.22 }),
    headlightEmissive: new THREE.MeshStandardMaterial({ name: 'headlight_emissive', color: 0xffffff, emissive: 0xe0f2fe, emissiveIntensity: 1.5 }),
    taillightHousing: new THREE.MeshStandardMaterial({ name: 'taillight_housing_mat', color: 0x09090b, roughness: 0.3, metalness: 0.7 }),
    taillightGlass: new THREE.MeshStandardMaterial({ name: 'glass_lights_rear', color: 0x991b1b, roughness: 0.1, transparent: true, opacity: 0.32 }),
    taillightStrip: new THREE.MeshStandardMaterial({ name: 'taillight_emissive', color: 0xdc2626, emissive: 0xff1e1e, emissiveIntensity: 1.6 }),
    taillightBrake: new THREE.MeshStandardMaterial({ name: 'taillight_brake_emissive', color: 0x991b1b, emissive: 0xff0000, emissiveIntensity: 0.4 }),
    tire: new THREE.MeshStandardMaterial({ name: 'tire_rubber', color: 0x171717, roughness: 0.88, metalness: 0.04 }),
    rim: new THREE.MeshStandardMaterial({ name: 'wheel_rim', color: 0x27272a, roughness: 0.28, metalness: 0.85 }),
    disc: new THREE.MeshStandardMaterial({ name: 'brake_disc', color: 0x71717a, roughness: 0.36, metalness: 0.88 }),
    caliper: new THREE.MeshStandardMaterial({ name: 'brake_caliper', color: 0xef4444, roughness: 0.32, metalness: 0.3 }),
  };
}

function addBox(
  parent: THREE.Object3D,
  name: string,
  w: number,
  h: number,
  l: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, l);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

function buildWheelNode(
  label: 'FL' | 'FR' | 'RL' | 'RR',
  x: number,
  y: number,
  z: number,
  radius: number,
  width: number,
  mats: SharedMats
): THREE.Group {
  const wheelNode = new THREE.Group();
  wheelNode.name = `Wheel_Node_${label}`;
  wheelNode.position.set(x, y, z);

  const isRight = label.endsWith('R');
  const sideSign = isRight ? 1 : -1;

  // Non-spinning brake caliper
  const caliper = new THREE.Mesh(
    new THREE.BoxGeometry(0.085, radius * 0.42, radius * 0.30),
    mats.caliper
  );
  caliper.name = `caliper_${label.toLowerCase()}`;
  caliper.position.set(-sideSign * (width * 0.18), 0.02, label.startsWith('F') ? -radius * 0.42 : radius * 0.42);
  wheelNode.add(caliper);

  // Spinning wheel assembly centered at (0, 0, 0)
  const spinNode = new THREE.Group();
  spinNode.name = `Spin_Node_${label}`;

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 28, 1, false);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMesh = new THREE.Mesh(tireGeo, mats.tire);
  tireMesh.name = `tire_${label.toLowerCase()}`;
  spinNode.add(tireMesh);

  const rimRadius = radius * 0.64;
  const rimGeo = new THREE.CylinderGeometry(rimRadius, rimRadius, width * 0.88, 18);
  rimGeo.rotateZ(Math.PI / 2);
  const rimMesh = new THREE.Mesh(rimGeo, mats.rim);
  rimMesh.name = `rim_${label.toLowerCase()}`;
  spinNode.add(rimMesh);

  // 5-spoke star detail on outer rim face
  for (let s = 0; s < 5; s++) {
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(0.025, rimRadius * 1.72, 0.045),
      mats.rim
    );
    spoke.name = `rim_spoke_${label.toLowerCase()}_${s}`;
    spoke.position.set(sideSign * (width * 0.44), 0, 0);
    spoke.rotation.x = (s * Math.PI) / 5;
    spinNode.add(spoke);
  }

  const discGeo = new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, 0.032, 20);
  discGeo.rotateZ(Math.PI / 2);
  const discMesh = new THREE.Mesh(discGeo, mats.disc);
  discMesh.name = `disc_${label.toLowerCase()}`;
  discMesh.position.set(-sideSign * (width * 0.14), 0, 0);
  spinNode.add(discMesh);

  wheelNode.add(spinNode);
  return wheelNode;
}

function buildFormulaBody(root: THREE.Group, entry: VehicleCatalogEntry, mats: SharedMats): void {
  const wb = entry.chassis.wheelbaseM;
  const frontZ = (1 - entry.chassis.frontWeightFraction) * wb;
  const rearZ = -entry.chassis.frontWeightFraction * wb;
  const rF = entry.tires.front.radiusM;
  const rR = entry.tires.rear.radiusM;
  const wF = entry.tires.front.widthM;
  const wR = entry.tires.rear.widthM;
  const halfTF = entry.chassis.trackFrontM / 2;
  const halfTR = entry.chassis.trackRearM / 2;

  // Monocoque survival cell + tapered nosecone
  addBox(root, 'chassis_paint_tub', 0.64, 0.38, wb * 0.68, 0, 0.34, rearZ + wb * 0.42, mats.paint);
  addBox(root, 'hood_paint_nose', 0.38, 0.22, 1.35, 0, 0.30, frontZ + 0.25, mats.paint, 0.11);
  addBox(root, 'chassis_paint_nose_tip', 0.24, 0.12, 0.48, 0, 0.18, frontZ + 0.96, mats.paint, 0.08);
  addBox(root, 'aero_parts_floor', 1.66, 0.04, wb * 0.84, 0, 0.09, rearZ + wb * 0.42, mats.aero);

  // Undercut sculpted sidepods & exposed titanium suspension wishbones
  for (const s of [-1, 1] as const) {
    addBox(root, `door_paint_sidepod_${s > 0 ? 'l' : 'r'}`, 0.48, 0.40, 1.92, s * 0.56, 0.38, -0.15, mats.paint);
    addBox(root, `aero_parts_bargeboard_${s > 0 ? 'l' : 'r'}`, 0.05, 0.20, 1.55, s * 0.81, 0.19, -0.05, mats.aero);
    addBox(root, `rim_wishbone_f_${s > 0 ? 'l' : 'r'}`, halfTF - 0.22, 0.028, 0.07, s * (halfTF * 0.55), rF, frontZ, mats.disc);
    addBox(root, `rim_wishbone_r_${s > 0 ? 'l' : 'r'}`, halfTR - 0.22, 0.028, 0.07, s * (halfTR * 0.55), rR, rearZ, mats.disc);
  }
  addBox(root, 'chassis_paint_airbox', 0.34, 0.38, 1.45, 0, 0.68, -0.55, mats.paint, -0.10);
  addBox(root, 'chassis_paint_sharkfin', 0.03, 0.36, 1.05, 0, 0.72, rearZ + 0.45, mats.paint);

  // Titanium Halo
  const haloHoop = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.024, 10, 24, Math.PI), mats.aero);
  haloHoop.name = 'aero_parts_halo_hoop';
  haloHoop.position.set(0, 0.72, 0.16);
  haloHoop.rotation.set(Math.PI / 2 + 0.12, 0, Math.PI);
  root.add(haloHoop);
  addBox(root, 'aero_parts_halo_strut', 0.035, 0.38, 0.04, 0, 0.58, 0.42, mats.aero, -0.45);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.10, 0.34), mats.glass);
  visor.name = 'glass_windscreen';
  visor.position.set(0, 0.62, 0.30);
  visor.rotation.x = -0.35;
  root.add(visor);

  // Multi-element Front Wing & Endplates
  addBox(root, 'aero_parts_front_wing_main', 1.96, 0.04, 0.44, 0, 0.12, frontZ + 0.96, mats.aero);
  addBox(root, 'wing_flap_front', 1.92, 0.03, 0.20, 0, 0.19, frontZ + 0.86, mats.paint, -0.18);
  for (const s of [-1, 1] as const) {
    addBox(root, `endplate_front_${s > 0 ? 'l' : 'r'}`, 0.035, 0.28, 0.52, s * 0.98, 0.22, frontZ + 0.94, mats.endplate);
    addBox(root, `endplate_rear_${s > 0 ? 'l' : 'r'}`, 0.035, 0.46, 0.48, s * 0.54, 0.76, rearZ - 0.52, mats.endplate);
  }

  // Rear Wing & DRS Flap + Rain Light / Brake LEDs
  addBox(root, 'aero_parts_rear_wing_main', 1.06, 0.045, 0.34, 0, 0.88, rearZ - 0.50, mats.aero, 0.06);
  addBox(root, 'wing_flap_rear', 1.04, 0.035, 0.22, 0, 0.96, rearZ - 0.58, mats.paint, -0.18);
  addBox(root, 'aero_parts_rear_diffuser', 1.18, 0.22, 0.55, 0, 0.18, rearZ - 0.44, mats.aero, 0.18);

  // Front LED marker + Rear Rain / Brake Light (recessed)
  addBox(root, 'headlight_housing_nose', 0.18, 0.04, 0.06, 0, 0.20, frontZ + 1.17, mats.headlightHousing);
  addBox(root, 'headlight_emissive_nose', 0.14, 0.025, 0.02, 0, 0.20, frontZ + 1.20, mats.headlightEmissive);
  addBox(root, 'taillight_housing_rear', 0.12, 0.14, 0.08, 0, 0.34, rearZ - 0.68, mats.taillightHousing);
  addBox(root, 'taillight_strip_emissive', 0.08, 0.10, 0.02, 0, 0.34, rearZ - 0.72, mats.taillightStrip);
  addBox(root, 'taillight_brake_emissive', 0.07, 0.06, 0.02, 0, 0.34, rearZ - 0.725, mats.taillightBrake);

  const dyn = new THREE.Group();
  dyn.name = 'Group_Dynamics';
  dyn.add(
    buildWheelNode('FL', -halfTF, rF, frontZ, rF, wF, mats),
    buildWheelNode('FR', halfTF, rF, frontZ, rF, wF, mats),
    buildWheelNode('RL', -halfTR, rR, rearZ, rR, wR, mats),
    buildWheelNode('RR', halfTR, rR, rearZ, rR, wR, mats)
  );
  root.add(dyn);
}

function buildPrototypeBody(root: THREE.Group, entry: VehicleCatalogEntry, mats: SharedMats, style: SpecGlbStyle): void {
  const wb = entry.chassis.wheelbaseM;
  const frontZ = (1 - entry.chassis.frontWeightFraction) * wb;
  const rearZ = -entry.chassis.frontWeightFraction * wb;
  const rF = entry.tires.front.radiusM;
  const rR = entry.tires.rear.radiusM;
  const wF = entry.tires.front.widthM;
  const wR = entry.tires.rear.widthM;
  const halfTF = entry.chassis.trackFrontM / 2;
  const halfTR = entry.chassis.trackRearM / 2;
  const bodyW = Math.max(entry.chassis.trackFrontM, entry.chassis.trackRearM) + 0.32;

  // Low flat underbody splitter + rear diffuser
  addBox(root, 'aero_parts_splitter', bodyW, 0.05, 0.85, 0, 0.10, frontZ + 0.56, mats.aero);
  addBox(root, 'aero_parts_floor', bodyW * 0.98, 0.06, wb + 1.45, 0, 0.14, 0, mats.aero);
  addBox(root, 'aero_parts_diffuser', bodyW * 0.82, 0.22, 0.58, 0, 0.20, rearZ - 0.68, mats.aero, 0.18);

  // Central monocoque nose + sloped hood + closed cockpit beltline
  addBox(root, 'hood_paint_center', 0.90, 0.24, 1.55, 0, 0.38, frontZ + 0.10, mats.paint, 0.10);
  addBox(root, 'chassis_paint_side_skirts', bodyW * 0.94, 0.34, wb * 0.88, 0, 0.34, 0, mats.paint);
  addBox(root, 'aero_parts_cockpit_interior', 0.82, 0.36, 1.45, 0, 0.56, 0.06, mats.headlightHousing);

  // Prominent LMP/Hypercar wheel-arch fenders & continuous sidepods (zero gaps)
  for (const s of [-1, 1] as const) {
    addBox(root, `chassis_paint_fender_f_${s > 0 ? 'l' : 'r'}`, 0.48, 0.46, 1.46, s * (bodyW * 0.38), 0.46, frontZ - 0.04, mats.paint, 0.05);
    addBox(root, `chassis_paint_fender_r_${s > 0 ? 'l' : 'r'}`, 0.50, 0.48, 1.52, s * (bodyW * 0.38), 0.48, rearZ + 0.04, mats.paint, -0.04);
    addBox(root, `door_paint_sidepod_${s > 0 ? 'l' : 'r'}`, 0.46, 0.44, wb * 0.86, s * (bodyW * 0.36), 0.42, 0.0, mats.paint);

    // Recessed fender headlights
    const hx = s * (bodyW * 0.37);
    const hz = frontZ + 0.62;
    addBox(root, `headlight_housing_${s > 0 ? 'l' : 'r'}`, 0.26, 0.11, 0.14, hx, 0.44, hz, mats.headlightHousing);
    addBox(root, `headlight_emissive_${s > 0 ? 'l' : 'r'}`, 0.22, 0.06, 0.04, hx, 0.44, hz + 0.06, mats.headlightEmissive);
    addBox(root, `headlight_glass_${s > 0 ? 'l' : 'r'}`, 0.25, 0.10, 0.02, hx, 0.44, hz + 0.08, mats.headlightGlass);
  }

  // Fighter-jet teardrop canopy with structural A/B pillars + flush thin windshield & side glass
  addBox(root, 'chassis_paint_canopy_roof', 0.90, 0.16, 1.32, 0, 0.88, 0.02, mats.paint);
  for (const s of [-1, 1] as const) {
    addBox(root, `aero_parts_pillar_a_${s > 0 ? 'l' : 'r'}`, 0.06, 0.48, 0.08, s * 0.44, 0.69, 0.62, mats.aero, -0.78);
    addBox(root, `aero_parts_pillar_b_${s > 0 ? 'l' : 'r'}`, 0.08, 0.42, 0.24, s * 0.45, 0.71, -0.44, mats.aero);
  }
  addBox(root, 'glass_windshield', 0.82, 0.56, 0.035, 0, 0.69, 0.68, mats.glass, -0.82);
  addBox(root, 'glass_side_l', 0.03, 0.30, 0.92, -0.44, 0.72, 0.12, mats.glass);
  addBox(root, 'glass_side_r', 0.03, 0.30, 0.92, 0.44, 0.72, 0.12, mats.glass);

  // Engine cover + dorsal shark fin
  addBox(root, 'chassis_paint_engine_cover', 0.82, 0.42, 1.50, 0, 0.68, rearZ + 0.40, mats.paint, -0.14);
  addBox(root, 'chassis_paint_sharkfin', 0.035, 0.42, 1.25, 0, 0.84, rearZ + 0.35, mats.paint);

  // Rear Wing (unless wingless 9X8-style) + Endplates
  if (!style.wingless) {
    addBox(root, 'aero_parts_wing_pylon_l', 0.04, 0.46, 0.28, -0.34, 0.78, rearZ - 0.56, mats.aero);
    addBox(root, 'aero_parts_wing_pylon_r', 0.04, 0.46, 0.28, 0.34, 0.78, rearZ - 0.56, mats.aero);
    addBox(root, 'wing_flap_rear', bodyW * 0.94, 0.05, 0.36, 0, 1.02, rearZ - 0.64, mats.aero, 0.06);
    addBox(root, 'endplate_l', 0.04, 0.42, 0.48, -bodyW * 0.48, 0.96, rearZ - 0.64, mats.endplate);
    addBox(root, 'endplate_r', 0.04, 0.42, 0.48, bodyW * 0.48, 0.96, rearZ - 0.64, mats.endplate);
  } else {
    addBox(root, 'wing_flap_rear_ducktail', bodyW * 0.92, 0.05, 0.30, 0, 0.66, rearZ - 0.62, mats.aero, 0.12);
    addBox(root, 'endplate_l', 0.04, 0.28, 0.40, -bodyW * 0.47, 0.68, rearZ - 0.58, mats.endplate);
    addBox(root, 'endplate_r', 0.04, 0.28, 0.40, bodyW * 0.47, 0.68, rearZ - 0.58, mats.endplate);
  }

  // Full-width Rear LED Taillight Blade + Brake Lights
  const rearZEdge = rearZ - 0.76;
  addBox(root, 'taillight_housing', bodyW * 0.82, 0.09, 0.08, 0, 0.52, rearZEdge, mats.taillightHousing);
  addBox(root, 'taillight_strip_emissive', bodyW * 0.78, 0.035, 0.02, 0, 0.53, rearZEdge - 0.035, mats.taillightStrip);
  addBox(root, 'taillight_brake_emissive_l', 0.28, 0.04, 0.02, -bodyW * 0.28, 0.49, rearZEdge - 0.04, mats.taillightBrake);
  addBox(root, 'taillight_brake_emissive_r', 0.28, 0.04, 0.02, bodyW * 0.28, 0.49, rearZEdge - 0.04, mats.taillightBrake);
  addBox(root, 'taillight_main_glass', bodyW * 0.80, 0.08, 0.02, 0, 0.52, rearZEdge - 0.045, mats.taillightGlass);

  const dyn = new THREE.Group();
  dyn.name = 'Group_Dynamics';
  dyn.add(
    buildWheelNode('FL', -halfTF, rF, frontZ, rF, wF, mats),
    buildWheelNode('FR', halfTF, rF, frontZ, rF, wF, mats),
    buildWheelNode('RL', -halfTR, rR, rearZ, rR, wR, mats),
    buildWheelNode('RR', halfTR, rR, rearZ, rR, wR, mats)
  );
  root.add(dyn);
}

function buildGtBody(
  root: THREE.Group,
  entry: VehicleCatalogEntry,
  mats: SharedMats,
  style: SpecGlbStyle
): void {
  const isFrontEngine = style.silhouette === 'gt_front_engine';
  const wb = entry.chassis.wheelbaseM;
  const frontZ = (1 - entry.chassis.frontWeightFraction) * wb;
  const rearZ = -entry.chassis.frontWeightFraction * wb;
  const rF = entry.tires.front.radiusM;
  const rR = entry.tires.rear.radiusM;
  const wF = entry.tires.front.widthM;
  const wR = entry.tires.rear.widthM;
  const halfTF = entry.chassis.trackFrontM / 2;
  const halfTR = entry.chassis.trackRearM / 2;
  const bodyW = Math.max(entry.chassis.trackFrontM, entry.chassis.trackRearM) + 0.30;
  const lengthTotal = wb + 1.65;
  const centerZ = (frontZ + rearZ) * 0.5;
  const noseZ = frontZ + 0.68;
  const tailZ = rearZ - 0.68;

  // Carbon splitter, side skirts, rear diffuser
  addBox(root, 'aero_parts_splitter', bodyW * 1.02, 0.045, 0.65, 0, 0.11, noseZ - 0.10, mats.aero);
  addBox(root, 'aero_parts_undertray', bodyW * 0.94, 0.06, lengthTotal * 0.92, 0, 0.16, centerZ, mats.aero);
  addBox(root, 'aero_parts_diffuser', bodyW * 0.80, 0.18, 0.50, 0, 0.22, tailZ + 0.10, mats.aero, 0.16);

  // Lower body tub + wide fenders (continuous beltline & sealed interior tub)
  addBox(root, 'chassis_paint_lower', bodyW * 0.94, 0.42, lengthTotal * 0.92, 0, 0.40, centerZ, mats.paint);
  addBox(root, 'aero_parts_cabin_interior', bodyW * 0.62, 0.44, 1.45, 0, 0.80, 0.0, mats.headlightHousing);
  for (const s of [-1, 1] as const) {
    addBox(root, `door_paint_flank_${s > 0 ? 'l' : 'r'}`, 0.24, 0.48, wb * 0.68, s * (bodyW * 0.44), 0.50, centerZ, mats.paint);
    addBox(root, `chassis_paint_fender_f_${s > 0 ? 'l' : 'r'}`, 0.28, 0.44, 1.24, s * (bodyW * 0.44), 0.48, frontZ - 0.04, mats.paint);
    addBox(root, `chassis_paint_fender_r_${s > 0 ? 'l' : 'r'}`, 0.30, 0.48, 1.24, s * (bodyW * 0.45), 0.50, rearZ + 0.04, mats.paint);

    // Front headlights
    const hx = s * (bodyW * 0.34);
    addBox(root, `headlight_housing_${s > 0 ? 'l' : 'r'}`, 0.28, 0.11, 0.12, hx, 0.50, noseZ - 0.02, mats.headlightHousing);
    addBox(root, `headlight_emissive_${s > 0 ? 'l' : 'r'}`, 0.24, 0.06, 0.03, hx, 0.50, noseZ + 0.04, mats.headlightEmissive);
    addBox(root, `headlight_glass_${s > 0 ? 'l' : 'r'}`, 0.26, 0.10, 0.02, hx, 0.50, noseZ + 0.055, mats.headlightGlass);
  }

  // Hood + Cabin greenhouse (structural A/B/C pillars joining roof seamlessly to beltline)
  const cabinZ = isFrontEngine ? centerZ - 0.28 : centerZ + 0.10;
  const hoodZ = isFrontEngine ? frontZ - 0.08 : frontZ + 0.12;
  const hoodLen = isFrontEngine ? 1.55 : 1.18;
  const roofY = 1.12 + (style.roofHeightOffset ?? 0);

  addBox(root, 'hood_paint', bodyW * 0.80, 0.16, hoodLen, 0, 0.58, hoodZ, mats.paint, isFrontEngine ? 0.06 : 0.14);
  addBox(root, 'chassis_paint_roof', bodyW * 0.66, 0.10, 1.28, 0, roofY, cabinZ - 0.10, mats.paint);
  addBox(root, 'chassis_paint_rear_deck', bodyW * 0.80, 0.22, 1.18, 0, 0.72, rearZ - 0.08, mats.paint, -0.10);

  for (const s of [-1, 1] as const) {
    addBox(root, `aero_parts_pillar_a_${s > 0 ? 'l' : 'r'}`, 0.055, 0.56, 0.075, s * (bodyW * 0.32), roofY - 0.24, cabinZ + 0.62, mats.aero, -0.68);
    addBox(root, `aero_parts_pillar_b_${s > 0 ? 'l' : 'r'}`, 0.06, 0.46, 0.10, s * (bodyW * 0.34), roofY - 0.24, cabinZ - 0.08, mats.aero);
    addBox(root, `chassis_paint_pillar_c_${s > 0 ? 'l' : 'r'}`, 0.08, 0.54, 0.14, s * (bodyW * 0.32), roofY - 0.24, cabinZ - 0.74, mats.paint, 0.58);
  }

  // Thin flush translucent windshield, rear glass & side windows between A/B/C pillars
  addBox(root, 'glass_windshield', bodyW * 0.60, 0.54, 0.035, 0, roofY - 0.24, cabinZ + 0.62, mats.glass, -0.68);
  addBox(root, 'glass_rear', bodyW * 0.58, 0.52, 0.035, 0, roofY - 0.24, cabinZ - 0.74, mats.glass, 0.58);
  addBox(root, 'glass_side_l', 0.03, 0.34, 1.08, -bodyW * 0.33, roofY - 0.20, cabinZ - 0.06, mats.glass);
  addBox(root, 'glass_side_r', 0.03, 0.34, 1.08, bodyW * 0.33, roofY - 0.20, cabinZ - 0.06, mats.glass);

  // Swan-neck GT Wing & Endplates
  addBox(root, 'aero_parts_wing_pylon_l', 0.04, 0.44, 0.22, -0.42, 0.90, tailZ + 0.08, mats.aero);
  addBox(root, 'aero_parts_wing_pylon_r', 0.04, 0.44, 0.22, 0.42, 0.90, tailZ + 0.08, mats.aero);
  addBox(root, 'wing_flap', bodyW * 0.92, 0.05, 0.34, 0, 1.14, tailZ - 0.02, mats.aero, 0.06);
  addBox(root, 'endplate_l', 0.04, 0.34, 0.44, -bodyW * 0.47, 1.10, tailZ - 0.02, mats.endplate);
  addBox(root, 'endplate_r', 0.04, 0.34, 0.44, bodyW * 0.47, 1.10, tailZ - 0.02, mats.endplate);

  // Recessed Rear Taillights
  addBox(root, 'taillight_housing', bodyW * 0.80, 0.11, 0.08, 0, 0.56, tailZ, mats.taillightHousing);
  addBox(root, 'taillight_strip_emissive', bodyW * 0.74, 0.035, 0.02, 0, 0.58, tailZ - 0.035, mats.taillightStrip);
  addBox(root, 'taillight_brake_emissive_l', 0.26, 0.05, 0.02, -bodyW * 0.26, 0.54, tailZ - 0.04, mats.taillightBrake);
  addBox(root, 'taillight_brake_emissive_r', 0.26, 0.05, 0.02, bodyW * 0.26, 0.54, tailZ - 0.04, mats.taillightBrake);
  addBox(root, 'taillight_main_glass', bodyW * 0.76, 0.09, 0.02, 0, 0.56, tailZ - 0.045, mats.taillightGlass);

  const dyn = new THREE.Group();
  dyn.name = 'Group_Dynamics';
  dyn.add(
    buildWheelNode('FL', -halfTF, rF, frontZ, rF, wF, mats),
    buildWheelNode('FR', halfTF, rF, frontZ, rF, wF, mats),
    buildWheelNode('RL', -halfTR, rR, rearZ, rR, wR, mats),
    buildWheelNode('RR', halfTR, rR, rearZ, rR, wR, mats)
  );
  root.add(dyn);
}

function buildTukTukBody(root: THREE.Group, entry: VehicleCatalogEntry, mats: SharedMats, style: SpecGlbStyle): void {
  const wb = entry.chassis.wheelbaseM;
  const frontZ = (1 - entry.chassis.frontWeightFraction) * wb;
  const rearZ = -entry.chassis.frontWeightFraction * wb;
  const rF = entry.tires.front.radiusM;
  const rR = entry.tires.rear.radiusM;
  const wF = entry.tires.front.widthM;
  const wR = entry.tires.rear.widthM;
  const halfTF = entry.chassis.trackFrontM / 2;
  const halfTR = entry.chassis.trackRearM / 2;

  // Floorpan & front cowl
  addBox(root, 'aero_parts_floor', 1.24, 0.08, wb + 0.55, 0, 0.24, (frontZ + rearZ) * 0.5, mats.aero);
  addBox(root, 'hood_paint_cowl', 0.72, 0.66, 0.55, 0, 0.58, frontZ - 0.08, mats.paint, 0.14);
  addBox(root, 'chassis_paint_fender_front', 0.22, 0.16, 0.44, 0, rF * 2.05, frontZ, mats.paint);

  // Rear passenger tub & side panels + flush canopy roof
  const roofZ = (frontZ + rearZ) * 0.45;
  addBox(root, 'door_paint_rear_tub', 1.28, 0.62, 1.15, 0, 0.58, rearZ + 0.24, mats.paint);
  addBox(root, 'chassis_paint_roof', 1.26, 0.06, 1.92, 0, 1.62, roofZ, mats.paint);

  // Canopy pillars anchored inside rear tub & cleanly beneath canopy roof edges
  for (const s of [-1, 1] as const) {
    addBox(root, `aero_parts_pillar_f_${s > 0 ? 'l' : 'r'}`, 0.045, 0.76, 0.05, s * 0.50, 1.24, frontZ - 0.22, mats.aero, -0.22);
    addBox(root, `aero_parts_pillar_r_${s > 0 ? 'l' : 'r'}`, 0.045, 0.78, 0.05, s * 0.56, 1.23, rearZ + 0.12, mats.aero);
  }
  addBox(root, 'glass_windshield', 0.92, 0.56, 0.03, 0, 1.22, frontZ - 0.23, mats.glass, -0.22);

  // Optional Turbo Hayabusa rear wing + intercooler
  if (style.turboIntercooler) {
    addBox(root, 'wing_flap_turbo', 1.48, 0.045, 0.34, 0, 1.78, rearZ - 0.22, mats.aero, 0.08);
    addBox(root, 'endplate_l', 0.04, 0.28, 0.40, -0.74, 1.76, rearZ - 0.22, mats.endplate);
    addBox(root, 'endplate_r', 0.04, 0.28, 0.40, 0.74, 1.76, rearZ - 0.22, mats.endplate);
  }

  // Single center round-style headlight + twin rear taillights
  addBox(root, 'headlight_housing', 0.22, 0.18, 0.10, 0, 0.66, frontZ + 0.18, mats.headlightHousing);
  addBox(root, 'headlight_emissive', 0.18, 0.14, 0.03, 0, 0.66, frontZ + 0.23, mats.headlightEmissive);
  addBox(root, 'headlight_glass', 0.20, 0.16, 0.02, 0, 0.66, frontZ + 0.24, mats.headlightGlass);
  addBox(root, 'taillight_housing', 1.10, 0.12, 0.08, 0, 0.48, rearZ - 0.34, mats.taillightHousing);
  addBox(root, 'taillight_strip_emissive', 1.02, 0.04, 0.02, 0, 0.50, rearZ - 0.38, mats.taillightStrip);
  addBox(root, 'taillight_brake_emissive', 0.36, 0.05, 0.02, 0, 0.45, rearZ - 0.385, mats.taillightBrake);

  const dyn = new THREE.Group();
  dyn.name = 'Group_Dynamics';
  dyn.add(
    buildWheelNode('FL', -halfTF, rF, frontZ, rF, wF, mats),
    buildWheelNode('FR', halfTF, rF, frontZ, rF, wF, mats),
    buildWheelNode('RL', -halfTR, rR, rearZ, rR, wR, mats),
    buildWheelNode('RR', halfTR, rR, rearZ, rR, wR, mats)
  );
  root.add(dyn);
}

export function computePaintWrapBounds(root: THREE.Object3D): VehicleWrapBounds {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const n = child.name.toLowerCase();
    if (n.includes('paint') || n.includes('hood') || n.includes('door')) {
      box.expandByObject(child);
    }
  });
  if (box.isEmpty()) box.setFromObject(root);
  const zSpan = box.max.z - box.min.z;
  const ySpan = box.max.y - box.min.y;
  return {
    zMin: Number(box.min.z.toFixed(3)),
    zMax: Number(box.max.z.toFixed(3)),
    yMin: Number(box.min.y.toFixed(3)),
    yMax: Number(box.max.y.toFixed(3)),
    xMin: Number(box.min.x.toFixed(3)),
    xMax: Number(box.max.x.toFixed(3)),
    frontBumperZ: Number((box.max.z - zSpan * 0.14).toFixed(3)),
    frontBumperYMax: Number((box.min.y + ySpan * 0.62).toFixed(3)),
  };
}

export async function generateSpecGlb(
  entry: VehicleCatalogEntry,
  style: SpecGlbStyle,
  outFile?: string
): Promise<{ glbPath: string; wrapBounds: VehicleWrapBounds; modelOffset: [number, number, number] }> {
  const root = new THREE.Group();
  root.name = `${entry.id}_root`;
  const mats = makeMaterials(style);

  switch (style.silhouette) {
    case 'formula_2026':
      buildFormulaBody(root, entry, mats);
      break;
    case 'hypercar_lmh_lmdh':
    case 'lmp_prototype':
      buildPrototypeBody(root, entry, mats, style);
      break;
    case 'gt_mid_engine':
    case 'gt_front_engine':
      buildGtBody(root, entry, mats, style);
      break;
    case 'sandbox_tuk_tuk':
      buildTukTukBody(root, entry, mats, style);
      break;
  }

  const wrapBounds = computePaintWrapBounds(root);
  const avgRadius = (entry.tires.front.radiusM + entry.tires.rear.radiusM) * 0.5;
  const modelOffset: [number, number, number] = [0, Number(-(avgRadius + 0.04).toFixed(3)), 0];

  const exporter = new GLTFExporter();
  const glbBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      root,
      (result) => resolve(result as ArrayBuffer),
      (err) => reject(err),
      { binary: true }
    );
  });

  const targetPath = outFile ?? path.resolve(process.cwd(), 'public', entry.modelPath.replace(/^\//, ''));
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, Buffer.from(glbBuffer));
  return { glbPath: targetPath, wrapBounds, modelOffset };
}
