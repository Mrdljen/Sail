# Harbour Docking — Seam Discovery Audit (Phase 0)

Every seam below was audited via targeted line-range reads (`< 150` lines per read) so later cards can jump directly to exact lines without scanning full files.

> **Invariant**: Phase 0 modifies **zero** game code. Feature code in Phases 1–7 lives inside `src/harbour/*` and integrates strictly through Seams **S1–S7** behind `?harbour=1` (until default-on in Phase 7).

---

## Seam Summary Table

| Seam | Purpose | Primary File(s) | Exact Line Range | Risk / Constraint |
|---|---|---|---|---|
| **S1** | External harbour load hook (`forceSurgeN`, `forceSwayN`, `yawMomentNm`) | `src/sim/sailingPhysics.ts`<br>`src/sim/enginePhysics.ts` | `sailingPhysics.ts:55–168`<br>`enginePhysics.ts:173–244` | `stepPureSailingDynamics` clamps `nextSurgeVelMs >= 0` (`:164–168`). Bidirectional line/fender forces MUST apply after sail+engine coupling (or in harbour coupling), never inside the `[0, ...]` pure-sail clamp. |
| **S2** | Simulation step harbour hook & anchored branch check | `src/sim/physics.ts` | `:758–938` (anchor)<br>`:976–1055` (sail+engine)<br>`:1317–1355` (`stepSimulation`) | `stepFixedSubstep` short-circuits when `prev.anchor.deployed` (`:868–938`). Harbour mooring solver runs when `harbourEnabled`, and dinghy eligibility reads `anchor.deployed && !anchor.dragging`. |
| **S3** | Berth capture-zone exemption in Croatia shore collision | `src/world/croatiaCoast.js`<br>`src/sim/physics.ts` | `croatiaCoast.js:220–285`<br>`physics.ts:1071–1090` | `resolveCroatiaPassageStep` (`:260–277`) pushes points inside land radially outward by `0.05–0.5 NM`. Must accept optional berth exemption zones (`allowBerthZones`) so stern-to mooring near concrete quays is not ejected. |
| **S4** | Read-only active port quays, anchorages & live dock anchors | `src/world/croatiaTerrain.ts`<br>`src/world/sibenikAnchorages.ts`<br>`src/three/dalmatiaLandmarks.ts`<br>`src/sim/worldHubs.ts` | `croatiaTerrain.ts:40–49, 1435–1455`<br>`sibenikAnchorages.ts:14–115`<br>`dalmatiaLandmarks.ts:111–155, 840–857`<br>`worldHubs.ts:5–80` | **Designated active ports only** (`Zadar`, `Kornati`, `Šibenik`, `Skradin`, `Split`, `Hvar`, `Korčula`, `Dubrovnik`, active `Trade Hub` quays, plus Navily Šibenik buoy fields). Random coastline stays open terrain/anchorage. |
| **S5** | Feature flag (`?harbour=1`), Harbour HUD & Full-Shore Dinghy flow | `src/App.tsx`<br>`src/components/SailingHUD.tsx`<br>`src/components/ChandleryModal.tsx` | `App.tsx:101–150, 491–546, 747`<br>`SailingHUD.tsx:39–65, 1182–1265`<br>`ChandleryModal.tsx:14–55` | `SailingHUD.tsx:1182–1265` (`anchor` tab) already mounts `Weigh Anchor` & `Dockside Chandlery`; add **"Go Ashore (Dinghy)"** when anchored within `dinghyMaxDistM` (`600 m`) of an active port. |
| **S6** | Three.js per-frame harbour renderer, marinero, lights & alignment reticle | `src/three/oceanScene.ts` | `:114–125` (`OceanSceneCallbacks`)<br>`:871` (`SailingSceneController`)<br>`:2516–2588` (frame tick) | Hook updates right after `syncBoatVisuals`, `this.updateEnvironment`, and `this.traffic.update` (`:2563–2587`). Dispose geometries/materials cleanly in controller dispose. |
| **S7** | Procedural WebAudio harbour cues (VHF chime, line creak, harbor bell) | `src/audio/sailingAudio.ts` | `:288–354` | Reuse existing `AudioContext` + `masterGain` (`setCoastalProximity` pattern at `:306–346`); add zero external audio file dependencies. |

---

## Detailed Seam Contracts

### S1 — External Load & Post-Coupling Harbour Dynamics
- **`src/sim/sailingPhysics.ts:55–76, 107–168`**:
  - `stepPureSailingDynamics(input: PureSailingStepInput)` computes pure sailing `PureSailingStepOutput`.
  - Line `164`: `nextSurgeVelMs = clamp(u + (fNetSailSurgeN / effMassKg) * dt * physAccelTimeScale, 0, forces.hullSpeedMs * 1.24)`.
  - **Contract**: Leave `stepPureSailingDynamics` pure sailing untouched (`0..max` forward headway). When `enginePhysics.ts:207` (`applyAuxiliaryEngineToSailingMotion`) runs, lines `236–244` pass `sailStep` straight through whenever engine is idle/neutral with `prevSurgeVelMs >= 0`.
- **Recommendation**: Run the harbour mooring/fender/windage force integrator as a dedicated pure function `stepHarbourDynamics(...)` inside `src/harbour/mooringPhysics.ts` hooked in **S2** right after `coupledMotion` (`src/sim/physics.ts:1025–1033`), optionally consuming `sailStep.effMassKg`, `sailStep.yawInertia`, and windage at bare poles. That preserves 100% bit-identity when `?harbour=1` is off or outside a harbour zone!

### S2 — `stepFixedSubstep` Integration (`src/sim/physics.ts`)
- **`src/sim/physics.ts:868–938`**: `if (prev.anchor.deployed)` calls `updateAnchorAndTide` (`:758`) and zeroes `surgeVelMs`, `swayVelMs`, `yawRateDegS`.
  - **Contract**: Keep anchor swing intact when anchored outside a berth; inside a stern-to berth with lazy-line/stern-lines deployed, harbour mooring lines supersede open-water anchor drift (`prev.harbour?.mooringState === 'moored'`). When anchored freely within `dinghyMaxDistM` of an active port (`anchor.deployed && !anchor.dragging`), expose `harbour.dinghyAvailable = true` for S5.
- **`src/sim/physics.ts:976–1033`**: Pure sailing (`sailStep`), engine state (`engineStep`), coupled motion (`coupledMotion`).
  - **Contract**: Insert single-line optional call `applyHarbourStepIfActive(...)` right after `coupledMotion` (`~line 1033`) and update weather/fuel/passage distance cleanly.

### S3 — Croatia Collision Berth Exemption (`src/world/croatiaCoast.js` + `src/sim/physics.ts`)
- **`src/world/croatiaCoast.js:220–285`**:
  ```js
  export function resolveCroatiaPassageStep(frame, previous, candidate, options)
  ```
- **`src/sim/physics.ts:1071–1075`**: Calls `resolveCroatiaPassageStep(routeFrame, { xNm, zNm }, { xNm: candX, zNm: candZ })`.
- **Contract**: Add optional 4th parameter `options?: { berthExemptZones?: Array<{ xNm: number; zNm: number; radiusNm: number }> }`. When `candidate` lies inside an active port's stamped berth water basin (`radiusNm`), skip `croatiaPassageIsOnLand` seaward ejection (`:260–277`), returning `{ xNm: candidate.xNm, zNm: candidate.zNm, depthM: Math.max(3.5, rawDepthM), hitLand: false }`. Quayside physical collision comes from exact dock wall geometry in `src/harbour/quayCollision.ts` instead of coarse coastline raster cells.

### S4 — Active Port Registry & Berth Extraction
- **`src/world/croatiaTerrain.ts:40–49, 1435–1455`**: `CroatiaPortAnchor` gives `{ hubId, name, shoreX, shoreZ, waterDirX, waterDirZ, yawRad, coastClearanceM }` for all `CROATIA_HARBOR_SPECS` (8 Croatian ports).
- **`src/world/sibenikAnchorages.ts:14–115`**: `SibenikMooringBuoy`, `SibenikAnchoredYacht`, `SibenikHarborFurniture`, `NavilyHarborZone` define concession/restaurant buoy fields and anchored bays around Jadrija, Zlarin, Prvić, Obonjan, etc.
- **`src/sim/worldHubs.ts:5–80`**: `HANDCRAFTED_HUBS` (28 ocean/Adriatic hubs) supplies world destinations and `chandleryTier`.
- **Contract**: `src/harbour/portCatalog.ts` builds deterministic harbour berths, buoy fields, and dinghy landing points **only** for designated active ports/zones—never for generic coastline.

### S5 — Feature Flag, Harbour Approach Bar & Full-Shore Dinghy UI
- **`src/App.tsx:101–150`**: Parse `?harbour=1` / `?harbour=0` alongside `?boat=`, `?route=`, `?model=`, `?tod=`. Wire `onTickSimulation` (`:491–546`) to keep harbour runtime state synced at `100ms` HUD throttle (`:542–545`).
- **`src/components/SailingHUD.tsx:1182–1265`**: Inside `activeTab === 'anchor'`, mount **"Go Ashore (Dinghy)"** whenever `sim.anchor.deployed && !sim.anchor.dragging && harbour?.dinghyEligible`. Also render a compact minimizable **Harbour Approach** VHF/alignment/line-tension strip in `SailingHUD` (`< 25 lines` JSX bridge calling `src/harbour/HarbourPanel.tsx`).
- **`src/components/ChandleryModal.tsx:14–55`**: Harbour Office opens full shore tabs (**Supplies / Chandlery**, **Passengers**, **Weather & Rest Ashore**, **Logbook**); apply optional small **dinghy tender fee** on fuel/heavy items when arriving by tender vs free alongside fuel quay.

### S6 — Three.js Scene Integration (`src/three/oceanScene.ts`)
- **`src/three/oceanScene.ts:2516–2588`**: In animation loop right after `this.traffic.update(...)` (`:2576–2585`), call `this.harbourVisuals?.update({ elapsedSec, dt, state, worldOffsetX, worldOffsetZ, windSeaState, croatiaRouteFrame })`.
- Expose `showHarbourReticle` toggle (Full Sim vs Arcade) and wave-sync neighbour yachts + blinking pier-head signal lights + animated marinero + glowing shore-power pedestals/lamps.

### S7 — Procedural Audio Integration (`src/audio/sailingAudio.ts`)
- **`src/audio/sailingAudio.ts:288–354`**: Add clean, tiny methods (`playVhfChime()`, `playLineStrain(tension01)`, `playFenderThump(impactMs)`) using `this.ctx` and `this.masterGain`, guarding `if (!this.ctx || !this.masterGain || this.muted) return`.
