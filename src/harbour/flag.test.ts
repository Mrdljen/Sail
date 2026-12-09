import test from 'node:test';
import assert from 'node:assert/strict';
import { HARBOUR_DEFAULT_ENABLED, isHarbourEnabled } from './flag';
import { HARBOUR_TUNING } from './tuning';

test('isHarbourEnabled respects explicit query params and falls back cleanly', () => {
  assert.equal(isHarbourEnabled('?harbour=1'), true);
  assert.equal(isHarbourEnabled('harbourLab=true&route=split-hvar'), true);
  assert.equal(isHarbourEnabled('?harbour=0'), false);
  assert.equal(isHarbourEnabled('?harbourLab=false'), false);
  assert.equal(isHarbourEnabled(''), HARBOUR_DEFAULT_ENABLED);
});

test('HARBOUR_TUNING invariants stay physically sane', () => {
  assert.ok(HARBOUR_TUNING.harbourZoneRadiusM > HARBOUR_TUNING.dinghyMaxDistM);
  assert.ok(HARBOUR_TUNING.dinghyMaxDistM >= 500);
  assert.ok(HARBOUR_TUNING.lineAmberRatio < HARBOUR_TUNING.lineRedRatio);
  assert.ok(HARBOUR_TUNING.lineRedRatio < 1);
  assert.ok(HARBOUR_TUNING.arcadeAutoCaptureSpeedKts < HARBOUR_TUNING.maxDockingSpeedKts);
});
