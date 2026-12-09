import test from 'node:test';
import assert from 'node:assert/strict';
import { BOAT_SPECS } from '../sim/boats';
import { pickDefaultBerth } from './berthGeometry';
import { createPreRiggedLines, stepMooringLinesAndWindage } from './mooringPhysics';
import { getActiveHarboursForPassage } from './portCatalog';

test('stern-to mooring lines hold yacht against 14 kt beam crosswind within breaking limit', () => {
  const ports = getActiveHarboursForPassage('croatia-split', 'croatia-hvar', 23.2);
  const hvar = ports.find((p) => p.id === 'croatia-hvar')!;
  const berth = pickDefaultBerth(hvar);
  const spec = BOAT_SPECS['contessa-32'];
  const crossWindDir = (berth.targetHeadingDeg + 90) % 360;

  let lines = createPreRiggedLines(berth, spec).map((l) => ({ ...l, secured: true }));
  let worldX = berth.targetCenterX;
  let worldZ = berth.targetCenterZ;
  let headingDeg = berth.targetHeadingDeg;
  let surgeVelMs = 0;
  let swayVelMs = 0;
  let yawRateDegS = 0;

  for (let i = 0; i < 200; i += 1) {
    const out = stepMooringLinesAndWindage({
      spec,
      port: hvar,
      berth,
      lines,
      worldX,
      worldZ,
      headingDeg,
      surgeVelMs,
      swayVelMs,
      yawRateDegS,
      trueWindDirDeg: crossWindDir,
      trueWindSpeedKts: 14,
      dt: 0.05,
    });
    worldX = out.nextWorldX;
    worldZ = out.nextWorldZ;
    headingDeg = out.nextHeadingDeg;
    surgeVelMs = out.nextSurgeVelMs;
    swayVelMs = out.nextSwayVelMs;
    yawRateDegS = out.nextYawRateDegS;
    lines = out.lines;
    assert.equal(out.partedLineIds.length, 0);
  }

  const driftM = Math.hypot(worldX - berth.targetCenterX, worldZ - berth.targetCenterZ);
  assert.ok(driftM < 1.2, `Expected moored drift < 1.2m, got ${driftM.toFixed(2)}m`);
  assert.ok(lines.some((l) => l.tensionN > 50), 'Expected working tension on windward lines');
});

test('excessive pull beyond lineBreakLoadN parts overloaded mooring line', () => {
  const ports = getActiveHarboursForPassage('lanzarote', 'la-gomera', 195);
  const gomera = ports[1];
  const berth = pickDefaultBerth(gomera);
  const spec = BOAT_SPECS['hallberg-42'];
  const lines = createPreRiggedLines(berth, spec).map((l) => ({ ...l, secured: true }));

  const out = stepMooringLinesAndWindage({
    spec,
    port: gomera,
    berth,
    lines,
    worldX: berth.targetCenterX + berth.waterDirX * 8,
    worldZ: berth.targetCenterZ + berth.waterDirZ * 8,
    headingDeg: berth.targetHeadingDeg,
    surgeVelMs: 2.5,
    swayVelMs: 0,
    yawRateDegS: 0,
    trueWindDirDeg: berth.targetHeadingDeg,
    trueWindSpeedKts: 5,
    dt: 0.05,
  });

  assert.ok(out.partedLineIds.length >= 1);
  assert.ok(out.lines.some((l) => l.parted && !l.secured));
});

test('fender collision prevents stern from passing through concrete quay wall', () => {
  const ports = getActiveHarboursForPassage('lanzarote', 'la-gomera', 195);
  const gomera = ports[1];
  const berth = pickDefaultBerth(gomera);
  const spec = BOAT_SPECS['elan-19'];
  const lines = createPreRiggedLines(berth, spec);

  const out = stepMooringLinesAndWindage({
    spec,
    port: gomera,
    berth,
    lines,
    worldX: berth.quayWorldX + berth.waterDirX * 1.5,
    worldZ: berth.quayWorldZ + berth.waterDirZ * 1.5,
    headingDeg: berth.targetHeadingDeg,
    surgeVelMs: -0.9,
    swayVelMs: 0,
    yawRateDegS: 0,
    trueWindDirDeg: 0,
    trueWindSpeedKts: 0,
    dt: 0.05,
  });

  assert.ok(out.fenderImpactMs > 0.55);
  assert.ok(out.nextSurgeVelMs > -0.9, 'Fender rebound should decelerate astern impact toward quay');
});
