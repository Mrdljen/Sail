import * as THREE from 'three';
import type { CroatiaPortAnchor } from '../world/croatiaTerrain';

export interface DalmatiaTownPack {
  group: THREE.Group;
  dispose: () => void;
}

const PALETTE = {
  limestone: 0xe6dfd0,
  limestoneMid: 0xd4ccbc,
  limestoneShade: 0xb8b2a6,
  terracotta: 0xb35d3b,
  terracottaDark: 0x8f4329,
  slateRoof: 0xc2b9a7,
  ironDark: 0x2f353b,
  shutterGreen: 0x3b5944,
  hullWhite: 0xf4f1ea,
  hullNavy: 0x213a54,
  hullTeak: 0x9b6b43,
  ropeLine: 0xd9cfb8,
};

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
 * Builds stylized procedural Dalmatian harbors, stone rivas, stern-to moored yachts (`yaw = PI`),
 * rule-based terracotta waterfront towns, campaniles, suhozid dry-stone walls, and 7 iconic monuments.
 */
export function buildDalmatiaHarborsAndWalls(
  ports: CroatiaPortAnchor[],
  walls: Float32Array,
  routeLengthM: number,
): DalmatiaTownPack {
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

  const stoneMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.limestone, roughness: 0.88, metalness: 0.02 }),
  );
  const stoneMidMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.limestoneMid, roughness: 0.9, metalness: 0.02 }),
  );
  const stoneShadeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.limestoneShade, roughness: 0.92, metalness: 0.03 }),
  );
  const terracottaMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.terracotta, roughness: 0.78, metalness: 0.04 }),
  );
  const terracottaDarkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.terracottaDark, roughness: 0.82, metalness: 0.04 }),
  );
  const slateMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.slateRoof, roughness: 0.86, metalness: 0.03 }),
  );
  const ironMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.ironDark, roughness: 0.55, metalness: 0.65 }),
  );
  const shutterMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.shutterGreen, roughness: 0.75, metalness: 0.05 }),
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
  const ropeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: PALETTE.ropeLine, roughness: 0.9, metalness: 0.0 }),
  );

  // 1. Instanced dry-stone suhozidi walls on barren islands & terraces
  const wallCount = Math.floor(walls.length / 6);
  if (wallCount > 0) {
    const wallGeo = trackGeo(new THREE.BoxGeometry(1, 1.35, 0.75));
    const wallInst = new THREE.InstancedMesh(wallGeo, stoneShadeMat, wallCount);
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
      dummy.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5 + 0.55, (z1 + z2) * 0.5);
      dummy.rotation.set(0, ang, 0);
      dummy.scale.set(len, 1.0, 1.0);
      dummy.updateMatrix();
      wallInst.setMatrixAt(i, dummy.matrix);
    }
    wallInst.instanceMatrix.needsUpdate = true;
    wallInst.castShadow = true;
    wallInst.receiveShadow = true;
    group.add(wallInst);
  }

  // Shared geometries for harbor assets
  const boxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const gableGeo = trackGeo(new THREE.ConeGeometry(0.72, 0.65, 4));
  gableGeo.rotateY(Math.PI / 4);
  const cylGeo = trackGeo(new THREE.CylinderGeometry(1, 1, 1, 16));
  const coneGeo = trackGeo(new THREE.ConeGeometry(1, 1, 14));
  const bollardGeo = trackGeo(new THREE.CylinderGeometry(0.22, 0.28, 0.72, 8));
  const hullGeo = trackGeo(new THREE.BoxGeometry(7.2, 1.35, 3.05));
  const bowGeo = trackGeo(new THREE.ConeGeometry(1.52, 3.1, 4));
  bowGeo.rotateY(Math.PI / 4);
  bowGeo.rotateZ(Math.PI / 2);
  bowGeo.scale(1.0, 0.45, 0.99);
  const cabinGeo = trackGeo(new THREE.BoxGeometry(4.2, 0.82, 1.95));
  const dodgerGeo = trackGeo(new THREE.BoxGeometry(1.25, 0.65, 1.8));
  const mastGeo = trackGeo(new THREE.CylinderGeometry(0.085, 0.125, 12.2, 8));
  const boomGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.06, 4.1, 6));
  boomGeo.rotateZ(Math.PI / 2);
  const lineGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 1, 5));

  // Build visible Dalmatian ports along passage corridor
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
    // Harbor local frame: +X points straight out into deep water, +Z runs along the quay
    harbor.position.set(port.shoreX, 0, port.shoreZ);
    harbor.rotation.y = port.yawRad;

    // A. Stepped pale limestone Riva pier (+X seaward apron, -X town terrace)
    const quayMain = new THREE.Mesh(boxGeo, stoneMidMat);
    quayMain.scale.set(16, 3.2, 92);
    quayMain.position.set(-2, 0.4, 0);
    quayMain.castShadow = true;
    quayMain.receiveShadow = true;
    harbor.add(quayMain);

    const quayCoping = new THREE.Mesh(boxGeo, stoneMat);
    quayCoping.scale.set(1.4, 0.45, 92.4);
    quayCoping.position.set(5.5, 2.1, 0);
    harbor.add(quayCoping);

    // Mooring breakwater finger pier extending slightly seaward at the northern end
    const mole = new THREE.Mesh(boxGeo, stoneShadeMat);
    mole.scale.set(28, 2.6, 7.2);
    mole.position.set(14, 0.1, -40);
    mole.castShadow = true;
    mole.receiveShadow = true;
    harbor.add(mole);

    // Iron mooring bollards along the quay coping
    for (let bz = -36; bz <= 36; bz += 9) {
      const bollard = new THREE.Mesh(bollardGeo, ironMat);
      bollard.position.set(5.4, 2.55, bz);
      harbor.add(bollard);
    }

    // B. Stern-to moored yachts along the Riva (+X = seaward; yacht rotated yaw = PI so local -X bow faces +X seaward)
    const berthOffsetsZ = [-25, -13, -1, 11, 23];
    for (let b = 0; b < berthOffsetsZ.length; b += 1) {
      if (rng() < 0.18) continue;
      const bz = berthOffsetsZ[b];
      const yacht = new THREE.Group();
      yacht.position.set(14.0, 0.15, bz);
      yacht.rotation.y = Math.PI;

      const hullMat = b % 3 === 1 ? boatHullNavyMat : boatHullWhiteMat;
      const hull = new THREE.Mesh(hullGeo, hullMat);
      hull.position.set(1.2, 0, 0);
      hull.castShadow = true;
      hull.receiveShadow = true;
      yacht.add(hull);

      const bow = new THREE.Mesh(bowGeo, hullMat);
      bow.position.set(-3.9, 0.04, 0);
      bow.castShadow = true;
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
      mast.castShadow = true;
      yacht.add(mast);

      const boom = new THREE.Mesh(boomGeo, stoneShadeMat);
      boom.position.set(1.25, 2.35, 0);
      yacht.add(boom);

      harbor.add(yacht);

      // Twin stern mooring lines from transom quarters back to quay bollards
      for (const side of [-1.1, 1.1]) {
        const line = new THREE.Mesh(lineGeo, ropeMat);
        line.scale.set(1, 4.4, 1);
        line.rotation.z = Math.PI / 2 - 0.16;
        line.position.set(7.4, 1.45, bz + side);
        harbor.add(line);
      }
      // Forward anchor rode dipping from bow (+X = 18.8) down into clear turquoise water
      const rode = new THREE.Mesh(lineGeo, ropeMat);
      rode.scale.set(1, 5.8, 1);
      rode.rotation.z = -0.95;
      rode.position.set(21.0, -0.7, bz);
      harbor.add(rode);
    }

    // C. Rule-based Dalmatian Old Town terraced stone houses & Venetian campanile
    const numHouses = port.hubId === 'croatia-kornati' ? 4 : 11;
    for (let h = 0; h < numHouses; h += 1) {
      const hz = -36 + h * (72 / Math.max(1, numHouses - 1)) + (rng() - 0.5) * 2.2;
      const hx = -15 - (h % 3) * 7.5 - rng() * 4;
      const w = 6.2 + rng() * 3.8;
      const d = 5.4 + rng() * 3.0;
      const ht = 6.0 + (h % 3) * 2.1 + rng() * 2.0;

      const house = new THREE.Mesh(boxGeo, h % 2 === 0 ? stoneMat : stoneMidMat);
      house.scale.set(d, ht, w);
      house.position.set(hx, ht * 0.5 + 1.4, hz);
      house.castShadow = true;
      house.receiveShadow = true;
      harbor.add(house);

      const roof = new THREE.Mesh(
        gableGeo,
        h % 4 === 0 ? terracottaDarkMat : terracottaMat,
      );
      roof.scale.set(d * 1.12, 2.8, w * 1.12);
      roof.position.set(hx, ht + 2.35, hz);
      roof.castShadow = true;
      harbor.add(roof);

      // Painted shutters facing the sea (+X facade)
      const shutter = new THREE.Mesh(boxGeo, shutterMat);
      shutter.scale.set(0.18, 1.35, 1.1);
      shutter.position.set(hx + d * 0.5 + 0.08, ht * 0.62 + 1.4, hz - w * 0.2);
      harbor.add(shutter);
    }

    // Venetian square stone campanile behind non-Kornati towns
    if (port.hubId !== 'croatia-kornati') {
      const bellShaft = new THREE.Mesh(boxGeo, stoneMat);
      bellShaft.scale.set(4.8, 26, 4.8);
      bellShaft.position.set(-28, 14.5, -18);
      bellShaft.castShadow = true;
      harbor.add(bellShaft);

      const bellSpire = new THREE.Mesh(coneGeo, terracottaDarkMat);
      bellSpire.scale.set(3.6, 8.5, 3.6);
      bellSpire.position.set(-28, 31.5, -18);
      harbor.add(bellSpire);
    }

    // D. Signature Monument per Dalmatian Port
    if (port.hubId === 'croatia-zadar') {
      // St. Donatus Rotunda + Sea Organ stepped marble waterfront
      const organSteps = new THREE.Mesh(boxGeo, stoneMat);
      organSteps.scale.set(4.8, 1.6, 26);
      organSteps.position.set(7.5, 0.2, 22);
      harbor.add(organSteps);

      const rotundaBase = new THREE.Mesh(cylGeo, stoneMat);
      rotundaBase.scale.set(10.5, 13, 10.5);
      rotundaBase.position.set(-20, 8.2, 8);
      rotundaBase.castShadow = true;
      harbor.add(rotundaBase);

      const rotundaDrum = new THREE.Mesh(cylGeo, stoneMidMat);
      rotundaDrum.scale.set(6.4, 8, 6.4);
      rotundaDrum.position.set(-20, 17.5, 8);
      harbor.add(rotundaDrum);

      const rotundaCap = new THREE.Mesh(coneGeo, terracottaMat);
      rotundaCap.scale.set(7.2, 5.5, 7.2);
      rotundaCap.position.set(-20, 24.0, 8);
      harbor.add(rotundaCap);
    } else if (port.hubId === 'croatia-kornati') {
      // Tureta stone keep & dry-stone terrace crown overlooking Piškera channel
      const keep = new THREE.Mesh(boxGeo, stoneShadeMat);
      keep.scale.set(7.5, 11.5, 7.5);
      keep.position.set(-24, 9.0, 4);
      keep.castShadow = true;
      harbor.add(keep);

      const crownWall = new THREE.Mesh(boxGeo, stoneMidMat);
      crownWall.scale.set(2.2, 4.2, 34);
      crownWall.position.set(-14, 4.0, 0);
      harbor.add(crownWall);
    } else if (port.hubId === 'croatia-sibenik') {
      // St. Nicholas triangular sea fortress guarding channel mouth
      const bastion = new THREE.Mesh(cylGeo, stoneMidMat);
      bastion.scale.set(13, 8.5, 13);
      bastion.position.set(16, 4.0, -36);
      bastion.castShadow = true;
      harbor.add(bastion);

      const upperDeck = new THREE.Mesh(boxGeo, stoneMat);
      upperDeck.scale.set(18, 5.2, 16);
      upperDeck.position.set(8, 3.0, -34);
      harbor.add(upperDeck);
    } else if (port.hubId === 'croatia-split') {
      // Diocletian's Palace arched limestone waterfront facade + St. Domnius tower
      const palaceFacade = new THREE.Mesh(boxGeo, stoneMat);
      palaceFacade.scale.set(7.5, 14, 58);
      palaceFacade.position.set(-11, 8.5, 4);
      palaceFacade.castShadow = true;
      harbor.add(palaceFacade);

      for (let az = -20; az <= 28; az += 6) {
        const pilaster = new THREE.Mesh(boxGeo, stoneShadeMat);
        pilaster.scale.set(1.2, 12, 1.4);
        pilaster.position.set(-6.9, 7.8, az);
        harbor.add(pilaster);
      }

      const domnius = new THREE.Mesh(boxGeo, stoneMat);
      domnius.scale.set(5.4, 34, 5.4);
      domnius.position.set(-22, 19, 6);
      domnius.castShadow = true;
      harbor.add(domnius);
    } else if (port.hubId === 'croatia-hvar') {
      // Fortica (Španjola) citadel high above Hvar Riva + Venetian Arsenal loggia
      const arsenal = new THREE.Mesh(boxGeo, stoneMidMat);
      arsenal.scale.set(9, 8.5, 22);
      arsenal.position.set(-12, 5.8, -4);
      harbor.add(arsenal);

      const forticaWall = new THREE.Mesh(boxGeo, stoneMat);
      forticaWall.scale.set(14, 11, 28);
      forticaWall.position.set(-48, 28, 10);
      forticaWall.castShadow = true;
      harbor.add(forticaWall);

      const forticaTurret = new THREE.Mesh(cylGeo, stoneShadeMat);
      forticaTurret.scale.set(4.5, 14, 4.5);
      forticaTurret.position.set(-43, 30, 22);
      harbor.add(forticaTurret);
    } else if (port.hubId === 'croatia-korcula') {
      // Revelin cylindrical bastion tower & walled stone peninsula ramparts
      const rampart = new THREE.Mesh(boxGeo, stoneMat);
      rampart.scale.set(4.5, 10, 56);
      rampart.position.set(-10, 6.2, 0);
      rampart.castShadow = true;
      harbor.add(rampart);

      const revelinTower = new THREE.Mesh(cylGeo, stoneMidMat);
      revelinTower.scale.set(6.4, 16, 6.4);
      revelinTower.position.set(-8, 9.5, -16);
      revelinTower.castShadow = true;
      harbor.add(revelinTower);

      const revelinCap = new THREE.Mesh(coneGeo, terracottaMat);
      revelinCap.scale.set(6.8, 4.8, 6.8);
      revelinCap.position.set(-8, 19.8, -16);
      harbor.add(revelinCap);
    } else if (port.hubId === 'croatia-dubrovnik') {
      // Dubrovnik sea walls + Minčeta & Bokar round stone bastions
      const seaWall = new THREE.Mesh(boxGeo, stoneMat);
      seaWall.scale.set(5.2, 13.5, 68);
      seaWall.position.set(-9, 7.6, 0);
      seaWall.castShadow = true;
      harbor.add(seaWall);

      const bokar = new THREE.Mesh(cylGeo, stoneMidMat);
      bokar.scale.set(7.4, 15.5, 7.4);
      bokar.position.set(-4, 8.4, 28);
      bokar.castShadow = true;
      harbor.add(bokar);

      const minceta = new THREE.Mesh(cylGeo, stoneMat);
      minceta.scale.set(8.8, 22, 8.8);
      minceta.position.set(-28, 15, -14);
      minceta.castShadow = true;
      harbor.add(minceta);

      const mincetaCrown = new THREE.Mesh(cylGeo, slateMat);
      mincetaCrown.scale.set(9.4, 2.2, 9.4);
      mincetaCrown.position.set(-28, 26.8, -14);
      harbor.add(mincetaCrown);
    }

    group.add(harbor);
  }

  return {
    group,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
