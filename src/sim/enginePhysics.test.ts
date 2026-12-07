import test from 'node:test';
import assert from 'node:assert/strict';
import { BOAT_ORDER, BOAT_SPECS } from './boats';
import {
  createInitialEngineState,
  MAX_ENGINE_ASTERN_SPEED_MS,
  stepEngineState,
} from './enginePhysics';
import { KTS_TO_MS, solveFoilAndManeuver } from './foilPhysics';
import {
  computeApparentWind,
  createInitialSimulationState,
  FIXED_PHYSICS_DT,
  getRealismProfile,
  setAuxiliaryThrottle,
  stepSimulation,
  toggleAuxiliaryEngine,
} from './physics';
import { buildPureSailingInput, stepPureSailingDynamics } from './sailingPhysics';
import { evaluateWearFactors, SIM_TIME_TUNING } from './tuning';

test('Small vessels use transom outboards and larger offshore yachts use inboard diesels', () => {
  assert.equal(BOAT_SPECS['elan-19'].engine.type, 'outboard');
  assert.equal(BOAT_SPECS['folkboat-25'].engine.type, 'outboard');
  assert.equal(BOAT_SPECS['contessa-32'].engine.type, 'inboard');
  assert.equal(BOAT_SPECS['rustler-36'].engine.type, 'inboard');
  assert.equal(BOAT_SPECS['hallberg-42'].engine.type, 'inboard');

  for (const id of BOAT_ORDER) {
    const spec = BOAT_SPECS[id].engine;
    assert.ok(spec.maxPowerHp > 0);
    assert.ok(spec.maxThrustN > 0);
    assert.ok(spec.maxRpm > spec.idleRpm);
    assert.ok(spec.alternatorMaxWatts > 0);
  }
});

test('Engine state computes neutral idle, ahead thrust, reverse thrust, alternator output, and fuel stall', () => {
  const spec = BOAT_SPECS['contessa-32'].engine;
  const idleState = { ...createInitialEngineState(), running: true, throttlePct: 0 };
  const idleOut = stepEngineState(spec, idleState, 50, 4.0, 0, 0.25, 0.25 / 3600, false);

  assert.equal(idleOut.engine.running, true);
  assert.equal(idleOut.engine.thrustN, 0);
  assert.ok(idleOut.engine.rpm >= spec.idleRpm * 0.6);
  assert.ok(idleOut.engine.alternatorWatts > 80);
  assert.ok(idleOut.fuelConsumedL > 0);

  const fwdOut = stepEngineState(
    spec,
    { ...idleOut.engine, throttlePct: 100 },
    50,
    4.0,
    0.5,
    0.25,
    0.05,
    false,
  );
  assert.ok(fwdOut.engine.thrustN > spec.maxThrustN * 0.5);
  assert.ok(fwdOut.engine.rpm > idleOut.engine.rpm);

  const revOut = stepEngineState(
    spec,
    { ...idleOut.engine, throttlePct: -60 },
    50,
    4.0,
    0,
    0.25,
    0.05,
    false,
  );
  assert.ok(revOut.engine.thrustN < -300, 'Reverse gear produces negative astern thrust');

  const dryOut = stepEngineState(
    spec,
    { ...idleOut.engine, throttlePct: 100 },
    0.0005,
    4.0,
    0,
    0.25,
    0.5,
    false,
  );
  assert.equal(dryOut.outOfFuelStall, true);
  assert.equal(dryOut.engine.running, false);
  assert.equal(dryOut.engine.thrustN, 0);
});

test('Auxiliary engine powers vessel dead into the wind, supports reverse, and charges battery', () => {
  // Dead into wind with Elan 19 outboard (mainsail sheeted centerline as when motoring head-to-wind)
  let state = createInitialSimulationState('elan-19');
  state.simRealism = 1.0;
  state.headingDeg = state.weather.trueWindDirDeg; // Head to wind (In Irons)
  state.mainsheetPct = 95;
  state.jibDeployed = false;
  state.surgeVelMs = 0;
  state.boatSpeedKts = 0;

  // Toggle engine ON then engage Full Ahead
  state = toggleAuxiliaryEngine(state);
  assert.equal(state.engine.running, true);
  state = setAuxiliaryThrottle(state, 100);

  for (let i = 0; i < 600; i++) {
    state = stepSimulation(state, FIXED_PHYSICS_DT);
  }
  assert.ok(state.boatSpeedKts > 4.5, `Expected outboard to motor dead into wind >4.5 kt, got ${state.boatSpeedKts.toFixed(2)}`);
  assert.ok(state.electrical.fuelLiters < 18 * 0.85, 'Fuel level drops while motoring');

  // Reverse gear drives vessel astern
  state = setAuxiliaryThrottle(state, -80);
  for (let i = 0; i < 420; i++) {
    state = stepSimulation(state, FIXED_PHYSICS_DT);
  }
  assert.ok(state.surgeVelMs < -0.5, `Expected reverse throttle to produce negative surgeVelMs, got ${state.surgeVelMs.toFixed(2)}`);

  // Inboard diesel alternator charges battery at night
  let inboard = createInitialSimulationState('contessa-32');
  inboard.weather.timeOfDayHours = 1.0;
  inboard.electrical.batteryAh = 100;
  inboard = setAuxiliaryThrottle(inboard, 60);
  const startBat = inboard.electrical.batteryAh;
  inboard.timeCompression = 10;
  for (let i = 0; i < 120; i++) {
    inboard = stepSimulation(inboard, 0.05);
  }
  assert.ok(inboard.engine.alternatorWatts > 150);
  assert.ok(inboard.electrical.batteryAh > startBat, 'Inboard alternator must recharge depleted house battery at night');
});

test('Pure sailing physics is strictly identical whether engine is OFF, Neutral 0%, or inside deadband', () => {
  const base = createInitialSimulationState('rustler-36');
  base.surgeVelMs = 2.6;
  base.boatSpeedKts = 2.6 / KTS_TO_MS;
  base.rudderAngleDeg = -8;
  base.autopilotMode = 'manual';

  const offStep = stepSimulation({ ...base, engine: { ...base.engine, running: false, throttlePct: 0 } }, FIXED_PHYSICS_DT);
  const neutralStep = stepSimulation({ ...base, engine: { ...base.engine, running: true, throttlePct: 0 } }, FIXED_PHYSICS_DT);
  const deadbandStep = stepSimulation({ ...base, engine: { ...base.engine, running: true, throttlePct: 3 } }, FIXED_PHYSICS_DT);

  assert.ok(Math.abs(neutralStep.surgeVelMs - offStep.surgeVelMs) < 1e-12);
  assert.ok(Math.abs(deadbandStep.surgeVelMs - offStep.surgeVelMs) < 1e-12);
  assert.ok(Math.abs(neutralStep.swayVelMs - offStep.swayVelMs) < 1e-12);
  assert.ok(Math.abs(neutralStep.headingDeg - offStep.headingDeg) < 1e-12);
  assert.ok(Math.abs(neutralStep.heelDeg - offStep.heelDeg) < 1e-12);

  // Also verify direct stepPureSailingDynamics call produces exact parity with offStep
  const spec = BOAT_SPECS[base.boatId];
  const cfg = base.vesselCfg ?? spec.defaultCfg;
  const profile = getRealismProfile(base.simRealism, spec.noGoAngleDeg);
  const baseWithSteppedWeather = { ...base, weather: offStep.weather };
  const { awaDeg, awsKts } = computeApparentWind(
    base.headingDeg,
    base.surgeVelMs / KTS_TO_MS,
    offStep.weather.trueWindDirDeg,
    offStep.weather.trueWindSpeedKts,
  );
  const forces = solveFoilAndManeuver(
    baseWithSteppedWeather,
    awaDeg,
    awsKts,
    base.passage.elapsedHours * 4.2,
  );
  const wearFactors = evaluateWearFactors(base.wear);
  const pureDirect = stepPureSailingDynamics(
    buildPureSailingInput(
      baseWithSteppedWeather,
      spec,
      cfg,
      profile,
      forces,
      wearFactors.hullDragMult,
      offStep.rudderAngleDeg,
      awaDeg,
      base.passage.elapsedHours * 4.2,
      FIXED_PHYSICS_DT,
      SIM_TIME_TUNING.physAccelTimeScale1x,
      base.wear,
    ),
  );

  assert.ok(Math.abs(offStep.surgeVelMs - pureDirect.nextSurgeVelMs) < 1e-12);
  assert.ok(Math.abs(offStep.swayVelMs - pureDirect.nextSwayVelMs) < 1e-12);
  assert.ok(Math.abs(offStep.headingDeg - pureDirect.headingDeg) < 1e-12);
  assert.ok(Math.abs(offStep.heelDeg - pureDirect.nextHeelDeg) < 1e-12);
});

test('Reverse astern motion is bounded and decays smoothly back to 0 when stopped or placed in neutral', () => {
  let base = createInitialSimulationState('elan-19');
  base.simRealism = 1.0;
  base.headingDeg = base.weather.trueWindDirDeg; // Head to wind (worst-case In Irons negative aero drag)
  base.autopilotMode = 'compass';
  base.autopilotTargetDeg = base.headingDeg;
  base.mainsheetPct = 95;
  base.jibDeployed = false;
  base.surgeVelMs = 0;
  base.boatSpeedKts = 0;

  base = toggleAuxiliaryEngine(base);
  base = setAuxiliaryThrottle(base, -80);
  for (let i = 0; i < 480; i++) {
    base = stepSimulation(base, FIXED_PHYSICS_DT);
  }
  assert.ok(base.surgeVelMs < -0.7, `Reverse throttle should build astern speed, got ${base.surgeVelMs}`);
  assert.ok(
    base.surgeVelMs >= -MAX_ENGINE_ASTERN_SPEED_MS - 1e-6,
    `Astern speed bounded by MAX_ENGINE_ASTERN_SPEED_MS (${MAX_ENGINE_ASTERN_SPEED_MS})`,
  );

  // Branch A: Stop engine while moving astern in irons -> must decay monotonically back toward 0
  let stopped = toggleAuxiliaryEngine(base);
  assert.equal(stopped.engine.running, false);
  let prevU = stopped.surgeVelMs;
  for (let i = 0; i < 1800; i++) {
    stopped = stepSimulation(stopped, FIXED_PHYSICS_DT);
    assert.ok(
      stopped.surgeVelMs >= prevU - 1e-9,
      `Stopped sternway must decay toward 0 monotonically (tick ${i}: ${prevU} -> ${stopped.surgeVelMs})`,
    );
    assert.ok(stopped.surgeVelMs <= 1e-6, 'Coast-down from sternway must not overshoot into irons');
    prevU = stopped.surgeVelMs;
  }
  assert.ok(
    stopped.surgeVelMs > -0.65 && stopped.surgeVelMs <= 0,
    `Stopped vessel loses >75% astern headway over 30s without backing up (got ${stopped.surgeVelMs})`,
  );

  // Branch B: Shift to Neutral (0%) while moving astern -> also decays monotonically back toward 0
  let neutral = setAuxiliaryThrottle(base, 0);
  let prevNeutralU = neutral.surgeVelMs;
  for (let i = 0; i < 1800; i++) {
    neutral = stepSimulation(neutral, FIXED_PHYSICS_DT);
    assert.ok(neutral.surgeVelMs >= prevNeutralU - 1e-9);
    prevNeutralU = neutral.surgeVelMs;
  }
  assert.ok(neutral.surgeVelMs > -0.65 && neutral.surgeVelMs <= 0);
});
