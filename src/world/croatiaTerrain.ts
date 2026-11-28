import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import {
  CROATIA_COAST_DATA,
  createCroatiaRouteFrame,
  croatiaPointToScene,
  findNearestCroatiaCoastPoint,
} from './croatiaCoast.js';
import { PASSAGE_NM_TO_WORLD_M } from './navigationTerrain';

export interface CroatiaPortAnchor {
  hubId: string;
  name: string;
  shoreX: number;
  shoreZ: number;
  waterDirX: number;
  waterDirZ: number;
  yawRad: number;
  coastClearanceM: number;
}

export interface CroatiaShorePolygon {
  rings: Array<Array<{ x: number; z: number }>>;
}

export interface CroatiaTerrainData {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  shorePolygons: CroatiaShorePolygon[];
  trees: Float32Array;
  rocks: Float32Array;
  ports: CroatiaPortAnchor[];
  triangleCount: number;
  peakHeightM: number;
}

interface SceneRingPolygon {
  outer: Array<[number, number]>;
  holes: Array<Array<[number, number]>>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  isCoastal: boolean;
}

const CROATIA_HARBOR_SPECS = [
  { id: 'croatia-zadar', name: 'Zadar Harbor', lon: 15.2, lat: 44.11 },
  { id: 'croatia-split', name: 'Split Harbor', lon: 16.45, lat: 43.45 },
  { id: 'croatia-dubrovnik', name: 'Dubrovnik Harbor', lon: 18.06, lat: 42.62 },
] as const;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function toLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function ringContainsXZ(ring: Array<[number, number]>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    const crosses = (zi > z) !== (zj > z);
    if (crosses && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function polygonContainsXZ(poly: SceneRingPolygon, x: number, z: number): boolean {
  if (!ringContainsXZ(poly.outer, x, z)) return false;
  return !poly.holes.some((hole) => ringContainsXZ(hole, x, z));
}

function distanceToRingSq(ring: Array<[number, number]>, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const t = lenSq > 0 ? clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
    const px = ax + t * dx;
    const pz = az + t * dz;
    const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (dSq < best) best = dSq;
  }
  return best;
}

function signedDistanceToPolygonM(poly: SceneRingPolygon, x: number, z: number): number {
  let minDistSq = distanceToRingSq(poly.outer, x, z);
  for (const hole of poly.holes) {
    const holeDistSq = distanceToRingSq(hole, x, z);
    if (holeDistSq < minDistSq) minDistSq = holeDistSq;
  }
  const dist = Math.sqrt(minDistSq);
  return polygonContainsXZ(poly, x, z) ? dist : -dist;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function colorForAdriaticRelief(heightM: number, slope: number): [number, number, number] {
  // Warm Dalmatian pebble/limestone beach near waterline
  if (heightM < 2.6 && slope < 0.48) {
    return [toLinear(218), toLinear(208), toLinear(182)];
  }
  // Mediterranean Aleppo pine / olive maquis slopes transitioning to pale karst ridges
  const altMix = smoothstep(4, 92, heightM);
  const karstExposure = smoothstep(0.28, 0.72, slope) * 0.85 + smoothstep(42, 118, heightM) * 0.65;
  const scrub: [number, number, number] = [
    toLinear(70) + (toLinear(94) - toLinear(70)) * altMix,
    toLinear(104) + (toLinear(108) - toLinear(104)) * altMix,
    toLinear(62) + (toLinear(66) - toLinear(62)) * altMix,
  ];
  const limestone: [number, number, number] = [
    toLinear(168),
    toLinear(163),
    toLinear(150),
  ];
  const mixAmt = clamp(karstExposure, 0, 1);
  return [
    scrub[0] + (limestone[0] - scrub[0]) * mixAmt,
    scrub[1] + (limestone[1] - scrub[1]) * mixAmt,
    scrub[2] + (limestone[2] - scrub[2]) * mixAmt,
  ];
}

/**
 * Generates deterministic 3D Adriatic coastal relief, limestone/pine vertex shading,
 * coastal trees/boulders, and Dalmatian harbor anchors aligned 1-to-1 with `CROATIA_COAST_DATA`.
 */
export function buildCroatiaTerrainData(
  fromHub: { lon: number; lat: number },
  toHub: { lon: number; lat: number },
  totalDistanceNm: number,
  sceneMetersPerNm = PASSAGE_NM_TO_WORLD_M,
  isSoftwareGl = false,
): CroatiaTerrainData {
  const frame = createCroatiaRouteFrame(fromHub, toHub, totalDistanceNm);
  const noise = new ImprovedNoise();
  const rng = mulberry32(20261128);

  const shorePolygons: CroatiaShorePolygon[] = [];
  const coastalPolys: SceneRingPolygon[] = [];

  for (const feature of CROATIA_COAST_DATA.features) {
    for (const poly of feature.geometry.coordinates) {
      if (!poly.length || poly[0].length < 3) continue;

      let minLon = Infinity;
      let maxLat = -Infinity;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;

      const sceneRings: Array<Array<[number, number]>> = [];
      const shoreRings: Array<Array<{ x: number; z: number }>> = [];

      for (const ring of poly) {
        const sRing: Array<[number, number]> = [];
        const pRing: Array<{ x: number; z: number }> = [];
        for (let i = 0; i < ring.length; i += 1) {
          const [lon, lat] = ring[i];
          if (lon < minLon) minLon = lon;
          if (lat > maxLat) maxLat = lat;
          const pt = croatiaPointToScene({ lon, lat }, frame, 0, 0, sceneMetersPerNm);
          if (i === 0 || i < ring.length - 1) {
            minX = Math.min(minX, pt.x);
            maxX = Math.max(maxX, pt.x);
            minZ = Math.min(minZ, pt.z);
            maxZ = Math.max(maxZ, pt.z);
          }
          sRing.push([pt.x, pt.z]);
          if (i < ring.length - 1) {
            pRing.push(pt);
          }
        }
        sceneRings.push(sRing);
        shoreRings.push(pRing);
      }

      shorePolygons.push({ rings: shoreRings });

      // All Adriatic littoral & island polygons lie south/west of inland Croatia
      const isCoastal = minLon < 18.65 && maxLat < 45.65;
      if (isCoastal) {
        coastalPolys.push({
          outer: sceneRings[0],
          holes: sceneRings.slice(1),
          minX,
          maxX,
          minZ,
          maxZ,
          isCoastal,
        });
      }
    }
  }

  const routeLenM = totalDistanceNm * sceneMetersPerNm;
  const corridorMinX = -2200;
  const corridorMaxX = routeLenM + 2200;
  const corridorMinZ = -3400;
  const corridorMaxZ = 3400;

  const posList: number[] = [];
  const colList: number[] = [];
  const idxList: number[] = [];
  const treeList: number[] = [];
  const rockList: number[] = [];
  let peakHeightM = 0;

  const evalNoiseHeight = (x: number, z: number, edgeDistM: number, isIsland: boolean): number => {
    if (edgeDistM <= 0) {
      // Strictly submerged below sea level and beach apron at & outside the shoreline (zero offshore bleed)
      return Math.max(-24, edgeDistM * 0.85 - 0.45);
    }
    const maxRiseM = isIsland ? 88 : 175;
    const inlandNorm = smoothstep(0, isIsland ? 120 : 240, edgeDistM);
    const coastalRamp = smoothstep(0, 42, edgeDistM);
    const broad = 0.5 + 0.5 * noise.noise(x * 0.0042 + 11.4, z * 0.0042 - 7.1, 1.3);
    const ridge = 1 - Math.abs(noise.noise(x * 0.011 - 4.2, z * 0.011 + 8.6, 3.7));
    const detail = 0.5 + 0.5 * noise.noise(x * 0.026 + 2.9, z * 0.026 - 5.4, 6.1);
    const hill =
      1.2 +
      maxRiseM *
        Math.pow(inlandNorm, 0.82) *
        (0.42 + 0.38 * broad + 0.28 * ridge * ridge + 0.12 * detail);
    return -0.45 + (hill + 0.45) * coastalRamp;
  };

  const maxTrees = isSoftwareGl ? 140 : 260;
  const maxRocks = isSoftwareGl ? 90 : 170;
  const maxTriangles = isSoftwareGl ? 14000 : 32000;
  const tileSizeM = 1100;

  for (const poly of coastalPolys) {
    if (
      poly.maxX < corridorMinX ||
      poly.minX > corridorMaxX ||
      poly.maxZ < corridorMinZ ||
      poly.minZ > corridorMaxZ
    ) {
      continue;
    }

    const spanX = Math.max(10, poly.maxX - poly.minX);
    const spanZ = Math.max(10, poly.maxZ - poly.minZ);
    const maxSpan = Math.max(spanX, spanZ);
    const isIsland = maxSpan < 1400;
    const pad = Math.min(24, maxSpan * 0.08);

    const clipMinX = Math.max(corridorMinX, poly.minX - pad);
    const clipMaxX = Math.min(corridorMaxX, poly.maxX + pad);
    const clipMinZ = Math.max(corridorMinZ, poly.minZ - pad);
    const clipMaxZ = Math.min(corridorMaxZ, poly.maxZ + pad);
    if (clipMaxX <= clipMinX || clipMaxZ <= clipMinZ) continue;

    const nxTiles = Math.max(1, Math.ceil((clipMaxX - clipMinX) / tileSizeM));
    const nzTiles = Math.max(1, Math.ceil((clipMaxZ - clipMinZ) / tileSizeM));
    const tileSpanX = (clipMaxX - clipMinX) / nxTiles;
    const tileSpanZ = (clipMaxZ - clipMinZ) / nzTiles;

    for (let tz = 0; tz < nzTiles; tz += 1) {
      for (let tx = 0; tx < nxTiles; tx += 1) {
        if (idxList.length / 3 >= maxTriangles) break;

        const x0 = clipMinX + tx * tileSpanX;
        const x1 = x0 + tileSpanX;
        const z0 = clipMinZ + tz * tileSpanZ;
        const z1 = z0 + tileSpanZ;

        // Quick reject ocean-only tiles far from polygon land & shoreline
        const cornerSamples = [
          signedDistanceToPolygonM(poly, x0, z0),
          signedDistanceToPolygonM(poly, x1, z0),
          signedDistanceToPolygonM(poly, x0, z1),
          signedDistanceToPolygonM(poly, x1, z1),
          signedDistanceToPolygonM(poly, (x0 + x1) * 0.5, (z0 + z1) * 0.5),
        ];
        const tileMaxD = Math.max(...cornerSamples);
        if (tileMaxD < -tileSpanX * 0.65 && tileMaxD < -tileSpanZ * 0.65) {
          // Verify no polygon ring vertex falls inside the tile before skipping
          const hasRingVertexInside = poly.outer.some(
            ([vx, vz]) => vx >= x0 - 40 && vx <= x1 + 40 && vz >= z0 - 40 && vz <= z1 + 40,
          );
          if (!hasRingVertexInside) continue;
        }

        const baseSteps = isSoftwareGl ? 18 : 26;
        const maxTileDim = Math.max(tileSpanX, tileSpanZ);
        const nx = clamp(
          Math.round((tileSpanX / maxTileDim) * baseSteps),
          isIsland ? 12 : 14,
          isSoftwareGl ? 20 : 28,
        );
        const nz = clamp(
          Math.round((tileSpanZ / maxTileDim) * baseSteps),
          isIsland ? 12 : 14,
          isSoftwareGl ? 20 : 28,
        );
        const stepX = (x1 - x0) / nx;
        const stepZ = (z1 - z0) / nz;

        const gridW = nx + 1;
        const gridH = nz + 1;
        const edgeField = new Float32Array(gridW * gridH);
        const heightField = new Float32Array(gridW * gridH);

        for (let iz = 0; iz <= nz; iz += 1) {
          const gz = z0 + iz * stepZ;
          for (let ix = 0; ix <= nx; ix += 1) {
            const gx = x0 + ix * stepX;
            const idx = iz * gridW + ix;
            const d = signedDistanceToPolygonM(poly, gx, gz);
            edgeField[idx] = d;
            const h = evalNoiseHeight(gx, gz, d, isIsland);
            heightField[idx] = h;
            if (h > peakHeightM) peakHeightM = h;
          }
        }

        const vertexIndexMap = new Int32Array(gridW * gridH).fill(-1);
        const ensureVertex = (ix: number, iz: number): number => {
          const gIdx = iz * gridW + ix;
          if (vertexIndexMap[gIdx] !== -1) return vertexIndexMap[gIdx];
          const gx = x0 + ix * stepX;
          const gz = z0 + iz * stepZ;
          const h = heightField[gIdx];

          const hL = heightField[iz * gridW + Math.max(0, ix - 1)];
          const hR = heightField[iz * gridW + Math.min(nx, ix + 1)];
          const hD = heightField[Math.max(0, iz - 1) * gridW + ix];
          const hU = heightField[Math.min(nz, iz + 1) * gridW + ix];
          const dx = (hR - hL) / Math.max(2, stepX * 2);
          const dz = (hU - hD) / Math.max(2, stepZ * 2);
          const slope = Math.hypot(dx, dz);

          const [r, g, b] = colorForAdriaticRelief(h, slope);
          const vIdx = posList.length / 3;
          posList.push(gx, h, gz);
          colList.push(r, g, b);
          vertexIndexMap[gIdx] = vIdx;
          return vIdx;
        };

        for (let iz = 0; iz < nz; iz += 1) {
          for (let ix = 0; ix < nx; ix += 1) {
            const i00 = iz * gridW + ix;
            const i10 = i00 + 1;
            const i01 = i00 + gridW;
            const i11 = i01 + 1;

            // Only emit quads that have at least one vertex inside the land polygon
            if (
              edgeField[i00] <= 0 &&
              edgeField[i10] <= 0 &&
              edgeField[i01] <= 0 &&
              edgeField[i11] <= 0
            ) {
              continue;
            }

            const v00 = ensureVertex(ix, iz);
            const v10 = ensureVertex(ix + 1, iz);
            const v01 = ensureVertex(ix, iz + 1);
            const v11 = ensureVertex(ix + 1, iz + 1);
            idxList.push(v00, v01, v10, v10, v01, v11);

            // Scatter Mediterranean pines/cypress and coastal karst rocks near visible route corridor
            const cx = x0 + (ix + 0.5) * stepX;
            const cz = z0 + (iz + 0.5) * stepZ;
            const distRoute = Math.abs(cz);
            if (distRoute < 2200 && edgeField[i00] > 6) {
              const h = heightField[i00];
              const slope = Math.abs(heightField[i10] - heightField[i00]) / Math.max(1, stepX);
              if (h > 3.2 && h < 72 && slope < 0.42 && treeList.length / 5 < maxTrees && rng() < 0.24) {
                treeList.push(
                  cx + (rng() - 0.5) * stepX * 0.6,
                  h,
                  cz + (rng() - 0.5) * stepZ * 0.6,
                  0.72 + rng() * 0.65,
                  rng() * Math.PI * 2,
                );
              } else if (
                edgeField[i00] < 24 &&
                h > 0.6 &&
                h < 18 &&
                rockList.length / 5 < maxRocks &&
                rng() < 0.16
              ) {
                rockList.push(
                  cx + (rng() - 0.5) * stepX * 0.5,
                  h,
                  cz + (rng() - 0.5) * stepZ * 0.5,
                  0.75 + rng() * 1.45,
                  rng() * Math.PI * 2,
                );
              }
            }
          }
        }
      }
    }
  }

  const ports: CroatiaPortAnchor[] = CROATIA_HARBOR_SPECS.map((spec) => {
    const waterScene = croatiaPointToScene({ lon: spec.lon, lat: spec.lat }, frame, 0, 0, sceneMetersPerNm);
    const nearest = findNearestCroatiaCoastPoint(spec.lon, spec.lat);
    const shoreScene = croatiaPointToScene({ lon: nearest.lon, lat: nearest.lat }, frame, 0, 0, sceneMetersPerNm);
    const dx = waterScene.x - shoreScene.x;
    const dz = waterScene.z - shoreScene.z;
    const len = Math.max(1e-4, Math.hypot(dx, dz));
    const waterDirX = dx / len;
    const waterDirZ = dz / len;
    // Harbor builders orient +X toward open water (`rotateY` where local +X aligns with (waterDirX, waterDirZ))
    const yawRad = Math.atan2(-waterDirZ, waterDirX);

    return {
      hubId: spec.id,
      name: spec.name,
      shoreX: shoreScene.x,
      shoreZ: shoreScene.z,
      waterDirX,
      waterDirZ,
      yawRad,
      coastClearanceM: len,
    };
  });

  return {
    positions: new Float32Array(posList),
    colors: new Float32Array(colList),
    indices: new Uint32Array(idxList),
    shorePolygons,
    trees: new Float32Array(treeList),
    rocks: new Float32Array(rockList),
    ports,
    triangleCount: Math.floor(idxList.length / 3),
    peakHeightM,
  };
}
