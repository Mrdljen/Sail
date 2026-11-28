import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSpectralWaves,
  deriveUltraOceanWeatherParams,
  evaluateOceanTierFromFrameTimes,
  resolveOceanTier,
  sampleGerstnerMotion,
} from './oceanConfig';

describe('oceanConfig: spectral dispersion, smooth wave motion & Ultra Water tier logic', () => {
  it('uses deep-water dispersion omega = sqrt(g * k) so long ocean swells have ~7-10s periods', () => {
    const { waves } = buildSpectralWaves();
    assert.equal(waves.length, 24);
    // Find longest wavelength wave (smallest k)
    const longest = waves.reduce((a, b) => (a.k < b.k ? a : b));
    const periodSec = (2 * Math.PI) / longest.omega;
    assert.ok(
      periodSec >= 6.5 && periodSec <= 10.5,
      `Expected long swell period ~7.7-9.2s, got ${periodSec.toFixed(2)}s`,
    );

    // Consecutive 100ms samples of sampleGerstnerMotion must vary smoothly without wild jumping
    const m0 = sampleGerstnerMotion(10.0, 12.0, 4.0, 1.4, 45, 3.0);
    const m1 = sampleGerstnerMotion(10.1, 12.3, 4.1, 1.4, 45, 3.0);
    assert.ok(Math.abs(m1.heaveM - m0.heaveM) < 0.25);
    assert.ok(Math.abs(m1.pitchRad - m0.pitchRad) < 0.08);
    assert.ok(Math.abs(m1.rollRad - m0.rollRad) < 0.08);
  });

  it('auto-selects ultra vs standard ocean tier from startup frame-time samples', () => {
    // 60 fps GPU with two initial shader-compile hiccups still selects ultra
    const fastSamples = [16.5, 16.8, 16.4, 48.0, 16.7, 16.6, 52.0, 16.5, 16.9, 16.4, 16.7, 16.6];
    const fastRes = evaluateOceanTierFromFrameTimes(fastSamples, true);
    assert.equal(fastRes.activeTier, 'ultra');
    assert.ok(fastRes.avgFrameMs < 18);

    // Slow GPU / software GL selects standard
    const slowSamples = [38, 42, 41, 45, 39, 44, 40, 43];
    const slowRes = evaluateOceanTierFromFrameTimes(slowSamples, true);
    assert.equal(slowRes.activeTier, 'standard');

    // Unsupported WebGL2 always falls back to standard
    const unsupportedRes = evaluateOceanTierFromFrameTimes([16, 16, 16], false);
    assert.equal(unsupportedRes.activeTier, 'standard');
  });

  it('respects manual tier override while honoring WebGL2 support', () => {
    assert.equal(resolveOceanTier('auto', 'ultra', true), 'ultra');
    assert.equal(resolveOceanTier('auto', 'standard', true), 'standard');
    assert.equal(resolveOceanTier('standard', 'ultra', true), 'standard');
    assert.equal(resolveOceanTier('ultra', 'standard', true), 'ultra');
    assert.equal(resolveOceanTier('ultra', 'standard', false), 'standard');
  });

  it('maps weather state into Ultra Water wind, swell height, direction, and coastal shoal parameters', () => {
    const calm = deriveUltraOceanWeatherParams(
      { trueWindSpeedKts: 12, trueWindDirDeg: 65, waveHeightM: 0.9, cloudCover: 0.15 },
      45,
    );
    const squall = deriveUltraOceanWeatherParams(
      { trueWindSpeedKts: 34, trueWindDirDeg: 200, waveHeightM: 3.1, cloudCover: 0.95 },
      8,
    );

    assert.ok(Math.abs(calm.windSpeed - 12 * 0.514444) < 1e-4);
    assert.equal(calm.windDirection, (65 + 90) % 360);
    assert.ok(squall.windSpeed > calm.windSpeed * 2);
    assert.ok(squall.waveScale > calm.waveScale);
    assert.ok(squall.swellScale > calm.swellScale);
    assert.ok(squall.choppiness > calm.choppiness);
    assert.ok(squall.shoalMix > 0.7 && calm.shoalMix === 0);
    assert.equal(squall.squallMix, 0.95);
    assert.ok(calm.windDirection >= 0 && calm.windDirection < 360);
    assert.ok(squall.windDirection >= 0 && squall.windDirection < 360);
  });
});
