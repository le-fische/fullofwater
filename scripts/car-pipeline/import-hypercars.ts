import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { VehicleRegistry } from '../../src/common/vehicle-registry';

interface SketchfabCandidate {
  uid: string;
  author: string;
  license: string;
  name: string;
}

interface HypercarImportSpec {
  vehicleId: string;
  targetLengthM: number;
  flipZ?: boolean;
  candidates: SketchfabCandidate[];
}

export const HYPERCAR_MANIFEST: HypercarImportSpec[] = [
  {
    vehicleId: 'porsche_963_lmdh',
    targetLengthM: 5.1,
    candidates: [
      {
        uid: 'd786aa263a804254aa92543dda11dba0',
        author: 'kilianhoffmann13',
        license: 'CC-BY 4.0',
        name: 'Porsche 963 LMDh Hypercar',
      },
      {
        uid: 'fc2f034f9c2a4030a0e2cb8c487b2763',
        author: 'Keijibi',
        license: 'CC-BY 4.0',
        name: 'Porsche 963 LMDh',
      },
    ],
  },
  {
    vehicleId: 'ferrari_499p',
    targetLengthM: 5.1,
    candidates: [
      {
        uid: 'bed18b70ae904a3792a316d9327d5942',
        author: 'Dave Love SketchFab',
        license: 'CC-BY 4.0',
        name: '2024 Ferrari 499P',
      },
      {
        uid: 'f87c672819f34a759ee171733284c53c',
        author: 'vecarz',
        license: 'CC-BY 4.0',
        name: 'Ferrari 499p',
      },
    ],
  },
  {
    vehicleId: 'toyota_gr010',
    targetLengthM: 4.9,
    candidates: [
      {
        uid: '5cc1aa1b526e4f5e9b9f2bddcc224cef',
        author: 'MattDoesBlender',
        license: 'CC-BY 4.0',
        name: 'Toyota GR010 Hybrid',
      },
      {
        uid: '10ed98fd5c2c450985d5d8e93d3559f3',
        author: 'MattDoesBlender',
        license: 'CC-BY 4.0',
        name: 'Toyota GR010 Hybrid (alt)',
      },
    ],
  },
  {
    vehicleId: 'cadillac_v_series_r',
    targetLengthM: 5.1,
    candidates: [
      {
        uid: '61280bb015234d46ae04e601de94ca0f',
        author: 'Dave Love SketchFab',
        license: 'CC-BY 4.0',
        name: '2023 Cadillac V-Series.R',
      },
    ],
  },
  {
    vehicleId: 'bmw_m_hybrid_v8',
    targetLengthM: 5.1,
    candidates: [
      {
        uid: 'beac4b9b7cb9407d865fa4ad3c4ee60b',
        author: 'vecarz',
        license: 'CC-BY 4.0',
        name: 'BMW M Hybrid V8',
      },
      {
        uid: '6262a64968fa4c23a0f0f4eb6c44cf98',
        author: 'kilianhoffmann13',
        license: 'CC-BY 4.0',
        name: 'BMW M Hybrid V8 (alt)',
      },
    ],
  },
  {
    vehicleId: 'acura_arx_06',
    targetLengthM: 5.1,
    candidates: [
      {
        uid: '13b2cf42674e4bd38c1d0580e6ab7591',
        author: 'MattDoesBlender',
        license: 'CC-BY 4.0',
        name: 'Acura ARX-06',
      },
      {
        uid: '50cd62b850a04eaaacfbcb8c72f8d74a',
        author: 'VuckyZ',
        license: 'CC-BY 4.0',
        name: '2023 Acura ARX-06',
      },
    ],
  },
  {
    vehicleId: 'alpine_a424',
    targetLengthM: 5.1,
    candidates: [
      {
        uid: 'a9e29a73196244979cce065fe25f9589',
        author: 'Dave Love SketchFab',
        license: 'CC-BY 4.0',
        name: '2024 Alpine Racing A424',
      },
    ],
  },
  {
    vehicleId: 'peugeot_9x8_2024',
    targetLengthM: 5.0,
    candidates: [
      {
        uid: 'b3efbf3a774c4411983e630d764c8cea',
        author: 'kevin (ケビン)',
        license: 'CC-BY 4.0',
        name: '2024 Peugeot 9X8 EVO',
      },
      {
        uid: 'f77715deedb14cda8afe96a83c4daf31',
        author: 'kilianhoffmann13',
        license: 'CC-BY 4.0',
        name: 'Peugeot 9x8 Hypercar',
      },
    ],
  },
  {
    vehicleId: 'lamborghini_sc63',
    targetLengthM: 5.1,
    candidates: [
      {
        uid: 'cd00b920fbbc4e00aeea0cd9385b5c26',
        author: 'Ddiaz Design',
        license: 'CC-BY 4.0',
        name: '2024 Lamborghini SC63 LMDH',
      },
      {
        uid: 'd5743416c58d46f4a4a95b7f6980684a',
        author: 'MattDoesBlender',
        license: 'CC-BY 4.0',
        name: 'Lamborghini SC63 (alt)',
      },
    ],
  },
];

function argVal(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function loadSketchfabToken(): string | undefined {
  if (process.env.SKETCHFAB_TOKEN?.trim()) return process.env.SKETCHFAB_TOKEN.trim();
  for (const rel of ['.env.local', '.env']) {
    const p = path.resolve(rel);
    if (!fs.existsSync(p)) continue;
    const content = fs.readFileSync(p, 'utf8');
    const m = content.match(/^SKETCHFAB_TOKEN\s*=\s*(.+)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return undefined;
}

async function fetchDownloadInfo(uid: string, token: string): Promise<{ glbUrl?: string; gltfUrl?: string }> {
  const res = await fetch(`https://api.sketchfab.com/v3/models/${uid}/download`, {
    headers: { Authorization: `Token ${token}`, 'User-Agent': 'FullOfWaterSim/1.0' },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} requesting download URL for ${uid}`);
  }
  const json = (await res.json()) as { glb?: { url: string }; gltf?: { url: string } };
  if (!json.glb?.url && !json.gltf?.url) {
    throw new Error(`No glb or gltf download URL returned for ${uid}`);
  }
  return { glbUrl: json.glb?.url, gltfUrl: json.gltf?.url };
}

async function downloadFile(url: string, destPath: string): Promise<void> {
  const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!res.ok) throw new Error(`Download HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
}

function updateAttributionRow(vehicleId: string, modelPath: string, cand: SketchfabCandidate): void {
  const attrPath = path.resolve('public/assets/cars/ATTRIBUTION.md');
  let attr = fs.readFileSync(attrPath, 'utf8');
  const url = `https://sketchfab.com/3d-models/none-${cand.uid}`;
  const row = `| \`${vehicleId}\` | \`public${modelPath}\` | \`cc_glb\` | ${cand.license} | ${cand.author} (${url}) |`;
  const rowRe = new RegExp(`^\\|\\s*\\\`${vehicleId}\\\`.*$`, 'm');
  attr = rowRe.test(attr) ? attr.replace(rowRe, row) : `${attr.trimEnd()}\n${row}\n`;
  fs.writeFileSync(attrPath, attr);
}

async function runDryRun(targets: HypercarImportSpec[]): Promise<void> {
  console.log(`[import-hypercars] Dry-run checking ${targets.length} Hypercar manifest entries...`);
  for (const spec of targets) {
    const entry = VehicleRegistry.getVehicle(spec.vehicleId);
    const primary = spec.candidates[0];
    const r = await fetch(`https://api.sketchfab.com/v3/models/${primary.uid}`, {
      signal: AbortSignal.timeout(15000),
    });
    const status = r.ok ? ((await r.json()) as { isDownloadable?: boolean; faceCount?: number }) : null;
    console.log(
      `  ${status?.isDownloadable ? '✅' : '⚠️'} ${spec.vehicleId} -> ${primary.name} (${primary.author}, ` +
        `faces=${status?.faceCount ?? '?'}, targetL=${spec.targetLengthM}m, WB=${entry.chassis.wheelbaseM}m)`
    );
  }
  console.log('[import-hypercars] Dry-run complete.');
}

async function importOne(spec: HypercarImportSpec, token: string, opts: { maxTex: number; flipZ: boolean }): Promise<void> {
  const entry = VehicleRegistry.getVehicle(spec.vehicleId);
  const cacheDir = path.resolve('scratch/car-imports', spec.vehicleId);
  fs.mkdirSync(cacheDir, { recursive: true });

  const outGlb = path.resolve('public', entry.modelPath.replace(/^\//, ''));
  const reportPath = path.resolve(path.dirname(outGlb), 'import-manifest.json');
  const pyScript = path.resolve('scripts/car-pipeline/process_hypercar_glb.py');

  const runProcessor = (rawInputPath: string): void => {
    const pyArgs = [
      pyScript,
      rawInputPath,
      outGlb,
      '--vehicle-id',
      spec.vehicleId,
      '--target-length',
      String(spec.targetLengthM),
      '--wheelbase',
      String(entry.chassis.wheelbaseM),
      '--front-weight',
      String(entry.chassis.frontWeightFraction),
      '--track-front',
      String(entry.chassis.trackFrontM),
      '--track-rear',
      String(entry.chassis.trackRearM),
      '--tire-radius',
      String(entry.tires.front.radiusM),
      '--max-tex',
      String(opts.maxTex),
      '--report-json',
      reportPath,
    ];
    if (opts.flipZ || spec.flipZ) pyArgs.push('--flip-z');
    execFileSync('python3', pyArgs, { stdio: ['ignore', 'inherit', 'pipe'] });
  };

  let chosen: SketchfabCandidate | null = null;
  for (const cand of spec.candidates) {
    const cachedGlb = path.join(cacheDir, `${cand.uid}.glb`);
    const cachedDir = path.join(cacheDir, `${cand.uid}_gltf`);
    const cachedZip = path.join(cacheDir, `${cand.uid}.zip`);

    const tryProcess = (rawPath: string): boolean => {
      console.log(`  [${spec.vehicleId}] Processing ${path.basename(rawPath)} -> ${outGlb}`);
      try {
        runProcessor(rawPath);
        return true;
      } catch (err) {
        const stderr = (err as { stderr?: Buffer }).stderr?.toString('utf8') ?? '';
        if (stderr.includes('SOURCE_IS_DRACO')) {
          console.warn(`  [${spec.vehicleId}] Source GLB is Draco-compressed; falling back to uncompressed glTF zip...`);
          return false;
        }
        throw new Error(`${(err as Error).message}\n${stderr}`);
      }
    };

    try {
      // 1. Prefer cached uncompressed glTF dir if already present
      if (fs.existsSync(cachedDir) && tryProcess(cachedDir)) {
        chosen = cand;
        break;
      }
      // 2. Try cached GLB if present
      if (fs.existsSync(cachedGlb) && tryProcess(cachedGlb)) {
        chosen = cand;
        break;
      }
      // 3. Download from Sketchfab (prefer gltf zip if uncompressed needed, else try glb -> gltf fallback)
      console.log(`  [${spec.vehicleId}] Requesting ${cand.name} (${cand.uid})...`);
      const info = await fetchDownloadInfo(cand.uid, token);
      let ok = false;
      if (info.glbUrl && !fs.existsSync(cachedGlb)) {
        await downloadFile(info.glbUrl, cachedGlb);
        ok = tryProcess(cachedGlb);
      }
      if (!ok && info.gltfUrl) {
        if (!fs.existsSync(cachedZip)) await downloadFile(info.gltfUrl, cachedZip);
        fs.mkdirSync(cachedDir, { recursive: true });
        execFileSync('unzip', ['-q', '-o', cachedZip, '-d', cachedDir], { stdio: 'inherit' });
        ok = tryProcess(cachedDir);
      }
      if (ok) {
        chosen = cand;
        break;
      }
    } catch (err) {
      console.warn(`  [${spec.vehicleId}] Candidate ${cand.uid} failed: ${(err as Error).message}`);
    }
  }

  if (!chosen) {
    throw new Error(`All Sketchfab candidates failed for ${spec.vehicleId}`);
  }

  const stat = fs.statSync(outGlb);
  console.log(`  ✅ ${spec.vehicleId} ready (${(stat.size / 1048576).toFixed(2)} MB)`);
  updateAttributionRow(spec.vehicleId, entry.modelPath, chosen);
}

async function main(): Promise<void> {
  const only = argVal('--only');
  const maxTex = Number(argVal('--max-tex') ?? '1024') || 1024;
  const flipZ = hasFlag('--flip-z');
  const targets = only ? HYPERCAR_MANIFEST.filter((m) => m.vehicleId === only) : HYPERCAR_MANIFEST;
  if (targets.length === 0) {
    throw new Error(`Unknown vehicleId for --only: ${only}`);
  }

  if (hasFlag('--dry-run')) {
    await runDryRun(targets);
    return;
  }

  const token = loadSketchfabToken();
  if (!token) {
    console.error(
      [
        '❌ SKETCHFAB_TOKEN not found.',
        'Add your token from https://sketchfab.com/settings/password to .env.local (already gitignored):',
        '  SKETCHFAB_TOKEN=your_api_token_here',
        'Then re-run: npx tsx scripts/car-pipeline/import-hypercars.ts',
      ].join('\n')
    );
    process.exit(1);
  }

  const failures: string[] = [];
  for (const spec of targets) {
    try {
      await importOne(spec, token, { maxTex, flipZ });
    } catch (err) {
      console.error(`❌ ${spec.vehicleId} failed: ${(err as Error).message}`);
      failures.push(spec.vehicleId);
    }
  }

  if (failures.length > 0) {
    console.error(`Completed with failures: ${failures.join(', ')}`);
    process.exit(1);
  }
  console.log(`✅ All ${targets.length} Hypercars imported & Draco-compressed cleanly!`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
