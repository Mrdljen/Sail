import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  advanceWindSeaState,
  createInitialWindSeaState,
  deriveUltraOceanWeatherParams,
  evaluateOceanTierFromFrameTimes,
  N_SPECTRAL_WAVES,
  resolveOceanTier,
  sampleGerstnerMotion,
  sampleSpectralHeight,
  SPECTRAL_FIELD,
  SPECTRAL_REF_HEIGHT,
  SPECTRAL_WIND_ANGLE,
  type ActiveOceanTier,
  type OceanFrameStats,
  type OceanQualityPreference,
  type WindSeaFieldState,
} from '../sim/oceanConfig';
import { buildSailboatModel, syncBoatVisuals, type BuiltBoat, type InteractiveAction } from './boatBuilder';
import { createProceduralTextures, type ProceduralTextureSet } from './proceduralTextures';
import { createIalaBuoy } from './coastalAssets';
import { buildDalmatiaHarborsAndWalls } from './dalmatiaLandmarks';
import { createSibenikHarborDetails } from './sibenikHarborDetails';
import { createAdriaticTrafficSystem, type AdriaticTrafficSystem } from './boatTraffic';
import { HarbourVisualsController } from '../harbour/harbourVisuals';
import { isWebGL2UltraWaterSupported, UltraWaterOcean } from './ultraWater';
import { HANDCRAFTED_HUBS } from '../sim/worldHubs';
import { archetypeForHub, createIslandGroup, portRegionForHub } from '../world/IslandWorld';
import { CROATIA_NM_TO_WORLD_M, islandApproachOffsetM, PASSAGE_NM_TO_WORLD_M } from '../world/navigationTerrain';
import { createCroatiaRouteFrame, croatiaPointToScene, isCroatiaPassage } from '../world/croatiaCoast.js';
import {
  createCroatiaRouteDepthTexture,
  createFallbackDepthTexture,
  type RouteDepthMapResult,
} from '../world/croatiaBathymetry';
import { buildCroatiaTerrainData } from '../world/croatiaTerrain';
import type {
  BoatId,
  CabinStation,
  CameraViewMode,
  ExteriorModelId,
  GameScreenState,
  SimulationState,
} from '../types/sailing';

// Pre-allocated scratch math helpers (zero GC inside animation loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _invBoatMat = new THREE.Matrix4();
const _freeCamEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _skyColor = new THREE.Color();
const _sunColor = new THREE.Color();
const _skyZenithColor = new THREE.Color();
const _tradeFog = new THREE.Color(0xa6d1eb);
const _goldenFog = new THREE.Color(0xdca075);
const _squallFog = new THREE.Color(0x283848);
const _nightFog = new THREE.Color(0x091322);
const _tradeZenith = new THREE.Color(0x16538e);
const _goldenZenith = new THREE.Color(0x3a6494);
const _squallZenith = new THREE.Color(0x1a2633);
const _nightZenith = new THREE.Color(0x040914);
const _tradeSun = new THREE.Color(0xfff5e2);
const _sunsetSun = new THREE.Color(0xffab64);
const _squallSun = new THREE.Color(0x7c8fa3);

const N_WAVES = N_SPECTRAL_WAVES;
const REF_HEIGHT = SPECTRAL_REF_HEIGHT;
const WAVE_UNIFORM_A = SPECTRAL_FIELD.uniformA;
const WAVE_UNIFORM_B = SPECTRAL_FIELD.uniformB;

// Variable-density concentric polar sea grid: <0.8m vertex spacing around the hull, expanding to 1580m horizon
function createPolarOceanGeometry(rings: number, segs: number, maxRadius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rowStride = segs + 1;

  for (let ir = 0; ir <= rings; ir++) {
    const t = ir / rings;
    const r = ir === 0 ? 0 : 180.0 * Math.pow(t, 2.2) + maxRadius * Math.pow(t, 4.8);
    for (let ia = 0; ia <= segs; ia++) {
      const a = (ia / segs) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      positions.push(x, 0, z);
      uvs.push(ia / segs, t);
    }
  }

  for (let ir = 0; ir < rings; ir++) {
    for (let ia = 0; ia < segs; ia++) {
      const a = ir * rowStride + ia;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      indices.push(a, d, c, a, b, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export interface OceanSceneCallbacks {
  getState: () => SimulationState;
  getScreenState: () => GameScreenState;
  getCameraMode: () => CameraViewMode;
  initialOceanPreference?: OceanQualityPreference;
  onTickSimulation: (dtSeconds: number) => void;
  onInteract3D: (action: InteractiveAction) => void;
  onHover3D: (label: string | null, x: number, y: number) => void;
  onOceanStats?: (stats: OceanFrameStats) => void;
  getFreeCamInput?: () => { forward: number; right: number; up: number; boost: boolean };
}

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createStarfield(): { points: THREE.Points; material: THREE.PointsMaterial; dispose: () => void } {
  const count = 420;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = Math.acos(0.12 + ((i * 29) % 100) / 115);
    const r = 24000;
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0xf8fafc,
    size: 2.8,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, material);
  return {
    points,
    material,
    dispose: () => {
      geo.dispose();
      material.dispose();
    },
  };
}


function mergeStaticParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g.clone();
    ni.deleteAttribute('uv');
    return ni;
  });
  const merged = mergeGeometries(nonIndexed, false);
  parts.forEach((g) => g.dispose());
  nonIndexed.forEach((g) => g.dispose());
  if (!merged) return new THREE.IcosahedronGeometry(1, 1);
  merged.computeVertexNormals();
  return merged;
}

/**
 * Organically perturbs foliage canopy vertices and writes per-vertex ambient occlusion
 * into the `color` attribute (darker inner/underside foliage, brighter sunlit crown tips).
 */
function styleCanopyGeometry(
  geo: THREE.BufferGeometry,
  minY: number,
  maxY: number,
  perturbAmp: number,
  seed: number,
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const spanY = Math.max(0.25, maxY - minY);

  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h =
      Math.sin(x * 2.7 + y * 1.9 + seed) * 0.55 +
      Math.cos(z * 2.9 - y * 2.3 + seed * 1.7) * 0.45;
    if (perturbAmp > 0) {
      const len = Math.max(0.05, Math.hypot(x, z));
      pos.setX(i, x + (x / len) * h * perturbAmp);
      pos.setZ(i, z + (z / len) * h * perturbAmp);
      pos.setY(i, y + h * perturbAmp * 0.55);
    }
    const yNorm = THREE.MathUtils.clamp((pos.getY(i) - minY) / spanY, 0, 1);
    const rad = Math.hypot(pos.getX(i), pos.getZ(i));
    const outerLift = THREE.MathUtils.clamp(rad / 2.2, 0, 1) * 0.14;
    const ao = 0.48 + yNorm * 0.46 + outerLift + h * 0.06;
    const shade = THREE.MathUtils.clamp(ao, 0.42, 1.12);
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade * 0.96;
  }
  pos.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}


/** Builds a refined Mediterranean harbor palm (curved ringed trunk + arched green fronds). */
function createHarborPalmGroup(
  trunkMat: THREE.Material,
  frondMat: THREE.Material,
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
  heightM = 4.2,
): THREE.Group {
  const g = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.14, heightM * 0.35, 0.06),
    new THREE.Vector3(0.24, heightM * 0.72, 0.09),
    new THREE.Vector3(0.20, heightM, 0.04),
  ]);
  const trunkGeo = new THREE.TubeGeometry(curve, 10, 0.13, 7, false);
  // Taper trunk cleanly from base to crown
  const tPos = trunkGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i += 1) {
    const yNorm = THREE.MathUtils.clamp(tPos.getY(i) / heightM, 0, 1);
    const taper = 1.25 - yNorm * 0.58;
    const cx = THREE.MathUtils.lerp(0, 0.20, yNorm);
    const cz = THREE.MathUtils.lerp(0, 0.04, yNorm);
    tPos.setX(i, cx + (tPos.getX(i) - cx) * taper);
    tPos.setZ(i, cz + (tPos.getZ(i) - cz) * taper);
  }
  trunkGeo.computeVertexNormals();
  disposables.push(trunkGeo);

  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  trunk.castShadow = !isSoftwareGl;
  g.add(trunk);

  // Tapered arched palm frond blade geometry
  const frondLen = 1.65;
  const frondGeo = new THREE.PlaneGeometry(0.46, frondLen, 2, 6);
  frondGeo.translate(0, frondLen * 0.5, 0);
  const fPos = frondGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < fPos.count; i += 1) {
    const u = THREE.MathUtils.clamp(fPos.getY(i) / frondLen, 0, 1);
    const taperW = Math.sin(Math.pow(u, 0.65) * Math.PI) * 1.15;
    const droopZ = -Math.pow(u, 1.85) * 0.82;
    fPos.setX(i, fPos.getX(i) * Math.max(0.08, taperW));
    fPos.setZ(i, fPos.getZ(i) + droopZ);
  }
  fPos.needsUpdate = true;
  frondGeo.computeVertexNormals();
  disposables.push(frondGeo);

  const crown = new THREE.Group();
  crown.position.set(0.20, heightM - 0.06, 0.04);
  const frondCount = 9;
  for (let i = 0; i < frondCount; i += 1) {
    const frond = new THREE.Mesh(frondGeo, frondMat);
    const ang = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.14;
    frond.rotation.y = ang;
    frond.rotation.x = 0.52 + (i % 3) * 0.14;
    frond.castShadow = !isSoftwareGl;
    crown.add(frond);
  }
  g.add(crown);
  return g;
}

function createDalmatianLighthouseGroup(
  heightM: number,
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const g = new THREE.Group();
  const whiteStoneMat = new THREE.MeshStandardMaterial({ color: 0xebe5d7, roughness: 0.86, metalness: 0.02 });
  const baseStoneMat = new THREE.MeshStandardMaterial({ color: 0xc8c0b0, roughness: 0.92, metalness: 0.02 });
  const lanternTopMat = new THREE.MeshStandardMaterial({ color: 0xb24a34, roughness: 0.65, metalness: 0.12 });
  const beaconGlassMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c2,
    emissive: 0xffb347,
    emissiveIntensity: 1.35,
    roughness: 0.25,
  });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: 0.5, metalness: 0.6 });

  const baseGeo = new THREE.CylinderGeometry(1.75, 2.05, 2.4, 8);
  const shaftH = Math.max(6.5, heightM - 3.6);
  const shaftGeo = new THREE.CylinderGeometry(0.88, 1.32, shaftH, 10);
  const galleryGeo = new THREE.CylinderGeometry(1.38, 1.05, 0.65, 10);
  const glassGeo = new THREE.CylinderGeometry(0.68, 0.72, 1.25, 10);
  const capGeo = new THREE.ConeGeometry(0.92, 1.1, 10);

  disposables.push(
    whiteStoneMat,
    baseStoneMat,
    lanternTopMat,
    beaconGlassMat,
    ironMat,
    baseGeo,
    shaftGeo,
    galleryGeo,
    glassGeo,
    capGeo,
  );

  const base = new THREE.Mesh(baseGeo, baseStoneMat);
  base.position.y = 1.1;
  base.castShadow = !isSoftwareGl;
  base.receiveShadow = !isSoftwareGl;

  const shaft = new THREE.Mesh(shaftGeo, whiteStoneMat);
  shaft.position.y = 2.2 + shaftH * 0.5;
  shaft.castShadow = !isSoftwareGl;
  shaft.receiveShadow = !isSoftwareGl;

  const gallery = new THREE.Mesh(galleryGeo, ironMat);
  gallery.position.y = 2.2 + shaftH + 0.3;

  const glass = new THREE.Mesh(glassGeo, beaconGlassMat);
  glass.position.y = 2.2 + shaftH + 1.2;

  const cap = new THREE.Mesh(capGeo, lanternTopMat);
  cap.position.y = 2.2 + shaftH + 2.3;

  g.add(base, shaft, gallery, glass, cap);
  return g;
}

function createCroatiaLand(
  fromHub: { lon: number; lat: number },
  toHub: { lon: number; lat: number },
  totalDistanceNm: number,
  isSoftwareGl: boolean,
  textures: ProceduralTextureSet,
  anchorX = 0,
  anchorZ = 0,
) {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  let disposed = false;
  // Use real 1:1 world scale (1,852 m/NM) around current boat focus window
  const data = buildCroatiaTerrainData(
    fromHub,
    toHub,
    totalDistanceNm,
    CROATIA_NM_TO_WORLD_M,
    false,
    {
      anchorX,
      anchorZ,
      windowRadiusM: 24000,
      maxTriangles: 150000,
      maxTrees: 28000,
    },
  );

  // 1. Stratified 3D Dalmatian coastal hills, karst ridges & island peaks with world-space karst/maquis shader
  if (data.indices.length > 0) {
    const terrainGeo = new THREE.BufferGeometry();
    terrainGeo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    const vertCount = data.positions.length / 3;
    const terrainUvs = new Float32Array(vertCount * 2);
    for (let i = 0; i < vertCount; i += 1) {
      terrainUvs[i * 2] = data.positions[i * 3] / 120;
      terrainUvs[i * 2 + 1] = data.positions[i * 3 + 2] / 120;
    }
    terrainGeo.setAttribute('uv', new THREE.BufferAttribute(terrainUvs, 2));
    terrainGeo.setAttribute('aBioVeg', new THREE.BufferAttribute(data.vegMask, 1));
    terrainGeo.setAttribute('aBioBarren', new THREE.BufferAttribute(data.barrenMask, 1));
    terrainGeo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    terrainGeo.computeVertexNormals();
    terrainGeo.computeBoundingSphere();

    const terrainMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.01,
      envMapIntensity: 0.18,
      flatShading: false,
    });
    terrainMat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        `
        attribute float aBioVeg;
        attribute float aBioBarren;
        varying vec3 vLandPos;
        varying vec3 vLandNorm;
        varying float vBioVeg;
        varying float vBioBarren;
      ` + shader.vertexShader;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vLandPos = position;
        vLandNorm = normalize(objectNormal);
        vBioVeg = aBioVeg;
        vBioBarren = aBioBarren;
        `,
      );

      shader.fragmentShader =
        `
        varying vec3 vLandPos;
        varying vec3 vLandNorm;
        varying float vBioVeg;
        varying float vBioBarren;

        float landHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float landNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = landHash(i);
          float b = landHash(i + vec2(1.0, 0.0));
          float c = landHash(i + vec2(0.0, 1.0));
          float d = landHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float landFbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * landNoise(p);
            p = p * 2.04 + vec2(17.1, 31.7);
            a *= 0.5;
          }
          return v;
        }
        vec3 landPerturbNormal(vec3 surfPos, vec3 surfNorm, float bumpH, float bumpScale) {
          vec3 dPosX = dFdx(surfPos);
          vec3 dPosY = dFdy(surfPos);
          float dHx = dFdx(bumpH);
          float dHy = dFdy(bumpH);
          vec3 r1 = cross(dPosY, surfNorm);
          vec3 r2 = cross(surfNorm, dPosX);
          float det = dot(dPosX, r1) * (gl_FrontFacing ? 1.0 : -1.0);
          if (abs(det) < 1e-7) return surfNorm;
          vec3 grad = sign(det) * (dHx * r1 + dHy * r2) * bumpScale;
          return normalize(abs(det) * surfNorm - grad);
        }
      ` + shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        vec3 landN = normalize(vLandNorm);
        float landSlope = 1.0 - clamp(abs(landN.y), 0.0, 1.0);
        float lh = vLandPos.y;
        vec2 warpQ = vLandPos.xz * 0.0020;
        vec2 warpV = vec2(landFbm(warpQ), landFbm(warpQ + vec2(5.2, -3.4)));
        float nBroad = landFbm(vLandPos.xz * 0.0028 + warpV * 0.85);
        float nMed = landFbm(vLandPos.xz * 0.012 + warpV * 0.65);
        float nFine = landNoise(vLandPos.xz * 0.065);
        float ridgeCrack = pow(1.0 - abs(landNoise(vLandPos.xz * 0.019 + warpV * 1.1) * 2.0 - 1.0), 3.0);

        vec3 limeWhite = vec3(0.31, 0.29, 0.255);
        vec3 limeWarm = vec3(0.20, 0.185, 0.160);
        vec3 limeCrevice = vec3(0.080, 0.074, 0.065);
        vec3 wetRock = vec3(0.036, 0.033, 0.029);

        vec3 karstCol = mix(limeWarm, limeWhite, smoothstep(0.24, 0.78, nBroad * 0.65 + nFine * 0.35));
        float strata = sin(lh * 0.14 + nBroad * 5.2 + vLandPos.x * 0.004) * 0.5 + 0.5;
        karstCol = mix(karstCol * 0.90, karstCol * 1.12, smoothstep(0.32, 0.78, strata) * smoothstep(0.18, 0.52, landSlope));
        float cliffFracture = ridgeCrack * smoothstep(0.26, 0.62, landSlope);
        karstCol = mix(karstCol, limeCrevice, cliffFracture * 0.58);

        // Combine per-vertex biome signal with fine multi-scale Mediterranean pine/maquis shader patches
        float naturalScrub = smoothstep(0.18, 0.66, nBroad * 0.60 + nMed * 0.40);
        float isBarren = smoothstep(0.15, 0.65, vBioBarren);
        float vegBase = mix(vBioVeg, max(vBioVeg, naturalScrub * 0.92), 1.0 - isBarren);
        float cliffStrip = smoothstep(0.38, 0.70, landSlope);
        float altTaper = 1.0 - smoothstep(260.0, 620.0, lh);
        float vegKeep = clamp(
          vegBase * (1.0 - isBarren * 0.94) * (1.0 - cliffStrip * 0.85) * smoothstep(1.30, 3.0, lh) * (0.64 + 0.36 * altTaper),
          0.0,
          0.96
        );

        vec3 deepPine = vec3(0.022, 0.068, 0.015);
        vec3 sunlitMaquis = vec3(0.058, 0.128, 0.026);
        vec3 oliveScrub = vec3(0.092, 0.124, 0.038);
        vec3 canopyPattern = mix(deepPine, sunlitMaquis, smoothstep(0.20, 0.78, nMed * 0.62 + nFine * 0.38));
        canopyPattern = mix(canopyPattern, oliveScrub, smoothstep(0.62, 0.92, nBroad) * 0.44);
        vec3 vegCol = mix(diffuseColor.rgb * (0.55 + 0.25 * nMed), canopyPattern, 0.84);

        vec3 landCol = mix(karstCol, vegCol, vegKeep);

        // Natural organic coastal karst splash band (0.4..1.55m) & wet tidal waterline (0..0.44m)
        float splashBand = 1.0 - smoothstep(0.65, 1.48 + nMed * 0.35, lh);
        landCol = mix(landCol, mix(limeWhite, limeWarm, nFine * 0.35), splashBand * 0.58 * (1.0 - cliffStrip * 0.35));
        float wetBand = 1.0 - smoothstep(0.04, 0.42 + nMed * 0.22, lh);
        landCol = mix(landCol, wetRock, wetBand);

        diffuseColor.rgb = landCol;
        `,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(0.28, 0.92, smoothstep(0.06, 0.48, vLandPos.y));
        `,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `
        #include <normal_fragment_maps>
        float landDistFade = 1.0 - smoothstep(320.0, 6500.0, length(vViewPosition));
        if (landDistFade > 0.01) {
          float bMed = landFbm(vLandPos.xz * 0.014 + vec2(4.2, -3.1));
          float bFine = landNoise(vLandPos.xz * 0.075);
          float bCrag = pow(1.0 - abs(landNoise(vLandPos.xz * 0.026) * 2.0 - 1.0), 2.0);
          float bumpVal = bCrag * 0.42 + bMed * 0.38 + bFine * 0.20;
          normal = landPerturbNormal(-vViewPosition, normal, bumpVal, 0.38 * landDistFade);
        }
        `,
      );
    };

    disposables.push(terrainGeo, terrainMat);
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = !isSoftwareGl;
    terrainMesh.castShadow = !isSoftwareGl;
    group.add(terrainMesh);
  }

  // 3. Organic Mediterranean trees with per-vertex canopy AO & smooth shading (0=Aleppo pine, 1=cypress, 2=olive, 3=maquis)
  const treeCount = Math.floor(data.trees.length / 6);
  if (treeCount > 0) {
    const speciesBuckets: number[][] = [[], [], [], []];
    for (let i = 0; i < treeCount; i += 1) {
      const sp = Math.max(0, Math.min(3, Math.round(data.trees[i * 6 + 5])));
      speciesBuckets[sp].push(i);
    }

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5f4833, roughness: 0.94, envMapIntensity: 0.16 });

    // Crooked forked trunk rooted firmly below ground (-0.35m)
    const pineTrunkMain = new THREE.CylinderGeometry(0.11, 0.20, 2.3, 6);
    pineTrunkMain.translate(0, 0.95, 0);
    const pineForkA = new THREE.CylinderGeometry(0.06, 0.10, 1.15, 6);
    pineForkA.rotateZ(0.45);
    pineForkA.translate(-0.30, 1.95, 0.10);
    const pineForkB = new THREE.CylinderGeometry(0.06, 0.09, 1.1, 6);
    pineForkB.rotateZ(-0.42);
    pineForkB.translate(0.28, 1.92, -0.12);
    const trunkGeo = mergeStaticParts([pineTrunkMain, pineForkA, pineForkB]);

    // Aleppo Pine: smooth perturbed multi-lobe umbrella canopy with vertical AO (~3.4m base height)
    const pLobe1 = new THREE.IcosahedronGeometry(1.32, 2);
    pLobe1.scale(1.36, 0.50, 1.24);
    pLobe1.translate(0, 2.65, 0);
    const pLobe2 = new THREE.IcosahedronGeometry(1.02, 2);
    pLobe2.scale(1.24, 0.45, 1.12);
    pLobe2.translate(0.82, 2.52, 0.38);
    const pLobe3 = new THREE.IcosahedronGeometry(0.98, 2);
    pLobe3.scale(1.20, 0.44, 1.14);
    pLobe3.translate(-0.76, 2.48, -0.32);
    const pLobe4 = new THREE.IcosahedronGeometry(0.84, 2);
    pLobe4.scale(1.18, 0.42, 1.08);
    pLobe4.translate(0.18, 2.95, -0.52);
    const pineCrownGeo = styleCanopyGeometry(
      mergeStaticParts([pLobe1, pLobe2, pLobe3, pLobe4]),
      2.0,
      3.5,
      0.18,
      1.3,
    );

    // Mediterranean Cypress: slender organic flame spire (~5.2m base height)
    const cLow = new THREE.ConeGeometry(0.62, 2.8, 10, 4);
    cLow.translate(0, 1.9, 0);
    const cMid = new THREE.ConeGeometry(0.50, 2.7, 10, 4);
    cMid.translate(0.03, 3.1, -0.03);
    const cTop = new THREE.ConeGeometry(0.32, 2.1, 10, 3);
    cTop.translate(0, 4.25, 0);
    const cypressCrownGeo = styleCanopyGeometry(
      mergeStaticParts([cLow, cMid, cTop]),
      0.55,
      5.35,
      0.08,
      3.7,
    );

    // Gnarled Olive: silvery-green layered clouds (~2.4m base height)
    const oLobe1 = new THREE.IcosahedronGeometry(1.04, 2);
    oLobe1.scale(1.16, 0.64, 1.10);
    oLobe1.translate(0, 1.65, 0);
    const oLobe2 = new THREE.IcosahedronGeometry(0.82, 2);
    oLobe2.scale(1.10, 0.60, 1.04);
    oLobe2.translate(0.64, 1.50, 0.30);
    const oLobe3 = new THREE.IcosahedronGeometry(0.78, 2);
    oLobe3.scale(1.06, 0.58, 1.04);
    oLobe3.translate(-0.58, 1.54, -0.26);
    const oliveCrownGeo = styleCanopyGeometry(
      mergeStaticParts([oLobe1, oLobe2, oLobe3]),
      0.95,
      2.45,
      0.14,
      5.1,
    );

    // Coastal Maquis Scrub: organic ground-hugging macchia shrub clumps
    const sLobe1 = new THREE.IcosahedronGeometry(1.08, 1);
    sLobe1.scale(1.32, 0.56, 1.18);
    sLobe1.translate(0, 0.50, 0);
    const sLobe2 = new THREE.IcosahedronGeometry(0.84, 1);
    sLobe2.scale(1.2, 0.52, 1.1);
    sLobe2.translate(0.72, 0.40, 0.35);
    const sLobe3 = new THREE.IcosahedronGeometry(0.80, 1);
    sLobe3.scale(1.15, 0.48, 1.12);
    sLobe3.translate(-0.68, 0.38, -0.32);
    const scrubCrownGeo = styleCanopyGeometry(
      mergeStaticParts([sLobe1, sLobe2, sLobe3]),
      0.05,
      1.15,
      0.16,
      7.9,
    );

    const speciesSpecs = [
      { geo: pineCrownGeo, baseColor: 0x254b21, trunkScaleY: 1.0, hasTrunk: true },
      { geo: cypressCrownGeo, baseColor: 0x1b371d, trunkScaleY: 0.48, hasTrunk: true },
      { geo: oliveCrownGeo, baseColor: 0x5d7645, trunkScaleY: 0.52, hasTrunk: true },
      { geo: scrubCrownGeo, baseColor: 0x3a582e, trunkScaleY: 0.25, hasTrunk: false },
    ];
    disposables.push(trunkGeo, trunkMat, pineCrownGeo, cypressCrownGeo, oliveCrownGeo, scrubCrownGeo);

    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const c = new THREE.Color();

    for (let sp = 0; sp < speciesSpecs.length; sp += 1) {
      const indices = speciesBuckets[sp];
      if (indices.length === 0) continue;
      const spec = speciesSpecs[sp];
      const crownMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.88,
        metalness: 0.0,
        envMapIntensity: 0.18,
        flatShading: false,
      });
      disposables.push(crownMat);

      const crowns = new THREE.InstancedMesh(spec.geo, crownMat, indices.length);
      const trunks = spec.hasTrunk ? new THREE.InstancedMesh(trunkGeo, trunkMat, indices.length) : null;

      for (let k = 0; k < indices.length; k += 1) {
        const off = indices[k] * 6;
        const tx = data.trees[off];
        const ty = data.trees[off + 1];
        const tz = data.trees[off + 2];
        const sc = data.trees[off + 3];
        const rot = data.trees[off + 4];
        q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rot);
        if (trunks) {
          s.set(sc, sc * spec.trunkScaleY, sc);
          p.set(tx, ty - 0.14, tz);
          m.compose(p, q, s);
          trunks.setMatrixAt(k, m);
        }
        s.set(sc, sc, sc);
        p.set(tx, ty - 0.14, tz);
        m.compose(p, q, s);
        crowns.setMatrixAt(k, m);

        c.setHex(spec.baseColor);
        const tint = ((indices[k] * 37) % 11) * 0.014 - 0.07;
        c.offsetHSL(tint * 0.16, tint * 0.24, tint * 0.30);
        crowns.setColorAt(k, c);
      }

      if (trunks) {
        trunks.instanceMatrix.needsUpdate = true;
        trunks.computeBoundingSphere();
        trunks.frustumCulled = false;
        group.add(trunks);
      }
      crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      crowns.computeBoundingSphere();
      crowns.frustumCulled = false;
      crowns.castShadow = !isSoftwareGl;
      crowns.receiveShadow = !isSoftwareGl;
      group.add(crowns);
    }
  }

  // 3. Dalmatian stone rivas, OSM towns/piers/beaches, stern-to moored yachts, suhozidi walls & 8 port monuments
  const townPack = buildDalmatiaHarborsAndWalls(
    data.ports,
    data.walls,
    totalDistanceNm * CROATIA_NM_TO_WORLD_M,
    {
      buildings: data.buildings,
      piers: data.piers,
      beaches: data.beaches,
      textures,
      isSoftwareGl,
      trueScale: true,
    },
  );
  disposables.push(townPack);
  group.add(townPack.group);

  // 3b. Šibenik Archipelago Navily anchorages (buoys, yachts, Jadrija cabanas, Obonjan glamping, island belfries & harbor furniture)
  const sibenikPack = createSibenikHarborDetails(data.sibenikDetails, textures, isSoftwareGl);
  disposables.push(sibenikPack);
  group.add(sibenikPack.group);

  // 4. Real OSM Dalmatian stone 'lanterna' lighthouses (deduplicated & scaled 1:1) & Adriatic harbor mole beacons + palms + IALA buoys
  const sortedLighthouses = [...data.lighthouses].sort((a, b) => Math.abs(a.z) - Math.abs(b.z));
  const placedLighthouses: Array<{ x: number; z: number }> = [];
  for (const lh of sortedLighthouses) {
    if (placedLighthouses.length >= 24) break;
    if (placedLighthouses.some((p) => Math.hypot(p.x - lh.x, p.z - lh.z) < 140)) continue;
    placedLighthouses.push({ x: lh.x, z: lh.z });
    const lanterna = createDalmatianLighthouseGroup(
      Math.min(28, Math.max(12, lh.heightM)),
      isSoftwareGl,
      disposables,
    );
    lanterna.position.set(lh.x, lh.y, lh.z);
    group.add(lanterna);
  }

  const molePostGeo = new THREE.CylinderGeometry(0.24, 0.34, 3.8, 8);
  const moleLampGeo = new THREE.SphereGeometry(0.42, 8, 6);
  const molePostMat = new THREE.MeshStandardMaterial({ color: 0xe2dac9, roughness: 0.85 });
  const moleLampMat = new THREE.MeshStandardMaterial({
    color: 0xff6b57,
    emissive: 0xe03e2d,
    emissiveIntensity: 1.2,
    roughness: 0.35,
  });
  const rivaIronMat = new THREE.MeshStandardMaterial({ color: 0x242a30, roughness: 0.45, metalness: 0.72 });
  const rivaLampPostGeo = new THREE.CylinderGeometry(0.08, 0.12, 3.6, 8);
  const rivaLampGlobeGeo = new THREE.SphereGeometry(0.26, 10, 8);
  const rivaLampGlobeMat = new THREE.MeshStandardMaterial({
    color: 0xfff0cc,
    emissive: 0xffbe5c,
    emissiveIntensity: 0.85,
    roughness: 0.25,
  });
  const palmTrunkMat = new THREE.MeshStandardMaterial({ color: 0x745c43, roughness: 0.92 });
  const palmFrondMat = new THREE.MeshStandardMaterial({
    color: 0x3b632d,
    roughness: 0.78,
    side: THREE.DoubleSide,
  });
  const benchStoneMat = new THREE.MeshStandardMaterial({ color: 0xd8d0be, roughness: 0.88 });
  const benchGeo = new THREE.BoxGeometry(0.75, 0.65, 2.8);
  disposables.push(
    molePostGeo,
    moleLampGeo,
    molePostMat,
    moleLampMat,
    rivaIronMat,
    rivaLampPostGeo,
    rivaLampGlobeGeo,
    rivaLampGlobeMat,
    palmTrunkMat,
    palmFrondMat,
    benchStoneMat,
    benchGeo,
  );

  for (const port of data.ports) {
    if (
      Math.abs(port.shoreZ) > 26000 ||
      port.shoreX < -26000 ||
      port.shoreX > totalDistanceNm * CROATIA_NM_TO_WORLD_M + 26000
    ) {
      continue;
    }
    const portProps = new THREE.Group();
    portProps.position.set(port.shoreX, 0, port.shoreZ);
    portProps.rotation.y = port.yawRad;

    // 1:1 Adriatic breakwater mole beacon post
    const molePost = new THREE.Mesh(molePostGeo, molePostMat);
    molePost.position.set(24, 3.1, -36);
    const moleLamp = new THREE.Mesh(moleLampGeo, moleLampMat);
    moleLamp.position.set(24, 5.2, -36);
    portProps.add(molePost, moleLamp);

    // 1:1 Cast-iron Riva lamp posts & stone benches aligned with grounded quay
    for (const lz of [-28, -9, 9, 28]) {
      const post = new THREE.Mesh(rivaLampPostGeo, rivaIronMat);
      post.position.set(0.6, 4.0, lz);
      const globe = new THREE.Mesh(rivaLampGlobeGeo, rivaLampGlobeMat);
      globe.position.set(0.6, 5.9, lz);
      portProps.add(post, globe);
    }
    if (port.hubId !== 'croatia-kornati') {
      for (const bz of [-18, 0, 18]) {
        const bench = new THREE.Mesh(benchGeo, benchStoneMat);
        bench.position.set(-1.6, 2.4, bz);
        portProps.add(bench);
      }
      for (const pz of [-21, -2, 17]) {
        const palm = createHarborPalmGroup(palmTrunkMat, palmFrondMat, isSoftwareGl, disposables, 5.2);
        palm.position.set(-6.5, 2.0, pz);
        palm.rotation.y = pz * 0.45;
        portProps.add(palm);
      }
    }

    const portBuoy = createIalaBuoy('port', isSoftwareGl, disposables);
    portBuoy.position.set(32, 0, -22);
    const stbdBuoy = createIalaBuoy('starboard', isSoftwareGl, disposables);
    stbdBuoy.position.set(32, 0, 22);
    portProps.add(portBuoy, stbdBuoy);

    group.add(portProps);
  }

  return {
    group,
    update: sibenikPack.update,
    updateLod: townPack.updateLod,
    dispose: () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
    },
  };
}

export class SailingSceneController {
  private container: HTMLElement;
  private callbacks: OceanSceneCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private textures: ReturnType<typeof createProceduralTextures>;
  private currentBoatId: BoatId;
  private currentExteriorModelId: ExteriorModelId;
  private boat: BuiltBoat;
  private sky: Sky;
  private starfield: ReturnType<typeof createStarfield>;
  private departureIsland: ReturnType<typeof createIslandGroup>;
  private destinationIsland: ReturnType<typeof createIslandGroup>;
  private croatiaCoast: ReturnType<typeof createCroatiaLand> | null = null;
  private croatiaCoastRouteKey = '';
  private croatiaRebuildCenterX = 0;
  private croatiaRebuildCenterZ = 0;
  private croatiaRouteFrame: ReturnType<typeof createCroatiaRouteFrame> | null = null;
  private worldOffsetOut = { x: 0, z: 0 };
  private routeDepthMap: RouteDepthMapResult;
  private windSeaState: WindSeaFieldState;
  private prevWorldOffsetX = 0;
  private prevWorldOffsetZ = 0;
  private offsetInitialized = false;
  private departureHubId: string;
  private destinationHubId: string;
  private traffic: AdriaticTrafficSystem;
  private harbourVisuals: HarbourVisualsController;
  private cabinStation: CabinStation = 'companionway';
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private standardOceanMesh: THREE.Mesh;
  private ultraOcean: UltraWaterOcean | null = null;
  private webgl2UltraSupported = false;
  private oceanPreference: OceanQualityPreference = 'auto';
  private autoSelectedTier: ActiveOceanTier = 'standard';
  private activeOceanTier: ActiveOceanTier = 'standard';
  private benchmarkComplete = false;
  private benchmarkWarmupFrames = 0;
  private benchmarkSamplesMs: number[] = [];
  private benchmarkStartMs = 0;
  private emaFrameMs = 16.7;
  private lastStatsEmitMs = 0;
  private smoothedHeave = 0;
  private smoothedPitch = 0;
  private smoothedRoll = 0;
  private oceanUniforms = {
    uTime: { value: 0 },
    uWaveHeight: { value: 1.1 },
    uOffset: { value: new THREE.Vector2(0, 0) },
    uWindDir: { value: new THREE.Vector2(Math.cos(SPECTRAL_WIND_ANGLE), Math.sin(SPECTRAL_WIND_ANGLE)) },
    uWindSeaRot: { value: new THREE.Vector4(1, 0, 0, 1) },
    uWindSeaTravel: { value: new THREE.Vector2(0, 0) },
    uWindSeaGain: { value: 1.0 },
    uDepthMap: { value: null as THREE.Texture | null },
    uDepthBounds: { value: new THREE.Vector4(-5000, -5000, 1 / 10000, 1 / 10000) },
    uRouteOriginXZ: { value: new THREE.Vector2(0, 0) },
    uRouteRot: { value: new THREE.Vector2(1, 0) },
    uCabinMode: { value: 0 },
    uShoalMix: { value: 0.4 },
    uSquallMix: { value: 0.2 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.65, -0.5).normalize() },
    uSkyHorizon: { value: new THREE.Color(0x9bd2ea) },
    uSkyZenith: { value: new THREE.Color(0x1f5c94) },
    uBoatInvMatrix: { value: new THREE.Matrix4() },
    uBoatHull: { value: new THREE.Vector3(5.9, 2.38, 1.0) },
    uDetailMap: { value: null as THREE.Texture | null },
    uFoamMap: { value: null as THREE.Texture | null },
    uWaveA: { value: WAVE_UNIFORM_A },
    uWaveB: { value: WAVE_UNIFORM_B },
  };
  private wakeMesh: THREE.InstancedMesh;
  private wakeLife = new Float32Array(42);
  private wakePos = new Float32Array(42 * 3);
  private wakeIndex = 0;
  private sprayMesh: THREE.InstancedMesh;
  private sprayLife = new Float32Array(32);
  private sprayPos = new Float32Array(32 * 3);
  private sprayVel = new Float32Array(32 * 3);
  private sprayIndex = 0;
  private rainMesh: THREE.InstancedMesh;
  private rainOffsets = new Float32Array(120 * 3);
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private lastHoverCheck = 0;
  private orbitYaw = 0.65;
  private orbitPitch = 0.22;
  private orbitDist = 16.8;
  // 1st-person look offset & Free-fly camera state
  private fpLookYaw = 0;
  private fpLookPitch = 0;
  private freeCamPos = new THREE.Vector3(-12, 8, 12);
  private freeCamYaw = 0;
  private freeCamPitch = -0.15;
  private freeCamSpeedMs = 45;
  private freeCamPoseExplicit = false;
  private activePointers = new Map<number, { x: number; y: number }>();
  private pinchLastDist = 0;
  private tapStartX = 0;
  private tapStartY = 0;
  private dragMoved = false;
  private lastCamKey = '';
  private camPosCurrent = new THREE.Vector3(-12, 6, 10);
  private camLookCurrent = new THREE.Vector3(0, 2, 0);
  private lastFrameMs = performance.now();
  private lastInstrumentRedrawMs = 0;
  private elapsedSec = 0;
  private frameId = 0;
  private disposed = false;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(container: HTMLElement, callbacks: OceanSceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();

    const renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.isSoftwareGl,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.62;
    renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    renderer.shadowMap.enabled = !this.isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = renderer;
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x5da1d6);
    scene.fog = new THREE.FogExp2(0x7cb9de, 0.00014);
    this.scene = scene;

    // Studio Environment Reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();
    this.disposables.push(envTex);

    const aspect = (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight);
    const camera = new THREE.PerspectiveCamera(54, aspect, 0.25, 42000);
    camera.position.copy(this.camPosCurrent);
    this.camera = camera;

    // Procedural Atmospheric Sky Dome (Sky.js) with calibrated Mediterranean cerulean gradient + visible sunlit cumulus clouds
    const sky = new Sky();
    sky.scale.setScalar(36000);
    const skyMat = sky.material as THREE.ShaderMaterial;
    skyMat.fragmentShader = skyMat.fragmentShader
      .replace(
        'vec3 texColor = ( Lin + L0 ) * 0.04 + sundiscColor + vec3( 0.0, 0.0003, 0.00075 );',
        `
        vec3 texColor = ( Lin + L0 ) * 0.04 + sundiscColor + vec3( 0.0, 0.0003, 0.00075 );
        float skyHorizonBand = exp(-max(0.0, direction.y) * 9.0);
        float dayWarmth = smoothstep(-0.04, 0.22, vSunDirection.y);
        float goldenWarmth = smoothstep(0.36, 0.03, vSunDirection.y) * smoothstep(-0.06, 0.06, vSunDirection.y);
        texColor *= mix(0.26, 0.44, skyHorizonBand);
        vec3 adriaticAzure = vec3(0.08, 0.34, 0.88) * dayWarmth;
        vec3 goldenHorizon = vec3(0.95, 0.56, 0.30) * goldenWarmth * (0.45 + 0.55 * max(0.0, cosTheta));
        float clearSkyFactor = clamp(1.0 - skyHorizonBand * 1.06, 0.0, 1.0);
        texColor = mix(texColor, max(texColor * vec3(0.68, 0.90, 1.24), adriaticAzure), clearSkyFactor * 0.64 * dayWarmth);
        texColor += goldenHorizon * skyHorizonBand * 0.85;
        `,
      )
      .replace(
        'float cloudMask = smoothstep( threshold, threshold + 0.3, cloudNoise );',
        'float cloudMask = smoothstep( threshold, threshold + 0.18, cloudNoise );',
      )
      .replace(
        'vec3 cloudColor = skyAmbient + sunColor * shade;',
        `
        float gWarm = smoothstep(0.36, 0.03, vSunDirection.y) * smoothstep(-0.06, 0.06, vSunDirection.y);
        vec3 cloudLit = mix(vec3(1.52, 1.50, 1.44), vec3(1.65, 1.06, 0.66), gWarm * 0.78);
        vec3 cloudBase = mix(vec3(0.36, 0.46, 0.60), vec3(0.54, 0.42, 0.48), gWarm * 0.65);
        vec3 azureCloudBase = mix(cloudBase, cloudLit, clamp(shade * 1.15, 0.0, 1.0));
        vec3 cloudColor = mix(skyAmbient * 0.35 + sunColor * shade * 0.45, azureCloudBase * max(dayFactor, 0.08), 0.78);
        `,
      )
      .replace(
        'vec3 cloudAerial = mix( texColor, cloudColor, Fex );',
        `
        float cloudVis = clamp(max(Fex.g, 0.32) * 0.65 + 0.35, 0.0, 1.0) * smoothstep(0.015, 0.12, direction.y);
        vec3 cloudAerial = mix( texColor, cloudColor, cloudVis );
        `,
      );
    skyMat.needsUpdate = true;
    const skyUniforms = skyMat.uniforms;
    skyUniforms['turbidity'].value = 0.85;
    skyUniforms['rayleigh'].value = 2.45;
    skyUniforms['mieCoefficient'].value = 0.00045;
    skyUniforms['mieDirectionalG'].value = 0.82;
    skyUniforms['cloudScale'].value = 0.00058;
    skyUniforms['cloudSpeed'].value = 0.000018;
    skyUniforms['cloudCoverage'].value = 0.56;
    skyUniforms['cloudDensity'].value = 0.80;
    skyUniforms['cloudElevation'].value = 0.44;
    scene.add(sky);
    this.sky = sky;
    this.disposables.push(sky.geometry, sky.material);

    this.starfield = createStarfield();
    scene.add(this.starfield.points);

    // Balanced Mediterranean Maritime Lighting (sky blue zenith + warm limestone ground bounce)
    const hemiLight = new THREE.HemisphereLight(0x9bd2f8, 0x7b7162, 1.05);
    scene.add(hemiLight);
    this.hemiLight = hemiLight;

    const sunLight = new THREE.DirectionalLight(0xfff4df, 2.65);
    sunLight.position.set(55, 65, -50);
    if (!this.isSoftwareGl) {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(1024, 1024);
      sunLight.shadow.camera.left = -22;
      sunLight.shadow.camera.right = 22;
      sunLight.shadow.camera.top = 22;
      sunLight.shadow.camera.bottom = -22;
      sunLight.shadow.bias = -0.0005;
      sunLight.shadow.normalBias = 0.02;
    }
    scene.add(sunLight);
    this.sunLight = sunLight;

    // Procedural textures, depth map, wind-sea state & initial boat
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    const initialState = callbacks.getState();
    this.windSeaState = createInitialWindSeaState(
      initialState.weather.trueWindDirDeg,
      initialState.weather.trueWindSpeedKts,
    );
    this.routeDepthMap = createFallbackDepthTexture();
    this.textures.updateCabinInstruments(initialState);
    this.currentBoatId = initialState.boatId;
    this.currentExteriorModelId = initialState.exteriorModelId;
    this.boat = buildSailboatModel(
      this.currentBoatId,
      this.textures,
      this.isSoftwareGl,
      this.currentExteriorModelId,
      () => {
        if (!this.disposed && this.isSoftwareGl) {
          this.renderer.render(this.scene, this.camera);
        }
      },
    );
    this.boat.setViewMode(
      callbacks.getScreenState() === 'playing' ? callbacks.getCameraMode() : 'third-person',
    );
    scene.add(this.boat.root);

    // Variable-density polar spectral ocean: MIT drift 24-wave Phillips spectrum + WaterThreeJS GGX/SSS/Wind Foam
    const oceanRings = this.isSoftwareGl ? 68 : 92;
    const oceanSegs = this.isSoftwareGl ? 96 : 128;
    const oceanGeo = createPolarOceanGeometry(oceanRings, oceanSegs, 32000);
    const oceanMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.16,
      metalness: 0.04,
      envMapIntensity: 0.42,
    });
    const uniforms = this.oceanUniforms;
    uniforms.uDetailMap.value = this.textures.oceanNormalTex;
    uniforms.uFoamMap.value = this.textures.oceanFoamTex;
    uniforms.uDepthMap.value = this.routeDepthMap.texture;
    uniforms.uDepthBounds.value.copy(this.routeDepthMap.bounds);

    oceanMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uWaveHeight = uniforms.uWaveHeight;
      shader.uniforms.uOffset = uniforms.uOffset;
      shader.uniforms.uWindDir = uniforms.uWindDir;
      shader.uniforms.uWindSeaRot = uniforms.uWindSeaRot;
      shader.uniforms.uWindSeaTravel = uniforms.uWindSeaTravel;
      shader.uniforms.uWindSeaGain = uniforms.uWindSeaGain;
      shader.uniforms.uDepthMap = uniforms.uDepthMap;
      shader.uniforms.uDepthBounds = uniforms.uDepthBounds;
      shader.uniforms.uRouteOriginXZ = uniforms.uRouteOriginXZ;
      shader.uniforms.uRouteRot = uniforms.uRouteRot;
      shader.uniforms.uCabinMode = uniforms.uCabinMode;
      shader.uniforms.uShoalMix = uniforms.uShoalMix;
      shader.uniforms.uSquallMix = uniforms.uSquallMix;
      shader.uniforms.uSunDir = uniforms.uSunDir;
      shader.uniforms.uSkyHorizon = uniforms.uSkyHorizon;
      shader.uniforms.uSkyZenith = uniforms.uSkyZenith;
      shader.uniforms.uBoatInvMatrix = uniforms.uBoatInvMatrix;
      shader.uniforms.uBoatHull = uniforms.uBoatHull;
      shader.uniforms.uDetailMap = uniforms.uDetailMap;
      shader.uniforms.uFoamMap = uniforms.uFoamMap;
      shader.uniforms.uWaveA = uniforms.uWaveA;
      shader.uniforms.uWaveB = uniforms.uWaveB;

      shader.vertexShader =
        `
        #define N_WAVES ${N_WAVES}
        uniform float uTime;
        uniform float uWaveHeight;
        uniform vec2 uOffset;
        uniform vec4 uWindSeaRot;
        uniform vec2 uWindSeaTravel;
        uniform float uWindSeaGain;
        uniform vec4 uWaveA[N_WAVES];
        uniform vec4 uWaveB[N_WAVES];
        const float REF_HEIGHT = ${REF_HEIGHT.toFixed(6)};
        varying float vWaveCrest;
        varying float vJac;
        varying vec3 vWorldPos;
        varying vec2 vSeaUv;
        varying vec3 vWaveSlope;
      ` + shader.vertexShader;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vec2 wp = transformed.xz + uOffset;
        vec2 wpWind = vec2(
          transformed.x * uWindSeaRot.x + transformed.z * uWindSeaRot.y,
          transformed.x * uWindSeaRot.z + transformed.z * uWindSeaRot.w
        ) + uWindSeaTravel;
        float distCam = length(transformed.xz);
        float waveMeshFade = 1.0 - smoothstep(22.0, 105.0, distCam);
        float farAtten = 0.03 + 0.97 * waveMeshFade;
        float chopAtten = 1.0 - smoothstep(24.0, 100.0, distCam) * 0.88;
        float waveScale = clamp(uWaveHeight, 0.05, 3.6) * 0.44 * farAtten;

        vec3 disp = vec3(0.0);
        vec3 tx = vec3(1.0, 0.0, 0.0);
        vec3 tz = vec3(0.0, 0.0, 1.0);
        for (int i = 0; i < N_WAVES; i++) {
          vec2 dRaw = uWaveA[i].xy;
          float k = uWaveA[i].z;
          float cSpd = uWaveA[i].w;
          bool isWind = uWaveB[i].w > 0.5;
          float a = uWaveB[i].x * waveScale * (isWind ? uWindSeaGain : 1.0);
          float st = uWaveB[i].y * chopAtten;
          float ph0 = uWaveB[i].z;

          vec2 d = isWind
            ? vec2(dRaw.x * uWindSeaRot.x - dRaw.y * uWindSeaRot.y, dRaw.x * uWindSeaRot.y + dRaw.y * uWindSeaRot.x)
            : dRaw;
          float ph = isWind
            ? k * dot(dRaw, wpWind) - cSpd * uTime + ph0
            : k * dot(dRaw, wp) - cSpd * uTime + ph0;
          float s = sin(ph);
          float c = cos(ph);
          float qa = st * a;
          disp.xz += d * (qa * c);
          disp.y += a * s;
          float qk = qa * k * s;
          float ak = a * k * c;
          tx += vec3(-qk * d.x * d.x, ak * d.x, -qk * d.x * d.y);
          tz += vec3(-qk * d.x * d.y, ak * d.y, -qk * d.y * d.y);
        }

        transformed += disp;
        vWorldPos = transformed;
        vSeaUv = wp + disp.xz;
        vWaveCrest = mix(0.5, clamp((disp.y / max(0.32, REF_HEIGHT * waveScale)) * 0.52 + 0.5, 0.0, 1.0), waveMeshFade);
        vJac = mix(1.0, tx.x * tz.z - tx.z * tz.x, waveMeshFade);
        vWaveSlope = normalize(mix(vec3(0.0, 1.0, 0.0), normalize(cross(tz, tx)), waveMeshFade));
        `,
      );

      shader.fragmentShader =
        `
        uniform float uTime;
        uniform float uWaveHeight;
        uniform vec2 uWindDir;
        uniform sampler2D uDepthMap;
        uniform vec4 uDepthBounds;
        uniform vec2 uRouteOriginXZ;
        uniform vec2 uRouteRot;
        uniform float uCabinMode;
        uniform float uShoalMix;
        uniform float uSquallMix;
        uniform vec3 uSunDir;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSkyZenith;
        uniform mat4 uBoatInvMatrix;
        uniform vec3 uBoatHull;
        uniform sampler2D uDetailMap;
        uniform sampler2D uFoamMap;
        varying float vWaveCrest;
        varying float vJac;
        varying vec3 vWorldPos;
        varying vec2 vSeaUv;
        varying vec3 vWaveSlope;

        float fresnelF(float c, float f0) {
          return f0 + (1.0 - f0) * pow(clamp(1.0 - c, 0.0, 1.0), 5.0);
        }

        // GGX / Trowbridge-Reitz physical sun glint distribution (WaterThreeJS Ocean.js)
        float dggx(float NoH, float a) {
          float a2 = a * a;
          float d = (NoH * a2 - NoH) * NoH + 1.0;
          return a2 / (3.14159265 * d * d);
        }

        float glslHullHalfWidth(float t, float beam) {
          float tc = clamp(t, 0.001, 0.999);
          float widthFactor = tc < 0.52
            ? pow(max(sin((tc / 0.52) * 1.5707963), 0.0001), 0.76)
            : 1.0 - pow(max((tc - 0.52) / 0.48, 0.0001), 1.75) * 0.34;
          float bowFlare = tc < 0.25 ? (0.25 - tc) * 0.32 : 0.0;
          return (beam * 0.5) * widthFactor * (1.0 + bowFlare);
        }

        float glslHullGunwaleY(float t, float scaleFactor) {
          float tc = clamp(t, 0.0, 1.0);
          float fRise = tc < 0.48 ? pow(max(0.48 - tc, 0.0001), 1.65) * 0.34 : 0.0;
          float sRise = tc > 0.78 ? (tc - 0.78) * 0.22 : 0.0;
          return (0.44 + fRise + sRise) * scaleFactor;
        }
      ` + shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        // Per-pixel dry hull interior exclusion: standalone procedural cabin room or exterior recessed cockpit
        vec3 bPos = (uBoatInvMatrix * vec4(vWorldPos, 1.0)).xyz;
        float bt = bPos.z / max(1.0, uBoatHull.x) + 0.5;
        float hullHw = glslHullHalfWidth(bt, uBoatHull.y);
        if (uCabinMode > 0.5) {
          if (
            abs(bPos.x) < 1.31 &&
            bPos.z > -2.34 &&
            bPos.z < 1.76 &&
            bPos.y < 0.95 &&
            bPos.y > -0.35
          ) {
            discard;
          }
        } else if (
          bt > 0.25 && bt < 0.85 &&
          abs(bPos.x) < hullHw * 0.36 &&
          bPos.y < 0.25 * uBoatHull.z &&
          bPos.y > -0.02 * uBoatHull.z
        ) {
          discard;
        }

        // Dual-scrolling capillary ripple normals + micro-facet sparkle (WaterThreeJS + tides-of-fortune)
        float camDist = length(cameraPosition - vWorldPos);
        float detFade = 1.0 - smoothstep(28.0, 340.0, camDist);
        vec2 windFlow = uWindDir * uTime * 0.014;
        vec2 nUv1 = vSeaUv * 0.075 + windFlow;
        vec2 nUv2 = vSeaUv * 0.165 - windFlow * 1.15 + vec2(uTime * 0.006, -uTime * 0.009);
        vec2 dn = (texture2D(uDetailMap, nUv1).rg - 0.5) * 0.62 + (texture2D(uDetailMap, nUv2).rg - 0.5) * 0.48;
        float rippleStr = (0.17 + 0.12 * clamp(uWaveHeight * 0.42, 0.0, 1.0)) * detFade;
        vec3 Nworld = normalize(vWaveSlope + vec3(dn.x * rippleStr, 0.0, dn.y * rippleStr));

        vec3 Vw = normalize(cameraPosition - vWorldPos);
        vec3 Lw = normalize(uSunDir);
        float sunElev = smoothstep(-0.04, 0.22, Lw.y);
        float rFar = smoothstep(55.0, 620.0, camDist);

        // Deep pelagic cobalt (#0a3f66) -> EMODnet Dalmatian bay turquoise (#46c6c0)
        vec2 dXZ = vWorldPos.xz - uRouteOriginXZ;
        vec2 routeXZ = vec2(
          dXZ.x * uRouteRot.x - dXZ.y * uRouteRot.y,
          dXZ.x * uRouteRot.y + dXZ.y * uRouteRot.x
        );
        vec2 depthUv = (routeXZ - uDepthBounds.xy) * uDepthBounds.zw;
        vec4 dSample = texture2D(uDepthMap, clamp(depthUv, 0.0, 1.0));
        float inMap = step(0.0, depthUv.x) * step(depthUv.x, 1.0) * step(0.0, depthUv.y) * step(depthUv.y, 1.0);
        float hasDepthMap = step(0.25, dSample.b) * inMap;
        float shoreProx = clamp((dSample.b - 0.5) * 2.0, 0.0, 1.0) * hasDepthMap;
        float localShoal = mix(
          uShoalMix,
          clamp((1.0 - dSample.r * 1.45) * 0.65 + dSample.g * 0.55, 0.0, 1.0),
          hasDepthMap
        );

        vec3 deepCobalt = vec3(0.005, 0.049, 0.133);
        vec3 midPelagic = vec3(0.012, 0.175, 0.285);
        vec3 coastalTurquoise = vec3(0.061, 0.545, 0.515);
        vec3 waterCol = mix(deepCobalt, midPelagic, clamp(vWaveCrest * 0.35 + localShoal * 0.72, 0.0, 1.0));
        waterCol = mix(waterCol, coastalTurquoise, smoothstep(0.38, 0.98, localShoal) * 0.85);

        // Back-lit subsurface crest translucency (WaterThreeJS SSS pattern)
        float backLit = pow(max(dot(Vw, -Lw), 0.0), 3.4) * 0.68 + 0.24;
        float crestThin = smoothstep(0.44, 0.96, vWaveCrest) * max(Nworld.y, 0.0);
        vec3 sssCol = mix(vec3(0.025, 0.32, 0.38), vec3(0.095, 0.55, 0.50), localShoal * 0.78);
        waterCol += sssCol * backLit * crestThin * (0.45 + 0.65 * sunElev) * (1.0 - uSquallMix * 0.55);

        // Schlick Fresnel sky reflection with smooth distance normal damping
        vec3 NF = normalize(mix(Nworld, vec3(0.0, 1.0, 0.0), smoothstep(55.0, 420.0, camDist) * 0.92));
        float NdotV = max(dot(NF, Vw), 0.0);
        float fres = fresnelF(NdotV, 0.02);
        vec3 Rw = reflect(-Vw, NF);
        Rw.y = abs(Rw.y);
        vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, clamp(pow(Rw.y, 0.72) * 1.25, 0.0, 1.0));
        skyRefl *= 1.0 - 0.34 * uSquallMix;
        waterCol = mix(waterCol, skyRefl, clamp(fres * 0.82, 0.0, 0.84));

        // GGX physical sun glitter path (WaterThreeJS Ocean.js dggx)
        vec3 Hw = normalize(Lw + Vw);
        float rough = clamp(0.055 + uSquallMix * 0.065 + (1.0 - detFade) * 0.095, 0.03, 0.42);
        float ggxD = dggx(max(dot(Nworld, Hw), 0.0), rough * rough);
        float fh = fresnelF(max(dot(Hw, Vw), 0.0), 0.02);
        float sunNoL = max(dot(vWaveSlope, Lw), 0.0);
        vec3 glint = vec3(1.0, 0.94, 0.82) * ggxD * fh * sunNoL * 2.4 * sunElev * (1.0 - uSquallMix * 0.82);
        waterCol += min(glint, vec3(1.5));

        // Wind-streaked 3-scale layered foam & Jacobian whitecaps (WaterThreeJS + drift)
        vec2 wperp = vec2(-uWindDir.y, uWindDir.x);
        vec2 fflow = uWindDir * uTime * 0.008;
        vec2 sp = vec2(dot(vSeaUv, uWindDir), dot(vSeaUv, wperp) * 2.5);
        float tCoarse = texture2D(uFoamMap, sp * 0.014 + fflow).a;
        float tMid = texture2D(uFoamMap, vSeaUv * 0.044 - fflow * 1.3).g;
        float tFine = texture2D(uFoamMap, vSeaUv * 0.115 + fflow * 0.7).b;
        float foamTex = tCoarse * 0.54 + tMid * 0.32 + tFine * 0.14;

        float seaStorm = clamp((uWaveHeight - 0.55) / 2.2 + uSquallMix * 0.45, 0.0, 1.0);
        float jacThresh = mix(0.28, 0.58, seaStorm);
        float breakE = smoothstep(jacThresh, jacThresh - 0.28, vJac) * (0.20 + 0.65 * seaStorm);
        float crestE = smoothstep(mix(0.86, 0.72, seaStorm), 1.02, vWaveCrest) * (0.22 + 0.55 * seaStorm);

        // Bow collar & trailing hull wake capsule along waterline
        float collarDist = abs(bPos.x) - hullHw;
        float hullCollar = 0.0;
        if (bt > -0.02 && bt < 1.08 && collarDist >= -0.04 && collarDist < 0.58 && abs(bPos.y - 0.08 * uBoatHull.z) < 0.42) {
          float falloff = 1.0 - smoothstep(0.0, 0.58, max(0.0, collarDist));
          float bowBoost = smoothstep(0.38, 0.0, bt) * 0.42 + (bt > 0.78 ? 0.36 : 0.22);
          hullCollar = falloff * bowBoost * (0.45 + 0.55 * tMid);
        }

        float surfWave = 0.5 + 0.5 * sin(shoreProx * 26.0 + uTime * 1.35 + vSeaUv.x * 0.09 + vSeaUv.y * 0.07);
        float shoreCollar = smoothstep(0.62, 0.99, shoreProx) * (0.48 + 0.52 * surfWave);
        float innerLapping = smoothstep(0.84, 1.0, shoreProx) * 0.85;
        float surfFoam = clamp(max(shoreCollar, innerLapping), 0.0, 0.88);

        float foamEnergy = clamp(breakE * 0.92 + crestE * 0.62 + hullCollar * 0.68, 0.0, 0.85);
        float foamThr = 1.0 - foamEnergy * 0.76;
        float foamMask = smoothstep(foamThr - 0.14, foamThr + 0.16, foamTex) * smoothstep(0.04, 0.22, foamEnergy);
        float freshCap = smoothstep(0.66, 0.96, tMid) * smoothstep(0.42, 0.88, breakE + hullCollar * 0.75);
        float totalFoam = clamp(max(max(foamMask, freshCap), surfFoam), 0.0, 0.90);

        float foamLight = 0.56 + 0.44 * max(dot(vWaveSlope, Lw), 0.0);
        vec3 foamCol = mix(vec3(0.88, 0.95, 0.98), vec3(0.68, 0.76, 0.83), uSquallMix * 0.55) * foamLight;
        diffuseColor.rgb = mix(waterCol, foamCol, totalFoam);
        `,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `
        #include <normal_fragment_begin>
        normal = normalize((viewMatrix * vec4(Nworld, 0.0)).xyz);
        `,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <fog_fragment>',
        `
        #include <fog_fragment>
        #ifdef USE_FOG
          float discEdgeFade = smoothstep(24000.0, 31600.0, length(vWorldPos.xz));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, discEdgeFade);
        #endif
        `,
      );
    };
    this.disposables.push(oceanGeo, oceanMat);
    const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
    oceanMesh.receiveShadow = !this.isSoftwareGl;
    oceanMesh.frustumCulled = false;
    scene.add(oceanMesh);
    this.standardOceanMesh = oceanMesh;

    // WebGL2-only Ultra Water tier + startup frame-time benchmark setup
    this.webgl2UltraSupported = isWebGL2UltraWaterSupported(renderer);
    this.oceanPreference = callbacks.initialOceanPreference ?? 'ultra';
    if (this.webgl2UltraSupported && this.oceanPreference !== 'standard') {
      this.ensureUltraOceanCreated();
    }
    if (!this.webgl2UltraSupported) {
      this.autoSelectedTier = 'standard';
      this.benchmarkComplete = true;
      this.activeOceanTier = 'standard';
    } else if (this.oceanPreference === 'auto') {
      // Begin startup frame-time benchmark using Ultra Water so GPU/CPU load is measured live
      this.autoSelectedTier = 'ultra';
      this.activeOceanTier = 'ultra';
      this.benchmarkComplete = false;
      this.benchmarkStartMs = performance.now();
    } else {
      this.autoSelectedTier = this.oceanPreference;
      this.benchmarkComplete = true;
      this.activeOceanTier = resolveOceanTier(this.oceanPreference, this.autoSelectedTier, this.webgl2UltraSupported);
    }
    this.syncOceanTierVisibility();
    this.emitOceanStats(true);

    // Islands, Croatian Dalmatian Coast & Animated Adriatic Traffic Fleet
    const departureHub = HANDCRAFTED_HUBS.find((hub) => hub.id === initialState.passage.fromHubId) ?? HANDCRAFTED_HUBS[0];
    const destinationHub = HANDCRAFTED_HUBS.find((hub) => hub.id === initialState.passage.toHubId) ?? HANDCRAFTED_HUBS[1];
    this.departureHubId = departureHub.id;
    this.destinationHubId = destinationHub.id;
    this.departureIsland = createIslandGroup(
      departureHub.id,
      portRegionForHub(departureHub),
      archetypeForHub(departureHub),
      this.isSoftwareGl,
      false,
      this.textures,
    );
    this.destinationIsland = createIslandGroup(
      destinationHub.id,
      portRegionForHub(destinationHub),
      archetypeForHub(destinationHub),
      this.isSoftwareGl,
      true,
      this.textures,
    );
    scene.add(this.departureIsland.group, this.destinationIsland.group);
    this.traffic = createAdriaticTrafficSystem(this.isSoftwareGl, this.textures);
    scene.add(this.traffic.group);
    this.harbourVisuals = new HarbourVisualsController(scene);
    this.updateCroatiaCoast(initialState, departureHub, destinationHub);

    // Pooled Stern Wake Foam InstancedMesh (42 particles)
    const wakeGeo = new THREE.PlaneGeometry(1.1, 1.1);
    wakeGeo.rotateX(-Math.PI / 2);
    const wakeMat = new THREE.MeshBasicMaterial({
      map: this.textures.wakeRadial,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.disposables.push(wakeGeo, wakeMat);
    this.wakeMesh = new THREE.InstancedMesh(wakeGeo, wakeMat, 42);
    this.wakeMesh.frustumCulled = false;
    scene.add(this.wakeMesh);

    // Pooled Bow Spray Droplets InstancedMesh (32 particles)
    const sprayGeo = new THREE.PlaneGeometry(0.42, 0.42);
    const sprayMat = new THREE.MeshBasicMaterial({
      map: this.textures.wakeRadial,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(sprayGeo, sprayMat);
    this.sprayMesh = new THREE.InstancedMesh(sprayGeo, sprayMat, 32);
    this.sprayMesh.frustumCulled = false;
    scene.add(this.sprayMesh);

    // Pooled Squall Rain InstancedMesh (120 streaks)
    const rainGeo = new THREE.BoxGeometry(0.03, 1.8, 0.03);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0xcbe4f9,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.disposables.push(rainGeo, rainMat);
    this.rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, 120);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;
    for (let i = 0; i < 120; i++) {
      this.rainOffsets[i * 3] = (Math.random() - 0.5) * 36;
      this.rainOffsets[i * 3 + 1] = Math.random() * 18;
      this.rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 36;
    }
    scene.add(this.rainMesh);

    if (!this.isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    this.bindEvents();
    this.startLoop();
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    dom.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('resize', this.onResize);
  }

  private getPinchDistance(): number {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.activePointers.size === 1) {
      this.dragMoved = false;
      this.tapStartX = e.clientX;
      this.tapStartY = e.clientY;
    } else if (this.activePointers.size >= 2) {
      this.dragMoved = true;
      this.pinchLastDist = this.getPinchDistance();
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.activePointers.has(e.pointerId)) {
      const prev = this.activePointers.get(e.pointerId)!;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size >= 2) {
        const dist = this.getPinchDistance();
        if (this.pinchLastDist > 0 && dist > 0) {
          this.adjustZoom((this.pinchLastDist - dist) * 0.045);
        }
        this.pinchLastDist = dist;
        this.dragMoved = true;
        return;
      }

      if (Math.hypot(e.clientX - this.tapStartX, e.clientY - this.tapStartY) > 6) {
        this.dragMoved = true;
      }
      this.panCamera(dx, dy);
      return;
    }

    if (e.pointerType === 'touch') return;

    if (e.target !== this.renderer.domElement) {
      this.callbacks.onHover3D(null, e.clientX, e.clientY);
      return;
    }

    const now = performance.now();
    if (now - this.lastHoverCheck < 55) return;
    this.lastHoverCheck = now;

    const hit = this.raycastInteractables(e.clientX, e.clientY);
    if (hit) {
      this.renderer.domElement.style.cursor = 'pointer';
      this.callbacks.onHover3D(hit.label, e.clientX, e.clientY);
    } else {
      this.renderer.domElement.style.cursor = 'grab';
      this.callbacks.onHover3D(null, e.clientX, e.clientY);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    const wasSingleActive = this.activePointers.size === 1 && this.activePointers.has(e.pointerId);
    if (wasSingleActive && !this.dragMoved) {
      const hit = this.raycastInteractables(e.clientX, e.clientY);
      if (hit) {
        this.callbacks.onInteract3D(hit.action);
      }
    }
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.pinchLastDist = 0;
    }
  };

  private onWheel = (e: WheelEvent): void => {
    const mode = this.callbacks.getCameraMode();
    if (mode === 'third-person') {
      this.orbitDist = THREE.MathUtils.clamp(this.orbitDist + e.deltaY * 0.012, 7.5, 36);
    } else if (mode === 'free-fly') {
      const factor = Math.exp(-e.deltaY * 0.0012);
      this.freeCamSpeedMs = THREE.MathUtils.clamp(this.freeCamSpeedMs * factor, 8, 800);
    }
  };

  public adjustZoom(delta: number): void {
    this.orbitDist = THREE.MathUtils.clamp(this.orbitDist + delta, 7.5, 36);
  }

  public panCamera(dx: number, dy: number): void {
    const mode = this.callbacks.getCameraMode();
    if (mode === 'third-person') {
      this.orbitYaw -= dx * 0.0065;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.005, 0.08, 1.15);
    } else if (mode === 'free-fly') {
      this.freeCamYaw -= dx * 0.005;
      this.freeCamPitch = THREE.MathUtils.clamp(this.freeCamPitch - dy * 0.004, -1.45, 1.45);
    } else {
      this.fpLookYaw = THREE.MathUtils.clamp(this.fpLookYaw - dx * 0.005, -1.65, 1.65);
      this.fpLookPitch = THREE.MathUtils.clamp(this.fpLookPitch - dy * 0.004, -0.55, 0.65);
    }
  }

  public setFreeCameraPose(
    x: number,
    y: number,
    z: number,
    lookX?: number,
    lookY?: number,
    lookZ?: number,
  ): void {
    this.freeCamPoseExplicit = true;
    this.freeCamPos.set(x, Math.max(0.6, y), z);
    if (
      typeof lookX === 'number' &&
      typeof lookY === 'number' &&
      typeof lookZ === 'number'
    ) {
      const dx = lookX - this.freeCamPos.x;
      const dy = lookY - this.freeCamPos.y;
      const dz = lookZ - this.freeCamPos.z;
      const len = Math.max(1e-5, Math.hypot(dx, dy, dz));
      this.freeCamPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dy / len, -0.999, 0.999)), -1.45, 1.45);
      this.freeCamYaw = Math.atan2(-dx, -dz);
    }
    _freeCamEuler.set(this.freeCamPitch, this.freeCamYaw, 0, 'YXZ');
    this.camera.position.copy(this.freeCamPos);
    this.camera.quaternion.setFromEuler(_freeCamEuler);
    this.camPosCurrent.copy(this.freeCamPos);
    this.renderer.render(this.scene, this.camera);
  }

  public setFreeCameraAtGeo(
    lon: number,
    lat: number,
    altM: number,
    lookLon?: number,
    lookLat?: number,
    lookAltM?: number,
  ): boolean {
    if (!this.croatiaCoast || !this.croatiaRouteFrame) return false;
    this.croatiaCoast.group.updateMatrixWorld(true);
    const pt = croatiaPointToScene(
      { lon, lat },
      this.croatiaRouteFrame,
      0,
      0,
      CROATIA_NM_TO_WORLD_M,
    );
    const worldPos = new THREE.Vector3(pt.x, Math.max(0.6, altM), pt.z).applyMatrix4(
      this.croatiaCoast.group.matrixWorld,
    );
    if (
      typeof lookLon === 'number' &&
      typeof lookLat === 'number' &&
      typeof lookAltM === 'number'
    ) {
      const lpt = croatiaPointToScene(
        { lon: lookLon, lat: lookLat },
        this.croatiaRouteFrame,
        0,
        0,
        CROATIA_NM_TO_WORLD_M,
      );
      const worldLook = new THREE.Vector3(lpt.x, lookAltM, lpt.z).applyMatrix4(
        this.croatiaCoast.group.matrixWorld,
      );
      this.setFreeCameraPose(
        worldPos.x,
        worldPos.y,
        worldPos.z,
        worldLook.x,
        worldLook.y,
        worldLook.z,
      );
    } else {
      this.setFreeCameraPose(worldPos.x, worldPos.y, worldPos.z);
    }
    return true;
  }

  public getFreeCameraPose(): {
    x: number;
    y: number;
    z: number;
    yawRad: number;
    pitchRad: number;
    speedMs: number;
  } {
    return {
      x: this.freeCamPos.x,
      y: this.freeCamPos.y,
      z: this.freeCamPos.z,
      yawRad: this.freeCamYaw,
      pitchRad: this.freeCamPitch,
      speedMs: this.freeCamSpeedMs,
    };
  }

  public setOrbitAngles(yawRad: number, pitchRad: number, dist?: number, snap = true): void {
    this.orbitYaw = yawRad;
    this.orbitPitch = THREE.MathUtils.clamp(pitchRad, 0.06, 1.15);
    if (typeof dist === 'number') {
      this.orbitDist = THREE.MathUtils.clamp(dist, 7.5, 36);
    }
    if (snap) {
      const state = this.callbacks.getState();
      const hRad = (state.headingDeg * Math.PI) / 180;
      const totalYaw = -hRad + this.orbitYaw;
      const distScale = Math.max(1.0, this.boat.hullScaleFactor * 0.92);
      const camDist = this.orbitDist * distScale;
      const horiz = Math.cos(this.orbitPitch) * camDist;
      const vert = Math.sin(this.orbitPitch) * camDist + 1.9;
      this.camPosCurrent.set(Math.sin(totalYaw) * horiz, vert, Math.cos(totalYaw) * horiz);
      this.camLookCurrent.set(0, 2.55 * Math.max(1.0, this.boat.hullScaleFactor * 0.85), 0);
      this.camera.position.copy(this.camPosCurrent);
      this.camera.lookAt(this.camLookCurrent);
    }
  }

  private onResize = (): void => {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.render(this.scene, this.camera);
  };

  private computeWorldOffsetXZ(state: SimulationState, out: { x: number; z: number }): void {
    const rf = this.croatiaRouteFrame;
    if (rf && isCroatiaPassage(state.passage.fromHubId, state.passage.toHubId)) {
      const nmToM = CROATIA_NM_TO_WORLD_M;
      out.x = (state.passage.xNm * rf.forward.east + state.passage.zNm * rf.left.east) * nmToM;
      out.z = -(state.passage.xNm * rf.forward.north + state.passage.zNm * rf.left.north) * nmToM;
      return;
    }
    out.x = state.passage.xNm * PASSAGE_NM_TO_WORLD_M;
    out.z = state.passage.zNm * PASSAGE_NM_TO_WORLD_M;
  }

  private isObjectVisible(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  private raycastInteractables(clientX: number, clientY: number): { action: InteractiveAction; label: string } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return null;
    }
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    const meshes = this.boat.interactables
      .map((i) => i.mesh)
      .filter((m) => this.isObjectVisible(m));
    if (meshes.length === 0) return null;
    const hits = this.raycaster.intersectObjects(meshes, true);
    if (hits.length === 0) return null;

    let obj: THREE.Object3D | null = hits[0].object;
    while (obj) {
      if (obj.userData.interactiveAction) {
        return {
          action: obj.userData.interactiveAction as InteractiveAction,
          label: String(obj.userData.interactiveLabel || 'Switch'),
        };
      }
      obj = obj.parent;
    }
    return null;
  }

  private swapBoatIfNeeded(state: SimulationState): void {
    if (
      state.boatId === this.currentBoatId &&
      state.exteriorModelId === this.currentExteriorModelId
    ) {
      return;
    }
    this.scene.remove(this.boat.root);
    this.boat.dispose();
    this.currentBoatId = state.boatId;
    this.currentExteriorModelId = state.exteriorModelId;
    this.boat = buildSailboatModel(
      this.currentBoatId,
      this.textures,
      this.isSoftwareGl,
      this.currentExteriorModelId,
    );
    this.boat.setViewMode(
      this.callbacks.getScreenState() === 'playing' ? this.callbacks.getCameraMode() : 'third-person',
    );
    this.scene.add(this.boat.root);
  }

  private updateEnvironment(state: SimulationState): void {
    const departureHub = HANDCRAFTED_HUBS.find((hub) => hub.id === state.passage.fromHubId) ?? HANDCRAFTED_HUBS[0];
    if (departureHub.id !== this.departureHubId) {
      const nextIsland = createIslandGroup(
        departureHub.id,
        portRegionForHub(departureHub),
        archetypeForHub(departureHub),
        this.isSoftwareGl,
        false,
        this.textures,
      );
      this.scene.add(nextIsland.group);
      this.scene.remove(this.departureIsland.group);
      this.departureIsland.dispose();
      this.departureIsland = nextIsland;
      this.departureHubId = departureHub.id;
    }
    const destinationHub = HANDCRAFTED_HUBS.find((hub) => hub.id === state.passage.toHubId) ?? HANDCRAFTED_HUBS[1];
    if (destinationHub.id !== this.destinationHubId) {
      const nextIsland = createIslandGroup(
        destinationHub.id,
        portRegionForHub(destinationHub),
        archetypeForHub(destinationHub),
        this.isSoftwareGl,
        true,
        this.textures,
      );
      this.scene.add(nextIsland.group);
      this.scene.remove(this.destinationIsland.group);
      this.destinationIsland.dispose();
      this.destinationIsland = nextIsland;
      this.destinationHubId = destinationHub.id;
    }
    this.updateCroatiaCoast(state, departureHub, destinationHub);

    const tod = state.weather.timeOfDayHours;
    // Solar elevation angle: peaks at 12:30 (~62°), drops below horizon at night
    const sunArc = Math.sin(((tod - 5.5) / 13) * Math.PI);
    const daylight = Math.max(0, sunArc);
    const squallMix = state.weather.cloudCover;

    // Update Sky.js sun vector & atmospheric scattering
    const elevationDeg = sunArc >= 0 ? THREE.MathUtils.lerp(1, 62, sunArc) : THREE.MathUtils.lerp(-8, 1, sunArc + 1);
    const phi = THREE.MathUtils.degToRad(90 - Math.max(-4, elevationDeg));
    const azimuthDeg = 120 + (tod / 24) * 160;
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    _v1.setFromSphericalCoords(1, phi, theta);

    const goldenHour = daylight > 0.01 && daylight < 0.48 ? 1 - daylight / 0.48 : 0;
    const skyUniforms = this.sky.material.uniforms;
    skyUniforms['sunPosition'].value.copy(_v1);
    skyUniforms['turbidity'].value = THREE.MathUtils.lerp(0.85, 8.5, squallMix) + goldenHour * 1.6;
    skyUniforms['rayleigh'].value = THREE.MathUtils.lerp(2.45, 0.55, squallMix);
    skyUniforms['mieCoefficient'].value = THREE.MathUtils.lerp(0.00045, 0.005, squallMix) + goldenHour * 0.0014;
    skyUniforms['mieDirectionalG'].value = 0.82;

    // Toggle Sky vs Starfield at night + update Sky.js volumetric clouds
    const nightWeight = THREE.MathUtils.clamp((0.22 - daylight) / 0.22, 0, 1);
    this.sky.visible = nightWeight < 0.96;
    this.starfield.material.opacity = nightWeight * (1 - squallMix * 0.85) * 0.9;
    skyUniforms['cloudCoverage'].value = THREE.MathUtils.lerp(0.56, 0.84, squallMix);
    skyUniforms['cloudDensity'].value = THREE.MathUtils.lerp(0.80, 0.88, squallMix);
    skyUniforms['cloudElevation'].value = THREE.MathUtils.lerp(0.44, 0.60, squallMix);
    skyUniforms['time'].value = this.elapsedSec;

    // Dalmatian light & crisp aerial perspective: bleached summer noon + warm low-sun stone glow
    _skyColor.copy(_tradeFog).lerp(_goldenFog, goldenHour * 0.72).lerp(_squallFog, squallMix * 0.92);
    if (daylight < 0.35) {
      _skyColor.lerp(_nightFog, (0.35 - daylight) * 2.5);
    }
    (this.scene.background as THREE.Color).copy(_skyColor);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(_skyColor);
      this.scene.fog.density = isCroatiaPassage(state.passage.fromHubId, state.passage.toHubId)
        ? 0.000018 + goldenHour * 0.000028 + squallMix * 0.0012
        : 0.00014 + goldenHour * 0.00012 + squallMix * 0.0022;
    }

    _sunColor.copy(_tradeSun).lerp(_sunsetSun, goldenHour * 0.92).lerp(_squallSun, squallMix);
    this.sunLight.color.copy(_sunColor);
    this.sunLight.position.copy(_v1).multiplyScalar(90);
    this.sunLight.intensity = (0.55 + daylight * 2.45) * (1 - squallMix * 0.48);
    this.hemiLight.intensity = 0.52 + daylight * 0.68;
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(
      0.62 + goldenHour * 0.05,
      0.44,
      squallMix * 0.65 + nightWeight * 0.35,
    );

    // Ocean wave uniforms + EMODnet bathymetry depth map + boat hull exclusion
    const isCroatia = this.croatiaCoast !== null;
    this.computeWorldOffsetXZ(state, this.worldOffsetOut);
    const worldOffsetX = this.worldOffsetOut.x;
    const worldOffsetZ = this.worldOffsetOut.z;
    const shoalMix = THREE.MathUtils.clamp(1 - (state.passage.depthM - 4) / 36, 0, 1);
    const windRad = THREE.MathUtils.degToRad(state.weather.trueWindDirDeg);
    this.oceanUniforms.uTime.value = this.elapsedSec;
    this.oceanUniforms.uWaveHeight.value = state.weather.waveHeightM;
    this.oceanUniforms.uOffset.value.set(worldOffsetX, worldOffsetZ);
    // Downwind flow direction (wind blowing FROM trueWindDirDeg travels TOWARD (-sin, +cos) in +X East / +Z South)
    this.oceanUniforms.uWindDir.value.set(-Math.sin(windRad), Math.cos(windRad));
    this.oceanUniforms.uWindSeaRot.value.set(
      this.windSeaState.windSeaCos,
      this.windSeaState.windSeaSin,
      -this.windSeaState.windSeaSin,
      this.windSeaState.windSeaCos,
    );
    this.oceanUniforms.uWindSeaTravel.value.set(
      this.windSeaState.windSeaTravelU,
      this.windSeaState.windSeaTravelV,
    );
    this.oceanUniforms.uWindSeaGain.value = this.windSeaState.windSeaGain;
    this.oceanUniforms.uRouteOriginXZ.value.set(
      isCroatia ? -worldOffsetX : 0,
      isCroatia ? -worldOffsetZ : 0,
    );
    this.oceanUniforms.uRouteRot.value.set(
      isCroatia && this.croatiaRouteFrame ? this.croatiaRouteFrame.forward.east : 1,
      isCroatia && this.croatiaRouteFrame ? this.croatiaRouteFrame.forward.north : 0,
    );
    this.oceanUniforms.uCabinMode.value =
      this.callbacks.getScreenState() === 'playing' &&
      this.callbacks.getCameraMode() === 'first-person-cabin'
        ? 1
        : 0;
    this.oceanUniforms.uShoalMix.value = shoalMix;
    this.oceanUniforms.uSquallMix.value = squallMix;
    this.oceanUniforms.uSunDir.value.copy(_v1).normalize();
    this.oceanUniforms.uSkyHorizon.value.copy(_skyColor);
    _skyZenithColor
      .copy(_tradeZenith)
      .lerp(_goldenZenith, goldenHour * 0.55)
      .lerp(_squallZenith, squallMix * 0.92);
    if (daylight < 0.35) {
      _skyZenithColor.lerp(_nightZenith, (0.35 - daylight) * 2.5);
    }
    this.oceanUniforms.uSkyZenith.value.copy(_skyZenithColor);

    this.boat.hullPivot.updateMatrixWorld(true);
    _invBoatMat.copy(this.boat.hullPivot.matrixWorld).invert();
    this.oceanUniforms.uBoatInvMatrix.value.copy(_invBoatMat);
    this.oceanUniforms.uBoatHull.value.set(
      this.boat.hullLengthM,
      this.boat.hullBeamM,
      this.boat.hullScaleFactor,
    );

    // Position Departure & Destination Islands + Distant Channel Vessels
    const nmToM = PASSAGE_NM_TO_WORLD_M;
    const departureArchetype = archetypeForHub(departureHub);
    const destinationArchetype = archetypeForHub(destinationHub);
    const depOffset = islandApproachOffsetM(
      departureHub.id,
      portRegionForHub(departureHub),
      departureArchetype,
    );
    const destOffset = islandApproachOffsetM(
      destinationHub.id,
      portRegionForHub(destinationHub),
      destinationArchetype,
    );
    const depX = -state.passage.xNm * nmToM - depOffset;
    const depZ = -state.passage.zNm * nmToM;
    this.departureIsland.group.position.set(depX, 0, depZ);
    if (!this.croatiaCoast) this.departureIsland.updateLod(this.camera.position);
    else this.departureIsland.group.visible = false;

    const destX = (state.passage.totalDistanceNm - state.passage.xNm) * nmToM + destOffset;
    const destZ = -state.passage.zNm * nmToM;
    this.destinationIsland.group.position.set(destX, 0, destZ);
    if (!this.croatiaCoast) this.destinationIsland.updateLod(this.camera.position);
    else this.destinationIsland.group.visible = false;

    if (this.croatiaCoast) {
      this.croatiaCoast.group.position.set(-worldOffsetX, 0, -worldOffsetZ);
      this.croatiaCoast.update(this.elapsedSec);
      this.croatiaCoast.updateLod(this.camera.position);
    }

    this.traffic.configureRoute(
      `${departureHub.id}:${destinationHub.id}:${state.passage.totalDistanceNm}`,
      this.croatiaRouteFrame,
      state.passage.totalDistanceNm,
      state.passage.xNm,
      state.passage.zNm,
    );
  }

  private updateCroatiaCoast(
    state: SimulationState,
    departureHub: (typeof HANDCRAFTED_HUBS)[number],
    destinationHub: (typeof HANDCRAFTED_HUBS)[number],
  ): void {
    const enabled = isCroatiaPassage(departureHub.id, destinationHub.id);
    const routeKey = enabled
      ? `${departureHub.id}:${destinationHub.id}:${state.passage.totalDistanceNm}`
      : '';
    const routeAnchorX = state.passage.xNm * CROATIA_NM_TO_WORLD_M;
    const routeAnchorZ = -state.passage.zNm * CROATIA_NM_TO_WORLD_M;
    const routeChanged = routeKey !== this.croatiaCoastRouteKey;
    const driftExceeded =
      enabled &&
      !routeChanged &&
      this.croatiaCoast !== null &&
      Math.hypot(
        routeAnchorX - this.croatiaRebuildCenterX,
        routeAnchorZ - this.croatiaRebuildCenterZ,
      ) > 3 * CROATIA_NM_TO_WORLD_M;

    if (routeChanged || driftExceeded) {
      if (this.croatiaCoast) {
        this.scene.remove(this.croatiaCoast.group);
        this.croatiaCoast.dispose();
        this.croatiaCoast = null;
      }
      if (routeChanged) {
        this.croatiaRouteFrame = null;
      }
      this.routeDepthMap.texture.dispose();
      this.croatiaCoastRouteKey = routeKey;
      if (enabled) {
        const frame =
          this.croatiaRouteFrame ??
          createCroatiaRouteFrame(
            departureHub,
            destinationHub,
            state.passage.totalDistanceNm,
          );
        this.croatiaRouteFrame = frame;
        this.croatiaRebuildCenterX = routeAnchorX;
        this.croatiaRebuildCenterZ = routeAnchorZ;
        this.croatiaCoast = createCroatiaLand(
          departureHub,
          destinationHub,
          state.passage.totalDistanceNm,
          this.isSoftwareGl,
          this.textures,
          routeAnchorX,
          routeAnchorZ,
        );
        this.croatiaCoast.group.rotation.y = Math.atan2(frame.forward.north, frame.forward.east);
        this.scene.add(this.croatiaCoast.group);
        this.routeDepthMap = createCroatiaRouteDepthTexture(
          departureHub,
          destinationHub,
          state.passage.totalDistanceNm,
          CROATIA_NM_TO_WORLD_M,
          routeAnchorX,
          routeAnchorZ,
          13500,
        );
      } else {
        this.routeDepthMap = createFallbackDepthTexture();
      }
      this.oceanUniforms.uDepthMap.value = this.routeDepthMap.texture;
      this.oceanUniforms.uDepthBounds.value.copy(this.routeDepthMap.bounds);
    }
    const hideProceduralIslands = this.croatiaCoast !== null;
    this.departureIsland.group.visible = !hideProceduralIslands;
    this.destinationIsland.group.visible = !hideProceduralIslands;
    if (this.croatiaCoast) {
      this.computeWorldOffsetXZ(state, this.worldOffsetOut);
      this.croatiaCoast.group.position.set(
        -this.worldOffsetOut.x,
        0,
        -this.worldOffsetOut.z,
      );
    }
  }

  private updateParticles(state: SimulationState, dt: number): void {
    const hRad = (state.headingDeg * Math.PI) / 180;
    const sternDist = this.boat.deckLengthM * 0.49;

    // 1. Stern Kelvin Wake & Prop-Wash Foam
    const propWashActive = Boolean(state.engine?.running && Math.abs(state.engine.throttlePct) >= 4);
    const wakeEmitProb = propWashActive ? 0.85 : state.boatSpeedKts > 0.9 ? 0.56 : 0;
    if (wakeEmitProb > 0 && Math.random() < wakeEmitProb) {
      const idx = this.wakeIndex % 42;
      this.wakeIndex++;
      this.wakePos[idx * 3] = -Math.sin(hRad) * sternDist + (Math.random() - 0.5) * 0.45;
      this.wakePos[idx * 3 + 1] = 0.08;
      this.wakePos[idx * 3 + 2] = Math.cos(hRad) * sternDist + (Math.random() - 0.5) * 0.45;
      this.wakeLife[idx] = 1.0;
    }

    const driftSpeed =
      state.surgeVelMs < -0.15
        ? -Math.max(0.8, Math.abs(state.surgeVelMs))
        : Math.max(propWashActive ? 1.4 : 0, state.boatSpeedKts * 0.514444);
    const waveScale = THREE.MathUtils.clamp(state.weather.waveHeightM, 0.05, 3.6) * 0.44;
    const wakeScaleBase = Math.max(0.45, this.boat.hullBeamM * 0.25);
    this.computeWorldOffsetXZ(state, this.worldOffsetOut);
    const offX = this.worldOffsetOut.x;
    const offZ = this.worldOffsetOut.z;
    for (let i = 0; i < 42; i++) {
      if (this.wakeLife[i] > 0) {
        this.wakeLife[i] = Math.max(0, this.wakeLife[i] - dt * 0.52);
        this.wakePos[i * 3] -= Math.sin(hRad) * driftSpeed * dt;
        this.wakePos[i * 3 + 2] += Math.cos(hRad) * driftSpeed * dt;
        const wx = this.wakePos[i * 3];
        const wz = this.wakePos[i * 3 + 2];
        const wy =
          sampleSpectralHeight(wx, wz, offX, offZ, this.elapsedSec, waveScale, this.windSeaState) + 0.07;
        const s = (1.1 - this.wakeLife[i] * 0.55) * wakeScaleBase;
        _mat4.makeTranslation(wx, wy, wz);
        _mat4.scale(_v1.set(s * this.wakeLife[i], 1, s * this.wakeLife[i]));
      } else {
        _mat4.makeScale(0, 0, 0);
      }
      this.wakeMesh.setMatrixAt(i, _mat4);
    }
    this.wakeMesh.instanceMatrix.needsUpdate = true;

    // 2. Animated Bow Spray Plumes (kicks out from bow stem when speed > 3.2 kts or choppy waves)
    const bowDist = this.boat.deckLengthM * 0.47;
    const sprayRate = (state.boatSpeedKts / 6.5) * (0.4 + state.weather.waveHeightM * 0.35);
    if (state.boatSpeedKts > 3.2 && Math.random() < Math.min(0.75, sprayRate * 0.38)) {
      const idx = this.sprayIndex % 32;
      this.sprayIndex++;
      const side = Math.random() < 0.5 ? -1 : 1;
      const bowX = Math.sin(hRad) * bowDist;
      const bowZ = -Math.cos(hRad) * bowDist;
      const latX = Math.cos(hRad) * side;
      const latZ = Math.sin(hRad) * side;
      this.sprayPos[idx * 3] = bowX + latX * 0.25;
      this.sprayPos[idx * 3 + 1] = 0.35;
      this.sprayPos[idx * 3 + 2] = bowZ + latZ * 0.25;
      this.sprayVel[idx * 3] = latX * (1.2 + Math.random() * 1.1) - Math.sin(hRad) * 1.4;
      this.sprayVel[idx * 3 + 1] = 1.6 + Math.random() * 1.5;
      this.sprayVel[idx * 3 + 2] = latZ * (1.2 + Math.random() * 1.1) + Math.cos(hRad) * 1.4;
      this.sprayLife[idx] = 1.0;
    }

    for (let i = 0; i < 32; i++) {
      if (this.sprayLife[i] > 0) {
        this.sprayLife[i] = Math.max(0, this.sprayLife[i] - dt * 1.35);
        this.sprayVel[i * 3 + 1] -= 5.8 * dt;
        this.sprayPos[i * 3] += this.sprayVel[i * 3] * dt;
        this.sprayPos[i * 3 + 1] += this.sprayVel[i * 3 + 1] * dt;
        this.sprayPos[i * 3 + 2] += this.sprayVel[i * 3 + 2] * dt;
        const sc = (0.4 + (1 - this.sprayLife[i]) * 1.1) * this.sprayLife[i];
        _mat4.makeTranslation(this.sprayPos[i * 3], Math.max(0.05, this.sprayPos[i * 3 + 1]), this.sprayPos[i * 3 + 2]);
        _mat4.scale(_v1.set(sc, sc, sc));
      } else {
        _mat4.makeScale(0, 0, 0);
      }
      this.sprayMesh.setMatrixAt(i, _mat4);
    }
    this.sprayMesh.instanceMatrix.needsUpdate = true;

    // 3. Rain particles during squall (excluded over enclosed cabin coachroof so rain never falls indoors)
    const raining = state.weather.rainIntensity > 0.15;
    this.rainMesh.visible = raining;
    if (raining) {
      const cosH = Math.cos(hRad);
      const sinH = Math.sin(hRad);
      const cb = this.boat.cabinRoofBounds;
      for (let i = 0; i < 120; i++) {
        this.rainOffsets[i * 3 + 1] -= dt * 26;
        this.rainOffsets[i * 3] -= dt * 6;
        if (this.rainOffsets[i * 3 + 1] < 0) {
          this.rainOffsets[i * 3 + 1] = 16 + Math.random() * 4;
          this.rainOffsets[i * 3] = (Math.random() - 0.5) * 34;
        }
        const rx = this.rainOffsets[i * 3];
        const ry = this.rainOffsets[i * 3 + 1];
        const rz = this.rainOffsets[i * 3 + 2];
        // Transform rain drop into boat local XZ (inverse of rotation.y = -hRad)
        const lx = rx * cosH + rz * sinH;
        const lz = -rx * sinH + rz * cosH;
        const overCabin =
          lx > cb.minX - 0.35 &&
          lx < cb.maxX + 0.35 &&
          lz > cb.minZ - 0.35 &&
          lz < cb.maxZ + 0.45 &&
          ry < 2.8;
        if (overCabin) {
          _mat4.makeScale(0, 0, 0);
        } else {
          _mat4.makeTranslation(rx, ry, rz);
        }
        this.rainMesh.setMatrixAt(i, _mat4);
      }
      this.rainMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public setCabinStation(station: CabinStation): void {
    this.cabinStation = station;
    this.fpLookYaw = 0;
    this.fpLookPitch = 0;
  }

  private updateCamera(camDt: number, state: SimulationState): void {
    const screen = this.callbacks.getScreenState();
    const mode = this.callbacks.getCameraMode();
    this.boat.setViewMode(screen === 'playing' ? mode : 'third-person');
    const camKey = `${screen}:${mode}`;
    const modeChanged = camKey !== this.lastCamKey;
    if (modeChanged) {
      this.lastCamKey = camKey;
      if (mode === 'free-fly') {
        if (!this.freeCamPoseExplicit) {
          this.freeCamPos.copy(this.camera.position);
          _freeCamEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
          this.freeCamYaw = _freeCamEuler.y;
          this.freeCamPitch = THREE.MathUtils.clamp(_freeCamEuler.x, -1.45, 1.45);
        }
      } else {
        this.freeCamPoseExplicit = false;
      }
      if (mode !== 'third-person') {
        this.fpLookYaw = 0;
        this.fpLookPitch = 0;
      }
      if (mode !== 'first-person-cabin') {
        this.cabinStation = 'companionway';
      }
    }

    // Smooth exponential damping for cabin station walks; instant snap on 1st-person view toggle
    const dampAlpha = modeChanged ? 1.0 : 1 - Math.exp(-8.5 * camDt);
    const fpDampAlpha = modeChanged && mode !== 'third-person' ? 1.0 : 1 - Math.exp(-9.0 * camDt);

    // Natural human cockpit peripheral FOV in 1st-person helm/cabin vs 54° 3rd-person chase & free-fly
    const targetFov =
      screen === 'playing' && mode === 'first-person-helm'
        ? 64
        : screen === 'playing' && mode === 'first-person-cabin'
          ? 60
          : 54;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, dampAlpha);
      if (Math.abs(this.camera.fov - targetFov) <= 0.08) {
        this.camera.fov = targetFov;
      }
      this.camera.updateProjectionMatrix();
    }

    if (screen === 'title') {
      const angle = 0.38 + Math.sin(this.elapsedSec * 0.18) * 0.25;
      const dist = 12.5 + this.boat.deckLengthM * 0.72;
      _v1.set(-Math.sin(angle) * dist, 4.4, Math.cos(angle) * dist);
      _v2.set(-2.2, 2.5, 0);
      this.camPosCurrent.lerp(_v1, dampAlpha);
      this.camLookCurrent.lerp(_v2, dampAlpha);
      this.camera.position.copy(this.camPosCurrent);
      this.camera.lookAt(this.camLookCurrent);
      return;
    }

    if (mode === 'free-fly') {
      const input = this.callbacks.getFreeCamInput?.() ?? {
        forward: 0,
        right: 0,
        up: 0,
        boost: false,
      };
      const speed = this.freeCamSpeedMs * (input.boost ? 4.0 : 1.0);
      const moveDt = this.isSoftwareGl ? Math.min(camDt, 0.12) : camDt;
      if (input.forward !== 0 || input.right !== 0 || input.up !== 0) {
        _freeCamEuler.set(this.freeCamPitch, this.freeCamYaw, 0, 'YXZ');
        _v1.set(0, 0, -1).applyEuler(_freeCamEuler);
        _v2.set(Math.cos(this.freeCamYaw), 0, -Math.sin(this.freeCamYaw));
        this.freeCamPos.addScaledVector(_v1, input.forward * speed * moveDt);
        this.freeCamPos.addScaledVector(_v2, input.right * speed * moveDt);
        this.freeCamPos.y += input.up * speed * moveDt;
        if (this.freeCamPos.y < 0.6) this.freeCamPos.y = 0.6;
      }
      _freeCamEuler.set(this.freeCamPitch, this.freeCamYaw, 0, 'YXZ');
      this.camera.position.copy(this.freeCamPos);
      this.camera.quaternion.setFromEuler(_freeCamEuler);
      this.camPosCurrent.copy(this.freeCamPos);
      return;
    }

    if (mode === 'first-person-helm' || mode === 'first-person-cabin') {
      this.boat.root.updateMatrixWorld(true);
      const stationPose =
        mode === 'first-person-cabin'
          ? this.boat.cabinStations[this.cabinStation] ?? this.boat.cabinStations.companionway
          : null;
      const baseEye = stationPose ? stationPose.eye : this.boat.helmEyeLocal;
      const baseLook = stationPose ? stationPose.look : this.boat.helmLookLocal;
      const windwardSign = mode === 'first-person-helm' ? -Math.sign(state.boomSide || 1) : 1;
      const eyeLocal = _v4.set(baseEye.x * windwardSign, baseEye.y, baseEye.z);
      const baseLookLocal = _v5.set(baseLook.x * windwardSign, baseLook.y, baseLook.z);

      _v1.copy(eyeLocal).applyMatrix4(this.boat.hullPivot.matrixWorld);
      // Apply 1st-person look offset relative to boat local axes
      _v3.copy(baseLookLocal).sub(eyeLocal);
      const cosY = Math.cos(this.fpLookYaw);
      const sinY = Math.sin(this.fpLookYaw);
      const rotX = _v3.x * cosY - _v3.z * sinY;
      const rotZ = _v3.x * sinY + _v3.z * cosY;
      _v3.set(rotX, _v3.y + this.fpLookPitch * _v3.length() * 0.65, rotZ).add(eyeLocal);
      _v2.copy(_v3).applyMatrix4(this.boat.hullPivot.matrixWorld);

      this.camPosCurrent.lerp(_v1, fpDampAlpha);
      this.camLookCurrent.lerp(_v2, fpDampAlpha);
      this.camera.position.copy(this.camPosCurrent);
      this.camera.lookAt(this.camLookCurrent);
      return;
    }

    // 3rd-person orbit chase camera behind stern quarter (framed cleanly so full masthead & hull sit in viewport)
    const hRad = (state.headingDeg * Math.PI) / 180;
    const totalYaw = -hRad + this.orbitYaw;
    const distScale = Math.max(1.0, this.boat.hullScaleFactor * 0.92);
    const camDist = this.orbitDist * distScale;
    const horiz = Math.cos(this.orbitPitch) * camDist;
    const vert = Math.sin(this.orbitPitch) * camDist + 1.9;
    _v1.set(Math.sin(totalYaw) * horiz, vert, Math.cos(totalYaw) * horiz);
    _v2.set(0, 2.55 * Math.max(1.0, this.boat.hullScaleFactor * 0.85), 0);
    this.camPosCurrent.lerp(_v1, dampAlpha);
    this.camLookCurrent.lerp(_v2, dampAlpha);
    this.camera.position.copy(this.camPosCurrent);
    this.camera.lookAt(this.camLookCurrent);
  }

  private ensureUltraOceanCreated(): boolean {
    if (this.ultraOcean) return true;
    if (!this.webgl2UltraSupported) return false;
    try {
      this.ultraOcean = new UltraWaterOcean(this.renderer, this.isSoftwareGl);
      this.scene.add(this.ultraOcean.mesh);
      return true;
    } catch (err) {
      console.warn('Ultra Water initialization failed, falling back to Standard ocean:', err);
      this.webgl2UltraSupported = false;
      this.ultraOcean = null;
      return false;
    }
  }

  private syncOceanTierVisibility(): void {
    const useUltra = this.activeOceanTier === 'ultra' && Boolean(this.ultraOcean);
    this.standardOceanMesh.visible = !useUltra;
    if (this.ultraOcean) {
      this.ultraOcean.mesh.visible = useUltra;
    }
  }

  public setOceanPreference(preference: OceanQualityPreference): void {
    this.oceanPreference = preference;
    if (preference === 'ultra' && this.webgl2UltraSupported) {
      this.ensureUltraOceanCreated();
    }
    if (preference === 'auto' && !this.benchmarkComplete && this.webgl2UltraSupported) {
      this.ensureUltraOceanCreated();
      this.autoSelectedTier = 'ultra';
    }
    this.activeOceanTier = resolveOceanTier(
      this.oceanPreference,
      this.autoSelectedTier,
      this.webgl2UltraSupported,
    );
    this.syncOceanTierVisibility();
    this.emitOceanStats(true);
  }

  private emitOceanStats(force = false): void {
    if (!this.callbacks.onOceanStats) return;
    const now = performance.now();
    if (!force && now - this.lastStatsEmitMs < 240) return;
    this.lastStatsEmitMs = now;
    const safeMs = Math.max(1, this.emaFrameMs);
    this.callbacks.onOceanStats({
      avgFrameMs: safeMs,
      fps: Math.round(1000 / safeMs),
      activeTier: this.activeOceanTier,
      preference: this.oceanPreference,
      benchmarkComplete: this.benchmarkComplete,
      benchmarkSampleCount: this.benchmarkSamplesMs.length,
      webgl2UltraSupported: this.webgl2UltraSupported,
    });
  }

  private updateStartupBenchmark(rawDtMs: number, nowMs: number): void {
    if (this.benchmarkComplete) return;
    if (this.benchmarkWarmupFrames < 4) {
      this.benchmarkWarmupFrames++;
      return;
    }
    this.benchmarkSamplesMs.push(rawDtMs);
    const elapsedBench = nowMs - this.benchmarkStartMs;
    if (
      this.benchmarkSamplesMs.length >= 16 ||
      (this.benchmarkSamplesMs.length >= 5 && elapsedBench > 1400)
    ) {
      const evaluated = evaluateOceanTierFromFrameTimes(
        this.benchmarkSamplesMs,
        this.webgl2UltraSupported,
      );
      this.autoSelectedTier = evaluated.activeTier;
      this.benchmarkComplete = true;
      if (evaluated.avgFrameMs > 0) {
        this.emaFrameMs = evaluated.avgFrameMs;
      }
      this.activeOceanTier = resolveOceanTier(
        this.oceanPreference,
        this.autoSelectedTier,
        this.webgl2UltraSupported,
      );
      this.syncOceanTierVisibility();
      this.emitOceanStats(true);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 16);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    this.lastFrameMs = performance.now();
    const tick = () => {
      if (this.disposed) return;
      const nowMs = performance.now();
      const rawDtMs = Math.max(0.5, nowMs - this.lastFrameMs);
      const rawDt = rawDtMs / 1000;
      this.lastFrameMs = nowMs;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      const simDt = Math.min(Math.max(rawDt, 0.001), 0.25);
      const camDt = this.isSoftwareGl ? Math.min(Math.max(rawDt, 0.01), 0.45) : dt;
      this.elapsedSec += simDt;

      if (this.emaFrameMs <= 0) {
        this.emaFrameMs = rawDtMs;
      } else {
        this.emaFrameMs = THREE.MathUtils.lerp(this.emaFrameMs, Math.min(rawDtMs, 250), 0.14);
      }

      const screen = this.callbacks.getScreenState();
      if (screen === 'playing') {
        this.callbacks.onTickSimulation(simDt);
      }

      const state = this.callbacks.getState();
      this.swapBoatIfNeeded(state);
      const isCroatiaActive = isCroatiaPassage(state.passage.fromHubId, state.passage.toHubId);
      if (isCroatiaActive && !this.croatiaRouteFrame) {
        const dep = HANDCRAFTED_HUBS.find((h) => h.id === state.passage.fromHubId) ?? HANDCRAFTED_HUBS[0];
        const dst = HANDCRAFTED_HUBS.find((h) => h.id === state.passage.toHubId) ?? HANDCRAFTED_HUBS[1];
        this.updateCroatiaCoast(state, dep, dst);
      }
      this.computeWorldOffsetXZ(state, this.worldOffsetOut);
      const worldOffsetX = this.worldOffsetOut.x;
      const worldOffsetZ = this.worldOffsetOut.z;
      if (!this.offsetInitialized) {
        this.prevWorldOffsetX = worldOffsetX;
        this.prevWorldOffsetZ = worldOffsetZ;
        this.offsetInitialized = true;
      }
      const deltaOffsetX = worldOffsetX - this.prevWorldOffsetX;
      const deltaOffsetZ = worldOffsetZ - this.prevWorldOffsetZ;
      this.prevWorldOffsetX = worldOffsetX;
      this.prevWorldOffsetZ = worldOffsetZ;
      this.windSeaState = advanceWindSeaState(
        this.windSeaState,
        state.weather.trueWindDirDeg,
        state.weather.trueWindSpeedKts,
        deltaOffsetX,
        deltaOffsetZ,
        dt,
      );

      const rawMotion = sampleGerstnerMotion(
        this.elapsedSec,
        worldOffsetX,
        worldOffsetZ,
        state.weather.waveHeightM,
        state.headingDeg,
        this.boat.hullLengthM * 0.42,
        this.windSeaState,
      );
      this.smoothedHeave = THREE.MathUtils.damp(this.smoothedHeave, rawMotion.heaveM, 4.2, dt);
      this.smoothedPitch = THREE.MathUtils.damp(this.smoothedPitch, rawMotion.pitchRad, 3.8, dt);
      this.smoothedRoll = THREE.MathUtils.damp(this.smoothedRoll, rawMotion.rollRad, 3.4, dt);

      syncBoatVisuals(this.boat, state, this.elapsedSec, {
        heaveM: this.smoothedHeave,
        pitchRad: this.smoothedPitch,
        rollRad: this.smoothedRoll,
      });
      if (
        (this.callbacks.getCameraMode() === 'first-person-cabin' && nowMs - this.lastInstrumentRedrawMs > 280) ||
        nowMs - this.lastInstrumentRedrawMs > 1200
      ) {
        this.lastInstrumentRedrawMs = nowMs;
        this.textures.updateCabinInstruments(state);
      }
      this.updateEnvironment(state);
      this.traffic.update(
        this.elapsedSec,
        dt,
        worldOffsetX,
        worldOffsetZ,
        state.weather.waveHeightM,
        this.windSeaState,
        state.weather.trueWindDirDeg,
        this.croatiaRouteFrame,
      );
      this.harbourVisuals.update({
        state,
        elapsedSec: this.elapsedSec,
        worldOffsetX,
        worldOffsetZ,
        windSeaState: this.windSeaState,
      });
      this.updateParticles(state, dt);
      this.updateCamera(camDt, state);

      if (this.activeOceanTier === 'ultra' && this.ultraOcean) {
        const weatherParams = deriveUltraOceanWeatherParams(
          state.weather,
          state.passage.depthM,
          this.windSeaState,
        );
        const fogDensity =
          this.scene.fog instanceof THREE.FogExp2 ? this.scene.fog.density : 0.00058;
        this.ultraOcean.update(this.renderer, this.camera, dt, weatherParams, {
          offsetX: worldOffsetX,
          offsetZ: worldOffsetZ,
          spectralTime: this.elapsedSec,
          waveHeightM: state.weather.waveHeightM,
          boatSpeedKts: state.boatSpeedKts,
          windSea: this.windSeaState,
          depthMap: this.routeDepthMap.texture,
          depthBounds: this.routeDepthMap.bounds,
          routeOriginX: isCroatiaActive ? -worldOffsetX : 0,
          routeOriginZ: isCroatiaActive ? -worldOffsetZ : 0,
          routeCos: isCroatiaActive && this.croatiaRouteFrame ? this.croatiaRouteFrame.forward.east : 1,
          routeSin: isCroatiaActive && this.croatiaRouteFrame ? this.croatiaRouteFrame.forward.north : 0,
          cabinMode:
            this.callbacks.getScreenState() === 'playing' &&
            this.callbacks.getCameraMode() === 'first-person-cabin'
              ? 1
              : 0,
          sunDir: this.oceanUniforms.uSunDir.value,
          sunColor: this.sunLight.color,
          skyHorizon: this.oceanUniforms.uSkyHorizon.value,
          skyZenith: this.oceanUniforms.uSkyZenith.value,
          fogDensity,
          exposure: this.renderer.toneMappingExposure,
          boatInvMatrix: this.oceanUniforms.uBoatInvMatrix.value,
          boatHull: this.oceanUniforms.uBoatHull.value,
        });
      }

      this.renderer.render(this.scene, this.camera);
      this.updateStartupBenchmark(rawDtMs, nowMs);
      this.emitOceanStats(false);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    dom.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('resize', this.onResize);

    this.ultraOcean?.dispose();
    this.routeDepthMap.texture.dispose();
    this.boat.dispose();
    this.starfield.dispose();
    if (this.croatiaCoast) {
      this.scene.remove(this.croatiaCoast.group);
      this.croatiaCoast.dispose();
    }
    this.departureIsland.dispose();
    this.destinationIsland.dispose();
    this.traffic.dispose();
    this.harbourVisuals.dispose();
    this.textures.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
