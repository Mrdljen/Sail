import * as THREE from 'three';
import type { ActiveHarbourPort, HarbourSignalLightState } from './types';

export function resolveSignalLampColor(light: HarbourSignalLightState): {
  colorHex: number;
  emissiveHex: number;
  intensity: number;
} {
  if (light === 'green') {
    return { colorHex: 0x34d399, emissiveHex: 0x10b981, intensity: 2.1 };
  }
  if (light === 'red') {
    return { colorHex: 0xf87171, emissiveHex: 0xef4444, intensity: 2.2 };
  }
  return { colorHex: 0xfbbf24, emissiveHex: 0xf59e0b, intensity: 1.85 };
}

export function computeHarborLampEmissiveIntensity(timeOfDayHours: number): number {
  const h = ((timeOfDayHours % 24) + 24) % 24;
  if (h >= 19.2 || h <= 5.8) return 2.4;
  if (h >= 17.5) return 0.5 + ((h - 17.5) / 1.7) * 1.9;
  if (h <= 7.2) return 2.4 - ((h - 5.8) / 1.4) * 1.9;
  return 0.12;
}

export interface PortDockPropsHandle {
  group: THREE.Group;
  update: (
    signalLight: HarbourSignalLightState,
    timeOfDayHours: number,
    elapsedSec: number,
  ) => void;
  dispose: () => void;
}

/**
 * Builds composite 3D quay furniture for an active port:
 *  - Harbourmaster pier-head signal light pole
 *  - Glowing blue-capped shore-power pedestals at serviced berths
 *  - Cast-iron mooring bollards
 *  - Warm dusk/night quay lanterns
 *  - Bobbing lazy-line / mooring pickup buoys
 */
export function buildPortDockProps(port: ActiveHarbourPort): PortDockPropsHandle {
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

  const ironMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x202730, roughness: 0.45, metalness: 0.65 }),
  );
  const darkHousingMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.25 }),
  );
  const pedestalBlueCapMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 1.5,
      roughness: 0.25,
    }),
  );
  const lampGlobeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.8,
      roughness: 0.3,
    }),
  );
  const signalLensMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    }),
  );
  const pickupBuoyMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.48, metalness: 0.08 }),
  );
  const buoyBandMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.42, metalness: 0.08 }),
  );

  // Shared geometries
  const postGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.13, 3.8, 10));
  const cowlGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.48, 10));
  const lensGeo = trackGeo(new THREE.SphereGeometry(0.24, 12, 10));
  const pedBaseGeo = trackGeo(new THREE.BoxGeometry(0.36, 1.05, 0.28));
  const pedCapGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.16, 0.18, 10));
  const bollardBaseGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.24, 0.12, 10));
  const bollardShaftGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.13, 0.42, 10));
  const bollardHeadGeo = trackGeo(new THREE.CylinderGeometry(0.17, 0.13, 0.12, 10));
  const lampStemGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.09, 3.1, 8));
  const lampGlobeGeo = trackGeo(new THREE.SphereGeometry(0.22, 10, 8));
  const buoyBodyGeo = trackGeo(new THREE.SphereGeometry(0.28, 12, 10));
  const buoyCollarGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.22, 0.18, 10));

  const tanX = -port.quayWaterDirZ;
  const tanZ = port.quayWaterDirX;

  // 0. Grounded ashlar quay pier slab + stone coping strip for quay-serviced berths
  if (port.berths.some((b) => b.kind !== 'mooring-buoy')) {
    const quayStoneMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd6cfc2, roughness: 0.88, metalness: 0.04 }),
    );
    const quayCapMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xb9b1a3, roughness: 0.82, metalness: 0.06 }),
    );
    const quayLenM = Math.max(26, port.quaySpanHalfM * 2 + 8);
    const quayBodyGeo = trackGeo(new THREE.BoxGeometry(quayLenM, 1.5, 7.2));
    const quayCapGeo = trackGeo(new THREE.BoxGeometry(quayLenM + 0.4, 0.22, 0.75));
    const quayYaw = -Math.atan2(tanZ, tanX);

    const quayGroup = new THREE.Group();
    quayGroup.position.set(
      port.quayWallPointX - port.quayWaterDirX * 3.6,
      0.22,
      port.quayWallPointZ - port.quayWaterDirZ * 3.6,
    );
    quayGroup.rotation.y = quayYaw;
    const deckMesh = new THREE.Mesh(quayBodyGeo, quayStoneMat);
    const copingMesh = new THREE.Mesh(quayCapGeo, quayCapMat);
    copingMesh.position.set(0, 0.84, 3.25);
    quayGroup.add(deckMesh, copingMesh);
    group.add(quayGroup);
  }

  // 1. Harbourmaster pier-head signal light pole (composite 3-part assembly)
  const signalGroup = new THREE.Group();
  signalGroup.position.set(
    port.quayWallPointX + tanX * (port.quaySpanHalfM * 0.45) - port.quayWaterDirX * 1.1,
    1.1,
    port.quayWallPointZ + tanZ * (port.quaySpanHalfM * 0.45) - port.quayWaterDirZ * 1.1,
  );
  const sigPost = new THREE.Mesh(postGeo, ironMat);
  sigPost.position.y = 1.9;
  const sigCowl = new THREE.Mesh(cowlGeo, darkHousingMat);
  sigCowl.position.y = 3.95;
  const sigLens = new THREE.Mesh(lensGeo, signalLensMat);
  sigLens.position.y = 3.75;
  signalGroup.add(sigPost, sigCowl, sigLens);
  group.add(signalGroup);

  const bobbingBuoys: Array<{ group: THREE.Group; phase: number }> = [];

  // 2. Shore-power pedestals, quay bollards & pickup buoys per berth
  port.berths.forEach((berth, idx) => {
    const bTanX = -berth.waterDirZ;
    const bTanZ = berth.waterDirX;

    if (berth.kind !== 'mooring-buoy') {
      // Two cast-iron cleats/bollards flanking each stern-to / alongside slot
      for (const side of [-1, 1]) {
        const bollard = new THREE.Group();
        bollard.position.set(
          berth.quayWorldX + bTanX * (side * 2.0) - berth.waterDirX * 0.55,
          0.95,
          berth.quayWorldZ + bTanZ * (side * 2.0) - berth.waterDirZ * 0.55,
        );
        const base = new THREE.Mesh(bollardBaseGeo, ironMat);
        base.position.y = 0.06;
        const shaft = new THREE.Mesh(bollardShaftGeo, ironMat);
        shaft.position.y = 0.28;
        const head = new THREE.Mesh(bollardHeadGeo, ironMat);
        head.position.y = 0.52;
        bollard.add(base, shaft, head);
        group.add(bollard);
      }

      // Glowing blue shore-power pedestal
      if (berth.hasShorePower) {
        const ped = new THREE.Group();
        ped.position.set(
          berth.quayWorldX - berth.waterDirX * 1.35,
          0.95,
          berth.quayWorldZ - berth.waterDirZ * 1.35,
        );
        const body = new THREE.Mesh(pedBaseGeo, darkHousingMat);
        body.position.y = 0.52;
        const cap = new THREE.Mesh(pedCapGeo, pedestalBlueCapMat);
        cap.position.y = 1.12;
        ped.add(body, cap);
        group.add(ped);
      }

      // Harbour quay lamp every odd berth
      if (idx % 2 === 0) {
        const lamp = new THREE.Group();
        lamp.position.set(
          berth.quayWorldX + bTanX * 4.5 - berth.waterDirX * 2.1,
          0.95,
          berth.quayWorldZ + bTanZ * 4.5 - berth.waterDirZ * 2.1,
        );
        const stem = new THREE.Mesh(lampStemGeo, ironMat);
        stem.position.y = 1.55;
        const globe = new THREE.Mesh(lampGlobeGeo, lampGlobeMat);
        globe.position.y = 3.15;
        lamp.add(stem, globe);
        group.add(lamp);
      }

      // Bobbing lazy-line pickup buoy slightly ahead of stern-to berth
      if (berth.kind === 'stern-to') {
        const buoy = new THREE.Group();
        buoy.position.set(
          berth.targetCenterX + berth.waterDirX * 7.8,
          0.02,
          berth.targetCenterZ + berth.waterDirZ * 7.8,
        );
        const hull = new THREE.Mesh(buoyBodyGeo, pickupBuoyMat);
        const collar = new THREE.Mesh(buoyCollarGeo, buoyBandMat);
        collar.position.y = 0.24;
        buoy.add(hull, collar);
        group.add(buoy);
        bobbingBuoys.push({ group: buoy, phase: idx * 1.7 });
      }
    } else {
      // Dedicated Navily mooring buoy
      const buoy = new THREE.Group();
      buoy.position.set(berth.quayWorldX, 0.04, berth.quayWorldZ);
      const hull = new THREE.Mesh(buoyBodyGeo, pickupBuoyMat);
      hull.scale.set(1.45, 1.15, 1.45);
      const collar = new THREE.Mesh(buoyCollarGeo, buoyBandMat);
      collar.position.y = 0.34;
      buoy.add(hull, collar);
      group.add(buoy);
      bobbingBuoys.push({ group: buoy, phase: idx * 2.3 });
    }
  });

  return {
    group,
    update: (signalLight, timeOfDayHours, elapsedSec) => {
      const sig = resolveSignalLampColor(signalLight);
      signalLensMat.color.setHex(sig.colorHex);
      signalLensMat.emissive.setHex(sig.emissiveHex);
      signalLensMat.emissiveIntensity = sig.intensity;

      const lampIntensity = computeHarborLampEmissiveIntensity(timeOfDayHours);
      lampGlobeMat.emissiveIntensity = lampIntensity;

      for (let i = 0; i < bobbingBuoys.length; i += 1) {
        const b = bobbingBuoys[i];
        b.group.position.y = 0.03 + Math.sin(elapsedSec * 2.1 + b.phase) * 0.06;
        b.group.rotation.z = Math.sin(elapsedSec * 1.6 + b.phase) * 0.08;
      }
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
