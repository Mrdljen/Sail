import { boatVelocityToWorldMs, signedAngleDiffDeg } from './berthGeometry';
import { normalizeDeg360 } from './portCatalog';
import { HARBOUR_TUNING } from './tuning';
import type {
  ActiveHarbourPort,
  BerthSlot,
  BoatSpec,
  LineTensionBand,
  MooringLineId,
  MooringLineState,
} from './mooringTypesProxy';

export interface MooringDynamicsInput {
  spec: BoatSpec;
  port: ActiveHarbourPort;
  berth: BerthSlot;
  lines: MooringLineState[];
  worldX: number;
  worldZ: number;
  headingDeg: number;
  surgeVelMs: number;
  swayVelMs: number;
  yawRateDegS: number;
  trueWindDirDeg: number;
  trueWindSpeedKts: number;
  dt: number;
}

export interface MooringDynamicsOutput {
  nextWorldX: number;
  nextWorldZ: number;
  nextHeadingDeg: number;
  nextSurgeVelMs: number;
  nextSwayVelMs: number;
  nextYawRateDegS: number;
  lines: MooringLineState[];
  fenderImpactMs: number;
  partedLineIds: MooringLineId[];
}

function boatLocalToWorld(
  worldX: number,
  worldZ: number,
  headingDeg: number,
  localX: number,
  localZ: number,
): { x: number; z: number } {
  const hRad = (normalizeDeg360(headingDeg) * Math.PI) / 180;
  const cosH = Math.cos(hRad);
  const sinH = Math.sin(hRad);
  return {
    x: worldX + localX * cosH - localZ * sinH,
    z: worldZ + localX * sinH + localZ * cosH,
  };
}

function classifyTensionBand(ratio: number, parted: boolean): LineTensionBand {
  if (parted) return 'parted';
  if (ratio >= HARBOUR_TUNING.lineRedRatio) return 'red';
  if (ratio >= HARBOUR_TUNING.lineAmberRatio) return 'amber';
  if (ratio > 0.04) return 'working';
  return 'slack';
}

/**
 * Creates 4 pre-rigged mooring lines anchored around the assigned berth slot.
 */
export function createPreRiggedLines(berth: BerthSlot, spec: BoatSpec): MooringLineState[] {
  const L = spec.deckLengthM;
  const B = spec.deckBeamM;
  const tanX = -berth.waterDirZ;
  const tanZ = berth.waterDirX;

  if (berth.kind === 'mooring-buoy') {
    const bowAnchorX = berth.quayWorldX;
    const bowAnchorZ = berth.quayWorldZ;
    const restBow = Math.max(2.2, Math.hypot(berth.targetCenterX - bowAnchorX, berth.targetCenterZ - bowAnchorZ) - L * 0.44);
    return [
      {
        id: 'bow-lazy',
        label: 'Bow Bridle (Port)',
        secured: false,
        parted: false,
        quayAnchorX: bowAnchorX - tanX * 0.4,
        quayAnchorZ: bowAnchorZ - tanZ * 0.4,
        cleatLocalX: -B * 0.22,
        cleatLocalZ: -L * 0.45,
        restLengthM: restBow,
        currentLengthM: restBow,
        tensionN: 0,
        tensionRatio: 0,
        band: 'slack',
      },
      {
        id: 'port-stern',
        label: 'Stern Check Line',
        secured: false,
        parted: false,
        quayAnchorX: bowAnchorX + berth.waterDirX * (L + 7.5),
        quayAnchorZ: bowAnchorZ + berth.waterDirZ * (L + 7.5),
        cleatLocalX: -B * 0.34,
        cleatLocalZ: L * 0.44,
        restLengthM: 7.5,
        currentLengthM: 7.5,
        tensionN: 0,
        tensionRatio: 0,
        band: 'slack',
      },
      {
        id: 'stbd-stern',
        label: 'Bow Bridle (Stbd)',
        secured: false,
        parted: false,
        quayAnchorX: bowAnchorX + tanX * 0.4,
        quayAnchorZ: bowAnchorZ + tanZ * 0.4,
        cleatLocalX: B * 0.22,
        cleatLocalZ: -L * 0.45,
        restLengthM: restBow,
        currentLengthM: restBow,
        tensionN: 0,
        tensionRatio: 0,
        band: 'slack',
      },
      {
        id: 'spring',
        label: 'Snubber Spring',
        secured: false,
        parted: false,
        quayAnchorX: bowAnchorX,
        quayAnchorZ: bowAnchorZ,
        cleatLocalX: 0,
        cleatLocalZ: -L * 0.2,
        restLengthM: restBow + L * 0.28,
        currentLengthM: restBow + L * 0.28,
        tensionN: 0,
        tensionRatio: 0,
        band: 'slack',
      },
    ];
  }

  if (berth.kind === 'fuel-quay') {
    const halfLength = L * 0.44;
    const bollardFwdX = berth.quayWorldX + tanX * (halfLength + 1.5);
    const bollardFwdZ = berth.quayWorldZ + tanZ * (halfLength + 1.5);
    const bollardAftX = berth.quayWorldX - tanX * (halfLength + 1.5);
    const bollardAftZ = berth.quayWorldZ - tanZ * (halfLength + 1.5);
    return [
      {
        id: 'bow-lazy',
        label: 'Bow Line',
        secured: false,
        parted: false,
        quayAnchorX: bollardFwdX,
        quayAnchorZ: bollardFwdZ,
        cleatLocalX: -B * 0.42,
        cleatLocalZ: -halfLength,
        restLengthM: 3.4,
        currentLengthM: 3.4,
        tensionN: 0,
        tensionRatio: 0,
        band: 'slack',
      },
      {
        id: 'port-stern',
        label: 'Stern Line',
        secured: false,
        parted: false,
        quayAnchorX: bollardAftX,
        quayAnchorZ: bollardAftZ,
        cleatLocalX: -B * 0.42,
        cleatLocalZ: halfLength,
        restLengthM: 3.4,
        currentLengthM: 3.4,
        tensionN: 0,
        tensionRatio: 0,
        band: 'slack',
      },
      {
        id: 'stbd-stern',
        label: 'Breast Line',
        secured: false,
        parted: false,
        quayAnchorX: berth.quayWorldX,
        quayAnchorZ: berth.quayWorldZ,
        cleatLocalX: -B * 0.44,
        cleatLocalZ: 0,
        restLengthM: 3.0,
        currentLengthM: 3.0,
        tensionN: 0,
        tensionRatio: 0,
        band: 'slack',
      },
      {
        id: 'spring',
        label: 'Aft Spring',
        secured: false,
        parted: false,
        quayAnchorX: berth.quayWorldX + tanX * 2.0,
        quayAnchorZ: berth.quayWorldZ + tanZ * 2.0,
        cleatLocalX: -B * 0.42,
        cleatLocalZ: halfLength * 0.85,
        restLengthM: 5.5,
        currentLengthM: 5.5,
        tensionN: 0,
        tensionRatio: 0,
        band: 'slack',
      },
    ];
  }

  // Standard Mediterranean stern-to berth (Port/Stbd stern lines + bow lazy line + shore spring)
  const cleatSternZ = L * 0.44;
  const sternBollardSpread = Math.max(B * 0.52, 1.85);
  const sternGap = HARBOUR_TUNING.sternToQuayGapM;
  const portQuayX = berth.quayWorldX - tanX * sternBollardSpread;
  const portQuayZ = berth.quayWorldZ - tanZ * sternBollardSpread;
  const stbdQuayX = berth.quayWorldX + tanX * sternBollardSpread;
  const stbdQuayZ = berth.quayWorldZ + tanZ * sternBollardSpread;

  const sternCleatWorldDist = Math.hypot(sternGap + 0.6, sternBollardSpread - B * 0.36);
  const restStern = Math.max(2.0, sternCleatWorldDist + 0.02);

  // Lazy line runs forward from bow into seabed anchor ~11m ahead of boat
  const lazyAnchorX = berth.targetCenterX + berth.waterDirX * (L * 0.5 + 11.0);
  const lazyAnchorZ = berth.targetCenterZ + berth.waterDirZ * (L * 0.5 + 11.0);
  const bowCleatX = berth.targetCenterX + berth.waterDirX * (L * 0.45);
  const bowCleatZ = berth.targetCenterZ + berth.waterDirZ * (L * 0.45);
  const restLazy = Math.hypot(lazyAnchorX - bowCleatX, lazyAnchorZ - bowCleatZ) + 0.02;

  const springAnchorX = berth.quayWorldX + tanX * (sternBollardSpread + 1.4);
  const springAnchorZ = berth.quayWorldZ + tanZ * (sternBollardSpread + 1.4);
  const midCleatX = berth.targetCenterX + tanX * (B * 0.42) + berth.waterDirX * (L * 0.05);
  const midCleatZ = berth.targetCenterZ + tanZ * (B * 0.42) + berth.waterDirZ * (L * 0.05);
  const restSpring = Math.hypot(springAnchorX - midCleatX, springAnchorZ - midCleatZ) + 0.04;

  return [
    {
      id: 'port-stern',
      label: 'Port Stern',
      secured: false,
      parted: false,
      quayAnchorX: portQuayX,
      quayAnchorZ: portQuayZ,
      cleatLocalX: -B * 0.36,
      cleatLocalZ: cleatSternZ,
      restLengthM: restStern,
      currentLengthM: restStern,
      tensionN: 0,
      tensionRatio: 0,
      band: 'slack',
    },
    {
      id: 'stbd-stern',
      label: 'Stbd Stern',
      secured: false,
      parted: false,
      quayAnchorX: stbdQuayX,
      quayAnchorZ: stbdQuayZ,
      cleatLocalX: B * 0.36,
      cleatLocalZ: cleatSternZ,
      restLengthM: restStern,
      currentLengthM: restStern,
      tensionN: 0,
      tensionRatio: 0,
      band: 'slack',
    },
    {
      id: 'bow-lazy',
      label: 'Bow Lazy Line',
      secured: false,
      parted: false,
      quayAnchorX: lazyAnchorX,
      quayAnchorZ: lazyAnchorZ,
      cleatLocalX: 0,
      cleatLocalZ: -L * 0.45,
      restLengthM: restLazy,
      currentLengthM: restLazy,
      tensionN: 0,
      tensionRatio: 0,
      band: 'slack',
    },
    {
      id: 'spring',
      label: 'Quay Spring',
      secured: false,
      parted: false,
      quayAnchorX: springAnchorX,
      quayAnchorZ: springAnchorZ,
      cleatLocalX: B * 0.42,
      cleatLocalZ: -L * 0.05,
      restLengthM: restSpring,
      currentLengthM: restSpring,
      tensionN: 0,
      tensionRatio: 0,
      band: 'slack',
    },
  ];
}

/**
 * Rigid-body 2D harbour solver:
 *  - Sums secured mooring line Hooke spring + axial damping forces & yaw torques
 *  - Evaluates low-speed hull windage drift (lateral beam & oblique crosswind)
 *  - Resolves concrete quay wall fender spring-damper contact so boats cannot clip through quays
 */
export function stepMooringLinesAndWindage(
  input: MooringDynamicsInput,
): MooringDynamicsOutput {
  const { spec, port, berth, lines, worldX, worldZ, headingDeg, surgeVelMs, swayVelMs, yawRateDegS, dt } =
    input;
  const effDt = Math.max(1e-4, Math.min(dt, 0.1));
  const massKg = Math.max(700, spec.displacementKg * 1.08);
  const yawInertiaKgM2 = massKg * Math.pow(spec.deckLengthM * 0.28, 2);

  const velWorld = boatVelocityToWorldMs(headingDeg, surgeVelMs, swayVelMs);
  let vx = velWorld.vx;
  let vz = velWorld.vz;
  let omegaRadS = (yawRateDegS * Math.PI) / 180;

  let forceWorldX = 0;
  let forceWorldZ = 0;
  let torqueY = 0;
  const partedLineIds: MooringLineId[] = [];

  const hRad = (normalizeDeg360(headingDeg) * Math.PI) / 180;
  const cosH = Math.cos(hRad);
  const sinH = Math.sin(hRad);

  const nextLines: MooringLineState[] = lines.map((line) => {
    const cleatWorld = boatLocalToWorld(
      worldX,
      worldZ,
      headingDeg,
      line.cleatLocalX,
      line.cleatLocalZ,
    );
    const rx = cleatWorld.x - worldX;
    const rz = cleatWorld.z - worldZ;
    const dx = line.quayAnchorX - cleatWorld.x;
    const dz = line.quayAnchorZ - cleatWorld.z;
    const dist = Math.hypot(dx, dz);

    if (!line.secured || line.parted || dist < 1e-4) {
      return {
        ...line,
        currentLengthM: dist,
        tensionN: 0,
        tensionRatio: 0,
        band: classifyTensionBand(0, line.parted),
      };
    }

    const ux = dx / dist;
    const uz = dz / dist;
    const stretch = dist - line.restLengthM;
    if (stretch <= 0) {
      return {
        ...line,
        currentLengthM: dist,
        tensionN: 0,
        tensionRatio: 0,
        band: 'slack',
      };
    }

    // Cleat linear velocity in 2D XZ plane (omega around -Y for clockwise heading increase)
    // Since heading increases clockwise: (fwdX, fwdZ) rotates right, meaning omegaRadS > 0 rotates (+rx, +rz) by +rz, -rx:
    // Let's differentiate cleatWorld(h): d/dh (lx cos - lz sin, lx sin + lz cos) = (-lx sin - lz cos, lx cos - lz sin) = (-rz, rx).
    const vCleatX = vx + omegaRadS * (-rz);
    const vCleatZ = vz + omegaRadS * rx;
    // Rate at which cleat moves away from anchor increases line stretch
    const relAlongLine = -(vCleatX * ux + vCleatZ * uz);

    const rawTension =
      stretch * HARBOUR_TUNING.lineStiffnessNPerM +
      Math.max(0, relAlongLine) * HARBOUR_TUNING.lineDampingNsPerM;
    const tensionN = Math.max(0, rawTension);
    const tensionRatio = tensionN / HARBOUR_TUNING.lineBreakLoadN;

    if (tensionN > HARBOUR_TUNING.lineBreakLoadN) {
      partedLineIds.push(line.id);
      return {
        ...line,
        secured: false,
        parted: true,
        currentLengthM: dist,
        tensionN: 0,
        tensionRatio: 1,
        band: 'parted',
      };
    }

    const fx = ux * tensionN;
    const fz = uz * tensionN;
    forceWorldX += fx;
    forceWorldZ += fz;
    // Torque dW/dh = (-rz) * fx + rx * fz
    torqueY += (-rz) * fx + rx * fz;

    return {
      ...line,
      currentLengthM: dist,
      tensionN,
      tensionRatio: Math.min(1, tensionRatio),
      band: classifyTensionBand(tensionRatio, false),
    };
  });

  // Bare-pole harbour hull windage when in harbour zone (especially when moored or slow maneuvering)
  const windSpeedMs = input.trueWindSpeedKts * 0.514444;
  if (windSpeedMs > 0.3) {
    // Wind blows FROM trueWindDirDeg, so wind pushes TOWARD trueWindDirDeg + 180
    const pushDirRad = ((input.trueWindDirDeg + 180) * Math.PI) / 180;
    const wx = Math.sin(pushDirRad);
    const wz = -Math.cos(pushDirRad);
    const relYawDiff = (signedAngleDiffDeg(input.trueWindDirDeg, headingDeg) * Math.PI) / 180;
    const beamAreaScale = (spec.deckLengthM / 8.0) * (0.45 + 0.95 * Math.abs(Math.sin(relYawDiff)));
    const windMagN = HARBOUR_TUNING.barePoleWindageCoeff * beamAreaScale * windSpeedMs * windSpeedMs;
    forceWorldX += wx * windMagN;
    forceWorldZ += wz * windMagN;
  }

  // Quay wall fender contact against concrete quay plane (only near quay span)
  let fenderImpactMs = 0;
  if (berth.kind !== 'mooring-buoy') {
    const tanX = -port.quayWaterDirZ;
    const tanZ = port.quayWaterDirX;
    const relX = worldX - port.quayWallPointX;
    const relZ = worldZ - port.quayWallPointZ;
    const alongQuay = relX * tanX + relZ * tanZ;

    if (Math.abs(alongQuay) <= port.quaySpanHalfM) {
      const distFromQuayCenter = relX * port.quayWaterDirX + relZ * port.quayWaterDirZ;
      const fwdDotWater = Math.sin(hRad) * port.quayWaterDirX + -Math.cos(hRad) * port.quayWaterDirZ;
      const halfHullProjection =
        Math.abs(fwdDotWater) * (spec.deckLengthM * 0.5) +
        Math.sqrt(Math.max(0, 1 - fwdDotWater * fwdDotWater)) * (spec.deckBeamM * 0.5);
      const minClearance = halfHullProjection + 0.35; // rubber fender standoff

      if (distFromQuayCenter < minClearance && distFromQuayCenter > -spec.deckLengthM) {
        const penetration = minClearance - distFromQuayCenter;
        const vTowardQuay = -(vx * port.quayWaterDirX + vz * port.quayWaterDirZ);
        if (vTowardQuay > HARBOUR_TUNING.fenderHardImpactMs) {
          fenderImpactMs = Math.max(fenderImpactMs, vTowardQuay);
        }
        const normalForceN =
          penetration * HARBOUR_TUNING.fenderStiffnessNPerM +
          Math.max(0, vTowardQuay) * HARBOUR_TUNING.fenderDampingNsPerM;
        forceWorldX += port.quayWaterDirX * normalForceN;
        forceWorldZ += port.quayWaterDirZ * normalForceN;
      }
    }
  }

  // Hydrodynamic keel/hull linear damping in calm harbour basin when secured lines are active
  const hasSecuredLine = nextLines.some((l) => l.secured && !l.parted);
  if (hasSecuredLine) {
    forceWorldX += -vx * massKg * 1.45;
    forceWorldZ += -vz * massKg * 1.45;
    torqueY += -omegaRadS * yawInertiaKgM2 * 2.8;
  } else {
    // Gentle linear quay-basin sway damping when maneuvering under engine
    forceWorldX += -vx * massKg * 0.12;
    forceWorldZ += -vz * massKg * 0.12;
  }

  vx += (forceWorldX / massKg) * effDt;
  vz += (forceWorldZ / massKg) * effDt;
  omegaRadS += (torqueY / yawInertiaKgM2) * effDt;

  // Guard numerical explosion at high compression/low FPS
  const maxStepVelMs = 6.0;
  const speed = Math.hypot(vx, vz);
  if (speed > maxStepVelMs) {
    vx = (vx / speed) * maxStepVelMs;
    vz = (vz / speed) * maxStepVelMs;
  }
  omegaRadS = Math.max(-0.9, Math.min(0.9, omegaRadS));

  const nextWorldX = worldX + vx * effDt;
  const nextWorldZ = worldZ + vz * effDt;
  const nextHeadingDeg = normalizeDeg360(headingDeg + (omegaRadS * 180 * effDt) / Math.PI);

  // Convert back to vessel-local surge / sway
  const nextHRad = (nextHeadingDeg * Math.PI) / 180;
  const nFwdX = Math.sin(nextHRad);
  const nFwdZ = -Math.cos(nextHRad);
  const nStbdX = Math.cos(nextHRad);
  const nStbdZ = Math.sin(nextHRad);

  void cosH;
  void sinH;

  return {
    nextWorldX,
    nextWorldZ,
    nextHeadingDeg,
    nextSurgeVelMs: vx * nFwdX + vz * nFwdZ,
    nextSwayVelMs: vx * nStbdX + vz * nStbdZ,
    nextYawRateDegS: (omegaRadS * 180) / Math.PI,
    lines: nextLines,
    fenderImpactMs,
    partedLineIds,
  };
}
