import { CockpitRig } from './types';
import { GtCockpit } from './gt-cockpit';
import { F1Cockpit } from './f1-cockpit';
import { PrototypeCockpit } from './prototype-cockpit';
import { Rb22Cockpit } from '../../../vehicles/redbull-rb22/rb22-cockpit';
import { P963Cockpit } from '../../../vehicles/porsche-963/p963-cockpit';

const BRAND_ACCENT_BY_ID: Record<string, string> = {
  porsche_911_rsr_19_992: '#ef4444',
  porsche_718_cayman_gt4_rs: '#facc15',
  porsche_963_lmdh: '#dc2626',
  ferrari_499p: '#dc2626',
  ferrari_296_gt3: '#dc2626',
  ferrari_sf26_2026: '#dc2626',
  toyota_gr010: '#e11d48',
  toyota_gr_supra_gt4_evo: '#ef4444',
  cadillac_v_series_r: '#f59e0b',
  cadillac_mac26_2026: '#eab308',
  bmw_m_hybrid_v8: '#2563eb',
  bmw_m4_gt3: '#2563eb',
  acura_arx_06: '#0ea5e9',
  alpine_a424: '#3b82f6',
  alpine_a526_2026: '#ec4899',
  peugeot_9x8_2024: '#84cc16',
  lamborghini_sc63: '#22c55e',
  oreca_07_gibson: '#06b6d4',
  ligier_js_p320: '#38bdf8',
  corvette_z06_gt3_r: '#eab308',
  aston_martin_vantage_gt3_evo: '#10b981',
  aston_martin_amr26_2026: '#10b981',
  ford_mustang_gt3: '#2563eb',
  mercedes_amg_gt3_evo: '#14b8a6',
  mercedes_w17_2026: '#14b8a6',
  audi_r8_lms_gt3_evo2: '#94a3b8',
  audi_r26_2026: '#22c55e',
  mclaren_720s_gt3_evo: '#f97316',
  mclaren_mcl40_2026: '#f97316',
  redbull_rb22_2026: '#facc15',
  racing_bulls_vcarb03_2026: '#38bdf8',
  williams_fw48_2026: '#2563eb',
  haas_vf26_2026: '#ef4444',
};

function addRollcageFrame(rig: CockpitRig, accentHex: string, kind: 'gt' | 'proto' | 'f1'): void {
  const THREE_NS = rig.group.constructor as unknown as undefined;
  void THREE_NS;
  // Build crisp structural framing around the driver eye using the same Three.js classes present on rig.group
  if (!rig.group.children.length) return;
  const MeshCtor = (rig.steeringWheelGroup.children.find((c: any) => c.isMesh)?.constructor ??
    rig.group.children.find((c: any) => c.isMesh)?.constructor) as any;
  if (!MeshCtor) return;
  // Accent badge strip on top of dash / cockpit cowl handled inside individual cockpit classes
  rig.group.userData.accentHex = accentHex;
  rig.group.userData.cockpitKind = kind;
}

export class CockpitFactory {
  static createCockpit(typeOrClass: string, vehicleId?: string): CockpitRig {
    const accentHex = (vehicleId && BRAND_ACCENT_BY_ID[vehicleId]) || '#dc2626';
    const normalized = typeOrClass.toLowerCase();

    let rig: CockpitRig;
    if (normalized.includes('f1') || normalized.includes('formula') || normalized.includes('open') || vehicleId?.endsWith('_2026')) {
      rig = normalized.includes('legacy') ? new F1Cockpit() : new Rb22Cockpit(accentHex);
      addRollcageFrame(rig, accentHex, 'f1');
      return rig;
    }

    if (
      normalized.includes('hypercar') ||
      normalized.includes('gtp') ||
      normalized.includes('lmdh') ||
      normalized.includes('lmh') ||
      normalized.includes('prototype')
    ) {
      if (vehicleId === 'oreca_07_gibson' || vehicleId === 'ligier_js_p320' || normalized.includes('lmp')) {
        rig = new PrototypeCockpit(accentHex, vehicleId === 'ligier_js_p320' ? 'LMP3 SPEC' : 'LMP2 SPEC');
      } else {
        const title = vehicleId ? vehicleId.replace(/_/g, ' ').toUpperCase().slice(0, 16) : 'LMDh HYBRID';
        rig = new P963Cockpit(accentHex, title);
      }
      addRollcageFrame(rig, accentHex, 'proto');
      return rig;
    }

    if (normalized.includes('lmp')) {
      rig = new PrototypeCockpit(accentHex);
      addRollcageFrame(rig, accentHex, 'proto');
      return rig;
    }

    const isPorsche = !vehicleId || vehicleId.includes('porsche');
    const badge = vehicleId?.includes('gt4') ? 'GT4' : 'GT3';
    rig = new GtCockpit(accentHex, isPorsche ? 'PORSCHE' : badge, isPorsche);
    addRollcageFrame(rig, accentHex, 'gt');
    return rig;
  }
}
