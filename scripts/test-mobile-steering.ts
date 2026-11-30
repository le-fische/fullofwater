import { DeviceOrientationManager } from '../src/controller/sensors/orientation';
import { TouchZones } from '../src/controller/ui/touch-zones';
import { HostNetworkBridge } from '../src/host/net/host-server';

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

  console.log('🎉 All Mobile Steering & iPad Authority Tests Passed Successfully!');
}

runTests().catch((err) => {
  console.error('❌ Test Failed:', err);
  process.exit(1);
});
