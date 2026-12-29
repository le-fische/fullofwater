import {
  DynamicWeatherController,
  computeSolarPosition,
  evaluateElevationClimate,
} from '../src/common/weather-system';
import { TrackDryingLine } from '../src/host/physics/drying-line';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
}

function main(): void {
  console.log('=== DYNAMIC 24H WEATHER & ELEVATION SUITE ===');

  // 1. Astronomical solar ephemeris — N Hemisphere vs S Hemisphere noon arc
  const ringNoon = computeSolarPosition(12.8, 50.33, 172); // Nürburgring summer noon
  const bathurstNoon = computeSolarPosition(12.8, -33.45, 172); // Bathurst winter noon
  const ringNight = computeSolarPosition(1.0, 50.33, 172);
  assert(ringNoon.sunElevationSin > 0.75, `Expected high Nürburgring noon sun, got ${ringNoon.sunElevationSin.toFixed(3)}`);
  assert(ringNoon.sunDir.z > 0, `Expected N-hemisphere noon sun in South (+Z), got z=${ringNoon.sunDir.z.toFixed(3)}`);
  assert(bathurstNoon.sunDir.z < 0, `Expected S-hemisphere noon sun in North (-Z), got z=${bathurstNoon.sunDir.z.toFixed(3)}`);
  assert(ringNight.sunElevationSin < -0.1, `Expected night sun below horizon, got ${ringNight.sunElevationSin.toFixed(3)}`);
  console.log(`  ✅ Solar ephemeris verified (Ring noon=${ringNoon.sunAltitudeDeg.toFixed(1)}°, Bathurst noon=${bathurstNoon.sunAltitudeDeg.toFixed(1)}°, S/N hemisphere flip OK)`);

  // 2. Elevation microclimate: lapse rate, valley fog pooling, ridge mist & freezing-level snow
  const valley = evaluateElevationClimate(
    330,
    330,
    627,
    { ambientTempSeaLevelC: 2.0, cloudCoverage: 0.90, fogDensity: 0.0012, rainIntensity: 0.8, snowIntensity: 0.0, wetness: 0.5 },
    0.2
  );
  const ridge = evaluateElevationClimate(
    627,
    330,
    627,
    { ambientTempSeaLevelC: 2.0, cloudCoverage: 0.90, fogDensity: 0.0012, rainIntensity: 0.8, snowIntensity: 0.0, wetness: 0.5 },
    0.2
  );
  assert(ridge.ambientTempC < valley.ambientTempC - 1.5, `Expected cooler ridge temp (${ridge.ambientTempC.toFixed(2)}°C vs ${valley.ambientTempC.toFixed(2)}°C)`);
  assert(valley.effectiveFogDensity > ridge.effectiveFogDensity * 1.4, `Expected valley fog pooling (${valley.effectiveFogDensity.toFixed(5)} vs ${ridge.effectiveFogDensity.toFixed(5)})`);
  assert(ridge.ridgeMistStrength > 0.35, `Expected highland ridge mist > 0.35, got ${ridge.ridgeMistStrength.toFixed(2)}`);
  assert(ridge.effectiveSnowIntensity > valley.effectiveSnowIntensity, `Expected higher elevation freezing-level snow conversion (${ridge.effectiveSnowIntensity.toFixed(2)} vs ${valley.effectiveSnowIntensity.toFixed(2)})`);
  console.log(`  ✅ Elevation climate verified (valley=${valley.ambientTempC.toFixed(1)}°C fog=${valley.effectiveFogDensity.toFixed(4)}, ridge=${ridge.ambientTempC.toFixed(1)}°C snow=${ridge.effectiveSnowIntensity.toFixed(2)})`);

  // 3. Smooth transitions & multi-phase 'dynamic' endurance forecast
  const ctrl = new DynamicWeatherController();
  ctrl.setCircuitGeo(50.33, 330, 627);
  ctrl.setWeather('clear', true);
  const s0 = ctrl.step(0, 450, 0);
  assert(s0.rainIntensity === 0 && s0.snowIntensity === 0, 'Expected clear start');

  ctrl.setWeather('heavy_rain', false);
  const sMid = ctrl.step(1.2, 450, 0.1);
  assert(sMid.rainIntensity > 0.15 && sMid.rainIntensity < 0.85, `Expected smooth rain transition, got ${sMid.rainIntensity.toFixed(3)}`);

  ctrl.setWeather('dynamic', true);
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const snap = ctrl.step(8, 450, 0.2);
    seen.add(snap.activeCondition);
  }
  assert(seen.size >= 4, `Expected dynamic forecast to cycle >=4 weather phases, saw ${[...seen].join(', ')}`);
  console.log(`  ✅ Dynamic weather transitions & forecast verified (phases: ${[...seen].join(' -> ')})`);

  // 4. TrackDryingLine evaporation, racing line vs off-line drying contrast, snow grip & melt
  const dl = new TrackDryingLine(5000, 128, 9);
  dl.fillUniformWetness(0.8);
  for (let d = 0; d < 5000; d += 35) {
    dl.clearWaterAlongGroove(d, 0, 180, 0.22);
  }
  const summary = dl.getGrooveVsOfflineSummary();
  assert(summary.grooveWetness < summary.offlineWetness - 0.01, `Expected drier groove (${summary.grooveWetness.toFixed(3)} vs ${summary.offlineWetness.toFixed(3)})`);

  dl.fillUniformWetness(0.0);
  dl.fillUniformSnow(0.0);
  dl.stepWeather(10, 0.0, 0.9, -2.0, -1.0, 5.0, 0.0);
  assert(dl.getBaseSnowCover() > 0.1, `Expected snow accumulation, got ${dl.getBaseSnowCover().toFixed(3)}`);
  const slickSnow = dl.evaluateWetGrip(1.0, 500, 0, 100, 'slick_medium');
  const wetSnow = dl.evaluateWetGrip(1.0, 500, 0, 100, 'wet');
  assert(wetSnow.effectiveFrictionMultiplier > slickSnow.effectiveFrictionMultiplier, 'Expected treaded wet tire to grip better than slick in snow');
  const snowBeforeMelt = dl.getBaseSnowCover();
  dl.stepWeather(10, 0.0, 0.0, 16.0, 22.0, 6.0, 0.6);
  assert(dl.getBaseSnowCover() < snowBeforeMelt, 'Expected warm track to melt snow cover');
  assert(dl.getBaseWetness() > 0.0, 'Expected melting snow to add surface wetness');

  // Heavy rain Wet vs Slick grip ratio assertion (zero aquaplaning on Full Wet, >=1.8x slick grip!)
  dl.fillUniformSnow(0.0);
  dl.fillUniformWetness(0.85);
  const slickRain130 = dl.evaluateWetGrip(1.0, 500, 0, 130, 'slick_medium');
  const wetRain130 = dl.evaluateWetGrip(1.0, 500, 0, 130, 'wet');
  const slickRain200 = dl.evaluateWetGrip(1.0, 500, 0, 200, 'slick_medium');
  const wetRain200 = dl.evaluateWetGrip(1.0, 500, 0, 200, 'wet');
  assert(!wetRain200.isHydroplaning && wetRain200.hydroplaningFactor === 0, 'Full Wet must not hydroplane in heavy rain');
  assert(slickRain200.isHydroplaning, 'Slick must hydroplane at 200 km/h in heavy rain');
  assert(
    wetRain130.effectiveFrictionMultiplier >= slickRain130.effectiveFrictionMultiplier * 1.8,
    `Expected Full Wet >=1.8x slick grip at 130 km/h (${wetRain130.effectiveFrictionMultiplier.toFixed(3)} vs ${slickRain130.effectiveFrictionMultiplier.toFixed(3)})`
  );
  assert(
    wetRain200.effectiveFrictionMultiplier >= slickRain200.effectiveFrictionMultiplier * 2.5,
    `Expected Full Wet >=2.5x slick grip at 200 km/h (${wetRain200.effectiveFrictionMultiplier.toFixed(3)} vs ${slickRain200.effectiveFrictionMultiplier.toFixed(3)})`
  );
  console.log(`  ✅ Heavy-rain grip verified (130km/h: wet=${wetRain130.effectiveFrictionMultiplier.toFixed(2)} vs slick=${slickRain130.effectiveFrictionMultiplier.toFixed(2)}, 200km/h: wet=${wetRain200.effectiveFrictionMultiplier.toFixed(2)} vs slick=${slickRain200.effectiveFrictionMultiplier.toFixed(2)})`);
  console.log(`  ✅ Drying line, snow grip & melt verified (groove=${summary.grooveWetness.toFixed(3)}, offline=${summary.offlineWetness.toFixed(3)}, snowMelt->wet=${dl.getBaseWetness().toFixed(3)})`);
  console.log('✅ DYNAMIC 24H WEATHER & ELEVATION SUITE PASSED');
}

main();
