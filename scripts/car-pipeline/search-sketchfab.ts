import fs from 'node:fs';
import path from 'node:path';
import { CAR_CONTENT } from '../../src/common/content-registry';

interface SketchfabCandidate {
  uid: string;
  name: string;
  license: string;
  author: string;
  faceCount: number;
  likeCount: number;
  viewerUrl: string;
}

interface CatalogEntry {
  vehicleId: string;
  name: string;
  class: string;
  query: string;
  candidates: SketchfabCandidate[];
}

const CUSTOM_QUERIES: Record<string, string> = {
  formula_apex_2026: 'Formula 1 F1 car',
  porsche_963_lmdh: 'Porsche 963 LMDh',
  oreca_07_gibson: 'Oreca 07 LMP2',
  ferrari_296_gt3: 'Ferrari 296 GT3',
  bmw_m4_gt3: 'BMW M4 GT3',
  corvette_z06_gt3_r: 'Corvette GT3',
  ferrari_499p: 'Ferrari 499P',
  toyota_gr010: 'Toyota GR010 Le Mans',
  cadillac_v_series_r: 'Cadillac V-Series.R LMDh',
  bmw_m_hybrid_v8: 'BMW M Hybrid V8',
  acura_arx_06: 'Acura ARX-06 GTP',
  alpine_a424: 'Alpine A424 Hypercar',
  peugeot_9x8_2024: 'Peugeot 9X8 Hypercar',
  lamborghini_sc63: 'Lamborghini SC63',
  ligier_js_p320: 'Ligier LMP3',
  aston_martin_vantage_gt3_evo: 'Aston Martin Vantage GT3',
  ford_mustang_gt3: 'Ford Mustang GT3',
  mercedes_amg_gt3_evo: 'Mercedes AMG GT3',
  audi_r8_lms_gt3_evo2: 'Audi R8 LMS GT3',
  mclaren_720s_gt3_evo: 'McLaren 720S GT3',
  porsche_718_cayman_gt4_rs: 'Porsche 718 Cayman GT4 RS',
  toyota_gr_supra_gt4_evo: 'Toyota GR Supra GT4',
  autorickshaw_tuk_tuk: 'Auto Rickshaw Tuk Tuk',
  tuk_tuk_turbo_hayabusa: 'Auto Rickshaw Tuk Tuk',
};

const REAL_992_IDS = new Set([
  'porsche_911_rsr_19_992',
  'porsche_992_gt3_street',
  'porsche_911_gt3_cup_992',
]);

async function searchModel(query: string): Promise<SketchfabCandidate[]> {
  const url =
    'https://api.sketchfab.com/v3/search?type=models&downloadable=true&licenses=by,by-sa,cc0&sort_by=-likeCount&count=5&q=' +
    encodeURIComponent(query);
  const res = await fetch(url, {
    headers: { 'User-Agent': 'FullOfWaterSim/1.0' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for "${query}"`);
  }
  const payload = (await res.json()) as {
    results?: {
      uid: string;
      name: string;
      faceCount?: number;
      likeCount?: number;
      viewerUrl?: string;
      license?: { slug?: string; label?: string };
      user?: { displayName?: string };
    }[];
  };
  return (payload.results ?? []).map((m) => ({
    uid: m.uid,
    name: m.name,
    license: m.license?.slug ?? m.license?.label ?? 'cc-by',
    author: m.user?.displayName ?? 'Unknown',
    faceCount: m.faceCount ?? 0,
    likeCount: m.likeCount ?? 0,
    viewerUrl: m.viewerUrl ?? `https://sketchfab.com/3d-models/${m.uid}`,
  }));
}

async function main(): Promise<void> {
  const entries: CatalogEntry[] = [];
  const targets = CAR_CONTENT.filter((c) => !REAL_992_IDS.has(c.id));
  for (const car of targets) {
    const query = CUSTOM_QUERIES[car.id] ?? car.name;
    let candidates: SketchfabCandidate[] = [];
    try {
      candidates = await searchModel(query);
      if (candidates.length === 0 && car.id.includes('_gt4_')) {
        candidates = await searchModel(query.replace('GT4', '').trim());
      }
      console.log(`${car.id}: ${candidates.length} CC-BY/CC0 candidates (top: ${candidates[0]?.name ?? 'none'})`);
    } catch (err) {
      console.warn(`${car.id}: search failed (${err instanceof Error ? err.message : err})`);
    }
    entries.push({
      vehicleId: car.id,
      name: car.name,
      class: car.class,
      query,
      candidates,
    });
    await new Promise((r) => setTimeout(r, 1200));
  }

  const catalogPath = path.resolve('scripts/car-pipeline/sketchfab-catalog.json');
  fs.writeFileSync(catalogPath, JSON.stringify({ generatedAt: new Date().toISOString(), entries }, null, 2));

  const mdLines = [
    '# Sketchfab CC-BY / CC0 Vehicle 3D Model Catalog',
    '',
    'Run `SKETCHFAB_TOKEN=<your_token> npx tsx scripts/car-pipeline/import-sketchfab-glb.ts --all` (or place downloaded `.glb` / `.zip` files in `scratch/car-imports/<vehicleId>.glb` and run with `--from-dir scratch/car-imports`) to normalize, extract wheels, compute wrap bounds, and unlock these vehicles in the showroom.',
    '',
    '| Vehicle ID | Class | Top CC Candidate | License | Author | Faces | Likes | Sketchfab URL |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const e of entries) {
    const top = e.candidates[0];
    if (top) {
      mdLines.push(
        `| \`${e.vehicleId}\` | ${e.class} | ${top.name.replace(/\|/g, '/')} | ${top.license} | ${top.author.replace(/\|/g, '/')} | ${top.faceCount} | ${top.likeCount} | ${top.viewerUrl} |`
      );
    } else {
      mdLines.push(`| \`${e.vehicleId}\` | ${e.class} | _No CC-BY/CC0 search hit for "${e.query}"_ | — | — | — | — | — |`);
    }
  }
  fs.writeFileSync(path.resolve('docs/sketchfab-car-sources.md'), mdLines.join('\n') + '\n');
  console.log(`Saved catalog to ${catalogPath} and docs/sketchfab-car-sources.md`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
