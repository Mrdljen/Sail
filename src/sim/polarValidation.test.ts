import test from 'node:test';
import assert from 'node:assert/strict';
import type { BoatId, ReefLevel } from '../types/sailing';
import { BOAT_ORDER, BOAT_SPECS } from './boats';
import { getOptimalSheetPct, solveFoilAndManeuver } from './foilPhysics';
import { computeGzRightingMomentNm, evaluateHullResistance } from './hullPhysics';
import { computeApparentWind, createInitialSimulationState } from './physics';
import { HYDRO_TUNING } from './tuning';

interface PolarPointResult {
  speedKts: number;
  heelDeg: number;
  fDriveN: number;
  hullResistanceN: number;
  heelingMomentNm: number;
  rightingMomentNm: number;
  isOverpowered: boolean;
}

/**
 * Converges steady-state speed and heel for a true-wind (TWS, TWA) condition
 * with zero artificial hull-speed clamp (pure Delft+ITTC-57 + bythelee + GZ balance).
 */
function solveSteadyPolarPoint(
  boatId: BoatId,
  twsKts: number,
  twaDeg: number,
  reef: ReefLevel = 0,
): PolarPointResult {
  const spec = BOAT_SPECS[boatId];
  const base = createInitialSimulationState(boatId);
  let spd = 4.0;
  let heel = 8.0;
  let awaDeg = twaDeg;
  let awsKts = twsKts;
  let out = solveFoilAndManeuver(base, twaDeg, twsKts, 0);

  for (let i = 0; i < 18; i++) {
    const aw = computeApparentWind(twaDeg, spd, 0, twsKts);
    awaDeg = aw.awaDeg;
    awsKts = aw.awsKts;
    const optSheet = getOptimalSheetPct(Math.abs(awaDeg));
    out = solveFoilAndManeuver(
      {
        ...base,
        simRealism: 1.0,
        reefLevel: reef,
        mainsheetPct: optSheet,
        jibsheetPct: optSheet,
        jibDeployed: true,
        staysailDeployed: spec.hasStaysail,
        wear: { ...base.wear, hull: 100, mainsail: 100, rigging: 100 },
        weather: { ...base.weather, waveHeightM: 0.4 },
        heelDeg: heel,
      },
      awaDeg,
      awsKts,
      0,
    );
    spd = 0.5 * spd + 0.5 * out.targetSpeedKts;
    heel = 0.5 * heel + 0.5 * Math.abs(out.targetHeelDeg);
  }

  const eqSheet = getOptimalSheetPct(Math.abs(awaDeg));
  const eqForces = solveFoilAndManeuver(
    {
      ...base,
      simRealism: 1.0,
      reefLevel: reef,
      mainsheetPct: eqSheet,
      jibsheetPct: eqSheet,
      jibDeployed: true,
      staysailDeployed: spec.hasStaysail,
      wear: { ...base.wear, hull: 100, mainsail: 100, rigging: 100 },
      weather: { ...base.weather, waveHeightM: 0.4 },
      heelDeg: out.targetHeelDeg,
    },
    awaDeg,
    awsKts,
    0,
  );

  const absHeel = Math.abs(out.targetHeelDeg);
  const vMs = out.targetSpeedKts / 1.94384;
  const hRes = evaluateHullResistance(
    boatId,
    spec.delftHull,
    vMs,
    absHeel,
    spec.keelType,
    1,
    1,
    1,
    false,
  );
  const ovpMult =
    absHeel > spec.maxSafeHeelDeg
      ? 1 + (absHeel - spec.maxSafeHeelDeg) * HYDRO_TUNING.overpowerHullDragCoeff
      : 1;
  const rmNm = computeGzRightingMomentNm(spec.displacementKg, absHeel, spec.gzCurve, 1.0);

  return {
    speedKts: out.targetSpeedKts,
    heelDeg: absHeel,
    fDriveN: eqForces.fDriveN,
    hullResistanceN: hRes.totalDragN * ovpMult,
    heelingMomentNm: Math.abs(eqForces.heelingTorqueNm),
    rightingMomentNm: rmNm,
    isOverpowered: out.isOverpowered,
  };
}

test('No hull-speed clamp remains in HYDRO_TUNING and Delft+wave-wall limits speed naturally', () => {
  assert.equal('maxTargetHullSpeedMult' in HYDRO_TUNING, false);
  // Under extreme 45 kt broad-reach gusts, speed climbs smoothly with Delft+wave-wall rather than snapping to a constant ceiling
  const contessa32 = solveSteadyPolarPoint('contessa-32', 32, 135, 0);
  const contessa42 = solveSteadyPolarPoint('contessa-32', 42, 135, 0);
  assert.ok(contessa42.speedKts > contessa32.speedKts, 'Higher wind slightly pushes farther up Delft wall without hard clamp');
  assert.ok(contessa42.speedKts < 10.6, `Delft+wave-wall prevents runaway displacement speeds (got ${contessa42.speedKts.toFixed(2)} kt)`);
});

test('Beam reach force balance (15, 25, 32 kt; Reef 0..2) satisfies Drive=Resistance & Heel=Righting balance for Elan 19 & Rustler 36', () => {
  for (const boatId of ['elan-19', 'rustler-36'] as const) {
    const spec = BOAT_SPECS[boatId];
    for (const tws of [15, 25, 32]) {
      let prevHeel = 999;
      for (const reef of [0, 1, 2] as const) {
        const res = solveSteadyPolarPoint(boatId, tws, 90, reef);
        assert.ok(
          Math.abs(res.fDriveN - res.hullResistanceN) < 15,
          `${spec.name} ${tws}kt R${reef}: fDrive (${res.fDriveN.toFixed(1)}N) balances hull resistance (${res.hullResistanceN.toFixed(1)}N)`,
        );
        if (res.heelDeg < spec.gzCurve.maxGzAngleDeg - 0.5) {
          assert.ok(
            Math.abs(res.heelingMomentNm - res.rightingMomentNm) < 25,
            `${spec.name} ${tws}kt R${reef}: HM (${res.heelingMomentNm.toFixed(0)}Nm) balances RM (${res.rightingMomentNm.toFixed(0)}Nm)`,
          );
        }
        assert.ok(
          res.heelDeg < prevHeel,
          `${spec.name} ${tws}kt R${reef}: reefing monotonically reduces heel (${res.heelDeg.toFixed(1)}° < ${prevHeel.toFixed(1)}°)`,
        );
        prevHeel = res.heelDeg;
      }
    }
  }

  // In 32 kt beam reach, unreefed Elan 19 and Rustler 36 overpower past maxSafeHeelDeg; Reef 2 brings both back inside safe bounds
  const elanR0 = solveSteadyPolarPoint('elan-19', 32, 90, 0);
  const elanR2 = solveSteadyPolarPoint('elan-19', 32, 90, 2);
  assert.equal(elanR0.isOverpowered, true);
  assert.equal(elanR2.isOverpowered, false);
  assert.ok(elanR2.speedKts > elanR0.speedKts, 'Reefing Elan 19 out of excessive heel reduces lee-rail drag and restores speed');

  const rustlerR0 = solveSteadyPolarPoint('rustler-36', 32, 90, 0);
  const rustlerR2 = solveSteadyPolarPoint('rustler-36', 32, 90, 2);
  assert.equal(rustlerR0.isOverpowered, true);
  assert.equal(rustlerR2.isOverpowered, false);
});

/**
 * Published / ORC-VPP speed & heel bands across all 5 vessels:
 * Sources:
 *  - Hull speeds: 1.34 * sqrt(LWL_ft) -> Elan 19 (5.45 kt), Folkboat (5.95 kt), Contessa 32 (6.57 kt), Rustler 36 (6.96 kt), HR 42 (7.81 kt)
 *  - Hallberg-Rassy 42F Frers VPP (12–20 kt: ~6.0–7.2 upwind, ~7.0–8.5 reaching)
 *  - Contessa 32 ORC / Fastnet bands (15 kt: ~5.3–6.1 upwind, ~6.4–7.2 reach, 11–18° heel)
 *  - Nordic Folkboat One-Design & Rustler 36 cruising VPP / yacht review envelopes
 */
const PUBLISHED_POLAR_BANDS: Record<
  BoatId,
  Array<{
    tws: number;
    twa: number;
    reef?: ReefLevel;
    speedMin: number;
    speedMax: number;
    heelMin: number;
    heelMax: number;
  }>
> = {
  'elan-19': [
    { tws: 10, twa: 50, speedMin: 3.6, speedMax: 4.7, heelMin: 5, heelMax: 12 },
    { tws: 10, twa: 90, speedMin: 4.8, speedMax: 6.0, heelMin: 7, heelMax: 15 },
    { tws: 10, twa: 135, speedMin: 4.4, speedMax: 5.7, heelMin: 1, heelMax: 6 },
    { tws: 15, twa: 50, speedMin: 4.5, speedMax: 5.5, heelMin: 12, heelMax: 21 },
    { tws: 15, twa: 90, speedMin: 5.5, speedMax: 6.6, heelMin: 15, heelMax: 25 },
    { tws: 15, twa: 135, speedMin: 5.4, speedMax: 6.7, heelMin: 3, heelMax: 10 },
    { tws: 25, twa: 90, reef: 1, speedMin: 5.9, speedMax: 7.2, heelMin: 22, heelMax: 33 },
    { tws: 32, twa: 90, reef: 2, speedMin: 6.2, speedMax: 7.7, heelMin: 19, heelMax: 28 },
    { tws: 32, twa: 135, reef: 1, speedMin: 6.6, speedMax: 8.4, heelMin: 10, heelMax: 21 },
  ],
  'folkboat-25': [
    { tws: 10, twa: 50, speedMin: 3.7, speedMax: 4.7, heelMin: 4, heelMax: 10 },
    { tws: 10, twa: 90, speedMin: 5.0, speedMax: 6.1, heelMin: 5, heelMax: 13 },
    { tws: 15, twa: 50, speedMin: 4.7, speedMax: 5.7, heelMin: 10, heelMax: 18 },
    { tws: 15, twa: 90, speedMin: 5.7, speedMax: 6.8, heelMin: 12, heelMax: 21 },
    { tws: 15, twa: 135, speedMin: 5.4, speedMax: 6.6, heelMin: 2, heelMax: 8 },
    { tws: 25, twa: 90, reef: 1, speedMin: 6.2, speedMax: 7.4, heelMin: 19, heelMax: 29 },
    { tws: 32, twa: 90, reef: 2, speedMin: 6.3, speedMax: 7.5, heelMin: 16, heelMax: 25 },
  ],
  'contessa-32': [
    { tws: 10, twa: 50, speedMin: 4.0, speedMax: 5.0, heelMin: 3, heelMax: 9 },
    { tws: 10, twa: 90, speedMin: 5.4, speedMax: 6.6, heelMin: 5, heelMax: 12 },
    { tws: 15, twa: 50, speedMin: 5.2, speedMax: 6.2, heelMin: 8, heelMax: 16 },
    { tws: 15, twa: 90, speedMin: 6.3, speedMax: 7.3, heelMin: 11, heelMax: 19 },
    { tws: 15, twa: 135, speedMin: 5.9, speedMax: 7.0, heelMin: 2, heelMax: 7 },
    { tws: 25, twa: 90, reef: 1, speedMin: 6.8, speedMax: 7.9, heelMin: 18, heelMax: 28 },
    { tws: 32, twa: 90, reef: 2, speedMin: 6.9, speedMax: 8.1, heelMin: 15, heelMax: 24 },
  ],
  'rustler-36': [
    { tws: 10, twa: 50, speedMin: 3.8, speedMax: 4.9, heelMin: 3, heelMax: 8 },
    { tws: 10, twa: 90, speedMin: 5.4, speedMax: 6.6, heelMin: 4, heelMax: 11 },
    { tws: 15, twa: 50, speedMin: 5.1, speedMax: 6.2, heelMin: 7, heelMax: 15 },
    { tws: 15, twa: 90, speedMin: 6.2, speedMax: 7.3, heelMin: 10, heelMax: 18 },
    { tws: 15, twa: 135, speedMin: 5.8, speedMax: 7.0, heelMin: 2, heelMax: 7 },
    { tws: 25, twa: 90, reef: 0, speedMin: 6.8, speedMax: 7.9, heelMin: 23, heelMax: 33 },
    { tws: 25, twa: 90, reef: 1, speedMin: 6.8, speedMax: 7.9, heelMin: 16, heelMax: 26 },
    { tws: 32, twa: 90, reef: 2, speedMin: 7.0, speedMax: 8.2, heelMin: 14, heelMax: 24 },
  ],
  'hallberg-42': [
    { tws: 10, twa: 50, speedMin: 4.2, speedMax: 5.4, heelMin: 2.5, heelMax: 8 },
    { tws: 10, twa: 90, speedMin: 6.1, speedMax: 7.4, heelMin: 4, heelMax: 10 },
    { tws: 15, twa: 50, speedMin: 5.8, speedMax: 6.9, heelMin: 6.5, heelMax: 14 },
    { tws: 15, twa: 90, speedMin: 7.1, speedMax: 8.2, heelMin: 9, heelMax: 17 },
    { tws: 15, twa: 135, speedMin: 6.7, speedMax: 7.9, heelMin: 1.5, heelMax: 6 },
    { tws: 25, twa: 90, reef: 1, speedMin: 7.8, speedMax: 9.0, heelMin: 15, heelMax: 24 },
    { tws: 32, twa: 90, reef: 2, speedMin: 8.0, speedMax: 9.2, heelMin: 13, heelMax: 22 },
  ],
};

test('All 5 vessels match published speed and heel polar bands across wind speeds and angles', () => {
  for (const id of BOAT_ORDER) {
    const bands = PUBLISHED_POLAR_BANDS[id];
    for (const b of bands) {
      const res = solveSteadyPolarPoint(id, b.tws, b.twa, b.reef ?? 0);
      assert.ok(
        res.speedKts >= b.speedMin && res.speedKts <= b.speedMax,
        `${id} TWS=${b.tws}kt TWA=${b.twa}° R${b.reef ?? 0} speed ${res.speedKts.toFixed(2)}kt not in [${b.speedMin}, ${b.speedMax}]`,
      );
      assert.ok(
        res.heelDeg >= b.heelMin && res.heelDeg <= b.heelMax,
        `${id} TWS=${b.tws}kt TWA=${b.twa}° R${b.reef ?? 0} heel ${res.heelDeg.toFixed(1)}° not in [${b.heelMin}, ${b.heelMax}]`,
      );
    }
  }
});
