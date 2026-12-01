import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import {
  CROATIA_COAST_DATA,
  createCroatiaRouteFrame,
  croatiaPointToScene,
  croatiaRoutePositionToGeo,
  findNearestCroatiaCoastPoint,
  isKornatiBarrenZone,
} from './croatiaCoast.js';
import {
  getDalmatiaBeaches,
  getDalmatiaBuildings,
  getDalmatiaLighthouses,
  getDalmatiaPiers,
  sampleDalmatiaElevationM,
  sampleDalmatiaLandCover,
  sampleDalmatiaTreeFraction,
  type WorldCoverClass,
} from './dalmatiaPack';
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

export interface CroatiaSceneBuilding {
  x: number;
  y: number;
  z: number;
  widthM: number;
  depthM: number;
  yawRad: number;
  levels: number;
}

export interface CroatiaScenePier {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  widthM: number;
  kind: number;
}

export interface CroatiaSceneBeach {
  x: number;
  z: number;
  lengthM: number;
  yawRad: number;
}

export interface CroatiaSceneLighthouse {
  x: number;
  y: number;
  z: number;
  heightM: number;
}

export interface CroatiaTerrainData {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  shorePolygons: CroatiaShorePolygon[];
  /** Stride 6: [x, y, z, scale, rotY, species] where species: 0=pine, 1=cypress, 2=olive, 3=scrub */
  trees: Float32Array;
  rocks: Float32Array;
  /** Stride 6: [x1, y1, z1, x2, y2, z2] Dalmatian suhozidi dry-stone wall segments */
  walls: Float32Array;
  ports: CroatiaPortAnchor[];
  buildings: CroatiaSceneBuilding[];
  piers: CroatiaScenePier[];
  beaches: CroatiaSceneBeach[];
  lighthouses: CroatiaSceneLighthouse[];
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
  isBarrenKornati: boolean;
}

/** Waterfront shore anchors placed on real Dalmatian town quays/promenades so harbor landmarks align with OSM coastline. */
const CROATIA_HARBOR_SPECS = [
  { id: 'croatia-zadar', name: 'Zadar Riva & Sea Organ', lon: 15.221, lat: 44.116 },
  { id: 'croatia-kornati', name: 'Kornati Piškera Crown', lon: 15.326, lat: 43.784 },
  { id: 'croatia-sibenik', name: 'Šibenik St. Nicholas Channel', lon: 15.844, lat: 43.722 },
  { id: 'croatia-split', name: 'Split Diocletian Riva', lon: 16.439, lat: 43.505 },
  { id: 'croatia-hvar', name: 'Hvar & Fortica Harbor', lon: 16.442, lat: 43.171 },
  { id: 'croatia-korcula', name: 'Korčula Old Town Ramparts', lon: 17.136, lat: 42.961 },
  { id: 'croatia-dubrovnik', name: 'Dubrovnik Old Port & Walls', lon: 18.111, lat: 42.64 },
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

function lerpRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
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

/**
 * Real-data driven Adriatic waterline & coastal biome coloring:
 * - 0..0.45 m: Dark wet tidal limestone & damp pebbles (#615a52)
 * - 0.45..2.8 m: Bleached pale karst splash band (#ece5d3)
 * - > 2.8 m: ESA WorldCover 10m v200 driven limestone / Aleppo forest / maquis / olive terraces / urban stone
 */
function colorForAdriaticRelief(
  heightM: number,
  slope: number,
  x: number,
  z: number,
  landCover: WorldCoverClass,
  vegFrac: number,
  isBarrenKornati: boolean,
  noise: ImprovedNoise,
): [number, number, number] {
  const nBroad = 0.5 + 0.5 * noise.noise(x * 0.0055 + 3.1, heightM * 0.025, z * 0.0055 - 1.7);
  const nKarst = 0.5 + 0.5 * noise.noise(x * 0.019 - 6.4, heightM * 0.055 + 1.2, z * 0.019 + 4.3);
  const strata = clamp(nBroad * 0.58 + nKarst * 0.42, 0, 1);
  const paleLime: [number, number, number] = [
    toLinear(178) * (0.90 + 0.10 * strata),
    toLinear(171) * (0.90 + 0.10 * strata),
    toLinear(154) * (0.90 + 0.10 * strata),
  ];
  const weatheredLime: [number, number, number] = [toLinear(122), toLinear(117), toLinear(106)];
  const rockMix = smoothstep(0.16, 0.84, strata * 0.56 + slope * 0.58);
  const limestone = lerpRgb(paleLime, weatheredLime, rockMix);

  // 1. Dark wet tidal waterline strip right at sea level (0 .. 0.46 m)
  const wetBand: [number, number, number] = [toLinear(62), toLinear(58), toLinear(51)];
  const splashShelf: [number, number, number] = [toLinear(182), toLinear(175), toLinear(156)];
  if (heightM <= 0.46) {
    return lerpRgb(wetBand, splashShelf, smoothstep(0.05, 0.46, heightM));
  }
  // 2. Bleached pale limestone splash-zone band (0.46 .. 1.65 m)
  if (heightM < 1.65 && slope < 0.60) {
    const wash = smoothstep(0.46, 1.65, heightM);
    return lerpRgb(splashShelf, limestone, wash * 0.72);
  }

  // 3. Kornati or ESA WorldCover bare karst stays sun-bleached limestone + dry Mediterranean grass seams
  if (isBarrenKornati || landCover === 60) {
    const dryGrassAmt =
      (1 - smoothstep(0.24, 0.55, slope)) *
      smoothstep(2.0, 14, heightM) *
      (1 - smoothstep(32, 74, heightM)) *
      (0.24 + 0.22 * nKarst);
    const dryGrass: [number, number, number] = [toLinear(142), toLinear(134), toLinear(98)];
    return lerpRgb(limestone, dryGrass, dryGrassAmt);
  }

  // 4. Built-up Old Towns (WorldCover 50): warm Dalmatian limestone pavement
  if (landCover === 50) {
    const townStone: [number, number, number] = [toLinear(162), toLinear(152), toLinear(136)];
    const cliffBlend = smoothstep(0.38, 0.68, slope);
    return lerpRgb(townStone, limestone, cliffBlend * 0.82);
  }

  // Terra rossa pocket noise in gentle coastal hollows
  const terraNoise = 0.5 + 0.5 * noise.noise(x * 0.015 + 4.1, z * 0.015 - 3.3, 5.2);
  const terraBoost = landCover === 40 ? 0.48 : 0.30;
  const terraMask = (1 - smoothstep(0.14, 0.36, slope)) * smoothstep(0.58, 0.86, terraNoise) * terraBoost;
  const terraRossa: [number, number, number] = [toLinear(128), toLinear(78), toLinear(54)];

  // Vegetation tint calibrated by real ESA WorldCover class + canopy density fraction
  let baseGreen: [number, number, number];
  let coverWeight: number;
  if (landCover === 10) {
    // Deep Adriatic Aleppo pine woodland
    baseGreen = [toLinear(26), toLinear(56), toLinear(22)];
    coverWeight = 0.90 + vegFrac * 0.08;
  } else if (landCover === 40) {
    // Silvery-green olive groves & coastal terraces
    baseGreen = [toLinear(76), toLinear(94), toLinear(52)];
    coverWeight = 0.78 + vegFrac * 0.16;
  } else if (landCover === 30) {
    // Dry coastal meadow / garigue
    baseGreen = [toLinear(92), toLinear(98), toLinear(56)];
    coverWeight = 0.66;
  } else {
    // Coastal maquis shrubland (20) or coastal fringe
    baseGreen = [toLinear(44), toLinear(70), toLinear(32)];
    coverWeight = 0.78 + vegFrac * 0.18;
  }

  const vegMask =
    (1 - smoothstep(0.34, 0.66, slope)) *
    smoothstep(1.0, 2.8, heightM) *
    (1 - smoothstep(82, 175, heightM)) *
    clamp(coverWeight, 0.54, 0.96);

  const vegetated = lerpRgb(limestone, baseGreen, vegMask);
  return lerpRgb(vegetated, terraRossa, terraMask);
}

/**
 * Generates deterministic 3D Adriatic coastal relief fused from Copernicus DEM GLO-30,
 * ESA WorldCover 10m v200 biome masks, and OpenStreetMap buildings/piers/beaches/lighthouses.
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
      let maxLon = -Infinity;
      let minLat = Infinity;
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
          if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat;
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
        const cLon = 0.5 * (minLon + maxLon);
        const cLat = 0.5 * (minLat + maxLat);
        coastalPolys.push({
          outer: sceneRings[0],
          holes: sceneRings.slice(1),
          minX,
          maxX,
          minZ,
          maxZ,
          isCoastal,
          isBarrenKornati: isKornatiBarrenZone(cLon, cLat),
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
  const wallList: number[] = [];
  let peakHeightM = 0;

  const evalRealHeight = (
    x: number,
    z: number,
    geoLon: number,
    geoLat: number,
    edgeDistM: number,
    isIsland: boolean,
    isBarrenKornati: boolean,
  ): number => {
    if (edgeDistM <= 0) {
      return Math.max(-24, edgeDistM * 0.85 - 0.45);
    }

    const realDemM = sampleDalmatiaElevationM(geoLon, geoLat);
    // Visually compress high coastal Dinaric ridges so channel-scale peaks read naturally in [40..205 m]
    const demScaled = realDemM !== null ? 195 * Math.tanh(Math.max(0, realDemM) / 350) : null;

    // Multi-scale karst ridge + limestone crag detail (eliminates smooth domes & periodic stripes)
    const warpX = x + noise.noise(x * 0.0028, z * 0.0028, 2.3) * 48;
    const warpZ = z + noise.noise(x * 0.0028 + 11.7, z * 0.0028 - 8.4, 4.1) * 48;
    const ridge1 = Math.pow(1 - Math.abs(noise.noise(warpX * 0.0045, warpZ * 0.0045, 3.2)), 2);
    const ridge2 = Math.pow(1 - Math.abs(noise.noise(warpX * 0.013 + 7.1, warpZ * 0.013 - 2.9, 7.6)), 2);
    const karstSpine = (ridge1 * 0.65 + ridge2 * 0.35) * smoothstep(2.5, 34, edgeDistM);

    const microKarst =
      ((0.5 + 0.5 * noise.noise(x * 0.024 + 2.9, z * 0.024 - 5.4, 6.1)) * 0.5 + ridge2 * 0.5) *
      smoothstep(1.5, 24, edgeDistM) *
      (isBarrenKornati ? 7.5 : 11.5);

    if (isBarrenKornati) {
      const u = x * 0.82 - z * 0.57;
      const v = x * 0.57 + z * 0.82;
      const inlandNorm = smoothstep(0, 44, edgeDistM);
      const coastalCrown = smoothstep(0, 8.5, edgeDistM);
      // Natural NW-SE Dinaric geological ridge warp (aperiodic ridged noise instead of sine stripes)
      const foldRidge = Math.pow(1 - Math.abs(noise.noise(u * 0.0032, v * 0.014, 1.8)), 1.6);
      const synth = 2.2 + 52 * Math.pow(inlandNorm, 0.76) * (0.48 + 0.46 * foldRidge);
      const target = demScaled !== null ? demScaled * 0.72 + synth * 0.28 + microKarst : synth + karstSpine * 8;
      return -0.4 + (Math.max(1.2, target) + 0.4) * coastalCrown;
    }

    const maxRiseM = isIsland ? 96 : 182;
    const inlandNorm = smoothstep(0, isIsland ? 95 : 195, edgeDistM);
    const coastalRamp = smoothstep(0, 8.5, edgeDistM);
    const broad = 0.5 + 0.5 * noise.noise(warpX * 0.0038 + 11.4, warpZ * 0.0038 - 7.1, 1.3);
    const fallbackHill =
      1.6 + maxRiseM * Math.pow(inlandNorm, 0.80) * (0.42 + 0.34 * broad + 0.28 * karstSpine);
    const target =
      demScaled !== null && demScaled > 0.5
        ? Math.max(1.1, demScaled * smoothstep(0, 12, edgeDistM) + microKarst * 0.72 + karstSpine * 10)
        : fallbackHill + microKarst;
    return -0.45 + (Math.min(205, target) + 0.45) * coastalRamp;
  };

  const maxTrees = isSoftwareGl ? 140 : 4800;
  const maxRocks = isSoftwareGl ? 90 : 950;
  const maxWalls = isSoftwareGl ? 40 : 220;
  const maxTriangles = isSoftwareGl ? 13800 : 31800;
  const tileSizeM = 1100;

  const prioritizedPolys = coastalPolys
    .filter(
      (poly) =>
        poly.maxX >= corridorMinX &&
        poly.minX <= corridorMaxX &&
        poly.maxZ >= corridorMinZ &&
        poly.minZ <= corridorMaxZ,
    )
    .sort((a, b) => {
      const distA =
        (a.maxZ < 0 ? -a.maxZ : a.minZ > 0 ? a.minZ : 0) +
        (a.maxX < 0 ? -a.maxX : a.minX > routeLenM ? a.minX - routeLenM : 0) * 0.4;
      const distB =
        (b.maxZ < 0 ? -b.maxZ : b.minZ > 0 ? b.minZ : 0) +
        (b.maxX < 0 ? -b.maxX : b.minX > routeLenM ? b.minX - routeLenM : 0) * 0.4;
      return distA - distB;
    });

  // Helper to match terrain mesh elevation at any route-local (x, z) for props/buildings placement
  const sampleRouteTerrainY = (x: number, z: number): number => {
    const geo = croatiaRoutePositionToGeo(frame, x / sceneMetersPerNm, -z / sceneMetersPerNm);
    let bestEdge = -Infinity;
    let isBarren = false;
    let isIsl = true;
    for (const poly of coastalPolys) {
      if (x < poly.minX - 2 || x > poly.maxX + 2 || z < poly.minZ - 2 || z > poly.maxZ + 2) continue;
      const sd = signedDistanceToPolygonM(poly, x, z);
      if (sd > bestEdge) {
        bestEdge = sd;
        isBarren = poly.isBarrenKornati;
        isIsl = Math.max(poly.maxX - poly.minX, poly.maxZ - poly.minZ) < 1400;
      }
    }
    if (bestEdge <= 0) return 0.9;
    return evalRealHeight(x, z, geo.lon, geo.lat, bestEdge, isIsl, isBarren);
  };

  for (const poly of prioritizedPolys) {
    if (idxList.length / 3 >= maxTriangles) break;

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

    const polyTileSize = isIsland ? 900 : tileSizeM;
    const nxTiles = Math.max(1, Math.ceil((clipMaxX - clipMinX) / polyTileSize));
    const nzTiles = Math.max(1, Math.ceil((clipMaxZ - clipMinZ) / polyTileSize));
    const tileSpanX = (clipMaxX - clipMinX) / nxTiles;
    const tileSpanZ = (clipMaxZ - clipMinZ) / nzTiles;

    for (let tz = 0; tz < nzTiles; tz += 1) {
      for (let tx = 0; tx < nxTiles; tx += 1) {
        if (idxList.length / 3 >= maxTriangles) break;

        const x0 = clipMinX + tx * tileSpanX;
        const x1 = x0 + tileSpanX;
        const z0 = clipMinZ + tz * tileSpanZ;
        const z1 = z0 + tileSpanZ;

        const cornerSamples = [
          signedDistanceToPolygonM(poly, x0, z0),
          signedDistanceToPolygonM(poly, x1, z0),
          signedDistanceToPolygonM(poly, x0, z1),
          signedDistanceToPolygonM(poly, x1, z1),
          signedDistanceToPolygonM(poly, (x0 + x1) * 0.5, (z0 + z1) * 0.5),
        ];
        const tileMaxD = Math.max(...cornerSamples);
        if (tileMaxD < -tileSpanX * 0.65 && tileMaxD < -tileSpanZ * 0.65) {
          const hasRingVertexInside = poly.outer.some(
            ([vx, vz]) => vx >= x0 - 40 && vx <= x1 + 40 && vz >= z0 - 40 && vz <= z1 + 40,
          );
          if (!hasRingVertexInside) continue;
        }

        const tileDistZ = Math.max(0, z0 > 0 ? z0 : z1 < 0 ? -z1 : 0);
        const farScale = tileDistZ > 1200 ? 0.55 : 1.0;
        const baseSteps = Math.max(8, Math.round((isSoftwareGl ? 16 : 24) * farScale));
        const maxTileDim = Math.max(tileSpanX, tileSpanZ);
        const nx = clamp(
          Math.round((tileSpanX / maxTileDim) * baseSteps),
          isIsland ? 10 : 8,
          isSoftwareGl ? 18 : 26,
        );
        const nz = clamp(
          Math.round((tileSpanZ / maxTileDim) * baseSteps),
          isIsland ? 10 : 8,
          isSoftwareGl ? 18 : 26,
        );
        const stepX = (x1 - x0) / nx;
        const stepZ = (z1 - z0) / nz;

        const gridW = nx + 1;
        const gridH = nz + 1;
        const edgeField = new Float32Array(gridW * gridH);
        const heightField = new Float32Array(gridW * gridH);
        const lcField = new Uint8Array(gridW * gridH);
        const vegField = new Float32Array(gridW * gridH);

        for (let iz = 0; iz <= nz; iz += 1) {
          const gz = z0 + iz * stepZ;
          const zNm = -gz / sceneMetersPerNm;
          for (let ix = 0; ix <= nx; ix += 1) {
            const gx = x0 + ix * stepX;
            const xNm = gx / sceneMetersPerNm;
            const idx = iz * gridW + ix;
            const d = signedDistanceToPolygonM(poly, gx, gz);
            edgeField[idx] = d;
            const geo = croatiaRoutePositionToGeo(frame, xNm, zNm);
            lcField[idx] = sampleDalmatiaLandCover(geo.lon, geo.lat);
            vegField[idx] = sampleDalmatiaTreeFraction(geo.lon, geo.lat);
            const h = evalRealHeight(
              gx,
              gz,
              geo.lon,
              geo.lat,
              d,
              isIsland,
              poly.isBarrenKornati,
            );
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

          const [r, g, b] = colorForAdriaticRelief(
            h,
            slope,
            gx,
            gz,
            lcField[gIdx] as WorldCoverClass,
            vegField[gIdx],
            poly.isBarrenKornati,
            noise,
          );
          const vIdx = posList.length / 3;
          posList.push(gx, h, gz);
          colList.push(r, g, b);
          vertexIndexMap[gIdx] = vIdx;
          return vIdx;
        };

        const perTileTreeCap = isSoftwareGl ? Math.max(5, Math.floor(maxTrees / 12)) : 44;
        const perTileRockCap = isSoftwareGl ? Math.max(4, Math.floor(maxRocks / 10)) : 14;
        const perTileWallCap = isSoftwareGl ? Math.max(4, Math.floor(maxWalls / 5)) : 12;
        let tileTrees = 0;
        let tileRocks = 0;
        let tileWalls = 0;

        for (let iz = 0; iz < nz; iz += 1) {
          for (let ix = 0; ix < nx; ix += 1) {
            if (idxList.length / 3 + 2 > maxTriangles) break;

            const i00 = iz * gridW + ix;
            const i10 = i00 + 1;
            const i01 = i00 + gridW;
            const i11 = i01 + 1;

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

            const cx = x0 + (ix + 0.5) * stepX;
            const cz = z0 + (iz + 0.5) * stepZ;
            const distRoute = Math.abs(cz);
            const cellMaxEdge = Math.max(
              edgeField[i00],
              edgeField[i10],
              edgeField[i01],
              edgeField[i11],
            );
            if (distRoute < 2600 && cellMaxEdge > 1.5) {
              const cellH = Math.max(
                heightField[i00],
                heightField[i10],
                heightField[i01],
                heightField[i11],
              );
              const slope = Math.hypot(
                (heightField[i10] - heightField[i00]) / Math.max(1, stepX),
                (heightField[i01] - heightField[i00]) / Math.max(1, stepZ),
              );
              const lc = lcField[i00] as WorldCoverClass;
              const veg = vegField[i00];

              // Kornati outer islands remain treeless and get suhozid dry-stone wall courses instead
              if (poly.isBarrenKornati) {
                if (
                  cellH > 1.2 &&
                  cellH < 52 &&
                  slope < 0.58 &&
                  tileWalls < perTileWallCap &&
                  wallList.length / 6 < maxWalls &&
                  rng() < 0.34
                ) {
                  const angle = -0.61 + (rng() - 0.5) * 0.35;
                  const halfLen = 9 + rng() * 11;
                  const wx = cx + (rng() - 0.5) * stepX * 0.25;
                  const wz = cz + (rng() - 0.5) * stepZ * 0.25;
                  wallList.push(
                    wx - Math.cos(angle) * halfLen,
                    cellH * 0.88,
                    wz - Math.sin(angle) * halfLen,
                    wx + Math.cos(angle) * halfLen,
                    cellH * 0.88,
                    wz + Math.sin(angle) * halfLen,
                  );
                  tileWalls += 1;
                }
              } else if (
                lc !== 60 &&
                cellMaxEdge > 1.8 &&
                cellH > 1.1 &&
                cellH < 105 &&
                slope < 0.56 &&
                tileTrees < perTileTreeCap &&
                treeList.length / 6 < maxTrees
              ) {
                const spawnChance =
                  lc === 10
                    ? 0.68 + veg * 0.22
                    : lc === 40
                      ? 0.50
                      : lc === 20
                        ? 0.48 + veg * 0.18
                        : lc === 50
                          ? 0.18
                          : 0.28;
                if (rng() < spawnChance) {
                  const clusterCount = isSoftwareGl
                    ? 1
                    : lc === 10
                      ? 2 + Math.floor(rng() * 3)
                      : lc === 20 || lc === 40
                        ? 1 + Math.floor(rng() * 2)
                        : 1;
                  for (let cl = 0; cl < clusterCount; cl += 1) {
                    if (tileTrees >= perTileTreeCap || treeList.length / 6 >= maxTrees) break;
                    const roll = rng();
                    let species = 0;
                    if (lc === 10) {
                      species = roll < 0.60 ? 0 : roll < 0.86 ? 1 : 3;
                    } else if (lc === 40) {
                      species = roll < 0.72 ? 2 : roll < 0.88 ? 1 : 0;
                    } else if (lc === 50) {
                      species = roll < 0.58 ? 1 : 2;
                    } else {
                      species = roll < 0.34 ? 3 : roll < 0.68 ? 0 : roll < 0.86 ? 2 : 1;
                    }
                    const jitterX = (rng() - 0.5) * stepX * 0.85;
                    const jitterZ = (rng() - 0.5) * stepZ * 0.85;
                    treeList.push(
                      cx + jitterX,
                      Math.max(0.7, cellH * 0.96 - 0.15),
                      cz + jitterZ,
                      0.95 + rng() * 1.25,
                      rng() * Math.PI * 2,
                      species,
                    );
                    tileTrees += 1;
                  }
                }
              }

              // Shoreline limestone boulders right along the 0.3..4.2 m waterline splash band
              if (
                cellMaxEdge > 1.2 &&
                cellMaxEdge < 30 &&
                cellH > 0.25 &&
                cellH < 20 &&
                tileRocks < perTileRockCap &&
                rockList.length / 5 < maxRocks &&
                rng() < (isSoftwareGl ? 0.22 : 0.38)
              ) {
                rockList.push(
                  cx + (rng() - 0.5) * stepX * 0.65,
                  cellH * 0.92,
                  cz + (rng() - 0.5) * stepZ * 0.65,
                  0.8 + rng() * 1.65,
                  rng() * Math.PI * 2,
                );
                tileRocks += 1;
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

  // Transform real OSM buildings, piers, beaches, and lighthouses inside visible passage corridor
  const rotOsmYawToScene = (osmYaw: number): number => {
    const ux = Math.cos(osmYaw);
    const uy = Math.sin(osmYaw);
    const dx = ux * frame.forward.east + uy * frame.forward.north;
    const dz = -(ux * frame.left.east + uy * frame.left.north);
    return Math.atan2(-dz, dx);
  };

  const maxBlds = isSoftwareGl ? 680 : 1650;
  const buildings: CroatiaSceneBuilding[] = [];
  const occupiedHouseCells = new Set<string>();
  const houseCellM = 5.0;
  for (const b of getDalmatiaBuildings()) {
    if (buildings.length >= maxBlds) break;
    const pt = croatiaPointToScene({ lon: b.lon, lat: b.lat }, frame, 0, 0, sceneMetersPerNm);
    if (pt.x < corridorMinX || pt.x > corridorMaxX || pt.z < corridorMinZ || pt.z > corridorMaxZ) {
      continue;
    }
    const cellKey = `${Math.round(pt.x / houseCellM)}:${Math.round(pt.z / houseCellM)}`;
    if (occupiedHouseCells.has(cellKey)) continue;
    occupiedHouseCells.add(cellKey);
    const groundY = sampleRouteTerrainY(pt.x, pt.z);
    if (groundY < 0.75 || groundY > 36) continue;
    const gx1 = sampleRouteTerrainY(pt.x + 4, pt.z);
    const gx0 = sampleRouteTerrainY(pt.x - 4, pt.z);
    const gz1 = sampleRouteTerrainY(pt.x, pt.z + 4);
    const gz0 = sampleRouteTerrainY(pt.x, pt.z - 4);
    const bSlope = Math.hypot((gx1 - gx0) / 8, (gz1 - gz0) / 8);
    if (bSlope > 0.48) continue;
    buildings.push({
      x: pt.x,
      y: Math.max(0.85, groundY - 0.14),
      z: pt.z,
      widthM: clamp(b.widthM * 0.28, 2.4, 5.2),
      depthM: clamp(b.depthM * 0.28, 2.2, 4.6),
      yawRad: rotOsmYawToScene(b.yawRad),
      levels: Math.min(3, Math.max(1, b.levels)),
    });
  }

  const piers: CroatiaScenePier[] = [];
  for (const p of getDalmatiaPiers()) {
    const p1 = croatiaPointToScene({ lon: p.lon1, lat: p.lat1 }, frame, 0, 0, sceneMetersPerNm);
    const p2 = croatiaPointToScene({ lon: p.lon2, lat: p.lat2 }, frame, 0, 0, sceneMetersPerNm);
    const mx = (p1.x + p2.x) * 0.5;
    const mz = (p1.z + p2.z) * 0.5;
    if (mx < corridorMinX || mx > corridorMaxX || mz < corridorMinZ || mz > corridorMaxZ) {
      continue;
    }
    piers.push({
      x1: p1.x,
      z1: p1.z,
      x2: p2.x,
      z2: p2.z,
      widthM: clamp(p.widthM * 0.36, 1.4, 3.6),
      kind: p.kind,
    });
  }

  const beaches: CroatiaSceneBeach[] = [];
  for (const b of getDalmatiaBeaches()) {
    const pt = croatiaPointToScene({ lon: b.lon, lat: b.lat }, frame, 0, 0, sceneMetersPerNm);
    if (pt.x < corridorMinX || pt.x > corridorMaxX || pt.z < corridorMinZ || pt.z > corridorMaxZ) {
      continue;
    }
    beaches.push({
      x: pt.x,
      z: pt.z,
      lengthM: clamp(b.lengthM * 0.14, 5.5, 24),
      yawRad: rotOsmYawToScene(b.yawRad),
    });
  }

  const lighthouses: CroatiaSceneLighthouse[] = [];
  for (const lh of getDalmatiaLighthouses()) {
    const pt = croatiaPointToScene({ lon: lh.lon, lat: lh.lat }, frame, 0, 0, sceneMetersPerNm);
    if (pt.x < corridorMinX || pt.x > corridorMaxX || pt.z < corridorMinZ || pt.z > corridorMaxZ) {
      continue;
    }
    lighthouses.push({
      x: pt.x,
      y: Math.max(0.8, sampleRouteTerrainY(pt.x, pt.z)),
      z: pt.z,
      heightM: lh.heightM,
    });
  }

  return {
    positions: new Float32Array(posList),
    colors: new Float32Array(colList),
    indices: new Uint32Array(idxList),
    shorePolygons,
    trees: new Float32Array(treeList),
    rocks: new Float32Array(rockList),
    walls: new Float32Array(wallList),
    ports,
    buildings,
    piers,
    beaches,
    lighthouses,
    triangleCount: Math.floor(idxList.length / 3),
    peakHeightM,
  };
}
