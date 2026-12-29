import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { VehicleRegistry } from '../../src/common/vehicle-registry';

interface Candidate {
  uid: string;
  author: string;
  license: string;
  name: string;
}

interface CarImportSpec {
  vehicleId: string;
  group: 'gt_lmp' | 'f1_2026';
  targetLengthM: number;
  outDir?: string;
  clayPrimary: string;
  clayAccent: string;
  clayRim: string;
  candidates: Candidate[];
}

export const ALL_CAR_SPECS: CarImportSpec[] = [
  // 13 GT3 / GT4 / LMP2 / LMP3 (including Porsche 911 GT3 R replacement!)
  {
    vehicleId: 'porsche_911_rsr_19_992',
    group: 'gt_lmp',
    targetLengthM: 4.62,
    outDir: 'public/assets/cars/porsche_992_rsr',
    clayPrimary: '#16a34a',
    clayAccent: '#facc15',
    clayRim: '#18181b',
    candidates: [
      { uid: 'b76c9b2ae2d548c3869426eac4ab8a19', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2024 Porsche 992 GT3 R' },
      { uid: '3b84f8732064467ea3a07b8cf70eef31', author: 'kevin', license: 'CC-BY 4.0', name: 'Porsche 911 (992) GT3R' },
      { uid: 'd634485e0b2a4b07b66150b525009a6f', author: 'DisneyCars', license: 'CC-BY 4.0', name: '2023 Porsche 911 GT3 R' },
    ],
  },
  {
    vehicleId: 'oreca_07_gibson',
    group: 'gt_lmp',
    targetLengthM: 4.75,
    clayPrimary: '#1d4ed8',
    clayAccent: '#f97316',
    clayRim: '#18181b',
    candidates: [
      { uid: 'ed6f37270587494d9758522f74ad74f8', author: 'MattDoesBlender', license: 'CC-BY 4.0', name: 'Oreca 07' },
      { uid: '6b4bc93d729e4093bf7037c818483480', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2012 HPD ARX-03B' },
    ],
  },
  {
    vehicleId: 'ligier_js_p320',
    group: 'gt_lmp',
    targetLengthM: 4.60,
    clayPrimary: '#0284c7',
    clayAccent: '#f8fafc',
    clayRim: '#18181b',
    candidates: [
      { uid: '81648171d88f4eda9b46c5cc5e6bd084', author: 'typh12', license: 'CC-BY 4.0', name: 'ELMS Ligier LMP3 #17' },
      { uid: '6044bd804bed4ac4b9f0c782c5c3459b', author: 'mosigana', license: 'CC-BY 4.0', name: 'KatAttak KA01 LMP2' },
    ],
  },
  {
    vehicleId: 'ferrari_296_gt3',
    group: 'gt_lmp',
    targetLengthM: 4.56,
    clayPrimary: '#dc2626',
    clayAccent: '#facc15',
    clayRim: '#18181b',
    candidates: [
      { uid: 'b2dcbf78f04a4e108321f7cdfc2a5c44', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2025 Ferrari 296 GT3 Verstappen Racing' },
    ],
  },
  {
    vehicleId: 'bmw_m4_gt3',
    group: 'gt_lmp',
    targetLengthM: 5.02,
    clayPrimary: '#f8fafc',
    clayAccent: '#1d4ed8',
    clayRim: '#18181b',
    candidates: [
      { uid: 'cb6ce32d23e549a289dcc264008abcda', author: 'kevin', license: 'CC-BY 4.0', name: 'BMW M4 GT3' },
    ],
  },
  {
    vehicleId: 'corvette_z06_gt3_r',
    group: 'gt_lmp',
    targetLengthM: 4.68,
    clayPrimary: '#eab308',
    clayAccent: '#18181b',
    clayRim: '#18181b',
    candidates: [
      { uid: '4dedaf758f2d4f659322efffc969e8e3', author: 'Kevin Love SketchFab', license: 'CC-BY 4.0', name: 'Corvette Z06 GT3.R' },
      { uid: '4f351ff764c74a398e15b648c3b7928c', author: 'toddeppe', license: 'CC-BY 4.0', name: 'Corvette C8R GT3 TF Sport' },
    ],
  },
  {
    vehicleId: 'aston_martin_vantage_gt3_evo',
    group: 'gt_lmp',
    targetLengthM: 4.50,
    clayPrimary: '#065f46',
    clayAccent: '#84cc16',
    clayRim: '#18181b',
    candidates: [
      { uid: 'fbd3494e950c40ecb536f1335296345d', author: 'Design Studio Poland', license: 'CC-BY 4.0', name: 'Aston Martin Vantage GT3' },
    ],
  },
  {
    vehicleId: 'ford_mustang_gt3',
    group: 'gt_lmp',
    targetLengthM: 4.81,
    clayPrimary: '#1d4ed8',
    clayAccent: '#f8fafc',
    clayRim: '#18181b',
    candidates: [
      { uid: 'c0d2b1abff39408abff55a0a51496191', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2024 Ford Mustang GT3' },
      { uid: 'd2b7823f48f147e99e857ee825d089cc', author: 'kevin', license: 'CC-BY 4.0', name: '2024 Ford Mustang GT3 (alt)' },
    ],
  },
  {
    vehicleId: 'mercedes_amg_gt3_evo',
    group: 'gt_lmp',
    targetLengthM: 4.75,
    clayPrimary: '#64748b',
    clayAccent: '#14b8a6',
    clayRim: '#18181b',
    candidates: [
      { uid: '39e77243109f4e5cb7134b6f31c8f619', author: 'vecarz', license: 'CC-BY 4.0', name: 'Mercedes-AMG GT3 Evo 2020' },
    ],
  },
  {
    vehicleId: 'audi_r8_lms_gt3_evo2',
    group: 'gt_lmp',
    targetLengthM: 4.58,
    clayPrimary: '#94a3b8',
    clayAccent: '#dc2626',
    clayRim: '#18181b',
    candidates: [
      { uid: 'b7741adaca2042c793ea99d894a5e24e', author: '007', license: 'CC-BY 4.0', name: '2019 Audi R8 LMS GT3' },
      { uid: 'd446483c0dc44723a520d1dc5019ef41', author: 'srush651', license: 'CC-BY 4.0', name: 'Audi R8 LMS GT3' },
    ],
  },
  {
    vehicleId: 'mclaren_720s_gt3_evo',
    group: 'gt_lmp',
    targetLengthM: 4.66,
    clayPrimary: '#f97316',
    clayAccent: '#18181b',
    clayRim: '#18181b',
    candidates: [
      { uid: 'c368cc22dcb8480e9e942e57fb63c635', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2020 McLaren 720S GT3' },
      { uid: '3291b17466264d06bbb7f21881254116', author: 'toddeppe', license: 'CC-BY 4.0', name: 'McLaren 720S GT3 Inception' },
    ],
  },
  {
    vehicleId: 'porsche_718_cayman_gt4_rs',
    group: 'gt_lmp',
    targetLengthM: 4.46,
    clayPrimary: '#eab308',
    clayAccent: '#18181b',
    clayRim: '#18181b',
    candidates: [
      { uid: '993ca5c984ef4ff0bbc4bab8a8e8ce72', author: 'Mona x Supercars', license: 'CC-BY 4.0', name: 'Porsche 718 Cayman GT4 RS' },
      { uid: '072191987313427a95d75284c521ede8', author: '007', license: 'CC-BY 4.0', name: '2022 Porsche 718 Cayman GT4 RS' },
    ],
  },
  {
    vehicleId: 'toyota_gr_supra_gt4_evo',
    group: 'gt_lmp',
    targetLengthM: 4.46,
    clayPrimary: '#dc2626',
    clayAccent: '#f8fafc',
    clayRim: '#18181b',
    candidates: [
      { uid: '1666c35171b649a8a927da53bdadf228', author: 'vecarz', license: 'CC-BY 4.0', name: 'Toyota GR Supra GT300' },
      { uid: '2e8c5454354c45408b7b971b9f962533', author: 'Alien1974555', license: 'CC-BY 4.0', name: 'Toyota Supra GT' },
    ],
  },

  // 9 additional 2026 F1 team models (Alpine A526 uses RB22 fallback wrap)
  {
    vehicleId: 'ferrari_sf26_2026',
    group: 'f1_2026',
    targetLengthM: 5.40,
    clayPrimary: '#dc2626',
    clayAccent: '#facc15',
    clayRim: '#18181b',
    candidates: [
      { uid: 'e5ca6cecdc42449283f4bed27360f2a7', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2026 Ferrari SF-26' },
      { uid: 'c457d292aa154723a2f73ad0a0f0319e', author: 'Abu Saif', license: 'CC-BY 4.0', name: '2026 Ferrari SF-26 (alt)' },
    ],
  },
  {
    vehicleId: 'mclaren_mcl40_2026',
    group: 'f1_2026',
    targetLengthM: 5.40,
    clayPrimary: '#f97316',
    clayAccent: '#18181b',
    clayRim: '#18181b',
    candidates: [
      { uid: '96214ad5624f42a0861f77008f8d29e7', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2026 McLaren MCL40' },
    ],
  },
  {
    vehicleId: 'mercedes_w17_2026',
    group: 'f1_2026',
    targetLengthM: 5.40,
    clayPrimary: '#0f172a',
    clayAccent: '#14b8a6',
    clayRim: '#18181b',
    candidates: [
      { uid: 'b806f1e70aa343219e7158169549b97b', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2026 Mercedes W17' },
      { uid: '5d32686537994e9eb91e9b424e45601c', author: 'Abu Saif', license: 'CC-BY 4.0', name: '2026 Mercedes W17 (alt)' },
    ],
  },
  {
    vehicleId: 'aston_martin_amr26_2026',
    group: 'f1_2026',
    targetLengthM: 5.40,
    clayPrimary: '#065f46',
    clayAccent: '#a3e635',
    clayRim: '#18181b',
    candidates: [
      { uid: 'a50d1c7bc086455c9412470d93fc3fc7', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2026 Aston Martin AMR26' },
      { uid: '08d942c6b3fd4c51bda243feda3678e2', author: 'Abu Saif', license: 'CC-BY 4.0', name: '2026 Aston Martin AMR-26 (alt)' },
    ],
  },
  {
    vehicleId: 'williams_fw48_2026',
    group: 'f1_2026',
    targetLengthM: 5.40,
    clayPrimary: '#1d4ed8',
    clayAccent: '#38bdf8',
    clayRim: '#18181b',
    candidates: [
      { uid: '4efa51e6d64a4192a83418f1b715c671', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2026 Williams FW48' },
    ],
  },
  {
    vehicleId: 'haas_vf26_2026',
    group: 'f1_2026',
    targetLengthM: 5.40,
    clayPrimary: '#18181b',
    clayAccent: '#ef4444',
    clayRim: '#18181b',
    candidates: [
      { uid: '1f41e03886724bc6acd16c92402989bc', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2026 Haas VF-26' },
    ],
  },
  {
    vehicleId: 'racing_bulls_vcarb03_2026',
    group: 'f1_2026',
    targetLengthM: 5.40,
    clayPrimary: '#2563eb',
    clayAccent: '#f8fafc',
    clayRim: '#e2e8f0',
    candidates: [
      { uid: '303e8dc1b861449988c5d7fc0831de79', author: 'ktototam9', license: 'CC-BY 4.0', name: 'Racing Bulls 2026' },
      { uid: 'f428adad9dcb45e48310a28ea2ce4678', author: 'ktototam9', license: 'CC-BY 4.0', name: 'Racing Bulls 2026 (alt)' },
    ],
  },
  {
    vehicleId: 'audi_r26_2026',
    group: 'f1_2026',
    targetLengthM: 5.40,
    clayPrimary: '#09090b',
    clayAccent: '#ef4444',
    clayRim: '#18181b',
    candidates: [
      { uid: '32bf228264b047669b100b0f1b8769ac', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2026 Audi R26' },
      { uid: '723ac6e296e34be9b5a288d42ffe49cd', author: 'Abu Saif', license: 'CC-BY 4.0', name: '2026 Audi R26 (alt)' },
    ],
  },
  {
    vehicleId: 'cadillac_mac26_2026',
    group: 'f1_2026',
    targetLengthM: 5.40,
    clayPrimary: '#0f172a',
    clayAccent: '#eab308',
    clayRim: '#18181b',
    candidates: [
      { uid: '95bcd37aa7c649779efc33b90b6c023e', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2026 Cadillac MAC-26' },
    ],
  },
];

function argVal(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function loadSketchfabToken(): string {
  if (process.env.SKETCHFAB_TOKEN?.trim()) return process.env.SKETCHFAB_TOKEN.trim();
  for (const rel of ['.env.local', '.env']) {
    const p = path.resolve(rel);
    if (!fs.existsSync(p)) continue;
    const m = fs.readFileSync(p, 'utf8').match(/^SKETCHFAB_TOKEN\s*=\s*(.+)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  console.error('❌ SKETCHFAB_TOKEN missing in environment / .env.local');
  process.exit(1);
}

async function fetchDownloadInfo(uid: string, token: string): Promise<{ glbUrl?: string; gltfUrl?: string }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`https://api.sketchfab.com/v3/models/${uid}/download`, {
      headers: { Authorization: `Token ${token}`, 'User-Agent': 'FullOfWaterSim/1.0' },
      signal: AbortSignal.timeout(30000),
    });
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${uid}`);
    const j = (await res.json()) as { glb?: { url: string }; gltf?: { url: string } };
    if (!j.glb?.url && !j.gltf?.url) throw new Error(`No download URL for ${uid}`);
    return { glbUrl: j.glb?.url, gltfUrl: j.gltf?.url };
  }
  throw new Error(`HTTP 429 exhausted for ${uid}`);
}

async function downloadFile(url: string, dest: string): Promise<void> {
  const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

function updateAttribution(vehicleId: string, modelPath: string, cand: Candidate): void {
  const p = path.resolve('public/assets/cars/ATTRIBUTION.md');
  let txt = fs.readFileSync(p, 'utf8');
  const row = `| \`${vehicleId}\` | \`public${modelPath}\` | \`cc_glb\` | ${cand.license} | ${cand.author} (https://sketchfab.com/3d-models/none-${cand.uid}) |`;
  const re = new RegExp(`^\\|\\s*\\\`${vehicleId}\\\`.*$`, 'm');
  txt = re.test(txt) ? txt.replace(re, row) : `${txt.trimEnd()}\n${row}\n`;
  fs.writeFileSync(p, txt);
}

async function importSpec(spec: CarImportSpec, token: string, maxTex: number): Promise<{ ok: boolean; report?: any; err?: string }> {
  const entry = VehicleRegistry.getVehicle(spec.vehicleId);
  const cacheDir = path.resolve('scratch/car-imports', spec.vehicleId);
  fs.mkdirSync(cacheDir, { recursive: true });

  const outGlb = spec.outDir
    ? path.resolve(spec.outDir, 'model.glb')
    : path.resolve('public', entry.modelPath.replace(/^\//, ''));
  const reportPath = path.resolve(path.dirname(outGlb), 'import-manifest.json');
  const pyScript = path.resolve('scripts/car-pipeline/process_hypercar_glb.py');

  const runPy = (rawPath: string) => {
    const args = [
      pyScript, rawPath, outGlb,
      '--vehicle-id', spec.vehicleId,
      '--target-length', String(spec.targetLengthM),
      '--wheelbase', String(entry.chassis.wheelbaseM),
      '--front-weight', String(entry.chassis.frontWeightFraction),
      '--track-front', String(entry.chassis.trackFrontM),
      '--track-rear', String(entry.chassis.trackRearM),
      '--tire-radius', String(entry.tires.front.radiusM),
      '--max-tex', String(maxTex),
      '--clay-primary', spec.clayPrimary,
      '--clay-accent', spec.clayAccent,
      '--clay-rim', spec.clayRim,
      '--report-json', reportPath,
    ];
    execFileSync('python3', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    return JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  };

  for (const cand of spec.candidates) {
    const cachedGlb = path.join(cacheDir, `${cand.uid}.glb`);
    const cachedDir = path.join(cacheDir, `${cand.uid}_gltf`);
    const cachedZip = path.join(cacheDir, `${cand.uid}.zip`);

    const tryRun = (raw: string) => {
      try {
        const rep = runPy(raw);
        const wc = rep.wheelParts || {};
        const hasAllWheels = ['FL', 'FR', 'RL', 'RR'].every((c) => (wc[c] ?? 0) > 0);
        if (!hasAllWheels) {
          console.warn(`  ⚠️ [${spec.vehicleId}] ${cand.uid} missing wheels ${JSON.stringify(wc)}`);
          return null;
        }
        if (rep.mb > 14.0) {
          console.warn(`  ⚠️ [${spec.vehicleId}] ${cand.uid} too large (${rep.mb} MB)`);
          return null;
        }
        return rep;
      } catch (e) {
        const stderr = (e as { stderr?: Buffer }).stderr?.toString('utf8') ?? '';
        if (stderr.includes('SOURCE_IS_DRACO')) return 'DRACO';
        console.warn(`  ⚠️ [${spec.vehicleId}] ${cand.uid} proc err: ${stderr.slice(0, 220)}`);
        return null;
      }
    };

    try {
      let res: any = null;
      if (fs.existsSync(cachedDir)) res = tryRun(cachedDir);
      if (!res && fs.existsSync(cachedGlb)) res = tryRun(cachedGlb);
      if (!res || res === 'DRACO') {
        console.log(`  [${spec.vehicleId}] Fetching ${cand.name} (${cand.uid})...`);
        const info = await fetchDownloadInfo(cand.uid, token);
        if (res !== 'DRACO' && info.glbUrl && !fs.existsSync(cachedGlb)) {
          await downloadFile(info.glbUrl, cachedGlb);
          res = tryRun(cachedGlb);
        }
        if ((!res || res === 'DRACO') && info.gltfUrl) {
          if (!fs.existsSync(cachedZip)) await downloadFile(info.gltfUrl, cachedZip);
          fs.mkdirSync(cachedDir, { recursive: true });
          execFileSync('unzip', ['-q', '-o', cachedZip, '-d', cachedDir], { stdio: 'ignore' });
          res = tryRun(cachedDir);
        }
      }
      if (res && res !== 'DRACO') {
        updateAttribution(spec.vehicleId, entry.modelPath, cand);
        console.log(`  ✅ ${spec.vehicleId.padEnd(26)} ${res.mb} MB | ${res.tris} tris | ${res.images} imgs | ${res.bounds.size.join('x')}m | wheels=${JSON.stringify(res.wheelParts)}`);
        return { ok: true, report: res };
      }
    } catch (e) {
      console.warn(`  ⚠️ [${spec.vehicleId}] ${cand.uid} failed: ${(e as Error).message}`);
    }
  }
  return { ok: false, err: `All candidates failed for ${spec.vehicleId}` };
}

async function main(): Promise<void> {
  const token = loadSketchfabToken();
  const group = argVal('--group');
  const only = argVal('--only');
  const maxTex = Number(argVal('--max-tex') ?? '512') || 512;

  let targets = ALL_CAR_SPECS;
  if (only) targets = targets.filter((s) => s.vehicleId === only);
  else if (group) targets = targets.filter((s) => s.group === group);

  console.log(`[import-all-cars] Running ${targets.length} specs (maxTex=${maxTex})...`);
  const failed: string[] = [];
  for (const spec of targets) {
    const r = await importSpec(spec, token, maxTex);
    if (!r.ok) {
      console.error(`  ❌ ${spec.vehicleId}: ${r.err}`);
      failed.push(spec.vehicleId);
    }
  }
  console.log(`\nSummary: ${targets.length - failed.length}/${targets.length} succeeded.`);
  if (failed.length) {
    console.log(`Failed: ${failed.join(', ')}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
