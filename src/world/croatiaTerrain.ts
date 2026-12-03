import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import {
  CROATIA_COAST_DATA,
  createCroatiaRouteFrame,
  croatiaContainsLand,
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
  isInsideSibenikHighResPack,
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
  vegMask: Float32Array;
  barrenMask: Float32Array;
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
  isMainland: boolean;
  isBarrenKornati: boolean;
}

/** Waterfront shore anchors placed on real Dalmatian town quays/promenades so harbor landmarks align with OSM coastline. */
const CROATIA_HARBOR_SPECS = [
  { id: 'croatia-zadar', name: 'Zadar Riva & Sea Organ', lon: 15.221, lat: 44.116 },
  { id: 'croatia-kornati', name: 'Kornati Piškera Crown', lon: 15.326, lat: 43.784 },
  { id: 'croatia-sibenik', name: 'Šibenik St. Nicholas Channel', lon: 15.8515, lat: 43.7222 },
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

  // 3. Kornati outer islands stay sun-bleached bare limestone + dry Mediterranean grass seams;
  // non-Kornati WorldCover 60 coastal slopes stay green with coastal maquis unless near-vertical cliff
  const kornatiGrassOrBare = isBarrenKornati || (landCover === 60 && (slope >= 0.72 || heightM >= 120));
  if (kornatiGrassOrBare) {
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
  const terraBoost = landCover === 40 ? 0.46 : 0.26;
  const terraMask = (1 - smoothstep(0.14, 0.36, slope)) * smoothstep(0.58, 0.86, terraNoise) * terraBoost;
  const terraRossa: [number, number, number] = [toLinear(128), toLinear(78), toLinear(54)];

  // Vegetation tint calibrated by real ESA WorldCover class + organic FBM maquis continuity
  let baseGreen: [number, number, number];
  let coverWeight: number;
  if (landCover === 10) {
    // Deep Adriatic Aleppo pine woodland
    baseGreen = [toLinear(22), toLinear(56), toLinear(18)];
    coverWeight = 0.94 + vegFrac * 0.05;
  } else if (landCover === 40) {
    // Silvery-green olive groves & coastal terraces
    baseGreen = [toLinear(68), toLinear(90), toLinear(44)];
    coverWeight = 0.86 + vegFrac * 0.12;
  } else if (landCover === 30) {
    // Dry coastal meadow / garigue
    baseGreen = [toLinear(82), toLinear(94), toLinear(48)];
    coverWeight = 0.78;
  } else if (landCover === 60) {
    // Non-Kornati coastal karst slopes mixed richly with maquis & scrub
    baseGreen = [toLinear(36), toLinear(66), toLinear(26)];
    coverWeight = 0.72 + 0.24 * nBroad;
  } else {
    // Coastal maquis shrubland (20) or coastal fringe (80)
    baseGreen = [toLinear(32), toLinear(64), toLinear(24)];
    coverWeight = 0.88 + vegFrac * 0.10;
  }

  const vegMask =
    (1 - smoothstep(0.46, 0.78, slope)) *
    smoothstep(1.0, 2.5, heightM) *
    (1 - smoothstep(98, 190, heightM)) *
    clamp(coverWeight, 0.65, 0.97);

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
        const geoSpanDeg = Math.max(maxLon - minLon, maxLat - minLat);
        const isMainland = geoSpanDeg > 1.35 || sceneRings[0].length >= 900;
        coastalPolys.push({
          outer: sceneRings[0],
          holes: sceneRings.slice(1),
          minX,
          maxX,
          minZ,
          maxZ,
          isCoastal,
          isMainland,
          isBarrenKornati: isKornatiBarrenZone(cLon, cLat),
        });
      }
    }
  }

  const routeLenM = totalDistanceNm * sceneMetersPerNm;
  const corridorPadX = routeLenM > 4200 ? 1500 : 1900;
  const corridorHalfZ = routeLenM > 4200 ? 2350 : 2850;
  const corridorMinX = -corridorPadX;
  const corridorMaxX = routeLenM + corridorPadX;
  const corridorMinZ = -corridorHalfZ;
  const corridorMaxZ = corridorHalfZ;

  const posList: number[] = [];
  const colList: number[] = [];
  const vegMaskList: number[] = [];
  const barrenMaskList: number[] = [];
  const idxList: number[] = [];
  const treeList: number[] = [];
  const rockList: number[] = [];
  const wallList: number[] = [];
  let peakHeightM = 0;

  // Peak-preserving DEM sampler so narrow Dalmatian island spines (~500-1500m wide)
  // are not washed down toward sea level by coarse pixel footprints.
  const samplePeakPreservingDemM = (lon: number, lat: number, isIsland: boolean): number | null => {
    const c = sampleDalmatiaElevationM(lon, lat);
    if (c === null) return null;
    if (!isIsland) return c;
    const isHiRes = isInsideSibenikHighResPack(lon, lat);
    const dLon = isHiRes ? 0.0022 : 0.0055;
    const dLat = isHiRes ? 0.0018 : 0.0042;
    const n1 = sampleDalmatiaElevationM(lon + dLon, lat) ?? c;
    const n2 = sampleDalmatiaElevationM(lon - dLon, lat) ?? c;
    const n3 = sampleDalmatiaElevationM(lon, lat + dLat) ?? c;
    const n4 = sampleDalmatiaElevationM(lon, lat - dLat) ?? c;
    const localMax = Math.max(c, n1, n2, n3, n4);
    return isHiRes ? c * 0.68 + localMax * 0.32 : c * 0.56 + localMax * 0.44;
  };

  const evalRealHeight = (
    x: number,
    z: number,
    geoLon: number,
    geoLat: number,
    edgeDistM: number,
    isIsland: boolean,
    isBarrenKornati: boolean,
  ): number => {
    // Keep vertices strictly outside (and within 0.12m boundary precision margin) below y=0
    if (edgeDistM <= 0.12) {
      return Math.max(-2.4, edgeDistM * 0.22 - 0.04);
    }

    const realDemM = samplePeakPreservingDemM(geoLon, geoLat, isIsland);
    const demScaled =
      realDemM !== null
        ? (isIsland ? 124 : 132) * Math.tanh(Math.max(0, realDemM) / 920)
        : null;

    // Multi-scale Dinaric karst ridge + limestone crag detail
    const warpX = x + noise.noise(x * 0.0032, z * 0.0032, 2.3) * 34;
    const warpZ = z + noise.noise(x * 0.0032 + 11.7, z * 0.0032 - 8.4, 4.1) * 34;
    const ridge1 = Math.pow(1 - Math.abs(noise.noise(warpX * 0.0052, warpZ * 0.0052, 3.2)), 1.9);
    const ridge2 = Math.pow(1 - Math.abs(noise.noise(warpX * 0.015 + 7.1, warpZ * 0.015 - 2.9, 7.6)), 2);
    const karstSpine = (ridge1 * 0.65 + ridge2 * 0.35) * smoothstep(4, 34, edgeDistM);

    const microKarst =
      ((0.5 + 0.5 * noise.noise(x * 0.026 + 2.9, z * 0.026 - 5.4, 6.1)) * 0.5 + ridge2 * 0.5) *
      smoothstep(2.5, 24, edgeDistM) *
      (isBarrenKornati ? 1.8 : 2.3);

    if (isBarrenKornati) {
      const u = x * 0.82 - z * 0.57;
      const v = x * 0.57 + z * 0.82;
      const inlandNorm = smoothstep(0.12, 32, edgeDistM);
      const coastalCrown = smoothstep(0.12, 7.5, edgeDistM);
      const foldRidge = Math.pow(1 - Math.abs(noise.noise(u * 0.0042, v * 0.018, 1.8)), 1.5);
      const demKornati = demScaled !== null ? Math.min(30, demScaled * 1.15) * smoothstep(0.12, 26, edgeDistM) : 0;
      const synth = 1.6 + 18 * Math.pow(inlandNorm, 0.78) * (0.48 + 0.52 * foldRidge);
      const target =
        demScaled !== null
          ? Math.max(1.4, demKornati * 0.65 + synth * 0.35 + microKarst)
          : synth + karstSpine * 2.8;
      return -0.04 + (Math.min(32, target) + 0.04) * coastalCrown;
    }

    const maxRiseM = isIsland ? 38 : 84;
    const inlandNorm = smoothstep(0.12, isIsland ? 26 : 104, edgeDistM);
    const coastalRamp = smoothstep(0.12, isIsland ? 6.0 : 8.5, edgeDistM);
    // Smooth continuous ridge rise from shore to interior crest so islands form rounded karst hogbacks instead of cliff-edged mesas
    const demCoastRamp = smoothstep(0.12, isIsland ? 14.0 : 32.0, edgeDistM);
    const broad = 0.5 + 0.5 * noise.noise(warpX * 0.0042 + 11.4, warpZ * 0.0042 - 7.1, 1.3);
    const shoreBluff = 0.7 + 1.2 * smoothstep(1.4, 14, edgeDistM);
    const fallbackHill =
      shoreBluff + maxRiseM * Math.pow(inlandNorm, 0.86) * (0.45 + 0.35 * broad + 0.24 * karstSpine);
    const target =
      demScaled !== null
        ? Math.max(
            shoreBluff + (isIsland ? 1.8 * Math.pow(inlandNorm, 0.85) : 0),
            shoreBluff * 0.5 + demScaled * demCoastRamp + microKarst * 0.7 + karstSpine * (isIsland ? 2.6 : 3.4),
          )
        : fallbackHill + microKarst;
    return -0.04 + (Math.min(138, target) + 0.04) * coastalRamp;
  };

  const maxTrees = isSoftwareGl ? 140 : 6400;
  const maxRocks = isSoftwareGl ? 90 : 950;
  const maxWalls = isSoftwareGl ? 40 : 220;
  const maxTriangles = isSoftwareGl ? 13800 : 31800;

  const corridorPolys = coastalPolys.filter(
    (poly) =>
      poly.maxX >= corridorMinX &&
      poly.minX <= corridorMaxX &&
      poly.maxZ >= corridorMinZ &&
      poly.minZ <= corridorMaxZ,
  );

  // Helper to match terrain mesh elevation at any route-local (x, z) for props/buildings placement
  const sampleRouteTerrainY = (x: number, z: number): number => {
    const geo = croatiaRoutePositionToGeo(frame, x / sceneMetersPerNm, -z / sceneMetersPerNm);
    let bestEdge = -Infinity;
    let isBarren = false;
    let isIsl = true;
    for (const poly of corridorPolys) {
      if (x < poly.minX - 2 || x > poly.maxX + 2 || z < poly.minZ - 2 || z > poly.maxZ + 2) continue;
      const sd = signedDistanceToPolygonM(poly, x, z);
      if (sd > bestEdge) {
        bestEdge = sd;
        isBarren = poly.isBarrenKornati;
        isIsl = !poly.isMainland;
      }
    }
    if (bestEdge <= 0) return 0.9;
    return evalRealHeight(x, z, geo.lon, geo.lat, bestEdge, isIsl, isBarren);
  };

  interface TileJob {
    poly: SceneRingPolygon;
    x0: number;
    x1: number;
    z0: number;
    z1: number;
    isIsland: boolean;
    isCoastTile: boolean;
    isDeepInland: boolean;
    distRoute: number;
    priority: number;
  }

  const tileJobs: TileJob[] = [];
  const sibChannelCenter = croatiaPointToScene(
    { lon: 15.868, lat: 43.732 },
    frame,
    0,
    0,
    sceneMetersPerNm,
  );
  const pushCoastJob = (
    poly: SceneRingPolygon,
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    isIsland: boolean,
    distRoute: number,
    tileMinD: number,
    isFineHarbor = false,
  ) => {
    const isDeepInland = poly.isMainland && tileMinD > 240;
    const isCoastTile = !isDeepInland;
    const dChannel = Math.hypot(
      0.5 * (x0 + x1) - sibChannelCenter.x,
      0.5 * (z0 + z1) - sibChannelCenter.z,
    );
    const priority = isDeepInland
      ? distRoute + 3600 + tileMinD * 0.6
      : distRoute + (poly.isMainland ? (dChannel < 220 ? 15 : 85) : 0);

    tileJobs.push({
      poly,
      x0,
      x1,
      z0,
      z1,
      isIsland,
      isCoastTile,
      isDeepInland,
      distRoute: isFineHarbor ? Math.min(distRoute, 400) : distRoute,
      priority,
    });
  };

  for (const poly of corridorPolys) {
    const spanX = Math.max(10, poly.maxX - poly.minX);
    const spanZ = Math.max(10, poly.maxZ - poly.minZ);
    const maxSpan = Math.max(spanX, spanZ);
    const isIsland = !poly.isMainland;
    const pad = Math.min(20, maxSpan * 0.10);

    const clipMinX = Math.max(corridorMinX, poly.minX - pad);
    const clipMaxX = Math.min(corridorMaxX, poly.maxX + pad);
    const clipMinZ = Math.max(corridorMinZ, poly.minZ - pad);
    const clipMaxZ = Math.min(corridorMaxZ, poly.maxZ + pad);
    if (clipMaxX <= clipMinX || clipMaxZ <= clipMinZ) continue;

    // Fine tiles for Croatian islands & mainland littoral so narrow bays, channels, and ridges resolve cleanly
    const polyTileSize = poly.isMainland ? 480 : maxSpan < 160 ? Math.max(85, maxSpan + 18) : 240;
    const nxTiles = Math.max(1, Math.ceil((clipMaxX - clipMinX) / polyTileSize));
    const nzTiles = Math.max(1, Math.ceil((clipMaxZ - clipMinZ) / polyTileSize));
    const tileSpanX = (clipMaxX - clipMinX) / nxTiles;
    const tileSpanZ = (clipMaxZ - clipMinZ) / nzTiles;

    for (let tz = 0; tz < nzTiles; tz += 1) {
      for (let tx = 0; tx < nxTiles; tx += 1) {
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
        const tileMinD = Math.min(...cornerSamples);
        if (tileMaxD < -tileSpanX * 0.65 && tileMaxD < -tileSpanZ * 0.65) {
          const hasRingVertexInside = poly.outer.some(
            ([vx, vz]) => vx >= x0 - 30 && vx <= x1 + 30 && vz >= z0 - 30 && vz <= z1 + 30,
          );
          if (!hasRingVertexInside) continue;
        }

        const dxRoute = x1 < 0 ? -x1 : x0 > routeLenM ? x0 - routeLenM : 0;
        const dzRoute = z1 < 0 ? -z1 : z0 > 0 ? z0 : 0;
        const distRoute = Math.hypot(dxRoute * 0.72, dzRoute);

        // Subdivide mainland coastline tiles overlapping Sibenik Bay / Kanal sv. Ante (~140m tiles)
        // so the ~200m channel, Jadrija spit, Mandalina peninsula, and Sibenik hills never bridge
        const centerGeo = croatiaRoutePositionToGeo(
          frame,
          (0.5 * (x0 + x1)) / sceneMetersPerNm,
          -(0.5 * (z0 + z1)) / sceneMetersPerNm,
        );
        const inSibenikChannelZone =
          poly.isMainland &&
          tileMinD < 90 &&
          tileMaxD > -140 &&
          centerGeo.lon >= 15.72 &&
          centerGeo.lon <= 15.96 &&
          centerGeo.lat >= 43.64 &&
          centerGeo.lat <= 43.78;

        if (inSibenikChannelZone && distRoute < 2200) {
          const subDiv = Math.hypot(
            0.5 * (x0 + x1) - sibChannelCenter.x,
            0.5 * (z0 + z1) - sibChannelCenter.z,
          ) < 320
            ? 4
            : 2;
          const subX = tileSpanX / subDiv;
          const subZ = tileSpanZ / subDiv;
          for (let sz = 0; sz < subDiv; sz += 1) {
            for (let sx = 0; sx < subDiv; sx += 1) {
              const sx0 = x0 + sx * subX;
              const sx1 = sx0 + subX;
              const sz0 = z0 + sz * subZ;
              const sz1 = sz0 + subZ;
              const sc = [
                signedDistanceToPolygonM(poly, sx0, sz0),
                signedDistanceToPolygonM(poly, sx1, sz0),
                signedDistanceToPolygonM(poly, sx0, sz1),
                signedDistanceToPolygonM(poly, sx1, sz1),
                signedDistanceToPolygonM(poly, (sx0 + sx1) * 0.5, (sz0 + sz1) * 0.5),
              ];
              const sMax = Math.max(...sc);
              const sMin = Math.min(...sc);
              if (sMax < -subX * 0.65 && sMax < -subZ * 0.65) {
                const hasV = poly.outer.some(
                  ([vx, vz]) => vx >= sx0 - 15 && vx <= sx1 + 15 && vz >= sz0 - 15 && vz <= sz1 + 15,
                );
                if (!hasV) continue;
              }
              const sDx = sx1 < 0 ? -sx1 : sx0 > routeLenM ? sx0 - routeLenM : 0;
              const sDz = sz1 < 0 ? -sz1 : sz0 > 0 ? sz0 : 0;
              pushCoastJob(
                poly,
                sx0,
                sx1,
                sz0,
                sz1,
                isIsland,
                Math.hypot(sDx * 0.72, sDz),
                sMin,
                subDiv >= 4,
              );
            }
          }
          continue;
        }

        pushCoastJob(poly, x0, x1, z0, z1, isIsland, distRoute, tileMinD);
      }
    }
  }

  tileJobs.sort((a, b) => a.priority - b.priority);
  const budgetMult = routeLenM > 5000 ? 1.55 : routeLenM > 2800 ? 1.25 : 1.0;

  for (const job of tileJobs) {
    if (idxList.length / 3 >= maxTriangles) break;

    const { poly, x0, x1, z0, z1, isIsland, isDeepInland, distRoute } = job;
    const tileSpanX = x1 - x0;
    const tileSpanZ = z1 - z0;
    const maxTileDim = Math.max(tileSpanX, tileSpanZ);

    let targetSteps: number;
    if (isDeepInland) {
      targetSteps = isSoftwareGl ? 6 : 7;
    } else if (isIsland) {
      const desiredStep = (distRoute < 650 ? 7.5 : distRoute < 1300 ? 11.5 : 17.5) * budgetMult;
      targetSteps = clamp(
        Math.ceil(maxTileDim / desiredStep),
        isSoftwareGl ? 6 : 10,
        isSoftwareGl ? 14 : 24,
      );
    } else {
      const desiredStep =
        (maxTileDim < 180 ? 7.5 : distRoute < 700 ? 12.0 : distRoute < 1400 ? 18.0 : 25.0) * budgetMult;
      targetSteps = clamp(
        Math.ceil(maxTileDim / desiredStep),
        isSoftwareGl ? 6 : 9,
        isSoftwareGl ? 14 : 24,
      );
    }

    const nx = clamp(
      Math.round((tileSpanX / maxTileDim) * targetSteps),
      isDeepInland ? 5 : 6,
      isSoftwareGl ? 14 : 24,
    );
    const nz = clamp(
      Math.round((tileSpanZ / maxTileDim) * targetSteps),
      isDeepInland ? 5 : 6,
      isSoftwareGl ? 14 : 24,
    );
    const stepX = tileSpanX / nx;
    const stepZ = tileSpanZ / nz;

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
        let d = signedDistanceToPolygonM(poly, gx, gz);
        const geo = croatiaRoutePositionToGeo(frame, xNm, zNm);
        if (d > 0 && d < 80 && !croatiaContainsLand(geo.lon, geo.lat)) {
          d = -0.25;
        }
        edgeField[idx] = d;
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

      const lc = lcField[gIdx] as WorldCoverClass;
      const vf = vegField[gIdx];
      const [r, g, b] = colorForAdriaticRelief(
        h,
        slope,
        gx,
        gz,
        lc,
        vf,
        poly.isBarrenKornati,
        noise,
      );
      let vPotential = 0.0;
      if (!poly.isBarrenKornati) {
        if (lc === 10) vPotential = 0.96;
        else if (lc === 20 || lc === 40) vPotential = 0.88;
        else if (lc === 30) vPotential = 0.78;
        else if (lc === 50) vPotential = 0.16;
        else if (lc === 60) vPotential = 0.72;
        else vPotential = 0.82;
      }
      const vIdx = posList.length / 3;
      posList.push(gx, h, gz);
      colList.push(r, g, b);
      vegMaskList.push(vPotential);
      barrenMaskList.push(poly.isBarrenKornati ? 1.0 : 0.0);
      vertexIndexMap[gIdx] = vIdx;
      return vIdx;
    };

    const perTileTreeCap = isSoftwareGl ? Math.max(5, Math.floor(maxTrees / 12)) : 56;
    const perTileRockCap = isSoftwareGl ? Math.max(4, Math.floor(maxRocks / 10)) : 14;
    const perTileWallCap = isSoftwareGl ? Math.max(4, Math.floor(maxWalls / 5)) : 12;
    let tileTrees = 0;
    let tileRocks = 0;
    let tileWalls = 0;

    const sampleCellBilinear = (field: Float32Array, wx: number, wz: number): number => {
      const u = clamp((wx - x0) / Math.max(1e-4, stepX), 0, nx);
      const v = clamp((wz - z0) / Math.max(1e-4, stepZ), 0, nz);
      const ix0 = Math.min(nx - 1, Math.floor(u));
      const iz0 = Math.min(nz - 1, Math.floor(v));
      const tx = u - ix0;
      const tz = v - iz0;
      const a = field[iz0 * gridW + ix0];
      const b = field[iz0 * gridW + ix0 + 1];
      const c = field[(iz0 + 1) * gridW + ix0];
      const d = field[(iz0 + 1) * gridW + ix0 + 1];
      return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
    };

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

        const cx = x0 + (ix + 0.5) * stepX;
        const cz = z0 + (iz + 0.5) * stepZ;
        // Guard narrow channels (e.g. Kanal sv. Ante, Prvic Luka, Muna) against bridging when corners straddle water
        if (
          Math.min(edgeField[i00], edgeField[i10], edgeField[i01], edgeField[i11]) > 0 &&
          Math.min(edgeField[i00], edgeField[i10], edgeField[i01], edgeField[i11]) < 24
        ) {
          const midGeo = croatiaRoutePositionToGeo(frame, cx / sceneMetersPerNm, -cz / sceneMetersPerNm);
          if (!croatiaContainsLand(midGeo.lon, midGeo.lat)) {
            continue;
          }
        }

        const v00 = ensureVertex(ix, iz);
        const v10 = ensureVertex(ix + 1, iz);
        const v01 = ensureVertex(ix, iz + 1);
        const v11 = ensureVertex(ix + 1, iz + 1);
        idxList.push(v00, v01, v10, v10, v01, v11);
        const cellMaxEdge = Math.max(
          edgeField[i00],
          edgeField[i10],
          edgeField[i01],
          edgeField[i11],
        );
        if (distRoute < 2200 && cellMaxEdge > 1.2) {
          const cellH = (heightField[i00] + heightField[i10] + heightField[i01] + heightField[i11]) * 0.25;
          const slope = Math.hypot(
            (heightField[i10] - heightField[i00]) / Math.max(1, stepX),
            (heightField[i01] - heightField[i00]) / Math.max(1, stepZ),
          );
          const lc = lcField[i00] as WorldCoverClass;
          const veg = vegField[i00];

          // Kornati outer islands remain treeless and get suhozid dry-stone wall courses instead
          if (poly.isBarrenKornati) {
            if (
              cellH > 1.0 &&
              cellH < 30 &&
              slope < 0.62 &&
              tileWalls < perTileWallCap &&
              wallList.length / 6 < maxWalls &&
              rng() < 0.34
            ) {
              const angle = -0.61 + (rng() - 0.5) * 0.35;
              const halfLen = 9 + rng() * 11;
              const wx = cx + (rng() - 0.5) * stepX * 0.25;
              const wz = cz + (rng() - 0.5) * stepZ * 0.25;
              const wy = sampleCellBilinear(heightField, wx, wz);
              if (wy > 0.9) {
                wallList.push(
                  wx - Math.cos(angle) * halfLen,
                  wy - 0.12,
                  wz - Math.sin(angle) * halfLen,
                  wx + Math.cos(angle) * halfLen,
                  wy - 0.12,
                  wz + Math.sin(angle) * halfLen,
                );
                tileWalls += 1;
              }
            }
          } else if (
            cellMaxEdge > 1.5 &&
            cellH > 0.9 &&
            cellH < 96 &&
            slope < 0.64 &&
            tileTrees < perTileTreeCap &&
            treeList.length / 6 < maxTrees
          ) {
            const spawnChance =
              lc === 10
                ? 0.86 + veg * 0.12
                : lc === 40
                  ? 0.64
                  : lc === 20
                    ? 0.66 + veg * 0.18
                    : lc === 50
                      ? 0.22
                      : lc === 60
                        ? 0.44
                        : 0.48;
            if (rng() < spawnChance) {
              const clusterCount = isSoftwareGl
                ? 1
                : lc === 10
                  ? 3 + Math.floor(rng() * 3)
                  : lc === 20 || lc === 40
                    ? 2 + Math.floor(rng() * 2)
                    : 1 + Math.floor(rng() * 2);
              for (let cl = 0; cl < clusterCount; cl += 1) {
                if (tileTrees >= perTileTreeCap || treeList.length / 6 >= maxTrees) break;
                const roll = rng();
                let species = 0;
                if (lc === 10) {
                  species = roll < 0.62 ? 0 : roll < 0.86 ? 1 : 3;
                } else if (lc === 40) {
                  species = roll < 0.72 ? 2 : roll < 0.88 ? 1 : 0;
                } else if (lc === 50) {
                  species = roll < 0.58 ? 1 : 2;
                } else {
                  species = roll < 0.30 ? 3 : roll < 0.74 ? 0 : roll < 0.90 ? 2 : 1;
                }
                const tx = cx + (rng() - 0.5) * stepX * 0.88;
                const tz = cz + (rng() - 0.5) * stepZ * 0.88;
                const tEdge = sampleCellBilinear(edgeField, tx, tz);
                const ty = sampleCellBilinear(heightField, tx, tz);
                if (tEdge <= 1.5 || ty < 1.25 || ty > 98) continue;
                const lowScale = 0.62 + 0.38 * smoothstep(1.25, 8.5, ty);
                treeList.push(
                  tx,
                  ty - 0.18,
                  tz,
                  (0.46 + rng() * 0.32) * lowScale,
                  rng() * Math.PI * 2,
                  species,
                );
                tileTrees += 1;
              }
            }
          }

          // Shoreline limestone boulders right along the 0.2..14 m waterline splash band
          if (
            cellMaxEdge > 1.0 &&
            cellMaxEdge < 28 &&
            cellH > 0.25 &&
            cellH < 14 &&
            tileRocks < perTileRockCap &&
            rockList.length / 5 < maxRocks &&
            rng() < (isSoftwareGl ? 0.22 : 0.38)
          ) {
            const rx = cx + (rng() - 0.5) * stepX * 0.65;
            const rz = cz + (rng() - 0.5) * stepZ * 0.65;
            const ry = sampleCellBilinear(heightField, rx, rz);
            if (ry > 0.2 && ry < 14) {
              rockList.push(
                rx,
                ry - 0.12,
                rz,
                0.75 + rng() * 1.25,
                rng() * Math.PI * 2,
              );
              tileRocks += 1;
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
  const osmTownZones = new Set<string>();
  const houseCellM = 5.0;
  const townZoneM = 20.0;

  // Sort OSM buildings by proximity to the active route corridor so mid-route towns (Sibenik, Vodice, Hvar, etc.) are never starved
  const candidateBuildings: Array<{
    distToRoute: number;
    pt: { x: number; z: number };
    b: ReturnType<typeof getDalmatiaBuildings>[number];
  }> = [];
  for (const b of getDalmatiaBuildings()) {
    const pt = croatiaPointToScene({ lon: b.lon, lat: b.lat }, frame, 0, 0, sceneMetersPerNm);
    if (pt.x < corridorMinX || pt.x > corridorMaxX || pt.z < corridorMinZ || pt.z > corridorMaxZ) {
      continue;
    }
    const dxR = pt.x < 0 ? -pt.x : pt.x > routeLenM ? pt.x - routeLenM : 0;
    candidateBuildings.push({ distToRoute: Math.hypot(dxR * 0.72, pt.z), pt, b });
  }
  candidateBuildings.sort((a, b) => a.distToRoute - b.distToRoute);

  for (const { pt, b } of candidateBuildings) {
    if (buildings.length >= maxBlds) break;
    const cellKey = `${Math.round(pt.x / houseCellM)}:${Math.round(pt.z / houseCellM)}`;
    if (occupiedHouseCells.has(cellKey)) continue;
    occupiedHouseCells.add(cellKey);
    const groundY = sampleRouteTerrainY(pt.x, pt.z);
    if (groundY < 0.75 || groundY > 54) continue;
    const gx1 = sampleRouteTerrainY(pt.x + 4, pt.z);
    const gx0 = sampleRouteTerrainY(pt.x - 4, pt.z);
    const gz1 = sampleRouteTerrainY(pt.x, pt.z + 4);
    const gz0 = sampleRouteTerrainY(pt.x, pt.z - 4);
    const bSlope = Math.hypot((gx1 - gx0) / 8, (gz1 - gz0) / 8);
    if (bSlope > 0.95) continue;
    osmTownZones.add(`${Math.round(pt.x / townZoneM)}:${Math.round(pt.z / townZoneM)}`);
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

  // Supplement ESA WorldCover built-up coastal settlements inside Sibenik-Zirje (Sibenik Old Town,
  // Vodice, Tribunj, Prvic Luka, Prvic Sepurine, Zlarin, Krapanj, Kaprije, Zirje Muna) where OSM was throttled
  if (buildings.length < maxBlds) {
    const wcRng = mulberry32(43735);
    const sibSettlementSpots = [
      // Sibenik Old Town waterfront & amphitheater slopes
      { lon: 15.889, lat: 43.7365, count: 36, spreadLon: 0.0045, spreadLat: 0.0035 },
      { lon: 15.893, lat: 43.734, count: 24, spreadLon: 0.0038, spreadLat: 0.003 },
      // Mandalina waterfront
      { lon: 15.888, lat: 43.7235, count: 14, spreadLon: 0.0025, spreadLat: 0.002 },
      // Vodice & Tribunj
      { lon: 15.777, lat: 43.758, count: 28, spreadLon: 0.005, spreadLat: 0.003 },
      { lon: 15.744, lat: 43.754, count: 16, spreadLon: 0.003, spreadLat: 0.0025 },
      // Zlarin, Prvic Sepurine, Prvic Luka, Krapanj, Kaprije, Zirje Muna
      { lon: 15.837, lat: 43.6945, count: 16, spreadLon: 0.0026, spreadLat: 0.0022 },
      { lon: 15.7875, lat: 43.7335, count: 14, spreadLon: 0.0022, spreadLat: 0.0018 },
      { lon: 15.7965, lat: 43.7245, count: 14, spreadLon: 0.0022, spreadLat: 0.0018 },
      { lon: 15.913, lat: 43.673, count: 14, spreadLon: 0.0022, spreadLat: 0.0018 },
      { lon: 15.7095, lat: 43.6955, count: 12, spreadLon: 0.002, spreadLat: 0.0018 },
      { lon: 15.6565, lat: 43.6585, count: 10, spreadLon: 0.002, spreadLat: 0.0018 },
    ];
    for (const spot of sibSettlementSpots) {
      for (let k = 0; k < spot.count && buildings.length < maxBlds; k += 1) {
        const lon = spot.lon + (wcRng() - 0.5) * spot.spreadLon;
        const lat = spot.lat + (wcRng() - 0.5) * spot.spreadLat;
        if (!croatiaContainsLand(lon, lat)) continue;
        const lc = sampleDalmatiaLandCover(lon, lat);
        if (lc !== 50 && lc !== 40 && lc !== 30) continue;
        const pt = croatiaPointToScene({ lon, lat }, frame, 0, 0, sceneMetersPerNm);
        if (pt.x < corridorMinX || pt.x > corridorMaxX || pt.z < corridorMinZ || pt.z > corridorMaxZ) {
          continue;
        }
        const zKey = `${Math.round(pt.x / townZoneM)}:${Math.round(pt.z / townZoneM)}`;
        if (osmTownZones.has(zKey)) continue;
        const cellKey = `${Math.round(pt.x / houseCellM)}:${Math.round(pt.z / houseCellM)}`;
        if (occupiedHouseCells.has(cellKey)) continue;
        occupiedHouseCells.add(cellKey);
        const groundY = sampleRouteTerrainY(pt.x, pt.z);
        if (groundY < 0.9 || groundY > 42) continue;
        const gx1 = sampleRouteTerrainY(pt.x + 3.5, pt.z);
        const gx0 = sampleRouteTerrainY(pt.x - 3.5, pt.z);
        const gz1 = sampleRouteTerrainY(pt.x, pt.z + 3.5);
        const gz0 = sampleRouteTerrainY(pt.x, pt.z - 3.5);
        const bSlope = Math.hypot((gx1 - gx0) / 7, (gz1 - gz0) / 7);
        if (bSlope > 0.78) continue;
        buildings.push({
          x: pt.x,
          y: Math.max(0.85, groundY - 0.14),
          z: pt.z,
          widthM: 2.6 + wcRng() * 1.8,
          depthM: 2.3 + wcRng() * 1.5,
          yawRad: rotOsmYawToScene(wcRng() * Math.PI),
          levels: lc === 50 ? 1 + Math.floor(wcRng() * 2.5) : 1 + Math.floor(wcRng() * 1.5),
        });
      }
    }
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
    vegMask: new Float32Array(vegMaskList),
    barrenMask: new Float32Array(barrenMaskList),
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
