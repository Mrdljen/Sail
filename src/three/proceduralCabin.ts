import * as THREE from 'three';
import type { CabinStation } from '../types/sailing';
import type { InteractiveAction } from './boatBuilder';
import type { ProceduralTextureSet } from './proceduralTextures';

export interface CabinStationPose {
  eye: THREE.Vector3;
  look: THREE.Vector3;
  label: string;
}

export interface ProceduralCabinBuild {
  cabinRoomGroup: THREE.Group;
  cabinEyeLocal: THREE.Vector3;
  cabinLookLocal: THREE.Vector3;
  cabinStations: Record<CabinStation, CabinStationPose>;
  cabinLight: THREE.PointLight;
  cabinLampMat: THREE.MeshStandardMaterial;
  vhfScreenMat: THREE.MeshStandardMaterial;
  windvaneBtnMat: THREE.MeshStandardMaterial;
  breakerMeshes: Record<string, THREE.Mesh>;
}

/** Smoothly curved cruising sailboat beam half-width (meters) from aft transom (z=+1.95) to bow stem (z=-3.35). */
function halfBeamAt(z: number): number {
  const t = THREE.MathUtils.clamp((z - -3.35) / (1.95 - -3.35), 0, 1);
  // Bow t=0 narrows to 0.38m; max beam near t=0.62 (z~0) is 1.50m; stern t=1 tapers to 1.18m
  return 0.38 + 1.14 * Math.sin(Math.pow(t, 0.72) * Math.PI * 0.78);
}

/** Creates a curved, tapering lofted buffer geometry between longitudinal stations. */
function createLoftedSurfaceGeo(
  zSamples: number[],
  vSamples: number[],
  evalPos: (z: number, v: number, out: THREE.Vector3) => void,
  flipWinding = false,
): THREE.BufferGeometry {
  const nz = zSamples.length;
  const nv = vSamples.length;
  const positions = new Float32Array(nz * nv * 3);
  const uvs = new Float32Array(nz * nv * 2);
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  for (let iz = 0; iz < nz; iz += 1) {
    const z = zSamples[iz];
    const u = iz / Math.max(1, nz - 1);
    for (let iv = 0; iv < nv; iv += 1) {
      const v = vSamples[iv];
      evalPos(z, v, tmp);
      const pIdx = (iz * nv + iv) * 3;
      positions[pIdx] = tmp.x;
      positions[pIdx + 1] = tmp.y;
      positions[pIdx + 2] = tmp.z;
      const uvIdx = (iz * nv + iv) * 2;
      uvs[uvIdx] = u * 1.4;
      uvs[uvIdx + 1] = v * 1.0;
    }
  }

  for (let iz = 0; iz < nz - 1; iz += 1) {
    for (let iv = 0; iv < nv - 1; iv += 1) {
      const a = iz * nv + iv;
      const b = a + 1;
      const c = a + nv;
      const d = c + 1;
      if (flipWinding) {
        indices.push(a, c, d, a, d, b);
      } else {
        indices.push(a, b, d, a, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Tailored bevelled upholstery cushion geometry with soft rounded corners. */
function createBevelledCushionGeo(width: number, height: number, depth: number, radius = 0.035): THREE.BufferGeometry {
  const b = Math.min(0.022, height * 0.24, width * 0.12, depth * 0.12);
  const innerW = Math.max(0.04, width - b * 2);
  const innerD = Math.max(0.04, depth - b * 2);
  const r = Math.min(radius, innerW * 0.3, innerD * 0.3);
  const hw = innerW * 0.5;
  const hd = innerD * 0.5;

  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, height - b * 2),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

/** Bevelled oval marine portlight frame + outer/inner ring. */
function createOvalPortlightGeo(rx: number, ry: number, depth: number, thickness: number): THREE.BufferGeometry {
  const outer = new THREE.Shape();
  outer.absellipse(0, 0, rx + thickness, ry + thickness, 0, Math.PI * 2, false, 0);
  const hole = new THREE.Path();
  hole.absellipse(0, 0, rx, ry, 0, Math.PI * 2, true, 0);
  outer.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 24,
  });
  geo.center();
  return geo;
}

/**
 * Builds an enclosed, tapered cruising-sailboat interior cabin with:
 * - Curved hull planking, arched coachroof deckhead, teak ribs & bevelled oval portlights
 * - U-shaped salon settees + drop-leaf dinette table
 * - L-shaped starboard galley (sink, faucet, gimballed 2-burner stove, 12V fridge)
 * - Port Nav Station (chart table, MFD, Chart Plotter, VHF, Barometer, Ammeter, 12V Breakers)
 * - Forward V-berth past the keel-stepped teak mast compression post
 * - 3 clickable sole waypoints (`Companionway`, `Salon`, `Nav Station`) for tap-to-walk navigation
 */
export function buildProceduralCabin(
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
  disposables: Array<{ dispose: () => void }>,
  registerInteractive: (mesh: THREE.Object3D, action: InteractiveAction, label: string) => void,
): ProceduralCabinBuild {
  const cabinRoomGroup = new THREE.Group();
  cabinRoomGroup.name = 'ProceduralCabinRoom';
  cabinRoomGroup.visible = false;

  const cabinStations: Record<CabinStation, CabinStationPose> = {
    companionway: {
      eye: new THREE.Vector3(0, 1.46, 1.48),
      look: new THREE.Vector3(0, 1.02, -1.55),
      label: 'Companionway Ladder',
    },
    salon: {
      eye: new THREE.Vector3(0.06, 1.38, 0.36),
      look: new THREE.Vector3(-0.32, 0.96, -1.25),
      label: 'Main Salon',
    },
    'nav-station': {
      eye: new THREE.Vector3(-0.46, 1.24, -0.02),
      look: new THREE.Vector3(-0.92, 0.90, -0.92),
      label: 'Nav Station & Instruments',
    },
  };

  const cabinEyeLocal = cabinStations.companionway.eye.clone();
  const cabinLookLocal = cabinStations.companionway.look.clone();

  const soleMat = new THREE.MeshStandardMaterial({
    color: 0xf4eee2,
    map: textures.teakHollyTex,
    roughness: 0.40,
    metalness: 0.04,
  });
  const mahoganyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.mahoganyColor,
    bumpMap: textures.mahoganyBump,
    bumpScale: 0.008,
    roughness: 0.34,
    metalness: 0.05,
  });
  const teakTrimMat = new THREE.MeshStandardMaterial({
    color: 0xf6efe3,
    map: textures.teakColor,
    bumpMap: textures.teakBump,
    bumpScale: 0.012,
    roughness: 0.48,
    metalness: 0.03,
  });
  const hullShellMat = new THREE.MeshStandardMaterial({
    color: 0xeae2d2,
    roughness: 0.80,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const linerMat = new THREE.MeshStandardMaterial({
    color: 0xefe9dc,
    roughness: 0.82,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const cushionMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.fabricCushionTex,
    bumpMap: textures.fabricCushionBump,
    bumpScale: 0.012,
    roughness: 0.92,
    metalness: 0.0,
    sheen: 0.36,
    sheenColor: new THREE.Color(0xa6bdd6),
    sheenRoughness: 0.68,
  });
  const pillowWarmMat = new THREE.MeshPhysicalMaterial({
    color: 0xc2a37a,
    bumpMap: textures.fabricCushionBump,
    bumpScale: 0.01,
    roughness: 0.90,
    sheen: 0.32,
    sheenColor: new THREE.Color(0xe5d3b7),
    sheenRoughness: 0.72,
  });
  const pillowTerracottaMat = new THREE.MeshPhysicalMaterial({
    color: 0x9e563f,
    bumpMap: textures.fabricCushionBump,
    bumpScale: 0.01,
    roughness: 0.90,
    sheen: 0.28,
    sheenColor: new THREE.Color(0xd2917b),
    sheenRoughness: 0.72,
  });
  const cushionPipingMat = new THREE.MeshStandardMaterial({
    color: 0xe3dac7,
    roughness: 0.76,
    metalness: 0.0,
  });
  const rubberGasketMat = new THREE.MeshStandardMaterial({
    color: 0x1a1e24,
    roughness: 0.86,
    metalness: 0.05,
  });
  const portSeaBackingMat = new THREE.MeshStandardMaterial({
    color: 0x173e5c,
    emissive: 0x0b253a,
    emissiveIntensity: 0.35,
    roughness: 0.28,
    metalness: 0.15,
  });
  const slateMat = new THREE.MeshStandardMaterial({
    color: 0x141d25,
    roughness: 0.34,
    metalness: 0.45,
  });
  const stainlessMat = new THREE.MeshStandardMaterial({
    color: 0xd0d7df,
    roughness: 0.20,
    metalness: 0.88,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc99a36,
    roughness: 0.24,
    metalness: 0.86,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xcfe9f7,
    roughness: 0.06,
    metalness: 0.08,
    transparent: true,
    opacity: 0.36,
    envMapIntensity: 1.45,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mfdScreenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.helmInstrumentTex,
    emissive: 0xffffff,
    emissiveMap: textures.helmInstrumentTex,
    emissiveIntensity: 0.86,
    roughness: 0.2,
  });
  const plotterScreenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.chartPlotterTex,
    emissive: 0xffffff,
    emissiveMap: textures.chartPlotterTex,
    emissiveIntensity: 0.78,
    roughness: 0.22,
  });
  const barometerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.barometerTex,
    roughness: 0.28,
  });
  const ammeterMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.ammeterTex,
    emissive: 0xffffff,
    emissiveMap: textures.ammeterTex,
    emissiveIntensity: 0.52,
    roughness: 0.24,
  });
  const switchPanelMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.switchPanel,
    roughness: 0.45,
    metalness: 0.2,
  });
  const paperChartMat = new THREE.MeshStandardMaterial({
    color: 0xd8cdb6,
    map: textures.nauticalChartTex,
    roughness: 0.92,
    metalness: 0.0,
  });
  const vhfScreenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.vhfLiveTex,
    emissive: 0xffffff,
    emissiveMap: textures.vhfLiveTex,
    emissiveIntensity: 0.88,
    roughness: 0.24,
  });
  const cabinLampMat = new THREE.MeshStandardMaterial({
    color: 0xffd28a,
    emissive: 0xffb347,
    emissiveIntensity: 1.05,
    roughness: 0.35,
  });
  const windvaneBtnMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 0.35,
    roughness: 0.35,
  });
  const waypointMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.25,
    roughness: 0.35,
    metalness: 0.5,
  });

  disposables.push(
    soleMat,
    mahoganyMat,
    teakTrimMat,
    hullShellMat,
    linerMat,
    cushionMat,
    pillowWarmMat,
    pillowTerracottaMat,
    cushionPipingMat,
    rubberGasketMat,
    portSeaBackingMat,
    slateMat,
    stainlessMat,
    brassMat,
    glassMat,
    mfdScreenMat,
    plotterScreenMat,
    barometerMat,
    ammeterMat,
    switchPanelMat,
    paperChartMat,
    vhfScreenMat,
    cabinLampMat,
    windvaneBtnMat,
    waypointMat,
  );

  const addPart = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    parent: THREE.Object3D = cabinRoomGroup,
  ): THREE.Mesh => {
    disposables.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = !isSoftwareGl;
    mesh.receiveShadow = !isSoftwareGl;
    parent.add(mesh);
    return mesh;
  };

  // 1. Tapered Teak & Holly Cabin Sole + Bilge Sump Lid + Walk Waypoints
  const soleShape = new THREE.Shape();
  const zStations = [-3.35, -2.55, -1.75, -0.85, 0.0, 0.95, 1.88];
  soleShape.moveTo(-halfBeamAt(zStations[0]) * 0.52, -zStations[0]);
  for (const z of zStations) {
    soleShape.lineTo(halfBeamAt(z) * 0.62, -z);
  }
  for (let i = zStations.length - 1; i >= 0; i -= 1) {
    const z = zStations[i];
    soleShape.lineTo(-halfBeamAt(z) * 0.62, -z);
  }
  soleShape.closePath();
  const soleGeo = new THREE.ExtrudeGeometry(soleShape, { depth: 0.055, bevelEnabled: false });
  soleGeo.rotateX(-Math.PI / 2);
  addPart(soleGeo, soleMat, 0, 0.025, 0);

  const bilgeLid = addPart(new THREE.BoxGeometry(0.42, 0.022, 0.56), teakTrimMat, 0, 0.088, 0.25);
  addPart(new THREE.RingGeometry(0.024, 0.04, 14), brassMat, 0, 0.102, 0.06).rotation.x = -Math.PI / 2;
  registerInteractive(bilgeLid, 'toggle-bilge', 'Bilge Sump Inspection & Pump');

  // Tap-to-walk cabin sole pads
  const waypointPads: Array<{ x: number; z: number; action: InteractiveAction; label: string }> = [
    { x: 0, z: 1.32, action: 'walk-cabin-companionway', label: 'Walk to Companionway Steps' },
    { x: 0.05, z: 0.36, action: 'walk-cabin-salon', label: 'Walk to Main Salon' },
    { x: -0.44, z: -0.18, action: 'walk-cabin-nav', label: 'Walk to Nav Station & Plotter' },
  ];
  for (const wp of waypointPads) {
    const ringGeo = new THREE.CylinderGeometry(0.16, 0.18, 0.014, 18);
    const pad = addPart(ringGeo, waypointMat, wp.x, 0.086, wp.z);
    registerInteractive(pad, wp.action, wp.label);
  }

  // 2. Curved, Tapering Hull Topsides & Mahogany Battens + Coachroof Coaming (Port & Starboard)
  const loftZ = [-3.35, -2.75, -2.15, -1.55, -0.95, -0.35, 0.25, 0.85, 1.38, 1.88];
  const hullV = [0, 0.32, 0.68, 1.0]; // 0=sole edge -> 1=sheer shelf y=1.18
  for (const side of [-1, 1]) {
    const hullGeo = createLoftedSurfaceGeo(
      loftZ,
      hullV,
      (z, v, out) => {
        const hb = halfBeamAt(z);
        const flare = Math.sin(v * Math.PI * 0.5) * hb + (1 - Math.sin(v * Math.PI * 0.5)) * (hb * 0.62);
        const y = 0.06 + v * 1.12;
        out.set(side * flare, y, z);
      },
      side < 0,
    );
    addPart(hullGeo, hullShellMat);

    // Tumblehome coachroof coaming sloping softly inward from sheer (y=1.18) up to arched deckhead edge (y=1.82)
    const coamingGeo = createLoftedSurfaceGeo(
      loftZ,
      [0, 0.5, 1],
      (z, v, out) => {
        const hb = halfBeamAt(z);
        const x = side * (hb * (1 - 0.19 * v));
        const y = 1.18 + v * 0.64;
        out.set(x, y, z);
      },
      side < 0,
    );
    addPart(coamingGeo, linerMat);

    // Mahogany sheer shelf + longitudinal ceiling battens along curved topsides
    for (const rz of [-2.55, -1.75, -0.95, -0.15, 0.65, 1.42]) {
      const hb = halfBeamAt(rz);
      const rib = addPart(new THREE.BoxGeometry(0.045, 0.88, 0.05), teakTrimMat, side * (hb * 0.87), 0.68, rz);
      rib.rotation.z = side * -0.26;
    }
    for (const bY of [0.76, 0.90, 1.04]) {
      const battenGeo = createLoftedSurfaceGeo(
        [-2.8, -1.75, -0.7, 0.35, 1.35],
        [-0.018, 0.018],
        (z, dv, out) => {
          const hb = halfBeamAt(z);
          const v = (bY - 0.06) / 1.12;
          const flare = Math.sin(v * Math.PI * 0.5) * hb + (1 - Math.sin(v * Math.PI * 0.5)) * (hb * 0.62);
          out.set(side * (flare - 0.018), bY + dv, z);
        },
        side < 0,
      );
      addPart(battenGeo, teakTrimMat);
    }

    // 3 recessed oval marine portlights per side (anodized gasket + sea-tint backing + stainless outer bezel + glass)
    const portZList = [-1.18, -0.15, 0.88];
    for (const pz of portZList) {
      const hb = halfBeamAt(pz);
      const px = side * (hb * 0.88);
      const rotY = (side * Math.PI) / 2;
      const rotZ = side * 0.24;

      const seaBack = addPart(new THREE.CircleGeometry(0.225, 22), portSeaBackingMat, px + side * 0.012, 1.46, pz);
      seaBack.scale.set(1.0, 0.52, 1.0);
      seaBack.rotation.y = rotY;
      seaBack.rotation.z = rotZ;

      const gasket = addPart(createOvalPortlightGeo(0.205, 0.105, 0.028, 0.022), rubberGasketMat, px - side * 0.008, 1.46, pz);
      gasket.rotation.y = rotY;
      gasket.rotation.z = rotZ;

      const frame = addPart(createOvalPortlightGeo(0.228, 0.118, 0.036, 0.026), stainlessMat, px - side * 0.014, 1.46, pz);
      frame.rotation.y = rotY;
      frame.rotation.z = rotZ;

      const pane = addPart(new THREE.CircleGeometry(0.22, 22), glassMat, px - side * 0.004, 1.46, pz);
      pane.scale.set(1.0, 0.52, 1.0);
      pane.rotation.y = rotY;
      pane.rotation.z = rotZ;
      pane.renderOrder = 4;
    }
  }

  // 3. Arched Coachroof Deckhead + Teak Grab Rails + Overhead Deck Hatch
  const roofGeo = createLoftedSurfaceGeo(
    loftZ,
    [-1, -0.65, -0.32, 0, 0.32, 0.65, 1],
    (z, u, out) => {
      const roofHalfW = halfBeamAt(z) * 0.81;
      const x = u * roofHalfW;
      const camber = 1.82 + 0.14 * (1 - u * u);
      // Forward of z=-1.75 the coachroof steps gently down to flush foredeck (y=1.42)
      const bowDrop = z < -1.75 ? ((z - -1.75) / -1.6) * 0.38 : 0;
      out.set(x, camber - bowDrop, z);
    },
    true,
  );
  addPart(roofGeo, linerMat);

  // Curved transverse teak deckhead beams & overhead grab rails
  for (const bz of [-1.42, -0.58, 0.28, 1.12]) {
    const rw = halfBeamAt(bz) * 1.54;
    addPart(new THREE.BoxGeometry(rw, 0.055, 0.065), teakTrimMat, 0, 1.88, bz);
  }
  for (const side of [-1, 1]) {
    const rail = addPart(new THREE.CylinderGeometry(0.017, 0.017, 2.55, 8), teakTrimMat, side * 0.50, 1.81, 0.08);
    rail.rotation.x = Math.PI / 2;
  }

  // Overhead skylight hatch coaming & clear acrylic pane
  addPart(new THREE.BoxGeometry(0.68, 0.07, 0.045), teakTrimMat, 0, 1.91, -1.42);
  addPart(new THREE.BoxGeometry(0.68, 0.07, 0.045), teakTrimMat, 0, 1.91, -0.88);
  addPart(new THREE.BoxGeometry(0.045, 0.07, 0.56), teakTrimMat, -0.32, 1.91, -1.15);
  addPart(new THREE.BoxGeometry(0.045, 0.07, 0.56), teakTrimMat, 0.32, 1.91, -1.15);
  const hatchPane = addPart(new THREE.PlaneGeometry(0.60, 0.50), glassMat, 0, 1.935, -1.15);
  hatchPane.rotation.x = Math.PI / 2;
  hatchPane.renderOrder = 4;

  // Brass overhead dome lamp & balanced warm interior PointLights
  const lampRing = addPart(new THREE.CylinderGeometry(0.11, 0.125, 0.045, 18), brassMat, 0, 1.90, 0.18);
  const lampLens = addPart(new THREE.CylinderGeometry(0.085, 0.085, 0.025, 18), cabinLampMat, 0, 1.88, 0.18);
  registerInteractive(lampRing, 'toggle-cabin-lights', 'Salon Brass Dome Lamp');
  registerInteractive(lampLens, 'toggle-cabin-lights', 'Salon Brass Dome Lamp');

  const cabinLight = new THREE.PointLight(0xffcb82, 0.96, 6.8, 1.2);
  cabinLight.position.set(0.05, 1.74, 0.18);
  cabinRoomGroup.add(cabinLight);
  const navChartLight = new THREE.PointLight(0xffd79e, 0.38, 3.8, 1.3);
  navChartLight.position.set(-0.68, 1.48, -0.68);
  cabinRoomGroup.add(navChartLight);

  // 4. Forward Salon Bulkhead Archway + Keel-Stepped Mast Compression Post + Forward V-Berth
  const fwdBulkW = halfBeamAt(-1.75);
  for (const side of [-1, 1]) {
    addPart(new THREE.BoxGeometry(fwdBulkW * 0.58, 1.76, 0.07), mahoganyMat, side * fwdBulkW * 0.65, 0.94, -1.75);
  }
  addPart(new THREE.BoxGeometry(fwdBulkW * 1.1, 0.32, 0.07), mahoganyMat, 0, 1.66, -1.75);
  // Mast compression post centered along bulkhead entrance
  addPart(new THREE.CylinderGeometry(0.042, 0.048, 1.82, 14), teakTrimMat, 0, 0.96, -1.75);

  // Tapered Forward V-Berth mattresses & mahogany bunk base + hull bookshelves
  const vBerthGeo = createLoftedSurfaceGeo(
    [-3.32, -2.55, -1.82],
    [-1, 0, 1],
    (z, u, out) => {
      const hb = halfBeamAt(z) * 0.92;
      out.set(u * hb, 0.54, z);
    },
    true,
  );
  addPart(vBerthGeo, cushionMat);
  addPart(new THREE.BoxGeometry(1.1, 0.45, 1.46), mahoganyMat, 0, 0.29, -2.55);
  // Forward bow bulkhead & triangular anchor locker hatch
  addPart(new THREE.BoxGeometry(0.95, 1.45, 0.07), mahoganyMat, 0, 0.78, -3.35);

  // 5. Aft Companionway Bulkhead, Sliding Hatch Hood & Angled Teak Steps
  const aftW = halfBeamAt(1.88);
  for (const side of [-1, 1]) {
    addPart(new THREE.BoxGeometry(aftW * 0.68, 1.80, 0.07), mahoganyMat, side * aftW * 0.62, 0.94, 1.88);
  }
  addPart(new THREE.BoxGeometry(0.92, 0.48, 0.07), mahoganyMat, 0, 0.28, 1.88);
  // Clear companionway drop-boards opening up to sunlit bridge deck / mast sightline
  const compOpening = addPart(new THREE.PlaneGeometry(0.76, 1.15), glassMat, 0, 1.24, 1.88);
  compOpening.renderOrder = 4;
  for (let step = 0; step < 4; step += 1) {
    const stepMesh = addPart(
      new THREE.BoxGeometry(0.62, 0.036, 0.20),
      teakTrimMat,
      0,
      0.30 + step * 0.24,
      1.56 + step * 0.09,
    );
    stepMesh.rotation.x = 0.06;
  }

  // 6. U-Shaped Salon Settees (bevelled woven cushions, throw pillows, piped bolster trim) & Drop-Leaf Dinette Table
  for (const side of [-1, 1]) {
    const zMid = 0.52;
    const len = side < 0 ? 1.28 : 1.08;
    const xBase = side * (halfBeamAt(zMid) * 0.67);
    addPart(new THREE.BoxGeometry(0.54, 0.32, len), mahoganyMat, xBase, 0.23, zMid);
    addPart(
      createBevelledCushionGeo(0.58, 0.125, len - 0.04, 0.04),
      cushionMat,
      xBase - side * 0.02,
      0.445,
      zMid,
    );
    // Subtle cream piping strip along cushion edge
    addPart(new THREE.BoxGeometry(0.016, 0.016, len - 0.10), cushionPipingMat, xBase - side * 0.30, 0.48, zMid);

    const backrest = addPart(
      createBevelledCushionGeo(0.14, 0.34, len - 0.06, 0.04),
      cushionMat,
      xBase + side * 0.22,
      0.66,
      zMid,
    );
    backrest.rotation.z = side * -0.14;

    // Warm woven throw pillow tucked into forward corner of each settee
    const pillow = addPart(
      createBevelledCushionGeo(0.11, 0.24, 0.30, 0.05),
      side < 0 ? pillowWarmMat : pillowTerracottaMat,
      xBase + side * 0.10,
      0.61,
      zMid - len * 0.28,
    );
    pillow.rotation.z = side * -0.28;
    pillow.rotation.y = side * 0.35;

    // Overhead hull-side teak bookshelf lockers + pilot guide books
    addPart(new THREE.BoxGeometry(0.24, 0.28, len - 0.12), mahoganyMat, xBase + side * 0.18, 1.10, zMid);
    addPart(new THREE.BoxGeometry(0.16, 0.21, 0.045), pillowTerracottaMat, xBase + side * 0.13, 1.12, zMid - 0.22);
    addPart(new THREE.BoxGeometry(0.16, 0.20, 0.04), pillowWarmMat, xBase + side * 0.13, 1.12, zMid - 0.17);
  }

  // Centerline Drop-Leaf Teak Table with raised sea fiddles & ceramic Adriatic mug
  addPart(new THREE.BoxGeometry(0.14, 0.52, 0.72), mahoganyMat, 0.06, 0.33, 0.52);
  addPart(new THREE.BoxGeometry(0.64, 0.04, 0.96), teakTrimMat, 0.06, 0.61, 0.52);
  addPart(new THREE.BoxGeometry(0.66, 0.025, 0.025), teakTrimMat, 0.06, 0.64, 0.05);
  addPart(new THREE.BoxGeometry(0.66, 0.025, 0.025), teakTrimMat, 0.06, 0.64, 0.99);
  addPart(new THREE.CylinderGeometry(0.042, 0.036, 0.095, 14), cushionPipingMat, 0.18, 0.68, 0.66);

  // 7. Starboard L-Shaped Galley (Stainless Sink + Gooseneck Faucet, Gimballed 2-Burner Stove, 12V Fridge)
  addPart(new THREE.BoxGeometry(0.56, 0.68, 1.18), mahoganyMat, 0.88, 0.41, 1.15);
  addPart(new THREE.BoxGeometry(0.60, 0.045, 1.22), cushionPipingMat, 0.86, 0.77, 1.15);
  // Galley L-return forward lip
  addPart(new THREE.BoxGeometry(0.42, 0.68, 0.48), mahoganyMat, 0.58, 0.41, 1.48);
  addPart(new THREE.BoxGeometry(0.46, 0.045, 0.52), cushionPipingMat, 0.56, 0.77, 1.48);

  // Double stainless sink & curved faucet
  addPart(new THREE.BoxGeometry(0.32, 0.03, 0.34), stainlessMat, 0.64, 0.80, 1.44);
  addPart(new THREE.CylinderGeometry(0.012, 0.015, 0.19, 10), stainlessMat, 0.76, 0.89, 1.54);
  // Gimballed 2-burner stainless range + pot fiddles
  addPart(new THREE.BoxGeometry(0.34, 0.036, 0.44), stainlessMat, 0.88, 0.80, 1.02);
  addPart(new THREE.CylinderGeometry(0.065, 0.065, 0.02, 14), slateMat, 0.86, 0.83, 0.92);
  addPart(new THREE.CylinderGeometry(0.055, 0.055, 0.02, 14), slateMat, 0.86, 0.83, 1.12);
  addPart(new THREE.CylinderGeometry(0.01, 0.01, 0.36, 8), stainlessMat, 0.70, 0.85, 1.02).rotation.x = Math.PI / 2;

  // Under-counter 12V Fridge door
  const fridgeDoor = addPart(new THREE.BoxGeometry(0.04, 0.46, 0.40), slateMat, 0.59, 0.42, 0.82);
  addPart(new THREE.BoxGeometry(0.025, 0.14, 0.025), stainlessMat, 0.565, 0.50, 0.94);
  registerInteractive(fridgeDoor, 'toggle-fridge', '12V Galley Fridge & Chilled Stores');

  // 8. Port Nav Station Desk, Paper Chart + Brass Dividers, Live MFD + Chart Plotter + Autopilot + VHF + Barometer + 12V Breakers
  const navDesk = new THREE.Group();
  navDesk.position.set(-0.92, 0, -0.78);
  cabinRoomGroup.add(navDesk);

  addPart(new THREE.BoxGeometry(0.66, 0.68, 1.02), mahoganyMat, 0, 0.41, 0, navDesk);
  addPart(new THREE.BoxGeometry(0.70, 0.045, 1.06), teakTrimMat, 0.02, 0.77, 0, navDesk);
  const paperChart = addPart(new THREE.PlaneGeometry(0.56, 0.82), paperChartMat, 0.02, 0.798, 0, navDesk);
  paperChart.rotation.x = -Math.PI / 2;
  // Brass chart dividers & navigation ruler resting cleanly on the chart table
  const divArmA = addPart(new THREE.CylinderGeometry(0.004, 0.002, 0.17, 6), brassMat, 0.14, 0.806, 0.18, navDesk);
  divArmA.rotation.set(Math.PI / 2, 0, 0.24);
  const divArmB = addPart(new THREE.CylinderGeometry(0.004, 0.002, 0.17, 6), brassMat, 0.16, 0.806, 0.18, navDesk);
  divArmB.rotation.set(Math.PI / 2, 0, -0.18);

  // Dedicated slanted Nav Instrument Console facing aft-inward toward Skipper at Nav Station
  const navConsole = new THREE.Group();
  navConsole.position.set(-0.08, 1.06, -0.44);
  navConsole.rotation.y = 0.24;
  navConsole.rotation.x = -0.22;
  navDesk.add(navConsole);

  addPart(new THREE.BoxGeometry(0.96, 0.34, 0.08), slateMat, 0, 0, 0, navConsole);
  const mfdBezel = addPart(new THREE.BoxGeometry(0.42, 0.27, 0.025), slateMat, -0.23, 0.01, 0.042, navConsole);
  const mfdFace = addPart(new THREE.PlaneGeometry(0.39, 0.24), mfdScreenMat, -0.23, 0.01, 0.056, navConsole);
  registerInteractive(mfdBezel, 'toggle-instruments', 'Marine Sailing MFD Display');
  registerInteractive(mfdFace, 'toggle-instruments', 'Marine Sailing MFD Display');

  const plotterBezel = addPart(new THREE.BoxGeometry(0.42, 0.27, 0.025), slateMat, 0.23, 0.01, 0.042, navConsole);
  const plotterFace = addPart(new THREE.PlaneGeometry(0.39, 0.24), plotterScreenMat, 0.23, 0.01, 0.056, navConsole);
  registerInteractive(plotterBezel, 'toggle-instruments', 'Nav Station Chart Plotter');
  registerInteractive(plotterFace, 'toggle-instruments', 'Nav Station Chart Plotter');

  // Autopilot head mounted right under the MFD
  const apGroup = new THREE.Group();
  apGroup.position.set(-0.22, 0.83, -0.35);
  apGroup.rotation.x = -0.58;
  apGroup.rotation.y = 0.20;
  navDesk.add(apGroup);
  addPart(new THREE.BoxGeometry(0.36, 0.085, 0.048), slateMat, 0, 0, 0, apGroup);
  const apSpecs: Array<{ x: number; action: InteractiveAction; label: string; color: number }> = [
    { x: -0.10, action: 'steer-port-5', label: 'Autopilot: Steer Port -5°', color: 0x38bdf8 },
    { x: 0, action: 'toggle-windvane', label: 'Autopilot: Windvane Clutch', color: 0x10b981 },
    { x: 0.10, action: 'steer-stbd-5', label: 'Autopilot: Steer Starboard +5°', color: 0xf59e0b },
  ];
  apSpecs.forEach(({ x, action, label, color }) => {
    const btnGeo = new THREE.CylinderGeometry(0.024, 0.026, 0.02, 12);
    btnGeo.rotateX(Math.PI / 2);
    const mat =
      action === 'toggle-windvane'
        ? windvaneBtnMat
        : (() => {
            const m = new THREE.MeshStandardMaterial({
              color,
              emissive: color,
              emissiveIntensity: 0.40,
              roughness: 0.32,
            });
            disposables.push(m);
            return m;
          })();
    const btn = addPart(btnGeo, mat, x, 0, 0.026, apGroup);
    registerInteractive(btn, action, label);
  });

  // Side bulkhead over Nav Desk: VHF Radio, Barometer, 12V Ammeter & 12V Breaker Switchboard
  const navSidePanel = new THREE.Group();
  navSidePanel.position.set(-0.30, 1.08, 0.02);
  navSidePanel.rotation.y = Math.PI / 2;
  navSidePanel.rotation.x = 0.14;
  navDesk.add(navSidePanel);

  addPart(new THREE.BoxGeometry(0.84, 0.44, 0.05), mahoganyMat, 0, 0, 0, navSidePanel);

  // Brass Aneroid Barometer + 12V Ammeter on left side of panel
  const baroCase = addPart(new THREE.CylinderGeometry(0.085, 0.09, 0.036, 18), brassMat, -0.28, 0.10, 0.03, navSidePanel);
  baroCase.rotation.x = Math.PI / 2;
  addPart(new THREE.CircleGeometry(0.072, 18), barometerMat, -0.28, 0.10, 0.05, navSidePanel);
  addPart(new THREE.BoxGeometry(0.24, 0.15, 0.022), slateMat, -0.28, -0.10, 0.03, navSidePanel);
  addPart(new THREE.PlaneGeometry(0.21, 0.12), ammeterMat, -0.28, -0.10, 0.043, navSidePanel);

  // VHF Ch 16 Radio center
  const vhfBody = addPart(new THREE.BoxGeometry(0.26, 0.16, 0.045), slateMat, 0.01, 0.10, 0.035, navSidePanel);
  const vhfScreen = addPart(new THREE.PlaneGeometry(0.22, 0.12), vhfScreenMat, 0.01, 0.10, 0.060, navSidePanel);
  registerInteractive(vhfBody, 'toggle-vhf', 'VHF Channel 16 Radio');
  registerInteractive(vhfScreen, 'toggle-vhf', 'VHF Channel 16 Radio');

  // 12V DC Breaker Switchboard on right side of panel
  addPart(new THREE.PlaneGeometry(0.26, 0.34), switchPanelMat, 0.27, 0.0, 0.028, navSidePanel);
  const breakerMeshes: Record<string, THREE.Mesh> = {};
  const breakerActions: Array<{ key: string; action: InteractiveAction; label: string }> = [
    { key: 'navLights', action: 'toggle-nav-lights', label: 'Breaker: Navigation Lights' },
    { key: 'cabinLights', action: 'toggle-cabin-lights', label: 'Breaker: Cabin Lights' },
    { key: 'vhfRadio', action: 'toggle-vhf', label: 'Breaker: VHF Radio' },
    { key: 'instruments', action: 'toggle-instruments', label: 'Breaker: Navigation Instruments' },
    { key: 'fridgeOn', action: 'toggle-fridge', label: 'Breaker: Galley Fridge' },
    { key: 'bilgePump', action: 'toggle-bilge', label: 'Breaker: Bilge Pump' },
  ];
  breakerActions.forEach(({ key, action, label }, index) => {
    const swMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.4,
      metalness: 0.25,
    });
    disposables.push(swMat);
    const sw = addPart(
      new THREE.BoxGeometry(0.034, 0.022, 0.022),
      swMat,
      0.20,
      0.10 - index * 0.04,
      0.042,
      navSidePanel,
    );
    breakerMeshes[key] = sw;
    registerInteractive(sw, action, label);
  });

  // Nav Station bench seat (bevelled woven upholstery)
  addPart(new THREE.BoxGeometry(0.48, 0.38, 0.42), mahoganyMat, -0.78, 0.27, -0.02);
  addPart(createBevelledCushionGeo(0.50, 0.095, 0.44, 0.04), cushionMat, -0.78, 0.50, -0.02);

  return {
    cabinRoomGroup,
    cabinEyeLocal,
    cabinLookLocal,
    cabinStations,
    cabinLight,
    cabinLampMat,
    vhfScreenMat,
    windvaneBtnMat,
    breakerMeshes,
  };
}
