import { CarProfile, TireCompound } from './types';
import { VehicleRegistry } from './vehicle-registry';
import { RB22_BOP_OVERLAYS } from '../vehicles/redbull-rb22/rb22-profile';

export interface VehicleBoPOverlay {
  id: string;
  vehicleId: string;
  series: string;
  massKg?: number;
  ballastKg?: number;
  restrictorPercent?: number;
  torqueScale?: number;
  tireCompound?: TireCompound;
  tireGripScale?: number;
  dragScale?: number;
  downforceScale?: number;
  aeroBalanceFront?: number;
  powerPS?: number;
}

const overlays = new Map<string, VehicleBoPOverlay>();

export function registerVehicleBoP(overlay: VehicleBoPOverlay): void {
  overlays.set(overlay.id, overlay);
}

export function getVehicleBoP(id: string): VehicleBoPOverlay | undefined {
  return overlays.get(id);
}

export function getVehicleBoPOverlays(vehicleId: string): VehicleBoPOverlay[] {
  return [...overlays.values()].filter((overlay) => overlay.vehicleId === vehicleId);
}

export const BASELINE_BOP_OVERLAYS: VehicleBoPOverlay[] = [
  {
    id: 'porsche_911_rsr_sro_gt3',
    vehicleId: 'porsche_911_rsr_19_992',
    series: 'GT World Challenge Europe (SRO)',
    massKg: 1295,
    ballastKg: 15,
    restrictorPercent: 98,
    tireCompound: 'slick_medium',
    tireGripScale: 1.0,
    dragScale: 1.02,
    downforceScale: 0.96,
    aeroBalanceFront: 0.44,
  },
  {
    id: 'porsche_911_rsr_wec_lmgt3',
    vehicleId: 'porsche_911_rsr_19_992',
    series: 'FIA WEC (LMGT3)',
    massKg: 1305,
    ballastKg: 20,
    restrictorPercent: 96,
    tireCompound: 'slick_medium',
    tireGripScale: 0.98,
    dragScale: 0.94,
    downforceScale: 0.92,
    aeroBalanceFront: 0.45,
  },
  {
    id: 'porsche_911_rsr_imsa_gtd',
    vehicleId: 'porsche_911_rsr_19_992',
    series: 'IMSA WeatherTech (GTD / GTD PRO)',
    massKg: 1300,
    ballastKg: 10,
    restrictorPercent: 97,
    tireCompound: 'slick_medium',
    tireGripScale: 0.99,
    dragScale: 1.0,
    downforceScale: 0.95,
    aeroBalanceFront: 0.44,
  },
  // 10 Formula 1 Team Tuning Profiles (shared formula_apex_2026 GLB)
  { id: 'f1_red_bull', vehicleId: 'formula_apex_2026', series: 'Red Bull Racing RBPT', massKg: 798, torqueScale: 1.015, dragScale: 0.95, downforceScale: 1.04, aeroBalanceFront: 0.445, powerPS: 1015 },
  { id: 'f1_ferrari', vehicleId: 'formula_apex_2026', series: 'Scuderia Ferrari HP', massKg: 798, torqueScale: 1.010, dragScale: 0.94, downforceScale: 1.01, aeroBalanceFront: 0.44, powerPS: 1010 },
  { id: 'f1_mclaren', vehicleId: 'formula_apex_2026', series: 'McLaren Mercedes', massKg: 798, torqueScale: 1.005, dragScale: 0.98, downforceScale: 1.06, aeroBalanceFront: 0.45, powerPS: 1005 },
  { id: 'f1_mercedes', vehicleId: 'formula_apex_2026', series: 'Mercedes-AMG Petronas', massKg: 798, torqueScale: 1.002, dragScale: 0.99, downforceScale: 1.02, aeroBalanceFront: 0.44, powerPS: 1002 },
  { id: 'f1_aston_martin', vehicleId: 'formula_apex_2026', series: 'Aston Martin Aramco', massKg: 800, torqueScale: 0.992, dragScale: 1.02, downforceScale: 1.01, aeroBalanceFront: 0.44, powerPS: 992 },
  { id: 'f1_alpine', vehicleId: 'formula_apex_2026', series: 'BWT Alpine F1 Team', massKg: 802, torqueScale: 0.975, dragScale: 1.01, downforceScale: 0.98, aeroBalanceFront: 0.435, powerPS: 975 },
  { id: 'f1_williams', vehicleId: 'formula_apex_2026', series: 'Williams Racing', massKg: 800, torqueScale: 0.995, dragScale: 0.93, downforceScale: 0.96, aeroBalanceFront: 0.435, powerPS: 995 },
  { id: 'f1_haas', vehicleId: 'formula_apex_2026', series: 'MoneyGram Haas Ferrari', massKg: 801, torqueScale: 0.990, dragScale: 0.97, downforceScale: 0.97, aeroBalanceFront: 0.44, powerPS: 990 },
  { id: 'f1_racing_bulls', vehicleId: 'formula_apex_2026', series: 'Visa Cash App RB', massKg: 800, torqueScale: 0.994, dragScale: 1.00, downforceScale: 0.99, aeroBalanceFront: 0.44, powerPS: 994 },
  { id: 'f1_audi_sauber', vehicleId: 'formula_apex_2026', series: 'Audi / Kick Sauber F1', massKg: 802, torqueScale: 0.985, dragScale: 1.01, downforceScale: 0.98, aeroBalanceFront: 0.44, powerPS: 985 },
  // Hypercar / GTP BoPs
  ...['porsche_963_lmdh', 'cadillac_v_series_r', 'bmw_m_hybrid_v8', 'lamborghini_sc63'].flatMap((vehicleId): VehicleBoPOverlay[] => [
    { id: `${vehicleId}_wec_hypercar`, vehicleId, series: 'FIA WEC (Hypercar)', massKg: 1042, restrictorPercent: 98, tireCompound: 'slick_medium', dragScale: 0.98, downforceScale: 0.98 },
    { id: `${vehicleId}_imsa_gtp`, vehicleId, series: 'IMSA WeatherTech (GTP)', massKg: 1030, restrictorPercent: 100, tireCompound: 'slick_soft', tireGripScale: 1.01, dragScale: 1.01, downforceScale: 1.02 },
  ]),
  ...['ferrari_499p', 'toyota_gr010', 'alpine_a424', 'peugeot_9x8_2024'].map((vehicleId): VehicleBoPOverlay => ({
    id: `${vehicleId}_wec_hypercar`, vehicleId, series: 'FIA WEC (Hypercar)', massKg: vehicleId === 'toyota_gr010' ? 1052 : 1042, restrictorPercent: 98, tireCompound: 'slick_medium', dragScale: 0.98, downforceScale: 0.98,
  })),
  { id: 'acura_arx_06_imsa_gtp', vehicleId: 'acura_arx_06', series: 'IMSA WeatherTech (GTP)', massKg: 1030, restrictorPercent: 100, tireCompound: 'slick_soft', tireGripScale: 1.01, dragScale: 1.01, downforceScale: 1.02 },
  // LMP2 & LMP3 BoPs
  { id: 'oreca_07_gibson_elms_lmp2', vehicleId: 'oreca_07_gibson', series: 'ELMS (LMP2 600 HP)', massKg: 950, restrictorPercent: 100, powerPS: 600, tireCompound: 'slick_soft', dragScale: 1.02, downforceScale: 1.04 },
  { id: 'oreca_07_gibson_wec_lemans_lmp2', vehicleId: 'oreca_07_gibson', series: 'WEC Le Mans (LMP2 550 HP)', massKg: 970, restrictorPercent: 92, powerPS: 550, tireCompound: 'slick_medium', dragScale: 0.91, downforceScale: 0.88 },
  { id: 'oreca_07_gibson_imsa_lmp2', vehicleId: 'oreca_07_gibson', series: 'IMSA (LMP2)', massKg: 950, restrictorPercent: 96, powerPS: 575, tireCompound: 'slick_medium', dragScale: 0.98, downforceScale: 0.98 },
  { id: 'ligier_js_p320_elms_lmp3', vehicleId: 'ligier_js_p320', series: 'ELMS / Le Mans Cup (LMP3)', massKg: 950, restrictorPercent: 100, powerPS: 460, tireCompound: 'slick_medium' },
  // GT3 / LMGT3 / GTD BoPs
  ...['ferrari_296_gt3', 'bmw_m4_gt3', 'aston_martin_vantage_gt3_evo', 'ford_mustang_gt3', 'mclaren_720s_gt3_evo'].flatMap((vehicleId): VehicleBoPOverlay[] => [
    { id: `${vehicleId}_sro_gt3`, vehicleId, series: 'GT World Challenge (SRO)', ballastKg: 15, restrictorPercent: 97, tireCompound: 'slick_medium', dragScale: 1.01, downforceScale: 0.97 },
    { id: `${vehicleId}_wec_lmgt3`, vehicleId, series: 'FIA WEC (LMGT3)', ballastKg: 25, restrictorPercent: 94, tireCompound: 'slick_medium', dragScale: 0.95, downforceScale: 0.93 },
    { id: `${vehicleId}_imsa_gtd`, vehicleId, series: 'IMSA (GTD / GTD PRO)', ballastKg: 20, restrictorPercent: 96, tireCompound: 'slick_medium', dragScale: 0.99, downforceScale: 0.96 },
  ]),
  { id: 'corvette_z06_gt3_r_wec_lmgt3', vehicleId: 'corvette_z06_gt3_r', series: 'FIA WEC (LMGT3)', ballastKg: 25, restrictorPercent: 94, tireCompound: 'slick_medium', dragScale: 0.95, downforceScale: 0.93 },
  { id: 'corvette_z06_gt3_r_imsa_gtd', vehicleId: 'corvette_z06_gt3_r', series: 'IMSA (GTD / GTD PRO)', ballastKg: 20, restrictorPercent: 96, tireCompound: 'slick_medium', dragScale: 0.99, downforceScale: 0.96 },
  { id: 'mercedes_amg_gt3_evo_sro_gt3', vehicleId: 'mercedes_amg_gt3_evo', series: 'GT World Challenge (SRO)', ballastKg: 15, restrictorPercent: 97, tireCompound: 'slick_medium' },
  { id: 'mercedes_amg_gt3_evo_imsa_gtd', vehicleId: 'mercedes_amg_gt3_evo', series: 'IMSA (GTD)', ballastKg: 20, restrictorPercent: 96, tireCompound: 'slick_medium' },
  { id: 'audi_r8_lms_gt3_evo2_sro_gt3', vehicleId: 'audi_r8_lms_gt3_evo2', series: 'GT World Challenge (SRO)', ballastKg: 15, restrictorPercent: 97, tireCompound: 'slick_medium' },
  // GT4 BoPs
  { id: 'porsche_718_cayman_gt4_rs_gt4_clubsport', vehicleId: 'porsche_718_cayman_gt4_rs', series: 'GT4 Clubsport Trophy', restrictorPercent: 98, tireCompound: 'slick_medium' },
  { id: 'toyota_gr_supra_gt4_evo_gt4_clubsport', vehicleId: 'toyota_gr_supra_gt4_evo', series: 'GT4 Clubsport Trophy', restrictorPercent: 100, tireCompound: 'slick_medium' },
  ...RB22_BOP_OVERLAYS,
];

for (const overlay of BASELINE_BOP_OVERLAYS) {
  registerVehicleBoP(overlay);
}

export function resolveVehicleProfile(vehicleId: string, overlayIds: string[] = []): CarProfile {
  const profile = structuredClone(VehicleRegistry.getVehicle(vehicleId));
  for (const overlayId of overlayIds) {
    const overlay = overlays.get(overlayId);
    if (!overlay || overlay.vehicleId !== vehicleId) continue;
    if (overlay.massKg !== undefined) profile.chassis.massKg = overlay.massKg;
    if (overlay.ballastKg !== undefined) profile.chassis.massKg += overlay.ballastKg;
    profile.specs.weightKg = profile.chassis.massKg;
    if (overlay.powerPS !== undefined) profile.specs.powerPS = overlay.powerPS;

    const torqueScale = (overlay.torqueScale ?? 1) * ((overlay.restrictorPercent ?? 100) / 100);
    if (torqueScale !== 1) {
      profile.engine.torqueCurve = profile.engine.torqueCurve.map(([rpm, torque]) => [rpm, torque * torqueScale]);
      profile.specs.torqueNm *= torqueScale;
    }
    if (overlay.tireCompound) profile.tires.compound = overlay.tireCompound;
    if (overlay.tireGripScale !== undefined) {
      for (const axle of [profile.tires.front, profile.tires.rear]) {
        axle.pacejkaLat.D *= overlay.tireGripScale;
        axle.pacejkaLong.D *= overlay.tireGripScale;
      }
    }
    if (overlay.dragScale !== undefined) profile.aero.dragCdA *= overlay.dragScale;
    if (overlay.downforceScale !== undefined) profile.aero.downforceClA *= overlay.downforceScale;
    if (overlay.aeroBalanceFront !== undefined) profile.aero.aeroBalanceFront = overlay.aeroBalanceFront;
  }
  return profile;
}
