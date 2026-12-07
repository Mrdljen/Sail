import * as THREE from 'three';
import {
  ADRIATIC_NEIGHBOR_POLYGONS,
  CROATIA_COAST_DATA,
  createCroatiaRouteFrame,
  croatiaCoastDistanceGeoM,
  croatiaPointToScene,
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

const DEPTH_Z_SLABS = 48;

interface DepthSlabRing {
  segs: Float64Array;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  zSlabs: number[][];
  invZSpan: number;
}

interface DepthPoly {
  outer: DepthSlabRing;
  holes: DepthSlabRing[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function buildSlabRing(
  ringCoords: ReadonlyArray<ReadonlyArray<number>>,
  frame: ReturnType<typeof createCroatiaRouteFrame>,
  metersPerNm: number,
): DepthSlabRing {
  const n = ringCoords.length;
  const segCount = Math.max(0, n - 1);
  const segs = new Float64Array(segCount * 4);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const ptsX = new Float64Array(n);
  const ptsZ = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const [lon, lat] = ringCoords[i];
    const pt = croatiaPointToScene({ lon, lat }, frame, 0, 0, metersPerNm);
    ptsX[i] = pt.x;
    ptsZ[i] = pt.z;
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.z < minZ) minZ = pt.z;
    if (pt.z > maxZ) maxZ = pt.z;
  }

  const zSpan = Math.max(1e-3, maxZ - minZ);
  const invZSpan = DEPTH_Z_SLABS / zSpan;
  const zSlabs: number[][] = Array.from({ length: DEPTH_Z_SLABS }, () => []);

  for (let i = 0; i < segCount; i += 1) {
    const ax = ptsX[i];
    const az = ptsZ[i];
    const bx = ptsX[i + 1];
    const bz = ptsZ[i + 1];
    const o = i * 4;
    segs[o] = ax;
    segs[o + 1] = az;
    segs[o + 2] = bx;
    segs[o + 3] = bz;
    const sMinZ = az < bz ? az : bz;
    const sMaxZ = az > bz ? az : bz;
    const s0 = Math.max(0, Math.min(DEPTH_Z_SLABS - 1, Math.floor((sMinZ - minZ) * invZSpan)));
    const s1 = Math.max(0, Math.min(DEPTH_Z_SLABS - 1, Math.floor((sMaxZ - minZ) * invZSpan)));
    for (let s = s0; s <= s1; s += 1) {
      zSlabs[s].push(i);
    }
  }

  return { segs, minX, maxX, minZ, maxZ, zSlabs, invZSpan };
}

function slabRingContains(ring: DepthSlabRing, x: number, z: number): boolean {
  if (x < ring.minX || x > ring.maxX || z < ring.minZ || z > ring.maxZ) return false;
  const sIdx = Math.max(0, Math.min(DEPTH_Z_SLABS - 1, Math.floor((z - ring.minZ) * ring.invZSpan)));
  const bucket = ring.zSlabs[sIdx];
  const segs = ring.segs;
  let inside = false;
  for (let k = 0; k < bucket.length; k += 1) {
    const o = bucket[k] * 4;
    const xi = segs[o];
    const zi = segs[o + 1];
    const xj = segs[o + 2];
    const zj = segs[o + 3];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Builds a fast Z-slab accelerated 320x320 DataTexture encoding real EMODnet bathymetry
 * (R = normalized depth 0..65m), coastal shallow turquoise highlight (G), and valid-map +
 * shoreline proximity collar (B in [128..255]) over a rolling route window.
 */
export function createCroatiaRouteDepthTexture(
  fromHub: WorldHub,
  toHub: WorldHub,
  totalDistanceNm: number,
  metersPerNm: number,
  anchorX = 0,
  anchorZ = 0,
  halfExtentM = 13500,
): RouteDepthMapResult {
  const frame = createCroatiaRouteFrame(fromHub, toHub, totalDistanceNm);
  const routeLenM = totalDistanceNm * metersPerNm;
  const useRollingWindow =
    anchorX !== 0 || anchorZ !== 0 || routeLenM > halfExtentM * 1.8 || metersPerNm >= 500;
  const minX = useRollingWindow ? anchorX - halfExtentM : -2600;
  const maxX = useRollingWindow ? anchorX + halfExtentM : routeLenM + 2600;
  const minZ = useRollingWindow ? anchorZ - halfExtentM : -Math.min(halfExtentM, 3800);
  const maxZ = useRollingWindow ? anchorZ + halfExtentM : Math.min(halfExtentM, 3800);

  const size = 320;
  const stepXM = (maxX - minX) / (size - 1);
  const stepZM = (maxZ - minZ) / (size - 1);
  const stepDiagM = Math.hypot(stepXM, stepZM);

  // Geographic bounding box of the 4 window corners + generous margin for culling polygons
  const corners = [
    croatiaRoutePositionToGeo(frame, minX / metersPerNm, -minZ / metersPerNm),
    croatiaRoutePositionToGeo(frame, maxX / metersPerNm, -minZ / metersPerNm),
    croatiaRoutePositionToGeo(frame, minX / metersPerNm, -maxZ / metersPerNm),
    croatiaRoutePositionToGeo(frame, maxX / metersPerNm, -maxZ / metersPerNm),
  ];
  const geoMinLon = Math.min(...corners.map((c) => c.lon)) - 0.12;
  const geoMaxLon = Math.max(...corners.map((c) => c.lon)) + 0.12;
  const geoMinLat = Math.min(...corners.map((c) => c.lat)) - 0.12;
  const geoMaxLat = Math.max(...corners.map((c) => c.lat)) + 0.12;

  const allInputPolys = [
    ...CROATIA_COAST_DATA.features.flatMap((feature) => feature.geometry.coordinates),
    ...(ADRIATIC_NEIGHBOR_POLYGONS ?? []),
  ];
  const depthPolys: DepthPoly[] = [];
  for (const poly of allInputPolys) {
    if (!poly.length || poly[0].length < 3) continue;
    let pMinLon = Infinity;
    let pMaxLon = -Infinity;
    let pMinLat = Infinity;
    let pMaxLat = -Infinity;
    for (let i = 0; i < poly[0].length; i += 1) {
      const [lon, lat] = poly[0][i];
      if (lon < pMinLon) pMinLon = lon;
      if (lon > pMaxLon) pMaxLon = lon;
      if (lat < pMinLat) pMinLat = lat;
      if (lat > pMaxLat) pMaxLat = lat;
    }
    if (pMaxLon < geoMinLon || pMinLon > geoMaxLon || pMaxLat < geoMinLat || pMinLat > geoMaxLat) {
      continue;
    }
    const outer = buildSlabRing(poly[0], frame, metersPerNm);
    if (outer.maxX < minX || outer.minX > maxX || outer.maxZ < minZ || outer.minZ > maxZ) {
      continue;
    }
    const holes = poly.slice(1).map((h) => buildSlabRing(h, frame, metersPerNm));
    depthPolys.push({
      outer,
      holes,
      minX: outer.minX,
      maxX: outer.maxX,
      minZ: outer.minZ,
      maxZ: outer.maxZ,
    });
  }

  const containsSceneLand = (x: number, z: number): boolean => {
    for (let i = 0; i < depthPolys.length; i += 1) {
      const p = depthPolys[i];
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      if (!slabRingContains(p.outer, x, z)) continue;
      let inHole = false;
      for (let h = 0; h < p.holes.length; h += 1) {
        if (slabRingContains(p.holes[h], x, z)) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
    return false;
  };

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
      const onLand = containsSceneLand(xM, zM);
      landMask[idx] = onLand ? 1 : 0;
      if (onLand) {
        rawDepthArr[idx] = 0.4;
        shoreDistM[idx] = 0;
      } else {
        const geo = croatiaRoutePositionToGeo(frame, xNm, zNm);
        const rawDepth = sampleCroatiaBathymetryDepthM(geo.lon, geo.lat);
        rawDepthArr[idx] = rawDepth === null ? 45 : Math.max(0.4, rawDepth);
        shoreDistM[idx] = 9999;
      }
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

  // Two-pass metric distance propagation across the 320x320 grid (< 4 ms)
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

  const shelfRadiusM = metersPerNm >= 500 ? 140 : 95;
  const proxRadiusM = metersPerNm >= 500 ? 160 : 115;
  for (let idx = 0; idx < count; idx += 1) {
    const dist = shoreDistM[idx];
    const nearShelfDepth = Math.min(rawDepthArr[idx], 0.4 + dist * 0.14);
    const normDepth = Math.max(0, Math.min(1, nearShelfDepth / 65));
    const emodnetShoal = Math.max(0, Math.min(1, 1 - nearShelfDepth / 18));
    const shelfShoal = Math.max(0, Math.min(1, 1 - dist / shelfRadiusM));
    const shoalGlow = Math.max(emodnetShoal, shelfShoal * 0.92);
    const shoreProx = Math.max(0, Math.min(1, 1 - dist / proxRadiusM));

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
