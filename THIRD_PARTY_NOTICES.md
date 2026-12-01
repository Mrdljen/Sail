# Third-Party Notices & Reference Licenses

This project ports specific algorithms and procedural ocean patterns from external repositories inspected in `/tmp/gh-refs`:

1. **Leeboard / By The Lee (`bythelee`)**
   - Source: `https://github.com/leeboardtools/bythelee`
   - License: **Apache License 2.0** (`/tmp/gh-refs/bythelee/LICENSE`)
   - Ported modules: Natural cubic spline (`CSpline`), `"Sail"` Cl/Cd/Cm tables, `ClCd.calcLiftDragMoment`, `Foil.calcLocalForce`, Delft residuary resistance & wetted-surface heel correction (`Delft.js`), ITTC-57 frictional drag & roughness spline (`Hull.js`, `Water.js`, `SailEnv.js`).

2. **Tides of Fortune (`tides-of-fortune`)**
   - Required Notice: Copyright 2026 silvestroz (https://github.com/silvestroz/tides-of-fortune)
   - License: **PolyForm Noncommercial License 1.0.0** (`https://polyformproject.org/licenses/noncommercial/1.0.0`, `/tmp/gh-refs/tides-of-fortune/LICENSE.md`)
   - Note: Use and derivative works of `tides-of-fortune` assets/patterns are licensed **for noncommercial purposes only**.
   - Ported / inspired items: Procedural tileable ocean detail normal & cellular/FBM foam textures (`src/three/proceduralTextures.ts`, ported from `src/world/ocean/textures.js`), Gerstner Jacobian foam/Fresnel/SSS ocean shader structure (`src/three/oceanScene.ts`, inspired by `src/world/ocean/waves.js` & `oceanMaterial.js`), coiled cockpit line aesthetic (`src/three/boatBuilder.ts`), and the `hullF`/`rigF` degradation pattern (`src/ships/ship.js:L158-159`) adapted with Meridian Passage's own `Cl`/extra-`Cd`/failure-risk equations.

3. **Tiller (`tiller`)**
   - Source: `https://github.com/mblode/tiller`
   - License status audited: **No open-source license file** (`package.json` declares `"private": true`; `README.md` states *"A private project, built for the joy of it. Fair winds."* — all rights reserved unless permission is granted by the author).
   - Previously ported in Steps 1–2: Trim & luff helpers (`optimalBoomAngle`, `optimalSheet`, `luffFactor`), point-of-sail thresholds, and maneuver state machine (`SAILING` / `IN_IRONS` / `TACKING` / `GYBING` / `CRASH_GYBE`) in `src/sim/foilPhysics.ts`. No new code is copied from `tiller` in subsequent steps.


## License Audit for the Latest Implementation (2026-11-27)

- By The Lee public repository identifies the root LICENSE as Apache-2.0. The latest HUD, cabin, and ocean presentation pass did not copy code from it.
- The public mblode/tiller repository lists no LICENSE file and its README describes the project as private. No Tiller source was copied for the latest pass. Earlier Tiller-inspired simulation ports remain attributed above.
- The CPU ocean sampler is an algorithm port of DRIFT's shared CPU/GPU Gerstner wave field. See the specific entry below.

## Restored Ocean Renderer, Model Assets & Cabin Presentation (2026-11-28)

1. **DRIFT (`christianpasinrey/drift`)**
   - Source: https://github.com/christianpasinrey/drift
   - License: **MIT**, Copyright 2026 Christian Pasín Rey (`LICENSE`).
   - Ported algorithm: `js/waves.js` Gerstner spectrum and CPU surface sampler, adapted in `src/sim/oceanConfig.ts`. The renderer and CPU boat sampler share the same deterministic wave field.

2. **Ultra-Water (`Humpalumps/Ultra-Water`)**
   - Source: https://github.com/Humpalumps/Ultra-Water
   - License: **MIT**, Copyright 2026 Humpalumps (`LICENSE`).
   - Adapted module: `src/three/ultraWater.ts`, with upstream file references documented in that file's header.

3. **Hash without Sine (`David Hoskins`)**
   - Source: https://www.shadertoy.com/view/4djSRW
   - License: **MIT**, as identified in `src/three/ultraWater.ts`.
   - Adapted procedural hash used by the foam texture generator in `src/three/ultraWater.ts`.

4. **J-80 Sailboat (`BoatUS Foundation`)**
   - Source: https://sketchfab.com/boatusfoundation
   - License recorded in the supplied original model metadata: **CC BY-NC-ND 4.0**.
   - Existing assets: `public/models/j-80_sailboat.glb` and `public/models/j-80_sailboat (1).glb`. Runtime orientation and scale are applied by the renderer; the asset files are unchanged.

5. **Sailboat (`Sergei` / `sergeif`)**
   - Source: https://sketchfab.com/3d-models/sailboat-76d0b1e24be14d2f9a524bfce3001aeb
   - License recorded in the supplied original model metadata: **CC BY 4.0**.
   - Existing assets: `public/models/sailboat.glb` and `public/models/sailboat (1).glb`. Runtime orientation and scale are applied by the renderer; the asset files are unchanged.

## Procedural World Generation (2026-11-28)

1. **Tides of Fortune (`silvestroz/tides-of-fortune`)**
   - Source: https://github.com/silvestroz/tides-of-fortune
   - License: **PolyForm Noncommercial License 1.0.0**. Any derivative use remains limited to noncommercial purposes under that license.
   - Approach references: `WorldShape.islandHeight` / `_spineDist` in `src/world/terrain/heightfield.js` for seeded heightfields and coast falloff; `findCoast` / `sitePort` in `src/world/terrain/siting.js` for shoreline port placement; transferable worker results in `src/world/terrain/bakeWorker.js`; near/far instanced vegetation in `src/world/terrain/vegetation.js`; and `GeoBuilder.box`, `gable`, and `buildChunks` in `src/world/towns/builder.js` for modular harbor blocks.
   - `src/world/generationAlgorithms.ts` and `src/world/IslandWorld.ts` independently implement these ideas. No Tides source code or assets are copied.

2. **Three.js `ImprovedNoise`**
   - Source: https://github.com/mrdoob/three.js/blob/dev/examples/jsm/math/ImprovedNoise.js
   - License: MIT, distributed with the project's existing Three.js dependency.
   - `src/world/generators.ts` uses the bundled noise implementation through its documented import; no Three.js source code is copied into this project.

3. **OpenStreetMap Dalmatia Coastline & Natural Earth Inland Regions**
   - OpenStreetMap Coastline Source: `https://download.geofabrik.de/europe/croatia-latest.osm.pbf` (extracted Dalmatian mainland and island coastline polygons in `src/world/croatiaCoastData.js`).
   - OpenStreetMap License: **Open Database License (ODbL) 1.0**, © OpenStreetMap contributors (`https://www.openstreetmap.org/copyright`).
   - Inland/Northern County Outlines: Natural Earth 1:10m (`https://www.naturalearthdata.com/about/terms-of-use/`, Public domain).

4. **EMODnet Digital Bathymetry (Mean 2022)**
   - Source: EMODnet Bathymetry Consortium (`https://emodnet.ec.europa.eu/en/bathymetry`), Adriatic Sea regional depth grid bundled in `src/world/croatiaBathymetryData.js`.
   - License: **Creative Commons Attribution 4.0 International (CC BY 4.0)**.
   - Attribution Note: Seabed depth soundings are integrated for gameplay depth gauges and shoal shading only; not for real-world navigation.

## Coastal & Harbor 3D Assets (2026-11-28)

1. **Kenney Pirate Kit, Nature Kit & Town Kit (`KenneyNL`)**
   - Source: `https://kenney.nl` (`https://github.com/shorepine/kenney`)
   - License: **CC0 1.0 Universal (Public Domain Dedication)**.
   - Local hosted assets in `public/assets/coastal/`:
     - `pirate/`: `lighthouse-tower.glb`, `wooden-dock.glb`, `harbor-roof.glb`, `palm-tree.glb`, `coastal-rocks.glb`, `rowboat.glb`, `barrel.glb`, `crate.glb`, `Textures/colormap.png`
     - `nature/`: `pine-tree.glb`, `oak-tree.glb`
     - `town/`: `lantern.glb`, `Textures/colormap.png`

## Dalmatia Real Elevation, Land Cover & Coastal Infrastructure (2026-12-01)

1. **Copernicus DEM GLO-30 (`ESA / Airbus`)**
   - Source: Copernicus Global Digital Elevation Model GLO-30 COG (`https://copernicus-dem-30m.s3.amazonaws.com/`).
   - License: Copernicus DEM License (free, open, attribution required: *© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved*).
   - Usage: Sampled across Dalmatia (`42.54°N–44.24°N`, `14.78°E–18.26°E`) in `src/world/dalmatiaRealData.js` and `src/world/dalmatiaPack.ts`.

2. **ESA WorldCover 10m v200 (2021)**
   - Source: `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/`
   - License: **Creative Commons Attribution 4.0 International (CC BY 4.0)**, *© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium*.
   - Usage: Tree cover, Mediterranean maquis shrubland, olive/cropland terraces, urban built-up classification, and bare karst masks in `src/world/dalmatiaRealData.js` and `src/world/croatiaTerrain.ts`.

3. **OpenStreetMap Dalmatia Coastal Features (`Geofabrik Croatia Extract`)**
   - Source: `https://download.geofabrik.de/europe/croatia-latest.osm.pbf`
   - License: **Open Database License (ODbL) 1.0**, *© OpenStreetMap contributors* (`https://www.openstreetmap.org/copyright`).
   - Usage: Coastal building footprints/heights/orientations, piers, quays, breakwaters, marinas, pebble beaches, and lighthouses bundled in `src/world/dalmatiaOsmData.js`.
