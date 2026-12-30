import * as THREE from 'three';

/** Pack immutable render data only. Positions and long, repeating road UVs need float precision. */
export function compactStaticGeometry(geometry: THREE.BufferGeometry): void {
  const normal = geometry.getAttribute('normal');
  if (normal instanceof THREE.BufferAttribute && normal.array instanceof Float32Array) {
    const packed = new Int16Array(normal.array.length);
    for (let i = 0; i < packed.length; ++i) {
      packed[i] = Math.round(32767 * Math.max(-1, Math.min(1, normal.array[i])));
    }
    geometry.setAttribute('normal', new THREE.BufferAttribute(packed, 3, true));
  }
  const color = geometry.getAttribute('color');
  if (color instanceof THREE.BufferAttribute && color.array instanceof Float32Array &&
      color.array.every(c => c >= 0 && c <= 1)) {
    const packed = new Uint8Array(color.array.length);
    for (let i = 0; i < packed.length; ++i) packed[i] = Math.round(color.array[i] * 255);
    geometry.setAttribute('color', new THREE.BufferAttribute(packed, color.itemSize, true));
  }
  if (geometry.index?.array instanceof Uint32Array && geometry.getAttribute('position').count <= 65535) {
    geometry.setIndex(new THREE.Uint16BufferAttribute(geometry.index.array, 1));
  }
}

/** TrackMeshGenerator emits contiguous cross sections. Buckets every triangle by
 * row span so even chunks with pit-lane cutouts (Spa chunk_0 / chunk_3) split cleanly
 * into tight frustum-culled strips without losing triangles or breaking seam normals. */
export function splitRoadStrips(geometry: THREE.BufferGeometry, rowSize = 32): THREE.BufferGeometry[] {
  const index = geometry.index;
  const count = geometry.getAttribute('position').count;
  const rows = Math.floor(count / rowSize);
  const span = 480;
  if (!index || rows <= span + 1 || count % rowSize !== 0) return [geometry];

  const numStrips = Math.ceil((rows - 1) / span);
  const bucketSize = span * rowSize;
  const buckets: number[][] = Array.from({ length: numStrips }, () => []);
  const srcIdx = index.array;

  for (let i = 0; i < srcIdx.length; i += 3) {
    const a = srcIdx[i];
    const b = srcIdx[i + 1];
    const c = srcIdx[i + 2];
    const minV = a < b ? (a < c ? a : c) : (b < c ? b : c);
    const s = Math.min(numStrips - 1, Math.floor(minV / bucketSize));
    buckets[s].push(a, b, c);
  }

  const strips: THREE.BufferGeometry[] = [];
  for (let s = 0; s < numStrips; s++) {
    const tri = buckets[s];
    if (tri.length === 0) continue;

    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = 0; i < tri.length; i++) {
      const v = tri[i];
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    // Keep strip boundaries row-aligned so prepareRoadLod() works even when pit-lane cutouts trim row 0's leading columns.
    minV = Math.floor(minV / rowSize) * rowSize;
    maxV = Math.min(count - 1, Math.ceil((maxV + 1) / rowSize) * rowSize - 1);
    const vertCount = maxV - minV + 1;
    const strip = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      const { itemSize, normalized, array } = attribute;
      const slice = array.subarray(minV * itemSize, (maxV + 1) * itemSize);
      strip.setAttribute(name, new THREE.BufferAttribute(slice, itemSize, normalized));
    }

    const outIdx = vertCount <= 65535 ? new Uint16Array(tri.length) : new Uint32Array(tri.length);
    for (let i = 0; i < tri.length; i++) {
      outIdx[i] = tri[i] - minV;
    }
    strip.setIndex(new THREE.BufferAttribute(outIdx, 1));
    strip.computeBoundingSphere();
    strips.push(strip);
  }

  if (strips.length === 0) return [geometry];
  geometry.dispose();
  return strips;
}

// Spa's road can occupy half of a frame's triangle budget across the valley.
// Keep one resident index buffer and select a range without new uploads.
// Only merge consecutive rows with the same topology, retaining pit cutouts.
export function prepareRoadLod(geometry: THREE.BufferGeometry): void {
  const src = geometry.index?.array;
  const rows = geometry.getAttribute('position').count / 32;
  if (!src || !Number.isInteger(rows) || rows < 8 || rows * 32 > 65535) return;
  const starts = new Uint32Array(rows);
  for (let i = 0; i < src.length; i += 6) {
    const row = Math.floor(src[i] / 32);
    if (row >= rows - 1 || src[i+1] !== src[i]+32 || src[i+2] !== src[i]+1 ||
        src[i+3] !== src[i]+1 || src[i+4] !== src[i]+32 || src[i+5] !== src[i]+33) return;
    starts[row+1] += 6;
  }
  for (let i = 1; i < rows; i++) starts[i] += starts[i-1];
  const reduced: number[] = [];
  for (let r = 0; r < rows-1;) {
    const width = starts[r+1] - starts[r];
    let end = r + 1;
    while (end < rows-1 && end-r < 5 && starts[end+1]-starts[end] === width &&
           src[starts[end]]-32*end === src[starts[r]]-32*r) end++;
    for (let i = starts[r]; i < starts[r+1]; i += 6) {
      const a = src[i], c = a + (end-r)*32;
      reduced.push(a,c,a+1,a+1,c,c+1);
    }
    r = end;
  }
  const indices = new Uint16Array(src.length + reduced.length);
  indices.set(src);
  indices.set(reduced, src.length);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.userData.fullCount = src.length;
  geometry.setDrawRange(0, src.length);
}

export function updateRoadLod(geometry: THREE.BufferGeometry, camera: THREE.Vector3): void {
  const full = geometry.userData.fullCount;
  const sphere = geometry.boundingSphere;
  if (!full || !sphere) return;
  const far = geometry.drawRange.start !== 0;
  const threshold = sphere.radius + (far ? 130 : 165);
  const reduce = sphere.center.distanceToSquared(camera) > threshold * threshold;
  if (reduce !== far) geometry.setDrawRange(reduce ? full : 0, reduce ? geometry.index!.count - full : full);
}
