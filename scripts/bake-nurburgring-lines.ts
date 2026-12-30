// Run with node --import tsx scripts/bake-nurburgring-lines.ts after geometry edits.
import { writeFileSync } from 'node:fs';
import { CircuitCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { AiTrack } from '../src/host/gameplay/ai-track';
import { aiRoadMargin } from '../src/host/gameplay/nurburgring-ai';

const lines: Record<string, number[]> = {};
for (const id of ['gp_strecke','nordschleife','24h'] as const) {
  const assets = await loadCircuitRuntimeAssets(id);
  const circuit = new CircuitCenterline(id, assets.rawData, assets.config);
  const { nodes } = new AiTrack(circuit);
  const n = nodes.length;
  for (const p of nodes) p.position.copy(p.center);
  const bounds = nodes.map(p => p.width/2 - aiRoadMargin(id,p.width));
  const offsets = new Float64Array(n);
  const bend = new Float64Array(n);
  // Minimize squared lateral second differences on the closed road. Long
  // chords set entry and exit, short ones smooth the apex and transitions.
  for (const stride of [48,32,20,12,8,5,3,2,1]) {
    for (let pass=0; pass<75; pass++) {
      for (let i=0;i<n;i++) {
        const a=nodes[(i+n-stride)%n], b=nodes[i], c=nodes[(i+stride)%n];
        bend[i]=(a.position.x+c.position.x-2*b.position.x)*b.side.x+
                (a.position.z+c.position.z-2*b.position.z)*b.side.z;
      }
      for (let i=0;i<n;i++) {
        const p=nodes[i];
        const gradient=2*bend[i]-bend[(i+n-stride)%n]-bend[(i+stride)%n];
        offsets[i]=Math.max(-bounds[i],Math.min(bounds[i],offsets[i]+.055*gradient));
        p.position.copy(p.center).addScaledVector(p.side,offsets[i]);
      }
    }
  }
  // Signed fractions of usable half-width. Sample uniformly at about 8 m.
  const count=Math.ceil(n/4);
  lines[id]=Array.from({length:count},(_,i)=>{
    const j=Math.round(i*n/count);
    return Math.round(100*offsets[j]/bounds[j]);
  });
}
writeFileSync('src/host/gameplay/nurburgring-lines.json',JSON.stringify(lines)+'\n');
