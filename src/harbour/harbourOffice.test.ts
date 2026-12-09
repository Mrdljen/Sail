import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSimulationState } from '../sim/physics';
import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import {
  buyHarbourOfficeItem,
  computeTenderDeliveryFee,
  openHarbourOffice,
  restAshoreUntilMorning,
  returnToBoatAndWeighAnchor,
} from './harbourOffice';
import { ensureHarbourOnState } from './physicsBridge';

test('dinghy tender grants full store access with surcharge on fuel/spares and 0 surcharge alongside quay', () => {
  const quayFuel = computeTenderDeliveryFee(24, 'fuel', false);
  const dinghyFuel = computeTenderDeliveryFee(24, 'fuel', true);
  const dinghyFood = computeTenderDeliveryFee(18, 'food', true);

  assert.equal(quayFuel.feeCoins, 0);
  assert.ok(dinghyFuel.feeCoins >= 6);
  assert.equal(dinghyFuel.totalCoins, 24 + dinghyFuel.feeCoins);
  assert.equal(dinghyFood.feeCoins, 0);
});

test('openHarbourOffice via dinghy enables purchases, rest ashore, and clean anchor weigh-off', () => {
  const split = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
  const hvar = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;
  let sim = ensureHarbourOnState(createInitialSimulationState('elan-19', split, hvar), true);
  sim = {
    ...sim,
    inventory: { ...sim.inventory, coins: 300 },
    electrical: { ...sim.electrical, fuelLiters: 4 },
    anchor: { ...sim.anchor, deployed: true, dragging: false },
    harbour: {
      ...sim.harbour!,
      activePortId: 'croatia-hvar',
      activePortName: 'Hvar & Fortica Harbor',
      dinghy: {
        ...sim.harbour!.dinghy,
        eligible: true,
        distanceToLandingM: 320,
      },
    },
  };

  sim = openHarbourOffice(sim, true);
  assert.equal(sim.harbour!.office.open, true);
  assert.equal(sim.harbour!.office.viaDinghy, true);
  assert.equal(sim.harbour!.dinghy.ashore, true);

  const coinsBefore = sim.inventory.coins;
  sim = buyHarbourOfficeItem(sim, 'diesel-jerrycan');
  assert.ok(sim.inventory.coins < coinsBefore);
  assert.ok(sim.electrical.fuelLiters > 4);

  sim = restAshoreUntilMorning(sim);
  assert.equal(sim.weather.timeOfDayHours, 7.0);

  sim = returnToBoatAndWeighAnchor(sim);
  assert.equal(sim.anchor.deployed, false);
  assert.equal(sim.harbour!.office.open, false);
});
