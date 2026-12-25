import * as THREE from 'three';
import type { RawCenterlineData } from '../../common/circuit-registry';

export interface TrackHologramPin {
  id: string;
  code: string;
  label?: string;
  isStartFinish?: boolean;
  priority: number;
  anchor: THREE.Vector3;
  pinTop: THREE.Vector3;
}

export interface TrackHologramAsset {
  circuitId: string;
  group: THREE.Group;
  pins: TrackHologramPin[];
  uniforms: {
    uTime: { value: number };
    uPulseEnabled: { value: number };
    uAccentColor: { value: THREE.Color };
  };
  dispose: () => void;
}

interface CuratedCalloutDef {
  t: number;
  code: string;
  label: string;
  priority?: number;
}

export const CURATED_TRACK_CALLOUTS: Record<string, readonly CuratedCalloutDef[]> = {
  yas_marina: [
    { t: 0.06, code: '01', label: 'TURN 1' },
    { t: 0.17, code: '05', label: 'HAIRPIN' },
    { t: 0.29, code: 'DRS 01', label: 'BACK STRAIGHT' },
    { t: 0.43, code: '06', label: 'CHICANE' },
    { t: 0.56, code: 'DRS 02', label: 'MARINA STRAIGHT' },
    { t: 0.67, code: '09', label: 'MARSA SWEEP' },
    { t: 0.78, code: '12', label: 'W HOTEL' },
    { t: 0.90, code: '16', label: 'FINAL CORNER' },
  ],
  nordschleife: [
    { t: 0.05, code: '01', label: 'HATZENBACH' },
    { t: 0.14, code: '03', label: 'FLUGPLATZ' },
    { t: 0.25, code: '06', label: 'FUCHSRÖHRE' },
    { t: 0.37, code: '09', label: 'ADENAUER FORST' },
    { t: 0.49, code: '12', label: 'BREIDSCHEID' },
    { t: 0.59, code: '15', label: 'KARUSSELL' },
    { t: 0.69, code: '18', label: 'HOHE ACHT' },
    { t: 0.79, code: '21', label: 'BRÜNNCHEN' },
    { t: 0.89, code: 'DRS', label: 'DÖTTINGER HÖHE' },
  ],
  '24h': [
    { t: 0.07, code: '01', label: 'MERCEDES ARENA' },
    { t: 0.19, code: '04', label: 'HATZENBACH' },
    { t: 0.30, code: '07', label: 'FLUGPLATZ' },
    { t: 0.42, code: '10', label: 'FUCHSRÖHRE' },
    { t: 0.55, code: '14', label: 'BREIDSCHEID' },
    { t: 0.66, code: '17', label: 'KARUSSELL' },
    { t: 0.77, code: '20', label: 'PFLANZGARTEN' },
    { t: 0.88, code: 'DRS', label: 'DÖTTINGER HÖHE' },
  ],
  gp_strecke: [
    { t: 0.09, code: '01', label: 'YOKOHAMA S' },
    { t: 0.22, code: '04', label: 'MERCEDES ARENA' },
    { t: 0.36, code: '06', label: 'FORD KURVE' },
    { t: 0.50, code: '07', label: 'DUNLOP KEHRE' },
    { t: 0.64, code: '09', label: 'SCHUMACHER S' },
    { t: 0.77, code: '11', label: 'BIT KURVE' },
    { t: 0.89, code: '13', label: 'NGK CHICANE' },
  ],
  proving_ground: [
    { t: 0.14, code: 'DRS 01', label: 'TIMING STRAIGHT' },
    { t: 0.32, code: '01', label: 'NORTH BOWL' },
    { t: 0.56, code: '02', label: 'SKIDPAD LOOP' },
    { t: 0.80, code: '03', label: 'SOUTH SWEEP' },
  ],
  spa_francorchamps: [
    { t: 0.05, code: '01', label: 'LA SOURCE' },
    { t: 0.14, code: '03', label: 'EAU ROUGE' },
    { t: 0.25, code: 'DRS 01', label: 'KEMMEL STRAIGHT' },
    { t: 0.36, code: '05', label: 'LES COMBES' },
    { t: 0.49, code: '10', label: 'POUHON' },
    { t: 0.64, code: '14', label: 'STAVELOT' },
    { t: 0.79, code: '17', label: 'BLANCHIMONT' },
    { t: 0.91, code: '19', label: 'BUS STOP' },
  ],
  monza: [
    { t: 0.11, code: '01', label: 'RETTIFILO' },
    { t: 0.26, code: '03', label: 'CURVA GRANDE' },
    { t: 0.39, code: '04', label: 'ROGGIA' },
    { t: 0.52, code: '06', label: 'LESMO 1' },
    { t: 0.65, code: '07', label: 'LESMO 2' },
    { t: 0.78, code: '08', label: 'ASCARI' },
    { t: 0.90, code: '11', label: 'PARABOLICA' },
  ],
  red_bull_ring: [
    { t: 0.08, code: '01', label: 'NIKI LAUDA' },
    { t: 0.29, code: '03', label: 'REMUS' },
    { t: 0.48, code: '04', label: 'SCHLOSSGOLD' },
    { t: 0.60, code: '06', label: 'RAUCH' },
    { t: 0.68, code: '07', label: 'WÜRTH' },
    { t: 0.84, code: '09', label: 'RINDT' },
    { t: 0.90, code: '10', label: 'RED BULL MOBILE' },
  ],
  le_mans: [
    { t: 0.08, code: '01', label: 'DUNLOP CURVE' },
    { t: 0.20, code: '06', label: 'TERTRE ROUGE' },
    { t: 0.34, code: '07', label: 'MULSANNE CHICANE 1' },
    { t: 0.48, code: '09', label: 'MULSANNE CHICANE 2' },
    { t: 0.61, code: '13', label: 'MULSANNE CORNER' },
    { t: 0.72, code: '16', label: 'ARNAGE' },
    { t: 0.83, code: '21', label: 'PORSCHE CURVES' },
    { t: 0.92, code: '29', label: 'FORD CHICANE' },
  ],
  imola: [
    { t: 0.11, code: '02', label: 'TAMBURELLO' },
    { t: 0.25, code: '05', label: 'VILLENEUVE' },
    { t: 0.38, code: '07', label: 'TOSA' },
    { t: 0.52, code: '09', label: 'PIRATELLA' },
    { t: 0.65, code: '11', label: 'ACQUE MINERALI' },
    { t: 0.78, code: '14', label: 'VARIANTE ALTA' },
    { t: 0.90, code: '17', label: 'RIVAZZA' },
  ],
  bathurst: [
    { t: 0.09, code: '01', label: 'HELL CORNER' },
    { t: 0.22, code: '02', label: 'GRIFFINS BEND' },
    { t: 0.35, code: '04', label: 'THE CUTTING' },
    { t: 0.48, code: '11', label: 'SKYLINE' },
    { t: 0.61, code: '16', label: 'FORRESTS ELBOW' },
    { t: 0.74, code: 'DRS', label: 'CONROD STRAIGHT' },
    { t: 0.88, code: '21', label: 'THE CHASE' },
  ],
  laguna_seca: [
    { t: 0.12, code: '02', label: 'ANDRETTI HAIRPIN' },
    { t: 0.27, code: '04', label: 'TURN 4' },
    { t: 0.43, code: '05', label: 'TURN 5' },
    { t: 0.58, code: '06', label: 'RAHAL STRAIGHT' },
    { t: 0.72, code: '08', label: 'CORKSCREW' },
    { t: 0.84, code: '09', label: 'RAINEY CURVE' },
    { t: 0.93, code: '11', label: 'TURN 11 HAIRPIN' },
  ],
  silverstone: [
    { t: 0.09, code: '01', label: 'ABBEY' },
    { t: 0.22, code: '03', label: 'VILLAGE' },
    { t: 0.36, code: '06', label: 'BROOKLANDS' },
    { t: 0.49, code: '09', label: 'COPSE' },
    { t: 0.62, code: '10', label: 'MAGGOTTS' },
    { t: 0.74, code: '13', label: 'BECKETTS' },
    { t: 0.86, code: '15', label: 'STOWE' },
    { t: 0.94, code: '16', label: 'CLUB' },
  ],
  barcelona: [
    { t: 0.11, code: '01', label: 'ELF CORNER' },
    { t: 0.25, code: '03', label: 'CURVA RENAULT' },
    { t: 0.41, code: '05', label: 'SEAT HAIRPIN' },
    { t: 0.56, code: '09', label: 'CAMPSA' },
    { t: 0.71, code: '10', label: 'LA CAIXA' },
    { t: 0.86, code: '13', label: 'FINAL SWEEPER' },
  ],
  paul_ricard: [
    { t: 0.11, code: '01', label: 'S DE LA VERRERIE' },
    { t: 0.27, code: '05', label: 'HOTEL' },
    { t: 0.43, code: '08', label: 'MISTRAL CHICANE' },
    { t: 0.59, code: '10', label: 'SIGNES' },
    { t: 0.74, code: '11', label: 'BEAUSSET' },
    { t: 0.89, code: '15', label: 'PONT' },
  ],
  brands_hatch: [
    { t: 0.12, code: '01', label: 'PADDOCK HILL' },
    { t: 0.28, code: '02', label: 'DRUIDS HAIRPIN' },
    { t: 0.44, code: '04', label: 'SURTEES' },
    { t: 0.60, code: '05', label: 'HAWTTHORN HILL' },
    { t: 0.76, code: '07', label: 'DINGLE DELL' },
    { t: 0.89, code: '09', label: 'CLEARWAYS' },
  ],
  watkins_glen: [
    { t: 0.11, code: '01', label: 'TURN 1' },
    { t: 0.25, code: '02', label: 'THE ESSES' },
    { t: 0.41, code: '05', label: 'INNER LOOP' },
    { t: 0.56, code: '06', label: 'OUTER LOOP' },
    { t: 0.72, code: '07', label: 'THE BOOT' },
    { t: 0.88, code: '10', label: 'FINAL CHUTE' },
  ],
  road_america: [
    { t: 0.10, code: '01', label: 'TURN 1' },
    { t: 0.24, code: '05', label: 'MORRAINE SWEEP' },
    { t: 0.40, code: '06', label: 'THE HURRY DOWNS' },
    { t: 0.55, code: '09', label: 'CAROUSEL' },
    { t: 0.70, code: '11', label: 'THE KINK' },
    { t: 0.83, code: '12', label: 'CANADA CORNER' },
    { t: 0.92, code: '14', label: 'BILSTEIN BRIDGE' },
  ],
  road_atlanta: [
    { t: 0.12, code: '01', label: 'TURN 1' },
    { t: 0.28, code: '03', label: 'THE ESSES' },
    { t: 0.45, code: '06', label: 'TURN 6' },
    { t: 0.61, code: '07', label: 'BACK STRAIGHT' },
    { t: 0.77, code: '10A', label: 'CHICANE' },
    { t: 0.90, code: '12', label: 'UNDER THE BRIDGE' },
  ],
  sebring: [
    { t: 0.10, code: '01', label: 'SUNRISE SLABS' },
    { t: 0.25, code: '03', label: 'CHICANE' },
    { t: 0.42, code: '07', label: 'HAIRPIN' },
    { t: 0.58, code: '10', label: 'CUNNINGHAM' },
    { t: 0.74, code: '15', label: 'ULMANN STRAIGHT' },
    { t: 0.89, code: '17', label: 'SUNSET BEND' },
  ],
  cota: [
    { t: 0.08, code: '01', label: 'BIG RED CLIMB' },
    { t: 0.22, code: '04', label: 'THE ESSES' },
    { t: 0.38, code: '11', label: 'HAIRPIN' },
    { t: 0.53, code: 'DRS', label: 'BACK STRAIGHT' },
    { t: 0.67, code: '12', label: 'STADIUM' },
    { t: 0.81, code: '17', label: 'TRIPLE APEX' },
    { t: 0.92, code: '20', label: 'FINAL LEFT' },
  ],
  interlagos: [
    { t: 0.09, code: '01', label: 'SENNA S' },
    { t: 0.24, code: '04', label: 'DESCIDA DO LAGO' },
    { t: 0.41, code: '06', label: 'FERRADURA' },
    { t: 0.57, code: '08', label: 'LARANJINHA' },
    { t: 0.73, code: '12', label: 'JUNCAO' },
    { t: 0.88, code: '14', label: 'SUBIDA DOS BOXES' },
  ],
  fuji: [
    { t: 0.146, code: '01', label: 'TGR CORNER' },
    { t: 0.269, code: '03', label: 'COCA-COLA' },
    { t: 0.355, code: '05', label: '100R' },
    { t: 0.423, code: '06', label: 'ADVAN HAIRPIN' },
    { t: 0.610, code: '10', label: 'DUNLOP CHICANE' },
    { t: 0.734, code: '13', label: 'NETZ' },
    { t: 0.799, code: '16', label: 'PANASONIC' },
  ],
  bahrain: [
    { t: 0.10, code: '01', label: 'MICHAEL SCHUMACHER' },
    { t: 0.24, code: '04', label: 'TURN 4' },
    { t: 0.40, code: '08', label: 'HAIRPIN' },
    { t: 0.54, code: '10', label: 'BLIND LOCKUP' },
    { t: 0.69, code: '11', label: 'DESERT SWEEP' },
    { t: 0.84, code: '14', label: 'FINAL HAIRPIN' },
  ],
  lusail: [
    { t: 0.12, code: '01', label: 'TURN 1' },
    { t: 0.28, code: '04', label: 'ESSES' },
    { t: 0.45, code: '07', label: 'TURN 7' },
    { t: 0.61, code: '10', label: 'LEFT HOOK' },
    { t: 0.76, code: '12', label: 'TRIPLE RIGHT' },
    { t: 0.90, code: '16', label: 'FINAL BEND' },
  ],
  daytona: [
    { t: 0.10, code: '01', label: 'INFIELD TURN 1' },
    { t: 0.25, code: '03', label: 'INTERNATIONAL HORSESHOE' },
    { t: 0.43, code: '05', label: 'WEST HORSESHOE' },
    { t: 0.61, code: '07', label: 'NASCAR BANKING 31°' },
    { t: 0.77, code: '09', label: 'LE MANS CHICANE' },
    { t: 0.91, code: '12', label: 'TRI-OVAL SPRINT' },
  ],
  suzuka: [
    { t: 0.10, code: '01', label: 'FIRST CURVE' },
    { t: 0.23, code: '04', label: 'THE ESSES' },
    { t: 0.37, code: '08', label: 'DEGNER' },
    { t: 0.51, code: '11', label: 'HAIRPIN' },
    { t: 0.67, code: '13', label: 'SPOON CURVE' },
    { t: 0.81, code: '15', label: '130R' },
    { t: 0.91, code: '16', label: 'CASIO TRIANGLE' },
  ],
  monaco: [
    { t: 0.08, code: '01', label: 'SAINTE DEVOTE' },
    { t: 0.20, code: '03', label: 'MASSENET' },
    { t: 0.33, code: '06', label: 'FAIRMONT HAIRPIN' },
    { t: 0.48, code: '08', label: 'PORTIER' },
    { t: 0.60, code: '09', label: 'TUNNEL' },
    { t: 0.72, code: '10', label: 'NOUVELLE CHICANE' },
    { t: 0.83, code: '15', label: 'SWIMMING POOL' },
    { t: 0.92, code: '18', label: 'RASCASSE' },
  ],
};

function resampleClosedLoop(rawPoints: number[][], targetCount: number): THREE.Vector3[] {
  const source = rawPoints
    .filter((p) => Array.isArray(p) && p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]))
    .map((p) => new THREE.Vector3(p[0], p[1], p[2]));

  if (source.length < 3) {
    return Array.from({ length: 64 }, (_, i) => {
      const a = (i / 64) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * 3.2, 0.34, Math.sin(a) * 2.1);
    });
  }

  // Light Taubin smoothing (4 passes) preserves tight hairpins while removing polyline jitter
  let curr = source;
  const n = curr.length;
  for (let pass = 0; pass < 4; pass++) {
    for (const factor of [0.38, -0.395]) {
      const next = new Array<THREE.Vector3>(n);
      for (let i = 0; i < n; i++) {
        const prev = curr[(i - 1 + n) % n];
        const pt = curr[i];
        const nxt = curr[(i + 1) % n];
        next[i] = new THREE.Vector3(
          pt.x + factor * (0.5 * (prev.x + nxt.x) - pt.x),
          pt.y + factor * (0.5 * (prev.y + nxt.y) - pt.y),
          pt.z + factor * (0.5 * (prev.z + nxt.z) - pt.z)
        );
      }
      curr = next;
    }
  }

  // Compute cumulative closed-loop arc lengths
  const cumLen = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const a = curr[i];
    const b = curr[(i + 1) % n];
    cumLen[i + 1] = cumLen[i] + a.distanceTo(b);
  }
  const totalLen = Math.max(cumLen[n], 1e-4);

  const out: THREE.Vector3[] = [];
  let segIdx = 0;
  for (let k = 0; k < targetCount; k++) {
    const s = (k / targetCount) * totalLen;
    while (segIdx < n - 1 && cumLen[segIdx + 1] < s) segIdx++;
    const segStart = cumLen[segIdx];
    const segEnd = cumLen[segIdx + 1];
    const span = Math.max(segEnd - segStart, 1e-6);
    const alpha = THREE.MathUtils.clamp((s - segStart) / span, 0, 1);
    const a = curr[segIdx];
    const b = curr[(segIdx + 1) % n];
    out.push(new THREE.Vector3().lerpVectors(a, b, alpha));
  }
  return out;
}

function buildSkirtGeometry(points: THREE.Vector3[]): THREE.BufferGeometry {
  const n = points.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const p = points[i % n];
    const u = i / n;
    const vIdx = i * 2;

    // Bottom vertex at y = 0
    positions[vIdx * 3 + 0] = p.x;
    positions[vIdx * 3 + 1] = 0.0;
    positions[vIdx * 3 + 2] = p.z;
    uvs[vIdx * 2 + 0] = u;
    uvs[vIdx * 2 + 1] = 0.0;

    // Top vertex along track elevation ribbon
    positions[(vIdx + 1) * 3 + 0] = p.x;
    positions[(vIdx + 1) * 3 + 1] = p.y;
    positions[(vIdx + 1) * 3 + 2] = p.z;
    uvs[(vIdx + 1) * 2 + 0] = u;
    uvs[(vIdx + 1) * 2 + 1] = 1.0;

    if (i < n) {
      const a = vIdx;
      const b = vIdx + 1;
      const c = vIdx + 2;
      const d = vIdx + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildFallbackCurvatureCallouts(points: THREE.Vector3[], targetCount: number): CuratedCalloutDef[] {
  const n = points.length;
  const scores: { idx: number; angle: number }[] = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 4 + n) % n];
    const curr = points[i];
    const next = points[(i + 4) % n];
    const v1 = new THREE.Vector2(curr.x - prev.x, curr.z - prev.z);
    const v2 = new THREE.Vector2(next.x - curr.x, next.z - curr.z);
    if (v1.lengthSq() < 1e-6 || v2.lengthSq() < 1e-6) continue;
    v1.normalize();
    v2.normalize();
    const angle = Math.acos(THREE.MathUtils.clamp(v1.dot(v2), -1, 1));
    scores.push({ idx: i, angle });
  }
  scores.sort((a, b) => b.angle - a.angle);

  const picked: number[] = [];
  const minBin = Math.max(8, Math.floor(n / (targetCount + 3)));
  for (const item of scores) {
    const t = item.idx / n;
    if (t < 0.05 || t > 0.94) continue;
    if (picked.some((p) => {
      const d = Math.abs(p - item.idx);
      return Math.min(d, n - d) < minBin;
    })) {
      continue;
    }
    picked.push(item.idx);
    if (picked.length >= targetCount) break;
  }
  picked.sort((a, b) => a - b);
  return picked.map((idx, i) => ({
    t: idx / n,
    code: String(i + 1).padStart(2, '0'),
    label: `TURN ${i + 1}`,
  }));
}

export function buildTrackHologramAsset(
  circuitId: string,
  rawData: RawCenterlineData,
  racingDirection: 1 | -1 = 1
): TrackHologramAsset {
  const sampleCount = rawData.total > 12000 ? 420 : 340;
  const rawSamples = resampleClosedLoop(rawData.points, sampleCount);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of rawSamples) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  const centerX = 0.5 * (minX + maxX);
  const centerZ = 0.5 * (minZ + maxZ);
  const halfExtentXZ = Math.max(0.5 * (maxX - minX), 0.5 * (maxZ - minZ), 1.0);
  const xzScale = 3.85 / halfExtentXZ;
  const elevationSpan = maxY - minY;
  const verticalRelief = elevationSpan > 2.0 ? THREE.MathUtils.clamp(elevationSpan * 0.0042, 0.14, 0.62) : 0.0;
  const baseHeight = 0.34;

  const normalizedPoints = rawSamples.map((p) => {
    const ny = elevationSpan > 1e-3 ? ((p.y - minY) / elevationSpan) * verticalRelief : 0;
    return new THREE.Vector3(
      (p.x - centerX) * xzScale,
      baseHeight + ny,
      (p.z - centerZ) * xzScale
    );
  });

  const floorPoints = normalizedPoints.map((p) => new THREE.Vector3(p.x, 0.008, p.z));
  const curveTop = new THREE.CatmullRomCurve3(normalizedPoints, true, 'catmullrom', 0.25);
  const curveFloor = new THREE.CatmullRomCurve3(floorPoints, true, 'catmullrom', 0.25);

  const uniforms = {
    uTime: { value: 0 },
    uPulseEnabled: { value: 1 },
    uAccentColor: { value: new THREE.Color('#d2ff00') },
    uDir: { value: racingDirection >= 0 ? 1.0 : -1.0 },
    uSecondaryPulse: { value: rawData.total > 8500 ? 1.0 : 0.0 },
  };

  const vertexShader = /* glsl */ `
    varying vec2 vUv;
    varying vec3 vNormalView;
    varying vec3 vViewPos;
    void main() {
      vUv = uv;
      vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
      vViewPos = -mvPos.xyz;
      vNormalView = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * mvPos;
    }
  `;

  const periodicPulseFn = /* glsl */ `
    float cometWave(float u, float headPos, float dir, float tailLen) {
      float ahead = mod((headPos - u) * dir + 1.0, 1.0);
      float head = exp(-pow(min(ahead, 1.0 - ahead) * 65.0, 2.0));
      float tail = smoothstep(tailLen, 0.0, ahead) * step(ahead, tailLen);
      return clamp(head * 1.35 + pow(tail, 2.0) * 0.85, 0.0, 1.4);
    }
  `;

  // 1. Extruded translucent skirt wall
  const skirtGeo = buildSkirtGeometry(normalizedPoints);
  const skirtMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulseEnabled;
      uniform vec3 uAccentColor;
      uniform float uDir;
      uniform float uSecondaryPulse;
      varying vec2 vUv;
      ${periodicPulseFn}
      void main() {
        float phase = fract(uTime * 0.145 * uDir);
        float pulse = uPulseEnabled * cometWave(vUv.x, phase, uDir, 0.20);
        if (uSecondaryPulse > 0.5 && uPulseEnabled > 0.5) {
          pulse = max(pulse, 0.7 * cometWave(vUv.x, fract(phase + 0.5), uDir, 0.16));
        }
        float vGrad = pow(vUv.y, 1.75);
        float topRim = smoothstep(0.90, 1.0, vUv.y);
        float verticalTicks = 0.85 + 0.15 * sin(vUv.x * 260.0);
        vec3 col = mix(uAccentColor * 0.42, uAccentColor, vUv.y * 0.72 + pulse * 0.45);
        col += vec3(0.95, 1.0, 0.72) * pulse * topRim * 0.65;
        float alpha = (0.045 + 0.24 * vGrad + 0.16 * pulse * vUv.y + 0.20 * topRim) * verticalTicks;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.88));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
  skirtMesh.name = 'TrackHologram_Skirt';

  // 2. Crisp glowing top ribbon core
  const coreGeo = new THREE.TubeGeometry(curveTop, sampleCount, 0.026, 8, true);
  const coreMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulseEnabled;
      uniform vec3 uAccentColor;
      uniform float uDir;
      uniform float uSecondaryPulse;
      varying vec2 vUv;
      ${periodicPulseFn}
      void main() {
        float phase = fract(uTime * 0.145 * uDir);
        float pulse = uPulseEnabled * cometWave(vUv.x, phase, uDir, 0.18);
        if (uSecondaryPulse > 0.5 && uPulseEnabled > 0.5) {
          pulse = max(pulse, 0.75 * cometWave(vUv.x, fract(phase + 0.5), uDir, 0.15));
        }
        vec3 hotWhite = vec3(0.98, 1.0, 0.84);
        vec3 baseLine = uAccentColor * 0.88;
        vec3 col = mix(baseLine, hotWhite, clamp(pulse * 0.9, 0.0, 1.0));
        gl_FragColor = vec4(col, 0.96);
      }
    `,
    transparent: true,
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.name = 'TrackHologram_Core';

  // 3. Outer additive neon halo
  const haloGeo = new THREE.TubeGeometry(curveTop, sampleCount, 0.09, 8, true);
  const haloMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulseEnabled;
      uniform vec3 uAccentColor;
      uniform float uDir;
      uniform float uSecondaryPulse;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      ${periodicPulseFn}
      void main() {
        float facing = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        float softEdge = pow(facing, 1.4);
        float phase = fract(uTime * 0.145 * uDir);
        float pulse = uPulseEnabled * cometWave(vUv.x, phase, uDir, 0.22);
        if (uSecondaryPulse > 0.5 && uPulseEnabled > 0.5) {
          pulse = max(pulse, 0.75 * cometWave(vUv.x, fract(phase + 0.5), uDir, 0.18));
        }
        vec3 col = mix(uAccentColor, vec3(0.95, 1.0, 0.65), clamp(pulse * 0.65, 0.0, 1.0));
        float alpha = softEdge * (0.14 + 0.42 * pulse);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.72));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.name = 'TrackHologram_Halo';

  // 4. Floor reflection echo along ground plane
  const echoGeo = new THREE.TubeGeometry(curveFloor, sampleCount, 0.075, 6, true);
  const echoMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulseEnabled;
      uniform vec3 uAccentColor;
      uniform float uDir;
      varying vec2 vUv;
      ${periodicPulseFn}
      void main() {
        float phase = fract(uTime * 0.145 * uDir);
        float pulse = uPulseEnabled * cometWave(vUv.x, phase, uDir, 0.20);
        float alpha = 0.065 + 0.16 * pulse;
        gl_FragColor = vec4(uAccentColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const echoMesh = new THREE.Mesh(echoGeo, echoMat);
  echoMesh.name = 'TrackHologram_FloorEcho';

  const group = new THREE.Group();
  group.name = `TrackHologram_${circuitId}`;
  group.add(echoMesh, skirtMesh, haloMesh, coreMesh);

  // Build callout pins
  const curated = CURATED_TRACK_CALLOUTS[circuitId];
  let defs: CuratedCalloutDef[];
  if (curated && curated.length >= 4) {
    defs = [...curated];
  } else if (rawData.segments && rawData.segments.length >= 6 && rawData.total > 0) {
    const step = Math.max(1, Math.floor(rawData.segments.length / 8));
    defs = [];
    for (let i = 1; i < rawData.segments.length && defs.length < 8; i += step) {
      const seg = rawData.segments[i];
      const t = THREE.MathUtils.clamp(seg.s / rawData.total, 0.05, 0.94);
      defs.push({
        t,
        code: String(defs.length + 1).padStart(2, '0'),
        label: seg.name.toUpperCase().slice(0, 18),
      });
    }
  } else {
    defs = buildFallbackCurvatureCallouts(normalizedPoints, 7);
  }

  const pins: TrackHologramPin[] = [];
  const pinDotGeo = new THREE.SphereGeometry(0.028, 10, 10);
  const sfDotMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const cornerDotMat = new THREE.MeshBasicMaterial({ color: 0xd2ff00 });

  const addPin = (id: string, code: string, t: number, priority: number, heightOffset: number, label?: string, isStartFinish = false) => {
    const wrappedT = ((t % 1) + 1) % 1;
    const idx = Math.min(normalizedPoints.length - 1, Math.floor(wrappedT * normalizedPoints.length));
    const anchor = normalizedPoints[idx].clone();
    const pinTop = anchor.clone().add(new THREE.Vector3(0, heightOffset, 0));

    const dot = new THREE.Mesh(pinDotGeo, isStartFinish ? sfDotMat : cornerDotMat);
    dot.position.copy(anchor);
    dot.name = `TrackPin_${id}`;
    group.add(dot);

    pins.push({
      id,
      code,
      label,
      isStartFinish,
      priority,
      anchor,
      pinTop,
    });
  };

  addPin(`${circuitId}_sf`, 'S/F', 0, 100, 0.52, 'START / FINISH', true);
  defs.forEach((def, index) => {
    const heightOffset = 0.36 + ((index % 3) * 0.13);
    addPin(
      `${circuitId}_c_${index}`,
      def.code,
      def.t,
      def.priority ?? (70 - (index % 4) * 5),
      heightOffset,
      def.label,
      false
    );
  });

  const dispose = () => {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        if (!disposedGeos.has(child.geometry)) {
          child.geometry.dispose();
          disposedGeos.add(child.geometry);
        }
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (!disposedMats.has(m)) {
            m.dispose();
            disposedMats.add(m);
          }
        }
      }
    });
  };

  return {
    circuitId,
    group,
    pins,
    uniforms,
    dispose,
  };
}
