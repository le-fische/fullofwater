// In a Vite development race, run await (await import('/scripts/measure-spa.mjs')).measure()
// in the console. Focus the game and drive. This leaves race state and settings alone.
export async function measure(seconds = 60) {
  const host = window.__racingHost;
  if (!host?.centerline || host.currentTrack !== 'spa_francorchamps') {
    throw new Error('Start a Spa session first.');
  }
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Expected positive seconds');
  const { stage, centerline } = host;
  const { width, height } = stage.renderer.domElement;
  const gl = stage.renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const metadata = {
    gpu: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL),
    width, height, ai: host.aiRigs.length, camera: host.cameraCtrl.mode,
    ...host.graphicsSettings.getSettings()
  };
  const buckets = new Map();
  const frame = () => new Promise(requestAnimationFrame);
  const start = await frame();
  let previous = start;
  while (previous - start < seconds * 1000) {
    const now = await frame();
    if (host.centerline !== centerline || document.hidden) throw new Error('Capture interrupted');
    const metres = host.lastSampleIndex * centerline.totalLengthM / centerline.samples.length;
    const sector = Math.floor(metres / 250) * 250;
    if (!buckets.has(sector)) buckets.set(sector, []);
    buckets.get(sector).push({ ms: now - previous, scale: stage.postProcessing.budget.scale });
    previous = now;
  }
  function summarize(fromMetres, samples) {
    const times = samples.map(s => s.ms).sort((a,b) => a-b);
    const percentile = q => times[Math.ceil(q * times.length) - 1].toFixed(1);
    return {
      fromMetres, frames: times.length,
      fps: (1000 * times.length / times.reduce((a,b) => a+b, 0)).toFixed(1),
      p95ms: percentile(.95), p99ms: percentile(.99), worstMs: percentile(1),
      over33ms: times.filter(t => t > 33.33).length,
      minScale: samples.reduce((min,s) => Math.min(min, s.scale), 1)
    };
  }
  const sectors = Array.from(buckets, ([m, samples]) => summarize(m, samples));
  const total = summarize('All', Array.from(buckets.values()).flat());
  console.table([total, ...sectors]);
  return { metadata, total, sectors };
}
