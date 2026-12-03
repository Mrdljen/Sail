import * as THREE from 'three';
import type {
  CroatiaPortAnchor,
  CroatiaSceneBeach,
  CroatiaSceneBuilding,
  CroatiaScenePier,
} from '../world/croatiaTerrain';
import type { ProceduralTextureSet } from './proceduralTextures';

export interface DalmatiaTownPack {
  group: THREE.Group;
  updateLod: (cameraWorldPos: THREE.Vector3) => void;
  dispose: () => void;
}

const PALETTE = {
  limestone: 0xe2dac9,
  limestoneMid: 0xd0c7b5,
  limestoneShade: 0xb2aa9b,
  wetTidalStone: 0x4b453c,
  terracotta: 0xa8553a,
  terracottaDark: 0x8c4430,
  slateRoof: 0xb8af9d,
  ironDark: 0x2b3137,
  shutterGreen: 0x36523f,
  windowGlass: 0x1b262e,
  hullWhite: 0xf2eee5,
  hullNavy: 0x203852,
  hullTeak: 0x91643f,
  ropeLine: 0xd2c7af,
  pebbleBeach: 0xe6decb,
  pontoonWood: 0x836141,
};

const _lodPos = new THREE.Vector3();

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
 * Unit pitched saddle/gable roof (`x in [-0.5, 0.5]`, `y in [0, 1]`, `z in [-0.5, 0.5]`).
 * Ridge spans along local X at `z = 0, y = 1`, sloping down to eaves at `z = +/-0.5, y = 0`.
 * Prevents the toy-house pyramid tent silhouette caused by 4-sided ConeGeometry.
 */
function createPitchedRoofGeo(): THREE.BufferGeometry {
  const hw = 0.5;
  const hd = 0.5;
  const h = 1.0;

  // Non-indexed so roof slopes and stone gable end triangles have crisp architectural normals & proper tile UVs
  const positions = new Float32Array([
    // Front slope (+Z eaves up to ridge)
    -hw, 0, hd,   hw, 0, hd,   hw, h, 0,
    -hw, 0, hd,   hw, h, 0,   -hw, h, 0,
    // Back slope (-Z eaves up to ridge)
     hw, 0, -hd, -hw, 0, -hd, -hw, h, 0,
     hw, 0, -hd, -hw, h, 0,    hw, h, 0,
    // Left gable wall (-X)
    -hw, 0, -hd, -hw, 0, hd,  -hw, h, 0,
    // Right gable wall (+X)
     hw, 0, hd,   hw, 0, -hd,  hw, h, 0,
    // Bottom soffit
    -hw, 0, -hd,  hw, 0, -hd,  hw, 0, hd,
    -hw, 0, -hd,  hw, 0, hd,  -hw, 0, hd,
  ]);

  const uvs = new Float32Array([
    // Front slope: tiles run vertically along slope (V) and across width (U)
    0, 0,   1.6, 0,   1.6, 1.0,
    0, 0,   1.6, 1.0, 0, 1.0,
    // Back slope
    0, 0,   1.6, 0,   1.6, 1.0,
    0, 0,   1.6, 1.0, 0, 1.0,
    // Left gable
    0, 0,   1, 0,   0.5, 1,
    // Right gable
    0, 0,   1, 0,   0.5, 1,
    // Soffit
    0, 0,   1, 0,   1, 1,
    0, 0,   1, 1,   0, 1,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

export interface DalmatiaExtras {
  buildings: CroatiaSceneBuilding[];
  piers: CroatiaScenePier[];
  beaches: CroatiaSceneBeach[];
  textures?: ProceduralTextureSet;
  isSoftwareGl?: boolean;
}

/**
 * Builds Dalmatian harbors, authentic textured stone Riva promenades with tidal waterline bands,
 * harbor steps, marina pontoons, stern-to moored yachts (`yaw = PI`), OSM-placed coastal townhouses
 * with true pitched terracotta roofs, pebble beaches, suhozidi walls, and 7 Adriatic monuments.
 */
export function buildDalmatiaHarborsAndWalls(
  ports: CroatiaPortAnchor[],
  walls: Float32Array,
  routeLengthM: number,
  extras?: DalmatiaExtras,
): DalmatiaTownPack {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const lodDetails: THREE.Group[] = [];
  const isSw = extras?.isSoftwareGl ?? false;
  const textures = extras?.textures;

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const stoneBumpProps = textures?.stoneQuayBump
    ? { bumpMap: textures.stoneQuayBump, bumpScale: 0.08 }
    : {};
  const coastBumpProps = textures?.coastTerrainBump
    ? { bumpMap: textures.coastTerrainBump, bumpScale: 0.09 }
    : {};

  const stoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.limestone,
      ...(textures?.stoneQuayTex ? { map: textures.stoneQuayTex } : {}),
      ...stoneBumpProps,
      roughness: 0.88,
      metalness: 0.02,
    }),
  );
  const stoneMidMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.limestoneMid,
      ...(textures?.stoneQuayTex ? { map: textures.stoneQuayTex } : {}),
      ...stoneBumpProps,
      roughness: 0.9,
      metalness: 0.02,
    }),
  );
  const stoneShadeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.limestoneShade,
      ...(textures?.stoneQuayTex ? { map: textures.stoneQuayTex } : {}),
      roughness: 0.92,
      metalness: 0.03,
    }),
  );
  const wetStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.wetTidalStone,
      ...(textures?.stoneQuayTex ? { map: textures.stoneQuayTex } : {}),
      ...stoneBumpProps,
      roughness: 0.42,
      metalness: 0.05,
    }),
  );
  const osmWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      ...(textures?.stoneQuayTex ? { map: textures.stoneQuayTex } : {}),
      ...stoneBumpProps,
      roughness: 0.88,
      metalness: 0.02,
    }),
  );
  const osmRoofMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      ...(textures?.terracottaRoofTex ? { map: textures.terracottaRoofTex } : {}),
      roughness: 0.82,
      metalness: 0.02,
    }),
  );
  const terracottaMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.terracotta,
      ...(textures?.terracottaRoofTex ? { map: textures.terracottaRoofTex } : {}),
      roughness: 0.80,
      metalness: 0.03,
    }),
  );
  const terracottaDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.terracottaDark,
      ...(textures?.terracottaRoofTex ? { map: textures.terracottaRoofTex } : {}),
      roughness: 0.84,
      metalness: 0.03,
    }),
  );
  const slateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.slateRoof,
      ...(textures?.stoneQuayTex ? { map: textures.stoneQuayTex } : {}),
      roughness: 0.88,
      metalness: 0.03,
    }),
  );
  const ironMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.ironDark, roughness: 0.52, metalness: 0.65 }),
  );
  const shutterMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.shutterGreen, roughness: 0.76, metalness: 0.04 }),
  );
  const windowMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.windowGlass, roughness: 0.18, metalness: 0.35 }),
  );
  const umbrellaMatA = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf1ece0, roughness: 0.86, side: THREE.DoubleSide }),
  );
  const umbrellaMatB = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xa64430, roughness: 0.86, side: THREE.DoubleSide }),
  );
  const boatHullWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.hullWhite, roughness: 0.36, metalness: 0.08 }),
  );
  const boatHullNavyMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.hullNavy, roughness: 0.4, metalness: 0.1 }),
  );
  const deckTeakMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.hullTeak, roughness: 0.8, metalness: 0.02 }),
  );
  const pontoonMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.pontoonWood, roughness: 0.86, metalness: 0.02 }),
  );
  const pebbleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: PALETTE.pebbleBeach,
      ...(textures?.coastTerrainTex ? { map: textures.coastTerrainTex } : {}),
      ...coastBumpProps,
      roughness: 0.94,
      metalness: 0.01,
    }),
  );
  const ropeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.ropeLine, roughness: 0.9, metalness: 0.0 }),
  );

  // Shared architectural & maritime unit geometries
  const boxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const pitchedRoofGeo = trackGeo(createPitchedRoofGeo());
  const cylGeo = trackGeo(new THREE.CylinderGeometry(1, 1, 1, 18));
  const coneGeo = trackGeo(new THREE.ConeGeometry(1, 1, 16));
  const octConeGeo = trackGeo(new THREE.ConeGeometry(1, 1, 8));
  const bollardGeo = trackGeo(new THREE.CylinderGeometry(0.20, 0.26, 0.72, 10));
  const hullGeo = trackGeo(new THREE.BoxGeometry(7.2, 1.35, 3.05));
  const bowGeo = trackGeo(new THREE.ConeGeometry(1.52, 3.1, 4));
  bowGeo.rotateY(Math.PI / 4);
  bowGeo.rotateZ(Math.PI / 2);
  bowGeo.scale(1.0, 0.45, 0.99);
  const cabinGeo = trackGeo(new THREE.BoxGeometry(4.2, 0.82, 1.95));
  const dodgerGeo = trackGeo(new THREE.BoxGeometry(1.25, 0.65, 1.8));
  const mastGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 12.2, 8));
  const boomGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 4.1, 6));
  boomGeo.rotateZ(Math.PI / 2);
  const lineGeo = trackGeo(new THREE.CylinderGeometry(0.035, 0.035, 1, 5));

  // 1. Instanced dry-stone suhozidi walls on Kornati & limestone terraces
  const wallCount = Math.floor(walls.length / 6);
  if (wallCount > 0) {
    const wallInst = new THREE.InstancedMesh(boxGeo, stoneShadeMat, wallCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < wallCount; i += 1) {
      const o = i * 6;
      const x1 = walls[o];
      const y1 = walls[o + 1];
      const z1 = walls[o + 2];
      const x2 = walls[o + 3];
      const y2 = walls[o + 4];
      const z2 = walls[o + 5];
      const len = Math.max(2, Math.hypot(x2 - x1, z2 - z1));
      const ang = Math.atan2(-(z2 - z1), x2 - x1);
      dummy.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5 + 0.48, (z1 + z2) * 0.5);
      dummy.rotation.set(0, ang, 0);
      dummy.scale.set(len, 1.15, 0.68);
      dummy.updateMatrix();
      wallInst.setMatrixAt(i, dummy.matrix);
    }
    wallInst.instanceMatrix.needsUpdate = true;
    wallInst.castShadow = !isSw;
    wallInst.receiveShadow = !isSw;
    wallInst.frustumCulled = false;
    group.add(wallInst);
  }

  // 2. Real OpenStreetMap Dalmatian Coastal Town Buildings (Instanced limestone walls + true pitched terracotta roofs)
  const osmBlds = extras?.buildings ?? [];
  if (osmBlds.length > 0) {
    const bodyInst = new THREE.InstancedMesh(boxGeo, osmWallMat, osmBlds.length);
    const roofInst = new THREE.InstancedMesh(pitchedRoofGeo, osmRoofMat, osmBlds.length);
    const dummy = new THREE.Object3D();
    const wallTone = new THREE.Color();
    const roofTone = new THREE.Color();
    const wallSwatches = [0xeae2d1, 0xe1d5be, 0xd8cab2, 0xe4d2b4, 0xd3c8b6];
    const roofSwatches = [0xc25b38, 0xb25132, 0xcc6944, 0xa3482b];

    for (let i = 0; i < osmBlds.length; i += 1) {
      const b = osmBlds[i];
      const h = Math.min(5.6, 2.2 + b.levels * 1.0);
      // Orient pitched ridge along the longer building footprint axis
      const wideX = b.widthM >= b.depthM;
      const ridgeYaw = wideX ? b.yawRad : b.yawRad + Math.PI * 0.5;
      const spanAlongRidge = wideX ? b.widthM : b.depthM;
      const spanAcrossRidge = wideX ? b.depthM : b.widthM;

      dummy.position.set(b.x, b.y + h * 0.5 - 0.35, b.z);
      dummy.rotation.set(0, b.yawRad, 0);
      dummy.scale.set(b.widthM, h, b.depthM);
      dummy.updateMatrix();
      bodyInst.setMatrixAt(i, dummy.matrix);
      wallTone.setHex(wallSwatches[i % wallSwatches.length]);
      bodyInst.setColorAt(i, wallTone);

      const roofH = Math.min(1.65, Math.max(0.75, spanAcrossRidge * 0.32));
      dummy.position.set(b.x, b.y + h - 0.37, b.z);
      dummy.rotation.set(0, ridgeYaw, 0);
      dummy.scale.set(spanAlongRidge * 1.07, roofH, spanAcrossRidge * 1.09);
      dummy.updateMatrix();
      roofInst.setMatrixAt(i, dummy.matrix);
      roofTone.setHex(roofSwatches[(i * 7) % roofSwatches.length]);
      roofInst.setColorAt(i, roofTone);
    }
    bodyInst.instanceMatrix.needsUpdate = true;
    if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
    bodyInst.castShadow = !isSw;
    bodyInst.receiveShadow = !isSw;
    bodyInst.frustumCulled = false;

    roofInst.instanceMatrix.needsUpdate = true;
    if (roofInst.instanceColor) roofInst.instanceColor.needsUpdate = true;
    roofInst.castShadow = !isSw;
    roofInst.frustumCulled = false;

    group.add(bodyInst, roofInst);
  }

  // 3. Real OpenStreetMap Piers, Quays, Breakwaters & Marina Pontoons (with wet stone waterline skirt)
  const osmPiers = extras?.piers ?? [];
  if (osmPiers.length > 0) {
    const stoneSegs = osmPiers.filter((p) => p.kind === 0 || p.kind === 2);
    const pontoonSegs = osmPiers.filter((p) => p.kind === 1 || p.kind === 3);
    const dummy = new THREE.Object3D();

    if (stoneSegs.length > 0) {
      const stonePierInst = new THREE.InstancedMesh(boxGeo, stoneMidMat, stoneSegs.length);
      const wetSkirtInst = new THREE.InstancedMesh(boxGeo, wetStoneMat, stoneSegs.length);
      for (let i = 0; i < stoneSegs.length; i += 1) {
        const p = stoneSegs[i];
        const len = Math.max(4, Math.hypot(p.x2 - p.x1, p.z2 - p.z1));
        const ang = Math.atan2(-(p.z2 - p.z1), p.x2 - p.x1);
        const mx = (p.x1 + p.x2) * 0.5;
        const mz = (p.z1 + p.z2) * 0.5;

        dummy.position.set(mx, 0.65, mz);
        dummy.rotation.set(0, ang, 0);
        dummy.scale.set(len, 1.55, p.widthM);
        dummy.updateMatrix();
        stonePierInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(mx, 0.05, mz);
        dummy.scale.set(len + 0.12, 0.85, p.widthM + 0.14);
        dummy.updateMatrix();
        wetSkirtInst.setMatrixAt(i, dummy.matrix);
      }
      stonePierInst.instanceMatrix.needsUpdate = true;
      stonePierInst.receiveShadow = !isSw;
      stonePierInst.frustumCulled = false;
      wetSkirtInst.instanceMatrix.needsUpdate = true;
      wetSkirtInst.frustumCulled = false;
      group.add(stonePierInst, wetSkirtInst);
    }

    if (pontoonSegs.length > 0) {
      const pontoonInst = new THREE.InstancedMesh(boxGeo, pontoonMat, pontoonSegs.length);
      for (let i = 0; i < pontoonSegs.length; i += 1) {
        const p = pontoonSegs[i];
        const len = Math.max(4, Math.hypot(p.x2 - p.x1, p.z2 - p.z1));
        const ang = Math.atan2(-(p.z2 - p.z1), p.x2 - p.x1);
        dummy.position.set((p.x1 + p.x2) * 0.5, 0.42, (p.z1 + p.z2) * 0.5);
        dummy.rotation.set(0, ang, 0);
        dummy.scale.set(len, 0.65, p.widthM);
        dummy.updateMatrix();
        pontoonInst.setMatrixAt(i, dummy.matrix);
      }
      pontoonInst.instanceMatrix.needsUpdate = true;
      pontoonInst.frustumCulled = false;
      group.add(pontoonInst);
    }
  }

  // 4. Real OpenStreetMap White Pebble Beach Strips
  const osmBeaches = extras?.beaches ?? [];
  if (osmBeaches.length > 0) {
    const beachGeo = trackGeo(new THREE.CylinderGeometry(1, 1.15, 0.52, 10));
    const beachInst = new THREE.InstancedMesh(beachGeo, pebbleMat, osmBeaches.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < osmBeaches.length; i += 1) {
      const b = osmBeaches[i];
      dummy.position.set(b.x, 0.14, b.z);
      dummy.rotation.set(0, b.yawRad, 0);
      dummy.scale.set(b.lengthM * 0.5, 1.0, 3.8);
      dummy.updateMatrix();
      beachInst.setMatrixAt(i, dummy.matrix);
    }
    beachInst.instanceMatrix.needsUpdate = true;
    beachInst.receiveShadow = !isSw;
    beachInst.frustumCulled = false;
    group.add(beachInst);
  }

  // 5. Authentic Dalmatian Ports along passage corridor (Stepped Riva + Wet Tidal Band + Townhouses + Yachts + Monuments)
  for (let pIdx = 0; pIdx < ports.length; pIdx += 1) {
    const port = ports[pIdx];
    if (
      Math.abs(port.shoreZ) > 3900 ||
      port.shoreX < -2500 ||
      port.shoreX > routeLengthM + 2500
    ) {
      continue;
    }

    const rng = seededRng(202611 + pIdx * 97);
    const harbor = new THREE.Group();
    harbor.position.set(port.shoreX, 0, port.shoreZ);
    harbor.rotation.y = port.yawRad;

    // A. Stepped pale limestone Riva promenade + dark wet tidal masonry apron (y = -0.3..0.48 m)
    const quayWetBase = new THREE.Mesh(boxGeo, wetStoneMat);
    quayWetBase.scale.set(17.4, 1.0, 102.5);
    quayWetBase.position.set(-2.4, -0.02, 0);
    harbor.add(quayWetBase);

    const quayMain = new THREE.Mesh(boxGeo, stoneMidMat);
    quayMain.scale.set(17, 1.75, 102);
    quayMain.position.set(-2.5, 1.25, 0);
    quayMain.castShadow = !isSw;
    quayMain.receiveShadow = !isSw;
    harbor.add(quayMain);

    const quayCoping = new THREE.Mesh(boxGeo, stoneMat);
    quayCoping.scale.set(1.5, 0.34, 102.4);
    quayCoping.position.set(5.45, 2.24, 0);
    harbor.add(quayCoping);

    // Solid Old Town stone embankment backing the waterfront houses so zero walls hover over water
    const townTerrace = new THREE.Mesh(boxGeo, stoneMidMat);
    townTerrace.scale.set(36, 2.35, 104);
    townTerrace.position.set(-26, 1.05, 0);
    townTerrace.receiveShadow = !isSw;
    harbor.add(townTerrace);

    // Harbor stone steps descending cleanly into the water
    for (let s = 0; s < 3; s += 1) {
      const step = new THREE.Mesh(boxGeo, s === 2 ? wetStoneMat : stoneMat);
      step.scale.set(1.2, 0.45, 7.2);
      step.position.set(6.5 + s * 0.85, 1.4 - s * 0.52, -32);
      harbor.add(step);
    }

    // Breakwater mole with wet waterline masonry + timber fenders & floating marina finger pontoons
    const moleWet = new THREE.Mesh(boxGeo, wetStoneMat);
    moleWet.scale.set(32.3, 0.9, 7.9);
    moleWet.position.set(16, 0.0, -46);
    harbor.add(moleWet);

    const mole = new THREE.Mesh(boxGeo, stoneShadeMat);
    mole.scale.set(32, 1.45, 7.6);
    mole.position.set(16, 1.15, -46);
    mole.castShadow = !isSw;
    mole.receiveShadow = !isSw;
    harbor.add(mole);

    const fingerPontoon = new THREE.Mesh(boxGeo, pontoonMat);
    fingerPontoon.scale.set(24, 0.42, 3.0);
    fingerPontoon.position.set(17, 0.42, 34);
    harbor.add(fingerPontoon);

    // Close-range waterfront detail group toggled by distance LOD (< 760m)
    const nearDetails = new THREE.Group();
    harbor.add(nearDetails);
    lodDetails.push(nearDetails);

    // Mooring bollards & harbor café umbrellas
    for (let bz = -42; bz <= 42; bz += 8.5) {
      const bollard = new THREE.Mesh(bollardGeo, ironMat);
      bollard.position.set(5.4, 2.68, bz);
      nearDetails.add(bollard);
    }
    if (port.hubId !== 'croatia-kornati') {
      for (const uz of [-22, -8, 6, 20]) {
        const pole = new THREE.Mesh(cylGeo, ironMat);
        pole.scale.set(0.045, 2.4, 0.045);
        pole.position.set(-1.8, 3.3, uz);
        nearDetails.add(pole);

        const canopy = new THREE.Mesh(coneGeo, uz % 16 === 0 ? umbrellaMatA : umbrellaMatB);
        canopy.scale.set(1.75, 0.55, 1.75);
        canopy.position.set(-1.8, 4.55, uz);
        nearDetails.add(canopy);
      }
    }

    // B. Stern-to moored yachts along the Riva
    const berthOffsetsZ = [-26, -14, -2, 10, 22];
    for (let b = 0; b < berthOffsetsZ.length; b += 1) {
      if (rng() < 0.14) continue;
      const bz = berthOffsetsZ[b];
      const yacht = new THREE.Group();
      yacht.position.set(14.2, 0.15, bz);
      yacht.rotation.y = Math.PI;

      const hullMat = b % 3 === 1 ? boatHullNavyMat : boatHullWhiteMat;
      const hull = new THREE.Mesh(hullGeo, hullMat);
      hull.position.set(1.2, 0, 0);
      hull.castShadow = !isSw;
      hull.receiveShadow = !isSw;
      yacht.add(hull);

      const bow = new THREE.Mesh(bowGeo, hullMat);
      bow.position.set(-3.9, 0.04, 0);
      bow.castShadow = !isSw;
      yacht.add(bow);

      const coachroof = new THREE.Mesh(cabinGeo, stoneMat);
      coachroof.position.set(-0.35, 0.96, 0);
      yacht.add(coachroof);

      const dodger = new THREE.Mesh(dodgerGeo, shutterMat);
      dodger.position.set(1.65, 1.08, 0);
      yacht.add(dodger);

      const teakCockpit = new THREE.Mesh(boxGeo, deckTeakMat);
      teakCockpit.scale.set(2.4, 0.12, 1.9);
      teakCockpit.position.set(3.2, 0.72, 0);
      yacht.add(teakCockpit);

      const mast = new THREE.Mesh(mastGeo, stoneShadeMat);
      mast.position.set(-0.75, 6.8, 0);
      mast.castShadow = !isSw;
      yacht.add(mast);

      const boom = new THREE.Mesh(boomGeo, stoneShadeMat);
      boom.position.set(1.25, 2.35, 0);
      yacht.add(boom);

      harbor.add(yacht);

      for (const side of [-1.1, 1.1]) {
        const line = new THREE.Mesh(lineGeo, ropeMat);
        line.scale.set(1, 4.4, 1);
        line.rotation.z = Math.PI / 2 - 0.16;
        line.position.set(7.4, 1.45, bz + side);
        nearDetails.add(line);
      }
      const rode = new THREE.Mesh(lineGeo, ropeMat);
      rode.scale.set(1, 5.8, 1);
      rode.rotation.z = -0.95;
      rode.position.set(21.2, -0.7, bz);
      nearDetails.add(rode);
    }

    // C. Rule-based Dalmatian Old Town waterfront townhouses with pitched terracotta roofs, shutters & chimneys
    const numHouses = port.hubId === 'croatia-kornati' ? 2 : 12;
    for (let h = 0; h < numHouses; h += 1) {
      const hz =
        port.hubId === 'croatia-kornati'
          ? -10 + h * 18
          : -41 + h * (82 / Math.max(1, numHouses - 1)) + (rng() - 0.5) * 1.8;
      const hx =
        port.hubId === 'croatia-kornati'
          ? -14 - h * 4
          : -13.5 - (h % 3) * 7.8 - rng() * 2.5;
      const w = 7.4 + rng() * 3.6; // broader street frontage along Z
      const d = 6.2 + rng() * 2.6; // grounded depth along X
      const ht = port.hubId === 'croatia-kornati' ? 3.5 + h * 0.5 : 4.2 + (h % 3) * 1.35 + rng() * 1.1;

      const houseMat = h % 2 === 0 ? stoneMat : stoneMidMat;
      const house = new THREE.Mesh(boxGeo, houseMat);
      house.scale.set(d, ht, w);
      house.position.set(hx, ht * 0.5 + 1.9, hz);
      house.castShadow = !isSw;
      house.receiveShadow = !isSw;
      harbor.add(house);

      const roofH = Math.min(2.6, Math.max(1.35, d * 0.36));
      const roof = new THREE.Mesh(
        pitchedRoofGeo,
        port.hubId === 'croatia-kornati'
          ? slateMat
          : h % 4 === 0
            ? terracottaDarkMat
            : terracottaMat,
      );
      roof.rotation.y = Math.PI * 0.5; // Ridge runs parallel to the harbor waterfront (Z axis)
      roof.scale.set(w * 1.10, roofH, d * 1.14);
      roof.position.set(hx, ht + 1.88, hz);
      roof.castShadow = !isSw;
      harbor.add(roof);

      // Stone chimney + paired seaward windows & Dalmatian green shutters across facade stories
      const chimney = new THREE.Mesh(boxGeo, stoneMat);
      chimney.scale.set(0.45, 0.95, 0.45);
      chimney.position.set(hx - d * 0.18, ht + 1.88 + roofH * 0.72, hz + w * 0.25);
      nearDetails.add(chimney);

      const winRows = ht > 5.2 ? [0.44, 0.76] : [0.62];
      for (const wr of winRows) {
        for (const wzOff of [-w * 0.26, 0, w * 0.26]) {
          const win = new THREE.Mesh(boxGeo, windowMat);
          win.scale.set(0.14, 1.15, 0.84);
          win.position.set(hx + d * 0.5 + 0.02, ht * wr + 1.9, hz + wzOff);
          nearDetails.add(win);

          const shutter = new THREE.Mesh(boxGeo, shutterMat);
          shutter.scale.set(0.14, 1.15, 0.38);
          shutter.position.set(hx + d * 0.5 + 0.04, ht * wr + 1.9, hz + wzOff + 0.62);
          nearDetails.add(shutter);
        }
      }
    }

    // D. Refined Venetian / Dalmatian Campanile Bell Tower (~21m historic proportions matching waterfront townhouses)
    if (port.hubId !== 'croatia-kornati') {
      const cx = -28;
      const cz = -18;
      const baseTier = new THREE.Mesh(boxGeo, stoneMidMat);
      baseTier.scale.set(3.8, 4.4, 3.8);
      baseTier.position.set(cx, 4.0, cz);
      harbor.add(baseTier);

      const shaft = new THREE.Mesh(boxGeo, stoneMat);
      shaft.scale.set(3.1, 9.6, 3.1);
      shaft.position.set(cx, 11.0, cz);
      shaft.castShadow = !isSw;
      harbor.add(shaft);

      // Recessed arched belfry loggia level
      const belfryCore = new THREE.Mesh(boxGeo, windowMat);
      belfryCore.scale.set(2.1, 2.5, 2.1);
      belfryCore.position.set(cx, 17.0, cz);
      harbor.add(belfryCore);
      for (const sx of [-1.05, 1.05]) {
        for (const sz of [-1.05, 1.05]) {
          const pier = new THREE.Mesh(boxGeo, stoneMat);
          pier.scale.set(0.55, 2.7, 0.55);
          pier.position.set(cx + sx, 17.0, cz + sz);
          harbor.add(pier);
        }
      }

      const cornice = new THREE.Mesh(boxGeo, stoneMat);
      cornice.scale.set(3.5, 0.55, 3.5);
      cornice.position.set(cx, 18.6, cz);
      harbor.add(cornice);

      const spire = new THREE.Mesh(octConeGeo, stoneMidMat);
      spire.scale.set(1.5, 3.8, 1.5);
      spire.position.set(cx, 20.8, cz);
      harbor.add(spire);
    }

    // E. Signature Monument per Dalmatian Port
    if (port.hubId === 'croatia-zadar') {
      // Zadar Sea Organ marble steps + Romanesque St. Donatus Rotunda
      const organSteps = new THREE.Mesh(boxGeo, stoneMat);
      organSteps.scale.set(4.8, 1.5, 26);
      organSteps.position.set(7.2, 0.45, 22);
      harbor.add(organSteps);

      const rotundaBase = new THREE.Mesh(cylGeo, stoneMat);
      rotundaBase.scale.set(7.8, 11.2, 7.8);
      rotundaBase.position.set(-22, 7.4, 10);
      rotundaBase.castShadow = !isSw;
      harbor.add(rotundaBase);

      for (const apseAng of [-0.6, 0, 0.6]) {
        const apse = new THREE.Mesh(cylGeo, stoneMidMat);
        apse.scale.set(2.6, 9.6, 2.6);
        apse.position.set(-22 + Math.cos(apseAng) * 6.8, 6.6, 10 + Math.sin(apseAng) * 6.8);
        harbor.add(apse);
      }

      const rotundaDrum = new THREE.Mesh(cylGeo, stoneMidMat);
      rotundaDrum.scale.set(4.9, 6.2, 4.9);
      rotundaDrum.position.set(-22, 15.8, 10);
      harbor.add(rotundaDrum);

      const rotundaCap = new THREE.Mesh(coneGeo, terracottaDarkMat);
      rotundaCap.scale.set(5.6, 3.4, 5.6);
      rotundaCap.position.set(-22, 20.5, 10);
      harbor.add(rotundaCap);
    } else if (port.hubId === 'croatia-kornati') {
      // Authentic Kornati dry-stone shepherd's suhozid enclosure & weathered stone boat slipway (no medieval keep)
      const dryWallA = new THREE.Mesh(boxGeo, stoneShadeMat);
      dryWallA.scale.set(1.1, 1.4, 24);
      dryWallA.position.set(-14, 2.5, 2);
      harbor.add(dryWallA);

      const dryWallB = new THREE.Mesh(boxGeo, stoneShadeMat);
      dryWallB.scale.set(14, 1.4, 1.1);
      dryWallB.position.set(-21, 2.5, 13.5);
      harbor.add(dryWallB);
    } else if (port.hubId === 'croatia-sibenik') {
      const bastion = new THREE.Mesh(cylGeo, stoneMidMat);
      bastion.scale.set(11.5, 8.2, 11.5);
      bastion.position.set(15, 4.0, -36);
      bastion.castShadow = !isSw;
      harbor.add(bastion);

      const upperDeck = new THREE.Mesh(boxGeo, stoneMat);
      upperDeck.scale.set(16, 4.8, 14);
      upperDeck.position.set(8, 3.0, -34);
      harbor.add(upperDeck);
    } else if (port.hubId === 'croatia-split') {
      const palaceFacade = new THREE.Mesh(boxGeo, stoneMat);
      palaceFacade.scale.set(7.2, 13.5, 58);
      palaceFacade.position.set(-11, 8.2, 4);
      palaceFacade.castShadow = !isSw;
      harbor.add(palaceFacade);

      for (let az = -20; az <= 28; az += 6) {
        const pilaster = new THREE.Mesh(boxGeo, stoneShadeMat);
        pilaster.scale.set(1.2, 11.5, 1.4);
        pilaster.position.set(-6.9, 7.6, az);
        harbor.add(pilaster);
      }

      const domnius = new THREE.Mesh(boxGeo, stoneMat);
      domnius.scale.set(4.6, 28, 4.6);
      domnius.position.set(-22, 16, 6);
      domnius.castShadow = !isSw;
      harbor.add(domnius);
    } else if (port.hubId === 'croatia-hvar') {
      const arsenal = new THREE.Mesh(boxGeo, stoneMidMat);
      arsenal.scale.set(9, 8.5, 22);
      arsenal.position.set(-12, 5.8, -4);
      harbor.add(arsenal);

      const forticaWall = new THREE.Mesh(boxGeo, stoneMat);
      forticaWall.scale.set(14, 10, 26);
      forticaWall.position.set(-48, 26, 10);
      forticaWall.castShadow = !isSw;
      harbor.add(forticaWall);

      const forticaTurret = new THREE.Mesh(cylGeo, stoneShadeMat);
      forticaTurret.scale.set(4.2, 12.5, 4.2);
      forticaTurret.position.set(-43, 28, 22);
      harbor.add(forticaTurret);
    } else if (port.hubId === 'croatia-korcula') {
      const rampart = new THREE.Mesh(boxGeo, stoneMat);
      rampart.scale.set(4.5, 9.5, 54);
      rampart.position.set(-10, 6.0, 0);
      rampart.castShadow = !isSw;
      harbor.add(rampart);

      const revelinTower = new THREE.Mesh(cylGeo, stoneMidMat);
      revelinTower.scale.set(5.8, 15, 5.8);
      revelinTower.position.set(-8, 9.2, -16);
      revelinTower.castShadow = !isSw;
      harbor.add(revelinTower);

      const revelinCap = new THREE.Mesh(coneGeo, terracottaDarkMat);
      revelinCap.scale.set(6.2, 3.8, 6.2);
      revelinCap.position.set(-8, 18.5, -16);
      harbor.add(revelinCap);
    } else if (port.hubId === 'croatia-dubrovnik') {
      const seaWall = new THREE.Mesh(boxGeo, stoneMat);
      seaWall.scale.set(5.2, 13.0, 66);
      seaWall.position.set(-9, 7.4, 0);
      seaWall.castShadow = !isSw;
      harbor.add(seaWall);

      const bokar = new THREE.Mesh(cylGeo, stoneMidMat);
      bokar.scale.set(6.8, 14.5, 6.8);
      bokar.position.set(-4, 8.0, 28);
      bokar.castShadow = !isSw;
      harbor.add(bokar);

      const minceta = new THREE.Mesh(cylGeo, stoneMat);
      minceta.scale.set(8.0, 20, 8.0);
      minceta.position.set(-28, 14, -14);
      minceta.castShadow = !isSw;
      harbor.add(minceta);

      const mincetaCrown = new THREE.Mesh(cylGeo, slateMat);
      mincetaCrown.scale.set(8.6, 2.0, 8.6);
      mincetaCrown.position.set(-28, 24.8, -14);
      harbor.add(mincetaCrown);
    }

    group.add(harbor);
  }

  const updateLod = (cameraWorldPos: THREE.Vector3) => {
    for (let i = 0; i < lodDetails.length; i += 1) {
      const dGroup = lodDetails[i];
      _lodPos.setFromMatrixPosition(dGroup.matrixWorld);
      dGroup.visible = _lodPos.distanceTo(cameraWorldPos) < 760;
    }
  };

  return {
    group,
    updateLod,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
