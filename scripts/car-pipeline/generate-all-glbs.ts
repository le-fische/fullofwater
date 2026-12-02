import fs from 'node:fs';
import path from 'node:path';
import { VehicleRegistry } from '../../src/common/vehicle-registry';
import { generateSpecGlb, SpecGlbStyle } from './build-spec-glb';

const STYLES: Record<string, SpecGlbStyle> = {
  formula_apex_2026: { silhouette: 'formula_2026', primaryHex: 0x0ea5e9, accentHex: 0xf8fafc },
  porsche_963_lmdh: { silhouette: 'hypercar_lmh_lmdh', primaryHex: 0xdc2626, accentHex: 0xf8fafc },
  oreca_07_gibson: { silhouette: 'lmp_prototype', primaryHex: 0x0284c7, accentHex: 0xf8fafc },
  ferrari_296_gt3: { silhouette: 'gt_mid_engine', primaryHex: 0xdc2626, accentHex: 0xfacc15 },
  bmw_m4_gt3: { silhouette: 'gt_front_engine', primaryHex: 0xf8fafc, accentHex: 0x2563eb },
  corvette_z06_gt3_r: { silhouette: 'gt_mid_engine', primaryHex: 0xeab308, accentHex: 0x18181b },
  ferrari_499p: { silhouette: 'hypercar_lmh_lmdh', primaryHex: 0xdc2626, accentHex: 0xfacc15 },
  toyota_gr010: { silhouette: 'hypercar_lmh_lmdh', primaryHex: 0x18181b, accentHex: 0xdc2626 },
  cadillac_v_series_r: { silhouette: 'hypercar_lmh_lmdh', primaryHex: 0xfacc15, accentHex: 0x18181b },
  bmw_m_hybrid_v8: { silhouette: 'hypercar_lmh_lmdh', primaryHex: 0xf8fafc, accentHex: 0xef4444 },
  acura_arx_06: { silhouette: 'hypercar_lmh_lmdh', primaryHex: 0x2563eb, accentHex: 0xf8fafc },
  alpine_a424: { silhouette: 'hypercar_lmh_lmdh', primaryHex: 0x1d4ed8, accentHex: 0xec4899 },
  peugeot_9x8_2024: { silhouette: 'hypercar_lmh_lmdh', primaryHex: 0x27272a, accentHex: 0x84cc16, wingless: false },
  lamborghini_sc63: { silhouette: 'hypercar_lmh_lmdh', primaryHex: 0x22c55e, accentHex: 0x18181b },
  ligier_js_p320: { silhouette: 'lmp_prototype', primaryHex: 0x0ea5e9, accentHex: 0xf8fafc },
  aston_martin_vantage_gt3_evo: { silhouette: 'gt_front_engine', primaryHex: 0x065f46, accentHex: 0xa3e635 },
  ford_mustang_gt3: { silhouette: 'gt_front_engine', primaryHex: 0x1d4ed8, accentHex: 0xf8fafc },
  mercedes_amg_gt3_evo: { silhouette: 'gt_front_engine', primaryHex: 0x94a3b8, accentHex: 0x14b8a6 },
  audi_r8_lms_gt3_evo2: { silhouette: 'gt_mid_engine', primaryHex: 0x334155, accentHex: 0xdc2626 },
  mclaren_720s_gt3_evo: { silhouette: 'gt_mid_engine', primaryHex: 0xf97316, accentHex: 0x18181b },
  porsche_718_cayman_gt4_rs: { silhouette: 'gt_mid_engine', primaryHex: 0xfacc15, accentHex: 0x18181b },
  toyota_gr_supra_gt4_evo: { silhouette: 'gt_front_engine', primaryHex: 0xdc2626, accentHex: 0xf8fafc },
  autorickshaw_tuk_tuk: { silhouette: 'sandbox_tuk_tuk', primaryHex: 0x16a34a, accentHex: 0xfacc15 },
};

async function main(): Promise<void> {
  const attributionLines = [
    '# Vehicle 3D Model Attribution & Licensing Log',
    '',
    'All runtime vehicle 3D models in `public/assets/cars/` are either verified open-licensed assets (`CC0`, `CC-BY 4.0`, `CC-BY-SA 4.0`, `MIT`, `Apache-2.0`) or generated cleanly in-repo (`procedural_spec`) via `scripts/car-pipeline/build-spec-glb.ts`.',
    '',
    '| Vehicle ID | Asset Path | Tier | License | Author / Source |',
    '|---|---|---|---|---|',
    '| `porsche_911_rsr_19_992` | `public/assets/cars/porsche_992_rsr/model.glb` | `cc_glb` | CC-BY-SA 4.0 | Karol Miklas (Porsche 911 Carrera 4S 992 adapted with RSR aero) |',
    '| `porsche_992_gt3_street` | `public/assets/cars/porsche_992_rsr/model.glb` | `shared_992` | CC-BY-SA 4.0 | Shared 992 chassis by Karol Miklas |',
    '| `porsche_911_gt3_cup_992` | `public/assets/cars/porsche_992_rsr/model.glb` | `shared_992` | CC-BY-SA 4.0 | Shared 992 chassis by Karol Miklas |',
  ];

  const wrapOverrides: Record<string, { wrapBounds: unknown; modelOffset: [number, number, number] }> = {};

  for (const entry of VehicleRegistry.getAllVehicles()) {
    const style = STYLES[entry.id];
    if (!style) {
      if (entry.id === 'tuk_tuk_turbo_hayabusa') {
        attributionLines.push(
          `| \`${entry.id}\` | \`public/assets/cars/autorickshaw_tuk_tuk/model.glb\` | \`procedural_spec\` | MIT (in-repo) | Shared parametric Tuk-Tuk GLB (\`scripts/car-pipeline/build-spec-glb.ts\`) |`
        );
      }
      continue;
    }

    const res = await generateSpecGlb(entry, style);
    const sizeKb = (fs.statSync(res.glbPath).size / 1024).toFixed(1);
    console.log(`Generated ${entry.id}: ${res.glbPath} (${sizeKb} KB), offset=${JSON.stringify(res.modelOffset)}`);
    wrapOverrides[entry.id] = { wrapBounds: res.wrapBounds, modelOffset: res.modelOffset };
    attributionLines.push(
      `| \`${entry.id}\` | \`public${entry.modelPath}\` | \`procedural_spec\` | MIT (in-repo) | Parametric motorsport GLB (\`scripts/car-pipeline/build-spec-glb.ts\`) |`
    );
  }

  fs.writeFileSync(path.resolve(process.cwd(), 'public/assets/cars/ATTRIBUTION.md'), attributionLines.join('\n') + '\n');
  console.log('Updated public/assets/cars/ATTRIBUTION.md');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
