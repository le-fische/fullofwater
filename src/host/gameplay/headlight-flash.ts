// One tap requests three short pulses. Keep the request active in the dark
// intervals too, so slower relay and mirror update rates cannot miss it.
export const FLASH_DURATION = .9;

export function flashPulse(remaining: number) {
  if (remaining <= 0 || remaining > FLASH_DURATION + 1e-6) return false;
  return Math.min(899, Math.round(Math.max(0, FLASH_DURATION - remaining) * 1000)) % 300 < 170;
}
