import {
  createCroatiaRouteFrame,
  croatiaContainsLand,
  croatiaPointToScene,
  findNearestCroatiaCoastPoint,
} from './croatiaCoast.js';
import type {
  CroatiaSceneBeach,
  CroatiaSceneBuilding,
  CroatiaSceneLighthouse,
  CroatiaScenePier,
} from './croatiaTerrain';

export interface SibenikMooringBuoy {
  x: number;
  z: number;
  lon: number;
  lat: number;
  kind: 'concession' | 'yellow' | 'restaurant';
  radiusM: number;
  phase: number;
}

export interface SibenikAnchoredYacht {
  x: number;
  z: number;
  lon: number;
  lat: number;
  yawRad: number;
  lengthM: number;
  hullTone: number; // 0=white, 1=navy, 2=steel-blue, 3=warm-ivory
  phase: number;
  isMooredSternTo: boolean;
}

export interface SibenikBeachCabana {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  widthM: number;
  depthM: number;
  heightM: number;
  colorIndex: number;
}

export interface SibenikGlampingDome {
  x: number;
  y: number;
  z: number;
  radiusM: number;
  isTimberCabin: boolean;
  yawRad: number;
}

export interface SibenikHarborFurniture {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  kind: 'pedestal' | 'bollard' | 'parasol' | 'lamp' | 'palm' | 'jetty-post';
}

export interface SibenikBellTower {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  heightM: number;
  kind: 'dalmatian-campanile' | 'monastery' | 'fort-watch';
}

export interface SibenikArchipelagoDetails {
  /** Additional local quay / pier / wooden jetty segments grounded on Jadrija, Zlarin, Prvić, Obonjan, Tijat, Kaprije, Kakan, Žirje, Krapanj */
  piers: CroatiaScenePier[];
  /** Additional Dalmatian village townhouses & waterfront konobas */
  buildings: CroatiaSceneBuilding[];
  /** Pebble beaches in swimming bays & anchorages */
  beaches: CroatiaSceneBeach[];
  /** Local coastal beacons & Jadrija / Lupac lighthouses */
  lighthouses: CroatiaSceneLighthouse[];
  /** Navily concession & restaurant mooring buoys inside sheltered bays */
  buoys: SibenikMooringBuoy[];
  /** Anchored, buoy-moored, and stern-to charter yachts */
  yachts: SibenikAnchoredYacht[];
  /** Signature painted Jadrija bathing cabanas ("kabine") */
  cabanas: SibenikBeachCabana[];
  /** Obonjan resort geodesic glamping domes & timber eco-cabins */
  glamping: SibenikGlampingDome[];
  /** Quayside bollards, shore-power pedestals, harbor lamps, konoba parasols & palms */
  furniture: SibenikHarborFurniture[];
  /** Island parish belfries & monastery towers (Zlarin, Prvić Luka, Šepurine, Kaprije, Krapanj) */
  towers: SibenikBellTower[];
  /** Stride 6: [x, y, z, scale, rotY, species] local Aleppo pines, cypresses & olives around harbor coves */
  coastalTrees: Float32Array;
}

export interface NavilyHarborZone {
  id: string;
  name: string;
  centerLon: number;
  centerLat: number;
  /** Navily mooring buoys inside bay */
  buoyField?: {
    originLon: number;
    originLat: number;
    rows: number;
    cols: number;
    spacingAlongM: number;
    spacingAcrossM: number;
    bearingDeg: number;
    kind: 'concession' | 'yellow' | 'restaurant';
    occupiedFraction: number;
  };
  /** Free-swing anchorage spots */
  anchorageSpots?: Array<{
    lon: number;
    lat: number;
    lengthM?: number;
  }>;
  /** Stone quays, ferry ramps, breakwaters, and konoba timber jetties */
  piers?: Array<{
    shoreLon: number;
    shoreLat: number;
    seaBearingDeg: number;
    lengthM: number;
    widthM: number;
    kind: number; // 0=stone quay, 1=timber jetty, 2=breakwater, 3=pontoon
    sternToBerths?: number;
    furnitureSpacingM?: number;
    parasols?: boolean;
  }>;
  /** Village townhouse clusters (Dalmatian stone + terracotta roofs) */
  village?: {
    centerLon: number;
    centerLat: number;
    spreadLon: number;
    spreadLat: number;
    count: number;
    levelsMin: number;
    levelsMax: number;
    towerLon?: number;
    towerLat?: number;
    towerHeightM?: number;
    towerKind?: 'dalmatian-campanile' | 'monastery';
  };
  /** Beaches inside coves */
  beaches?: Array<{
    lon: number;
    lat: number;
    lengthM: number;
    yawDeg: number;
    parasols?: number;
  }>;
  /** Coastal lighthouses / beacons */
  lighthouse?: {
    lon: number;
    lat: number;
    heightM: number;
  };
}

/**
 * Curated Navily harbors & anchorages across Jadrija, Zlarin, Prvić, Obonjan,
 * and neighboring Šibenik islands (Tijat, Kaprije, Kakan, Žirje, Krapanj, Lupac).
 * Every coordinate is matched against the bundled CROATIA_COAST_DATA shorelines.
 */
export const SIBENIK_NAVILY_ZONES: NavilyHarborZone[] = [
  {
    id: 'jadrija',
    name: 'Jadrija (Rt Jadrija & Uvala Škar)',
    centerLon: 15.8485,
    centerLat: 43.7245,
    lighthouse: { lon: 15.8501, lat: 43.7219, heightM: 12.5 },
    piers: [
      {
        shoreLon: 15.8495,
        shoreLat: 43.7222,
        seaBearingDeg: 135,
        lengthM: 28,
        widthM: 4.8,
        kind: 0,
        furnitureSpacingM: 10,
      },
      {
        shoreLon: 15.8476,
        shoreLat: 43.7244,
        seaBearingDeg: 125,
        lengthM: 24,
        widthM: 2.6,
        kind: 1,
      },
      {
        shoreLon: 15.8473,
        shoreLat: 43.7256,
        seaBearingDeg: 118,
        lengthM: 22,
        widthM: 2.4,
        kind: 1,
      },
      {
        shoreLon: 15.8495,
        shoreLat: 43.7259,
        seaBearingDeg: 195,
        lengthM: 20,
        widthM: 2.6,
        kind: 1,
      },
    ],
    anchorageSpots: [
      { lon: 15.8496, lat: 43.7250, lengthM: 11.2 },
      { lon: 15.8504, lat: 43.7248, lengthM: 10.4 },
      { lon: 15.8509, lat: 43.7242, lengthM: 12.1 },
      { lon: 15.8486, lat: 43.7239, lengthM: 9.8 },
    ],
    village: {
      centerLon: 15.8458,
      centerLat: 43.7262,
      spreadLon: 0.0028,
      spreadLat: 0.0026,
      count: 26,
      levelsMin: 1,
      levelsMax: 2,
    },
    beaches: [
      { lon: 15.8475, lat: 43.7247, lengthM: 72, yawDeg: 28, parasols: 5 },
      { lon: 15.8492, lat: 43.7261, lengthM: 58, yawDeg: 108, parasols: 4 },
    ],
  },
  {
    id: 'zlarin-luka',
    name: 'Luka Zlarin & Western Buoy Field',
    centerLon: 15.8336,
    centerLat: 43.6986,
    piers: [
      {
        // Main 140m ferry & charter pier extending NW from inner harbor quay
        shoreLon: 15.8344,
        shoreLat: 43.6978,
        seaBearingDeg: 318,
        lengthM: 115,
        widthM: 8.6,
        kind: 0,
        sternToBerths: 7,
        furnitureSpacingM: 14,
        parasols: true,
      },
      {
        // Waterfront town promenade quay curving along eastern shore
        shoreLon: 15.8349,
        shoreLat: 43.6994,
        seaBearingDeg: 255,
        lengthM: 28,
        widthM: 6.2,
        kind: 0,
        sternToBerths: 2,
        furnitureSpacingM: 12,
        parasols: true,
      },
    ],
    buoyField: {
      originLon: 15.8318,
      originLat: 43.6998,
      rows: 3,
      cols: 4,
      spacingAlongM: 32,
      spacingAcrossM: 30,
      bearingDeg: 325,
      kind: 'concession',
      occupiedFraction: 0.42,
    },
    anchorageSpots: [
      { lon: 15.8305, lat: 43.7016, lengthM: 11.8 },
      { lon: 15.8316, lat: 43.7024, lengthM: 13.0 },
    ],
    village: {
      centerLon: 15.8362,
      centerLat: 43.6984,
      spreadLon: 0.0028,
      spreadLat: 0.0036,
      count: 42,
      levelsMin: 2,
      levelsMax: 3,
      towerLon: 15.8363,
      towerLat: 43.6980,
      towerHeightM: 21,
      towerKind: 'dalmatian-campanile',
    },
    beaches: [{ lon: 15.8350, lat: 43.7012, lengthM: 54, yawDeg: 10 }],
  },
  {
    id: 'zlarin-magarna',
    name: 'Zlarin — Uvala Magarna',
    centerLon: 15.8450,
    centerLat: 43.6780,
    anchorageSpots: [
      { lon: 15.8446, lat: 43.6782, lengthM: 11.4 },
      { lon: 15.8458, lat: 43.6776, lengthM: 10.6 },
      { lon: 15.8468, lat: 43.6781, lengthM: 12.2 },
    ],
    beaches: [{ lon: 15.8456, lat: 43.6795, lengthM: 46, yawDeg: 58 }],
  },
  {
    id: 'prvic-luka',
    name: 'Prvić Luka Harbor & Buoy Field',
    centerLon: 15.7966,
    centerLat: 43.7228,
    piers: [
      {
        // Stone breakwater mole guarding SE approach
        shoreLon: 15.7959,
        shoreLat: 43.7239,
        seaBearingDeg: 135,
        lengthM: 68,
        widthM: 6.4,
        kind: 2,
        sternToBerths: 5,
        furnitureSpacingM: 12,
        parasols: true,
      },
      {
        // Inner waterfront dinghy & charter pontoon
        shoreLon: 15.7980,
        shoreLat: 43.7235,
        seaBearingDeg: 215,
        lengthM: 34,
        widthM: 4.0,
        kind: 3,
        sternToBerths: 3,
      },
    ],
    buoyField: {
      originLon: 15.7972,
      originLat: 43.7221,
      rows: 2,
      cols: 5,
      spacingAlongM: 26,
      spacingAcrossM: 28,
      bearingDeg: 125,
      kind: 'concession',
      occupiedFraction: 0.45,
    },
    village: {
      centerLon: 15.7968,
      centerLat: 43.7248,
      spreadLon: 0.0032,
      spreadLat: 0.0022,
      count: 34,
      levelsMin: 2,
      levelsMax: 3,
      towerLon: 15.7974,
      towerLat: 43.7247,
      towerHeightM: 18,
      towerKind: 'monastery',
    },
    beaches: [{ lon: 15.7988, lat: 43.7222, lengthM: 48, yawDeg: 135 }],
  },
  {
    id: 'prvic-sepurine',
    name: 'Prvić Šepurine & Trstevica',
    centerLon: 15.7862,
    centerLat: 43.7322,
    piers: [
      {
        shoreLon: 15.7864,
        shoreLat: 43.7336,
        seaBearingDeg: 245,
        lengthM: 52,
        widthM: 5.8,
        kind: 2,
        sternToBerths: 4,
        furnitureSpacingM: 12,
        parasols: true,
      },
    ],
    buoyField: {
      originLon: 15.7864,
      originLat: 43.7294,
      rows: 2,
      cols: 4,
      spacingAlongM: 28,
      spacingAcrossM: 28,
      bearingDeg: 175,
      kind: 'yellow',
      occupiedFraction: 0.4,
    },
    village: {
      centerLon: 15.7882,
      centerLat: 43.7336,
      spreadLon: 0.0026,
      spreadLat: 0.0032,
      count: 30,
      levelsMin: 2,
      levelsMax: 3,
      towerLon: 15.7885,
      towerLat: 43.7339,
      towerHeightM: 19,
      towerKind: 'dalmatian-campanile',
    },
    beaches: [
      { lon: 15.7879, lat: 43.7302, lengthM: 52, yawDeg: 15 },
      { lon: 15.7852, lat: 43.7346, lengthM: 44, yawDeg: 145 },
    ],
  },
  {
    id: 'obonjan',
    name: 'Obonjan Pier, Glamping Island & West Cove',
    centerLon: 15.7858,
    centerLat: 43.6798,
    piers: [
      {
        // Obonjan main concrete landing mole on NE bay
        shoreLon: 15.7886,
        shoreLat: 43.6817,
        seaBearingDeg: 78,
        lengthM: 48,
        widthM: 7.4,
        kind: 0,
        sternToBerths: 3,
        furnitureSpacingM: 12,
        parasols: true,
      },
      {
        // West cove wooden swim & tender jetty
        shoreLon: 15.7830,
        shoreLat: 43.6795,
        seaBearingDeg: 268,
        lengthM: 24,
        widthM: 3.0,
        kind: 1,
      },
    ],
    buoyField: {
      originLon: 15.7817,
      originLat: 43.6792,
      rows: 2,
      cols: 3,
      spacingAlongM: 28,
      spacingAcrossM: 26,
      bearingDeg: 195,
      kind: 'yellow',
      occupiedFraction: 0.5,
    },
    anchorageSpots: [
      { lon: 15.7820, lat: 43.6776, lengthM: 11.4 },
      { lon: 15.7902, lat: 43.6806, lengthM: 10.8 },
    ],
    beaches: [
      { lon: 15.7835, lat: 43.6788, lengthM: 48, yawDeg: 18 },
      { lon: 15.7888, lat: 43.6805, lengthM: 40, yawDeg: 165 },
    ],
  },
  {
    id: 'tijat-tijascica',
    name: 'Tijat — Uvala Tijašćica',
    centerLon: 15.7720,
    centerLat: 43.7145,
    piers: [
      {
        // Seasonal konoba stone & timber dinghy jetty inside bay
        shoreLon: 15.7701,
        shoreLat: 43.7166,
        seaBearingDeg: 152,
        lengthM: 26,
        widthM: 3.2,
        kind: 1,
        parasols: true,
      },
    ],
    buoyField: {
      originLon: 15.7720,
      originLat: 43.7142,
      rows: 3,
      cols: 5,
      spacingAlongM: 28,
      spacingAcrossM: 28,
      bearingDeg: 145,
      kind: 'concession',
      occupiedFraction: 0.45,
    },
    anchorageSpots: [
      { lon: 15.7736, lat: 43.7124, lengthM: 12.6 },
      { lon: 15.7745, lat: 43.7116, lengthM: 11.0 },
    ],
    village: {
      centerLon: 15.7695,
      centerLat: 43.7174,
      spreadLon: 0.0014,
      spreadLat: 0.0010,
      count: 4,
      levelsMin: 1,
      levelsMax: 1,
    },
    beaches: [{ lon: 15.7698, lat: 43.7170, lengthM: 64, yawDeg: 62, parasols: 5 }],
  },
  {
    id: 'kaprije-luka',
    name: 'Kaprije — Luka Kaprije & Uvala Medoš',
    centerLon: 15.7062,
    centerLat: 43.6880,
    piers: [
      {
        // Kaprije main ferry & cruising pier jutting SW into bay
        shoreLon: 15.7082,
        shoreLat: 43.6886,
        seaBearingDeg: 245,
        lengthM: 62,
        widthM: 7.4,
        kind: 0,
        sternToBerths: 5,
        furnitureSpacingM: 12,
        parasols: true,
      },
    ],
    buoyField: {
      originLon: 15.7052,
      originLat: 43.6878,
      rows: 2,
      cols: 5,
      spacingAlongM: 28,
      spacingAcrossM: 30,
      bearingDeg: 295,
      kind: 'concession',
      occupiedFraction: 0.42,
    },
    anchorageSpots: [
      { lon: 15.7032, lat: 43.6890, lengthM: 11.5 },
      { lon: 15.6968, lat: 43.7010, lengthM: 12.4 },
    ],
    village: {
      centerLon: 15.7105,
      centerLat: 43.6884,
      spreadLon: 0.0032,
      spreadLat: 0.0034,
      count: 32,
      levelsMin: 2,
      levelsMax: 3,
      towerLon: 15.7108,
      towerLat: 43.6892,
      towerHeightM: 19,
      towerKind: 'dalmatian-campanile',
    },
    beaches: [{ lon: 15.7070, lat: 43.6866, lengthM: 46, yawDeg: 125 }],
  },
  {
    id: 'kakan-borovnjaci',
    name: 'Kakan — Uvala Potkućina / Borovnjaci',
    centerLon: 15.6820,
    centerLat: 43.6932,
    piers: [
      {
        shoreLon: 15.6764,
        shoreLat: 43.6908,
        seaBearingDeg: 42,
        lengthM: 28,
        widthM: 3.0,
        kind: 1,
        parasols: true,
      },
    ],
    buoyField: {
      originLon: 15.6808,
      originLat: 43.6938,
      rows: 2,
      cols: 6,
      spacingAlongM: 32,
      spacingAcrossM: 34,
      bearingDeg: 128,
      kind: 'restaurant',
      occupiedFraction: 0.42,
    },
    anchorageSpots: [
      { lon: 15.6845, lat: 43.6930, lengthM: 12.2 },
      { lon: 15.6870, lat: 43.6922, lengthM: 11.0 },
    ],
    village: {
      centerLon: 15.6752,
      centerLat: 43.6898,
      spreadLon: 0.0014,
      spreadLat: 0.0012,
      count: 4,
      levelsMin: 1,
      levelsMax: 1,
    },
    beaches: [{ lon: 15.6766, lat: 43.6904, lengthM: 52, yawDeg: 132, parasols: 4 }],
  },
  {
    id: 'zirje-muna',
    name: 'Žirje — Uvala Muna',
    centerLon: 15.6562,
    centerLat: 43.6634,
    piers: [
      {
        shoreLon: 15.6560,
        shoreLat: 43.6626,
        seaBearingDeg: 18,
        lengthM: 56,
        widthM: 6.8,
        kind: 0,
        sternToBerths: 4,
        furnitureSpacingM: 12,
      },
    ],
    anchorageSpots: [
      { lon: 15.6564, lat: 43.6644, lengthM: 11.6 },
      { lon: 15.6552, lat: 43.6648, lengthM: 10.2 },
    ],
    village: {
      centerLon: 15.6556,
      centerLat: 43.6606,
      spreadLon: 0.0028,
      spreadLat: 0.0024,
      count: 22,
      levelsMin: 1,
      levelsMax: 2,
    },
  },
  {
    id: 'zirje-stupica',
    name: 'Žirje — Uvala Vela Stupica',
    centerLon: 15.6842,
    centerLat: 43.6350,
    piers: [
      {
        shoreLon: 15.6815,
        shoreLat: 43.6365,
        seaBearingDeg: 135,
        lengthM: 28,
        widthM: 3.4,
        kind: 1,
        parasols: true,
      },
    ],
    buoyField: {
      originLon: 15.6842,
      originLat: 43.6352,
      rows: 3,
      cols: 6,
      spacingAlongM: 30,
      spacingAcrossM: 28,
      bearingDeg: 132,
      kind: 'concession',
      occupiedFraction: 0.42,
    },
    anchorageSpots: [
      { lon: 15.6865, lat: 43.6334, lengthM: 12.8 },
      { lon: 15.6896, lat: 43.6348, lengthM: 10.8 },
    ],
    village: {
      centerLon: 15.6806,
      centerLat: 43.6372,
      spreadLon: 0.0014,
      spreadLat: 0.0010,
      count: 4,
      levelsMin: 1,
      levelsMax: 1,
    },
    beaches: [{ lon: 15.6822, lat: 43.6368, lengthM: 58, yawDeg: 45, parasols: 4 }],
  },
  {
    id: 'zirje-tratinska',
    name: 'Žirje — Uvala Tratinska',
    centerLon: 15.6275,
    centerLat: 43.6596,
    piers: [
      {
        shoreLon: 15.6285,
        shoreLat: 43.6606,
        seaBearingDeg: 195,
        lengthM: 22,
        widthM: 2.8,
        kind: 1,
        parasols: true,
      },
    ],
    buoyField: {
      originLon: 15.6272,
      originLat: 43.6592,
      rows: 2,
      cols: 4,
      spacingAlongM: 28,
      spacingAcrossM: 26,
      bearingDeg: 185,
      kind: 'restaurant',
      occupiedFraction: 0.42,
    },
  },
  {
    id: 'krapanj',
    name: 'Krapanj Island Quay & Monastery',
    centerLon: 15.9135,
    centerLat: 43.6746,
    piers: [
      {
        shoreLon: 15.9142,
        shoreLat: 43.6748,
        seaBearingDeg: 48,
        lengthM: 44,
        widthM: 5.4,
        kind: 0,
        sternToBerths: 3,
        furnitureSpacingM: 12,
      },
    ],
    village: {
      centerLon: 15.9125,
      centerLat: 43.6736,
      spreadLon: 0.0028,
      spreadLat: 0.0026,
      count: 26,
      levelsMin: 1,
      levelsMax: 2,
      towerLon: 15.9130,
      towerLat: 43.6740,
      towerHeightM: 17,
      towerKind: 'monastery',
    },
  },
  {
    id: 'lupac-beacon',
    name: 'Lupac Islet Beacon',
    centerLon: 15.8120,
    centerLat: 43.7172,
    lighthouse: { lon: 15.8118, lat: 43.7168, heightM: 7.5 },
  },
];

function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function offsetGeoByMeters(
  lon: number,
  lat: number,
  eastM: number,
  northM: number,
): { lon: number; lat: number } {
  const cosLat = Math.max(0.3, Math.cos((lat * Math.PI) / 180));
  return {
    lon: lon + eastM / (111320 * cosLat),
    lat: lat + northM / 111120,
  };
}

function geoDistanceM(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const cosLat = Math.max(0.3, Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180));
  return Math.hypot((lon2 - lon1) * 111320 * cosLat, (lat2 - lat1) * 111120);
}

/** Ensures a maritime position is strictly in open water at least `minClearM` from land. */
function ensureWaterPoint(
  lon: number,
  lat: number,
  minClearM: number,
): { lon: number; lat: number } | null {
  let curLon = lon;
  let curLat = lat;
  for (let step = 0; step < 5; step += 1) {
    const inLand = croatiaContainsLand(curLon, curLat);
    const nearest = findNearestCroatiaCoastPoint(curLon, curLat);
    const dist = geoDistanceM(curLon, curLat, nearest.lon, nearest.lat);
    if (!inLand && dist >= minClearM) {
      return { lon: curLon, lat: curLat };
    }
    const cosLat = Math.max(0.3, Math.cos((curLat * Math.PI) / 180));
    const dxM = (curLon - nearest.lon) * 111320 * cosLat;
    const dzM = (curLat - nearest.lat) * 111120;
    const len = Math.hypot(dxM, dzM);
    if (len < 0.5) return null;
    const sign = inLand ? -1 : 1;
    const pushM = inLand ? dist + minClearM + 6 : minClearM - dist + 6;
    curLon += (sign * (dxM / len) * pushM) / (111320 * cosLat);
    curLat += (sign * (dzM / len) * pushM) / 111120;
  }
  return !croatiaContainsLand(curLon, curLat) ? { lon: curLon, lat: curLat } : null;
}

/** Ensures a shoreline structure sits strictly on land at least `minInlandM` from water. */
function ensureLandPoint(
  lon: number,
  lat: number,
  minInlandM: number,
): { lon: number; lat: number } | null {
  let curLon = lon;
  let curLat = lat;
  for (let step = 0; step < 4; step += 1) {
    const inLand = croatiaContainsLand(curLon, curLat);
    const nearest = findNearestCroatiaCoastPoint(curLon, curLat);
    const dist = geoDistanceM(curLon, curLat, nearest.lon, nearest.lat);
    if (inLand && dist >= minInlandM) {
      return { lon: curLon, lat: curLat };
    }
    const cosLat = Math.max(0.3, Math.cos((curLat * Math.PI) / 180));
    const dxM = (nearest.lon - curLon) * 111320 * cosLat;
    const dzM = (nearest.lat - curLat) * 111120;
    const len = Math.hypot(dxM, dzM);
    if (len < 0.5) return null;
    const sign = inLand ? -1 : 1;
    const pushM = inLand ? minInlandM - dist + 4 : dist + minInlandM + 4;
    curLon += (sign * (dxM / len) * pushM) / (111320 * cosLat);
    curLat += (sign * (dzM / len) * pushM) / 111120;
  }
  return croatiaContainsLand(curLon, curLat) ? { lon: curLon, lat: curLat } : null;
}

function geoYawToSceneYaw(
  bearingDeg: number,
  frame: ReturnType<typeof createCroatiaRouteFrame>,
): number {
  const rad = (bearingDeg * Math.PI) / 180;
  const east = Math.sin(rad);
  const north = Math.cos(rad);
  const sx = east * frame.forward.east + north * frame.forward.north;
  const sz = -(east * frame.left.east + north * frame.left.north);
  return Math.atan2(-sz, sx);
}

/**
 * Generates grounded Navily harbor infrastructure, mooring buoy fields,
 * Jadrija bathing cabanas, Obonjan glamping domes, island village townhouses,
 * parish belfries, and anchored/stern-to yachts inside the active scene window.
 */
export function buildSibenikArchipelagoDetails(
  frame: ReturnType<typeof createCroatiaRouteFrame>,
  sceneMetersPerNm: number,
  sampleGroundY: (x: number, z: number) => number,
  corridorMinX: number,
  corridorMaxX: number,
  corridorMinZ: number,
  corridorMaxZ: number,
  isTrueScale: boolean,
): SibenikArchipelagoDetails {
  const piers: CroatiaScenePier[] = [];
  const buildings: CroatiaSceneBuilding[] = [];
  const beaches: CroatiaSceneBeach[] = [];
  const lighthouses: CroatiaSceneLighthouse[] = [];
  const buoys: SibenikMooringBuoy[] = [];
  const yachts: SibenikAnchoredYacht[] = [];
  const cabanas: SibenikBeachCabana[] = [];
  const glamping: SibenikGlampingDome[] = [];
  const furniture: SibenikHarborFurniture[] = [];
  const towers: SibenikBellTower[] = [];
  const coastalTreeList: number[] = [];

  const scaleFactor = isTrueScale ? 1.0 : 0.34;
  const inCorridor = (pt: { x: number; z: number }) =>
    pt.x >= corridorMinX && pt.x <= corridorMaxX && pt.z >= corridorMinZ && pt.z <= corridorMaxZ;

  for (let zIdx = 0; zIdx < SIBENIK_NAVILY_ZONES.length; zIdx += 1) {
    const zone = SIBENIK_NAVILY_ZONES[zIdx];
    const centerPt = croatiaPointToScene(
      { lon: zone.centerLon, lat: zone.centerLat },
      frame,
      0,
      0,
      sceneMetersPerNm,
    );
    if (
      centerPt.x < corridorMinX - 1800 ||
      centerPt.x > corridorMaxX + 1800 ||
      centerPt.z < corridorMinZ - 1800 ||
      centerPt.z > corridorMaxZ + 1800
    ) {
      continue;
    }

    const rng = seededRng(708200 + zIdx * 131);

    // 1. Stone quays, breakwaters, ferry piers, wooden jetties & stern-to berths
    if (zone.piers) {
      for (const pierSpec of zone.piers) {
        const nearestShore = findNearestCroatiaCoastPoint(pierSpec.shoreLon, pierSpec.shoreLat);
        const startLon = nearestShore.lon;
        const startLat = nearestShore.lat;
        const rad = (pierSpec.seaBearingDeg * Math.PI) / 180;
        const eastDir = Math.sin(rad);
        const northDir = Math.cos(rad);
        const lenM = pierSpec.lengthM * scaleFactor;
        const endGeo = offsetGeoByMeters(startLon, startLat, eastDir * lenM, northDir * lenM);

        // Verify the seaward end extends into open water; flip or pick nearest seaward normal if needed
        let finalEndGeo = endGeo;
        let seaEast = eastDir;
        let seaNorth = northDir;
        if (croatiaContainsLand(finalEndGeo.lon, finalEndGeo.lat)) {
          const alt = offsetGeoByMeters(startLon, startLat, -eastDir * lenM, -northDir * lenM);
          if (!croatiaContainsLand(alt.lon, alt.lat)) {
            finalEndGeo = alt;
            seaEast = -eastDir;
            seaNorth = -northDir;
          } else {
            continue;
          }
        }

        const p1 = croatiaPointToScene({ lon: startLon, lat: startLat }, frame, 0, 0, sceneMetersPerNm);
        const p2 = croatiaPointToScene(finalEndGeo, frame, 0, 0, sceneMetersPerNm);
        if (!inCorridor(p1) && !inCorridor(p2)) continue;

        const widthM = pierSpec.widthM * scaleFactor;
        piers.push({ x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z, widthM, kind: pierSpec.kind });

        const dx = p2.x - p1.x;
        const dz = p2.z - p1.z;
        const span = Math.max(1e-3, Math.hypot(dx, dz));
        const ux = dx / span;
        const uz = dz / span;
        const perpX = -uz;
        const perpZ = ux;
        const pierYaw = Math.atan2(-uz, ux);

        // Quayside bollards, lamps, pedestals, or café parasols along the pier
        if (pierSpec.furnitureSpacingM) {
          const stepM = pierSpec.furnitureSpacingM * scaleFactor;
          for (let d = 5 * scaleFactor; d <= span - 3 * scaleFactor; d += stepM) {
            const fx = p1.x + ux * d;
            const fz = p1.z + uz * d;
            furniture.push({
              x: fx + perpX * (widthM * 0.42),
              y: isTrueScale ? 1.2 : 0.72,
              z: fz + perpZ * (widthM * 0.42),
              yawRad: pierYaw,
              kind: 'bollard',
            });
            if (Math.round(d / stepM) % 2 === 0) {
              furniture.push({
                x: fx - perpX * (widthM * 0.34),
                y: isTrueScale ? 1.2 : 0.72,
                z: fz - perpZ * (widthM * 0.34),
                yawRad: pierYaw,
                kind: 'pedestal',
              });
              furniture.push({
                x: fx,
                y: isTrueScale ? 1.2 : 0.72,
                z: fz,
                yawRad: pierYaw,
                kind: 'lamp',
              });
            }
          }
        }

        if (pierSpec.parasols) {
          for (let k = 0; k < 3; k += 1) {
            const px = p1.x - ux * (4.5 + k * 4.2) * scaleFactor + perpX * (k % 2 === 0 ? 3.5 : -3.5) * scaleFactor;
            const pz = p1.z - uz * (4.5 + k * 4.2) * scaleFactor + perpZ * (k % 2 === 0 ? 3.5 : -3.5) * scaleFactor;
            const py = sampleGroundY(px, pz);
            if (py < 0.7 || py > (isTrueScale ? 3.2 : 1.8)) continue;
            furniture.push({
              x: px,
              y: py,
              z: pz,
              yawRad: pierYaw,
              kind: 'parasol',
            });
          }
        }

        // Stern-to charter yachts moored cleanly along sheltered side of pier (bow pointing outward)
        if (pierSpec.sternToBerths && isTrueScale) {
          const berths = pierSpec.sternToBerths;
          const berthStep = Math.min(10.5, (span - 14) / Math.max(1, berths));
          for (let b = 0; b < berths; b += 1) {
            if (rng() < 0.18) continue;
            const distAlong = 12 + b * berthStep;
            if (distAlong > span - 6) break;
            const offsetSide = widthM * 0.5 + 8.5;
            // Try preferred starboard-to-pier side (-seaNorth, seaEast), fall back to opposite side if in land
            let bxGeo = offsetGeoByMeters(
              startLon,
              startLat,
              seaEast * distAlong - seaNorth * offsetSide,
              seaNorth * distAlong + seaEast * offsetSide,
            );
            let bowGeo = offsetGeoByMeters(
              startLon,
              startLat,
              seaEast * distAlong - seaNorth * (offsetSide + 6.0),
              seaNorth * distAlong + seaEast * (offsetSide + 6.0),
            );
            if (croatiaContainsLand(bxGeo.lon, bxGeo.lat) || croatiaContainsLand(bowGeo.lon, bowGeo.lat)) {
              bxGeo = offsetGeoByMeters(
                startLon,
                startLat,
                seaEast * distAlong + seaNorth * offsetSide,
                seaNorth * distAlong - seaEast * offsetSide,
              );
              bowGeo = offsetGeoByMeters(
                startLon,
                startLat,
                seaEast * distAlong + seaNorth * (offsetSide + 6.0),
                seaNorth * distAlong - seaEast * (offsetSide + 6.0),
              );
            }
            if (croatiaContainsLand(bxGeo.lon, bxGeo.lat) || croatiaContainsLand(bowGeo.lon, bowGeo.lat)) {
              continue;
            }
            const bp = croatiaPointToScene(bxGeo, frame, 0, 0, sceneMetersPerNm);
            const bowPt = croatiaPointToScene(bowGeo, frame, 0, 0, sceneMetersPerNm);
            yachts.push({
              x: bp.x,
              z: bp.z,
              lon: bxGeo.lon,
              lat: bxGeo.lat,
              yawRad: Math.atan2(-(bowPt.z - bp.z), bowPt.x - bp.x),
              lengthM: 9.6 + rng() * 3.4,
              hullTone: Math.floor(rng() * 4),
              phase: rng() * Math.PI * 2,
              isMooredSternTo: true,
            });
          }
        }
      }
    }

    // 2. Navily Concession & Restaurant Mooring Buoy Field + Buoy-Moored Yachts
    if (zone.buoyField) {
      const bf = zone.buoyField;
      const rad = (bf.bearingDeg * Math.PI) / 180;
      const fEast = Math.sin(rad);
      const fNorth = Math.cos(rad);
      const rEast = fNorth;
      const rNorth = -fEast;
      const alongStep = bf.spacingAlongM * scaleFactor;
      const acrossStep = bf.spacingAcrossM * scaleFactor;

      for (let r = 0; r < bf.rows; r += 1) {
        const acrossOff = (r - (bf.rows - 1) * 0.5) * acrossStep;
        for (let c = 0; c < bf.cols; c += 1) {
          const alongOff = (c - (bf.cols - 1) * 0.5) * alongStep;
          const rawGeo = offsetGeoByMeters(
            bf.originLon,
            bf.originLat,
            fEast * alongOff + rEast * acrossOff,
            fNorth * alongOff + rNorth * acrossOff,
          );
          const safeWater = ensureWaterPoint(rawGeo.lon, rawGeo.lat, isTrueScale ? 18 : 8);
          if (!safeWater) continue;
          const pt = croatiaPointToScene(safeWater, frame, 0, 0, sceneMetersPerNm);
          if (!inCorridor(pt)) continue;
          // Deduplicate tightly against any already-nudged buoys
          if (buoys.some((b) => Math.hypot(b.x - pt.x, b.z - pt.z) < 14 * scaleFactor)) {
            continue;
          }
          buoys.push({
            x: pt.x,
            z: pt.z,
            lon: safeWater.lon,
            lat: safeWater.lat,
            kind: bf.kind,
            radiusM: isTrueScale ? 0.52 : 0.34,
            phase: rng() * Math.PI * 2,
          });

          if (rng() < bf.occupiedFraction) {
            const boatYaw = geoYawToSceneYaw(bf.bearingDeg + (rng() - 0.5) * 35, frame);
            const sternGeo = offsetGeoByMeters(
              safeWater.lon,
              safeWater.lat,
              fEast * 6.5 * scaleFactor,
              fNorth * 6.5 * scaleFactor,
            );
            const boatSafe = ensureWaterPoint(sternGeo.lon, sternGeo.lat, isTrueScale ? 24 : 10);
            if (boatSafe) {
              const bp = croatiaPointToScene(boatSafe, frame, 0, 0, sceneMetersPerNm);
              yachts.push({
                x: bp.x,
                z: bp.z,
                lon: boatSafe.lon,
                lat: boatSafe.lat,
                yawRad: boatYaw,
                lengthM: (9.4 + rng() * 3.8) * scaleFactor,
                hullTone: Math.floor(rng() * 4),
                phase: rng() * Math.PI * 2,
                isMooredSternTo: false,
              });
            }
          }
        }
      }
    }

    // 3. Free-swing anchored yachts in Navily anchorage bays
    if (zone.anchorageSpots) {
      for (const spot of zone.anchorageSpots) {
        const safeWater = ensureWaterPoint(spot.lon, spot.lat, isTrueScale ? 24 : 10);
        if (!safeWater) continue;
        const bp = croatiaPointToScene(safeWater, frame, 0, 0, sceneMetersPerNm);
        if (!inCorridor(bp)) continue;
        if (yachts.some((y) => Math.hypot(y.x - bp.x, y.z - bp.z) < 18 * scaleFactor)) continue;
        yachts.push({
          x: bp.x,
          z: bp.z,
          lon: safeWater.lon,
          lat: safeWater.lat,
          yawRad: rng() * Math.PI * 2,
          lengthM: (spot.lengthM ?? 10.8) * scaleFactor,
          hullTone: Math.floor(rng() * 4),
          phase: rng() * Math.PI * 2,
          isMooredSternTo: false,
        });
      }
    }

    // 4. Island Dalmatian stone townhouses & parish bell towers / monasteries
    if (zone.village) {
      const v = zone.village;
      const cellM = isTrueScale ? 15 : 5;
      const used = new Set<string>();
      for (let k = 0; k < v.count * 2 && used.size < v.count; k += 1) {
        const lon = v.centerLon + (rng() - 0.5) * v.spreadLon;
        const lat = v.centerLat + (rng() - 0.5) * v.spreadLat;
        const landPt = ensureLandPoint(lon, lat, isTrueScale ? 8 : 4);
        if (!landPt) continue;
        const pt = croatiaPointToScene(landPt, frame, 0, 0, sceneMetersPerNm);
        if (!inCorridor(pt)) continue;
        const key = `${Math.round(pt.x / cellM)}:${Math.round(pt.z / cellM)}`;
        if (used.has(key)) continue;
        const groundY = sampleGroundY(pt.x, pt.z);
        if (groundY < 0.7 || groundY > (isTrueScale ? 85 : 30)) continue;
        const gx1 = sampleGroundY(pt.x + 5, pt.z);
        const gx0 = sampleGroundY(pt.x - 5, pt.z);
        const gz1 = sampleGroundY(pt.x, pt.z + 5);
        const gz0 = sampleGroundY(pt.x, pt.z - 5);
        if (Math.hypot((gx1 - gx0) / 10, (gz1 - gz0) / 10) > 0.78) continue;

        used.add(key);
        const levels =
          v.levelsMin + Math.floor(rng() * (v.levelsMax - v.levelsMin + 1));
        buildings.push({
          x: pt.x,
          y: Math.max(0.85, groundY - 0.12),
          z: pt.z,
          widthM: (isTrueScale ? 7.2 + rng() * 5.6 : 2.6 + rng() * 1.8),
          depthM: (isTrueScale ? 6.0 + rng() * 4.4 : 2.2 + rng() * 1.5),
          yawRad: rng() * Math.PI,
          levels,
        });
      }

      if (v.towerLon && v.towerLat) {
        const landPt = ensureLandPoint(v.towerLon, v.towerLat, isTrueScale ? 12 : 5);
        if (landPt) {
          const tp = croatiaPointToScene(landPt, frame, 0, 0, sceneMetersPerNm);
          if (inCorridor(tp)) {
            const groundY = Math.max(0.9, sampleGroundY(tp.x, tp.z));
            towers.push({
              x: tp.x,
              y: groundY - 0.15,
              z: tp.z,
              yawRad: rng() * Math.PI,
              heightM: (v.towerHeightM ?? 18) * scaleFactor,
              kind: v.towerKind ?? 'dalmatian-campanile',
            });
          }
        }
      }
    }

    // 5. Cove pebble beaches + beach parasols
    if (zone.beaches) {
      for (const b of zone.beaches) {
        const nearest = findNearestCroatiaCoastPoint(b.lon, b.lat);
        const pt = croatiaPointToScene(nearest, frame, 0, 0, sceneMetersPerNm);
        if (!inCorridor(pt)) continue;
        const yawRad = geoYawToSceneYaw(b.yawDeg, frame);
        beaches.push({
          x: pt.x,
          z: pt.z,
          lengthM: b.lengthM * scaleFactor,
          yawRad,
        });
        if (b.parasols) {
          for (let p = 0; p < b.parasols; p += 1) {
            const off = (p - (b.parasols - 1) * 0.5) * 9.5 * scaleFactor;
            const px = pt.x + Math.cos(yawRad) * off;
            const pz = pt.z - Math.sin(yawRad) * off;
            const py = sampleGroundY(px, pz);
            if (py < 0.5 || py > (isTrueScale ? 3.0 : 1.6)) continue;
            furniture.push({
              x: px,
              y: py,
              z: pz,
              yawRad,
              kind: 'parasol',
            });
          }
        }
      }
    }

    // 6. Signature Jadrija Bathing Cabanas ("Kabine") along the boardwalk spit
    if (zone.id === 'jadrija') {
      const startGeo = { lon: 15.8473, lat: 43.7238 };
      const endGeo = { lon: 15.8469, lat: 43.7265 };
      const count = 24;
      for (let i = 0; i < count; i += 1) {
        const t = i / (count - 1);
        const rawLon = startGeo.lon + (endGeo.lon - startGeo.lon) * t;
        const rawLat = startGeo.lat + (endGeo.lat - startGeo.lat) * t;
        const landPt = ensureLandPoint(rawLon, rawLat, isTrueScale ? 11 : 4);
        if (!landPt) continue;
        const cp = croatiaPointToScene(landPt, frame, 0, 0, sceneMetersPerNm);
        if (!inCorridor(cp)) continue;
        const groundY = Math.max(0.75, sampleGroundY(cp.x, cp.z));
        cabanas.push({
          x: cp.x,
          y: groundY - 0.1,
          z: cp.z,
          yawRad: geoYawToSceneYaw(110, frame),
          widthM: 2.7 * scaleFactor,
          depthM: 2.9 * scaleFactor,
          heightM: 2.3 * scaleFactor,
          colorIndex: i % 5,
        });
      }
    }

    // 7. Signature Obonjan Resort Geodesic Glamping Domes & Timber Eco-Cabins
    if (zone.id === 'obonjan') {
      for (let i = 0; i < 28; i += 1) {
        const gLon = 15.7860 + (rng() - 0.5) * 0.0046;
        const gLat = 43.6800 + (rng() - 0.5) * 0.0085;
        const landPt = ensureLandPoint(gLon, gLat, isTrueScale ? 16 : 6);
        if (!landPt) continue;
        const gp = croatiaPointToScene(landPt, frame, 0, 0, sceneMetersPerNm);
        if (!inCorridor(gp)) continue;
        if (glamping.some((g) => Math.hypot(g.x - gp.x, g.z - gp.z) < 16 * scaleFactor)) continue;
        const groundY = sampleGroundY(gp.x, gp.z);
        if (groundY < 1.5 || groundY > (isTrueScale ? 60 : 25)) continue;
        glamping.push({
          x: gp.x,
          y: groundY - 0.1,
          z: gp.z,
          radiusM: (2.6 + rng() * 0.8) * scaleFactor,
          isTimberCabin: i % 3 === 0,
          yawRad: rng() * Math.PI * 2,
        });
      }
    }

    // 8. Coastal Lighthouses & Passage Sector Beacons
    if (zone.lighthouse) {
      const landPt = ensureLandPoint(
        zone.lighthouse.lon,
        zone.lighthouse.lat,
        isTrueScale ? 8 : 3,
      );
      if (landPt) {
        const lp = croatiaPointToScene(landPt, frame, 0, 0, sceneMetersPerNm);
        if (inCorridor(lp)) {
          lighthouses.push({
            x: lp.x,
            y: Math.max(0.8, sampleGroundY(lp.x, lp.z)),
            z: lp.z,
            heightM: zone.lighthouse.heightM,
          });
        }
      }
    }

    // 9. Curated coastal Aleppo pines, cypresses & olive trees framing harbors, coves & pine islands
    if (zone.id !== 'lupac-beacon') {
      const treeTarget =
        zone.id === 'obonjan' || zone.id === 'zlarin-luka' || zone.id === 'jadrija'
          ? 72
          : zone.id === 'prvic-luka' || zone.id === 'prvic-sepurine' || zone.id === 'tijat-tijascica'
            ? 52
            : 34;
      const spreadLon = zone.id === 'obonjan' ? 0.0074 : 0.0085;
      const spreadLat = zone.id === 'obonjan' ? 0.0115 : 0.0082;
      const anchorLon = zone.village?.centerLon ?? zone.centerLon;
      const anchorLat = zone.village?.centerLat ?? zone.centerLat;
      let addedZoneTrees = 0;

      for (let tIdx = 0; tIdx < treeTarget * 3 && addedZoneTrees < treeTarget; tIdx += 1) {
        const tLon = anchorLon + (rng() - 0.5) * spreadLon;
        const tLat = anchorLat + (rng() - 0.5) * spreadLat;
        const landPt = ensureLandPoint(tLon, tLat, isTrueScale ? 10 : 4);
        if (!landPt) continue;
        const tp = croatiaPointToScene(landPt, frame, 0, 0, sceneMetersPerNm);
        if (!inCorridor(tp)) continue;
        // Avoid placing trees directly inside buildings, cabanas, glamping domes or towers
        if (
          buildings.some((b) => Math.hypot(b.x - tp.x, b.z - tp.z) < 9.5 * scaleFactor) ||
          cabanas.some((c) => Math.hypot(c.x - tp.x, c.z - tp.z) < 6.5 * scaleFactor) ||
          glamping.some((g) => Math.hypot(g.x - tp.x, g.z - tp.z) < 7.0 * scaleFactor) ||
          towers.some((tw) => Math.hypot(tw.x - tp.x, tw.z - tp.z) < 10.0 * scaleFactor)
        ) {
          continue;
        }
        const ty = sampleGroundY(tp.x, tp.z);
        if (ty < 1.1 || ty > (isTrueScale ? 95 : 32)) continue;
        const roll = rng();
        const species = roll < 0.62 ? 0 : roll < 0.80 ? 1 : roll < 0.92 ? 2 : 3;
        const tScale = isTrueScale
          ? species === 0
            ? 2.1 + rng() * 1.1
            : species === 1
              ? 1.7 + rng() * 0.7
              : species === 2
                ? 1.5 + rng() * 0.6
                : 1.6 + rng() * 0.9
          : 0.34 + rng() * 0.14;

        coastalTreeList.push(tp.x, ty - 0.18, tp.z, tScale, rng() * Math.PI * 2, species);
        addedZoneTrees += 1;
      }
    }
  }

  return {
    piers,
    buildings,
    beaches,
    lighthouses,
    buoys,
    yachts,
    cabanas,
    glamping,
    furniture,
    towers,
    coastalTrees: new Float32Array(coastalTreeList),
  };
}
