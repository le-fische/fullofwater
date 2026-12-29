import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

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

const WHEELBASE_M = 3.148;
const FRONT_WEIGHT_FRAC = 0.455;
const FRONT_Z = (1 - FRONT_WEIGHT_FRAC) * WHEELBASE_M; // +1.71566 m
const REAR_Z = -FRONT_WEIGHT_FRAC * WHEELBASE_M; // -1.43234 m
const FRONT_HALF_TRACK = 1.62 / 2; // 0.810 m
const REAR_HALF_TRACK = 1.60 / 2; // 0.800 m
const TIRE_RADIUS = 0.355;
const FRONT_TIRE_WIDTH = 0.31;
const REAR_TIRE_WIDTH = 0.34;
const ARCH_RADIUS = 0.402; // 47mm crisp clearance around r=0.355m tires

// Overall 1:1 target bounds: L=5.100m (z: -2.42..+2.68), W=2.000m (x: -1.00..+1.00), H=1.060m (y: 0..1.06)
const Z_REAR = -2.42;
const Z_FRONT = 2.68;

interface SuperEllipseStation {
  z: number;
  cx?: number;
  cy: number;
  rx: number;
  ryTop: number;
  ryBot: number;
  expTop?: number;
  expBot?: number;
  centerDip?: number;
}

function superPow(v: number, e: number): number {
  return Math.sign(v) * Math.pow(Math.abs(v), e);
}

function ensureOutwardWinding(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const idx = geo.getIndex();
  if (!idx) return;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const cross = new THREE.Vector3();
  let vol = 0;
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(pos, idx.getX(i));
    b.fromBufferAttribute(pos, idx.getX(i + 1));
    c.fromBufferAttribute(pos, idx.getX(i + 2));
    cross.crossVectors(b, c);
    vol += a.dot(cross);
  }
  if (vol < 0) {
    const arr = idx.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    idx.needsUpdate = true;
  }
}

function buildLoftedMesh(
  stations: SuperEllipseStation[],
  segments: number,
  name: string,
  mat: THREE.Material
): THREE.Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const ringCount = stations.length;
  const zMin = stations[0].z;
  const zMax = stations[ringCount - 1].z;
  const zSpan = Math.max(0.001, zMax - zMin);

  for (let i = 0; i < ringCount; i++) {
    const s = stations[i];
    const cx = s.cx ?? 0;
    const expTop = 2 / (s.expTop ?? 2.3);
    const expBot = 2 / (s.expBot ?? 3.0);
    const vCoord = (s.z - zMin) / zSpan;

    for (let j = 0; j <= segments; j++) {
      const t = (j / segments) * Math.PI * 2;
      const cosT = Math.cos(t);
      const sinT = Math.sin(t);
      const ry = sinT >= 0 ? s.ryTop : s.ryBot;
      const exp = sinT >= 0 ? expTop : expBot;
      const xLocal = superPow(cosT, exp) * s.rx;
      let yLocal = superPow(sinT, exp) * ry;

      if (sinT > 0 && s.centerDip) {
        const centerFrac = Math.max(0, 1 - Math.abs(cosT) * 1.45);
        yLocal -= s.centerDip * centerFrac * centerFrac * Math.pow(sinT, 0.7);
      }
      positions.push(cx + xLocal, s.cy + yLocal, s.z);
      uvs.push(j / segments, vCoord);
    }
  }

  const stride = segments + 1;
  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const sRear = stations[0];
  const rearCenterIdx = positions.length / 3;
  positions.push(sRear.cx ?? 0, sRear.cy, sRear.z);
  uvs.push(0.5, 0);
  for (let j = 0; j < segments; j++) indices.push(rearCenterIdx, j, j + 1);

  const sFront = stations[ringCount - 1];
  const frontCenterIdx = positions.length / 3;
  positions.push(sFront.cx ?? 0, sFront.cy, sFront.z);
  uvs.push(0.5, 1);
  const base = (ringCount - 1) * stride;
  for (let j = 0; j < segments; j++) indices.push(frontCenterIdx, base + j + 1, base + j);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  ensureOutwardWinding(geo);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  return mesh;
}

/**
 * Builds the continuous sculpted side fender + sidepod silhouette with TRUE circular wheel-arch
 * cutouts (r = ARCH_RADIUS) so the 710mm Michelin tires sit cleanly inside real open wheel wells.
 */
function buildSideBodyShape(): THREE.Shape {
  const s = new THREE.Shape();
  // Trace in (z, y) coordinates; rotateY(-PI/2) maps shape +X -> world +Z, shape +Y -> world +Y
  const yFloor = 0.145;
  const archR = ARCH_RADIUS;
  const archCy = TIRE_RADIUS;
  const sinDrop = (yFloor - archCy) / archR; // negative
  const aLow = Math.asin(Math.max(-1, Math.min(1, sinDrop))); // angle where arch meets floor

  // Start at rear bottom corner (z = -2.36)
  s.moveTo(-2.36, yFloor);
  // Up rear bumper edge
  s.lineTo(-2.38, 0.44);
  s.quadraticCurveTo(-2.34, 0.62, -2.08, 0.72);
  // Over rear wheel arch haunch crown (y peaks at ~0.82m cleanly above 0.76m arch lip!)
  s.quadraticCurveTo(REAR_Z - 0.10, 0.825, REAR_Z + 0.44, 0.785);
  // Smooth drop into lower sidepod deck / shoulder line
  s.bezierCurveTo(-0.78, 0.74, -0.58, 0.60, -0.30, 0.57);
  // Sidepod beltline forward to A-pillar / front fender rise
  s.lineTo(0.84, 0.56);
  s.bezierCurveTo(1.06, 0.58, 1.24, 0.76, FRONT_Z - 0.18, 0.80);
  // Front fender crown peaking cleanly above 0.757m front arch lip!
  s.quadraticCurveTo(FRONT_Z + 0.22, 0.79, 2.22, 0.62);
  // Down sculpted front fender nose toward headlight & splitter
  s.quadraticCurveTo(2.48, 0.46, 2.60, 0.25);
  s.lineTo(2.58, yFloor);

  // Return along floor with TRUE circular FRONT wheel-arch cutout (front -> rear)
  const fStartX = FRONT_Z + Math.cos(aLow) * archR;
  s.lineTo(fStartX, yFloor);
  s.absarc(FRONT_Z, archCy, archR, aLow, Math.PI - aLow, false);

  // Middle sill bottom connecting front wheel well to rear wheel well
  const rEndX = REAR_Z + Math.cos(aLow) * archR;
  s.lineTo(rEndX, yFloor);

  // TRUE circular REAR wheel-arch cutout (front -> rear)
  s.absarc(REAR_Z, archCy, archR, aLow, Math.PI - aLow, false);

  s.lineTo(-2.36, yFloor);
  s.closePath();
  return s;
}

/**
 * Curved wraparound windshield sheet spanning cleanly from front cowl (z=0.98, y=0.52)
 * up to canopy header (z=0.48, y=0.95) with zero horizontal protrusion into the cockpit.
 */
function buildCurvedWindshield(name: string, mat: THREE.Material): THREE.Mesh {
  const segU = 18;
  const segV = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV; // 0 = cowl bottom, 1 = roof header
    const halfW = THREE.MathUtils.lerp(0.455, 0.375, v);
    const yBase = THREE.MathUtils.lerp(0.48, 0.955, Math.pow(v, 0.95));
    const zBase = THREE.MathUtils.lerp(0.96, 0.48, v);
    const bowZ = THREE.MathUtils.lerp(0.11, 0.06, v);

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU; // 0..1 across X
      const xn = u * 2 - 1; // -1..+1
      const x = xn * halfW;
      const curve = 1 - xn * xn;
      const z = zBase + bowZ * curve;
      const y = yBase + 0.03 * curve;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = (iv + 1) * stride + iu;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  return mesh;
}

/**
 * Generates an extruded inverted airfoil-section rear wing along X.
 */
function buildAirfoilWing(
  chord: number,
  thickness: number,
  span: number,
  camber: number,
  name: string,
  mat: THREE.Material
): THREE.Mesh {
  const shape = new THREE.Shape();
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const x = (0.5 - u) * chord;
    const yt =
      5 *
      thickness *
      (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * u * u * u * u);
    const yc = -camber * Math.sin(Math.PI * u);
    const y = yc + yt;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = steps - 1; i >= 0; i--) {
    const u = i / steps;
    const x = (0.5 - u) * chord;
    const yt =
      5 *
      thickness *
      (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * u * u * u * u);
    const yc = -camber * Math.sin(Math.PI * u);
    shape.lineTo(x, yc - yt * 0.85);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: span,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.005,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.translate(0, 0, -span / 2);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  return mesh;
}

function makeRoundedTireGeometry(radius: number, width: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const rInner = radius * 0.65;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rInner, -hw + 0.012),
    new THREE.Vector2(radius * 0.84, -hw),
    new THREE.Vector2(radius * 0.94, -hw + 0.006),
    new THREE.Vector2(radius * 0.985, -hw + 0.022),
    new THREE.Vector2(radius, -hw + 0.048),
    new THREE.Vector2(radius, hw - 0.048),
    new THREE.Vector2(radius * 0.985, hw - 0.022),
    new THREE.Vector2(radius * 0.94, hw - 0.006),
    new THREE.Vector2(radius * 0.84, hw),
    new THREE.Vector2(rInner, hw - 0.012),
    new THREE.Vector2(rInner, -hw + 0.012),
  ];
  const geo = new THREE.LatheGeometry(pts, 36);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

interface P963Mats {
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
  rainLight: THREE.MeshStandardMaterial;
  tire: THREE.MeshStandardMaterial;
  rim: THREE.MeshStandardMaterial;
  disc: THREE.MeshStandardMaterial;
  caliper: THREE.MeshStandardMaterial;
  centerlock: THREE.MeshStandardMaterial;
}

function makeMaterials(): P963Mats {
  return {
    paint: new THREE.MeshStandardMaterial({
      name: 'chassis_paint',
      color: 0xf8fafc,
      roughness: 0.22,
      metalness: 0.24,
    }),
    aero: new THREE.MeshStandardMaterial({
      name: 'carbon_aero',
      color: 0x151518,
      roughness: 0.42,
      metalness: 0.32,
    }),
    endplate: new THREE.MeshStandardMaterial({
      name: 'endplate_accent',
      color: 0xdc2626,
      roughness: 0.28,
      metalness: 0.26,
    }),
    glass: new THREE.MeshStandardMaterial({
      name: 'cabin_glass',
      color: 0x0b1220,
      roughness: 0.06,
      metalness: 0.14,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
    }),
    headlightHousing: new THREE.MeshStandardMaterial({
      name: 'headlight_housing_mat',
      color: 0x09090b,
      roughness: 0.28,
      metalness: 0.72,
    }),
    headlightGlass: new THREE.MeshStandardMaterial({
      name: 'glass_lights_front',
      color: 0xe0f2fe,
      roughness: 0.05,
      transparent: true,
      opacity: 0.2,
    }),
    headlightEmissive: new THREE.MeshStandardMaterial({
      name: 'headlight_emissive',
      color: 0xffffff,
      emissive: 0xe0f2fe,
      emissiveIntensity: 1.8,
    }),
    taillightHousing: new THREE.MeshStandardMaterial({
      name: 'taillight_housing_mat',
      color: 0x09090b,
      roughness: 0.28,
      metalness: 0.75,
    }),
    taillightGlass: new THREE.MeshStandardMaterial({
      name: 'glass_lights_rear',
      color: 0x7f1d1d,
      roughness: 0.08,
      transparent: true,
      opacity: 0.3,
    }),
    taillightStrip: new THREE.MeshStandardMaterial({
      name: 'taillight_emissive',
      color: 0xdc2626,
      emissive: 0xff1e1e,
      emissiveIntensity: 1.75,
    }),
    taillightBrake: new THREE.MeshStandardMaterial({
      name: 'taillight_brake_emissive',
      color: 0x991b1b,
      emissive: 0xff0000,
      emissiveIntensity: 0.4,
    }),
    rainLight: new THREE.MeshStandardMaterial({
      name: 'p963_rain_light_mat',
      color: 0x991b1b,
      emissive: 0xff0000,
      emissiveIntensity: 0.35,
      roughness: 0.14,
    }),
    tire: new THREE.MeshStandardMaterial({
      name: 'tire_rubber',
      color: 0x161618,
      roughness: 0.84,
      metalness: 0.04,
    }),
    rim: new THREE.MeshStandardMaterial({
      name: 'wheel_rim',
      color: 0x18181b,
      roughness: 0.28,
      metalness: 0.85,
    }),
    disc: new THREE.MeshStandardMaterial({
      name: 'brake_disc',
      color: 0x52525b,
      roughness: 0.38,
      metalness: 0.88,
    }),
    caliper: new THREE.MeshStandardMaterial({
      name: 'brake_caliper',
      color: 0xeab308,
      roughness: 0.3,
      metalness: 0.28,
    }),
    centerlock: new THREE.MeshStandardMaterial({
      name: 'centerlock_nut',
      color: 0xdc2626,
      roughness: 0.24,
      metalness: 0.8,
    }),
  };
}

function buildWheelNode(
  label: 'FL' | 'FR' | 'RL' | 'RR',
  x: number,
  y: number,
  z: number,
  radius: number,
  width: number,
  mats: P963Mats
): THREE.Group {
  const wheelNode = new THREE.Group();
  wheelNode.name = `Wheel_Node_${label}`;
  wheelNode.position.set(x, y, z);

  const isRight = label.endsWith('R');
  const sideSign = isRight ? 1 : -1;

  // Fixed 6-piston endurance monoblock caliper
  const caliper = new THREE.Mesh(
    new THREE.BoxGeometry(0.09, radius * 0.44, radius * 0.31),
    mats.caliper
  );
  caliper.name = `caliper_${label.toLowerCase()}`;
  caliper.position.set(
    -sideSign * (width * 0.16),
    0.025,
    label.startsWith('F') ? -radius * 0.42 : radius * 0.42
  );
  wheelNode.add(caliper);

  // Spinning assembly centered at (0, 0, 0)
  const spinNode = new THREE.Group();
  spinNode.name = `Spin_Node_${label}`;

  const tireMesh = new THREE.Mesh(makeRoundedTireGeometry(radius, width), mats.tire);
  tireMesh.name = `tire_${label.toLowerCase()}`;
  spinNode.add(tireMesh);

  const rimR = radius * 0.65;
  const barrelGeo = new THREE.CylinderGeometry(rimR, rimR, width * 0.86, 28, 1, true);
  barrelGeo.rotateZ(Math.PI / 2);
  const barrel = new THREE.Mesh(barrelGeo, mats.rim);
  barrel.name = `rim_${label.toLowerCase()}`;
  spinNode.add(barrel);

  const innerHubGeo = new THREE.CylinderGeometry(rimR * 0.96, rimR * 0.96, width * 0.22, 24);
  innerHubGeo.rotateZ(Math.PI / 2);
  const innerHub = new THREE.Mesh(innerHubGeo, mats.rim);
  innerHub.name = `rim_hub_${label.toLowerCase()}`;
  innerHub.position.set(-sideSign * (width * 0.12), 0, 0);
  spinNode.add(innerHub);

  // 5 Y-spoke (10 split spokes) forged magnesium-style spokes
  for (let s = 0; s < 5; s++) {
    const baseAngle = (s * Math.PI * 2) / 5;
    for (const spread of [-0.17, 0.17]) {
      const spoke = new THREE.Mesh(
        new THREE.BoxGeometry(0.022, rimR * 0.96, 0.032),
        mats.rim
      );
      spoke.name = `rim_spoke_${label.toLowerCase()}_${s}_${spread > 0 ? 'a' : 'b'}`;
      const a = baseAngle + spread * 0.65;
      const rMid = rimR * 0.48;
      spoke.position.set(
        sideSign * (width * 0.36),
        Math.cos(a) * rMid,
        Math.sin(a) * rMid
      );
      spoke.rotation.x = -(baseAngle + spread * 1.1);
      spinNode.add(spoke);
    }
  }

  const lipGeo = new THREE.TorusGeometry(rimR * 0.97, 0.016, 8, 32);
  lipGeo.rotateY(Math.PI / 2);
  const lip = new THREE.Mesh(lipGeo, mats.rim);
  lip.name = `rim_lip_${label.toLowerCase()}`;
  lip.position.set(sideSign * (width * 0.40), 0, 0);
  spinNode.add(lip);

  const nutGeo = new THREE.CylinderGeometry(0.052, 0.064, 0.055, 6);
  nutGeo.rotateZ(Math.PI / 2);
  const nut = new THREE.Mesh(nutGeo, mats.centerlock);
  nut.name = `centerlock_${label.toLowerCase()}`;
  nut.position.set(sideSign * (width * 0.39), 0, 0);
  spinNode.add(nut);

  const discGeo = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, 0.034, 24);
  discGeo.rotateZ(Math.PI / 2);
  const disc = new THREE.Mesh(discGeo, mats.disc);
  disc.name = `disc_${label.toLowerCase()}`;
  disc.position.set(-sideSign * (width * 0.14), 0, 0);
  spinNode.add(disc);

  wheelNode.add(spinNode);
  return wheelNode;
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
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

export async function buildPorsche963Glb(outPath?: string): Promise<string> {
  const root = new THREE.Group();
  root.name = 'porsche_963_lmdh_root';
  const mats = makeMaterials();

  // =========================================================================
  // 1. UNDERBODY: Twin-Tunnel Carbon Splitter, Flat Floor & Venturi Diffuser
  // =========================================================================
  const splitterShape = new THREE.Shape();
  splitterShape.moveTo(-0.975, 2.02);
  splitterShape.lineTo(-0.982, 2.40);
  splitterShape.quadraticCurveTo(-0.95, 2.655, -0.52, 2.67);
  splitterShape.lineTo(0.52, 2.67);
  splitterShape.quadraticCurveTo(0.95, 2.655, 0.982, 2.40);
  splitterShape.lineTo(0.975, 2.02);
  splitterShape.closePath();
  const splitterGeo = new THREE.ExtrudeGeometry(splitterShape, {
    depth: 0.042,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  splitterGeo.rotateX(Math.PI / 2);
  splitterGeo.computeVertexNormals();
  const splitter = new THREE.Mesh(splitterGeo, mats.aero);
  splitter.name = 'aero_parts_splitter';
  splitter.position.y = 0.11;
  root.add(splitter);

  // Full carbon underfloor skirt between front and rear axles (narrowed at wheel wells!)
  addBox(root, 'aero_parts_floor', 1.18, 0.065, 4.44, 0, 0.105, -0.02, mats.aero);
  addBox(root, 'aero_parts_floor_sills', 1.94, 0.048, 2.34, 0, 0.105, 0.14, mats.aero);
  // Rear Venturi diffuser housing + 4 vertical strakes
  addBox(root, 'aero_parts_diffuser', 1.62, 0.21, 0.62, 0, 0.195, -2.10, mats.aero, 0.20);
  for (const sx of [-0.60, -0.22, 0.22, 0.60]) {
    addBox(root, `aero_parts_diffuser_strake_${sx.toFixed(2)}`, 0.024, 0.19, 0.56, sx, 0.175, -2.12, mats.aero, 0.14);
  }

  // =========================================================================
  // 2. SUNKEN CENTER NOSE, INNER MONOCOQUE & RECESSED WHEEL-WELL LINERS
  // =========================================================================
  root.add(
    buildLoftedMesh(
      [
        { z: 0.62, cy: 0.34, rx: 0.55, ryTop: 0.22, ryBot: 0.20, expTop: 2.8, expBot: 4.0 },
        { z: 1.05, cy: 0.32, rx: 0.54, ryTop: 0.20, ryBot: 0.18, expTop: 2.6, expBot: 4.0, centerDip: 0.028 },
        { z: 1.55, cy: 0.28, rx: 0.52, ryTop: 0.17, ryBot: 0.15, expTop: 2.5, expBot: 3.8, centerDip: 0.04 },
        { z: 2.08, cy: 0.23, rx: 0.49, ryTop: 0.14, ryBot: 0.12, expTop: 2.5, expBot: 3.8, centerDip: 0.036 },
        { z: 2.48, cy: 0.185, rx: 0.45, ryTop: 0.10, ryBot: 0.075, expTop: 2.3, expBot: 3.4, centerDip: 0.018 },
        { z: 2.65, cy: 0.155, rx: 0.34, ryTop: 0.055, ryBot: 0.045, expTop: 2.2, expBot: 3.0 },
      ],
      28,
      'hood_paint_center',
      mats.paint
    )
  );

  // Dark central recessed cockpit floor tub + inner wheel-well walls (stay strictly inside tires!)
  addBox(root, 'aero_parts_cockpit_interior', 0.90, 0.26, 1.56, 0, 0.29, 0.12, mats.headlightHousing);
  addBox(root, 'aero_parts_inner_tub_f', 1.12, 0.44, 0.92, 0, 0.34, FRONT_Z, mats.headlightHousing);
  addBox(root, 'aero_parts_inner_tub_r', 1.10, 0.46, 0.94, 0, 0.36, REAR_Z, mats.headlightHousing);
  // Lower central under-deck bridge strictly between inner wheel-well walls (width 1.10m)
  addBox(root, 'chassis_paint_side_skirts', 1.08, 0.22, 4.40, 0, 0.24, -0.05, mats.paint);

  // =========================================================================
  // 3. SCULPTED CONTINUOUS SIDE FENDERS & SIDEPODS WITH TRUE WHEEL-ARCH CUTOUTS
  // =========================================================================
  const sideBodyShape = buildSideBodyShape();
  // Core thickness 0.36m + bevel 0.035m each side = 0.43m total, centered at |x| = 0.775m
  // -> outer face sits at |x| = 0.990m (flush over 0.97m tires!), inner edge sits at |x| = 0.560m (meets tub!)
  const sideGeo = new THREE.ExtrudeGeometry(sideBodyShape, {
    depth: 0.36,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.022,
    bevelSegments: 3,
    curveSegments: 24,
  });
  sideGeo.translate(0, 0, -0.18);
  sideGeo.rotateY(-Math.PI / 2);
  sideGeo.computeVertexNormals();

  for (const s of [-1, 1] as const) {
    const side = s > 0 ? 'l' : 'r';

    const fenderMesh = new THREE.Mesh(sideGeo, mats.paint);
    fenderMesh.name = `chassis_paint_fender_f_${side}`;
    fenderMesh.position.x = s * 0.775;
    root.add(fenderMesh);

    // Subtle flush dark wheel-arch louver vents embedded right on top of the front & rear fender crowns
    addBox(root, `aero_parts_louvre_f_${side}`, 0.24, 0.012, 0.34, s * 0.77, 0.798, FRONT_Z + 0.04, mats.aero, 0.08);
    addBox(root, `aero_parts_louvre_r_${side}`, 0.24, 0.012, 0.28, s * 0.77, 0.818, REAR_Z + 0.04, mats.aero, -0.05);

    // Front dive-plane canard + lower carbon rocker skirt
    addBox(root, `aero_parts_canard_${side}`, 0.11, 0.016, 0.34, s * 0.935, 0.23, 2.34, mats.aero, 0.12, s * 0.14, s * -0.10);
    addBox(root, `aero_parts_skirt_${side}`, 0.045, 0.042, 2.28, s * 0.97, 0.115, 0.14, mats.aero);

    // Recessed sidepod radiator intake mouth (dark cavity behind front fender)
    addBox(root, `aero_parts_intake_${side}`, 0.26, 0.22, 0.06, s * 0.76, 0.36, 0.96, mats.headlightHousing);

    // Stalk wing mirrors
    addBox(root, `aero_parts_mirror_stalk_${side}`, 0.18, 0.02, 0.042, s * 0.62, 0.68, 0.56, mats.aero, 0, 0, s * 0.28);
    addBox(root, `aero_parts_mirror_${side}`, 0.13, 0.064, 0.15, s * 0.72, 0.72, 0.54, mats.aero);

    // Front recessed headlight pocket + authentic 4-point Porsche LED Matrix DRLs
    const hx = s * 0.76;
    const hz = 2.42;
    addBox(root, `headlight_housing_${side}`, 0.27, 0.11, 0.14, hx, 0.42, hz, mats.headlightHousing, 0.42);
    const drlGroup = new THREE.Group();
    drlGroup.name = `headlight_emissive_${side}`;
    drlGroup.position.set(hx, 0.435, hz + 0.055);
    drlGroup.rotation.x = 0.42;
    for (const [ox, oy] of [
      [-0.068, 0.022],
      [0.068, 0.022],
      [-0.066, -0.022],
      [0.066, -0.022],
    ]) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.02, 0.02), mats.headlightEmissive);
      pod.name = `headlight_emissive_${side}_pt`;
      pod.position.set(ox, oy, 0);
      drlGroup.add(pod);
    }
    root.add(drlGroup);
    addBox(root, `headlight_glass_${side}`, 0.28, 0.11, 0.018, hx, 0.44, hz + 0.075, mats.headlightGlass, 0.42);
  }

  // =========================================================================
  // 4. FIGHTER-JET TEARDROP CLOSED CANOPY, CURVED WINDSHIELD & SIDE WINDOWS
  // =========================================================================
  root.add(
    buildLoftedMesh(
      [
        { z: -0.92, cy: 0.82, rx: 0.36, ryTop: 0.14, ryBot: 0.04, expTop: 2.2, expBot: 4.0 },
        { z: -0.46, cy: 0.94, rx: 0.42, ryTop: 0.095, ryBot: 0.025, expTop: 2.2, expBot: 4.0 },
        { z: -0.05, cy: 0.985, rx: 0.43, ryTop: 0.07, ryBot: 0.02, expTop: 2.3, expBot: 4.0 },
        { z: 0.32, cy: 0.975, rx: 0.41, ryTop: 0.06, ryBot: 0.018, expTop: 2.3, expBot: 4.0 },
        { z: 0.52, cy: 0.945, rx: 0.38, ryTop: 0.045, ryBot: 0.015, expTop: 2.4, expBot: 4.0 },
      ],
      24,
      'chassis_paint_canopy_roof',
      mats.paint
    )
  );

  // Center roof airbox intake scoop (peaks at y = 1.06 m exact 1:1 height!)
  root.add(
    buildLoftedMesh(
      [
        { z: -0.98, cy: 0.93, rx: 0.11, ryTop: 0.09, ryBot: 0.06, expTop: 2.4, expBot: 3.0 },
        { z: -0.42, cy: 0.97, rx: 0.13, ryTop: 0.09, ryBot: 0.06, expTop: 2.4, expBot: 3.0 },
        { z: -0.16, cy: 0.97, rx: 0.12, ryTop: 0.085, ryBot: 0.05, expTop: 2.6, expBot: 3.0 },
      ],
      16,
      'aero_parts_roof_scoop',
      mats.aero
    )
  );

  // Slim structural A/B pillars + central vertical endurance wiper
  for (const s of [-1, 1] as const) {
    const side = s > 0 ? 'l' : 'r';
    addBox(root, `aero_parts_pillar_a_${side}`, 0.038, 0.58, 0.052, s * 0.415, 0.725, 0.71, mats.aero, -0.84, 0, s * 0.16);
    addBox(root, `aero_parts_pillar_b_${side}`, 0.058, 0.42, 0.22, s * 0.43, 0.72, -0.44, mats.aero);
  }
  addBox(root, 'aero_parts_wiper', 0.014, 0.46, 0.02, 0.0, 0.735, 0.80, mats.aero, -0.86);

  // Properly swept curved wraparound windshield (ZERO horizontal bar in Cockpit Cam!)
  root.add(buildCurvedWindshield('glass_windshield', mats.glass));

  // Flush tinted side canopy windows spanning A-pillar to B-pillar cleanly
  const sideGlassShape = new THREE.Shape();
  sideGlassShape.moveTo(-0.44, 0.56);
  sideGlassShape.lineTo(0.76, 0.56);
  sideGlassShape.lineTo(0.46, 0.93);
  sideGlassShape.lineTo(-0.44, 0.93);
  sideGlassShape.closePath();
  const sideGlassGeo = new THREE.ExtrudeGeometry(sideGlassShape, { depth: 0.018, bevelEnabled: false });
  sideGlassGeo.translate(0, 0, -0.009);
  sideGlassGeo.rotateY(-Math.PI / 2);
  sideGlassGeo.computeVertexNormals();
  const sideGlassL = new THREE.Mesh(sideGlassGeo, mats.glass);
  sideGlassL.name = 'glass_side_l';
  sideGlassL.position.x = 0.435;
  root.add(sideGlassL);
  const sideGlassR = new THREE.Mesh(sideGlassGeo, mats.glass);
  sideGlassR.name = 'glass_side_r';
  sideGlassR.position.x = -0.435;
  root.add(sideGlassR);

  // =========================================================================
  // 5. TAPERED ENGINE COVER, DORSAL SHARK FIN & TOP EXHAUSTS
  // =========================================================================
  root.add(
    buildLoftedMesh(
      [
        { z: -2.38, cy: 0.46, rx: 0.44, ryTop: 0.15, ryBot: 0.16, expTop: 2.6, expBot: 3.4 },
        { z: -1.86, cy: 0.52, rx: 0.48, ryTop: 0.21, ryBot: 0.18, expTop: 2.5, expBot: 3.6 },
        { z: -1.24, cy: 0.58, rx: 0.47, ryTop: 0.27, ryBot: 0.20, expTop: 2.4, expBot: 3.6 },
        { z: -0.68, cy: 0.62, rx: 0.44, ryTop: 0.30, ryBot: 0.20, expTop: 2.3, expBot: 3.8 },
      ],
      22,
      'chassis_paint_engine_cover',
      mats.paint
    )
  );

  // Tall FIA LMDh dorsal shark fin stretching from canopy scoop back toward the rear wing
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.56, 0.90);
  finShape.lineTo(-0.56, 1.00);
  finShape.lineTo(-2.12, 0.98);
  finShape.lineTo(-2.22, 0.60);
  finShape.lineTo(-0.56, 0.60);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 1,
  });
  finGeo.translate(0, 0, -0.013);
  finGeo.rotateY(-Math.PI / 2);
  finGeo.computeVertexNormals();
  const sharkFin = new THREE.Mesh(finGeo, mats.paint);
  sharkFin.name = 'chassis_paint_sharkfin';
  root.add(sharkFin);

  for (const s of [-1, 1] as const) {
    const exGeo = new THREE.CylinderGeometry(0.044, 0.044, 0.14, 16);
    exGeo.rotateX(Math.PI * 0.42);
    const ex = new THREE.Mesh(exGeo, mats.disc);
    ex.name = `aero_parts_exhaust_${s > 0 ? 'l' : 'r'}`;
    ex.position.set(s * 0.20, 0.72, -1.60);
    root.add(ex);
  }

  // =========================================================================
  // 6. SWAN-NECK REAR WING & SCULPTED ENDPLATES (width 1.88 m)
  // =========================================================================
  const rearWing = buildAirfoilWing(0.38, 0.055, 1.88, 0.032, 'aero_parts_rear_wing_main', mats.aero);
  rearWing.position.set(0, 0.96, -2.18);
  rearWing.rotation.x = -0.10;
  root.add(rearWing);

  for (const s of [-1, 1] as const) {
    const side = s > 0 ? 'l' : 'r';
    const pylonShape = new THREE.Shape();
    pylonShape.moveTo(-1.90, 0.56);
    pylonShape.lineTo(-1.96, 1.03);
    pylonShape.lineTo(-2.14, 1.02);
    pylonShape.lineTo(-2.06, 0.56);
    pylonShape.closePath();
    const pylonGeo = new THREE.ExtrudeGeometry(pylonShape, { depth: 0.028, bevelEnabled: false });
    pylonGeo.translate(0, 0, -0.014);
    pylonGeo.rotateY(-Math.PI / 2);
    pylonGeo.computeVertexNormals();
    const pylon = new THREE.Mesh(pylonGeo, mats.aero);
    pylon.name = `aero_parts_wing_pylon_${side}`;
    pylon.position.x = s * 0.30;
    root.add(pylon);

    const epShape = new THREE.Shape();
    epShape.moveTo(-1.94, 1.05);
    epShape.lineTo(-2.40, 1.05);
    epShape.lineTo(-2.40, 0.72);
    epShape.lineTo(-2.22, 0.66);
    epShape.lineTo(-1.96, 0.80);
    epShape.closePath();
    const epGeo = new THREE.ExtrudeGeometry(epShape, {
      depth: 0.028,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 1,
    });
    epGeo.translate(0, 0, -0.014);
    epGeo.rotateY(-Math.PI / 2);
    epGeo.computeVertexNormals();
    const ep = new THREE.Mesh(epGeo, mats.endplate);
    ep.name = `endplate_${side}`;
    ep.position.x = s * 0.96;
    root.add(ep);
  }

  // =========================================================================
  // 7. SIGNATURE PORSCHE FULL-WIDTH LED LIGHTBAR + FIA RAIN/HARVEST LED
  // =========================================================================
  addBox(root, 'taillight_housing', 1.76, 0.085, 0.08, 0, 0.49, -2.385, mats.taillightHousing);
  addBox(root, 'taillight_strip_emissive', 1.68, 0.026, 0.02, 0, 0.505, -2.418, mats.taillightStrip);
  addBox(root, 'taillight_brake_emissive_l', 0.34, 0.028, 0.02, 0.54, 0.47, -2.418, mats.taillightBrake);
  addBox(root, 'taillight_brake_emissive_r', 0.34, 0.028, 0.02, -0.54, 0.47, -2.418, mats.taillightBrake);
  addBox(root, 'taillight_main_glass', 1.72, 0.072, 0.014, 0, 0.49, -2.42, mats.taillightGlass);
  addBox(root, 'p963_rain_light_emissive', 0.055, 0.145, 0.024, 0, 0.36, -2.412, mats.rainLight);

  // =========================================================================
  // 8. 18-INCH FORGED CENTERLOCK WHEELS (Group_Dynamics)
  // =========================================================================
  const dyn = new THREE.Group();
  dyn.name = 'Group_Dynamics';
  dyn.add(
    buildWheelNode('FL', -FRONT_HALF_TRACK, TIRE_RADIUS, FRONT_Z, TIRE_RADIUS, FRONT_TIRE_WIDTH, mats),
    buildWheelNode('FR', FRONT_HALF_TRACK, TIRE_RADIUS, FRONT_Z, TIRE_RADIUS, FRONT_TIRE_WIDTH, mats),
    buildWheelNode('RL', -REAR_HALF_TRACK, TIRE_RADIUS, REAR_Z, TIRE_RADIUS, REAR_TIRE_WIDTH, mats),
    buildWheelNode('RR', REAR_HALF_TRACK, TIRE_RADIUS, REAR_Z, TIRE_RADIUS, REAR_TIRE_WIDTH, mats)
  );
  root.add(dyn);

  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const pos = obj.geometry.getAttribute('position');
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      box.expandByPoint(v);
    }
  });
  const size = new THREE.Vector3();
  box.getSize(size);
  console.log(
    `[build-p963-glb] Bounds min=(${box.min.x.toFixed(3)}, ${box.min.y.toFixed(3)}, ${box.min.z.toFixed(3)}) ` +
      `max=(${box.max.x.toFixed(3)}, ${box.max.y.toFixed(3)}, ${box.max.z.toFixed(3)}) ` +
      `size=(W=${size.x.toFixed(3)}m, H=${size.y.toFixed(3)}m, L=${size.z.toFixed(3)}m)`
  );
  console.log(`[build-p963-glb] Targets: Z=[${Z_REAR}, ${Z_FRONT}] (L=5.10m), W=2.00m, H=1.06m`);

  const targetPath = outPath ?? path.resolve(process.cwd(), 'public/assets/cars/porsche_963_lmdh/model.glb');
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });

  const exporter = new GLTFExporter();
  const glbBuffer = await new Promise<Buffer>((resolve, reject) => {
    exporter.parse(
      root,
      (res) => {
        if (res instanceof ArrayBuffer) resolve(Buffer.from(res));
        else reject(new Error('Expected binary GLB ArrayBuffer from GLTFExporter'));
      },
      (err) => reject(err),
      { binary: true, onlyVisible: true }
    );
  });

  fs.writeFileSync(targetPath, glbBuffer);
  console.log(`[build-p963-glb] Wrote ${targetPath} (${(glbBuffer.byteLength / 1024).toFixed(1)} KB)`);
  return targetPath;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildPorsche963Glb().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
