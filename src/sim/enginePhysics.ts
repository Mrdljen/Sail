import type {
  AutopilotMode,
  BoatSpec,
  EngineSpec,
  EngineState,
  RealismSwitchProfile,
  VesselCfgParams,
} from '../types/sailing';
import { WATER_RHO, type FoilForceOutput } from './foilPhysics';
import { evaluateHullResistance } from './hullPhysics';
import type { PureSailingStepOutput } from './sailingPhysics';
import { ENGINE_TUNING, SIM_TIME_TUNING } from './tuning';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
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

export const MAX_ENGINE_ASTERN_SPEED_MS = ENGINE_TUNING.maxAsternSpeedMs;

export function createInitialEngineState(): EngineState {
  return {
    running: false,
    throttlePct: 0,
    rpm: 0,
    thrustN: 0,
    fuelBurnLph: 0,
    alternatorWatts: 0,
    propSpinRad: 0,
  };
}

export interface EngineStepOutput {
  engine: EngineState;
  fuelConsumedL: number;
  outOfFuelStall: boolean;
}

/**
 * Pure auxiliary propulsion & electrical charging model for sailboat outboards and inboard diesels.
 * Models idle/load RPM response, propeller advance-ratio thrust roll-off near pitch speed,
 * reverse thrust attenuation (~72% bollard efficiency), fuel consumption, and alternator output.
 */
export function stepEngineState(
  spec: EngineSpec,
  prev: EngineState,
  fuelLiters: number,
  hullSpeedMs: number,
  surgeVelMs: number,
  dtSec: number,
  simHoursDelta: number,
  anchored: boolean,
): EngineStepOutput {
  const safeThrottle = clamp(prev.throttlePct, -100, 100);
  const safeFuel = Math.max(0, fuelLiters);

  if (prev.running && safeFuel <= 0.001) {
    return {
      engine: {
        running: false,
        throttlePct: 0,
        rpm: 0,
        thrustN: 0,
        fuelBurnLph: 0,
        alternatorWatts: 0,
        propSpinRad: prev.propSpinRad,
      },
      fuelConsumedL: 0,
      outOfFuelStall: true,
    };
  }

  if (!prev.running) {
    const decayedRpm = prev.rpm > 12 ? lerp(prev.rpm, 0, clamp(dtSec * 6.5, 0, 1)) : 0;
    return {
      engine: {
        running: false,
        throttlePct: safeThrottle,
        rpm: Math.round(decayedRpm),
        thrustN: 0,
        fuelBurnLph: 0,
        alternatorWatts: 0,
        propSpinRad: prev.propSpinRad,
      },
      fuelConsumedL: 0,
      outOfFuelStall: false,
    };
  }

  const throttleFrac = safeThrottle / 100;
  const absThrottle = Math.abs(throttleFrac);
  // Deadband inside [-4%, +4%] acts as neutral gear
  const inGear = absThrottle >= 0.04;
  const effectiveLoad = inGear ? absThrottle : 0;

  const targetRpm = lerp(spec.idleRpm, spec.maxRpm, Math.pow(effectiveLoad, 0.84));
  const rpmAlpha = clamp(dtSec * 5.2, 0, 1);
  const rpm = Math.round(lerp(prev.rpm > 0 ? prev.rpm : spec.idleRpm * 0.65, targetRpm, rpmAlpha));

  let thrustN = 0;
  if (inGear && !anchored) {
    if (throttleFrac > 0) {
      const pitchSpeedMs = Math.max(2.6, hullSpeedMs * 1.24 * Math.max(0.36, Math.pow(throttleFrac, 0.55)));
      const advanceRatio = clamp(surgeVelMs / pitchSpeedMs, -0.35, 1.0);
      const efficiency = advanceRatio >= 1 ? 0 : clamp(1 - advanceRatio * 0.56, 0, 1.15);
      thrustN = spec.maxThrustN * Math.pow(throttleFrac, 1.22) * efficiency;
    } else {
      const asternPitchMs = 2.8 * Math.max(0.38, Math.pow(absThrottle, 0.6));
      const asternAdvance = clamp(-surgeVelMs / asternPitchMs, -0.35, 1.0);
      const asternEfficiency = asternAdvance >= 1 ? 0 : clamp(1 - asternAdvance * 0.62, 0, 1.1);
      thrustN = -spec.maxThrustN * 0.72 * Math.pow(absThrottle, 1.22) * asternEfficiency;
    }
  }

  const fuelBurnLph = spec.fuelBurnMaxLph * (0.08 + 0.92 * Math.pow(effectiveLoad, 1.48));
  const fuelConsumedL = Math.min(safeFuel, fuelBurnLph * Math.max(0, simHoursDelta));

  const rpmNorm = clamp((rpm - spec.idleRpm * 0.4) / Math.max(1, spec.maxRpm - spec.idleRpm * 0.4), 0.18, 1);
  const alternatorWatts = Math.round(spec.alternatorMaxWatts * (0.22 + 0.78 * rpmNorm));

  const spinDir = !inGear ? 0 : throttleFrac > 0 ? 1 : -1;
  const spinRateRadPerSec = spinDir * (6 + (rpm / Math.max(500, spec.maxRpm)) * 28);
  const propSpinRad = (prev.propSpinRad + spinRateRadPerSec * dtSec) % (Math.PI * 2);

  const ranDryNow = safeFuel - fuelConsumedL <= 0.001;
  if (ranDryNow) {
    return {
      engine: {
        running: false,
        throttlePct: 0,
        rpm: 0,
        thrustN: 0,
        fuelBurnLph: 0,
        alternatorWatts: 0,
        propSpinRad,
      },
      fuelConsumedL,
      outOfFuelStall: true,
    };
  }

  return {
    engine: {
      running: true,
      throttlePct: safeThrottle,
      rpm,
      thrustN,
      fuelBurnLph: Number(fuelBurnLph.toFixed(2)),
      alternatorWatts,
      propSpinRad,
    },
    fuelConsumedL,
    outOfFuelStall: false,
  };
}

export interface EngineMotionCouplingInput {
  spec: BoatSpec;
  cfg: VesselCfgParams;
  profile: RealismSwitchProfile;
  forces: FoilForceOutput;
  hullFoulingMult: number;
  engine: EngineState;
  sailStep: PureSailingStepOutput;
  prevSurgeVelMs: number;
  prevSwayVelMs: number;
  prevYawRateDegS: number;
  prevHeadingDeg: number;
  prevHeelDeg: number;
  rudderAngleDeg: number;
  awaDeg: number;
  autopilotMode: AutopilotMode;
  timeCompression: 1 | 10 | 60;
  dt: number;
  physAccelTimeScale: number;
}

export interface EngineMotionCouplingResult {
  nextSurgeVelMs: number;
  nextSwayVelMs: number;
  nextYawRateDegS: number;
  headingDeg: number;
  leewayDeg: number;
}

/**
 * Couples auxiliary engine thrust, prop-wash steering authority, and astern sternway envelope
 * onto the pure-sailing motion state ONLY when the engine is actively in gear or residual
 * sternway is still decaying back to zero. Pure sailing passes through untouched.
 */
export function applyAuxiliaryEngineToSailingMotion(
  input: EngineMotionCouplingInput,
): EngineMotionCouplingResult {
  const {
    spec,
    cfg,
    profile,
    forces,
    hullFoulingMult,
    engine,
    sailStep,
    prevSurgeVelMs,
    prevSwayVelMs,
    prevYawRateDegS,
    prevHeadingDeg,
    prevHeelDeg,
    rudderAngleDeg,
    awaDeg,
    autopilotMode,
    timeCompression,
    dt,
    physAccelTimeScale,
  } = input;

  const isAheadInGear = engine.running && engine.throttlePct >= ENGINE_TUNING.neutralDeadbandPct;
  const isReverseInGear = engine.running && engine.throttlePct <= -ENGINE_TUNING.neutralDeadbandPct;
  const hasResidualSternway = prevSurgeVelMs < -1e-4;

  // Strict isolation: idle/stopped engine with non-negative headway leaves pure sailing untouched
  if (!isAheadInGear && !isReverseInGear && !hasResidualSternway) {
    return {
      nextSurgeVelMs: sailStep.nextSurgeVelMs,
      nextSwayVelMs: sailStep.nextSwayVelMs,
      nextYawRateDegS: sailStep.nextYawRateDegS,
      headingDeg: sailStep.headingDeg,
      leewayDeg: sailStep.leewayDeg,
    };
  }

  let nextSurgeVelMs: number;
  if (isAheadInGear && !hasResidualSternway) {
    // Motoring / motor-sailing ahead: add positive engine thrust, keep surge >= 0
    const u = Math.max(0, prevSurgeVelMs);
    const forwardFlowFade = clamp(u / SIM_TIME_TUNING.pureSailingForwardFadeMs, 0, 1);
    const rSailSurgeN =
      u > 1e-4
        ? sailStep.delftDragTotalN * sailStep.overpowerDragMult +
          (sailStep.turningDragMagN + forces.waveSlamDragN) * forwardFlowFade
        : 0;
    const fNetSurgeN = forces.fDriveN + engine.thrustN + forces.waveSurfPushN - rSailSurgeN;
    nextSurgeVelMs = clamp(
      u + (fNetSurgeN / sailStep.effMassKg) * dt * physAccelTimeScale,
      0,
      forces.hullSpeedMs * 1.24,
    );
  } else {
    // Active reverse gear or coasting sternway decaying back toward >= 0
    const u = prevSurgeVelMs;
    const absU = Math.abs(u);
    const lengthScale = cfg.boatLengthM / Math.max(1, spec.defaultCfg.boatLengthM);
    const wettedScale = cfg.wingSurDragM2 / Math.max(0.2, spec.defaultCfg.wingSurDragM2);
    const symDelft = evaluateHullResistance(
      spec.id,
      spec.delftHull,
      absU,
      prevHeelDeg,
      spec.keelType,
      lengthScale,
      wettedScale,
      hullFoulingMult,
      false,
    );
    const rudRad = degToRad(rudderAngleDeg);
    const turnDragMagN =
      0.5 * WATER_RHO * cfg.rudderAreaM2 * 2.2 * Math.sin(rudRad) * Math.sin(rudRad) * (u * u + 0.5) +
      Math.abs(prevYawRateDegS) * cfg.massKg * 0.015;
    const flowFade = clamp(absU / SIM_TIME_TUNING.pureSailingForwardFadeMs, 0, 1);
    const sternDragMult = u < 0 ? ENGINE_TUNING.asternTransomDragMult : 1.0;
    const rHydroMagN =
      (symDelft.totalDragN * sailStep.overpowerDragMult * sternDragMult + turnDragMagN * flowFade);
    const signedDragN = absU > 1e-4 ? Math.sign(u) * rHydroMagN : 0;
    // Bow slamming and quartering surf push only act on forward headway (u > 0)
    const forwardSlamN = u > 0.1 ? forces.waveSlamDragN : 0;
    const forwardSurfN = u > 0 ? forces.waveSurfPushN : 0;

    // Only allow negative aerodynamic luff force to push below 0 when actively in Reverse gear
    const sailDriveForRegime =
      !isReverseInGear && u <= 0 ? Math.max(0, forces.fDriveN) : forces.fDriveN;
    const thrustForRegime = isReverseInGear ? engine.thrustN : Math.max(0, engine.thrustN);
    const fNetSurgeN = sailDriveForRegime + thrustForRegime + forwardSurfN - signedDragN - forwardSlamN;

    const rawNext = u + (fNetSurgeN / sailStep.effMassKg) * dt * physAccelTimeScale;
    const maxCap = forces.hullSpeedMs * 1.24;
    if (isReverseInGear) {
      nextSurgeVelMs = clamp(rawNext, -MAX_ENGINE_ASTERN_SPEED_MS, maxCap);
    } else {
      // Coasting out of reverse: cannot go further astern, and pure drag stops cleanly at 0 unless positive thrust pushes ahead
      const hasForwardDrive = sailDriveForRegime + thrustForRegime > 1;
      nextSurgeVelMs = hasForwardDrive
        ? clamp(rawNext, u, maxCap)
        : clamp(rawNext, u, 0);
    }
  }

  // Sway & leeway under engine speed
  const swayMassKg = cfg.massKg * 1.48;
  const uFlowMs = Math.max(0.65, Math.abs(nextSurgeVelMs));
  const keelLatResistanceN =
    0.5 * WATER_RHO * uFlowMs * cfg.keelAreaM2 * 4.6 * prevSwayVelMs +
    0.5 * WATER_RHO * cfg.wingSurDragM2 * 0.65 * prevSwayVelMs * Math.abs(prevSwayVelMs);
  const nextSwayVelMs = clamp(
    prevSwayVelMs + ((forces.fLatSignedN - keelLatResistanceN) / swayMassKg) * dt * physAccelTimeScale,
    -1.6,
    1.6,
  );

  // Prop-wash rudder authority & authentic reversed rudder flow when moving astern
  const rudderFlowDir = nextSurgeVelMs < ENGINE_TUNING.reverseRudderFlowThresholdMs ? -1 : 1;
  const inGear = isAheadInGear || isReverseInGear;
  const propWashFactor = inGear
    ? (Math.abs(engine.throttlePct) / 100) *
      (spec.engine.type === 'outboard'
        ? ENGINE_TUNING.outboardPropWashFactor
        : ENGINE_TUNING.inboardPropWashFactor)
    : 0;
  const rudderFlowFactor = Math.max(clamp(Math.abs(nextSurgeVelMs) / 1.35, 0.16, 1.35), propWashFactor);
  const turnTorque =
    rudderAngleDeg *
    rudderFlowDir *
    rudderFlowFactor *
    sailStep.rudderAreaRatio *
    sailStep.rudderHealth *
    sailStep.lengthAgility *
    sailStep.yawInertia *
    0.96;
  const nextYawRateDegS = clamp(
    prevYawRateDegS +
      ((turnTorque + sailStep.weatherHelmTorque - sailStep.yawDampingTorque) / sailStep.yawInertia) *
        dt *
        physAccelTimeScale,
    -38,
    38,
  );
  const yawStepScale = autopilotMode !== 'manual' ? clamp(Math.sqrt(timeCompression), 1, 4) : 1;
  const headingDeg = normalizeAngle360(prevHeadingDeg + nextYawRateDegS * dt * yawStepScale);

  const leewayRad = Math.atan2(nextSwayVelMs, Math.max(0.35, Math.abs(nextSurgeVelMs)));
  const leewayDeg =
    Math.abs(awaDeg) < 125 && nextSurgeVelMs > 0.13
      ? clamp(radToDeg(leewayRad) * profile.leewayScale, -14, 14)
      : 0;

  return {
    nextSurgeVelMs,
    nextSwayVelMs,
    nextYawRateDegS,
    headingDeg,
    leewayDeg,
  };
}

