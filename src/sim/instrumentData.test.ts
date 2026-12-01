import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialSimulationState } from './physics';
import { HANDCRAFTED_HUBS } from './worldHubs';
import {
  formatRelativeWindAngle,
  toMarineInstrumentData,
  UPWIND_TARGET_MARGIN_DEG,
} from './instrumentData';

test('Signal K instrument readings include waypoint bearing, VMG, and a hull-relative upwind target', () => {
  const state = createInitialSimulationState('elan-19', HANDCRAFTED_HUBS[0], HANDCRAFTED_HUBS[1]);
  state.sogKts = 5;
  state.cogDeg = 90;
  const data = toMarineInstrumentData(state, 40);

  assert.equal(data.navigation.headingTrue.units, 'rad');
  assert.equal(data.route.bearingToWaypointDeg, 90);
  assert.equal(data.navigation.velocityMadeGoodToWaypoint.value, 5);
  assert.equal(data.sailing.targetUpwindAngleDeg, 40 + UPWIND_TARGET_MARGIN_DEG);
  assert.equal(data.sailing.boomSide, state.boomSide);

  assert.equal(formatRelativeWindAngle(-65), '065°P');
  assert.equal(formatRelativeWindAngle(65), '065°S');
  assert.equal(formatRelativeWindAngle(0), '000°');
  assert.equal(formatRelativeWindAngle(180), '180°');

  const sailingAway = toMarineInstrumentData({ ...state, cogDeg: 270 }, 40);
  assert.ok(sailingAway.navigation.velocityMadeGoodToWaypoint.value < 0);
});
