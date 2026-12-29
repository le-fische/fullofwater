import * as THREE from 'three';
import type { CarSetup, TireCompound } from '../../common/types';

export interface TyreCompoundVisualSpec {
  id: CarSetup['tireCompound'];
  shortLabel: string;
  brand: 'P ZERO' | 'CINTURATO';
  stripeColor: string;
  rubberColorHex: number;
  roughness: number;
  grooved: false | 'inter' | 'wet';
}

export const TYRE_COMPOUND_VISUALS: Readonly<Record<CarSetup['tireCompound'], TyreCompoundVisualSpec>> = {
  slick_soft: {
    id: 'slick_soft',
    shortLabel: 'SOFT',
    brand: 'P ZERO',
    stripeColor: '#ef4444',
    rubberColorHex: 0x161618,
    roughness: 0.78,
    grooved: false,
  },
  slick_medium: {
    id: 'slick_medium',
    shortLabel: 'MED',
    brand: 'P ZERO',
    stripeColor: '#facc15',
    rubberColorHex: 0x18181b,
    roughness: 0.82,
    grooved: false,
  },
  slick_hard: {
    id: 'slick_hard',
    shortLabel: 'HARD',
    brand: 'P ZERO',
    stripeColor: '#f8fafc',
    rubberColorHex: 0x1b1b1f,
    roughness: 0.86,
    grooved: false,
  },
  intermediate: {
    id: 'intermediate',
    shortLabel: 'INTER',
    brand: 'CINTURATO',
    stripeColor: '#22c55e',
    rubberColorHex: 0x141619,
    roughness: 0.68,
    grooved: 'inter',
  },
  wet: {
    id: 'wet',
    shortLabel: 'WET',
    brand: 'CINTURATO',
    stripeColor: '#38bdf8',
    rubberColorHex: 0x11151c,
    roughness: 0.58,
    grooved: 'wet',
  },
};

export function normalizeVisualTireCompound(compound: TireCompound | undefined): CarSetup['tireCompound'] {
  if (
    compound === 'slick_soft' ||
    compound === 'slick_medium' ||
    compound === 'slick_hard' ||
    compound === 'intermediate' ||
    compound === 'wet'
  ) {
    return compound;
  }
  return 'slick_medium';
}

const sidewallMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
const treadMaterialCache = new Map<'inter' | 'wet', THREE.MeshStandardMaterial>();

export type TyreBrandStyle = 'pirelli' | 'michelin';

function buildSidewallTexture(spec: TyreCompoundVisualSpec, brandStyle: TyreBrandStyle = 'pirelli'): THREE.Texture {
  if (typeof document === 'undefined') {
    const col = new THREE.Color(spec.stripeColor);
    const data = new Uint8Array([
      Math.round(col.r * 255),
      Math.round(col.g * 255),
      Math.round(col.b * 255),
      255,
    ]);
    const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Strictly transparent ring canvas outside the compound stripe & lettering
  // so aero wheel covers and original rim faces are never occluded.
  ctx.clearRect(0, 0, size, size);

  // Outer Pirelli/Michelin compound colored stripe arcs (leaving space at top & bottom for brand text)
  const stripeRadius = size * 0.445;
  const stripeWidth = 14;
  ctx.strokeStyle = spec.stripeColor;
  ctx.lineWidth = stripeWidth;
  ctx.lineCap = 'butt';

  const arcPairs: [number, number][] = [
    [-0.36 * Math.PI, -0.09 * Math.PI],
    [0.09 * Math.PI, 0.36 * Math.PI],
    [0.64 * Math.PI, 0.91 * Math.PI],
    [1.09 * Math.PI, 1.36 * Math.PI],
  ];
  for (const [startA, endA] of arcPairs) {
    ctx.beginPath();
    ctx.arc(cx, cy, stripeRadius, startA, endA);
    ctx.stroke();
  }

  // Thin secondary pinstripe around inner rim bead
  ctx.strokeStyle = spec.stripeColor;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.368, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1.0;

  // Curved Pirelli-style brand & compound callouts at 0 and 180 degrees
  const drawArcLabel = (text: string, centerAngle: number, r: number, fontPx: number, color: string) => {
    const charStep = (fontPx * 0.62) / r;
    const totalSpan = charStep * (text.length - 1);
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = `900 ${fontPx}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < text.length; i++) {
      const a = centerAngle - totalSpan * 0.5 + i * charStep;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillText(text[i], 0, 0);
      ctx.restore();
    }
    ctx.restore();
  };

  const primaryBrand = brandStyle === 'michelin' ? 'MICHELIN' : spec.brand;
  const secondaryLabel = brandStyle === 'michelin' ? 'PILOT SPORT' : spec.shortLabel;
  drawArcLabel(primaryBrand, -Math.PI / 2, size * 0.435, 22, '#f8fafc');
  drawArcLabel(spec.shortLabel, Math.PI / 2, size * 0.435, 22, spec.stripeColor);
  drawArcLabel(secondaryLabel, 0, size * 0.398, brandStyle === 'michelin' ? 13 : 15, spec.stripeColor);
  drawArcLabel(spec.shortLabel, Math.PI, size * 0.398, 15, '#e2e8f0');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function buildGroovedTreadTextures(mode: 'inter' | 'wet'): {
  map: THREE.Texture;
  bumpMap: THREE.Texture;
} {
  if (typeof document === 'undefined') {
    const shade = mode === 'wet' ? 22 : 26;
    const map = new THREE.DataTexture(new Uint8Array([shade, shade, shade, 255]), 1, 1, THREE.RGBAFormat);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    const bumpMap = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
    bumpMap.needsUpdate = true;
    return { map, bumpMap };
  }

  const w = 512;
  const h = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = w;
  colorCanvas.height = h;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Base rubber contact blocks
  cCtx.fillStyle = mode === 'wet' ? '#171a21' : '#1b1d23';
  cCtx.fillRect(0, 0, w, h);

  bCtx.fillStyle = '#e5e5e5';
  bCtx.fillRect(0, 0, w, h);

  const stripeColor = mode === 'wet' ? '#07090d' : '#0a0c10';
  const grooveBump = mode === 'wet' ? '#121212' : '#262626';

  // Circumferential evacuation channels along u (cylinder circumference = u, width = v)
  const channelVs = mode === 'wet' ? [0.22, 0.5, 0.78] : [0.33, 0.67];
  const channelH = mode === 'wet' ? 24 : 15;
  for (const vNorm of channelVs) {
    const y = vNorm * h - channelH * 0.5;
    cCtx.fillStyle = stripeColor;
    cCtx.fillRect(0, y, w, channelH);
    bCtx.fillStyle = grooveBump;
    bCtx.fillRect(0, y, w, channelH);
  }

  // Diagonal chevron water-dispersal sipes around the entire circumference
  const numRows = mode === 'wet' ? 26 : 32;
  const stepX = w / numRows;
  const sipeWidth = mode === 'wet' ? 9 : 6;

  cCtx.strokeStyle = stripeColor;
  cCtx.lineWidth = sipeWidth;
  cCtx.lineCap = 'round';
  bCtx.strokeStyle = grooveBump;
  bCtx.lineWidth = sipeWidth;
  bCtx.lineCap = 'round';

  for (let i = -2; i <= numRows + 2; i++) {
    const x0 = i * stepX;
    // Left half chevron
    cCtx.beginPath();
    cCtx.moveTo(x0, 0);
    cCtx.lineTo(x0 + stepX * 1.15, h * 0.46);
    cCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(x0, 0);
    bCtx.lineTo(x0 + stepX * 1.15, h * 0.46);
    bCtx.stroke();

    // Right half mirrored chevron
    cCtx.beginPath();
    cCtx.moveTo(x0, h);
    cCtx.lineTo(x0 + stepX * 1.15, h * 0.54);
    cCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(x0, h);
    bCtx.lineTo(x0 + stepX * 1.15, h * 0.54);
    bCtx.stroke();
  }

  // Subtle colored compound shoulder tracer edge on grooved rain tyres
  const accent = mode === 'wet' ? '#38bdf8' : '#22c55e';
  cCtx.fillStyle = accent;
  cCtx.globalAlpha = 0.35;
  cCtx.fillRect(0, 6, w, 4);
  cCtx.fillRect(0, h - 10, w, 4);
  cCtx.globalAlpha = 1.0;

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.repeat.set(3, 1);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.repeat.set(3, 1);
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

function getSidewallMaterial(
  compound: CarSetup['tireCompound'],
  brandStyle: TyreBrandStyle = 'pirelli'
): THREE.MeshStandardMaterial {
  const cacheKey = `${brandStyle}:${compound}`;
  let mat = sidewallMaterialCache.get(cacheKey);
  if (!mat) {
    const spec = TYRE_COMPOUND_VISUALS[compound];
    mat = new THREE.MeshStandardMaterial({
      name: `Tyre_Sidewall_${brandStyle}_${compound}`,
      map: buildSidewallTexture(spec, brandStyle),
      transparent: true,
      depthWrite: false,
      alphaTest: 0.08,
      roughness: Math.max(0.45, spec.roughness - 0.12),
      metalness: 0.04,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    sidewallMaterialCache.set(cacheKey, mat);
  }
  return mat;
}

function getGroovedTreadMaterial(mode: 'inter' | 'wet'): THREE.MeshStandardMaterial {
  let mat = treadMaterialCache.get(mode);
  if (!mat) {
    const { map, bumpMap } = buildGroovedTreadTextures(mode);
    mat = new THREE.MeshStandardMaterial({
      name: `Tyre_Grooved_Tread_${mode}`,
      map,
      bumpMap,
      bumpScale: mode === 'wet' ? 0.022 : 0.015,
      roughness: mode === 'wet' ? 0.56 : 0.68,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    treadMaterialCache.set(mode, mat);
  }
  return mat;
}

function measureWheelDimensions(
  wheelSpinRoot: THREE.Object3D,
  fallbackRadiusM: number,
  fallbackWidthM: number
): { outerRadius: number; halfWidth: number } {
  wheelSpinRoot.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(wheelSpinRoot.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const box = new THREE.Box3();
  let maxRadius = 0;
  let maxHalfWidth = 0;

  wheelSpinRoot.traverse((child) => {
    if (child.name === 'Tyre_Compound_Overlay' || child.parent?.name === 'Tyre_Compound_Overlay') return;
    if (!(child instanceof THREE.Mesh) || !child.geometry) return;
    const geom = child.geometry as THREE.BufferGeometry;
    if (!geom.boundingBox) geom.computeBoundingBox();
    if (!geom.boundingBox) return;

    box.copy(geom.boundingBox);
    relMat.multiplyMatrices(rootInv, child.matrixWorld);
    box.applyMatrix4(relMat);

    const meshName = child.name.toLowerCase();
    const yHalf = Math.max(Math.abs(box.min.y), Math.abs(box.max.y));
    const zHalf = Math.max(Math.abs(box.min.z), Math.abs(box.max.z));
    const xHalf = Math.max(Math.abs(box.min.x), Math.abs(box.max.x));
    const radial = Math.max(yHalf, zHalf);

    if (radial > 0.22 && radial < 0.55) {
      maxRadius = Math.max(maxRadius, radial);
    }
    if ((meshName.includes('tire') || meshName.includes('tyre') || meshName.includes('tread') || meshName.includes('slick')) && xHalf > 0.08 && xHalf < 0.28) {
      maxHalfWidth = Math.max(maxHalfWidth, xHalf);
    }
  });

  return {
    outerRadius: THREE.MathUtils.clamp(maxRadius || fallbackRadiusM, fallbackRadiusM * 0.85, fallbackRadiusM * 1.15),
    halfWidth: THREE.MathUtils.clamp(
      maxHalfWidth || fallbackWidthM * 0.5,
      fallbackWidthM * 0.36,
      Math.max(fallbackWidthM * 0.6, 0.22)
    ),
  };
}

function getOrCreateOverlayGroup(
  wheelSpinRoot: THREE.Object3D,
  outerRadius: number,
  halfWidth: number,
  isLeftSide: boolean
): THREE.Group {
  let overlay = wheelSpinRoot.getObjectByName('Tyre_Compound_Overlay') as THREE.Group | undefined;
  const cachedSig = overlay?.userData?.tyreDimSig as string | undefined;
  const nextSig = `${outerRadius.toFixed(3)}:${halfWidth.toFixed(3)}:${isLeftSide ? 'L' : 'R'}`;

  if (overlay && cachedSig === nextSig) {
    return overlay;
  }

  if (overlay) {
    overlay.traverse((child) => {
      if (child instanceof THREE.Mesh) child.geometry?.dispose();
    });
    wheelSpinRoot.remove(overlay);
  }

  overlay = new THREE.Group();
  overlay.name = 'Tyre_Compound_Overlay';
  overlay.userData.tyreDimSig = nextSig;

  const innerR = outerRadius * 0.77;
  const outerR = outerRadius * 0.88;
  const sideOffset = halfWidth + 0.0012;

  const ringGeoOuter = new THREE.RingGeometry(innerR, outerR, 48);
  const ringOuter = new THREE.Mesh(ringGeoOuter, getSidewallMaterial('slick_medium'));
  ringOuter.name = 'Tyre_Sidewall_Ring_Outer';
  ringOuter.rotation.y = isLeftSide ? -Math.PI / 2 : Math.PI / 2;
  ringOuter.position.x = isLeftSide ? -sideOffset : sideOffset;
  ringOuter.renderOrder = 3;
  overlay.add(ringOuter);

  const ringGeoInner = new THREE.RingGeometry(innerR, outerR, 48);
  const ringInner = new THREE.Mesh(ringGeoInner, getSidewallMaterial('slick_medium'));
  ringInner.name = 'Tyre_Sidewall_Ring_Inner';
  ringInner.rotation.y = isLeftSide ? Math.PI / 2 : -Math.PI / 2;
  ringInner.position.x = isLeftSide ? sideOffset : -sideOffset;
  ringInner.renderOrder = 3;
  overlay.add(ringInner);

  // Cylindrical grooved rain tread band wrapped seamlessly around the tire crown
  const treadRadius = outerRadius + 0.0022;
  const treadWidth = halfWidth * 2 * 0.86;
  const treadGeo = new THREE.CylinderGeometry(treadRadius, treadRadius, treadWidth, 48, 1, true);
  treadGeo.rotateZ(Math.PI / 2);
  const treadMesh = new THREE.Mesh(treadGeo, getGroovedTreadMaterial('inter'));
  treadMesh.name = 'Tyre_Grooved_Tread_Sleeve';
  treadMesh.visible = false;
  treadMesh.castShadow = true;
  treadMesh.receiveShadow = true;
  overlay.add(treadMesh);

  wheelSpinRoot.add(overlay);
  return overlay;
}

/**
 * Applies compound-specific 3D sidewall lettering/bands (Red Soft, Yellow Med, White Hard,
 * Green Inter, Blue Wet) and grooved rain tread sleeves to a wheel's spin group.
 */
export function applyCompoundToWheelRig(
  wheelSpinRoot: THREE.Object3D,
  compoundInput: TireCompound | undefined,
  isLeftSide: boolean,
  fallbackRadiusM = 0.354,
  fallbackWidthM = 0.32,
  brandStyle: TyreBrandStyle = 'pirelli'
): void {
  const compound = normalizeVisualTireCompound(compoundInput);
  const spec = TYRE_COMPOUND_VISUALS[compound];
  const { outerRadius, halfWidth } = measureWheelDimensions(
    wheelSpinRoot,
    fallbackRadiusM,
    fallbackWidthM
  );
  const overlay = getOrCreateOverlayGroup(wheelSpinRoot, outerRadius, halfWidth, isLeftSide);

  const sidewallMat = getSidewallMaterial(compound, brandStyle);
  const outerRing = overlay.getObjectByName('Tyre_Sidewall_Ring_Outer');
  if (outerRing instanceof THREE.Mesh) outerRing.material = sidewallMat;

  const innerRing = overlay.getObjectByName('Tyre_Sidewall_Ring_Inner');
  if (innerRing instanceof THREE.Mesh) innerRing.material = sidewallMat;

  const treadSleeve = overlay.getObjectByName('Tyre_Grooved_Tread_Sleeve');
  if (treadSleeve instanceof THREE.Mesh) {
    if (spec.grooved === 'inter' || spec.grooved === 'wet') {
      treadSleeve.material = getGroovedTreadMaterial(spec.grooved);
      treadSleeve.visible = true;
    } else {
      treadSleeve.visible = false;
    }
  }

  // Sync underlying rubber roughness softly (preserving original mesh/material slots on rims & calipers)
  wheelSpinRoot.traverse((child) => {
    if (child.name === 'Tyre_Compound_Overlay' || child.parent?.name === 'Tyre_Compound_Overlay') return;
    if (!(child instanceof THREE.Mesh) || !child.material || Array.isArray(child.material)) return;
    const meshName = child.name.toLowerCase();
    const matName = (child.material.name || '').toLowerCase();
    const isRimOrBrake =
      meshName.includes('rim') ||
      meshName.includes('disc') ||
      meshName.includes('caliper') ||
      meshName.includes('hub') ||
      matName.includes('rim') ||
      matName.includes('hub');
    if (isRimOrBrake) return;

    if (
      meshName.includes('tire') ||
      meshName.includes('tyre') ||
      matName.includes('sidewall') ||
      matName.includes('tire')
    ) {
      if (!child.userData.clonedTyreBaseMat) {
        child.material = child.material.clone();
        child.userData.clonedTyreBaseMat = true;
      }
      const stdMat = child.material as THREE.MeshStandardMaterial;
      if (stdMat.isMeshStandardMaterial) {
        stdMat.roughness = spec.roughness;
        stdMat.needsUpdate = true;
      }
    }
  });
}
