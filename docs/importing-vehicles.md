# Importing New Vehicles

Playbook for adding a drivable car to Full of Water from raw 3D model to physics, liveries, cockpit cameras, lighting, multiplayer replication, and anti-cheat homologation. All values below reflect lessons learned integrating the baseline Porsche 911 RSR-19 (992).

---

## 1. Asset Directory & GLB Preparation

Place each vehicle's runtime assets under:

```text
public/assets/cars/<vehicle_id>/
  model.glb
  profile.json
```

Draco geometry compression is supported at runtime (`DRACOLoader` decoder served from `/draco/`).

### Coordinate Convention
- `+Z`: Forward toward the nose
- `+Y`: Up toward the roof
- `+X`: Vehicle left (a left-hand-drive cockpit eye offset uses positive `X`, e.g. `(0.35, 0.72, -0.28)` in `src/host/render/cockpit-cam.ts`)
- Physics origin: `(0, 0, 0)` is the chassis rigid body center; for the 992 GT3 RS GLB, `modelGroup.position` shifts the body by `(0, -0.305, 0.230)` (`src/host/render/car-mesh.ts`) so wheel arches align concentric with Rapier hardpoints and tires touch tarmac instead of floating or sinking.

### Required GLB Node & Material Naming
Mesh extraction, livery application, and recessed light control rely on case-insensitive substring matching (`car-mesh.ts`, `livery-system.ts`, `standard-wrap-mapper.ts`, `remote-car-rig.ts`):

| Subsystem | Required Node Name or Material Name Pattern | Behavior in Engine |
|---|---|---|
| Paintable body & aero | Node contains `paint`, `chassis_paint`, `door_paint`, `hood_paint`, `aero_parts`, `wing_flap`, or `endplate` (or material contains `paint`, `chassis_paint`, `body`) | Re-UV-mapped by `StandardWrapMapper` and bound to `paintMaterial` |
| Wing endplates / flaps | Node contains `endplate` or `wing_flap` (or material contains `weissach`) | Bound to `wingEndplateMaterial` |
| Wheels (source assemblies) | `Wheel_Node_FL`, `Wheel_Node_FR`, containing inner `Spin_Node_FL` / `Spin_Node_FR` | Cloned into 4 independent wheel rigs (`FL`, `FR`, `RL`, `RR`); `Spin_Node_*` rolls with wheel omega |
| Brake calipers | Mesh name or material contains `caliper` inside wheel node | Parented to `steerGroup` (`caliperMaterial`); steers with front wheels, never rotates with wheel spin |
| Wheel rims | Mesh name or material contains `rim` inside spin node | Bound to metallic `rimMaterial` (`roughness: 0.30`, `metalness: 0.85`) |
| Static wheel container | `Group_Dynamics` | Set `visible = false` after wheel extraction so static GLB wheels do not overlap animated wheels |
| Cabin glass | Name or material contains `glass` or `window` (and NOT `light`) | Replaced with translucent `MeshPhysicalMaterial` (`opacity: 0.20`, `transmission: 0.90`, `depthWrite: false`) |
| Recessed light covers | Exact names `headlight_glass`, `signal_front_glass`, `taillight_main_glass` (or material contains `glass_lights`) | Polycarbonate cover (`depthWrite: false`, red tint on rear) |
| Recessed light buckets | Name contains `headlight_housing` or `taillight_housing` | Matte obsidian bucket (`0x09090b`, `metalness: 0.75`, `roughness: 0.28`) |
| Front headlight LEDs | Name or material contains `headlight_emissive` or `signal_front_emissive` | Bound to `headlightLensMaterial` (toggled on `[L]` or auto-night; yellow `0xfbbf24` on Rexy, Xenon `0xe0f2fe` otherwise) |
| Rear running taillight strip | Name contains `taillight_strip_emissive` or material contains `taillight_emissive` | Bound to `taillightMaterial` (HDR emissive `1.6` idle, `1.95` braking) |
| Rear brake light LEDs | Name contains `taillight_brake_emissive`, `tailgate_brake_emissive`, or matching material | Bound to `brakeLightMaterial` (`0.25`/`0.65` idle, spikes to `3.8` on brake) |

### Automatic Sanitization (`VehicleModelAdapter.sanitizeModel`)
Stock road-car models often carry clutter that ruins cockpit sightlines or breaks motorsport branding. `sanitizeModel()` in `src/host/render/livery-system.ts` traverses the loaded GLB and removes nodes or materials matching:
- Street plates and badges: `licence`, `license`, `plate`, `tag`, `badge`, `lettering`, `emblem`, `logo`
- Exported scene junk: names starting with `hemi`, `light`, `camera`, or exact `plane`
- Stock interior wheel/column stalks: `steeringwheel`, `steeringcolumn`, `node_steering` (our cockpit renders an external motorsport wheel in `rsr-steering-wheel.ts`)

If a new GLB names an essential structural bracket `plate` (for example `floor_plate`), rename it in Blender before export or it will be stripped.

---

## 2. Caching, Wireframe Ghosts & Multiplayer Replication

### Avoid the Proxy Flash (`src/host/render/porsche-model-cache.ts`)
Fetching and Draco-decoding a multi-megabyte GLB asynchronously when `startRace()` runs leaves a visible window where the procedural `BoxGeometry` `proxyGroup` renders instead of the car.
- Load and sanitize the template once during showroom boot via a shared singleton cache (`loadPorscheTemplate()` / `clonePorscheModel()` pattern).
- Run `VehicleModelAdapter.sanitizeModel(template)` and `StandardWrapMapper.applyToModel(template)` **once on the cached template**.
- Clone the scene graph for each instance while cloning only `child.material`, keeping geometry buffers shared. Mark shared meshes (`child.userData.sharedPorscheGeometry = true` in `RemoteCarRig`) so `dispose()` never frees a GPU buffer used by another car.

### Wireframe Ghost Silhouette (`buildPorscheWireframeGroup`)
Primitive box ghosts look toy-like next to a full GLB. Extract `THREE.EdgesGeometry(child.geometry, 28)` directly from the cached template, skipping interior clutter via `WIREFRAME_SKIP_KEYWORDS`:
- `interior`, `cockpit`, `seat`, `harness`, `steering`, `mirror`, `screen`, `paddle`, `glass`, `window`, `caliper`, `disc`, `hub`

Match the exact root offset (`(0, -0.305, 0.23)`) used by the playable rig.

### Wheel Sync Without Frame Judder (`car-mesh.ts` & `remote-car-rig.ts`)
- Parent all 4 `wheelGroups` under `chassisGroup` instead of `rootGroup` and position them in chassis-local space: `wheelGroup.position.set(hp[0], hp[1] - restLength + compression, hp[2])`. Earlier code positioned wheels in world space using un-interpolated physics contact points, causing wheels to lag and detach visually during high-speed turns.
- Interpolate `compression` between `wheel.renderPrevCompression` and `wheel.suspensionCompression` using the 240 Hz accumulator `interpAlpha`.
- Replicate `steerRad[4]`, `spinRad[4]`, `compression[4]`, and `contactMask` through `RemoteCarRig` (`src/host/render/remote-car-rig.ts`) so opponent cars compress suspension and steer front wheels smoothly.

---

## 3. Livery Wraps & Standardized UV Mapping

Custom artist or procedural liveries avoid UV distortion and mirrored text by overwriting the GLB's original UVs analytically in `StandardWrapMapper.applyToModel()` (`src/host/render/standard-wrap-mapper.ts`).

### Bounding Box Calibration
`StandardWrapMapper` normalizes vertices against the body's outer envelope:
- `Z_MIN = -2.36` (rear diffuser) to `Z_MAX = 2.20` (front splitter), `Z_SPAN = 4.56`
- `Y_MIN = 0.15` (rocker sill) to `Y_MAX = 1.26` (roofline), `Y_SPAN = 1.11`
- `X_MIN = -0.95` to `X_MAX = 0.95`, `X_SPAN = 1.90`

For cars significantly longer, wider, or taller (such as an LMDh prototype or open-wheel F1 chassis), parameterize these bounds per vehicle model rather than reusing the 911 constants.

### Flat-Wrap UV Atlas Layout (`2048 x 2048`)
`StandardWrapMapper` assigns UVs by vertex normal and coordinate zone priority:
1. **Front Bumper & Grille (`z >= 1.68 && y < 0.75`):** `U in [0.60, 0.95]`, `V in [0.86, 0.99]`. Panoramic cylinder wrap across nose so bumper mouths, dive planes, and badges sit cleanly on the vertical fascia (`y < 0.15` stays under the chin).
2. **Left Flank (`|nx| >= 0.30`, `nx < 0`):** `U in [0.03, 0.97]` (`normZ`, tail on left -> nose on right), `V in [0.05, 0.43]`.
3. **Right Flank (`|nx| >= 0.30`, `nx > 0`):** `U in [0.03, 0.97]` using **`1.0 - normZ`** (nose on left -> tail on right), `V in [0.48, 0.86]`. Inverting `normZ` on the right side is mandatory so door numbers and sponsor text read left-to-right instead of mirrored.
4. **Top / Plan View (`ny >= 0.28 && y >= 0.38`):** `U in [0.05, 0.55]`, `V in [0.86, 0.99]` for hood, roof, decklid, and wing planes.
5. **Rear Bumper / Under-Sill Fallback:** `U in [0.60, 0.95]`, `V in [0.48, 0.86]`.

### Livery Material & Texture Lessons (`src/host/render/livery-system.ts`)
- Set `paintMaterial.color` to pure white (`0xffffff`) whenever attaching a `map` texture; otherwise Three.js multiplies base color against the canvas texture and muddies every decal.
- Configure `texture.anisotropy = 16`, `generateMipmaps = true`, and `ClampToEdgeWrapping` so crisp diagonal stripes and number roundels stay sharp at grazing angles.
- Use `MeshPhysicalMaterial` with `clearcoat = 1.0`, `clearcoatRoughness = 0.055` (`0.12` for matte finishes), `roughness = 0.22` (`0.35` matte), and `metalness = 0.28`.
- **Keep a headless fallback:** `LiveryGenerator.generateTexture()` checks `typeof document === 'undefined'` and returns a solid `THREE.DataTexture`. Every validation script runs in Node without DOM, so never assume `document.createElement('canvas')` exists unconditionally.

---

## 4. Physics Profile, Tire Model & Drivetrain Tuning

Add each car's baseline spec in `public/assets/cars/<id>/profile.json` and mirror it as a `VehicleCatalogEntry` in `src/common/vehicle-registry.ts`. Keep both copies synchronized on dimensions (`wheelbaseM`, `trackFrontM`, `trackRearM`) and reverse gear sign conventions.

### Chassis Rigid Body & Anti-Noclip Colliders (`src/host/physics/raycast-vehicle.ts`)
- **CCD enabled:** Call `setCcdEnabled(true)` on the chassis rigid body so 300+ km/h impacts never tunnel through barriers.
- **Damping split:** Keep `linearDamping` near zero (`0.001`) so calibrated aero `dragCdA` sets true terminal velocity. Set `angularDamping` high (`2.0`) to eliminate artificial roll/pitch ringing over track seams.
- **Axis mapping:** `CarProfile.chassis.inertiaTensor` stores `[pitch(X), roll(Z), yaw(Y)]`. Pass `(pitchInertia, yawInertia, rollInertia)` to Rapier `setAdditionalMassProperties` because Rapier's Y axis is vertical yaw and Z axis is forward roll.
- **Dual hull colliders:** Stack an upper cabin cuboid (`(0.82, 0.22, 1.98)` at `Y = 0.72`) and a full-perimeter lower splitter/sill cuboid (`(0.85, 0.18, 2.05)` at `Y = 0.35`), both with low `friction = 0.1` and `restitution = 0.0`. Clearance below `Y = 0.17 m` prevents the hull from bottoming on tarmac under >1,000 kg aero downforce while blocking nose/sill wedging under Armco rails.

### Pacejka Tire Modeling (`src/host/physics/tire-model.ts`, `raycast-vehicle.ts`)
Forces follow the Magic Formula:

$$F = D \sin\big(C \arctan(B s - E (B s - \arctan(B s)))\big)$$

where $D = \text{coef.D} \times F_z \times \text{frictionMultiplier}$.

Baseline GTE (`PORSCHE_992_RSR`) coefficients:
- **Front:** `radiusM = 0.342`, `widthM = 0.305`; Lateral `B=12.5, C=1.85, D=1.78, E=0.95`; Longitudinal `B=14.5, C=1.65, D=1.55, E=0.95`
- **Rear:** `radiusM = 0.354`, `widthM = 0.315`; Lateral `B=12.5, C=1.85, D=1.80, E=0.95`; Longitudinal `B=14.5, C=1.65, D=1.55, E=0.95`

Five non-negotiable implementation rules learned from tuning:
1. **Apply combined-slip friction ellipse AFTER torque clamps:** `RaycastVehicle` drives rear wheels around ~9% slip ratio under throttle. If `applyFrictionEllipse()` runs before clamping `fx` to `driveTorque / wheelRadius` (or caliper `brakeTorque / wheelRadius`), Pacejka thinks the tire is spending 93% of longitudinal grip and cuts ~27% of rear lateral grip in high-speed sweepers even when the engine is only producing mild power. Always call `PacejkaTireModel.computeForces(..., false)`, clamp `fx` to actual mechanical drive/brake limits, and then call `PacejkaTireModel.applyFrictionEllipse()`.
2. **Standstill denominator guards:** Clamp `max(|vx|, |rw|, 0.1)` for slip ratio and `max(|vx|, 1.0)` inside `-atan2(vy, ...)` for slip angle so cars do not vibrate or explode near `0 km/h`.
3. **Low-speed brake lock override:** Below `1.2 m/s` (`~4.3 km/h`), Pacejka slip-ratio collapse weakens braking. Clamp direct opposing caliper force `min(brakeTorque / radius, roadFriction * normalForce)` so cars hold solidly on hills and stop cleanly into Neutral/Reverse.
4. **Steer-aware ABS (`src/host/physics/assists.ts`):** When steering while braking (`steerAngleAbsRad > 0.04`), tighten front ABS target slip from `-0.16` to `-0.12` and lower minimum pressure floor from `0.45` to `0.35` so trail-braking retains front lateral bite instead of plowing straight.
5. **Consumables / Wet Grid hooks (`raycast-vehicle.ts`):** `getEffectiveWheelGripMultiplier()` handles tire compound (`slick_soft`, `slick_medium`, `slick_hard`, `wet`) and cumulative slip-work wear (`18 MJ` full tread scale), while `TrackDryingLine.evaluateWetGrip()` supplies local water depth and hydroplaning grip loss.

### Critically Damped Suspension & Contact Filter
- Target critical damping (`zeta >= 1.0`): GTE baseline runs `springNPerM = 125,000` (F) / `145,000` (R), `bumpNsPerM = 14,000` / `16,000`, `reboundNsPerM = 16,000` / `18,000`, `travelM = 0.095`, anti-roll `95,000` / `105,000 Nm/rad`.
- Never remove the contact-patch compliance filter (`lerp(w.suspensionCompression, rawCompression, 0.28)` and `suspVel` low-pass `lerp(..., 0.22)`) in `raycast-vehicle.ts`; crossing trimesh triangle edges at `250+ km/h` otherwise spikes damper forces and shakes the camera.
- Zero out artificial procedural road-bump oscillation (`bumpOffset = 0.0`); smooth tracks shouldn't shake a stiff suspension at 60 Hz.

### Aero, Steering & Drivetrain
- **Aero balance:** `dragCdA` governs top speed directly (`0.88` -> ~298 km/h, `0.28` DRS drag reduction -> ~318 km/h). Pair high `downforceClA` (`3.42` for GTE) with ~45% front aero balance (`aeroBalanceFront: 0.45`) so high-speed corners don't induce snap oversteer or terminal push.
- **Steering & assists:** Set `speedSensitivityStartKmh = 85.0` and `highSpeedLockFraction = 0.42` for smooth high-speed precision; keep `counterSteer` active only near straight steering (`|steer| < 0.15`) so counter-steer assist catches slides without fighting the player during normal cornering; keep ESP torque calibrated (`2,000–6,000 Nm`) and TC disabled under `20 km/h` for standing starts.
- **Drivetrain (`drivetrain.ts`):** Derived dynamically from `profile.transmission.ratios.length` (supports 5, 6, 8, or custom forward gears). Automatic standstill (`< 0.6 km/h`) sits in Neutral `0` unless `reverseLock` is active (grid launch holds `1st`). Manual mode exposes clutch, upshift, downshift rev-matching blip, Neutral, and Reverse.

---

## 5. Cockpit, Cameras, Lighting & Audio

- **Camera rigidity (`src/host/render/cockpit-cam.ts`):** Never apply world-space position `lerp` on the cockpit camera; at 280 km/h a lag filter pulls the eye backward into the seat headrest. Lock cockpit position to the interpolated chassis pose and keep Chase camera horizon locked to world-up `(0, 1, 0)` with speed FoV expansion (`60 -> 72 deg`). Support right-drag free look clamped within `+/- 75 deg`.
- **Clean cockpit geometry:** Remove roll-cage pipes, windshield sunstrips, steering faceplate billboard text, and low-poly arms that clip the windshield or block dash readability.
- **Lights without cockpit spill or artifacts:** Use only `SpotLight` emitters aimed outward (0 `PointLight` emitters on the chassis, so cabin trim never glows). Fix rear brake `SpotLight`s directly inside `headlightsGroup`—never spawn trailing light orbs, smoke sprites, or glowing pulses behind the vehicle.
- **Audio & Showroom Silence (`src/host/audio/engine-synth.ts`):** Register any engine sound profile in `sample-manager.ts` / `engine-synth.ts`. Ensure `audio.stopEngine()` zeroes all gains when returning to menus so idle engine hum stops outside active driving.

---

## 6. Wiring & Verification Checklist

1. Export Draco GLB to `public/assets/cars/<id>/model.glb` and author `public/assets/cars/<id>/profile.json`.
2. Add `VehicleCatalogEntry` to `src/common/vehicle-registry.ts`.
3. Update or parameterize `StandardWrapMapper` bounds (`standard-wrap-mapper.ts`) and create a model cache module if adding a distinct 3D mesh beyond the 992 GT3 RS (`porsche-model-cache.ts`).
4. Add cockpit rig configuration and eye offset in `src/host/render/cockpit/cockpit-factory.ts` and `cockpit-cam.ts`.
5. Update anti-cheat speed/power envelope expectations if the new car exceeds current `CIRCUIT_HOMOLOGATION.maxPlausibleAverageSpeedKmh` (`src/common/auth/driver-types.ts`).
6. Run validation:
   - `npx tsc --noEmit && npm run build`
   - `npm test` (binary protocol, Pacejka friction ellipse, 240 Hz Rapier acceleration/braking/reverse)
   - `npm run test:phase3` (headlights, aero/brakes, wet grip, ghost, telemetry)
   - `npm run test:keyboard` & `npm run test:driving-controls` (steering authority, ESP, manual clutch, free-look)
   - `npm run test:phase5e` (UV wrap, wheel suspension interpolation, model cache, wireframe extraction)

---

## 7. Pitfalls & Lessons Learned

| Symptom Seen During Dev | Root Cause | Solution Locked Into Code |
|---|---|---|
| Blocky colored box flashes before the Porsche appears | `CarMeshRig` started an async `GLTFLoader` download on every race start | Preload and sanitize once in `porsche-model-cache.ts`; clone synchronously with shared geometry |
| Door numbers or team names mirrored backward on the right flank | Identical `normZ` direction mapped nose-to-tail on one side and tail-to-nose on the other | Invert `1.0 - normZ` for `nx > 0` in `StandardWrapMapper.applyToModel()` |
| Car understeers/plows into walls while trail-braking or slides lose grip at high speed | Pre-clamp `applyFrictionEllipse` starved lateral force using unrealized slip; ABS locked fronts | Clamp `fx` to actual drive/brake torque first, then apply friction ellipse; use steer-aware ABS |
| Wheels detach or bounce vertically relative to the car body | Wheels placed via un-interpolated world contact coordinates instead of chassis-relative space | Parent wheels to `chassisGroup`, interpolate `renderPrevCompression -> suspensionCompression`, apply pneumatic filter |
| Cockpit camera slides backward into driver seat above 220 km/h | World-space camera position `lerp` + artificial `Math.random()` vibration | Rigidly track interpolated chassis pose with zero `lerp` or random shake |
| Floating orbs/puffs or glowing light bleed inside cabin | PointLights near cockpit and rear particle sprites under bloom | Use `SpotLight`s aimed outside the car only; remove rear particle emitters |
| Turning feels jittery sideways while straight motion looks smooth | 240 Hz physics stepped 1–2 ticks per render frame without pose interpolation; high Retina DPR dropped GPU frame rate | Interpolate chassis pos/quat between `prevChassisPos/Quat` and current; keep Chase horizon `(0,1,0)`; default High preset to `1.0x` DPR + `4x` MSAA |
