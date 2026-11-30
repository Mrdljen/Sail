# Meridian Passage — Complete Game & Simulation Design Document

## 1. Vision & Core Experience
**Meridian Passage** is a 3D ocean-sailing and coastal-cruising simulator built in TypeScript, React, Tailwind CSS, and Three.js (WebGL2). It combines grounded yacht aerodynamics, naval-architecture hydrodynamics, real-feel sensory cues (heel, sail flutter, ratchet pawls, ocean heave/pitch/roll), authentic marine instrumentation, walk-in procedural yacht cabins, and two navigable worlds:
1. **Trade-Wind Global Network** — 28 iconic cruising hubs spanning the Atlantic, Panama Canal, South Pacific ("Coconut Milk Run"), Indian Ocean, and the Three Great Capes, plus seeded procedural intermediate atolls.
2. **Croatian Adriatic Network** — A 7-port regional coastal & island passage network linking **Zadar**, **Kornati**, **Šibenik**, **Split**, **Hvar**, **Korčula**, and **Dubrovnik** along the Dalmatian archipelago with OpenStreetMap shoreline polygons, EMODnet bathymetry, recognizable Adriatic landmarks, and horizontally bedded limestone terrain.

### Design Pillars
- **Feel Over Clutter**: Skippers read heel, sail luffing, winch clicks, and water motion as much as numbers. The HUD remains calm, tabular, and **minimizable** so the ocean and vessel take center stage.
- **Third-Person & First-Person Parity**: The 3D cockpit wheel, self-tailing winches, 12V DC breakers, VHF radio, and repeater panel operate directly on the exact same simulation state and audio cues as the tablet HUD.
- **No Unreachable Fiction**: Physics runs the exact same aerodynamic, Delft/ITTC-57, and GZ righting equations across all three realism presets (`Arcade`, `Cruising`, `Full Sim`); presets only control input assistance (`noGoDeg`, auto-trim blend, ghost headway in irons, wave slamming toggle, and heel safety clamp).
- **Safe, Open-Water Spawns**: Boats never start inside piers, on shoals, or pointed immediately onto land — every hub and regional route guarantees **≥ 50 m** clear open water around spawn in both world coordinates and 3D scene space.

---

## 2. World Architecture & Navigation Networks

### 2.1 Global Trade-Wind Route (`src/sim/worldHubs.ts`, `src/world/IslandWorld.ts`)
- **28 Handcrafted Hubs**: Starting at **Lanzarote (Arrecife) → La Gomera** (100 NM shakedown) and continuing through Cape Verde, St. Lucia, Grenada, Curaçao, San Blas, Panama Canal, Galápagos, Marquesas, Fakarava, Tahiti, Bora Bora, Tonga, Fiji, Vanuatu, Torres Strait, Darwin, Cocos Keeling, Mauritius, Durban, Cape Town, St. Helena, Fernando de Noronha, Azores, Cape Leeuwin, Hobart, and Cape Horn.
- **Procedural Islands (`src/world/generators.ts`, `src/world/IslandWorld.ts`)**:
  - Four coastal archetypes (`volcanic`, `steep`, `tropical`, `atoll`) built deterministically from seeded 3D `ImprovedNoise` heightfields on a Web Worker (`islandWorld.worker.ts`) with synchronous fallback.
  - Dual terrain LODs (`near` 112-segment & `far` 28-segment with 440/500 m hysteresis) plus instanced trees, coastal boulders, stone piers, breakwaters, regional terracotta/pastel townhouses, lighthouses, and moored harbor vessels.
  - **Harbor Clearance & Shore Detail**: Island origin offsets (`SHORELINE_CLEARANCE_M = 114`, tucked port origin at `portCoastX - 28`) guarantee all 28 hubs start and arrive offshore at least **50 m** clear of breakwaters, piers, moored boats, and outer **IALA Region A** Red/Green channel entrance buoys, while shallow-land holds prevent getting wedged ashore.

### 2.2 Croatian Adriatic Coast (`src/world/croatiaCoast.js`, `src/world/croatiaBathymetry.ts`, `src/world/croatiaTerrain.ts`, `src/three/dalmatiaLandmarks.ts`)
- **OSM Coastline + EMODnet Bathymetry + 2 m Sailability Rule**:
  - `CROATIA_MIN_SAILABLE_DEPTH_M = 2` enforces the minimum navigable depth rule. Detailed Dalmatian islands and mainland shores derive from **OpenStreetMap (ODbL)** (`croatiaCoastData.js`) paired with **EMODnet Digital Bathymetry Mean 2022 (CC BY 4.0)** (`croatiaBathymetryData.js`), driving both `computeDepthAtPassage` soundings and a bilinear RGBA depth map (`#46c6c0` shallow turquoise → `#0a3f66` deep Adriatic blue) shared identically by Standard and Ultra Water shaders.
  - **Adriatic Micro-Tides & Anti-Tunneling Collision**: Croatian waters use realistic Adriatic micro-tides (`0.25 m` amplitude, `0.18 kt` stream), sample movement ticks every `<= 0.1 NM` (`resolveCroatiaPassageStep`), support tangential sliding and 8-way seaward escape on contact, and guarantee `>= 50 m` clear launch water across all **42 directed routes** (`findClearCroatiaSpawn`).
- **Dalmatian Look, Karst Relief & 7 Waterfront Harbors**:
  - Stratified pale limestone (`#e6dfd0`→`#b8b2a6`) with horizontal bedding, *terra rossa* valley pockets, sunlit splash-zone stone ledges, bleached summer daylight (`~12:30`), warm low-sun limestone glow (`~18:20`), and atmospheric distance haze (`FogExp2`, `Sky.js`).
  - Barren outer Kornati islands remain treeless with NW–SE parallel karst ridges and **dry-stone *suhozidi* walls**; inner Dalmatian hills & islands carry 4 distinct Mediterranean species (`Aleppo umbrella pine`, `slender dark cypress`, `silver-green olive`, `low maquis scrub`).
  - **Recognizable Port Architecture & Harbor Life**: Distinct procedural landmarks for **Zadar** (St. Donatus Romanesque rotunda + Sea Organ steps), **Split** (Diocletian arched waterfront palace façade), **Dubrovnik** (medieval stone ramparts & round bastions), **Korčula**, **Hvar** (Fortica citadel), **Šibenik** (St. Nicholas sea fort), and **Kornati** (Piškera stone quay), complete with stern-to moored yachts (`yaw = Math.PI`), CC0 Kenney harbor props, IALA buoys, and distant Adriatic channel vessels.

---

## 3. Physics & Sailing Dynamics (`src/sim/physics.ts`, `src/sim/foilPhysics.ts`, `src/sim/hullPhysics.ts`)

### 3.1 Rigid-Body & Foil Solver
- **True-Wind → Apparent-Wind Coupling**: Computes true wind vector (`wind.speedTrue`, `wind.angleTrueWater`) combined with boat velocity and leeway drift to derive `awsKts` and `awaDeg` at every fixed physics tick (`stepSimulationWithAccumulator`).
- **Natural Cubic Spline Airfoil (`bythelee` Apache-2.0 port)**: Multi-sail rig (`mainsail`, `jib/genoa`, optional `staysail` on cutter rigs) evaluates 3D projected wind flow in vessel roll frame (`heelDeg`), calculating lift (`Cl`), induced + parasitic drag (`Cd`), pitching moment (`Cm`), luff flutter factor, and trim efficiency relative to optimal boom/sheet angles.
- **Maneuver State Machine**: Tracks `sailing`, `in-irons`, `tacking`, `gybing`, `by-the-lee`, and `crash-gybe` states with realistic boom swing and gybe-slam wear penalties when running past `150°–170°` AWA.
- **Geometric Reefing (`Full / Reef 1 / Reef 2`)**: Per-boat `reefPoints` in `src/sim/boats.ts` specify physical sail area reduction fractions and lowered Center-of-Effort (CE) heights above the waterline (`mainCeHeightM`, `jibCeHeightM`, `staysailCeHeightM`) rather than arbitrary multipliers.

### 3.2 Hydrodynamics, Delft Resistance & Stability
- **No Artificial Hull-Speed Clamp**: `maxTargetHullSpeedMult` is removed; displacement hulls are naturally limited by **ITTC-57 frictional resistance** (with hull-roughness spline and `hullF` fouling multiplier) plus **Delft DSYHS residuary wave-making resistance** and a steep displacement wave-barrier above `Fn = 0.46` (verified across all 5 hulls in `src/sim/polarValidation.test.ts`).
- **Per-Boat GZ Righting Moment**: Each boat defines `gm0M`, `gzMaxM`, `maxGzAngleDeg`, and `vanishingStabilityDeg` (`AVS`). Lateral aerodynamic heeling torque (`CE-to-CLR` lever × projected force) balances dynamically against the cubic-spline/piecewise GZ righting curve.
- **Waves, Slamming & Surfing**: Upwind seas (`Hs > 1.0 m`, `AWA <= 68°`) add pitching/slamming drag proportional to vessel displacement; quartering swells (`Hs > 1.25 m`, `AWA >= 122°`) provide crest-phase surfing boost.
- **Wear Mechanics (`tides-of-fortune` `hullF`/`rigF` pattern)**:
  - Bottom fouling (`hull` %) reduces `hullF` and increases frictional drag (`1 / hullF`).
  - Blown-out sails (`mainsail` %) reduce `Cl` and increase parasitic `Cd` (sail flutter).
  - Standing rigging fatigue (`rigging` %) amplifies storm stress and nonlinear parting probability below critical health thresholds.

---

## 4. Vessels, 3D Exteriors & Walk-In Cabins (`src/sim/boats.ts`, `src/three/boatBuilder.ts`)

### 4.1 Five Playable Cruising Yachts
| Vessel | Length / LWL | Disp. | Keel & Rig | Role |
|---|---:|---:|---|---|
| **Elan 19** | 19 ft / 5.05 m | 950 kg | Fin-keel sloop | Nimble coastal starter; tender in squalls |
| **Nordic Folkboat 25** | 25 ft / 6.00 m | 1,950 kg | Clinker long-keel sloop | Sea-kindly classic cruiser |
| **Contessa 32** | 32 ft / 7.32 m | 4,300 kg | Fin-and-skeg sloop | Fastnet storm icon (`136°` AVS) |
| **Rustler 36** | 36 ft / 8.23 m | 7,600 kg | Encapsulated long-keel cutter | Heavy-weather bluewater cutter w/ staysail |
| **Hallberg-Rassy 42** | 42 ft / 10.35 m | 11,800 kg | Center-cockpit cutter + hard dodger | Long-range solar/tankage expedition flagship |

### 4.2 Four GLB Exteriors + Procedural Rig & Cabin
- **Four User-Selectable GLB Models (`public/models/`)**:
  1. `j80-hq` — J-80 Sailboat HQ (`BoatUS Foundation`, CC BY-NC-ND 4.0, BoatUS branding preserved)
  2. `j80-lite` — J-80 Sailboat Compact (`BoatUS Foundation`, CC BY-NC-ND 4.0)
  3. `sergei-hq` — Sailboat by Sergei HQ (`Sergei`, CC BY 4.0)
  4. `sergei-lite` — Sailboat by Sergei Compact (`Sergei`, CC BY 4.0)
- All GLB files are **< 5 MB**, stripped of static model sails, scaled to each vessel's real `deckLengthM`, aligned cleanly to the waterline, and fitted with our procedural articulated **mast, boom, mainsail, jib/staysail, rudder, wheel, and self-tailing winches**.
- **Walk-In Procedural Interior Cabin**: Scaled dynamically inside each GLB hull envelope (`boatBuilder.ts`) featuring teak sole, port/starboard settee berths, forward V-berths, chart table & galley, warm cabin dome light, live canvas chartplotter/repeater texture, clickable 12V DC breakers (`Nav Lights`, `Cabin Lights`, `VHF Radio`, `Instruments`, `Galley Fridge`, `Bilge Pump`), autopilot keys, and interactive cockpit wheel/winches.

---

## 5. Signal K Instruments, Tablet Helm & HUD (`src/sim/instrumentData.ts`, `src/components/`)

### 5.1 Signal K–Style Instrument Data Model (`src/sim/instrumentData.ts`)
- Central `MarineInstrumentData` object structures live telemetry using Signal K–inspired paths:
  - `navigation.headingMagnetic`, `navigation.courseOverGroundTrue`, `navigation.speedThroughWater`, `navigation.speedOverGround`, `navigation.velocityMadeGoodToWaypoint`, `navigation.attitude.{roll, pitch}`, `navigation.position`
  - `environment.wind.{angleApparent, speedApparent, angleTrueWater, speedTrue}`, `environment.depth.belowTransducer`, `environment.water.waveHeight`, `environment.outside.pressure`
  - `electrical.batteries.house.{capacity.stateOfCharge, voltage}`, `electrical.solar.panelPower`, `electrical.loadPower`
  - `sailing` & `route` metadata (optimal close-hauled tack targets at `noGoAngleDeg + 6°`, bearing to waypoint, shoal warning, autopilot state).
- Live **NMEA 0183** sentence generator (`src/sim/nmea.ts`: `$GPRMC`, `$IIMWV`, `$IIDPT`) feeds the Cabin & Power bus panel.

### 5.2 Boat-Forward-Facing Canvas MFD, Controls & Minimizable HUD (`SailingInstrumentPanel.tsx`, `SailingHUD.tsx`, `proceduralTextures.ts`)
- **Smoothed Layered HTML5 Canvas & 3D Cabin Repeater** (exponential damping `6.5 s⁻¹`, capped `dt` for tab resume safety):
  - **Bow-Up Wind-Steer Rose (`0°` BOW at 12 o'clock)**: Unambiguous Port (Red arc, left) / Starboard (Green arc, right) sectors around a top-down hull + live boom trim silhouette, shaded No-Go sector centered on the bow, bow-referenced upwind tack targets (`±targetUpwindAngleDeg`), solid Amber Apparent Wind needle (`A`), and dashed Cyan True Wind needle (`T`). Readouts follow marine **`065°P` / `065°S`** (`formatRelativeWindAngle`) notation across the MFD, minimized strip, HUD top bar, and 3D helm repeater.
  - **Bow-Up Rotating Compass**: Fixed bow-up lubber line + centerline boat icon, rotating cardinal ring, and waypoint bearing diamond (`CTS`).
  - **Attitude Horizon**: Real-time heel (`PORT`/`STBD`) & wave pitch horizon card.
  - **Speed & Depth Cards**: Tabular STW/SOG/VMG/CTS and Depth below transducer with 42-sample rolling sparklines and shoal warning highlight.
  - **House Bank / Solar Dials**: Arc gauges for Battery % / Voltage, Solar Watts (600 W scale), and Load Watts, plus live wind trend (`ΔW / 6s`) and autopilot footer.
  - Respects the **12V Instruments Breaker** (dims readouts to `"INSTRUMENT BREAKER OPEN"` when switched off).
- **Tablet & Mouse Helm Strip** (integrated right below the MFD canvas and mirrored in 3D cockpit controls):
  - Drag-to-turn helm wheel (`7 px` deadband, `±9°` clamp) + `±3°` port/stbd nudge buttons.
  - Main & Jib self-tailing winch dials with `−`/`+` 10% trim controls.
  - Autopilot mode buttons (`STANDBY`, `WIND`, `HEADING`).
- **Minimizable Panel**: One-click **Minimize** button collapses the `420 px` panel into a sleek compact readout strip (`HDG · STW · DEPTH · AWA`), freeing **85%+** of the viewport on desktop and starting minimized by default on narrow tablet/mobile screens (`< 900 px`).
- **Bottom Maritime Dock (`SailingHUD.tsx`) & Learning Checklist (`SailingLessonCard.tsx`)**:
  - Four tabs (`Helm & Sails`, `Weather & Watch`, `Cabin & Power`, `Anchor & Tide`) including Watch sleep simulation, 1×/10×/60× time compression, squall test trigger, anchor rode scope (`:1`), and collapsible **First Watch** guided sailing lesson order (hoist/steer/trim → windvane/autopilot → reefing → chart/approach → anchor).

---

## 6. Ocean Renderers, Vessel Motion & Visual Effects (`src/three/oceanScene.ts`, `src/three/ultraWater.ts`, `src/sim/oceanConfig.ts`)

### 6.1 Dual-Tier Ocean Architecture & Wind-Sea/Swell Split
1. **Standard Polar Spectral Ocean**: Variable-density radial polar grid (`1,550 m` radius) driven by `SPECTRAL_FIELD` (`8` fixed world-frame long ocean swells + `16` boat-centered Beaufort wind-sea chop waves rotating smoothly at `<= 0.015 rad/s`), GGX sun glint, Fresnel reflection, EMODnet bathymetry depth gradient (`uDepthMap`), and Jacobian foam.
2. **Ultra Water Ocean (WebGL2 Only, MIT `Humpalumps/Ultra-Water`)**: Unified **`SPECTRAL_FIELD`** swell + wind-sea macro geometry + hull-damped multi-band JONSWAP FFT chop & 4-cascade LEAN slopes, fixed camera-adaptive polar resolution (`uGridScale <= 2.6`), shared `uDepthMap` coastal turquoise scattering, dynamic Kelvin V-wake chevrons driven by `boatSpeedKts`, and dry cockpit/cabin hull exclusion.
- **World-Locked Coordinates & Startup Auto-Tier**: Both renderers align `uOffset` and `uRouteOriginXZ` using unified `PASSAGE_NM_TO_WORLD_M = 55` and Croatia's `-zNm` shore sign so wave crests never drift relative to shorelines. Runs a 16-sample startup frame-time benchmark (`24 ms` threshold) with manual override (`Auto / Standard / Ultra Water`) and live FPS/frame-time HUD telemetry.

### 6.2 Shared Wave Following, Hull Exclusion & Speed Cues
- **CPU/GPU Parity (`sampleGerstnerMotion`)**: Evaluates 5 footprint points around the boat's length and beam against `SPECTRAL_FIELD` + `WindSeaFieldState` (identical on CPU, Standard ocean, and Ultra Water) to compute smoothed heave (`±1.35 m`), wave pitch (`±0.15 rad`), and wave roll (`±0.13 rad`) plus `0.025 m` waterline offset.
- **Speed & Weather Particles**: Kelvin stern foam wake (42 instanced sprites drifting aft along the wave surface above `0.6 kt`), dynamic bow spray droplets (32 particles arcing from the bow above `2.4 kt`), and squall rain streaks.

---

## 7. Procedural Web Audio Feedback (`src/audio/sailingAudio.ts`)
Synthesized continuously via Web Audio API (no external MP3/WAV asset dependencies):
- **Heel Hull/Rig Creak**: Filtered resonant creak engaging past `10°` heel and scaling smoothly up to `28°` load + wind strength.
- **Sail Luffing / Flutter**: Band-passed `1250 Hz` modulated flutter noise audible whenever sails luff or fall into the no-go cone.
- **Winch Ratchet Pawls**: Crisp 3-pawl metallic click sequence (`0.11 s` debounce) triggered by both HUD sheet taps and 3D cockpit winches.
- **Coastal Proximity Atmosphere (`setCoastalProximity`)**: Subtle daylight gull calls and distant harbor bell chimes as the vessel approaches quays (`< 420 m`).
- **Wind, Wave Wash, VHF Chime, Breaker Click, Anchor Splash**: Dynamic ambient bed responsive to true wind speed, boat speed, and rain intensity, with one-click mute.

---

## 8. Economy, Guided Voyage Locker & Governance
- **Guided Voyage Locker (`ChandleryModal.tsx`, `SailingHUD.tsx`, `src/sim/physics.ts`)**: Computes passage stock requirements (`1.25×` leg ETA) across four clear categories (**Water**, **Dry/Cold Food**, **Fuel & LPG**, **Spares**), tracks chilled-vs-dry provisions separately (`2.4×` fridge-warmth spoilage on chilled stores), surfaces shortage chips, and offers a single-click **Top Up for Passage** action alongside category filters.
- **Charter Contracts & Fleet Upgrades**: Earn coins delivering dispatches and freight between hubs; commission or refit the 5-boat fleet; inspect/adjust custom `vesselCfg` hull & rig parameters.
- **Tuning & Attribution Discipline**:
  - Every non-cited simulation/rendering/world constant is documented with validation criteria in `/TUNING_GUESSES.md`.
  - All open-source algorithms, geo datasets, bathymetry grids, shaders, textures, and 3D models are strictly attributed in `/THIRD_PARTY_NOTICES.md`.

---

## 9. Test Suite Architecture (`package.json`)
To keep rapid development feedback fast without losing end-to-end rigor, tests are split into two tiers:
- **Fast Core Suite (`npm test` / `npm run test:fast`, run on every edit)**: Executes 58 deterministic unit, aerodynamic, hydro/polar, instrument, lesson, ocean-config, island-generation, harbor-clearance (`>= 50 m`), Guided Voyage Locker, wind-sea lag, Croatia anti-deadlock grounding, and 42-route OSM coastline + EMODnet bathymetry checks (`--test-name-pattern="^(?!.*\\[heavy\\])"`).
- **Periodic Heavy Suite (`npm run test:periodic` or `npm run test:full`)**: Adds `[heavy]` multi-thousand-tick headless 100 NM passage integration soaks across all 3 realism modes (`physics.test.ts`) and full polygon-clipped 3D Dalmatian corridor triangulation, Kornati *suhozidi* wall generation, and zero-offshore-bleed vertex sweeps (`croatiaTerrain.test.ts`).

