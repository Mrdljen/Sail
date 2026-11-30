import test from 'node:test';
import assert from 'node:assert/strict';
import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import { createInitialSimulationState } from '../sim/physics';
import {
  createCroatiaRouteFrame,
  croatiaContainsLand,
  croatiaRoutePositionToGeo,
} from './croatiaCoast.js';
import { buildCroatiaTerrainData } from './croatiaTerrain';
import {
  archetypeForHub,
  generatePort,
  portRegionForHub,
} from './generators';
import {
  islandApproachOffsetM,
  PASSAGE_NM_TO_WORLD_M,
  sampleIslandDepthM,
  SHORELINE_CLEARANCE_M,
} from './navigationTerrain';

const ZADAR = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-zadar')!;
const SPLIT = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split')!;
const DUBROVNIK = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-dubrovnik')!;

const KORNATI = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-kornati')!;

test('[heavy] buildCroatiaTerrainData produces deterministic 3D Dalmatian terrain & 7 harbors with zero offshore bleed', () => {
  const a = buildCroatiaTerrainData(ZADAR, SPLIT, 68, PASSAGE_NM_TO_WORLD_M, false);
  const b = buildCroatiaTerrainData(ZADAR, SPLIT, 68, PASSAGE_NM_TO_WORLD_M, false);

  assert.equal(a.triangleCount, b.triangleCount);
  assert.equal(a.peakHeightM, b.peakHeightM);
  assert.ok(a.triangleCount > 500 && a.triangleCount <= 32000, `Unexpected triangle count ${a.triangleCount}`);
  assert.ok(a.peakHeightM > 40 && a.peakHeightM < 220, `Peak height ${a.peakHeightM.toFixed(1)}m out of range`);
  assert.equal(a.positions.length, a.colors.length);
  assert.ok(a.shorePolygons.length >= 21, 'Includes OSM Dalmatian + Croatian polygons');
  assert.ok(a.trees.length > 0 && a.trees.length % 6 === 0 && a.rocks.length > 0, 'Scatters 4-species Adriatic trees and limestone rocks');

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
      const xNm = x / PASSAGE_NM_TO_WORLD_M;
      const zNm = -z / PASSAGE_NM_TO_WORLD_M;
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

  // Verify all 7 Dalmatian waterfront harbor anchors exist with valid seaward normals
  assert.equal(a.ports.length, 7);
  for (const port of a.ports) {
    assert.ok(port.coastClearanceM >= 0, `${port.name} clearance must be finite`);
    const dirLen = Math.hypot(port.waterDirX, port.waterDirZ);
    assert.ok(Math.abs(dirLen - 1) < 1e-4);
  }

  // Verify barren Kornati outer islands generate parallel suhozidi dry-stone walls
  const kornati = buildCroatiaTerrainData(ZADAR, KORNATI, 20, PASSAGE_NM_TO_WORLD_M, false);
  assert.ok(kornati.walls.length > 0 && kornati.walls.length % 6 === 0, 'Kornati route builds dry-stone suhozidi wall segments');
});

test('Software-WebGL Croatia terrain honors tighter triangle and instance caps', () => {
  const sw = buildCroatiaTerrainData(SPLIT, DUBROVNIK, 90, PASSAGE_NM_TO_WORLD_M, true);
  assert.ok(sw.triangleCount > 500 && sw.triangleCount <= 14000, `SW GL triangles ${sw.triangleCount}`);
  assert.ok(sw.trees.length / 6 <= 140);
  assert.ok(sw.rocks.length / 5 <= 90);
  assert.ok(sw.walls.length / 6 <= 40);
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
