import { BOAT_SPECS, CHANDLERY_ITEMS, EXTERIOR_MODELS, countLockerSlotsUsed } from './boats';
import {
  classifyPointOfSail,
  getOptimalSheetPct,
  getReefAreaFactor,
  KTS_TO_MS,
  MS_TO_KTS,
  solveFoilAndManeuver,
  type FoilForceOutput,
} from './foilPhysics';
import {
  applyAuxiliaryEngineToSailingMotion,
  createInitialEngineState,
  stepEngineState,
} from './enginePhysics';
import {
  buildPureSailingInput,
  getBaseSimHoursPerRealSec,
  getSimHoursPerRealSec,
  stepPureSailingDynamics,
} from './sailingPhysics';
import { getRealismProfile } from './realism';
import { computeRiggingFailureChance, evaluateWearFactors, SIM_TIME_TUNING, WEAR_TUNING } from './tuning';
import { computeGreatCircleNm, HANDCRAFTED_HUBS } from './worldHubs';
import { archetypeForHub, portRegionForHub } from '../world/generators';
import {
  CROATIA_MIN_SAILABLE_DEPTH_M,
  croatiaDepthAtPassage,
  croatiaRouteBearingDeg,
  createCroatiaRouteFrame,
  findClearCroatiaSpawn,
  isCroatiaPassage,
  resolveCroatiaPassageStep,
} from '../world/croatiaCoast.js';
import {
  COVE_ARRIVAL_DISTANCE_NM,
  CROATIA_NM_TO_WORLD_M,
  PASSAGE_NM_TO_WORLD_M,
  islandApproachOffsetM,
  sampleIslandDepthM,
} from '../world/navigationTerrain';
import {
  applyHarbourStepIfEnabled,
  getHarbourRouteExemptZones,
  updateHarbourWhileAnchored,
} from '../harbour/physicsBridge';
import type {
  BoatId,
  CharterContract,
  DistressRecoveryState,
  ExteriorModelId,
  PassageStockEstimate,
  ReefLevel,
  SimulationState,
  SystemKey,
  VesselCfgParams,
  WorldHub,
} from '../types/sailing';

export {
  classifyPointOfSail,
  getBaseSimHoursPerRealSec,
  getOptimalSheetPct,
  getRealismProfile,
  getReefAreaFactor,
  getSimHoursPerRealSec,
};

export const CURRENT_SAVE_VERSION = 4;
export const FIXED_PHYSICS_DT = 1 / 60; // 60 Hz deterministic fixed physics step

export function normalizeAngle360(deg: number): number {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

export function normalizeAngle180(deg: number): number {
  let r = normalizeAngle360(deg);
  if (r > 180) r -= 360;
  return r;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

/**
 * Computes Apparent Wind Angle (relative to bow, -180..+180; positive = wind from starboard)
 * and Apparent Wind Speed (knots).
 */
export function computeApparentWind(
  headingDeg: number,
  boatSpeedKts: number,
  trueWindDirDeg: number,
  trueWindSpeedKts: number,
): { awaDeg: number; awsKts: number } {
  const hRad = degToRad(headingDeg);
  const wFromRad = degToRad(trueWindDirDeg);

  const wToRad = wFromRad + Math.PI;
  const windVx = Math.sin(wToRad) * trueWindSpeedKts;
  const windVz = -Math.cos(wToRad) * trueWindSpeedKts;

  const boatVx = Math.sin(hRad) * boatSpeedKts;
  const boatVz = -Math.cos(hRad) * boatSpeedKts;

  const appToVx = windVx - boatVx;
  const appToVz = windVz - boatVz;
  const awsKts = Math.hypot(appToVx, appToVz);

  const appFromVx = -appToVx;
  const appFromVz = -appToVz;
  const appFromDirDeg = normalizeAngle360(radToDeg(Math.atan2(appFromVx, -appFromVz)));

  const awaDeg = normalizeAngle180(appFromDirDeg - headingDeg);
  return { awaDeg, awsKts };
}

/**
 * Combines the open-water chart profile with the same seeded island heightfields
 * used by the renderer. Shoals outside the approach corridor remain navigable hazards.
 */
export function computeDepthAtPassage(
  xNm: number,
  zNm: number,
  totalDistanceNm: number,
  fromHubId = 'lanzarote',
  toHubId = 'la-gomera',
): number {
  const distFromStart = Math.hypot(xNm, zNm);
  const distFromDest = Math.hypot(totalDistanceNm - xNm, zNm);
  const nearestCoastNm = Math.min(distFromStart, distFromDest);

  let depthM = nearestCoastNm < 0.35
    ? 5.8
    : nearestCoastNm < 1.2
      ? lerp(6.0, 14.0, (nearestCoastNm - 0.35) / 0.85)
      : nearestCoastNm < 4.0
        ? lerp(14.0, 85.0, (nearestCoastNm - 1.2) / 2.8)
        : lerp(85, 2400, clamp((nearestCoastNm - 4.0) / 18.0, 0, 1));

  const fromHub = HANDCRAFTED_HUBS.find((hub) => hub.id === fromHubId) ?? HANDCRAFTED_HUBS[0];
  const toHub = HANDCRAFTED_HUBS.find((hub) => hub.id === toHubId) ?? HANDCRAFTED_HUBS[1];
  if (isCroatiaPassage(fromHubId, toHubId)) {
    const routeFrame = createCroatiaRouteFrame(fromHub, toHub, totalDistanceNm);
    return croatiaDepthAtPassage(routeFrame, xNm, zNm);
  }
  const fromArchetype = archetypeForHub(fromHub);
  const toArchetype = archetypeForHub(toHub);
  const fromRegion = portRegionForHub(fromHub);
  const toRegion = portRegionForHub(toHub);
  const fromOffset = islandApproachOffsetM(fromHub.id, fromRegion, fromArchetype);
  const toOffset = islandApproachOffsetM(toHub.id, toRegion, toArchetype);

  // Match updateEnvironment's moving island transforms, including the rotated destination.
  const departureDepth = sampleIslandDepthM(
    fromHub.id,
    fromRegion,
    fromArchetype,
    xNm * PASSAGE_NM_TO_WORLD_M + fromOffset,
    zNm * PASSAGE_NM_TO_WORLD_M,
  );
  const destinationDepth = sampleIslandDepthM(
    toHub.id,
    toRegion,
    toArchetype,
    (totalDistanceNm - xNm) * PASSAGE_NM_TO_WORLD_M + toOffset,
    -zNm * PASSAGE_NM_TO_WORLD_M,
  );

  if (departureDepth !== null) depthM = Math.min(depthM, departureDepth);
  if (destinationDepth !== null) depthM = Math.min(depthM, destinationDepth);

  if (nearestCoastNm < 3.2 && Math.abs(zNm) > 0.72) {
    const shoalFactor = clamp((Math.abs(zNm) - 0.72) / 1.1, 0, 1);
    depthM = Math.min(depthM, lerp(4.4, 1.5, shoalFactor));
  }

  return depthM;
}

export function createInitialSimulationState(
  boatId: BoatId = 'elan-19',
  fromHub?: WorldHub,
  toHub?: WorldHub,
): SimulationState {
  const spec = BOAT_SPECS[boatId] ?? BOAT_SPECS['elan-19'];
  const defaultOrigin = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-split') ?? HANDCRAFTED_HUBS[0];
  const defaultDest = HANDCRAFTED_HUBS.find((h) => h.id === 'croatia-hvar') ?? HANDCRAFTED_HUBS[1];
  const origin = fromHub ?? defaultOrigin;
  const dest = toHub ?? defaultDest;

  const isCroatiaRoute = isCroatiaPassage(origin.id, dest.id);
  const isDefaultVerticalSlice = origin.id === 'lanzarote' && dest.id === 'la-gomera';
  const totalDistanceNm = isDefaultVerticalSlice
    ? 100
    : isCroatiaRoute
      ? Math.max(1, computeGreatCircleNm(origin.lat, origin.lon, dest.lat, dest.lon))
      : Math.max(45, computeGreatCircleNm(origin.lat, origin.lon, dest.lat, dest.lon));
  const initialHeadingDeg = isCroatiaRoute ? croatiaRouteBearingDeg(origin, dest) : 90;
  const croatiaSpawn = isCroatiaRoute
    ? findClearCroatiaSpawn(
        createCroatiaRouteFrame(origin, dest, totalDistanceNm),
        CROATIA_NM_TO_WORLD_M,
        180,
      )
    : null;
  const initialXNm = croatiaSpawn ? croatiaSpawn.xNm : 2.2;
  const initialZNm = croatiaSpawn ? croatiaSpawn.zNm : 0;

  const guessSpeedKts = Math.min(spec.hullSpeedKts * 0.72, 4.8 + (spec.lengthFt - 19) * 0.08);
  const simRealism = 0.65;
  const profile = getRealismProfile(simRealism, spec.noGoAngleDeg);

  const initialWeather: SimulationState['weather'] = isCroatiaRoute
    ? {
        phase: 'trade-winds',
        trueWindDirDeg: 315, // Afternoon Dalmatian NW Maestral
        trueWindSpeedKts: 13,
        gustSpeedKts: 15,
        barometerHpa: 1018,
        barometerTrend: 'Steady',
        waveHeightM: 0.72,
        oceanCurrentDirDeg: 325,
        oceanCurrentKts: 0.25,
        cloudCover: 0.12,
        rainIntensity: 0,
        timeOfDayHours: 12.5,
        squallTriggered: false,
        squallCleared: false,
        manualWindHold: false,
        forecastText:
          'Split Radio Ch 16: Summer Maestral NW 11-16 kts, Adriatic micro-tide 0.25m, seas 0.7m. Watch Velebit/Dinara gaps for NE Bora gusts.',
      }
    : {
        phase: 'trade-winds',
        trueWindDirDeg: 25,
        trueWindSpeedKts: 15,
        gustSpeedKts: 17,
        barometerHpa: 1018,
        barometerTrend: 'Steady',
        waveHeightM: 1.1,
        oceanCurrentDirDeg: 110,
        oceanCurrentKts: 0.7,
        cloudCover: 0.25,
        rainIntensity: 0,
        timeOfDayHours: 10.5,
        squallTriggered: false,
        squallCleared: false,
        manualWindHold: false,
        forecastText:
          'VHF Ch 16 Weatherfax: NE Trade Winds 14-18 kts, barometer 1018 hPa steady. Watch for afternoon squall trough near 40 NM.',
      };

  const initDepthM = computeDepthAtPassage(initialXNm, initialZNm, totalDistanceNm, origin.id, dest.id);
  const initAw = computeApparentWind(
    initialHeadingDeg,
    guessSpeedKts,
    initialWeather.trueWindDirDeg,
    initialWeather.trueWindSpeedKts,
  );
  const initOptSheet = getOptimalSheetPct(Math.abs(initAw.awaDeg));
  const initBoomSide: -1 | 1 = initAw.awaDeg >= 0 ? -1 : 1;
  const initTackSide = initAw.awaDeg >= 0 ? 'starboard' : 'port';
  const initSpeedKts = guessSpeedKts;
  const initTrackRad = degToRad(initialHeadingDeg);
  const initCurrRad = degToRad(initialWeather.oceanCurrentDirDeg);
  const initVelEast =
    Math.sin(initTrackRad) * initSpeedKts + Math.sin(initCurrRad) * initialWeather.oceanCurrentKts;
  const initVelNorth =
    Math.cos(initTrackRad) * initSpeedKts + Math.cos(initCurrRad) * initialWeather.oceanCurrentKts;
  const initSogKts = Math.hypot(initVelEast, initVelNorth);
  const initCogDeg = initSogKts > 0.15 ? normalizeAngle360(radToDeg(Math.atan2(initVelEast, initVelNorth))) : initialHeadingDeg;

  const baseState: SimulationState = {
    saveVersion: CURRENT_SAVE_VERSION,
    boatId: spec.id,
    exteriorModelId: spec.exteriorModelId,
    vesselCfg: { ...spec.defaultCfg },
    simRealism,
    realismPreset: profile.preset,
    headingDeg: initialHeadingDeg,
    cogDeg: initCogDeg,
    rudderAngleDeg: 0,
    surgeVelMs: initSpeedKts * KTS_TO_MS,
    swayVelMs: 0.04,
    yawRateDegS: 0,
    rollVelDegS: 0,
    wavePitchDeg: 0,
    boatSpeedKts: initSpeedKts,
    sogKts: initSogKts,
    leewayDeg: 1.0,
    heelDeg: initBoomSide * 7,
    pitchDeg: 0,
    apparentWindAngleDeg: initAw.awaDeg,
    apparentWindSpeedKts: initAw.awsKts,
    pointOfSail: classifyPointOfSail(Math.abs(initAw.awaDeg), profile.noGoDeg),
    tackSide: initTackSide,
    boomSide: initBoomSide,
    boomAngleDeg: initBoomSide * lerp(85, 5, initOptSheet / 100),
    maneuverState: 'sailing',
    angleOfAttackDeg: 22,
    sailLiftN: 540,
    sailDragN: 160,
    mainsheetPct: initOptSheet,
    jibsheetPct: initOptSheet,
    mainDeployed: true,
    jibDeployed: true,
    staysailDeployed: spec.hasStaysail,
    reefLevel: 0,
    sailEfficiency: 0.92,
    isLuffing: false,
    isOverpowered: false,
    autopilotMode: 'manual',
    autopilotTargetDeg: initialHeadingDeg,
    timeCompression: 1,
    engine: createInitialEngineState(),
    electrical: {
      navLights: false,
      cabinLights: true,
      vhfRadio: true,
      instruments: true,
      fridgeOn: true,
      bilgePump: false,
      batteryAh: spec.batteryCapacityAh * 0.88,
      batteryCapacityAh: spec.batteryCapacityAh,
      solarWatts: Math.round(spec.solarPeakWatts * 0.78),
      drawWatts: 34,
      voltage: 12.7,
      fridgeTempC: 4.2,
      provisionsDays: spec.fridgeCapacityDays,
      dryFoodDays: Math.ceil(spec.fridgeCapacityDays * 0.65),
      chilledFoodDays: Math.max(1, spec.fridgeCapacityDays - Math.ceil(spec.fridgeCapacityDays * 0.65)),
      waterLiters: spec.waterTankLiters * 0.85,
      fuelLiters: Math.round(spec.fuelTankLiters * 0.85),
      fuelCapacityLiters: spec.fuelTankLiters,
      cookingGasPct: 88,
    },
    wear: {
      mainsail: 96,
      rigging: 97,
      hull: 95,
      rudder: 98,
      battery: 96,
      fridge: 95,
    },
    inventory: {
      coins: 650,
      parts: {
        'sail-repair-kit': 1,
      },
      activeContract: null,
      totalRunningCostsCr: 0,
      totalChartersCompleted: 0,
    },
    anchor: {
      deployed: false,
      anchorLatNm: 0,
      anchorLonNm: 0,
      rodeLengthM: 35,
      depthAtAnchorM: 8,
      holdingQuality: 'Sand',
      holdingFactor: 0.9,
      dragging: false,
      tideHeightM: isCroatiaRoute ? 0.12 : 0.4,
      tidePhaseLabel: 'Flooding',
      tidalCurrentDeg: isCroatiaRoute ? 325 : 90,
      tidalCurrentKts: isCroatiaRoute ? 0.12 : 0.8,
      swingAngleDeg: 0,
    },
    weather: initialWeather,
    passage: {
      fromHubId: origin.id,
      toHubId: dest.id,
      fromName: origin.name,
      toName: dest.name,
      totalDistanceNm,
      distanceSailedNm: 0,
      xNm: initialXNm,
      zNm: initialZNm,
      depthM: initDepthM,
      elapsedHours: 0,
      peakSpeedKts: initSpeedKts,
      maxGustKts: isCroatiaRoute ? 15 : 17,
      arrivedAtCove: false,
      voyageComplete: false,
      visitedHubIds: [origin.id],
      monthOfYear: isCroatiaRoute ? 7 : 11,
      channelHazardWarning: false,
      groundingCount: 0,
      upkeepChargedDays: 0,
    },
    distress: null,
    alertMessage: null,
    lastLogEntry: `Cleared ${origin.name} harbor mouth bound for ${dest.name} (${totalDistanceNm} NM).`,
  };

  // Solve accurate initial trim, heel, and steady headway from actual route heading & wind
  const solvedInit = solveFoilAndManeuver(baseState, initAw.awaDeg, initAw.awsKts, 0);
  const steadySpeedKts = Math.max(2.2, Math.min(spec.hullSpeedKts * 0.92, solvedInit.targetSpeedKts));
  const awSteady = computeApparentWind(
    initialHeadingDeg,
    steadySpeedKts,
    initialWeather.trueWindDirDeg,
    initialWeather.trueWindSpeedKts,
  );
  const steadyOptSheet = getOptimalSheetPct(Math.abs(awSteady.awaDeg));
  const steadyForces = solveFoilAndManeuver(
    {
      ...baseState,
      boatSpeedKts: steadySpeedKts,
      surgeVelMs: steadySpeedKts * KTS_TO_MS,
      mainsheetPct: steadyOptSheet,
      jibsheetPct: steadyOptSheet,
    },
    awSteady.awaDeg,
    awSteady.awsKts,
    0,
  );
  const steadyEast =
    Math.sin(degToRad(initialHeadingDeg + steadyForces.leewayDeg)) * steadySpeedKts +
    Math.sin(initCurrRad) * initialWeather.oceanCurrentKts;
  const steadyNorth =
    Math.cos(degToRad(initialHeadingDeg + steadyForces.leewayDeg)) * steadySpeedKts +
    Math.cos(initCurrRad) * initialWeather.oceanCurrentKts;
  const steadySogKts = Math.hypot(steadyEast, steadyNorth);
  const steadyCogDeg =
    steadySogKts > 0.15
      ? normalizeAngle360(radToDeg(Math.atan2(steadyEast, steadyNorth)))
      : initialHeadingDeg;

  return {
    ...baseState,
    cogDeg: steadyCogDeg,
    surgeVelMs: steadySpeedKts * KTS_TO_MS,
    boatSpeedKts: steadySpeedKts,
    sogKts: steadySogKts,
    leewayDeg: steadyForces.leewayDeg,
    heelDeg: steadyForces.targetHeelDeg,
    apparentWindAngleDeg: awSteady.awaDeg,
    apparentWindSpeedKts: awSteady.awsKts,
    pointOfSail: steadyForces.pointOfSail,
    tackSide: steadyForces.tackSide,
    boomSide: steadyForces.boomSide,
    boomAngleDeg: steadyForces.boomAngleDeg,
    maneuverState: steadyForces.maneuverState,
    angleOfAttackDeg: steadyForces.angleOfAttackDeg,
    sailLiftN: steadyForces.sailLiftN,
    sailDragN: steadyForces.sailDragN,
    mainsheetPct: steadyOptSheet,
    jibsheetPct: steadyOptSheet,
    sailEfficiency: steadyForces.sailEfficiency,
    isLuffing: steadyForces.isLuffing,
    isOverpowered: steadyForces.isOverpowered,
    passage: {
      ...baseState.passage,
      peakSpeedKts: steadySpeedKts,
    },
  };
}

/**
 * Safely migrates persisted v1 or partial v2 localStorage payloads to current v2 SimulationState.
 */
export function migrateSaveState(rawParsed: unknown): SimulationState {
  if (!rawParsed || typeof rawParsed !== 'object') {
    return createInitialSimulationState('elan-19');
  }
  const parsed = rawParsed as Partial<SimulationState>;
  const validBoatId: BoatId =
    parsed.boatId && parsed.boatId in BOAT_SPECS ? parsed.boatId : 'elan-19';
  const parsedFrom =
    parsed.passage?.fromHubId
      ? HANDCRAFTED_HUBS.find((h) => h.id === parsed.passage!.fromHubId)
      : undefined;
  const parsedTo =
    parsed.passage?.toHubId
      ? HANDCRAFTED_HUBS.find((h) => h.id === parsed.passage!.toHubId)
      : undefined;
  const base = createInitialSimulationState(validBoatId, parsedFrom, parsedTo);
  const spec = BOAT_SPECS[validBoatId];
  const simRealism = typeof parsed.simRealism === 'number' ? clamp(parsed.simRealism, 0, 1) : base.simRealism;
  const profile = getRealismProfile(simRealism, spec.noGoAngleDeg);

  return {
    ...base,
    ...parsed,
    saveVersion: CURRENT_SAVE_VERSION,
    boatId: validBoatId,
    exteriorModelId:
      parsed.exteriorModelId && parsed.exteriorModelId in EXTERIOR_MODELS
        ? (parsed.exteriorModelId as ExteriorModelId)
        : spec.exteriorModelId,
    simRealism,
    realismPreset: profile.preset,
    surgeVelMs:
      typeof parsed.surgeVelMs === 'number'
        ? parsed.surgeVelMs
        : (parsed.boatSpeedKts ?? base.boatSpeedKts) * KTS_TO_MS,
    swayVelMs: typeof parsed.swayVelMs === 'number' ? parsed.swayVelMs : 0,
    yawRateDegS: typeof parsed.yawRateDegS === 'number' ? parsed.yawRateDegS : 0,
    rollVelDegS: typeof parsed.rollVelDegS === 'number' ? parsed.rollVelDegS : 0,
    wavePitchDeg: typeof parsed.wavePitchDeg === 'number' ? parsed.wavePitchDeg : 0,
    mainDeployed:
      typeof parsed.mainDeployed === 'boolean' ? parsed.mainDeployed : true,
    staysailDeployed:
      typeof parsed.staysailDeployed === 'boolean' ? parsed.staysailDeployed : spec.hasStaysail,
    vesselCfg: { ...base.vesselCfg, ...(parsed.vesselCfg ?? {}) },
    engine: { ...base.engine, ...(parsed.engine ?? {}) },
    electrical: (() => {
      const merged = { ...base.electrical, ...(parsed.electrical ?? {}) };
      if (typeof parsed.electrical?.dryFoodDays !== 'number' && typeof parsed.electrical?.provisionsDays === 'number') {
        merged.dryFoodDays = Math.round(parsed.electrical.provisionsDays * 0.65 * 10) / 10;
        merged.chilledFoodDays = Math.max(0, Math.round((parsed.electrical.provisionsDays - merged.dryFoodDays) * 10) / 10);
      }
      merged.provisionsDays = Math.max(0, (merged.dryFoodDays ?? 0) + (merged.chilledFoodDays ?? 0));
      return merged;
    })(),
    wear: { ...base.wear, ...(parsed.wear ?? {}) },
    inventory: { ...base.inventory, ...(parsed.inventory ?? {}) },
    anchor: { ...base.anchor, ...(parsed.anchor ?? {}) },
    weather: { ...base.weather, ...(parsed.weather ?? {}) },
    passage: (() => {
      const mergedPassage = { ...base.passage, ...(parsed.passage ?? {}) };
      if (
        isCroatiaPassage(mergedPassage.fromHubId, mergedPassage.toHubId) &&
        typeof parsed.passage?.totalDistanceNm === 'number' &&
        parsed.passage.totalDistanceNm > 0 &&
        Math.abs(parsed.passage.totalDistanceNm - base.passage.totalDistanceNm) > 0.5
      ) {
        const scale = base.passage.totalDistanceNm / parsed.passage.totalDistanceNm;
        mergedPassage.xNm = (mergedPassage.xNm ?? base.passage.xNm) * scale;
        mergedPassage.zNm = (mergedPassage.zNm ?? base.passage.zNm) * scale;
        mergedPassage.totalDistanceNm = base.passage.totalDistanceNm;
      }
      return mergedPassage;
    })(),
    distress: parsed.distress ?? null,
  };
}

export type SailForceResult = FoilForceOutput;

export function computeSailForces(
  state: SimulationState,
  apparentWindAngleDeg: number,
  apparentWindSpeedKts: number,
): SailForceResult {
  return solveFoilAndManeuver(state, apparentWindAngleDeg, apparentWindSpeedKts);
}

export function updateWeather(
  state: SimulationState,
  simHoursDelta: number,
  forceSquall = false,
): SimulationState['weather'] {
  const w = { ...state.weather };
  w.timeOfDayHours = (w.timeOfDayHours + simHoursDelta) % 24;

  const progressRatio = state.passage.xNm / Math.max(1, state.passage.totalDistanceNm);
  const squallMultiplier = lerp(0.55, 1.0, state.simRealism);

  const isAdriatic = isCroatiaPassage(state.passage.fromHubId, state.passage.toHubId);

  if (
    !w.squallCleared &&
    (forceSquall || (!w.manualWindHold && !w.squallTriggered && progressRatio >= 0.28 && progressRatio <= 0.65))
  ) {
    if (w.phase === 'trade-winds') {
      w.phase = 'barometer-falling';
      w.barometerTrend = 'Falling Rapidly';
      w.squallTriggered = true;
      w.forecastText = isAdriatic
        ? 'BORA / SQUALL WARNING: Barometer falling! Dark shelf cloud over Dinara ridge — NE Bora gusts building, reef mainsail now.'
        : 'SQUALL WARNING: Barometer dropping sharply! Darkening cumulonimbus front ahead—reef mainsail now.';
    }
  }

  if (w.phase === 'barometer-falling') {
    w.barometerHpa = Math.max(999, w.barometerHpa - simHoursDelta * 14);
    w.cloudCover = clamp(w.cloudCover + simHoursDelta * 0.65, 0, 0.92);
    w.trueWindSpeedKts = lerp(w.trueWindSpeedKts, 21, clamp(simHoursDelta * 0.8, 0, 1));
    if (isAdriatic) {
      w.trueWindDirDeg = normalizeAngle360(
        w.trueWindDirDeg + normalizeAngle180(45 - w.trueWindDirDeg) * clamp(simHoursDelta * 0.9, 0, 1),
      );
    }
    w.gustSpeedKts = w.trueWindSpeedKts + (isAdriatic ? 6.5 : 5);
    w.waveHeightM = clamp(w.waveHeightM + simHoursDelta * 0.9, isAdriatic ? 0.8 : 1.0, isAdriatic ? 2.1 : 2.4);

    if (forceSquall || w.barometerHpa <= 1003 || progressRatio >= 0.38) {
      w.phase = 'squall';
      w.barometerHpa = 999;
      w.cloudCover = 0.96;
      w.rainIntensity = isAdriatic ? 0.72 : 0.9;
      w.trueWindDirDeg = isAdriatic ? 42 : w.trueWindDirDeg; // NE Bora catabatic surge
      w.trueWindSpeedKts = lerp(24, isAdriatic ? 32 : 34, squallMultiplier);
      w.gustSpeedKts = lerp(28, isAdriatic ? 38 : 39, squallMultiplier);
      w.waveHeightM = lerp(isAdriatic ? 1.65 : 2.1, isAdriatic ? 2.65 : 3.3, squallMultiplier);
      w.forecastText = isAdriatic
        ? 'ACTIVE BORA SQUALL: Sharp NE catabatic gusts >30 kt & steep short Adriatic chop! Drop to Reef 1 or Reef 2.'
        : 'ACTIVE SQUALL: 30+ kt gusts and steep beam chop! Drop to Reef 1 or Reef 2 to protect sails and rigging.';
    }
  } else if (w.phase === 'squall') {
    const gustPulse = Math.sin(state.passage.elapsedHours * 9.0) * (isAdriatic ? 5.2 : 4.5);
    const baseSquall = lerp(24, isAdriatic ? 30 : 33, squallMultiplier);
    w.trueWindSpeedKts = baseSquall + gustPulse * 0.5;
    w.gustSpeedKts = baseSquall + (isAdriatic ? 6.8 : 5.5) + Math.abs(gustPulse);
    w.rainIntensity = isAdriatic ? 0.65 : 0.85;

    if (progressRatio >= 0.66) {
      w.phase = 'clearing';
      w.barometerTrend = 'Rising';
      w.squallCleared = true;
      w.forecastText = isAdriatic
        ? 'Bora ridge easing. Barometer rising; gentle NW Maestral returning across outer islands.'
        : 'Squall front passing astern. Barometer rising; steady trade winds returning toward landfall.';
    }
  } else if (w.phase === 'clearing') {
    w.barometerHpa = Math.min(1019, w.barometerHpa + simHoursDelta * 10);
    w.cloudCover = Math.max(isAdriatic ? 0.14 : 0.22, w.cloudCover - simHoursDelta * 0.5);
    w.rainIntensity = Math.max(0, w.rainIntensity - simHoursDelta * 0.9);
    w.trueWindSpeedKts = lerp(w.trueWindSpeedKts, isAdriatic ? 13 : 16, clamp(simHoursDelta * 0.8, 0, 1));
    if (isAdriatic) {
      w.trueWindDirDeg = normalizeAngle360(
        w.trueWindDirDeg + normalizeAngle180(315 - w.trueWindDirDeg) * clamp(simHoursDelta * 0.75, 0, 1),
      );
    }
    w.gustSpeedKts = w.trueWindSpeedKts + 2.5;
    w.waveHeightM = Math.max(isAdriatic ? 0.75 : 1.1, w.waveHeightM - simHoursDelta * 0.7);
    if (w.barometerHpa >= 1016) {
      w.phase = 'trade-winds';
      w.barometerTrend = 'Steady';
    }
  } else if (w.manualWindHold) {
    // Respect player / URL wind hold without overwriting trueWindSpeedKts or trueWindDirDeg
    w.gustSpeedKts =
      w.trueWindSpeedKts <= 1
        ? w.trueWindSpeedKts
        : w.trueWindSpeedKts + Math.max(1.0, w.trueWindSpeedKts * 0.14);
    w.waveHeightM =
      w.trueWindSpeedKts <= 1
        ? 0.08
        : clamp(0.16 + w.trueWindSpeedKts * 0.052, 0.2, 3.4);
    w.cloudCover = w.trueWindSpeedKts > 22 ? 0.35 : 0.12;
    w.barometerHpa = 1018;
    w.rainIntensity = 0;
  } else if (isAdriatic) {
    // Dalmatian diurnal thermal Maestral (11-18h NW 11-17 kt) vs gentle SE Jugo / night land breeze
    const tod = w.timeOfDayHours;
    const isAfternoonThermal = tod >= 10.5 && tod <= 19.0;
    const thermalStrength = isAfternoonThermal
      ? Math.sin(((tod - 10.5) / 8.5) * Math.PI)
      : 0;
    const targetDir = isAfternoonThermal ? 315 + Math.sin(state.passage.elapsedHours * 0.2) * 10 : 145;
    w.trueWindDirDeg = normalizeAngle360(
      w.trueWindDirDeg + normalizeAngle180(targetDir - w.trueWindDirDeg) * clamp(simHoursDelta * 0.45, 0, 1),
    );
    w.trueWindSpeedKts = clamp(8.5 + thermalStrength * 7.8 + Math.sin(tod * 0.8) * 1.1, 7.5, 18.0);
    w.gustSpeedKts = w.trueWindSpeedKts + (1.8 + thermalStrength * 1.4);
    w.waveHeightM = clamp(0.45 + (w.trueWindSpeedKts - 7.5) * 0.055, 0.4, 1.25);
    w.cloudCover = isAfternoonThermal ? 0.12 : 0.18;
    w.barometerHpa = 1018;
    w.rainIntensity = 0;
  } else {
    const breezeCycle = Math.sin(w.timeOfDayHours * 0.5) * 2.0;
    w.trueWindSpeedKts = clamp(15 + breezeCycle, 11, 21);
    w.gustSpeedKts = w.trueWindSpeedKts + 2.5;
    w.barometerHpa = 1018;
    w.rainIntensity = 0;
  }

  return w;
}

export function updateElectricalAndGalley(
  state: SimulationState,
  simHoursDelta: number,
  alternatorWatts = 0,
): SimulationState['electrical'] {
  const spec = BOAT_SPECS[state.boatId];
  const e = { ...state.electrical };

  const tod = state.weather.timeOfDayHours;
  const sunElevation = Math.max(0, Math.sin(((tod - 6) / 12) * Math.PI));
  const cloudFactor = 1 - state.weather.cloudCover * 0.75;
  e.solarWatts = spec.solarPeakWatts * sunElevation * cloudFactor;

  let draw = 4;
  if (e.instruments) draw += 12;
  if (e.vhfRadio) draw += 8;
  if (e.navLights) draw += 18;
  if (e.cabinLights) draw += 10;
  if (e.fridgeOn) draw += e.fridgeTempC > 5 ? 36 : 16;
  if (e.bilgePump) draw += 28;
  if (state.autopilotMode === 'compass') draw += 26;
  e.drawWatts = draw;

  const netWatts = e.solarWatts + alternatorWatts - e.drawWatts;
  const effectiveCap = e.batteryCapacityAh * clamp(state.wear.battery / 100, 0.45, 1.0);
  const deltaAh = (netWatts / 12.5) * simHoursDelta;
  e.batteryAh = clamp(e.batteryAh + deltaAh, 0, effectiveCap);

  const soc = e.batteryAh / Math.max(1, effectiveCap);
  e.voltage = 11.1 + soc * 2.1 + (e.solarWatts + alternatorWatts > e.drawWatts ? 0.6 : 0);

  if (e.batteryAh <= 0.5) {
    e.fridgeOn = false;
    e.cabinLights = false;
    e.instruments = false;
  }

  const fridgeHealth = clamp(state.wear.fridge / 100, 0.3, 1.0);
  if (e.fridgeOn && e.batteryAh > 0.5) {
    const targetTemp = lerp(7.0, 3.2, fridgeHealth);
    e.fridgeTempC = lerp(e.fridgeTempC, targetTemp, clamp(simHoursDelta * 1.4, 0, 1));
  } else {
    e.fridgeTempC = lerp(e.fridgeTempC, 24.0, clamp(simHoursDelta * 0.35, 0, 1));
  }

  const simDays = simHoursDelta / 24;
  const spoilageMultiplier = e.fridgeTempC > 10 ? 2.4 : 1.0;
  let dryFoodDays = typeof e.dryFoodDays === 'number' ? e.dryFoodDays : e.provisionsDays * 0.65;
  let chilledFoodDays = typeof e.chilledFoodDays === 'number' ? e.chilledFoodDays : e.provisionsDays * 0.35;

  // Spoilage hits chilled galley food rapidly when fridge > 10 C; crew eat chilled stores first, then dry rations
  if (chilledFoodDays > 0) {
    const chilledDrop = simDays * spoilageMultiplier;
    if (chilledDrop <= chilledFoodDays) {
      chilledFoodDays -= chilledDrop;
    } else {
      const leftoverNeed = Math.max(0, simDays - chilledFoodDays / spoilageMultiplier);
      chilledFoodDays = 0;
      dryFoodDays = Math.max(0, dryFoodDays - leftoverNeed);
    }
  } else {
    dryFoodDays = Math.max(0, dryFoodDays - simDays);
  }

  e.dryFoodDays = Math.max(0, dryFoodDays);
  e.chilledFoodDays = Math.max(0, chilledFoodDays);
  e.provisionsDays = e.dryFoodDays + e.chilledFoodDays;
  e.waterLiters = Math.max(0, e.waterLiters - simDays * 3.5);
  e.cookingGasPct = Math.max(0, (e.cookingGasPct ?? 88) - simDays * 3.5);
  e.fuelLiters = Math.max(0, e.fuelLiters ?? spec.fuelTankLiters * 0.85);
  e.fuelCapacityLiters = spec.fuelTankLiters;

  return e;
}

export function updateAnchorAndTide(
  state: SimulationState,
  simHoursDelta: number,
  xNm: number,
  zNm: number,
  _depthM: number,
): { anchor: SimulationState['anchor']; xNm: number; zNm: number; headingDeg: number } {
  const a = { ...state.anchor };
  const isAdriatic = isCroatiaPassage(state.passage.fromHubId, state.passage.toHubId);
  const tideAmplitudeM = isAdriatic ? 0.25 : 1.15;
  const maxTideCurrentKts = isAdriatic ? 0.18 : 1.4;

  const tideCycleRad = (state.passage.elapsedHours / 12.42) * Math.PI * 2;
  a.tideHeightM = Math.sin(tideCycleRad) * tideAmplitudeM;
  const tideSlope = Math.cos(tideCycleRad);

  if (Math.abs(tideSlope) < 0.18) {
    a.tidePhaseLabel = a.tideHeightM >= 0 ? 'High Slack' : 'Low Slack';
  } else {
    a.tidePhaseLabel = tideSlope > 0 ? 'Flooding' : 'Ebbing';
  }

  a.tidalCurrentDeg = isAdriatic
    ? tideSlope >= 0 ? 325 : 145
    : tideSlope >= 0 ? 75 : 255;
  a.tidalCurrentKts = Math.abs(tideSlope) * maxTideCurrentKts;

  if (!a.deployed) {
    return { anchor: a, xNm, zNm, headingDeg: state.headingDeg };
  }

  const totalVerticalM = Math.max(2, a.depthAtAnchorM + a.tideHeightM + 1.2);
  const scopeRatio = a.rodeLengthM / totalVerticalM;
  const windLoad = state.weather.trueWindSpeedKts / 25;
  const requiredScope = 3.2 + windLoad * 2.2;
  a.holdingFactor = clamp(scopeRatio / requiredScope, 0.25, 1.0);
  a.dragging = a.holdingFactor < 0.68 && state.weather.trueWindSpeedKts > 20;

  const windToRad = degToRad(state.weather.trueWindDirDeg + 180);
  const tideToRad = degToRad(a.tidalCurrentDeg);
  const wx = Math.sin(windToRad) * (state.weather.trueWindSpeedKts * 0.08);
  const wz = -Math.cos(windToRad) * (state.weather.trueWindSpeedKts * 0.08);
  const tx = Math.sin(tideToRad) * a.tidalCurrentKts;
  const tz = -Math.cos(tideToRad) * a.tidalCurrentKts;

  const netVx = wx + tx;
  const netVz = wz + tz;
  const targetSwingRad = Math.atan2(netVx, -netVz);
  const targetSwingDeg = normalizeAngle360(radToDeg(targetSwingRad));

  const diff = normalizeAngle180(targetSwingDeg - a.swingAngleDeg);
  a.swingAngleDeg = normalizeAngle360(a.swingAngleDeg + diff * clamp(simHoursDelta * 1.8, 0, 1));

  const scopeRadiusNm = Math.max(0.015, a.rodeLengthM / 1852);
  let nextAnchorLatNm = a.anchorLatNm;
  let nextAnchorLonNm = a.anchorLonNm;

  if (a.dragging) {
    const dragNm = 0.22 * simHoursDelta;
    nextAnchorLonNm += Math.sin(degToRad(a.swingAngleDeg)) * dragNm;
    nextAnchorLatNm += Math.cos(degToRad(a.swingAngleDeg)) * dragNm;
  }

  a.anchorLatNm = nextAnchorLatNm;
  a.anchorLonNm = nextAnchorLonNm;

  const swingRad = degToRad(a.swingAngleDeg);
  const nextX = nextAnchorLonNm + Math.sin(swingRad) * scopeRadiusNm;
  const nextZ = nextAnchorLatNm - Math.cos(swingRad) * scopeRadiusNm;
  const bowToAnchorDeg = normalizeAngle360(a.swingAngleDeg + 180);

  return {
    anchor: a,
    xNm: nextX,
    zNm: nextZ,
    headingDeg: bowToAnchorDeg,
  };
}

/**
 * Single fixed-timestep (`dt <= FIXED_PHYSICS_DT`) 4-DOF Newton-Euler integration step.
 * Keeps all physics quantities at full floating-point precision (never rounded inside physics).
 */
function stepFixedSubstep(
  prev: SimulationState,
  dt: number,
  controls?: { rudderInput?: number; forceSquall?: boolean },
): SimulationState {
  // Trade-Wind compressed passages run 28.8x baseline (0.008 sim-hr/s); 1:1 Croatia runs true real-time (1/3600 sim-hr/s) at 1x
  const simHoursDelta =
    dt * getSimHoursPerRealSec(prev.passage.fromHubId, prev.passage.toHubId, prev.timeCompression);
  const spec = BOAT_SPECS[prev.boatId];
  const cfg = prev.vesselCfg ?? spec.defaultCfg;
  const profile = getRealismProfile(prev.simRealism, spec.noGoAngleDeg);

  // If distress recovery dialog is active, freeze vessel motion until player chooses recovery
  if (prev.distress?.active) {
    return prev;
  }

  const weather = updateWeather(prev, simHoursDelta, controls?.forceSquall);
  const depthM = computeDepthAtPassage(
    prev.passage.xNm,
    prev.passage.zNm,
    prev.passage.totalDistanceNm,
    prev.passage.fromHubId,
    prev.passage.toHubId,
  );

  // Anchored physics branch
  if (prev.anchor.deployed) {
    const anchored = updateAnchorAndTide(
      prev,
      simHoursDelta,
      prev.passage.xNm,
      prev.passage.zNm,
      depthM,
    );
    const { awaDeg, awsKts } = computeApparentWind(
      anchored.headingDeg,
      0,
      weather.trueWindDirDeg,
      weather.trueWindSpeedKts,
    );
    const anchoredEngine = stepEngineState(
      spec.engine,
      prev.engine ?? createInitialEngineState(),
      prev.electrical.fuelLiters ?? spec.fuelTankLiters,
      spec.hullSpeedKts * KTS_TO_MS,
      0,
      dt,
      simHoursDelta,
      true,
    );
    const electrical = updateElectricalAndGalley(
      prev,
      simHoursDelta,
      anchoredEngine.engine.alternatorWatts,
    );
    electrical.fuelLiters = Math.max(
      0,
      (electrical.fuelLiters ?? spec.fuelTankLiters) - anchoredEngine.fuelConsumedL,
    );

    const anchoredResult: SimulationState = {
      ...prev,
      realismPreset: profile.preset,
      headingDeg: anchored.headingDeg,
      cogDeg: anchored.headingDeg,
      surgeVelMs: 0,
      swayVelMs: 0,
      yawRateDegS: 0,
      rollVelDegS: 0,
      boatSpeedKts: 0,
      sogKts: 0,
      sailLiftN: 0,
      sailDragN: 0,
      maneuverState: 'sailing',
      heelDeg: Math.sin(degToRad(awaDeg)) * (awsKts / 25) * 4,
      apparentWindAngleDeg: awaDeg,
      apparentWindSpeedKts: awsKts,
      pointOfSail: classifyPointOfSail(Math.abs(awaDeg), profile.noGoDeg),
      engine: anchoredEngine.engine,
      electrical,
      weather,
      anchor: anchored.anchor,
      passage: {
        ...prev.passage,
        xNm: anchored.xNm,
        zNm: anchored.zNm,
        depthM,
        elapsedHours: prev.passage.elapsedHours + simHoursDelta,
        maxGustKts: Math.max(prev.passage.maxGustKts, weather.gustSpeedKts),
      },
      alertMessage: anchoredEngine.outOfFuelStall
        ? `${spec.engine.name} stalled — fuel tank empty! Refuel at Chandlery.`
        : anchored.anchor.dragging
          ? 'Anchor dragging! Pay out more rode or reef sails.'
          : prev.alertMessage,
    };
    return prev.harbour?.enabled ? updateHarbourWhileAnchored(anchoredResult) : anchoredResult;
  }

  // 1. Rudder & Autopilot Steering
  let rudderAngleDeg = prev.rudderAngleDeg;
  const rudderInput = controls?.rudderInput ?? 0;
  if (Math.abs(rudderInput) > 0.01) {
    rudderAngleDeg = clamp(rudderAngleDeg + rudderInput * 58 * dt, -35, 35);
  } else if (prev.autopilotMode === 'windvane') {
    const awaError = normalizeAngle180(prev.apparentWindAngleDeg - prev.autopilotTargetDeg);
    rudderAngleDeg = clamp(awaError * 0.55 - prev.yawRateDegS * 0.45, -24, 24);
  } else if (prev.autopilotMode === 'compass') {
    const hdgError = normalizeAngle180(prev.autopilotTargetDeg - prev.headingDeg);
    rudderAngleDeg = clamp(hdgError * 0.65 - prev.yawRateDegS * 0.5, -26, 26);
  } else {
    rudderAngleDeg = lerp(rudderAngleDeg, 0, clamp(dt * 2.2, 0, 1));
  }

  // 2. Apparent Wind from current signed water velocity (supports both ahead sailing & astern motoring)
  const { awaDeg, awsKts } = computeApparentWind(
    prev.headingDeg,
    prev.surgeVelMs * MS_TO_KTS,
    weather.trueWindDirDeg,
    weather.trueWindSpeedKts,
  );

  // 3. Evaluate Sail Foil & Hydrodynamic Parameters
  const waveCyclePhase = prev.passage.elapsedHours * 4.2;
  const forces = solveFoilAndManeuver(prev, awaDeg, awsKts, waveCyclePhase);

  // 4. Separated 4-DOF Motion Integration:
  //    (a) Isolated pure sailing solver (unconditionally surge >= 0, forward-only drag)
  //    (b) Independent auxiliary engine state & explicit propulsion coupler (only alters motion when in gear or coasting astern)
  const wearFactors = evaluateWearFactors(prev.wear);
  const physAccelTimeScale =
    prev.timeCompression === 1
      ? SIM_TIME_TUNING.physAccelTimeScale1x
      : SIM_TIME_TUNING.physAccelTimeScaleFast;

  const sailStep = stepPureSailingDynamics(
    buildPureSailingInput(
      prev,
      spec,
      cfg,
      profile,
      forces,
      wearFactors.hullDragMult,
      rudderAngleDeg,
      awaDeg,
      waveCyclePhase,
      dt,
      physAccelTimeScale,
      prev.wear,
    ),
  );

  const engineStep = stepEngineState(
    spec.engine,
    prev.engine ?? createInitialEngineState(),
    prev.electrical.fuelLiters ?? spec.fuelTankLiters,
    forces.hullSpeedMs,
    prev.surgeVelMs,
    dt,
    simHoursDelta,
    false,
  );

  const coupledMotion = applyAuxiliaryEngineToSailingMotion({
    spec,
    cfg,
    profile,
    forces,
    hullFoulingMult: wearFactors.hullDragMult,
    engine: engineStep.engine,
    sailStep,
    prevSurgeVelMs: prev.surgeVelMs,
    prevSwayVelMs: prev.swayVelMs,
    prevYawRateDegS: prev.yawRateDegS,
    prevHeadingDeg: prev.headingDeg,
    prevHeelDeg: prev.heelDeg,
    rudderAngleDeg,
    awaDeg,
    autopilotMode: prev.autopilotMode,
    timeCompression: prev.timeCompression,
    dt,
    physAccelTimeScale,
  });

  let nextSurgeVelMs = coupledMotion.nextSurgeVelMs;
  let nextSwayVelMs = coupledMotion.nextSwayVelMs;
  let nextYawRateDegS = coupledMotion.nextYawRateDegS;
  let headingDeg = coupledMotion.headingDeg;
  const nextRollVelDegS = sailStep.nextRollVelDegS;
  const nextHeelDeg = sailStep.nextHeelDeg;
  const leewayDeg = coupledMotion.leewayDeg;
  const wavePitchDeg = sailStep.wavePitchDeg;

  const signedStwKts = nextSurgeVelMs * MS_TO_KTS;
  let boatSpeedKts = Math.abs(signedStwKts);

  // 5. Position Integration in NM: STW + Leeway + Ocean Current + Coastal Tidal Stream
  const trackHeadingRad = degToRad(headingDeg + leewayDeg);
  const coastalTideFactor = depthM < 40 ? 0.35 : 0.05;
  const tideRad = degToRad(prev.anchor.tidalCurrentDeg);
  const currentRad = degToRad(weather.oceanCurrentDirDeg);

  // Compass velocity components (NM/hr): +East, +North
  const velEast =
    Math.sin(trackHeadingRad) * signedStwKts +
    Math.sin(currentRad) * weather.oceanCurrentKts +
    Math.sin(tideRad) * prev.anchor.tidalCurrentKts * coastalTideFactor;
  const velNorth =
    Math.cos(trackHeadingRad) * signedStwKts +
    Math.cos(currentRad) * weather.oceanCurrentKts +
    Math.cos(tideRad) * prev.anchor.tidalCurrentKts * coastalTideFactor;

  let sogKts = Math.hypot(velEast, velNorth);
  let cogDeg = sogKts > 0.15 ? normalizeAngle360(radToDeg(Math.atan2(velEast, velNorth))) : headingDeg;

  let distNmStep = boatSpeedKts * simHoursDelta;
  const groundingImpactSpeedKts = boatSpeedKts;
  const isCroatia = isCroatiaPassage(prev.passage.fromHubId, prev.passage.toHubId);
  let nextX = prev.passage.xNm + velEast * simHoursDelta;
  let nextZ = prev.passage.zNm - velNorth * simHoursDelta;
  let nextDepthM: number;
  let croatiaLandCollision = false;
  if (isCroatia) {
    const fromHub = HANDCRAFTED_HUBS.find((hub) => hub.id === prev.passage.fromHubId) ?? HANDCRAFTED_HUBS[0];
    const toHub = HANDCRAFTED_HUBS.find((hub) => hub.id === prev.passage.toHubId) ?? HANDCRAFTED_HUBS[1];
    const routeFrame = createCroatiaRouteFrame(fromHub, toHub, prev.passage.totalDistanceNm);
    const velAlong = velEast * routeFrame.forward.east + velNorth * routeFrame.forward.north;
    const velLeft = velEast * routeFrame.left.east + velNorth * routeFrame.left.north;
    const candX = prev.passage.xNm + velAlong * simHoursDelta;
    const candZ = prev.passage.zNm + velLeft * simHoursDelta;
    const routeStep = resolveCroatiaPassageStep(
      routeFrame,
      { xNm: prev.passage.xNm, zNm: prev.passage.zNm },
      { xNm: candX, zNm: candZ },
      prev.harbour?.enabled
        ? { berthExemptZones: getHarbourRouteExemptZones(prev) }
        : undefined,
    );
    nextX = routeStep.xNm;
    nextZ = routeStep.zNm;
    croatiaLandCollision =
      routeStep.hitLand && routeStep.depthM < CROATIA_MIN_SAILABLE_DEPTH_M;
    nextDepthM = routeStep.depthM;
    const minGroundedSurge =
      engineStep.engine.running && engineStep.engine.throttlePct <= -4 ? -0.45 : 0;
    if (croatiaLandCollision) {
      nextSurgeVelMs = clamp(nextSurgeVelMs, minGroundedSurge, 0.35);
      nextSwayVelMs *= 0.25;
      boatSpeedKts = Math.abs(nextSurgeVelMs * MS_TO_KTS);
      sogKts = boatSpeedKts;
      cogDeg = headingDeg;
      distNmStep = Math.hypot(nextX - prev.passage.xNm, nextZ - prev.passage.zNm);
    }
  } else {
    nextDepthM = computeDepthAtPassage(
      nextX,
      nextZ,
      prev.passage.totalDistanceNm,
      prev.passage.fromHubId,
      prev.passage.toHubId,
    );
    // Keep boats off dry Trade-Wind island meshes (< 1.3m) while allowing steering back toward deep water
    const minGroundedSurge =
      engineStep.engine.running && engineStep.engine.throttlePct <= -4 ? -0.45 : 0;
    if (nextDepthM < 1.3 && nextDepthM < depthM && !(prev.harbour?.enabled && prev.harbour?.vhfCleared)) {
      nextX = prev.passage.xNm;
      nextZ = prev.passage.zNm;
      nextDepthM = depthM;
      nextSurgeVelMs = clamp(nextSurgeVelMs, minGroundedSurge, 0.35);
      nextSwayVelMs *= 0.25;
      boatSpeedKts = Math.abs(nextSurgeVelMs * MS_TO_KTS);
      sogKts = boatSpeedKts;
      distNmStep = 0;
    }
  }

  const harbourStep = prev.harbour?.enabled
    ? applyHarbourStepIfEnabled({
        prev,
        nextXNm: nextX,
        nextZNm: nextZ,
        headingDeg,
        surgeVelMs: nextSurgeVelMs,
        swayVelMs: nextSwayVelMs,
        yawRateDegS: nextYawRateDegS,
        dt,
      })
    : null;
  if (harbourStep) {
    nextX = harbourStep.nextXNm;
    nextZ = harbourStep.nextZNm;
    headingDeg = harbourStep.headingDeg;
    nextSurgeVelMs = harbourStep.surgeVelMs;
    nextSwayVelMs = harbourStep.swayVelMs;
    nextYawRateDegS = harbourStep.yawRateDegS;
    boatSpeedKts = harbourStep.boatSpeedKts;
    sogKts = harbourStep.sogKts;
    cogDeg = harbourStep.cogDeg;
  }

  // 6. Wear & Maintenance Degradation + Equipment Chaining
  const wearScale = profile.wearRateScale;
  const nextWear = { ...prev.wear };
  const overpowerPenalty = forces.isOverpowered ? 3.8 : 0.12;
  const luffingPenalty = forces.isLuffing ? 1.4 : 0;
  const gybeMainShock = forces.accidentalGybeSlam ? 4.5 * wearScale : 0;
  const gybeRigShock = forces.accidentalGybeSlam ? 3.8 * wearScale : 0;

  nextWear.mainsail = Math.max(
    5,
    nextWear.mainsail - (overpowerPenalty + luffingPenalty) * simHoursDelta * wearScale - gybeMainShock,
  );
  const riggingFatigueMult = weather.trueWindSpeedKts > 22 ? wearFactors.riggingFatigueMult : 1.0;
  nextWear.rigging = Math.max(
    5,
    nextWear.rigging -
      (forces.isOverpowered ? 2.4 : 0.08) * simHoursDelta * wearScale * riggingFatigueMult -
      gybeRigShock,
  );
  nextWear.hull = Math.max(5, nextWear.hull - 0.07 * simHoursDelta * wearScale);
  nextWear.rudder = Math.max(
    10,
    nextWear.rudder - (Math.abs(rudderAngleDeg) > 20 ? 0.35 : 0.06) * simHoursDelta * wearScale,
  );

  // Harbor channel shoal & grounding check
  let coins = prev.inventory.coins;
  let totalRunningCostsCr = prev.inventory.totalRunningCostsCr;
  let groundingCount = prev.passage.groundingCount;
  const channelHazardWarning = nextDepthM < 4.5 && !prev.anchor.deployed;
  let groundedThisTick = false;

  if (nextDepthM < 2.2 && !prev.anchor.deployed && groundingImpactSpeedKts > 1.2) {
    const firstCoastContact = !croatiaLandCollision || prev.passage.depthM >= 2.2;
    if (firstCoastContact) {
      groundedThisTick = true;
      nextWear.hull = Math.max(5, nextWear.hull - 6.5 * wearScale);
      groundingCount += 1;
    }
  }

  // Daily upkeep deduction
  const nextElapsedHours = prev.passage.elapsedHours + simHoursDelta;
  const totalWholeDays = Math.floor(nextElapsedHours / 24);
  let upkeepChargedDays = prev.passage.upkeepChargedDays;
  if (totalWholeDays > upkeepChargedDays) {
    const newDays = totalWholeDays - upkeepChargedDays;
    const dailyCost = cfg.dailyUpkeepCr ?? spec.defaultCfg.dailyUpkeepCr;
    const charge = newDays * dailyCost;
    coins = Math.max(0, coins - charge);
    totalRunningCostsCr += charge;
    upkeepChargedDays = totalWholeDays;
  }

  const electrical = updateElectricalAndGalley(
    prev,
    simHoursDelta,
    engineStep.engine.alternatorWatts,
  );
  electrical.fuelLiters = Math.max(
    0,
    (electrical.fuelLiters ?? spec.fuelTankLiters) - engineStep.fuelConsumedL,
  );

  // Non-fatal failure recovery check (GDD §4: Coastguard Tow / Jury-Rig Harbor Recovery)
  // Standing rigging failure probability escalates nonlinearly as rigF declines under heavy loads
  const rigFailureHourlyChance = computeRiggingFailureChance(
    nextWear.rigging,
    weather.trueWindSpeedKts,
    forces.isOverpowered,
    forces.accidentalGybeSlam,
  );
  const rigLoadParted =
    nextWear.rigging < 24 &&
    (forces.isOverpowered || forces.accidentalGybeSlam) &&
    rigFailureHourlyChance > 0.35;

  let distress: DistressRecoveryState | null = prev.distress;
  if (!distress && profile.preset !== 'arcade') {
    if (nextWear.rigging <= WEAR_TUNING.rigCriticalPartingPct || rigLoadParted) {
      distress = {
        active: true,
        cause: 'rigging-failure',
        title: 'Dismasting Risk — Standing Rigging Parted',
        description:
          'Extreme rigging fatigue forced an emergency jury-rig under bare poles. Accept a Coastguard tow & emergency splice to recover safely.',
        towCostCr: Math.round(spec.defaultCfg.dailyUpkeepCr * 4.5),
        timePenaltyHours: 14,
      };
    } else if (nextWear.hull <= 12) {
      distress = {
        active: true,
        cause: 'hull-breach',
        title: 'Critical Hull Damage — Bilges Flooding',
        description:
          'Repeated shoal grounding strained hull planking. Coastguard salvage pump & haul-out repair will stabilize the vessel.',
        towCostCr: Math.round(spec.defaultCfg.dailyUpkeepCr * 5.0),
        timePenaltyHours: 18,
      };
    } else if (electrical.provisionsDays <= 0 || electrical.waterLiters <= 0) {
      distress = {
        active: true,
        cause: 'provisions-depleted',
        title: 'Galley & Fresh Water Depleted',
        description:
          'Fresh water tanks or sea stores ran dry offshore. Request an emergency supply drop from a passing freighter or patrol cutter.',
        towCostCr: 95,
        timePenaltyHours: 8,
      };
    }
  }

  const distToDest = Math.hypot(prev.passage.totalDistanceNm - nextX, nextZ);
  const arrivedAtCove = distToDest <= COVE_ARRIVAL_DISTANCE_NM;

  let alertMessage: string | null = null;
  if (groundedThisTick) {
    alertMessage = `Shoal grounding! Steer back toward channel center (z ≈ 0 NM) — hull damaged (${Math.round(nextWear.hull)}%).`;
  } else if (engineStep.outOfFuelStall) {
    alertMessage = `${spec.engine.name} stalled — fuel tank empty! Refuel at Chandlery.`;
  } else if (forces.accidentalGybeSlam) {
    alertMessage = 'ACCIDENTAL GYBE! Boom slammed across cockpit from by-the-lee — ease mainsheet before gybing!';
  } else if (forces.maneuverState === 'by-the-lee') {
    alertMessage = 'Sailing BY THE LEE — wind on leeward side of main; gybe risk high!';
  } else if (channelHazardWarning) {
    alertMessage = `Harbor shoal warning (${nextDepthM.toFixed(1)}m depth) — keep inside marked channel!`;
  } else if (weather.phase === 'squall' && prev.reefLevel === 0 && forces.isOverpowered) {
    alertMessage = 'Squall gust overpowering full mainsail! Reef main (Reef 1 or 2) to reduce heel & sail wear.';
  } else if (weather.phase === 'barometer-falling') {
    alertMessage = 'Barometer falling rapidly — squall front approaching.';
  } else if (electrical.batteryAh / electrical.batteryCapacityAh < 0.2) {
    alertMessage = 'House battery low (<20%) — shed fridge or lights to preserve instruments.';
  } else if (electrical.fridgeTempC > 10 && electrical.provisionsDays > 0) {
    alertMessage = 'Galley fridge warm (>10°C) — sea provisions spoiling 2.1× faster!';
  } else if (nextWear.rigging < 35) {
    alertMessage = `Standing rigging worn (${Math.round(nextWear.rigging)}%) — splice at chandlery to prevent failure.`;
  } else if (arrivedAtCove && !prev.passage.arrivedAtCove) {
    alertMessage = `Landfall! Entered ${prev.passage.toName} sheltered anchorage. Keep clear of shoals & drop anchor.`;
  }

  return {
    ...prev,
    realismPreset: profile.preset,
    headingDeg,
    cogDeg,
    rudderAngleDeg,
    surgeVelMs: nextSurgeVelMs,
    swayVelMs: nextSwayVelMs,
    yawRateDegS: nextYawRateDegS,
    rollVelDegS: nextRollVelDegS,
    wavePitchDeg,
    boatSpeedKts,
    sogKts,
    leewayDeg,
    heelDeg: nextHeelDeg,
    pitchDeg: wavePitchDeg,
    apparentWindAngleDeg: awaDeg,
    apparentWindSpeedKts: awsKts,
    pointOfSail: forces.pointOfSail,
    tackSide: forces.tackSide,
    boomSide: forces.boomSide,
    boomAngleDeg: forces.boomAngleDeg,
    maneuverState: forces.maneuverState,
    angleOfAttackDeg: forces.angleOfAttackDeg,
    sailLiftN: forces.sailLiftN,
    sailDragN: forces.sailDragN,
    sailEfficiency: forces.sailEfficiency,
    isLuffing: forces.isLuffing,
    isOverpowered: forces.isOverpowered,
    engine: engineStep.engine,
    electrical,
    wear: nextWear,
    inventory: {
      ...prev.inventory,
      coins,
      totalRunningCostsCr,
    },
    weather,
    passage: {
      ...prev.passage,
      xNm: nextX,
      zNm: nextZ,
      depthM: nextDepthM,
      distanceSailedNm: prev.passage.distanceSailedNm + distNmStep,
      elapsedHours: nextElapsedHours,
      peakSpeedKts: Math.max(prev.passage.peakSpeedKts, boatSpeedKts),
      maxGustKts: Math.max(prev.passage.maxGustKts, weather.gustSpeedKts),
      arrivedAtCove,
      channelHazardWarning,
      groundingCount,
      upkeepChargedDays,
    },
    distress,
    ...(harbourStep ? { harbour: harbourStep.harbour } : {}),
    alertMessage: harbourStep?.alertMessage ?? alertMessage,
    lastLogEntry: forces.accidentalGybeSlam
      ? 'Accidental gybe slammed boom across cockpit.'
      : prev.lastLogEntry,
  };
}

/**
 * Advances the simulation using deterministic fixed-timestep (`FIXED_PHYSICS_DT = 1/60s`) substeps.
 */
export function stepSimulation(
  prev: SimulationState,
  dtSeconds: number,
  controls?: { rudderInput?: number; forceSquall?: boolean },
): SimulationState {
  const clampedDt = clamp(dtSeconds, 0, 0.25);
  if (clampedDt <= 0) return prev;

  const substeps = Math.max(1, Math.round(clampedDt / FIXED_PHYSICS_DT));
  const stepDt = clampedDt / substeps;
  let current = prev;
  for (let i = 0; i < substeps; i++) {
    current = stepFixedSubstep(current, stepDt, i === 0 ? controls : { rudderInput: controls?.rudderInput });
  }
  return current;
}

/**
 * Frame-rate independent fixed-timestep accumulator for the live 3D render loop.
 */
export function stepSimulationWithAccumulator(
  prev: SimulationState,
  accumRef: { current: number },
  rawDtSeconds: number,
  controls?: { rudderInput?: number; forceSquall?: boolean },
): SimulationState {
  accumRef.current = Math.min(accumRef.current + clamp(rawDtSeconds, 0, 0.25), FIXED_PHYSICS_DT * 15);
  let current = prev;
  let first = true;
  while (accumRef.current >= FIXED_PHYSICS_DT) {
    current = stepFixedSubstep(
      current,
      FIXED_PHYSICS_DT,
      first ? controls : { rudderInput: controls?.rudderInput },
    );
    accumRef.current -= FIXED_PHYSICS_DT;
    first = false;
  }
  return current;
}

/**
 * Resolves a non-fatal emergency recovery (Coastguard tow / jury-rig / supply drop)
 * without wiping player progress.
 */
export function resolveDistressRecovery(prev: SimulationState): SimulationState {
  if (!prev.distress) return prev;
  const spec = BOAT_SPECS[prev.boatId];
  const d = prev.distress;
  const paid = Math.min(prev.inventory.coins, d.towCostCr);

  return {
    ...prev,
    inventory: {
      ...prev.inventory,
      coins: prev.inventory.coins - paid,
      totalRunningCostsCr: prev.inventory.totalRunningCostsCr + paid,
    },
    wear: {
      ...prev.wear,
      rigging: d.cause === 'rigging-failure' ? Math.max(prev.wear.rigging, 68) : prev.wear.rigging,
      hull: d.cause === 'hull-breach' ? Math.max(prev.wear.hull, 68) : prev.wear.hull,
    },
    electrical: {
      ...prev.electrical,
      provisionsDays:
        d.cause === 'provisions-depleted'
          ? Math.max(prev.electrical.provisionsDays, 4)
          : prev.electrical.provisionsDays,
      waterLiters:
        d.cause === 'provisions-depleted'
          ? Math.max(prev.electrical.waterLiters, Math.round(spec.waterTankLiters * 0.5))
          : prev.electrical.waterLiters,
    },
    passage: {
      ...prev.passage,
      zNm: d.cause === 'hull-breach' ? 0 : prev.passage.zNm, // Towed back into safe deep channel
      elapsedHours: prev.passage.elapsedHours + d.timePenaltyHours,
    },
    reefLevel: 1,
    surgeVelMs: 1.5,
    boatSpeedKts: 1.5 * MS_TO_KTS,
    distress: null,
    alertMessage: `Recovered: ${d.title} resolved (+${d.timePenaltyHours}h elapsed, -${paid} Cr).`,
    lastLogEntry: `Emergency assistance logged (-${paid} Cr, +${d.timePenaltyHours}h).`,
  };
}

/**
 * Simulates sleeping / standing off-watch for up to `hours` while Windvane or Compass
 * autopilot sails the boat (or while anchored). Wakes early if squall hits, battery runs low,
 * anchor drags, distress occurs, or destination cove is reached.
 */
export function simulateWatchSleep(
  prev: SimulationState,
  hours: number,
): { state: SimulationState; wokeReason: string } {
  let current = { ...prev };
  const steps = Math.max(1, Math.round(hours * 10));
  const stepSimHours = hours / steps;
  const savedCompression = current.timeCompression;

  let wokeReason = `Completed ${hours.toFixed(1)}h watch smoothly.`;
  const baseSimHoursPerSec = getBaseSimHoursPerRealSec(
    current.passage.fromHubId,
    current.passage.toHubId,
  );
  const dtPerStep = stepSimHours / baseSimHoursPerSec;

  for (let i = 0; i < steps; i++) {
    current.timeCompression = 60;
    const microDt = clamp(dtPerStep / 60, 0.01, 0.25);
    const reps = Math.max(1, Math.round(dtPerStep / (60 * microDt)));
    for (let r = 0; r < reps; r++) {
      current = stepSimulation(current, microDt);
    }

    if (current.distress?.active) {
      wokeReason = `Woken by emergency alarm: ${current.distress.title}`;
      break;
    }
    if (current.weather.phase === 'squall' && current.reefLevel === 0 && !current.anchor.deployed) {
      wokeReason = 'Woken by squall alarm! Wind > 28 kts — reef mainsail immediately.';
      break;
    }
    if (current.anchor.deployed && current.anchor.dragging) {
      wokeReason = 'Woken by anchor drag alarm!';
      break;
    }
    if (current.passage.arrivedAtCove && !prev.passage.arrivedAtCove) {
      wokeReason = `Woken by landfall alarm off ${current.passage.toName}!`;
      break;
    }
    if (current.electrical.batteryAh <= current.electrical.batteryCapacityAh * 0.15) {
      wokeReason = 'Woken by low-voltage battery alarm (<15%).';
      break;
    }
  }

  current.timeCompression = savedCompression;
  current.lastLogEntry = wokeReason;
  return { state: current, wokeReason };
}

export function deployOrRaiseAnchor(prev: SimulationState): SimulationState {
  if (prev.anchor.deployed) {
    return {
      ...prev,
      anchor: {
        ...prev.anchor,
        deployed: false,
        dragging: false,
      },
      lastLogEntry: 'Anchor weighed and secured on bow roller.',
      alertMessage: null,
    };
  }

  const depth = prev.passage.depthM;
  if (depth > 45) {
    return {
      ...prev,
      alertMessage: `Too deep to anchor here (${Math.round(depth)}m). Sail closer to cove (< 40m depth).`,
    };
  }

  const recommendedRode = Math.round((depth + 2) * 5);
  return {
    ...prev,
    surgeVelMs: 0,
    swayVelMs: 0,
    yawRateDegS: 0,
    rollVelDegS: 0,
    boatSpeedKts: 0,
    autopilotMode: 'manual',
    anchor: {
      ...prev.anchor,
      deployed: true,
      anchorLatNm: prev.passage.zNm,
      anchorLonNm: prev.passage.xNm,
      depthAtAnchorM: Math.round(depth),
      rodeLengthM: clamp(recommendedRode, 25, 85),
      holdingQuality: depth < 14 ? 'Sand' : 'Mud',
      holdingFactor: 0.92,
      dragging: false,
      swingAngleDeg: normalizeAngle360(prev.weather.trueWindDirDeg + 180),
    },
    lastLogEntry: `Anchor set in ${Math.round(depth)}m sand with ${clamp(recommendedRode, 25, 85)}m chain.`,
    alertMessage: null,
  };
}

export function estimatePassageStock(state: SimulationState): PassageStockEstimate {
  const spec = BOAT_SPECS[state.boatId];
  const remainingNm = Math.max(10, state.passage.totalDistanceNm - state.passage.xNm);
  const avgCruiseKts = Math.max(3.4, spec.hullSpeedKts * 0.65);
  const etaDays = Math.max(0.5, remainingNm / avgCruiseKts / 24);
  const reserveFactor = 1.25;

  const waterNeededL = Math.min(spec.waterTankLiters, Math.ceil(etaDays * 3.5 * reserveFactor + 6));
  const dryFoodNeededDays = Math.min(
    spec.fridgeCapacityDays + 6,
    Number((etaDays * reserveFactor + 1.0).toFixed(1)),
  );
  const fuelNeededL = Math.min(spec.fuelTankLiters, Math.ceil(4 + etaDays * 2.5));
  const gasNeededPct = Math.min(100, Math.ceil(etaDays * 4 + 12));

  const waterHaveL = state.electrical.waterLiters;
  const dryFoodHaveDays = state.electrical.dryFoodDays ?? state.electrical.provisionsDays * 0.65;
  const chilledFoodHaveDays = state.electrical.chilledFoodDays ?? state.electrical.provisionsDays * 0.35;
  const fuelHaveL = state.electrical.fuelLiters ?? spec.fuelTankLiters * 0.85;
  const gasHavePct = state.electrical.cookingGasPct ?? 88;
  const sparesUsed = countLockerSlotsUsed(state.inventory.parts);

  const shortages: string[] = [];
  let topUpCostCr = 0;

  if (waterHaveL < waterNeededL) {
    const deficit = waterNeededL - waterHaveL;
    shortages.push(`Water (${Math.ceil(deficit)}L short)`);
    topUpCostCr += Math.ceil(deficit / 50) * 30;
  }
  if (dryFoodHaveDays + chilledFoodHaveDays < dryFoodNeededDays) {
    const deficit = dryFoodNeededDays - (dryFoodHaveDays + chilledFoodHaveDays);
    shortages.push(`Food (${deficit.toFixed(1)}d short)`);
    topUpCostCr += Math.ceil(deficit / 4) * 42;
  }
  if (fuelHaveL < fuelNeededL) {
    const deficit = fuelNeededL - fuelHaveL;
    shortages.push(`Diesel (${Math.ceil(deficit)}L short)`);
    topUpCostCr += Math.ceil(deficit / 25) * 48;
  }
  if (gasHavePct < gasNeededPct) {
    shortages.push('Galley LPG low');
    topUpCostCr += 35;
  }

  return {
    etaDays: Number(etaDays.toFixed(1)),
    waterNeededL,
    waterHaveL,
    dryFoodNeededDays,
    dryFoodHaveDays,
    chilledFoodHaveDays,
    fuelNeededL,
    fuelHaveL,
    gasNeededPct,
    gasHavePct,
    sparesUsed,
    sparesCapacity: spec.spareLockerCapacity,
    ready: shortages.length === 0,
    shortages,
    topUpCostCr,
  };
}

export function topUpLockerForPassage(prev: SimulationState): SimulationState {
  const est = estimatePassageStock(prev);
  if (est.ready) {
    return { ...prev, lastLogEntry: 'Voyage locker already stocked for next leg.' };
  }
  const spec = BOAT_SPECS[prev.boatId];
  let coins = prev.inventory.coins;
  let waterLiters = prev.electrical.waterLiters;
  let dryFoodDays = prev.electrical.dryFoodDays ?? prev.electrical.provisionsDays * 0.65;
  let chilledFoodDays = prev.electrical.chilledFoodDays ?? prev.electrical.provisionsDays * 0.35;
  let fuelLiters = prev.electrical.fuelLiters ?? spec.fuelTankLiters * 0.85;
  let cookingGasPct = prev.electrical.cookingGasPct ?? 88;
  let spent = 0;

  while (waterLiters < est.waterNeededL && coins >= 30 && waterLiters < spec.waterTankLiters) {
    coins -= 30;
    spent += 30;
    waterLiters = Math.min(spec.waterTankLiters, waterLiters + 50);
  }
  while (dryFoodDays + chilledFoodDays < est.dryFoodNeededDays && coins >= 42) {
    coins -= 42;
    spent += 42;
    dryFoodDays = Math.min(spec.fridgeCapacityDays + 6, dryFoodDays + 4);
  }
  while (fuelLiters < est.fuelNeededL && coins >= 48 && fuelLiters < spec.fuelTankLiters) {
    coins -= 48;
    spent += 48;
    fuelLiters = Math.min(spec.fuelTankLiters, fuelLiters + 25);
  }
  if (cookingGasPct < est.gasNeededPct && coins >= 35) {
    coins -= 35;
    spent += 35;
    cookingGasPct = Math.min(100, cookingGasPct + 50);
  }

  return {
    ...prev,
    inventory: { ...prev.inventory, coins },
    electrical: {
      ...prev.electrical,
      waterLiters,
      dryFoodDays,
      chilledFoodDays,
      provisionsDays: dryFoodDays + chilledFoodDays,
      fuelLiters,
      fuelCapacityLiters: spec.fuelTankLiters,
      cookingGasPct,
    },
    alertMessage: null,
    lastLogEntry: `Topped up voyage locker for ${est.etaDays}d passage (-${spent} Cr).`,
  };
}

export function buyChandleryItem(prev: SimulationState, itemId: string): SimulationState {
  const item = CHANDLERY_ITEMS.find((c) => c.id === itemId);
  if (!item || prev.inventory.coins < item.price) return prev;

  const spec = BOAT_SPECS[prev.boatId];

  // Consumables (water, dry/cold food, fuel, LPG) apply immediately to vessel tanks/lockers
  if (
    item.provisionsDaysAdd ||
    item.dryFoodDaysAdd ||
    item.chilledFoodDaysAdd ||
    item.waterLitersAdd ||
    item.fuelLitersAdd ||
    item.cookingGasPctAdd
  ) {
    const coins = prev.inventory.coins - item.price;
    const prevDry = prev.electrical.dryFoodDays ?? prev.electrical.provisionsDays * 0.65;
    const prevChilled = prev.electrical.chilledFoodDays ?? prev.electrical.provisionsDays * 0.35;
    const dryAdd =
      item.dryFoodDaysAdd ??
      (item.chilledFoodDaysAdd ? 0 : item.provisionsDaysAdd ?? 0);
    const chilledAdd = item.chilledFoodDaysAdd ?? 0;

    const nextDry = Math.min(spec.fridgeCapacityDays + 6, prevDry + dryAdd);
    const nextChilled = Math.min(spec.fridgeCapacityDays, prevChilled + chilledAdd);
    const nextWater = Math.min(
      spec.waterTankLiters,
      prev.electrical.waterLiters + (item.waterLitersAdd ?? 0),
    );
    const nextFuel = Math.min(
      spec.fuelTankLiters,
      (prev.electrical.fuelLiters ?? spec.fuelTankLiters * 0.85) + (item.fuelLitersAdd ?? 0),
    );
    const nextGas = Math.min(
      100,
      (prev.electrical.cookingGasPct ?? 88) + (item.cookingGasPctAdd ?? 0),
    );

    return {
      ...prev,
      inventory: { ...prev.inventory, coins },
      electrical: {
        ...prev.electrical,
        dryFoodDays: nextDry,
        chilledFoodDays: nextChilled,
        provisionsDays: nextDry + nextChilled,
        waterLiters: nextWater,
        fuelLiters: nextFuel,
        fuelCapacityLiters: spec.fuelTankLiters,
        cookingGasPct: nextGas,
      },
      alertMessage: null,
      lastLogEntry: `Loaded ${item.name} aboard.`,
    };
  }

  // Enforce spare locker slot capacity
  const usedSlots = countLockerSlotsUsed(prev.inventory.parts);
  const itemSlots = item.lockerSlots ?? 1;
  if (usedSlots + itemSlots > spec.spareLockerCapacity) {
    return {
      ...prev,
      alertMessage: `Spare locker full (${usedSlots}/${spec.spareLockerCapacity} slots on ${spec.name}). Use parts or upgrade vessel.`,
    };
  }

  const coins = prev.inventory.coins - item.price;
  return {
    ...prev,
    inventory: {
      ...prev.inventory,
      coins,
      parts: {
        ...prev.inventory.parts,
        [item.id]: (prev.inventory.parts[item.id] ?? 0) + 1,
      },
    },
    alertMessage: null,
    lastLogEntry: `Purchased ${item.name} for spare locker (${usedSlots + itemSlots}/${spec.spareLockerCapacity} slots).`,
  };
}

export function applySparePartRepair(
  prev: SimulationState,
  itemId: string,
): SimulationState {
  const item = CHANDLERY_ITEMS.find((c) => c.id === itemId);
  const qty = prev.inventory.parts[itemId] ?? 0;
  if (!item || !item.targetSystem || !item.repairAmount || qty <= 0) return prev;

  const sys: SystemKey = item.targetSystem;
  const currentCond = prev.wear[sys];
  if (currentCond >= 100) return prev;

  return {
    ...prev,
    wear: {
      ...prev.wear,
      [sys]: Math.min(100, currentCond + item.repairAmount),
    },
    inventory: {
      ...prev.inventory,
      parts: {
        ...prev.inventory.parts,
        [itemId]: qty - 1,
      },
    },
    lastLogEntry: `Used ${item.name}: ${sys} restored to ${Math.min(100, Math.round(currentCond + item.repairAmount))}%.`,
  };
}

export function acceptCharterContract(
  prev: SimulationState,
  contract: CharterContract,
): SimulationState {
  return {
    ...prev,
    inventory: {
      ...prev.inventory,
      activeContract: contract,
    },
    lastLogEntry: `Signed charter: ${contract.title} (+${contract.rewardCr} Cr on arrival at ${contract.toName}).`,
  };
}

export function settlePassageCompletion(prev: SimulationState): {
  state: SimulationState;
  harborBountyCr: number;
  contractBonusCr: number;
  portFeeCr: number;
  netEarnedCr: number;
} {
  const spec = BOAT_SPECS[prev.boatId];
  const harborBountyCr = Math.round(450 + prev.passage.totalDistanceNm * 4);
  const portFeeCr = Math.round((prev.vesselCfg?.dailyUpkeepCr ?? spec.defaultCfg.dailyUpkeepCr) * 1.5);

  let contractBonusCr = 0;
  let totalChartersCompleted = prev.inventory.totalChartersCompleted;
  const contract = prev.inventory.activeContract;
  if (contract && contract.toHubId === prev.passage.toHubId) {
    const onTime = prev.passage.elapsedHours <= contract.deadlineHours;
    const intact = !contract.fragile || prev.passage.groundingCount === 0;
    contractBonusCr = Math.round(contract.rewardCr * (onTime ? 1.0 : 0.65) * (intact ? 1.0 : 0.7));
    totalChartersCompleted += 1;
  }

  const netEarnedCr = harborBountyCr + contractBonusCr - portFeeCr;
  const nextCoins = Math.max(0, prev.inventory.coins + netEarnedCr);

  const updated: SimulationState = {
    ...prev,
    inventory: {
      ...prev.inventory,
      coins: nextCoins,
      activeContract: contract && contract.toHubId === prev.passage.toHubId ? null : contract,
      totalRunningCostsCr: prev.inventory.totalRunningCostsCr + portFeeCr,
      totalChartersCompleted,
    },
    passage: {
      ...prev.passage,
      voyageComplete: true,
      visitedHubIds: Array.from(new Set([...prev.passage.visitedHubIds, prev.passage.toHubId])),
    },
    lastLogEntry: `Logged landfall at ${prev.passage.toName}. Harbor +${harborBountyCr} Cr, Charter +${contractBonusCr} Cr, Port dues -${portFeeCr} Cr.`,
  };

  return { state: updated, harborBountyCr, contractBonusCr, portFeeCr, netEarnedCr };
}

export function updateVesselCfg(
  prev: SimulationState,
  patch: Partial<VesselCfgParams>,
): SimulationState {
  return {
    ...prev,
    vesselCfg: {
      ...prev.vesselCfg,
      ...patch,
    },
    lastLogEntry: 'Updated boat.cfg / hydrodynamic surface parameters.',
  };
}

export function resetVesselCfg(prev: SimulationState): SimulationState {
  return {
    ...prev,
    vesselCfg: { ...BOAT_SPECS[prev.boatId].defaultCfg },
    lastLogEntry: `Reset ${BOAT_SPECS[prev.boatId].name} boat.cfg to factory spec.`,
  };
}

export function switchOrPurchaseBoat(prev: SimulationState, targetBoat: BoatId): SimulationState {
  if (prev.boatId === targetBoat) return prev;
  const spec = BOAT_SPECS[targetBoat];
  if (!spec) return prev;

  const cost = spec.priceCoins > 0 ? spec.priceCoins : 0;
  if (prev.inventory.coins < cost) {
    return {
      ...prev,
      alertMessage: `Need ${cost} Cr to commission the ${spec.name} (complete passages & charters to earn credits).`,
    };
  }

  return {
    ...prev,
    boatId: targetBoat,
    exteriorModelId: spec.exteriorModelId,
    vesselCfg: { ...spec.defaultCfg },
    engine: createInitialEngineState(),
    staysailDeployed: spec.hasStaysail,
    inventory: {
      ...prev.inventory,
      coins: prev.inventory.coins - cost,
    },
    electrical: {
      ...prev.electrical,
      batteryCapacityAh: spec.batteryCapacityAh,
      batteryAh: spec.batteryCapacityAh * 0.9,
      dryFoodDays: Math.round(spec.fridgeCapacityDays * 0.55 * 10) / 10,
      chilledFoodDays: Math.round(spec.fridgeCapacityDays * 0.45 * 10) / 10,
      provisionsDays: spec.fridgeCapacityDays,
      waterLiters: spec.waterTankLiters * 0.9,
      fuelCapacityLiters: spec.fuelTankLiters,
      fuelLiters: spec.fuelTankLiters * 0.9,
      cookingGasPct: 92,
    },
    wear: {
      mainsail: 100,
      rigging: 100,
      hull: 100,
      rudder: 100,
      battery: 100,
      fridge: 100,
    },
    lastLogEntry: `Commissioned ${spec.name} (${spec.subtitle}).`,
    alertMessage: null,
  };
}

export function toggleAuxiliaryEngine(prev: SimulationState): SimulationState {
  const spec = BOAT_SPECS[prev.boatId];
  const cur = prev.engine ?? createInitialEngineState();
  if (cur.running) {
    return {
      ...prev,
      engine: {
        ...cur,
        running: false,
        throttlePct: 0,
        thrustN: 0,
        fuelBurnLph: 0,
        alternatorWatts: 0,
      },
      lastLogEntry: `Stopped ${spec.engine.name}.`,
    };
  }
  const fuel = prev.electrical.fuelLiters ?? 0;
  if (fuel <= 0.01) {
    return {
      ...prev,
      engine: { ...cur, running: false, throttlePct: 0, rpm: 0, thrustN: 0, fuelBurnLph: 0, alternatorWatts: 0 },
      alertMessage: `Cannot start ${spec.engine.name} — ${spec.engine.fuelLabel.toLowerCase()} tank empty!`,
    };
  }
  return {
    ...prev,
    engine: {
      ...cur,
      running: true,
      throttlePct: 0,
      rpm: Math.round(spec.engine.idleRpm * 0.85),
      thrustN: 0,
    },
    alertMessage: null,
    lastLogEntry: `Started ${spec.engine.name} (${spec.engine.type === 'outboard' ? 'Transom Outboard' : 'Inboard Diesel'}).`,
  };
}

export function setAuxiliaryThrottle(prev: SimulationState, throttlePct: number): SimulationState {
  const spec = BOAT_SPECS[prev.boatId];
  const cur = prev.engine ?? createInitialEngineState();
  const nextPct = Math.round(clamp(throttlePct, -100, 100));
  const inGear = Math.abs(nextPct) >= 4;
  if (!cur.running && !inGear) {
    return {
      ...prev,
      engine: { ...cur, throttlePct: 0 },
    };
  }
  const fuel = prev.electrical.fuelLiters ?? 0;
  if (!cur.running && fuel <= 0.01) {
    return {
      ...prev,
      engine: { ...cur, running: false, throttlePct: 0 },
      alertMessage: `Cannot engage throttle — ${spec.engine.fuelLabel.toLowerCase()} tank empty!`,
    };
  }
  const gearLabel =
    nextPct === 0 || !inGear
      ? 'Neutral'
      : nextPct > 0
        ? `Ahead ${nextPct}%`
        : `Reverse ${Math.abs(nextPct)}%`;
  return {
    ...prev,
    engine: {
      ...cur,
      running: true,
      throttlePct: inGear ? nextPct : 0,
      rpm: cur.running ? cur.rpm : Math.round(spec.engine.idleRpm * 0.85),
    },
    alertMessage: null,
    lastLogEntry: `${spec.engine.name}: ${gearLabel}.`,
  };
}

export function toggleMainsail(prev: SimulationState): SimulationState {
  const nextDeployed = !(prev.mainDeployed ?? true);
  return {
    ...prev,
    mainDeployed: nextDeployed,
    alertMessage: null,
    lastLogEntry: nextDeployed
      ? 'Mainsail hoisted and drawing.'
      : 'Mainsail dropped onto boom (bare main).',
  };
}

export function setManualWeatherWind(
  prev: SimulationState,
  patch: { trueWindSpeedKts?: number; trueWindDirDeg?: number; manualWindHold?: boolean },
): SimulationState {
  const nextSpeed =
    patch.trueWindSpeedKts !== undefined
      ? clamp(patch.trueWindSpeedKts, 0, 45)
      : prev.weather.trueWindSpeedKts;
  const nextDir =
    patch.trueWindDirDeg !== undefined
      ? normalizeAngle360(patch.trueWindDirDeg)
      : prev.weather.trueWindDirDeg;
  const manualWindHold =
    patch.manualWindHold !== undefined
      ? patch.manualWindHold
      : patch.trueWindSpeedKts !== undefined || patch.trueWindDirDeg !== undefined
        ? true
        : Boolean(prev.weather.manualWindHold);
  const waveHeightM =
    nextSpeed <= 1 ? 0.08 : clamp(0.16 + nextSpeed * 0.052, 0.2, 3.4);
  const gustSpeedKts =
    nextSpeed <= 1 ? nextSpeed : nextSpeed + Math.max(1.0, nextSpeed * 0.14);

  return {
    ...prev,
    weather: {
      ...prev.weather,
      phase: 'trade-winds',
      barometerHpa: 1018,
      barometerTrend: 'Steady',
      rainIntensity: 0,
      cloudCover: nextSpeed > 22 ? 0.35 : 0.12,
      trueWindSpeedKts: nextSpeed,
      trueWindDirDeg: nextDir,
      gustSpeedKts,
      waveHeightM,
      manualWindHold,
      forecastText: manualWindHold
        ? `Manual Weather Override: Wind ${Math.round(nextSpeed)} kt from ${String(Math.round(nextDir)).padStart(3, '0')}°, seas ${waveHeightM.toFixed(1)}m.`
        : prev.weather.forecastText,
    },
    lastLogEntry: manualWindHold
      ? `Set manual wind to ${Math.round(nextSpeed)} kt @ ${String(Math.round(nextDir)).padStart(3, '0')}°.`
      : 'Returned wind to automatic diurnal forecast.',
  };
}
