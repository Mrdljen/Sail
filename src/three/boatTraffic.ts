import * as THREE from 'three';
import {
  createCroatiaRouteFrame,
  croatiaDepthAtPassage,
  croatiaPassageIsOnLand,
  croatiaSceneClearanceM,
} from '../world/croatiaCoast.js';
import { CROATIA_NM_TO_WORLD_M, PASSAGE_NM_TO_WORLD_M } from '../world/navigationTerrain';
import { sampleSpectralHeight, type WindSeaFieldState } from '../sim/oceanConfig';
import { getRawBoatDimensions, loadSanitizedGltfTemplate } from './boatBuilder';
import { placeCoastalAsset } from './coastalAssets';
import type { ProceduralTextureSet } from './proceduralTextures';

export type TrafficVesselKind = 'sailboat' | 'glb-sloop' | 'ferry' | 'motorboat' | 'fishing' | 'anchored-sloop';

interface TrafficVessel {
  root: THREE.Group;
  hullPivot: THREE.Group;
  wakeMesh: THREE.Mesh | null;
  kind: TrafficVesselKind;
  /** Route-frame (x, z) in world meters relative to route departure origin */
  anchorX: number;
  anchorZ: number;
  dirX: number;
  dirZ: number;
  legLenM: number;
  progress: number;
  speedMs: number;
  directionSign: 1 | -1;
  phaseOffset: number;
  lengthM: number;
  heelSign: number;
  isAnchored: boolean;
}

export interface AdriaticTrafficSystem {
  group: THREE.Group;
  configureRoute: (
    routeKey: string,
    croatiaFrame: ReturnType<typeof createCroatiaRouteFrame> | null,
    totalDistanceNm: number,
    playerInitXNm: number,
    playerInitZNm: number,
  ) => void;
  update: (
    elapsedSec: number,
    dt: number,
    worldOffsetX: number,
    worldOffsetZ: number,
    waveHeightM: number,
    windSeaState: WindSeaFieldState,
    trueWindDirDeg: number,
    croatiaFrame: ReturnType<typeof createCroatiaRouteFrame> | null,
  ) => void;
  dispose: () => void;
}

function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds an instanced/pooled fleet of animated Adriatic sailboats (reusing cached GLTF templates +
 * varied charter cruisers), coastal ferries, fishing trawlers, motorboats, and anchored cove boats.
 */
export function createAdriaticTrafficSystem(
  isSoftwareGl: boolean,
  textures: ProceduralTextureSet,
): AdriaticTrafficSystem {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  let disposed = false;

  const targetCount = isSoftwareGl ? 18 : 28;
  const vessels: TrafficVessel[] = [];
  let configuredRouteKey = '__uninit__';

  // Shared materials
  const whiteHullMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.35, metalness: 0.08 });
  const navyHullMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.38, metalness: 0.1 });
  const tealHullMat = new THREE.MeshStandardMaterial({ color: 0x1b5e68, roughness: 0.4, metalness: 0.08 });
  const redHullMat = new THREE.MeshStandardMaterial({ color: 0x8f3429, roughness: 0.44, metalness: 0.06 });
  const ferryBlueMat = new THREE.MeshStandardMaterial({ color: 0x0f4c81, roughness: 0.42, metalness: 0.12 });
  const cabinWhiteMat = new THREE.MeshStandardMaterial({ color: 0xeae5da, roughness: 0.6 });
  const teakMat = new THREE.MeshStandardMaterial({ color: 0x8f6239, roughness: 0.8 });
  const mastMat = new THREE.MeshStandardMaterial({ color: 0xdbe3ec, metalness: 0.72, roughness: 0.3 });
  const sailCreamMat = new THREE.MeshStandardMaterial({
    color: 0xf9f6ee,
    map: textures.sailCloth,
    roughness: 0.72,
    side: THREE.DoubleSide,
  });
  const sailStripeMat = new THREE.MeshStandardMaterial({
    color: 0xeee5d0,
    map: textures.sailCloth,
    roughness: 0.75,
    side: THREE.DoubleSide,
  });
  const orangeDeckMat = new THREE.MeshStandardMaterial({ color: 0xc86332, roughness: 0.7 });
  const wakeRibbonMat = new THREE.MeshBasicMaterial({
    map: textures.wakeRadial,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  disposables.push(
    whiteHullMat,
    navyHullMat,
    tealHullMat,
    redHullMat,
    ferryBlueMat,
    cabinWhiteMat,
    teakMat,
    mastMat,
    sailCreamMat,
    sailStripeMat,
    orangeDeckMat,
    wakeRibbonMat,
  );

  // Shared geometries
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const bowConeGeo = new THREE.ConeGeometry(0.5, 1, 6);
  bowConeGeo.rotateX(-Math.PI / 2); // nose toward -Z
  const mastGeo = new THREE.CylinderGeometry(0.05, 0.08, 1, 6);
  const wakeGeo = new THREE.PlaneGeometry(3.2, 14);
  wakeGeo.rotateX(-Math.PI / 2);

  // Tapered triangular mainsail & jib geometries (oriented in boat-local +Z stern, -Z bow)
  const mainSailGeo = new THREE.BufferGeometry();
  mainSailGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        0, 1.3, -0.4,
        0, 11.4, 0.15,
        0.35, 1.3, 3.6,
      ],
      3,
    ),
  );
  mainSailGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 0], 2));
  mainSailGeo.computeVertexNormals();

  const jibSailGeo = new THREE.BufferGeometry();
  jibSailGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        0, 1.2, -4.4,
        0, 10.6, -0.5,
        0.28, 1.3, -1.2,
      ],
      3,
    ),
  );
  jibSailGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 0], 2));
  jibSailGeo.computeVertexNormals();

  disposables.push(boxGeo, bowConeGeo, mastGeo, wakeGeo, mainSailGeo, jibSailGeo);

  const hullPalette = [whiteHullMat, navyHullMat, tealHullMat, whiteHullMat, redHullMat];

  const createRiggedSloop = (scaleLen: number, hullMat: THREE.Material, reefed: boolean, sailsUp: boolean): THREE.Group => {
    const g = new THREE.Group();
    const s = scaleLen / 10.0;

    const hull = new THREE.Mesh(boxGeo, hullMat);
    hull.scale.set(2.9 * s, 1.15 * s, 6.4 * s);
    hull.position.set(0, 0.18 * s, 0.8 * s);
    g.add(hull);

    const bow = new THREE.Mesh(bowConeGeo, hullMat);
    bow.scale.set(2.9 * s, 1.15 * s, 3.6 * s);
    bow.position.set(0, 0.22 * s, -4.1 * s);
    g.add(bow);

    const coachroof = new THREE.Mesh(boxGeo, cabinWhiteMat);
    coachroof.scale.set(1.9 * s, 0.68 * s, 3.5 * s);
    coachroof.position.set(0, 0.92 * s, -0.3 * s);
    g.add(coachroof);

    const cockpit = new THREE.Mesh(boxGeo, teakMat);
    cockpit.scale.set(2.1 * s, 0.16 * s, 2.2 * s);
    cockpit.position.set(0, 0.78 * s, 2.5 * s);
    g.add(cockpit);

    const mast = new THREE.Mesh(mastGeo, mastMat);
    mast.scale.set(s, 11.8 * s, s);
    mast.position.set(0, 6.2 * s, -0.5 * s);
    g.add(mast);

    const boom = new THREE.Mesh(boxGeo, mastMat);
    boom.scale.set(0.08 * s, 0.08 * s, 4.1 * s);
    boom.position.set(0, 1.65 * s, 1.55 * s);
    g.add(boom);

    if (sailsUp) {
      const main = new THREE.Mesh(mainSailGeo, reefed ? sailStripeMat : sailCreamMat);
      main.scale.set(s, (reefed ? 0.75 : 1.0) * s, s);
      g.add(main);

      const jib = new THREE.Mesh(jibSailGeo, sailCreamMat);
      jib.scale.set(s, s, s);
      g.add(jib);
    }

    return g;
  };

  const createCoastalFerry = (scaleLen: number): THREE.Group => {
    const g = new THREE.Group();
    const s = scaleLen / 40.0;

    const hull = new THREE.Mesh(boxGeo, ferryBlueMat);
    hull.scale.set(9.2 * s, 3.2 * s, 32 * s);
    hull.position.set(0, 1.1 * s, 0);
    g.add(hull);

    const bow = new THREE.Mesh(bowConeGeo, ferryBlueMat);
    bow.scale.set(9.2 * s, 3.2 * s, 9 * s);
    bow.position.set(0, 1.2 * s, -20.5 * s);
    g.add(bow);

    const carDeck = new THREE.Mesh(boxGeo, whiteHullMat);
    carDeck.scale.set(8.6 * s, 2.6 * s, 26 * s);
    carDeck.position.set(0, 3.8 * s, 1 * s);
    g.add(carDeck);

    const bridge = new THREE.Mesh(boxGeo, cabinWhiteMat);
    bridge.scale.set(7.4 * s, 2.2 * s, 12 * s);
    bridge.position.set(0, 6.0 * s, -3.5 * s);
    g.add(bridge);

    const funnel = new THREE.Mesh(boxGeo, ferryBlueMat);
    funnel.scale.set(1.8 * s, 2.4 * s, 2.6 * s);
    funnel.position.set(0, 7.6 * s, 4.5 * s);
    g.add(funnel);

    return g;
  };

  const createMotorOrFishing = (kind: 'motorboat' | 'fishing', lengthM: number): THREE.Group => {
    const g = new THREE.Group();
    const s = lengthM / 11.0;

    const hull = new THREE.Mesh(boxGeo, kind === 'fishing' ? tealHullMat : whiteHullMat);
    hull.scale.set(3.2 * s, 1.3 * s, 7.4 * s);
    hull.position.set(0, 0.25 * s, 0.5 * s);
    g.add(hull);

    const bow = new THREE.Mesh(bowConeGeo, kind === 'fishing' ? tealHullMat : whiteHullMat);
    bow.scale.set(3.2 * s, 1.3 * s, 3.4 * s);
    bow.position.set(0, 0.3 * s, -4.8 * s);
    g.add(bow);

    const house = new THREE.Mesh(boxGeo, cabinWhiteMat);
    house.scale.set(2.3 * s, 1.45 * s, 3.2 * s);
    house.position.set(0, 1.4 * s, kind === 'fishing' ? -1.4 * s : 0.2 * s);
    g.add(house);

    if (kind === 'fishing') {
      const boomPole = new THREE.Mesh(mastGeo, orangeDeckMat);
      boomPole.scale.set(s, 5.2 * s, s);
      boomPole.position.set(0, 3.2 * s, 1.2 * s);
      g.add(boomPole);
    }
    return g;
  };

  const attachGlbSailboatAsync = (vessel: TrafficVessel, modelId: 'j80-lite' | 'sergei-lite', targetLen: number) => {
    void loadSanitizedGltfTemplate(modelId)
      .then((template) => {
        if (disposed) return;
        const raw = getRawBoatDimensions(modelId);
        const clone = template.clone(true);
        const s = targetLen / raw.rawHullLength;
        clone.scale.setScalar(s);
        clone.rotation.y = Math.PI;
        clone.position.set(0, -raw.rawWaterlineY * s, raw.rawCenterZ * s);

        // Remove placeholder hull boxes, keep sail triangles & mast or add clean sails
        const hullPivot = vessel.hullPivot;
        while (hullPivot.children.length > 0) {
          hullPivot.remove(hullPivot.children[0]);
        }
        hullPivot.add(clone);

        if (!vessel.isAnchored) {
          const sSail = targetLen / 10.0;
          const main = new THREE.Mesh(mainSailGeo, sailCreamMat);
          main.scale.set(sSail, sSail, sSail);
          const jib = new THREE.Mesh(jibSailGeo, sailCreamMat);
          jib.scale.set(sSail, sSail, sSail);
          hullPivot.add(main, jib);
        }
      })
      .catch(() => {
        // Fallback procedural hull remains visible seamlessly
      });
  };

  for (let i = 0; i < targetCount; i += 1) {
    const root = new THREE.Group();
    const hullPivot = new THREE.Group();
    root.add(hullPivot);

    let kind: TrafficVesselKind;
    let lengthM = 10.5;
    if (i < 2) {
      kind = 'ferry';
      lengthM = 38 + i * 8;
      hullPivot.add(createCoastalFerry(lengthM));
    } else if (i < 6) {
      kind = 'glb-sloop';
      lengthM = 8.5 + (i % 3) * 2.2;
      hullPivot.add(createRiggedSloop(lengthM, hullPalette[i % hullPalette.length], i % 2 === 1, true));
    } else if (i < targetCount - 8) {
      kind = 'sailboat';
      lengthM = 9.0 + (i % 5) * 1.6;
      hullPivot.add(createRiggedSloop(lengthM, hullPalette[i % hullPalette.length], i % 3 === 0, true));
    } else if (i < targetCount - 4) {
      kind = i % 2 === 0 ? 'fishing' : 'motorboat';
      lengthM = kind === 'fishing' ? 12.5 : 10.2;
      hullPivot.add(createMotorOrFishing(kind, lengthM));
    } else {
      kind = 'anchored-sloop';
      lengthM = 10.0 + (i % 3) * 1.8;
      if (i === targetCount - 1) {
        // Real CC0 coastal skiff tethered near harbor/anchorage
        placeCoastalAsset(hullPivot, 'rowboat', {
          x: 0,
          y: 0.05,
          z: 0,
          targetHeightM: 1.1,
          rotY: 0,
          isSoftwareGl,
          isDisposed: () => disposed,
        });
      } else {
        hullPivot.add(createRiggedSloop(lengthM, hullPalette[i % hullPalette.length], false, false));
      }
    }

    const isAnchored = kind === 'anchored-sloop';
    let wakeMesh: THREE.Mesh | null = null;
    if (!isAnchored) {
      wakeMesh = new THREE.Mesh(wakeGeo, wakeRibbonMat);
      wakeMesh.position.set(0, 0.05, lengthM * 0.55 + 6.5);
      wakeMesh.scale.set(lengthM / 11, 1, Math.max(0.8, lengthM / 12));
      root.add(wakeMesh);
    }

    // Re-register GLTF replacement if glb-sloop
    const vesselObj: TrafficVessel = {
      root,
      hullPivot,
      wakeMesh,
      kind,
      anchorX: 0,
      anchorZ: 0,
      dirX: 1,
      dirZ: 0,
      legLenM: 500,
      progress: 0.5,
      speedMs: isAnchored ? 0 : kind === 'ferry' ? 6.2 : kind === 'motorboat' ? 4.8 : 2.6,
      directionSign: 1,
      phaseOffset: i * 1.73,
      lengthM,
      heelSign: i % 2 === 0 ? 1 : -1,
      isAnchored,
    };

    if (kind === 'glb-sloop') {
      attachGlbSailboatAsync(vesselObj, i % 2 === 0 ? 'sergei-lite' : 'j80-lite', lengthM);
    }

    vessels.push(vesselObj);
    group.add(root);
  }

  const configureRoute = (
    routeKey: string,
    croatiaFrame: ReturnType<typeof createCroatiaRouteFrame> | null,
    totalDistanceNm: number,
    playerInitXNm: number,
    playerInitZNm: number,
  ) => {
    if (configuredRouteKey === routeKey) return;
    configuredRouteKey = routeKey;
    const rng = seededRng(20261201);

    const isCroatia = Boolean(croatiaFrame);
    const nmToM = isCroatia ? CROATIA_NM_TO_WORLD_M : PASSAGE_NM_TO_WORLD_M;
    const minPlayerDistM = isCroatia ? 130 : 70;

    const toSceneFromPassageNm = (xNm: number, zNm: number): { x: number; z: number } => {
      if (croatiaFrame) {
        return {
          x: (xNm * croatiaFrame.forward.east + zNm * croatiaFrame.left.east) * nmToM,
          z: -(xNm * croatiaFrame.forward.north + zNm * croatiaFrame.left.north) * nmToM,
        };
      }
      return {
        x: xNm * nmToM,
        z: zNm * nmToM,
      };
    };

    const isWaterClear = (xNm: number, zNm: number, kind: TrafficVesselKind): boolean => {
      const distPlayerM = Math.hypot(
        (xNm - playerInitXNm) * nmToM,
        (zNm - playerInitZNm) * nmToM,
      );
      if (distPlayerM < minPlayerDistM) return false;
      if (!croatiaFrame) {
        return xNm >= 2.2 && xNm <= totalDistanceNm - 2.2;
      }
      if (croatiaPassageIsOnLand(croatiaFrame, xNm, zNm)) return false;
      const minClearM = kind === 'ferry' ? 140 : 85;
      if (croatiaSceneClearanceM(croatiaFrame, xNm, zNm, nmToM) < minClearM) {
        return false;
      }
      const minDepthM = kind === 'ferry' ? 6 : 3;
      if (croatiaDepthAtPassage(croatiaFrame, xNm, zNm) < minDepthM) {
        return false;
      }
      return true;
    };

    for (let i = 0; i < vessels.length; i += 1) {
      const v = vessels[i];
      // Place the first ~16 vessels inside the immediate starting channel & bays so the sea is visibly lively on launch
      const nearStart = i < 16;
      let placed = false;

      for (let attempt = 0; attempt < 56; attempt += 1) {
        const xNm = nearStart
          ? playerInitXNm + (rng() - 0.18) * (isCroatia ? 7.5 : 28)
          : rng() * totalDistanceNm;
        const zNm = nearStart
          ? playerInitZNm + (rng() - 0.5) * (isCroatia ? 6.5 : 26)
          : (rng() - 0.5) * (isCroatia ? 14 : 44);

        if (!isWaterClear(xNm, zNm, v.kind)) continue;

        const headingLocal = rng() * Math.PI * 2;
        const legLenM = v.isAnchored
          ? 0
          : isCroatia
            ? (v.kind === 'ferry' ? 950 : 350) + rng() * 850
            : (v.kind === 'ferry' ? 420 : 260) + rng() * 480;
        const legLenNm = legLenM / nmToM;
        const dXNm = Math.cos(headingLocal) * legLenNm;
        const dZNm = Math.sin(headingLocal) * legLenNm;

        // Verify quarter points and endpoint of leg stay in open water
        if (
          v.isAnchored ||
          (isWaterClear(xNm + dXNm * 0.25, zNm + dZNm * 0.25, v.kind) &&
            isWaterClear(xNm + dXNm * 0.5, zNm + dZNm * 0.5, v.kind) &&
            isWaterClear(xNm + dXNm * 0.75, zNm + dZNm * 0.75, v.kind) &&
            isWaterClear(xNm + dXNm, zNm + dZNm, v.kind))
        ) {
          const pA = toSceneFromPassageNm(xNm, zNm);
          const pB = toSceneFromPassageNm(xNm + Math.cos(headingLocal), zNm + Math.sin(headingLocal));
          const dx = pB.x - pA.x;
          const dz = pB.z - pA.z;
          const dNorm = Math.max(1e-4, Math.hypot(dx, dz));
          v.anchorX = pA.x;
          v.anchorZ = pA.z;
          v.dirX = dx / dNorm;
          v.dirZ = dz / dNorm;
          v.legLenM = legLenM;
          v.progress = rng();
          v.directionSign = rng() < 0.5 ? 1 : -1;
          placed = true;
          break;
        }
      }

      v.root.visible = placed;
    }
  };

  const update = (
    elapsedSec: number,
    dt: number,
    worldOffsetX: number,
    worldOffsetZ: number,
    waveHeightM: number,
    windSeaState: WindSeaFieldState,
    trueWindDirDeg: number,
    croatiaFrame: ReturnType<typeof createCroatiaRouteFrame> | null,
  ) => {
    const waveScale = THREE.MathUtils.clamp(waveHeightM, 0.25, 3.6) * 0.48;
    const windRad = THREE.MathUtils.degToRad(trueWindDirDeg);

    for (let i = 0; i < vessels.length; i += 1) {
      const v = vessels[i];
      if (!v.root.visible) continue;

      if (!v.isAnchored && v.legLenM > 1) {
        v.progress += (v.speedMs * dt * v.directionSign) / v.legLenM;
        if (v.progress >= 1) {
          v.progress = 1;
          v.directionSign = -1;
        } else if (v.progress <= 0) {
          v.progress = 0;
          v.directionSign = 1;
        }
      }

      const worldX = v.anchorX + v.dirX * (v.progress * v.legLenM);
      const worldZ = v.anchorZ + v.dirZ * (v.progress * v.legLenM);
      const localX = worldX - worldOffsetX;
      const localZ = worldZ - worldOffsetZ;

      // Cull update math for very distant vessels beyond fog horizon
      const distSq = localX * localX + localZ * localZ;
      if (distSq > 18000 * 18000) {
        v.root.position.set(localX, -10, localZ);
        continue;
      }

      const heave = sampleSpectralHeight(
        localX,
        localZ,
        worldOffsetX,
        worldOffsetZ,
        elapsedSec + v.phaseOffset * 0.2,
        waveScale,
        windSeaState,
      );

      v.root.position.set(localX, heave, localZ);

      if (v.isAnchored) {
        // Swing gently into wind/current at anchor
        v.root.rotation.y = -windRad + Math.sin(elapsedSec * 0.22 + v.phaseOffset) * 0.14;
      } else {
        const vx = v.dirX * v.directionSign;
        const vz = v.dirZ * v.directionSign;
        // Boat model forward is -Z -> yaw = atan2(-vx, -vz)
        v.root.rotation.y = Math.atan2(-vx, -vz);
      }

      const pitchOsc = Math.sin(elapsedSec * 1.15 + v.phaseOffset) * (0.015 + waveHeightM * 0.014);
      const rollOsc = Math.cos(elapsedSec * 0.92 + v.phaseOffset) * (0.018 + waveHeightM * 0.016);
      const sailHeel =
        v.kind === 'sailboat' || v.kind === 'glb-sloop'
          ? v.heelSign * (0.06 + Math.min(0.16, waveHeightM * 0.05))
          : 0;
      v.hullPivot.rotation.set(pitchOsc, 0, rollOsc + sailHeel);

      if (v.wakeMesh) {
        v.wakeMesh.visible = distSq < 4500 * 4500;
      }
    }
    void croatiaFrame;
  };

  return {
    group,
    configureRoute,
    update,
    dispose: () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
    },
  };
}
