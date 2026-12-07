# Docking to Harbour — Refined Build Plan (v1.1)

> Grounded in `c:\Projects\Sail` (`package.json`, `DESIGN.md`, `TUNING_GUESSES.md`, `src/sim/physics.ts`, `src/sim/sailingPhysics.ts`, `src/sim/enginePhysics.ts`, `src/world/croatiaCoast.js`, `src/world/croatiaTerrain.ts`, `src/world/sibenikAnchorages.ts`, `src/three/dalmatiaLandmarks.ts`, `src/three/oceanScene.ts`, `src/components/SailingHUD.tsx`, `src/components/ChandleryModal.tsx`, `src/audio/sailingAudio.ts`).
> Tailored for unattended local LLM execution (`Qwen3.6-35B-A3B`) using small, single-concern cards and `.clinerules` guardrails.

---

## 1. Codebase Reality Check

Verified directly against repo files (see `docs/harbour/DISCOVERY.md` for exact line numbers across Seams **S1–S7**):
- **Physics (`src/sim/physics.ts`, `src/sim/sailingPhysics.ts`, `src/sim/enginePhysics.ts`)**:
  - `stepFixedSubstep` (`src/sim/physics.ts:868–938`) has an `if (prev.anchor.deployed)` branch calling `updateAnchorAndTide`, zeroing boat velocities and swinging on the tide.
  - `stepPureSailingDynamics` (`src/sim/sailingPhysics.ts:107–168`) **clamps pure-sail `nextSurgeVelMs >= 0`** (`:164`), and `applyAuxiliaryEngineToSailingMotion` (`src/sim/enginePhysics.ts:207`) passes pure sailing through untouched when neutral/stopped (`:236–244`).
  - **Architectural consequence**: Bidirectional mooring-line tension, quay fender contact, and bare-pole windage MUST apply in a post-coupling harbour step (`stepHarbourDynamics`) hooked at Seam **S2** (`src/sim/physics.ts:~1033`), keeping `stepPureSailingDynamics` and `enginePhysics` 100% untouched when outside a harbour zone.
- **Active Ports & Anchorages (`src/sim/worldHubs.ts`, `src/world/croatiaTerrain.ts`, `src/world/sibenikAnchorages.ts`)**:
  - **8 designated Croatian ports**: Zadar, Kornati, Šibenik, Skradin, Split, Hvar, Korčula, Dubrovnik — plus **13 curated Šibenik/Navily anchorages & buoy zones** (`sibenikAnchorages.ts`) and **28 Trade-Wind hubs** (`worldHubs.ts`).
  - `resolveCroatiaPassageStep` (`src/world/croatiaCoast.js:220–285`) pushes points inside land radially seaward (`0.05–0.5 NM`); Seam **S3** exempts active berth water basins so stern-to mooring against stone quays isn't pushed offshore.
- **UI & Economy (`src/App.tsx`, `src/components/SailingHUD.tsx`, `src/components/ChandleryModal.tsx`)**:
  - `SailingHUD.tsx` uses a 4-tab bottom dock (`helm`, `weather`, `cabin`, `anchor`).
  - `ChandleryModal.tsx` already manages `coins`, `activeContract`, Guided Voyage Locker (`Water`, `Dry/Cold Food`, `Fuel & LPG`, `Spares`), repairs, and boat refits.

---

## 2. Design Specifications (v1.1)

### A. Spaceship-Game Docking Clarity (Applied to Cruising Yachts)
Borrowing the tactile docking readability of *Elite Dangerous*, *Star Citizen*, *Hardspace: Shipbreaker*, and *eSail*:
1. **Hail -> Transponder Slot -> Alignment Reticle**:
   - Entering an active port's **Harbour Zone** triggers a VHF chime and a compact, minimizable **Harbour Approach** strip.
   - Requesting clearance assigns an exact berth (`Berth B-04 · Stern-to · Port-side crosswind 8 kt` or `Buoy Field · Mooring #3`).
   - **Diegetic 3D + HUD Reticle**: Subtle floating 3D berth corridor guides + bow-up/stern-up **Alignment & Closing Rate** indicator (lateral offset `m`, stern-to-quay gap `m`, yaw error `°`, closing speed `kt`).
   - **Realism tiers**: Full Sim lets you toggle off the 3D reticle to dock purely by eye & marinero hand signals; Arcade gently engages stern-to auto-capture once inside the alignment box below `0.6 kt`.
2. **Pre-Rigged Mooring Lines & Live Tension Telemetry**:
   - Four pre-rigged lines (`Port Stern`, `Stbd Stern`, `Bow Lazy Line / Anchor`, `Spring`) with color-coded live tension bars (`Slack` → `Working` → `Amber` → `Red / Parting`).

### B. Designated Active Ports Only + Live & Polished Docks
- **Strict Gating**: Docking berths, VHF hailing, and live quay fixtures activate **only** at designated active ports and Navily buoy zones (`portCatalog.ts`). Random islands/coastline remain standard terrain/open anchorages.
- **Alive Quayside Details**:
  - **Harbourmaster Signal Lights** on pier heads (`green` = assigned/clear, `amber` = caution/crosswind, `red` = foul/occupied).
  - **Animated Marinero (Dockhand)** on the assigned quay waving you in, stepping to the windward bollard, and catching your stern line.
  - **Wave-Synced Moored Neighbours** gently pitching/heaving/rolling on `sampleGerstnerMotion` with hung side fenders.
  - **Quayside Polish**: Glowing blue-capped shore-power pedestals, warm dusk/night harbor lamps, bobbing lazy-line pickup buoys, and subtle gulls/harbor bell audio (`sailingAudio.ts`).

### C. "Drop Anchor Near Harbour" = Full Shore Access via Dinghy
- **Trigger**: Dropping anchor (`anchor.deployed && !anchor.dragging`) within `dinghyMaxDistM` (`600 m` / `~0.32 NM`) of an active port's dinghy quay unlocks **"Go Ashore (Dinghy)"** in both the **Anchor & Tide** tab and the **Harbour** bar.
- **Behavior**: Quick fade + sim-time tender skip opens the **exact same Harbour Office** with **full shore access** (Chandlery supplies, Fuel & LPG, Spares, Passenger Board, Weather bulletin, Rest Ashore, Logbook).
- **Small Immersion Perk**: Fuel/heavy items delivered via dinghy carry a small tender/jerrycan fee (`+12%` or `+8 coins`) compared to `0` surcharge alongside the fuel quay, rewarding quay docking without locking anchored players out of any interaction.

---

## 3. Unattended Auto-Approve Setup (Cline + `Qwen3.6-35B-A3B`)

Run on `c:\Projects\Sail-agent` (`ai-agent` branch):
- **Do NOT enable full YOLO**. Use **Scoped Auto-Approve**:
  - **Read project files**: `ON` (Rule 1 limits reads to targeted line ranges; never read full files `> 300` lines)
  - **Edit project files**: `ON`
  - **Execute safe commands**: `ON` (`.clinerules` limits shell calls to single-file tests + `npm run lint` using `;` in PowerShell)
  - **Execute all commands / Browser / MCP / Outside project**: `OFF`
  - **Max Requests**: `40–60` per unattended batch
  - **Checkpoints**: `ON`
  - **Compact Prompt**: `ON`
  - **MCP Servers**: `OFF`
- **Batch prompt template**:
  > *"Execute Cards 1.1, 1.2, and 1.3 in order following `.clinerules`. Run each card's verification command before proceeding. Stop immediately and output `BLOCKED: <reason>` if any command or tool fails twice."*
- **Post-run audit (PowerShell)**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/guard-harbour.ps1 -AllowSeams
  ```

---

## 4. Bite-Sized Build Cards (Phases 0–7)

> **Rule for every card**: Touch ONLY listed files, keep new/edited code under ~200 LOC per card, keep functions pure and testable in Node (`npx tsx --test`), verify `npx tsx --test <card_test>; npm run lint`, and record new physics/docking constants in `TUNING_GUESSES.md`.

### Phase 0 — Discovery & Guardrails *(Zero game code changes)*
- **Card 0.1 — Rules, Seam Audit & PowerShell Guard**
  - **Goal**: Establish `.clinerules`, `plan.md`, `docs/harbour/DISCOVERY.md` (exact S1–S7 lines), and `scripts/guard-harbour.ps1`.
  - **Verify**: `npm run lint; npm run test:fast` (Windows) & `git status`.

---

### Phase 1 — Harbour Skeleton, Feature Flag, Tuning & Active Port Catalog
- **Card 1.1 — Harbour Types, Tuning & Feature Flag**
  - **Create**: `src/harbour/types.ts`, `src/harbour/tuning.ts`, `src/harbour/flag.ts`
  - **Modify**: `TUNING_GUESSES.md` (add `HARBOUR_TUNING` guess table)
  - **Goal**: Define `HarbourState`, `BerthSlot`, `MooringLineState`, `HarbourApproachTelemetry`, `DinghyState`, `HARBOUR_TUNING` constants (`dinghyMaxDistM = 600`, `captureBoxWidthM`, `maxDockingSpeedKts`, `lineStiffnessN`, `lineBreakLoadN`), and `isHarbourEnabled()` (`?harbour=1` default `false` until Phase 7).
  - **Verify**: `npx tsx --test src/harbour/flag.test.ts; npm run lint` (write tiny `src/harbour/flag.test.ts`).

- **Card 1.2 — Active Port & Berth Catalog (`portCatalog.ts`)**
  - **Seams**: Read `S4` (`croatiaTerrain.ts:1435–1455`, `sibenikAnchorages.ts:14–115`, `worldHubs.ts:5–80`).
  - **Create**: `src/harbour/portCatalog.ts`, `src/harbour/portCatalog.test.ts`
  - **Goal**: Deterministically generate berths (stern-to slots, alongside fuel quay, Navily buoy slots, and dinghy landing point) **only** for designated active ports/zones (`Zadar`, `Kornati`, `Šibenik`, `Skradin`, `Split`, `Hvar`, `Korčula`, `Dubrovnik`, Šibenik Navily anchorages, and Trade Hubs).
  - **Verify**: `npx tsx --test src/harbour/portCatalog.test.ts; npm run lint` (assert designated ports return berths and arbitrary open-water/coast coordinates return `null`).

- **Card 1.3 — Berth Geometry, Zone Queries & Alignment Telemetry (`berthGeometry.ts`)**
  - **Create**: `src/harbour/berthGeometry.ts`, `src/harbour/berthGeometry.test.ts`
  - **Goal**: Pure spatial helpers: `findNearestActiveHarbour(pos)`, `computeBerthAlignment(boatPose, berth)` returning `{ lateralOffsetM, sternGapM, yawErrorDeg, closingSpeedKts, inCaptureBox, withinDinghyRadius }`, and `getActiveBerthExemptZones(...)` for S3.
  - **Verify**: `npx tsx --test src/harbour/berthGeometry.test.ts; npm run lint`.

---

### Phase 2 — Physics, Line Tension, Quay Fenders & Croatia Collision Seam
- **Card 2.1 — Catenary Mooring Lines & Bare-Pole Windage (`mooringPhysics.ts`)**
  - **Create**: `src/harbour/mooringPhysics.ts`, `src/harbour/mooringPhysics.test.ts`
  - **Goal**: Pure 2D rigid-body force/torque solver for `Port Stern`, `Stbd Stern`, `Bow Lazy Line / Anchor`, and `Spring` lines (stretch threshold, Hooke tension clamped to breaking load, line parting event), hull windage at low speed (`prop/hull crosswind drift`), and fender rebound impulse against quay wall plane.
  - **Verify**: `npx tsx --test src/harbour/mooringPhysics.test.ts; npm run lint` (unit-test stern-to equilibrium under 12 kt crosswind, overload line parting, and zero-force pass-through when lines are cast off).

- **Card 2.2 — VHF Clearance State Machine (`harbourStateMachine.ts`)**
  - **Create**: `src/harbour/harbourStateMachine.ts`, `src/harbour/harbourStateMachine.test.ts`
  - **Goal**: Manage `idle -> approach -> cleared -> aligning -> moored | anchored_near_port` transitions, berth assignment (`assignBerth`), Arcade gentle auto-capture inside box below `0.6 kt`, cast-off clearance, and `dinghyEligible` calculation (`anchor.deployed && !anchor.dragging && distToQuay <= 600`).
  - **Verify**: `npx tsx --test src/harbour/harbourStateMachine.test.ts; npm run lint`.

- **Card 2.3 — Wire Seams S2 & S3 (`physics.ts` + `croatiaCoast.js`)**
  - **Seams**: Modify `S2` (`src/sim/physics.ts:~1033`) and `S3` (`src/world/croatiaCoast.js:220–285`, `src/sim/physics.ts:1071–1075`) ONLY.
  - **Create**: `src/harbour/physicsBridge.ts`, `src/harbour/physicsBridge.test.ts`
  - **Goal**: Hook `applyHarbourStepIfActive` into `stepFixedSubstep` when `isHarbourEnabled(state)` and add optional `berthExemptZones` to `resolveCroatiaPassageStep`. Assert **bit-identical** simulation output when `?harbour=1` is OFF.
  - **Verify**: `npx tsx --test src/harbour/physicsBridge.test.ts; npx tsx --test src/sim/physics.test.ts; npm run lint`.

---

### Phase 3 — Live Docks, Neighbour Motion & Diegetic 3D Guidance
- **Card 3.1 — Quay Props, Signal Lights & Shore-Power Pedestals (`dockProps.ts`)**
  - **Seams**: Read `S4`/`S6` (`dalmatiaLandmarks.ts`, `oceanScene.ts`).
  - **Create**: `src/harbour/dockProps.ts`, `src/harbour/dockProps.test.ts` (geometry layout / pure light-state unit tests)
  - **Goal**: Build pier-head signal light pole (`green/amber/red` emissive status), instanced bollards, glowing blue shore-power pedestals, warm dusk/night lamps, and bobbing lazy-line pickup buoys per assigned berth.
  - **Verify**: `npx tsx --test src/harbour/dockProps.test.ts; npm run lint`.

- **Card 3.2 — Animated Marinero & Live Moored Neighbours (`dockLife.ts`)**
  - **Create**: `src/harbour/dockLife.ts`, `src/harbour/dockLife.test.ts`
  - **Goal**: Low-poly articulated marinero (waves approaching yacht, walks toward windward bollard on clearance, lowers hand when line secured) + wave-synced neighbour yachts moored in adjacent slips (`sampleGerstnerMotion` heave/pitch/roll + hung fenders).
  - **Verify**: `npx tsx --test src/harbour/dockLife.test.ts; npm run lint`.

- **Card 3.3 — 3D Alignment Corridor, Mooring Rope Meshes & S6 Hook (`harbourVisuals.ts` + `oceanScene.ts`)**
  - **Seams**: Modify `S6` (`src/three/oceanScene.ts:2576–2588` + dispose).
  - **Create**: `src/harbour/harbourVisuals.ts`
  - **Goal**: Render water-level projected berth corridor/crosshair (toggleable in Full Sim), catenary 3D mooring lines whose color shifts (`slate -> amber -> red`) with line tension, and wire single `this.harbourVisuals?.update(...)` call in `oceanScene.ts`.
  - **Verify**: `npx tsx --test src/harbour/dockProps.test.ts; npm run lint`.

---

### Phase 4 — Harbour Approach HUD, Reticle & Audio Cues
- **Card 4.1 — Procedural Harbour Audio Cues (`harbourAudio.ts` + S7)**
  - **Seams**: Modify `S7` (`src/audio/sailingAudio.ts:~346`).
  - **Create**: `src/harbour/harbourAudio.ts`, `src/harbour/harbourAudio.test.ts`
  - **Goal**: Procedural WebAudio VHF hail chime, taut mooring rope creak (`tension01 > 0.65`), and soft rubber fender bump sound. Wire minimal pass-through hooks in `sailingAudio.ts`.
  - **Verify**: `npx tsx --test src/harbour/harbourAudio.test.ts; npm run lint`.

- **Card 4.2 — Spaceship-Style Approach HUD & Line Controls (`HarbourApproachBar.tsx` + S5)**
  - **Seams**: Modify `S5` (`src/components/SailingHUD.tsx`, `src/App.tsx`).
  - **Create**: `src/harbour/HarbourApproachBar.tsx`
  - **Goal**: Compact minimizable HUD card displaying assigned berth + crosswind, bow/stern alignment reticle (`lateralOffsetM`, `sternGapM`, `yawErrorDeg`, `closingSpeedKts`), individual line tension meters with **Make Fast / Ease / Cast Off** buttons, Full-Sim reticle toggle, and VHF Hail trigger.
  - **Verify**: `npm run lint; npm run test:fast`.

---

### Phase 5 — Anchored-Near-Harbour Dinghy & Full Harbour Office Economy
- **Card 5.1 — Dinghy Tender & Harbour Office State (`harbourOffice.ts`)**
  - **Create**: `src/harbour/harbourOffice.ts`, `src/harbour/harbourOffice.test.ts`
  - **Goal**: Pure economy/state logic for:
    - Full Harbour Office availability whether `moored` at quay OR `anchored_near_port` (`<= 600 m`, `!dragging`).
    - Small `dinghyDeliveryFee` (`+12%` or min `8 coins` on Fuel/LPG/heavy spares when arriving by tender; `0` at fuel quay).
    - Passenger contracts, rest ashore (skip to calm morning + restore crew stamina), weather briefing, and arrival log entry.
  - **Verify**: `npx tsx --test src/harbour/harbourOffice.test.ts; npm run lint`.

- **Card 5.2 — Harbour Office Modal & "Go Ashore (Dinghy)" UI (`HarbourOfficeModal.tsx` + S5)**
  - **Seams**: Modify `S5` (`src/components/SailingHUD.tsx:1182–1265`, `src/components/ChandleryModal.tsx`, `src/App.tsx`).
  - **Create**: `src/harbour/HarbourOfficeModal.tsx`
  - **Goal**: Wire **"Go Ashore (Dinghy)"** button in the Anchor & Tide tab + Harbour bar when anchored within `600 m`, run quick fade + sim-minute skip, open Harbour Office with **Chandlery (full access)**, **Passengers**, **Weather & Rest Ashore**, and **Cast Off / Return to Boat & Weigh Anchor**.
  - **Verify**: `npm run lint; npm run test:fast`.

---

### Phase 6 — Automated Soak, Scenario & Browser Verification
- **Card 6.1 — Deterministic Harbour Scenario & Multi-Hour Soak Test**
  - **Create**: `src/harbour/harbourIntegration.test.ts`
  - **Goal**: Headless multi-minute scenarios covering: (1) Full approach → VHF hail → stern-to dock → crosswind line tension → cast off in Full Sim; (2) Arcade auto-capture; (3) Drop anchor `350 m` off Hvar → dinghy ashore → buy fuel/supplies with tender fee; (4) Random mid-channel bay returns `null` harbour slot; (5) Feature-flag-off bit-identity check.
  - **Verify**: `npx tsx --test src/harbour/harbourIntegration.test.ts; npm run lint`.

- **Card 6.2 — Playwright Headless Visual & Console Verification**
  - **Goal**: Boot `?harbour=1&route=split-hvar&autostart=1`, drive camera/boat to Hvar quay + Šibenik Navily berth + nearby anchorage, verify zero console/page errors, crisp reticle/dock visuals, and clean layout on desktop & mobile.
  - **Verify**: `npm run build; npm run lint`.

---

### Phase 7 — Default Enablement & Cleanup
- **Card 7.1 — Flip Default Flag & Final Parity Audit**
  - **Modify**: `src/harbour/flag.ts` (default enabled unless `?harbour=0`), `TUNING_GUESSES.md` (final calibration notes), `docs/harbour/DISCOVERY.md` (final line verification).
  - **Verify**: `npm run lint; npm run test:full; npm run build`.
