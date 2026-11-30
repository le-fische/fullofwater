# Implementation Plan & Agent Prompts: Full of Water

Living technical roadmap and operational instructions for autonomous coding subagents.
Companion documents: [idea.md](idea.md) (Design Doc) and [spec.md](spec.md) (Engineering Specification).

---

## 1. System Architecture & Repository Layout

```
racing-game/
├── package.json
├── tsconfig.json
├── vite.config.ts                     # HTTPS configuration via mkcert
├── certs/                             # Local SSL certificates for LAN testing
│   ├── rootCA.pem
│   ├── dev-cert.pem
│   └── dev-key.pem
├── public/
│   ├── assets/
│   │   ├── cars/
│   │   │   └── porsche_992_rsr/
│   │   │       ├── profile.json       # Vehicle physics parameters
│   │   │       └── cockpit.glb        # Low-poly cockpit & rotating wheel
│   │   └── textures/
│   │       └── asphalt_grid.png
├── src/
│   ├── common/
│   │   ├── protocol.ts                # Binary WebSocket packet layout & constants
│   │   ├── math.ts                    # Clamping, lerp, One Euro filter
│   │   └── types.ts                   # Vehicle telemetry & environment state
│   ├── host/                          # Main Monitor (Mac M4 Pro) Application
│   │   ├── index.html
│   │   ├── main.ts                    # Orchestrator & main loop
│   │   ├── net/
│   │   │   └── host-server.ts         # WebSocket server connector / message parser
│   │   ├── physics/
│   │   │   ├── world.ts               # Rapier 3D world wrapper
│   │   │   ├── raycast-vehicle.ts     # 4-wheel raycast suspension & chassis
│   │   │   ├── tire-model.ts          # Pacejka Magic Formula slip calculations
│   │   │   ├── drivetrain.ts          # Torque curve, automatic sequential gearbox
│   │   │   ├── aero.ts                # Downforce & drag forces
│   │   │   └── assists.ts             # TC, ABS, counter-steer, input ramps
│   │   ├── render/
│   │   │   ├── stage.ts               # Three.js scene, WebGL2/WebGPU renderer
│   │   │   ├── cockpit-cam.ts         # Driver-eye camera with inertial g-force roll
│   │   │   ├── arena.ts               # Phase 1 flat skidpad & marker meshes
│   │   │   └── hud.ts                 # Speedometer, gear, FPS, latency overlay
│   │   └── audio/
│   │       └── engine-synth.ts        # Web Audio API real-time flat-6 synthesis
│   └── controller/                    # iPhone Mobile Controller Application
│       ├── index.html
│       ├── controller.ts              # iPhone touch & gyro lifecycle
│       ├── sensors/
│       │   ├── orientation.ts         # In-plane gravity extraction (no Euler flip)
│       │   └── filter.ts              # Complementary sensor fusion + One Euro filter
│       └── ui/
│           ├── touch-zones.ts         # Split-screen throttle / brake detector
│           └── dash-display.ts        # Minimalist AMOLED gear indicator & RPM bar
└── scripts/
    ├── generate-certs.sh              # mkcert setup script for Mac & iPhone
    └── track-pipeline/                # Phase 2 Nordschleife generation scripts
        ├── fetch-osm.ts
        ├── parse-dgm1.ts
        └── sweep-track.ts
```

---

## 2. Phase 1: MVP Proof of Concept (Flat Skidpad)

### Objective
Prove end-to-end responsiveness and drivability on a flat skidpad:
1. iPhone connects to the Mac via local HTTPS/WebSocket with $<15\text{ ms}$ transport latency.
2. Steering is controlled smoothly by tilting the iPhone without flipping near vertical.
3. Split-screen touch gives responsive, ramped throttle and braking.
4. Porsche 992 RSR-19 vehicle physics accelerates, drifts predictably, brakes straight (ABS), and handles weight transfer.
5. Cockpit camera renders at stable 60–120 FPS on Mac M4 Pro with a rotating steering wheel.
6. Real-time synthesized flat-six audio reacts to throttle load and gearshifts.

### Task Breakdown & Validation Steps

#### Step 1.1: Local HTTPS & Binary Protocol
- Setup Vite with `vite-plugin-basic-ssl` or local `mkcert` certificate.
- Implement `src/common/protocol.ts` using packed `ArrayBuffer` payloads:
  - Phone $\to$ Host: 8 bytes (`seq`, `steer: i16`, `throttle: u8`, `brake: u8`, `buttons: u8`).
  - Host $\to$ Phone: 6 bytes (`rpmRatio: u8`, `gear: i8`, `speedKmh: u16`, `flags: u8`).
- **Validation:** Open `https://<ip>:5173/controller` on iPhone Safari. Confirm WebSocket opens and packets transfer continuously at 60 Hz with average RTT $\le 10\text{ ms}$.

#### Step 1.2: iPhone Motion Sensor & Touch Engine
- Implement `src/controller/sensors/orientation.ts`:
  - Request permission via user gesture (`DeviceMotionEvent.requestPermission`).
  - Extract $g_x, g_y$ from `accelerationIncludingGravity` based on landscape orientation.
  - Calculate steering angle $\theta = \operatorname{atan2}(g_x, g_y)$.
  - Fuse with gyro Z-rate via complementary filter: $\theta_{\text{fused}} = 0.96 \cdot (\theta + \omega_z \cdot dt) + 0.04 \cdot \theta_{\text{grav}}$.
  - Run through One Euro filter to eliminate jitter on straights.
- Implement `src/controller/ui/touch-zones.ts`:
  - Left half `touchstart`: brake = 1.
  - Right half `touchstart`: throttle = 1.
  - `touchend`: reset corresponding input to 0.
- **Validation:** Tilt iPhone past $90^\circ$ vertical and rotate around all axes. Ensure output value remains bounded in $[-1.0, 1.0]$ with no jump or sign inversion.

#### Step 1.3: Vehicle Physics Core (Rapier 3D)
- Load `@dimforge/rapier3d-compat` running on a fixed 240 Hz timestep ($dt = 4.166\text{ ms}$).
- Implement 4-wheel raycasting downward from chassis coordinates:
  - Calculate spring deflection and damping force.
  - Compute longitudinal slip ratio $\kappa = \frac{r\omega - v_x}{\max(r\omega, v_x)}$ and lateral slip angle $\alpha = -\arctan\left(\frac{v_y}{|v_x|}\right)$.
  - Evaluate Pacejka Magic Formula for lateral force $F_y$ and longitudinal force $F_x$.
  - Apply aerodynamic downforce $F_{\text{down}} = \frac{1}{2} \rho v^2 C_l A$ and drag $F_{\text{drag}} = \frac{1}{2} \rho v^2 C_d A$.
  - Implement assists: throttle ramp ($0 \to 100\%$ in $180\text{ ms}$), brake ramp ($120\text{ ms}$), traction control (cuts torque when $\kappa > 0.15$), and ABS.
- **Validation:** Keyboard fallback (WASD) and phone controller can drive the chassis. Accelerating from standstill reaches $100\text{ km/h}$ in $\approx 3.2\text{ s}$. Heavy braking comes to a straight stop without spinning.

#### Step 1.4: Cockpit Camera & Visual Stage
- Build Three.js scene targeting 4K60 / 120Hz.
- Construct flat skidpad arena ($400\text{ m} \times 400\text{ m}$) with asphalt grid material, $300\text{ m}$ acceleration lane, and slalom cones.
- Create procedural/low-poly cockpit:
  - Carbon roll-cage A-pillars and windshield rim.
  - Race steering wheel positioned at driver eye level that rotates proportionally to input steering angle.
- Attach camera to driver eye position (`[0.36, 0.96, -0.22]`) with dynamic tilt:
  - Pitch back on acceleration, forward on braking.
  - Roll opposite to chassis lateral acceleration to simulate head posture.
- **Validation:** Camera moves smoothly with vehicle dynamics. Rotating phone turns the in-game steering wheel in real time. Frame rate is locked at 60 FPS (or 120 FPS on ProMotion).

#### Step 1.5: Flat-6 Audio Synthesis
- Implement `src/host/audio/engine-synth.ts` with Web Audio API.
- Base frequency: $f = \frac{\text{RPM} \times 3}{60}\text{ Hz}$ routed through waveshaping distortion for exhaust rasp.
- Tire squeal: bandpass-filtered noise gain linked to tire slip angle.
- Upshift pause: $45\text{ ms}$ gain mute on gear shift.
- **Validation:** Audio tone smoothly scales from idle ($1600\text{ RPM}$) to redline ($9000\text{ RPM}$), with distinct pitch drops during automatic gear shifts.

---

## 3. Phase 2: Dedicated Nürburgring Nordschleife

### Objective
Transition the physics engine and renderer from the flat proving ground to the full, topologically verified 20.8 km Nürburgring Nordschleife, complete with procedural cross-section sweeping, dynamic 3-chunk window streaming, Rapier 3D trimesh collision swapping, floating origin management, and accurate start/finish lap timing.

---

### Step-by-Step Architecture & Deliverables

#### Step 2.1: Topographical Centerline Spline & Landmark Definitions
- **Files:** `src/host/streaming/landmarks.ts`, `src/host/streaming/centerline.ts`
- **Specification:**
  - $20,832\text{ m}$ total closed loop with $5,208$ equidistant samples ($4.0\text{ m}$ sample spacing).
  - Rotation-minimizing parallel transport frame ($T, N, B$) computed along the 3D curve to eliminate unwanted axial twist.
  - Realistic Eifel topography matching verified benchmarks:
    - High point: $621.4\text{ m}$ (Hohe Acht & T13)
    - Low point: $319.9\text{ m}$ (Breidscheid bridge)
    - Total vertical elevation drop: $301.5\text{ m}$
  - Landmark specific cambers and bankings:
    - Caracciola-Karussell: $33.0^\circ$ banking with concrete slab surface
    - Kleines Karussell: $18.0^\circ$ banking
    - Fuchsröhre compression: $6.0^\circ$ banking, $420\text{ m}$ elevation
    - Flugplatz crest: $574\text{ m}$ elevation
- **Validation:** `NordschleifeCenterline` instantiates in $< 15\text{ ms}$, yields continuous curvature with no zero-length vectors, and exhibits exact vertical drop $\ge 300\text{ m}$.

#### Step 2.2: 11-Chunk Partitioning & Procedural Cross-Section Extruder
- **Files:** `scripts/track-pipeline/sweep-track.ts`, `src/host/streaming/track-mesh-generator.ts`
- **Specification:**
  - 11 sequential chunks ($\approx 1.89\text{ km}$ span per chunk).
  - Visual mesh generation (`BufferGeometry`):
    - $8.0\text{ m} \dots 10.0\text{ m}$ asphalt road ribbon with center crown.
    - $1.2\text{ m}$ alternating red/white stepped kerbs on corner apexes.
    - $3.5\text{ m}$ grass verges flanking the track.
    - Continuous $0.85\text{ m}$ high corrugated Armco steel crash barriers.
    - Concrete slab texture coordinate mapping across the Karussell bowl.
  - Collision mesh generation (`Float32Array` vertices, `Uint32Array` indices):
    - $100\text{ m}$ forward and backward collision overlap ($\pm 25$ samples at $4\text{ m}$ spacing) to prevent vehicle tunneling at chunk boundaries.
- **Validation:** Generated trimeshes match vertex buffer constraints and produce clean face normals facing upward and inward.

#### Step 2.3: Active 3-Chunk Window Streamer
- **Files:** `src/host/streaming/chunk-streamer.ts`
- **Specification:**
  - Dynamic chunk manager keeping strictly 3 chunks in memory: $[K-1, K, K+1]$, where $K = \lfloor s / L_{\text{chunk}} \rfloor \pmod{11}$.
  - As the car traverses the circuit:
    - Trailing chunk ($K-2$) is cleanly unloaded: Three.js geometry buffers disposed (`geometry.dispose()`) and Rapier collision body removed (`world.removeCollider`).
    - Leading chunk ($K+2$) is instantiated asynchronously.
  - Memory ceiling remains $< 500\text{ MB}$, eliminating browser tab crashes on long multi-lap sessions.
- **Validation:** Simulated lap at $250\text{ km/h}$ completes all 11 chunk transitions with zero memory growth and no dropped frames.

#### Step 2.4: Floating Origin Precision Guard
- **Files:** `src/host/streaming/floating-origin.ts`
- **Specification:**
  - Maintains global offset $O = (O_x, O_y, O_z)$.
  - Triggers recentering whenever vehicle horizontal distance from current local origin exceeds $1,200\text{ m}$.
  - Re-anchors Three.js scene objects and Rapier physics bodies so active local coordinates remain bounded within $[-1,500\text{ m}, +1,500\text{ m}]$.
- **Validation:** Zero vertex jitter or z-fighting during high-speed runs on the $2.1\text{ km}$ Döttinger Höhe straight.

#### Step 2.5: High-Speed Centerline Projection & Lap Timing Engine
- **Files:** `src/host/streaming/lap-timer.ts`
- **Specification:**
  - Localized window search projects 3D car coordinates onto the spline in $3.8\mu\text{s}$ per query ($< 50\mu\text{s}$ budget at 60 Hz).
  - Calculates track progress ratio, distance from centerline, and off-track status (beyond kerbs $+ 2.0\text{ m}$).
  - Start/Finish line gate at Antoniusbuche / T13 ($s = 0\text{ m} \leftrightarrow 20,832\text{ m}$).
  - Anti-cheat logic requires valid mid-lap checkpoint pass (Breidscheid at $\approx 10,000\text{ m}$) before accepting finish line trigger.
  - Invalidates lap upon off-track excursion while tracking current, last, and session best lap times.
- **Validation:** Verified lap trigger at finish line; prevents cheat laps or reverse direction triggers.

#### Step 2.6: CLI Tooling & Automated Test Suite
- **Commands:**
  - `npm run generate:track`: CLI script (`scripts/track-pipeline/generate-track.ts`) generating `tracks/nordschleife/manifest.json` and binary `tracks/nordschleife/centerline.bin`.
  - `npm run test:phase2`: Automated test suite (`scripts/test-phase2.ts`) verifying all 7 subsystem gates.

---

## 4. Phase 3: Advanced Motorsport Systems (Paused & Merged into Phase 5)

> **Status:** Paused per user directive. Core vehicle physical simulation systems (tyre degradation, dynamic fuel depletion, thermal brake efficiency) are directly merged into Phase 5: Nürburgring & Simulation Realism.

---

## 5. Phase 5: Nürburgring & Simulation Realism (Assetto Corsa Competizione Level) (Completed & Validated)

### Objective
Elevate the Nürburgring circuit and Porsche 911 RSR simulation to Assetto Corsa Competizione (ACC) standards of visual fidelity, trackside atmosphere, and physical authenticity.

### Step-by-Step Architecture & Deliverables
#### Step 5.1: Topographical Elevation Recalibration & Vertical Dynamics
- Ingest and un-flatten authentic surveyed elevation profile in `tracks/nordschleife/` with genuine $306.8\text{ m}$ vertical drop (Breidscheid $320.0\text{ m}$ to Hohe Acht $626.8\text{ m}$).
- Restore sustained $11.7\%$ Fuchsröhre plunge with massive vertical G-compression at the valley trough, climbing up to Adenauer Forst.
- Restore continuous $300\text{ m}$ Bergwerk mountain climb and authentic banking (33.0° Karussell bowl, 22.0° Kleines Karussell).
- Calibrate vertical spline curvature at Flugplatz and Pflanzgarten to produce authentic chassis unweighting without raycast contact loss.

#### Step 5.2: Multi-Layer Dense Forest Immersion & Roadside Canopy Engine
- Enhance `ForestFoliage` in `src/host/render/` to generate dense multi-layer forest walls lining both sides of the circuit:
  - Layer 1: Roadside shrubs, grass tufts, and young spruce behind Armco ($5.5\text{ m} \dots 10.0\text{ m}$).
  - Layer 2: Mature Scots pine, Norway spruce, and European beech trees ($10.0\text{ m} \dots 28.0\text{ m}$) with foliage canopies overhanging track edges.
  - Layer 3: Mountain forest backdrop extending $28.0\text{ m} \dots 75.0\text{ m}$ up mountain ridges.
- Global 2D spatial clearance hash grid strictly enforcing $|d_{\text{lateral}}| \ge w_{\text{track}} / 2 + 5.5\text{ m}$ clearance from all track segments, eliminating loop bleed-through.
- GPU instancing via `THREE.InstancedMesh` with distance-based cross-quad billboard LODs beyond $150\text{ m}$ maintaining locked 60–120 FPS on Apple M4 Pro hardware.

#### Step 5.3: Trackside Asset Expansion (Catch Fencing, Red/White Barriers & Sponsor Bridges)
- Construct FIA debris catch fences: $2.5\text{ m}$ steel vertical support stanchions supporting dark steel wire mesh safety cages mounted directly atop Armco barriers.
- Place red-and-white striped tire barriers and Tecpro energy-absorbing blocks at acute-angle runoff zones (Aremberg, Adenauer Forst, Wehrseifen, Brünnchen, Hohenrain).
- Ingest overhead sponsor bridges: Bilstein Bridge at Döttinger Höhe ($s \approx 19,200\text{ m}$), Audi, Yokohama, and Dunlop overhead bridges on Grand Prix straight and Nordschleife approaches.

#### Step 5.4: Thickened Safety Barriers & Continuous Collision Detection (CCD)
- Extrude barrier colliders as continuous 3D collision volumes with minimum depth $t \ge 0.50\text{ m}$ behind the Armco face.
- Enable Continuous Collision Detection on the Rapier chassis rigid body:
  ```typescript
  bodyDesc.setCcdEnabled(true);
  ```
- Swept-sphere time-of-impact (TOI) calculations eliminate barrier noclipping and tunneling on high-speed ($300+\text{ km/h}$) impacts.

#### Step 5.5: Authentic Dedicated Drivable Pit Lane, Pit Wall Divider & Pit Box Architecture
- Construct physically dedicated pit lane geometry running parallel to Start-Ziel straight, partitioned by continuous concrete pit wall ($h = 1.05\text{ m}, w = 0.45\text{ m}$) with safety fencing and team pit perches.
- Distinct angled deceleration entry lane with painted chevrons, $7.5\text{ m}$ concrete pit apron, 10+ marked team pit stalls ($6.5\text{ m} \times 3.2\text{ m}$) with overhead fuel/air lollipop gantries, and acceleration exit blend lane.
- Automated $60\text{ km/h}$ pit speed limiter trigger volume with controller/HUD toggle (`[L]`), staccato engine cut audio, and stationary pit service timer.

#### Step 5.6: HUD Radar & Flag Cleanup
- Remove broken placeholder yellow flag triggers and flashing sector warnings from HUD.
- Remove synthetic moving AI competitor dots from HUD radar and cockpit micro-radar.
- Strictly retain player's own personal best ghost car blip/silhouette on radar during timed hotlaps.

#### Step 5.7: Full Vehicle Physical Realism (Assetto Corsa Standard)
- Slip-energy tyre wear model in `RaycastVehicle.ts` reducing peak Pacejka friction coefficient $D$ progressively over laps:
  $$D(t) = D_{\text{fresh}} \cdot \left(1.0 - k_{\text{wear}} \cdot \frac{E_{\text{accum}}}{E_{\max}}\right)$$
- Dynamic fuel mass depletion: fuel burn rate ($\sim 0.75\text{ L/min}$) depleting a $60.0\text{ L}$ tank ($0.75\text{ kg/L}$), reducing total vehicle mass and shifting weight balance over endurance stints.
- Dynamic brake thermal efficiency in `brakes.ts`: cold bite ($<200^\circ\text{C}$, $\mu = 0.32$), optimal thermal friction window ($350\text{–}650^\circ\text{C}$, $\mu = 0.44$), and thermal brake fade above $750^\circ\text{C}$ degrading pad friction down to $\mu = 0.19$ at $1,100^\circ\text{C}$.

#### Step 5.8: Visual & Atmospheric Lighting Realism
- Tone down rear taillights and brake lights to realistic diffuse red glow (`emissiveIntensity = 1.8`) with localized pavement bounce and zero unnatural forward/global light spill.
- Physically based sunset and dawn atmospheric scattering (Rayleigh and Mie scattering) with golden hour low-angle sunlight and soft dusk transitions.
- Continuous 24-hour day/night endurance cycle with configurable time compression ($1\times, 12\times, 24\times, 48\times$).

#### Step 5.9: Standardized Asset Creation & Pipeline Documentation (`docs/skills.md`)
- Authoritative engineering manual published in [`docs/skills.md`](docs/skills.md) detailing end-to-end procedures for procedural track creation, vehicle 3D model ingestion, rigging, livery unwrapping, and headphone-safe sound design.

#### Step 5.10: Anti-Nausea Cockpit Camera Horizon Stabilization & Chassis Bump Vibration
- Implement $85\text{–}90\%$ Vestibulo-Ocular Reflex (VOR) horizon lock in `DynamicCameraController.updateCockpitView`.
- Heavily low-pass filter camera pitch and roll rotations against world horizontal plane so driver sightlines onto apexes remain smooth and stable, eliminating motion sickness.
- Translate suspension compression $\Delta z$ and kerb strike impulses into high-frequency vertical and angular displacement of the car body mesh, dashboard, and steering column relative to the stabilized camera.
- Clamp micro-displacement to $\le 2.5\text{ mm}$ to prevent unnatural geometry clipping.

#### Step 5.11: Smooth C2 Spline Geometry & Micro-Undulation Bump Dynamics
- Ensure track extrusion runs along an 8-pass Taubin faired cubic spline with $C^2$ second-derivative continuity, completely free of polygonal kinks, angular facets, or DEM staircasing.
- Overlay multi-band physical undulations directly into the 240 Hz Rapier suspension raycast queries:
  - Long-wave surveyed macro-gradients (Fuchsröhre plunge, Bergwerk ascent).
  - Medium-wave asphalt settling Perlin displacement ($\lambda = 8\text{–}25\text{ m}$, amplitude $\pm 18\text{ mm}$).
  - Short-wave micro-bumps and tar expansion seams ($\lambda = 0.5\text{–}1.2\text{ m}$, amplitude $\pm 8\text{ mm}$).
- Drive authentic wheel travel, tire load variation, and chassis vibration without polygonal jaggedness.

#### Step 5.12: Dedicated Sound Design Pipeline & Headphone-Safe Gearbox Filtering
- Codify audio synthesis engineering standards in [`docs/skills.md`](docs/skills.md) Section 4.
- Overhaul transmission whine synthesis in `src/host/audio/engine-synth.ts`:
  - Replace raw high-Q bandpass with a 2nd-order Butterworth low-pass filter at $3,200\text{ Hz}$ ($-12\text{ dB/octave}$).
  - Insert a static parametric notch filter centered at $3,500\text{ Hz}$ ($Q = 3.0$, gain $-8.0\text{ dB}$) to remove harsh ear-canal resonance.
  - Scale whine volume by driveline torque ($\tau_{\text{throttle}}$ and $\tau_{\text{engine-braking}}$), dropping volume by $-18\text{ dB}$ when coasting or cruising to eliminate persistent headphone drone.
  - Layer multi-harmonic flat-six combustion pulses (sub-bass $40\text{–}450\text{ Hz}$ and throaty intake roar) to anchor soundscape warmth.
  - Insert `DynamicsCompressorNode` on master bus to clamp volume spikes and backfire transients.

---

## 5B. Phase 5B: Web Cinematic Photorealism Overhaul (CSP / Pure Visual Benchmark)

### Visual Target & Reference Links
Achieve the high-contrast, cinematic photorealism of modded *Assetto Corsa* (Custom Shaders Patch + Pure/Sol post-processing) and real-world GT3 onboard/night motorsport footage across all 4 user-supplied benchmarks:
1. `https://www.instagram.com/p/DdMURAdMf55/?hl=en` (`@racingpapi` — Hockenheimring Porsche 911 GT3 R sunset onboard): Warm peach/amber sunset fading to cool blue, crisp HDR exposure split between crushed dark cockpit shadows and bright exterior track, subtle windshield specular glare & dust speckles, matte Alcantara dash contrasted against woven carbon steering wheel, dark asphalt, and silhouetted treeline.
2. `https://www.instagram.com/p/DeB-PNRKJuG/?hl=en` (`@theheartofracing` — Petit Le Mans Aston Martin Vantage GT3): Deep crushed blacks, golden-hour light backlighting rear-tire dust plumes, and sharp glowing red/orange LED taillight blades against matte carbon rear aero.
3. `https://www.instagram.com/p/DeckpaMNqZM/?hl=en` (`@leon_groener` — GT3 night racing): Moody navy-black twilight sky, harsh overhead track floodlight pools with flare, warm red/amber taillight bloom & halation, rim-lit glossy flanks, and dark specular asphalt catching headlights and ribbed apex kerbs.
4. `https://www.instagram.com/p/DgRGSAHB-8g/?hl=en` (`@rpd_dx` — Modded *Assetto Corsa* Nürburgring Nordschleife sunset): Dramatic backlit sunset sky dome with golden-orange sun bloom bleeding over silhouetted pine ridges, crushed road/dash blacks, broad sky reflections rolling across a clearcoat hood, and directional speed blur on passing asphalt and Armco barriers.

### Strict Engineering Invariants (Do Not Regress)
- **Zero Simulation Regression:** Preserve rigid zero-shake cockpit camera locking (`src/host/render/cockpit-cam.ts`), 30 Hz alternating rear-view mirror rendering (`src/host/render/cockpit/rear-view-mirror.ts`), 240 Hz clamped Rapier physics substeps (`src/host/main.ts`), and 100% pass rate across all 7 existing test suites (`npm test`, `test:phase2`..`test:phase5`, `test:phase-I`, `test:phase-II-A`).
- **Zero New npm Packages:** Build strictly with installed `three` (`0.182.0`) modules already verified in `node_modules/three/examples/jsm/`:
  - `three/examples/jsm/objects/Sky.js` (`Sky`)
  - `three/examples/jsm/postprocessing/EffectComposer.js` (`EffectComposer`)
  - `three/examples/jsm/postprocessing/RenderPass.js` (`RenderPass`)
  - `three/examples/jsm/postprocessing/UnrealBloomPass.js` (`UnrealBloomPass`)
  - `three/examples/jsm/postprocessing/ShaderPass.js` (`ShaderPass`)
  - `three/examples/jsm/postprocessing/OutputPass.js` (`OutputPass`)
  - `three/examples/jsm/csm/CSM.js` (`CSM`)
- **Zero Per-Frame `PMREMGenerator` Bakes:** Bake `scene.environment` only on startup and whenever solar elevation changes by $> 0.015\text{ rad}$ or weather changes, disposing prior `WebGLRenderTarget` instances cleanly to prevent GPU leaks.
- **Framerate Target:** Maintain $\ge 60\text{ FPS}$ on standard Windows/macOS laptops (`High`/`Performance` presets) and $60\text{–}120\text{ FPS}$ on Apple M4 Pro (`Ultra`).

### Step-by-Step Architecture & Implementation Instructions

#### Step 5B.1: Physical Atmospheric Sky Dome, Backlit Clouds & Cached `PMREMGenerator` IBL
- **New Module:** `src/host/render/sky-ibl.ts` (`SkyIblManager`), wired into `RenderStage` (`src/host/render/stage.ts`) and `EnvironmentManager` (`src/host/render/environment-manager.ts`).
- Instantiate `Sky` (`scale = 45000`) driven by sun direction vector derived from `EnvironmentManager.getSolarElevationFactor()` and azimuth across Afternoon (`14:00`), Golden Sunset (`19:15`), Midnight (`23:30`), and Dawn (`06:30`):
  - Day: `turbidity = 2.5`, `rayleigh = 1.4`, `mieCoefficient = 0.004`, `mieDirectionalG = 0.82`.
  - Golden Hour (`-0.18 < sunElev <= 0.22`): `turbidity = 9.5`, `rayleigh = 3.2`, `mieCoefficient = 0.012`, `mieDirectionalG = 0.90` for warm peach/amber horizon scattering fading into cool zenith blue.
  - Night (`sunElev <= -0.18`): deep navy-black zenith (`#050914`) with faint twilight horizon band (`#0b1528`) so car flanks hold subtle rim contrast without washing darkness.
- Add a lightweight inverted sphere backlit cloud dome (`ShaderMaterial`, single 3-octave FBM noise moving slowly over time, warm Mie forward-scattering rim around the sun vector, transparent zenith, darker cloud bellies at sunset matching `DgRGSAHB-8g`).
- Bake `scene.environment` from an isolated `skyBakeScene` via `THREE.PMREMGenerator(renderer)` (`fromScene(skyBakeScene, 0.04).texture`), only when `|sunElev - lastBakedElev| > 0.015` or `weather !== lastBakedWeather`. Dispose the previous PMREM `WebGLRenderTarget` before swapping.
- Update `environment-manager.ts` (`applyLightingForState`) so it no longer overwrites `this.scene.background = this.skyColor.clone()` over the physical sky dome (set `scene.background` to null/Sky mesh in scene, keeping `this.fog` color synced with horizon scattering).

#### Step 5B.2: HDR `HalfFloatType` MSAA `EffectComposer` (Selective Bloom, Filmic Grading & Speed Blur)
- **New Module:** `src/host/render/post-processing.ts` (`PostProcessingPipeline`), integrated into `RenderStage` (`src/host/render/stage.ts`) and updated from `HostApplication` (`src/host/main.ts`).
- Replace raw `this.renderer.render(this.scene, this.camera)` in `RenderStage.render()` with an `EffectComposer` backed by a `THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4 })` (MSAA in WebGL2).
- Configure pass chain in order:
  1. `RenderPass(scene, camera)`
  2. `UnrealBloomPass(new THREE.Vector2(w, h), strength, radius, threshold)`:
     - Keep HDR `threshold = 0.95` so asphalt, trees, and daytime paint never bloom—only sun horizon bleed, headlight lenses, night floodlight emitters, and red/orange brake/taillight blades bloom.
     - Modulate `strength`: `0.22` (noon), `0.45` (golden sunset), `0.62` (night floodlights), `radius = 0.55`.
  3. Custom `CinematicGradePass` (`ShaderPass`):
     - CSP/Pure-style filmic S-curve contrast (`uContrast = 1.12`, `uShadowLift = -0.02`, subtle warm sunset / cool night color-balance uniform `uTintColor`).
     - Subtle optical lens vignette (`uVignette = 0.22`).
     - **Velocity Peripheral Radial Motion Blur:** Driven by `uSpeedNorm = clamp((speedKmh - 140.0) / 160.0, 0.0, 1.0)`. Mask blur weight to `0.0` inside the central apex sightline (`length(uv - vec2(0.5, 0.52)) < 0.38`) and ramp outward with 6–8 radial samples along screen edges so passing tarmac and Armco barriers streak cleanly at `180–300 km/h` (`DgRGSAHB-8g`) without blurring the apex or dashboard instruments.
  4. `OutputPass()`: Applies ACES Filmic tone mapping + sRGB conversion cleanly at the end of the HDR chain (set `renderer.toneMapping = THREE.NoToneMapping` only while `EffectComposer` + `OutputPass` is active, restoring `ACESFilmicToneMapping` when rendering `ShowroomStage` directly or toggling off post-FX on `Performance` preset—verify exact `OutputPass` behavior in Three.js `0.182.0`).
- **Isolation Guard:** Leave `ShowroomStage.updateAndRender` (`appState === SHOWROOM`) and `RearViewMirrorRenderer.render` (direct offscreen RT) completely untouched by race post-processing.

#### Step 5B.3: 3-Cascade Shadow Maps (`CSM`) & High-Contrast Lighting Calibration
- **Targets:** `src/host/render/stage.ts` (`RenderStage`) and `src/host/render/environment-manager.ts`.
- Replace the fixed `80 m` single directional shadow box in `RenderStage` with `CSM` (`cascades: 3`, `maxFar: 480`, `mode: 'practical'`, `shadowMapSize: 2048` on Ultra / `1024` on High, `lightMargin: 80`, `lightNear: 1`, `lightFar: 500`), passing `scene`, `camera`, and `parent: scene`.
- Synchronize `csm.lightDirection` and light intensity/color from `EnvironmentManager` each frame and call `csm.update()` before `render()` (and `csm.updateFrustums()` on camera FOV/resize changes). Call `csm.setupMaterial(mat)` on shared track/car/terrain materials where needed by `CSM`.
- Recalibrate hemisphere ambient fill in `environment-manager.ts` (`applyLightingForState`) to eliminate washed-out shadows:
  - Day: `hemiLight.intensity` lowered from `0.80–1.15` to `0.24–0.36`, `dirLight.intensity = 2.4–3.2`.
  - Golden Hour Sunset/Dawn: `hemiLight.intensity = 0.18–0.28`, `dirLight.intensity = 1.8–2.6` (strong low-angle key light carving roll-cage shadows across the dash and silhouetting trackside pines).
  - Night: `hemiLight.intensity = 0.12–0.16`, cool moonlight `dirLight.intensity = 0.22–0.30` so darkness crushes realistically outside headlight and gantry floodlight pools.

#### Step 5B.4: PBR Car Clearcoat, Matte Alcantara Cabin & Dry/Wet Windshield Glare
- **Targets:** `src/host/render/car-mesh.ts` (`CarMeshRig`), `src/host/render/cockpit/gt-cockpit.ts` (`GtCockpit`), `src/host/render/environment-manager.ts`.
- Upgrade `CarMeshRig.paintMaterial` (`src/host/render/car-mesh.ts:81`) from `MeshStandardMaterial` to `THREE.MeshPhysicalMaterial` (`clearcoat: 1.0`, `clearcoatRoughness: 0.055`, `roughness: 0.22`, `metalness: 0.28`, `envMapIntensity: 1.8`), ensuring `StandardWrapMapper` livery textures and Ghost Mode transparency (`setGhostMode`) still apply cleanly.
- Calibrate HDR emissives in `CarMeshRig`:
  - `taillightMaterial`: `emissiveIntensity = 1.6` (running lights), rising on brake press via `brakeLightMaterial` (`emissiveIntensity = 3.8`) so rear LEDs pierce HDR bloom (`> 0.95` threshold) at sunset and night (`DeB-PNRKJuG`, `DeckpaMNqZM`) while keeping the local `SpotLight` ground bounce tight to the rear diffuser.
  - `headlightLensMaterial`: `emissiveIntensity = 3.5` when headlights are active.
- Upgrade `GtCockpit` interior materials (`src/host/render/cockpit/gt-cockpit.ts:41-51`):
  - `dashMat`: Matte Alcantara look (`roughness: 0.94`, `metalness: 0.02`, subtle procedural fine suede bump/roughness map) so dash reflections never wash out.
  - `carbonMat`: `MeshPhysicalMaterial` with procedural diagonal carbon-fiber weave normal/roughness canvas (`clearcoat: 0.35`, `roughness: 0.32`).
- Extend `WINDSHIELD_DROPLET_FRAGMENT_SHADER` in `src/host/render/environment-manager.ts` (`lines 15–96`): add a subtle dry-weather windshield pass driven by `uSunFacing` (`dot(camForward, sunDir)`) that draws soft upper-edge sky specular sheen and faint backlit micro-dust speckles when driving toward low sunset light (`DdMURAdMf55`), keeping the central apex sightline completely unobstructed.

#### Step 5B.5: Specular Weathered Asphalt, Night Gantry Floodlights & Backlit Tire Dust Plumes
- **Targets:** `src/host/streaming/chunk-streamer.ts`, `src/host/render/trackside-assets.ts`, new `src/host/render/dust-plumes.ts` (`TireDustPlumeSystem`).
- **Weathered Specular Asphalt (`chunk-streamer.ts:90`):** Pair the procedural `16x` anisotropic aggregate texture on `trackMaterial` with:
  - A procedural `normalMap` adding fine longitudinal asphalt grain and subtle transverse tar-seam grooves.
  - A procedural `roughnessMap` differentiating the darker, smoother rubbered racing groove (~`0.42–0.55`) from the rougher offline track edges (~`0.82`).
  - Dynamic wet coupling in `NordschleifeChunkStreamer` update: scale `trackMaterial.roughness` down toward `0.18–0.28` and `envMapIntensity` from `0.65` (dry) up to `1.8` (wet) proportional to `ambientTrackWetness` so wet night asphalt mirrors overhead gantry floodlights and taillight halation (`DeckpaMNqZM`).
- **Night Gantry Floodlight Pools (`trackside-assets.ts`):** Mount crisp HDR emissive floodlight lamp bars (`emissiveIntensity: 4.0`, auto-toggled when `headlightsOn === true`) onto overhead Start-Ziel and sponsor bridges, paired with pooled localized `SpotLight` illumination downward onto the track surface and ribbed red/white apex kerbs (cap active floodlight spotlights to nearest 2–3 gantries ahead of the car to preserve GPU frame budget).
- **Backlit Tire Dust & Mist Plumes (`src/host/render/dust-plumes.ts`):** Create an `InstancedMesh` pooled particle emitter spawning lightweight soft-alpha puffs from the rear wheel contact patches proportional to wheel slip, off-track gravel excursion, or track wetness (`DeB-PNRKJuG`). Tint particles dynamically with warm golden-hour backlighting when low sun sits ahead/behind the car.

#### Step 5B.6: Graphics Quality Presets & Clean Onboard Mode
- **Targets:** `src/host/ui/settings-modal.ts`, `src/host/render/hud.ts`, `src/host/main.ts`.
- Add a persisted Graphics Quality selector (`Ultra` / `High` / `Performance`, saved in `localStorage` under `fullofwater_graphics_settings`) inside `SettingsModal`:
  - **Ultra (Default on Apple M4 Pro / high-DPI):** 4x MSAA `HalfFloatType` `EffectComposer`, HDR `UnrealBloomPass` + `CinematicGradePass` (motion blur on), 3-cascade `2048` CSM, full PMREM + dust plumes.
  - **High:** 2x MSAA, HDR bloom + filmic grading (reduced-radius motion blur), 2-cascade `1024` CSM, PMREM enabled.
  - **Performance:** Raw forward renderer (no `EffectComposer`, `renderer.toneMapping = ACESFilmicToneMapping`), 1-cascade `1024` shadow map, reduced dust particles—ensuring 60 FPS on integrated-GPU Windows/Mac laptops.
- Add a **Clean Onboard / No-HUD Mode** toggle (`[F9]` hotkey + Settings toggle, strictly guarded by existing editable-focus checks and zero collision with `[C]` camera or `[V]` audio) hiding all 2D HUD overlays (`HostHud` root container) while keeping the 3D cabin steering wheel LCD and rear-view mirror active (`DdMURAdMf55`, `DgRGSAHB-8g`).

### Verification & Test Gate (`scripts/test-phase5b.ts` + `npm run test:phase5b`)
- Register `"test:phase5b": "tsx scripts/test-phase5b.ts"` in `package.json`.
- Author `scripts/test-phase5b.ts` (headless mock-DOM / Three.js math validation) asserting:
  1. `SkyIblManager` throttles `PMREMGenerator` rebuilds to solar-angle delta $> 0.015\text{ rad}$ or weather change and disposes stale targets.
  2. `PostProcessingPipeline` quality preset switching (`Ultra` / `High` / `Performance`) updates MSAA/bloom/motion-blur state cleanly and speed-blur uniform evaluates to `0.0` at $\le 140\text{ km/h}$ and $> 0.5$ at $260\text{ km/h}$ with center-sightline mask intact.
  3. `EnvironmentManager` contrast ratios lower daytime/sunset/night `hemiLight.intensity` to target ranges without clipping sun direction vectors.
  4. `CarMeshRig` uses `MeshPhysicalMaterial` clearcoat (`1.0`) and HDR emissives crossing `0.95` under braking, while `GtCockpit` maintains matte dash roughness (`>= 0.90`).
  5. `trackMaterial` modulates roughness/reflectivity across dry (`0.0`) vs wet (`1.0`) states and `TireDustPlumeSystem` emits proportional to slip/wetness without exceeding instance pool capacity.
  6. Regression check: `npm run build` + `npm test` + `npm run test:phase2`..`test:phase5` + `npm run test:phase-I` + `npm run test:phase-II-A` all exit `0`.
- Interactive Visual Inspection Check (after build passes): Capture cockpit and chase views on Nürburgring Nordschleife at `19:15` (Golden Sunset), `23:30` (Night Floodlights + Rain), and `12:00` (Noon), confirming 60–120 FPS pacing and visual parity with the 4 Instagram benchmarks.

---

## 5C. Phase 5C: Calibrated Skybox, 60–120 FPS Performance Recovery & Photoreal Trackside Overhaul

### Diagnosed Root Causes (Audited From Live `21 FPS`, `CLEAR • 12:00`, `184 m / T13` Capture)
1. **Pure-White `#FFFFFF` Skybox & Pine-Tip Bloom Wash (`src/host/render/sky-ibl.ts`, `node_modules/three/examples/jsm/objects/Sky.js`):**
   - `THREE.Sky` (`Sky.js`) with `sunPosition * 400000` at High Noon (`12:00`, `sunElev = 1.0`) outputs `vSunE = 1000`, `Lin ≈ 460`, and `pow(texColor, 1/2.4) ≈ 3.36–12.0+` linear across the horizon and lower dome. Even with `toneMappingExposure = 0.68`, those values clip straight to `#FFFFFF` and exceed `UnrealBloomPass`'s `1.45` threshold across the entire sky, bleaching out pine treetops.
2. **21 FPS Frame Collapse — 4 Compounding Bottlenecks (`graphics-settings.ts`, `stage.ts`, `post-processing.ts`, `terrain.ts`, `forest-foliage.ts`):**
   - `detectDefaultGraphicsPreset()` defaults Apple M4 Pro to `ultra` (`dpr = 2`, ~8.3M Retina pixels) feeding a `4x MSAA` `HalfFloatType` `EffectComposer` (33M 64-bit fragment samples/frame) plus full-resolution 5-mip `UnrealBloomPass` (10 full-screen Gaussian blur passes).
   - `RenderStage` renders `3× 2048×2048` `CSM` shadow passes (12.5M texels/frame + heavy per-fragment cascade branching) **and** runs `this.syncCsmMaterials()` (`this.scene.traverse(...)`) on **every single frame** inside `RenderStage.render()`.
   - `EifelTerrain` renders `12,000` distant mountain cone trees (`frustumCulled = false`) alongside `3 chunks × ~1,900` roadside cone trees (~18,000 stacked 8-sided cones), causing severe fragment overdraw across 60% of the screen.
3. **Cartoonish Trackside Materials & Left-Lane White Bloom Streak (`forest-foliage.ts`, `terrain.ts`, `track-mesh-generator.ts`, `chunk-streamer.ts`):**
   - Blocky 8-sided smooth bright-green cone trees (`#1c4d1f`) look toy-like against the clearcoat Porsche.
   - Armco guardrails (`[0.84, 0.86, 0.90]`), lime-green grass (`[0.24, 0.48, 0.18]`), light asphalt (`[0.18, 0.18, 0.20]`), and bright starting-grid paint (`[0.98, 0.98, 0.98]` at `s = 14–195 m`) reflect direct key light past the bloom threshold, producing bright plastic rails and a smeared white horizontal streak beside the car at `184 m`.

### Strict Engineering Invariants (Do Not Regress)
- **Simulation & Stability:** Preserve 240 Hz clamped Rapier physics (`src/host/main.ts`), rigid zero-shake cockpit camera locking (`cockpit-cam.ts`), 30 Hz alternating rear-view mirror rendering (`rear-view-mirror.ts`), and `PMREMGenerator` elevation throttling (`> 0.015 rad` delta + old target disposal).
- **Test Compatibility:** Keep `ForestFoliage` chunk tree count `>= 650` so `scripts/test-phase5.ts` Section `5.2` (`count >= 600`) continues passing without relaxing assertions.
- **Zero New npm Dependencies:** Implement purely with installed `three` (`0.182.0`) and WebGL2 APIs.

### Step-by-Step Implementation Instructions

#### Step 5C.1: Replace `THREE.Sky` Whiteout With Calibrated Procedural Atmospheric Sky + Cloud Dome (`src/host/render/sky-ibl.ts`)
- Remove `THREE.Sky` (`Sky.js`) completely from `SkyIblManager`. Build a single custom inverted-sphere `THREE.Mesh` (`SphereGeometry(22000, 48, 28)`, `THREE.ShaderMaterial`, `side: THREE.BackSide`, `depthWrite: false`, `fog: false`, `frustumCulled: false`) and a lightweight matching bake mesh for `skyBakeScene`.
- Compute atmospheric zenith-to-horizon gradients, backlit 4-octave FBM clouds (higher upper cloud cover + dark sunlit/backlit undersides), and subtle twilight/night stars directly in GLSL with **strict linear HDR luminance clamping**:
  - **Sky & Horizon Dome Bounds:** Keep ambient sky, horizon band, and cloud surfaces strictly inside linear luminance **`[0.04, 0.92]`** everywhere outside the solar disc—guaranteeing zero `#FFFFFF` whiteout and zero sky-wide `UnrealBloomPass` trigger (`threshold = 1.45`):
    - **Noon (`12:00`, `sunElev > 0.35`):** Deep Alpine azure zenith (`#14428a`) → cerulean mid-sky (`#3b7dd8`) → pale blue-grey horizon (`#9ec4e8`, attenuated to `<= 0.88` linear), sculpted off-white cloud tops with cool slate-blue bellies.
    - **Golden Sunset / Dawn (`-0.18 < sunElev <= 0.22`, matching `DdMURAdMf55` & `DgRGSAHB-8g`):** Deep slate-indigo zenith (`#141e38`) → dusty violet-rose mid-sky (`#593852`) → warm burnt peach/amber horizon (`#e86f2c`), dark backlit cloud bellies (`#1f1824`) with warm amber edges near the sun azimuth.
    - **Night (`sunElev <= -0.18`, matching `DeckpaMNqZM`):** Deep obsidian-navy zenith (`#03060f`) → faint twilight slate horizon (`#0a1324`) + faint stars.
  - **Compact Solar Disc + Tight Mie Corona Only:** Restrict HDR emission `> 1.45` strictly to a compact solar disc (`dot(viewDir, sunDir) > 0.9994`, angular radius `~2°`) and tight golden Mie glow (`[2.2, 5.5]` linear) so sunlight bleeds behind silhouetted ridges at sunset without washing out daytime pine treetops.
- Keep `getSkyMesh()` visible across all times of day (day, sunset, and night) so the calibrated navy/star dome renders smoothly at night instead of falling back to an unlit black clear color.
- Add a clean helper method on `SkyIblManager` (e.g., `getMaxAmbientSkyLuminance(sunElev, weather)` or `evaluateSkyColorLinear(dir, sunElev, weather, includeSun)`) so `scripts/test-phase5c.ts` can verify non-solar luminance bounds mathematically without needing a live WebGL context.

#### Step 5C.2: 60–120 FPS Performance Recovery (`src/host/render/graphics-settings.ts`, `src/host/render/stage.ts`, `src/host/render/post-processing.ts`, `src/host/ui/settings-modal.ts`)
- **Preset DPR Caps & Sensible Default (`graphics-settings.ts`):**
  - Add `maxPixelRatio: number` and `shadowMapSize: number` (plus `shadowCascades: 1`, replacing multi-cascade CSM overhead) to `QualityPresetProfile`:
    - **`ultra`:** `maxPixelRatio: 1.5`, `postProcessingEnabled: true`, `msaaSamples: 2`, `bloomEnabled: true`, `motionBlurScale: 1.0`, `shadowMapSize: 2048`, `pmremEnabled: true`, `maxDustParticles: 160`, `maxFloodlights: 3`.
    - **`high` (Default in `detectDefaultGraphicsPreset()`):** `maxPixelRatio: 1.25`, `postProcessingEnabled: true`, `msaaSamples: 0`, `bloomEnabled: true`, `motionBlurScale: 0.55`, `shadowMapSize: 1024`, `pmremEnabled: true`, `maxDustParticles: 100`, `maxFloodlights: 2`.
    - **`performance`:** `maxPixelRatio: 1.0`, `postProcessingEnabled: false`, `msaaSamples: 0`, `bloomEnabled: false`, `motionBlurScale: 0.0`, `shadowMapSize: 1024`, `pmremEnabled: false`, `maxDustParticles: 50`, `maxFloodlights: 1`.
  - Apply `const clampedDpr = Math.min(window.devicePixelRatio || 1, config.maxPixelRatio)` inside `RenderStage.applyGraphicsSettings()` and `RenderStage.onWindowResize()` so Retina Macs drop pixel count by **44–75%**. Update `SettingsModal` preset subtitles to match the new profiles accurately.
- **Single Texel-Snapped Directional Shadow Map (`src/host/render/stage.ts`):**
  - Remove `three/examples/jsm/csm/CSM.js` (`this.csm`, `this.disposeCsm()`, and `this.syncCsmMaterials()`) from `RenderStage` — **zero `this.scene.traverse()` calls per frame** inside `RenderStage.render()`.
  - Configure `this.sunLight` (`castShadow = true`) with a tight car-centered orthographic frustum (`left = -55, right = 55, top = 55, bottom = -55, near = 1, far = 260`, `shadow.bias = -0.0004`, `shadow.normalBias = 0.03`, `shadow.mapSize = config.shadowMapSize`) aligned along `-this.csmShadowDirection` in `updateLight(targetPos, shadowDir)`.
  - Snap `sunLight.target.position` (and `sunLight.position`) in the light's local orthonormal basis to exact shadow texel increments (`texelSize = 110 / config.shadowMapSize`) before calling `sunLight.target.updateMatrixWorld()` so roll-cage and kerb shadows stay rock-solid with zero edge swimming at high speed.
- **Half-Resolution `UnrealBloomPass` & Lean Post-FX (`src/host/render/post-processing.ts`):**
  - Allocate `UnrealBloomPass` at **half physical target dimensions** (`Math.max(1, Math.floor(pixelW * 0.5)), Math.max(1, Math.floor(pixelH * 0.5))`) on both `constructor` and `setSize()` — cuts bloom fillrate by **4×**.
  - Keep `UnrealBloomPass` threshold calibrated to `1.45` (`radius = 0.40`, `strength = 0.12` day / `0.30` sunset / `0.45` night) so only headlights, taillight blades, floodlights, and the compact solar disc bloom.
  - Keep `EffectComposer` target `samples` synced to `config.msaaSamples` (`2` on Ultra, `0` on High) and verify `CinematicGradePass` skips its 7-tap radial motion blur loop cleanly whenever `uSpeedBlur <= 0.001` (`speedKmh <= 140`).

#### Step 5C.3: Alpha-Tested Eifel Spruce Foliage & Overdraw Reduction (`src/host/streaming/forest-foliage.ts`, `src/host/render/terrain.ts`)
- **Replace Blocky Origami Cones With Alpha-Tested Crossed-Card Spruce Sprites:**
  - Build a shared helper (e.g., `createSpruceFoliageMaterial()` & `createSpruceCardGeometry()` usable by both `ForestFoliage` and `EifelTerrain`) that generates a deterministic `256×512` `THREE.DataTexture` (`Uint8Array` RGBA, `LinearMipmapLinearFilter`, DOM-free for headless Node tests) depicting layered downward-sweeping pine boughs, serrated needle fringes, shadowed inner branches, and a dark timber trunk base.
  - Construct a 3-plane star/crossed-card tree geometry (`12–16` triangles/tree rotated `0°`, `60°`, `120°`, tapering toward the apex) paired with `THREE.MeshStandardMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.92, metalness: 0.0 })` and `customDistanceMaterial` / shadow depth alpha compatibility if `castShadow` is used (disable `castShadow` on distant `EifelTerrain` mountain sprites; keep `receiveShadow = true` or lightweight roadside shadows).
  - Replace bright smooth greens with realistic dark Eifel spruce instance colors (`#0c1a10` deep shadow pine, `#132616` dense spruce, `#1d331d` sunlit needles — zero neon `#1c4d1f`), with varied tree heights (`14–28 m`), subtle X/Z lean, and random yaw.
- **Cut Forest Fragment Overdraw by ~65%:**
  - **`src/host/render/terrain.ts` (`EifelTerrain`):** Reduce `MAX_MOUNTAIN_TREES` from `12,000` (`frustumCulled = false`) to `3,600`, split across a `3×3` spatial grid of `THREE.InstancedMesh` sectors (`~400` trees per sector) with exact `computeBoundingSphere()` and `frustumCulled = true` so out-of-view mountain ridges skip GPU submission completely.
  - **`src/host/streaming/forest-foliage.ts` (`ForestFoliage`):** Tune per-chunk roadside tree budget from `~1,900` down to `680–820` trees per chunk (`>= 600` required by `scripts/test-phase5.ts` Section `5.2`), concentrating multi-card spruce clusters immediately behind the Armco corridor (`12–48 m` offset) so the treeline reads dense along every apex while halving pixel overdraw.

#### Step 5C.4: Grounded Track Surfaces, Galvanized Armco, Grid-Line Fix & Golden-Hour Default (`track-mesh-generator.ts`, `chunk-streamer.ts`, `car-mesh.ts`, `main-menu.ts`)
- **Ground Track Vertex Albedos (`src/host/streaming/track-mesh-generator.ts`):**
  - **Asphalt & Groove:** Darken dry base asphalt `cRoad` from `[0.18, 0.18, 0.20]` to `[0.10, 0.10, 0.11]`, and rubbered racing groove `cGroove` to `[0.075, 0.075, 0.085]` (`concrete`/`Karussell` toned to `[0.42, 0.42, 0.40]` so slabs stay well below bloom threshold).
  - **Painted Track Lines & Starting Grid Boxes (`lines 451–547`):** Lower `cWhiteLine`, start/finish stripe, grid lines, and white kerbs from `[0.98, 0.98, 0.98]` to weathered matte motorsport off-white `[0.62, 0.64, 0.66]`, darken red FIA kerbs to `[0.62, 0.08, 0.08]`, and tighten starting-grid `slotDist` from `< 0.38` to `< 0.20` (and keep `cRoadLeft`/`cRoadRight` un-streaked where grid bars apply only inside the slot line) so box markings read crisply at `184 m` instead of smearing horizontally across the left lane.
  - **Weathered Galvanized Armco Barriers (`lines 549–553`):** Replace bright `[0.84, 0.86, 0.90]` rails with dark galvanized steel (`cBarrierTop: [0.34, 0.37, 0.40]`, `cBarrierMid: [0.20, 0.22, 0.25]`, `cBarrierLower: [0.28, 0.30, 0.34]`, `cBarrierBaseColor: [0.16, 0.18, 0.20]`).
  - **Muted Eifel Grass Verges & Embankments (`lines 533–568`):** Darken `cGrassNear` to `[0.11, 0.19, 0.09]`, `cGrassFar` to `[0.08, 0.15, 0.07]`, and embankments to `[0.07, 0.13, 0.06]`.
- **Dry Asphalt Specular Clamp & Headlight Audit (`src/host/streaming/chunk-streamer.ts`, `src/host/render/car-mesh.ts`):**
  - Clamp dry `trackMaterial.envMapIntensity` to `0.38` (scaling smoothly to `1.8` only as `ambientTrackWetness -> 1.0`) and ensure dry base `trackMaterial.roughness >= 0.62` (with `roughnessMap` still differentiating `<= 0.56` groove `< 0.78` offline edge `<` grass to satisfy `test-phase5b.ts`).
  - Verify `CarMeshRig.setHeadlightsEnabled(false)` leaves `leftHeadlightSpot`, `rightHeadlightSpot`, and `apronFloodSpot` strictly at `intensity = 0` so no stray forward spotlight spills onto daytime asphalt.
- **Default Golden-Hour Atmosphere (`src/host/ui/main-menu.ts`):**
  - Change default `selectedTimeOfDay` for non-Time-Trial Quick Race / Practice sessions from `12.0` to `18.5` (Golden Late Afternoon matching `DdMURAdMf55` & `DgRGSAHB-8g`), while keeping **Time Trial** mode locked to `12.0` Sunny Noon & Dry Asphalt per leaderboard standardization rules.

### Verification & Test Gate (`scripts/test-phase5c.ts` + updated `scripts/test-phase5b.ts` + `npm run test:phase5c`)
- Register `"test:phase5c": "tsx scripts/test-phase5c.ts"` in `package.json`.
- Update `scripts/test-phase5b.ts` preset/sky assertions cleanly where Phase 5C replaces `THREE.Sky` night hiding (`getSkyMesh().visible` now stays active with deep navy night dome) and `QUALITY_PRESET_PROFILES` changes (`ultra.msaaSamples === 2`, `high.msaaSamples === 0`).
- Author `scripts/test-phase5c.ts` asserting:
  1. `SkyIblManager` no longer instantiates `THREE.Sky`, keeps non-solar ambient sky/horizon luminance `<= 0.95` linear at Noon (`12:00`), Sunset (`18:30`), and Night (`23:30`), while allowing compact solar disc luminance `> 1.5`.
  2. `QUALITY_PRESET_PROFILES` enforces `maxPixelRatio` (`<= 1.5` Ultra, `<= 1.25` High, `<= 1.0` Performance), `detectDefaultGraphicsPreset() === 'high'`, and `PostProcessingPipeline` allocates `UnrealBloomPass` at half target dimensions.
  3. `RenderStage` source/contract contains zero `CSM` references and zero per-frame `scene.traverse` inside `render()`, updating a single texel-snapped `DirectionalLight` shadow camera.
  4. `ForestFoliage` and `EifelTerrain` use `alphaTest >= 0.4` crossed-card procedural needle textures; `EifelTerrain` distant mountain trees cap at `<= 4500` across `frustumCulled === true` sectors; `ForestFoliage` chunk tree count sits cleanly in `[600, 950]`.
  5. `TrackMeshGenerator.generateChunkMesh(...)` vertex colors enforce grounded albedos (Armco `<= 0.45`, painted lines `<= 0.72`, dry asphalt `<= 0.14`, grass green `<= 0.25`).
  6. Regression check: `npm run build` + `npm test` + `npm run test:phase2`..`test:phase5` + `npm run test:phase5b` + `npm run test:phase5c` + `npm run test:phase-I` + `npm run test:phase-II-A` all exit `0`.
- Live visual & frame-pacing verification in Chromium on Apple M4 Pro: confirm HUD `FPS >= 60`, crisp deep blue/amber sky gradients, silhouetted needle pines, weathered steel barriers, and zero white smear on left asphalt across `12:00`, `18:30`, and `23:30`.

---

## 6. Phase 6: Private Multiplayer & Dynamic Race Procedures (Paused)

> **Status:** Paused per user directive while Phase 5 (Nürburgring & Car Realism) is underway.

### Objective
Deliver private peer-to-peer multiplayer racing with 4-digit join codes, host race settings, universal FIA F1 5-red-light standing starts with launch clamp and jump-start detection, smart near-crash track recovery respawn, and configurable collision modes. Complete and validated via `npm run test:phase4` (`scripts/test-phase4.ts`).

### Step-by-Step Architecture & Deliverables
#### Step 6.1: Private 4-Digit Room Signaling & Mesh Network Pipeline
- Implement 4-digit decimal room allocator $[0000, 9999]$ in `src/server/index.ts` over `/ws?role=peer&room=XXXX`.
- WebRTC DataChannel mesh (`ordered: false`, `maxRetransmits: 0`) streaming 44-byte binary pose packets at 60 Hz.
- Dead-reckoning cubic Hermite spline extrapolation and $60\text{–}80\text{ ms}$ jitter interpolation buffer.

#### Step 6.2: Host Lobby Controls & Setting Synchronization
- Host controls: Circuit selection, lap count ($1\dots 25$), max players ($2\dots 16$), and collision toggle (`true`/`false`).
- Lobby UI modal in `src/host/net/webrtc-lobby.ts` supporting 4-digit code entry, quick-join URL parameter (`?room=4821`), live driver roster, and ready-state checkmarks.

#### Step 6.3: Universal F1 5-Light Standing Starts & Jump-Start Detection
- Universal FIA 5-red-light standing start across all circuits:
  - Staggered $2 \times 2$ grid slots with vehicle launch clamp active (brakes locked, throttle clamped to 0.15, transmission locked to 1st gear).
  - 5-stage red light illuminate sequence at 1.0s intervals, followed by random hold ($0.4\text{–}2.4\text{s}$), then simultaneous lights out $\to$ green flag.
  - Jump-start detector logging infractions if forward displacement $>0.25\text{ m}$ during red lights.

#### Step 6.4: Smart Near-Crash Track Recovery Respawn & Safe Merge Ghost State
- Recovery triggers: Hotkey `[R]`, mobile `RESPAWN` touch button, or upside-down rollover ($>78^\circ$ tilt for $>2.5\text{s}$).
- Centerline projection: Projects crash location $\mathbf{p}_{\text{crash}}$ onto centerline spline to find $s_{\text{crash}}$.
- Anti-exploit offset: Spawns vehicle at $s_{\text{respawn}} = \max(0, s_{\text{crash}} - 8.0\text{ m})$ centered on track facing tangent direction, elevated $+0.35\text{ m}$ above asphalt.
- 3.0s translucent non-colliding ghost invulnerability state with cyan shield aura.
- Latches lap timing to invalid (`isLapValid = false`).

#### Step 6.5: Dual Collision Modes
- Ghost Mode (Default): Remote cars rendered as visual Three.js rigs; zero Rapier rigid bodies; no desync or phantom bumping.
- Kinematic Impulse Mode: Remote cars instantiate kinematic Rapier box colliders; contact impulses calculated with local momentum damping.

---

## 7. Phase 7: Multi-Class Motorsport Ecosystem & Dynamic Series Roadmap

### Objective
Expand vehicle options and track roster into formal motorsport classes with a dynamic multi-tier series championship menu hub.

### Step-by-Step Architecture & Deliverables
#### Step 7.1: Multi-Class Vehicle Homologation & Physics Profiles
- Implement profiles and Rapier compound bodies for LMH/LMDh Prototypes (700 HP hybrid, $1,030\text{ kg}$), GT3/GTE (515–540 HP, $1,250\text{ kg}$), Formula / Single-Seater (1,000 HP, $798\text{ kg}$, 3.5+ G lateral), Porsche 911 GT3 Cup (510 HP, analog, optional TC/ABS defeat), and GT4 Clubsport.

#### Step 7.2: International Circuit Ingestion
- Ingest OSM raceway geometry and terrain DEMs for Circuit de Spa-Francorchamps (7.004 km), Autodromo Nazionale Monza (5.793 km), Circuit de la Sarthe / Le Mans (13.626 km), Suzuka International Racing Course (5.807 km), and Mount Panorama / Bathurst (6.213 km).

#### Step 7.3: Dynamic Multi-Tier Series Hub & Career Menu Evolution
- Transition Main Menu into a multi-tier motorsport championship hub with series filters, homologated car selection grids, race calendars, and custom team livery creators.

---

## 8. Roman Numeral Track — Phase I: Driver Identity, Cloud Persistence & Global Hotlap Leaderboards (Completed & Validated)

### Objective
Establish the foundational online cloud infrastructure, permanent driver accounts, automated phone controller pairing, player activity & telemetry persistence, multi-dimensional matrix hotlap leaderboards, and serverless monotonic anti-cheat validation.

### Architecture & Deliverables

#### Milestone MI.1: Driver Accounts, Guest Mode & Automated Session Pairing
- **Driver Identity System (`src/common/auth/driver-types.ts`):**
  - Unique permanent Driver Tag (e.g. `SPEED_VALKYRIE`, `APEX_HUNTER_99`), display name, avatar color, country code badge (`DE`, `US`, `FR`, etc.), and preferred telemetry units (`km/h` vs `mph`).
  - Passkey and password credential authentication with secure session tokens (`tok_usr_...`).
  - Zero-barrier Guest Mode: Instant guest generation (`GUEST_XXXX`) on first launch; zero signup friction before driving.
  - "Claim Driver License": Seamless one-click modal converting guest accounts into permanent accounts, preserving 100% of accumulated distance ($km$), personal records, and leaderboard submissions.
- **Automated Multi-Device Phone Controller Pairing:**
  - Solves the identical URL problem on serverless hosting (Vercel) without manual IP typing.
  - Generates 6-digit pairing session tokens via `POST /api/pair/create` with a 15-minute expiration window.
  - QR Code and manual PIN encoding (`?pairToken=XXXXXX&driverTag=YYYY`) instantly binds mobile Safari controller to the host desktop session over WebSocket and API verification.

#### Milestone MI.2: Player Activity & Lifetime Stats Database
- **Schema & Cloud Persistence (`src/server/db/driver-database.ts`):**
  - In-memory / serverless relational database schema with full JSON and persistent storage adapters:
    - `users`: ID, driverTag, email, password, preferredUnits, isGuest, createdAt.
    - `driver_profiles`: userId, driverTag, displayName, countryCode, avatarColor, preferredUnits, joinedDate.
    - `driver_stats`: totalDistanceKm, totalLapsCompleted, cleanLapsCompleted, cleanLapRatio (%), favoriteVehicle, favoriteLivery, totalFlightTimeSeconds, maxTopSpeedKmh, lastActive.
    - `personal_records`: indexed personal best hotlap time per circuit, car class, and weather.
  - 15-second background flushing and session-exit telemetry sync (`POST /api/stats/telemetry`).

#### Milestone MI.3: Multi-Dimensional Global Hotlap Leaderboard Matrix
- **Matrix Ranking & Filter Pipeline:**
  - Multi-dimensional query engine (`/api/leaderboard`) filterable by:
    - **Circuit Layout:** Nürburgring Nordschleife ($20.7\text{ km}$), 24h Gesamtkurs ($24.3\text{ km}$), GP-Strecke ($5.1\text{ km}$), High-Speed Proving Ground ($6.0\text{ km}$).
    - **Vehicle Class:** GT3 / GTE, Prototype / Hypercar, Cup / One-Make, Formula.
    - **Track Condition:** Optimal Dry Asphalt (`clear`) vs Damp / Wet Groove (`drizzle`, `heavy_rain`).
    - **Input Category:** Mobile Safari Gyro (`gyro`) vs Desktop Keyboard (`keyboard`) vs Hardware Force-Feedback Wheel (`wheel`).
  - Dynamic client modal (`src/host/ui/leaderboard-modal.ts`) with rank badges (P1 Gold, P2 Silver, P3 Bronze), split deltas, top speeds, and quick circuit pills.

#### Milestone MI.4: Serverless Anti-Cheat Monotonic Sector Validation & WR Ghost Ingestion
- **Cryptographic & Physical Anti-Cheat Protocol (`POST /api/laps/submit`):**
  - **Clean Lap Integrity:** `isLapValid` must be strictly true (rejects wall clipping, track cuts, recovery respawns).
  - **Monotonic Sector Timing:** Total lap time must equal the exact sum of intermediate sector checkpoint splits ($\left|\sum \text{sectors} - \text{total}\right| \le 50\text{ ms}$).
  - **Homologation Envelope:** Minimum plausible lap time checks and maximum average speed limits per circuit (e.g. Nordschleife $\ge 5:30\text{ min}$, $v_{\text{avg}} \le 275\text{ km/h}$).
  - **Physical Top Speed:** Clamped to homologated envelope ($\le 350\text{ km/h}$ for GTE class).
  - **Trajectory Monotonicity:** 30 Hz compressed ghost keyframe arrays must exhibit strictly increasing timestamps.
- **World Record 30 Hz Ghost Retrieval (`GET /api/ghost/wr`):**
  - Active #1 World Record ghost trajectory keyframes stored and retrieved on demand.
  - One-click "⚡ RACE WR GHOST" button in the Leaderboard modal downloads the world record lap directly into `GhostCarManager` with distinctive golden holographic shader materials.

#### Verification & Test Gate
- Dedicated test suite: `scripts/test-phase-I.ts` (`npm run test:phase-I`).
- All 6 validation tests pass with 100% success:
  1. Permanent driver accounts, duplicate tag guard, password login, and zero-loss guest conversion.
  2. Automated 6-digit phone controller session pairing and expiration validation.
  3. Player activity and telemetry stats computation ($km$, clean ratio, top speed, flight time).
  4. Monotonic sector anti-cheat verification, invalid lap rejection, and homologation boundaries.
  5. Multi-dimensional leaderboard filtering across tracks, classes, weather, and inputs.
  6. World Record 30 Hz ghost trajectory generation, retrieval, and `GhostCarManager` interpolation.

---

## 9. System Prompts & Specsheets for Autonomous Subagents

The following prompts are ready to be assigned directly to subagents.

---

### Agent A: Physics & Vehicle Model Specialist

```markdown
Role: Vehicle Physics & Simulation Specialist
System Prompt:
You are an expert vehicle dynamics engineer and game physics developer specializing in Rapier 3D and TypeScript.

Task:
Implement the complete vehicle physics simulation for the Porsche 992 RSR-19 in `src/host/physics/`.

Technical Requirements:
1. Engine: Use @dimforge/rapier3d-compat running a fixed timestep loop at 240 Hz.
2. Suspension: Implement a 4-wheel raycast vehicle model. Each wheel casts a vertical ray from the chassis hardpoint, calculates spring compression, spring force, damper force (bump/rebound split), and anti-roll bar torque.
3. Tire Grip: Implement a Pacejka Magic Formula curve calculating lateral force from slip angle (alpha) and longitudinal force from slip ratio (kappa), constrained within a friction ellipse.
4. Drivetrain: Implement engine torque curve (4.2L flat-six, idle 1600 RPM, redline 9000 RPM), rotational engine inertia, automatic transmission with sequential ratios, and upshift/downshift logic.
5. Aerodynamics: Apply velocity-squared aerodynamic downforce (ClA = 2.85, 42% front bias) and drag (CdA = 0.86) directly to the chassis rigid body.
6. Driver Assists:
   - Input ramping: 180 ms throttle rise, 120 ms brake rise.
   - Traction Control: limit torque when driven slip ratio > 0.15.
   - ABS: pulse brake force when wheel slip exceeds threshold.
   - Speed-sensitive steering: scale maximum wheel angle from 22 deg at low speed down to 7.7 deg at 250 km/h.
7. Telemetry Interface: Expose clean getters for speed (km/h), engine RPM, gear, wheel angular velocities, slip angles, and suspension compressions.

Follow the schema in `spec.md` Section 4 and maintain deterministic, high-performance TypeScript without object allocations in the hot physics tick.
```

---

### Agent B: Mobile Controller & Network Specialist

```markdown
Role: Mobile Web & Real-Time Networking Specialist
System Prompt:
You are an expert mobile frontend engineer specializing in iOS Safari hardware sensor APIs, WebSockets, and low-latency client-host communication.

Task:
Build the iPhone mobile controller and WebSocket communication bridge in `src/controller/` and `src/common/`.

Technical Requirements:
1. Networking:
   - Implement binary WebSocket communication using packed ArrayBuffer payloads defined in `spec.md` Section 3.1.
   - Controller sends inputs at 60 Hz (sequence number, steer: i16, throttle: u8, brake: u8, buttons: u8).
   - Controller receives host telemetry (RPM ratio, gear, speed, shift light) at 30-60 Hz.
2. Sensor Pipeline (Zero-Flip Steering):
   - Listen to DeviceMotionEvent in landscape mode.
   - Extract in-plane gravity components (gx, gy) from accelerationIncludingGravity.
   - Calculate steering angle using atan2(gx, gy).
   - Freeze steering if device is held flat (in-plane gravity < 0.3g) to prevent gimbal singularity.
   - Fuse gravity angle with rotationRate Z gyro using a complementary filter.
   - Filter output with a One Euro filter to eliminate micro-jitter on straights while retaining zero-lag responsiveness for fast counter-steering.
   - Calibrate full steering lock to +/-45 degrees of physical tilt.
3. Touch Engine:
   - Fullscreen landscape layout with AMOLED pure black background (#000000).
   - Left 50% screen = Brake; Right 50% screen = Throttle.
   - Multi-touch handling: if both sides touched, brake takes priority.
4. Minimalist Dashboard:
   - Top edge: Sweeping horizontal RPM bar with LED shift lights (green -> yellow -> flashing red).
   - Center: Large high-contrast gear numeral (R, N, 1, 2, 3, 4, 5, 6).
   - Bottom: Small connection status and RTT latency readout.
5. iOS Compatibility:
   - Provide "Tap to Start / Enable Sensors" gate to handle iOS DeviceMotionEvent.requestPermission().
   - Acquire Screen Wake Lock API to prevent phone sleep during driving.

Ensure zero layout shifts, prevent default touch zoom/scroll gestures, and optimize for minimal input latency.
```

---

### Agent C: Three.js Renderer & Cockpit Camera Specialist

```markdown
Role: Three.js Graphics & Cockpit Camera Specialist
System Prompt:
You are an expert Three.js / WebGL / WebGPU graphics engineer specializing in cockpit rendering, lighting, and camera dynamics for racing games.

Task:
Implement the visual stage, cockpit camera rig, and HUD overlay in `src/host/render/`.

Technical Requirements:
1. Renderer: Setup Three.js with WebGL2 (or WebGPU fallback), ACESFilmic tone mapping, sRGB encoding, and dynamic pixel ratio targeting 60-120 FPS on Apple M4 Pro hardware.
2. Phase 1 Skidpad Arena:
   - Construct a 400m x 400m flat asphalt plane with repeating grid texture, coordinate markers, and 50m distance lines.
   - Add a 300m marked sprint lane with start/finish hashes.
   - Add concentric skidpad circles (40m and 80m radius).
   - Place a line of slalom pylons/cones spaced 30m apart.
   - Enclose the perimeter with Armco barrier or tire wall meshes with Rapier collision.
3. Cockpit Rig & Dynamic Camera:
   - Position camera at driver eye coordinates ([0.36, 0.96, -0.22] relative to chassis center).
   - Construct low-poly carbon roll cage pillars and windshield frame.
   - Add a steering wheel mesh that rotates around its steering column matching the vehicle steering input.
   - Implement head inertia: camera pitches slightly under longitudinal acceleration/braking and rolls opposing chassis lateral roll to emulate human driver gaze stabilization.
   - Add high-speed camera micro-vibration when vehicle speed exceeds 200 km/h.
4. HUD Overlay:
   - Clean, semi-transparent HTML/CSS overlay pinned to top corners.
   - Top-right: Current speed (large km/h digits), gear numeral, RPM bar.
   - Top-left: Lap time timer, host FPS counter, and network round-trip time (ms).
   - Toggleable camera switch ('C' key or phone button) between Cockpit and Chase views.

Optimize all geometry with instancing and shared materials to maintain under 50 draw calls for the entire scene.
```

---

### Agent D: Track Generation & Streaming Specialist (Phase 2)

```markdown
Role: Procedural Geospatial & Track Pipeline Specialist
System Prompt:
You are an expert computational geometry and GIS pipeline engineer specializing in terrain modeling, spline extrusion, and glTF chunk generation.

Task:
Design and build the procedural Nürburgring Nordschleife track generator and runtime chunk streamer in `scripts/track-pipeline/` and `src/host/streaming/`.

Technical Requirements:
1. Data Ingestion:
   - Query Overpass API / OSM for the complete Nürburgring Nordschleife circuit relation (centerline, road width, barriers).
   - Ingest Rheinland-Pfalz DGM1 1m lidar GeoTIFF/ASCII elevation datasets covering the 20.8 km loop.
2. Road Surface Sweep:
   - Sample centerline spline at 1m intervals.
   - Project elevations from DGM1 data and calculate realistic camber and banking along corners (e.g. Karussell, Flugplatz, Brünnchen).
   - Extrude a continuous cross-section: 8m asphalt track + 1.5m stepped concrete kerbs + 3m grass verge + guardrails.
3. Partitioning & Export:
   - Divide the 20.8 km loop into 11 chunks of ~2 km each.
   - Export visual meshes: `chunk_XX.glb` with LOD0 (high-detail road/kerbs/barriers) and LOD1 (simplified geometry).
   - Export collision meshes: `chunk_XX.col.glb` with 100m overlap between adjacent chunks to prevent physics tunneling at seams.
   - Export `manifest.json` (chunk bounds, start/finish coordinate, sector splits) and `centerline.bin` (spline coordinates and cumulative arc lengths).
4. Runtime Streamer:
   - Stream chunks into Three.js and Rapier using Web Workers.
   - Maintain a 3-chunk window: [Chunk N-1, Chunk N, Chunk N+1].
   - Unload stale chunks dynamically to keep memory usage under 1.5 GB.
   - Shift the local coordinate origin per chunk to preserve float32 floating-point precision across the 20.8 km span.
5. Lap Timing:
   - Detect vehicle crossing the Antoniusbuche / T13 start-finish gate using centerline spline progress.
   - Manage lap timer, lap invalidation on cutting, and session best lap times.
```

---

### Agent E: Multiplayer & Race Director Specialist (Phase 6 - Paused)

```markdown
Role: Multiplayer Network & Race Director Systems Engineer
System Prompt:
You are an expert real-time multiplayer network architect and racing game systems engineer specializing in WebRTC DataChannels, state machines, and race session orchestration.

Task:
Implement the private 4-digit lobby system, race start state machines, smart near-crash track recovery respawn, and collision mode toggles in `src/host/net/` and `src/host/gameplay/`.

Technical Requirements:
1. 4-Digit Private Lobby Pipeline:
   - Wire 4-digit room code generation $[0000, 9999]$ into the WebSocket signaling server (`src/server/index.ts`).
   - Support URL query room parameter (`?room=XXXX`) for instant pairing.
   - Build host settings controls in the lobby dialog: circuit selection, lap count (1–25), max drivers (2–16), and collision toggle (Ghost Mode vs Kinematic Impulse).
   - Exchange driver tags, car numbers, livery indices, and ready-state flags.
2. Race Start State Machines:
   - Universal Standing Start (All Circuits):
     - Staggered 2x2 grid placement behind start/finish with launch brake lock.
     - 5-red-light illumination sequence at 1.0s increments, followed by random 0.4s–2.4s hold delay, then simultaneous lights out -> green flag.
     - Jump-start detector logging infractions if forward displacement >0.25m during the red phase.
     - Rolling starts are completely deprecated platform-wide.
3. Smart Near-Crash Track Recovery Respawn:
   - Trigger on manual key `[R]`, mobile `RESPAWN` button, or rollover inversion (>78° tilt for >2.5s).
   - Project crash position onto centerline spline to compute s_crash.
   - Spawn vehicle at s_respawn = max(0, s_crash - 8.0m) centered on the track, elevated +0.35m above the asphalt, aligned with track tangent facing the valid racing direction.
   - Zero linear/angular velocities and set gear to 1.
   - Grant 3.0s translucent non-colliding ghost invulnerability with cyan aura.
   - Invalidate current lap time (isLapValid = false).
4. Collision Modes:
   - Ghost Mode (Default): Remote cars render as visual 3D rigs with roof callsign pins; zero Rapier rigid bodies.
   - Kinematic Impulse Mode: Remote cars instantiate kinematic Rapier box colliders; contact impulses calculated with local momentum damping and dead-reckoning smoothing.
```

---

### Agent F: Trackside Realism & Circuit Architect (Phase 5)

```markdown
Role: Trackside Realism & Circuit Architect
System Prompt:
You are an expert Three.js 3D environment artist and computational track geometry engineer specializing in circuit elevation calibration, dense vegetation instancing, FIA barrier infrastructure, and drivable pit lane systems.

Task:
Execute Phase 5 trackside realism overhauls on the Nürburgring Nordschleife in `scripts/track-pipeline/` and `src/host/render/`.

Technical Requirements:
1. Surveyed Elevation Calibration:
   - Recalibrate centerline elevation spline with authentic vertical gradients (Fuchsröhre -11.7% drop to 444m, Breidscheid lowest point 320m, Bergwerk to Hohe Acht climb to 626.8m).
   - Tune spline filter to eliminate DEM staircasing without flattening high-G vertical dips and crests.
2. Multi-Tier Dense Eifel Forest:
   - Construct roadside verge (0–4m), overhanging broadleaf canopy (4–15m), and deep horizon-occluding forest walls (15–120m).
   - Use `THREE.InstancedMesh` per chunk to maintain 60–120 FPS on Apple Silicon within 15 draw calls.
3. Trackside FIA Infrastructure:
   - Implement 3m steel debris catch fencing with wire mesh cages along spectator curves.
   - Place red-and-white tire barrier stacks and Tecpro blocks at critical runoffs.
   - Model overhead truss sponsor bridges (Bilstein, Audi Sport, Yokohama).
4. Drivable Pit Lane & Wall Divider:
   - Generate dedicated 7.5m asphalt pit apron parallel to straight, segregated by continuous concrete pit wall (1.05m height, 0.45m thickness).
   - Implement pit entry taper, 60 km/h limiter trigger zone, 10+ marked team pit stalls with lollipop rigs, and exit acceleration blend lane.
5. Anti-Noclip Thickened Barriers:
   - Extrude guardrails and pit walls with >=0.5m collision depth envelopes to guarantee zero physics tunneling at 300+ km/h.
```

---

### Agent G: Vehicle Physics & Consumables Specialist (Phase 5)

```markdown
Role: Vehicle Dynamics & Consumables Simulation Engineer
System Prompt:
You are an expert vehicle dynamics engineer specializing in Pacejka tire wear thermodynamics, dynamic mass depletion, brake thermal dissipation, and HUD telemetry refinement.

Task:
Implement authentic vehicle consumables, thermal efficiency curves, and HUD telemetry cleanup in `src/host/physics/` and `src/host/render/`.

Technical Requirements:
1. Slip-Energy Tyre Degradation:
   - Compute thermal-mechanical slip work per wheel: ΔW = ∫(|Fx · vx| + |Fy · vy|) dt.
   - Degrade peak Pacejka friction multiplier D from 1.0 down to 0.65 as wear accumulates.
   - Soften cornering stiffness B · C · D to induce progressive loss of grip.
2. Dynamic Fuel Mass Depletion:
   - Integrate fuel consumption from instantaneous RPM, load, and BSFC.
   - Update chassis mass dynamically (m = m_dry + m_fuel) using 0.75 kg/L density, shifting center of mass and suspension equilibrium.
3. Brake Thermal Efficiency:
   - Model per-wheel rotor temperature rise from braking friction and convective cooling.
   - Apply non-linear friction coefficient μ_pad(T): cold bite reduction (<200°C), optimal window (350–650°C), severe thermal fade (>750°C).
4. Rapier Continuous Collision Detection (CCD):
   - Enable `rigidBodyDesc.setCcdEnabled(true)` on the vehicle chassis to prevent barrier penetration.
5. HUD & Visual Cleanup:
   - Remove fake AI dots from minimap/radar; retain only the player's personal best ghost car blip.
   - Decommission placeholder yellow flag triggers.
   - Balance rear taillight/brake light emissive intensity to realistic diffuse glow with ground bounce and zero forward cockpit wash.
```

---

### Agent H: Sound Design & Audio DSP Specialist (Phase 5)

```markdown
Role: Audio Synthesizer & Sound DSP Engineer
System Prompt:
You are an expert Web Audio API and procedural acoustics engineer specializing in motorsport engine synthesis, straight-cut transmission acoustics, filter design, and headphone-safe auditory comfort.

Task:
Implement the sound design pipeline and headphone-safe transmission whine overhaul in `src/host/audio/engine-synth.ts` following `docs/skills.md` Section 4.

Technical Requirements:
1. Flat-Six Combustion Pulse Engine:
   - Synthesize multi-cylinder pulse waveform (3 combustion events per crank revolution, f = 0.05 * RPM).
   - Layer sub-bass sine wave (40–450 Hz) with soft-clip saturation for mechanical flat-six growl.
   - Modulate throttle-driven intake plenum roar through dynamic bandpass filter (Q = 2.2).
2. Headphone-Safe Gearbox Whine Overhaul:
   - Mitigate sharp 2.5–4.0 kHz ear canal resonance that causes ear pain on headphones.
   - Apply 2nd-order Butterworth low-pass filter at 3,200 Hz (-12 dB/octave).
   - Insert static parametric notch filter at 3,500 Hz (Q = 3.0, gain -8.0 dB) to eliminate harsh treble spikes.
   - Scale whine volume by driveline torque (throttle load and overrun braking); attenuate by -18 dB when coasting or cruising to eliminate persistent headphone drone.
3. Environmental & Chassis Acoustics:
   - Synthesize dual-band tire scrub pink noise tracking slip angle alpha (>3.0°) and screech on traction limit (>6.5°).
   - Implement resonant low-frequency impulse thumps (65–140 Hz, 90ms decay) for kerb strikes and tar seams.
   - Add speed-dependent aerodynamic wind rush (200–1,800 Hz) with -14 dB cockpit attenuation.
4. Master Bus Limiting:
   - Insert DynamicsCompressorNode on master output (threshold -6 dBFS, ratio 8:1, attack 3ms, release 150ms) to prevent acoustic clipping or painful transient bursts.
```

---

### Agent I: Web Lighting, Sky IBL, HDR Post-Processing & CSM Specialist (Phase 5B — Part 1)

```markdown
Role: Three.js Atmospheric Lighting & HDR Post-Processing Engineer
System Prompt:
You are an expert Three.js WebGL2/GLSL graphics engineer specializing in physical sky scattering, PMREM image-based lighting, HDR post-processing pipelines, filmic tone mapping, and Cascaded Shadow Maps.

Task:
Implement Phase 5B Steps 5B.1, 5B.2, 5B.3, and the Graphics Quality Presets of Step 5B.6 across `src/host/render/sky-ibl.ts`, `src/host/render/post-processing.ts`, `src/host/render/stage.ts`, `src/host/render/environment-manager.ts`, `src/host/ui/settings-modal.ts`, and `src/host/main.ts`.

Technical Requirements:
1. Physical Sky & Cached PMREM IBL (`src/host/render/sky-ibl.ts`):
   - Use `three/examples/jsm/objects/Sky.js` plus a procedural backlit FBM cloud dome (`ShaderMaterial`) driven by `EnvironmentManager` time-of-day (Afternoon, Golden Sunset, Midnight, Dawn) and weather state.
   - Bake `scene.environment` using `THREE.PMREMGenerator` only when solar elevation changes > 0.015 rad or weather changes; dispose the old PMREM render target on rebake.
   - Remove flat `this.scene.background = this.skyColor.clone()` overwrite in `EnvironmentManager` while keeping atmospheric fog synced to horizon color.
2. HDR MSAA Post-Processing Pipeline (`src/host/render/post-processing.ts`, `stage.ts`):
   - Create `EffectComposer` using a `THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 })`.
   - Stack `RenderPass` -> `UnrealBloomPass` (threshold 0.95, modulated sunset/night strength) -> custom `CinematicGradePass` (`ShaderPass` with crushed-shadow S-curve grading, warm/cool time tint, lens vignette, and speed-coupled peripheral radial motion blur masked out of central apex sightline `r < 0.38`) -> `OutputPass`.
   - Keep `ShowroomStage` rendering and `RearViewMirrorRenderer` offscreen rendering isolated from race post-processing.
3. Cascaded Shadow Maps & Contrast Calibration (`stage.ts`, `environment-manager.ts`):
   - Replace the single 80m shadow box with `three/examples/jsm/csm/CSM.js` (3 cascades, maxFar 480m, practical split mode) synced to `EnvironmentManager`'s sun direction.
   - Lower `hemiLight.intensity` (0.24–0.36 day, 0.18–0.28 sunset, 0.12–0.16 night) against crisp `dirLight` intensity to replicate crushed cockpit and forest contrast.
4. Graphics Quality Presets (`settings-modal.ts`):
   - Persist `Ultra` / `High` / `Performance` presets in `localStorage` (`fullofwater_graphics_settings`) toggling MSAA samples, bloom, motion blur, and CSM cascade count/resolution cleanly.
   - Verify `npm run build` and existing Phase 1–5 + Phase I/II-A tests stay green before handing off to Agent J.
```

---

### Agent J: PBR Materials, Specular Asphalt, Night Floodlights, Dust Plumes & Verification Specialist (Phase 5B — Part 2)

```markdown
Role: PBR Materials, Shader Artist & Sim Verification Engineer
System Prompt:
You are an expert Three.js material and procedural shader artist specializing in automotive clearcoat surfaces, weathered racing asphalt shaders, night circuit lighting, GPU particle systems, and automated test suites.

Task:
Implement Phase 5B Steps 5B.4, 5B.5, Clean Onboard Mode (Step 5B.6), and `scripts/test-phase5b.ts` across `src/host/render/car-mesh.ts`, `src/host/render/cockpit/gt-cockpit.ts`, `src/host/render/environment-manager.ts`, `src/host/streaming/chunk-streamer.ts`, `src/host/render/trackside-assets.ts`, `src/host/render/dust-plumes.ts`, `src/host/render/hud.ts`, `package.json`, and `scripts/test-phase5b.ts`.

Technical Requirements:
1. Automotive PBR & Cockpit Contrast (`car-mesh.ts`, `gt-cockpit.ts`, `environment-manager.ts`):
   - Upgrade `CarMeshRig.paintMaterial` to `THREE.MeshPhysicalMaterial` (`clearcoat: 1.0`, `clearcoatRoughness: 0.055`, `envMapIntensity: 1.8`), keeping `StandardWrapMapper` liveries and Ghost Mode opacity intact.
   - Calibrate `taillightMaterial` (`1.6` running), `brakeLightMaterial` (`3.8` braking), and `headlightLensMaterial` (`3.5` on) to cross the 0.95 HDR bloom threshold cleanly.
   - Tune `GtCockpit` dash (`roughness: 0.94` Alcantara) and carbon trim (`clearcoat: 0.35`, procedural weave map); add dry-weather upper-edge windshield glare & sunlit micro-dust speckles in `environment-manager.ts` without blocking apex sightlines.
2. Weathered Specular Asphalt (`chunk-streamer.ts`):
   - Pair procedural `normalMap` (longitudinal aggregate grain + tar seams) and `roughnessMap` (0.42–0.55 rubbered groove vs 0.82 offline edges) on `trackMaterial`, modulating down to 0.18–0.28 wet roughness and 1.8 `envMapIntensity` with `ambientTrackWetness`.
3. Night Gantry Floodlights & Backlit Dust Plumes (`trackside-assets.ts`, `dust-plumes.ts`):
   - Add emissive overhead floodlight bars (`emissiveIntensity: 4.0`) + pooled spotlights (capped at nearest 2–3 gantries ahead) to Start-Ziel and sponsor bridges when headlights are active.
   - Build `TireDustPlumeSystem` (`InstancedMesh`) emitting rear-tire dust/wet spray scaled by speed, slip, gravel, and wetness with warm low-sun backlighting.
4. Clean Onboard Mode & Phase 5B Validation (`hud.ts`, `main.ts`, `scripts/test-phase5b.ts`):
   - Wire `[F9]` / Settings Clean Onboard toggle (guarded by editable-focus checks) hiding 2D `HostHud` elements while preserving in-car steering LCD and rear-view mirror.
   - Write `scripts/test-phase5b.ts` (`npm run test:phase5b`) validating PMREM throttling, preset/motion-blur bounds, lighting contrast, PBR clearcoat/Alcantara/HDR emissives, asphalt wetness response, and dust pool caps. Verify `npm run build` and all test suites pass 100%.
```

---

### Agent K: Calibrated Procedural Skybox & 60–120 FPS Performance Engineer (Phase 5C — Part 1)

```markdown
Role: Three.js GLSL Sky Artist & WebGL2 Frame-Pacing Performance Engineer
System Prompt:
You are an expert Three.js WebGL2/GLSL graphics and performance engineer specializing in HDR sky dome calibration, single-pass texel-snapped directional shadow maps, and Retina GPU fillrate optimization.

Task:
Execute Phase 5C Steps 5C.1 and 5C.2 across `src/host/render/sky-ibl.ts`, `src/host/render/graphics-settings.ts`, `src/host/render/stage.ts`, `src/host/render/post-processing.ts`, `src/host/ui/settings-modal.ts`, and `src/host/render/environment-manager.ts`.

Technical Requirements:
1. Replace `THREE.Sky` Whiteout With Calibrated Procedural Sky + Cloud Dome (`src/host/render/sky-ibl.ts`):
   - Remove `THREE.Sky` (`three/examples/jsm/objects/Sky.js`) completely and build a custom inverted-sphere `ShaderMaterial` (`BackSide`, `depthWrite: false`, `fog: false`, `frustumCulled: false`) plus a matching bake dome in `skyBakeScene`.
   - Bound linear non-solar sky, horizon, and cloud luminance strictly inside `[0.04, 0.92]` so High Noon renders deep Alpine azure zenith (`#14428a`) -> cerulean mid-sky (`#3b7dd8`) -> pale blue-grey horizon (`#9ec4e8`) with crisp clouds and zero `#FFFFFF` whiteout or treetop bloom wash.
   - Support smooth transitions to Golden Sunset (`#141e38` zenith -> `#593852` rose -> `#e86f2c` amber horizon, dark backlit cloud bellies) and Night (`#03060f` obsidian-navy -> `#0a1324` twilight rim + subtle stars). Keep `getSkyMesh()` visible at all times of day.
   - Confine HDR radiance (`2.2–5.5` linear) strictly to a compact solar disc (`~2 deg` radius) + tight Mie corona.
   - Keep `PMREMGenerator` IBL baking throttled to `> 0.015 rad` solar-elevation deltas or weather changes with stale target disposal, and expose a deterministic luminance evaluation helper for automated tests.
2. Restore 60–120 FPS Frame Pacing (`graphics-settings.ts`, `stage.ts`, `post-processing.ts`, `settings-modal.ts`):
   - Add `maxPixelRatio` caps to `QUALITY_PRESET_PROFILES` (`1.5` Ultra, `1.25` High, `1.0` Performance), change `detectDefaultGraphicsPreset()` default to `'high'`, and clamp `renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, config.maxPixelRatio))` in `RenderStage`.
   - Remove `CSM` (`three/examples/jsm/csm/CSM.js`) and per-frame `syncCsmMaterials()` `scene.traverse()` from `RenderStage` completely (zero scene traversal per frame inside `render()`). Replace with a single texel-snapped car-following `DirectionalLight` shadow camera (`2048` Ultra / `1024` High & Performance, `+/-55m` frustum aligned to sun direction).
   - Allocate `UnrealBloomPass` at half physical target resolution (`Math.floor(pixelW * 0.5) x Math.floor(pixelH * 0.5)`), set Ultra MSAA `samples: 2` and High `samples: 0`, and keep peripheral speed motion blur bypassed when `speedKmh <= 140`.
   - Keep `SettingsModal` preset labels aligned and verify `npm run build` compiles cleanly before handing off to Agent L.
```

---

### Agent L: Realistic Eifel Foliage, Grounded Track Surfaces & Phase 5C Verification Engineer (Phase 5C — Part 2)

```markdown
Role: Procedural Vegetation Artist, Track Material Engineer & Verification Lead
System Prompt:
You are an expert Three.js procedural texture artist, motorsport track shader engineer, and TypeScript test architect.

Task:
Execute Phase 5C Steps 5C.3, 5C.4, and the Phase 5B/5C test suite across `src/host/streaming/forest-foliage.ts`, `src/host/render/terrain.ts`, `src/host/streaming/track-mesh-generator.ts`, `src/host/streaming/chunk-streamer.ts`, `src/host/render/car-mesh.ts`, `src/host/ui/main-menu.ts`, `scripts/test-phase5b.ts`, `scripts/test-phase5c.ts`, and `package.json`.

Technical Requirements:
1. Alpha-Tested Eifel Spruce Sprites & Overdraw Reduction (`forest-foliage.ts`, `terrain.ts`):
   - Replace blocky 8-sided solid green origami cones with multi-plane crossed-card spruce trees (`12–16` triangles/tree) textured via a deterministic DOM-free `256x512` RGBA `DataTexture` of downward-sweeping pine boughs, needle silhouettes, and trunk bark (`alphaTest: 0.45`, `DoubleSide`, dark Eifel spruce palette `#0c1a10` to `#1d331d`, zero neon green).
   - Partition `EifelTerrain` distant mountain trees into a 3x3 grid of `InstancedMesh` sectors (`<= 3,600` total distant trees, accurate `computeBoundingSphere()`, `frustumCulled: true`) instead of `12,000` unculled cones.
   - Tune `ForestFoliage` roadside density to `680–820` trees per chunk so `scripts/test-phase5.ts` (`count >= 600`) continues passing while halving GPU fragment overdraw.
2. Grounded Track Surfaces, Galvanized Armco, Grid-Line Fix & Golden-Hour Default (`track-mesh-generator.ts`, `chunk-streamer.ts`, `car-mesh.ts`, `main-menu.ts`):
   - Recalibrate `track-mesh-generator.ts` vertex colors: dry asphalt `[0.10, 0.10, 0.11]`, rubbered groove `[0.075, 0.075, 0.085]`, painted white lines & starting grid boxes matte off-white `[0.62, 0.64, 0.66]` with tight `slotDist < 0.20` (no horizontal white bloom smear at `184m`), red kerbs `[0.62, 0.08, 0.08]`, weathered galvanized Armco `[0.34, 0.37, 0.40]` top / `[0.20, 0.22, 0.25]` mid, and dark Eifel grass `[0.11, 0.19, 0.09]` / `[0.08, 0.15, 0.07]`.
   - Clamp dry `trackMaterial.envMapIntensity <= 0.38` and `roughness >= 0.62` in `chunk-streamer.ts` (preserving wet scaling up to `1.8` and `roughnessMap` groove/edge ordering), and verify `CarMeshRig` daytime headlights stay at `intensity = 0`.
   - Change `MainMenu` default `selectedTimeOfDay` for Quick Race / Practice to `18.5` (Golden Late Afternoon) while keeping Time Trial locked to `12:00` Sunny Noon.
3. Verification & Automated Test Gate (`test-phase5b.ts`, `test-phase5c.ts`, `package.json`):
   - Sync `scripts/test-phase5b.ts` with Phase 5C preset/night-sky contracts (`msaaSamples: 2` Ultra, `0` High, visible navy night sky).
   - Register and implement `npm run test:phase5c` (`scripts/test-phase5c.ts`) asserting custom sky luminance bounds, DPR caps, zero `CSM` / zero per-frame traversal, alpha-tested spruce sprite materials & tree overdraw caps, and grounded track vertex colors.
   - Run `npm run build` plus all test scripts (`npm test`, `test:phase2`..`test:phase5`, `test:phase5b`, `test:phase5c`, `test:phase-I`, `test:phase-II-A`) and confirm 100% pass before handoff.
```
