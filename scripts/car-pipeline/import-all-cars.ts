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
  group: 'gt_lmp' | 'f1_2026' | 'n24_nls_lemans' | 'nls_wave2';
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

  // 17 N24 / NLS / Le Mans Expansion Pack models
  {
    vehicleId: 'genesis_gmr_001',
    group: 'n24_nls_lemans',
    targetLengthM: 5.05,
    clayPrimary: '#f97316',
    clayAccent: '#09090b',
    clayRim: '#18181b',
    candidates: [
      { uid: 'b78356b7cea64044839219c44329ff82', author: 'typh12', license: 'CC-BY 4.0', name: '2026 Genesis GMR-001 Hypercar' },
      { uid: '88965db4db194222b9048f946ca5c0eb', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'Genesis GMR-001 (alt)' },
    ],
  },
  {
    vehicleId: 'glickenhaus_scg_007',
    group: 'n24_nls_lemans',
    targetLengthM: 4.99,
    clayPrimary: '#0284c7',
    clayAccent: '#f8fafc',
    clayRim: '#18181b',
    candidates: [
      { uid: '5abcb7a4df034dc3b0775541456d1621', author: 'MattDoesBlender', license: 'CC-BY-NC-SA 4.0', name: 'glickenhaus scg 007' },
    ],
  },
  {
    vehicleId: 'isotta_fraschini_tipo6',
    group: 'n24_nls_lemans',
    targetLengthM: 5.00,
    clayPrimary: '#dc2626',
    clayAccent: '#f8fafc',
    clayRim: '#18181b',
    candidates: [
      { uid: 'ae6607405db8486b902859e5bbc6a9fb', author: 'MattDoesBlender', license: 'CC-BY 4.0', name: 'Isotta Fraschini Tipo 6 LMH-C' },
    ],
  },
  {
    vehicleId: 'dallara_p217_gibson',
    group: 'n24_nls_lemans',
    targetLengthM: 4.75,
    clayPrimary: '#0284c7',
    clayAccent: '#f97316',
    clayRim: '#18181b',
    candidates: [
      { uid: '37d256539a2b4b078d94d0fee8eab8d6', author: 'MattDoesBlender', license: 'CC-BY-NC-SA 4.0', name: 'dallara_p217' },
      { uid: 'cc062880d32e49eebc70255ce1483853', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'Dallara P217 (alt)' },
    ],
  },
  {
    vehicleId: 'porsche_911_gt3_cup_992',
    group: 'n24_nls_lemans',
    targetLengthM: 4.58,
    clayPrimary: '#f8fafc',
    clayAccent: '#dc2626',
    clayRim: '#18181b',
    candidates: [
      { uid: 'ec060d1a7b884caeaf6e28137e628061', author: 'MattDoesBlender', license: 'CC-BY 4.0', name: '992 Cup' },
      { uid: '7d9c91fee3ae408e8f4a4283b619260a', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'Porsche 911 GT3 Cup (alt)' },
    ],
  },
  {
    vehicleId: 'bmw_m2_cs_racing',
    group: 'n24_nls_lemans',
    targetLengthM: 4.46,
    clayPrimary: '#f8fafc',
    clayAccent: '#2563eb',
    clayRim: '#18181b',
    candidates: [
      { uid: 'd4d6bd0bfae445128dd01e095dd081d3', author: 'RPMRender', license: 'Free Standard', name: 'BMW M2 CS' },
      { uid: '2646bbfd6b1f4fe0ad68eb70dc6bc9ca', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'BMW M2 CS Racing (alt)' },
    ],
  },
  {
    vehicleId: 'scg_004c',
    group: 'n24_nls_lemans',
    targetLengthM: 4.62,
    clayPrimary: '#dc2626',
    clayAccent: '#f8fafc',
    clayRim: '#18181b',
    candidates: [
      { uid: 'de1b2e02fb094e09a54bc27c72912852', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2020 SCG 004C' },
      { uid: '4203e7716c364da49331677d68959aa4', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'Glickenhaus SCG 004C (alt)' },
    ],
  },
  {
    vehicleId: 'ktm_xbow_gt2',
    group: 'n24_nls_lemans',
    targetLengthM: 4.63,
    clayPrimary: '#f97316',
    clayAccent: '#18181b',
    clayRim: '#18181b',
    candidates: [
      { uid: '9d1c816e89da47fc89700903b021e4cd', author: 'JUSTGAME', license: 'CC-BY 4.0', name: 'KTM X- Bow GTX' },
      { uid: '8b0c444c2d414e86b544e51071a39631', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'KTM X-Bow GT2 (alt)' },
      { uid: 'e21d3c6bd5a347e8b4024306a55804c4', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'KTM X-Bow GT2 (alt2)' },
    ],
  },
  {
    vehicleId: 'bmw_m4_gt4',
    group: 'n24_nls_lemans',
    targetLengthM: 4.76,
    clayPrimary: '#f8fafc',
    clayAccent: '#2563eb',
    clayRim: '#18181b',
    candidates: [
      { uid: '950f5b87902643a3b6127b639c4ef937', author: 'Ddiaz Design', license: 'CC-BY 4.0', name: '2018 BMW M4 F82 GT4' },
      { uid: '30d6f0748d5d4407a71af895b3770028', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'BMW M4 GT4 (alt)' },
      { uid: 'ba1c49cdd29d4a2c975fd19ad5e28ec1', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'BMW M4 GT4 (alt2)' },
    ],
  },
  {
    vehicleId: 'mercedes_amg_gt4',
    group: 'n24_nls_lemans',
    targetLengthM: 4.62,
    clayPrimary: '#64748b',
    clayAccent: '#14b8a6',
    clayRim: '#18181b',
    candidates: [
      { uid: '27ca7f92ae284ec58962e1b5e34deb65', author: 'vecarz', license: 'CC-BY-NC-SA 4.0', name: 'Mercedes AMG GT4' },
      { uid: '406f3e46c0114577b9bcdd57d2138e3f', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'Mercedes-AMG GT4 (alt)' },
      { uid: '9ba52d25081548faa649c2769e507eb5', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'Mercedes-AMG GT4 (alt2)' },
    ],
  },
  {
    vehicleId: 'audi_r8_lms_gt4',
    group: 'n24_nls_lemans',
    targetLengthM: 4.47,
    clayPrimary: '#94a3b8',
    clayAccent: '#dc2626',
    clayRim: '#18181b',
    candidates: [
      { uid: '66d16ad682be48209586afa55925fd8c', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2017 Audi R8 LMS GT4' },
      { uid: '72e3857e50e04bb0b4d4e443495917f9', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'Audi R8 LMS GT4 (alt)' },
    ],
  },
  {
    vehicleId: 'aston_martin_vantage_gt4',
    group: 'n24_nls_lemans',
    targetLengthM: 4.47,
    clayPrimary: '#065f46',
    clayAccent: '#a3e635',
    clayRim: '#18181b',
    candidates: [
      { uid: '75ca92f8d548470d83a7daaacb100bc5', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2020 Aston Martin Vantage 59 AMR' },
    ],
  },
  {
    vehicleId: 'alpine_a110_gt4',
    group: 'n24_nls_lemans',
    targetLengthM: 4.18,
    clayPrimary: '#2563eb',
    clayAccent: '#f8fafc',
    clayRim: '#18181b',
    candidates: [
      { uid: '5d512b006208454bae137e3b3b08b732', author: 'vecarz', license: 'CC-BY 4.0', name: 'A110 GT4 Alpine Team 2024' },
      { uid: '7dc988bfd038404c849566364a79b03c', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'Alpine A110 GT4 (alt)' },
    ],
  },
  {
    vehicleId: 'mclaren_artura_gt4',
    group: 'n24_nls_lemans',
    targetLengthM: 4.54,
    clayPrimary: '#f97316',
    clayAccent: '#18181b',
    clayRim: '#18181b',
    candidates: [
      { uid: '13fe32f1216147a8853084be1afa540e', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2023 McLaren Artura GT4' },
    ],
  },
  {
    vehicleId: 'cupra_leon_tcr',
    group: 'n24_nls_lemans',
    targetLengthM: 4.40,
    clayPrimary: '#334155',
    clayAccent: '#eab308',
    clayRim: '#18181b',
    candidates: [
      { uid: 'bc7bcca1130d47169c256aec03fb69a2', author: 'BloxBloger', license: 'CC-BY-NC 4.0', name: '2020 Seat Leon Cupra Competicion' },
      { uid: '35de0f788aa04ce5b9ebb390781645f1', author: 'Sketchfab Creator', license: 'CC-BY 4.0', name: 'Cupra Leon TCR (alt)' },
    ],
  },

  // 37 Wave-2: Full NLS (2026 Sportwarte Trophy), ADAC 24h Nürburgring & Le Mans
  {
    vehicleId: 'vanwall_vandervell_680', group: 'nls_wave2', targetLengthM: 5.00,
    clayPrimary: '#16a34a', clayAccent: '#09090b', clayRim: '#18181b',
    candidates: [
      { uid: 'bc8b377642b64d94b39887f250144094', author: 'MattDoesBlender', license: 'CC-BY-NC-SA 4.0', name: 'LMDH VANWALL Vandervell 80 680' },
    ],
  },
  {
    vehicleId: 'nissan_gtr_nismo_gt3', group: 'nls_wave2', targetLengthM: 4.82,
    clayPrimary: '#dc2626', clayAccent: '#f8fafc', clayRim: '#18181b',
    candidates: [
      { uid: '1061f7970dc84b6dad0a363540fbc102', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2015 Nissan GT-R Nismo GT3 (R35)' },
      { uid: '5b5b07c776294f1ba0a045e0f5987316', author: 'vecarz', license: 'CC-BY 4.0', name: 'GT-R NISMO GT3' },
      { uid: '7497eb706fc046a2ab39a4af1ea57bb8', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2018 Nissan GT-R NISMO GT3' },
    ],
  },
  {
    vehicleId: 'bentley_continental_gt3', group: 'nls_wave2', targetLengthM: 4.86,
    clayPrimary: '#15803d', clayAccent: '#f8fafc', clayRim: '#18181b',
    candidates: [
      { uid: '07e774a3df514efb9d6527b67e3feb33', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2020 Bentley Continental GT3' },
      { uid: '9f24126ba6cc466a938dc4ed46172534', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2021 Bentley Continental GT3 Pikes Peak' },
    ],
  },
  {
    vehicleId: 'acura_nsx_gt3', group: 'nls_wave2', targetLengthM: 4.61,
    clayPrimary: '#ef4444', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: 'af325e4553e74b1f9b57e277da245254', author: 'toddeppe', license: 'CC-BY 4.0', name: 'Acura NSX GT3' },
      { uid: '72b01db86f9d462aa6666d2882b69ed2', author: 'OUTPISTON', license: 'CC-BY-NC-SA 4.0', name: '2018 Acura NSX GT3' },
      { uid: 'a35b248a148743b894c7312522b12068', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2020 Acura NSX' },
    ],
  },
  {
    vehicleId: 'ferrari_488_gt3', group: 'nls_wave2', targetLengthM: 4.63,
    clayPrimary: '#dc2626', clayAccent: '#facc15', clayRim: '#18181b',
    candidates: [
      { uid: 'bb14ee3833564f349a317d704a506cd3', author: 'Ddiaz Design', license: 'CC-BY 4.0', name: '2018 Ferrari 488 GT3' },
      { uid: 'f84da5945d9148dfb231db9af8c213cf', author: 'vecarz', license: 'CC-BY 4.0', name: 'Ferrari 488 GT3 VistaJet' },
    ],
  },
  {
    vehicleId: 'ford_gt_lm_gte', group: 'nls_wave2', targetLengthM: 4.78,
    clayPrimary: '#2563eb', clayAccent: '#f8fafc', clayRim: '#18181b',
    candidates: [
      { uid: 'f1d1d6b28be14293ac06a446e7341346', author: 'MattDoesBlender', license: 'CC-BY 4.0', name: 'Ford_GT_LM_GTE_Ford_Chip_Ganassi_1104' },
      { uid: 'd46ac634d2a84a23bf6d7532bfb07ccb', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2016 Ford GT LM GTE' },
      { uid: '8c04656a19164cda9fe857a663cd6fbc', author: 'MattDoesBlender', license: 'CC-BY 4.0', name: 'Ford_GT_LM_GTE_Ford_Chip_Ganassi_1106' },
    ],
  },
  {
    vehicleId: 'corvette_c8r_gte', group: 'nls_wave2', targetLengthM: 4.68,
    clayPrimary: '#eab308', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: 'a323ad3ec049485eb1162efd1b960b25', author: 'Ddiaz Design', license: 'CC-BY 4.0', name: '2020 Chevrolet Corvette C8.R' },
    ],
  },
  {
    vehicleId: 'porsche_911_gt2_rs_clubsport', group: 'nls_wave2', targetLengthM: 4.74,
    clayPrimary: '#dc2626', clayAccent: '#f8fafc', clayRim: '#18181b',
    candidates: [
      { uid: '97947fc2a58b4e8b8ffa95e827a792e6', author: 'DisneyCars', license: 'CC-BY 4.0', name: '2019 Porsche 911 GT2 RS Clubsport (991.2)' },
      { uid: 'd079b1eef64b46de8b2699e079a616ab', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2019 Porsche 911 GT2 RS Clubsport 23 Salzburg' },
    ],
  },
  {
    vehicleId: 'maserati_mc20_gt2', group: 'nls_wave2', targetLengthM: 4.82,
    clayPrimary: '#0ea5e9', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: '3cd5652a533e416cb3b1c0a688533570', author: 'MattDoesBlender', license: 'CC-BY 4.0', name: 'Maserati Mc20 Gt2' },
    ],
  },
  {
    vehicleId: 'bmw_m3_e46_gtr', group: 'nls_wave2', targetLengthM: 4.61,
    clayPrimary: '#f8fafc', clayAccent: '#2563eb', clayRim: '#18181b',
    candidates: [
      { uid: '2999936a393340c0a389c6bd31961a63', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2005 BMW M3 E46 GTR' },
      { uid: '7deca432dbda4298893988813528b9c8', author: 'kevin', license: 'CC-BY 4.0', name: '2001 BMW M3 GTR (E46)' },
      { uid: '7f060f9d44b74c34a5184399a6cfc6d7', author: 'ALEX. K.', license: 'CC-BY-NC 4.0', name: 'BMW M3 GTR E46 Street' },
    ],
  },
  {
    vehicleId: 'bmw_m3_e92_gt2', group: 'nls_wave2', targetLengthM: 4.66,
    clayPrimary: '#f8fafc', clayAccent: '#2563eb', clayRim: '#18181b',
    candidates: [
      { uid: '7266acc392424876922b59fae5f38e2c', author: 'Mona x Supercars', license: 'CC-BY 4.0', name: 'BMW M3 GT2 (E92)' },
      { uid: '74af696920ef4d7e8bcf268ca603bf59', author: 'OUTPISTON', license: 'CC-BY-NC-SA 4.0', name: '2009 BMW M3 GT2 #92 Rahal Letterman' },
    ],
  },
  {
    vehicleId: 'lamborghini_huracan_super_trofeo', group: 'nls_wave2', targetLengthM: 4.55,
    clayPrimary: '#84cc16', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: '9b9305754f644509ac7d8913fc5707a3', author: 'kevin', license: 'CC-BY 4.0', name: '2022 Lamborghini Huracan Super Trofeo EVO2' },
    ],
  },
  {
    vehicleId: 'ferrari_488_challenge_evo', group: 'nls_wave2', targetLengthM: 4.62,
    clayPrimary: '#dc2626', clayAccent: '#f8fafc', clayRim: '#18181b',
    candidates: [
      { uid: '0bf32544a2104244a8ff7c1fd68ce8a0', author: 'Ddiaz Design', license: 'CC-BY 4.0', name: '2021 Ferrari 488 Challenge EVO' },
      { uid: 'ecd56e1ef7aa4d3ca842b6bf09c6bb4e', author: 'amogusstrikesback2', license: 'CC-BY 4.0', name: 'ferrari 488 challenge evo' },
    ],
  },
  {
    vehicleId: 'bmw_325i_e90_challenge', group: 'nls_wave2', targetLengthM: 4.53,
    clayPrimary: '#38bdf8', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: 'e14e0b434bfc4fa5ae28c10fe9379fb4', author: 'Merc_TV', license: 'CC-BY 4.0', name: 'BMW 3 Series (E90) 2004-2012' },
      { uid: '28f0bc2f0083417a8e521150529034d6', author: 'rifdanzz', license: 'CC-BY 4.0', name: 'BMW 320i E90' },
    ],
  },
  {
    vehicleId: 'renault_clio_rs_cup', group: 'nls_wave2', targetLengthM: 4.09,
    clayPrimary: '#facc15', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: '2bcba971ee1a4882a2e7175b81f10417', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2013 Renault Clio RS CUP CAR' },
      { uid: '38f1a83283c141dca7eee8aa13e5a3f2', author: 'OUTPISTON', license: 'CC-BY-NC-SA 4.0', name: '2013 Renault Clio Cup' },
    ],
  },
  {
    vehicleId: 'nissan_z_gt4', group: 'nls_wave2', targetLengthM: 4.38,
    clayPrimary: '#f97316', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: 'd0bf1d00af3145658c2bdf21fab81a90', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2023 Nissan Z GT4' },
      { uid: '78140b1a2f53454f8d8fbfbe241c2eb4', author: '007', license: 'CC-BY 4.0', name: '2023 Nissan Z GT4 (alt)' },
    ],
  },
  {
    vehicleId: 'lotus_emira_gt4', group: 'nls_wave2', targetLengthM: 4.41,
    clayPrimary: '#10b981', clayAccent: '#eab308', clayRim: '#18181b',
    candidates: [
      { uid: '9cd34700537745c5a8e1a87b6a76c09a', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2023 Lotus Emira GT4' },
      { uid: '76018a87d145450899767d2fff52aa09', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2021 Lotus Emira GT4 Concept' },
      { uid: '440775785e97483ebe7f34ceb9d63794', author: 'Silyboy', license: 'CC-BY 4.0', name: '2022 Lotus Emira GT4' },
    ],
  },
  {
    vehicleId: 'ginetta_g55_gt4', group: 'nls_wave2', targetLengthM: 4.28,
    clayPrimary: '#f59e0b', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: '8d5fe726174344db9ec5894e8e54589f', author: 'JUSTGAME', license: 'CC-BY 4.0', name: 'Ginetta G55' },
      { uid: '56f7ee71b2cb42ab88142a9517f56b9a', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2011 Ginetta G60' },
    ],
  },
  {
    vehicleId: 'hyundai_elantra_n_tcr', group: 'nls_wave2', targetLengthM: 4.71,
    clayPrimary: '#0ea5e9', clayAccent: '#dc2626', clayRim: '#18181b',
    candidates: [
      { uid: '4ba1b1b0eb844e318cc708ada1f2f51f', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2024 Hyundai Elantra N' },
      { uid: '7e3ef2b4aa2a424eb0f0b05607a99bb3', author: 'Ddiaz Design', license: 'CC-BY-NC 4.0', name: '2022 Hyundai Elantra N' },
    ],
  },
  {
    vehicleId: 'alfa_romeo_giulietta_tcr', group: 'nls_wave2', targetLengthM: 4.35,
    clayPrimary: '#ef4444', clayAccent: '#f8fafc', clayRim: '#18181b',
    candidates: [
      { uid: 'b3b3a62236244d1cb60c16307cfb4740', author: 'OUTPISTON', license: 'CC-BY-NC-SA 4.0', name: '2016 Alfa Romeo Giulietta TCR' },
      { uid: '3bb2d7651316402188713c995c2b51a5', author: 'VuckyZ', license: 'CC-BY 4.0', name: '2016 Alfa Romeo Giulietta TCR (RR3)' },
    ],
  },
  {
    vehicleId: 'vw_golf_gti_clubsport_24h', group: 'nls_wave2', targetLengthM: 4.27,
    clayPrimary: '#22c55e', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: '492301d401ea4fb7bb1cb63e980051d0', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2016 Volkswagen Golf GTI Clubsport Mk7' },
      { uid: '93f2b79c56c14b269fbe914205c4712e', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2014 Volkswagen Golf GTI Mk7' },
    ],
  },
  {
    vehicleId: 'subaru_wrx_sti_nbr', group: 'nls_wave2', targetLengthM: 4.60,
    clayPrimary: '#2563eb', clayAccent: '#facc15', clayRim: '#18181b',
    candidates: [
      { uid: '13242111d4ae4c7b860a2c445239b758', author: 'amogusstrikesback2', license: 'CC-BY 4.0', name: 'subaru impreza wrx sti s206 nbr' },
    ],
  },
  {
    vehicleId: 'mini_jcw_gp_sp3t', group: 'nls_wave2', targetLengthM: 3.88,
    clayPrimary: '#ef4444', clayAccent: '#334155', clayRim: '#18181b',
    candidates: [
      { uid: 'f8fa0409d83a4b099590dbcc7884a908', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2020 Mini John Cooper Works GP' },
      { uid: '1b628ba826f04ba79823ef62dccaa0df', author: 'DisneyCars', license: 'CC-BY 4.0', name: '2011 Mini John Cooper Works (R56)' },
    ],
  },
  {
    vehicleId: 'toyota_gr_yaris_sp2t', group: 'nls_wave2', targetLengthM: 4.00,
    clayPrimary: '#e11d48', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: '1c2ce5ff548f4ab49d72183d1e0f2afe', author: 'vecarz', license: 'CC-BY 4.0', name: 'Toyota GR Yaris Rally WRC' },
      { uid: '98e6611ad034451982b6a9908c63fc47', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2021 Toyota GR Yaris' },
    ],
  },
  {
    vehicleId: 'honda_civic_type_r_h2', group: 'nls_wave2', targetLengthM: 4.59,
    clayPrimary: '#f8fafc', clayAccent: '#dc2626', clayRim: '#18181b',
    candidates: [
      { uid: '8c9484184a2b4254aafd67418b8c18db', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2023 Honda Civic Type R' },
      { uid: 'b9604dd71c6546ec842702682019492a', author: 'tiedtke', license: 'CC-BY 4.0', name: 'Honda Civic Type R -98' },
    ],
  },
  {
    vehicleId: 'dacia_logan_n24', group: 'nls_wave2', targetLengthM: 4.29,
    clayPrimary: '#0ea5e9', clayAccent: '#f8fafc', clayRim: '#18181b',
    candidates: [
      { uid: 'f684b20ac24e4a17b15cb0c1028ac334', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2026 Dacia Logan Ollis Garage Racing' },
      { uid: 'bd250be9928342a9b6f632d80da1fdc3', author: 'Dave Love SketchFab', license: 'CC-BY 4.0', name: '2009 Dacia Logan' },
    ],
  },
  {
    vehicleId: 'porsche_cayman_981_v6', group: 'nls_wave2', targetLengthM: 4.38,
    clayPrimary: '#facc15', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: '03e383400bb74626bcdedbbe198a5849', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2014 Porsche Cayman S (981)' },
      { uid: '0b210ff1ee3e4f75acf3fd31e6b1b298', author: 'vecarz', license: 'CC-BY 4.0', name: 'Porsche 718 Cayman GT4 2020' },
    ],
  },
  {
    vehicleId: 'bmw_330i_g20_vt2', group: 'nls_wave2', targetLengthM: 4.71,
    clayPrimary: '#3b82f6', clayAccent: '#f8fafc', clayRim: '#18181b',
    candidates: [
      { uid: 'a587961a125340738ca1c6ba53c57cd8', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2025 BMW 330i xDrive' },
      { uid: '0360b93a5d504c97adcfd52296ef88c9', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2019 BMW 330i M Sport' },
    ],
  },
  {
    vehicleId: 'vw_scirocco_r_vt2', group: 'nls_wave2', targetLengthM: 4.26,
    clayPrimary: '#38bdf8', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: '65a3bacfe328426baaff2843c1884bf1', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2015 Volkswagen Scirocco R' },
      { uid: '678ba41d2bd74e7791f91a5ffcac478b', author: 'Merc_TV', license: 'CC-BY 4.0', name: 'Volkswagen Scirocco 2008-2017' },
    ],
  },
  {
    vehicleId: 'audi_s3_vt2', group: 'nls_wave2', targetLengthM: 4.32,
    clayPrimary: '#94a3b8', clayAccent: '#dc2626', clayRim: '#18181b',
    candidates: [
      { uid: '6cfe7fdcb8ea43699ee11049057706ea', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2007 Audi S3' },
      { uid: '9c3afd8e62c7486b81d7d2d258f02c5b', author: 'Gerda', license: 'Free Standard', name: 'Audi S3 Sportback 8Y' },
    ],
  },
  {
    vehicleId: 'toyota_gt86_v3', group: 'nls_wave2', targetLengthM: 4.24,
    clayPrimary: '#ef4444', clayAccent: '#f8fafc', clayRim: '#18181b',
    candidates: [
      { uid: '388d400c7b944e1c82e7431c45ea5f1a', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2017 Pandem FRS/BRZ GT Wing' },
      { uid: '815691bbc8cd459fb0fafea2d7a02df7', author: 'Swiss_Fox', license: 'CC-BY 4.0', name: 'Rocketbunny GT86' },
    ],
  },
  {
    vehicleId: 'mazda_mx5_nd_cup', group: 'nls_wave2', targetLengthM: 3.92,
    clayPrimary: '#dc2626', clayAccent: '#18181b', clayRim: '#18181b',
    candidates: [
      { uid: '4abed89f152b4196b96b6fd1a2ec771e', author: 'Ddiaz Design', license: 'CC-BY-NC-SA 4.0', name: '2015 Pandem V1 Mazda ND MX-5 Miata' },
      { uid: 'd51fcd44b74f4daf8012c41e0400c041', author: 'Lexyc16', license: 'CC-BY 4.0', name: 'Mazda Miata MX-5 NA' },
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

function resolvePythonBin(): string {
  const candidates = [process.env.PYTHON_BIN, '/usr/bin/python3', 'python3'].filter(Boolean) as string[];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['-c', 'from PIL import Image'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  return 'python3';
}

const PYTHON_BIN = resolvePythonBin();

async function importSpec(spec: CarImportSpec, token: string, maxTex: number): Promise<{ ok: boolean; report?: any; err?: string }> {
  const entry = VehicleRegistry.getVehicle(spec.vehicleId);
  const cacheDir = path.resolve('scratch/car-imports', spec.vehicleId);
  fs.mkdirSync(cacheDir, { recursive: true });

  const outGlb = spec.outDir
    ? path.resolve(spec.outDir, 'model.glb')
    : path.resolve('public', entry.modelPath.replace(/^\//, ''));
  const reportPath = path.resolve(path.dirname(outGlb), 'import-manifest.json');
  const pyScript = path.resolve('scripts/car-pipeline/process_hypercar_glb.py');

  const runPy = (rawPath: string, texLimit = maxTex) => {
    const args = [
      pyScript, rawPath, outGlb,
      '--vehicle-id', spec.vehicleId,
      '--target-length', String(spec.targetLengthM),
      '--wheelbase', String(entry.chassis.wheelbaseM),
      '--front-weight', String(entry.chassis.frontWeightFraction),
      '--track-front', String(entry.chassis.trackFrontM),
      '--track-rear', String(entry.chassis.trackRearM),
      '--tire-radius', String(entry.tires.front.radiusM),
      '--max-tex', String(texLimit),
      '--clay-primary', spec.clayPrimary,
      '--clay-accent', spec.clayAccent,
      '--clay-rim', spec.clayRim,
      '--report-json', reportPath,
    ];
    execFileSync(PYTHON_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    return JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  };

  for (const cand of spec.candidates) {
    const cachedGlb = path.join(cacheDir, `${cand.uid}.glb`);
    const cachedDir = path.join(cacheDir, `${cand.uid}_gltf`);
    const cachedZip = path.join(cacheDir, `${cand.uid}.zip`);

    const tryRun = (raw: string) => {
      try {
        let rep = runPy(raw, maxTex);
        const wc = rep.wheelParts || {};
        const hasAllWheels = ['FL', 'FR', 'RL', 'RR'].every((c) => (wc[c] ?? 0) > 0);
        if (!hasAllWheels) {
          console.warn(`  ⚠️ [${spec.vehicleId}] ${cand.uid} missing wheels ${JSON.stringify(wc)}`);
          return null;
        }
        if (rep.mb > 11.8 && maxTex > 256) {
          console.log(`  ↻ [${spec.vehicleId}] ${cand.uid} is ${rep.mb} MB (>11.8 MB), retrying --max-tex 256...`);
          rep = runPy(raw, 256);
        }
        if (rep.mb > 12.0) {
          console.warn(`  ⚠️ [${spec.vehicleId}] ${cand.uid} too large (${rep.mb} MB > 12.0 MB)`);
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
