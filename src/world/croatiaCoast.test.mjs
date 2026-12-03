import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CROATIA_COAST_DATA,
  CROATIA_MIN_SAILABLE_DEPTH_M,
  createCroatiaRouteFrame,
  croatiaContainsLand,
  croatiaDepthAtPassage,
  croatiaPassageIsOnLand,
  croatiaPointToScene,
  croatiaRouteBearingDeg,
  croatiaRoutePositionToGeo,
  croatiaSceneClearanceM,
  findClearCroatiaSpawn,
  getCroatiaCoastBounds,
  isCroatiaPassage,
  resolveCroatiaPassageStep,
} from './croatiaCoast.js';

test('bundled Croatia coastline has all county polygons and usable bounds', () => {
  const bounds = getCroatiaCoastBounds();
  assert.equal(CROATIA_COAST_DATA.features.length, 21);
  assert.ok(bounds.minLon > 13 && bounds.minLon < 14);
  assert.ok(bounds.maxLon > 19 && bounds.maxLon < 20);
  assert.ok(bounds.minLat > 42 && bounds.minLat < 43);
  assert.ok(bounds.maxLat > 46 && bounds.maxLat < 47);
  assert.ok(CROATIA_COAST_DATA.features.every((feature) => feature.geometry.type === 'MultiPolygon'));
});

test('the land mask distinguishes the Croatian mainland, an island, and Adriatic water', () => {
  assert.equal(croatiaContainsLand(15.9819, 45.815), true, 'Zagreb is land');
  assert.equal(croatiaContainsLand(16.65, 43.17), true, 'the interior of Hvar is land');
  assert.equal(croatiaContainsLand(14.5, 44.2), false, 'the west Adriatic approach is water');
  assert.equal(croatiaContainsLand(10, 44), false, 'points outside the Croatian region stay water');

  // Sibenik surrounding area out to Zirje
  assert.equal(croatiaContainsLand(15.891, 43.7365), true, 'Sibenik Old Town is land');
  assert.equal(croatiaContainsLand(15.880, 43.7330), false, 'Sibenik Bay is open water');
  assert.equal(croatiaContainsLand(15.862, 43.7248), false, 'Kanal sv. Ante channel is navigable water');
  assert.equal(croatiaContainsLand(15.8548, 43.7211), true, 'St. Nicholas Fortress islet is land');
  assert.equal(croatiaContainsLand(15.8475, 43.7235), true, 'Jadrija cape is land');
  assert.equal(croatiaContainsLand(15.886, 43.725), true, 'Mandalina peninsula is land');
  assert.equal(croatiaContainsLand(15.796, 43.729), true, 'Prvic island is land');
  assert.equal(croatiaContainsLand(15.7975, 43.7235), false, 'Prvic Luka bay is water');
  assert.equal(croatiaContainsLand(15.842, 43.688), true, 'Zlarin island is land');
  assert.equal(croatiaContainsLand(15.765, 43.720), true, 'Tijat island is land');
  assert.equal(croatiaContainsLand(15.756, 43.696), true, 'Zmajan island is land');
  assert.equal(croatiaContainsLand(15.702, 43.694), true, 'Kaprije island is land');
  assert.equal(croatiaContainsLand(15.656, 43.695), true, 'Kakan island is land');
  assert.equal(croatiaContainsLand(15.675, 43.648), true, 'Zirje island is land');
  assert.equal(croatiaContainsLand(15.913, 43.673), true, 'Krapanj island is land');
});

test('route coordinates round-trip to the two geographic endpoints', () => {
  const from = { lon: 15.23, lat: 44.12 };
  const to = { lon: 18.09, lat: 42.65 };
  const frame = createCroatiaRouteFrame(from, to, 100);
  const start = croatiaRoutePositionToGeo(frame, 0, 0);
  const finish = croatiaRoutePositionToGeo(frame, 100, 0);
  assert.ok(Math.abs(start.lon - from.lon) < 1e-8);
  assert.ok(Math.abs(start.lat - from.lat) < 1e-8);
  assert.ok(Math.abs(finish.lon - to.lon) < 1e-8);
  assert.ok(Math.abs(finish.lat - to.lat) < 1e-8);
});

test('Croatian route helpers preserve the regional route network and initial bearing', () => {
  const zadar = { lon: 15.23, lat: 44.12 };
  const split = { lon: 16.45, lat: 43.45 };
  assert.equal(isCroatiaPassage('croatia-zadar', 'croatia-split'), true);
  assert.equal(isCroatiaPassage('croatia-zadar', 'croatia-zadar'), false);
  assert.equal(isCroatiaPassage('lanzarote', 'croatia-split'), false);
  const bearing = croatiaRouteBearingDeg(zadar, split);
  assert.ok(bearing > 90 && bearing < 180, `Expected SE course bearing, got ${bearing}`);
});

test('all 7 Dalmatian anchorage starts are water >=50m clear of shore in all 42 directed routes', () => {
  const ports = [
    { id: 'croatia-zadar', lon: 15.175, lat: 44.132 },
    { id: 'croatia-kornati', lon: 15.275, lat: 43.745 },
    { id: 'croatia-sibenik', lon: 15.72, lat: 43.72 },
    { id: 'croatia-split', lon: 16.45, lat: 43.45 },
    { id: 'croatia-hvar', lon: 16.425, lat: 43.128 },
    { id: 'croatia-korcula', lon: 17.255, lat: 42.925 },
    { id: 'croatia-dubrovnik', lon: 18.06, lat: 42.62 },
  ];
  for (let fromIndex = 0; fromIndex < ports.length; fromIndex += 1) {
    for (let toIndex = 0; toIndex < ports.length; toIndex += 1) {
      if (fromIndex === toIndex) continue;
      const from = ports[fromIndex];
      const to = ports[toIndex];
      const approxNm = Math.max(12, Math.hypot((to.lon - from.lon) * 43, (to.lat - from.lat) * 60));
      const frame = createCroatiaRouteFrame(from, to, approxNm);
      assert.equal(croatiaContainsLand(from.lon, from.lat), false, `${from.id} anchorage coordinate is water`);
      const spawn = findClearCroatiaSpawn(frame, 55, 55);
      assert.equal(croatiaPassageIsOnLand(frame, spawn.xNm, spawn.zNm), false, `${from.id}->${to.id} spawn is water`);
      assert.ok(
        croatiaSceneClearanceM(frame, spawn.xNm, spawn.zNm, 55) >= 50,
        `${from.id}->${to.id} spawn clearance must be >=50m in 3D scene space (got ${spawn.clearanceM.toFixed(1)}m)`,
      );
      for (let ahead = 0.25; ahead <= 2.5; ahead += 0.25) {
        assert.equal(
          croatiaPassageIsOnLand(frame, spawn.xNm + ahead, spawn.zNm),
          false,
          `route ${from.id}->${to.id} clear ahead at +${ahead} NM`,
        );
      }
    }
  }
});

test('the local coast mesh places the boat position at the scene origin', () => {
  const hub = { lon: 16.44, lat: 43.17 };
  const frame = createCroatiaRouteFrame(hub, { lon: 18.09, lat: 42.65 }, 80);
  const scene = croatiaPointToScene(hub, frame, 0, 0, 55);
  assert.ok(Math.abs(scene.x) < 1e-9);
  assert.ok(Math.abs(scene.z) < 1e-9);
});

test('land points in route space are blocked, EMODnet returns channel soundings, and sailability threshold is 2 m', () => {
  const from = { lon: 15.9819, lat: 45.815 };
  const to = { lon: 16.44, lat: 43.17 };
  const frame = createCroatiaRouteFrame(from, to, 100);
  assert.equal(croatiaPassageIsOnLand(frame, 0, 0), true);
  assert.equal(croatiaDepthAtPassage(frame, 0, 0), 0);
  assert.equal(CROATIA_MIN_SAILABLE_DEPTH_M, 2);
  const collision = resolveCroatiaPassageStep(
    frame,
    { xNm: 12, zNm: 1 },
    { xNm: 0, zNm: 0 },
  );
  assert.deepEqual(collision, { xNm: 12, zNm: 1, depthM: 0, hitLand: true });
  const openWaterFrame = createCroatiaRouteFrame(
    { lon: 14.4, lat: 44.2 },
    { lon: 14.6, lat: 44.2 },
    10,
  );
  assert.equal(croatiaDepthAtPassage(openWaterFrame, 1, 0), 20);
  const clearWater = resolveCroatiaPassageStep(
    openWaterFrame,
    { xNm: 1, zNm: 0 },
    { xNm: 2, zNm: 0 },
  );
  assert.deepEqual(clearWater, { xNm: 2, zNm: 0, depthM: 20, hitLand: false });

  const zadarToSplit = createCroatiaRouteFrame(
    { lon: 15.2, lat: 44.11 },
    { lon: 16.45, lat: 43.45 },
    67,
  );
  const emodnetDepth = croatiaDepthAtPassage(zadarToSplit, 1, 0);
  assert.ok(emodnetDepth >= CROATIA_MIN_SAILABLE_DEPTH_M + 2 && emodnetDepth < 200, `Expected EMODnet depth, got ${emodnetDepth}`);

  const crossing = resolveCroatiaPassageStep(
    zadarToSplit,
    { xNm: 0.5, zNm: 0 },
    { xNm: 67, zNm: 0 },
  );
  assert.equal(crossing.hitLand, true, 'intermediate land blocks a long movement step');
  assert.equal(crossing.xNm, 0.5, 'collision holds the last safe point');
});
