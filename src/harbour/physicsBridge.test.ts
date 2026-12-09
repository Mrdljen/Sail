import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSimulationState, stepSimulation } from '../sim/physics';
import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import { resolveCroatiaPassageStep, createCroatiaRouteFrame } from '../world/croatiaCoast.js';
import { getActiveBerthExemptZones } from './berthGeometry';
import { ensureHarbourOnState } from './physicsBridge';
import { getActiveHarboursForPassage } from './portCatalog';

test('stepSimulation stays bit-identical when harbour mode is absent or disabled', () => {
  const split = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
  const hvar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;
  const baseA = createInitialSimulationState('elan-19', split, hvar);
  const baseB = ensureHarbourOnState(createInitialSimulationState('elan-19', split, hvar), false);

  let a = baseA;
  let b = baseB;
  for (let i = 0; i < 40; i += 1) {
    a = stepSimulation(a, 0.05, { rudderInput: 0.15 });
    b = stepSimulation(b, 0.05, { rudderInput: 0.15 });
  }

  assert.equal(a.passage.xNm, b.passage.xNm);
  assert.equal(a.passage.zNm, b.passage.zNm);
  assert.equal(a.headingDeg, b.headingDeg);
  assert.equal(a.surgeVelMs, b.surgeVelMs);
  assert.equal(a.boatSpeedKts, b.boatSpeedKts);
});

test('Seam S3 berthExemptZones prevent Croatia shore ejection inside active Hvar berth basin', () => {
  const split = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
  const hvar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;
  const sim = createInitialSimulationState('contessa-32', split, hvar);
  const frame = createCroatiaRouteFrame(split, hvar, sim.passage.totalDistanceNm);
  const ports = getActiveHarboursForPassage(split.id, hvar.id, sim.passage.totalDistanceNm);
  const hvarPort = ports.find((p) => p.id === 'croatia-hvar')!;
  const zones = getActiveBerthExemptZones(split.id, hvar.id, sim.passage.totalDistanceNm);

  const res = resolveCroatiaPassageStep(
    frame,
    { xNm: hvarPort.routeXNm, zNm: hvarPort.routeZNm },
    { xNm: hvarPort.routeXNm + 0.002, zNm: hvarPort.routeZNm - 0.002 },
    { berthExemptZones: zones },
  );
  assert.equal(res.hitLand, false);
  assert.ok(res.depthM >= 3.5);
});
