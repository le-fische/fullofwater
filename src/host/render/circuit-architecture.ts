import * as THREE from 'three';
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
    this.buildLandmarks(samples, sampleGround, features);
    this.buildStadiumFloodlightTowers(samples, sampleGround, features, trackside);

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
      })
    );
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
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.78,
      metalness: 0.08,
      envMapIntensity: 0.08,
      emissive: 0x94a3b8,
      emissiveIntensity: 0.25,
    });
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
        const riser = new THREE.Mesh(boxGeo, concreteMat);
        riser.scale.set(tierW * 0.99, tierH * 0.68, lengthM * 0.99);
        riser.position.set(xOff, h - tierH * 0.66, 0);
        g.add(riser);

        const step = new THREE.Mesh(boxGeo, crowdMat);
        step.scale.set(tierW * 0.96, tierH * 0.38, lengthM * 0.98);
        step.position.set(xOff, h - tierH * 0.22, 0);
        g.add(step);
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
          const suiteBand = new THREE.Mesh(boxGeo, balustradeMat);
          suiteBand.scale.set(1.6, 1.65, lengthM * 0.96);
          suiteBand.position.set(widthM * 0.36, gs.heightM + 0.95, 0);
          g.add(suiteBand);
        }

        // Flush canopy roof + structural cantilever trusses (no front overhang into pit lanes or track runoffs)
        const roofTilt = style === 'historic_covered' ? -0.10 : -0.05;
        const roof = new THREE.Mesh(boxGeo, roofMat);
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

          const post = new THREE.Mesh(pillarGeo, backWallMat);
          post.scale.set(1.1, gs.heightM + 2.8, 1.1);
          post.position.set(widthM * 0.46, (gs.heightM + 2.8) * 0.5, lz);
          g.add(post);
        }

        const fascia = new THREE.Mesh(boxGeo, fasciaMat);
        fascia.scale.set(0.28, 0.78, lengthM * 1.02);
        fascia.position.set(-widthM * 0.53, gs.heightM + (style === 'historic_covered' ? 1.85 : 2.15), 0);
        g.add(fascia);
      }

      this.group.add(g);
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

      if (def.style === 'dunlop' || def.style === 'tire') {
        const archR = spanW * 0.52;
        const torusGeo = new THREE.TorusGeometry(archR, 2.1, 14, 36, Math.PI);
        this.geometries.push(torusGeo);
        const archMat =
          def.style === 'dunlop'
            ? new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.4, metalness: 0.12 })
            : tireMat;
        if (def.style === 'dunlop') this.materials.push(archMat);

        // Anchor arch feet at Y = 0 and support them with solid concrete abutments extending -8m into the ground
        const arch = new THREE.Mesh(torusGeo, archMat);
        arch.position.set(0, 0, 0);
        arch.scale.set(1, 0.72, 1.9);
        g.add(arch);

        const rimGeo = new THREE.TorusGeometry(archR, 1.6, 12, 36, Math.PI);
        const abutGeo = new THREE.BoxGeometry(5.2, 11.5, 6.4);
        this.geometries.push(rimGeo, abutGeo);
        const rim = new THREE.Mesh(rimGeo, tireMat);
        rim.position.set(0, 0.1, 0);
        rim.scale.set(1, 0.72, 2.25);
        g.add(rim);

        for (const s of [-1, 1]) {
          const abut = new THREE.Mesh(abutGeo, abutmentMat);
          abut.position.set(s * archR, -3.5, 0);
          g.add(abut);
        }

        if (def.label && def.label.trim().length > 0) {
          const mat = this.makeBannerMaterial(def);
          const fGeo = new THREE.PlaneGeometry(spanW * 0.72, 2.0);
          this.geometries.push(fGeo);
          const bannerY = archR * 0.72 * 0.92;
          const fFront = new THREE.Mesh(fGeo, mat);
          fFront.position.set(0, bannerY, -3.9);
          fFront.rotation.y = Math.PI;
          const fRear = new THREE.Mesh(fGeo, mat);
          fRear.position.set(0, bannerY, 3.9);
          g.add(fFront, fRear);
        }
      } else if (def.style === 'hotel_shell') {
        const shellGeo = new THREE.CylinderGeometry(spanW * 0.48, spanW * 0.48, 42, 24, 6, true, -Math.PI * 0.45, Math.PI * 0.9);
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
        shell.position.set(0, 2.5, 0);
        shell.scale.set(1.0, 0.58, 1.0);
        g.add(shell);

        // Twin grounded hotel towers anchoring the luminous grid shell
        for (const s of [-1, 1]) {
          const tower = new THREE.Mesh(towerGeo, abutmentMat);
          tower.position.set(s * (spanW * 0.52 + 6.0), 4.0, 0);
          g.add(tower);
        }
      } else {
        const colH = hClear + 10.2;
        const pillarGeo = new THREE.BoxGeometry(1.1, colH, 1.1);
        const beamGeo = new THREE.BoxGeometry(spanW + 1.8, 1.9, 1.5);
        this.geometries.push(pillarGeo, beamGeo);
        const leftP = new THREE.Mesh(pillarGeo, steelMat);
        leftP.position.set(-spanW * 0.5, hClear + 2.2 - colH * 0.5, 0);
        const rightP = new THREE.Mesh(pillarGeo, steelMat);
        rightP.position.set(spanW * 0.5, hClear + 2.2 - colH * 0.5, 0);
        const beam = new THREE.Mesh(beamGeo, steelMat);
        beam.position.set(0, hClear + 0.95, 0);
        g.add(leftP, rightP, beam);

        if (def.label && def.label.trim().length > 0) {
          const mat = this.makeBannerMaterial(def);
          const fGeo = new THREE.PlaneGeometry(spanW * 0.9, 1.65);
          this.geometries.push(fGeo);
          const fFront = new THREE.Mesh(fGeo, mat);
          fFront.position.set(0, hClear + 0.95, -0.78);
          fFront.rotation.y = Math.PI;
          const fRear = new THREE.Mesh(fGeo, mat);
          fRear.position.set(0, hClear + 0.95, 0.78);
          g.add(fFront, fRear);
        }
      }

      if (trackside) {
        trackside.registerFloodlightPosition(sp.position.clone(), fwd, hClear, def.distanceM);
      }

      this.group.add(g);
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
      }
      void isInsidePolygon;
    }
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
      if (obj instanceof THREE.Mesh && obj.geometry && !disposedGeos.has(obj.geometry)) {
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
