import { addWaterDetail } from './water';
import * as THREE from 'three';
import { isSpaSpecCircuit, usesDetailedSurface } from '../gameplay/nurburgring-ai';
import { spaPanel } from './spa-architecture';
import { SplinePoint } from '../streaming/centerline';
import { DemGrid, isInsidePolygon, sampleDem } from '../../common/circuit-registry';
import {
  CircuitFeatures,
  CircuitBridge,
} from '../../common/circuit-features';
import type { TracksideAssetsManager } from './trackside-assets';
import { mergeStaticGroupByMaterial } from './geometry-batching';

export interface CircuitArchitectureOptions {
  dem: DemGrid;
  features: CircuitFeatures;
  trackside?: TracksideAssetsManager;
  sampleGroundY?: (x: number, z: number, fallback: number) => number;
}

/**
 * Per-circuit authentic 3D architecture built directly from scanned aerial OSM features:
 * - Track-facing, lively grandstands grounded via deep hillside plinths
 * - Bright grounded pit garages & Mediterranean/urban buildings
 * - Illuminated road tunnels (e.g. Monaco Boulevard Louis II)
 * - Grounded overhead bridges & arches (Le Mans Dunlop Arch, Yas Marina W Hotel, Laguna Tire Bridge)
 * - Signature circuit landmarks (COTA Tower, Suzuka Ferris Wheel, Bahrain Sakhir Tower, etc.)
 * - Full / partial stadium night floodlight towers & LED arrays
 */
export class CircuitArchitecture {
  public group: THREE.Group;
  private materials: THREE.Material[] = [];
  private geometries: THREE.BufferGeometry[] = [];
  private textures: THREE.Texture[] = [];
  private suzukaWheelSpinner?: THREE.Group;
  private towerLedMat?: THREE.MeshStandardMaterial;
  private yasHotelGridMat?: THREE.MeshStandardMaterial;
  private tunnelStripMat?: THREE.MeshStandardMaterial;
  private daylightFillMats: { mat: THREE.MeshStandardMaterial; dayEmissive: number; nightEmissive: number }[] = [];
  public phase4Stats = {
    hasStartGantry: false,
    startLightPods: 0,
    endurancePitBays: 0,
    marshalPanelCount: 0,
    hasStreamCulvert: false,
    trussBridgeCount: 0,
    grandstandCount: 0,
  };
  public phase5LodStats: {
    grandstandLodTiers: number;
    treeLodTiers: number;
    grandstandLodSpecs: Array<{ label: string; style: string; lodRangesM: [number, number, number] }>;
  } = {
    grandstandLodTiers: 0,
    treeLodTiers: 0,
    grandstandLodSpecs: [],
  };

  constructor(samples: SplinePoint[], options: CircuitArchitectureOptions) {
    this.group = new THREE.Group();
    this.group.name = `${options.features.circuitId}_Architecture`;

    if (!samples || samples.length === 0) return;

    const { dem, features, trackside } = options;
    const sampleGround = options.sampleGroundY ?? ((x: number, z: number, fb: number) => sampleDem(dem, x, z, fb));

    this.buildGrandstands(samples, sampleGround, features);
    this.buildInstancedBuildings(samples, sampleGround, features);
    this.buildTunnels(samples, features, trackside);
    this.buildBridges(samples, features, trackside);
    this.buildStartLightGantry(samples, features, trackside);
    this.buildEndurancePitComplex(samples, sampleGround, features);
    this.buildMarshalLightPanels(samples, sampleGround, features);
    this.buildKmMarkers(samples, sampleGround, features);
    this.buildStreamCulvert(samples, sampleGround, features);
    this.buildLandmarks(samples, sampleGround, features);
    this.buildStadiumFloodlightTowers(samples, sampleGround, features, trackside);

    if (
      features.circuitId === 'spa_francorchamps' ||
      features.circuitId === 'monza' ||
      features.circuitId === 'red_bull_ring' ||
      features.circuitId === 'gp_strecke' ||
      features.circuitId === 'nordschleife' ||
      features.circuitId === '24h'
    ) {
      this.phase5LodStats = {
        grandstandLodTiers: 3,
        treeLodTiers: 3,
        grandstandLodSpecs: features.grandstands.map((gs) => ({
          label: gs.label ?? 'Grandstand',
          style: gs.style ?? 'standard',
          lodRangesM: [220, 600, 5500],
        })),
      };
    }

    const skip = new Set<THREE.Object3D>();
    if (this.suzukaWheelSpinner) {
      this.geometries.push(
        ...mergeStaticGroupByMaterial(this.suzukaWheelSpinner, {
          namePrefix: 'Suzuka_Wheel_Merged',
        })
      );
      skip.add(this.suzukaWheelSpinner);
    }
    this.geometries.push(
      ...mergeStaticGroupByMaterial(this.group, {
        skip,
        namePrefix: `${options.features.circuitId}_Arch_Merged`,
        batchCells: usesDetailedSurface(options.features.circuitId),
      })
    );
    const acArchTag =
      features.circuitId === 'spa_francorchamps'
        ? '1WALL_SPA_ARCH_'
        : features.circuitId === 'monza'
          ? '1WALL_MONZA_ARCH_'
          : features.circuitId === 'red_bull_ring'
            ? '1WALL_RBR_ARCH_'
            : features.circuitId === 'gp_strecke' ||
                features.circuitId === 'nordschleife' ||
                features.circuitId === '24h'
              ? '1WALL_NURB_ARCH_'
              : null;
    if (acArchTag) {
      this.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && !obj.userData.acCollisionName) {
          obj.userData.acCollisionName = `${acArchTag}${obj.name || 'PART'}`;
        }
      });
    }
  }

  private sampleAtDist(samples: SplinePoint[], targetDist: number): SplinePoint | null {
    if (!samples.length) return null;
    const total = samples[samples.length - 1].distance || 1;
    const wrapped = ((targetDist % total) + total) % total;
    let best = samples[0];
    let bestDiff = Infinity;
    for (const sp of samples) {
      const d = Math.abs(sp.distance - wrapped);
      if (d < bestDiff) {
        bestDiff = d;
        best = sp;
      }
    }
    return best;
  }

  private nearestTrackSample(x: number, z: number, samples: SplinePoint[]): { sample: SplinePoint; distSq: number } {
    let minD2 = Infinity;
    let best = samples[0];
    for (let i = 0; i < samples.length; i += 2) {
      const dx = x - samples[i].position.x;
      const dz = z - samples[i].position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD2) {
        minD2 = d2;
        best = samples[i];
      }
    }
    return { sample: best, distSq: minD2 };
  }

  private minDistSqToTrack(x: number, z: number, samples: SplinePoint[]): number {
    return this.nearestTrackSample(x, z, samples).distSq;
  }

  private isFootprintClearOfRoadways(
    cx: number,
    cz: number,
    widthM: number,
    lengthM: number,
    yawRad: number,
    samples: SplinePoint[],
    features: CircuitFeatures,
    minTrackClearM: number,
    minPitMarginM: number
  ): boolean {
    const cy = Math.cos(yawRad);
    const sy = Math.sin(yawRad);
    const hw = widthM * 0.5;
    const hl = lengthM * 0.5;
    const pitNodes = features.pitLane?.roadwayPoints;
    const minTrkSq = minTrackClearM * minTrackClearM;
    for (const fx of [-hw, 0, hw]) {
      for (const fz of [-hl, -hl * 0.5, 0, hl * 0.5, hl]) {
        const wx = cx + fx * cy + fz * sy;
        const wz = cz - fx * sy + fz * cy;
        if (this.minDistSqToTrack(wx, wz, samples) < minTrkSq) {
          return false;
        }
        if (pitNodes) {
          for (let p = 0; p < pitNodes.length; p++) {
            const wp = pitNodes[p];
            const minClear = wp.widthM * 0.5 + minPitMarginM;
            const dx = wx - wp.x;
            const dz = wz - wp.z;
            if (dx * dx + dz * dz < minClear * minClear) {
              return false;
            }
          }
        }
      }
    }
    return true;
  }

  private sampleFootprintRangeY(
    cx: number,
    cz: number,
    halfX: number,
    halfZ: number,
    yawRad: number,
    fallback: number,
    sampleGround: (x: number, z: number, fb: number) => number
  ): { minY: number; maxY: number } {
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    let minY = Infinity;
    let maxY = -Infinity;
    const offsets: [number, number][] = [
      [0, 0],
      [-halfX, -halfZ],
      [halfX, -halfZ],
      [-halfX, halfZ],
      [halfX, halfZ],
    ];
    for (const [lx, lz] of offsets) {
      const wx = cx + lx * cosY + lz * sinY;
      const wz = cz - lx * sinY + lz * cosY;
      const gy = sampleGround(wx, wz, fallback);
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
    }
    return { minY, maxY };
  }

  private createCrowdTexture(primaryHex: string, secondaryHex: string): THREE.Texture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#dce3ec';
    ctx.fillRect(0, 0, 256, 128);

    const palette = [primaryHex, secondaryHex, '#f8fafc', '#fbbf24', '#38bdf8', '#f87171', '#a3e635'];
    for (let row = 0; row < 16; row++) {
      ctx.fillStyle = row % 2 === 0 ? primaryHex : secondaryHex;
      ctx.globalAlpha = 0.35;
      ctx.fillRect(0, row * 8, 256, 7);
      ctx.globalAlpha = 0.95;
      for (let col = 0; col < 64; col++) {
        // Vertical concrete stair aisles every 16 seats
        if (col % 16 === 0) {
          ctx.fillStyle = '#f1f5f9';
          ctx.fillRect(col * 4, row * 8, 4, 8);
          continue;
        }
        const hash = Math.abs(Math.sin(row * 17.3 + col * 31.7) * 43758.5);
        if ((hash % 1) < 0.78) {
          ctx.fillStyle = palette[Math.floor((hash * 7) % palette.length)];
          ctx.fillRect(col * 4 + 0.5, row * 8 + 1.5, 3, 5);
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 1);
    this.textures.push(tex);
    return tex;
  }

  private createBuildingFacadeTexture(isHarbor: boolean): THREE.Texture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = isHarbor ? '#ebe3d5' : '#dce3ec';
    ctx.fillRect(0, 0, 256, 256);

    const floors = 4;
    const floorH = 256 / floors;
    for (let f = 0; f < floors; f++) {
      const fy = f * floorH;
      // Floor slab ledge
      ctx.fillStyle = isHarbor ? '#d6cbb8' : '#cbd5e1';
      ctx.fillRect(0, fy, 256, 8);

      // Glass window bands with subtle warm/cool pane variation
      const winY = fy + 16;
      const winH = floorH - 28;
      for (let c = 0; c < 8; c++) {
        const wx = c * 32 + 5;
        const hash = Math.abs(Math.sin(f * 13.7 + c * 29.3) * 19453.1) % 1;
        if (hash < 0.28) {
          ctx.fillStyle = '#475569';
        } else if (hash < 0.65) {
          ctx.fillStyle = '#334155';
        } else {
          ctx.fillStyle = '#52657a';
        }
        ctx.fillRect(wx, winY, 22, winH);
        // Subtle window sill & sky reflection strip
        ctx.fillStyle = 'rgba(226, 232, 240, 0.35)';
        ctx.fillRect(wx + 2, winY + 2, 18, 4);
      }

      // Vertical concrete piers
      ctx.fillStyle = isHarbor ? '#e5dccb' : '#e2e8f0';
      for (let c = 0; c < 8; c++) {
        ctx.fillRect(c * 32, fy + 8, 5, floorH - 8);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    this.textures.push(tex);
    return tex;
  }

  private buildGrandstands(
    samples: SplinePoint[],
    sampleGround: (x: number, z: number, fb: number) => number,
    features: CircuitFeatures
  ): void {
    if (!features.grandstands.length) return;

    const isFullNight = features.nightLighting === 'full';
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0xb8c4d0,
      roughness: 0.90,
      metalness: 0.02,
      envMapIntensity: 0.05,
      emissive: 0x94a3b8,
      emissiveIntensity: 0.34,
    });
    const backWallMat = new THREE.MeshStandardMaterial({
      color: 0xdbe4ee,
      roughness: 0.86,
      metalness: 0.02,
      envMapIntensity: 0.06,
      emissive: 0xb0becd,
      emissiveIntensity: 0.30,
    });
    const crowdTex = this.createCrowdTexture(features.kerbPalette.primaryHex, features.kerbPalette.secondaryHex);
    const crowdMat = new THREE.MeshStandardMaterial({
      ...(crowdTex ? { map: crowdTex, emissiveMap: crowdTex } : {}),
      color: crowdTex ? 0xffffff : 0xd4d4d8,
      roughness: 0.84,
      metalness: 0.0,
      envMapIntensity: 0.04,
      emissive: crowdTex ? 0xffffff : 0xcbd5e1,
      emissiveIntensity: 0.44,
    });
    // One cutout atlas shared by every Spa terrace. Separate heads above
    // each riser give the crowd a silhouette against the sky.
    let spectators: THREE.MeshBasicMaterial | undefined;
    if (isSpaSpecCircuit(features.circuitId) && typeof document!=='undefined') {
      const canvas=document.createElement('canvas');
      canvas.width=1024;
      canvas.height=32;
      const ctx=canvas.getContext('2d')!;
      const shirts=['#243241','#657587','#951d25','#e7c04b','#d4d2c8','#43454a','#246099','#dd6022'];
      for(let i=0;i<64;i++) {
        const seed=Math.abs(Math.sin(i*91.47)*18743);
        if(seed%1<.12) continue;
        const x=i*16+8, y=5+Math.floor(seed%7);
        ctx.fillStyle=shirts[Math.floor(seed*17)%shirts.length];
        ctx.fillRect(x-6,y+5,12,24);
        ctx.fillStyle=['#825136','#d0a07a','#e9bf98'][Math.floor(seed*5)%3];
        ctx.beginPath();
        ctx.arc(x,y+2,3.6,0,Math.PI*2);
        ctx.fill();
        ctx.fillStyle=seed%1>.72?'#d4d4dc':'#362b25';
        ctx.fillRect(x-4,y-2,8,3);
      }
      const atlas=new THREE.CanvasTexture(canvas);
      atlas.colorSpace=THREE.SRGBColorSpace;
      atlas.wrapS=THREE.RepeatWrapping;
      this.textures.push(atlas);
      spectators=new THREE.MeshBasicMaterial({map:atlas,alphaTest:.35,side:THREE.DoubleSide});
      this.materials.push(spectators);
    }
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.78,
      metalness: 0.08,
      envMapIntensity: 0.08,
      emissive: 0x94a3b8,
      emissiveIntensity: 0.25,
    });
    const spa=isSpaSpecCircuit(features.circuitId);
    const banner=spa ? spaPanel('banner',this.textures,features.circuitId) : null;
    const signage=banner ? new THREE.MeshBasicMaterial({map:banner}) : null;
    if(signage) this.materials.push(signage);
    const fasciaMat = new THREE.MeshStandardMaterial({
      color: features.kerbPalette.primaryHex,
      roughness: 0.82,
      metalness: 0.04,
      envMapIntensity: 0.05,
      emissive: features.kerbPalette.primaryHex,
      emissiveIntensity: 0.32,
    });
    this.daylightFillMats.push(
      { mat: concreteMat, dayEmissive: 0.34, nightEmissive: isFullNight ? 0.16 : 0.06 },
      { mat: backWallMat, dayEmissive: 0.30, nightEmissive: isFullNight ? 0.14 : 0.05 },
      { mat: crowdMat, dayEmissive: 0.44, nightEmissive: isFullNight ? 0.30 : 0.14 },
      { mat: roofMat, dayEmissive: 0.25, nightEmissive: isFullNight ? 0.12 : 0.05 },
      { mat: fasciaMat, dayEmissive: 0.32, nightEmissive: isFullNight ? 0.18 : 0.08 }
    );
    this.materials.push(concreteMat, backWallMat, crowdMat, roofMat, fasciaMat);

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const pillarGeo = new THREE.CylinderGeometry(0.24, 0.28, 1, 8);
    const aisleMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.88,
      metalness: 0.04,
      envMapIntensity: 0.04,
      name: 'Grandstand_Aisles',
    });
    const balustradeMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.35,
      envMapIntensity: 0.08,
      name: 'Grandstand_Balustrade',
    });
    const trussMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.65,
      metalness: 0.42,
      envMapIntensity: 0.08,
      name: 'Grandstand_Trusses',
    });
    this.materials.push(aisleMat, balustradeMat, trussMat);
    this.geometries.push(boxGeo, pillarGeo);

    for (const gs of features.grandstands) {
      const { sample: nearTrack, distSq } = this.nearestTrackSample(gs.x, gs.z, samples);
      if (distSq < 13.0 * 13.0) continue;

      let yaw = gs.yawRad;
      let lengthM = gs.lengthM;
      let widthM = gs.widthM;

      // Guarantee long seating axis runs alongside track and open front (-X) faces track center
      const toX = nearTrack.position.x - gs.x;
      const toZ = nearTrack.position.z - gs.z;
      const frontX = -Math.cos(yaw);
      const frontZ = Math.sin(yaw);
      const sideZ_X = Math.sin(yaw);
      const sideZ_Z = Math.cos(yaw);
      if (Math.abs(sideZ_X * toX + sideZ_Z * toZ) > Math.abs(frontX * toX + frontZ * toZ) * 1.15) {
        yaw += Math.PI * 0.5;
        const tmp = lengthM;
        lengthM = widthM;
        widthM = tmp;
      }
      // Flip 180° if local -X front points away from the track
      const updatedFrontX = -Math.cos(yaw);
      const updatedFrontZ = Math.sin(yaw);
      if (updatedFrontX * toX + updatedFrontZ * toZ < 0) {
        yaw += Math.PI;
      }

      const { minY, maxY } = this.sampleFootprintRangeY(
        gs.x,
        gs.z,
        widthM * 0.48,
        lengthM * 0.48,
        yaw,
        nearTrack.position.y,
        sampleGround
      );
      if (
        !this.isFootprintClearOfRoadways(
          gs.x,
          gs.z,
          widthM * 1.04,
          lengthM,
          yaw,
          samples,
          features,
          12.5,
          4.5
        )
      ) {
        continue;
      }

      const deckBaseY = Math.max(maxY - 0.1, nearTrack.position.y - 1.5);
      const plinthDepth = Math.max(4.0, deckBaseY - minY + 9.0);
      const style = gs.style ?? (gs.heightM >= 7.5 ? 'cantilever_modern' : 'standard');

      const g = new THREE.Group();
      g.name = `Grandstand_${style}`;
      g.position.set(gs.x, deckBaseY, gs.z);
      g.rotation.y = yaw;

      // Solid concrete retaining plinth down to -9m below lowest corner (eliminates air gaps on hillsides)
      const plinth = new THREE.Mesh(boxGeo, concreteMat);
      plinth.scale.set(widthM * 1.02, plinthDepth, lengthM * 1.01);
      plinth.position.set(0, -plinthDepth * 0.5, 0);
      g.add(plinth);

      // Sloped seating bowl facing local -X toward track
      const tiers = Math.max(4, Math.min(10, gs.tiers || 6));
      const tierH = gs.heightM / tiers;
      const tierW = widthM / tiers;
      for (let t = 0; t < tiers; t++) {
        const h = (t + 1) * tierH;
        const xOff = (t - (tiers - 1) * 0.5) * tierW;
        const riserH = Math.max(0.2, h - tierH * 0.24);
        const riser = new THREE.Mesh(boxGeo, concreteMat);
        riser.scale.set(tierW * 1.01, riserH, lengthM * 0.99);
        riser.position.set(xOff, riserH * 0.5, 0);
        g.add(riser);

        const step = new THREE.Mesh(boxGeo, crowdMat);
        step.scale.set(tierW * 0.96, tierH * 0.38, lengthM * 0.98);
        step.position.set(xOff, h - tierH * 0.22, 0);
        g.add(step);
        if(spectators) {
          const row=new THREE.PlaneGeometry(lengthM*.97,1.1);
          const uv=row.attributes.uv;
          for(let v=0;v<uv.count;v++) uv.setX(v,uv.getX(v)*lengthM/39+t*.317);
          const fans=new THREE.Mesh(row,spectators);
          fans.rotation.y=-Math.PI/2;
          fans.position.set(xOff,h+.49,0);
          g.add(fans);
        }
      }

      // Stepped vertical concourse stair aisles every ~18m along length
      const aisleCount = Math.max(2, Math.floor(lengthM / 18));
      for (let a = 1; a <= aisleCount; a++) {
        const zAisle = -lengthM * 0.46 + (a / (aisleCount + 1)) * (lengthM * 0.92);
        const stair = new THREE.Mesh(boxGeo, aisleMat);
        const slopeLen = Math.hypot(widthM * 0.96, gs.heightM * 0.92);
        stair.scale.set(slopeLen, 0.22, 1.35);
        stair.position.set(0, gs.heightM * 0.5 + 0.08, zAisle);
        stair.rotation.z = Math.atan2(gs.heightM * 0.92, widthM * 0.96);
        g.add(stair);
      }

      // Front trackside concrete lip + safety balustrade rail
      const frontLip = new THREE.Mesh(boxGeo, concreteMat);
      frontLip.scale.set(0.45, 1.1, lengthM * 1.01);
      frontLip.position.set(-widthM * 0.5 + 0.15, 0.55, 0);
      g.add(frontLip);

      const frontRail = new THREE.Mesh(boxGeo, balustradeMat);
      frontRail.scale.set(0.12, 0.72, lengthM * 1.01);
      frontRail.position.set(-widthM * 0.5 + 0.15, 1.38, 0);
      g.add(frontRail);

      if (style === 'tiered_terrace') {
        // Open-air banked spectator terrace with upper walkway rail
        const topWall = new THREE.Mesh(boxGeo, concreteMat);
        topWall.scale.set(0.5, 1.4, lengthM);
        topWall.position.set(widthM * 0.48, gs.heightM + 0.65, 0);
        g.add(topWall);
      } else {
        // Back wall cladding (plus upper hospitality ribbon on modern cantilevers)
        const backWall = new THREE.Mesh(boxGeo, backWallMat);
        backWall.scale.set(0.55, gs.heightM + 2.2, lengthM);
        backWall.position.set(widthM * 0.48, (gs.heightM + 2.2) * 0.5, 0);
        g.add(backWall);

        if (style === 'cantilever_modern') {
          const isRaidillonStand = (gs.label || '').toLowerCase().includes('raidillon');
          const suiteBand = new THREE.Mesh(boxGeo, balustradeMat);
          suiteBand.scale.set(isRaidillonStand ? 2.1 : 1.6, isRaidillonStand ? 2.05 : 1.65, lengthM * 0.96);
          suiteBand.position.set(widthM * (isRaidillonStand ? 0.34 : 0.36), gs.heightM + 1.05, 0);
          g.add(suiteBand);

          if (isRaidillonStand) {
            // Distinctive 2022+ Raidillon cantilevered steel V-struts supporting the roof & VIP accent strip
            const vStrutCount = Math.max(4, Math.floor(lengthM / 16) + 1);
            for (let v = 0; v < vStrutCount; v++) {
              const lz = -lengthM * 0.45 + (v / Math.max(1, vStrutCount - 1)) * (lengthM * 0.90);
              for (const tilt of [-0.36, 0.36]) {
                const strut = new THREE.Mesh(boxGeo, trussMat);
                strut.scale.set(0.32, 3.8, 0.32);
                strut.position.set(widthM * 0.24, gs.heightM + 1.25, lz + tilt * 1.4);
                strut.rotation.x = tilt;
                g.add(strut);
              }
            }
            const goldAccent = new THREE.Mesh(boxGeo, roofMat);
            goldAccent.scale.set(0.24, 0.36, lengthM * 1.02);
            goldAccent.position.set(-widthM * 0.525, gs.heightM + 1.55, 0);
            g.add(goldAccent);
          }
        }

        // Flush canopy roof + structural cantilever trusses (no front overhang into pit lanes or track runoffs)
        const roofTilt = style === 'historic_covered' ? -0.10 : -0.05;
        const roof = new THREE.Mesh(boxGeo, roofMat);
        roof.castShadow=isSpaSpecCircuit(features.circuitId);
        roof.scale.set(widthM * 1.04, 0.38, lengthM * 1.02);
        roof.position.set(-widthM * 0.01, gs.heightM + 2.65, 0);
        roof.rotation.z = roofTilt;
        g.add(roof);

        const trussCount = Math.max(3, Math.floor(lengthM / 14) + 1);
        for (let r = 0; r < trussCount; r++) {
          const lz = -lengthM * 0.47 + (r / Math.max(1, trussCount - 1)) * (lengthM * 0.94);
          const rib = new THREE.Mesh(boxGeo, trussMat);
          rib.scale.set(widthM * 1.02, 0.32, 0.36);
          rib.position.set(-widthM * 0.01, gs.heightM + 2.42, lz);
          rib.rotation.z = roofTilt;
          g.add(rib);
          if(spa) {
            const brace=new THREE.Mesh(boxGeo,trussMat);
            brace.scale.set(widthM*.72,.16,.18);
            brace.position.set(widthM*.08,gs.heightM+1.39,lz);
            brace.rotation.z=-Math.atan2(1.86,widthM*.72);
            g.add(brace);
          }

          const post = new THREE.Mesh(pillarGeo, backWallMat);
          post.scale.set(1.1, gs.heightM + 2.8, 1.1);
          post.position.set(widthM * 0.46, (gs.heightM + 2.8) * 0.5, lz);
          g.add(post);
        }

        const fascia = new THREE.Mesh(boxGeo, fasciaMat);
        fascia.scale.set(0.28, 0.78, lengthM * 1.02);
        fascia.position.set(-widthM * 0.53, gs.heightM + (style === 'historic_covered' ? 1.85 : 2.15), 0);
        g.add(fascia);
        if(signage) {
          const panel=new THREE.PlaneGeometry(lengthM*.98,1.04);
          const uv=panel.attributes.uv;
          const repeats=Math.max(1,Math.round(lengthM/22));
          for(let v=0;v<uv.count;v++) uv.setX(v,uv.getX(v)*repeats);
          const sign=new THREE.Mesh(panel,signage);
          sign.rotation.y=-Math.PI/2;
          sign.position.copy(fascia.position);
          sign.position.x-=.152;
          g.add(sign);
        }
      }

      this.group.add(g);
      this.phase4Stats.grandstandCount++;
    }
  }

  private buildInstancedBuildings(
    samples: SplinePoint[],
    sampleGround: (x: number, z: number, fb: number) => number,
    features: CircuitFeatures
  ): void {
    const valid = features.buildings.filter((b) =>
      this.isFootprintClearOfRoadways(
        b.x,
        b.z,
        b.widthM,
        b.lengthM,
        b.yawRad,
        samples,
        features,
        14.5,
        5.0
      )
    );
    if (!valid.length) return;

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    this.geometries.push(unitBox);

    const isHarbor = features.circuitId === 'monaco';
    const isFullNight = features.nightLighting === 'full';
    const spa=features.circuitId==='spa_francorchamps';
    const facadeTex = this.createBuildingFacadeTexture(isHarbor);
    const wallMat = new THREE.MeshStandardMaterial({
      ...(facadeTex ? { map: facadeTex, emissiveMap: facadeTex } : {}),
      color: isHarbor ? 0xf5ede0 : 0xe2e8f0,
      roughness: 0.80,
      metalness: 0.06,
      emissive: isHarbor ? 0xe7dfd2 : 0xc8d2de,
      emissiveIntensity: 0.36,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      color: isHarbor ? 0xc2410c : 0x475569,
      roughness: 0.78,
      metalness: 0.15,
      emissive: isHarbor ? 0x7c2d12 : 0x334155,
      emissiveIntensity: 0.22,
    });
    this.daylightFillMats.push(
      { mat: wallMat, dayEmissive: 0.36, nightEmissive: isFullNight ? 0.22 : 0.10 },
      { mat: roofMat, dayEmissive: 0.22, nightEmissive: 0.05 }
    );
    this.materials.push(wallMat, roofMat);

    // Keep windows in metre-scale bays above ground even on steep sites.
    if(spa && facadeTex) {
      facadeTex.repeat.set(1,1);
      facadeTex.anisotropy=4;
      wallMat.onBeforeCompile=shader=>{
        shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
          #ifdef USE_INSTANCING
            float span = abs(normal.x)>.5 ? length(instanceMatrix[2].xyz) : length(instanceMatrix[0].xyz);
            vMapUv.x*=max(1.,floor(span/19.+.5));
            vMapUv.y=1.-(1.-uv.y)*length(instanceMatrix[1].xyz)/10.;
            #ifdef USE_EMISSIVEMAP
              vEmissiveMapUv=vMapUv;
            #endif
          #endif`);
      };
      facadeTex.wrapT=THREE.RepeatWrapping;
    }
    const bodies = new THREE.InstancedMesh(unitBox, wallMat, valid.length);
    const roofs = new THREE.InstancedMesh(unitBox, roofMat, valid.length);
    bodies.name = `${features.circuitId}_OSM_Buildings`;
    roofs.name = `${features.circuitId}_OSM_Roofs`;

    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    for (let i = 0; i < valid.length; i++) {
      const b = valid[i];
      const { minY, maxY } = this.sampleFootprintRangeY(
        b.x,
        b.z,
        b.widthM * 0.45,
        b.lengthM * 0.45,
        b.yawRad,
        samples[0].position.y,
        sampleGround
      );
      const topY = maxY + b.heightM;
      const bottomY = minY - 8.0; // Grounded deep below lowest sloped corner
      const totalH = topY - bottomY;

      dummy.position.set(b.x, bottomY + totalH * 0.5, b.z);
      dummy.rotation.set(0, b.yawRad, 0);
      dummy.scale.set(b.widthM, totalH, b.lengthM);
      dummy.updateMatrix();
      bodies.setMatrixAt(i, dummy.matrix);

      if (isHarbor) {
        const shade = 0.86 + ((i * 37) % 14) * 0.01;
        c.setRGB(shade, shade * 0.94, shade * 0.86);
      } else if (b.style === 'pit') {
        c.setRGB(0.84, 0.87, 0.92);
      } else {
        const shade = 0.72 + ((i * 29) % 18) * 0.012;
        c.setRGB(shade, shade * 0.99, shade * 0.97);
      }
      bodies.setColorAt(i, c);

      dummy.position.set(b.x, topY + 0.2, b.z);
      dummy.scale.set(b.widthM * 1.03, 0.48, b.lengthM * 1.03);
      dummy.updateMatrix();
      roofs.setMatrixAt(i, dummy.matrix);
    }
    bodies.instanceMatrix.needsUpdate = true;
    roofs.instanceMatrix.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    if(spa) {
      bodies.receiveShadow=true;
      roofs.castShadow=true;
      const fittings=new THREE.InstancedMesh(unitBox,roofMat,valid.length*3);
      fittings.name='Spa_Roof_Plant';
      let count=0;
      for(let i=0;i<valid.length;i++) {
        const b=valid[i];
        if(Math.min(b.widthM,b.lengthM)<5) continue;
        roofs.getMatrixAt(i,dummy.matrix);
        dummy.matrix.decompose(dummy.position,dummy.quaternion,dummy.scale);
        const origin=dummy.position.clone();
        for(let j=0;j<(b.lengthM>15?3:1);j++) {
          dummy.position.set(-.18*b.widthM,.66,j===0?0:j===1?3:-3).applyQuaternion(dummy.quaternion).add(origin);
          dummy.scale.set(1.45,.88,2.1);
          dummy.updateMatrix();
          fittings.setMatrixAt(count++,dummy.matrix);
        }
      }
      fittings.count=count;
      this.group.add(fittings);
    }
    this.group.add(bodies, roofs);
  }

  private buildTunnels(
    samples: SplinePoint[],
    features: CircuitFeatures,
    trackside?: TracksideAssetsManager
  ): void {
    if (!features.tunnels.length) return;

    const concreteWallMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.85,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    this.tunnelStripMat = new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xffd580,
      emissiveIntensity: 3.4,
      roughness: 0.2,
    });
    this.materials.push(concreteWallMat, this.tunnelStripMat);

    for (const tun of features.tunnels) {
      const segSamples = samples.filter(
        (s) => s.distance >= tun.startM && s.distance <= tun.endM
      );
      if (segSamples.length < 3) continue;

      const tunVerts: number[] = [];
      const tunIndices: number[] = [];
      const stripVerts: number[] = [];
      const stripIndices: number[] = [];

      const halfInner = segSamples[0].trackWidth * 0.5 + 2.8;
      const wallH = tun.heightM || 6.0;

      for (let i = 0; i < segSamples.length; i++) {
        const sp = segSamples[i];
        const fwd = sp.tangent.clone().normalize();
        const right = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize();

        const pBL = sp.position.clone().addScaledVector(right, -halfInner).add(new THREE.Vector3(0, -1.5, 0));
        const pTL = sp.position.clone().addScaledVector(right, -halfInner).add(new THREE.Vector3(0, wallH, 0));
        const pTR = sp.position.clone().addScaledVector(right, halfInner).add(new THREE.Vector3(0, wallH, 0));
        const pBR = sp.position.clone().addScaledVector(right, halfInner).add(new THREE.Vector3(0, -1.5, 0));

        tunVerts.push(
          pBL.x, pBL.y, pBL.z,
          pTL.x, pTL.y, pTL.z,
          pTR.x, pTR.y, pTR.z,
          pBR.x, pBR.y, pBR.z
        );

        const sL = sp.position.clone().addScaledVector(right, -1.2).add(new THREE.Vector3(0, wallH - 0.08, 0));
        const sR = sp.position.clone().addScaledVector(right, 1.2).add(new THREE.Vector3(0, wallH - 0.08, 0));
        stripVerts.push(sL.x, sL.y, sL.z, sR.x, sR.y, sR.z);

        if (trackside && tun.lit && i % 8 === 0) {
          trackside.registerFloodlightPosition(sp.position.clone(), fwd, wallH - 0.2, sp.distance);
        }
      }

      for (let i = 0; i < segSamples.length - 1; i++) {
        const a = i * 4;
        const b = (i + 1) * 4;
        for (let k = 0; k < 3; k++) {
          tunIndices.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
        }
        const sa = i * 2;
        const sb = (i + 1) * 2;
        stripIndices.push(sa, sb, sa + 1, sa + 1, sb, sb + 1);
      }

      const tunGeo = new THREE.BufferGeometry();
      tunGeo.setAttribute('position', new THREE.Float32BufferAttribute(tunVerts, 3));
      tunGeo.setIndex(tunIndices);
      tunGeo.computeVertexNormals();
      this.geometries.push(tunGeo);
      const tunMesh = new THREE.Mesh(tunGeo, concreteWallMat);
      tunMesh.name = `${features.circuitId}_Tunnel_${tun.startM}`;
      this.group.add(tunMesh);

      if (tun.lit) {
        const stripGeo = new THREE.BufferGeometry();
        stripGeo.setAttribute('position', new THREE.Float32BufferAttribute(stripVerts, 3));
        stripGeo.setIndex(stripIndices);
        this.geometries.push(stripGeo);
        this.group.add(new THREE.Mesh(stripGeo, this.tunnelStripMat));
      }
    }
  }

  private buildBridges(
    samples: SplinePoint[],
    features: CircuitFeatures,
    trackside?: TracksideAssetsManager
  ): void {
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.35,
      metalness: 0.72,
    });
    const abutmentMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.82,
      metalness: 0.08,
    });
    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x1e2024,
      roughness: 0.85,
      metalness: 0.08,
    });
    this.materials.push(steelMat, abutmentMat, tireMat);

    for (const def of features.bridges) {
      const sp = this.sampleAtDist(samples, def.distanceM);
      if (!sp) continue;

      const idx = samples.indexOf(sp);
      const lb = features.leftBarrierM[idx] ?? 5.0;
      const rb = features.rightBarrierM[idx] ?? 5.0;
      const envelopeSpan = sp.trackWidth + 2.5 + lb + rb + 3.0;

      const g = new THREE.Group();
      g.position.copy(sp.position);
      const fwd = sp.tangent.clone().normalize();
      const up = new THREE.Vector3(0, 1, 0);
      const lat = new THREE.Vector3().crossVectors(up, fwd).normalize();
      g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(lat, up, fwd));

      const spanW = Math.max(envelopeSpan, def.spanM || 24.0);
      const hClear = def.heightClearanceM || 6.6;

      // Pit-lane clearance guard: never plant any bridge pillar/abutment inside a pit lane corridor.
      // lat basis points to driver-LEFT (crossVectors(up, fwd)); driver-RIGHT is negative local X.
      let leftPillarX = -spanW * 0.5;
      let rightPillarX = spanW * 0.5;
      const pit = features.pitLane;
      if (pit) {
        const totalM = samples[samples.length - 1]?.distance || 7000;
        let maxPitOuterM = 0;
        if (pit.roadwayPoints && pit.roadwayPoints.length > 0) {
          for (const wp of pit.roadwayPoints) {
            const dRaw = Math.abs(wp.trackDistM - def.distanceM);
            const dWrap = Math.min(dRaw, totalM - dRaw);
            if (dWrap <= 22.0) {
              const distFromCenter = Math.hypot(wp.x - sp.position.x, wp.z - sp.position.z);
              const out = distFromCenter + wp.widthM * 0.5 + (wp.outerApronOffsetM ?? 0) + 3.0;
              if (out > maxPitOuterM) maxPitOuterM = out;
            }
          }
        } else {
          const s = ((pit.entryStartM - 20) % totalM + totalM) % totalM;
          const e = ((pit.exitEndM + 20) % totalM + totalM) % totalM;
          const d = ((def.distanceM % totalM) + totalM) % totalM;
          const inPit = s <= e ? d >= s && d <= e : d >= s || d <= e;
          if (inPit) {
            maxPitOuterM = Math.max(pit.wallOffsetM + pit.laneWidthM, (pit.exitWallOffsetM ?? pit.wallOffsetM) + 8.0) + 3.0;
          }
        }
        if (maxPitOuterM > 0) {
          if (pit.side === 'right') {
            leftPillarX = Math.min(leftPillarX, -maxPitOuterM);
          } else {
            rightPillarX = Math.max(rightPillarX, maxPitOuterM);
          }
        }
      }
      const bridgeCenterX = (leftPillarX + rightPillarX) * 0.5;
      const bridgeSpanW = rightPillarX - leftPillarX;

      if (def.style === 'dunlop' || def.style === 'tire') {
        const archR = bridgeSpanW * 0.52;
        const torusGeo = new THREE.TorusGeometry(archR, 2.1, 14, 36, Math.PI);
        this.geometries.push(torusGeo);
        const archMat =
          def.style === 'dunlop'
            ? new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.4, metalness: 0.12 })
            : tireMat;
        if (def.style === 'dunlop') this.materials.push(archMat);

        // Anchor arch feet at Y = 0 and support them with solid concrete abutments extending -8m into the ground
        const arch = new THREE.Mesh(torusGeo, archMat);
        arch.position.set(bridgeCenterX, 0, 0);
        arch.scale.set(1, 0.72, 1.9);
        g.add(arch);

        const rimGeo = new THREE.TorusGeometry(archR, 1.6, 12, 36, Math.PI);
        const abutGeo = new THREE.BoxGeometry(5.2, 11.5, 6.4);
        this.geometries.push(rimGeo, abutGeo);
        const rim = new THREE.Mesh(rimGeo, tireMat);
        rim.position.set(bridgeCenterX, 0.1, 0);
        rim.scale.set(1, 0.72, 2.25);
        g.add(rim);

        for (const s of [-1, 1]) {
          const abut = new THREE.Mesh(abutGeo, abutmentMat);
          abut.position.set(bridgeCenterX + s * archR, -3.5, 0);
          g.add(abut);
        }

        if (def.label && def.label.trim().length > 0) {
          const mat = this.makeBannerMaterial(def);
          const fGeo = new THREE.PlaneGeometry(bridgeSpanW * 0.72, 2.0);
          this.geometries.push(fGeo);
          const bannerY = archR * 0.72 * 0.92;
          const fFront = new THREE.Mesh(fGeo, mat);
          fFront.position.set(bridgeCenterX, bannerY, -3.9);
          fFront.rotation.y = Math.PI;
          const fRear = new THREE.Mesh(fGeo, mat);
          fRear.position.set(bridgeCenterX, bannerY, 3.9);
          g.add(fFront, fRear);
        }
      } else if (def.style === 'hotel_shell') {
        const shellGeo = new THREE.CylinderGeometry(bridgeSpanW * 0.48, bridgeSpanW * 0.48, 42, 24, 6, true, -Math.PI * 0.45, Math.PI * 0.9);
        shellGeo.rotateZ(Math.PI * 0.5);
        shellGeo.rotateY(Math.PI * 0.5);
        const towerGeo = new THREE.BoxGeometry(16, 28, 36);
        this.geometries.push(shellGeo, towerGeo);
        this.yasHotelGridMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0284c7,
          emissiveIntensity: 1.6,
          wireframe: true,
          transparent: true,
          opacity: 0.85,
        });
        this.materials.push(this.yasHotelGridMat);
        const shell = new THREE.Mesh(shellGeo, this.yasHotelGridMat);
        shell.position.set(bridgeCenterX, 2.5, 0);
        shell.scale.set(1.0, 0.58, 1.0);
        g.add(shell);

        // Twin grounded hotel towers anchoring the luminous grid shell
        for (const s of [-1, 1]) {
          const tower = new THREE.Mesh(towerGeo, abutmentMat);
          tower.position.set(bridgeCenterX + s * (bridgeSpanW * 0.52 + 6.0), 4.0, 0);
          g.add(tower);
        }
      } else {
        // Upgraded FIA steel lattice truss footbridge (upper/lower chords, X-bracing, stair piers, matte side fascia)
        const colH = hClear + 10.6;
        const trussH = 2.15;
        const deckY = hClear + 0.35;
        const pillarGeo = new THREE.BoxGeometry(1.05, colH, 1.05);
        const chordGeo = new THREE.BoxGeometry(bridgeSpanW + 1.8, 0.28, 0.28);
        const soffitGeo = new THREE.BoxGeometry(bridgeSpanW + 1.2, 0.42, 2.35);
        const postGeo = new THREE.BoxGeometry(0.20, trussH, 0.20);
        const diagLen = Math.hypot(bridgeSpanW / 10, trussH);
        const diagGeo = new THREE.BoxGeometry(diagLen, 0.14, 0.14);
        const sideMat = new THREE.MeshStandardMaterial({
          color: def.colorHex ?? 0x1e293b,
          roughness: 0.72,
          metalness: 0.12,
          envMapIntensity: 0.06,
        });
        this.materials.push(sideMat);
        const fasciaGeo = new THREE.BoxGeometry(bridgeSpanW + 1.2, 1.05, 0.18);
        this.geometries.push(pillarGeo, chordGeo, soffitGeo, postGeo, diagGeo, fasciaGeo);

        // Grounded corner steel stair-tower piers (strictly respecting maxPitOuterM)
        for (const px of [leftPillarX, rightPillarX]) {
          for (const pz of [-1.05, 1.05]) {
            const leg = new THREE.Mesh(pillarGeo, steelMat);
            leg.position.set(px, deckY + trussH + 0.4 - colH * 0.5, pz);
            g.add(leg);
          }
          const cross = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.35, 2.3), steelMat);
          cross.position.set(px, deckY + trussH * 0.5, 0);
          g.add(cross);
        }

        const soffit = new THREE.Mesh(soffitGeo, abutmentMat);
        soffit.castShadow=isSpaSpecCircuit(features.circuitId);
        soffit.position.set(bridgeCenterX, deckY, 0);
        g.add(soffit);

        for (const pz of [-1.1, 1.1]) {
          const lowChord = new THREE.Mesh(chordGeo, steelMat);
          lowChord.position.set(bridgeCenterX, deckY + 0.18, pz);
          const topChord = new THREE.Mesh(chordGeo, steelMat);
          topChord.position.set(bridgeCenterX, deckY + trussH, pz);
          g.add(lowChord, topChord);

          const fascia = new THREE.Mesh(fasciaGeo, sideMat);
          fascia.position.set(bridgeCenterX, deckY + 0.72, pz * 1.12);
          g.add(fascia);

          const bayCount = Math.max(8, Math.min(12, Math.round(bridgeSpanW / 3.2)));
          const bayW = bridgeSpanW / bayCount;
          const dAngle = Math.atan2(trussH - 0.18, bayW);
          for (let b = 0; b <= bayCount; b++) {
            const bx = leftPillarX + b * bayW;
            const vp = new THREE.Mesh(postGeo, steelMat);
            vp.position.set(bx, deckY + trussH * 0.5, pz);
            g.add(vp);
            if (b < bayCount) {
              const mx = bx + bayW * 0.5;
              const d1 = new THREE.Mesh(diagGeo, steelMat);
              d1.scale.x = Math.hypot(bayW, trussH - 0.18) / diagLen;
              d1.position.set(mx, deckY + (trussH + 0.18) * 0.5, pz);
              d1.rotation.z = b % 2 === 0 ? dAngle : -dAngle;
              g.add(d1);
            }
          }
        }

        this.phase4Stats.trussBridgeCount++;

        if (def.label && def.label.trim().length > 0) {
          const mat = this.makeBannerMaterial(def);
          const fGeo = new THREE.PlaneGeometry(bridgeSpanW * 0.9, 1.65);
          this.geometries.push(fGeo);
          const fFront = new THREE.Mesh(fGeo, mat);
          fFront.position.set(bridgeCenterX, deckY + 1.05, -1.28);
          fFront.rotation.y = Math.PI;
          const fRear = new THREE.Mesh(fGeo, mat);
          fRear.position.set(bridgeCenterX, deckY + 1.05, 1.28);
          g.add(fFront, fRear);
        }
      }

      if (trackside) {
        trackside.registerFloodlightPosition(sp.position.clone(), fwd, hClear, def.distanceM);
      }

      this.group.add(g);
      this.phase4Stats.grandstandCount++;
    }
  }

  private makeBannerMaterial(def: CircuitBridge): THREE.MeshBasicMaterial {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 128;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#' + (def.colorHex ?? 0x18181b).toString(16).padStart(6, '0');
      ctx.fillRect(0, 0, 1024, 128);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, 1016, 120);
      ctx.fillStyle = def.textColor ?? '#ffffff';
      ctx.font = '900 46px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(def.label ?? '', 512, 64);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.textures.push(tex);
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0xd8dee6, toneMapped: true });
      this.materials.push(mat);
      return mat;
    }
    const mat = new THREE.MeshBasicMaterial({ color: def.colorHex ?? 0x18181b, toneMapped: true });
    this.materials.push(mat);
    return mat;
  }

  /**
   * Builds an overhead FIA start-light truss gantry spanning the main straight,
   * keeping support columns strictly outside any adjacent pit lane corridor.
   */
  private buildStartLightGantry(
    samples: SplinePoint[],
    features: CircuitFeatures,
    trackside?: TracksideAssetsManager
  ): void {
    const cfg = features.startGantry;
    if (!cfg) return;
    const sp = this.sampleAtDist(samples, cfg.distanceM);
    if (!sp) return;

    const idx = samples.indexOf(sp);
    const lb = features.leftBarrierM[idx] ?? 5.0;
    const rb = features.rightBarrierM[idx] ?? 5.0;
    const up = new THREE.Vector3(0, 1, 0);
    const fwd = sp.tangent.clone().normalize();
    const lat = new THREE.Vector3().crossVectors(up, fwd).normalize(); // Driver-LEFT (+X local); Driver-RIGHT (-X local)

    let leftPillarX = -(sp.trackWidth * 0.5 + lb + 1.8);
    let rightPillarX = sp.trackWidth * 0.5 + rb + 1.8;

    const pit = features.pitLane;
    if (pit?.roadwayPoints?.length) {
      const totalM = samples[samples.length - 1]?.distance || 7000;
      let maxPitOuterM = 0;
      for (const wp of pit.roadwayPoints) {
        const dRaw = Math.abs(wp.trackDistM - cfg.distanceM);
        const dWrap = Math.min(dRaw, totalM - dRaw);
        if (dWrap <= 22.0) {
          const distFromCenter = Math.hypot(wp.x - sp.position.x, wp.z - sp.position.z);
          const out = distFromCenter + wp.widthM * 0.5 + (wp.outerApronOffsetM ?? 0) + 3.2;
          if (out > maxPitOuterM) maxPitOuterM = out;
        }
      }
      if (maxPitOuterM > 0) {
        if (pit.side === 'right') leftPillarX = Math.min(leftPillarX, -maxPitOuterM);
        else rightPillarX = Math.max(rightPillarX, maxPitOuterM);
      }
    }

    const spanW = rightPillarX - leftPillarX;
    const centerX = (leftPillarX + rightPillarX) * 0.5;
    const hClear = cfg.heightClearanceM ?? 6.4;
    const podCount = cfg.lightPods ?? 5;

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.42,
      metalness: 0.72,
      envMapIntensity: 0.10,
    });
    const podMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.78,
      metalness: 0.15,
      envMapIntensity: 0.04,
    });
    const lensMat = new THREE.MeshBasicMaterial({ color: 0xdc2626, toneMapped: true });
    this.materials.push(steelMat, podMat, lensMat);

    const g = new THREE.Group();
    g.name = `${features.circuitId}_Start_Light_Gantry`;
    g.position.copy(sp.position);
    g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(lat, up, fwd));

    const colH = hClear + 8.0;
    const colGeo = new THREE.BoxGeometry(0.62, colH, 0.62);
    const beamGeo = new THREE.BoxGeometry(spanW + 1.0, 0.30, 0.30);
    const trussH = 1.25;
    const diagGeo = new THREE.BoxGeometry(Math.hypot(spanW / 10, trussH), 0.12, 0.12);
    const camBoxGeo = new THREE.BoxGeometry(2.4, 0.48, 0.65);
    const podGeo = new THREE.BoxGeometry(0.48, 0.85, 0.34);
    const visorGeo = new THREE.BoxGeometry(0.54, 0.10, 0.48);
    const lensGeo = new THREE.BoxGeometry(0.18, 0.16, 0.08);
    this.geometries.push(colGeo, beamGeo, diagGeo, camBoxGeo, podGeo, visorGeo, lensGeo);

    for (const px of [leftPillarX, rightPillarX]) {
      const col = new THREE.Mesh(colGeo, steelMat);
      col.position.set(px, hClear + trussH + 0.3 - colH * 0.5, 0);
      g.add(col);
    }

    for (const pz of [-0.36, 0.36]) {
      const lowB = new THREE.Mesh(beamGeo, steelMat);
      lowB.position.set(centerX, hClear, pz);
      const topB = new THREE.Mesh(beamGeo, steelMat);
      topB.position.set(centerX, hClear + trussH, pz);
      g.add(lowB, topB);

      const bays = 10;
      const bw = spanW / bays;
      const ang = Math.atan2(trussH, bw);
      for (let b = 0; b < bays; b++) {
        const d = new THREE.Mesh(diagGeo, steelMat);
        d.position.set(leftPillarX + (b + 0.5) * bw, hClear + trussH * 0.5, pz);
        d.rotation.z = b % 2 === 0 ? ang : -ang;
        g.add(d);
      }
    }

    const timingBox = new THREE.Mesh(camBoxGeo, podMat);
    timingBox.position.set(0, hClear + trussH + 0.36, 0);
    g.add(timingBox);

    const podSpacing = 2.0;
    const startX = -((podCount - 1) * 0.5) * podSpacing;
    for (let p = 0; p < podCount; p++) {
      const px = startX + p * podSpacing;
      const pod = new THREE.Mesh(podGeo, podMat);
      pod.position.set(px, hClear - 0.58, 0);
      g.add(pod);

      const visor = new THREE.Mesh(visorGeo, podMat);
      visor.position.set(px, hClear - 0.14, -0.10);
      g.add(visor);

      for (let row = 0; row < 2; row++) {
        for (const zDir of [-1, 1]) {
          const lens = new THREE.Mesh(lensGeo, lensMat);
          lens.position.set(px, hClear - 0.36 - row * 0.28, zDir * 0.19);
          g.add(lens);
        }
      }
    }

    if (trackside) {
      trackside.registerFloodlightPosition(sp.position.clone(), fwd, hClear, cfg.distanceM);
    }

    this.group.add(g);
    this.phase4Stats.hasStartGantry = true;
    this.phase4Stats.startLightPods = podCount;
  }

  /**
   * Builds the secondary historic Endurance pit building running downhill between La Source
   * and Eau Rouge, staying strictly clear of the surveyed pit-exit roadway.
   */
  private buildEndurancePitComplex(
    samples: SplinePoint[],
    sampleGround: (x: number, z: number, fb: number) => number,
    features: CircuitFeatures
  ): void {
    const cfg = features.endurancePitComplex;
    if (!cfg || cfg.bayCount <= 0) return;

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xd6cfc2,
      roughness: 0.88,
      metalness: 0.03,
      envMapIntensity: 0.05,
    });
    const doorMat = new THREE.MeshStandardMaterial({
      color: 0x243b35,
      roughness: 0.78,
      metalness: 0.16,
      envMapIntensity: 0.05,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.26,
      metalness: 0.45,
      envMapIntensity: 0.12,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      roughness: 0.74,
      metalness: 0.08,
      envMapIntensity: 0.04,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.50,
      metalness: 0.58,
      envMapIntensity: 0.08,
    });
    this.materials.push(wallMat, doorMat, glassMat, trimMat, railMat);

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.geometries.push(boxGeo);
    const up = new THREE.Vector3(0, 1, 0);
    const sideSign = cfg.driverSide === 'right' ? 1 : -1;
    const spanM = Math.max(10, cfg.endM - cfg.startM);
    const bayLen = spanM / cfg.bayCount;
    const pitNodes = features.pitLane?.roadwayPoints ?? [];

    for (let b = 0; b < cfg.bayCount; b++) {
      const distM = cfg.startM + (b + 0.5) * bayLen;
      const sp = this.sampleAtDist(samples, distM);
      if (!sp) continue;

      const hTan = new THREE.Vector3(sp.tangent.x, 0, sp.tangent.z).normalize();
      const outDir = new THREE.Vector3(-hTan.z * sideSign, 0, hTan.x * sideSign).normalize();
      // Complete a right-handed frame. A reflection cannot be encoded by a quaternion.
      const bayQuat = new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(outDir, up, outDir.clone().cross(up))
      );

      // Guarantee front face clears every pit-exit roadway node by >= 2.2m
      let frontOff = cfg.frontOffsetFromTrackM;
      for (const wp of pitNodes) {
        const along = (wp.x - sp.position.x) * hTan.x + (wp.z - sp.position.z) * hTan.z;
        if (Math.abs(along) <= bayLen * 0.51 + 6 && Math.abs(wp.trackDistM - distM) < 80) {
          const dLat = (wp.x - sp.position.x) * outDir.x + (wp.z - sp.position.z) * outDir.z;
          const req = dLat + wp.widthM * 0.5 + 2.2;
          if (req > frontOff) frontOff = req;
        }
      }

      const frontPos = sp.position.clone().addScaledVector(outDir, frontOff);
      const pitBaseY = pitNodes.reduce(
        (acc, wp) => (Math.abs(wp.trackDistM - distM) < Math.abs(acc.trackDistM - distM) ? wp : acc),
        pitNodes[0] ?? { trackDistM: 1e9, y: sp.position.y }
      );
      const groundY = Math.min(
        sampleGround(frontPos.x, frontPos.z, sp.position.y),
        Math.abs(pitBaseY.trackDistM - distM) < 25 ? pitBaseY.y : sp.position.y
      );
      const baseY = Math.max(groundY - 0.15, sp.position.y - 2.2);
      const plinthDepth = 10.0;

      const center = frontPos.clone().addScaledVector(outDir, cfg.depthM * 0.5);
      const g = new THREE.Group();
      g.position.set(center.x, baseY, center.z);
      g.quaternion.copy(bayQuat);

      // Hillside retaining plinth + rear solid mass
      const plinth = new THREE.Mesh(boxGeo, wallMat);
      plinth.scale.set(cfg.depthM, plinthDepth, bayLen * 1.01);
      plinth.position.set(0, -plinthDepth * 0.5, 0);
      g.add(plinth);

      // Rear solid body set 1.2m back to leave real recessed historic garage alcove
      const recess = 1.2;
      const rearBody = new THREE.Mesh(boxGeo, wallMat);
      rearBody.scale.set(cfg.depthM - recess, 3.85, bayLen * 1.01);
      rearBody.position.set(recess * 0.5, 1.925, 0);
      g.add(rearBody);

      // Recessed dark-green shutter door
      const door = new THREE.Mesh(boxGeo, doorMat);
      door.scale.set(0.22, 3.45, bayLen * 0.72);
      door.position.set(-cfg.depthM * 0.5 + recess - 0.08, 1.725, 0);
      g.add(door);

      // Side concrete pilasters framing each historic bay
      for (const s of [-1, 1]) {
        const pil = new THREE.Mesh(boxGeo, wallMat);
        pil.scale.set(recess + 0.15, 3.85, bayLen * 0.14);
        pil.position.set(-cfg.depthM * 0.5 + (recess + 0.15) * 0.5, 1.925, s * bayLen * 0.43);
        g.add(pil);
      }

      // Upper media/hospitality level + window band
      const upperH = Math.max(3.2, cfg.heightM - 3.85);
      const upper = new THREE.Mesh(boxGeo, wallMat);
      upper.scale.set(cfg.depthM, upperH, bayLen * 1.01);
      upper.position.set(0, 3.85 + upperH * 0.5, 0);
      g.add(upper);

      const glass = new THREE.Mesh(boxGeo, glassMat);
      glass.scale.set(0.22, 1.85, bayLen * 0.90);
      glass.position.set(-cfg.depthM * 0.5 - 0.04, 5.55, 0);
      g.add(glass);

      // Stepped Belgian-red cornice trim + spectator roof terrace rail
      const cornice = new THREE.Mesh(boxGeo, trimMat);
      cornice.scale.set(cfg.depthM * 1.04, 0.36, bayLen * 1.01);
      cornice.position.set(0, cfg.heightM + 0.18, 0);
      g.add(cornice);

      const rail = new THREE.Mesh(boxGeo, railMat);
      rail.scale.set(0.12, 0.95, bayLen * 1.0);
      rail.position.set(-cfg.depthM * 0.5 - 0.08, cfg.heightM + 0.82, 0);
      g.add(rail);

      this.group.add(g);
      this.phase4Stats.endurancePitBays++;
    }
  }

  /**
   * Builds digital FIA marshal light panels outside track barriers and clear of any pit lane.
   */
  private buildMarshalLightPanels(
    samples: SplinePoint[],
    sampleGround: (x: number, z: number, fb: number) => number,
    features: CircuitFeatures
  ): void {
    const panels = features.marshalLightPanels;
    if (!panels || !panels.length) return;

    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.45,
      metalness: 0.65,
      envMapIntensity: 0.08,
    });
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.80,
      metalness: 0.15,
      envMapIntensity: 0.04,
    });
    const ledGreenMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, toneMapped: true });
    this.materials.push(poleMat, housingMat, ledGreenMat);

    const poleGeo = new THREE.BoxGeometry(0.16, 4.2, 0.16);
    const armGeo = new THREE.BoxGeometry(0.75, 0.14, 0.14);
    const bodyGeo = new THREE.BoxGeometry(1.25, 0.85, 0.16);
    const faceGeo = new THREE.BoxGeometry(1.02, 0.62, 0.06);
    this.geometries.push(poleGeo, armGeo, bodyGeo, faceGeo);

    const pitNodes = features.pitLane?.roadwayPoints ?? [];
    const totalM = samples[samples.length - 1]?.distance || 7000;

    for (const panel of panels) {
      const sp = this.sampleAtDist(samples, panel.distanceM);
      if (!sp) continue;
      const idx = samples.indexOf(sp);
      const hTan = new THREE.Vector3(sp.tangent.x, 0, sp.tangent.z).normalize();
      const dr = new THREE.Vector3(-hTan.z, 0, hTan.x).normalize();
      const sideSign = panel.driverSide === 'right' ? 1 : -1;
      const barrierM =
        panel.driverSide === 'right'
          ? (features.leftBarrierM[idx] ?? 5.0)
          : (features.rightBarrierM[idx] ?? 5.0);
      let latOff = sp.trackWidth * 0.5 + barrierM + 1.15;

      if (features.pitLane?.side === panel.driverSide && pitNodes.length > 0) {
        for (const wp of pitNodes) {
          const dRaw = Math.abs(wp.trackDistM - panel.distanceM);
          if (Math.min(dRaw, totalM - dRaw) <= 20.0) {
            const pitLat = Math.hypot(wp.x - sp.position.x, wp.z - sp.position.z);
            const req = pitLat + wp.widthM * 0.5 + (wp.outerApronOffsetM ?? 0) + 1.2;
            if (req > latOff) latOff = req;
          }
        }
      }

      const pos = sp.position.clone().addScaledVector(dr, sideSign * latOff);
      const gy = Math.min(sampleGround(pos.x, pos.z, sp.position.y), sp.position.y);
      const g = new THREE.Group();
      g.position.set(pos.x, gy, pos.z);
      g.rotation.y = Math.atan2(hTan.x, hTan.z);

      // Embedded steel stanchion (-2.0m below ground)
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(0, 0.9, 0);
      g.add(pole);

      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(-sideSign * 0.36, 2.85, 0);
      g.add(arm);

      const head = new THREE.Group();
      head.position.set(-sideSign * 0.65, 2.85, 0);
      head.rotation.y = -sideSign * 0.26;
      const housing = new THREE.Mesh(bodyGeo, housingMat);
      const face = new THREE.Mesh(faceGeo, ledGreenMat);
      face.position.z = -0.09;
      head.add(housing, face);
      g.add(head);

      this.group.add(g);
      this.phase4Stats.marshalPanelCount++;
    }
  }

  /**
   * Builds the Eau Rouge stream culvert & ravine water channel strictly beneath track/pit level.
   */
  private buildStreamCulvert(
    samples: SplinePoint[],
    sampleGround: (x: number, z: number, fb: number) => number,
    features: CircuitFeatures
  ): void {
    const cfg = features.streamCulvert;
    if (!cfg) return;
    const sp = this.sampleAtDist(samples, cfg.distanceM);
    if (!sp) return;

    const up = new THREE.Vector3(0, 1, 0);
    const fwd = sp.tangent.clone().normalize();
    const hTan = new THREE.Vector3(fwd.x, 0, fwd.z).normalize();
    const dr = new THREE.Vector3(-hTan.z, 0, hTan.x).normalize();

    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      roughness: 0.90,
      metalness: 0.04,
      envMapIntensity: 0.04,
    });
    const boreMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.0,
    });
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x57534e,
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.04,
    });
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x1e3a5f,
      roughness: 0.18,
      metalness: 0.35,
      envMapIntensity: 0.20,
    });
    addWaterDetail(waterMat);
    this.materials.push(concreteMat, boreMat, rockMat, waterMat);

    const w = cfg.widthM ?? 8.5;
    const ext = cfg.streamExtendM ?? 42.0;
    const headwallTopY = sp.position.y - 0.55;
    const streamY = sp.position.y - 2.6;

    const headwallGeo = new THREE.BoxGeometry(1.1, 2.4, w);
    const boreGeo = new THREE.BoxGeometry(1.22, 1.55, w * 0.56);
    const wingGeo = new THREE.BoxGeometry(3.8, 2.1, 0.55);
    const waterGeo = new THREE.BoxGeometry(ext, 0.25, w * 0.62);
    const rockGeo = new THREE.BoxGeometry(2.2, 1.0, 2.2);
    this.geometries.push(headwallGeo, boreGeo, wingGeo, waterGeo, rockGeo);
    void sampleGround;

    const g = new THREE.Group();
    g.name = `${features.circuitId}_Stream_Culvert`;
    g.position.set(sp.position.x, 0, sp.position.z);
    g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(dr, up, hTan));

    for (const [sign, bankOff] of [
      [-1, cfg.leftBankOffsetM],
      [1, cfg.rightBankOffsetM],
    ] as const) {
      const bx = sign * bankOff;
      const wall = new THREE.Mesh(headwallGeo, concreteMat);
      wall.position.set(bx, headwallTopY - 1.2, 0);
      g.add(wall);

      const bore = new THREE.Mesh(boreGeo, boreMat);
      bore.position.set(bx + sign * 0.05, headwallTopY - 1.65, 0);
      g.add(bore);

      for (const zS of [-1, 1]) {
        const wing = new THREE.Mesh(wingGeo, concreteMat);
        wing.position.set(bx + sign * 1.9, headwallTopY - 1.35, zS * (w * 0.48));
        wing.rotation.y = -sign * zS * 0.35;
        g.add(wing);

        const rock = new THREE.Mesh(rockGeo, rockMat);
        rock.position.set(bx + sign * 4.5, streamY + 0.15, zS * (w * 0.42));
        rock.rotation.set(0.15, zS * 0.5, 0.1);
        g.add(rock);
      }

      const stream = new THREE.Mesh(waterGeo, waterMat);
      stream.position.set(bx + sign * (ext * 0.5 + 0.4), streamY, 0);
      g.add(stream);
    }

    this.group.add(g);
    this.phase4Stats.hasStreamCulvert = true;
  }

  private buildLandmarks(
    samples: SplinePoint[],
    sampleGround: (x: number, z: number, fb: number) => number,
    features: CircuitFeatures
  ): void {
    for (const lm of features.landmarks) {
      let px = lm.x ?? 0;
      let pz = lm.z ?? 0;
      let py = samples[0].position.y;
      let yaw = lm.yawRad ?? 0;

      if (lm.distanceM !== undefined) {
        const sp = this.sampleAtDist(samples, lm.distanceM);
        if (!sp) continue;
        const fwd = sp.tangent.clone().normalize();
        const right = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize();
        const pos = sp.position.clone().addScaledVector(right, (lm.side ?? 1) * (lm.offsetM ?? 55));
        px = pos.x;
        pz = pos.z;
        py = sampleGround(px, pz, sp.position.y);
        yaw = Math.atan2(fwd.x, fwd.z);
      }

      if (lm.type === 'cota_tower') {
        const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.65 });
        const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f5, roughness: 0.3, metalness: 0.35 });
        this.materials.push(redMat, whiteMat);
        const spineGeo = new THREE.CylinderGeometry(1.8, 4.2, 78, 12);
        const deckGeo = new THREE.CylinderGeometry(12.5, 9.5, 4.2, 24);
        const veilGeo = new THREE.CylinderGeometry(3.2, 8.2, 74, 12, 4, true);
        this.geometries.push(spineGeo, deckGeo, veilGeo);

        const tower = new THREE.Group();
        tower.position.set(px, py - 4.0, pz);
        const spine = new THREE.Mesh(spineGeo, whiteMat);
        spine.position.y = 39;
        const deck = new THREE.Mesh(deckGeo, whiteMat);
        deck.position.y = 69;
        const veil = new THREE.Mesh(veilGeo, redMat);
        veil.position.y = 40;
        veil.rotation.y = 0.4;
        tower.add(spine, deck, veil);
        this.group.add(tower);
      } else if (lm.type === 'suzuka_wheel') {
        const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f5, roughness: 0.35, metalness: 0.55 });
        const redMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 0.7 });
        this.materials.push(whiteMat, redMat);
        const rimGeo = new THREE.TorusGeometry(27, 0.7, 8, 36);
        const legGeo = new THREE.CylinderGeometry(0.65, 0.95, 40, 8);
        const podGeo = new THREE.BoxGeometry(2.2, 2.2, 2.2);
        this.geometries.push(rimGeo, legGeo, podGeo);

        const base = new THREE.Group();
        base.position.set(px, py - 4.0, pz);
        base.rotation.y = yaw;
        for (const s of [-1, 1]) {
          const leg = new THREE.Mesh(legGeo, whiteMat);
          leg.position.set(s * 9, 17, 0);
          leg.rotation.z = s * 0.28;
          base.add(leg);
        }
        const spinner = new THREE.Group();
        spinner.position.set(0, 35, 0);
        spinner.add(new THREE.Mesh(rimGeo, whiteMat));
        const spokeGeo = new THREE.CylinderGeometry(0.18, 0.18, 54, 6);
        this.geometries.push(spokeGeo);
        for (let k = 0; k < 6; k++) {
          const spk = new THREE.Mesh(spokeGeo, whiteMat);
          spk.rotation.z = (k * Math.PI) / 6;
          spinner.add(spk);
        }
        for (let k = 0; k < 14; k++) {
          const a = (k / 14) * Math.PI * 2;
          const pod = new THREE.Mesh(podGeo, k % 2 === 0 ? redMat : whiteMat);
          pod.position.set(Math.cos(a) * 27, Math.sin(a) * 27, 0);
          spinner.add(pod);
        }
        base.add(spinner);
        this.suzukaWheelSpinner = spinner;
        this.group.add(base);
      } else if (lm.type === 'bahrain_tower') {
        const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3, metalness: 0.25 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 0.6, roughness: 0.15, metalness: 0.8 });
        this.materials.push(whiteMat, glassMat);
        const bodyGeo = new THREE.CylinderGeometry(3.8, 6.2, 50, 16);
        const topGeo = new THREE.CylinderGeometry(7.2, 4.5, 6.0, 16);
        this.geometries.push(bodyGeo, topGeo);
        const t = new THREE.Group();
        t.position.set(px, py - 4.0, pz);
        const b = new THREE.Mesh(bodyGeo, whiteMat);
        b.position.y = 25;
        const c = new THREE.Mesh(topGeo, glassMat);
        c.position.y = 47;
        t.add(b, c);
        this.group.add(t);
      } else if (lm.type === 'fuji_peak') {
        const baseMat = new THREE.MeshStandardMaterial({ color: 0x2c3340, roughness: 0.92, metalness: 0.04 });
        const snowMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.8, metalness: 0.02 });
        this.materials.push(baseMat, snowMat);
        const coneGeo = new THREE.ConeGeometry(2800, 1950, 28);
        const capGeo = new THREE.ConeGeometry(980, 680, 28);
        this.geometries.push(coneGeo, capGeo);
        const g = new THREE.Group();
        g.position.set(px, samples[0].position.y + 820, pz);
        const cone = new THREE.Mesh(coneGeo, baseMat);
        const cap = new THREE.Mesh(capGeo, snowMat);
        cap.position.y = 650;
        g.add(cone, cap);
        this.group.add(g);
      } else if (lm.type === 'bathurst_sign') {
        const signGeo = new THREE.PlaneGeometry(58, 10);
        this.geometries.push(signGeo);
        const mat = this.makeBannerMaterial({
          distanceM: 0,
          widthM: 58,
          spanM: 58,
          heightClearanceM: 10,
          style: 'truss',
          label: 'MOUNT PANORAMA',
          colorHex: 0x1e293b,
          textColor: '#ffffff',
        });
        const sign = new THREE.Mesh(signGeo, mat);
        sign.position.set(px, py + 5, pz);
        sign.rotation.y = yaw + Math.PI * 0.5;
        this.group.add(sign);
      } else if (lm.type === 'monaco_harbor') {
        const hullMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25, metalness: 0.2 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.7 });
        this.materials.push(hullMat, glassMat);
        const hullGeo = new THREE.BoxGeometry(8, 3.2, 34);
        const cabGeo = new THREE.BoxGeometry(6.2, 2.8, 18);
        this.geometries.push(hullGeo, cabGeo);
        const yachts = [
          [px, pz, 0.2],
          [px + 45, pz + 35, 0.6],
          [px - 40, pz + 65, -0.35],
        ];
        for (const [yx, yz, yr] of yachts) {
          const yGroup = new THREE.Group();
          yGroup.position.set(yx, 2.2, yz);
          yGroup.rotation.y = yr;
          const hull = new THREE.Mesh(hullGeo, hullMat);
          const cab = new THREE.Mesh(cabGeo, glassMat);
          cab.position.set(0, 2.8, -2);
          yGroup.add(hull, cab);
          this.group.add(yGroup);
        }
      } else if (lm.type === 'silverstone_wing' || lm.type === 'daytona_stadium' || lm.type === 'spa_raidillon') {
        const mainMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.35 });
        const accentMat = new THREE.MeshStandardMaterial({
          color: lm.type === 'daytona_stadium' ? 0x1e3a8a : lm.type === 'spa_raidillon' ? 0xdc2626 : 0x0ea5e9,
          roughness: 0.45,
        });
        this.materials.push(mainMat, accentMat);
        const bodyGeo = new THREE.BoxGeometry(24, 22, 110);
        const roofGeo = new THREE.BoxGeometry(28, 1.4, 114);
        this.geometries.push(bodyGeo, roofGeo);
        const bldg = new THREE.Group();
        bldg.position.set(px, py + 4.0, pz);
        bldg.rotation.y = yaw;
        bldg.add(new THREE.Mesh(bodyGeo, mainMat));
        const roof = new THREE.Mesh(roofGeo, accentMat);
        roof.position.y = 11.4;
        roof.rotation.z = 0.08;
        bldg.add(roof);
        this.group.add(bldg);
      } else if (lm.type === 'monza_banking') {
        const concreteMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.85 });
        this.materials.push(concreteMat);
        const bankGeo = new THREE.BoxGeometry(16, 4.0, 180);
        this.geometries.push(bankGeo);
        const bank = new THREE.Mesh(bankGeo, concreteMat);
        bank.position.set(px, py + 2.5, pz);
        bank.rotation.y = yaw;
        bank.rotation.z = 0.58;
        this.group.add(bank);
      } else if (lm.type === 'rbr_bull_monument') {
        // Stylized architectural "Bull of Spielberg" monument on infield stone plinth
        const stoneMat = new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.90, metalness: 0.05 });
        const steelMat = new THREE.MeshStandardMaterial({ color: 0x3f3f46, roughness: 0.42, metalness: 0.72 });
        const bullMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.36, metalness: 0.82 });
        const hornMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.38, metalness: 0.45 });
        this.materials.push(stoneMat, steelMat, bullMat, hornMat);

        const monument = new THREE.Group();
        monument.name = 'rbr_bull_monument';
        monument.position.set(px, py, pz);
        monument.rotation.y = yaw;

        const plinthGeo = new THREE.BoxGeometry(16.0, 2.2, 7.5);
        const archGeo = new THREE.TorusGeometry(6.8, 0.48, 8, 20, Math.PI);
        const torsoGeo = new THREE.BoxGeometry(8.2, 3.2, 3.0);
        const chestGeo = new THREE.BoxGeometry(4.0, 3.9, 3.5);
        const headGeo = new THREE.BoxGeometry(2.8, 2.2, 2.4);
        const legGeo = new THREE.BoxGeometry(1.15, 2.6, 1.05);
        const hornGeo = new THREE.ConeGeometry(0.42, 2.8, 6);
        this.geometries.push(plinthGeo, archGeo, torsoGeo, chestGeo, headGeo, legGeo, hornGeo);

        const plinth = new THREE.Mesh(plinthGeo, stoneMat);
        plinth.position.y = 1.1;
        monument.add(plinth);

        const arch = new THREE.Mesh(archGeo, steelMat);
        arch.position.set(0, 2.1, -0.4);
        monument.add(arch);

        const torso = new THREE.Mesh(torsoGeo, bullMat);
        torso.position.set(-0.4, 5.8, 0);
        torso.rotation.z = 0.06;
        monument.add(torso);

        const chest = new THREE.Mesh(chestGeo, bullMat);
        chest.position.set(2.4, 6.2, 0);
        chest.rotation.z = -0.10;
        monument.add(chest);

        const head = new THREE.Mesh(headGeo, bullMat);
        head.position.set(5.1, 6.1, 0);
        head.rotation.z = -0.28;
        monument.add(head);

        for (const [lx, lz] of [[-3.3, -1.0], [-3.3, 1.0], [2.8, -1.1], [2.8, 1.1]] as Array<[number, number]>) {
          const leg = new THREE.Mesh(legGeo, bullMat);
          leg.position.set(lx, 3.5, lz);
          monument.add(leg);
        }

        for (const hz of [-1.15, 1.15]) {
          const horn = new THREE.Mesh(hornGeo, hornMat);
          horn.position.set(5.7, 7.6, hz);
          horn.rotation.set(hz < 0 ? -0.35 : 0.35, 0, -0.95);
          monument.add(horn);
        }

        this.group.add(monument);
      } else if (lm.type === 'nurburg_castle') {
        // Authentic hilltop medieval Nürburg Castle perched on the ~678m basalt peak
        const basaltMat = new THREE.MeshStandardMaterial({ color: 0x4b4a46, roughness: 0.94, metalness: 0.04 });
        const stoneMat = new THREE.MeshStandardMaterial({ color: 0x736f68, roughness: 0.92, metalness: 0.03 });
        const trimMat = new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 0.90, metalness: 0.04 });
        const roofSlateMat = new THREE.MeshStandardMaterial({ color: 0x333942, roughness: 0.85, metalness: 0.10 });
        this.materials.push(basaltMat, stoneMat, trimMat, roofSlateMat);

        const castle = new THREE.Group();
        castle.name = 'nurburg_castle';
        const groundY = sampleGround(px, pz, 675.0);
        castle.position.set(px, groundY, pz);
        castle.rotation.y = yaw;

        // Deep basalt foundation plinth (-18m skirt so zero air gaps on the steep peak)
        const plinthGeo = new THREE.CylinderGeometry(28.0, 36.0, 22.0, 12);
        const keepGeo = new THREE.CylinderGeometry(5.8, 6.4, 23.0, 16);
        const parapetGeo = new THREE.CylinderGeometry(6.4, 6.1, 2.2, 16);
        const wallSegGeo = new THREE.BoxGeometry(19.0, 9.5, 2.4);
        const towerGeo = new THREE.CylinderGeometry(3.2, 3.6, 13.5, 10);
        const turretCapGeo = new THREE.ConeGeometry(3.7, 5.2, 10);
        const gableGeo = new THREE.BoxGeometry(14.0, 8.0, 6.5);
        this.geometries.push(plinthGeo, keepGeo, parapetGeo, wallSegGeo, towerGeo, turretCapGeo, gableGeo);

        const plinth = new THREE.Mesh(plinthGeo, basaltMat);
        plinth.position.y = -7.0;
        castle.add(plinth);

        const keep = new THREE.Mesh(keepGeo, stoneMat);
        keep.position.set(0, 14.5, 0);
        castle.add(keep);

        const parapet = new THREE.Mesh(parapetGeo, trimMat);
        parapet.position.set(0, 26.8, 0);
        castle.add(parapet);

        // Octagonal outer curtain wall + 4 corner watchtowers
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2;
          const r = 21.5;
          const wall = new THREE.Mesh(wallSegGeo, stoneMat);
          wall.position.set(Math.sin(ang) * r, 7.0, Math.cos(ang) * r);
          wall.rotation.y = ang;
          castle.add(wall);
          if (k % 2 === 0) {
            const tw = new THREE.Mesh(towerGeo, trimMat);
            tw.position.set(Math.sin(ang + 0.39) * (r + 1.5), 8.8, Math.cos(ang + 0.39) * (r + 1.5));
            castle.add(tw);
            if (k === 0 || k === 4) {
              const cap = new THREE.Mesh(turretCapGeo, roofSlateMat);
              cap.position.set(tw.position.x, 18.0, tw.position.z);
              castle.add(cap);
            }
          }
        }

        // Ruined inner palas hall gable
        const hall = new THREE.Mesh(gableGeo, trimMat);
        hall.position.set(-9.0, 6.5, 6.0);
        hall.rotation.y = 0.45;
        castle.add(hall);

        this.group.add(castle);
      } else if (lm.type === 'nurburgring_tuv_tower') {
        // Iconic octagonal TÜV Rheinland observation tower at GP Start-Ziel / Castrol-S
        const concMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.78, metalness: 0.12 });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.18, metalness: 0.78 });
        const steelMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.65 });
        this.materials.push(concMat, glassMat, steelMat);

        const tower = new THREE.Group();
        tower.name = 'nurburgring_tuv_tower';
        const groundY = sampleGround(px, pz, samples[0].position.y);
        tower.position.set(px, groundY, pz);
        tower.rotation.y = yaw;

        const baseGeo = new THREE.CylinderGeometry(8.2, 9.2, 16.0, 8);
        const coreGeo = new THREE.CylinderGeometry(5.6, 6.2, 26.0, 8);
        const glassDeckGeo = new THREE.CylinderGeometry(8.8, 7.6, 7.5, 8);
        const crownGeo = new THREE.CylinderGeometry(9.4, 9.0, 2.2, 8);
        const mastGeo = new THREE.CylinderGeometry(0.28, 0.42, 10.0, 8);
        this.geometries.push(baseGeo, coreGeo, glassDeckGeo, crownGeo, mastGeo);

        const base = new THREE.Mesh(baseGeo, concMat);
        base.position.y = -2.0; // -10m skirt into terrain
        const core = new THREE.Mesh(coreGeo, concMat);
        core.position.y = 14.0;
        const deck = new THREE.Mesh(glassDeckGeo, glassMat);
        deck.position.y = 26.5;
        const crown = new THREE.Mesh(crownGeo, steelMat);
        crown.position.y = 31.3;
        const mast = new THREE.Mesh(mastGeo, steelMat);
        mast.position.y = 37.0;
        tower.add(base, core, deck, crown, mast);

        this.group.add(tower);
      }
      void isInsidePolygon;
    }
  }

  private buildKmMarkers(
    samples: SplinePoint[],
    sampleGround: (x: number, z: number, fb: number) => number,
    features: CircuitFeatures
  ): void {
    const markers = features.kmMarkers;
    if (!markers || markers.length === 0) return;

    const postGeo = new THREE.BoxGeometry(0.08, 1.45, 0.08);
    const boardGeo = new THREE.PlaneGeometry(0.62, 0.48);
    const backGeo = new THREE.BoxGeometry(0.64, 0.50, 0.04);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.65, metalness: 0.55 });
    const backMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85, metalness: 0.25 });
    this.geometries.push(postGeo, boardGeo, backGeo);
    this.materials.push(postMat, backMat);

    const postsMesh = new THREE.InstancedMesh(postGeo, postMat, markers.length);
    const backsMesh = new THREE.InstancedMesh(backGeo, backMat, markers.length);
    postsMesh.name = `${features.circuitId}_KmMarker_Posts`;
    backsMesh.name = `${features.circuitId}_KmMarker_Backs`;

    const dummy = new THREE.Object3D();
    const fallbackSignMat =
      typeof document === 'undefined'
        ? new THREE.MeshBasicMaterial({ color: 0xf1f5f9, side: THREE.DoubleSide })
        : null;
    if (fallbackSignMat) this.materials.push(fallbackSignMat);

    const n = samples.length;
    for (let i = 0; i < markers.length; i++) {
      const m = markers[i];
      const sp = this.sampleAtDist(samples, m.distanceM);
      if (!sp) continue;
      const idx = Math.max(0, Math.min(n - 1, samples.indexOf(sp)));
      const fwd = sp.tangent.clone().normalize();
      const driverLeft = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize();
      // driver-LEFT (+b) uses features.rightBarrierM; driver-RIGHT (-b) uses features.leftBarrierM
      const barOff = m.driverSide === 'right' ? (features.leftBarrierM[idx] ?? 6.5) : (features.rightBarrierM[idx] ?? 6.5);
      const sideSign = m.driverSide === 'left' ? 1 : -1;
      const lat = barOff + 0.85;
      const px = sp.position.x + driverLeft.x * sideSign * lat;
      const pz = sp.position.z + driverLeft.z * sideSign * lat;
      const py = sampleGround(px, pz, sp.position.y);
      const faceYaw = Math.atan2(-fwd.x, -fwd.z);

      dummy.position.set(px, py + 0.55, pz);
      dummy.rotation.set(0, faceYaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postsMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(px, py + 1.15, pz);
      dummy.rotation.set(0, faceYaw, 0);
      dummy.updateMatrix();
      backsMesh.setMatrixAt(i, dummy.matrix);

      let mat: THREE.MeshBasicMaterial;
      if (fallbackSignMat) {
        mat = fallbackSignMat;
      } else {
        const cv = document.createElement('canvas');
        cv.width = 128;
        cv.height = 96;
        const ctx = cv.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#f2f4f7';
          ctx.fillRect(0, 0, 128, 96);
          ctx.strokeStyle = '#181a1f';
          ctx.lineWidth = 6;
          ctx.strokeRect(4, 4, 120, 88);
          ctx.fillStyle = '#111827';
          ctx.font = 'bold 54px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(m.kmLabel, 64, 52);
        }
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        this.textures.push(tex);
        mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
        this.materials.push(mat);
      }
      const board = new THREE.Mesh(boardGeo, mat);
      board.position.set(px, py + 1.15, pz);
      board.position.addScaledVector(fwd, -0.032);
      board.rotation.y = faceYaw;
      this.group.add(board);
    }
    postsMesh.instanceMatrix.needsUpdate = true;
    backsMesh.instanceMatrix.needsUpdate = true;
    this.group.add(postsMesh, backsMesh);
  }

  private buildStadiumFloodlightTowers(
    samples: SplinePoint[],
    sampleGround: (x: number, z: number, fb: number) => number,
    features: CircuitFeatures,
    trackside?: TracksideAssetsManager
  ): void {
    if (features.nightLighting === 'none') return;

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x71717a, roughness: 0.4, metalness: 0.72 });
    this.towerLedMat = new THREE.MeshStandardMaterial({
      color: 0xfff8e7,
      emissive: 0xfff3d1,
      emissiveIntensity: 0.0,
      roughness: 0.2,
    });
    this.materials.push(poleMat, this.towerLedMat);

    const mastGeo = new THREE.CylinderGeometry(0.28, 0.55, 28, 6);
    const headGeo = new THREE.BoxGeometry(3.4, 1.4, 0.8);
    this.geometries.push(mastGeo, headGeo);

    const towerTransforms: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    const stride = features.nightLighting === 'full' ? 14 : 18;

    for (let i = 0; i < samples.length; i += stride) {
      const sp = samples[i];
      if (features.nightLighting === 'partial' && features.nightLitRanges) {
        const inRange = features.nightLitRanges.some(([a, b]) => sp.distance >= a && sp.distance <= b);
        if (!inRange) continue;
      }

      const fwd = sp.tangent.clone().normalize();
      const right = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize();
      const side = (i / stride) % 2 === 0 ? -1 : 1;
      const setback =
        side === -1
          ? (features.leftBarrierM[i] ?? 6.0)
          : (features.rightBarrierM[i] ?? 6.0);
      const offset = sp.trackWidth * 0.5 + 1.25 + setback + 5.0;
      const pos = sp.position.clone().addScaledVector(right, side * offset);
      if (this.minDistSqToTrack(pos.x, pos.z, samples) < (offset - 2) * (offset - 2) * 0.6) continue;

      const groundY = sampleGround(pos.x, pos.z, sp.position.y);
      const yaw = Math.atan2(-side * right.x, -side * right.z);

      towerTransforms.push({ x: pos.x, y: groundY, z: pos.z, yaw });

      if (trackside) {
        trackside.registerFloodlightPosition(sp.position.clone(), fwd, 18.0, sp.distance);
      }
    }

    if (!towerTransforms.length) return;
    const poles = new THREE.InstancedMesh(mastGeo, poleMat, towerTransforms.length);
    const heads = new THREE.InstancedMesh(headGeo, this.towerLedMat, towerTransforms.length);
    poles.name = `${features.circuitId}_Floodlight_Poles`;
    heads.name = `${features.circuitId}_Floodlight_Heads`;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < towerTransforms.length; i++) {
      const t = towerTransforms[i];
      dummy.position.set(t.x, t.y + 8.0, t.z); // Mast base sinks -6 m into ground
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, t.y + 21.8, t.z);
      dummy.rotation.set(0.32, t.yaw, 0);
      dummy.updateMatrix();
      heads.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    this.group.add(poles, heads);
  }

  public update(dt: number, isNightOrHeadlights: boolean): void {
    if (this.suzukaWheelSpinner) {
      this.suzukaWheelSpinner.rotation.z += dt * 0.14;
    }
    if (this.towerLedMat) {
      this.towerLedMat.emissiveIntensity = isNightOrHeadlights ? 4.5 : 0.25;
    }
    if (this.yasHotelGridMat) {
      this.yasHotelGridMat.emissiveIntensity = isNightOrHeadlights ? 2.6 : 0.7;
    }
    if (this.tunnelStripMat) {
      this.tunnelStripMat.emissiveIntensity = isNightOrHeadlights ? 4.2 : 2.8;
    }
    for (const entry of this.daylightFillMats) {
      entry.mat.emissiveIntensity = isNightOrHeadlights ? entry.nightEmissive : entry.dayEmissive;
    }
  }

  public dispose(): void {
    for (const mat of this.materials) mat.dispose();
    const disposedGeos = new Set<THREE.BufferGeometry>();
    for (const geo of this.geometries) {
      if (!disposedGeos.has(geo)) {
        geo.dispose();
        disposedGeos.add(geo);
      }
    }
    this.group.traverse((obj) => {
      if (obj instanceof THREE.BatchedMesh) obj.dispose();
      else if (obj instanceof THREE.Mesh && obj.geometry && !disposedGeos.has(obj.geometry)) {
        obj.geometry.dispose();
        disposedGeos.add(obj.geometry);
      }
    });
    for (const tex of this.textures) tex.dispose();
    this.materials = [];
    this.geometries = [];
    this.textures = [];
    this.daylightFillMats = [];
  }
}
