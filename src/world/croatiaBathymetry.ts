import * as THREE from 'three';
import {
  createCroatiaRouteFrame,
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
 * Builds a 256x256 DataTexture encoding real EMODnet bathymetry (R = normalized depth 0..65m,
 * G = shore/shoal turquoise highlight factor) across the active Croatian corridor in 3D scene meters.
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
  const size = 256;
  const data = new Uint8Array(size * size * 4);

  for (let py = 0; py < size; py++) {
    const zM = minZ + (py / (size - 1)) * (maxZ - minZ);
    // croatiaPointToScene maps +crossNm to -sceneZ, so crossNm = -zM / metersPerNm
    const zNm = -zM / metersPerNm;
    for (let px = 0; px < size; px++) {
      const xM = minX + (px / (size - 1)) * (maxX - minX);
      const xNm = xM / metersPerNm;

      const geo = croatiaRoutePositionToGeo(frame, xNm, zNm);
      const rawDepth = sampleCroatiaBathymetryDepthM(geo.lon, geo.lat);
      const depthM = rawDepth === null ? 45 : Math.max(0.4, rawDepth);
      const normDepth = Math.max(0, Math.min(1, depthM / 65));
      const shoalGlow = Math.max(0, Math.min(1, 1 - depthM / 18));

      const idx = (py * size + px) * 4;
      data[idx] = Math.round(normDepth * 255);
      data[idx + 1] = Math.round(shoalGlow * 255);
      data[idx + 2] = 255;
      data[idx + 3] = 255;
    }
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
  for (let i = 0; i < size * size; i++) {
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
