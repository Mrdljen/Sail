import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSimulationState } from '../sim/physics';
import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import {
  castOffLines,
  createInitialHarbourState,
  makeFastLines,
  requestVhfClearance,
  stepHarbourStateMachine,
} from './harbourStateMachine';
import { getActiveHarboursForPassage } from './portCatalog';

test('VHF hail, berth assignment, securing lines, and casting off transition cleanly', () => {
  const split = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
  const hvar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;
  const sim = createInitialSimulationState('contessa-32', split, hvar);
  const ports = getActiveHarboursForPassage(split.id, hvar.id, sim.passage.totalDistanceNm);
  const hvarPort = ports.find((p) => p.id === 'croatia-hvar')!;
  const berth = hvarPort.berths[0];

  let harbour = createInitialHarbourState(true);
  const step1 = stepHarbourStateMachine(
    sim,
    harbour,
    berth.targetCenterX + berth.waterDirX * 120,
    berth.targetCenterZ + berth.waterDirZ * 120,
    berth.targetHeadingDeg,
    0.5,
    0,
    0,
    0.05,
  );
  assert.equal(step1.harbour.phase, 'approach');
  assert.equal(step1.harbour.activePortId, 'croatia-hvar');

  // Position sim near Hvar so resolveActivePortAndBerth finds Hvar
  const nearHvarSim = {
    ...sim,
    passage: { ...sim.passage, xNm: hvarPort.routeXNm, zNm: hvarPort.routeZNm },
  };
  harbour = requestVhfClearance(nearHvarSim, step1.harbour);
  assert.equal(harbour.phase, 'cleared');
  assert.equal(harbour.vhfCleared, true);
  assert.equal(harbour.signalLight, 'green');
  assert.equal(harbour.lines.length, 4);

  harbour = makeFastLines(nearHvarSim, harbour);
  assert.equal(harbour.phase, 'moored');
  assert.ok(harbour.lines.every((l) => l.secured));

  harbour = castOffLines(harbour);
  assert.equal(harbour.phase, 'cleared');
  assert.ok(harbour.lines.every((l) => !l.secured));
});

test('dropping anchor within 600 m of active port unlocks Go Ashore Dinghy eligibility', () => {
  const split = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
  const hvar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;
  const base = createInitialSimulationState('elan-19', split, hvar);
  const ports = getActiveHarboursForPassage(split.id, hvar.id, base.passage.totalDistanceNm);
  const hvarPort = ports.find((p) => p.id === 'croatia-hvar')!;

  const anchoredSim = {
    ...base,
    anchor: { ...base.anchor, deployed: true, dragging: false },
  };

  const out = stepHarbourStateMachine(
    anchoredSim,
    createInitialHarbourState(true),
    hvarPort.dinghyLandingX + 260,
    hvarPort.dinghyLandingZ,
    0,
    0,
    0,
    0,
    0.05,
  );
  assert.equal(out.harbour.phase, 'anchored_near_port');
  assert.equal(out.harbour.dinghy.eligible, true);

  // Dragging anchor revokes dinghy eligibility
  const draggingOut = stepHarbourStateMachine(
    { ...anchoredSim, anchor: { ...anchoredSim.anchor, dragging: true } },
    out.harbour,
    hvarPort.dinghyLandingX + 260,
    hvarPort.dinghyLandingZ,
    0,
    0,
    0,
    0,
    0.05,
  );
  assert.equal(draggingOut.harbour.dinghy.eligible, false);
});
