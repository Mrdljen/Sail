# Meridian Passage — Complete Game & Simulation Design Document

## 1. Vision & Core Experience
**Meridian Passage** is a 3D ocean-sailing and coastal-cruising simulator built in TypeScript, React, Tailwind CSS, and Three.js (WebGL2). It combines grounded yacht aerodynamics, naval-architecture hydrodynamics, auxiliary outboard/inboard propulsion, real-feel sensory cues (heel, sail flutter, ratchet pawls, prop-wash & engine thrum, ocean heave/pitch/roll), authentic marine instrumentation, walk-in procedural yacht cabins, and two navigable worlds:
1. **Trade-Wind Global Network** — 28 iconic cruising hubs spanning the Atlantic, Panama Canal, South Pacific ("Coconut Milk Run"), Indian Ocean, and the Three Great Capes, plus seeded procedural intermediate atolls.
2. **Croatian Adriatic Network** — An **8-port, 56-route** coastal, island, and fjord passage network linking **Zadar**, **Kornati**, **Šibenik**, **Skradin** (inland via Kanal sv. Ante, Krka Gorge, and Lake Prokljan), **Split**, **Hvar**, **Korčula**, and **Dubrovnik** at true **1:1 scale (`1,852 m / NM`)**, built from OpenStreetMap shorelines, Copernicus DEM 30 m elevation, ESA WorldCover 10 m biomes, EMODnet bathymetry, and curated Navily harbors and anchorages.

### Design Pillars
- **Feel Over Clutter**: Skippers read heel, sail luffing, winch clicks, engine RPM/prop-wash, and water motion as much as numbers. The HUD remains calm, tabular, and **minimizable** so the ocean and vessel take center stage.
- **Third-Person, First-Person & Free-Fly Parity**: The 3D cockpit wheel, self-tailing winches, Morse single-lever engine throttle, transom outboard, 12V DC breakers, VHF radio, and repeater panel operate directly on the exact same simulation state and audio cues as the tablet HUD, while a **Free Cam** mode enables unconstrained aerial inspection of shorelines, anchorages, and rigging scale.
- **No Unreachable Fiction**: Physics runs the exact same aerodynamic, Delft/ITTC-57, GZ righting, and propeller advance-ratio equations across all three realism presets (`Arcade`, `Cruising`, `Full Sim`); presets only control input assistance (`noGoDeg`, auto-trim blend, ghost headway in irons, wave slamming toggle, and heel safety clamp).
- **Safe, Open-Water Spawns**: Boats never start inside piers, on shoals, or pointed immediately onto land — every hub and regional route guarantees **≥ 50 m** clear open water around spawn in both world coordinates and 3D scene space.

---

## 2. World Architecture & Navigation Networks

### 2.1 Global Trade-Wind Route (`src/sim/worldHubs.ts`, `src/world/IslandWorld.ts`)
- **28 Handcrafted Hubs**: Starting at **Lanzarote (Arrecife) → La Gomera** (100 NM shakedown) and continuing through Cape Verde, St. Lucia, Grenada, Curaçao, San Blas, Panama Canal, Galápagos, Marquesas, Fakarava, Tahiti, Bora Bora, Tonga, Fiji, Vanuatu, Torres Strait, Darwin, Cocos Keeling, Mauritius, Durban, Cape Town, St. Helena, Fernando de Noronha, Azores, Cape Leeuwin, Hobart, and Cape Horn.
- **Procedural Islands (`src/world/generators.ts`, `src/world/IslandWorld.ts`)**:
  - Four coastal archetypes (`volcanic`, `steep`, `tropical`, `atoll`) built deterministically from seeded 3D `ImprovedNoise` heightfields on a Web Worker (`islandWorld.worker.ts`) with synchronous fallback.
  - Dual terrain LODs (`near` 112-segment & `far` 28-segment with 440/500 m hysteresis) plus instanced trees, coastal boulders, stone piers, breakwaters, regional terracotta/pastel townhouses, lighthouses, and moored harbor vessels.
  - **Harbor Clearance & Shore Detail**: Island origin offsets (`SHORELINE_CLEARANCE_M = 114`, tucked port origin at `portCoastX - 28`) guarantee all 28 hubs start and arrive offshore at least **50 m** clear of breakwaters, piers, moored boats, and outer **IALA Region A** Red/Green channel entrance buoys, while shallow-land holds prevent getting wedged ashore.

### 2.2 Croatian Adriatic Coast & True-Scale Sea (`src/world/croatiaCoast.js`, `src/world/dalmatiaPack.ts`, `src/world/croatiaTerrain.ts`)
- **Real Coastlines, Bathymetry & 2 m Sailability Rule**:
  - `CROATIA_MIN_SAILABLE_DEPTH_M = 2` enforces the minimum navigable depth rule. Accurate Dalmatian island polygons, mainland coves, and the navigable **Šibenik → Kanal sv. Ante → Krka Gorge → Lake Prokljan → Skradin** corridor derive from **OpenStreetMap (ODbL)** (`croatiaCoastData.js`) paired with **EMODnet Digital Bathymetry Mean 2022 (CC BY 4.0)** (`croatiaBathymetryData.js`), driving `croatiaDepthAtPassage` soundings and the shared bilinear RGBA depth map (`#46c6c0` shallow turquoise → `#0a3f66` deep Adriatic blue).
  - **1:1 Vessel-to-Land Scale**: Croatian passages render at true **`CROATIA_NM_TO_WORLD_M = 1852`** so island widths, channel narrows, piers, charter boats, and the player hull share authentic proportions.
  - **Real Copernicus Relief & ESA WorldCover Biomes (`dalmatiaPack.ts`, `dalmatiaRealData.js`)**:
    - Coastal heights come from **Copernicus DEM GLO-30** (`sampleDalmatiaElevationM`) paired with **ESA WorldCover 10 m v200** land-cover classes (`10` Aleppo forest, `20` maquis scrub, `30` grass, `40` olive/vineyard terraces, `50` built-up Old Towns, `60` bare pale Dalmatian karst, `80` water) and fractional tree-cover density (`sampleDalmatiaTreeFraction`), including a dedicated **high-resolution Šibenik–Žirje grid** (`isInsideSibenikHighResPack`).
    - Zero offshore terrain bleed (`y > 0` vertices strictly clipped inside OSM land masks), explicit narrow-channel guards preventing land triangulation across Kanal sv. Ante / Krka Gorge / Skradin Narrows / Prvić Luka / Muna, and removal of artificial scattered shore boulders (`rocks.length === 0`).
  - **Adriatic Micro-Tides & Anti-Tunneling Collision**: Croatian waters use realistic micro-tides (`0.25 m` amplitude, `0.18 kt` stream), sample movement ticks every `<= 0.1 NM` (`resolveCroatiaPassageStep`), support tangential sliding and 8-way seaward escape on contact, and guarantee clear open-water spawns across all **56 directed routes** (`findClearCroatiaSpawn`).
- **Dalmatian Flora, Lighting & 8 Waterfront Harbors (`src/three/dalmatiaLandmarks.ts`)**:
  - Stratified pale limestone (`#e6dfd0`→`#b8b2a6`) with horizontal bedding, *terra rossa* terraces, bleached summer daylight (`~12:30`), warm low-sun limestone glow (`~18:20`), and atmospheric distance haze (`FogExp2`, `Sky.js`).
  - Barren outer Kornati islands remain treeless with NW–SE parallel karst ridges and **dry-stone *suhozidi* walls**; inner Dalmatian hills & islands populate up to **26,000 trees** (prioritized near/mid/far around the vessel) at realistic Mediterranean heights (`7.5–12.2 m` Aleppo umbrella pines, `10.2–15.0 m` cypresses, `4.2–6.1 m` olives, `2.1–3.6 m` maquis scrub).
  - **OSM Townscapes & 8 Waterfront Landmarks**: Bundled OpenStreetMap buildings, quays/breakwaters, pebble beaches, and lighthouses (`dalmatiaOsmData.js`) combine with signature architectural landmarks for **Zadar** (St. Donatus rotunda + Sea Organ steps), **Split** (Diocletian waterfront arches), **Dubrovnik** (stone ramparts & round bastions), **Korčula**, **Hvar** (Fortica citadel), **Šibenik** (St. Nicholas sea fort guarding Kanal sv. Ante), **Skradin** (ACI marina & Krka quay), and **Kornati** (Piškera stone quay).

### 2.3 Detailed Šibenik Archipelago — Jadrija, Zlarin, Prvić, Obonjan & Navily Anchorages (`src/world/sibenikAnchorages.ts`, `src/three/sibenikHarborDetails.ts`)
- Curated **Navily harbor & anchorage zones** enrich the Šibenik archipelago out to **Žirje** with grounded piers, buoy fields, moored yachts, shore infrastructure, and local coastal features:
  - **Jadrija (Rt Jadrija & Uvala Škar)**: Stone & timber jetties, coastal lighthouse, pebble swimming beaches with parasols, village houses, and the iconic row of **24 colorful Jadrija bathing *kabine*** along the boardwalk spit.
  - **Zlarin (Luka Zlarin & Uvala Magarna)**: 115 m ferry/charter pier, waterfront promenade quay, western concession mooring buoy field, stern-to charter yachts, Dalmatian parish campanile, and sheltered Magarna anchorage.
  - **Prvić (Prvić Luka & Prvić Šepurine / Trstevica)**: Breakwater moles, dinghy/charter pontoon, concession & yellow mooring buoy fields, monastery & campanile towers, stone townhouses, and cove beaches.
  - **Obonjan**: Concrete NE landing pier, west cove timber swim/tender jetty, yellow buoy field, anchorage spots, and **28 Obonjan resort geodesic glamping domes & cedar timber eco-cabins** set among coastal pines.
  - **Surrounding Šibenik Anchorages & Passages**: **Tijat (Uvala Tijašćica)** konoba jetty & buoy field, **Luka Kaprije** ferry quay & campanile, **Kakan (Borovnjaci)** restaurant buoys & konoba cove, **Žirje** (**Muna**, **Vela Stupica**, **Tratinska**), **Krapanj** island quay & Franciscan monastery, and the **Lupac** islet sector beacon.
  - **Instanced Quayside & Harbor Detail**: Animated bobbing concession/yellow/restaurant mooring buoys, lofted stern-to and swinging charter sloops, bollards, blue-capped shore-power pedestals, harbor lamps, and konoba beach parasols.

### 2.4 Live Adriatic Marine Traffic (`src/three/boatTraffic.ts`)
- Pooled, wave-following Adriatic vessels populate channels and anchorages without blocking spawns: reused GLB sloops (`j80-lite` / `sergei-lite`), procedural cruisers, coastal car ferries, fishing trawlers, motorboats, and anchored cove sloops (including a CC0 rowboat skiff), navigating clear-water route legs with realistic heel and wake ribbons.

---

## 3. Physics, Sails & Auxiliary Engine Dynamics (`src/sim/`)

### 3.1 Rigid-Body & Foil Solver (`src/sim/sailingPhysics.ts`, `src/sim/physics.ts`, `src/sim/foilPhysics.ts`)
- **Isolated Pure Sailing Solver (`sailingPhysics.ts`)**: `stepPureSailingDynamics` integrates pure 4-DOF sail momentum (`surge >= 0` unconditionally, forward-only hydrodynamic drag vanishing smoothly below `0.12 m/s`) completely decoupled from `enginePhysics.ts`, ensuring pure sailing cannot drift astern when in irons, luffing, or slamming into head seas.
- **Scale-Matched Simulation Clock (`getSimHoursPerRealSec`)**: 1:1 Croatian passages (`CROATIA_NM_TO_WORLD_M = 1852`) step at true **`1/3600` sim-hr/s at `1×`** (`5.4 kt = 2.78 m/s` past piers, buoys, and Gerstner swells, with `10×` / `60×` fast coastal cruise), while compressed Trade-Wind oceans (`55 m/NM`) retain `0.008` sim-hr/s (`28.8×` clock, `~2.4 m/s` visual glide at `1×`).
- **True-Wind → Apparent-Wind Coupling**: Computes true wind vector (`wind.speedTrue`, `wind.angleTrueWater`) combined with **signed** water velocity (`surgeVelMs * MS_TO_KTS`) and leeway drift to derive `awsKts` and `awaDeg` at every fixed physics tick (`stepSimulationWithAccumulator`).
- **Natural Cubic Spline Airfoil (`bythelee` Apache-2.0 port) & Luffing Coupling**: Multi-sail rig (`mainsail` w/ `Drop Main` / `Hoist Main` bare-pole support, `jib/genoa`, optional `staysail` on cutter rigs) evaluates 3D projected wind flow in vessel roll frame (`heelDeg`), calculating lift (`Cl`), induced + parasitic drag (`Cd`), pitching moment (`Cm`), and aerodynamic camber/area collapse (`overEaseLuffLiftCollapse`, `noGoHeadToWindBandDeg`) when over-eased past optimal sheet or pinched head-to-wind.
- **Maneuver State Machine**: Tracks `sailing`, `in-irons`, `tacking`, `gybing`, `by-the-lee`, and `crash-gybe` states with realistic boom swing and gybe-slam wear penalties when running past `150°–170°` AWA.
- **Geometric Reefing (`Full / Reef 1 / Reef 2`)**: Per-boat `reefPoints` in `src/sim/boats.ts` specify physical sail area reduction fractions and lowered Center-of-Effort (CE) heights above the waterline (`mainCeHeightM`, `jibCeHeightM`, `staysailCeHeightM`) rather than arbitrary multipliers.
- **Newtonian `1×` Integration**: `1×` simulation integrates exact SI acceleration (`physAccelTimeScale1x = 1.0`), ensuring STW/SOG acceleration and deceleration under wind, sail trim, and bare poles match true hull displacement inertia.

### 3.2 Hydrodynamics, Delft Resistance & Stability (`src/sim/hullPhysics.ts`)
- **No Artificial Hull-Speed Clamp**: Displacement hulls are naturally limited by **ITTC-57 frictional resistance** (with hull-roughness spline and `hullF` fouling multiplier) plus **Delft DSYHS residuary wave-making resistance** and a steep displacement wave-barrier above `Fn = 0.46` (verified across all 5 hulls in `src/sim/polarValidation.test.ts`).
- **Per-Boat GZ Righting Moment**: Each boat defines `gm0M`, `gzMaxM`, `maxGzAngleDeg`, and `vanishingStabilityDeg` (`AVS`). Lateral aerodynamic heeling torque (`CE-to-CLR` lever × projected force) balances dynamically against the cubic-spline/piecewise GZ righting curve.
- **Waves, Slamming & Surfing**: Upwind seas (`Hs > 1.0 m`, `AWA <= 68°`) add pitching/slamming drag proportional to vessel displacement; quartering swells (`Hs > 1.25 m`, `AWA >= 122°`) provide crest-phase surfing boost.
- **Wear Mechanics (`tides-of-fortune` `hullF`/`rigF` pattern)**:
  - Bottom fouling (`hull` %) reduces `hullF` and increases frictional drag (`1 / hullF`).
  - Blown-out sails (`mainsail` %) reduce `Cl` and increase parasitic `Cd` (sail flutter).
  - Standing rigging fatigue (`rigging` %) amplifies storm stress and nonlinear parting probability below critical health thresholds.

### 3.3 Auxiliary Outboard & Inboard Engine Propulsion (`src/sim/enginePhysics.ts`, `src/sim/physics.ts`)
- **Strict Pure-Sailing Isolation (`applyAuxiliaryEngineToSailingMotion`)**: When the engine is stopped or in neutral (`|throttle| < 4%`) and the hull has zero astern momentum, `enginePhysics.ts` passes the pure sailing solver output through **verbatim** with zero astern velocity envelope or drag changes.
- **Vessel-Matched Propulsion**: Smaller pocket cruisers carry transom-mounted **Petrol Outboards** (`Elan 19` 5 HP / 780 N, `Nordic Folkboat 25` 8 HP / 1,280 N), while larger offshore yachts carry **Inboard Diesels** (`Contessa 32` 20 HP / 2,650 N, `Rustler 36` 35 HP / 4,500 N, `Hallberg-Rassy 42` 55 HP / 6,600 N).
- **Advance-Ratio Thrust, Sternway & Rudder Flow**:
  - Evaluates smoothed idle/load RPM, propeller advance-ratio efficiency rolling off smoothly above hull pitch speed, **astern reverse thrust (`72%` bollard factor)** gated strictly to active reverse throttle with symmetric transom drag (`1.35×` astern) and clean coast-to-stop deceleration back toward `0` when shifting to Neutral/Stop.
  - Moving under motor generates **prop-wash / vectored-outboard steerability** even at zero sail headway, and reversing flips rudder turning sign authentically during sternway maneuvers.
- **Fuel & Alternator Coupling**: Deducts hourly load-scaled consumption (`fuelBurnLph`) from `electrical.fuelLiters` (auto-stalling safely if tank runs dry) and supplies RPM-scaled **alternator Watts** to recharge the 12V house battery bank.

---

## 4. Vessels, 3D Exteriors & Walk-In Cabins (`src/sim/boats.ts`, `src/three/boatBuilder.ts`, `src/three/resilientGltfLoader.ts`)

### 4.1 Five Playable Cruising Yachts
| Vessel | Length / LWL | Disp. | Auxiliary Engine | Keel & Rig | Role |
|---|---:|---:|---|---|---|
| **Elan 19** | 19 ft / 5.05 m | 950 kg | 5 HP Outboard (Petrol) | Fin-keel sloop | Nimble coastal starter; tender in squalls |
| **Nordic Folkboat 25** | 25 ft / 6.00 m | 1,950 kg | 8 HP Outboard (Petrol) | Clinker long-keel sloop | Sea-kindly classic cruiser |
| **Contessa 32** | 32 ft / 7.32 m | 4,300 kg | 20 HP Inboard Diesel | Fin-and-skeg sloop | Fastnet storm icon (`136°` AVS) |
| **Rustler 36** | 36 ft / 8.23 m | 7,600 kg | 35 HP Inboard Diesel | Encapsulated long-keel cutter | Heavy-weather bluewater cutter w/ staysail |
| **Hallberg-Rassy 42** | 42 ft / 10.35 m | 11,800 kg | 55 HP Inboard Diesel | Center-cockpit cutter + hard dodger | Long-range solar/tankage expedition flagship |

### 4.2 Four GLB Exteriors, Engine Hardware & Walk-In Cabins
- **Four User-Selectable GLB Models (`public/models/`)**:
  1. `j80-hq` — J-80 Sailboat HQ (`BoatUS Foundation`, CC BY-NC-ND 4.0, BoatUS branding preserved)
  2. `j80-lite` — J-80 Sailboat Compact (`BoatUS Foundation`, CC BY-NC-ND 4.0)
  3. `sergei-hq` — Sailboat by Sergei HQ (`Sergei`, CC BY 4.0)
  4. `sergei-lite` — Sailboat by Sergei Compact (`Sergei`, CC BY 4.0)
- **Resilient Memory Texture Loader (`resilientGltfLoader.ts`)**: All GLB files (`< 5 MB`) load through a custom texture plugin that decodes embedded `bufferView` textures directly via `createImageBitmap` / data URLs (eliminating `blob:` URL CSP failures) and caches external textures cleanly. Static model sails are stripped, hulls scale to each vessel's real `deckLengthM`, and procedural articulated **mast, boom, mainsail, jib/staysail, rudder, wheel, and self-tailing winches** attach accurately.
- **3D Outboard, Inboard Prop & Cockpit Morse Throttle (`boatBuilder.ts`)**:
  - **Outboard boats** mount a composite transom bracket, steerable `outboardPivot` turning with the helm (`0.68×` rudder angle), hinged `outboardLegPivot` that tilts up (`0.34 rad`) clear of the water when stopped and drops vertical when running, striped cowling, tiller arm, cavitation plate, skeg, and spinning 3-blade stainless prop.
  - **Inboard boats** mount an underwater prop shaft, P-bracket strut, spinning 3-blade bronze prop, and transom exhaust outlet.
  - **Every vessel** includes an interactive **cockpit Morse single-lever throttle** (`-37°..+37°` throw) with a glowing status LED (emerald in gear, amber in neutral, slate when stopped) clickable in 3D (`toggle-engine`) alongside the outboard motor itself.
- **Walk-In Procedural Interior Cabin (`proceduralCabin.ts`)**: Scaled dynamically inside each GLB hull envelope featuring teak sole, port/starboard settee berths, forward V-berths, chart table & galley, warm cabin dome light, live canvas chartplotter/repeater texture, clickable 12V DC breakers (`Nav Lights`, `Cabin Lights`, `VHF Radio`, `Instruments`, `Galley Fridge`, `Bilge Pump`), autopilot keys, and interactive cockpit controls.

---

## 5. Signal K Instruments, Camera Modes & Simple Controls (`src/sim/instrumentData.ts`, `src/components/`)

### 5.1 Signal K–Style Instrument Data Model (`src/sim/instrumentData.ts`)
- Central `MarineInstrumentData` structures live telemetry using Signal K–inspired paths (`navigation.*`, `environment.*`, `electrical.*`, `sailing`, `route`), while a live **NMEA 0183** sentence generator (`src/sim/nmea.ts`: `$GPRMC`, `$IIMWV`, `$IIDPT`) feeds the Cabin & Power bus panel.

### 5.2 Boat-Forward-Facing Canvas MFD, Simple Engine Controls & Cameras (`SailingInstrumentPanel.tsx`, `SailingHUD.tsx`)
- **Smoothed Layered HTML5 Canvas & 3D Cabin Repeater** (`6.5 s⁻¹` damping, capped `dt`):
  - **Bow-Up Wind-Steer Rose (`0°` BOW)** with Port Red / Starboard Green sectors, live boom silhouette, shaded No-Go cone, upwind tack targets (`±targetUpwindAngleDeg`), solid Amber Apparent Wind (`A`), dashed Cyan True Wind (`T`), and `065°P` / `065°S` notation (`formatRelativeWindAngle`).
  - **Bow-Up Rotating Compass**, **Attitude Horizon**, **Speed & Depth Sparklines**, and **House Bank / Solar & Alternator Dials** (dimming cleanly when the 12V Instruments breaker is open).
- **Helm, Sails & Manual Wind Controls (`Helm & Sails` & `Weather & Watch` dock tabs)**:
  - Compact engine card showing `Outboard` / `Inboard · HP`, live `RPM` & `L Petrol/Diesel`, **`Start [X]` / `Stop [X]`**, 4 gear presets (**`REV`**, **`N`**, **`50%`**, **`FULL`**), and continuous **`-100..+100` Throttle slider**.
  - Sail controls include **`Drop Main` / `Hoist Main`**, **`Furl Jib` / `Set Jib`**, reef selectors, live `(Luffing)` cue, and hold-to-steer `← Port [A]` / `Stbd [D] →` buttons.
  - **`Weather & Watch`** provides live **Wind Speed (`0–32 kt`)** and **Wind Dir (`0–355°`)** sliders with **`Locked / Auto Forecast`** persistence (`manualWindHold`) for testing calm, breeze, and heavy-weather sailing.
- **Four Camera Modes (`V` cycle or Top-Right buttons)**:
  - **`3rd Person`** chase orbit, **`Helm`** first-person cockpit, **`Cabin`** walkable interior (Companionway / Salon / Nav Station), and **`Free Cam` (`free-fly`)** with `WASD`/Arrow flight, drag look, `Space`/`E` climb, `C`/`Q` descend, `Shift` 4× boost, and scroll-wheel speed adjustment.
- **Minimizable Panel, Maritime Dock & Learning Card**: Collapsible 420 px MFD panel, 4-tab bottom dock (`Helm & Sails`, `Weather & Watch`, `Cabin & Power`, `Anchor & Tide`), Tablet Touch Helm strip, and collapsible **First Watch** lesson checklist.

---

## 6. Ocean Renderers, Vessel Motion & Visual Effects (`src/three/oceanScene.ts`, `src/three/ultraWater.ts`, `src/sim/oceanConfig.ts`)

### 6.1 Dual-Tier Ocean Architecture & Wind-Sea/Swell Split
1. **Standard Polar Spectral Ocean**: Variable-density radial polar grid (`1,550 m` radius) driven by coastal-calibrated `SPECTRAL_FIELD` (`8` fixed world-frame swells `42–68 m` + `16` boat-centered Beaufort wind-sea chop waves `3.8–38 m` rotating smoothly at `<= 0.015 rad/s`), GGX sun glint, Fresnel reflection, EMODnet bathymetry depth gradient (`uDepthMap`), and Jacobian foam.
2. **Ultra Water Ocean (WebGL2 Only, MIT `Humpalumps/Ultra-Water`)**: Unified coastal **`SPECTRAL_FIELD`** swell + wind-sea macro geometry + hull-damped multi-band JONSWAP FFT chop (`CASCADE_LENGTHS = [190, 46, 10.5, 2.0]`, `fetchKm = 34`, `swellWindSpeed = 6`) & 4-cascade LEAN slopes, fixed camera-adaptive polar resolution (`uGridScale <= 2.6`), shared `uDepthMap` coastal turquoise scattering, hull-scaled Kelvin V-wake chevrons (`6–26 m`), and dry cockpit/cabin hull exclusion.
- **World-Locked Coordinates & Startup Auto-Tier**: Aligns `uOffset` and `uRouteOriginXZ` using `CROATIA_NM_TO_WORLD_M = 1852` (Adriatic) or `PASSAGE_NM_TO_WORLD_M = 55` (Trade-Wind oceans) and Croatia's `-zNm` shore sign so wave crests never drift relative to shorelines. Runs a 16-sample startup frame-time benchmark (`24 ms` threshold) with manual override (`Auto / Standard / Ultra Water`) and optional frame-time readout.

### 6.2 Shared Wave Following, Hull Exclusion & Prop-Wash/Speed Cues
- **CPU/GPU Parity (`sampleGerstnerMotion`)**: Evaluates 5 hull footprint points against `SPECTRAL_FIELD` + `WindSeaFieldState` for heave (`±1.35 m`), wave pitch (`±0.15 rad`), and wave roll (`±0.13 rad`) plus `0.025 m` waterline clearance.
- **Wake, Prop-Wash & Weather Particles**: Stern foam wake (42 instanced sprites triggered either by hull speed above `0.6 kt` **or** active auxiliary engine in gear, flowing appropriately in forward or astern motion), dynamic bow spray droplets above `2.4 kt`, and squall rain streaks.

---

## 7. Procedural Web Audio Feedback (`src/audio/sailingAudio.ts`)
Synthesized continuously via Web Audio API (no external MP3/WAV asset dependencies):
- **Auxiliary Engine Voice (`updateEngineAudio`)**: Distinct sawtooth/triangle low-pass voice contrasting crisp higher-pitched **outboard hum** against deep low-frequency **inboard diesel rumble**, scaled smoothly by live RPM.
- **Heel Hull/Rig Creak**: Filtered resonant creak engaging past `10°` heel and scaling up to `28°` load + wind strength.
- **Sail Luffing / Flutter**: Band-passed `1250 Hz` modulated flutter noise audible whenever sails luff or fall into the no-go cone.
- **Winch Ratchet Pawls**: Crisp 3-pawl metallic click sequence (`0.11 s` debounce) triggered by both HUD sheet taps and 3D cockpit winches.
- **Coastal Proximity Atmosphere (`setCoastalProximity`)**: Subtle daylight gull calls and distant harbor bell chimes as the vessel approaches quays (`< 420 m`).
- **Wind, Wave Wash, VHF Chime, Breaker Click, Anchor Splash**: Dynamic ambient bed responsive to true wind speed, boat speed, and rain intensity, with one-click mute.

---

## 8. Economy, Guided Voyage Locker & Governance
- **Guided Voyage Locker (`ChandleryModal.tsx`, `SailingHUD.tsx`, `src/sim/physics.ts`)**: Computes passage stock requirements (`1.25×` leg ETA) across four clear categories (**Water**, **Dry/Cold Food**, **Fuel & LPG**, **Spares**), tracks chilled-vs-dry provisions separately (`2.4×` fridge-warmth spoilage on chilled stores), surfaces shortage chips, and offers a single-click **Top Up for Passage** action.
- **Charter Contracts & Fleet Upgrades**: Earn coins delivering dispatches and freight between hubs; commission or refit the 5-boat fleet; inspect/adjust custom `vesselCfg` hull & rig parameters.
- **Tuning & Attribution Discipline**:
  - Non-cited simulation/rendering/world constants are documented with validation criteria in `/TUNING_GUESSES.md`.
  - All open-source algorithms, geo datasets (OSM, EMODnet, Copernicus DEM, ESA WorldCover), bathymetry grids, shaders, textures, and 3D models are strictly attributed in `/THIRD_PARTY_NOTICES.md`.

---

## 9. Test Suite Architecture (`package.json`)
To keep rapid development feedback fast without losing end-to-end rigor, tests are split into two tiers:
- **Fast Core Suite (`npm test` / `npm run test:fast`, run on every edit)**: Executes deterministic unit, aerodynamic, hydro/polar (`polarValidation.test.ts`), auxiliary outboard/inboard engine (`enginePhysics.test.ts`), instrument, lesson, ocean-config, resilient GLTF texture decoding (`resilientGltfLoader.test.ts`), island-generation, harbor-clearance (`>= 50 m`), Guided Voyage Locker, wind-sea lag, Copernicus/WorldCover pack (`dalmatiaPack.test.ts`), Croatia anti-deadlock grounding, Skradin/Šibenik–Žirje channel triangulation (`croatiaTerrain.test.ts`), Navily Šibenik harbor details (`sibenikAnchorages.test.ts`), and 8-port Croatian coast checks (`--test-name-pattern="^(?!.*\\[heavy\\])"`).
- **Periodic Heavy Suite (`npm run test:periodic` or `npm run test:full`)**: Adds `[heavy]` multi-thousand-tick headless 100 NM passage integration soaks across all 3 realism modes (`physics.test.ts`) and full polygon-clipped 3D Dalmatian corridor triangulation, Kornati *suhozidi* wall generation, and zero-offshore-bleed vertex sweeps (`croatiaTerrain.test.ts`).


