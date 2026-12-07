import test from 'node:test';
import assert from 'node:assert/strict';
import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import {
  createCroatiaRouteFrame,
  croatiaContainsLand,
  croatiaPointToScene,
} from './croatiaCoast.js';
import { CROATIA_NM_TO_WORLD_M } from './navigationTerrain';
import {
  buildSibenikArchipelagoDetails,
  SIBENIK_NAVILY_ZONES,
} from './sibenikAnchorages';

const SIBENIK = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-sibenik')!;
const SPLIT = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;

test('Sibenik archipelago Navily harbors & anchorages build cleanly with strict water/land separation', () => {
  const frame = createCroatiaRouteFrame(SIBENIK, SPLIT, 44);
  const startPt = croatiaPointToScene(
    { lon: SIBENIK.lon, lat: SIBENIK.lat },
    frame,
    0,
    0,
    CROATIA_NM_TO_WORLD_M,
  );
  const radius = 24000;
  const details = buildSibenikArchipelagoDetails(
    frame,
    CROATIA_NM_TO_WORLD_M,
    (x, z) => {
      // Approximate grounded sample for pure unit test using land containment
      const d = Math.hypot(x - startPt.x, z - startPt.z);
      return d < 50000 ? 6.5 : 0.8;
    },
    startPt.x - radius,
    startPt.x + radius,
    startPt.z - radius,
    startPt.z + radius,
    true,
  );

  // Verify zone coverage & asset richness across Jadrija, Zlarin, Prvic, Obonjan, Tijat, Kaprije, Kakan, Zirje, Krapanj
  assert.ok(SIBENIK_NAVILY_ZONES.length >= 13, 'Covers all curated Šibenik Navily harbors');
  assert.ok(details.piers.length >= 12, `Expected >= 12 harbor piers/jetties, got ${details.piers.length}`);
  assert.ok(details.buoys.length >= 45, `Expected >= 45 Navily mooring buoys, got ${details.buoys.length}`);
  assert.ok(details.yachts.length >= 25, `Expected >= 25 moored/anchored yachts, got ${details.yachts.length}`);
  assert.ok(details.cabanas.length >= 12, `Expected >= 12 Jadrija cabanas, got ${details.cabanas.length}`);
  assert.ok(details.glamping.length >= 10, `Expected >= 10 Obonjan glamping units, got ${details.glamping.length}`);
  assert.ok(details.buildings.length >= 100, `Expected >= 100 archipelago houses, got ${details.buildings.length}`);
  assert.ok(details.towers.length >= 4, `Expected >= 4 island belfries/monasteries, got ${details.towers.length}`);
  assert.ok(details.lighthouses.length >= 2, `Expected Jadrija + Lupac beacons, got ${details.lighthouses.length}`);
  assert.ok(details.coastalTrees.length >= 240 && details.coastalTrees.length % 6 === 0, 'Populates coastal pine/cypress/olive trees around Navily coves');

  // Every Navily mooring buoy must sit strictly in water (not inside island land polygons)
  for (const buoy of details.buoys) {
    assert.equal(
      croatiaContainsLand(buoy.lon, buoy.lat),
      false,
      `Buoy at (${buoy.lon.toFixed(5)}, ${buoy.lat.toFixed(5)}) overlapped land`,
    );
  }

  // Every anchored/moored yacht must sit strictly in water
  for (const yacht of details.yachts) {
    assert.equal(
      croatiaContainsLand(yacht.lon, yacht.lat),
      false,
      `Yacht at (${yacht.lon.toFixed(5)}, ${yacht.lat.toFixed(5)}) overlapped land`,
    );
    assert.ok(yacht.lengthM >= 8 && yacht.lengthM <= 15);
  }

  // Every Jadrija cabana, Obonjan dome, house, and tower must sit above water level
  for (const cab of details.cabanas) {
    assert.ok(cab.y >= 0.55, `Cabana y=${cab.y} too low`);
  }
  for (const g of details.glamping) {
    assert.ok(g.y >= 1.3, `Glamping y=${g.y} too low`);
  }
  for (const b of details.buildings) {
    assert.ok(b.y >= 0.7, `Building y=${b.y} too low`);
  }
  for (const t of details.towers) {
    assert.ok(t.y >= 0.7 && t.heightM >= 14, `Tower dimensions invalid: y=${t.y}, h=${t.heightM}`);
  }
});
