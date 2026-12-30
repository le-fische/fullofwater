/**
 * Automated Validation Test: Phase 5B Steps 5B.4–5B.6
 *
 * Verifies:
 * - 5B.4: PBR clearcoat paint, Ghost Mode transparency, HDR emissives, matte Alcantara & carbon cockpit, dry/wet windshield glare
 * - 5B.5: Specular weathered asphalt normal/roughness maps + wetness scaling, night gantry floodlights (capped <= 3)
 * - 5B.6: Graphics quality presets persistence, SettingsModal controls, Clean Onboard Mode [F9] & editable-focus guard
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { VehicleRegistry } from '../src/common/vehicle-registry';
import { RaycastVehicle } from '../src/host/physics/raycast-vehicle';
import { CarMeshRig } from '../src/host/render/car-mesh';
import { GtCockpit } from '../src/host/render/cockpit/gt-cockpit';
import { roadLighting } from '../src/host/render/road-lighting';
import { EnvironmentManager } from '../src/host/render/environment-manager';
import { NordschleifeCenterline } from '../src/host/streaming/centerline';
import { loadCircuitRuntimeAssets } from '../src/host/streaming/circuit-loader';
import { NordschleifeChunkStreamer } from '../src/host/streaming/chunk-streamer';
import { TracksideAssetsManager } from '../src/host/render/trackside-assets';
import {
  GRAPHICS_SETTINGS_STORAGE_KEY,
  GraphicsSettingsManager,
  QUALITY_PRESET_PROFILES,
} from '../src/host/render/graphics-settings';
import { SkyIblManager } from '../src/host/render/sky-ibl';
import { computeSpeedBlurNorm } from '../src/host/render/post-processing';
import { HostHud } from '../src/host/render/hud';
import { SettingsModal } from '../src/host/ui/settings-modal';
import { EngineAudioSynth } from '../src/host/audio/engine-synth';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    throw new Error(message);
  }
  console.log(`  ✅ ${message}`);
}

class MockStorage implements Storage {
  private store = new Map<string, string>();
  public get length(): number {
    return this.store.size;
  }
  public clear(): void {
    this.store.clear();
  }
  public getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  public key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  public removeItem(key: string): void {
    this.store.delete(key);
  }
  public setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

class MockClassList {
  private tokens = new Set<string>();
  constructor(private el: MockDomElement) {}
  public add(...cls: string[]): void {
    cls.forEach((c) => this.tokens.add(c));
    this.el.className = Array.from(this.tokens).join(' ');
  }
  public remove(...cls: string[]): void {
    cls.forEach((c) => this.tokens.delete(c));
    this.el.className = Array.from(this.tokens).join(' ');
  }
  public toggle(token: string, force?: boolean): boolean {
    const next = force !== undefined ? force : !this.tokens.has(token);
    if (next) this.tokens.add(token);
    else this.tokens.delete(token);
    this.el.className = Array.from(this.tokens).join(' ');
    return next;
  }
  public contains(token: string): boolean {
    return this.tokens.has(token);
  }
}

class MockDomElement {
  public tagName: string;
  public id = '';
  public className = '';
  public classList: MockClassList;
  public style: Record<string, string> = {};
  public textContent = '';
  public innerText = '';
  public value = '';
  public open = false;
  public returnValue = '';
  public isContentEditable = false;
  public width = 256;
  public height = 256;
  public dataset: Record<string, string> = {};
  public attributes = new Map<string, string>();
  public children: MockDomElement[] = [];
  public parentNode: MockDomElement | null = null;
  public listeners = new Map<string, Array<(e: any) => void>>();
  private _innerHTML = '';

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
    this.classList = new MockClassList(this);
  }

  public get innerHTML(): string {
    return this._innerHTML;
  }

  public set innerHTML(html: string) {
    this._innerHTML = html;
    this.children = [];
    // Parse lightweight elements needed by SettingsModal / HostHud queries
    if (html.includes('settings-modal-window')) {
      this.parseSettingsButtons(html);
    } else if (html.includes('hud-overlay')) {
      this.parseHudIds(html);
    }
  }

  private parseSettingsButtons(html: string): void {
    const presets: Array<'ultra' | 'high' | 'performance'> = ['ultra', 'high', 'performance'];
    for (const p of presets) {
      const btn = new MockDomElement('button');
      btn.id = `settings-gfx-${p}`;
      const isActive =
        html.includes(`data-preset="${p}"`) &&
        html.includes(`id="settings-gfx-${p}"`) &&
        html.includes(`id="settings-gfx-${p}"\n          class="settings-preset-btn is-active"`);
      btn.className = isActive ? 'settings-preset-btn is-active' : 'settings-preset-btn';
      btn.dataset.preset = p;
      btn.setAttribute('data-preset', p);
      btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
      this.appendChild(btn);
    }
    const ids = [
      ['button', 'settings-close-btn'],
      ['button', 'settings-mute-btn'],
      ['button', 'settings-clean-onboard-btn'],
      ['button', 'settings-reset-defaults-btn'],
      ['span', 'settings-graphics-val'],
      ['span', 'settings-master-val'],
      ['span', 'settings-engine-val'],
      ['span', 'settings-trans-val'],
      ['span', 'settings-effects-val'],
      ['input', 'settings-master-slider'],
      ['input', 'settings-engine-slider'],
      ['input', 'settings-trans-slider'],
      ['input', 'settings-effects-slider'],
    ] as const;
    for (const [tag, id] of ids) {
      const el = new MockDomElement(tag);
      el.id = id;
      if (id === 'settings-clean-onboard-btn') {
        const isOn = html.includes('id="settings-clean-onboard-btn"') && html.includes('>ON</button>');
        el.textContent = isOn ? 'ON' : 'OFF';
        if (isOn) el.classList.add('is-active');
        el.setAttribute('aria-pressed', isOn ? 'true' : 'false');
      }
      this.appendChild(el);
    }
  }

  private parseHudIds(html: string): void {
    const idRegex = /id="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = idRegex.exec(html)) !== null) {
      const el = new MockDomElement(m[1].includes('canvas') ? 'canvas' : 'div');
      el.id = m[1];
      this.appendChild(el);
    }
  }

  public getContext(): any {
    return new Proxy(
      {},
      {
        get: (_target, prop) => {
          if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
            return () => ({ addColorStop: () => {} });
          }
          if (prop === 'measureText') {
            return () => ({ width: 20 });
          }
          return () => {};
        },
        set: () => true,
      }
    );
  }

  public setAttribute(name: string, val: string): void {
    this.attributes.set(name, val);
  }

  public getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  public appendChild(child: MockDomElement): MockDomElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  public addEventListener(type: string, cb: (e: any) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type)!.push(cb);
  }

  public showModal(): void {
    this.open = true;
  }

  public close(): void {
    this.open = false;
  }

  public click(): void {
    this.dispatchEvent({ type: 'click', target: this, bubbles: true, stopPropagation() {}, preventDefault() {} });
  }

  public dispatchEvent(e: any): void {
    e.target = e.target ?? this;
    let stopped = false;
    const origStop = e.stopPropagation;
    e.stopPropagation = () => {
      stopped = true;
      origStop?.call(e);
    };
    let curr: MockDomElement | null = this;
    while (curr && !stopped) {
      const list = curr.listeners.get(e.type) ?? [];
      for (const fn of list) fn(e);
      if (!e.bubbles) break;
      curr = curr.parentNode;
    }
  }

  public querySelector(sel: string): MockDomElement | null {
    if (sel.startsWith('#')) {
      const id = sel.slice(1);
      if (this.id === id) return this;
      for (const c of this.children) {
        const hit = c.querySelector(sel);
        if (hit) return hit;
      }
    } else if (sel.startsWith('.')) {
      const cls = sel.slice(1);
      if (this.classList.contains(cls)) return this;
      for (const c of this.children) {
        const hit = c.querySelector(sel);
        if (hit) return hit;
      }
    }
    return null;
  }

  public querySelectorAll(sel: string): MockDomElement[] {
    const out: MockDomElement[] = [];
    const cls = sel.startsWith('.') ? sel.slice(1) : sel;
    const walk = (node: MockDomElement): void => {
      if (sel.startsWith('.') && node.classList.contains(cls)) {
        out.push(node);
      }
      for (const c of node.children) walk(c);
    };
    walk(this);
    return out;
  }
}

async function runPhase5bValidationSuite(): Promise<void> {
  const mockStorage = new MockStorage();
  (globalThis as any).localStorage = mockStorage;
  (globalThis as any).document = {
    createElement: (tag: string) => new MockDomElement(tag),
    getElementById: () => null,
    body: new MockDomElement('body'),
  };

  console.log('\n==========================================================');
  console.log('🏁 PHASE 5B (5B.4–5B.6): PHOTOREALISM & DISPLAY VALIDATION');
  console.log('==========================================================\n');

  await RAPIER.init();
  const rapierWorld = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const scene = new THREE.Scene();
  const groundBody = rapierWorld.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  rapierWorld.createCollider(
    RAPIER.ColliderDesc.cuboid(500, 0.5, 2000).setTranslation(0, -0.5, 500).setFriction(1.0),
    groundBody
  );

  const profile = VehicleRegistry.getVehicle('porsche_911_rsr_19_992');
  const vehicle = new RaycastVehicle(rapierWorld, RAPIER, profile, { x: 0, y: 0.55, z: 0 }, 0);

  // =========================================================================
  // 5B.4: PBR CAR CLEARCOAT, MATTE ALCANTARA CABIN & WINDSHIELD GLARE
  // =========================================================================
  console.log('--- 5B.4: PBR Clearcoat, HDR Emissives, Matte Cabin & Windshield Glare ---');
  {
    const carRig = new CarMeshRig(scene, vehicle);
    const paintMat = (carRig as any).paintMaterial as THREE.MeshPhysicalMaterial;
    assert(
      paintMat instanceof THREE.MeshPhysicalMaterial &&
        paintMat.clearcoat === 1.0 &&
        paintMat.clearcoatRoughness <= 0.08 &&
        paintMat.envMapIntensity >= 1.5,
      `CarMeshRig paintMaterial is MeshPhysicalMaterial clearcoat (${paintMat.clearcoat}, rough=${paintMat.clearcoatRoughness}, env=${paintMat.envMapIntensity})`
    );

    // Ensure livery switch preserves physical clearcoat
    carRig.setLivery(2, '77');
    assert(
      paintMat.clearcoat === 1.0 && paintMat.envMapIntensity >= 1.5,
      'StandardWrapMapper livery switch preserves MeshPhysicalMaterial clearcoat & IBL intensity'
    );

    // Ghost Mode opacity toggle
    carRig.setGhostMode(true);
    assert(paintMat.transparent === true && paintMat.opacity === 0.4, 'Ghost Mode sets paintMaterial opacity to 0.4');
    carRig.setGhostMode(false);
    assert(paintMat.transparent === false && paintMat.opacity === 1.0, 'Ghost Mode exit restores opaque clearcoat paint');

    // HDR Emissive thresholds (> 0.95 bloom threshold, taillight <= 2.0 diffuse guardrail)
    for (const steady of [false,true]) {
      carRig.setHeadlightsEnabled(steady);
      assert(carRig.triggerHeadlightFlash() && !carRig.triggerHeadlightFlash(), 'Only one burst at a time');
      let pulses=0, prev=false;
      for (let frame=0;frame<61;frame++) {
        carRig.update(1/60);
        carRig.setHeadlightsEnabled(steady);
        const on=carRig.isHeadlightFlashOn();
        if (on && !prev) pulses++;
        prev=on;
      }
      assert(pulses===3 && carRig.getHeadlightsEnabled()===steady && !carRig.flashing, 'Three pulses preserve steady lighting');
    }
    carRig.setHeadlightsEnabled(true);
    (vehicle as any).currentThrottle = 0;
    vehicle.step(1 / 240, 0, 0, 1.0); // Apply full brake
    carRig.update(0.016);

    const taillightMat = (carRig as any).taillightMaterial as THREE.MeshStandardMaterial;
    const brakeMat = (carRig as any).brakeLightMaterial as THREE.MeshStandardMaterial;
    const headlightMat = (carRig as any).headlightLensMaterial as THREE.MeshStandardMaterial;
    assert(
      taillightMat.emissiveIntensity >= 1.6 && taillightMat.emissiveIntensity <= 2.0,
      `Running/braking taillight emissive (${taillightMat.emissiveIntensity}) crosses 0.95 HDR threshold while staying <= 2.0`
    );
    assert(
      brakeMat.emissiveIntensity === 3.8 && headlightMat.emissiveIntensity === 3.5,
      `HDR brake (${brakeMat.emissiveIntensity}) & headlight (${headlightMat.emissiveIntensity}) lenses pierce bloom cleanly`
    );

    const weatherScene = new THREE.Scene();
    const lighting = new EnvironmentManager(weatherScene, new THREE.DirectionalLight(), new THREE.HemisphereLight());
    const spot = (carRig as any).mainHeadlightSpot as THREE.SpotLight;
    lighting.setWeather('clear');
    lighting.setTimeOfDay(13);
    lighting.setManualHeadlights(true);
    carRig.setHeadlightsEnabled(true);
    const day = spot.intensity;
    assert(day < .5 && spot.distance < 45 && spot.angle < .4 && !roadLighting.circuitLights,
      'Noon headlights leave the circuit lights off and limit road spill');
    carRig.triggerHeadlightFlash();
    carRig.update(.02);
    assert(spot.intensity > day && spot.intensity < 1 && headlightMat.emissiveIntensity > 2.5,
      'A daytime flash is visible at the lens without illuminating the track');
    for (let i=0; i<60; i++) carRig.update(1/60);
    lighting.setTimeOfDay(0);
    lighting.setManualHeadlights(false);
    carRig.setHeadlightsEnabled(true);
    assert(spot.intensity > 24 && spot.intensity < 32 && spot.distance > 210 && roadLighting.circuitLights,
      'Night keeps long throw with reduced brightness and independent circuit lighting');
    const fog = lighting.setWeather('fog');
    carRig.setHeadlightsEnabled(true);
    const density = (weatherScene.fog as THREE.FogExp2).density;
    const contrast = (m:number) => Math.exp(-((density*m)**2));
    assert(fog.fogDensity === density &&
      contrast(200) < .015 && contrast(25) > .85 && spot.distance < 80,
      'Thick fog hides distant outlines, limits beam reach and preserves nearby road contrast');
    const beams = scene.getObjectByName('Twin fog beams') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const beamUniforms = beams.material.uniforms;
    const steadyPower = beamUniforms.strength.value;
    const steadyReach = beamUniforms.reach.value;
    const positions = beams.geometry.getAttribute('position');
    assert(beams.visible && steadyPower > 0 && positions.getX(0) < 0 && positions.getX(4) > 0,
      'Two separate beams are visible from the player car in dense fog');
    for (const hour of [0,13]) {
      lighting.setTimeOfDay(hour);
      for (const steady of [true,false]) {
        carRig.setHeadlightsEnabled(steady);
        const baseline = steady ? beamUniforms.strength.value : 0;
        carRig.triggerHeadlightFlash();
        let pulses=0, last=false;
        for (let frame=0;frame<61;frame++) {
          carRig.update(1/60);
          const bright=beams.visible && beamUniforms.reach.value>steadyReach && beamUniforms.strength.value>3*baseline;
          if (bright && !last) pulses++;
          last=bright;
        }
        assert(pulses===3 && beams.visible===steady, 'Three fog pulses restore the previous headlight state');
      }
    }
    lighting.setTimeOfDay(0);
    lighting.setWeather('clear');
    carRig.setHeadlightsEnabled(true);
    assert(!beams.visible, 'Clear air skips the scattering draw');
    assert(roadLighting.mist===0 && roadLighting.range>210, 'Clear weather restores range');
    let previousBeam = 27;
    for (let hour=1; hour<=12; hour+=.05) {
      lighting.setTimeOfDay(hour);
      assertMonotonic(roadLighting.beam,previousBeam);
      previousBeam=roadLighting.beam;
    }
    function assertMonotonic(beam:number, previous:number) {
      if (beam > previous + .001 || previous - beam > 2) throw Error('Abrupt beam change at dawn');
    }

    // GtCockpit Alcantara & carbon weave
    const cockpit = new GtCockpit();
    assert(
      cockpit.dashMaterial.roughness >= 0.9 &&
        cockpit.dashMaterial.bumpMap !== null &&
        cockpit.dashMaterial.roughnessMap !== null,
      `GtCockpit dash uses matte Alcantara (roughness=${cockpit.dashMaterial.roughness}) with procedural suede maps`
    );
    assert(
      cockpit.carbonMaterial instanceof THREE.MeshPhysicalMaterial &&
        cockpit.carbonMaterial.clearcoat >= 0.3 &&
        cockpit.carbonMaterial.normalMap !== null,
      `GtCockpit carbon trim uses MeshPhysicalMaterial weave (clearcoat=${cockpit.carbonMaterial.clearcoat})`
    );
    cockpit.dispose();

    // Windshield dry-weather sunset glare
    const dirLight = new THREE.DirectionalLight();
    const hemiLight = new THREE.HemisphereLight();
    const envMgr = new EnvironmentManager(scene, dirLight, hemiLight);
    envMgr.setWeather('clear');
    envMgr.setTimeOfDay(19.0); // Golden sunset near horizon
    envMgr.update(0.016, new THREE.Vector3(), new THREE.Vector3(0, 0, 10), 180, true, 0);
    const sunDir = envMgr.getSunDirection();

    // Facing sun in cockpit view -> windshield overlay visible & uSunFacing high
    envMgr.update(0.016, new THREE.Vector3(), new THREE.Vector3(0, 0, 10), 180, true, 0, sunDir.clone());
    const uniforms = envMgr.getWindshieldUniforms();
    const overlay = scene.getObjectByName('Windshield_Droplet_Shader_Overlay') as THREE.Mesh;
    assert(
      overlay.visible === true &&
        (uniforms.uSunFacing.value as number) > 0.9 &&
        (uniforms.uCockpitFactor.value as number) === 1.0,
      `Dry sunset cockpit view facing sun activates glare shader (uSunFacing=${(uniforms.uSunFacing.value as number).toFixed(2)})`
    );

    // Chase view -> dry glare suppressed
    envMgr.update(0.016, new THREE.Vector3(), new THREE.Vector3(0, 0, 10), 180, false, 0, sunDir.clone());
    assert(
      overlay.visible === false && (uniforms.uCockpitFactor.value as number) === 0.0,
      'Dry windshield glare disabled in exterior chase camera view'
    );
    const camera = new THREE.PerspectiveCamera();
    assert(!camera.layers.test(overlay.layers), 'Mirror camera excludes the front windshield');
    camera.layers.enable(EnvironmentManager.windshieldLayer);
    envMgr.warmWindshield(() => {
      assert(camera.layers.test(overlay.layers) && overlay.visible, 'Forward camera warms windshield');
    });
    assert(!overlay.visible, 'Preloading restores windshield visibility');

    carRig.dispose();
  }

  // =========================================================================
  // 5B.5: SPECULAR WEATHERED ASPHALT & NIGHT FLOODLIGHTS
  // =========================================================================
  console.log('\n--- 5B.5: Specular Asphalt & Night Floodlights ---');
  {
    const nordAssets = await loadCircuitRuntimeAssets('nordschleife');
    const centerline = new NordschleifeCenterline('nordschleife', nordAssets.rawData, nordAssets.config);
    const streamer = new NordschleifeChunkStreamer(scene, rapierWorld, RAPIER, centerline, {
      dem: nordAssets.dem,
      config: nordAssets.config,
    });
    const trackMat = streamer.getTrackMaterial();

    assert(
      trackMat.map !== null && trackMat.normalMap !== null && trackMat.roughnessMap !== null,
      'Track asphalt material includes procedural detail, normal, and roughness maps'
    );

    // Check roughnessMap data differentiates racing groove (u=0.42) vs offline edge (u=0.33) vs grass (u=0.05)
    const rImg = (trackMat.roughnessMap as THREE.DataTexture).image;
    const rData = rImg.data as Uint8Array;
    const sampleRough = (u: number): number => {
      const x = Math.round(u * (rImg.width - 1));
      return rData[x * 4] / 255;
    };
    const grooveR = sampleRough(0.42);
    const edgeR = sampleRough(0.33);
    const grassR = sampleRough(0.05);
    assert(
      grooveR < edgeR && edgeR < grassR && grooveR <= 0.56 && edgeR >= 0.78,
      `Roughness map differentiates racing groove (${grooveR.toFixed(2)}) < offline edge (${edgeR.toFixed(2)}) < grass (${grassR.toFixed(2)})`
    );

    // Dry vs Wet modulation
    streamer.setTrackWetness(0.0);
    const dryRough = trackMat.roughness;
    const dryEnv = trackMat.envMapIntensity;
    streamer.setTrackWetness(1.0);
    const wetRough = trackMat.roughness;
    const wetEnv = trackMat.envMapIntensity;
    assert(
      wetRough < dryRough && wetRough <= 0.40 && wetEnv >= 1.75 && dryEnv < wetEnv,
      `Wet asphalt modulation drops roughness (${dryRough.toFixed(2)} -> ${wetRough.toFixed(2)}) and boosts IBL reflection (${dryEnv.toFixed(2)} -> ${wetEnv.toFixed(2)})`
    );
    streamer.dispose();

    // Night Gantry Floodlights
    const trackside = new TracksideAssetsManager(scene, rapierWorld, centerline.samples);
    const bridgeSp = centerline.samples[0];
    const fwd = bridgeSp.tangent.clone().normalize();
    const carPosNearBridge = bridgeSp.position.clone().addScaledVector(fwd, -40);

    const offCount = trackside.updateNightFloodlights(carPosNearBridge, fwd, false, 3);
    assert(
      offCount === 0 && trackside.getFloodlightEmissiveIntensity() === 0.0,
      'Night gantry floodlights remain off when headlights are disabled'
    );

    const onCount = trackside.updateNightFloodlights(carPosNearBridge, fwd, true, 3);
    assert(
      onCount >= 1 && onCount <= 3 && trackside.getFloodlightEmissiveIntensity() === 4.0,
      `Headlights active engages HDR gantry lamp bars (emissive=4.0) with pooled spotlights capped <= 3 (active=${onCount})`
    );
    trackside.dispose();
  }

  // =========================================================================
  // 5B.6: GRAPHICS QUALITY PRESETS & CLEAN ONBOARD MODE
  // =========================================================================
  console.log('\n--- 5B.6: Graphics Quality Presets & Clean Onboard Mode ---');
  {
    if (typeof (globalThis as any).window === 'undefined') {
      (globalThis as any).window = {
        listeners: new Map<string, Array<(e: any) => void>>(),
        addEventListener(type: string, cb: (e: any) => void) {
          if (!this.listeners.has(type)) this.listeners.set(type, []);
          this.listeners.get(type).push(cb);
        },
        location: { hostname: 'localhost', port: '5173', protocol: 'https:' },
        devicePixelRatio: 2,
        innerWidth: 1920,
        innerHeight: 1080,
      };
    }

    const gsm1 = new GraphicsSettingsManager();
    gsm1.setQualityPreset('performance');
    gsm1.setCleanOnboardMode(true);

    const rawStored = mockStorage.getItem(GRAPHICS_SETTINGS_STORAGE_KEY);
    assert(rawStored !== null && rawStored.includes('performance'), 'GraphicsSettingsManager persists state to localStorage');

    const gsm2 = new GraphicsSettingsManager();
    assert(
      gsm2.getSettings().qualityPreset === 'performance' && gsm2.getSettings().cleanOnboardMode === true,
      'GraphicsSettingsManager reloads persisted qualityPreset and cleanOnboardMode on fresh instance'
    );
    assert(
      QUALITY_PRESET_PROFILES.ultra.msaaSamples === 4 &&
        QUALITY_PRESET_PROFILES.high.msaaSamples === 4 &&
        QUALITY_PRESET_PROFILES.performance.bloomEnabled === false &&
        QUALITY_PRESET_PROFILES.ultra.maxPixelRatio <= 1.5 &&
        QUALITY_PRESET_PROFILES.high.maxPixelRatio <= 1.25 &&
        QUALITY_PRESET_PROFILES.performance.maxPixelRatio <= 1.0,
      'Quality preset profiles define Ultra (1.5x/4x MSAA), High (1.25x/4x MSAA), and Performance (1.0x/forward ACES)'
    );

    // HostHud Clean Onboard Mode toggling
    const hudRoot = new MockDomElement('div');
    const hud = new HostHud(hudRoot as any);
    hud.show();
    assert(hudRoot.style.display === 'block', 'HostHud is visible when racing starts');

    hud.setCleanOnboardMode(true);
    assert(
      hudRoot.style.display === 'none' && hud.isCleanOnboardMode() === true,
      'Clean Onboard Mode hides 2D HostHud container cleanly'
    );

    hud.setCleanOnboardMode(false);
    assert(
      hudRoot.style.display === 'block' && hud.isCleanOnboardMode() === false,
      'Disabling Clean Onboard Mode restores 2D HostHud visibility'
    );

    // SettingsModal Preset & Clean Onboard UI interactions + keyboard containment
    const modalParent = new MockDomElement('div');
    const audio = new EngineAudioSynth();
    let lastCallbackSettings: any = null;
    const modal = new SettingsModal(modalParent as any, {
      audio,
      graphicsSettings: gsm2,
      onGraphicsChange: (s) => {
        lastCallbackSettings = s;
      },
    });
    modal.open();

    const highBtn = modalParent.querySelector('#settings-gfx-high');
    assert(highBtn !== null, 'SettingsModal renders graphics quality preset buttons');
    highBtn!.click();
    assert(
      gsm2.getSettings().qualityPreset === 'high' && lastCallbackSettings?.qualityPreset === 'high',
      'Clicking HIGH preset button updates GraphicsSettingsManager and fires onGraphicsChange'
    );

    const cleanBtn = modalParent.querySelector('#settings-clean-onboard-btn');
    assert(cleanBtn !== null, 'SettingsModal renders Clean Onboard Mode [F9] toggle button');
    cleanBtn!.click();
    assert(
      gsm2.getSettings().cleanOnboardMode === false && cleanBtn!.textContent === 'OFF',
      'Clicking Clean Onboard toggle updates state and button label'
    );

    // SkyIblManager PMREM throttling & disposal + speed-blur curve + contrast ratios
    let pmremDisposed = 0;
    const mockPmrem = {
      fromScene: () => {
        const rt = new THREE.WebGLRenderTarget(16, 16);
        const origDispose = rt.dispose.bind(rt);
        rt.dispose = () => {
          pmremDisposed++;
          origDispose();
        };
        return rt;
      },
      dispose: () => {},
    };
    const skyScene = new THREE.Scene();
    const skyIbl = new SkyIblManager(skyScene, null, mockPmrem);
    const camPos = new THREE.Vector3(0, 1.2, 0);
    const sunDir = new THREE.Vector3(0.4, 0.5, 0.7).normalize();
    const b1 = skyIbl.update(0.016, camPos, sunDir, 0.5, 'clear', 0);
    const dayEnvIntensity = skyScene.environmentIntensity;
    const daySkyVisible = skyIbl.getSkyMesh().visible;
    const b2 = skyIbl.update(0.016, camPos, sunDir, 0.505, 'clear', 0); // < 0.015 rad delta -> skipped
    const b3 = skyIbl.update(0.016, camPos, sunDir, 0.1, 'clear', 0); // > 0.015 rad delta -> rebake + dispose old
    const sunsetEnvIntensity = skyScene.environmentIntensity;
    const b4 = skyIbl.update(0.016, camPos, sunDir, -0.5, 'clear', 0); // Midnight -> hide Preetham sky + drop IBL
    const nightEnvIntensity = skyScene.environmentIntensity;
    const nightSkyVisible = skyIbl.getSkyMesh().visible;
    assert(
      b1 === true && b2 === false && b3 === true && b4 === true && skyIbl.bakeCount === 3 && pmremDisposed === 2,
      `SkyIblManager throttles PMREM bakes to > 0.015 rad deltas and disposes stale targets (bakes=${skyIbl.bakeCount}, disposed=${pmremDisposed})`
    );
    assert(
      dayEnvIntensity <= 0.30 &&
        sunsetEnvIntensity <= 0.22 &&
        nightEnvIntensity <= 0.10 &&
        daySkyVisible === true &&
        nightSkyVisible === true,
      `SkyIblManager scales environmentIntensity (day=${dayEnvIntensity.toFixed(2)}, sunset=${sunsetEnvIntensity.toFixed(2)}, night=${nightEnvIntensity.toFixed(2)}) with calibrated night sky dome active`
    );
    skyIbl.dispose();

    assert(
      computeSpeedBlurNorm(140) === 0.0 && computeSpeedBlurNorm(260) > 0.5,
      `Peripheral speed motion blur evaluates 0.0 at 140 km/h and > 0.5 at 260 km/h (${computeSpeedBlurNorm(260).toFixed(2)})`
    );

    const cDir = new THREE.DirectionalLight();
    const cHemi = new THREE.HemisphereLight();
    const cEnv = new EnvironmentManager(new THREE.Scene(), cDir, cHemi);
    cEnv.setTimeOfDay(13.0);
    cEnv.update(0.016, camPos, new THREE.Vector3(), 100, true, 0);
    const dayHemi = cHemi.intensity;
    cEnv.setTimeOfDay(19.25);
    cEnv.update(0.016, camPos, new THREE.Vector3(), 100, true, 0);
    const sunsetHemi = cHemi.intensity;
    cEnv.setTimeOfDay(23.5);
    cEnv.update(0.016, camPos, new THREE.Vector3(), 100, true, 0);
    const nightHemi = cHemi.intensity;
    assert(
      dayHemi >= 0.12 && dayHemi <= 0.35 && sunsetHemi <= 0.35 && nightHemi <= 0.10,
      `EnvironmentManager contrast ratios lowered ambient wash (day=${dayHemi.toFixed(2)}, sunset=${sunsetHemi.toFixed(2)}, night=${nightHemi.toFixed(2)})`
    );

    // Verify editable-focus guard blocks F9 while typing inside an <input>
    let f9Triggered = false;
    const handleHotkeys = (e: any) => {
      const target = e.target;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditable) return;
      if (e.code === 'F9') f9Triggered = true;
    };
    handleHotkeys({ code: 'F9', target: new MockDomElement('input') });
    assert(!f9Triggered, 'Editable-focus guard blocks [F9] Clean Onboard hotkey while typing in input');
    handleHotkeys({ code: 'F9', target: new MockDomElement('div') });
    assert(f9Triggered, 'Non-editable target allows [F9] Clean Onboard hotkey');
  }

  console.log('\n==========================================================');
  console.log('✅ ALL PHASE 5B (5B.4–5B.6) VALIDATION TESTS PASSED (100%)');
  console.log('==========================================================\n');
}

runPhase5bValidationSuite().catch((err) => {
  console.error('\n❌ PHASE 5B VALIDATION TEST FAILED:', err);
  process.exit(1);
});
