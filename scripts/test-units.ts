import assert from 'node:assert/strict';
import {
  convertDistanceKm,
  convertElevationM,
  convertPressureBarToPsi,
  convertSpeed,
  convertTempC,
  downforceRefLabel,
  formatDistanceKm,
  formatElevationM,
  formatElevationText,
  formatHotPressurePsi,
  formatPressureBar,
  formatSetupDelta,
  formatSetupMetric,
  formatSpeed,
  formatTempC,
  formatTrackLengthText,
  getUnitSystem,
  onUnitSystemChange,
  preferredUnitsToSystem,
  setUnitSystem,
  speedUnitLabel,
  systemToPreferredUnits,
  toggleUnitSystem,
} from '../src/common/units';

console.log('VALIDATION: UNIVERSAL METRIC / IMPERIAL UNITS (OPTION 2)');

setUnitSystem('metric');
assert.equal(getUnitSystem(), 'metric');
assert.equal(speedUnitLabel(true), 'KM/H');
assert.equal(formatSpeed(100, 0), '100 km/h');
assert.equal(formatDistanceKm(7.004, 2, true), '7.00 KM');
assert.equal(formatElevationM(100, 0), '100 m');
assert.equal(formatTempC(25, 0), '25°C');
assert.equal(formatPressureBar(1.72), '1.72 bar');
assert.equal(formatHotPressurePsi(26.5), '1.83 bar');
assert.equal(downforceRefLabel(), 'DF @ 250');
assert.equal(formatSetupMetric('bar', 1.72), '1.72 bar');
assert.equal(formatSetupMetric('mm', 60), '60 mm');
assert.equal(formatSetupMetric('N/mm', 125000, 0.001, 0), '125 N/mm');
assert.equal(formatSetupMetric('Nm', 6800), '6800 Nm');
assert.equal(formatSetupMetric('L', 60), '60 L');

const events: string[] = [];
const unsub = onUnitSystemChange((sys) => events.push(sys));

assert.equal(toggleUnitSystem(), 'imperial');
assert.deepEqual(events, ['imperial']);
assert.equal(getUnitSystem(), 'imperial');
assert.equal(speedUnitLabel(true), 'MPH');
assert.ok(Math.abs(convertSpeed(160.9344) - 100) < 0.05);
assert.equal(formatSpeed(250, 0), '155 mph');
assert.ok(Math.abs(convertDistanceKm(10) - 6.2137) < 0.01);
assert.equal(formatDistanceKm(7.004, 2, true), '4.35 MI');
assert.equal(formatTrackLengthText('7.00 km'), '4.35 mi');
assert.ok(Math.abs(convertElevationM(100) - 328.084) < 0.1);
assert.equal(formatElevationM(100, 0), '328 ft');
assert.equal(formatElevationText('102 m drop'), '335 ft drop');
assert.equal(convertTempC(0), 32);
assert.equal(convertTempC(100), 212);
assert.equal(formatTempC(25, 0), '77°F');
assert.ok(Math.abs(convertPressureBarToPsi(1.72) - 24.946) < 0.02);
assert.equal(formatPressureBar(1.72), '24.9 psi');
assert.equal(formatHotPressurePsi(26.5), '26.5 PSI');
assert.equal(downforceRefLabel(), 'DF @ 155');

// Option 2: bar converts to psi in setup, while mm / N/mm / kNm/rad / Nm / L stay metric
assert.equal(formatSetupMetric('bar', 1.72), '24.9 psi');
assert.equal(formatSetupDelta('bar', 0.1), '+1.5');
assert.equal(formatSetupMetric('mm', 60), '60 mm');
assert.equal(formatSetupDelta('mm', 4), '+4');
assert.equal(formatSetupMetric('N/mm', 125000, 0.001, 0), '125 N/mm');
assert.equal(formatSetupMetric('kNm/rad', 95000, 0.001, 1), '95.0 kNm/rad');
assert.equal(formatSetupMetric('Nm', 6800), '6800 Nm');
assert.equal(formatSetupMetric('L', 60), '60 L');

assert.equal(preferredUnitsToSystem('mph'), 'imperial');
assert.equal(preferredUnitsToSystem('km/h'), 'metric');
assert.equal(systemToPreferredUnits('imperial'), 'mph');
assert.equal(systemToPreferredUnits('metric'), 'km/h');

unsub();
setUnitSystem('metric');
assert.deepEqual(events, ['imperial'], 'Unsubscribed listener must not fire');

console.log('✅ ALL UNIVERSAL UNIT TESTS PASSED');
