import * as THREE from 'three';
import type { WeatherState } from '../types/sailing';

export type OceanQualityPreference = 'auto' | 'standard' | 'ultra';
export type ActiveOceanTier = 'standard' | 'ultra';

export interface OceanFrameStats {
  avgFrameMs: number;
  fps: number;
  activeTier: ActiveOceanTier;
  preference: OceanQualityPreference;
  benchmarkComplete: boolean;
  benchmarkSampleCount: number;
  webgl2UltraSupported: boolean;
}

export interface SpectralWave {
  dirX: number;
  dirZ: number;
  k: number;
  omega: number; // angular frequency (rad/s): sqrt(g * k)
  amp: number;
  steep: number;
  phase: number;
  isWindSea: boolean;
}

export interface WindSeaFieldState {
  windSeaCos: number;
  windSeaSin: number;
  windSeaTravelU: number;
  windSeaTravelV: number;
  windSeaGain: number;
  swellCos: number;
  swellSin: number;
}

export interface UltraOceanWeatherParams {
  windSpeed: number; // m/s
  windDirection: number; // deg in XZ plane
  waveScale: number;
  swellScale: number;
  swellWindSpeed: number; // m/s
  swellDirection: number; // deg in XZ plane
  choppiness: number;
  shoalMix: number;
  squallMix: number;
  windSeaGain: number;
}

export const N_SPECTRAL_WAVES = 24;
export const N_SWELL_WAVES = 8;
export const SPECTRAL_WIND_ANGLE = 0.28;
export const SPECTRAL_WIND_SPEED = 10.5;
export const SPECTRAL_TARGET_SIGMA = 0.72;
export const SPECTRAL_REF_HEIGHT = SPECTRAL_TARGET_SIGMA * 2.0;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic 24-component Phillips wind-wave Gerstner spectrum split into:
 * - Waves 0..7: Slow regional offshore Swell (world-frame)
 * - Waves 8..23: Boat-centered Beaufort Wind-Sea aligned smoothly to local true wind direction
 *
 * Ported from drift/js/waves.js (MIT License, Copyright 2026 Christian Pasín Rey)
 * with deep-water gravity-wave dispersion omega = sqrt(g * k).
 */
export function buildSpectralWaves(): {
  waves: SpectralWave[];
  uniformA: THREE.Vector4[];
  uniformB: THREE.Vector4[];
} {
  const rng = mulberry32(20260609);
  const g = 9.81;
  const Lw = (SPECTRAL_WIND_SPEED * SPECTRAL_WIND_SPEED) / g;
  const Lmin = 5.5;
  const Lmax = 115.0;
  let sigma2 = 0;

  const waves: SpectralWave[] = [];
  const uniformA: THREE.Vector4[] = [];
  const uniformB: THREE.Vector4[] = [];

  for (let i = 0; i < N_SPECTRAL_WAVES; i++) {
    const isWindSea = i >= N_SWELL_WAVES;
    // Waves 0..7 cover longest wavelengths (42..115m) for slow swell;
    // Waves 8..23 cover wind-sea chop (5.5..38m).
    const f = isWindSea
      ? ((N_SPECTRAL_WAVES - 1 - i) + rng()) / (N_SPECTRAL_WAVES - N_SWELL_WAVES) * 0.62
      : 0.64 + ((i + rng()) / N_SWELL_WAVES) * 0.36;
    const L = Lmin * Math.pow(Lmax / Lmin, f);
    const k = (Math.PI * 2) / L;

    const spread = isWindSea ? 0.42 + 0.95 * (1 - f) : 0.24 + 0.35 * (1 - f);
    // Swell carries fixed world-frame direction; wind-sea is authored around local +X (0 rad)
    // and rotated cleanly around boat-centered coordinates by uWindSeaRot.
    const baseAngle = isWindSea ? 0 : SPECTRAL_WIND_ANGLE;
    const ang = baseAngle + (rng() * 2 - 1) * spread;
    const dirX = Math.cos(ang);
    const dirZ = Math.sin(ang);
    const kL = k * Lw;
    const phillips =
      (Math.exp(-1.0 / (kL * kL)) / (k * k)) *
      Math.pow(Math.max(Math.cos(ang - baseAngle), 0.0), 2.0);
    const amp = Math.sqrt(Math.max(phillips, 0)) * (0.5 + 0.5 * rng());
    const omega = Math.sqrt(g * k) * (0.94 + 0.12 * rng());
    const phase = rng() * Math.PI * 2;
    const steep = THREE.MathUtils.clamp(0.28 + 0.54 * f, 0.22, 0.84);
    waves.push({ dirX, dirZ, k, omega, amp, steep, phase, isWindSea });
    sigma2 += amp * amp;
  }

  const norm = SPECTRAL_TARGET_SIGMA / Math.sqrt(Math.max(1e-6, sigma2));
  let steepSum = 0;
  for (const w of waves) {
    w.amp *= norm;
    steepSum += w.k * w.amp * w.steep;
  }
  const steepScale = steepSum > 0.78 ? 0.78 / steepSum : 1.0;
  for (const w of waves) {
    w.steep *= steepScale;
    uniformA.push(new THREE.Vector4(w.dirX, w.dirZ, w.k, w.omega));
    uniformB.push(new THREE.Vector4(w.amp, w.steep, w.phase, w.isWindSea ? 1.0 : 0.0));
  }

  return { waves, uniformA, uniformB };
}

export const SPECTRAL_FIELD = buildSpectralWaves();

export function createInitialWindSeaState(
  trueWindDirDeg = 45,
  trueWindSpeedKts = 12,
): WindSeaFieldState {
  const windTowardRad = THREE.MathUtils.degToRad((trueWindDirDeg + 90) % 360);
  const windSeaGain = computeBeaufortWindSeaGain(trueWindSpeedKts);
  return {
    windSeaCos: Math.cos(windTowardRad),
    windSeaSin: Math.sin(windTowardRad),
    windSeaTravelU: 0,
    windSeaTravelV: 0,
    windSeaGain,
    swellCos: 1,
    swellSin: 0,
  };
}

/**
 * Computes Beaufort steepness & wind-sea amplitude scale from local true wind speed.
 * Calm airs keep wind-chop low (~0.35x); fresh Maestral/Jugo builds crisp crests (~1.05x);
 * gale Bora / squalls reach ~1.75x.
 */
export function computeBeaufortWindSeaGain(trueWindSpeedKts: number): number {
  return THREE.MathUtils.clamp(0.38 + trueWindSpeedKts / 21.0, 0.35, 1.78);
}

/**
 * Advances boat-centered wind-sea alignment smoothly without rotating far-away world coordinates.
 * Wind-sea direction lags wind changes smoothly (<= 0.015 rad/s) so crests never visibly swing.
 */
export function advanceWindSeaState(
  prev: WindSeaFieldState,
  trueWindDirDeg: number,
  trueWindSpeedKts: number,
  deltaOffsetX: number,
  deltaOffsetZ: number,
  dtSec: number,
): WindSeaFieldState {
  const curAngle = Math.atan2(prev.windSeaSin, prev.windSeaCos);
  const targetAngle = THREE.MathUtils.degToRad((trueWindDirDeg + 90) % 360);
  let diff = ((targetAngle - curAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  const maxTurn = Math.max(0, dtSec) * 0.015;
  if (Math.abs(diff) > maxTurn) {
    diff = Math.sign(diff) * maxTurn;
  }
  const nextAngle = curAngle + diff;
  const cosA = Math.cos(nextAngle);
  const sinA = Math.sin(nextAngle);

  const du = deltaOffsetX * cosA + deltaOffsetZ * sinA;
  const dv = -deltaOffsetX * sinA + deltaOffsetZ * cosA;
  const targetGain = computeBeaufortWindSeaGain(trueWindSpeedKts);
  const gainBlend = 1 - Math.exp(-Math.max(0, dtSec) * 0.25);

  return {
    windSeaCos: cosA,
    windSeaSin: sinA,
    windSeaTravelU: prev.windSeaTravelU + du,
    windSeaTravelV: prev.windSeaTravelV + dv,
    windSeaGain: prev.windSeaGain + (targetGain - prev.windSeaGain) * gainBlend,
    swellCos: prev.swellCos,
    swellSin: prev.swellSin,
  };
}

export function sampleSpectralHeight(
  localX: number,
  localZ: number,
  offsetX: number,
  offsetZ: number,
  elapsedSec: number,
  waveScale: number,
  windSea?: WindSeaFieldState,
): number {
  let y = 0;
  const waves = SPECTRAL_FIELD.waves;
  const wCos = windSea?.windSeaCos ?? Math.cos(SPECTRAL_WIND_ANGLE);
  const wSin = windSea?.windSeaSin ?? Math.sin(SPECTRAL_WIND_ANGLE);
  const sCos = windSea?.swellCos ?? 1;
  const sSin = windSea?.swellSin ?? 0;
  const wGain = windSea?.windSeaGain ?? 1.0;

  const worldX = localX + offsetX;
  const worldZ = localZ + offsetZ;
  const uLocal = windSea
    ? localX * wCos + localZ * wSin + windSea.windSeaTravelU
    : worldX * wCos + worldZ * wSin;
  const vLocal = windSea
    ? -localX * wSin + localZ * wCos + windSea.windSeaTravelV
    : -worldX * wSin + worldZ * wCos;

  for (let i = 0; i < N_SPECTRAL_WAVES; i++) {
    const w = waves[i];
    if (w.isWindSea) {
      const ph = w.k * (w.dirX * uLocal + w.dirZ * vLocal) - w.omega * elapsedSec + w.phase;
      y += w.amp * waveScale * wGain * Math.sin(ph);
    } else {
      const dx = w.dirX * sCos - w.dirZ * sSin;
      const dz = w.dirX * sSin + w.dirZ * sCos;
      const ph = w.k * (dx * worldX + dz * worldZ) - w.omega * elapsedSec + w.phase;
      y += w.amp * waveScale * Math.sin(ph);
    }
  }
  return y;
}

export function sampleGerstnerMotion(
  elapsedSec: number,
  offsetX: number,
  offsetZ: number,
  waveHeightM: number,
  headingDeg: number,
  hullHalfLen = 3.2,
  windSea?: WindSeaFieldState,
): { heaveM: number; pitchRad: number; rollRad: number } {
  const waveScale = THREE.MathUtils.clamp(waveHeightM, 0.25, 3.6) * 0.48;
  const hRad = THREE.MathUtils.degToRad(headingDeg);
  const fwdX = Math.sin(hRad);
  const fwdZ = -Math.cos(hRad);
  const rightX = Math.cos(hRad);
  const rightZ = Math.sin(hRad);

  const halfL = Math.max(2.6, hullHalfLen);
  const halfB = Math.max(1.25, halfL * 0.42);

  // Sample hull footprint points in local coordinates around boat (0,0) + world offset
  const hMid = sampleSpectralHeight(0, 0, offsetX, offsetZ, elapsedSec, waveScale, windSea);
  const hBow = sampleSpectralHeight(
    fwdX * halfL,
    fwdZ * halfL,
    offsetX,
    offsetZ,
    elapsedSec,
    waveScale,
    windSea,
  );
  const hStern = sampleSpectralHeight(
    -fwdX * halfL,
    -fwdZ * halfL,
    offsetX,
    offsetZ,
    elapsedSec,
    waveScale,
    windSea,
  );
  const hStbd = sampleSpectralHeight(
    rightX * halfB,
    rightZ * halfB,
    offsetX,
    offsetZ,
    elapsedSec,
    waveScale,
    windSea,
  );
  const hPort = sampleSpectralHeight(
    -rightX * halfB,
    -rightZ * halfB,
    offsetX,
    offsetZ,
    elapsedSec,
    waveScale,
    windSea,
  );

  const heaveM = hMid * 0.4 + (hBow + hStern + hStbd + hPort) * 0.15;
  const pitchSlope = (hBow - hStern) / (2 * halfL);
  const rollSlope = (hStbd - hPort) / (2 * halfB);

  return {
    heaveM: THREE.MathUtils.clamp(heaveM, -1.35, 1.35),
    pitchRad: THREE.MathUtils.clamp(Math.atan(pitchSlope) * 0.58, -0.15, 0.15),
    rollRad: THREE.MathUtils.clamp(-Math.atan(rollSlope) * 0.46, -0.13, 0.13),
  };
}

/**
 * Maps SimulationState weather & water depth into Ultra Water OceanSim / OceanSurface parameters.
 * Compass wind FROM angle (0 = North/-Z, 90 = East/+X) is converted into XZ wave propagation direction.
 */
export function deriveUltraOceanWeatherParams(
  weather: Pick<WeatherState, 'trueWindSpeedKts' | 'trueWindDirDeg' | 'waveHeightM' | 'cloudCover'>,
  depthM: number,
  windSea?: WindSeaFieldState,
): UltraOceanWeatherParams {
  const windSpeed = THREE.MathUtils.clamp(weather.trueWindSpeedKts * 0.514444, 1.5, 24.0);
  // Wind blowing FROM trueWindDirDeg travels TOWARD (trueWindDirDeg + 180).
  const targetDir = (weather.trueWindDirDeg + 90) % 360;
  const smoothedDir = windSea
    ? ((THREE.MathUtils.radToDeg(Math.atan2(windSea.windSeaSin, windSea.windSeaCos)) % 360) + 360) % 360
    : targetDir;
  const windDirection = smoothedDir;
  const swellDirection = (THREE.MathUtils.radToDeg(SPECTRAL_WIND_ANGLE) + 360) % 360;

  const waveHeight = THREE.MathUtils.clamp(weather.waveHeightM, 0.25, 4.5);
  const waveScale = THREE.MathUtils.clamp(0.45 + waveHeight * 0.36, 0.38, 1.95);
  const swellScale = THREE.MathUtils.clamp(0.38 + waveHeight * 0.24, 0.35, 1.25);
  const swellWindSpeed = THREE.MathUtils.clamp(4.5 + waveHeight * 1.9, 4.0, 14.5);
  const choppiness = THREE.MathUtils.clamp(0.58 + (waveHeight - 0.5) * 0.14, 0.52, 1.05);
  const shoalMix = THREE.MathUtils.clamp(1 - (depthM - 4) / 36, 0, 1);
  const squallMix = THREE.MathUtils.clamp(weather.cloudCover, 0, 1);
  const windSeaGain = windSea?.windSeaGain ?? computeBeaufortWindSeaGain(weather.trueWindSpeedKts);

  return {
    windSpeed,
    windDirection,
    waveScale,
    swellScale,
    swellWindSpeed,
    swellDirection,
    choppiness,
    shoalMix,
    squallMix,
    windSeaGain,
  };
}

/**
 * Evaluates frame times from the startup benchmark to pick the best ocean tier.
 * Drops up to 2 outlier spikes (e.g. JIT/compile hiccups) when >= 6 samples exist.
 */
export function evaluateOceanTierFromFrameTimes(
  frameTimesMs: number[],
  webgl2UltraSupported: boolean,
  thresholdMs = 24.0,
): { activeTier: ActiveOceanTier; avgFrameMs: number } {
  if (!webgl2UltraSupported || frameTimesMs.length === 0) {
    return { activeTier: 'standard', avgFrameMs: 0 };
  }
  const sorted = [...frameTimesMs].sort((a, b) => a - b);
  const trimmed = sorted.length >= 6 ? sorted.slice(0, sorted.length - 2) : sorted;
  const avgFrameMs =
    trimmed.reduce((acc, v) => acc + v, 0) / Math.max(1, trimmed.length);
  return {
    activeTier: avgFrameMs <= thresholdMs ? 'ultra' : 'standard',
    avgFrameMs,
  };
}

export function resolveOceanTier(
  preference: OceanQualityPreference,
  autoSelectedTier: ActiveOceanTier,
  webgl2UltraSupported: boolean,
): ActiveOceanTier {
  if (!webgl2UltraSupported) return 'standard';
  if (preference === 'ultra') return 'ultra';
  if (preference === 'standard') return 'standard';
  return autoSelectedTier;
}
