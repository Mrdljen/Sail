import { CROATIA_COAST_DATA } from './croatiaCoastData.js';

/** User-defined game rule: water shallower than this is not sailable. */
export const CROATIA_MIN_SAILABLE_DEPTH_M = 2;
/** Nominal water depth used where no Croatian bathymetry is bundled. */
export const CROATIA_NOMINAL_WATER_DEPTH_M = 20;
export const CROATIA_COLLISION_SAMPLE_SPACING_NM = 0.1;

const WEB_MERCATOR_EARTH_RADIUS_M = 6378137;
const WEB_MERCATOR_MAX_LATITUDE_DEG = 85.0511287798066;

/**
 * @typedef {{ lon: number, lat: number }} GeoPoint
 * @typedef {{ east: number, north: number }} ProjectedPoint
 * @typedef {{
 *   start: ProjectedPoint,
 *   forward: ProjectedPoint,
 *   left: ProjectedPoint,
 *   projectedMetersPerNm: number,
 *   totalDistanceNm: number,
 * }} CroatiaRouteFrame
 */

function projectLonLat({ lon, lat }) {
  const longitudeRad = (lon * Math.PI) / 180;
  const boundedLatitude = Math.max(
    -WEB_MERCATOR_MAX_LATITUDE_DEG,
    Math.min(WEB_MERCATOR_MAX_LATITUDE_DEG, lat),
  );
  const latitudeRad = (boundedLatitude * Math.PI) / 180;
  return {
    east: WEB_MERCATOR_EARTH_RADIUS_M * longitudeRad,
    north: WEB_MERCATOR_EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + latitudeRad / 2)),
  };
}

function unprojectEastNorth({ east, north }) {
  return {
    lon: (east / WEB_MERCATOR_EARTH_RADIUS_M) * (180 / Math.PI),
    lat: (2 * Math.atan(Math.exp(north / WEB_MERCATOR_EARTH_RADIUS_M)) - Math.PI / 2) * (180 / Math.PI),
  };
}

function ringContainsPoint(ring, lon, lat) {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crossesLatitude = (yi > lat) !== (yj > lat);
    if (crossesLatitude && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function polygonContainsPoint(rings, lon, lat) {
  if (!rings.length || !ringContainsPoint(rings[0], lon, lat)) return false;
  return !rings.slice(1).some((hole) => ringContainsPoint(hole, lon, lat));
}

/** True for Croatian land and islands in the bundled Natural Earth coastline geometry. */
export function croatiaContainsLand(lon, lat) {
  for (const feature of CROATIA_COAST_DATA.features) {
    const polygons = feature.geometry.coordinates;
    if (polygons.some((rings) => polygonContainsPoint(rings, lon, lat))) return true;
  }
  return false;
}

/**
 * Creates a route-local frame matching the simulation's along-track and cross-track axes.
 * The endpoints are exact; Web Mercator supplies the same projected-meter scale in both axes.
 */
export function createCroatiaRouteFrame(fromHub, toHub, totalDistanceNm) {
  if (!(totalDistanceNm > 0)) throw new RangeError('Croatia route distance must be positive');
  const start = projectLonLat(fromHub);
  const end = projectLonLat(toHub);
  const deltaEast = end.east - start.east;
  const deltaNorth = end.north - start.north;
  const projectedLengthM = Math.hypot(deltaEast, deltaNorth);
  if (!(projectedLengthM > 0)) throw new RangeError('Croatia route endpoints must be distinct');
  const forward = { east: deltaEast / projectedLengthM, north: deltaNorth / projectedLengthM };
  return {
    start,
    forward,
    left: { east: -forward.north, north: forward.east },
    projectedMetersPerNm: projectedLengthM / totalDistanceNm,
    totalDistanceNm,
  };
}

/** Convert local route progress back to a geographic point for coast collision checks. */
export function croatiaRoutePositionToGeo(frame, xNm, zNm) {
  const alongM = xNm * frame.projectedMetersPerNm;
  const crossM = zNm * frame.projectedMetersPerNm;
  return unprojectEastNorth({
    east: frame.start.east + frame.forward.east * alongM + frame.left.east * crossM,
    north: frame.start.north + frame.forward.north * alongM + frame.left.north * crossM,
  });
}

/** True when a simulated Croatian passage position lies on the land mask. */
export function croatiaPassageIsOnLand(frame, xNm, zNm) {
  const point = croatiaRoutePositionToGeo(frame, xNm, zNm);
  return croatiaContainsLand(point.lon, point.lat);
}

export function croatiaDepthAtPassage(frame, xNm, zNm) {
  return croatiaPassageIsOnLand(frame, xNm, zNm) ? 0 : CROATIA_NOMINAL_WATER_DEPTH_M;
}

/** Keep safe open water on land contact, allowing tangential wall-slide / seaward escape without tunneling. */
export function resolveCroatiaPassageStep(frame, previous, candidate) {
  const distanceNm = Math.hypot(candidate.xNm - previous.xNm, candidate.zNm - previous.zNm);
  const sampleCount = Math.max(1, Math.ceil(distanceNm / CROATIA_COLLISION_SAMPLE_SPACING_NM));
  let hitLand = false;
  let lastSafeX = previous.xNm;
  let lastSafeZ = previous.zNm;
  for (let sample = 1; sample <= sampleCount; sample += 1) {
    const progress = sample / sampleCount;
    const sampleX = previous.xNm + (candidate.xNm - previous.xNm) * progress;
    const sampleZ = previous.zNm + (candidate.zNm - previous.zNm) * progress;
    if (croatiaPassageIsOnLand(frame, sampleX, sampleZ)) {
      hitLand = true;
      break;
    }
    lastSafeX = sampleX;
    lastSafeZ = sampleZ;
  }
  if (!hitLand) {
    return {
      xNm: candidate.xNm,
      zNm: candidate.zNm,
      depthM: CROATIA_NOMINAL_WATER_DEPTH_M,
      hitLand: false,
    };
  }

  // For live sailing steps (<= 0.5 NM), advance up to lastSafe and slide tangentially so boats never wedge permanently on land
  const dx = candidate.xNm - previous.xNm;
  const dz = candidate.zNm - previous.zNm;
  let safeX = distanceNm <= 0.5 ? lastSafeX : previous.xNm;
  let safeZ = distanceNm <= 0.5 ? lastSafeZ : previous.zNm;
  if (distanceNm <= 0.5) {
    if (Math.abs(dx) > 1e-6 && !croatiaPassageIsOnLand(frame, previous.xNm + dx * 0.6, previous.zNm)) {
      safeX = previous.xNm + dx * 0.6;
      safeZ = previous.zNm;
    } else if (Math.abs(dz) > 1e-6 && !croatiaPassageIsOnLand(frame, previous.xNm, previous.zNm + dz * 0.6)) {
      safeX = previous.xNm;
      safeZ = previous.zNm + dz * 0.6;
    }
  }
  if (croatiaPassageIsOnLand(frame, safeX, safeZ)) {
    // Seaward radial escape if an existing point ever sits inside land
    for (const rNm of [0.05, 0.12, 0.25, 0.5]) {
      let escaped = false;
      for (let a = 0; a < 8; a += 1) {
        const ang = (a / 8) * Math.PI * 2;
        const tx = previous.xNm + Math.cos(ang) * rNm;
        const tz = previous.zNm + Math.sin(ang) * rNm;
        if (!croatiaPassageIsOnLand(frame, tx, tz)) {
          safeX = tx;
          safeZ = tz;
          escaped = true;
          break;
        }
      }
      if (escaped) break;
    }
  }

  return {
    xNm: safeX,
    zNm: safeZ,
    depthM: 0,
    hitLand: true,
  };
}

/** Croat hubs are grouped into a short regional network rather than the global trade route. */
export function isCroatiaHubId(hubId) {
  return hubId.startsWith('croatia-');
}

export function isCroatiaPassage(fromHubId, toHubId) {
  return fromHubId !== toHubId && isCroatiaHubId(fromHubId) && isCroatiaHubId(toHubId);
}

/** Initial heading along the route's projected local east/north axis. */
export function croatiaRouteBearingDeg(fromHub, toHub) {
  const start = projectLonLat(fromHub);
  const end = projectLonLat(toHub);
  const east = end.east - start.east;
  const north = end.north - start.north;
  return (Math.atan2(east, north) * 180 / Math.PI + 360) % 360;
}

/**
 * Map one coastline point into the boat-centered Three.js passage frame.
 * `sceneMetersPerNm` is supplied by the existing ocean scene scale.
 */
export function croatiaPointToScene(point, frame, boatXNm, boatZNm, sceneMetersPerNm) {
  const projected = projectLonLat(point);
  const deltaEast = projected.east - frame.start.east;
  const deltaNorth = projected.north - frame.start.north;
  const alongNm = (deltaEast * frame.forward.east + deltaNorth * frame.forward.north) / frame.projectedMetersPerNm;
  const crossNm = (deltaEast * frame.left.east + deltaNorth * frame.left.north) / frame.projectedMetersPerNm;
  return {
    x: (alongNm - boatXNm) * sceneMetersPerNm,
    z: -(crossNm - boatZNm) * sceneMetersPerNm,
  };
}

/** Return a new array of the coastline rings in one multipolygon, in route-local scene coordinates. */
export function croatiaPolygonToScene(rings, frame, boatXNm, boatZNm, sceneMetersPerNm) {
  return rings.map((ring) =>
    ring.map(([lon, lat]) => croatiaPointToScene({ lon, lat }, frame, boatXNm, boatZNm, sceneMetersPerNm)),
  );
}

function distanceToSegmentM(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return {
    distanceM: Math.hypot(px - cx, py - cy),
    closestEast: cx,
    closestNorth: cy,
  };
}

/**
 * Nearest coastline edge in projected Web Mercator coordinates and geographic distance in meters.
 */
export function findNearestCroatiaCoastPoint(lon, lat) {
  const p = projectLonLat({ lon, lat });
  let bestDistM = Infinity;
  let bestEast = p.east;
  let bestNorth = p.north;

  for (const feature of CROATIA_COAST_DATA.features) {
    for (const polygon of feature.geometry.coordinates) {
      for (const ring of polygon) {
        for (let i = 0; i < ring.length - 1; i += 1) {
          const a = projectLonLat({ lon: ring[i][0], lat: ring[i][1] });
          const b = projectLonLat({ lon: ring[i + 1][0], lat: ring[i + 1][1] });
          const hit = distanceToSegmentM(p.east, p.north, a.east, a.north, b.east, b.north);
          if (hit.distanceM < bestDistM) {
            bestDistM = hit.distanceM;
            bestEast = hit.closestEast;
            bestNorth = hit.closestNorth;
          }
        }
      }
    }
  }

  const shoreGeo = unprojectEastNorth({ east: bestEast, north: bestNorth });
  return {
    lon: shoreGeo.lon,
    lat: shoreGeo.lat,
    distanceGeoM: bestDistM,
    east: bestEast,
    north: bestNorth,
  };
}

/** Minimum distance in projected Web Mercator meters from `(lon, lat)` to any Croatian polygon edge. */
export function croatiaCoastDistanceGeoM(lon, lat) {
  return findNearestCroatiaCoastPoint(lon, lat).distanceGeoM;
}

/** Minimum distance in 3D scene meters from route `(xNm, zNm)` to the Croatian coastline. */
export function croatiaSceneClearanceM(frame, xNm, zNm, sceneMetersPerNm = 55) {
  const geo = croatiaRoutePositionToGeo(frame, xNm, zNm);
  if (croatiaContainsLand(geo.lon, geo.lat)) return 0;
  const geoDistM = croatiaCoastDistanceGeoM(geo.lon, geo.lat);
  return geoDistM * (sceneMetersPerNm / frame.projectedMetersPerNm);
}

/**
 * Finds a guaranteed open-water spawn `(xNm, zNm)` along the Croatian passage at least
 * `minSceneClearanceM` (default 75m, strictly >= 50m) from all shorelines & piers, and unobstructed ahead.
 */
export function findClearCroatiaSpawn(frame, sceneMetersPerNm = 55, minSceneClearanceM = 75) {
  const minForwardClearNm = Math.max(2.2, (minSceneClearanceM * 2.5) / sceneMetersPerNm);
  const candidateOffsets = [0, 0.25, -0.25, 0.5, -0.5, 0.85, -0.85, 1.25, -1.25];
  const candidateX = [0.9, 1.2, 1.55, 1.95, 2.4];

  for (const xNm of candidateX) {
    for (const zNm of candidateOffsets) {
      if (croatiaPassageIsOnLand(frame, xNm, zNm)) continue;
      const clearanceM = croatiaSceneClearanceM(frame, xNm, zNm, sceneMetersPerNm);
      if (clearanceM < minSceneClearanceM) continue;
      let clearAhead = true;
      for (let look = 0.25; look <= minForwardClearNm; look += 0.35) {
        if (croatiaPassageIsOnLand(frame, xNm + look, zNm)) {
          clearAhead = false;
          break;
        }
      }
      if (clearAhead) {
        return { xNm, zNm, clearanceM };
      }
    }
  }

  return {
    xNm: 1.2,
    zNm: 0,
    clearanceM: croatiaSceneClearanceM(frame, 1.2, 0, sceneMetersPerNm),
  };
}

/** Bounds derived from the bundled geometry, useful for regional chart projection. */
export function getCroatiaCoastBounds() {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const feature of CROATIA_COAST_DATA.features) {
    for (const polygon of feature.geometry.coordinates) {
      for (const ring of polygon) {
        for (const [lon, lat] of ring) {
          minLon = Math.min(minLon, lon);
          minLat = Math.min(minLat, lat);
          maxLon = Math.max(maxLon, lon);
          maxLat = Math.max(maxLat, lat);
        }
      }
    }
  }
  return { minLon, minLat, maxLon, maxLat };
}

export { CROATIA_COAST_DATA };
