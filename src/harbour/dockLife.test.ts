import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMarineroPose } from './dockLife';

test('marinero raises right arm cleanly when waving and drops to bollard stance when securing', () => {
  const waveA = computeMarineroPose('waving', 0.2);
  const waveB = computeMarineroPose('waving', 0.5);
  assert.ok(waveA.rightArmRotZ < -2.0);
  assert.notEqual(waveA.rightArmRotZ, waveB.rightArmRotZ);

  const securing = computeMarineroPose('securing', 0.2);
  assert.ok(securing.rightArmRotZ > -0.6);
  assert.ok(securing.rightArmRotX < -0.5);
});
