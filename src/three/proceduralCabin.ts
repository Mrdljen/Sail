import * as THREE from 'three';
import type { InteractiveAction } from './boatBuilder';
import type { ProceduralTextureSet } from './proceduralTextures';

export interface ProceduralCabinBuild {
  cabinRoomGroup: THREE.Group;
  cabinEyeLocal: THREE.Vector3;
  cabinLookLocal: THREE.Vector3;
  cabinLight: THREE.PointLight;
  cabinLampMat: THREE.MeshStandardMaterial;
  vhfScreenMat: THREE.MeshStandardMaterial;
  windvaneBtnMat: THREE.MeshStandardMaterial;
  breakerMeshes: Record<string, THREE.Mesh>;
}

/**
 * Builds an enclosed, human-scale, procedurally generated sailboat interior cabin
 * completely decoupled from external GLB hulls and cockpit rigging.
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

  // Interior coordinate bounds: X in [-1.34, +1.34], Z in [-2.36, +1.78], sole Y = 0.08, deckhead Y = 1.90
  const cabinEyeLocal = new THREE.Vector3(0, 1.46, 1.42);
  const cabinLookLocal = new THREE.Vector3(0, 1.12, -1.75);

  const soleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.teakHollyTex,
    roughness: 0.42,
    metalness: 0.04,
  });
  const mahoganyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.mahoganyColor,
    roughness: 0.48,
    metalness: 0.04,
  });
  const teakTrimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.teakColor,
    bumpMap: textures.teakBump,
    bumpScale: 0.015,
    roughness: 0.56,
    metalness: 0.03,
  });
  const linerMat = new THREE.MeshStandardMaterial({
    color: 0xeee8db,
    roughness: 0.86,
    metalness: 0.02,
  });
  const cushionMat = new THREE.MeshStandardMaterial({
    color: 0x243b55,
    roughness: 0.9,
    metalness: 0.0,
  });
  const slateMat = new THREE.MeshStandardMaterial({
    color: 0x111a22,
    roughness: 0.34,
    metalness: 0.45,
  });
  const stainlessMat = new THREE.MeshStandardMaterial({
    color: 0xd8dee6,
    roughness: 0.18,
    metalness: 0.9,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4a438,
    roughness: 0.22,
    metalness: 0.88,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdcf4ff,
    roughness: 0.08,
    metalness: 0.08,
    transparent: true,
    opacity: 0.13,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mfdScreenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.helmInstrumentTex,
    emissive: 0xffffff,
    emissiveMap: textures.helmInstrumentTex,
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });
  const plotterScreenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.chartPlotterTex,
    emissive: 0xffffff,
    emissiveMap: textures.chartPlotterTex,
    emissiveIntensity: 0.82,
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
    emissiveIntensity: 0.55,
    roughness: 0.24,
  });
  const switchPanelMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.switchPanel,
    roughness: 0.45,
    metalness: 0.2,
  });
  const paperChartMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.nauticalChartTex,
    roughness: 0.85,
  });
  const vhfScreenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.vhfLiveTex,
    emissive: 0xffffff,
    emissiveMap: textures.vhfLiveTex,
    emissiveIntensity: 0.92,
    roughness: 0.24,
  });
  const cabinLampMat = new THREE.MeshStandardMaterial({
    color: 0xffd28a,
    emissive: 0xffb347,
    emissiveIntensity: 1.15,
    roughness: 0.35,
  });
  const windvaneBtnMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 0.35,
    roughness: 0.35,
  });

  disposables.push(
    soleMat,
    mahoganyMat,
    teakTrimMat,
    linerMat,
    cushionMat,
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

  // 1. Teak & Holly Cabin Sole + Bilge Access Hatch
  addPart(new THREE.BoxGeometry(2.74, 0.06, 4.24), soleMat, 0, 0.05, -0.28);
  const bilgeLid = addPart(new THREE.BoxGeometry(0.46, 0.02, 0.56), teakTrimMat, 0, 0.09, -0.15);
  addPart(new THREE.RingGeometry(0.025, 0.04, 14), brassMat, 0, 0.105, -0.32).rotation.x = -Math.PI / 2;
  registerInteractive(bilgeLid, 'toggle-bilge', 'Bilge Sump Inspection & Pump');

  // 2. Hull Wainscoting, Curved Structural Ribs & Portlight Coamings (Port & Starboard)
  for (const side of [-1, 1]) {
    // Lower hull liner wall (watertight barrier below portlights)
    addPart(new THREE.BoxGeometry(0.08, 0.92, 4.22), mahoganyMat, side * 1.33, 0.52, -0.28);
    // Upper liner header band above portlights
    addPart(new THREE.BoxGeometry(0.08, 0.28, 4.22), linerMat, side * 1.32, 1.78, -0.28);

    // 4 vertical mullions creating 3 wide side portlights per side
    for (const mz of [-2.22, -0.82, 0.38, 1.62]) {
      addPart(new THREE.BoxGeometry(0.10, 0.72, 0.24), linerMat, side * 1.32, 1.31, mz);
    }

    // 3 panoramic side portlights with mahogany frames & crystal-clear glass
    const windowSpans: Array<[number, number]> = [
      [-1.52, 1.16],
      [-0.22, 0.96],
      [1.0, 1.0],
    ];
    for (const [wz, wLen] of windowSpans) {
      addPart(new THREE.BoxGeometry(0.05, 0.045, wLen + 0.06), teakTrimMat, side * 1.29, 0.98, wz);
      addPart(new THREE.BoxGeometry(0.05, 0.045, wLen + 0.06), teakTrimMat, side * 1.29, 1.63, wz);
      const pane = addPart(new THREE.PlaneGeometry(wLen, 0.62), glassMat, side * 1.29, 1.305, wz);
      pane.rotation.y = (side * Math.PI) / 2;
      pane.renderOrder = 4;
    }

    // Curved structural frame ribs
    for (const rz of [-1.9, -1.05, -0.15, 0.75, 1.45]) {
      addPart(new THREE.BoxGeometry(0.06, 0.88, 0.07), teakTrimMat, side * 1.27, 0.52, rz);
    }
  }

  // 3. Forward Bulkhead, Panoramic Windscreen & Foredeck Lip
  addPart(new THREE.BoxGeometry(2.74, 0.94, 0.08), mahoganyMat, 0, 0.52, -2.35);
  // Exterior foredeck overhang just outside windscreen so the bow perspective grounds the horizon
  addPart(new THREE.BoxGeometry(2.54, 0.05, 0.55), teakTrimMat, 0, 0.95, -2.66);

  // Forward windscreen mullions & 3 panoramic forward panes
  for (const mx of [-1.29, -0.45, 0.45, 1.29]) {
    const mullion = addPart(new THREE.BoxGeometry(0.07, 0.74, 0.08), mahoganyMat, mx, 1.31, -2.32);
    mullion.rotation.x = 0.16;
  }
  addPart(new THREE.BoxGeometry(2.74, 0.24, 0.10), linerMat, 0, 1.79, -2.26);
  addPart(new THREE.BoxGeometry(2.68, 0.05, 0.10), teakTrimMat, 0, 0.98, -2.36);

  const forwardPane = addPart(new THREE.PlaneGeometry(2.56, 0.68), glassMat, 0, 1.32, -2.31);
  forwardPane.rotation.x = 0.16;
  forwardPane.renderOrder = 4;

  // Centerline keel-stepped mast compression post framed cleanly between MFD and Plotter
  addPart(new THREE.CylinderGeometry(0.044, 0.048, 1.84, 14), teakTrimMat, 0, 0.99, -1.86);

  // 4. Overhead Coachroof Deckhead (split around translucent deck hatch), Beams & Handrails
  addPart(new THREE.BoxGeometry(2.74, 0.06, 1.05), linerMat, 0, 1.90, -1.85);
  addPart(new THREE.BoxGeometry(2.74, 0.06, 2.58), linerMat, 0, 1.90, 0.55);
  addPart(new THREE.BoxGeometry(0.95, 0.06, 0.62), linerMat, -0.89, 1.90, -1.03);
  addPart(new THREE.BoxGeometry(0.95, 0.06, 0.62), linerMat, 0.89, 1.90, -1.03);

  // Overhead skylight hatch coaming & clear acrylic lid
  addPart(new THREE.BoxGeometry(0.84, 0.07, 0.05), teakTrimMat, 0, 1.89, -1.34);
  addPart(new THREE.BoxGeometry(0.84, 0.07, 0.05), teakTrimMat, 0, 1.89, -0.72);
  addPart(new THREE.BoxGeometry(0.05, 0.07, 0.62), teakTrimMat, -0.41, 1.89, -1.03);
  addPart(new THREE.BoxGeometry(0.05, 0.07, 0.62), teakTrimMat, 0.41, 1.89, -1.03);
  const hatchPane = addPart(new THREE.PlaneGeometry(0.76, 0.56), glassMat, 0, 1.91, -1.03);
  hatchPane.rotation.x = Math.PI / 2;
  hatchPane.renderOrder = 4;

  // Transverse deck beams & grab handrails
  for (const bz of [-1.52, -0.64, 0.24, 1.12]) {
    addPart(new THREE.BoxGeometry(2.60, 0.07, 0.08), teakTrimMat, 0, 1.85, bz);
  }
  for (const side of [-1, 1]) {
    const rail = addPart(new THREE.CylinderGeometry(0.018, 0.018, 2.65, 8), teakTrimMat, side * 0.54, 1.77, -0.18);
    rail.rotation.x = Math.PI / 2;
  }

  // Brass overhead dome lamp & warm interior PointLight
  const lampRing = addPart(new THREE.CylinderGeometry(0.11, 0.125, 0.045, 18), brassMat, 0, 1.86, -0.25);
  const lampLens = addPart(new THREE.CylinderGeometry(0.085, 0.085, 0.025, 18), cabinLampMat, 0, 1.84, -0.25);
  registerInteractive(lampRing, 'toggle-cabin-lights', 'Salon Brass Dome Lamp');
  registerInteractive(lampLens, 'toggle-cabin-lights', 'Salon Brass Dome Lamp');

  const cabinLight = new THREE.PointLight(0xffcb7d, 1.35, 7.0, 1.2);
  cabinLight.position.set(0, 1.74, -0.25);
  cabinRoomGroup.add(cabinLight);

  // 5. Aft Companionway Bulkhead & Teak Ladder (behind camera for full 360° interior look)
  for (const side of [-1, 1]) {
    addPart(new THREE.BoxGeometry(0.84, 1.84, 0.08), mahoganyMat, side * 0.92, 0.98, 1.77);
  }
  addPart(new THREE.BoxGeometry(1.04, 0.56, 0.08), mahoganyMat, 0, 0.34, 1.77);
  for (let step = 0; step < 3; step += 1) {
    addPart(new THREE.BoxGeometry(0.68, 0.04, 0.22), teakTrimMat, 0, 0.34 + step * 0.28, 1.62 + step * 0.05);
  }

  // 6. Forward Marine Instrument Bridge (Primary MFD + Chart Plotter + Autopilot Head)
  const helmConsole = new THREE.Group();
  helmConsole.position.set(0, 0, -1.56);
  cabinRoomGroup.add(helmConsole);

  // Console base cabinet & support knees
  addPart(new THREE.BoxGeometry(1.56, 0.64, 0.44), mahoganyMat, 0, 0.39, -0.06, helmConsole);
  addPart(new THREE.BoxGeometry(1.62, 0.05, 0.50), teakTrimMat, 0, 0.72, -0.04, helmConsole);

  // Tilted slate instrument pod facing camera
  const podPivot = new THREE.Group();
  podPivot.position.set(0, 0.89, -0.02);
  podPivot.rotation.x = -0.32;
  helmConsole.add(podPivot);

  addPart(new THREE.BoxGeometry(1.24, 0.36, 0.09), slateMat, 0, 0, 0, podPivot);

  // Port-Center MFD (Apparent/True Wind, Heading, CTS, STW, SOG, Depth)
  const mfdBezel = addPart(new THREE.BoxGeometry(0.54, 0.31, 0.025), slateMat, -0.28, 0.01, 0.045, podPivot);
  const mfdFace = addPart(new THREE.PlaneGeometry(0.50, 0.27), mfdScreenMat, -0.28, 0.01, 0.06, podPivot);
  registerInteractive(mfdBezel, 'toggle-instruments', 'Marine Sailing MFD Display');
  registerInteractive(mfdFace, 'toggle-instruments', 'Marine Sailing MFD Display');

  // Starboard-Center Chart Plotter
  const plotterBezel = addPart(new THREE.BoxGeometry(0.54, 0.31, 0.025), slateMat, 0.28, 0.01, 0.045, podPivot);
  const plotterFace = addPart(new THREE.PlaneGeometry(0.50, 0.27), plotterScreenMat, 0.28, 0.01, 0.06, podPivot);
  registerInteractive(plotterBezel, 'toggle-instruments', 'Nav Station Chart Plotter');
  registerInteractive(plotterFace, 'toggle-instruments', 'Nav Station Chart Plotter');

  // Autopilot Head directly below MFD on slanted console lip
  const apGroup = new THREE.Group();
  apGroup.position.set(-0.28, 0.72, 0.14);
  apGroup.rotation.x = -0.58;
  helmConsole.add(apGroup);
  addPart(new THREE.BoxGeometry(0.38, 0.09, 0.05), slateMat, 0, 0, 0, apGroup);
  const apSpecs: Array<{ x: number; action: InteractiveAction; label: string; color: number }> = [
    { x: -0.11, action: 'steer-port-5', label: 'Autopilot: Steer Port -5°', color: 0x38bdf8 },
    { x: 0, action: 'toggle-windvane', label: 'Autopilot: Windvane Clutch', color: 0x10b981 },
    { x: 0.11, action: 'steer-stbd-5', label: 'Autopilot: Steer Starboard +5°', color: 0xf59e0b },
  ];
  apSpecs.forEach(({ x, action, label, color }) => {
    const btnGeo = new THREE.CylinderGeometry(0.026, 0.028, 0.02, 12);
    btnGeo.rotateX(Math.PI / 2);
    const mat =
      action === 'toggle-windvane'
        ? windvaneBtnMat
        : (() => {
            const m = new THREE.MeshStandardMaterial({
              color,
              emissive: color,
              emissiveIntensity: 0.38,
              roughness: 0.32,
            });
            disposables.push(m);
            return m;
          })();
    const btn = addPart(btnGeo, mat, x, 0, 0.028, apGroup);
    registerInteractive(btn, action, label);
  });

  // 7. Port Wing Instrument Panel (Brass Aneroid Barometer + 12V House Bank Ammeter)
  const portWing = new THREE.Group();
  portWing.position.set(-0.98, 0.96, -1.36);
  portWing.rotation.y = 0.56;
  portWing.rotation.x = -0.16;
  cabinRoomGroup.add(portWing);

  addPart(new THREE.BoxGeometry(0.46, 0.54, 0.06), mahoganyMat, 0, 0, 0, portWing);
  const baroCase = addPart(new THREE.CylinderGeometry(0.11, 0.115, 0.04, 20), brassMat, 0, 0.13, 0.04, portWing);
  baroCase.rotation.x = Math.PI / 2;
  addPart(new THREE.CircleGeometry(0.092, 20), barometerMat, 0, 0.13, 0.062, portWing);
  addPart(new THREE.BoxGeometry(0.38, 0.22, 0.025), slateMat, 0, -0.13, 0.035, portWing);
  addPart(new THREE.PlaneGeometry(0.35, 0.19), ammeterMat, 0, -0.13, 0.05, portWing);

  // 8. Starboard Wing Console (VHF Radio + Handset)
  const stbdWing = new THREE.Group();
  stbdWing.position.set(0.98, 0.96, -1.36);
  stbdWing.rotation.y = -0.56;
  stbdWing.rotation.x = -0.16;
  cabinRoomGroup.add(stbdWing);

  addPart(new THREE.BoxGeometry(0.44, 0.44, 0.06), mahoganyMat, 0, 0, 0, stbdWing);
  const vhfBody = addPart(new THREE.BoxGeometry(0.34, 0.19, 0.05), slateMat, 0, 0.06, 0.04, stbdWing);
  const vhfScreen = addPart(new THREE.PlaneGeometry(0.30, 0.15), vhfScreenMat, 0, 0.06, 0.067, stbdWing);
  registerInteractive(vhfBody, 'toggle-vhf', 'VHF Channel 16 Radio');
  registerInteractive(vhfScreen, 'toggle-vhf', 'VHF Channel 16 Radio');
  addPart(new THREE.BoxGeometry(0.07, 0.13, 0.04), slateMat, -0.11, -0.12, 0.045, stbdWing);

  // 9. Port Nav Station Desk, Paper Chart & 12V Breaker Switchboard
  addPart(new THREE.BoxGeometry(0.62, 0.62, 0.92), mahoganyMat, -0.99, 0.39, -0.78);
  addPart(new THREE.BoxGeometry(0.66, 0.045, 0.96), teakTrimMat, -0.97, 0.72, -0.78);
  const paperChart = addPart(new THREE.PlaneGeometry(0.52, 0.72), paperChartMat, -0.97, 0.748, -0.78);
  paperChart.rotation.x = -Math.PI / 2;

  // 12V Breaker Panel mounted on port bulkhead right above nav desk (offset proud of window mullion)
  const breakerPanel = addPart(new THREE.PlaneGeometry(0.38, 0.44), switchPanelMat, -1.258, 1.04, -0.78);
  breakerPanel.rotation.y = Math.PI / 2;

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
      new THREE.BoxGeometry(0.024, 0.028, 0.044),
      swMat,
      -1.242,
      1.15 - index * 0.0516,
      -0.89,
    );
    sw.rotation.y = Math.PI / 2;
    breakerMeshes[key] = sw;
    registerInteractive(sw, action, label);
  });

  // 10. Starboard Galley (Counter, Stainless Sink + Faucet, Gimballed 2-Burner Stove, 12V Fridge)
  addPart(new THREE.BoxGeometry(0.62, 0.62, 0.98), mahoganyMat, 0.99, 0.39, -0.76);
  addPart(new THREE.BoxGeometry(0.66, 0.045, 1.02), teakTrimMat, 0.97, 0.72, -0.76);
  // Recessed sink & gooseneck faucet
  addPart(new THREE.BoxGeometry(0.26, 0.03, 0.30), stainlessMat, 0.98, 0.75, -0.96);
  addPart(new THREE.CylinderGeometry(0.012, 0.015, 0.16, 10), stainlessMat, 1.08, 0.83, -0.96);
  // Gimballed 2-burner stove
  addPart(new THREE.BoxGeometry(0.32, 0.035, 0.38), stainlessMat, 0.96, 0.75, -0.52);
  addPart(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 14), slateMat, 0.95, 0.78, -0.60);
  addPart(new THREE.CylinderGeometry(0.055, 0.055, 0.02, 14), slateMat, 0.95, 0.78, -0.43);
  // Under-counter 12V Fridge door
  const fridgeDoor = addPart(new THREE.BoxGeometry(0.04, 0.46, 0.38), slateMat, 0.67, 0.42, -0.95);
  addPart(new THREE.BoxGeometry(0.025, 0.14, 0.025), stainlessMat, 0.645, 0.50, -0.82);
  registerInteractive(fridgeDoor, 'toggle-fridge', '12V Galley Fridge & Chilled Stores');

  // 11. Port & Starboard Salon Settees + Center Drop-Leaf Teak Table
  for (const side of [-1, 1]) {
    addPart(new THREE.BoxGeometry(0.58, 0.30, 1.48), mahoganyMat, side * 1.01, 0.23, 0.54);
    addPart(new THREE.BoxGeometry(0.60, 0.13, 1.46), cushionMat, side * 1.0, 0.44, 0.54);
    addPart(new THREE.BoxGeometry(0.14, 0.34, 1.44), cushionMat, side * 1.22, 0.66, 0.54);
  }

  // Centerline salon table (kept compact at y=0.58 so sightline to forward instruments & windscreen stays unobstructed)
  addPart(new THREE.BoxGeometry(0.14, 0.48, 0.86), mahoganyMat, 0, 0.32, 0.42);
  addPart(new THREE.BoxGeometry(0.62, 0.04, 1.08), teakTrimMat, 0, 0.58, 0.42);

  return {
    cabinRoomGroup,
    cabinEyeLocal,
    cabinLookLocal,
    cabinLight,
    cabinLampMat,
    vhfScreenMat,
    windvaneBtnMat,
    breakerMeshes,
  };
}
