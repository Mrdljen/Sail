import test from 'node:test';
import assert from 'node:assert/strict';
import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import { createInitialSimulationState } from '../sim/physics';
import {
  createCroatiaRouteFrame,
  croatiaContainsLand,
  croatiaPointToScene,
  croatiaRoutePositionToGeo,
} from './croatiaCoast.js';
import { buildCroatiaTerrainData } from './croatiaTerrain';
import {
  archetypeForHub,
  generatePort,
  portRegionForHub,
} from './generators';
import {
  CROATIA_NM_TO_WORLD_M,
  islandApproachOffsetM,
  PASSAGE_NM_TO_WORLD_M,
  sampleIslandDepthM,
  SHORELINE_CLEARANCE_M,
} from './navigationTerrain';

const ZADAR = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-zadar')!;
const SPLIT = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
const DUBROVNIK = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-dubrovnik')!;

const KORNATI = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-kornati')!;

test('[heavy] buildCroatiaTerrainData produces deterministic 3D Dalmatian terrain & 8 harbors with zero offshore bleed', () => {
  const a = buildCroatiaTerrainData(ZADAR, SPLIT, 68, CROATIA_NM_TO_WORLD_M, false);
  const b = buildCroatiaTerrainData(ZADAR, SPLIT, 68, CROATIA_NM_TO_WORLD_M, false);

  assert.equal(a.triangleCount, b.triangleCount);
  assert.equal(a.peakHeightM, b.peakHeightM);
  assert.ok(a.triangleCount > 500 && a.triangleCount <= 84000, `Unexpected triangle count ${a.triangleCount}`);
  assert.ok(a.peakHeightM > 400 && a.peakHeightM < 1850, `Peak height ${a.peakHeightM.toFixed(1)}m out of range`);
  assert.equal(a.positions.length, a.colors.length);
  assert.ok(a.shorePolygons.length >= 21, 'Includes OSM Dalmatian + Croatian polygons');
  assert.ok(a.trees.length > 0 && a.trees.length % 6 === 0 && a.rocks.length === 0, 'Scatters 4-species Adriatic trees without arbitrary scattered rocks');

  for (let i = 5; i < a.trees.length; i += 6) {
    assert.ok(a.trees[i] >= 0 && a.trees[i] <= 3, `Unexpected tree species index ${a.trees[i]}`);
  }

  // Verify zero offshore terrain bleed: every vertex rising above y = 0 must lie strictly on Croatia land
  const frame = createCroatiaRouteFrame(ZADAR, SPLIT, 68);
  for (let i = 0; i < a.positions.length; i += 3) {
    const x = a.positions[i];
    const y = a.positions[i + 1];
    const z = a.positions[i + 2];
    if (y > 0.01) {
      const xNm = x / CROATIA_NM_TO_WORLD_M;
      const zNm = -z / CROATIA_NM_TO_WORLD_M;
      const geo = croatiaRoutePositionToGeo(frame, xNm, zNm);
      assert.ok(
        croatiaContainsLand(geo.lon, geo.lat),
        `Croatia terrain vertex (${x.toFixed(1)}, ${y.toFixed(2)}, ${z.toFixed(1)}) bled offshore above sea level`,
      );
    }
  }

  // Verify vertex colors stay valid linear RGB and include vegetated & limestone/beach tones
  let hasGreenish = false;
  let hasBrightLimestoneOrBeach = false;
  for (let i = 0; i < a.colors.length; i += 3) {
    const r = a.colors[i];
    const g = a.colors[i + 1];
    const bCol = a.colors[i + 2];
    assert.ok(r >= 0 && r <= 1 && g >= 0 && g <= 1 && bCol >= 0 && bCol <= 1);
    if (g > r && g > bCol) hasGreenish = true;
    if (r > 0.35 && g > 0.32 && bCol > 0.24) hasBrightLimestoneOrBeach = true;
  }
  assert.ok(hasGreenish, 'Includes Aleppo pine / olive maquis slopes');
  assert.ok(hasBrightLimestoneOrBeach, 'Includes pale Dalmatian limestone / shingle shore');

  // Verify all 8 Dalmatian waterfront harbor anchors exist with valid seaward normals
  assert.equal(a.ports.length, 8);
  for (const port of a.ports) {
    assert.ok(port.coastClearanceM >= 0, `${port.name} clearance must be finite`);
    const dirLen = Math.hypot(port.waterDirX, port.waterDirZ);
    assert.ok(Math.abs(dirLen - 1) < 1e-4);
  }

  // Verify barren Kornati outer islands generate parallel suhozidi dry-stone walls
  const kornati = buildCroatiaTerrainData(ZADAR, KORNATI, 20, CROATIA_NM_TO_WORLD_M, false);
  assert.ok(kornati.walls.length > 0 && kornati.walls.length % 6 === 0, 'Kornati route builds dry-stone suhozidi wall segments');
});

test('Software-WebGL Croatia terrain honors tighter triangle and instance caps', () => {
  const sw = buildCroatiaTerrainData(SPLIT, DUBROVNIK, 86, CROATIA_NM_TO_WORLD_M, true);
  assert.ok(sw.triangleCount > 500 && sw.triangleCount <= 14000, `SW GL triangles ${sw.triangleCount}`);
  assert.ok(sw.trees.length / 6 <= 140);
  assert.ok(sw.rocks.length / 5 <= 90);
  assert.ok(sw.walls.length / 6 <= 40);
});

test('All major Dalmatian corridor islands mesh cleanly with zero offshore bleed and realistic relief order', () => {
  const HVAR = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar')!;
  const KORCULA = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-korcula')!;

  const sampleMaxNear = (
    td: ReturnType<typeof buildCroatiaTerrainData>,
    frame: ReturnType<typeof createCroatiaRouteFrame>,
    lon: number,
    lat: number,
    radiusM = 1200,
  ) => {
    const pt = croatiaPointToScene({ lon, lat }, frame, 0, 0, CROATIA_NM_TO_WORLD_M);
    let maxY = -Infinity;
    let count = 0;
    for (let i = 0; i < td.positions.length; i += 3) {
      if (Math.hypot(td.positions[i] - pt.x, td.positions[i + 2] - pt.z) < radiusM) {
        count += 1;
        if (td.positions[i + 1] > maxY) maxY = td.positions[i + 1];
      }
    }
    return { count, maxY };
  };

  // 1. Split -> Hvar (19 NM): Solta, Brac, Hvar, Pakleni, and Vis must all be meshed
  const splitHvar = buildCroatiaTerrainData(SPLIT, HVAR, 19, CROATIA_NM_TO_WORLD_M, false);
  const shFrame = createCroatiaRouteFrame(SPLIT, HVAR, 19);
  const solta = sampleMaxNear(splitHvar, shFrame, 16.29, 43.38);
  const brac = sampleMaxNear(splitHvar, shFrame, 16.65, 43.32);
  const hvarRidge = sampleMaxNear(splitHvar, shFrame, 16.60, 43.15);
  const pakleni = sampleMaxNear(splitHvar, shFrame, 16.37, 43.16);
  const vis = sampleMaxNear(splitHvar, shFrame, 16.15, 43.05, 1800);
  const mosor = sampleMaxNear(splitHvar, shFrame, 16.64, 43.53, 1800);
  assert.ok(solta.count > 10 && solta.maxY > 40, `Solta missing/flat: ${JSON.stringify(solta)}`);
  assert.ok(brac.count > 10 && brac.maxY > solta.maxY, `Brac must tower over Solta: ${brac.maxY} vs ${solta.maxY}`);
  assert.ok(hvarRidge.count > 10 && hvarRidge.maxY > pakleni.maxY * 3, `Hvar ridge must rise above Pakleni`);
  assert.ok(pakleni.count > 10 && pakleni.maxY > 4.0, `Pakleni missing/flat: ${JSON.stringify(pakleni)}`);
  assert.ok(vis.count > 10 && vis.maxY > 80, `Vis missing/flat: ${JSON.stringify(vis)}`);
  assert.ok(mosor.maxY > brac.maxY, `Mainland Mosor (${mosor.maxY}) rises above Brac (${brac.maxY})`);

  // 2. Zadar -> Kornati (24 NM): Ugljan, Pasman, Dugi Otok, Kornat, Zut must all be meshed
  const zadarKornati = buildCroatiaTerrainData(ZADAR, KORNATI, 24, CROATIA_NM_TO_WORLD_M, false);
  const zkFrame = createCroatiaRouteFrame(ZADAR, KORNATI, 24);
  for (const [label, lon, lat] of [
    ['Ugljan', 15.18, 44.08],
    ['Pasman', 15.38, 43.95],
    ['Dugi Otok', 14.99, 44.08],
    ['Kornat', 15.33, 43.80],
    ['Zut', 15.31, 43.87],
  ] as const) {
    const res = sampleMaxNear(zadarKornati, zkFrame, lon, lat);
    assert.ok(res.count > 10 && res.maxY > 20, `${label} missing or too flat on Zadar->Kornati: ${JSON.stringify(res)}`);
  }

  // 3. Zadar -> Sibenik (34 NM) & Kornati -> Sibenik (20 NM): Sibenik Bay, Kanal sv. Ante, and Zlarin..Zirje islands
  const SIBENIK = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-sibenik')!;
  const zadarSibenik = buildCroatiaTerrainData(ZADAR, SIBENIK, 34, CROATIA_NM_TO_WORLD_M, false);
  const zsFrame = createCroatiaRouteFrame(ZADAR, SIBENIK, 34);
  for (const [label, lon, lat, minY] of [
    ['Zlarin', 15.842, 43.688, 25],
    ['Prvic', 15.796, 43.729, 12],
    ['Tijat', 15.766, 43.723, 18],
    ['Zmajan', 15.746, 43.697, 22],
    ['Kaprije', 15.710, 43.690, 20],
    ['Kakan', 15.675, 43.696, 18],
    ['Zirje', 15.675, 43.648, 25],
    ['Sibenik Old Town slopes', 15.894, 43.740, 25],
  ] as const) {
    const res = sampleMaxNear(zadarSibenik, zsFrame, lon, lat, 950);
    assert.ok(res.count > 10 && res.maxY >= minY, `${label} missing or too flat on Zadar->Sibenik: ${JSON.stringify(res)}`);
  }
  const sampleAboveSeaNear = (
    td: ReturnType<typeof buildCroatiaTerrainData>,
    frame: ReturnType<typeof createCroatiaRouteFrame>,
    lon: number,
    lat: number,
    radiusM = 20,
  ) => {
    const pt = croatiaPointToScene({ lon, lat }, frame, 0, 0, CROATIA_NM_TO_WORLD_M);
    let maxY = -Infinity;
    let count = 0;
    for (let i = 0; i < td.positions.length; i += 3) {
      if (td.positions[i + 1] > 0.01 && Math.hypot(td.positions[i] - pt.x, td.positions[i + 2] - pt.z) < radiusM) {
        count += 1;
        if (td.positions[i + 1] > maxY) maxY = td.positions[i + 1];
      }
    }
    return { count, maxY };
  };

  // Ensure Kanal sv. Ante remains open water with no above-water terrain vertices bridging the channel
  const kanalWater = sampleAboveSeaNear(zadarSibenik, zsFrame, 15.862, 43.7248, 20);
  assert.equal(kanalWater.count, 0, `Kanal sv. Ante channel should remain open water, got ${JSON.stringify(kanalWater)}`);

  // 4. Sibenik -> Skradin (11 NM): Krka Gorge, Lake Prokljan, and Skradin Bay stay unobstructed water surrounded by real cliffs
  const SKRADIN = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-skradin')!;
  const sibenikSkradin = buildCroatiaTerrainData(SIBENIK, SKRADIN, 11, CROATIA_NM_TO_WORLD_M, false);
  const skFrame = createCroatiaRouteFrame(SIBENIK, SKRADIN, 11);
  for (const [label, lon, lat] of [
    ['Kanal sv. Ante', 15.862, 43.7248],
    ['Sibenik Bay', 15.880, 43.7330],
    ['Krka Bridge', 15.8490, 43.7673],
    ['Krka Mid Gorge', 15.8470, 43.7800],
    ['Lake Prokljan', 15.8820, 43.8100],
    ['A1 Bridge', 15.9158, 43.8090],
    ['Skradin Bay', 15.9230, 43.8148],
  ] as const) {
    const ch = sampleAboveSeaNear(sibenikSkradin, skFrame, lon, lat, 20);
    assert.equal(ch.count, 0, `${label} channel should remain open water, got ${JSON.stringify(ch)}`);
  }
  const krkaWestCliff = sampleMaxNear(sibenikSkradin, skFrame, 15.841, 43.780, 850);
  const skradinTownHills = sampleMaxNear(sibenikSkradin, skFrame, 15.924, 43.820, 850);
  assert.ok(krkaWestCliff.count > 10 && krkaWestCliff.maxY > 20, `Krka Gorge west cliff too flat: ${JSON.stringify(krkaWestCliff)}`);
  assert.ok(skradinTownHills.count > 10 && skradinTownHills.maxY > 10, `Skradin slopes missing: ${JSON.stringify(skradinTownHills)}`);

  // 5. Zero offshore bleed on Zadar -> Sibenik, Sibenik -> Skradin, Hvar -> Korcula (38 NM) and Korcula -> Dubrovnik (40 NM)
  for (const [from, to, nm] of [
    [ZADAR, SIBENIK, 34],
    [SIBENIK, SKRADIN, 11],
    [HVAR, KORCULA, 38],
    [KORCULA, DUBROVNIK, 40],
  ] as const) {
    const td = buildCroatiaTerrainData(from, to, nm, CROATIA_NM_TO_WORLD_M, false);
    const frame = createCroatiaRouteFrame(from, to, nm);
    for (let i = 0; i < td.positions.length; i += 3) {
      if (td.positions[i + 1] > 0.01) {
        const geo = croatiaRoutePositionToGeo(
          frame,
          td.positions[i] / CROATIA_NM_TO_WORLD_M,
          -td.positions[i + 2] / CROATIA_NM_TO_WORLD_M,
        );
        assert.ok(croatiaContainsLand(geo.lon, geo.lat), `${from.id}->${to.id} vertex bled offshore`);
      }
    }
  }
});

test('All 28 Trade-Wind hubs spawn >= 50 m clear of islands, piers, breakwaters, and moored boats', () => {
  const tradeHubs = HANDCRAFTED_HUBS.filter((h) => !h.routeNetwork);
  assert.equal(tradeHubs.length, 28);

  for (let i = 0; i < tradeHubs.length; i += 1) {
    const fromHub = tradeHubs[i];
    const toHub = tradeHubs[(i + 1) % tradeHubs.length];
    const archetype = archetypeForHub(fromHub);
    const region = portRegionForHub(fromHub);
    const layout = generatePort(`${fromHub.id}:${region}`, region);

    // IslandWorld mounts port origin at (portCoastX - 28).
    // Seaward structures in port origin reach max(pierLengthM, breakwaterLengthM*0.98, mooredBoatEnd).
    const maxSeawardFromOriginM = Math.max(
      layout.pierLengthM,
      layout.breakwaterLengthM * 0.98,
      layout.pierLengthM - 16 + 8 + 4.25,
    );
    const seawardPastCoastM = maxSeawardFromOriginM - 28;
    const structureClearanceM = SHORELINE_CLEARANCE_M - seawardPastCoastM;

    assert.ok(
      structureClearanceM >= 50,
      `${fromHub.id} port clearance ${structureClearanceM.toFixed(1)}m must be >= 50m`,
    );

    const sim = createInitialSimulationState('elan-19', fromHub, toHub);
    assert.ok(sim.passage.depthM >= 3.5, `${fromHub.id} initial depth ${sim.passage.depthM}m must be navigable`);
    assert.equal(sim.passage.groundingCount, 0, `${fromHub.id} must not ground at spawn`);

    // Also verify sampled depth right at boat spawn in island-local space
    const offsetM = islandApproachOffsetM(fromHub.id, region, archetype);
    const depth = sampleIslandDepthM(
      fromHub.id,
      region,
      archetype,
      sim.passage.xNm * PASSAGE_NM_TO_WORLD_M + offsetM,
      sim.passage.zNm * PASSAGE_NM_TO_WORLD_M,
    );
    assert.ok(depth === null || depth >= 3.5, `${fromHub.id} spawn depth unexpected: ${depth}`);
  }
});
