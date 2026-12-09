import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLineCreakCooldownSec, computeVhfChimeFreqs } from './harbourAudio';

test('harbour audio frequencies and creak cooldown scale smoothly with tension', () => {
  const freqs = computeVhfChimeFreqs();
  assert.equal(freqs.length, 2);
  assert.ok(freqs[1] > freqs[0]);

  const coolModerate = computeLineCreakCooldownSec(0.65);
  const coolHigh = computeLineCreakCooldownSec(0.95);
  assert.ok(coolHigh < coolModerate);
  assert.ok(coolHigh > 1.0);
});
