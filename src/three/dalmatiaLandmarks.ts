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
  trueScale?: boolean;
}

/**
 * Builds Dalmatian harbors, authentic textured stone Riva promenades with tidal waterline bands,
 * harbor steps, marina pontoons, stern-to moored yachts (`yaw = PI`), OSM-placed coastal townhouses
 * with true pitched terracotta roofs, pebble beaches, suhozidi walls, and 8 Adriatic monuments.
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
  const trueScale = extras?.trueScale ?? false;
  const pScale = trueScale ? 3.5 : 1.0;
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
      const h = trueScale ? Math.min(12.2, 2.8 + b.levels * 2.35) : Math.min(5.6, 2.2 + b.levels * 1.0);
      // Orient pitched ridge along the longer building footprint axis
      const wideX = b.widthM >= b.depthM;
      const ridgeYaw = wideX ? b.yawRad : b.yawRad + Math.PI * 0.5;
      const spanAlongRidge = wideX ? b.widthM : b.depthM;
      const spanAcrossRidge = wideX ? b.depthM : b.widthM;
      const ySink = trueScale ? 0.6 : 0.35;

      dummy.position.set(b.x, b.y + h * 0.5 - ySink, b.z);
      dummy.rotation.set(0, b.yawRad, 0);
      dummy.scale.set(b.widthM, h, b.depthM);
      dummy.updateMatrix();
      bodyInst.setMatrixAt(i, dummy.matrix);
      wallTone.setHex(wallSwatches[i % wallSwatches.length]);
      bodyInst.setColorAt(i, wallTone);

      const roofH = trueScale
        ? Math.min(2.9, Math.max(1.4, spanAcrossRidge * 0.25))
        : Math.min(1.65, Math.max(0.75, spanAcrossRidge * 0.32));
      dummy.position.set(b.x, b.y + h - ySink - 0.02, b.z);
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

        dummy.position.set(mx, trueScale ? 1.0 : 0.65, mz);
        dummy.rotation.set(0, ang, 0);
        dummy.scale.set(len, trueScale ? 2.4 : 1.55, p.widthM);
        dummy.updateMatrix();
        stonePierInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(mx, 0.05, mz);
        dummy.scale.set(len + 0.12, trueScale ? 1.2 : 0.85, p.widthM + 0.14);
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
        dummy.position.set((p.x1 + p.x2) * 0.5, trueScale ? 0.45 : 0.42, (p.z1 + p.z2) * 0.5);
        dummy.rotation.set(0, ang, 0);
        dummy.scale.set(len, trueScale ? 0.9 : 0.65, p.widthM);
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
      dummy.position.set(b.x, trueScale ? 0.14 : 0.14, b.z);
      dummy.rotation.set(0, b.yawRad, 0);
      dummy.scale.set(b.lengthM * 0.5, trueScale ? 0.85 : 1.0, trueScale ? 5.8 : 3.8);
      dummy.updateMatrix();
      beachInst.setMatrixAt(i, dummy.matrix);
    }
    beachInst.instanceMatrix.needsUpdate = true;
    beachInst.receiveShadow = !isSw;
    beachInst.frustumCulled = false;
    group.add(beachInst);
  }

  // 5. Authentic Dalmatian Ports along passage corridor (Shoreline-grounded Stone Riva + Townhouses + Yachts + 8 Monuments)
  const portWindowZ = trueScale ? 26000 : 3900;
  const portPadX = trueScale ? 26000 : 2500;
  for (let pIdx = 0; pIdx < ports.length; pIdx += 1) {
    const port = ports[pIdx];
    if (
      Math.abs(port.shoreZ) > portWindowZ ||
      port.shoreX < -portPadX ||
      port.shoreX > routeLengthM + portPadX
    ) {
      continue;
    }

    const rng = seededRng(202611 + pIdx * 97);
    const harbor = new THREE.Group();
    harbor.position.set(port.shoreX, 0, port.shoreZ);
    harbor.rotation.y = port.yawRad;

    const townGroup = new THREE.Group();
    townGroup.scale.setScalar(pScale);
    harbor.add(townGroup);

    // A. Compact shoreline-grounded pale limestone Riva promenade + wet tidal masonry apron tucked into shore curve
    const quayWetBase = new THREE.Mesh(boxGeo, wetStoneMat);
    quayWetBase.scale.set(3.4, 0.72, 21.0);
    quayWetBase.position.set(-1.2, -0.04, 0);
    townGroup.add(quayWetBase);

    const quayMain = new THREE.Mesh(boxGeo, stoneMidMat);
    quayMain.scale.set(3.2, 0.95, 20.5);
    quayMain.position.set(-1.3, 0.48, 0);
    quayMain.castShadow = !isSw;
    quayMain.receiveShadow = !isSw;
    townGroup.add(quayMain);

    const quayCoping = new THREE.Mesh(boxGeo, stoneMat);
    quayCoping.scale.set(0.45, 0.16, 20.8);
    quayCoping.position.set(0.25, 1.0, 0);
    townGroup.add(quayCoping);

    // Solid Old Town stone embankment backing the waterfront houses inside the terrain edge
    if (port.hubId !== 'croatia-sibenik') {
      const townTerrace = new THREE.Mesh(boxGeo, stoneMidMat);
      townTerrace.scale.set(7.2, 1.05, 19.6);
      townTerrace.position.set(-5.8, 0.42, 0);
      townTerrace.receiveShadow = !isSw;
      townGroup.add(townTerrace);
    }

    // Harbor stone steps descending cleanly into the water
    for (let s = 0; s < 3; s += 1) {
      const step = new THREE.Mesh(boxGeo, s === 2 ? wetStoneMat : stoneMat);
      step.scale.set(0.42, 0.24, 2.2);
      step.position.set(0.65 + s * 0.34, 0.68 - s * 0.26, -7.8);
      townGroup.add(step);
    }

    // Compact breakwater mole with wet waterline masonry + floating marina finger pontoon
    const moleWet = new THREE.Mesh(boxGeo, wetStoneMat);
    moleWet.scale.set(7.6, 0.6, 2.3);
    moleWet.position.set(3.8, -0.02, -10.5);
    townGroup.add(moleWet);

    const mole = new THREE.Mesh(boxGeo, stoneShadeMat);
    mole.scale.set(7.4, 0.78, 2.1);
    mole.position.set(3.8, 0.52, -10.5);
    mole.castShadow = !isSw;
    mole.receiveShadow = !isSw;
    townGroup.add(mole);

    const fingerPontoon = new THREE.Mesh(boxGeo, pontoonMat);
    fingerPontoon.scale.set(6.0, 0.24, 1.0);
    fingerPontoon.position.set(3.4, 0.24, 8.5);
    townGroup.add(fingerPontoon);

    // Close-range waterfront detail group toggled by distance LOD
    const nearDetails = new THREE.Group();
    townGroup.add(nearDetails);
    lodDetails.push(nearDetails);

    // Mooring bollards & harbor café umbrellas
    for (let bz = -9.0; bz <= 9.0; bz += 3.6) {
      const bollard = new THREE.Mesh(bollardGeo, ironMat);
      bollard.scale.setScalar(0.44);
      bollard.position.set(0.25, 1.24, bz);
      nearDetails.add(bollard);
    }
    if (port.hubId !== 'croatia-kornati' && port.hubId !== 'croatia-sibenik') {
      for (const uz of [-6.0, -2.0, 2.0, 6.0]) {
        const pole = new THREE.Mesh(cylGeo, ironMat);
        pole.scale.set(0.022, 1.1, 0.022);
        pole.position.set(-1.3, 1.48, uz);
        nearDetails.add(pole);

        const canopy = new THREE.Mesh(coneGeo, Math.round(uz) % 4 === 0 ? umbrellaMatA : umbrellaMatB);
        canopy.scale.set(0.75, 0.26, 0.75);
        canopy.position.set(-1.3, 2.08, uz);
        nearDetails.add(canopy);
      }
    }

    // B. Stern-to moored yachts scaled at true 1:1 size (~10m hull, 12.2m mast) when trueScale is active
    const berthOffsetsZ = trueScale ? [-26, -15, -4, 7, 18, 29] : [-7.0, -3.5, 0, 3.5, 7.0];
    for (let b = 0; b < berthOffsetsZ.length; b += 1) {
      if (rng() < 0.14) continue;
      const bz = berthOffsetsZ[b];
      const yacht = new THREE.Group();
      yacht.position.set(trueScale ? 7.2 : 3.4, trueScale ? 0.12 : 0.08, bz);
      yacht.rotation.y = Math.PI;
      yacht.scale.setScalar(trueScale ? 1.0 : 0.34);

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

      for (const side of [-0.36, 0.36]) {
        const line = new THREE.Mesh(lineGeo, ropeMat);
        line.scale.set(0.45, 1.6, 0.45);
        line.rotation.z = Math.PI / 2 - 0.16;
        line.position.set(trueScale ? 0.55 : 1.25, 0.72, (trueScale ? bz / pScale : bz) + side);
        nearDetails.add(line);
      }
    }

    // C. Dalmatian Old Town waterfront townhouses proportionally grounded on shore terrain
    const numHouses = port.hubId === 'croatia-kornati' ? 2 : port.hubId === 'croatia-sibenik' ? 0 : 9;
    for (let h = 0; h < numHouses; h += 1) {
      const hz =
        port.hubId === 'croatia-kornati'
          ? -3 + h * 5.5
          : -8.6 + h * (17.2 / Math.max(1, numHouses - 1)) + (rng() - 0.5) * 0.5;
      const hx =
        port.hubId === 'croatia-kornati'
          ? -4.5 - h * 1.4
          : -3.6 - (h % 3) * 2.3 - rng() * 0.7;
      const w = 2.0 + rng() * 0.9;
      const d = 1.8 + rng() * 0.7;
      const ht = port.hubId === 'croatia-kornati' ? 1.5 + h * 0.2 : 1.8 + (h % 3) * 0.5 + rng() * 0.4;

      const houseMat = h % 2 === 0 ? stoneMat : stoneMidMat;
      const house = new THREE.Mesh(boxGeo, houseMat);
      house.scale.set(d, ht, w);
      house.position.set(hx, ht * 0.5 + 0.85, hz);
      house.castShadow = !isSw;
      house.receiveShadow = !isSw;
      townGroup.add(house);

      const roofH = Math.min(0.95, Math.max(0.5, d * 0.36));
      const roof = new THREE.Mesh(
        pitchedRoofGeo,
        port.hubId === 'croatia-kornati'
          ? slateMat
          : h % 4 === 0
            ? terracottaDarkMat
            : terracottaMat,
      );
      roof.rotation.y = Math.PI * 0.5;
      roof.scale.set(w * 1.10, roofH, d * 1.14);
      roof.position.set(hx, ht + 0.84, hz);
      roof.castShadow = !isSw;
      townGroup.add(roof);

      const chimney = new THREE.Mesh(boxGeo, stoneMat);
      chimney.scale.set(0.2, 0.4, 0.2);
      chimney.position.set(hx - d * 0.18, ht + 0.84 + roofH * 0.72, hz + w * 0.25);
      nearDetails.add(chimney);

      const winRows = ht > 2.2 ? [0.44, 0.76] : [0.62];
      for (const wr of winRows) {
        for (const wzOff of [-w * 0.26, 0, w * 0.26]) {
          const win = new THREE.Mesh(boxGeo, windowMat);
          win.scale.set(0.06, 0.44, 0.32);
          win.position.set(hx + d * 0.5 + 0.01, ht * wr + 0.85, hz + wzOff);
          nearDetails.add(win);

          const shutter = new THREE.Mesh(boxGeo, shutterMat);
          shutter.scale.set(0.06, 0.44, 0.15);
          shutter.position.set(hx + d * 0.5 + 0.02, ht * wr + 0.85, hz + wzOff + 0.24);
          nearDetails.add(shutter);
        }
      }
    }

    // D. Refined Venetian / Dalmatian Campanile Bell Tower (~28m at 1:1 trueScale)
    if (port.hubId !== 'croatia-kornati' && port.hubId !== 'croatia-sibenik') {
      const cx = -7.6;
      const cz = -4.6;
      const baseTier = new THREE.Mesh(boxGeo, stoneMidMat);
      baseTier.scale.set(1.4, 1.6, 1.4);
      baseTier.position.set(cx, 1.5, cz);
      townGroup.add(baseTier);

      const shaft = new THREE.Mesh(boxGeo, stoneMat);
      shaft.scale.set(1.15, 3.4, 1.15);
      shaft.position.set(cx, 3.9, cz);
      shaft.castShadow = !isSw;
      townGroup.add(shaft);

      const belfryCore = new THREE.Mesh(boxGeo, windowMat);
      belfryCore.scale.set(0.8, 0.9, 0.8);
      belfryCore.position.set(cx, 6.0, cz);
      townGroup.add(belfryCore);
      for (const sx of [-0.4, 0.4]) {
        for (const sz of [-0.4, 0.4]) {
          const pier = new THREE.Mesh(boxGeo, stoneMat);
          pier.scale.set(0.2, 0.98, 0.2);
          pier.position.set(cx + sx, 6.0, cz + sz);
          townGroup.add(pier);
        }
      }

      const cornice = new THREE.Mesh(boxGeo, stoneMat);
      cornice.scale.set(1.3, 0.22, 1.3);
      cornice.position.set(cx, 6.6, cz);
      townGroup.add(cornice);

      const spire = new THREE.Mesh(octConeGeo, stoneMidMat);
      spire.scale.set(0.55, 1.4, 0.55);
      spire.position.set(cx, 7.4, cz);
      townGroup.add(spire);
    }

    // E. Signature Monument per Dalmatian Port (grounded proportionally on town shore)
    if (port.hubId === 'croatia-zadar') {
      const organSteps = new THREE.Mesh(boxGeo, stoneMat);
      organSteps.scale.set(1.4, 0.55, 7.2);
      organSteps.position.set(0.5, 0.24, 6.2);
      townGroup.add(organSteps);

      const rotundaBase = new THREE.Mesh(cylGeo, stoneMat);
      rotundaBase.scale.set(2.5, 3.8, 2.5);
      rotundaBase.position.set(-7.2, 2.6, 3.2);
      rotundaBase.castShadow = !isSw;
      townGroup.add(rotundaBase);

      for (const apseAng of [-0.6, 0, 0.6]) {
        const apse = new THREE.Mesh(cylGeo, stoneMidMat);
        apse.scale.set(0.85, 3.2, 0.85);
        apse.position.set(-7.2 + Math.cos(apseAng) * 2.2, 2.3, 3.2 + Math.sin(apseAng) * 2.2);
        townGroup.add(apse);
      }

      const rotundaDrum = new THREE.Mesh(cylGeo, stoneMidMat);
      rotundaDrum.scale.set(1.6, 2.1, 1.6);
      rotundaDrum.position.set(-7.2, 5.4, 3.2);
      townGroup.add(rotundaDrum);

      const rotundaCap = new THREE.Mesh(coneGeo, terracottaDarkMat);
      rotundaCap.scale.set(1.85, 1.2, 1.85);
      rotundaCap.position.set(-7.2, 7.0, 3.2);
      townGroup.add(rotundaCap);
    } else if (port.hubId === 'croatia-kornati') {
      const dryWallA = new THREE.Mesh(boxGeo, stoneShadeMat);
      dryWallA.scale.set(0.45, 0.55, 7.5);
      dryWallA.position.set(-4.6, 1.05, 0.8);
      townGroup.add(dryWallA);

      const dryWallB = new THREE.Mesh(boxGeo, stoneShadeMat);
      dryWallB.scale.set(4.8, 0.55, 0.45);
      dryWallB.position.set(-7.0, 1.05, 4.5);
      townGroup.add(dryWallB);
    } else if (port.hubId === 'croatia-sibenik') {
      const bastion = new THREE.Mesh(cylGeo, stoneMidMat);
      bastion.scale.set(3.2, 2.6, 3.2);
      bastion.position.set(2.8, 1.2, -9.5);
      bastion.castShadow = !isSw;
      townGroup.add(bastion);

      const upperDeck = new THREE.Mesh(boxGeo, stoneMat);
      upperDeck.scale.set(4.8, 1.6, 4.2);
      upperDeck.position.set(1.0, 1.0, -8.5);
      townGroup.add(upperDeck);
    } else if (port.hubId === 'croatia-skradin') {
      for (const jz of [-4.5, 4.5]) {
        const jetty = new THREE.Mesh(boxGeo, pontoonMat);
        jetty.scale.set(5.2, 0.22, 0.9);
        jetty.position.set(2.8, 0.22, jz);
        townGroup.add(jetty);
      }

      const belfryBase = new THREE.Mesh(boxGeo, stoneMidMat);
      belfryBase.scale.set(2.0, 3.8, 2.0);
      belfryBase.position.set(-6.8, 2.6, 2.8);
      belfryBase.castShadow = !isSw;
      townGroup.add(belfryBase);

      const belfryArch = new THREE.Mesh(boxGeo, windowMat);
      belfryArch.scale.set(0.95, 0.95, 0.95);
      belfryArch.position.set(-6.8, 4.8, 2.8);
      townGroup.add(belfryArch);

      const belfryCap = new THREE.Mesh(coneGeo, terracottaMat);
      belfryCap.scale.set(1.5, 1.15, 1.5);
      belfryCap.position.set(-6.8, 5.85, 2.8);
      townGroup.add(belfryCap);
    } else if (port.hubId === 'croatia-split') {
      const palaceFacade = new THREE.Mesh(boxGeo, stoneMat);
      palaceFacade.scale.set(2.4, 4.6, 17.5);
      palaceFacade.position.set(-4.2, 3.0, 1.0);
      palaceFacade.castShadow = !isSw;
      townGroup.add(palaceFacade);

      for (let az = -6.5; az <= 8.5; az += 2.2) {
        const pilaster = new THREE.Mesh(boxGeo, stoneShadeMat);
        pilaster.scale.set(0.45, 3.8, 0.48);
        pilaster.position.set(-2.9, 2.8, az);
        townGroup.add(pilaster);
      }

      const domnius = new THREE.Mesh(boxGeo, stoneMat);
      domnius.scale.set(1.5, 9.2, 1.5);
      domnius.position.set(-7.6, 5.6, 2.0);
      domnius.castShadow = !isSw;
      townGroup.add(domnius);
    } else if (port.hubId === 'croatia-hvar') {
      const arsenal = new THREE.Mesh(boxGeo, stoneMidMat);
      arsenal.scale.set(3.2, 2.8, 7.2);
      arsenal.position.set(-4.4, 2.1, -1.5);
      townGroup.add(arsenal);

      const forticaWall = new THREE.Mesh(boxGeo, stoneMat);
      forticaWall.scale.set(5.2, 3.6, 9.0);
      forticaWall.position.set(-18, 12.5, 3.5);
      forticaWall.castShadow = !isSw;
      townGroup.add(forticaWall);

      const forticaTurret = new THREE.Mesh(cylGeo, stoneShadeMat);
      forticaTurret.scale.set(1.5, 4.5, 1.5);
      forticaTurret.position.set(-16, 13.5, 7.5);
      townGroup.add(forticaTurret);
    } else if (port.hubId === 'croatia-korcula') {
      const rampart = new THREE.Mesh(boxGeo, stoneMat);
      rampart.scale.set(1.6, 3.2, 17.0);
      rampart.position.set(-4.0, 2.3, 0);
      rampart.castShadow = !isSw;
      townGroup.add(rampart);

      const revelinTower = new THREE.Mesh(cylGeo, stoneMidMat);
      revelinTower.scale.set(2.0, 5.2, 2.0);
      revelinTower.position.set(-3.2, 3.4, -5.5);
      revelinTower.castShadow = !isSw;
      townGroup.add(revelinTower);

      const revelinCap = new THREE.Mesh(coneGeo, terracottaDarkMat);
      revelinCap.scale.set(2.15, 1.35, 2.15);
      revelinCap.position.set(-3.2, 6.6, -5.5);
      townGroup.add(revelinCap);
    } else if (port.hubId === 'croatia-dubrovnik') {
      const seaWall = new THREE.Mesh(boxGeo, stoneMat);
      seaWall.scale.set(1.8, 4.4, 19.0);
      seaWall.position.set(-3.8, 2.8, 0);
      seaWall.castShadow = !isSw;
      townGroup.add(seaWall);

      const bokar = new THREE.Mesh(cylGeo, stoneMidMat);
      bokar.scale.set(2.2, 4.8, 2.2);
      bokar.position.set(-2.0, 2.9, 8.5);
      bokar.castShadow = !isSw;
      townGroup.add(bokar);

      const minceta = new THREE.Mesh(cylGeo, stoneMat);
      minceta.scale.set(2.6, 6.8, 2.6);
      minceta.position.set(-10.0, 5.2, -5.0);
      minceta.castShadow = !isSw;
      townGroup.add(minceta);

      const mincetaCrown = new THREE.Mesh(cylGeo, slateMat);
      mincetaCrown.scale.set(2.8, 0.75, 2.8);
      mincetaCrown.position.set(-10.0, 8.9, -5.0);
      townGroup.add(mincetaCrown);
    }

    group.add(harbor);
  }

  const lodMaxDist = trueScale ? 2600 : 760;
  const updateLod = (cameraWorldPos: THREE.Vector3) => {
    for (let i = 0; i < lodDetails.length; i += 1) {
      const dGroup = lodDetails[i];
      _lodPos.setFromMatrixPosition(dGroup.matrixWorld);
      dGroup.visible = _lodPos.distanceTo(cameraWorldPos) < lodMaxDist;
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
