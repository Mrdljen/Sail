import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDalmatiaBeaches,
  getDalmatiaBuildings,
  getDalmatiaLighthouses,
  getDalmatiaPiers,
  isInsideDalmatiaRealPack,
  sampleDalmatiaElevationM,
  sampleDalmatiaLandCover,
  sampleDalmatiaTreeFraction,
} from './dalmatiaPack';

test('Copernicus DEM GLO-30 elevations distinguish Dalmatian mountains & islands from open Adriatic sea', () => {
  assert.equal(isInsideDalmatiaRealPack(16.44, 43.505), true);
  assert.equal(isInsideDalmatiaRealPack(-15.0, 28.0), false);
  assert.equal(sampleDalmatiaElevationM(-15.0, 28.0), null);

  // Biokovo coastal range above Makarska rises sharply above sea level
  const biokovoM = sampleDalmatiaElevationM(17.05, 43.33);
  assert.ok(biokovoM !== null && biokovoM > 150, `Expected Biokovo > 150m, got ${biokovoM}`);

  // Hvar island spine sits well above sea level
  const hvarRidgeM = sampleDalmatiaElevationM(16.65, 43.16);
  assert.ok(hvarRidgeM !== null && hvarRidgeM > 40, `Expected Hvar ridge > 40m, got ${hvarRidgeM}`);

  // Open Vis / Adriatic channel water stays at 0 m
  const openSeaM = sampleDalmatiaElevationM(16.0, 43.18);
  assert.ok(openSeaM !== null && openSeaM < 2, `Expected open Adriatic sea ~0m, got ${openSeaM}`);

  // High-resolution Sibenik-to-Zirje archipelago island crests retain true DEM relief
  const zlarinM = sampleDalmatiaElevationM(15.842, 43.688);
  const zirjeM = sampleDalmatiaElevationM(15.675, 43.648);
  const kakanM = sampleDalmatiaElevationM(15.691, 43.706);
  const prvicM = sampleDalmatiaElevationM(15.797, 43.728);
  assert.ok(zlarinM !== null && zlarinM > 120, `Expected Zlarin Klepac > 120m, got ${zlarinM}`);
  assert.ok(zirjeM !== null && zirjeM > 90, `Expected Zirje Kapic > 90m, got ${zirjeM}`);
  assert.ok(kakanM !== null && kakanM > 70, `Expected Kakan ridge > 70m, got ${kakanM}`);
  assert.ok(prvicM !== null && prvicM > 50, `Expected Prvic ridge > 50m, got ${prvicM}`);
});

test('ESA WorldCover 10m land-cover classes and canopy density populate across Dalmatia', () => {
  const validClasses = new Set([10, 20, 30, 40, 50, 60, 80]);
  const splitCover = sampleDalmatiaLandCover(16.44, 43.51);
  const mljetCover = sampleDalmatiaLandCover(17.48, 42.75);
  assert.ok(validClasses.has(splitCover));
  assert.ok(validClasses.has(mljetCover));

  const mljetFrac = sampleDalmatiaTreeFraction(17.48, 42.75);
  assert.ok(mljetFrac >= 0 && mljetFrac <= 1);
  assert.ok(mljetFrac > 0.25, `Expected forested Mljet canopy fraction > 0.25, got ${mljetFrac}`);
});

test('OpenStreetMap Dalmatia pack provides coastal buildings, piers, pebble beaches, and lighthouses', () => {
  const buildings = getDalmatiaBuildings();
  const piers = getDalmatiaPiers();
  const beaches = getDalmatiaBeaches();
  const lighthouses = getDalmatiaLighthouses();

  assert.ok(buildings.length > 500, `Expected >500 OSM buildings, got ${buildings.length}`);
  assert.ok(piers.length > 50, `Expected >50 OSM piers/quays, got ${piers.length}`);
  assert.ok(beaches.length > 20, `Expected >20 OSM pebble beaches, got ${beaches.length}`);
  assert.ok(lighthouses.length > 10, `Expected >10 OSM lighthouses, got ${lighthouses.length}`);

  for (const b of buildings.slice(0, 50)) {
    assert.ok(Number.isFinite(b.lon) && Number.isFinite(b.lat));
    assert.ok(b.widthM >= 4 && b.depthM >= 4 && b.levels >= 1);
  }
  for (const p of piers.slice(0, 30)) {
    assert.ok(Number.isFinite(p.lon1) && Number.isFinite(p.lat1));
    assert.ok(Number.isFinite(p.lon2) && Number.isFinite(p.lat2));
  }
});
