import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBerthAlignment,
  findNearestActiveHarbour,
  getActiveBerthExemptZones,
  passagePosToWorldM,
  pickDefaultBerth,
  signedAngleDiffDeg,
} from './berthGeometry';
import { getActiveHarboursForPassage } from './portCatalog';

test('findNearestActiveHarbour finds Hvar inside its zone and returns null in mid-channel open water', () => {
  const ports = getActiveHarboursForPassage('croatia-split', 'croatia-hvar', 23.2);
  const hvar = ports.find((p) => p.id === 'croatia-hvar')!;

  const nearHit = findNearestActiveHarbour(ports, hvar.centerWorldX + 180, hvar.centerWorldZ - 120);
  assert.ok(nearHit);
  assert.equal(nearHit.port.id, 'croatia-hvar');
  assert.equal(nearHit.inHarbourZone, true);
  assert.equal(nearHit.withinDinghyRadius, true);

  // Mid-channel between Split and Hvar (not an active port) must return null
  const midWorld = passagePosToWorldM(11.6, 0, 'croatia-split', 'croatia-hvar', 23.2);
  const midHit = findNearestActiveHarbour(ports, midWorld.worldX, midWorld.worldZ);
  assert.equal(midHit, null);
});

test('computeBerthAlignment measures lateral offset, stern gap, yaw error, and capture box accurately', () => {
  const ports = getActiveHarboursForPassage('lanzarote', 'la-gomera', 195);
  const gomera = ports[1];
  const berth = pickDefaultBerth(gomera);

  const centered = computeBerthAlignment(
    {
      worldX: berth.targetCenterX,
      worldZ: berth.targetCenterZ,
      headingDeg: berth.targetHeadingDeg,
      surgeVelMs: -0.25,
      swayVelMs: 0,
    },
    berth,
  );
  assert.ok(centered.inCaptureBox);
  assert.ok(centered.withinCaptureSpeed);
  assert.ok(Math.abs(centered.lateralOffsetM) < 0.01);
  assert.ok(Math.abs(centered.yawErrorDeg) < 0.01);

  // Far off-axis or skewed heading exits capture box
  const offAxis = computeBerthAlignment(
    {
      worldX: berth.targetCenterX,
      worldZ: berth.targetCenterZ + 12,
      headingDeg: (berth.targetHeadingDeg + 45) % 360,
      surgeVelMs: 2.5,
      swayVelMs: 0,
    },
    berth,
  );
  assert.equal(offAxis.inCaptureBox, false);
  assert.equal(offAxis.withinCaptureSpeed, false);
  assert.equal(signedAngleDiffDeg(355, 5), -10);
});

test('getActiveBerthExemptZones generates Croatia berth basin zones only on Croatia passages', () => {
  const croatiaZones = getActiveBerthExemptZones('croatia-split', 'croatia-hvar', 23.2);
  assert.ok(croatiaZones.length >= 20);
  assert.ok(croatiaZones.every((z) => z.radiusNm > 0.05 && z.radiusNm < 0.2));

  const oceanZones = getActiveBerthExemptZones('lanzarote', 'la-gomera', 195);
  assert.equal(oceanZones.length, 0);
});
