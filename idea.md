# Full of Water

> Formerly "Dual-Screen Web Racer". Living design doc. New ideas get added here as they come up, and every change gets a line in the [Changelog](#changelog).
> Technical review, spec sheet and open questions are in [spec.md](spec.md).
> Implementation roadmap and agent prompts are in [implementation.md](implementation.md).

**Status:** **Web Track ACTIVE (Phase 5E Complete & Validated; Tier 1–2 Streaming & Runtime Optimizations; Multiplayer ACC HUD Polish, TURN Relay Fallback & Realism Refinements).** Phase 1 Complete; Phase 2 Authentic Surveyed Nürburgring Nordschleife & 24h Layout Live; Phase 3 Advanced Motorsport Systems Complete & Validated; Phase 4 Private Multiplayer, Start Procedures & Recovery Complete & Validated; Phase 5 Nürburgring & Car Ultra-Realism Complete & Validated; Phase 5B, 5C, 5D & 5E Complete & Validated; Phase 6 Multiplayer Gameplay, Qualifying, Timing & Results Complete & Validated; Phase 7 Multi-Class & Global Tracks Roadmap. **Roman Numeral Track:** Phase I (Driver Identity, Database & Global Hotlap Leaderboards) Complete & Validated; Phase II-A (Serverless WebRTC Multiplayer & Hermite Interpolation) Complete & Validated; Phase II-B (TURN Relay Fallback & Cloud Multiplayer Polish) Active.
**Last updated:** 2027-01-01 (Universal Metric/Imperial unit toggle, Upstash Redis permanent persistence live, Top-20 rival ghost racing from Leaderboards; Monza barrier placement and rendering performance, pit lane, runoff and forest grounding, satellite-verified Monza barriers, kerbs, and 2024 runoff calibration; rain and tyre spray, twin beams in fog, dynamic headlight exposure and dense fog, 83-car NLS/N24/Le Mans expansion, 64-car `nls` grid on Nordschleife/24h & MP paddock, 48% loading fix)

Previous entry dated 2026-12-30 (Nürburgring GP-Strecke, Nordschleife, and 24h brought to Spa-spec)

---

## 1. Core Vision & Platform Hook

A gritty, sim-lite racing platform running directly in the browser. The main monitor is the cinematic windshield: a driver-side cockpit view. The player's smartphone or tablet acts as the steering column and tactile controller, held in landscape like a controller and connected over the local network with minimal latency.

The HUD lives on the big screen, like in desktop racing games: icons along the top, displays inside the cockpit, and overlays such as a 3D radar showing how close the next car is.

### The Handling Philosophy
Grounded, planted, and heavy. Calibrated directly against real 1:1 Porsche 911 RSR/GT3 R onboards:
- **High-Downforce Planted Aero (+20% Downforce, $C_L A = 3.42\text{ m}^2$, 45% Front Aero Balance):** Delivers over 1,020 kg of downforce at 250 km/h, enabling high-speed sweeping corners (Schwedenkreuz, Flugplatz, Mutkurve, Pflanzgarten) to be taken completely flat out without washing wide into the guardrails.
- **Low-Speed Trail-Braking Understeer Elimination:** Rebalanced brake bias from 57% to 52% front, matching the rear-mid engine mass distribution. Steer-aware motorsport ABS pressure modulation relieves front brake line pressure down to 35% during corner entry, preserving up to 71% of the front tires' lateral friction circle ($F_y$) for crisp turn-in bite while braking.
- **Front Mechanical Grip & Steering Lock Authority:** Upgraded front tire lateral Pacejka friction $D$ from 1.68 to 1.78 and extended full-lock steering sensitivity threshold to 85.0 km/h with 42% high-speed lock authority.
- **Gradual Speed-Sensitive Keyboard Steering, Asymmetric Unwinding & Instant Slide Correction:** Eliminates binary full-lock snaps while providing ample cornering lock (8.5°–9.5° front wheel authority at 200+ km/h). Implements asymmetric steering kinematics: progressive turn-in build-up (3.2/s low down to 2.0/s at 240 km/h for micro-tap precision), ultra-fast return-to-center upon key release (12.0/s, unwinding in ~0.04s to eliminate the "locked in turn" sensation), instant counter-steer correction upon pressing the opposite key (16.0/s, crossing zero in <50ms to immediately catch slides), 480°/s physical steering rack slew speed, and 14.0x ESP active counter-torque (delivering 2,000–6,000 Nm) that stops oversteer yaw rate divergence in <100ms.
- **Independent 1:1 Wheel Steering:** Phone/wheel steering is authoritative whenever connected, including centered input, and maps directly to the car's full steering lock without WASD filtering, speed-sensitive lock reduction, velocity-referenced counter-steering, or rack slew limiting. WASD keeps its own keyboard-specific response.

Simple gas and brake must be enough to drive fast, like driftmas.io (WASD/arrow keys only) and Monoposto. The physics has to be intuitive enough that on/off pedals plus assists work cleanly.

### Look & Feel & Hardware Target
- Target hardware: Apple Mac with M4 Pro chip and Windows laptops/desktops in browser.
- Display: 4K 60 Hz external monitor and 120 Hz MacBook ProMotion display.
- Graphics target: **High-contrast cinematic photorealism** modeled on real-world GT3 sunset/night onboards and modded *Assetto Corsa* (CSP + Pure/Sol post-processing), anchored by the 4 user-supplied Instagram reference benchmarks (`DdMURAdMf55`, `DeB-PNRKJuG`, `DeckpaMNqZM`, `DgRGSAHB-8g`).
- **Cosa Racing Visual & Nordschleife Reference (`@cosaracing`):** Favor cleaner, simpler low-poly car presentation with cohesive lighting over noisy textures, paired with a 1:1 Nordschleife featuring accurate elevation, distant Eifel valley terrain, trackside details, and kerbs.

### 1.4 Architectural Crossroads: Native Application Suite vs. Web Platform

User request & directive:
> "i want us to rethink architecture. If web is too heavy im totally fine with an actual app to achieve the realism and graphics etc"

#### 1.4.1 Honest Assessment: Where the Web Ceiling Lies
The web stack (Three.js WebGL2/WebGPU + Rapier3D WASM + Mobile Safari) proved that a browser-based sim racer can achieve playable framerates, 4-track streaming, and low-latency mobile control. However, when aiming for **Assetto Corsa Competizione (ACC) / Gran Turismo 7 level visual realism, physical immersion, and rock-solid 120 FPS on Apple Silicon M4 Pro**, the web architecture encounters hard platform boundaries:

1. **Rendering & Shader Ceiling:**
   - **WebGL2 / WebGPU vs. Metal 3:** WebGL2 is structurally equivalent to OpenGL ES 3.0 (from 2012). It lacks compute-driven geometry pipelines, mesh shaders, GPU-driven occlusion culling, hardware ray-traced reflections/ambient occlusion, and temporal super-resolution (MetalFX / DLSS). WebGPU brings modern compute shaders, but browser canvas presentation and memory sandboxing introduce fixed compositing overhead in macOS WindowServer.
   - **Native Metal 3 on M4 Pro:** Direct access to Apple Silicon unified memory (sharing up to 48 GB RAM at 273 GB/s between CPU and GPU without bus copies), MetalFX Temporal Upscaling, hardware ray tracing, clustered forward+ lighting for 100+ night headlights, and native HDR10 wide-color output.

2. **Garbage Collection & Frame Pacing:**
   - In JavaScript, even with physics in WASM, Three.js scene graphs, matrix transforms, and UI event loops trigger V8 garbage collection cycles. A 3–6ms GC collection drops frames at 120 Hz, causing micro-stutters during 260+ km/h runs through Hatzenbach or Döttinger Höhe.
   - Native code (Swift, Rust, C++) operates with deterministic memory management (zero GC pauses), guaranteeing microsecond-consistent frame presentation.

3. **Mobile Controller Fidelity & Haptic Feedback:**
   - **Mobile Safari Limitations:** Web browsers cannot access the Apple Taptic Engine via `CoreHaptics`. Web vibration APIs are either unsupported on iOS or limited to blunt vibration pulses. Furthermore, Safari clamps orientation event polling to 60 Hz and requires HTTPS certificates and wake-lock hacks.
   - **Native iOS App:** A native iOS controller app accesses high-frequency 200 Hz `CoreMotion` sensor hardware and full **`CoreHaptics`**:
     - Pulsing ABS anti-lock brake shudder directly into the left thumb pad.
     - Distinct sharp curb strike impacts when mounting FIA kerbs.
     - High-frequency carcass slip vibration as front tires approach the Pacejka friction limit.

4. **Zero-Configuration Device Discovery & Physical Tethering:**
   - Web pairing requires QR codes, ephemeral 6-digit tokens, and WebRTC signaling servers.
   - A native macOS + iOS app connects with **zero configuration via Apple Bonjour / Network.framework (MultipeerConnectivity)** over local Wi-Fi or Bluetooth, or over a direct USB-C cable delivering **$< 0.2\text{ ms}$ wired latency**.

#### 1.4.2 Native Architecture Candidates

| Dimension | Candidate 1: Swift + Metal 3 (Pure Apple Silicon Native) | Candidate 2: Rust Native (wgpu + Native Rapier3D) | Candidate 3: Dedicated Engine (Unreal Engine 5.5 / Godot 4) | Current: Web (Three.js + Rapier WASM) |
| :--- | :--- | :--- | :--- | :--- |
| **Host Runtime** | Native macOS App (Swift / AppKit) | Native executable (Rust) | Unreal Engine 5 Mac build | Web browser (Vite + Three.js) |
| **Graphics API** | Pure Metal 3 (MetalFX, Ray Tracing) | wgpu (Metal on macOS, Vulkan on PC) | Nanite, Lumen, Virtual Shadow Maps | WebGL2 / experimental WebGPU |
| **Physics Engine** | Native Rapier3D / Jolt Physics (C++/Swift) | Native Rapier3D (Rust SIMD multithreaded) | Chaos Vehicle Physics | Rapier3D WASM (single-threaded) |
| **Physics Rate** | 500–1,000 Hz sub-stepped | 500–1,000 Hz sub-stepped | 120–240 Hz | 240 Hz clamped |
| **iPhone Controller** | Native iOS app (CoreMotion + CoreHaptics) | Native iOS app (CoreMotion + CoreHaptics) | Native iOS app or OSC/UDP companion | Mobile Safari web page |
| **Device Connection** | Bonjour / Network.framework / USB-C | UDP socket / Bonjour / USB-C | OSC / UDP / WebSockets | WebRTC DataChannel / WebSocket |
| **Haptic Feedback** | Full Taptic Engine (`CoreHaptics`) | Full Taptic Engine (`CoreHaptics`) | Full Taptic Engine (`CoreHaptics`) | None (unsupported in iOS Safari) |
| **Frame Delivery** | Locked 120 FPS at 4K (Zero GC) | Locked 120 FPS at 4K (Zero GC) | 60–120 FPS (heavier footprint) | 60–120 FPS (occasional GC hitches) |
| **Distribution** | macOS DMG / Mac App Store / GitHub | Single binary / GitHub releases | Packaged App / Steam / Epic Store | Instant web link (zero install) |

#### 1.4.3 Modular Assets Preserved Across Any Architecture
Moving to a native app does not require starting from scratch. All mathematical models, surveyed datasets, and 3D assets created to date are 100% modular and engine-agnostic:
1. **Surveyed Circuit Geometry:** The 4,142-point Nordschleife, 4,853-point 24h Gesamtkurs, and 719-point GP-Strecke centerline splines, banking vectors, and SRTM DEM elevation matrices (`tracks/nordschleife/osm_nordschleife.json`, `tracks/24h/osm_24h.json`, `tracks/gp/osm_gp.json`, `tracks/nordschleife/dem.json`) are pure mathematical coordinates that load directly into any native mesh generator.
2. **Vehicle Physics Formulation:** The Pacejka 94 tire friction formulas, 3-zone brake thermal models, Hewland sequential transmission gear ratios, aerodynamic drag/downforce polars, and anti-roll bar calculations (`src/host/physics/*`, `src/common/vehicle-registry.ts`, `public/assets/cars/porsche_992_rsr/profile.json`) are mathematical equations that port directly into Swift, Rust, or C++.
3. **3D Assets & Liveries:** The Karol Miklas Porsche 911 RSR GLB (`public/assets/cars/porsche_992_rsr/model.glb`), sponsor bridges, Armco barriers, and `StandardWrapMapper` UV mapping logic ingest directly into Godot, Unreal Engine, Metal, or wgpu.
4. **Cloud Leaderboards & Accounts:** The Vercel serverless database and driver account APIs (`src/server/*` — `/api/leaderboard`, `/api/profile`, `/api/laps`) remain fully operational and serve as the cloud backend for native desktop clients.

#### 1.4.4 Cross-Platform Native Pivot (macOS + Windows) & ACC-Level Realism Strategy

User request & directive:
> "lets pause web development. I need this to be macos and windows so my friends can play with me. lets think about how we approach this with realism to assesto corsa competitizon and real life graphics and physics realism"

1. **Architectural Shift & Constraints:**
   - **Web Track Paused:** Browser-based feature work (`src/`, `api/`, `public/`) is paused in favor of a native cross-platform desktop client.
   - **macOS + Windows Multiplayer Parity:** Because friends play on Windows PCs while development runs on an Apple M4 Pro MacBook Pro (24 GB Unified Memory, **24 GB currently available** on the 460 GB SSD, Xcode 26.1.1 installed), **macOS-only Swift + Metal 3 is eliminated as the desktop host runtime**. Native Swift/CoreHaptics remains valuable strictly as an optional iOS phone-controller companion app.

2. **Core ACC Principle — Decoupled 400 Hz Native Simulation Core:**
   - Do not use built-in engine arcade vehicle physics (neither Unreal Chaos Vehicle nor Godot `VehicleBody3D`).
   - Follow how Kunos Simulazioni engineered *Assetto Corsa Competizione*: build a **standalone, headless-testable, fixed-timestep 400 Hz simulation core in C++ or Rust** compiled identically for macOS (`arm64`) and Windows (`x86_64`), strictly separated from rendering and UI.
   - Because physics runs in its own deterministic numeric library, Mac and Windows clients compute identical tire forces, aerodynamics, and lap telemetry regardless of display refresh rate.

3. **Cross-Platform Engine Candidates (macOS + Windows):**

| Dimension | Candidate A: Godot 4.4+ + Custom C++/Rust 400 Hz GDExtension Core *(Recommended)* | Candidate B: Unreal Engine 5 + Custom C++ 400 Hz Core | Candidate C: Pure Rust Native (`wgpu` / Bevy) + 400 Hz Core |
| :--- | :--- | :--- | :--- |
| **Rendering Backend** | Native Metal (macOS) + Vulkan / D3D12 (Windows) via Forward+ | Metal (macOS) + D3D12 (Windows) with Lumen GI & Nanite | `wgpu` (Metal on macOS, Vulkan/DX12 on Windows) |
| **Disk Footprint & Host Fit** | ~1.5 GB total toolset; installs cleanly within current **24 GB free SSD** | 70–120 GB; cannot fit on current **24 GB free SSD** without cleanup or external Thunderbolt SSD | ~2 GB toolchain (`rustc`/`cargo`) |
| **Packaging & Friend Distribution** | Automated macOS `.app` and Windows `.exe` builds via GitHub Actions CI | Cannot package Windows `.exe` from macOS locally; needs Windows PC or large Windows cloud runner | Cross-compiles tiny native binaries via CI |
| **Asset Pipeline & Git Workflow** | First-class `.glb` import (`model.glb`), ACES Filmic HDR, text-based `.tscn`/`.tres`/`.gdshader` (clean diffs) | Photoreal Lumen/Nanite out of the box, Fab/Megascans library; binary `.uasset`/`.umap` files slow code-first iteration | Requires building PBR materials, terrain streaming, volumetric rain, and shader editors from scratch |

4. **The 5 Pillars of ACC & Real-Life Realism:**
   - **Pillar 1 — Physics (400 Hz Decoupled Core):**
     - *5-Point Swept Tire Contact Patch:* Multi-ray / swept sphere volume instead of a single center ray so tires roll and climb physically over sawtooth FIA kerbs and Caracciola-Karussell slabs.
     - *Pacejka MF 6.1 / Brush Model & 3-Layer Tire Thermodynamics:* Independent surface, carcass, and core temperatures coupled to live PSI targets (`26.5–27.5 PSI`), graining, blistering, and lockup flat-spots, evolving directly from our existing Pacejka and thermal foundations.
     - *Double-Wishbone Suspension Kinematics & 4-Way Dampers:* Dynamic camber gain under bump/roll, anti-dive/anti-squat geometry, mechanical caster trail generating real pneumatic/mechanical self-aligning torque ($M_z$) for FFB wheels, plus 4-way slow/fast bump and rebound damping with progressive bump stops.
     - *2D Ride-Height Aerodynamic Maps:* $C_L(h_f, h_r)$ and $C_D(h_f, h_r)$ lookup maps across dynamic front and rear splitter heights so pitching under braking and high-speed compression at Fuchsrohre alter aero balance dynamically.
     - *Bosch-Style Electronics & Driveline:* Multi-stage ABS (maps 1–12), separated TC1 (slip threshold) and TC2 (torque cut severity), and mechanical Coast/Power ramp clutch limited-slip differential (LSD).
   - **Pillar 2 — Real-Life Graphics Pipeline:**
     - ACES Filmic HDR tone mapping with physical lux auto-exposure (tunnel/shade eye adaptation).
     - Multi-layer track surface shaders combining rubbered racing-groove darkening, longitudinal asphalt micro-normals, tar seams, and height-based wet puddles with screen-space reflections and a dynamic drying line.
     - Dual-layer clearcoat automotive paint, anisotropic carbon weaves, matte Alcantara cockpit materials, incandescent thermal brake disc glow, volumetric rain spray, and headlight cones.
     - Track fidelity upgrade path from surveyed OSM+SRTM (`dem.json`) to higher-resolution LiDAR/DEM heightfields with zero seam clipping.
   - **Pillar 3 — Acoustic Engine:**
     - **FMOD Studio** (free indie tier, native macOS & Windows) or native C++/Rust granular multi-sample synthesizer loading isolated on-load, off-load, intake, exhaust, cockpit, and exterior recordings — layered with straight-cut gearbox mesh whine, brake squeal, chassis gravel pings, kerb thumps, and pneumatic upshift pops (preserving our `docs/skills.md` headphone-safe filtering curves).
   - **Pillar 4 — Universal Input Stack:**
     - Native DirectInput / macOS IOKit / SDL3 Force Feedback wheels driven directly by simulated self-aligning torque ($M_z$).
     - Gamepad and progressive keyboard steering.
     - Local UDP / Bonjour Phone-as-Steering-Wheel supporting an optional native Swift iOS companion (200 Hz `CoreMotion` + `CoreHaptics`) plus a lightweight browser QR fallback for friends on Android or Windows.
   - **Pillar 5 — Cross-Platform Multiplayer (macOS $\leftrightarrow$ Windows):**
     - Native UDP transport (ENet, Quinn QUIC, or Steam Networking Sockets) paired with a lightweight headless dedicated server sharing the identical 400 Hz physics library.
     - 60 Hz snapshot streaming driving Hermite cubic spline interpolation, synchronized rain/drying line states, toggleable Ghost Mode or physical collision mode, and integration with our existing Vercel cloud driver accounts and Top 25 leaderboards API.

#### 1.4.5 Multi-Machine Mac + Windows Workflow, Industry Engine Survey & Open-Source Libraries

User request & directive:
> "i have a windows laptop as well, but gemini chats dont sync accross devices so maybe some sort of agent interface/checkout system through github. before I decide to proceed with any of the option, what engine does ACC and other games run on? also is there any open source libraries we can try to take advantage of?"

1. **Dual-Machine Availability (macOS M4 Pro + Windows Laptop):**
   - Having a Windows laptop alongside the MacBook Pro M4 Pro directly enables local Windows builds (including Unreal Engine 5 `.exe` packaging if the Windows laptop has a dedicated GPU and sufficient free disk space) and side-by-side macOS $\leftrightarrow$ Windows multiplayer testing.

2. **GitHub-Backed Agent Checkout / Handoff Protocol (Proposed — `P23`):**
   - Because local AI chat histories do not sync across machines, continuity can move into Git via a tracked handoff file (`.agent/HANDOFF.md`) plus explicit check-in/checkout instructions in `AGENTS.md`:
     - **Check-In (before switching laptops):** Ask the active agent to check in. It writes current git branch, active machine, exact work-in-progress state, resolved/open decisions, next concrete steps, and verification commands into `.agent/HANDOFF.md`, updates `idea.md`/`spec.md`, commits, and pushes to GitHub.
     - **Checkout (on the other laptop):** Run `git pull` (or ask a fresh chat on the second machine to `"checkout"`). The agent pulls latest, reads `.agent/HANDOFF.md`, `idea.md`, and `spec.md`, checks local compilers/tools, and resumes with zero lost project context.

3. **Sim-Racing Industry Engine Reference (Researched 2026-11-25):**
   - *Assetto Corsa Competizione (ACC):* **Unreal Engine 4** (rendering/UI shell) paired with **Kunos Simulazioni's custom 400 Hz C++ physics engine** (not Unreal's built-in vehicle physics).
   - *Assetto Corsa EVO (AC EVO):* **Proprietary in-house C++ engine** — Kunos left Unreal Engine behind to gain full control over frame pacing, PBR/volumetric weather, VR, and triple-screen rendering.
   - *Rennsport:* **Unreal Engine 5** (graphics) + custom/licensed sim-physics pipeline.
   - *iRacing:* **Proprietary in-house C++ engine**, paired with their bespoke **Spark** rendering upgrade for modern lighting/night circuits.
   - *Le Mans Ultimate / rFactor 2:* **isiMotor 2.5** (Studio 397) + **Real Road 3.0** dynamic rubbering/wet track surface.
   - *Automobilista 2 (AMS2):* **MADNESS Engine** (from Slightly Mad Studios), heavily modified by Reiza Studios with the custom **Seta** tire model.
   - *EA Sports WRC:* **Unreal Engine 4** (adopted for long multi-kilometer rally stages); *F1 24 / 25:* Codemasters' proprietary **Ego Engine**.
   - *Gran Turismo 7 & Forza Motorsport:* **Proprietary in-house engines** (Polyphony Digital / Turn 10 Studios).
   - *BeamNG.drive:* **Proprietary C++ soft-body node-and-beam physics core** (originally paired with a modified Torque 3D rendering shell).

4. **Permissive Open-Source Library Stack (Researched 2026-11-25):**
   - **Physics & Vehicle Dynamics:**
     - **Jolt Physics** (C++, MIT): Multi-threaded rigid-body + `VehicleConstraint`; officially integrated into **Godot 4.4+** as a built-in engine module (and default 3D physics in Godot 4.6), with upstream Metal compute shader support in Jolt 5.6.
     - **Rapier3D** (Rust, Apache-2.0): Familiar cross-platform native rigid-body physics.
     - **Project Chrono (`Chrono::Vehicle`)** (C++, BSD-3): University of Wisconsin-Madison multi-body vehicle dynamics module implementing **Pacejka PAC02, TMeasy, and FTire** tire models, multi-link wishbone suspensions, drivetrains, and differentials.
     - **Open-Car-Dynamics** (C++, TUM/FTM): Modular compile-time vehicle dynamics library.
     - *Reference-Only GPL Sims (Study math only unless GPL licensing is wanted):* **VDrift**, **Speed Dreams / TORCS**, and **LibreCorsa**.
   - **Rendering Engine:**
     - **Godot 4.4–4.6** (MIT): Native Metal rendering backend on macOS (eliminating MoltenVK), Vulkan/D3D12 on Windows, and built-in Jolt Physics. *(Unreal Engine 5 is source-available rather than OSI open source, with a 5% royalty above $1M gross revenue.)*
   - **Audio & Acoustic Synthesis:**
     - **AngeTheGreat `engine-sim`** (C++, MIT/Open Source): Real-time 1D fluid-dynamics internal combustion engine audio synthesizer; ideal for offline/runtime authentic flat-six, V8, and V10 exhaust waveform generation.
     - **`miniaudio`** (C, MIT-0 / Public Domain): Single-header cross-platform audio I/O and DSP mixer (macOS CoreAudio + Windows WASAPI). *(Complemented by **FMOD Studio**, free for indie projects under $200k revenue.)*
   - **Force Feedback Wheels & Input:**
     - **SDL3** (zlib): Cross-platform wheel, pedal, gamepad, and `SDL_Haptic` force-feedback layer.
     - **OpenRacing** (`EffortlessMetrics/OpenRacing`, Rust, open source): 1 kHz real-time FFB and HID/USB wheel stack covering 150+ devices across 28 hardware vendors.
   - **Multiplayer Networking:**
     - **Valve `GameNetworkingSockets`** (C++, BSD-3): Battle-tested transport behind *CS2* and *Dota 2* providing encrypted reliable/unreliable UDP channels, packet pacing, and NAT traversal.
     - **ENet** (C, MIT) or **`quinn`** (Rust QUIC, MIT/Apache-2.0) for lightweight dedicated-server UDP loops.

#### 1.4.6 Return to Web Platform & Cinematic Photorealism Visual Benchmark (2026-11-28)

User request & directive:
> "nevermind i want to stick with web.
> https://www.instagram.com/p/DdMURAdMf55/?hl=en
> https://www.instagram.com/p/DeB-PNRKJuG/?hl=en
> https://www.instagram.com/p/DeckpaMNqZM/?hl=en
> https://www.instagram.com/p/DgRGSAHB-8g/?hl=en
> THIS is the quality I am aiming for"

1. **Platform Decision:**
   - The native macOS/Windows desktop pivot is **shelved** (`Section 1.4.1–1.4.5` retained as historical archive). **Web (Three.js)** remains the sole active platform so Mac and Windows friends can join instantly from any browser URL.

2. **Visual Benchmark Breakdown (4 Inspected Instagram References):**
   - `https://www.instagram.com/p/DdMURAdMf55/?hl=en` (`@racingpapi` — real Porsche 911 GT3 R sunset onboard at Hockenheimring): Warm peach/amber sunset fading to cool blue sky, steep HDR exposure split between crushed dark cockpit shadows and bright exterior asphalt, subtle windshield glare and dust speckles, matte Alcantara dash contrasted against woven carbon steering wheel, dark worn tarmac, bright red/white kerbs, and dark silhouetted treeline.
   - `https://www.instagram.com/p/DeB-PNRKJuG/?hl=en` (`@theheartofracing` — IMSA Petit Le Mans Aston Martin Vantage GT3 reel): Deep crushed blacks, golden-hour backlit dust plumes billowing behind rear tires, razor-sharp glowing red/orange LED taillight blades against matte carbon rear wings and diffusers.
   - `https://www.instagram.com/p/DeckpaMNqZM/?hl=en` (`@leon_groener` — real GT3 night racing): Moody navy-black twilight/night sky, harsh overhead track floodlight pools and flare, warm amber/red emissive taillight bloom and halation, rim-lit glossy flanks, and dark reflective asphalt catching headlights and ribbed apex kerbs.
   - `https://www.instagram.com/p/DgRGSAHB-8g/?hl=en` (`@rpd_dx` — modded *Assetto Corsa* Nürburgring Nordschleife with Custom Shaders Patch + Pure/Sol filter): Dramatic backlit sunset sky dome with golden-orange sun bloom bleeding over silhouetted pine trees, crushed dark interior/road contrast, rolling clearcoat sky reflections across the hood, and directional speed motion blur on tarmac and barriers.

3. **Three.js Renderer Audit (`src/host/render/stage.ts` & `car-mesh.ts`):**
   - Modded *Assetto Corsa* (`DgRGSAHB-8g`) achieves this exact aesthetic on a 2014 DX11 engine primarily through **lighting, sky reflections, material contrast, and post-processing** rather than ultra-dense polygons—meaning the look is achievable in Three.js.
   - Auditing `src/host/render/stage.ts` exposes four exact visual gaps today:
     1. Flat background color (`0x87ceeb`) instead of a physical atmospheric sky dome + backlit cloud layer.
     2. **Missing `scene.environment` IBL map**, leaving `car-mesh.ts` (`envMapIntensity: 1.5`) with zero real sky reflections across the bodywork.
     3. Raw `renderer.render(scene, camera)` with **no post-processing** (`EffectComposer`, HDR selective bloom/halation, filmic grading, or speed motion blur).
     4. Over-bright `0.7` hemisphere ambient fill and a single `80 m` orthographic shadow frustum washing out cockpit and treeline contrast.

4. **Phase 5B — 6-Layer Web Photorealism Overhaul (Proposed):**
   - **Layer 1 — Physical Atmospheric Sky Dome & Live `PMREMGenerator` IBL:** Preetham/Nishita scattering sky shader + backlit cloud layer + solar disc baked into `scene.environment` whenever time-of-day/weather changes so clearcoat paint, glass, and asphalt reflect golden-hour and twilight skies live.
   - **Layer 2 — HDR Post-Processing Pipeline (`EffectComposer` + `HalfFloatType` MSAA):** Selective HDR mipmap bloom (golden sun bleeding over pine treelines, LED taillight halation, night floodlight flare), CSP/Pure-style filmic S-curve grading (deep crushed shadows with punchy exterior highlights), and subtle lens vignette.
   - **Layer 3 — Cascaded Shadow Maps (`CSM`) & Cockpit Exposure Contrast:** Lower ambient wash (`0.22–0.32`) paired with 3-cascade shadows: tight cockpit roll-cage/wheel shadows (`0–30 m`), medium trackside detail (`30–180 m`), and silhouetted Eifel pine ridges (`180–550 m`).
   - **Layer 4 — PBR Material Contrast Overhaul:** Dual-layer `MeshPhysicalMaterial` clearcoat (`clearcoat: 1.0`, `clearcoatRoughness: 0.06`) on car paint, matte Alcantara dash (`roughness: 0.92`), woven carbon steering wheel, and subtle windshield specular glare + dust catching low sun.
   - **Layer 5 — High-Contrast Asphalt, Kerbs & Trackside Atmosphere:** Dark weathered asphalt with roughness/specular map (rubbered racing groove, grazing low-sun sheen, night wet reflections), crisp ribbed red/white kerbs, overhead night gantry floodlight pools, and genuine car-fixed red taillight blades with no trailing light pulses.
   - **Layer 6 — Velocity Motion Blur & Clean Onboard Mode:** Speed-coupled peripheral directional motion blur on passing asphalt/barriers at `180–300 km/h`, plus a toggleable clean No-HUD / Onboard camera matching the reference clips.
5. **Phase 5C — Skybox Whiteout Fix, 60–120 FPS Recovery & Photoreal Trackside Overhaul (2026-11-29):**
   - User feedback on live Phase 5B capture (`21 FPS`, `CLEAR • 12:00`, `184 m / T13`):
     > *"like the skybox is just pure white and its not what i envisioned. write new instructions to fix. also its feels veryy laggy not smooth 60 fps. very sluggish"*
   - **Fix 1 — Bounded Custom Atmospheric Sky + Volumetric Cloud Dome:** Replace `THREE.Sky` (`Sky.js`, whose raw `vSunE = 1000` / `pow(texColor, 1/2.4)` output clips `#FFFFFF` and bleeds white bloom over treetops) with a calibrated custom `ShaderMaterial` keeping sky, horizon, and clouds inside `[0.04, 0.92]` linear luminance (deep Alpine blue at Noon, indigo-rose-amber at Golden Sunset, deep navy + stars at Night) with HDR bloom confined to a tight solar disc.
   - **Fix 2 — 60–120 FPS Frame Pacing:** Add preset `maxPixelRatio` caps (`1.5` Ultra, `1.25` High default, `1.0` Performance), replace 3×2048 `CSM` + per-frame `syncCsmMaterials()` `scene.traverse()` with a single texel-snapped car-following directional shadow map, allocate `UnrealBloomPass` at half resolution, and set Ultra MSAA `samples: 2` (`0` on High).
   - **Fix 3 — Realistic Alpha-Tested Spruce Sprites & Overdraw Reduction:** Replace 8-sided origami cones with dark Eifel spruce crossed-card `DataTexture` sprites (`alphaTest: 0.45`, `#0c1a10`–`#1d331d`), cut distant mountain cones from `12,000` (`frustumCulled = false`) to `<= 3,600` across `3×3` frustum-culled sectors, and tune roadside chunks to `680–820` trees (`>= 600` test preserved).
   - **Fix 4 — Grounded Track Surfaces, Galvanized Armco & Golden-Hour Default:** Darken dry asphalt (`[0.10, 0.10, 0.11]`), weather painted markings & starting grid boxes (`[0.62, 0.64, 0.66]`, crisp `slotDist < 0.20` to eliminate the `184 m` left-lane white smear), darken Armco rails (`[0.34, 0.37, 0.40]`), clamp dry `trackMaterial.envMapIntensity <= 0.38`, and default Quick Race / Practice to Golden Late Afternoon (`18:30`) while keeping Time Trial locked to `12:00` Sunny Noon.

#### 1.4.7 Driftmas (`driftmas.slowroads.io`) Reference Benchmark & Phase 5D Parity Direction (2026-11-29)

User request & directive:
> *"https://driftmas.slowroads.io/ i really like this browser based racing game, its snow only but very realistic slipping etc nice skybox weather etc. can change all weather and also have leaderboard etc ghost car, very high fps feels very smooth and intuitive wasd controls. I want us to at least match this level but also incorporate phone steering etc"*

1. **Inspected Architecture & UX Findings (`https://driftmas.slowroads.io/`):**
   - **High-FPS Draw-Call & DPR Discipline:** Runs ~**68 draw calls**, 95 geometries, and ~375k triangles via spatial tile streaming with `Use native pixel density` **off** by default (1x CSS resolution + `Render scale` slider + optional HiDPI toggle) and an `F4` live telemetry/FPS sparkline overlay.
   - **Skybox & Horizon-Matched Fog:** Pairs clean analytical sky gradients with exact horizon-matched distance fog and snow-topped alpha-tested conifer cards so distant treelines fade softly into the horizon with zero pop-in or whiteout bloom.
   - **Single-Frame `[Q]`/`[E]` Weather & Time Cycle:** Cycles 8 sky/lighting/weather presets instantaneously on a single keypress (`Clear Night`, `Snowy Night`, `Crisp Overcast Daylight`, `Teal Fog / Blizzard`, `Clear Sunny Winter Day`, `Whiteout Snowy Day`, `Pink/Violet Sunset Dusk`, `Stormy Grey Snowy Dusk`), updating fog density, sky gradient, directional lighting, snowfall, and headlights in one frame.
   - **Controllable Progressive Slip & Spring-Damped Chase Feel:** Combines readable counter-steering traction loss (`Space` handbrake, progressive WASD steering assist + re-center sensitivity) with darkening tire marks on road surfaces, snow/spray plumes, directional car ground contact shadow, and spring-damped chase camera (`Camera smoothing` + speed-widening vertical FoV).
   - **Minimalist Floating HUD & Non-Occluding Wireframe Ghost:** Displays WR/Gold/Silver/Bronze targets (`Stats` modal + 5-split comparison bar at top center) and renders the active leaderboard/PB ghost car as a crisp translucent **wireframe mesh** so the driver sees the corner apex cleanly right through the ghost.

2. **Phase 5D — Proposed Driftmas-Parity Smoothness, Instant Weather Cycling, Slip Feel & Phone Steering Integration:**
   - **Pillar 1 — Instant `[Q]`/`[E]` Weather & Time-of-Day Cycling + Sky-Synced Fog (`src/host/render/`):** Bind single-frame `[Q]`/`[E]` hotkeys (respecting editable-focus guards and Time Trial lockouts) cycling through 8 atmospheric presets (Clear Noon, Overcast Mist, Teal Highland Fog, Golden Sunset Dusk, Twilight Storm, Clear Starry Night, Heavy Rain Night, plus optional Eifel Winter Snow) with exact horizon-color fog matching and an `F4` live FPS/draw-call/triangle overlay.
   - **Pillar 2 — 1x Default Render Scale Option & Low-Draw-Call Smoothness:** Add a `Render Scale` slider (`70%–100%`) and `Native Retina DPR` toggle (off or 1x-capped by default for 120 FPS consistency, matching Driftmas) alongside our fast Ultra/High/Performance presets.
   - **Pillar 3 — Progressive Drift/Slip Tuning, Wireframe Ghost Option & Floating Minimalist HUD:** Expose progressive rear-axle slip/handbrake (`[Space]`) oversteer balance tuned for both `WASD` keyboard and `iPhone/iPad` gyroscope steering, spring-damped chase camera with subtle speed FoV widening, wireframe translucent ghost car toggle (so ghost cars never obstruct corners), tire skid decals/tracks, and a Driftmas-clean HUD/split bar mode.

3. **Phase 5E — Slow Roads Visual/FPS Wins, Tear-Free Turning, Cookie Auth, 1-Click P2P & Low-Text Studio Menu (2026-11-29):**
   - **4-Variant Eifel Conifer Sprite Atlas (`forest-foliage.ts`, `terrain.ts`):** Packs 4 distinct silhouettes (classic Norway spruce, narrow alpine spire, broad mature fir, windswept pine) into a `1024×512` `DataTexture` indexed per instance via `aTreeVariant` at 1 draw call and 6 triangles per tree, with darkened root/base AO (`v < 0.20`).
   - **Baked Forest-Floor AO, World-Space Terrain Detail & Atmospheric Fog (`atmospheric-fog.ts`, `terrain.ts`, `track-mesh-generator.ts`):** Adds zero-cost canopy AO under trackside embankments and mountain trees, world-space procedural Eifel meadow grain + steep slate cliff strata in `terrain.ts`, and shared altitude-weighted + sun-scattered distance fog across track, terrain, and foliage.
   - **240 Hz Interpolated Pose & Tear-Free Turning (`main.ts`, `cockpit-cam.ts`, `car-mesh.ts`, `rear-view-mirror.ts`, `graphics-settings.ts`):** Captures `prevChassisPos`/`Quat` before each physics step, LERP/SLERPs by `physicsAccumulator / fixedDt` for render frames, locks Chase `camera.up` to world-up `(0, 1, 0)`, removes per-frame vector allocations, and sets `'high'` `maxPixelRatio: 1.0` with `4x` MSAA.
   - **Cold-Start-Proof Cookie Auth & 1-Click Multiplayer (`driver-database.ts`, `driver-manager.ts`, `webrtc-lobby.ts`, `main-menu.ts`):** Signs 30-day session tokens with HMAC-SHA256 for stateless rehydration across Vercel cold starts, remembers returning email/tag via `fullofwater_last_identity`, adds inline Create Room / Join Code + `?room=` URL auto-join and Copy Invite Link, and streamlines Main Menu into an obsidian studio rail + single-panel configurator without emojis.

---

## 2. Phase 1: MVP Proof of Concept (High-Speed Proving Ground & Controls)

Before tackling tracks or streaming, prove the core physical driving loop on a controlled flat environment.

### 2.1 Scope & Core Goal
Prove throttle, braking, and gyro steering with the mobile controller talking to the Mac over local HTTPS/WebSocket:
- Accelerate through all 6 sequential gears up to top speed ($300+\text{ km/h}$).
- Brake to a dead stop with ABS.
- Engage automatic reverse by holding the brake pedal when stopped.
- Steer smoothly with in-plane gravity sensing without vertical flipping.
- Maintain locked 60–120 FPS on Mac M4 Pro.

### 2.2 Environment: High-Speed Proving Ground & Runway
- **Dimensions:** $1,200\text{ m} \times 6,000\text{ m}$ (1.2 km wide $\times$ 6.0 km long flat plane).
- **Runway Straight:** $5,500\text{ m}$ marked straightaway ($36\text{ m}$ wide, 4 lanes) with starting launch box at $Z = 0\text{ m}$ and terminal mark at $Z = 5,000\text{ m}$.
- **1:1 Mathematical Distance Markings:**
  - Overhead steel truss gantries every $500\text{ m}$ with high-contrast signs (`500 M`, `1.0 KM` ... `5.0 KM`).
  - Trackside distance marker boards on both sides every $100\text{ m}$ (`100m`, `200m`, `300m`, etc.).
  - Centerline dashes at exact $10\text{ m}$ intervals ($6\text{ m}$ white dash, $4\text{ m}$ gap).
  - Transverse distance hash bars across runway every $100\text{ m}$ (white) and $500\text{ m}$ (yellow).
- **Handling Circles:** Concentric marked circles ($40\text{ m}$, $80\text{ m}$, $160\text{ m}$ radius) to measure steady-state lateral G-forces and slip angles.
- **Slalom Section:** Row of cones spaced $40\text{ m}$ apart along $X = -70\text{ m}$ to test steering responsiveness, chassis roll, and One Euro filter damping.
- **Boundary:** Perimeter solid Armco barrier collision mesh at boundaries.

### 2.3 Baseline Vehicle: Porsche 911 RSR-19 (992)
- **Engine:** Mid-rear 4.2 L naturally aspirated flat-six (515 PS @ 9,000 RPM, 470 Nm @ 7,200 RPM).
- **Top Speed:** ~298 km/h baseline aero drag limited; ~318 km/h with rear wing DRS flap open.
- **Aerodynamics:** High downforce front splitter, underbody diffuser, and swan-neck rear wing generating ~800 kg downforce at 250 km/h (42% front / 58% rear balance).
- **Transmission:** 6-speed Hewland sequential dog-ring gearbox with automated electro-pneumatic shifting matching real mechanical gear ratios:
  - 1st ($3.18$): $97.6\text{ km/h}$ at $8,800\text{ RPM}$
  - 2nd ($2.25$): $145.3\text{ km/h}$ at $8,800\text{ RPM}$
  - 3rd ($1.78$): $186.7\text{ km/h}$ at $8,800\text{ RPM}$
  - 4th ($1.48$): $226.2\text{ km/h}$ at $8,800\text{ RPM}$
  - 5th ($1.26$): $266.9\text{ km/h}$ at $8,800\text{ RPM}$
  - 6th ($1.10$): $298\text{ km/h}$ standard aero equilibrium ($8,500\text{ RPM}$), pulling to $318\text{ km/h}$ with low-drag/DRS trim. Hard rev limiter at $9,200 - 9,250\text{ RPM}$.
  - Shifts occur dynamically only when vehicle speed matches the mechanical gear ratio, preventing premature upshifts during wheelspin and providing downshift over-rev protection.
- **Braking System:** $6,800\text{ Nm}$ total caliper clamping torque ($3,876\text{ Nm}$ front, $2,924\text{ Nm}$ rear) with 57% front bias.
  - Stopping time ($300 \to 0\text{ km/h}$): $5.89\text{ s}$ ($\approx 223\text{ m}$, avg $1.44\text{ G}$).
  - Low-speed pad clamping below $4.3\text{ km/h}$ resolves the Pacejka low-speed singularity.

### 2.3.1 Authentic Porsche 911 3D Model & Dynamic Wheel Rig
User proposal: *"next work on the porsche model. Find a model online maybe and fit it into our system"*
- **Model Ingestion & Integration:**
  - Integrated high-fidelity open-source 3D model of the Porsche 911 Carrera 4S (992 generation) by Karol Miklas (CC-BY-SA 4.0), compressed with Draco geometry compression (`public/assets/cars/porsche_992_rsr/model.glb`, 3.5 MB).
  - Scaled ($1.03\times$) to match the authentic $2.51\text{ m}$ wheelbase, $1.98\text{ m}$ width, and $1.16\text{ m}$ height of the Porsche 992.
  - Aligned chassis body with Rapier physics center of mass and wheel arches ($Y = +0.24\text{ m}$, $Z = +0.12\text{ m}$).
  - Mounted the iconic carbon swan-neck aerodynamic rear wing and red endplates on the rear deck to complete the RSR track specification.
- **Dynamic 4-Wheel Animated Rig:**
  - Extracted 4 independent wheels from the model's front and rear axles into dedicated steering and spin hierarchies.
  - Red Brembo brake calipers remain fixed to the steering hub, turning with front steering while remaining stationary during wheel roll.
  - Alloy rims, ventilated brake discs, and Michelin tires spin dynamically around their local axle based on physical wheel angular velocity ($\omega \cdot dt$).
- **PBR Material Tuning & Exterior Paint Switcher:**
  - High-gloss car paint with clearcoat (`paint`), transparent windshield and windows with depthWrite disabled (`opacity: 0.25`) for crystal-clear cockpit sightlines, headlights, and LED taillight strip (`emissive: 1.5`).
  - Interactive paint color cycling via `[P]` hotkey or HUD button: Guards Red, Carrera White, GT Silver Metallic, Miami Blue, Speed Yellow, Racing Green, and Triple Black.

### 2.3.2 Dedicated Sim-Racing Main Menu, Interactive 3D Turntable Showroom & Prototype Roll Cage Decommissioning
User decisions:
- *"looks great we can get rid of our prototype roll cages now?"*
- *"also a simple main menu before we load into track where we can select track and car. so we can't change those unless we leave to main menu."*
- *"we should get like a platform to view the car when we select and switch liveries, interactive 3d swivel platform"*

- **Prototype Roll Cage Decommissioning:**
  - Removed procedural roll cage tubes (`leftPillar`, `rightPillar`, `headerBar`, `leftRoofBar`, `rightRoofBar`) and the windshield sunstrip banner from `gt-cockpit.ts` and `prototype-cockpit.ts`.
  - The authentic Porsche 911 GT3 RS 3D model now provides 100% factory cabin geometry, windshield curvature, and carbon roofline with zero clipping or protruding pipes.
- **Dedicated Sim-Racing Main Menu (Minimalist Luxury Motorsport Studio):**
  - User decision: *"need you to polish landing page. get rid of unecessary description texts, make as premium as possible"*
  - Dedicated initial menu overlay before loading into the circuit session, styled with deep obsidian carbon glass (`rgba(14, 15, 20, 0.84)`, `backdrop-filter: blur(24px) saturate(140%)`), subtle specular borders, and tabular monospace typography.
  - **Eliminated Unnecessary Description Texts & Visual Clutter:** Stripped verbose multi-line track highlight paragraphs (`track.highlight`), multi-colored difficulty pills, header hardware subtitles (`"Porsche Motorsport Sim-Lite Experience • Apple Silicon M-Series"`), the top-center floating drag hint pill (which previously overlapped the car's rear wing in overhead views), redundant section eyebrows, and bottom sub-captions.
  - **Studio Brand Header:** Minimalist `PORSCHE | 911 RSR GTE` wordmark with Guards Red accent bar on the left; live controller status pill and `PAIR PHONE` button with vector QR icon on the right.
  - **Architectural Circuit Selector (`CIRCUIT`):** 4 single-line track cards (`Nürburgring Nordschleife`, `Nürburgring 24h Gesamtkurs`, `Nürburgring GP-Strecke`, `High-Speed Proving Ground`) with Guards Red active left indicator bar and crisp tabular metrics (`20.8 KM · 73 TURNS`).
  - **Vehicle & Livery Studio (`911 RSR-19` / `4.2L FLAT-6`):**
    - 4-column hairline telemetry strip (`515 HP`, `9,000`, `318 KM/H`, `1,245 KG`).
    - 4×2 grid of all 8 competition livery swatches (`#80`, `#911`, `#77`, `#1`, `#92`, `#20`, `#93`, `#00`) with split primary/secondary color chips and zero horizontal clipping.
    - Unified Competition Number row with `#` input field and a symmetrical 4×2 quick-select number grid.
    - High-contrast Guards Red `START SESSION [ENTER]` ignition button.
- **Interactive 3D Turntable Swivel Stage (`ShowroomStage`):**
  - High-end circular machined obsidian podium cylinder ($r=2.72\text{ m}$, $h=0.16\text{ m}$) with satin carbon top platter, subtle 128-segment brushed platinum chamfer ring (`0xe4e4e7`, `opacity: 0.16`), and glossy reflective studio floor.
  - Automotive studio lighting: key spotlight with soft shadows, rear-right cool silver rim spotlight (`0xe2e8f0`), top soft diffuser, and floor bounce fill.
  - Full $360^\circ$ interactive orbital swivel: click/touch and drag to rotate yaw and adjust pitch elevation ($3^\circ$ low hero stance to $66^\circ$ high aero overview) with direct-manipulation controls (dragging right rotates the car right, dragging up pitches camera up).
  - Scroll wheel zoom clamped between $3.2\text{ m}$ (close-up wheel/caliper detail) and $8.5\text{ m}$ (wide studio overview).
  - Smooth idle auto-rotation ($0.18\text{ rad/s}$) resuming 1.5s after user interaction.
- **Total Silence in Menus & Showroom (Zero Engine Noise Nuisance):**
  - User decision: *"the car should also not make noise in menu lowkey a nuisance"*
  - The vehicle audio synthesis system (`EngineAudioSynth`) is completely and strictly silenced while in the main menu / showroom (`AppState.SHOWROOM`).
  - Added `stopEngine()` method to `EngineAudioSynth`: cancels scheduled audio automation, immediately ramps all oscillator gains (`engineGain`, `subBassGain`, `gearMeshGain`, `diffWhineGain`, `overrunTremoloGain`, `tireGain`, `windGain`) and master bus output (`masterGain`) down to 0.0, and resets ignition flags (`isIgnited = false`, `isStartingSequence = false`).
  - Guarded `leaveRaceToMenu()` and the main animation loop so that returning from a race or sitting in the showroom guarantees total audio silence with zero persistent idle rumbling or gearbox whining.
  - Ignition sound (`startIgnition()`) only activates when the user actually initiates an active track session (`startRace()`).
- **In-Race Track & Car Lockout:**
  - Car and track choices are locked during active driving; in-race switching shortcuts are disabled.
  - Replaced HUD track menu button with `EXIT TO MENU [ESC]` button. Pressing `[ESC]` or `[M]` stops the session, cleanly unloads vehicle physics and chunk streamers, and returns the player to the 3D Showroom Main Menu.
- **HUD Streamlining & Clean Status Bar:**
  - User decisions:
    - *"can we make the fps an integer?"*
    - *"once we get menu setup lets also get rid of the livery and track in the status bar, no need for max speed displayed. maybe later in time trial mode we can add stats like max speed, mean speed etc."*
  - **Integer FPS:** Formatted FPS display strictly as rounded integer (`Math.round(fps)`), eliminating lengthy decimal strings.
  - **Status Bar De-Cluttering:** Removed livery and track tags from the in-game top-left badge row; status bar now focuses strictly on controller connection, camera mode, and the `EXIT TO MENU [ESC]` button.
  - **Removed MAX SPEED from HUD:** Stripped max speed readout from active racing HUD.
  - **Time Trial Mode Stats (Future Roadmap):** Post-session and time-trial mode stats (max speed, mean/average speed, sector delta times) scheduled for dedicated time trial results screen.
- **Steering Wheel Arm Artifact Eradication & Rigged Arms Roadmap:**
  - User decisions:
    - *"oh also get rid of the arm artefacts in the steering wheel, no need to show, just the steering wheel is enough. if you do want to make arms, I need really detailed arms high polygon count and proper gloves wrapped around and steering is hard to show the arms move so I say just put it in idea and implement later"*
  - **Immediate Removal:** Eradicated all low-poly box hand meshes, cuff patches, and arm cylinders from `gt-cockpit.ts`, `prototype-cockpit.ts`, and `f1-cockpit.ts`. The steering wheel now presents a clean, unobstructed view of the carbon butterfly yoke, LCD telemetry screen, rotary dials, and LED shift light row.
  - **Deferred Implementation (Future Scope):** Detailed high-polygon 3D driver arms with anatomically wrapped competition racing gloves and dual-arm inverse kinematics (IK) steering animation logged as future enhancement.

### 2.4 Surface Materials & Contact Physics
- **Asphalt**: Primary race track tarmac and runway ($\mu = 1.0$, $c_{\text{roll}} = 0.015$).
- **Concrete / Kerbs**: Rumble strips and track margins ($\mu = 0.90$, $c_{\text{roll}} = 0.020$).
- **Grass**: Off-track verges ($\mu = 0.35$, $c_{\text{roll}} = 0.040$).
- **Gravel**: Runoff decelerator beds ($\mu = 0.45$, $c_{\text{roll}} = 0.280$).
- **Split-$\mu$ Dynamics**: Dipping two wheels into grass while two remain on asphalt generates a physical yaw moment:
  $$\tau_{\text{yaw}} = (F_{x,\text{asphalt}} - F_{x,\text{grass}}) \times \frac{w_{\text{track}}}{2}$$

### 2.5 "Eyes-Up" Mobile Controller UX
The controller is built for muscle memory, so the player never has to look down at their hands while attacking the track.
- **Device Support:** iPad is the primary controller device, with proportional layout scaling gracefully across iPad (11"/12.9") and iPhone screens.
- **Proportional Layout:**
  - **Left 1/3:** Brake zone with glowing pedal/caliper vector icon. Holding brake when stopped shifts into Reverse (`R`).
  - **Right 1/3:** Throttle zone with glowing accelerator pedal icon.
  - **Center 1/3:** Rear-view mirror button (holding it switches windshield into a rear-view mirror), Camera toggle, and Reset.
- **F1 Wheel Segmented Instrument Cluster:**
  - **Top Rev LEDs:** 15 distinct circular LED lenses (5 Green, 5 Red, 5 Blue) with chrome metal bezels and synchronized shift strobe ($\ge 8,800\text{ RPM}$).
  - **Segmented Screen Box:** Digital speed in km/h, central gear binnacle (`R`, `N`, `1`–`6`), live engine RPM, and active `ABS`/`TC` indicators.
- **Steering:** Gyroscope tilt using the in-plane gravity vector (zero gyro lag) with $\pm 55^\circ$ full lock, $1.2^\circ$ deadzone, and progressive non-linear response curve ($|x|^{1.75}$) to ensure stable tracking on straights and sharp authority in corners.
- **Assists:** On by default (traction control, ABS, ESP active yaw damping, counter-steer assist, speed-sensitive steering starting at 18 km/h).
- **Haptics:** Deferred (Safari does not support the Vibration API).

### 2.6 Local Network & HTTPS Bridge
- Pure browser: Safari on iOS connecting to Vite HTTPS server on the Mac.
- Local network: Home Wi-Fi, iPhone Personal Hotspot (wireless or USB cable). No internet dependency required once initial page is cached.
- Local SSL: Managed via `mkcert` root CA installed on the phone.
- Transport: Binary WebSocket for local low-latency messaging (8-byte controller packet, 6-byte telemetry packet).

### 2.7 Cockpit Camera & Audio Synthesis
- **Cockpit View:** Enclosed driver-side bucket seat perspective ($[0.35, 0.76, -0.28]\text{ m}$, $82^\circ$ vertical FOV).
  - Dynamic head inertia under acceleration/braking and chassis roll. Zero standstill jitter ($v < 1\text{ km/h}$).
  - Rotating race steering wheel matching input angle.
  - Dynamic in-cockpit digital rear-view mirror ($512 \times 256$ render target).
- **Motorsport Sound Engine:**
  - Cockpit view features zero wind noise; cabin sound is dominated by straight-cut spur gear mesh whine ($1,060\text{ Hz} \to 4,500\text{ Hz}$), differential whine, flat-six induction roar, and gear backlash flutter.
  - Exterior cams feature atmospheric wind noise ($v^{2.5}$) and open exhaust rasp.
  - Dog-ring shift clank + pneumatic air release (`tssh`) + downshift auto-blip backfire pops.

---

## 3. Phase 2: Dedicated Nürburgring Nordschleife

Phase 2 replaces the flat proving ground with the full, topologically verified 20.8 km Nürburgring Nordschleife circuit.

### 3.1 Scope & Core Goal
Prove the complete 20.8 km Nordschleife experience using the vehicle physics and controller from Phase 1:
- Navigate all 20.832 km continuously with no memory leaks or hitching.
- Experience authentic Eifel elevation drops and banked curves.
- Asynchronously stream visual meshes and Rapier 3D trimesh colliders.
- Complete timed laps with start/finish line detection.

### 3.2 Topographical Centerline Spline & Elevation Profile
- **Total Track Length:** $20,832\text{ m}$ ($20.832\text{ km}$).
- **Spline Density:** $5,208$ equidistant samples spaced at $4.0\text{ m}$ intervals.
- **Elevation Range:**
  - **High Point:** $621.4\text{ m}$ above sea level (Hohe Acht and T13).
  - **Low Point:** $319.9\text{ m}$ above sea level (Breidscheid river bridge).
  - **Total Vertical Drop:** $301.5\text{ m}$ ($989\text{ feet}$) of physical elevation climb and plunge.
- **Landmark Specific Cambers & Bankings:**
  - **Caracciola-Karussell ($s \approx 13,150\text{ m}$):** $33.0^\circ$ banking with concrete slab surface (`concrete` friction and vibration profile).
  - **Kleines Karussell ($s \approx 18,750\text{ m}$):** $18.0^\circ$ banking.
  - **Fuchsröhre ($s \approx 4,600\text{ m}$):** High-speed vertical compression ($6.0^\circ$ banking, $420\text{ m}$ elevation).
  - **Flugplatz ($s \approx 2,550\text{ m}$):** High-speed crest launch point ($574\text{ m}$ elevation).
  - **Döttinger Höhe ($s \approx 19,600\text{ m} \dots 20,400\text{ m}$):** $2.1\text{ km}$ continuous flat-out straight climbing from $590\text{ m}$ to $615\text{ m}$.

### 3.3 11-Chunk Partitioning & 100m Collision Overlaps
- **Partitioning:** 11 sequential chunks ($\approx 1.89\text{ km}$ span per chunk).
- **Collision Overlaps:** $100\text{ m}$ forward and backward collision overlap ($\pm 25$ samples at $4\text{ m}$ spacing) extending across chunk boundaries, preventing vehicle wheel tunneling or snagging at chunk seams during high-speed transitions.
- **Visual Mesh Cross-Section:**
  - $8.0\text{ m} \dots 10.0\text{ m}$ asphalt road ribbon with center crown.
  - $1.2\text{ m}$ alternating red/white stepped kerbs on corner apexes.
  - $3.5\text{ m}$ grass verges flanking the track.
  - Continuous $0.85\text{ m}$ corrugated Armco steel crash barriers.
  - Concrete slab texture coordinate mapping across the Karussell bowl.

### 3.4 Active 3-Chunk Window Streamer (`[K-1, K, K+1]`)
- **Memory Footprint:** Keeps strictly 3 active chunks loaded in Three.js scene memory and Rapier physics space, maintaining memory usage under $500\text{ MB}$.
- **Rapier Trimesh Swapping:** As the vehicle advances from chunk $K$ to $K+1$:
  - Trailing chunk ($K-2$) is cleanly unloaded: Three.js geometry buffers disposed (`geometry.dispose()`) and Rapier collider removed (`world.removeCollider`).
  - Leading chunk ($K+2$) is instantiated asynchronously.

### 3.5 Floating Origin Precision Guard
- **Manager:** `FloatingOriginManager` maintains global world offset $O = (O_x, O_y, O_z)$.
- **Recenter Threshold:** Triggers recentering whenever vehicle horizontal distance from current local origin exceeds $1,200\text{ m}$.
- **Result:** Local coordinates remain bounded within $[-1,500\text{ m}, +1,500\text{ m}]$, eliminating 32-bit floating-point camera jitter and vertex z-fighting across the $5\text{ km} \times 7\text{ km}$ geographical footprint.

### 3.6 Spline Projection & Start/Finish Lap Timing
- **Projection Performance:** Optimized local search projects 3D car coordinates onto the spline in $3.8\mu\text{s}$ per call ($< 50\mu\text{s}$ budget at 60 Hz).
- **Timing Gate:** Start/Finish threshold at Antoniusbuche / T13 ($s = 0\text{ m} \leftrightarrow 20,832\text{ m}$).
- **Anti-Cheat & Invalidation:** Requires monotonic progress through a mid-circuit checkpoint (Breidscheid at $\approx 10,000\text{ m}$); off-track excursions $> 2.0\text{ m}$ beyond kerbs invalidate the current lap time.
- **Output:** Live running lap time, previous lap time, and persistent session best lap time.

### 3.7 Phase 2 Verification Status
- Tested and verified via `npm run test:phase2` (`scripts/test-phase2.ts`). All 7 subsystem gates passing.
- CLI asset pipeline (`npm run generate:track`) exports `tracks/nordschleife/manifest.json` and binary `tracks/nordschleife/centerline.bin`.

### 3.8 Open-Source 3D Map Model Pipeline & Asset Adaptation
User proposal: *"I think we should try to find open source map models instead and try to adapt them? what do you think?"*
- **Rationale:** Replacing synthetic spline-swept ribbons with authentic open-source / Creative Commons 3D models (glTF / GLB) eliminates procedural geometry anomalies (winding errors, inverted normals, steep artificial bumps).
- **Asset Adaptation Pipeline:**
  - **Visual Models:** Ingest optimized `.glb` track models featuring authentic textured asphalt, FIA kerb geometry, grass runoff beds, continuous Armco safety enclosures, and trackside landmarks.
  - **Collision Extraction:** Decouple dense visual scenery from physical geometry by isolating clean road/kerb/wall trimeshes for the Rapier 3D 240 Hz vehicle engine.
  - **Centerline Spline Extraction:** Automatically trace track centerlines from CAD/model vertices to drive timing gates, floating origin zones, and HUD minimaps.

### 3.9 Live Circuit Minimap & GPS Radar HUD System
User proposals:
- *"having a minimap would be nice too"*
- *"remember the minimap needs to have me facing north at all times so its like gps but locked in terms of where my icon is facing"*

- **Display Location:** Lower-left corner of the host windshield display (`#hud-minimap-panel`, $240 \times 150\text{ px}$ canvas).
- **GPS Track-Up Navigation Radar (`GPS: NORTH LOCKED`):**
  - **Permanently Locked Facing North:** The player vehicle icon is positioned at $(cw \times 0.50, ch \times 0.62)$ and permanently locked pointing strictly straight UP along the $-Y$ axis (North of the display), exactly like an automotive GPS navigation system.
  - **Rotating Coordinate Projection:** Road centerline, sectors, dynamic FIA flags, landmark beacons, and competitor dots rotate and translate around the car using the vehicle's quaternion forward and right vectors:
    $$d_{\text{forward}} = \Delta x \cdot fwdX + \Delta z \cdot fwdZ$$
    $$d_{\text{lateral}} = \Delta x \cdot rightX + \Delta z \cdot rightZ$$
    $$sx = carScreenX + d_{\text{lateral}} \times 0.22, \quad sy = carScreenY - d_{\text{forward}} \times 0.22$$
  - **Lookahead & Tactical Range:** Scale factor $0.22\text{ px/m}$ yields $\sim 420\text{ m}$ forward lookahead and $\sim 260\text{ m}$ rear lookbehind, giving optimal situational awareness through upcoming hairpins, esses, and chicanes.
  - **Concentric Range Rings:** Subtle distance rings at $100\text{ m}$ ($r = 22\text{ px}$), $250\text{ m}$ ($r = 55\text{ px}$), and $400\text{ m}$ ($r = 88\text{ px}$) with clean monospace distance callouts.
  - **Motorsport Compass Rose (True Geographic North):** Top-left circular compass at $(20, 20)$ with dual-tone needle (red North tip, silver South tip) rotating by $\theta_{\text{north}} = \operatorname{atan2}(-rightZ, -fwdZ)$ showing real-world heading while the display remains locked North-forward.
  - **Interactive Mode Toggle:** Clicking `#hud-minimap-panel` or pressing `[N]` instantly toggles between `GPS: NORTH LOCKED` and `CIRCUIT OVERVIEW [STATIC]`.
  - **Proving Ground Testing Support:** On the runway test bench, 4-lane boundaries, distance markers, and transverse hash lines pass beneath the vehicle in real-time with the icon locked facing North.

### 3.10 Nürburgring 24h Layout (Gesamtstrecke) & Interactive Track Selection Menu

Calibrate racing lines, simulated seeding, live qualifying and race pace separately for GP-Strecke, Nordschleife and the 24h layout. Use real class and event references where available. Keep unsupported combinations available as custom races and identify estimates in the [benchmark report](docs/nurburgring-pace.md).

- GP-Strecke has separate GT World Challenge and GT4 European Series fields.
- Standalone Nordschleife uses custom fields. The NLS course includes part of the GP circuit.
- The 24h field includes SP9 and SP10 with independent class positions. The regular race lap selector still sets the distance.

User proposal: *"for the ring can we get full 24h layout so nordschliefe + grandprix and have options to switch between, so a simple menu"*
- **Full 24h Layout:** Seamless integration of the $25.378\text{ km}$ endurance circuit connecting the modern Grand Prix track (GP-Strecke) with the 20.8 km Nordschleife via the bypass link at T13 / Hatzenbach.
- **Interactive Track Menu (`[Tracks]` button or `[M]` key):**
  1. **Nürburgring 24h Layout (Gesamtkurs)**: $25.38\text{ km}$, 170+ turns, GP pit facilities and full Nordschleife.
  2. **Nürburgring Nordschleife**: $20.83\text{ km}$, 73 turns, classic Eifel loop starting at T13.
  3. **Nürburgring Grand Prix Circuit (GP-Strecke)**: $5.15\text{ km}$, 16 turns, modern F1/GT3 circuit.
  4. **High-Speed Proving Ground & Runway**: $6.0\text{ km}$ flat testing plane for acceleration, braking, and physics calibration.
- **Menu UX:** High-contrast modal overlay with layout preview silhouettes, length, turn counts, elevation range, and one-click instant launch.

### 3.11 Filled Eifel Terrain Landscape & Grounded Trackside Embankments
User proposal: *"once you finish the trackside smoothing, I want you to fiill terrain, I don't want to see the track ahead of me be just a strip floating in the sky"*
- **Full Eifel 3D Mountain Mesh (`EifelTerrain`):**
  - Ingests $8.0\text{ km} \times 6.6\text{ km}$ SRTM DEM elevation data (`tracks/nordschleife/dem.json`) into a $122 \times 102$ vertex elevation grid (24,442 triangles) covering coordinates $X \in [-3919, 4011]$ and $Z \in [-2770, 3860]$.
  - Multi-tier vertex shading based on altitude and terrain slope: lush valley meadows (`#2d5a27`), evergreen pine forest slopes (`#1c4019`), and rocky alpine highlands (`#334a2e`), with smooth vertex normals receiving dynamic sunlight and directional shadows.

### 3.12 Trackside Visual Overhaul, Terrain Noclipping Elimination & Porsche 911 3D Model
User proposals:
- *"next work on the porsche model. Find a model online maybe and fit it into our system"*
- *"can you make overall trackside improvements now, clearer track, white line, non blurry grass etc etc clear kerbs. on some parts of the track the terrain covers it and i just noclip into it"*

- **Terrain Clipping / Noclipping Eradication (`dem.json`):**
  - Analyzed and sculpted the DEM elevation mesh across all 9,714 surveyed coordinates across all 3 circuit layouts (`osm_nordschleife.json`, `osm_24h.json`, `osm_gp.json`).
  - Clamped every DEM vertex within a 65-meter radial corridor of any centerline coordinate down to $\le Y_{\text{track}} - 4.0\text{ m}$, followed by a smooth cosine transition envelope out to 110 meters.
  - Verification: 0 of 9,714 points clip or sit below terrain; max terrain height relative to road is $-3.99\text{ m}$ (eliminating all 1,334 previous clipping occurrences where mountain geometry breached the asphalt ribbon).
- **30-Node High-Definition Visual Cross-Section (`TrackMeshGenerator`):**
  - Visual slice sub-sampling at $1.25\text{ m}$ intervals along the spline, eliminating Nyquist aliasing and color smearing on alternating kerbs.
  - Dedicated 20 cm continuous brilliant white edge boundary lines ($[0.98, 0.98, 0.98]$) on driver left and right with sharp 2 cm transition to asphalt, eliminating white wash bleed across the road.
  - Dedicated 20 cm centerline white dashes (5m dash / 5m gap) bounded by road color.
  - Dark asphalt lane color ($[0.18, 0.18, 0.20]$) with subtle rubbered racing groove ($[0.14, 0.14, 0.16]$).
  - High-contrast alternating 2.0m FIA red/white rumble kerbs ($1.25\text{ m}$ width, $1.8\text{ cm}$ bevel) activated on all corners ($\ge 0.0035\text{ rad/sample}$) and suppressed on straights (Döttinger Höhe).
  - Authentic Karussell concrete slab sections ($[0.68, 0.68, 0.65]$) with 4m tar expansion joints ($[0.28, 0.28, 0.26]$).
  - Outward-sloping Eifel forest embankments extending 35 meters beyond Armco barriers to ground the road into the terrain.
  - Authentic 1.25m transverse start/finish grid line replacing full-road fading.
  - Rapier physics collision geometry retained at 9 nodes ($5\text{ m}$ spacing) to keep collision physics ticks $< 0.15\text{ ms}$.
- **16x Anisotropic High-Frequency Aggregate Detail Texture (`ChunkStreamer`):**
  - Procedural $256 \times 256$ `DataTexture` with high-frequency micro stone aggregate noise, aggregate clumps, and grass blade grain.
  - Configured with `THREE.RepeatWrapping`, repeat $(12, 300)$, mipmapping, and `anisotropy = 16`, eliminating blurry textures at oblique high-speed viewing angles without DOM canvas dependencies.
- **Porsche 911 GT3 RS (992 Weissach) Model & Standardized Livery Pipeline (`CarMeshRig` & `LiverySystem`):**
  - User feedback: *"rear wings arent mounted. would it be possible to make it standardized so every model from now on can bemapped in a way that we can apply liveries and not have any plates? also the model is a carrera model not what we want"*
  - **Authentic GT3 RS Racing Model (`scene-opt.glb`, 2.22 MB):** Replaced civilian street Carrera 4S with authentic Porsche 911 GT3 RS (992 generation) featuring full Weissach aerodynamic package: massive factory DRS swan-neck rear wing rooted firmly into the engine deck lid with zero gap, dual carbon hood nostrils, roof aero vanes, centerlock racing rims, and racing bucket interior.
  - **Universal Plate Eradication (`VehicleModelAdapter.sanitizeModel`):** Automatically detects and strips/removes all civilian street license plates and bracket meshes (`Licence_Plate_Emissive`, `License_Plate_Glass`, `*plate*`, `*license*`, `*tag*`) across all imported models.
  - **Standardized Competition Livery System (`LiveryGenerator` & `VehicleModelAdapter`):**
    - High-resolution $1024 \times 1024$ dynamic PBR canvas texture generator synthesizing competition number roundels, dual GT center stripes, "PORSCHE GT3 RS" rocker scripts, and sponsor badges.
    - 7 Competition Preset Liveries:
      1. Manthey Racing "Grello" (#911)
      2. Martini Racing Tribute (#77)
      3. Rothmans 1982 Heritage (#1)
      4. Pink Pig "Sau" Tribute (#92)
      5. Gulf Racing Tribute (#20)
      6. Weissach Guards Red (#93)
      7. Triple Black Stealth Carbon (#00)
    - Dynamic slot synchronization: instantly binds body paint, brake calipers, centerlock rims, and wing endplates with one-click `[P]` cycle key and HUD button.

### 3.13 Authentic Trackside Realism: The Green Hell (Dense 3D Forest, Centerline Removal, Fan Graffiti, Armco Barriers, Gravel Runoffs & Surveyed Topography)
User proposals:
- *"can we get rid of road dashed lines? there are no dashed lines on the nordschliefe and only graffiti and concrete patches."*
- *"I think handling wise its okay already."*
- *"in terms of barriers, can we add proper barriers now that are like real life, some areas have gravel runoff please study the mapping of the real nordschliefe"*
- *"and its in a forest so I want some greenery like trees, right now it feel liks im driving in the middle of a green plain and there are some hills (make sure hills are correct too to real life)"*
- *"im also not really feeling the elevation changes on the nurburgring, ive driven other sims before I feel like theres is more elevation can you map against an official nurburgring map for actual map corners, I feel like some corners are not sharp enough etc so i need this accurate elevation and trackwise"*

- **Dashed Centerline Eradication & Pure Competition Tarmac:**
  - Removed artificial highway dashed white lines completely from the circuit ribbon in `TrackMeshGenerator`.
  - Replaced with continuous competition tarmac featuring razor-sharp 20cm outer white boundary lines and rich dark rubbered racing line grooves.
- **Procedural Fan Graffiti on Asphalt (`getGraffitiColor`):**
  - Mapped world-famous Nordschleife spectator graffiti sectors:
    - Hatzenbach ($s \approx 800 - 1,400\text{ m}$)
    - Adenauer Forst ($s \approx 4,950 - 5,350\text{ m}$)
    - Caracciola-Karussell ($s \approx 11,800 - 12,300\text{ m}$)
    - Brünnchen ($s \approx 14,000 - 14,500\text{ m}$)
    - Pflanzgarten ($s \approx 14,800 - 15,600\text{ m}$)
    - Schwalbenschwanz ($s \approx 16,300 - 16,700\text{ m}$)
  - Procedurally applies multi-colored chalk/spray-paint markings (Chalk White, Manthey Racing Yellow, Spray Cyan, and Crimson Red flags/hearts) painted directly across the asphalt lanes.
- **Weathered Concrete Patches:**
  - Integrated authentic concrete slab transitions in historic and heavy braking sections: Wehrseifen approach ($s \approx 7,320 - 7,480\text{ m}$), Breidscheid entry ($s \approx 7,800 - 8,060\text{ m}$), Steilstrecke / Karussell link ($s \approx 11,500 - 12,250\text{ m}$), and Pflanzgarten compression ($s \approx 15,000 - 15,260\text{ m}$).
  - Slabs rendered with weathered concrete tint ($[0.60, 0.60, 0.57]$) and transverse dark tar expansion joints ($[0.24, 0.24, 0.24]$) every 4 meters.
- **Authentic 3-Tier Galvanized Armco Steel Crash Barriers:**
  - Upgraded barrier cross-section to authentic multi-tier W-beam geometry: lower rail ($+0.25\text{ m}$), middle corrugated ridge & shadow ($+0.65\text{ m}$), top galvanized rail ($+1.15\text{ m}$), and outer post base.
  - Galvanized metallic sheen ($[0.84, 0.86, 0.90]$) with corrugated trough shading ($[0.55, 0.58, 0.62]$).
- **Authentic Gravel Decelerator Runoff Beds (`isGravelRunoff`):**
  - Mapped authentic real-world runoff traps based on official circuit documentation:
    1. Aremberg (Turn 10, outside left, $s \approx 3,800 - 4,020\text{ m}$)
    2. Adenauer Forst (Turns 18-19, outside right chicane trap, $s \approx 5,040 - 5,260\text{ m}$)
    3. Wehrseifen (Turn 24, outside left downhill hairpin trap, $s \approx 7,400 - 7,580\text{ m}$)
    4. Ex-Mühle (Turn 27, outside left bridge kink, $s \approx 8,120 - 8,290\text{ m}$)
    5. Brünnchen (Turns 45 & 46, classic outside gravel beds on both apexes, $s \approx 14,000 - 14,450\text{ m}$)
    6. Hohenrain Schikane (Turns 68-69, outside left, $s \approx 20,200 - 20,420\text{ m}$)
    7. GP-Strecke: Mercedes Arena, Dunlop-Kehre, and NGK-Schikane runoffs.
  - Replaced grass verge in these zones with coarse crushed stone quarry gravel ($[0.68, 0.62, 0.50]$) expanding outward up to 5.5m.
- **Dense 3D Eifel Forest Foliage ("The Green Hell") (`ForestFoliage`):**
  - Built procedural multi-tiered evergreen coniferous tree geometry (`THREE.InstancedMesh`) featuring tapered bark trunk and 3 needle foliage cones with natural organic vertex tinting.
  - Populates 400–600 trees per chunk flanking both sides of the circuit ($13\text{ m}$ to $51\text{ m}$ from centerline) on outward-sloping embankments and ridge slopes.
  - Powered by deterministic pseudo-random seeding per chunk; streams seamlessly via `ChunkStreamer` in a single GPU draw call per chunk with zero CPU overhead, maintaining locked 60–120 FPS.
- **Surveyed Topographical Elevation Profile (Full 306.8m Drop) & Razor-Sharp Corners:**
  - Calibrated all 44 named sections against official surveyed elevations:
    - Breidscheid valley river bridge: authentic lowest point at **320.0m** (previously flattened to 361m).
    - Hohe Acht summit crest: authentic highest point at **626.8m** (previously squashed to 559m).
    - Total authentic vertical drop: **306.8 meters** (1,007 feet).
    - Fuchsröhre: authentic **11.7%** steep roller-coaster plunge down into the 430m compression.
    - Kesselchen / Klostertal / Steilstrecke: sustained 300m mountain ascent from Bergwerk (348m) to Hohe Acht (626.8m).
  - Eradicated corner-cutting moving averages from polyline assembly:
    - Wehrseifen hairpin: authentic razor-sharp **15.8m radius** (previously blurred to >8,000m).
    - Adenauer Forst: authentic **28.0m radius** chicane.
    - Karussell: authentic **25.5m radius** bowl.
    - Bergwerk: authentic **26.1m radius**.
    - Brünnchen: authentic **29.3m radius**.
    - Aremberg: authentic **30.4m radius**.
  - Re-sculpted `dem.json` mountain landscape corridor so terrain perfectly follows the 306.8m elevation profile with zero road clipping.
- **Authentic 5.148 km Nürburgring Grand Prix Circuit Geometry & Zero-Noclip Stadium Bowl:**
  - Extracted complete 20 continuous OSM ways from raw surveyed coordinates with 0.0m seam error: Castrol-S, Mercedes-Arena (Turns 2-4), Valvoline-Kurve, Ford-Kurve, Dunlop-Kehre hairpin (lowest point 574.6m), Audi-S, Michael-Schumacher-S, Michelin-Kurve, Bit-Kurve, ITT-Bogen, NGK-Schikane, and Coca-Cola-Kurve. Total circuit length: **5,105.0 m (5.105 km)** with 15 turns and 46.7m elevation drop.
  - Re-sculpted DEM terrain across the GP stadium bowl ($X \in [-2250, -750]$, $Z \in [2700, 4650]$) to $\ge 4.5\text{ m}$ below the road surface, ensuring **0 clipping violations / noclipping**.
- **3D Grandstands & Modern Stadium Architecture (`StadiumAssets`):**
  - Start/Finish Haupttribüne: covered multi-tier red/white stadium seating with cantilever roof and steel trusses.
  - Multi-bay Concrete Pit Building: team garages, VIP lounges, glass observation boxes, and pit wall with marshaling posts.
  - Overhead Start/Finish Steel Timing Gantry: overhead truss spanning the front straight with 5 green FIA start bulbs.
  - Mercedes-Benz Arena Amphitheater Grandstand: wrapped around the outside of Turns 2 & 3.
  - Dunlop-Kehre Hairpin Viewing Grandstand & NGK-Schikane stadium complexes.
  - Suppresses wild mountain pine trees inside the stadium box so the arena feels like a true world-class FIA Grade 1 venue.
- **In-Cockpit Micro Minimap & Proximity Spotter (`MicroRadarDisplay`):**
  - Mounted directly below the digital rear-view mirror screen on the center console bracket facing the driver.
  - High-zoom lookahead displaying the upcoming track ribbon for the next 1–2 corners with radius & distance.
  - Locked heading-up orientation (car always faces UP $\uparrow$).
  - Vector silhouette of the Porsche 911 RSR (aerodynamic front splitter, oval headlights, flared rear haunches, swan-neck rear wing).
  - Proximity Spotter & Collision Hazard Perimeter: detects competitor cars within proximity; triggers dynamic flashing yellow/amber hazard arcs at contact points and banner alert (`⚠️ CAR LEFT`, `⚠️ CAR RIGHT`, `⚠️ CAR BEHIND`).
- **Dynamic FIA Race Flags & F1 Broadcast Minimap Radar (`CompetitionField`):**
  - Real-time FIA flag state machine (`GREEN`, `SECTOR_1_YELLOW`, `SECTOR_2_YELLOW`, `SECTOR_3_YELLOW`, `FULL_YELLOW`, `RED`) with live status banners (`🟢 ALL CLEAR`, `🟡 CAUTION S2`, `⚠️ FULL YELLOW`, `🛑 RED FLAG`) and blinking sector track coloring.
  - F1 timing radar broadcast dots with competitor numbers (`#911`, `#1`, `#92`, `#20`, `#93`, `#00`).

### 3.16 Official Porsche 911 RSR Steering Wheel & 1:1 LCD Telemetry Display Replica
User request: *"can we now get a better steering wheel. this is the official 911 rsr steering wheel lets use this now, maybe you can even find a model online to use. or make your won the knobs arent functional mainly i care about shape, the screen, and the led rev counter on top. for the screen lets copy 1 for 1 so map our current features, but whatever we dont have/use right now just keep a blank black space there with a placeholder so we can add in future"*
- **Official 3D Steering Wheel Architecture (`PorscheRsrSteeringWheel`):**
  - Replicated the official GRID Engineering / Sim-Lab Porsche 911 RSR GT/GTE competition steering wheel (285mm diameter).
  - Contoured carbon fiber faceplate extruded with rounded bevel edges, upper $45^\circ$ angled chamfers, and lower chin.
  - Ergonomically molded polyurethane/Alcantara side grips with palm swells and sculpted thumb rest ledges.
  - Arched top rev counter housing containing 15 curved shift LEDs with authentic Porsche Motorsport outside-in convergence: 4 Green on outer flanks, 4 Yellow in mid-range, and 7 Red converging toward center; meeting in middle at max red before shift point; all 15 LEDs strobe flash bright electric blue at optimal shift point (>= 8,800 RPM or `isShiftLightActive`).
  - "PORSCHE" laser-etched silver wordmark across the top faceplate above the display.
  - CNC anodized aluminum rotary thumb encoders: red `TCI` (top left), purple `TCO` (top right), gold dial (inner left), blue dial (inner right).
  - 10 motorsport pushbuttons with black anodized collar bezels.
  - 4 lower fluted rotary selector switches with index pointers and labels: `TC/CON`, `TC/R`, `MAP`, `WIPER`.
  - Porsche golden shield crest emblem centered on the lower chin.
  - Rear carbon fiber magnetic paddle shifters and red anodized quick-release collar.
- **Authentic Porsche Motorsport Outside-In Shift Light Convergence:**
  - User request: *"I have a request for steering wheel, the porsche one in race has the led light up not like f1 but instead they go from both sides in the proper colour schema nad meet in the middle and reght before shift at max red all of the leds flash blue i think. research and implement please"*
  - **Symmetrical Convergence Sequence (6,600 to 8,800 RPM):**
    - Flanks: 4 Green LEDs (Pairs 0 & 1, LEDs 0, 14 & 1, 13) activate from 6,600–7,150 RPM.
    - Mid-Range: 4 Amber/Yellow LEDs (Pairs 2 & 3, LEDs 2, 12 & 3, 11) activate from 7,150–7,700 RPM.
    - Inward Red Progression: 6 Red LEDs (Pairs 4, 5, 6, LEDs 4, 10 & 5, 9 & 6, 8) activate from 7,700–8,525 RPM.
    - Center Red Apex: Center LED 7 illuminates at 8,525–8,799 RPM, meeting in the middle at "max red".
  - **Optimal Shift Point Flash (>= 8,800 RPM or `isShiftLightActive`):**
    - All 15 LEDs synchronously strobe flash electric blue (`#38bdf8` / `0x38bdf8`) at 10 Hz (~50ms duty cycle).
    - Synchronized with LCD telemetry screen border flashing in matching electric blue and mobile controller circle LEDs.
- **1-to-1 Porsche 911 RSR LCD Telemetry Display ($1024 \times 600$ Canvas Pipeline):**
  - Top Status Bar: `[TC C | 1]`, `[TC R | 1]`, `000` (live speed km/h), `[AC | 11]`, `[Map | 1]`.
  - Left Telemetry Cluster: `Water Temp` (85°C), `Oil Temp` (92°C), `Water Press` (1.90 bar), `Oil Press` (3.73 bar).
  - Center: Giant high-visibility Gear indicator (neon green `N`, red `R`, yellow/white `1`–`6`) with mini Porsche crest below.
  - Right Telemetry Cluster: `Avg Diff` (+0.00 / delta), `Predicted Lap Time` (live timer `MM:SS:cc`), `Best Lap Time` (`MM:SS:cc`), `Laps2go` (`10` / lap count), `Lap Time` (`MM:SS:cc`).
  - Dark bordered placeholder boxes for future features (`PIT STRATEGY & TYRE TELEMETRY`).
- **Cockpit Integration & Stock Road Car Wheel Eradication:**
  - Automatically hidden/sanitized all street-car steering wheel nodes (`Node_SteeringWheel`, `Interior_SteeringColumn_Stalks`, `Interior_SteeringWheel_*`) from imported 3D models via `VehicleModelAdapter`.
  - Wheel positioned at $[0.35, 0.58, 0.05]\text{ m}$ with tilt angle $0.36\text{ rad}$, perfectly framed in driver sightlines.
  - Relocated HUD bottom keyboard hints to bottom-right, keeping the steering wheel assembly 100% unobstructed.

### 3.17 Long-Term Trackside Architecture & Holistic Trackside Logic Engine
User proposal: *"please really think about all the trackside logic long term"*

A thorough, long-term trackside architecture unifying physics ground-truth parity, spatial anti-encroachment clearance, dynamic environmental zoning, surface material friction modeling, and trackside race control infrastructure:

1. **Physical Surface Ground Truth Parity (Zero Chord Sagitta Discrepancy & Eradication of White Line Hitboxes):**
   - **1:1 Mathematical Vertex Parity (`TrackMeshGenerator`):** The Rapier 3D trimesh collider uses the exact same centripetal Catmull-Rom Hermite cubic spline sub-sampling (`COL_SUB_STEPS = 6`, ~0.83m longitudinal slice spacing) as the visual asphalt mesh. Every single collision vertex (`pRoadLeft`, `pCenter`, `pRoadRight`, `pKerbLeft`, `pKerbRight`, `pGrassLeft`, `pGrassRight`, `pBarrierTopLeft`, `pBarrierTopRight`) is mathematically identical to the rendered asphalt surface.
   - **Zero Vertical Sagitta Error:** Drops vertical chord error from 15 cm down to 0.000 mm everywhere across the 20.8 km loop. Completely eliminates vehicles sinking/dipping into asphalt on convex crests (e.g. Flugplatz, Pflanzgarten) or levitating/floating above concave compressions (e.g. Fuchsröhre, Tiergarten).
   - **White Line Hitbox Eradication:** White boundary lines and apex graffiti markings are rendered strictly as coplanar vertex colors and texture mappings across the flat road polygon strip, with 0.0mm physical step.
   - **Elevated Chassis Collision Envelope:** Elevated chassis rigid body collider translation to $(0, 0.55, 0)$ with half-height $0.28\text{ m}$ (giving $+0.27\text{ m}$ bottom clearance). The vehicle chassis rigid body collides strictly with vertical Armco crash barriers and other cars, never scraping or snagging road/kerb facets under heavy downforce or full suspension compression.

2. **Global 2D Spatial Clearance & Anti-Encroachment Engine (`TrackSpatialGrid`):**
   - **Spatial Hash Acceleration Grid (`ForestFoliage.TrackSpatialGrid`):** Global 2D spatial hash grid indexing all centerline nodes and segment capsules across the entire circuit.
   - **Anti-Encroachment Safety Perimeter:** Before placing any tree, distance marker, or trackside prop, queries `isNearAnyTrackSegment(x, z, margin = 4.5)`. Rejects any candidate instance positioned within $w_{\text{track}} / 2 + 4.5\text{ m}$ (minimum $10.5\text{ m}$ clearance) of ANY track centerline segment across the entire circuit.
   - **Multi-Loop Deconfliction:** Eradicates tree bleed-through where tight hairpin loops or parallel ribbons (Hatzenbach, Steilstrecke / Karussell switchbacks, Hohenrain chicane, Dunlop-Kehre) previously caused lateral tree offsets from one ribbon to spawn directly onto an adjacent ribbon.
   - **GP Stadium Infield Suppression:** Wild mountain pine and spruce trees are completely suppressed within the Grand Prix stadium envelope ($X \in [-2350, -700], Z \in [2650, 4750]$) to maintain authentic open arena sightlines.

3. **Regional Environmental Zoning Hierarchy:**
   - **Zone A: Historic Eifel Forest (Nordschleife, $s = 3.6 - 24.3\text{ km}$ on 24h, or full 20.8 km):**
     - Continuous 3-tier galvanized Armco steel crash barriers ($1.15\text{ m}$ high).
     - Narrow grass verges ($3.8\text{ m}$) expanding to deep crushed-stone gravel traps ($5.5\text{ m} - 12\text{ m}$) at high-speed overshoot zones (Aremberg, Adenauer Forst, Wehrseifen, Ex-Mühle, Brünnchen, Hohenrain).
     - Dense multi-tier evergreen spruce/pine forest instanced on outward-sloping 35-meter embankments.
     - Authentic fan graffiti markings stenciled on asphalt and weathered concrete patch slabs with dark expansion tar joints in heavy braking zones.
   - **Zone B: Modern FIA Grade 1 Arena (GP-Strecke, $s = 0 - 3.6\text{ km}$):**
     - Covered multi-tier grandstands (Start/Finish Haupttribüne, Mercedes-Benz Arena, Dunlop-Kehre bleachers).
     - 2-story concrete Pit Complex, team garages, VIP hospitality suites, and pit wall with marshaling booths.
     - Overhead Start/Finish steel timing gantry with digital 5-bulb FIA start lights.
     - Wide asphalt runoff aprons, gravel beds with tire barriers, and spectator perimeter fences.
   - **Zone C: High-Speed Proving Ground & Runway ($6.0\text{ km}$):**
     - 5.5 km paved 4-lane straight, 500m overhead steel truss distance gantries, 100m trackside distance boards, handling circles, and slalom cones.

4. **Surface Material Friction & Dynamic Drag Model (`materials.ts` & `raycast-vehicle.ts`):**
   - **Racing Asphalt:** Peak friction multiplier $\mu = 1.0$, rolling resistance coefficient $C_{rr} = 0.015$.
   - **Concrete Slabs / Karussell Bowl:** Friction $\mu = 0.95$, rolling resistance $C_{rr} = 0.020$, subtle expansion joint micro-bump vibration.
   - **Red/White FIA Kerbs:** Friction $\mu = 0.90$, rolling resistance $C_{rr} = 0.025$, authentic rumble strip vibration ($1.8\text{ cm}$ bevel).
   - **Trackside Grass Lawn:** Friction $\mu = 0.35$, rolling resistance $C_{rr} = 0.040$ (low lateral grip triggers spin risk when dropping a wheel).
   - **Deep Gravel Runoff Traps:** Friction $\mu = 0.45$, high displacement drag coefficient $C_{rr} = 0.280$ (heavily decelerates runaway vehicles to halt before barrier impact).

5. **Trackside Race Marshalling & Distance Markers:**
   - **Braking Distance Marker Boards:** Approaching major corners: 300m, 200m, 100m, 50m high-contrast white-on-black marker boards placed on approach verges.
   - **Digital LED Flag Panels:** Digital marshaling panels placed at surveyed marshaling posts, synchronized in real time with the FIA race flag state machine (Green, Sector Yellow, Full-Course Yellow, Red).
   - **Nordschleife Kilometer Stones:** Milestone markers along the 20.8 km loop (KM 0 to KM 20.8) for driver navigation.

### 3.18 Low-Profile Dashboard Screen Pod & Rear-Mounted Exterior Cameras
User request: *"can i get these two screens to be smaller and moved lower on the dash so i can see out of the windshield entirely, also the rear facing view is currently mounted in the second row so all im seeing is seats, can you make it mounted at the rear of the car etc"*

- **Low-Profile Dashboard Dual-Screen Pod (`gt-cockpit.ts`):**
  - Scaled both center dashboard displays down into compact race-spec housings:
    - **Digital Rear-View Mirror Monitor:** Compact $0.16\text{ m} \times 0.08\text{ m} \times 0.018\text{ m}$ carbon casing with $0.15\text{ m} \times 0.07\text{ m}$ active screen ($2:1$ widescreen aspect ratio, matching the $512 \times 256$ render target with zero texture distortion).
    - **In-Cockpit Micro Radar Display:** Scaled to $68\%$ ($0.129\text{ m} \times 0.088\text{ m}$), mounted directly below the rear-view monitor at $y = -0.055\text{ m}, z = -0.015\text{ m}$.
  - Repositioned mounting bracket to $(X = -0.10, Y = 0.51, Z = 0.26)$ with tilt angle $-0.12\text{ rad}$ and yaw $-0.38\text{ rad}$, snug against the lowered center tunnel switch console ($Y = 0.20, Z = 0.24$).
  - **100% Unobstructed Windshield Visibility:** The top edge of the monitor sits strictly below the bottom windshield cowl line ($Y \le 0.55\text{ m}$), providing complete, panoramic forward sightlines from A-pillar to A-pillar over the hood, apexes, and sky.
- **Rear Exterior Mounted Camera Systems (`cockpit-cam.ts` & `rear-view-mirror.ts`):**
  - **Main Screen "Look Behind" Camera (`cockpit-cam.ts`):**
    - Eliminated internal cabin pivot (which previously turned the driver's head into the headrest and second-row seats).
    - When active (`isRearViewActive` / `[B]` / `[V]` / mobile Look Behind button), the camera instantly mounts at the rear exterior of the car $(X = 0, Y = 1.15, Z = -2.35)$ looking straight backward down the track. Completely eliminates seeing seats, headrests, or roll bars, providing an unobstructed panoramic view of pursuing cars.
    - Chase camera mode also orients looking backward toward the vehicle when Look Behind is active.
  - **Digital Rear-View Mirror Screen Feed (`rear-view-mirror.ts`):**
    - Repositioned rear camera from internal roof/second row ($Z = -0.60\text{ m}$) to the rear bumper / rear spoiler deck $(X = 0, Y = 1.05, Z = -2.25)$ looking backward $-Z$, giving a clear wide-angle race feed on the dashboard LCD.

### 3.19 Grand Prix Circuit Front Straight Stadium Alignment & Encroachment Removal
User request: *"there are buildings on track at the grand prix circuit"* (with screenshot showing grandstand and pit building blocking asphalt ribbon).

- **Root Cause Analysis:**
  1. **Straightaway Misalignment:** The grandstand generator previously placed the Haupttribüne along sample indices 15 to 75 and generated the pit complex between sample 18 and 70. In the surveyed GP-Strecke dataset, sample 0 is near the pit exit, and indices 15 to 75 form a 180-degree hairpin turn (Dunlop-Kehre / arena connector). The true 450-meter Grand Prix Start/Finish straightaway is located at samples 80 to 170 ($s = 400\text{ m} \dots 850\text{ m}$, curvature $0.00^\circ$).
  2. **Hairpin Bridge Slicing:** Bridging sample 18 directly to sample 70 with a straight 140m box sliced directly through the apexes and returning road of the loop.
  3. **Three.js Geometry Axis Swap:** In `BoxGeometry(width, height, depth)`, `width` maps to local $X$ and `depth` maps to local $Z$. When aligned to the track with `setFromUnitVectors((0,0,1), fwd)`, local $Z$ is along the track and local $X$ is perpendicular to the track. Putting module length along $X$ rotated every grandstand module and the pit building 90 degrees sideways across the racetrack.
- **Permanent Solution (`stadium-assets.ts`):**
  - **Relocated Haupttribüne to Front Straight:**
    - Sample indices: 85 to 165 (400 meters long).
    - Lateral offset: $-28.0\text{ m}$ (driver's left), providing over $21.5\text{ m}$ of clear asphalt verge/grass.
    - Stadium specs: 6 tiers, $18.0\text{ m}$ depth, $11.0\text{ m}$ height, cantilevered steel canopy roof with forward pitch, red/white seating modules, and dual-sided sponsorship hoardings.
  - **Relocated Concrete Pit Building & Team Garages:**
    - Sample indices: 88 to 162 along the front straight.
    - Lateral offset: $+26.0\text{ m}$ (driver's right).
    - Specs: $18.0\text{ m}$ building depth, $5.5\text{ m}$ ground floor garages, $4.0\text{ m}$ upper VIP hospitality deck with panoramic glass windows, and concrete pit wall at $+11.0\text{ m}$ from centerline ($4.5\text{ m}$ clear verge from asphalt edge).
  - **Orthonormal Basis Frames:** Replaced unconstrained direction vectors with explicit Frenet orthonormal basis matrices ($\mathbf{X} = \text{lateral/driver's right}, \mathbf{Y} = \text{up}, \mathbf{Z} = \text{forward tangent}$) via `Matrix4.makeBasis()`, guaranteeing exact mathematical orientation without pitch/roll drift.
  - **Automated Anti-Encroachment Clearance Filter:** Evaluates every candidate grandstand module's front edge against all track centerline points across the circuit. Rejects/clamps any module closer than $12.0\text{ m}$ to any centerline point, guaranteeing zero track encroachment.
  - **Start/Finish Overhead Gantry:** Placed overhead timing gantry with FIA 5-bulb starting light cluster at sample 95 on the front straight and sample 0, with $24.0\text{ m}$ lateral span and $8.5\text{ m}$ vertical clearance.

### 3.20 Authentic Inside-Bowl Karussell Banking, Grounded Embankments & Strict Tree Barrier Enclosure
User request: *"also a lot of the banking is off and around the carousel im still seeing a lot of flying terrain ans still tress within the bariers all over the track. also how does the track timing invalid logic work?"*

- **Authentic Inside-Bowl Banking Inversion Resolution (`centerline.ts`):**
  - **Root Cause:** In Three.js right-hand coordinates, positive rotation around forward tangent tilts the upward normal vector toward driver's left ($-X$), elevating the right side of the track. In track coordinates, the Caracciola-Karussell curves toward increasing $X$ (inside is on the right $+b$). Applying fixed positive $+33.0^\circ$ made the inside of the bowl $5.45\text{ m}$ *higher* than the outside, creating an inverted off-camber slope that threw cars off the track.
  - **Dynamic Inward Banking Equation:**
    $$\text{effectiveBanking} = \operatorname{sign}(\text{turnRate}) \times |\text{bankingRad}|$$
    where $\text{turnRate} = v_{\text{prev}.x} v_{\text{next}.z} - v_{\text{prev}.z} v_{\text{next}.x}$.
    For right-hand turns ($\text{turnRate} < 0$, inside is $+b$), banking angle is negative, lowering the right side and raising the left side into the bowl. For left-hand turns, banking angle is positive.
  - **Natural Sweeping Cambers Restored:** Reintroduced authentic subtle camber on high-speed sweeps and compressions: Fuchsröhre ($5.5^\circ$), Flugplatz ($3.5^\circ$), Schwedenkreuz ($3.0^\circ$), Brünnchen ($4.0^\circ$), Galgenkopf ($4.5^\circ$), and Kleines Karussell ($22.0^\circ$).
- **Grounded Embankments & Eradication of Flying Terrain (`track-mesh-generator.ts`):**
  - **Root Cause:** Outward 35-meter embankments previously used the tilted normal and binormal (`pGrassFar.addScaledVector(b, 35.0)`). At $33^\circ$ banking, $b_y = +0.544$, projecting the 35m embankment $+22.7\text{ m}$ into the air as a giant flying green wall in the sky.
  - **Horizontal Projection Fix:** Embankments now project strictly along the horizontal lateral normal $\mathbf{h}_{\text{right}} = (t_z, 0, -t_x)$ ($Y = 0$) and slope gently downward in world $Y$ ($-0.35\text{ m}, -1.10\text{ m}, -2.60\text{ m}$), firmly anchoring the grassy terrain to the mountainside without ever soaring into the sky.
- **Strict Tree Barrier Enclosure & Grounded Tree Trunks (`forest-foliage.ts`):**
  - **Root Cause:** Trees previously used `sp.binormal` to compute lateral positions, causing trees on banked corners to float $11\text{ meters}$ in mid-air. Furthermore, the clearance margin of $4.5\text{ m}$ was smaller than the Armco barrier distance ($10.05\text{ m}$), allowing tree trunks and branches to spawn inside the barriers and on the track.
  - **Fix:**
    - Tree offsets project strictly along $\mathbf{h}_{\text{right}}$ ($Y = 0$), anchoring base $Y$ to the ground with zero floating trunks.
    - Expanded minimum tree distance to $|lateralDist| \ge 16.0\text{ m}$ (trunk placed at $16\text{ m} \dots 51\text{ m}$, well outside the $10.05\text{ m}$ Armco barrier).
    - Upgraded spatial clearance grid validation to `margin = 9.5m` ($\text{threshold} = w_{\text{track}} / 2 + 9.5\text{ m} = 14.5\text{ m}$ minimum clearance from any centerline sample loop-wide), strictly enclosing all trees behind the safety barriers.
- **Track Timing Invalidation Architecture (`lap-timer.ts` & `centerline.ts`):**
  - Every physics frame, the vehicle's position is projected onto the centerline spline:
    $$d_{\text{lateral}} = (\mathbf{p}_{\text{car}} - \mathbf{p}_{\text{center}}) \cdot \mathbf{b}$$
    $$\text{isOffTrack} = |d_{\text{lateral}}| > \frac{w_{\text{track}}}{2} + \text{tolerance} \quad (\text{tolerance} = 2.0\text{ m for painted lines/kerbs})$$
  - When `isOffTrack === true` during an active timed lap, `isLapValid` latches to `false`.
  - The HUD instantly displays `LAP: INVALID` in red badge.
  - An invalid lap time is retained for sector reference but rejected from `bestLapTime`.
  - Crossing the Start/Finish line resets `isLapValid = true` for the subsequent lap.

### 3.21 Multiplayer Input Isolation & Always-Smooth Chase/Remote Rendering
User request: *"can you just verify in multiplayer, everyone binds to their own code and wheel right? also i need smoother camera in chase cam. i cant notice stuttering its buttery smooth in cockpit view but i notice the interpolating etc and buffering in chase cam. can we get it buttery smooth in both. and also even in multiplayer so i dont see otehrs just buffering. always smooth"*

- **Per-Player Binding Guarantee:** Every paired phone/controller must remain bound to its own host session, driver identity, and racer; one player's wheel input must never control another player's car or leak into the host keyboard path.
- **Always-Smooth Local Chase Camera:** Chase view must match cockpit-view smoothness with no visible interpolation steps, buffering, double-smoothing, or added camera lag.
- **Always-Smooth Remote Players:** Other racers must render continuously through packet jitter and loss using pose interpolation plus bounded dead reckoning, without visible stepping, snap-back, or buffering pauses.
- **Multiplayer Parity:** The same smoothness and input-isolation guarantees apply in solo and multiplayer sessions.

Implemented and validated on 2026-11-29:
- **Strict 1:1 pairing:** The LAN bridge keeps one host and one controller per verified pairing token, rejects missing/invalid/duplicate bindings, and routes packets only within that token. Serverless pair signaling now requires a verified session, and stale socket/WebRTC generations cannot affect a replacement connection.
- **Direct chase pose:** Chase camera copies the same interpolated chassis pose used by cockpit view with no second position/rotation filter. Wheels are chassis-local and interpolate suspension compression between 240 Hz physics ticks, eliminating chase-only lag and wheel float.
- **Smooth remote motion:** V3 68-byte pose packets add wrap-aware sequence numbers and sender timestamps. Remote peers use a stable clock, 60 Hz sends, adaptive 60–100 ms Hermite buffering, bounded decaying-velocity dead reckoning, teleport/gap resets, and allocation-free per-frame evaluation.
- **Validation:** Automated pairing, protocol, interpolation, paddock, steering, camera, and production-build suites pass. Live browser checks confirmed isolated packet routing, zero chase-camera pose error, aligned interpolated wheels, and continuous remote pace-car motion without snap-back.

### 3.22 Multiplayer Gameplay, Session UX, Timing & Loading Refinement
User request: *"next let us actually refine multiplayer gameplay. It looks smooth enough interpolation wise but I would like to see other people's wheels spinning and turning and not just update position so they can't float around they need to actually behave like a car too I feel like singleplayer is good enough. for multiplayer, I need intuituve great ui/ux for host and players, etc. easy setting up sessions, private or public etc. edge cases like players leaving and rejoining shouldnt crash session etc, good quali simulation. think of real racing games like f1. good implimentation of timing tower etc. a rendering screen while assest are all loading will be nice instead of having to watch it render and load incomplete stuff etc. all for sake of better ui/ux"*

- **Remote Car Realism:** Remote cars must visibly steer, spin, and settle their wheels/suspension instead of only translating a static mesh through the world.
- **Session UX:** Host and player flows must make creating, joining, configuring, and starting private or public sessions effortless and understandable.
- **Lifecycle Resilience:** Leaving, disconnecting, and rejoining must clean up stale peers and preserve a healthy session without crashes or ghost cars.
- **Racing Structure:** Qualifying and race sessions need coherent F1-style progression, clear state communication, and reliable timing.
- **Post-Race Classification:** Show every player's total race time to thousandths, each player's fastest lap, the overall fastest lap, and a simple podium featuring the top three cars.
- **Timing Tower:** Players need a readable live classification/timing tower with gaps, sectors, status, and results.
- **Loading Presentation:** A dedicated loading/rendering screen must hide incomplete assets and scene construction until the experience is ready.

### 3.23 Accounts, Track-Specific Sectors, Leaderboards, Admin Access & Pit-Limiter Removal
User request: *"once multiplayer is done all buttons working etc please commit. then I want you to work on users and accounts. get everything working with accounts and leaderboards (make sure you also fix the sectors etc. every track has different sectors) right now everything has 9 because its modeled after nurburgring. the leaderboard should show all time, sector time and also usernames dates etc. similar to faceit ranking with first second place on like a podium) etc. make sure you give me an admin account. once you are done with accounts dont push it yet though for accounts just push the multiplayer stuff first. im also getting some pit limiter issues we should have 0 pit limiters for the whole track."*

- **Multiplayer Release Gate:** Multiplayer must be functionally complete with working buttons, validated host/player flows, resilient lifecycle, qualifying/timing tower, remote car realism, and loading presentation before committing.
- **Push Order:** Commit and push the completed multiplayer work first. The user explicitly authorized pit-limiter removal to ship in that multiplayer commit.
- **Push Everything Authorization:** The user later instructed: *"push everything even those i asked you not to. we will complete everything tonight"*. This overrides the earlier accounts/leaderboards push boundary; all completed and validated work may be committed and pushed together.
- **Track-Specific Timing:** Every circuit must use its own real sector layout and sector count instead of the Nordschleife-derived nine-sector assumption.
- **Leaderboard UX:** Provide all-time and sector leaderboards with usernames, dates, track context, clean empty states, and a Faceit-style first/second/third podium.
- **Admin Access:** Provision a usable admin account for the user without committing credentials or secrets.
- **Zero Pit Limiters:** No pit speed limiter may activate on any track; remove the behavior and its conflicting UI/input paths rather than only changing the limit value.

### 3.24 Final Multiplayer Flow, Branding & Absolute Steering Horizon
User directives: *"no eifel gt branding at all"*, *"I need a horizon absolute 0 on the phone/ipad so no matter the orientation I load in it wont take initial state as the zero point"*, and *"none of these buttons work right now for multiplayer. can we get a clear flow of multiplayer gameplay?"*

- **Branding:** Remove all visible EIFEL GT / Nürburgring event branding from the landing, loading, and menu presentation while retaining circuit names where they describe actual tracks.
- **Absolute Steering Horizon:** Phone/iPad steering always uses absolute device level as zero; loading, calibrating, or resetting while tilted must not adopt the current pose as neutral.
- **Measured Gravity Axis:** Phone/iPad steering follows the sensor's dominant gravity axis and neutral direction rather than assuming iPadOS screen angles map to fixed hardware axes. Rotation invalidates the detected axis so the next valid sample recalibrates it without capturing a tilted pose as zero.
- **Paddock Flow:** Host and drivers ready up individually. Host launch controls remain disabled until every connected driver is ready, then the host chooses Qualifying or Race. Players see an explicit waiting-for-host state.
- **Pointer/Input Gate:** Interactive paddock controls must override the non-interactive menu canvas layer so visible buttons receive pointer input.

### 3.25 Premium Secondary UI/UX Unification
User request: *"the ui/ux for all the advanced options/settings/profile/leaderboards are using old UI which doesnt really match the premium ui/ux we have right now. can we improve the ui/ux for the secondary pages that open up or come up?"*

- **Shared Visual Language:** Settings, profile/account, leaderboards, advanced P2P, and other secondary surfaces must reuse the current studio/paddock design tokens, typography, spacing, borders, surfaces, and motion language.
- **In-Race Extension:** The same visual language also applies to the driving HUD, GPS radar, phone-pairing QR card, timing tower, and grouped keyboard-control dock. These surfaces use obsidian panels, restrained white/zinc typography, red action accents, and responsive control grouping instead of legacy cyan/slate styling.
- **Clear Hierarchy:** Secondary pages need concise headers, logical grouping, readable data density, and obvious primary/secondary actions rather than legacy form/dialog styling.
- **Complete States:** Loading, empty, error, disabled, saved, and mobile layouts must be designed consistently across every secondary surface.
- **Responsive & Accessible:** Cards, tables, tabs, and controls must remain usable on phone, tablet, and desktop with keyboard navigation and accessible labels.

### 3.26 Free-Look Desktop Camera & Keyboard Manual Gearbox
User request: *"for wasd controls and overall can we make so the cam is 'free' so their right hand can click, maybe right click and turn around and look around. How long owuld it take to get a manual system with clutch upshift and downshift on keyboard? can we do it? if yes impliment and add to things to push"*

- **Free-Look Camera:** Right mouse drag rotates the view independently of steering, with pitch bounded to ±75°, no pointer-lock requirement, and no WASD or controller input interference. The offset composes onto the existing interpolated cockpit/chase orientation without moving the eye position; `X` recenters, and camera reset/view changes clear the offset.
- **Keyboard Manual Gearbox:** `F2` selects manual mode while automatic remains the default. `Q` / `E` downshift/upshift in a compact left-hand cluster beside WASD, `Shift` holds the clutch, `Z` selects Neutral, and `R` selects Reverse at standstill or performs recovery while moving. Scene presets move to the right-hand `[` / `]` keys and weather remains on `U`, preventing weather controls from occupying the manual-driving cluster. The drivetrain owns queued sequential shifts, profile-derived gear limits, reverse lock, clutch-open free revving, and zero drive/engine-braking torque while decoupled.
- **Feedback:** The HUD shows Auto/Manual, clutch state, gear, and context-sensitive control hints; gearbox/differential audio fades with clutch disengagement.
- **Validation:** `npm run test:driving-controls` covers shift bounds, seven-speed profiles, reverse lock, clutch torque/RPM coupling, neutral behavior, free-look position isolation, pitch clamps, chase horizon preservation, and recenter/reset. Browser validation covered `F2`, clutch hold/release, manual upshift, right-drag look, `X` recenter, context-menu suppression, and a clean console.
- **Release Scope:** Implemented, validated, documented, and included in the final authorized push.

### 3.27 Broadcast Timing Tower, Universal ESC Settings & First-Layer Room Code
User directives: *"i want to impliment a more realistic timing towerr like f1 and wec"*, *"lets make esc the universal settings key so all setting live here and can have multiple pages/categories of settings with buttons to switch between"*, *"we don't need to click advanced p2p to see room code make it so you can see it in the first layer after creating mp lobby"*, and *"session settings like leave resume etc just permanently stay on the bottom of the menu and not as its own tab"*.

- **Broadcast Timing Tower:** Replace the basic classification table with an F1/WEC-style live tower containing session mode, race lap counter or qualifying session label, session clock, race intervals or qualifying gaps, three-letter driver codes, car numbers, last-lap times, overall-fastest/personal-best colors, sector progress, connection/status chips, a local-driver highlight, and a structured fastest-lap footer.
- **Universal ESC Settings:** `Escape` opens the universal settings menu from showroom or racing and closes the active modal when one is already open. It must never immediately leave a race. The menu uses Display, Audio, and Controls category pages.
- **Pinned Session Dock:** Resume, Restart Session (solo only), and confirmed Leave Session remain permanently visible at the bottom of the settings window regardless of the active category. Leave requires a second confirmation click.
- **Settings Pause Semantics:** Singleplayer simulation pauses while settings is open. Multiplayer sessions continue authoritatively while local driving input is suspended and the car automatically brakes until Resume.
- **First-Layer Room Code:** The paddock's first settings column shows a prominent room code with Copy Code and Copy Invite Link actions immediately after creating or joining a lobby. Advanced P2P remains available only for optional connection details.

---

## 4. Phase 3: Advanced Motorsport Systems (Paused & Merged into Phase 5)

> **Status:** Paused per user directive. Core vehicle physical simulation systems (tyre degradation, dynamic fuel depletion, thermal brake efficiency) are directly merged into Phase 5: Nürburgring & Simulation Realism.

User request:
```
Phase 3: Advanced Motorsport Systems
├── 3.1: Interactive Pit Lane & Garage Setup UI
│   ├── Pit box entry detection & auto-stop
│   ├── Host 3D garage bay & telemetry page (mouse-driven)
│   ├── Controller touch setup menu (tires, fuel, wing angle, brake bias, assists)
│   └── Bidirectional WebSocket parameter synchronization
├── 3.2: Tyre Degradation, Thermal Fade & Consumables
│   ├── Slip energy wear accumulation reducing peak Pacejka friction (D)
│   ├── Thermal brake fade reducing pad friction coefficient above 750°C
│   └── Dynamic fuel mass depletion (0.75 kg/L) shifting chassis mass and balance
├── 3.3: Dynamic Environment & Weather
│   ├── Modular day/night lighting cycle via directional sun progression & working headlights
│   ├── Procedural rain particle emitter around camera & windshield droplet distortion shader
│   ├── 40% surface friction reduction with slick-tire hydroplaning
│   └── 2D dynamic drying line clearing water along the racing groove
└── 3.4: Timing, Ghost Car & Multiplayer
    ├── Track-specific sector timing with live delta splits (+/- delta HUD)
    ├── Local ghost car recording & playback
    └── WebRTC DataChannel peer-to-peer multiplayer lobby, qualifying, timing tower & results
```

### 4.1 Infinite Tyre & Fuel (Pit Lanes Scrapped) + Thermal Brake Fade
User decision: *"forget the pit lanes, scrap that from implimentation. no need for it just have infinite tyre and fuel even with friends"*
- **Pit Lanes & Garage UI Scrapped:**
  - Removed the Pit Lane & Garage Setup implementation (`pit-lane.ts`, `garage-setup-ui.ts`, `pit-setup-menu.ts`, and pit entry buttons on the Host HUD and mobile Controller).
- **Infinite Tyre Life & Infinite Fuel Everywhere (`RaycastVehicle` in `src/host/physics/raycast-vehicle.ts`):**
  - `consumablesEnabled = false`, `wearRateMultiplier = 0.0`, and `fuelBurnMultiplier = 0.0` are active by default at all times, both in solo sessions and when racing with friends in WebRTC P2P multiplayer (`tireHealthPercent = [100, 100, 100, 100]`, `fuelLiters = 60.0L` constant).
- **Thermal Brake Fade Above $750^\circ\text{C}$ (`BrakeSystem` in `src/host/physics/brakes.ts`):**
  - Models per-corner carbon-ceramic/cast-iron rotor heat capacity, aerodynamic convective cooling ($h_{\text{air}} = 1.8 + 0.36 v$), and frictional heat flux ($\dot{Q} = \tau_{\text{brake}} \cdot |\omega|$).
  - Above $750^\circ\text{C}$, pad friction coefficient $\mu_{\text{pad}}$ degrades linearly from nominal $0.42$ down to $0.19$ at $1,100^\circ\text{C}$ (`fadeFactor` down to $45\%$), directly reducing clamping torque.

### 4.2 Recessed Endurance Racing Headlights & Brake Lights (`CarMeshRig` & `LiverySystem`)
User decision: *"headlights are really dim for racing headlights and make it nice please so its not just two circles blocking my view right now, actually recess the brake and headlights into car model"*
- **Eradication of Floating Cylinder Circles Blocking Cockpit View (`CarMeshRig.initHeadlights`):**
  - Removed the two procedural cylinder lens meshes (`leftLens`, `rightLens` at $(\pm 0.72, 0.52, 2.08)$) and floating taillight bar from `this.headlightsGroup` that previously hovered above the front fenders in the driver's cockpit sightline.
- **Direct Binding to Authentic Recessed 3D Model Light Assemblies (`CarMeshRig.bindRecessedLightMeshes` & `LiverySystem`):**
  - Binds dynamic `headlightLensMaterial`, `taillightMaterial`, and `brakeLightMaterial` directly to the authentic recessed 3D meshes inside `public/assets/cars/porsche_992_rsr/model.glb`:
    - Front recessed projectors & housings: `Headlight_Emissive`, `Signal_Front_Emissive`, `HeadLight_Glass` (transparent polycarbonate cover, `transmission: 0.88`, `opacity: 0.22`), and `HeadLight_Housing_Static` (deep matte carbon bucket).
    - Rear recessed light bar & third brake light: `Taillight_Strip_Emissive`, `Taillight_Brake_Emissive`, `Tailgate_Brake_Emissive`, `Taillight_Main_Glass`, and `Taillight_Housing_Static_*`.
  - Fallback procedural `proxyGroup` lights are recessed inside dark fender/rear housing pockets strictly below the fender crest ($Y = 0.36\text{ m}, Z = 1.86\text{ m}$).
- **High-Output Endurance Racing Headlight Beams & Rearward-Only Directional Brake Lights:**
  - Dual long-throw `THREE.SpotLight` main beams (`distance = 280m`, `decay = 0.45`, `intensity = 24.0`, $\theta = \pi / 3.8$) positioned inside the recessed fender housings ($X = \pm 0.76\text{ m}, Y = 0.39\text{ m}, Z = 1.85\text{ m}$).
  - Wide cornering apron flood `THREE.SpotLight` (`distance = 115m`, `decay = 0.50`, `intensity = 14.0`, $\theta = \pi / 2.2$) illuminating apex kerbs and immediate track edges.
  - Directional rear brake `THREE.SpotLight` emitters ($X = \pm 0.64\text{ m}, Y = 0.42\text{ m}, Z = -2.02\text{ m}$) aimed strictly rearward toward $-Z$ ($Z_{\text{target}} = -14.0\text{ m}$, $\theta = \pi / 2.6$). Replaces omnidirectional point lights, completely eliminating red light shining forward into the cockpit cabin while brightly illuminating trailing track asphalt and spray under braking.

### 4.3 Dynamic Environment & Exterior-Only Weather (Phase 3.3)
User decision: *"weather implimentation is bad, when it rains it shows up even in the cockpit I can't really see."*
- **Modular Day/Night Lighting Cycle (`EnvironmentManager` in `src/host/render/environment-manager.ts`):**
  - Progresses solar time (`timeOfDayHours` $0.0\text{–}24.0\text{ h}$, configurable progression speed or instant presets `[L]`: Dawn, Noon, Golden Dusk, Midnight).
  - Smoothly interpolates sun directional vector, zenith/horizon sky dome shaders, atmospheric fog, and ambient hemisphere intensity, automatically enabling high-output racing headlights at dusk/night or in rain (`[H]` manual override + HUD `LIGHTS [H]` chip).
- **Exterior-Only 3D Rain Emitter (Zero Rain Inside Cockpit) (`EnvironmentManager.sampleExteriorRainXZ`):**
  - Spawns all 1,600 velocity-slanted 3D rain streaks (`THREE.LineSegments`, `depthTest: true`) strictly within an exterior cylindrical annulus around the camera ($r \in [4.8\text{ m}, 34.0\text{ m}]$), guaranteeing zero rain particles ever spawn or fall inside the enclosed cockpit cabin.
  - Updated the windshield shader to `discard` across the entire lower cockpit ($vUv.y < 0.50$, covering the steering wheel and dashboard) and central road sightline ($\text{distFromSight} < 0.32$), removing the opaque wiper bar and keeping forward visibility 100% clear.
- **40% Surface Friction Reduction, Slick Hydroplaning & 2D Dynamic Drying Line (`TrackDryingLine` in `src/host/physics/drying-line.ts`):**
  - 2D track moisture occupancy grid (`512` longitudinal bins $\times$ `16` lateral bins across $-8\text{ m}\dots +8\text{ m}$).
  - $100\%$ surface wetness reduces base surface grip by $40\%$ ($\mu_{\text{wet}} = 0.60 \cdot \mu_{\text{dry}}$).
  - Slick tires traveling above $145\text{ km/h}$ through standing water ($w > 0.32$) experience progressive wedge hydroplaning (dropping effective grip down to $0.18$), whereas grooved `wet` compound tires evacuate standing water and resist hydroplaning.
  - Rolling tires displace water along their exact $(s, d)$ trajectory, dynamically carving a visibly drier, higher-grip racing groove (`racingLineGrooveDryness`) over successive laps.

### 4.4 Track-Specific Sector Timing, Ghost Car & WebRTC P2P Multiplayer (Phase 3.4)
- **Shared Circuit Sector Layouts (`src/common/track-sectors.ts`):**
  - Canonical checkpoint definitions drive timer allocation, HUD sector cells, radar coloring, server homologation, leaderboard persistence, and validation: Nordschleife `9`, 24h Gesamtkurs `9`, GP-Strecke `3`, Proving Ground `0` (untimed).
  - Layout version `2` is persisted with personal records and leaderboard entries; legacy wrong-count or non-positive sector arrays are cleared during migration rather than displayed as valid results.
- **Generic Track Lap Timer (`TrackLapTimer` in `src/host/streaming/lap-timer.ts`):**
  - Allocates sector arrays from the active circuit layout, advances at measured checkpoints, computes distance-interpolated live deltas, and emits every completed sector with circuit-specific names.
  - Displays color-coded session-best/personal-best/slower sectors and the corresponding dynamic sector strip on the Host HUD and Porsche 911 RSR LCD steering wheel screen.
- **Local Ghost Car Recording & Playback (`GhostCarManager` in `src/host/gameplay/ghost-car.ts`):**
  - Samples player chassis pose (`pos`, `quat`, `steerAngle`, `wheelSpin`, `distanceM`) at $30\text{ Hz}$ during valid laps, automatically promoting faster laps to the persistent `localStorage` best ghost.
  - Interpolates keyframes via `Vector3.lerp` and `Quaternion.slerp` and renders a translucent cyan holographic 3D Porsche 911 RSR ghost car on track (`[K]` toggle).
- **WebRTC DataChannel Peer-to-Peer Multiplayer (`WebRTCMultiplayerLobby` in `src/host/net/webrtc-lobby.ts`):**
  - Premium private/public lobby flow with host configuration, readiness, qualifying, race launch, disconnect/rejoin handling, and strict per-player pairing.
  - Streams sequenced V4 120-byte pose packets including four-wheel visual state at $60\text{ Hz}$; remote cars interpolate chassis motion, steering, wheel spin, and suspension contact instead of translating static meshes.
  - Host-authoritative qualifying and race timing feed a live classification tower and post-race results with per-driver total time to `0.001s`, fastest laps, overall fastest lap, and a top-three podium.

### 4.5 Multi-Class Sandbox Roster & Variables Database
- Maintained in [`docs/variables-database.csv`](docs/variables-database.csv) and [`src/common/variables-dictionary.ts`](src/common/variables-dictionary.ts).
- Master multi-vehicle roster: Formula 1, Le Mans Hypercar, production GT3 street, and extreme sandbox vehicles.
- Dedicated Rapier compound hitboxes protect 3D models from wall clipping while letting 4-wheel raycasts govern suspension contacts.
- Future hybrid ERS boost and EV powertrain architectures with iconic pitlane EV-to-ICE launch sequence.

---

## 5. Phase 5: Nürburgring & Simulation Realism (Assetto Corsa Competizione Level)

### Engine sound and driving feel (2026-12-28)

The approved Porsche 911 GT3 R listening reference is the recorded pull with logarithmic gearbox whine. Use the recorded engine itself across the entire rev range. No generated combustion or synthetic fill at idle or redline. Hold each end for 30 seconds and listen for an obvious loop, pulsing or electronic tone. Source several recordings per car to cover idle, acceleration, part throttle, overrun and sustained high RPM.

Keep the current idle. The climb to redline should sound smooth, with the rising straight-cut gear whine heard on long Nürburgring straights in Kévin Estre’s onboards. Raise the pitch of the gearbox whine so it stands out over the flat-six. Use a logarithmic curve so pitch rises more slowly toward redline and keeps climbing as road speed increases. Avoid the bumpy changes in tone at steady high RPM. Give the flat-six a sharp ignition cut on upshifts and a clear rev-matched blip on downshifts.

Look for free, reusable recordings across the entire roster, including cars that already sound good. Compare the results against the previous mix before changing an approved sound.

Use recorded engines for every car. If a recording is unavailable, use a similar car in the same class and adjust its pitch. Match engine architecture and aspiration where possible. Preserve the smooth sweep, sustained high RPM, rising gearbox whine and distinct shifts of the Porsche reference. Keep nearby AI and multiplayer cars on recorded sound too.

The cockpit rear camera needs to stay smooth even where the main view reaches 120 FPS. Keep its refresh rate visible in F4 and prevent shadow updates from freezing the feed.

At Spa, check frame spikes through Bruxelles, No Name and Pouhon while driving on Ultra. Preserve the near road and physics mesh. AI cars should steer through overtakes, face where they travel and stay within their speed and grip limits even on slow frames.


### Spa pit lane and circuit reference

Calibrate kerbs and runoff corner by corner from aerial references. Match tyre grip to the paved strip and gravel at each corner. Reconcile the timing distances with the physical circuit and align sector markings with their timing gates.
Use top-down aerial imagery across the full lap to check Spa against the 1:1 target. Keep the pit entry, pit road and exit continuously driveable with no terrain holes, overlapping textures or buildings in the road. Extend the white pit exit lines to meet the track.


User request:
> "i think we put a pause on phase 3 for now. I think lets pause phase 4 too and work on phase 3 + nurburgring (call it phase 5 for now imporvements) make phase 4 phase 6, and phase 5 phase 7. I want a clear implementation idea for improving the nurburgring and bringing it up to aseesto corsa level graphics and realism, One thing im noticing is the elevation changes arent drastic enough like the real nurburgring and we need more forest so that it feels like we are in the forest. also missing like red and white barriers, fenced barriers with cages, and sort of sponsor bridge etc. Then lets think about bringing the car up to realism as much as possible. the issue right now and why i killed it earlier was pitlane issues, We didnt have a clear enough pitlan and it was just thrown inot the middle of track. I need an actual pitlane we can drive in with our proper pitbox and support for multiple pit boxes in the future, speed limits etc. right now yellow flag systems are also broken and i think its just placeholder, get rid of ghost ai cars showing up as dots, until we impliment them lets not show them. It's nice seeing your ghost car on the map for timed laps. SO basically really study the nurburgring (all layouts) and bring the track to realism as much as possible (asseto corsa competizione level) and also implement the real physics etc, tyre wear, fuel, brake temp translating into efficiency, etc. I think the rear lights are bit too bright like it illuminates unlike the real headlights and fix sunset/dawn ambience. it should also have an actual 24 hour cycle for endurance races etc. Basically for this next phase we call phase 5 work on relaism of car + track so its like for real sim (need standard documentaion and add on to the current skills.md files for how to build tracks and cars that we currently have including car model extraction, wheel mapping, livery mapping etc. Once this is done. next step Is the improvements for ghost cars, and multiplayers settings which we should discuss more. then we can do multi class and tracks etc. I wnted the barriers to be fixed a bit more because a hard crash can get me out of track. technically it shouldnt happen barriers should stop me and prevnt me from noclipping etc. if you understand, please edit implimentation and idea.md and let me know if you need any clarifications?"

### 5.1 Authentic Surveyed Topography & Drastic Elevation Dynamics
- **Surveyed Elevation Benchmarks:**
  - Recalibrate and un-flatten the elevation spline to match the extreme vertical contours of the real Eifel circuit:
    - Lowest elevation: Breidscheid river bridge valley floor at $320.0\text{ m}$.
    - Highest elevation: Hohe Acht mountain ridge crest at $626.8\text{ m}$ (total vertical drop of **$306.8\text{ meters}$** / 1,007 feet).
  - **Fuchsröhre Roller-Coaster Compression:** Authentic sustained $11.7\%$ downhill plunge into severe vertical G-compression at the valley trough, followed by dramatic chassis rebound climbing up to Adenauer Forst.
  - **Ex-Mühle to Bergwerk Mountain Climb:** Authentic $300\text{ m}$ continuous mountain grade demanding full throttle momentum.
  - **Flugplatz & Pflanzgarten Jump Crests:** Crisp vertical curvature transitions that physically unweight the suspension and initiate transient airborne states without glitching raycast wheel contacts.
  - **Authentic Camber & Banking:** 33.0° steep concrete bowl at Caracciola-Karussell, 22.0° Kleines Karussell, and natural off-camber transitions at Hatzenbach and Wehrseifen.

### 5.2 Multi-Layer Dense Forest Immersion & Roadside Canopy Engine ("The Green Hell")
- **Visual Immersion Target:** Replicate the authentic, claustrophobic Eifel forest atmosphere where towering tree canopies enclose the asphalt ribbon.
- **Vegetation Hierarchy:**
  - Layer 1: Roadside undergrowth, grass tufts, and dense shrubs placed immediately behind the Armco barriers ($d = 5.5\text{ m} \dots 10.0\text{ m}$).
  - Layer 2: Mature evergreen spruce, Scots pine, and broadleaf European beech trees ($d = 10.0\text{ m} \dots 28.0\text{ m}$) with overhanging foliage canopies.
  - Layer 3: Deep mountain forest backdrop extending $28.0\text{ m} \dots 75.0\text{ m}$ up mountain ridges and down valleys.
- **Encroachment Prevention:**
  - Global 2D spatial clearance hash grid enforces strict minimum distance: $|d_{\text{lateral}}| \ge w_{\text{track}} / 2 + 5.5\text{ m}$ from ANY track segment, eliminating tree bleed-through onto adjacent track ribbons in tight hairpin switchbacks (Steilstrecke / Karussell, Dunlop-Kehre, Hohenrain).
- **GPU Instancing & Multi-LOD Optimization:**
  - Procedural tree clusters rendered via `THREE.InstancedMesh` with 1 draw call per chunk.
  - 2-Tier LOD system: LOD0 3D faceted geometry within $150\text{ m}$; LOD1 camera-facing cross-quad billboards beyond $150\text{ m}$.
  - Supports 600–900 trees per 2 km chunk while maintaining locked 60–120 FPS on Apple M4 Pro hardware.

### 5.3 High-Fidelity Trackside Assets, Catch Fencing, Red/White Barriers & Sponsor Bridges
- **FIA Debris Catch Fencing:**
  - $2.5\text{ m}$ steel vertical support stanchions supporting dark steel wire mesh safety cages mounted directly atop the Armco crash barriers along spectator zones, grandstands, and high-speed sections.
- **Red-and-White Impact Barriers:**
  - High-impact runoffs (Aremberg, Adenauer Forst, Wehrseifen, Ex-Mühle, Brünnchen, Hohenrain) equipped with red-and-white striped tire barrier stacks and Tecpro energy-absorbing barrier blocks with realistic physical contact friction ($\mu = 0.85$).
- **Authentic Overhead Sponsor Bridges & Gantries:**
  - Bilstein Bridge at Döttinger Höhe ($s \approx 19,200\text{ m}$).
  - Audi, Yokohama, and Dunlop overhead bridges on the Grand Prix straight and Nordschleife approach.
  - Overhead start/finish timing gantry with FIA 5-red-light starting rig.

### 5.4 Anti-Noclip Multi-Tier Safety Barriers & Continuous Collision Detection (CCD)
- **The Problem:** In violent high-speed crashes ($250\text{–}300+\text{ km/h}$), vehicles can tunnel through thin 2D barrier collision meshes and get trapped out of bounds.
- **Thickened Kinematic Collision Envelopes:**
  - Safety barriers are modeled as continuous 3D collision volumes with minimum depth $t \ge 0.50\text{ m}$ behind the Armco face.
  - Continuous physical barrier backing anchored deep into the terrain.
- **Continuous Collision Detection (CCD):**
  - Enable Continuous Collision Detection on the Rapier chassis rigid body:
    ```typescript
    bodyDesc.setCcdEnabled(true);
    ```
  - Rapier performs swept-sphere time-of-impact (TOI) calculations, guaranteeing zero barrier noclipping or tunneling even at $320\text{ km/h}$ impacts.

### 5.5 Authentic Dedicated Drivable Pit Lane, Pit Wall Divider & Pit Box Architecture
- **Physical Pit Lane Separation:**
  - Constructs a physically dedicated pit lane running parallel to the Start-Ziel straight, partitioned by a continuous concrete pit wall divider ($h = 1.05\text{ m}$, $w = 0.45\text{ m}$) topped with safety debris fencing and team pit perches.
- **Pit Lane Geometry & Wayfinding:**
  - **Deceleration Entry Lane:** Distinct angled pit entry diverts smoothly off the main straight with painted chevrons and deceleration braking markers.
  - **Concrete Pit Apron:** $7.5\text{ m}$ wide concrete paved roadway with team service stalls on driver-right and through-lane on driver-left.
  - **Team Pit Boxes:** Marked individual pit stalls ($6.5\text{ m} \times 3.2\text{ m}$) with bright yellow/white perimeter lines, overhead fuel and air hose gantry lollipop rigs, and team tool chests.
  - **Multi-Stall Multiplayer Support:** Engineered with $N \ge 10$ distinct sequential pit stalls, ready for multi-car multiplayer pit allocations.
  - **Acceleration Exit Merge Lane:** Extended blend lane separated by a solid white boundary line running down the main straight, preventing unsafe merges into high-speed traffic.
- **Pit Lane Service Logic (Speed Limiter Removed):**
  - No pit lane speed limiter exists on any track; there is no limiter threshold, toggle, hotkey, controller action, audio governor, or HUD state.
  - Pit lane geometry and stationary service behavior may remain where already implemented, but drivers are never forced or allowed to enable a pit speed limiter.

### 5.6 HUD Radar & Flag Cleanup
- **Removal of Broken Placeholder Yellow Flag System:**
  - Eradicated unreliable placeholder yellow flag triggers and flashing sector warnings from HUD.
- **Removal of Fake AI Competitor Dots:**
  - Removed synthetic moving competitor dots (#911, #1, #92, etc.) from the HUD radar and cockpit micro-radar.
- **Strict Retention of Player Ghost Car:**
  - The player's personal best ghost car blip and silhouette remain clearly visible on the HUD radar and cockpit display during timed hotlaps, providing clean visual reference against their session delta.

### 5.7 Full Vehicle Physical Realism (Assetto Corsa Standard)
- **Authentic Tyre Wear Simulation:**
  - Accumulates frictional slip energy:
    $$\Delta E_{\text{slip}} = (|F_x \cdot v_{\text{slip},x}| + |F_y \cdot v_{\text{slip},y}|) \cdot dt$$
  - Reduces peak Pacejka friction coefficient $D$ progressively over laps:
    $$D(t) = D_{\text{fresh}} \cdot \left(1.0 - k_{\text{wear}} \cdot \frac{E_{\text{accum}}}{E_{\max}}\right)$$
  - Models camber wear across tire shoulders and flat spots under severe braking lockups.
- **Dynamic Fuel Mass Consumption & Balance Shift:**
  - Dynamic fuel burn rate ($\sim 0.65\text{–}0.85\text{ L/min}$ at full throttle) depleting a $60.0\text{ L}$ tank ($0.75\text{ kg/L}$).
  - Burning off $45\text{ kg}$ of fuel reduces total vehicle mass and shifts corner weights and polar moment of inertia over endurance stints.
- **Brake Thermal Efficiency & Fade Dynamics:**
  - Per-corner rotor thermal simulation with aerodynamic cooling ($h_{\text{air}} = 1.8 + 0.36 v$) and frictional heat flux.
  - Dynamic friction curve:
    - Cold pads ($<200^\circ\text{C}$): Initial bite reduced ($\mu = 0.32$).
    - Optimal window ($350\text{–}650^\circ\text{C}$): Peak stopping bite ($\mu = 0.44$).
    - Thermal fade ($>750^\circ\text{C}$): Linear pad friction degradation down to $\mu = 0.19$ at $1,100^\circ\text{C}$ (up to $55\%$ brake fade).

### 5.8 Visual & Atmospheric Lighting Realism
- **Diffuse, Realistic Rear Taillights & Brake Lights:**
  - Replaced over-bright rear spotlights that unnaturally illuminated the world.
  - Tuned rear lights to realistic diffuse red glow (`emissiveIntensity = 1.8`) with localized pavement bounce and soft shadow falloff, eliminating unrealistic forward/global light projection.
- **Sunset & Dawn Atmospheric Ambience:**
  - Physically based atmospheric scattering model (Rayleigh and Mie scattering).
  - Warm golden hour low-angle sunlight, long dramatic shadows across the Eifel ridges, and soft violet/amber dusk transitions.
- **Continuous 24-Hour Day/Night Endurance Cycle:**
  - Time-of-day progression supporting configurable time compression ($1\times$ real-time, $12\times$, $24\times$, $48\times$) for authentic 24-hour endurance simulations.

#### Graphics and optimization target
Aim for “AAA level graphics” while keeping everything as optimized as possible. Judge the result from the driver’s seat in motion, in clear weather, rain and low sun.
- Give surfaces texture with normal maps, procedural noise, roughness maps and ambient occlusion.
- Combine an HDRI sky, volumetric clouds, volumetric light, half-resolution fog, soft shadows, global illumination and subsurface scattering.
- Use planar reflections, screen-space reflections and water caustics where the surface calls for them. Keep particles, bloom and color grading responsive to weather and light.
- Control cost with GPU instancing, better vegetation levels of detail, frustum culling, shadow maps and shadow caching, mesh quantization and compression.

### 5.9 Standardized Asset Creation & Pipeline Documentation (`docs/skills.md`)
- Authoritative engineering manual established in [`docs/skills.md`](file:///Users/le/Documents/racing%20game/docs/skills.md) documenting:
  - Procedural track creation pipeline: Centerline splines, surveyed DEM extraction, road sweep extrusion, barrier generation, catch fencing, sponsor bridges, pit lanes, chunk partitioning, collision trimeshes.
  - Vehicle asset pipeline: 3D model ingestion and sanitization, dynamic 4-wheel extraction and suspension rigging, standardized flat wrap UV unwrapping and livery mapping, lighting attachments.
  - Sound design pipeline: Headphone-safe audio synthesis, engine pulse layering, straight-cut gearbox filtering, and safety compression.

### 5.10 Anti-Nausea Cockpit Camera Horizon Lock & Damped Chassis Bump Dynamics
User request:
> "with car can we add like camera shake cause i noticed watching onboards that the nordschliefe is really bumpy but i dont want it to make a perosn nauseaus you know, the car can shake but the internal camers hsould be fixed in cockpit."

- **The Motion Sickness Problem:**
  - Real Nordschleife onboard footage displays intense chassis vibration over kerbs, compressions, and asphalt seams.
  - Applying raw, unfiltered angular pitch and roll shaking directly to the driver's camera causes acute vestibular-ocular conflict, simulator sickness, and nausea in first-person cockpit view.
- **Biomechanical Solution (Vestibulo-Ocular Reflex - VOR):**
  - **Stabilized Internal Cockpit Camera:** The camera's forward sightline applies an $85\text{–}90\%$ horizon lock. Angular pitch and roll rotations are heavily low-pass filtered, maintaining a smooth, stable road horizon ahead.
  - **Dynamic Cockpit Interior Vibration:** The physical car chassis, dashboard, steering column, A-pillars, and roll cage receive high-frequency vertical and angular displacement driven by suspension deflection $\Delta z$ and kerb strikes.
  - **Sensory Immersion:** The driver perceives the authentic bumpiness of the Nordschleife through the cockpit bouncing and vibrating vigorously in their peripheral vision, while their central gaze remains rock-solid and stable on the racing line, eliminating nausea.
  - Micro-displacement is clamped to $\le 2.5\text{ mm}$ to prevent geometry clipping.

### 5.11 Continuous Non-Jagged Spline Geometry with Authentic Road Surface Bumps
User request:
> "like do you get smooth track like its not jagged but there are bumps etc that"

- **Geometric Continuity vs. Surface Bumps:**
  - **Smooth Track Ribbon:** The primary track surface is extruded along an 8-pass Taubin faired cubic spline with $C^2$ second-derivative continuity. It is completely free of polygonal kinks, angular facets, or DEM staircasing, ensuring silky-smooth visuals and predictable tire contact patches.
  - **Authentic Multi-Band Bump Dynamics:**
    - *Macro-Elevation:* Surveyed vertical contours (Fuchsröhre plunge, Breidscheid depression, Bergwerk climb, Hohe Acht crest) are smoothly faired to preserve high-G vertical compressions and crest weightlessness.
    - *Medium-Wave Asphalt Settling:* Continuous procedural Perlin noise ($\lambda = 8\text{–}25\text{ m}$, amplitude $\pm 18\text{ mm}$) models the natural undulating character of the Eifel mountains.
    - *Short-Wave Micro-Bumps & Tar Seams:* Transverse bump impulses ($\lambda = 0.5\text{–}1.2\text{ m}$, amplitude $\pm 8\text{ mm}$) at historic tarmac expansion joints, repaired asphalt bands, and Karussell concrete slab seams.
  - **Physics Interaction:** These surface undulations excite the 240 Hz Rapier vehicle suspension spring-dampers directly, driving realistic wheel travel, tire load variation, and chassis vibration without polygonal jaggedness.

### 5.12 Dedicated Sound Design Pipeline & Headphone-Safe Gearbox Synthesis (`docs/skills.md`)
User request:
> "also sound design needs a dedicated skill for sure because with earphoens on the whine hurts my ears."

- **The Headphone Ear-Fatigue Problem:**
  - Straight-cut spur gearboxes produce a high-frequency acoustic meshing tone ($1,000\text{–}3,800\text{ Hz}$).
  - A high-Q resonant bandpass filter or unfiltered harmonic overtone in the $2.5\text{–}4.0\text{ kHz}$ range directly stimulates the human ear canal's natural resonant peak, causing ear strain, pain, and headaches in headphones.
- **Acoustic Engineering Fixes & Dedicated Skill (`docs/skills.md` Section 4):**
  - **Steep Low-Pass Rolloff:** 2nd-order Butterworth low-pass filter at $3,200\text{ Hz}$ ($-12\text{ dB/octave}$) cuts piercing high-frequency overtones.
  - **Ear-Canal Resonance Notch Filter:** Dedicated parametric notch filter centered at $3,500\text{ Hz}$ ($Q = 3.0$, gain $-8.0\text{ dB}$) eliminating the painful treble spike.
  - **Torque Load-Dependent Attenuation:** Whine volume is driven strictly by driveline torque. When cruising, coasting, or idling, transmission whine drops by $-18\text{ dB}$, eliminating persistent high-pitched drone.
  - **Rich Multi-Harmonic Engine Core:** Deep flat-six combustion rumble ($40\text{–}450\text{ Hz}$) with throaty intake roar under load anchors the soundscape.
  - **Dynamics Compressor & Brickwall Limiter:** Master bus compression clamps volume spikes, backfires, and crash impacts.

### 5.12.1 Persistent Multi-Channel Audio Mixer & In-Game Volume Settings
User request:
> "make settings to lower volume"

- **Accessible, Persistent Volume Mixer Modal (`SettingsModal`):**
  - **4-Channel Audio Architecture:**
    1. **Master Volume (0–100%, default 60%):** Global gain node controlling all downstream simulation audio, with one-click **MUTE AUDIO** toggle button.
    2. **Engine Combustion & Exhaust (0–100%, default 80%):** Controls flat-six cylinder combustion harmonics, sub-bass chassis rumble, intake roar under full throttle load, and unburnt fuel exhaust backfires.
    3. **Transmission & Straight-Cut Whine (0–100%, default 50%):** Dedicated channel allowing players to specifically dial back piercing dog-ring gear whine and differential coast resonance to prevent headphone fatigue.
    4. **Tires, Wind & Ambient Effects (0–100%, default 70%):** Manages dynamic aerodynamic air rush at high speeds, lateral tire scrub friction hiss, curb rumble vibrations, and shift clash effects.
  - **Live Real-Time Audio Gain Scaling:**
    - Sliders execute real-time updates directly into the Web Audio graph via `linearRampToValueAtTime`, providing smooth, instantaneous response with zero popping, clicking, or audio interruptions.
  - **Cross-Session Persistence:**
    - Settings are automatically persisted in browser `localStorage` (`fullofwater_audio_settings`) and reloaded automatically on session startup.
    - Includes a **RESET TO DEFAULTS** button to easily restore balanced defaults.
  - **Convenient In-Game & Menu Accessibility:**
    - **Main Menu Header:** Dedicated `SETTINGS` button (`#menu-settings-btn`) with speaker icon in the top studio navigation bar.
    - **In-Race HUD Status Bar:** Dedicated `VOL [V]` button (`#hud-settings-btn`) in the top-left diagnostic badge row.
    - **Global Keyboard Shortcut:** Press `[V]` anywhere in menus or on track to open/close the audio settings mixer immediately. `Escape` dismisses the settings modal cleanly without inadvertently quitting the race.

---

## 6. Phase 6: Private Multiplayer & Dynamic Race Procedures (Paused)

> **Status:** Paused per user directive while Phase 5 (Nürburgring & Car Realism) is underway.

User request:
> "multiplayer support, only private lobbies with 4 digit codes for people to join, so you can make your own lobby, and get settings, like lap count, number of people joining, need proper race start line for grand prix, for nurburgring it needs to be a rolling start before the start/finish line and a floating 3 light countdown, for grandprix settings it the standard 5 light sequence like real f1. no rolling start. multiplayer needs to have settings for collision which can be turned off. also now if i flip off track, I need to restart, can we make so we can spawn back on track near where we crashed etc. brainstorm a bit for phase 4 please?"

### 6.1 Private 4-Digit Lobbies & Host Configuration
- **Access Model & Room Codes:**
  - Multiplayer sessions are strictly private; no public matchmaker or open server browser.
  - Lobbies are addressed via simple **4-digit numeric codes** (e.g., `4821`, `7104`), making room sharing frictionless across chat, mobile screens, or voice calls.
  - The host clicks "CREATE LOBBY" to claim a unique 4-digit code generated from available signaling rooms.
  - Joining players enter the 4-digit PIN in the main menu / lobby dialog, or join via direct URL: `https://<host>:5173/?room=4821`.
- **Host Room Settings:**
  - **Circuit Selection:** Choose between Nürburgring Nordschleife (20.8 km), Nürburgring 24h Gesamtkurs (24.3 km), Nürburgring GP-Strecke (5.1 km), or High-Speed Proving Ground.
  - **Lap Count:** Select target race distance (e.g., 1 lap sprint on Nordschleife, 3, 5, 10, or 25 laps on GP-Strecke).
  - **Max Competitors:** Cap lobby capacity between 2 and 16 drivers.
  - **Collision Toggle:** ON / OFF (Ghost Mode).
- **Lobby Staging & Host Race Launch Controls:**
  - Real-time roster display showing connected peer driver tags, car numbers, livery choices, round-trip ping, and ready-state checkmarks.
  - User decision: *"for multiplayer can you make the options all standing lights because that's how it all is ow no rolling starts, also a option for leader to start/skip qualifying and that will just be a random order"*
  - **Host Launch Action Controls:**
    1. `START QUALIFYING [HOST]`: Starts Stage 1 hotlap qualifying session to seed the starting grid based on lap times.
    2. `SKIP QUALI & RACE (RANDOM GRID) [HOST]`: Bypasses qualifying entirely and starts the official race immediately, generating a randomized starting grid order (Fisher-Yates shuffle across all connected peers) and broadcasting it over WebRTC signaling.
    3. `🎲 SHUFFLE RANDOM GRID [HOST]`: On the Stage 2 grid staging dialogue, allows the host to re-shuffle starting positions on the fly prior to lights-out launch.
- **Universal Standing Lights Only:**
  - All multiplayer circuit options strictly specify standing F1 5-light sequence (`Nordschleife - Standing F1 5-Light`, `24h Gesamtkurs - Standing F1 5-Light`, `GP-Strecke - Standing F1 5-Light`, `Proving Ground Runway - Standing Start`).
  - Rolling starts are completely deprecated and removed across all multiplayer options and menus.

### 6.2 Format-Specific Race Start Sequences
Race start procedures are tailored specifically to the chosen circuit and motorsport discipline:

#### 6.2.1 Universal Standing Start (F1 5-Red-Light Sequence)
- **Universal Circuit Assignment:** Standard across all circuits (Nordschleife, 24h Gesamtkurs, GP-Strecke, Proving Ground).
- **Grid Formation:**
  - Staggered 2-by-2 standing grid boxes behind the Start-Ziel line ($6\text{ m} + \text{slot} \times 8\text{ m}$ spacing).
  - Cars held stationary with locked brakes and launch limiter active.
  - Starting slot is determined by Stage 1 qualifying best lap time OR randomized grid shuffle if qualifying was skipped or shuffled.
- **FIA 5-Red-Light Sequence:**
  1. Light 1 turns RED at $T = 1.0\text{ s}$.
  2. Light 2 turns RED at $T = 2.0\text{ s}$.
  3. Light 3 turns RED at $T = 3.0\text{ s}$.
  4. Light 4 turns RED at $T = 4.0\text{ s}$.
  5. Light 5 turns RED at $T = 5.0\text{ s}$.
  6. **Random Hold Delay:** Variable pause between $0.4\text{ s}$ and $2.4\text{ s}$ with all 5 red lights lit (matching FIA Formula 1 sporting regulations).
  7. **LIGHTS OUT:** All 5 red lights extinguish simultaneously $\to$ Green flag condition, throttle unlock, race timer commences!
- **Strict Rule:** **No rolling start** for races; rolling starts are completely retired.
- **Jump-Start Detection:** If vehicle forward movement exceeds $0.25\text{ m}$ before lights out, a jump-start violation is logged (triggering a 10-second post-race time penalty or pit drive-through notification).

#### 6.2.2 Qualifying & Time-Trial Flying-Lap Run-Up
- **User Directive:** *"time trial should be like qualifying so you spawn in before the line"*.
- **Shared Hotlap Start:** Qualifying, Time Attack, and Time Trial use the same pre-line run-up rather than the standing race grid.
- **Spawn Geometry:** $800\text{ m}$ behind Start/Finish on the Nordschleife and $450\text{ m}$ behind on the GP-Strecke, aligned with the track tangent.
- **Rolling Momentum:** Cars launch at $40\text{ m/s}$ ($144\text{ km/h}$) in 4th gear at 6,500 RPM and cross Start/Finish to commence the timed hotlap.

### 6.3 Smart Near-Crash Track Recovery & Respawn
User request: *"also now if i flip off track, I need to restart, can we make so we can spawn back on track near where we crashed etc."*

- **The Problem:** Resetting to $s=0$ (Start/Finish line) after an off-track flip 15 kilometers into the Nordschleife ruins the run and disconnects players from friends.
- **Trigger Conditions:**
  1. **Manual Driver Trigger:** Hitting `[R]` on the keyboard or tapping `RESPAWN` on the mobile controller.
  2. **Rollover Detection:** Automatic trigger if the car's vertical roof normal points downward ($\mathbf{u}_{\text{car}} \cdot (0, 1, 0) < 0.20$, $>78^\circ$ rollover tilt) for more than $2.5\text{ seconds}$.
  3. **Barrier Stuck Detection:** Stationary off-track outside Armco bounds for $>4.0\text{ seconds}$.
- **Centerline Projection & Anti-Exploit Placement:**
  1. Determine crash point coordinates $\mathbf{p}_{\text{crash}} = (x, y, z)$.
  2. Project $\mathbf{p}_{\text{crash}}$ onto the circuit centerline spline to obtain spline distance $s_{\text{crash}}$.
  3. Apply an anti-exploit distance offset so players can never gain distance by crashing forward:
     $$s_{\text{respawn}} = \max(0, s_{\text{crash}} - 8.0\text{ m})$$
  4. Query the centerline at $s_{\text{respawn}}$ for track center $\mathbf{p}_{\text{track}}$, tangent vector $\mathbf{t}$, surface normal $\mathbf{n}$, and local banking $\theta_{\text{bank}}$.
  5. Position vehicle centered on the racing line, elevated $+0.35\text{ m}$ above the asphalt to allow raycast suspension springs to settle naturally.
  6. Align vehicle heading directly with tangent $\mathbf{t}$ (facing downstream in valid racing direction).
  7. Reset linear velocity $\mathbf{v} = \mathbf{0}$, angular velocity $\boldsymbol{\omega} = \mathbf{0}$, wheel spin speeds $\omega_i = 0$, and shift transmission to 1st gear.
- **Safe Re-Entry Ghost Invulnerability:**
  - Upon respawning, the vehicle enters a $3.0\text{ second}$ translucent ghost state ($40\%$ opacity with glowing cyan perimeter shield).
  - Physical collision with other vehicles is disabled during ghosting, preventing approaching competitors at high speed from colliding into a recovering car.
  - Lap timing latches to `isLapValid = false` (`LAP INVALIDATED - RESPAWN`), ensuring competitive lap record integrity while allowing the race to continue.

### 6.4 Collision Settings & Multiplayer Physics Modes
- **Collision OFF (Ghost Mode - Default):**
  - Competitor vehicles are rendered as visual 3D glTF meshes with roof callsign pins and real-time wheel animations.
  - No Rapier rigid bodies or colliders are instantiated for remote cars.
  - Cars can pass through one another without physical bumping, preventing griefing, network-induced spinouts, and multi-car pileups on tight sections like Wehrseifen or Adenauer Forst.
- **Collision ON (Physical Contact Mode):**
  - Remote cars instantiate kinematic Rapier collision boxes matching vehicle extents ($4.5\text{ m} \times 2.0\text{ m} \times 1.1\text{ m}$).
  - Contact points trigger elastic restitution impulses and audio crash impacts.
  - Contact positions are smoothed via a dead-reckoning extrapolation filter to avoid rubber-banding.

---

## 7. Phase 7: Multi-Class Motorsport Ecosystem & Dynamic Series

### Headlight signals in traffic

Tap **/** or **Numpad Divide** for three flashes, day or night. **H** controls steady headlights and **N** opens the map. Drivers should see approaching flashes in rear views in solo and multiplayer races. Same-class rivals can defend. Slower classes and cars being lapped should make room when safe. AI can follow closely and flash to signal a pass, with time between bursts.

Daytime headlights should be visible at the lens without lighting up the road or track sides. Fade the beam with daylight and weather, soften nighttime glare slightly and keep circuit lighting independent of the driver's switch. Thick fog should obscure distant outlines while keeping the nearby road visible. The driver should see two beams in fog, with a distinct brightening and longer reach on each flash.

### Wet-weather visibility

Rain should move with wind and appear to streak past the car at speed. Water on the windshield should bead and move with airflow. Cars should throw up dense spray at the tyres and leave drifting mist in their wake. Include the player, AI and multiplayer traffic, with less spray on a drying line and a shared rendering budget for the grid.



User request:
> "phase 5 will be just building more tracks, cars, classes, series, etc and chaning menu based on that"

### 7.1 Multi-Class Vehicle Taxonomy & Homologation
Phase 7 expands vehicle options into formal motorsport classes, each with distinct physics weights, downforce coefficients, and powertrain dynamics:
- **LMH / LMDh (Hypercar & Prototype):** Top-tier endurance prototypes (e.g., Porsche 963, Ferrari 499P). 700 HP hybrid powertrain, all-wheel electric boost, high downforce, 1,030 kg minimum weight, top speeds approaching $340\text{ km/h}$.
- **GT3 / GTE (Production Racing):** Production-based GT racecars (Porsche 911 GT3 R / RSR-19, Ferrari 296 GT3, BMW M4 GT3, Corvette Z06 GT3.R). 515–540 HP, aerodynamic swan-neck wings, steel/carbon brakes, 1,250 kg weight.
- **Formula / Single-Seater:** Open-wheel formula machinery. 1,000 HP hybrid turbo V6, halo protection, extreme aerodynamic cornering grip ($3.5+\text{ G}$ lateral), ultra-light 798 kg chassis.
- **Cup / One-Make:** Pure analog racing machinery (Porsche 911 GT3 Cup). 510 HP, naturally aspirated flat-six, sequential manual gearbox, optional ABS/TC suppression for pure driver skill.
- **GT4 / Clubsport:** Entry-level GT sports cars with lower downforce, street-adjacent chassis dynamics, and close bumper-to-bumper racing.

### 7.2 Circuit Roster Expansion
Expanding beyond the Nürburgring complex to iconic international circuits:
- **Circuit de Spa-Francorchamps (Belgium):** 7.004 km, famous for Eau Rouge / Raidillon, Pouhon double apex, and Kemmel Straight.
- **Autodromo Nazionale Monza (Italy):** 5.793 km, "Temple of Speed", low-drag slipstream battles, Variante del Rettifilo chicane, and Curva Parabolica.
- **Circuit de la Sarthe / Le Mans (France):** 13.626 km, legendary 24 Hours of Le Mans layout, Mulsanne Straight, Porsche Curves, and Ford Chicanes.
- **Suzuka International Racing Course (Japan):** 5.807 km, unique figure-eight crossover layout, Esses, Degner curves, and 130R flat-out bend.
- **Mount Panorama / Bathurst (Australia):** 6.213 km, dramatic mountain climb and descent with vertical concrete barriers, The Cutting, Skyline, and Conrod Straight.

#### AI driving and track readiness
**Spa-Francorchamps is the reference circuit** because it has the best current circuit and pit-lane combination. The first preview turned through corners but failed to accelerate fully, use the width on entry and exit or stay flat out through fast sections. Tune the line and pace here first.

Monza’s runoff must stay open to a car going straight through a missed chicane. Trace the outer barriers independently of the racing line, keep collision walls on the visible rails and avoid a hidden pinch point at pit entry. Check frame cost in solo driving as well as full fields.

Monza should meet the Spa standard for a continuous pit road and wall, real-world entry markings, usable escape roads, raised anti-cut kerbs and trees planted on the terrain. Keep the visible runoff and tyre grip tied to the same circuit data. Use overhead imagery and FIA diagrams for placement, with estimated dimensions checked in driving tests.

The user has done a full pass on Spa, Monza and Red Bull Ring and still sees issues on all three. Work on AI alongside circuit fixes. Distinguish a usable main driving line from a finished track.

Use real pole times and race pace to benchmark the AI. Drivers should be able to push at different points in a race, carry different fuel loads and manage tyre health. Keep the established line while limiting corner speed, acceleration and braking to the available grip.

#### Racecraft, qualifying and endurance teams
- Keep cars of the same class close in performance so driver skill decides qualifying and races. Drivers need individual pace, consistency and lap variation. Compare pole-to-last gaps with real timing. For Formula 1, use real driver and car performance data where available and account for the 107% rule.
- Build grids with stronger, mid-field and amateur teams. Racecraft includes slipstreaming, passing, defending, leaving space and handling faster classes and lapping traffic.
- A driver swap can put a faster or slower driver in the same car. Driver order and stint lengths should matter for races and career strategy. Apply the relevant series, class and event rules to crew ratings and eligibility.
- Spa offers live qualifying or simulated seeding in solo and multiplayer. The ten-minute session starts on track with pit releases, out-laps, push laps and in-laps. Drivers already on a valid flying lap at the flag can finish it. F8 ends qualifying immediately for solo drivers or the host. Show estimated times separately when a driver has no recorded lap.
- WEC has 36 cars and IMSA has 61, including human seats. A GT3 class win shows P1 in class with overall position secondary. The host runs the field until the shared result is final, including while the host has settings open or has finished. Solo also offers two AI, a 20-car single-class grid, and the historical 2025 Spa F1 grid.

#### Regular races and broadcast timing
- Default to regular lap races. Six-hour sessions are unnecessary. Offer driver changes as an option for short races.
- Use F1, WEC and IMSA broadcasts as timing references. Separate classes, keep the player visible and show full laps down when the gap reaches one lap.
- Warn the player with a blue flag for lapping traffic or a faster class catching them. Use race-time penalties for infractions and keep contact configurable.
- Review fuel consumption, tyre life and grip loss for all cars. Fill gaps in vehicles and liveries. Better low-poly models may replace existing ones when they preserve cockpit visibility, wheel alignment and paint.

#### Race control and damage

Give Damage and Penalties independent switches in Quick Race and the multiplayer paddock. Both start on. The host chooses the rules for the whole field. Contact, caution flags and qualifying lap validity stay independent of race time penalties.

Use Spa as the reference for race control and damage together. Apply the same rules to human and AI drivers in solo and multiplayer. Show the caution, damage and penalties in the cockpit, allow repairs in the pits and include penalties in class results. Keep full grids efficient.

#### Spa pit strategy, contact and performance
- Aim for Gridline-quality environments, buildings and lighting at Spa while keeping Ultra above 60 FPS with a full grid. Include the start and busy corners in the target.
- Start the visual upgrade at Spa. Keep the HD player cars and cockpits, prioritize nearby opponents and keep a full grid smooth. Improve track wear, baked shading, forests, crowds, fences and sky lighting together. Use simpler geometry for distant traffic and the rear camera. Compare frame times on the grid and in traffic through Bruxelles, No Name and Pouhon.
- Use [Gridline](https://gamelarp.com/play/gridline) as a reference for how polished a browser circuit can look while driving smoothly. Its track quality and performance stood out.
- Slowdowns also happen in Performance at 70% render scale. Check frame times at Bruxelles, No Name and Pouhon with the cockpit mirror on, both in traffic and with open road.
- Validate racecraft and multiplayer together at Spa. A prototype needs to clear groups of GT cars, abandon a blocked pass and leave room through Bruxelles. Slower classes should hold a predictable line. Use the same field for both drivers from qualifying through class results.
- Use Spa as the reference for proper player and AI stops. Change tyres and refuel according to the series. AI should decide when to pit based on fuel range, tyre condition, weather and optional driver changes.
- Keep fuel, wear and grip consistent between player and AI. Check calibration against real stint data. Make contact work both ways for AI opponents and multiplayer. Identify straightforward rear impacts and leave disputed incidents unpenalised.
- Check new cars for the recurring cycloidal engine sound. Keep the earlier steady-order audio checks in the import workflow.
- Investigate Ultra drops to 13 FPS around Spa and test whether they coincide with loading the next chunk. Compare the [Cosa Racing gameplay](https://cosaracing.com/#gameplay) aesthetic with the current high-detail models before deciding on a global art change.

### 7.3 Dynamic Series Hub & Menu Architecture
- The Main Menu evolves from a single-car turntable into a multi-tiered motorsport hub:
  - **Series Selector:** Choose championship tier (`Endurance World Series`, `Grand Prix Formula Championship`, `Porsche Carrera Cup`, `GT3 Sprint Challenge`).
  - **Class-Filtered Vehicle Grid:** Selecting a series filters vehicle selection strictly to homologated entries for that championship.
  - **Event / Schedule Calendar:** Series-specific race calendars with dedicated lap counts, weather presets, and qualifying formats.
  - **Livery & Team Selector:** Select team liveries, custom race numbers, and driver tags per series.

### 7.4 Proper Sim Landing Hub & Stepped Configuration Architecture

User request & feedback:
> "I need a proper menu, so singleplayer and multiplayer option on landing. singleplayer would route to just our current page. I need this to be like a real sim, so you would select class, then vehicle, then map, then lap count/mode, then weather and time settings. then a ready button to load in. right now for both multiplayer and singleplayer the rolling start happens while im still in menu there should be a menu ready button that has like 10 second timer before we load in for multiplayer basically the same thing, but with extra options, also there needs to be some qualifying session before race to decide starting grid. lets support up to 10 cars. dont build anythign yet, render me some menu layout etc and I will give feedback. basically in game you cant really change much so the top left display can be simplified too"
>
> User feedback on layout:
> "i think singleplayer is fine without a buffer on standing starts, for rolling start it should also be okay. For multiplayer we need a way for each player to press ready and once all is ready lobby host can start, and then you go straight into hotlap. and once quali is done, same thing for race, ready buttons and leader starts then you just get into starting sequence, and no need for buffer because we dont do any setting on track."

- **Landing Portal Selection:**
  - Landing screen features a dedicated two-path sim entry: **SINGLEPLAYER SIMULATION** vs **MULTIPLAYER PADDOCK (UP TO 10 CARS)**.
  - Direct, focused visual gateway replacing the immediate track spawn.
- **Stepped Sim Configuration Wizard (Singleplayer):**
  1. **Step 1: Motorsport Class Selection**
     - Homologated categories: `GT3 / GTE` (Porsche 911 RSR-19), `LMH Prototype / Hypercar`, `Formula / Single Seater`, `Porsche Cup`, `GT4 Clubsport`.
  2. **Step 2: Vehicle & Livery Selection**
     - Interactive 3D Showroom turntable stage previewing the chosen vehicle, factory racing liveries, and custom competition numbers (`#0`–`#999`).
  3. **Step 3: Circuit / Track Selection**
     - `Nürburgring Nordschleife` (20.8 km Eifel loop), `Nürburgring 24h Gesamtkurs` (24.3 km endurance), `Nürburgring GP-Strecke` (5.1 km FIA Grand Prix), `High-Speed Proving Ground` (6.0 km test runway).
  4. **Step 4: Race Mode & Distance**
     - Modes: `Quick Race (Standing / Rolling Start)`, `Time Attack`, `Practice Session`.
     - Lap Distance: Configurable from `1` to `25` laps.
  5. **Step 5: Environmental Atmospheric Conditions**
     - Weather: `Clear Blue Sky`, `Eifel Overcast`, `Heavy Rain (Wet Grip & Hydroplaning)`.
     - Time of Day: `12:00 High Noon`, `06:30 Sunrise`, `19:30 Golden Sunset`, `23:30 Midnight Endurance`.
  6. **Launch (Direct Ingress, No Buffer):**
     - Clicking `START SESSION / ENTER CIRCUIT` loads directly into the starting procedure (standing start or rolling formation) without artificial buffer delay, as all vehicle and environmental configurations are completed beforehand.
- **Multiplayer Paddock, 2-Stage Ready Gates & Pre-Race Qualifying:**
  - Supports up to **10 competitors** in private 4-digit PIN rooms.
  - **Stage 1 (Lobby Readiness & Hotlap Launch):**
    - Each player selects their car and livery, and clicks `READY`.
    - Real-time connected driver roster displays status of all 10 slots.
    - Once all players are ready, the lobby host button unlocks: `START QUALIFYING`.
    - Clicking `START QUALIFYING` immediately loads all drivers into the qualifying hotlap session.
  - **Stage 2 (Qualifying Hotlap Shootout):**
    - Drivers run their flying lap to set their fastest qualifying split and lap time.
    - Real-time hotlap timing is transmitted to all peers.
  - **Stage 3 (Post-Quali Grid Staging & Race Launch):**
    - Once qualifying concludes, the Grid Staging modal displays the official starting grid order (P1 pole position down to P10) based on lap times.
    - Each driver clicks `READY FOR RACE`.
    - Once all drivers are ready, the host/leader clicks `START RACE`.
    - Drivers spawn directly in their assigned grid boxes, and the track start sequence triggers immediately (GP 5-red-light standing start or Nordschleife rolling start) with zero countdown buffer.
- **In-Game HUD Simplification:**
  - With session conditions (track, laps, weather, time) pre-configured in the wizard, in-race runtime controls (`WEATHER [U]`, `TIME [T]`, `LIGHTS [H]`, `GHOST [K]`, `MULTIPLAYER [O]`) are removed from the in-game display.
  - Top-left HUD is streamlined into an authentic, uncluttered professional motorsport timing cluster: Delta split, Lap time, Best lap, Sector status bar (S1–S9), and Landmark name.

### 7.5 Official Championship Series & Class Taxonomy

User request:
> "https://www.fiawec.com/en/page/grid
> https://www.imsa.com/weathertech/standings
> https://www.gt-world-challenge-europe.com/cars
> for same spec like carrera cup we just need one good model and liveries.
> For f1 we can get one generic model and livery changes but we do need to fine tune all the different teams cars
> what about lemans? so european lemans series? other minilemans series?
> we will need all the tracks for all the series with all the cars. please check and do research, if cars are cross compatible thats good cause we want modular, however if stuff like tuning, bop is different we will need to make separate version with different tunings cause we are a sim"

#### 7.5.1 Series Roster & Class Structures

1. **FIA World Endurance Championship (WEC):**
   - **Official Grid Reference:** `https://www.fiawec.com/en/page/grid`
   - **Format:** Top-tier world championship endurance racing. Regular lap races with multi-class traffic and optional compressed driver changes.
   - **Classes Racing Simultaneously:**
     - **Hypercar (LMH & LMDh):**
       - Porsche 963 (4.6L Twin-Turbo V8 Hybrid, 680 HP, 1,030 kg)
       - Ferrari 499P (3.0L Twin-Turbo V6 Hybrid AWD, 680 HP, 1,030 kg)
       - Toyota GR010 Hybrid (3.5L Twin-Turbo V6 Hybrid AWD, 680 HP, 1,040 kg)
       - Cadillac V-Series.R (5.5L NA V8 Hybrid, 670 HP, 1,030 kg)
       - BMW M Hybrid V8 (4.0L Twin-Turbo V8 Hybrid, 680 HP, 1,030 kg)
       - Alpine A424 (3.4L Single Turbo V6 Hybrid, 675 HP, 1,030 kg)
       - Peugeot 9X8 2024 (2.6L Twin-Turbo V6 Hybrid AWD, 680 HP, 1,030 kg)
       - Lamborghini SC63 (3.8L Twin-Turbo V8 Hybrid, 680 HP, 1,030 kg)
       - Isotta Fraschini Tipo 6-C (3.0L Single Turbo V6 Hybrid AWD, 680 HP, 1,030 kg)
     - **LMGT3:**
       - Porsche 911 GT3 R (992) *(Active in repo)*
       - Ferrari 296 GT3
       - BMW M4 GT3
       - Chevrolet Corvette Z06 GT3.R
       - Aston Martin Vantage AMR GT3 Evo
       - Ford Mustang GT3
       - McLaren 720S GT3 Evo
       - Lamborghini Huracán GT3 Evo 2
       - Lexus RC F GT3
   - **Circuits / Maps:** Circuit de la Sarthe (24 Hours of Le Mans), Spa-Francorchamps, Autodromo Enzo e Dino Ferrari (Imola), Circuit of the Americas (COTA), Interlagos, Fuji Speedway, Bahrain International Circuit, Lusail International Circuit.

2. **IMSA WeatherTech SportsCar Championship:**
   - **Official Grid Reference:** `https://www.imsa.com/weathertech/standings`
   - **Format:** North American endurance and sprint series featuring legendary rough-surface circuits, 36+ car multi-class fields, and strict safety car wave-arounds.
   - **Classes Racing Simultaneously:**
     - **Grand Touring Prototype (GTP / LMDh):**
       - Acura ARX-06 (2.4L Twin-Turbo V6 Hybrid, 670 HP, 1,030 kg)
       - Porsche 963
       - Cadillac V-Series.R
       - BMW M Hybrid V8
       - Lamborghini SC63 (Endurance Cup)
     - **Le Mans Prototype 2 (LMP2):**
       - Oreca 07 Gibson (Gibson GK428 4.2L NA V8 spec engine, 540–600 HP, 950 kg)
     - **GTD PRO & GTD (FIA GT3 Platform):**
       - Corvette Z06 GT3.R
       - Porsche 911 GT3 R (992)
       - Ferrari 296 GT3
       - BMW M4 GT3
       - Ford Mustang GT3
       - Lexus RC F GT3
       - Aston Martin Vantage AMR GT3 Evo
       - McLaren 720S GT3 Evo
       - Mercedes-AMG GT3 Evo
       - Acura NSX GT3 Evo22
       - Lamborghini Huracán GT3 Evo 2
   - **Circuits / Maps:** Daytona International Speedway Road Course (Rolex 24), Sebring International Raceway (12 Hours), Long Beach Street Circuit, Laguna Seca, Watkins Glen International, Canadian Tire Motorsport Park (Mosport), Road America, Virginia International Raceway (VIR), Indianapolis Motor Speedway Road Course, Michelin Raceway Road Atlanta (Petit Le Mans).

3. **GT World Challenge Europe (SRO / Fanatec):**
   - **Official Grid Reference:** `https://www.gt-world-challenge-europe.com/cars`
   - **Format:** Dedicated FIA GT3 championship divided into Endurance Cup (including 24 Hours of Spa) and Sprint Cup (two 60-minute sprint races per weekend with driver changes).
   - **Class:**
     - **GT3 (FIA Homologated):**
       - Aston Martin Vantage AMR GT3 Evo
       - Audi R8 LMS GT3 Evo II
       - BMW M4 GT3
       - Ferrari 296 GT3
       - Ford Mustang GT3
       - Lamborghini Huracán GT3 Evo 2
       - McLaren 720S GT3 Evo
       - Mercedes-AMG GT3 Evo
       - Porsche 911 GT3 R (992) *(Active in repo)*
   - **Circuits / Maps:** Circuit Paul Ricard, Brands Hatch (GP & Indy), Misano World Circuit, Circuit de Spa-Francorchamps (24h of Spa), Hockenheimring, Nürburgring GP-Strecke *(Active in repo)*, Circuit de Nevers Magny-Cours, Circuit Ricardo Tormo (Valencia), Circuit de Barcelona-Catalunya, Jeddah Corniche Circuit.

4. **European Le Mans Series (ELMS) & "Mini-Le Mans" Series:**
   - **Formats:**
     - **ELMS:** European continental endurance championship with 4-hour races.
     - **Asian Le Mans Series:** Winter endurance championship across the Middle East and Southeast Asia.
     - **Michelin Le Mans Cup ("Mini-Le Mans"):** Support sprint series racing directly on Circuit de la Sarthe during 24 Hours of Le Mans week.
   - **Classes:**
     - **LMP2 & LMP2 Pro/Am:** Oreca 07 Gibson (full unrestricted 600 HP V8 in ELMS).
     - **LMP3:** Ligier JS P320 & Duqueine M30 - D08 (Nissan VK56 5.6L NA V8, 460 HP, 950 kg).
     - **LMGT3:** Aston Martin, Ferrari 296, Lamborghini Huracán, Porsche 911 GT3 R.
   - **Circuits / Maps:** Circuit de Barcelona-Catalunya, Circuit Paul Ricard (Le Castellet), Autodromo Enzo e Dino Ferrari (Imola), Circuit de Spa-Francorchamps, Autodromo Internazionale del Mugello, Autódromo Internacional do Algarve (Portimão), Sepang International Circuit, Dubai Autodrome, Yas Marina Circuit.

5. **Porsche Carrera Cup (Single-Make Spec Championship):**
   - **Architecture Directive:** Single high-fidelity 3D model with team liveries. Zero Balance of Performance adjustments; analog racing with ABS and Traction Control electronically disabled.
   - **Class:**
     - **Porsche 911 GT3 Cup (Type 992 Spec):**
       - Chassis: 992 lightweight body in white with carbon doors, hood, and rear wing.
       - Powertrain: 4.0L Water-Cooled Naturally Aspirated Flat-Six, 510 PS (375 kW) @ 8,400 RPM.
       - Transmission: 6-speed sequential dog-ring gearbox with paddle shifters.
       - Electronics: Pure analog motorsport spec (NO ABS, NO Traction Control).
   - **Circuits / Maps:** Nürburgring GP-Strecke *(Active in repo)*, Circuit de Spa-Francorchamps, Autodromo Nazionale Monza, Circuit de Monaco, Red Bull Ring, Circuit Zandvoort, Hungaroring.

6. **Grand Prix World Championship (Formula 1 Single-Seater):**
   - **Architecture Directive:** Single generic modern ground-effect base 3D model with team liveries, but distinct mathematical physics and tuning profiles for each team.
   - **Team-Specific Physics Tuning Profiles:**
     - **Aero Polar Variations:** Distinct lift-to-drag ratios ($L/D$) and ground-effect tunnel sensitivities. Red Bull Racing spec features higher aerodynamic efficiency and low drag at speed; McLaren spec features high-downforce mid-speed cornering bite; Ferrari spec features low straight-line drag.
     - **Power Unit & ERS Mapping:** 1.6L V6 Turbo Hybrid (1,000 HP total). Honda RBPT, Ferrari 066/12, Mercedes M15, and Renault E-Tech power units receive distinct torque curves, turbo spool lag, and MGU-K electrical deployment/harvesting efficiency profiles.
     - **Mechanical Geometry:** Tailored anti-dive, anti-squat suspension kinematics, spring rates, and weight distributions ($798\text{ kg}$ FIA baseline).
   - **Circuits / Maps:** Full 24-race global circuit roster: Bahrain, Jeddah, Melbourne (Albert Park), Suzuka, Shanghai, Miami, Imola, Monaco, Montreal, Barcelona, Red Bull Ring, Silverstone, Hungaroring, Spa, Zandvoort, Monza, Baku, Singapore (Marina Bay), Austin (COTA), Mexico City, Interlagos, Las Vegas Strip, Lusail, Yas Marina.

---

### 7.6 Modular 3D Ingestion Architecture vs. Series-Specific BoP & Tuning

User directive: *"if cars are cross compatible thats good cause we want modular, however if stuff like tuning, bop is different we will need to make separate version with different tunings cause we are a sim"*

To maximize rendering performance and storage efficiency while preserving simulation rigor:
* **Decoupled Asset Architecture:**
  - **Shared Visual 3D Rig (glTF/GLB):** One master 3D mesh model per physical vehicle chassis (e.g. `porsche_963.glb`, `porsche_911_gt3_r_992.glb`, `ferrari_296_gt3.glb`, `oreca_07.glb`) loaded once into memory with Draco compression.
  - **Series-Specific Homologation & BoP Configuration Layer (`*.bop.json`):**
    Each vehicle directory contains dedicated regulatory profiles that configure mass, air restrictors, boost maps, torque ceilings, ballast, and tire models based on the active series.

```
public/assets/cars/porsche_911_gt3_r/
├── model.glb                      <- Shared 3D chassis, wheels, cockpit geometry
├── wraps/                         <- High-res 1024x1024 wraps and liveries
├── sro_gt3.bop.json               <- GT World Challenge Europe (Pirelli DHF, SRO ballast, ride height)
├── wec_lmgt3.bop.json             <- FIA WEC (Goodyear Eagle, driveshaft torque limits, Le Mans trim)
└── imsa_gtd.bop.json              <- IMSA WeatherTech (Michelin Pilot Sport, VP fuel, restrictor)
```

#### Real-World Cross-Series BoP & Tuning Variations

| Shared Vehicle 3D Model | Series Regulatory Context | Series-Specific Physics & BoP Tuning Variations |
| :--- | :--- | :--- |
| **Porsche 963 LMDh**<br>**Cadillac V-Series.R**<br>**BMW M Hybrid V8** | **FIA WEC (Hypercar)** | • Driveshaft torque sensors strictly enforce FIA 500–520 kW power curve.<br>• Virtual Energy Tank (MJ stint allocation) cutoffs.<br>• Michelin WEC slick tire compound & cold tire pressure regulations.<br>• FIA homologated low-drag aerodynamic wing trim. |
| **Porsche 963 LMDh**<br>**Cadillac V-Series.R**<br>**BMW M Hybrid V8** | **IMSA (GTP)** | • IMSA torque curve calibration & VP Racing E85 fuel density.<br>• Michelin IMSA medium/soft tire carcass.<br>• IMSA-mandated dive-plane angles and rear diffuser gurney flaps. |
| **Porsche 911 GT3 R (992)**<br>**Ferrari 296 GT3**<br>**BMW M4 GT3**<br>**Aston Martin Vantage**<br>**Corvette Z06 GT3.R** | **GT World Challenge (SRO)** | • SRO engine restrictor plates and turbo boost pressure curves.<br>• Spec Pirelli P Zero DHF tire model.<br>• SRO minimum ride height (70mm front, 85mm rear) and success ballast ($+0\dots +60\text{ kg}$). |
| **Porsche 911 GT3 R (992)**<br>**Ferrari 296 GT3**<br>**BMW M4 GT3**<br>**Aston Martin Vantage**<br>**Corvette Z06 GT3.R** | **FIA WEC (LMGT3)** | • Driveshaft torque sensor caps power to $< 400\text{ kW}$.<br>• Spec Goodyear Eagle slick tire model.<br>• FIA fuel flow meter limits ($1.8\text{ kg/min}$).<br>• Le Mans long-straight low-drag wing setup. |
| **Porsche 911 GT3 R (992)**<br>**Ferrari 296 GT3**<br>**BMW M4 GT3**<br>**Aston Martin Vantage**<br>**Corvette Z06 GT3.R** | **IMSA (GTD / GTD PRO)** | • IMSA air restrictor tables and balance ballast (baseline $1,300\text{ kg}$).<br>• Spec Michelin Pilot Sport S9M compound.<br>• Pro-Am setup restrictions in GTD vs unrestricted pro setups in GTD PRO. |
| **Oreca 07 Gibson** | **European Le Mans (ELMS)** | • Unrestricted Gibson GK428 4.2L V8 producing full 600 HP.<br>• High-downforce sprint aero kit with standard front dive planes.<br>• Minimum weight $950\text{ kg}$. |
| **Oreca 07 Gibson** | **WEC / 24 Hours of Le Mans** | • De-tuned Gibson V8 (540–560 HP) with lower rev limiter.<br>• Mandatory Le Mans low-drag bodywork kit.<br>• $+20\text{ kg}$ ballast weight ($970\text{ kg}$ total) to preserve speed buffer below Hypercar. |
| **Oreca 07 Gibson** | **IMSA (LMP2)** | • IMSA spec Gibson engine calibration and Michelin IMSA tire carcass.<br>• IMSA telemetry logger integration. |

---

### 7.7 Master Vehicle Acquisition Roster for Phase 7

Consolidated list of unique 3D vehicle models to acquire, adapt, and rig:

| # | Master Vehicle Model | Physical Class | Target Series Deployments | Powertrain DNA | Base Weight | Status / Asset Source |
|---|---|---|---|---|---|---|
| 1 | **Porsche 911 GT3 R (992) / RSR-19** | GT3 / GTE | WEC, IMSA, GT World Ch., ELMS | 4.2L NA Flat-6, 515–565 HP | 1,245 kg | **Active in Repo** (`model.glb`, CC-BY Karol Miklas) |
| 2 | **Porsche 963 LMDh** | Hypercar / GTP | WEC Hypercar, IMSA GTP | 4.6L TT V8 Hybrid, 680 HP | 1,030 kg | Candidate CAD / glTF |
| 3 | **Ferrari 499P LMH** | Hypercar | WEC Hypercar | 3.0L TT V6 Hybrid AWD, 680 HP | 1,030 kg | Candidate CAD / glTF |
| 4 | **Toyota GR010 Hybrid** | Hypercar | WEC Hypercar | 3.5L TT V6 Hybrid AWD, 680 HP | 1,040 kg | Candidate CAD / glTF |
| 5 | **Cadillac V-Series.R** | Hypercar / GTP | WEC Hypercar, IMSA GTP | 5.5L NA V8 Hybrid, 670 HP | 1,030 kg | Candidate CAD / glTF |
| 6 | **BMW M Hybrid V8** | Hypercar / GTP | WEC Hypercar, IMSA GTP | 4.0L TT V8 Hybrid, 680 HP | 1,030 kg | Candidate CAD / glTF |
| 7 | **Acura ARX-06** | GTP | IMSA GTP | 2.4L TT V6 Hybrid, 670 HP | 1,030 kg | Candidate CAD / glTF |
| 8 | **Alpine A424** | Hypercar | WEC Hypercar | 3.4L Single Turbo V6 Hybrid, 675 HP | 1,030 kg | Candidate CAD / glTF |
| 9 | **Peugeot 9X8 2024** | Hypercar | WEC Hypercar | 2.6L TT V6 Hybrid AWD, 680 HP | 1,030 kg | Candidate CAD / glTF |
| 10 | **Lamborghini SC63** | Hypercar / GTP | WEC Hypercar, IMSA GTP | 3.8L TT V8 Hybrid, 680 HP | 1,030 kg | Candidate CAD / glTF |
| 11 | **Oreca 07 Gibson** | LMP2 | ELMS, WEC Le Mans, IMSA, Asian LMS | Gibson GK428 4.2L NA V8, 540–600 HP | 950–970 kg | Candidate CAD / glTF |
| 12 | **Ligier JS P320** | LMP3 | ELMS LMP3, Le Mans Cup, Asian LMS | Nissan VK56 5.6L NA V8, 460 HP | 950 kg | Candidate CAD / glTF |
| 13 | **Ferrari 296 GT3** | GT3 | WEC, IMSA, GT World Ch., ELMS | 3.0L TT 120° V6, 600 HP | 1,265 kg | Candidate CAD / glTF |
| 14 | **BMW M4 GT3** | GT3 | WEC, IMSA, GT World Ch. | 3.0L TT Inline-6, 590 HP | 1,265 kg | Candidate CAD / glTF |
| 15 | **Corvette Z06 GT3.R** | GT3 | WEC, IMSA GTD PRO / GTD | 5.5L Flat-Plane V8, 600 HP | 1,250 kg | Candidate CAD / glTF |
| 16 | **Aston Martin Vantage GT3 Evo** | GT3 | WEC, IMSA, GT World Ch., ELMS | 4.0L TT V8, 540 HP | 1,260 kg | Candidate CAD / glTF |
| 17 | **Ford Mustang GT3** | GT3 | WEC, IMSA, GT World Ch. | 5.4L NA Coyote V8, 550 HP | 1,280 kg | Candidate CAD / glTF |
| 18 | **Mercedes-AMG GT3 Evo** | GT3 | IMSA GTD, GT World Ch. | 6.2L NA V8, 550 HP | 1,285 kg | Candidate CAD / glTF |
| 19 | **Audi R8 LMS GT3 Evo II** | GT3 | GT World Challenge Europe | 5.2L NA V10, 585 HP | 1,260 kg | Candidate CAD / glTF |
| 20 | **McLaren 720S GT3 Evo** | GT3 | WEC, IMSA, GT World Ch. | 4.0L TT V8, 580 HP | 1,250 kg | Candidate CAD / glTF |
| 21 | **Porsche 911 GT3 Cup (992)** | Cup (Spec) | Porsche Carrera Cup | 4.0L NA Flat-6, 510 HP, No ABS/TC | 1,260 kg | Derived from 992 chassis |
| 22 | **Grand Prix Concept 2026** | Formula 1 | Formula 1 World Championship | 1.6L V6 Turbo Hybrid, 1,000 HP (10 team tunes) | 798 kg | Candidate CAD / glTF |
| 23 | **Porsche 718 Cayman GT4 RS** | GT4 | GT4 Clubsport Trophy | 4.0L NA Flat-6, 500 HP | 1,330 kg | Candidate CAD / glTF |
| 24 | **Toyota GR Supra GT4 EVO** | GT4 | GT4 Clubsport Trophy | 3.0L Turbo Inline-6, 430 HP | 1,350 kg | Candidate CAD / glTF |

---

### 7.8 Master Circuit Roster Across All Series

Complete inventory of surveyed racing circuits required across all 6 motorsport disciplines:

| # | Circuit Name | Country | Length | Turns | Key Landmark Sectors | Hosting Series | Status in Repository |
|---|---|---|---|---|---|---|---|
| 1 | **Nürburgring Nordschleife** | Germany | 20.710 km | 73 | Karussell, Flugplatz, Fuchsröhre, Döttinger Höhe | GT3, GT4, NLS / VLN | **Active** (Surveyed OSM + SRTM DEM) |
| 2 | **Nürburgring 24h Gesamtkurs** | Germany | 25.378 km | 89 | Full GP + Nordschleife transition loops | 24h Nürburgring, WEC | **Active** (Surveyed OSM + SRTM DEM) |
| 3 | **Nürburgring GP-Strecke** | Germany | 5.148 km | 16 | Mercedes-Arena, Dunlop-Kehre, Schumacher-S | GT3 Sprint, Carrera Cup, GT4 | **Active** (Surveyed OSM + SRTM DEM) |
| 4 | **High-Speed Proving Ground** | Germany | 6.000 km | 2 | Runway launch box, concentric skidpads | Testing, Acceleration, Top Speed | **Active** (Procedural Rapier arena) |
| 5 | **Circuit de la Sarthe (Le Mans)** | France | 13.626 km | 38 | Mulsanne, Indianapolis, Arnage, Porsche Curves | 24 Hours of Le Mans, WEC, Le Mans Cup | Planned (OSM spline + DEM) |
| 6 | **Circuit de Spa-Francorchamps** | Belgium | 7.004 km | 19 | Eau Rouge, Raidillon, Kemmel, Pouhon, Blanchimont | WEC, GT World Ch., F1, ELMS, Carrera Cup | Planned (OSM spline + DEM) |
| 7 | **Autodromo Nazionale Monza** | Italy | 5.793 km | 11 | Variante del Rettifilo, Curva Grande, Ascari, Parabolica | WEC, GT World Ch., F1, Carrera Cup | Planned (OSM spline + DEM) |
| 8 | **Autodromo Enzo e Dino Ferrari (Imola)** | Italy | 4.909 km | 19 | Tamburello, Villeneuve, Tosa, Piratella, Acque Minerali | WEC, ELMS, F1 | Planned (OSM spline + DEM) |
| 9 | **Circuit Paul Ricard (Le Castellet)** | France | 5.771 km | 15 | Mistral Straight, Signes, Double Droite du Beausset | GT World Ch., ELMS | Planned (OSM spline + DEM) |
| 10 | **Circuit de Barcelona-Catalunya** | Spain | 4.675 km | 14 | Elf chicane, Repsol, Campsa, New sweeping final corner | GT World Ch., ELMS, F1 | Planned (OSM spline + DEM) |
| 11 | **Brands Hatch (GP & Indy)** | UK | 3.908 km | 9 | Paddock Hill Bend, Druids hairpin, Dingle Dell | GT World Ch., GT4 | Planned (OSM spline + DEM) |
| 12 | **Silverstone Circuit** | UK | 5.891 km | 18 | Copse, Maggotts-Becketts-Chapel, Stowe, Club | Formula 1, WEC, GT3 | Planned (OSM spline + DEM) |
| 13 | **Circuit de Monaco (Monte Carlo)** | Monaco | 3.337 km | 19 | Sainte-Dévote, Casino Square, Hairpin, Rascasse | Formula 1, Carrera Cup | Planned (OSM spline + DEM) |
| 14 | **Suzuka International Racing Course** | Japan | 5.807 km | 18 | Figure-eight overpass, Esses, Degner, 130R | Formula 1, Super GT | Planned (OSM spline + DEM) |
| 15 | **Fuji Speedway** | Japan | 4.563 km | 16 | 1.5 km front straight, 100R, Dunlop Corner, Netro | WEC | Planned (OSM spline + DEM) |
| 16 | **Mount Panorama (Bathurst)** | Australia | 6.213 km | 23 | Mountain Straight, The Cutting, Skyline, The Dipper | Bathurst 12 Hour, Supercars | Planned (OSM spline + DEM) |
| 17 | **Daytona International Speedway Road Course** | USA | 5.729 km | 12 | Tri-oval 31° banking, International Horseshoe, Bus Stop | IMSA (Rolex 24 at Daytona) | Planned (OSM spline + DEM) |
| 18 | **Sebring International Raceway** | USA | 6.019 km | 17 | Sunset Bend, Ullman Straight, bumpy concrete runway | IMSA (12 Hours of Sebring) | Planned (OSM spline + DEM) |
| 19 | **Watkins Glen International** | USA | 5.470 km | 11 | The Esses, Inner Loop Bus Stop, The Carousel, The Boot | IMSA (Six Hours of The Glen) | Planned (OSM spline + DEM) |
| 20 | **WeatherTech Raceway Laguna Seca** | USA | 3.602 km | 11 | Andretti Hairpin, Rahal Straight, The Corkscrew | IMSA | Planned (OSM spline + DEM) |
| 21 | **Road America** | USA | 6.515 km | 14 | Moraine Sweep, Carousel, The Kink, Canada Corner | IMSA | Planned (OSM spline + DEM) |
| 22 | **Michelin Raceway Road Atlanta** | USA | 4.088 km | 12 | Esses, downhill esses, Turn 10 chicane, Turn 12 bridge | IMSA (Petit Le Mans) | Planned (OSM spline + DEM) |
| 23 | **Circuit of the Americas (COTA)** | USA | 5.513 km | 20 | Turn 1 blind uphill apex, Esses, Triple-apex carousel | WEC, F1, IMSA | Planned (OSM spline + DEM) |
| 24 | **Autódromo José Carlos Pace (Interlagos)** | Brazil | 4.309 km | 15 | Senna S, Curva do Sol, Descida do Lago, Junção | WEC, F1 | Planned (OSM spline + DEM) |
| 25 | **Bahrain International Circuit** | Bahrain | 5.412 km | 15 | Turn 1 hairpin, high-speed Esses, Turn 10 downhill | WEC, F1 | Planned (OSM spline + DEM) |
| 26 | **Lusail International Circuit** | Qatar | 5.419 km | 16 | 1.0 km straight, continuous high-speed flowing sweeps | WEC, F1 | Planned (OSM spline + DEM) |
| 27 | **Yas Marina Circuit** | UAE | 5.281 km | 16 | Hotel hairpin, marina sweep, North hairpin | Asian LMS, F1 | Planned (OSM spline + DEM) |

---

## 8. Roman Numeral Architecture: Online Services, Driver Accounts & Cloud Infrastructure

User request:
> "while we are at it why dont we create a phase I, roman numeral, this is a separate development branch not realted to gameplay but for online and features, So I'm thinkgon account making would be nice to play so that we can solve our issue. a database of players would be nice, we can log stats, like km's driven etc, favourite car. but most important is like leaderboard i think to motivate people online to play. so leaderboard/map/category. what else do you think we need for phase I and future development for roman numeral branch?"

### 8.1 Dual-Track Architecture Philosophy
The Full of Water roadmap is bifurcated into two parallel, complementary development tracks:
- **Arabic Numeral Track (Phases 1–7):** Simulation, vehicle homologation, surveyed circuit geometry, physical modeling, sound synthesis, and local/P2P client gameplay.
- **Roman Numeral Track (Phases I–V):** Online platform infrastructure, driver identity, database persistence, global hotlap leaderboards, rating systems, and cloud matchmaking services.

#### 8.1.1 Parallel Development Compatibility
User inquiry: *"are roman numeral branches okay to work in parallel to regular branch?"*

- **Independent Velocity:** Roman Numeral branches are fully compatible with and designed for concurrent development alongside regular Arabic numeral simulation branches.
- **Architectural Isolation:** Roman Numeral online features reside in dedicated cloud, serverless, and authentication boundaries (`api/`, `src/common/auth/`, serverless database migrations). They connect to the host simulation solely via decoupled hooks:
  - Consuming completed lap and sector timestamps from `LapTimer`.
  - Supplying driver session pairing tokens to `HostNetworkBridge`.
  - Fetching top-tier 30 Hz ghost trajectory arrays for `GhostCarManager`.
- **Zero Simulation Contention:** Because Roman Numeral work does not modify Rapier 3D 240 Hz rigid body loops, Three.js rendering pipelines, or Web Audio DSP filters, agents can build Phase I driver accounts, database persistence, and leaderboards without merge conflicts or risk to client simulation stability. Each track maintains its own isolated validation suites (`npm run test:phase5` vs `npm run test:phase-I`).

### 8.2 Phase I: Driver Identity, Cloud Persistence & Global Hotlap Leaderboards (Completed & Validated)

#### 8.2.1 Driver Authentication, Developer Privileges & Session Pairing
- **Driver Tag Length & Developer Authorization:**
  - Standard driver tags require a minimum length of 4 characters (`4–16` alphanumeric characters). Normal users cannot register 2-letter or 3-letter tags.
  - Dedicated Lead Developer Exemption: Driver tag `"le"` (or `"LE"`) and display name `"le"` (or `"Le"`), tied strictly to lead developer email `hzguo117@gmail.com`. Automatically grants `isDeveloper: true`, golden amber avatar/accent `#f59e0b`, auto-verified email status, and prominent `[DEV]` badges rendered across the header passport pill, driver profile modal, and global leaderboards.
  - Developer Short Tag Whitelist Authority: The lead developer (`hzguo117@gmail.com`) can grant access to special 2-letter or 3-letter tags (`grantShortTagAccess(tag, authorizedByEmail)`) for designated VIPs and teammates. Attempting to register an unauthorized short tag fails validation.
- **Aggressive Content Moderation & Banned Words Filter:**
  - Embedded leetspeak-aware moderation engine (`isProfaneOrBanned()`) evaluating both driver tags and display names.
  - Normalizes common leetspeak substitutions (`0->o`, `1/!/|->i`, `3->e`, `4/@->a`, `5/$->s`, `6/9->g`, `7/+->t`, `8->b`, `v->u`) and sanitizes delimiters.
  - Strictly rejects homophobic slurs, racist slurs, hate speech, and explicit profanity.
- **Frictionless Passwordless Email OTP Verification & Optional Passwords:**
  - Password entry is completely optional. Drivers who prefer a passwordless, frictionless flow can leave passwords empty.
  - Passwords are stored only as salted `scrypt` hashes; legacy plaintext values are migrated on load. Email verification uses single-use 6-digit one-time codes with a 10-minute expiry and no universal bypass.
  - Local/dev environments return the OTP for testing. Production requires password authentication until a real email delivery provider is configured.
  - Dual login modes: Drivers can log in with a traditional password OR with a valid email OTP code; requests without either credential are rejected.
- **Stateless Session Signing:**
  - Production deployments must set a long random `SESSION_SECRET`. If omitted, the server generates an ephemeral per-process key so no signing secret is committed to git; sessions then do not survive cold starts.
- **Expanded International Country Roster & "Global Racer" Option:**
  - Expanded country roster with 40+ international flags (Germany, USA, UK, France, Italy, Japan, Netherlands, Australia, Canada, Switzerland, Brazil, etc.).
  - Added dedicated default option `GLOBAL` (`🌐 Global Racer (No Country)`), allowing drivers worldwide to compete under a neutral global banner without picking a national flag. Formatted cleanly as `🌐 GLOBAL` or with respective country flags (e.g. `🇩🇪 DE`, `🇺🇸 US`).
- **Zero-Barrier Guest Mode & Frictionless "Claim License":**
  - Players can drive immediately without an account. A prominent *"Claim Driver License"* modal and banner in the menu allows one-click conversion of guest hotlaps and stats into a permanent account with 100% data preservation.
- **Automated Phone Controller Device Pairing:**
  - Solves the identical URL problem on Vercel without manual PIN codes.
  - Generates 6-digit session pairing tokens matching desktop host and mobile controller via URL parameters (`?pairToken=...&driverTag=...`) and WebSocket handshake.
  - Ephemeral 4-digit PIN fallback remains available for guests and friends.

#### 8.2.2 Player Statistics & Activity Database
- **Schema & Cloud Storage:**
  - Persisted via serverless architecture (`/api/auth/*`, `/api/stats/*`) with Vercel serverless function entry points (`api/[...route].ts`) and local dev middleware:
    - `users`: ID, driver_tag, email, password_hash / passkey credentials, email_verified, is_developer, preferred_units, created_at.
    - `driver_profiles`: Driver tag, display name, avatar color, country/region badge, is_developer, preferred telemetry units (`km/h` vs `mph`).
    - `driver_stats`: Lifetime distance driven ($km$), total completed laps, clean lap ratio ($\%$), favorite vehicle model, favorite livery swatch, total on-track flight time, maximum top speed recorded.
    - `personal_records`: Indexed personal best hotlap time per track, vehicle class, and weather condition.

#### 8.2.3 Global Verified Hotlap Leaderboard (Zero Placeholders, Top 25 & Single PB Policy)
- **Zero Placeholder Data / Clean Slate by Default:**
  - Removed all synthetic benchmark seed drivers (Kévin Estre, Timo Bernhard, Max Verstappen, etc.).
  - If no verified hotlap has been recorded on a circuit layout or class, the leaderboard starts 100% clean and blank, displaying: *"No verified hotlaps recorded yet. Complete a clean lap to claim P1!"*.
- **Top 25 Paging Cap:**
  - Standardized leaderboard queries to return the **Top 25** global records, keeping the display tight, prestigious, and competitive.
- **Strictly One Personal Best Entry Per Driver Account:**
  - Enforces the competitive sim-racing standard (iRacing, ACC, Gran Turismo): each driver account holds strictly **ONE** row on the leaderboard per circuit (their fastest personal best lap).
  - Faster laps update the driver's existing leaderboard rank and WR ghost. Slower laps are recorded in their personal profile history but never duplicate or clutter the public matrix.
  - Prevents alien drivers from monopolizing all 25 leaderboard positions, ensuring the Top 25 represents the **25 fastest distinct drivers in the world**.
- **Standardized Time Trial / Hotlap Atmospheric Conditions:**
  - Time Trial mode enforces fixed benchmark environmental settings: always **Sunny Noon (12:00)** and **Optimal Dry Asphalt** (`weather = 'clear'`).
  - Guarantees 100% aerodynamic, thermal, and tire grip parity across all leaderboard competitors worldwide.
- **Multi-Dimensional Matrix Ranking:**
  - Drivers can filter rankings dynamically in the Showroom and Post-Session screens:
    - **Circuit Layout:** Nürburgring Nordschleife ($20.7\text{ km}$), 24h Gesamtkurs ($24.3\text{ km}$), Grand Prix ($5.1\text{ km}$), High-Speed Proving Ground ($6.0\text{ km}$).
    - **Vehicle Class:** GT3 / GTE, Prototype / Hypercar, Cup / One-Make, Formula.
    - **Track Condition:** Optimal Dry Asphalt vs Damp / Wet Groove.
    - **Input Category:** Mobile Safari Gyro vs Desktop Keyboard vs Hardware Force-Feedback Wheel.
- **Lap Verification & Anti-Cheat Protocol:**
  - Serverless API verification checks before committing a record to the public leaderboard:
    - Sector monotonic validation: Total lap time must equal the exact sum of all sector splits within $\pm 50\text{ ms}$.
    - Clean lap integrity: `isLapValid` must be strictly true (no wall clipping, no short-cuts, no off-track boundary violations).
    - Physical boundary check: Average and top speeds must fall within homologated physical envelope for the selected vehicle.
- **World Record Ghost Retrieval:**
  - The database stores 30 Hz compressed trajectory keyframes for top global records.
  - Any player can download the #1 World Record ghost directly into `GhostCarManager` to race against the golden holographic world record ghost.

#### 8.2.4 Verification & Test Pass Gate
- Validated via `scripts/test-phase-I.ts` (`npm run test:phase-I`) with 100% pass across all 7 test suites:
  1. Permanent driver registration, duplicate tag guard, password auth, guest initialization, and "Claim Driver License" migration.
  2. Automated 6-digit phone pairing with expiration and driver tag binding guards.
  3. Player activity telemetry database updates (km, clean ratio, top speed, flight time, favorite car/livery).
  4. Serverless anti-cheat monotonic sector timing verification, clean lap rule, and homologation boundaries.
  5. Multi-dimensional leaderboard queries (filtered by circuit, class, weather, and input device).
  6. World Record 30 Hz ghost trajectory generation, retrieval, and `GhostCarManager` interpolation.
  7. Standard 4-character minimum tag enforcement, banned words/hate-speech filter rejection, lead developer tag `"le"` (`hzguo117@gmail.com`) with `[DEV]` privileges, developer short-tag grant authority (`grantShortTagAccess`), single-use email OTP generation and passwordless login, rejection of credential-less login and the retired master bypass, salted scrypt password persistence, and 40+ country catalog with `GLOBAL` badge rendering.

### 8.3 Future Roman Numeral Roadmap (Phases II–V)

| Phase | Milestone | Core Capabilities | Status |
| :--- | :--- | :--- | :--- |
| **Phase I** | **Driver Identity & Leaderboards** | Accounts, player stats database ($km$, top speed, favorite car), global hotlap leaderboard by track/category, verified lap validation, and account-based phone pairing. | **Completed & Validated** |
| **Phase II-A** | **Emergency 3-Player WebRTC Sim & Jitter-Free Interpolation** | Serverless WebRTC signaling broker on Vercel (`/api/signal/*`), direct phone-to-desktop WebRTC DataChannel pairing, Hermite cubic spline trajectory interpolation with velocity dead reckoning and 100ms snapshot buffer, and pure invariant Ghost Mode (zero contact desync) across a single selected circuit. | **Completed & Validated** |
| **Phase II-B** | **Cloud-Relayed WebRTC Multiplayer** | Serverless WebRTC signaling broker (PartyKit / Cloudflare Durable Objects) replacing local Node sockets, public paddock lobby browser, and private room sharing. | Planned |
| **Phase III** | **Driver Rating & Safety Rating (Elo / SR)** | Skill-based matchmaking: Driver Rating (DR: Bronze to Alien) and Safety Rating (SR: tracking clean overtakes vs incident points per corner). | Planned |
| **Phase IV** | **Cloud Telemetry & MoTeC-Style Analysis** | Store complete lap telemetry in cloud; in-browser graph overlay comparing speed, throttle, brake, and G-forces against the world record lap trace. | Planned |
| **Phase V** | **Cloud Livery Workshop & Social Showcase** | Design custom liveries using the `StandardWrapMapper` canvas pipeline and publish them to a global public livery gallery with one-click equip and community upvotes. | Planned |

### 8.4 Emergency Phase II-A: 3-Player Serverless WebRTC Multiplayer & Jitter-Free Hermite Trajectory Interpolation

User request & directive:
> "is it ready for multiplayer if i wanted to playe with 2 other friends? so one map, no collisions, and everyone wires up their own controller and there is interpolating math so no one is glitching or stuttering as we see each other?. if not help me create an emergency phase one for it. honestly the recent phase 5 changes work you should be able to push to latest changes"

#### 8.4.1 Architectural Readiness Assessment
While local peer-to-peer multiplayer functions on local networks via the Node development server (`npm run dev`), the public production deployment on Vercel requires four specific implementations before 3 friends can play seamlessly across the internet:
1. **Serverless Signaling on Vercel:** Vercel functions are stateless and do not host persistent WebSockets (`/ws`). Room discovery and WebRTC SDP/ICE candidate exchange require serverless endpoints (`/api/signal/join`, `/api/signal/message`, `/api/signal/poll`).
2. **Direct Phone-to-Desktop WebRTC Pairing:** Each player's mobile phone controller connects directly to their own desktop host via an isolated WebRTC DataChannel using the 6-digit pair token for initial handshake, bypassing the need for a local Node bridge.
3. **Hermite Cubic Spline Interpolation & Velocity Dead Reckoning:** Current peer rendering uses exponential lerping (`alpha = dt * 18.0`). In internet conditions with 40–90ms latency variance, exponential lerping causes micro-stuttering. Remote vehicles require a 100ms snapshot ring buffer and Hermite cubic trajectory evaluation with velocity extrapolation.
4. **Pure Invariant Ghost Mode:** Ensure zero Rapier rigid-body or kinematic collider creation between remote peers (`collisionEnabled = false`), eliminating phantom contact desync, physics impulses, and collision glitches.
5. **Single-Circuit Synchronization:** The lobby host selects one circuit (e.g. Nordschleife, 24h Gesamtkurs, or GP-Strecke). All connected peers synchronize to that track and launch together from the starting grid.

#### 8.4.2 Technical Architecture & Mathematical Specification

##### 1. Serverless WebRTC Signaling Broker (`/api/signal/*`)
- **`POST /api/signal/join`:**
  - Payload: `{ roomCode: string, peerId: string, driverTag: string, isHost: boolean }`
  - Registers the peer in the room session and returns active peers, current circuit selection, and session stage.
- **`POST /api/signal/send`:**
  - Payload: `{ roomCode: string, from: string, to: string, type: 'offer' | 'answer' | 'ice' | 'config' | 'start', payload: any }`
  - Queues an SDP session description or ICE candidate for the target peer in the serverless database.
- **`GET /api/signal/poll?room=4821&peerId=RSR-123`:**
  - Returns pending signaling messages for the calling peer and purges delivered items. Polling operates at 400ms intervals during lobby staging and stops once WebRTC DataChannels open.
- **STUN Infrastructure:** Uses Google's public STUN servers (`stun:stun.l.google.com:19302`) for NAT traversal. Once DataChannels open, telemetry flows directly peer-to-peer over UDP with zero server transit.

##### 2. Direct Phone-to-Desktop WebRTC Pairing (`/controller`)
- The desktop host generates an ephemeral 6-digit pairing token (e.g. `123456`) and displays a QR code (`https://fullofwater-chi.vercel.app/controller?pairToken=123456`).
- Scanning or opening the URL initiates a lightweight WebRTC handshake over `/api/pair/signal`.
- The phone controller opens a direct WebRTC DataChannel to the desktop host. Binary 8-byte input packets (steering, throttle, brake) stream directly from phone to laptop with $< 5\text{ ms}$ latency over local Wi-Fi or cellular-to-home networks.

##### 3. Binary Telemetry Packet Upgrade (56-Byte Frame)
The 44-byte WebRTC peer pose packet is expanded to 56 bytes to carry linear velocity vectors and high-precision timestamps:
```
Offset  Type      Field          Description
0       u32       magic          Magic header: 0x50325032 ('P2P2')
4       f32       pos.x          World X position (meters)
8       f32       pos.y          World Y position (meters)
12      f32       pos.z          World Z position (meters)
16      f32       quat.x         Orientation quaternion X
20      f32       quat.y         Orientation quaternion Y
24      f32       quat.z         Orientation quaternion Z
28      f32       quat.w         Orientation quaternion W
32      f32       vel.x          Linear velocity X (m/s)
36      f32       vel.y          Linear velocity Y (m/s)
40      f32       vel.z          Linear velocity Z (m/s)
44      f32       speedKmh       Speed in km/h
48      f32       steerRad       Steering angle in radians
52      f32       wheelSpinRad   Wheel rotation angle in radians
Total: 56 bytes per packet transmitted at 60 Hz over unordered, un-retransmitted RTCDataChannel.
```

##### 4. Hermite Cubic Spline Trajectory Interpolation & Dead Reckoning
Each remote peer session maintains a 100ms snapshot ring buffer holding the last $N = 10$ timestamped telemetry packets $(t_i, p_i, q_i, v_i)$.

1. **Interpolation Delay:**
   - Visual positions are rendered at target time:
     $$t_{\text{render}} = t_{\text{local}} - \Delta t_{\text{buffer}}$$
     where $\Delta t_{\text{buffer}} = 70\text{ ms}$ (adaptive between 50ms and 90ms based on measured round-trip jitter).
2. **Hermite Spline Evaluation:**
   - Locate the two bounding snapshots $A$ and $B$ such that $t_A \le t_{\text{render}} \le t_B$.
   - Calculate normalized time parameter:
     $$u = \frac{t_{\text{render}} - t_A}{t_B - t_A}, \quad u \in [0, 1]$$
   - Tangent vectors scaled by segment duration $\Delta t = t_B - t_A$:
     $$m_A = v_A \cdot \Delta t, \quad m_B = v_B \cdot \Delta t$$
   - Interpolate 3D position using the cubic Hermite basis functions:
     $$p(u) = (2u^3 - 3u^2 + 1)p_A + (u^3 - 2u^2 + u)m_A + (-2u^3 + 3u^2)p_B + (u^3 - u^2)m_B$$
   - Interpolate orientation via spherical linear interpolation (SLERP):
     $$q(u) = \operatorname{slerp}(q_A, q_B, u)$$
3. **Dead Reckoning Forward Extrapolation (Packet Loss / Jitter Resilience):**
   - If network delay exceeds the buffer window ($t_{\text{render}} > t_{\text{latest}}$), the vehicle position projects forward along the latest known velocity vector with exponential damping:
     $$p(t) = p_{\text{latest}} + v_{\text{latest}} \cdot \Delta t_{\text{late}} \cdot e^{-\lambda \Delta t_{\text{late}}}$$
     where $\lambda = 1.8\text{ s}^{-1}$.
   - Guarantees continuous, stutter-free vehicle motion without sudden snap-backs or teleportation.

##### 5. Pure Invariant Ghost Mode
- Remote peers are instantiated strictly as visual 3D Three.js mesh groups.
- `collisionEnabled` is locked to `false`.
- Zero Rapier 3D rigid bodies or kinematic colliders are created for remote cars.
- Peers drive through each other with zero contact impulses, phantom collisions, or desynchronization.

##### 6. Single-Circuit Synchronization
- The host selects the circuit from the left-docked wizard (e.g. Nordschleife, 24h Gesamtkurs, or GP-Strecke).
- The circuit mode broadcasts to all peers via `/api/signal/send` and the WebRTC DataChannel.
- All 3 players load the identical track partition, centerline spline, and weather profile.
- Standing start sequence (FIA 5-red-light gantry) triggers synchronously for all drivers.

#### 8.4.3 Verification & Test Pass Gate
- Validated via `scripts/test-phase-II-A.ts` (`npm run test:phase-II-A`) with 100% pass across all 6 milestone suites:
  1. **Serverless Signaling on Vercel:** Verified 3-player paddock joining (`POST /api/signal/join`), targeted SDP Offer/Answer exchange (`POST /api/signal/send`), and atomic queue draining on poll (`GET /api/signal/poll`) with zero duplicate delivery.
  2. **Direct Phone-to-Desktop Pairing:** Verified 6-digit session token handshake over `/api/pair/signal/*`, opening direct WebRTC DataChannels for 8-byte input streaming and 6-byte telemetry feedback with sub-5ms latency.
  3. **56-Byte Binary Frame Upgrade:** Verified packet byte size (56 bytes), magic header `0x50325032` ('P2P2'), linear velocity vectors `[vx, vy, vz]` in m/s, and full backwards compatibility with legacy 44-byte frames (`0x50325031`).
  4. **Hermite Cubic Spline Trajectory Interpolator & Velocity Dead Reckoning:** Verified $C^1$ continuous position and orientation evaluation under normal 60 Hz streaming ($\Delta t_{\text{buffer}} = 70\text{ ms}$) and forward dead reckoning projection with exponential damping ($\lambda = 1.8\text{ s}^{-1}$) under simulated packet stalls.
  5. **Pure Invariant Ghost Mode:** Verified default `collisionEnabled = false`, zero Rapier rigid bodies or kinematic colliders in physics simulation, and zero contact desync or physics impulses.
  6. **Circuit Synchronization & FIA 5-Light Start:** Verified 2x2 staggered 3-player starting grid placement and synchronous FIA 5-red-light sequence with launch clamp and simultaneous lights-out release.

---

### 8.5 Phase I-C: Community, Customization & Economy (Local-Only Future Development)

User request & directive:
> "i propose just giving me an admin dashboard as well where I can oversee everything liek times, i can delete illegal times etc. add a chat feature as well into the game. also account customization with icons etc and also badges for annual memberships etc like clash royal badges that they can equip to their accounts. so its like an account banner with backgrounds icons, badges etc. we can have a shop system setup as well wheer we can have some sort of currency either by driving or money. (not to be pushed) this is for future dev. just build this out for now for me to test but dont push."

- **Admin Dashboard:** Developer-session-only overview of drivers, verified times, chat, economy, memberships, and audit history; illegal times can be deleted with a required reason, rank recalculation, ghost invalidation, and a persisted audit record.
- **In-Game Chat:** Persistent global and room-scoped chat with timestamps, identity decoration, polling, rate limits, moderation, empty/error states, and safe escaped rendering.
- **Account Banner:** Equipable banner background, icon, and up to three badges; the same identity presentation appears in the profile, main-menu header, leaderboard, customization preview, and chat contexts.
- **Annual Membership & Badges:** Time-limited annual membership grants a year-specific badge while active; achievement badges unlock from real driving milestones.
- **Shop & Dual Currency:** Credits are earned by distance, clean laps, personal bests, and world records; premium tokens can be acquired through an explicitly test-only checkout stub. No real payment is processed.
- **Shop Standby Recovery:** Social modal roots honor their own `hidden` attribute, closing removes them from view and focus, and reopening the shop hydrates the wallet/catalog from the latest authenticated social state before refreshing.
- **Phase I-C Hardening:** Room history requires an explicit room code, cookie-authenticated laps receive PB/WR credits, telemetry credit minting is capped at 5 km per request while stats retain full distance, WR ghost deletion stays within the deleted entry's class/weather, membership badges use the membership start year, and chat mutes expose an expiry that automatically restores the composer.
- **Deployment Secret:** Vercel must define a long random `SESSION_SECRET`; the local workspace currently has no Vercel CLI, project link, or Vercel environment token, so the hosted value must be configured in the Vercel dashboard before the next deployment.
- **Release Constraint:** This entire feature set is **local-only future development**. Do not commit, push, tag, release, or deploy it without new explicit authorization. Admin credentials and secrets remain out of git.

### 8.6 Phase I-D: Content-Ready Racing Frontend & Session-Only Chat (Local-Only UX Overhaul)

User direction:
*"i meant for chat inside a session only. I'd like to get rid of the car in loading screen and get a more generalized loading screen. lets try to make the ui/ux like a real racing game like asseto corsa competizione and add support for more tracks in the future and cars in our ui and options design etc. sliders or carousels would be nice lets say for track selection etc with nice banners, etc. think f1 game style because I'm planning to really add more tracks and content soon"*

- **Session-Only Chat:** Chat belongs to an active multiplayer paddock/session. Global chat is removed from the user-facing flow; room chat remains available only when a valid session room exists.
- **Generalized Loading Screen:** Replace the car-centric loading visual with a premium, content-neutral racing loading experience that communicates loading stages without implying a single car or track.
- **ACC/F1-Style Frontend:** Use a serious motorsport visual language with strong typography, cinematic banners, compact metadata, clear hierarchy, and controller-friendly selection controls.
- **Scalable Content Selection:** Track and car choices should be driven by extensible content metadata rather than one-off layout assumptions, with carousel/slider browsing and room for future banners, previews, classes, and availability tags.
- **Future Content Readiness:** Adding a track or car should primarily require registering content metadata and assets, not rebuilding the menu layout.
- **Implemented UX:** Added a shared track/car content registry, cinematic circuit hero carousel with map/banner artwork and thumbnail rail, car catalog carousel with runtime-ready/in-development states, keyboard/swipe navigation, and responsive header wrapping.
- **Implemented Chat Gate:** Removed global chat from landing/profile/singleplayer surfaces; chat opens only while `WebRTCMultiplayerLobby.isConnectedToRoom()` is true and closes immediately when the room detaches.
- **Release Constraint:** This UX overhaul remains **local-only** until the user explicitly authorizes a commit, push, release, tag, or deployment.

---

## 9. Idea Parking Lot

Agent suggestions. **None of these are accepted yet.** Move an item into the main sections above once decided, or delete it.

| # | Idea | Why |
|---|------|-----|
| P3 | **Haptic sector delta:** double pulse if up, single long if down | Needs native wrapper for haptics. |
| P4 | **"Light steering" haptic** when front tires lose grip | Needs native wrapper for haptics. |
| P5 | **Audio as the main slip cue:** tire scrub, engine load, wind, surface noise | Essential audio cues for cockpit driving. |
| P6 | **Steering calibration screen:** hold at center, tap to zero, pick a steering range | Everyone holds a phone slightly differently. |
| P7 | **Auto-pause** when controller disconnects, locks, or is laid flat | Prevents crashing if phone is dropped. |
| P10 | **Telemetry recorder** (CSV/JSON of speed, slip, suspension, inputs) | Debugging vehicle physics and driver analysis. |
| P11 | **Keyboard fallback** (WASD / Arrows) on Mac | Allows immediate testing without picking up the phone. |
| P13 | **Second device as a spectator dash** (live map, delta, telemetry) | Multi-device companion experience. |
| P16 | **Mini steering wheel graphic in center of controller screen** | Visual indicator of current wheel angle on the phone. |
| P17 | **Manual DRS and Hybrid ERS/Push-to-Pass Boost** | Triggerable via controller buttons and bounded by track marker zones like real racecars. |
| P18 | **High-polygon animated driver arms with racing gloves** | Ultra-detailed 3D driver arms with Alpinestars/Sparco competition gloves wrapped around the steering wheel, animated with inverse kinematics or skeletal skinning matching wheel rotation (deferred per user request). |
| P19 | **Client-Sided Multi-Tenant Controller Pairing on Vercel** | Ephemeral 4-digit PIN / query parameter (`?session=XXXX`) encoded in the host QR code paired via direct WebRTC DataChannels, allowing unlimited simultaneous players on Vercel without session collisions or backend logins. |
| P20 | **Phase 7 Full Championship Series & Vehicle Acquisition Matrix** | Proposed expansion package: 5 motorsport championships (Endurance WEC/IMSA, GT3 Sprint World Challenge, Porsche Carrera Cup, Grand Prix F1, GT4 Clubsport Trophy), 13 homologated vehicles across 5 classes, and 11 surveyed international circuits. Candidate roster pending user confirmation. |
| P21 | **Native Application Suite (iOS CoreHaptics Companion — Desktop Host Superseded)** | Formerly proposed macOS Metal 3 host + iOS app. Desktop host superseded by cross-platform macOS + Windows requirement (`P22`); native Swift iOS phone-controller app (200 Hz `CoreMotion` gyro, `CoreHaptics` Taptic Engine feedback for ABS/kerbs, zero-config Bonjour/UDP pairing) retained as an optional companion input client. |
| P22 | **Cross-Platform Desktop Engine Selection (Godot 4.4+ + C++/Rust 400 Hz Core vs. UE5 + C++ Core vs. Rust wgpu)** | Candidate stack for macOS + Windows native app pending user choice. Godot 4.4+ + custom C++/Rust 400 Hz GDExtension fits current 24 GB free SSD space and automates Windows/Mac CI builds; UE5 delivers turnkey Lumen/Nanite photorealism if 100+ GB external SSD and Windows packaging host are used. |
| P23 | **GitHub-Backed Cross-Device Agent Checkout / Handoff System (`.agent/HANDOFF.md`)** | Lets the user switch cleanly between the macOS M4 Pro and Windows laptop despite non-syncing local chats by checking in and checking out structured session state, active git branch, host toolchains, and next tasks through GitHub. Pending user approval to scaffold. |
| P24 | **Leaderboard WR Ghost Racing** | Launching a session against any leaderboard entry's recorded WR ghost directly from the hotlap table (tabled for later per user request). |
| P25 | **FEA Tyre Sidewall Flex & Multi-Layer Cavity Thermodynamics** | Deferred overkill simulation detail: finite-element sidewall carcass deflection + separate tread/carcass/inner-air thermal layers and flat-spotting (current 3-parameter hot-PSI + carcass temp + Pacejka model covers baseline tuning first). |
| P26 | **Per-Car Homologation Damper Dyno Curves** | Deferred realism pass item: measuring exact manufacturer damper dyno force-velocity tables per chassis (current smart-floored 4-way slow/fast bump & rebound curves establish the system architecture first). |
| P27 | **First AI race milestone (agent suggestion, not accepted)** | Benchmark a solo lap, then race three GT3 opponents over five laps at the Red Bull Ring. Check braking, side-by-side space, overtaking, tyre wear, finishing order and frame pacing before scaling up to a championship. |

---

## 10. Decision Log

Answers to project design questions.

| Date | Q | Decision |
|------|---|----------|
| 2026-12-30 | Nürburgring race selection | Use event and class references specific to each layout. Keep WEC and IMSA presets out of the three Nürburgring menus. |
| 2026-12-30 | Spa Ultra | Prioritize the environment, lighting and buildings with a full-grid target above 60 FPS. Preserve the HD player car. |
| 2026-12-30 | Graphics and full grids | Start with Spa. Keep HD player cars, reduce distant geometry and measure full-grid performance with the mirror active. |
| 2026-12-30 | Race rules | Let drivers toggle damage and penalties separately before a race. |
| 2026-12-29 | Race control and damage | Develop both together for AI and multiplayer, using Spa as the reference and preserving performance. |
| 2026-12-29 | Spa qualifying | Use a ten-minute session, allow flying laps to finish and keep immediate simulated seeding. Show class wins first. |
| 2026-12-28 | Missing car recordings | Use a similar car in class and adjust pitch when dedicated samples are unavailable. |
| 2026-12-28 | Porsche gearbox sound | Keep the logarithmic whine from the approved 911 GT3 R driving preview. |
| 2026-12-27 | Pit reference and contact | Develop strategic stops for both player and AI at Spa. Make car contact reciprocal in solo and multiplayer. |
| 2026-12-27 | Race duration and models | Default to lap races. Allow better lower-poly replacements for existing models. |
| 2026-12-27 | Grid and team design | Prioritise driver skill within a class, realistic qualifying spread, rating-aware endurance teams and pace changes after handovers. |
| 2026-12-27 | AI reference circuit | Use Spa for AI development and future pit-lane testing. |
| 2026-12-26 | Alpine A526 Dedicated GLB & Livery | Replaced RB22 borrowing on `alpine_a526_2026` with dedicated CC-BY 4.0 Alpine A525 GLB (`5.53 MB`, `193` meshes, `73` PBR images, facing `+Z`, stray pit-crew dummies filtered in `scripts/car-pipeline/process_hypercar_glb.py`). Added `'alpine'` decal pattern in `src/host/render/livery-system.ts` (`#005ba9` Alpine Blue, BWT pink slash, Tricolore pinstripe), enabled `preserveOriginalTextures: true` / `paintFinish: 'satin'` on `alpine_a526_bwt`, and applied `'alpine'` to `alpine_a424_tricolore_36`. |
| 2026-12-26 | Unified Nürburgring Complex (Phases 3–5) | Completed full Phase 3–5 architecture, barriers, and forest across `gp_strecke`, `nordschleife`, and `24h`: real Overpass Eifel forest polygons (`99` polygons, `57.0 KB`, `hasRealForestMap: true`) with 3-species Norway Spruce/Scots Pine/European Beech + undergrowth & full pit/branch/building/grandstand exclusions; `189–197` real OSM paddock/village buildings (plus bypassed T13 pit building on `24h`) strictly clear of all 3 centerlines & pit aprons; bespoke hilltop `nurburg_castle` (`-731.2, 2405.5`) and `nurburgring_tuv_tower` (`-1086.0, 3096.0`) landmarks with deep plinth skirts; clean architectural overhead bridges (`label: ""`); start gantry; digital FIA marshal light panels (`13` / `36` / `45`); matte `1–20` km marker boards; and live-runtime per-layout Eifel terrain syncing in `src/host/main.ts` welding terrain beneath all `inactiveBranches`. |
| 2026-12-26 | Unified Nürburgring Complex (Phases 1 & 2) | Rebuilt `gp_strecke` (`5.10 km`), `nordschleife` (`20.70 km`), and `24h` (`25.25 km`) on 70 official 1 m bare-earth LVermGeo RLP DGM1 LiDAR tiles (`EPSG:25832`), a shared 25 m bare-earth Eifel DEM (`tracks/nordschleife/dem.json`, `0` missing), and 20 cm DOP20 orthophoto overlays (`scripts/compare-nurburgring-satellite.py`). Spliced `osm_24h.json` seamlessly across `Variante 24h-Rennen` (`31010602`), `Anbindung zur Nordschleife` (`26543901`), and `Anbindung zum GP-Kurs` (`27852583`). Added `inactiveBranches` + `blockoffBarriers` rendering/colliders in `src/host/render/trackside-assets.ts` so inactive layouts remain visible and physically blocked off. Verified both GP and T13 pit lanes on driver-right (`side: 'right'`), unforgiving narrow widths (`8.4–11.5 m`) and tight Armco setbacks, `nordschleife_high_step` / `brick_drain` kerbs, and signed inward banking (`-33.0°` Karussell, `-22.0°` Mini-Karussell). |
| 2026-12-26 | 33-Car Steering Wheel Stripping & 1:1 Scaling | Added `--extract-steering-box` in `scripts/car-pipeline/process_hypercar_glb.py` and extracted merged static steering wheels from `oreca_07_gibson` (preserving `Digital_Dash`), `audi_r8_lms_gt3_evo2`, `lamborghini_sc63`, `toyota_gr_supra_gt4_evo`, and `porsche_718_cayman_gt4_rs`. Added unnamed-wheel fallback detection (covering `alpine_a424`), spatial companion-mesh sweeping (stripping stray wheel-mounted LEDs/buttons/decals across all 31/31 static-wheel cars with 0 strays left), and exact 1:1 live steering wheel placement & scaling in `src/host/render/car-mesh.ts`. Tightened `LmdhEnduranceSteeringWheel` proportions (`0.318 m -> ~0.278 m`), tagged `rotatingMesh.userData.isSteeringWheelFace` across all 3 wheel classes, and calibrated 9 misaligned `cockpitEyeOffset` values in `src/common/vehicle-registry.ts` (including fixing RHD `toyota_gr_supra_gt4_evo`). |
| 2026-12-26 | Cockpits, Wheels, Mirrors, Cameras, Lights & Multi-Team Liveries | Unblocked GT/Hypercar windshields (`banner|sticker|sunstrip|visor|tint|int_net` hidden in cockpit + 5-ray forward-sightline safety net), cut out static GLB steering wheels/LCDs whenever the live wheel is active, and built sculpted carbon F1 (`FormulaOneSteeringWheel`) and Cosworth/Bosch LMDh (`LmdhEnduranceSteeringWheel`) wheels plus brand-clean GT3/GT4 crests. Straightened baked-camber/toe F1/GT wheels via PCA axle alignment in both `process_hypercar_glb.py` (30/30 GLBs reprocessed at 2048px color / 1024px utility + 16× anisotropy) and runtime `CarMeshRig.straightenSpinWheelAxle()`. Widened cockpit FOV to `84°–86°`, added F1 `HALO` cam (`COCKPIT -> HALO -> T-CAM -> CHASE`) and GLB-height-calibrated `ROOF`/`T-CAM` anchors, bound live 512×256 4× MSAA optically mirrored rear-view screens across native interior mirrors (with a Bosch digital fallback bar), added bespoke Hypercar/F1 LED headlight/taillight/wing-bar signatures (`VehicleLightSignatureRig`), fixed `toyota_gr010` dark AO paint, added real `gloss`/`satin`/`matte`/`metallic` PBR finishes, and added authentic multi-team WEC/IMSA/SRO GTWC liveries per chassis with car number (`#`) as the only editable field. |
| 2026-12-26 | Real 3D Interiors, Wheel Fix, Physics Feel & Factory-Only Liveries | Replaced the clip-plane hood/rollcage cockpit with true enclosed 3D GLB interiors (`Chassis_Body` intact, cabin glass/occlusion/helmet/static wheel hidden in `CAM: COCKPIT` and restored outside, calibrated per-car `cockpitEyeOffset`, `near = 0.04`, subtle cabin fill light, fake dash/pillar/halo shells stripped). Fixed all wheels & calipers (`0 / 32` GLB audit issues) by discovering actual axle Zs before splitting multi-corner meshes, routing calipers to `Wheel_Node_*`, centering hub X across full wheel assemblies, removing obsolete `isShared992` Showroom offsets, and removing the opaque black ring fill in `tyre-visuals.ts`. Lowered `angularDamping` (`2.0 -> 0.85`), tuned dampers (`0.78 / 0.95`), added subtle asphalt grain (`0.0016 m`), and added damped biodynamic cockpit head dynamics. Removed all fictional/random recolors across RB22 and all other cars so every car displays only authentic factory liveries (swatch dots hidden when `<= 1` livery). |
| 2026-12-26 | 33-Car Roster, Cockpits, Spatial Audio, Track Gating & Showroom UI | Completed all 6 overhaul phases: removed `formula_apex_2026`, replaced street 911 GT3 RS with 2024 Porsche 992 GT3 R, imported 13 GT3/GT4/LMP2/LMP3 + 10 2026 F1 entries (Alpine A526 uses RB22 wrap), fixed wheel fitment & Spa Bus Stop curved trimesh sausage kerbs, gated Monaco/Suzuka/Daytona RC/Yas Marina/Barcelona as `under-development` (21 circuits raceable), built bespoke brand-accented 1st-person cockpits with dynamic front-axle-derived clipping plane & Seat/FOV `Shift+Arrows` persistence, tuned all 9 Hypercars to `321–330 km/h` parity with no BoP selector, generated 10 onboard WAV sample packs with Web Audio HRTF 3D spatial audio & Doppler + `KeyN` headlight flash, and redesigned the Showroom UI into a collapsible Garage drawer + bottom active-car strip. |
| 2026-12-26 | Custom Colouring | Removed Custom Color Wheel Studio across all cars; keep only real/factory preset liveries. |
| 2026-12-26 | Hypercar Models | Imported all 9 CC-BY Sketchfab Hypercars (Draco GLBs, 1:1 scale, zero-eccentricity wheel centering, factory textures/PBR bakes) via `SKETCHFAB_TOKEN` in gitignored `.env.local`. |
| 2026-11-06 | Scope | Personal project for now, maybe play with friends. Trademarks addressed only if released. |
| 2026-11-06 | Experience | TypeScript, Three.js, SolidWorks 3D CAD. Focus on driving feel and cockpit view. |
| 2026-11-06 | Hardware | Host is Mac with Apple M4 Pro chip. Displays: 4K 60 Hz and MacBook 120 Hz ProMotion. Target phone: iPhone. |
| 2026-11-06 | Controls | Default simple on/off gas and brake (driftmas.io / Monoposto style). Physics assists make it intuitive. |
| 2026-11-06 | Gearbox | Automatic transmission for now. Manual shifting later. |
| 2026-11-06 | Steering | In-plane gravity vector tilt (no Euler angle flip near vertical). Full lock at ~45°–55° rotation. |
| 2026-11-06 | Assists | On by default (TC, ABS, stability, speed-sensitive steering). |
| 2026-11-06 | Camera | Driver-side cockpit camera primary. Other cameras via toggle. |
| 2026-11-06 | HUD | Main monitor displays HUD (speed, gear, lap time, radar overlay). |
| 2026-11-06 | Car | Porsche 911 RSR-19 (992 generation). |
| 2026-11-06 | Pit Lane | Driving into pit box switches laptop screen to options page (mouse-driven). Deferred to Phase 3. |
| 2026-11-06 | Consumables | Infinite tyre life and fuel for Phase 1 & 2. Wear systems added in Phase 3. |
| 2026-11-06 | Timing | Phase 1: Skidpad metrics. Phase 2: Total lap time. Phase 3: 9 sectors breakdown. |
| 2026-11-06 | Phase Plan | Phase 1: Flat skidpad MVP proving controls & physics. Phase 2: Dedicated Nordschleife. Phase 3: Advanced systems. |
| 2026-12-24 | Multiplayer & Leaderboards | Key personal best entries by `(driverTag, circuitId, vehicleClass)`, derive deterministic cross-lambda HMAC session secret when `SESSION_SECRET` is unset, support optional Upstash/KV REST permanent storage alongside 2-pass optimistic Runtime Cache merging, route peer control over open DataChannels first to cut Runtime Cache writes, and auto-unlock empty abandoned signaling rooms while preserving host `roomConfig` on rejoin. |
| 2026-12-25 | Roadmap Order & Next Priorities | Upgrade 1–2 circuits at a time alongside new vehicles: (1) Unfreeze and finish Monza & Red Bull Ring Phases 4–5 (complete); (2) Add Porsche 963 LMDh (Hypercar) with Porsche Penske Motorsport livery (complete); (3) Overhaul cockpit/onboard audio; (4) Build tyre-aware, reactive AI racing system; (5) Complete Series & Career Mode (Phase 7.3). |
| 2026-12-26 | Porsche 963 LMDh Hypercar Spec | Promoted `porsche_963_lmdh` to `'available'` with sculpted 1:1 GLB (`5.106 x 2.027 x 1.060 m`, circular wheel-arch cutouts, swan-neck wing, 4-point matrix headlights, full-width rear LED lightbar + 4 Hz rain/harvest beacon), 4.6L twin-turbo V8 + spec Bosch 50 kW MGU-K hybrid (`680 PS`, `1030 kg`, `332.3 km/h` top speed), 8 liveries led by Porsche Penske Motorsport `#6`/`#5`/`#7` + `PENSKE` Color Wheel Studio pattern, Michelin Pilot Sport tyre viewmodels, closed LMP cockpit with butterfly steering wheel & live LCD, and WEC/IMSA BoP overlays. |
| 2026-12-26 | Real Liveries Only & Batch Hypercar Import | Removed the Custom Color Wheel Studio from the garage UI across all cars to stick strictly to real/factory liveries, generalized original-texture preservation (`vehiclePreservesOriginalTextures()`), routed Hypercar/GTP/LMDh/prototype cockpits to `P963Cockpit`, and added a batch Sketchfab import + Draco pipeline (`scripts/car-pipeline/import-hypercars.ts`, `scripts/car-pipeline/process_hypercar_glb.py`) covering all 9 CC-BY Hypercars. |
| 2026-11-06 | Track Model & 24h Layout | Adopt open-source 3D map models (GLTF/GLB) rather than procedural extrusion; support full Nürburgring 24h layout (Nordschleife + GP-Strecke) with interactive track menu; add live circuit minimap HUD. |
| 2026-11-06 | Authentic Surveyed Circuit Ingestion | Replaced synthetic 29-waypoint balloon with authentic OpenStreetMap surveyed raceway nodes and SRTM DEM elevations: 4,142 points (20.71 km Nordschleife), 4,853 points (24.26 km 24h Gesamtkurs), and 719 points (3.60 km GP-Strecke), with 45 authentic named segments, 33° Karussell banking, and live canonical minimap radar orientation. |
| 2026-11-06 | Banked Curves & Horizon Alignment | Cockpit camera locked to car roof normal so dashboard and steering wheel stay strictly horizontal on monitor (no head tilt). Counter-steer assist suppressed when driver actively steers so it never fights cornering. |
| 2026-11-06 | Track Bumps & Suspension Dynamics | Replaced raw DEM stair-step heights with Gaussian-smoothed elevation curves (sigma=20, zero jerks > 0.03m). Added digressive suspension damping with high-speed blow-off and 0.095m travel to eliminate violent pogo bouncing. |
| 2026-11-06 | High-Speed Bumpiness & Vibration Resolution | Removed artificial 200+ km/h random camera jitter. Added driver neck shock absorption damping. Added pneumatic contact patch compliance filter to raycast suspension, and elevated chassis collider (+0.15m bottom) so chassis never clips asphalt under 1,000 kg aero downforce. Track smoothed with sigma=25 (max d2y < 0.009m). |
| 2026-11-06 | Authentic Start/Finish Line per Circuit Format | Nordschleife start/finish rotated to T13 (facing Hatzenbach, ending from Hohenrain). 24h Gesamtkurs rotated to GP Start-Ziel straight facing Turn 1 (racing GP loop first, then Nordschleife, then GP finish line). GP-Strecke aligned to GP straight facing Turn 1. Proving Ground starts at Runway Z=0. Added 3m high-visibility painted white finish stripe and enabled lap timer/streamer across all formats. |
| 2026-11-06 | Critical Suspension Damping & Zero-Lag Cockpit | Cockpit camera position rigidly locked to driver eye in car space (zero world-space lag or pulling back at speed). Suspension upgraded to critical/overdamped damping (14,000–18,000 Ns/m) and angular damping 2.0 to eliminate all pogo bouncing. Flattened standard corners (bankingRad=0) to eliminate cross-camber waviness and roll wobble when turning. Enhanced track elevation smoothing to sigma=60 (Döttinger Höhe long straight d2y < 0.002m, max drop 268.5m). |
| 2026-11-09 | Camera Shake, Barriers, Track Dips, Trees, & Noclip Eradication | User directives: *"there is still camera shake and you never got rid of the barriers, the terrain is bad, there are still some dips /terrain changes unaccounted for in the track, trees, etc on track. my car can noclip into the terrain on hard crashes still"*. Resolved: 1) Cockpit camera rigidly locked to chassis driver eye position with zero lerp lag, completely eliminating screen shake; 2) Removed tire barriers and catch fences, retained clean 3-tier Armco guardrail, suppressed guardrails on GP stadium gravel runoffs and pit straight; 3) Smoothed 24h Ford-Kurve corner cut dip with Cubic Hermite Spline (1.15% max grade change, zero dips); 4) Enforced 55m clearance in terrain.ts across all 3 tracks and widened tree setback in forest-foliage.ts (0 trees on track); 5) Added full lower chassis cuboid collider in RaycastVehicle, 4.0m barrier collision walls with underground skirts, and instant anti-noclip terrain breach recovery in main.ts. |
| 2026-11-06 | Filled Eifel Mountain Terrain & Grounded Embankments | Ingested 8.0 km x 6.6 km SRTM DEM elevation data into rolling 3D mountain landscape mesh (EifelTerrain, 24,442 triangles) with altitude/gradient vertex shading. Sculpted DEM within 45m corridor along all 9,714 circuit centerline points to prevent road clipping. Extended visual track cross-section 35 meters outward beyond Armco barriers with green Eifel turf geometry so the track ribbon rests naturally on the landscape with zero floating appearance. |
| 2026-11-06 | Authentic Porsche 911 3D Model & Dynamic Wheel Rig | Ingested Karol Miklas Porsche 911 (992 generation) 3D model (Draco GLB, 3.5 MB) into `CarMeshRig`, scaling to 1:1 wheelbase (2.51m) and width (1.98m). Separated 4 animated wheels with fixed brake calipers and rolling rims/discs/tires. Mounted RSR carbon swan-neck wing and tuned PBR materials with 7-color paint switcher (`[P]` key / HUD button). |
| 2026-11-06 | Trackside Visual Overhaul & Zero-Noclip Terrain Sculpting | Clamped DEM terrain within 65m corridor across all 9,714 circuit nodes to <= Y_track - 4.0m (0 of 9,714 points clipping; max terrain relative to road = -3.99m), completely eliminating noclipping. Upgraded track mesh to 30-node cross section with 1.25m sub-sampling: razor-sharp 20cm continuous brilliant white boundary lines, 20cm centerline white dashes (5m dash / 5m gap), dark textured asphalt with rubbered grooves, alternating 2.0m FIA red/white kerbs on all corner complexes, non-blurry multi-tone grass verges and outward-sloping mountain forest embankments down to -35m. Added 16x anisotropic procedural aggregate detail texture via pure DataTexture. |
| 2026-11-06 | Porsche 911 GT3 RS Weissach Racing Model & Standardized Livery Pipeline | Replaced civilian Carrera 4S with authentic Porsche 911 GT3 RS (992 generation) featuring full Weissach package and factory DRS swan-neck rear wing mounted solidly to engine deck with zero gap. Built universal `VehicleModelAdapter` automatically stripping all civilian street license plates across imported models. Implemented dynamic $1024 \times 1024$ PBR canvas `LiveryGenerator` with 7 preset competition liveries (Manthey Grello #911, Martini #77, Rothmans #1, Pink Pig #92, Gulf #20, Weissach #93, Stealth #00) cycling via `[P]` key / HUD button. |
| 2026-11-07 | Version Control & GitHub Sync | Automatic commit and push of all codebase, assets, and documentation to public GitHub repository (`dual-screen-web-racer`) once after every phase completion. |
| 2026-11-07 | Release Authorization & Phase Cap | No releases unless explicitly allowed by the user. Repository status is strictly capped up to Phase 2 right now; no git tags, GitHub releases, or production deployments without prior user approval. |
| 2026-11-06 | The Green Hell: Foliage, Graffiti, Patches, Armco, Gravel Traps & 306.8m Elevation Drop | Removed all dashed centerline road marks across circuit; added multi-colored fan graffiti and weathered concrete patches. Added authentic 3-tier galvanized Armco steel crash barriers and coarse gravel decelerator traps at surveyed real-world zones (Aremberg, Adenauer Forst, Wehrseifen, Ex-Mühle, Brünnchen, Hohenrain). Added dense 3D evergreen spruce/pine forest (400–600 trees/chunk via `InstancedMesh`). Calibrated official 306.8m vertical elevation drop (Breidscheid 320.0m to Hohe Acht 626.8m, 11.7% Fuchsröhre plunge) and eliminated corner-cutting smoothing so surveyed apexes (Wehrseifen 15.8m radius, Karussell 25.5m radius) retain razor-sharp curvature. |
| 2026-11-06 | Porsche 911 RSR-19 GTE Specs & Database Homologation | Vehicle specification display and blueprint updated to authentic Porsche 911 RSR-19 (GTE) homologation specs: 515 HP, 4.2L NA mid-engine boxer, 9,000 max RPM, 3.1s 0–100 km/h, 318 km/h top speed, and active GTE swan-neck wing downforce. |
| 2026-11-06 | Concentric Wheel Hub Mounting & Stance Realism | Extracted surveyed glTF wheel hub centers (FL/RL: X = -0.7701m, FR/RR: X = +0.7701m; Y = 0.5190m; Z_front = +1.1688m, Z_rear = -1.2867m). Wheels sit flush inside arches with zero offset or monster-truck lift, resting squarely on the showroom turntable (Y = 0.185m) and track tarmac. |
| 2026-11-06 | Standardized Flat Wrap UV Pipeline (`StandardWrapMapper`) | Built analytical 1:1 UV unwrapping pipeline across all exterior bodywork meshes (`Chassis_Paint`, `Door_Paint_L`, `Door_Paint_R`, `Hood_Paint`, aero parts) with dedicated profile zones (Left, Right, Top/Plan, Front Bumper). Right side Z is inverted so text reads left-to-right on both flanks without horizontal mirroring or distortion. Allows any flat wrap image to wrap 1:1 smoothly around the vehicle. |
| 2026-11-06 | AO Racing 'Rexy' Livery & Dynamic Car Number Selection | Synthesized 2048x2048 Rexy dinosaur livery (emerald green, predatory jaws with sharp teeth, pink tongue, amber eyes, scales). Added interactive car number input (#0–#999) and quick pills (#77, #911, #80, #92, #1, #20, #93, #00) redrawing roundels on doors and hood in real time in Showroom and Race Session. |
| 2026-11-06 | FIA 5.148 km Grand Prix Circuit Geometry | Replaced 3.595 km sprint cut with authentic 5,105.0m (5.148 km) Grand Prix circuit extracted from 20 continuous OSM ways with 0.0m seam error: Mercedes-Arena, Ford-Kurve, Dunlop-Kehre hairpin (lowest point 574.6m), Schumacher-S, ITT-Bogen, and NGK-Schikane. |
| 2026-11-06 | Zero-Noclip Stadium DEM Terrain | Sculpted DEM terrain across the GP stadium bowl to >= 4.5m below road surface, guaranteeing 0 clipping violations / noclipping across all 1,021 track nodes. |
| 2026-11-06 | 3D Grandstands & Stadium Architecture (`StadiumAssets`) | Replaced dense pine forest in the stadium bowl with Start/Finish Haupttribüne, 2-story concrete Pit Building with VIP lounges, overhead Start/Finish Timing Gantry with 5 green start lights, Mercedes-Arena grandstand, and Dunlop-Kehre bleachers. |
| 2026-11-06 | In-Cockpit Micro Radar & Proximity Spotter (`MicroRadarDisplay`) | Mounted high-resolution 4:3 LCD monitor directly below rearview mirror screen. Features locked heading-up orientation, 2-corner zoomed lookahead ribbon, vector Porsche 911 RSR silhouette, and dynamic flashing yellow/amber hazard arcs at contact perimeter with spotter alert banners. |
| 2026-11-06 | Dynamic FIA Race Flags & F1 Broadcast Minimap Radar (`CompetitionField`) | Added 6 authentic endurance competitor entries (#911, #1, #92, #20, #93, #00) rendered as tiny moving dots on full circuit radar; dynamic FIA flag state machine (Green, Sector Yellows, Full Yellow / VSC, Red) with live warning banners and blinking sector outlines. |
| 2026-11-06 | Official Porsche 911 RSR Steering Wheel & 1:1 LCD Telemetry Replica | Replicated official GRID Engineering / Sim-Lab Porsche 911 RSR steering wheel (285mm diameter): contoured carbon fiber faceplate, ergonomic side grips, 15 curved shift LEDs, laser-etched PORSCHE wordmark, anodized TCI (red) and TCO (purple) thumb encoders, 10 motorsport pushbuttons, 4 lower rotary switches (`TC/CON`, `TC/R`, `MAP`, `WIPER`), golden Porsche crest, and 1:1 color telemetry screen layout ($1024 \times 600$ canvas). Road car steering wheel meshes sanitized out from 3D models. Unused telemetry zones reserved with clean dark placeholder boxes for future expansion. |
| 2026-11-06 | GPS North-Locked HUD Minimap Mode | Permanent locked heading-up / North-locked vehicle icon ($\uparrow$ along $-Y$) on the $240 \times 150$ HUD canvas. Rotating circuit ribbon, dynamic FIA flag states, competitor dots, and landmark beacons projected via quaternion forward and right vectors; 100m/250m/400m tactical range rings; motorsport compass rose showing true geographic North; toggleable between GPS mode and static circuit overview via `[N]` key or click. |
| 2026-11-06 | Long-Term Trackside Architecture & 1:1 Physics Parity | Ground-truth collision surface parity with SUB_STEPS=6 (0.000mm sagitta error, zero dipping/levitating); white line hitbox eradication; elevated chassis collider (+0.27m); 2D TrackSpatialGrid anti-encroachment engine guaranteeing >= 10.5m tree clearance and eliminating loop bleed-through; GP stadium tree suppression; dynamic gravel displacement drag (Crr = 0.280); 300m/200m/100m braking distance boards. |
| 2026-11-06 | 3D Showroom Swivel Direct-Manipulation Controls | Inverted drag delta signs (targetYaw -= deltaX * 0.007; targetPitch -= deltaY * 0.005) so swiping right rotates the front of the car right, swiping left rotates it left, swiping up elevates the camera, and swiping down lowers the stance. |
| 2026-11-06 | Zero Flying Tracks & Corridor DEM Clamping | Conformed DEM elevation grid within 75m of track corridor to <= min(p_y - 2.5m) with smooth blend to 180m across all 10,016 surveyed samples, completely eliminating floating tracks in the sky (e.g. at Hatzenbach 725m) and keeping terrain strictly >= 2.0m below asphalt grade everywhere. |
| 2026-11-06 | True Driver Right-Hand Minimap & Radar Orientation | Corrected lateral right vector in hud.ts and micro-radar-display.ts to true driver perpendicular vector R = (-F_z, 0, F_x). Verified corner directions against canonical real-world Nürburgring layout (Aremberg Right, Wehrseifen Left, Karussell Left, Brünnchen Right, Galgenkopf Right) with zero inversion. |
| 2026-11-06 | Low-Profile Dashboard Screens & Rear-Mounted Cameras | Scaled down dashboard dual-screen pod (0.16m x 0.08m digital mirror + 68% radar) lowered below windshield cowl line (Y <= 0.55m) for 100% unobstructed panoramic windshield sightlines. Repositioned main Look-Behind camera and digital mirror feed to rear exterior of vehicle (Z = -2.35m / -2.25m), completely eliminating cabin seat and roll cage obstruction. |
| 2026-11-06 | Elimination of Triangle-Step Bumpiness & C1/C2 Spline Surface Fairing | Fixed missing `/ 12` divisor on `tangent.z` in `centerline.ts`; applied 8-pass Taubin zero-shrinkage curve fairing ($\lambda = 0.45, \mu = -0.473$) to remove OSM polyline vertex kinks; removed per-sample `turnRate` sign-flipping and step-function landmark banking; computed direct analytical horizontal frames (`b.y = 0` on unbanked sections) with $C^1$ Hermite banking/width interpolation and 4 sub-divided road collision lanes in `TrackMeshGenerator`; elevated chassis collider bottom to `+0.50m` and added 2nd-order pneumatic damper velocity filtering in `RaycastVehicle`. |
| 2026-11-06 | Karussell Hairpin Voronoi Embankment Clamping & 2D Elevation Shelf Harmonization | Eliminated upper-leg Karussell embankment terrain overlapping/covering the lower entry leg (`Steilstrecke`): clamped lateral embankment reach to the 2D Voronoi perpendicular bisector ($s_{\text{bisector}} = \frac{D^2}{2u} - 1.2\text{ m}$) and clamped embankment vertex heights strictly below nearby track floors ($\le y_{\text{floor}} - 0.8\text{ m}$); harmonized 2D hairpin shelf elevations across `Steilstrecke / Karussell / Hohe Acht` and `Dunlop-Kehre` ($\Delta Y \approx 0.3\text{–}1.7\text{ m}$ across the $28\text{ m}$ neck instead of $15\text{–}33\text{ m}$); added Voronoi corridor ownership and deep $-2.4\text{ m}$ trunk roots in `ForestFoliage`; extended `dem.json` to $z_{\max} = 4835\text{ m}$ and sculpted to $\ge 3.5\text{ m}$ below the minimum track elevation in every corridor. |
| 2026-11-07 | Minimalist Luxury Motorsport Showroom Landing Page Polish | Removed all unnecessary description paragraphs (`track.highlight`), multi-colored difficulty badges, emojis, header hardware subtitles, the top-center floating drag banner (which overlapped the car's rear wing), and bottom sub-captions from `MainMenu`. Rebuilt `MainMenu` and `ShowroomStage` with obsidian carbon glass panels, a 4-column hairline telemetry strip, a non-clipping 4×2 livery swatch grid, a symmetrical 4×2 competition number grid, a Guards Red `START SESSION [ENTER]` CTA, and a 128-segment brushed platinum turntable chamfer ring with neutral silver studio rim lighting. |
| 2026-11-07 | Rearward-Only Directional Brake Lights (Zero Cockpit Spill) | User feedback: *"issue brake lights shine inside cockpit it should only be rearward"*. Replaced omnidirectional `PointLight` rear brake emitters with directional `SpotLight` beams ($Z = -2.02\text{ m}$) aimed strictly rearward toward $-Z$ ($Z_{\text{target}} = -14.0\text{ m}$). Guarantees zero red light spills forward into the cockpit while preserving rear road illumination and trailing car visibility. |
| 2026-11-07 | Phase 3 Advanced Motorsport Systems Implementation | Implemented Phase 3 subsystems: thermal brake fade above $750^\circ\text{C}$, modular day/night sun cycle with high-output recessed headlights, exterior-only 3D rain emitter, $40\%$ wet grip reduction with slick hydroplaning, 2D dynamic drying line along the racing groove, 9-sector timing breakdown with live `+/-` delta splits, 30 Hz ghost car recording/playback, and WebRTC DataChannel P2P multiplayer lobby. |
| 2026-11-07 | Pit Lanes Scrapped & Infinite Tyre/Fuel Everywhere | Scrapped pit lane & garage setup UI per user request (*"forget the pit lanes, scrap that from implimentation. no need for it just have infinite tyre and fuel even with friends"*). Infinite tyre life (`100%`) and infinite fuel (`60.0L`) are enabled at all times in both solo and multiplayer. |
| 2026-11-07 | Exterior-Only Rain & Recessed High-Output Racing Headlights/Brake Lights | Restricted 3D rain particles strictly outside the cockpit ($r \in [4.8\text{ m}, 34.0\text{ m}]$) and cleared cockpit windshield sightlines. Removed floating cylinder headlight circles blocking cockpit view; bound headlights, taillights, and brake lights directly to the recessed 3D model meshes inside `model.glb`, and upgraded racing headlight `SpotLight` beams to $280\text{ m}$ range (`decay = 0.45`, `intensity = 24.0`) + $115\text{ m}$ wide corner flood (`intensity = 14.0`) + rear brake `PointLight` emitters. |
| 2026-11-07 | Phase 4 Scope & 4-Digit Private Lobbies | Multiplayer support structured around private lobbies with 4-digit join codes (e.g., 4821); host configures circuit, lap count, max drivers (2–16), and collision toggle; strictly private lobbies without public server browsers. |
| 2026-11-07 | Format-Specific Start Sequences | GP-Strecke uses standing grid start with standard F1 5-red-light sequence (1.0s increments + random 0.4–2.4s hold; no rolling start; jump-start detection); Nürburgring Nordschleife uses rolling formation start (60–80 km/h) with floating 3-light countdown (3->2->1->Green). |
| 2026-11-07 | Smart Near-Crash Track Recovery | Flipping off-track (>78° rollover tilt for >2.5s) or pressing [R] / mobile respawn recovers the vehicle on track centerline 8m behind crash point facing track direction with 3.0s ghost invulnerability; current lap invalidated. |
| 2026-11-07 | Phase 5 Multi-Class Ecosystem & Dynamic Menu | Future expansion adds GT3, GTE, Prototype/LMDh, Formula 1, and Cup classes; international circuits (Spa, Monza, Le Mans, Suzuka, Bathurst); Main Menu evolves into multi-tier motorsport series hub. |
| 2026-11-07 | Sim Landing Hub & Stepped Config Wizard | Dedicated landing portal (Singleplayer vs Multiplayer); stepped wizard (1. Class -> 2. Vehicle/Livery -> 3. Track -> 4. Laps/Mode -> 5. Weather/Time); simplified in-game top-left timing HUD. |
| 2026-11-07 | Zero Staging Buffer & 2-Stage Multiplayer Ready/Quali Architecture | User feedback: standing/rolling starts in singleplayer proceed directly into session without buffer; multiplayer uses 2-stage ready gates: Stage 1 lobby ready check $\to$ host launches qualifying hotlap session; Stage 2 post-quali grid leaderboard $\to$ drivers ready check $\to$ host launches race sequence with seeded P1-P10 grid slots. No staging countdown buffer needed. |
| 2026-11-07 | Complete Elimination of Rolling Starts | User directive: *"get rid of rolling starts entirely"*. All tracks (Nordschleife, 24h Gesamtkurs, GP-Strecke, Proving Ground) now strictly enforce FIA F1 5-Red-Light standing starts. Vehicles spawn in authentic 2x2 grid boxes behind Start/Finish line (sample 0). Launch clamp holds brakes locked, limits throttle to 0.15, and locks transmission to 1st gear until simultaneous lights out. Jump-start detection active (> 0.25m creep). |
| 2026-11-09 | Strategic Project Re-Phasing | Pause standalone Phase 3 and Phase 4; establish Phase 5: Nürburgring & Car Ultra-Realism (Assetto Corsa Competizione Level), move Private Multiplayer to Phase 6, and Multi-Class/Global Tracks to Phase 7. |
| 2026-11-09 | Drastic Elevation & Forest Immersion | Recalibrate Nürburgring elevation drops to authentic real-world severity (Fuchsröhre, Breidscheid, Bergwerk climb); dense multi-tier Eifel forest walls and roadside canopies for true "Green Hell" woodland immersion. |
| 2026-11-09 | Trackside Infrastructure & Anti-Noclip CCD Barriers | Add FIA wire mesh catch fences atop Armco, red-and-white tire barrier stacks at runoff zones, and overhead sponsor bridges (Bilstein, Audi, Yokohama); thicken barrier collision depth (>=0.5m) and enable Continuous Collision Detection (CCD) on vehicle body to eliminate barrier tunneling/noclipping on high-speed crashes. |
| 2026-11-09 | Authentic Dedicated Pit Lane & Multi-Stall Boxes | Construct physically separate pit lane parallel to straight with concrete pit wall divider, deceleration entry, marked team pit stalls with overhead gantry rigs, multi-stall multiplayer readiness, and 60 km/h pit speed limiter. |
| 2026-11-09 | HUD Radar Cleanup | Remove broken placeholder yellow flags and fake AI competitor dots from radar; keep player's own ghost car blip/silhouette on minimap radar for timed laps. |
| 2026-11-09 | ACC-Standard Physical Realism & Consumables | Re-implement authentic physical simulation: slip-energy tyre wear reducing peak Pacejka grip D, dynamic fuel burn (0.75 kg/L) shifting chassis weight and balance, and brake thermal efficiency curve (cold bite, optimal window, severe fade >750°C). |
| 2026-11-09 | Diffuse Rear Lights & Sunset/Dawn 24h Ambience | Tone down over-bright rear taillights/brakes to realistic diffuse glow and localized ground bounce; overhaul sunset and dawn atmospheric scattering; implement continuous 24-hour day/night cycle with configurable time compression for endurance racing. |
| 2026-11-09 | Asset Creation Standard Documentation | Created docs/skills.md detailing end-to-end engineering pipelines for procedural track creation and vehicle ingestion/rigging/mapping. |
| 2026-11-09 | Anti-Nausea Cockpit Horizon Lock & Chassis Bump Dynamics | Stabilize internal cockpit camera with 85–90% horizon lock (VOR) so driver gaze remains smooth and motion-sickness-free; car chassis, dashboard, and steering column shake and vibrate over bumps. |
| 2026-11-09 | Non-Jagged Smooth Spline with Physical Multi-Band Bumps | Extrude smooth C2 faired spline geometry without polygonal facets; overlay procedural multi-band bumps and tar joints in 240 Hz suspension raycasts for authentic track bumpiness without visual jaggedness. |
| 2026-11-09 | Dedicated Sound Design Skill & Ear-Fatigue Mitigation | Added Section 4 to docs/skills.md; overhauled transmission whine with 3.2 kHz Butterworth low-pass filter, 3.5 kHz parametric notch (-8 dB), and driveline torque attenuation to protect headphone users from painful ear fatigue. |
| 2026-11-09 | Showroom Menu Side-Docking & Unblocked 3D Car View | User directive: *"in the menu right now all the options are blocking the car view, maybe move menu options to the side? and have car in middle/other side?"*. Re-architected showroom Main Menu (Landing Portal and 5-Step Sim Setup Wizard) into a left-docked 460px sidebar (`min(460px, 36vw)`). Utilized Three.js camera projection frustum offset (`camera.setViewOffset`) to shift optical focal center rightward by half the sidebar width, centering the 3D Porsche 911 RSR-19 turntable symmetrically in the open right viewport with 100% visibility, 360° direct-manipulation pointer swivel, and wheel zoom. |
| 2026-11-09 | Project Re-Branding to "Full of Water" | User directive: *"change name to something cool though not dual screen web racer"*. Renamed the platform to **Full of Water** (`fullofwater`) across all metadata, UI headers, titles, and documentation. |
| 2026-11-09 | Phase 5 Implementation & Verification | Completed and validated all 11 Phase 5 subsystems: 301.6m surveyed elevation drop, multi-tier dense Eifel forest (1,379 trees/chunk with spatial hash anti-encroachment), 923 trackside assets (FIA catch fencing, tire barriers, overhead sponsor bridges), thickened volumetric barriers (0.60m) with Rapier CCD, drivable pit lane (7.5m apron, concrete pit wall, 10 team stalls, 60 km/h limiter), HUD fake AI dot cleanup retaining player PB ghost, slip-energy tyre wear, dynamic fuel burn, 3-zone brake thermal curve, diffuse rear taillights, 88% VOR anti-nausea horizon lock cockpit camera, non-jagged C2 spline with multi-band bump dynamics, and headphone-safe audio DSP (3.2 kHz Butterworth low-pass, 3.5 kHz notch, torque attenuation). 100% test pass on npm run test:phase5. |
| 2026-11-09 | Git Commit Hash Traceability & Agent Protocol | User directive: *"can you add to skills.md so every major change an agent made has a hash code so we can easily track back and reference eaisly for version control"*. Added Section 5 (Engineering Change & Git Commit Traceability Registry) indexing all major architectural milestones by short and full SHA commit hashes, affected files, and test commands; added inline `[Commit: <hash>]` badges throughout Sections 1–4; added Section 6 establishing a strict agent commit registry protocol. |
| 2026-11-09 | Authentic Porsche Outside-In Shift Lights & Blue Flash | User directive: *"the porsche one in race has the led light up not like f1 but instead they go from both sides in the proper colour schema nad meet in the middle and reght before shift at max red all of the leds flash blue i think. research and implement please"*. Researched official Porsche 911 GT3 R / RSR-19 motorsport shift light logic: 15 arched LEDs light up symmetrically from outside flanks toward center (4 Green -> 4 Yellow -> 7 Red meeting in middle at max red from 6,600 to 8,799 RPM). At optimal shift point (>= 8,800 RPM or `isShiftLightActive`), ALL 15 LEDs strobe flash bright electric blue (`0x38bdf8`), synchronized with matching electric blue LCD border flash and phone controller LEDs. |
| 2026-11-09 | Roman Numeral Online Architecture & Phase I Plan | User directive: *"why dont we create a phase I, roman numeral, this is a separate development branch not realted to gameplay but for online and features, So I'm thinkgon account making would be nice to play so that we can solve our issue. a database of players would be nice, we can log stats, like km's driven etc, favourite car. but most important is like leaderboard i think to motivate people online to play. so leaderboard/map/category"*. Formally established parallel Roman Numeral track (Phases I–V) dedicated to online features, driver authentication, stats database, global hotlap leaderboards, and cloud matchmaking. Phase I specifies Driver Accounts, automated phone pairing, activity tracking ($km$, favorite car, clean lap ratio), and multi-dimensional hotlap leaderboards with anti-cheat verification. |
| 2026-11-09 | Track Environment, Terrain Welding, 24h Shortcut, Markings & Clean Cockpit | User directives: *"the barriers look horrible, get rid of them lets stick with the basic guardraile and some parts dont even have them like on the grand prix circuit. forget the camera shake, get rid of that. hard crashes noclip me into the terrain. right now with proper terrain the track is like on eelevated landmass bridge that can be disconnected from the surrounding terrain, should not be the case, also all my greenery dissapeared, i can see bare mountains and side of the track profile. also can you verify the layout for the 24 hour n24 layout i think its a bit different to the gp one in the gp section, theres a corner cut section. and also the start and finish section isnt accurate, pit lane should also be accurate on all tracks please. also make sure can you go back over all the markings on track and make them accurate, etc proper white lines, pit entrance, pit exit, starting grid boxes, sector lines, etc. there are also floating texts on the steering, get rid of them."*. Removed catch fences, tire barriers, and floating steering text; locked cockpit camera rigidly to car roof with zero shake; welded track embankments seamlessly to 3D DEM terrain elevations with zero air gaps; populated 1,800 mountain forest trees across Eifel terrain hillsides; rebuilt authentic 24.23 km 24h Gesamtkurs featuring the `Variante 24h-Rennen` corner cut shortcut bypassing the Mercedes-Benz Arena; implemented dynamic pit lanes across all circuits with 60 km/h limiter; added staggered starting grid boxes, sector lines, pit chevrons, and pit exit blend lines; elevated barrier collision height to 3.50m and added out-of-bounds safety auto-recovery. |
| 2026-11-09 | Terrain Spill Eradication, 24h GP Straight Alignment & Rear Lettering Removal | User directives: *"terrain is spilling onto track. the start position is not correct for 24 h, it should be the start straight of the gp track, also get rid of floating words in back of car (porsche)"*. Rebuilt 24h Gesamtkurs (25.20 km, 5,040 points) inheriting surveyed elevations from Nordschleife and GP circuits, with point 0 aligned to the exact GP Start-Ziel straight ([-1043.71, 615.351, 3134.76]); clamped outer embankments (visual and collision) with minimum 0.80m drop below road grade; fully sculpted dem.json across GP stadium bowl and all track corridors guaranteeing >= 4.34m clearance (zero spills across all circuits); and updated VehicleModelAdapter.sanitizeModel to strip 3D rear badges and floating chrome "P O R S C H E" lettering (Badge_Rear_Lettering and Exterior_Badges) from the car body. |
| 2026-11-09 | Parallel Roman Numeral Development | Confirmed that Roman Numeral online development tracks (driver accounts, stats database, leaderboards, WebRTC signaling) operate fully in parallel with Arabic numeral simulation branches with decoupled interfaces and zero merge conflicts. |
| 2026-11-09 | Phase 7 Master Championship Series Inventory | Documented master inventory of 5 motorsport series (Endurance WEC/IMSA, GT3 Sprint, Carrera Cup, Grand Prix F1, GT4 Clubsport), 13 homologated vehicles across 5 classes, and 11 international circuits. |
| 2026-11-09 | Carrera Cup Spec Model Architecture | For identical-spec championships like Porsche Carrera Cup, utilize a single high-fidelity 992 GT3 Cup 3D model with team liveries and zero Balance of Performance variation, preserving analog non-assisted driving feel. |
| 2026-11-09 | Formula 1 Base Chassis & Team Tuning Profiles | For Grand Prix single-seaters, utilize a single generic modern ground-effect 3D base mesh with team liveries, but configure separate mathematical physics profiles for each team (aerodynamic drag/downforce polars, ERS deployment curves, engine torque curves, and suspension kinematics). |
| 2026-11-09 | Modular 3D Ingestion vs. Series BoP Tuning | Decouple 3D vehicle geometry from series-specific Balance of Performance (BoP). A single shared 3D model (e.g. Porsche 963, 911 GT3 R, Oreca 07) loads once in memory, while dedicated regulatory JSON files (`*.bop.json`) configure distinct power curves, restrictors, ballast, and tire models per championship (WEC vs IMSA vs SRO GT World Challenge vs ELMS). |
| 2026-11-09 | Le Mans Ecosystem & Mini-Le Mans Integration | Incorporated European Le Mans Series (ELMS), Asian Le Mans Series, and Michelin Le Mans Cup into Phase 7, adding LMP2 (Oreca 07 unrestricted), LMP3 (Ligier JS P320), and continental endurance circuits. |
| 2026-11-09 | Emergency Phase II-A: 3-Player Multiplayer, Ghost Mode & Hermite Interpolation | User directive: *"is it ready for multiplayer if i wanted to playe with 2 other friends? so one map, no collisions, and everyone wires up their own controller and there is interpolating math so no one is glitching or stuttering as we see each other?. if not help me create an emergency phase one for it. honestly the recent phase 5 changes work you should be able to push to latest changes"*. Formally established Emergency Phase II-A covering serverless WebRTC signaling on Vercel (`/api/signal/*`), direct phone-to-desktop WebRTC DataChannel pairing, Hermite cubic spline trajectory interpolation with velocity dead reckoning and 100ms snapshot buffer, and pure invariant Ghost Mode (zero contact desync) across a single selected circuit. Explicitly authorized pushing recent Phase 5 simulation realism changes to live production. |
| 2026-11-09 | Developer Tag 'le', Passwordless Email OTP & Expanded Country Roster | User directive: *"can you set so I'm allowed to have driver tag of just "le" as developer ahah and also how is email verified? no passwords? more countries please and option for no country (global racer too)"*. Permitted 2-character driver tags (lowered minimum length to 2) with dedicated developer badge/privileges for tag "le" / "LE" (golden amber accent #f59e0b, [DEV] badge, email auto-verification); implemented dual passwordless authentication via 6-digit email OTP with dev master bypass code 777777; expanded country roster to 40+ international nations and added dedicated "🌐 Global Racer (No Country)" option ('GLOBAL') with country badge formatting across all leaderboards, profiles, and HUD headers. |
| 2026-11-09 | Leaderboard Zero Placeholders, Top 25 Cap, Fixed Time Trial Conditions & Single PB Policy | User directives: *"get rid of all leaderboards placeholders etc, like no need to addd kevin estre etc. if no time yet just leave blank. leaderboard can be top 25 i think. for time trial, make it same settings so its always sunny noon and dry.do you think a user can be allowed to set multiple top times or just one per account?"*. Removed all synthetic benchmark seed drivers (Kévin Estre, etc.); leaderboards display a clean blank slate until verified hotlaps are recorded; capped leaderboard displays to Top 25; standardized Time Trial mode to locked Sunny Noon (12:00) & Optimal Dry Asphalt; adopted industry-standard single Personal Best per driver account policy so the Top 25 represents the 25 fastest distinct drivers in the world without monopoly by repeat entries. |
| 2026-11-09 | Minimum 4-Char Tag Limit, Banned Words Filter & Developer "le" hzguo117@gmail.com | User directive: *"no I think we should have a limit for no two character, minimum 4, banned words list for anything inappropriate, homophobic, racist etc. It's just me special case username and display name of "le" email hzguo117@gmail.com. I can give people access to special names that are two letters or three letters."*. Set standard driver tag minimum length to 4 characters (`4–16`); restricted 2-3 letter tags to developer authorization; established lead developer identity "le" (display name "le", email `hzguo117@gmail.com`) with authority to grant short tags via `grantShortTagAccess()`; implemented leetspeak-normalized banned words filter blocking inappropriate, homophobic, and racist language across tags and display names. |
| 2026-11-10 | Multi-Channel Audio Mixer & In-Game Volume Settings | User directive: *"make settings to lower volume"*. Built 4-channel audio mixer modal (`SettingsModal`) with Master (0–100%, def 60% with mute toggle), Engine Combustion (0–100%, def 80%), Transmission / Whine (0–100%, def 50%), and Tires / Wind Effects (0–100%, def 70%). Persisted in `localStorage` (`fullofwater_audio_settings`) with real-time Web Audio GainNode ramping, accessible via Main Menu `SETTINGS` button, in-race HUD `VOL [V]` button, and `[V]` hotkey. |
| 2026-11-10 | Input Focus & Keyboard Event Guard (Username / Callsign Protection) | User directive: *"right now my friends cant type their username it just keeps on kicking them back to menu"*. Resolved global hotkey collisions across all `<input>`, `<textarea>`, `<select>`, and `isContentEditable` elements. Typing letters ('M' -> `leaveRaceToMenu()`, 'I' -> `driverProfileModal.toggle()`, 'J' -> `leaderboardModal.toggle()`, 'O' -> `webrtcLobby.toggleModal()`, 'Enter' -> `startRace()`, 'Escape' -> `leaveRaceToMenu()`) inside modal or menu fields is strictly isolated via `isEditable` guards on `window` and event containment (`e.stopPropagation()`) in `DriverProfileModal`, `LeaderboardModal`, `SettingsModal`, `WebRTCMultiplayerLobby`, and `MainMenu`. Added instant 1-click "SAVE CALLSIGN (INSTANT)" guest updates in `DriverManager.updateGuestIdentity()` without requiring email or password. |
| 2026-11-10 | Gradual Speed-Sensitive Keyboard Steering & Anti-Spin Control | User directive: *"need to fix keyboard steering there is no gradual steering so at high speeds when going left and rights its so easy to spin the car because its an instand hard right.hard left"*. Replaced binary full-lock keyboard input with a dedicated `KeyboardSteeringFilter` providing speed-sensitive maximum lock (100% lock at 30 km/h down to 12% at 240 km/h, matching the 3.5°–4.5° tire slip sweet spot), progressive attack rate (allowing 50ms micro-taps on straights), rapid return-to-center (4.8/s), smooth chicane reversal damping (Left-to-Right transitions), non-linear gamma curve (1.30), and physical yaw-rate clamping in ESP eliminating the reverse-torque spin bug. |
| 2026-11-10 | Mobile Phone & iPad Steering Connectivity & Touch Fallback | User directive: *"steering is not working with phonew, I cant connect my ipad or phone it connects but its not connected to my actual steering"*. Resolved: 1) Fixed iOS Safari permission early exit in DeviceOrientationManager.requestPermission() by requesting both DeviceMotionEvent and DeviceOrientationEvent sequentially without early return; 2) Fixed Euler fallback in handleOrientation() by reconstructing physical gravity vectors (gx, gy) from beta/gamma, eliminating full-left pitch lock; 3) Fixed iPad native landscape axis mapping (orientAngle 0/180) where gravity is along Y and lateral steering is along X (atan2(gx, gy)); 4) Auto-started 60 Hz transmission loop immediately on mobile connection with overlay-wide start gesture capture; 5) Implemented responsive touch/drag steering in TouchZones center zone with simultaneous pedal inputs; 6) Added 1500ms input staleness watchdog in HostNetworkBridge. |
| 2026-11-10 | High-Speed Turn Steering Authority Refinement | User directive: *"the issue is now there are some high speed turns that require more steering but i can't do anymore. its a step improvements but some more refining to do"*. Eliminated compound double-scaling between `KeyboardSteeringFilter` and `DrivingAssists.processSteering`. Raised high-speed keyboard lock fraction from 0.12 to 0.58 (yielding 8.5°–9.5° front wheel authority at 200+ km/h), increased high-speed attack rate to 1.6/s (smooth build-up in ~0.60s), adjusted gamma to 1.20, and prevented counter-steer assist from interfering with intentional cornering input (|steer| >= 0.18). |
| 2026-11-10 | Asymmetric Keyboard Unwinding, Instant Slide Correction & 14.0x ESP Damping | User directive: *"its so easy to drift now and oversteer because I cant make quick corrections lets say when taking high speed turn so im locked in that said turn and hard to get back"*. Implemented asymmetric steering kinematics in `KeyboardSteeringFilter`: key release immediately snaps back to center at 12.0/s (recovering in ~0.04s, eliminating the feeling of being locked in a corner); pressing opposite key dumps turn-in angle and counters at 16.0/s (crossing zero in <50ms); increased physical rack slew rate from 340°/s to 480°/s in `DrivingAssists.processSteering`; increased ESP stabilizing torque multiplier from 3.5 to 14.0 (producing 2,000–6,000 Nm counter-torque to immediately arrest high-speed drift yaw rate divergence in <100ms). |
| 2026-11-10 | 1:1 Isolated Steering, Paddock Staging Lobby, Ghost Session Elimination, Anti-Disruption Lock & Flying Lap Qualifying | User directives: 1) *"is our steering per user? so every user should be able to connect their one device. so no mixing up inputs from multiple steerings. one user in multiplayer has their own like connection."* 2) *"need some logic with lobbies, so once you're in a lobby, it should lead you to choosing livery page and ready in bottom right corner. top right will show all other racers. there is an issue with ghost essions so if i leave , i still show up there on the list. also whenever i ask host join it resets everyone whos already in, make it so you can't join session in progress etc so leader has to restart. can you start qualifying one sector behind so its a realistic speed through the start.finish line at the start. can you truly research settings for lobbies in racing games to have good implimentation"* 3) *"like i dont think the key changes you implimented earlier with touch and drag steering were the issues, the steering worked fine, its just that scanning the qr code didnt link for some reason. even my dev server shows a ip address it should be taking me to a session online etc"*. Resolved across 6 core pillars: 1) **1:1 Isolated Steering:** Synchronized QR code URL generation across both `HostHud` and `MainMenu` to always pass `?pairToken=${token}&driverTag=${tag}`; fixed `vite.config.ts` plain HTTP redirect bug that forwarded LAN mobile devices to `localhost` instead of the local network IP; added manual 6-digit PIN input and pairing confirmation on `controller.html` engine start gate. 2) **Paddock Lobby Staging UI:** Introduced `paddock` view in `MainMenu` keeping the 3D car active on the showroom turntable while providing a dedicated Driver Callsign input and Livery Studio on the left; rendered live connected driver roster in top-right with ping, livery swatch, car number, and ready status; added bottom-right action cluster with `READY UP` button and Host session launch controls. 3) **Ghost Session Elimination:** Added `leaveSignalRoom` API and client `leaveRoom()` dispatching `POST /api/signal/leave` (with `navigator.sendBeacon` fallback on window unload) and `webrtc_peer_left` broadcasts, pruning stale peers inactive for >3.5s. 4) **Anti-Disruption Session Lock:** Server rejects mid-race joiners with `{ success: false, inProgress: true }` when session stage is `qualifying` or `race`. Host has "RETURN TO PADDOCK" reset mechanism. 5) **Flying Lap Qualifying:** Spawns car one sector behind Start/Finish line (~800m on Nordschleife, ~450m on GP-Strecke) with 144 km/h rolling momentum in 4th gear at 6,500 RPM, commencing the timed lap only when crossing the Start/Finish line at speed. 6) **Sim-Racing Lobby Settings:** Researched and integrated industry standards (ACC, iRacing, GT7) into lobby configuration (Circuit selection, Dynamic Weather, Time of Day, Assists, Collision modes, Laps). |
| 2026-11-10 | Persistent 30-Day Cookie Sessions, Database Disk Persistence & Reliable Email/Password Auth | User directive: *"there needs to be some cookie setting so i dont get logged out? I tried loggin in with email and password I made and couldnt"*. Resolved across 3 core pillars: 1) **30-Day Persistent Cookie Sessions:** Configured server API dispatcher (`src/server/api-dispatcher.ts`) to issue `Set-Cookie: fullofwater_session=${token}; Path=/; Max-Age=2592000; SameSite=Lax` on `/api/auth/login`, `/api/auth/register`, and `/api/auth/claim-guest`. Server resolves sessions seamlessly from incoming `Cookie` headers without requiring query parameters or Authorization headers. On logout, clears cookie with `Max-Age=0`. Added browser client cookie helpers in `src/host/auth/driver-manager.ts` and credential inclusion (`credentials: 'same-origin'`). 2) **Persistent JSON Database Storage on Disk:** Replaced ephemeral in-memory storage in `src/server/db/driver-database.ts` with persistent disk storage (`data/driver-database.json` with `/tmp` fallback for serverless), ensuring driver accounts, passwords, personal records, and sessions survive dev server restarts and reloads. 3) **Reliable Email/Password Authentication & Non-Overwriting Session Recovery:** Updated `login()` with case-insensitive email matching, whitespace trimming, and direct user scanning fallback; prevented `initSession()` from silently overwriting valid user session tokens with guest identities on temporary network glitches; revamped `DriverProfileModal` with active cookie session badges, explicit password guidance, and quick toggles between Sign In and Create Account. |
| 2026-11-25 | Native Application Architecture Exploration (Metal 3 & CoreHaptics) | User directive: *"i want us to rethink architecture. If web is too heavy im totally fine with an actual app to achieve the realism and graphics etc"*. Evaluated technical ceilings of web (WebGL2 single-thread limits, V8 GC pauses, lack of iOS Taptic Engine access in Safari) vs native capabilities. Established candidate native architectures: Candidate 1 (Swift + Metal 3 on macOS with MetalFX and Swift/CoreHaptics on iOS); Candidate 2 (Rust + wgpu + native Rapier3D); Candidate 3 (Unreal Engine 5 Chaos Physics). Confirmed that all surveyed circuit geometry, mathematical physics models (Pacejka, aero, brake thermals, gearing), 3D GLB assets, and Vercel cloud APIs are 100% modular and port directly into native clients without rework. |
| 2026-11-25 | Pause Web Track & Pivot to Cross-Platform Native (macOS + Windows, ACC Realism) | User directive: *"lets pause web development. I need this to be macos and windows so my friends can play with me. lets think about how we approach this with realism to assesto corsa competitizon and real life graphics and physics realism"*. Paused web feature development (`src/`, `api/`). Eliminated macOS-only Swift/Metal 3 as the desktop host due to mandatory Windows parity with friends. Established the decoupled 400 Hz native simulation core (C++ or Rust) + cross-platform renderer architecture matching ACC's engineering pattern, and audited host disk space (M4 Pro, 24 GB RAM, 24 GB free SSD) alongside cross-platform engine candidates (Godot 4.4+ vs. Unreal Engine 5 vs. Pure Rust). |
| 2026-11-28 | Resume Web Track & Set Cinematic Photorealism Visual Target | User directive: *"nevermind i want to stick with web. [4 Instagram benchmarks] THIS is the quality I am aiming for"*. Shelved the native desktop pivot and resumed **Three.js Web** as the sole primary platform. Formally codified high-contrast cinematic photorealism (real GT3 sunset/night onboards `@racingpapi`, `@theheartofracing`, `@leon_groener` + modded *Assetto Corsa* Nürburgring CSP/Pure `@rpd_dx`) as the target visual standard, backed by a 6-layer Phase 5B rendering overhaul in `src/host/render/`. |
| 2026-11-29 | Phase 5C Skybox Replacement, 60–120 FPS Recovery & Trackside Grounding | User feedback: *"like the skybox is just pure white and its not what i envisioned. write new instructions to fix. also its feels veryy laggy not smooth 60 fps. very sluggish"*. Decided to: 1) remove `THREE.Sky` completely in favor of a calibrated custom sky+cloud shader with `[0.04, 0.92]` ambient luminance bounds; 2) cap Retina DPR (`1.5`/`1.25`/`1.0`), replace 3-cascade CSM + per-frame `scene.traverse()` with a single texel-snapped directional shadow map, and run `UnrealBloomPass` at half resolution (`High` default); 3) replace bright cone trees with alpha-tested (`alphaTest: 0.45`) crossed-card Eifel spruce sprites and `3×3` frustum-culled mountain sectors (`<= 3,600` trees); 4) darken Armco/asphalt/grass/grid markings to eliminate the left-lane white bloom smear and default non-Time-Trial races to `18:30` Golden Hour (Time Trial locked at `12:00` Noon). |
| 2026-11-29 | Driftmas Benchmark & Phase 5D Implementation (No Snow, Crisp AA/Kerbs/Mirror, Zero On-Track Trees & `[Space]` Slip) | User directives: *"no need for snow etc. yes impliment phase 5d. id like to also mention how things seem reallu pixelated in the game, especially kerb lines and rearview mirrors. some parts of the track dont have any vegitaion and also some tress still on track. look at driftmas.io trees its very light assets"*. Decided to: 1) restore 4x WebGL2 MSAA on `High`/`Ultra`, add `Render Scale` (`70%–100%`) + `Native Retina DPR` toggle in Settings, upgrade `RearViewMirrorRenderer` to `1024×512` 4x MSAA, and build a `512×512` anisotropic mipmapped kerb/edge `DataTexture` with clean straight-grass UV remapping; 2) switch trees to 6-triangle crossed conifer sprites, push roadside Tier 1 behind `canopyRadius + 2.0 m` and Start-Ziel pit apron (`>= 22.5 m`) so `0` trees encroach track or pit lane, lift 900-tree truncation on `24h`, forest GP Chunk 0 (`267` trees), and lower terrain valley tree floor to `240 m`; 3) wire 8 non-snow `[Q]`/`[E]` `EIFEL_SCENE_PRESETS` with horizon-synced fog; 4) add `[Space]` handbrake slip feel compatible with WASD & phone steering, Chase speed FoV (`60° -> 72°`) + spring slip swing, car ground contact shadow, default wireframe ghost car, and `F4` live perf overlay. |
| 2026-11-29 | Phase 5E Visual/FPS Wins, Tear-Free Turning, Cookie Auth, 1-Click P2P & Studio UI | User directives (`1–5`): 1) adopt top Slow Roads visual/FPS techniques (`anslo.medium.com/slow-roads-tl-dr`): 4-variant conifer atlas (`1024×512`, `aTreeVariant`), baked forest-floor AO, world-space Eifel terrain + slate detail shader, and shared altitude-weighted + sun-scattered distance fog; 2) fix sideways turning tearing/judder via 240 Hz accumulator pose LERP/SLERP, zero per-frame allocations, Chase world-up `(0, 1, 0)` horizon lock, and `1.0x` `High` DPR; 3) harden Vercel serverless accounts with stateless HMAC-SHA256 30-day session cookies and instant Create Room / `?room=` auto-join multiplayer; 4) replace verbose 5-step landing/wizard cards and emojis with a low-text obsidian studio menu; 5) commit, push `origin/main`, and launch to Vercel. |
| 2026-11-29 | Multiplayer Refinement Release Gate & Push Order | User directives: *"once multiplayer is done all buttons working etc please commit"*, *"once you are done with accounts dont push it yet though for accounts just push the multiplayer stuff first"*, then *"push everything even those i asked you not to. we will complete everything tonight"*. Final authority is to commit and push all completed, validated work together; the earlier accounts/leaderboards push restriction is superseded. |
| 2026-11-29 | Zero Pit Limiters & Multiplayer Commit Scope | User directives: *"we should have 0 pit limiters for the whole track"* and *"you can commit pit limiter that can go along with multiplayer"*. Remove pit speed limiter behavior and controls across all tracks and include this removal in the multiplayer commit/push. |
| 2026-11-29 | Multiplayer Post-Race Classification & Podium | User directive: *"after a race like total time for each player down to thousandths and also each players fastest lap and also the overall fasteest lap... have a simple podium with the top 3 cars"*. Multiplayer results must show per-driver total time to 0.001s, per-driver fastest lap, overall fastest lap, and a top-three car podium; include this in the multiplayer commit. |
| 2026-11-29 | Track-Specific Sectors, Leaderboard Modes & Admin | User directive: *"every track has different sectors... leaderboard should show all time, sector time and also usernames dates... similar to faceit ranking with first second place on like a podium... make sure you give me an admin account"*. Use per-circuit sector definitions and counts; provide all-time and sector leaderboards with usernames/dates and a top-three podium; provision a user admin account without committing credentials. |
| 2026-11-29 | Free-Look Camera & Keyboard Manual Gearbox | User directive: *"for wasd controls and overall can we make so the cam is 'free' so their right hand can click, maybe right click and turn around and look around. How long owuld it take to get a manual system with clutch upshift and downshift on keyboard? can we do it? if yes impliment and add to things to push"*. Add non-conflicting right-drag free look for desktop/WASD and a keyboard clutch/manual gearbox with upshift/downshift, preserve automatic mode, validate both, and include them in the final push. |
| 2026-11-30 | Broadcast Timing Tower, Universal ESC Settings & First-Layer Room Code | User directives: *"i want to impliment a more realistic timing towerr like f1 and wec"*, *"lets make esc the universal settings key so all setting live here and can have multiple pages/categories of settings with buttons to switch between"*, *"we don't need to click advanced p2p to see room code make it so you can see it in the first layer after creating mp lobby"*, and *"session settings like leave resume etc just permanently stay on the bottom of the menu and not as its own tab"*. Adopt an F1/WEC broadcast timing presentation; make ESC the universal settings entry point with Display/Audio/Controls pages; pin Resume/Restart/confirmed Leave in a permanent bottom session dock; pause solo simulation and suspend multiplayer local input while settings is open; and show a prominent copyable room code on the first paddock layer. |
| 2026-11-30 | iPad/Mobile Gravity-Axis Steering | User directive: *"ipad /mobile steering is broken do push this fix"*. Resolve steering from the measured gravity axis and neutral sign instead of screen-angle assumptions, preserve absolute zero, recalibrate after rotation, and push only this fix. |
| 2026-11-30 | Time-Trial Flying-Lap Spawn | User directive: *"time trial should be like qualifying so you spawn in before the line. do push this fix"*. Time Trial and Time Attack must share qualifying's pre-line run-up and rolling momentum; races retain standing starts. Commit and push only this fix, excluding the local-only social feature set. |
| 2026-11-30 | Local-Only Admin, Chat, Customization & Shop Foundation | User requested an admin dashboard for timing moderation, in-game chat, account banners/icons/annual membership badges, and a driving/money-funded shop, explicitly stating *"not to be pushed ... just build this out for now for me to test but dont push."* Build and validate locally only; no commit, push, release, tag, or deployment is authorized. |
| 2026-11-30 | Shop Standby Recovery | User reported *"im just stuck on the shop standy page"*. Closed social backdrops must actually hide, focus must return before `aria-hidden` is applied, and the shop must reuse loaded social state when reopened so a cancelled refresh cannot leave a stale standby screen. |
| 2026-11-30 | Phase I-C Hardening | User requested fixes for cold-start cookie rehydration, portrait orientation regression, cross-room chat leakage, cookie-only lap rewards, telemetry credit minting, WR ghost deletion scope, membership badge year, and sticky chat mutes. Harden the local-only implementation, add regression coverage, keep generated/untracked Phase I-C artifacts out of pushes, and require `SESSION_SECRET` in Vercel. |
| 2026-11-30 | Content-Ready Racing Frontend & Session-Only Chat | User clarified that chat is for inside a session only, requested removal of the car from the loading screen, and asked for an ACC/F1-style UI with carousels/sliders and banners designed to support many future tracks and cars. Build a generalized loading experience and extensible selection UI locally; do not push without explicit authorization. |
| 2026-11-30 | Autonomous Phase 7 Vehicle & Map Runbook (`1.md`) | User requested: *"build a full vehicle and map implimentation 1.md files with instructions. I won't be hunting down models I will let the agent do so"*. Created `1.md` with Phase 0 generalization prerequisites, three-tier autonomous 3D model sourcing (shared chassis reuse, unauthenticated CC0/CC-BY/MIT fetches without CAPTCHA/login bypassing, and procedural motorsport GLB fallback), automated Overpass OSM + open-elevation track pipeline execution, per-asset verification gates, and a live progress ledger across all 24 chassis (+ 2 sandbox) and 23 planned circuits. |
| 2026-12-01 | Real GLB Quality Gate, Scoped Liveries, Stability & 23-Track Overhaul | User critiqued Phase 1–2 output: rejected boxy procedural placeholder cars in favor of real CC-BY/CC0 `.glb` imports matching the Porsche 992 standard, requested per-car/per-class livery scoping, flagged vehicle shaking/wobbling/oscillation, flagged track mirroring/direction/S-F/sector/terrain errors, and reported spawn rollover errors. Agreed to enforce real-GLB gating + Sketchfab importer (`import-sketchfab-glb.ts`), fix $2\sqrt{km}$ overdamped suspension, scope liveries cleanly, and overhaul all 23 tracks with `+X=East, +Z=South` Nordschleife orientation. |
| 2026-12-01 | Aerial OSM Feature Scan & Track Individuality Overhaul | User critiqued that non-Eifel tracks still felt Nürburgring-styled (uniform ~3.8 m barriers, generic forest corridors, uniform red/white kerbs, missing grandstands/tunnels/bridges/night lights). User requested overhead map scanning for real grandstands, runoff/gravel areas, treelines, variable barrier setbacks, escape roads, tunnels & over-track buildings/bridges, stadium night lighting, iconic circuit landmarks, authentic kerb colors/continuity, and a checklist of the 23 pending GLB vehicle models for user-supplied links/files. |
| 2026-12-01 | 1:1 Elevation, Zero-Moat Terrain, Daytona Oval & Grounded Architecture | User reported terrain spillover/invisible bumps on close-elevation hairpins (COTA, Monaco, Suzuka, Laguna Seca), overly flattened 1:1 elevation drops (Laguna Seca, Bathurst), steep Karussell/bankings, grass outside Daytona oval walls, terrain valleys surrounding tracks, dark/backward/floating grandstands & Dunlop bridge, floating trees, and asked how the Karol Miklas Porsche 992 was sourced without pre-named wheel nodes. Agreed to regenerate 25 m DEMs with tight 10–14 m 1:1 smoothing, weld terrain directly to roadbed without moats, enforce multi-level Voronoi + inside-radius caps, widen Daytona oval to full concrete wall, auto-orient/ground grandstands & bridges & trees, and add 3D spatial wheel-quadrant auto-clustering to `import-sketchfab-glb.ts`. |
| 2026-12-01 | Per-Circuit Braking Markers, High-Speed Cornering Throttle & Multiplayer Pairing Fixes | User requested: *"next up braking markers and my freinds feedback is that on high speed turns you dont gain speed while turning even though its full throttle"*, *"some tracks like nordschliefe lets say has no braking zones while most tracks do . do some research"*, plus multiplayer ready-launch and phone pairing fixes. Agreed to: 1) place breakable non-colliding braking boards according to real circuit conventions (zero on Nordschleife & Proving Ground; FIA metric `50–300 m` on GP/WEC/F1 tracks and only the GP section of `24h`; Imperial `100–400 ft` (`30.48 m` steps) on historic North American IMSA circuits except FIA-metric COTA; heavy straightaway-only markers on Bathurst; compact barrier-mounted `50/100 m` boards on Monaco); 2) add load-proportional rear LSD torque biasing, remove zero-slip rolling fight under full throttle, and add high-speed front scrub/steering-lock tapering for keyboard and phone/wheel inputs; 3) decouple multiplayer launch readiness from WebRTC DataChannel state and restore cross-region/restart phone PIN verification. |
| 2026-12-01 | Clutch-Required Manual Shifting & Cross-Instance Leaderboard Sync | User reported: *"also you can upshift+downshift without clutching. and alsomy friend set a time but it didnt show up in leaderboard"*. Enforce `clutchInput >= 0.5` for all manual gear changes in `Drivetrain` (with a `HOLD CLUTCH TO SHIFT` HUD hint on clutchless shifts); add `SharedLeaderboardStore` (`@vercel/functions` `RuntimeCache`) so lap times and WR ghosts sync across Vercel lambdas; compute `circuitLengthKm` dynamically per circuit in `DriverDatabase.submitLap()` instead of defaulting non-Eifel tracks to `20.832 km` (`390 km/h` top-speed cap for F1/LMDh); accept guest cold-lambda submissions without minting credits while enforcing session auth on registered accounts; show rejection reasons on the HUD; and expand `LeaderboardModal` to dynamically filter all circuits and vehicle classes. |
| 2026-12-01 | Staged Singleplayer Menu & 3D Holographic Track Viewer | User requested splitting the overloaded Singleplayer sidebar into clean stages so the 3D Porsche only appears when appropriate, modeling the Track stage after `landonorris.com/on-track` with an animated glowing 3D circuit ribbon and corner labels, cutting verbose text, baking all 27 track previews synchronously, and combining Weather & Time with Race Mode on one final setup screen (`01 TRACK -> 02 CAR -> 03 SESSION`). Replaced the combined sidebar with that 3-stage flow backed by isolated 3D stage backdrops inside `ShowroomStage`: synchronous pre-baked holographic ribbons + projected corner/S-F callout pins on Track, the 3D turntable car showroom on Car, and live sky/tarmac/rain atmosphere on the unified Session setup page (no car shown on Track or Session). |
| 2026-12-03 | Leaderboard Average Speed & Tabled WR Ghost Racing | User noticed multiple rows offering `RACE WR GHOST` on the leaderboard and requested: *"lets just get rid of racing wr for now and table it for later. add a average speed too then"*. Removed the `RACE WR GHOST` action column (`P24` parked in Idea Parking Lot) and replaced it with an `AVG SPEED` column (`km/h`) computed from canonical circuit length and lap time across both `DriverDatabase` and `LeaderboardModal`. |
| 2026-12-03 | Developer-Only Proving Ground | User requested: *"get rid of proving ground entirely or make it like dev only"*. Marked `TrackMode.PROVING_GROUND` (`proving_ground`) as `devOnly: true` in `src/common/content-registry.ts` and gated it across Singleplayer, Paddock, Advanced P2P Lobby, Leaderboards, in-race Track Switcher, and `HostApp.startRace()` so only developer accounts (`isDeveloper` / developer tags) can view or launch it while preserving `SkidpadArena` and Phase 1 physics tests. |
| 2026-12-03 | Multiplayer Ghost Car Disablement & Staggered FIA Grid | User requested: *"there shouldnt be ghost in multiplayer and grid should be staggered"*. Disabled personal-best ghost car playback, cockpit/minimap `PB` ghost blips, and the `[K]` ghost toggle whenever a multiplayer session is active, and updated `WebRTCMultiplayerLobby.launchHostRace()`, `computeStaggeredGridSpawn()`, and `TrackMeshGenerator` so all P2P race launches broadcast `gridOrder`, spawn players across alternating left/right staggered FIA grid slots behind Start/Finish, and align painted grid boxes behind the Start/Finish line. |
| 2026-12-04 | Winter Multiplayer Focus, 2027 Weekly Map/Car Cadence, Safe Collisions & Slipstream | User stated: *"for now till winter i want to focus on multiplayer improvements. right now there are still a lot of bugs, could be the maps too. collisions are absolutely cooked someone will be sent flying if collided. also no slipstream. im seeing ghost in multiplayer"* alongside a 2027 plan to refine/add 1 map + 1 car per week using onboard/physics comparisons. Replaced infinite-mass Rapier kinematic peer bodies in `WebRTCMultiplayerLobby` with a 240 Hz planar OBB soft-elastic resolver (`resolvePeerVehicleContacts`) capped against upward launches, added peer aerodynamic wake tow and close-range front dirty air (`computeMultiplayerSlipstream` wired into `Aerodynamics` + HUD `DRAFT` badge), and hardened `HostApp.isMultiplayerSession()` so P2P races never render or toggle ghost cars. |
| 2026-12-04 | Symmetric Paddock Peer Discovery, Synchronized Grid Start Barrier & Full-Coverage Grid Boxes | User reported: *"i did have some state issues where the host saw the person but the person didnt see anyone else in the lobby, soometimes on some maps in a race people spawn at different pplaces, not in the grids boxes so i had one case where my friend spawned 20 seconds ahead of me"*. Reconciled `activePeers` + `peerDetails` symmetrically on both Host and Guests (with passive peer creation, `webrtc_offer_request` recovery, 15s loading-safe peer TTL, and removal of 5s pose-silence eviction), added a synchronized `race_grid_loaded` -> `race_lights_go` barrier holding the FIA 5-light sequence until every driver finishes loading onto the grid, and widened painted FIA grid markers with wrap-safe closing distance interpolation so every slot renders cleanly behind Start/Finish. |
| 2026-12-06 | Realism-First Multiplayer Polish, ACC HUD, TURN Fallback, Audio & 3D Kerbs Precedence, Tier 2 Worker Meshing | User directives: 1) *"definitely clean up multiplayer hud more like acc style etc ... yes with turn relay fallback ... remote car visual polish deffinitely works. dont think we need actual cues for slipstream just have it be there. maybe forcus more on physics side like real life there is no visual for a slipstream it just happens but maybe change handling dirty air etc like real life"*; 2) *"i really want to imporve engine audio. even currently it sucks. doesnt sound like a real life onboard. can we sample a real onboard? yes but for kerb rumbles rigth now our kerbs arent even real kerbs just flat ground. we should work on real terrain etc, surfaces before rumbling in my opinion. remember we want realism, so we dont really need to have slipstream sound etc or display at all we want to mirror real life. really clean up the hud etc"*; 3) *"yes lets do tier 2 performance optimization."* Decisions: remove all slipstream HUD badges/visuals (`DRAFT`) and omit slipstream sound; strengthen physical-only close-wake dirty-air front understeer + subtle turbulent load shift; adopt an ACC-style minimalist HUD with a live Relative gap box and cleaned timing tower (zero emojis); add `/api/ice-servers` TURN relay fallback; sync remote brake lights, headlights, and crisp driver nameplates over existing V4 bitflags; require real 3D physical kerbs and track surfaces BEFORE adding kerb rumble audio; target real onboard engine sampling (multi-RPM crossfaded onboard recordings); and offload track chunk mesh building to a Web Worker (`track-mesh.worker.ts`) with transferable typed buffers. |
| 2026-12-06 | Per-Car Audio Architecture, Race-Only 23-Car Roster & Weekly Pass Deferrals | User directives: *"dont need cloudflare right now. i think kerbs will be hard to do because even now some kerbs arent accurate 1:1 to real life track and we would need to really study each tracks kerbs are different and have different profiles. I think we put kerbs when me optimize the weekly track realism pass. I dont want a general v6 v8 v10 engine. every car has their own sound even if they have both a v6 or both a v8 every car is different i think we need architecture to accomodate this. engine noise, drivetrain noise, upshifts downshifts, rev up, rev down, battery (down the line) maybe also just setup the system for now and we run through every car in realism pass. also get rid of non track cars like the porsche ones. also im pretty sure carrera cup doesnt use a porsche gt3 so lets scrap it now along with the road legal evrsion"*. Decisions: skip Cloudflare TURN setup for now; defer 1:1 track-specific 3D kerb geometry to the weekly track realism pass; replace generic V6/V8/V10 engine templates with a per-car `VehicleAudioManifest` system (`src/common/vehicle-audio.ts` + optional `public/assets/cars/<id>/audio.json`) separating engine load loops, rev-up transient, rev-down/overrun, drivetrain whine, upshift, downshift, and hybrid/battery channels per individual vehicle; and remove all street/road-legal, sandbox (`autorickshaw_tuk_tuk`, `tuk_tuk_turbo_hayabusa`, `porsche_992_gt3_street`), and Carrera Cup (`porsche_911_gt3_cup_992`) entries so only the 23 dedicated racecars remain. |
| 2026-12-06 | Dynamic ACC-Style Car Setup System, Simple/Advanced Progressive UI & Cross-Track Censored Presets | User directives: implement track-tunable car setup dynamics (aero wing/splitter/rake/ride height, non-linear tire load sensitivity, real ARBs, smart wobble-safe 4-way dampers, tunable bumpstops, hot tire pressures, camber/toe/caster, diff preload/power/coast, brake pads/ducts, TC1/TC2, ABS, and ECU maps); avoid overwhelming players by defaulting to a **Simple** view (`DEFAULT`, `HIGH SPEED`, `HIGH DOWNFORCE`, `WET WEATHER` presets + quick essentials) with a toggle into **Advanced** ACC tabs paired with live Engineer Hints; bind saved named setups to driver accounts (validated through `isProfaneOrBanned` censorship) so saved presets transfer across any circuit in both single-player and multiplayer; and park overkill FEA sidewall/multi-layer tire cavity/real dyno table items (`P25`, `P26`) in Idea Parking Lot. |
| 2026-12-06 | Progressive Non-Compounding Gearing, Preset Re-Tune & Pre-Session Setup Gate | User feedback: *"lets just not have gear ratios multiply, instead have a better gear ration tuning system and tune a better high speed and better tune on all the presets. fix the ui as well to make the flow better and make sure buttons etc in setting dont stagger and stay in one row even though you added the setup button. (remove setup button from settings its unfair to change setting mid lap. only at start menu for now (with no pitlane implimentation)"*. Decisions: replace flat multiplicative gear scaling with progressive upper-gear spread (`1.00x` 1st gear -> `0.91x` Overdrive / `1.06x` Close) plus direct per-gear ratio tuning (`customGearRatios`) with zero final-drive compounding; re-tune `HIGH SPEED`, `DEFAULT`, `HIGH DOWNFORCE`, and `WET` presets; auto-commit the previewed car when opening setup from `02 / CAR` and instant-apply Simple presets; restrict `CarSetupModal` strictly to pre-session Showrooms/Paddock (removed from mid-lap `SettingsModal` until pit lane stops exist); and keep `SettingsModal` footer actions aligned on a single horizontal flex row. |
| 2026-12-06 | Track Flashcard Gallery Carousel & Click-to-Reveal 3D Circuit Map | User feedback: *"i have a small issue with the carousel for track selection like it tries to keep the track centered to its snapping to middle in the carousel and i cant like swipe left and right just with touchpad. i think we can rethink the carousel maybe be like a preview of the track with name, location, distance, stuff with icons on a flashcard like a image carousel and only cliking in will reveal the map etc"*. Decisions: replace the forced-center-snapping dock (`scrollIntoView({ inline: 'center' })` + swipe-step override) on `01 / TRACK` with a two-state **Track Flashcard Gallery -> Click-to-Inspect 3D Map** flow; enable unconstrained native touchpad two-finger horizontal swiping (`overscroll-behavior-x: contain`, zero snap-back), mouse vertical-wheel-to-horizontal fallback, pointer drag, prev/next buttons, and discipline filter pills across icon-backed circuit flashcards (`/assets/track/*.svg` preview, location, length, corners, elevation); keep the 3D hologram circuit hidden (`ShowroomStageMode = 'mode'`) during browsing and reveal the 3D map, pins, and orbit controls only upon clicking into a track card (with `← ALL TRACKS` returning cleanly to the saved gallery scroll position). |
| 2026-12-06 | Fuji Speedway Start/Finish Alignment & Segment-Projected S/F Rotation | User report: *"fuji start finish not accurate location wise"*. Root cause: `rotateToStartFinish()` in `fetch-osm.ts` matched the closest raw un-resampled OSM vertex, which snapped Fuji onto Advan Hairpin (`246.5°` SW) instead of the sparse-node 1,475 m Main Straight. Decisions: update `circuits.json` (`startFinish: 35.372656, 138.927806`, `startFinishHeadingDeg: 51`), upgrade `rotateToStartFinish()` to project onto closed-loop polyline segments, rotate `osm_fuji.json` and `features.json` per-sample arrays cleanly onto the Main Straight dead-center between Main Grandstand and Pit Building A, regenerate `centerline.bin`, `manifest.json`, `fuji.svg`, and `track-hologram-previews.json`, and realign Fuji's 3D corner pins in `track-hologram.ts`. |
| 2026-12-06 | WebRTC Double-Offer Glare Fix, Stalled ICE Recovery & HTTP Pose Relay Fallback | User report: *"i tried to race my friend in multiplayer and just didnt see him at all"*. Root cause: 1) Host joining poll batch triggered `activePeers` (`offer #1`) immediately followed by guest's `webrtc_offer_request` destroying `pc #1` and sending `offer #2` (SDP/ICE ufrag glare); 2) failed or stalled `RTCPeerConnection` sessions had no initiator retry; 3) without Cloudflare TURN configured, symmetric NAT / strict firewalls blocked direct UDP `DataChannel` traffic while HTTP lobby/race signaling succeeded, keeping remote car meshes hidden (`meshGroup.visible = false`). Decisions: add per-session `offerEpoch` + `4 s` offer cooldown + stale answer/ICE filtering + automatic exponential backoff recovery; and add latest-only `peer_pose_relay` fallback over the existing `/api/signal/send` + `/api/signal/poll` broker whenever any peer lacks an open `DataChannel`, seamlessly yielding back to direct 60 Hz binary V4 P2P as soon as UDP connects. |
| 2026-12-06 | Reverse Gear Double-Negative Fix, Multiplayer HTTP Timing Relay, Hermite Relay Buffer & Single-Region Pin | User reported: 1) still not seeing multiplayer friend, stationary Relative & Live Timing, and friend driving the opposite direction; 2) reverse gear not working. Root causes: 1) `Drivetrain.update()` computed `-reverse` on profiles that already store negative `reverse` ratios (`-3.20`), yielding positive `+3.20` drive torque in Reverse; 2) `sendTimingUpdateToPeers()` and `sendTimingSnapshotToPeers()` had zero HTTP relay fallback when DataChannels were blocked; 3) `HermiteTrajectoryInterpolator.pushSnapshot()` hardcoded `gapMs > 250` and clamped `bufferDelayMs` in relay mode, wiping 240 ms HTTP pose snapshots; 4) Vercel runtime logs showed `/api/signal/*` splitting across `pdx1` and `sin1` (isolated regional `RuntimeCache` instances), alongside a 15 s peer TTL without auto-rejoin. Decisions: negate `Math.abs(reverse)` cleanly and clamp reverse axle torque/LSD in `Drivetrain` + `RaycastVehicle`; relay `race_timing_update` and `race_timing_snapshot` over HTTP with latest-only coalescing; configure `HermiteTrajectoryInterpolator` with `maxGapResetMs = 1600` and fixed `260 ms` relay buffering; raise peer TTL to 45 s (`send()` refreshes `lastSeen`) with poll auto-rejoin; and pin `vercel.json` `"regions": ["pdx1"]` so all signaling and pairing caches share one region. |

| 2026-12-06 | Immediate Staggered Grid Opponent Pre-Placement & Frame-1 Pose Flush | User reported: *"like lining up at the grid in race i should be able to see them immediatly"*. Root cause: remote peer meshes stayed hidden (`visible = false` at `y = -100`) until remote peers finished loading AND the first live pose packet arrived (or re-hid on >2.5 s load waits or `dc.onopen`). Decisions: compute each opponent's exact staggered FIA grid position and slope-aligned quaternion via `computeSpawnQuaternion()`, pre-place them with brake lights illuminated via `WebRTCMultiplayerLobby.placePeersOnGrid()` before frame 1 renders, hold staged visibility cleanly across grid-sync and red-light waits via `setGridStagingActive(true)`, and emit an immediate frame-1 pose via `flushImmediatePose()`. |
| 2026-12-08 | Vercel Runtime Cache Write Optimization (Heartbeat Gating & Adaptive Polling) | User shared Vercel usage alert showing 75% (150k / 200k) of monthly free-tier Runtime Cache Writes consumed. Audit showed `SharedSignalRoomStore` wrote `setPeer` + `setIndex` + `setMeta` + `refreshPublicIndex` + `cache.delete` on every `/api/signal/poll` (`220–400 ms`) and every `/api/signal/send` (`240 ms` pose relay). Decisions: gate `setPeer`, `setMeta`, `setIndex`, and `refreshPublicIndex` behind dirty flags or `15 s` peer / `25 s` room heartbeats, skip `public-rooms:v1` writes for private rooms once unlisted, skip `cache.delete` on empty or ephemeral-only streams (since `COALESCED_SIGNAL_TYPES` overwrite in place and deduplicate client-side by `msg.id`), adapt client polling (`330 ms` relay, `2000 ms` active P2P, `1500 ms` solo lobby, `5000 ms` hidden tab), and reduce HTTP pose/timing relay cadences to `330 ms` / `1000 ms`. |
| 2026-12-08 | Wrong-Way Auto-Ghost, P2P Ping/Relay Status & Onboard-First Audio Mix | User requested: 1) multiplayer racecraft & reliability polish (including how to configure Cloudflare TURN); 2) realistic in-car/onboard audio calibrated to real onboards, with Chase Cam keeping the exact onboard audio plus aerodynamic wind. Decisions: add hysteresis-gated `WrongWayMonitor` (`0.55 s` trigger / `0.40 s` clear) driving an ACC-style `WRONG WAY` HUD alert, lap invalidation, and multiplayer auto-ghosting; add zero-HTTP-cost WebRTC `__ping`/`__pong` RTT measurement + Paddock/HUD `P2P <ms>` / `RELAY` / `SYNC` indicators; upgrade `EngineAudioSynth` with custom Fourier `PeriodicWave` combustion harmonics, `0.5x` crank-order boxer growl, firing-rate AM combustion pressure noise, throttle-coupled butterfly low-pass + intake/collector resonators, `44 ms` carbon cabin `ConvolverNode`, rigid valvetrain high-RPM edge, stochastic discrete overrun crackle pops, and glassy sine/triangle straight-cut sequential gear whine; calibrate `porsche_911_rsr_19_992` (`[1.0, 1.5, 2.0]` boxer orders, `5400 Hz` whine headroom); and preserve 100% onboard engine/transaxle balance in Chase Cam while layering two-band aerodynamic wind rush. |
| 2026-12-08 | Driver's Eye Porsche 911 GT3 R Onboard Reference & Physical AudioWorklet Engine | User shared reference video (`https://www.youtube.com/watch?v=DpSdlaQnYuY`, *"Driver's Eye on the Nürburgring Nordschleife - Porsche 911 GT3 R"*) noting the previous oscillator upgrade improved things but still missed the raw onboard character. Decisions: replace the oscillator fallback with a sample-accurate `AudioWorklet` synthesizer (`public/audio/engine-worklet.js`) modeling 4-stroke cylinder-by-cylinder combustion impulses with cycle jitter, per-bank header and collector exhaust waveguides, 6-ITB intake Helmholtz resonance, solid-lifter valvetrain clatter, continuous wheel-speed final-drive and spur-gear mesh whine with 1x shaft runout AM and overrun coast chatter, delayed ignition-cut shift bangs, carbon tub road rumble, and Driver's Eye helmet-mic preamp saturation; build `WorkletEngineConfig` and `buildWorkletVehicleConfig()` (`src/common/vehicle-audio.ts`) with distinct crank/bank topologies across all 23 cars (flat-6 alternating banks, cross-plane vs flat-plane V8s, odd-fire V10, inline-6 single manifold); wire `AudioWorkletNode` into `EngineAudioSynth` while keeping `AudioSampleManager` sample banks and Chase Cam = onboard + wind intact. |
| 2026-12-08 | Deep-Pitch Exhaust Body, Post-Lift Engine Gargle & Transaxle Rebalance | User feedback on the initial AudioWorklet pass: *"i still feel like its too high pitch, lacks that engine garggle sometimes"*. Decisions: replace unipolar cylinder pulses (which collapsed AC punch under high-RPM overlap) with zero-mean bipolar blowdown + rarefaction envelopes plus a slower cylinder expansion body and per-cylinder scavenging asymmetry (`[1.22, 0.80, ...]`) + cam-overlap crank-order growl; lengthen primary headers (`2.65 / 2.88 ms`) and collector (`3.85 ms`) while lowering pipe damping (`3400 Hz`), intake (`410 Hz`), and exhaust formant (`1180 Hz`) centers on `porsche_911_rsr_19_992` (and across all 23 cars); add a multi-sample resonant post-lift/rolling exhaust gargle state machine (`140–380 Hz` bursts); halve straight-cut gear mesh frequency (`0.52x`) and final-drive scaling (`0.72x`) while raising engine bus mix (`1.05`) over transaxle (`0.24` drive / `0.31` coast) with a `4100 Hz` helmet-mic tilt low-pass. |
| 2026-12-08 | Phone Controller Decommissioned | User feedback: *"i propose getting rid of phone entirely what do you think? i tried even at around 30 ms its undrivable too much lag still"* and *"lets just strip for now. now wiring in more stuff yet"*. Decisions: strip `controller.html`, `src/controller/`, `HostNetworkBridge` (`src/host/net/host-server.ts`), `src/server/pair-signal-store.ts`, `/api/pair/*` endpoints, `/api/network-info`, the host WebSocket controller bridge, `qrcode`, and all menu/HUD QR pairing cards and phone status badges; keep keyboard host driving, WebRTC multiplayer lobbies, leaderboards, wrong-way auto-ghost, and audio intact without wiring in gamepad or mouse steering yet. |
| 2026-12-12 | Nordschleife Visual & Track-Detail Quality Benchmark (*Your Nürburgring Record*) | User benchmark: *"i found this browser game called your nurburgring record using unity. their track details is amazing, gameplay and physics wise not really. I really wanna steal their track. I think they also used a open source, they have everything, trees, barriers, buildings, everythign correct, even kerbs physics grass physics etc. I just want you to know the quality of graphics and track i want"*. Decisions: set *Your Nürburgring Record*'s Nordschleife visual fidelity and trackside surface detail (authentic Eifel trees, Armco/catch-fence barriers, buildings/bridges/gantries, 3D kerb physics, and grass physics) as the quality target for the upcoming Nordschleife realism pass; do not extract or redistribute proprietary assets from that Unity build — reach that detail level using legally sourced open-licensed/CC-BY geometry or upgraded open survey data (Rheinland-Pfalz `DGM1` 1 m LiDAR + OSM footprints + authored landmark buildings, 3D stepped kerb colliders, multi-species foliage, and distinct grass/gravel surface physics). |
| 2026-12-12 | Stylized Visual Simplicity + 1:1 Track Accuracy Benchmark on Spa-Francorchamps (Follow-Up Fixes) | User feedback on Spa pass: *"I think our model is good. I still think simple is good not too much textures etc. like there are many fixes to be made 1 need the tracks to be 1:1 pyhiscs wise and size wise and height wise and track boundaries wise, kerbwise, runoff gravel wise, braking markers wise, grandstands, pitlane and pit building with markers etc. white lines etc. ... quick note, I don't think the elevation at the bus stop chicane is correct, everything else seems alright? also spa's pitlane is unique you get released onto track not before t1 but after eau rogue and radillion. and the pit entrance is before last corner you turn in, please update. is grass and gravel physics in yet?. also just for all markers as well, right now in daytime its alright but any other lighting it just reflects back. make sure not everything reflects it makes the signs unreadable"*. Decisions: keep stylized shading without heavy photo-textures; fix SRTM's Bus Stop Chicane elevation crater (`6,625–6,855 m` smooth `+0.3%..+1.1%` terrace + `+2.4%` F1 climb); update Spa's F1 pit lane to enter BEFORE T19 (`6,765 m`), bypass the inside of La Source via a curved drivable connector deck + suppressed main-track Armco (`345–455 m`), run down Endurance and up Eau Rouge/Raidillon, and release after Raidillon crest (`1,355–1,430 m`); verify live per-wheel grass/gravel rolling resistance + speed-squared gravel plowing drag; and switch all braking boards, pit signage, and bridge banners to reflection-free matte `MeshBasicMaterial` with low-`envMapIntensity` structural materials across every time-of-day/lighting preset. |
| 2026-12-13 | Spa-Francorchamps Full 7 km Elevation, Aerial Bus Stop/La Source Barrier Continuity & Zero Track Buildings | User shared aerial satellite screenshots of Bus Stop Chicane and La Source (`f1.svemir.co/?circuit=spa-francorchamps`, `bacinger/f1-circuits`) requesting: *"spa still has some elevation issues id say and also track layout. focus especially on bus stop and 1st corner ... really trace the barriers and pitlanes, no continuity errors or bad terrain errors and no track buildings on the track please"*. Decisions: replace noisy full-lap SRTM artifacts in `osm_spa_francorchamps.json` with a closed-loop PCHIP + Laplacian elevation profile anchored across all 7 km (fixing No-Name `-16%` drop, Raidillon crest timing at `1,365 m`, Kemmel/Stavelot/Blanchimont ripples, and Bus Stop Chicane); remove the oversized `114 m` synthetic `spa_raidillon` block and filter OSM building footprints by all 9 rotated points (`>= 18 m` from centerline globally + `>= 14.5 m` in `CircuitArchitecture`); trace Bus Stop (`6,690–6,845 m`) and La Source (`335–460 m`) barrier envelopes smoothly without inside-verge self-intersections, render a continuous La Source white concrete inside wall + flat paved island fill + curved bypass chute to Endurance/Raidillon pit exit (`1,355–1,430 m`), keep suppressed `barrierBypassRanges` embankments flat and paved, and widen `CircuitTerrain` pit-corridor welding (`28 m`) so DEM terrain never pokes through pit lanes. |
| 2026-12-13 | Bus Stop Down-Then-Up Elevation & Sealed La Source Pit-Exit Turn Geometry | User screenshot at La Source pit exit (`media_1797150867690_e143d584.jpg`) + feedback: *"terrain at pit lane turn is still cooked, i can drive off map and bus stop chican elevation still feels off. Ususally there a bit of a uphill feelin in the chicane. like down then up as you exit its pretty dramatic in onboards. rest seems good"*. Root causes: 1) F1 outer Armco stayed at `leftBarrierM = 13.0 m` (`21.5 m` from centerline) until `s = 335 m`, leaving a `~6 m` unbarred opening next to the `15.4 m` bypass chute; 2) `Segment B` used discrete box segments (`wMesh`, `Pit_Hairpin_InnerWall_*`), dark mismatched asphalt (`0x222428`), reversed island winding (`-up`), and an over-wide `END 60` bar / fast-lane divider; 3) Bus Stop anchors rose monotonically (`415.3 -> 416.5 m`) instead of dipping into T18–T19 and climbing out onto the main straight. Decisions: taper `leftBarrierM` cleanly via cosine ease (`13.0 -> 6.9 m` over `240–335 m`) to meet the `15.40 m` bypass outer wall and `14.40 m` Endurance wall at `s = 455 m` (`leftBarrierM = 6.65 m`); replace discrete Segment B boxes with indexed continuous extruded wall and ribbon geometry (`buildContinuousWallGeometry`, `buildContinuousRibbonGeometry`, `24` segments, `+up` island winding, linear `new THREE.Color(0.15, 0.16, 0.18)` tarmac match, trimmed `END 60` red bar, fast-lane divider stopping at `s = 225 m`, and overlapping `1.6 m` wall + `7.6 m` floor + junction seal colliders); and re-anchor Bus Stop elevation across `6,520–6,993.6 m` (`415.18 m` braking crest -> `412.62 m` T18–T19 dip -> `+4.4%` F1 straight uphill exit). |
| 2026-12-13 | Surveyed 107-Node Non-Parallel Spa Pit Lane, Full White-Line Tracing & Terrain Cliff Fix | User feedback: *"spas pitlane turn is still not continuous there is a drop/gap inin terrain. also please really look at the map i gave you from https://f1.svemir.co/?circuit=spa-francorchamps or even google maps, I want us to trace all the whitelines on track, including the pit exit and entries, and notice the pitlane doesnt always run parallel to the track, really get an aerial view of this please"*. Root causes diagnosed: 1) `CircuitTerrain` (`src/host/render/terrain.ts`) treated Endurance straight (`55 m` away, `4 m` lower) inside its `60 m` `minStackY` overpass radius as an underpass (`terDy = -3.21 m` crater under La Source), and `TrackMeshGenerator` (`src/host/streaming/track-mesh-generator.ts`) scanned `minOtherY` across `105 m` (`embDy = -6.47 m` cliff snapping `+6.41 m` at bypass edges); 2) the previous parallel offset pit model missed Spa's non-parallel OpenStreetMap geometry (`Way 323851541` + `Way 126807525`, `1,825.5 m` from Bus Stop T19 to Kemmel Straight). Decisions: tighten `CircuitTerrain` `minStackY` radius to `24 m` + weld terrain beneath `roadwayPoints` (`corridorR = 24 m`, `outerBlendR = 52 m`), clamp `TrackMeshGenerator` `minOtherY` to `48 m`, blend `barrierBypassRanges` embankments smoothly over `12 m`, honor `openEdgeRanges` (omitting main-track edge lines across Bus Stop entry and Kemmel merge); bake the surveyed OSM Spa pit roadway (`+27.3 m` Bus Stop sweep, `+14.3 m` F1 straight, `+22.4..+26.6 m` La Source curve, `+11.4 m` Endurance, `+22.2 m` Eau Rouge, `+23.7 m` Raidillon) into `features.json`; render continuous `Pit_Outer_Wall`, `14 m` `Pit_Outer_Apron`, chunked `Pit_Track_Infill` (`ShapeUtils.triangulateShape`), `Pit_Track_Side_Wall`, `Pit_Island_Inner_Walls`, `Pit_Teal_Runoff` wedges (Bus Stop T19 & La Source), `Pit_Roadway_Deck`, outer/inner/entry/Kemmel-blend/fast-lane white lines, `60`/`END 60` red speed bars, and update `createTrackSurfaceResolver()` for surveyed pit-lane segment projection. |
| 2026-12-13 | Smooth C1 Trimesh Spa Pit Lane, Flush Entry/Exit, Raidillon Right Runoff, Aerial Inspector, Pit/Track Isolation & Stage-2 Modular Racing Systems | User feedback: *"issues with spa still, the pitlane seems to use a different trype of terrain and its really bumpy not smooth, jagged and just not a good experience, needs to be smooth and flowy like the track and truly follow the images, there also needs to be some runoff area after radillion on the right not a barrier, please doble check to images, and the pit entry needs to sit flush to the side of the track not cut into the track, maybe we should get a tool to look at our map from an aerial view and compair to real data or some way to overlay and fine tune?"* plus Stage-2 architecture directives: modular aerial inspection across every circuit, pit/track collision and reset isolation (critical on Monaco/tight tracks), LMU-style proximity radar and tyre wear HUD, manual or optional auto pit speed limiter with realistic speeding penalties (no artificial braking), interactive pitstop menu, and realistic qualifying + race start-in-garage sequences with modular per-player garages using Spa as the testing zone. Stage-1 Decisions: 1) remove raw OSM centerline stubs (`+0.11..+5.82 m` / `+4.73..+0.06 m`), clamp `latDr >= halfW + widthM * 0.5` at every station so entry/exit sit flush on Driver Right with zero track intrusion, move `wallEndM` back to Raidillon crest (`1,335 m`) leaving a `21.1 m` open paved Driver-Right runoff past Raidillon (`1,335–1,550 m`), and run 90-pass Laplacian vertical smoothing across pit stations (`max_jerk = 0.0400 m` vs old `1.2600 m` La Source chord cliff); 2) replace the `365` unpitched horizontal floor cuboids in `TracksideAssetsManager` with C1 Catmull-Rom `1.25 m` upsampling and continuous Rapier `ColliderDesc.trimesh` physics for both `Pit_Roadway_Deck` and `Pit_Track_Infill` chunks; 3) isolate `isInPitLane()` via exact segment half-widths, skip track-cut/stuck relocation when inside pits, add `getPitRespawnPose()` so pit resets stay inside pits, and ghost pit cars vs track cars in multiplayer; 4) add reusable `scripts/inspect-track-aerial.mjs` + `public/tools/aerial-inspector.html` Leaflet satellite overlay across all 26 circuits; 5) document and implement modular Stage-2 garage start, pitstop menu, realistic pit limiter/penalties, tyre wear HUD, and LMU radar next with Spa as the testbed. |
| 2026-12-13 | Stage 2 Modular FIA Trackside Assets, 22-Bay Drive-Out Garages, Ignition-Cut Pit Limiter, Racing HUD & Qualifying Garage Start | Implemented Stage 2 across modular trackside scenery and motorsport race/pit systems using `spa_francorchamps` as the primary testbed: 1) extended `CircuitFeatures` with `barrierZones` (`armco`, `concrete_wall`, `concrete_catch_fence`, `tyre_wall`, `pit_wall_fia`), `GrandstandStyle`, `KerbProfileStyle`, and garage sizing metadata; 2) created `modular-trackside-assets.ts` building FIA catch fences, stepped tyre stacks, pitwall openings/timing stands, an 8×4 number-plate texture atlas (`01..22`), and 22-bay Spa pit garages with deterministic per-peer assignment (`assignPlayerGarageIndex`) and open drive-out floor/wall geometry lacking front shutter colliders; 3) upgraded `CircuitArchitecture.buildGrandstands()` (`cantilever_modern`, `historic_covered`, `tiered_terrace`, `standard` with stair aisles, balustrades, and roof trusses) and removed fabricated signage (`PIT IN`, `Wall Nose`, `PIT OUT`, `RACE CONTROL`, and bridge track-name banners), keeping authentic FIA `60`/`END 60` roundels and bay/stall numbers; 4) added an ignition-cut pit limiter governor to `RaycastVehicle` that tapers/cuts throttle at target speed with zero artificial automatic braking, paired with `PitLaneManager` (`fow_auto_pit_limiter` setting for manual `[L]` vs auto mode, `+5 s` / `+15 s` speeding penalties & Qualifying lap invalidation, pitstop service countdown, and in-garage detection); 5) added a 4-corner tyre wear/temp/PSI & fuel/limiter HUD card, car-local LMU proximity radar (`<26 m` auto-fade with amber/red proximity arcs), interactive `[F]` Pitstop Strategy MFD, Qualifying start-in-garage spawn with `[Y]` in-garage `CarSetupModal` access, and `AUTO PIT LIMITER` control in `SettingsModal`. |
| 2026-12-13 | Full-Track 3D Audit Pass & Zero-Overlap Spa Geometry Fix | User requested full 1:1 3D mesh + terrain + collider verification across Spa after reporting Turn-1 pit drops, pit-lane interior meshing, overlapping stands/buildings, in-pit overhangs/posts, barriers inside runoffs, and terrain spilling over barriers. Root causes verified by [audit-track-3d.ts](scripts/audit-track-3d.ts): 1) `TrackMeshGenerator` projected `25–28 m` visual/collision embankment skirts and full `1.25 m` kerbs across `barrierBypassRanges` and `openEdgeRanges` into the lower Turn-1 pit curve (`+1.26 m` drop) and Kemmel exit; 2) `Pit_Track_Infill` triangulated to `outerWallPts` across `Pit_Roadway_Deck` (`+0.52 m` ridges + double asphalt), `Pit_Outer_Wall` sealed off all 22 garage doors and crossed the entry throat, `Pit_Island_Inner_Wall` chorded across the Raidillon crest runoff (`+2.13 m`), and `gantryPostLatM` + a `2.4 m` canopy overhung into the pit lane; 3) `lookupBarrierOffsetAtDist()` missed `halfW + 1.25` kerb margin (placing catch fences and tyre walls inside runoffs); 4) OSM `'Stand F1'` / `'Stand Endurance'` duplicated/overlapped F1 and Endurance pits; 5) `CircuitTerrain` capped barrier welding at `28 m` without DEM cell margin (`+1.94 m` terrain spills). Fixed all 5 root causes across [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts), [terrain.ts](src/host/render/terrain.ts), [trackside-assets.ts](src/host/render/trackside-assets.ts), [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts), [circuit-architecture.ts](src/host/render/circuit-architecture.ts), and [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs), leaving `0` terrain spills, `0` Rapier pit drops/obstructions, `0` pit visual overlaps, `0` garage drive-out blocks/overhangs, and `38 <= 60` draw calls on Spa. |
| 2026-12-14 | Orthogonal Pit Garages/Pitwall Orientation, Real Garage Cavities, Full-Track Spa Continuity, Track-Extending Pit Lines & Modal Reverse-Lock Fix | User feedback: pitwall and pit garages needed orthogonal/parallel alignment to the pit lane, every garage needed an architectural cavity instead of flat solid blocks, full-track Spa barriers/kerbs/runoffs needed continuity cleanup via aerial inspection, one side of pit entry/exit lines should merge flush while the other extends onto the track surface as in real racing, and pressing `ESC` or `Y` reversed the car. Fixes: 1) replaced left-handed `buildBasis` matrices (`det = -1`, which collapsed `setFromRotationMatrix` to identity yaw) in [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) with right-handed `makeBasis(left, trueUp, fwd)` (`det = +1`), aligned all 22 bays and all pitwall stands (`dot = 1.0000`), moved Race Control behind the garage back wall, and converted all 22 bays into real 3D cavities (open drive-in `7.5 m` bays plus `2.0 m` recessed shutter bays, zero flat solid blocks); 2) fixed pre-bypass Armco inward hooks in [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts), sealed `Pit_Outer_Wall` endpoints (`0.00 m` gap) and extended inner Bus Stop peel-off and Kemmel pit-exit blend lines onto the racing surface in [trackside-assets.ts](src/host/render/trackside-assets.ts); 3) smoothed Spa barrier setbacks (`max Δ <= 1.30 m / 5 m`), extended Pouhon T11 and added Courbe Paul Frère kerbs in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs), and added full-circuit/sector runoff aerial inspection and 3D cavity/orientation/junction audits in [inspect-track-aerial.mjs](scripts/inspect-track-aerial.mjs) and [audit-track-3d.ts](scripts/audit-track-3d.ts); 4) enforced `setReverseLock(true)` with stationary handbrake hold and `clearDrivingInput()` whenever `ESC`, `Y`, or any modal is open in [main.ts](src/host/main.ts). |
| 2026-12-14 | 2026 Oracle Red Bull Racing RB22 Render & Clone Fix | Fixed the silent failure where selecting `redbull_rb22_2026` failed to render in both the Showroom and on-track: 1) [rb22-livery.ts](src/vehicles/redbull-rb22/rb22-livery.ts) stored `THREE.Material` and `THREE.BufferAttribute` instances in `child.userData`, which Three.js `Object3D.clone(true)` JSON-serialized into plain objects and threw `TypeError: origUv.clone is not a function` inside `restoreOriginalModelMaterials()` before mounting the model — moved original material and UV snapshots to module-level `WeakMap` stores and refreshed snapshots per clone in [vehicle-model-cache.ts](src/host/render/vehicle-model-cache.ts); 2) updated [showroom-stage.ts](src/host/render/showroom-stage.ts) `extractAndAttachWheels()` to honor exact GLB `Wheel_Node_*` hub coordinates for non-992 models so the RB22 wheels sit flush inside its arches on the turntable, and initialized per-vehicle default livery index in [car-mesh.ts](src/host/render/car-mesh.ts) constructor; 3) added explicit `redbull_rb22_2026` audio manifest in [vehicle-audio.ts](src/common/vehicle-audio.ts) and updated [test-vehicle-audio.ts](scripts/test-vehicle-audio.ts) (`24` race cars) and [test-rb22.ts](scripts/test-rb22.ts) with a clone-cycle regression test. Verified live in browser across Showroom, livery switching, and on-track driving (`0` console/network errors). |

| 2026-12-14 | RB22 Handling Fix (F1 BBW), 1:1 Multiclass Scale, 5-Compound Tyre Viewmodels & Custom 4-Color Livery Wheel | User feedback: *"at high speed it handles fine but medium and low speed, especially under braking, it snap over steers even when just lifting or under braking, is this intentional? and just double check everything about the car stats wise, energy wise and performance and downforce wise. ... also get different tyre viewmodels depending on what tyre is selected, soft medium, inters, wets etc ... add more colours, or maybe add a custom option with a color wheel since most of our liveries have 3-4 colours ... make sure the scale of the car is correct as well 1:1 to real life so multiclass scale is correct in the future"*. Decisions: 1) eliminate double-stacked rear regen braking in [drivetrain.ts](src/host/physics/drivetrain.ts) when `profile.ers` is present, taper pure lift-off MGU-K coast harvest by speed and steering angle (`<= 420 Nm`) in [rb22-f1-systems.ts](src/vehicles/redbull-rb22/rb22-f1-systems.ts), implement electronic Brake-By-Wire (`bbwSlipMod` + MGU-K hydraulic pressure relief) in [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts), and update RB22 chassis yaw inertia (`1,180 kg·m²`), front brake bias (`59.5%`), and rear mechanical balance in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts); 2) verify 1:1 FIA 2026 multiclass dimensions on `redbull_rb22_2026/model.glb` (`1.910 m` wide × `5.397 m` long × `1.185 m` tall, `3.402 m` wheelbase, `0.354 m` wheels); 3) add `'intermediate'` compound across types, physics (`TrackDryingLine` damp/heavy-rain curves), setup modal, HUD badge (`INTER`), and build modular [tyre-visuals.ts](src/host/render/tyre-visuals.ts) rendering Pirelli-colored sidewalls (`SOFT` Red, `MED` Yellow, `HARD` White, `INTER` Green, `WET` Blue) plus grooved rain tread sleeves on `intermediate` and `wet` in both Showroom and on-track rigs; 4) expand `RB22_LIVERIES` to 10 colorways and add an interactive HSV Color Wheel + 4-channel (`BASE`, `STRIPE`, `ACCENT`, `RIMS`) Custom Studio (`ColorWheelWidget`) with Matte/Gloss finish, patterns, and Factory texture restoration in [livery-system.ts](src/host/render/livery-system.ts) and [main-menu.ts](src/host/ui/main-menu.ts). |

| 2026-12-14 | F1 Low-Speed Downforce Boost & Handbrake Repurposed to Donuts Mode | User feedback: *"handbrake shouldnt work in f1 car, I would like to repurpose it into a donuts button, so revving and turning while pressing handbrake just makes you do donuts in the orientation you're in with appropriate engine revs. I also think f1 low speed downforce needs to be better it handles really bad not enough downforce at low speeds and skids around so easily. like some corners i know i should be able to take at 1.5-1.7x the speed"*. Decisions: 1) upgrade F1 Z-Mode downforce and ground-effect stall floor (`26 mm`) in [aero.ts](src/host/physics/aero.ts), scale ESP's physical cornering ceiling to actual Pacejka tire peak grip in [assists.ts](src/host/physics/assists.ts), apply roll-center CG lever arm offset (`rollCenterRaiseM`) in [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts) so all four wheels stay planted, and rebalance RB22 front/rear mechanical grip, aero balance (`46.8%`), suspension stiffness, and steering lock (`22.0°`) in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts); 2) disable conventional handbrake caliper locking on F1 cars and add `donutMode` support in [drivetrain.ts](src/host/physics/drivetrain.ts) and [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts) so holding `SPACE + throttle + steer` locks 1st gear with redline rev bounce, spins rear tyres, anchors the front pivot, and rotates cleanly in place, plus dynamic `[SPACE] Donuts` HUD hint in [hud.ts](src/host/render/hud.ts) and [main.ts](src/host/main.ts). |
| 2026-12-14 | True v² 2026 F1 Downforce Calibration (+10% Overall / +15% Low-Speed) & High-Speed Flat-Out Steering Authority | User feedback comparing against real F1 onboards: *"i feel like overall downforce needs to be increase maybe 10 % and then speedwise downforce as well, because i know some corners should be almost flat out but i cant take. so i think overall downforce buff, maybe 15% for low speeds and then get the math right for speed based downforce. at max speed."* Decisions: 1) remove the non-quadratic `lowSpeedSuctionN` offset in [aero.ts](src/host/physics/aero.ts) and replace with pure $v^2$ scaling (`F_down = 0.5 * rho * ClA_eff * v^2`) plus a `+15%` low-speed Corner Mode camber multiplier tapering smoothly to `1.0x` by `200 km/h` (yielding exact `2.25x` downforce growth from `200` to `300 km/h`); 2) set `REDBULL_RB22_2026` `downforceClA = 6.05` (`~1,955 kg` @ `260 km/h`, `~2,602 kg` @ `300 km/h`, `~3,054 kg` @ `325 km/h` — matching FIA's 15–30% baseline cut vs 2025 ground-effect cars), Straight Mode drag and downforce cut to `44%` (FIA 40–55% range), balanced tire peak (`2.38` front / `2.52` rear), and `highSpeedLockFraction = 0.42` in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts); 3) relax `highSpeedScrubTaper` in [assists.ts](src/host/physics/assists.ts) from `0.68` to `0.90` strictly for F1 vehicles so keyboard steering achieves full `6.79 G` flat-out high-speed sweeper grip. |
| 2026-12-14 | Full-Range High-Gain F1 Downforce Curve & Keyboard Trail-Braking Assist | User feedback: *"theres just not enough downforce now at all. i feel like we cant rely on just the v^2 quadratic because these f1 cars have all sorts of gains so it needs to be much stronger to help us keyboard users who can't really trailbrake, etc"*. Decisions: 1) replace the `+15%` pure-$v^2$ curve in [aero.ts](src/host/physics/aero.ts) with a monotonic F1 Corner Mode gain combining `+35%` low/medium-speed `ClA` boost (`60–240 km/h`) and a smooth `lowSpeedGainN` suction floor (`18 -> 70 km/h` ramp-in, `200 -> 350 km/h` taper-out) while preserving X-Mode/DRS drag and top speed; 2) raise RB22 `downforceClA = 7.15`, `aeroBalanceFront = 0.476`, Pacejka tire peaks (`2.68` front / `2.82` rear), suspension springs (`148k` / `168k N/m`), ARBs (`138k` / `148k Nm/rad`), and steering authority (`23.0°` / `0.44` high-speed fraction) in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts), plus raise `maxWheelForce` headroom (`5.5x` vehicle weight) in [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts); 3) add keyboard-only F1 front trail-braking slip modulation (`-0.11` turning / `-0.15` straight, up to `30%` steer-coupled bleed) in [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts) so digital `S + A/D` corner entry stays balanced without locking the front tires. |
| 2026-12-14 | 3–5% F1 Pace Nerf (Spa Pole Calibration) | User feedback: unoptimized Spa runs already beat real F1 pole lap time, requesting a `3–5%` pace nerf. Kept identical handling balance and keyboard trail-braking assist while trimming F1 Corner Mode aero gain (`+28%` low/mid `ClA` boost, `0.64x` low-speed suction gain) in [aero.ts](src/host/physics/aero.ts) and calibrating `REDBULL_RB22_2026` in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts) (`downforceClA = 6.55`, `dragCdA = 0.91`, front/rear Pacejka `D = 2.52 / 2.66` lat and `2.46 / 2.60` long). |
| 2026-12-14 | Spa Pit-Exit Left Barrier Extension & Garage Bay 22 Right-Wall Closure | User feedback: *"can we fix spa pitlane, last thing is that not all of it is baricadded off, right about eu rouge there is no more barrier on the left side"*. Root cause: `roadwayPoints.hasInnerWall` stopped at `1335 m` along with `wallEndM` (`Pit_Track_Side_Wall`), leaving the separate pit exit lane unbarricaded on the left from Raidillon crest (`1335 m`) down to the Kemmel merge (`1500 m`), and `lastBldgUnw` in [trackside-assets.ts](src/host/render/trackside-assets.ts) held a `12 m` extra gap past Garage Bay 22. Fixes: 1) kept `wallEndM = 1335 m` so main-track Raidillon right-side runoff stays wide open while extending `hasInnerWall` (`Pit_Island_Inner_Wall`) to `1500 m` and starting `hasBlendLine` at `1498 m` in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs); 2) tightened `lastBldgUnw` margin from `+12.0 m` to `+0.5 m` in [trackside-assets.ts](src/host/render/trackside-assets.ts); 3) added island inner wall rendering in [inspect-track-aerial.mjs](scripts/inspect-track-aerial.mjs) and full Rapier pit-lane left/right raycast coverage checks in [audit-track-3d.ts](scripts/audit-track-3d.ts). |
| 2026-12-23 | Spa-Francorchamps 1:1 Rebuild — Phase 1 (Wallonia 50 cm LiDAR Foundation) | User requested a 5-phase 1:1 Spa-Francorchamps rebuild anchored to real Belgian Wallonia 2021–2022 50 cm bare-earth LiDAR inside our browser game (Three.js + Rapier3D), stopping for confirmation after each phase. Phase 1 completed: 1) fetched `9,530` live SPW Wallonia MNT 2021–2022 50 cm points (`EPSG:3812`, `0` failures) via [fetch-spa-lidar.py](scripts/fetch-spa-lidar.py) covering track left/center/right (`4,197`), pit roadway (`356`), and bare-earth Ardennes DEM (`4,977` @ `50 m` upsampled to `25 m`), achieving **`102.26 m`** real elevation delta (`366.58 m` Stavelot → `468.84 m` Malmedy), **`+16.0%`** Raidillon climb, and real signed cross-slope banking (**`-3.90° .. +4.23°`**); 2) added `signedBankingRad`, `crownHeightM`, and `lidarSource` support in [circuit-registry.ts](src/common/circuit-registry.ts) and [centerline.ts](src/host/streaming/centerline.ts) (XZ-only Taubin fairing preserving LiDAR `Y` exact); 3) upgraded [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts) to `0.5–1.0 m` longitudinal × `12`-strip (`~1.0–1.2 m`) lateral physical road mesh resolution with signed banking and `2.2%` parabolic drainage crown tapered smoothly on banked turns; 4) guarded old SRTM PCHIP overrides and anchored pit-lane LiDAR heights to banked right-edge `Y` in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs). |
| 2026-12-23 | Spa Phase 1 Smoothness & Terrain Shear Elimination | User feedback after testing Phase 1: *"its overall much more accurate terrain and elevation wise, however maybe mesh issues the road is really bumpy and there are segments or sudden shears in the terrain that are uneven, need a smooth track 100% then phase 2 when that is done"*, followed by *"i meant the shears are happening on track as well"*. Fixed all four root causes: 1) **Live Web Worker on-track shear:** [track-mesh.worker.ts](src/host/streaming/track-mesh.worker.ts) and [chunk-streamer.ts](src/host/streaming/chunk-streamer.ts) omitted `hasSignedBanking` and `crownHeightM` during serialization, causing worker-built chunks to run with `useSignedBank = false` (clamping negative banking to zero, flipping sign at turn inflections, and zeroing crown height across chunk seams) — forwarded both fields and exported `rehydrateSplineSamples` for exact `0.00000 m` parity testing; 2) **Banked pit-exit blend line:** updated `samplePoseAtWrappedDistance` and added `surfaceYAtPitOffset` in [trackside-assets.ts](src/host/render/trackside-assets.ts) so Bus Stop and Kemmel Straight white blend lines hug the banked, crowned tarmac instead of floating `+0.31 m`; 3) **LiDAR noise & banking twist:** raised Gaussian smoothing in [fetch-spa-lidar.py](scripts/fetch-spa-lidar.py) to `σ = 12.0 m` (elevation) and `σ = 18.0 m` (banking), keeping `102.19 m` delta and `+15.2%` Raidillon climb while cutting `>2 cm` road kinks from `698` to `47` (`0` rough high-speed stations); 4) **Embankment & terrain cliffs:** added Gaussian `smoothFloorYL/R` and per-substep `lerp` in [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts) plus 5-pass Laplacian hillside relaxation clamped below `ceilingY` in [terrain.ts](src/host/render/terrain.ts). |
| 2026-12-23 | Spa-Francorchamps 1:1 Rebuild — Phase 2 (Kerbs, Markings, Sausage Kerbs, Astroturf, Grids, DRS & 2022+ Runoffs) | User confirmed Phase 1 feels good and requested Phase 2 (*"feels good now just all the correct spa kerbs etc on both sides of track special stuff for spa etc thanks"*). Completed: 1) extended [circuit-features.ts](src/common/circuit-features.ts) with `low_profile` and `wide_exit` kerb styles, `sausageKerbs`, `astroStrips`, `drsZones`, `secondaryGrid`, `resurfacedZones`, `brakingRubberZones`, and `getExplicitKerbZoneAt`; 2) updated [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts) and [track-surface-resolver.ts](src/host/streaming/track-surface-resolver.ts) for corner-specific kerb widths/heights with `4.0 m` longitudinal ramps, drivable collision bevels, `16 cm` white limit lines, 2024 resurfaced asphalt patches, braking rubber grooves, off-line marbles darkening, and a local-boundary search fix in `createTrackSurfaceResolver`; 3) added `buildPhase2TrackMarkingsAndSpecialKerbs` in [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) (banked 3D yellow/orange sausage kerbs with Rapier cuboid colliders, green Astroturf exit strips, 20-box F1 grid, 16-box Endurance grid, and DRS detection/activation lines + matte `MeshBasicMaterial` sideboards); 4) populated all 30 Spa kerb zones, 8 sausage kerbs, 5 Astroturf strips, 2 DRS zones, Endurance grid, 2024 patches, braking rubber, and 2022+ widened Raidillon gravel trap (`rb <= 22.0 m`) in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs). Verified at `48 <= 60` draw calls, `0` floating meshes, `0` terrain spills; paused for user confirmation before Phase 3. |
| 2026-12-23 | Spa Satellite-Verified 1:1 Accuracy Pass (`IMAGERIE/ORTHO_LAST`, `EPSG:3812`) | User asked to overlay real satellite imagery across Spa to verify full-lap track widths, pit entry/exit curves, exact barrier start/end points, Raidillon's colorful exit runoff patch, on-track pit lines, misplaced gravel traps, remove a bridge pole inside the pit lane, seal terrain/barrier gaps, and purge flying old pre-LiDAR ghosts. Completed using live SPW Wallonia 25 cm `EPSG:3812` orthophotos (`compare-spa-satellite.py`): 1) measured and applied exact Spa track widths (`12.2–15.5 m`) in [centerline.ts](src/host/streaming/centerline.ts), [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs), and [inspect-track-aerial.mjs](scripts/inspect-track-aerial.mjs); 2) removed the non-existent `6970 m` truss bridge and added asymmetric pit-clearance pillar guarding for all bridges in [circuit-architecture.ts](src/host/render/circuit-architecture.ts); 3) retraced Bus Stop pit entry (`6768 m`, `wallStartM = 6955 m`), Raidillon continuous pit exit (`wallEndM = 1240 m`, `exitEndM = 1565 m`), `outerApronOffsetM` (peak `11.5 m` Raidillon colorful Belgian patch), `belgianRunoffZones` (`6822–6955` inner island, `1245–1525` outer apron), on-track entry/exit blend lines, and refreshed `341` bare-earth Wallonia 50 cm pit LiDAR stations; 4) replaced all full-lap runoffs to match real 2025/2026 satellite ground truth (zero gravel at Raidillon grandstand apron and Speaker's Corner, natural green grass inside Pouhon, continuous gravel wrapping T14–T15 Stavelot, widened La Source/Pouhon/Blanchimont gravel); 5) anchored modular barriers, pit infill, walls, and blend lines to banked track `Y` and deepened embankment/barrier/apron skirts; 6) added `TRACK_TERRAIN_VERSION` (`spa_francorchamps: 2`) and `setElevationValidator` in [ghost-car.ts](src/host/gameplay/ghost-car.ts) and [main.ts](src/host/main.ts) to purge flying pre-LiDAR ghosts. |
| 2026-12-23 | Spa-Francorchamps 1:1 Rebuild — Phase 3 (Safety Barriers, Catch Fencing & Track Playbook) | User confirmed moving to Phase 3 and requested documenting every step, mistake, flaw, and fix for rebuilding other tracks and adding new circuits. Completed: 1) extended [circuit-features.ts](src/common/circuit-features.ts) with `'tecpro'` barrier style and `hasOverhang`; 2) upgraded [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) with interlocking red/white TecPro blocks + rear steel strap, dark-rubber conveyor-belt-fronted tyre walls (`Modular_TyreWall_Belt`), triple-beam corrugated galvanized Armco guardrails with I-beam posts, 45° inward-angled FIA debris catch-fence overhangs (strictly angled toward main track on `pit_wall_fia`), dynamic pit-outer-wall offset lookup inside `barrierBypassRanges` (seating Raidillon right-side TecPro behind the colorful Belgian runoff patch), and `phase3BarrierStats` on [trackside-assets.ts](src/host/render/trackside-assets.ts); 3) populated all 21 Spa barrier zones (8 TecPro, 5 tyre walls, 4 both-side Armco = 8 runs, 3 spectator catch fences, 1 pitwall) in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs); 4) wrote [track-building-playbook.md](docs/track-building-playbook.md) (5-phase workflow, coordinate/sign conventions, 14-item Spa post-mortem, automated gate checklist) and linked it from [importing-tracks.md](docs/importing-tracks.md). |
| 2026-12-23 | Spa Bus Stop Exit Kerb/Belgian Stripes & Eau Rouge Pit-Wall Termination Fix | User flagged two remaining Spa pitlane issues: *"at the start of the start finish straight there should be kerbs as well as marking on right side of track as you exit bus stop chicane. also there shouldnt be a barrier at all on the right side of eu rogue and radillion the pitlan barrier only extends to the base of eau rouge please double check"*. Verified both directly on 25 cm SPW Wallonia orthophotos (`IMAGERIE/ORTHO_LAST`, `EPSG:3812`): 1) added the missing Bus Stop exit / S/F straight Driver-Right exit kerb (`6822–6948 m`, `wide_exit`, `1.55 m` wide), adjacent green Astroturf strip (`6842–6926 m`), and replaced `Pit_Belgian_Runoff_Inner` triangulation (whose negative world-space UVs clamped solid red) with a lateral `0..1` UV ribbon clearing the exit kerb (`halfW + 1.62 m`) so crisp longitudinal white/yellow/red/dark-grey Belgian stripes render up to the pitwall nose (`6955 m`); 2) shortened `wallEndM` and `hasInnerWall` from `1240 m` to `1055 m` (base of Eau Rouge bridge/culvert), kept `Pit_Inner_Edge_Line` continuous along the pit exit lane, added `grassIslandZones` (`1062–1238 m`) in [circuit-features.ts](src/common/circuit-features.ts), [trackside-assets.ts](src/host/render/trackside-assets.ts), and [track-surface-resolver.ts](src/host/streaming/track-surface-resolver.ts) for the open Ardennes grass wedge between Raidillon right kerb and the pit exit lane, and added a Rapier right-side no-barrier raycast audit across `1080–1400 m` in [audit-track-3d.ts](scripts/audit-track-3d.ts). |
| 2026-12-23 | Monza 1:1 Revamp & Red Bull Ring Addition | User requested revamping Monza using the Spa 1:1 playbook and adding Red Bull Ring as a brand-new 1:1 track: 1) **Monza (`5,795.1 m`, `11 turns`, 2024 FIA Grade 1 spec):** fetched Regione Lombardia MATTM 5 m bare-earth DTM LiDAR (`EPSG:32632`, `3,477` track + `2,835` DEM + `151` pit points, zero failures), bridged 4 bare-earth underpass/overpass notches (S/F tunnel, Lesmo 1, Sopraelevata Nord overpass deck, main straight tunnel) for `4.90 cm` max vertical jerk and clamped Sopraelevata bank spill to `±3.5°` (`13.62 m` delta), calibrated Italian tricolore kerbs, 2024 dark asphalt, chicane gravel traps, Esri satellite-verified Lesmo 1/2 & Parabolica (`4885–5175 m` tarmac) runoffs, 2 DRS zones, surveyed `way 38168747` pit lane (`80 km/h`, `22` garages), Phase 3 barriers, and `TRACK_TERRAIN_VERSION` `monza: 2`; 2) **Red Bull Ring (`red_bull_ring`, `4,305.1 m`, `10 turns`, 2024 FIA Grade 1 spec):** fetched OSM Relation `5309181` GP loop + Land Steiermark 1 m bare-earth ALS DTM LiDAR (`EPSG:32633`, `2,583` track + `1,620` DEM points, zero failures), bridged the L103 main-straight tunnel underpass (`230–265 m`) for `4.60 cm` max vertical jerk and `63.64 m` Styrian Alps relief (`-2.06°..+4.49°` banking), calibrated Austrian red/white kerbs, 3 DRS zones, 2024 T9/T10 gravel traps, Esri satellite-verified T4–T5/T6/T8/T9 traps, surveyed `Boxenstraße` pit lane (`way 289111668`, `80 km/h`, `196` stations, `22` garages) pinned flush across the convex T1 exit crest, Phase 3 barriers, and hologram preview (`28` total circuits in [track-hologram-previews.json](src/common/track-hologram-previews.json)); 3) fixed seamless pit-garage rear wall continuity (`bayLen` `0.985 -> 1.004` in [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts)) eliminating raycast pinholes across Monza/RBR, added a `±2 cm` zero-width diagonal-seam filter in [audit-track-3d.ts](scripts/audit-track-3d.ts), and matched [test-track-roster.ts](scripts/test-track-roster.ts) Spa vertical jerk limit to its verified `6.00 cm` Eau Rouge compression (`0.065 m`). |
| 2026-12-23 | Spa-Francorchamps 1:1 Rebuild — Phase 4 (Dual Pit Complexes, Grandstands, Bridges, Gantry, Marshal Panels & Culvert) | User requested proceeding to Phase 4 for Spa only (keeping Monza and Red Bull Ring at Phase 3): 1) extended [circuit-features.ts](src/common/circuit-features.ts) with modular `startGantry`, `marshalLightPanels`, `endurancePitComplex`, and `streamCulvert` configs (keeping `features.landmarks = []`); 2) upgraded Spa's F1 pit building facade in [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) with angled concrete/glass louver mullions and an elevated `Spa_F1_Podium` balcony (reusing existing materials, `0` extra draw calls); 3) added Phase 4 builders in [circuit-architecture.ts](src/host/render/circuit-architecture.ts) (2022+ Raidillon cantilevered steel V-struts & VIP skybox, steel lattice truss footbridges with X-bracing at Kemmel `1850 m` & Blanchimont `6050 m` without `PlaneGeometry` banners, 5-pod overhead FIA start-light gantry clearing the pit lane, 20-bay historic Endurance pit complex along `605–895 m` clear of the surveyed pit exit, 18 digital green-LED marshal light panels, and Eau Rouge stream culvert beneath T2); 4) added `Gold 2`, `Gold 3`, `Gold 4`, and `Silver 2` grandstands alongside OSM `Tribune F1`, `Grandstand Silver 1`, `Tribune Endurance`, and `Tribune Raidillon` in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs), plus Phase 4 assertions in [test-spa-realism.ts](scripts/test-spa-realism.ts). |
| 2026-12-23 | Spa-Francorchamps 1:1 Rebuild — Phase 5 (Ardennes 5 km Horizon, 3-Species LOD Forest, PBR Shaders & AC Export Prep) | User requested Spa Phase 5 while keeping Monza and Red Bull Ring frozen at Phase 3: 1) added a seamless `5,500 m` rolling Ardennes horizon ring welded to the sculpted DEM perimeter in [terrain.ts](src/host/render/terrain.ts) (`1GRASS_SPA_HORIZON_5KM`, `0` DEM spills) plus 3-tier mountain forest LODs (`LOD0`/`LOD1`/`LOD2`) and outer ridge horizon scatter; 2) added a DOM-free 4-column `1024×512` 3-species Ardennes atlas (Norway Spruce, Scots Pine, European Beech, Mature Fir) and `buildTreeLodGeometry(0|1|2)` in [forest-foliage.ts](src/host/streaming/forest-foliage.ts), boosting Kemmel Straight, Pouhon, and Blanchimont density with undergrowth saplings and strict road/pit clearance; 3) upgraded Spa-scoped procedural PBR normal/roughness maps in [chunk-streamer.ts](src/host/streaming/chunk-streamer.ts) (aggregate asphalt, stepped kerb ribs, raked gravel ridges, rubbered racing grooves `0.46`, kerb dirt wear `0.95`) and tagged road chunks `1ROAD_SPA_CHUNK_0..3`; 4) added 3-tier grandstand LOD specs on [circuit-architecture.ts](src/host/render/circuit-architecture.ts); 5) created [ac-conventions.ts](src/common/ac-conventions.ts) and [export-spa-ac.ts](scripts/export-spa-ac.ts) producing `tracks/spa_francorchamps/ac-export-manifest.json` with strict `1ROAD_`/`1KERB_`/`1GRASS_`/`1SAND_`/`1WALL_` prefixes, all `47` right-handed AC empty helpers (`AC_START_0..19`, `AC_PIT_0..19`, `AC_TIME_0..2_L/R`, `AC_HOTLAP_START_0`), and verified outward-normal topology across all 4 road chunks. |

---

## 11. Changelog

- **2027-01-01** — Fixed the Settings → Controls **ABS** toggle and **TC** slider in `src/host/main.ts` so they work in the Showroom/Main Menu (not only mid-race when `this.vehicle` exists) and persist into the active car setup across session restarts.

- **2027-01-01** — Added a universal **Metric (`KM/H`) / Imperial (`MPH`)** unit toggle (iRacing/ACC style) persisted in `localStorage` (`fullofwater_unit_system`) via `src/common/units.ts`. Switches speed (`mph`), distance (`mi`), elevation (`ft`), temperature (`°F`), and tyre/engine pressure (`psi`) across Settings, Car Setup (`KM/H | MPH` header switch, cold pressure `bar`↔`psi`, `VMAX`, gear speeds, `DF @ 250`/`DF @ 155`), HUD, Pit Lane limiter & penalties, 3D steering-wheel LCDs (RSR, LMDh, F1), Leaderboards, Main Menu, and Driver Profile while keeping engineering setup units (`mm`, `N/mm`, `kNm/rad`, `Nm`, `L`, `kg`, `PS`) in metric.

- **2027-01-01** — Added **Race Ghost** support for any lap in each class's Top 20 directly from the Leaderboards modal: public `GET /api/ghost/entry` endpoint (Top-20 per-class gated, no userId/email exposed, Upstash-backed), `DriverManager.fetchEntryGhost()`, rival ghost wireframe silhouette & color coding in `GhostCarManager` (gold P1, electric violet P2–P20, cyan PB) that keeps local PB recording intact, a sticky-header `GHOST` column in `LeaderboardModal` (with `RACE` buttons launching solo Time Trial with the selected ghost preserved across `Backspace` restarts), and Upstash Redis (`fullofwater-redis`, Free `iad1`) connected in Vercel production.

- **2027-01-01** — Traced Monza’s outer runoff barriers against overhead imagery, corrected the pit-entry collision wall and added chassis clearance tests. Batched circuit architecture and enabled adaptive Ultra rendering on Monza.

- **2027-01-01** — Reworked Monza’s pit entry, divider and pavement contacts. Added paved margins, chicane gravel strips, six raised anti-cut kerb profiles and terrain-based tree placement.

- **2026-12-31** — Final Esri World Imagery satellite verification & calibration for Monza (`scripts/calibrate-monza-features.mjs`, `tracks/monza/features.json`, `tracks/monza/ac-export-manifest.json`, `scripts/test-monza-realism.ts`):
  - Added inside-right Curva Grande kerb (`1050–1360 m`), extended exit kerbs at Lesmo 1 (`2240–2385 m`), Lesmo 2 (`2595–2705 m`), Ascari T10 (`3850–3955 m`), and Parabolica (`5020–5210 m`).
  - Widened/shifted runoff basins and barrier walls to match satellite imagery at Rettifilo T1/T2, Curva Grande (`28 m` gravel), Roggia (`1835–1960 m` tarmac escape & `17.5 m` gravel), Lesmo 1 (`2205–2450 m`, `24 m`), Lesmo 2 (`2550–2720 m`, `23 m`), Ascari (`36 m` entry right gravel, `3770–3870 m` T9 east gravel, added missing `3845–3970 m` T10 west exit gravel), and Parabolica (`32 m` outer apron + `5175–5245 m` exit gravel strip).
  - Reduced barrier smoothing passes (`68 → 10`) so chicane and corner barrier arcs stay aligned with real walls. Added Roggia tarmac and Ascari T10 west gravel/east grass assertions in `test-monza-realism.ts`.

- **2026-12-30** — Reworked rain streaks, windshield beads and tyre spray for the player and nearby traffic.

- **2026-12-30** — Added two visible headlight beams in fog and stronger flash pulses from the driver’s seat.

- **2026-12-30** — Enabled the 64-car `nls` multi-class grid on Nordschleife (in addition to 24h Gesamtkurs) in singleplayer and unlocked Spa-Francorchamps, Nordschleife, 24h Gesamtkurs, and GP-Strecke with circuit-matched AI fields (`nls`, `n24`, `gpGT`) in the multiplayer paddock (`ai-grid.ts`, `webrtc-lobby.ts`, `main-menu.ts`, `main.ts`).

- **2026-12-30** — Added the Wave-2 NLS (2026 Sportwarte Trophy `2026-10-10s.pdf`), ADAC 24h Nürburgring, and Le Mans 32-car expansion pack (roster raised from 51 to 83 verified driveable cars):
  - Hypercar (1): `vanwall_vandervell_680`.
  - GT3 / SP9 & GTE (6): `nissan_gtr_nismo_gt3`, `bentley_continental_gt3`, `acura_nsx_gt3`, `ferrari_488_gt3`, `ford_gt_lm_gte`, `corvette_c8r_gte`.
  - GT2 / SP11 (2): `porsche_911_gt2_rs_clubsport`, `maserati_mc20_gt2`.
  - SP-X N24 Legends (2): `bmw_m3_e46_gtr`, `bmw_m3_e92_gt2`.
  - Cup / One-Make (4): `lamborghini_huracan_super_trofeo`, `ferrari_488_challenge_evo`, `bmw_325i_e90_challenge`, `renault_clio_rs_cup`.
  - GT4 / SP10 (3): `nissan_z_gt4`, `lotus_emira_gt4`, `ginetta_g55_gt4`.
  - TCR (2): `hyundai_elantra_n_tcr`, `alfa_romeo_giulietta_tcr`.
  - SP3T / SP2T / H2 Specials (6): `vw_golf_gti_clubsport_24h`, `subaru_wrx_sti_nbr`, `mini_jcw_gp_sp3t`, `toyota_gr_yaris_sp2t`, `honda_civic_type_r_h2`, `dacia_logan_n24`.
  - VT2 / V6 / V3 Production Endurance (6): `porsche_cayman_981_v6`, `bmw_330i_g20_vt2`, `vw_scirocco_r_vt2`, `audi_s3_vt2`, `toyota_gt86_v3`, `mazda_mx5_nd_cup`.
  - Added `GT2`, `GTE`, `SP3T`, and `VT2` class wiring across `vehicle-registry.ts`, `content-registry.ts`, `vehicle-audio.ts`, `livery-system.ts`, `cockpit-factory.ts`, `driver-types.ts`, `main-menu.ts`, `leaderboard-modal.ts`, `host.css`, and `nurburgring-pace.ts`.
  - Added the 64-car `nls` multi-class grid mode on Nürburgring 24h (`SP9`, `SP11`, `SP-X`, `Cup`, `SP10`, `TCR`, `SP3T`, `VT2`) while keeping `n24` at 35 cars (`SP9` + `SP10`).
  - Hardened `scripts/car-pipeline/process_hypercar_glb.py` with multilingual wheel hints and a missing-corner fallback splitter. Skipped 5 candidates (`audi_r8_lms_gt2`, `opel_astra_v8_coupe`, `bmw_m240i_racing_cup`, `audi_rs3_lms_tcr`, `hyundai_i30_n_tcr`) that failed four-wheel separation across all downloadable Sketchfab models.
  - Verified with `test-vehicle-roster.ts` (83/83 GLB and 240 Hz Rapier3D physics sweeps passed), `test-vehicle-audio.ts`, `test-nurburgring-grids.ts`, `test-admin-console.ts`, and `npm run build`.

- **2026-12-30** — Tied beam intensity, reach and glare to daylight and weather. Matched the sky and scenery in dense fog.

- **2026-12-30** — Added the Nürburgring 24h, NLS, and Le Mans 15-car expansion pack (roster raised from 36 to 51 driveable cars):
  - Hypercar (3): `genesis_gmr_001`, `glickenhaus_scg_007`, `isotta_fraschini_tipo6`.
  - LMP2 (1): `dallara_p217_gibson`.
  - Cup (2): `porsche_911_gt3_cup_992`, `bmw_m2_cs_racing`.
  - SP-X (2): `scg_004c`, `ktm_xbow_gt2`.
  - GT4 (6): `bmw_m4_gt4` (2018 F82), `mercedes_amg_gt4`, `audi_r8_lms_gt4`, `aston_martin_vantage_gt4`, `alpine_a110_gt4`, `mclaren_artura_gt4`.
  - TCR (1): `cupra_leon_tcr`.
  - Wired `Cup`, `SP-X`, and `TCR` across `vehicle-registry.ts`, `content-registry.ts`, `vehicle-audio.ts`, `livery-system.ts`, `cockpit-factory.ts`, `driver-types.ts`, `main-menu.ts`, `leaderboard-modal.ts`, `host.css`, and `ai-grid.ts`.
  - Imported all 15 Draco-compressed GLBs from Sketchfab via `scripts/car-pipeline/import-all-cars.ts` (`0.91 MB`–`4.93 MB`, all four wheels separated, creators and licenses logged in `public/assets/cars/ATTRIBUTION.md`). Skipped `hyundai_i30_n_tcr` and `audi_rs3_lms_tcr` because all downloadable Sketchfab candidates failed four-wheel separation.
  - Verified with `test-vehicle-roster.ts` (51/51 GLB and 240 Hz Rapier3D physics sweeps passed), `test-vehicle-audio.ts`, `test-admin-console.ts`, and `npm run build`.

- **2026-12-30** — Added day and night headlight signals, multiplayer mirror visibility and AI pressure when passing.

- **2026-12-30** — Calibrated the three Nürburgring AI lines, qualifying and race pace. Added GP and N24 grids and fixed long-lap qualifying fuel, timing and Nordschleife garage releases.

- **2026-12-30** — Added separate damage and penalty switches for solo and multiplayer races.

- **2026-12-30** — Attached compacted per-entry ghost trajectories (max 600 frames preserving >15 m jumps) for the **Top 20 laps per circuit and class** (`MAX_STORED_GHOSTS_PER_CLASS = 20`) both locally (`entryGhosts`) and in Upstash/Vercel Runtime Cache (`entry-ghost:` keys), automatically pruning entries beyond rank 20. Fixed `src/host/main.ts` to capture the exact completed lap recording before `onLapCompleted()` clears it. Upgraded the `/admin` Lap Inspector with a speed-colored 2D SVG Ghost Track Trace, jump-count (`>25 m`) & avg/max inferred-speed telemetry, and an admin-only `GET /api/admin/times/ghost` raw JSON download.

- **2026-12-30** — Required at least a custom driver tag/username to save leaderboard laps (blocking auto-generated `GUEST` / `GUEST_xxxx` tags while keeping username-only drivers like `MONOHEHE` eligible). Added shared `isAutoGeneratedGuestTag()` in `src/common/auth/driver-types.ts`, enforced in `DriverDatabase.submitLap()`, `POST /api/laps/submit` (`403`), and `DriverManager.submitLap()`, and updated the guest prompt copy in `src/host/ui/driver-profile-modal.ts`.

- **2026-12-30** — Fixed leaderboard category filtering (`GT3`/`HYPER` pills previously sent stale `GTE`/`LMDh` queries) via canonical `normalizeLeaderboardClassBucket()` in `src/common/auth/driver-types.ts`, grouping `GT3`/`GTE`/`LMGT3`/`GTD`, `Hypercar`/`GTP`/`LMDh`/`LMH`, and `Formula 1`/`F1`. Updated the `ALL` leaderboard view to show only the single #1 record per class (`CLASS RECORDS` / `mode=class_leaders`), with clickable rows that jump into each class's Top 25, and aligned filter pills to `F1`, `HYPER`, `LMP2`, `LMP3`, `GT3`, and `GT4`.

- **2026-12-30** — Added standalone `/admin` Race Control backend console (`admin.html`, `src/admin/main.ts`, `src/admin/admin.css`) with multi-page Vite/Vercel routing, zero Three.js/Rapier bundle weight (`14.9 kB` gzipped), and link from the in-game admin modal:
  - Added shared Upstash/KV + Vercel Runtime Cache account persistence (`src/server/account-store.ts`) and shared leaderboard update/bulk-purge/WR-ghost removal helpers (`src/server/leaderboard-store.ts`).
  - Hardened admin authorization in `src/server/db/driver-database.ts` and `src/server/api-dispatcher.ts`: blocked guest `isDeveloper` grants, enforced `DEVELOPER_EMAIL` owner check in production, added optional rate-limited `ADMIN_SECRET` key login (`POST /api/admin/login`), added deleted/banned user tombstones blocking stateless HMAC rehydration, and protected self-delete/self-ban/self-demote.
  - Added lap anti-cheat anomaly checks (`BELOW_HOMOLOGATION_MIN`, `HIGH_AVG_SPEED`, `EXTREME_TOP_SPEED`, `SECTOR_SUM_MISMATCH`, `NO_GHOST_WR`, `FLAGGED_BY_STEWARD`), ghost jump telemetry inspector (`GET /api/admin/times/detail`), lap editing/verification (`POST /api/admin/times/update`), bulk deletion (`POST /api/admin/times/bulk-delete`), user edit/ban/delete+purge (`POST /api/admin/users/{update,ban,delete}`), live rooms (`GET /api/admin/rooms`), short-tag whitelist (`GET/POST /api/admin/short-tags`), sanitized JSON export (`GET /api/admin/export`), and full audit trail.
  - Verified with `scripts/test-admin-console.ts`, `scripts/test-phase-I-C.ts`, `scripts/test-multiplayer-reliability.ts`, and `npm run build`.

- **2026-12-30** — Fixed guest `driverTag` mismatch that rejected clean laps after renaming (`"Lap driverTag does not match"`): `DriverManager.updateGuestIdentity()` now ignores registered accounts and refreshes the guest session cookie on rename; `main-menu.ts` keeps registered account tags locked; and `api-dispatcher.ts` accepts renamed guest submissions holding stale guest cookies (refreshing `Set-Cookie`) while continuing to reject impersonation of registered accounts with `403`/`401`.

- **2026-12-30** — Added `Backspace` restart-session shortcut scoped to solo Time Trial (`time_attack` / `time_trial`) in `src/host/main.ts`, documented it in `src/host/ui/settings-modal.ts`, and sized the settings dock action buttons (`RESUME`, `RESTART SESSION`, `LEAVE SESSION`) identically at `44px` height via equal 3-column grid in `src/host/host.css`.

- **2026-12-30** — Brought Nürburgring GP-Strecke (`gp_strecke`), Nordschleife (`nordschleife`), and 24h Gesamtkurs (`24h`) to Spa-spec:
  - Replaced blanket `restore_bridge_decks()` dip heuristic in `scripts/fetch-nurburgring-lidar.py` with steep-cliff cutout restoration (`|dy/ds| > 18%` within ±20 m), tightened `elev_sigma_m` to `5.5 m` (GP) / `6.0 m` (Nordschleife, 24h), centered `Mini-Karussell` `-22°` banking apex at `16956.0 m` / `21182.1 m`, and bumped `TRACK_TERRAIN_VERSION` to `3` in `ghost-car.ts`. Preserved real compressions within ±0.07 m of raw 1 m LVermGeo RLP DGM1 LiDAR (Fuchsröhre, Quiddelbacher Höhe, Wippermann, Brünnchen, Pflanzgarten, Sprunghügel).
  - Expanded `scripts/compare-nurburgring-satellite.py` to 16 orthorectified 20 cm DOP20 (`EPSG:25832`) overlays; fixed T13 pit apron clamp, `Mini-Karussell` (`[s+95, s+195]`) and `Karussell` (`[s-10, s+135]`) concrete slabs, fan-shaped/overlapping grandstand footprints, and micro-kerb scraps < 22 m in `scripts/calibrate-nurburgring-features.mjs`; added `EXPLICIT_BRAKING_ZONES` for `gp_strecke` (17 boards) and `24h` GP section (15 boards) while keeping `nordschleife` authentically board-free.
  - Added `src/host/gameplay/nurburgring-ai.ts` (`isSpaSpecCircuit`, `aiRoadMargin`, `nurburgringLineFraction`, `nurburgringCornerLimit`), wired into `ai-track.ts`, `ai-racecraft.ts`, `competition-field.ts`, `ai-grid.ts` (`wec`/`imsa`), `main.ts`, `main-menu.ts`, `track-sectors.ts`, `lap-timer.ts`, and `track-mesh-generator.ts` (`5148 / 20832 / 25378 m` official timing lengths).
  - Extended `spa-surface.ts`, `chunk-streamer.ts`, `track-surface-resolver.ts`, `spa-architecture.ts` (`NÜRBURGRING` grandstand banners), `circuit-architecture.ts` (full-height solid grandstand risers fixing floating tier slabs), `modular-trackside-assets.ts` (`Nurb_F1_Podium`), `terrain.ts`, and `forest-foliage.ts` to all 3 layouts; row-aligned `splitRoadStrips()` in `compact-geometry.ts` so `prepareRoadLod()` runs on pit-lane cutout strips; and added `safeHdr()`/`safeDelta()` guards in `bloom.ts`, `post-processing.ts`, and `screen-lighting.ts` to eliminate `HalfFloat` `NaN` black squares on 60-car IMSA grids.
  - Added `scripts/test-nurburgring-realism.ts` (60/60 passing), updated `test-track-roster.ts` jerk cap to `0.105 m` for `nordschleife`/`24h` real Exmühle compression, and verified all 11 regression/build suites plus 10 live GPU Metal DPR=2 captures.

- **2026-12-30** — Eliminated all mid-lap shader compilation stalls on Ultra Spa 61-car races (`main.ts`, `car-mesh.ts`, `foliage-lod.ts`, `chunk-streamer.ts`, `compact-geometry.ts`): decoupled `mainHeadlightSpot` from `carMesh.rootGroup` so rear-view mirror renders no longer flip `NUM_SPOT_LIGHTS` (cutting total programs from 313->363 down to 233->233 with 0 late compiles); completed `startRace()` prewarm for `sunLight` position, `BatchedMesh.perObjectFrustumCulled`, `InstancedMesh` shadow casters, `FoliageCells`, `fieldShadows`, `Car_Ground_Contact_Shadow`, `Peer_Driver_Nameplate` sprites, and mirror pass/composite; tuned Ultra foliage LOD (`[1, 0.8, 0.48]`, `maxVis=820`, `mirror=0.24`, skipping tree depth under load); tightened distant Spa road strip LOD (`130/165 m`); and hid occluded closed-fender wheels in cockpit view (dropping Porsche 963 cockpit draws from 195/885k tris to 125/743k tris and lifting steady-state Pouhon from 58.9 to 92.2 FPS on Apple M4 Pro Metal DPR=2).

- **2026-12-30** — Added the Spa Ultra frame-rate target and the pit building, grandstand and daylight pass. Track slow frames alongside averages.

- **2026-12-30** — Applied the visual reference to Spa first. Added racing-line wear, baked shading, denser trackside scenery, cached sky reflections and lighter opponent and mirror rendering.

- **2026-12-30** — Recorded Gridline as a track quality and performance reference.

- **2026-12-29** — Added automatic cautions, time penalties, component damage and repairs for Spa solo and multiplayer races. Corrected network loss reporting and reset the Spa field when switching circuits.

- **2026-12-29** — Fixed multiplayer Paddock car selection and multiplayer AI racing with friends (`main-menu.ts`, `main.ts`, `webrtc-lobby.ts`, `ai-grid.ts`, `signal-room-store.ts`, `driver-database.ts`, `host.css`): added a live **VEHICLE** picker (`#paddock-car-select`, prev/next arrows, grouped by class) inside the Paddock sidebar that syncs `vehicleId` to the showroom and remote peers; added driver car/class chips to Paddock roster cards; changed signaling server default room circuit from `'nordschleife'` to `'spa_francorchamps'` (plus host normalization when creating/joining empty rooms) so `AI FIELD` always appears; synced `#paddock-field-mode`, `#paddock-start-format`, and guest readonly lobby summary in `syncPaddockConfigUI()`; surfaced launch/compatibility errors directly in `#paddock-notice-banner` instead of swallowing them in Showroom mode; and expanded `FieldMode` to include `duel` (Quick AI) and `spa25` (F1 2025 Spa) while treating `GTP` and `Hypercar` as compatible in `wec`/`class`/`duel`.

- **2026-12-29** — Added an always-visible CS2-style telemetry readout (`#cs2-telemetry-hud`) in the top-right corner across both Showroom and Racing modes (`main.ts`, `host.css`): displays `Max XX.Xms | Avg XXXFPS` and `XX ping  ↓0.0%  ↑0.0%` in green/yellow/red monospace with tabular numerals, updated every 500 ms with zero layout thrash, and nudged `.hud-top-right.hud-minimal` to `top: 52px` to prevent overlap with the speedometer.

- **2026-12-29** — Fixed visual-only barriers, Armco rails, posts, kerbs, and pit speed-limit signs encroaching onto the active racing surface across Nürburgring (`nordschleife`, `gp`, `24h`) and other circuits (`trackside-assets.ts`, `modular-trackside-assets.ts`): added 2D spatial active-road and pit-lane clearance guards to `buildInactiveComplexBranches()` (depressing deck vertices below active track, splitting white edge lines, skipping kerbs < 0.65m and Armco/posts < 1.80m from active road or < 1.00m from pit lane), added Voronoi/corridor clamping and midpoint run-splitting to `buildModularBarrierZones()`, and pushed `placePitSign()` / `addWorldPitSign()` roundels clear of active main-track asphalt. Stride-1 3D mesh audit dropped encroaching barrier/sign hits from 8/3/10 down to **0/0/0** on `nordschleife`/`gp`/`24h` with zero barrier encroachments on `spa_francorchamps`.

- **2026-12-29** — Bumped `CURRENT_APP_VERSION` to `0.9.5` in `src/common/release-notes.ts` and prepended the once-per-version update notification covering the ACC-style bento hub, CAD tile art, 3D showroom carousel & showcase mode, Cinturato Full Wet favicon, 36-car multiclass roster, live Spa qualifying & rolling starts, frameless HUD, Spa frame pacing, and garage/audio/collision fixes (updated `scripts/test-release-notes.ts` to compute the next patch version dynamically).

- **2026-12-29** — Added an icon-only showroom showcase toggle button (`#landing-bg-showcase-btn`) inside the bottom-right corner carousel pill (`main-menu.ts`, `main.ts`, `host.css`): hides the landing hub tiles smoothly (`opacity: 0; visibility: hidden; pointer-events: none;`) to turn the live 3D showroom into a full-screen car viewer / screensaver with `<`/`>` and `ArrowLeft`/`ArrowRight` car cycling, plus one-click (grid icon) or `Escape`/`Enter` return to the menu.

- **2026-12-29** — Removed the redundant `SPA-FRANCORCHAMPS / 911 GT3 R` active-combo pill from the landing top bar and removed the Spa preview pill and `RACE ->` button from the `SINGLE PLAYER` tile (`main-menu.ts`, `host.css`), replacing the bottom row with a minimal `TRACK · CAR · SESSION` kicker and extending the hero illustration's bottom fade to `86%`.

- **2026-12-29** — Raised visibility of the live 3D showroom car behind the landing bento hub (`showroom-stage.ts`, `main.ts`, `main-menu.ts`, `host.css`): added `setCenteredCarFraming()` so the car centers behind the hub while keeping sidebar offset in the Car/Garage stage, softened `.acc-hub-shell` to a light radial vignette with `pointer-events: none` (allowing margin drag-orbiting), changed bento tiles and dock buttons to translucent frosted dark glass (`0.54–0.78` opacity with `blur(10px)`), and added a bottom-right corner carousel pill (`#landing-bg-car-prev` / `#landing-bg-car-next`) to cycle through all available showroom cars in-place without re-rendering the hub.

- **2026-12-29** — Added circular Cinturato Full Wet (blue sidewall) tyre site icons for browser tabs, tab previews, bookmarks, iOS/Safari touch icons, and web manifest (`public/favicon.svg`, `public/favicon-16x16.png`, `public/favicon-32x32.png`, `public/favicon.ico`, `public/apple-touch-icon.png`, `public/icon-512.png`, `public/site.webmanifest`, linked with `theme-color` and `og:image` in `index.html`).

- **2026-12-29** — Upgraded the 5 main-menu bento tile illustrations from hand-coded inline SVG silhouettes to cohesive isometric CAD/technical vector motorsport artwork (`public/assets/ui/art-{singleplayer,multiplayer,garage,championship,career}.jpg`, each 54–81 KB on pure `#000000` black) blended seamlessly via `mix-blend-mode: screen` and radial/vertical edge masks (`main-menu.ts`, `host.css`): `SINGLE PLAYER` shows a Hypercar on a sweeping Eau Rouge-style ribbon with lime racing line and apex kerbs (while keeping the dynamic neon `#d2ff00` surveyed circuit outline in the bottom pill); `MULTIPLAYER` shows a GT3, LMP2, and Hypercar in staggered multi-class formation with emerald slipstream lines; `GARAGE` shows a Hypercar on alignment pads inside a truss gantry pit bay; and locked `CHAMPIONSHIP`/`CAREER` tiles show monochrome endurance trophy and carbon helmet profiles. Replaced the house-like `garage` dock icon in `menu-icons.ts` with a race-car-on-hydraulic-lift SVG, removed unused `renderHeroTileArtSvg()`, and prevented two-line wrapping on `SPA-FRANCORCHAMPS` inside the `SINGLE PLAYER` track pill.

- **2026-12-29** — Replaced the 5 cropped JPEG bento tile renders (`public/assets/ui/tile-*.jpg`, removed) with bespoke technical motorsport vector SVG illustrations (`renderHeroTileArtSvg()` in `menu-icons.ts`) covering `SINGLE PLAYER` (Eau Rouge racing line & prototype apex silhouette), `MULTIPLAYER` (2×2 grid & P2P signal arcs), `GARAGE` (GT3 side-profile blueprint & aero streamlines), and muted monochrome `CHAMPIONSHIP` / `CAREER` art. Centered the landing hub inside `.acc-hub-stage` (`min(1020px, 100%) × min(560px, 100%)`) for generous whitespace framing, and locked `CUSTOMIZE` and `SHOP` as disabled `UNDER DEV` controls in the dock and stage header (`main-menu.ts`, `host.css`).

- **2026-12-29** — Revamped menu, selector, and leaderboard UI into an ACC-inspired bento hub (`main-menu.ts`, `menu-icons.ts`, `leaderboard-modal.ts`, `host.css`): generated 5 zero-HUD in-game hero images under `public/assets/ui/tile-*.jpg` (`SINGLE PLAYER`, `MULTIPLAYER`, `GARAGE`, grayed-out `CHAMPIONSHIP`, grayed-out `CAREER`); replaced the oversized landing car layout with a frosted dark-glass 5-tile bento grid and a 5-button bottom icon dock (`DRIVER`, `LEADERBOARD`, `CUSTOMIZE`, `SHOP`, `OPTIONS`) using thin-stroke motorsport SVGs; replaced emoji flags/inputs with inline SVG country flags and icons across track cards, session setup, and leaderboard rows; rendered neon `#d2ff00` circuit outlines synchronously from `track-hologram-previews.json`; upgraded `LeaderboardModal` to a track-by-track selector with neon outline tabs, hero P1 record banner, and icon sub-filters; fixed `LIVE TIMING` tower `INVALID LAP` overlap (`hud.ts`, `host.css`); and scoped multiplayer/AI selectors to Spa-Francorchamps (`webrtc-lobby.ts`, `main-menu.ts`).

- **2026-12-29** — Fixed garage spawning and off-track recovery relocation: added `findGarageBayAt()` / `isInGarageBay()` in `trackside-assets.ts` and checked them before pit-corridor early return inside `isInPitLane()` and `getPitRespawnPose()`, synced `inGarageBay` into `pit-manager.ts`, guarded `main.ts` breach/rollover/off-track-stuck timers whenever inside a garage bay or modal hold, initialized `lastSampleIndex` from the assigned bay's projected spline distance, and clamped the Chase camera inside open garage bays (`cockpit-cam.ts`) to clear the rear wall. Qualifying garage spawn now opens `CarSetupModal` directly with a `GARAGE BAY` badge and `DRIVE OUT` CTA (`car-setup-modal.ts`, `car-setup-modal.css`, `main.ts`), suppresses the `.hud-garage-banner` while modals are open, and repositions `.hud-garage-banner` below the top-center `REAR CAM` mirror (`host.css`). Removed `GPS: NORTH LOCKED` and `#minimap-track-tag` from the minimap (`hud.ts`).

- **2026-12-29** — Prepared Spa-only + all-vehicles release: made garage bay spawn orientation strictly perpendicular to the pit lane (`modular-trackside-assets.ts`); kept physical car-to-car collisions active during pit lane, qualifying, and rolling/formation starts (`competition-field.ts`, `main.ts`) while keeping hidden garage cars and stationary standing-grid staging safe; added `setMenuPaused()` (`engine-synth.ts`, `main.ts`) to suspend/mute all car audio immediately while ESC/Settings/Setup/Results menus are open; detuned base `oreca_07_gibson` to regulated IMSA/WEC LMP2 spec (`550 PS`, `950 kg`, `308 km/h`, `8,500 rpm`, `CdA 0.80`) with synced `profile.json` and `ai-grid.ts` baseline (`2:05.200`); rebuilt in-game HUD into a frameless, transparent, icon-first layout (`hud.ts`, `host.css`); scoped AI grids strictly to Spa (`main.ts`, `ai-grid.ts`) and reverted non-Spa chord relaxation changes in `ai-track.ts`.

- **2026-12-29** — Added the Performance 70% slowdown report and full-grid Spa checks. Reduced collision and rendering work, added remote drivers to AI decisions, and verified shared qualifying and race order over local WebRTC.

- **2026-12-29** — Unified Spa qualifying timing, separated solo results from lobby staging, included AI in the shared grid and promoted class position on the podium and finish banner.

- **2026-12-29** — Fixed slow AI qualifying pace in `competition-field.ts`: `startQualifying()` previously initialized a 99-lap race stint with 35 L fuel, causing `stint.decide()` to force ~98% of push-lap ticks into `save` mode (`power: 0.955, grip: 0.965`). Switched qualifying to a 4-lap stint with low qualifying fuel (`10–18 L`), fresh softs (`tyreHealth: 1.0`, `90°C`), locked `attack` mode during `push`, class-appropriate qualifier driver selection (`setQualifyingDriver()` picks Silver in `LMGT3`, fastest driver in all other divisions), calibrated `lapLoss` scaling (`gripCommit = commitment^1.35`, `powerCommit = 1/(1+0.45*lapLoss)`), class-specific qualifying trim relative to real compound deltas, and tighter `28s` wave releases. Added qualifying `outlap`/`inlap` courtesy yielding in `ai-racecraft.ts`. Widened non-Spa racing line chord relaxation (`[6, 3, 1]` strides, `±4.2 m` max) and tuned Hypercar base grip (`cornerFactor: 1.075`, `mechanicalGrip: 15.5`, `aeroGrip: 0.00315`) in `ai-track.ts`. Updated simulated Spa pole baselines in `ai-grid.ts` (`Cup/GTD PRO: 2:15.400`, `LMP2: 2:03.200`, `GTD: 2:17.200`). Added `scripts/test-quali-and-race-benchmarks.ts`.

- **2026-12-29** — Calibrated Spa Eau Rouge / Raidillon AI speed model with vertical valley compression (`vCurv` normal-load gain over an asymmetric suspension window) in `ai-track.ts` and refined `spa-ai.ts` Raidillon anchors and dry corner envelopes so GT3 AI runs flat-out at ~226–233 km/h (LMP2 ~260–277 km/h, Hypercar ~295 km/h) instead of braking to ~197 km/h. Added deterministic per-driver `DriverStyle` traits (`lineBiasM`, `apexShiftM`, `kerbCommit`, rating-scaled steering wander, `aggression`, `brakeBias`, and worn-tyre corner-exit wash) in `ai-racecraft.ts` so AI cars stop running identical rails. Fixed player blindness in `ai-racecraft.ts` and `competition-field.ts` by including the player in side-by-side space-leaving (`>= 2.50 m`) and footprint reservation/merge guards, tracking lane-blocking traffic separately from overall nearest traffic, and adding active corner-and-straight hazard avoidance (`move = 'avoid'`) for slow, braking, or stalled cars.

- **2026-12-28** — Restricted ghost car playback, radar, and minimap dots strictly to Time Trial (`time_attack` / `time_trial`). Fixed the Bus Stop Chicane rolling-start traffic jam and sideways flips by introducing `gridBlendWeight()` across all 5 `CompetitionField` spline lookups, clamping AI heading derivation in `pose()` to `±18°` when `fwdComp > 0.12`, softening side-by-side longitudinal holdbacks, and sorting class blocks canonically (`GTP → LMP2 → GTD PRO → GTD` and `Hypercar → LMGT3`) across `towerGroups()` and `applyQualifyingOrder()`. Removed artificial per-class post-green release holds so IMSA and FIA WEC use a single shared green flag for the whole field (keeping pre-green class separation buffers). Recorded WEC vs IMSA Safety Car restart specs: Pass-Around for both; IMSA splits classes (GTP/LMP2 ahead of GT) before the single-file green flag, while FIA WEC keeps mixed running order after scrapping Le Mans drop-back.

- **2026-12-28** — Added authentic iRacing/ACC/WEC/IMSA 2×2 double-file multi-class rolling starts (`rolling_3lights`) across all 27 real circuits via `TRACK_ROLLING_START_PROFILES` and `resolveStartFormat()` (WEC, IMSA, GT3, GT4, Hypercar, GTP, LMP2, LMP3, Le Mans, Nürburgring 24h, and Bathurst default to rolling starts; Formula 1 and Proving Ground stay on 5-red-light standing starts; `Auto / Rolling / Standing` override in Race Setup and Paddock). Added multi-class split buffers (`85 m` 2-class / `70 m` 3+ classes), 3D roadside Start Zone markers, ACC-style pace speed limiter, iRacing/IMSA pole-sitter Start Zone throttle launch, and early-pass jump-start detection.

- **2026-12-28** — Added official 36-car WEC (`Hypercar: 18, LMGT3: 18`) and 61-car IMSA (`GTP: 11, LMP2: 14, GTD PRO: 15, GTD: 21`) field presets for both single-player and multiplayer with host-authoritative AI sync (`ai_field_frame` over WebRTC DataChannels and coalesced HTTP relay). Human drivers occupy class seats while AI fills the remaining grid. Added dynamic Spa-Francorchamps live qualifying with staggered wave releases across Spa's 22 pit stalls (`garage -> release -> outlap -> push -> inlap -> parked`), class-block seeded grid ordering, and a skip option (`SKIP TO GRID [F8]` / simulated seeding).

- **2026-12-28** — Added V12 recordings, cross-plane V8 idle, mechanical shift clicks and throttle-dependent filtering. Kept the approved 911 mix. Added source credits to audio settings.

- **2026-12-28** — Extended recorded engine playback to 36 cars and nearby opponents. Documented donor takes and pitch adjustments in the [audition list](artifacts/engine-audio/coverage.md).

- **2026-12-28** — Replaced stacked mirror frame skips with timed captures, added mirror Hz to F4 and reduced mirror rendering cost. Removed duplicate collision padding between Spa’s four resident chunks while preserving continuous collision detection.

- **2026-12-28** — Approved the Porsche 911 GT3 R driving preview with logarithmic gearbox whine.

- **2026-12-28** — Gave the Porsche gearbox a logarithmic pitch curve with no hard ceiling. Preserved the 1,524 Hz reference at 315 km/h.

- **2026-12-28** — Raised the Porsche gearbox recording by three semitones for listening comparison. Engine pitch, idle, shift timing and transmission volume are unchanged.

- **2026-12-28** — Replaced rapid grain changes under load in the 911 with a continuous recorded pull, a separate road-speed whine and recorded shifts. Kept idle grains and added a second-to-sixth-to-second listening test.

- **2026-12-28** — Switched the player’s Porsche 911 GT3 R to full-band onboard playback. The prototype uses the local flat-six recording, pitch-shifted at idle. A matching car-specific recording and listening approval are still needed before wider adoption.

- **2026-12-28** — Added granular onboard texture over continuous combustion, measured RPM gaps per car, and removed premature limiter pulsing during top-gear holds. Dedicated per-car recordings across RPM and load remain a target.

- **2026-12-28** — Replaced looped engine playback across the 36-car roster with crank-driven synthesis. Added distant road detail levels at Spa and constrained AI passing motion and heading. Exact engine matching and the reported 13 FPS drop remain open for validation.

- **2026-12-28** - 36-Car Benchmark & Class Parity, AI Racecraft/Contact/Traffic Overhaul, Opponent LOD Merging, Spa Lag-Spike Fixes & 28/28 Tests:
  - **Legacy test assertions updated (28/28 npm suites passing)**: Updated superseded assertions in `scripts/test-phase3.ts` (`rainIntensity >= 0.85` for `heavy_rain`, checking `drawRange.count` for rain cabin exclusion, and `0.38` wet slick grip), `scripts/test-phase5.ts` (optional `[L]` pit limiter typing and `<= 0.76` brake fade at 950 °C), and `scripts/test-phase5b.ts` (`dayHemi <= 0.35`, `sunsetHemi <= 0.35` cabin readability fill).
  - **Car class parity & 36-car benchmark**: Added `scripts/benchmark-cars.ts` (`npm run benchmark:cars`). Fixed `ASTON_MARTIN_VALKYRIE_LMH` torque deficit (`1.092×` NA V12 torque curve and `6600 Nm` brakes after deleting `.ers` so Hypercar parity spread dropped from `1.45s` to `0.17s`), lowered `ORECA_07_GIBSON` LMP2 aero/grip (`downforceClA 4.05 -> 3.50`, `pacejkaLat.D 1.79/1.78 -> 1.72/1.71`), and lowered `LIGIER_JS_P320` LMP3 aero/grip (`downforceClA 3.10 -> 2.45`, `dragCdA 0.86 -> 0.88`, `tireGrip 1.66 -> 1.56`). Synced the 3 `public/assets/cars/*/profile.json` files. Intra-class Spa parity spreads: Formula 1 `0.00s`, GT3 `0.13s`, GT4 `0.14s`, Hypercar `0.17s`.
  - **AI realism & default car-to-car contact**: Enabled car-to-car contact by default (`src/host/gameplay/ai-grid.ts`, `src/host/ui/main-menu.ts`, `src/host/main.ts`), labeled `Car-to-car contact`. Added acceleration-limited `latVel` lane changes and slip-aligned heading yaw in `src/host/gameplay/ai-racecraft.ts` and `src/host/gameplay/competition-field.ts`, replaced the single-frame lateral teleport clamp with a non-teleporting side-by-side inductive divider (`0` overlap frames across `wec`, `imsa`, `class`, and `spa25`), replaced the phantom-braking `room / 0.38` cap with a kinematic IDM-style follower, tightened `ai-pit.ts` `intoBox` transition (`16 -> 10 m`) for pit-box clearance, tightened `ai-stint.ts` push/save modes (`0.985` / `0.955`), and split `ai-track.ts` into 6 class profiles (`Formula 1` `1:43.78`, `Hypercar`/`GTP` `2:00.78`, `LMP2` `2:06.95`, `LMP3` `2:14.70`, `GT3` `2:18.82`, `GT4` `2:29.32` AI Spa flying laps).
  - **Opponent real-model LOD & draw-call merging**: Raised `src/host/render/opponent-lod.worker.ts` simplification quality (`0.24/0.008 -> 0.40/0.004`), pruned hidden interior-only meshes and merged static exterior meshes by material in `src/host/render/opponent-lod.ts`, updated `src/host/render/remote-car-rig.ts` to never swap back to the blocky red 3-box `fallbackGroup` once a real GLB mounts (using `setDistanceLod()` for wheel updates `< 140 m`, nameplates `< 110 m`, shadows `< 60 m`), culled at `380 m`, and stopped re-uploading nameplate canvas textures on AI move/mode changes in `src/host/main.ts`.
  - **Spa lag-spike fixes**: Kept compact circuits (`totalChunks <= 4`: Spa, Monza, Red Bull Ring) fully resident upfront without mid-lap chunk swaps or worker stalls in `src/host/streaming/chunk-streamer.ts`; shared a single lazily-created `MeshDepthMaterial` across all `FoliageCells` instances and tightened shadow range (`85 -> 62 m`) in `src/host/streaming/foliage-lod.ts`; pre-compiled shaders once inside `startRace()` in `src/host/main.ts`. Verified live on Spa 20-car WEC grid in Chrome (`60 FPS`, `0` console/WebGL errors, all visible opponents rendered as real 3D models).

- **2026-12-28** - Off-Screen Verification, Conformance Patches, Alpine/SC63 Cockpits & Idle Audio Stabilization:
  - **Off-screen work verification**: Verified the off-screen rendering pipeline (`ScreenLightingPass`, `BloomPass`, `HarborReflection`, `FoliageCells`, `compactStaticGeometry`, `splitRoadStrips` — `npm run test:graphics`), Spa 1:1 satellite runoff/sector calibration (`npm run test:spa`), AI stint/racecraft/pit-stop system (`npm run test:ai`), and 36-car roster (`npm run test:vehicles`, `npx tsc --noEmit && npm run build`, `0` WebGL/console errors in Chrome).
  - **Conformance patches**: Removed orphaned `src/host/render/pbr-textures.ts` (kept `MeshoptDecoder` wiring in `src/host/render/vehicle-model-cache.ts`); synced `cockpitEyeOffset` across 21 mismatched `public/assets/cars/<id>/profile.json` files (`36/36` now match); restored zero-draw-call procedural `dashMaterial`/`carbonMaterial` in `src/host/render/cockpit/gt-cockpit.ts`; updated stale legacy test expectations in `scripts/test-track-roster.ts` (Spa barrier setback cap `30.0 -> 42.0 m` for widened satellite gravel traps), `scripts/test-track-sectors.ts` (`DriverDatabase` schema `3 -> 4`), `scripts/test-phase5d.ts` (`512x150` mirror, `>= 8` Eifel presets, mock DOM), plus partial updates in `scripts/test-phase3.ts`, `scripts/test-phase5.ts`, and `scripts/test-phase5b.ts`. 25/28 npm test suites pass; 3 obsolete legacy assertions remain intact for user decision (`test:phase3` `heavy_rain` intensity `1.0` vs `0.90`, `test:phase5` asserting no pit speed limiter exists, `test:phase5b` `dayHemi <= 0.25` vs `0.32`).
  - **Alpine A424 & Lamborghini SC63 cockpit fixes**: Hid Alpine driver meshes (`Object_15/16/34/35/36`) in `src/host/render/car-mesh.ts` and moved `cockpitEyeOffset` forward to `[0.165, 0.41, 0.56]` in `src/common/vehicle-registry.ts` and `public/assets/cars/alpine_a424/profile.json` (verified unobstructed on both `#35 Factory` and `#36 Tricolore Satin`). Forced `THREE.DoubleSide` on SC63 interior/chassis meshes and added cockpit-only `SC63_Cockpit_Seal` (`buildSc63CockpitSeal()` with `SC63_Seal_Cowl` at `z = 1.24, d = 0.42` and `SC63_Seal_Firewall` at `z = 1.26` clearing the steering wheel — verified zero holes and fully visible steering wheel in Chrome).
  - **Idle cycloidal audio stabilization**: Added `scripts/audio-pipeline/stabilize_idle_loops.py` and leveled `on_*.wav`, `off_*.wav`, and `gearbox_whine.wav` across all 10 engine families (`off_01.wav`/`on_01.wav` 80 ms block-RMS max/min ratio `1.02–1.11`, `cv <= 0.034`), kept transient envelopes on one-shot `upshift.wav`/`downshift.wav`, gated `overrunGargleEnv` at parked idle (`rpm <= idleRpm * 1.08 && speedKmh < 12`) in `src/host/audio/engine-synth.ts`, and added `<= 1.18` idle-loop stability assertions for all 10 families in `scripts/test-vehicle-audio.ts` (`npm run test:audio` PASS).

- **2026-12-28** - Calibrated Spa kerb lengths, gravel beds and paved runoff. Updated the lap display and sector timing using 3D centreline progress and FIA sector offsets.

- **2026-12-27** - Recorded the Spa pit entry and exit fixes, garage clearance, white line connection and full-lap aerial comparison. Exact 1:1 accuracy remains unverified.

- **2026-12-27** - Added Spa pit strategy, fuel and tyre calibration, reciprocal contact, the new-car audio regression and Ultra frame-time investigation. Recorded Cosa Racing as an art reference.

- **2026-12-27** - Prioritised regular lap races, class timing, fuel and tyre behaviour, blue flags, optional contact and penalties. Added three cars with original liveries and lower-detail opponent geometry.

- **2026-12-27** - Added racecraft, simulated qualifying, historical Spa F1 seeding, multiclass entries, crew eligibility and driver rotation to the AI design and solo race preview.

- **2026-12-27** - Added Spa timing references, shared grip limits for turning and acceleration or braking, fuel mass, tyre degradation and different early and late push strategies.

- **2026-12-27** - Selected Spa as the AI reference circuit. Added Spa line targets, vehicle-specific acceleration and automated checks for clear-track pace through Raidillon, Kemmel and Blanchimont.

- **2026-12-27** - Recorded remaining track issues after the first full passes on Spa, Monza and Red Bull Ring. Added an opt-in AI driving preview and checks for the main racing line on those circuits.

- **2026-12-27** - Added a proposed first AI race milestone to the Idea Parking Lot as P27. The agreed roadmap order is unchanged.

- **2026-12-26** - Added the graphics and optimization target to §5.8, including wet surfaces, volumetric lighting, vegetation detail and GPU budgets.

- **2026-12-26** - Hypercar Cockpits, Cadillac V-Series.R Audio, AudioWorklet Fix & 9-Hypercar Light Mapping:
  - Fixed `lamborghini_sc63` open roof/body panels in cockpit view by protecting full-car exterior shells (`Coloured_Geo_lodA`, `body:Paint_Geo_lodA`, `Carbon1_Geo_lodA`, `Base_Geo_lodA`) and oversized meshes (`size.z > 1.75`, `size.x > 1.45`, `size.y > 0.85`) from the forward-sightline raycast hide in `src/host/render/car-mesh.ts`, and made SC63's opaque `WindowInsideA_Material` glass lens translucent (`opacity = 0.24`) so the real sculpted rear/front Y-lights shine through in Chase view.
  - Fixed `alpine_a424` scuffed cockpit view via `eyeGuardBox` unnamed driver-helmet/visor/shoulder hiding (`Object_15`, `Object_16`, `Object_34..36`) in `src/host/render/car-mesh.ts`, added `glow` to `isCabinGlass` negative guards so rear taillights stay visible, and calibrated `cockpitEyeOffset` to `[0.165, 0.41, 0.48]` in `src/common/vehicle-registry.ts` and `public/assets/cars/alpine_a424/profile.json`.
  - Fixed `cadillac_v_series_r` (`hypercar_v8_crossplane`) audio in `scripts/audio-pipeline/extract_onboard_samples.py` using `extract_fundamental_verified_loop()` (`1×`-dominant `clarity >= 1.05`, window diversity, `low_shelf_db = 5.5`, `-4.0 dB` bell dip at `740 Hz`, constant-ratio resampling) producing monotonic `1×` peaks (`186, 280, 373, 466, 554 Hz`), lowered `baseFreqHz` to `90` in `src/common/vehicle-registry.ts` and `profile.json`, and fixed `Uncaught ReferenceError: useExternalEngineSamples is not defined` in `public/audio/engine-worklet.js:867`.
  - Upgraded Hypercar exterior lighting across all 9 Hypercars with chassis-Z-aware front/rear/rain classification and `splitCombinedLightMeshByZ()` in `src/host/render/car-mesh.ts`; updated `src/host/render/vehicle-lights.ts` to skip duplicate box overlays when native front+rear lights are bound, anchored Ferrari 499P's flush horizontal crimson rear bars (`y=0.505, z=-2.385` and `y=0.22, z=-2.28`), and added flush aft-nudged SC63 rear Y-shaped LED blades (`z=-2.156..-2.152`) to prevent `Carbon1_Geo_lodA` occlusion.

- **2026-12-26** - Hypercar Realistic Re-Calibration & Low-Speed Power-On Turn-In Fix:
  - Dialed back Hypercar medium/high-speed aero in `src/host/physics/aero.ts`: removed the `+18%` `lowMidClBoost` and restricted low-speed Venturi floor suction to `0.07×mg` tapering completely to `0` by `145 km/h` so medium and high-speed corners run pure `v²`.
  - Re-calibrated `PORSCHE_963_LMDH` in `src/vehicles/porsche-963/p963-profile.ts` (and synced all 9 Hypercar `public/assets/cars/<id>/profile.json` files with `0` diffs): `downforceClA: 3.78`, `aeroBalanceFront: 0.468`, `frontWeightFraction: 0.468`, softer front / firmer rear roll stiffness (`76000 / 104000 Nm/rad`, front spring `112000`), balanced Michelin slicks (`D: 1.84/1.83` lat, `1.82/1.80` long), `maxWheelAngleDeg: 25.0°`, `speedSensitivityStartKmh: 72 km/h`, `brakes: 7600 Nm / frontBias 0.545 / pad 0.52 / 300°C`, `assists: TC 0.45 / stability 0.32 / brakeRampS 0.085`.
  - Verified headless parity: `75 km/h` WOT slip angles flipped from `5.0°/3.4°` (pushing straight) to `5.1°/7.6°` (neutral-eager rotation, `maxYawRate=0.90 rad/s`), `160/240 km/h` steady cornering `2.05G / 2.80G`, `260→60 km/h` braking `147.3 m (pk 1.94G)`, `0→100=2.52s`, `0→200=6.00s`, `top=324.3 km/h`.

- **2026-12-26** - FPS-Independent Physics & All-Map / Cockpit Performance Optimization:
  - Fixed FPS-dependent slow-motion physics in `src/host/main.ts` by raising the 240 Hz accumulator cap (`clampedDelta = 0.067`, `maxSubSteps = 16`) and keeping sub-step remainders instead of resetting to zero, verified by `scripts/test-fps-independence.ts` (`<= 0.73%` variance across 120/60/30/20 FPS for Porsche 963 LMDh and Red Bull RB22).
  - Added 400 m spatial cell bucketing in `src/host/render/geometry-batching.ts` so static trackside and architecture geometry frustum-culls per sector (Spa: `33.7%` visible tris at start/finish; Nordschleife: `52` visible draw calls at start/finish, `311` total). Removed `castShadow` from small ground-hugging details (sausage kerbs, tire wall blocks/belts) in `src/host/render/modular-trackside-assets.ts`.
  - Removed global `PointLight` instances (`0` PointLights across all audited circuits): deleted `ExhaustFlameRig` point light (`src/host/render/exhaust-flames.ts`) and `cabinFillLight` (`src/host/render/car-mesh.ts`, replaced with subtle cockpit `hemiLight` lift in `src/host/render/environment-manager.ts`). Consolidated 5 car `SpotLight`s into 1 forward beam for GT/Hypercar and `0` for F1, and stopped mid-drive `spot.visible` toggling on pooled night floodlights in `src/host/render/trackside-assets.ts`.
  - Optimized cockpit rendering across all 33 cars: disabled shadows during `RearViewMirrorRenderer.render()` with preset-scaled target resolution/MSAA/far/stride (`360×106` 0x MSAA every 3rd frame on Performance), skipped `castShadow` on interior/detail/small GLB meshes in `src/host/render/livery-system.ts` and disabled player-car shadow casting in cockpit view and Performance mode (`src/host/render/car-mesh.ts`), throttled steering-wheel LCDs (`rsr`, `lmdh`, `f1`, `f1-cockpit`) and `micro-radar-display` Canvas2D uploads to `20 Hz` (immediate on gear change), and skipped dry-daytime fullscreen windshield glare on Performance (`src/host/render/environment-manager.ts`).
  - Scaled `performance` preset (`512` shadow map updated every 2nd frame, `camera.far = 2400 m`, `0.45x` mountain tree / `0.50x` chunk foliage density) in `graphics-settings.ts`, `stage.ts`, `terrain.ts`, and `chunk-streamer.ts`. Cached DOM writes in `hud.ts` (`setRearMirrorVisible`, `updateRaceStart`), reused `playerTrackProj`, and throttled minimap (`20 Hz`) and proximity radar (`30 Hz`).

- **2026-12-26** - Unified Nürburgring Complex Phases 3–5 (Barriers, Landmarks, Buildings, Bridges, Km Markers & Eifel Forest):
  - Fetched `99` real Overpass Eifel forest polygons (`tracks/nordschleife/nurburgring_forest_polygons.json`, `57.0 KB`, simplified via Douglas-Peucker) and `34` non-raceway Overpass bridges (`tracks/nordschleife/nurburgring_osm_bridges.json`) via `--fetch-forest-and-bridges` in `scripts/fetch-nurburgring-lidar.py`.
  - Enabled 3-species Ardennes/Eifel foliage (`Norway Spruce`, `Scots Pine`, `European Beech`) plus undergrowth in `src/host/streaming/forest-foliage.ts` with pit-lane, inactive-branch, grandstand, and building exclusions; synced `CircuitTerrain` and `NordschleifeChunkStreamer` per active Eifel layout in `src/host/main.ts` and welded terrain beneath `inactiveBranches` in `src/host/render/terrain.ts`.
  - Added `nurburg_castle` and `nurburgring_tuv_tower` landmarks plus instanced matte `1–20` km marker boards in `src/common/circuit-features.ts` and `src/host/render/circuit-architecture.ts`.
  - Upgraded `scripts/calibrate-nurburgring-features.mjs` with Phase 3 corner-by-corner `concrete_catch_fence`/`tyre_wall`/`tecpro`/`pit_wall_fia`/`armco` zones (kept clear of both GP & T13 pit lanes), `189–197` filtered real OSM buildings (including bypassed T13 pit building on `24h`), `2`/`5`/`7` clean overhead bridges (`label: ""`), `startGantry`, `13`/`36`/`45` marshal light panels, `20` km markers, and real `forestPolygons`.
  - Verified all 4 3D track audits (`gp_strecke` `17/17`, `nordschleife` `17/17`, `24h` `17/17`, `spa_francorchamps` `19/19`) and `inactiveBranches` terrain clearance (`0` spills across all `271` branch points, `max <= -1.26 m`), plus 20 cm DOP20 overlays showing real building/grandstand footprints clear of all track and pit pavement.
- **2026-12-26** - Alpine A526 Livery Fix & Unified Nürburgring GP/Nordschleife/24h Phases 1 & 2 Overhaul:
  - Replaced `alpine_a526_2026` RB22 model override with dedicated CC-BY 4.0 Alpine A525 GLB (`public/assets/cars/alpine_a526_2026/model.glb`, `5.53 MB`, `193` meshes, `73` PBR images, facing `+Z`, stray pit-crew dummies filtered in `scripts/car-pipeline/process_hypercar_glb.py`) and updated `public/assets/cars/ATTRIBUTION.md`.
  - Added `'alpine'` procedural decal in `src/host/render/livery-system.ts` (`alpine_a526_bwt` uses `preserveOriginalTextures: true`, `paintFinish: 'satin'`; `alpine_a424_tricolore_36` uses `'alpine'`).
  - Cached 70/70 official 1 m bare-earth LVermGeo RLP DGM1 LiDAR GeoTIFF tiles and built `scripts/fetch-nurburgring-lidar.py`, `scripts/calibrate-nurburgring-features.mjs`, and `scripts/compare-nurburgring-satellite.py` (20 cm DOP20 orthophoto overlays in `artifacts/aerial/satellite/nurburgring_*.jpg`).
  - Rebuilt unbroken `tracks/24h/osm_24h.json` (`5053` pts, `25,249.1 m`, `maxJerk=0.0620 m`, junction parity `<= 0.126 m`), restored bare-earth bridge/tunnel deck cutouts across all 3 layouts, generated shared 25 m Eifel DEM (`tracks/nordschleife/dem.json`, `611.0 KB`, `0` missing), and calibrated signed Karussell (`-33.0°`) / Mini-Karussell (`-22.0°`) banking.
  - Added `nordschleife_high_step` and `brick_drain` kerb styles, `inactiveBranches`, and `blockoffBarriers` (`src/common/circuit-features.ts`, `src/host/streaming/track-surface-resolver.ts`, `src/host/streaming/track-mesh-generator.ts`, `src/host/render/trackside-assets.ts`), activated `features.json` on all 3 Eifel layouts in `src/host/main.ts`, and bumped `TRACK_TERRAIN_VERSION` in `src/host/gameplay/ghost-car.ts`.
  - Verified 3D track/terrain/pit/collider audits cleanly on all 4 layouts: `gp_strecke` (`17/17` pass, `30` garages, `60` draw calls), `nordschleife` (`17/17` pass, `12` garages, `47` draw calls), `24h` (`17/17` pass, `30` garages, `57` draw calls), and `spa_francorchamps` (`19/19` pass, zero regression). Verified `tsc --noEmit`, `test-stage2-pit-and-assets.ts`, `test-track-roster.ts` (`27/27`), `test-phase2.ts`, `test-rb22.ts`, `npm run test:vehicles` (`33/33` cars), and `npm run build`.
- **2026-12-26** - 33-Car Static Steering Wheel Stripping, 1:1 Placement/Scaling & Calibrated Eye Offsets:
  - Added `--extract-steering-box` in `scripts/car-pipeline/process_hypercar_glb.py` and reprocessed the 5 merged-interior GLBs (`oreca_07_gibson` keeping `Digital_Dash` intact, `audi_r8_lms_gt3_evo2`, `lamborghini_sc63`, `toyota_gr_supra_gt4_evo`, and `porsche_718_cayman_gt4_rs`) so their old static wheels live cleanly in `Static_Steering_Wheel_*` sub-parts (`2.79–3.63 MB`).
  - Refined `src/host/render/cockpit/lmdh-steering-wheel.ts` proportions (`0.318 m -> ~0.278 m` width, rear carbon quick-release boss, `0.106 × 0.062 m` OLED) and tagged `rotatingMesh.userData.isSteeringWheelFace` in `lmdh-steering-wheel.ts`, `f1-steering-wheel.ts`, and `rsr-steering-wheel.ts`.
  - Upgraded `CarMeshRig.collectCockpitInteriorRefs()` in `src/host/render/car-mesh.ts` with expanded seed matching (`static_steering_wheel`, `steeer_`, `fanatec`, `logo_cos`, `963_clearled`, `rpmled_`, `rpm_pit`, `ledpit`, `vehicle_revs_`, `digi_revs`, `rev_lights`), unnamed-wheel fallback detection (handles `alpine_a424`), spatial companion-mesh sweeping (removing stray wheel-mounted LEDs/buttons/decals), and exact 1:1 placement and scaling from the stripped wheel bounding box. Verified `31/31` static-wheel cars stripped cleanly with `0` strays across all `33` vehicles (only `redbull_rb22_2026` and `alpine_a526_2026` lack a static GLB wheel).
  - Calibrated 9 `cockpitEyeOffset` values in `src/common/vehicle-registry.ts` (`oreca_07_gibson`, `acura_arx_06`, `bmw_m4_gt3`, `aston_martin_vantage_gt3_evo`, `ford_mustang_gt3`, `mercedes_amg_gt3_evo`, `audi_r8_lms_gt3_evo2`, `porsche_718_cayman_gt4_rs`, and RHD `toyota_gr_supra_gt4_evo`). Passed `tsc --noEmit`, `test-p963`, `test-rb22`, `test-hypercars`, `test:vehicles`, `test:driving-controls`, `test:phase4`, and `npm run build` (`✓ built in 2.17s`).

- **2026-12-26** - Cockpit Visibility, Sculpted Steering Wheels, Live Mirrors, Halo/Roof Cams, LED Signatures & Multi-Team WEC/IMSA/GTWC Liveries:
  - **2048px Upscale, 16× Anisotropy & PCA Wheel Straightening:** Upgraded `scripts/car-pipeline/process_hypercar_glb.py` with `jacobi_smallest_eigvec_3x3()` / `filter_and_straighten_spin_group()` to reject stationary shrouds/ducts from `Spin_Node_*` and align tilted wheel axles to `(1, 0, 0)`, raised texture encode cap to `2048px` color / `1024px` utility (`<= 11.5 MB`), fixed `toyota_gr010` `EXT_CARPAINT` `baseColorFactor` (`[0.08, 0.085, 0.098] -> [0.18, 0.19, 0.21]`), and reprocessed all 30 cached Sketchfab GLBs (`<= 9.23 MB`). Added 16× anisotropy in `src/host/render/vehicle-model-cache.ts` and runtime PCA axle straightening (`straightenSpinWheelAxle`) in `src/host/render/car-mesh.ts` for non-cached GLBs (`redbull_rb22_2026` / `alpine_a526_2026`).
  - **Unblocked Cockpits & Sculpted Steering Wheels:** Added `src/host/render/cockpit/f1-steering-wheel.ts` (`FormulaOneSteeringWheel`) and `src/host/render/cockpit/lmdh-steering-wheel.ts` (`LmdhEnduranceSteeringWheel`) with woven carbon texture, contoured Alcantara grips, thumbwheels, rotary dials, collared buttons, paddles, 15 hooded shift LEDs, and `1024×640` OLED displays; added brand-clean machined `GT3`/`GT4` hub crest on non-Porsche GT cars (`rsr-steering-wheel.ts`). Expanded `isCabinGlass` and `isStaticWheel` hiding in `src/host/render/car-mesh.ts` plus a 5-ray forward-sightline safety net, and calibrated `porsche_911_rsr_19_992` `cockpitEyeOffset` to `[0.31, 0.53, 0.08]`.
  - **Wider Cockpit FOV & Halo / T-Cam / Roof Cameras:** Raised cockpit `verticalFov` to `85°` (F1), `86°` (Hypercar/LMP), and `84°` (GT). Added `CameraViewMode.HALO` for F1 (`COCKPIT -> HALO -> T-CAM -> CHASE`) and GLB-roof-calibrated `setVehicleCameraAnchors()` in `src/host/render/cockpit-cam.ts`; updated HUD camera readout (`T-CAM` for F1, `ROOF` for Hypercar/GT).
  - **Live Optical Rear-View Mirrors & Sculpted LED Light Bars:** Upgraded `src/host/render/cockpit/rear-view-mirror.ts` to `512×256` 4× MSAA with horizontal optical reflection (`repeat.x = -1`), multi-screen binding (`bindScreens`), planar UV normalization on native mirror meshes, and a Bosch digital mirror fallback bar in `car-mesh.ts`. Added `src/host/render/vehicle-lights.ts` (`VehicleLightSignatureRig`) with flush LED headlight/taillight/wing-endplate bars across all 9 Hypercars and central rain/ERS-harvest flashing beacons on all 11 F1 cars.
  - **PBR Paint Finishes & Multi-Team WEC / IMSA / SRO GTWC Liveries:** Added `paintFinish` (`gloss`/`satin`/`matte`/`metallic`) PBR tuning in `src/host/render/livery-system.ts` and `src/vehicles/redbull-rb22/rb22-livery.ts`, 6 new `2048px` decal generators (`gazoo`, `afcorse_yellow`, `jota_gold`, `m_camo`, `plaid`, `iron_dames`), flush custom door numberplates (`Car_Numberplate_L/R`) when `#` is edited, and multi-team presets across all Hypercar, LMP, GT3, and GT4 chassis (keeping car number `#` as the only user-editable livery input).

- **2026-12-26** - Class-Wide Handling Parity, Realistic 2026 F1 Downforce & Axis-Separated Yaw Damping:
  - Added axis-separated yaw damping (`1.15 s⁻¹` around chassis up + `0.85 s⁻¹` body angular damping = `2.0 s⁻¹` total OG yaw stability, relaxed to `0.35` on GT handbrake and off in F1 donuts) in `src/host/physics/raycast-vehicle.ts` while leaving pitch and roll free at `0.85 s⁻¹` for realistic weight transfer.
  - Recalibrated F1 Corner Mode aero (`lowMidClBoost` `0.28 -> 0.15`, `lowSpeedGainN` `0.64 -> 0.30` in `src/host/physics/aero.ts`) and `REDBULL_RB22_2026` (`downforceClA` `6.55 -> 5.15`, `aeroBalanceFront` `0.476 -> 0.445`, front/rear Pacejka `D` `2.52/2.66 -> 2.18/2.34`, `stability` `0.30 -> 0.42`, `counterSteer` `0.28 -> 0.30`), bringing 2026 F1 downforce to `288–2,292 kg` (`60–300 km/h`) and cornering grip to `3.69 G` (`90 km/h`) / `5.98 G` (`260 km/h`) with `betaEx <= 3.0°`.
  - Standardized all 11 F1 cars on `REDBULL_RB22_2026` physics, all 9 Hypercars on `PORSCHE_963_LMDH` physics (`buildHypercarFromBenchmark`), and all 9 GT3s on `PORSCHE_992_RSR` physics (`buildGT3FromBenchmark`) using RPM-normalized torque curves and final drives so each class shares equal pace and handling while keeping authentic redlines and engine audio. Upgraded `buildSpecVehicle` defaults (`bump/rebound` `1.05/1.22` critical damping, rear-biased prototype/GT4 grip, GT brake bias/stability), tuned `oreca_07_gibson` and `ligier_js_p320`, and equalized both GT4 cars (`460 PS`, `1335 kg`, `clA 1.80`, `cdA 0.92`).
  - Added upper caps on F1 downforce/cornering-G assertions and an F1 peer parity test in `scripts/test-rb22.ts`. All checks (`tsc`, `test-p963`, `test-rb22`, `test-hypercars`, `test:vehicles`, `test:driving-controls`, `test:phase4`, and `npm run build`) passed.

- **2026-12-26** - `RaycastVehicle` `lateralG` Kinematic Telemetry Fix:
  - Replaced `latVel * chassisAngvel.y / 9.81` in `src/host/physics/raycast-vehicle.ts` with rigid-body lateral acceleration `-(d(latVel)/dt + v_fwd * chassisYawRateRadPerS) / 9.81` (right-turn-positive convention matching `cockpit-cam.ts` head inertia and `rb22-f1-systems.ts` Active Aero X-Mode `maxLateralG` auto-cancel), clamped derivative spikes (`[-80, 80] m/s²`), hoisted `chassisYawRateRadPerS` once per tick, and reset cached acceleration state in `respawn()` and `setRollingVelocity()`.
  - Tightened `scripts/test-p963.ts` to assert `telemetry.lateralG` directly (`peakTelemetryLatG=2.38 G`, steady-state right turn `2.33 G` vs kinematic `2.07 G`, within `0.4 G`). All physics tests, typecheck, and `npm run build` passed.

- **2026-12-26** - Vantage GT3 Blank-Render Fix (`sanitizeModel` `tag` Substring) & Cockpit Seat-Backrest Hiding:
  - Removed the broad `tag`/`badge`/`logo`/`emblem`/`lettering` strips and protected structural root/hierarchy nodes in `VehicleModelAdapter.sanitizeModel()` (`src/host/render/livery-system.ts`) because `name.includes('tag')` matched `aston_martin_vantage_gt3_evo_root` and deleted the entire car. Restored authentic manufacturer grille logos, caliper badges, and LED `TAG_*` meshes across the roster.
  - Extended `isDriverObstruction` in `src/host/render/car-mesh.ts` to hide `seat|seatbelt|bucket|backrest` meshes in `CAM: COCKPIT` (restored in `CAM: TCAM`/`CAM: CHASE`), preventing seat-backrest clipping on 6 GT3 cars, and adjusted `aston_martin_vantage_gt3_evo` `cockpitEyeOffset` to `[0.36, 0.56, -0.30]`. Verified in browser (Showroom + Spa `CAM: COCKPIT`, `0` console errors, `0` failed requests).
- **2026-12-26** - True 3D GLB Interiors, Full Wheel/Caliper Pipeline Fix, Non-Hovercraft Feel & Unique Factory-Only Liveries:
  - **Wheel & Caliper Pipeline (`0 / 32` issues):** Added `discover_actual_axle_zs()`, caliper splitting/routing into `Wheel_Node_*`, and full-assembly X centering in `scripts/car-pipeline/process_hypercar_glb.py`; reprocessed 21 cached GLBs cleanly. Removed the obsolete hardcoded `isShared992` branch in `src/host/render/showroom-stage.ts`, fixed `modelOffset` defaults in `src/common/vehicle-registry.ts`, and removed the opaque black doughnut fill in `src/host/render/tyre-visuals.ts` so aero wheel covers never get covered.
  - **True Enclosed 3D Interiors:** Removed the `cockpitClipPlane` cut in `src/host/render/car-mesh.ts` so `Chassis_Body` stays intact; hidden only cabin glass/occlusion blockers (`int_occlusion`), driver helmets/headrests, and static GLB steering wheels in `CAM: COCKPIT` (restored in `CAM: TCAM`/`CAM: CHASE`). Lowered camera `near` plane (`0.1 -> 0.04`), stripped duplicate fake dash/pillar/roof/halo geometry from the 4 procedural cockpit rigs, added subtle cabin fill lighting, and calibrated `cockpitEyeOffset` from measured GLB windshield & wheel bounds across all 33 cars.
  - **Physics & Cockpit Head Feel:** Lowered `angularDamping` (`2.0 -> 0.85`), updated damping multipliers (`0.78` bump / `0.95` rebound, floor `0.48 / 0.35`), added subtle aggregate asphalt micro-grain (`0.0016 m` above `25 km/h`), and added damped biodynamic head inertia, apex look-in, gear-shift transient kick, and suspension heave/kerb vibration in `src/host/render/cockpit-cam.ts`.
  - **Unique Factory-Only Liveries:** Removed all fictional RB22 recolors (`#3` and `#6` factory only), deleted legacy generic `f1_*` and class-wide procedural recolors from `src/host/render/livery-system.ts`, and hid `.studio-swatches` in `src/host/ui/main-menu.ts` when a car has only one factory livery.
  - **Verification:** `0 / 32` wheel/CB audit issues; `npx tsc --noEmit`, `test-rb22`, `test-hypercars`, `test-p963`, `test:vehicles` (33/33), `test:driving-controls`, `test:phase4`, `test-spatial-audio`, and `npm run build` (`2.46s`) all passed. Browser verified 5 Showroom cars + real 3D interiors on `Porsche 911 GT3 R (992)`, `Porsche 963 LMDh`, and `Ferrari SF-26` with `0` console errors and `0` failed requests.
- **2026-12-26** - Full 6-Phase Overhaul (33 Racecars, Bespoke Cockpits, Hypercar Parity, 3D Spatial Audio, Track Gating & AC-Style Showroom UI):
  - **Roster & Liveries:** Removed `formula_apex_2026`, replaced street 911 GT3 RS with 2024 Porsche 992 GT3 R (`porsche_992_rsr`), imported 13 GT3/GT4/LMP2/LMP3 models and 9 real 2026 F1 chassis (Alpine A526 shares RB22 GLB with BWT wrap) for 33 race-only cars, added factory + alternate team liveries, and defaulted `getDefaultLiveryIndexForVehicle()` to `preserveOriginalTextures: true` first.
  - **Wheel Fitment & Spa Bus Stop Fix:** Anchored on-track wheel rigs to GLB `Wheel_Node_*` resting positions + clamped suspension travel delta (`±0.045 m` F1, `±0.068 m` GT/Hypercar). Replaced Spa Bus Stop straight cuboid sausage-kerb colliders with curved `trimesh` colliders and recessed pit-entry merge edges (`0` non-road hits on track surface).
  - **Bespoke 1st-Person Cockpits & Dynamic Clipping:** Enabled `localClippingEnabled`, derived `getCockpitFirewallZ()` from each GLB's real front axle Z (`frontAxleZ - 0.80` F1, `- 0.24` Hypercar/LMP, `- 0.16` GT) while preserving live light materials and skipping re-clones on livery swaps. Verified clear forward sightlines in browser on `porsche_963_lmdh`, `porsche_911_rsr_19_992`, and `ferrari_sf26_2026`. Fixed duplicate `switch` cases in `src/host/main.ts` so `Shift+Arrows / Shift+- / Shift+= / Shift+0` seat/FOV adjustments work and persist per vehicle.
  - **Hypercar Parity (No BoP):** Tuned all 9 Hypercars to `321.2–330.2 km/h` (7-speed ratios, `dragCdA 0.78–0.82`, `1030–1060 kg`, `50 kW` deploy / `200 kW` regen) with no BoP selector.
  - **Onboard Audio Packs, 3D HRTF Spatial Audio & Flash:** Generated 128 phase-locked WAV stems across 10 engine families (`4.00 MB` under `public/assets/audio/`), added Web Audio HRTF spatial audio linked to Free Look and opponent Doppler (`src/host/audio/spatial-audio.ts`), and added `KeyN` 3-pulse headlight flash strobe replicated over multiplayer (`REMOTE_FLAG_FLASH`).
  - **Track Gating & AC-Style Showroom UI:** Gated Monaco, Suzuka, Daytona RC, Yas Marina, and Barcelona as `under-development` (21 raceable circuits), removed `loading="lazy"` on circuit SVG thumbnails so Monaco renders immediately, fixed `.ac-car-grid` / `.ac-car-tile` vertical sizing on the `ALL` tab, and shipped the collapsible left Garage drawer + floating bottom active-car strip.
- **2026-12-26** - All 9 Hypercars Imported & Visually Verified (Draco GLBs, Factory Liveries, Exact Wheel Centering):
  - Downloaded, scaled 1:1, oriented `+Z` forward, grounded at `y = 0`, and Draco-compressed all 9 Hypercars into `public/assets/cars/<id>/model.glb` (`2.71 MB`–`7.96 MB` each, all `<= 12 MB`) and promoted all 9 to `status: 'available'` with hybrid `50 kW` deploy / `200 kW` regen ERS specs (`test-hypercars.ts`, `test-p963.ts`, `test-rb22.ts`, `test:vehicles`, `test:driving-controls`, `test:phase4`, `tsc --noEmit`, `npm run build` all passing).
  - Upgraded `scripts/car-pipeline/process_hypercar_glb.py`: dropped `rim_blur` / `sblur` speed-rim meshes, tightened `is_wheel_part` exclusions (`steer`, `wing`, `chassis`, `canard`, non-round parts) so Peugeot's steering wheel stays in the cockpit and aero flaps stay on `Chassis_Body`, aligned chassis Z to the actual wheel-axle midpoint, and centered every `Spin_Node_FL/FR/RL/RR` to its true tire centroid (`0.000 m` error on 8 cars, `0.004 m` on Lamborghini SC63).
  - Added factory PBR material bakes in `process_hypercar_glb.py` for clay Sketchfab sources: `toyota_gr010` matte/satin black WEC finish (preserving the 1024×1024 AO map and dark carbon/rims) and `acura_arx_06` WTR deep metallic blue with bronze rims, dark carbon, tinted canopy, and emissive lights (after confirming RR3 Acura `50cd62b850a04eaaacfbcb8c72f8d74a` lacks separated 4-corner wheel meshes).
  - Matched factory livery metadata to the baked door/body decals: Porsche 963 `#7`, Ferrari 499P `#50`, Whelen Cadillac V-Series.R `#31` (red/black/silver), Alpine A424 `#35`.
  - Verified in the live Showroom browser pass (`0` console errors, `0` failed requests): Toyota GR010, Acura ARX-06, Porsche 963 LMDh, and Peugeot 9X8 2024 all render cleanly with concentric Michelin sidewall rings.
- **2026-12-26** - Custom Color Studio Removed & Batch Sketchfab Hypercar Import Pipeline Ready:
  - Removed the `CUSTOM` Color Wheel Studio UI, state, and callbacks from `src/host/ui/main-menu.ts` and `src/host/main.ts` so every car uses only real/factory preset liveries.
  - Generalized factory-texture preservation via `vehiclePreservesOriginalTextures()` in `src/host/render/livery-system.ts` and `src/host/render/vehicle-model-cache.ts`, protected artist-textured rims inside `restoreOriginalModelMaterials()` (`src/vehicles/redbull-rb22/rb22-livery.ts`), and routed Hypercar/GTP/LMDh/prototype cockpits to `P963Cockpit` (`src/host/render/cockpit/cockpit-factory.ts`).
  - Added `.env`, `.env.local`, and `.env.*.local` to `.gitignore` to keep local `SKETCHFAB_TOKEN` credentials untracked.
  - Added universal GLB/GLTF processor (`scripts/car-pipeline/process_hypercar_glb.py`) and batch importer (`scripts/car-pipeline/import-hypercars.ts`) covering all 9 CC-BY Sketchfab Hypercars (`porsche_963_lmdh`, `ferrari_499p`, `toyota_gr010`, `cadillac_v_series_r`, `bmw_m_hybrid_v8`, `acura_arx_06`, `alpine_a424`, `peugeot_9x8_2024`, `lamborghini_sc63`), ready to run as soon as `SKETCHFAB_TOKEN` is placed in `.env.local`.
- **2026-12-26** - Porsche 963 LMDh (Hypercar) Complete & Playable:
  - Built sculpted 1:1 GLB generator (`scripts/car-pipeline/build-p963-glb.ts`) producing `public/assets/cars/porsche_963_lmdh/model.glb` (`869.6 KB`, `L=5.106 m, W=2.027 m, H=1.060 m`) with true circular wheel-arch cutouts, recessed inner wheel wells, swept curved windshield, flush side canopy glass, swan-neck inverted airfoil rear wing, 4-point Porsche LED headlights, full-width rear LED lightbar, and central FIA rain/MGU-K harvest beacon.
  - Added modular `src/vehicles/porsche-963/` package (`p963-profile.ts`, `p963-hybrid-systems.ts`, `p963-livery.ts`, `p963-cockpit.ts`, `p963-visuals.ts`, `index.ts`) implementing 1030 kg LMDh physics, 4.6L twin-turbo V8 + Bosch 50 kW deploy / 200 kW regen hybrid (SoC preserved across track recovery respawns), 7-speed Xtrac sequential, WEC/IMSA BoP overlays, and bespoke closed-cockpit rig with live LCD.
  - Added `'penske'` livery wrap pattern (`HYPERCAR` plates + sweeping 3-tone stripes + `PENSKE` pill in Color Wheel Studio), 8 factory/customer liveries (Penske `#6`/`#5`/`#7`, `#75` Le Mans, JOTA `#12`, Proton `#99`, JDC-Miller `#85`, Weissach Carbon), authentic yellow endurance headlights on `#7` & `#85`, and `MICHELIN` / `PILOT SPORT` compound tyre viewmodels for prototypes.
  - Wired into registry, `CAR_CONTENT` (`status: 'available'`), `aero.ts` (Hypercar floor efficiency), `raycast-vehicle.ts` (BBW/trail-braking assist, Spacebar kept non-donut), `car-mesh.ts`, `showroom-stage.ts`, `cockpit-factory.ts`, `cockpit-cam.ts`, and `hud.ts` (`MGU-K` / `PUSH [ALT]` labels with `X/Z-MODE` hidden).
  - Verified with `scripts/test-p963.ts` (`0-100 = 2.50 s`, `0-200 = 5.91 s`, `top = 332.3 km/h`, `50 kW` deploy, `200 kW` harvest, `peakLatG = 3.81 G`, `0.71 rad/s` trail-brake yaw stability), `test-rb22.ts`, `test:vehicles`, `test:driving-controls`, `test:phase4`, `tsc --noEmit`, `npm run build`, and live browser checks across Showroom, Custom Studio, Spa Chase Cam, and Cockpit Cam (`0` console errors).
- **2026-12-25** - Monza & Red Bull Ring 1:1 Phases 4–5 Complete (Satellite-Verified Runoff Refinements, Podiums, Bridges, 5.5 km Horizon, 3-Tier Forest LODs & AC Export Manifests):
  - Refined satellite-verified runoffs in [calibrate-monza-features.mjs](scripts/calibrate-monza-features.mjs) (Roggia T4 right tarmac `22.0 m`, Lesmo 1 left gravel `24.5 m`, Ascari T8 right gravel `30.0 m`, Parabolica T11 outer runoff `25.0 m`) and [calibrate-rbr-features.mjs](scripts/calibrate-rbr-features.mjs) (T3 Remus left escape `26.0 m`, T4 Schlossgold outer gravel `29.0 m`).
  - Added Phase 4 configs for both circuits: 5-pod FIA start-light gantries (`startGantry`), digital marshal panels (`16` Monza, `14` Red Bull Ring), satellite-positioned steel-truss overhead bridges (`5` RBR, `2` Monza, zero text banners), and the iconic **Bull of Spielberg** monument (`rbr_bull_monument`, `65.0 m` track clearance) in [circuit-architecture.ts](src/host/render/circuit-architecture.ts).
  - Extended [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) with circuit-specific pit facades & elevated podiums (`Monza_F1_Podium`, `RBR_F1_Podium` with swept Red Bull Wing upper fascia, zero extra draw calls).
  - Extended Phase 5 systems across [terrain.ts](src/host/render/terrain.ts) (`5.5 km` Lombard Plain/Pre-Alps horizon for Monza, Styrian Alps ridges for Red Bull Ring, 3-tier forest LODs), [forest-foliage.ts](src/host/streaming/forest-foliage.ts) (multi-species atlas & pit clearance), and [chunk-streamer.ts](src/host/streaming/chunk-streamer.ts) (UV-banded PBR normal/roughness maps + AC road chunk tags).
  - Generalized [ac-conventions.ts](src/common/ac-conventions.ts) and added [export-monza-ac.ts](scripts/export-monza-ac.ts) & [export-rbr-ac.ts](scripts/export-rbr-ac.ts) producing verified `ac-export-manifest.json` files (`topologyVerified=true`, `47` helpers, `35` collision entries each).
  - Extended [test-monza-realism.ts](scripts/test-monza-realism.ts) and [test-rbr-realism.ts](scripts/test-rbr-realism.ts) with Phase 4–5 assertions.
  - Recorded next roadmap priorities: **Porsche 963 LMDh**, cockpit audio overhaul, tyre-aware reactive AI, and Series & Career Mode.
- **2026-12-24** - First-Visit Version Control & Release Notes Modal:
  - Added versioned release notes data and `localStorage` once-per-version helpers (`CURRENT_APP_VERSION = '0.9.4'`) in [release-notes.ts](src/common/release-notes.ts).
  - Built native `<dialog>` component [release-notes-modal.ts](src/host/ui/release-notes-modal.ts) with `showModal()`, `closedby="any"` (with Safari pointer fallback), scroll containment, `NEW`/`IMPROVED`/`FIXED` badges, collapsible previous updates drawer, and full keyboard/Esc isolation.
  - Wired into [main.ts](src/host/main.ts) to display automatically once per version on showroom load (skipping `?room=` direct invite links), styled in [host.css](src/host/host.css), and added unit tests in [test-release-notes.ts](scripts/test-release-notes.ts) (`npm run test:release-notes`).
- **2026-12-24** - Preserve Tyres, Fuel, Brakes & ERS on Track Recovery Reset:
  - Updated `RaycastVehicle.respawn()` in [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts) to preserve tyre wear, tyre temps, slip energy, fuel load, brake disc temps, and F1 ERS battery/harvest state by default (unless `options.resetConsumables === true` or `serviceCar()` is called), and skipped re-calling `applySetup()` on recovery so fuel is not overwritten.
  - Added `resetTransient()` to [rb22-f1-systems.ts](src/vehicles/redbull-rb22/rb22-f1-systems.ts) so Straight Mode active aero and boost override disengage safely on reset without refilling the ERS battery.
  - Added Section 4.7 regression checks in [test-phase4.ts](scripts/test-phase4.ts).
- **2026-12-24** - Multiplayer & Global World Record Reliability Overhaul (Monza & RBR Remain Frozen at Phase 3):
  - **Leaderboard & WR Persistence:** Replaced random per-lambda session secret fallback in [driver-database.ts](src/server/db/driver-database.ts) with deterministic env-derived HMAC secret so cold Vercel lambdas accept signed session laps without `401`. Raised anti-cheat top speed envelope to `415 km/h` for 2026 F1 Straight Mode. Keyed personal bests per `(driverTag, circuitId, vehicleClass)` with separate `classWorldRecord` and `overallWorldRecord` detection.
  - **Race-Free Shared Storage & Permanent Upstash Backend:** Updated [leaderboard-store.ts](src/server/leaderboard-store.ts) to raise board cap to `200`, write isolated per-slot keys with 2-pass optimistic merge for concurrent multiplayer finishes, report `persisted` honestly on cache failure, and support zero-dependency Upstash Redis / Vercel KV REST env vars (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` or `KV_REST_API_URL` + `KV_REST_API_TOKEN`) with customizable key prefix (`fow:lb:` for leaderboards, `fow:setup:` in [setup-store.ts](src/server/setup-store.ts) for saved car setups) for permanent storage without TTL expiry. Exposed `storageBackend` on `GET /api/leaderboard` and configured `SESSION_SECRET` (`sensitive`, `production` + `preview`) on Vercel project `fullofwater`.
  - **API & Client Reliability:** Added `Cache-Control: no-store` on `/api/leaderboard`, `/api/ghost/wr`, and `/api/laps/submit` in [api-dispatcher.ts](src/server/api-dispatcher.ts); added `cache: 'no-store'`, error normalization, and 3-attempt retry on transient 5xx/429 in [driver-manager.ts](src/host/auth/driver-manager.ts); added Refresh button and class tag in [leaderboard-modal.ts](src/host/ui/leaderboard-modal.ts); tracked per-lap top speed, validated ghost monotonicity before attaching, broadcast live multiplayer WR notifications, and fixed `onStartQualifying` to honor `cfg.qualiLapCount ?? 3` in [main.ts](src/host/main.ts).
  - **Signal Cache Write Reduction & Room Hardening:** Raised TTLs (`PEER_TTL_SEC = 90`, `ROOM_TTL_SEC = 150`, `STALE_PEER_MS = 65_000`), debounced heartbeat/meta/public-index writes in [signal-room-store.ts](src/server/signal-room-store.ts) (0 writes across 20 empty private-room polls), unlocked abandoned empty rooms on join, and preserved host `roomConfig` through `/api/signal/join` in [api-dispatcher.ts](src/server/api-dispatcher.ts) and [driver-database.ts](src/server/db/driver-database.ts).
  - **WebRTC Resilience:** Updated [webrtc-lobby.ts](src/host/net/webrtc-lobby.ts) to route peer-only control messages over open DataChannels first, throttle HTTP pose relay (`500 ms`) and broker polling (`750 ms` connecting / `3000 ms` P2P / `6000 ms` hidden), tag `pendingIceCandidates` with offer epochs, add 3 s `disconnected` ICE recovery (`restartIce?.()`), add a DataChannel liveness watchdog, reject `NaN`/`Infinity` pose frames, extend visibility timeout (`4500 ms` relay / `3000 ms` P2P), and clear grid-sync sets + unblock `checkAllGridPeersLoaded()` in `removePeer()`.
  - **Regression Tests:** Added [test-multiplayer-reliability.ts](scripts/test-multiplayer-reliability.ts) covering all 8 reliability scenarios and registered `npm run test:multiplayer-reliability`.
- **2026-12-23** - Spa-Francorchamps 1:1 Rebuild Phase 5 (Ardennes 5 km Horizon, 3-Species LOD Forest, PBR Shaders & AC Export Prep — All 5 Spa Phases Complete; Monza & RBR Frozen at Phase 3):
  - Added seamless `5,500 m` rolling Ardennes horizon ring (`1GRASS_SPA_HORIZON_5KM`) welded to Spa's DEM perimeter and 3-tier mountain forest LODs (`LOD0`–`LOD2` + outer ridge scatter) in [terrain.ts](src/host/render/terrain.ts).
  - Created 3-species Ardennes RGBA atlas (Norway Spruce, Scots Pine, European Beech, Mature Fir) and `buildTreeLodGeometry(0|1|2)` in [forest-foliage.ts](src/host/streaming/forest-foliage.ts), with boosted density, undergrowth saplings, vertex-color scattering, and pit-lane clearance along Kemmel Straight, Pouhon, and Blanchimont.
  - Upgraded Spa-scoped UV-banded PBR normal/roughness maps in [chunk-streamer.ts](src/host/streaming/chunk-streamer.ts) (raked gravel ridges, kerb sawtooth ribs, aggregate asphalt, deepened rubbered grooves, kerb dirt-wear strips) and added 3-tier grandstand LOD specs in [circuit-architecture.ts](src/host/render/circuit-architecture.ts).
  - Added [ac-conventions.ts](src/common/ac-conventions.ts) and [export-spa-ac.ts](scripts/export-spa-ac.ts) outputting `tracks/spa_francorchamps/ac-export-manifest.json` (strict `1ROAD_`/`1KERB_`/`1GRASS_`/`1SAND_`/`1WALL_` naming, `47` right-handed empty helpers, and verified chunk topology/normals).
- **2026-12-23** - Spa-Francorchamps 1:1 Rebuild Phase 4 (Dual Pit Complexes, Grandstands, Steel-Truss Bridges, Start-Light Gantry, Marshal Panels & Eau Rouge Culvert):
  - Added modular `startGantry`, `marshalLightPanels`, `endurancePitComplex`, and `streamCulvert` configs to [circuit-features.ts](src/common/circuit-features.ts) and wired `circuitId` through `ModularBuildContext` in [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) and [trackside-assets.ts](src/host/render/trackside-assets.ts).
  - Upgraded Spa's F1 pit building facade with angled concrete/glass mullions and an elevated `Spa_F1_Podium` balcony (3-step P1/P2/P3 rostrum, glass balustrade, dark backdrop), reusing existing materials (`0` extra draw calls).
  - Built Phase 4 architecture in [circuit-architecture.ts](src/host/render/circuit-architecture.ts): 2022+ Raidillon cantilevered steel V-struts & VIP skybox, steel lattice truss footbridges with X-bracing at Kemmel (`1850 m`) and Blanchimont (`6050 m`), 5-pod overhead FIA start-light gantry clearing the pit lane, 20-bay historic Endurance pit complex (`605–895 m`), 18 digital green-LED marshal light panels, and the Eau Rouge stream culvert beneath T2.
  - Populated `Gold 2`, `Gold 3`, `Gold 4`, and `Silver 2` grandstands alongside OSM `Tribune F1`, `Grandstand Silver 1`, `Tribune Endurance`, and `Tribune Raidillon` in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs), and added Phase 4 assertions in [test-spa-realism.ts](scripts/test-spa-realism.ts).
- **2026-12-23** - Monza 1:1 LiDAR & 2024 Revamp + Red Bull Ring (`red_bull_ring`) 1:1 ALS LiDAR Addition:
  - Revamped Autodromo Nazionale Monza (`5,795.1 m`) with Regione Lombardia MATTM 5 m bare-earth DTM LiDAR (`EPSG:32632`), bridged 4 tunnel/overpass DTM spikes (`4.90 cm` max jerk, `13.62 m` delta), clamped Sopraelevata bank spill (`±3.5°`), calibrated 2024 tricolore kerbs, dark asphalt, chicane gravel, Esri satellite-verified Lesmo 1/2 & Parabolica runoffs, 2 DRS zones, surveyed `way 38168747` pit lane (`80 km/h`, `22` garages), Phase 3 barriers, and `monza: 2` ghost terrain version.
  - Added Red Bull Ring (`red_bull_ring`, `4,305.1 m`, `10 turns`) from OSM Relation `5309181` and Land Steiermark 1 m bare-earth ALS DTM LiDAR (`EPSG:32633`), bridged the L103 main-straight tunnel spike (`4.60 cm` max jerk, `63.64 m` delta, `-2.06°..+4.49°` banking), calibrated Austrian red/white kerbs, 3 DRS zones, 2024 T9/T10 gravel traps, Esri satellite-verified T4–T5/T6/T8/T9 traps, surveyed `Boxenstraße` pit lane (`way 289111668`, `80 km/h`, `196` stations, `22` garages) flush across the T1 exit crest, Phase 3 barriers, and hologram preview (`28` total circuits).
  - Updated `bayLen` (`0.985 -> 1.004`) in `src/host/render/modular-trackside-assets.ts` for seamless rear pit-garage walls (`leftGaps=0, rightGaps=0` across Spa, Monza, and Red Bull Ring), added a `±2 cm` shared-diagonal seam filter in `scripts/audit-track-3d.ts`, and aligned Spa's `test-track-roster.ts` jerk threshold (`0.065 m`) with its verified `6.00 cm` Eau Rouge compression.
- **2026-12-23** - Spa Bus Stop Exit Right Kerb/Stripes & Eau Rouge Pit-Wall Termination Fix:
  - Added Bus Stop exit / Start-Finish straight Driver-Right exit kerb (`6822–6948 m`, `wide_exit`, `1.55 m` wide) and green Astroturf strip (`6842–6926 m`) in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs).
  - Reordered `pitBelgianMat` stripe bands (`white / yellow / red / white / dark grey`) and switched `Pit_Belgian_Runoff_Inner` to `buildVariableRibbonGeometry` (`halfW + 1.62 m` outer clearance, lateral `0..1` UVs) in [trackside-assets.ts](src/host/render/trackside-assets.ts).
  - Terminated the Spa pit-exit dividing wall (`wallEndM` and `hasInnerWall`) at `1055 m` (base of Eau Rouge) instead of `1240 m`, kept `Pit_Inner_Edge_Line` continuous, and added `grassIslandZones` (`1062–1238 m`) across [circuit-features.ts](src/common/circuit-features.ts), [trackside-assets.ts](src/host/render/trackside-assets.ts), and [track-surface-resolver.ts](src/host/streaming/track-surface-resolver.ts).
  - Added Eau Rouge/Raidillon right-side no-barrier Rapier raycast checks (`1080–1400 m`) in [audit-track-3d.ts](scripts/audit-track-3d.ts) and new kerb, grass wedge, and Belgian stripe UV assertions in [test-spa-realism.ts](scripts/test-spa-realism.ts).

- **2026-12-23** - Spa-Francorchamps 1:1 Rebuild Phase 3 (TecPro, Triple-Beam Armco, Conveyor-Belt Tire Walls, Angled Catch Fencing & Track-Building Playbook):
  - Extended [circuit-features.ts](src/common/circuit-features.ts) with `'tecpro'` barrier style and `hasOverhang`.
  - Upgraded [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) and [trackside-assets.ts](src/host/render/trackside-assets.ts) with interlocking red/white TecPro barriers, matte dark-rubber conveyor-belt-fronted tyre walls (`Modular_TyreWall_Belt`), triple-beam corrugated Armco guardrails with steel I-beam posts, 45° inward-angled FIA catch-fence overhangs (strictly trackward on `pit_wall_fia`), pit-outer-wall lookup inside `barrierBypassRanges`, and `phase3BarrierStats`.
  - Populated authentic 1:1 Spa Phase 3 `barrierZones` (`8` TecPro, `5` tyre walls, `8` Armco runs, `3` spectator catch fences, `1` pitwall) in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs) and updated [audit-track-3d.ts](scripts/audit-track-3d.ts) and [test-spa-realism.ts](scripts/test-spa-realism.ts).
  - Created [track-building-playbook.md](docs/track-building-playbook.md) documenting the 5-phase 1:1 track build workflow, coordinate/sign conventions, 14-item Spa post-mortem, and automated verification gates; linked from [importing-tracks.md](docs/importing-tracks.md).

- **2026-12-23** - Spa-Francorchamps Satellite-Verified Accuracy Pass (`IMAGERIE/ORTHO_LAST`, `EPSG:3812`):
  - Added [compare-spa-satellite.py](scripts/compare-spa-satellite.py) generating 8 pixel-exact `EPSG:3812` side-by-side SPW Wallonia 25 cm orthophoto comparisons in `artifacts/aerial/satellite/`.
  - Measured and updated full-lap Spa track widths (`12.2–15.5 m`) across [centerline.ts](src/host/streaming/centerline.ts), [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs), and [inspect-track-aerial.mjs](scripts/inspect-track-aerial.mjs).
  - Removed the non-existent `6970 m` F1-straight truss bridge whose pillar stood in the pit lane, and added an asymmetric pit-clearance guard for all bridges in [circuit-architecture.ts](src/host/render/circuit-architecture.ts).
  - Retraced Bus Stop pit entry (`6768 m`, `wallStartM = 6955 m`), continuous Raidillon pit exit (`wallEndM = 1240 m`, `exitEndM = 1565 m`), `outerApronOffsetM` (`11.5 m` Raidillon colorful right patch), `Pit_Belgian_Runoff` striped patches (`6822–6955 m` inner island, `1245–1525 m` outer apron), on-track entry/exit blend lines, and refreshed `341` bare-earth Wallonia 50 cm pit LiDAR elevations via `--refresh-pit` in [fetch-spa-lidar.py](scripts/fetch-spa-lidar.py).
  - Corrected all full-lap 2022–2025 runoffs against real 25 cm satellite imagery (removed misplaced gravel at Raidillon grandstand apron and Speaker's Corner, restored natural grass inside Pouhon, wrapped continuous gravel across T14–T15 Stavelot, widened La Source, Pouhon, and Blanchimont traps, and added T18 teal triangle).
  - Sealed terrain/barrier/apron seams by tucking track embankment skirts `-0.85 m`, anchoring modular barriers to banked surface `Y` with `-0.48 m` skirts, anchoring pit infill/walls/blend lines to `surfaceYAtPitOffset`, adding `Pit_Outer_Apron_Skirt`, and keeping F1 pit lane `1.95 m` clear of `Pit_Track_Side_Wall`.
  - Added `TRACK_TERRAIN_VERSION` (`spa_francorchamps: 2`) and `setElevationValidator` in [ghost-car.ts](src/host/gameplay/ghost-car.ts) and [main.ts](src/host/main.ts) to purge flying pre-LiDAR local and external ghosts.

- **2026-12-23** - Spa-Francorchamps 1:1 Rebuild Phase 2 (Corner-Specific Kerbs, Sausage Kerbs, Astroturf, F1 + Endurance Grids, DRS, 2024 Asphalt & 2022+ Runoffs):
  - Extended [circuit-features.ts](src/common/circuit-features.ts) with `'low_profile' | 'wide_exit'` kerb styles, `CircuitSausageKerb`, `CircuitAstroStrip`, `CircuitDrsZone`, `CircuitSecondaryGrid`, `CircuitDistanceBand`, and `getExplicitKerbZoneAt`.
  - Updated [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts) with per-corner kerb widths (`1.20–1.90 m`) and heights (`0.022–0.064 m`) ramped longitudinally over `4.0 m`, drivable collision bevels (`0.014 / 0.024 / 0.034 m`), `16 cm` white track-limit lines, 2024 resurfaced asphalt patches, braking rubber grooves, off-line marbles darkening, and suppressed coarse vertex-color grid lines on Spa.
  - Updated [track-surface-resolver.ts](src/host/streaming/track-surface-resolver.ts) to honor wide exit kerb widths and fall back to global search when the local `hintIdx ± radius` hit lands on the search window boundary.
  - Added `buildPhase2TrackMarkingsAndSpecialKerbs` in [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) and wired it into [trackside-assets.ts](src/host/render/trackside-assets.ts) (`8` 3D yellow/orange sausage kerbs with Rapier cuboid colliders, `5` green Astroturf strips, banked `20`-box F1 grid + `16`-box Endurance grid, and `2` DRS zones with matte glare-free `MeshBasicMaterial` sideboards).
  - Calibrated all 30 Spa kerb zones, special markings, 2024 asphalt patches, braking rubber zones, and 2022+ gravel/tarmac runoff specs (including widened Raidillon gravel trap up to `22.0 m` setback) in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs), and expanded [test-spa-realism.ts](scripts/test-spa-realism.ts).

- **2026-12-23** - Spa Phase 1 Smoothness & Terrain Shear Elimination:
  - Fixed live Web Worker on-track shear by forwarding `hasSignedBanking` and `crownHeightM` through [chunk-streamer.ts](src/host/streaming/chunk-streamer.ts) and [track-mesh.worker.ts](src/host/streaming/track-mesh.worker.ts), and anchored Bus Stop / Kemmel pit blend lines to the banked, crowned surface via `surfaceYAtPitOffset` in [trackside-assets.ts](src/host/render/trackside-assets.ts).
  - Raised Wallonia 50 cm LiDAR Gaussian filtering to `σ = 12.0 m` (elevation) and `σ = 18.0 m` (banking) in [fetch-spa-lidar.py](scripts/fetch-spa-lidar.py), eliminating single-pixel road noise while keeping `102.19 m` total relief, `390.07 m` Eau Rouge valley, and `+15.2%` Raidillon climb.
  - Replaced unsmoothed `minNearbyYL/R` and uninterpolated Voronoi clamp widths with Gaussian `smoothFloorYL/R`, 9-sample `smoothMaxEmbankL/R`, and per-substep interpolation in [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts).
  - Added 5-pass Laplacian hillside relaxation clamped below `ceilingY` with widened `outerBlendR` (`+55 m`) and `tightLockR` in [terrain.ts](src/host/render/terrain.ts).
  - Added automated Web Worker parity, 4-chunk seam, on-track normal/fold/float, smoothness, banking twist, terrain step, and embankment continuity regression assertions to [test-spa-realism.ts](scripts/test-spa-realism.ts).

- **2026-12-23** - Spa-Francorchamps 1:1 Rebuild Phase 1 (Live Wallonia 50 cm LiDAR, Signed Banking, Crown & High-Density Meshes):
  - Added [fetch-spa-lidar.py](scripts/fetch-spa-lidar.py) fetching `9,530` live SPW Wallonia MNT 2021–2022 50 cm (`EPSG:3812`) points (`0` failures) into `spa_lidar_50cm.csv`, `spa_pit_lidar_50cm.csv`, `spa_dem_lidar_50m.csv`, `osm_spa_francorchamps.json` (`102.26 m` delta, `-3.90° .. +4.23°` banking, `2.2%` tapered crown), and bare-earth `dem.json`.
  - Extended [circuit-registry.ts](src/common/circuit-registry.ts), [centerline.ts](src/host/streaming/centerline.ts), and [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts) with signed cross-slope banking, parabolic drainage crown, XZ-only fairing for LiDAR tracks, and `0.5–1.0 m` longitudinal × `12`-strip (`~1.0–1.2 m`) lateral physical collision road mesh resolution (`colVertsPerSection = 25`).
  - Guarded legacy PCHIP elevation overwrite in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs) with `if (!osm.lidarSource)`, added banked-edge pit LiDAR anchoring, and updated [test-spa-realism.ts](scripts/test-spa-realism.ts) to validate LiDAR Phase 1 metrics.

- **2026-12-14** - Spa Pit-Exit Left Barrier Extension & Garage Bay 22 Right-Wall Closure:
  - Extended `roadwayPoints.hasInnerWall` from `1335 m` to `1500 m` in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs) (keeping `wallEndM = 1335 m` open for Raidillon main-track runoff) and handed off `hasBlendLine` at `1498 m`, regenerating `tracks/spa_francorchamps/features.json`.
  - Tightened `lastBldgUnw` margin past the final garage bay from `+12.0 m` to `+0.5 m` in [trackside-assets.ts](src/host/render/trackside-assets.ts) to close the `12 m` right-side wall gap past Bay 22.
  - Added pit-exit island inner wall plotting to [inspect-track-aerial.mjs](scripts/inspect-track-aerial.mjs) and full-pit-lane Rapier barrier coverage checks + Kemmel clearance verification to [audit-track-3d.ts](scripts/audit-track-3d.ts).

- **2026-12-14** - 3–5% F1 Pace Balance Nerf for Real-World Spa Pole Calibration:
  - Trimmed F1 Corner Mode aero gain in [aero.ts](src/host/physics/aero.ts) (`+28%` low/mid `ClA` boost and `0.64x` `lowSpeedGainN`) and adjusted `REDBULL_RB22_2026` (`downforceClA = 6.55`, `dragCdA = 0.91`, tires `2.52 / 2.66` lat, `2.46 / 2.60` long) in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts) while leaving suspension geometry, aero balance, and keyboard trail-braking unchanged.
  - Updated RB22 downforce floor assertions in [test-rb22.ts](scripts/test-rb22.ts).

- **2026-12-14** - Full-Range High-Gain F1 Downforce Curve & Keyboard Trail-Braking Assist:
  - Replaced F1 Corner Mode aero scaling in [aero.ts](src/host/physics/aero.ts) with a monotonic high-gain curve (`+35%` low/mid `ClA` boost tapering `60 -> 240 km/h` plus a smooth `lowSpeedGainN` gain tapering `200 -> 350 km/h`) that drops to zero in Straight Mode / DRS while preserving X-Mode top speed.
  - Added keyboard-only F1 front trail-braking modulation (`-0.11` turning / `-0.15` straight slip target with up to `30%` steer bleed) and raised wheel force headroom (`5.5x` mass) in [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts); updated `REDBULL_RB22_2026` `downforceClA = 7.15`, tires (`2.68 / 2.82`), suspension springs (`148k / 168k`), ARBs (`138k / 148k`), and steering (`23.0°`, `0.44`) in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts).
  - Updated [test-rb22.ts](scripts/test-rb22.ts) with monotonic full-range F1 downforce checks (`60 -> 300 km/h`) and a `200 km/h` keyboard `100%` brake + turn trail-braking regression test.
  - Replaced `lowSpeedSuctionN` in [aero.ts](src/host/physics/aero.ts) with pure $v^2$ downforce physics (`+15%` low-speed Corner Mode camber tapering to `1.0x` by `200 km/h`, exact `2.25x` downforce growth from `200` to `300 km/h`), calibrated `REDBULL_RB22_2026` (`downforceClA = 6.05`, `46.8%` front balance, `44%` Straight Mode drag/downforce cut, `2.38 / 2.52` tire balance, `highSpeedLockFraction = 0.42`) in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts), and relaxed F1 `highSpeedScrubTaper` (`0.90`) in [assists.ts](src/host/physics/assists.ts) for `6.79 G` keyboard flat-out cornering at `260 km/h`.
  - Extended [test-rb22.ts](scripts/test-rb22.ts) with pure $v^2$ scaling, `+15%` low-speed camber, `-44%` Straight Mode cut, and `260 km/h` keyboard-filtered flat-out assertions.

- **2026-12-14** - F1 Low-Speed Downforce Boost & Spacebar Donuts Mode:
  - Upgraded F1 low/medium-speed Z-Mode downforce and ground-effect stall floor (`26 mm`) in [aero.ts](src/host/physics/aero.ts), calibrated ESP lateral grip ceiling in [assists.ts](src/host/physics/assists.ts), added roll-center force application offset in [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts), and rebalanced RB22 tyre grip, aero (`ClA = 5.45`, `47.8%` front), suspension, and steering lock (`22.0°`) in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts) (`60–160 km/h` cornering G increased from `1.88–2.76 G` to `3.73–5.64 G` with all 4 wheels planted).
  - Disabled conventional handbrake on F1 vehicles and implemented F1 Donuts mode (`SPACE + W + A/D`) across [drivetrain.ts](src/host/physics/drivetrain.ts), [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts), [hud.ts](src/host/render/hud.ts), [settings-modal.ts](src/host/ui/settings-modal.ts), and [main.ts](src/host/main.ts) with 1st-gear rev-limiter bounce and tight in-place pivot yaw (`2.97 rad/s`).
  - Added low/medium-speed cornering and F1 Donuts regression tests to [test-rb22.ts](scripts/test-rb22.ts).

- **2026-12-14** - RB22 Handling Fix (F1 BBW), 1:1 Multiclass Scale, 5-Compound Tyre Viewmodels & Custom 4-Color Livery Studio:
  - Fixed low/medium-speed lift-off and braking snap oversteer by preventing double-stacked `Drivetrain` regen when `profile.ers` handles MGU-K harvest ([drivetrain.ts](src/host/physics/drivetrain.ts)), scaling coast harvest gently by speed and steer angle ([rb22-f1-systems.ts](src/vehicles/redbull-rb22/rb22-f1-systems.ts)), implementing 2026 F1 Brake-By-Wire rear pressure relief and slip modulation ([raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts)), and calibrating RB22 yaw inertia (`1,180 kg·m²`) and brake bias (`59.5%`) in [rb22-profile.ts](src/vehicles/redbull-rb22/rb22-profile.ts).
  - Verified 1:1 FIA 2026 multiclass dimensions across `redbull_rb22_2026/model.glb` (`1.910 × 5.397 × 1.185 m`, `3.402 m` wheelbase) and axle hardpoint alignment (`< 5 mm`) in [test-rb22.ts](scripts/test-rb22.ts).
  - Added `'intermediate'` tyre compound physics and HUD/Setup support ([types.ts](src/common/types.ts), [drying-line.ts](src/host/physics/drying-line.ts), [car-setup.ts](src/common/car-setup.ts), [car-setup-modal.ts](src/host/ui/car-setup-modal.ts), [hud.ts](src/host/render/hud.ts)) paired with modular 3D sidewall and grooved tread viewmodels ([tyre-visuals.ts](src/host/render/tyre-visuals.ts)) wired live to [showroom-stage.ts](src/host/render/showroom-stage.ts), [car-mesh.ts](src/host/render/car-mesh.ts), pitstop service swaps, and [main-menu.ts](src/host/ui/main-menu.ts).
  - Expanded RB22 colorways to 10 presets ([rb22-livery.ts](src/vehicles/redbull-rb22/rb22-livery.ts)) and built an HSV Color Wheel 4-channel (`BASE`, `STRIPE`, `ACCENT`, `RIMS`) Custom Studio (`ColorWheelWidget`) with persistence and Factory texture restoration ([color-wheel.ts](src/host/ui/color-wheel.ts), [livery-system.ts](src/host/render/livery-system.ts), [main-menu.ts](src/host/ui/main-menu.ts), [main.ts](src/host/main.ts)).

- **2026-12-14** - 2026 Oracle Red Bull Racing RB22 Render, Showroom Alignment & Audio Fix:
  - Fixed `TypeError: origUv.clone is not a function` crash after `template.clone(true)` by moving RB22 original `THREE.Material` and `THREE.BufferAttribute` snapshots from `Object3D.userData` to `WeakMap` stores in [rb22-livery.ts](src/vehicles/redbull-rb22/rb22-livery.ts) and calling `backupOriginalModelState(clone)` in [vehicle-model-cache.ts](src/host/render/vehicle-model-cache.ts).
  - Updated [showroom-stage.ts](src/host/render/showroom-stage.ts) wheel extraction to align non-992 hubs directly to GLB `Wheel_Node_*` coordinates on the turntable, initialized per-vehicle default livery index in [car-mesh.ts](src/host/render/car-mesh.ts), added an explicit `redbull_rb22_2026` audio manifest in [vehicle-audio.ts](src/common/vehicle-audio.ts), updated [test-vehicle-audio.ts](scripts/test-vehicle-audio.ts) (`24` cars), and added a clone-cycle regression test in [test-rb22.ts](scripts/test-rb22.ts). Verified rendering live in browser (Showroom, livery swaps, and on-track driving).

- **2026-12-14** - Independent 2026 Oracle Red Bull RB22 Vehicle Integration:
  - Added self-contained `src/vehicles/redbull-rb22/` module (`rb22-profile.ts`, `rb22-f1-systems.ts`, `rb22-livery.ts`, `rb22-cockpit.ts`, `rb22-visuals.ts`) implementing 2026 FIA F1 specs (`768 kg`, `3.402 m` wheelbase, `400 kW` ICE + `350 kW` MGU-K 50/50 hybrid), **Active Aero (`Z-MODE` Corner ↔ `X-MODE` Straightline)** with `[TAB]` toggle, auto-cancel on brake/steer/lateral-G, and live articulated front/rear wing flaps, plus **2026 ERS & Boost/Overtake** (`4.0 MJ` battery, `8.5 MJ/lap` harvest limit, `[1]/[2]/[3]` Harvest/Balanced/Attack modes, `[ALT / ~]` Manual Override holding `350 kW` up to `337 km/h`, and 4 Hz FIA rear harvest flashing LED).
  - Processed the Sketchfab `2026 Redbull RB22` 4K GLB (`CC-BY 4.0`, Dave Love SketchFab) via [import-rb22.ts](scripts/car-pipeline/import-rb22.ts) + [process_rb22_glb.py](scripts/car-pipeline/process_rb22_glb.py) into `public/assets/cars/redbull_rb22_2026/model.glb` with triangle-level 4-wheel rig extraction, wing-flap pivots, dual-mode texture preservation + calibrated `RB22_WRAP_BOUNDS` custom wraps, and Draco compression.
  - Added `Rb22Cockpit` (butterfly F1 steering wheel, `10,500–14,800 RPM` shift LEDs, X-Mode/Boost status LEDs, OLED telemetry screen), F1 roll-hoop `TCAM` view in [cockpit-cam.ts](src/host/render/cockpit-cam.ts), F1 Active Aero/ERS strip in [hud.ts](src/host/render/hud.ts), and minimal surgical hooks across vehicle/physics/render registries.

- **2026-12-14** - Orthogonal Pit Garages/Pitwall, Real Garage Cavities, Full-Track Spa Continuity & Modal Reverse-Lock Fix:
  - Fixed left-handed `buildBasis` matrices in [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) to right-handed `makeBasis(left, trueUp, fwd)` (`det = +1`) so all 22 garage bays, pitwall timing stands, and the Race Control tower align cleanly orthogonal/parallel to the surveyed pit lane (`dot = 1.0000`), relocated Race Control behind the garage back wall, and built real architectural cavities across all 22 bays (full-depth open bays + `2.0 m` recessed shutter portals, `41 <= 60` draw calls).
  - Updated [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts) and [trackside-assets.ts](src/host/render/trackside-assets.ts) to remove pre-bypass Armco hooks, seal `Pit_Outer_Wall` junctions (`0.00 m` seam), guard legacy speed-limit bars on surveyed layouts, and sweep inner Bus Stop peel-off and Kemmel pit-exit white blend lines onto the racing asphalt while outer boundaries merge flush.
  - Smoothed all Spa barrier curves (`max ΔL=1.10m`, `ΔR=1.30m`) and completed Pouhon T11 and Courbe Paul Frère kerbs/runoffs in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs), upgraded [inspect-track-aerial.mjs](scripts/inspect-track-aerial.mjs) and [audit-track-3d.ts](scripts/audit-track-3d.ts) with runoff color layers, sector zooms, orthogonal orientation checks, and 22-bay 3D raycast cavity checks.
  - Fixed `ESC` / `Y` modal reverse bug in [main.ts](src/host/main.ts) by asserting `setReverseLock(true)` with stationary handbrake hold and `clearDrivingInput()` when any modal is active, covered by a regression test in [test-stage2-pit-and-assets.ts](scripts/test-stage2-pit-and-assets.ts).

- **2026-12-13** - Full-Track 3D Audit Pass & Zero-Overlap Spa Geometry Fix:
  - Created [audit-track-3d.ts](scripts/audit-track-3d.ts) verifying full 3D Rapier colliders, Three.js pit meshes, DEM terrain spills, open-bay garage drive-out raycasts, overhead pit overhangs, barrier offsets, and grandstand/building clearances (`0` violations across `1,399` track samples and `356` pit stations on `spa_francorchamps`; `38 <= 60` draw calls) and upgraded [inspect-track-aerial.mjs](scripts/inspect-track-aerial.mjs) with surveyed pit buildings and grandstands.
  - Collapsed pit-side `Main_Track_Mesh` embankment reach to zero inside `barrierBypassRanges` and flattened `openEdgeRanges` edges in [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts); expanded [terrain.ts](src/host/render/terrain.ts) DEM corridor welding radius cleanly outside every barrier plus cell margin (`0` terrain spills).
  - Restricted `Pit_Track_Infill` strictly to the track-to-pit-inner island, kept `Pit_Outer_Wall` outward of pit tarmac and split cleanly around the 22-bay pit building frontage, prevented `Pit_Island_Inner_Wall` chord bridging at Raidillon crest, removed all in-pit lollipop posts/booms in [trackside-assets.ts](src/host/render/trackside-assets.ts), anchored garages strictly `2.0 m` outside the surveyed pit roadway edge with flush zero-overhang eaves in [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts), fixed `lookupBarrierOffsetAtDist()` to add `halfW + 1.25`, added pit-roadway footprint exclusion to [circuit-architecture.ts](src/host/render/circuit-architecture.ts), and removed duplicate/encroaching `'Stand F1'` / `'Stand Endurance'` plus mid-runoff synthetic tyre walls in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs).

- **2026-12-13** - Stage 2 Modular Trackside Assets, Drive-Out Garages, Ignition-Cut Pit Limiter & Racing HUD:
  - Extended [circuit-features.ts](src/common/circuit-features.ts) with `barrierZones`, `GrandstandStyle`, `KerbProfileStyle`, and garage/pitwall options; created [modular-trackside-assets.ts](src/host/render/modular-trackside-assets.ts) (`buildModularBarrierZones`, `buildModularPitComplex`, `assignPlayerGarageIndex`, and 8×4 number atlas batching) integrated in [trackside-assets.ts](src/host/render/trackside-assets.ts) and [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs) (`22` garages/stalls on Spa in `41` draw calls, zero fabricated text signs).
  - Upgraded `buildGrandstands()` and empty bridge label skipping in [circuit-architecture.ts](src/host/render/circuit-architecture.ts).
  - Implemented throttle-only ignition-cut `setPitLimiter()` and `setTireCompound()` in [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts) plus [pit-manager.ts](src/host/gameplay/pit-manager.ts) for speeding enforcement (`+5 s` / `+15 s` / Qualifying invalidation), `fow_auto_pit_limiter` toggle, and stationary pit-box servicing.
  - Added 4-corner Tyre/Fuel/Limiter HUD card, LMU proximity radar (`updateProximityRadar`), `[F]` Pitstop MFD, and garage banner in [hud.ts](src/host/render/hud.ts) & [host.css](src/host/host.css); added `AUTO PIT LIMITER` control to [settings-modal.ts](src/host/ui/settings-modal.ts); and wired Qualifying start-in-garage (`[Y]` `CarSetupModal` in garage), `[L]` limiter, `[F]` MFD, and radar in [main.ts](src/host/main.ts).
  - Updated [test-spa-realism.ts](scripts/test-spa-realism.ts) and added [test-stage2-pit-and-assets.ts](scripts/test-stage2-pit-and-assets.ts) validating no artificial braking (`166.8 km/h` after `1.0 s` coast from `200 km/h`), `59.4 km/h` steady limiter speed, speeding penalties/service, unobstructed open-bay drive-out raycast, catch-fence/tyre-wall/pitwall barriers, and styled grandstands.

- **2026-12-13** - Smooth C1 Trimesh Spa Pit Lane, Flush Entry/Exit, Raidillon Right Runoff, Aerial Inspector & Pit/Track Isolation:
  - Removed raw centerline routing stubs in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs) and [features.json](tracks/spa_francorchamps/features.json), clamped every station to `latDr >= halfW + widthM * 0.5` (`+0.051 m` min clearance, zero main-track intrusion), opened Driver-Right Raidillon crest runoff (`wallEndM: 1335 m`, `21.1 m` runoff width, `exitEndM: 1630 m`), and smoothed pit elevations (`90` passes, `0.0400 m` max jerk vs prior `1.2600 m` La Source chord cliff).
  - Upgraded `buildConfiguredPitLane()` in [trackside-assets.ts](src/host/render/trackside-assets.ts) to `1.25 m` C1 Catmull-Rom upsampling with continuous Rapier `TriMesh` colliders on `Pit_Roadway_Deck` and `Pit_Track_Infill` chunks (replacing `365` unpitched floor cuboids), `0.000 m` vertical entry/exit seam ramps, smooth `2.5 m` curved walls/lines, `getPitRespawnPose()`, and half-width-isolated `isInPitLane()`.
  - Isolated pit-lane breach detection, stationary pit-box stuck checks, multiplayer ghosting, and in-pit respawns in [main.ts](src/host/main.ts), and extended [track-surface-resolver.ts](src/host/streaming/track-surface-resolver.ts) so the open Raidillon right runoff resolves `'asphalt'`.
  - Built reusable 26-circuit aerial blueprint generator [inspect-track-aerial.mjs](scripts/inspect-track-aerial.mjs) and interactive Esri World Imagery satellite overlay viewer [aerial-inspector.html](public/tools/aerial-inspector.html).
  - Expanded [test-spa-realism.ts](scripts/test-spa-realism.ts) to verify zero track intrusion, `0.0400 m` pit smoothness, Raidillon runoff asphalt, `TriMesh` colliders, tight-track `isInPitLane()` isolation, and in-pit respawns.

- **2026-12-13** - Surveyed Non-Parallel Spa Pit Lane, Full White-Line Tracing & Terrain Cliff Eradication:
  - Fixed global terrain/embankment cliff bugs in [terrain.ts](src/host/render/terrain.ts) (`minStackY` `60 m -> 24 m` + `roadwayPoints` terrain welding) and [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts) (`minOtherY` `dSq < 48*48`, `12 m` `barrierBypassRanges` embankment blend, `openEdgeRanges` track boundary breaks, and legacy chevron/blend toggle when `roadwayPoints` is present).
  - Extended [circuit-features.ts](src/common/circuit-features.ts) with `CircuitPitRoadwayNode`, `roadwayPoints`, `openEdgeRanges`, `speedLimitStartM`, `speedLimitEndM`, and `tealRunoffZones`, and baked the 107-node OSM Spa pit roadway (`Way 323851541` + `Way 126807525`) resampled to 366 stations into [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs) and [features.json](tracks/spa_francorchamps/features.json).
  - Built continuous surveyed pit geometry in [trackside-assets.ts](src/host/render/trackside-assets.ts) (`Pit_Outer_Wall`, `14 m` `Pit_Outer_Apron`, chunked `Pit_Track_Infill`, `Pit_Track_Side_Wall`, `Pit_Island_Inner_Walls`, `Pit_Teal_Runoff` Bus Stop + La Source wedges, `Pit_Roadway_Deck`, continuous outer/inner/entry/Kemmel-blend/fast-lane white lines, `60`/`END 60` bars & signs, and full Rapier floor/wall/seal colliders) and updated [track-surface-resolver.ts](src/host/streaming/track-surface-resolver.ts) with surveyed pit segment distance projection.
  - Expanded [test-spa-realism.ts](scripts/test-spa-realism.ts) to verify non-parallel offsets, zero DEM craters, `0.139 m` max embankment step, zero building overlap (`min=29.7 m`), surveyed surface resolution, and batched `39` draw calls.

- **2026-12-13** - Bus Stop Down-Then-Up Elevation & Sealed La Source Pit-Exit Turn Geometry:
  - Re-anchored Bus Stop Chicane elevation (`6,520–6,993.6 m`) in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs) and [osm_spa_francorchamps.json](tracks/spa_francorchamps/osm_spa_francorchamps.json) to dip downhill into T18–T19 (`415.18 m` crest -> `412.62 m` trough) and climb `+4.4%` uphill exiting T19 onto the Start/Finish straight (`jerk = 0.0468 m`).
  - Cosine-tapered F1 straight `leftBarrierM` (`13.0 -> 6.9 m` over `240–335 m`) and updated `hairpinBypass` (`335–455 m`, `12.2 -> 11.2 m`, `6.4 m` wide) + Endurance `leftBarrierM = 6.65 m` in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs) and [features.json](tracks/spa_francorchamps/features.json) so track Armco locks directly onto the bypass outer wall (`15.40 m` at entry, `14.40 m` at exit) with zero drive-off gaps.
  - Upgraded `buildConfiguredPitLane()` in [trackside-assets.ts](src/host/render/trackside-assets.ts) with indexed `buildContinuousWallGeometry()` and `buildContinuousRibbonGeometry()` helpers (`24` Hermite segments), matched linear tarmac (`0.15, 0.16, 0.18`), fixed `Pit_Hairpin_Island_Fill` `+up` winding, stopped fast-lane divider at `s = 225 m`, sized the `END 60` red bar to `6.2 m`, and added `1.6 m` overlapping barrier + junction seal colliders.
  - Expanded [test-spa-realism.ts](scripts/test-spa-realism.ts) with Bus Stop down-then-up dip/grade checks and La Source outer Armco alignment assertions.

- **2026-12-13** - Spa-Francorchamps Full 7 km Elevation, Aerial Bus Stop & La Source Pit Continuity, DEM Welding & Zero Track Buildings:
  - Replaced noisy full-lap SRTM elevations across all 1,399 Spa samples in [osm_spa_francorchamps.json](tracks/spa_francorchamps/osm_spa_francorchamps.json) via closed-loop PCHIP + Laplacian fairing (`369.0–469.5 m`, Raidillon crest @ `1,365 m`, smoothed No-Name/Stavelot/Blanchimont/Bus Stop) in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs).
  - Removed the oversized synthetic `spa_raidillon` landmark and filtered out OSM buildings intersecting tracks (`>= 18.0 m` footprint check in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs); `>= 14.5 m` rotated-corner check in `CircuitArchitecture.buildInstancedBuildings()`).
  - Traced aerial Bus Stop (`6,690–6,845 m`) and La Source (`335–460 m`) barrier/verge transitions cleanly in [features.json](tracks/spa_francorchamps/features.json), added a continuous inside La Source concrete wall + flat paved island fill + 16-segment curved pit bypass deck in [trackside-assets.ts](src/host/render/trackside-assets.ts), kept `barrierBypassRanges` embankments flat/paved in [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts), and widened `CircuitTerrain` pit-corridor welding (`28 m`) in [terrain.ts](src/host/render/terrain.ts).
  - Expanded [test-spa-realism.ts](scripts/test-spa-realism.ts) to validate full-lap Spa grades, building clearances, DEM pit-building sculpting, and La Source bypass detection.

- **2026-12-12** - Circuit de Spa-Francorchamps 1:1 Realism & Per-Wheel Surface Physics Pass (incl. Bus Stop Elevation, Full Spa Pit Exit & Matte Signage):
  - Fixed SRTM elevation crater across Spa's Bus Stop Chicane (`6,625–6,855 m` -> smooth `415.3–416.4 m`, `+2.4%` F1 straight climb to La Source) in [osm_spa_francorchamps.json](tracks/spa_francorchamps/osm_spa_francorchamps.json) via PCHIP + Laplacian fairing in [calibrate-spa-features.mjs](scripts/calibrate-spa-features.mjs).
  - Updated Spa's unique F1 pit lane ([features.json](tracks/spa_francorchamps/features.json), [trackside-assets.ts](src/host/render/trackside-assets.ts), [track-mesh-generator.ts](src/host/streaming/track-mesh-generator.ts), [track-surface-resolver.ts](src/host/streaming/track-surface-resolver.ts)): opens BEFORE Bus Stop T19 (`6,765 m`), bypasses inside La Source (`348–452 m`) on a dedicated Hermite curved asphalt deck + suppressed main-track Armco (`345–455 m`), runs down Endurance and up Eau Rouge/Raidillon, and releases onto Kemmel Straight after Raidillon crest (`1,355–1,430 m`).
  - Strengthened grass (`frictionMultiplier: 0.34`, `rollingResistanceCoeff: 0.065`) and gravel (`frictionMultiplier: 0.42`, `rollingResistanceCoeff: 0.420` + speed-squared gravel plowing drag) in [materials.ts](src/host/physics/materials.ts) and [raycast-vehicle.ts](src/host/physics/raycast-vehicle.ts).
  - Converted braking boards, pit signage, and overhead bridge banners ([trackside-assets.ts](src/host/render/trackside-assets.ts), [circuit-architecture.ts](src/host/render/circuit-architecture.ts)) to reflection-free matte `MeshBasicMaterial` with lowered `envMapIntensity` on structural supports and grandstands so signs remain legible in all lighting presets.
  - Added optional `kerbZones` (`driverSide`) and `pitLane` schema fields plus `hasExplicitKerbAt()`, `isDistanceInWrappedRange()`, and `mapRunoffCodeToSurface()` helpers in `src/common/circuit-features.ts`.
  - Created `src/host/streaming/track-surface-resolver.ts` and wired `RaycastVehicle.setSurfaceResolver()` (`src/host/physics/raycast-vehicle.ts`, `src/host/main.ts`) so streamed chunks apply distinct per-wheel asphalt, serrated rumble-kerb, grass, and gravel grip, drag, and speed-coupled bump excitation (while keeping asphalt smooth at `0.0`).
  - Calibrated Spa-Francorchamps section widths (`14.5 m` F1 straight, `12.5–13.5 m` racing corners), FIA off-track tolerance (`1.40 m`), all 16 real corner/straight landmarks, 29 explicit Belgian red/yellow kerb zones, noise-free runoff/gravel traps, and `spa_raidillon` overlook placement at `1,280 m`.
  - Expanded `scripts/test-spa-realism.ts` to validate Bus Stop elevation, Raidillon pit exit, live `RaycastVehicle` grass/gravel coast-down physics, matte glare-free signage, and batched draw calls.

- **2026-12-12** - Logged Nordschleife Visual & Track-Detail Quality Benchmark:
  - Recorded the user's reference target (*Your Nürburgring Record* Unity browser track detail: trees, barriers, trackside buildings, 3D kerb physics, and grass physics) in [idea.md](idea.md) and documented the sanctioned open-licensed / LiDAR+OSM asset paths and feasibility constraints in [spec.md](spec.md).

- **2026-12-08** - Phone Controller Stripped from Host, UI & Server:
  - Deleted `controller.html`, `src/controller/`, `src/host/net/host-server.ts`, `src/server/pair-signal-store.ts`, `scripts/test-mobile-steering.ts`, and `scripts/test-ws.ts`.
  - Removed phone QR pairing modals, header/HUD pairing badges, `HostNetworkBridge`, `/api/pair/*` routes, `/api/network-info`, the `role=host/controller` WebSocket bridge, `/controller` rewrite, and `qrcode` from `src/host/main.ts`, `src/host/ui/main-menu.ts`, `src/host/render/hud.ts`, `src/host/ui/leaderboard-modal.ts`, `src/host/auth/driver-manager.ts`, `src/host/host.css`, `src/server/api-dispatcher.ts`, `vite.config.ts`, `vercel.json`, and `package.json`.
  - Updated `scripts/test-paddock-lobby-flow.ts`, `scripts/test-phase-II-A.ts`, and `scripts/test-phase1.ts` to match the phone-free desktop runtime without altering WebRTC multiplayer, accounts, or physics.

- **2026-12-08** - Deep-Pitch Worklet Calibration, Post-Lift Exhaust Gargle & Transaxle Rebalance:
  - Updated `buildWorkletVehicleConfig()` (`src/common/vehicle-audio.ts`) across all 23 cars with longer header/collector waveguides (`2.65 / 2.88 / 3.85 ms` for `porsche_911_rsr_19_992`), lower exhaust/intake formants (`1180 Hz` / `410 Hz`), `3400 Hz` pipe damping, and a `3600 Hz` worklet gearbox low-pass ceiling.
  - Re-voiced `public/audio/engine-worklet.js` with zero-mean bipolar exhaust blowdown/rarefaction pulses, cylinder expansion body + per-cylinder scavenging asymmetry, direct cam-overlap crank-order growl, a resonant `140–380 Hz` lift-off/overrun exhaust gargle burst generator, `0.52x` gear-mesh pitch scaling with engine-dominant bus balance (`1.05` engine vs. `0.24`/`0.31` transaxle), and a `4100 Hz` stereo helmet-mic roll-off SVF.
  - Added `< 500 Hz` spectral warmth ratio and throttle-lift overrun gargle assertions to Step 7 in `scripts/test-vehicle-audio.ts`.

- **2026-12-08** - Real-Time AudioWorklet Physical Combustion, Exhaust Waveguide & Straight-Cut Transaxle Engine:
  - Created `public/audio/engine-worklet.js` (`EnginePhysicsWorkletProcessor`) running sample-accurate 720-degree 4-stroke per-cylinder exhaust blowdown and intake suction events, dual L/R header and collector digital waveguides with one-pole wall damping, Cytomic ZDF state-variable formant/intake filters, delayed ignition-cut shift bangs + dog-ring strikes + pneumatic hiss, anti-aliased straight-cut spur gear whine with shaft runout modulation + continuous final-drive whine, carbon tub asphalt rumble, and helmet-mic preamp saturation.
  - Added `WorkletEngineConfig` and `buildWorkletVehicleConfig()` in `src/common/vehicle-audio.ts` covering all 23 vehicles with dedicated crank-angle and cylinder-bank topologies (`porsche_911_rsr_19_992` calibrated directly to *"Driver's Eye on the Nürburgring Nordschleife - Porsche 911 GT3 R"*).
  - Integrated `AudioWorkletNode` into `EngineAudioSynth` (`src/host/audio/engine-synth.ts`) with zero legacy oscillator bleed when active, seamless ducking if multi-RPM recorded stems load in `AudioSampleManager`, and unchanged Chase Cam onboard + wind mixing.
  - Expanded `scripts/test-vehicle-audio.ts` with 23-car physical config validation and an in-process headless `EnginePhysicsWorkletProcessor` DSP stability test across Idle, WOT, Upshift, and Overrun states.

- **2026-12-08** - Multiplayer Wrong-Way Auto-Ghost, Live P2P Ping/Relay Status & Onboard Audio Engine Upgrade:
  - Added `WrongWayMonitor` (`src/host/gameplay/wrong-way.ts`), `#hud-wrong-way-banner` (`src/host/render/hud.ts`, `src/host/host.css`), lap invalidation, and automatic multiplayer ghosting in `HostApp` (`src/host/main.ts`) so cars driving against the track cannot collide head-on with racers.
  - Added WebRTC DataChannel `__ping`/`__pong` RTT tracking (`src/host/net/webrtc-lobby.ts`) and `LOCAL` / `P2P <ms>` / `RELAY` / `SYNC` transport pills in Paddock (`src/host/ui/main-menu.ts`), HUD RTT readout, and the F4 performance overlay (`src/host/render/hud.ts`).
  - Upgraded `EngineAudioSynth` (`src/host/audio/engine-synth.ts`) with custom `PeriodicWave` combustion voices, `0.5x` crank-order boxer sub-growl, bank micro-detune flutter, firing-rate AM combustion turbulence noise, throttle butterfly low-pass + intake/exhaust collector formants, `44 ms` carbon cabin impulse convolver, rigid valvetrain metallic top-end, discrete overrun exhaust crackle pops, and sinusoidal straight-cut sequential gear whine.
  - Calibrated `porsche_911_rsr_19_992` (`src/common/vehicle-audio.ts`) to 4.2L flat-6 boxer ratios `[1.0, 1.5, 2.0]` with `5400 Hz` transaxle whine headroom, and updated Chase Cam (`getCameraAudioMix`) to keep 100% of onboard engine/gearbox audio plus dual-band exterior wind rush.
  - Added regression checks in Step 11 of `scripts/test-paddock-lobby-flow.ts` and `scripts/test-vehicle-audio.ts`.

- **2026-12-08** - Vercel Runtime Cache Write Optimization (Heartbeat Gating, Stream Zero-Write Polls & Adaptive Client Polling):
  - Updated `SharedSignalRoomStore` (`src/server/signal-room-store.ts`) to gate `setPeer` (`15 s` heartbeat), `setMeta` / `setIndex` (`25 s` heartbeat unless room state changed), and `refreshPublicIndex` (no-op for private rooms once unlisted), cutting empty `poll()` calls to `0` cache writes and HTTP `send()` relays from `4` writes to `1` write.
  - Skipped redundant `cache.delete()` calls in `poll()` on empty message streams or streams containing only coalesced ephemeral telemetry (`peer_pose_relay`, `race_timing_update`, `race_timing_snapshot`), while preserving one-shot draining and deletion for critical control signals.
  - Updated `WebRTCMultiplayerLobby` (`src/host/net/webrtc-lobby.ts`) adaptive poll intervals (`1000 ms` initial join, `1500 ms` solo lobby, `2000 ms` connected P2P, `330 ms` HTTP relay, `5000 ms` background/hidden tab) and throttled HTTP pose/timing relay intervals (`330 ms` / `1000 ms` with `350 ms` Hermite relay buffer).
  - Updated `scripts/test-paddock-lobby-flow.ts` with Step 10 Runtime Cache write-budget assertions and rebuilt `api/[...route].js`.

- **2026-12-06** - Immediate Grid Opponent Pre-Placement, Grid Hold Visibility & Frame-1 Pose Flush:
  - Added `computeSpawnQuaternion()` (`src/host/gameplay/race-start.ts`) matching `RaycastVehicle`'s slope-aligned spawn quaternion math.
  - Added `StagedGridPose`, `placePeersOnGrid()`, `clearStagedGridPoses()`, `setGridStagingActive()`, and `flushImmediatePose()` to `WebRTCMultiplayerLobby` (`src/host/net/webrtc-lobby.ts`), keeping remote cars visible on their grid boxes with brake lights lit throughout grid-sync loading and red-light countdowns until live P2P/HTTP poses take over.
  - Wired grid pre-placement before warmup render, live `setGridStagingActive(isProcedureActive)`, and frame-1 `flushImmediatePose()` into `HostApp` (`src/host/main.ts`), plus Step 9 validation in `scripts/test-paddock-lobby-flow.ts`.

- **2026-12-06** - Reverse Gear Fix, Multiplayer HTTP Timing Relay, Hermite Relay Buffer & Single-Region Cache:
  - Fixed reverse gear double-negative torque in `Drivetrain` (`src/host/physics/drivetrain.ts`) by using `-Math.abs(reverse)`, evaluating `inReverse` after Neutral/Reverse transitions, handling reverse rev-limiter drag, and aligning LSD power/coast detection plus reverse axle torque clamping in `RaycastVehicle` (`src/host/physics/raycast-vehicle.ts`).
  - Added HTTP relay fallback (`race_timing_update` / `race_timing_snapshot`) in `WebRTCMultiplayerLobby` (`src/host/net/webrtc-lobby.ts`) with server-side latest-only coalescing in `SharedSignalRoomStore` and `DriverDatabase`, so Relative and Live Timing update even without an open P2P `DataChannel`.
  - Updated `HermiteTrajectoryInterpolator` (`src/host/net/webrtc-lobby.ts`) so `'relay'` mode uses `maxGapResetMs = 1600` and preserves its `260 ms` buffer delay instead of wiping snapshots on `240 ms` HTTP poll jitter.
  - Raised peer staleness timeout in `SharedSignalRoomStore` (`STALE_PEER_MS = 45000`, refreshing `lastSeen` on `send()`), added poll auto-rejoin on expired rooms in `pollSignalBroker()`, and pinned `"regions": ["pdx1"]` in `vercel.json` so all clients share one regional Runtime Cache.
  - Added regression coverage in `scripts/test-driving-controls.ts` and Step 8 of `scripts/test-paddock-lobby-flow.ts`.

- **2026-12-06** - Multiplayer Opponent Visibility Fix (WebRTC Glare Guard, Auto-Recovery & HTTP Pose Relay Fallback):
  - Updated `WebRTCMultiplayerLobby` (`src/host/net/webrtc-lobby.ts`) to tag offers/answers/ICE with monotonically increasing `offerEpoch`, enforce a 4 s offer cooldown so simultaneous `activePeers` + `webrtc_offer_request` never triggers double-offer glare, retry stalled or failed connections automatically, adapt signaling poll intervals (`220 ms` while establishing transport), and add an automatic HTTP `peer_pose_relay` fallback + adaptive `HermiteTrajectoryInterpolator` relay buffer whenever direct P2P `DataChannel` cannot punch through NAT/firewalls.
  - Added server-side latest-only coalescing for `peer_pose_relay` messages in `SharedSignalRoomStore` (`src/server/signal-room-store.ts`) and `DriverDatabase` (`src/server/db/driver-database.ts`) so high-frequency pose updates never evict critical SDP/ICE or race-start signaling.
  - Extended `scripts/test-paddock-lobby-flow.ts` with Step 7 validating glare prevention, stale-epoch filtering, server pose coalescing, relay visibility, and direct P2P handoff.

- **2026-12-06** - Fuji Speedway Start/Finish Main Straight Alignment & OSM Projection Fix:
  - Updated `rotateToStartFinish()` (`scripts/track-pipeline/fetch-osm.ts`) to project target `startFinish` GPS coordinates onto closed-loop polyline segments rather than sparse raw OSM vertices, preventing long straights from snapping S/F onto nearby infield corners.
  - Updated `fuji` config in `scripts/track-pipeline/circuits.json` (`startFinish` at `35.372656, 138.927806`, `startFinishHeadingDeg: 51`), rotated `tracks/fuji/osm_fuji.json` and per-sample arrays in `tracks/fuji/features.json` by 524 samples onto the Main Straight between Main Grandstand and Pit Building A, regenerated `tracks/fuji/centerline.bin`, `tracks/fuji/manifest.json`, `tracks/fuji/circuit-config.json`, `public/assets/track/fuji.svg`, and `src/common/track-hologram-previews.json`, and updated Fuji corner callout fractions in `src/host/render/track-hologram.ts`.

- **2026-12-06** - Track Flashcard Gallery Carousel & Click-to-Reveal 3D Circuit Inspector:
  - Reworked Stage `01 / TRACK` in `src/host/ui/main-menu.ts` and `src/host/host.css` into a two-state Browse Gallery (`trackViewMode = 'gallery'`) and 3D Hologram Map Inspector (`trackViewMode = 'inspect'`).
  - Replaced forced `scrollIntoView({ inline: 'center' })` snapping and pointer-swipe step interception with an unconstrained horizontal flashcard scroller (`overflow-x: auto`, `overscroll-behavior-x: contain`, `scroll-snap-type: none`) supporting native macOS two-finger touchpad horizontal swipes, mouse vertical-wheel panning, pointer drag, directional buttons, keyboard arrows, and series filter pills (`ALL`, `F1 / GP`, `ENDURANCE`, `GT / SPRINT`, `IMSA / US`) while preserving scroll offset across inspects.
  - Built icon-backed circuit flashcards displaying each track's 2D layout preview (`/assets/track/*.svg` or inline schematic fallback), discipline badge, `SELECTED` indicator, location pin icon, length icon, corners icon, elevation icon, and description.
  - Hid the 3D track hologram backdrop (`ShowroomStageMode = 'mode'`) while browsing flashcards and revealed the full interactive 3D circuit hologram + corner pins + camera controls upon clicking a card, with `← ALL TRACKS` (or `Esc`) returning cleanly to the gallery.

- **2026-12-06** - ACC-Style Dynamic Car Setup System (Phase A Physics + Phase B Progressive UI & Account Presets):
  - **Phase A Physics (`src/common/car-setup.ts`, `tire-model.ts`, `aero.ts`, `brakes.ts`, `assists.ts`, `drivetrain.ts`, `raycast-vehicle.ts`):** Added Pacejka non-linear tire load sensitivity (`Fz` exponent decay), real front/rear Anti-Roll Bar load transfer forces, smart critical-damping-floored 4-way dampers (slow/fast bump & rebound around `0.06 m/s` knee with zero wobble), tunable bumpstop range/rate, separate ride heights feeding live rake & front diffuser stall into `Aerodynamics`, low-drag (`0..20 deg`) wing + splitter + duct aero tuning, progressive non-compounding gear spreads (`CLOSE` / `STANDARD` / `OVERDRIVE`) + direct per-gear `customGearRatios` + track final drive, hot tire PSI + toe + caster/roll dynamic camber, differential preload/power/coast lock, brake pads `1..4` & ducts `0..6`, TC1/TC2 cut level, ABS level, steering ratio, and ECU maps (`quali`, `race`, `fuel_save`, `wet`).
  - **Phase B Progressive UI/UX & Account Presets (`car-setup-modal.ts`, `car-setup-modal.css`, `main-menu.ts`, `host.css`, `settings-modal.ts`, `main.ts`, `driver-database.ts`, `setup-store.ts`, `api-dispatcher.ts`, `driver-manager.ts`):** Built an accessible `<dialog>` garage restricted cleanly to Showrooms & Multiplayer Paddock (no mid-lap editing in Pause Settings), featuring instant-apply **Simple** presets (`DEFAULT`, `HIGH SPEED`, `HIGH DOWNFORCE`, `WET WEATHER` + quick essentials + saved setups), **Advanced** 6-tab ACC editor with direct individual gear ratio steppers & speeds, live balance/Vmax strip, compare deltas, Race Engineer hints, single-row Settings footer (`flex-wrap: nowrap`), and account-bound censored preset storage (`/api/setups`, `/api/setups/delete`) usable across all circuits.
  - Added verification suite `scripts/test-car-setup.ts` (`npm run test:setup`).

- **2026-12-06** - Automatic Sequential Gearbox `1 <-> 2` Anti-Hunt & Ratio-Aware Hysteresis Fix:
  - Updated `Drivetrain` (`src/host/physics/drivetrain.ts`) with per-gear ratio-aware downshift ceilings (`postUpshiftRpm = upshiftRpm * (currentRatio / lowerRatio)`), separate accelerating vs braking/coasting deadbands, `0.55 s` post-upshift and `0.25 s` post-downshift anti-hunt inhibit timers, bounded auto-blip RPM below upshift RPM, and profile-relative `setUpshiftRpm`/`setFinalDriveRatio` setup clamps.
  - Added automated regression checks in `scripts/test-driving-controls.ts` covering all 23 vehicles and full 240 Hz Rapier `RaycastVehicle` straight-line acceleration, modulated corner-exit acceleration, and heavy braking.

- **2026-12-06** - Per-Car Bespoke Audio Architecture & Race-Only Vehicle Roster Cleanup:
  - Replaced generic V6/V8/V10 audio templates with per-car manifests (`src/common/vehicle-audio.ts` + optional `/assets/cars/<vehicleId>/audio.json` override, with template file at `public/assets/cars/porsche_911_rsr_19_992/audio.json`) covering engine on/off-throttle RPM sample bands, rev-up transients, rev-down overrun, straight-cut/diff drivetrain whine, upshift/downshift events, starter ignition, and hybrid/battery electric motors.
  - Upgraded `AudioSampleManager` (`src/host/audio/sample-manager.ts`) and `EngineAudioSynth` (`src/host/audio/engine-synth.ts`) with multi-RPM equal-power sample crossfading, per-car formant filtering, distinct rev-up/rev-down channels, per-gear tooth mesh whine, and hybrid deploy/regen oscillation.
  - Removed non-track, street-legal, sandbox, and Carrera Cup vehicles (`porsche_992_gt3_street`, `porsche_911_gt3_cup_992`, `autorickshaw_tuk_tuk`, `tuk_tuk_turbo_hayabusa`), associated asset folders, livery entries, and `CUP`/`STREET`/`SANDBOX` menu filters across `src/common/vehicle-registry.ts`, `src/common/content-registry.ts`, `src/host/render/cockpit/types.ts`, `src/host/render/livery-system.ts`, and `src/host/ui/main-menu.ts`.
  - Added unit/regression suite `scripts/test-vehicle-audio.ts` (`npm run test:audio`).

- **2026-12-06** - ACC-Style Multiplayer HUD Cleanup, TURN Relay Fallback, Remote Car Lights & Nameplates, Physical-Only Dirty Air & Tier 2 Web Worker Meshing:
  - Removed all slipstream visual/HUD badges (`#hud-slipstream-tag` `DRAFT +XX%`), stripped HUD emojis, and redesigned the multiplayer overlay in clean ACC/Swiss style with a live Relative gap box (`#hud-relative-box` + `buildRelativeStandings` in `src/host/gameplay/race-timing.ts`).
  - Added `/api/ice-servers` TURN relay fallback endpoint (`src/server/ice-servers.ts`, `src/server/api-dispatcher.ts`) + shared browser cache client (`src/common/ice-servers.ts`) wired into `WebRTCMultiplayerLobby`, `HostNetworkBridge`, and `controller.ts`.
  - Packed brake light (`1 << 4`) and headlight (`1 << 5`) states into V4 `contactMask` and added per-rig emissive brake/tail/headlight materials plus distance-scaled `THREE.Sprite` driver nameplates (`#NUM TAG`) on `RemoteCarRig` (`src/host/render/remote-car-rig.ts`).
  - Deepened physical close-wake dirty-air washout (`frontDownforceLoss` up to `0.24` single car / `0.32` train, `rearDownforceLoss` up to `0.08`, subtle wake turbulence fluctuation) in `src/host/physics/multiplayer-physics.ts` and `src/host/physics/aero.ts`.
  - Added Tier 2 Web Worker chunk meshing (`src/host/streaming/track-mesh.worker.ts`, transferable `ChunkRawBuffers` in `TrackMeshGenerator`, `getSculptedHeightField()` in `CircuitTerrain`, and async lookahead pre-warming in `NordschleifeChunkStreamer`).
  - Recorded realism audio decisions in `idea.md` and `spec.md`: sampled real onboard engine audio target, and physical 3D kerb geometry/surfaces strictly before kerb rumble audio.

- **2026-12-04** - Symmetric Lobby Discovery, Synchronized Grid-Loaded Lights Barrier & Painted Grid Box Fix (Local-Only):
  - Added `peerDetails` (`{ peerId, driverTag, isHost }`), raised loading-safe stale peer TTL to `15000 ms`, and persisted race config metadata on `race_start_launch` / `race_start_qualifying` across `src/server/signal-room-store.ts` and `src/server/db/driver-database.ts`.
  - Updated `WebRTCMultiplayerLobby` (`src/host/net/webrtc-lobby.ts`) to run `reconcileActivePeers()` symmetrically for Guests and Host (creating passive sessions immediately, requesting dropped offers via `webrtc_offer_request`, deduplicating `race_start_launch`, and hiding silent meshes without removing peers while connected).
  - Added a grid-loaded synchronization barrier (`waitForGridSync` / `releaseSynchronizedStart()` in `src/host/gameplay/race-start.ts`, `notifyLocalGridLoaded()` -> `race_grid_loaded` -> `race_lights_go` in `WebRTCMultiplayerLobby`, wired in `src/host/main.ts`) so slow-loading drivers never get left behind at launch.
  - Fixed closing-segment distance wrap interpolation and widened painted FIA grid box bands (`0.90 m` per `0.83 m` sub-step) in `src/host/streaming/track-mesh-generator.ts`.

- **2026-12-04** - Winter Multiplayer Contact Solver, Aerodynamic Slipstream & Ghost Guard (Local-Only):
  - Created `src/host/physics/multiplayer-physics.ts` exporting `resolvePeerVehicleContacts()` (240 Hz planar XZ OBB SAT de-penetration with equal-mass `0.16` restitution, sliding rub friction, subtle yaw nudge, zero vertical impulse, and roll/pitch stabilization) and `computeMultiplayerSlipstream()` (`3.5–50 m` wake cone delivering up to `26%` drag reduction plus close-range front-biased dirty air downforce loss).
  - Removed infinite-mass Rapier `kinematicPositionBased` peer rigid bodies from `WebRTCMultiplayerLobby` and synced evaluated Hermite velocities (`session.vel`) plus `getActivePeerPhysicsStates()`.
  - Integrated slipstream modifiers into `Aerodynamics.computeForces()` (`src/host/physics/aero.ts`), `RaycastVehicle` (`src/host/physics/raycast-vehicle.ts`), and `HostHud` (`#hud-slipstream-tag`), wired `resolvePeerVehicleContacts()` into `HostApp` (`src/host/main.ts`), and hardened `isMultiplayerSession()` (`sessionMode === 'race'`, `getRemotePeers().length > 0`, `setPlaybackEnabled(false)`).
  - Added automated test suite `scripts/test-multiplayer-physics.ts` (`npm run test:multiplayer-physics`).

- **2026-12-03** - Multiplayer Ghost Disablement & Staggered FIA Starting Grid (Local-Only):
  - Disabled `GhostCarManager` playback, `PB` ghost blips in both cockpit micro-radar and HUD minimap, and `[K]` / HUD ghost toggling inside active multiplayer sessions in `src/host/main.ts` while keeping solo personal-best ghost playback intact.
  - Added `GRID_POLE_DISTANCE_BEHIND_LINE_M`, `GRID_SLOT_STAGGER_M`, `resolveGridSlotIndex()`, and spline-interpolated `computeStaggeredGridSpawn()` in `src/host/gameplay/race-start.ts` so each P2P driver spawns in a distinct 2-column alternating left/right staggered slot behind Start/Finish.
  - Updated `WebRTCMultiplayerLobby.launchHostRace()` in `src/host/net/webrtc-lobby.ts` to always compute and broadcast `gridOrder` (and scaled `getSeededGridOrder()` limit to `maxDrivers`), and aligned painted FIA grid box lines behind Start/Finish in `src/host/streaming/track-mesh-generator.ts`.

- **2026-12-03** - Developer-Only Proving Ground Gating (Local-Only):
  - Marked `TrackMode.PROVING_GROUND` (`proving_ground`) as `devOnly: true` (`discipline: 'DEV TEST'`) in `src/common/content-registry.ts` and exported `getVisibleTrackContent(includeDevOnly)` and `isDevOnlyTrack(id)`.
  - Filtered `Proving Ground` out for guest/standard accounts while exposing `[DEV] Proving Ground` to developer accounts across `MainMenu` (`src/host/ui/main-menu.ts`), `LeaderboardModal` (`src/host/ui/leaderboard-modal.ts`), `WebRTCMultiplayerLobby` (`src/host/net/webrtc-lobby.ts`), and `HostHud` (`src/host/render/hud.ts`), and guarded `HostApp.startRace()` plus `onAuthChange` previews in `src/host/main.ts` while keeping `SkidpadArena` and Phase 1 physics tests intact.

- **2026-12-03** - Leaderboard Average Speed Column & WR Ghost Racing Tabled (Local-Only):
  - Added `computeLapAverageSpeedKmh` / `getCircuitLengthKm` and optional `averageSpeedKmh` on `LeaderboardEntry` in `src/common/auth/driver-types.ts`.
  - Updated `DriverDatabase` (`src/server/db/driver-database.ts`) to store `averageSpeedKmh` on lap submission and enrich stored leaderboard entries lazily.
  - Updated `LeaderboardModal` (`src/host/ui/leaderboard-modal.ts`) and `src/host/host.css` to remove the `RACE WR GHOST` column/button and display tabular right-aligned `AVG SPEED` (`km/h`) alongside `TOP SPEED`.

- **2026-12-01** - 3-Stage Singleplayer Menu & Synchronous 27-Track Holographic Selector (Local-Only):
  - Generated compact 220-point closed-loop previews (`scripts/generate-track-hologram-previews.ts` -> `src/common/track-hologram-previews.json`) across all 27 circuits so `ShowroomStage.setTrackPreview()` renders every circuit instantaneously in memory with zero lazy-fetch failures, alongside `loadCircuitCenterlineData` in `src/host/streaming/circuit-loader.ts`.
  - Added `src/host/render/track-hologram.ts` (`buildTrackHologramAsset`) building a normalized 3D extruded translucent circuit skirt, acid-lime (`#d2ff00`) racing comet pulse core, additive neon halo, floor reflection echo, and circuit-scoped corner + Start/Finish pin anchors across all 27 circuits.
  - Refactored `ShowroomStage` (`src/host/render/showroom-stage.ts`) into isolated backdrop groups (`car`, `track`, `mode`, `conditions`) so the 3D car and turntable render only on Landing, Car Stage, and Paddock while Track renders the orbitable hologram with screen-space de-overlapped pin projection and Session renders live day/dawn/sunset/night skies and dry/drizzle/rain surfaces.
  - Consolidated `MainMenu` (`src/host/ui/main-menu.ts`), `src/host/main.ts`, and `src/host/host.css` into 3 low-text stages (`01 TRACK -> 02 CAR -> 03 SESSION`, combining Mode, Lap Count, Time of Day, Weather, and Launch Dock) with clickable stepper tabs and Enter/Escape navigation.

- **2026-12-01** - Clutch-Required Manual Shifting & Cross-Instance Leaderboard Fixes (Local-Only):
  - Enforced `clutchInput >= 0.5` for manual upshifts, downshifts, neutral, and reverse commands in `src/host/physics/drivetrain.ts`, and added a throttled `HOLD CLUTCH TO SHIFT` HUD prompt in `src/host/main.ts` when manual shift keys are pressed without clutch.
  - Added `src/server/leaderboard-store.ts` (`SharedLeaderboardStore` via `@vercel/functions` `RuntimeCache`), `DriverDatabase.mergeSharedLeaderboardEntries()`, and `DriverDatabase.isRegisteredNonGuestAccount()`, wiring them into `GET /api/leaderboard`, `POST /api/laps/submit`, `GET /api/ghost/wr`, and `POST /api/admin/times/delete` in `src/server/api-dispatcher.ts` so friend lap times appear across serverless instances and deleted times stay removed.
  - Fixed `DriverDatabase.submitLap()` to resolve real circuit lengths via `getCircuitDefinition(circuitId)` (instead of defaulting non-Eifel circuits to `20.832 km`), raised the top-speed sanity ceiling from `350` to `390 km/h`, resolved full vehicle names via `VehicleRegistry`, kept cold-lambda guest lap submissions unblocked (without minting currency rewards), added `LAP NOT RANKED` HUD feedback on rejections, and updated `LeaderboardModal` to populate all circuits from `TRACK_CONTENT` plus all vehicle classes.
  - Verified with `npx tsc --noEmit`, `npm run test:driving-controls`, `npm run test:phase-I`, `npm run test:phase-I-C`, `npm run test:phase-II-A`, and `npm run build` (all passing).

- **2026-12-01** - Per-Circuit FIA/IMSA Braking Markers & High-Speed Cornering Acceleration (Local-Only):
  - Added curvature- and deceleration-driven trackside braking boards in `src/host/render/trackside-assets.ts` (`detectBrakingZones`, `getCircuitBrakingMarkerProfile`, `buildBrakingMarkers`): zero boards on `nordschleife` and `proving_ground`, FIA metric boards (`300/200/150/100/50 m`) on Grade 1/WEC tracks and strictly inside the GP section of `24h`, Imperial feet boards (`400/300/200/100 ft`, `30.48 m` spacing) on classic IMSA circuits (`laguna_seca`, `watkins_glen`, `road_america`, `road_atlanta`, `sebring`, `daytona`), heavy straightaway-only boards on `bathurst`, and compact barrier-mounted `100/50 m` boards on `monaco`, with `>= 13.5 m` non-adjacent leg clearance, zero Rapier colliders, and night retro-reflectivity.
  - Fixed high-speed full-throttle cornering deceleration in `src/host/physics/raycast-vehicle.ts` and `src/host/physics/assists.ts` by adding load-proportional rear LSD torque biasing (`lsdLock = 0.80`), stopping zero-slip ground rolling relaxation from fighting driven wheel slip under full throttle, tapering high-speed keyboard slip requests above `140 km/h`, and tapering `processWheelSteering` above `speedSensitivityStartKmh` toward `highSpeedLockFraction * 0.48`.
  - Added verification coverage in `scripts/test-highspeed-handling.ts` and `scripts/test-braking-markers.ts`; all checks, phase suites (`test:keyboard`, `test:driving-controls`, `test:phase1`, `test:phase2`, `test:phase3`, `test:phase5`), `npx tsc --noEmit`, and `npm run build` pass.

- **2026-12-01** - 1:1 Elevation Fidelity, Terrain Weld, Spillover/Bump Fix & Grounded Architecture:
  - Restored dramatic 1:1 real-world elevation fidelity via `25 m` Terrarium DEM grids and `10–14 m` jerk-bounded smoothing (`maxJerk <= 0.042 m`).
  - Eliminated artificial terrain moats/valleys in `terrain.ts` by seamlessly welding a tight road corridor directly into 1:1 hillsides and exporting `sampleSculptedHeight(x, z)`.
  - Fixed hairpin terrain spillover and invisible collision bumps in `track-mesh-generator.ts` (`idxDiff >= 5`, separate multi-level Voronoi checks, and inside-radius curvature caps), calibrated Karussell/banked cross-slopes with horizontal outer verges, and converted Daytona oval sections to an `18 m` full-width asphalt bowl against a `1.55 m` white concrete SAFER wall with zero outer grass.
  - Auto-oriented all grandstands to face the track with bright lively concrete/crowd textures and `-10 m` foundation skirts, grounded Le Mans Dunlop Arch & Laguna Tire Bridge into concrete abutments, moved Yas Marina W Hotel to `4620 m` with grounded towers, grounded all buildings & trees (`sampleSculptedHeight`), and upgraded `import-sketchfab-glb.ts` with 3D spatial wheel-quadrant auto-clustering so arbitrary CC-BY `.glb` cars can be rigged without pre-named wheel meshes.

- **2026-12-01** - Overhead OSM Map Feature Scan & Track Individuality Overhaul:
  - Added automated OSM v0.6 aerial scanner (`scripts/track-pipeline/scan-circuit-features.ts`) extracting real grandstands, pit/urban buildings, forest/treeline polygons, gravel traps, escape roads, variable per-side barrier setbacks, tunnels, and bridges into `tracks/<id>/features.json`.
  - Replaced uniform Nordschleife barrier offsets and blanket conifers with variable left/right runoff envelopes (visual + Rapier collision) and real-polygon treeline filtering in `track-mesh-generator.ts`, `forest-foliage.ts`, and `terrain.ts`.
  - Built per-circuit authentic kerbs (2-color & 3-color tricolore palettes + independent left/right apex/exit continuity), illuminated tunnels (Monaco Louis II), overhead bridges (Le Mans Dunlop Arch, Yas Marina W Hotel shell, Laguna Seca Tire Bridge, OSM bridges), iconic landmarks (COTA Tower, Suzuka Ferris Wheel, Bahrain Sakhir Tower, Silverstone Wing, Bathurst Sign, Daytona Stadium, Mt. Fuji peak, Monaco yachts, Spa Raidillon, Monza banking), and full/partial stadium night floodlighting (`bahrain`, `lusail`, `yas_marina`, `daytona`, `le_mans`, `monaco`).
  - Provided the 23-model GLB sourcing checklist (`docs/sketchfab-car-sources.md` + user handoff) for real-model normalization via `import-sketchfab-glb.ts`.

- **2026-12-01** - Quality Critique Overhaul (Real GLBs, Scoped Liveries, Suspension Stability & 23-Track Overhaul):
  - Enforced real CC-BY/CC0 `.glb` quality gate: only cars backed by high-detail real GLB models (matching the Karol Miklas Porsche 992 standard) remain driveable in the showroom, with procedural placeholders marked pending until imported via the automated Sketchfab/local GLB importer (`scripts/car-pipeline/import-sketchfab-glb.ts`).
  - Scoped `PRESET_LIVERIES` per vehicle/class so Porsche wraps never leak onto F1/Hypercar/GT3/Tuk-Tuk chassis and F1 team liveries belong strictly to Formula Apex.
  - Eliminated multi-car suspension wobble and pogo oscillation via proper $2\sqrt{km}$ overdamped critical damping ($\zeta \ge 1.15$), $\omega_n \le 21.5\text{ rad/s}$ spring caps, single-stage raw compression velocity differentiation, and lower-hull tire-radius clearance.
  - Overhauled all 23 real-world tracks: restored `+X=East, +Z=South` projection matching Nordschleife, enforced verified CW/CCW racing directions via S/F compass headings and OSM metadata, calibrated accurate S/F positions and FIA/WEC/IMSA sector splits, aligned standing & flying spawns to road normals with 3.0 s rollover recovery grace, and added rich per-circuit biome terrain and water/runoff styling.

- **2026-11-30** - Content-Ready Racing Frontend & Session-Only Chat (Local-Only):
  - Replaced the car-centric loading presentation with a generalized motorsport boot screen, staged progress labels, abstract grid treatment, and reduced-motion support.
  - Added shared track/car presentation metadata, a circuit hero carousel with banners/maps and thumbnail rail, and a six-car catalog carousel that clearly marks the single runtime-ready vehicle and disables future-car selection.
  - Added carousel arrows, direct indicators, keyboard arrows, touch swipe, responsive wrapping, and centralized HUD/host track naming from the content registry.
  - Removed global/community chat from landing, profile, and singleplayer; room chat now requires a live signaling connection, uses the real room ID, and closes when the session ends.
  - Added Phase 5E regression contracts; TypeScript, Phase 1, Phase 5C, Phase 5E, Phase I-C, paddock, input-guard, production build, and whitespace checks pass. Structural browser checks confirmed carousel rendering, future-car disabling, loaded artwork, no narrow-viewport horizontal overflow, and a real local room's chat open/leave lifecycle; screenshots/physical pointer input were unavailable because the Browser panel was hidden.
  - No commit, push, release, tag, or deployment performed.

- **2026-11-30** - Autonomous Vehicle & Map Implementation Runbook (`1.md`, Local-Only):
  - Created `1.md` as a standalone unattended execution playbook covering Phase 0 engine generalizations (`vehicle-model-cache` + parameterized `StandardWrapMapper` bounds + parameterized `scripts/track-pipeline/` + per-circuit terrain/biome loading), autonomous 3D vehicle sourcing (shared chassis reuse, permissive unauthenticated CC0/CC-BY/MIT downloads, and `procedural_spec` GLB generation fallback without bypassing logins or CAPTCHAs), real-world OSM + open-elevation circuit waves (including Suzuka overpass vertical separation and Daytona 31° cosine ramps), mandatory per-asset physics/mesh/browser QA gates, and a live progress ledger for all 24 vehicle chassis (+ 2 sandbox) and 23 planned circuits.

- **2026-11-30** - Vehicle & Track Asset Import Playbooks (`docs/importing-vehicles.md`, `docs/importing-tracks.md`, Local-Only):
  - Documented the full vehicle import pipeline in `docs/importing-vehicles.md`, covering GLB node/material naming, `VehicleModelAdapter.sanitizeModel()`, singleton template caching (`porsche-model-cache.ts`), `StandardWrapMapper` 4-zone flat-wrap UVs (including right-flank `1.0 - normZ` de-mirroring), Rapier dual-collider anti-noclip tuning, post-torque-clamp Pacejka friction-ellipse sequencing, critically damped suspension filters, steer-aware ABS, cockpit camera rigidity, lighting rules, and verification suites.
  - Documented the full track and landscape import pipeline in `docs/importing-tracks.md`, covering `scripts/track-pipeline/` ingestion, S/F index alignment, 8-pass Taubin zero-shrinkage fairing, Gaussian DEM height smoothing, banking ramp rules, dual visual/flush-physics cross-sections, `512 x 512` mipmapped anisotropic kerbs, `chunkCache` streaming + `100 m` overlaps, `FloatingOriginManager`, Voronoi adjacent-leg embankment clamping, spatial DEM carving, 4-variant conifer sprite cards with pit-apron clearances, shared atmospheric fog, and circuit/sector/homologation wiring.

- **2026-11-30** - Phase I-C Hardening & Regression Fixes (Local-Only):
  - Fixed the Phase 5E cold-start cookie test to share one runtime `SESSION_SECRET` across warm/cold database instances, and corrected the Phase 1 portrait test to latch landscape before rotating vertical.
  - Closed server-side room-history leakage, forwarded cookie-authenticated session tokens into lap validation/rewards, capped telemetry credit minting at 5 km per request, scoped WR ghost deletion to the deleted class/weather, and selected membership badges by start year.
  - Replaced the chat UI's permanent mute latch with the server-provided expiry and an automatic composer unlock; browser-verified the muted state and scheduled recovery.
  - Added Phase I-C regression coverage for all hardened edge cases; `npm test`, `npm run test:phase5e`, `npm run test:phase-I-C`, and TypeScript validation pass.
  - Vercel `SESSION_SECRET` remains a dashboard action because this workspace has no Vercel CLI, project link, or API token. No Phase I-C commit, push, release, tag, or deployment performed.

- **2026-11-30** - Shop Standby Recovery (Local-Only Fix):
  - Fixed social modal backdrops so their own `hidden` attribute wins over the flex layout, allowing the shop and other social dialogs to close visually instead of remaining stuck on standby.
  - Shop open/refresh now hydrates from the latest cached social state, and closing restores focus before applying `aria-hidden`.
  - Browser-verified shop open, wallet/catalog render, tab switching, close, and reopen; no commit, push, release, tag, or deployment performed.

- **2026-11-30** - iPad/Mobile Gravity-Axis Steering Fix (Implemented & Authorized to Push):
  - Replaced screen-angle-based X/Y steering assumptions with the measured dominant gravity axis and neutral direction, fixing false full-lock readings on native-landscape iPads.
  - Preserved absolute-zero behavior and reset axis detection after device rotation; regression coverage now exercises both gravity axes, both neutral signs, and all four screen angles.
  - Mobile/input suites, TypeScript, frontend build, and browser-module validation pass; unrelated local-only social features remain excluded from the push.

- **2026-11-30** - Time-Trial Flying-Lap Spawn Alignment (Implemented & Authorized to Push):
  - Qualifying, Time Attack, and Time Trial now share the same pre-line spawn, tangent alignment, and 144 km/h rolling run-up; races retain standing-grid starts.
  - Focused validation covers both hotlap mode aliases and the existing Nordschleife/GP-Strecke geometry; unrelated local-only social features remain excluded from the push.

- **2026-11-30** - Community, Customization & Economy Foundation (Local-Only Future Development):
  - **Scope Accepted:** Admin timing/chat/user/economy oversight, persisted in-game chat, equipable account banners/icons/badges, annual membership badges, and a dual-currency shop.
  - **Safety:** Admin mutations require a verified developer session and an audit reason; chat is escaped, rate-limited, room/global scoped, and moderator-controlled.
  - **Economy:** Driving awards credits; token packs and annual membership use a clearly labeled test-only checkout with no real payment processing.
  - **Release:** Intentionally uncommitted and unpushed for local testing only, per explicit user instruction.

- **2026-11-30** - Broadcast Timing Tower, Universal ESC Settings & First-Layer Room Code (Implemented):
  - **Timing Tower:** Added session mode/lap/clock, race `INT` and qualifying `GAP`, three-letter driver codes, car numbers, last-lap fastest/personal-best colors, sector progress dots, DNF/finished/offline/invalid status chips, local-player emphasis, and a structured overall-fastest footer.
  - **Universal Settings:** ESC now opens settings from showroom or racing through a capture-phase keyboard handler, closes the active modal without leaving the race, and ignores key repeat. Display, Audio, and Controls are category pages; Resume/Restart/confirmed Leave remain pinned in a permanent bottom session dock.
  - **Session Safety:** Singleplayer pauses while settings is open; multiplayer continues with local driving input suspended and automatic braking. Restart is solo-only and Leave requires confirmation.
  - **Room Discovery:** The first paddock layer now presents a large room code with Copy Code and Copy Invite Link actions; Advanced P2P is optional connection detail only.

- **2026-11-29** - Authentication Secret & Credential Hardening (Implemented & Validated):
  - Removed the committed session-signing fallback and universal `777777` OTP bypass; production now requires `SESSION_SECRET` for stable cross-instance sessions and password login.
  - Passwords are persisted as salted `scrypt` hashes with automatic legacy plaintext migration; login requests without a password or valid single-use OTP are rejected.
  - Local/dev OTP responses remain available for testing, while production does not expose verification codes.

- **2026-11-29** - Track-Specific Sector Timing & Persistence Migration (Implemented & Validated):
  - **Shared Layouts:** Added canonical circuit definitions driving Nordschleife `9`, 24h Gesamtkurs `9`, GP-Strecke `3`, and Proving Ground `0` sectors across the timer, HUD, radar, homologation, server validation, and leaderboard storage.
  - **Migration:** Bumped persisted timing data to sector layout version `2`; legacy wrong-count or non-positive sector arrays are cleared instead of appearing as verified results.
  - **Validation:** Added `npm run test:track-sectors`; browser checks confirm GP-Strecke renders exactly `S1`–`S3` and Nordschleife qualifying renders `S1`–`S9`.

- **2026-11-29** - Multiplayer Qualifying, Timing Tower & Results (Implemented & Validated):
  - **Session Flow:** Verified host/player readiness, qualifying launch, Nordschleife flying-lap communication, live timing tower, and transition into race staging.
  - **Timing Tower:** Shows classification, leader gaps, total/best lap, current sector, connection state, invalid-lap state, and overall fastest lap.
  - **Results:** Per-driver total time is rendered to thousandths alongside each driver's fastest lap, the overall fastest lap, and a top-three podium.

- **2026-11-29** - Premium In-Race UI & Ergonomic Manual Controls (Implemented):
  - **Control Layout:** Moved manual downshift/upshift to `Q` / `E` beside WASD, kept `Shift` as the clutch, moved scene presets to the right-hand `[` / `]` keys, and retained `U` for weather. The HUD now groups DRIVE, MANUAL, and SYSTEM hints and prioritizes the manual cluster on smaller screens.
  - **Visual Unification:** Restyled the HUD, GPS radar canvas, phone QR pairing card, settings, profile, leaderboard, advanced P2P lobby, and race results with shared obsidian/red studio tokens, refined borders, typography, focus states, and responsive layouts.
  - **User Feedback:** Incorporates the request to make manual controls closer to left-hand WASD and remove legacy cyan/slate UI from the in-race HUD, radar, and QR surfaces.

- **2026-11-29** - Free-Look Desktop Camera & Keyboard Manual Gearbox (Implemented & Validated):
  - **Free Look:** Added right-drag desktop look controls with ±75° pitch clamp, context-menu suppression, pointer capture cleanup, `X` recenter, and reset/view-change clearing. The camera remains locked to the interpolated chassis pose and never writes mouse deltas into steering.
  - **Manual Gearbox:** Added `F2` mode selection, `Q` / `E` sequential shifts, `Shift` clutch, `Z` Neutral, and standstill `R` Reverse. Clutch-open operation removes drive and engine-braking torque while allowing independent RPM; gear limits follow the active profile and race-start reverse lock remains authoritative.
  - **Feedback & Audio:** Added Auto/Manual/clutch HUD state, contextual control hints, manual gear coloring, and clutch-dependent gearbox/differential audio attenuation.
  - **Validation:** Added `npm run test:driving-controls`; all focused tests, TypeScript checks, existing keyboard/wheel tests, and browser interaction checks pass with no console errors.
  - **Release:** Included in the final authorized push.

- **2026-11-29** - Premium Secondary UI/UX Unification (Requested):
  - **Surfaces:** Upgrade advanced options/P2P, settings, profile/account, leaderboards, and other secondary pages to match the premium studio/paddock presentation.
  - **Design System:** Reuse shared colors, typography, spacing, surfaces, borders, focus states, and motion instead of legacy modal styling.
  - **States & Responsiveness:** Provide consistent loading, empty, error, saved, disabled, keyboard, touch, and mobile behaviors.

- **2026-11-29** - Accounts, Track-Specific Sectors, Leaderboards, Admin Access & Pit-Limiter Removal (Requested):
  - **Release Order:** Finish and validate multiplayer, then commit and push multiplayer plus the explicitly authorized pit-limiter removal before account work.
  - **Accounts:** Complete account/session/profile flows and provision a user admin account without committing credentials.
  - **Timing:** Replace the global nine-sector Nordschleife assumption with track-specific sector definitions, validation, persistence, and display.
  - **Leaderboards:** Add all-time and per-sector rankings with usernames, dates, track context, empty states, and a Faceit-style top-three podium.
  - **Pit Limiters:** Remove pit speed limiter behavior and conflicting controls across every track.
  - **Push Authorization:** The user subsequently authorized pushing all work, including accounts and leaderboards: *"push everything even those i asked you not to. we will complete everything tonight"*.

- **2026-11-29** - Multiplayer Paddock Controls, Branding Removal & Absolute Mobile Horizon (Implemented & Validated):
  - **Paddock Controls:** Fixed `.paddock-action-cluster` inheriting `pointer-events: none`, which made `READY UP`, `QUALIFYING`, and `START RACE` visible but unclickable. Launch controls now disable until every connected driver is ready and show explicit next-step guidance.
  - **Browser Validation:** Verified host `READY UP` → `START RACE` → race HUD and `READY UP` → `QUALIFYING` → qualifying HUD on GP-Strecke with no console errors.
  - **Branding:** Removed EIFEL GT event branding from the menu and loading presentation.
  - **Absolute Mobile Horizon:** Phone/iPad steering now resets to absolute device level instead of capturing the current tilted pose; all mobile steering tests pass, including the Vercel pairing smoke test.

- **2026-11-29** - Multiplayer Gameplay, Session UX, Timing & Loading Refinement (Requested):
  - **Remote Car Realism:** Show remote wheels steering, spinning, and settling with the car instead of translating a static mesh.
  - **Session UX:** Make host/player setup intuitive for private and public sessions, including clear readiness, launch, and connection states.
  - **Lifecycle Resilience:** Handle leaves, disconnects, and rejoins without crashing the session or leaving ghost peers.
  - **Racing Structure:** Improve qualifying and race flow with F1-style session communication and reliable timing.
  - **Post-Race Classification:** Show every player's total time to thousandths, each player's fastest lap, the overall fastest lap, and a simple top-three car podium.
  - **Timing Tower:** Add a readable live classification tower with gaps, sectors, status, and results.
  - **Loading Presentation:** Add a dedicated loading screen that hides incomplete assets and scene construction.

- **2026-11-29** - Multiplayer Input Isolation & Always-Smooth Chase/Remote Rendering (Implemented & Validated):
  - **Per-Player Binding:** Enforced one verified host and one controller per pairing token across LAN WebSocket and serverless signaling; duplicate, missing, invalid, mismatched, and stale connections are rejected without cross-player packet leakage.
  - **Local Chase Smoothness:** Removed chase-only position/rotation smoothing and slip-yaw filtering so chase directly follows the interpolated chassis pose; wheels now inherit that pose and interpolate suspension compression between physics ticks.
  - **Remote Multiplayer Smoothness:** Added V3 68-byte sequenced/timestamped pose packets, stable peer clock mapping, fixed 60 Hz sends, adaptive Hermite buffering, bounded dead reckoning, teleport/gap resets, and allocation-free remote evaluation.
  - **Verification:** Passed `test:phase-II-A`, `test:phase5e`, `test:paddock`, `test:keyboard`, live `test-ws`, and `build`; browser validation confirmed isolated routing, zero chase-pose error, aligned wheels, and smooth loopback WebRTC remote motion.

- **2026-11-29** - Trailing Light Plume Removal & Independent 1:1 Wheel Steering (`main.ts`, `dust-plumes.ts`, `graphics-settings.ts`, `assists.ts`, `raycast-vehicle.ts`, `test-keyboard-steering.ts`, `test-phase5b.ts`):
  - **Fixed Car Lights Only:** Removed the rear-tire dust/smoke/spray particle system whose golden-hour bloom appeared as round lights trailing the Porsche on the Nordschleife. Genuine GLB taillight strips and brake lights remain attached to the car with no trailing pulses; retired dust graphics settings and tests were removed.
  - **Separated Wheel and WASD Steering:** Phone/wheel input is now authoritative whenever connected, including zero/centered steering, and maps directly to ±full steering lock with no keyboard filtering, speed-sensitive lock reduction, velocity-referenced counter-steering, or rack slew limiting. WASD retains `KeyboardSteeringFilter` and the existing `DrivingAssists.processSteering()` behavior; switching sources resets the keyboard filter to prevent state bleed.

- **2026-11-29** - Vercel Serverless POST Body Hang, API Rewrite Path Recovery & Cross-Instance Runtime Cache Pairing (`api-dispatcher.ts`, `pair-signal-store.ts`, `vercel.json`, `host-server.ts`, `controller.ts`, `dash-display.ts`):
  - **Vercel `POST` 504 Hang Fix (`api-dispatcher.ts`):** `readJsonBody()` now inspects pre-parsed `req.body` and `req.readableEnded` before waiting on Node stream events (`data`/`end`), stopping `/api/pair/create`, `/api/pair/verify`, and `/api/pair/signal/send` from timing out on Vercel.
  - **Rewrite Path Recovery & No-Store (`vercel.json`, `api-dispatcher.ts`):** Updated the `/api/:path*` rewrite to pass `?__apiPath=:path*`, added `resolveApiPathname()` recovery plus `GET /api/health`, and added `Cache-Control: no-store, no-cache, must-revalidate` to `sendJson()`.
  - **Cross-Instance Vercel Runtime Cache (`pair-signal-store.ts`, `package.json`):** Added `@vercel/functions` `RuntimeCache` (`fow-pair`) with writer-isolated `ctrl:<token>`, `host:<token>`, `sess:<token>`, and `verify:<token>` slots so mobile controller and desktop host signal reliably across separate Vercel serverless containers, built with `--external:@vercel/functions --external:ws`.
  - **Live Connection Diagnostics & Offer Deduplication (`host-server.ts`, `controller.ts`, `dash-display.ts`):** Added identical SDP offer / ICE candidate deduplication and `waitLabel` stage readouts (`OFFER`, `HOST`, `ICE`, `ERR` -> green `RTC`/`LAN`) plus tap-to-reopen PIN entry on `#dash-conn-status`. Verified via `npm run build` and `test:mobile-steer` Tests 1-8 (including Test 8 against `api/[...route].js`).

- **2026-11-29** - Mobile & iPad Landscape Steering Axis Fix + 1:1 WebRTC/LAN PIN Pairing Fix (`orientation.ts`, `controller.ts`, `dash-display.ts`, `driver-manager.ts`, `host-server.ts`):
  - **Landscape Orientation Fix (`orientation.ts`, `dash-display.ts`):** Stopped assuming Y-axis gravity whenever `orientAngle === 0/180` in landscape (which caused iPads with portrait-native accelerometer hardware or iOS Rotation Lock devices to read 90 deg off). `resolveLandscapeRawAngle()` now checks gravity magnitude (`|gx|` vs `|gy|`) and latches the active horizontal axis (`'x'` vs `'y'`) across turns, while `recenter()` (called automatically on Engine Start or via the new `#btn-center` dash button) zeroes any resting tilt offset.
  - **Single Stable Pairing PIN (`driver-manager.ts`, `host-server.ts`):** Deduplicated `DriverManager.startPairingSession()` with a shared in-flight promise and `activePairToken` reuse across `MainMenu`, the QR modal, and `HostHud`, and made `HostNetworkBridge.listenForPairingWebRTC()` idempotent so the desktop host no longer creates conflicting PINs or tears down an open DataChannel.
  - **Vercel WebRTC & Local WS Decoupling (`controller.ts`, `host-server.ts`, `protocol.ts`, `driver-database.ts`):** Guarded `/ws` connections via `isLocalWebSocketHost()` so production Vercel HTTPS runs skip the failing `/ws` retry loop that previously closed and recreated WebRTC every 1s and reset `isControllerActive`. Added ICE candidate queuing before `setRemoteDescription`, periodic SDP offer refresh with accumulated candidates until answered, `Blob`/`ArrayBuffer` decoding on WebKit DataChannels, `/api/pair/verify` on WebRTC init, truthful `PAIRING` vs `CONNECTED (WEBRTC/LAN)` gate status with `CHANGE PIN`, and 10-minute TTL cleanup on `pairSignals`. Verified with `npm run build`, `test:mobile-steer` (Tests 1-7 incl. 3b & 7), `test:phase-II-A`, `test:paddock`, `test:cookie-auth`, `test:phase5e`, and `npm test`.

- **2026-11-29** - Shared Porsche 911 GT3 RS (`model.glb`) Cache Across Play, Wireframe Ghost & Multiplayer (`porsche-model-cache.ts`, `car-mesh.ts`, `showroom-stage.ts`, `ghost-car.ts`, `webrtc-lobby.ts`):
  - **Root Cause Fixed:** `CarMeshRig` previously showed its blocky `BoxGeometry` `proxyGroup` while re-fetching/re-decoding `model.glb` from scratch on every session start, while `GhostCarManager` and `WebRTCMultiplayerLobby` rendered primitive `BoxGeometry` silhouettes instead of `model.glb`.
  - **Shared Singleton Cache (`porsche-model-cache.ts`):** Preloads and sanitizes `/assets/cars/porsche_992_rsr/model.glb` once via `loadPorscheTemplate()`, providing instant `clonePorscheModel()` cloning (shared geometry buffers, isolated materials) and `buildPorscheWireframeGroup()` (`EdgesGeometry` `LineSegments` extracted directly from the real Porsche body/wing/wheels).
  - **Consistent Real Model Everywhere:** `CarMeshRig` hides `proxyGroup` in browser sessions and mounts the cached clone immediately on frame 0; `GhostCarManager` upgrades `Ghost_Wireframe_Layer` to the real Porsche 911 silhouette; multiplayer peers mount cloned Porsche 911 models synced to their selected liveries. Verified with `npm run build` and extended `npm run test:phase5e`.

- **2026-11-29** - Phase 5E Implemented & Validated (Visual/FPS Wins, Tear-Free Turning, Cookie Auth, 1-Click P2P & Studio Menu):
  - **Top Visual/FPS Wins (`atmospheric-fog.ts`, `forest-foliage.ts`, `terrain.ts`, `track-mesh-generator.ts`, `chunk-streamer.ts`):** Added a `1024×512` 4-variant conifer sprite atlas indexed per instance via `aTreeVariant` with darkened root AO, baked forest-floor AO darkening on trackside embankments and terrain, world-space Eifel terrain grain + steep slate cliff strata shader, and altitude-weighted + sun-scattered atmospheric fog.
  - **Tear-Free Left/Right Turning (`main.ts`, `cockpit-cam.ts`, `car-mesh.ts`, `rear-view-mirror.ts`, `graphics-settings.ts`):** Added 240 Hz accumulator pose interpolation (`prevChassisPos`/`Quat` -> LERP/SLERP), eliminated per-frame vector allocations in the render loop, locked Chase camera horizon to world-up `(0, 1, 0)`, and tuned `'high'` preset DPR to `1.0x` with `4x` MSAA.
  - **Cold-Start Cookie Auth & 1-Click P2P Multiplayer (`driver-database.ts`, `driver-manager.ts`, `api-dispatcher.ts`, `webrtc-lobby.ts`):** Added HMAC-SHA256 stateless session token rehydration on Vercel serverless cold starts, `fullofwater_last_identity` 30-day identity cookie, 8s peer stale prune window, local-only `/ws` guard, `?room=` URL auto-join on boot, and inline `createAndJoinNewRoom()`.
  - **Streamlined Studio Menu & Profile UI (`main-menu.ts`, `driver-profile-modal.ts`, `host.css`):** Replaced verbose multi-step cards and emojis with an obsidian left navigation rail leaving the 3D Porsche centered, inline Multiplayer Create/Join drawer, single-screen Singleplayer Studio, and Paddock Copy Invite Link + inline host setup. Verified via `npm run build` and all 16 test scripts including `npm run test:phase5e`.

- **2026-11-29** - Phase 5D Implemented & Verified (Anti-Aliased Kerbs/Mirror, 6-Tri Conifers, 0 Track/Pit Trees, 8 `[Q]`/`[E]` Scenes & Slip UX):
  - **Eliminated Pixelation & Aliasing:** Restored 4x WebGL2 MSAA on `High`/`Ultra`, added `Render Scale` (`70%–100%`) + `Native Retina DPR` toggle (`graphics-settings.ts`, `settings-modal.ts`, `stage.ts`), upgraded `RearViewMirrorRenderer` to `1024×512` 4x MSAA, and built a mipmapped `512×512` (`anisotropy = 16`) FIA kerb/white-line detail texture (`chunk-streamer.ts`) with clean straight vs corner UVs (`track-mesh-generator.ts`).
  - **Light 6-Tri Conifer Cards, Zero On-Track/Pit Trees & Zero Bare Gaps (`forest-foliage.ts`, `terrain.ts`):** Cut conifer cards to `6` triangles/tree (`anisotropy = 16`), enforced canopy-radius + pit-apron setback (`0` encroaching trees across all 11 Nordschleife, 24h, and GP chunks), raised GP Chunk 0 from `5` to `267` trees, removed 900-tree early truncation on 24h, and lowered mountain terrain valley threshold to `240 m`.
  - **8 Non-Snow `[Q]`/`[E]` Atmospheric Scenes & Horizon Fog (`environment-manager.ts`, `main.ts`):** Added single-frame `Q`/`E` cycling across 8 non-snow Eifel scenes synced to horizon fog color (`Clear Alpine Day`, `Crisp Overcast`, `Eifel Highland Fog`, `Golden Hour Sunset`, `Pink / Violet Dusk`, `Stormy Rain Dusk`, `Clear Starry Night`, `Heavy Rain Night`).
  - **Slip Feel, Contact Shadow, Wireframe Ghost & `F4` Perf Overlay (`raycast-vehicle.ts`, `cockpit-cam.ts`, `car-mesh.ts`, `ghost-car.ts`, `hud.ts`):** Added `[Space]` rear-only handbrake slip for WASD + Phone Steering, Chase slip yaw lead & `60° -> 72°` speed FoV, `Car_Ground_Contact_Shadow`, default non-occluding wireframe `LineSegments` ghost car, and `F4` live FPS/draw-call/triangle overlay. Passed `npm run build` and all 11 validation runs including `npm run test:phase5d`.

- **2026-11-29** - Phase 5C Implemented & Verified + Driftmas Benchmark & Phase 5D Plan:
  - **Implemented & Verified Phase 5C:** Replaced `THREE.Sky` with calibrated custom sky+cloud shader (`sky-ibl.ts`), restored 60–120 FPS pipeline (`graphics-settings.ts`, half-res `UnrealBloomPass`, zero CSM / zero per-frame traversal + texel-snapped shadow map in `stage.ts`), built alpha-tested crossed-card Eifel spruce sprites (`779` trees/chunk in `forest-foliage.ts`, `3,600` across `3×3` frustum-culled sectors in `terrain.ts`), grounded track vertex colors & darkened grid lines (`track-mesh-generator.ts`), defaulted non-Time-Trial races to `19:30` Golden Sunset (`main-menu.ts`), and passed `npm run build` plus all 10 test suites including `npm run test:phase5c`.
  - **Inspected `driftmas.slowroads.io` & Logged Phase 5D Plan (Section 1.4.7):** Documented Driftmas's 68-draw-call rendering discipline, 1x default DPR, instant `Q`/`E` 8-scene weather cycling, controllable slip feel, wireframe ghost car, and split/medal UI alongside phone steering.

- **2026-11-29** - Phase 5C Remediation Plan: Calibrated Skybox, 60–120 FPS Performance Recovery & Photoreal Trackside Overhaul:
  - **Audited User Screenshot (`21 FPS`, `CLEAR • 12:00`, `184 m / T13`):** Identified raw `THREE.Sky` HDR radiance clipping the skybox pure white `#FFFFFF` and blooming pine tips, compounding GPU/CPU stalls (`dpr = 2` 4x MSAA + full-res bloom + `3×2048` CSM + per-frame `scene.traverse()` + `18k` origami cone trees), and bright `[0.84]` Armco / `[0.98]` grid bars smearing white across the left asphalt.
  - **Published Phase 5C Instructions & Agent K / L Prompts:** Added Step 5C.1–5C.4 specs, verification gate (`test-phase5c.ts`), and `Agent K` / `Agent L` prompts in [`implementation.md`](implementation.md).

- **2026-11-28** - Web Track Resumed & Cinematic Photorealism Benchmarks (Phase 5B Plan):
  - **Resumed Web Track (Section 1.4.6):** Shelved the native macOS/Windows desktop pivot per user directive and restored the Three.js browser platform as active.
  - **Inspected & Codified 4 Instagram Visual References:** Captured lighting, exposure, shadow contrast, clearcoat reflections, taillight halation, backlit dust plumes, night floodlights, and motion blur targets from `DdMURAdMf55`, `DeB-PNRKJuG`, `DeckpaMNqZM`, and `DgRGSAHB-8g`.
  - **Audited Current Renderer (`src/host/render/stage.ts`):** Identified missing `scene.environment` IBL reflections, flat `0x87ceeb` sky background, zero post-processing (`EffectComposer` / HDR bloom), and overly bright `0.7` hemisphere ambient fill.
  - **Specified 6-Layer Phase 5B Visual Overhaul:** Outlined Physical Sky Dome + `PMREMGenerator` IBL, HDR `HalfFloatType` MSAA `EffectComposer` (bloom + filmic grading + vignette), 3-cascade CSM shadows, clearcoat/Alcantara/windshield PBR materials, specular asphalt + night floodlights + backlit dust plumes, and speed-coupled peripheral motion blur.
  - **Published Phase 5B Implementation Instructions:** Added full step-by-step build specs (Steps 5B.1–5B.6), verification gate (`test-phase5b.ts`), and subagent prompts (`Agent I` & `Agent J`) in [`implementation.md`](implementation.md).

- **2026-11-25** - Multi-Machine Workflow (Mac + Windows), Industry Sim Engine Survey & Open-Source Library Stack:
  - **Dual-Machine Context (Section 1.4.5):** Recorded that the user also owns a Windows laptop, opening local Windows `.exe` builds and desk Mac $\leftrightarrow$ Windows multiplayer testing.
  - **GitHub Agent Checkout / Handoff Proposal (`P23`):** Designed a Git-tracked `.agent/HANDOFF.md` + `AGENTS.md` check-in/checkout workflow so fresh agent chats on Mac or Windows sync full project state through GitHub.
  - **Industry Sim Engine Reference:** Documented engines behind ACC (UE4 + Kunos 400 Hz C++ physics), AC EVO (proprietary C++), Rennsport (UE5 + custom physics), iRacing (proprietary + Spark), Le Mans Ultimate / rFactor 2 (isiMotor 2.5), Automobilista 2 (MADNESS + Seta), EA WRC (UE4), F1 25 (Ego), GT7 / Forza (proprietary), and BeamNG.drive (proprietary soft-body).
  - **Permissive Open-Source Stack Survey:** Cataloged Jolt Physics, Project Chrono (`Chrono::Vehicle`), Rapier3D, Godot 4.4–4.6 (Metal + Jolt), AngeTheGreat `engine-sim`, `miniaudio`, SDL3, OpenRacing, Valve `GameNetworkingSockets`, ENet, and `quinn` (plus GPL-licensed reference sims VDrift/Speed Dreams/LibreCorsa).

- **2026-11-25** - Web Track Paused & Cross-Platform Native (macOS + Windows) ACC-Realism Architecture Strategy:
  - **Paused Web Track:** Halted further web client development while keeping existing assets, physics formulas, and cloud endpoints intact.
  - **Cross-Platform Pivot (Section 1.4.4):** Removed macOS-only Swift + Metal 3 as a host candidate so Windows friends can play together; defined a decoupled 400 Hz C++/Rust simulation core separated from the cross-platform renderer.
  - **5-Pillar ACC Realism Blueprint:** Specified 5-point swept tire contact patches, Pacejka MF 6.1 + 3-layer tire thermodynamics, double-wishbone kinematics with caster FFB torque, 2D ride-height aero maps, Bosch ABS/TC + LSD, ACES HDR wet-weather/puddle/groove rendering, FMOD/granular multi-sample audio, universal FFB/phone/gamepad inputs, and cross-platform UDP dedicated server networking.
  - **Host Audit & Engine Comparison:** Audited local machine (Apple M4 Pro, 24 GB RAM, Xcode 26.1.1, **24 GB free SSD**) identifying UE5's 70–120 GB disk footprint and Windows packaging constraints versus Godot 4.4+ (~1.5 GB, Metal + Vulkan/D3D12, CI `.exe`/`.app` builds). Logged engine decision candidate (`P22`) in Parking Lot and updated `spec.md` feasibility notes.

- **2026-11-25** - Native Application Architecture Evaluation & High-Realism Platform Blueprint:
  - **Platform Ceiling Analysis (Section 1.4):** Analyzed graphics, memory, and controller limitations of web browsers for AAA sim-racing realism (WebGL2 vs Metal 3, V8 GC micro-stutters at 120 Hz, absence of CoreHaptics in Mobile Safari, and network pairing overhead).
  - **Native Architecture Candidates:** Formulated 3 native paths (Swift + Metal 3 with MetalFX, Rust + wgpu + native Rapier3D, and Unreal Engine 5), highlighting Apple Silicon unified memory advantages (zero-copy CPU/GPU sharing at 273 GB/s on M4 Pro), locked 120 FPS 4K rendering, and $<0.2\text{ ms}$ wired/Bonjour controller latency.
  - **Preservation of Modular Core:** Documented that all circuit centerlines (`osm_nordschleife.json`, `osm_24h.json`, `dem.json`), Pacejka tire curves, brake thermal models, 3D GLB CAD assets, and Vercel cloud leaderboards/auth are 100% engine-agnostic and migrate directly.
  - **Added Native Suite (P21) to Parking Lot:** Logged dedicated native macOS + iOS app suite in Section 9.

- **2026-11-10** - Persistent 30-Day Cookie Sessions, Database Disk Persistence & Reliable Email/Password Auth:
  - **Persistent 30-Day Session Cookies (`Set-Cookie`):**
    - Enhanced `src/server/api-dispatcher.ts` to automatically issue `Set-Cookie: fullofwater_session=${sessionToken}; Path=/; Max-Age=2592000; SameSite=Lax` (30 days) upon successful `POST /api/auth/login`, `POST /api/auth/register`, and `POST /api/auth/claim-guest`.
    - Automatically appends `; Secure` when running over HTTPS.
    - Updated `GET /api/auth/profile` to resolve authentication directly from incoming HTTP `Cookie` headers without requiring URL query parameters or Authorization headers.
    - Added `POST /api/auth/logout` endpoint that revokes the session on the server and expires the cookie immediately with `Max-Age=0`.
    - Added browser client cookie management helpers (`getClientCookie`, `setClientCookie`, `clearClientCookie`) in `src/host/auth/driver-manager.ts` and enabled `credentials: 'same-origin'` on all authentication fetch calls.
  - **Database Disk Persistence Across Server Restarts:**
    - Upgraded `src/server/db/driver-database.ts` with persistent JSON storage (`data/driver-database.json` with `/tmp` serverless fallback).
    - Serializes user accounts, passwords, personal records, lifetime telemetry stats, leaderboards, and session tokens on writes (`saveToDisk()`) and rehydrates on initialization (`loadFromDisk()`).
    - Eliminates the previous issue where restarting the Vite dev server or rebuilding cleared registered user accounts and forced login failures.
  - **Case-Insensitive & Whitespace-Tolerant Login:**
    - Normalized email and driver tag lookup in `DriverDatabase.login()` to trim leading/trailing whitespace and match case-insensitively, with direct user scanning fallback.
    - Sanitized password input matching against stored password records.
  - **Non-Overwriting Client Session Restoration:**
    - Refactored `DriverManager.initSession()` to check cookies and cached authenticated accounts before falling back to guest mode.
    - If a profile request fails due to temporary network unavailability, the user's cached identity and saved token are preserved, completely preventing the bug where returning drivers were silently overwritten by freshly generated guest accounts.
  - **Driver Profile Modal Polish (`DriverProfileModal`):**
    - Added active `🍪 30-DAY COOKIE ACTIVE` status badge in the modal header and account view.
    - Added dedicated "SIGN IN" tab alongside "CREATE ACCOUNT / CLAIM" with quick switch links between them.
    - Added explicit password creation fields and passwordless email OTP options.
  - **Validation:** Added `npm run test:cookie-auth` (6/6 tests passing) validating registration, disk restart rehydration, email/password login, HTTP Set-Cookie headers, cookie-based profile resolution, and session logout. Rebuilt production assets cleanly (`npm run build`).

- **2026-11-10** - 1:1 Isolated Steering, Paddock Staging Lobby, Ghost Session Elimination, Anti-Disruption Lock & Flying Lap Qualifying:
  - **1:1 Per-User Isolated Steering & Fail-Safe PIN Linking:**
    - Fixed QR code URL generation in `src/host/render/hud.ts` and `src/host/ui/main-menu.ts` so every player's QR code strictly includes their active pairing token and driver tag (`?pairToken=${token}&driverTag=${tag}`).
    - Fixed dev server plain HTTP redirect in `vite.config.ts`: replaced hardcoded `https://localhost:5173/` with `https://${targetIp}:5173/`, preventing LAN mobile devices from being redirected to phone localhost.
    - Added manual 6-digit PIN input and pairing status display to `controller.html` (`#controller-pin-container`), allowing fail-safe connection even if camera QR scanning omits URL query parameters.
    - Added single-host auto-association fallback in `vite.config.ts` WebSocket bridge when controllers connect without explicit tokens.
  - **3D Showroom Multiplayer Paddock Staging Flow (`MainMenu` & `host.css`):**
    - Added `'paddock'` view mode to `MainMenu`, replacing intrusive blocking modals with an authentic sim-racing staging paddock while keeping the 3D vehicle turntable active.
    - Left Column: Instant Driver Callsign update field (`#paddock-driver-tag-input`), vehicle specifications, factory livery selector swatches, and competition car number input (`#80`). Broadcasts customizations live to all peers via `peer_customization`.
    - Top-Right Panel (`#paddock-roster-panel`): Real-time competitor roster displaying all connected drivers with host indicator (`👑 HOST`), driver callsign, car number, livery swatch preview, ping latency, and readiness status (`● READY` vs `○ STAGING`).
    - Bottom-Right Cluster (`#paddock-action-cluster`): Large glowing `READY UP` toggle button for competitors, and host session launch controls (`START QUALIFYING`, `START RACE`, `SETTINGS`) with dynamic ready counter (`X/Y DRIVERS READY`).
    - Added `LEAVE PADDOCK` button that cleanly disconnects and returns the player to the Solo Portal.
  - **Ghost Sessions Elimination & Graceful Unload Beacon:**
    - Implemented `leaveSignalRoom` API in `src/server/db/driver-database.ts` and `POST /api/signal/leave` endpoint.
    - Added client `leaveRoom()` in `WebRTCMultiplayerLobby`: closes RTCPeerConnections/DataChannels, clears peer meshes from the 3D scene, sends `POST /api/signal/leave`, and broadcasts `webrtc_peer_left`.
    - Registered `navigator.sendBeacon('/api/signal/leave')` on `beforeunload` and `unload`, ensuring zero ghost sessions remain even if competitors abruptly close browser tabs.
    - Server automatically purges stale ghost peers inactive for >3.5 seconds during signal polling.
  - **Anti-Disruption Session Lock & Host Return to Paddock:**
    - Server marks room as locked (`qualifying` or `race`) when an on-track session begins.
    - Mid-race joiners are rejected with `{ success: false, inProgress: true, message: 'Session is currently in progress. Please wait for the host to return to the paddock.' }`, preventing late joiners from disrupting physics or resetting rooms.
    - Host has "RETURN TO PADDOCK" reset mechanism that opens the room back to `paddock` staging and synchronizes all connected clients.
  - **Flying Lap Qualifying Run-Up (Out-Lap Momentum):**
    - In qualifying mode, cars do not start from a dead standstill on the grid. The car spawns one sector behind the Start/Finish line (~800m before T13 on Nordschleife, ~450m on GP-Strecke) with initial rolling momentum (40 m/s = 144 km/h) in 4th gear at 6,500 RPM.
    - Lap timer remains armed during the run-up and starts Lap 1 at the exact millisecond the vehicle crosses the Start/Finish line at top straightaway speed.
    - Displays HUD notification: `⚡ FLYING LAP OUT-LAP: ACCELERATE THROUGH S/F LINE TO COMMENCE TIMED HOTLAP`, followed by `🟢 TIMED HOTLAP COMMENCED!` upon crossing the line.
  - **Researched Sim-Racing Lobby Settings:**
    - Benchmarked against iRacing, Assetto Corsa Competizione, and Gran Turismo 7: integrated multi-phase progression (Paddock Staging $\to$ Flying Lap Qualifying $\to$ Grid Staging $\to$ Sprint/Feature Race), dynamic weather presets (Clear, Overcast, Rain), time of day (09:00, 12:00, 18:30, 00:00), driving assists (Factory Authentic, Open, Hardcore), and collision standards (Ghost Mode, Lap 1 Ghosting, Full Contact).
  - **Validated:** Automated test suite `npm run test:paddock` and full test suites passed 100%; clean production build with Vite and esbuild.

- **2026-11-10** - Asymmetric Keyboard Unwinding, Instant Slide Correction & 14.0x ESP Anti-Oversteer Damping (`KeyboardSteeringFilter` & `DrivingAssists`):
  - **Asymmetric Release Unwinding (12.0/s):** Replaced symmetric centering with rapid unwinding (`centeringRate = 12.0/s`). Releasing steering keys snaps the wheels back to center in ~0.04s (2–3 frames at 60 Hz), completely eliminating the lingering turn-in angle that caused cars to feel "locked in the turn" and oversteer when trying to straighten out.
  - **Instant Slide Correction & Unwind Damping (16.0/s):** When cornering in one direction and tapping the opposite key to counter-steer or correct a slide, the filter engages `unwindCorrectionRate = 16.0/s`, dumping the previous turn angle and crossing zero in <50ms. Once passing zero, it transitions smoothly into the standard attack rate (2.0–3.2/s), allowing instant micro-corrections mid-turn without inducing whiplash tank-slappers.
  - **Physical Rack Slew Rate Upgrade (480°/s):** Raised physical steering rack slew limit in `DrivingAssists.processSteering` to `480.0 deg/s` (from 340.0 deg/s), allowing front road wheels to track rapid keyboard corrections in <15ms.
  - **14.0x ESP Stabilizing Anti-Drift Torque:** Upgraded Electronic Stability Control (ESP) torque multiplier in `DrivingAssists.processStabilityControl` from 3.5 to 14.0, delivering 2,000–6,000 Nm of active counter-torque against oversteer yaw rate divergence. Catches sudden high-speed drifts within 50–100ms and clamps lateral slip before spins can initiate.
  - **Direct Analog Gamma (1.15):** Tuned gamma exponent to 1.15 for immediate off-center response while maintaining straight-line deadband stability at 250+ km/h.
  - **Validated:** All 6 validation suites in `npm run test:keyboard` passed (including rapid release unwinding in <0.06s, zero-crossing counter-steer in 50ms, and 6,000 Nm ESP anti-spin torque). Full repo suites passed (`npm test`, `npm run test:phase2`, `npm run test:phase5`, `npm run test:mobile-steer`, `npm run test:input-guard`, and `npm run build`).

- **2026-11-10** - Mobile Phone & iPad Steering Connectivity, Dual iOS Safari Permissions & Touch Steering Authority:
  - **Sequential iOS Safari Motion & Orientation Permissions (`src/controller/sensors/orientation.ts`):** Resolved critical WebKit permission bug where `DeviceOrientationEvent.requestPermission()` early-exited with `return true` before requesting `DeviceMotionEvent.requestPermission()`, which caused iOS Safari to silence all `devicemotion` accelerometer events. Sequentially requests both APIs so the browser fully authorizes both sensor streams during the user gesture.
  - **Pitch-Lock Euler Elimination (`handleOrientation`):** Reconstructed physical device-frame gravity vectors $(g_x, g_y)$ from `event.beta` (pitch) and `event.gamma` (roll), eliminating the bug where landscape hand pitch ($~50^\circ\text{–}70^\circ$) calculated `tiltDeg = -event.beta` and permanently jammed steering at full left lock ($-1.0$).
  - **Universal iPad & Tablet Native Landscape Support (`handleMotion`):** Replaced hardcoded smartphone assumptions with native landscape handling for iPads and tablets (`orientAngle === 0 || orientAngle === 180`, `innerWidth > innerHeight`). When held in native landscape, vertical gravity is along $Y$ and lateral steering tilt is along $X$ ($\theta = \text{atan2}(g_x, g_y)$), providing true $0.0^\circ$ neutral, smooth $\pm 20.0^\circ$ steering, and full $\pm 55.0^\circ$ lock.
  - **Continuous 60 Hz Baseline Transmission Loop (`src/controller/controller.ts`):** Started `startTransmissionLoop()` and `orientationMgr.start()` immediately in the mobile constructor. As soon as WebSocket or WebRTC connects, packets flow continuously to the desktop host rather than waiting for an engine button tap.
  - **Overlay-Wide Start Gesture Capture:** Expanded engine start listener from `#btn-start-drive` to `#gate-overlay` across both `click` and `touchend`, guaranteeing any touch anywhere on the mobile screen dismisses the gate overlay, requests motion permissions within the user gesture window, and triggers engine ignition.
  - **Virtual Touch & Drag Steering Authority (`src/controller/ui/touch-zones.ts`):** Implemented normalized $[-1.0, 1.0]$ touch/drag steering in the center column with a generous steering span ($22\%$ of screen width). When a player drags their thumb in the center zone, touch steering seamlessly overrides gyro orientation; releasing the thumb returns authority to gyro. Locked touch zone assignments at touch-start so sliding across boundaries never cuts throttle or triggers accidental brakes.
  - **Early Network Bridge Instantiation & Staleness Watchdog (`src/host/main.ts` & `src/host/net/host-server.ts`):** Instantiated `HostNetworkBridge` before `DriverManager` pairing callbacks to prevent `undefined` race conditions. Added a 1500ms packet staleness watchdog that resets inputs to neutral if the mobile stream disconnects or pauses.
  - **Automated Validation Suite (`scripts/test-mobile-steering.ts`):** Added `npm run test:mobile-steer` validating iPhone Landscape Primary, iPhone Landscape Secondary, iPad Native Landscape, iOS Safari dual permissions, TouchZones multi-touch steering/pedal authority, and HostNetworkBridge watchdog with 100% pass rate.

- **2026-11-10** - High-Speed Turn Steering Authority Refinement (`KeyboardSteeringFilter` & `DrivingAssists`):
  - **Eliminated Compound Double-Scaling:** Resolved issue where `KeyboardSteeringFilter`'s lock cap was compounded with `DrivingAssists.processSteering`'s speed factor, restricting high-speed steering to only ~1.7°–2.0°.
  - **Ample High-Speed Turning Authority:** Raised high-speed lock fraction to 0.58 (from 0.12), ensuring the vehicle can achieve 8.5°–9.5° of wheel lock at 200+ km/h and 16.4° at 180 km/h. Drivers can now comfortably carve through fast sweepers and sharp kinks (Kallenhard, Galgenkopf, Schumacher-S, Pflanzgarten) without understeering off track.
  - **Refined Progressive Attack Rates:** Upgraded low-speed attack rate to 3.0/s and high-speed attack rate to 1.6/s, balancing responsive micro-tap control on straights with progressive steering authority when holding keys through turns.
  - **Clean Counter-Steer Isolation:** Confirmed counter-steer assist only activates when driver is near neutral (|steer| < 0.18) during slide recovery, ensuring 100% unobstructed driver steering authority during intentional cornering.
  - **Validated:** `npm run test:keyboard` passing all 6 validation suites.

- **2026-11-10** - Gradual Speed-Sensitive Keyboard Steering & Anti-Spin Control (`KeyboardSteeringFilter` & ESP Clamp):
  - **Speed-Sensitive Steering Lock Capping (`src/host/physics/keyboard-steering.ts`):** Replaced static full-lock keyboard steering with a dynamic speed-sensitive authority envelope. Full 100% lock ($34.0^\circ$) is available at low speeds ($0\text{–}30\text{ km/h}$) for tight hairpins, pit boxes, and U-turns. Above $30\text{ km/h}$, max lock smoothly eases down to $29.4\%$ ($10.0^\circ$) at $180\text{ km/h}$ and $12.0\%$ ($4.1^\circ$) at $240+\text{ km/h}$, matching the aerodynamic cornering slip envelope of real GT3/GTE cars and preventing over-rotation into severe scrub slides.
  - **Progressive Attack & Micro-Tap Precision:** Implemented a speed-dependent build-up rate ($2.6/\text{s}$ at low speeds down to $0.95/\text{s}$ at $240\text{ km/h}$). Quick 50–100ms key taps yield subtle $0.5^\circ\text{–}1.0^\circ$ micro-adjustments for apex aiming down straights, while holding the key smoothly rolls into sweeping turns without shocking the suspension.
  - **Rapid Centering Rate:** Releasing steering keys triggers an immediate, critically damped return-to-center at $4.8/\text{s}$ (settling within 0.18s), snapping to 0 within deadband ($< 0.003$) to eliminate straight-line wandering and tank-slapper oscillations.
  - **Smooth Left-to-Right Chicane Reversal Damping:** When transitioning rapidly from Left to Right (or vice versa), the filter smoothly centers through zero before building in the opposite direction, eliminating the binary $-1 \to +1$ snap that unweighted the rear axle.
  - **Non-Linear Gamma Precision:** Applied $\gamma = 1.30$ power exponent curve softening inputs around center for rock-solid stability at 250+ km/h.
  - **Fixed Reverse-Torque ESP Bug (`src/host/physics/assists.ts`):** Corrected critical stability control bug where unclamped bicycle-model `targetYawRate` at high speed ($> 4.0\text{ rad/s}$) caused ESP to calculate negative `yawError` during right-hand oversteer slides, erroneously applying torque into the direction of the spin. Clamped `targetYawRate` to physical tire adhesion limit $\dot{\psi}_{\max} = (\mu \cdot g + a_{y,\text{aero}}) / v$, guaranteeing ESP applies positive counter-torque ($+2,000\text{ to }+6,000\text{ Nm}$) to immediately catch and extinguish high-speed oversteer spins.
  - **Automated Test Suite (`scripts/test-keyboard-steering.ts`):** Added `npm run test:keyboard` validating low-speed full lock, high-speed lock capping, micro-tap precision, rapid centering, chicane reversal smoothness, and ESP anti-spin torque direction with 100% pass rate.

- **2026-11-10** - Input Focus & Keyboard Event Guard (Username / Callsign Typing Protection & Instant Guest Update):
  - **Editable Target Guard on Global Keydown & Keyup (`src/host/main.ts` & `src/host/render/hud.ts`):** Evaluates `e.target` for `<input>`, `<textarea>`, `<select>`, and `isContentEditable`. If an editable element has focus, global simulation hotkeys (`KeyM` -> menu exit, `KeyI` -> profile toggle, `KeyJ` -> leaderboard toggle, `KeyO` -> lobby toggle, `Enter` -> showroom race launch, `KeyW`/`KeyA`/`KeyS`/`KeyD` -> vehicle controls) are completely suppressed. Pressing `Escape` inside an input blurs the element cleanly without triggering race abandonment.
  - **Modal Keystroke Containment:** Added `stopPropagation()` on `keydown` and `keyup` across `DriverProfileModal`, `LeaderboardModal`, `SettingsModal`, and `WebRTCMultiplayerLobby` (`dialogEl` and `gridDialogEl`). Pressing `Escape` inside any open modal cleanly closes that specific modal rather than kicking the player back to the main menu.
  - **Open Modal Hotkey Suppression (`src/host/main.ts`):** Added `isAnyModalOpen` gate blocking all in-race ignition, vehicle inputs, and menu exits whenever any modal or paddock dialog is active.
  - **Frictionless 1-Click Guest Username / Callsign Update (`src/host/auth/driver-manager.ts` & `src/host/ui/driver-profile-modal.ts`):** Added `DriverManager.updateGuestIdentity(tag, displayName, countryCode)` enabling friends and players to instantly change their driver tag and display name in 1 click without requiring email, password, or verification codes. Synced active callsign directly to `localStorage` (`fullofwater_guest_tag`), header passport pills, and `WebRTCMultiplayerLobby.setDriverTag()`.
  - **Automated Test Suite (`scripts/test-input-focus-hotkeys.ts`):** Added `npm run test:input-guard` validating event containment, input typing safety (including 'M', 'I', 'Enter', 'Escape'), instant callsign updates, and global focus guards with 100% pass rate.

- **2026-11-10** - Multi-Channel Audio Mixer & In-Game Volume Settings (`SettingsModal`):
  - **4-Channel Audio Architecture (`src/host/audio/engine-synth.ts`):** Implemented independent gain control channels for Master (0–100%, default 60% with instant mute toggle), Engine Combustion & Exhaust (0–100%, default 80%), Transmission & Straight-Cut Spur Gear Mesh Whine (0–100%, default 50%), and Tires / Wind / Shift Clash Effects (0–100%, default 70%).
  - **Live Web Audio Gain Ramping:** Bound real-time slider input events directly to Web Audio `GainNode` scaling with `linearRampToValueAtTime`, providing smooth, instantaneous volume adjustments without pops, clicks, or simulation stutters.
  - **Persistent Audio Settings:** Stored settings in `localStorage` under `fullofwater_audio_settings`, automatically restoring user's customized volume profile across sessions and page reloads, plus a 1-click "RESET TO DEFAULTS" button.
  - **Accessible UI & Keyboard Controls:**
    - Dedicated `SETTINGS` button in the Main Menu header.
    - Dedicated `VOL [V]` button in the top-left HUD status row.
    - Global keyboard hotkey `[V]` to toggle the volume mixer anywhere in menus or on track.
    - Updated `Escape` handling to cleanly dismiss the settings modal before triggering race exit.

- **2026-11-09** - Standard 4-Character Min Tag, Hate-Speech/Banned Words Moderation Filter & Lead Developer "le" Exemption:
  - **4-Character Minimum Driver Tag Limit:** Raised standard minimum driver tag length to 4 characters (`4–16` alphanumeric characters). Normal users cannot register 2-letter or 3-letter tags.
  - **Lead Developer Identity "le" (hzguo117@gmail.com):** Defined special exemption for tag `"le"` (or `"LE"`) and display name `"le"` (or `"Le"`), tied strictly to lead developer email `hzguo117@gmail.com`, granting full developer status and authority to whitelist 2-letter or 3-letter tags.
  - **Short Tag Whitelist Granting Authority:** Only `hzguo117@gmail.com` can call `grantShortTagAccess(tag, authorizedByEmail)` to whitelist specific 2-letter or 3-letter tags for VIP drivers or teammates.
  - **Aggressive Content Moderation & Banned Words Filter:** Created `src/common/auth/moderation.ts` with leetspeak normalization (`0->o`, `1->i`, `3->e`, `4->a`, `5->s`, `6/9->g`, `7->t`, `8->b`, `v->u`) and aggressive filtering against homophobic slurs, racist slurs, hate speech, and explicit profanity across driver tags and display names.
  - **Phase I Validation Suite:** Tested and verified all rules in `scripts/test-phase-I.ts` with 100% pass across all 7 test suites.

- **2026-11-09** - Emergency Phase II-A (3-Player Serverless WebRTC Multiplayer, Direct Phone-to-Desktop Pairing, 56-Byte Frames & Hermite Spline Trajectory Interpolation) Implemented & Validated:
  - **Serverless WebRTC Signaling Broker on Vercel:** Implemented `/api/signal/join`, `/api/signal/send`, and `/api/signal/poll` endpoints in `src/server/db/driver-database.ts` and `src/server/api-dispatcher.ts`, enabling 3-player lobby discovery, targeted SDP Offer/Answer exchanges, ICE candidates, and atomic queue draining without persistent Node WebSocket servers.
  - **Direct Phone-to-Desktop WebRTC DataChannel Pairing:** Enabled mobile controllers on `/controller?pairToken=XXXXXX` to establish a direct WebRTC DataChannel connection to the host via `/api/pair/signal/send` and `/api/pair/signal/poll`, streaming 8-byte input packets directly with $< 5\text{ ms}$ latency and receiving 6-byte dashboard telemetry over UDP.
  - **56-Byte Binary Telemetry Frame Upgrade (`0x50325032`):** Expanded peer pose packets to 56 bytes (`PEER_POSE_V2_SIZE`) carrying linear velocity vectors `vel: [vx, vy, vz]` in m/s alongside world position, orientation quaternion, speed, steering angle, and wheel spin, with full backwards compatibility for legacy 44-byte frames.
  - **Hermite Cubic Spline Trajectory Interpolator & Velocity Dead Reckoning:** Implemented `HermiteTrajectoryInterpolator` in `webrtc-lobby.ts` with 100ms snapshot buffer, adaptive render delay ($\Delta t_{\text{buffer}} = 70\text{ ms}$), cubic Hermite basis polynomial evaluation, SLERP orientation, and velocity dead reckoning forward extrapolation ($\lambda = 1.8\text{ s}^{-1}$) to guarantee butter-smooth, jitter-free peer rendering under network latency variance.
  - **Pure Invariant Ghost Mode:** Confirmed default `collisionEnabled = false`, ensuring zero Rapier 3D rigid bodies or kinematic colliders are created for remote peer cars, completely eliminating phantom collisions, impulses, and contact desync.
  - **Single-Circuit Synchronization & Synchronized FIA 5-Light Start:** Integrated 2x2 staggered starting grid placement and synchronized FIA 5-red-light gantry sequence across all 3 drivers.
  - **Phase II-A Validation Test Suite:** Created `scripts/test-phase-II-A.ts` (`npm run test:phase-II-A`) passing all 6 milestone test suites with 100% success.


- **2026-11-09** - Leaderboard Zero Placeholders, Top 25 Cap, Fixed Time Trial Conditions & Single Personal Best Policy:
  - **Zero Placeholder Data / Clean Slate by Default:** Stripped all synthetic benchmark drivers (Kevin Estre, Timo Bernhard, Max Verstappen, etc.) from `src/server/db/driver-database.ts`. Leaderboards and ghosts start completely blank until players complete verified laps. Unranked tracks display a clean message: *"No verified hotlaps recorded yet. Complete a clean lap to claim P1!"*.
  - **Top 25 Paging Cap:** Capped leaderboard matrix queries in `queryLeaderboard` and `LeaderboardModal` to Top 25 entries (`limit: 25`).
  - **Strictly One Personal Best per Account:** Enforced competitive sim-racing single-entry policy in `submitLap`: each driver holds strictly ONE position on the leaderboard (their fastest lap). Improving one's time updates their entry; slower laps are stored in personal history but never duplicate on the public board.
  - **Standardized Time Trial Conditions (Sunny Noon & Dry):** Locked Time Trial / Hotlap mode (`time_attack` / `time_trial`) to permanent Sunny Noon (12:00) and Optimal Dry Asphalt (`weather = 'clear'`, `timeOfDay = 12.0`), guaranteeing fair environmental parity for all hotlap ranking attempts.

- **2026-11-09** - Developer Tag 'le', Passwordless Email OTP Authentication & Expanded Country Roster with Global Racer:
  - **Developer Tag "le" Recognition:** Lowered driver tag minimum length from 3 down to 2 (`2–16` alphanumeric characters). When driver tag is `"le"` (as well as `"dev"` and `"admin"`), the database automatically assigns `isDeveloper: true`, golden amber avatar/accent `#f59e0b`, auto-verified email status, and renders a prominent `[DEV]` badge across header passport pill, driver profile modal, and global leaderboards.
  - **Email Verification Architecture & Passwordless Login:** Passwords are completely optional. Drivers can register or claim guest profiles without a password. Email verification uses 6-digit one-time codes (OTP) generated via `POST /api/auth/send-code` (with developer console logging and master dev bypass code `777777`). Drivers can log in with a password OR request/enter an email OTP code for instant passwordless login.
  - **40+ Country Roster & Global Racer (No Country):** Created `src/common/auth/countries.ts` with 40+ international flags and names plus dedicated default option `GLOBAL` (`🌐 Global Racer (No Country)`). Implemented `formatCountryBadge()` rendering `🌐 GLOBAL` or national flag badges (`🇩🇪 DE`, `🇺🇸 US`, etc.) across all leaderboard rows, driver passport pills, and profile screens.
  - **Phase I Validation Suite Expansion:** Added Step I.7 to `scripts/test-phase-I.ts` validating developer tag `"le"`, email OTP generation, passwordless login with master code `777777`, and `GLOBAL` country badge formatting. 7/7 validation tests passing.

- **2026-11-09** - 1:1 Real Onboard Planted Downforce (+20%), 45% Front Aero Balance & Low-Speed Trail-Braking Understeer Elimination:
  - **+20% High-Speed Planted Downforce ($C_L A = 3.42\text{ m}^2$):** Increased aerodynamic downforce coefficient by 20% from $2.85$ to $3.42\text{ m}^2$ (producing $>1,020\text{ kg}$ of vertical downforce at 250 km/h) and shifted front aerodynamic balance from 42% to 45% front, matching real GTE/GT3 onboards and allowing high-speed sweeping corners (Flugplatz, Schwedenkreuz, Mutkurve, Pflanzgarten) to be taken completely flat out.
  - **Low-Speed Trail-Braking Understeer Elimination:** Rebalanced hydraulic brake bias from 57% front to 52% front (`frontBias = 0.52`), unloading the front tires under braking and transferring retarding work to the wide 315-section rear tires to match the vehicle's 57% rear-mid weight distribution.
  - **Steer-Aware Motorsport ABS Pressure Relief:** Upgraded `processAbs` in `assists.ts` to actively monitor steering input during braking; when trail braking into a corner (`steerAngle > 0.04\text{ rad}`), ABS pressure relief floor is deepened from 0.72 to 0.35 with a tighter $\kappa = -0.12$ target, reserving over 71% of the front tires' friction circle for lateral cornering force ($F_y$) instead of plowing forward.
  - **Front Mechanical Grip & Steering Lock Authority:** Upgraded front tire lateral Pacejka friction $D$ from 1.68 to 1.78 and extended speed-sensitivity start threshold from 65.0 to 85.0 km/h with 42% high-speed lock authority, ensuring immediate, responsive turn-in bite in slow-to-medium corners.

- **2026-11-09** - Emergency Phase II-A (3-Player Serverless WebRTC Multiplayer & Jitter-Free Hermite Interpolation) Architecture:
  - **Serverless WebRTC Signaling Broker on Vercel:** Designed `/api/signal/join`, `/api/signal/send`, and `/api/signal/poll` endpoints to exchange SDP offers/answers and ICE candidates without persistent Node WebSocket servers.
  - **Direct Phone-to-Desktop WebRTC Pairing:** Designed direct WebRTC DataChannel pairing between phone controller and laptop using the 6-digit session pair token, establishing $< 5\text{ ms}$ binary control latency on public networks.
  - **Hermite Cubic Spline Trajectory Interpolation & Velocity Dead Reckoning:** Specified 56-byte binary telemetry frames carrying linear velocity `[vx, vy, vz]` and a 100ms keyframe snapshot ring buffer with Hermite cubic spline interpolation and velocity forward-extrapolation to eliminate network jitter and visual stutter.
  - **Pure Invariant Ghost Mode & Circuit Synchronization:** Hardcoded `collisionEnabled = false` for zero Rapier contact desync between remote peers, with synchronized single-track loading and standing start triggers.
  - **Authorized Push of Phase 5 Simulation Realism:** Explicit user confirmation to deploy all Phase 5 ACC-level simulation realism changes directly to public production.

- **2026-11-09** [Commit: `fb68357`] - Vercel Multi-Segment Serverless Catch-All Rewrites:
  - Added catch-all rewrite rule (`{"source": "/api/(.*)", "destination": "/api/[...route].js"}`) in `vercel.json` routing all multi-segment serverless endpoints (`/api/pair/create`, `/api/pair/verify`, `/api/auth/register`, `/api/laps/submit`) seamlessly to the bundled API dispatcher on live Vercel production.
  - Verified live pairing session lease generation and driver registration over HTTP 200 on `https://fullofwater-chi.vercel.app`.

- **2026-11-09** [Commit: `c53c948`] - Standalone Vercel Serverless Function Bundle (`api/[...route].js`):
  - Bundled serverless API dispatcher into a standalone 37.1 kb ESM bundle via `esbuild api/handler.ts --bundle --platform=node --format=esm --outfile=api/[...route].js`.
  - Resolved Node native ESM relative import resolution errors (`ERR_MODULE_NOT_FOUND`) on Vercel Functions.
  - Integrated bundle generation directly into `package.json` production build script.

- **2026-11-09** [Commit: `4c22dac`] - Physics Sub-step Clamp & 30 Hz Digital Mirror Optimization:
  - Clamped physics sub-step accumulator to 50ms and maximum 6 substeps per frame in `main.ts`, eliminating the spiral-of-death framerate drop on CPU hitches.
  - Alternated cockpit rear-view mirror rendering to 30 Hz with a tight 200m frustum in `rear-view-mirror.ts`, reducing GPU draw calls by 50%.

- **2026-11-09** [Commit: `842ffff`] - Phase I (Roman Numeral) Driver Identity, Cloud Persistence & Global Hotlap Leaderboards (Completed & Validated):
  - **Driver Accounts & Frictionless Onboarding (MI.1):** Built permanent driver registration (`UserAccount`, `DriverProfile`) with unique alphanumeric driver tags, country codes, display names, avatar colors, preferred units (`km/h` vs `mph`), and password/token authentication. Built zero-barrier Guest Mode with one-click "Claim Driver License" modal converting guest driving records into permanent accounts with 100% data retention.
  - **Automated Phone Device Pairing (MI.1):** Implemented session-based device pairing tokens (6-digit numeric PINs) matching desktop host and mobile phone controller via URL parameters (`?pairToken=...&driverTag=...`) and WebSocket handshake, eliminating manual IP and port configuration on Vercel.
  - **Player Activity & Lifetime Stats Database (MI.2):** Implemented relational activity database schema (`users`, `driver_profiles`, `driver_stats`, `personal_records`) tracking lifetime distance driven ($km$), total completed laps, clean lap ratio ($\%$), maximum top speed recorded ($km/h$), airborne flight time ($s$), favorite vehicle model, and favorite livery.
  - **Serverless Anti-Cheat Monotonic Sector Validation (MI.4):** Built serverless anti-cheat validation protocol in `/api/laps/submit` verifying: 1) Strict clean lap integrity (`isLapValid === true`); 2) Monotonic sector splits timing ($\left|\sum \text{sectors} - \text{total}\right| \le 50\text{ ms}$); 3) Physical homologation envelope checks (minimum plausible lap time and maximum average speed per circuit); 4) Vehicle top speed boundaries ($\le 350\text{ km/h}$); 5) Strictly increasing 30 Hz keyframe timestamps.
  - **Multi-Dimensional Global Hotlap Leaderboard (MI.3):** Built multi-dimensional matrix leaderboard query engine and desktop UI modal filterable across 4 circuits (Nordschleife, 24h Gesamtkurs, GP-Strecke, Proving Ground), vehicle classes (GTE, Hypercar, etc.), weather (Dry vs Wet), and input categories (Phone Gyro vs Keyboard vs Hardware Wheel), displaying ranks, driver tags, country badges, lap times, and delta splits.
  - **World Record 30 Hz Ghost Retrieval (MI.4):** Persisted compressed 30 Hz trajectory keyframes for top global records; enabled one-click "⚡ RACE WR GHOST" downloading and loading world record ghosts directly into `GhostCarManager` with golden holographic materials.
  - **Complete Validation Suite:** Created `scripts/test-phase-I.ts` (`npm run test:phase-I`) with all 6 validation tests passing at 100%.

- **2026-11-09** - Complete Camera Shake Eradication, Clean Armco Guardrails, 24h Dip Smoothing, Tree Clearance Overhaul & Multi-Tier Anti-Noclip Armor:
  - **Zero Camera Shake:** Rigidly locked Cockpit camera to chassis driver eye position (`eyeWorld`) with zero lerp filtering, zero lag, and zero independent displacement, eliminating high-frequency screen vibration and keeping the steering wheel, dash, and pillars completely rock-solid on screen. Refined Chase camera damping to snap responsive tracking.
  - **Clean Armco Guardrails & GP Suppressions:** Eradicated tire barrier stacks and catch fence meshes. Retained clean, authentic 3-tier galvanized Armco steel guardrails along the Nordschleife. Configured intelligent guardrail suppression on the Grand Prix circuit: wide open runoffs at Mercedes-Benz Arena, Dunlop-Kehre, and the GP Pit Straight have no guardrails bordering the tarmac edge, replicating real FIA Grade 1 circuits.
  - **24h Ford-Kurve Dip Smoothing:** Applied Cubic Hermite Spline fairing across the 99.5m `Variante 24h-Rennen` corner cut (indices 235–255), reducing max grade change to 1.15% with smooth $C^1$ transition from the GP loop into the Nordschleife with zero abrupt elevation dips.
  - **Tree Clearance Overhaul:** Updated `terrain.ts` to register centerlines of all 3 tracks (Nordschleife, GP, and 24h) with strict 55m spatial hash exclusion, and increased roadside tree setback in `forest-foliage.ts` to $\ge 8.0\text{m}$ behind road edge (14m spatial clearance), guaranteeing 0 trees on or overhanging the tarmac.
  - **Multi-Tier Anti-Noclip Armor:** Added a full-perimeter lower underbody/bumper cuboid collider (`0.85m x 0.18m x 2.05m` at `y = 0.35m`) in `RaycastVehicle`, heightened collision barrier walls to 4.0m with 1.0m underground collision skirts, and wired real-time DEM elevation breach detection in `main.ts` (`carPos.y < terrainY - 0.25m || carPos.y < proj.y - 3.2m || lateralOffset > 28m`) to instantly recover any vehicle before it can enter the terrain void.

- **2026-11-09** - Official Motorsport Grids, Modular BoP Architecture & Global Track Calendar:
  - **Official Grid Ingestion (Section 7.5):** Ingested official manufacturer grids from FIA WEC (Hypercar & LMGT3), IMSA WeatherTech (GTP, LMP2, GTD PRO, GTD), GT World Challenge Europe (pure GT3), and ELMS / Mini-Le Mans series (LMP2, LMP3, LMGT3).
  - **Carrera Cup & Formula 1 Architecture (Section 7.5):** Codified single-spec model rule for Porsche Carrera Cup (one 992 GT3 Cup model with team liveries) and single base mesh with team-specific mathematical tuning profiles for Formula 1 (individual aero polars, ERS recovery maps, and engine torque curves).
  - **Modular 3D Ingestion vs. Series BoP Tuning (Section 7.6):** Designed decoupled asset pipeline where single shared 3D models (Porsche 963, 911 GT3 R, Ferrari 296, Oreca 07) instantiate series-specific physics files (`*.bop.json`) for WEC, IMSA, SRO GT World Challenge, and ELMS regulations.
  - **Global 27-Circuit Master Calendar (Section 7.8):** Cataloged all 27 surveyed international racing circuits required across all 6 motorsport disciplines.

- **2026-11-09** - Parallel Roman Numeral Development Architecture & Phase 7 Master Inventory:
  - **Parallel Development Architecture (Section 8.1.1):** Confirmed and documented that Roman Numeral online infrastructure branches operate in parallel with regular simulation branches through decoupled telemetry and session bridges.
  - **Master Championship Series Inventory (Section 7.5):** Detailed 5 formal motorsport series (Endurance World Championship, GT3 Sprint World Challenge, Porsche Carrera Cup, Grand Prix World Championship, GT4 Clubsport Trophy), complete vehicle acquisition lists (13 models across 5 classes), and 11 international circuit geometries.
  - **Logged Candidate Packages in Parking Lot (P20):** Added Phase 7 master vehicle and track packages to Section 9.

- **2026-11-09** - Terrain Spill Eradication, 24h GP Straight Spawn Alignment & Rear Lettering Removal:
  - **Zero Terrain Spilling & Sculpted DEM:** Eliminated mountain terrain breaching the track ribbon by clamping outer track embankments to always slope at least 0.80m below road grade in visual and collision meshes (`TrackMeshGenerator`); sculpted `dem.json` across all track corridors and the GP stadium bowl with a 65m inner corridor and 110m smooth envelope. Verified 0 spill violations across all 3 circuits (min clearance: 4.34m below road).
  - **24h GP Start-Ziel Alignment:** Aligned 24h Gesamtkurs point 0 directly to the GP Start-Ziel straight (`[-1043.71, 615.351, 3134.76]`, identical to `osm_gp.json`), facing Turn 1 (Castrol-S) with 24 staggered starting grid boxes and the main grandstand gantry.
  - **Accurate 24h Topography & Corner Cut:** Seamlessly connects GP straight $\to$ Castrol-S $\to$ `Variante 24h-Rennen` corner cut $\to$ Ford-Kurve $\to$ GP mid loop $\to$ NGK-Schikane $\to$ branch onto `Anbindung zur Nordschleife` $\to$ full 20.8 km Nordschleife $\to$ Hohenrain $\to$ `Anbindung zum GP-Kurs` $\to$ GP straight crossing finish line ($25.20\text{ km}$, 5,040 points).
  - **Rear 3D Badges & Floating "PORSCHE" Words Removed:** Updated `VehicleModelAdapter.sanitizeModel` to automatically detect and strip `Badge_Rear_Lettering` (node 23) and `Exterior_Badges` (node 27), removing floating chrome lettering and badges from the back bumper and engine deck.

- **2026-11-09** - Track Environment, Terrain Welding, 24h Variante Shortcut, Markings & Clean Cockpit Overhaul:
  - **Basic Guardrails & Clutter Removal:** Removed intrusive FIA debris catch fencing and red/white tire stacks per user directive (*"the barriers look horrible, get rid of them lets stick with the basic guardraile and some parts dont even have them like on the grand prix circuit"*); reverted to clean galvanized steel Armco barriers; suppressed barriers along GP pit straight to open the pit apron.
  - **Camera Shake & Vibration Elimination:** Completely removed camera shake, horizon lock, and interior bump micro-vibrations per user directive (*"forget the camera shake, get rid of that"*); locked camera rigidly to chassis roof normal (`camera.up.copy(carUp)`) and chassis translation with zero artificial shake.
  - **Terrain Welding & Gap Elimination:** Sampled 3D SRTM DEM elevations (`getTerrainElevation`) at outer track embankments, welding the road edges seamlessly to the mountain terrain surface with zero elevation gaps or "elevated landmass bridge" cliffs.
  - **Greenery & Mountain Forest Canopy:** Planted 1,800 evergreen mountain trees across visible Eifel mountain ridges and slopes in `EifelTerrain`; removed over-aggressive tree suppression in chunk 0/T13/Hatzenbach; rooted all chunk trees directly into terrain surface.
  - **Authentic N24 Layout (Variante 24h-Rennen):** Rebuilt 24h Gesamtkurs (24.23 km, 4,847 points) including the authentic `31010602 Variante 24h-Rennen` corner cut shortcut bypassing the Mercedes-Benz Arena directly from Castrol-S into the Ford-Kurve.
  - **Accurate Pit Lanes & Track Markings:** Dynamic pit lane entry/exit across all tracks with 60 km/h limiter, 10 team stalls, and concrete dividing pit wall; 20cm continuous reflective white boundary lines, 24 staggered 2x2 starting grid boxes with pole position marker, pit entry hazard chevrons, pit exit solid blend line, and FIA sector timing split lines.
  - **Hard Crash Safety & Noclip Prevention:** Elevated collision barrier height to 3.50m (impossible to ramp over at 300+ km/h), added outer embankment collision mesh, and added instant safety recovery if vehicle breaches road boundary.
  - **Steering Wheel Cleanup:** Removed all floating text canvas planes and billboards (`P O R S C H E` wordmark, `TCI`, `TCO`, `TC/CON`, `TC/R`, `MAP`, `WIPER`) from the steering wheel faceplate, preserving clean anodized rotary dials, tactile pushbuttons, and the integrated 1:1 color telemetry LCD display.

- **2026-11-09** - Roman Numeral Architecture (Phases I–V) Specification & Phase I Platform Planning:
  - **Dual-Track Development Roadmap (Section 8):** Established parallel Roman Numeral development track separating online cloud infrastructure and social competition from client-side simulation physics.
  - **Phase I Specification:** Outlined Driver Accounts & Authentication, Automated Multi-Tenant Phone Device Pairing, Relational Database Schema (`users`, `driver_profiles`, `driver_stats`, `personal_records`), and Multi-Dimensional Global Hotlap Leaderboard (filtered by track, category, weather, and input device) with serverless monotonic sector validation and World Record ghost retrieval.
  - **Future Roman Numeral Roadmap:** Documented Phase II (Cloud-Relayed WebRTC Multiplayer via PartyKit / Cloudflare Durable Objects), Phase III (Driver Rating & Safety Rating Elo/SR system), Phase IV (MoTeC-style Cloud Telemetry Trace Overlays), and Phase V (Cloud Livery Workshop).

- **2026-11-09** - Authentic Porsche Motorsport Outside-In Shift Lights & Electric Blue Shift Flash:
  - **Outside-to-Inside Symmetrical Convergence:** Overhauled the 15-LED shift light cluster across the top of the Porsche 911 RSR steering wheel (`PorscheRsrSteeringWheel`) and phone controller display (`F1DashDisplay`). Replaced generic sequential left-to-right F1 pattern with authentic Porsche GT/GTE outside-in logic:
    - Flanks (6,600–7,150 RPM): 4 Green LEDs (Pairs 0 & 1).
    - Mid-Range (7,150–7,700 RPM): 4 Amber/Yellow LEDs (Pairs 2 & 3).
    - Center Ingress (7,700–8,525 RPM): 6 Red LEDs (Pairs 4, 5, 6).
    - Max Red Apex (8,525–8,799 RPM): Center Red LED 7 illuminates, completing 15-LED convergence meeting in the middle.
  - **Electric Blue Shift Strobe Flash:** Right at optimal upshift RPM (>= 8,800 RPM or `isShiftLightActive`), all 15 LEDs simultaneously strobe flash electric blue (`#38bdf8` / `0x38bdf8`) at 10 Hz (~50ms duty cycle).
  - **Synchronized Telemetry Displays:** Updated the 1:1 LCD screen border alert on the steering wheel, HUD RPM bar (`.rpm-shift-flash`), and mobile controller circles to flash in matching electric blue.

- **2026-11-09** [Commit: `ee31b16`] - Git Commit Hash Traceability & Agent Version Control Protocol in `docs/skills.md`:
  - **Traceability Registry (Section 5):** Added git commit registry mapping every major platform milestone to short and full commit hashes (`821bad7`, `7ec4d17`, `7dbf059`, `c0a93cf`, `9f09850`, `3657d77`), dates, scope, implemented subsystems, primary files modified, and verification test commands.
  - **Inline Specification Badges:** Annotated all technical specifications across Sections 1 through 4 (track ribbon, cross-section extrusion, anti-noclip barriers, pit lane, forest engine, CAD ingestion, wheel rig, UV wrap mapper, lighting, cockpit VOR camera, Pacejka tires, consumables, engine harmonics, and headphone DSP) with direct `[Commit: <short-hash>]` badges.
  - **Agent Version Control Protocol (Section 6):** Codified mandatory instructions for future agents to record commit SHAs, file lists, and verification test commands in `docs/skills.md` and keep the living design doc in sync.

- **2026-11-09** [Commit: `ee31b16`] - Live Vercel Production Deployment:
  - **Production Hosting:** Linked and deployed platform to Vercel at `https://fullofwater-chi.vercel.app` (and `https://fullofwater-le-fisches-projects.vercel.app`) with clean URL routing for host simulation and phone controller (`/controller`).
  - **Build Integrity Fix:** Committed `src/host/render/trackside-assets.ts` and synchronized `package-lock.json` metadata, ensuring reproducible headless cloud builds.

- **2026-11-09** [Commit: `3657d77`] - Phase 5 Nürburgring & Simulation Realism (Assetto Corsa Competizione Level) Complete & Validated:
  - **Surveyed Elevation Dynamics:** Verified 301.6m authentic vertical elevation drop (Breidscheid 323.1m to Hohe Acht 624.7m) with 33.0° banking at Caracciola-Karussell and smooth C2 spline orthonormal frames.
  - **Dense Eifel Forest ("The Green Hell"):** Implemented 3-tier dense vegetation engine (roadside undergrowth, mature spruce/pine canopies, deep mountain forest) rendering 1,379 trees per chunk with 2D spatial clearance hash grid anti-encroachment.
  - **Trackside Infrastructure:** Added 923 trackside assets including overhead steel truss sponsor bridges (Bilstein, Audi Sport, Yokohama, Dunlop), FIA debris catch fencing with dark wire mesh netting along spectator zones, and red-and-white tire barrier stacks and Tecpro energy absorption blocks at acute runoffs (Aremberg, Adenauer Forst, Wehrseifen, Brünnchen, Hohenrain).
  - **Anti-Noclip Thickened Barriers & Rapier CCD:** Extruded 3D volumetric barrier collision envelopes (depth $t = 0.60\text{ m} \ge 0.50\text{ m}$, 15 vertices per section) combined with Rapier Continuous Collision Detection (`bodyDesc.setCcdEnabled(true)`), preventing barrier tunneling on 300+ km/h impacts.
  - **Dedicated Drivable Pit Lane & Speed Limiter:** Implemented physically separate 7.5m concrete pit apron parallel to Start-Ziel straight, partitioned by continuous 1.05m concrete pit wall, deceleration entry lane, 10 marked team pit stalls with overhead lollipop gantries, and automated/manual 60 km/h pit speed limiter (`[L]` hotkey or mobile button) with staccato audio governor cuts and pit crew service stops.
  - **HUD Radar & Flag Cleanup:** Removed synthetic fake AI competitor dots from minimap radar and cockpit micro-radar; strictly retained player's personal best ghost car blip and real WebRTC peers; removed placeholder yellow flag cycling.
  - **ACC Vehicle Physics & Consumables:** Implemented slip-energy tyre degradation reducing peak Pacejka friction D, dynamic fuel burn (0.75 kg/L) shifting chassis mass and balance, and 3-zone brake thermal curve (cold bite under 200°C, optimal window 350–650°C at 1.05 efficiency, thermal fade above 750°C down to 0.43 at 1,100°C).
  - **Lighting & Atmospheric Ambience:** Calibrated rear taillights/brake lights to diffuse automotive luminance (`emissiveIntensity = 1.8` under braking) with localized ground bounce and zero forward cockpit light wash; continuous 24-hour day/night cycle with golden hour sunset and dawn scattering.
  - **Anti-Nausea Cockpit Camera (VOR):** Implemented 88% Vestibulo-Ocular Reflex horizon lock stabilizing camera pitch and roll against world horizontal plane; decoupled cockpit interior and chassis micro-vibration ($\le 2.5\text{ mm}$ displacement) for visceral peripheral bump feedback with zero motion sickness.
  - **Procedural Multi-Band Bump Dynamics:** Smooth non-jagged C2 cubic spline geometry overlaid with procedural Perlin undulations and tar expansion joints directly in 240 Hz suspension raycasting.
  - **Headphone-Safe Transmission DSP:** Overhauled transmission whine with 2nd-order Butterworth low-pass filter at 3,200 Hz (-12 dB/octave), static parametric notch filter at 3,500 Hz (Q = 3.0, gain -8.0 dB), driveline torque scaling (-18 dB during coasting), and master DynamicsCompressorNode brickwall limiter (-6 dBFS, 8:1 ratio).
  - **Automated Validation:** Created `scripts/test-phase5.ts` (`npm run test:phase5`) validating all 11 subsystems with 100% pass rate.

- **2026-11-09** [Commit: `c0a93cf`] - Official Project Re-Branding to "Full of Water":
  - **Platform Re-Branding:** Renamed the game from "Dual-Screen Web Racer" to **Full of Water** (`fullofwater`) across `package.json`, HTML document titles, Showroom Main Menu header branding, Vite and host startup console banners, and all technical documentation.

- **2026-11-09** [Commit: `c0a93cf`] - Showroom Main Menu Side-Docking & Unblocked 3D Car Viewport:
  - **Side-Docked Left Menu Column:** Re-architected both the Landing Portal (`landing-portal-wrap`) and Singleplayer 5-Step Sim Setup Wizard (`wizard-sidebar`) from center-screen overlays to an ultra-clean left-docked motorsport sidebar column (`width: min(460px, 36vw)`), leaving the right ~64% of the screen completely clear.
  - **Frustum-Shifted 3D Automotive Showroom Stage:** In `ShowroomStage`, dynamically offset camera projection matrix (`camera.setViewOffset`) rightward by half the sidebar width (`-Math.round(sidebarWidth / 2)`), centering the Porsche 911 RSR-19 directly in the open viewing space without skewing the 3D orbit pivot.
  - **Full Interactive Turntable & Discreet Control Hint:** Direct manipulation mouse/pointer drag (360° yaw swivel and stance pitch) and mouse wheel zoom remain 100% active across the entire open right viewport; added an obsidian glass viewport badge (`DRAG TO ROTATE • SCROLL TO ZOOM`).
  - **Responsive Viewport Support:** On smaller screens (< 860px), layout gracefully collapses to full width and resets camera frustum offset (`camera.clearViewOffset()`).

- **2026-11-09** [Commit: `7ec4d17`] - Anti-Nausea Cockpit Stabilization, Smooth Spline Bumps & Sound Design Pipeline:
  - **Anti-Nausea Cockpit Camera:** Implemented 85–90% Vestibulo-Ocular Reflex (VOR) horizon lock on internal camera sightlines; decoupled cockpit interior and chassis body vibration so the car shakes over bumps while driver view remains stable, preventing simulator sickness.
  - **Smooth Spline Geometry & Multi-Band Bumps:** Faired track extrusion along C2 continuous spline (zero polygonal jaggedness or DEM staircasing) combined with procedural multi-band surface undulations and tar expansion joints for tactile suspension excitation.
  - **Sound Design Skill (`docs/skills.md` Section 4):** Standardized audio synthesis manual covering multi-harmonic flat-six combustion pulses, straight-cut gearbox whine attenuation (3.2 kHz low-pass, 3.5 kHz notch, torque load scaling) to prevent headphone ear fatigue, tire scrub noise, kerb thumps, and master brickwall compression.

- **2026-11-09** [Commit: `7ec4d17`] - Phase 5 Nürburgring & Simulation Realism (Assetto Corsa Competizione Standard) Specification & Pipeline Manual:
  - **Strategic Re-Phasing:** Paused standalone Phase 3 and Phase 4; established Phase 5 (Nürburgring & Car Ultra-Realism) as active focus; shifted Private Multiplayer to Phase 6 and Multi-Class/Tracks to Phase 7.
  - **Surveyed Topography & Drastic Elevation Dynamics:** Calibrated vertical drop to authentic 306.8m (Breidscheid 320m to Hohe Acht 626.8m), sustained 11.7% Fuchsröhre plunge with severe G-compression, 300m Bergwerk climb, and authentic Karussell/Flugplatz camber.
  - **Dense Forest Immersion ("The Green Hell"):** Multi-tier forest walls with overhanging roadside canopies, 2D spatial clearance anti-encroachment grid, and GPU instancing with cross-quad billboard LODs maintaining 60–120 FPS.
  - **Trackside Infrastructure & Anti-Noclip CCD Barriers:** FIA debris catch fences atop Armco, red/white tire barriers and Tecpro blocks at runoffs, overhead sponsor bridges (Bilstein, Audi, Yokohama), 0.5m thick collision envelopes, and Rapier continuous collision detection (CCD).
  - **Dedicated Drivable Pit Lane:** Physically separate pit lane with concrete pit wall divider, deceleration entry, 7.5m concrete apron, 10+ marked team pit stalls with overhead lollipop gantries, and 60 km/h speed limiter.
  - **HUD Radar Cleanup:** Removed broken yellow flags and fake AI competitor dots; retained player ghost car blip for timed laps.
  - **ACC Physical Realism:** Slip-energy tyre wear reducing peak Pacejka friction D, dynamic fuel burn (0.75 kg/L) shifting weight balance, and 3-stage brake thermal efficiency curve (cold bite, optimal window, severe fade >750°C).
  - **Lighting & Endurance Ambience:** Diffuse rear taillights/brake lights (no forward cockpit spill), physically based sunset/dawn atmospheric scattering, and continuous 24-hour day/night endurance cycle.
  - **Pipeline Manual (`docs/skills.md`):** Published complete engineering guide for procedural track extrusion and vehicle CAD/GLB ingestion, wheel rigging, and livery mapping.

- **2026-11-07** [Commit: `7dbf059`] - Dynamic Personal Hotspot IP Detection & Auto-Resolution:
  - **Dynamic Interface Re-Evaluation:** Rewrote `getLocalIpAddress()` and `/api/network-info` in `vite.config.ts` to compute network interfaces on every request instead of caching the startup IP. When the laptop connects to a mobile Personal Hotspot (e.g. `172.20.10.x` on iPhone or `192.168.43.x` on Android), the QR code and controller link dynamically update to the hotspot IP (`https://172.20.10.2:5173/controller.html`) without restarting the server.
  - **Sub-5ms Hotspot Latency:** Direct P2P packet exchange over the cellular hotspot Wi-Fi or USB tethering connection between the iPhone controller and Mac host.

- **2026-11-07** [Commit: `7dbf059`] - Rolling Starts Completely Removed (Universal Standing F1 5-Red-Light Starts Everywhere):
  - **Eliminated Rolling Starts:** Deprecated and scrapped the rolling start state machine, 3-light countdown, and formation speed governor platform-wide per user directive (*"get rid of rolling starts entirely"*).
  - **Universal 2x2 Grid Placement:** Nordschleife, 24h Gesamtkurs, and GP-Strecke now consistently spawn in staggered 2x2 grid slots behind Start/Finish line (sample 0) facing downstream.
  - **Overhead FIA 5-Light Cluster & Launch Clamp:** All tracks feature the authentic overhead 5-red-light starting gantry, 1.0s sequential light ignition, random 0.4s–2.4s hold delay, jump-start detector (> 0.25m), and simultaneous lights out green flag release.

- **2026-11-07** [Commit: `7dbf059`] - Mobile Phone Controller Bridge & QR Network Realignment:
  - **Local Network Wi-Fi QR Resolution:** In `MainMenu`, `generateQrCode()` previously defaulted to `window.location.origin` (`localhost:5173`), which caused mobile devices scanning the QR code to fail with unreachable host errors. Wired `/api/network-info` fetch so the QR code and pairing link dynamically encode the Mac host's true local network IPv4 address (`https://128.189.69.240:5173/controller.html`).
  - **Immediate Page-Load WebSocket Connection:** Mobile controller now initiates `connectWebSocket()` on page load rather than delaying until the "ENGINE START" push-button is tapped, giving immediate "WHEEL LINKED" confirmation on the host menu.
  - **Mobile Background Lifecycle Revival (`visibilitychange`):** Added `visibilitychange` event listeners to both [`controller.ts`](src/controller/controller.ts) and [`host-server.ts`](src/host/net/host-server.ts), automatically reconnecting dormant WebSockets when mobile Safari is resumed from lock screen or app switching.

- **2026-11-07** [Commit: `7dbf059`] - Reverse Lockout Resolution & Grand Prix Start/Finish Realignment:
  - **Reverse Lockout during Starting Sequences:** Diagnosed and fixed vehicle reversing backwards during standing starts and rolling formations. Holding brakes at standstill accumulated `reverseHoldTimer > 0.30s`, shifting drivetrain into reverse gear (-1) under full throttle. Added `setReverseLock(locked: boolean)` on `Drivetrain` and `RaycastVehicle`, actively locking the transmission into 1st gear whenever `RaceProcedureDirector.isProcedureActive()`.
  - **Authentic Grand Prix Start/Finish Line (`osm_gp.json` & `stadium-assets.ts`):** Rotated surveyed GP-Strecke loop coordinates by 95 sample points, placing sample 0 directly on the main straight in front of the Haupttribüne and pit complex facing southwest towards Castrol-S Turn 1. Aligned start timing gantry, pit garages (samples 2–72, +26m right), and Haupttribüne (samples 0–75, -28m left) with 2x2 staggered starting grid boxes behind the line.
  - **Qualifying Auto-Broadcast & Grid Keybinding:** Completing a valid qualifying hotlap broadcasts the lap time to all room peers and opens the Grid Staging modal. Added `[G]` hotkey in race to toggle the official starting grid dialog.

- **2026-11-07** [Commit: `7dbf059`] - Direct Session Ingress, 2-Stage Multiplayer Ready Gates & Grid Seeding:
  - **Singleplayer Direct Launch:** Drivers proceed straight from configuration into race starting procedures without artificial 10s delay.
  - **Multiplayer 2-Stage Ready Architecture:**
    - Stage 1: All drivers ready up in lobby before host launches Qualifying Hotlap.
    - Stage 2: Post-quali leaderboard shows seeded grid (P1–P10); all drivers ready up before host launches Race starting sequence.
  - **Simplified HUD:** Redundant runtime toggles (`[U]`, `[T]`, etc.) removed from top-left HUD.

- **2026-11-07** [Commit: `7dbf059`] - Proper Sim Landing Hub, Stepped Configuration Flow, 10-Car Qualifying & HUD Simplification Architecture:
  - **Landing Portal Selection:** Clean two-path sim entry separating Singleplayer Simulation from Multiplayer Paddock.
  - **Stepped Simulation Wizard:** Sequential setup (Class -> Vehicle -> Circuit -> Mode/Laps -> Weather/Time) creating an authentic, deliberate sim-racing paddock preparation experience.
  - **10-Second Staging Gate:** Added a pre-load readiness buffer with an audible 10-second countdown before loading into the track, eliminating the bug where rolling/standing start sequences fire while the driver is still browsing menus.
  - **10-Car Multiplayer & Pre-Race Qualifying:** Expanded lobby support to 10 cars with a pre-race qualifying shootout to determine starting grid order (P1–P10) based on fastest lap times.
  - **HUD Simplification:** Streamlined in-game top-left HUD by eliminating pre-configured environmental toggle chips (`[U]`, `[T]`), presenting an uncluttered professional timing & split cluster.

- **2026-11-07** [Commit: `7dbf059`] - Phase 4 Implementation: Private 4-Digit Lobbies, Dynamic Start Sequences, Smart Near-Crash Track Recovery & Kinematic Collision Modes:
  - **Step 4.1: Private 4-Digit Lobbies & Mesh Networking:**
    - Implemented 4-digit numeric room address space `[0000, 9999]` with `/api/create-room` endpoint and WebSocket signaling message `create_private_room`.
    - Added quick-join URL query parameter support (`?room=4821`) and one-click "COPY LINK" clipboard sharing.
    - Verified 44-byte binary WebRTC DataChannel packet transmission with 60 Hz pose streaming, dead-reckoning extrapolation, and sub-millimeter unpacking.
  - **Step 4.2: Host Race Configuration & Setting Synchronization:**
    - Delivered host control panels in `<dialog id="webrtc-lobby-dialog">`: circuit selection, lap count (1–25), max competitors (2–16), and collision mode toggle.
    - Added driver readiness toggling and host authoritative race start synchronization (`race_start_launch`).
  - **Step 4.3: Grand Prix Standing Start F1 5-Red-Light Sequence (`RaceProcedureDirector`):**
    - Built FIA F1 standing start state machine for GP-Strecke: 2x2 grid boxes, vehicle launch clamp (brakes locked, throttle limiter), 5-light sequence at 1.0s increments, random 0.4s–2.4s hold delay, simultaneous lights out.
    - Integrated jump-start detector logging violations if forward displacement $>0.25\text{ m}$ during red light illumination (+10.0s penalty).
  - **Step 4.4: Nürburgring Nordschleife Rolling Start 3-Light Formation:**
    - Implemented authentic rolling start for Nordschleife & 24h: 350m formation rolling approach through Tiergarten / Antoniusbuche with automated 60–80 km/h speed governor.
    - Built 3D overhead gantry in world space and HUD overlay with 3-beacon countdown (`3` -> `2` -> `1` -> Flashing Green).
    - Speed governor disengages automatically upon crossing Start/Finish line for full acceleration.
  - **Step 4.5: Smart Near-Crash Track Recovery Respawn:**
    - Handled manual trigger `[R]`, mobile `RESPAWN` button, upside-down rollover ($>78^\circ$ tilt for $>2.5\text{s}$), and off-track immobilization ($>4.0\text{s}$).
    - Projected crash coordinates $\mathbf{p}_{\text{crash}}$ onto centerline spline, computed invariant anti-exploit offset $s_{\text{respawn}} = \max(0, s_{\text{crash}} - 8.0\text{ m})$, positioned vehicle centered on asphalt $+0.35\text{ m}$ along road normal $\mathbf{n}$, aligned with track tangent $\mathbf{t}$, reset dynamics ($\mathbf{v}=\mathbf{0}, \boldsymbol{\omega}=\mathbf{0}$), and latched `isLapValid = false`.
    - Implemented 3.0s translucent ghost invulnerability with pulsating cyan shield aura (`CarMeshRig.setGhostMode`).
  - **Step 4.6: Dual Collision Modes:**
    - Ghost Mode (Default): remote cars rendered as 3D visual rigs without Rapier rigid bodies.
    - Kinematic Impulse Mode: remote cars instantiate kinematic Rapier box colliders ($4.5\text{ m} \times 1.85\text{ m} \times 1.1\text{ m}$); local car bypasses contact during ghost invulnerability.
  - **Verification:** Built automated test suite `scripts/test-phase4.ts` and added `npm run test:phase4`, achieving 100% pass across all validation suites and `npm run build`.

- **2026-11-07** [Commit: `7dbf059`] - Phase 4 (Private 4-Digit Lobbies, Dynamic Start Sequences & Near-Crash Track Recovery) & Phase 5 (Multi-Class Motorsport Ecosystem & Dynamic Series) Specifications:
  - **Phase 4 Specification & Brainstorming Architecture:**
    - Documented private multiplayer lobbies addressed exclusively via memorable 4-digit join codes (e.g., `4821`, `7104`) with host controls (circuit, lap count, 2–16 max competitors, and collision toggle).
    - Specified format-specific race start procedures: Grand Prix standing start with official F1 5-red-light sequence (1.0s increments, random 0.4–2.4s hold, jump-start detection, no rolling start) versus Nürburgring Nordschleife rolling start with paced formation (60–80 km/h) and a floating 3-light HUD countdown rig.
    - Designed smart near-crash track recovery respawn: projects crash coordinates onto centerline spline, recovers vehicle 8m behind incident point ($s_{\text{respawn}} = \max(0, s_{\text{crash}} - 8.0\text{ m})$) facing valid track direction, with 3.0s ghost invulnerability and lap invalidation latch.
    - Defined multiplayer collision modes: default Ghost Mode (no Rapier rigid body, zero collision desync) versus Kinematic Impulse Mode.
  - **Phase 5 Multi-Class Motorsport Ecosystem & Dynamic Series Hub:**
    - Established vehicle class taxonomy: LMH / LMDh Prototypes (700 HP hybrid, high downforce), GT3 / GTE (515–540 HP, production racers), Formula / Single-Seater (1,000 HP, 3.5+ G lateral), Porsche Cup (analog, no TC/ABS), and GT4 Clubsport.
    - Outlined iconic international circuits for roster expansion: Spa-Francorchamps, Monza, Circuit de la Sarthe (Le Mans), Suzuka, and Mount Panorama (Bathurst).
    - Designed multi-tier dynamic Main Menu evolution featuring championship series selection, class-filtered car grids, race calendars, and custom team livery options.

- **2026-11-07** [Commit: `7dbf059`] - Pit Lanes Scrapped (Infinite Tyre & Fuel Everywhere), Exterior-Only Rain (Zero Cockpit Rain), and Recessed High-Output Racing Headlights & Brake Lights:
  - **Pit Lanes Scrapped & Infinite Tyre/Fuel Active Everywhere:**
    - Deleted `src/host/gameplay/pit-lane.ts`, `src/host/ui/garage-setup-ui.ts`, and `src/controller/ui/pit-setup-menu.ts`, and removed all pit lane / garage setup buttons and protocol messages across Host and Controller.
    - Configured `RaycastVehicle` (`src/host/physics/raycast-vehicle.ts`) with `consumablesEnabled = false`, `wearRateMultiplier = 0.0`, and `fuelBurnMultiplier = 0.0` by default so infinite tyre life and infinite fuel remain active at all times, including in WebRTC P2P multiplayer with friends.
    - Restored the clean dark placeholder box on the Porsche 911 RSR 3D steering wheel LCD (`src/host/render/cockpit/rsr-steering-wheel.ts`).
  - **Exterior-Only Rain & Clear Cockpit Visibility (`src/host/render/environment-manager.ts`):**
    - Added `sampleExteriorRainXZ()` restricting all 1,600 3D rain streak particles to an exterior cylindrical annulus ($r \in [4.8\text{ m}, 34.0\text{ m}]$) around the camera with `depthTest: true` so rain never spawns or falls inside the cockpit cabin.
    - Updated the windshield droplet shader to `discard` across the entire lower cockpit ($vUv.y < 0.50$, covering the steering wheel and dashboard) and central road sightline ($\text{distFromSight} < 0.32$), removing the opaque wiper bar and reduced rain fog density so track visibility remains crystal clear.
  - **Recessed High-Output Endurance Racing Headlights & Brake Lights (`src/host/render/car-mesh.ts`, `src/host/render/livery-system.ts`):**
    - Removed the two floating cylinder circles (`leftLens`, `rightLens` at $(\pm 0.72, 0.52, 2.08)$) and floating taillight bar from `this.headlightsGroup` that hovered above the front fenders and blocked the driver's cockpit view.
    - Bound `headlightLensMaterial`, `taillightMaterial`, and `brakeLightMaterial` directly to the authentic recessed 3D meshes inside `public/assets/cars/porsche_992_rsr/model.glb` (`Headlight_Emissive`, `HeadLight_Glass`, `HeadLight_Housing_Static`, `Signal_Front_Emissive`, `Taillight_Strip_Emissive`, `Taillight_Brake_Emissive`, `Tailgate_Brake_Emissive`, `Taillight_Main_Glass`), and recessed the fallback `proxyGroup` lights inside dark housing pockets below the fender line.
    - Upgraded racing headlight `THREE.SpotLight` beams (`distance = 280m`, `decay = 0.45`, `intensity = 24.0`) + wide cornering apron flood `SpotLight` (`distance = 115m`, `decay = 0.50`, `intensity = 14.0`) + recessed rear brake `THREE.PointLight` emitters driven by live brake telemetry.
  - **Verification:** Updated `scripts/test-phase3.ts` and verified 100% pass across `npm run build`, `npm test`, `npm run test:phase2`, and `npm run test:phase3`.

- **2026-11-07** [Commit: `7dbf059`] - Phase 3: Advanced Motorsport Systems Implementation & Verification (3.1, 3.2, 3.3, 3.4):
  - **Phase 3.1: Interactive Pit Lane & Garage Setup UI (`pit-lane.ts`, `garage-setup-ui.ts`, `pit-setup-menu.ts`, `protocol.ts`):**
    - Built `PitLaneManager` with 3D Pit Box stall geometry, gantry, pit box entry detection ($\le 105\text{ km/h}$), automatic braking (`isPitAutoStopping`), overhead 3D Garage Bay spotlights, and mouse-orbitable inspection camera.
    - Built `GarageSetupUI` on Host and `ControllerPitSetupMenu` on Mobile Controller for tires (`slick_soft`, `slick_medium`, `slick_hard`, `wet`), fuel load (`10–110 L`), wing angle (`5°–18°`), brake bias (`50%–66%`), suspension springs, TC (`0–5`), and ABS.
    - Wired bidirectional WebSocket control messages (`pit_state_sync`, `setup_param_sync`, `pit_action_sync`) across `vite.config.ts`, `host-server.ts`, and `controller.ts`, plus `ControllerButtons.ENTER_PIT` bitflag.
  - **Phase 3.2: Tyre Degradation, Thermal Fade & Consumables (`raycast-vehicle.ts`, `brakes.ts`, `aero.ts`):**
    - Implemented 240 Hz contact patch slip energy integration ($E_{\text{slip}} = \int |F \cdot v_{\text{slip}}| dt$) accumulating per-wheel tire wear and reducing peak Pacejka friction multiplier $D$.
    - Implemented thermal brake fade above $750^\circ\text{C}$ in `BrakeSystem`, reducing brake pad friction coefficient $\mu_{\text{pad}}$ ($0.42 \to 0.19$) and clamping torque under sustained heavy braking.
    - Implemented dynamic fuel mass depletion at $0.75\text{ kg/L}$ (`FUEL_DENSITY_KG_PER_LITER = 0.75`), updating Rapier rigid body mass (`setAdditionalMass`) and front/rear weight distribution in real time.
    - Replaced the placeholder box on the Porsche 911 RSR 3D steering wheel LCD (`rsr-steering-wheel.ts`) with live 4-corner Tire Health (`%`), Tire/Brake Temperatures (`°C`), Fuel Load (`L` / `kg`), Compound badge, and Pit Status.
  - **Phase 3.3: Dynamic Environment & Weather (`environment-manager.ts`, `drying-line.ts`, `car-mesh.ts`):**
    - Built `EnvironmentManager` with modular day/night solar cycle (`0–24h`, `[L]` presets), dynamic sky dome/fog modulation, and automatic dual `THREE.SpotLight` vehicle headlights (`[H]` toggle) + brake/taillight emissives on `CarMeshRig`.
    - Built 1,600-streak 3D rain particle emitter (`THREE.LineSegments`) around the active camera and a custom GLSL windshield rain droplet refraction & animated wiper sweep shader in cockpit view (`[W]` weather cycle).
    - Built `TrackDryingLine` (`512 × 16` 2D moisture grid) enforcing a $40\%$ wet surface friction reduction, slick-tire hydroplaning above $145\text{ km/h}$ in standing water, wet-tire water evacuation, and dynamic racing groove water displacement.
  - **Phase 3.4: 9-Sector Timing, Ghost Car & WebRTC P2P Multiplayer (`lap-timer.ts`, `ghost-car.ts`, `webrtc-lobby.ts`):**
    - Upgraded `NordschleifeLapTimer` to a full 9-sector timing breakdown (`S1 · Hatzenbach` .. `S9 · Döttinger Höhe`) with purple/green/yellow sector splits and distance-interpolated live `+/-` delta HUD bar.
    - Built `GhostCarManager` recording 30 Hz lap keyframes to `localStorage`, automatically saving personal best laps, and rendering a translucent holographic 3D ghost car via `lerp`/`slerp` interpolation (`[K]` toggle).
    - Built `WebRTCMultiplayerLobby` (`<dialog>` modal UI opened via `[O]` or HUD button) with `RTCPeerConnection` + unordered `RTCDataChannel`, room signaling in `vite.config.ts`, manual SDP token exchange, 1-click in-browser Loopback P2P Pace Peer, 44-byte binary pose packets, and 3D remote peer car rendering.
  - **Verification:** Added `npm run test:phase3` (`scripts/test-phase3.ts`); verified 100% pass across `npm test`, `npm run test:phase2`, `npm run test:phase3`, and zero-error production build (`npm run build`).

- **2026-11-07** [Commit: `821bad7`] - Strict Phase 2 Release Cap & User Authorization Policy:
  - Formally established release boundary: no releases permitted without explicit user authorization.
  - Project code and public repository state are strictly capped up to Phase 2; no GitHub releases, git tags, or production deployments will be triggered without explicit user sign-off.

- **2026-11-07** [Commit: `821bad7`] - Version Control & Automatic GitHub Sync:
  - Initialized dedicated Git repository in project root with clean `.gitignore`.
  - Added project `README.md` documenting architecture, local HTTPS setup, and validation commands.
  - Configured public GitHub repository push workflow (`dual-screen-web-racer`) to push all code, assets, and documentation once after every phase completion.

- **2026-11-07** [Commit: `821bad7`] - Minimalist Luxury Motorsport Showroom Landing Page Polish & Unnecessary Text Eradication:
  - **Eradicated Unnecessary Description Texts & Clutter (`src/host/ui/main-menu.ts`):**
    - Removed multi-line `<p class="track-highlight">` description paragraphs, redundant difficulty badges, and emojis (`🏁`, `⮡`, `📱`) from all circuit cards.
    - Removed the floating `.menu-center-hint` banner (`"DRAG ANYWHERE TO SWIVEL..."`) that obstructed the Porsche 911 RSR's swan-neck rear wing in top-down camera views.
    - Removed the verbose header subtitle (`"Porsche Motorsport Sim-Lite Experience • Apple Silicon M-Series"`), redundant section eyebrows, duplicate `#80` header badge, and bottom sub-hint caption (`"Locks car & track • Return via [ESC] or Leave to Menu"`).
  - **Obsidian Carbon Glass & Architectural Studio Layout (`src/host/host.css`):**
    - Redesigned top bar with a minimal `PORSCHE | 911 RSR GTE` wordmark and Guards Red accent border on the left, paired with a live status indicator pill and vector QR `PAIR PHONE` button on the right.
    - Streamlined left `CIRCUIT` panel (`336px`) into 4 single-line cards with a Guards Red active accent bar and tabular `KM · TURNS` metrics.
    - Streamlined right `911 RSR-19` panel (`384px`) with a 4-column hairline telemetry strip (`515 HP`, `9,000`, `318 KM/H`, `1,245 KG`), a 4×2 grid of all 8 livery swatches (eliminating horizontal scrollbar clipping of `#00`), a unified `#` input + 4×2 quick-number grid (eliminating orphan line-wrapping), and a Porsche Guards Red `START SESSION [ENTER]` button.
  - **Refined 3D Turntable Platter & Neutral Studio Lighting (`src/host/render/showroom-stage.ts`):**
    - Replaced the bright cyan 64-segment torus ring (`0x38bdf8`) and cyan backlight with a subtle 128-segment brushed platinum chamfer ring (`0xe4e4e7`, `opacity: 0.16`) and neutral cool-silver studio rim lighting (`0xe2e8f0`).
  - **Verification:** Verified with `landing_page_polished_hero.png` and `landing_page_polished_topdown.png`, 100% pass on `npm test` and `npm run test:phase2`, and zero-error `npm run build`.

- **2026-11-06** [Commit: `821bad7`] - Karussell Hairpin Voronoi Embankment Clamping, 2D Elevation Shelf Harmonization, Tree Voronoi Ownership & Extended DEM Sculpting:
  - **2D Voronoi Perpendicular Bisector Embankment Clamping (`track-mesh-generator.ts`):**
    - Identified why the top (exit) part of the Karussell's terrain covered the bottom (entry) leg (`Steilstrecke`, $s = 11,830\text{ m}\dots 12,030\text{ m}$): at the hairpin neck, the entry and exit centerlines are only $27.9\text{ m}\text{–}45\text{ m}$ apart horizontally, yet `TrackMeshGenerator` previously extruded fixed $35\text{ m}$ embankments ($45.05\text{ m}$ from centerline), causing 163 embankment vertices from the upper exit leg ($s = 12,180\text{ m}\dots 12,350\text{ m}$) to stretch $17.15\text{ m}$ past the lower leg's centerline and form a green terrain roof directly over the lower road.
    - Implemented exact 2D Voronoi perpendicular bisector clamping ($s_{\text{bisector}} = \frac{D^2}{2u} - 1.2\text{ m}$) with $C^1$ Hermite sub-slice interpolation and vertical anti-roof floor clamping ($y \le y_{\text{nearbyMin}} - 0.80\text{ m}$). Reduced embankment vertices overlapping road from 163 to **0** across all circuits (minimum clearance to any non-adjacent centerline $\ge 15.66\text{ m}$).
  - **2D Hairpin Elevation Shelf Harmonization (`osm_nordschleife.json`, `osm_24h.json`, `osm_gp.json`):**
    - Harmonized elevation benchmarks across the `Steilstrecke / Karussell / Hohe Acht` hairpin neck ($s = 11,760\text{ m}\dots 12,420\text{ m}$ at $584.2\text{ m}\to 585.8\text{ m}$) and `Dunlop-Kehre` hairpin ($s = 2,600\text{ m}\dots 3,300\text{ m}$ centered on the true $2,970\text{ m}$ apex), eliminating the artificial $15\text{ m}\text{–}33\text{ m}$ 1D arc-length cliff between parallel roads $28\text{ m}$ apart while preserving the full $301.6\text{ m}$ Nordschleife vertical drop ($323.1\text{ m}$ to $624.7\text{ m}$).
  - **Voronoi Tree Corridor Ownership & Deep Subterranean Trunk Roots (`forest-foliage.ts`):**
    - Added Voronoi corridor ownership validation in `TrackSpatialGrid.isNearAnyTrackSegment`: rejects any candidate tree that crosses closer to a non-adjacent track segment than to its spawning segment, preventing upper-leg trees from spawning over the lower Karussell road.
    - Constrained lateral tree placement strictly within the solid embankment footprint ($16.0\text{ m}\dots 38.0\text{ m}$), matched `yDrop` to the exact embankment slope, and extended tree trunk cylinders down to $Y = -2.4\text{ m}$ so trunks never float on steep slopes.
  - **Extended & Multi-Track Corridor-Sculpted DEM (`tracks/nordschleife/dem.json`):**
    - Extended `dem.json` grid from $n_z = 102$ to $n_z = 118$ ($z_{\max} = 4,835.1\text{ m}$) to cover the entire southern loop of the GP-Strecke (`Dunlop-Kehre` at $z = 4,374\text{ m}$), and sculpted every DEM vertex within $75\text{ m}$ of any circuit to sit $3.5\text{ m}$ below the **minimum** nearby track elevation across all 3 layouts (`nordschleife`, `24h`, `gp`).
  - **Verification:** Verified 0 embankment-over-road vertices, 0 DEM clipping violations across all 3 circuits, 100% pass on `npm test` and `npm run test:phase2`, clean `npm run build`, and visual screenshot verification at $11.85\text{ km}$, $11.95\text{ km}$, $12.09\text{ km}$, and $12.26\text{ km}$.

- **2026-11-06** [Commit: `821bad7`] - Elimination of Triangle-Step Bumpiness, Taubin Zero-Shrinkage Curve Fairing, Analytical Spline Frames & 2nd-Order Pneumatic Damper Filtering:
  - **Fixed 4th-Order Tangent Z-Divisor Bug (`centerline.ts`):**
    - Fixed missing `/ 12` divisor on the $Z$ component of the 4th-order central-difference tangent in `centerline.ts`, which had previously scaled $t_z$ by $12\times$ relative to $t_x$ and $t_y$, causing `sp.normal` to wobble and tilt road cross-sections vertically across East-West segments.
  - **8-Pass Taubin Zero-Shrinkage Curve Fairing (`centerline.ts`):**
    - Applied an 8-pass Taubin $\lambda/\mu$ fairing filter ($\lambda = 0.45, \mu = -0.473$) to the raw surveyed loop coordinates, removing 5m–15m OpenStreetMap polyline vertex discretization kinks while keeping vertical elevation within $< 2\text{ mm}$ of surveyed SRTM data and preserving corner radii without shrinkage.
  - **Twist-Free Unbanked Corners & Fixed-Sign Karussell Bowls (`centerline.ts`):**
    - Removed step-function landmark banking and per-sample `turnRate` sign-flipping (which caused $11^\circ\text{–}44^\circ$ cross-camber quad twists whenever `turnRate` crossed zero). Maintained $0^\circ$ cross-camber on standard corners and smooth cosine-bell inward banking strictly on Caracciola-Karussell ($33.0^\circ$) and Mini-Karussell ($22.0^\circ$).
  - **Direct Analytical Spline Frame & $C^1$ Hermite Width/Banking Interpolation (`track-mesh-generator.ts`):**
    - Replaced `sp0.normal.lerp(sp1.normal, t)` with direct analytical frame construction from the spline tangent $\mathbf{T}(t)$ and horizontal right vector $\mathbf{h}_{\text{right}} = (T_z, 0, -T_x)$, guaranteeing $b_y \equiv 0$ on all unbanked sections and $C^1$-continuous Hermite interpolation of `bankingRad` and `trackWidth`.
    - Sub-divided collision road cross-section into 4 lateral lanes (`colVertsPerSection = 11`, adding `pRoadGrooveLeft` and `pRoadGrooveRight` at $\pm 0.46 \times \text{halfW}$), reducing diagonal triangle non-planarity by $> 2\times$ and matching visual racing groove vertices.
  - **2nd-Order Pneumatic Suspension Damper Filtering & Chassis Clearance (`raycast-vehicle.ts`):**
    - Added 2nd-order low-pass filtering on `suspVel` (`lerp` on both `compression` at $0.28$ and `suspVel` at $0.22$) so crossing $C^0$ triangle edges at 250+ km/h never produces step impulses in damper force.
    - Elevated `chassisCollider` bottom edge to $+0.50\text{ m}$ in local chassis space (`cuboid(0.82, 0.22, 1.98)` at `(0, 0.72, 0)`), preventing the chassis box from ever scraping or snagging on road triangles under heavy braking pitch or banked bowl compressions while still colliding with $1.15\text{ m}$ Armco barriers.
  - **Verification:** Mesh audit across all 24,847 Nordschleife slices confirmed `over1Deg` dropped from 5,370 to 5 and high-speed vertical G-force chatter dropped from $29.26\text{ G}$ to $0.15\text{–}0.18\text{ G}$ at $200\text{–}260\text{ km/h}$. 100% pass on `npm test`, `npm run test:phase2`, and `npm run build`.

- **2026-11-06** - Authentic Inside-Bowl Karussell Banking, Grounded Embankments (Zero Flying Terrain) & Strict Tree Barrier Enclosure:
  - **Dynamic Inside-Bowl Banking Calculation (`centerline.ts`):**
    - Corrected banking inversion where positive rotation around tangent previously elevated the inside of the Karussell bowl $5.45\text{ m}$ higher than the outside.
    - Implemented analytical turn-direction banking equation $\text{effectiveBanking} = \operatorname{sign}(\text{turnRate}) \times |\text{bankingRad}|$, guaranteeing the inside of every banked corner is sunken into the bowl and the outside is elevated.
    - Restored authentic natural camber on high-speed sweepers and compressions: Fuchsröhre ($5.5^\circ$), Flugplatz ($3.5^\circ$), Schwedenkreuz ($3.0^\circ$), Brünnchen ($4.0^\circ$), Galgenkopf ($4.5^\circ$), and Kleines Karussell ($22.0^\circ$).
  - **Grounded Embankments & Elimination of Flying Terrain (`track-mesh-generator.ts`):**
    - Reprojected the 35-meter trackside grass embankments along horizontal lateral normal $\mathbf{h}_{\text{right}} = (t_z, 0, -t_x)$ ($Y = 0$) with downward vertical offsets, completely eliminating the $22.7\text{ m}$ flying triangular wall that previously soared into the sky at the Karussell.
  - **Strict Tree Barrier Enclosure & Grounded Tree Trunks (`forest-foliage.ts`):**
    - Repositioned trees using horizontal lateral vector $\mathbf{h}_{\text{right}}$ ($Y = 0$), completely eliminating trees floating $11\text{ m}$ in mid-air on banked corners.
    - Shifted minimum lateral tree distance to $16.0\text{ m}$ (well outside the $10.05\text{ m}$ Armco barrier) and expanded safety clearance margin to $9.5\text{ m}$ ($\text{threshold} = w_{\text{track}} / 2 + 9.5\text{ m} = 14.5\text{ m}$ loop-wide), strictly enclosing all trees behind the safety barriers.
  - **Track Timing Invalidation Documentation:** Fully documented track projection, tolerance thresholds, and invalidation latching in Section 3.20.
  - **Verification:** Verified with 100% test pass on `npm test` and `npm run test:phase2`, clean TypeScript `npm run build`, and visual screenshot inspection in `karussell_fixed_entry.png`, `karussell_fixed_apex.png`, and `karussell_fixed_exit.png`.

- **2026-11-06** - Grand Prix Circuit Front Straight Stadium Alignment & Encroachment Removal:
  - **Relocated Haupttribüne Grandstand to True Front Straight (`stadium-assets.ts`):**
    - Corrected sample range from 15–75 (hairpin turn) to 85–165 (the authentic 450-meter Grand Prix Start/Finish straightaway, $s = 400\text{ m} \dots 850\text{ m}$).
    - Positioned at lateral offset $-28.0\text{ m}$ (driver's left), providing over $21.5\text{ m}$ of open asphalt verge/grass clearance.
    - Stadium specs: 6 tiers, $18.0\text{ m}$ depth, $11.0\text{ m}$ height, red/white seating modules, forward-pitched cantilever steel canopy roof, and sponsorship banners.
  - **Relocated Concrete Pit Complex & Team Garages:**
    - Corrected sample range to 88–162 along the front straight at lateral offset $+26.0\text{ m}$ (driver's right).
    - Specs: $18.0\text{ m}$ building depth, $5.5\text{ m}$ ground floor garages, $4.0\text{ m}$ upper VIP hospitality deck with panoramic glass windows, and concrete pit wall at $+11.0\text{ m}$ from centerline ($4.5\text{ m}$ clear verge from asphalt edge).
    - Eliminated previous 140m straight bridge that sliced across the hairpin loop.
  - **Orthonormal Basis Frames & Axis Swap Resolution:**
    - Formed explicit Frenet orthonormal basis matrices ($\mathbf{X} = \text{lateral/driver's right}, \mathbf{Y} = \text{up}, \mathbf{Z} = \text{forward tangent}$) via `Matrix4.makeBasis()`.
    - Corrected `BoxGeometry` parameters so depth along $X$ steps perpendicular to the track and width along $Z$ extends along the track, eliminating the previous 90-degree sideways rotation across the racetrack.
  - **Automated Anti-Encroachment Clearance Filter:**
    - Evaluates every candidate grandstand module's front edge against all track centerline points across the circuit; strictly rejects/clamps any module closer than $12.0\text{ m}$ to any centerline point, guaranteeing zero track encroachment.
  - **Start/Finish Overhead Timing Gantry:**
    - Placed overhead timing gantry with FIA 5-bulb starting light cluster at sample 95 on the front straight and sample 0, with $24.0\text{ m}$ lateral span and $8.5\text{ m}$ vertical clearance.
  - **Verification:** Verified with 100% test pass on `npm test` and `npm run test:phase2`, clean TypeScript `npm run build`, and visual screenshot inspection in `gp_sample_70_chase_clear_track.png` and `gp_sample_105_front_straight_stadium.png` confirming zero buildings on track.

- **2026-11-06** - Low-Profile Dashboard Dual-Screen Pod & Rear Exterior-Mounted Camera Architecture:
  - **100% Panoramic Windshield Sightlines (`gt-cockpit.ts`):**
    - Repositioned the central dashboard mounting bracket from elevated cowl height down onto the center console stack $(X = -0.10, Y = 0.51, Z = 0.26)$ with tilt $-0.12\text{ rad}$ and yaw $-0.38\text{ rad}$, snug against the lowered center tunnel switch console.
    - Scaled the Digital Rear-View Mirror monitor down to a compact $0.16\text{ m} \times 0.08\text{ m} \times 0.018\text{ m}$ carbon housing with $0.15\text{ m} \times 0.07\text{ m}$ active screen ($2:1$ widescreen aspect ratio, matching the $512 \times 256$ render target with zero distortion).
    - Scaled the In-Cockpit Micro Radar Display to $68\%$ ($0.129\text{ m} \times 0.088\text{ m}$) mounted at $y = -0.055\text{ m}, z = -0.015\text{ m}$ directly below the digital mirror on the center stack.
    - Result: Top edge sits strictly below the bottom windshield frame ($Y \le 0.55\text{ m}$), opening a completely clear, unobstructed view through the windshield from A-pillar to A-pillar over the hood, road, and apexes.
  - **Rear Exterior Mounted Camera Systems (`cockpit-cam.ts` & `rear-view-mirror.ts`):**
    - Eliminated internal cabin pivot for the main screen "Look Behind" view (`cockpit-cam.ts`). When active (`isRearViewActive` / `[B]` / `[V]` / mobile button), the camera instantly mounts at the rear exterior of the vehicle $(X = 0, Y = 1.15, Z = -2.35)$ looking straight backward down the track. Completely eliminates seeing interior seats, headrests, or roll cages, providing an unobstructed panoramic view of trailing cars.
    - Repositioned the digital rear-view mirror screen feed camera (`rear-view-mirror.ts`) from internal second-row position ($Z = -0.60\text{ m}$) to the rear bumper / rear spoiler base $(X = 0, Y = 1.05, Z = -2.25)$, giving a crisp, wide-angle rear camera feed on the in-cockpit screen.
  - **Verification:** Verified with 100% test pass on `npm test` and `npm run test:phase2`, clean TypeScript `npm run build`, and visual screenshot inspection in `cockpit_lowered_screens_windshield_clear.png` and `cockpit_rear_view_mounted_at_rear.png`.

- **2026-11-06** - Eradication of Flying Tracks in Sky (Corridor Height Constraint Clamping) & Driver-Centric Minimap/Radar Turn Direction Alignment:
  - **Zero Flying Tracks in Sky (`tracks/nordschleife/dem.json`):**
    - Identified root cause of floating tracks high in the sky (e.g. at Hatzenbogen $s = 725\text{ m}$ where tracks hovered 93m in the air): the DEM terrain elevation grid had only been clamped downwards when peaks were too high, leaving valleys and plateaus at 520m while the track sat at 615–626m.
    - Sculpted DEM corridor heights across all 10,016 surveyed circuit samples with a strict corridor clamp: for any vertex within 75m of the track, $h \le \min(p_y - 2.5\text{ m})$, smoothly blended outward to 180m.
    - Result: Min clearance across all 10,016 points is $\ge 2.00\text{ m}$ below asphalt grade everywhere (Nordschleife: 2.06m; 24h: 2.00m; GP-Strecke: 4.06m; clipping violations: 0).
    - Verified in `hatzenbach_725m_chase_grounded.png` where the sky is completely clear of floating rails and the track is firmly anchored to the rolling green mountain hillsides.
  - **Minimap & Cockpit Corner Radar Turning Direction Inversion Fix (`hud.ts` & `micro-radar-display.ts`):**
    - Corrected driver's lateral right vector from inverted Euler calculation to true perpendicular vector $\mathbf{R} = (-F_z, 0, F_x)$ relative to vehicle forward vector $\mathbf{F} = (F_x, 0, F_z)$.
    - Verified against canonical real-world Nürburgring corners: Aremberg (Right), Wehrseifen (Left), Karussell (Left), Brünnchen (Right), and Galgenkopf (Right). Both HUD GPS minimap and in-cockpit radar display now project turning directions accurately with zero lateral inversion.

- **2026-11-06** - 3D Showroom Direct-Manipulation Drag Controls:
  - **Corrected Swivel & Tilt Axis Signs (`ShowroomStage`):** Inverted pointer drag delta application (`targetYaw -= deltaX * 0.007; targetPitch -= deltaY * 0.005;`). Swiping or dragging right now rotates the front of the car intuitively to the right (rather than left), dragging left turns the car to the left, dragging up elevates the camera to view the roof and wing, and dragging down drops the view to bumper level.
  - **Verification:** Verified with 100% test pass on `npm test` and `npm run test:phase2`, and clean TypeScript `npm run build`.

- **2026-11-06** - Long-Term Trackside Architecture & Holistic Trackside Logic Engine (1:1 Physics Surface Parity at SUB_STEPS=6, Zero Chord Sagitta Discrepancy, Elevated Chassis Collider (+0.27m), Global 2D Spatial Clearance Grid Anti-Encroachment Engine, Regional Zoning Hierarchy, Dynamic Gravel Drag Model, Braking Distance Markers):
  - **1:1 Mathematical Collision & Visual Mesh Parity (`TrackMeshGenerator`):**
    - Set collision trimesh sub-sampling to `COL_SUB_STEPS = 6` (~0.83m longitudinal slice spacing) using exact Catmull-Rom Hermite cubic spline basis functions ($h_{00}, h_{10}, h_{01}, h_{11}$), matching the visual asphalt mesh float-for-float.
    - Reduced vertical chord sagitta error from 15 cm down to 0.000 mm everywhere across the circuit. Completely eliminates vehicles sinking/dipping into asphalt on convex crests (Flugplatz, Pflanzgarten) or levitating/floating above concave compressions (Fuchsröhre, Tiergarten).
    - White boundary lines and apex graffiti markings are rendered strictly as coplanar vertex colors and textures across the flat road polygon strip with zero physical step, eliminating all phantom "hitbox" collisions.
  - **Elevated Chassis Collision Envelope (`RaycastVehicle`):**
    - Elevated chassis rigid body collider translation to $(0, 0.55, 0)$ with half-height $0.28\text{ m}$ (giving $+0.27\text{ m}$ bottom clearance).
    - Ensures the chassis rigid body collides strictly with vertical Armco crash barriers and other cars, never scraping or snagging road/kerb facets under heavy downforce or suspension compression.
  - **Global 2D Spatial Clearance Grid (`ForestFoliage.TrackSpatialGrid`):**
    - Implemented a 2D spatial hash grid indexing all centerline nodes and segment capsules across the entire circuit.
    - Added mandatory anti-encroachment validation (`isNearAnyTrackSegment(x, z, margin = 4.5)`) that strictly rejects any candidate tree, distance marker, or trackside prop positioned within $w_{\text{track}} / 2 + 4.5\text{ m}$ (minimum $10.5\text{ m}$ clearance) of ANY track centerline segment across the entire circuit.
    - Completely eliminated tree bleed-through where tight hairpin loops or parallel ribbons (Hatzenbach, Steilstrecke / Karussell switchbacks, Hohenrain chicane, Dunlop-Kehre) previously caused lateral tree offsets from one ribbon to spawn directly onto an adjacent ribbon.
    - Suppressed wild mountain pine and spruce trees within the Grand Prix stadium envelope ($X \in [-2350, -700], Z \in [2650, 4750]$) to maintain authentic open arena sightlines.
  - **Dynamic Surface Material Friction & Gravel Trap Drag Model (`materials.ts`):**
    - Configured dynamic surface property resolution in raycast suspension (`getSurfaceProperties`): Racing Asphalt ($\mu = 1.0, C_{rr} = 0.015$), Concrete slabs / Karussell ($\mu = 0.95, C_{rr} = 0.020$), Red/White FIA Kerbs ($\mu = 0.90$, rumble micro-oscillation), Grass verges ($\mu = 0.35, C_{rr} = 0.040$), and Deep Gravel Runoff Traps ($\mu = 0.45, C_{rr} = 0.280$ with high displacement decelerator drag that realistically bogs down and halts off-track cars).
  - **Verification:** Verified with 100% test pass on `npm test` and `npm run test:phase2`, clean TypeScript `npm run build`, and verified 0 tree encroachment violations across all circuit chunks.

- **2026-11-06** - GPS North-Locked HUD Minimap Mode (Heading-Up Navigation, Quaternion Vector Projection, Concentric Range Rings, Geographic Compass Rose & Mode Toggle):
  - **Permanent Locked North Icon Orientation:**
    - Player vehicle blip is positioned at $(cw \times 0.50, ch \times 0.62)$ and permanently locked pointing strictly straight UP along the $-Y$ axis (North of the display), matching professional automotive GPS navigation and tactical track radar.
  - **Quaternion Coordinate Projection Pipeline:**
    - Replaced Euler angle trigonometry with analytical forward vector $(fwdX, fwdZ)$ and lateral right vector $(rightX, rightZ)$ derived from vehicle quaternion $q$:
      $$d_{\text{forward}} = \Delta x \cdot fwdX + \Delta z \cdot fwdZ$$
      $$d_{\text{lateral}} = \Delta x \cdot rightX + \Delta z \cdot rightZ$$
      $$sx = carScreenX + d_{\text{lateral}} \times 0.22, \quad sy = carScreenY - d_{\text{forward}} \times 0.22$$
    - The road ribbon, sectors, and opponent dots smoothly translate and rotate around the player car, giving $\sim 420\text{ m}$ forward tactical lookahead.
  - **Tactical Range Rings & True North Compass Rose:**
    - Concentric range rings rendered at $100\text{ m}$ ($r = 22\text{ px}$), $250\text{ m}$ ($r = 55\text{ px}$), and $400\text{ m}$ ($r = 88\text{ px}$) with crisp monospace distance tags.
    - Added motorsport compass rose at $(20, 20)$ with dual-tone needle indicating true geographic world North ($\theta_{\text{north}} = \operatorname{atan2}(-rightZ, -fwdZ)$).
  - **Instant Keyboard / Click Mode Toggle:**
    - Added key listener `[N]` and click listener on `#hud-minimap-panel` to instantly toggle between `GPS: NORTH LOCKED` (default) and `CIRCUIT OVERVIEW [STATIC]`.
    - Enhanced competitor dots with high-contrast outlined number tags `#80`, `#911`, etc.
  - **Verification:** Verified with 100% test pass on `npm test` and `npm run test:phase2`, clean TypeScript `npm run build`, and visual screenshot artifacts in `gps_minimap_straight.png`, `gps_minimap_cornering.png`, `minimap_full_track_overview.png`, and `gps_minimap_closeup.png`.

- **2026-11-06** - Official Rexy AO Racing Porsche 911 GT3 R Livery Overhaul: 1:1 Carnivore Fangs, Flared Hood Nostrils, Endurance Yellow Headlights, IMSA WeatherTech Number Plates, Door Handle T-Rex Claws & Scalloped Belly Plates:
  - **1:1 Interlocking Carnivore Fangs & Front Bumper Grin:**
    - Corrected front bumper UV projection priority in `StandardWrapMapper`, capturing the entire curved nose from dive plane to dive plane within the panoramic bumper zone ($U \in [0.60, 0.95]$, $V \in [0.86, 0.99]$).
    - Shifted lower lip from hidden under-tray ($y \le 0.15\text{ m}$) up into the visible front vertical bumper fascia ($Y \approx 186\text{px} - 192\text{px}$).
    - Implemented 24 curved razor-sharp upper teeth (78px–112px) descending from the dark green upper lip and 18 lower teeth (58px–80px) pointing upward from the lower chin lip, overlapping and interlocking across the deep obsidian mouth cavity ($Y \in [110\text{px}, 155\text{px}]$).
    - Added giant sabre fangs under headlights, sneering mouth corners with cheek snarl folds, red MOTUL corner decals, and solid dinosaur green chin beneath the lower lip.
  - **Flared Reptilian Hood Nostrils & Headlight Brow Eyelids:**
    - Positioned dual flared nostrils ($Y = 68\text{px}$, $X = \text{width} \times 0.30 \pm 62\text{px}$) with maroon shadows and arched dark green skin folds directly in front of the hood extractors.
    - Added dark green and maroon eyelid brow ridges framing the headlights as glowing predator eyes.
  - **Endurance Racing Yellow Headlights:**
    - Dynamically tints headlight emissive elements to authentic endurance racing yellow (`#fbbf24`, emissive intensity 2.4) in `VehicleModelAdapter.applyLivery` when the Rexy livery is active, matching the 24H Daytona and Le Mans GT3 R specification.
  - **IMSA WeatherTech Rectangular Number Plates (#80 Default):**
    - Positioned official white rectangular competition plates with red top IMSA bar, blue WeatherTech logo, and bold black number `#80` (or player's custom number) forward on both doors ($X = 0.54$ left, $X = 0.46$ right) and hood ($X = 0.30, Y = 0.046$).
    - Synchronized default car number to `#80` across `ShowroomStage`, `CarMeshRig`, and `MainMenu`.
  - **T-Rex Arms & Scalloped Rocker Belly Plates:**
    - Rendered little green T-Rex arms with rounded biceps and 3 sharp white curved talons pointing forward around the door handles, positioned directly behind the IMSA number plates without overlap.
    - Added 18 cream/ivory scalloped belly scutes (`#fef9c3`) with dark green outlines running along both rocker sills.
    - Updated rim color to matching dinosaur green (`#12c949`) with satin black centerlocks, and painted rear wing endplates green with smiling Rexy face emblem.
  - **Verification:** Verified with 100% test pass on `npm test` and `npm run test:phase2`, clean TypeScript `npm run build`, and visual screenshot inspection in `rexy_three_quarter_hero_stance.png`, `rexy_front_bumper_mouth_close_up.png`, and `rexy_side_flank_belly_and_claw.png`.

- **2026-11-06** - Official Porsche 911 RSR Steering Wheel, 1:1 Digital Telemetry Screen Replica, 15-LED Shift Rev Counter & Road Car Wheel Eradication:
  - **Official Porsche 911 RSR 3D Steering Wheel Architecture (`PorscheRsrSteeringWheel`):**
    - Extruded authentic contoured carbon fiber faceplate matching the real-world 285mm GRID Engineering / Sim-Lab Porsche 911 RSR GT/GTE steering wheel, featuring rounded 3-segment bevels, upper $45^\circ$ shoulder chamfers, and lower chin.
    - Ergonomic molded polyurethane/Alcantara side grips with palm swells and sculpted thumb rest ledges.
    - Top arched housing containing 15 curved shift rev LEDs: 5 green (6,600–7,400 RPM), 5 red (7,400–8,200 RPM), 5 blue (8,200–8,800 RPM), and high-RPM blinking strobe at 8,800+ RPM.
    - Laser-etched silver "PORSCHE" wide typography wordmark across the top plate.
    - CNC anodized aluminum rotary thumb encoders: red `TCI` (top left), purple `TCO` (top right), gold dial (inner left), blue dial (inner right).
    - 10 tactile motorsport pushbuttons with black anodized collar bezels.
    - 4 lower fluted rotary selector switches with raised pointer markers: `TC/CON`, `TC/R`, `MAP`, and `WIPER`.
    - Porsche golden shield crest emblem centered on the lower chin.
    - Carbon fiber magnetic shifter paddles and red anodized quick-release hub collar.
  - **1-to-1 Porsche 911 RSR LCD Telemetry Screen Replica ($1024 \times 600$ Canvas Pipeline):**
    - Top Status Header: `[TC C | 1]`, `[TC R | 1]`, `000` (live speed km/h), `[AC | 11]`, `[Map | 1]`.
    - Left Telemetry Cluster: `Water Temp` (85°C), `Oil Temp` (92°C), `Water Press` (1.90 bar), `Oil Press` (3.73 bar).
    - Center: High-visibility giant Gear indicator (`N`, `R`, `1`–`6`) with mini Porsche crest below.
    - Right Timing Cluster: `Avg Diff` (+0.00 / delta), `Predicted Lap Time` (live timer `MM:SS:cc`), `Best Lap Time` (`MM:SS:cc`), `Laps2go` (`10` / lap count), `Lap Time` (`MM:SS:cc`).
    - Unused zones (tire temps/pressures and pit strategy) formatted cleanly as dark bordered placeholder boxes per user instruction.
  - **Eradication of Stock Street Car Steering Wheel & Clear Sightlines:**
    - Updated `VehicleModelAdapter.sanitizeModel` to automatically hide and strip `Node_SteeringWheel`, `Interior_SteeringColumn_Stalks`, and all stock road-car wheel nodes from imported 3D models.
    - Adjusted driver eye point ($[0.35, 0.70, -0.26]\text{ m}$), FOV ($78^\circ$), and pitch sightline ($-3.4\text{ m}$ over 30m), framing the complete wheel down to the lower rotaries, crest, and rear-view mirror.
    - Relocated HUD keyboard controls hints to bottom-right, leaving the center bottom cockpit view 100% unobstructed.
  - **Validation & Visual Verification:** Verified with 100% test pass on `npm test` and `npm run test:phase2`, clean `npm run build`, and captured visual screenshots in `porsche_rsr_steering_wheel_cockpit.png`, `porsche_rsr_screen_close_up.png`, and `porsche_rsr_steering_wheel_turning.png`.

- **2026-11-06** - FIA 5.148 km Grand Prix Circuit Geometry, Zero-Noclip Stadium DEM Terrain, 3D Grandstands & Stadium Architecture, In-Cockpit Micro Radar & Proximity Spotter, F1 Broadcast Competitor Dots & Dynamic FIA Flag State Machine:
  - **Authentic 5.148 km Grand Prix Circuit Geometry:** Replaced 3.595 km sprint cut with official 5,105.0m (5.148 km) Grand Prix layout extracted from 20 continuous OSM ways with 0.0m seam error: Castrol-S, Mercedes-Arena (Turns 2-4), Valvoline-Kurve, Ford-Kurve, Dunlop-Kehre hairpin (lowest point 574.6m), Audi-S, Schumacher-S, Michelin-Kurve, Bit-Kurve, ITT-Bogen, NGK-Schikane, Coca-Cola-Kurve. 1,021 equidistant 5m samples with 46.7m elevation drop.
  - **Zero-Noclip Stadium Bowl DEM Terrain:** Sculpted DEM vertices across the entire GP stadium bowl ($X \in [-2250, -750]$, $Z \in [2700, 4650]$) to $\ge 4.5\text{ m}$ below the asphalt, achieving **0 clipping violations / noclipping**.
  - **3D Grandstands & Modern Stadium Architecture (`StadiumAssets`):** Generated authentic FIA Grade 1 stadium infrastructure: Start/Finish Haupttribüne with covered red/white seating, 2-story concrete Pit Building with team garages and VIP lounges, overhead Timing Gantry with 5 green FIA start lights, Mercedes-Arena grandstand, and Dunlop-Kehre viewing bleachers. Suppressed pine trees inside the stadium infield.
  - **In-Cockpit Micro Radar & Proximity Spotter (`MicroRadarDisplay`):** Mounted beveled 4:3 LCD monitor on dashboard bracket directly below the digital rear-view mirror: locked heading-up orientation, 2-corner lookahead ribbon with radius and distance, simplified Porsche 911 RSR vector silhouette, and real-time proximity spotter with flashing yellow/amber hazard arcs at contact points and banner alert (`⚠️ CAR LEFT`, `⚠️ CAR RIGHT`, `⚠️ CAR BEHIND`).
  - **Dynamic FIA Race Flags & F1 Broadcast Minimap Radar (`CompetitionField`):** Added 6 competitor entries (#911, #1, #92, #20, #93, #00) rendered as tiny moving colored dots with numbers on the big minimap; dynamic FIA flag state machine (`GREEN`, `SECTOR_1_YELLOW`, `SECTOR_2_YELLOW`, `SECTOR_3_YELLOW`, `FULL_YELLOW`, `RED`) with live status pills and blinking sector coloring. Dismissible HUD QR code box keeps cockpit sightlines clear.
  - **Verification:** 100% test pass on `npm test` and `npm run test:phase2`, clean TypeScript `npm run build`, and visual screenshot capture of GP circuit minimap with F1 dots, in-cockpit micro radar display, and stadium grandstands.

- **2026-11-06** - Porsche 911 RSR Race Specs, Concentric Wheel Hub Alignment, Standardized Flat Wrap UV Pipeline, Rexy Livery & Dynamic Car Number Selector:
  - **Porsche 911 RSR-19 (GTE) Specification Realism:** Updated homologation display and blueprint to authentic Porsche 911 RSR-19 race specs: 515 HP, 4.2L NA mid-engine boxer, 9,000 max RPM, 3.1s 0–100 km/h, 318 km/h DRS top speed, and high-downforce GTE swan-neck wing balance.
  - **Concentric Wheel Hub Mounting:** Extracted surveyed glTF wheel hub centers ($X = \pm 0.7701\text{ m}, Y = 0.5190\text{ m}, Z_{\text{front}} = +1.1688\text{ m}, Z_{\text{rear}} = -1.2867\text{ m}$) from 3D model geometry. Completely eliminated monster-truck suspension lift and wheel offsets; wheels now sit flush within the fender arches and rest squarely on the turntable surface ($Y = 0.185\text{ m}$) in Showroom and track tarmac.
  - **Standardized Flat Wrap UV Pipeline (`StandardWrapMapper`):** Built an analytical 1:1 UV unwrapping pipeline that iterates over all exterior bodywork and aerodynamic meshes (`Chassis_Paint`, `Door_Paint_L`, `Door_Paint_R`, `Hood_Paint`, aero splitters/wings). Maps model vertices into designated 2D profile zones (Left Flank, Right Flank, Top/Plan, Front Bumper). Right side Z is inverted so text reads left-to-right on both flanks without horizontal mirroring or 90° rotation. Standardizes the livery format so any flat wrap image wraps cleanly around the car.
  - **AO Racing "Rexy" Dinosaur Livery (`rexy_ao_racing_77`):** Implemented high-resolution $2048 \times 2048$ Rexy livery featuring dinosaur emerald green base, dark reptilian scale spots, vicious grinning T-Rex mouth with sharp white teeth and pink tongue across front bumper, golden predator eyes near headlights, dinosaur claw arms, and "REXY / AO RACING" branding.
  - **Dynamic Player-Selected Competition Car Number Picker:** Added interactive `#custom-car-number-input` (#0–#999) and quick preset pills (#77, #911, #80, #92, #1, #20, #93, #00) to Main Menu. Dynamically re-renders competition roundels on both doors and hood in real time in Showroom and persists selection into the Race Session.
  - **Clean Status Bar & Integer FPS:** Rounded FPS display to whole integer; removed livery, track, and max speed badges from the status bar for a clean, minimal cockpit sightline.
  - **Validation & Visual Verification:** Verified with 100% test pass on `npm test` and `npm run test:phase2`, clean `npm run build`, and captured visual screenshots of Rexy livery, concentric wheel stance, dynamic number `#80`, and track session.

- **2026-11-06** - The Green Hell Trackside Realism: Foliage, Graffiti, Concrete Patches, Armco, Gravel Traps & 306.8m Elevation Drop:
  - **Dashed Centerline Road Mark Eradication:** Completely removed all white dashed centerline road markings across the entire circuit. The track is now rendered as pure, uninterrupted competition asphalt bounded by 20cm outer white edge lines with rubbered racing groove wear along the apexes.
  - **Procedural Fan Graffiti on Asphalt (`getGraffitiColor`):** Added authentic multi-colored fan graffiti markings (Chalk White, Manthey Racing Yellow, Spray Cyan, and Crimson Red flags/hearts) painted onto the asphalt surface in iconic spectator zones (Hatzenbach, Adenauer Forst, Karussell, Brünnchen, Pflanzgarten, and Schwalbenschwanz).
  - **Weathered Concrete Patch Slabs:** Added weathered concrete slab sections with dark transverse expansion tar joints in classic historic and heavy braking sections (Wehrseifen downhill approach, Breidscheid entry, Steilstrecke / Karussell transition, and Pflanzgarten compression).
  - **Authentic 3-Tier Galvanized Armco Steel Crash Barriers:** Upgraded crash barrier cross-section to authentic multi-tier corrugated W-beam geometry featuring a post foundation, lower guard rail ($+0.25\text{ m}$), corrugated trough shadow ($+0.65\text{ m}$), and top rail ($+1.15\text{ m}$) with galvanized metallic sheen.
  - **Authentic Gravel Decelerator Runoff Beds (`isGravelRunoff`):** Implemented coarse crushed stone gravel traps at surveyed real-world runoff zones: Aremberg ($s \in [3,800, 4,020]$), Adenauer Forst ($s \in [5,040, 5,260]$), Wehrseifen ($s \in [7,400, 7,580]$), Ex-Mühle ($s \in [8,120, 8,290]$), Brünnchen ($s \in [14,000, 14,450]$), Hohenrain Schikane ($s \in [20,200, 20,420]$), and GP-Strecke runoffs.
  - **Dense 3D Eifel Forest Foliage ("The Green Hell") (`ForestFoliage`):** Built procedural multi-tiered evergreen coniferous tree geometry (bark trunk + 3 needle foliage cones with natural organic vertex tinting) rendered via `THREE.InstancedMesh`. Spawns 400–600 trees per chunk flanking both sides of the circuit ($13\text{ m}$ to $51\text{ m}$ from centerline) on outward-sloping embankments and ridge slopes. Streams seamlessly via `ChunkStreamer` in a single GPU draw call per chunk with zero CPU overhead, maintaining locked 60–120 FPS.
  - **Surveyed 306.8m Vertical Drop Topographical Elevation Profile:** Calibrated vertical elevations across all 44 named sections against official surveyed benchmarks: Breidscheid river bridge valley bottom at 320.0m, Hohe Acht crest at 626.8m (total vertical drop of **306.8 meters** / 1,007 feet), authentic **11.7%** Fuchsröhre downhill roller-coaster plunge, and sustained 300m mountain climb from Bergwerk to Hohe Acht.
  - **Razor-Sharp Surveyed Corner Curvatures:** Preserved raw OpenStreetMap surveyed coordinates without corner-cutting spatial averaging, restoring authentic tight apexes: Wehrseifen ($R = 15.8\text{ m}$), Karussell ($R = 25.5\text{ m}$), Bergwerk ($R = 26.1\text{ m}$), Adenauer Forst ($R = 28.0\text{ m}$), Brünnchen ($R = 29.3\text{ m}$), and Aremberg ($R = 30.4\text{ m}$).
  - **Zero-Noclip Mountain Terrain Sculpting:** Re-sculpted `tracks/nordschleife/dem.json` to follow the calibrated 306.8m elevation profile with a $\ge 4.0\text{ m}$ corridor drop, preventing all terrain clipping.
  - **Validation & Visual Verification:** Verified with 100% pass on `npm test`, `npm run test:phase2`, clean `npm run build`, and captured visual screenshots at Aremberg, Brünnchen, and cockpit/chase views.

- **2026-11-06** - Porsche 911 GT3 RS Model, Standardized Livery Architecture & License Plate Eradication:
  - **Authentic Porsche 911 GT3 RS Model Ingestion (`model.glb`, 2.22 MB):** Replaced civilian street Carrera 4S with authentic Porsche 911 GT3 RS (992) featuring full Weissach package: massive factory DRS swan-neck rear wing rooted firmly into the engine deck lid with zero gap, dual carbon hood nostrils, roof aero vanes, centerlock racing rims, and racing bucket interior.
  - **Universal Plate Eradication (`VehicleModelAdapter.sanitizeModel`):** Automatically detects and strips/removes all civilian street license plates and bracket meshes (`Licence_Plate_Emissive`, `License_Plate_Glass`, `*plate*`, `*license*`, `*tag*`) across all imported models.
  - **Standardized Competition Livery System (`LiveryGenerator` & `VehicleModelAdapter`):**
    - High-resolution $1024 \times 1024$ dynamic PBR canvas texture generator synthesizing competition number roundels, dual GT center stripes, "PORSCHE GT3 RS" rocker scripts, and sponsor badges.
    - 7 Competition Preset Liveries: Manthey Racing Grello (#911), Martini Racing (#77), Rothmans Heritage (#1), Pink Pig "Sau" (#92), Gulf Racing (#20), Weissach Guards Red (#93), and Triple Black Stealth Carbon (#00).
    - Dynamic slot synchronization: instantly binds body paint, brake calipers, centerlock rims, and wing endplates with one-click `[P]` cycle key and HUD button.
  - **Verified with 100% Test Pass:** All Phase 1 and Phase 2 validation tests pass, full TypeScript check, and live dev server verification.

- **2026-11-06** - Steering Wheel Arm Artifact Eradication & Future Rigged Arms Roadmap:
  - **Removed Arm & Glove Meshes from Cockpits:** Eradicated procedural box hands and forearm cylinders across all cockpit implementations (`gt-cockpit.ts`, `prototype-cockpit.ts`, and `f1-cockpit.ts`). The cockpit view now presents a clean view focused solely on the steering wheel, instruments, and track apexes.
  - **Logged High-Poly Rigged Driver Arms:** Documented future requirements for realistic driver arms (high-poly models with tailored racing suit fabric, anatomically wrapped Alpinestars/Sparco competition gloves, and inverse kinematics steering movement) in Section 2.3.2 and `spec.md`.

- **2026-11-06** - HUD Streamlining: Integer FPS, Status Bar De-Cluttering & Time Trial Stats Proposal:
  - **Integer FPS:** Formatted the HUD FPS counter strictly as an integer (`Math.round(fps)`), eliminating lengthy decimal values.
  - **De-Cluttered Top Status Bar:** Removed the redundant livery selector tag and track name tag from the in-game HUD top-left status bar (since track and livery selection are managed upfront in the dedicated Main Menu). Status bar now cleanly presents controller connection status, active camera mode, and the `EXIT TO MENU [ESC]` button.
  - **Removed MAX SPEED from In-Race HUD:** Removed max speed readout from active racing HUD overlay.
  - **Time Trial Stats Proposal:** Logged post-lap/time trial mode statistics (max speed, mean/average speed, sector delta times) as a planned feature for dedicated time trial results screens.

- **2026-11-06** - Dedicated Sim-Racing Main Menu, Interactive 3D Turntable Swivel Showroom & Prototype Roll Cage Decommissioning:
  - **Decommissioned Prototype Roll Cage Tubes & Windshield Banner:**
    - Removed procedural white roll cage tubes (`leftPillar`, `rightPillar`, `headerBar`, `leftRoofBar`, `rightRoofBar`) and the procedural sunstrip banner with "PORSCHE" text from `gt-cockpit.ts` and `prototype-cockpit.ts`.
    - Eliminates all visual clashing where procedural silver tubes previously protruded through the roof and rear window glass in chase view, allowing the authentic Porsche 911 GT3 RS 3D model's factory cabin geometry, curved windshield, and carbon roof to be showcased cleanly.
  - **Interactive 3D Turntable Swivel Stage (`ShowroomStage`):**
    - Built dedicated studio turntable scene featuring a circular beveled podium cylinder ($r=2.7\text{ m}$, $h=0.18\text{ m}$) with dark carbon top, glowing ice-blue neon LED halo ring along the perimeter chamfer, and glossy reflective floor disc.
    - Integrated automotive studio lighting: key spotlight with soft shadow mapping, rear-right cyan rim spotlight accentuating the DRS swan-neck wing and roof curves, soft top diffuser, and floor bounce fill.
    - Full interactive orbital swivel controls: pointer/touch drag allows smooth $360^\circ$ yaw rotation and pitch elevation adjustment ($3.4^\circ$ low hero stance to $66^\circ$ high aero overview); mouse wheel provides smooth zoom (3.2m close-up detail to 8.5m wide showroom stance).
    - Idle auto-rotation ($0.18\text{ rad/s}$) resumes smoothly 1.5s after user interaction stops.
    - Fully mounted all 4 independent 3D wheels (Michelin tires, centerlock rims, ventilated discs, and Brembo calipers) resting flush on the podium surface.
  - **Dedicated Sim-Racing Main Menu UI (`MainMenu`):**
    - High-contrast motorsport glassmorphism UI overlaid on the 3D showroom stage.
    - Interactive Track Selection Carousel: cards for Nürburgring Nordschleife (20.8 km), Nürburgring 24h Gesamtkurs (25.4 km), GP-Strecke (3.6 km), and High-Speed Proving Ground (6.0 km), displaying distances, turn counts, and difficulty tags.
    - Homologated Vehicle Specs Grid: 525 HP, 4.0L NA Flat-Six, 9,000 Max RPM, 0-100 in 3.2s, 296 km/h top speed, and Active DRS aero.
    - Real-Time Competition Livery Palette: 7 clickable swatches (Manthey Grello #911, Martini #77, Rothmans #1, Pink Pig #92, Gulf #20, Weissach #93, Stealth #00) that update the vehicle paint, calipers, rims, and endplates on the turntable immediately.
    - Big prominent "START ENGINE / DRIVE" CTA button with ignition launch.
  - **In-Race Track & Car Lockout + Exit to Menu:**
    - Locked track and car selection during active race sessions per design requirement; in-race track switching shortcuts are disabled.
    - Added `EXIT TO MENU [ESC]` button in HUD and bound `[ESC]` / `[M]` keys to stop the race, unload vehicle physics and chunk streaming, and cleanly return the player to the 3D Showroom Main Menu.

- **2026-11-06** - Trackside Visual Overhaul, Zero-Noclip DEM Corridor Sculpting & Texture Fidelity:
  - **Zero Terrain Noclipping / Clipping Fix (`dem.json`):** Clamped all DEM elevation vertices within a 65-meter radial corridor of any centerline coordinate down to $\le Y_{\text{track}} - 4.0\text{ m}$ with smooth cosine envelope out to 110 meters across all 9,714 surveyed coordinates (`osm_nordschleife.json`, `osm_24h.json`, `osm_gp.json`). Completely eliminated all 1,334 previous clipping points; verified 0 clipping points loop-wide (maximum terrain relative to asphalt is $-3.99\text{ m}$).
  - **30-Node High-Definition Cross-Section (`TrackMeshGenerator`):**
    - Sub-sampled visual slices at $1.25\text{ m}$ intervals along the centerline spline, eliminating all Nyquist aliasing and color smearing on alternating kerbs.
    - Dedicated 20 cm continuous brilliant white boundary lines ($[0.98, 0.98, 0.98]$) on both driver left and right with sharp 2 cm transition to asphalt, eliminating white wash bleed across the road.
    - Dedicated 20 cm centerline white dashes (5m dash / 5m gap) bounded by rich road asphalt.
    - Rich dark asphalt lane color ($[0.18, 0.18, 0.20]$) with subtle rubbered racing groove ($[0.14, 0.14, 0.16]$).
    - High-contrast alternating 2.0m FIA red/white rumble kerbs ($1.25\text{ m}$ width, $1.8\text{ cm}$ bevel) activated on all corner apexes and runoffs ($\ge 0.0035\text{ rad/sample}$) and cleanly suppressed on high-speed straights (Döttinger Höhe).
    - Authentic Karussell concrete slab sections ($[0.68, 0.68, 0.65]$) with 4m tar expansion joints ($[0.28, 0.28, 0.26]$).
    - Outward-sloping Eifel forest embankments extending 35 meters beyond Armco barriers down to $-2.20\text{ m}$.
    - Authentic 1.25m transverse start/finish grid line replacing full-road white wash.
    - Physics collision geometry retained at 9 nodes ($5\text{ m}$ spacing) to keep collision physics ticks $< 0.15\text{ ms}$.
  - **16x Anisotropic Procedural Aggregate Detail Texture (`ChunkStreamer`):** Built a high-frequency procedural micro-stone aggregate and grass stippling texture using pure `THREE.DataTexture` ($256 \times 256$, repeat $(12, 300)$, anisotropy 16, mipmapped), eliminating all flat/blurry texture artifacts at oblique angles while maintaining 100% headless test compatibility.
  - **Authentic Circuit Radar HUD Alignment:** Verified canonical surveyed OpenStreetMap track silhouette outline rendering on HUD radar with real-time sector beacon tracking.

- **2026-11-06** - Authentic Porsche 911 3D Model, Animated Wheel Rig & Multi-Color Paint Switcher:
  - **Authentic Porsche 911 (992) Model Ingestion:** Ingested the high-fidelity Creative Commons 3D model of the Porsche 911 Carrera 4S (992) by Karol Miklas (`model.glb`, 3.5 MB with Draco geometry compression). Scaled to $1.03\times$ to match authentic $2.51\text{ m}$ wheelbase, $1.98\text{ m}$ width, and $1.16\text{ m}$ height, aligning wheel arches directly over Rapier physical wheel hubs within 2 millimeters ($Y = +0.24\text{ m}$, $Z = +0.12\text{ m}$).
  - **Dynamic 4-Wheel Animated Rig:** Split front and rear axles into 4 independent animated wheel assemblies. Red Brembo brake calipers remain fixed to the steering hubs and turn with steering input, while alloy rims, ventilated brake discs, and Michelin tires spin continuously with physical angular velocity ($\omega \cdot dt$).
  - **PBR Material Tuning & Crystal-Clear Cockpit View:** Tuned car paint with deep clearcoat, transparent windshield and windows with depthWrite disabled (`opacity: 0.25`) allowing crystal-clear cockpit sightlines over the sculpted frunk hood and fender crests, and glowing LED taillight strip (`emissive: 1.5`).
  - **7-Color Interactive Paint Switcher:** Added interactive paint switching via keyboard shortcut `[P]` and clickable HUD button (`PAINT [P]`), cycling through Guards Red, Carrera White, GT Silver Metallic, Miami Blue, Speed Yellow, Racing Green, and Triple Black.
  - **RSR Swan-Neck Aerodynamic Wing:** Mounted the iconic carbon fiber swan-neck rear wing and red endplates on the rear deck to complete the Porsche 911 GT3 RS / RSR track-weapon aesthetic in both cockpit and chase cameras.

- **2026-11-06** - Filled Eifel Mountain Terrain Landscape & Grounded Trackside Embankments:
  - **Full 3D Eifel Mountain Landscape (`EifelTerrain`):** Ingested $8.0\text{ km} \times 6.6\text{ km}$ SRTM DEM elevation grid (`tracks/nordschleife/dem.json`) into a $122 \times 102$ vertex elevation mesh (24,442 triangles) covering coordinates $X \in [-3919, 4011]$ and $Z \in [-2770, 3860]$. Added multi-tier vertex shading (valley meadows, evergreen pine slopes, highland alpine turf) and smooth lighting normals with shadow reception.
  - **DEM Corridor Sculpting:** Evaluated against all 9,714 surveyed circuit coordinates using a 2D spatial hash grid; sculpted 281 DEM vertices within 45 meters of the circuit to guarantee terrain rests smoothly at least $0.5\text{ m}$ below asphalt grade without clipping through the road surface.
  - **35-Meter Extended Trackside Embankments:** Expanded track cross-section from 9 to 15 nodes in `TrackMeshGenerator`, projecting verdant Eifel grass embankments 35 meters outward on both sides beyond Armco barriers. Bounded physics colliders to 9 drivable nodes for sub-0.2ms Rapier ticks while completely eliminating the visual appearance of a track floating in the sky.

- **2026-11-06** - Critical Suspension Damping, Rigid Cockpit Camera & Sigma=60 Road Smoothing:
  - **Zero-Lag Cockpit Camera (Pullback Bug Fixed):** Completely removed the world-space position `lerp` in `updateCockpitView`. Cockpit camera position is now rigidly attached to `eyeWorld` in car space with exact zero position lag at all speeds, preventing the camera from pulling backwards into the chassis as speed increases.
  - **Critically Damped / Overdamped Suspension ($\zeta \ge 1.0$):** Upgraded shock absorber damping to match automotive critical damping ($14,000\text{ Ns/m}$ front bump, $16,000\text{ Ns/m}$ front rebound, $16,000\text{ Ns/m}$ rear bump, $18,000\text{ Ns/m}$ rear rebound) in `profile.json`, `vehicle-registry.ts`, and `raycast-vehicle.ts`. Removed soft blow-off damping; bumps are now absorbed monotonically in a single half-stroke with zero pogo ringing or rebound bounce. Increased chassis angular damping to $2.0$ and anti-roll bars to $120\text{ kNm/rad}$.
  - **Eliminated Cornering Roll Wobble:** Set `bankingRad = 0` across all standard turns in `centerline.ts` (preserving banking strictly for the authentic 33° Karussell and 22° Mini-Karussell bowls). This removes high-frequency cross-camber twists along the road ribbon, keeping the car completely flat and planted through every corner.
  - **Ultra-Smooth Elevation Profile ($\sigma = 60$):** Applied enhanced Gaussian smoothing pass across all three track layouts, dropping maximum vertical jerk ($d^2y$) to $< 0.005\text{ m}$ across the full 20.8 km loop. The 1.5 km Döttinger Höhe straight now has $d^2y < 0.002\text{ m}$ ($< 2\text{ mm}$ over 5m), providing runway-smooth high-speed straightaway stability while retaining the full $268.5\text{ m}$ authentic Eifel elevation drop.

- **2026-11-06** - Authentic Start/Finish Lines per Circuit Format, Visual Tarmac Stripe & Multi-Track Lap Timing:
  - **Authentic Start/Finish per Format:**
    - **Nürburgring Nordschleife:** Rotated dataset so sample 0 is at T13 (Tribüne 13, $s = 0.0\text{ m}$) facing Sabine-Schmitz-Kurve and Hatzenbach. Completed lap progresses through Hatzenbach, Flugplatz, Bergwerk, Karussell, Pflanzgarten, Döttinger Höhe, Tiergarten, Hohenrain chicane, and crosses the timing line at T13.
    - **Nürburgring 24h Gesamtkurs:** Aligned sample 0 to the Grand Prix Start-und-Ziel-Gerade facing Turn 1 (Yokohama-S). Lap order matches authentic 24-Hour race: GP Turn 1 & Mercedes-Arena $\to$ Schumacher-S $\to$ NGK-Schikane $\to$ front straight $\to$ Anbindung zur Nordschleife $\to$ full 20.8 km Nordschleife $\to$ Hohenrain $\to$ Anbindung zum GP-Kurs $\to$ GP Start/Finish line crossing.
    - **Nürburgring GP-Strecke:** Spawns on the GP Start-Ziel straight facing Turn 1, racing the complete 3.6 km Grand Prix loop.
    - **High-Speed Proving Ground:** Spawns at runway launch box $Z = 0\text{ m}$ facing down the 5 km straight.
  - **Visual Start/Finish Line on Tarmac:** Added a 3-meter wide bright white painted finish line across the asphalt ribbon in `TrackMeshGenerator`, rendering a high-contrast physical timing line directly under the car at spawn and lap completion.
  - **Universal Multi-Circuit Lap Timing & Streaming:** Refactored `main.ts` so `lapTimer.update()`, `streamer.update()`, and landmark projection execute on all circuit modes (`!== TrackMode.PROVING_GROUND`), with dynamic total track lengths and sector names.
  - **Absolute Horizon Stability:** Removed residual camera head roll inertia so steering wheel and cockpit stay perfectly level during cornering and high-G maneuvers; increased chassis angular damping to 1.2 to eliminate pitch chatter.

- **2026-11-06** - High-Speed Bumpiness & Vibration Resolution:
  - **Removed Artificial High-Speed Camera Jitter:** Removed the procedural `Math.random()` eye shake at speeds $> 200\text{ km/h}$ that was directly rattling the screen at 60–120 Hz and causing severe visual fatigue and artificial bumpiness.
  - **Driver Neck Shock Absorption:** Added biological neck damping in `updateCockpitView` (`lerp` with time constant $\tau = 28\text{ s}^{-1}$) that filters out sub-centimeter chassis vibrations while tracking true vehicle movement smoothly, producing a rock-solid cockpit sightline at 250+ km/h.
  - **Pneumatic Contact Patch Compliance Filter:** In `RaycastVehicle.ts`, added a contact patch compliance filter (`lerp(prevCompression, rawCompression, 0.45)`) that smooths out sharp triangle facet seam transitions as the car travels across trimesh polygons at $70+\text{ m/s}$.
  - **Eliminated High-Downforce Chassis Bottoming:** Elevated the chassis collision box translation to $(0, 0.40, 0)$ with half-height $0.25\text{ m}$ (giving $+0.15\text{ m}$ bottom clearance), preventing the chassis rigid body from scraping or clipping the road surface under $10,600\text{ N}$ ($1,080\text{ kg}$) of aerodynamic downforce.
  - **Ultra-Smooth Elevation Profile ($\sigma = 25$):** Applied an enhanced Gaussian smoothing pass across all three track layouts, dropping maximum vertical jerk ($d^2y$) to $< 0.009\text{ m}$ ($< 9\text{ mm}$ per 5m step), eliminating all high-frequency asphalt chatter while maintaining the full $261.5\text{ m}$ vertical drop.

- **2026-11-06** - Cockpit Horizon Alignment, Smooth Elevation Curvature & Digressive Suspension Tuning:
  - **Cockpit Horizon Alignment:** Aligned the camera's up vector directly with the car's local roof normal vector (`this.camera.up.copy(carUp)`). On curves and banked surfaces (including the 33° Karussell), the dashboard, instrument cluster, and steering wheel remain strictly horizontal and level on the player's desktop monitor, eliminating any need for the player to tilt their head.
  - **Eliminated Steering Resistance in Turns:** Restricted Counter-Steer Assist to oversteer slide recovery only (`|steer| < 0.15`); when the driver is actively steering into a turn, counter-steer assist is suppressed so it never fights the driver's hands.
  - **Smoothed Jagged Track Bumps:** Filtered raw 90m SRTM DEM quantized elevations with a multi-pass Gaussian filter ($\sigma = 20$). Reduced second-derivative vertical jerks from $0.35\text{ m}$ down to $< 0.02\text{ m}$ across all circuits, transforming harsh stair-step bumps into natural, butter-smooth highway/racing vertical curves.
  - **Gradual Karussell Banking Ramp:** Replaced the single-step 33° vertical cliff with a smooth cosine bell-curve ramping in and out over 60 meters, preserving the authentic 33° apex bowl while eliminating violent chassis launching.
  - **Digressive Suspension Damping:** Implemented automotive digressive shock absorber curve ($1,800\text{ Ns/m}$ high-speed blow-off above $0.12\text{ m/s}$ bump velocity), expanded suspension travel to $0.095\text{ m}$, increased chassis angular damping to $0.7$, and capped suspension force at $8,500\text{ N}$, completely eliminating resonant pogo bouncing.

- **2026-11-06** - Authentic Surveyed Circuit Ingestion (Nordschleife, 24h Layout, GP-Strecke) & Dynamic Minimap Radar:
  - Ingested high-precision OpenStreetMap surveyed raceway nodes and SRTM DEM digital elevation models, completely replacing the synthetic 29-waypoint balloon with authentic real-world track geometry.
  - Implemented 3 authentic circuit layouts sharing a unified metric origin (`lat0 = 50.36399, lon0 = 6.96253`):
    - **Nürburgring Nordschleife:** 20,710 m, 4,142 points at 5.0m spacing, 45 real named segments (Döttinger Höhe, Flugplatz, Schwedenkreuz, Fuchsröhre, Breidscheid, Bergwerk, Karussell, Hohe Acht, Brünnchen, Pflanzgarten, Galgenkopf), authentic 274.3m vertical elevation drop (347.7m to 622.0m).
    - **Nürburgring 24h Gesamtkurs:** 24,265 m, 4,853 points, seamlessly connecting the GP-Strecke via `Anbindung zum GP-Kurs` and `Anbindung zur Nordschleife` back into Hatzenbach.
    - **Nürburgring GP-Strecke:** 3,595 m, 719 points, featuring the Mercedes-Benz Arena, Goodyear-Kehre, and NGK-Schikane.
  - Revamped HUD Circuit Radar: dynamically computes bounding boxes, rendering the canonical Nürburgring silhouette with West $\to$ Left, East $\to$ Right, North $\to$ Up, and South $\to$ Down, plus real-time directional vehicle heading arrow and landmark beacons.
  - Updated Track Mesh Generator: removed duplicate banking application, constrained kerbs strictly to corner apexes and exits (straights have clean asphalt and grass), and kept collision kerb step at flush 0.0m with 1.2m barrier enclosures to prevent vehicle flips.
  - Verified with 100% test pass on `npm run test:phase2`, clean `npm test`, and zero-error `npm run build`. Live on local dev server.

- **2026-11-09** - Total Silence in Menus & Showroom (Zero Engine Noise Nuisance):
  - Completely eliminated persistent engine combustion hum, transmission whine, and sub-bass vibration in the main menu and 3D showroom turntable (`AppState.SHOWROOM`).
  - Added `stopEngine()` and `isRunning()` to `EngineAudioSynth` (`src/host/audio/engine-synth.ts`): smoothly ramps all audio oscillator gains and `masterGain` down to 0.0, and resets internal ignition flags (`isIgnited = false`, `isStartingSequence = false`).
  - Updated `leaveRaceToMenu()` in `src/host/main.ts` to call `this.audio.stopEngine()` immediately upon returning from a race session, and guarded `mainLoop()` so the showroom mode guarantees continuous silence.
  - Ignition startup sequence (`startIgnition()`) restores master volume to 0.75 only when an active track driving session is launched.

- **2026-11-09** - Multiplayer Universal Standing Lights Only, Host Skip Qualifying & Randomized Starting Grid:
  - Standardized all multiplayer start procedures strictly to standing F1 5-light starts (`startFormat: 'standing_f1_5lights'`); rolling starts are completely deprecated and removed across all multiplayer options, dropdowns, and race director code.
  - Implemented Host Session Controls in `webrtc-lobby.ts`:
    - `START QUALIFYING [HOST]`: Initiates Stage 1 hotlap qualifying session to seed the starting grid based on lap times.
    - `SKIP QUALI & RACE (RANDOM GRID) [HOST]`: Bypasses qualifying entirely, computes a randomized starting grid order (Fisher-Yates shuffle across all connected peers), broadcasts the grid order over WebRTC signaling (`race_start_launch`), and starts the race immediately.
    - `🎲 SHUFFLE RANDOM GRID [HOST]`: Allows the host to re-shuffle the starting grid order in real time from the Stage 2 grid staging dialogue before race launch.
  - Wired grid positioning in `main.ts` to assign staggered 2x2 grid boxes behind the Start/Finish line based on the peer's index in `gridOrder`.
  - Added +20% aerodynamic downforce ($C_L A = 3.42\text{ m}^2$, 45% front aero balance) and low-speed trail-braking front-brake pressure modulation (down to 35% during corner entry with 52% mechanical brake bias) to eliminate understeer and allow high-speed sweeping corners to be taken flat out 1:1 like real onboards.

- **2026-11-09** - High-Speed Stuttering & Micro-Hitch Elimination (Chunk Cache, Physics Substep Clamp & Digital Mirror Pass):
  - Replaced synchronous chunk loading/disposal in `NordschleifeChunkStreamer` with a persistent `chunkCache: Map<number, ActiveChunk>`. Active chunks toggle visibility and collider enablement (`collider.setEnabled(true/false)`) in <0.05ms, eliminating synchronous 80–150ms trimesh BVH compilation stalls at 300+ km/h.
  - Clamped `physicsAccumulator` in `src/host/main.ts` with `clampedDelta = Math.min(frameDelta, 0.05)` and `maxSubSteps = 6` (max 25ms of Rapier 240 Hz physics per frame), preventing accumulator death spirals and frame drops after any render lag.
  - Optimized digital rear-view mirror in `RearViewMirrorRenderer`: reduced camera far clip plane from 5,000m to 200m (skipping distant terrain and 12,000 mountain trees) and throttled updates to alternating frames (smooth 30–60 Hz), cutting cockpit secondary render passes by over 90%.
  - Verified clean removal of floating text billboards (`P O R S C H E`, `TCI`, `TCO`, rotary labels) from the Porsche RSR steering wheel faceplate and rebuilt production assets.

- **2026-11-09** - Continuous Armco Guardrails Restored, Towering Lush Ardennes Forest & Terrain Anti-Noclip:
  - Restored continuous 3-tier galvanized Armco steel safety guardrails on both sides of the track across all circuits (Nordschleife, 24h Gesamtkurs, and GP-Strecke) with heightened 4.0m collision walls and 1.0m underground collision skirts.
  - Revamped forest foliage into towering 24m–38m multi-tiered Ardennes/Eifel pines and spruce trees with deep 5.0m subterranean root skirts, eliminating sunken trees in DEM ditches by planting directly on the embankment surface.
  - Densely populated trackside flanks with over 2,230 towering trees per chunk (~24,500 trees lining the circuit) starting immediately behind the Armco guardrails to create the authentic dense "Green Hell" canopy tunnel.
  - Blanketed mountainsides, ridges, and valleys with 12,000 instanced 26m-tall evergreen mountain trees, eliminating bare mountain horizons.
  - Clamped DEM terrain vertices within 52m of ANY circuit to guarantee they remain at least 2.2m below the road surface with smooth 90m boundary transitions, preventing terrain from ever noclipping through the road or kerbs.

- **2026-11-09** - Dev Server Plain HTTP-to-HTTPS Redirect, Steering Wheel Clean-up, Model Badge Sanitization & Stability:
  - Fixed localhost black screen caused by unencrypted HTTP requests reaching the HTTPS dev server by adding a dedicated `tlsClientError` / `clientError` interceptor in `vite.config.ts` returning HTTP 302 Found and HTML meta refresh to `https://localhost:5173/`.
  - Removed all floating text billboards and labels (`P O R S C H E` wordmark, `TCI`, `TCO`, `TC/CON`, `TC/R`, `MAP`, `WIPER`) from the RSR steering wheel faceplate, keeping pure tactile pushbuttons and the 1:1 LCD dashboard screen.
  - Hardened GLTF vehicle model sanitization in `VehicleModelAdapter` (`src/host/render/livery-system.ts`) to strip rear deck lettering (`Badge_Rear_Lettering`), exterior badges, emblems, and civilian plates across both multi-material and single-material submeshes.
  - Eliminated cockpit camera shake and smoothing lag, rigidly locking eye camera to vehicle chassis.
  - Implemented lower underbody collision skirts and out-of-bounds safety catch in physics loop preventing hard crash terrain noclip.
  - Smoothed 24h Ford-Kurve elevation profile with Hermite spline (down to 1.15% grade change) and enforced 55m tree/terrain setback across all track centerlines.

- **2026-12-26** - 9-Point Physics, Wheel, Audio, Track & Lighting Bugfix Pass:
  - Equalized all 11 F1 2026 `profile.json` files to the calibrated `REDBULL_RB22_2026` benchmark (`downforceClA: 5.15`, `dragCdA: 0.91`, Pacejka `D: 2.18/2.34`).
  - Removed the `<= 8mm` early return in `CarMeshRig.straightenSpinWheelAxle()` so PCA axle alignment and combined bounding-box radial X-axle re-centering run on every spinning wheel (fixes RB22 wheel wobble).
  - Upgraded `extract_onboard_samples.py` with `flatten_envelope_stationary()` (65ms RMS AGC leveling + steadiest core grain loop synthesis), bringing worst 8-slice RMS wave ratio across all 10 families down to `1.066x`.
  - Tuned exhaust flames to trigger primarily on rapid braking downshifts (`recentDownshiftTimes` window), rev-limiter cuts, and big overrun bangs instead of routine upshifts.
  - Added runtime clearance guard in `TracksideAssets.buildBlockoffBarriers(samples)` and fixed `nr.errM` check in `calibrate-nurburgring-features.mjs`, moving all 10 Nürburgring blockoff barriers across `gp`, `nordschleife`, and `24h` to `11.57m–12.65m` clear of the active centerline.
  - Prioritized main track mesh depth over secondary pit/runoff overlays (`polygonOffsetFactor: -2`, `renderOrder: 2` on `ChunkStreamer.trackMaterial`; `+2`, `renderOrder: 0`, `-0.004m` offset on Spa Belgian/teal/grass runoff strips).
  - Extended `VehicleLightSignatureRig` with bespoke flush rear LED brake-light bars for all GT3/GT4 cars, widened rear-light material matching in `car-mesh.ts`, and boosted braking `emissiveIntensity` to `7.2–7.5`.
  - Removed double compound penalty when `dryingLine` is active in `raycast-vehicle.ts` and recalibrated `evaluateWetGrip()` so Full Wets deliver `0.84–0.88` grip with zero aquaplaning (`>= 2.1x` slick grip in heavy rain).
  - Mapped individual authentic upper-deck / central / elevated exhaust tip positions for all 9 Hypercars and LMP2/LMP3 in `ExhaustFlameRig`.

- **2026-12-28** - Phase-Locked Real Onboard Audio (Flat-6 + All 10 Families) & Spa 5-Corner Lag-Spike Elimination:
  - **Restored Real Onboard Audio Without Cycloidal Motion (`scripts/audio-pipeline/build_phase_locked_loops.py`):** Re-extracted all 10 families (`110` loops, 32 kHz mono 16-bit PCM) from the original 44.1 kHz onboard recordings in `scratch/audio_ref/` using 2-pass Viterbi DP harmonic-comb pitch tracking, sub-bin parabolic frequency refinement, cumulative phase-flattening to exact constant `target_f0 = rpm * orders / 60`, positive-going zero-crossing alignment, integer 720° cycle-locked equal-power crossfades, gentle macro-leveling (`220 ms`, `0.78–1.28×`), and an exact-pitch constant-ratio snap. Added dedicated idle bands (`on_00`/`off_00`) so idle plays at `~1.0×` rate instead of stretching a 3600 RPM clip to `0.55×`. Result: **101/110 bands strictly OK** (11/11 on `gt3_v8_flatplane`, `gt3_v10`, `gt3_v6_i6_turbo`, `hypercar_v6t_ferrari`, `hypercar_v8_flatplane`, `lmp_v8_gibson`; all 6 `gt3_flat6` ON bands `mod 0.98%–3.65%`, `err 0.17%–1.56%`; 10/10 families monotonic across full idle→redline sweeps).
  - **Hybrid Real-Sample + Combustion Sub-Body:** Re-attached `onThrottleSamples`/`offThrottleSamples` in `src/common/vehicle-audio.ts` (keeping `whineSampleUrl` detached), tightened `computeRpmBandWeights()` with a raised-cosine plateau around band centers (zero dual-voice comb-filtering at steady RPM while staying equal-power `sum(w²) = 1`), blended a warm `< 240 Hz` combustion chest sub-body underneath real samples in `public/audio/engine-worklet.js` with synthetic whine ducked to `0.08×`, and kept `sampleGarglePeak` modulation strictly off at idle/rev-up in `src/host/audio/engine-synth.ts`.
  - **Spa 5-Corner Lag-Spike Elimination (Before S/F, After Raidillon, After Bruxelles, Pouhon, Paul Frère):**
    - Fixed `splitRoadStrips()` in `src/host/render/compact-geometry.ts` to bucket variable/cutout index buffers by row span instead of bailing out on pit-lane chunks (`chunk_0`: `1 → 7` strips, `chunk_3`: `1 → 7` strips), cutting visible triangles `-20%` to `-52%` across Spa corners (`Start/Finish`: `507k → 251k`, `Before S/F`: `521k → 284k`, `After Raidillon`: `773k → 484k`, `Bruxelles`: `750k → 359k`, `After Bruxelles` calls: `158 → 28`).
    - Stopped mid-lap alpha-tested `FoliageCells` shadow flipping on Performance/High (`cell.castShadow = ultra && distance < 38`), added far-distance cell culling (`380 / 680 / 1100 m`), and skipped distant foliage & mountain forest sprites during the compact `RearViewMirrorRenderer` pass.
    - Merged static sub-meshes inside opponent `Wheel_Node_*`/`Spin_Node_*` containers (`src/host/render/opponent-lod.ts`), tightened opponent simplification (`0.40 → 0.32` in `opponent-lod.worker.ts`), capped active AI shadow casters to the 4 closest cars within `45 m`, and expanded `startRace()` GPU pre-warming (temporarily disabling culling + shadow-casting one instance per AI model during `compile()` + warm-up render) to remove Lap-1 sector-entry stutters.

- **2026-12-28** - Zero-Cycloid Physical Combustion Audio, iRacing/ACC-Grade Collisions, Lag-Spike Elimination & Cosa Racing Reference:
  - **Audio Root-Cause Fix (Zero Cycloid, Full Combustion Power):** DSP audit of all 90 extracted WAV stems revealed non-monotonic `Hz/1kRPM` ratios (e.g., `gt3_v8_crossplane` dropped from `58 Hz` at `2600 RPM` to `52 Hz` at `3900 RPM`; `hypercar_v6t_ferrari` hovered around `~60 Hz` across all 5 bands) plus double-crossfaded `0.55–0.70s` clips played at `0.55x` idle rate, causing cycloidal wobble at idle and sawtooth pitch drops on rev-up. Loading those loops also set `useExternalEngineSamples = 1`, which muted the physical combustion worklet while leaving synthetic drivetrain whine active. Detached the broken sample loops and whine stems in `src/common/vehicle-audio.ts` so all 36 cars (and future imports) run the continuous-pitch physical combustion engine in `public/audio/engine-worklet.js`. Removed internal cycloidal modulators (`camOverlapPhase` 14–24 Hz AM, `rpmFlutter` reduced `0.015 → 0.0015`, uniform cylinder timing, overrun gargle strictly gated to deceleration, gear `runoutAm` reduced to 3%), restored crank-order combustion body and upper-mid exhaust bite, dialed drivetrain mix under the engine (`24–33x` engine/trans RMS ratio), and added rate-limited collision impact/scrape audio (`EngineAudioSynth.triggerCollisionImpact`).
  - **iRacing / ACC-Grade Collision Physics & Anti-Noclip:** Replaced teleporting `setTranslation` and equal-mass impulses in `src/host/physics/multiplayer-physics.ts` with mass-weighted velocity impulses, speed-adaptive restitution (`0.08–0.22`), Coulomb rub friction (`0.16`), yaw-inertia-scaled torque caps, and velocity-level Baumgarte separation gated by a Rapier horizontal raycast (`canPushXZ`). Updated `src/host/gameplay/competition-field.ts` with real per-car mass/extents, a 40 ms per-car impact budget (preventing 16× 240 Hz substep stacking), strict `[-bound, +bound]` track-edge clamping, and damped AI post-contact recovery. Lowered barrier collider friction (`0.6 → 0.15`, restitution `0.05`) in `src/host/render/trackside-assets.ts` for glancing slides, and added a 240 Hz Rapier anti-submarine ground-deck floor guard in `src/host/main.ts`.
  - **Lag-Spike Elimination (HUD, GC & Mirror Pacing):** Cached tyre sub-elements, replaced per-frame `.innerText` writes with dirty-checked `.textContent` updates, and throttled slow HUD panels (`15 Hz`) and timing/relative tower `.innerHTML` rebuilds (`2 Hz`) in `src/host/render/hud.ts`. Pre-allocated radar/opponent scratch arrays and cached AI `modelOffsetY` in `src/host/main.ts`, skipped dry-track opponent groove projections, staggered `RearViewMirrorRenderer` off shadow-update frames via `RenderStage.willUpdateShadowThisFrame()`, and tightened mirror RT overhead (`high`: `400×118`, `0× MSAA`, stride `3`).
  - **Cosa Racing Visual & Nordschleife Reference (Design Note):** User cited `@cosaracing` as an art-direction benchmark: cleaner, lower-poly car presentation using unified lighting instead of noisy textures, and a 1:1 Nordschleife with accurate elevation, distant Eifel valley terrain, trackside props, and kerbs. Saved as a visual target for upcoming Nordschleife and material simplification passes.

- **2026-12-26** - Dynamic 24h Weather, Elevation Atmosphere, Track Drying & Specialized Per-Car Wipers:
  - Added modular `src/common/weather-system.ts` with 9 weather profiles (`clear`, `partly_cloudy`, `overcast`, `drizzle`, `light_rain`, `heavy_rain`, `storm`, `fog`, `snow`) plus multi-phase `'dynamic'` endurance forecast cross-transitions.
  - Implemented latitude-aware 24h astronomical solar & lunar ephemeris (`computeSolarPosition`) and elevation-aware microclimate (`evaluateElevationClimate`: `-6.5°C / 1000m` lapse rate, solar track heating, valley fog pooling, highland ridge cloud mist, freezing-level rain-to-snow conversion).
  - Upgraded `TrackDryingLine` with snow cover grid, melting-to-water conversion, physical solar/wind evaporation, and treaded wet/inter snow-bite physics; wired live groove clearing for player and remote cars plus world-space wet puddle/drying-line contrast shaders in `ChunkStreamer` and altitude frost/ridge mist in `atmospheric-fog.ts`.
  - Built `VehicleWiperRig` (`src/host/render/windshield-wipers.ts`) with specialized layouts for all 33 cars: endurance center-parked mono-wipers (Hypercars, LMP2/3, 911, 296, Z06, R8, 720S), dual tandem (AMG GT3, M4 GT3, Cayman GT4, Supra GT4), dual opposed butterfly (Mustang GT3, Vantage GT3), and open-cockpit F1 visor rain beading with manual tear-off (`[I]`).
  - Upgraded windshield rain/snow shader to clear physically behind each wiper arm arc; added swirling 3D snowflakes, wind-coupled 2,200-streak rain, rear tire wet-weather spray plumes, night moon disc, lightning sheet flashes, cabin rain patter, wet tire splash hiss, and wiper reversal rubber thump audio.
  - Expanded Conditions Studio (`main-menu.ts`) with 8 weather tiles, 24h time slider, and time-scale selector (`STATIC`, `1x`, `15x`, `60x`, `180x`), updated `showroom-stage.ts` continuous solar preview, and upgraded HUD telemetry pill + clickable `#hud-btn-wiper` control.

- **2026-12-26** - Onboard Audio Overhaul, Exhaust Backfires, Overrun Gurgling & Visual Flames:
  - Replaced synthetic buzzing sample packs across all 10 engine families in `public/assets/audio/` (5.3 MB total, 32 kHz mono 16-bit PCM) using `scripts/audio-pipeline/extract_onboard_samples.py` calibrated to real commentary-free onboard recordings, anchored to the user's Porsche 911 GT3 R (`DpSdlaQnYuY`) and Ferrari 499P Spa (`XeMC7ycE7_w`) benchmarks plus modern F1 V6T Hybrid, Cadillac V-Series.R (IMSA Road Atlanta), Porsche 963, Oreca 07 Gibson, Audi R8 LMS GT3 V10, Mercedes-AMG GT3 (Bathurst), Corvette Z06 GT3.R, and BMW M4 GT3.
  - Ears-on A/B verification caught and fixed speech/beep leakage in broadcast shift clips, clipped Cadillac WEC onboard mic saturation, and choppy AMG GT3 loop segments.
  - Fixed empty sample array overrides in `public/assets/cars/porsche_911_rsr_19_992/audio.json` and made `mergeVehicleAudioManifest()` preserve base sample arrays when overrides are empty.
  - Added warm sample-bank EQ chain (`sampleBodyShelf`, `sampleGarglePeak`, `sampleLoadFilter`), ignition-cut dip, 16 Hz rev-limiter fuel-cut stutter, and universal overrun gurgling + multi-stage backfire pop clusters (`scheduleExhaustBackfirePop`) across sample, worklet, and fallback modes (strongest on GT3/GT4, moderate on Hypercar/LMP2, tight short cuts on F1).
  - Ducked synthetic AudioWorklet straight-cut whine to 0.14x when real onboard stems are active to remove double-whine.
  - Added `ExhaustFlameRig` (`src/host/render/exhaust-flames.ts`) wired to `CarMeshRig` and `EngineAudioSynth.consumeExhaustFlamePulse()` with per-vehicle side-exit, center-exit, dual-rear, prototype, and single F1 exhaust placements, soft radial additive plumes, and a rear dynamic `PointLight`.
  - Added per-wheel tactile surface audio (`wheelSurfaces` telemetry -> stepped kerb thud rumble, gravel wheel-well stone rattle, grass scrub) and upgraded 3D HRTF opponent voices to warm 3-partial soft-clipped combustion with distance-coupled low-pass filtering.

- **2026-12-26** - Class Braking/Cornering Parity & Realistic Hypercar Calibration:
  - Synced physics/spec keys (`chassis`, `suspension`, `tires`, `steering`, `engine`, `transmission`, `brakes`, `aero`, `assists`, `specs`, `activeAero`, `ers`) across all 33 `public/assets/cars/<id>/profile.json` files from `VehicleRegistry` (`VERIFY_DIFFS: 0`), fixing stale runtime JSON overrides on all non-963 Hypercars, non-992 GT3s, GT4s, LMP2, and LMP3 while preserving per-car visual/camera/audio fields.
  - Raised `maxBrakeTorqueNm` upper clamps in `src/host/physics/brakes.ts` (`12000 Nm`), `src/common/car-setup.ts` (`12000 Nm`), and `src/host/ui/car-setup-modal.ts` (`11500 Nm`).
  - Calibrated `PORSCHE_963_LMDH` (inherited by all 9 Hypercars) in `src/vehicles/porsche-963/p963-profile.ts` and `src/host/physics/aero.ts`: `downforceClA: 4.15` + low/mid-speed ground-effect suction (`0.18` mass-scaled gain ramping 20–70 km/h and tapering 190–320 km/h), `tires` `D: 1.94/2.06` lat and `1.98/2.08` long, `brakes: 9800 Nm / 0.56 frontBias / 0.58 pad mu / 320 C`, `brakeRampS: 0.065`, and steering `23.0 deg / 55 km/h` sensitivity start.
  - Verified headless progression (260→60 km/h braking | 90/160/240 km/h steady cornering G): GT4 `209.8 m (1.15 G) | 1.27/1.43/1.60 G`; GT3 `190.4–195.6 m (1.23–1.26 G) | 1.56–1.59/1.90–1.92/2.30–2.35 G`; LMP2 `118.6 m (2.09 G) | 1.62/1.98/2.34 G`; Hypercar `113.5–113.9 m (2.11–2.12 G, pk 2.88 G) | 2.10/2.57/3.04 G`; F1 `91.0 m (2.65 G, pk 3.44 G) | 3.10/3.88/5.18 G`.

- **2026-12-26** - Porsche 963 LMDh Engine Presence & Hybrid Mix Fix:
  - Fixed `AudioSampleManager.setContext()` in `src/host/audio/sample-manager.ts` to await preload completion and invoke `onManifestUpdated`, and awaited preload (up to 1.2 s) inside `EngineAudioSynth.init()` so real onboard WAV stems bind before frame 1 on first launch.
  - Rebalanced `src/host/audio/engine-synth.ts` so the player's engine is never drowned out by electric whine or muffled by rear-head HRTF attenuation: added a parallel `cabinDirectGain = 0.52` path alongside gentler `enginePanner` rolloff (`refDistance: 6.0`, `rolloffFactor: 0.08`), raised `sampleBankGain` (`0.88 + throttle * 0.64`) with warmer open `sampleLoadFilter`/`sampleBodyShelf`, routed `hybridGain` through `cabinDryGain`, and ducked synthetic `hybridOsc` (`0.16x` when samples are active, `0.42x` otherwise).
  - Added WOT exhaust-bark scoring (`high_ratio` vs 65th percentile) and loosened `jump_pen` in `scripts/audio-pipeline/extract_onboard_samples.py` so `hypercar_v8_flatplane` rejects muted low-bark coasting segments (`41.3 s`/`103.0 s`), re-extracting `on_01..on_05` from full-throttle V8 pulls (`OnMid` spectrum now matches real onboard within ~2%: `sub 1.6/1.7`, `chest 77.2/75.0`, `body 14.1/15.8`, `bark 5.9/6.0`, `air 1.2/1.5`).

- **2026-12-27** - Spa Mesh Layering, Depth Precision, Pit Infill & Terrain Clearance Fixes:
  - **Root cause (`Pit_Track_Infill` & `Pit_Teal_Runoff`):** In `src/host/render/trackside-assets.ts`, `Pit_Track_Infill` previously started `0.30 m` inside the main track asphalt (`halfW - 0.30`) and ear-clipped 24 coarse ~75 m slices via `ShapeUtils.triangulateShape`, creating chord triangles that bridged over Eau Rouge/Raidillon (up to `+0.615 m` above road level, slicing through the Ferrari 499P), Start/Finish (`+0.214 m`), and La Source (`+0.070 m`) and burying kerbs. Replaced both with dense `2.0 m` paired-station `buildVariableRibbonGeometry` ribbons clamped strictly outside explicit kerbs (`halfW + kerbW + 0.06`), added automatic `+Y` winding enforcement in `buildVariableRibbonGeometry`, deleted unused `buildTriangulatedStripGeometry`, and flush-clamped `Pit_Roadway_Deck` inner edge against the closest 2D main-track sample at entry/exit merges.
  - **Strict Monotonic `polygonOffset` & `renderOrder` Hierarchy:** Ordered `TerrainLandscape` (`+6,+6` in `src/host/render/terrain.ts`) → `Pit_Infill_Asphalt` (`+4,+4` dedicated material for `Pit_Track_Infill*`, `Pit_Outer_Apron`, and skirt in `src/host/render/trackside-assets.ts`) → `Pit_Teal_Runoff` / `Pit_Belgian_Runoff_Stripes` / `Pit_Grass_Island_Mat` (`+2,+2`, raised `Pit_Belgian_Runoff_Outer` to `+0.008 m`) → `Pit_Bypass_Asphalt` (`+1,+1`) → `Main_Track_Mesh` (`0,0`, `renderOrder = 0` in `src/host/streaming/chunk-streamer.ts`) → `AstroTurf_Green_Strip` (`-2,-2`, kerb-cleared in `src/host/render/modular-trackside-assets.ts`) → painted markings (`-3,-3` across `modular-trackside-assets.ts` and `trackside-assets.ts`).
  - **Dynamic Mode-Aware `camera.near`:** Raised initial `camera.near` from `0.04` to `0.09` (`src/host/render/stage.ts`) and synced per view in `src/host/render/cockpit-cam.ts` (`0.09` Cockpit, `0.15` Halo/T-Cam, `0.30` Chase), boosting distant Z-buffer precision up to `7.5x` without clipping cockpit dashboards or steering wheels.
  - **Terrain DEM & Inside-Corner Embankment Fixes:** Increased surveyed-circuit `roadDepressionM` (`0.40 → 0.90 m`), `pitDepressionM` (`0.35 → 0.85 m`), `cellBoxHalf`, `tightLockR`, and tapered `ceilingY` in `src/host/render/terrain.ts`, clearing all `69` Spa DEM verge pokes to `0`. Added per-slice inside-corner curvature clamping (`radiusM * 0.64`), anchored `pEmbankNear/Mid/Outer` to `pBarrierOuterBase`, and widened pit bypass edge blending (`12 → 24 m`) in `src/host/streaming/track-mesh-generator.ts`, reducing flipped horizontal triangles from `94` to `1`.
  - **Verification:** Headless Spa geometry audit confirmed `deckEncroach: 0`, `trackSideHigh: 0`, DEM pokes `0 / 0 / 0` across all `1,399` samples, `flippedTrackTris: 1` (down from `94`), `flippedPitTris: 2`, and `4` tiny below-road infill edge tris at `d=489 m`. `npx tsc --noEmit`, `npm run test:vehicles`, and `npm run build` (`2.53s`) all passed. Live browser inspection on `http://localhost:4173` (Ferrari 499P, Spa-Francorchamps, `120 FPS`, `0` console errors) confirmed clean kerb/asphalt/grass layering at Raidillon (`final_step_248.png`), Eau Rouge, La Source, Bus Stop, Start/Finish grid, and unclipped Cockpit view.

- **2026-12-27** - GT3 Fix Thread (Draw-Call Merging, Lights, BMW Wheel, Exhausts, Cycloidal Audio & Thermal Backfires):
  - **120 FPS Draw-Call Merging:** Added `optimizeCarDrawCalls()` / `mergeContainerByMaterial()` using `mergeGeometries` in `src/host/render/car-mesh.ts` across `Chassis_Body`, `Wheel_Node_*`/`steerGroups`, and `Spin_Node_*`/`spinGroups`, skipping protected light/glass/wheel meshes. Fixed `cloneVehicleModel()` in `src/host/render/vehicle-model-cache.ts` to deduplicate cloned materials per instance via a `Map`, unlocking merging across all 33 cars (`audi_r8_lms_gt3_evo2`: `2,247` meshes -> jumped from `20 / 37 FPS` to `120 FPS` Cockpit and `118 FPS` Chase on Spa-Francorchamps).
  - **Native GT3 Brake Lights & Zero Traced Bars:** Updated `src/host/render/vehicle-lights.ts` to return early for GT3/GT4 cars when `hasImportedRearLights` is true. Updated `src/host/render/car-mesh.ts` to exclude `red_glass` from `isCabinGlass` (Audi R8), bind BMW M4 (`HGLOB`, `HGLOW*`, `GLOW*`), Mustang (`farol_led`, `farois_tras`), and McLaren (`brakes_emissive`, `endu_lights`, `lights_emissive`) materials, fix `isRainBeacon` width gating so wide rear taillights are never treated as rain beacons, clear `emissiveMap` on dark/flat rear light clones, and clear opaque/smoked cover glass on Vantage, AMG GT3, Mustang, and Corvette.
  - **BMW M4 GT3 Static Wheel Strip:** Added `splitTrianglesInBox()` in `src/host/render/car-mesh.ts` for `bmw_m4_gt3` to strip steering-wheel triangles baked into interior/console meshes inside the wheel volume (`120 FPS` Cockpit & Chase, zero wheel phasing centered or steered).
  - **Verified GT3 Exhaust Locations:** Replaced generic `SIDE_EXIT_GT3`/`CENTER_EXIT_GT` branches in `src/host/render/exhaust-flames.ts` with explicit per-car placements: `bmw_m4_gt3` (single right/passenger-side `-X`), `aston_martin_vantage_gt3_evo` and `ford_mustang_gt3` (dual side-exit), `mercedes_amg_gt3_evo` (dual central rear diffuser — FIA GT3 Evo spec), `audi_r8_lms_gt3_evo2` (mid-height twin central rear bumper), `mclaren_720s_gt3_evo` (high twin rear deck mesh), plus Porsche/Ferrari/Corvette rear center exits.
  - **Cycloidal Audio Fix & Ferrari 296 Routing:** Routed `ferrari_296_gt3` to `hypercar_v6t_ferrari` in `src/common/vehicle-audio.ts`. Added `extract_steady_order_loop()` in `scripts/audio-pipeline/extract_onboard_samples.py` locking one engine order per family with constant-ratio resampling (no phase warping), strict quarter-window pitch stability, 80ms block-RMS stability, and corrective midrange EQ for `gt3_v6_i6_turbo`. Re-extracted 9 families (`gt3_v8_crossplane`: `span 0.0–2.4%`, `rmsMM 1.08–1.28`; `gt3_flat6`: `span 0.0–3.3%`, `rmsMM 1.05–1.16`; `hypercar_v6t_ferrari` un-muffled).
  - **Thermal, RPM & NA/Turbo Backfires:** Added `exhaustTempNorm` heating/cooling in `src/host/audio/engine-synth.ts`, gating downshift pops, overrun crackles, and flame jets by exhaust heat, RPM, rapid multi-gear braking, and NA vs Turbo (`turboBoost > 1.05`) character.
  - **Eau Rouge / Raidillon Reference Check:** Headless WOT grip matched targets (`GT3 911 RSR fresh @238 km/h`: `2.72 G`, `worn`: `2.44 G`; `BMW M4 @238`: `2.67 G`; `LMP2 ELMS @265`: `3.03 G`; `WEC @258`: `2.79 G`; `Hypercar 963 @278`: `3.74 G`).
  - **Verification:** `npx tsc --noEmit`, `test-p963.ts`, `test-hypercars.ts`, `test-spatial-audio.ts`, `npm run test:vehicles`, and `npm run build` (`2.67s`) passed; all 9 GT3 cars verified on Spa-Francorchamps in browser with `0` console errors and no traced box bars. Follow-up candidates noted: dim upper curved rear slits on Vantage GT3 Evo, `54 FPS` Chase on AMG GT3 Evo (496k tris / clearcoat shaders), and 5 minor sub-peak/span warnings in `hypercar_v6t_ferrari`/`hypercar_v8_flatplane`/`gt3_v10`/`gt3_v6_i6_turbo`.

- **2026-12-27** - LMP2 Oreca 07 Gibson Calibration, Audio & Rear Brake Signature:
  - Re-calibrated `ORECA_07_GIBSON` in `src/common/vehicle-registry.ts` (and synced all 33 `public/assets/cars/<id>/profile.json`, `VERIFY_DIFFS=0`): `930 kg`, `46.5%` front weight/aero, `dragCdA: 0.76`, `downforceClA: 4.05`, balanced Pacejka `D: 1.79/1.78` lat and `1.78/1.76` long, ARBs `74000/98000`, steering `25.0 deg / 72 km/h`, brakes `6400 Nm / 0.545 frontBias / 290 C`, assists `TC 0.45 / stability 0.34 / brakeRampS 0.085`; `LIGIER_JS_P320` and GT4 left unchanged.
  - Updated `src/common/vehicle-bop.ts` LMP2 overlays: ELMS (`930 kg / 600 HP / drag 1.00 / df 1.03`), WEC Le Mans (`950 kg / 538 HP / drag 0.89 / df 0.86`), and IMSA (`950 kg / 555 HP / drag 0.96 / df 0.94`).
  - Added `extract_gibson_v8_loop()` in `scripts/audio-pipeline/extract_onboard_samples.py` targeting the Gibson GK428 `2x` crank order (`113-293 Hz` on-throttle, `127-277 Hz` off-throttle) paired with `4x` firing harmonics. Re-extracted `lmp_v8_gibson` with monotonic peaks (`on_01..05`: `112, 163, 210, 254, 293 Hz`; `off_01..04`: `127, 177, 234, 276 Hz`), eliminating the octave drop on `on_03` and high-frequency screech on `on_04`/`on_05`.
  - Added flush outer rear-fender vertical crimson LED brake/taillight blades with inward lower returns for `oreca_07_gibson` in `src/host/render/vehicle-lights.ts`.
  - Verified headless benchmarks (`GT3 -> LMP2 WEC LM -> IMSA -> Base -> ELMS -> Hypercar`), `npx tsc --noEmit`, `test-p963.ts`, `test-hypercars.ts`, `test-spatial-audio.ts`, `npm run test:vehicles`, `npm run build` (`2.66s`), and live browser chase view on Spa-Francorchamps (`120 FPS`, `0` console errors, symmetric flush rear LED blades).

- **2026-12-26** - Audio Regression Fix, Windshield Wiper Removal & Out-of-Windshield Rear-View Screen:
  - Fixed vacuum-cleaner audio regression in `scripts/audio-pipeline/extract_onboard_samples.py`: removed `flatten_envelope_stationary()` (which chopped clips to 0.28–0.36 s micro-grains with double 65 ms AGC leveling) and replaced it with gentle macro-tilt leveling (`smooth_macro_level()`, 280 ms window, 0.84x–1.20x clamp) plus full 1.08 s seamless loops (`win_dur = 1.18 s`, tighter pitch-warp clamp `0.76x–1.28x`).
  - Fixed half-octave pitch-tracker lock in `analyze_onboard()` by removing 0.5x/1.5x sub-harmonics, penalizing weak 1x vs 2x fundamentals, adding a mild upper-RPM prior, and adding lap-wide peak-RPM octave auto-calibration (`p90 < 0.62 * redline_rpm`). Re-extracted `hypercar_v8_flatplane` (Porsche 963 LMDh: `p90` fixed from 4640 to 8182 RPM; `on_04`/`on_05` ratios fixed from 1.85x/2.13x to 0.99x/1.09x) and `gt3_v8_flatplane` (Corvette Z06 GT3.R: `p90` fixed from 4209 to 7607 RPM; `on_05` ratio fixed from 1.40x to 1.05x).
  - Removed all windshield wiper features per user request: deleted `src/host/render/windshield-wipers.ts` and stripped wiper uniforms/arc clearing from `environment-manager.ts`, wiper thump audio from `engine-synth.ts`, `WIPER` HUD button/`[I]` driving keybind from `hud.ts` and `main.ts`, `WiperMode`/`wipersOn`/`wiperMode` from `types.ts`, and wiper tests from `test-weather-system.ts`. Kept peripheral rain/snow beading with an unobstructed center sightline.
  - Removed all 3D GLB real mirror surface mapping (`mirrorMeshes`, `fallbackMirrorGroup`, `fowNormalizeMirrorUv`) from `car-mesh.ts` and `rear-view-mirror.ts`, hiding small hanging interior center mirrors in cockpit view so they do not block the windshield. Replaced with a single compact top-center virtual rear-view camera screen (`RearViewMirrorRenderer.compositeToViewport()`, 640x188 HDR HalfFloat + 4x WebGL2 MSAA) strictly outside the windshield view with a minimal transparent-center HUD bezel (`#hud-rear-mirror-bezel`), shifting F4 Perf and race-start lights below it.

- **2026-11-06** - Open-Source 3D Map Models, Live Minimap HUD, Nürburgring 24h Layout & Track Menu:
  - Transitioned track modeling direction from purely synthetic procedural spline sweeps to ingesting and adapting open-source/CC 3D circuit models (glTF/GLB).
  - Designed dual-mesh asset pipeline: high-fidelity visual glTF models + isolated simplified trimeshes for Rapier 3D raycast vehicle physics, eliminating procedural normal inversions and bumpy stepped kerbs.
  - Added live vector/canvas HUD circuit minimap with real-time vehicle blip, heading vector, and landmark beacons.
  - Expanded track layout architecture to support the full Nürburgring 24h Gesamtstrecke layout (~25.38 km, combining Nordschleife and GP-Strecke) with an interactive modal track selection menu (`[M]` key or `[Tracks]` HUD button) switching between 24h Layout, Nordschleife, GP-Strecke, and Proving Ground Runway.

- **2026-11-06** - Phase 2 Local Runtime Integration & Live Dev Server Verification:
  - Integrated Phase 2 Dedicated Nürburgring Nordschleife directly into the local host runtime (`src/host/main.ts`) and dev server (`https://localhost:5173/`).
  - Wired `NordschleifeChunkStreamer` (active 3-chunk window `[K-1, K, K+1]`), `NordschleifeCenterline` spline projection, `NordschleifeLapTimer`, and `FloatingOriginManager`.
  - Enabled interactive track switching between Phase 2 Nordschleife (default) and Phase 1 Proving Ground Runway via on-screen HUD button, keyboard shortcut `[T]`, or URL parameter (`?track=nordschleife` / `?track=skidpad`).
  - Enhanced Host HUD with live track distance progress (`X.XX km / 20.83 km (XX%)`), nearest landmark badges (e.g. `Flugplatz`, `Caracciola-Karussell`), live running lap timers, best lap record, and off-track validity indicators.
  - Updated `RaycastVehicle` constructor and `SkidpadArena` to support initial spawn yaw and dynamic collider enabling/disabling during track switches.
  - Verified end-to-end with all 7 automated Phase 2 validation tests passing, full TypeScript check, Vite build, and active local dev server.
- **2026-11-06** - Separated Phase 1 and Phase 2 into dedicated major sections in `idea.md`:
  - Section 2: Phase 1 Specification (Proving Ground, 992 RSR-19, Controller UX, Local Network, Cockpit, Audio, Surface Physics, Acceleration up to 6th gear top speed).
  - Section 3: Phase 2 Specification (Dedicated Nürburgring Nordschleife, 20.832 km spline, 301.5m drop, Karussell 33° banking, 11 chunks, 100m overlap, 3-chunk streamer, floating origin, lap timer).
  - Section 4: Phase 3 Specification (Pit lane interactive garage setup, tyre deg, thermal fade, consumables, weather, multi-class sandbox).
- **2026-11-06** - Phase 2 Dedicated Nürburgring Nordschleife Implementation Ready:
  - Completed mathematical 20,832m Nordschleife centerline spline with 5,208 equidistant samples at 4m spacing, rotation-minimizing parallel transport frames, and realistic Eifel topography (301.5m total vertical elevation drop: Hohe Acht 621.4m down to Breidscheid 319.9m).
  - Implemented 33.0° banking for the Caracciola-Karussell and specific cambers for landmarks (Fuchsröhre compression, Flugplatz crest, Kleines Karussell, Tiergarten).
  - Built 11-chunk partition system (~1.89 km per chunk) with 100m collision overlaps to prevent vehicle physics tunneling at seams.
  - Implemented active 3-chunk window streamer (`[K-1, K, K+1]`) maintaining minimal GPU memory and dynamically swapping Rapier 3D trimesh colliders.
  - Implemented Floating Origin Manager recentering world coordinates when vehicle travels >1200m from origin, preventing float32 vertex jitter.
  - Implemented Nordschleife Lap Timer with Antoniusbuche / T13 start-finish detection, mid-lap checkpoint validation, and 3.8 µs spline distance projection.
  - Added CLI generator (`npm run generate:track`) exporting `tracks/nordschleife/manifest.json` and binary `tracks/nordschleife/centerline.bin`.
  - Added Phase 2 test suite (`npm run test:phase2`) with all 7 validation tests passing.
- **2026-11-06** - Physical Turning Direction & World Yaw Inversion Resolution:
  - Corrected steering sign mapping in `orientation.ts`: landscape-primary ($g_x > 2.5$) uses `atan2(gy, gx)` where tilting right yields positive steer $+1.0$; landscape-secondary ($g_x < -2.5$) uses `atan2(-gy, -gx)`.
  - Fixed world yaw direction inversion: aligned steering angle $\delta$ directly with front wheel orientation and lateral Pacejka tire slip sign.
  - Aligned Three.js visual wheel meshes with physical rotation and steering transforms.
- **2026-11-06** - Complete Simulation Variables Database & 6-Vehicle Multi-Class Sandbox Roster:
  - Established RFC 4180 spreadsheet (`docs/variables-database.csv`) and markdown reference (`docs/variables-database.md`).
  - Cataloged fixed homologation specs vs tunable car setup parameters.
  - Implemented dynamic mechanical gear shift matching and downshift over-rev protection.
- **2026-11-06** - iPad Proportional 3-Zone Controls & Cockpit Jitter Elimination:
  - Optimized controller layout for iPad with proportional 3-zone architecture (Left 1/3 Brake, Right 1/3 Throttle, Middle 1/3 Center Controls).
  - Added momentary Look Behind rear-view mirror button.
  - Standardized on F1 Motorsport LED cluster.
  - Eliminated cockpit camera standstill jitter.
- **2026-11-06** - Reverse on Brake, Standstill Damping & Style Toggle Fix.
- **2026-11-06** - Dual Dashboard Styles (F1 LEDs & Curved Analog Odometer).
- **2026-11-06** - Mobile Controller Scaling & Physics Stability Overhaul.
- **2026-11-06** - Implemented and validated Phase 1 MVP (Steps 1.1–1.5).
- **2026-11-06** - Rephased project into Phase 1, Phase 2, and Phase 3. Selected Porsche 911 RSR-19 (992). Documented Apple M4 Pro host target.
- **2026-11-06** - Recorded answers to Q1–Q21.
- **2026-11-06** - Created from the original idea sheet.
