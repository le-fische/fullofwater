import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { VehicleRegistry } from '../../src/common/vehicle-registry';
import { computePaintWrapBounds } from './build-spec-glb';

// Polyfill FileReader in Node for GLTFExporter binary output
if (typeof (globalThis as unknown as { FileReader?: unknown }).FileReader === 'undefined') {
  class NodeFileReader {
    public result: ArrayBuffer | string | null = null;
    public onloadend: (() => void) | null = null;
    public onload: (() => void) | null = null;
    public onerror: ((err: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob): void {
      blob.arrayBuffer().then((buf) => { this.result = buf; this.onload?.(); this.onloadend?.(); }).catch((e) => { this.onerror?.(e); this.onloadend?.(); });
    }
    readAsDataURL(blob: Blob): void {
      blob.arrayBuffer().then((buf) => { this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`; this.onload?.(); this.onloadend?.(); }).catch((e) => { this.onerror?.(e); this.onloadend?.(); });
    }
  }
  (globalThis as unknown as { FileReader: unknown }).FileReader = NodeFileReader;
}

interface CatalogFile {
  entries: {
    vehicleId: string;
    candidates: { uid: string; name: string; license: string; author: string; viewerUrl: string }[];
  }[];
}

function argVal(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

async function fetchSketchfabDownloadUrl(uid: string, token: string): Promise<string> {
  const res = await fetch(`https://api.sketchfab.com/v3/models/${uid}/download`, {
    headers: { Authorization: `Token ${token}`, 'User-Agent': 'FullOfWaterSim/1.0' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    throw new Error(`Sketchfab download API HTTP ${res.status} for uid=${uid}. Verify SKETCHFAB_TOKEN and model downloadable status.`);
  }
  const payload = (await res.json()) as { glb?: { url: string }; gltf?: { url: string } };
  const url = payload.glb?.url ?? payload.gltf?.url;
  if (!url) throw new Error(`No glb/gltf download URL returned for ${uid}`);
  return url;
}

async function loadGlbFromBuffer(buf: Buffer): Promise<THREE.Group> {
  const loader = new GLTFLoader();
  const ab = Uint8Array.from(buf).buffer;
  return new Promise<THREE.Group>((resolve, reject) => {
    loader.parse(ab, '', (gltf) => resolve(gltf.scene), (err) => reject(err));
  });
}

function ensureWheelAndLightHooks(root: THREE.Group, wheelbaseM: number, trackFrontM: number, trackRearM: number, rF: number, rR: number): void {
  // Normalize scale so bounding length approximates wheelbaseM * 1.65 (front/rear overhang included)
  root.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  rawBox.getSize(size);
  // If model faces X instead of Z, rotate 90 deg so longest horizontal axis lies on +Z
  if (size.x > size.z * 1.15) {
    root.rotation.y += Math.PI / 2;
    root.updateMatrixWorld(true);
    rawBox.setFromObject(root);
    rawBox.getSize(size);
  }
  const targetLen = wheelbaseM + 1.55;
  if (size.z > 0.1) {
    const scale = targetLen / size.z;
    root.scale.multiplyScalar(scale);
  }
  root.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(root);
  const center = new THREE.Vector3();
  scaledBox.getCenter(center);
  // Center X/Z and place tire bottoms cleanly at Y = 0
  root.position.set(-center.x, -scaledBox.min.y, -center.z);
  root.updateMatrixWorld(true);

  const names = new Set<string>();
  root.traverse((c) => names.add(c.name.toLowerCase()));

  // Collect meshes with world bounding boxes for paint tagging & spatial wheel-quadrant auto-clustering
  const allMeshes: Array<{ mesh: THREE.Mesh; box: THREE.Box3; center: THREE.Vector3; size: THREE.Vector3 }> = [];
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const box = new THREE.Box3().setFromObject(child);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    allMeshes.push({ mesh: child, box, center, size });
  });

  const maxWheelSpan = Math.max(rF, rR) * 2.4;
  const minTrackHalf = Math.min(trackFrontM, trackRearM) * 0.28;
  const frontAxleZ = wheelbaseM * 0.5;
  const rearAxleZ = -wheelbaseM * 0.5;
  const quadrantMeshes: Record<'FL' | 'FR' | 'RL' | 'RR', THREE.Mesh[]> = {
    FL: [],
    FR: [],
    RL: [],
    RR: [],
  };
  const wheelSet = new Set<THREE.Mesh>();

  for (const item of allMeshes) {
    const { mesh, center, size } = item;
    const n = mesh.name.toLowerCase();
    const isNameWheel = n.includes('wheel') || n.includes('tire') || n.includes('rim') || n.includes('tyre');
    const inWheelHeight = center.y < scaledBox.max.y * 0.52;
    const inTrackOut = Math.abs(center.x) > minTrackHalf;
    const nearFront = Math.abs(center.z - frontAxleZ) < rF * 1.45;
    const nearRear = Math.abs(center.z - rearAxleZ) < rR * 1.45;
    const isSmallEnough = Math.max(size.x, size.y, size.z) <= maxWheelSpan;

    if ((isNameWheel && isSmallEnough) || (inWheelHeight && inTrackOut && (nearFront || nearRear) && isSmallEnough)) {
      const isFront = center.z >= 0;
      const isLeft = center.x < 0;
      const key = isFront ? (isLeft ? 'FL' : 'FR') : isLeft ? 'RL' : 'RR';
      quadrantMeshes[key].push(mesh);
      wheelSet.add(mesh);
    }
  }

  // Tag paintable exterior meshes cleanly (including neutral artist mesh names when outside interior/glass/wheels)
  for (const item of allMeshes) {
    const child = item.mesh;
    if (wheelSet.has(child)) continue;
    const n = child.name.toLowerCase();
    const matName = Array.isArray(child.material) ? '' : (child.material?.name || '').toLowerCase();
    const isLargeBodyShell = Math.max(item.size.x, item.size.z) > wheelbaseM * 0.55;
    if (
      !n.includes('wheel') &&
      !n.includes('tire') &&
      !n.includes('rim') &&
      !n.includes('glass') &&
      !n.includes('window') &&
      !n.includes('brake') &&
      !n.includes('interior') &&
      !n.includes('cockpit') &&
      !n.includes('seat') &&
      (n.includes('body') || n.includes('shell') || n.includes('chassis') || matName.includes('body') || matName.includes('carpaint') || isLargeBodyShell)
    ) {
      if (!n.includes('paint')) child.name = `${child.name || 'body'}_chassis_paint`;
    }
  }

  // Ensure Wheel_Node_FL/FR/RL/RR + Spin_Node_* + lighting hooks exist for CarMeshRig contract
  if (!names.has('wheel_node_fl') || !names.has('wheel_node_fr')) {
    const dyn = new THREE.Group();
    dyn.name = 'Group_Dynamics';
    root.add(dyn);
    const corners: ['FL' | 'FR' | 'RL' | 'RR', number, number, number][] = [
      ['FL', -trackFrontM * 0.5, rF, frontAxleZ],
      ['FR', trackFrontM * 0.5, rF, frontAxleZ],
      ['RL', -trackRearM * 0.5, rR, rearAxleZ],
      ['RR', trackRearM * 0.5, rR, rearAxleZ],
    ];
    root.updateMatrixWorld(true);
    for (const [label, defX, defY, defZ] of corners) {
      const clustered = quadrantMeshes[label];
      let px = defX, py = defY, pz = defZ;
      if (clustered.length > 0) {
        const cBox = new THREE.Box3();
        for (const m of clustered) cBox.expandByObject(m);
        const cCenter = new THREE.Vector3();
        cBox.getCenter(cCenter);
        px = cCenter.x;
        py = cCenter.y;
        pz = cCenter.z;
      }
      const wn = new THREE.Group();
      wn.name = `Wheel_Node_${label}`;
      wn.position.set(px, py, pz);
      const sn = new THREE.Group();
      sn.name = `Spin_Node_${label}`;
      wn.add(sn);
      dyn.add(wn);
      wn.updateMatrixWorld(true);
      sn.updateMatrixWorld(true);

      if (clustered.length > 0) {
        for (const m of clustered) {
          sn.attach(m);
        }
      } else {
        const cal = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), new THREE.MeshStandardMaterial({ name: 'brake_caliper', visible: false }));
        cal.name = `caliper_${label.toLowerCase()}`;
        const rim = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.02), new THREE.MeshStandardMaterial({ name: 'wheel_rim', visible: false }));
        rim.name = `rim_${label.toLowerCase()}`;
        wn.add(cal);
        sn.add(rim);
      }
    }
  }
}

async function importVehicle(vehicleId: string, sourceGlbPath: string, credit?: { author: string; license: string; url: string }): Promise<void> {
  const entry = VehicleRegistry.getVehicle(vehicleId);
  const rawBuf = fs.readFileSync(sourceGlbPath);
  const loaded = await loadGlbFromBuffer(rawBuf);
  const wrapper = new THREE.Group();
  wrapper.name = `${vehicleId}_root`;
  wrapper.add(loaded);

  ensureWheelAndLightHooks(
    wrapper,
    entry.chassis.wheelbaseM,
    entry.chassis.trackFrontM,
    entry.chassis.trackRearM,
    entry.tires.front.radiusM,
    entry.tires.rear.radiusM
  );
  const wrapBounds = computePaintWrapBounds(wrapper);
  const exporter = new GLTFExporter();
  const outBuf = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(wrapper, (res) => resolve(res as ArrayBuffer), reject, { binary: true });
  });

  const outPath = path.resolve(process.cwd(), 'public', entry.modelPath.replace(/^\//, ''));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(outBuf));

  const attrPath = path.resolve('public/assets/cars/ATTRIBUTION.md');
  let attr = fs.readFileSync(attrPath, 'utf8');
  if (credit) {
    const row = `| \`${vehicleId}\` | \`${entry.modelPath.replace(/^\//, '')}\` | \`cc_glb\` | ${credit.license.toUpperCase()} | ${credit.author} (${credit.url}) |`;
    const rowRe = new RegExp(`^\\|\\s*\\\`${vehicleId}\\\`.*$`, 'm');
    attr = rowRe.test(attr) ? attr.replace(rowRe, row) : `${attr.trimEnd()}\n${row}\n`;
    fs.writeFileSync(attrPath, attr);
  }

  // Unlock vehicle in CAR_PRESENTATION once real GLB is imported
  const registryPath = path.resolve('src/common/content-registry.ts');
  let regText = fs.readFileSync(registryPath, 'utf8');
  const statusRe = new RegExp(`(${vehicleId}:\\s*\\{[^}]*status:\\s*')in-development(')`);
  if (statusRe.test(regText)) {
    regText = regText.replace(statusRe, '$1available$2');
    fs.writeFileSync(registryPath, regText);
  }

  console.log(`Imported ${vehicleId} -> ${outPath} (wrapBounds=${JSON.stringify(wrapBounds)})`);
}

async function main(): Promise<void> {
  const vehicleArg = argVal('--vehicle');
  const fromDir = argVal('--from-dir');
  const token = process.env.SKETCHFAB_TOKEN;
  const doAll = hasFlag('--all');

  const catalogPath = path.resolve('scripts/car-pipeline/sketchfab-catalog.json');
  const catalog: CatalogFile = fs.existsSync(catalogPath)
    ? (JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as CatalogFile)
    : { entries: [] };

  const targets = vehicleArg ? [vehicleArg] : doAll ? catalog.entries.map((e) => e.vehicleId) : [];
  if (targets.length === 0) {
    console.log('Usage:');
    console.log('  SKETCHFAB_TOKEN=<token> npx tsx scripts/car-pipeline/import-sketchfab-glb.ts --vehicle ferrari_296_gt3');
    console.log('  npx tsx scripts/car-pipeline/import-sketchfab-glb.ts --from-dir scratch/car-imports --all');
    return;
  }

  for (const id of targets) {
    const localFile = fromDir ? path.resolve(fromDir, `${id}.glb`) : null;
    if (localFile && fs.existsSync(localFile)) {
      await importVehicle(id, localFile);
      continue;
    }
    if (!token) {
      console.warn(`Skipping ${id}: no local ${id}.glb in --from-dir and SKETCHFAB_TOKEN is not set.`);
      continue;
    }
    const catEntry = catalog.entries.find((e) => e.vehicleId === id);
    const cand = catEntry?.candidates[0];
    if (!cand) {
      console.warn(`Skipping ${id}: no CC-BY/CC0 Sketchfab candidate found in sketchfab-catalog.json.`);
      continue;
    }
    const dlUrl = await fetchSketchfabDownloadUrl(cand.uid, token);
    const dlRes = await fetch(dlUrl, { signal: AbortSignal.timeout(60000) });
    if (!dlRes.ok) throw new Error(`Failed downloading GLB (${dlRes.status}) for ${id}`);
    const tmpDir = path.resolve('scratch/car-imports');
    fs.mkdirSync(tmpDir, { recursive: true });
    const dlPath = path.join(tmpDir, `${id}.glb`);
    fs.writeFileSync(dlPath, Buffer.from(await dlRes.arrayBuffer()));
    await importVehicle(id, dlPath, { author: cand.author, license: cand.license, url: cand.viewerUrl });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
