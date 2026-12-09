import test from 'node:test';
import assert from 'node:assert/strict';
import { getActiveHarboursForPassage, getCroatiaPortSpecsCount } from './portCatalog';

test('getActiveHarboursForPassage exposes all 8 Croatian ports + curated Sibenik Navily zones on Adriatic routes', () => {
  const ports = getActiveHarboursForPassage('croatia-split', 'croatia-hvar', 23.2);
  assert.equal(getCroatiaPortSpecsCount(), 8);
  assert.ok(ports.length >= 20, `Expected >= 20 ports/anchorages, got ${ports.length}`);

  const hvar = ports.find((p) => p.id === 'croatia-hvar');
  const split = ports.find((p) => p.id === 'croatia-split');
  const zlarin = ports.find((p) => p.id === 'navily-zlarin-luka');
  assert.ok(hvar && hvar.berths.length >= 3);
  assert.ok(split && split.berths.length >= 3);
  assert.ok(zlarin && zlarin.berths.some((b) => b.kind === 'mooring-buoy'));

  for (const p of ports) {
    assert.ok(Number.isFinite(p.centerWorldX));
    assert.ok(Number.isFinite(p.centerWorldZ));
    assert.ok(p.berths.length >= 1);
    const b0 = p.berths[0];
    assert.ok(Math.abs(Math.hypot(b0.waterDirX, b0.waterDirZ) - 1) < 1e-3);
  }
});

test('getActiveHarboursForPassage exposes strictly departure & arrival Trade-Wind ports', () => {
  const ports = getActiveHarboursForPassage('lanzarote', 'la-gomera', 195);
  assert.equal(ports.length, 2);
  assert.equal(ports[0].id, 'lanzarote');
  assert.equal(ports[1].id, 'la-gomera');
  assert.ok(Math.abs(ports[0].routeXNm - 0) < 1e-6);
  assert.ok(Math.abs(ports[1].routeXNm - 195) < 1e-6);
});
