import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import { createCroatiaRouteFrame, isCroatiaPassage } from '../world/croatiaCoast.js';
import { CROATIA_NM_TO_WORLD_M, PASSAGE_NM_TO_WORLD_M } from '../world/navigationTerrain';
import { HARBOUR_TUNING } from './tuning';
import { getActiveHarboursForPassage, normalizeDeg360 } from './portCatalog';
import type { ActiveHarbourPort, BerthAlignmentTelemetry, BerthSlot } from './types';

export interface BoatWorldPose {
  worldX: number;
  worldZ: number;
  headingDeg: number;
  surgeVelMs: number;
  swayVelMs: number;
}

export function signedAngleDiffDeg(actualDeg: number, targetDeg: number): number {
  let diff = ((actualDeg - targetDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

/**
 * Converts simulation passage coordinates (xNm, zNm) into the same compass-aligned
 * world metric frame (worldX = East, worldZ = -North) used by SailingSceneController.
 */
export function passagePosToWorldM(
  xNm: number,
  zNm: number,
  fromHubId: string,
  toHubId: string,
  totalDistanceNm: number,
): { worldX: number; worldZ: number } {
  if (isCroatiaPassage(fromHubId, toHubId)) {
    const fromHub = HANDCRAFTED_HUBS.find((h) => h.id === fromHubId);
    const toHub = HANDCRAFTED_HUBS.find((h) => h.id === toHubId);
    if (fromHub && toHub && totalDistanceNm > 0) {
      const rf = createCroatiaRouteFrame(fromHub, toHub, totalDistanceNm);
      return {
        worldX: (xNm * rf.forward.east + zNm * rf.left.east) * CROATIA_NM_TO_WORLD_M,
        worldZ: -(xNm * rf.forward.north + zNm * rf.left.north) * CROATIA_NM_TO_WORLD_M,
      };
    }
  }
  return {
    worldX: xNm * PASSAGE_NM_TO_WORLD_M,
    worldZ: zNm * PASSAGE_NM_TO_WORLD_M,
  };
}

/**
 * Converts a boat velocity (surgeVelMs along bow, swayVelMs toward starboard)
 * into world meters/second (+X East, +Z South).
 */
export function boatVelocityToWorldMs(
  headingDeg: number,
  surgeVelMs: number,
  swayVelMs: number,
): { vx: number; vz: number } {
  const hRad = (normalizeDeg360(headingDeg) * Math.PI) / 180;
  const fwdX = Math.sin(hRad);
  const fwdZ = -Math.cos(hRad);
  const stbdX = Math.cos(hRad);
  const stbdZ = Math.sin(hRad);
  return {
    vx: fwdX * surgeVelMs + stbdX * swayVelMs,
    vz: fwdZ * surgeVelMs + stbdZ * swayVelMs,
  };
}

/**
 * Finds the nearest designated active port within its VHF Harbour Zone.
 * Returns null in open sea or alongside arbitrary non-port coastline.
 */
export function findNearestActiveHarbour(
  ports: ActiveHarbourPort[],
  worldX: number,
  worldZ: number,
): {
  port: ActiveHarbourPort;
  distanceToPortM: number;
  distanceToDinghyM: number;
  inHarbourZone: boolean;
  withinDinghyRadius: boolean;
} | null {
  let best: ActiveHarbourPort | null = null;
  let bestDist = Infinity;

  for (const port of ports) {
    const d = Math.hypot(worldX - port.centerWorldX, worldZ - port.centerWorldZ);
    if (d <= port.harbourRadiusM && d < bestDist) {
      best = port;
      bestDist = d;
    }
  }

  if (!best) return null;
  const distanceToDinghyM = Math.hypot(worldX - best.dinghyLandingX, worldZ - best.dinghyLandingZ);
  return {
    port: best,
    distanceToPortM: bestDist,
    distanceToDinghyM,
    inHarbourZone: bestDist <= best.harbourRadiusM,
    withinDinghyRadius: distanceToDinghyM <= HARBOUR_TUNING.dinghyMaxDistM,
  };
}

/**
 * Computes Elite/Star-Citizen-style alignment reticle metrics relative to an assigned berth:
 *  - lateralOffsetM: signed distance across the slip (+ = starboard of slot centerline)
 *  - sternGapM: longitudinal offset along waterDir (+ = seaward of ideal target spot)
 *  - yawErrorDeg: boat heading error vs ideal moored heading (-180..+180)
 *  - closingSpeedKts: rate approaching the target center (+ = closing in)
 */
export function computeBerthAlignment(
  pose: BoatWorldPose,
  berth: BerthSlot,
): BerthAlignmentTelemetry {
  const dx = pose.worldX - berth.targetCenterX;
  const dz = pose.worldZ - berth.targetCenterZ;
  const distanceToBerthM = Math.hypot(dx, dz);

  // Tangent axis pointing starboard when bow faces targetHeadingDeg
  const targetRad = (berth.targetHeadingDeg * Math.PI) / 180;
  const berthFwdX = Math.sin(targetRad);
  const berthFwdZ = -Math.cos(targetRad);
  const berthStbdX = Math.cos(targetRad);
  const berthStbdZ = Math.sin(targetRad);

  const lateralOffsetM = dx * berthStbdX + dz * berthStbdZ;
  const sternGapM = dx * berthFwdX + dz * berthFwdZ;
  const yawErrorDeg = signedAngleDiffDeg(pose.headingDeg, berth.targetHeadingDeg);

  const { vx, vz } = boatVelocityToWorldMs(pose.headingDeg, pose.surgeVelMs, pose.swayVelMs);
  let closingSpeedMs = 0;
  if (distanceToBerthM > 0.05) {
    closingSpeedMs = -(vx * dx + vz * dz) / distanceToBerthM;
  } else {
    closingSpeedMs = Math.hypot(vx, vz);
  }
  const closingSpeedKts = closingSpeedMs * 1.94384449;

  const inCaptureBox =
    Math.abs(lateralOffsetM) <= HARBOUR_TUNING.captureBoxWidthM &&
    Math.abs(sternGapM) <= HARBOUR_TUNING.captureBoxLengthM &&
    Math.abs(yawErrorDeg) <= HARBOUR_TUNING.captureBoxYawDeg;

  const totalSpeedKts = Math.hypot(pose.surgeVelMs, pose.swayVelMs) * 1.94384449;
  const withinCaptureSpeed = totalSpeedKts <= HARBOUR_TUNING.maxDockingSpeedKts;

  return {
    distanceToBerthM,
    lateralOffsetM,
    sternGapM,
    yawErrorDeg,
    closingSpeedKts,
    inCaptureBox,
    withinCaptureSpeed,
  };
}

/**
 * Seam S3 helper: returns route-space circular berth basin exemptions so
 * Croatia shoreline polygon collision doesn't kick stern-to moored yachts seaward.
 */
export function getActiveBerthExemptZones(
  fromHubId: string,
  toHubId: string,
  totalDistanceNm: number,
): Array<{ xNm: number; zNm: number; radiusNm: number }> {
  if (!isCroatiaPassage(fromHubId, toHubId)) return [];
  const ports = getActiveHarboursForPassage(fromHubId, toHubId, totalDistanceNm);
  return ports.map((p) => ({
    xNm: p.routeXNm,
    zNm: p.routeZNm,
    radiusNm: p.berthExemptRadiusM / CROATIA_NM_TO_WORLD_M,
  }));
}

/**
 * Selects the best available berth slot in a port (prefers stern-to slip, then buoy).
 */
export function pickDefaultBerth(port: ActiveHarbourPort): BerthSlot {
  return (
    port.berths.find((b) => !b.occupied && b.kind === 'stern-to') ??
    port.berths.find((b) => !b.occupied) ??
    port.berths[0]
  );
}
