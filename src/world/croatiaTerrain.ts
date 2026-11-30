import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import {
  CROATIA_COAST_DATA,
  createCroatiaRouteFrame,
  croatiaPointToScene,
  findNearestCroatiaCoastPoint,
  isKornatiBarrenZone,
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
  /** Stride 6: [x, y, z, scale, rotY, species] where species: 0=pine, 1=cypress, 2=olive, 3=scrub */
  trees: Float32Array;
  rocks: Float32Array;
  /** Stride 6: [x1, y1, z1, x2, y2, z2] Dalmatian suhozidi dry-stone wall segments */
  walls: Float32Array;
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
 * Dalmatian stone & flora palette:
 * - Pale horizontally bedded limestone (#e6dfd0 -> #b8b2a6)
 * - Subtle warm terra-rossa soil pockets on gentle terraces (#a86446)
 * - Olive-pine Mediterranean maquis (#455b3e -> #5d6e4a)
 * - Barren Kornati islands stay pale sun-bleached limestone + dry coastal grass (#c9bea4)
 */
function colorForAdriaticRelief(
  heightM: number,
  slope: number,
  x: number,
  z: number,
  isBarrenKornati: boolean,
  noise: ImprovedNoise,
): [number, number, number] {
  // Horizontal limestone geological bedding variation (12m macro beds so strata read cleanly at channel scale)
  const strata =
    0.5 +
    0.5 *
      Math.sin(
        heightM * 0.52 +
          noise.noise(x * 0.006, z * 0.006, 2.1) * 2.4,
      );
  const paleLime: [number, number, number] = [
    toLinear(234) * (0.86 + 0.14 * strata),
    toLinear(227) * (0.86 + 0.14 * strata),
    toLinear(210) * (0.86 + 0.14 * strata),
  ];
  const weatheredLime: [number, number, number] = [
    toLinear(166),
    toLinear(159),
    toLinear(146),
  ];
  const rockMix = smoothstep(0.14, 0.86, strata * 0.68 + slope * 0.48);
  const limestone: [number, number, number] = [
    paleLime[0] + (weatheredLime[0] - paleLime[0]) * rockMix,
    paleLime[1] + (weatheredLime[1] - paleLime[1]) * rockMix,
    paleLime[2] + (weatheredLime[2] - paleLime[2]) * rockMix,
  ];

  // Bright coastal limestone splash-zone shelf
  if (heightM < 3.2 && slope < 0.58) {
    const waveWash = smoothstep(0.0, 3.2, heightM);
    const brightShelf: [number, number, number] = [toLinear(238), toLinear(232), toLinear(216)];
    return [
      brightShelf[0] + (limestone[0] - brightShelf[0]) * waveWash * 0.55,
      brightShelf[1] + (limestone[1] - brightShelf[1]) * waveWash * 0.55,
      brightShelf[2] + (limestone[2] - brightShelf[2]) * waveWash * 0.55,
    ];
  }

  // Barren outer karst (Kornati): pale limestone ridges with sparse sun-baked dry grass
  if (isBarrenKornati) {
    const dryGrassAmt =
      (1 - smoothstep(0.24, 0.55, slope)) *
      smoothstep(2.5, 16, heightM) *
      (1 - smoothstep(32, 72, heightM)) *
      0.42;
    const dryGrass: [number, number, number] = [toLinear(192), toLinear(181), toLinear(145)];
    return [
      limestone[0] + (dryGrass[0] - limestone[0]) * dryGrassAmt,
      limestone[1] + (dryGrass[1] - limestone[1]) * dryGrassAmt,
      limestone[2] + (dryGrass[2] - limestone[2]) * dryGrassAmt,
    ];
  }

  // Terra rossa pocket noise on low-slope valleys
  const terraNoise = 0.5 + 0.5 * noise.noise(x * 0.015 + 4.1, z * 0.015 - 3.3, 5.2);
  const terraMask = (1 - smoothstep(0.12, 0.34, slope)) * smoothstep(0.62, 0.85, terraNoise) * 0.45;
  const terraRossa: [number, number, number] = [toLinear(168), toLinear(102), toLinear(72)];

  // Dalmatian pine / maquis cover on medium slopes below limestone summits
  const maquisCover =
    (1 - smoothstep(0.28, 0.66, slope)) *
    smoothstep(2.4, 12, heightM) *
    (1 - smoothstep(52, 128, heightM)) *
    0.84;
  const altMix = smoothstep(5, 85, heightM);
  const maquis: [number, number, number] = [
    toLinear(54) + (toLinear(86) - toLinear(54)) * altMix,
    toLinear(82) + (toLinear(102) - toLinear(82)) * altMix,
    toLinear(48) + (toLinear(64) - toLinear(48)) * altMix,
  ];

  const vegetated: [number, number, number] = [
    limestone[0] + (maquis[0] - limestone[0]) * maquisCover,
    limestone[1] + (maquis[1] - limestone[1]) * maquisCover,
    limestone[2] + (maquis[2] - limestone[2]) * maquisCover,
  ];

  return [
    vegetated[0] + (terraRossa[0] - vegetated[0]) * terraMask,
    vegetated[1] + (terraRossa[1] - vegetated[1]) * terraMask,
    vegetated[2] + (terraRossa[2] - vegetated[2]) * terraMask,
  ];
}

/**
 * Generates deterministic 3D Adriatic coastal relief, horizontally banded pale limestone,
 * treeless Kornati karst ridges + dry-stone suhozidi walls, multi-species foliage, and 7 harbor anchors.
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

  const evalNoiseHeight = (
    x: number,
    z: number,
    edgeDistM: number,
    isIsland: boolean,
    isBarrenKornati: boolean,
  ): number => {
    if (edgeDistM <= 0) {
      return Math.max(-24, edgeDistM * 0.85 - 0.45);
    }
    if (isBarrenKornati) {
      // Kornati: elongated NW-SE parallel limestone ridges & steep seaward crown drop-offs
      const u = x * 0.82 - z * 0.57;
      const v = x * 0.57 + z * 0.82;
      const inlandNorm = smoothstep(0, 48, edgeDistM);
      const coastalCrown = smoothstep(0, 16, edgeDistM);
      const parallelFold = 0.5 + 0.5 * Math.sin(v * 0.065 + noise.noise(u * 0.005, v * 0.005, 1.8) * 1.4);
      const crest = 1 - Math.abs(noise.noise(u * 0.009 + 3.1, v * 0.018 - 4.4, 2.9));
      const h =
        2.0 +
        54 *
          Math.pow(inlandNorm, 0.72) *
          (0.45 + 0.35 * parallelFold + 0.28 * crest);
      return -0.4 + (h + 0.4) * coastalCrown;
    }

    const maxRiseM = isIsland ? 94 : 185;
    const inlandNorm = smoothstep(0, isIsland ? 115 : 230, edgeDistM);
    const coastalRamp = smoothstep(0, 38, edgeDistM);
    const broad = 0.5 + 0.5 * noise.noise(x * 0.0042 + 11.4, z * 0.0042 - 7.1, 1.3);
    const ridge = 1 - Math.abs(noise.noise(x * 0.011 - 4.2, z * 0.011 + 8.6, 3.7));
    const terrace = 0.5 + 0.5 * Math.sin(edgeDistM * 0.12 + broad * 3.0);
    const detail = 0.5 + 0.5 * noise.noise(x * 0.026 + 2.9, z * 0.026 - 5.4, 6.1);
    const hill =
      1.4 +
      maxRiseM *
        Math.pow(inlandNorm, 0.8) *
        (0.40 + 0.36 * broad + 0.26 * ridge * ridge + 0.07 * terrace + 0.09 * detail);
    return -0.45 + (hill + 0.45) * coastalRamp;
  };

  const maxTrees = isSoftwareGl ? 140 : 340;
  const maxRocks = isSoftwareGl ? 90 : 190;
  const maxWalls = isSoftwareGl ? 40 : 95;
  const maxTriangles = isSoftwareGl ? 13800 : 31800;
  const tileSizeM = 1100;

  // Prioritize polygons nearest the sailing corridor [0..routeLenM] so route islands & harbors are never starved by far mainland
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

        for (let iz = 0; iz <= nz; iz += 1) {
          const gz = z0 + iz * stepZ;
          for (let ix = 0; ix <= nx; ix += 1) {
            const gx = x0 + ix * stepX;
            const idx = iz * gridW + ix;
            const d = signedDistanceToPolygonM(poly, gx, gz);
            edgeField[idx] = d;
            const h = evalNoiseHeight(gx, gz, d, isIsland, poly.isBarrenKornati);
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

          const [r, g, b] = colorForAdriaticRelief(h, slope, gx, gz, poly.isBarrenKornati, noise);
          const vIdx = posList.length / 3;
          posList.push(gx, h, gz);
          colList.push(r, g, b);
          vertexIndexMap[gIdx] = vIdx;
          return vIdx;
        };

        const perTileTreeCap = Math.max(5, Math.floor(maxTrees / 12));
        const perTileRockCap = Math.max(4, Math.floor(maxRocks / 10));
        const perTileWallCap = Math.max(4, Math.floor(maxWalls / 5));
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
            if (distRoute < 2600 && cellMaxEdge > 3.5) {
              const cellH = Math.max(
                heightField[i00],
                heightField[i10],
                heightField[i01],
                heightField[i11],
              );
              const slope = Math.abs(heightField[i10] - heightField[i00]) / Math.max(1, stepX);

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
                  const angle = -0.61 + (rng() - 0.5) * 0.35; // parallel NW-SE island walls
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
                cellMaxEdge > 6 &&
                cellH > 2.8 &&
                cellH < 96 &&
                slope < 0.48 &&
                tileTrees < perTileTreeCap &&
                treeList.length / 6 < maxTrees &&
                rng() < 0.22
              ) {
                const roll = rng();
                const species =
                  roll < 0.42 ? 0 : roll < 0.68 ? 1 : roll < 0.88 ? 2 : 3;
                treeList.push(
                  cx + (rng() - 0.5) * stepX * 0.6,
                  cellH * 0.94,
                  cz + (rng() - 0.5) * stepZ * 0.6,
                  0.95 + rng() * 0.95,
                  rng() * Math.PI * 2,
                  species,
                );
                tileTrees += 1;
              } else if (
                cellMaxEdge > 5 &&
                cellMaxEdge < 28 &&
                cellH > 0.6 &&
                cellH < 22 &&
                tileRocks < perTileRockCap &&
                rockList.length / 5 < maxRocks &&
                rng() < 0.16
              ) {
                rockList.push(
                  cx + (rng() - 0.5) * stepX * 0.5,
                  cellH * 0.95,
                  cz + (rng() - 0.5) * stepZ * 0.5,
                  0.9 + rng() * 1.6,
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
    walls: new Float32Array(wallList),
    ports,
    triangleCount: Math.floor(idxList.length / 3),
    peakHeightM,
  };
}
