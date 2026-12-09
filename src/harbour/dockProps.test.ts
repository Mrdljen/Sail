import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHarborLampEmissiveIntensity,
  resolveSignalLampColor,
} from './dockProps';

test('harbour signal lights map cleanly to green, amber, and red beacon channels', () => {
  const green = resolveSignalLampColor('green');
  const amber = resolveSignalLampColor('amber');
  const red = resolveSignalLampColor('red');
  assert.notEqual(green.emissiveHex, amber.emissiveHex);
  assert.notEqual(amber.emissiveHex, red.emissiveHex);
  assert.ok(green.intensity > 1.5);
});

test('harbor quay lamps glow bright at dusk/night and dim at noon', () => {
  const noon = computeHarborLampEmissiveIntensity(12.5);
  const dusk = computeHarborLampEmissiveIntensity(18.6);
  const night = computeHarborLampEmissiveIntensity(22.0);
  assert.ok(noon < 0.25);
  assert.ok(dusk > 1.0);
  assert.ok(night > 2.0);
});
