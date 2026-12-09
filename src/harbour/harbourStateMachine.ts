import { BOAT_SPECS } from '../sim/boats';
import type { SimulationState } from '../types/sailing';
import {
  computeBerthAlignment,
  findNearestActiveHarbour,
  passagePosToWorldM,
  pickDefaultBerth,
  signedAngleDiffDeg,
} from './berthGeometry';
import { createPreRiggedLines, stepMooringLinesAndWindage } from './mooringPhysics';
import { getActiveHarboursForPassage } from './portCatalog';
import { HARBOUR_TUNING } from './tuning';
import type {
  ActiveHarbourPort,
  BerthSlot,
  HarbourRuntimeState,
  MarineroPoseState,
  MooringLineId,
} from './types';

export function createInitialHarbourState(enabled: boolean): HarbourRuntimeState {
  return {
    enabled,
    phase: 'idle',
    activePortId: null,
    activePortName: null,
    assignedBerthId: null,
    assignedBerthLabel: null,
    vhfCleared: false,
    crosswindLabel: 'Calm in harbour',
    signalLight: 'amber',
    marineroPose: 'idle',
    show3DReticle: true,
    hudMinimized: false,
    alignment: null,
    lines: [],
    lastFenderImpactMs: 0,
    dinghy: {
      eligible: false,
      distanceToLandingM: 9999,
      ashore: false,
      deliveryFeeMult: HARBOUR_TUNING.dinghyDeliveryFeeMult,
      flatFeeCoins: HARBOUR_TUNING.dinghyFlatFeeCoins,
    },
    office: {
      open: false,
      viaDinghy: false,
      activeTab: 'supplies',
      lastRestDayHour: null,
    },
    statusNote: null,
  };
}

export function formatCrosswindSummary(
  trueWindDirDeg: number,
  trueWindSpeedKts: number,
  targetHeadingDeg: number,
): string {
  const kts = Math.round(trueWindSpeedKts);
  if (kts <= 2) return `Light airs ${kts} kt`;
  const diff = signedAngleDiffDeg(trueWindDirDeg, targetHeadingDeg);
  if (Math.abs(diff) <= 30) return `Headwind ${kts} kt`;
  if (Math.abs(diff) >= 150) return `Pushing sternwind ${kts} kt`;
  return diff < 0 ? `Port crosswind ${kts} kt` : `Stbd crosswind ${kts} kt`;
}

export function resolveActivePortAndBerth(
  sim: SimulationState,
  harbour: HarbourRuntimeState,
): {
  port: ActiveHarbourPort;
  berth: BerthSlot;
  distanceToDinghyM: number;
  withinDinghyRadius: boolean;
} | null {
  const ports = getActiveHarboursForPassage(
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  const { worldX, worldZ } = passagePosToWorldM(
    sim.passage.xNm,
    sim.passage.zNm,
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  const hit = findNearestActiveHarbour(ports, worldX, worldZ);
  if (!hit) return null;
  const berth =
    (harbour.assignedBerthId && hit.port.berths.find((b) => b.id === harbour.assignedBerthId)) ||
    pickDefaultBerth(hit.port);
  return {
    port: hit.port,
    berth,
    distanceToDinghyM: hit.distanceToDinghyM,
    withinDinghyRadius: hit.withinDinghyRadius,
  };
}

export function requestVhfClearance(
  sim: SimulationState,
  prev: HarbourRuntimeState,
  preferredKind?: BerthSlot['kind'],
): HarbourRuntimeState {
  if (!prev.enabled) return prev;
  const resolved = resolveActivePortAndBerth(sim, prev);
  if (!resolved) {
    return {
      ...prev,
      statusNote: 'No active port in VHF range — stand closer to a designated harbour.',
    };
  }
  const { port } = resolved;
  const spec = BOAT_SPECS[sim.boatId];
  const chosenBerth =
    (preferredKind && port.berths.find((b) => b.kind === preferredKind && !b.occupied)) ??
    pickDefaultBerth(port);

  return {
    ...prev,
    phase: 'cleared',
    activePortId: port.id,
    activePortName: port.name,
    assignedBerthId: chosenBerth.id,
    assignedBerthLabel: chosenBerth.label,
    vhfCleared: true,
    crosswindLabel: formatCrosswindSummary(
      sim.weather.trueWindDirDeg,
      sim.weather.trueWindSpeedKts,
      chosenBerth.targetHeadingDeg,
    ),
    signalLight: 'green',
    marineroPose: 'waving',
    lines: createPreRiggedLines(chosenBerth, spec),
    statusNote: `Harbourmaster: Proceed to ${chosenBerth.label}.`,
  };
}

export function makeFastLines(
  sim: SimulationState,
  prev: HarbourRuntimeState,
  lineIds?: MooringLineId[],
): HarbourRuntimeState {
  if (!prev.enabled || prev.lines.length === 0) return prev;
  const resolved = resolveActivePortAndBerth(sim, prev);
  const spec = BOAT_SPECS[sim.boatId];
  const baseLines =
    prev.lines.length > 0
      ? prev.lines
      : resolved
        ? createPreRiggedLines(resolved.berth, spec)
        : [];
  if (baseLines.length === 0) return prev;

  const nextLines = baseLines.map((line) => {
    if (!lineIds || lineIds.includes(line.id)) {
      return {
        ...line,
        secured: true,
        parted: false,
        band: 'working' as const,
      };
    }
    return line;
  });

  const anySecured = nextLines.some((l) => l.secured && !l.parted);
  return {
    ...prev,
    phase: anySecured ? 'moored' : prev.phase,
    marineroPose: anySecured ? 'securing' : prev.marineroPose,
    lines: nextLines,
    statusNote: anySecured ? 'Lines made fast ashore.' : prev.statusNote,
  };
}

export function castOffLines(prev: HarbourRuntimeState): HarbourRuntimeState {
  if (!prev.enabled) return prev;
  return {
    ...prev,
    phase: prev.vhfCleared ? 'cleared' : 'approach',
    marineroPose: prev.vhfCleared ? 'bollard-ready' : 'idle',
    lines: prev.lines.map((l) => ({
      ...l,
      secured: false,
      tensionN: 0,
      tensionRatio: 0,
      band: l.parted ? 'parted' : 'slack',
    })),
    office: {
      ...prev.office,
      open: false,
      viaDinghy: false,
    },
    statusNote: 'All lines cast off — clear to depart berth.',
  };
}

export function adjustMooringLineSlack(
  prev: HarbourRuntimeState,
  lineId: MooringLineId,
  deltaM: number,
): HarbourRuntimeState {
  return {
    ...prev,
    lines: prev.lines.map((l) =>
      l.id === lineId
        ? { ...l, restLengthM: Math.max(1.2, Math.min(28, l.restLengthM + deltaM)) }
        : l,
    ),
  };
}

export function toggleHarbourReticle(prev: HarbourRuntimeState): HarbourRuntimeState {
  return { ...prev, show3DReticle: !prev.show3DReticle };
}

export function toggleHarbourHudMinimized(prev: HarbourRuntimeState): HarbourRuntimeState {
  return { ...prev, hudMinimized: !prev.hudMinimized };
}

export interface HarbourMotionPatch {
  nextWorldX: number;
  nextWorldZ: number;
  nextHeadingDeg: number;
  nextSurgeVelMs: number;
  nextSwayVelMs: number;
  nextYawRateDegS: number;
  harbour: HarbourRuntimeState;
  alertMessage?: string | null;
}

/**
 * Steps the harbour state machine and (when cleared/moored inside an active berth)
 * runs the rigid-body mooring/windage/fender solver.
 */
export function stepHarbourStateMachine(
  sim: SimulationState,
  prev: HarbourRuntimeState,
  worldX: number,
  worldZ: number,
  headingDeg: number,
  surgeVelMs: number,
  swayVelMs: number,
  yawRateDegS: number,
  dt: number,
): HarbourMotionPatch {
  if (!prev.enabled) {
    return {
      nextWorldX: worldX,
      nextWorldZ: worldZ,
      nextHeadingDeg: headingDeg,
      nextSurgeVelMs: surgeVelMs,
      nextSwayVelMs: swayVelMs,
      nextYawRateDegS: yawRateDegS,
      harbour: prev,
    };
  }

  const ports = getActiveHarboursForPassage(
    sim.passage.fromHubId,
    sim.passage.toHubId,
    sim.passage.totalDistanceNm,
  );
  const hit = findNearestActiveHarbour(ports, worldX, worldZ);

  if (!hit) {
    return {
      nextWorldX: worldX,
      nextWorldZ: worldZ,
      nextHeadingDeg: headingDeg,
      nextSurgeVelMs: surgeVelMs,
      nextSwayVelMs: swayVelMs,
      nextYawRateDegS: yawRateDegS,
      harbour: {
        ...prev,
        phase: 'idle',
        activePortId: null,
        activePortName: null,
        assignedBerthId: null,
        assignedBerthLabel: null,
        vhfCleared: false,
        signalLight: 'amber',
        marineroPose: 'idle',
        alignment: null,
        lines: [],
        lastFenderImpactMs: 0,
        dinghy: {
          ...prev.dinghy,
          eligible: false,
          distanceToLandingM: 9999,
          ashore: false,
        },
      },
    };
  }

  const port = hit.port;
  const spec = BOAT_SPECS[sim.boatId];
  const switchedPort = prev.activePortId !== port.id;
  const berth =
    (!switchedPort && prev.assignedBerthId && port.berths.find((b) => b.id === prev.assignedBerthId)) ||
    pickDefaultBerth(port);

  const alignment = computeBerthAlignment(
    { worldX, worldZ, headingDeg, surgeVelMs, swayVelMs },
    berth,
  );

  const crosswindLabel = formatCrosswindSummary(
    sim.weather.trueWindDirDeg,
    sim.weather.trueWindSpeedKts,
    berth.targetHeadingDeg,
  );

  const dinghyEligible = Boolean(
    sim.anchor.deployed &&
      !sim.anchor.dragging &&
      hit.withinDinghyRadius &&
      prev.phase !== 'moored',
  );

  const dinghy = {
    ...prev.dinghy,
    eligible: dinghyEligible,
    distanceToLandingM: Math.round(hit.distanceToDinghyM),
    ashore: dinghyEligible ? prev.dinghy.ashore : false,
  };

  let lines = switchedPort || prev.lines.length === 0 ? createPreRiggedLines(berth, spec) : prev.lines;
  let phase = switchedPort ? 'approach' : prev.phase;
  let vhfCleared = switchedPort ? false : prev.vhfCleared;
  const hasSecuredLines = lines.some((l) => l.secured && !l.parted);

  if (hasSecuredLines) {
    phase = 'moored';
  } else if (dinghyEligible) {
    phase = 'anchored_near_port';
  } else if (vhfCleared) {
    phase = alignment.distanceToBerthM < 45 ? 'aligning' : 'cleared';
  } else {
    phase = 'approach';
  }

  // Arcade gentle auto-capture inside alignment box under low closing speed
  let autoCaptured = false;
  if (
    sim.realismPreset === 'arcade' &&
    vhfCleared &&
    !hasSecuredLines &&
    !sim.anchor.deployed &&
    alignment.inCaptureBox &&
    Math.hypot(surgeVelMs, swayVelMs) * 1.94384449 <= HARBOUR_TUNING.arcadeAutoCaptureSpeedKts &&
    Math.abs(sim.engine?.throttlePct ?? 0) <= 12
  ) {
    lines = lines.map((l) => ({ ...l, secured: true, parted: false, band: 'working' as const }));
    phase = 'moored';
    autoCaptured = true;
  }

  // Run rigid-body mooring/windage/fender solver whenever cleared or actively secured in berth
  let nextWorldX = worldX;
  let nextWorldZ = worldZ;
  let nextHeadingDeg = headingDeg;
  let nextSurgeVelMs = surgeVelMs;
  let nextSwayVelMs = swayVelMs;
  let nextYawRateDegS = yawRateDegS;
  let fenderImpactMs = 0;
  let alertMessage: string | null | undefined;

  if ((vhfCleared || lines.some((l) => l.secured)) && !sim.anchor.deployed) {
    const dyn = stepMooringLinesAndWindage({
      spec,
      port,
      berth,
      lines,
      worldX,
      worldZ,
      headingDeg,
      surgeVelMs,
      swayVelMs,
      yawRateDegS,
      trueWindDirDeg: sim.weather.trueWindDirDeg,
      trueWindSpeedKts: sim.weather.trueWindSpeedKts,
      dt,
    });
    nextWorldX = dyn.nextWorldX;
    nextWorldZ = dyn.nextWorldZ;
    nextHeadingDeg = dyn.nextHeadingDeg;
    nextSurgeVelMs = dyn.nextSurgeVelMs;
    nextSwayVelMs = dyn.nextSwayVelMs;
    nextYawRateDegS = dyn.nextYawRateDegS;
    lines = dyn.lines;
    fenderImpactMs = dyn.fenderImpactMs;
    if (dyn.partedLineIds.length > 0) {
      alertMessage = `Mooring line parted (${dyn.partedLineIds.join(', ')})! Ease throttle or reduce crosswind load.`;
    }
  }

  let marineroPose: MarineroPoseState = 'idle';
  if (phase === 'moored') marineroPose = 'securing';
  else if (phase === 'aligning') marineroPose = 'bollard-ready';
  else if (phase === 'cleared') marineroPose = 'waving';

  const signalLight = vhfCleared
    ? alignment.closingSpeedKts > HARBOUR_TUNING.maxDockingSpeedKts
      ? 'amber'
      : 'green'
    : 'amber';

  return {
    nextWorldX,
    nextWorldZ,
    nextHeadingDeg,
    nextSurgeVelMs,
    nextSwayVelMs,
    nextYawRateDegS,
    alertMessage: autoCaptured ? `Docked at ${port.name} (${berth.label}).` : alertMessage,
    harbour: {
      ...prev,
      phase,
      activePortId: port.id,
      activePortName: port.name,
      assignedBerthId: vhfCleared ? berth.id : null,
      assignedBerthLabel: vhfCleared ? berth.label : null,
      vhfCleared,
      crosswindLabel,
      signalLight,
      marineroPose,
      alignment,
      lines,
      lastFenderImpactMs: fenderImpactMs,
      dinghy,
      statusNote: autoCaptured
        ? `Docked stern-to at ${port.name}.`
        : prev.statusNote,
    },
  };
}
