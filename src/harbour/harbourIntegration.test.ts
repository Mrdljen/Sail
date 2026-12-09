import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSimulationState, stepSimulation } from '../sim/physics';
import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import { pickDefaultBerth, passagePosToWorldM } from './berthGeometry';
import { getActiveHarboursForPassage } from './portCatalog';
import { ensureHarbourOnState, worldDeltaToPassageDeltaNm } from './physicsBridge';
import { applyHarbourHudAction, applyNearPortScenario } from './hudBridge';
import {
  buyHarbourOfficeItem,
  castOffFromHarbourOffice,
  restAshoreUntilMorning,
  returnToBoatAndWeighAnchor,
} from './harbourOffice';

const SPLIT = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
const HVAR = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;

test('Full Sim harbour scenario: VHF hail, stern-to 120s crosswind soak, Harbour Office, Rest Ashore, and Cast Off', () => {
  let sim = ensureHarbourOnState(
    createInitialSimulationState('elan-19', SPLIT, HVAR),
    true,
  );
  sim = {
    ...sim,
    realismPreset: 'simulation',
    inventory: { ...sim.inventory, coins: 400 },
    weather: {
      ...sim.weather,
      trueWindDirDeg: 35,
      trueWindSpeedKts: 12,
    },
  };
  sim = applyNearPortScenario(sim, 'dest');
  assert.equal(sim.harbour?.activePortId, 'croatia-hvar');

  // 1. Hail VHF quay
  sim = applyHarbourHudAction(sim, { type: 'hail-vhf' });
  assert.equal(sim.harbour?.vhfCleared, true);
  assert.ok(sim.harbour?.assignedBerthId);
  assert.equal(sim.harbour?.marineroPose, 'waving');

  // 2. Position at berth center and make fast all stern-to lines
  const ports = getActiveHarboursForPassage(
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  const hvarPort = ports.find((p) => p.hubId === 'croatia-hvar')!;
  const berth = pickDefaultBerth(hvarPort);
  const deltaNm = worldDeltaToPassageDeltaNm(
    berth.targetCenterX,
    berth.targetCenterZ,
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  sim = {
    ...sim,
    headingDeg: berth.targetHeadingDeg,
    passage: { ...sim.passage, xNm: deltaNm.dXNm, zNm: deltaNm.dZNm },
  };
  sim = stepSimulation(sim, 0.05);
  sim = applyHarbourHudAction(sim, { type: 'make-fast-all' });
  assert.equal(sim.harbour?.phase, 'moored');
  assert.equal(sim.harbour?.marineroPose, 'securing');

  // 3. Multi-minute (120 s) moored crosswind soak
  for (let i = 0; i < 2400; i++) {
    sim = stepSimulation(sim, 0.05);
  }
  const endWorld = passagePosToWorldM(
    sim.passage.xNm,
    sim.passage.zNm,
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  const driftM = Math.hypot(
    endWorld.worldX - berth.targetCenterX,
    endWorld.worldZ - berth.targetCenterZ,
  );
  assert.ok(driftM < 1.5, `Expected stern-to drift < 1.5 m after 120 s soak, got ${driftM.toFixed(3)} m`);
  assert.ok(
    sim.harbour!.lines.every((l) => l.secured && !l.parted),
    'All stern-to lines should hold under 12 kt harbour crosswind',
  );

  // 4. Open Harbour Office, rest ashore overnight, then cast off
  sim = applyHarbourHudAction(sim, { type: 'open-office', viaDinghy: false });
  assert.equal(sim.harbour?.office.open, true);
  const coinsBefore = sim.inventory.coins;
  sim = restAshoreUntilMorning(sim);
  assert.equal(sim.weather.timeOfDayHours, 7.0);
  assert.equal(sim.inventory.coins, coinsBefore - 18);

  sim = castOffFromHarbourOffice(sim);
  assert.equal(sim.harbour?.office.open, false);
  assert.equal(sim.harbour?.phase, 'cleared');
  assert.ok(sim.harbour!.lines.every((l) => !l.secured));
});

test('Arcade tier auto-captures inside berth alignment box at low closing speed', () => {
  let sim = ensureHarbourOnState(
    createInitialSimulationState('elan-19', SPLIT, HVAR),
    true,
  );
  sim = { ...sim, realismPreset: 'arcade' };
  sim = applyNearPortScenario(sim, 'dest');
  sim = applyHarbourHudAction(sim, { type: 'hail-vhf' });

  const ports = getActiveHarboursForPassage(
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  const hvarPort = ports.find((p) => p.hubId === 'croatia-hvar')!;
  const berth = pickDefaultBerth(hvarPort);
  const deltaNm = worldDeltaToPassageDeltaNm(
    berth.targetCenterX,
    berth.targetCenterZ,
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  sim = {
    ...sim,
    headingDeg: berth.targetHeadingDeg,
    surgeVelMs: 0.15,
    swayVelMs: 0,
    passage: { ...sim.passage, xNm: deltaNm.dXNm, zNm: deltaNm.dZNm },
    engine: { ...sim.engine, throttlePct: 0 },
  };

  sim = stepSimulation(sim, 0.05);
  assert.equal(sim.harbour?.phase, 'moored');
  assert.ok(sim.harbour!.lines.some((l) => l.secured));
});

test('Anchored near Hvar unlocks Dinghy Harbour Office with tender fee and clean weigh-anchor departure', () => {
  let sim = ensureHarbourOnState(
    createInitialSimulationState('elan-19', SPLIT, HVAR),
    true,
  );
  sim = {
    ...sim,
    inventory: { ...sim.inventory, coins: 300 },
    electrical: { ...sim.electrical, fuelLiters: 5 },
  };
  sim = applyNearPortScenario(sim, 'anchor');
  assert.equal(sim.anchor.deployed, true);
  assert.equal(sim.harbour?.dinghy.eligible, true);
  assert.equal(sim.harbour?.phase, 'anchored_near_port');

  sim = applyHarbourHudAction(sim, { type: 'open-office', viaDinghy: true });
  assert.equal(sim.harbour?.office.open, true);
  assert.equal(sim.harbour?.office.viaDinghy, true);

  const coinsBefore = sim.inventory.coins;
  sim = buyHarbourOfficeItem(sim, 'diesel-jerrycan');
  assert.ok(coinsBefore - sim.inventory.coins >= 36);
  assert.ok(sim.electrical.fuelLiters > 5);

  sim = returnToBoatAndWeighAnchor(sim);
  assert.equal(sim.anchor.deployed, false);
  assert.equal(sim.harbour?.office.open, false);
  assert.equal(sim.harbour?.phase, 'approach');
});

test('Mid-channel coordinate outside designated active harbours leaves harbour phase idle', () => {
  let sim = ensureHarbourOnState(
    createInitialSimulationState('elan-19', SPLIT, HVAR),
    true,
  );
  sim = {
    ...sim,
    passage: { ...sim.passage, xNm: sim.passage.totalDistanceNm * 0.5, zNm: 0 },
  };
  sim = stepSimulation(sim, 0.05);
  assert.equal(sim.harbour?.phase, 'idle');
  assert.equal(sim.harbour?.activePortId, null);
  assert.equal(sim.harbour?.assignedBerthId, null);
});

test('Feature flag OFF remains bit-identical to pure sailing & engine simulation', () => {
  let base = createInitialSimulationState('elan-19', SPLIT, HVAR);
  let flaggedOff = ensureHarbourOnState(
    createInitialSimulationState('elan-19', SPLIT, HVAR),
    false,
  );

  for (let i = 0; i < 120; i++) {
    base = stepSimulation(base, 0.05, { rudderInput: 0.1 });
    flaggedOff = stepSimulation(flaggedOff, 0.05, { rudderInput: 0.1 });
  }

  assert.equal(flaggedOff.passage.xNm, base.passage.xNm);
  assert.equal(flaggedOff.passage.zNm, base.passage.zNm);
  assert.equal(flaggedOff.headingDeg, base.headingDeg);
  assert.equal(flaggedOff.surgeVelMs, base.surgeVelMs);
  assert.equal(flaggedOff.swayVelMs, base.swayVelMs);
  assert.equal(flaggedOff.boatSpeedKts, base.boatSpeedKts);
});
