import * as THREE from 'three';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createResilientGltfLoader } from './resilientGltfLoader';

export type CoastalAssetId =
  | 'lighthouse-tower'
  | 'wooden-dock'
  | 'harbor-roof'
  | 'palm-tree'
  | 'coastal-rocks'
  | 'rowboat'
  | 'barrel'
  | 'crate'
  | 'pine-tree'
  | 'oak-tree'
  | 'lantern';

const COASTAL_ASSET_PATHS: Record<CoastalAssetId, string> = {
  'lighthouse-tower': '/assets/coastal/pirate/lighthouse-tower.glb',
  'wooden-dock': '/assets/coastal/pirate/wooden-dock.glb',
  'harbor-roof': '/assets/coastal/pirate/harbor-roof.glb',
  'palm-tree': '/assets/coastal/pirate/palm-tree.glb',
  'coastal-rocks': '/assets/coastal/pirate/coastal-rocks.glb',
  rowboat: '/assets/coastal/pirate/rowboat.glb',
  barrel: '/assets/coastal/pirate/barrel.glb',
  crate: '/assets/coastal/pirate/crate.glb',
  'pine-tree': '/assets/coastal/nature/pine-tree.glb',
  'oak-tree': '/assets/coastal/nature/oak-tree.glb',
  lantern: '/assets/coastal/town/lantern.glb',
};

interface CachedTemplate {
  scene: THREE.Group;
  naturalHeightM: number;
}

const templateCache = new Map<CoastalAssetId, Promise<CachedTemplate | null>>();
let sharedLoader: GLTFLoader | null = null;

function getLoader(): GLTFLoader {
  if (!sharedLoader) {
    sharedLoader = createResilientGltfLoader();
  }
  return sharedLoader;
}

function loadCoastalTemplate(id: CoastalAssetId): Promise<CachedTemplate | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  const existing = templateCache.get(id);
  if (existing) return existing;

  const url = COASTAL_ASSET_PATHS[id];
  const promise = new Promise<CachedTemplate | null>((resolve) => {
    getLoader().load(
      url,
      (gltf) => {
        const root = gltf.scene;
        root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        // Normalize bottom-center pivot cleanly to local origin (0, 0, 0)
        const normalized = new THREE.Group();
        root.position.set(-center.x, -box.min.y, -center.z);
        normalized.add(root);

        normalized.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const mat of mats) {
              if (mat && 'map' in mat && mat.map) {
                mat.map.colorSpace = THREE.SRGBColorSpace;
              }
            }
          }
        });

        resolve({
          scene: normalized,
          naturalHeightM: Math.max(0.05, size.y),
        });
      },
      undefined,
      () => {
        resolve(null);
      },
    );
  });

  templateCache.set(id, promise);
  return promise;
}

export interface CoastalPlacementOptions {
  x: number;
  y: number;
  z: number;
  targetHeightM?: number;
  scale?: number;
  rotY?: number;
  isSoftwareGl: boolean;
  isDisposed: () => boolean;
}

/**
 * Asynchronously mounts a normalized, cached CC0 Kenney coastal GLB prop into `parent`.
 * Cloned instances share geometries & textures with the cached template so disposal only
 * detaches scene nodes cleanly without leaking GPU allocations.
 */
export function placeCoastalAsset(
  parent: THREE.Group,
  id: CoastalAssetId,
  opts: CoastalPlacementOptions,
): void {
  void loadCoastalTemplate(id).then((template) => {
    if (!template || opts.isDisposed()) return;
    const instance = template.scene.clone(true);
    const uniformScale =
      typeof opts.targetHeightM === 'number'
        ? opts.targetHeightM / template.naturalHeightM
        : opts.scale ?? 1;
    instance.scale.setScalar(uniformScale);
    instance.position.set(opts.x, opts.y, opts.z);
    instance.rotation.y = opts.rotY ?? 0;
    instance.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = !opts.isSoftwareGl;
        child.receiveShadow = !opts.isSoftwareGl;
      }
    });
    parent.add(instance);
  });
}

/**
 * Creates a composite IALA Region A lateral channel buoy:
 * - 'port': Red cylindrical can body + can topmark + red sector beacon
 * - 'starboard': Green conical/tapered body + triangular cone topmark + green sector beacon
 */
export function createIalaBuoy(
  side: 'port' | 'starboard',
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
): THREE.Group {
  const group = new THREE.Group();
  const isPort = side === 'port';
  const colorHex = isPort ? 0xd93829 : 0x16a34a;
  const emissiveHex = isPort ? 0xff453a : 0x22c55e;

  const hullMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.52,
    metalness: 0.14,
  });
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.6,
    metalness: 0.2,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: emissiveHex,
    emissive: emissiveHex,
    emissiveIntensity: 1.55,
    roughness: 0.25,
  });
  disposables.push(hullMat, collarMat, beaconMat);

  // Floating skirt ring sitting at waterline
  const skirtGeo = new THREE.CylinderGeometry(1.15, 0.9, 0.56, 12);
  const bodyGeo = new THREE.CylinderGeometry(0.4, 0.72, 1.8, 10);
  const collarGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.22, 10);
  const topmarkGeo = isPort
    ? new THREE.CylinderGeometry(0.36, 0.36, 0.56, 10)
    : new THREE.ConeGeometry(0.42, 0.74, 10);
  const lensGeo = new THREE.SphereGeometry(0.22, 8, 6);
  disposables.push(skirtGeo, bodyGeo, collarGeo, topmarkGeo, lensGeo);

  const skirt = new THREE.Mesh(skirtGeo, hullMat);
  skirt.position.y = 0.08;
  const body = new THREE.Mesh(bodyGeo, hullMat);
  body.position.y = 1.18;
  const collar = new THREE.Mesh(collarGeo, collarMat);
  collar.position.y = 2.02;
  const topmark = new THREE.Mesh(topmarkGeo, hullMat);
  topmark.position.y = isPort ? 2.48 : 2.54;
  const lens = new THREE.Mesh(lensGeo, beaconMat);
  lens.position.y = isPort ? 2.9 : 3.04;

  for (const part of [skirt, body, collar, topmark]) {
    part.castShadow = !isSoftwareGl;
    part.receiveShadow = !isSoftwareGl;
  }

  group.add(skirt, body, collar, topmark, lens);
  return group;
}
