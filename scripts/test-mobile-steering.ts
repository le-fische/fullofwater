import { DeviceOrientationManager } from '../src/controller/sensors/orientation';
import { TouchZones } from '../src/controller/ui/touch-zones';
import { HostNetworkBridge } from '../src/host/net/host-server';
import { DriverManager } from '../src/host/auth/driver-manager';
import { ControllerPacketEncoder, isLocalWebSocketHost } from '../src/common/protocol';

function assert(condition: boolean, msg: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${msg}`);
  }
}

async function runTests(): Promise<void> {
  console.log('🧪 Starting Mobile Steering, iPad Tilt & Touch Authority Tests...\n');

  // ==========================================
  // Test 1: iPhone Landscape Primary (USB on Right)
  // ==========================================
  console.log('Test 1: iPhone Landscape Primary Tilt...');
  const orientMgr = new DeviceOrientationManager();
  const handleMotion = (orientMgr as any).handleMotion.bind(orientMgr);

  orientMgr.calibrate();
  for (let i = 0; i < 20; i++) {
    handleMotion({ accelerationIncludingGravity: { x: 9.8, y: 0.0, z: 0.0 } });
  }
  let tel = orientMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg) < 0.2, `Level angle should be ~0.0 deg, got ${tel.angleDeg}`);
  assert(Math.abs(tel.steer) < 0.01, `Level steer should be ~0.0, got ${tel.steer}`);

  orientMgr.calibrate();
  for (let i = 0; i < 20; i++) {
    handleMotion({ accelerationIncludingGravity: { x: 9.2, y: 3.35, z: 0.0 } });
  }
  tel = orientMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - 20.0) < 1.0, `Tilt right should be +20.0 deg, got ${tel.angleDeg}`);
  assert(tel.steer > 0.1, `Tilt right must produce positive steer, got ${tel.steer}`);

  orientMgr.calibrate();
  for (let i = 0; i < 20; i++) {
    handleMotion({ accelerationIncludingGravity: { x: 9.2, y: -3.35, z: 0.0 } });
  }
  tel = orientMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - (-20.0)) < 1.0, `Tilt left should be -20.0 deg, got ${tel.angleDeg}`);
  assert(tel.steer < -0.1, `Tilt left must produce negative steer, got ${tel.steer}`);
  console.log('  ✅ iPhone Landscape Primary: Level (0.0°), Right (+20.0°), Left (-20.0°)\n');

  // ==========================================
  // Test 2: iPhone Landscape Secondary (USB on Left)
  // ==========================================
  console.log('Test 2: iPhone Landscape Secondary Tilt...');
  orientMgr.calibrate();
  for (let i = 0; i < 20; i++) {
    handleMotion({ accelerationIncludingGravity: { x: -9.8, y: 0.0, z: 0.0 } });
  }
  tel = orientMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg) < 0.2, `Level angle should be ~0.0 deg, got ${tel.angleDeg}`);

  orientMgr.calibrate();
  for (let i = 0; i < 20; i++) {
    handleMotion({ accelerationIncludingGravity: { x: -9.2, y: -3.35, z: 0.0 } });
  }
  tel = orientMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - 20.0) < 1.0, `Tilt right secondary should be +20.0 deg, got ${tel.angleDeg}`);
  assert(tel.steer > 0.1, `Tilt right secondary must produce positive steer, got ${tel.steer}`);

  orientMgr.calibrate();
  for (let i = 0; i < 20; i++) {
    handleMotion({ accelerationIncludingGravity: { x: -9.2, y: 3.35, z: 0.0 } });
  }
  tel = orientMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - (-20.0)) < 1.0, `Tilt left secondary should be -20.0 deg, got ${tel.angleDeg}`);
  assert(tel.steer < -0.1, `Tilt left secondary must produce negative steer, got ${tel.steer}`);
  console.log('  ✅ iPhone Landscape Secondary: Level (0.0°), Right (+20.0°), Left (-20.0°)\n');

  // ==========================================
  // Test 3: iPad / Tablet Native Landscape
  // ==========================================
  console.log('Test 3: iPad Native Landscape Tilt...');
  (global as any).window = {
    innerWidth: 1024,
    innerHeight: 768,
    orientation: 0,
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { protocol: 'http:', host: 'localhost:5173' },
  };
  (global as any).screen = {
    orientation: { angle: 0, type: 'landscape-primary' },
  };

  const ipadOrientMgr = new DeviceOrientationManager();
  const handleIpadMotion = (ipadOrientMgr as any).handleMotion.bind(ipadOrientMgr);

  // iPad held in native landscape: gravity is along Y when level (gy = 9.8, gx = 0)
  ipadOrientMgr.calibrate();
  for (let i = 0; i < 20; i++) {
    handleIpadMotion({ accelerationIncludingGravity: { x: 0.0, y: 9.8, z: 0.0 } });
  }
  tel = ipadOrientMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg) < 0.2, `iPad Level angle should be ~0.0 deg, got ${tel.angleDeg}`);
  assert(Math.abs(tel.steer) < 0.01, `iPad Level steer should be ~0.0, got ${tel.steer}`);

  // iPad tilted right (gx = +3.35, gy = 9.2, +20 deg)
  ipadOrientMgr.calibrate();
  for (let i = 0; i < 20; i++) {
    handleIpadMotion({ accelerationIncludingGravity: { x: 3.35, y: 9.2, z: 0.0 } });
  }
  tel = ipadOrientMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - 20.0) < 1.0, `iPad Tilt right should be +20.0 deg, got ${tel.angleDeg}`);
  assert(tel.steer > 0.1, `iPad Tilt right must produce positive steer, got ${tel.steer}`);

  // iPad tilted left (gx = -3.35, gy = 9.2, -20 deg)
  ipadOrientMgr.calibrate();
  for (let i = 0; i < 20; i++) {
    handleIpadMotion({ accelerationIncludingGravity: { x: -3.35, y: 9.2, z: 0.0 } });
  }
  tel = ipadOrientMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - (-20.0)) < 1.0, `iPad Tilt left should be -20.0 deg, got ${tel.angleDeg}`);
  assert(tel.steer < -0.1, `iPad Tilt left must produce negative steer, got ${tel.steer}`);
  console.log('  ✅ iPad Native Landscape: Level (0.0°), Right (+20.0°), Left (-20.0°)\n');

  // ==========================================
  // Test 3b: iPad Landscape (orientAngle=0) with Portrait-Native Accelerometer + Absolute Horizon
  // ==========================================
  console.log('Test 3b: iPad Landscape (orientAngle=0) Portrait-Native Sensor & Recenter...');
  (global as any).window.innerWidth = 1180;
  (global as any).window.innerHeight = 820;
  (global as any).screen.orientation = { angle: 0, type: 'landscape-primary' };

  const appleIpadMgr = new DeviceOrientationManager();
  const handleAppleIpadMotion = (appleIpadMgr as any).handleMotion.bind(appleIpadMgr);
  const origPerfNow = performance.now.bind(performance);
  let simTimeMs = origPerfNow();
  (performance as any).now = () => simTimeMs;
  const pumpAppleMotion = (x: number, y: number, frames: number = 25) => {
    for (let i = 0; i < frames; i++) {
      simTimeMs += 16.67;
      handleAppleIpadMotion({ accelerationIncludingGravity: { x, y, z: 0.0 } });
    }
  };

  // Held horizontally in landscape on iPadOS where orientAngle=0 but physical gravity is along +X
  appleIpadMgr.calibrate();
  pumpAppleMotion(9.8, 0.0);
  tel = appleIpadMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg) < 0.2, `Apple iPad landscape level angle should be ~0.0 deg, got ${tel.angleDeg}`);
  assert(Math.abs(tel.steer) < 0.01, `Apple iPad landscape level steer should be ~0.0, got ${tel.steer}`);

  // Without recalibrating, turn right (+20 deg) and left (-20 deg) across simulated 60Hz frames
  pumpAppleMotion(9.2, 3.35);
  tel = appleIpadMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - 20.0) < 1.0, `Apple iPad landscape tilt right should be +20.0 deg, got ${tel.angleDeg}`);
  assert(tel.steer > 0.1, `Apple iPad landscape tilt right must produce positive steer, got ${tel.steer}`);

  pumpAppleMotion(9.2, -3.35);
  tel = appleIpadMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - (-20.0)) < 1.0, `Apple iPad landscape tilt left should be -20.0 deg, got ${tel.angleDeg}`);
  assert(tel.steer < -0.1, `Apple iPad landscape tilt left must produce negative steer, got ${tel.steer}`);

  // Inverted iPad hold (gx = -9.8, gy = 0)
  appleIpadMgr.calibrate();
  pumpAppleMotion(-9.8, 0.0);
  tel = appleIpadMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg) < 0.2, `Apple iPad inverted level should be ~0.0 deg, got ${tel.angleDeg}`);
  pumpAppleMotion(-9.2, -3.35);
  tel = appleIpadMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - 20.0) < 1.0, `Apple iPad inverted tilt right should be +20.0 deg, got ${tel.angleDeg}`);

  // Loading or resetting while already tilted must not adopt that pose as zero.
  appleIpadMgr.calibrate();
  pumpAppleMotion(9.2, 3.35, 10);
  appleIpadMgr.resetHorizon();
  pumpAppleMotion(9.2, 3.35, 15);
  tel = appleIpadMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - 20.0) < 1.0, `Absolute horizon must preserve a +20 deg load tilt, got ${tel.angleDeg}`);
  assert(tel.steer > 0.1, 'A device loaded at +20 deg must steer right until held level');

  appleIpadMgr.calibrate();
  pumpAppleMotion(9.77, 0.85, 10);
  appleIpadMgr.resetHorizon();
  pumpAppleMotion(9.77, 0.85, 15);
  tel = appleIpadMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - 5.0) < 0.5, `Absolute horizon must keep a +5 deg resting bias instead of zeroing it, got ${tel.angleDeg}`);

  (appleIpadMgr as any).handleOrientationChange();
  pumpAppleMotion(-9.8, 0.0);
  tel = appleIpadMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg) < 0.2, `Rotation change must detect the new neutral sign, got ${tel.angleDeg}`);
  pumpAppleMotion(-9.2, -3.35);
  tel = appleIpadMgr.getTelemetry();
  assert(Math.abs(tel.angleDeg - 20.0) < 1.0, `Rotated iPad must preserve right-steer direction, got ${tel.angleDeg}`);
  (performance as any).now = origPerfNow;
  console.log('  ✅ iPad Landscape (orientAngle=0) Portrait-Native Sensor & Absolute Horizon verified\n');

  // ==========================================
  // Test 3c: Screen Angle Must Not Override the Actual Gravity Axis
  // ==========================================
  console.log('Test 3c: iPad/Phone Gravity-Axis Detection Across Screen Angles...');
  const originalNow = performance.now.bind(performance);
  let matrixTimeMs = originalNow();
  (performance as any).now = () => matrixTimeMs;
  for (const angle of [0, 90, 180, 270]) {
    (global as any).screen.orientation = { angle, type: angle === 90 || angle === 270 ? 'landscape-primary' : 'portrait-primary' };
    for (const axis of ['x', 'y'] as const) {
      for (const sign of [-1, 1]) {
        const mgr = new DeviceOrientationManager();
        const motion = (mgr as any).handleMotion.bind(mgr);
        const pump = (gx: number, gy: number) => {
          for (let i = 0; i < 20; i++) {
            matrixTimeMs += 16.67;
            motion({ accelerationIncludingGravity: { x: gx, y: gy, z: 0 } });
          }
        };
        mgr.calibrate();
        pump(axis === 'x' ? sign * 9.8 : 0, axis === 'y' ? sign * 9.8 : 0);
        let matrixTel = mgr.getTelemetry();
        assert(Math.abs(matrixTel.angleDeg) < 0.2, `angle=${angle} axis=${axis} sign=${sign} level angle ${matrixTel.angleDeg}`);
        pump(axis === 'x' ? sign * 9.2 : sign * 3.35, axis === 'y' ? sign * 9.2 : sign * 3.35);
        matrixTel = mgr.getTelemetry();
        assert(Math.abs(matrixTel.angleDeg - 20) < 1, `angle=${angle} axis=${axis} sign=${sign} right angle ${matrixTel.angleDeg}`);
        assert(matrixTel.steer > 0.1, `angle=${angle} axis=${axis} sign=${sign} right steer ${matrixTel.steer}`);
        pump(axis === 'x' ? sign * 9.2 : -sign * 3.35, axis === 'y' ? sign * 9.2 : -sign * 3.35);
        matrixTel = mgr.getTelemetry();
        assert(Math.abs(matrixTel.angleDeg + 20) < 1, `angle=${angle} axis=${axis} sign=${sign} left angle ${matrixTel.angleDeg}`);
        assert(matrixTel.steer < -0.1, `angle=${angle} axis=${axis} sign=${sign} left steer ${matrixTel.steer}`);
      }
    }
  }
  (performance as any).now = originalNow;
  (global as any).screen.orientation = { angle: 0, type: 'landscape-primary' };
  console.log('  ✅ Actual gravity axis and neutral sign work at every screen angle\n');

  // ==========================================
  // Test 4: Permission Prompt Sequence on iOS Safari
  // ==========================================
  console.log('Test 4: iOS Safari Dual Permission Request...');
  let motionPrompted: boolean = false;
  let orientPrompted: boolean = false;

  (global as any).window.DeviceMotionEvent = {
    requestPermission: async () => {
      motionPrompted = true;
      return 'granted';
    },
  };
  (global as any).window.DeviceOrientationEvent = {
    requestPermission: async () => {
      orientPrompted = true;
      return 'granted';
    },
  };

  const permResult = await orientMgr.requestPermission();
  assert(permResult === true, 'requestPermission should return true when granted');
  assert(Boolean(motionPrompted), 'DeviceMotionEvent.requestPermission must be called');
  assert(Boolean(orientPrompted), 'DeviceOrientationEvent.requestPermission must be called');
  console.log('  ✅ Dual permission sequence verified (both Motion and Orientation requested)\n');

  // ==========================================
  // Test 5: TouchZones Virtual Steering & Multitouch Authority
  // ==========================================
  console.log('Test 5: TouchZones Steering & Pedals...');
  const mockElement: any = {
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 900,
      height: 400,
      right: 900,
      bottom: 400,
    }),
  };

  const touchZones = new TouchZones(mockElement);
  const handleTouchStart = (touchZones as any).handleTouchStart.bind(touchZones);
  const handleTouchMove = (touchZones as any).handleTouchMove.bind(touchZones);
  const handleTouchEnd = (touchZones as any).handleTouchEnd.bind(touchZones);

  // Initial state: neutral
  let touchState = touchZones.getState();
  assert(touchState.steer === 0, 'Initial steer should be 0');
  assert(touchState.hasTouchSteer === false, 'Initial hasTouchSteer should be false');
  assert(touchState.throttle === 0, 'Initial throttle should be 0');
  assert(touchState.brake === 0, 'Initial brake should be 0');

  // Finger 1 touches Center Zone (width 900, center is 450)
  // Touch at 450 (exact center) -> steer = 0.0, hasTouchSteer = true
  handleTouchStart({
    preventDefault: () => {},
    changedTouches: [{ identifier: 1, clientX: 450, clientY: 200 }],
  });
  touchState = touchZones.getState();
  assert(touchState.hasTouchSteer === true, 'Center touch should set hasTouchSteer true');
  assert(Math.abs(touchState.steer) < 0.01, `Center touch steer should be 0.0, got ${touchState.steer}`);

  // Drag finger right to 550 (dx = +100) -> positive steer right
  handleTouchMove({
    preventDefault: () => {},
    changedTouches: [{ identifier: 1, clientX: 550, clientY: 200 }],
  });
  touchState = touchZones.getState();
  assert(touchState.steer > 0.3, `Right drag steer should be > 0.3, got ${touchState.steer}`);

  // Drag finger left to 350 (dx = -100) -> negative steer left
  handleTouchMove({
    preventDefault: () => {},
    changedTouches: [{ identifier: 1, clientX: 350, clientY: 200 }],
  });
  touchState = touchZones.getState();
  assert(touchState.steer < -0.3, `Left drag steer should be < -0.3, got ${touchState.steer}`);

  // Finger 2 touches Right Zone (Throttle: relX > 600)
  handleTouchStart({
    preventDefault: () => {},
    changedTouches: [{ identifier: 2, clientX: 750, clientY: 200 }],
  });
  touchState = touchZones.getState();
  assert(touchState.hasTouchSteer === true, 'Steering should still be active');
  assert(touchState.throttle === 1, 'Throttle should be 1');
  assert(touchState.brake === 0, 'Brake should be 0');

  // Finger 3 touches Left Zone (Brake: relX < 300) -> brake overrides throttle
  handleTouchStart({
    preventDefault: () => {},
    changedTouches: [{ identifier: 3, clientX: 100, clientY: 200 }],
  });
  touchState = touchZones.getState();
  assert(touchState.brake === 1, 'Brake should be 1');
  assert(touchState.throttle === 0, 'Brake must override throttle');

  // Release steering finger (identifier 1) -> hasTouchSteer returns to false
  handleTouchEnd({
    preventDefault: () => {},
    changedTouches: [{ identifier: 1 }],
  });
  touchState = touchZones.getState();
  assert(touchState.hasTouchSteer === false, 'After release, hasTouchSteer must be false');
  console.log('  ✅ TouchZones: Center steering drag, simultaneous throttle, brake override, and touch release verified\n');

  // ==========================================
  // Test 6: HostNetworkBridge Input Staleness Watchdog
  // ==========================================
  console.log('Test 6: HostNetworkBridge Input Staleness Watchdog...');
  (global as any).WebSocket = class MockWebSocket {
    binaryType = 'arraybuffer';
    readyState = 1;
    send() {}
    close() {}
  };
  const bridge = new HostNetworkBridge();

  // Simulate active packets
  (bridge as any).lastInput = {
    seq: 42,
    steer: 0.75,
    throttle: 1.0,
    brake: 0,
    buttons: 0,
    timestamp: performance.now(),
  };

  let input = bridge.getLatestInput();
  assert(input.steer === 0.75, 'Active input steer should be 0.75');

  // Simulate 2000ms elapsed since last packet
  (bridge as any).lastInput.timestamp = performance.now() - 2000;
  input = bridge.getLatestInput();
  assert(input.steer === 0, `Stale input steer should return 0, got ${input.steer}`);
  assert(input.throttle === 0, `Stale input throttle should return 0, got ${input.throttle}`);
  console.log('  ✅ HostNetworkBridge watchdog resets stale inputs to neutral after 1500ms inactivity\n');

  // ==========================================
  // Test 7: PIN Session Deduplication, Vercel Host Guard & WebRTC Resilience
  // ==========================================
  console.log('Test 7: Single Pairing PIN & WebRTC DataChannel Resilience...');
  assert(isLocalWebSocketHost('localhost:5173') === true, 'localhost must allow local WS');
  assert(isLocalWebSocketHost('192.168.1.42') === true, 'LAN IP must allow local WS');
  assert(isLocalWebSocketHost('fullofwater.vercel.app') === false, 'Vercel HTTPS host must skip /ws');

  // Mock fetch, localStorage & RTCPeerConnection for PIN deduplication + DataChannel preservation check
  const prevFetch = (global as any).fetch;
  const prevRtc = (global as any).RTCPeerConnection;
  const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const memStore = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => memStore.set(k, String(v)),
      removeItem: (k: string) => memStore.delete(k),
    },
  });
  let pairCreateCalls = 0;
  (global as any).fetch = async (url: string) => {
    if (String(url).includes('/api/pair/create')) {
      pairCreateCalls++;
      return {
        ok: true,
        json: async () => ({
          success: true,
          pairing: { pairToken: '482913' },
        }),
      };
    }
    return { ok: true, json: async () => ({ success: true, messages: [] }) };
  };

  const dm = new DriverManager();
  const [pin1, pin2, pin3] = await Promise.all([
    dm.startPairingSession('192.168.1.42'),
    dm.startPairingSession('192.168.1.42'),
    dm.startPairingSession('192.168.1.42'),
  ]);
  dm.stopPairingPoll();
  assert(pin1 === '482913' && pin2 === '482913' && pin3 === '482913', 'Concurrent calls must share one PIN');
  assert(pairCreateCalls === 1, `Expected exactly 1 /api/pair/create call, got ${pairCreateCalls}`);

  // Verify ws.onclose does NOT clear controller link while WebRTC DataChannel is open
  (global as any).RTCPeerConnection = class MockRtcPc {};
  const rtcBridge = new HostNetworkBridge();
  rtcBridge.listenForPairingWebRTC('482913');
  const firstTimer = (rtcBridge as any).pairPollTimer;
  const fakeDc: any = {
    readyState: 'open',
    binaryType: 'arraybuffer',
    close: () => {
      throw new Error('listenForPairingWebRTC with same PIN must NOT close active DataChannel');
    },
  };
  (rtcBridge as any).bindRtcDataChannel(fakeDc);
  fakeDc.onopen();
  assert(rtcBridge.isPhoneConnected() === true, 'Host must report phone connected when RTC DataChannel opens');

  // Re-invoking listenForPairingWebRTC with same PIN must be idempotent
  rtcBridge.listenForPairingWebRTC('482913');
  assert((rtcBridge as any).pairPollTimer === firstTimer, 'Idempotent listenForPairingWebRTC must preserve timer');

  // Receiving encoded packet over RTC DataChannel updates steer/throttle/brake
  const encoder = new ControllerPacketEncoder();
  const pkt = encoder.encode(77, -0.65, 0.9, 0.0, 0);
  fakeDc.onmessage({ data: pkt });
  const latestRtcInput = rtcBridge.getLatestInput();
  assert(Math.abs(latestRtcInput.steer - (-0.65)) < 0.005, 'RTC packet steer should decode accurately');
  assert(Math.abs(latestRtcInput.throttle - 0.9) < 0.01, 'RTC packet throttle should decode accurately');

  // Simulate local WS closing while RTC DataChannel remains open
  if ((rtcBridge as any).ws && typeof (rtcBridge as any).ws.onclose === 'function') {
    (rtcBridge as any).ws.onclose();
  }
  assert(
    rtcBridge.isPhoneConnected() === true,
    'Host must stay connected when WS closes while WebRTC DataChannel is open'
  );

  // Allow initial background poll from listenForPairingWebRTC() to settle first
  await new Promise((r) => setTimeout(r, 10));
  // Verify pollPairSignals ignores duplicate offers with identical SDP
  let offerPcCreations = 0;
  const origCreatePc = (rtcBridge as any).createHostPeerConnection.bind(rtcBridge);
  (rtcBridge as any).rtcDc = null;
  (rtcBridge as any).createHostPeerConnection = () => {
    offerPcCreations++;
    const mockPc: any = {
      connectionState: 'connecting',
      remoteDescription: null,
      localDescription: { type: 'answer', sdp: 'v=0\r\nmock-answer' },
      setRemoteDescription: async (d: any) => { mockPc.remoteDescription = d; },
      createAnswer: async () => mockPc.localDescription,
      setLocalDescription: async (d: any) => { mockPc.localDescription = d; },
      close: () => {},
    };
    return mockPc;
  };
  const prevSdpDesc = (global as any).RTCSessionDescription;
  (global as any).RTCSessionDescription = class MockSdp {
    type: string;
    sdp: string;
    constructor(init: any) { this.type = init.type; this.sdp = init.sdp; }
  };
  (global as any).fetch = async () => ({
    ok: true,
    json: async () => ({
      success: true,
      messages: [{ type: 'offer', payload: { type: 'offer', sdp: 'v=0\r\nsame-offer-sdp' }, timestamp: 1 }],
    }),
  });
  await (rtcBridge as any).pollPairSignals();
  await (rtcBridge as any).pollPairSignals();
  assert(offerPcCreations === 1, `Duplicate offer SDP should NOT recreate PC (got ${offerPcCreations})`);
  (rtcBridge as any).createHostPeerConnection = origCreatePc;
  (global as any).RTCSessionDescription = prevSdpDesc;

  // Clean up test timers & globals
  if ((rtcBridge as any).pairPollTimer) clearInterval((rtcBridge as any).pairPollTimer);
  if ((rtcBridge as any).wsReconnectTimer) clearTimeout((rtcBridge as any).wsReconnectTimer);
  (global as any).fetch = prevFetch;
  (global as any).RTCPeerConnection = prevRtc;
  if (prevStorageDesc) {
    Object.defineProperty(globalThis, 'localStorage', prevStorageDesc);
  } else {
    delete (globalThis as any).localStorage;
  }
  console.log('  ✅ Single Pairing PIN, Local WS Guard, & WebRTC DataChannel Resilience verified\n');

  // ==========================================
  // Test 8: Vercel Serverless Bundled Handler Smoke Test
  // ==========================================
  console.log('Test 8: Vercel Serverless Handler (Rewrites + Pre-Parsed Body + No-Store)...');
  const routeBundlePath = '../api/[...route].js';
  const bundleMod = await import(routeBundlePath);
  const vercelHandler = bundleMod.default;
  assert(typeof vercelHandler === 'function', 'api/[...route].js must export default handler function');

  const invokeVercel = async (opts: {
    method: string;
    url: string;
    body?: any;
    readableEnded?: boolean;
  }): Promise<{ statusCode: number; headers: Record<string, string>; json: any }> => {
    const headers: Record<string, string> = {};
    let rawBody = '';
    const req: any = {
      method: opts.method,
      url: opts.url,
      headers: { host: 'fullofwater.vercel.app', 'x-forwarded-proto': 'https' },
      body: opts.body,
      readableEnded: opts.readableEnded ?? (opts.body !== undefined),
      on: () => {
        if (opts.body !== undefined) {
          throw new Error('Handler must not hang waiting on drained Vercel stream events when req.body is set');
        }
      },
    };
    const res: any = {
      statusCode: 200,
      setHeader: (k: string, v: any) => {
        headers[String(k).toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
      },
      end: (chunk?: string) => {
        if (chunk) rawBody += chunk;
      },
    };
    await vercelHandler(req, res);
    return { statusCode: res.statusCode, headers, json: rawBody ? JSON.parse(rawBody) : null };
  };

  // 1. Health check via Vercel rewrite path
  const healthRes = await invokeVercel({
    method: 'GET',
    url: '/api/[...route].js?__apiPath=health',
  });
  assert(healthRes.statusCode === 200 && healthRes.json?.ok === true, 'GET /api/health via rewrite must return 200 ok:true');

  // 2. POST /api/pair/create with pre-parsed Vercel req.body (stream already ended)
  const createRes = await invokeVercel({
    method: 'POST',
    url: '/api/[...route].js?__apiPath=pair/create',
    body: { driverTag: 'LE', hostIp: 'vercel' },
    readableEnded: true,
  });
  assert(createRes.statusCode === 200 && createRes.json?.success === true, 'POST /api/pair/create with pre-parsed body must succeed');
  const pairPin = createRes.json.pairing.pairToken;
  assert(typeof pairPin === 'string' && pairPin.length === 6, `Expected 6-digit PIN, got ${pairPin}`);

  // 3. POST /api/pair/verify before signaling via rewrite
  const verifyRes = await invokeVercel({
    method: 'POST',
    url: '/api/[...route].js?__apiPath=pair/verify',
    body: { pairToken: pairPin, driverTag: 'LE' },
    readableEnded: true,
  });
  assert(verifyRes.statusCode === 200 && verifyRes.json?.success === true, 'POST /api/pair/verify must succeed');

  // 4. POST /api/pair/signal/send (controller offer) via rewrite
  const sendRes = await invokeVercel({
    method: 'POST',
    url: '/api/[...route].js?__apiPath=pair/signal/send',
    body: { pairToken: pairPin, from: 'controller', type: 'offer', payload: { type: 'offer', sdp: 'v=0\r\ntest-sdp' } },
    readableEnded: true,
  });
  assert(sendRes.statusCode === 200 && sendRes.json?.success === true, 'POST /api/pair/signal/send must return 200');

  // 5. GET /api/pair/signal/poll with no-store header check
  const pollRes = await invokeVercel({
    method: 'GET',
    url: `/api/[...route].js?__apiPath=pair/signal/poll&token=${pairPin}&role=host`,
  });
  assert(pollRes.statusCode === 200 && pollRes.json?.messages?.length === 1, 'Host poll via rewrite must retrieve offer');
  assert(pollRes.json.messages[0].payload?.sdp === 'v=0\r\ntest-sdp', 'Poll must preserve exact SDP offer');
  assert(
    (pollRes.headers['cache-control'] || '').includes('no-store'),
    `Poll response must include Cache-Control: no-store, got ${pollRes.headers['cache-control']}`
  );
  console.log('  ✅ Bundled Vercel Handler: Rewrites, Pre-Parsed POST Body, Signaling & No-Store verified\n');

  // --- Test 9: Serverless Cross-Region & Server-Restart Pairing Resilience ---
  console.log('Testing Server-Restart Re-Registration & Vercel Cold-Lambda Pairing...');
  const { readFileSync } = await import('node:fs');
  const { DriverDatabase } = await import('../src/server/db/driver-database');
  const { handleApiRequest } = await import('../src/server/api-dispatcher');
  const { markPairVerified, checkPairVerified } = await import('../src/server/pair-signal-store');

  const localDb = new DriverDatabase();
  const localUnknown = localDb.verifyPairingSession('000000');
  assert(!localUnknown.success, 'DriverDatabase.verifyPairingSession still rejects unknown local token 000000');

  // Simulate restart: status returns known: false -> host re-registers with preferredToken -> verify succeeds
  const preStatus = localDb.checkPairingStatus('482915');
  assert(preStatus.known === false && !preStatus.paired, 'Unknown token reports known:false before re-registration');
  const reReg = localDb.createPairingSession('LE', '192.168.1.50', '482915');
  assert(reReg.pairToken === '482915', 'createPairingSession reuses valid preferredToken after restart');
  const verifyReReg = localDb.verifyPairingSession('482 915'.replace(/\s+/g, ''), 'LE');
  assert(verifyReReg.success, 'Verify succeeds immediately after preferredToken re-registration');

  // Mismatched driver tag on known token still fails cleanly
  const mismatchTag = localDb.verifyPairingSession('482915', 'OTHER_DRIVER');
  assert(!mismatchTag.success && Boolean(mismatchTag.message?.includes('does not match')), 'Mismatched driverTag is still rejected');

  // Cold-start Vercel cross-region verify (VERCEL=1, empty DB, no shared cache hit)
  const origVercelEnv = process.env.VERCEL;
  process.env.VERCEL = '1';
  try {
    const coldDb = new DriverDatabase();
    const vercelRes = await markPairVerified('654-321', 'LE', coldDb);
    assert(
      vercelRes.success === true && vercelRes.tokenObj?.pairToken === '654321',
      'Vercel cold-lambda accepts syntactically valid 6-digit PIN with whitespace/dash normalization'
    );
    const badFormat = await markPairVerified('ABC', 'LE', coldDb);
    assert(!badFormat.success, 'Malformed non-6-digit PIN is still rejected on Vercel');
    const checkedCold = await checkPairVerified('654321', coldDb);
    assert(checkedCold.paired === true, 'Cold DB records verified Vercel PIN for subsequent polling');

    // Also test mismatched driverTag on known Vercel session
    const vercelMismatch = await markPairVerified('654321', 'INTRUDER', coldDb);
    assert(!vercelMismatch.success, 'Verified Vercel session rejects mismatched driverTag');
  } finally {
    if (origVercelEnv === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = origVercelEnv;
  }

  // Exercise /api/pair/create preferredToken via handleApiRequest
  const apiDb = new DriverDatabase();
  let apiCreateBody = '';
  const apiReq = {
    method: 'POST',
    url: '/api/pair/create',
    headers: { host: 'localhost:5173' },
    body: { driverTag: 'LE', hostIp: 'localhost', preferredToken: '731904' },
    readableEnded: true,
    on: () => apiReq,
  } as any;
  const apiRes = {
    statusCode: 200,
    setHeader: () => {},
    end: (chunk?: string) => { if (chunk) apiCreateBody += chunk; },
  } as any;
  await handleApiRequest(apiReq, apiRes, apiDb);
  const parsedApiCreate = JSON.parse(apiCreateBody);
  assert(
    parsedApiCreate.success && parsedApiCreate.pairing?.pairToken === '731904',
    'POST /api/pair/create honors preferredToken for keep-alive re-registration'
  );

  // Verify controller source sanitizes PINs and resets activeWebRtcToken on verify failure
  const controllerSrc = readFileSync(new URL('../src/controller/controller.ts', import.meta.url), 'utf8');
  assert(
    controllerSrc.includes("replace(/[\\s-]+/g, '').trim()") &&
      controllerSrc.includes('this.activeWebRtcToken = null;') &&
      controllerSrc.includes("const showPinInput = this.pairingPhase === 'ERR'"),
    'Controller normalizes PIN whitespace/dashes and exposes editable retry UI on ERR'
  );
  console.log('  ✅ Server-Restart Re-Registration, Vercel Cold-Lambda Pairing & Controller Retry verified\n');

  console.log('🎉 All Mobile Steering & iPad Authority Tests Passed Successfully!');
}

runTests().catch((err) => {
  console.error('❌ Test Failed:', err);
  process.exit(1);
});
