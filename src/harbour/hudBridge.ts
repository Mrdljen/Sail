import { BOAT_SPECS } from '../sim/boats';
import { getActiveHarboursForPassage } from './portCatalog';
import { pickDefaultBerth } from './berthGeometry';
import { ensureHarbourOnState, worldDeltaToPassageDeltaNm } from './physicsBridge';
import {
  castOffLines,
  makeFastLines,
  requestVhfClearance,
  stepHarbourStateMachine,
  toggleHarbourHudMinimized,
  toggleHarbourReticle,
} from './harbourStateMachine';
import { openHarbourOffice } from './harbourOffice';
import type { SimulationState } from '../types/sailing';
import type { MooringLineId } from './types';

export type HarbourHudAction =
  | { type: 'hail-vhf' }
  | { type: 'make-fast-all' }
  | { type: 'toggle-line'; lineId: MooringLineId }
  | { type: 'cast-off' }
  | { type: 'toggle-reticle' }
  | { type: 'toggle-minimize' }
  | { type: 'open-office'; viaDinghy: boolean };

export interface HarbourAudioSink {
  playVhfChime: () => void;
  playWinchRatchet: () => void;
  playLineStrain: (tensionRatio: number) => void;
  playFenderThump: (impactMs: number) => void;
}

export function applyHarbourHudAction(
  sim: SimulationState,
  action: HarbourHudAction,
  audio?: HarbourAudioSink | null,
): SimulationState {
  const prev = sim.harbour;
  if (!prev?.enabled) return sim;

  switch (action.type) {
    case 'hail-vhf': {
      audio?.playVhfChime();
      const nextHarbour = requestVhfClearance(sim, prev);
      return {
        ...sim,
        harbour: nextHarbour,
        alertMessage: nextHarbour.statusNote ?? sim.alertMessage,
      };
    }
    case 'make-fast-all': {
      audio?.playWinchRatchet();
      const nextHarbour = makeFastLines(sim, prev);
      return {
        ...sim,
        harbour: nextHarbour,
        alertMessage: nextHarbour.statusNote ?? sim.alertMessage,
      };
    }
    case 'toggle-line': {
      audio?.playWinchRatchet();
      const target = prev.lines.find((l) => l.id === action.lineId);
      const willSecure = !target?.secured;
      if (willSecure) {
        return {
          ...sim,
          harbour: makeFastLines(sim, prev, [action.lineId]),
        };
      }
      const nextLines = prev.lines.map((l) =>
        l.id === action.lineId
          ? { ...l, secured: false, tensionN: 0, tensionRatio: 0, band: 'slack' as const }
          : l,
      );
      const anyLeft = nextLines.some((l) => l.secured && !l.parted);
      return {
        ...sim,
        harbour: {
          ...prev,
          phase: anyLeft ? 'moored' : prev.vhfCleared ? 'cleared' : 'approach',
          lines: nextLines,
        },
      };
    }
    case 'cast-off': {
      audio?.playWinchRatchet();
      const nextHarbour = castOffLines(prev);
      return {
        ...sim,
        harbour: nextHarbour,
        alertMessage: nextHarbour.statusNote ?? sim.alertMessage,
      };
    }
    case 'toggle-reticle':
      return { ...sim, harbour: toggleHarbourReticle(prev) };
    case 'toggle-minimize':
      return { ...sim, harbour: toggleHarbourHudMinimized(prev) };
    case 'open-office':
      return openHarbourOffice(sim, action.viaDinghy);
  }
}

export function syncHarbourAudioCues(
  sim: SimulationState,
  audio?: HarbourAudioSink | null,
  paused?: boolean,
): void {
  if (!audio || paused || !sim.harbour?.enabled) return;
  if (sim.harbour.lastFenderImpactMs > 0.4) {
    audio.playFenderThump(sim.harbour.lastFenderImpactMs);
  }
  let maxTension = 0;
  for (const l of sim.harbour.lines) {
    if (l.secured && l.tensionRatio > maxTension) {
      maxTension = l.tensionRatio;
    }
  }
  if (maxTension >= 0.62) {
    audio.playLineStrain(maxTension);
  }
}

/**
 * Optional URL scenario positioning (`?nearPort=dest` or `?nearPort=anchor`)
 * so harbour approaches and anchored dinghy trips can be inspected immediately.
 */
export function applyNearPortScenario(
  sim: SimulationState,
  nearPortParam: string | null,
): SimulationState {
  if (!nearPortParam || !sim.harbour?.enabled) return sim;
  const ports = getActiveHarboursForPassage(
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  const targetPort =
    ports.find((p) => p.hubId === sim.passage.toHubId) ??
    ports.find((p) => p.id.includes(nearPortParam)) ??
    ports[ports.length - 1];
  if (!targetPort) return sim;

  const berth = pickDefaultBerth(targetPort);
  const isAnchorScenario = nearPortParam === 'anchor';
  const offsetM = isAnchorScenario ? 210 : 28;
  const worldX = berth.targetCenterX + berth.waterDirX * offsetM;
  const worldZ = berth.targetCenterZ + berth.waterDirZ * offsetM;
  const deltaNm = worldDeltaToPassageDeltaNm(
    worldX,
    worldZ,
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );

  const spec = BOAT_SPECS[sim.boatId];
  const approachHeadingDeg = isAnchorScenario
    ? berth.targetHeadingDeg
    : (berth.targetHeadingDeg + 155) % 360;
  const positioned: SimulationState = ensureHarbourOnState(
    {
      ...sim,
      headingDeg: approachHeadingDeg,
      cogDeg: approachHeadingDeg,
      surgeVelMs: 0,
      swayVelMs: 0,
      boatSpeedKts: 0,
      sogKts: 0,
      mainDeployed: false,
      jibDeployed: false,
      engine: {
        ...sim.engine,
        running: !isAnchorScenario,
        throttlePct: 0,
        rpm: isAnchorScenario ? 0 : spec.engine.idleRpm,
      },
      anchor: {
        ...sim.anchor,
        deployed: isAnchorScenario,
        dragging: false,
        anchorLatNm: deltaNm.dZNm,
        anchorLonNm: deltaNm.dXNm,
      },
      passage: {
        ...sim.passage,
        xNm: deltaNm.dXNm,
        zNm: deltaNm.dZNm,
        arrivedAtCove: true,
      },
    },
    true,
  );

  const stepped = stepHarbourStateMachine(
    positioned,
    positioned.harbour!,
    worldX,
    worldZ,
    positioned.headingDeg,
    0,
    0,
    0,
    0.05,
  );
  return {
    ...positioned,
    harbour: stepped.harbour,
  };
}
