import { MeshoptSimplifier } from 'meshoptimizer';

type Part = { positions: Float32Array; indices: Uint32Array };
self.onmessage = async ({data}: MessageEvent<Part[]>) => {
  await MeshoptSimplifier.ready;
  const result = data.map(({positions,indices}) => {
    const target = Math.max(72, Math.floor(indices.length*.32/3)*3);
    const [reduced] = MeshoptSimplifier.simplify(indices,positions,3,target,.004);
    return reduced.length && reduced.length<indices.length ? reduced : null;
  });
  self.postMessage(result);
};
