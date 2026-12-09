import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import {
  createCroatiaRouteFrame,
  findNearestCroatiaCoastPoint,
  isCroatiaPassage,
} from '../world/croatiaCoast.js';
import { CROATIA_NM_TO_WORLD_M, PASSAGE_NM_TO_WORLD_M } from '../world/navigationTerrain';
import { SIBENIK_NAVILY_ZONES } from '../world/sibenikAnchorages';
import type { WorldHub } from '../types/sailing';
import { HARBOUR_TUNING } from './tuning';
import type { ActiveHarbourPort, BerthSlot } from './types';

interface CroatiaMainHarborSpec {
  id: string;
  name: string;
  lon: number;
  lat: number;
  chandleryTier: 1 | 2 | 3;
}

const CROATIA_ACTIVE_PORTS: readonly CroatiaMainHarborSpec[] = [
  { id: 'croatia-zadar', name: 'Zadar Riva & Sea Organ', lon: 15.221, lat: 44.116, chandleryTier: 3 },
  { id: 'croatia-kornati', name: 'Kornati Piškera Marina', lon: 15.326, lat: 43.784, chandleryTier: 1 },
  { id: 'croatia-sibenik', name: 'Šibenik Riva & Kanal Harbor', lon: 15.8515, lat: 43.7222, chandleryTier: 3 },
  { id: 'croatia-skradin', name: 'Skradin ACI Marina & Krka Quay', lon: 15.9222, lat: 43.8162, chandleryTier: 2 },
  { id: 'croatia-split', name: 'Split Diocletian Riva', lon: 16.439, lat: 43.505, chandleryTier: 3 },
  { id: 'croatia-hvar', name: 'Hvar & Fortica Harbor', lon: 16.442, lat: 43.171, chandleryTier: 2 },
  { id: 'croatia-korcula', name: 'Korčula Old Town Quay', lon: 17.136, lat: 42.961, chandleryTier: 2 },
  { id: 'croatia-dubrovnik', name: 'Dubrovnik Old Port & Gruž', lon: 18.111, lat: 42.64, chandleryTier: 3 },
];

const WEB_MERCATOR_R = 6378137;

function projectMercator(lon: number, lat: number): { east: number; north: number } {
  const lonRad = (lon * Math.PI) / 180;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  return {
    east: WEB_MERCATOR_R * lonRad,
    north: WEB_MERCATOR_R * Math.log(Math.tan(Math.PI / 4 + latRad / 2)),
  };
}

export function normalizeDeg360(deg: number): number {
  const d = deg % 360;
  return d < 0 ? d + 360 : d;
}

export function vectorToHeadingDeg(dirX: number, dirZ: number): number {
  return normalizeDeg360((Math.atan2(dirX, -dirZ) * 180) / Math.PI);
}

const NEIGHBOUR_COLORS = [0xf4f1ea, 0x1e3a5f, 0x365b7d, 0xded7c8];

function makeSternToNeighbours(
  quayX: number,
  quayZ: number,
  waterDirX: number,
  waterDirZ: number,
  tanX: number,
  tanZ: number,
  targetHeadingDeg: number,
  seedOffset: number,
): BerthSlot['neighbourSlips'] {
  const offsets = [-8.5, 8.5];
  return offsets.map((tanOff, i) => ({
    worldX: quayX + tanX * tanOff + waterDirX * 6.8,
    worldZ: quayZ + tanZ * tanOff + waterDirZ * 6.8,
    headingDeg: normalizeDeg360(targetHeadingDeg + (i === 0 ? 1.5 : -2.0)),
    lengthM: 10.4 + ((seedOffset + i) % 3) * 1.1,
    hullColorHex: NEIGHBOUR_COLORS[(seedOffset + i) % NEIGHBOUR_COLORS.length],
    phase: (seedOffset * 1.3 + i * 2.1) % (Math.PI * 2),
  }));
}

export function geoToCroatiaWorldAndRoute(
  lon: number,
  lat: number,
  frame: ReturnType<typeof createCroatiaRouteFrame>,
): { worldX: number; worldZ: number; routeXNm: number; routeZNm: number } {
  const p = projectMercator(lon, lat);
  const dE = p.east - frame.start.east;
  const dN = p.north - frame.start.north;
  const routeXNm = (dE * frame.forward.east + dN * frame.forward.north) / frame.projectedMetersPerNm;
  const routeZNm = (dE * frame.left.east + dN * frame.left.north) / frame.projectedMetersPerNm;
  const worldX = (routeXNm * frame.forward.east + routeZNm * frame.left.east) * CROATIA_NM_TO_WORLD_M;
  const worldZ = -(routeXNm * frame.forward.north + routeZNm * frame.left.north) * CROATIA_NM_TO_WORLD_M;
  return { worldX, worldZ, routeXNm, routeZNm };
}

function buildCroatiaMainPort(
  spec: CroatiaMainHarborSpec,
  frame: ReturnType<typeof createCroatiaRouteFrame>,
  index: number,
): ActiveHarbourPort {
  const nearestShore = findNearestCroatiaCoastPoint(spec.lon, spec.lat);
  const waterWorld = geoToCroatiaWorldAndRoute(spec.lon, spec.lat, frame);
  const shoreWorld = geoToCroatiaWorldAndRoute(nearestShore.lon, nearestShore.lat, frame);

  const rawDx = waterWorld.worldX - shoreWorld.worldX;
  const rawDz = waterWorld.worldZ - shoreWorld.worldZ;
  const rawLen = Math.hypot(rawDx, rawDz);
  const waterDirX = rawLen > 1e-3 ? rawDx / rawLen : 0;
  const waterDirZ = rawLen > 1e-3 ? rawDz / rawLen : 1;
  const tanX = -waterDirZ;
  const tanZ = waterDirX;

  // Place quay face slightly seaward of jagged shoreline polygon edge so stern-to basin stays cleanly navigable
  const quayEdgeDistM = Math.min(Math.max(rawLen * 0.45, 16), 34);
  const quayX = shoreWorld.worldX + waterDirX * quayEdgeDistM;
  const quayZ = shoreWorld.worldZ + waterDirZ * quayEdgeDistM;
  const bowOutHeading = vectorToHeadingDeg(waterDirX, waterDirZ);
  const boatCenterOffsetM = HARBOUR_TUNING.sternToQuayGapM + 5.2;

  const makeSternBerth = (idSuffix: string, label: string, tanOffsetM: number, seed: number): BerthSlot => {
    const qx = quayX + tanX * tanOffsetM;
    const qz = quayZ + tanZ * tanOffsetM;
    const tx = qx + waterDirX * boatCenterOffsetM;
    const tz = qz + waterDirZ * boatCenterOffsetM;
    const nmDeltaX = tx - waterWorld.worldX;
    const nmDeltaZ = tz - waterWorld.worldZ;
    const routeXNm =
      waterWorld.routeXNm + (nmDeltaX * frame.forward.east - nmDeltaZ * frame.forward.north) / CROATIA_NM_TO_WORLD_M;
    const routeZNm =
      waterWorld.routeZNm + (nmDeltaX * frame.left.east - nmDeltaZ * frame.left.north) / CROATIA_NM_TO_WORLD_M;
    return {
      id: `${spec.id}:${idSuffix}`,
      portId: spec.id,
      label,
      kind: 'stern-to',
      quayWorldX: qx,
      quayWorldZ: qz,
      routeXNm,
      routeZNm,
      waterDirX,
      waterDirZ,
      targetHeadingDeg: bowOutHeading,
      targetCenterX: tx,
      targetCenterZ: tz,
      berthWidthM: 6.4,
      depthM: 5.5,
      neighbourSlips: makeSternToNeighbours(qx, qz, waterDirX, waterDirZ, tanX, tanZ, bowOutHeading, seed),
      occupied: false,
      hasShorePower: true,
    };
  };

  const fuelQuayX = quayX - tanX * 24;
  const fuelQuayZ = quayZ - tanZ * 24;
  const alongsideHeading = normalizeDeg360(bowOutHeading + 90);
  const fuelBerth: BerthSlot = {
    id: `${spec.id}:fuel-1`,
    portId: spec.id,
    label: 'Fuel & Charter Quay F-01 (Alongside)',
    kind: 'fuel-quay',
    quayWorldX: fuelQuayX,
    quayWorldZ: fuelQuayZ,
    routeXNm: waterWorld.routeXNm,
    routeZNm: waterWorld.routeZNm,
    waterDirX,
    waterDirZ,
    targetHeadingDeg: alongsideHeading,
    targetCenterX: fuelQuayX + waterDirX * 3.2,
    targetCenterZ: fuelQuayZ + waterDirZ * 3.2,
    berthWidthM: 8.0,
    depthM: 4.8,
    neighbourSlips: [],
    occupied: false,
    hasShorePower: true,
  };

  const berths: BerthSlot[] = [
    makeSternBerth('b-01', 'Berth B-01 · Stern-to · Shore Power', 0, index * 3 + 1),
    makeSternBerth('b-02', 'Berth B-02 · Stern-to · Town Quay', 17, index * 3 + 2),
    fuelBerth,
  ];

  const mainBerth = berths[0];
  return {
    id: spec.id,
    name: spec.name,
    region: 'croatia-main',
    hubId: spec.id,
    chandleryTier: spec.chandleryTier,
    centerWorldX: mainBerth.targetCenterX,
    centerWorldZ: mainBerth.targetCenterZ,
    routeXNm: mainBerth.routeXNm,
    routeZNm: mainBerth.routeZNm,
    harbourRadiusM: HARBOUR_TUNING.harbourZoneRadiusM,
    berthExemptRadiusM: 220,
    dinghyLandingX: quayX + tanX * 9,
    dinghyLandingZ: quayZ + tanZ * 9,
    berths,
    quayWallPointX: quayX,
    quayWallPointZ: quayZ,
    quayWaterDirX: waterDirX,
    quayWaterDirZ: waterDirZ,
    quaySpanHalfM: 42,
  };
}

function buildNavilyZonePort(
  zone: (typeof SIBENIK_NAVILY_ZONES)[number],
  frame: ReturnType<typeof createCroatiaRouteFrame>,
  index: number,
): ActiveHarbourPort {
  const center = geoToCroatiaWorldAndRoute(zone.centerLon, zone.centerLat, frame);
  const berths: BerthSlot[] = [];
  let quayX = center.worldX;
  let quayZ = center.worldZ;
  let waterDirX = 0;
  let waterDirZ = 1;

  if (zone.piers && zone.piers.length > 0) {
    const p = zone.piers[0];
    const shore = geoToCroatiaWorldAndRoute(p.shoreLon, p.shoreLat, frame);
    const bearingRad = (p.seaBearingDeg * Math.PI) / 180;
    waterDirX = Math.sin(bearingRad);
    waterDirZ = -Math.cos(bearingRad);
    const tanX = -waterDirZ;
    const tanZ = waterDirX;
    const endDist = Math.min(p.lengthM, 36);
    quayX = shore.worldX + waterDirX * endDist;
    quayZ = shore.worldZ + waterDirZ * endDist;
    const bowHeading = vectorToHeadingDeg(waterDirX, waterDirZ);

    berths.push({
      id: `navily-${zone.id}:quay-1`,
      portId: `navily-${zone.id}`,
      label: `${zone.name.split('(')[0].trim()} Quay Q-01 · Stern-to`,
      kind: 'stern-to',
      quayWorldX: quayX,
      quayWorldZ: quayZ,
      routeXNm: center.routeXNm,
      routeZNm: center.routeZNm,
      waterDirX,
      waterDirZ,
      targetHeadingDeg: bowHeading,
      targetCenterX: quayX + waterDirX * (HARBOUR_TUNING.sternToQuayGapM + 5.0),
      targetCenterZ: quayZ + waterDirZ * (HARBOUR_TUNING.sternToQuayGapM + 5.0),
      berthWidthM: 6.2,
      depthM: 4.5,
      neighbourSlips: makeSternToNeighbours(quayX, quayZ, waterDirX, waterDirZ, tanX, tanZ, bowHeading, index + 7),
      occupied: false,
      hasShorePower: true,
    });
  }

  if (zone.buoyField) {
    const buoy = geoToCroatiaWorldAndRoute(zone.buoyField.originLon, zone.buoyField.originLat, frame);
    const bearRad = (zone.buoyField.bearingDeg * Math.PI) / 180;
    const bDirX = Math.sin(bearRad);
    const bDirZ = -Math.cos(bearRad);
    berths.push({
      id: `navily-${zone.id}:buoy-1`,
      portId: `navily-${zone.id}`,
      label: `${zone.name.split('(')[0].trim()} Navily Buoy #1`,
      kind: 'mooring-buoy',
      quayWorldX: buoy.worldX,
      quayWorldZ: buoy.worldZ,
      routeXNm: buoy.routeXNm,
      routeZNm: buoy.routeZNm,
      waterDirX: bDirX,
      waterDirZ: bDirZ,
      targetHeadingDeg: vectorToHeadingDeg(bDirX, bDirZ),
      targetCenterX: buoy.worldX + bDirX * 4.5,
      targetCenterZ: buoy.worldZ + bDirZ * 4.5,
      berthWidthM: 12,
      depthM: 8.5,
      neighbourSlips: [],
      occupied: false,
      hasShorePower: false,
    });
  }

  if (berths.length === 0) {
    // Anchorage-only Navily cove: still allow dinghy ashore & mooring-buoy style reserve point
    berths.push({
      id: `navily-${zone.id}:cove-1`,
      portId: `navily-${zone.id}`,
      label: `${zone.name.split('(')[0].trim()} Cove Buoy`,
      kind: 'mooring-buoy',
      quayWorldX: center.worldX,
      quayWorldZ: center.worldZ,
      routeXNm: center.routeXNm,
      routeZNm: center.routeZNm,
      waterDirX: 0,
      waterDirZ: -1,
      targetHeadingDeg: 0,
      targetCenterX: center.worldX,
      targetCenterZ: center.worldZ - 4.5,
      berthWidthM: 14,
      depthM: 7.0,
      neighbourSlips: [],
      occupied: false,
      hasShorePower: false,
    });
  }

  return {
    id: `navily-${zone.id}`,
    name: zone.name,
    region: 'sibenik-navily',
    hubId: 'croatia-sibenik',
    chandleryTier: 1,
    centerWorldX: center.worldX,
    centerWorldZ: center.worldZ,
    routeXNm: center.routeXNm,
    routeZNm: center.routeZNm,
    harbourRadiusM: 950,
    berthExemptRadiusM: 180,
    dinghyLandingX: quayX,
    dinghyLandingZ: quayZ,
    berths,
    quayWallPointX: quayX,
    quayWallPointZ: quayZ,
    quayWaterDirX: waterDirX,
    quayWaterDirZ: waterDirZ,
    quaySpanHalfM: 28,
  };
}

function buildTradeWindPort(
  hub: WorldHub,
  isDestination: boolean,
  totalDistanceNm: number,
): ActiveHarbourPort {
  const routeXNm = isDestination ? totalDistanceNm : 0;
  const centerX = routeXNm * PASSAGE_NM_TO_WORLD_M;
  const centerZ = 0;
  // Trade-wind destination islands sit east (+X) of anchorage, departure islands west (-X)
  const waterDirX = isDestination ? -1 : 1;
  const waterDirZ = 0;
  const tanX = 0;
  const tanZ = -1;
  const quayX = centerX - waterDirX * 38;
  const quayZ = centerZ;
  const headingDeg = vectorToHeadingDeg(waterDirX, waterDirZ);

  const sternBerth: BerthSlot = {
    id: `${hub.id}:b-01`,
    portId: hub.id,
    label: 'Trade Pier B-01 · Stern-to · Shore Power',
    kind: 'stern-to',
    quayWorldX: quayX,
    quayWorldZ: quayZ,
    routeXNm,
    routeZNm: 0,
    waterDirX,
    waterDirZ,
    targetHeadingDeg: headingDeg,
    targetCenterX: quayX + waterDirX * (HARBOUR_TUNING.sternToQuayGapM + 5.2),
    targetCenterZ: quayZ,
    berthWidthM: 6.8,
    depthM: 6.0,
    neighbourSlips: makeSternToNeighbours(quayX, quayZ, waterDirX, waterDirZ, tanX, tanZ, headingDeg, hub.orderIndex),
    occupied: false,
    hasShorePower: true,
  };

  const fuelBerth: BerthSlot = {
    id: `${hub.id}:fuel-1`,
    portId: hub.id,
    label: 'Bunkering Quay F-01 (Alongside)',
    kind: 'fuel-quay',
    quayWorldX: quayX,
    quayWorldZ: quayZ - 18,
    routeXNm,
    routeZNm: 0,
    waterDirX,
    waterDirZ,
    targetHeadingDeg: 0,
    targetCenterX: quayX + waterDirX * 3.4,
    targetCenterZ: quayZ - 18,
    berthWidthM: 8.5,
    depthM: 5.5,
    neighbourSlips: [],
    occupied: false,
    hasShorePower: true,
  };

  return {
    id: hub.id,
    name: hub.name,
    region: 'trade-wind',
    hubId: hub.id,
    chandleryTier: hub.chandleryTier,
    centerWorldX: centerX,
    centerWorldZ: centerZ,
    routeXNm,
    routeZNm: 0,
    harbourRadiusM: HARBOUR_TUNING.harbourZoneRadiusM,
    berthExemptRadiusM: 180,
    dinghyLandingX: quayX,
    dinghyLandingZ: quayZ + 12,
    berths: [sternBerth, fuelBerth],
    quayWallPointX: quayX,
    quayWallPointZ: quayZ,
    quayWaterDirX: waterDirX,
    quayWaterDirZ: waterDirZ,
    quaySpanHalfM: 36,
  };
}

const croatiaCache = new Map<string, ActiveHarbourPort[]>();

/**
 * Returns ONLY designated active ports & Navily anchorages for the active passage.
 * Random open coastlines / mid-ocean waters never get phantom ports.
 */
export function getActiveHarboursForPassage(
  fromHubId: string,
  toHubId: string,
  totalDistanceNm: number,
): ActiveHarbourPort[] {
  const fromHub = HANDCRAFTED_HUBS.find((h) => h.id === fromHubId);
  const toHub = HANDCRAFTED_HUBS.find((h) => h.id === toHubId);
  if (!fromHub || !toHub || totalDistanceNm <= 0) return [];

  if (isCroatiaPassage(fromHubId, toHubId)) {
    const key = `${fromHubId}:${toHubId}:${totalDistanceNm}`;
    const cached = croatiaCache.get(key);
    if (cached) return cached;

    const frame = createCroatiaRouteFrame(fromHub, toHub, totalDistanceNm);
    const ports: ActiveHarbourPort[] = [
      ...CROATIA_ACTIVE_PORTS.map((spec, idx) => buildCroatiaMainPort(spec, frame, idx)),
      ...SIBENIK_NAVILY_ZONES.map((zone, idx) => buildNavilyZonePort(zone, frame, idx)),
    ];
    croatiaCache.set(key, ports);
    return ports;
  }

  return [
    buildTradeWindPort(fromHub, false, totalDistanceNm),
    buildTradeWindPort(toHub, true, totalDistanceNm),
  ];
}

export function getCroatiaPortSpecsCount(): number {
  return CROATIA_ACTIVE_PORTS.length;
}

export function isActiveCroatiaWaterfront(lon: number, lat: number): boolean {
  return CROATIA_ACTIVE_PORTS.some((p) => Math.hypot(p.lon - lon, p.lat - lat) < 0.03);
}
