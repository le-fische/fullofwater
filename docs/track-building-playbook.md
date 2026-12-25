# 1:1 Track Building Playbook & Spa Post-Mortem

This guide records the exact workflow, coordinate conventions, real-world data pipeline, mistakes encountered, and automated gates developed while rebuilding **Circuit de Spa-Francorchamps (7.004 km, 19 turns)** to 1:1 scale in Three.js + Rapier3D. Follow this playbook whenever upgrading an existing circuit or adding a new track so the same flaws do not repeat.

---

## 1. File Map

| Stage | Files |
|---|---|
| Geospatial / LiDAR fetch | `scripts/fetch-spa-lidar.py` (adapt per regional LiDAR portal) |
| Feature calibration | `scripts/calibrate-<circuit>-features.mjs` |
| Satellite comparison | `scripts/compare-<circuit>-satellite.py` → `artifacts/aerial/satellite/*.jpg` |
| Aerial blueprint SVGs | `scripts/inspect-track-aerial.mjs` → `artifacts/aerial/*.svg.png` |
| Feature types & lookup | `src/common/circuit-features.ts` |
| Centerline & track widths | `src/host/streaming/centerline.ts`, `src/common/circuit-registry.ts` |
| Visual & collision road mesh | `src/host/streaming/track-mesh-generator.ts` |
| Web Worker streaming | `src/host/streaming/track-mesh.worker.ts`, `src/host/streaming/chunk-streamer.ts` |
| Surface physics resolver | `src/host/streaming/track-surface-resolver.ts` |
| Sculpted terrain DEM | `src/host/render/terrain.ts` |
| Pit lane, walls, infill, signs | `src/host/render/trackside-assets.ts` |
| Modular barriers, garages, Phase 2 markings | `src/host/render/modular-trackside-assets.ts` |
| Bridges & grandstands | `src/host/render/circuit-architecture.ts` |
| Ghost terrain versioning | `src/host/gameplay/ghost-car.ts`, `src/host/main.ts` |
| Automated 3D audit | `scripts/audit-track-3d.ts --circuit <id>` |
| Track realism test suite | `scripts/test-<circuit>-realism.ts` |

---

## 2. Critical Coordinate & Sign Conventions

Verify these before editing any geometry, barrier, pit, or surface file. Almost every layout bug on Spa came from mixing one of these signs.

1. **World Projection (`projectWgs84` in `src/common/circuit-registry.ts`):**
   - `+X = East`
   - `+Z = South`
   - `+Y = Up` (metric elevation above sea level)
2. **Centerline Frame (`centerline.ts` & `track-mesh-generator.ts`):**
   - `hRight = (tangent.z, 0, -tangent.x)` points to **driver-LEFT (`+b`)**.
   - **Driver-RIGHT** is **`-b`** = `(-tangent.z, 0, tangent.x)`.
3. **Feature JSON Arrays (`features.json`):**
   - `leftSurface` / `leftBarrierM` map to mesh `-b` = **driver-RIGHT**.
   - `rightSurface` / `rightBarrierM` map to mesh `+b` = **driver-LEFT**.
   - `barrierZones`, `kerbZones`, `sausageKerbs`, `astroStrips`, and `drsZones` all use **driver-perspective** `'left' | 'right' | 'both'`.
   - `hasExplicitKerbAt` and `getExplicitKerbZoneAt` translate between mesh side and driver side. Do not bypass them.
4. **Signed Cross-Slope Banking:**
   - `signedBankingRad = atan2(y_driverLeft - y_driverRight, 9.6)`
   - Positive `bankingRad` **raises driver-LEFT (`+b`)** and **lowers driver-RIGHT (`-b`)**.
   - For a driver-right offset `latDr` (`+` = driver right, `-` = driver left):
     `y = pose.position.y - Math.sin(pose.bankingRad) * latDr + crownY`
   - Outside the asphalt edge (`|latDr| > halfW`), clamp the banking projection to `halfW + 1.45 m` and flatten `crownY = 0` so verges do not shoot into the sky on banked turns.
5. **Right-Handed `SO(3)` Asset Basis (`det = +1`):**
   - Three.js `Quaternion.setFromRotationMatrix()` collapses left-handed (`det = -1`) matrices to wrong/identity yaw.
   - Always build orientation bases as `makeBasis(left, trueUp, fwd)` where `left = up × fwd` and `trueUp = fwd × left`. Assert `det > 0` in `orientationAudit`.
6. **Catch-Fence & Pit-Wall Overhang Direction:**
   - `sidesVec` points **outward** away from the track centerline.
   - Debris overhangs always angle **inward toward the track (`-sidesVec`)**, so `pit_wall_fia` overhangs over the main straight and never over pit stalls or the pit lane.

---

## 3. Five-Phase 1:1 Build Workflow

Always pause and drive each phase in-game before starting the next.

### Phase 1 — Geospatial & LiDAR Foundation
1. Pull the OSM track centerline into `tracks/<id>/osm_<id>.json` with sample `0` placed at Start/Finish heading along `+s`.
2. Replace coarse SRTM heights with **bare-earth regional LiDAR** (`0.5–1.0 m` resolution) using the region's exact metric CRS (for Spa: SPW Wallonia MNT 2021–2022 50 cm, `EPSG:3812`).
   - Sample **3 points per 5 m station**: centerline, driver-left (`-4.8 m`), and driver-right (`+4.8 m`) to measure real signed banking.
   - Apply cyclic Gaussian smoothing (`σ = 12.0 m` elevation, `σ = 18.0 m` banking) to remove raster quantization noise while preserving compression dips and crests.
   - Keep XZ-only Taubin fairing on LiDAR tracks so `Y` stays anchored to surveyed elevation.
   - Add `2.2%` parabolic drainage crown, tapered smoothly to `0` when `|bankingRad| >= 0.055 rad`.
3. Fetch bare-earth LiDAR elevations for the surrounding terrain grid (`50 m` sampled, upsampled to `25 m` `dem.json`) and for every surveyed pit roadway node (`spa_pit_lidar_50cm.csv`).
4. Extrude physical road mesh at `0.5–1.0 m` longitudinal × `12` lateral strips (`~1.0–1.2 m` wide) matching visual spline interpolation float-for-float.
5. Bump `TRACK_TERRAIN_VERSION[<id>]` in `src/host/gameplay/ghost-car.ts` whenever elevation data changes so old ghosts do not float in mid-air.

### Phase 2 — Kerbs, Markings, Special Surfaces & Satellite-Verified Runoffs
1. Generate **pixel-exact orthophoto overlays** using the exact projected metric CRS (e.g., `EPSG:3812` from `IMAGERIE/ORTHO_LAST`) **before** finalizing widths, pit curves, or runoff types.
2. Measure track width at every straight, braking zone, apex, and chicane directly off the 25 cm orthophoto and mirror the identical width function across:
   - `src/host/streaming/centerline.ts`
   - `scripts/calibrate-<id>-features.mjs`
   - `scripts/inspect-track-aerial.mjs`
   - `scripts/compare-<id>-satellite.py`
3. Trace non-parallel pit entry, pit building straight, inner islands, and pit exit directly on the orthophoto coordinate grid. Verify exact start/end points of dividing walls, blend lines, and colored runoff aprons.
4. Assign per-corner kerb styles (`flat_modern`, `low_profile`, `sawtooth_fia`, `wide_exit`, `high_sausage`) with `4.0 m` longitudinal cosine ramp-in/out and drivable collision bevels (`0.014 / 0.024 / 0.034 m`).
5. Add 3D yellow/orange FIA sausage kerbs (outside asphalt edge, `>= 1.45 m`), matte green Astroturf exit strips, banked U-shaped starting grids (primary + historic secondary if applicable), DRS detection/activation lines with matte `MeshBasicMaterial` sideboards, `16 cm` white track-limit lines, resurfacing patches, braking rubber grooves, and off-line marbles darkening.
6. Set every gravel trap, tarmac runoff, grass verge, teal triangle, and striped Belgian apron strictly from the satellite overlay.

### Phase 3 — Safety Barriers & FIA Catch Fencing
1. Assign `barrierZones` by real-world safety type:
   - `pit_wall_fia`: concrete pit wall + catch fence + timing stands + trackward angled overhang.
   - `concrete_catch_fence`: spectator zones (`3.65–3.75 m`) with 45° trackward overhang arms and tension rails.
   - `tecpro`: high-speed impact zones (`1.5 m` alternating red/white interlocking blocks + rear steel strap + Rapier cuboids).
   - `tyre_wall`: medium-speed outer zones fronted by continuous matte dark-rubber conveyor belting (`Modular_TyreWall_Belt`).
   - `armco`: straights and approaches with 3 parallel galvanized W-beam rails (`y = 0.28, 0.56, 0.86 m`) and I-beam upright posts every `4.0 m`.
2. Ground every barrier node using `sampleBankedTrackSurface()` with deepened skirts (`-0.48 m` walls/belts, `-0.25 m` Armco posts).
3. Inside `barrierBypassRanges`, resolve pit-side barrier zones via nearest `pitLane.roadwayPoints` outer edge (`+ outerApronOffsetM`) so barriers like Raidillon right-side TecPro sit on the outer wall behind colored runoff aprons instead of inside the pit exit lane.

### Phase 4 — Pit Complexes, Grandstands, Bridges & Gantries
1. Use right-handed orthogonal modular pit garages with real 3D cavities (open drive-out bays + `2.0 m` recessed closed bays) facing perpendicular to the pit lane.
2. Place Race Control tower behind the garage back wall; never inside a garage cavity or over the pit apron.
3. Strip OSM grandstand blocks that duplicate `Modular_PitBuilding` or intrude within `18 m` of the track or `10 m` of the pit roadway.
4. Only add real overhead bridges (`features.bridges`). `CircuitArchitecture.buildBridges()` automatically enforces asymmetric pit-clearance pillar placement so no pillar ever lands inside a pit lane.
5. Never put fabricated text banners on bridges or pit signs (`PIT IN`, `PIT OUT`, `RACE CONTROL`, track name banners). Use matte `MeshBasicMaterial` on all real signage (`60`, `END 60`, `DRS`, `150/100/50`) so low-angle sun never glares them unreadable.

### Phase 5 — Biome, Foliage, Shaders & Final Performance Audit
1. Extend terrain outward far enough that horizon edges never appear from cockpit or chase cameras.
2. Keep draw calls compact (`<= 60` merged meshes in `TracksideAssetsManager`) via shared materials + `mergeStaticGroupByMaterial()`.
3. Run all automated audits and inspect satellite overlays + in-game driving feel before signing off.

---

## 4. Spa-Francorchamps Post-Mortem: 14 Flaws Found & Fixed

Every item below actually broke in-game during Spa's rebuild. Check new tracks for all 14.

| # | Flaw / Symptom | Root Cause | Fix & Regression Guard |
|---|---|---|---|
| 1 | **On-track shears & sudden Banking flips across chunk seams** | `track-mesh.worker.ts` and `chunk-streamer.ts` dropped `hasSignedBanking` and `crownHeightM` during serialization, so worker-built chunks silently ran with `useSignedBank = false`. | Forward both fields in `SerializedSplinePoint`; verify exact `0.00000 m` worker parity in `test-<id>-realism.ts`. |
| 2 | **Bumpy high-speed road from raw LiDAR** | Single-pixel raster quantization noise at `5 m` spacing caused `698` vertical kinks `> 2 cm`. | Raised cyclic Gaussian smoothing to `σ = 12.0 m` (elevation) and `σ = 18.0 m` (banking); guard `hsRough === 0`, `maxJerk <= 0.07 m`, `p99 <= 0.042 m`. |
| 3 | **Vertical cliffs in terrain & trackside embankments** | Unsmoothed `minNearbyYL/R` Voronoi clamps and shrinking `trueBarrierReach` in `terrain.ts` created abrupt steps and `192` DEM terrain spills over barriers. | Use Gaussian `smoothFloorYL/R`, 9-sample `smoothMaxEmbankL/R`, per-substep interpolation, `ceilingY` clamp, 5-pass Laplacian relaxation, and tuck outer embankment skirts `-0.85 m`. Guard `0` DEM spills and `maxJump <= 0.45 m`. |
| 4 | **Floating Kemmel pit-exit white line (`+0.31 m`)** | Blend lines, `Pit_Track_Infill`, `Pit_Track_Side_Wall`, and `Pit_Teal_Runoff` used unbanked centerline `Y` instead of the banked, crowned surface height. | Anchor every track-edge point with `surfaceYAtPitOffset()`; guard `onTrackFloatCount === 0` (`<= 0.08 m`). |
| 5 | **Daylight gaps beneath modular barriers & pit outer apron** | Unbanked barrier `Y` (`0.591 m` error on banked corners), shallow `-0.12 m` skirts, and unsealed ground behind `Pit_Outer_Wall`. | Sample barrier `Y` via `sampleBankedTrackSurface()`, deepen barrier skirts to `-0.48 m`, and add `Pit_Outer_Apron_Skirt` dropping `-1.4 m` outside `Pit_Outer_Wall`. |
| 6 | **Bridge pillar standing right inside the F1 pit lane** | Fictional `6,970 m` truss bridge spanned `24 m` across a `14.5 m` track + adjacent pit lane, planting its right column inside the pit lane. | Deleted the fake bridge and added an asymmetric pit-clearance guard in `CircuitArchitecture.buildBridges()` + `0 bridge pillars inside pit lane` check in `audit-track-3d.ts`. |
| 7 | **Axis-aligned seal collider poking into Bus Stop pit entry (`+2.28 m` wall hit)** | `Pit_Outer_Wall` junction seal used an unrotated `cuboid(1.1, 1.2, 2.5)` whose `2.5 m` Z extent cut into the widened `5.5 m` entry throat. | Rotate compact `cuboid(0.45, 1.15, 0.90)` seals along wall end tangents; verify across all `341` pit stations in `audit-track-3d.ts`. |
| 8 | **Pit wall clipping inside F1 pit lane (`6975–6990 m`)** | `minLatDr` only added `0.20 m` margin past `halfW + widthM/2`, putting the pit deck inside `Pit_Track_Side_Wall` (`halfW + 1.45 m`). | Enforce `1.95 m` flush margin along the F1 pit-wall straight (`6955–290 m`). |
| 9 | **Misaligned pit garages & pitwall stands (bad yaw)** | Left-handed `buildBasis` (`det = -1`) broke `Quaternion.setFromRotationMatrix`. | Switched to right-handed `makeBasis(left, trueUp, fwd)` (`det = +1`) and automated `orientationAudit` (`garageMinDot = 1.0000`, `pitWallMinDot = 1.0000`). |
| 10 | **Flat solid-block garages & overhanging canopies** | Closed bays were solid flush boxes with canopies reaching over pit stalls. | Converted closed bays to `2.0 m` recessed cavities and open bays to `7.5 m` drive-out interiors; shrank fascia depth so zero overhangs reach pit stalls. |
| 11 | **Inaccurate gravel traps & pit curves from memory instead of photos** | Guessing runoffs put gravel on Raidillon grandstand apron and Speaker's Corner, tarmac inside Pouhon, pinched Bus Stop pit entry (`2.8 m`), and left out T15 Stavelot gravel and Raidillon's colorful right patch. | Built `scripts/compare-spa-satellite.py` pulling live `25 cm` `EPSG:3812` orthophotos (`IMAGERIE/ORTHO_LAST`), retraced every curve and width pixel-for-pixel, and added `belgianRunoffZones` + `outerApronOffsetM`. |
| 12 | **Surface resolver stuck on local window boundary** | `createTrackSurfaceResolver()` only fell back to global search when `minDistSq > 60^2`, so jumps near curved turns pinned `bestIdx` to `hintIdx ± 28` (`50 m` away) and misread Raidillon gravel as asphalt. | Fall through to global scan whenever `bestIdx` lands on either edge of the local search window. |
| 13 | **Flying old ghosts after LiDAR elevation shift** | Saved `localStorage` and cloud World Record ghosts stored pre-LiDAR SRTM `Y` values (`+14 m` above the new mesh). | Added `TRACK_TERRAIN_VERSION` (`spa_francorchamps: 2`) to purge stale local ghosts and `setElevationValidator()` (`±3.5 m`) to reject stale external ghosts. |
| 14 | **False-positive Z-fighting audit hit on shared quad edge** | A ray landing on the diagonal shared by two adjacent triangles of the same mesh reported 2 hits at identical `Y`. | Filter identical-mesh adjacent `faceIndex` hits within `1e-4 m` Y in `audit-track-3d.ts` while keeping true multi-layer Z-fighting detection active. |

---

## 5. Verification Checklist (Must All Exit 0)

Run after every track phase before asking the user to drive:

```bash
# 1. Regenerate features, aerial blueprints & satellite overlays
node scripts/calibrate-<circuit>-features.mjs
node scripts/inspect-track-aerial.mjs --circuit <circuit>
python3 scripts/compare-<circuit>-satellite.py

# 2. 3D mesh, terrain, pit, wall, bridge & collider audit
npx tsx scripts/audit-track-3d.ts --circuit <circuit>

# 3. Track realism, physics, parity & ghost-purge suite
npx tsx scripts/test-<circuit>-realism.ts

# 4. Shared systems, typecheck & production build
npx tsx scripts/test-stage2-pit-and-assets.ts
npx tsc --noEmit && npm run build
```

Required audit thresholds:
- `0` DEM terrain spills across all track and pit stations.
- `0` pit-lane Rapier drops/obstructions, `0` protrusions, `0` double-layered asphalt overlaps.
- `0` bridge pillars/abutments inside pit lane.
- `0` modular barriers encroaching inside `halfW + 1.0 m`.
- `max ΔL <= 1.35 m`, `max ΔR <= 1.35 m` per `5 m` step (smooth barrier setback curves).
- `Pit_Outer_Wall` entry/exit junction gaps `<= 0.65 m` (`0.00 m` target).
- `0` floating meshes `> 0.08 m` above banked racing asphalt.
- `0.00000 m` Web Worker vs main-thread chunk parity and `0.00000 m` chunk seams.
- `drawCalls <= 60` after `mergeStaticGroupByMaterial()`.
- All braking/DRS/pit signs use matte glare-free `MeshBasicMaterial`.
- Visually inspect all generated `artifacts/aerial/satellite/*.jpg` images via `read_file`.
