import * as THREE from 'three';
import {
  createCroatiaRouteFrame,
  croatiaCoastDistanceGeoM,
  croatiaContainsLand,
  croatiaRoutePositionToGeo,
  isCroatiaBathymetryCoverage,
  sampleCroatiaBathymetryDepthM,
} from './croatiaCoast.js';
import type { WorldHub } from '../types/sailing';

export { isCroatiaBathymetryCoverage, sampleCroatiaBathymetryDepthM };

export interface RouteDepthMapResult {
  texture: THREE.DataTexture;
  bounds: THREE.Vector4; // (minX, minZ, invSpanX, invSpanZ)
}

/**
 * Builds a 384x384 DataTexture encoding real EMODnet bathymetry (R = normalized depth 0..65m),
 * coastal shallow turquoise highlight (G), and valid-map + shoreline proximity collar (B in [128..255]).
 */
export function createCroatiaRouteDepthTexture(
  fromHub: WorldHub,
  toHub: WorldHub,
  totalDistanceNm: number,
  metersPerNm: number,
): RouteDepthMapResult {
  const frame = createCroatiaRouteFrame(fromHub, toHub, totalDistanceNm);
  const routeLenM = totalDistanceNm * metersPerNm;
  const minX = -2600;
  const maxX = routeLenM + 2600;
  const minZ = -3800;
  const maxZ = 3800;
  const size = 384;
  const stepXM = (maxX - minX) / (size - 1);
  const stepZM = (maxZ - minZ) / (size - 1);
  const stepDiagM = Math.hypot(stepXM, stepZM);

  const count = size * size;
  const data = new Uint8Array(count * 4);
  const landMask = new Uint8Array(count);
  const rawDepthArr = new Float32Array(count);
  const shoreDistM = new Float32Array(count);

  for (let py = 0; py < size; py += 1) {
    const zM = minZ + py * stepZM;
    const zNm = -zM / metersPerNm;
    for (let px = 0; px < size; px += 1) {
      const xM = minX + px * stepXM;
      const xNm = xM / metersPerNm;
      const idx = py * size + px;
      const geo = croatiaRoutePositionToGeo(frame, xNm, zNm);
      const onLand = croatiaContainsLand(geo.lon, geo.lat);
      landMask[idx] = onLand ? 1 : 0;
      const rawDepth = sampleCroatiaBathymetryDepthM(geo.lon, geo.lat);
      rawDepthArr[idx] = rawDepth === null ? 45 : Math.max(0.4, rawDepth);
      shoreDistM[idx] = onLand ? 0 : 9999;
    }
  }

  // Exact sub-pixel coast distance on boundary cells immediately bordering land
  const geoToSceneScale = metersPerNm / frame.projectedMetersPerNm;
  for (let py = 1; py < size - 1; py += 1) {
    const zM = minZ + py * stepZM;
    const zNm = -zM / metersPerNm;
    for (let px = 1; px < size - 1; px += 1) {
      const idx = py * size + px;
      if (landMask[idx] === 1) continue;
      if (
        landMask[idx - 1] === 1 ||
        landMask[idx + 1] === 1 ||
        landMask[idx - size] === 1 ||
        landMask[idx + size] === 1
      ) {
        const xM = minX + px * stepXM;
        const xNm = xM / metersPerNm;
        const geo = croatiaRoutePositionToGeo(frame, xNm, zNm);
        shoreDistM[idx] = Math.min(stepDiagM * 1.5, croatiaCoastDistanceGeoM(geo.lon, geo.lat) * geoToSceneScale);
      }
    }
  }

  // Two-pass metric distance propagation across the 384x384 grid (< 4 ms)
  for (let py = 1; py < size - 1; py += 1) {
    for (let px = 1; px < size - 1; px += 1) {
      const idx = py * size + px;
      if (landMask[idx] === 1) continue;
      let d = shoreDistM[idx];
      d = Math.min(d, shoreDistM[idx - 1] + stepXM);
      d = Math.min(d, shoreDistM[idx - size] + stepZM);
      d = Math.min(d, shoreDistM[idx - size - 1] + stepDiagM);
      d = Math.min(d, shoreDistM[idx - size + 1] + stepDiagM);
      shoreDistM[idx] = d;
    }
  }
  for (let py = size - 2; py >= 1; py -= 1) {
    for (let px = size - 2; px >= 1; px -= 1) {
      const idx = py * size + px;
      if (landMask[idx] === 1) continue;
      let d = shoreDistM[idx];
      d = Math.min(d, shoreDistM[idx + 1] + stepXM);
      d = Math.min(d, shoreDistM[idx + size] + stepZM);
      d = Math.min(d, shoreDistM[idx + size + 1] + stepDiagM);
      d = Math.min(d, shoreDistM[idx + size - 1] + stepDiagM);
      shoreDistM[idx] = d;
    }
  }

  for (let idx = 0; idx < count; idx += 1) {
    const dist = shoreDistM[idx];
    const nearShelfDepth = Math.min(rawDepthArr[idx], 0.4 + dist * 0.14);
    const normDepth = Math.max(0, Math.min(1, nearShelfDepth / 65));
    const emodnetShoal = Math.max(0, Math.min(1, 1 - nearShelfDepth / 18));
    const shelfShoal = Math.max(0, Math.min(1, 1 - dist / 95));
    const shoalGlow = Math.max(emodnetShoal, shelfShoal * 0.92);
    const shoreProx = Math.max(0, Math.min(1, 1 - dist / 115));

    const o = idx * 4;
    data[o] = Math.round(normDepth * 255);
    data[o + 1] = Math.round(shoalGlow * 255);
    data[o + 2] = Math.round((0.5 + 0.5 * shoreProx) * 255);
    data[o + 3] = 255;
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;

  return {
    texture,
    bounds: new THREE.Vector4(minX, minZ, 1 / (maxX - minX), 1 / (maxZ - minZ)),
  };
}

/**
 * Creates a smooth analytic 64x64 fallback depth DataTexture around the player's route
 * for Trade-Wind hubs or open ocean passages so the shader's per-pixel depth color always works.
 */
export function createFallbackDepthTexture(): RouteDepthMapResult {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    data[i * 4] = 240; // ~61 m deep pelagic cobalt
    data[i * 4 + 1] = 0;
    data[i * 4 + 2] = 0; // flag: fallback uniform scalar controls shoaling
    data[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return {
    texture,
    bounds: new THREE.Vector4(-5000, -5000, 1 / 10000, 1 / 10000),
  };
}
