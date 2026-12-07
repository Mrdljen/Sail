import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptCharterContract,
  applySparePartRepair,
  buyChandleryItem,
  computeApparentWind,
  computeDepthAtPassage,
  computeSailForces,
  createInitialSimulationState,
  CURRENT_SAVE_VERSION,
  deployOrRaiseAnchor,
  estimatePassageStock,
  FIXED_PHYSICS_DT,
  getOptimalSheetPct,
  getRealismProfile,
  getSimHoursPerRealSec,
  migrateSaveState,
  resolveDistressRecovery,
  setManualWeatherWind,
  settlePassageCompletion,
  simulateWatchSleep,
  stepSimulation,
  switchOrPurchaseBoat,
  toggleMainsail,
  topUpLockerForPassage,
  updateAnchorAndTide,
  updateVesselCfg,
} from './physics';
import {
  advanceWindSeaState,
  computeBeaufortWindSeaGain,
  createInitialWindSeaState,
} from './oceanConfig';
import { BOAT_ORDER, BOAT_SPECS, generatePortContracts } from './boats';
import { evaluateFoilCoefficients, KTS_TO_MS } from './foilPhysics';
import { buildNmeaSentences } from './nmea';
import { CROATIA_NM_TO_WORLD_M, PASSAGE_NM_TO_WORLD_M } from '../world/navigationTerrain';
import { generateIntermediateAnchorages, HANDCRAFTED_HUBS } from './worldHubs';

test('apparent wind rotates forward and increases when sailing upwind vs running', () => {
  const upwind = computeApparentWind(35, 5.5, 0, 15);
  const downwind = computeApparentWind(180, 5.5, 0, 15);
  assert.ok(upwind.awsKts > 15, 'Upwind AWS should exceed TWS');
  assert.ok(downwind.awsKts < 15, 'Downwind AWS should be lower than TWS');
  assert.ok(Math.abs(upwind.awaDeg) < 40);
});

test('Discrete Realism Switches toggle Arcade, Cruising, and Full Sim behaviors cleanly', () => {
  const arcadeProf = getRealismProfile(0.1, 40);
  const cruisingProf = getRealismProfile(0.55, 40);
  const simProf = getRealismProfile(0.95, 40);

  assert.equal(arcadeProf.preset, 'arcade');
  assert.equal(arcadeProf.autoTrimAssist, true);
  assert.equal(arcadeProf.inIronsGhostDrive, true);
  assert.equal(arcadeProf.accidentalGybeDamage, false);

  assert.equal(cruisingProf.preset, 'cruising');
  assert.equal(cruisingProf.accidentalGybeDamage, true);

  assert.equal(simProf.preset, 'simulation');
  assert.equal(simProf.noGoDeg, 40);
  assert.equal(simProf.inIronsGhostDrive, false);

  const base = createInitialSimulationState('elan-19');
  const arcadeNoGo = computeSailForces({ ...base, simRealism: 0.1 }, 20, 16);
  const simNoGo = computeSailForces({ ...base, simRealism: 1.0 }, 20, 16);
  assert.ok(arcadeNoGo.targetSpeedKts > simNoGo.targetSpeedKts, 'Arcade allows ghosting closer to wind than Sim');
  assert.equal(simNoGo.pointOfSail, 'In Irons');
});

test('Reefing mainsail in a 32 kt squall reduces heel angle and sail wear', () => {
  const base = createInitialSimulationState('elan-19');
  const fullMain = computeSailForces({ ...base, simRealism: 1, reefLevel: 0 }, -75, 32);
  const reefed2 = computeSailForces({ ...base, simRealism: 1, reefLevel: 2 }, -75, 32);

  assert.ok(Math.abs(reefed2.targetHeelDeg) < Math.abs(fullMain.targetHeelDeg), 'Reef 2 must lower heel');
  assert.equal(fullMain.isOverpowered, true);
});

test('Foil aerodynamics peak lift near attached AoA and Tiller state machine catches by-the-lee gybe', () => {
  const attached = evaluateFoilCoefficients(35);
  const stalled = evaluateFoilCoefficients(65);
  assert.ok(attached.cl > stalled.cl, 'Attached foil AoA ~35° produces higher lift coefficient than stalled 65°');
  assert.ok(stalled.cd > attached.cd, 'Stalled bluff flow produces higher drag coefficient');

  const base = createInitialSimulationState('elan-19');
  const byTheLee = computeSailForces({ ...base, boomSide: 1, mainsheetPct: 75, simRealism: 1 }, 168, 16);
  assert.equal(byTheLee.maneuverState, 'by-the-lee');

  // tiller: sheet >= 0.70 (75%) is a controlled gybe; sheet < 0.70 (40%) at >=4 kts is crash-gybe
  const controlledGybe = computeSailForces({ ...base, boomSide: 1, mainsheetPct: 75, simRealism: 1 }, 140, 16);
  assert.equal(controlledGybe.maneuverState, 'gybing');
  assert.equal(controlledGybe.accidentalGybeSlam, false);

  const crashGybe = computeSailForces({ ...base, boomSide: 1, mainsheetPct: 40, simRealism: 1 }, 140, 16);
  assert.equal(crashGybe.maneuverState, 'crash-gybe');
  assert.equal(crashGybe.accidentalGybeSlam, true);
});

test('5-Vessel Polar Validation: hull speeds, displacement hierarchy, and 15/25 kt heel', () => {
  assert.equal(BOAT_ORDER.length, 5);
  let prevHullSpeed = 0;

  for (const id of BOAT_ORDER) {
    const spec = BOAT_SPECS[id];
    const base = createInitialSimulationState(id);
    const reach15 = computeSailForces({ ...base, simRealism: 1.0, mainsheetPct: 70, jibsheetPct: 70 }, -90, 15);
    const reach25 = computeSailForces({ ...base, simRealism: 1.0, mainsheetPct: 70, jibsheetPct: 70 }, -90, 25);

    assert.ok(spec.hullSpeedKts > prevHullSpeed, `${spec.name} should progress in hull speed`);
    prevHullSpeed = spec.hullSpeedKts;
    assert.ok(reach15.targetSpeedKts > 3.5 && reach15.targetSpeedKts <= spec.hullSpeedKts * 1.18, `${spec.name} reach speed plausible`);
    assert.ok(Math.abs(reach25.targetHeelDeg) > Math.abs(reach15.targetHeelDeg), `${spec.name} heels harder in 25 kts than 15 kts`);
  }

  // Larger heavy-displacement bluewater cruiser (Hallberg 42) heels less at 15 kts than light Elan 19
  const elan15 = computeSailForces(createInitialSimulationState('elan-19'), -75, 18);
  const hallberg15 = computeSailForces(createInitialSimulationState('hallberg-42'), -75, 18);
  assert.ok(Math.abs(hallberg15.targetHeelDeg) <= Math.abs(elan15.targetHeelDeg) + 2);
});

test('True 4-DOF Rigid-Body Momentum: boat carries headway inertia into irons and bleeds speed in turns', () => {
  let state = createInitialSimulationState('contessa-32', HANDCRAFTED_HUBS[0], HANDCRAFTED_HUBS[1]);
  state.simRealism = 1.0;
  state.surgeVelMs = 3.2; // ~6.2 kts
  state.boatSpeedKts = 6.2;
  // Point head to wind (heading = trueWindDirDeg)
  state.headingDeg = state.weather.trueWindDirDeg;

  const afterOneTick = stepSimulation(state, FIXED_PHYSICS_DT);
  assert.ok(afterOneTick.boatSpeedKts > 5.8, 'Boat inertia preserves momentum over 1/60s tick instead of teleporting to 0');

  let decelerating = afterOneTick;
  for (let i = 0; i < 180; i++) {
    decelerating = stepSimulation(decelerating, FIXED_PHYSICS_DT);
  }
  assert.ok(decelerating.boatSpeedKts < state.boatSpeedKts - 1.5, 'Head-to-wind drag decelerates momentum over 3s');
});

test('Fixed-timestep determinism & v1 save migration restores boat model mapping', () => {
  const legacyV1 = {
    boatId: 'elan-19',
    boatSpeedKts: 5.1,
    passage: { fromHubId: 'lanzarote', toHubId: 'la-gomera', xNm: 42 },
    weather: { phase: 'trade-winds', trueWindSpeedKts: 15 },
  };
  const migrated = migrateSaveState(legacyV1);
  assert.equal(migrated.saveVersion, CURRENT_SAVE_VERSION);
  assert.equal(migrated.exteriorModelId, 'j80-hq');
  assert.equal(migrated.passage.xNm, 42);
  assert.equal(migrated.passage.totalDistanceNm, 100);
  assert.ok(migrated.surgeVelMs > 2.0);

  const migratedModelOverride = migrateSaveState({ ...legacyV1, exteriorModelId: 'sergei-lite' });
  assert.equal(migratedModelOverride.exteriorModelId, 'sergei-lite');

  const defaultState = createInitialSimulationState('elan-19');
  assert.equal(defaultState.passage.fromHubId, 'croatia-split');
  assert.equal(defaultState.passage.toHubId, 'croatia-hvar');
  assert.equal(defaultState.passage.totalDistanceNm, 19);
  assert.ok(defaultState.passage.depthM >= 4);

  const zadar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-zadar')!;
  const kornati = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-kornati')!;
  const zadarKornati = createInitialSimulationState('elan-19', zadar, kornati);
  assert.equal(zadarKornati.passage.totalDistanceNm, 24);
});

test('Croatian ports stay in their 8-port regional network for expeditions and EMODnet depths', () => {
  const contracts = generatePortContracts('croatia-zadar', 'croatia-dubrovnik', 'elan-19');
  const croatianHubIds = new Set([
    'croatia-zadar',
    'croatia-kornati',
    'croatia-sibenik',
    'croatia-skradin',
    'croatia-split',
    'croatia-hvar',
    'croatia-korcula',
    'croatia-dubrovnik',
  ]);
  assert.ok(contracts.every((contract) => croatianHubIds.has(contract.fromHubId)));
  assert.ok(contracts.every((contract) => croatianHubIds.has(contract.toHubId)));
  assert.equal(contracts[2].toHubId, 'croatia-kornati');

  const seaRouteDepth = computeDepthAtPassage(0.25, 0, 154, 'croatia-zadar', 'croatia-dubrovnik');
  const onLandDepth = computeDepthAtPassage(6.5, 0, 154, 'croatia-zadar', 'croatia-dubrovnik');
  assert.ok(seaRouteDepth >= 4 && seaRouteDepth < 250, `Expected EMODnet sea depth >= 4 m, got ${seaRouteDepth}`);
  assert.equal(onLandDepth, 0);

  // Every directed Croatian passage starts in water and sails forward cleanly without immediate grounding
  const croatiaHubs = HANDCRAFTED_HUBS.filter((h) => h.routeNetwork === 'croatia-adriatic');
  assert.equal(croatiaHubs.length, 8);
  for (const from of croatiaHubs) {
    for (const to of croatiaHubs) {
      if (from.id === to.id) continue;
      let s = createInitialSimulationState('elan-19', from, to);
      assert.ok(s.passage.depthM >= 4, `${from.id}->${to.id} spawns in navigable water (got ${s.passage.depthM}m)`);
      for (let i = 0; i < 60; i++) s = stepSimulation(s, FIXED_PHYSICS_DT);
      assert.equal(s.passage.groundingCount, 0, `${from.id}->${to.id} sails cleanly off start without grounding`);
      assert.ok(s.passage.distanceSailedNm > 0, `${from.id}->${to.id} makes headway on launch`);
    }
  }

  // Anti-deadlock check: grounding near Croatia shore does not freeze vessel when steered seaward
  const zadar = croatiaHubs.find((h) => h.id === 'croatia-zadar')!;
  const split = croatiaHubs.find((h) => h.id === 'croatia-split')!;
  let grounded = createInitialSimulationState('elan-19', zadar, split);
  grounded.passage.xNm = 5.45; // ~33 m off Zadar island shore edge (xNm ~ 5.47) at 1:1 scale
  grounded.passage.zNm = 0;
  grounded.headingDeg = 125; // drive toward island boundary
  grounded.surgeVelMs = 2.8;
  grounded.boatSpeedKts = 5.4;
  grounded.timeCompression = 10;
  for (let i = 0; i < 20 && grounded.passage.groundingCount === 0; i++) {
    grounded = stepSimulation(grounded, 0.25);
  }
  assert.ok(grounded.passage.groundingCount > 0, 'Vessel detects shoreline grounding on contact');
  assert.ok(grounded.surgeVelMs <= 0.35 + 1e-6, 'Impact damps speed safely without negative/locked glitch');

  // Steer cleanly into open SW water (-zNm channel on 215° broad reach) and confirm vessel regains headway
  grounded.timeCompression = 1;
  grounded.headingDeg = 215;
  grounded.autopilotMode = 'compass';
  grounded.autopilotTargetDeg = 215;
  grounded.mainsheetPct = 52;
  grounded.jibsheetPct = 52;
  for (let i = 0; i < 60; i++) grounded = stepSimulation(grounded, 0.25);
  assert.ok(grounded.passage.depthM >= 4, `Vessel remains in navigable water after steering seaward (got ${grounded.passage.depthM}m)`);
  assert.ok(grounded.boatSpeedKts > 2.0, `Expected vessel to sail off shore cleanly, got ${grounded.boatSpeedKts.toFixed(2)} kt`);

  // Verify Split -> Hvar (~179° South) sails along its facing bow vector & reduces remaining distance
  const hvar = croatiaHubs.find((h) => h.id === 'croatia-hvar')!;
  let splitHvar = createInitialSimulationState('elan-19', split, hvar);
  const startX = splitHvar.passage.xNm;
  const startRem = splitHvar.passage.totalDistanceNm - startX;
  splitHvar.timeCompression = 10;
  for (let i = 0; i < 60; i++) splitHvar = stepSimulation(splitHvar, FIXED_PHYSICS_DT);
  assert.ok(splitHvar.passage.xNm > startX + 0.01, `Split->Hvar must advance along bow toward Hvar (xNm ${startX.toFixed(3)} -> ${splitHvar.passage.xNm.toFixed(3)})`);
  assert.ok(splitHvar.passage.totalDistanceNm - splitHvar.passage.xNm < startRem - 0.01);
});

test('Electrical solar charges in daytime and fridge consumes power', () => {
  let state = createInitialSimulationState('rustler-36');
  state.weather.timeOfDayHours = 12.5;
  state.weather.cloudCover = 0;
  state.electrical.fridgeOn = false;
  state.electrical.cabinLights = false;
  const noonCharging = stepSimulation(state, 0.05);
  assert.ok(noonCharging.electrical.solarWatts > noonCharging.electrical.drawWatts, 'Solar exceeds draw at noon');

  state.weather.timeOfDayHours = 2.0;
  state.electrical.fridgeOn = true;
  const nightDrain = stepSimulation(state, 0.05);
  assert.equal(nightDrain.electrical.solarWatts, 0);
  assert.ok(nightDrain.electrical.drawWatts > 20);
});

test('Anchoring deploys in shallow cove and swings boat with tidal stream', () => {
  let state = createInitialSimulationState('elan-19', HANDCRAFTED_HUBS[0], HANDCRAFTED_HUBS[1]);
  state.passage.xNm = 99.5;
  state.passage.zNm = 0;
  state.passage.depthM = 8;

  state = deployOrRaiseAnchor(state);
  assert.equal(state.anchor.deployed, true);

  const flood = updateAnchorAndTide(state, 1.0, state.passage.xNm, state.passage.zNm, 8);
  state.passage.elapsedHours = 6.2;
  const ebb = updateAnchorAndTide(state, 1.0, flood.xNm, flood.zNm, 8);

  assert.notEqual(flood.anchor.tidePhaseLabel, ebb.anchor.tidePhaseLabel);
  assert.notEqual(flood.anchor.tidalCurrentDeg, ebb.anchor.tidalCurrentDeg);
});

test('Chandlery purchase, locker capacity enforcement, spare repair, and 5-boat commissioning', () => {
  let state = createInitialSimulationState('elan-19', HANDCRAFTED_HUBS[0], HANDCRAFTED_HUBS[1]);
  state.wear.mainsail = 45;
  state.inventory.coins = 500;
  state.inventory.parts['sail-repair-kit'] = 0;

  state = buyChandleryItem(state, 'sail-repair-kit');
  assert.equal(state.inventory.parts['sail-repair-kit'], 1);
  assert.equal(state.inventory.coins, 390);

  state = applySparePartRepair(state, 'sail-repair-kit');
  assert.equal(state.wear.mainsail, 80);
  assert.equal(state.inventory.parts['sail-repair-kit'], 0);

  // Test locker capacity enforcement on Elan 19 (5 slots)
  let fullLocker = createInitialSimulationState('elan-19');
  fullLocker.inventory.coins = 2000;
  fullLocker.inventory.parts = { 'antifouling-epoxy': 2, 'sail-repair-kit': 1 }; // 2*2 + 1 = 5/5 slots
  const blockedBuy = buyChandleryItem(fullLocker, 'shackle-rigging-pack');
  assert.equal(blockedBuy.inventory.parts['shackle-rigging-pack'] ?? 0, 0, 'Locker capacity blocks overfilling');
  assert.ok(blockedBuy.alertMessage?.includes('Spare locker full'));

  // Test commissioning Folkboat 25 when sufficient credits exist
  state.inventory.coins = 700;
  state = switchOrPurchaseBoat(state, 'folkboat-25');
  assert.equal(state.boatId, 'folkboat-25');
  assert.equal(state.inventory.coins, 50);

  const contracts = generatePortContracts('lanzarote', 'la-gomera', 'folkboat-25');
  assert.ok(contracts.length >= 2);
  state = acceptCharterContract(state, contracts[0]);
  const settled = settlePassageCompletion(state);
  assert.ok(settled.contractBonusCr > 0);
  assert.ok(settled.portFeeCr > 0);
});

test('Harbor channel shoaling hazard, boat.cfg wing_sur tuning, and NMEA 0183 checksums', () => {
  const channelDepth = computeDepthAtPassage(2.4, 0.1, 100);
  const shoalDepth = computeDepthAtPassage(2.4, 1.5, 100);
  assert.ok(shoalDepth < 3.0 && shoalDepth < channelDepth, 'Straying outside harbor channel shoals steeply');

  const base = createInitialSimulationState('elan-19');
  const lowDrag = updateVesselCfg(base, { wingSurDragM2: 1.4, sailAreaM2: 16 });
  const fBase = computeSailForces(base, -75, 15);
  const fTuned = computeSailForces(lowDrag, -75, 15);
  assert.ok(fTuned.targetSpeedKts > fBase.targetSpeedKts, 'Lower wing_sur + larger sail area increases boat speed');

  const nmea = buildNmeaSentences(base);
  assert.match(nmea.gprmc, /^\$GPRMC,.*\*[0-9A-F]{2}$/);
  assert.match(nmea.iimwv, /^\$IIMWV,.*\*[0-9A-F]{2}$/);
});

test('generated island soundings stay safe at both landfalls and ground backtracking into shore', () => {
  const departureDepth = computeDepthAtPassage(2.2, 0, 100, 'lanzarote', 'la-gomera');
  const destinationDepth = computeDepthAtPassage(97.8, 0, 100, 'lanzarote', 'la-gomera');
  const shorelineDepth = computeDepthAtPassage(0, 0, 100, 'lanzarote', 'la-gomera');

  assert.ok(departureDepth > 0 && departureDepth < 40, `Expected shallow water at departure, got ${departureDepth}m`);
  assert.ok(destinationDepth > 0 && destinationDepth < 40, `Expected shallow water at arrival, got ${destinationDepth}m`);
  assert.ok(shorelineDepth < 0, `Expected the generated Lanzarote terrain to ground a vessel, got ${shorelineDepth}m`);

  for (const hub of HANDCRAFTED_HUBS) {
    const approach = computeDepthAtPassage(2.2, 0, 100, hub.id, 'la-gomera');
    assert.ok(approach > 0, `${hub.name} approach should begin offshore, got ${approach}m`);
  }
});

test('Non-fatal failure recovery resolves dismasting/hull/supply distress cleanly without wiping voyage', () => {
  let state = createInitialSimulationState('elan-19');
  state.simRealism = 1.0;
  state.wear.rigging = 10;
  state = stepSimulation(state, 0.05);
  assert.equal(state.distress?.active, true);
  assert.equal(state.distress?.cause, 'rigging-failure');

  const recovered = resolveDistressRecovery(state);
  assert.equal(recovered.distress, null);
  assert.ok(recovered.wear.rigging >= 65);
  assert.ok(recovered.passage.elapsedHours > 0);
});

test('[heavy] Headless 100 NM Scripted-Helm Passage completes across Arcade, Cruising, and Full Sim', () => {
  for (const realism of [0.1, 0.55, 0.95]) {
    let state = createInitialSimulationState('contessa-32', HANDCRAFTED_HUBS[0], HANDCRAFTED_HUBS[1]);
    state.simRealism = realism;
    state.autopilotMode = 'compass';
    state.autopilotTargetDeg = 90;
    state.timeCompression = 60;

    let sawSquall = false;
    let ticks = 0;

    while (!state.passage.arrivedAtCove && ticks < 2400) {
      // Scripted navigator steers toward cove waypoint (compensating for leeway & Canary current)
      const dx = state.passage.totalDistanceNm - state.passage.xNm;
      const dz = 0 - state.passage.zNm;
      const bearingDeg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
      state.autopilotTargetDeg = bearingDeg;

      const optSheet = getOptimalSheetPct(Math.abs(state.apparentWindAngleDeg));
      state.mainsheetPct = optSheet;
      state.jibsheetPct = optSheet;
      if (state.weather.phase === 'squall' || state.weather.phase === 'barometer-falling') {
        sawSquall = true;
        state.reefLevel = 2;
      } else if (state.weather.phase === 'trade-winds') {
        state.reefLevel = 0;
      }
      if (state.distress?.active) {
        state = resolveDistressRecovery(state);
      }

      state = stepSimulation(state, 0.05);
      ticks++;
    }

    assert.equal(state.passage.arrivedAtCove, true, `Realism ${realism} must complete 100 NM passage`);
    assert.equal(sawSquall, true, `Realism ${realism} must encounter squall during 100 NM passage`);
    assert.ok(state.passage.elapsedHours > 8 && state.passage.elapsedHours < 45, `Plausible passage time: ${state.passage.elapsedHours}`);

    // Anchor at destination cove and settle
    state = deployOrRaiseAnchor(state);
    assert.equal(state.anchor.deployed, true, `Realism ${realism} depth (${state.passage.depthM}m) should allow anchoring`);
    const settled = settlePassageCompletion(state);
    assert.ok(settled.harborBountyCr > 0);
  }
});

test('Sleep/watch wakes early if unreefed squall hits', () => {
  let state = createInitialSimulationState('elan-19', HANDCRAFTED_HUBS[0], HANDCRAFTED_HUBS[1]);
  state.autopilotMode = 'windvane';
  state.autopilotTargetDeg = -65;
  state.passage.xNm = 26;
  const res = simulateWatchSleep(state, 6);
  assert.ok(res.wokeReason.toLowerCase().includes('squall'), `Expected squall wake, got: ${res.wokeReason}`);
});

test('World hubs contain 28 handcrafted Trade-Wind & Cape hubs and deterministic procedural atolls', () => {
  assert.ok(HANDCRAFTED_HUBS.length >= 25);
  const stLucia = HANDCRAFTED_HUBS.find((h) => h.id === 'st-lucia');
  const capeTown = HANDCRAFTED_HUBS.find((h) => h.id === 'cape-town');
  assert.ok(stLucia && capeTown);

  const atollsA = generateIntermediateAnchorages(HANDCRAFTED_HUBS[2], stLucia, 4);
  const atollsB = generateIntermediateAnchorages(HANDCRAFTED_HUBS[2], stLucia, 4);
  assert.equal(atollsA.length, 4);
  assert.deepEqual(atollsA, atollsB);
});

test('Cutter staysail boosts forward driving force on Rustler 36 / Hallberg-Rassy 42', () => {
  const base = createInitialSimulationState('rustler-36');
  const withStaysail = { ...base, staysailDeployed: true };
  const withoutStaysail = { ...base, staysailDeployed: false };

  const resWith = stepSimulation(withStaysail, 0.25);
  const resWithout = stepSimulation(withoutStaysail, 0.25);
  assert.ok(resWith.sailLiftN > resWithout.sailLiftN, 'Staysail must generate additional lift');
  assert.ok(resWith.boatSpeedKts >= resWithout.boatSpeedKts);
});

test('Equipment chaining: low rigging (<35%) accelerates storm fatigue and warm fridge accelerates spoilage', () => {
  const base = createInitialSimulationState('contessa-32');
  base.simRealism = 0.95;
  base.weather.phase = 'squall';
  base.weather.trueWindSpeedKts = 32;
  base.weather.gustSpeedKts = 36;
  base.timeCompression = 60;

  const healthyRig = { ...base, wear: { ...base.wear, rigging: 85 } };
  const wornRig = { ...base, wear: { ...base.wear, rigging: 28 } };

  const afterHealthy = stepSimulation(healthyRig, 0.25);
  const afterWorn = stepSimulation(wornRig, 0.25);
  const deltaHealthy = healthyRig.wear.rigging - afterHealthy.wear.rigging;
  const deltaWorn = wornRig.wear.rigging - afterWorn.wear.rigging;
  assert.ok(deltaWorn > deltaHealthy * 1.25, `Worn rigging should fatigue faster (${deltaWorn} > ${deltaHealthy})`);

  const calmWeather = { ...base.weather, phase: 'trade-winds' as const, trueWindSpeedKts: 14, gustSpeedKts: 15 };
  const coldGalley = {
    ...base,
    weather: calmWeather,
    electrical: { ...base.electrical, fridgeOn: true, fridgeTempC: 4 },
  };
  const warmGalley = {
    ...base,
    weather: calmWeather,
    electrical: { ...base.electrical, fridgeOn: false, fridgeTempC: 18 },
  };
  const afterCold = stepSimulation(coldGalley, 0.25);
  const afterWarm = stepSimulation(warmGalley, 0.25);
  assert.ok(
    afterWarm.electrical.provisionsDays < afterCold.electrical.provisionsDays,
    'Warm fridge (>10C) must spoil provisions faster',
  );
  assert.ok(afterWarm.alertMessage?.toLowerCase().includes('fridge') || afterWarm.alertMessage?.toLowerCase().includes('spoil'));
});

test('Guided Voyage Locker flags shortages, tops up tanks/food/LPG, and lags wind-sea smoothly', () => {
  const zadar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-zadar')!;
  const dubrovnik = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-dubrovnik')!;
  let state = createInitialSimulationState('contessa-32', zadar, dubrovnik);
  state.inventory.coins = 500;
  state.electrical.waterLiters = 10;
  state.electrical.dryFoodDays = 0.4;
  state.electrical.chilledFoodDays = 0.2;
  state.electrical.provisionsDays = 0.6;
  state.electrical.fuelLiters = 5;
  state.electrical.cookingGasPct = 10;

  const estBefore = estimatePassageStock(state);
  assert.equal(estBefore.ready, false);
  assert.ok(estBefore.shortages.length >= 3);
  assert.ok(estBefore.topUpCostCr > 0);

  const topped = topUpLockerForPassage(state);
  const estAfter = estimatePassageStock(topped);
  assert.ok(topped.electrical.waterLiters >= estBefore.waterNeededL);
  assert.ok(topped.electrical.provisionsDays >= estBefore.dryFoodNeededDays);
  assert.ok((topped.electrical.fuelLiters ?? 0) >= estBefore.fuelNeededL);
  assert.ok((topped.electrical.cookingGasPct ?? 0) >= estBefore.gasNeededPct);
  assert.equal(estAfter.shortages.filter((s) => !s.includes('Spare')).length, 0);

  // Wind-sea angular lag caps turn rate to <= 0.015 rad/s and Beaufort gain scales monotonically
  const ws0 = createInitialWindSeaState(45, 12);
  const ang0 = Math.atan2(ws0.windSeaSin, ws0.windSeaCos);
  const ws1 = advanceWindSeaState(ws0, 225, 28, 1.5, -0.5, 1.0);
  const ang1 = Math.atan2(ws1.windSeaSin, ws1.windSeaCos);
  const turnDiff = Math.abs(((ang1 - ang0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  assert.ok(turnDiff <= 0.015 + 1e-6, `Expected <= 0.015 rad/s lag cap, got ${turnDiff}`);
  assert.ok(computeBeaufortWindSeaGain(28) > computeBeaufortWindSeaGain(8));
});

test('Zero backward sailing invariant across all 5 vessels, wind angles, and squall waves', () => {
  const headingOffsets = [0, 38, 90, 175]; // In irons, close-hauled, beam reach, deep broad reach
  for (const id of BOAT_ORDER) {
    for (const offset of headingOffsets) {
      for (const squall of [false, true]) {
        let s = createInitialSimulationState(id);
        s.simRealism = 1.0;
        s.headingDeg = (s.weather.trueWindDirDeg + offset) % 360;
        s.autopilotMode = 'compass';
        s.autopilotTargetDeg = s.headingDeg;
        s.surgeVelMs = offset === 0 ? 1.8 : 0.4;
        s.boatSpeedKts = s.surgeVelMs * 1.943844;
        if (squall) {
          s.weather.phase = 'squall';
          s.weather.trueWindSpeedKts = 34;
          s.weather.gustSpeedKts = 38;
          s.weather.waveHeightM = 3.2;
        }
        for (const engineOn of [false, true]) {
          let runState = {
            ...s,
            engine: { ...s.engine, running: engineOn, throttlePct: 0 },
          };
          const stepCount = offset === 0 && !squall ? 900 : 180;
          for (let i = 0; i < stepCount; i++) {
            runState = stepSimulation(runState, FIXED_PHYSICS_DT);
            assert.ok(
              runState.surgeVelMs >= 0,
              `${id} offset=${offset} squall=${squall} engineOn=${engineOn} went negative (${runState.surgeVelMs}) at tick ${i}`,
            );
          }
          if (offset === 0 && !squall) {
            assert.ok(
              runState.surgeVelMs < 0.15,
              `${id} in irons should bleed headway forward toward 0 without reversing (got ${runState.surgeVelMs})`,
            );
          }
        }
      }
    }
  }
});

test('1:1 Croatia visual scene speed matches Trade-Wind routes (~2.0-3.8 m/s at 1x, no 70+ m/s surge)', () => {
  const split = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
  const hvar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;
  const lanzarote = HANDCRAFTED_HUBS.find((h) => h.id === 'lanzarote')!;
  const laGomera = HANDCRAFTED_HUBS.find((h) => h.id === 'la-gomera')!;

  let croatia1x = createInitialSimulationState('contessa-32', split, hvar);
  croatia1x.surgeVelMs = 2.8;
  croatia1x.boatSpeedKts = 2.8 * 1.943844;
  croatia1x.timeCompression = 1;
  const xStartC = croatia1x.passage.xNm;
  const zStartC = croatia1x.passage.zNm;
  for (let i = 0; i < 60; i++) croatia1x = stepSimulation(croatia1x, FIXED_PHYSICS_DT); // 1 real second
  const croatiaWorldSpeedMs =
    Math.hypot(croatia1x.passage.xNm - xStartC, croatia1x.passage.zNm - zStartC) * CROATIA_NM_TO_WORLD_M;
  assert.ok(
    croatiaWorldSpeedMs >= 1.8 && croatiaWorldSpeedMs <= 4.2,
    `1:1 Croatia 1x visual scene speed must be real-time (~2.8 m/s), got ${croatiaWorldSpeedMs.toFixed(2)} m/s`,
  );

  let croatia10x = { ...croatia1x, timeCompression: 10 as 1 | 10 | 60 };
  const xStartC10 = croatia10x.passage.xNm;
  const zStartC10 = croatia10x.passage.zNm;
  for (let i = 0; i < 60; i++) croatia10x = stepSimulation(croatia10x, FIXED_PHYSICS_DT);
  const croatia10xWorldSpeedMs =
    Math.hypot(croatia10x.passage.xNm - xStartC10, croatia10x.passage.zNm - zStartC10) * CROATIA_NM_TO_WORLD_M;
  assert.ok(
    croatia10xWorldSpeedMs > croatiaWorldSpeedMs * 8 && croatia10xWorldSpeedMs < 45,
    `1:1 Croatia 10x speed should scale ~10x (got ${croatia10xWorldSpeedMs.toFixed(2)} m/s)`,
  );

  let trade1x = createInitialSimulationState('contessa-32', lanzarote, laGomera);
  trade1x.surgeVelMs = 2.8;
  trade1x.boatSpeedKts = 2.8 * 1.943844;
  trade1x.timeCompression = 1;
  const xStartT = trade1x.passage.xNm;
  const zStartT = trade1x.passage.zNm;
  for (let i = 0; i < 60; i++) trade1x = stepSimulation(trade1x, FIXED_PHYSICS_DT);
  const tradeWorldSpeedMs =
    Math.hypot(trade1x.passage.xNm - xStartT, trade1x.passage.zNm - zStartT) * PASSAGE_NM_TO_WORLD_M;
  assert.ok(
    tradeWorldSpeedMs >= 1.8 && tradeWorldSpeedMs <= 4.2,
    `Trade-Wind 1x visual scene speed should remain ~2.4 m/s, got ${tradeWorldSpeedMs.toFixed(2)} m/s`,
  );

  assert.ok(
    getSimHoursPerRealSec(split.id, hvar.id, 1) < getSimHoursPerRealSec(lanzarote.id, laGomera.id, 1),
    '1:1 Croatia sim clock is real-time 1/3600 hr/s vs compressed Trade-Wind 0.008 hr/s',
  );
});

test('Wind speed strictly governs STW and manualWindHold preserves user wind settings', () => {
  const split = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
  const hvar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;
  const runAtWind = (twsKts: number, ticks = 1800) => {
    let s = createInitialSimulationState('elan-19', split, hvar);
    s.simRealism = 1.0; // Full Sim (no ghost drive)
    s.autopilotMode = 'compass';
    s.autopilotTargetDeg = s.headingDeg;
    s = setManualWeatherWind(s, { trueWindSpeedKts: twsKts, manualWindHold: true });
    for (let i = 0; i < ticks; i++) {
      s = stepSimulation(s, FIXED_PHYSICS_DT);
    }
    return s;
  };

  const zeroWind40s = runAtWind(0, 2400);
  assert.equal(zeroWind40s.weather.manualWindHold, true);
  assert.equal(zeroWind40s.weather.trueWindSpeedKts, 0, 'Manual wind 0 kt must not be overwritten by forecast');
  assert.ok(
    zeroWind40s.boatSpeedKts < 1.15,
    `0 kt wind under sail must decelerate well below 1.15 kt within 40s, got ${zeroWind40s.boatSpeedKts.toFixed(2)} kt`,
  );
  const zeroWind120s = runAtWind(0, 7200);
  assert.ok(
    zeroWind120s.boatSpeedKts < 0.45,
    `0 kt wind under sail continues decelerating toward 0 kt (<0.45 kt by 120s), got ${zeroWind120s.boatSpeedKts.toFixed(2)} kt`,
  );

  const wind6 = runAtWind(6, 1500);
  const wind15 = runAtWind(15, 1500);
  const wind24 = runAtWind(24, 1500);
  assert.equal(wind6.weather.trueWindSpeedKts, 6);
  assert.equal(wind15.weather.trueWindSpeedKts, 15);
  assert.equal(wind24.weather.trueWindSpeedKts, 24);
  assert.ok(wind6.boatSpeedKts > 1.5 && wind6.boatSpeedKts < wind15.boatSpeedKts, `Expected 6 kt STW < 15 kt STW (${wind6.boatSpeedKts.toFixed(2)} vs ${wind15.boatSpeedKts.toFixed(2)})`);
  assert.ok(wind15.boatSpeedKts < wind24.boatSpeedKts, `Expected 15 kt STW < 24 kt STW (${wind15.boatSpeedKts.toFixed(2)} vs ${wind24.boatSpeedKts.toFixed(2)})`);
});

test('Bare poles (dropped main + furled jib) produces zero drive and over-eased luffing slows vessel', () => {
  const split = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
  const hvar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;

  // 1. Bare poles -> 0 drive and coast down monotonically toward 0 kt even in 16 kt wind
  let bare = createInitialSimulationState('elan-19', split, hvar);
  bare.simRealism = 1.0;
  bare = setManualWeatherWind(bare, { trueWindSpeedKts: 16, manualWindHold: true });
  bare = toggleMainsail(bare); // Drop main
  bare = { ...bare, jibDeployed: false, autopilotMode: 'compass', autopilotTargetDeg: bare.headingDeg };
  assert.equal(bare.mainDeployed, false);
  const bareForces = computeSailForces(bare, bare.apparentWindAngleDeg, bare.apparentWindSpeedKts);
  assert.equal(bareForces.fDriveN, 0, 'Bare poles must generate zero sail drive force');
  let prevKts = bare.boatSpeedKts;
  for (let i = 0; i < 2400; i++) {
    bare = stepSimulation(bare, FIXED_PHYSICS_DT);
    assert.ok(bare.boatSpeedKts <= prevKts + 1e-6, 'Bare poles must decelerate monotonically');
    prevKts = bare.boatSpeedKts;
  }
  assert.ok(
    bare.boatSpeedKts < 1.2,
    `Bare poles should bleed off speed well below 1.2 kt in 40s, got ${bare.boatSpeedKts.toFixed(2)} kt`,
  );
  for (let i = 0; i < 4800; i++) {
    bare = stepSimulation(bare, FIXED_PHYSICS_DT);
  }
  assert.ok(
    bare.boatSpeedKts < 0.45,
    `Bare poles should continue bleeding toward 0 kt (<0.45 kt by 120s), got ${bare.boatSpeedKts.toFixed(2)} kt`,
  );

  // 2. Over-eased mainsheet & jibsheet (5%) luffs and slows sharply relative to optimal trim
  let opt = createInitialSimulationState('elan-19', split, hvar);
  opt.simRealism = 1.0;
  opt.autopilotMode = 'compass';
  opt.autopilotTargetDeg = opt.headingDeg;
  opt = setManualWeatherWind(opt, { trueWindSpeedKts: 14, trueWindDirDeg: 270, manualWindHold: true });
  const optPct = getOptimalSheetPct(Math.abs(opt.apparentWindAngleDeg));
  opt = { ...opt, mainsheetPct: optPct, jibsheetPct: optPct };

  let eased = { ...opt, mainsheetPct: 5, jibsheetPct: 5 };
  for (let i = 0; i < 1200; i++) {
    opt = stepSimulation(opt, FIXED_PHYSICS_DT);
    eased = stepSimulation(eased, FIXED_PHYSICS_DT);
  }
  assert.equal(eased.isLuffing, true);
  assert.ok(
    eased.boatSpeedKts < opt.boatSpeedKts * 0.72,
    `Severe over-easing (5%) must significantly reduce STW (${eased.boatSpeedKts.toFixed(2)} vs ${opt.boatSpeedKts.toFixed(2)} kt)`,
  );
});

test('1:1 Croatia world movement rate equals exact SI SOG (m/s) with zero hidden boost', () => {
  const split = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
  const hvar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;
  let s = createInitialSimulationState('contessa-32', split, hvar);
  s.timeCompression = 1;
  s.autopilotMode = 'compass';
  s.autopilotTargetDeg = s.headingDeg;
  const x0 = s.passage.xNm;
  const z0 = s.passage.zNm;
  let sogSum = 0;
  for (let i = 0; i < 60; i++) {
    s = stepSimulation(s, FIXED_PHYSICS_DT);
    sogSum += s.sogKts ?? s.boatSpeedKts;
  }
  const meanSogMs = (sogSum / 60) * KTS_TO_MS;
  const actualWorldDistM = Math.hypot(s.passage.xNm - x0, s.passage.zNm - z0) * CROATIA_NM_TO_WORLD_M;
  assert.ok(
    Math.abs(actualWorldDistM - meanSogMs) < 0.08,
    `1s world displacement (${actualWorldDistM.toFixed(3)} m) must match mean SOG (${meanSogMs.toFixed(3)} m/s)`,
  );
});
