# Full of Water

A sim-lite racing platform running directly in modern web browsers.

- **Main Screen (Mac / PC):** Acts as the cinematic windshield with driver-side cockpit view, Three.js WebGL2/WebGPU rendering, Rapier 3D 240 Hz vehicle physics, sound synthesis, and real-time track streaming.
- **Mobile Controller (iPhone / iPad):** Connects over local HTTPS / WebSocket with zero perceptible latency. Features in-plane gravity tilt steering, split-screen touch pedals (left = brake/reverse, right = throttle), and an AMOLED digital instrument cluster.

---

## Instant Play in Browser (Vercel)

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fle-fische%2Ffullofwater)

You can play directly in any desktop browser without installing or launching a local server:
- **Showroom:** Mouse drag to rotate the 3D turntable, scroll to zoom. Choose from 4 circuits (Nordschleife, 24h, GP-Strecke, Proving Ground), 8 liveries, and custom car numbers.
- **Drive:** Click **START ENGINE / DRIVE** to launch directly onto the circuit.
- **Keyboard Controls:**
  - `W` / `↑`: Throttle
  - `S` / `↓`: Brakes (hold when stopped to engage reverse)
  - `A` / `←`: Steer Left
  - `D` / `→`: Steer Right
  - `Space`: Handbrake
  - `C`: Toggle Camera (Driver Cockpit with rear-view mirror vs. Exterior Chase)
  - Right Mouse Drag: Free-look around the current cockpit/chase view
  - `X`: Recenter free-look camera
  - `F2`: Toggle automatic / keyboard manual transmission
  - `Q` / `E`: Downshift / upshift in manual mode (left-hand cluster beside WASD)
  - `Shift`: Clutch (hold to disengage; release to engage)
  - `Z`: Neutral in manual mode
  - `R`: Reverse when stopped in manual mode; otherwise near-crash recovery
  - `[` / `]`: Cycle scene presets (right-hand cluster)
  - `U`: Cycle weather
  - `P`: Cycle Competition Livery
  - `ESC` / `M`: Return to Showroom Main Menu

---

## Current Status

- **Phase 1 (Proof of Concept - Proving Ground):** Complete & Validated. $1.2\text{ km} \times 6.0\text{ km}$ testing runway, Porsche 911 RSR-19 (992) physics with 6-speed sequential gearing, ABS/TC assists, and sub-10ms mobile control.
- **Phase 2 (Dedicated Nürburgring Nordschleife):** Complete & Verified. Full $20.71\text{ km}$ surveyed circuit with realistic topography (301.6m vertical elevation drop), Caracciola-Karussell 33° banking, 11-chunk partition system with 100m collision overlaps, dynamic 3-chunk window streamer, floating origin, and start/finish lap timing. Additional layouts include the 24h Gesamtkurs ($24.26\text{ km}$) and GP-Strecke ($5.15\text{ km}$).
- **Phase 3 (Advanced Systems):** Complete & Validated. Dynamic day/night solar cycle, exterior-only rain emitter, hydroplaning with 2D dynamic drying line, track-specific timing splits with live delta (Nordschleife/24h: 9 sectors, GP-Strecke: 3, Proving Ground: untimed), and 30 Hz local ghost car playback.
- **Phase 4 (Multiplayer, Starts & Recovery):** Complete & Validated. Private/public P2P lobbies, universal FIA F1 5-red-light standing starts, qualifying and live timing tower, animated remote cars, post-race totals/fastest laps/podium, asset loading screen, and smart near-crash recovery.
- **Phase 5 (Nürburgring & Car Ultra-Realism):** Core realism work implemented and validated. Surveyed elevation, dense Eifel forest, anti-noclip CCD barriers, premium studio UI, free-look camera, and keyboard clutch/manual shifting are active; ongoing visual and handling refinement remains.

---

## Architecture

```
fullofwater/
├── src/
│   ├── host/                 # Host computer application (Three.js & Rapier 3D)
│   │   ├── main.ts           # Game loop orchestrator
│   │   ├── physics/          # Raycast vehicle, Pacejka tire curves, aero, assists
│   │   ├── render/           # Stage, cockpit camera, stadium assets, showroom
│   │   ├── streaming/        # Spline centerline, 3-chunk window streamer, lap timer
│   │   ├── audio/            # Web Audio API engine, gear whine & shift synthesis
│   │   ├── net/              # WebSocket host bridge
│   │   └── ui/               # Main menu & circuit selection
│   ├── controller/           # Mobile Safari client (iPhone / iPad)
│   │   ├── controller.ts     # Mobile lifecycle & WebSocket bridge
│   │   ├── sensors/          # In-plane gravity orientation & One Euro filter
│   │   └── ui/               # Split-screen touch pedals & F1 LED dash
│   └── common/               # Shared binary protocol, math, and car profiles
├── tracks/                   # Surveyed OSM & DEM elevation circuit data
├── scripts/                  # Track generation pipeline & test suites
└── docs/                     # Physics variables database & specifications
```

---

## Getting Started

### Prerequisites
- Node.js 18+
- Modern desktop browser (Chrome, Edge, Safari)
- iPhone or iPad running Safari (connected to the same local Wi-Fi or hotspot)

### Installation
```bash
# Clone the repository
git clone https://github.com/le-fische/fullofwater.git
cd fullofwater

# Install dependencies
npm install
```

### Local HTTPS Setup (for iOS Sensors)
iOS Safari requires HTTPS to access `DeviceMotionEvent`:
```bash
# Generate local SSL certs via mkcert
chmod +x scripts/generate-certs.sh
./scripts/generate-certs.sh
```

### Running the Application
```bash
# Start Vite development server
npm run dev
```
1. Open `https://localhost:5173` on your host computer.
2. Scan the on-screen QR code with your iPhone / iPad camera to open `/controller.html`.
3. Tap "START CONTROLLER" on your phone to unlock motion sensors.

### Production Session Secret

Set a long random `SESSION_SECRET` in the hosting environment before deploying. Without it, the server uses an ephemeral per-process signing key, so sessions will not survive serverless cold starts. Never commit the secret to git.

---

## Testing & Validation

```bash
# Run Phase 1 validation suite (vehicle physics, assists, protocol)
npm test

# Run Phase 2 validation suite (Nordschleife spline, streaming, topography)
npm run test:phase2

# Run circuit-specific sector timing and persistence migration checks
npm run test:track-sectors

# Run keyboard manual gearbox, free-look, and input isolation checks
npm run test:driving-controls
npm run test:keyboard

# Run multiplayer lifecycle, pairing, and mobile steering checks
npm run test:paddock
npm run test:phase-II-A
npm run test:mobile-steer

# Run full TypeScript and Vite/serverless build
npm run build
```

---

## Documentation

- [idea.md](idea.md): Living design doc, handling philosophy, and changelog.
- [spec.md](spec.md): Complete engineering specification sheet for all phases.
- [implementation.md](implementation.md): Multi-phase implementation roadmap and subagent briefs.
- [docs/variables-database.md](docs/variables-database.md): Physics parameters dictionary and multi-class car roster.

---

## License

MIT
