import type { TireCompound } from '../../common/types';

// F1 2026 maximum energy flow 3000 MJ/h. Assumed 43 MJ/kg and 0.75 kg/L.
// Other classes use estimated peak flow. Track actual consumption for pit forecasts.
export function fuelFlow(vehicleClass: string, throttle: number, rpmRatio: number, map = 1) {
  const peak = vehicleClass === 'Formula 1' ? 3000/(3600*43*.75) :
    ['Hypercar','GTP','LMP2'].includes(vehicleClass) ? .047 : vehicleClass==='GT4' ? .035 : .042;
  const rpm = Math.min(1,Math.max(0,rpmRatio));
  const load = Math.min(1,Math.max(0,throttle));
  return .0006 + (peak-.0006)*Math.min(1,load*map*(.3+.7*rpm));
}

export function tyreWear(workJ: number, metres: number, tempC: number, compound: number, rainTyre: boolean, wetness: number, category = 'gt') {
  const heat = 1 + Math.max(0,tempC-(rainTyre?85:105))*.012;
  const drying = rainTyre ? 1 + 1.5*Math.max(0,1-wetness*5) : 1;
  const life = category==='f1' ? .72 : category==='prototype' ? 1.5 : 1.15;
  return (metres/520000 + workJ/32_000_000)*compound*heat*drying/life;
}

export function wearGrip(wear: number) {
  const w = Math.max(0,Math.min(1,wear));
  return 1 - .08*w - .14*w**3 - .13*Math.max(0,(w-.85)/.15)**2;
}

export function compoundFactors(compound: TireCompound, weather = true) {
    switch (compound) {
      case 'slick_soft':
        return { gripScale: 1.07, wearRateScale: 1.50 };
      case 'slick_hard':
        return { gripScale: 0.94, wearRateScale: 0.62 };
      case 'intermediate':
        return { gripScale: weather ? 1.0 : 0.94, wearRateScale: 1.08 };
      case 'wet':
        return { gripScale: weather ? 1.0 : 0.88, wearRateScale: 1.15 };
      case 'slick_medium':
      default:
        return { gripScale: 1.00, wearRateScale: 1.00 };
    }
}
