import * as THREE from 'three';
import type { SibenikArchipelagoDetails } from '../world/sibenikAnchorages';
import type { ProceduralTextureSet } from './proceduralTextures';

export interface SibenikHarborDetailsPack {
  group: THREE.Group;
  update: (elapsedSec: number) => void;
  dispose: () => void;
}

/**
 * Unit pitched saddle/gable roof (`x in [-0.5, 0.5]`, `y in [0, 1]`, `z in [-0.5, 0.5]`).
 * Ridge spans along local X (`z = 0, y = 1`), sloping down to eaves at `z = +/-0.5, y = 0`.
 */
function createPitchedRoofGeo(): THREE.BufferGeometry {
  const hw = 0.5;
  const hd = 0.5;
  const h = 1.0;

  const positions = new Float32Array([
    -hw, 0, hd,   hw, 0, hd,   hw, h, 0,
    -hw, 0, hd,   hw, h, 0,   -hw, h, 0,
     hw, 0, -hd, -hw, 0, -hd, -hw, h, 0,
     hw, 0, -hd, -hw, h, 0,    hw, h, 0,
    -hw, 0, -hd, -hw, 0, hd,  -hw, h, 0,
     hw, 0, hd,   hw, 0, -hd,  hw, h, 0,
    -hw, 0, -hd,  hw, 0, -hd,  hw, 0, hd,
    -hw, 0, -hd,  hw, 0, hd,  -hw, 0, hd,
  ]);

  const uvs = new Float32Array([
    0, 0, 1.5, 0, 1.5, 1,
    0, 0, 1.5, 1, 0, 1,
    0, 0, 1.5, 0, 1.5, 1,
    0, 0, 1.5, 1, 0, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Lofted ~10.5 m Adriatic cruising sloop hull oriented with bow pointing +X and stern at -X.
 * Includes tapered flared bow, rounded chine topsides, sheer line rise, and submerged boot-top skirt.
 */
function createCruisingHullGeo(): THREE.BufferGeometry {
  // Stations from stern (x = -5.1) to bow stem (x = +5.3)
  const stations: Array<{ x: number; halfBeam: number; deckY: number; keelY: number }> = [
    { x: -5.1, halfBeam: 1.24, deckY: 1.06, keelY: -0.28 },
    { x: -4.2, halfBeam: 1.48, deckY: 0.98, keelY: -0.34 },
    { x: -2.4, halfBeam: 1.66, deckY: 0.94, keelY: -0.38 },
    { x: -0.2, halfBeam: 1.68, deckY: 0.96, keelY: -0.38 },
    { x: 1.8, halfBeam: 1.46, deckY: 1.04, keelY: -0.34 },
    { x: 3.4, halfBeam: 1.02, deckY: 1.15, keelY: -0.26 },
    { x: 4.5, halfBeam: 0.46, deckY: 1.26, keelY: -0.14 },
    { x: 5.25, halfBeam: 0.05, deckY: 1.36, keelY: 0.02 },
  ];

  // Cross-section profile points from port deck edge -> keel -> starboard deck edge
  const rings: Array<Array<[number, number, number]>> = stations.map((st) => [
    [st.x, st.deckY, -st.halfBeam],
    [st.x, st.deckY * 0.42 + st.keelY * 0.58, -st.halfBeam * 0.88],
    [st.x, st.keelY, -st.halfBeam * 0.34],
    [st.x, st.keelY, st.halfBeam * 0.34],
    [st.x, st.deckY * 0.42 + st.keelY * 0.58, st.halfBeam * 0.88],
    [st.x, st.deckY, st.halfBeam],
  ]);

  const positions: number[] = [];
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  for (let i = 0; i < rings.length - 1; i += 1) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    // Side & bottom hull skins
    for (let k = 0; k < r0.length - 1; k += 1) {
      pushTri(r0[k], r1[k], r1[k + 1]);
      pushTri(r0[k], r1[k + 1], r0[k + 1]);
    }
    // Foredeck cap connecting port deck (0) to starboard deck (5)
    pushTri(r0[0], r0[5], r1[5]);
    pushTri(r0[0], r1[5], r1[0]);
  }

  // Transom stern cap (rings[0])
  const stern = rings[0];
  pushTri(stern[0], stern[1], stern[4]);
  pushTri(stern[0], stern[4], stern[5]);
  pushTri(stern[1], stern[2], stern[3]);
  pushTri(stern[1], stern[3], stern[4]);

  // Bow stem seal (last ring)
  const bow = rings[rings.length - 1];
  pushTri(bow[0], bow[5], bow[4]);
  pushTri(bow[0], bow[4], bow[1]);
  pushTri(bow[1], bow[4], bow[3]);
  pushTri(bow[1], bow[3], bow[2]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Hemispherical geodesic dome shell clipped cleanly at equator so it sits flush on its timber deck. */
function createGeodesicDomeGeo(): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1.0, 1);
  const ni = base.index ? base.toNonIndexed() : base;
  const pos = ni.getAttribute('position') as THREE.BufferAttribute;
  const kept: number[] = [];

  for (let i = 0; i < pos.count; i += 3) {
    const y0 = pos.getY(i);
    const y1 = pos.getY(i + 1);
    const y2 = pos.getY(i + 2);
    if ((y0 + y1 + y2) / 3 >= -0.05) {
      for (let k = 0; k < 3; k += 1) {
        kept.push(pos.getX(i + k), Math.max(0, pos.getY(i + k)), pos.getZ(i + k));
      }
    }
  }

  base.dispose();
  if (ni !== base) ni.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
  geo.computeVertexNormals();
  return geo;
}

// Reusable scratch transforms so `update(elapsedSec)` runs with zero heap allocations
const _scratchMat = new THREE.Matrix4();
const _scratchPos = new THREE.Vector3();
const _scratchQuat = new THREE.Quaternion();
const _scratchScale = new THREE.Vector3();
const _scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * Builds instanced 3D harbor details for Jadrija, Zlarin, Prvić, Obonjan, Tijat, Kaprije,
 * Kakan, Žirje, and Krapanj based on curated Navily harbor & anchorage layouts.
 */
export function createSibenikHarborDetails(
  details: SibenikArchipelagoDetails,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
): SibenikHarborDetailsPack {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Shared materials
  const stoneBump = textures.stoneQuayBump
    ? { bumpMap: textures.stoneQuayBump, bumpScale: 0.08 }
    : {};
  const limestoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe3dac8,
      map: textures.stoneQuayTex,
      ...stoneBump,
      roughness: 0.88,
      metalness: 0.02,
    }),
  );
  const limestoneDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc8bfae,
      map: textures.stoneQuayTex,
      ...stoneBump,
      roughness: 0.90,
      metalness: 0.02,
    }),
  );
  const terracottaMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb45437,
      map: textures.terracottaRoofTex,
      roughness: 0.80,
      metalness: 0.03,
    }),
  );
  const cedarWoodMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9b7048,
      roughness: 0.84,
      metalness: 0.02,
    }),
  );
  const ironMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x262d34, roughness: 0.50, metalness: 0.68 }),
  );
  const stainlessMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd0d7de, roughness: 0.28, metalness: 0.86 }),
  );
  const darkGlassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x18232c, roughness: 0.16, metalness: 0.35 }),
  );
  const whiteTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf4f0e7, roughness: 0.72, metalness: 0.04 }),
  );

  // 1. Navily Mooring Buoys (concession white, Adriatic yellow, konoba terracotta-orange + navy collar + steel eye)
  let buoyBodyInst: THREE.InstancedMesh | null = null;
  let buoyCollarInst: THREE.InstancedMesh | null = null;
  let buoySkirtInst: THREE.InstancedMesh | null = null;
  let buoyRingInst: THREE.InstancedMesh | null = null;

  if (details.buoys.length > 0) {
    const count = details.buoys.length;
    const sphereGeo = trackGeo(new THREE.SphereGeometry(1, 14, 10));
    const skirtGeo = trackGeo(new THREE.CylinderGeometry(0.92, 0.62, 0.44, 12));
    const collarGeo = trackGeo(new THREE.CylinderGeometry(0.56, 0.70, 0.22, 12));
    const ringGeo = trackGeo(new THREE.TorusGeometry(0.24, 0.055, 8, 14));

    const buoyBodyMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.05 }),
    );
    const buoyCollarMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1d4b7a, roughness: 0.44, metalness: 0.06 }),
    );

    buoyBodyInst = new THREE.InstancedMesh(sphereGeo, buoyBodyMat, count);
    buoySkirtInst = new THREE.InstancedMesh(skirtGeo, ironMat, count);
    buoyCollarInst = new THREE.InstancedMesh(collarGeo, buoyCollarMat, count);
    buoyRingInst = new THREE.InstancedMesh(ringGeo, stainlessMat, count);

    const color = new THREE.Color();
    for (let i = 0; i < count; i += 1) {
      const b = details.buoys[i];
      const hex =
        b.kind === 'yellow' ? 0xeab308 : b.kind === 'restaurant' ? 0xd85e36 : 0xf1f5f9;
      color.setHex(hex);
      buoyBodyInst.setColorAt(i, color);
    }
    if (buoyBodyInst.instanceColor) buoyBodyInst.instanceColor.needsUpdate = true;

    for (const inst of [buoyBodyInst, buoySkirtInst, buoyCollarInst, buoyRingInst]) {
      inst.frustumCulled = false;
      inst.castShadow = !isSoftwareGl;
      inst.receiveShadow = !isSoftwareGl;
      group.add(inst);
    }
  }

  // 2. Anchored, Buoy-Moored & Stern-To Charter Yachts
  let yachtHullInst: THREE.InstancedMesh | null = null;
  let yachtCabinInst: THREE.InstancedMesh | null = null;
  let yachtGlassInst: THREE.InstancedMesh | null = null;
  let yachtCockpitInst: THREE.InstancedMesh | null = null;
  let yachtMastInst: THREE.InstancedMesh | null = null;
  let yachtBoomInst: THREE.InstancedMesh | null = null;
  let yachtSpreaderInst: THREE.InstancedMesh | null = null;

  if (details.yachts.length > 0) {
    const count = details.yachts.length;
    const hullGeo = trackGeo(createCruisingHullGeo());
    const cabinGeo = trackGeo(new THREE.BoxGeometry(3.9, 0.56, 2.08));
    const glassGeo = trackGeo(new THREE.BoxGeometry(3.4, 0.28, 2.12));
    const cockpitGeo = trackGeo(new THREE.BoxGeometry(2.7, 0.14, 2.05));
    const mastGeo = trackGeo(new THREE.CylinderGeometry(0.065, 0.105, 12.6, 8));
    const boomGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.08, 4.3, 6));
    boomGeo.rotateZ(Math.PI / 2);
    const spreaderGeo = trackGeo(new THREE.BoxGeometry(0.09, 0.06, 2.4));

    const yachtHullMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.08 }),
    );
    const mastMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xcbd2d9, roughness: 0.32, metalness: 0.72 }),
    );
    const boomCanvasMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x223b56, roughness: 0.76, metalness: 0.04 }),
    );

    yachtHullInst = new THREE.InstancedMesh(hullGeo, yachtHullMat, count);
    yachtCabinInst = new THREE.InstancedMesh(cabinGeo, whiteTrimMat, count);
    yachtGlassInst = new THREE.InstancedMesh(glassGeo, darkGlassMat, count);
    yachtCockpitInst = new THREE.InstancedMesh(cockpitGeo, cedarWoodMat, count);
    yachtMastInst = new THREE.InstancedMesh(mastGeo, mastMat, count);
    yachtBoomInst = new THREE.InstancedMesh(boomGeo, boomCanvasMat, count);
    yachtSpreaderInst = new THREE.InstancedMesh(spreaderGeo, mastMat, count);

    const hullSwatches = [0xf4f0e6, 0x1e354d, 0x3b6384, 0xe8dec8];
    const color = new THREE.Color();
    for (let i = 0; i < count; i += 1) {
      color.setHex(hullSwatches[details.yachts[i].hullTone % hullSwatches.length]);
      yachtHullInst.setColorAt(i, color);
    }
    if (yachtHullInst.instanceColor) yachtHullInst.instanceColor.needsUpdate = true;

    for (const inst of [
      yachtHullInst,
      yachtCabinInst,
      yachtGlassInst,
      yachtCockpitInst,
      yachtMastInst,
      yachtBoomInst,
      yachtSpreaderInst,
    ]) {
      inst.frustumCulled = false;
      inst.castShadow = !isSoftwareGl;
      inst.receiveShadow = !isSoftwareGl;
      group.add(inst);
    }
  }

  // 3. Jadrija Bathing Cabanas ("Kabine")
  if (details.cabanas.length > 0) {
    const count = details.cabanas.length;
    const boxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const roofGeo = trackGeo(createPitchedRoofGeo());
    const cabWallMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.02 }),
    );

    const plinthInst = new THREE.InstancedMesh(boxGeo, limestoneDarkMat, count);
    const bodyInst = new THREE.InstancedMesh(boxGeo, cabWallMat, count);
    const roofInst = new THREE.InstancedMesh(roofGeo, whiteTrimMat, count);
    const doorInst = new THREE.InstancedMesh(boxGeo, darkGlassMat, count);

    const palette = [0xd99b26, 0x3b7ca8, 0xc25438, 0x4b876b, 0xede5d3];
    const col = new THREE.Color();
    for (let i = 0; i < count; i += 1) {
      const c = details.cabanas[i];
      _scratchQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, c.yawRad);

      _scratchPos.set(c.x, c.y + 0.14, c.z);
      _scratchScale.set(c.widthM * 1.12, 0.28, c.depthM * 1.12);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      plinthInst.setMatrixAt(i, _scratchMat);

      _scratchPos.set(c.x, c.y + 0.28 + c.heightM * 0.5, c.z);
      _scratchScale.set(c.widthM, c.heightM, c.depthM);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      bodyInst.setMatrixAt(i, _scratchMat);
      col.setHex(palette[c.colorIndex % palette.length]);
      bodyInst.setColorAt(i, col);

      const roofH = c.heightM * 0.36;
      _scratchPos.set(c.x, c.y + 0.28 + c.heightM - 0.02, c.z);
      _scratchScale.set(c.widthM * 1.12, roofH, c.depthM * 1.14);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      roofInst.setMatrixAt(i, _scratchMat);

      // Painted/dark slatted beach cabin doorway facing sea (+X in local frame rotated by yawRad)
      const fx = Math.cos(c.yawRad) * (c.widthM * 0.51);
      const fz = -Math.sin(c.yawRad) * (c.widthM * 0.51);
      _scratchPos.set(c.x + fx, c.y + 0.28 + c.heightM * 0.42, c.z + fz);
      _scratchScale.set(0.08, c.heightM * 0.78, c.depthM * 0.44);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      doorInst.setMatrixAt(i, _scratchMat);
    }
    if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;

    for (const inst of [plinthInst, bodyInst, roofInst, doorInst]) {
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = false;
      inst.castShadow = !isSoftwareGl;
      inst.receiveShadow = !isSoftwareGl;
      group.add(inst);
    }
  }

  // 4. Obonjan Resort Geodesic Glamping Domes & Timber Eco-Cabins
  const domes = details.glamping.filter((g) => !g.isTimberCabin);
  const cabins = details.glamping.filter((g) => g.isTimberCabin);

  if (domes.length > 0) {
    const count = domes.length;
    const deckGeo = trackGeo(new THREE.CylinderGeometry(1.36, 1.42, 0.34, 12));
    const domeGeo = trackGeo(createGeodesicDomeGeo());
    const entryGeo = trackGeo(new THREE.BoxGeometry(0.55, 0.62, 0.55));
    const canvasDomeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4efe4,
        roughness: 0.72,
        metalness: 0.02,
        flatShading: true,
      }),
    );

    const deckInst = new THREE.InstancedMesh(deckGeo, cedarWoodMat, count);
    const domeInst = new THREE.InstancedMesh(domeGeo, canvasDomeMat, count);
    const entryInst = new THREE.InstancedMesh(entryGeo, darkGlassMat, count);

    for (let i = 0; i < count; i += 1) {
      const g = domes[i];
      _scratchQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, g.yawRad);

      _scratchPos.set(g.x, g.y + 0.17, g.z);
      _scratchScale.set(g.radiusM, 1.0, g.radiusM);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      deckInst.setMatrixAt(i, _scratchMat);

      _scratchPos.set(g.x, g.y + 0.32, g.z);
      _scratchScale.set(g.radiusM, g.radiusM * 0.88, g.radiusM);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      domeInst.setMatrixAt(i, _scratchMat);

      const ex = Math.cos(g.yawRad) * (g.radiusM * 0.78);
      const ez = -Math.sin(g.yawRad) * (g.radiusM * 0.78);
      _scratchPos.set(g.x + ex, g.y + 0.34 + g.radiusM * 0.31, g.z + ez);
      _scratchScale.set(g.radiusM, g.radiusM, g.radiusM);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      entryInst.setMatrixAt(i, _scratchMat);
    }

    for (const inst of [deckInst, domeInst, entryInst]) {
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = false;
      inst.castShadow = !isSoftwareGl;
      inst.receiveShadow = !isSoftwareGl;
      group.add(inst);
    }
  }

  if (cabins.length > 0) {
    const count = cabins.length;
    const boxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const roofGeo = trackGeo(createPitchedRoofGeo());

    const deckInst = new THREE.InstancedMesh(boxGeo, cedarWoodMat, count);
    const cabinInst = new THREE.InstancedMesh(boxGeo, cedarWoodMat, count);
    const roofInst = new THREE.InstancedMesh(roofGeo, whiteTrimMat, count);

    for (let i = 0; i < count; i += 1) {
      const g = cabins[i];
      const w = g.radiusM * 1.45;
      const d = g.radiusM * 1.85;
      const h = g.radiusM * 0.92;
      _scratchQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, g.yawRad);

      _scratchPos.set(g.x, g.y + 0.16, g.z);
      _scratchScale.set(w * 1.32, 0.32, d * 1.24);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      deckInst.setMatrixAt(i, _scratchMat);

      _scratchPos.set(g.x, g.y + 0.32 + h * 0.5, g.z);
      _scratchScale.set(w, h, d);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      cabinInst.setMatrixAt(i, _scratchMat);

      _scratchPos.set(g.x, g.y + 0.32 + h - 0.02, g.z);
      _scratchScale.set(w * 1.15, h * 0.42, d * 1.15);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      roofInst.setMatrixAt(i, _scratchMat);
    }

    for (const inst of [deckInst, cabinInst, roofInst]) {
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = false;
      inst.castShadow = !isSoftwareGl;
      inst.receiveShadow = !isSoftwareGl;
      group.add(inst);
    }
  }

  // 5. Harbor Furniture (bollards, shore-power pedestals, harbor lamps, konoba beach parasols)
  const bollards = details.furniture.filter((f) => f.kind === 'bollard');
  const pedestals = details.furniture.filter((f) => f.kind === 'pedestal');
  const lamps = details.furniture.filter((f) => f.kind === 'lamp');
  const parasols = details.furniture.filter((f) => f.kind === 'parasol');

  if (bollards.length > 0) {
    const bGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.24, 0.65, 10));
    const inst = new THREE.InstancedMesh(bGeo, ironMat, bollards.length);
    for (let i = 0; i < bollards.length; i += 1) {
      const b = bollards[i];
      _scratchQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, b.yawRad);
      _scratchPos.set(b.x, b.y + 0.95, b.z);
      _scratchScale.set(1, 1, 1);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      inst.setMatrixAt(i, _scratchMat);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.frustumCulled = false;
    group.add(inst);
  }

  if (pedestals.length > 0) {
    const pGeo = trackGeo(new THREE.BoxGeometry(0.32, 1.08, 0.26));
    const capGeo = trackGeo(new THREE.BoxGeometry(0.34, 0.16, 0.28));
    const blueCapMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e6ab0,
        emissive: 0x0e3d6e,
        emissiveIntensity: 0.4,
        roughness: 0.35,
      }),
    );
    const pInst = new THREE.InstancedMesh(pGeo, whiteTrimMat, pedestals.length);
    const cInst = new THREE.InstancedMesh(capGeo, blueCapMat, pedestals.length);
    for (let i = 0; i < pedestals.length; i += 1) {
      const p = pedestals[i];
      _scratchQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, p.yawRad);
      _scratchScale.set(1, 1, 1);

      _scratchPos.set(p.x, p.y + 1.15, p.z);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      pInst.setMatrixAt(i, _scratchMat);

      _scratchPos.set(p.x, p.y + 1.72, p.z);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      cInst.setMatrixAt(i, _scratchMat);
    }
    for (const inst of [pInst, cInst]) {
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = false;
      group.add(inst);
    }
  }

  if (lamps.length > 0) {
    const postGeo = trackGeo(new THREE.CylinderGeometry(0.07, 0.11, 3.2, 8));
    const globeGeo = trackGeo(new THREE.SphereGeometry(0.24, 10, 8));
    const globeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff1cf,
        emissive: 0xffc062,
        emissiveIntensity: 0.85,
        roughness: 0.25,
      }),
    );
    const postInst = new THREE.InstancedMesh(postGeo, ironMat, lamps.length);
    const globeInst = new THREE.InstancedMesh(globeGeo, globeMat, lamps.length);
    for (let i = 0; i < lamps.length; i += 1) {
      const l = lamps[i];
      _scratchQuat.identity();
      _scratchScale.set(1, 1, 1);

      _scratchPos.set(l.x, l.y + 2.2, l.z);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      postInst.setMatrixAt(i, _scratchMat);

      _scratchPos.set(l.x, l.y + 3.9, l.z);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      globeInst.setMatrixAt(i, _scratchMat);
    }
    for (const inst of [postInst, globeInst]) {
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = false;
      group.add(inst);
    }
  }

  if (parasols.length > 0) {
    const poleGeo = trackGeo(new THREE.CylinderGeometry(0.045, 0.055, 2.35, 6));
    const canopyGeo = trackGeo(new THREE.ConeGeometry(1.48, 0.52, 8));
    const canopyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.85,
        side: THREE.DoubleSide,
      }),
    );
    const poleInst = new THREE.InstancedMesh(poleGeo, cedarWoodMat, parasols.length);
    const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, parasols.length);
    const pColor = new THREE.Color();

    for (let i = 0; i < parasols.length; i += 1) {
      const pr = parasols[i];
      _scratchQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, pr.yawRad + i * 0.4);
      _scratchScale.set(1, 1, 1);

      _scratchPos.set(pr.x, pr.y + 1.15, pr.z);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      poleInst.setMatrixAt(i, _scratchMat);

      _scratchPos.set(pr.x, pr.y + 2.32, pr.z);
      _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
      canopyInst.setMatrixAt(i, _scratchMat);

      pColor.setHex(i % 2 === 0 ? 0xf2ece0 : 0xb45238);
      canopyInst.setColorAt(i, pColor);
    }
    if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;

    for (const inst of [poleInst, canopyInst]) {
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = false;
      inst.castShadow = !isSoftwareGl;
      group.add(inst);
    }
  }

  // 6. Island Parish Belfries & Franciscan Monasteries (Zlarin, Prvić Luka, Šepurine, Kaprije, Krapanj)
  if (details.towers.length > 0) {
    const boxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const spireGeo = trackGeo(new THREE.ConeGeometry(1, 1, 8));
    const wingRoofGeo = trackGeo(createPitchedRoofGeo());

    for (const t of details.towers) {
      const tower = new THREE.Group();
      tower.position.set(t.x, t.y, t.z);
      tower.rotation.y = t.yawRad;

      const s = t.heightM / 18;
      const plinth = new THREE.Mesh(boxGeo, limestoneDarkMat);
      plinth.scale.set(4.0 * s, 3.6 * s, 4.0 * s);
      plinth.position.y = 1.8 * s;

      const shaft = new THREE.Mesh(boxGeo, limestoneMat);
      shaft.scale.set(3.2 * s, 9.2 * s, 3.2 * s);
      shaft.position.y = 8.2 * s;
      shaft.castShadow = !isSoftwareGl;
      shaft.receiveShadow = !isSoftwareGl;

      const belfryCore = new THREE.Mesh(boxGeo, darkGlassMat);
      belfryCore.scale.set(2.3 * s, 2.8 * s, 2.3 * s);
      belfryCore.position.y = 14.0 * s;

      tower.add(plinth, shaft, belfryCore);

      for (const sx of [-1.15 * s, 1.15 * s]) {
        for (const sz of [-1.15 * s, 1.15 * s]) {
          const pier = new THREE.Mesh(boxGeo, limestoneMat);
          pier.scale.set(0.55 * s, 2.9 * s, 0.55 * s);
          pier.position.set(sx, 14.0 * s, sz);
          tower.add(pier);
        }
      }

      const cornice = new THREE.Mesh(boxGeo, limestoneDarkMat);
      cornice.scale.set(3.6 * s, 0.65 * s, 3.6 * s);
      cornice.position.y = 15.7 * s;

      const spire = new THREE.Mesh(
        spireGeo,
        t.kind === 'monastery' ? terracottaMat : limestoneMat,
      );
      spire.scale.set(1.55 * s, 3.8 * s, 1.55 * s);
      spire.position.y = 17.8 * s;
      tower.add(cornice, spire);

      if (t.kind === 'monastery') {
        const nave = new THREE.Mesh(boxGeo, limestoneMat);
        nave.scale.set(9.8 * s, 5.4 * s, 6.2 * s);
        nave.position.set(5.4 * s, 2.7 * s, 0);
        nave.castShadow = !isSoftwareGl;
        nave.receiveShadow = !isSoftwareGl;

        const naveRoof = new THREE.Mesh(wingRoofGeo, terracottaMat);
        naveRoof.scale.set(10.4 * s, 2.2 * s, 6.8 * s);
        naveRoof.position.set(5.4 * s, 5.38 * s, 0);
        tower.add(nave, naveRoof);
      }

      group.add(tower);
    }
  }

  // Dynamic matrix update for bobbing mooring buoys & anchored/moored yachts
  const update = (elapsedSec: number) => {
    if (buoyBodyInst && buoyCollarInst && buoySkirtInst && buoyRingInst) {
      for (let i = 0; i < details.buoys.length; i += 1) {
        const b = details.buoys[i];
        const bobY = Math.sin(elapsedSec * 1.45 + b.phase) * 0.065;
        const tiltX = Math.sin(elapsedSec * 1.15 + b.phase) * 0.085;
        const tiltZ = Math.cos(elapsedSec * 1.05 + b.phase * 1.3) * 0.085;
        _scratchEuler.set(tiltX, 0, tiltZ);
        _scratchQuat.setFromEuler(_scratchEuler);

        const r = b.radiusM;
        _scratchPos.set(b.x, 0.14 + bobY, b.z);
        _scratchScale.set(r, r * 0.86, r);
        _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
        buoyBodyInst.setMatrixAt(i, _scratchMat);

        _scratchPos.set(b.x, 0.02 + bobY, b.z);
        _scratchScale.set(r, r, r);
        _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
        buoySkirtInst.setMatrixAt(i, _scratchMat);

        _scratchPos.set(b.x, 0.14 + r * 0.68 + bobY, b.z);
        _scratchScale.set(r, r, r);
        _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
        buoyCollarInst.setMatrixAt(i, _scratchMat);

        _scratchPos.set(b.x, 0.14 + r * 0.98 + bobY, b.z);
        _scratchScale.set(r, r, r);
        _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
        buoyRingInst.setMatrixAt(i, _scratchMat);
      }
      buoyBodyInst.instanceMatrix.needsUpdate = true;
      buoySkirtInst.instanceMatrix.needsUpdate = true;
      buoyCollarInst.instanceMatrix.needsUpdate = true;
      buoyRingInst.instanceMatrix.needsUpdate = true;
    }

    if (
      yachtHullInst &&
      yachtCabinInst &&
      yachtGlassInst &&
      yachtCockpitInst &&
      yachtMastInst &&
      yachtBoomInst &&
      yachtSpreaderInst
    ) {
      for (let i = 0; i < details.yachts.length; i += 1) {
        const y = details.yachts[i];
        const s = y.lengthM / 10.5;
        const amp = y.isMooredSternTo ? 0.55 : 1.0;
        const heave = Math.sin(elapsedSec * 1.15 + y.phase) * 0.045 * amp;
        const roll = Math.sin(elapsedSec * 0.92 + y.phase) * 0.026 * amp;
        const pitch = Math.cos(elapsedSec * 0.78 + y.phase * 1.2) * 0.015 * amp;
        const yawSwing = y.isMooredSternTo
          ? 0
          : Math.sin(elapsedSec * 0.16 + y.phase) * 0.055;

        _scratchEuler.set(roll, y.yawRad + yawSwing, pitch);
        _scratchQuat.setFromEuler(_scratchEuler);
        _scratchScale.set(s, s, s);

        const placePart = (inst: THREE.InstancedMesh, lx: number, ly: number, lz: number) => {
          _scratchPos.set(lx * s, ly * s, lz * s).applyQuaternion(_scratchQuat);
          _scratchPos.x += y.x;
          _scratchPos.y += heave;
          _scratchPos.z += y.z;
          _scratchMat.compose(_scratchPos, _scratchQuat, _scratchScale);
          inst.setMatrixAt(i, _scratchMat);
        };

        placePart(yachtHullInst, 0, 0.08, 0);
        placePart(yachtCabinInst, 0.35, 1.24, 0);
        placePart(yachtGlassInst, 0.38, 1.28, 0);
        placePart(yachtCockpitInst, -3.15, 0.98, 0);
        placePart(yachtMastInst, 0.55, 7.2, 0);
        placePart(yachtBoomInst, -1.65, 2.55, 0);
        placePart(yachtSpreaderInst, 0.55, 7.6, 0);
      }
      for (const inst of [
        yachtHullInst,
        yachtCabinInst,
        yachtGlassInst,
        yachtCockpitInst,
        yachtMastInst,
        yachtBoomInst,
        yachtSpreaderInst,
      ]) {
        inst.instanceMatrix.needsUpdate = true;
      }
    }
  };

  // Populate initial transforms immediately so frame 0 has bounding spheres & valid poses
  update(0);
  if (buoyBodyInst && buoyCollarInst && buoySkirtInst && buoyRingInst) {
    for (const inst of [buoyBodyInst, buoyCollarInst, buoySkirtInst, buoyRingInst]) {
      inst.computeBoundingSphere();
    }
  }
  if (
    yachtHullInst &&
    yachtCabinInst &&
    yachtGlassInst &&
    yachtCockpitInst &&
    yachtMastInst &&
    yachtBoomInst &&
    yachtSpreaderInst
  ) {
    for (const inst of [
      yachtHullInst,
      yachtCabinInst,
      yachtGlassInst,
      yachtCockpitInst,
      yachtMastInst,
      yachtBoomInst,
      yachtSpreaderInst,
    ]) {
      inst.computeBoundingSphere();
    }
  }

  return {
    group,
    update,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
