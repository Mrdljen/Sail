import {
  DALMATIA_ELEV_INT16_B64,
  DALMATIA_REAL_META,
  DALMATIA_SIBENIK_ELEV_INT16_B64,
  DALMATIA_SIBENIK_META,
  DALMATIA_SIBENIK_VEGPCT_U8_B64,
  DALMATIA_SIBENIK_WORLDCOVER_U8_B64,
  DALMATIA_VEGPCT_U8_B64,
  DALMATIA_WORLDCOVER_U8_B64,
} from './dalmatiaRealData.js';
import {
  DALMATIA_OSM_BEACHES,
  DALMATIA_OSM_BUILDINGS,
  DALMATIA_OSM_LIGHTHOUSES,
  DALMATIA_OSM_PIERS,
} from './dalmatiaOsmData.js';

/** ESA WorldCover 10m v200 standard class codes bundled in DALMATIA_WORLDCOVER_U8_B64 */
export type WorldCoverClass =
  | 10 // Tree cover (Aleppo pine / Mediterranean forest)
  | 20 // Shrubland (coastal maquis / garigue)
  | 30 // Grassland
  | 40 // Cropland / olive & vineyard terraces
  | 50 // Built-up towns / villages
  | 60 // Bare / sparse vegetation (pale Dalmatian karst)
  | 80; // Permanent water bodies

export interface OsmBuildingRecord {
  lon: number;
  lat: number;
  widthM: number;
  depthM: number;
  yawRad: number;
  levels: number;
}

export interface OsmPierRecord {
  lon1: number;
  lat1: number;
  lon2: number;
  lat2: number;
  widthM: number;
  /** 0 = stone quay, 1 = pier / pontoon, 2 = breakwater, 3 = marina */
  kind: number;
}

export interface OsmBeachRecord {
  lon: number;
  lat: number;
  lengthM: number;
  yawRad: number;
}

export interface OsmLighthouseRecord {
  lon: number;
  lat: number;
  heightM: number;
}

interface RealGridBuffers {
  elev: Int16Array;
  wc: Uint8Array;
  veg: Uint8Array;
}

let cachedDalmatiaGrids: RealGridBuffers | null = null;
let cachedSibenikGrids: RealGridBuffers | null = null;

function decodeB64Bytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function decodeGridBuffers(elevB64: string, wcB64: string, vegB64: string): RealGridBuffers {
  const eBytes = decodeB64Bytes(elevB64);
  const eCopy = new ArrayBuffer(eBytes.byteLength);
  new Uint8Array(eCopy).set(eBytes);
  return {
    elev: new Int16Array(eCopy),
    wc: decodeB64Bytes(wcB64),
    veg: decodeB64Bytes(vegB64),
  };
}

function ensureGrids(): RealGridBuffers {
  if (!cachedDalmatiaGrids) {
    cachedDalmatiaGrids = decodeGridBuffers(
      DALMATIA_ELEV_INT16_B64,
      DALMATIA_WORLDCOVER_U8_B64,
      DALMATIA_VEGPCT_U8_B64,
    );
  }
  return cachedDalmatiaGrids;
}

function ensureSibenikGrids(): RealGridBuffers {
  if (!cachedSibenikGrids) {
    cachedSibenikGrids = decodeGridBuffers(
      DALMATIA_SIBENIK_ELEV_INT16_B64,
      DALMATIA_SIBENIK_WORLDCOVER_U8_B64,
      DALMATIA_SIBENIK_VEGPCT_U8_B64,
    );
  }
  return cachedSibenikGrids;
}

export function isInsideSibenikHighResPack(lon: number, lat: number): boolean {
  return (
    lon >= DALMATIA_SIBENIK_META.lonMin &&
    lon <= DALMATIA_SIBENIK_META.lonMax &&
    lat >= DALMATIA_SIBENIK_META.latMin &&
    lat <= DALMATIA_SIBENIK_META.latMax
  );
}

export function isInsideDalmatiaRealPack(lon: number, lat: number): boolean {
  return (
    lon >= DALMATIA_REAL_META.lonMin &&
    lon <= DALMATIA_REAL_META.lonMax &&
    lat >= DALMATIA_REAL_META.latMin &&
    lat <= DALMATIA_REAL_META.latMax
  );
}

/** Bilinearly samples Copernicus DEM 30m elevation (meters above sea level) at `(lon, lat)`. */
export function sampleDalmatiaElevationM(lon: number, lat: number): number | null {
  if (!isInsideDalmatiaRealPack(lon, lat)) return null;
  const useSib = isInsideSibenikHighResPack(lon, lat);
  const { elev } = useSib ? ensureSibenikGrids() : ensureGrids();
  const { lonMin, lonMax, latMin, latMax, width, height, unitScaleM } = useSib
    ? DALMATIA_SIBENIK_META
    : DALMATIA_REAL_META;
  const fx = ((lon - lonMin) / (lonMax - lonMin)) * (width - 1);
  const fy = ((lat - latMin) / (latMax - latMin)) * (height - 1);
  const ix = Math.max(0, Math.min(width - 2, Math.floor(fx)));
  const iy = Math.max(0, Math.min(height - 2, Math.floor(fy)));
  const tx = Math.max(0, Math.min(1, fx - ix));
  const ty = Math.max(0, Math.min(1, fy - iy));

  const h00 = elev[iy * width + ix] * unitScaleM;
  const h10 = elev[iy * width + (ix + 1)] * unitScaleM;
  const h01 = elev[(iy + 1) * width + ix] * unitScaleM;
  const h11 = elev[(iy + 1) * width + (ix + 1)] * unitScaleM;
  return (h00 * (1 - tx) + h10 * tx) * (1 - ty) + (h01 * (1 - tx) + h11 * tx) * ty;
}

/** Nearest ESA WorldCover 10m v200 dominant land-cover class at `(lon, lat)`. */
export function sampleDalmatiaLandCover(lon: number, lat: number): WorldCoverClass {
  if (!isInsideDalmatiaRealPack(lon, lat)) return 60;
  const useSib = isInsideSibenikHighResPack(lon, lat);
  const { wc } = useSib ? ensureSibenikGrids() : ensureGrids();
  const { lonMin, lonMax, latMin, latMax, width, height } = useSib
    ? DALMATIA_SIBENIK_META
    : DALMATIA_REAL_META;
  const ix = Math.max(
    0,
    Math.min(width - 1, Math.round(((lon - lonMin) / (lonMax - lonMin)) * (width - 1))),
  );
  const iy = Math.max(
    0,
    Math.min(height - 1, Math.round(((lat - latMin) / (latMax - latMin)) * (height - 1))),
  );
  const cls = wc[iy * width + ix];
  if (cls === 10 || cls === 20 || cls === 30 || cls === 40 || cls === 50 || cls === 60 || cls === 80) {
    return cls;
  }
  return 60;
}

/** Bilinearly samples ESA WorldCover canopy/scrub density fraction `[0..1]` at `(lon, lat)`. */
export function sampleDalmatiaTreeFraction(lon: number, lat: number): number {
  if (!isInsideDalmatiaRealPack(lon, lat)) return 0.2;
  const useSib = isInsideSibenikHighResPack(lon, lat);
  const { veg } = useSib ? ensureSibenikGrids() : ensureGrids();
  const { lonMin, lonMax, latMin, latMax, width, height } = useSib
    ? DALMATIA_SIBENIK_META
    : DALMATIA_REAL_META;
  const fx = ((lon - lonMin) / (lonMax - lonMin)) * (width - 1);
  const fy = ((lat - latMin) / (latMax - latMin)) * (height - 1);
  const ix = Math.max(0, Math.min(width - 2, Math.floor(fx)));
  const iy = Math.max(0, Math.min(height - 2, Math.floor(fy)));
  const tx = Math.max(0, Math.min(1, fx - ix));
  const ty = Math.max(0, Math.min(1, fy - iy));

  const v00 = veg[iy * width + ix] / 100;
  const v10 = veg[iy * width + (ix + 1)] / 100;
  const v01 = veg[(iy + 1) * width + ix] / 100;
  const v11 = veg[(iy + 1) * width + (ix + 1)] / 100;
  return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

let cachedBuildings: OsmBuildingRecord[] | null = null;
export function getDalmatiaBuildings(): OsmBuildingRecord[] {
  if (!cachedBuildings) {
    cachedBuildings = [];
    for (let i = 0; i < DALMATIA_OSM_BUILDINGS.length; i += 6) {
      cachedBuildings.push({
        lon: DALMATIA_OSM_BUILDINGS[i],
        lat: DALMATIA_OSM_BUILDINGS[i + 1],
        widthM: DALMATIA_OSM_BUILDINGS[i + 2],
        depthM: DALMATIA_OSM_BUILDINGS[i + 3],
        yawRad: DALMATIA_OSM_BUILDINGS[i + 4],
        levels: DALMATIA_OSM_BUILDINGS[i + 5],
      });
    }
  }
  return cachedBuildings;
}

let cachedPiers: OsmPierRecord[] | null = null;
export function getDalmatiaPiers(): OsmPierRecord[] {
  if (!cachedPiers) {
    cachedPiers = [];
    for (let i = 0; i < DALMATIA_OSM_PIERS.length; i += 6) {
      cachedPiers.push({
        lon1: DALMATIA_OSM_PIERS[i],
        lat1: DALMATIA_OSM_PIERS[i + 1],
        lon2: DALMATIA_OSM_PIERS[i + 2],
        lat2: DALMATIA_OSM_PIERS[i + 3],
        widthM: DALMATIA_OSM_PIERS[i + 4],
        kind: DALMATIA_OSM_PIERS[i + 5],
      });
    }
  }
  return cachedPiers;
}

let cachedBeaches: OsmBeachRecord[] | null = null;
export function getDalmatiaBeaches(): OsmBeachRecord[] {
  if (!cachedBeaches) {
    cachedBeaches = [];
    for (let i = 0; i < DALMATIA_OSM_BEACHES.length; i += 4) {
      cachedBeaches.push({
        lon: DALMATIA_OSM_BEACHES[i],
        lat: DALMATIA_OSM_BEACHES[i + 1],
        lengthM: DALMATIA_OSM_BEACHES[i + 2],
        yawRad: DALMATIA_OSM_BEACHES[i + 3],
      });
    }
  }
  return cachedBeaches;
}

let cachedLighthouses: OsmLighthouseRecord[] | null = null;
export function getDalmatiaLighthouses(): OsmLighthouseRecord[] {
  if (!cachedLighthouses) {
    cachedLighthouses = [];
    for (let i = 0; i < DALMATIA_OSM_LIGHTHOUSES.length; i += 3) {
      cachedLighthouses.push({
        lon: DALMATIA_OSM_LIGHTHOUSES[i],
        lat: DALMATIA_OSM_LIGHTHOUSES[i + 1],
        heightM: DALMATIA_OSM_LIGHTHOUSES[i + 2],
      });
    }
  }
  return cachedLighthouses;
}
