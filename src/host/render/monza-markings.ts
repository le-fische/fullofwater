import * as THREE from 'three';
import { monzaPanels } from '../streaming/monza-runoff';

// Rasterise once. The road shader samples the atlas in circuit coordinates,
// keeping paint on the existing banked surface at every mesh LOD.
export function monzaMarkings() {
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  const tile = 1024;
  canvas.width = canvas.height = 2*tile;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const palette = { asphalt:'#484a4c', grass:'#647438', gravel:'#ac9c81',
    green:'#298364', white:'#fcfaf1', red:'#d33a38', yellow:'#e5be58' };
  const bounds: THREE.Vector4[] = [];
  monzaPanels.forEach(({ bounds:[x,z,right,bottom], shapes }, i) => {
    const w = right-x, h = bottom-z;
    bounds.push(new THREE.Vector4(x,z,1/w,1/h));
    ctx.save();
    ctx.translate((i%2)*tile, Math.floor(i/2)*tile);
    ctx.beginPath();
    ctx.rect(2,2,tile-4,tile-4);
    ctx.clip();
    ctx.scale(tile/w,tile/h);
    ctx.translate(-x,-z);
    ctx.lineJoin = 'round';
    for (const {ink, points, width} of shapes) {
      ctx.strokeStyle = ctx.fillStyle = palette[ink];
      ctx.beginPath();
      for (const [px,pz] of points) ctx.lineTo(px,pz);
      if (width) { ctx.lineWidth = width; ctx.stroke(); }
      else ctx.fill();
    }
    ctx.restore();
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, bounds };
}
