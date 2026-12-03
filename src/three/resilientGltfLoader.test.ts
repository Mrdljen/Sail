import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  bytesToDataUrl,
  hasSupportedImageSignature,
  mapGltfMagFilter,
  mapGltfMinFilter,
  mapGltfWrap,
  resolveGltfResourceUrl,
  sniffImageMimeType,
} from './resilientGltfLoader';

test('resolveGltfResourceUrl resolves relative glTF texture URIs against basePath', () => {
  assert.equal(
    resolveGltfResourceUrl('Textures/colormap.png', '/assets/coastal/pirate/'),
    '/assets/coastal/pirate/Textures/colormap.png',
  );
  assert.equal(
    resolveGltfResourceUrl('data:image/png;base64,AAA', '/assets/coastal/pirate/'),
    'data:image/png;base64,AAA',
  );
  assert.equal(
    resolveGltfResourceUrl('/models/tex.png', 'https://example.com/assets/'),
    'https://example.com/models/tex.png',
  );
});

test('sniffImageMimeType and hasSupportedImageSignature detect PNG, JPEG, and WebP headers', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const webp = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);
  const html = new TextEncoder().encode('<!doctype html>');

  assert.equal(sniffImageMimeType(png), 'image/png');
  assert.equal(sniffImageMimeType(jpg), 'image/jpeg');
  assert.equal(sniffImageMimeType(webp), 'image/webp');
  assert.equal(hasSupportedImageSignature(png), true);
  assert.equal(hasSupportedImageSignature(jpg), true);
  assert.equal(hasSupportedImageSignature(webp), true);
  assert.equal(hasSupportedImageSignature(html), false);
});

test('bytesToDataUrl encodes binary bytes cleanly without blob URLs', () => {
  const sample = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const url = bytesToDataUrl(sample, 'image/png');
  assert.equal(url, 'data:image/png;base64,iVBORw==');
});

test('mapGltfMagFilter, mapGltfMinFilter, and mapGltfWrap map WebGL enums to Three.js constants', () => {
  assert.equal(mapGltfMagFilter(9728), THREE.NearestFilter);
  assert.equal(mapGltfMagFilter(undefined), THREE.LinearFilter);
  assert.equal(mapGltfMinFilter(9987), THREE.LinearMipmapLinearFilter);
  assert.equal(mapGltfMinFilter(undefined), THREE.LinearMipmapLinearFilter);
  assert.equal(mapGltfWrap(33071), THREE.ClampToEdgeWrapping);
  assert.equal(mapGltfWrap(33648), THREE.MirroredRepeatWrapping);
  assert.equal(mapGltfWrap(undefined), THREE.RepeatWrapping);
});
