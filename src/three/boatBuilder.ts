import * as THREE from 'three';
import { createResilientGltfLoader } from './resilientGltfLoader';
import { BOAT_SPECS, EXTERIOR_MODELS } from '../sim/boats';
import type { BoatId, CabinStation, CameraViewMode, ExteriorModelId, SimulationState } from '../types/sailing';
import type { ProceduralTextureSet } from './proceduralTextures';
import { buildProceduralCabin, type CabinStationPose } from './proceduralCabin';

export type InteractiveAction =
  | 'toggle-nav-lights'
  | 'toggle-cabin-lights'
  | 'toggle-vhf'
  | 'toggle-instruments'
  | 'toggle-fridge'
  | 'toggle-bilge'
  | 'trim-main-in'
  | 'trim-jib-in'
  | 'cycle-reef'
  | 'toggle-windvane'
  | 'toggle-anchor'
  | 'open-chandlery'
  | 'steer-port-5'
  | 'steer-stbd-5'
  | 'toggle-staysail'
  | 'toggle-engine'
  | 'walk-cabin-companionway'
  | 'walk-cabin-salon'
  | 'walk-cabin-nav';

export interface InteractiveTarget {
  mesh: THREE.Object3D;
  action: InteractiveAction;
  label: string;
}

export interface BuiltBoat {
  root: THREE.Group;
  hullPivot: THREE.Group;
  boomPivot: THREE.Group;
  mainsailMesh: THREE.Mesh;
  jibMesh: THREE.Mesh;
  staysailMesh: THREE.Mesh | null;
  rudderMesh: THREE.Mesh;
  helmControlMesh: THREE.Object3D;
  mainsheetWinch: THREE.Group;
  jibsheetWinch: THREE.Group;
  windvanePaddle: THREE.Mesh;
  compassCardMesh: THREE.Mesh;
  navLightMat: THREE.MeshStandardMaterial;
  portNavMat: THREE.MeshStandardMaterial;
  stbdNavMat: THREE.MeshStandardMaterial;
  cabinLight: THREE.PointLight;
  cabinLampMat: THREE.MeshStandardMaterial;
  vhfScreenMat: THREE.MeshStandardMaterial;
  windvaneBtnMat: THREE.MeshStandardMaterial;
  engineStatusMat: THREE.MeshStandardMaterial;
  propSpinPivot: THREE.Group;
  throttleLeverPivot: THREE.Group;
  outboardPivot: THREE.Group | null;
  outboardLegPivot: THREE.Group | null;
  anchorGroup: THREE.Group;
  anchorChainLine: THREE.Line;
  breakerMeshes: Record<string, THREE.Mesh>;
  telltales: THREE.Mesh[];
  interactables: InteractiveTarget[];
  helmEyeLocal: THREE.Vector3;
  helmLookLocal: THREE.Vector3;
  cabinEyeLocal: THREE.Vector3;
  cabinLookLocal: THREE.Vector3;
  cabinStations: Record<CabinStation, CabinStationPose>;
  deckLengthM: number;
  hullLengthM: number;
  hullBeamM: number;
  hullScaleFactor: number;
  cabinRoofBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  exteriorModelId: ExteriorModelId;
  jibStayAxis: THREE.Vector3;
  staysailStayAxis: THREE.Vector3 | null;
  setViewMode: (mode: CameraViewMode) => void;
  isExteriorReady: () => boolean;
  dispose: () => void;
}

/**
 * Exact raw-GLB rigging, waterline, and cockpit geometry specs derived from the 4 models in public/models/.
 * In both raw GLBs, bow = +Z, stern = -Z, up = +Y. After 180 deg Y rotation in boatBuilder, bow = -Z, stern = +Z.
 */
interface RawRigSpec {
  shipFamily: 'j80' | 'sergei';
  rawHullLength: number;
  rawBeam: number;
  rawWaterlineY: number;
  rawCenterZ: number;
  mastZRaw: number;
  mastTopYRaw: number;
  gooseneckYRaw: number;
  boomLenRaw: number;
  forestayTackZRaw: number;
  forestayTackYRaw: number;
  jibHeadYRaw: number;
  rudderPostZRaw: number;
  rudderTopYRaw: number;
  rudderDepthRaw: number;
  rudderChordRootRaw: number;
  rudderChordTipRaw: number;
  helmEyeRaw: [number, number, number];
  helmLookRaw: [number, number, number];
  cabinEyeRaw: [number, number, number];
  cabinLookRaw: [number, number, number];
  deckCockpitZRaw: number;
  deckCockpitYRaw: number;
}

const RAW_SPECS: Record<'j80' | 'sergei', RawRigSpec> = {
  j80: {
    shipFamily: 'j80',
    rawHullLength: 6.76, // Z_raw [-3.16, +3.60] excluding retractable bowsprit & rudder
    rawBeam: 2.1,
    rawWaterlineY: -0.74, // Canoe bottom -1.29, transom -0.81, forefoot -0.78 -> keeps BoatUS crisp & stern seated
    rawCenterZ: 0.22,
    mastZRaw: 1.42,
    mastTopYRaw: 8.58,
    gooseneckYRaw: 0.80,
    boomLenRaw: 3.55,
    forestayTackZRaw: 3.47,
    forestayTackYRaw: 0.37,
    jibHeadYRaw: 7.55, // 7/8 fractional rig forestay tang on J-80 mast
    rudderPostZRaw: -3.22,
    rudderTopYRaw: -0.56,
    rudderDepthRaw: 1.52,
    rudderChordRootRaw: 0.40,
    rudderChordTipRaw: 0.32,
    // Cockpit helmsman sits on windward side aft of companionway, looking forward over coachroof & bow
    helmEyeRaw: [0.46, 0.44, -2.05],
    helmLookRaw: [0.06, 0.32, 3.6],
    // Forward-facing sheltered companionway / cabin hatch lookout (above solid cabin roof)
    cabinEyeRaw: [0.0, 0.54, -0.85],
    cabinLookRaw: [0.0, 0.42, 3.8],
    deckCockpitZRaw: -1.45,
    deckCockpitYRaw: -0.28,
  },
  sergei: {
    shipFamily: 'sergei',
    rawHullLength: 1648.3, // Z_raw [-824.0, +824.3]
    rawBeam: 505.9,
    rawWaterlineY: 64.0, // Canoe -188, forefoot +57.8, stern chine -23.9, gunwale +240 -> natural cruiser immersion
    rawCenterZ: 0.0,
    mastZRaw: 136.4,
    mastTopYRaw: 2180.0,
    gooseneckYRaw: 356.0,
    boomLenRaw: 650.0,
    forestayTackZRaw: 799.0,
    forestayTackYRaw: 184.0,
    jibHeadYRaw: 2095.0,
    rudderPostZRaw: -755.0,
    rudderTopYRaw: 6.0,
    rudderDepthRaw: 165.0,
    rudderChordRootRaw: 118.0,
    rudderChordTipRaw: 82.0,
    // Helmsman stands directly behind wheel pedestal (Z_raw = -548) looking cleanly past mast & bow
    helmEyeRaw: [0.0, 392.0, -650.0],
    helmLookRaw: [0.0, 315.0, 824.0],
    // Sheltered companionway hatch view over coachroof
    cabinEyeRaw: [0.0, 340.0, -180.0],
    cabinLookRaw: [0.0, 290.0, 824.0],
    deckCockpitZRaw: -480.0,
    deckCockpitYRaw: 145.0,
  },
};

function createSailGeometry(width: number, height: number, segX = 12, segY = 14): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY;
    const roach = Math.sin(v * Math.PI) * 0.12 * width;
    const rowWidth = width * (1 - v * 0.87) + roach;
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const z = u * rowWidth;
      const y = v * height;
      const camber = Math.sin(u * Math.PI) * (1 - v * 0.45) * (width * 0.088);
      positions.push(camber, y, z);
      uvs.push(u, v);
    }
  }

  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * (segX + 1) + ix;
      const b = a + 1;
      const c = a + (segX + 1);
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createJibGeometry(
  footLength: number,
  forestayRakeZ: number,
  height: number,
  segX = 8,
  segY = 12,
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY;
    const luffZ = v * forestayRakeZ;
    const rowWidth = footLength * (1 - v * 0.94);
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const z = luffZ + u * rowWidth;
      const y = v * height + (1 - v) * u * (height * 0.11);
      const camber = Math.sin(u * Math.PI) * (1 - v * 0.5) * (footLength * 0.085);
      positions.push(camber, y, z);
      uvs.push(u, v);
    }
  }

  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * (segX + 1) + ix;
      const b = a + 1;
      const c = a + (segX + 1);
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function hullHalfWidth(t: number, beam: number): number {
  const widthFactor =
    t < 0.52
      ? Math.pow(Math.sin((t / 0.52) * (Math.PI / 2)), 0.76)
      : 1 - Math.pow((t - 0.52) / 0.48, 1.75) * 0.34;
  const bowFlare = t < 0.25 ? (0.25 - t) * 0.32 : 0;
  return (beam * 0.5) * widthFactor * (1 + bowFlare);
}

export function hullGunwaleY(t: number, scaleFactor: number): number {
  const sheerRise =
    (Math.pow(Math.max(0, 0.48 - t), 1.65) * 0.34 + (t > 0.78 ? (t - 0.78) * 0.22 : 0)) *
    scaleFactor;
  return 0.44 * scaleFactor + sheerRise;
}

function createNacaFoilGeometry(
  chordRoot: number,
  chordTip: number,
  height: number,
  sweepBack: number,
  thicknessRatio = 0.14,
): THREE.BufferGeometry {
  const nChord = 11;
  const nVert = 4;
  const ringPts = (nChord - 1) * 2;
  const positions: number[] = [];
  const indices: number[] = [];

  const nacaHalfT = (xc: number) =>
    5 *
    thicknessRatio *
    (0.2969 * Math.sqrt(xc) -
      0.126 * xc -
      0.3516 * xc * xc +
      0.2843 * xc * xc * xc -
      0.1015 * Math.pow(xc, 4));

  for (let iv = 0; iv <= nVert; iv++) {
    const v = iv / nVert;
    const y = -v * height;
    const chord = THREE.MathUtils.lerp(chordRoot, chordTip, v);
    const zLead = -chord * 0.35 + v * sweepBack;

    for (let ic = 0; ic < nChord - 1; ic++) {
      const xc = Math.pow(ic / (nChord - 1), 1.35);
      const halfX = nacaHalfT(xc) * chord;
      positions.push(halfX, y, zLead + xc * chord);
    }
    for (let ic = nChord - 1; ic > 0; ic--) {
      const xc = Math.pow(ic / (nChord - 1), 1.35);
      const halfX = nacaHalfT(xc) * chord;
      positions.push(-halfX, y, zLead + xc * chord);
    }
  }

  for (let iv = 0; iv < nVert; iv++) {
    for (let ir = 0; ir < ringPts; ir++) {
      const next = (ir + 1) % ringPts;
      const a = iv * ringPts + ir;
      const b = iv * ringPts + next;
      const c = (iv + 1) * ringPts + ir;
      const d = (iv + 1) * ringPts + next;
      indices.push(a, c, d, a, d, b);
    }
  }

  const tipCenterIdx = positions.length / 3;
  const tipChord = chordTip;
  positions.push(0, -height, -tipChord * 0.35 + sweepBack + tipChord * 0.42);
  const tipRingStart = nVert * ringPts;
  for (let ir = 0; ir < ringPts; ir++) {
    const next = (ir + 1) % ringPts;
    indices.push(tipRingStart + ir, tipCenterIdx, tipRingStart + next);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function filterIndexedTriangles(
  geometry: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  keepPredicate: (
    v0: THREE.Vector3,
    v1: THREE.Vector3,
    v2: THREE.Vector3,
    compBounds?: { min: THREE.Vector3; max: THREE.Vector3 },
    compId?: number,
  ) => boolean,
  useConnectedComponents = false,
): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) return geometry;
  const indexAttr = geometry.getIndex();
  const vertCount = posAttr.count;
  const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(vertCount / 3);

  const worldVerts: THREE.Vector3[] = new Array(vertCount);
  for (let i = 0; i < vertCount; i++) {
    worldVerts[i] = new THREE.Vector3().fromBufferAttribute(posAttr, i).applyMatrix4(worldMatrix);
  }

  let compRoot: Int32Array | null = null;
  let compBoundsMap: Map<number, { min: THREE.Vector3; max: THREE.Vector3 }> | null = null;

  if (useConnectedComponents) {
    const uf = new Int32Array(vertCount);
    for (let i = 0; i < vertCount; i++) uf[i] = i;
    const find = (i: number): number => {
      while (uf[i] !== i) {
        uf[i] = uf[uf[i]];
        i = uf[i];
      }
      return i;
    };
    const unite = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) uf[rb] = ra;
    };

    const posMap = new Map<string, number>();
    for (let i = 0; i < vertCount; i++) {
      const w = worldVerts[i];
      const key = `${Math.round(w.x * 10)},${Math.round(w.y * 10)},${Math.round(w.z * 10)}`;
      const existing = posMap.get(key);
      if (existing !== undefined) unite(existing, i);
      else posMap.set(key, i);
    }

    for (let t = 0; t < triCount; t++) {
      const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
      unite(i0, i1);
      unite(i0, i2);
    }

    compRoot = new Int32Array(triCount);
    compBoundsMap = new Map();
    for (let t = 0; t < triCount; t++) {
      const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
      const r = find(i0);
      compRoot[t] = r;
      let cb = compBoundsMap.get(r);
      if (!cb) {
        cb = {
          min: new THREE.Vector3(Infinity, Infinity, Infinity),
          max: new THREE.Vector3(-Infinity, -Infinity, -Infinity),
        };
        compBoundsMap.set(r, cb);
      }
      cb.min.min(worldVerts[i0]).min(worldVerts[i1]).min(worldVerts[i2]);
      cb.max.max(worldVerts[i0]).max(worldVerts[i1]).max(worldVerts[i2]);
    }
  }

  const keptIndices: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
    const r = compRoot ? compRoot[t] : undefined;
    const cb = r !== undefined && compBoundsMap ? compBoundsMap.get(r) : undefined;
    if (keepPredicate(worldVerts[i0], worldVerts[i1], worldVerts[i2], cb, r)) {
      keptIndices.push(i0, i1, i2);
    }
  }

  const cloned = geometry.clone();
  cloned.setIndex(keptIndices);
  return cloned;
}

const gltfTemplateCache = new Map<ExteriorModelId, Promise<THREE.Group>>();
const gltfLoader = createResilientGltfLoader();

export function getRawBoatDimensions(modelId: ExteriorModelId): {
  rawHullLength: number;
  rawWaterlineY: number;
  rawCenterZ: number;
  mastZRaw: number;
  mastTopYRaw: number;
  gooseneckYRaw: number;
  boomLenRaw: number;
  forestayTackZRaw: number;
  forestayTackYRaw: number;
  jibHeadYRaw: number;
} {
  const meta = EXTERIOR_MODELS[modelId];
  return RAW_SPECS[meta.shipFamily];
}

export function loadSanitizedGltfTemplate(modelId: ExteriorModelId): Promise<THREE.Group> {
  const cached = gltfTemplateCache.get(modelId);
  if (cached) return cached;

  const meta = EXTERIOR_MODELS[modelId];
  const promise = new Promise<THREE.Group>((resolve, reject) => {
    gltfLoader.load(
      meta.glbUrl,
      (gltf) => {
        const scene = gltf.scene;
        scene.updateMatrixWorld(true);

        const toRemove: THREE.Object3D[] = [];

        scene.traverse((obj) => {
          if (obj.name === 'Object_5' || /sails/i.test(obj.name)) {
            toRemove.push(obj);
            return;
          }
          if (!(obj instanceof THREE.Mesh)) return;

          const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
          if (matList.some((m) => /sails/i.test(m?.name ?? ''))) {
            toRemove.push(obj);
            return;
          }

          matList.forEach((m) => {
            if (!m) return;
            // J_04580_base uses alpha=0 background around the BoatUS & MD hull decals:
            // use alphaTest cutouts with depthWrite=true so the hull stays solid over water.
            if (meta.shipFamily === 'j80' && /base/i.test(m.name ?? '')) {
              m.transparent = false;
              m.alphaTest = 0.35;
              m.depthWrite = true;
              m.side = THREE.DoubleSide;
              m.needsUpdate = true;
            }
          });

          if (meta.shipFamily === 'j80' && obj.name === 'Object_4') {
            const worldMat = obj.matrixWorld.clone();
            const oldGeo = obj.geometry;
            obj.geometry = filterIndexedTriangles(oldGeo, worldMat, (v0, v1, v2) => {
              // Strip J-80 static transom-hung rudder blade (centerline X in [-0.06, 0.06], aft of Z_raw -3.172)
              const allRudder =
                Math.max(Math.abs(v0.x), Math.abs(v1.x), Math.abs(v2.x)) < 0.06 &&
                Math.max(v0.z, v1.z, v2.z) < -3.172 &&
                Math.max(v0.y, v1.y, v2.y) < -0.32;
              if (allRudder) return false;

              // Strip J-80 static boom tube (Component 11: Y_raw 0.65..0.94, Z_raw -1.81..1.41)
              const allBoom =
                Math.max(Math.abs(v0.x), Math.abs(v1.x), Math.abs(v2.x)) < 0.068 &&
                Math.min(v0.y, v1.y, v2.y) > 0.62 &&
                Math.max(v0.y, v1.y, v2.y) < 0.98 &&
                Math.min(v0.z, v1.z, v2.z) > -2.35 &&
                Math.max(v0.z, v1.z, v2.z) < 1.44;
              if (allBoom) return false;

              // Strip J-80 static centerline mainsheet tackle reaching up to the removed static boom
              const allStaticMainsheet =
                Math.max(Math.abs(v0.x), Math.abs(v1.x), Math.abs(v2.x)) < 0.06 &&
                Math.min(v0.y, v1.y, v2.y) > 0.04 &&
                Math.max(v0.y, v1.y, v2.y) < 0.76 &&
                Math.min(v0.z, v1.z, v2.z) > -2.05 &&
                Math.max(v0.z, v1.z, v2.z) < -0.98;
              if (allStaticMainsheet) return false;

              return true;
            });
            oldGeo.dispose();
          } else if (meta.shipFamily === 'sergei') {
            const worldMat = obj.matrixWorld.clone();
            const oldGeo = obj.geometry;
            obj.geometry = filterIndexedTriangles(
              oldGeo,
              worldMat,
              (v0, v1, v2, compBounds) => {
                if (compBounds) {
                  const dx = compBounds.max.x - compBounds.min.x;
                  // 1. Sergei mainsail component (Y=355..2111, planar at X~0.7, Z=-505..123)
                  if (compBounds.max.y > 500 && compBounds.min.z < 100 && dx < 16) {
                    return false;
                  }
                  // 2. Sergei jib component (Y=177..2129, Z=149..799)
                  if (compBounds.max.y > 500 && compBounds.min.z > 140) {
                    return false;
                  }
                  // 3. Sergei static boom component (Y=335..386, Z=-531..119)
                  if (
                    compBounds.min.y > 300 &&
                    compBounds.max.y < 430 &&
                    compBounds.min.z < 0 &&
                    compBounds.max.z < 135 &&
                    dx < 40
                  ) {
                    return false;
                  }
                  // 4. Sergei static double-ring steering wheel assembly (X[-59..59], Y[115..234], Z[-566..-528])
                  if (
                    compBounds.min.x > -66 &&
                    compBounds.max.x < 66 &&
                    compBounds.min.y > 105 &&
                    compBounds.max.y < 245 &&
                    compBounds.min.z > -575 &&
                    compBounds.max.z < -520
                  ) {
                    return false;
                  }
                }
                // 4. Sergei static rudder blade below stern hull (Z < -675, Y < 12, |X| < 20)
                const cz = (v0.z + v1.z + v2.z) / 3;
                const cy = (v0.y + v1.y + v2.y) / 3;
                const cx = (v0.x + v1.x + v2.x) / 3;
                if (cz < -675 && cy < 12 && Math.abs(cx) < 22) {
                  return false;
                }
                return true;
              },
              true,
            );
            oldGeo.dispose();
          }
        });

        toRemove.forEach((child) => {
          child.parent?.remove(child);
        });

        resolve(scene);
      },
      undefined,
      (err) => reject(err),
    );
  });

  gltfTemplateCache.set(modelId, promise);
  return promise;
}

export function buildSailboatModel(
  boatId: BoatId,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
  exteriorOverride?: ExteriorModelId,
  onExteriorLoaded?: () => void,
): BuiltBoat {
  const spec = BOAT_SPECS[boatId] ?? BOAT_SPECS['elan-19'];
  const exteriorModelId: ExteriorModelId =
    exteriorOverride && exteriorOverride in EXTERIOR_MODELS
      ? exteriorOverride
      : spec.exteriorModelId;
  const meta = EXTERIOR_MODELS[exteriorModelId];
  const raw = RAW_SPECS[meta.shipFamily];

  // Uniform scale so the GLB hull matches spec.deckLengthM from boats.ts
  const s = spec.deckLengthM / raw.rawHullLength;
  const L = spec.deckLengthM;
  const B = raw.rawBeam * s;
  const scaleFactor = L / 5.8;

  // Map a point in raw GLB space (bow +Z, stern -Z, WL at rawWaterlineY)
  // into Meridian Passage boat-local space (180° Y rotation -> bow -Z, stern +Z, WL Y=0).
  const rawToLocal = (rx: number, ry: number, rz: number) =>
    new THREE.Vector3(
      -rx * s,
      (ry - raw.rawWaterlineY) * s,
      -(rz - raw.rawCenterZ) * s,
    );

  const disposables: Array<{ dispose: () => void }> = [];
  const interactables: InteractiveTarget[] = [];

  const registerInteractive = (
    mesh: THREE.Object3D,
    action: InteractiveAction,
    label: string,
  ) => {
    mesh.userData.interactiveAction = action;
    mesh.userData.interactiveLabel = label;
    interactables.push({ mesh, action, label });
  };

  const root = new THREE.Group();
  const hullPivot = new THREE.Group();
  root.add(hullPivot);

  // Holder for the loaded glTF exterior (hull, deck, cabin, mast, standing rigging, BoatUS decals)
  const exteriorHolder = new THREE.Group();
  hullPivot.add(exteriorHolder);

  // Exterior-only procedural rigging & cockpit equipment (hidden when inside standalone Cabin View)
  const exteriorRiggingGroup = new THREE.Group();
  hullPivot.add(exteriorRiggingGroup);

  let exteriorReady = false;
  let disposed = false;
  let loadedExteriorClone: THREE.Group | null = null;

  if (typeof document !== 'undefined') {
    document.body.dataset.modelReady = 'loading';
    document.body.dataset.exteriorModel = exteriorModelId;
  }

  // Lightweight instant hull + deck placeholder shown until the full multi-MB GLB finishes downloading
  const placeholderHullGroup = new THREE.Group();
  const phHullMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.36, metalness: 0.06 });
  const phStripeMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.42, metalness: 0.1 });
  const phMastMat = new THREE.MeshStandardMaterial({ color: 0x26323f, roughness: 0.35, metalness: 0.78 });
  const phHullGeo = new THREE.BoxGeometry(B * 0.88, 0.78 * scaleFactor, L * 0.72);
  const phBowGeo = new THREE.ConeGeometry(B * 0.46, L * 0.34, 4);
  phBowGeo.rotateY(Math.PI / 4);
  phBowGeo.rotateX(-Math.PI / 2);
  phBowGeo.scale(1.0, 0.56, 1.0);
  const phCoachGeo = new THREE.BoxGeometry(B * 0.54, 0.36 * scaleFactor, L * 0.36);
  const phMastY = rawToLocal(0, raw.gooseneckYRaw, raw.mastZRaw);
  const phMastTop = rawToLocal(0, raw.mastTopYRaw, raw.mastZRaw);
  const phMastH = Math.max(4, phMastTop.y - phMastY.y + 0.5);
  const phMastGeo = new THREE.CylinderGeometry(0.05 * scaleFactor, 0.07 * scaleFactor, phMastH, 8);
  const phHull = new THREE.Mesh(phHullGeo, phHullMat);
  phHull.position.set(0, 0.14 * scaleFactor, L * 0.10);
  const phBow = new THREE.Mesh(phBowGeo, phHullMat);
  phBow.position.set(0, 0.18 * scaleFactor, -L * 0.38);
  const phStripe = new THREE.Mesh(phHullGeo, phStripeMat);
  phStripe.scale.set(1.02, 0.16, 1.01);
  phStripe.position.set(0, 0.34 * scaleFactor, L * 0.10);
  const phCoach = new THREE.Mesh(phCoachGeo, phHullMat);
  phCoach.position.set(0, 0.62 * scaleFactor, -L * 0.04);
  const phMast = new THREE.Mesh(phMastGeo, phMastMat);
  phMast.position.set(0, phMastY.y + phMastH * 0.5 - 0.3, phMastY.z);
  placeholderHullGroup.add(phHull, phBow, phStripe, phCoach, phMast);
  exteriorHolder.add(placeholderHullGroup);

  const disposePlaceholderHull = () => {
    if (!placeholderHullGroup.parent) return;
    exteriorHolder.remove(placeholderHullGroup);
    phHullGeo.dispose();
    phBowGeo.dispose();
    phCoachGeo.dispose();
    phMastGeo.dispose();
    phHullMat.dispose();
    phStripeMat.dispose();
    phMastMat.dispose();
  };
  disposables.push({ dispose: disposePlaceholderHull });

  loadSanitizedGltfTemplate(exteriorModelId)
    .then((template) => {
      if (disposed) return;
      const clone = template.clone(true);
      clone.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = !isSoftwareGl;
          obj.receiveShadow = !isSoftwareGl;
        }
      });

      // Rotate 180 deg around Y (bow +Z -> -Z), scale to spec.deckLengthM, and align waterline Y=0
      const gltfWrap = new THREE.Group();
      gltfWrap.rotation.y = Math.PI;
      gltfWrap.scale.setScalar(s);
      clone.position.set(0, -raw.rawWaterlineY, -raw.rawCenterZ);
      gltfWrap.add(clone);

      disposePlaceholderHull();
      exteriorHolder.add(gltfWrap);
      loadedExteriorClone = gltfWrap;
      exteriorReady = true;

      if (typeof document !== 'undefined') {
        document.body.dataset.modelReady = 'true';
      }
      onExteriorLoaded?.();
    })
    .catch((err) => {
      console.error(`Failed to load glTF exterior (${meta.glbUrl}):`, err);
    });

  // Procedural Rigging Attachments, Sails, Boom & Rudder (mounted cleanly at the glTF mast & transom)
  const mastBaseLocal = rawToLocal(0, raw.gooseneckYRaw, raw.mastZRaw);
  const mastTopLocal = rawToLocal(0, raw.mastTopYRaw, raw.mastZRaw);
  const forestayTackLocal = rawToLocal(0, raw.forestayTackYRaw, raw.forestayTackZRaw);
  const jibHeadLocal = rawToLocal(0, raw.jibHeadYRaw, raw.mastZRaw);
  const rudderPosLocal = rawToLocal(0, raw.rudderTopYRaw, raw.rudderPostZRaw);

  const boomLen = raw.boomLenRaw * s;
  const mastAboveBoom = Math.max(2.5, mastTopLocal.y - mastBaseLocal.y - 0.22 * scaleFactor);

  // Materials for our procedural sails, boom, rudder & fittings
  const boomMat = new THREE.MeshStandardMaterial({
    color: meta.shipFamily === 'j80' ? 0x1e293b : 0xdde5ee,
    roughness: 0.3,
    metalness: 0.82,
  });
  const podDarkMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.38,
    metalness: 0.45,
  });
  const rudderMat = new THREE.MeshStandardMaterial({
    color: meta.shipFamily === 'j80' ? 0x1e293b : 0x26292e,
    roughness: 0.4,
    metalness: 0.12,
  });
  const stainlessMat = new THREE.MeshStandardMaterial({
    color: 0xd8dee6,
    roughness: 0.18,
    metalness: 0.92,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4a438,
    roughness: 0.22,
    metalness: 0.88,
  });
  const sailMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.sailCloth,
    roughness: 0.72,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const jibSailMat = new THREE.MeshStandardMaterial({
    color: 0xf6f3ea,
    roughness: 0.72,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const navLightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 0.0,
    roughness: 0.3,
  });
  const portNavMat = new THREE.MeshStandardMaterial({
    color: 0x991b1b,
    emissive: 0xef4444,
    emissiveIntensity: 0.0,
    roughness: 0.25,
  });
  const stbdNavMat = new THREE.MeshStandardMaterial({
    color: 0x14532d,
    emissive: 0x22c55e,
    emissiveIntensity: 0.0,
    roughness: 0.25,
  });

  disposables.push(
    boomMat,
    podDarkMat,
    rudderMat,
    stainlessMat,
    brassMat,
    sailMat,
    jibSailMat,
    navLightMat,
    portNavMat,
    stbdNavMat,
  );

  // 1. Procedural NACA Foil Rudder (pivots dynamically at the glTF rudder stock)
  const rudderGeo = createNacaFoilGeometry(
    raw.rudderChordRootRaw * s,
    raw.rudderChordTipRaw * s,
    raw.rudderDepthRaw * s,
    0.05 * scaleFactor,
    0.14,
  );
  disposables.push(rudderGeo);
  const rudderMesh = new THREE.Mesh(rudderGeo, rudderMat);
  rudderMesh.position.copy(rudderPosLocal);
  exteriorRiggingGroup.add(rudderMesh);

  // 2. Procedural Boom + Rigid Vang + Full-Battened Mainsail + Telltales attached at glTF Mast
  const boomPivot = new THREE.Group();
  boomPivot.position.copy(mastBaseLocal);
  exteriorRiggingGroup.add(boomPivot);

  const boomGeo = new THREE.CylinderGeometry(0.036 * scaleFactor, 0.044 * scaleFactor, boomLen, 10);
  boomGeo.rotateX(Math.PI / 2);
  boomGeo.scale(0.82, 1.22, 1.0);
  disposables.push(boomGeo);
  const boomMesh = new THREE.Mesh(boomGeo, boomMat);
  boomMesh.position.set(0, 0, boomLen * 0.5);
  boomMesh.castShadow = !isSoftwareGl;
  boomPivot.add(boomMesh);
  registerInteractive(boomMesh, 'cycle-reef', 'Boom & Reefing Pennant (Click to Reef)');

  // Gooseneck collar + vang strut on mast
  const vangStart = new THREE.Vector3(0, -0.34 * scaleFactor, 0.02 * scaleFactor);
  const vangEnd = new THREE.Vector3(0, -0.02 * scaleFactor, boomLen * 0.28);
  const vangDir = new THREE.Vector3().subVectors(vangEnd, vangStart);
  const vangGeo = new THREE.CylinderGeometry(
    0.016 * scaleFactor,
    0.02 * scaleFactor,
    Math.max(0.05, vangDir.length()),
    8,
  );
  disposables.push(vangGeo);
  const vangMesh = new THREE.Mesh(vangGeo, podDarkMat);
  vangMesh.position.copy(vangStart).add(vangEnd).multiplyScalar(0.5);
  vangMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vangDir.normalize());
  boomPivot.add(vangMesh);

  const mainGeo = createSailGeometry(boomLen * 0.96, mastAboveBoom);
  disposables.push(mainGeo);
  const mainsailMesh = new THREE.Mesh(mainGeo, sailMat);
  mainsailMesh.position.set(0, 0.04 * scaleFactor, 0.04 * scaleFactor);
  mainsailMesh.castShadow = !isSoftwareGl;
  boomPivot.add(mainsailMesh);

  // Fiberglass battens curving with sail camber
  const battenMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5 });
  disposables.push(battenMat);
  [0.24, 0.46, 0.68, 0.86].forEach((vFrac) => {
    const sailW = boomLen * 0.96;
    const rowWidth = sailW * (1 - vFrac * 0.87) + Math.sin(vFrac * Math.PI) * 0.12 * sailW;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 5; i++) {
      const u = 0.05 + (i / 5) * 0.92;
      const cx = Math.sin(u * Math.PI) * (1 - vFrac * 0.45) * (sailW * 0.088);
      pts.push(new THREE.Vector3(cx, vFrac * mastAboveBoom, u * rowWidth));
    }
    const batCurve = new THREE.CatmullRomCurve3(pts);
    const batGeo = new THREE.TubeGeometry(batCurve, 10, 0.01 * scaleFactor, 5, false);
    disposables.push(batGeo);
    mainsailMesh.add(new THREE.Mesh(batGeo, battenMat));
  });

  // Leech telltales
  const telltales: THREE.Mesh[] = [];
  const ttGeo = new THREE.BoxGeometry(0.015 * scaleFactor, 0.024 * scaleFactor, 0.22 * scaleFactor);
  const ttRedMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  disposables.push(ttGeo, ttRedMat);
  [0.28, 0.52, 0.76].forEach((hFrac) => {
    const tt = new THREE.Mesh(ttGeo, ttRedMat);
    tt.position.set(0, mastAboveBoom * hFrac, boomLen * 0.96 * (1 - hFrac * 0.82) + 0.12 * scaleFactor);
    boomPivot.add(tt);
    telltales.push(tt);
  });

  // 3. Procedural Headsail (Jib) mounted & pivoted strictly around the glTF forestay axis
  const forestayRakeZ = Math.max(0.5, mastBaseLocal.z - forestayTackLocal.z);
  const jibHeight = Math.max(2.0, jibHeadLocal.y - forestayTackLocal.y);
  const jibFoot = forestayRakeZ * 0.92;
  const jibGeo = createJibGeometry(jibFoot, forestayRakeZ, jibHeight, 8, 12);
  disposables.push(jibGeo);
  const jibMesh = new THREE.Mesh(jibGeo, jibSailMat);
  jibMesh.position.copy(forestayTackLocal);
  jibMesh.castShadow = !isSoftwareGl;
  exteriorRiggingGroup.add(jibMesh);
  const jibStayAxis = new THREE.Vector3(0, jibHeight, forestayRakeZ).normalize();

  // Cutter inner staysail (when spec.hasStaysail) pinned along inner forestay axis
  let staysailMesh: THREE.Mesh | null = null;
  let staysailStayAxis: THREE.Vector3 | null = null;
  if (spec.hasStaysail) {
    const stayTackZ = THREE.MathUtils.lerp(forestayTackLocal.z, mastBaseLocal.z, 0.34);
    const stayRakeZ = mastBaseLocal.z - stayTackZ;
    const stayHeight = jibHeight * 0.68;
    const stayGeo = createJibGeometry(stayRakeZ * 0.88, stayRakeZ, stayHeight, 6, 10);
    disposables.push(stayGeo);
    staysailMesh = new THREE.Mesh(stayGeo, jibSailMat);
    staysailMesh.position.set(0, forestayTackLocal.y + 0.02 * scaleFactor, stayTackZ);
    staysailMesh.castShadow = !isSoftwareGl;
    exteriorRiggingGroup.add(staysailMesh);
    staysailStayAxis = new THREE.Vector3(0, stayHeight, stayRakeZ).normalize();
    registerInteractive(staysailMesh, 'toggle-staysail', 'Cutter Staysail (Click to Furl/Set)');
  }

  // 4. Masthead Tricolor / Anchor Nav Lamp & Port/Starboard Bow Lamps
  const navLightGeo = new THREE.SphereGeometry(0.065 * scaleFactor, 10, 10);
  disposables.push(navLightGeo);
  const navLight = new THREE.Mesh(navLightGeo, navLightMat);
  navLight.position.copy(mastTopLocal).add(new THREE.Vector3(0, 0.07 * scaleFactor, 0));
  exteriorRiggingGroup.add(navLight);

  const sideLampGeo = new THREE.SphereGeometry(0.04 * scaleFactor, 8, 8);
  disposables.push(sideLampGeo);
  const portLamp = new THREE.Mesh(sideLampGeo, portNavMat);
  portLamp.position.set(-B * 0.14, forestayTackLocal.y + 0.12 * scaleFactor, forestayTackLocal.z + 0.22 * scaleFactor);
  const stbdLamp = new THREE.Mesh(sideLampGeo, stbdNavMat);
  stbdLamp.position.set(B * 0.14, forestayTackLocal.y + 0.12 * scaleFactor, forestayTackLocal.z + 0.22 * scaleFactor);
  exteriorRiggingGroup.add(portLamp, stbdLamp);

  // 5. Compact Cockpit Compass Card, Single Pedestal & Wheel (or Tiller), Winches, Anchor + Chain, & Windvane Paddle
  const cockpitCenterLocal = rawToLocal(0, raw.deckCockpitYRaw, raw.deckCockpitZRaw);
  const wheelHubLocal =
    meta.shipFamily === 'sergei'
      ? rawToLocal(0, 212.0, -548.0)
      : cockpitCenterLocal.clone().add(new THREE.Vector3(0, 0.40 * scaleFactor, 0.14 * scaleFactor));

  const compBaseGeo = new THREE.CylinderGeometry(0.08 * scaleFactor, 0.095 * scaleFactor, 0.085 * scaleFactor, 16);
  const compFaceGeo = new THREE.CircleGeometry(0.068 * scaleFactor, 18);
  const compFaceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.compassDial,
    roughness: 0.3,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.2,
  });
  disposables.push(compBaseGeo, compFaceGeo, compFaceMat);

  const binnacle = new THREE.Mesh(compBaseGeo, brassMat);
  if (spec.hasWheel) {
    binnacle.position.set(
      0,
      wheelHubLocal.y + 0.09 * scaleFactor,
      wheelHubLocal.z - 0.15 * scaleFactor,
    );
  } else {
    binnacle.position.set(
      -0.23 * scaleFactor,
      cockpitCenterLocal.y + 0.15 * scaleFactor,
      cockpitCenterLocal.z - 0.58 * scaleFactor,
    );
  }
  exteriorRiggingGroup.add(binnacle);
  const compassCardMesh = new THREE.Mesh(compFaceGeo, compFaceMat);
  compassCardMesh.rotation.x = -Math.PI / 2;
  compassCardMesh.position.set(0, 0.055 * scaleFactor, 0);
  binnacle.add(compassCardMesh);
  registerInteractive(binnacle, 'toggle-instruments', 'Binnacle Compass & Instruments');

  let helmControlMesh: THREE.Object3D;
  if (spec.hasWheel) {
    const pedestalHeight = Math.max(0.45, wheelHubLocal.y - cockpitCenterLocal.y + 0.16 * scaleFactor);
    const pedestalGeo = new THREE.CylinderGeometry(
      0.075 * scaleFactor,
      0.095 * scaleFactor,
      pedestalHeight,
      14,
    );
    const pedestalMat = new THREE.MeshStandardMaterial({ color: 0xe6e9ed, roughness: 0.35, metalness: 0.12 });
    const hubBossGeo = new THREE.CylinderGeometry(0.042 * scaleFactor, 0.042 * scaleFactor, 0.16 * scaleFactor, 12);
    hubBossGeo.rotateX(Math.PI / 2);
    disposables.push(pedestalGeo, pedestalMat, hubBossGeo);

    const pedestalCol = new THREE.Mesh(pedestalGeo, pedestalMat);
    pedestalCol.position.set(
      0,
      cockpitCenterLocal.y + pedestalHeight * 0.5 - 0.05 * scaleFactor,
      wheelHubLocal.z - 0.14 * scaleFactor,
    );
    const hubBoss = new THREE.Mesh(hubBossGeo, stainlessMat);
    hubBoss.position.set(0, wheelHubLocal.y, wheelHubLocal.z - 0.07 * scaleFactor);
    exteriorRiggingGroup.add(pedestalCol, hubBoss);

    const wheelGroup = new THREE.Group();
    wheelGroup.position.copy(wheelHubLocal);
    const wheelR = Math.min(0.48, 0.25 * scaleFactor);
    const wheelRimGeo = new THREE.TorusGeometry(wheelR, 0.02, 10, 28);
    const wheelHubGeo = new THREE.SphereGeometry(0.044, 10, 8);
    const wheelSpokeGeo = new THREE.CylinderGeometry(0.011, 0.011, wheelR * 1.92, 7);
    disposables.push(wheelRimGeo, wheelHubGeo, wheelSpokeGeo);
    const wheelRim = new THREE.Mesh(wheelRimGeo, stainlessMat);
    const wheelHub = new THREE.Mesh(wheelHubGeo, brassMat);
    wheelGroup.add(wheelRim, wheelHub);
    for (let spoke = 0; spoke < 3; spoke++) {
      const spokeMesh = new THREE.Mesh(wheelSpokeGeo, stainlessMat);
      spokeMesh.rotation.z = (spoke * Math.PI) / 3;
      wheelGroup.add(spokeMesh);
    }
    exteriorRiggingGroup.add(wheelGroup);
    helmControlMesh = wheelGroup;
  } else {
    const tillerGroup = new THREE.Group();
    const tillerGeo = new THREE.BoxGeometry(0.055 * scaleFactor, 0.055 * scaleFactor, 1.08 * scaleFactor);
    const tillerGripGeo = new THREE.CylinderGeometry(0.034 * scaleFactor, 0.034 * scaleFactor, 0.21 * scaleFactor, 8);
    disposables.push(tillerGeo, tillerGripGeo);
    const tiller = new THREE.Mesh(tillerGeo, brassMat);
    tiller.position.z = -0.48 * scaleFactor;
    const grip = new THREE.Mesh(tillerGripGeo, stainlessMat);
    grip.rotation.z = Math.PI / 2;
    grip.position.set(0, 0.02 * scaleFactor, -0.98 * scaleFactor);
    tillerGroup.add(tiller, grip);
    tillerGroup.position.copy(rudderPosLocal);
    exteriorRiggingGroup.add(tillerGroup);
    helmControlMesh = tillerGroup;
  }

  // Real-time cockpit helm repeater mounted below eye sightline, facing aft (+Z) toward the helmsman.
  const helmW = (spec.hasWheel ? 0.28 : 0.36) * scaleFactor;
  const helmH = (spec.hasWheel ? 0.17 : 0.22) * scaleFactor;
  const helmHousingGeo = new THREE.BoxGeometry(helmW, helmH, 0.044 * scaleFactor);
  const helmScreenGeo = new THREE.PlaneGeometry(helmW * 0.89, helmH * 0.82);
  const helmHousingMat = new THREE.MeshStandardMaterial({ color: 0x111a21, roughness: 0.34, metalness: 0.5 });
  const helmScreenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.helmInstrumentTex,
    emissive: 0xffffff,
    emissiveMap: textures.helmInstrumentTex,
    emissiveIntensity: 0.88,
    roughness: 0.18,
  });
  disposables.push(helmHousingGeo, helmScreenGeo, helmHousingMat, helmScreenMat);
  const helmDisplay = new THREE.Mesh(helmHousingGeo, helmHousingMat);
  if (spec.hasWheel) {
    // Pedestal MFD pod tucked neatly ahead of the wheel guard, well below helmsman sightline
    helmDisplay.position.set(
      0,
      wheelHubLocal.y + 0.15 * scaleFactor,
      wheelHubLocal.z - 0.27 * scaleFactor,
    );
    helmDisplay.rotation.x = -0.46;
  } else {
    // Companionway bulkhead repeater mounted starboard of the binnacle compass, strictly below eye sightline
    helmDisplay.position.copy(cockpitCenterLocal).add(new THREE.Vector3(0.18 * scaleFactor, 0.18 * scaleFactor, -0.64 * scaleFactor));
    helmDisplay.rotation.x = -0.38;
  }
  exteriorRiggingGroup.add(helmDisplay);
  const helmScreen = new THREE.Mesh(helmScreenGeo, helmScreenMat);
  helmScreen.position.set(0, 0, 0.026 * scaleFactor);
  helmDisplay.add(helmScreen);
  registerInteractive(helmDisplay, 'toggle-instruments', 'Cockpit Wind / Speed / Depth Repeater');

  const winchGeo = new THREE.CylinderGeometry(0.075 * scaleFactor, 0.095 * scaleFactor, 0.14 * scaleFactor, 14);
  const winchHandleGeo = new THREE.BoxGeometry(0.20 * scaleFactor, 0.022 * scaleFactor, 0.028 * scaleFactor);
  const winchKnobGeo = new THREE.SphereGeometry(0.028 * scaleFactor, 8, 6);
  disposables.push(winchGeo, winchHandleGeo, winchKnobGeo);
  const makeSheetWinch = (x: number, material: THREE.Material, action: InteractiveAction, label: string) => {
    const group = new THREE.Group();
    group.position.set(x, cockpitCenterLocal.y + 0.20 * scaleFactor, cockpitCenterLocal.z - 0.12 * scaleFactor);
    const drum = new THREE.Mesh(winchGeo, material);
    const crank = new THREE.Mesh(winchHandleGeo, stainlessMat);
    crank.position.set(0.09 * scaleFactor, 0.085 * scaleFactor, 0);
    const knob = new THREE.Mesh(winchKnobGeo, podDarkMat);
    knob.position.set(0.19 * scaleFactor, 0.085 * scaleFactor, 0);
    group.add(drum, crank, knob);
    exteriorRiggingGroup.add(group);
    registerInteractive(group, action, label);
    return group;
  };
  const mainsheetWinch = makeSheetWinch(-B * 0.30, brassMat, 'trim-main-in', 'Mainsheet Winch (Click to Trim)');
  const jibsheetWinch = makeSheetWinch(B * 0.30, stainlessMat, 'trim-jib-in', 'Jib Sheet Winch (Click to Trim)');

  const transomMountLocal = rawToLocal(
    meta.shipFamily === 'j80' ? 0.24 : 45.0,
    meta.shipFamily === 'j80' ? -0.18 : 145.0,
    meta.shipFamily === 'j80' ? -3.14 : -795.0,
  );
  const vaneGroup = new THREE.Group();
  vaneGroup.position.copy(transomMountLocal);
  exteriorRiggingGroup.add(vaneGroup);

  const vanePostGeo = new THREE.CylinderGeometry(0.014 * scaleFactor, 0.016 * scaleFactor, 0.42 * scaleFactor, 8);
  const vaneGeo = new THREE.BoxGeometry(0.014 * scaleFactor, 0.22 * scaleFactor, 0.11 * scaleFactor);
  const vaneMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.42, metalness: 0.15 });
  disposables.push(vanePostGeo, vaneGeo, vaneMat);
  const vanePost = new THREE.Mesh(vanePostGeo, stainlessMat);
  vanePost.position.set(0, 0.18 * scaleFactor, 0);
  vaneGroup.add(vanePost);
  const windvanePaddle = new THREE.Mesh(vaneGeo, vaneMat);
  windvanePaddle.position.set(0, 0.38 * scaleFactor, 0.03 * scaleFactor);
  vaneGroup.add(windvanePaddle);
  registerInteractive(windvanePaddle, 'toggle-windvane', 'Windvane Self-Steering Clutch');

  // Auxiliary Propulsion 3D Assembly: Starboard Transom Outboard (small cruisers) OR Underwater Inboard Prop + Exhaust
  const engineStatusMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 0.05,
    roughness: 0.25,
  });
  const outboardCowlMat = new THREE.MeshStandardMaterial({
    color: 0x151e29,
    roughness: 0.28,
    metalness: 0.42,
  });
  const outboardStripeMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.35,
    metalness: 0.2,
  });
  const knobRedMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.3,
    metalness: 0.15,
  });
  disposables.push(engineStatusMat, outboardCowlMat, outboardStripeMat, knobRedMat);

  const propSpinPivot = new THREE.Group();
  const buildPropeller = (radius: number, material: THREE.Material) => {
    const hubGeo = new THREE.ConeGeometry(radius * 0.24, radius * 0.65, 10);
    hubGeo.rotateX(Math.PI / 2);
    const bladeGeo = new THREE.BoxGeometry(radius * 0.26, radius * 0.88, radius * 0.05);
    disposables.push(hubGeo, bladeGeo);
    const hub = new THREE.Mesh(hubGeo, material);
    propSpinPivot.add(hub);
    for (let b = 0; b < 3; b++) {
      const bladeWrap = new THREE.Group();
      bladeWrap.rotation.z = (b * Math.PI * 2) / 3;
      const blade = new THREE.Mesh(bladeGeo, material);
      blade.position.y = radius * 0.48;
      blade.rotation.y = 0.48;
      bladeWrap.add(blade);
      propSpinPivot.add(bladeWrap);
    }
  };

  let outboardPivot: THREE.Group | null = null;
  let outboardLegPivot: THREE.Group | null = null;

  if (spec.engine.type === 'outboard') {
    const outboardMountLocal = rawToLocal(
      meta.shipFamily === 'j80' ? -0.34 : -68.0,
      meta.shipFamily === 'j80' ? -0.18 : 140.0,
      meta.shipFamily === 'j80' ? -3.14 : -795.0,
    );
    const outboardGroup = new THREE.Group();
    outboardGroup.position.copy(outboardMountLocal);
    exteriorRiggingGroup.add(outboardGroup);

    const clampGeo = new THREE.BoxGeometry(0.11 * scaleFactor, 0.13 * scaleFactor, 0.12 * scaleFactor);
    disposables.push(clampGeo);
    const bracketClamp = new THREE.Mesh(clampGeo, stainlessMat);
    bracketClamp.position.set(0, -0.02 * scaleFactor, 0.02 * scaleFactor);
    outboardGroup.add(bracketClamp);

    outboardPivot = new THREE.Group();
    outboardPivot.position.set(0, 0.02 * scaleFactor, 0.11 * scaleFactor);
    outboardGroup.add(outboardPivot);

    outboardLegPivot = new THREE.Group();
    outboardLegPivot.rotation.x = 0.34; // Tilted slightly clear until started
    outboardPivot.add(outboardLegPivot);

    // Lower unit shaft + anti-cavitation plate + torpedo gearcase + skeg
    const shaftLen = 0.62 * scaleFactor;
    const shaftGeo = new THREE.BoxGeometry(0.036 * scaleFactor, shaftLen, 0.085 * scaleFactor);
    const cavPlateGeo = new THREE.BoxGeometry(0.11 * scaleFactor, 0.014 * scaleFactor, 0.15 * scaleFactor);
    const torpedoGeo = new THREE.CylinderGeometry(0.034 * scaleFactor, 0.024 * scaleFactor, 0.18 * scaleFactor, 10);
    torpedoGeo.rotateX(Math.PI / 2);
    const skegGeo = new THREE.BoxGeometry(0.014 * scaleFactor, 0.10 * scaleFactor, 0.09 * scaleFactor);
    // Cowling powerhead + top cap + red racing stripe + tiller arm
    const cowlLowerGeo = new THREE.BoxGeometry(0.19 * scaleFactor, 0.075 * scaleFactor, 0.25 * scaleFactor);
    const cowlUpperGeo = new THREE.BoxGeometry(0.18 * scaleFactor, 0.175 * scaleFactor, 0.24 * scaleFactor);
    const cowlCapGeo = new THREE.BoxGeometry(0.15 * scaleFactor, 0.035 * scaleFactor, 0.20 * scaleFactor);
    const stripeGeo = new THREE.BoxGeometry(0.186 * scaleFactor, 0.024 * scaleFactor, 0.245 * scaleFactor);
    const obTillerGeo = new THREE.CylinderGeometry(0.014 * scaleFactor, 0.018 * scaleFactor, 0.38 * scaleFactor, 8);
    obTillerGeo.rotateX(Math.PI / 2);
    disposables.push(
      shaftGeo,
      cavPlateGeo,
      torpedoGeo,
      skegGeo,
      cowlLowerGeo,
      cowlUpperGeo,
      cowlCapGeo,
      stripeGeo,
      obTillerGeo,
    );

    const shaft = new THREE.Mesh(shaftGeo, outboardCowlMat);
    shaft.position.set(0, -shaftLen * 0.5, 0.02 * scaleFactor);
    const cavPlate = new THREE.Mesh(cavPlateGeo, outboardCowlMat);
    cavPlate.position.set(0, -shaftLen + 0.08 * scaleFactor, 0.03 * scaleFactor);
    const torpedo = new THREE.Mesh(torpedoGeo, outboardCowlMat);
    torpedo.position.set(0, -shaftLen + 0.01 * scaleFactor, 0.04 * scaleFactor);
    const skeg = new THREE.Mesh(skegGeo, outboardCowlMat);
    skeg.position.set(0, -shaftLen - 0.055 * scaleFactor, 0.03 * scaleFactor);

    const cowlLower = new THREE.Mesh(cowlLowerGeo, podDarkMat);
    cowlLower.position.set(0, 0.04 * scaleFactor, 0.04 * scaleFactor);
    const cowlUpper = new THREE.Mesh(cowlUpperGeo, outboardCowlMat);
    cowlUpper.position.set(0, 0.165 * scaleFactor, 0.04 * scaleFactor);
    const cowlCap = new THREE.Mesh(cowlCapGeo, outboardCowlMat);
    cowlCap.position.set(0, 0.265 * scaleFactor, 0.035 * scaleFactor);
    const stripe = new THREE.Mesh(stripeGeo, outboardStripeMat);
    stripe.position.set(0, 0.18 * scaleFactor, 0.04 * scaleFactor);

    const obTiller = new THREE.Mesh(obTillerGeo, podDarkMat);
    obTiller.position.set(-0.04 * scaleFactor, 0.08 * scaleFactor, -0.22 * scaleFactor);
    obTiller.rotation.x = -0.24;

    propSpinPivot.position.set(0, -shaftLen + 0.01 * scaleFactor, 0.135 * scaleFactor);
    buildPropeller(0.105 * scaleFactor, stainlessMat);

    outboardLegPivot.add(
      shaft,
      cavPlate,
      torpedo,
      skeg,
      cowlLower,
      cowlUpper,
      cowlCap,
      stripe,
      obTiller,
      propSpinPivot,
    );
    registerInteractive(outboardGroup, 'toggle-engine', `${spec.engine.name} (Click to Start/Stop)`);
  } else {
    // Inboard Diesel: underwater bronze shaft strut + 3-blade bronze propeller + transom exhaust port
    const inboardPropZ = rudderPosLocal.z - 0.52 * scaleFactor;
    const inboardPropY = -0.42 * scaleFactor;

    const strutGeo = new THREE.BoxGeometry(0.032 * scaleFactor, 0.34 * scaleFactor, 0.11 * scaleFactor);
    const shaftGeo = new THREE.CylinderGeometry(0.022 * scaleFactor, 0.022 * scaleFactor, 0.68 * scaleFactor, 10);
    shaftGeo.rotateX(Math.PI / 2 - 0.18);
    const exhaustBezelGeo = new THREE.CylinderGeometry(0.038 * scaleFactor, 0.038 * scaleFactor, 0.03 * scaleFactor, 12);
    exhaustBezelGeo.rotateX(Math.PI / 2);
    disposables.push(strutGeo, shaftGeo, exhaustBezelGeo);

    const strut = new THREE.Mesh(strutGeo, brassMat);
    strut.position.set(0, inboardPropY + 0.16 * scaleFactor, inboardPropZ - 0.08 * scaleFactor);
    const propShaft = new THREE.Mesh(shaftGeo, stainlessMat);
    propShaft.position.set(0, inboardPropY + 0.06 * scaleFactor, inboardPropZ - 0.32 * scaleFactor);
    propSpinPivot.position.set(0, inboardPropY, inboardPropZ);
    buildPropeller(0.16 * scaleFactor, brassMat);

    const exhaustLocal = rawToLocal(
      meta.shipFamily === 'j80' ? -0.44 : -92.0,
      meta.shipFamily === 'j80' ? -0.54 : 52.0,
      meta.shipFamily === 'j80' ? -3.14 : -795.0,
    );
    const exhaustPort = new THREE.Mesh(exhaustBezelGeo, podDarkMat);
    exhaustPort.position.copy(exhaustLocal);

    exteriorRiggingGroup.add(strut, propShaft, propSpinPivot, exhaustPort);
  }

  // Cockpit Morse Single-Lever Engine Throttle & Status Bezel (interactive on all boats)
  const throttleGroup = new THREE.Group();
  if (spec.hasWheel) {
    throttleGroup.position.set(
      0.16 * scaleFactor,
      wheelHubLocal.y - 0.06 * scaleFactor,
      wheelHubLocal.z - 0.14 * scaleFactor,
    );
  } else {
    throttleGroup.position.set(
      B * 0.28,
      cockpitCenterLocal.y + 0.15 * scaleFactor,
      cockpitCenterLocal.z + 0.06 * scaleFactor,
    );
  }
  exteriorRiggingGroup.add(throttleGroup);

  const thPlateGeo = new THREE.BoxGeometry(0.055 * scaleFactor, 0.12 * scaleFactor, 0.14 * scaleFactor);
  const thBootGeo = new THREE.CylinderGeometry(0.022 * scaleFactor, 0.028 * scaleFactor, 0.028 * scaleFactor, 10);
  thBootGeo.rotateZ(Math.PI / 2);
  const thArmGeo = new THREE.CylinderGeometry(0.011 * scaleFactor, 0.013 * scaleFactor, 0.14 * scaleFactor, 8);
  const thKnobGeo = new THREE.SphereGeometry(0.026 * scaleFactor, 10, 8);
  const thLedGeo = new THREE.SphereGeometry(0.013 * scaleFactor, 8, 6);
  disposables.push(thPlateGeo, thBootGeo, thArmGeo, thKnobGeo, thLedGeo);

  const thPlate = new THREE.Mesh(thPlateGeo, stainlessMat);
  const thBoot = new THREE.Mesh(thBootGeo, podDarkMat);
  thBoot.position.set(0.028 * scaleFactor, 0.01 * scaleFactor, 0);
  const thLed = new THREE.Mesh(thLedGeo, engineStatusMat);
  thLed.position.set(0.03 * scaleFactor, 0.045 * scaleFactor, -0.045 * scaleFactor);

  const throttleLeverPivot = new THREE.Group();
  throttleLeverPivot.position.set(0.04 * scaleFactor, 0.01 * scaleFactor, 0);
  const thArm = new THREE.Mesh(thArmGeo, stainlessMat);
  thArm.position.set(0, 0.07 * scaleFactor, 0);
  const thKnob = new THREE.Mesh(thKnobGeo, knobRedMat);
  thKnob.position.set(0, 0.145 * scaleFactor, 0);
  throttleLeverPivot.add(thArm, thKnob);

  throttleGroup.add(thPlate, thBoot, thLed, throttleLeverPivot);
  registerInteractive(throttleGroup, 'toggle-engine', `${spec.engine.name} Throttle (Click to Start/Stop)`);

  // Bow Anchor & Rode Line tucked cleanly on bow stemhead
  const anchorGroup = new THREE.Group();
  const shankGeo = new THREE.BoxGeometry(0.035 * scaleFactor, 0.035 * scaleFactor, 0.26 * scaleFactor);
  const flukeGeo = new THREE.ConeGeometry(0.08 * scaleFactor, 0.15 * scaleFactor, 4);
  disposables.push(shankGeo, flukeGeo);
  const shank = new THREE.Mesh(shankGeo, stainlessMat);
  const fluke = new THREE.Mesh(flukeGeo, stainlessMat);
  fluke.rotation.x = Math.PI / 2;
  fluke.position.set(0, -0.025 * scaleFactor, -0.13 * scaleFactor);
  anchorGroup.add(shank, fluke);
  anchorGroup.position.set(
    0,
    forestayTackLocal.y - 0.03 * scaleFactor,
    forestayTackLocal.z + 0.08 * scaleFactor,
  );
  exteriorRiggingGroup.add(anchorGroup);
  registerInteractive(anchorGroup, 'toggle-anchor', 'Bow Anchor & Windlass');

  const chainGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, forestayTackLocal.y - 0.04 * scaleFactor, forestayTackLocal.z),
    new THREE.Vector3(0, -3.5, forestayTackLocal.z - L * 0.35),
  ]);
  const chainMat = new THREE.LineBasicMaterial({ color: 0xf59e0b });
  disposables.push(chainGeo, chainMat);
  const anchorChainLine = new THREE.Line(chainGeo, chainMat);
  anchorChainLine.visible = false;
  exteriorRiggingGroup.add(anchorChainLine);

  // Camera anchors: helm follows GLB cockpit; cabin uses standalone proceduralCabin room.
  const helmEyeLocal = rawToLocal(raw.helmEyeRaw[0], raw.helmEyeRaw[1], raw.helmEyeRaw[2]);
  const helmLookLocal = rawToLocal(raw.helmLookRaw[0], raw.helmLookRaw[1], raw.helmLookRaw[2]);

  const {
    cabinRoomGroup,
    cabinEyeLocal,
    cabinLookLocal,
    cabinStations,
    cabinLight,
    cabinLampMat,
    vhfScreenMat,
    windvaneBtnMat,
    breakerMeshes,
  } = buildProceduralCabin(textures, isSoftwareGl, disposables, registerInteractive);
  hullPivot.add(cabinRoomGroup);

  const setViewMode = (mode: CameraViewMode) => {
    const inCabin = mode === 'first-person-cabin';
    exteriorHolder.visible = !inCabin;
    exteriorRiggingGroup.visible = !inCabin;
    cabinRoomGroup.visible = inCabin;
  };

  return {
    root,
    hullPivot,
    boomPivot,
    mainsailMesh,
    jibMesh,
    staysailMesh,
    rudderMesh,
    helmControlMesh,
    mainsheetWinch,
    jibsheetWinch,
    windvanePaddle,
    compassCardMesh,
    navLightMat,
    portNavMat,
    stbdNavMat,
    cabinLight,
    cabinLampMat,
    vhfScreenMat,
    windvaneBtnMat,
    engineStatusMat,
    propSpinPivot,
    throttleLeverPivot,
    outboardPivot,
    outboardLegPivot,
    anchorGroup,
    anchorChainLine,
    breakerMeshes,
    telltales,
    interactables,
    helmEyeLocal,
    helmLookLocal,
    cabinEyeLocal,
    cabinLookLocal,
    cabinStations,
    deckLengthM: L,
    hullLengthM: L,
    hullBeamM: B,
    hullScaleFactor: scaleFactor,
    cabinRoofBounds: {
      minX: -B * 0.3,
      maxX: B * 0.3,
      minZ: -L * 0.25,
      maxZ: L * 0.12,
    },
    exteriorModelId,
    jibStayAxis,
    staysailStayAxis,
    setViewMode,
    isExteriorReady: () => exteriorReady,
    dispose: () => {
      disposed = true;
      if (loadedExteriorClone) {
        exteriorHolder.remove(loadedExteriorClone);
      }
      disposables.forEach((d) => d.dispose());
    },
  };
}

export function syncBoatVisuals(
  boat: BuiltBoat,
  state: SimulationState,
  elapsedSec: number,
  waveMotion?: { heaveM: number; pitchRad: number; rollRad: number },
): void {
  boat.root.rotation.y = -(state.headingDeg * Math.PI) / 180;
  const heelRad = (state.heelDeg * Math.PI) / 180;
  const pitchDamp = Math.max(0.5, state.vesselCfg?.pitchDampening ?? 1.0);
  const wavePitch =
    ((state.wavePitchDeg ?? 0) * Math.PI) / 180 +
    (waveMotion
      ? waveMotion.pitchRad / pitchDamp
      : Math.sin(elapsedSec * 0.85) * ((0.01 + state.weather.waveHeightM * 0.006) / pitchDamp));
  const waveRoll = waveMotion
    ? waveMotion.rollRad * 0.75
    : Math.cos(elapsedSec * 0.72) * (0.009 + state.weather.waveHeightM * 0.007);
  boat.hullPivot.rotation.z = heelRad + waveRoll;
  boat.hullPivot.rotation.x = wavePitch;
  const heave = waveMotion
    ? waveMotion.heaveM + 0.025
    : Math.sin(elapsedSec * 0.95) * (0.04 + state.weather.waveHeightM * 0.03);
  boat.hullPivot.position.y = heave;

  const rudRad = (state.rudderAngleDeg * Math.PI) / 180;
  boat.rudderMesh.rotation.y = rudRad;
  if (boat.helmControlMesh) {
    boat.helmControlMesh.rotation.y = -rudRad * 0.7;
    boat.helmControlMesh.rotation.z = rudRad * 2.2;
  }
  boat.mainsheetWinch.rotation.y = (state.mainsheetPct / 100) * Math.PI * 2;
  boat.jibsheetWinch.rotation.y = (state.jibsheetPct / 100) * Math.PI * 2;

  boat.compassCardMesh.rotation.z = (state.headingDeg * Math.PI) / 180;

  const boomSide = state.boomSide ?? -Math.sign(state.apparentWindAngleDeg || -1);
  const boomRad = ((state.boomAngleDeg ?? boomSide * 28) * Math.PI) / 180;
  const luffFlutter = state.isLuffing ? Math.sin(elapsedSec * 18) * 0.09 : 0;
  boat.boomPivot.rotation.y = boomRad + luffFlutter;

  const mainUp = state.mainDeployed ?? true;
  boat.mainsailMesh.visible = mainUp;
  if (mainUp) {
    const reefScaleY = state.reefLevel === 0 ? 1.0 : state.reefLevel === 1 ? 0.73 : 0.48;
    boat.mainsailMesh.scale.set(
      boomSide * (0.7 + (1 - state.mainsheetPct / 100) * 0.65),
      reefScaleY,
      1.0,
    );
  }

  boat.telltales.forEach((tt, idx) => {
    tt.visible = mainUp;
    if (!mainUp) return;
    tt.rotation.y = state.isLuffing
      ? Math.sin(elapsedSec * 22 + idx * 1.4) * 0.65
      : Math.sin(elapsedSec * 4.5 + idx) * 0.06;
  });

  boat.jibMesh.visible = state.jibDeployed;
  if (state.jibDeployed) {
    const jibOut = ((100 - state.jibsheetPct) / 100) * 0.52 + 0.06;
    boat.jibMesh.quaternion.setFromAxisAngle(
      boat.jibStayAxis,
      boomSide * jibOut + luffFlutter * 0.7,
    );
    boat.jibMesh.scale.x = boomSide * (0.75 + (1 - state.jibsheetPct / 100) * 0.5);
  }

  if (boat.staysailMesh && boat.staysailStayAxis) {
    boat.staysailMesh.visible = state.staysailDeployed;
    if (state.staysailDeployed) {
      const stayOut = ((100 - state.jibsheetPct) / 100) * 0.38 + 0.05;
      boat.staysailMesh.quaternion.setFromAxisAngle(
        boat.staysailStayAxis,
        boomSide * stayOut + luffFlutter * 0.5,
      );
      boat.staysailMesh.scale.x = boomSide * (0.78 + (1 - state.jibsheetPct / 100) * 0.42);
    }
  }

  boat.windvanePaddle.rotation.y =
    state.autopilotMode === 'windvane' ? Math.sin(elapsedSec * 2.5) * 0.15 : 0;

  boat.anchorGroup.visible = !state.anchor.deployed;
  boat.anchorChainLine.visible = state.anchor.deployed;

  boat.navLightMat.emissiveIntensity = state.electrical.navLights ? 2.2 : 0.0;
  boat.portNavMat.emissiveIntensity = state.electrical.navLights ? 1.8 : 0.0;
  boat.stbdNavMat.emissiveIntensity = state.electrical.navLights ? 1.8 : 0.0;
  boat.cabinLight.intensity = state.electrical.cabinLights ? 1.2 : 0.0;
  boat.cabinLampMat.emissiveIntensity = state.electrical.cabinLights ? 1.2 : 0.05;
  boat.vhfScreenMat.emissiveIntensity = state.electrical.vhfRadio ? 0.95 : 0.15;
  boat.windvaneBtnMat.emissiveIntensity =
    state.autopilotMode === 'windvane' ? 1.4 : state.autopilotMode === 'compass' ? 0.65 : 0.15;
  boat.windvaneBtnMat.emissive.setHex(state.autopilotMode === 'compass' ? 0xf59e0b : 0x10b981);

  const engine = state.engine;
  boat.propSpinPivot.rotation.z = engine?.propSpinRad ?? 0;
  boat.throttleLeverPivot.rotation.x = -((engine?.throttlePct ?? 0) / 100) * 0.65;
  if (boat.outboardPivot) {
    boat.outboardPivot.rotation.y = rudRad * 0.68;
  }
  if (boat.outboardLegPivot) {
    const targetTilt = engine?.running ? 0 : 0.34;
    boat.outboardLegPivot.rotation.x += (targetTilt - boat.outboardLegPivot.rotation.x) * 0.18;
  }
  const inGear = Math.abs(engine?.throttlePct ?? 0) >= 4;
  boat.engineStatusMat.emissiveIntensity = engine?.running ? (inGear ? 1.8 : 1.0) : 0.05;
  boat.engineStatusMat.emissive.setHex(engine?.running ? (inGear ? 0x10b981 : 0xf59e0b) : 0x475569);

  Object.entries(boat.breakerMeshes).forEach(([key, mesh]) => {
    const isOn = Boolean(state.electrical[key as keyof typeof state.electrical]);
    const mat = mesh.material as THREE.MeshStandardMaterial;
    mat.color.setHex(isOn ? 0x10b981 : 0x475569);
    mat.emissive.setHex(isOn ? 0x10b981 : 0x000000);
    mat.emissiveIntensity = isOn ? 0.85 : 0.0;
    mesh.rotation.x = isOn ? -0.25 : 0.25;
  });
}
