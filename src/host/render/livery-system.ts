import * as THREE from 'three';
import { VehicleWrapBounds } from '../../common/vehicle-registry';
import { StandardWrapMapper } from './standard-wrap-mapper';
import {
  RB22_LIVERIES,
  ensureUniqueGeometryForWrap,
  restoreOriginalModelMaterials,
  setFactoryDecalsVisible,
} from '../../vehicles/redbull-rb22/rb22-livery';
import { P963_LIVERIES } from '../../vehicles/porsche-963/p963-livery';

export type CustomLiveryPattern = 'stripes' | 'penske' | 'stealth' | 'weissach' | 'grello' | 'rothmans';

export interface CustomLiveryConfig {
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  rimColor: string;
  caliperColor: string;
  carbonFinish: 'matte' | 'gloss';
  decalType: CustomLiveryPattern;
}

const CUSTOM_LIVERY_STORAGE_PREFIX = 'fow_custom_livery_v1_';

function safeHex(hex: string, fallback: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(hex.trim()) ? hex.trim().toLowerCase() : fallback;
}

export function customConfigFromLivery(livery: LiveryTheme): CustomLiveryConfig {
  const validPatterns = new Set<CustomLiveryPattern>(['stripes', 'penske', 'stealth', 'weissach', 'grello', 'rothmans']);
  const pattern = validPatterns.has(livery.decalType as CustomLiveryPattern)
    ? (livery.decalType as CustomLiveryPattern)
    : 'stripes';
  return {
    primaryColor: safeHex(livery.primaryColor, '#13203d'),
    secondaryColor: safeHex(livery.secondaryColor, '#dc2626'),
    accentColor: safeHex(livery.accentColor, '#facc15'),
    rimColor: safeHex(livery.rimColor, '#18181b'),
    caliperColor: safeHex(livery.caliperColor, '#dc2626'),
    carbonFinish: livery.carbonFinish === 'matte' ? 'matte' : 'gloss',
    decalType: pattern,
  };
}

export function buildCustomLiveryTheme(
  config: CustomLiveryConfig,
  vehicleId: string,
  carNumber: string
): LiveryTheme {
  return {
    id: `custom_${vehicleId}`,
    name: 'Custom Studio Wrap',
    team: 'Custom Livery Studio',
    carNumber: carNumber || '1',
    primaryColor: safeHex(config.primaryColor, '#13203d'),
    secondaryColor: safeHex(config.secondaryColor, '#dc2626'),
    accentColor: safeHex(config.accentColor, '#facc15'),
    caliperColor: safeHex(config.caliperColor || config.accentColor, '#facc15'),
    rimColor: safeHex(config.rimColor, '#18181b'),
    carbonFinish: config.carbonFinish === 'matte' ? 'matte' : 'gloss',
    decalType: config.decalType,
    preserveOriginalTextures: false,
    compatibleVehicles: [vehicleId],
  };
}

export function loadSavedCustomLivery(vehicleId: string): CustomLiveryConfig | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${CUSTOM_LIVERY_STORAGE_PREFIX}${vehicleId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomLiveryConfig>;
    if (!parsed || typeof parsed !== 'object') return null;
    const validPatterns = new Set<CustomLiveryPattern>(['stripes', 'penske', 'stealth', 'weissach', 'grello', 'rothmans']);
    return {
      primaryColor: safeHex(String(parsed.primaryColor ?? ''), '#13203d'),
      secondaryColor: safeHex(String(parsed.secondaryColor ?? ''), '#dc2626'),
      accentColor: safeHex(String(parsed.accentColor ?? ''), '#facc15'),
      rimColor: safeHex(String(parsed.rimColor ?? ''), '#18181b'),
      caliperColor: safeHex(String(parsed.caliperColor ?? ''), '#facc15'),
      carbonFinish: parsed.carbonFinish === 'matte' ? 'matte' : 'gloss',
      decalType: validPatterns.has(parsed.decalType as CustomLiveryPattern)
        ? (parsed.decalType as CustomLiveryPattern)
        : 'stripes',
    };
  } catch {
    return null;
  }
}

export function saveCustomLivery(vehicleId: string, config: CustomLiveryConfig | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const key = `${CUSTOM_LIVERY_STORAGE_PREFIX}${vehicleId}`;
    if (!config) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(config));
    }
  } catch {
    // Storage disabled or headless environment
  }
}

export interface LiveryTheme {
  id: string;
  name: string;
  team: string;
  carNumber: string;
  primaryColor: string;       // Body shell base (hex string)
  secondaryColor: string;     // Racing stripes / secondary panels (hex string)
  accentColor: string;        // Wing endplates / mirror caps (hex string)
  caliperColor: string;       // Brake calipers (hex string)
  rimColor: string;           // Centerlock rims (hex string)
  carbonFinish: 'matte' | 'gloss';
  paintFinish?: 'gloss' | 'satin' | 'matte' | 'metallic';
  decalType:
    | 'rexy'
    | 'weissach'
    | 'manthey'
    | 'martini'
    | 'rothmans'
    | 'pinkpig'
    | 'grello'
    | 'stealth'
    | 'stripes'
    | 'penske'
    | 'gazoo'
    | 'afcorse_yellow'
    | 'plaid'
    | 'm_camo'
    | 'jota_gold'
    | 'iron_dames'
    | 'alpine';
  preserveOriginalTextures?: boolean;
  compatibleVehicles?: string[];
  compatibleClasses?: string[];
}

const GT_992_RACE = ['porsche_911_rsr_19_992'];

// Authentic factory + real-world multi-team WEC / IMSA / SRO GTWC liveries.
// Every car defaults to its upscaled factory PBR GLB livery (where available).
export const PRESET_LIVERIES: LiveryTheme[] = [
  // Porsche 911 GT3 R (992)
  { id: 'porsche_992_gt3r_factory', name: 'Porsche 992 GT3 R (Factory)', team: 'Porsche Motorsport', carNumber: '911', primaryColor: '#18181b', secondaryColor: '#ef4444', accentColor: '#f8fafc', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: GT_992_RACE },
  { id: 'porsche_992_grello', name: 'Manthey EMA "Grello" #911', team: 'Manthey EMA', carNumber: '911', primaryColor: '#bef264', secondaryColor: '#15803d', accentColor: '#111827', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'grello', compatibleVehicles: GT_992_RACE },
  { id: 'porsche_992_rexy', name: 'AO Racing "Rexy" #80 (IMSA)', team: 'AO Racing', carNumber: '80', primaryColor: '#16a34a', secondaryColor: '#14532d', accentColor: '#dc2626', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'rexy', compatibleVehicles: GT_992_RACE },
  { id: 'porsche_992_irondames', name: 'Iron Dames #85 (WEC LMGT3)', team: 'Iron Dames', carNumber: '85', primaryColor: '#ec4899', secondaryColor: '#09090b', accentColor: '#f8fafc', caliperColor: '#ec4899', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'iron_dames', compatibleVehicles: GT_992_RACE },
  { id: 'porsche_992_wright', name: 'Wright Motorsports #120 (IMSA)', team: 'Wright Motorsports', carNumber: '120', primaryColor: '#f8fafc', secondaryColor: '#facc15', accentColor: '#111827', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', compatibleVehicles: GT_992_RACE },

  // 9 Hypercars / GTP (WEC & IMSA multi-team entries)
  ...P963_LIVERIES,
  { id: 'ferrari_499p_factory', name: 'Ferrari AF Corse #50 (Factory Red)', team: 'Ferrari AF Corse', carNumber: '50', primaryColor: '#dc2626', secondaryColor: '#facc15', accentColor: '#18181b', caliperColor: '#facc15', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['ferrari_499p'] },
  { id: 'ferrari_499p_afcorse_83', name: 'AF Corse #83 (Giallo Modena Yellow)', team: 'AF Corse', carNumber: '83', primaryColor: '#facc15', secondaryColor: '#dc2626', accentColor: '#09090b', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'afcorse_yellow', compatibleVehicles: ['ferrari_499p'] },
  { id: 'toyota_gr010_factory', name: 'Toyota Gazoo Racing #7 (Matte Black)', team: 'Toyota Gazoo Racing', carNumber: '7', primaryColor: '#18181b', secondaryColor: '#dc2626', accentColor: '#f8fafc', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'gazoo', preserveOriginalTextures: true, compatibleVehicles: ['toyota_gr010'] },
  { id: 'toyota_gr010_white_8', name: 'Toyota Gazoo Racing #8 (White/Red)', team: 'Toyota Gazoo Racing', carNumber: '8', primaryColor: '#f8fafc', secondaryColor: '#dc2626', accentColor: '#09090b', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'gazoo', compatibleVehicles: ['toyota_gr010'] },
  { id: 'cadillac_vseries_factory', name: 'Whelen Cadillac #31 (Factory Red)', team: 'Whelen Cadillac Racing', carNumber: '31', primaryColor: '#dc2626', secondaryColor: '#18181b', accentColor: '#e2e8f0', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['cadillac_v_series_r'] },
  { id: 'cadillac_vseries_cgr_01', name: 'Cadillac Racing #01 (Gold/Yellow)', team: 'Cadillac Racing', carNumber: '01', primaryColor: '#facc15', secondaryColor: '#0f172a', accentColor: '#f8fafc', caliperColor: '#09090b', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'jota_gold', compatibleVehicles: ['cadillac_v_series_r'] },
  { id: 'cadillac_vseries_wec_2', name: 'Cadillac Hertz JOTA #2 (Blue)', team: 'Cadillac WEC', carNumber: '2', primaryColor: '#1d4ed8', secondaryColor: '#0f172a', accentColor: '#f8fafc', caliperColor: '#38bdf8', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', compatibleVehicles: ['cadillac_v_series_r'] },
  { id: 'bmw_m_hybrid_factory', name: 'BMW M Team WRT #20 (Factory)', team: 'BMW M Team WRT', carNumber: '20', primaryColor: '#f8fafc', secondaryColor: '#1d4ed8', accentColor: '#dc2626', caliperColor: '#1d4ed8', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['bmw_m_hybrid_v8'] },
  { id: 'bmw_m_hybrid_rll_24', name: 'BMW M Team RLL #24 (M-Camo Matte)', team: 'BMW M Team RLL', carNumber: '24', primaryColor: '#0f1115', secondaryColor: '#0284c7', accentColor: '#dc2626', caliperColor: '#0284c7', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'm_camo', compatibleVehicles: ['bmw_m_hybrid_v8'] },
  { id: 'bmw_m_hybrid_shell_15', name: 'BMW M Team WRT #15 (Shell Red)', team: 'BMW M Team WRT', carNumber: '15', primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#facc15', caliperColor: '#facc15', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', compatibleVehicles: ['bmw_m_hybrid_v8'] },
  { id: 'acura_arx06_factory', name: 'Acura WTR #10 (Factory Blue)', team: 'Wayne Taylor Racing', carNumber: '10', primaryColor: '#1d4ed8', secondaryColor: '#f8fafc', accentColor: '#dc2626', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['acura_arx_06'] },
  { id: 'acura_arx06_msr_60', name: 'Meyer Shank Racing #60 (HRC Pink)', team: 'Meyer Shank Racing', carNumber: '60', primaryColor: '#ec4899', secondaryColor: '#0f172a', accentColor: '#f8fafc', caliperColor: '#ec4899', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', compatibleVehicles: ['acura_arx_06'] },
  { id: 'alpine_a424_factory', name: 'Alpine Endurance #35 (Factory)', team: 'Alpine Endurance Team', carNumber: '35', primaryColor: '#1d4ed8', secondaryColor: '#ec4899', accentColor: '#f8fafc', caliperColor: '#38bdf8', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['alpine_a424'] },
  { id: 'alpine_a424_tricolore_36', name: 'Alpine Endurance #36 (Tricolore Satin)', team: 'Alpine Endurance Team', carNumber: '36', primaryColor: '#1e40af', secondaryColor: '#f8fafc', accentColor: '#dc2626', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'satin', decalType: 'alpine', compatibleVehicles: ['alpine_a424'] },
  { id: 'peugeot_9x8_factory', name: 'Peugeot TotalEnergies #93 (Factory)', team: 'Peugeot TotalEnergies', carNumber: '93', primaryColor: '#f8fafc', secondaryColor: '#84cc16', accentColor: '#18181b', caliperColor: '#84cc16', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'satin', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['peugeot_9x8_2024'] },
  { id: 'peugeot_9x8_grey_94', name: 'Peugeot #94 (Selenium Grey Matte)', team: 'Peugeot TotalEnergies', carNumber: '94', primaryColor: '#334155', secondaryColor: '#84cc16', accentColor: '#09090b', caliperColor: '#84cc16', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', compatibleVehicles: ['peugeot_9x8_2024'] },
  { id: 'lamborghini_sc63_factory', name: 'Lamborghini Iron Lynx #63 (Factory)', team: 'Iron Lynx', carNumber: '63', primaryColor: '#16a34a', secondaryColor: '#18181b', accentColor: '#f8fafc', caliperColor: '#22c55e', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['lamborghini_sc63'] },
  { id: 'lamborghini_sc63_nero_19', name: 'Squadra Corse #19 (Nero Nemesis)', team: 'Lamborghini Squadra Corse', carNumber: '19', primaryColor: '#111215', secondaryColor: '#22c55e', accentColor: '#dc2626', caliperColor: '#22c55e', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', compatibleVehicles: ['lamborghini_sc63'] },

  // 2026 Formula 1 Grid (unique factory livery per constructor with authentic matte/satin/gloss finish)
  { id: 'ferrari_sf26_factory', name: 'Scuderia Ferrari SF-26 (Factory)', team: 'Scuderia Ferrari HP', carNumber: '16', primaryColor: '#dc2626', secondaryColor: '#facc15', accentColor: '#f8fafc', caliperColor: '#facc15', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['ferrari_sf26_2026'] },
  { id: 'mclaren_mcl40_factory', name: 'McLaren Papaya MCL40 (Factory)', team: 'McLaren F1 Team', carNumber: '4', primaryColor: '#f97316', secondaryColor: '#09090b', accentColor: '#38bdf8', caliperColor: '#f97316', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'satin', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['mclaren_mcl40_2026'] },
  { id: 'mercedes_w17_factory', name: 'Mercedes-AMG Petronas W17 (Factory)', team: 'Mercedes-AMG Petronas', carNumber: '63', primaryColor: '#0f172a', secondaryColor: '#14b8a6', accentColor: '#cbd5e1', caliperColor: '#14b8a6', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'satin', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['mercedes_w17_2026'] },
  { id: 'aston_amr26_factory', name: 'Aston Martin Aramco AMR26 (Factory)', team: 'Aston Martin Aramco', carNumber: '14', primaryColor: '#065f46', secondaryColor: '#a3e635', accentColor: '#f8fafc', caliperColor: '#a3e635', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['aston_martin_amr26_2026'] },
  { id: 'alpine_a526_bwt', name: 'BWT Alpine F1 A526 #10 (Factory)', team: 'BWT Alpine F1 Team', carNumber: '10', primaryColor: '#005ba9', secondaryColor: '#ff69b4', accentColor: '#0b1120', caliperColor: '#ff69b4', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'satin', decalType: 'alpine', preserveOriginalTextures: true, compatibleVehicles: ['alpine_a526_2026'] },
  { id: 'williams_fw48_factory', name: 'Atlassian Williams FW48 (Factory)', team: 'Williams Racing', carNumber: '23', primaryColor: '#1d4ed8', secondaryColor: '#0284c7', accentColor: '#f8fafc', caliperColor: '#38bdf8', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['williams_fw48_2026'] },
  { id: 'haas_vf26_factory', name: 'MoneyGram Haas VF-26 (Factory)', team: 'Haas F1 Team', carNumber: '31', primaryColor: '#18181b', secondaryColor: '#ef4444', accentColor: '#f8fafc', caliperColor: '#ef4444', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['haas_vf26_2026'] },
  { id: 'racing_bulls_vcarb03_factory', name: 'Racing Bulls VCARB 03 (Factory)', team: 'Visa Cash App Racing Bulls', carNumber: '30', primaryColor: '#2563eb', secondaryColor: '#f8fafc', accentColor: '#dc2626', caliperColor: '#dc2626', rimColor: '#e2e8f0', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['racing_bulls_vcarb03_2026'] },
  { id: 'audi_r26_factory', name: 'Audi F1 Team R26 (Factory)', team: 'Audi F1 Team', carNumber: '27', primaryColor: '#09090b', secondaryColor: '#ef4444', accentColor: '#e2e8f0', caliperColor: '#ef4444', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['audi_r26_2026'] },
  { id: 'cadillac_mac26_factory', name: 'Cadillac F1 MAC-26 (Factory)', team: 'Cadillac F1 Team', carNumber: '11', primaryColor: '#0f172a', secondaryColor: '#eab308', accentColor: '#f8fafc', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'satin', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['cadillac_mac26_2026'] },

  // LMP2 & LMP3 multi-team liveries
  { id: 'oreca_07_factory', name: 'United Autosports #22 (Factory)', team: 'United Autosports', carNumber: '22', primaryColor: '#1d4ed8', secondaryColor: '#f97316', accentColor: '#f8fafc', caliperColor: '#f97316', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['oreca_07_gibson'] },
  { id: 'oreca_07_inter_europol', name: 'Inter Europol Competition #43', team: 'Inter Europol', carNumber: '43', primaryColor: '#facc15', secondaryColor: '#16a34a', accentColor: '#09090b', caliperColor: '#16a34a', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', compatibleVehicles: ['oreca_07_gibson'] },
  { id: 'oreca_07_spike_99', name: 'AO Racing "Spike" #99 (IMSA LMP2)', team: 'AO Racing', carNumber: '99', primaryColor: '#7e22ce', secondaryColor: '#f97316', accentColor: '#f8fafc', caliperColor: '#f97316', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', compatibleVehicles: ['oreca_07_gibson'] },
  { id: 'ligier_p320_factory', name: 'COOL Racing #17 (Factory)', team: 'COOL Racing', carNumber: '17', primaryColor: '#0284c7', secondaryColor: '#f8fafc', accentColor: '#18181b', caliperColor: '#38bdf8', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['ligier_js_p320'] },
  { id: 'ligier_p320_creech_33', name: 'Sean Creech Motorsport #33', team: 'Sean Creech Motorsport', carNumber: '33', primaryColor: '#09090b', secondaryColor: '#2563eb', accentColor: '#f8fafc', caliperColor: '#38bdf8', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'satin', decalType: 'stripes', compatibleVehicles: ['ligier_js_p320'] },

  // GT3 Multi-Team WEC LMGT3 / IMSA GTD PRO / GTWC Liveries
  { id: 'ferrari_296_gt3_factory', name: 'Ferrari 296 GT3 Verstappen #33 (Factory)', team: 'Verstappen.com Racing', carNumber: '33', primaryColor: '#dc2626', secondaryColor: '#facc15', accentColor: '#18181b', caliperColor: '#facc15', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['ferrari_296_gt3'] },
  { id: 'ferrari_296_afcorse_54', name: 'Vista AF Corse #54 (WEC LMGT3)', team: 'Vista AF Corse', carNumber: '54', primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#16a34a', caliperColor: '#facc15', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', compatibleVehicles: ['ferrari_296_gt3'] },
  { id: 'ferrari_296_risi_62', name: 'Risi Competizione #62 (IMSA GTD Pro)', team: 'Risi Competizione', carNumber: '62', primaryColor: '#b91c1c', secondaryColor: '#f8fafc', accentColor: '#d4af37', caliperColor: '#facc15', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', compatibleVehicles: ['ferrari_296_gt3'] },
  { id: 'ferrari_296_cetilar_47', name: 'Cetilar Racing #47 (IMSA)', team: 'Cetilar Racing', carNumber: '47', primaryColor: '#1d4ed8', secondaryColor: '#f8fafc', accentColor: '#0f172a', caliperColor: '#38bdf8', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', compatibleVehicles: ['ferrari_296_gt3'] },

  { id: 'bmw_m4_gt3_factory', name: 'BMW M4 GT3 Works #46 (Factory)', team: 'BMW M Motorsport', carNumber: '46', primaryColor: '#f8fafc', secondaryColor: '#1d4ed8', accentColor: '#dc2626', caliperColor: '#1d4ed8', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['bmw_m4_gt3'] },
  { id: 'bmw_m4_wrt_46', name: 'Team WRT Rossi #46 (WEC LMGT3)', team: 'Team WRT', carNumber: '46', primaryColor: '#1d4ed8', secondaryColor: '#eaff00', accentColor: '#09090b', caliperColor: '#eaff00', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'm_camo', compatibleVehicles: ['bmw_m4_gt3'] },
  { id: 'bmw_m4_paulmiller_1', name: 'Paul Miller Racing #1 (IMSA GTD Pro)', team: 'Paul Miller Racing', carNumber: '1', primaryColor: '#f8fafc', secondaryColor: '#1d4ed8', accentColor: '#dc2626', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'm_camo', compatibleVehicles: ['bmw_m4_gt3'] },

  { id: 'corvette_z06_gt3r_factory', name: 'Corvette Racing #3 (Factory Yellow)', team: 'Pratt Miller Motorsports', carNumber: '3', primaryColor: '#eab308', secondaryColor: '#18181b', accentColor: '#94a3b8', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['corvette_z06_gt3_r'] },
  { id: 'corvette_z06_silver_4', name: 'Corvette Racing #4 (Liquid Silver)', team: 'Pratt Miller Motorsports', carNumber: '4', primaryColor: '#cbd5e1', secondaryColor: '#eab308', accentColor: '#09090b', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', compatibleVehicles: ['corvette_z06_gt3_r'] },
  { id: 'corvette_z06_tfsport_81', name: 'TF Sport #81 (WEC Black/Yellow)', team: 'TF Sport', carNumber: '81', primaryColor: '#09090b', secondaryColor: '#facc15', accentColor: '#f8fafc', caliperColor: '#facc15', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', compatibleVehicles: ['corvette_z06_gt3_r'] },

  { id: 'aston_vantage_gt3_factory', name: 'AMR Vantage GT3 #27 (Factory)', team: 'AMR Motorsport', carNumber: '27', primaryColor: '#065f46', secondaryColor: '#84cc16', accentColor: '#f8fafc', caliperColor: '#84cc16', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['aston_martin_vantage_gt3_evo'] },
  { id: 'aston_vantage_hor_23', name: 'Heart of Racing #23 (IMSA)', team: 'Heart of Racing', carNumber: '23', primaryColor: '#334155', secondaryColor: '#f97316', accentColor: '#f8fafc', caliperColor: '#f97316', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'satin', decalType: 'stripes', compatibleVehicles: ['aston_martin_vantage_gt3_evo'] },
  { id: 'aston_vantage_rsl_10', name: 'Racing Spirit of Leman #10 (WEC)', team: 'Racing Spirit of Leman', carNumber: '10', primaryColor: '#065f46', secondaryColor: '#facc15', accentColor: '#f8fafc', caliperColor: '#facc15', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', compatibleVehicles: ['aston_martin_vantage_gt3_evo'] },

  { id: 'ford_mustang_gt3_factory', name: 'Ford Multimatic #64 (Factory Blue)', team: 'Ford Multimatic', carNumber: '64', primaryColor: '#1d4ed8', secondaryColor: '#f8fafc', accentColor: '#ef4444', caliperColor: '#ef4444', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['ford_mustang_gt3'] },
  { id: 'ford_mustang_proton_77', name: 'Proton Competition #77 (WEC)', team: 'Proton Competition', carNumber: '77', primaryColor: '#0f172a', secondaryColor: '#2563eb', accentColor: '#dc2626', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', compatibleVehicles: ['ford_mustang_gt3'] },
  { id: 'ford_mustang_white_65', name: 'Ford Performance #65 (Champion White)', team: 'Ford Multimatic', carNumber: '65', primaryColor: '#f8fafc', secondaryColor: '#1d4ed8', accentColor: '#dc2626', caliperColor: '#1d4ed8', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', compatibleVehicles: ['ford_mustang_gt3'] },

  { id: 'mercedes_amg_gt3_factory', name: 'Mercedes-AMG #88 (Factory Silver)', team: 'AMG Customer Racing', carNumber: '88', primaryColor: '#64748b', secondaryColor: '#14b8a6', accentColor: '#18181b', caliperColor: '#14b8a6', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['mercedes_amg_gt3_evo'] },
  { id: 'mercedes_amg_winward_57', name: 'Winward Racing #57 (IMSA)', team: 'Winward Racing', carNumber: '57', primaryColor: '#09090b', secondaryColor: '#84cc16', accentColor: '#f8fafc', caliperColor: '#84cc16', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', compatibleVehicles: ['mercedes_amg_gt3_evo'] },
  { id: 'mercedes_amg_sunenergy_75', name: 'SunEnergy1 Racing #75 (GTWC)', team: 'SunEnergy1 Racing', carNumber: '75', primaryColor: '#0284c7', secondaryColor: '#facc15', accentColor: '#09090b', caliperColor: '#facc15', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', compatibleVehicles: ['mercedes_amg_gt3_evo'] },

  { id: 'audi_r8_lms_gt3_factory', name: 'Audi Sport #25 (Factory)', team: 'Audi Sport', carNumber: '25', primaryColor: '#94a3b8', secondaryColor: '#dc2626', accentColor: '#18181b', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['audi_r8_lms_gt3_evo2'] },
  { id: 'audi_r8_sainteloc_26', name: 'Sainteloc Racing #26 (GTWC)', team: 'Sainteloc Racing', carNumber: '26', primaryColor: '#111827', secondaryColor: '#dc2626', accentColor: '#f8fafc', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', compatibleVehicles: ['audi_r8_lms_gt3_evo2'] },
  { id: 'audi_r8_tresor_99', name: 'Tresor Attempto #99 (GTWC)', team: 'Tresor Attempto', carNumber: '99', primaryColor: '#f97316', secondaryColor: '#09090b', accentColor: '#f8fafc', caliperColor: '#f97316', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', compatibleVehicles: ['audi_r8_lms_gt3_evo2'] },

  { id: 'mclaren_720s_gt3_factory', name: 'McLaren Motorsport #59 (Factory)', team: 'McLaren Motorsport', carNumber: '59', primaryColor: '#f97316', secondaryColor: '#18181b', accentColor: '#38bdf8', caliperColor: '#f97316', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['mclaren_720s_gt3_evo'] },
  { id: 'mclaren_720s_pfaff_9', name: 'Pfaff Motorsports #9 (Plaid IMSA)', team: 'Pfaff Motorsports', carNumber: '9', primaryColor: '#dc2626', secondaryColor: '#09090b', accentColor: '#f8fafc', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'plaid', compatibleVehicles: ['mclaren_720s_gt3_evo'] },
  { id: 'mclaren_720s_inception_70', name: 'Inception Racing #70 (Purple/Gold)', team: 'Inception Racing', carNumber: '70', primaryColor: '#581c87', secondaryColor: '#eab308', accentColor: '#f8fafc', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', compatibleVehicles: ['mclaren_720s_gt3_evo'] },

  // GT4 Clubsport
  { id: 'cayman_gt4_rs_factory', name: 'Porsche 718 Cayman GT4 RS (Factory)', team: 'Porsche Motorsport', carNumber: '718', primaryColor: '#eab308', secondaryColor: '#18181b', accentColor: '#f8fafc', caliperColor: '#eab308', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['porsche_718_cayman_gt4_rs'] },
  { id: 'cayman_gt4_rs_rs1', name: 'RS1 Weissach #28 (IMSA Michelin)', team: 'RS1 Racing', carNumber: '28', primaryColor: '#f8fafc', secondaryColor: '#dc2626', accentColor: '#0f172a', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'weissach', compatibleVehicles: ['porsche_718_cayman_gt4_rs'] },
  { id: 'supra_gt4_factory', name: 'Toyota GR Supra GT4 #52 (Factory)', team: 'Toyota Gazoo Racing', carNumber: '52', primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#18181b', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['toyota_gr_supra_gt4_evo'] },
  { id: 'supra_gt4_tgr_black', name: 'TGR Matte Black #69 (GR Supra GT4)', team: 'Toyota Gazoo Racing', carNumber: '69', primaryColor: '#18181b', secondaryColor: '#dc2626', accentColor: '#f8fafc', caliperColor: '#dc2626', rimColor: '#18181b', carbonFinish: 'matte', paintFinish: 'matte', decalType: 'gazoo', compatibleVehicles: ['toyota_gr_supra_gt4_evo'] },
  ...RB22_LIVERIES,
  { id: 'lexus_rc_f_gt3_original', name: 'Emil Frey Racing #114', team: 'Emil Frey Racing', carNumber: '114',
    primaryColor: '#163ba5', secondaryColor: '#ffffff', accentColor: '#0dc8bb', caliperColor: '#ef4444', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['lexus_rc_f_gt3'] },
  { id: 'lamborghini_huracan_gt3_evo2_original', name: 'Squadra Corse Black / Lime', team: 'Lamborghini Squadra Corse', carNumber: '63',
    primaryColor: '#151515', secondaryColor: '#cafe00', accentColor: '#ffffff', caliperColor: '#ef4444', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['lamborghini_huracan_gt3_evo2'] },
  { id: 'aston_martin_valkyrie_lmh_original', name: 'The Heart of Racing #007', team: 'The Heart of Racing', carNumber: '007',
    primaryColor: '#006961', secondaryColor: '#cdf533', accentColor: '#ffffff', caliperColor: '#ef4444', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['aston_martin_valkyrie_lmh'] },

  // N24 / NLS / Le Mans Expansion Pack (Factory preserved textures)
  { id: 'genesis_gmr_001_factory', name: 'Genesis Magma Racing #17 (Factory)', team: 'Genesis Magma Racing', carNumber: '17',
    primaryColor: '#f97316', secondaryColor: '#09090b', accentColor: '#f8fafc', caliperColor: '#f97316', rimColor: '#18181b',
    carbonFinish: 'matte', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['genesis_gmr_001'] },
  { id: 'glickenhaus_scg_007_factory', name: 'Glickenhaus Racing #708 (Factory)', team: 'Glickenhaus Racing', carNumber: '708',
    primaryColor: '#0284c7', secondaryColor: '#f8fafc', accentColor: '#dc2626', caliperColor: '#ef4444', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['glickenhaus_scg_007'] },
  { id: 'isotta_fraschini_tipo6_factory', name: 'Isotta Fraschini #11 (Factory)', team: 'Isotta Fraschini', carNumber: '11',
    primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#0f172a', caliperColor: '#dc2626', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['isotta_fraschini_tipo6'] },
  { id: 'dallara_p217_gibson_factory', name: 'Dallara P217 Gibson #22 (Factory)', team: 'United Autosports', carNumber: '22',
    primaryColor: '#0284c7', secondaryColor: '#f8fafc', accentColor: '#f97316', caliperColor: '#eab308', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['dallara_p217_gibson'] },
  { id: 'porsche_911_gt3_cup_992_factory', name: 'Porsche 911 GT3 Cup #992 (Factory)', team: 'Porsche Motorsport', carNumber: '992',
    primaryColor: '#f8fafc', secondaryColor: '#dc2626', accentColor: '#18181b', caliperColor: '#eab308', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['porsche_911_gt3_cup_992'] },
  { id: 'bmw_m2_cs_racing_factory', name: 'BMW M2 CS Racing #2 (Factory)', team: 'BMW M Motorsport', carNumber: '2',
    primaryColor: '#f8fafc', secondaryColor: '#2563eb', accentColor: '#dc2626', caliperColor: '#2563eb', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['bmw_m2_cs_racing'] },
  { id: 'scg_004c_factory', name: 'Glickenhaus SCG 004C #706 (Factory)', team: 'Glickenhaus Racing', carNumber: '706',
    primaryColor: '#dc2626', secondaryColor: '#f8fafc', accentColor: '#18181b', caliperColor: '#dc2626', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['scg_004c'] },
  { id: 'ktm_xbow_gt2_factory', name: 'KTM X-Bow GT2 #117 (Factory)', team: 'True Racing', carNumber: '117',
    primaryColor: '#f97316', secondaryColor: '#18181b', accentColor: '#f8fafc', caliperColor: '#f97316', rimColor: '#18181b',
    carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['ktm_xbow_gt2'] },
  { id: 'bmw_m4_gt4_factory', name: 'BMW M4 GT4 #150 (Factory)', team: 'BMW M Motorsport', carNumber: '150',
    primaryColor: '#f8fafc', secondaryColor: '#2563eb', accentColor: '#dc2626', caliperColor: '#2563eb', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['bmw_m4_gt4'] },
  { id: 'mercedes_amg_gt4_factory', name: 'Mercedes-AMG GT4 #160 (Factory)', team: 'AMG Customer Racing', carNumber: '160',
    primaryColor: '#64748b', secondaryColor: '#14b8a6', accentColor: '#18181b', caliperColor: '#14b8a6', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['mercedes_amg_gt4'] },
  { id: 'audi_r8_lms_gt4_factory', name: 'Audi R8 LMS GT4 #170 (Factory)', team: 'Audi Sport', carNumber: '170',
    primaryColor: '#94a3b8', secondaryColor: '#dc2626', accentColor: '#18181b', caliperColor: '#dc2626', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['audi_r8_lms_gt4'] },
  { id: 'aston_martin_vantage_gt4_factory', name: 'Aston Martin Vantage GT4 #177 (Factory)', team: 'AMR Partner', carNumber: '177',
    primaryColor: '#065f46', secondaryColor: '#a3e635', accentColor: '#f8fafc', caliperColor: '#10b981', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['aston_martin_vantage_gt4'] },
  { id: 'alpine_a110_gt4_factory', name: 'Alpine A110 GT4 #110 (Factory)', team: 'Signatech Alpine', carNumber: '110',
    primaryColor: '#2563eb', secondaryColor: '#f8fafc', accentColor: '#ec4899', caliperColor: '#38bdf8', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'metallic', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['alpine_a110_gt4'] },
  { id: 'mclaren_artura_gt4_factory', name: 'McLaren Artura GT4 #172 (Factory)', team: 'McLaren Customer Racing', carNumber: '172',
    primaryColor: '#f97316', secondaryColor: '#18181b', accentColor: '#38bdf8', caliperColor: '#f97316', rimColor: '#18181b',
    carbonFinish: 'gloss', paintFinish: 'gloss', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['mclaren_artura_gt4'] },
  { id: 'cupra_leon_tcr_factory', name: 'Cupra Leon TCR #810 (Factory)', team: 'Cupra Racing', carNumber: '810',
    primaryColor: '#334155', secondaryColor: '#eab308', accentColor: '#f8fafc', caliperColor: '#eab308', rimColor: '#18181b',
    carbonFinish: 'matte', paintFinish: 'matte', decalType: 'stripes', preserveOriginalTextures: true, compatibleVehicles: ['cupra_leon_tcr'] },

  // Wave 2: Full NLS (2026 Sportwarte Trophy) / ADAC 24h Nürburgring / Le Mans
  ...([
    ['vanwall_vandervell_680', 'Vanwall Racing #4 (Factory)', 'Floyd Vanwall Racing', '4', '#16a34a', '#09090b', '#f8fafc'],
    ['nissan_gtr_nismo_gt3', 'Nissan NISMO #23 (Factory)', 'NISMO', '23', '#dc2626', '#f8fafc', '#18181b'],
    ['bentley_continental_gt3', 'M-Sport Bentley #107 (Factory)', 'Bentley Team M-Sport', '107', '#15803d', '#f8fafc', '#eab308'],
    ['acura_nsx_gt3', 'Honda / Acura NSX GT3 #30 (Factory)', 'Honda Racing', '30', '#ef4444', '#18181b', '#f8fafc'],
    ['ferrari_488_gt3', 'Ferrari 488 GT3 Evo #51 (Factory)', 'AF Corse', '51', '#dc2626', '#facc15', '#18181b'],
    ['ford_gt_lm_gte', 'Ford Chip Ganassi #68 (Le Mans)', 'Ford Chip Ganassi', '68', '#2563eb', '#f8fafc', '#dc2626'],
    ['corvette_c8r_gte', 'Corvette Racing #63 (Factory Yellow)', 'Corvette Racing', '63', '#eab308', '#18181b', '#e2e8f0'],
    ['porsche_911_gt2_rs_clubsport', 'Porsche GT2 RS CS #23 (Salzburg)', 'Porsche Motorsport', '23', '#dc2626', '#f8fafc', '#18181b'],
    ['maserati_mc20_gt2', 'Maserati Corse GT2 #20 (Factory)', 'Maserati Corse', '20', '#0ea5e9', '#18181b', '#f8fafc'],
    ['bmw_m3_e46_gtr', 'BMW Motorsport #42 (N24 Winner)', 'BMW Motorsport', '42', '#f8fafc', '#2563eb', '#dc2626'],
    ['bmw_m3_e92_gt2', 'BMW RLL #92 (N24 Winner)', 'BMW Team RLL', '92', '#f8fafc', '#2563eb', '#dc2626'],
    ['lamborghini_huracan_super_trofeo', 'Squadra Corse ST #63 (Factory)', 'Lamborghini Squadra Corse', '63', '#84cc16', '#18181b', '#f8fafc'],
    ['ferrari_488_challenge_evo', 'Ferrari Challenge #488 (Factory)', 'Ferrari Corse Clienti', '488', '#dc2626', '#f8fafc', '#18181b'],
    ['bmw_325i_e90_challenge', 'NLS 325i Challenge #100', 'Team JSCompetition', '100', '#38bdf8', '#18181b', '#f8fafc'],
    ['renault_clio_rs_cup', 'Renault Clio Cup #310 (Factory)', 'Renault Sport', '310', '#facc15', '#18181b', '#f8fafc'],
    ['nissan_z_gt4', 'Nissan Z GT4 #230 (Factory)', 'NISMO', '230', '#f97316', '#18181b', '#f8fafc'],
    ['lotus_emira_gt4', 'Lotus Emira GT4 #174 (Factory)', 'Lotus Motorsport', '174', '#10b981', '#eab308', '#18181b'],
    ['ginetta_g55_gt4', 'Ginetta G55 GT4 #155 (Factory)', 'Ginetta Cars', '155', '#f59e0b', '#18181b', '#f8fafc'],
    ['hyundai_elantra_n_tcr', 'Hyundai Elantra N TCR #831', 'Hyundai Motorsport N', '831', '#0ea5e9', '#dc2626', '#f8fafc'],
    ['alfa_romeo_giulietta_tcr', 'Alfa Romeo Giulietta TCR #825', 'Team Mulsanne', '825', '#ef4444', '#f8fafc', '#18181b'],
    ['vw_golf_gti_clubsport_24h', 'Max Kruse Golf GTI #10 (SP3T)', 'Max Kruse Racing', '10', '#22c55e', '#18181b', '#f8fafc'],
    ['subaru_wrx_sti_nbr', 'Subaru STI NBR #88 (SP3T)', 'STI Motorsport', '88', '#2563eb', '#facc15', '#f8fafc'],
    ['mini_jcw_gp_sp3t', 'Mini JCW GP #315 (SP3T)', 'Mini Motorsport', '315', '#ef4444', '#334155', '#f8fafc'],
    ['toyota_gr_yaris_sp2t', 'Toyota GR Yaris #385 (SP2T)', 'Ring Racing', '385', '#e11d48', '#18181b', '#f8fafc'],
    ['honda_civic_type_r_h2', 'Civic Type R #611 (NLS H2)', 'Honda Customer Racing', '611', '#f8fafc', '#dc2626', '#18181b'],
    ['dacia_logan_n24', 'Ollis Garage Dacia Logan #118', 'Ollis Garage Racing', '118', '#0ea5e9', '#f8fafc', '#facc15'],
    ['porsche_cayman_981_v6', 'Adrenalin Cayman S #396 (V6)', 'Adrenalin Motorsport', '396', '#facc15', '#18181b', '#f8fafc'],
    ['bmw_330i_g20_vt2', 'Adrenalin BMW 330i #500 (VT2)', 'Adrenalin Motorsport', '500', '#3b82f6', '#f8fafc', '#18181b'],
    ['vw_scirocco_r_vt2', 'Mathilda Scirocco R #490 (VT2)', 'Mathilda Racing', '490', '#38bdf8', '#18181b', '#f8fafc'],
    ['audi_s3_vt2', 'Audi S3 VT2-4WD #480', 'Dupré Motorsport', '480', '#94a3b8', '#dc2626', '#18181b'],
    ['toyota_gt86_v3', 'Toyota GT86 Cup #530 (V3)', 'Ring Racing', '530', '#ef4444', '#f8fafc', '#18181b'],
    ['mazda_mx5_nd_cup', 'Mazda MX-5 Cup #540 (V3)', 'Mazda Motorsport', '540', '#dc2626', '#18181b', '#f8fafc'],
  ] as const).map(([vid, name, team, carNumber, primary, secondary, accent]) => ({
    id: `${vid}_factory`,
    name,
    team,
    carNumber,
    primaryColor: primary,
    secondaryColor: secondary,
    accentColor: accent,
    caliperColor: accent,
    rimColor: '#18181b',
    carbonFinish: 'gloss' as const,
    paintFinish: 'gloss' as const,
    decalType: 'stripes' as const,
    preserveOriginalTextures: true,
    compatibleVehicles: [vid],
  })),
];

export function isLiveryCompatibleWithVehicle(
  liveryIndex: number,
  vehicleId: string,
  vehicleClass?: string
): boolean {
  const livery = PRESET_LIVERIES[liveryIndex];
  if (!livery) return false;
  if (livery.compatibleVehicles && livery.compatibleVehicles.length > 0) {
    if (livery.compatibleVehicles.includes(vehicleId)) return true;
  }
  if (livery.compatibleClasses && livery.compatibleClasses.length > 0 && vehicleClass) {
    if (livery.compatibleClasses.includes(vehicleClass)) return true;
  }
  return !livery.compatibleVehicles && !livery.compatibleClasses;
}

export function getCompatibleLiveryIndices(vehicleId: string, vehicleClass?: string): number[] {
  const matches: number[] = [];
  for (let i = 0; i < PRESET_LIVERIES.length; i++) {
    if (isLiveryCompatibleWithVehicle(i, vehicleId, vehicleClass)) {
      matches.push(i);
    }
  }
  return matches.length > 0 ? matches : [0];
}

export function getDefaultLiveryIndexForVehicle(vehicleId: string, vehicleClass?: string): number {
  const compatible = getCompatibleLiveryIndices(vehicleId, vehicleClass);
  const factoryIdx = compatible.find((idx) => Boolean(PRESET_LIVERIES[idx]?.preserveOriginalTextures));
  return factoryIdx ?? compatible[0] ?? 0;
}

/**
 * Returns true when a vehicle's default factory livery preserves the GLB's original
 * artist PBR textures & UVs (e.g. RB22 and imported Sketchfab racecars).
 */
export function vehiclePreservesOriginalTextures(vehicleId: string, vehicleClass?: string): boolean {
  const defaultIdx = getDefaultLiveryIndexForVehicle(vehicleId, vehicleClass);
  return Boolean(PRESET_LIVERIES[defaultIdx]?.preserveOriginalTextures);
}

/**
 * Procedural Standard Livery & Wrap Texture Generator.
 * Synthesizes a standardized 1:1 flat profile wrap file mapped directly to the
 * exterior mesh UV projection (Left Side, Right Side, Top Plan, Front Nose).
 */
export class LiveryGenerator {
  public static generateTexture(livery: LiveryTheme, customCarNumber?: string): THREE.Texture {
    const width = 2048;
    const height = 2048;

    const displayNum = (customCarNumber !== undefined && customCarNumber.trim().length > 0)
      ? customCarNumber.trim()
      : livery.carNumber;

    if (typeof document === 'undefined') {
      // Headless node fallback (DataTexture)
      const data = new Uint8Array(width * height * 4);
      const col = new THREE.Color(livery.primaryColor);
      const r = Math.round(col.r * 255);
      const g = Math.round(col.g * 255);
      const b = Math.round(col.b * 255);
      for (let i = 0; i < width * height * 4; i += 4) {
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
      const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
      tex.needsUpdate = true;
      return tex;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return new THREE.CanvasTexture(canvas);

    // 1. Base Primary Body Paint
    ctx.fillStyle = livery.primaryColor;
    ctx.fillRect(0, 0, width, height);

    // ==========================================
    // 2. Livery Graphic Decals & Theme Overlays
    // ==========================================
    switch (livery.decalType) {
      case 'rexy': {
        // =========================================================================
        // AO RACING "REXY" DINOSAUR LIVERY (AUTHENTIC IMSA GT3 R / RSR REPLICA)
        // 1:1 match to official AO Racing #80 Porsche 911 GT3 R "Rexy"
        // =========================================================================

        // Helper: Draw organic multi-lobed dinosaur spot
        const drawDinoSpot = (cx: number, cy: number, r: number, angle = 0) => {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(angle);
          ctx.fillStyle = livery.secondaryColor; // #14532d
          ctx.beginPath();
          // Irregular natural reptilian blotch
          const lobes = 6;
          for (let a = 0; a < Math.PI * 2; a += 0.2) {
            const rad = r * (0.82 + 0.18 * Math.sin(lobes * a + Math.cos(2 * a)));
            const px = Math.cos(a) * rad * 1.35;
            const py = Math.sin(a) * rad;
            if (a === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();

          // Darker spot nucleus
          ctx.fillStyle = '#0f3d1e';
          ctx.beginPath();
          ctx.ellipse(0, 0, r * 0.45, r * 0.32, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };

        // -------------------------------------------------------------------------
        // 2A. ORGANIC REPTILIAN SPOTS ACROSS FLANKS & HOOD
        // -------------------------------------------------------------------------
        const flankSpots = [
          // Left side: Rear quarter panel & hind leg (Y in [0.60, 0.90])
          [0.16, 0.68, 36, 0.2], [0.22, 0.76, 46, -0.3], [0.18, 0.84, 30, 0.1],
          [0.28, 0.64, 40, 0.4], [0.34, 0.72, 34, -0.2], [0.38, 0.82, 38, 0.3],
          // Left side: Front fender (near wheel arch)
          [0.68, 0.68, 32, -0.1], [0.75, 0.74, 42, 0.3], [0.84, 0.67, 30, 0.2],
          [0.89, 0.75, 24, -0.2], [0.93, 0.70, 20, 0.1],

          // Right side: Front fender (near wheel arch, Nose on Left!)
          [0.08, 0.28, 22, -0.1], [0.14, 0.24, 32, 0.2], [0.22, 0.30, 40, -0.3],
          [0.28, 0.22, 30, 0.1],
          // Right side: Rear quarter panel & hind leg (Nose on Left!)
          [0.66, 0.22, 36, 0.3], [0.72, 0.32, 44, -0.2], [0.78, 0.20, 32, 0.1],
          [0.82, 0.34, 42, -0.3], [0.88, 0.26, 30, 0.2],

          // Hood & Nose spots (X in [0.15, 0.45], Y in [0.015, 0.055])
          [0.21, 0.038, 22, 0.1], [0.24, 0.048, 18, -0.2], [0.26, 0.030, 16, 0.3],
          [0.34, 0.030, 16, -0.3], [0.36, 0.048, 18, 0.2], [0.39, 0.038, 22, -0.1],
          [0.30, 0.020, 15, 0],
        ];

        for (const [sx, sy, sr, sa] of flankSpots) {
          drawDinoSpot(sx * width, sy * height, sr, sa);
        }

        // -------------------------------------------------------------------------
        // 2B. MASSIVE GRINNING T-REX JAW & INTERLOCKING FANGS (FRONT BUMPER ZONE)
        // Panoramic projection: X in [0.60, 0.95], Y in [0.01, 0.14]
        // -------------------------------------------------------------------------
        const bX = width * 0.60;
        const bW = width * 0.35;
        const bY = height * 0.01;
        const bH = height * 0.13;
        const bCx = bX + bW * 0.5;

        // 1. Lower Bumper Chin Under-lip (Dinosaur Green base beneath mouth)
        ctx.fillStyle = livery.primaryColor;
        ctx.fillRect(bX, bY + 185, bW, bH - 185 + 20);

        // 2. Black Open Mouth / Radiator Intake Cavity
        ctx.fillStyle = '#050507';
        ctx.beginPath();
        // Top lip curve: sweeping sinister sneer arcing up at cheek corners
        ctx.moveTo(bX, bY + 36);
        ctx.bezierCurveTo(
          bX + bW * 0.18, bY + 48,
          bCx - bW * 0.15, bY + 40,
          bCx, bY + 42
        );
        ctx.bezierCurveTo(
          bCx + bW * 0.15, bY + 40,
          bX + bW * 0.82, bY + 48,
          bX + bW, bY + 36
        );
        // Bottom lip curve across visible chin
        ctx.bezierCurveTo(
          bX + bW * 0.82, bY + 195,
          bCx + bW * 0.15, bY + 188,
          bCx, bY + 186
        );
        ctx.bezierCurveTo(
          bCx - bW * 0.15, bY + 188,
          bX + bW * 0.18, bY + 195,
          bX, bY + 192
        );
        ctx.closePath();
        ctx.fill();

        // 3. Thick Dark Green Gum & Lip Borders (Upper & Lower)
        ctx.strokeStyle = livery.secondaryColor; // #14532d
        ctx.lineWidth = 14;
        ctx.lineCap = 'round';

        // Upper lip outline
        ctx.beginPath();
        ctx.moveTo(bX, bY + 36);
        ctx.bezierCurveTo(bX + bW * 0.18, bY + 48, bCx - bW * 0.15, bY + 40, bCx, bY + 42);
        ctx.bezierCurveTo(bCx + bW * 0.15, bY + 40, bX + bW * 0.82, bY + 48, bX + bW, bY + 36);
        ctx.stroke();

        // Lower lip outline
        ctx.beginPath();
        ctx.moveTo(bX, bY + 192);
        ctx.bezierCurveTo(bX + bW * 0.18, bY + 195, bCx - bW * 0.15, bY + 188, bCx, bY + 186);
        ctx.bezierCurveTo(bCx + bW * 0.15, bY + 188, bX + bW * 0.82, bY + 195, bX + bW, bY + 192);
        ctx.stroke();

        // Inner Maroon Gums (Upper & Lower)
        ctx.strokeStyle = '#4c0519';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(bX, bY + 37);
        ctx.bezierCurveTo(bX + bW * 0.18, bY + 49, bCx - bW * 0.15, bY + 41, bCx, bY + 43);
        ctx.bezierCurveTo(bCx + bW * 0.15, bY + 41, bX + bW * 0.82, bY + 49, bX + bW, bY + 37);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(bX, bY + 190);
        ctx.bezierCurveTo(bX + bW * 0.18, bY + 193, bCx - bW * 0.15, bY + 186, bCx, bY + 184);
        ctx.bezierCurveTo(bCx + bW * 0.15, bY + 186, bX + bW * 0.82, bY + 193, bX + bW, bY + 190);
        ctx.stroke();

        // 4. Razor-Sharp Curved Upper Fangs (24 Closely-Packed Teeth)
        const numUpperTeeth = 24;
        const toothStep = bW / numUpperTeeth;

        for (let i = 0; i < numUpperTeeth; i++) {
          const t = (i + 0.5) / numUpperTeeth; // 0.0 to 1.0 across mouth
          const tx = bX + t * bW;

          // Compute Y position along the sweeping upper gum line
          let gumY: number;
          if (t < 0.5) {
            const u = t * 2;
            gumY = bY + 36 + 6 * Math.sin(u * Math.PI * 0.5);
          } else {
            const u = (t - 0.5) * 2;
            gumY = bY + 42 - 6 * Math.sin(u * Math.PI * 0.5);
          }

          // Tooth dimensions: giant canine sabre-fangs at t ~ 0.25 (tooth 6) and t ~ 0.75 (tooth 17)
          let toothLen = 78;
          let toothHalfW = toothStep * 0.54; // Overlapping roots = zero black gaps at gums
          let curveX = 0;

          if (i === 5 || i === 6) {
            // Giant Left Canine Sabre-Tooth (under left headlight)
            toothLen = 112;
            toothHalfW = toothStep * 0.66;
            curveX = 9; // Hook inward
          } else if (i === 17 || i === 18) {
            // Giant Right Canine Sabre-Tooth (under right headlight)
            toothLen = 112;
            toothHalfW = toothStep * 0.66;
            curveX = -9; // Hook inward
          } else if (i === 4 || i === 7 || i === 16 || i === 19) {
            toothLen = 96;
            toothHalfW = toothStep * 0.58;
            curveX = i < 12 ? 6 : -6;
          } else if (i < 3 || i > 20) {
            // Outer cheek corner teeth
            toothLen = 52 + (i < 3 ? i * 7 : (23 - i) * 7);
            toothHalfW = toothStep * 0.50;
            curveX = i < 12 ? 4 : -4;
          } else {
            // Center incisors
            toothLen = 82 + (i % 2 === 0 ? 6 : -4);
            toothHalfW = toothStep * 0.55;
            curveX = (11.5 - i) * 0.8;
          }

          // Draw Upper Tooth Body with curved predator contour
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(tx - toothHalfW, gumY - 2);
          ctx.quadraticCurveTo(tx - toothHalfW * 0.35, gumY + toothLen * 0.45, tx + curveX, gumY + toothLen);
          ctx.quadraticCurveTo(tx + toothHalfW * 0.35, gumY + toothLen * 0.45, tx + toothHalfW, gumY - 2);
          ctx.closePath();

          // Ivory enamel gradient with warm cream base and golden tip
          const toothGrad = ctx.createLinearGradient(tx, gumY, tx, gumY + toothLen);
          toothGrad.addColorStop(0.0, '#fef9c3'); // Cream root
          toothGrad.addColorStop(0.20, '#ffffff'); // Pure white enamel
          toothGrad.addColorStop(0.85, '#f8fafc');
          toothGrad.addColorStop(1.0, '#fef08a'); // Sharp yellow-ivory tip
          ctx.fillStyle = toothGrad;
          ctx.fill();

          // Dark 3D separation outline
          ctx.strokeStyle = '#09090b';
          ctx.lineWidth = 3.5;
          ctx.stroke();
          ctx.restore();
        }

        // 5. Interlocking Lower Jaw Fangs (18 Teeth Pointing UP from Lower Lip)
        const numLowerTeeth = 18;
        const lowerStep = bW / numLowerTeeth;

        for (let j = 0; j < numLowerTeeth; j++) {
          const lt = (j + 0.5) / numLowerTeeth;
          const lx = bX + lt * bW;

          // Compute Y along lower lip curve
          let lowGumY: number;
          if (lt < 0.5) {
            lowGumY = bY + 192 - 6 * Math.sin(lt * 2 * Math.PI * 0.5);
          } else {
            lowGumY = bY + 186 + 6 * Math.sin((lt - 0.5) * 2 * Math.PI * 0.5);
          }

          // Stagger lower teeth so they interlock in between upper teeth
          let lowLen = 66;
          let lowHalfW = lowerStep * 0.48;
          let lowCurveX = 0;

          if (j < 3 || j > 14) {
            // Prominent corner bottom canines
            lowLen = 80;
            lowHalfW = lowerStep * 0.54;
            lowCurveX = j < 9 ? 6 : -6;
          } else {
            lowLen = 58 + (j % 2 === 0 ? 6 : -4);
          }

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(lx - lowHalfW, lowGumY + 2);
          ctx.quadraticCurveTo(lx - lowHalfW * 0.3, lowGumY - lowLen * 0.45, lx + lowCurveX, lowGumY - lowLen);
          ctx.quadraticCurveTo(lx + lowHalfW * 0.3, lowGumY - lowLen * 0.45, lx + lowHalfW, lowGumY + 2);
          ctx.closePath();

          const lowGrad = ctx.createLinearGradient(lx, lowGumY, lx, lowGumY - lowLen);
          lowGrad.addColorStop(0.0, '#fef9c3');
          lowGrad.addColorStop(0.3, '#ffffff');
          lowGrad.addColorStop(1.0, '#fef08a');
          ctx.fillStyle = lowGrad;
          ctx.fill();

          ctx.strokeStyle = '#09090b';
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.restore();
        }

        // 6. Cheek Snarl Creases (Wrinkles at Mouth Corners)
        ctx.strokeStyle = '#0f3d1e';
        ctx.lineWidth = 6;
        // Left snarl folds
        ctx.beginPath();
        ctx.arc(bX + bW * 0.02, bY + 38, 28, Math.PI * 0.2, Math.PI * 0.9);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(bX + bW * 0.02, bY + 42, 38, Math.PI * 0.3, Math.PI * 0.85);
        ctx.stroke();

        // Right snarl folds
        ctx.beginPath();
        ctx.arc(bX + bW * 0.98, bY + 38, 28, Math.PI * 0.1, Math.PI * 0.8, true);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(bX + bW * 0.98, bY + 42, 38, Math.PI * 0.15, Math.PI * 0.7, true);
        ctx.stroke();

        // 7. Front Bumper Sponsors (MOTUL on side corners)
        ctx.font = '900 24px sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(bX + bW * 0.02, bY + 22, 75, 24);
        ctx.fillRect(bX + bW * 0.87, bY + 22, 75, 24);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText('MOTUL', bX + bW * 0.07, bY + 39);
        ctx.fillText('MOTUL', bX + bW * 0.92, bY + 39);

        // -------------------------------------------------------------------------
        // 2C. HOOD NOSTRILS & MENACING EYELIDS (TOP VIEW ZONE: [0.05, 0.55])
        // -------------------------------------------------------------------------
        const hCx = width * 0.30; // Centerline of Hood

        // 1. Angry Flared Reptilian Nostrils (situated right in front of hood extractor vents)
        const nostrils = [
          { x: hCx - 62, y: 68 }, // Left nostril
          { x: hCx + 62, y: 68 }, // Right nostril
        ];

        for (const n of nostrils) {
          // Dark cavity
          ctx.fillStyle = '#2b0707';
          ctx.beginPath();
          ctx.ellipse(n.x, n.y, 22, 12, n.x < hCx ? -0.22 : 0.22, 0, Math.PI * 2);
          ctx.fill();

          // Black inner shadow
          ctx.fillStyle = '#000000';
          ctx.beginPath();
          ctx.ellipse(n.x, n.y + 2, 16, 8, n.x < hCx ? -0.22 : 0.22, 0, Math.PI * 2);
          ctx.fill();

          // Arched dark green nostril wrinkle hood
          ctx.strokeStyle = '#14532d';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(n.x, n.y + 4, 26, Math.PI * 1.1, Math.PI * 1.9);
          ctx.stroke();

          // Maroon inner fold
          ctx.strokeStyle = '#7f1d1d';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.arc(n.x, n.y + 6, 22, Math.PI * 1.15, Math.PI * 1.85);
          ctx.stroke();
        }

        // Center Frown Wrinkles between Nostrils
        ctx.strokeStyle = '#14532d';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(hCx - 14, 58);
        ctx.lineTo(hCx - 10, 76);
        ctx.moveTo(hCx + 14, 58);
        ctx.lineTo(hCx + 10, 76);
        ctx.moveTo(hCx, 54);
        ctx.lineTo(hCx, 74);
        ctx.stroke();

        // 2. Headlight Eyelids / Scaly Eyebrow Ridges (Framing yellow headlights as glowing predator eyes)
        const eyelids = [
          { x: 375, y: 60, angle: 0.28 }, // Left Headlight Brow
          { x: 853, y: 60, angle: -0.28 }, // Right Headlight Brow
        ];

        for (const el of eyelids) {
          ctx.save();
          ctx.translate(el.x, el.y);
          ctx.rotate(el.angle);

          // Dark forest green eyelid crease
          ctx.strokeStyle = '#14532d';
          ctx.lineWidth = 9;
          ctx.beginPath();
          ctx.arc(0, 0, 52, Math.PI * 1.1, Math.PI * 1.9);
          ctx.stroke();

          // Maroon accent fold
          ctx.strokeStyle = '#7f1d1d';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(0, 4, 48, Math.PI * 1.15, Math.PI * 1.85);
          ctx.stroke();
          ctx.restore();
        }

        // -------------------------------------------------------------------------
        // 2D. LITTLE T-REX CLAW ARMS (WITH 3 SHARP WHITE TALONS) ON FLANKS
        // -------------------------------------------------------------------------
        // Helper: Draw 3-claw dinosaur hand
        const drawThreeClawHand = (hx: number, hy: number, flipX: boolean) => {
          ctx.save();
          ctx.translate(hx, hy);
          if (flipX) ctx.scale(-1, 1);

          const claws = [
            { angle: -0.32, len: 44 },
            { angle: 0.08, len: 52 },
            { angle: 0.48, len: 42 },
          ];

          for (const c of claws) {
            ctx.save();
            ctx.rotate(c.angle);
            ctx.fillStyle = '#fffdf0'; // Sharp ivory talon
            ctx.strokeStyle = '#052e16';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(-8, 0);
            ctx.quadraticCurveTo(18, 8, c.len, 30);
            ctx.quadraticCurveTo(14, 20, 8, 0);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          // Knuckle scale spot with maroon center
          ctx.fillStyle = '#14532d';
          ctx.beginPath();
          ctx.arc(0, 0, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#7f1d1d';
          ctx.beginPath();
          ctx.arc(0, 0, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };

        // 1. Left Flank Little T-Rex Arm (Reaches forward from door handle towards IMSA plate)
        const armLeftX = width * 0.40;
        const armLeftY = height * 0.74;
        ctx.save();
        const armLeftGrad = ctx.createLinearGradient(armLeftX, armLeftY, armLeftX + 110, armLeftY);
        armLeftGrad.addColorStop(0.0, '#15803d');
        armLeftGrad.addColorStop(0.5, '#22c55e');
        armLeftGrad.addColorStop(1.0, '#16a34a');
        ctx.fillStyle = armLeftGrad;
        ctx.strokeStyle = '#052e16';
        ctx.lineWidth = 7;
        ctx.beginPath();
        // Bicep curve
        ctx.arc(armLeftX, armLeftY, 20, Math.PI * 0.6, Math.PI * 1.8);
        ctx.quadraticCurveTo(armLeftX + 50, armLeftY + 36, armLeftX + 105, armLeftY - 6);
        ctx.lineTo(armLeftX + 108, armLeftY - 26);
        ctx.quadraticCurveTo(armLeftX + 50, armLeftY + 10, armLeftX, armLeftY - 18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Muscle crease
        ctx.strokeStyle = '#7f1d1d';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(armLeftX + 25, armLeftY);
        ctx.quadraticCurveTo(armLeftX + 55, armLeftY + 16, armLeftX + 85, armLeftY - 8);
        ctx.stroke();

        drawThreeClawHand(armLeftX + 105, armLeftY - 14, false);
        ctx.restore();

        // 2. Right Flank Little T-Rex Arm (Nose on Left! Reaches forward towards IMSA plate)
        const armRightX = width * 0.60;
        const armRightY = height * 0.35;
        ctx.save();
        const armRightGrad = ctx.createLinearGradient(armRightX, armRightY, armRightX - 110, armRightY);
        armRightGrad.addColorStop(0.0, '#15803d');
        armRightGrad.addColorStop(0.5, '#22c55e');
        armRightGrad.addColorStop(1.0, '#16a34a');
        ctx.fillStyle = armRightGrad;
        ctx.strokeStyle = '#052e16';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.arc(armRightX, armRightY, 20, -Math.PI * 0.8, Math.PI * 0.4);
        ctx.quadraticCurveTo(armRightX - 50, armRightY + 36, armRightX - 105, armRightY - 6);
        ctx.lineTo(armRightX - 108, armRightY - 26);
        ctx.quadraticCurveTo(armRightX - 50, armRightY + 10, armRightX, armRightY - 18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Muscle crease
        ctx.strokeStyle = '#7f1d1d';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(armRightX - 25, armRightY);
        ctx.quadraticCurveTo(armRightX - 55, armRightY + 16, armRightX - 85, armRightY - 8);
        ctx.stroke();

        drawThreeClawHand(armRightX - 105, armRightY - 14, true);
        ctx.restore();

        // 3. Ventral Reptilian Underbelly (Belly Scale Scutes along Rockers)
        const drawBellyScutes = (yPos: number) => {
          const scuteCount = 18;
          const startX = width * 0.12;
          const endX = width * 0.90;
          const stepX = (endX - startX) / scuteCount;

          ctx.fillStyle = '#fef9c3'; // Ivory/cream belly scales
          ctx.strokeStyle = '#166534';
          ctx.lineWidth = 4;

          for (let i = 0; i < scuteCount; i++) {
            const x = startX + i * stepX;
            ctx.beginPath();
            ctx.ellipse(x + stepX * 0.5, yPos, stepX * 0.48, 16, 0, 0, Math.PI);
            ctx.fill();
            ctx.stroke();
          }
        };

        // Left Side Rocker Sill (Y ~ 0.935)
        drawBellyScutes(height * 0.932);
        // Right Side Rocker Sill (Y ~ 0.490)
        drawBellyScutes(height * 0.492);

        // 4. "AO RACING" & "REXY" Typography on Rear Quarters
        ctx.font = '900 44px sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        // Left flank
        ctx.fillText('REXY', width * 0.24, height * 0.88);
        ctx.font = 'bold 22px sans-serif';
        ctx.fillText('AO RACING  •  GT3 RAWR', width * 0.24, height * 0.91);

        // Right flank
        ctx.font = '900 44px sans-serif';
        ctx.fillText('REXY', width * 0.76, height * 0.44);
        ctx.font = 'bold 22px sans-serif';
        ctx.fillText('AO RACING  •  GT3 RAWR', width * 0.76, height * 0.47);
        break;
      }

      case 'grello': {
        // Manthey Racing chevron angles across sides and hood
        ctx.fillStyle = livery.secondaryColor;
        // Left side chevrons
        ctx.beginPath();
        ctx.moveTo(width * 0.60, height * 0.58);
        ctx.lineTo(width * 0.85, height * 0.58);
        ctx.lineTo(width * 0.75, height * 0.94);
        ctx.lineTo(width * 0.50, height * 0.94);
        ctx.closePath();
        ctx.fill();

        // Right side chevrons
        ctx.beginPath();
        ctx.moveTo(width * 0.60, height * 0.15);
        ctx.lineTo(width * 0.85, height * 0.15);
        ctx.lineTo(width * 0.75, height * 0.51);
        ctx.lineTo(width * 0.50, height * 0.51);
        ctx.closePath();
        ctx.fill();

        // Hood yellow chevron
        ctx.beginPath();
        ctx.moveTo(width * 0.15, height * 0.01);
        ctx.lineTo(width * 0.45, height * 0.01);
        ctx.lineTo(width * 0.30, height * 0.14);
        ctx.closePath();
        ctx.fill();
        break;
      }

      case 'martini': {
        // Iconic triple center stripes on Top View (Dark Blue, Light Blue, Red)
        const topCx = width * 0.30;
        const stripeW = width * 0.035;

        // Dark Blue Outer
        ctx.fillStyle = '#1e3a8a';
        ctx.fillRect(topCx - stripeW * 2.5, height * 0.01, stripeW * 5.0, height * 0.13);
        // Light Blue Mid
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(topCx - stripeW * 1.5, height * 0.01, stripeW * 3.0, height * 0.13);
        // Center Red
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(topCx - stripeW * 0.5, height * 0.01, stripeW, height * 0.13);

        // Lateral side stripes (Left & Right)
        ctx.fillStyle = '#1e3a8a';
        ctx.fillRect(width * 0.05, height * 0.88, width * 0.90, 16);
        ctx.fillRect(width * 0.05, height * 0.46, width * 0.90, 16);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(width * 0.05, height * 0.895, width * 0.90, 8);
        ctx.fillRect(width * 0.05, height * 0.475, width * 0.90, 8);
        break;
      }

      case 'rothmans': {
        // Upper base coat, lower secondary split with accent separation pinstripes
        ctx.fillStyle = livery.secondaryColor;
        ctx.fillRect(width * 0.03, height * 0.80, width * 0.94, height * 0.15);
        ctx.fillRect(width * 0.03, height * 0.38, width * 0.94, height * 0.14);

        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(width * 0.03, height * 0.793, width * 0.94, 8);
        ctx.fillRect(width * 0.03, height * 0.373, width * 0.94, 8);

        ctx.fillStyle = livery.secondaryColor;
        ctx.fillRect(width * 0.27, height * 0.01, width * 0.06, height * 0.13);
        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(width * 0.265, height * 0.01, 6, height * 0.13);
        ctx.fillRect(width * 0.33, height * 0.01, 6, height * 0.13);
        break;
      }

      case 'stealth': {
        // Dynamic angular aero slashes across sidepods & engine cover
        ctx.fillStyle = livery.secondaryColor;
        ctx.beginPath();
        ctx.moveTo(width * 0.12, height * 0.58);
        ctx.lineTo(width * 0.44, height * 0.58);
        ctx.lineTo(width * 0.62, height * 0.95);
        ctx.lineTo(width * 0.30, height * 0.95);
        ctx.closePath();
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(width * 0.88, height * 0.15);
        ctx.lineTo(width * 0.56, height * 0.15);
        ctx.lineTo(width * 0.38, height * 0.52);
        ctx.lineTo(width * 0.70, height * 0.52);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = livery.accentColor;
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(width * 0.45, height * 0.58);
        ctx.lineTo(width * 0.63, height * 0.95);
        ctx.moveTo(width * 0.55, height * 0.15);
        ctx.lineTo(width * 0.37, height * 0.52);
        ctx.stroke();

        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(width * 0.285, height * 0.01, width * 0.03, height * 0.13);
        break;
      }

      case 'pinkpig': {
        // Butcher dotted cut lines and German meat labels
        ctx.strokeStyle = '#e11d48';
        ctx.lineWidth = 6;
        ctx.setLineDash([18, 12]);
        // Left side cuts
        ctx.strokeRect(width * 0.12, height * 0.62, width * 0.76, height * 0.30);
        // Right side cuts
        ctx.strokeRect(width * 0.12, height * 0.20, width * 0.76, height * 0.30);
        ctx.setLineDash([]);

        ctx.font = 'bold 28px sans-serif';
        ctx.fillStyle = '#9f1239';
        ctx.textAlign = 'center';
        // Left cuts
        ctx.fillText('KOTELETT', width * 0.32, height * 0.70);
        ctx.fillText('SCHULTER', width * 0.76, height * 0.70);
        ctx.fillText('SCHINKEN', width * 0.32, height * 0.88);
        ctx.fillText('HAXE', width * 0.76, height * 0.88);
        // Right cuts
        ctx.fillText('KOTELETT', width * 0.32, height * 0.28);
        ctx.fillText('SCHULTER', width * 0.76, height * 0.28);
        ctx.fillText('SCHINKEN', width * 0.32, height * 0.46);
        ctx.fillText('HAXE', width * 0.76, height * 0.46);
        break;
      }

      case 'penske': {
        // =========================================================================
        // PORSCHE PENSKE MOTORSPORT LMDh WRAP (Sweeping 3-tone Factory Graphics)
        // Works seamlessly with both official Porsche Penske liveries & custom Color Wheel
        // =========================================================================
        const topX0 = width * 0.05;
        const topW = width * 0.50;
        const topCx = width * 0.30;

        // 1. Top Plan View (Nose y=0.01 -> Tail y=0.14): sweeping secondary V-wedge + accent spine
        ctx.fillStyle = livery.secondaryColor;
        ctx.beginPath();
        ctx.moveTo(topCx - topW * 0.14, height * 0.01);
        ctx.lineTo(topCx + topW * 0.14, height * 0.01);
        ctx.lineTo(topX0 + topW * 0.96, height * 0.085);
        ctx.lineTo(topX0 + topW * 0.96, height * 0.14);
        ctx.lineTo(topCx + topW * 0.18, height * 0.14);
        ctx.lineTo(topCx + topW * 0.05, height * 0.055);
        ctx.lineTo(topCx - topW * 0.05, height * 0.055);
        ctx.lineTo(topCx - topW * 0.18, height * 0.14);
        ctx.lineTo(topX0 + topW * 0.04, height * 0.14);
        ctx.lineTo(topX0 + topW * 0.04, height * 0.085);
        ctx.closePath();
        ctx.fill();

        // Crisp accent center pinstripe & shoulder chevrons on top plan
        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(topCx - width * 0.012, height * 0.01, width * 0.024, height * 0.13);
        ctx.beginPath();
        ctx.moveTo(topX0 + topW * 0.02, height * 0.105);
        ctx.lineTo(topCx - topW * 0.16, height * 0.032);
        ctx.lineTo(topCx - topW * 0.13, height * 0.032);
        ctx.lineTo(topX0 + topW * 0.05, height * 0.105);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(topX0 + topW * 0.98, height * 0.105);
        ctx.lineTo(topCx + topW * 0.16, height * 0.032);
        ctx.lineTo(topCx + topW * 0.13, height * 0.032);
        ctx.lineTo(topX0 + topW * 0.95, height * 0.105);
        ctx.closePath();
        ctx.fill();

        // Front Nose zone (U=0.60..0.95, y=0.01..0.14): bold sweeping splitter arc
        ctx.fillStyle = livery.secondaryColor;
        ctx.fillRect(width * 0.60, height * 0.01, width * 0.35, height * 0.042);
        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(width * 0.60, height * 0.052, width * 0.35, height * 0.014);

        // 2. Side Profiles — Sweeping Penske diagonal slashes (mirrored Left/Right)
        const drawPenskeFlank = (yTop: number, yBot: number, tailOnLeft: boolean) => {
          const xAt = (tailFrac: number) => width * (0.03 + 0.94 * (tailOnLeft ? tailFrac : 1 - tailFrac));
          const hBand = yBot - yTop;

          // Bold secondary wedge sweeping from lower front fender up over rear haunch & shark fin
          ctx.fillStyle = livery.secondaryColor;
          ctx.beginPath();
          ctx.moveTo(xAt(0.0), yTop);
          ctx.lineTo(xAt(0.36), yTop);
          ctx.lineTo(xAt(0.68), yTop + hBand * 0.72);
          ctx.lineTo(xAt(0.98), yTop + hBand * 0.84);
          ctx.lineTo(xAt(0.98), yBot);
          ctx.lineTo(xAt(0.0), yBot);
          ctx.closePath();
          ctx.fill();

          // Sharp upper primary cutback behind front wheel arch for classic Penske negative space
          ctx.fillStyle = livery.primaryColor;
          ctx.beginPath();
          ctx.moveTo(xAt(0.0), yTop + hBand * 0.44);
          ctx.lineTo(xAt(0.28), yTop + hBand * 0.44);
          ctx.lineTo(xAt(0.50), yTop + hBand * 0.76);
          ctx.lineTo(xAt(0.96), yTop + hBand * 0.86);
          ctx.lineTo(xAt(0.96), yBot - hBand * 0.06);
          ctx.lineTo(xAt(0.46), yTop + hBand * 0.86);
          ctx.lineTo(xAt(0.22), yTop + hBand * 0.56);
          ctx.lineTo(xAt(0.0), yTop + hBand * 0.56);
          ctx.closePath();
          ctx.fill();

          // Crisp accent diagonal blade dividing primary & secondary zones
          ctx.fillStyle = livery.accentColor;
          ctx.beginPath();
          ctx.moveTo(xAt(0.33), yTop);
          ctx.lineTo(xAt(0.39), yTop);
          ctx.lineTo(xAt(0.71), yTop + hBand * 0.72);
          ctx.lineTo(xAt(0.65), yTop + hBand * 0.72);
          ctx.closePath();
          ctx.fill();

          // Lower accent sill stripe running nose-to-tail
          ctx.fillRect(width * 0.03, yBot - hBand * 0.065, width * 0.94, hBand * 0.065);

          // Bold dorsal sharkfin PORSCHE wordmark & vertical number stripe
          ctx.save();
          ctx.fillStyle = livery.accentColor === '#141418' || livery.accentColor === '#09090b' ? '#f8fafc' : '#111827';
          ctx.font = '900 32px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('PORSCHE', xAt(0.18), yTop + hBand * 0.14);
          ctx.restore();
        };

        // Left side (tail on left, canvas y = 0.57..0.95)
        drawPenskeFlank(height * 0.57, height * 0.95, true);
        // Right side (tail on right, canvas y = 0.14..0.52)
        drawPenskeFlank(height * 0.14, height * 0.52, false);

        // Top rear deck PORSCHE wordmark
        ctx.fillStyle = livery.secondaryColor === '#f8fafc' ? '#141418' : '#f8fafc';
        ctx.font = '900 28px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('PORSCHE', topCx, height * 0.118);
        break;
      }

      case 'gazoo': {
        // Bold Toyota Gazoo Racing diagonal slashes + GR emblem + DENSO/HYBRID motorsport markings
        for (const base of [height * 0.78, height * 0.36]) {
          ctx.save();
          ctx.translate(width * 0.5, base);
          ctx.fillStyle = livery.secondaryColor;
          ctx.beginPath();
          ctx.moveTo(-580, -240); ctx.lineTo(-220, -240); ctx.lineTo(-50, 240); ctx.lineTo(-420, 240);
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = livery.accentColor;
          ctx.beginPath();
          ctx.moveTo(-210, -240); ctx.lineTo(-140, -240); ctx.lineTo(30, 240); ctx.lineTo(-40, 240);
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#09090b';
          ctx.fillRect(-980, 120, 1960, 110);
          ctx.fillStyle = livery.secondaryColor;
          ctx.font = '900 108px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('GR', 190, 20);
          ctx.fillStyle = livery.accentColor;
          ctx.font = 'bold 34px sans-serif';
          ctx.fillText('TOYOTA GAZOO RACING   •   DENSO   •   HYBRID', 0, 185);
          ctx.restore();
        }
        ctx.fillStyle = livery.secondaryColor;
        ctx.fillRect(width * 0.24, height * 0.01, width * 0.12, height * 0.08);
        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(width * 0.26, height * 0.09, width * 0.08, height * 0.04);
        break;
      }

      case 'afcorse_yellow': {
        // Giallo Modena #83 AF Corse Ferrari 499P heritage layout
        ctx.fillStyle = livery.secondaryColor; // Rosso Corsa stripes
        ctx.fillRect(0, height * 0.85, width, height * 0.07);
        ctx.fillRect(0, height * 0.43, width, height * 0.07);
        ctx.fillRect(width * 0.20, height * 0.01, width * 0.20, height * 0.055);
        ctx.fillStyle = '#09090b'; // Carbon spine accent
        ctx.fillRect(width * 0.04, height * 0.72, width * 0.22, height * 0.08);
        ctx.fillRect(width * 0.74, height * 0.30, width * 0.22, height * 0.08);
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 42px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('AF CORSE  •  GIALLO MODENA', width * 0.5, height * 0.89);
        ctx.fillText('AF CORSE  •  GIALLO MODENA', width * 0.5, height * 0.47);
        break;
      }

      case 'jota_gold': {
        // Hertz Team JOTA metallic gold + matte black/red nose & sidepods
        ctx.fillStyle = livery.secondaryColor;
        ctx.fillRect(0, height * 0.84, width, height * 0.09);
        ctx.fillRect(0, height * 0.42, width, height * 0.09);
        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(0, height * 0.83, width, 16);
        ctx.fillRect(0, height * 0.41, width, 16);
        ctx.fillStyle = livery.secondaryColor;
        ctx.fillRect(width * 0.22, height * 0.01, width * 0.16, height * 0.035);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '900 48px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('HERTZ   •   TEAM JOTA', width * 0.5, height * 0.895);
        ctx.fillText('HERTZ   •   TEAM JOTA', width * 0.5, height * 0.475);
        break;
      }

      case 'm_camo': {
        // BMW M Motorsport diagonal asymmetric lightning stripes
        const stripeCols = [livery.secondaryColor, '#1d4ed8', livery.accentColor];
        for (const base of [height * 0.78, height * 0.36]) {
          for (let i = 0; i < 6; i++) {
            ctx.save();
            ctx.translate(width * (0.14 + i * 0.15), base);
            ctx.rotate(-0.42);
            ctx.fillStyle = stripeCols[i % 3];
            ctx.fillRect(-34, -260, 68, 520);
            ctx.restore();
          }
        }
        ctx.fillStyle = livery.secondaryColor;
        ctx.fillRect(width * 0.26, height * 0.01, width * 0.025, height * 0.14);
        ctx.fillStyle = '#1d4ed8';
        ctx.fillRect(width * 0.285, height * 0.01, width * 0.025, height * 0.14);
        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(width * 0.31, height * 0.01, width * 0.025, height * 0.14);
        break;
      }

      case 'plaid': {
        // Pfaff Motorsports iconic tartan plaid wrap
        const tile = 96;
        ctx.fillStyle = livery.primaryColor;
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = 'rgba(9,9,11,0.72)';
        for (let x = 0; x < width; x += tile * 2) ctx.fillRect(x, 0, tile, height);
        for (let y = 0; y < height; y += tile * 2) ctx.fillRect(0, y, width, tile);
        ctx.fillStyle = 'rgba(248,250,252,0.55)';
        for (let x = tile; x < width; x += tile * 2) ctx.fillRect(x + 28, 0, 12, height);
        for (let y = tile; y < height; y += tile * 2) ctx.fillRect(0, y + 28, width, 12);
        break;
      }

      case 'iron_dames': {
        // Iron Dames hot-pink / matte black / white angular bands
        ctx.fillStyle = livery.secondaryColor;
        ctx.fillRect(0, height * 0.84, width, height * 0.09);
        ctx.fillRect(0, height * 0.42, width, height * 0.09);
        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(0, height * 0.825, width, 20);
        ctx.fillRect(0, height * 0.405, width, 20);
        ctx.fillStyle = livery.accentColor;
        ctx.font = '900 44px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('IRON DAMES', width * 0.5, height * 0.895);
        ctx.fillText('IRON DAMES', width * 0.5, height * 0.475);
        break;
      }

      case 'alpine': {
        // Sharp French Alpine Blue metallic base + angled BWT hot-pink slash + Tricolore pinstripe + carbon rear deck
        ctx.fillStyle = '#090b10';
        ctx.fillRect(0, 0, width * 0.22, height);
        ctx.fillStyle = '#005ba9';
        ctx.fillRect(width * 0.22, 0, width * 0.78, height);
        // Subtle metallic diagonal sheen bands on sidepods
        for (const base of [height * 0.84, height * 0.42]) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(width * 0.24, base + height * 0.08);
          ctx.lineTo(width * 0.62, base - height * 0.04);
          ctx.lineTo(width * 0.84, base - height * 0.04);
          ctx.lineTo(width * 0.46, base + height * 0.08);
          ctx.closePath();
          ctx.fillStyle = livery.secondaryColor;
          ctx.fill();
          ctx.restore();
          // Crisp French Tricolore pinstripe along the slash
          ctx.fillStyle = '#1e40af';
          ctx.fillRect(width * 0.04, base + height * 0.072, width * 0.92, 6);
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(width * 0.04, base + height * 0.078, width * 0.92, 6);
          ctx.fillStyle = '#dc2626';
          ctx.fillRect(width * 0.04, base + height * 0.084, width * 0.92, 6);
        }
        // Nose tricolore stripe
        ctx.fillStyle = '#1d4ed8';
        ctx.fillRect(width * 0.28, height * 0.01, width * 0.018, height * 0.14);
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(width * 0.298, height * 0.01, width * 0.018, height * 0.14);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(width * 0.316, height * 0.01, width * 0.018, height * 0.14);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '900 44px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('ALPINE', width * 0.54, height * 0.88);
        ctx.fillText('ALPINE', width * 0.54, height * 0.46);
        break;
      }

      case 'weissach':
      case 'stripes':
      default: {
        // Dual longitudinal racing stripes + flank accent belt across top & sidepods
        const topCx = width * 0.30;
        const stripeW = width * 0.055;
        const stripeGap = width * 0.015;

        ctx.fillStyle = livery.secondaryColor;
        ctx.fillRect(topCx - stripeGap / 2 - stripeW, height * 0.01, stripeW, height * 0.13);
        ctx.fillRect(topCx + stripeGap / 2, height * 0.01, stripeW, height * 0.13);

        // Horizontal belt line across both flanks so 3-4 colors stand out clearly in side view
        ctx.fillRect(width * 0.04, height * 0.83, width * 0.92, height * 0.036);
        ctx.fillRect(width * 0.04, height * 0.41, width * 0.92, height * 0.036);

        // Thin accent pinstripes
        ctx.fillStyle = livery.accentColor;
        ctx.fillRect(topCx - stripeGap / 2 - stripeW - 6, height * 0.01, 5, height * 0.13);
        ctx.fillRect(topCx + stripeGap / 2 + stripeW + 1, height * 0.01, 5, height * 0.13);
        ctx.fillRect(width * 0.04, height * 0.822, width * 0.92, 7);
        ctx.fillRect(width * 0.04, height * 0.402, width * 0.92, 7);
        break;
      }
    }

    // ==========================================
    // 3. Side Rocker Team Scripts (Suppressed for Rexy, which has belly scales)
    // ==========================================
    const isHypercarPlate =
      livery.decalType === 'penske' ||
      livery.decalType === 'gazoo' ||
      livery.decalType === 'afcorse_yellow' ||
      livery.decalType === 'jota_gold' ||
      livery.decalType === 'm_camo';
    if (livery.decalType === 'penske') {
      ctx.fillStyle = livery.accentColor;
      ctx.fillRect(width * 0.04, height * 0.925, width * 0.92, height * 0.025);
      ctx.fillRect(width * 0.04, height * 0.495, width * 0.92, height * 0.025);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('PORSCHE PENSKE MOTORSPORT', width * 0.50, height * 0.9375);
      ctx.fillText('PORSCHE PENSKE MOTORSPORT', width * 0.50, height * 0.5075);
    } else if (livery.decalType !== 'rexy') {
      ctx.fillStyle = livery.secondaryColor;
      ctx.fillRect(width * 0.05, height * 0.93, width * 0.90, height * 0.025);
      ctx.fillRect(width * 0.05, height * 0.51, width * 0.90, height * 0.025);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 26px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = livery.team.toUpperCase();
      ctx.fillText(label, width * 0.55, height * 0.942);
      ctx.fillText(label, width * 0.55, height * 0.522);
    }

    // ==========================================================
    // 4. Competition Race Number Door & Hood Plates (1:1 Placements)
    // ==========================================================
    if (isHypercarPlate) {
      // Official FIA WEC / IMSA Hypercar rectangular number plates
      const wecPlates = [
        { x: width * 0.52, y: height * 0.77, w: 190, h: 145 },
        { x: width * 0.48, y: height * 0.34, w: 190, h: 145 },
        { x: width * 0.30, y: height * 0.052, w: 132, h: 98 },
      ];
      for (const plate of wecPlates) {
        ctx.save();
        const px = plate.x - plate.w / 2;
        const py = plate.y - plate.h / 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(px, py, plate.w, plate.h);
        ctx.strokeStyle = '#09090b';
        ctx.lineWidth = 6;
        ctx.strokeRect(px, py, plate.w, plate.h);

        const barH = plate.h * 0.28;
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(px, py, plate.w, barH);
        ctx.fillStyle = '#ffffff';
        ctx.font = `900 ${Math.round(barH * 0.54)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('HYPERCAR', plate.x, py + barH * 0.5);

        ctx.fillStyle = '#09090b';
        const numSize = Math.round(plate.h * (displayNum.length > 2 ? 0.48 : 0.6));
        ctx.font = `900 ${numSize}px monospace, -apple-system, sans-serif`;
        ctx.fillText(displayNum, plate.x, py + barH + (plate.h - barH) * 0.52);
        ctx.restore();
      }
    } else if (livery.decalType === 'rexy') {
      // Official IMSA WeatherTech rectangular competition plates
      const imsaPlates = [
        { x: width * 0.54, y: height * 0.76, w: 185, h: 142 }, // Left Door (forward of door handle)
        { x: width * 0.46, y: height * 0.36, w: 185, h: 142 }, // Right Door (forward of door handle)
        { x: width * 0.30, y: height * 0.046, w: 140, h: 105 }, // Front Hood
      ];

      for (const plate of imsaPlates) {
        ctx.save();
        const px = plate.x - plate.w / 2;
        const py = plate.y - plate.h / 2;

        // White plate body
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(px, py, plate.w, plate.h);

        // Black outer frame
        ctx.strokeStyle = '#09090b';
        ctx.lineWidth = 6;
        ctx.strokeRect(px, py, plate.w, plate.h);

        // Top WeatherTech IMSA Header Bar
        const barH = plate.h * 0.28;
        // Red IMSA segment
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(px, py, plate.w * 0.38, barH);
        // Blue WeatherTech segment
        ctx.fillStyle = '#1d4ed8';
        ctx.fillRect(px + plate.w * 0.38, py, plate.w * 0.62, barH);

        // Header Text
        ctx.fillStyle = '#ffffff';
        ctx.font = `900 ${Math.round(barH * 0.55)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('IMSA', px + plate.w * 0.19, py + barH * 0.5);
        ctx.fillText('WeatherTech', px + plate.w * 0.69, py + barH * 0.5);

        // Dynamic Competition Number (Default #80 for Rexy)
        ctx.fillStyle = '#09090b';
        const numSize = Math.round(plate.h * 0.58);
        ctx.font = `900 ${numSize}px monospace, -apple-system, sans-serif`;
        ctx.fillText(displayNum, plate.x, py + barH + (plate.h - barH) * 0.5);
        ctx.restore();
      }
    } else {
      // Traditional roundel circles for historic / GT endurance liveries
      const roundels = [
        { x: width * 0.52, y: height * 0.77, r: 85 }, // Left Door (Tail=Left, Nose=Right)
        { x: width * 0.48, y: height * 0.37, r: 85 }, // Right Door (Nose=Left, Tail=Right)
        { x: width * 0.30, y: height * 0.05, r: 65 }, // Front Frunk Hood
      ];

      for (const rnd of roundels) {
        // Pure white roundel circle
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(rnd.x, rnd.y, rnd.r, 0, Math.PI * 2);
        ctx.fill();

        // Outer competition border
        ctx.strokeStyle = '#09090b';
        ctx.lineWidth = 7;
        ctx.stroke();

        // Active Race Number (Dynamic, User-Selectable)
        ctx.fillStyle = '#09090b';
        const fontSize = Math.round(rnd.r * (displayNum.length > 2 ? 0.95 : 1.15));
        ctx.font = `900 ${fontSize}px monospace, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(displayNum, rnd.x, rnd.y + 3);
      }
    }

    // ==========================================
    // 5. Motorsport Sponsor Badges
    // ==========================================
    ctx.font = 'bold 22px sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('MICHELIN', width * 0.30, height * 0.015);
    ctx.fillText('MOBIL 1  •  BILSTEIN  •  ADAC 24H  •  FIA WEC', width * 0.50, height * 0.985);

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = true;
    texture.anisotropy = 16;
    texture.needsUpdate = true;
    return texture;
  }
}

/**
 * Standardized Vehicle Model Sanitizer & Livery Adapter.
 * Applied uniformly across all 3D car models to:
 * 1. Completely strip and hide all civilian street license plates.
 * 2. Sanitize floor planes, cameras, and helper dummies.
 * 3. Generate 1:1 standardized flat profile wrap UVs via StandardWrapMapper.
 * 4. Apply high-fidelity dynamic livery skins across bodywork with player-selected car number.
 */
export class VehicleModelAdapter {
  /**
   * Sanitizes any loaded vehicle GLTF scene:
   * Removes all license plate meshes and unwanted camera/light dummies.
   */
  public static sanitizeModel(model: THREE.Object3D): void {
    const toRemove: THREE.Object3D[] = [];

    model.traverse((child) => {
      const name = (child.name || '').toLowerCase();
      // Never strip structural vehicle root/hierarchy nodes (prevents substring matches like "van[tag]e_gt3_evo_root")
      if (
        name.endsWith('_root') ||
        name === 'chassis_body' ||
        name === 'group_dynamics' ||
        name.startsWith('wheel_node_') ||
        name.startsWith('spin_node_')
      ) {
        return;
      }

      // Plate & helper removal: strip civilian license plates, scene helpers, and stock steering wheels
      // while preserving authentic manufacturer badges/logos/emblems and LED TAG_* meshes.
      let matches = false;
      const hasPlateWord = (s: string) =>
        s.includes('plate') && !s.includes('endplate') && !s.includes('footplate') && !s.includes('skidplate');
      if (
        name.includes('licence') ||
        name.includes('license') ||
        hasPlateWord(name) ||
        name.startsWith('hemi') ||
        (name.startsWith('light') && !(child instanceof THREE.Mesh)) ||
        name.startsWith('camera') ||
        name === 'plane' ||
        name.includes('steeringwheel') ||
        name.includes('steeringcolumn') ||
        name.includes('node_steering')
      ) {
        matches = true;
      }

      // Check materials for civilian license plate textures
      if (child instanceof THREE.Mesh) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          const matName = (m?.name || '').toLowerCase();
          if (
            matName.includes('licence') ||
            matName.includes('license') ||
            hasPlateWord(matName)
          ) {
            matches = true;
            break;
          }
        }
      }

      if (matches) {
        child.visible = false;
        toRemove.push(child);
      }
    });

    for (const obj of toRemove) {
      obj.parent?.remove(obj);
    }
  }

  /**
   * Applies a standardized livery theme across the vehicle's bodywork,
   * wing endplates, brake calipers, and centerlock wheels.
   */
  public static applyLivery(
    model: THREE.Object3D,
    livery: LiveryTheme,
    paintMaterial: THREE.MeshStandardMaterial,
    caliperMaterial: THREE.MeshStandardMaterial,
    rimMaterial: THREE.MeshStandardMaterial,
    wingEndplateMaterial?: THREE.MeshStandardMaterial,
    customCarNumber?: string,
    wrapBounds?: VehicleWrapBounds
  ): void {
    if (livery.preserveOriginalTextures) {
      restoreOriginalModelMaterials(model, livery, rimMaterial, caliperMaterial, customCarNumber);
      return;
    }

    ensureUniqueGeometryForWrap(model);
    setFactoryDecalsVisible(model, false);
    StandardWrapMapper.applyToModel(model, wrapBounds);

    // 2. Synthesize dynamic wrap texture with user-chosen race number + real PBR finish
    const liveryTexture = LiveryGenerator.generateTexture(livery, customCarNumber);
    const finish = livery.paintFinish ?? (livery.carbonFinish === 'matte' ? 'matte' : 'gloss');
    const finishProps =
      finish === 'matte'
        ? { roughness: 0.62, metalness: 0.14, clearcoat: 0.08, clearcoatRoughness: 0.55, envMapIntensity: 1.1 }
        : finish === 'satin'
          ? { roughness: 0.36, metalness: 0.26, clearcoat: 0.38, clearcoatRoughness: 0.28, envMapIntensity: 1.35 }
          : finish === 'metallic'
            ? { roughness: 0.22, metalness: 0.58, clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.85 }
            : { roughness: 0.16, metalness: 0.25, clearcoat: 1.0, clearcoatRoughness: 0.05, envMapIntensity: 1.7 };
    paintMaterial.color.set(0xffffff); // Pure white multiplier so texture colors render 1:1 true-to-life
    paintMaterial.map = liveryTexture;
    paintMaterial.roughness = finishProps.roughness;
    paintMaterial.metalness = finishProps.metalness;
    if (paintMaterial instanceof THREE.MeshPhysicalMaterial) {
      paintMaterial.clearcoat = finishProps.clearcoat;
      paintMaterial.clearcoatRoughness = finishProps.clearcoatRoughness;
      paintMaterial.envMapIntensity = finishProps.envMapIntensity;
    }
    paintMaterial.needsUpdate = true;

    // 3. Update brake caliper color
    caliperMaterial.color.set(livery.caliperColor);
    caliperMaterial.roughness = 0.35;
    caliperMaterial.metalness = 0.2;
    caliperMaterial.needsUpdate = true;

    // 4. Update centerlock rim color
    rimMaterial.color.set(livery.rimColor);
    rimMaterial.roughness = 0.30;
    rimMaterial.metalness = 0.85;
    rimMaterial.needsUpdate = true;

    // 5. Update aerodynamic wing endplates if present
    if (wingEndplateMaterial) {
      wingEndplateMaterial.color.set(livery.decalType === 'rexy' ? livery.primaryColor : livery.accentColor);
      wingEndplateMaterial.roughness = 0.3;
      wingEndplateMaterial.needsUpdate = true;
    }

    // 6. Traverse model to bind materials into standardized slots
    const nonShadowDetailRe =
      /interior|cockpit|dash|seat|belt|harness|cage|steering|button|led|screen|glass|window|windshield|mirror|caliper|disc|rotor|brake|bolt|nut|decal|badge|logo|emblem|grill|mesh|net|wiper|exhaust|pipe|radiator|engine|light|lens|lamp/;
    const shadowSizeScratch = new THREE.Vector3();
    model.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const name = child.name.toLowerCase();
        const matName = (child.material?.name || '').toLowerCase();

        let allowShadow = !nonShadowDetailRe.test(`${name} ${matName}`);
        if (allowShadow && child.geometry) {
          if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
          if (child.geometry.boundingBox) {
            child.geometry.boundingBox.getSize(shadowSizeScratch);
            const diag = shadowSizeScratch.length();
            if (diag < 0.45) allowShadow = false;
          }
        }
        child.userData.allowExteriorShadow = allowShadow;
        child.castShadow = allowShadow;
        child.receiveShadow = true;

        // License plates: permanent visibility guard (preserve aerodynamic endplates/footplates/skidplates)
        const isPlate =
          (name.includes('plate') &&
            !name.includes('endplate') &&
            !name.includes('footplate') &&
            !name.includes('skidplate')) ||
          matName.includes('license');
        if (name.includes('licence') || name.includes('license') || isPlate) {
          child.visible = false;
          return;
        }

        // Body Paint Slot (broadened for Sketchfab Hypercar/GT3/LMP material naming)
        const isExcludedFromPaint =
          /glass|window|light|lamp|brake|tire|tyre|rim|wheel|caliper|disc|carbon|interior|cockpit|seat|mirror|dash|steer|chrome|metal|plastic|rubber|grill|vent|mesh|net|exhaust|banner|sticker|decal|black_matt|logo|badge/.test(
            `${name} ${matName}`
          );
        if (
          !isExcludedFromPaint &&
          (/carpaint|paint|body|livery|skin|exterior|hull|cowling|fairing|ext_main/.test(matName) ||
            /chassis_paint|door_paint|hood_paint|body_paint/.test(name))
        ) {
          child.material = paintMaterial;
        }

        // Brake Calipers Slot
        if (name.includes('caliper') || matName.includes('caliper')) {
          child.material = caliperMaterial;
        }

        // Wheel Rims Slot
        if (name.includes('rim') || matName.includes('rim')) {
          child.material = rimMaterial;
        }

        // Wing Endplates & Active Aero Flaps Slot
        if (wingEndplateMaterial && (name.includes('endplate') || matName.includes('weissach') || name.includes('wing_flap'))) {
          child.material = wingEndplateMaterial;
        }

        // Cockpit Transparent Glass Slot
        if (
          matName.includes('glass') ||
          matName.includes('window') ||
          name.includes('glass') ||
          name.includes('window')
        ) {
          if (!matName.includes('light') && !name.includes('light')) {
            child.material = new THREE.MeshPhysicalMaterial({
              color: 0x111111,
              roughness: 0.1,
              transmission: 0.90,
              transparent: true,
              opacity: 0.20,
              depthWrite: false,
            });
          }
        }

        // Recessed Headlight & Taillight Outer Glass Covers (clear polycarbonate lens over recessed housings)
        if (
          name === 'headlight_glass' ||
          name === 'signal_front_glass' ||
          name === 'taillight_main_glass' ||
          matName.includes('glass_lights')
        ) {
          const isRearGlass = name.includes('taillight');
          child.material = new THREE.MeshPhysicalMaterial({
            color: isRearGlass ? 0x2a0808 : 0xe2e8f0,
            roughness: 0.06,
            metalness: 0.05,
            transmission: 0.88,
            transparent: true,
            opacity: isRearGlass ? 0.32 : 0.22,
            depthWrite: false,
          });
        }

        // Recessed Headlight & Taillight Internal Housings (deep matte carbon/obsidian buckets)
        if (
          name.includes('headlight_housing') ||
          name.includes('taillight_housing')
        ) {
          child.material = new THREE.MeshStandardMaterial({
            color: 0x09090b,
            roughness: 0.28,
            metalness: 0.75,
          });
        }

        // Headlights: Authentic Endurance Racing Yellow for Rexy / IMSA GTP #7 & #85, Xenon LED for standard
        if (name.includes('headlight_emissive') || name.includes('signal_front_emissive') || matName.includes('headlight_emissive')) {
          const emMat = child.material as THREE.MeshStandardMaterial;
          if (emMat && emMat.isMeshStandardMaterial) {
            if (
              livery.decalType === 'rexy' ||
              livery.id === 'porsche_penske_7' ||
              livery.id === 'porsche_jdcmiller_85'
            ) {
              emMat.color.set(0xfef08a);
              emMat.emissive.set(0xfbbf24);
              emMat.emissiveIntensity = 2.8;
            } else {
              emMat.color.set(0xffffff);
              emMat.emissive.set(0xe0f2fe);
              emMat.emissiveIntensity = 1.8;
            }
            emMat.roughness = 0.1;
            emMat.needsUpdate = true;
          }
        }
      }
    });
  }
}
