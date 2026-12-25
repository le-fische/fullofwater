# Importing New Tracks & Maps

> **1:1 Rebuild Standard:** For the full LiDAR + orthophoto satellite verification workflow, coordinate conventions, and Spa-Francorchamps post-mortem covering the 14 bugs to avoid, see [track-building-playbook.md](track-building-playbook.md).

Playbook for bringing a new real-world or custom circuit into Full of Water—covering OSM/DEM data ingestion, spline fairing, zero-bounce elevation smoothing, anti-aliased kerbs, collision partitioning, terrain sculpting, conifer foliage clearance, sectors, and anti-cheat homologation. All values reflect lessons learned across the Nürburgring Nordschleife (`20.71 km`), 24h Gesamtkurs (`25.20 km`), and GP-Strecke (`5.105 km`).

---

## 1. Track Data Acquisition & Pipeline (`scripts/track-pipeline/`, `tracks/<circuit>/`)

Surveyed circuits use OpenStreetMap polyline coordinates projected onto a shared local metric origin paired with SRTM/DGM1 elevation rasters:

- **Ingestion utilities (`scripts/track-pipeline/`):**
  - `fetch-osm.ts`: Pulls OSM raceway nodes
  - `parse-dgm1.ts`: Parses elevation rasters into `dem.json` (`{ x0, z0, step, nx, nz, h[] }`)
  - `sweep-track.ts`: Partitions track length into chunks with collision overlaps
  - `generate-track.ts`: Exports runtime `tracks/<circuit>/manifest.json` and `centerline.bin` (`60 bytes/sample`: `15 x float32` per point: `dist, pos[3], tan[3], norm[3], binorm[3], bankingRad, trackWidth`)

### Centerline Dataset Format (`osm_<circuit>.json`)
```json
{
  "name": "Circuit Display Name",
  "origin": { "lat": 50.36399, "lon": 6.96253 },
  "step": 5.0,
  "total": 20710,
  "points": [[x, y, z], ...],
  "segments": [{ "name": "Turn / Sector Name", "s": 0 }, ...]
}
```

### Mandatory Geometry Rules Before Export
1. **Start/Finish at Index `0`:** Rotate the loop so sample `0` sits squarely on the authentic Start/Finish gantry line facing forward along increasing distance `+s`.
2. **Closed Loop Continuity:** Ensure the seam between the last sample and sample `0` matches `step` (~5 m) with `0.0 m` position or height step. If two circuits share one map basin (such as Nordschleife and GP-Strecke), project both into the exact same `(lat0, lon0)` metric origin so overlapping roads, embankments, and terrain align cleanly.

---

## 2. Centerline Spline, Fairing & Banking (`src/host/streaming/centerline.ts`)

Raw 5–15 m OSM waypoints and quantized DEM elevations must be conditioned before extruding 3D meshes or Rapier colliders:

- **Zero-Shrinkage Spatial Fairing:** `NordschleifeCenterline` runs an **8-pass Taubin filter** (`lambda = 0.45`, `mu = -0.473`) over the closed loop. Do not substitute naive Laplacian averaging—Laplacian smoothing shrinks hairpin radiuses and cuts corner apexes.
- **Continuous Tangents:** Compute tangents using the 4th-order central difference (`(-pNext2 + 8*pNext - 8*pPrev + pPrev2) / 12`) to keep curvature continuous across adjacent spline segments.
- **Elevation Smoothing:** Smooth raw SRTM height noise offline with a broad Gaussian pass (`sigma = 25..60`, targeting second-derivative vertical jerk `d^2y < 0.005 m` per 5 m step). Unsmoothed DEM stairs launch cars on high-speed compressions (Fuchsröhre, Döttinger Höhe, Pflanzgarten).
- **Banking Restraint:** Set `bankingRad = 0` on normal corners. Unintended cross-camber twists on flat turns induce persistent roll wobble at 240 Hz. Enable `bankingRad > 0` strictly inside genuine banked bowls (e.g. `33.0 deg` Karussell, `22.0 deg` Mini-Karussell) with **smooth 60 m cosine bell-curve ramps** in and out—never a single-sample vertical step.

---

## 3. Track Surface, Kerbs, Barriers & Physics Colliders (`track-mesh-generator.ts`, `chunk-streamer.ts`)

Visual geometry and Rapier collision geometry intentionally diverge:

### 32-Node Visual Cross-Section vs 17-Node Collider
- **Visual mesh (`SUB_STEPS = 6`, ~0.83 m longitudinal resolution):** Extrudes 32 lateral nodes per slice using Centripetal/Hermite tangents:
  - Continuous matte competition asphalt (with darker rubberized racing grooves; **no dashed highway centerlines**)
  - Stenciled spectator chalk/paint graffiti in iconic zones (`getGraffitiColor`) and weathered concrete braking slabs (`isConcretePatchZone`)
  - 3 m bright white Start/Finish line across tarmac near `s = 0`
  - 20 cm matte white boundary lines
  - `1.25 m` FIA red/white kerbs along apexes
  - Verge runoff (`3.80 m` grass normally, widening to `5.50 m` inside `isGravelRunoff` traps)
  - 3-tier galvanized Armco steel guardrails
  - Up to `35 m` outward-sloping turf embankments welded down to `dem.json` (`getTerrainElevation`) so the ribbon never floats above valley floors
- **Voronoi Adjacent-Leg Clamp (`calcSampleBounds` in `track-mesh-generator.ts`):** When two corners run parallel within `< 105 m` (like Steilstrecke / Karussell or GP Stadium hairpins), `calcSampleBounds()` bisects the gap between opposite centerlines (`d^2 / (2 * u) - 1.2`) and enforces a `13.5 m` barrier buffer so high-side embankments never spill over onto lower adjacent tarmac.

### Flush Physics Trimesh & Tall Safety Walls (`colVertsPerSection = 17`)
- **Zero-step kerbs (`0.0 m` vertical step):** Real stepped 3D collider ridges catch stiff GT/F1 undertrays at 240 Hz and flip the car. Keep visual kerb relief in vertex shading/texture and keep the collision kerb flush with tarmac.
- **4.0 m barrier walls + 1.0 m subterranean skirt:** Extrude barrier collision walls vertically `+4.0 m` above the verge and extend the outer back skirt `-1.0 m` underground so high-speed 300+ km/h impacts never vault over the guardrail or wedge underneath.

### Eliminating Pixelated & Shimmering Kerbs (`createTrackDetailTexture` in `chunk-streamer.ts`)
- Built as a **512 x 512 mipmapped `DataTexture`** (`SRGBColorSpace`, `LinearMipmapLinearFilter`, **`anisotropy = 16`**), wrapping longitudinally (`RepeatWrapping`, `repeat.set(1, 2.5)` paired with `u, dist * 0.2` UVs = exact `2.0 m` cycle for 1.0 m crimson + 1.0 m white kerb blocks).
- Edges use 4-texel `smoothstep` transitions instead of binary modulo steps (`floor(dist) % 2`), eliminating edge stair-stepping and temporal shimmer on white edge lines and kerbs.
- **Suppress kerbs on straights (`hasCornerKerb`):** Keep kerbs active only where `|turnRate| >= 0.0035` (`>= 0.0018` in named corner landmarks) or `|bankingRad| >= 0.035`. On straights, `TrackMeshGenerator` remaps kerb UVs (`uKerbLeft = 0.22..0.23`, `uKerbRight = 0.77..0.78`) cleanly onto grass verge so straightaways show asphalt + white line + turf without pixelated roadside dashes.

---

## 4. Chunk Streaming & Floating Origin (`sweep-track.ts`, `chunk-streamer.ts`, `floating-origin.ts`)

1. **100 m Collision Overlaps:** Partition tracks into ~1.8–2.2 km chunks, each padded by **`collisionOverlapSamples = 25`** (`~100–125 m`). Without chunk overlaps, tires crossing a seam lose ground contact for one 240 Hz tick or snag triangle edges.
2. **Persistent `chunkCache` (`[K-1, K, K+1]` Active Window):** Pre-build or cache `Map<number, ActiveChunk>` entries and swap visibility + `collider.setEnabled(true/false)` in `< 0.05 ms` instead of synchronously destroying and regenerating trimesh BVHs mid-lap. Synchronous mid-lap chunk construction causes 80–150 ms frame hitches at `300+ km/h`.
3. **Floating Origin Shift (`FloatingOriginManager`):** Tracks > 2 km exceed float32 vertex precision in WebGL/physics shaders if coordinates stay far from `(0, 0, 0)`. Shift scene, rigid body, ghost, and streamed chunks whenever distance from origin exceeds `1,200 m`.

---

## 5. Terrain Sculpting, Forest Foliage & Lighting (`terrain.ts`, `forest-foliage.ts`, `atmospheric-fog.ts`, `sky-ibl.ts`)

### Zero-Noclip DEM Sculpting (`EifelTerrain` in `terrain.ts`)
Any circuit sharing `EifelTerrain` must be registered inside `buildTerrainMesh()` (`addTrackData(...)` calls):
- Builds a `45 m` spatial hash grid across **every active track layout** sharing the terrain (`nordData`, `gpData`, `h24Data`).
- Clamps DEM terrain vertices within `52 m` of any centerline strictly to `<= minNearbyTrackY - 3.5 m`, transitioning smoothly via Hermite smoothstep out to `90 m`.
- Stadium bowls or multi-branch intersections (e.g. Mercedes-Arena / GP infield) need basin-wide clearing below track level (`-4.5 m`) so inner islands never poke through asphalt or kerbs.
- World-space tri-planar micro-grain and steep cliff strata (`ny < 0.90`) are injected into the terrain fragment shader so 24,000+ triangles never look like untextured plastic hills.

### Light 6-Triangle Crossed Conifers & Strict Clearance (`ForestFoliage` in `forest-foliage.ts`)
- **Sprite atlas geometry:** Replace heavy 3D cone trees with 6-triangle crossed alpha-tested cards (`alphaTest: 0.45`, `roughness: 0.92`, `anisotropy: 16`) indexing a **1024 x 512 4-variant RGBA `DataTexture` atlas** via per-instance attribute `aTreeVariant` (`0..3`). Bake dark AO into the bottom 20% of the card texture and behind the Armco embankments (`embAo`) so trees anchor cleanly without expensive dynamic shadow casting (`castShadow = false`).
- **Mountain sectors:** Populate up to `3,600` instanced mountain trees across `3 x 3` frustum-culled grid sectors with a valley altitude floor around `240 m` (earlier higher thresholds left low valleys bald).
- **Roadside & Pit-Apron Tree Clearances:**
  - Always enforce `minClearance = 6.5 + canopyRadius` (`3.5 * widthScale`) against `TrackSpatialGrid.isNearAnyTrackSegment(...)` across all loop indices—including opposite switchback legs (`idxDiff >= 32`).
  - Push inner Tier-1 roadside trees safely outside the Armco + canopy radius and push right-side Start/Finish pit-apron trees out `>= 22.5 m` (or skip inside known paddock/grandstand bounding boxes such as `onGpPaddockRight`).
  - **Capacity scaling bug to avoid:** Size `InstancedMesh` buffer capacity dynamically as `Math.max(920, Math.ceil(sampleCount * 2.6))`. A fixed 900-tree cap silently truncated foliage partway through long 24h chunks, leaving empty strips. Verify Chunk 0 (Start/Finish) specifically (`npm run test:phase5d`).

### Skybox, Ambient Contrast & Shared Fog (`sky-ibl.ts`, `atmospheric-fog.ts`, `environment-manager.ts`)
- Never use uncalibrated `THREE.Sky` settings with high-exposure bloom—those wash the skybox pure white and create a glowing smear down asphalt lanes. Keep sky/ground ambient luminance within `[0.04, 0.92]`.
- Route terrain, track chunks, foliage, stadium props, and trackside bridges through shared `applyEifelAtmosphericFog()` shaders so altitude attenuation and forward sun scattering match across every surface across all 8 `[Q]` / `[E]` `EIFEL_SCENE_PRESETS`.

---

## 6. Wiring a New Circuit into the Codebase

Complete file checklist when registering a new circuit ID (e.g. `spa`):

1. **Enum (`src/common/types.ts`):** Add member to `TrackMode` (e.g. `SPA = 'spa'`).
2. **Centerline & Landmarks (`src/host/streaming/centerline.ts`, `landmarks.ts`):** Import `osm_<circuit>.json`, add `case TrackMode.SPA` in `NordschleifeCenterline`, and add landmark distances.
3. **Chunk Manifest / Sweeper (`scripts/track-pipeline/sweep-track.ts`):** Ensure `TrackSweeper` computes chunk ranges for arbitrary total sample counts (`chunkStreamer.ts` passes `samples` length dynamically or via track manifest).
4. **Terrain & Surface Zones (`src/host/render/terrain.ts`, `track-mesh-generator.ts`, `forest-foliage.ts`):**
   - Feed the new track's `points` into `EifelTerrain` `addTrackData()` (or supply a dedicated basin `dem.json` per circuit if outside the Eifel basin).
   - Add circuit gravel traps, concrete zones, pit-lane exclusion zones, and paddock stadium exclusions where applicable.
5. **Sector Splits (`src/common/track-sectors.ts`):**
   - Add layout (`totalLengthM` + contiguous `sectors` with `startDistanceM` / `endDistanceM`) to `TRACK_SECTOR_LAYOUTS` and map aliases in `normalizeTrackMode()`.
   - Bump `SECTOR_LAYOUT_VERSION` if modifying existing circuit sector counts so persisted v1/v2 personal records migrate cleanly.
6. **Anti-Cheat Homologation (`src/common/auth/driver-types.ts`):** Add entry in `CIRCUIT_HOMOLOGATION` with `minPlausibleLapTimeMs`, `maxPlausibleAverageSpeedKmh`, and `sectorCount: getTrackSectorCount(...)`.
7. **Race Start, Qualifying Run-Up & Trackside Props (`race-start.ts`, `stadium-assets.ts`, `trackside-assets.ts`, `main.ts`):**
   - Verify flying-lap qualifying/Time-Trial spawn (`usesFlyingLapStart(mode)`) places the car cleanly `~450–800 m` before `s = 0` facing forward at rolling speed without clipping barriers.
   - Place the overhead start gantry at sample `0` (`raceDirector.setGantryTransform(sp0.position, sp0.tangent)`) and wire any custom pit buildings/bridges.
8. **Menu & Leaderboard UI (`src/host/ui/main-menu.ts`, `leaderboard-modal.ts`, `host/main.ts`):**
   - Add entry to `TRACK_TILES` (`id`, `name`, `meta` length string) and leaderboard selector options.
   - Minimap radar (`hud.ts`) computes world bounding boxes automatically once `hud.setTrackCenterline(centerline.samples)` is called.

### Verification Commands
- `npm run test:phase2` (centerline spline, banking, 100 m chunk overlaps, projection speed `< 50 us`, floating origin, Rapier chunk swap, lap timer)
- `npm run test:track-sectors` (sector count alignment, anti-cheat bounds, legacy record migration)
- `npm run test:phase5d` (`0` encroaching track/pit trees across all chunks, Chunk 0 foliage coverage, scene preset sync)
- `npm run test:phase5e` (4-variant conifer atlas, mountain tree population, fog presets)
- `npm run test:paddock` (qualifying run-up spawn geometry & rolling speed)
- `npm run build`

---

## 7. Pitfalls & Lessons Learned

| Symptom Seen During Dev | Root Cause | Solution Locked Into Code |
|---|---|---|
| Skybox turns pure white; road has glowing white bloom smear on left lane | Uncalibrated `THREE.Sky` intensity + `UnrealBloomPass` below threshold + bright barrier/asphalt albedo | Custom calibrated sky+cloud dome shader (`[0.04, 0.92]` luminance); half-res bloom; darker weathered asphalt/Armco |
| Pixelated, shimmering kerbs and boundary lines in distance and rear-view mirror | Step-modulo kerbs (`floor(dist) % 2`) + disabled MSAA + `near/far` mirror resolution | `512 x 512` mipmapped `DataTexture` (`anisotropy = 16`, smoothstep edges), `4x` WebGL2 MSAA, `1024 x 512` MSAA mirror, straight kerb UV remap |
| Severe 80–150 ms frame hitch at 300 km/h every ~1.8 km | Synchronous trimesh geometry build & Rapier BVH compilation when crossing chunk boundaries | Persistent `chunkCache` toggling mesh visibility and `collider.setEnabled()` in `< 0.05 ms` |
| Car clips/launches at hairpin seams or adjacent hills poke through asphalt | Embankments spanning `35 m` into neighboring lower switchbacks; DEM taller than track roadbed | Voronoi bisector + `13.5 m` barrier clamp in `calcSampleBounds()`, plus spatial hash DEM carving `3.5–4.5 m` below all tracks |
| Trees spawning inside track ribbon, pit apron, or missing halfway through `24h` chunks | Fixed 900-tree buffer truncation, high valley threshold (`300+ m`), missing canopy radius & pit apron clearance | Scaled `InstancedMesh` buffer `ceil(sampleCount * 2.6)`, `canopyRadius + 6.5 m` spatial grid check, `>= 22.5 m` pit apron margin, `240 m` valley floor |
| Cornering feels choppy/wobbly or Karussell flips cars | Cross-camber twist baked into standard turns; single-step Karussell banking cliff; 3D kerb ridges | Zero banking on flat turns (`bankingRad = 0`), 60 m cosine banking ramp in bowls, `0.0 m` flush collision kerbs |
