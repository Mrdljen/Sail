import { isCroatiaPassage } from '../world/croatiaCoast.js';
import { createCroatiaRouteFrame } from '../world/croatiaCoast.js';
import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import { CROATIA_NM_TO_WORLD_M, PASSAGE_NM_TO_WORLD_M } from '../world/navigationTerrain';
import type { SimulationState } from '../types/sailing';
import {
  getActiveBerthExemptZones,
  passagePosToWorldM,
  signedAngleDiffDeg,
} from './berthGeometry';
import {
  createInitialHarbourState,
  stepHarbourStateMachine,
} from './harbourStateMachine';
import { normalizeDeg360 } from './portCatalog';

export function worldDeltaToPassageDeltaNm(
  dWorldX: number,
  dWorldZ: number,
  fromHubId: string,
  toHubId: string,
  totalDistanceNm: number,
): { dXNm: number; dZNm: number } {
  if (isCroatiaPassage(fromHubId, toHubId)) {
    const fromHub = HANDCRAFTED_HUBS.find((h) => h.id === fromHubId);
    const toHub = HANDCRAFTED_HUBS.find((h) => h.id === toHubId);
    if (fromHub && toHub && totalDistanceNm > 0) {
      const rf = createCroatiaRouteFrame(fromHub, toHub, totalDistanceNm);
      const dEastNm = dWorldX / CROATIA_NM_TO_WORLD_M;
      const dNorthNm = -dWorldZ / CROATIA_NM_TO_WORLD_M;
      return {
        dXNm: dEastNm * rf.forward.east + dNorthNm * rf.forward.north,
        dZNm: dEastNm * rf.left.east + dNorthNm * rf.left.north,
      };
    }
  }
  return {
    dXNm: dWorldX / PASSAGE_NM_TO_WORLD_M,
    dZNm: dWorldZ / PASSAGE_NM_TO_WORLD_M,
  };
}

export function getHarbourRouteExemptZones(
  sim: SimulationState,
): Array<{ xNm: number; zNm: number; radiusNm: number }> {
  if (!sim.harbour?.enabled) return [];
  return getActiveBerthExemptZones(
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
}

/**
 * Updates harbour dinghy eligibility while vessel is anchored without disturbing anchor/tide physics.
 */
export function updateHarbourWhileAnchored(sim: SimulationState): SimulationState {
  if (!sim.harbour?.enabled) return sim;
  const world = passagePosToWorldM(
    sim.passage.xNm,
    sim.passage.zNm,
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  const res = stepHarbourStateMachine(
    sim,
    sim.harbour,
    world.worldX,
    world.worldZ,
    sim.headingDeg,
    0,
    0,
    0,
    0.05,
  );
  return {
    ...sim,
    harbour: res.harbour,
  };
}

export interface HarbourPostStepInput {
  prev: SimulationState;
  nextXNm: number;
  nextZNm: number;
  headingDeg: number;
  surgeVelMs: number;
  swayVelMs: number;
  yawRateDegS: number;
  dt: number;
}

export interface HarbourPostStepResult {
  nextXNm: number;
  nextZNm: number;
  headingDeg: number;
  surgeVelMs: number;
  swayVelMs: number;
  yawRateDegS: number;
  boatSpeedKts: number;
  sogKts: number;
  cogDeg: number;
  harbour: NonNullable<SimulationState['harbour']>;
  alertMessage?: string | null;
}

/**
 * Seam S2 hook invoked after coupled sail+engine motion integration.
 * Returns null immediately when harbour mode is disabled so existing physics remain bit-identical.
 */
export function applyHarbourStepIfEnabled(
  input: HarbourPostStepInput,
): HarbourPostStepResult | null {
  const harbourPrev = input.prev.harbour;
  if (!harbourPrev?.enabled) return null;

  const { prev, dt } = input;
  const baseWorld = passagePosToWorldM(
    input.nextXNm,
    input.nextZNm,
    prev.passage.fromHubId,
    prev.passage.toHubId,
    prev.passage.totalDistanceNm,
  );

  const patch = stepHarbourStateMachine(
    prev,
    harbourPrev,
    baseWorld.worldX,
    baseWorld.worldZ,
    input.headingDeg,
    input.surgeVelMs,
    input.swayVelMs,
    input.yawRateDegS,
    dt,
  );

  const hasSecuredLine = patch.harbour.lines.some((l) => l.secured && !l.parted);
  const activeFenderOrLines =
    hasSecuredLine ||
    patch.harbour.lastFenderImpactMs > 0 ||
    Math.abs(patch.nextWorldX - baseWorld.worldX) > 1e-6 ||
    Math.abs(patch.nextWorldZ - baseWorld.worldZ) > 1e-6;

  if (!activeFenderOrLines) {
    return {
      nextXNm: input.nextXNm,
      nextZNm: input.nextZNm,
      headingDeg: input.headingDeg,
      surgeVelMs: input.surgeVelMs,
      swayVelMs: input.swayVelMs,
      yawRateDegS: input.yawRateDegS,
      boatSpeedKts: Math.abs(input.surgeVelMs) * 1.94384449,
      sogKts: Math.hypot(input.surgeVelMs, input.swayVelMs) * 1.94384449,
      cogDeg: normalizeDeg360(input.headingDeg),
      harbour: patch.harbour,
      alertMessage: patch.alertMessage,
    };
  }

  // When mooring lines or quay fenders act on the hull, convert harbour rigid-body displacement back to route NM
  const deltaNm = worldDeltaToPassageDeltaNm(
    patch.nextWorldX - baseWorld.worldX,
    patch.nextWorldZ - baseWorld.worldZ,
    prev.passage.fromHubId,
    prev.passage.toHubId,
    prev.passage.totalDistanceNm,
  );
  const nextXNm = input.nextXNm + deltaNm.dXNm;
  const nextZNm = input.nextZNm + deltaNm.dZNm;
  const speedKts = Math.hypot(patch.nextSurgeVelMs, patch.nextSwayVelMs) * 1.94384449;
  const stwKts = Math.abs(patch.nextSurgeVelMs) * 1.94384449;
  const dHeading = signedAngleDiffDeg(patch.nextHeadingDeg, input.headingDeg);
  const headingDeg = normalizeDeg360(input.headingDeg + dHeading);

  return {
    nextXNm,
    nextZNm,
    headingDeg,
    surgeVelMs: patch.nextSurgeVelMs,
    swayVelMs: patch.nextSwayVelMs,
    yawRateDegS: patch.nextYawRateDegS,
    boatSpeedKts: stwKts,
    sogKts: speedKts,
    cogDeg: speedKts > 0.12 ? headingDeg : prev.cogDeg,
    harbour: patch.harbour,
    alertMessage: patch.alertMessage,
  };
}

export function ensureHarbourOnState(
  state: SimulationState,
  enabled: boolean,
): SimulationState {
  if (state.harbour && state.harbour.enabled === enabled) return state;
  return {
    ...state,
    harbour: state.harbour ? { ...state.harbour, enabled } : createInitialHarbourState(enabled),
  };
}
