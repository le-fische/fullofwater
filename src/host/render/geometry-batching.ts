import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface MergeStaticGroupOptions {
  skip?: Set<THREE.Object3D>;
  namePrefix?: string;
}

interface StaticMeshBucket {
  material: THREE.Material;
  receiveShadow: boolean;
  castShadow: boolean;
  meshes: THREE.Mesh[];
}

/**
 * Merges static child meshes under `root` into one draw call per unique
 * (material, vertex attributes, shadow flags) signature while preserving
 * world transforms relative to `root` and leaving dynamic/skipped subtrees intact.
 */
export function mergeStaticGroupByMaterial(
  root: THREE.Object3D,
  options: MergeStaticGroupOptions = {}
): THREE.BufferGeometry[] {
  const skip = options.skip;
  const namePrefix = options.namePrefix ?? 'Static_Merged';

  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();

  const materialIds = new Map<THREE.Material, number>();
  let nextMaterialId = 1;
  const buckets = new Map<string, StaticMeshBucket>();

  const visit = (node: THREE.Object3D): void => {
    if (skip?.has(node)) return;

    if (
      node instanceof THREE.Mesh &&
      !(node instanceof THREE.InstancedMesh) &&
      !(node as THREE.Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh &&
      node.geometry &&
      node.material &&
      !Array.isArray(node.material)
    ) {
      let matId = materialIds.get(node.material);
      if (matId === undefined) {
        matId = nextMaterialId++;
        materialIds.set(node.material, matId);
      }

      const attrKey = Object.keys(node.geometry.attributes).sort().join(',');
      const key = `${matId}|${attrKey}|${node.receiveShadow ? 1 : 0}|${node.castShadow ? 1 : 0}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          material: node.material,
          receiveShadow: node.receiveShadow,
          castShadow: node.castShadow,
          meshes: [],
        };
        buckets.set(key, bucket);
      }
      bucket.meshes.push(node);
    }

    for (const child of node.children) {
      visit(child);
    }
  };

  for (const child of root.children) {
    visit(child);
  }

  const mergedMeshes = new Set<THREE.Mesh>();
  const createdGeometries: THREE.BufferGeometry[] = [];
  const relMatrix = new THREE.Matrix4();
  let bucketIdx = 0;

  for (const bucket of buckets.values()) {
    bucketIdx++;
    if (bucket.meshes.length < 2) continue;

    const candidateEntries: Array<{ mesh: THREE.Mesh; matrix: THREE.Matrix4 }> = [];
    for (const mesh of bucket.meshes) {
      const m = invRoot.clone().multiply(mesh.matrixWorld);
      if (m.determinant() < 0) {
        // Leave mirrored meshes unmerged rather than inverting winding order
        continue;
      }
      candidateEntries.push({ mesh, matrix: m });
    }

    if (candidateEntries.length < 2) continue;

    const allIndexed = candidateEntries.every((e) => e.mesh.geometry.index !== null);
    const bakedGeos: THREE.BufferGeometry[] = [];

    for (const entry of candidateEntries) {
      const baked =
        !allIndexed && entry.mesh.geometry.index !== null
          ? entry.mesh.geometry.toNonIndexed()
          : entry.mesh.geometry.clone();
      relMatrix.copy(entry.matrix);
      baked.applyMatrix4(relMatrix);
      bakedGeos.push(baked);
    }

    let merged: THREE.BufferGeometry | null = null;
    try {
      merged = mergeGeometries(bakedGeos, false);
    } catch {
      merged = null;
    }

    for (const tempGeo of bakedGeos) {
      tempGeo.dispose();
    }

    if (!merged) continue;

    merged.computeBoundingBox();
    merged.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(merged, bucket.material);
    mergedMesh.receiveShadow = bucket.receiveShadow;
    mergedMesh.castShadow = bucket.castShadow;
    mergedMesh.frustumCulled = true;
    mergedMesh.name = `${namePrefix}_${bucket.material.name || bucketIdx}`;
    root.add(mergedMesh);
    createdGeometries.push(merged);

    for (const entry of candidateEntries) {
      mergedMeshes.add(entry.mesh);
    }
  }

  if (mergedMeshes.size === 0) {
    return createdGeometries;
  }

  // Collect geometries still referenced by any unmerged/skipped/instanced mesh under root
  const stillReferencedGeos = new Set<THREE.BufferGeometry>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !mergedMeshes.has(obj) && obj.geometry) {
      stillReferencedGeos.add(obj.geometry);
    }
  });

  const disposedGeos = new Set<THREE.BufferGeometry>();
  for (const mesh of mergedMeshes) {
    mesh.parent?.remove(mesh);
    if (
      mesh.geometry &&
      !stillReferencedGeos.has(mesh.geometry) &&
      !disposedGeos.has(mesh.geometry)
    ) {
      mesh.geometry.dispose();
      disposedGeos.add(mesh.geometry);
    }
  }

  // Bottom-up prune empty intermediate Group containers
  const pruneEmptyGroups = (node: THREE.Object3D): void => {
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      if (skip?.has(child)) continue;
      pruneEmptyGroups(child);
      if (
        child instanceof THREE.Group &&
        !(child instanceof THREE.Scene) &&
        child.children.length === 0
      ) {
        node.remove(child);
      }
    }
  };
  pruneEmptyGroups(root);

  return createdGeometries;
}
