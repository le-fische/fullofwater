import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { REDBULL_RB22_2026, RB22_BOP_OVERLAYS, RB22_VEHICLE_ID } from '../../src/vehicles/redbull-rb22/rb22-profile';

const DEFAULT_4K_INPUT = '/Users/le/Downloads/2026_redbull_rb22.glb';
const DEFAULT_1K_INPUT = '/Users/le/Downloads/2026_redbull_rb22 (1).glb';
const SCRATCH_INPUT = path.resolve('scratch/car-imports/redbull_rb22_2026.glb');

function argVal(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function resolveInputGlb(): string {
  const explicit = argVal('--input');
  if (explicit && fs.existsSync(explicit)) return path.resolve(explicit);
  if (fs.existsSync(SCRATCH_INPUT)) return SCRATCH_INPUT;
  if (fs.existsSync(DEFAULT_4K_INPUT)) return DEFAULT_4K_INPUT;
  if (fs.existsSync(DEFAULT_1K_INPUT)) return DEFAULT_1K_INPUT;
  throw new Error('Could not find RB22 source GLB. Pass --input <path/to/2026_redbull_rb22.glb>.');
}

function writeAssetMetadata(): void {
  const outDir = path.resolve('public/assets/cars', RB22_VEHICLE_ID);
  fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(
    path.join(outDir, 'profile.json'),
    JSON.stringify(REDBULL_RB22_2026, null, 2) + '\n'
  );

  for (const bop of RB22_BOP_OVERLAYS) {
    fs.writeFileSync(
      path.join(outDir, `${bop.id}.bop.json`),
      JSON.stringify(bop, null, 2) + '\n'
    );
  }

  const audioManifest = {
    version: 1,
    vehicleId: RB22_VEHICLE_ID,
    displayName: REDBULL_RB22_2026.name,
    engine: {
      idleRpm: 4200,
      redlineRpm: 15000,
      firingOrdersPerRev: 3,
      fallback: {
        harmonicMultipliers: [1, 2, 3],
        harmonicWeights: [0.68, 0.24, 0.08],
        subWeight: 0.25,
        waveshaperDrive: 3.1,
        formantHz: 620,
        formantQ: 2.2,
        intakeResonanceHz: 1180,
        overrunCrackleGain: 0.12,
        revUpGain: 0.16,
        revDownGain: 0.14,
      },
    },
    drivetrain: {
      gearMeshTeeth: 24,
      diffWhineRatio: 4.82,
      straightCutGain: 0.42,
      overrunChatterGain: 0.18,
      lowPassCutoffHz: 5200,
    },
    hybrid: {
      enabled: true,
      baseFreqHz: 320,
      maxFreqHz: 2450,
      deployGain: 0.24,
      regenGain: 0.28,
    },
    ignition: {
      crankHz: 52,
      flareRpm: 6800,
    },
  };
  fs.writeFileSync(
    path.join(outDir, 'audio.json'),
    JSON.stringify(audioManifest, null, 2) + '\n'
  );

  const attrPath = path.resolve('public/assets/cars/ATTRIBUTION.md');
  let attr = fs.readFileSync(attrPath, 'utf8');
  const row = `| \`${RB22_VEHICLE_ID}\` | \`public/assets/cars/${RB22_VEHICLE_ID}/model.glb\` | \`cc_glb\` | CC-BY 4.0 | Dave Love SketchFab (https://sketchfab.com/3d-models/2026-redbull-rb22-0a3d24a58e0549d591a5a48c22eec383) |`;
  const rowRe = new RegExp(`^\\|\\s*\\\`${RB22_VEHICLE_ID}\\\`.*$`, 'm');
  attr = rowRe.test(attr) ? attr.replace(rowRe, row) : `${attr.trimEnd()}\n${row}\n`;
  fs.writeFileSync(attrPath, attr);
}

function main(): void {
  const inputGlb = resolveInputGlb();
  const outGlb = path.resolve('public/assets/cars', RB22_VEHICLE_ID, 'model.glb');
  const pyScript = path.resolve('scripts/car-pipeline/process_rb22_glb.py');

  console.log(`Processing RB22 GLB: ${inputGlb} -> ${outGlb}`);
  execFileSync('python3', [pyScript, inputGlb, outGlb], { stdio: 'inherit' });

  const stat = fs.statSync(outGlb);
  if (stat.size > 12 * 1024 * 1024) {
    throw new Error(`RB22 GLB exceeds 12 MB budget: ${(stat.size / 1048576).toFixed(2)} MB`);
  }

  writeAssetMetadata();
  console.log(`✅ RB22 runtime assets ready at public/assets/cars/${RB22_VEHICLE_ID}/ (${(stat.size / 1048576).toFixed(2)} MB)`);
}

main();
