import * as THREE from 'three';
import { sampleGerstnerMotion, type WindSeaFieldState } from '../sim/oceanConfig';
import type { ActiveHarbourPort, BerthSlot, MarineroPoseState } from './types';

export interface MarineroKinematics {
  rightArmRotZ: number;
  rightArmRotX: number;
  leftArmRotZ: number;
  torsoTwistY: number;
  bobY: number;
}

export function computeMarineroPose(
  pose: MarineroPoseState,
  elapsedSec: number,
): MarineroKinematics {
  if (pose === 'waving') {
    return {
      rightArmRotZ: -2.45 + Math.sin(elapsedSec * 5.2) * 0.42,
      rightArmRotX: -0.25,
      leftArmRotZ: 0.22,
      torsoTwistY: Math.sin(elapsedSec * 1.4) * 0.12,
      bobY: Math.abs(Math.sin(elapsedSec * 2.6)) * 0.03,
    };
  }
  if (pose === 'bollard-ready') {
    return {
      rightArmRotZ: -0.85,
      rightArmRotX: -0.65 + Math.sin(elapsedSec * 3.0) * 0.12,
      leftArmRotZ: 0.42,
      torsoTwistY: 0.18,
      bobY: Math.sin(elapsedSec * 2.0) * 0.015,
    };
  }
  if (pose === 'securing') {
    return {
      rightArmRotZ: -0.35 + Math.sin(elapsedSec * 2.4) * 0.1,
      rightArmRotX: -0.95,
      leftArmRotZ: 0.65,
      torsoTwistY: 0,
      bobY: 0,
    };
  }
  return {
    rightArmRotZ: -0.18,
    rightArmRotX: Math.sin(elapsedSec * 1.2) * 0.04,
    leftArmRotZ: 0.18,
    torsoTwistY: Math.sin(elapsedSec * 0.7) * 0.06,
    bobY: 0,
  };
}

export interface DockLifeHandle {
  group: THREE.Group;
  update: (
    pose: MarineroPoseState,
    assignedBerth: BerthSlot,
    elapsedSec: number,
    waveHeightM: number,
    windSeaState: WindSeaFieldState,
  ) => void;
  dispose: () => void;
}

/**
 * Builds composite animated quay Marinero and wave-synced moored neighbour yachts with hung fenders.
 */
export function buildPortDockLife(port: ActiveHarbourPort): DockLifeHandle {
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

  // --- 1. Articulated Marinero (composite 8-part character) ---
  const legsMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.85 }));
  const vestMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.55 }));
  const skinMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe5b899, roughness: 0.75 }));
  const capMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65 }));
  const ropeCoilMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.9 }));

  const legGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.075, 0.82, 8));
  const torsoGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.54, 0.24));
  const headGeo = trackGeo(new THREE.SphereGeometry(0.14, 10, 8));
  const capGeo = trackGeo(new THREE.CylinderGeometry(0.15, 0.16, 0.08, 10));
  const armGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.048, 0.52, 8));
  const coilGeo = trackGeo(new THREE.TorusGeometry(0.13, 0.032, 6, 12));

  const marineroRoot = new THREE.Group();
  const marineroUpper = new THREE.Group();
  marineroUpper.position.y = 0.82;

  const leftLeg = new THREE.Mesh(legGeo, legsMat);
  leftLeg.position.set(-0.11, 0.41, 0);
  const rightLeg = new THREE.Mesh(legGeo, legsMat);
  rightLeg.position.set(0.11, 0.41, 0);
  marineroRoot.add(leftLeg, rightLeg);

  const torso = new THREE.Mesh(torsoGeo, vestMat);
  torso.position.y = 0.27;
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.y = 0.68;
  const cap = new THREE.Mesh(capGeo, capMat);
  cap.position.y = 0.79;

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.25, 0.49, 0);
  const rightArmMesh = new THREE.Mesh(armGeo, vestMat);
  rightArmMesh.position.y = -0.22;
  rightArmPivot.add(rightArmMesh);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.25, 0.49, 0);
  const leftArmMesh = new THREE.Mesh(armGeo, vestMat);
  leftArmMesh.position.y = -0.22;
  const ropeCoil = new THREE.Mesh(coilGeo, ropeCoilMat);
  ropeCoil.position.set(0, -0.46, 0.05);
  leftArmPivot.add(leftArmMesh, ropeCoil);

  marineroUpper.add(torso, head, cap, rightArmPivot, leftArmPivot);
  marineroRoot.add(marineroUpper);
  group.add(marineroRoot);

  // --- 2. Live Moored Neighbour Yachts (composite 6+ parts per hull) ---
  const hullGeo = trackGeo(new THREE.BoxGeometry(1, 0.72, 1));
  const bowGeo = trackGeo(new THREE.ConeGeometry(0.5, 0.95, 6));
  bowGeo.rotateX(-Math.PI / 2);
  const cabinGeo = trackGeo(new THREE.BoxGeometry(0.62, 0.44, 0.42));
  const mastGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.07, 1, 8));
  const boomGeo = trackGeo(new THREE.CylinderGeometry(0.035, 0.04, 1, 6));
  boomGeo.rotateX(Math.PI / 2);
  const fenderGeo = trackGeo(new THREE.CapsuleGeometry(0.12, 0.36, 4, 8));

  const whiteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 }));
  const cabinMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.42 }));
  const sparMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.45 }));
  const fenderMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.7 }));

  interface NeighbourBoatRef {
    root: THREE.Group;
    worldX: number;
    worldZ: number;
    headingDeg: number;
    lengthM: number;
    phase: number;
  }

  const neighbours: NeighbourBoatRef[] = [];
  const seenSlipKeys = new Set<string>();

  for (const berth of port.berths) {
    for (const slip of berth.neighbourSlips) {
      const key = `${Math.round(slip.worldX)}:${Math.round(slip.worldZ)}`;
      if (seenSlipKeys.has(key)) continue;
      seenSlipKeys.add(key);

      const boatRoot = new THREE.Group();
      boatRoot.position.set(slip.worldX, 0, slip.worldZ);
      boatRoot.rotation.y = -(slip.headingDeg * Math.PI) / 180;

      const hullMat =
        slip.hullColorHex === 0xf4f1ea
          ? whiteMat
          : trackMat(new THREE.MeshStandardMaterial({ color: slip.hullColorHex, roughness: 0.52 }));

      const L = slip.lengthM;
      const B = Math.max(2.6, L * 0.31);
      const hull = new THREE.Mesh(hullGeo, hullMat);
      hull.scale.set(B, 1.35, L * 0.78);
      hull.position.set(0, 0.34, L * 0.08);

      const prow = new THREE.Mesh(bowGeo, hullMat);
      prow.scale.set(B, 1.0, L * 0.34);
      prow.position.set(0, 0.44, -L * 0.45);

      const cabin = new THREE.Mesh(cabinGeo, cabinMat);
      cabin.scale.set(B, 1.0, L);
      cabin.position.set(0, 1.02, -0.2);

      const mastH = L * 1.25;
      const mast = new THREE.Mesh(mastGeo, sparMat);
      mast.scale.set(1, mastH, 1);
      mast.position.set(0, 0.9 + mastH * 0.5, -L * 0.08);

      const boom = new THREE.Mesh(boomGeo, sparMat);
      boom.scale.set(1, 1, L * 0.4);
      boom.position.set(0, 2.25, L * 0.14);

      boatRoot.add(hull, prow, cabin, mast, boom);

      // Hung side fenders along both sides
      for (const side of [-1, 1]) {
        for (const zOff of [-L * 0.16, L * 0.14]) {
          const fender = new THREE.Mesh(fenderGeo, fenderMat);
          fender.position.set(side * (B * 0.52), 0.42, zOff);
          boatRoot.add(fender);
        }
      }

      group.add(boatRoot);
      neighbours.push({
        root: boatRoot,
        worldX: slip.worldX,
        worldZ: slip.worldZ,
        headingDeg: slip.headingDeg,
        lengthM: L,
        phase: slip.phase,
      });
    }
  }

  return {
    group,
    update: (pose, assignedBerth, elapsedSec, waveHeightM, windSeaState) => {
      // Position Marinero on assigned berth quay next to windward bollard facing approaching boat
      const tanX = -assignedBerth.waterDirZ;
      const tanZ = assignedBerth.waterDirX;
      marineroRoot.position.set(
        assignedBerth.quayWorldX + tanX * 2.35 - assignedBerth.waterDirX * 0.8,
        0.96,
        assignedBerth.quayWorldZ + tanZ * 2.35 - assignedBerth.waterDirZ * 0.8,
      );
      marineroRoot.rotation.y = Math.atan2(assignedBerth.waterDirX, assignedBerth.waterDirZ);

      const kin = computeMarineroPose(pose, elapsedSec);
      marineroUpper.position.y = 0.82 + kin.bobY;
      marineroUpper.rotation.y = kin.torsoTwistY;
      rightArmPivot.rotation.set(kin.rightArmRotX, 0, kin.rightArmRotZ);
      leftArmPivot.rotation.set(0, 0, kin.leftArmRotZ);

      // Wave-sync adjacent moored neighbours
      for (let i = 0; i < neighbours.length; i += 1) {
        const n = neighbours[i];
        const motion = sampleGerstnerMotion(
          elapsedSec + n.phase,
          n.worldX,
          n.worldZ,
          Math.min(waveHeightM, 0.75),
          n.headingDeg,
          n.lengthM * 0.42,
          windSeaState,
        );
        n.root.position.y = motion.heaveM * 0.65;
        n.root.rotation.x = motion.pitchRad * 0.6;
        n.root.rotation.z = motion.rollRad * 0.6;
      }
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
