import * as THREE from 'three';
import type { WindSeaFieldState } from '../sim/oceanConfig';
import type { SimulationState } from '../types/sailing';
import { pickDefaultBerth } from './berthGeometry';
import { buildPortDockLife, type DockLifeHandle } from './dockLife';
import { buildPortDockProps, type PortDockPropsHandle } from './dockProps';
import { getActiveHarboursForPassage, normalizeDeg360 } from './portCatalog';
import type { ActiveHarbourPort, BerthSlot, LineTensionBand } from './types';

const ROPE_SEGMENTS = 8;
const ROPE_POINT_COUNT = ROPE_SEGMENTS + 1;

function bandToHex(band: LineTensionBand): number {
  if (band === 'red') return 0xef4444;
  if (band === 'amber') return 0xf59e0b;
  if (band === 'working') return 0xe2e8f0;
  return 0x94a3b8;
}

export class HarbourVisualsController {
  private scene: THREE.Scene;
  private worldGroup: THREE.Group;
  private activePortId: string | null = null;
  private activePort: ActiveHarbourPort | null = null;
  private dockProps: PortDockPropsHandle | null = null;
  private dockLife: DockLifeHandle | null = null;

  // 3D Alignment corridor reticle
  private reticleGroup: THREE.Group;
  private reticleMat: THREE.MeshBasicMaterial;
  private reticlePortRail: THREE.Mesh;
  private reticleStbdRail: THREE.Mesh;
  private reticleStopBar: THREE.Mesh;
  private reticleGeos: THREE.BufferGeometry[] = [];

  // 4 pre-allocated mooring rope lines (zero per-frame allocations)
  private ropeLines: Array<{
    line: THREE.Line;
    positions: Float32Array;
    mat: THREE.LineBasicMaterial;
    geo: THREE.BufferGeometry;
  }> = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.worldGroup = new THREE.Group();
    this.worldGroup.visible = false;
    this.scene.add(this.worldGroup);

    this.reticleGroup = new THREE.Group();
    this.reticleMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const railGeo = new THREE.PlaneGeometry(0.18, 16);
    railGeo.rotateX(-Math.PI / 2);
    const stopGeo = new THREE.PlaneGeometry(5.6, 0.28);
    stopGeo.rotateX(-Math.PI / 2);
    this.reticleGeos.push(railGeo, stopGeo);

    this.reticlePortRail = new THREE.Mesh(railGeo, this.reticleMat);
    this.reticlePortRail.position.set(-2.9, 0.14, 0);
    this.reticleStbdRail = new THREE.Mesh(railGeo, this.reticleMat);
    this.reticleStbdRail.position.set(2.9, 0.14, 0);
    this.reticleStopBar = new THREE.Mesh(stopGeo, this.reticleMat);
    this.reticleStopBar.position.set(0, 0.14, 4.8);
    this.reticleGroup.add(this.reticlePortRail, this.reticleStbdRail, this.reticleStopBar);
    this.reticleGroup.visible = false;
    this.worldGroup.add(this.reticleGroup);

    for (let i = 0; i < 4; i += 1) {
      const positions = new Float32Array(ROPE_POINT_COUNT * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.92 });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      this.worldGroup.add(line);
      this.ropeLines.push({ line, positions, mat, geo });
    }
  }

  private clearActivePortMeshes(): void {
    if (this.dockProps) {
      this.worldGroup.remove(this.dockProps.group);
      this.dockProps.dispose();
      this.dockProps = null;
    }
    if (this.dockLife) {
      this.worldGroup.remove(this.dockLife.group);
      this.dockLife.dispose();
      this.dockLife = null;
    }
    this.activePortId = null;
    this.activePort = null;
  }

  private mountPort(port: ActiveHarbourPort): void {
    this.clearActivePortMeshes();
    this.activePortId = port.id;
    this.activePort = port;
    this.dockProps = buildPortDockProps(port);
    this.dockLife = buildPortDockLife(port);
    this.worldGroup.add(this.dockProps.group, this.dockLife.group);
  }

  public update(params: {
    state: SimulationState;
    elapsedSec: number;
    worldOffsetX: number;
    worldOffsetZ: number;
    windSeaState: WindSeaFieldState;
  }): void {
    const { state, elapsedSec, worldOffsetX, worldOffsetZ, windSeaState } = params;
    const harbour = state.harbour;

    if (!harbour?.enabled || !harbour.activePortId) {
      this.worldGroup.visible = false;
      if (this.activePortId !== null) this.clearActivePortMeshes();
      return;
    }

    if (this.activePortId !== harbour.activePortId) {
      const ports = getActiveHarboursForPassage(
        state.passage.fromHubId,
        state.passage.toHubId,
        state.passage.totalDistanceNm,
      );
      const found = ports.find((p) => p.id === harbour.activePortId);
      if (!found) {
        this.worldGroup.visible = false;
        return;
      }
      this.mountPort(found);
    }

    if (!this.activePort) return;

    this.worldGroup.visible = true;
    this.worldGroup.position.set(-worldOffsetX, 0, -worldOffsetZ);

    const berth: BerthSlot =
      (harbour.assignedBerthId &&
        this.activePort.berths.find((b) => b.id === harbour.assignedBerthId)) ||
      pickDefaultBerth(this.activePort);

    this.dockProps?.update(harbour.signalLight, state.weather.timeOfDayHours, elapsedSec);
    this.dockLife?.update(
      harbour.marineroPose,
      berth,
      elapsedSec,
      state.weather.waveHeightM,
      windSeaState,
    );

    // 3D Docking Alignment Corridor
    const showGuide =
      harbour.show3DReticle &&
      harbour.vhfCleared &&
      harbour.phase !== 'moored' &&
      harbour.phase !== 'idle';
    this.reticleGroup.visible = showGuide;
    if (showGuide) {
      this.reticleGroup.position.set(berth.targetCenterX, 0, berth.targetCenterZ);
      this.reticleGroup.rotation.y = -(berth.targetHeadingDeg * Math.PI) / 180;
      const inBox = Boolean(harbour.alignment?.inCaptureBox);
      this.reticleMat.color.setHex(inBox ? 0x10b981 : 0x38bdf8);
      this.reticleMat.opacity = inBox ? 0.84 : 0.56;
    }

    // 4 Catenary Mooring Lines between deck cleats (at worldOffsetX/Z) and quay anchors
    const hRad = (normalizeDeg360(state.headingDeg) * Math.PI) / 180;
    const cosH = Math.cos(hRad);
    const sinH = Math.sin(hRad);

    for (let i = 0; i < this.ropeLines.length; i += 1) {
      const slot = this.ropeLines[i];
      const model = harbour.lines[i];
      if (!model || !model.secured || model.parted) {
        slot.line.visible = false;
        continue;
      }
      slot.line.visible = true;
      slot.mat.color.setHex(bandToHex(model.band));

      const cleatWX = worldOffsetX + (model.cleatLocalX * cosH - model.cleatLocalZ * sinH);
      const cleatWZ = worldOffsetZ + (model.cleatLocalX * sinH + model.cleatLocalZ * cosH);
      const cleatWY = 1.05;
      const anchorWX = model.quayAnchorX;
      const anchorWZ = model.quayAnchorZ;
      const anchorWY = model.id === 'bow-lazy' && berth.kind === 'stern-to' ? 0.05 : 1.15;

      const slackFactor = Math.max(0, 1 - model.tensionRatio * 1.4);
      const sagM = 0.55 * slackFactor + 0.06;

      for (let k = 0; k < ROPE_POINT_COUNT; k += 1) {
        const t = k / ROPE_SEGMENTS;
        const arcSag = 4 * t * (1 - t) * sagM;
        const px = cleatWX + (anchorWX - cleatWX) * t;
        const py = cleatWY + (anchorWY - cleatWY) * t - arcSag;
        const pz = cleatWZ + (anchorWZ - cleatWZ) * t;
        slot.positions[k * 3] = px;
        slot.positions[k * 3 + 1] = Math.max(0.05, py);
        slot.positions[k * 3 + 2] = pz;
      }
      (slot.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public dispose(): void {
    this.clearActivePortMeshes();
    this.reticleGeos.forEach((g) => g.dispose());
    this.reticleMat.dispose();
    this.ropeLines.forEach((r) => {
      r.geo.dispose();
      r.mat.dispose();
    });
    this.scene.remove(this.worldGroup);
  }
}
