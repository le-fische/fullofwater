import RAPIER from '@dimforge/rapier3d-compat';
import type { Vector3 } from 'three';

// Build closed boxes with the same yaw, overlaps, height and contact material
// as the individual wall segments. Keep broad-phase bounds local to each run.
const faces = [
  0,2,1, 1,2,3, 4,5,6, 5,7,6, 0,4,2, 2,4,6,
  1,3,5, 3,7,5, 0,1,4, 1,5,4, 2,6,3, 3,6,7,
];

export function buildBarrierStrips(
  world: RAPIER.World, colliders: RAPIER.Collider[], points: Vector3[],
  halfWidth: number, halfHeight: number, centerHeight: number, lengthScale: number,
  friction: number, restitution: number, stride = 1, minLength = 0.6
) {
  const xyz: number[] = [], indices: number[] = [];
  function flush() {
    if (!indices.length) return;
    const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(xyz), new Uint32Array(indices))
      .setFriction(friction).setRestitution(restitution);
    colliders.push(world.createCollider(desc));
    xyz.length = indices.length = 0;
  }
  for (let i=0; i<points.length-1; i+=stride) {
    const a=points[i], b=points[Math.min(i+stride, points.length-1)];
    const length=a.distanceTo(b);
    if (!minLength && length<0.25) continue;
    const halfLength=Math.max(minLength,length)*lengthScale;
    const yaw=Math.atan2(b.x-a.x,b.z-a.z), sin=Math.sin(yaw), cos=Math.cos(yaw);
    const first=xyz.length/3;
    for (let j=0;j<8;j++) {
      const x=j&1 ? halfWidth : -halfWidth, z=j&4 ? halfLength : -halfLength;
      xyz.push((a.x+b.x)*.5+x*cos+z*sin, (a.y+b.y)*.5+centerHeight+(j&2 ? halfHeight : -halfHeight),
        (a.z+b.z)*.5+z*cos-x*sin);
    }
    for (const idx of faces) indices.push(first+idx);
    if (xyz.length >= 24*32) flush();
  }
  flush();
}
