import type {
  AutopilotMode,
  BoatSpec,
  BoatWearState,
  RealismSwitchProfile,
  SimulationState,
  VesselCfgParams,
} from '../types/sailing';
import { isCroatiaPassage } from '../world/croatiaCoast.js';
import { KTS_TO_MS, MS_TO_KTS, WATER_RHO, type FoilForceOutput } from './foilPhysics';
import { computeGzRightingMomentNm, evaluateHullResistance } from './hullPhysics';
import { HYDRO_TUNING, SIM_TIME_TUNING } from './tuning';

/**
 * Simulation time-rate constants (1x baseline):
 * - Trade-Wind routes compress ocean distance visually to PASSAGE_NM_TO_WORLD_M = 55 m/NM,
 *   so 0.008 sim-hr/s (28.8x clock) makes 5-6 kt match ~0.85x water speed visually.
 * - Croatian Adriatic renders at true 1:1 scale (CROATIA_NM_TO_WORLD_M = 1852 m/NM),
 *   so 1x uses true real-time 1/3600 sim-hr/s (5.4 kt = 2.78 m/s scene speed past buoys & quays).
 */
export const TRADE_WIND_SIM_HOURS_PER_SEC = SIM_TIME_TUNING.tradeWindSimHoursPerSec;
export const CROATIA_1TO1_SIM_HOURS_PER_SEC = SIM_TIME_TUNING.croatia1To1SimHoursPerSec;

export function getBaseSimHoursPerRealSec(fromHubId: string, toHubId: string): number {
  return isCroatiaPassage(fromHubId, toHubId)
    ? CROATIA_1TO1_SIM_HOURS_PER_SEC
    : TRADE_WIND_SIM_HOURS_PER_SEC;
}

export function getSimHoursPerRealSec(
  fromHubId: string,
  toHubId: string,
  timeCompression: 1 | 10 | 60,
): number {
  return getBaseSimHoursPerRealSec(fromHubId, toHubId) * timeCompression;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function normalizeAngle360(deg: number): number {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

export interface PureSailingStepInput {
  spec: BoatSpec;
  cfg: VesselCfgParams;
  profile: RealismSwitchProfile;
  forces: FoilForceOutput;
  hullFoulingMult: number;
  rudderWearPct: number;
  surgeVelMs: number;
  swayVelMs: number;
  yawRateDegS: number;
  rollVelDegS: number;
  headingDeg: number;
  heelDeg: number;
  rudderAngleDeg: number;
  awaDeg: number;
  waveHeightM: number;
  waveCyclePhase: number;
  autopilotMode: AutopilotMode;
  timeCompression: 1 | 10 | 60;
  dt: number;
  physAccelTimeScale: number;
}

export interface PureSailingStepOutput {
  nextSurgeVelMs: number;
  nextSwayVelMs: number;
  nextYawRateDegS: number;
  headingDeg: number;
  nextRollVelDegS: number;
  nextHeelDeg: number;
  leewayDeg: number;
  wavePitchDeg: number;
  delftDragTotalN: number;
  overpowerDragMult: number;
  turningDragMagN: number;
  effMassKg: number;
  yawInertia: number;
  rudderAreaRatio: number;
  rudderHealth: number;
  lengthAgility: number;
  weatherHelmTorque: number;
  yawDampingTorque: number;
  sailRudderFlowFactor: number;
}

/**
 * Isolated pure-sailing 4-DOF rigid-body dynamics solver (surge, sway, yaw, heel).
 * Completely decoupled from auxiliary engine propulsion so engine changes can never
 * break pure sailing physics:
 *  - Hydrodynamic hull/turning/slamming drag acts strictly against positive forward headway.
 *  - Pure sailing surge velocity is unconditionally clamped >= 0 (no backward drift in irons/luffing).
 */
export function stepPureSailingDynamics(input: PureSailingStepInput): PureSailingStepOutput {
  const {
    spec,
    cfg,
    profile,
    forces,
    hullFoulingMult,
    rudderWearPct,
    swayVelMs,
    yawRateDegS,
    rollVelDegS,
    headingDeg: prevHeadingDeg,
    heelDeg,
    rudderAngleDeg,
    awaDeg,
    waveHeightM,
    waveCyclePhase,
    autopilotMode,
    timeCompression,
    dt,
    physAccelTimeScale,
  } = input;

  const effMassKg = cfg.massKg * 1.08;
  const u = Math.max(0, input.surgeVelMs);
  const v = swayVelMs;

  const lengthScale = cfg.boatLengthM / Math.max(1, spec.defaultCfg.boatLengthM);
  const wettedScale = cfg.wingSurDragM2 / Math.max(0.2, spec.defaultCfg.wingSurDragM2);
  const delftDrag = evaluateHullResistance(
    spec.id,
    spec.delftHull,
    u,
    heelDeg,
    spec.keelType,
    lengthScale,
    wettedScale,
    hullFoulingMult,
    true,
  );
  const overpowerDragMult = forces.isOverpowered
    ? 1 + (Math.abs(heelDeg) - spec.maxSafeHeelDeg) * 0.04
    : 1.0;
  const rudRad = degToRad(rudderAngleDeg);
  const turningDragMagN =
    0.5 * WATER_RHO * cfg.rudderAreaM2 * 2.2 * Math.sin(rudRad) * Math.sin(rudRad) * (u * u + 0.5) +
    Math.abs(yawRateDegS) * cfg.massKg * 0.015;

  // Hydrodynamic resistance only opposes positive headway and vanishes cleanly at rest (u === 0)
  const forwardFlowFade = clamp(u / SIM_TIME_TUNING.pureSailingForwardFadeMs, 0, 1);
  const rSailSurgeN =
    u > 1e-4
      ? delftDrag.totalDragN * overpowerDragMult +
        (turningDragMagN + forces.waveSlamDragN) * forwardFlowFade
      : 0;

  const fNetSailSurgeN = forces.fDriveN + forces.waveSurfPushN - rSailSurgeN;
  const nextSurgeVelMs = clamp(
    u + (fNetSailSurgeN / effMassKg) * dt * physAccelTimeScale,
    0,
    forces.hullSpeedMs * 1.24,
  );

  // Sway (lateral leeway) equation: Sail side force vs. Keel hydrodynamic lateral resistance
  const swayMassKg = cfg.massKg * 1.48;
  const uFlowMs = Math.max(0.65, Math.abs(nextSurgeVelMs));
  const keelLatResistanceN =
    0.5 * WATER_RHO * uFlowMs * cfg.keelAreaM2 * 4.6 * v +
    0.5 * WATER_RHO * cfg.wingSurDragM2 * 0.65 * v * Math.abs(v);
  const fNetSwayN = forces.fLatSignedN - keelLatResistanceN;
  const nextSwayVelMs = clamp(
    v + (fNetSwayN / swayMassKg) * dt * physAccelTimeScale,
    -1.6,
    1.6,
  );

  // Yaw rotational dynamics: Rudder hydrodynamic torque + subtle weather helm
  const rudderAreaRatio = clamp(cfg.rudderAreaM2 / spec.defaultCfg.rudderAreaM2, 0.5, 1.8);
  const rudderHealth = lerpScalar(0.5, 1.0, rudderWearPct / 100);
  const sailRudderFlowFactor = clamp(nextSurgeVelMs / 1.35, 0.16, 1.35);
  const lengthAgility = clamp(8.5 / cfg.boatLengthM, 0.68, 1.35);
  const yawInertia = Math.max(1200, cfg.massKg * cfg.boatLengthM * cfg.boatLengthM * 0.085);
  const turnTorque =
    rudderAngleDeg * sailRudderFlowFactor * rudderAreaRatio * rudderHealth * lengthAgility * yawInertia * 0.96;
  const weatherHelmDeg =
    profile.preset !== 'arcade' && Math.abs(heelDeg) > 16
      ? -Math.sign(heelDeg) * (Math.abs(heelDeg) - 16) * 0.14
      : 0;
  const weatherHelmTorque = weatherHelmDeg * yawInertia * 0.9;
  const yawDampingTorque = yawRateDegS * yawInertia * 2.6;
  const nextYawRateDegS = clamp(
    yawRateDegS + ((turnTorque + weatherHelmTorque - yawDampingTorque) / yawInertia) * dt * physAccelTimeScale,
    -38,
    38,
  );
  const yawStepScale = autopilotMode !== 'manual' ? clamp(Math.sqrt(timeCompression), 1, 4) : 1;
  const headingDeg = normalizeAngle360(prevHeadingDeg + nextYawRateDegS * dt * yawStepScale);

  // Roll / Heel 2nd-order rotational dynamics: M_heel - M_GZ(phi) - c * phi_dot
  const heelRad = degToRad(heelDeg);
  const rollInertia = Math.max(450, cfg.massKg * spec.deckBeamM * spec.deckBeamM * 0.14);
  const stabilityScale = cfg.stabilityBody / Math.max(0.1, spec.defaultCfg.stabilityBody);
  const rightingTorqueNm = computeGzRightingMomentNm(
    cfg.massKg,
    heelDeg,
    spec.gzCurve,
    stabilityScale,
  );
  const effectiveHeelingNm =
    forces.heelingTorqueNm *
    Math.pow(Math.max(0.25, Math.cos(heelRad)), HYDRO_TUNING.heelAerodynamicCosExp);
  const rollDampingNm = rollVelDegS * rollInertia * 0.082;
  const netRollTorqueNm = effectiveHeelingNm - rightingTorqueNm - rollDampingNm;
  const nextRollVelDegS = clamp(
    rollVelDegS + radToDeg(netRollTorqueNm / rollInertia) * dt * 2.2,
    -55,
    55,
  );
  const nextHeelDeg = clamp(
    heelDeg + nextRollVelDegS * dt * 2.2,
    -profile.forgivingHeelCapDeg,
    profile.forgivingHeelCapDeg,
  );

  const leewayRad = Math.atan2(nextSwayVelMs, Math.max(0.35, Math.abs(nextSurgeVelMs)));
  const leewayDeg =
    Math.abs(awaDeg) < 125 && nextSurgeVelMs > 0.13
      ? clamp(radToDeg(leewayRad) * profile.leewayScale, -14, 14)
      : 0;

  const wavePitchDeg =
    Math.sin(waveCyclePhase * HYDRO_TUNING.wavePitchFreqMult) *
    ((HYDRO_TUNING.wavePitchBaseDeg + waveHeightM * HYDRO_TUNING.wavePitchPerMeterDeg) /
      Math.max(0.5, cfg.pitchDampening));

  return {
    nextSurgeVelMs,
    nextSwayVelMs,
    nextYawRateDegS,
    headingDeg,
    nextRollVelDegS,
    nextHeelDeg,
    leewayDeg,
    wavePitchDeg,
    delftDragTotalN: delftDrag.totalDragN,
    overpowerDragMult,
    turningDragMagN,
    effMassKg,
    yawInertia,
    rudderAreaRatio,
    rudderHealth,
    lengthAgility,
    weatherHelmTorque,
    yawDampingTorque,
    sailRudderFlowFactor,
  };
}

function lerpScalar(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

export function buildPureSailingInput(
  prev: SimulationState,
  spec: BoatSpec,
  cfg: VesselCfgParams,
  profile: RealismSwitchProfile,
  forces: FoilForceOutput,
  hullFoulingMult: number,
  rudderAngleDeg: number,
  awaDeg: number,
  waveCyclePhase: number,
  dt: number,
  physAccelTimeScale: number,
  wear: Pick<BoatWearState, 'rudder'> = prev.wear,
): PureSailingStepInput {
  return {
    spec,
    cfg,
    profile,
    forces,
    hullFoulingMult,
    rudderWearPct: wear.rudder,
    surgeVelMs: prev.surgeVelMs,
    swayVelMs: prev.swayVelMs,
    yawRateDegS: prev.yawRateDegS,
    rollVelDegS: prev.rollVelDegS,
    headingDeg: prev.headingDeg,
    heelDeg: prev.heelDeg,
    rudderAngleDeg,
    awaDeg,
    waveHeightM: prev.weather.waveHeightM,
    waveCyclePhase,
    autopilotMode: prev.autopilotMode,
    timeCompression: prev.timeCompression,
    dt,
    physAccelTimeScale,
  };
}
